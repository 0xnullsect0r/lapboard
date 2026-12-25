import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/* ---------------------------------------------------------------- georef + UTM */

describe("UTM and the Willamina georef", () => {
  it("inverts UTM 10N to the millimetre on points from willamina-loop/build/gps_avg.csv", async () => {
    const { utmToLatLon, latLonToUtm } = await import("@/lib/utm");
    // x,y (UTM E/N), lat, lon rows of gps_avg.csv (the averaged real line)
    for (const [e, n, lat, lon] of [
      [466008.034, 4995186.862, 45.1093332, -123.432109],
      [466007.692, 4995188.825, 45.1093509, -123.4321135],
    ]) {
      const [a, b] = utmToLatLon(10, e, n);
      expect(Math.abs(a - lat)).toBeLessThan(2e-7);
      expect(Math.abs(b - lon)).toBeLessThan(2e-7);
      const [e2, n2] = latLonToUtm(10, lat, lon);
      expect(Math.abs(e2 - e)).toBeLessThan(0.03);
      expect(Math.abs(n2 - n)).toBeLessThan(0.03);
    }
  });

  it("maps AC world (0,0,0) on Willamina Loop to the track's UTM origin", async () => {
    const { georefFor, worldToGeo, geoToWorld } = await import("@/lib/sim-georef");
    const { utmToLatLon } = await import("@/lib/utm");
    const g = georefFor("ac", "willamina_loop")!;
    expect(g).toBeTruthy();
    const [lat, lon, alt] = worldToGeo(g, 0, 0, 0);
    const [elat, elon] = utmToLatLon(10, 463230, 4995500);
    expect(lat).toBeCloseTo(elat, 9);
    expect(lon).toBeCloseTo(elon, 9);
    expect(alt).toBe(63);
    // AC z points south: z = +100 is 100 m south
    const [lat2, lon2] = worldToGeo(g, 0, 0, 100);
    expect((lat - lat2) * 111320).toBeGreaterThan(99);
    expect((lat - lat2) * 111320).toBeLessThan(101);
    const [x, z] = geoToWorld(g, lat2, lon2);
    expect(Math.abs(x)).toBeLessThan(0.01);
    expect(Math.abs(z - 100)).toBeLessThan(0.01);
  });

  it("matches the worker's Python registry and channel table", () => {
    const py = readFileSync(path.resolve(import.meta.dirname, "../../worker/lapboard_worker/sim.py"), "utf8");
    expect(py).toContain('"ac:willamina_loop:": {"type": "utm", "zone": 10, "e0": 463230.0, "n0": 4995500.0, "h0": 63.0}');
    return import("@/lib/sim-channels").then(({ SIM_CHANNELS }) => {
      for (const [k, c] of Object.entries(SIM_CHANNELS)) {
        if (/FL|FR|RL|RR$/.test(k)) continue; // per-wheel ones are generated in both
        expect(py, `channel ${k}`).toContain(`"${k}": ("${c.col}", ${c.scale ?? 1})`);
      }
    });
  });
});

/* ---------------------------------------------------------------- fit link */

describe("fitSimilarity", () => {
  it("finds a rotated, scaled, shifted copy of a track with a small residual", async () => {
    const { fitSimilarity } = await import("@/lib/simfit");
    // a lumpy closed loop, ~3 km
    const src = { x: [] as number[], y: [] as number[] };
    for (let i = 0; i < 1500; i++) {
      const a = (i / 1500) * 2 * Math.PI;
      const r = 450 + 80 * Math.sin(3 * a) + 40 * Math.cos(5 * a);
      src.x.push(r * Math.cos(a) + 0.3 * r * Math.sin(2 * a));
      src.y.push(r * Math.sin(a));
    }
    const ang = 1.1, s = 1.03, tx = 1234, ty = -567;
    const dst = { x: [] as number[], y: [] as number[] };
    for (let i = 0; i < src.x.length; i += 3) {
      // the real line: transformed, sampled differently, with 3 m of GPS noise
      const n = () => (Math.random() - 0.5) * 6;
      dst.x.push(s * (Math.cos(ang) * src.x[i] - Math.sin(ang) * src.y[i]) + tx + n());
      dst.y.push(s * (Math.sin(ang) * src.x[i] + Math.cos(ang) * src.y[i]) + ty + n());
    }
    const f = fitSimilarity(src, dst);
    expect(f.residual).toBeLessThan(15);
    expect(f.residual).toBeLessThan(5);
    expect(f.s).toBeGreaterThan(0.99);
    expect(f.s).toBeLessThan(1.07);
    expect(Math.abs(Math.atan2(f.sin, f.cos) - ang)).toBeLessThan(0.02);
  });
});

/* ---------------------------------------------------------------- ingest: sim sessions stay out of real boards */

const simAnalysis = (laps: { num: number; t: number | null; valid?: boolean }[]) => ({
  track: "Willamina Loop",
  title: "Willamina Loop · BMW M3 E30",
  started_at: 1797780000,
  duration_s: 2000,
  distance_m: 47000,
  vmax: 190,
  unit: "KM/H" as const,
  layout: { key: "sim", finish: null, splits: [] },
  laps: laps.map((l, i) => ({ num: l.num, start_t: i * 800, end_t: l.t == null ? null : i * 800 + l.t, time_s: l.t, vmax: 180, valid: l.valid ?? true })),
  sectors: laps.filter((l) => l.t != null && l.num >= 1).flatMap((l) => [
    { lap: l.num, sector: 1, start_t: 0, end_t: l.t! / 2, time_s: l.t! / 2, complete: true },
    { lap: l.num, sector: 2, start_t: l.t! / 2, end_t: l.t!, time_s: l.t! / 2, complete: true },
  ]),
  extra: [],
  trace: { hz: 10, t: [0, 1], lat: [45.1, 45.1001], lon: [-123.4, -123.4], spd: [0, 10], x: [0, 1], y: [0, 0], z: [0, 1], geo: true, ch: { thr: [0, 1] } },
  meta: {},
  mode: "circuit" as const,
  sim: {
    sim: "ac" as const,
    track: { key: "willamina_loop", layout: "", name: "Willamina Loop", lengthM: 23142, sectorCount: 2 },
    car: { key: "bmw_m3_e30", name: "BMW M3 E30" },
    geo: true,
    clips: [],
  },
});

describe("sim sessions", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
    (await import("./users")).seedUser(2);
  });

  async function realSession() {
    const { startUpload, completeUpload, setReceived, storeAnalysis } = await import("@/lib/ingest");
    const { rawPath } = await import("@/lib/storage");
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const name = "Log-20261203-192502 Willamina Loop - 12.46.036";
    const s = startUpload(1, { name, files: [{ name: `${name}.csv`, size: 3 }] }, "device:test");
    mkdirSync(path.dirname(rawPath(s.id, "csv")), { recursive: true });
    writeFileSync(rawPath(s.id, "csv"), "abc");
    setReceived(s.id, "csv", 3);
    completeUpload(s.id);
    storeAnalysis(s.id, {
      track: "Willamina Loop",
      started_at: 1796267797,
      duration_s: 1600,
      distance_m: 47000,
      vmax: 80,
      unit: "MPH",
      layout: { key: "k", finish: [45.1, -123.4], splits: [[45.12, -123.45]] },
      laps: [
        { num: 0, start_t: 0, end_t: 40, time_s: null, vmax: 10 },
        { num: 1, start_t: 40, end_t: 806, time_s: 766.034, vmax: 80 },
      ],
      sectors: [
        { lap: 1, sector: 1, start_t: 40, end_t: 400, time_s: 360, complete: true },
        { lap: 1, sector: 2, start_t: 400, end_t: 806, time_s: 406.034, complete: true },
      ],
      extra: [],
      trace: { hz: 1, t: [0, 1], lat: [45.1, 45.1001], lon: [-123.4, -123.4], spd: [0, 10] },
      meta: {},
    });
    return s.id;
  }

  async function simSession(uid: number, name: string, a: ReturnType<typeof simAnalysis> = simAnalysis([{ num: 0, t: null }, { num: 1, t: 700 }, { num: 2, t: 650, valid: false }, { num: 3, t: 690 }])) {
    const { startUpload, completeUpload, setReceived, storeAnalysis } = await import("@/lib/ingest");
    const { rawPath } = await import("@/lib/storage");
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const s = startUpload(uid, { name, files: [{ name: `${name}.lbsim`, size: 4 }] }, "device:test");
    mkdirSync(path.dirname(rawPath(s.id, "sim")), { recursive: true });
    writeFileSync(rawPath(s.id, "sim"), "gzip");
    setReceived(s.id, "sim", 4);
    expect(completeUpload(s.id).ok).toBe(true);
    // the worker sends this; the route parses it (zod fills the defaults)
    const r = storeAnalysis(s.id, (await import("@/lib/ingest")).Analysis.parse(a));
    return { id: s.id, r };
  }

  it("stores a sim session with valid-lap best, gzipped trace, shared sim track and car", async () => {
    const { one, all } = await import("@/lib/db");
    const { sessionTrace } = await import("@/lib/data");
    const { id, r } = await simSession(1, "Sim-20261220-093523-aaaa0001");
    expect(r.render).toBe("none");
    const s = one<{ kind: string; best_lap_s: number; track_id: number | null; layout_id: number | null; sim_track_id: number; laps_done: number }>("SELECT * FROM sessions WHERE id = ?", id)!;
    expect(s.kind).toBe("sim");
    expect(s.best_lap_s).toBe(690); // the 650 was invalid
    expect(s.track_id).toBeNull();
    expect(s.layout_id).toBeNull();
    expect(s.laps_done).toBe(3);
    expect(one<{ enc: string }>("SELECT enc FROM traces WHERE session_id = ?", id)!.enc).toBe("gzip");
    expect((sessionTrace(1, id) as unknown as { ch: { thr: number[] } }).ch.thr).toEqual([0, 1]);
    await simSession(2, "Sim-20261220-093523-aaaa0002");
    expect(all("SELECT * FROM sim_tracks").length).toBe(1);
    expect(all("SELECT * FROM sim_cars").length).toBe(1);
  });

  it("never touches real boards, PBs, theoretical bests or session lists", async () => {
    const data = await import("@/lib/data");
    const realId = await realSession();
    const { one } = await import("@/lib/db");
    const layout = one<{ layout_id: number; track_id: number }>("SELECT layout_id, track_id FROM sessions WHERE id = ?", realId)!;
    const before = {
      board: data.leaderboard(1, layout.layout_id),
      track: data.trackLeaderboard(1, layout.track_id),
      stats: data.sectorStats(1, layout.layout_id),
      trend: data.trackLapTrend(1, layout.track_id),
      tracks: data.listTracks(1),
      list: data.searchSessions(1, { limit: 50 }).total,
    };
    // A faster sim lap on the same road (and one with a forced track_id, which must still not count).
    await simSession(1, "Sim-20261220-093523-aaaa0003");
    const { run } = await import("@/lib/db");
    run("UPDATE sessions SET track_id = ?, layout_id = ? WHERE kind = 'sim'", layout.track_id, layout.layout_id);
    expect(data.leaderboard(1, layout.layout_id)).toEqual(before.board);
    expect(data.trackLeaderboard(1, layout.track_id)).toEqual(before.track);
    expect(data.sectorStats(1, layout.layout_id)).toEqual(before.stats);
    expect(data.trackLapTrend(1, layout.track_id)).toEqual(before.trend);
    expect(data.listTracks(1)[0].best_lap_s).toBe(before.tracks[0].best_lap_s);
    expect(data.searchSessions(1, { limit: 50 }).total).toBe(before.list);
    expect(data.searchSessions(1, { limit: 50, kind: "sim" }).total).toBe(1);
  });

  it("sim boards: valid laps only, per user, theoretical best from sectors", async () => {
    const { simLeaderboard, simSectorStats, userSimTracks } = await import("@/lib/sim");
    await simSession(1, "Sim-20261220-093523-aaaa0004");
    await simSession(2, "Sim-20261220-093523-aaaa0005", simAnalysis([{ num: 1, t: 600 }]));
    const t = userSimTracks(1)[0];
    expect(t.best_lap_s).toBe(690);
    expect(simLeaderboard(1, t.id).map((l) => l.time_s)).toEqual([690, 700]);
    expect(simLeaderboard(2, t.id).map((l) => l.time_s)).toEqual([600]);
    expect(simSectorStats(1, t.id).theoretical).toBe(690);
  });

  it("refuses a sim upload mixed with a TrackAddict csv, or with a real track", async () => {
    const { startUpload, UploadError } = await import("@/lib/ingest");
    expect(() => startUpload(1, { name: "Sim-x", files: [{ name: "Sim-x.lbsim", size: 4 }, { name: "Sim-x.csv", size: 3 }] }, "web")).toThrow(UploadError);
    expect(() => startUpload(1, { name: "Sim-y", files: [{ name: "Sim-y.lbsim", size: 4 }], trackId: 1 }, "web")).toThrow(UploadError);
  });

  it("a sim session can't be given a real track or car", async () => {
    const { patchSession } = await import("@/lib/session-edit");
    const { id } = await simSession(1, "Sim-20261220-093523-aaaa0006");
    expect(patchSession(1, id, { track_id: 1 }).status).toBe(400);
    expect(patchSession(1, id, { title: "Hot lap" }).status).toBe(200);
  });

  it("links a georef sim track exactly, and other users can't see the link", async () => {
    const { linkGeoref, getLink } = await import("@/lib/sim-link");
    const realId = await realSession();
    const { one } = await import("@/lib/db");
    const trackId = one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", realId)!.track_id;
    await simSession(1, "Sim-20261220-093523-aaaa0007");
    const st = one<{ id: number }>("SELECT id FROM sim_tracks")!.id;
    const l = linkGeoref(1, st, trackId);
    expect("error" in l).toBe(false);
    expect(getLink(1, st)?.method).toBe("georef");
    expect(getLink(2, st)).toBeUndefined();
    expect("error" in linkGeoref(2, st, trackId)).toBe(true); // not their track
  });

  it("fit-links a track without georef to a real track recorded elsewhere on the globe (<15 m)", async () => {
    const { linkFit, getLink, geoTrace } = await import("@/lib/sim-link");
    const { one, run } = await import("@/lib/db");
    const { sessionTrace } = await import("@/lib/data");
    // a Kunos-like circuit in world metres, ~3.2 km, driven twice
    const x: number[] = [], z: number[] = [], t: number[] = [];
    for (let i = 0; i < 4000; i++) {
      const a = (i / 2000) * 2 * Math.PI;
      const r = 420 + 140 * Math.sin(3 * a) + 60 * Math.cos(5 * a);
      x.push(r * Math.cos(a) + 0.25 * r * Math.sin(2 * a));
      z.push(-r * Math.sin(a));
      t.push(i * 0.1);
    }
    const a = simAnalysis([{ num: 0, t: null }, { num: 1, t: 200 }]);
    a.sim = { ...a.sim, geo: false, track: { key: "ks_fake", layout: "", name: "Fake Kunos", lengthM: 3200, sectorCount: 2 } };
    a.laps = [
      { num: 0, start_t: 0, end_t: 0.1, time_s: null, vmax: 1, valid: false },
      { num: 1, start_t: 0.1, end_t: 199.9, time_s: 199.8, vmax: 30, valid: true },
    ];
    a.trace = { hz: 10, t, lat: z.map((v) => -v / 111320), lon: x.map((v) => v / 111320), spd: t.map(() => 60), x, y: t.map(() => 0), z, geo: false, ch: { thr: [] as number[] } };
    const { id: sid } = await simSession(1, "Sim-20261220-093523-aaaa0008", a);
    // the "real" road: the same shape rotated 37°, scaled 1.02, near Willamina, with GPS noise
    const realId = await realSession();
    const ang = (37 * Math.PI) / 180;
    const k = Math.cos((45.1 * Math.PI) / 180);
    const lat: number[] = [], lon: number[] = [];
    for (let i = 0; i < 2000; i += 2) {
      const e = 1.02 * (Math.cos(ang) * x[i] - Math.sin(ang) * -z[i]) + (Math.random() - 0.5) * 6;
      const n = 1.02 * (Math.sin(ang) * x[i] + Math.cos(ang) * -z[i]) + (Math.random() - 0.5) * 6;
      lat.push(45.1 + n / 111320);
      lon.push(-123.4 + e / (111320 * k));
    }
    run("UPDATE traces SET data = ? WHERE session_id = ?", JSON.stringify({ hz: 1, t: lat.map((_, i) => 40 + i * 0.766), lat, lon, spd: lat.map(() => 50) }), realId);
    const trackId = one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", realId)!.track_id;
    const st = one<{ id: number }>("SELECT id FROM sim_tracks WHERE key = 'ks_fake'")!.id;
    const l = linkFit(1, st, trackId);
    expect("error" in l).toBe(false);
    const link = getLink(1, st)!;
    expect(link.method).toBe("fit");
    expect(link.residual_m!).toBeLessThan(15);
    // the sim trace now has real coordinates on the real road
    const g = geoTrace(sessionTrace(1, sid) as never, link)!;
    expect(Math.abs(g.lat[0] - 45.1)).toBeLessThan(0.02);
  });

  /** A Kunos-like circuit in world metres (~3.2 km), n points round. */
  function kunosShape(n: number) {
    const x: number[] = [], z: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const r = 420 + 140 * Math.sin(3 * a) + 60 * Math.cos(5 * a);
      x.push(r * Math.cos(a) + 0.25 * r * Math.sin(2 * a));
      z.push(-r * Math.sin(a));
    }
    return { x, z };
  }

  /** The same shape as a real drive: rotated 37°, scaled 1.02, near Willamina, with GPS noise. */
  async function realShapeTrack() {
    const { one, run } = await import("@/lib/db");
    const realId = await realSession();
    const { x, z } = kunosShape(1000);
    const ang = (37 * Math.PI) / 180;
    const k = Math.cos((45.1 * Math.PI) / 180);
    const lat: number[] = [], lon: number[] = [];
    for (let i = 0; i < x.length; i++) {
      const e = 1.02 * (Math.cos(ang) * x[i] - Math.sin(ang) * -z[i]) + (Math.random() - 0.5) * 6;
      const n = 1.02 * (Math.sin(ang) * x[i] + Math.cos(ang) * -z[i]) + (Math.random() - 0.5) * 6;
      lat.push(45.1 + n / 111320);
      lon.push(-123.4 + e / (111320 * k));
    }
    run("UPDATE traces SET data = ? WHERE session_id = ?", JSON.stringify({ hz: 1, t: lat.map((_, i) => 40 + i * 0.766), lat, lon, spd: lat.map(() => 50) }), realId);
    return one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", realId)!.track_id;
  }

  /** A non-georef sim session whose driven lap is `lap` (world x/z) and which may carry a centerline. */
  function fakeKunos(lap: { x: number[]; z: number[] }, centerline?: { x: number[]; z: number[] }) {
    const a = simAnalysis([{ num: 0, t: null }, { num: 1, t: 200 }]);
    const t = lap.x.map((_, i) => (i * 200) / lap.x.length);
    a.sim = { ...a.sim, geo: false, track: { key: "ks_fake", layout: "", name: "Fake Kunos", lengthM: 3200, sectorCount: 2 }, ...(centerline ? { centerline } : {}) } as typeof a.sim;
    a.laps = [
      { num: 0, start_t: 0, end_t: 0, time_s: null, vmax: 1, valid: false },
      { num: 1, start_t: 0, end_t: 200, time_s: 199.8, vmax: 30, valid: true },
    ];
    a.trace = { hz: 10, t, lat: lap.z.map((v) => -v / 111320), lon: lap.x.map((v) => v / 111320), spd: t.map(() => 60), x: lap.x, y: t.map(() => 0), z: lap.z, geo: false, ch: { thr: [] as number[] } };
    return a;
  }

  it("stores a centerline once on the shared sim track, never in the session's meta", async () => {
    const { one } = await import("@/lib/db");
    const { simCenterline } = await import("@/lib/sim");
    const shape = kunosShape(600);
    const { id } = await simSession(1, "Sim-20261220-093523-cccc0001", fakeKunos(shape, shape));
    const st = one<{ id: number }>("SELECT id FROM sim_tracks WHERE key = 'ks_fake'")!.id;
    expect(simCenterline(st)!.x.length).toBe(600);
    expect(one<{ meta: string }>("SELECT meta FROM sessions WHERE id = ?", id)!.meta).not.toContain("centerline");
    // another user's upload with a different line can't replace it
    const other = { x: shape.x.map((v) => v + 500), z: shape.z };
    await simSession(2, "Sim-20261220-093523-cccc0002", fakeKunos(shape, other));
    expect(simCenterline(st)!.x[0]).toBe(shape.x[0]);
  });

  it("rejects a malformed centerline in the analysis", async () => {
    const { Analysis } = await import("@/lib/ingest");
    const shape = kunosShape(100);
    const parse = (c: unknown) => Analysis.safeParse(fakeKunos(shape, c as never)).success;
    expect(parse(shape)).toBe(true);
    expect(parse({ x: shape.x, z: shape.z.slice(1) })).toBe(false); // lengths differ
    expect(parse({ x: shape.x.slice(0, 5), z: shape.z.slice(0, 5) })).toBe(false); // too few
    expect(parse({ x: Array(3000).fill(1), z: Array(3000).fill(1) })).toBe(false); // too many
    expect(parse({ x: [...shape.x.slice(1), 5e6], z: shape.z })).toBe(false); // out of range
    expect(parse({ x: [...shape.x.slice(1), Infinity], z: shape.z })).toBe(false);
    expect(parse({ x: [...shape.x.slice(1), NaN], z: shape.z })).toBe(false);
    expect(parse({ x: [...shape.x.slice(1), "1"], z: shape.z })).toBe(false);
  });

  it("the fit link prefers the sim track's centerline over a bad best lap", async () => {
    const { linkFit, getLink, simFitLine } = await import("@/lib/sim-link");
    const { one, run } = await import("@/lib/db");
    // the driver's only lap is a ragged mess (a wide loop off the real shape), the AI line is right
    const shape = kunosShape(1500);
    const ragged = { x: shape.x.map((v, i) => v * 1.6 + 80 * Math.sin(i / 7)), z: shape.z.map((v, i) => v * 0.6 + 80 * Math.cos(i / 11)) };
    await simSession(1, "Sim-20261220-093523-cccc0003", fakeKunos(ragged, shape));
    const trackId = await realShapeTrack();
    const st = one<{ id: number }>("SELECT id FROM sim_tracks WHERE key = 'ks_fake'")!.id;
    expect(simFitLine(1, st)!.source).toBe("centerline");
    expect("error" in linkFit(1, st, trackId)).toBe(false);
    const withLine = getLink(1, st)!.residual_m!;
    expect(withLine).toBeLessThan(15);
    // without the centerline the same link falls back to the lap, and fits much worse
    run("UPDATE sim_tracks SET centerline = NULL WHERE id = ?", st);
    expect(simFitLine(1, st)!.source).toBe("lap");
    linkFit(1, st, trackId);
    expect(getLink(1, st)!.residual_m!).toBeGreaterThan(withLine * 2);
    // a corrupt stored centerline is ignored, not trusted
    run("UPDATE sim_tracks SET centerline = ? WHERE id = ?", JSON.stringify({ x: [1, 2], z: [1] }), st);
    expect(simFitLine(1, st)!.source).toBe("lap");
    // and another user who never drove the track gets no line at all
    expect(simFitLine(2, st)).toBeNull();
  }, 30_000); // two full ICP fits

  it("the migration rebuilt shares with the simcompare kind and kept rows", async () => {
    const { run, one } = await import("@/lib/db");
    run("INSERT INTO shares (user_id, token_hash, kind, target, created_at) VALUES (1, 'h', 'simcompare', 'a:1|b:2', 1)");
    expect(one<{ kind: string }>("SELECT kind FROM shares")!.kind).toBe("simcompare");
  });

  /* ------------------------------------------------------------ home tile, validation, auto-throttle, fixes */

  it("home tile: null without sim sessions, newest sim sessions (per user) with them", async () => {
    const { homeSimTile } = await import("@/lib/sim");
    expect(homeSimTile(1)).toBeNull();
    await realSession();
    expect(homeSimTile(1)).toBeNull(); // real sessions don't make a sim tile
    await simSession(1, "Sim-20261220-093523-bbbb0001");
    await simSession(1, "Sim-20261221-093523-bbbb0002");
    const t = homeSimTile(1)!;
    expect(t.total).toBe(2);
    expect(t.recent.length).toBe(2);
    expect(t.recent.every((r) => r.track_name === "Willamina Loop")).toBe(true);
    expect(homeSimTile(2)).toBeNull();
    expect(homeSimTile(1, 1)!.recent.length).toBe(1);
  });

  it("refuses sim analyses over 6 h or with non-finite numbers; real sessions keep no cap", async () => {
    const { Analysis, SIM_MAX_DURATION_S } = await import("@/lib/ingest");
    expect(SIM_MAX_DURATION_S).toBe(21600);
    const ok = simAnalysis([{ num: 1, t: 700 }]);
    expect(Analysis.safeParse(ok).success).toBe(true);
    expect(Analysis.safeParse({ ...ok, duration_s: 21600 }).success).toBe(true);
    expect(Analysis.safeParse({ ...ok, duration_s: 21601 }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, duration_s: Infinity }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, duration_s: NaN }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, vmax: Infinity }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, laps: [{ ...ok.laps[0], time_s: 30000, end_t: 30000 }] }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, trace: { ...ok.trace, t: [0, NaN] } }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, trace: { ...ok.trace, spd: [0, "fast"] } }).success).toBe(false);
    expect(Analysis.safeParse({ ...ok, trace: { ...ok.trace, t: [0, 21700] } }).success).toBe(false);
    const { sim: _sim, ...real } = ok;
    expect(Analysis.safeParse({ ...real, duration_s: 30000 }).success).toBe(true);
  });

  it("auto-throttle: a sim render queued behind more than the threshold carries maxFps 30", async () => {
    const { enqueueSimRender, simAutoThrottle, simHealth } = await import("@/lib/sim");
    const { setSimSettings, simSetting } = await import("@/lib/sim-settings");
    const { run, one } = await import("@/lib/db");
    const { parseOpts } = await import("@/lib/jobs");
    expect(simSetting("autoThrottleQueue")).toBe(5);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await simSession(1, `Sim-20261220-0935${10 + i}-cccc000${i}`)).id);
    const opts = (id: string) => parseOpts(one<{ opts: string }>("SELECT opts FROM jobs WHERE session_id = ? AND kind = 'render'", id)?.opts);
    // five waiting: not over the threshold
    for (const id of ids.slice(0, 5)) expect(enqueueSimRender(id).maxFps).toBeNull();
    expect(simAutoThrottle().active).toBe(false);
    expect(enqueueSimRender(ids[5]).maxFps).toBeNull(); // 5 others waiting: not > 5
    expect(opts(ids[5]).maxFps).toBeUndefined();
    expect(enqueueSimRender(ids[6]).maxFps).toBe(30); // 6 others waiting
    expect(opts(ids[6]).maxFps).toBe(30);
    expect(simHealth().autoThrottle).toMatchObject({ threshold: 5, active: true });
    // off at 0
    setSimSettings({ autoThrottleQueue: 0 });
    run("DELETE FROM jobs WHERE session_id = ?", ids[6]);
    expect(enqueueSimRender(ids[6]).maxFps).toBeNull();
    expect(simHealth().autoThrottle.active).toBe(false);
  });

  it("the worker claim carries render.maxFps: the admin cap, lowered by the job's auto-throttle", async () => {
    process.env.WORKER_TOKEN = "worker-secret-for-tests-0123456789";
    const { enqueue } = await import("@/lib/jobs");
    const { run } = await import("@/lib/db");
    const claim = await import("@/app/api/worker/claim/route");
    const req = () =>
      new Request("http://x/api/worker/claim", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.WORKER_TOKEN}` }, body: JSON.stringify({ worker: "w", kinds: ["render"] }) });
    const { id } = await simSession(1, "Sim-20261220-093523-dddd0001");
    enqueue("render", id, "queued", { maxFps: 30 });
    expect((await (await claim.POST(req())).json()).render.maxFps).toBe(30);
    run("DELETE FROM jobs");
    enqueue("render", id);
    expect((await (await claim.POST(req())).json()).render.maxFps).toBe(60);
  });

  it("a simcompare share never falls back to a lap the owner didn't share", async () => {
    const { simCompareData } = await import("@/lib/sim-compare-data");
    const { linkGeoref } = await import("@/lib/sim-link");
    const { one } = await import("@/lib/db");
    const realId = await realSession();
    const trackId = one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", realId)!.track_id;
    const { id: sid } = await simSession(1, "Sim-20261220-093523-eeee0001");
    const st = one<{ id: number }>("SELECT id FROM sim_tracks")!.id;
    linkGeoref(1, st, trackId);
    const gone = "Log-gone:1";
    const shared = simCompareData(1, { sim: `${sid}:1`, real: gone, shared: true });
    expect(shared).toEqual({ error: "This comparison is no longer available.", simTrackId: st });
    expect(simCompareData(1, { sim: `${sid}:1`, real: null, shared: true })).toEqual({ error: "This comparison is no longer available." });
    // the owner's own page still falls back to the track's fastest lap
    const own = simCompareData(1, { sim: `${sid}:1`, real: gone });
    expect("error" in own && own.error === "This comparison is no longer available.").toBe(false);
  });

  it("re-analysis keeps stars set on the website", async () => {
    const { setLapStar, simSessionLaps } = await import("@/lib/sim");
    const { storeAnalysis, Analysis } = await import("@/lib/ingest");
    const { id } = await simSession(1, "Sim-20261220-093523-ffff0001");
    expect(setLapStar(1, id, 3, true)).toBe(true);
    const a = simAnalysis([{ num: 0, t: null }, { num: 1, t: 700 }, { num: 2, t: 650, valid: false }, { num: 3, t: 690 }]);
    a.laps[1] = { ...a.laps[1], starred: true } as (typeof a.laps)[number];
    storeAnalysis(id, Analysis.parse(a));
    const stars = simSessionLaps(1, id).filter((l) => l.starred).map((l) => l.num);
    expect(stars).toEqual([1, 3]);
  });

  it("GET /api/device/sim/stars: the device user's sim sessions' website stars, by client id", async () => {
    const { GET } = await import("@/app/api/device/sim/stars/route");
    const { setLapStar } = await import("@/lib/sim");
    const { createDevice } = await import("@/lib/tokens");
    const get = (q: string, token?: string) => GET(new Request(`http://x/api/device/sim/stars?sessions=${encodeURIComponent(q)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
    const a = "Sim-20261220-093523-ssss0001";
    const b = "Sim-20261220-093523-ssss0002";
    const other = "Sim-20261220-093523-ssss0003";
    const { id: ida } = await simSession(1, a);
    await simSession(1, b);
    const { id: ido } = await simSession(2, other);
    const realId = await realSession();
    expect(setLapStar(1, ida, 3, true)).toBe(true);
    expect(setLapStar(1, ida, 1, true)).toBe(true);
    expect(setLapStar(2, ido, 1, true)).toBe(true);

    expect((await get(a)).status).toBe(401);
    expect((await get(a, "nope")).status).toBe(401);

    const { token } = createDevice(1, "Sim PC");
    const res = await get(`${a},${b},${other},Log-20261203-192502,Sim-nope`, token);
    expect(res.status).toBe(200);
    // another user's session, a real session and an unknown name are left out
    expect(await res.json()).toEqual({ [a]: [1, 3], [b]: [] });
    expect(realId).toBeTruthy();
    expect(await (await get("", token)).json()).toEqual({});

    // at most 50 names are looked at
    const many = [...Array.from({ length: 50 }, (_, i) => `Sim-x-${i}`), a].join(",");
    expect(await (await get(many, token)).json()).toEqual({});

    const { token: t2 } = createDevice(2, "Other PC");
    expect(await (await get(`${a},${other}`, t2)).json()).toEqual({ [other]: [1] });
  });

  it("a session never changes kind through an upload", async () => {
    const { startUpload, UploadError } = await import("@/lib/ingest");
    const { one } = await import("@/lib/db");
    const realId = await realSession();
    const name = "Log-20261203-192502 Willamina Loop - 12.46.036";
    expect(() => startUpload(1, { name, files: [{ name: `${name}.lbsim`, size: 4 }] }, "web")).toThrow(UploadError);
    expect(one<{ kind: string }>("SELECT kind FROM sessions WHERE id = ?", realId)!.kind).toBe("real");
    const { id: sid } = await simSession(1, "Sim-20261220-093523-gggg0001");
    expect(() => startUpload(1, { name: "Sim-20261220-093523-gggg0001", files: [{ name: "Sim-20261220-093523-gggg0001.csv", size: 4 }] }, "web")).toThrow(UploadError);
    expect(one<{ kind: string }>("SELECT kind FROM sessions WHERE id = ?", sid)!.kind).toBe("sim");
    // the companion re-sending its own sim session still works
    expect(startUpload(1, { name: "Sim-20261220-093523-gggg0001", files: [{ name: "Sim-20261220-093523-gggg0001.lbsim", size: 4 }] }, "web").id).toBe(sid);
  });

  it("export-my-data includes the sim columns and track links", async () => {
    const { exportMetadata } = await import("@/lib/account");
    const { linkGeoref } = await import("@/lib/sim-link");
    const { one } = await import("@/lib/db");
    const realId = await realSession();
    const trackId = one<{ track_id: number }>("SELECT track_id FROM sessions WHERE id = ?", realId)!.track_id;
    const { id: sid } = await simSession(1, "Sim-20261220-093523-hhhh0001");
    const st = one<{ id: number }>("SELECT id FROM sim_tracks")!.id;
    linkGeoref(1, st, trackId);
    const m = exportMetadata(1);
    const row = (m.sessions.sessions as Record<string, unknown>[]).find((s) => s.id === sid)!;
    expect(row).toMatchObject({ kind: "sim", sim: "ac", sim_track_id: st, video_offset_s: 0 });
    expect(row.sim_car_id).toBeTypeOf("number");
    expect(m.tracks.track_links).toEqual([expect.objectContaining({ sim_track_id: st, track_id: trackId, method: "georef", sim_track_key: "willamina_loop" })]);
    expect(exportMetadata(2).tracks.track_links).toEqual([]);
  });

  it("the offset nudge says whether it could re-render", async () => {
    const { setVideoOffset } = await import("@/lib/sim");
    const { run, one } = await import("@/lib/db");
    const { id } = await simSession(1, "Sim-20261220-093523-iiii0001");
    expect(setVideoOffset(1, id, 0.2)).toEqual({ ok: true, rerender: false }); // no raw video
    run("INSERT INTO files (session_id, kind, name, size, received, created_at, updated_at) VALUES (?, 'video', 'v.mp4', 10, 10, 1, 1)", id);
    expect(setVideoOffset(1, id, 0.3)).toEqual({ ok: true, rerender: true });
    expect(one("SELECT 1 AS x FROM jobs WHERE session_id = ? AND kind = 'render'", id)).toBeTruthy();
    run("UPDATE files SET deleted_at = 5 WHERE session_id = ? AND kind = 'video'", id);
    expect(setVideoOffset(1, id, 0.4)).toEqual({ ok: true, rerender: false });
    expect(setVideoOffset(2, id, 0.4).ok).toBe(false);
  });
});
