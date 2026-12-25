import "server-only";
import { z } from "zod";
import { all, getSettings, now, one, run, tx } from "@/lib/db";
import type { AnalysisT } from "@/lib/ingest";
import { enqueue, type JobOpts } from "@/lib/jobs";
import { colorSession, type SectorColor, type SectorRow } from "@/lib/sectors";
import { GEOREF, georefFor, georefKey } from "@/lib/sim-georef";
import { simSetting } from "@/lib/sim-settings";
import { decodeTrace, writeTrace } from "@/lib/trace-store";

/**
 * Sim racing (docs/spec/sim.md). A sim session is an ordinary session row with kind = 'sim',
 * sim_track_id and sim_car_id, and no track_id/layout_id: real boards, PBs and theoretical bests
 * only ever see real sessions. Every query here takes the user's id first and reads only that
 * user's sessions; sim_tracks and sim_cars are shared game content (names, lengths, georef).
 */

/** The sim's own track line (AC's ai/fast_lane.ai, docs/spec/sim.md "Centerline"): world x/z metres. */
const Coord = z.number().min(-1e6).max(1e6);
export const Centerline = z
  .object({ x: z.array(Coord).min(10).max(2500), z: z.array(Coord).min(10).max(2500) })
  .refine((c) => c.x.length === c.z.length, "centerline x and z differ in length");
export type CenterlineT = z.infer<typeof Centerline>;

const Clip = z.object({ lap: z.number().int(), videoStart: z.number().min(0), startT: z.number(), dur: z.number().positive().max(3 * 3600) });
export const SimBlock = z.object({
  sim: z.enum(["ac", "beamng"]),
  simVersion: z.string().max(40).default(""),
  appVersion: z.string().max(40).default(""),
  companionVersion: z.string().max(40).default(""),
  uuid: z.string().max(80).default(""),
  track: z.object({
    key: z.string().min(1).max(120),
    layout: z.string().max(120).default(""),
    name: z.string().max(120).default(""),
    lengthM: z.number().positive().max(1e6).nullable().default(null),
    sectorCount: z.number().int().min(1).max(64).nullable().default(null),
  }),
  car: z.object({ key: z.string().min(1).max(120), name: z.string().max(120).default("") }),
  geo: z.boolean(),
  bestLap: z.number().int().nullable().default(null),
  clips: z.array(Clip).max(50).default([]),
  video: z.object({ fps: z.number().min(0).max(240).default(0), w: z.number().int().min(0).max(8192).default(0), h: z.number().int().min(0).max(8192).default(0), backend: z.string().max(40).default("") }).partial().default({}),
  channels: z.array(z.string().max(40)).max(200).default([]),
  /** Not kept in the session's meta: it goes to sim_tracks.centerline (shared, set once). */
  centerline: Centerline.optional(),
});
export type SimBlockT = z.infer<typeof SimBlock>;

export interface SimTrack {
  id: number;
  sim: string;
  key: string;
  layout: string;
  name: string;
  length_m: number | null;
  sectors: number | null;
  georef: string | null;
}

/** The shared sim_tracks row for (sim, key, layout); made on first sight. Georef only from the registry. */
export function simTrackIdFor(sim: string, t: SimBlockT["track"]): number {
  const g = georefFor(sim, t.key, t.layout);
  const have = one<{ id: number }>("SELECT id FROM sim_tracks WHERE sim = ? AND key = ? AND layout = ?", sim, t.key, t.layout);
  if (have) {
    run(
      "UPDATE sim_tracks SET name = CASE WHEN name = '' THEN ? ELSE name END, length_m = COALESCE(?, length_m), sectors = COALESCE(?, sectors), georef = ? WHERE id = ?",
      t.name || t.key,
      t.lengthM,
      t.sectorCount,
      g ? JSON.stringify(g) : null,
      have.id,
    );
    return have.id;
  }
  return Number(
    run(
      "INSERT INTO sim_tracks (sim, key, layout, name, length_m, sectors, georef, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      sim,
      t.key,
      t.layout,
      t.name || t.key,
      t.lengthM,
      t.sectorCount,
      g ? JSON.stringify(g) : null,
      now(),
    ).lastInsertRowid,
  );
}

export function simCarIdFor(sim: string, c: SimBlockT["car"]): number {
  const have = one<{ id: number }>("SELECT id FROM sim_cars WHERE sim = ? AND key = ?", sim, c.key);
  if (have) {
    if (c.name) run("UPDATE sim_cars SET name = ? WHERE id = ? AND name != ?", c.name, have.id, c.name);
    return have.id;
  }
  return Number(run("INSERT INTO sim_cars (sim, key, name, created_at) VALUES (?, ?, ?, ?)", sim, c.key, c.name || c.key, now()).lastInsertRowid);
}

/** Stores a sim analysis (from the worker) and queues the clip render when there's video. */
export function storeSimAnalysis(uid: number, id: string, a: AnalysisT, opts: JobOpts = {}): { render: "queued" | "held" | "none" } {
  const { centerline, ...sim } = a.sim!;
  const s = getSettings(uid);
  return tx(() => {
    const trackId = simTrackIdFor(sim.sim, sim.track);
    // Shared game content: the first good line wins, a later upload can't replace it.
    if (centerline) run("UPDATE sim_tracks SET centerline = ? WHERE id = ? AND (centerline IS NULL OR centerline = '')", JSON.stringify(centerline), trackId);
    const carId = simCarIdFor(sim.sim, sim.car);
    const timed = a.laps.filter((l) => l.num >= 1 && l.time_s != null);
    const valid = timed.filter((l) => l.valid !== false);
    const best = valid.length ? Math.min(...valid.map((l) => l.time_s!)) : null;
    const meta: Record<string, unknown> = { ...a.meta, sim: { ...sim } };
    run(
      `UPDATE sessions SET kind = 'sim', sim = ?, sim_track_id = ?, sim_car_id = ?, track_id = NULL, layout_id = NULL, started_at = ?, duration_s = ?,
         distance_m = ?, vmax = ?, unit = ?, best_lap_s = ?, laps_done = ?, extra = '[]', meta = ?, mode = 'circuit', title = ?, status = 'ready',
         status_note = '', updated_at = ? WHERE id = ? AND user_id = ?`,
      sim.sim,
      trackId,
      carId,
      a.started_at,
      a.duration_s,
      a.distance_m,
      a.vmax,
      a.unit,
      best,
      timed.length,
      JSON.stringify(meta),
      (a.title ?? `${sim.track.name} · ${sim.car.name}`).slice(0, 200),
      now(),
      id,
      uid,
    );
    // Stars set on the website survive a re-analysis: a lap is starred if the .lbsim or the site says so.
    const starredBefore = new Set(all<{ num: number }>("SELECT num FROM laps WHERE session_id = ? AND starred = 1", id).map((r) => r.num));
    run("DELETE FROM laps WHERE session_id = ?", id);
    run("DELETE FROM sectors WHERE session_id = ?", id);
    for (const l of a.laps) {
      run(
        "INSERT INTO laps (session_id, num, time_s, start_t, end_t, vmax, valid, starred) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        l.num,
        l.time_s,
        l.start_t,
        l.end_t,
        l.vmax,
        l.valid === false ? 0 : 1,
        l.starred || starredBefore.has(l.num) ? 1 : 0,
      );
    }
    for (const x of a.sectors) {
      run(
        "INSERT OR REPLACE INTO sectors (session_id, lap, sector, time_s, start_t, end_t, complete) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        x.lap,
        x.sector,
        x.time_s,
        x.start_t,
        x.end_t,
        x.complete ? 1 : 0,
      );
    }
    writeTrace(id, a.trace, true);
    autoLink(uid, trackId);

    const hasVideo = !!one("SELECT 1 FROM files WHERE session_id = ? AND kind = 'video' AND received = size AND size > 0 AND deleted_at IS NULL", id);
    if (!hasVideo || !sim.clips.length || !simSetting("videoEnabled")) {
      run("UPDATE sessions SET video_status = CASE WHEN video_status = 'ready' THEN 'ready' ELSE 'none' END WHERE id = ?", id);
      return { render: "none" as const };
    }
    if (opts.render === false) return { render: "none" as const };
    if (!s.autoRender && opts.render !== true) {
      run("UPDATE sessions SET video_status = 'waiting' WHERE id = ?", id);
      return { render: "none" as const };
    }
    run("UPDATE sessions SET video_status = 'queued' WHERE id = ?", id);
    enqueueSimRender(id);
    return { render: "queued" as const };
  });
}

/* ---------------------------------------------------------------- render queue */

/** Sim clip renders waiting for a worker (other than `except`'s). */
export const pendingSimRenders = (except = "") =>
  one<{ n: number }>("SELECT COUNT(*) AS n FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE s.kind = 'sim' AND j.kind = 'render' AND j.status = 'queued' AND j.session_id != ?", except)?.n ?? 0;

/** The auto-throttle (docs/spec/sim.md, "Video storage and cost"): on when the sim render queue is over the admin threshold. */
export function simAutoThrottle(except = ""): { threshold: number; pending: number; active: boolean } {
  const threshold = Number(simSetting("autoThrottleQueue")) || 0;
  const pending = pendingSimRenders(except);
  return { threshold, pending, active: threshold > 0 && pending > threshold };
}

/** Queues a sim clip render; while the queue is backed up the job carries maxFps 30 (render.maxFps for the worker). */
export function enqueueSimRender(id: string): { jobId: number; maxFps: number | null } {
  const throttled = simAutoThrottle(id).active;
  const jobId = enqueue("render", id, "queued", throttled ? { maxFps: 30 } : undefined);
  return { jobId, maxFps: throttled ? 30 : null };
}

/* ---------------------------------------------------------------- linking (filled in by lib/sim-link.ts) */

type AutoLinker = (uid: number, simTrackId: number) => void;
let autoLinker: AutoLinker | null = null;
/** lib/sim-link.ts registers the georef auto-link (kept apart so this file stays storage only). */
export function setAutoLinker(f: AutoLinker) {
  autoLinker = f;
}
function autoLink(uid: number, simTrackId: number) {
  try {
    autoLinker?.(uid, simTrackId);
  } catch (e) {
    console.error("sim auto-link failed", e);
  }
}

/* ---------------------------------------------------------------- reads */

export interface SimSessionRow {
  id: string;
  title: string;
  sim: string | null;
  sim_track_id: number | null;
  sim_car_id: number | null;
  track_name: string | null;
  car_name: string | null;
  started_at: number | null;
  created_at: number;
  duration_s: number | null;
  distance_m: number | null;
  best_lap_s: number | null;
  laps_done: number;
  status: string;
  video_status: string;
  unit: string;
  vmax: number | null;
}

const SIM_SELECT = `SELECT s.id, s.title, s.sim, s.sim_track_id, s.sim_car_id, st.name AS track_name, sc.name AS car_name, s.started_at, s.created_at,
  s.duration_s, s.distance_m, s.best_lap_s, s.laps_done, s.status, s.video_status, s.unit, s.vmax
  FROM sessions s LEFT JOIN sim_tracks st ON st.id = s.sim_track_id LEFT JOIN sim_cars sc ON sc.id = s.sim_car_id`;

export function listSimSessions(uid: number, o: { simTrackId?: number; limit?: number } = {}): SimSessionRow[] {
  const lim = o.limit ?? 50;
  return o.simTrackId
    ? all<SimSessionRow>(`${SIM_SELECT} WHERE s.user_id = ? AND s.kind = 'sim' AND s.sim_track_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, uid, o.simTrackId, lim)
    : all<SimSessionRow>(`${SIM_SELECT} WHERE s.user_id = ? AND s.kind = 'sim' ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, uid, lim);
}

/** The home tile (docs/spec/website.md, "Board"): the newest few sim sessions, or null when the user has none. */
export function homeSimTile(uid: number, limit = 3): { total: number; recent: SimSessionRow[] } | null {
  const total = one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND kind = 'sim'", uid)?.n ?? 0;
  if (!total) return null;
  return { total, recent: listSimSessions(uid, { limit }) };
}

export const getSimSession = (uid: number, id: string) => one<SimSessionRow>(`${SIM_SELECT} WHERE s.id = ? AND s.user_id = ? AND s.kind = 'sim'`, id, uid);

export interface SimTrackSummary extends SimTrack {
  sessions: number;
  laps: number;
  best_lap_s: number | null;
  last_at: number | null;
  linked_track_id: number | null;
  linked_track: string | null;
}

/** The sim tracks the user has driven, newest first, with their best valid lap and link. */
export function userSimTracks(uid: number): SimTrackSummary[] {
  return all<SimTrackSummary>(
    `SELECT st.*, COUNT(DISTINCT s.id) AS sessions, COALESCE(SUM(s.laps_done), 0) AS laps, MIN(s.best_lap_s) AS best_lap_s,
       MAX(COALESCE(s.started_at, s.created_at)) AS last_at, tl.track_id AS linked_track_id, t.name AS linked_track
     FROM sim_tracks st JOIN sessions s ON s.sim_track_id = st.id AND s.user_id = ? AND s.kind = 'sim'
     LEFT JOIN track_links tl ON tl.sim_track_id = st.id AND tl.user_id = ?
     LEFT JOIN tracks t ON t.id = tl.track_id AND t.user_id = ?
     GROUP BY st.id ORDER BY last_at DESC`,
    uid,
    uid,
    uid,
  );
}

/** A sim track the user has driven (or a registered course, which anyone may open). */
export function userSimTrack(uid: number, simTrackId: number): SimTrack | null {
  const t = one<SimTrack>("SELECT * FROM sim_tracks WHERE id = ?", simTrackId);
  if (!t) return null;
  const driven = one("SELECT 1 AS x FROM sessions WHERE user_id = ? AND sim_track_id = ? AND kind = 'sim'", uid, simTrackId);
  return driven || GEOREF[georefKey(t.sim, t.key, t.layout)] ? t : null;
}

export interface SimLeaderLap {
  session_id: string;
  num: number;
  time_s: number;
  started_at: number | null;
  car: string | null;
  car_id: number | null;
  valid: number;
}

/** Fastest valid laps on a sim track (optionally one car). */
export function simLeaderboard(uid: number, simTrackId: number, o: { carId?: number; limit?: number } = {}): SimLeaderLap[] {
  const car = o.carId ? "AND s.sim_car_id = ?" : "";
  const p: number[] = [simTrackId, uid, ...(o.carId ? [o.carId] : []), o.limit ?? 15];
  return all<SimLeaderLap>(
    `SELECT l.session_id, l.num, l.time_s, s.started_at, sc.name AS car, s.sim_car_id AS car_id, l.valid FROM laps l
     JOIN sessions s ON s.id = l.session_id LEFT JOIN sim_cars sc ON sc.id = s.sim_car_id
     WHERE s.sim_track_id = ? AND s.user_id = ? AND s.kind = 'sim' AND l.num >= 1 AND l.time_s IS NOT NULL AND l.valid = 1 ${car}
     ORDER BY l.time_s LIMIT ?`,
    ...p,
  );
}

/** Sector rows of every valid lap on a sim track (and car), for colours and theoretical best. */
export function simSectorRows(uid: number, simTrackId: number, carId?: number | null): SectorRow[] {
  const car = carId ? "AND s.sim_car_id = ?" : "";
  return all<SectorRow>(
    `SELECT x.session_id, s.started_at, x.lap, x.sector, x.time_s, x.complete FROM sectors x
     JOIN sessions s ON s.id = x.session_id JOIN laps l ON l.session_id = x.session_id AND l.num = x.lap
     WHERE s.sim_track_id = ? AND s.user_id = ? AND s.kind = 'sim' AND l.valid = 1 ${car}`,
    simTrackId,
    uid,
    ...(carId ? [carId] : []),
  );
}

export interface SimSectorStat {
  sector: number;
  best: number;
  median: number;
  count: number;
  best_session: string;
}

export function simSectorStats(uid: number, simTrackId: number, carId?: number | null): { stats: SimSectorStat[]; theoretical: number | null; sectors: number } {
  const rows = simSectorRows(uid, simTrackId, carId).filter((r) => r.complete && r.lap >= 1);
  const t = one<{ sectors: number | null }>("SELECT sectors FROM sim_tracks WHERE id = ?", simTrackId);
  const by = new Map<number, { t: number; s: string }[]>();
  for (const r of rows) by.set(r.sector, [...(by.get(r.sector) ?? []), { t: r.time_s, s: r.session_id }]);
  const n = t?.sectors ?? (by.size ? Math.max(...by.keys()) : 0);
  const stats: SimSectorStat[] = [];
  for (const [sector, xs] of [...by.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = [...xs].sort((a, b) => a.t - b.t);
    const m = sorted.length >> 1;
    stats.push({ sector, best: sorted[0].t, median: sorted.length % 2 ? sorted[m].t : (sorted[m - 1].t + sorted[m].t) / 2, count: sorted.length, best_session: sorted[0].s });
  }
  const theoretical = n > 0 && stats.length === n ? stats.reduce((a, b) => a + b.best, 0) : null;
  return { stats, theoretical, sectors: n };
}

/** Best valid lap of each session on a sim track, oldest first (progress chart). */
export const simLapTrend = (uid: number, simTrackId: number) =>
  all<{ session_id: string; started_at: number; best: number; laps: number }>(
    `SELECT s.id AS session_id, COALESCE(s.started_at, s.created_at) AS started_at, MIN(l.time_s) AS best, COUNT(l.num) AS laps FROM sessions s
     JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.time_s IS NOT NULL AND l.valid = 1
     WHERE s.sim_track_id = ? AND s.user_id = ? AND s.kind = 'sim' GROUP BY s.id ORDER BY started_at`,
    simTrackId,
    uid,
  );

/** Cars driven on a sim track: laps and best valid lap each. */
export const simTrackCars = (uid: number, simTrackId: number) =>
  all<{ id: number; name: string; sessions: number; best: number | null }>(
    `SELECT sc.id, sc.name, COUNT(DISTINCT s.id) AS sessions, MIN(s.best_lap_s) AS best FROM sessions s JOIN sim_cars sc ON sc.id = s.sim_car_id
     WHERE s.sim_track_id = ? AND s.user_id = ? AND s.kind = 'sim' GROUP BY sc.id ORDER BY best IS NULL, best`,
    simTrackId,
    uid,
  );

export interface SimLap {
  num: number;
  time_s: number | null;
  start_t: number;
  end_t: number | null;
  vmax: number | null;
  valid: number;
  starred: number;
}

export const simSessionLaps = (uid: number, id: string) =>
  all<SimLap>(
    "SELECT l.num, l.time_s, l.start_t, l.end_t, l.vmax, l.valid, l.starred FROM laps l JOIN sessions s ON s.id = l.session_id WHERE l.session_id = ? AND s.user_id = ? ORDER BY l.num",
    id,
    uid,
  );

/** This session's sectors coloured against every valid lap on the same sim track and car. */
export function simSessionSectors(uid: number, id: string, simTrackId: number | null, carId: number | null) {
  const own = all<{ lap: number; sector: number; time_s: number; start_t: number; end_t: number; complete: number }>(
    "SELECT x.lap, x.sector, x.time_s, x.start_t, x.end_t, x.complete FROM sectors x JOIN sessions s ON s.id = x.session_id WHERE x.session_id = ? AND s.user_id = ? ORDER BY x.lap, x.sector",
    id,
    uid,
  );
  const colors: Map<string, SectorColor> = simTrackId ? colorSession(id, simSectorRows(uid, simTrackId, carId), getSettings(uid).sectorMargin) : new Map();
  return own.map((x) => ({ ...x, color: colors.get(`${x.lap}:${x.sector}`) ?? ("grey" as SectorColor) }));
}

export function simMeta(metaJson: string): SimBlockT | null {
  try {
    const m = JSON.parse(metaJson) as { sim?: unknown };
    const r = SimBlock.safeParse(m.sim);
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/**
 * The driver's star on a lap, set on the website. It is kept across re-analysis (storeSimAnalysis ORs it
 * with the .lbsim's star). The companion picks up stars added here later through
 * GET /api/device/sim/stars (every 10 minutes) and uploads that lap's clip while it still has the
 * session's local recording (keep_days).
 */
export function setLapStar(uid: number, id: string, num: number, starred: boolean): boolean {
  return Number(run("UPDATE laps SET starred = ? WHERE session_id = ? AND num = ? AND EXISTS (SELECT 1 FROM sessions s WHERE s.id = ? AND s.user_id = ? AND s.kind = 'sim')", starred ? 1 : 0, id, num, id, uid).changes) === 1;
}

/**
 * Shifts telemetry against the video (seconds, + = telemetry later) and re-renders when the raw clip
 * is still on the server. `rerender` false: saved, but retention already deleted the raw video, so the
 * overlay can't be re-rendered with the new offset.
 */
export function setVideoOffset(uid: number, id: string, offset: number): { ok: boolean; rerender: boolean } {
  const o = Math.max(-5, Math.min(5, Math.round(offset * 1000) / 1000));
  const ok = Number(run("UPDATE sessions SET video_offset_s = ?, updated_at = ? WHERE id = ? AND user_id = ? AND kind = 'sim'", o, now(), id, uid).changes) === 1;
  if (ok && one("SELECT 1 AS x FROM files WHERE session_id = ? AND kind = 'video' AND deleted_at IS NULL AND received = size AND size > 0", id)) {
    run("UPDATE sessions SET video_status = 'queued' WHERE id = ?", id);
    enqueueSimRender(id);
    return { ok, rerender: true };
  }
  return { ok, rerender: false };
}

/** The sim track's stored centerline (re-checked: it's shared content), or null. */
export function simCenterline(simTrackId: number): CenterlineT | null {
  const r = one<{ centerline: string | null }>("SELECT centerline FROM sim_tracks WHERE id = ?", simTrackId);
  if (!r?.centerline) return null;
  try {
    const c = Centerline.safeParse(JSON.parse(r.centerline));
    return c.success ? c.data : null;
  } catch {
    return null;
  }
}

/** The fastest valid lap's line on a sim track (for outlines), or the newest session's whole drive. */
export function simTrackOutline(uid: number, simTrackId: number): { trace: import("@/lib/data").Trace; range?: [number, number] } | null {
  const best = simLeaderboard(uid, simTrackId, { limit: 1 })[0];
  const sid = best?.session_id ?? one<{ id: string }>("SELECT s.id FROM sessions s JOIN traces t ON t.session_id = s.id WHERE s.sim_track_id = ? AND s.user_id = ? AND s.kind = 'sim' ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT 1", simTrackId, uid)?.id;
  if (!sid) return null;
  const r = one<{ data: string; enc: string }>("SELECT tr.data, tr.enc FROM traces tr JOIN sessions s ON s.id = tr.session_id WHERE tr.session_id = ? AND s.user_id = ?", sid, uid);
  if (!r) return null;
  const trace = decodeTrace<import("@/lib/data").Trace>(r.data, r.enc);
  if (best) {
    const lap = one<{ start_t: number; end_t: number | null }>("SELECT start_t, end_t FROM laps WHERE session_id = ? AND num = ?", best.session_id, best.num);
    if (lap?.end_t != null) return { trace, range: [lap.start_t, lap.end_t] };
  }
  return { trace };
}

/** Admin → Health: sim sessions, their render queue and storage (docs/spec/sim.md). */
export function simHealth() {
  const n = (sql: string) => one<{ n: number | null }>(sql)?.n ?? 0;
  const bytes = (kind: string) =>
    n(`SELECT SUM(CASE WHEN f.kind = 'render' THEN f.size ELSE f.received END) AS n FROM files f JOIN sessions s ON s.id = f.session_id WHERE s.kind = 'sim' AND f.kind = '${kind}' AND f.deleted_at IS NULL`);
  return {
    sessions: n("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'sim'"),
    users: n("SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE kind = 'sim'"),
    tracks: n("SELECT COUNT(*) AS n FROM sim_tracks"),
    links: n("SELECT COUNT(*) AS n FROM track_links"),
    queued: n("SELECT COUNT(*) AS n FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE s.kind = 'sim' AND j.kind = 'render' AND j.status = 'queued'"),
    rendering: n("SELECT COUNT(*) AS n FROM jobs j JOIN sessions s ON s.id = j.session_id WHERE s.kind = 'sim' AND j.kind = 'render' AND j.status = 'running'"),
    autoThrottle: simAutoThrottle(),
    rawBytes: bytes("video"),
    renderBytes: bytes("render"),
    simBytes: bytes("sim"),
  };
}
