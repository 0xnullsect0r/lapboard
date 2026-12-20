import "server-only";
import { decodeTrace } from "@/lib/trace-store";
import { closeSync, openSync, readSync } from "node:fs";
import { all, getSettings, now, one, run, setSettings, tx } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { parseName } from "@/lib/names";
import { fileSize, rawPath } from "@/lib/storage";
import { definitionKey, distanceM, parseStoredDefinition, type Definition, type RefLine, type TimingPointT } from "@/lib/trackdef";

export interface TrackFull {
  id: number;
  name: string;
  notes: string;
  definition: Definition | null;
  version: number;
}

export class TrackError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

type Row = { id: number; name: string; notes: string; definition: string | null; def_version: number };

const full = (r: Row): TrackFull => ({ id: r.id, name: r.name, notes: r.notes, definition: parseStoredDefinition(r.definition), version: r.def_version });

/** One of the user's tracks; null when missing or someone else's. */
export function getTrackFull(uid: number, id: number): TrackFull | null {
  if (!Number.isInteger(id)) return null;
  const r = one<Row>("SELECT id, name, notes, definition, def_version FROM tracks WHERE id = ? AND user_id = ?", id, uid);
  return r ? full(r) : null;
}

export const allTracksFull = (uid: number) => all<Row>("SELECT id, name, notes, definition, def_version FROM tracks WHERE user_id = ? ORDER BY name", uid).map(full);

/** Stores a definition (or clears it) and bumps the track's version. */
function writeDefinition(id: number, def: Omit<Definition, "version" | "updatedAt"> | null): number {
  const v = (one<{ def_version: number }>("SELECT def_version FROM tracks WHERE id = ?", id)?.def_version ?? 0) + 1;
  const stored: Definition | null = def ? { ...def, version: v, updatedAt: now() } : null;
  run("UPDATE tracks SET definition = ?, def_version = ? WHERE id = ?", stored ? JSON.stringify(stored) : null, v, id);
  return v;
}

export function createTrack(
  uid: number,
  b: { name: string; notes?: string; definition?: Omit<Definition, "version" | "updatedAt"> | null; makeDefault?: boolean },
): { id: number; version: number } {
  return tx(() => {
    if (one("SELECT 1 FROM tracks WHERE name = ? AND user_id = ?", b.name, uid)) throw new TrackError("A track with that name already exists.", 409);
    const id = Number(run("INSERT INTO tracks (user_id, name, notes, created_at) VALUES (?, ?, ?, ?)", uid, b.name, b.notes ?? "", now()).lastInsertRowid);
    const version = b.definition ? writeDefinition(id, b.definition) : 0;
    if (b.makeDefault || getSettings(uid).defaultTrackId == null) setSettings(uid, { defaultTrackId: id });
    return { id, version };
  });
}

export function updateTrack(
  uid: number,
  id: number,
  b: { name?: string; notes?: string; makeDefault?: boolean; definition?: Omit<Definition, "version" | "updatedAt"> | null },
): { version: number } {
  return tx(() => {
    const t = getTrackFull(uid, id);
    if (!t) throw new TrackError("not found", 404);
    if (b.name !== undefined && b.name !== t.name) {
      if (one("SELECT 1 FROM tracks WHERE name = ? AND id != ? AND user_id = ?", b.name, id, uid)) throw new TrackError("Another track already has that name.", 409);
      run("UPDATE tracks SET name = ? WHERE id = ?", b.name, id);
    }
    if (b.notes !== undefined) run("UPDATE tracks SET notes = ? WHERE id = ?", b.notes, id);
    if (b.makeDefault) setSettings(uid, { defaultTrackId: id });
    const version = b.definition !== undefined ? writeDefinition(id, b.definition) : t.version;
    return { version };
  });
}

export function deleteTrack(uid: number, id: number) {
  return tx(() => {
    if (!getTrackFull(uid, id)) throw new TrackError("not found", 404);
    const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE track_id = ?", id)!.n;
    if (n) throw new TrackError(`Move or delete its ${n} ${n === 1 ? "session" : "sessions"} first.`, 409);
    run("DELETE FROM tracks WHERE id = ?", id);
    const s = getSettings(uid);
    if (s.defaultTrackId === id) {
      const next = one<{ id: number }>("SELECT id FROM tracks WHERE user_id = ? ORDER BY id LIMIT 1", uid);
      setSettings(uid, { defaultTrackId: next?.id ?? null });
    }
  });
}

/** Device sync: replaces the definition unless the app edited an older copy. */
export function putDeviceDefinition(
  uid: number,
  id: number,
  def: Omit<Definition, "version" | "updatedAt">,
  baseVersion: number,
): { ok: true; version: number } | { ok: false; track: TrackFull } {
  return tx(() => {
    const t = getTrackFull(uid, id);
    if (!t) throw new TrackError("not found", 404);
    if (t.version !== baseVersion) return { ok: false as const, track: t };
    return { ok: true as const, version: writeDefinition(id, def) };
  });
}

/* ---------------------------------------------------------------- re-timing */

const hasRawVideo = (sid: string) => {
  const f = one<{ size: number; received: number }>("SELECT size, received FROM files WHERE session_id = ? AND kind = 'video'", sid);
  return !!f && f.size > 0 && f.received === f.size && fileSize(rawPath(sid, "video")) >= f.size;
};

/** Queues analysis for every session on the track; `render` also re-renders those whose original video is still here. */
export function retimeTrack(uid: number, id: number, render: boolean): { queued: number; renders: number } {
  return tx(() => {
    const ids = all<{ id: string }>("SELECT id FROM sessions WHERE track_id = ? AND user_id = ? AND status != 'uploading'", id, uid).map((r) => r.id);
    let renders = 0;
    for (const sid of ids) {
      const r = render && hasRawVideo(sid);
      if (r) renders++;
      enqueue("analyze", sid, "queued", { render: r }, true);
      run("UPDATE sessions SET status = 'analyzing', updated_at = ? WHERE id = ?", now(), sid);
    }
    return { queued: ids.length, renders };
  });
}

/** Sessions on a track whose original video is still on the server (for the re-render estimate). */
export function retimeInfo(uid: number, id: number) {
  const rows = all<{ id: string; duration_s: number | null }>("SELECT id, duration_s FROM sessions WHERE track_id = ? AND user_id = ?", id, uid);
  const withVideo = rows.filter((r) => hasRawVideo(r.id));
  return { sessions: rows.length, withVideo: withVideo.length, videoSeconds: withVideo.reduce((a, r) => a + (r.duration_s ?? 0), 0) };
}

/** Re-assigns a session's track (null = no track) and re-times it. */
export function setSessionTrack(uid: number, sid: string, trackId: number | null) {
  tx(() => {
    if (trackId != null && !getTrackFull(uid, trackId)) throw new TrackError("No such track.", 400);
    if (Number(run("UPDATE sessions SET track_id = ?, track_set = 1, status = 'analyzing', updated_at = ? WHERE id = ? AND user_id = ?", trackId, now(), sid, uid).changes) !== 1) return;
    enqueue("analyze", sid, "queued", undefined, true);
  });
}

/* ---------------------------------------------------------------- editor helpers */

interface TraceData {
  t: number[];
  lat: number[];
  lon: number[];
  spd: number[];
}

/** Driven lines of the newest sessions on a track; the newest keeps full rate plus time and speed for the preview. */
export function referenceLines(uid: number, trackId: number, n = 5): RefLine[] {
  const rows = all<{ id: string; started_at: number | null; unit: string; data: string; enc: string }>(
    `SELECT s.id, s.started_at, s.unit, tr.data, tr.enc FROM sessions s JOIN traces tr ON tr.session_id = s.id
     WHERE s.track_id = ? AND s.user_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`,
    trackId,
    uid,
    Math.max(1, Math.min(10, n)),
  );
  return rows.map((r, k) => {
    const tr = decodeTrace<TraceData>(r.data, r.enc);
    const len = tr.lat?.length ?? 0;
    const newest = k === 0;
    const step = newest ? 1 : Math.max(1, Math.ceil(len / 1500));
    const points: [number, number][] = [];
    const t: number[] = [];
    const mps: number[] = [];
    const k2 = r.unit === "MPH" ? 0.44704 : 0.27778;
    for (let i = 0; i < len; i += step) {
      points.push([tr.lat[i], tr.lon[i]]);
      if (newest) {
        t.push(tr.t[i]);
        mps.push(+(tr.spd[i] * k2).toFixed(2));
      }
    }
    return newest ? { sessionId: r.id, startedAt: r.started_at, points, t, mps } : { sessionId: r.id, startedAt: r.started_at, points };
  });
}

/* ---------------------------------------------------------------- the app's track line */

export const LINE_MIN_STEP_M = 5;
export const LINE_MAX_POINTS = 2000;
export const SECTOR_HISTORY_MAX = 100;

export interface TrackLine {
  trackId: number;
  sessionId: string | null;
  lap: number | null;
  lapTimeS: number | null;
  layoutKey: string | null;
  /** [lat, lon, sector (1-based)] */
  points: [number, number, number][];
  /** seconds from the lap's start, one per point */
  t: number[];
  /** complete sector times by sector number, oldest first */
  sectorHistory: Record<string, number[]>;
}

/**
 * Indexes of the points to keep: drops points closer than `minStep` metres to
 * the previous kept one, always keeps the first and last, then thins evenly to
 * at most `max`.
 */
export function decimateLine(lat: number[], lon: number[], minStep = LINE_MIN_STEP_M, max = LINE_MAX_POINTS): number[] {
  const n = Math.min(lat.length, lon.length);
  if (n === 0) return [];
  let keep = [0];
  for (let i = 1; i < n - 1; i++) {
    const k = keep[keep.length - 1];
    if (distanceM(lat[k], lon[k], lat[i], lon[i]) >= minStep) keep.push(i);
  }
  if (n > 1) keep.push(n - 1);
  if (keep.length > max) {
    const src = keep;
    keep = Array.from({ length: max }, (_, j) => src[Math.round((j * (src.length - 1)) / (max - 1))]);
  }
  return keep;
}

/** Sector of each time from the lap's sector rows: the last sector started at or before it (1 before the first). */
export function sectorsFromRows(times: number[], rows: { sector: number; start_t: number }[]): number[] {
  const sorted = [...rows].sort((a, b) => a.start_t - b.start_t);
  return times.map((t) => {
    let s = 1;
    for (const r of sorted) {
      if (r.start_t <= t) s = r.sector;
      else break;
    }
    return s;
  });
}

/** Sector of each point from split points: walking the line, sector k+1 starts at the point nearest split k (searching forward only). */
export function sectorsFromSplits(pts: [number, number][], splits: { lat: number; lon: number }[]): number[] {
  const out = new Array<number>(pts.length).fill(1);
  let from = 0;
  splits.forEach((sp, k) => {
    if (from >= pts.length) return;
    let best = from;
    let bd = Infinity;
    for (let i = from; i < pts.length; i++) {
      const d = distanceM(pts[i][0], pts[i][1], sp.lat, sp.lon);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    for (let i = best; i < pts.length; i++) out[i] = k + 2;
    from = best + 1;
  });
  return out;
}

/**
 * The driven line of the track's best timed lap (preferring the track's
 * current definition's layout), decimated, with the sector of each point, plus
 * the history of complete sector times on the layout the app times against.
 * null when the track doesn't exist.
 */
export function trackLine(uid: number, trackId: number): TrackLine | null {
  const track = getTrackFull(uid, trackId);
  if (!track) return null;
  const curKey = track.definition ? definitionKey(track.definition) : null;
  type Best = { session_id: string; num: number; time_s: number; start_t: number; end_t: number; layout_key: string | null };
  const bestOn = (key: string | null) =>
    one<Best>(
      `SELECT l.session_id, l.num, l.time_s, l.start_t, l.end_t, ly.key AS layout_key
       FROM laps l JOIN sessions s ON s.id = l.session_id LEFT JOIN layouts ly ON ly.id = s.layout_id
       WHERE s.track_id = ? AND s.user_id = ? AND l.num >= 1 AND l.time_s IS NOT NULL AND l.end_t IS NOT NULL
         AND EXISTS (SELECT 1 FROM traces tr WHERE tr.session_id = s.id) ${key != null ? "AND ly.key = ?" : ""}
       ORDER BY l.time_s, COALESCE(s.started_at, s.created_at), l.session_id, l.num LIMIT 1`,
      ...(key != null ? [trackId, uid, key] : [trackId, uid]),
    );
  const best = (curKey != null ? bestOn(curKey) : undefined) ?? bestOn(null);
  if (!best) return { trackId, sessionId: null, lap: null, lapTimeS: null, layoutKey: null, points: [], t: [], sectorHistory: {} };

  // Trace t is session seconds, the same base as laps.start_t/end_t and sectors (the CSV's Time column).
  const raw = one<{ data: string; enc: string }>("SELECT data, enc FROM traces WHERE session_id = ?", best.session_id);
  const tr = (raw ? decodeTrace(raw.data, raw.enc) : {}) as Partial<TraceData>;
  const tt = tr.t ?? [];
  const lat: number[] = [];
  const lon: number[] = [];
  const t: number[] = [];
  for (let i = 0; i < tt.length; i++) {
    if (tt[i] < best.start_t || tt[i] > best.end_t) continue;
    const a = tr.lat?.[i];
    const b = tr.lon?.[i];
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    lat.push(a);
    lon.push(b);
    t.push(tt[i]);
  }
  const keep = decimateLine(lat, lon);
  const pts = keep.map((i): [number, number] => [lat[i], lon[i]]);
  const times = keep.map((i) => t[i]);

  const onCurrent = curKey == null || best.layout_key === curKey;
  const rows = onCurrent
    ? all<{ sector: number; start_t: number }>("SELECT sector, start_t FROM sectors WHERE session_id = ? AND lap = ?", best.session_id, best.num)
    : [];
  const sectors = rows.length ? sectorsFromRows(times, rows) : track.definition ? sectorsFromSplits(pts, track.definition.splits) : pts.map(() => 1);

  const histKey = curKey ?? best.layout_key;
  const sectorHistory: Record<string, number[]> = {};
  if (histKey != null) {
    const hist = all<{ sector: number; time_s: number }>(
      `SELECT x.sector, x.time_s FROM sectors x JOIN sessions s ON s.id = x.session_id JOIN layouts ly ON ly.id = s.layout_id
       WHERE s.track_id = ? AND s.user_id = ? AND ly.key = ? AND x.complete = 1
       ORDER BY COALESCE(s.started_at, s.created_at), s.id, x.lap`,
      trackId,
      uid,
      histKey,
    );
    for (const h of hist) (sectorHistory[String(h.sector)] ??= []).push(+h.time_s.toFixed(3));
    for (const k of Object.keys(sectorHistory)) sectorHistory[k] = sectorHistory[k].slice(-SECTOR_HISTORY_MAX);
  }

  return {
    trackId,
    sessionId: best.session_id,
    lap: best.num,
    lapTimeS: best.time_s,
    layoutKey: best.layout_key,
    points: pts.map(([a, b], i) => [+a.toFixed(6), +b.toFixed(6), sectors[i]]),
    t: times.map((x) => +(x - best.start_t).toFixed(2)),
    sectorHistory,
  };
}

/** Reads the comment header of a TrackAddict CSV (End Point / Split Point lines). */
export function csvHeaderPoints(path: string): { finish: TimingPointT; splits: TimingPointT[] } | null {
  let head = "";
  try {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(16384);
      const n = readSync(fd, buf, 0, buf.length, 0);
      head = buf.subarray(0, n).toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  const pt = (lat: string, lon: string, hd?: string): TimingPointT => {
    const h = hd != null ? Number(hd) : -1;
    return { lat: Number(lat), lon: Number(lon), radius: 20, heading: h >= 0 && h <= 359 ? Math.round(h) : null };
  };
  let finish: TimingPointT | null = null;
  const splits: [number, TimingPointT][] = [];
  for (const line of head.split(/\r?\n/)) {
    if (!line.startsWith("#")) break;
    const e = line.match(/^#\s*End Point:\s*([-\d.]+),\s*([-\d.]+)(?:\s*@\s*([-\d.]+))?/);
    if (e) finish = pt(e[1], e[2], e[3]);
    const s = line.match(/^#\s*Split Point (\d+):\s*([-\d.]+),\s*([-\d.]+)(?:\s*@\s*([-\d.]+))?/);
    if (s) splits.push([Number(s[1]), pt(s[2], s[3], s[4])]);
  }
  if (!finish || !Number.isFinite(finish.lat) || !Number.isFinite(finish.lon)) return null;
  return { finish, splits: splits.sort((a, b) => a[0] - b[0]).map((x) => x[1]) };
}

/** TrackAddict's points from the newest session on the track that has them. */
export function suggestPoints(uid: number, trackId: number) {
  const rows = all<{ id: string }>("SELECT id FROM sessions WHERE track_id = ? AND user_id = ? ORDER BY COALESCE(started_at, created_at) DESC LIMIT 10", trackId, uid);
  for (const r of rows) {
    const p = csvHeaderPoints(rawPath(r.id, "csv"));
    if (p) return { ...p, sessionId: r.id };
  }
  return null;
}

/* ---------------------------------------------------------------- which track a session is timed against */

/**
 * For a worker claim (no user in the request: the session's owner decides):
 * the session's track, else (unless the owner chose "none") the owner's track
 * named like the recording.
 */
export function claimTrack(sid: string): { id: number; name: string; definition: Definition | null } | null {
  const s = one<{ track_id: number | null; track_set: number; user_id: number }>("SELECT track_id, track_set, user_id FROM sessions WHERE id = ?", sid);
  if (!s) return null;
  let id = s.track_id;
  if (id == null && !s.track_set) id = nameMatch(s.user_id, sid)?.id ?? null;
  if (id == null) return null;
  const t = getTrackFull(s.user_id, id);
  return t ? { id: t.id, name: t.name, definition: t.definition } : null;
}

/** The user's existing track whose name TrackAddict put in the recording's name. */
export function nameMatch(uid: number, sid: string): { id: number } | null {
  const f = one<{ name: string }>("SELECT name FROM files WHERE session_id = ? AND kind = 'csv'", sid);
  const cid = one<{ client_id: string | null }>("SELECT client_id FROM sessions WHERE id = ?", sid)?.client_id ?? sid;
  const track = parseName(f?.name ?? cid).track;
  return track ? (one<{ id: number }>("SELECT id FROM tracks WHERE name = ? AND user_id = ?", track, uid) ?? null) : null;
}

export const PROXIMITY_M = 150;

/** A defined track whose finish point the driven line passes within PROXIMITY_M of. */
export function proximityTrack(uid: number, trace: { lat?: unknown; lon?: unknown }): { id: number; name: string; definition: Definition } | null {
  const lat = Array.isArray(trace.lat) ? (trace.lat as number[]) : [];
  const lon = Array.isArray(trace.lon) ? (trace.lon as number[]) : [];
  if (!lat.length || lat.length !== lon.length) return null;
  let best: { id: number; name: string; definition: Definition; d: number } | null = null;
  for (const t of allTracksFull(uid)) {
    const f = t.definition?.finish;
    if (!f) continue;
    for (let i = 0; i < lat.length; i++) {
      // cheap reject before the trig
      if (Math.abs(lat[i] - f.lat) > 0.01) continue;
      const d = distanceM(lat[i], lon[i], f.lat, f.lon);
      if (d <= PROXIMITY_M && (!best || d < best.d)) best = { id: t.id, name: t.name, definition: t.definition!, d };
    }
  }
  return best ? { id: best.id, name: best.name, definition: best.definition } : null;
}
