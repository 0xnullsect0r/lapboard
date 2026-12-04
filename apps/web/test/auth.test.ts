import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const post = (body: unknown, ip = "10.0.0.1") =>
  new Request("http://lapboard.test/api/auth/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
const cookieOf = (res: Response) => /lb_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-auth-"));
  process.env.JWT_SECRET = "auth-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://lapboard.example";
  delete process.env.SMTP_HOST;
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  jar.cookie = undefined;
}

const outbox = async () => (await import("@/lib/db")).all<{ to_addr: string; subject: string; text: string }>("SELECT to_addr, subject, text FROM outbox ORDER BY id");

describe("sign-up, verify, sign-in", () => {
  beforeEach(fresh);

  it("sign-up makes an unverified account and mails a link; the same address again gets the same answer and a different mail", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const r1 = await POST(post({ email: "New@Example.com", password: "correct horse battery" }));
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    const r2 = await POST(post({ email: "new@example.com", password: "another long password" }));
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual(b1); // no enumeration
    expect(cookieOf(r1)).toBeUndefined();
    const mails = await outbox();
    expect(mails.map((m) => [m.to_addr, m.subject])).toEqual([
      ["new@example.com", "Confirm your email for Lapboard"],
      ["new@example.com", "Someone tried to sign up to Lapboard with your email"],
    ]);
    const { findUserByEmail } = await import("@/lib/users");
    const u = findUserByEmail("NEW@example.com")!;
    expect(u.email_verified_at).toBeNull();
    expect(u.role).toBe("user");

    // the link verifies once
    const token = /verify\?token=([A-Za-z0-9_-]+)/.exec(mails[0].text)![1];
    expect(mails[0].text).toContain("https://lapboard.example/verify?token=");
    const { consumeEmailToken } = await import("@/lib/users");
    const page = (await import("@/app/(login)/verify/page")).default;
    await page({ searchParams: Promise.resolve({ token }) });
    expect(findUserByEmail("new@example.com")!.email_verified_at).not.toBeNull();
    expect(consumeEmailToken(token, "verify")).toBeNull();
  });

  it("refuses short and common passwords and limits sign-ups per address", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    expect((await POST(post({ email: "a@b.cd", password: "short" }))).status).toBe(400);
    expect((await POST(post({ email: "a@b.cd", password: "password123" }))).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await POST(post({ email: `u${i}@b.cd`, password: "a fine passphrase" }, "10.9.9.9"))).status).toBe(200);
    expect((await POST(post({ email: "u9@b.cd", password: "a fine passphrase" }, "10.9.9.9"))).status).toBe(429);
  });

  it("login: right password signs in; wrong password and unknown email give the same answer; then rate limited", async () => {
    const { createUser } = await import("@/lib/users");
    await createUser({ email: "me@x.test", password: "my good password", verified: true });
    const { POST } = await import("@/app/api/auth/login/route");
    const ok = await POST(post({ email: "ME@x.test", password: "my good password" }));
    expect(ok.status).toBe(200);
    expect(cookieOf(ok)).toBeTruthy();
    const wrong = await POST(post({ email: "me@x.test", password: "nope nope nope" }));
    const unknown = await POST(post({ email: "who@x.test", password: "nope nope nope" }));
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    // per account: failures from many addresses still lock that account for a while
    for (let i = 0; i < 8; i++) await POST(post({ email: "me@x.test", password: "bad guess " + i }, `10.1.0.${i}`));
    expect((await POST(post({ email: "me@x.test", password: "my good password" }, "10.2.0.1"))).status).toBe(429);
    const { all } = await import("@/lib/db");
    expect(all<{ action: string }>("SELECT action FROM audit").some((a) => a.action === "auth.login_failed")).toBe(true);
  });

  it("the cookie carries uid/adm/ep; a password change or disabling the account ends older cookies", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "me@x.test", password: "my good password", verified: true });
    const login = await import("@/app/api/auth/login/route");
    jar.cookie = cookieOf(await login.POST(post({ email: "me@x.test", password: "my good password" })));
    const { verifySession } = await import("@/lib/jwt");
    expect(await verifySession(jar.cookie)).toMatchObject({ uid: u.id, adm: false, ep: 1, ss: (await import("@/lib/users")).sessionSalt(u.id) });
    const me = await import("@/app/api/auth/me/route");
    expect((await me.GET()).status).toBe(200);

    const change = await import("@/app/api/auth/change/route");
    expect((await change.POST(post({ newPassword: "a new long password", currentPassword: "wrong one!" }))).status).toBe(403);
    const ch = await change.POST(post({ newPassword: "a new long password", currentPassword: "my good password" }));
    expect(ch.status).toBe(200);
    const old = jar.cookie;
    expect((await me.GET()).status).toBe(401); // old cookie, old epoch
    jar.cookie = cookieOf(ch);
    expect((await me.GET()).status).toBe(200);
    expect(old).not.toBe(jar.cookie);

    const { run } = await import("@/lib/db");
    run("UPDATE users SET disabled_at = 1 WHERE id = ?", u.id);
    expect((await me.GET()).status).toBe(401);
    expect((await login.POST(post({ email: "me@x.test", password: "a new long password" }))).status).toBe(401);
  });

  it("a cookie from before accounts (sub = email, no uid) is not valid", async () => {
    const { SignJWT } = await import("jose");
    const { subKey } = await import("@/lib/secret");
    const legacy = await new SignJWT({ mc: false, ep: 1 }).setProtectedHeader({ alg: "HS256" }).setSubject("me@x.test").setIssuer("lapboard").setAudience("lapboard-ui").setExpirationTime("1h").sign(subKey("lapboard:jwt"));
    const { verifySession } = await import("@/lib/jwt");
    expect(await verifySession(legacy)).toBeNull();
  });
});

describe("/setup", () => {
  beforeEach(fresh);

  it("makes the first admin only while nobody can sign in", async () => {
    const { POST } = await import("@/app/api/auth/setup/route");
    const r = await POST(post({ email: "admin@x.test", password: "first owner passphrase" }));
    expect(r.status).toBe(200);
    expect(cookieOf(r)).toBeTruthy();
    const { getUserById } = await import("@/lib/users");
    expect(getUserById(1)).toMatchObject({ role: "admin", email: "admin@x.test" });
    expect(getUserById(1)!.email_verified_at).not.toBeNull();
    expect((await POST(post({ email: "evil@x.test", password: "takeover password" }))).status).toBe(404);
  });
});

describe("proxy", () => {
  it("lets the logged-out pages and auth APIs through, gates the rest, and keeps /admin to admins", async () => {
    process.env.JWT_SECRET = "auth-test-secret-".padEnd(48, "x");
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const { signSession } = await import("@/lib/jwt");
    const go = (url: string, cookie?: string) => proxy(new NextRequest(`http://lapboard.test${url}`, { headers: cookie ? { cookie: `lb_session=${cookie}` } : {} }));
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    for (const p of ["/login", "/signup", "/verify?token=x", "/setup", "/forgot", "/reset", "/terms", "/privacy", "/api/auth/signup"]) expect(passed(await go(p)), p).toBe(true);
    expect((await go("/sessions")).status).toBe(307);
    expect((await go("/api/tracks")).status).toBe(401);
    const user = await signSession({ uid: 5, adm: false, ep: 1, ss: "s5" });
    const admin = await signSession({ uid: 1, adm: true, ep: 1, ss: "s1" });
    expect(passed(await go("/sessions", user))).toBe(true);
    expect((await go("/api/admin/users", user)).status).toBe(404);
    expect((await go("/admin", user)).status).toBe(307);
    expect(passed(await go("/api/admin/users", admin))).toBe(true);
  });
});

describe("mail outbox", () => {
  beforeEach(fresh);

  it("sends due mail, backs off on failure, gives up after 24 h", async () => {
    const mail = await import("@/lib/mail");
    const { one, run } = await import("@/lib/db");
    const sent: string[] = [];
    let fail = true;
    mail.setMailTransport(async (m) => {
      if (fail) throw new Error("smtp down");
      sent.push(m.to);
    });
    const id = mail.queueMail({ to: "a@b.c\r\nBcc: x@y.z", subject: "Hi\nthere", text: "body" });
    await new Promise((r) => setTimeout(r, 0));
    const t = Math.floor(Date.now() / 1000);
    await mail.sendDue(t);
    let row = one<{ attempts: number; next_at: number; last_error: string; to_addr: string; subject: string }>("SELECT * FROM outbox WHERE id = ?", id)!;
    expect(row.to_addr).not.toMatch(/[\r\n]/);
    expect(row.subject).toBe("Hi there");
    expect(row.attempts).toBeGreaterThanOrEqual(1);
    expect(row.last_error).toBe("smtp down");
    expect(row.next_at).toBeGreaterThan(t);
    fail = false;
    await mail.sendDue(row.next_at);
    expect(sent).toHaveLength(1);
    expect(one<{ sent_at: number | null }>("SELECT sent_at FROM outbox WHERE id = ?", id)!.sent_at).not.toBeNull();

    fail = true;
    const id2 = mail.queueMail({ to: "c@d.e", subject: "s", text: "t" });
    run("UPDATE outbox SET created_at = created_at - 90000 WHERE id = ?", id2);
    await mail.sendDue(t + 10);
    row = one("SELECT * FROM outbox WHERE id = ?", id2)!;
    expect(one<{ failed_at: number | null }>("SELECT failed_at FROM outbox WHERE id = ?", id2)!.failed_at).not.toBeNull();
    mail.setMailTransport(null);
  });
});
