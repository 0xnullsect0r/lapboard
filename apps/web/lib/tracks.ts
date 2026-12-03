import "server-only";
import { closeSync, openSync, readSync } from "node:fs";
import { all, getSettings, now, one, run, setSettings, tx } from "@/lib/db";
import { enqueue } from "@/lib/jobs";
import { parseName } from "@/lib/names";
import { fileSize, rawPath } from "@/lib/storage";
import { distanceM, parseStoredDefinition, type Definition, type RefLine, type TimingPointT } from "@/lib/trackdef";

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

export function getTrackFull(id: number): TrackFull | null {
  const r = one<Row>("SELECT id, name, notes, definition, def_version FROM tracks WHERE id = ?", id);
  return r ? full(r) : null;
}

export const allTracksFull = () => all<Row>("SELECT id, name, notes, definition, def_version FROM tracks ORDER BY name").map(full);

/** Stores a definition (or clears it) and bumps the track's version. */
function writeDefinition(id: number, def: Omit<Definition, "version" | "updatedAt"> | null): number {
  const v = (one<{ def_version: number }>("SELECT def_version FROM tracks WHERE id = ?", id)?.def_version ?? 0) + 1;
  const stored: Definition | null = def ? { ...def, version: v, updatedAt: now() } : null;
  run("UPDATE tracks SET definition = ?, def_version = ? WHERE id = ?", stored ? JSON.stringify(stored) : null, v, id);
  return v;
}

export function createTrack(b: { name: string; notes?: string; definition?: Omit<Definition, "version" | "updatedAt"> | null; makeDefault?: boolean }): { id: number; version: number } {
  return tx(() => {
    if (one("SELECT 1 FROM tracks WHERE name = ?", b.name)) throw new TrackError("A track with that name already exists.", 409);
    const id = Number(run("INSERT INTO tracks (name, notes, created_at) VALUES (?, ?, ?)", b.name, b.notes ?? "", now()).lastInsertRowid);
    const version = b.definition ? writeDefinition(id, b.definition) : 0;
    if (b.makeDefault || getSettings().defaultTrackId == null) setSettings({ defaultTrackId: id });
    return { id, version };
  });
}

export function updateTrack(
  id: number,
  b: { name?: string; notes?: string; makeDefault?: boolean; definition?: Omit<Definition, "version" | "updatedAt"> | null },
): { version: number } {
  return tx(() => {
    const t = getTrackFull(id);
    if (!t) throw new TrackError("not found", 404);
    if (b.name !== undefined && b.name !== t.name) {
      if (one("SELECT 1 FROM tracks WHERE name = ? AND id != ?", b.name, id)) throw new TrackError("Another track already has that name.", 409);
      run("UPDATE tracks SET name = ? WHERE id = ?", b.name, id);
    }
    if (b.notes !== undefined) run("UPDATE tracks SET notes = ? WHERE id = ?", b.notes, id);
    if (b.makeDefault) setSettings({ defaultTrackId: id });
    const version = b.definition !== undefined ? writeDefinition(id, b.definition) : t.version;
    return { version };
  });
}

export function deleteTrack(id: number) {
  return tx(() => {
    if (!one("SELECT 1 FROM tracks WHERE id = ?", id)) throw new TrackError("not found", 404);
    const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE track_id = ?", id)!.n;
    if (n) throw new TrackError(`Move or delete its ${n} ${n === 1 ? "session" : "sessions"} first.`, 409);
    run("DELETE FROM tracks WHERE id = ?", id);
    const s = getSettings();
    if (s.defaultTrackId === id) {
      const next = one<{ id: number }>("SELECT id FROM tracks ORDER BY id LIMIT 1");
      setSettings({ defaultTrackId: next?.id ?? null });
    }
  });
}

/** Device sync: replaces the definition unless the app edited an older copy. */
export function putDeviceDefinition(id: number, def: Omit<Definition, "version" | "updatedAt">, baseVersion: number): { ok: true; version: number } | { ok: false; track: TrackFull } {
  return tx(() => {
    const t = getTrackFull(id);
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
export function retimeTrack(id: number, render: boolean): { queued: number; renders: number } {
  return tx(() => {
    const ids = all<{ id: string }>("SELECT id FROM sessions WHERE track_id = ? AND status != 'uploading'", id).map((r) => r.id);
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
export function retimeInfo(id: number) {
  const rows = all<{ id: string; duration_s: number | null }>("SELECT id, duration_s FROM sessions WHERE track_id = ?", id);
  const withVideo = rows.filter((r) => hasRawVideo(r.id));
  return { sessions: rows.length, withVideo: withVideo.length, videoSeconds: withVideo.reduce((a, r) => a + (r.duration_s ?? 0), 0) };
}

/** Re-assigns a session's track (null = no track) and re-times it. */
export function setSessionTrack(sid: string, trackId: number | null) {
  tx(() => {
    run("UPDATE sessions SET track_id = ?, track_set = 1, status = 'analyzing', updated_at = ? WHERE id = ?", trackId, now(), sid);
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
export function referenceLines(trackId: number, n = 5): RefLine[] {
  const rows = all<{ id: string; started_at: number | null; unit: string; data: string }>(
    `SELECT s.id, s.started_at, s.unit, tr.data FROM sessions s JOIN traces tr ON tr.session_id = s.id
     WHERE s.track_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT ?`,
    trackId,
    Math.max(1, Math.min(10, n)),
  );
  return rows.map((r, k) => {
    const tr = JSON.parse(r.data) as TraceData;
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
export function suggestPoints(trackId: number) {
  const rows = all<{ id: string }>("SELECT id FROM sessions WHERE track_id = ? ORDER BY COALESCE(started_at, created_at) DESC LIMIT 10", trackId);
  for (const r of rows) {
    const p = csvHeaderPoints(rawPath(r.id, "csv"));
    if (p) return { ...p, sessionId: r.id };
  }
  return null;
}

/* ---------------------------------------------------------------- which track a session is timed against */

/** For a worker claim: the session's track, else (unless the owner chose "none") the track named like the recording. */
export function claimTrack(sid: string): { id: number; name: string; definition: Definition | null } | null {
  const s = one<{ track_id: number | null; track_set: number }>("SELECT track_id, track_set FROM sessions WHERE id = ?", sid);
  if (!s) return null;
  let id = s.track_id;
  if (id == null && !s.track_set) id = nameMatch(sid)?.id ?? null;
  if (id == null) return null;
  const t = getTrackFull(id);
  return t ? { id: t.id, name: t.name, definition: t.definition } : null;
}

/** The existing track whose name TrackAddict put in the recording's name. */
export function nameMatch(sid: string): { id: number } | null {
  const f = one<{ name: string }>("SELECT name FROM files WHERE session_id = ? AND kind = 'csv'", sid);
  const track = parseName(f?.name ?? sid).track;
  return track ? (one<{ id: number }>("SELECT id FROM tracks WHERE name = ?", track) ?? null) : null;
}

export const PROXIMITY_M = 150;

/** A defined track whose finish point the driven line passes within PROXIMITY_M of. */
export function proximityTrack(trace: { lat?: unknown; lon?: unknown }): { id: number; name: string; definition: Definition } | null {
  const lat = Array.isArray(trace.lat) ? (trace.lat as number[]) : [];
  const lon = Array.isArray(trace.lon) ? (trace.lon as number[]) : [];
  if (!lat.length || lat.length !== lon.length) return null;
  let best: { id: number; name: string; definition: Definition; d: number } | null = null;
  for (const t of allTracksFull()) {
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
