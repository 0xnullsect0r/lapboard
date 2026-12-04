import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const WORKER = "w".repeat(40);
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

function analysis(extra: Record<string, unknown> = {}) {
  return {
    track: "Strip",
    started_at: 1796267797,
    duration_s: 60,
    distance_m: 800,
    vmax: 120,
    unit: "MPH" as const,
    layout: { key: "-", finish: null, splits: [] },
    laps: [{ num: 1, start_t: 5, end_t: 50, time_s: 45, vmax: 80 }],
    sectors: [{ lap: 1, sector: 1, start_t: 5, end_t: 50, time_s: 45, complete: true }],
    extra: [],
    trace: { hz: 1, t: [0], lat: [10], lon: [10], spd: [0] },
    meta: { source: "Lapboard test" },
    ...extra,
  };
}

const run = (n: number, t60: number, quarter?: number, s060?: number) => ({
  run: n,
  t0S: 10 * n,
  splits: { "60ft": { timeS: t60, speedMps: 13 }, ...(quarter ? { quarter: { timeS: quarter, speedMps: 50 } } : {}) },
  speedSplits: s060 ? { "0-60mph": s060 } : {},
  vmaxMps: 52,
  distanceM: quarter ? 420 : 60,
});

async function upload(name: string, mode?: string) {
  const { startUpload, completeUpload, setReceived, StartBody } = await import("@/lib/ingest");
  const { rawPath } = await import("@/lib/storage");
  const body = StartBody.parse({ name, files: [{ name: `${name}.csv`, size: 3 }], ...(mode ? { mode } : {}) });
  const s = startUpload(1, body, "device:1");
  mkdirSync(path.dirname(rawPath(s.session, "csv")), { recursive: true });
  writeFileSync(rawPath(s.session, "csv"), "abc");
  setReceived(s.session, "csv", 3);
  completeUpload(s.session);
  return s.session;
}

describe("recording modes", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    process.env.WORKER_TOKEN = WORKER;
    (await import("@/lib/db")).resetDb();
    (await import("./users")).seedUser(1);
  });

  it("migration 3 adds sessions.mode (default circuit) to an existing database", async () => {
    const { MIGRATIONS, db, one, resetDb } = await import("@/lib/db");
    // a database as release 2 left it, with one session
    resetDb();
    process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-"));
    const old = new DatabaseSync(path.join(process.env.DATA_DIR!, "lapboard.db"));
    old.exec(MIGRATIONS[0] as string);
    old.exec(MIGRATIONS[1] as string);
    old.exec("PRAGMA user_version = 2");
    old.exec("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('Log-1', 'Old', 1, 1)");
    old.close();
    resetDb();
    expect((db().prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
    expect(one<{ mode: string; mode_set: number }>("SELECT mode, mode_set FROM sessions WHERE id = 'Log-1'")).toEqual({ mode: "circuit", mode_set: 0 });
    const cols = db().prepare("PRAGMA table_info(sessions)").all() as { name: string; dflt_value: string; notnull: number }[];
    expect(cols.find((c) => c.name === "mode")).toMatchObject({ dflt_value: "'circuit'", notnull: 1 });
  });

  it("a device upload's mode is stored and wins over the CSV header's", async () => {
    const { storeAnalysis, StartBody } = await import("@/lib/ingest");
    const { one } = await import("@/lib/db");
    expect(StartBody.safeParse({ name: "x", files: [{ name: "x.csv", size: 1 }], mode: "rally" }).success).toBe(false);
    const sid = await upload("Log-20261203-120000 Strip", "drag");
    expect(one("SELECT mode, mode_set FROM sessions WHERE id = ?", sid)).toEqual({ mode: "drag", mode_set: 1 });
    // the worker read a different header line: the upload's mode stands, and drag sessions have no laps
    storeAnalysis(sid, analysis({ mode: "circuit" }));
    expect(one("SELECT mode, laps_done, best_lap_s FROM sessions WHERE id = ?", sid)).toEqual({ mode: "drag", laps_done: 0, best_lap_s: null });
    expect(one("SELECT COUNT(*) AS n FROM laps WHERE session_id = ?", sid)).toEqual({ n: 0 });

    // the claim tells the worker about it
    const claim = await import("@/app/api/worker/claim/route");
    const c = await (await claim.POST(json({ worker: "w", kinds: ["analyze"] }, { authorization: `Bearer ${WORKER}` }))).json();
    expect(c.session).toMatchObject({ id: sid, mode: "drag", mode_set: 1 });
  });

  it("without an upload mode, the analysis's mode (from the header) is stored; older workers mean circuit", async () => {
    const { storeAnalysis } = await import("@/lib/ingest");
    const { one } = await import("@/lib/db");
    const web = await upload("Log-20261203-140000 Strip");
    storeAnalysis(web, analysis({ mode: "segment" }));
    expect(one("SELECT mode, mode_set, laps_done FROM sessions WHERE id = ?", web)).toEqual({ mode: "segment", mode_set: 0, laps_done: 1 });
    storeAnalysis(web, analysis({ mode: "raw" }));
    expect(one("SELECT mode, laps_done FROM sessions WHERE id = ?", web)).toEqual({ mode: "raw", laps_done: 0 });
    storeAnalysis(web, analysis());
    expect(one("SELECT mode, laps_done FROM sessions WHERE id = ?", web)).toEqual({ mode: "circuit", laps_done: 1 });
  });

  it("stores drag runs and the trail summary in meta, through the worker route", async () => {
    const { claim } = await import("@/lib/jobs");
    const { one } = await import("@/lib/db");
    const route = await import("@/app/api/worker/jobs/[id]/analysis/route");
    const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
    const auth = { authorization: `Bearer ${WORKER}` };

    const d = await upload("Log-20261203-150000 Strip");
    let job = claim("w", ["analyze"])!;
    const bad = await route.POST(json(analysis({ mode: "drag", drag: { runs: [{ run: 1 }] } }), auth), ctx(job.id));
    expect(bad.status).toBe(400);
    const ok = await route.POST(json(analysis({ mode: "drag", drag: { runs: [run(1, 2.1, 12.9, 4.4), run(2, 1.95)] } }), auth), ctx(job.id));
    expect(ok.status).toBe(200);
    const row = one<{ mode: string; meta: string }>("SELECT mode, meta FROM sessions WHERE id = ?", d)!;
    expect(row.mode).toBe("drag");
    const meta = JSON.parse(row.meta);
    expect(meta.source).toBe("Lapboard test");
    expect(meta.drag.runs).toHaveLength(2);
    expect(meta.drag.runs[0].splits.quarter).toEqual({ timeS: 12.9, speedMps: 50 });

    const t = await upload("Log-20261203-160000 Hill");
    job = claim("w", ["analyze"])!;
    const trail = { maxPitchDeg: 21.5, minPitchDeg: -18, maxRollDeg: 9, minRollDeg: -12.5, climbM: 240, descentM: 180 };
    await route.POST(json(analysis({ track: "Hill", mode: "trail", trail }), auth), ctx(job.id));
    const tr = one<{ mode: string; meta: string; laps_done: number }>("SELECT mode, meta, laps_done FROM sessions WHERE id = ?", t)!;
    expect(tr.mode).toBe("trail");
    expect(tr.laps_done).toBe(0);
    expect(JSON.parse(tr.meta).trail).toEqual(trail);
  });

  it("leaderboards use timed sessions only; the drag board takes the best of each across runs", async () => {
    const { storeAnalysis } = await import("@/lib/ingest");
    const { dragBests, listTracks, trackLeaderboard, trackLapTrend } = await import("@/lib/data");
    const lap = await upload("Log-20261203-170000 Strip");
    storeAnalysis(lap, analysis({ mode: "circuit" }));
    const d1 = await upload("Log-20261203-180000 Strip");
    // a drag session whose analysis still carried laps (e.g. the CSV had TrackAddict's points)
    storeAnalysis(d1, analysis({ mode: "drag", laps: [{ num: 1, start_t: 5, end_t: 20, time_s: 15, vmax: 80 }], drag: { runs: [run(1, 2.1, 12.9, 4.4), run(2, 1.95)] } }));
    // laps from before modes existed on a session now marked drag: still kept off the leaderboards
    (await import("@/lib/db")).run("INSERT INTO laps (session_id, num, time_s, start_t, end_t, vmax) VALUES (?, 1, 15, 5, 20, 80)", d1);
    (await import("@/lib/db")).run("UPDATE sessions SET best_lap_s = 15 WHERE id = ?", d1);
    const d2 = await upload("Log-20261203-190000 Strip", "drag");
    storeAnalysis(d2, analysis({ drag: { runs: [run(1, 2.0, 12.5, 4.6)] } }));

    const tid = listTracks(1)[0].id;
    expect(trackLeaderboard(1, tid).map((l) => l.session_id)).toEqual([lap]);
    expect(trackLapTrend(1, tid).map((l) => l.session_id)).toEqual([lap]);
    expect(listTracks(1)[0].best_lap_s).toBe(45);

    const b = dragBests(1);
    expect(b.sessions).toBe(2);
    expect(b.runs).toBe(3);
    expect(b.best["60ft"]).toMatchObject({ session_id: d1, run: 2, timeS: 1.95 });
    expect(b.best.quarter).toMatchObject({ session_id: d2, timeS: 12.5, speedMps: 50 });
    expect(b.best["0-60mph"]).toMatchObject({ session_id: d1, timeS: 4.4 });
    expect(b.best.eighth).toBeUndefined();
  });
});
