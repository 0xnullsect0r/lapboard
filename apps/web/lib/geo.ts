import type { Trace } from "@/lib/data";

/** Equirectangular projection into a w×h box with padding, north up. */
export function projector(lat: number[], lon: number[], w: number, h: number, pad = 16) {
  const lat0 = (Math.min(...lat) + Math.max(...lat)) / 2;
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = lon.map((v) => v * kx);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...lat);
  const maxY = Math.max(...lat);
  const scale = Math.min((w - 2 * pad) / (maxX - minX || 1e-9), (h - 2 * pad) / (maxY - minY || 1e-9));
  const ox = (w - (maxX - minX) * scale) / 2;
  const oy = (h - (maxY - minY) * scale) / 2;
  return (la: number, lo: number): [number, number] => [ox + (lo * kx - minX) * scale, h - (oy + (la - minY) * scale)];
}

/** Indices of the trace that fall inside [t0, t1]. */
export function sliceIdx(tr: Trace, t0: number, t1: number): [number, number] {
  let a = 0;
  while (a < tr.t.length && tr.t[a] < t0) a++;
  let b = a;
  while (b < tr.t.length && tr.t[b] <= t1) b++;
  return [a, Math.max(a, b - 1)];
}

/** Linear interpolation of ys at x over increasing xs (clamped at the ends). */
function interp(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= x) lo = m;
    else hi = m;
  }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

/**
 * Speed against distance from launch for each drag run, from the session trace: from t0
 * (speed 0) until the run's distance. Speeds stay in the session unit.
 */
export function dragSeries(tr: Trace, runs: { run: number; t0S: number; distanceM: number }[], maxM = 450): { run: number; d: number[]; v: number[] }[] {
  const dist = cumulativeDistance(tr);
  return runs.map((r) => {
    const d0 = interp(tr.t, dist, r.t0S);
    const end = Math.min(r.distanceM, maxM);
    const d = [0];
    const v = [0];
    for (let i = 0; i < tr.t.length; i++) {
      if (tr.t[i] <= r.t0S) continue;
      const x = dist[i] - d0;
      if (x > end) break;
      d.push(+x.toFixed(1));
      v.push(tr.spd[i]);
    }
    return { run: r.run, d, v };
  });
}

/** Altitude against distance for the elevation chart, decimated to about n points. */
export function elevationSeries(tr: Trace, n = 600): { d: number[]; alt: number[] } | null {
  if (!tr.alt || tr.alt.length !== tr.t.length || tr.t.length < 2) return null;
  const dist = cumulativeDistance(tr);
  const step = Math.max(1, Math.floor(tr.t.length / n));
  const d: number[] = [];
  const alt: number[] = [];
  for (let i = 0; i < tr.t.length; i += step) {
    d.push(Math.round(dist[i]));
    alt.push(tr.alt[i]);
  }
  return { d, alt };
}

/** Distance in metres along the trace (computed if the worker didn't send it). */
export function cumulativeDistance(tr: Trace): number[] {
  if (tr.dist && tr.dist.length === tr.t.length) return tr.dist;
  const out = [0];
  for (let i = 1; i < tr.t.length; i++) {
    const dLat = ((tr.lat[i] - tr.lat[i - 1]) * Math.PI) / 180;
    const dLon = ((tr.lon[i] - tr.lon[i - 1]) * Math.PI) / 180;
    const m = Math.cos((tr.lat[i] * Math.PI) / 180);
    out.push(out[i - 1] + 6371000 * Math.hypot(dLat, dLon * m));
  }
  return out;
}

export interface LapSeries {
  num: number;
  time: number | null;
  d: number[]; // metres from the lap's start
  t: number[]; // seconds from the lap's start
  v: number[]; // speed in the session unit
}

/** Per-lap distance/time/speed series, decimated to ~n points, for the compare chart. */
export function lapSeries(tr: Trace, laps: { num: number; time_s: number | null; start_t: number; end_t: number | null }[], n = 600): LapSeries[] {
  const dist = cumulativeDistance(tr);
  return laps
    .filter((l) => l.num >= 1 && l.end_t != null)
    // a lap with no samples left in the trace (cut off by a share link's hideEnds) has no series
    .filter((l) => sliceIdx(tr, l.start_t, l.end_t!)[0] < tr.t.length)
    .map((l) => {
      const [a, b] = sliceIdx(tr, l.start_t, l.end_t!);
      const step = Math.max(1, Math.floor((b - a) / n));
      const d: number[] = [];
      const t: number[] = [];
      const v: number[] = [];
      for (let i = a; i <= b; i += step) {
        d.push(Math.round(dist[i] - dist[a]));
        t.push(+(tr.t[i] - l.start_t).toFixed(2));
        v.push(+tr.spd[i].toFixed(1));
      }
      return { num: l.num, time: l.time_s, d, t, v };
    });
}
