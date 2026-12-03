import "server-only";
import { all, getSettings, one } from "@/lib/db";
import { sessionModeData } from "@/lib/modes";
import { colorSession, type SectorColor, type SectorRow } from "@/lib/sectors";

export interface Track {
  id: number;
  name: string;
  notes: string;
  sessions: number;
  best_lap_s: number | null;
  last_at: number | null;
}

export interface SessionRow {
  id: string;
  title: string;
  track_id: number | null;
  track: string | null;
  layout_id: number | null;
  car_id: number | null;
  car: string | null;
  started_at: number | null;
  duration_s: number | null;
  distance_m: number | null;
  vmax: number | null;
  unit: string;
  best_lap_s: number | null;
  laps_done: number;
  status: string;
  status_note: string;
  video_status: string;
  extra: string;
  meta: string;
  notes: string;
  source: string;
  mode: string;
  created_at: number;
}

/** Leaderboards, sector stats and lap trends use timed sessions only (no drag, trail or raw). */
const TIMED = "s.mode IN ('circuit','segment')";

const SESSION_SELECT = `SELECT s.*, t.name AS track, c.name AS car FROM sessions s
  LEFT JOIN tracks t ON t.id = s.track_id LEFT JOIN cars c ON c.id = s.car_id`;

export const listTracks = () =>
  all<Track>(`SELECT t.id, t.name, t.notes, COUNT(s.id) AS sessions, MIN(CASE WHEN ${TIMED} THEN s.best_lap_s END) AS best_lap_s, MAX(s.started_at) AS last_at
              FROM tracks t LEFT JOIN sessions s ON s.track_id = t.id GROUP BY t.id ORDER BY last_at DESC NULLS LAST, t.name`);

export function listSessions(trackId?: number, limit = 200) {
  return trackId
    ? all<SessionRow>(`${SESSION_SELECT} WHERE s.track_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, trackId, limit)
    : all<SessionRow>(`${SESSION_SELECT} ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, limit);
}

/** The Sessions page: filter by track, search title and notes, newest or fastest first. */
export function searchSessions(o: { trackId?: number; q?: string; sort?: "newest" | "fastest"; limit: number }): { rows: SessionRow[]; total: number } {
  const where: string[] = [];
  const p: (string | number)[] = [];
  if (o.trackId) {
    where.push("s.track_id = ?");
    p.push(o.trackId);
  }
  const q = o.q?.trim();
  if (q) {
    where.push("(s.title LIKE ? ESCAPE '\\' OR s.notes LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    p.push(like, like);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const order = o.sort === "fastest" ? "s.best_lap_s IS NULL, s.best_lap_s" : "COALESCE(s.started_at, s.created_at) DESC";
  const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM sessions s ${w}`, ...p)!.n;
  return { rows: all<SessionRow>(`${SESSION_SELECT} ${w} ORDER BY ${order} LIMIT ?`, ...p, o.limit), total };
}

export const getSessionRow =(id: string) => one<SessionRow>(`${SESSION_SELECT} WHERE s.id = ?`, id);

export interface Lap {
  num: number;
  time_s: number | null;
  start_t: number;
  end_t: number | null;
  vmax: number | null;
}
export interface Sector {
  lap: number;
  sector: number;
  time_s: number;
  start_t: number;
  end_t: number;
  complete: number;
  color: SectorColor;
}

export function sessionLaps(id: string) {
  return all<Lap>("SELECT num, time_s, start_t, end_t, vmax FROM laps WHERE session_id = ? ORDER BY num", id);
}

export function layoutSectorRows(layoutId: number) {
  return all<SectorRow>(
    `SELECT x.session_id, s.started_at, x.lap, x.sector, x.time_s, x.complete FROM sectors x
     JOIN sessions s ON s.id = x.session_id WHERE s.layout_id = ? AND ${TIMED}`,
    layoutId,
  );
}

export function sessionSectors(id: string, layoutId: number | null): Sector[] {
  const own = all<Omit<Sector, "color">>("SELECT lap, sector, time_s, start_t, end_t, complete FROM sectors WHERE session_id = ? ORDER BY lap, sector", id);
  const colors = layoutId ? colorSession(id, layoutSectorRows(layoutId), getSettings().sectorMargin) : new Map();
  return own.map((x) => ({ ...x, color: colors.get(`${x.lap}:${x.sector}`) ?? "grey" }));
}

export interface Layout {
  id: number;
  track_id: number;
  key: string;
  label: string;
  finish: string | null;
  splits: string;
  definition: string | null;
}
export const trackLayouts = (trackId: number) => all<Layout>("SELECT * FROM layouts WHERE track_id = ? ORDER BY id", trackId);
export const getTrack = (id: number) => one<{ id: number; name: string; notes: string }>("SELECT id, name, notes FROM tracks WHERE id = ?", id);

export interface LeaderLap {
  session_id: string;
  layout_id: number | null;
  title: string;
  num: number;
  time_s: number;
  started_at: number | null;
  car: string | null;
}

/** Fastest complete laps on a layout. */
export const leaderboard = (layoutId: number, limit = 15) =>
  all<LeaderLap>(
    `SELECT l.session_id, s.layout_id, s.title, l.num, l.time_s, s.started_at, c.name AS car FROM laps l
     JOIN sessions s ON s.id = l.session_id LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.layout_id = ? AND ${TIMED} AND l.num >= 1 AND l.time_s IS NOT NULL ORDER BY l.time_s LIMIT ?`,
    layoutId,
    limit,
  );

export interface SectorStat {
  sector: number;
  best: number;
  median: number;
  count: number;
  best_session: string;
}

/** Fastest complete laps on a track, across every timing layout it has had. */
export const trackLeaderboard = (trackId: number, limit = 15) =>
  all<LeaderLap>(
    `SELECT l.session_id, s.layout_id, s.title, l.num, l.time_s, s.started_at, c.name AS car FROM laps l
     JOIN sessions s ON s.id = l.session_id LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.track_id = ? AND ${TIMED} AND l.num >= 1 AND l.time_s IS NOT NULL ORDER BY l.time_s LIMIT ?`,
    trackId,
    limit,
  );

/** Best lap of each session on a track, oldest first. */
export const trackLapTrend = (trackId: number) =>
  all<{ session_id: string; started_at: number; best: number; laps: number }>(
    `SELECT s.id AS session_id, s.started_at, MIN(l.time_s) AS best, COUNT(l.num) AS laps FROM sessions s
     JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.time_s IS NOT NULL
     WHERE s.track_id = ? AND ${TIMED} AND s.started_at IS NOT NULL GROUP BY s.id ORDER BY s.started_at`,
    trackId,
  );

/** Best and usual time per sector, and the theoretical best lap (sum of best sectors). */
export function sectorStats(layoutId: number): { stats: SectorStat[]; theoretical: number | null; sectors: number } {
  const rows = all<{ sector: number; time_s: number; session_id: string }>(
    `SELECT x.sector, x.time_s, x.session_id FROM sectors x JOIN sessions s ON s.id = x.session_id
     WHERE s.layout_id = ? AND ${TIMED} AND x.complete = 1 AND x.lap >= 1`,
    layoutId,
  );
  const layout = one<{ splits: string }>("SELECT splits FROM layouts WHERE id = ?", layoutId);
  const n = layout ? (JSON.parse(layout.splits) as unknown[]).length + 1 : 0;
  const by = new Map<number, { t: number; s: string }[]>();
  for (const r of rows) by.set(r.sector, [...(by.get(r.sector) ?? []), { t: r.time_s, s: r.session_id }]);
  const stats: SectorStat[] = [];
  for (const [sector, xs] of [...by.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = [...xs].sort((a, b) => a.t - b.t);
    const m = sorted.length >> 1;
    stats.push({
      sector,
      best: sorted[0].t,
      median: sorted.length % 2 ? sorted[m].t : (sorted[m - 1].t + sorted[m].t) / 2,
      count: sorted.length,
      best_session: sorted[0].s,
    });
  }
  const theoretical = n > 0 && stats.length === n ? stats.reduce((a, b) => a + b.best, 0) : null;
  return { stats, theoretical, sectors: n };
}

/** Best lap of each session on a layout, oldest first, for the progress chart. */
export const lapTrend = (layoutId: number) =>
  all<{ session_id: string; started_at: number; best: number; laps: number }>(
    `SELECT s.id AS session_id, s.started_at, MIN(l.time_s) AS best, COUNT(l.num) AS laps FROM sessions s
     JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.time_s IS NOT NULL
     WHERE s.layout_id = ? AND ${TIMED} AND s.started_at IS NOT NULL GROUP BY s.id ORDER BY s.started_at`,
    layoutId,
  );

export interface Trace {
  hz: number;
  t: number[];
  lat: number[];
  lon: number[];
  spd: number[];
  alt?: number[];
  glat?: number[];
  glong?: number[];
  dist?: number[];
  /** degrees, + = right side down (Lapboard app CSVs only) */
  roll?: number[];
}

export function sessionTrace(id: string): Trace | null {
  const r = one<{ data: string }>("SELECT data FROM traces WHERE session_id = ?", id);
  return r ? (JSON.parse(r.data) as Trace) : null;
}

/** A layout's reference shape: the trace of its fastest lap. */
export function layoutShape(layoutId: number): { trace: Trace; start: number; end: number } | null {
  const best = leaderboard(layoutId, 1)[0];
  if (!best) return null;
  const lap = one<Lap>("SELECT num, time_s, start_t, end_t, vmax FROM laps WHERE session_id = ? AND num = ?", best.session_id, best.num);
  const trace = sessionTrace(best.session_id);
  if (!lap || !trace || lap.end_t == null) return null;
  return { trace, start: lap.start_t, end: lap.end_t };
}

export function sessionFiles(id: string) {
  return all<{ kind: string; name: string; size: number; received: number }>("SELECT kind, name, size, received FROM files WHERE session_id = ?", id);
}

export const listCars = () => all<{ id: number; name: string; notes: string }>("SELECT id, name, notes FROM cars ORDER BY name");

/* ---------------------------------------------------------------- drag */

export type DragBestKey = "60ft" | "eighth" | "quarter" | "0-60mph";
export interface DragBest {
  timeS: number;
  speedMps?: number;
  session_id: string;
  run: number;
  started_at: number | null;
  car: string | null;
}

/** Best 60 ft, 1/8, 1/4 and 0-60 mph of all time, over every analysed drag session. */
export function dragBests(): { sessions: number; runs: number; best: Partial<Record<DragBestKey, DragBest>> } {
  const rows = all<{ id: string; meta: string; started_at: number | null; created_at: number; car: string | null }>(
    `SELECT s.id, s.meta, s.started_at, s.created_at, c.name AS car FROM sessions s LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.mode = 'drag' AND s.status = 'ready'`,
  );
  const best: Partial<Record<DragBestKey, DragBest>> = {};
  let runs = 0;
  const offer = (key: DragBestKey, b: DragBest) => {
    const cur = best[key];
    if (!cur || b.timeS < cur.timeS) best[key] = b;
  };
  for (const r of rows) {
    const drag = sessionModeData(r.meta).drag ?? [];
    runs += drag.length;
    for (const run of drag) {
      const base = { session_id: r.id, run: run.run, started_at: r.started_at ?? r.created_at, car: r.car };
      for (const k of ["60ft", "eighth", "quarter"] as const) {
        const sp = run.splits[k];
        if (sp) offer(k, { ...base, timeS: sp.timeS, speedMps: sp.speedMps });
      }
      const s60 = run.speedSplits["0-60mph"];
      if (s60 != null) offer("0-60mph", { ...base, timeS: s60 });
    }
  }
  return { sessions: rows.length, runs, best };
}
