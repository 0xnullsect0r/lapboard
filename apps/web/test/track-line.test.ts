import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const LAT0 = 45.1;
const LON0 = -123.4;
const M = 180 / (Math.PI * 6371000); // degrees of latitude per metre (the haversine's earth)
const north = (m: number) => LAT0 + m * M;

const DEF = {
  mode: "circuit",
  finish: { lat: LAT0, lon: LON0, radius: 20, heading: null },
  splits: [
    { lat: north(100), lon: LON0, radius: 20, heading: null },
    { lat: north(200), lon: LON0, radius: 20, heading: null },
  ],
};

const ctx = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });
const get = (token?: string) => new Request("http://x/api", { headers: token ? { authorization: `Bearer ${token}` } : {} });

/** A 4 Hz trace driving due north at `mps` from t = 0 to `dur`. */
function trace(dur: number, mps: number, hz = 4) {
  const n = Math.floor(dur * hz) + 1;
  const t = Array.from({ length: n }, (_, i) => i / hz);
  return { hz, t, lat: t.map((x) => north(x * mps)), lon: t.map(() => LON0), spd: t.map(() => mps / 0.44704) };
}

type Lap = { num: number; start_t: number; end_t: number | null; time_s: number | null; vmax: number | null };
type Sec = { lap: number; sector: number; start_t: number; end_t: number; time_s: number; complete: boolean };

function analysis(o: { key: string; laps: Lap[]; sectors?: Sec[]; trace?: Record<string, unknown>; startedAt?: number }) {
  return {
    track: "T",
    started_at: o.startedAt ?? 1796267797,
    duration_s: 100,
    distance_m: 1000,
    vmax: 80,
    unit: "MPH" as const,
    layout: { key: o.key, finish: [LAT0, LON0] as [number, number], splits: [] },
    laps: o.laps,
    sectors: o.sectors ?? [],
    extra: [],
    trace: o.trace ?? trace(100, 10),
    meta: {},
  };
}

let seq = 0;
async function session(trackId: number, a: ReturnType<typeof analysis>) {
  const { startUpload, completeUpload, setReceived, storeAnalysis } = await import("@/lib/ingest");
  const { rawPath } = await import("@/lib/storage");
  const name = `Log-20261202-1916${String(seq++).padStart(2, "0")} T`;
  const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 3 }], trackId }, "web");
  mkdirSync(path.dirname(rawPath(s.session, "csv")), { recursive: true });
  writeFileSync(rawPath(s.session, "csv"), "abc");
  setReceived(s.session, "csv", 3);
  completeUpload(s.session);
  storeAnalysis(s.session, a);
  return s.session;
}

const lap = (num: number, start: number, end: number): Lap => ({ num, start_t: start, end_t: end, time_s: end - start, vmax: 50 });

async function setup() {
  const { createDevice } = await import("@/lib/tokens");
  const { createTrack } = await import("@/lib/tracks");
  const { DefinitionInput, definitionKey } = await import("@/lib/trackdef");
  const route = await import("@/app/api/device/tracks/[id]/line/route");
  const { token } = createDevice(1, "Pixel");
  const def = DefinitionInput.parse(DEF);
  const call = async (id: number | string) => {
    const r = await route.GET(get(token), ctx(id));
    return { status: r.status, body: await r.json() };
  };
  return { token, route, createTrack, def, curKey: definitionKey(def), call };
}

describe("GET /api/device/tracks/:id/line", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    seq = 0;
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  });

  it("needs a device token and 404s unknown tracks", async () => {
    const { route, createTrack, call } = await setup();
    const { id } = createTrack(1, { name: "T" });
    expect((await route.GET(get(), ctx(id))).status).toBe(401);
    expect((await route.GET(get("nope"), ctx(id))).status).toBe(401);
    expect(await call(999)).toEqual({ status: 404, body: { error: "not found" } });
    expect((await call("abc")).status).toBe(404);
  });

  it("is empty for a track with no timed lap", async () => {
    const { createTrack, call } = await setup();
    const { id } = createTrack(1, { name: "T" });
    // an untimed out lap only
    await session(id, analysis({ key: "k", laps: [{ num: 0, start_t: 0, end_t: 50, time_s: null, vmax: null }] }));
    expect(await call(id)).toEqual({
      status: 200,
      body: { trackId: id, sessionId: null, lap: null, lapTimeS: null, layoutKey: null, points: [], t: [], sectorHistory: {} },
    });
  });

  it("picks the fastest lap across sessions", async () => {
    const { createTrack, call } = await setup();
    const { id } = createTrack(1, { name: "T" });
    await session(id, analysis({ key: "k", laps: [lap(1, 5, 95), lap(2, 95, 100)].map((l, i) => (i === 1 ? { ...l, time_s: null } : l)) }));
    const fast = await session(id, analysis({ key: "k", laps: [lap(1, 0, 85), lap(2, 10, 90)], startedAt: 1796300000 }));
    const { body } = await call(id);
    expect(body).toMatchObject({ trackId: id, sessionId: fast, lap: 2, lapTimeS: 80, layoutKey: "k" });
    expect(body.t[0]).toBe(0);
    expect(body.t.at(-1)).toBe(80);
    expect(body.points[0]).toEqual([+north(100).toFixed(6), LON0, 1]);
  });

  it("prefers a lap on the track's current layout, else the best on any", async () => {
    const { createTrack, call, def, curKey } = await setup();
    const { id } = createTrack(1, { name: "T", definition: def });
    const other = await session(id, analysis({ key: "old", laps: [lap(1, 0, 60)] }));
    expect((await call(id)).body).toMatchObject({ sessionId: other, lapTimeS: 60, layoutKey: "old" });
    const cur = await session(id, analysis({ key: curKey, laps: [lap(1, 0, 90)] }));
    expect((await call(id)).body).toMatchObject({ sessionId: cur, lapTimeS: 90, layoutKey: curKey });
  });

  it("drops points closer than 5 m, keeping the first and last", async () => {
    const { createTrack, call } = await setup();
    const { distanceM } = await import("@/lib/trackdef");
    const { id } = createTrack(1, { name: "T" });
    // 1.2 m/s at 4 Hz: 0.3 m between samples; lap 10 s → 50 s is 48 m
    await session(id, analysis({ key: "k", laps: [lap(1, 10, 50.1)], trace: trace(60, 1.2) }));
    const { body } = await call(id);
    const p = body.points as [number, number, number][];
    expect(body.t.length).toBe(p.length);
    expect(body.t[0]).toBe(0);
    expect(body.t[1]).toBe(4.25); // 17 samples: the first at least 5 m on
    expect(body.t.at(-1)).toBe(40);
    expect(p[0][0]).toBe(+north(12).toFixed(6));
    expect(p.at(-1)![0]).toBe(+north(60).toFixed(6));
    expect(p.length).toBe(11); // 0, 5.1, …, 45.9 m, then the last at 48 m
    for (let i = 1; i < p.length - 1; i++) expect(distanceM(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1])).toBeGreaterThan(5);
    for (let i = 1; i < body.t.length; i++) expect(body.t[i]).toBeGreaterThan(body.t[i - 1]);
  });

  it("thins a long line evenly to 2000 points", async () => {
    const { createTrack, call } = await setup();
    const { decimateLine } = await import("@/lib/tracks");
    const { id } = createTrack(1, { name: "T" });
    // 40 m/s at 4 Hz: every sample is 10 m on; a 900 s lap is 3600 samples
    await session(id, analysis({ key: "k", laps: [lap(1, 0, 900)], trace: trace(900, 40) }));
    const { body } = await call(id);
    expect(body.points.length).toBe(2000);
    expect(body.t[0]).toBe(0);
    expect(body.t.at(-1)).toBe(900);
    const gaps = body.t.slice(1).map((x: number, i: number) => x - body.t[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0.25);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(0.75);

    const lat = Array.from({ length: 5000 }, (_, i) => north(i * 10));
    const keep = decimateLine(lat, lat.map(() => LON0));
    expect(keep.length).toBe(2000);
    expect(keep[0]).toBe(0);
    expect(keep.at(-1)).toBe(4999);
    expect(decimateLine([LAT0], [LON0])).toEqual([0]);
    expect(decimateLine([LAT0, LAT0], [LON0, LON0])).toEqual([0, 1]);
  });

  it("assigns sectors from the lap's sector rows", async () => {
    const { createTrack, call, def, curKey } = await setup();
    const { id } = createTrack(1, { name: "T", definition: def });
    // 12 m/s: samples 3 m apart, so a point every 6 m = every 0.5 s. Lap 10 → 70; sector rows cover 12 → 68.
    const sec = (sector: number, a: number, b: number): Sec => ({ lap: 1, sector, start_t: a, end_t: b, time_s: b - a, complete: true });
    await session(id, analysis({ key: curKey, laps: [lap(1, 10, 70)], sectors: [sec(1, 12, 30), sec(2, 30, 50), sec(3, 50, 68)], trace: trace(80, 12) }));
    const { body } = await call(id);
    const at = (rel: number) => body.points[body.t.indexOf(rel)][2];
    expect(at(0)).toBe(1); // before the first row
    expect(at(5)).toBe(1);
    expect(at(19.5)).toBe(1);
    expect(at(20)).toBe(2); // [30, 50)
    expect(at(39.5)).toBe(2);
    expect(at(40)).toBe(3);
    expect(at(59.5)).toBe(3); // after the last row
    expect(at(60)).toBe(3);
  });

  it("assigns sectors from the definition's splits when the best lap is on another layout", async () => {
    const { createTrack, call, def } = await setup();
    const { id } = createTrack(1, { name: "T", definition: def });
    // sector rows of the old layout don't count; 12 m/s from t = 0, a point every 6 m
    const rows: Sec[] = [{ lap: 1, sector: 2, start_t: 0, end_t: 30, time_s: 30, complete: true }];
    await session(id, analysis({ key: "old", laps: [lap(1, 0, 30)], sectors: rows, trace: trace(40, 12) }));
    const { body } = await call(id);
    const byM = (m: number) => body.points[body.t.indexOf(m / 12)][2];
    expect(byM(0)).toBe(1);
    expect(byM(96)).toBe(1);
    expect(byM(102)).toBe(2); // nearest to split 1 (100 m)
    expect(byM(192)).toBe(2);
    expect(byM(198)).toBe(3); // nearest to split 2 (200 m)
    expect(byM(360)).toBe(3);
  });

  it("without a definition or sector rows every point is sector 1", async () => {
    const { createTrack, call } = await setup();
    const { id } = createTrack(1, { name: "T" });
    await session(id, analysis({ key: "k", laps: [lap(1, 0, 30)], trace: trace(40, 10) }));
    const { body } = await call(id);
    expect(body.points.length).toBeGreaterThan(30);
    expect(new Set(body.points.map((p: number[]) => p[2]))).toEqual(new Set([1]));
  });

  it("sector history: complete times on the current layout, oldest first, newest 100", async () => {
    const { createTrack, call, def, curKey } = await setup();
    const { id } = createTrack(1, { name: "T", definition: def });
    const sec = (l: number, sector: number, time: number, complete = true): Sec => ({ lap: l, sector, start_t: l * 100 + sector, end_t: l * 100 + sector + time, time_s: time, complete });
    // newer session first, to show ordering is by when it was driven
    await session(id, analysis({ key: curKey, startedAt: 1796400000, laps: [lap(1, 0, 90)], sectors: [sec(1, 1, 30.12345), sec(1, 2, 31), sec(1, 3, 29, false)] }));
    await session(id, analysis({ key: curKey, startedAt: 1796300000, laps: [lap(1, 0, 95)], sectors: [sec(1, 1, 33), sec(1, 2, 32), sec(1, 3, 30)] }));
    await session(id, analysis({ key: "old", startedAt: 1796500000, laps: [lap(1, 0, 50)], sectors: [sec(1, 1, 10), sec(1, 2, 10)] }));
    const { body } = await call(id);
    expect(body.layoutKey).toBe(curKey);
    expect(body.sectorHistory).toEqual({ "1": [33, 30.123], "2": [32, 31], "3": [30] });

    // a long session: only its newest 100 per sector
    const many = Array.from({ length: 150 }, (_, i) => sec(i + 1, 1, 20 + i / 1000));
    await session(id, analysis({ key: curKey, startedAt: 1796600000, laps: [lap(1, 0, 100)], sectors: many }));
    const h = (await call(id)).body.sectorHistory;
    expect(h["1"].length).toBe(100);
    expect(h["1"][0]).toBe(20.05);
    expect(h["1"].at(-1)).toBe(20.149);
    expect(h["2"]).toEqual([32, 31]);
  });

  it("sector history without a definition is the best lap's layout", async () => {
    const { createTrack, call } = await setup();
    const { id } = createTrack(1, { name: "T" });
    const sec = (sector: number, time: number): Sec => ({ lap: 1, sector, start_t: sector * 10, end_t: sector * 10 + time, time_s: time, complete: true });
    await session(id, analysis({ key: "a", laps: [lap(1, 0, 60)], sectors: [sec(1, 21), sec(2, 22)] }));
    await session(id, analysis({ key: "b", laps: [lap(1, 0, 70)], sectors: [sec(1, 25)] }));
    const { body } = await call(id);
    expect(body.layoutKey).toBe("a");
    expect(body.sectorHistory).toEqual({ "1": [21], "2": [22] });
  });
});
