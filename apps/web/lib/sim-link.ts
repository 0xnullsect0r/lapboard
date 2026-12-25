import "server-only";
import { all, now, one, run } from "@/lib/db";
import { layoutShape, sessionLaps, sessionTrace, trackLeaderboard, type Trace } from "@/lib/data";
import { setAutoLinker, simCenterline, simTrackOutline, type SimTrack } from "@/lib/sim";
import { fitSimilarity, type Similarity } from "@/lib/simfit";

/**
 * "This sim track is that real road" (docs/spec/sim.md, "Linking"). Per user. A geo-referenced
 * sim track (curated registry) links exactly ('georef', identity transform). Any other track links
 * by a fitted 2D similarity transform from its world x/z to the real track's local plane ('fit').
 */

export interface TrackLink {
  id: number;
  sim_track_id: number;
  track_id: number;
  track: string;
  method: "georef" | "fit";
  transform: string;
  residual_m: number | null;
  created_at: number;
}

export interface FitTransform extends Similarity {
  /** The real track's local plane origin (lat, lon) the similarity maps into (metres east/north). */
  lat0: number;
  lon0: number;
}

export const getLink = (uid: number, simTrackId: number) =>
  one<TrackLink>(
    "SELECT tl.*, t.name AS track FROM track_links tl JOIN tracks t ON t.id = tl.track_id AND t.user_id = tl.user_id WHERE tl.user_id = ? AND tl.sim_track_id = ?",
    uid,
    simTrackId,
  );

export const linksForTrack = (uid: number, trackId: number) =>
  all<{ sim_track_id: number; name: string; method: string }>(
    "SELECT tl.sim_track_id, st.name, tl.method FROM track_links tl JOIN sim_tracks st ON st.id = tl.sim_track_id WHERE tl.user_id = ? AND tl.track_id = ?",
    uid,
    trackId,
  );

export function unlink(uid: number, simTrackId: number): boolean {
  return Number(run("DELETE FROM track_links WHERE user_id = ? AND sim_track_id = ?", uid, simTrackId).changes) === 1;
}

/** The real track's reference line: its fastest lap (any layout), else its newest drive. */
export function realLine(uid: number, trackId: number): { lat: number[]; lon: number[]; trace: Trace; range?: [number, number] } | null {
  const best = trackLeaderboard(uid, trackId, 1)[0];
  if (best) {
    const lap = sessionLaps(uid, best.session_id).find((l) => l.num === best.num);
    const tr = sessionTrace(uid, best.session_id);
    if (tr && lap?.end_t != null) return { ...slice(tr, lap.start_t, lap.end_t), trace: tr, range: [lap.start_t, lap.end_t] };
  }
  const s = one<{ id: string; layout_id: number | null }>(
    "SELECT s.id, s.layout_id FROM sessions s JOIN traces t ON t.session_id = s.id WHERE s.track_id = ? AND s.user_id = ? AND s.kind = 'real' ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT 1",
    trackId,
    uid,
  );
  if (s?.layout_id) {
    const sh = layoutShape(uid, s.layout_id);
    if (sh) return { ...slice(sh.trace, sh.start, sh.end), trace: sh.trace, range: [sh.start, sh.end] };
  }
  const tr = s ? sessionTrace(uid, s.id) : null;
  return tr ? { lat: tr.lat, lon: tr.lon, trace: tr } : null;
}

function slice(tr: Trace, a: number, b: number) {
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < tr.t.length; i++) {
    if (tr.t[i] >= a && tr.t[i] <= b) {
      lat.push(tr.lat[i]);
      lon.push(tr.lon[i]);
    }
  }
  return { lat, lon };
}

const R = 6371000;
/** Median distance (m) from `n` points spread along line A to the nearest point of line B. */
export function medianGap(a: { lat: number[]; lon: number[] }, b: { lat: number[]; lon: number[] }, n = 150): number {
  if (!a.lat.length || !b.lat.length) return Infinity;
  const k = Math.cos((b.lat[0] * Math.PI) / 180);
  const step = Math.max(1, Math.floor(b.lat.length / 4000));
  const bx: number[] = [];
  const by: number[] = [];
  for (let i = 0; i < b.lat.length; i += step) {
    bx.push((b.lon[i] * Math.PI * R * k) / 180);
    by.push((b.lat[i] * Math.PI * R) / 180);
  }
  const gaps: number[] = [];
  const every = Math.max(1, Math.floor(a.lat.length / n));
  for (let i = 0; i < a.lat.length; i += every) {
    const x = (a.lon[i] * Math.PI * R * k) / 180;
    const y = (a.lat[i] * Math.PI * R) / 180;
    let m = Infinity;
    for (let j = 0; j < bx.length; j++) {
      const d = (bx[j] - x) ** 2 + (by[j] - y) ** 2;
      if (d < m) m = d;
    }
    gaps.push(Math.sqrt(m));
  }
  gaps.sort((p, q) => p - q);
  return gaps[gaps.length >> 1];
}

/** For a geo-referenced sim track: the user's real track that is the same road (median gap under 40 m). */
export function matchingRealTrack(uid: number, simTrackId: number): { id: number; name: string; gap: number } | null {
  const st = one<SimTrack>("SELECT * FROM sim_tracks WHERE id = ?", simTrackId);
  if (!st?.georef) return null;
  const sim = simTrackOutline(uid, simTrackId);
  if (!sim) return null;
  const simLine = sim.range ? slice(sim.trace, sim.range[0], sim.range[1]) : { lat: sim.trace.lat, lon: sim.trace.lon };
  let best: { id: number; name: string; gap: number } | null = null;
  for (const t of all<{ id: number; name: string }>("SELECT id, name FROM tracks WHERE user_id = ?", uid)) {
    const real = realLine(uid, t.id);
    if (!real) continue;
    const gap = medianGap(simLine, real);
    if (gap < 40 && (!best || gap < best.gap)) best = { id: t.id, name: t.name, gap };
  }
  return best;
}

/** Links a geo-referenced sim track to the user's real track: exact, identity transform. */
export function linkGeoref(uid: number, simTrackId: number, trackId: number): TrackLink | { error: string } {
  const st = one<SimTrack>("SELECT * FROM sim_tracks WHERE id = ?", simTrackId);
  if (!st) return { error: "No such sim track." };
  if (!st.georef) return { error: "This sim track isn't geo-referenced: link it by fitting instead." };
  if (!one("SELECT 1 AS x FROM tracks WHERE id = ? AND user_id = ?", trackId, uid)) return { error: "No such track." };
  const sim = simTrackOutline(uid, simTrackId);
  const real = realLine(uid, trackId);
  const residual = sim && real ? medianGap(sim.range ? slice(sim.trace, sim.range[0], sim.range[1]) : sim.trace, real) : null;
  run(
    `INSERT INTO track_links (user_id, sim_track_id, track_id, method, transform, residual_m, created_at) VALUES (?, ?, ?, 'georef', '{}', ?, ?)
     ON CONFLICT(user_id, sim_track_id) DO UPDATE SET track_id = excluded.track_id, method = 'georef', transform = '{}', residual_m = excluded.residual_m, created_at = excluded.created_at`,
    uid,
    simTrackId,
    trackId,
    residual != null && Number.isFinite(residual) ? Math.round(residual * 10) / 10 : null,
    now(),
  );
  return getLink(uid, simTrackId)!;
}

/**
 * The sim line a fit link matches to the real road: the track's own centerline (AC's AI line, sent
 * by the companion) when stored, else this user's fastest valid lap (or newest drive) in world x/z.
 */
export function simFitLine(uid: number, simTrackId: number): { x: number[]; z: number[]; source: "centerline" | "lap" } | null {
  // Only for a track the user has driven (the centerline itself is shared game content).
  const sim = simTrackOutline(uid, simTrackId);
  if (!sim) return null;
  const c = simCenterline(simTrackId);
  if (c) return { x: c.x, z: c.z, source: "centerline" };
  const tr = sim.trace as Trace & { x?: number[]; z?: number[] };
  if (!tr.x || !tr.z) return null;
  const x: number[] = [];
  const z: number[] = [];
  for (let i = 0; i < tr.t.length; i++) {
    if (!sim.range || (tr.t[i] >= sim.range[0] && tr.t[i] <= sim.range[1])) {
      x.push(tr.x[i]);
      z.push(tr.z[i]);
    }
  }
  return { x, z, source: "lap" };
}

/**
 * Links any sim track by fitting: the sim's centerline (or best lap) (world x/z) is matched to the real track's line
 * with a 2D similarity (rotation, uniform scale, translation, optional mirror never), ICP refined from
 * the two start points and directions. `marks` (optional) are the user's start/finish on both maps.
 */
export function linkFit(
  uid: number,
  simTrackId: number,
  trackId: number,
  marks?: { sim: [number, number]; real: [number, number] },
): TrackLink | { error: string; residual?: number } {
  if (!one("SELECT 1 AS x FROM tracks WHERE id = ? AND user_id = ?", trackId, uid)) return { error: "No such track." };
  const line = simFitLine(uid, simTrackId);
  if (!line) return { error: "Drive a full lap of this sim track first." };
  const real = realLine(uid, trackId);
  if (!real || real.lat.length < 10) return { error: "That real track has no driven line yet." };
  const { x: xs, z: zs } = line;
  const lat0 = real.lat[0];
  const lon0 = real.lon[0];
  const k = Math.cos((lat0 * Math.PI) / 180);
  const rx = real.lon.map((v) => ((v - lon0) * Math.PI * R * k) / 180);
  const ry = real.lat.map((v) => ((v - lat0) * Math.PI * R) / 180);
  // sim plane: east = x, north = -z
  const sx = xs;
  const sy = zs.map((z) => -z);
  const m = marks
    ? { src: [marks.sim[0], -marks.sim[1]] as [number, number], dst: [((marks.real[1] - lon0) * Math.PI * R * k) / 180, ((marks.real[0] - lat0) * Math.PI * R) / 180] as [number, number] }
    : undefined;
  const fit = fitSimilarity({ x: sx, y: sy }, { x: rx, y: ry }, m);
  const t: FitTransform = { ...fit, lat0, lon0 };
  run(
    `INSERT INTO track_links (user_id, sim_track_id, track_id, method, transform, residual_m, created_at) VALUES (?, ?, ?, 'fit', ?, ?, ?)
     ON CONFLICT(user_id, sim_track_id) DO UPDATE SET track_id = excluded.track_id, method = 'fit', transform = excluded.transform, residual_m = excluded.residual_m, created_at = excluded.created_at`,
    uid,
    simTrackId,
    trackId,
    JSON.stringify(t),
    Math.round(fit.residual * 10) / 10,
    now(),
  );
  return getLink(uid, simTrackId)!;
}

/** World (x, z) -> [lat, lon] through a fit link's transform. */
export function fitToGeo(t: FitTransform, x: number, z: number): [number, number] {
  const e = t.s * (t.cos * x - t.sin * -z) + t.tx;
  const n = t.s * (t.sin * x + t.cos * -z) + t.ty;
  const k = Math.cos((t.lat0 * Math.PI) / 180);
  return [t.lat0 + (n * 180) / (Math.PI * R), t.lon0 + (e * 180) / (Math.PI * R * k)];
}

/**
 * A sim trace with real coordinates for comparing: geo-referenced traces already have them;
 * a fit link gives them through its transform. null when neither (not linked, no world x/z).
 */
export function geoTrace(tr: Trace & { x?: number[]; z?: number[]; geo?: boolean }, link: TrackLink | null | undefined): Trace | null {
  if (tr.geo) return tr;
  if (!link || link.method !== "fit" || !tr.x || !tr.z) return null;
  const t = JSON.parse(link.transform) as FitTransform;
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < tr.x.length; i++) {
    const [a, b] = fitToGeo(t, tr.x[i], tr.z[i]);
    lat.push(a);
    lon.push(b);
  }
  return { ...tr, lat, lon };
}

export interface LinkPanelData {
  link: TrackLink | null;
  georef: boolean;
  tracks: { id: number; name: string }[];
  suggested: { id: number; name: string; gap: number } | null;
}

export function linkPanelData(uid: number, simTrackId: number): LinkPanelData {
  const st = one<{ georef: string | null }>("SELECT georef FROM sim_tracks WHERE id = ?", simTrackId);
  const link = getLink(uid, simTrackId) ?? null;
  return {
    link,
    georef: !!st?.georef,
    tracks: all<{ id: number; name: string }>("SELECT id, name FROM tracks WHERE user_id = ? ORDER BY name", uid),
    suggested: !link && st?.georef ? matchingRealTrack(uid, simTrackId) : null,
  };
}

// Driving a geo-referenced course auto-links it for a user who has the matching real track.
setAutoLinker((uid, simTrackId) => {
  if (getLink(uid, simTrackId)) return;
  const m = matchingRealTrack(uid, simTrackId);
  if (m) linkGeoref(uid, simTrackId, m.id);
});
