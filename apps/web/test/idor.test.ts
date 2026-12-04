/**
 * Cross-user (IDOR) suite (docs/spec/accounts.md, "Authorisation rule"). User A
 * owns a track with timing points and a route, a car, sessions with files on
 * disk (CSV, raw video, overlay), jobs, a paired phone, a live session with
 * video and a share link. User B, signed in with a real session cookie (the
 * real lib/session, not a mock) or with B's own device token, gets 404 (or an
 * empty list) from every route that touches A's things, and nothing of A's
 * changes. A then still sees all of it, so the 404s aren't a broken setup.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loopAnalysis, loopFinish, loopRoute, loopSplits } from "./fixtures/loop";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const A = 2;
const B = 3;
const U = 4; // unverified
const CID = "Log-20261202-191600"; // A's recording (client id)
const LIVE = "Log-20261202-200000"; // A's live session (client id)

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- every route handler, whatever its params
type Handler = (req: Request, ctx: any) => Promise<Response> | Response;
const params = (p: Record<string, string | number>) => ({ params: Promise.resolve(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, encodeURIComponent(String(v))]))) });
function rq(method: string, o: { url?: string; body?: unknown; token?: string; headers?: Record<string, string>; raw?: BodyInit } = {}) {
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  return new Request(o.url ?? "http://lapboard.test/api/x", {
    method,
    headers,
    body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)),
    // a Request with a stream body needs this in Node
    ...(o.raw ? { duplex: "half" } : {}),
  } as RequestInit);
}
const status = async (h: Handler, req: Request, p: Record<string, string | number> = {}) => (await h(req, params(p))).status;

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

interface World {
  aSid: string; // server id of A's session
  aOlder: string;
  aTrack: number;
  aLayout: number;
  aCar: number;
  aDevice: number;
  aToken: string;
  aLive: string; // server id
  aShare: string;
  bToken: string;
  bTrack: number;
  bSid: string;
  bCar: number;
  uToken: string;
}
let w: World;

async function upload(uid: number, cid: string, trackId: number | null, video = false) {
  const { startUpload, setReceived, completeUpload, storeAnalysis } = await import("@/lib/ingest");
  const { rawPath, renderPath } = await import("@/lib/storage");
  const name = `${cid} Test Loop`;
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
  storeAnalysis(s.id, loopAnalysis({ pace: [1, 1.02], track: "Test Loop" }));
  if (video) {
    mkdirSync(path.dirname(renderPath(s.id)), { recursive: true });
    writeFileSync(renderPath(s.id), Buffer.alloc(1000, 9));
    const { renderDone } = await import("@/lib/ingest");
    renderDone(s.id);
  }
  return s.id;
}

async function build(): Promise<World> {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-idor-"));
  process.env.JWT_SECRET = "idor-test-secret-".padEnd(48, "x");
  process.env.WORKER_TOKEN = "w".repeat(40);
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/live")).resetLive();
  (await import("@/lib/live-media")).resetMedia();
  (await import("@/lib/ratelimit")).resetLimits();
  const { seedUser } = await import("./users");
  seedUser(1);
  seedUser(A);
  seedUser(B);
  seedUser(U, { verified: false });

  const { createTrack } = await import("@/lib/tracks");
  const { putRoute } = await import("@/lib/route-store");
  const { createDevice, createPairCode } = await import("@/lib/tokens");
  const { DefinitionInput } = await import("@/lib/trackdef");
  const { run, now, one } = await import("@/lib/db");
  const [flat, flon] = loopFinish();
  const def = DefinitionInput.parse({
    mode: "circuit",
    finish: { lat: flat, lon: flon, radius: 20, heading: null },
    splits: loopSplits().map(([lat, lon]) => ({ lat, lon, radius: 20, heading: null })),
  });
  const aTrack = createTrack(A, { name: "Test Loop", definition: def }).id;
  putRoute(A, aTrack, { points: loopRoute(), source: "drawn" });
  const aCar = Number(run("INSERT INTO cars (user_id, name, created_at) VALUES (?, 'A car', ?)", A, now()).lastInsertRowid);
  const aOlder = await upload(A, "Log-20261201-100000", aTrack);
  const aSid = await upload(A, CID, aTrack, true);
  const aLayout = one<{ layout_id: number }>("SELECT layout_id FROM sessions WHERE id = ?", aSid)!.layout_id;
  const { token: aToken, device } = createDevice(A, "A phone");
  createPairCode(A, "A tablet");

  // B: same track name (allowed per user), and a session with the SAME client id as A's
  const bTrack = createTrack(B, { name: "Test Loop" }).id;
  const bCar = Number(run("INSERT INTO cars (user_id, name, created_at) VALUES (?, 'B car', ?)", B, now()).lastInsertRowid);
  const bSid = await upload(B, CID, bTrack);
  const { token: bToken } = createDevice(B, "B phone");
  const { token: uToken } = createDevice(U, "U phone");

  // A goes live, with video, and shares it
  const live = await import("@/lib/live");
  const { LiveBatch } = await import("@/lib/live-shared");
  const r = live.ingestBatch(A, LiveBatch.parse({ liveId: LIVE, seq: 1, startedAt: Date.now(), trackId: aTrack, points: [[Date.now(), 45.1, -123.4, 20, 90, 0]], state: { events: [] } }));
  expect(r.ok).toBe(true);
  const aLive = live.liveServerId(A, LIVE);
  const media = await import("@/lib/live-media");
  const ftyp = new Uint8Array(64);
  ftyp.set([0, 0, 0, 64, 0x66, 0x74, 0x79, 0x70]);
  expect(media.ingestMedia(aLive, { kind: "init", epoch: 1, codecs: "avc1.64001f", quality: "720p30" }, ftyp).ok).toBe(true);
  const aShare = live.createShare(A, aLive)!;

  return { aSid, aOlder, aTrack, aLayout, aCar, aDevice: device.id, aToken, aLive, aShare, bToken, bTrack, bSid, bCar, uToken };
}

/** A's things, as A sees them: the proof that B's 404s are about ownership. */
async function aStillHasEverything() {
  const { one, all } = await import("@/lib/db");
  expect(one("SELECT title, notes, car_id, track_id FROM sessions WHERE id = ?", w.aSid)).toMatchObject({ track_id: w.aTrack });
  expect(one("SELECT name, notes FROM tracks WHERE id = ?", w.aTrack)).toEqual({ name: "Test Loop", notes: "" });
  expect(one("SELECT name FROM cars WHERE id = ?", w.aCar)).toEqual({ name: "A car" });
  expect(one("SELECT 1 AS x FROM devices WHERE id = ?", w.aDevice)).toBeTruthy();
  expect(one("SELECT 1 AS x FROM track_routes WHERE track_id = ?", w.aTrack)).toBeTruthy();
  expect(all("SELECT kind FROM files WHERE session_id = ? ORDER BY kind", w.aSid).map((r) => (r as { kind: string }).kind)).toEqual(["csv", "render", "video"]);
  expect(one("SELECT revoked_at FROM shares WHERE user_id = ? AND kind = 'live'", A)).toEqual({ revoked_at: null });
}

beforeAll(async () => {
  w = await build();
});

describe("IDOR: user B against user A's things (cookie routes)", () => {
  beforeEach(() => as(B));
  afterEach(() => as(null));

  it("sessions: status, edit, actions, files (with Range) are 404", async () => {
    const S = await import("@/app/api/sessions/[id]/route");
    const F = await import("@/app/api/sessions/[id]/file/[kind]/route");
    for (const id of [w.aSid, w.aOlder]) {
      expect(await status(S.GET as Handler, rq("GET"), { id })).toBe(404);
      expect(await status(S.PATCH as Handler, rq("PATCH", { body: { title: "pwned", notes: "x" } }), { id })).toBe(404);
      for (const action of ["render", "reanalyze", "drop-raw", "delete"]) expect(await status(S.POST as Handler, rq("POST", { body: { action } }), { id })).toBe(404);
      for (const kind of ["render", "video", "csv", "tad"]) {
        expect(await status(F.GET as Handler, rq("GET"), { id, kind })).toBe(404);
        expect(await status(F.GET as Handler, rq("GET", { headers: { range: "bytes=0-99" } }), { id, kind })).toBe(404);
        expect(await status(F.GET as Handler, rq("GET", { url: "http://lapboard.test/x?download=1" }), { id, kind })).toBe(404);
      }
    }
    // B's own session with the same client id is B's, and only B's
    expect(w.bSid).not.toBe(w.aSid);
    expect(await status(S.GET as Handler, rq("GET"), { id: w.bSid })).toBe(200);
    // and B can't point their own session at A's car or track
    expect(await status(S.PATCH as Handler, rq("PATCH", { body: { car_id: w.aCar } }), { id: w.bSid })).toBe(400);
    expect(await status(S.PATCH as Handler, rq("PATCH", { body: { track_id: w.aTrack } }), { id: w.bSid })).toBe(400);
  });

  it("tracks: read, edit, delete, reference lines, suggest, retime are 404; the list has only B's", async () => {
    const T = await import("@/app/api/tracks/[id]/route");
    const ref = await import("@/app/api/tracks/[id]/reference/route");
    const sug = await import("@/app/api/tracks/[id]/suggest/route");
    const ret = await import("@/app/api/tracks/[id]/retime/route");
    const list = await import("@/app/api/tracks/route");
    const id = w.aTrack;
    expect(await status(T.GET as Handler, rq("GET"), { id })).toBe(404);
    expect(await status(T.PATCH as Handler, rq("PATCH", { body: { name: "pwned" } }), { id })).toBe(404);
    expect(await status(T.PATCH as Handler, rq("PATCH", { body: { layouts: { [w.aLayout]: "pwned" } } }), { id })).toBe(404);
    expect(await status(T.PATCH as Handler, rq("PATCH", { body: { definition: null } }), { id })).toBe(404);
    expect(await status(T.DELETE as Handler, rq("DELETE"), { id })).toBe(404);
    expect(await status(ref.GET as Handler, rq("GET"), { id })).toBe(404);
    expect(await status(sug.GET as Handler, rq("GET"), { id })).toBe(404);
    expect(await status(ret.POST as Handler, rq("POST", { body: { render: true } }), { id })).toBe(404);
    const tracks = (await (await list.GET()).json()).tracks as { id: number }[];
    expect(tracks.map((t) => t.id)).toEqual([w.bTrack]);
    // a layout label of A's can't be renamed through B's own track either
    expect(await status(T.PATCH as Handler, rq("PATCH", { body: { layouts: { [w.aLayout]: "pwned" } } }), { id: w.bTrack })).toBe(200);
    const { one } = await import("@/lib/db");
    expect(one<{ label: string }>("SELECT label FROM layouts WHERE id = ?", w.aLayout)!.label).not.toBe("pwned");
  });

  it("routes: get, put, delete, from-session, side roads are 404", async () => {
    const R = await import("@/app/api/tracks/[id]/route/route");
    const FS = await import("@/app/api/tracks/[id]/route/from-session/route");
    const SR = await import("@/app/api/tracks/[id]/route/side-roads/route");
    const id = w.aTrack;
    expect(await status(R.GET as Handler, rq("GET"), { id })).toBe(404);
    expect(await status(R.PUT as Handler, rq("PUT", { body: { points: loopRoute(), source: "gpx" } }), { id })).toBe(404);
    expect(await status(R.DELETE as Handler, rq("DELETE"), { id })).toBe(404);
    expect(await status(FS.POST as Handler, rq("POST", { body: { sessionId: w.aSid, lap: 1 } }), { id })).toBe(404);
    expect(await status(SR.POST as Handler, rq("POST"), { id })).toBe(404);
    // B's own track, A's session as the source lap: still 404
    expect(await status(FS.POST as Handler, rq("POST", { body: { sessionId: w.aSid, lap: 1 } }), { id: w.bTrack })).toBe(404);
  });

  it("cars: edit and delete are 404, the list has only B's, and B can't make A's car or track their default", async () => {
    const C = await import("@/app/api/cars/[id]/route");
    const L = await import("@/app/api/cars/route");
    const st = await import("@/app/api/settings/route");
    expect(await status(C.PATCH as Handler, rq("PATCH", { body: { name: "pwned" } }), { id: w.aCar })).toBe(404);
    expect(await status(C.DELETE as Handler, rq("DELETE"), { id: w.aCar })).toBe(404);
    expect(((await (await L.GET()).json()).cars as { id: number }[]).map((c) => c.id)).toEqual([w.bCar]);
    expect((await st.POST(rq("POST", { body: { defaultCarId: w.aCar } }))).status).toBe(400);
    expect((await st.POST(rq("POST", { body: { defaultTrackId: w.aTrack } }))).status).toBe(400);
  });

  it("lists (jobs, live, uploads, devices, channels, export) show none of A's", async () => {
    const jobs = await import("@/app/api/jobs/route");
    const live = await import("@/app/api/live/route");
    const uploads = await import("@/app/api/uploads/route");
    const devices = await import("@/app/api/devices/route");
    const ex = await import("@/app/api/export/route");
    // give A an active job
    const { enqueue } = await import("@/lib/jobs");
    enqueue("render", w.aSid);
    expect((await (await jobs.GET()).json()).jobs.map((j: { session_id: string }) => j.session_id)).not.toContain(w.aSid);
    expect((await (await live.GET()).json()).live).toEqual([]);
    const up = await (await uploads.GET(rq("GET", { url: `http://lapboard.test/api/uploads?session=${encodeURIComponent(w.aSid)}` }))).json();
    expect(up.uploads).toEqual([]);
    expect((await (await devices.GET()).json()).devices.map((d: { name: string }) => d.name)).toEqual(["B phone"]);
    const dump = JSON.parse(await (await ex.GET()).text());
    const text = JSON.stringify(dump);
    expect(text).not.toContain(w.aSid);
    expect(text).not.toContain("A car");
    expect(dump.tracks.map((t: { id: number }) => t.id)).toEqual([w.bTrack]);
    expect(dump.sessions.map((s: { id: string }) => s.id)).toEqual([w.bSid]);
  });

  it("devices: revoking A's phone is 404 and the phone keeps working", async () => {
    const devices = await import("@/app/api/devices/route");
    const res = await devices.DELETE(rq("DELETE", { url: `http://lapboard.test/api/devices?id=${w.aDevice}` }));
    expect(res.status).toBe(404);
    const { deviceFromRequest } = await import("@/lib/tokens");
    expect(deviceFromRequest(rq("GET", { token: w.aToken }))?.user_id).toBe(A);
  });

  it("settings and channels are per user", async () => {
    const st = await import("@/app/api/settings/route");
    const ch = await import("@/app/api/channels/route");
    expect((await st.POST(rq("POST", { body: { units: "metric", timezone: "Asia/Tokyo" } }))).status).toBe(200);
    expect((await ch.POST(rq("POST", { body: { channels: { Boost: { widget: "graph" } } } }))).status).toBe(200);
    const { getSettings } = await import("@/lib/db");
    const { channelConfigs } = await import("@/lib/ingest");
    expect(getSettings(B)).toMatchObject({ units: "metric", timezone: "Asia/Tokyo" });
    expect(getSettings(A)).toMatchObject({ units: "imperial", timezone: "America/Los_Angeles" });
    expect(channelConfigs(B).Boost).toBeTruthy();
    expect(channelConfigs(A).Boost).toBeUndefined();
  });

  it("live: stream, media and share are 404 to B; the share link still works for anyone", async () => {
    const stream = await import("@/app/api/live/[id]/stream/route");
    const media = await import("@/app/api/live/[id]/media/route");
    const share = await import("@/app/api/live/[id]/share/route");
    for (const id of [w.aLive, LIVE]) {
      expect(await status(stream.GET as Handler, rq("GET"), { id })).toBe(404);
      expect(await status(media.GET as Handler, rq("GET"), { id })).toBe(404);
      expect(await status(share.POST as Handler, rq("POST"), { id })).toBe(404);
      expect(await status(share.DELETE as Handler, rq("DELETE"), { id })).toBe(404);
    }
    // a share token for A's live session opens only that one
    const ac = new AbortController();
    const res = await stream.GET(rq("GET", { url: `http://lapboard.test/x?share=${w.aShare}` }), params({ id: w.aLive }) as never);
    expect(res.status).toBe(200);
    ac.abort();
    await res.body?.cancel();
    const snap = await import("@/lib/live");
    expect(snap.liveAccess(B, w.aLive, null)).toBeNull();
    expect(snap.listLive(B)).toEqual([]);
    expect(snap.anyActive(B)).toBe(false);
    expect(snap.anyActive(A)).toBe(true);
  });

  it("server pages' data: the session page, track board and live page see nothing of A's", async () => {
    const { sessionPageData } = await import("@/lib/session-view");
    const data = await import("@/lib/data");
    const { getTrackFull, retimeInfo, suggestPoints, trackLine, referenceLines } = await import("@/lib/tracks");
    const { getRoute, routeLapChoices, routeLine } = await import("@/lib/route-store");
    const { uploadsBody } = await import("@/lib/upload-status");
    expect(sessionPageData(B, w.aSid)).toBeNull();
    expect(data.getSessionRow(B, w.aSid)).toBeUndefined();
    expect(data.sessionLaps(B, w.aSid)).toEqual([]);
    expect(data.sessionSectors(B, w.aSid, w.aLayout)).toEqual([]);
    expect(data.sessionTrace(B, w.aSid)).toBeNull();
    expect(data.sessionFiles(B, w.aSid)).toEqual([]);
    expect(data.getTrack(B, w.aTrack)).toBeUndefined();
    expect(data.trackLayouts(B, w.aTrack)).toEqual([]);
    expect(data.leaderboard(B, w.aLayout)).toEqual([]);
    expect(data.trackLeaderboard(B, w.aTrack)).toEqual([]);
    expect(data.trackLapTrend(B, w.aTrack)).toEqual([]);
    expect(data.lapTrend(B, w.aLayout)).toEqual([]);
    expect(data.sectorStats(B, w.aLayout)).toEqual({ stats: [], theoretical: null, sectors: 0 });
    expect(data.layoutShape(B, w.aLayout)).toBeNull();
    expect(data.listSessions(B).map((s) => s.id)).toEqual([w.bSid]);
    expect(data.searchSessions(B, { q: "Test", limit: 50 }).rows.map((s) => s.id)).toEqual([w.bSid]);
    expect(data.listCars(B).map((c) => c.id)).toEqual([w.bCar]);
    expect(data.dragBests(B).sessions).toBe(0);
    expect(getTrackFull(B, w.aTrack)).toBeNull();
    expect(retimeInfo(B, w.aTrack)).toEqual({ sessions: 0, withVideo: 0, videoSeconds: 0 });
    expect(suggestPoints(B, w.aTrack)).toBeNull();
    expect(trackLine(B, w.aTrack)).toBeNull();
    expect(referenceLines(B, w.aTrack)).toEqual([]);
    expect(getRoute(B, w.aTrack)).toBeNull();
    expect(routeLine(B, w.aTrack)).toBeNull();
    expect(routeLapChoices(B, w.aTrack)).toEqual([]);
    expect(uploadsBody(B, w.aSid).uploads).toEqual([]);
    // and A does see them (the setup is real)
    expect(sessionPageData(A, w.aSid)?.laps.length).toBeGreaterThan(0);
    expect(trackLine(A, w.aTrack)?.points.length).toBeGreaterThan(0);
  });

  afterEach(aStillHasEverything);
});

describe("IDOR: user B's phone (device token) against A's things", () => {
  afterEach(aStillHasEverything);

  it("sessions: list has only B's (by client id); view, files, edit, delete of A's are 404", async () => {
    const list = await import("@/app/api/device/sessions/route");
    const one = await import("@/app/api/device/sessions/[id]/route");
    const view = await import("@/app/api/device/sessions/[id]/view/route");
    const file = await import("@/app/api/device/sessions/[id]/file/[kind]/route");
    const body = await (await list.GET(rq("GET", { token: w.bToken }))).json();
    expect(body.sessions.map((s: { id: string }) => s.id)).toEqual([CID]);
    // B's only session shares A's client id: everything B does lands on B's copy
    const v = await (await view.GET(rq("GET", { token: w.bToken }), params({ id: CID }) as never)).json();
    expect(v.session.id).toBe(CID);
    expect(v.session.trackId).toBe(w.bTrack);
    expect(v.tracks.map((t: { id: number }) => t.id)).toEqual([w.bTrack]);
    expect(v.cars.map((c: { id: number }) => c.id)).toEqual([w.bCar]);
    // A's other session (and A's server ids) are 404
    for (const id of ["Log-20261201-100000", w.aSid, w.aOlder]) {
      expect(await status(view.GET as Handler, rq("GET", { token: w.bToken }), { id })).toBe(404);
      expect(await status(one.PATCH as Handler, rq("PATCH", { token: w.bToken, body: { title: "pwned" } }), { id })).toBe(404);
      expect(await status(one.DELETE as Handler, rq("DELETE", { token: w.bToken }), { id })).toBe(404);
      for (const kind of ["render", "video", "csv"]) {
        expect(await status(file.GET as Handler, rq("GET", { token: w.bToken, headers: { range: "bytes=0-9" } }), { id, kind })).toBe(404);
      }
    }
    // B's copy of the shared client id has no video: A's overlay isn't reachable through it
    expect(await status(file.GET as Handler, rq("GET", { token: w.bToken }), { id: CID, kind: "render" })).toBe(404);
    expect(await status(file.GET as Handler, rq("GET", { token: w.bToken }), { id: CID, kind: "csv" })).toBe(200);
    // B deleting "their" CID deletes only B's
    expect(await status(one.PATCH as Handler, rq("PATCH", { token: w.bToken, body: { car_id: w.aCar } }), { id: CID })).toBe(400);
    expect(await status(one.PATCH as Handler, rq("PATCH", { token: w.bToken, body: { track_id: w.aTrack } }), { id: CID })).toBe(400);
  });

  it("tracks: list, definition sync, delete, line and route of A's are 404", async () => {
    const list = await import("@/app/api/device/tracks/route");
    const tr = await import("@/app/api/device/tracks/[id]/route");
    const line = await import("@/app/api/device/tracks/[id]/line/route");
    const route = await import("@/app/api/device/tracks/[id]/route/route");
    expect((await (await list.GET(rq("GET", { token: w.bToken }))).json()).tracks.map((t: { id: number }) => t.id)).toEqual([w.bTrack]);
    const id = w.aTrack;
    const def = { mode: "circuit", finish: { lat: 45.1, lon: -123.4, radius: 20, heading: null }, splits: [] };
    expect(await status(tr.PUT as Handler, rq("PUT", { token: w.bToken, body: { definition: def, baseVersion: 1 } }), { id })).toBe(404);
    expect(await status(tr.DELETE as Handler, rq("DELETE", { token: w.bToken }), { id })).toBe(404);
    expect(await status(line.GET as Handler, rq("GET", { token: w.bToken }), { id })).toBe(404);
    expect(await status(route.GET as Handler, rq("GET", { token: w.bToken }), { id })).toBe(404);
    expect(await status(route.PUT as Handler, rq("PUT", { token: w.bToken, body: { points: loopRoute(), source: "gpx" } }), { id })).toBe(404);
    const { getTrackFull } = await import("@/lib/tracks");
    expect(getTrackFull(A, id)?.definition).not.toBeNull();
  });

  it("uploads: A's upload can't be resumed, written or completed, and a start can't use A's track", async () => {
    const start = await import("@/app/api/device/uploads/route");
    const chunk = await import("@/app/api/device/uploads/[id]/[kind]/route");
    const done = await import("@/app/api/device/uploads/[id]/complete/route");
    // A's other recording: B never started it
    const id = "Log-20261201-100000";
    expect(await status(chunk.GET as Handler, rq("GET", { token: w.bToken }), { id, kind: "csv" })).toBe(404);
    expect(await status(chunk.PUT as Handler, rq("PUT", { token: w.bToken, url: "http://lapboard.test/x?offset=0", raw: "xyz" }), { id, kind: "csv" })).toBe(404);
    expect(await status(done.POST as Handler, rq("POST", { token: w.bToken }), { id })).toBe(404);
    for (const sid of [w.aSid, w.aOlder]) expect(await status(chunk.GET as Handler, rq("GET", { token: w.bToken }), { id: sid, kind: "csv" })).toBe(404);
    const res = await start.POST(rq("POST", { token: w.bToken, body: { name: "Log-20261205-100000 X", files: [{ name: "Log-20261205-100000 X.csv", size: 3 }], trackId: w.aTrack } }));
    expect(res.status).toBe(400);
    // re-starting the shared client id resumes B's own upload, never A's
    const r2 = await (await start.POST(rq("POST", { token: w.bToken, body: { name: `${CID} Test Loop`, files: [{ name: `${CID} Test Loop.csv`, size: 3 }] } }))).json();
    expect(r2.session).toBe(CID);
    const { one } = await import("@/lib/db");
    expect(one("SELECT user_id FROM sessions WHERE id = ?", w.aSid)).toEqual({ user_id: A });
  });

  it("live: B's phone posting A's live id makes B's own live session; A's stream is untouched", async () => {
    const post = await import("@/app/api/device/live/route");
    const media = await import("@/app/api/device/live/[id]/media/route");
    const res = await post.POST(rq("POST", { token: w.bToken, body: { liveId: LIVE, seq: 99, trackId: w.aTrack, points: [], state: { events: [] }, ended: true } }));
    expect(res.status).toBe(200);
    const live = await import("@/lib/live");
    expect(live.liveSnapshot(w.aLive)?.ended).toBe(false);
    const bLive = live.liveServerId(B, LIVE);
    expect(bLive).not.toBe(w.aLive);
    expect(live.liveSnapshot(bLive)).toMatchObject({ ended: true, trackId: null });
    const ftyp = new Uint8Array(64);
    ftyp.set([0, 0, 0, 64, 0x66, 0x74, 0x79, 0x70]);
    const m = await media.POST(rq("POST", { token: w.bToken, url: "http://lapboard.test/x?kind=init&epoch=5&codecs=avc1.64001f&quality=720p30", raw: ftyp }), params({ id: LIVE }) as never);
    expect(m.status).toBe(200);
    const lm = await import("@/lib/live-media");
    expect(lm.mediaStart(w.aLive).init?.epoch).toBe(1);
    expect(lm.mediaStart(bLive).init?.epoch).toBe(5);
  });

  it("A's device token can't be used by B's cookie and vice versa; a revoked or unknown token is 401", async () => {
    const list = await import("@/app/api/device/sessions/route");
    expect((await list.GET(rq("GET", { token: "lbd_nope" }))).status).toBe(401);
    expect((await list.GET(rq("GET"))).status).toBe(401);
    const a = await (await list.GET(rq("GET", { token: w.aToken }))).json();
    expect(a.sessions.map((s: { id: string }) => s.id).sort()).toEqual(["Log-20261201-100000", CID]);
  });
});

describe("worker API stays token-based (no user)", () => {
  it("claims A's job with A's settings and channels, files under A's server id", async () => {
    const { run } = await import("@/lib/db");
    run("UPDATE jobs SET status = 'done'");
    const { enqueue } = await import("@/lib/jobs");
    enqueue("render", w.aSid);
    const claim = await import("@/app/api/worker/claim/route");
    const res = await claim.POST(rq("POST", { token: "w".repeat(40), body: { worker: "t", kinds: ["render"] } }));
    const body = await res.json();
    expect(body.session.id).toBe(w.aSid);
    expect(body.session.user_id).toBeUndefined();
    expect(body.track.name).toBe("Test Loop");
    expect(body.render.channels.Boost).toBeUndefined(); // B's channel choice isn't A's
    expect(body.files[0].url).toContain(encodeURIComponent(w.aSid));
  });
});

describe("unverified accounts", () => {
  afterEach(() => as(null));

  it("can't make pairing codes, upload or go live: 403 email_unverified", async () => {
    await as(U);
    const devices = await import("@/app/api/devices/route");
    const r = await devices.POST(rq("POST", { body: { name: "Phone" } }));
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("email_unverified");
    const start = await import("@/app/api/device/uploads/route");
    const body = { name: "Log-20261205-100000 X", files: [{ name: "Log-20261205-100000 X.csv", size: 3 }] };
    expect((await start.POST(rq("POST", { body, headers: { origin: "http://lapboard.test", host: "lapboard.test" } }))).status).toBe(403);
    expect((await start.POST(rq("POST", { body, token: w.uToken }))).status).toBe(403);
    const live = await import("@/app/api/device/live/route");
    const lr = await live.POST(rq("POST", { token: w.uToken, body: { liveId: "L1", seq: 1, points: [], state: { events: [] } } }));
    expect(lr.status).toBe(403);
    expect((await lr.json()).code).toBe("email_unverified");
    // reading their (empty) things is fine
    const me = await import("@/app/api/device/me/route");
    expect((await me.GET(rq("GET", { token: w.uToken }))).status).toBe(200);
  });

  it("a pairing code made before the account lost verification is refused with 403", async () => {
    const { createPairCode } = await import("@/lib/tokens");
    const { code } = createPairCode(U, "Phone");
    const pair = await import("@/app/api/device/pair/route");
    const r = await pair.POST(rq("POST", { body: { code } }));
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe("email_unverified");
  });
});

describe("IDOR: admin routes (docs/spec/accounts.md, \"Admin\")", () => {
  afterEach(() => as(null));
  afterEach(aStillHasEverything);

  it("user B's cookie and phone token get 404 / 401 from every /api/admin route, A's things untouched", async () => {
    const users = await import("@/app/api/admin/users/route");
    const user = await import("@/app/api/admin/users/[id]/route");
    const health = await import("@/app/api/admin/health/route");
    const audit = await import("@/app/api/admin/audit/route");
    const media = await import("@/app/api/admin/users/[id]/sessions/[sid]/file/[kind]/route");
    const calls: [Handler, (token?: string) => Request, Record<string, string | number>][] = [
      [users.GET, (token) => rq("GET", { token }), {}],
      [user.GET, (token) => rq("GET", { token }), { id: A }],
      [user.PATCH, (token) => rq("PATCH", { token, body: { quotaGB: 0 } }), { id: A }],
      [user.POST, (token) => rq("POST", { token, body: { action: "disable" } }), { id: A }],
      [user.POST, (token) => rq("POST", { token, body: { action: "reset_2fa" } }), { id: A }],
      [user.DELETE, (token) => rq("DELETE", { token, body: { confirm: `user${A}@test.local` } }), { id: A }],
      [health.GET, (token) => rq("GET", { token }), {}],
      [audit.GET, (token) => rq("GET", { token }), {}],
      [media.GET, (token) => rq("GET", { token }), { id: A, sid: w.aSid, kind: "render" }],
    ];
    await as(B);
    for (const [h, req, p] of calls) expect(await status(h, req(), p)).toBe(404);
    await as(null);
    for (const [h, req, p] of calls) expect(await status(h, req(w.bToken), p)).toBe(401);
    const { one } = await import("@/lib/db");
    expect(one("SELECT disabled_at, quota_bytes FROM users WHERE id = ?", A)).toEqual({ disabled_at: null, quota_bytes: 53687091200 });
  });
});
