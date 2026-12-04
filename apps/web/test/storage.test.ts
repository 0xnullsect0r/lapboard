/**
 * Storage, quota and retention (docs/spec/accounts.md): quota math, 507 on upload start and
 * on a chunk, /complete with a partly received video, the 4-day / 14-day retention, the
 * phone's videoRemoved contract, the 90 % mail once per crossing, and the fair job claim.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loopAnalysis } from "./fixtures/loop";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

const GB = 1024 ** 3;
const DAY = 86400;
const A = 2;
const B = 3;

function rq(method: string, o: { token?: string; body?: unknown; raw?: Buffer; url?: string } = {}) {
  const headers: Record<string, string> = {};
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  return new Request(o.url ?? "http://lapboard.test/api/x", {
    method,
    headers,
    body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)),
    ...(o.raw ? { duplex: "half" } : {}),
  } as RequestInit);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each route has its own params type
const p = (x: Record<string, string>): { params: Promise<any> } => ({ params: Promise.resolve(Object.fromEntries(Object.entries(x).map(([k, v]) => [k, encodeURIComponent(v)]))) });

let tokenA = "";
let tokenB = "";

beforeEach(async () => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-storage-"));
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/mail")).setMailTransport(async () => {});
  (await import("@/lib/quota")).setDiskProbe(() => ({ total: 1000 * GB, free: 500 * GB }));
  const { seedUser } = await import("./users");
  seedUser(1);
  seedUser(A);
  seedUser(B);
  const { createDevice } = await import("@/lib/tokens");
  tokenA = createDevice(A, "Phone A").token;
  tokenB = createDevice(B, "Phone B").token;
});

/** A finished session of `uid` with a CSV, a raw video of `video` bytes and (optionally) a render. */
async function session(uid: number, cid: string, o: { video?: number; render?: number } = {}) {
  const { startUpload, setReceived, completeUpload, storeAnalysis, renderDone } = await import("@/lib/ingest");
  const { rawPath, renderPath } = await import("@/lib/storage");
  const name = `${cid} Test Loop`;
  const files = [{ name: `${name}.csv`, size: 3 }, ...(o.video ? [{ name: `${name}.mp4`, size: o.video }] : [])];
  const s = startUpload(uid, { name, files }, "device:test");
  mkdirSync(path.dirname(rawPath(s.id, "csv")), { recursive: true });
  writeFileSync(rawPath(s.id, "csv"), "abc");
  setReceived(s.id, "csv", 3);
  if (o.video) {
    writeFileSync(rawPath(s.id, "video"), Buffer.alloc(o.video, 1));
    setReceived(s.id, "video", o.video);
  }
  expect(completeUpload(s.id).ok).toBe(true);
  storeAnalysis(s.id, loopAnalysis({ pace: [1, 1.02], track: "Test Loop" }));
  if (o.render) {
    mkdirSync(path.dirname(renderPath(s.id)), { recursive: true });
    writeFileSync(renderPath(s.id), Buffer.alloc(o.render, 2));
    renderDone(s.id);
    // what the worker's done route does
    (await import("@/lib/db")).run("UPDATE jobs SET status = 'done' WHERE session_id = ? AND kind = 'render'", s.id);
  }
  return s.id;
}

const setQuota = async (uid: number, bytes: number) => {
  const { run } = await import("@/lib/db");
  const { recomputeUsage } = await import("@/lib/quota");
  run("UPDATE users SET quota_bytes = ? WHERE id = ?", bytes, uid);
  recomputeUsage(uid);
};

describe("quota math", () => {
  it("counts raw files received, renders and nothing dropped; cached and recomputed on chunk, render and delete", async () => {
    const q = await import("@/lib/quota");
    const { one } = await import("@/lib/db");
    expect(one<{ q: number }>("SELECT quota_bytes AS q FROM users WHERE id = ?", A)!.q).toBe(50 * GB);
    const sid = await session(A, "Log-20261201-100000", { video: 2000, render: 500 });
    expect(q.computeUsage(A)).toEqual({ video: 2000, render: 500, telemetry: 3, exports: 0, total: 2503 });
    expect(q.usedBytes(A)).toBe(2503);
    expect(q.usedBytes(B)).toBe(0);
    // cached in users.storage_used
    expect(one<{ u: number }>("SELECT storage_used AS u FROM users WHERE id = ?", A)!.u).toBe(2503);
    const { dropRawVideo, deleteSession } = await import("@/lib/ingest");
    dropRawVideo(sid, "user");
    expect(q.usedBytes(A)).toBe(503);
    expect(deleteSession(A, sid)).toBe(true);
    expect(q.usedBytes(A)).toBe(0);
  });

  it("formats the quota in the 507 text", async () => {
    const q = await import("@/lib/quota");
    expect(q.quotaMessage(50 * GB)).toMatch(/^Your 50 GB of storage is full\./);
    expect(q.fmtGB(1.5 * GB)).toBe("1.5 GB");
  });

  it("mails once when usage crosses 90 %, and again only after dropping back under it", async () => {
    const { all, run } = await import("@/lib/db");
    const { recomputeUsage } = await import("@/lib/quota");
    const mails = () => all<{ to_addr: string; subject: string }>("SELECT to_addr, subject FROM outbox WHERE subject LIKE '%storage%'");
    await setQuota(A, 10_000);
    const sid = await session(A, "Log-20261201-100000", { video: 9_000 });
    expect(mails()).toHaveLength(1);
    expect(mails()[0].to_addr).toBe(`user${A}@test.local`);
    recomputeUsage(A);
    await session(A, "Log-20261201-110000");
    expect(mails()).toHaveLength(1); // still over: no second mail
    const { dropRawVideo } = await import("@/lib/ingest");
    dropRawVideo(sid);
    run("UPDATE users SET quota_bytes = quota_bytes WHERE id = ?", A);
    await session(A, "Log-20261201-120000", { video: 9_500 });
    expect(mails()).toHaveLength(2);
  });
});

describe("507 on upload", () => {
  const start = async (token: string, cid: string, video?: number) => {
    const { POST } = await import("@/app/api/device/uploads/route");
    const name = `${cid} Test Loop`;
    const files = [{ name: `${name}.csv`, size: 3 }, ...(video ? [{ name: `${name}.mp4`, size: video }] : [])];
    return POST(rq("POST", { token, body: { name, files } }));
  };

  it("start: a video over the remaining quota is 507 code quota and starts nothing; the CSV-only retry works", async () => {
    await setQuota(A, 5_000);
    await session(A, "Log-20261201-100000", { video: 3_000 });
    const r = await start(tokenA, "Log-20261202-100000", 2_500);
    expect(r.status).toBe(507);
    const body = await r.json();
    expect(body.code).toBe("quota");
    expect(body.error).toMatch(/storage is full/);
    expect(body.quota).toEqual({ usedBytes: 3_003, quotaBytes: 5_000 });
    const { one } = await import("@/lib/db");
    expect(one("SELECT 1 AS x FROM sessions WHERE client_id = 'Log-20261202-100000'")).toBeFalsy();
    const ok = await start(tokenA, "Log-20261202-100000");
    expect(ok.status).toBe(200);
    // telemetry is never refused for quota, even when already over
    await setQuota(A, 10);
    expect((await start(tokenA, "Log-20261203-100000")).status).toBe(200);
    // a video that fits is fine; B's quota is B's own
    expect((await start(tokenB, "Log-20261202-100000", 2_500)).status).toBe(200);
  });

  it("start: disk free under size + 10 GB is 507 code disk", async () => {
    const q = await import("@/lib/quota");
    q.setDiskProbe(() => ({ total: 100 * GB, free: 10 * GB + 1_000 }));
    const r = await start(tokenA, "Log-20261202-100000", 2_000);
    expect(r.status).toBe(507);
    expect((await r.json()).code).toBe("disk");
    expect((await start(tokenA, "Log-20261202-100000", 500)).status).toBe(200);
  });

  it("chunk: a video chunk past the quota is 507; /complete then drops the partial video and processes the telemetry", async () => {
    await setQuota(A, 3_000);
    const r = await start(tokenA, "Log-20261202-100000", 2_500);
    expect(r.status).toBe(200);
    const chunk = await import("@/app/api/device/uploads/[id]/[kind]/route");
    const cid = "Log-20261202-100000";
    expect((await chunk.PUT(rq("PUT", { token: tokenA, raw: Buffer.from("abc"), url: "http://x/api?offset=0" }), p({ id: cid, kind: "csv" })))!.status).toBe(200);
    expect((await chunk.PUT(rq("PUT", { token: tokenA, raw: Buffer.alloc(1_000, 1), url: "http://x/api?offset=0" }), p({ id: cid, kind: "video" })))!.status).toBe(200);
    // the quota shrinks under the upload (another upload, or the admin)
    await setQuota(A, 1_500);
    const refused = (await chunk.PUT(rq("PUT", { token: tokenA, raw: Buffer.alloc(1_000, 1), url: "http://x/api?offset=1000" }), p({ id: cid, kind: "video" })))!;
    expect(refused.status).toBe(507);
    expect(await refused.json()).toMatchObject({ code: "quota", received: 1_000 });

    const complete = await import("@/app/api/device/uploads/[id]/complete/route");
    const c = await complete.POST(rq("POST", { token: tokenA }), p({ id: cid }));
    expect(c.status).toBe(200);
    expect(await c.json()).toMatchObject({ ok: true, session: cid, videoDropped: true });
    const { one } = await import("@/lib/db");
    const { rawPath } = await import("@/lib/storage");
    const v = one<{ received: number; deleted_at: number | null; drop_reason: string }>("SELECT received, deleted_at, drop_reason FROM files WHERE session_id = ? AND kind = 'video'", `u${A}-${cid}`)!;
    expect(v).toMatchObject({ received: 0, drop_reason: "partial" });
    expect(v.deleted_at).not.toBeNull();
    expect(existsSync(rawPath(`u${A}-${cid}`, "video"))).toBe(false);
    const s = one<{ status: string; video_status: string }>("SELECT status, video_status FROM sessions WHERE id = ?", `u${A}-${cid}`)!;
    expect(s).toEqual({ status: "analyzing", video_status: "none" });
    expect(one("SELECT 1 AS x FROM jobs WHERE session_id = ? AND kind = 'analyze' AND status = 'queued'", `u${A}-${cid}`)).toBeTruthy();
    const { usedBytes } = await import("@/lib/quota");
    expect(usedBytes(A)).toBe(3);
  });

  it("/complete still refuses a missing CSV", async () => {
    expect((await start(tokenA, "Log-20261202-100000", 100)).status).toBe(200);
    const complete = await import("@/app/api/device/uploads/[id]/complete/route");
    expect((await complete.POST(rq("POST", { token: tokenA }), p({ id: "Log-20261202-100000" }))).status).toBe(409);
  });
});

describe("retention", () => {
  const video = async (sid: string) =>
    (await import("@/lib/db")).one<{ received: number; deleted_at: number | null; drop_reason: string | null }>(
      "SELECT received, deleted_at, drop_reason FROM files WHERE session_id = ? AND kind = 'video'",
      sid,
    )!;

  it("deletes raw video 4 days after the render is ready, keeps the overlay and frees the quota", async () => {
    const { runRetention, usedBytes, rawVideoState } = await import("@/lib/quota");
    const { now } = await import("@/lib/db");
    const { rawPath, renderPath } = await import("@/lib/storage");
    const sid = await session(A, "Log-20261201-100000", { video: 2_000, render: 500 });
    const t0 = now();
    expect(runRetention(t0 + 4 * DAY - 60)).toEqual([]);
    expect(rawVideoState(A, sid, t0)!.note).toMatch(/kept until/);
    expect(runRetention(t0 + 4 * DAY + 1)).toEqual([sid]);
    expect(await video(sid)).toMatchObject({ received: 0, drop_reason: "retention" });
    expect(existsSync(rawPath(sid, "video"))).toBe(false);
    expect(existsSync(renderPath(sid))).toBe(true);
    expect(usedBytes(A)).toBe(503);
    const st = rawVideoState(A, sid)!;
    expect(st.removed).toBe(true);
    expect(st.note).toBe("Original video removed after 4 days; the overlay video is kept. Your phone still has the original.");
    expect(st.noRender).toMatch(/upload it again/);
    // runs again without touching it
    expect(runRetention(t0 + 10 * DAY)).toEqual([]);
  });

  it("without a successful render: warns from day 10, deletes after 14 days; a render in progress waits", async () => {
    const { runRetention, rawVideoState } = await import("@/lib/quota");
    const { now, run } = await import("@/lib/db");
    const sid = await session(A, "Log-20261201-100000", { video: 2_000 });
    const t0 = now();
    expect(rawVideoState(A, sid, t0 + 9 * DAY)!.note).toBeNull();
    const warn = rawVideoState(A, sid, t0 + 10 * DAY + 1)!;
    expect(warn.tone).toBe("warn");
    expect(warn.note).toMatch(/will be removed on/);
    expect(runRetention(t0 + 13 * DAY)).toEqual([]);
    run("UPDATE jobs SET status = 'running' WHERE session_id = ? AND kind = 'render'", sid);
    run("INSERT INTO jobs (kind, session_id, status, created_at, updated_at) VALUES ('render', ?, 'running', ?, ?)", sid, t0, t0);
    expect(runRetention(t0 + 15 * DAY)).toEqual([]);
    run("UPDATE jobs SET status = 'failed' WHERE session_id = ?", sid);
    expect(runRetention(t0 + 14 * DAY + 1)).toEqual([sid]);
    expect((await video(sid)).drop_reason).toBe("retention");
    expect(rawVideoState(A, sid)!.note).toMatch(/after 14 days without a successful render/);
  });

  it("the phone: videoRemoved and no files.video once removed; a quota drop is listed as dropped; re-render is refused", async () => {
    const { runRetention } = await import("@/lib/quota");
    const { now } = await import("@/lib/db");
    const removed = await session(A, "Log-20261201-100000", { video: 2_000, render: 500 });
    const kept = await session(A, "Log-20261201-110000", { video: 2_000, render: 500 });
    const { dropVideo } = await import("@/lib/quota");
    const quota = await session(A, "Log-20261201-120000", { video: 1_000 });
    dropVideo(quota, "quota");
    const { run } = await import("@/lib/db");
    run("UPDATE files SET updated_at = updated_at + ? WHERE session_id = ? AND kind = 'render'", 10 * DAY, kept);
    runRetention(now() + 5 * DAY);
    const list = await import("@/app/api/device/sessions/route");
    const body = await (await list.GET(rq("GET", { token: tokenA }))).json();
    // device ids are client ids
    const by = Object.fromEntries(body.sessions.map((s: { id: string }) => [`u${A}-${s.id}`, s]));
    expect(by[removed].videoRemoved).toBe(true);
    expect(by[removed].files.video).toBeUndefined();
    expect(by[removed].files.render).toEqual({ size: 500, received: 500 });
    expect(by[kept].videoRemoved).toBeUndefined();
    expect(by[kept].files.video).toEqual({ size: 2_000, received: 2_000 });
    expect(by[quota].videoRemoved).toBeUndefined();
    expect(by[quota].files.video).toEqual({ size: 1_000, received: 0, dropped: true, reason: "quota" });

    // the website: re-render needs the original
    vi.resetModules();
    const sessionMock = await import("./session-mock");
    vi.doMock("@/lib/session", () => sessionMock.sessionModule());
    await sessionMock.signInAs(A);
    const route = await import("@/app/api/sessions/[id]/route");
    const r = await route.POST(rq("POST", { body: { action: "render" } }), p({ id: removed }));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/no longer on the server/);
    vi.doUnmock("@/lib/session");
    vi.resetModules();
  });

  it("a deliberate re-upload of a removed video brings it back", async () => {
    const { runRetention } = await import("@/lib/quota");
    const { now, one } = await import("@/lib/db");
    const sid = await session(A, "Log-20261201-100000", { video: 2_000, render: 500 });
    runRetention(now() + 5 * DAY);
    const { POST } = await import("@/app/api/device/uploads/route");
    const name = "Log-20261201-100000 Test Loop";
    const r = await POST(rq("POST", { token: tokenA, body: { name, files: [{ name: `${name}.csv`, size: 3 }, { name: `${name}.mp4`, size: 2_000 }] } }));
    expect(r.status).toBe(200);
    expect((await r.json()).files.find((f: { kind: string }) => f.kind === "video")).toMatchObject({ received: 0, size: 2_000 });
    expect(one("SELECT deleted_at FROM files WHERE session_id = ? AND kind = 'video'", sid)).toEqual({ deleted_at: null });
  });
});

describe("fair job claim", () => {
  it("hands out the oldest job of the user with the fewest running jobs", async () => {
    const { claim, enqueue } = await import("@/lib/jobs");
    const { run } = await import("@/lib/db");
    const a1 = await session(A, "Log-20261201-100000");
    const a2 = await session(A, "Log-20261201-110000");
    const a3 = await session(A, "Log-20261201-120000");
    const b1 = await session(B, "Log-20261201-130000");
    run("UPDATE jobs SET status = 'done'");
    const ja1 = enqueue("render", a1);
    const ja2 = enqueue("render", a2);
    const ja3 = enqueue("render", a3);
    const jb1 = enqueue("render", b1);
    // nobody running: the oldest job overall (A's)
    expect(claim("w1", ["render"])!.id).toBe(ja1);
    // A has one running, B none: B's newer job jumps A's older ones
    expect(claim("w2", ["render"])!.id).toBe(jb1);
    // both have one running: the oldest again
    expect(claim("w3", ["render"])!.id).toBe(ja2);
    expect(claim("w4", ["render"])!.id).toBe(ja3);
    expect(claim("w5", ["render"])).toBeNull();
  });

  it("among users with equally few running jobs, analysis still goes before renders", async () => {
    const { claim, enqueue } = await import("@/lib/jobs");
    const { run } = await import("@/lib/db");
    const a1 = await session(A, "Log-20261201-100000");
    const b1 = await session(B, "Log-20261201-130000");
    run("UPDATE jobs SET status = 'done'");
    enqueue("render", a1);
    const an = enqueue("analyze", b1);
    expect(claim("w", ["analyze", "render"])!.id).toBe(an);
  });
});
