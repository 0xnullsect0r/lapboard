/**
 * Share links (docs/spec/accounts.md, "Sharing"): token storage and resolution, revoke and
 * expiry taking effect at once, every kind serving only its target (other sessions and tracks of
 * the owner, and another user's, are 404 through the share routes), hideEnds trimming on the
 * server, the phone's POST /api/device/shares contract, the old live links, and the landing page.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loopAnalysis, loopFinish, loopRoute, loopSplits } from "./fixtures/loop";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));

const A = 2;
const B = 3;
const U = 4;
const CID = "Log-20261202-191600";
const LIVE = "Log-20261202-200000";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers, whatever their params
type Handler = (req: Request, ctx: any) => Promise<Response> | Response;
const params = (p: Record<string, string | number>) => ({ params: Promise.resolve(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, encodeURIComponent(String(v))]))) });
function rq(method: string, o: { url?: string; body?: unknown; token?: string; ip?: string } = {}) {
  const headers: Record<string, string> = { "x-forwarded-for": o.ip ?? "198.51.100.7" };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  return new Request(o.url ?? "http://lapboard.test/api/x", { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const call = async (h: Handler, req: Request, p: Record<string, string | number> = {}) => h(req, params(p));
const status = async (h: Handler, req: Request, p: Record<string, string | number> = {}) => (await call(h, req, p)).status;

async function as(uid: number | null) {
  if (uid == null) {
    jar.cookie = undefined;
    return;
  }
  const { signSession } = await import("@/lib/jwt");
  const { getUserById } = await import("@/lib/users");
  const u = getUserById(uid)!;
  jar.cookie = await signSession({ uid, adm: u.role === "admin", ep: u.epoch, ss: (await import("@/lib/users")).sessionSalt(uid)! });
}

async function upload(uid: number, cid: string, trackId: number | null, video = false, track = "Test Loop") {
  const { startUpload, setReceived, completeUpload, storeAnalysis, renderDone } = await import("@/lib/ingest");
  const { rawPath, renderPath } = await import("@/lib/storage");
  const name = `${cid} ${track}`;
  const files = [{ name: `${name}.csv`, size: 3 }, ...(video ? [{ name: `${name}.mp4`, size: 2000 }] : [])];
  const s = startUpload(uid, { name, files, trackId }, "device:test");
  mkdirSync(path.dirname(rawPath(s.id, "csv")), { recursive: true });
  writeFileSync(rawPath(s.id, "csv"), "abc");
  setReceived(s.id, "csv", 3);
  if (video) {
    writeFileSync(rawPath(s.id, "video"), Buffer.alloc(2000, 7));
    setReceived(s.id, "video", 2000);
  }
  expect(completeUpload(s.id).ok).toBe(true);
  storeAnalysis(s.id, loopAnalysis({ pace: [1, 1.02], track }));
  if (video) {
    mkdirSync(path.dirname(renderPath(s.id)), { recursive: true });
    writeFileSync(renderPath(s.id), Buffer.alloc(1000, 9));
    renderDone(s.id);
  }
  return s.id;
}

interface World {
  aSid: string;
  aOlder: string; // same track, other session
  aOther: string; // other track
  aTrack: number;
  aTrack2: number;
  aToken: string;
  aLive: string;
  aOldShare: string; // a pre-sharing live link (live_sessions.share_token)
  bSid: string;
  bTrack: number;
  bToken: string;
  uToken: string;
}
let w: World;

beforeAll(async () => {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-shares-"));
  process.env.JWT_SECRET = "shares-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://lapboard.test";
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/live")).resetLive();
  (await import("@/lib/ratelimit")).resetLimits();
  const { seedUser } = await import("./users");
  seedUser(1);
  seedUser(A);
  seedUser(B);
  seedUser(U, { verified: false });
  const { createTrack } = await import("@/lib/tracks");
  const { putRoute } = await import("@/lib/route-store");
  const { createDevice } = await import("@/lib/tokens");
  const { DefinitionInput } = await import("@/lib/trackdef");
  const [flat, flon] = loopFinish();
  const def = DefinitionInput.parse({
    mode: "circuit",
    finish: { lat: flat, lon: flon, radius: 20, heading: null },
    splits: loopSplits().map(([lat, lon]) => ({ lat, lon, radius: 20, heading: null })),
  });
  const aTrack = createTrack(A, { name: "Test Loop", definition: def }).id;
  putRoute(A, aTrack, { points: loopRoute(), source: "drawn" });
  const aTrack2 = createTrack(A, { name: "Other Loop" }).id;
  const aOlder = await upload(A, "Log-20261201-100000", aTrack);
  const aSid = await upload(A, CID, aTrack, true);
  const aOther = await upload(A, "Log-20261130-090000", aTrack2, false, "Other Loop");
  const bTrack = createTrack(B, { name: "Test Loop" }).id;
  const bSid = await upload(B, "Log-20261129-080000", bTrack, true);
  const { token: aToken } = createDevice(A, "A phone");
  const { token: bToken } = createDevice(B, "B phone");
  const { token: uToken } = createDevice(U, "U phone");

  // A drives live: 2 km in a straight line east, 1 fix per 10 m
  const live = await import("@/lib/live");
  const { LiveBatch } = await import("@/lib/live-shared");
  const t0 = Date.now() - 60_000;
  const pts = Array.from({ length: 201 }, (_, i) => [t0 + i * 100, 45.1, -123.4 + (i * 10) / (111320 * Math.cos((45.1 * Math.PI) / 180)), 20, 90, 0]);
  for (let k = 0; k < 4; k++) {
    const r = live.ingestBatch(A, LiveBatch.parse({ liveId: LIVE, seq: k + 1, startedAt: t0, trackId: aTrack, points: pts.slice(k * 50, k * 50 + 51).slice(0, 60), state: { events: [] } }));
    expect(r.ok).toBe(true);
  }
  const aLive = live.liveServerId(A, LIVE);
  const aOldShare = live.createShare(A, aLive)!;
  w = { aSid, aOlder, aOther, aTrack, aTrack2, aToken, aLive, aOldShare, bSid, bTrack, bToken, uToken };
});

afterEach(async () => {
  await as(null);
  (await import("@/lib/ratelimit")).resetLimits();
});

const mk = async (kind: string, target: string, options: Record<string, boolean> = {}, uid = A) => {
  const { createShare } = await import("@/lib/shares");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = createShare(uid, { kind: kind as any, target, options });
  expect(m, `${kind} ${target}`).toBeTruthy();
  return m!;
};

describe("hideEnds trimming (pure)", () => {
  it("cuts the first and last 500 m of traces, routes and live fixes", async () => {
    const { trimTrace, trimLatLon, trimLivePoints, liveStartGate, pathDistance } = await import("@/lib/share-trim");
    const k = 1 / (111320 * Math.cos((45 * Math.PI) / 180));
    const n = 201; // 2 km, 10 m apart
    const lat = Array(n).fill(45);
    const lon = Array.from({ length: n }, (_, i) => -123 + i * 10 * k);
    const tr = { hz: 10, t: lat.map((_, i) => i / 10), lat, lon, spd: lat.map(() => 50), alt: lat.map(() => 1), roll: [1, 2] };
    const cut = trimTrace(tr);
    const d = pathDistance(lat, lon);
    const first = lon.indexOf(cut.lon[0]);
    const last = lon.indexOf(cut.lon.at(-1)!);
    expect(d[first]).toBeGreaterThanOrEqual(500);
    expect(d[first - 1]).toBeLessThan(500);
    expect(d.at(-1)! - d[last]).toBeGreaterThanOrEqual(500);
    expect(cut.t.length).toBe(cut.lat.length);
    expect(cut.alt!.length).toBe(cut.lat.length);
    expect(cut.t[0]).toBeCloseTo(first / 10); // session times kept
    expect(cut.roll).toEqual([1, 2]); // not a per-sample array: untouched
    // shorter than 1 km: nothing left
    expect(trimTrace({ ...tr, t: tr.t.slice(0, 90), lat: lat.slice(0, 90), lon: lon.slice(0, 90), spd: tr.spd.slice(0, 90), alt: tr.alt.slice(0, 90) }).lat).toEqual([]);
    const route = lat.map((la, i) => [la, lon[i]] as [number, number]);
    const rc = trimLatLon(route);
    expect(rc.length).toBeLessThan(route.length - 95);
    expect(route.indexOf(rc[0])).toBe(first);
    const live = lat.map((la, i) => [i, la, lon[i], 1, null, null] as [number, number, number, number, null, null]);
    expect(trimLivePoints(live, false)[0][0]).toBe(first);
    expect(trimLivePoints(live, false).at(-1)![0]).toBe(200);
    expect(trimLivePoints(live, true).at(-1)![0]).toBe(last);
    const gate = liveStartGate();
    expect(gate(live.slice(0, 40))).toEqual([]);
    expect(gate(live.slice(40, 60))[0][0]).toBe(first);
  });
});

describe("tokens", () => {
  it("are 32 random bytes, stored only as a hash, and resolve until revoked or expired", async () => {
    const { resolveShare, revokeShareById, updateShare } = await import("@/lib/shares");
    const { one, run } = await import("@/lib/db");
    const m = await mk("session", w.aSid);
    expect(Buffer.from(m.token, "base64url").length).toBe(32);
    const row = one<{ token_hash: string }>("SELECT token_hash FROM shares WHERE id = ?", m.id)!;
    expect(row.token_hash).not.toContain(m.token);
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveShare(m.token)?.id).toBe(m.id);
    expect(resolveShare(m.token.slice(0, -1) + (m.token.endsWith("A") ? "B" : "A"))).toBeNull();
    expect(resolveShare("../../etc")).toBeNull();
    expect(resolveShare(row.token_hash)).toBeNull(); // the stored hash is not a token

    // expiry: from the moment it passes
    expect(updateShare(A, m.id, { expiresDays: 1 })).toBe(true);
    const exp = one<{ expires_at: number }>("SELECT expires_at FROM shares WHERE id = ?", m.id)!.expires_at;
    expect(resolveShare(m.token, exp - 1)).toBeTruthy();
    expect(resolveShare(m.token, exp)).toBeNull();
    run("UPDATE shares SET expires_at = ? WHERE id = ?", Math.floor(Date.now() / 1000) - 1, m.id);
    const F = await import("@/app/api/s/[token]/file/[sid]/[kind]/route");
    expect(await status(F.GET as Handler, rq("GET"), { token: m.token, sid: w.aSid, kind: "render" })).toBe(404);
    expect(updateShare(A, m.id, { expiresDays: null })).toBe(true);
    expect(await status(F.GET as Handler, rq("GET"), { token: m.token, sid: w.aSid, kind: "render" })).toBe(200);

    // revoke: at once, and only by its owner
    expect(revokeShareById(B, m.id)).toBe(false);
    expect(revokeShareById(A, m.id)).toBe(true);
    expect(resolveShare(m.token)).toBeNull();
    expect(await status(F.GET as Handler, rq("GET"), { token: m.token, sid: w.aSid, kind: "render" })).toBe(404);
    expect(revokeShareById(A, m.id)).toBe(false);
  });

  it("stop working when the owner's account is disabled", async () => {
    const { resolveShare } = await import("@/lib/shares");
    const { run } = await import("@/lib/db");
    const m = await mk("session", w.bSid, {}, B);
    expect(resolveShare(m.token)).toBeTruthy();
    run("UPDATE users SET disabled_at = 1 WHERE id = ?", B);
    expect(resolveShare(m.token)).toBeNull();
    run("UPDATE users SET disabled_at = NULL WHERE id = ?", B);
  });

  it("can't be made for someone else's things", async () => {
    const { createShare } = await import("@/lib/shares");
    expect(createShare(B, { kind: "session", target: w.aSid })).toBeNull();
    expect(createShare(B, { kind: "lap", target: `${w.aSid}:1` })).toBeNull();
    expect(createShare(B, { kind: "track", target: String(w.aTrack) })).toBeNull();
    expect(createShare(B, { kind: "live", target: w.aLive })).toBeNull();
    expect(createShare(A, { kind: "lap", target: `${w.aSid}:99` })).toBeNull();
    expect(createShare(A, { kind: "lap", target: `${w.aSid}:0` })).toBeNull();
  });
});

describe("each kind serves only its target", () => {
  const F = () => import("@/app/api/s/[token]/file/[sid]/[kind]/route");
  const fileStatus = async (token: string, sid: string, kind = "render", dl = false) =>
    status((await F()).GET as Handler, rq("GET", { url: `http://lapboard.test/x${dl ? "?download" : ""}` }), { token, sid, kind });

  it("lap and session: their session's overlay only; no other session of the owner or of anyone else", async () => {
    for (const [kind, target] of [
      ["session", w.aSid],
      ["lap", `${w.aSid}:1`],
    ]) {
      const m = await mk(kind, target);
      expect(await fileStatus(m.token, w.aSid)).toBe(200);
      for (const other of [w.aOlder, w.aOther, w.bSid, "nope", "../x"]) expect(await fileStatus(m.token, other), `${kind} → ${other}`).toBe(404);
      // no raw video, CSV or download unless the link allows downloads
      for (const k of ["video", "csv", "tad", "x"]) expect(await fileStatus(m.token, w.aSid, k)).toBe(404);
      expect(await fileStatus(m.token, w.aSid, "render", true)).toBe(404);
    }
    const dl = await mk("session", w.aSid, { download: true });
    expect(await fileStatus(dl.token, w.aSid, "render", true)).toBe(200);
    expect(await fileStatus(dl.token, w.aSid, "video", true)).toBe(200);
    expect(await fileStatus(dl.token, w.aSid, "csv", true)).toBe(404);
    const novideo = await mk("session", w.aSid, { video: false });
    expect(await fileStatus(novideo.token, w.aSid)).toBe(404);
  });

  it("track: the owner's sessions on that track only; profile: all of the owner's, never another user's", async () => {
    const { sessionInScope, trackInScope, resolveShare } = await import("@/lib/shares");
    const t = await mk("track", String(w.aTrack));
    expect(await fileStatus(t.token, w.aSid)).toBe(200);
    expect(await fileStatus(t.token, w.aOlder)).toBe(404); // in scope, but has no overlay
    expect(sessionInScope(resolveShare(t.token)!, w.aOlder)).toBe(true);
    expect(sessionInScope(resolveShare(t.token)!, w.aOther)).toBe(false);
    expect(sessionInScope(resolveShare(t.token)!, w.bSid)).toBe(false);
    expect(trackInScope(resolveShare(t.token)!, w.aTrack2)).toBe(false);
    expect(trackInScope(resolveShare(t.token)!, w.bTrack)).toBe(false);
    expect(await fileStatus(t.token, w.bSid)).toBe(404);

    const p = await mk("profile", "");
    const ps = resolveShare(p.token)!;
    for (const sid of [w.aSid, w.aOlder, w.aOther]) expect(sessionInScope(ps, sid)).toBe(true);
    expect(sessionInScope(ps, w.bSid)).toBe(false);
    expect(trackInScope(ps, w.aTrack2)).toBe(true);
    expect(trackInScope(ps, w.bTrack)).toBe(false);
    expect(await fileStatus(p.token, w.bSid)).toBe(404);

    // the pages: sessions/tracks outside the link are the 404 page
    const SP = (await import("@/app/(share)/s/[token]/sessions/[id]/page")).default;
    const TP = (await import("@/app/(share)/s/[token]/tracks/[id]/page")).default;
    const page = (f: (a: { params: Promise<{ token: string; id: string }> }) => Promise<unknown>, token: string, id: string | number) =>
      f({ params: Promise.resolve({ token, id: encodeURIComponent(String(id)) }) });
    await expect(page(SP, t.token, w.aOther)).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    await expect(page(SP, t.token, w.bSid)).rejects.toThrow(/404|NOT_FOUND/);
    await expect(page(SP, p.token, w.bSid)).rejects.toThrow(/404|NOT_FOUND/);
    await expect(page(TP, p.token, w.bTrack)).rejects.toThrow(/404|NOT_FOUND/);
    await expect(page(TP, t.token, w.aTrack)).rejects.toThrow(/404|NOT_FOUND/); // a track link has no /tracks pages
    await expect(page(SP, t.token, w.aSid)).resolves.toBeTruthy();
    await expect(page(SP, p.token, w.aOther)).resolves.toBeTruthy();
    await expect(page(TP, p.token, w.aTrack2)).resolves.toBeTruthy();
    // a session link has no sub-pages either
    const s = await mk("session", w.aSid);
    await expect(page(SP, s.token, w.aSid)).rejects.toThrow(/404|NOT_FOUND/);
  });

  it("live and live_always: the live drive only, no session files", async () => {
    const live = await mk("live", w.aLive);
    const always = await mk("live_always", "");
    const ST = await import("@/app/api/s/[token]/live/stream/route");
    const MD = await import("@/app/api/s/[token]/live/media/route");
    for (const m of [live, always]) {
      expect(await fileStatus(m.token, w.aSid)).toBe(404);
      const ac = new AbortController();
      const r = await (ST.GET as Handler)(new Request("http://lapboard.test/x", { signal: ac.signal }), params({ token: m.token }));
      expect(r.status).toBe(200);
      ac.abort();
      await r.body?.cancel();
    }
    // no video in the link: no media stream
    const nv = await mk("live", w.aLive, { video: false });
    expect((await (MD.GET as Handler)(rq("GET"), params({ token: nv.token }))).status).toBe(404);
    // a session link can't reach live streams
    const s = await mk("session", w.aSid);
    expect((await (ST.GET as Handler)(rq("GET"), params({ token: s.token }))).status).toBe(404);
    // B's live_always shows nothing of A's
    const b = await mk("live_always", "", {}, B);
    expect((await (ST.GET as Handler)(rq("GET"), params({ token: b.token }))).status).toBe(404);
  });
});

describe("hideEnds on the server", () => {
  it("the session view's map, replay lines and compare series never include the first or last 500 m", async () => {
    const { sessionPageData } = await import("@/lib/session-view");
    const { resolveShare, traceFilter } = await import("@/lib/shares");
    const { pathDistance } = await import("@/lib/share-trim");
    const m = await mk("session", w.aSid, { hideEnds: true });
    const sh = resolveShare(m.token)!;
    const raw = sessionPageData(A, w.aSid)!.trace!;
    const d = sessionPageData(A, w.aSid, { transform: traceFilter(sh), others: false, route: false })!;
    const dist = pathDistance(raw.lat, raw.lon);
    const total = dist.at(-1)!;
    const kept = new Set(d.trace!.t);
    raw.t.forEach((t, i) => {
      if (kept.has(t)) expect(dist[i] >= 500 && total - dist[i] >= 500).toBe(true);
    });
    expect(d.trace!.t.length).toBeLessThan(raw.t.length);
    // every replay line point is a kept point
    const keptPos = new Set(d.trace!.lat.map((la, i) => `${la},${d.trace!.lon[i]}`));
    for (const line of d.speedMap?.analysis.lines ?? []) for (let i = 0; i < line.lat.length; i++) expect(keptPos.has(`${line.lat[i]},${line.lon[i]}`)).toBe(true);
    // without the option nothing is cut
    expect(traceFilter(resolveShare((await mk("session", w.aSid, { hideEnds: false })).token)!)).toBeUndefined();
  });

  it("the live stream leaves out the first 500 m of the drive", async () => {
    const m = await mk("live", w.aLive, { hideEnds: true });
    const ST = await import("@/app/api/s/[token]/live/stream/route");
    const ac = new AbortController();
    const r = await (ST.GET as Handler)(new Request("http://lapboard.test/x", { signal: ac.signal }), params({ token: m.token }));
    const reader = r.body!.getReader();
    let text = "";
    while (!text.includes("event: snapshot")) text += new TextDecoder().decode((await reader.read()).value);
    while (!/event: snapshot\ndata: .*\n\n/.test(text)) text += new TextDecoder().decode((await reader.read()).value);
    ac.abort();
    const snap = JSON.parse(/event: snapshot\ndata: (.*)\n\n/.exec(text)![1]) as { points: number[][]; sessionId: string | null };
    const lonStep = 10 / (111320 * Math.cos((45.1 * Math.PI) / 180));
    expect(snap.points.length).toBeGreaterThan(100);
    expect(snap.points.length).toBeLessThan(160);
    for (const p of snap.points) expect((p[2] - -123.4) / lonStep).toBeGreaterThanOrEqual(49.9);
    expect(snap.sessionId).toBeNull();
    const plain = await mk("live", w.aLive, { hideEnds: false });
    const ac2 = new AbortController();
    const r2 = await (ST.GET as Handler)(new Request("http://lapboard.test/x", { signal: ac2.signal }), params({ token: plain.token }));
    const rd2 = r2.body!.getReader();
    let t2 = "";
    while (!/event: snapshot\ndata: .*\n\n/.test(t2)) t2 += new TextDecoder().decode((await rd2.read()).value);
    ac2.abort();
    expect((JSON.parse(/event: snapshot\ndata: (.*)\n\n/.exec(t2)![1]) as { points: unknown[] }).points.length).toBe(201);
  });
});

describe("POST /api/device/shares (the phone's contract)", () => {
  const D = () => import("@/app/api/device/shares/route");
  const DD = () => import("@/app/api/device/shares/[id]/route");
  const post = async (token: string, body: unknown) => (await D()).POST(rq("POST", { token, body }));

  it("makes links from client ids and answers {url, id}", async () => {
    const { resolveShare } = await import("@/lib/shares");
    for (const body of [
      { kind: "session", target: CID, options: { video: true, hideEnds: false }, expiresDays: null },
      { kind: "lap", target: `${CID}:1`, options: { video: false, hideEnds: true }, expiresDays: 7 },
      { kind: "live", target: LIVE, options: { video: true, hideEnds: true }, expiresDays: 1 },
      { kind: "live_always", target: "", options: { video: true, hideEnds: true }, expiresDays: null },
      { kind: "track", target: String(w.aTrack), options: { video: true, hideEnds: true }, expiresDays: 30 },
    ]) {
      const r = await post(w.aToken, body);
      expect(r.status, body.kind).toBe(200);
      const j = (await r.json()) as { url: string; id: number };
      expect(Object.keys(j).sort()).toEqual(["id", "url"]);
      expect(j.url).toMatch(/^https:\/\/lapboard\.test\/s\/[A-Za-z0-9_-]{43}$/);
      const sh = resolveShare(j.url.split("/s/")[1])!;
      expect(sh.id).toBe(j.id);
      expect(sh.user_id).toBe(A);
      expect(sh.options.hideEnds).toBe(body.options.hideEnds);
      if (body.kind === "session") expect(sh.target).toBe(w.aSid);
      if (body.kind === "lap") expect(sh.target).toBe(`${w.aSid}:1`);
      if (body.kind === "live") expect(sh.target).toBe(w.aLive);
      if (body.expiresDays) expect(sh.expires_at! - Math.floor(Date.now() / 1000)).toBeGreaterThan(body.expiresDays * 86400 - 5);
    }
  });

  it("404 with a JSON error for a missing or foreign target, 403 email_unverified, 401 without a token", async () => {
    for (const body of [
      { kind: "session", target: "Log-19990101-000000" },
      { kind: "lap", target: `${CID}:42` },
      { kind: "track", target: String(w.bTrack) },
      { kind: "live", target: "Log-19990101-000000" },
    ]) {
      const r = await post(w.aToken, body);
      expect(r.status, JSON.stringify(body)).toBe(404);
      expect(typeof ((await r.json()) as { error: string }).error).toBe("string");
    }
    // B asking for A's client id: B has no such session
    expect((await post(w.bToken, { kind: "session", target: CID })).status).toBe(404);
    const u = await post(w.uToken, { kind: "profile", target: "" });
    expect(u.status).toBe(403);
    expect(((await u.json()) as { code: string }).code).toBe("email_unverified");
    expect((await (await D()).POST(rq("POST", { body: { kind: "profile", target: "" } }))).status).toBe(401);
    expect((await post(w.aToken, { kind: "everything", target: "" })).status).toBe(400);
  });

  it("lists in client ids and revokes; another account's link is 404", async () => {
    const r = await post(w.aToken, { kind: "session", target: CID, options: { video: true, hideEnds: false }, expiresDays: null });
    const { id, url } = (await r.json()) as { id: number; url: string };
    const list = (await (await D()).GET(rq("GET", { token: w.aToken })).json()) as { shares: { id: number; target: string }[] };
    expect(list.shares.find((s) => s.id === id)?.target).toBe(CID);
    const bl = (await (await D()).GET(rq("GET", { token: w.bToken })).json()) as { shares: { id: number }[] };
    expect(bl.shares.some((s) => s.id === id)).toBe(false);
    expect(await status((await DD()).DELETE as Handler, rq("DELETE", { token: w.bToken }), { id })).toBe(404);
    expect(await status((await DD()).DELETE as Handler, rq("DELETE", { token: w.aToken }), { id })).toBe(200);
    const { resolveShare } = await import("@/lib/shares");
    expect(resolveShare(url.split("/s/")[1])).toBeNull();
  });
});

describe("website share APIs", () => {
  it("make, list, edit and revoke the signed-in user's links only", async () => {
    const S = await import("@/app/api/shares/route");
    const SI = await import("@/app/api/shares/[id]/route");
    await as(A);
    const r = await S.POST(rq("POST", { body: { kind: "lap", target: `${w.aSid}:2`, options: { hideEnds: true }, expiresDays: 7 } }));
    expect(r.status).toBe(200);
    const j = (await r.json()) as { id: number; url: string; qr: string };
    expect(j.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    expect((await S.POST(rq("POST", { body: { kind: "session", target: w.bSid } }))).status).toBe(404);
    await as(B);
    expect(await status(SI.PATCH as Handler, rq("PATCH", { body: { options: { video: false } } }), { id: j.id })).toBe(404);
    expect(await status(SI.DELETE as Handler, rq("DELETE"), { id: j.id })).toBe(404);
    expect(((await (await S.GET()).json()) as { shares: { id: number }[] }).shares.some((s) => s.id === j.id)).toBe(false);
    await as(A);
    const p = await call(SI.PATCH as Handler, rq("PATCH", { body: { options: { video: false }, label: "For Sam" } }), { id: j.id });
    expect(p.status).toBe(200);
    expect(((await p.json()) as { share: { options: { video: boolean; hideEnds: boolean }; label: string } }).share).toMatchObject({ options: { video: false, hideEnds: true }, label: "For Sam" });
    await as(U);
    expect((await S.POST(rq("POST", { body: { kind: "profile", target: "" } }))).status).toBe(403);
  });
});

describe("old live share links", () => {
  it("keep working on /live/:id?share=, and also open at /s/<token>", async () => {
    const { liveAccess } = await import("@/lib/live");
    const { resolveShare, liveTarget } = await import("@/lib/shares");
    expect(liveAccess(null, w.aLive, w.aOldShare)).toBe("share");
    const sh = resolveShare(w.aOldShare)!;
    expect(sh.kind).toBe("live");
    expect(liveTarget(sh)).toBe(w.aLive);
    const OLD = await import("@/app/api/live/[id]/stream/route");
    const ac = new AbortController();
    const r = await (OLD.GET as Handler)(new Request(`http://lapboard.test/x?share=${w.aOldShare}`, { signal: ac.signal }), params({ id: w.aLive }));
    expect(r.status).toBe(200);
    ac.abort();
  });
});

describe("rate limit", () => {
  it("refuses a client over the per-minute limit on the share APIs", async () => {
    const { SHARE_RATE } = await import("@/lib/share-http");
    const m = await mk("session", w.aSid);
    const R = await import("@/app/api/s/[token]/route");
    for (let i = 0; i < SHARE_RATE; i++) await (R.GET as Handler)(rq("GET", { ip: "192.0.2.50" }), params({ token: m.token }));
    expect((await (R.GET as Handler)(rq("GET", { ip: "192.0.2.50" }), params({ token: m.token }))).status).toBe(429);
    expect((await (R.GET as Handler)(rq("GET", { ip: "192.0.2.51" }), params({ token: m.token }))).status).toBe(200);
  });
});

describe("pages", () => {
  it("the share page renders each kind, counts the view, and an unknown token is 404", async () => {
    const P = (await import("@/app/(share)/s/[token]/page")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { one } = await import("@/lib/db");
    const render = async (token: string) => P({ params: Promise.resolve({ token }) });
    await expect(render("x".repeat(43))).rejects.toThrow(/404|NOT_FOUND/);
    for (const [kind, target] of [
      ["lap", `${w.aSid}:1`],
      ["session", w.aSid],
      ["track", String(w.aTrack)],
      ["profile", ""],
    ]) {
      const m = await mk(kind, target, { hideEnds: true });
      const el = await render(m.token);
      const html = renderToStaticMarkup(el as React.ReactElement);
      expect(html.length, kind).toBeGreaterThan(200);
      // links stay inside the share
      for (const href of html.match(/href="[^"]+"/g) ?? []) expect(href, `${kind} ${href}`).toMatch(/href="(\/s\/|#|\/api\/s\/)/);
      expect(html).not.toContain(w.bSid);
      if (kind !== "profile") expect(html).not.toContain(w.aOther);
      expect(one<{ views: number }>("SELECT views FROM shares WHERE id = ?", m.id)!.views).toBe(1);
    }
  });

  it("the landing page renders for a signed-out visitor; the proxy lets / and share links through", async () => {
    await as(null);
    const Home = (await import("@/app/page")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup((await Home()) as React.ReactElement);
    expect(html).toContain("Create a free account");
    expect(html).toContain('href="/app"');
    expect(html).not.toContain("releases/latest");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');

    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string, method = "GET") => proxy(new NextRequest(`http://lapboard.test${url}`, { method }));
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    expect(passed(await go("/"))).toBe(true);
    expect(passed(await go("/s/abc"))).toBe(true);
    expect(passed(await go("/s/abc/og.png"))).toBe(true);
    expect(passed(await go("/api/s/abc/file/x/render"))).toBe(true);
    expect((await go("/s/abc")).headers.get("x-robots-tag")).toContain("noindex");
    expect((await go("/api/s/abc", "POST")).status).toBe(405);
    expect((await go("/shares")).status).toBe(307);
    expect((await go("/api/shares")).status).toBe(401);
  });
});
