/**
 * The internal admin API for the unified admin (lib/internal-admin.ts): the token, the refusal of
 * anything that came through a proxy, every route of the contract, the audit trail of the
 * actor, the single-use view-as link and its read-only session, and /admin's hand-over.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loopAnalysis } from "./fixtures/loop";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const TOKEN = "internal-admin-token-".padEnd(64, "z");
const ACTOR = { id: 7, email: "staff@aricummings.com" };
const GB = 1024 ** 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers of every shape
type Handler = (req: Request, ctx: any) => Promise<Response> | Response;
const params = (p: Record<string, string | number>) => ({ params: Promise.resolve(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]))) });

/** A request as the api container sends it: no proxy headers but the one Next adds itself. */
function rq(method: string, url: string, o: { body?: unknown; token?: string | null; headers?: Record<string, string> } = {}) {
  const h: Record<string, string> = { "x-forwarded-for": "172.18.0.5", ...(o.headers ?? {}) };
  if (o.token !== null) h.authorization = `Bearer ${o.token ?? TOKEN}`;
  if (o.body !== undefined) h["content-type"] = "application/json";
  return new Request(`http://lapboard-web:3000${url}`, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

const routes = {
  users: () => import("@/app/internal/admin/users/route"),
  user: () => import("@/app/internal/admin/users/[id]/route"),
  action: () => import("@/app/internal/admin/users/[id]/[action]/route"),
  audit: () => import("@/app/internal/admin/audit/route"),
  health: () => import("@/app/internal/admin/health/route"),
  stats: () => import("@/app/internal/admin/stats/route"),
};

async function call(name: keyof typeof routes, method: "GET" | "POST", url: string, p: Record<string, string | number> = {}, o: Parameters<typeof rq>[2] = {}) {
  const mod = (await routes[name]()) as unknown as Record<string, Handler>;
  return mod[method](rq(method, url, o), params(p));
}

async function upload(uid: number, cid: string) {
  const { startUpload, setReceived, completeUpload, storeAnalysis } = await import("@/lib/ingest");
  const { rawPath } = await import("@/lib/storage");
  const name = `${cid} Test Loop`;
  const s = startUpload(uid, { name, files: [{ name: `${name}.csv`, size: 3 }] }, "device:test");
  mkdirSync(path.dirname(rawPath(s.id, "csv")), { recursive: true });
  writeFileSync(rawPath(s.id, "csv"), "abc");
  setReceived(s.id, "csv", 3);
  completeUpload(s.id);
  storeAnalysis(s.id, loopAnalysis({ pace: [1, 1.02], track: "Test Loop" }));
  return s.id;
}

beforeEach(async () => {
  vi.unstubAllEnvs();
  jar.cookie = undefined;
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-internal-"));
  process.env.JWT_SECRET = "internal-test-secret-".padEnd(48, "x");
  vi.stubEnv("LAPBOARD_ADMIN_TOKEN", TOKEN);
  vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
  (await import("@/lib/quota")).setDiskProbe(() => ({ total: 1000 * GB, free: 500 * GB }));
  const { seedUser } = await import("./users");
  seedUser(1, { email: "owner@test.local" });
  for (let i = 2; i <= 6; i++) seedUser(i, { email: `user${i}@test.local`, verified: i !== 4 });
  await upload(3, "Log-20261201-100000");
  await upload(3, "Log-20261202-100000");
});

describe("the gate", () => {
  it("without a token configured, every route is 404", async () => {
    vi.stubEnv("LAPBOARD_ADMIN_TOKEN", "");
    for (const [n, u] of [["users", "/internal/admin/users"], ["audit", "/internal/admin/audit"], ["health", "/internal/admin/health"], ["stats", "/internal/admin/stats"]] as const) {
      expect((await call(n, "GET", u)).status, n).toBe(404);
    }
    expect((await call("action", "POST", "/internal/admin/users/3/disable", { id: 3, action: "disable" }, { body: { disabled: true, actor: ACTOR } })).status).toBe(404);
    expect((await import("@/lib/users")).getUserById(3)!.disabled_at).toBeNull();
  });

  it("a short token counts as none", async () => {
    vi.stubEnv("LAPBOARD_ADMIN_TOKEN", "short");
    expect((await call("stats", "GET", "/internal/admin/stats", {}, { token: "short" })).status).toBe(404);
  });

  it("reads LAPBOARD_ADMIN_TOKEN_FILE", async () => {
    vi.stubEnv("LAPBOARD_ADMIN_TOKEN", "");
    const f = path.join(process.env.DATA_DIR!, "admin_token");
    writeFileSync(f, `${TOKEN}\n`);
    vi.stubEnv("LAPBOARD_ADMIN_TOKEN_FILE", f);
    expect((await call("stats", "GET", "/internal/admin/stats")).status).toBe(200);
  });

  it("no, or a wrong, bearer token: 401", async () => {
    expect((await call("stats", "GET", "/internal/admin/stats", {}, { token: null })).status).toBe(401);
    expect((await call("stats", "GET", "/internal/admin/stats", {}, { token: TOKEN.slice(0, -1) + "y" })).status).toBe(401);
    expect((await call("stats", "GET", "/internal/admin/stats")).status).toBe(200);
  });

  it("anything that came through a proxy is 404, even with the right token", async () => {
    const proxied: Record<string, string>[] = [
      { "x-real-ip": "203.0.113.9" },
      { forwarded: "for=203.0.113.9;proto=https" },
      { "x-forwarded-for": "203.0.113.9" },
      { "x-forwarded-for": "10.0.0.8, 172.18.0.5" },
      { "x-forwarded-for": "192.168.1.20", "x-real-ip": "192.168.1.20" },
    ];
    for (const headers of proxied) expect((await call("stats", "GET", "/internal/admin/stats", {}, { headers })).status, JSON.stringify(headers)).toBe(404);
    // what Next's own server writes for a direct caller on the private network
    for (const a of ["172.18.0.5", "10.0.0.2", "192.168.0.9", "127.0.0.1", "::1", "::ffff:172.20.0.3", "fd00::5"]) {
      expect((await call("stats", "GET", "/internal/admin/stats", {}, { headers: { "x-forwarded-for": a } })).status, a).toBe(200);
    }
  });

  it("the proxy refuses /internal/ when a proxy header is there, and passes it otherwise", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const via = await proxy(new NextRequest("https://lapboard.aricummings.com/internal/admin/stats", { headers: { "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" } }));
    expect(via.status).toBe(404);
    const direct = await proxy(new NextRequest("http://lapboard-web:3000/internal/admin/stats", { headers: { "x-forwarded-for": "172.18.0.5" } }));
    expect(direct.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("reads", () => {
  it("GET users: newest first, the contract's fields, cursor paging and search", async () => {
    const r = await call("users", "GET", "/internal/admin/users?limit=4");
    expect(r.status).toBe(200);
    const page = (await r.json()) as { users: Record<string, unknown>[]; next: string | null };
    expect(page.users.map((u) => u.id)).toEqual([6, 5, 4, 3]);
    expect(Object.keys(page.users[0]).sort()).toEqual(["createdAt", "disabled", "email", "emailVerified", "id", "lastSeenAt", "name", "passkeyCount", "sessionCount", "totpEnabled"].sort());
    expect(page.users[3]).toMatchObject({ email: "user3@test.local", sessionCount: 2, emailVerified: true, disabled: false, totpEnabled: false, passkeyCount: 0 });
    expect(page.users[2]).toMatchObject({ emailVerified: false });
    expect(String(page.users[0].createdAt)).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(page.next).toBe("3");
    const rest = (await (await call("users", "GET", "/internal/admin/users?limit=4&cursor=3")).json()) as typeof page;
    expect(rest.users.map((u) => u.id)).toEqual([2, 1]);
    expect(rest.next).toBeNull();
    const found = (await (await call("users", "GET", "/internal/admin/users?q=user5")).json()) as typeof page;
    expect(found.users.map((u) => u.id)).toEqual([5]);
    expect((await call("users", "GET", "/internal/admin/users?cursor=abc")).status).toBe(400);
  });

  it("GET users/:id: the user, recent sessions, uploads and storage; unknown is 404", async () => {
    const r = await call("user", "GET", "/internal/admin/users/3", { id: 3 });
    expect(r.status).toBe(200);
    const u = (await r.json()) as Record<string, unknown> & { recentSessions: Record<string, unknown>[] };
    expect(u).toMatchObject({ id: 3, email: "user3@test.local", sessionCount: 2, uploads: 2 });
    expect(typeof u.storageBytes).toBe("number");
    expect(u.recentSessions).toHaveLength(2);
    expect(u.recentSessions[0]).toMatchObject({ track: "Test Loop", laps: 2, status: "ready" });
    expect((await call("user", "GET", "/internal/admin/users/99", { id: 99 })).status).toBe(404);
    expect((await call("user", "GET", "/internal/admin/users/x", { id: "x" })).status).toBe(404);
  });

  it("GET stats counts users, sessions and uploaded files", async () => {
    expect(await (await call("stats", "GET", "/internal/admin/stats")).json()).toEqual({ users: 6, sessions: 2, uploads: 2 });
  });

  it("GET health: version, worker, disk and mail", async () => {
    vi.stubEnv("LAPBOARD_VERSION", "v9.9.9");
    const { markWorkerSeen } = await import("@/lib/jobs");
    markWorkerSeen(1_800_000_000);
    const h = (await (await call("health", "GET", "/internal/admin/health")).json()) as Record<string, Record<string, unknown>> & { version: string };
    expect(h.version).toBe("v9.9.9");
    expect(h.worker).toMatchObject({ running: 0, failed: 0, lastSeenAt: "2027-01-15T08:00:00.000Z" });
    expect(typeof h.worker.queued).toBe("number");
    expect(h.disk).toEqual({ freeBytes: 500 * GB, totalBytes: 1000 * GB });
    expect(h.mail).toMatchObject({ configured: false, pending: 0, lastError: null });
  });
});

describe("writes", () => {
  const post = (id: number | string, action: string, body: unknown) => call("action", "POST", `/internal/admin/users/${id}/${action}`, { id, action }, { body });

  it("need an actor", async () => {
    for (const body of [{}, { actor: { id: "7" } }, { actor: { id: 7 } }, { disabled: true }]) {
      const r = await post(3, "disable", body);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { code: string }).code).toBe("bad_request");
    }
    expect((await post(99, "disable", { disabled: true, actor: ACTOR })).status).toBe(404);
    expect((await post(3, "launch", { actor: ACTOR })).status).toBe(404);
  });

  it("disable and enable: 204, the account signs out, the audit names the staff actor", async () => {
    const { getUserById } = await import("@/lib/users");
    const epoch = getUserById(3)!.epoch;
    expect((await post(3, "disable", { disabled: true, actor: ACTOR })).status).toBe(204);
    expect(getUserById(3)!.disabled_at).not.toBeNull();
    expect(getUserById(3)!.epoch).toBeGreaterThan(epoch);
    expect((await post(3, "disable", { disabled: false, actor: ACTOR })).status).toBe(204);
    expect(getUserById(3)!.disabled_at).toBeNull();
    const audit = (await (await call("audit", "GET", "/internal/admin/audit?limit=2")).json()) as { entries: Record<string, unknown>[] };
    expect(audit.entries[0]).toMatchObject({ action: "admin.enable", actor: { ...ACTOR, source: "admin" }, target: { id: 3, email: "user3@test.local" } });
    expect(audit.entries[1]).toMatchObject({ action: "admin.disable", actor: { ...ACTOR, source: "admin" } });
    const { one } = await import("@/lib/db");
    expect(one<{ actor_id: number | null }>("SELECT actor_id FROM audit WHERE action = 'admin.disable'")!.actor_id).toBeNull();
  });

  it("verify-email and reset-2fa", async () => {
    const { getUserById } = await import("@/lib/users");
    expect((await post(4, "verify-email", { actor: ACTOR })).status).toBe(204);
    expect(getUserById(4)!.email_verified_at).not.toBeNull();
    const { run } = await import("@/lib/db");
    run("UPDATE users SET totp_secret = 'x', totp_enabled_at = 1 WHERE id = 5");
    expect((await post(5, "reset-2fa", { actor: ACTOR })).status).toBe(204);
    expect(getUserById(5)!.totp_enabled_at).toBeNull();
  });

  it("delete: 204, the account and its sessions are gone; the last admin is refused with a code", async () => {
    expect((await post(3, "delete", { actor: ACTOR })).status).toBe(204);
    expect((await import("@/lib/users")).getUserById(3)).toBeNull();
    expect(await (await call("stats", "GET", "/internal/admin/stats")).json()).toMatchObject({ users: 5, sessions: 0 });
    const r = await post(1, "delete", { actor: ACTOR });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: "last_admin" });
  });
});

describe("view as", () => {
  async function link(id = 3) {
    const r = await call("action", "POST", `/internal/admin/users/${id}/view-as`, { id, action: "view-as" }, { body: { actor: ACTOR } });
    expect(r.status).toBe(200);
    return (await r.json()) as { url: string; expiresAt: string };
  }
  /** Opening the link: only a page with a button. */
  const open = async (url: string) => {
    const { GET } = await import("@/app/admin-view/route");
    const u = new URL(url);
    return GET(new Request(`http://lapboard.test${u.pathname}${u.search}`, { headers: { "x-real-ip": "198.51.100.4" } }));
  };
  /** Pressing the button: the form POST with the token, from the page itself. */
  const press = async (url: string, origin = "https://lapboard.aricummings.com") => {
    const { POST } = await import("@/app/admin-view/route");
    const t = new URL(url).searchParams.get("t") ?? "";
    return POST(
      new Request("https://lapboard.aricummings.com/admin-view", {
        method: "POST",
        headers: { "x-real-ip": "198.51.100.4", "content-type": "application/x-www-form-urlencoded", host: "lapboard.aricummings.com", origin },
        body: new URLSearchParams({ t }).toString(),
      }),
    );
  };
  /** A person following the link: open, then press. */
  const redeem = async (url: string) => {
    const page = await open(url);
    return page.status === 200 ? press(url) : page;
  };

  it("the link starts with the configured public origin, and without PUBLIC_URL there is no link", async () => {
    expect((await link()).url.startsWith("https://lapboard.aricummings.com/")).toBe(true);
    vi.stubEnv("PUBLIC_URL", "");
    const r = await call("action", "POST", "/internal/admin/users/3/view-as", { id: 3, action: "view-as" }, { body: { actor: ACTOR } });
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ code: "public_url" });
  });

  it("opening the link (GET, HEAD, a link scanner) never spends it; only the button's POST does", async () => {
    const v = await link();
    for (let i = 0; i < 3; i++) {
      const page = await open(v.url);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('<form method="post" action="/admin-view">');
      expect(html).toContain("user3@test.local");
      expect(page.headers.get("set-cookie")).toBeNull();
    }
    const { one } = await import("@/lib/db");
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM view_as_tokens WHERE used_at IS NOT NULL")!.n).toBe(0);
    // a post from another site is refused and spends nothing
    expect((await press(v.url, "https://evil.example")).status).toBe(403);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM view_as_tokens WHERE used_at IS NOT NULL")!.n).toBe(0);
    expect((await press(v.url)).status).toBe(303);
    expect((await open(v.url)).status).toBe(410);
  });

  it("issues a 60-second link on PUBLIC_URL and audits it", async () => {
    const before = Date.now();
    const v = await link();
    expect(v.url).toMatch(/^https:\/\/lapboard\.aricummings\.com\/admin-view\?t=/);
    const ms = Date.parse(v.expiresAt) - before;
    expect(ms).toBeGreaterThan(55_000);
    expect(ms).toBeLessThanOrEqual(61_000);
    const { one } = await import("@/lib/db");
    expect(one<{ actor_ext: string }>("SELECT actor_ext FROM audit WHERE action = 'admin.view_as_link'")!.actor_ext).toContain(ACTOR.email);
  });

  it("redeems once into a marked, read-only session; a replay gets the refusal page", async () => {
    const v = await link();
    const r = await redeem(v.url);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/");
    const cookie = /lb_session=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")![1];
    const { verifySession } = await import("@/lib/jwt");
    const claims = (await verifySession(cookie))!;
    expect(claims).toMatchObject({ uid: 3, adm: false, va: ACTOR });
    expect(claims.exp - claims.iat).toBe(30 * 60);
    const { one } = await import("@/lib/db");
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM audit WHERE action = 'admin.view_as_start' AND target_user_id = 3")!.n).toBe(1);

    const again = await redeem(v.url);
    expect(again.status).toBe(410);
    expect(again.headers.get("content-type")).toMatch(/text\/html/);
    expect(await again.text()).toContain("already been used");

    // the session signs in as the user and reads, but every write (except signing out) and the exports are refused
    jar.cookie = cookie;
    expect((await (await import("@/lib/session")).getUser())?.id).toBe(3);
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (method: string, p: string) =>
      proxy(new NextRequest(`https://lapboard.aricummings.com${p}`, { method, headers: { cookie: `lb_session=${cookie}`, origin: "https://lapboard.aricummings.com", host: "lapboard.aricummings.com" } }));
    expect((await go("GET", "/sessions")).headers.get("x-middleware-next")).toBe("1");
    expect((await go("GET", "/api/sessions/x")).headers.get("x-middleware-next")).toBe("1");
    for (const [m, p] of [["POST", "/api/settings"], ["PATCH", "/api/sessions/x"], ["DELETE", "/api/devices"], ["POST", "/api/auth/change"], ["GET", "/api/export"], ["GET", "/api/account/export"]]) {
      const res = await go(m, p);
      expect(res.status, `${m} ${p}`).toBe(403);
      expect(await res.json()).toMatchObject({ code: "view_as_read_only" });
    }
    expect((await go("POST", "/api/auth/logout")).headers.get("x-middleware-next")).toBe("1");
    // and it can't upload from the browser either
    const { uploaderFromRequest } = await import("@/lib/tokens");
    const up = await uploaderFromRequest(new Request("https://lapboard.aricummings.com/api/device/uploads", { method: "POST" }));
    expect((up as Response).status).toBe(403);
  });

  it("an expired or forged link is refused", async () => {
    const v = await link();
    const { redeemViewAs } = await import("@/lib/view-as");
    const t = new URL(v.url).searchParams.get("t")!;
    expect(await redeemViewAs(t, Math.floor(Date.now() / 1000) + 61)).toEqual({ ok: false, reason: "expired" });
    const forged = v.url.slice(0, -6) + (v.url.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA");
    expect((await redeem(forged)).status).toBe(403);
    expect((await redeem("https://lapboard.aricummings.com/admin-view")).status).toBe(403);
    // the real one still works once (the expired check above didn't spend it)
    expect((await redeem(v.url)).status).toBe(303);
  });

  it("a disabled account can't be viewed", async () => {
    const { run } = await import("@/lib/db");
    run("UPDATE users SET disabled_at = 1 WHERE id = 3");
    const r = await call("action", "POST", "/internal/admin/users/3/view-as", { id: 3, action: "view-as" }, { body: { actor: ACTOR } });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: "disabled" });
  });
});

describe("Lapboard's own /admin", () => {
  it("redirects (302) to LAPBOARD_ADMIN_REDIRECT when it is set, and works as before when not", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    expect((await proxy(new NextRequest("https://lapboard.aricummings.com/admin"))).status).toBe(307); // signed out: to /login
    vi.stubEnv("LAPBOARD_ADMIN_REDIRECT", "https://admin.aricummings.com/lapboard");
    for (const p of ["/admin", "/admin/users/3", "/admin/health"]) {
      const r = await proxy(new NextRequest(`https://lapboard.aricummings.com${p}`));
      expect(r.status, p).toBe(302);
      expect(r.headers.get("location")).toBe("https://admin.aricummings.com/lapboard");
    }
    expect((await proxy(new NextRequest("https://lapboard.aricummings.com/administrator"))).status).toBe(307);
  });
});
