/**
 * Account security and recovery (docs/spec/accounts.md): TOTP (RFC 6238
 * vectors, replay refusal), the pending sign-in between password and second
 * step, recovery codes, password reset links, no enumeration on /forgot,
 * email change, passkey options and challenges, export, and deleting an
 * account (only that account's rows and files go).
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const PW = "my good password";

function post(body: unknown, o: { ip?: string; cookies?: Record<string, string | undefined> } = {}) {
  const cookie = Object.entries(o.cookies ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new Request("http://lapboard.test/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": o.ip ?? "10.0.0.1", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}
/** A cookie's value from Set-Cookie ("" when cleared, undefined when not set). */
const setCookie = (res: Response, name: string) => {
  for (const c of res.headers.getSetCookie()) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(c);
    if (m) return m[1];
  }
  return undefined;
};

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-account-"));
  process.env.JWT_SECRET = "account-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://lapboard.example";
  delete process.env.SMTP_HOST;
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  globalThis.__lapSpentPending = undefined;
  globalThis.__lapSpentChallenges = undefined;
  jar.cookie = undefined;
}

const outbox = async () => (await import("@/lib/db")).all<{ to_addr: string; subject: string; text: string }>("SELECT to_addr, subject, text FROM outbox ORDER BY id");
const audits = async () => (await import("@/lib/db")).all<{ action: string; target_user_id: number | null; detail: string }>("SELECT action, target_user_id, detail FROM audit ORDER BY id");

async function signIn(uid: number) {
  const { signSession } = await import("@/lib/jwt");
  const { getUserById } = await import("@/lib/users");
  const u = getUserById(uid)!;
  jar.cookie = await signSession({ uid, adm: u.role === "admin", ep: u.epoch, ss: (await import("@/lib/users")).sessionSalt(uid)! });
}

/** A user with TOTP turned on. Returns the base32 secret. */
async function withTotp(uid: number, email: string): Promise<string> {
  const { beginTotp, confirmTotp } = await import("@/lib/mfa");
  const { totpAt } = await import("@/lib/totp");
  const s = (await beginTotp(uid, email))!;
  // Confirm with the previous step's code, so the current step is still free for the test.
  expect(confirmTotp(uid, totpAt(s.secret, Date.now() / 1000 - 30))).toHaveLength(10);
  return s.secret;
}

describe("TOTP (pure)", () => {
  it("matches the RFC 6238 SHA-1 test vectors, cut to 6 digits", async () => {
    const { hotp, totpAt, base32Encode, base32Decode, stepAt } = await import("@/lib/totp");
    const key = Buffer.from("12345678901234567890", "ascii");
    const secret = base32Encode(key);
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(secret).equals(key)).toBe(true);
    // RFC 6238 appendix B (SHA-1, 8 digits) → the last 6 digits are the 6-digit code.
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [t, eight] of vectors) {
      expect(hotp(key, stepAt(t), 8)).toBe(eight);
      expect(totpAt(secret, t)).toBe(eight.slice(2));
    }
    // RFC 4226 appendix D HOTP values for counters 0 and 1.
    expect(hotp(key, 0)).toBe("755224");
    expect(hotp(key, 1)).toBe("287082");
  });

  it("accepts one step either side, not two, and never a spent step", async () => {
    const { matchStep, totpAt, stepAt, newSecret } = await import("@/lib/totp");
    const s = newSecret();
    const t = 1_800_000_015;
    const step = stepAt(t);
    expect(matchStep(s, totpAt(s, t), t)).toBe(step);
    expect(matchStep(s, totpAt(s, t - 30), t)).toBe(step - 1);
    expect(matchStep(s, totpAt(s, t + 30), t)).toBe(step + 1);
    expect(matchStep(s, totpAt(s, t - 60), t)).toBeNull();
    expect(matchStep(s, totpAt(s, t), t, step)).toBeNull(); // replay
    expect(matchStep(s, totpAt(s, t - 30), t, step)).toBeNull(); // older than the last one used
    expect(matchStep(s, "12345", t)).toBeNull();
  });

  it("seals secrets per context (AES-GCM): another user's row can't decrypt it", async () => {
    process.env.JWT_SECRET = "account-test-secret-".padEnd(48, "x");
    const { seal, unseal } = await import("@/lib/seal");
    const v = seal("JBSWY3DPEHPK3PXP", "totp:2");
    expect(v.startsWith("v1.")).toBe(true);
    expect(unseal(v, "totp:2")).toBe("JBSWY3DPEHPK3PXP");
    expect(unseal(v, "totp:3")).toBeNull();
    expect(unseal(v.slice(0, -2) + "AA", "totp:2")).toBeNull();
  });
});

describe("TOTP setup and use", () => {
  beforeEach(fresh);

  it("stays pending until a code confirms it; each code works once", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "t@x.test", password: PW, verified: true });
    const { beginTotp, checkTotp, confirmTotp, totpEnabled, has2fa, recoveryLeft } = await import("@/lib/mfa");
    const { totpAt } = await import("@/lib/totp");
    const s = (await beginTotp(u.id, u.email))!;
    expect(s.svg).toContain("<svg");
    expect(s.uri).toContain("otpauth://totp/Lapboard%3At%40x.test?secret=");
    const { one } = await import("@/lib/db");
    expect(one<{ totp_secret: string }>("SELECT totp_secret FROM users WHERE id = ?", u.id)!.totp_secret).not.toContain(s.secret);
    expect(totpEnabled(u.id)).toBe(false);
    expect(has2fa(u.id)).toBe(false);
    expect(confirmTotp(u.id, "000000") ?? null).toBeNull();

    const t = Math.floor(Date.now() / 1000);
    expect(confirmTotp(u.id, totpAt(s.secret, t - 30), t)).toHaveLength(10);
    expect(totpEnabled(u.id)).toBe(true);
    expect(recoveryLeft(u.id)).toBe(10);
    expect(await beginTotp(u.id, u.email)).toBeNull(); // already on

    // The confirming code (and anything older) is spent; the current one works once.
    expect(checkTotp(u.id, totpAt(s.secret, t - 30), t)).toBe(false);
    expect(checkTotp(u.id, totpAt(s.secret, t), t)).toBe(true);
    expect(checkTotp(u.id, totpAt(s.secret, t), t)).toBe(false);
    expect(checkTotp(u.id, totpAt(s.secret, t + 30), t)).toBe(true);
  });

  it("the routes: setup, enable (bumps epoch, mails), disable needs password + code", async () => {
    const { createUser, getUserById } = await import("@/lib/users");
    const u = await createUser({ email: "t@x.test", password: PW, verified: true });
    await signIn(u.id);
    const { POST } = await import("@/app/api/account/totp/route");
    // setup needs the password (re-authentication)
    expect((await POST(post({ action: "setup" }))).status).toBe(403);
    const setup = await (await POST(post({ action: "setup", password: PW }))).json();
    const { totpAt } = await import("@/lib/totp");
    const secret = String(setup.secret).replace(/ /g, "");
    expect((await POST(post({ action: "enable", code: "123456" }))).status).toBe(400);
    const en = await POST(post({ action: "enable", code: totpAt(secret, Date.now() / 1000) }));
    expect(en.status).toBe(200);
    expect((await en.json()).recoveryCodes).toHaveLength(10);
    expect(getUserById(u.id)!.epoch).toBe(2);
    jar.cookie = setCookie(en, "lb_session");

    expect((await POST(post({ action: "disable", password: PW, code: "000000" }))).status).toBe(403);
    expect((await POST(post({ action: "disable", password: "wrong password", code: totpAt(secret, Date.now() / 1000 + 30) }))).status).toBe(403);
    const off = await POST(post({ action: "disable", password: PW, code: totpAt(secret, Date.now() / 1000 + 30) }));
    expect(off.status).toBe(200);
    const { totpEnabled } = await import("@/lib/mfa");
    expect(totpEnabled(u.id)).toBe(false);
    expect((await outbox()).map((m) => m.subject)).toEqual(["Two-step sign-in is on for Lapboard", "Two-step sign-in was turned off for Lapboard"]);
    expect((await audits()).map((a) => a.action)).toEqual(expect.arrayContaining(["auth.totp_enabled", "auth.totp_disabled", "auth.reauth_failed"]));
  });
});

describe("sign-in with a second step", () => {
  beforeEach(fresh);

  it("password → pending cookie only; 5 wrong codes end it; the right code signs in; recovery codes work once", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "two@x.test", password: PW, verified: true });
    const secret = await withTotp(u.id, u.email);
    const login = await import("@/app/api/auth/login/route");
    const second = await import("@/app/api/auth/login/second/route");
    const { totpAt } = await import("@/lib/totp");

    const r1 = await login.POST(post({ email: "two@x.test", password: PW }));
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ ok: false, second: { totp: true, passkey: false } });
    expect(setCookie(r1, "lb_session")).toBeUndefined();
    const pending = setCookie(r1, "lb_pending")!;
    expect(pending).toBeTruthy();
    expect(r1.headers.getSetCookie().find((c) => c.startsWith("lb_pending"))).toMatch(/HttpOnly/i);
    expect(r1.headers.getSetCookie().find((c) => c.startsWith("lb_pending"))).toMatch(/Path=\/api\/auth/);
    expect(r1.headers.getSetCookie().find((c) => c.startsWith("lb_pending"))).toMatch(/Max-Age=300/);

    // The pending token is not a session cookie.
    const { verifySession } = await import("@/lib/jwt");
    expect(await verifySession(pending)).toBeNull();
    // No pending cookie: nothing to finish.
    expect((await second.POST(post({ code: totpAt(secret, Date.now() / 1000) }))).status).toBe(401);

    for (let i = 0; i < 4; i++) {
      const r = await second.POST(post({ code: "000000" }, { cookies: { lb_pending: pending } }));
      expect(r.status).toBe(401);
      expect((await r.json()).restart).toBeUndefined();
    }
    const fifth = await second.POST(post({ code: "000000" }, { cookies: { lb_pending: pending } }));
    expect((await fifth.json()).restart).toBe(true);
    // Dead now, even with the right code.
    const dead = await second.POST(post({ code: totpAt(secret, Date.now() / 1000) }, { cookies: { lb_pending: pending } }));
    expect(dead.status).toBe(401);
    expect(setCookie(dead, "lb_session")).toBeUndefined();

    // Again from the password; the right code signs in, and the pending sign-in is spent.
    const p2 = setCookie(await login.POST(post({ email: "two@x.test", password: PW })), "lb_pending")!;
    const code = totpAt(secret, Date.now() / 1000);
    const ok = await second.POST(post({ code }, { cookies: { lb_pending: p2 } }));
    expect(ok.status).toBe(200);
    expect(await verifySession(setCookie(ok, "lb_session"))).toMatchObject({ uid: u.id });
    expect(setCookie(ok, "lb_pending")).toBe("");
    expect((await second.POST(post({ code }, { cookies: { lb_pending: p2 } }))).status).toBe(401);

    // A fresh pending sign-in can't replay the code that was just used.
    const p3 = setCookie(await login.POST(post({ email: "two@x.test", password: PW })), "lb_pending")!;
    expect((await second.POST(post({ code }, { cookies: { lb_pending: p3 } }))).status).toBe(401);

    // A recovery code works once.
    const { newRecoveryCodes } = await import("@/lib/mfa");
    const codes = newRecoveryCodes(u.id);
    const rc = await second.POST(post({ code: codes[0].toUpperCase() }, { cookies: { lb_pending: p3 } }));
    expect(rc.status).toBe(200);
    expect((await rc.json()).recoveryLeft).toBe(9);
    const p4 = setCookie(await login.POST(post({ email: "two@x.test", password: PW })), "lb_pending")!;
    expect((await second.POST(post({ code: codes[0] }, { cookies: { lb_pending: p4 } }))).status).toBe(401);

    const actions = (await audits()).map((a) => a.action);
    expect(actions).toContain("auth.second_step_failed");
    expect((await audits()).filter((a) => a.action === "auth.login").map((a) => a.detail)).toEqual(["password+totp", "password+recovery"]);
  });

  it("a pending sign-in dies with a password change (epoch) and can't be forged", async () => {
    const { createUser, setPassword } = await import("@/lib/users");
    const u = await createUser({ email: "two@x.test", password: PW, verified: true });
    const secret = await withTotp(u.id, u.email);
    const login = await import("@/app/api/auth/login/route");
    const second = await import("@/app/api/auth/login/second/route");
    const { totpAt } = await import("@/lib/totp");
    const p = setCookie(await login.POST(post({ email: "two@x.test", password: PW })), "lb_pending")!;
    await setPassword(u.id, "another long password");
    expect((await second.POST(post({ code: totpAt(secret, Date.now() / 1000) }, { cookies: { lb_pending: p } }))).status).toBe(401);
    // A session cookie is not a pending token.
    const { signSession } = await import("@/lib/jwt");
    const sess = await signSession({ uid: u.id, adm: false, ep: 2, ss: "x" });
    expect((await second.POST(post({ code: totpAt(secret, Date.now() / 1000) }, { cookies: { lb_pending: sess } }))).status).toBe(401);
  });

  it("passkeys alone also make the password ask for a second step", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "pk@x.test", password: PW, verified: true });
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('cred-1', ?, x'00', 0, 'Pixel', ?)", u.id, now());
    const login = await import("@/app/api/auth/login/route");
    const r = await login.POST(post({ email: "pk@x.test", password: PW }));
    expect(await r.json()).toEqual({ ok: false, second: { totp: false, passkey: true } });
  });
});

describe("passkeys", () => {
  beforeEach(fresh);

  it("registration options: RP from PUBLIC_URL, discoverable, UV required, existing keys excluded; challenge in a cookie", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "pk@x.test", password: PW, name: "Pat", verified: true });
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES ('old-cred', ?, x'00', 0, 'internal', 'Old', ?)", u.id, now());
    await signIn(u.id);
    const { POST } = await import("@/app/api/account/passkeys/route");
    expect((await POST(post({ step: "options" }))).status).toBe(403); // re-authentication needed
    // The account has a passkey, so re-authentication also takes a second factor (here a recovery code).
    const rc = (await import("@/lib/mfa")).newRecoveryCodes(u.id);
    expect((await POST(post({ step: "options", password: PW }))).status).toBe(403);
    const res = await POST(post({ step: "options", password: PW, code: rc[0] }));
    expect(res.status).toBe(200);
    const { options } = await res.json();
    expect(options.rp).toEqual({ name: "Lapboard", id: "lapboard.example" });
    expect(options.user.name).toBe("pk@x.test");
    expect(options.user.displayName).toBe("Pat");
    expect(options.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });
    expect(options.attestation).toBe("none");
    expect(options.excludeCredentials).toEqual([{ id: "old-cred", type: "public-key", transports: ["internal"] }]);
    expect(options.pubKeyCredParams.map((p: { alg: number }) => p.alg)).toEqual([-8, -7, -257]);
    const cookie = setCookie(res, "lb_webauthn")!;
    expect(cookie).toBeTruthy();

    // The challenge works once, and only for its purpose.
    const { takeChallenge } = await import("@/lib/passkeys");
    expect(await takeChallenge(cookie, "login")).toBeNull();
    expect(await takeChallenge(cookie, "register")).toEqual({ challenge: options.challenge, uid: u.id });
    expect(await takeChallenge(cookie, "register")).toBeNull();

    // A finish without a (fresh) challenge is refused.
    expect((await POST(post({ step: "finish", name: "x", response: { id: "y" } }, { cookies: { lb_webauthn: cookie } }))).status).toBe(400);
  });

  it("sign-in options: discoverable for 'Sign in with a passkey'; the second step needs a pending sign-in and lists only that user's keys", async () => {
    const { createUser } = await import("@/lib/users");
    const a = await createUser({ email: "a@x.test", password: PW, verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('a-cred', ?, x'00', 0, 'A', ?)", a.id, now());
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('b-cred', ?, x'00', 0, 'B', ?)", b.id, now());
    const opts = await import("@/app/api/auth/passkey/options/route");
    const l = await (await opts.POST(post({ purpose: "login" }))).json();
    expect(l.options.rpId).toBe("lapboard.example");
    expect(l.options.userVerification).toBe("required");
    expect(l.options.allowCredentials ?? []).toEqual([]);
    expect((await opts.POST(post({ purpose: "second" }))).status).toBe(401);

    const login = await import("@/app/api/auth/login/route");
    const p = setCookie(await login.POST(post({ email: "a@x.test", password: PW })), "lb_pending")!;
    const s = await (await opts.POST(post({ purpose: "second" }, { cookies: { lb_pending: p } }))).json();
    expect(s.options.allowCredentials.map((c: { id: string }) => c.id)).toEqual(["a-cred"]);

    // A garbage assertion fails and counts as a wrong try.
    const verify = await import("@/app/api/auth/passkey/verify/route");
    const ch = setCookie(await opts.POST(post({ purpose: "login" })), "lb_webauthn")!;
    const bad = await verify.POST(post({ purpose: "login", response: { id: "b-cred", rawId: "b-cred", type: "public-key", response: {} } }, { cookies: { lb_webauthn: ch } }));
    expect(bad.status).toBe(401);
    expect(setCookie(bad, "lb_session")).toBeUndefined();
  });

  it("rename and remove only your own passkeys (another user's id is 404); removing signs out other browsers", async () => {
    const { createUser, getUserById } = await import("@/lib/users");
    const a = await createUser({ email: "a@x.test", password: PW, verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('a-cred', ?, x'00', 0, 'A', ?)", a.id, now());
    const route = await import("@/app/api/account/passkeys/[id]/route");
    const ctx = { params: Promise.resolve({ id: "a-cred" }) };
    await signIn(b.id);
    const patch = (name: string) => new Request("http://lapboard.test/api/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    expect((await route.PATCH(patch("mine now"), ctx)).status).toBe(404);
    expect((await route.DELETE(new Request("http://lapboard.test/api/x", { method: "DELETE" }), ctx)).status).toBe(404);
    await signIn(a.id);
    expect((await route.PATCH(patch("Pixel 9"), ctx)).status).toBe(200);
    const { listPasskeys } = await import("@/lib/passkeys");
    expect(listPasskeys(a.id).map((p) => p.name)).toEqual(["Pixel 9"]);
    expect((await route.DELETE(new Request("http://lapboard.test/api/x", { method: "DELETE" }), ctx)).status).toBe(403); // re-authentication needed
    expect((await route.DELETE(new Request("http://lapboard.test/api/x", { method: "DELETE", body: JSON.stringify({ password: PW, code: (await import("@/lib/mfa")).newRecoveryCodes(a.id)[0] }) }), ctx)).status).toBe(200);
    expect(listPasskeys(a.id)).toEqual([]);
    expect(getUserById(a.id)!.epoch).toBe(2);
  });
});

describe("forgot and reset", () => {
  beforeEach(fresh);

  it("same answer for known and unknown addresses; the link works once, bumps the epoch and mails a notice", async () => {
    const { createUser, getUserById } = await import("@/lib/users");
    const u = await createUser({ email: "me@x.test", password: PW, verified: true });
    const forgot = await import("@/app/api/auth/forgot/route");
    const known = await forgot.POST(post({ email: "ME@x.test" }));
    const unknown = await forgot.POST(post({ email: "nobody@x.test" }));
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());
    const mails = await outbox();
    // nothing goes to an address without a confirmed account ("Mail abuse")
    expect(mails.map((m) => m.to_addr)).toEqual(["me@x.test"]);
    const token = /reset\?token=([A-Za-z0-9_-]+)/.exec(mails[0].text)![1];
    expect(mails[0].text).toContain("https://lapboard.example/reset?token=");

    const reset = await import("@/app/api/auth/reset/route");
    // A weak password doesn't spend the link.
    expect((await reset.POST(post({ token, password: "short" }))).status).toBe(400);
    const ok = await reset.POST(post({ token, password: "a brand new passphrase" }));
    expect(ok.status).toBe(200);
    expect(setCookie(ok, "lb_session")).toBeUndefined(); // no sign-in from a link
    expect(getUserById(u.id)!.epoch).toBe(2);
    expect((await reset.POST(post({ token, password: "yet another passphrase" }))).status).toBe(400);

    const login = await import("@/app/api/auth/login/route");
    expect((await login.POST(post({ email: "me@x.test", password: PW }))).status).toBe(401);
    expect((await login.POST(post({ email: "me@x.test", password: "a brand new passphrase" }))).status).toBe(200);
    expect((await outbox()).map((m) => m.subject).slice(-2)).toEqual(["Your Lapboard password was reset", "Check what can sign in to your Lapboard account"]);
    expect((await audits()).map((a) => a.action)).toEqual(expect.arrayContaining(["auth.reset_requested", "auth.password_reset"]));
  });

  it("an expired link doesn't work; a newer link replaces an older one; per-address mail limit keeps the same answer", async () => {
    const { createUser, issueEmailToken } = await import("@/lib/users");
    const u = await createUser({ email: "me@x.test", password: PW, verified: true });
    const reset = await import("@/app/api/auth/reset/route");
    const t1 = issueEmailToken(u.id, "reset");
    const { run } = await import("@/lib/db");
    run("UPDATE email_tokens SET expires_at = expires_at - 3601 WHERE user_id = ?", u.id);
    expect((await reset.POST(post({ token: t1, password: "a brand new passphrase" }))).status).toBe(400);
    const t2 = issueEmailToken(u.id, "reset");
    const t3 = issueEmailToken(u.id, "reset");
    expect((await reset.POST(post({ token: t2, password: "a brand new passphrase" }))).status).toBe(400);
    expect((await reset.POST(post({ token: t3, password: "a brand new passphrase" }))).status).toBe(200);

    const forgot = await import("@/app/api/auth/forgot/route");
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await (await forgot.POST(post({ email: "me@x.test" }, { ip: `10.3.0.${i}` }))).json());
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    // MAIL_PER_ADDRESS_HOUR (2) resets an hour at most, whatever the client address
    expect((await outbox()).filter((m) => m.subject.startsWith("Reset")).length).toBe(2);
  });
});

describe("email change and sign out everywhere", () => {
  beforeEach(fresh);

  it("needs the password, confirms from the new inbox, tells the old address", async () => {
    const { createUser, getUserById, findUserByEmail } = await import("@/lib/users");
    const u = await createUser({ email: "old@x.test", password: PW, verified: true });
    await createUser({ email: "taken@x.test", password: PW, verified: true });
    await signIn(u.id);
    const { POST } = await import("@/app/api/account/email/route");
    expect((await POST(post({ newEmail: "new@x.test", password: "wrong password" }))).status).toBe(403);
    const r = await POST(post({ newEmail: "New@x.test", password: PW }));
    expect(r.status).toBe(200);
    const taken = await POST(post({ newEmail: "taken@x.test", password: PW }));
    expect(taken.status).toBe(200); // same kind of answer; the taken address gets a note instead
    const mails = await outbox();
    expect(mails.map((m) => [m.to_addr, m.subject])).toEqual([
      ["new@x.test", "Confirm your new email for Lapboard"],
      ["taken@x.test", "Lapboard: this email already has an account"],
    ]);
    expect(getUserById(u.id)!.email).toBe("old@x.test");
    const token = /confirm-email\?token=([A-Za-z0-9_-]+)/.exec(mails[0].text)![1];
    const page = (await import("@/app/(login)/confirm-email/page")).default;
    await page({ searchParams: Promise.resolve({ token }) });
    expect(getUserById(u.id)!.email).toBe("new@x.test");
    expect(findUserByEmail("old@x.test")).toBeNull();
    const last = (await outbox()).at(-1)!;
    expect([last.to_addr, last.subject]).toEqual(["old@x.test", "Your Lapboard email address was changed"]);
    const { confirmEmailChange } = await import("@/lib/account");
    expect(confirmEmailChange(token, "https://lapboard.example")).toEqual({ error: "invalid" });
  });

  it("sign out everywhere ends every cookie", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "me@x.test", password: PW, verified: true });
    await signIn(u.id);
    const me = await import("@/app/api/auth/me/route");
    expect((await me.GET()).status).toBe(200);
    const { POST } = await import("@/app/api/account/signout/route");
    const r = await POST(post({}));
    expect(r.status).toBe(200);
    expect(setCookie(r, "lb_session")).toBe("");
    expect((await me.GET()).status).toBe(401);
  });
});

/** A session row with files on disk. */
async function seedSession(uid: number, id: string) {
  const { run, now } = await import("@/lib/db");
  const { rawPath, renderPath } = await import("@/lib/storage");
  run("INSERT INTO sessions (id, client_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", id, id, uid, `Session ${id}`, now(), now());
  run("INSERT INTO laps (session_id, num, time_s, start_t, end_t) VALUES (?, 1, 61.5, 0, 61.5)", id);
  mkdirSync(path.dirname(rawPath(id, "csv")), { recursive: true });
  writeFileSync(rawPath(id, "csv"), `time,lat,lon\n0,1,2\n# ${id}\n`);
  writeFileSync(rawPath(id, "video"), Buffer.alloc(5000));
  mkdirSync(path.dirname(renderPath(id)), { recursive: true });
  writeFileSync(renderPath(id), Buffer.alloc(3000));
}

describe("export and delete", () => {
  beforeEach(fresh);

  it("storage: raw video, overlays and the rest, as the quota counts them", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "me@x.test", password: PW, verified: true });
    await seedSession(u.id, "u2-Log-1");
    const { run } = await import("@/lib/db");
    const file = (kind: string, size: number, received: number) =>
      run("INSERT INTO files (session_id, kind, name, size, received, created_at, updated_at) VALUES ('u2-Log-1', ?, ?, ?, ?, 1, 1)", kind, kind, size, received);
    file("video", 5000, 5000);
    file("render", 3000, 0); // renders count by size
    file("csv", 900, 400); // a partial upload counts what arrived
    const { storageUsed } = await import("@/lib/account");
    const { usedBytes } = await import("@/lib/quota");
    const s = storageUsed(u.id);
    expect(s.rawVideo).toBe(5000);
    expect(s.overlays).toBe(3000);
    expect(s.telemetry).toBe(400);
    expect(s.used).toBe(usedBytes(u.id));
    expect(s.used).toBe(s.rawVideo + s.overlays + s.telemetry);
    expect(s.quota).toBe(53687091200);
  });

  it("export: a zip of the user's JSON and CSVs, no video, nobody else's data", async () => {
    const { createUser } = await import("@/lib/users");
    const a = await createUser({ email: "a@x.test", password: PW, verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    await seedSession(a.id, "u2-Log-A");
    await seedSession(b.id, "u3-Log-B");
    await signIn(a.id);
    const { GET } = await import("@/app/api/account/export/route");
    const res = await GET();
    expect(res.headers.get("content-type")).toBe("application/zip");
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["account.json", "cars.json", "csv/u2-Log-A.csv", "sessions.json", "tracks.json"]);
    const dec = (k: string) => new TextDecoder().decode(files[k]);
    expect(dec("csv/u2-Log-A.csv")).toContain("# u2-Log-A");
    const sessions = JSON.parse(dec("sessions.json"));
    expect(sessions.sessions.map((s: { id: string }) => s.id)).toEqual(["u2-Log-A"]);
    expect(sessions.laps).toHaveLength(1);
    expect(JSON.parse(dec("account.json")).email).toBe("a@x.test");
    expect(dec("account.json")).not.toContain("pass_hash");
  });

  it("delete: needs the typed email, password and second factor; removes that user's rows and files only", async () => {
    const { createUser, getUserById, findUserByEmail } = await import("@/lib/users");
    const admin = await createUser({ email: "admin@x.test", password: PW, verified: true, role: "admin" });
    const a = await createUser({ email: "a@x.test", password: PW, verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    const secret = await withTotp(a.id, a.email);
    await seedSession(a.id, "u3-Log-A");
    await seedSession(b.id, "u4-Log-B");
    const { run, one, now } = await import("@/lib/db");
    run("INSERT INTO tracks (user_id, name, created_at) VALUES (?, 'Home loop', ?)", a.id, now());
    run("INSERT INTO tracks (user_id, name, created_at) VALUES (?, 'Home loop', ?)", b.id, now());
    run("INSERT INTO cars (user_id, name, created_at) VALUES (?, 'Miata', ?)", a.id, now());
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('a-cred', ?, x'00', 0, 'A', ?)", a.id, now());
    const { createPairCode, redeemPairCode } = await import("@/lib/tokens");
    const redeemed = redeemPairCode(createPairCode(a.id, "Pixel").code);
    if (!redeemed || redeemed === "unverified") throw new Error("pairing failed");
    createPairCode(a.id, "Unused code");
    const { sessionDir } = await import("@/lib/storage");

    await signIn(a.id);
    const { POST } = await import("@/app/api/account/delete/route");
    const { totpAt } = await import("@/lib/totp");
    expect((await POST(post({ confirm: "someone@x.test", password: PW, code: totpAt(secret, Date.now() / 1000) }))).status).toBe(400);
    expect((await POST(post({ confirm: "a@x.test", password: "wrong password", code: totpAt(secret, Date.now() / 1000) }))).status).toBe(403);
    expect((await POST(post({ confirm: "a@x.test", password: PW }))).status).toBe(403); // no second factor
    expect(getUserById(a.id)).not.toBeNull();

    const r = await POST(post({ confirm: "A@x.test", password: PW, code: totpAt(secret, Date.now() / 1000) }));
    expect(r.status).toBe(200);
    expect(setCookie(r, "lb_session")).toBe("");
    expect(getUserById(a.id)).toBeNull();
    expect(findUserByEmail("a@x.test")).toBeNull();
    const count = (sql: string, ...p: (string | number)[]) => one<{ n: number }>(sql, ...p)!.n;
    for (const t of ["sessions", "tracks", "cars", "devices", "passkeys", "recovery_codes", "email_tokens", "pair_codes"])
      expect(count(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, a.id), t).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM laps WHERE session_id = 'u3-Log-A'")).toBe(0);
    expect(existsSync(sessionDir("u3-Log-A"))).toBe(false);
    const { deviceFromRequest } = await import("@/lib/tokens");
    expect(deviceFromRequest(new Request("http://x/", { headers: { authorization: `Bearer ${redeemed.token}` } }))).toBeNull();

    // B untouched.
    expect(getUserById(b.id)).not.toBeNull();
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", b.id)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM laps WHERE session_id = 'u4-Log-B'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?", b.id)).toBe(1);
    expect(existsSync(sessionDir("u4-Log-B"))).toBe(true);
    expect(getUserById(admin.id)).not.toBeNull();

    // Audit keeps the email's hash only; the confirmation mail is queued.
    const del = (await audits()).find((x) => x.action === "account.deleted")!;
    expect(del.detail).toMatch(/^email_sha256:[0-9a-f]{64}$/);
    const { all } = await import("@/lib/db");
    expect(all<{ detail: string }>("SELECT detail FROM audit").some((x) => x.detail.includes("a@x.test"))).toBe(false);
    const mails = (await outbox()).filter((m) => m.to_addr === "a@x.test");
    expect(mails.map((m) => m.subject)).toEqual(["Your Lapboard account was deleted"]);
  });

  it("sim data: the export names an unlinked sim session's track and car and has the user's links; deletion removes both", async () => {
    const { createUser } = await import("@/lib/users");
    const a = await createUser({ email: "a@x.test", password: PW, verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    await seedSession(a.id, "u2-Sim-A");
    await seedSession(b.id, "u3-Sim-B");
    const { run, one, now } = await import("@/lib/db");
    const st = Number(run("INSERT INTO sim_tracks (sim, key, name, created_at) VALUES ('ac', 'willamina_loop', 'Willamina Loop', ?)", now()).lastInsertRowid);
    const sc = Number(run("INSERT INTO sim_cars (sim, key, name, created_at) VALUES ('ac', 'ks_mazda_mx5_nd', 'Mazda MX-5 ND', ?)", now()).lastInsertRowid);
    for (const id of ["u2-Sim-A", "u3-Sim-B"])
      run("UPDATE sessions SET kind = 'sim', sim = 'ac', sim_track_id = ?, sim_car_id = ?, track_id = NULL, layout_id = NULL WHERE id = ?", st, sc, id);
    for (const uid of [a.id, b.id]) {
      const tr = Number(run("INSERT INTO tracks (user_id, name, created_at) VALUES (?, 'Willamina', ?)", uid, now()).lastInsertRowid);
      run("INSERT INTO track_links (user_id, sim_track_id, track_id, method, created_at) VALUES (?, ?, ?, 'georef', ?)", uid, st, tr, now());
    }

    const { exportMetadata } = await import("@/lib/account");
    const m = exportMetadata(a.id);
    expect(m.sessions.sessions).toHaveLength(1);
    expect(m.sessions.sessions[0]).toMatchObject({ id: "u2-Sim-A", kind: "sim", sim: "ac", sim_track_key: "willamina_loop", sim_track_name: "Willamina Loop", sim_car_key: "ks_mazda_mx5_nd", sim_car_name: "Mazda MX-5 ND" });
    expect(m.tracks.track_links).toHaveLength(1);
    expect(m.tracks.track_links[0]).toMatchObject({ sim_track_key: "willamina_loop", method: "georef" });

    const { deleteAccount } = await import("@/lib/account");
    expect(deleteAccount(a.id)).toBe(true);
    const count = (sql: string, ...p: (string | number)[]) => one<{ n: number }>(sql, ...p)!.n;
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", a.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM track_links WHERE user_id = ?", a.id)).toBe(0);
    // B's sim session and link, and the shared game content, stay.
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND kind = 'sim'", b.id)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM track_links WHERE user_id = ?", b.id)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM sim_tracks")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM sim_cars")).toBe(1);
  });

  it("the last admin can't delete their account", async () => {
    const { createUser, getUserById } = await import("@/lib/users");
    const admin = await createUser({ email: "admin@x.test", password: PW, verified: true, role: "admin" });
    await signIn(admin.id);
    const { POST } = await import("@/app/api/account/delete/route");
    expect((await POST(post({ confirm: "admin@x.test", password: PW }))).status).toBe(409);
    expect(getUserById(admin.id)).not.toBeNull();
  });
});

describe("proxy", () => {
  it("lets /confirm-email through logged out and keeps /account and /api/account behind sign-in", async () => {
    process.env.JWT_SECRET = "account-test-secret-".padEnd(48, "x");
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string) => proxy(new NextRequest(`http://lapboard.test${url}`));
    expect((await go("/confirm-email?token=x")).headers.get("x-middleware-next")).toBe("1");
    expect((await go("/api/auth/forgot")).headers.get("x-middleware-next")).toBe("1");
    expect((await go("/account")).status).toBe(307);
    expect((await go("/api/account/export")).status).toBe(401);
  });
});
