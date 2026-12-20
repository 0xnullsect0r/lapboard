import "server-only";
import { all, getSettings, one } from "@/lib/db";
import { sessionModeData } from "@/lib/modes";
import { colorSession, type SectorColor, type SectorRow } from "@/lib/sectors";
import { decodeTrace } from "@/lib/trace-store";

export interface Track {
  id: number;
  name: string;
  notes: string;
  sessions: number;
  best_lap_s: number | null;
  last_at: number | null;
}

export interface SessionRow {
  /** Server id (the website's URLs). */
  id: string;
  /** The phone's / file's id (device APIs). */
  client_id: string | null;
  user_id: number;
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
  /** 'real' | 'sim' (docs/spec/sim.md). */
  kind: string;
  sim_track_id: number | null;
  video_offset_s: number;
}

/**
 * Leaderboards, sector stats and lap trends use timed real sessions only (no drag, trail or raw,
 * and never a sim session: docs/spec/sim.md). Sim sessions have no track_id anyway; the kind test
 * keeps it that way even if one ever got a track.
 */
const TIMED = "s.mode IN ('circuit','segment') AND s.kind = 'real'";

// A sim session shows its sim track and car names in the track/car columns.
const SESSION_SELECT = `SELECT s.*, COALESCE(t.name, st.name) AS track, COALESCE(c.name, sc.name) AS car FROM sessions s
  LEFT JOIN tracks t ON t.id = s.track_id LEFT JOIN cars c ON c.id = s.car_id
  LEFT JOIN sim_tracks st ON st.id = s.sim_track_id LEFT JOIN sim_cars sc ON sc.id = s.sim_car_id`;

/**
 * Every function here takes the user's id first and only ever reads that
 * user's rows (docs/spec/accounts.md, "Authorisation rule"): sessions and
 * tracks by their user_id, everything else through its session or track.
 */
export const listTracks = (uid: number) =>
  all<Track>(`SELECT t.id, t.name, t.notes, COUNT(s.id) AS sessions, MIN(CASE WHEN ${TIMED} THEN s.best_lap_s END) AS best_lap_s, MAX(s.started_at) AS last_at
              FROM tracks t LEFT JOIN sessions s ON s.track_id = t.id AND s.user_id = t.user_id WHERE t.user_id = ? GROUP BY t.id ORDER BY last_at DESC NULLS LAST, t.name`, uid);

export function listSessions(uid: number, trackId?: number, limit = 200) {
  return trackId
    ? all<SessionRow>(`${SESSION_SELECT} WHERE s.user_id = ? AND s.track_id = ? AND s.kind = 'real' ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, uid, trackId, limit)
    : all<SessionRow>(`${SESSION_SELECT} WHERE s.user_id = ? AND s.kind = 'real' ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`, uid, limit);
}

/** The Sessions page: filter by track, search title and notes, newest or fastest first. */
export function searchSessions(
  uid: number,
  o: { trackId?: number; q?: string; sort?: "newest" | "fastest"; limit: number; kind?: "real" | "sim" | "all" },
): { rows: SessionRow[]; total: number } {
  // Real sessions by default: sim sessions live under /sim (docs/spec/sim.md).
  const where: string[] = ["s.user_id = ?"];
  const p: (string | number)[] = [uid];
  const kind = o.kind ?? "real";
  if (kind !== "all") {
    where.push("s.kind = ?");
    p.push(kind);
  }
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
  const w = `WHERE ${where.join(" AND ")}`;
  const order = o.sort === "fastest" ? "s.best_lap_s IS NULL, s.best_lap_s" : "COALESCE(s.started_at, s.created_at) DESC";
  const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM sessions s ${w}`, ...p)!.n;
  return { rows: all<SessionRow>(`${SESSION_SELECT} ${w} ORDER BY ${order} LIMIT ?`, ...p, o.limit), total };
}

export const getSessionRow = (uid: number, id: string) => one<SessionRow>(`${SESSION_SELECT} WHERE s.id = ? AND s.user_id = ?`, id, uid);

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

export function sessionLaps(uid: number, id: string) {
  return all<Lap>(
    "SELECT l.num, l.time_s, l.start_t, l.end_t, l.vmax FROM laps l JOIN sessions s ON s.id = l.session_id WHERE l.session_id = ? AND s.user_id = ? ORDER BY l.num",
    id,
    uid,
  );
}

export function layoutSectorRows(uid: number, layoutId: number) {
  return all<SectorRow>(
    `SELECT x.session_id, s.started_at, x.lap, x.sector, x.time_s, x.complete FROM sectors x
     JOIN sessions s ON s.id = x.session_id WHERE s.layout_id = ? AND s.user_id = ? AND ${TIMED}`,
    layoutId,
    uid,
  );
}

export function sessionSectors(uid: number, id: string, layoutId: number | null): Sector[] {
  const own = all<Omit<Sector, "color">>(
    "SELECT x.lap, x.sector, x.time_s, x.start_t, x.end_t, x.complete FROM sectors x JOIN sessions s ON s.id = x.session_id WHERE x.session_id = ? AND s.user_id = ? ORDER BY x.lap, x.sector",
    id,
    uid,
  );
  const colors = layoutId ? colorSession(id, layoutSectorRows(uid, layoutId), getSettings(uid).sectorMargin) : new Map();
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
export const trackLayouts = (uid: number, trackId: number) =>
  all<Layout>("SELECT l.* FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE l.track_id = ? AND t.user_id = ? ORDER BY l.id", trackId, uid);
export const getTrack = (uid: number, id: number) => one<{ id: number; name: string; notes: string }>("SELECT id, name, notes FROM tracks WHERE id = ? AND user_id = ?", id, uid);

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
export const leaderboard = (uid: number, layoutId: number, limit = 15) =>
  all<LeaderLap>(
    `SELECT l.session_id, s.layout_id, s.title, l.num, l.time_s, s.started_at, c.name AS car FROM laps l
     JOIN sessions s ON s.id = l.session_id LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.layout_id = ? AND s.user_id = ? AND ${TIMED} AND l.num >= 1 AND l.time_s IS NOT NULL ORDER BY l.time_s LIMIT ?`,
    layoutId,
    uid,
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
export const trackLeaderboard = (uid: number, trackId: number, limit = 15) =>
  all<LeaderLap>(
    `SELECT l.session_id, s.layout_id, s.title, l.num, l.time_s, s.started_at, c.name AS car FROM laps l
     JOIN sessions s ON s.id = l.session_id LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.track_id = ? AND s.user_id = ? AND ${TIMED} AND l.num >= 1 AND l.time_s IS NOT NULL ORDER BY l.time_s LIMIT ?`,
    trackId,
    uid,
    limit,
  );

/** Best lap of each session on a track, oldest first. */
export const trackLapTrend = (uid: number, trackId: number) =>
  all<{ session_id: string; started_at: number; best: number; laps: number }>(
    `SELECT s.id AS session_id, s.started_at, MIN(l.time_s) AS best, COUNT(l.num) AS laps FROM sessions s
     JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.time_s IS NOT NULL
     WHERE s.track_id = ? AND s.user_id = ? AND ${TIMED} AND s.started_at IS NOT NULL GROUP BY s.id ORDER BY s.started_at`,
    trackId,
    uid,
  );

/** Best and usual time per sector, and the theoretical best lap (sum of best sectors). */
export function sectorStats(uid: number, layoutId: number): { stats: SectorStat[]; theoretical: number | null; sectors: number } {
  const rows = all<{ sector: number; time_s: number; session_id: string }>(
    `SELECT x.sector, x.time_s, x.session_id FROM sectors x JOIN sessions s ON s.id = x.session_id
     WHERE s.layout_id = ? AND s.user_id = ? AND ${TIMED} AND x.complete = 1 AND x.lap >= 1`,
    layoutId,
    uid,
  );
  const layout = one<{ splits: string }>("SELECT l.splits FROM layouts l JOIN tracks t ON t.id = l.track_id WHERE l.id = ? AND t.user_id = ?", layoutId, uid);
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
export const lapTrend = (uid: number, layoutId: number) =>
  all<{ session_id: string; started_at: number; best: number; laps: number }>(
    `SELECT s.id AS session_id, s.started_at, MIN(l.time_s) AS best, COUNT(l.num) AS laps FROM sessions s
     JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.time_s IS NOT NULL
     WHERE s.layout_id = ? AND s.user_id = ? AND ${TIMED} AND s.started_at IS NOT NULL GROUP BY s.id ORDER BY s.started_at`,
    layoutId,
    uid,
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

export function sessionTrace(uid: number, id: string): Trace | null {
  const r = one<{ data: string; enc: string }>("SELECT tr.data, tr.enc FROM traces tr JOIN sessions s ON s.id = tr.session_id WHERE tr.session_id = ? AND s.user_id = ?", id, uid);
  return r ? decodeTrace<Trace>(r.data, r.enc) : null;
}

/** A layout's reference shape: the trace of its fastest lap. */
export function layoutShape(uid: number, layoutId: number): { trace: Trace; start: number; end: number } | null {
  const best = leaderboard(uid, layoutId, 1)[0];
  if (!best) return null;
  const lap = sessionLaps(uid, best.session_id).find((l) => l.num === best.num);
  const trace = sessionTrace(uid, best.session_id);
  if (!lap || !trace || lap.end_t == null) return null;
  return { trace, start: lap.start_t, end: lap.end_t };
}

export function sessionFiles(uid: number, id: string) {
  return all<{ kind: string; name: string; size: number; received: number; deleted_at: number | null; drop_reason: string | null }>(
    "SELECT f.kind, f.name, f.size, f.received, f.deleted_at, f.drop_reason FROM files f JOIN sessions s ON s.id = f.session_id WHERE f.session_id = ? AND s.user_id = ?",
    id,
    uid,
  );
}

export const listCars = (uid: number) => all<{ id: number; name: string; notes: string }>("SELECT id, name, notes FROM cars WHERE user_id = ? ORDER BY name", uid);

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
export function dragBests(uid: number): { sessions: number; runs: number; best: Partial<Record<DragBestKey, DragBest>> } {
  const rows = all<{ id: string; meta: string; started_at: number | null; created_at: number; car: string | null }>(
    `SELECT s.id, s.meta, s.started_at, s.created_at, c.name AS car FROM sessions s LEFT JOIN cars c ON c.id = s.car_id
     WHERE s.user_id = ? AND s.mode = 'drag' AND s.status = 'ready'`,
    uid,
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
