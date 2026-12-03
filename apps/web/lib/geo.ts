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
