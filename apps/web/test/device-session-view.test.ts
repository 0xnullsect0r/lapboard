import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_M, loopAnalysis, loopFinish, loopRoute, loopSplits } from "./fixtures/loop";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const ctx = (id: string) => ({ params: Promise.resolve({ id: encodeURIComponent(id) }) });
const fctx = (id: string, kind: string) => ({ params: Promise.resolve({ id: encodeURIComponent(id), kind }) });
const req = (method: string, token?: string, body?: unknown, headers: Record<string, string> = {}, url = "http://x/api") =>
  new Request(url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

let seq = 0;
async function session(trackId: number, a: ReturnType<typeof loopAnalysis>) {
  const { startUpload, completeUpload, setReceived, storeAnalysis } = await import("@/lib/ingest");
  const { rawPath } = await import("@/lib/storage");
  const name = `Log-20261202-1916${String(seq++).padStart(2, "0")} Test Loop`;
  const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 3 }], trackId }, "device:test");
  mkdirSync(path.dirname(rawPath(s.session, "csv")), { recursive: true });
  writeFileSync(rawPath(s.session, "csv"), "abc");
  setReceived(s.session, "csv", 3);
  completeUpload(s.session);
  storeAnalysis(s.session, a);
  return s.session;
}

async function setup(withRoute = true) {
  const { createDevice } = await import("@/lib/tokens");
  const { createTrack } = await import("@/lib/tracks");
  const { putRoute } = await import("@/lib/route-store");
  const { definitionKey, DefinitionInput } = await import("@/lib/trackdef");
  const [flat, flon] = loopFinish();
  const def = DefinitionInput.parse({
    mode: "circuit",
    finish: { lat: flat, lon: flon, radius: 20, heading: null },
    splits: loopSplits().map(([lat, lon]) => ({ lat, lon, radius: 20, heading: null })),
  });
  const { id: trackId } = createTrack(1, { name: "Test Loop", definition: def });
  if (withRoute) putRoute(1, trackId, { points: loopRoute(), source: "drawn" });
  const key = definitionKey(def);
  const older = await session(trackId, loopAnalysis({ pace: [0.95], key, startedAt: 1796000000 }));
  const sid = await session(trackId, loopAnalysis({ pace: [1, 1.04, 0.98], key }));
  const { token } = createDevice(1, "Pixel");
  return { token, trackId, sid, older };
}

describe("device session API", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    seq = 0;
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  });

  it("GET /view needs a device token and 404s unknown or unsafe ids", async () => {
    const { token, sid } = await setup();
    const { GET } = await import("@/app/api/device/sessions/[id]/view/route");
    expect((await GET(req("GET"), ctx(sid))).status).toBe(401);
    expect((await GET(req("GET", "nope"), ctx(sid))).status).toBe(401);
    expect((await GET(req("GET", token), ctx("Log-19990101-000000"))).status).toBe(404);
    expect((await GET(req("GET", token), ctx("../etc"))).status).toBe(404);
  });

  it("GET /view sends what the session page renders, from the same functions", async () => {
    const { token, sid, older, trackId } = await setup();
    const { GET } = await import("@/app/api/device/sessions/[id]/view/route");
    const { sessionPageData } = await import("@/lib/session-view");
    const { theoreticalOf } = await import("@/lib/sectors");
    const res = await GET(req("GET", token), ctx(sid));
    expect(res.status).toBe(200);
    const v = await res.json();
    const page = sessionPageData(1, sid)!;

    expect(v.version).toBe(1);
    expect(v.session).toMatchObject({ id: sid, trackId, track: "Test Loop", mode: "circuit", timed: true, lapWord: "Lap", unit: "MPH", status: "ready" });
    expect(v.session.vmaxMps).toBeCloseTo(page.x.vmax! * 0.44704, 1);
    expect(v.settings).toEqual({ units: "imperial", timezone: "America/Los_Angeles" });

    // laps and sectors, with the page's colours
    expect(v.laps.map((l: { num: number }) => l.num)).toEqual([0, 1, 2, 3, 4]);
    expect(v.laps.map((l: { timeS: number | null }) => l.timeS)).toEqual(page.laps.map((l) => l.time_s));
    expect(v.laps[2].sectors).toHaveLength(3);
    expect(v.laps[2].sectors.map((q: { color: string }) => q.color)).toEqual(page.sectors.filter((q) => q.lap === 2).map((q) => q.color));
    // lap 2 is the fastest everywhere: its sectors beat every earlier one
    expect(v.laps[2].sectors.every((q: { color: string }) => q.color === "purple")).toBe(true);
    expect(v.best).toBe(Math.min(...page.timed.map((l) => l.time_s!)));
    expect(v.pb).toMatchObject({ sessionId: sid, lap: 2, thisSession: true });
    expect(v.sectorCount).toBe(3);
    expect(v.theoretical).toBe(theoreticalOf(page.sectors, 3));
    expect(v.theoretical).toBeLessThanOrEqual(v.best + 1e-9);
    expect(v.layoutTheoretical).toBe(page.layoutTheoretical);

    // driven line: decimated trace in m/s with the replay channels
    expect(v.map.trace.t.length).toBe(v.map.trace.lat.length);
    expect(v.map.trace.v[10]).toBeCloseTo(page.trace!.spd[10] * 0.44704, 1);
    expect(v.map.trace.altFt).toHaveLength(v.map.trace.t.length);
    expect(v.map.trace.roll).toHaveLength(v.map.trace.t.length);
    expect(v.map.trace.d.at(-1)).toBeGreaterThan(3 * LOOP_M);
    expect(v.map.zones).toHaveLength(3);
    expect(v.map.splits).toHaveLength(2);

    // speed map: route corners, runs identical to the page's analysis, accel per sample
    expect(v.speedMap.source).toBe("route");
    expect(v.speedMap.corners.length).toBe(4);
    expect(v.speedMap.runs).toEqual(page.speedMap!.analysis.runs);
    expect(v.speedMap.corners).toEqual(page.speedMap!.analysis.corners);
    expect(v.speedMap.initial).toBe("2");
    const line = v.speedMap.lines.find((l: { key: string }) => l.key === "2");
    expect(line.a).toHaveLength(line.v.length);
    expect(line.roll).toHaveLength(line.v.length);
    expect(Math.min(...line.a)).toBeLessThan(-0.1);
    expect(v.speedMap.lines.map((l: { key: string }) => l.key)).toEqual(["1", "2", "3"]);

    // compare laps: the page's series, speeds converted to m/s
    expect(v.compare.laps.map((l: { num: number }) => l.num)).toEqual([1, 2, 3, 4].slice(0, page.series.length));
    expect(v.compare.laps[0].v[5]).toBeCloseTo(page.series[0].v[5] * 0.44704, 1);
    expect(v.compare.reference).toBeNull();

    // not drag / trail
    expect(v.drag).toBeNull();
    expect(v.trail).toBeNull();

    // files and video
    expect(v.files).toEqual([{ kind: "csv", name: expect.stringContaining(".csv"), size: 3, received: 3, complete: true, url: `/api/device/sessions/${encodeURIComponent(sid)}/file/csv` }]);
    expect(v.video).toMatchObject({ status: "none", url: null, hasRaw: false });
    expect(v.tracks).toEqual([{ id: trackId, name: "Test Loop" }]);

    // the older session compares against this one's PB from another session
    const o = await (await GET(req("GET", token), ctx(older))).json();
    expect(o.pb).toMatchObject({ sessionId: sid, thisSession: false });
    expect(o.compare.reference.label).toMatch(/^PB /);
    expect(o.speedMap.lines.map((l: { key: string }) => l.key)).toContain("pb");
  });

  it("falls back to corners found on the best lap without a route", async () => {
    const { token, sid } = await setup(false);
    const { GET } = await import("@/app/api/device/sessions/[id]/view/route");
    const v = await (await GET(req("GET", token), ctx(sid))).json();
    expect(v.speedMap.source).toBe("lap");
    expect(v.speedMap.corners.length).toBeGreaterThanOrEqual(4);
  });

  it("streams files and the overlay video with Range requests", async () => {
    const { token, sid } = await setup();
    const { GET } = await import("@/app/api/device/sessions/[id]/file/[kind]/route");
    const view = await import("@/app/api/device/sessions/[id]/view/route");
    const { renderPath } = await import("@/lib/storage");
    const { run } = await import("@/lib/db");
    expect((await GET(req("GET"), fctx(sid, "csv"))).status).toBe(401);
    const csv = await GET(req("GET", token), fctx(sid, "csv"));
    expect(csv.status).toBe(200);
    expect(await csv.text()).toBe("abc");
    expect(csv.headers.get("content-disposition")).toContain(".csv");
    expect((await GET(req("GET", token), fctx(sid, "render"))).status).toBe(404);
    expect((await GET(req("GET", token), fctx(sid, "nope"))).status).toBe(404);
    expect((await GET(req("GET", token), fctx("../x", "csv"))).status).toBe(404);

    mkdirSync(path.dirname(renderPath(sid)), { recursive: true });
    writeFileSync(renderPath(sid), Buffer.from("0123456789"));
    run("UPDATE sessions SET video_status = 'ready' WHERE id = ?", sid);
    const part = await GET(req("GET", token, undefined, { range: "bytes=2-5" }), fctx(sid, "render"));
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(part.headers.get("accept-ranges")).toBe("bytes");
    expect(await part.text()).toBe("2345");
    const v = await (await view.GET(req("GET", token), ctx(sid))).json();
    expect(v.video).toMatchObject({ status: "ready", url: `/api/device/sessions/${encodeURIComponent(sid)}/file/render` });
  });

  it("PATCH edits title, notes, car and track like the website", async () => {
    const { token, sid, trackId } = await setup();
    const { PATCH } = await import("@/app/api/device/sessions/[id]/route");
    const { one, run, now } = await import("@/lib/db");
    const car = Number(run("INSERT INTO cars (name, notes, created_at) VALUES ('Miata', '', ?)", now()).lastInsertRowid);
    expect((await PATCH(req("PATCH", undefined, { title: "x" }), ctx(sid))).status).toBe(401);
    expect((await PATCH(req("PATCH", token, { title: "x" }), ctx("Log-19990101-000000"))).status).toBe(404);
    expect((await PATCH(req("PATCH", token, { title: "" }), ctx(sid))).status).toBe(400);
    expect((await PATCH(req("PATCH", token, { car_id: 9999 }), ctx(sid))).status).toBe(400);
    expect((await PATCH(req("PATCH", token, { track_id: 9999 }), ctx(sid))).status).toBe(400);
    const ok = await PATCH(req("PATCH", token, { title: "Evening run", notes: "Dry, 18 °C", car_id: car }), ctx(sid));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(one("SELECT title, notes, car_id, track_id FROM sessions WHERE id = ?", sid)).toEqual({ title: "Evening run", notes: "Dry, 18 °C", car_id: car, track_id: trackId });
    // clearing the track re-times the session
    expect((await PATCH(req("PATCH", token, { track_id: null }), ctx(sid))).status).toBe(200);
    expect(one<{ track_id: number | null; status: string }>("SELECT track_id, status FROM sessions WHERE id = ?", sid)).toMatchObject({ track_id: null, status: "analyzing" });
  });

  it("GET /api/device/sessions lists the website's fields and filters", async () => {
    const { token, sid, older, trackId } = await setup();
    const { GET } = await import("@/app/api/device/sessions/route");
    const { sessionPageData } = await import("@/lib/session-view");
    expect((await GET(req("GET"))).status).toBe(401);
    const body = await (await GET(req("GET", token))).json();
    expect(body.total).toBe(2);
    expect(body.sessions.map((s: { id: string }) => s.id)).toEqual([sid, older]);
    const row = body.sessions[0];
    expect(row).toMatchObject({ id: sid, status: "ready", video_status: "none", track_id: trackId, track: "Test Loop", laps_done: 3, mode: "circuit", car: null, started_at: 1796267797 });
    // the old fields stay
    expect(row.files).toEqual({ csv: { size: 3, received: 3 } });
    expect(row.best_lap_s).toBe(sessionPageData(1, sid)!.x.best_lap_s);
    expect(row.theoretical_s).toBe(sessionPageData(1, sid)!.theoretical);
    expect(row.distance_m).toBeGreaterThan(0);
    expect(row.vmax_mps).toBeGreaterThan(25);

    const fastest = await (await GET(req("GET", token, undefined, {}, "http://x/api?sort=fastest"))).json();
    expect(fastest.sessions[0].id).toBe(sid);
    const { PATCH } = await import("@/app/api/device/sessions/[id]/route");
    await PATCH(req("PATCH", token, { notes: "wet tyres" }), ctx(older));
    const q = await (await GET(req("GET", token, undefined, {}, "http://x/api?q=wet"))).json();
    expect(q.sessions.map((s: { id: string }) => s.id)).toEqual([older]);
    const none = await (await GET(req("GET", token, undefined, {}, "http://x/api?track=999"))).json();
    expect(none).toEqual({ total: 0, sessions: [] });
  });
});
