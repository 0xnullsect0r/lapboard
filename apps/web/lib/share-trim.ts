/**
 * "Hide the first and last 500 m" for share links (docs/spec/accounts.md, "Sharing"): the start
 * and end of a drive are usually somewhere private (home, a friend's drive), so a link with
 * hideEnds never serves those points. Done on the server, on the data itself, before anything
 * (maps, replay lines, compare charts) is derived from it. Pure: no server imports.
 */
import type { Trace } from "@/lib/data";

export const HIDE_M = 500;

const R = 6371000;
/** Metres between two fixes (equirectangular; fine at these distances). */
export function stepM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const m = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return R * Math.hypot(dLat, dLon * m);
}

/** Distance along the path at each point. */
export function pathDistance(lat: number[], lon: number[]): number[] {
  const out = lat.length ? [0] : [];
  for (let i = 1; i < lat.length; i++) out.push(out[i - 1] + stepM(lat[i - 1], lon[i - 1], lat[i], lon[i]));
  return out;
}

/** Indices kept: at least `m` metres along the path from the first point and from the last. */
export function keptRange(lat: number[], lon: number[], m = HIDE_M): [number, number] | null {
  const d = pathDistance(lat, lon);
  if (!d.length) return null;
  const total = d[d.length - 1];
  let a = 0;
  while (a < d.length && d[a] < m) a++;
  let b = d.length - 1;
  while (b >= 0 && total - d[b] < m) b--;
  return a <= b ? [a, b] : null;
}

/**
 * The trace without its first and last `m` metres. Every per-sample array is cut the same way;
 * times stay session times, so laps still find their samples. Too short a drive: nothing is left.
 */
export function trimTrace(tr: Trace, m = HIDE_M): Trace {
  const n = tr.t.length;
  const r = keptRange(tr.lat, tr.lon, m);
  const out: Record<string, unknown> = { ...tr };
  for (const [k, v] of Object.entries(tr)) {
    if (Array.isArray(v) && v.length === n) out[k] = r ? v.slice(r[0], r[1] + 1) : [];
  }
  return out as unknown as Trace;
}

/** [lat, lon] points (a planned route) without the first and last `m` metres. */
export function trimLatLon<T extends [number, number] | readonly [number, number]>(pts: T[], m = HIDE_M): T[] {
  const r = keptRange(
    pts.map((p) => p[0]),
    pts.map((p) => p[1]),
    m,
  );
  return r ? pts.slice(r[0], r[1] + 1) : [];
}

/** Live fixes are [utcMs, lat, lon, …]. Drops the first `m` metres, and the last `m` once the drive ended. */
export function trimLivePoints<P extends readonly [number, number, number, ...unknown[]]>(pts: P[], ended: boolean, m = HIDE_M): P[] {
  const d = pathDistance(
    pts.map((p) => p[1]),
    pts.map((p) => p[2]),
  );
  if (!d.length) return [];
  const total = d[d.length - 1];
  return pts.filter((_, i) => d[i] >= m && (!ended || total - d[i] >= m));
}

/** For a stream of live fixes: passes nothing until the car has gone `m` metres from the first fix seen. */
export function liveStartGate<P extends readonly [number, number, number, ...unknown[]]>(m = HIDE_M) {
  let last: P | null = null;
  let odo = 0;
  return (pts: P[]): P[] => {
    const out: P[] = [];
    for (const p of pts) {
      if (last) odo += stepM(last[1], last[2], p[1], p[2]);
      last = p;
      if (odo >= m) out.push(p);
    }
    return out;
  };
}
