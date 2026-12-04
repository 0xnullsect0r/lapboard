/**
 * Admin (docs/spec/accounts.md, "Admin"): every /api/admin route and page is 404 to a
 * signed-in non-admin (401 signed out); the admin's user actions do what they say and are
 * audited; health and the audit log; "view as" is read-only and every view is audited.
 * Uses the real lib/session with signed cookies, like the IDOR suite.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loopAnalysis } from "./fixtures/loop";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));

const ADMIN = 1;
const B = 3;
const GB = 1024 ** 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers of every shape
type Handler = (req: Request, ctx: any) => Promise<Response> | Response;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each route has its own params type
const params = (p: Record<string, string | number>): { params: Promise<any> } => ({ params: Promise.resolve(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, encodeURIComponent(String(v))]))) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each page has its own params type
const pageProps = (p: Record<string, string | number>, sp: Record<string, string> = {}): { params: Promise<any>; searchParams: Promise<any> } => ({ ...params(p), searchParams: Promise.resolve(sp) });
function rq(method: string, body?: unknown, url = "http://lapboard.test/api/x") {
  return new Request(url, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function as(uid: number | null) {
  if (uid == null) return void (jar.cookie = undefined);
  const { signSession } = await import("@/lib/jwt");
  const { getUserById } = await import("@/lib/users");
  const u = getUserById(uid)!;
  jar.cookie = await signSession({ uid, adm: u.role === "admin", ep: u.epoch, ss: (await import("@/lib/users")).sessionSalt(uid)! });
}

let bSid = "";

async function session(uid: number, cid: string) {
  const { startUpload, setReceived, completeUpload, storeAnalysis, renderDone } = await import("@/lib/ingest");
  const { rawPath, renderPath } = await import("@/lib/storage");
  const name = `${cid} Test Loop`;
  const s = startUpload(uid, { name, files: [{ name: `${name}.csv`, size: 3 }, { name: `${name}.mp4`, size: 100 }] }, "device:test");
  mkdirSync(path.dirname(rawPath(s.id, "csv")), { recursive: true });
  writeFileSync(rawPath(s.id, "csv"), "abc");
  setReceived(s.id, "csv", 3);
  writeFileSync(rawPath(s.id, "video"), Buffer.alloc(100, 1));
  setReceived(s.id, "video", 100);
  completeUpload(s.id);
  storeAnalysis(s.id, loopAnalysis({ pace: [1, 1.02], track: "Test Loop" }));
  mkdirSync(path.dirname(renderPath(s.id)), { recursive: true });
  writeFileSync(renderPath(s.id), Buffer.alloc(50, 2));
  renderDone(s.id);
  return s.id;
}

beforeEach(async () => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-admin-"));
  process.env.JWT_SECRET = "admin-test-secret-".padEnd(48, "x");
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  (await import("@/lib/mail")).setMailTransport(async () => {});
  (await import("@/lib/quota")).setDiskProbe(() => ({ total: 1000 * GB, free: 500 * GB }));
  const { seedUser } = await import("./users");
  seedUser(ADMIN, { email: "owner@test.local" });
  seedUser(B, { email: "b@test.local" });
  bSid = await session(B, "Log-20261201-100000");
  jar.cookie = undefined;
});

const routes = async () => ({
  users: await import("@/app/api/admin/users/route"),
  user: await import("@/app/api/admin/users/[id]/route"),
  health: await import("@/app/api/admin/health/route"),
  audit: await import("@/app/api/admin/audit/route"),
  file: await import("@/app/api/admin/users/[id]/sessions/[sid]/file/[kind]/route"),
});

describe("admin routes refuse non-admins", () => {
  it("404 to a signed-in user, 401 signed out, for every handler", async () => {
    const r = await routes();
    const calls: [Handler, Request, Record<string, string | number>][] = [
      [r.users.GET, rq("GET"), {}],
      [r.user.GET, rq("GET"), { id: ADMIN }],
      [r.user.PATCH, rq("PATCH", { quotaGB: 999 }), { id: B }],
      [r.user.POST, rq("POST", { action: "mark_verified" }), { id: B }],
      [r.user.POST, rq("POST", { action: "disable" }), { id: ADMIN }],
      [r.user.DELETE, rq("DELETE", { confirm: "owner@test.local" }), { id: ADMIN }],
      [r.health.GET, rq("GET"), {}],
      [r.audit.GET, rq("GET"), {}],
      [r.file.GET, rq("GET"), { id: B, sid: bSid, kind: "render" }],
    ];
    await as(B);
    for (const [h, req, p] of calls) expect((await h(req.clone(), params(p))).status, h.name).toBe(404);
    await as(null);
    for (const [h, req, p] of calls) expect((await h(req.clone(), params(p))).status).toBe(401);
    const { one } = await import("@/lib/db");
    expect(one("SELECT quota_bytes AS q FROM users WHERE id = ?", B)).toEqual({ q: 50 * GB });
    expect(one("SELECT disabled_at AS d FROM users WHERE id = ?", ADMIN)).toEqual({ d: null });
  });

  it("a role change in the database wins over the cookie's claim", async () => {
    await as(B);
    const { run } = await import("@/lib/db");
    run("UPDATE users SET role = 'admin' WHERE id = ?", B);
    await as(B); // cookie says adm
    run("UPDATE users SET role = 'user' WHERE id = ?", B);
    expect((await (await routes()).users.GET(rq("GET"))).status).toBe(404);
  });

  it("admin pages 404 for a non-admin (view-as included) and audit nothing", async () => {
    await as(B);
    const users = (await import("@/app/(app)/admin/page")).default;
    await expect(users(pageProps({}))).rejects.toThrow();
    const view = (await import("@/app/(app)/admin/users/[id]/view/sessions/[sid]/page")).default;
    await expect(view(pageProps({ id: B, sid: bSid }))).rejects.toThrow();
    const { one } = await import("@/lib/db");
    expect(one("SELECT COUNT(*) AS n FROM audit WHERE action = 'admin.view_as'")).toEqual({ n: 0 });
  });
});

describe("admin actions", () => {
  beforeEach(() => as(ADMIN));

  it("lists and searches users with storage and sessions", async () => {
    const r = await routes();
    const all = await (await r.users.GET(rq("GET"))).json();
    expect(all.total).toBe(2);
    const b = all.rows.find((u: { id: number }) => u.id === B);
    expect(b).toMatchObject({ email: "b@test.local", verified: true, twoFactor: false, sessions: 1, used: 153, quota: 50 * GB });
    const q = await (await r.users.GET(rq("GET", undefined, "http://x/api?q=b%40test"))).json();
    expect(q.rows.map((u: { id: number }) => u.id)).toEqual([B]);
    expect((await (await r.users.GET(rq("GET", undefined, "http://x/api?q=%25"))).json()).total).toBe(0);
  });

  it("changes a quota (audited)", async () => {
    const r = await routes();
    expect((await r.user.PATCH(rq("PATCH", { quotaGB: 2 }), params({ id: B }))).status).toBe(200);
    const { one } = await import("@/lib/db");
    expect(one("SELECT quota_bytes AS q FROM users WHERE id = ?", B)).toEqual({ q: 2 * GB });
    expect((await r.user.PATCH(rq("PATCH", { quotaGB: -1 }), params({ id: B }))).status).toBe(400);
    expect((await r.user.PATCH(rq("PATCH", { quotaGB: 1 }), params({ id: 999 }))).status).toBe(404);
    expect(one("SELECT action, actor_id, target_user_id FROM audit WHERE action = 'admin.quota'")).toEqual({ action: "admin.quota", actor_id: ADMIN, target_user_id: B });
  });

  it("disable signs the user out everywhere and unpairs phones; enable lets them back in; can't disable yourself", async () => {
    const r = await routes();
    const { createDevice, deviceFromRequest } = await import("@/lib/tokens");
    const { token } = createDevice(B, "Phone");
    await as(B);
    const bCookie = jar.cookie;
    await as(ADMIN);
    expect((await r.user.POST(rq("POST", { action: "disable" }), params({ id: B }))).status).toBe(200);
    expect(deviceFromRequest(new Request("http://x", { headers: { authorization: `Bearer ${token}` } }))).toBeNull();
    jar.cookie = bCookie;
    const { getUser } = await import("@/lib/session");
    expect(await getUser()).toBeNull();
    await as(ADMIN);
    expect((await r.user.POST(rq("POST", { action: "enable" }), params({ id: B }))).status).toBe(200);
    jar.cookie = bCookie;
    expect(await getUser()).toBeNull(); // the old cookie stays dead (epoch bumped)
    await as(B);
    expect((await getUser())?.id).toBe(B);
    await as(ADMIN);
    expect((await r.user.POST(rq("POST", { action: "disable" }), params({ id: ADMIN }))).status).toBe(400);
  });

  it("resend verification, mark verified, reset 2FA", async () => {
    const r = await routes();
    const { run, one, all } = await import("@/lib/db");
    run("UPDATE users SET email_verified_at = NULL, totp_secret = 'x', totp_enabled_at = 1 WHERE id = ?", B);
    run("INSERT INTO passkeys (id, user_id, public_key, created_at) VALUES ('pk1', ?, x'00', 1)", B);
    run("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, 'h')", B);
    expect((await r.user.POST(rq("POST", { action: "resend_verification" }), params({ id: B }))).status).toBe(200);
    expect(all<{ to_addr: string; text: string }>("SELECT to_addr, text FROM outbox")).toEqual([{ to_addr: "b@test.local", text: expect.stringContaining("/verify?token=") }]);
    expect((await r.user.POST(rq("POST", { action: "mark_verified" }), params({ id: B }))).status).toBe(200);
    expect(one<{ v: number | null }>("SELECT email_verified_at AS v FROM users WHERE id = ?", B)!.v).not.toBeNull();
    expect((await r.user.POST(rq("POST", { action: "resend_verification" }), params({ id: B }))).status).toBe(400);
    expect((await r.user.POST(rq("POST", { action: "reset_2fa" }), params({ id: B }))).status).toBe(200);
    expect(one("SELECT totp_secret, totp_enabled_at FROM users WHERE id = ?", B)).toEqual({ totp_secret: null, totp_enabled_at: null });
    expect(one("SELECT COUNT(*) AS n FROM passkeys")).toEqual({ n: 0 });
    expect(one("SELECT COUNT(*) AS n FROM recovery_codes")).toEqual({ n: 0 });
    const actions = all<{ action: string }>("SELECT action FROM audit WHERE actor_id = ? ORDER BY id", ADMIN).map((a) => a.action);
    expect(actions).toEqual(["admin.resend_verification", "admin.mark_verified", "admin.reset_2fa"]);
  });

  it("delete needs the typed email, removes rows and files, keeps only an email hash in the audit", async () => {
    const r = await routes();
    const { one } = await import("@/lib/db");
    const { sessionDir } = await import("@/lib/storage");
    expect(existsSync(sessionDir(bSid))).toBe(true);
    expect((await r.user.DELETE(rq("DELETE", { confirm: "nope@test.local" }), params({ id: B }))).status).toBe(400);
    expect((await r.user.DELETE(rq("DELETE", { confirm: "owner@test.local" }), params({ id: ADMIN }))).status).toBe(400);
    const ok = await r.user.DELETE(rq("DELETE", { confirm: "B@test.local " }), params({ id: B }));
    expect(ok.status).toBe(200);
    expect(one("SELECT 1 AS x FROM users WHERE id = ?", B)).toBeFalsy();
    expect(one("SELECT 1 AS x FROM sessions WHERE id = ?", bSid)).toBeFalsy();
    expect(one("SELECT 1 AS x FROM files WHERE session_id = ?", bSid)).toBeFalsy();
    expect(existsSync(sessionDir(bSid))).toBe(false);
    const a = one<{ detail: string }>("SELECT detail FROM audit WHERE action = 'admin.delete_user'")!;
    expect(a.detail).toMatch(/^email_sha256:[0-9a-f]{64} sessions:1$/);
    expect(a.detail).not.toContain("b@test");
  });

  it("health: disk (red under 20 GB), storage by kind, queue per user, outbox, 30 days", async () => {
    const r = await routes();
    const { setDiskProbe } = await import("@/lib/quota");
    let h = await (await r.health.GET()).json();
    expect(h.disk).toEqual({ total: 1000 * GB, free: 500 * GB, red: false });
    expect(h.byKind).toEqual([
      { kind: "csv", bytes: 3, files: 1 },
      { kind: "render", bytes: 50, files: 1 },
      { kind: "video", bytes: 100, files: 1 },
    ]);
    expect(h.queue).toEqual([expect.objectContaining({ user_id: B, email: "b@test.local" })]);
    expect(h.days).toHaveLength(30);
    expect(h.days.at(-1).signups).toBe(2);
    expect(h.outbox).toBeTruthy();
    expect(h.dbBytes).toBeGreaterThan(0);
    setDiskProbe(() => ({ total: 100 * GB, free: 19 * GB }));
    h = await (await r.health.GET()).json();
    expect(h.disk.red).toBe(true);
  });

  it("audit log filters by action prefix and user, and pages", async () => {
    const { audit } = await import("@/lib/users");
    for (let i = 0; i < 60; i++) audit("auth.login_failed", { target: B });
    audit("admin.quota", { actor: ADMIN, target: B });
    const r = await routes();
    const p1 = await (await r.audit.GET(rq("GET", undefined, "http://x/api?action=auth.login"))).json();
    expect(p1).toMatchObject({ total: 60, page: 1, pages: 2 });
    expect(p1.rows).toHaveLength(50);
    const p2 = await (await r.audit.GET(rq("GET", undefined, "http://x/api?action=auth.login&page=2"))).json();
    expect(p2.rows).toHaveLength(10);
    const adm = await (await r.audit.GET(rq("GET", undefined, "http://x/api?action=admin.&user=b%40test.local"))).json();
    expect(adm.rows).toEqual([expect.objectContaining({ action: "admin.quota", actor_email: "owner@test.local", target_email: "b@test.local" })]);
    // LIKE wildcards in the filter are literal
    expect((await (await r.audit.GET(rq("GET", undefined, "http://x/api?action=%25"))).json()).total).toBe(0);
  });
});

describe("view as", () => {
  beforeEach(() => as(ADMIN));

  it("renders the user's sessions, a session and tracks read-only; every view is audited", async () => {
    const { all } = await import("@/lib/db");
    const list = (await import("@/app/(app)/admin/users/[id]/view/page")).default;
    const one = (await import("@/app/(app)/admin/users/[id]/view/sessions/[sid]/page")).default;
    const tracks = (await import("@/app/(app)/admin/users/[id]/view/tracks/page")).default;
    const track = (await import("@/app/(app)/admin/users/[id]/view/tracks/[tid]/page")).default;
    const tid = all<{ id: number }>("SELECT id FROM tracks WHERE user_id = ?", B)[0].id;
    const html = async (el: unknown) => (await import("react-dom/server")).renderToStaticMarkup(el as React.ReactElement);
    const listHtml = await html(await list(pageProps({ id: B })));
    expect(listHtml).toContain("Viewing as b@test.local");
    expect(listHtml).toContain(`/admin/users/${B}/view/sessions/${bSid}`);
    const sHtml = await html(await one(pageProps({ id: B, sid: bSid })));
    expect(sHtml).toContain(`/api/admin/users/${B}/sessions/${bSid}/file/render`);
    // read-only: no forms, no write buttons, no links into the owner's own pages or APIs
    expect(sHtml).not.toMatch(/<form|<button|href="\/sessions\/|\/api\/sessions\//);
    await html(await tracks(pageProps({ id: B })));
    await html(await track(pageProps({ id: B, tid })));
    const rows = all<{ actor_id: number; target_user_id: number; detail: string; ip: string }>("SELECT actor_id, target_user_id, detail, ip FROM audit WHERE action = 'admin.view_as' ORDER BY id");
    expect(rows.map((r) => r.detail)).toEqual(["sessions", `session ${bSid}`, "tracks", `track ${tid}`]);
    expect(rows.every((r) => r.actor_id === ADMIN && r.target_user_id === B && r.ip === "203.0.113.9")).toBe(true);
    // a session that isn't B's is 404 (and still audited as an attempt)
    await expect(one(pageProps({ id: B, sid: "Log-19990101-000000" }))).rejects.toThrow();
  });

  it("the admin's cookie can't write the user's data: normal write handlers 404, the media route only serves the overlay", async () => {
    const session = await import("@/app/api/sessions/[id]/route");
    const files = await import("@/app/api/sessions/[id]/file/[kind]/route");
    expect((await session.POST(rq("POST", { action: "delete" }), params({ id: bSid }))).status).toBe(404);
    expect((await session.POST(rq("POST", { action: "drop-raw" }), params({ id: bSid }))).status).toBe(404);
    expect((await session.PATCH(rq("PATCH", { title: "pwned" }), params({ id: bSid }))).status).toBe(404);
    expect((await files.GET(rq("GET"), params({ id: bSid, kind: "csv" }))).status).toBe(404);
    const { one } = await import("@/lib/db");
    expect(one("SELECT title FROM sessions WHERE id = ?", bSid)).toEqual({ title: expect.not.stringContaining("pwned") });
    expect(one("SELECT received FROM files WHERE session_id = ? AND kind = 'video'", bSid)).toEqual({ received: 100 });
    const media = await import("@/app/api/admin/users/[id]/sessions/[sid]/file/[kind]/route");
    expect((await media.GET(rq("GET"), params({ id: B, sid: bSid, kind: "render" }))).status).toBe(200);
    expect((await media.GET(rq("GET"), params({ id: B, sid: bSid, kind: "video" }))).status).toBe(404);
    expect((await media.GET(rq("GET"), params({ id: B, sid: bSid, kind: "csv" }))).status).toBe(404);
    expect((await media.GET(rq("GET"), params({ id: ADMIN, sid: bSid, kind: "render" }))).status).toBe(404);
    expect(Object.keys(media).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k))).toEqual([]);
  });
});
