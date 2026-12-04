/**
 * Regression tests for the independent security review of the accounts code
 * (docs/spec/accounts.md, "Security review fixes"). One describe per finding; each test
 * failed on the code before the fix.
 */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined, headers: new Headers() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => jar.headers,
}));

const PW = "my good password";
const GB = 1024 ** 3;

function post(body: unknown, o: { ip?: string; headers?: Record<string, string>; method?: string; cookies?: Record<string, string | undefined> } = {}) {
  const cookie = Object.entries(o.cookies ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new Request("http://lapboard.test/api/x", {
    method: o.method ?? "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": o.ip ?? "10.0.0.1", ...(cookie ? { cookie } : {}), ...(o.headers ?? {}) },
    body: JSON.stringify(body),
  });
}
const setCookie = (res: Response, name: string) => {
  for (const c of res.headers.getSetCookie()) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(c);
    if (m) return m[1];
  }
  return undefined;
};

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-secrev-"));
  process.env.JWT_SECRET = "secrev-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://lapboard.example";
  delete process.env.SMTP_HOST;
  delete process.env.SETUP_TOKEN;
  delete process.env.TRUST_PROXY;
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  (await import("@/lib/live")).resetLive();
  (await import("@/lib/quota")).setDiskProbe(() => ({ total: 1000 * GB, free: 500 * GB }));
  globalThis.__lapSpentPending = undefined;
  globalThis.__lapSpentChallenges = undefined;
  jar.cookie = undefined;
  jar.headers = new Headers();
}

/** A session cookie for `uid` as signSession makes it, or issued `ageSec` ago. */
async function cookieFor(uid: number, ageSec = 0): Promise<string> {
  const users = await import("@/lib/users");
  const { getUserById } = users;
  // (optional call: lets this file run against the code from before session salts, to show it failing there)
  const sessionSalt = (id: number) => (users as { sessionSalt?: (id: number) => string | null }).sessionSalt?.(id) ?? "";
  const u = getUserById(uid)!;
  const claims = { uid, adm: u.role === "admin", ep: u.epoch, ss: sessionSalt(uid)! };
  if (!ageSec) return (await import("@/lib/jwt")).signSession(claims);
  const { SignJWT } = await import("jose");
  const { subKey } = await import("@/lib/secret");
  const iat = Math.floor(Date.now() / 1000) - ageSec;
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomUUID())
    .setSubject(String(uid))
    .setIssuer("lapboard")
    .setAudience("lapboard-ui")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 7 * 86400)
    .sign(subKey("lapboard:jwt"));
}
const signIn = async (uid: number, ageSec = 0) => {
  jar.cookie = await cookieFor(uid, ageSec);
};
const me = async () => (await import("@/lib/session")).getUser();
const outbox = async () => (await import("@/lib/db")).all<{ to_addr: string; subject: string; text: string }>("SELECT to_addr, subject, text FROM outbox ORDER BY id");

/* ============================================================== 1. uid reuse */

describe("1 · a deleted user's id and cookie never reach a later account", () => {
  beforeEach(fresh);

  it("ids are never reused after the newest user is deleted, and the old cookie stays dead", async () => {
    const { createUser } = await import("@/lib/users");
    const { deleteAccount } = await import("@/lib/account");
    await createUser({ email: "admin@x.test", password: PW, role: "admin", verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    const old = await cookieFor(b.id);
    jar.cookie = old;
    expect((await me())?.id).toBe(b.id);
    expect(deleteAccount(b.id)).toBe(true);
    const c = await createUser({ email: "c@x.test", password: PW, verified: true });
    expect(c.id).toBeGreaterThan(b.id);
    jar.cookie = old;
    expect(await me()).toBeNull();
  });

  it("the session salt binds a cookie to its account even when uid and epoch match", async () => {
    const { createUser, rotateSessionSalt } = await import("@/lib/users");
    const u = await createUser({ email: "u@x.test", password: PW, verified: true });
    await signIn(u.id);
    expect((await me())?.id).toBe(u.id);
    // The same uid and epoch, another account's salt (what a reused id would look like).
    rotateSessionSalt(u.id);
    expect(await me()).toBeNull();
    // Cookies from before session salts (no ss) are refused.
    const { SignJWT } = await import("jose");
    const { subKey } = await import("@/lib/secret");
    const noSalt = await new SignJWT({ uid: u.id, adm: false, ep: u.epoch })
      .setProtectedHeader({ alg: "HS256" })
      .setJti("x")
      .setSubject(String(u.id))
      .setIssuer("lapboard")
      .setAudience("lapboard-ui")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(subKey("lapboard:jwt"));
    expect(await (await import("@/lib/jwt")).verifySession(noSalt)).toBeNull();
  });

  it("deleting an account drops its live sessions from memory and closes their streams", async () => {
    const { createUser } = await import("@/lib/users");
    const { deleteAccount } = await import("@/lib/account");
    await createUser({ email: "admin@x.test", password: PW, role: "admin", verified: true });
    const b = await createUser({ email: "b@x.test", password: PW, verified: true });
    const live = await import("@/lib/live");
    const { LiveBatch } = await import("@/lib/live-shared");
    const T0 = Date.now();
    const res = live.ingestBatch(
      b.id,
      LiveBatch.parse({ liveId: "Log-20261203-171500", seq: 1, startedAt: T0, mode: "circuit", trackId: null, trackName: "Loop", points: [[T0, 45.1, -123.4, 20, 90, 3]], state: { lap: 1, sector: 1, lapElapsedS: 1, bestLapS: null, events: [] }, ended: false }),
      T0,
    );
    expect(res.ok).toBe(true);
    const id = live.liveServerId(b.id, "Log-20261203-171500");
    expect(live.liveOwner(id)).toBe(b.id);
    const got: string[] = [];
    live.subscribe(id, (m) => got.push(m.event));
    expect(live.listenerCount(id)).toBe(1);
    deleteAccount(b.id);
    expect(live.liveOwner(id)).toBeNull();
    expect(live.listenerCount(id)).toBe(0);
    expect(got).toContain("revoked");
  });

  it("migration 9 rebuilds users with AUTOINCREMENT, keeps ids and references, salts every user and backs the file up", async () => {
    const { MIGRATIONS, migrate } = await import("@/lib/db");
    const dir = mkdtempSync(path.join(tmpdir(), "lapboard-mig9-"));
    const d = new DatabaseSync(path.join(dir, "lapboard.db"));
    d.exec("PRAGMA foreign_keys = OFF");
    for (let v = 0; v < 8; v++) {
      const m = MIGRATIONS[v];
      if (typeof m === "string") d.exec(m);
      else m(d);
    }
    d.exec("PRAGMA user_version = 8");
    d.exec(`
      INSERT INTO users (id, email, pass_hash, role, created_at) VALUES (1, 'a@x.test', 'h', 'admin', 1), (2, 'b@x.test', 'h', 'user', 1), (3, 'c@x.test', 'h', 'user', 1);
      INSERT INTO tracks (id, user_id, name, created_at) VALUES (10, 2, 'Loop', 1);
      INSERT INTO sessions (id, client_id, user_id, title, created_at, updated_at) VALUES ('u2-s', 's', 2, 't', 1, 1);
      INSERT INTO shares (user_id, token_hash, kind, target, created_at) VALUES (2, 'h1', 'live', 'u2-x', 1);
      INSERT INTO shares (user_id, token_hash, kind, target, options, created_at) VALUES (2, 'h2', 'live', 'u2-y', '{"video":true,"download":false,"showCar":true,"hideEnds":true}', 1);
      INSERT INTO audit (at, actor_id, target_user_id, action) VALUES (1, 4, 4, 'account.deleted');
    `);
    // User 3 was the newest; it is deleted before the upgrade (user 4 was deleted long ago).
    d.exec("DELETE FROM users WHERE id = 3");
    d.exec("PRAGMA foreign_keys = ON");
    const r = migrate(d, path.join(dir, "backups"));
    expect(r).toMatchObject({ from: 8, to: MIGRATIONS.length });
    expect(readdirSync(path.join(dir, "backups"))[0]).toMatch(/^pre-v9-.*\.db$/);
    expect((d.prepare("SELECT sql FROM sqlite_master WHERE name = 'users'").get() as { sql: string }).sql).toMatch(/AUTOINCREMENT/);
    const users = d.prepare("SELECT id, email, session_salt FROM users ORDER BY id").all() as { id: number; email: string; session_salt: string }[];
    expect(users.map((u) => u.id)).toEqual([1, 2]);
    expect(users.every((u) => /^[0-9a-f]{32}$/.test(u.session_salt))).toBe(true);
    expect(new Set(users.map((u) => u.session_salt)).size).toBe(2);
    expect(d.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect((d.prepare("SELECT user_id FROM tracks WHERE id = 10").get() as { user_id: number }).user_id).toBe(2);
    // Old live links (default options) are legacy; share-sheet ones are not.
    expect(d.prepare("SELECT token_hash, legacy FROM shares ORDER BY token_hash").all().map((x) => ({ ...x }))).toEqual([
      { token_hash: "h1", legacy: 1 },
      { token_hash: "h2", legacy: 0 },
    ]);
    // A new user gets an id above every id ever used (4 from the audit log), and a salt.
    d.exec("INSERT INTO users (email, pass_hash, created_at) VALUES ('new@x.test', 'h', 1)");
    const n = d.prepare("SELECT id, session_salt FROM users WHERE email = 'new@x.test'").get() as { id: number; session_salt: string };
    expect(n.id).toBe(5);
    expect(n.session_salt).toMatch(/^[0-9a-f]{32}$/);
    d.close();
  });
});

/* ============================================================== 2. quota for every file kind */

describe("2 · telemetry counts against quota and the disk reserve; open uploads are capped", () => {
  beforeEach(fresh);
  let token = "";
  const start = async (cid: string, files: { ext: string; size: number }[]) => {
    const { POST } = await import("@/app/api/device/uploads/route");
    const name = `${cid} Test Loop`;
    return POST(
      new Request("http://lapboard.test/api/device/uploads", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ name, files: files.map((f) => ({ name: `${name}.${f.ext}`, size: f.size })) }),
      }),
    );
  };
  const setup = async (quota: number) => {
    const { seedUser } = await import("./users");
    seedUser(1);
    seedUser(2);
    const { run } = await import("@/lib/db");
    run("UPDATE users SET quota_bytes = ? WHERE id = 2", quota);
    token = (await import("@/lib/tokens")).createDevice(2, "Phone").token;
  };

  it("telemetry goes up to quota + 1 GB, then 507 with a message", async () => {
    await setup(1_000);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 900 }])).status).toBe(200);
    // over the quota but inside the 1 GB grace: still accepted
    expect((await start("Log-20261201-110000", [{ ext: "csv", size: 5_000 }])).status).toBe(200);
    const r = await start("Log-20261201-120000", [{ ext: "csv", size: GB }]);
    expect(r.status).toBe(507);
    const b = await r.json();
    expect(b.code).toBe("quota");
    expect(b.error).toMatch(/storage is full/);
  });

  it("telemetry is refused when the disk would drop under the reserve", async () => {
    await setup(50 * GB);
    (await import("@/lib/quota")).setDiskProbe(() => ({ total: 100 * GB, free: 10 * GB + 100 }));
    const r = await start("Log-20261201-100000", [{ ext: "csv", size: 1_000 }]);
    expect(r.status).toBe(507);
    expect((await r.json()).code).toBe("disk");
  });

  it("a telemetry chunk past quota + grace is 507", async () => {
    await setup(1_000);
    const { checkChunk } = await import("@/lib/quota");
    expect(checkChunk(2, "csv", 500)).toBeNull();
    expect(checkChunk(2, "csv", GB + 2_000)?.status).toBe(507);
    expect(checkChunk(2, "txt", GB + 2_000)?.body.code).toBe("quota");
  });

  it("per-kind size limits are realistic: csv and tad 128 MB, txt 4 MB", async () => {
    await setup(50 * GB);
    const MB = 1024 * 1024;
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 128 * MB + 1 }])).status).toBe(400);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 10 }, { ext: "txt", size: 4 * MB + 1 }])).status).toBe(400);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 10 }, { ext: "tad", size: 128 * MB + 1 }])).status).toBe(400);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 5 * MB }, { ext: "txt", size: 4 * MB }])).status).toBe(200);
  });

  it("at most 5 open uploads; a resume of an open one still works", async () => {
    await setup(50 * GB);
    for (let i = 0; i < 5; i++) expect((await start(`Log-20261201-10000${i}`, [{ ext: "csv", size: 100 }])).status).toBe(200);
    const r = await start("Log-20261201-100009", [{ ext: "csv", size: 100 }]);
    expect(r.status).toBe(429);
    const b = await r.json();
    expect(b.code).toBe("uploads");
    expect(b.error).toMatch(/5 uploads still in progress/);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 100 }])).status).toBe(200);
  });

  it("declared bytes are reserved at start: two videos that each fit but not together can't both start", async () => {
    await setup(10_000);
    expect((await start("Log-20261201-100000", [{ ext: "csv", size: 10 }, { ext: "mp4", size: 6_000 }])).status).toBe(200);
    const r = await start("Log-20261201-110000", [{ ext: "csv", size: 10 }, { ext: "mp4", size: 6_000 }]);
    expect(r.status).toBe(507);
    expect((await r.json()).code).toBe("quota");
  });
});

/* ============================================================== 3. client address */

describe("3 · the client address is never the spoofable leftmost X-Forwarded-For entry", () => {
  beforeEach(fresh);

  it("X-Real-IP wins, else the rightmost X-Forwarded-For hop; TRUST_PROXY=false believes no header", async () => {
    const { clientIp, clientKey } = await import("@/lib/ratelimit");
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9", "x-real-ip": "198.51.100.7" }))).toBe("198.51.100.7");
    expect(clientKey(new Request("http://x/", { headers: { "x-forwarded-for": "1.1.1.1, 2001:db8:1:2:3:4:5:6" } }))).toBe("2001:db8:1:2::/64");
    process.env.TRUST_PROXY = "false";
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" }))).toBe("direct");
    delete process.env.TRUST_PROXY;
    const { clientIp: adminIp } = await import("@/lib/admin");
    expect(adminIp(new Request("http://x/", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } }))).toBe("203.0.113.9");
  });

  it("a fresh fake leftmost entry per request doesn't get around the sign-up limit, and last_ip is the real hop", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const go = (i: number) => POST(post({ email: `u${i}@b.cd`, password: "a fine passphrase" }, { ip: `10.${i}.${i}.${i}, 203.0.113.9` }));
    for (let i = 0; i < 5; i++) expect((await go(i)).status).toBe(200);
    expect((await go(9)).status).toBe(429);

    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "ip@x.test", password: PW, verified: true });
    await signIn(u.id);
    jar.headers = new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.50" });
    await me();
    const { one } = await import("@/lib/db");
    expect(one<{ ip: string }>("SELECT last_ip AS ip FROM users WHERE id = ?", u.id)!.ip).toBe("203.0.113.50");
  });
});

/* ============================================================== 4. live share options */

describe("4 · share-sheet live links only open /s/<token>, not /live/<id>?share=", () => {
  beforeEach(fresh);

  it("a new live share (hide the ends) is refused by the old live path and its stream; old-style links still work until edited", async () => {
    const { seedUser } = await import("./users");
    seedUser(1);
    const live = await import("@/lib/live");
    const { LiveBatch } = await import("@/lib/live-shared");
    const T0 = Date.now();
    const id = "Log-20261203-171500";
    live.ingestBatch(1, LiveBatch.parse({ liveId: id, seq: 1, startedAt: T0, mode: "circuit", trackId: null, trackName: "Loop", points: [[T0, 45.1, -123.4, 20, 90, 3]], state: { lap: 1, sector: 1, lapElapsedS: 1, bestLapS: null, events: [] }, ended: false }), T0);
    const shares = await import("@/lib/shares");
    const made = shares.createShare(1, { kind: "live", target: id, options: { hideEnds: true, video: false } })!;
    const tok = made.path.slice(3);
    expect(shares.resolveShare(tok)).not.toBeNull(); // works at /s/<token>
    expect(live.shareValid(id, tok)).toBe(false);
    expect(live.liveAccess(null, id, tok)).toBeNull();
    const { GET } = await import("@/app/api/live/[id]/stream/route");
    const ctx = { params: Promise.resolve({ id: encodeURIComponent(id) }) };
    expect((await GET(new Request(`http://x/api/live/x/stream?share=${tok}`), ctx)).status).toBe(401);
    const media = await import("@/app/api/live/[id]/media/route");
    expect((await media.GET(new Request(`http://x/api/live/x/media?share=${tok}`), ctx)).status).toBe(401);

    // The owner's old "share live" button (and migrated links) still open the old path…
    const legacy = live.createShare(1, id)!;
    expect(live.shareValid(id, legacy)).toBe(true);
    // …until its options are changed in the share sheet: then only /s applies them.
    const row = shares.listShares(1).find((s) => s.kind === "live" && s.id !== made.id)!;
    expect(shares.updateShare(1, row.id, { options: { hideEnds: true } })).toBe(true);
    expect(live.shareValid(id, legacy)).toBe(false);
  });
});

/* ============================================================== 5 + 6. re-auth, devices on reset / sign-out */

describe("5 · dangerous changes need re-authentication", () => {
  beforeEach(fresh);

  it("adding a passkey and setting up TOTP need the password", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "r@x.test", password: PW, verified: true });
    await signIn(u.id);
    const pk = await import("@/app/api/account/passkeys/route");
    expect((await pk.POST(post({ step: "options" }))).status).toBe(403);
    expect((await pk.POST(post({ step: "options", password: "wrong password" }))).status).toBe(403);
    expect((await pk.POST(post({ step: "options", password: PW }))).status).toBe(200);
    const totp = await import("@/app/api/account/totp/route");
    expect((await totp.POST(post({ action: "setup" }))).status).toBe(403);
    expect((await totp.POST(post({ action: "setup", password: PW }))).status).toBe(200);
  });

  it("removing a passkey needs the password and a second factor", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "r@x.test", password: PW, verified: true });
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('k1', ?, x'00', 0, 'Key', ?)", u.id, now());
    const codes = (await import("@/lib/mfa")).newRecoveryCodes(u.id);
    await signIn(u.id);
    const route = await import("@/app/api/account/passkeys/[id]/route");
    const ctx = { params: Promise.resolve({ id: "k1" }) };
    const del = (body: unknown) => route.DELETE(post(body, { method: "DELETE" }), ctx);
    expect((await del({})).status).toBe(403);
    expect((await del({ password: PW })).status).toBe(403);
    expect((await del({ password: PW, code: codes[0] })).status).toBe(200);
  });

  it("a pairing code needs a session younger than 15 minutes, or the password", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "p@x.test", password: PW, verified: true });
    const devices = await import("@/app/api/devices/route");
    await signIn(u.id);
    expect((await devices.POST(post({ name: "Pixel" }))).status).toBe(200);
    await signIn(u.id, 20 * 60);
    const r = await devices.POST(post({ name: "Pixel" }));
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("reauth_required");
    expect((await devices.POST(post({ name: "Pixel", password: "wrong password" }))).status).toBe(403);
    expect((await devices.POST(post({ name: "Pixel", password: PW }))).status).toBe(200);
  });

  it("a password reset unpairs phones and mails the passkeys and phones; sign out everywhere unpairs phones too", async () => {
    const { createUser, issueEmailToken } = await import("@/lib/users");
    const u = await createUser({ email: "z@x.test", password: PW, verified: true });
    const { createDevice, deviceFromRequest, listDevices } = await import("@/lib/tokens");
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('k1', ?, x'00', 0, 'Strange key', ?)", u.id, now());
    const phone = createDevice(u.id, "Attacker phone").token;
    const bearer = (t: string) => new Request("http://x/", { headers: { authorization: `Bearer ${t}` } });
    expect(deviceFromRequest(bearer(phone))).not.toBeNull();

    const token = issueEmailToken(u.id, "reset");
    const reset = await import("@/app/api/auth/reset/route");
    expect((await reset.POST(post({ token, password: "a brand new passphrase" }))).status).toBe(200);
    expect(deviceFromRequest(bearer(phone))).toBeNull();
    expect(listDevices(u.id)).toEqual([]);
    const mail = (await outbox()).find((m) => m.subject === "Check what can sign in to your Lapboard account")!;
    expect(mail.to_addr).toBe("z@x.test");
    expect(mail.text).toContain("Strange key");
    expect(mail.text).toContain("Attacker phone");
    expect(mail.text).toContain("https://lapboard.example/account");

    const phone2 = createDevice(u.id, "Phone 2").token;
    await signIn(u.id);
    const so = await import("@/app/api/account/signout/route");
    expect((await so.POST(post({}))).status).toBe(200);
    expect(deviceFromRequest(bearer(phone2))).toBeNull();
  });
});

describe("6 · device shares never fall through to a profile share", () => {
  beforeEach(fresh);

  it("kind 'profile' (or anything unknown) from the phone is refused and creates nothing", async () => {
    const { seedUser } = await import("./users");
    seedUser(2);
    const token = (await import("@/lib/tokens")).createDevice(2, "Phone").token;
    const { POST } = await import("@/app/api/device/shares/route");
    const r = await POST(
      new Request("http://x/api/device/shares", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ kind: "profile", target: "" }) }),
    );
    expect(r.status).toBe(400);
    const { one } = await import("@/lib/db");
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM shares")!.n).toBe(0);
    const always = await POST(
      new Request("http://x/api/device/shares", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ kind: "live_always", target: "" }) }),
    );
    expect(always.status).toBe(200);
  });
});

/* ============================================================== 7. PUBLIC_URL */

describe("7 · links never come from the Host or X-Forwarded-Host header", () => {
  beforeEach(fresh);
  const env = process.env as Record<string, string | undefined>;

  it("without PUBLIC_URL: development uses localhost, production refuses, and health says so", async () => {
    delete process.env.PUBLIC_URL;
    const { publicUrl, PublicUrlError, configProblems } = await import("@/lib/mail");
    const forged = new Request("http://lapboard.test/api/x", { headers: { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" } });
    expect(publicUrl(forged)).not.toContain("evil");
    const was = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      expect(() => publicUrl(forged)).toThrow(PublicUrlError);
      expect(configProblems().join(" ")).toMatch(/PUBLIC_URL is not set/);
      const { relyingParty } = await import("@/lib/passkeys");
      expect(() => relyingParty(forged)).toThrow(PublicUrlError);
    } finally {
      env.NODE_ENV = was;
    }
  });

  it("a forged X-Forwarded-Host doesn't reach the reset mail", async () => {
    delete process.env.PUBLIC_URL;
    const { createUser } = await import("@/lib/users");
    await createUser({ email: "me@x.test", password: PW, verified: true });
    const forgot = await import("@/app/api/auth/forgot/route");
    await forgot.POST(post({ email: "me@x.test" }, { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } }));
    const m = (await outbox())[0];
    expect(m.text).toContain("/reset?token=");
    expect(m.text).not.toContain("evil.example");
  });

  it("the deploy files document PUBLIC_URL as required", () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    expect(readFileSync(path.join(root, ".env.example"), "utf8")).toMatch(/Required in production:\n(#[^\n]*\n)*PUBLIC_URL=/);
    expect(readFileSync(path.join(root, "docker-compose.yml"), "utf8")).toMatch(/Required:[^\n]*\n(\s*#[^\n]*\n)*\s*PUBLIC_URL:/);
    expect(readFileSync(path.join(root, "README.md"), "utf8")).toMatch(/PUBLIC_URL[^\n]*required/i);
  });
});

/* ============================================================== 8. pre-hijack */

describe("8 · an unverified account can't add second factors; the first verification wipes old ones", () => {
  beforeEach(fresh);

  it("TOTP and passkeys need a confirmed email", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "unv@x.test", password: PW });
    await signIn(u.id);
    const totp = await import("@/app/api/account/totp/route");
    const t = await totp.POST(post({ action: "setup", password: PW }));
    expect(t.status).toBe(403);
    expect((await t.json()).code).toBe("email_unverified");
    const pk = await import("@/app/api/account/passkeys/route");
    expect((await pk.POST(post({ step: "options", password: PW }))).status).toBe(403);
  });

  it("verifying an address for the first time removes factors set up before, and signs everything out", async () => {
    const { createUser, getUserById, issueEmailToken } = await import("@/lib/users");
    const u = await createUser({ email: "victim@x.test", password: PW });
    const { run, now, one } = await import("@/lib/db");
    run("INSERT INTO passkeys (id, user_id, public_key, counter, name, created_at) VALUES ('evil', ?, x'00', 0, 'Planted', ?)", u.id, now());
    run("UPDATE users SET totp_secret = 'x', totp_enabled_at = ? WHERE id = ?", now(), u.id);
    (await import("@/lib/mfa")).newRecoveryCodes(u.id);
    await signIn(u.id);
    const token = issueEmailToken(u.id, "verify");
    const page = (await import("@/app/(login)/verify/page")).default;
    await page({ searchParams: Promise.resolve({ token }) });
    const after = getUserById(u.id)!;
    expect(after.email_verified_at).not.toBeNull();
    expect(after.totp_enabled_at).toBeNull();
    expect(after.epoch).toBe(u.epoch + 1);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?", u.id)!.n).toBe(0);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?", u.id)!.n).toBe(0);
    expect(await me()).toBeNull();
  });
});

/* ============================================================== 9. open redirect */

describe("9 · ?next= only goes to a path on this site", () => {
  it("refuses other hosts, protocol-relative and backslash tricks", async () => {
    const { safeNext } = await import("@/lib/safe-next");
    const o = "https://lapboard.example";
    for (const bad of ["//evil.com", "/\\evil.com", "/\\/evil.com", "https://evil.com", "javascript:alert(1)", "evil.com", "/\tevil", "\\\\evil.com", ""]) {
      expect(safeNext(bad, o), bad).toBe("/");
    }
    expect(safeNext("/sessions/abc?tab=laps#x", o)).toBe("/sessions/abc?tab=laps#x");
    expect(safeNext(null, o)).toBe("/");
    // the login form uses it
    expect(readFileSync(path.resolve(import.meta.dirname, "../app/(login)/login/LoginForm.tsx"), "utf8")).toContain("safeNext(");
  });
});

/* ============================================================== minor */

describe("minor · /setup, og.png caching, plain sign-out", () => {
  beforeEach(fresh);

  it("/setup on a site with data or accounts nobody can sign in to needs SETUP_TOKEN", async () => {
    const { run, now } = await import("@/lib/db");
    run("INSERT INTO users (id, email, pass_hash, role, created_at) VALUES (1, 'owner@lapboard.local', '', 'admin', ?)", now());
    const { POST } = await import("@/app/api/auth/setup/route");
    const body = { email: "me@x.test", password: "a fine passphrase" };
    const noEnv = await POST(post(body));
    expect(noEnv.status).toBe(403);
    expect((await noEnv.json()).code).toBe("setup_token");
    process.env.SETUP_TOKEN = "s3tup-token-0123456789";
    expect((await POST(post({ ...body, setupToken: "wrong-token-0123456789" }))).status).toBe(403);
    expect((await POST(post({ ...body, setupToken: "s3tup-token-0123456789" }))).status).toBe(200);
  });

  it("a truly empty install still sets up without a token", async () => {
    const { POST } = await import("@/app/api/auth/setup/route");
    expect((await POST(post({ email: "me@x.test", password: "a fine passphrase" }))).status).toBe(200);
  });

  it("share preview images are not cached by shared caches", () => {
    const src = readFileSync(path.resolve(import.meta.dirname, "../app/(share)/s/[token]/og.png/route.tsx"), "utf8");
    expect(src).toContain(`"cache-control": "private, no-store"`);
    expect(src).not.toMatch(/cache-control": "public/);
  });

  it("signing out revokes that cookie (a copy stops working); other browsers stay signed in", async () => {
    const { createUser } = await import("@/lib/users");
    const u = await createUser({ email: "lo@x.test", password: PW, verified: true });
    const a = await cookieFor(u.id);
    const b = await cookieFor(u.id);
    const { POST } = await import("@/app/api/auth/logout/route");
    const r = await POST(post({}, { headers: { accept: "application/json" }, cookies: { lb_session: a } }));
    expect(r.status).toBe(200);
    expect(setCookie(r, "lb_session")).toBe("");
    jar.cookie = a;
    expect(await me()).toBeNull();
    jar.cookie = b;
    expect((await me())?.id).toBe(u.id);
  });
});

