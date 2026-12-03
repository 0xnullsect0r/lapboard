/**
 * Corner analysis for the session page's speed map (docs/spec/website.md, "Speed map and corners").
 *
 * Pure functions over a lap's trace samples, so they run on the server (the page) and in tests.
 * Corners are found once, on a reference lap (the best one), from how fast the heading turns per
 * metre; every other lap is mapped onto them by position along the road, so C4 is the same bend on
 * every lap and every session of the track. All speeds here are m/s, distances metres, times seconds.
 */
import type { Trace } from "@/lib/data";
import { cumulativeDistance, sliceIdx } from "@/lib/geo";

export const G = 9.80665;
/** Longitudinal acceleration (g) beyond which the line counts as braking / accelerating. */
export const ACCEL_G = 0.1;

/** One lap's samples, distance and time from the lap's start. */
export interface LapLine {
  key: string;
  num: number;
  label: string;
  time: number | null;
  t: number[];
  d: number[];
  lat: number[];
  lon: number[];
  /** m/s */
  v: number[];
  /** degrees, + = right side down; only from the Lapboard app's CSVs */
  roll?: number[];
}

const toMs = (unit: string) => (unit === "MPH" ? 0.44704 : 1 / 3.6);

/** A lap's samples out of the session trace, speeds in m/s. Null when it has too few points. */
export function lapLine(tr: Trace, lap: { num: number; time_s: number | null; start_t: number; end_t: number | null }, unit: string, key = String(lap.num), label = `Lap ${lap.num}`): LapLine | null {
  if (lap.end_t == null) return null;
  const [a, b] = sliceIdx(tr, lap.start_t, lap.end_t);
  if (b - a < 4) return null;
  const dist = cumulativeDistance(tr);
  const k = toMs(unit);
  const roll = tr.roll && tr.roll.length === tr.t.length && tr.roll.some((r) => r !== 0) ? tr.roll : undefined;
  const line: LapLine = { key, num: lap.num, label, time: lap.time_s, t: [], d: [], lat: [], lon: [], v: [] };
  if (roll) line.roll = [];
  for (let i = a; i <= b; i++) {
    line.t.push(+(tr.t[i] - lap.start_t).toFixed(2));
    line.d.push(+(dist[i] - dist[a]).toFixed(1));
    line.lat.push(tr.lat[i]);
    line.lon.push(tr.lon[i]);
    line.v.push(+(Math.max(0, tr.spd[i]) * k).toFixed(2));
    if (roll) line.roll!.push(roll[i]);
  }
  return line;
}

/* ---------------------------------------------------------------- small numeric helpers */

/** Index of the last element <= x in an increasing array (0 if x is before the start). */
function floorIdx(xs: number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  if (x >= xs[hi]) return hi;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= x) lo = m;
    else hi = m;
  }
  return lo;
}

/** Linear interpolation of ys at x over non-decreasing xs, clamped at the ends. */
export function interpAt(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return NaN;
  if (x <= xs[0]) return ys[0];
  const n = xs.length - 1;
  if (x >= xs[n]) return ys[n];
  const i = floorIdx(xs, x);
  const span = xs[i + 1] - xs[i];
  return span > 0 ? ys[i] + ((x - xs[i]) / span) * (ys[i + 1] - ys[i]) : ys[i];
}

/** Centred moving average over ±h samples (the window shrinks at the ends). */
function smooth(a: number[], h: number): number[] {
  if (h < 1) return a.slice();
  const n = a.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - h);
    const hi = Math.min(n - 1, i + h);
    out[i] = (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
  }
  return out;
}

/** Equirectangular metres about an origin, good to centimetres over a few kilometres. */
export interface Origin {
  lat0: number;
  lon0: number;
  kx: number;
}
export const originOf = (l: LapLine): Origin => {
  const lat0 = l.lat.reduce((s, x) => s + x, 0) / l.lat.length;
  return { lat0, lon0: l.lon[0], kx: Math.cos((lat0 * Math.PI) / 180) };
};
const M_PER_DEG = 111320;

/* ---------------------------------------------------------------- distance grid */

/** A lap resampled every `step` metres: position, heading, speed, time, acceleration. */
export interface Grid {
  step: number;
  n: number;
  s: number[];
  x: number[];
  y: number[];
  t: number[];
  v: number[];
  /** heading, radians, CCW from east, unwrapped */
  hd: number[];
  /** heading change, degrees per metre (+ = turning left) */
  rate: number[];
  /** longitudinal acceleration, g */
  acc: number[];
}

export const GRID_STEP = 2;

export function toGrid(l: LapLine, o: Origin, step = GRID_STEP): Grid {
  const total = l.d[l.d.length - 1];
  const n = Math.max(2, Math.floor(total / step) + 1);
  const s: number[] = [];
  const x0: number[] = [];
  const y0: number[] = [];
  const t: number[] = [];
  const v0: number[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const sk = k * step;
    while (j < l.d.length - 2 && l.d[j + 1] <= sk) j++;
    // the last sample at or before sk, then interpolate towards the next one that moved
    let j2 = j + 1;
    while (j2 < l.d.length - 1 && l.d[j2] <= l.d[j]) j2++;
    const span = l.d[j2] - l.d[j];
    const f = span > 0 ? Math.min(1, Math.max(0, (sk - l.d[j]) / span)) : 0;
    const lat = l.lat[j] + f * (l.lat[j2] - l.lat[j]);
    const lon = l.lon[j] + f * (l.lon[j2] - l.lon[j]);
    s.push(sk);
    x0.push((lon - o.lon0) * o.kx * M_PER_DEG);
    y0.push((lat - o.lat0) * M_PER_DEG);
    t.push(l.t[j] + f * (l.t[j2] - l.t[j]));
    v0.push(l.v[j] + f * (l.v[j2] - l.v[j]));
  }
  const h = (m: number) => Math.max(1, Math.round(m / step));
  const x = smooth(x0, h(3));
  const y = smooth(y0, h(3));
  // heading from points ±5 m away, unwrapped
  const k5 = h(5);
  const hd: number[] = [];
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - k5);
    const b = Math.min(n - 1, i + k5);
    let th = Math.atan2(y[b] - y[a], x[b] - x[a]);
    if (i > 0) {
      while (th - prev > Math.PI) th -= 2 * Math.PI;
      while (th - prev < -Math.PI) th += 2 * Math.PI;
    }
    hd.push(th);
    prev = th;
  }
  const rate0: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - k5);
    const b = Math.min(n - 1, i + k5);
    rate0.push(b > a ? (((hd[b] - hd[a]) / (s[b] - s[a])) * 180) / Math.PI : 0);
  }
  const rate = smooth(rate0, h(8));
  // a = v dv/ds, from speed smoothed over ±6 m
  const v = smooth(v0, h(6));
  const k3 = h(3);
  const acc0: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - k3);
    const b = Math.min(n - 1, i + k3);
    acc0.push(b > a ? (v[i] * (v[b] - v[a])) / (s[b] - s[a]) / G : 0);
  }
  return { step, n, s, x, y, t, v, hd, rate, acc: smooth(acc0, h(4)) };
}

const gIdx = (g: Grid, s: number) => Math.max(0, Math.min(g.n - 1, Math.round(s / g.step)));
const gAt = (g: Grid, arr: number[], s: number) => interpAt(g.s, arr, s);

/* ---------------------------------------------------------------- corner detection */

export interface CornerOptions {
  /** heading change rate (°/m) a bend must reach: 0.3 °/m is a 190 m radius */
  peakRate: number;
  /** rate at which a bend starts and ends (hysteresis) */
  edgeRate: number;
  /** same-direction bends closer than this merge into one corner (m) */
  mergeGap: number;
  /** total heading change for a corner (degrees) */
  minAngle: number;
}
export const CORNER_DEFAULTS: CornerOptions = { peakRate: 0.3, edgeRate: 0.12, mergeGap: 40, minAngle: 25 };

/** A corner, found on the reference lap. Distances are along the reference lap. */
export interface Corner {
  n: number;
  dir: "left" | "right";
  /** total heading change, degrees */
  angle: number;
  /** start of the corner window: before the reference lap's braking, after the previous corner */
  from: number;
  turnIn: number;
  /** tightest point of the bend (largest heading change rate) */
  apex: number;
  turnOut: number;
  /** end of the corner window: a little past turn-out, before the next corner */
  to: number;
  lat: number;
  lon: number;
  /** unit vector (east, north) from the apex towards the outside of the bend, for label placement */
  out: [number, number];
}

/** Bends of a gridded lap: [startIdx, endIdx, sign] with hysteresis, merged, filtered by angle. */
function bends(g: Grid, o: CornerOptions): { a: number; b: number; peak: number; sign: 1 | -1 }[] {
  const runs: { a: number; b: number; peak: number; sign: 1 | -1 }[] = [];
  let i = 0;
  while (i < g.n) {
    if (Math.abs(g.rate[i]) < o.peakRate) {
      i++;
      continue;
    }
    const sign = g.rate[i] > 0 ? 1 : -1;
    let a = i;
    while (a > 0 && g.rate[a - 1] * sign >= o.edgeRate) a--;
    let b = i;
    while (b < g.n - 1 && g.rate[b + 1] * sign >= o.edgeRate) b++;
    let peak = a;
    for (let k = a; k <= b; k++) if (g.rate[k] * sign > g.rate[peak] * sign) peak = k;
    const last = runs[runs.length - 1];
    if (last && last.sign === sign && (a - last.b) * g.step <= o.mergeGap) {
      last.b = b;
      if (g.rate[peak] * sign > g.rate[last.peak] * sign) last.peak = peak;
    } else if (!last || a > last.b) {
      runs.push({ a, b, peak, sign });
    }
    i = b + 1;
  }
  return runs.filter((r) => (Math.abs(g.hd[r.b] - g.hd[r.a]) * 180) / Math.PI >= o.minAngle);
}

/** How far before turn-in the braking for a corner may start (m). */
const APPROACH_MAX = 250;
/** A braking zone shorter than this is noise (m). */
const BRAKE_MIN = 10;
/** Gaps in a braking zone up to this long don't split it (m). */
const BRAKE_GAP = 8;

/** The braking zone that ends nearest before `upTo`, not starting before `lo` (indices). */
function findBraking(g: Grid, lo: number, upTo: number): { a: number; b: number } | null {
  const thr = -ACCEL_G;
  let i = Math.min(upTo, g.n - 1);
  while (i >= lo && g.acc[i] > thr) i--;
  if (i < lo) return null;
  const b = i;
  let a = i;
  const gap = Math.round(BRAKE_GAP / g.step);
  let k = i;
  while (k > lo) {
    k--;
    if (g.acc[k] <= thr) a = k;
    else if (a - k > gap) break;
  }
  if ((b - a) * g.step < BRAKE_MIN) {
    // too short: look further back for a real zone
    return a - 1 > lo ? findBraking(g, lo, a - 1) : null;
  }
  return { a, b };
}

/** Find the corners of a (reference) lap. */
export function detectCorners(ref: LapLine, opts: Partial<CornerOptions> = {}, o = originOf(ref)): Corner[] {
  const op = { ...CORNER_DEFAULTS, ...opts };
  const g = toGrid(ref, o);
  const bs = bends(g, op);
  const total = g.s[g.n - 1];
  const res: Corner[] = [];
  for (let i = 0; i < bs.length; i++) {
    const r = bs[i];
    const turnIn = g.s[r.a];
    const turnOut = g.s[r.b];
    const nextIn = i + 1 < bs.length ? g.s[bs[i + 1].a] : total;
    const to = Math.min(turnOut + 40, nextIn, total);
    const prevTo = res.length ? res[res.length - 1].to : 0;
    const prevOut = i > 0 ? g.s[bs[i - 1].b] : 0;
    // the window opens a little before the reference lap's braking for this corner
    const apexV = minIdx(g.v, gIdx(g, turnIn - 20), gIdx(g, turnOut + 10));
    const brake = findBraking(g, gIdx(g, Math.max(prevOut, turnIn - APPROACH_MAX)), apexV);
    const open = Math.min(brake ? g.s[brake.a] - 10 : turnIn - 30, turnIn - 30);
    const from = Math.max(prevTo, open, 0);
    const p = r.peak;
    const pt = pointAt(ref, g.s[p]);
    // outside of the bend: right of travel for a left turn, left for a right turn
    const th = g.hd[p];
    const out: [number, number] = r.sign > 0 ? [Math.sin(th), -Math.cos(th)] : [-Math.sin(th), Math.cos(th)];
    res.push({
      n: res.length + 1,
      dir: r.sign > 0 ? "left" : "right",
      angle: Math.round((Math.abs(g.hd[r.b] - g.hd[r.a]) * 180) / Math.PI),
      from: +from.toFixed(1),
      turnIn,
      apex: g.s[p],
      turnOut,
      to: +to.toFixed(1),
      lat: pt.lat,
      lon: pt.lon,
      out: [+out[0].toFixed(3), +out[1].toFixed(3)],
    });
  }
  return res;
}

function minIdx(a: number[], lo: number, hi: number): number {
  let m = lo;
  for (let i = lo; i <= hi && i < a.length; i++) if (a[i] < a[m]) m = i;
  return m;
}

/** Position, time and speed of a lap at a distance along it. */
export function pointAt(l: LapLine, d: number): { lat: number; lon: number; t: number; v: number } {
  return { lat: interpAt(l.d, l.lat, d), lon: interpAt(l.d, l.lon, d), t: interpAt(l.d, l.t, d), v: interpAt(l.d, l.v, d) };
}

/* ---------------------------------------------------------------- mapping corners onto other laps */

/** Off-line tolerance when matching a reference point on another lap (m). */
const MAP_MAX_OFF = 30;
/** Direction of travel must agree within this (degrees), so a parallel road the other way doesn't match. */
const MAP_MAX_HEADING = 60;

/**
 * The distance on lap grid `g` that corresponds to reference point (x, y, heading), searching
 * forward from `after`: the closest point of the first stretch that passes within MAP_MAX_OFF
 * going the same way. Null if the lap never does (a detour, or it ended early).
 */
export function mapPoint(g: Grid, x: number, y: number, hd: number, after: number): number | null {
  const lim2 = MAP_MAX_OFF * MAP_MAX_OFF;
  let best = -1;
  let bestD = Infinity;
  for (let i = Math.max(0, gIdx(g, after)); i < g.n; i++) {
    const d2 = (g.x[i] - x) ** 2 + (g.y[i] - y) ** 2;
    let dh = Math.abs(g.hd[i] - hd) % (2 * Math.PI);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    const ok = d2 <= lim2 && (dh * 180) / Math.PI <= MAP_MAX_HEADING;
    if (ok && d2 < bestD) {
      best = i;
      bestD = d2;
    } else if (best >= 0 && !ok) break; // left the matching stretch
  }
  return best >= 0 ? g.s[best] : null;
}

/** A corner as one lap drove it. Distances are along that lap. Null fields: not available. */
export interface CornerRun {
  from: number;
  to: number;
  turnIn: number;
  turnOut: number;
  /** speed where braking started, or at the start of the corner window when there was none */
  entry: number;
  entryAt: number;
  brake: { start: number; end: number; dist: number; time: number; peakG: number } | null;
  min: number;
  minAt: number;
  exit: number;
  /** seconds from window start to window end */
  time: number;
}

/** Map each corner onto a lap and measure it there. A null entry: the lap didn't drive that corner. */
export function measureCorners(ref: LapLine, corners: Corner[], lap: LapLine, o = originOf(ref)): (CornerRun | null)[] {
  const gr = toGrid(ref, o);
  const g = lap === ref ? gr : toGrid(lap, o);
  const at = (s: number) => {
    const i = gIdx(gr, s);
    return { x: gr.x[i], y: gr.y[i], hd: gr.hd[i] };
  };
  let after = 0;
  let prevOut = 0;
  return corners.map((c) => {
    const keys = [c.from, c.turnIn, c.turnOut, c.to];
    const m: number[] = [];
    let cursor = Math.max(0, after - 20);
    for (const k of keys) {
      if (lap === ref) {
        m.push(k);
        continue;
      }
      const p = at(k);
      const s = mapPoint(g, p.x, p.y, p.hd, cursor);
      if (s == null) return null;
      m.push(s);
      cursor = s;
    }
    const [from, turnIn, turnOut, to] = m;
    if (!(to > from)) return null;
    after = to;
    const mi = minIdx(g.v, gIdx(g, Math.max(from, turnIn - 20)), gIdx(g, Math.min(to, turnOut + 10)));
    const br = findBraking(g, gIdx(g, Math.max(prevOut, turnIn - APPROACH_MAX)), mi);
    prevOut = turnOut;
    let brake: CornerRun["brake"] = null;
    if (br) {
      let peak = 0;
      for (let i = br.a; i <= br.b; i++) peak = Math.min(peak, g.acc[i]);
      brake = { start: g.s[br.a], end: g.s[br.b], dist: g.s[br.b] - g.s[br.a], time: g.t[br.b] - g.t[br.a], peakG: -peak };
    }
    const entryAt = brake ? brake.start : from;
    return {
      from,
      to,
      turnIn,
      turnOut,
      entry: gAt(g, g.v, entryAt),
      entryAt,
      brake,
      min: g.v[mi],
      minAt: g.s[mi],
      exit: gAt(g, g.v, to),
      time: gAt(g, g.t, to) - gAt(g, g.t, from),
    };
  });
}

/* ---------------------------------------------------------------- per-sample values for the map */

/** Longitudinal acceleration (g) at each sample, from the speed's time derivative. */
export function longAccel(l: LapLine): number[] {
  const n = l.t.length;
  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    let a = i;
    let b = i;
    // ±0.5 s around the sample
    while (a > 0 && l.t[i] - l.t[a - 1] <= 0.5) a--;
    while (b < n - 1 && l.t[b + 1] - l.t[i] <= 0.5) b++;
    raw.push(b > a && l.t[b] > l.t[a] ? (l.v[b] - l.v[a]) / (l.t[b] - l.t[a]) / G : 0);
  }
  return smooth(raw, 1);
}

/**
 * Time gained or lost against `best` at distance d of `l`, matching by share of the lap (so a
 * 0.5 % difference in measured lap length doesn't pile up into seconds by the finish).
 */
export function deltaAt(l: LapLine, best: LapLine, d: number): number {
  const L = l.d[l.d.length - 1] || 1;
  const B = best.d[best.d.length - 1] || 1;
  return interpAt(l.d, l.t, d) - interpAt(best.d, best.t, (d / L) * B);
}

/** Median distance between samples (m): a coarse trace gets a note on the page. */
export function sampleSpacing(l: LapLine): number {
  const gaps: number[] = [];
  for (let i = 1; i < l.d.length; i++) if (l.v[i] > 3) gaps.push(l.d[i] - l.d[i - 1]);
  if (!gaps.length) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/* ---------------------------------------------------------------- everything the session page needs */

export interface LapAnalysis {
  lines: LapLine[];
  /** the lap corners were found on, and every delta is against */
  bestKey: string;
  corners: Corner[];
  /** corner runs per line key, in corner order */
  runs: Record<string, (CornerRun | null)[]>;
  /** median metres between trace samples on the best lap */
  spacing: number;
}

/** Find corners on `bestKey`'s lap and measure every lap on them. */
export function analyseLaps(lines: LapLine[], bestKey: string, opts: Partial<CornerOptions> = {}): LapAnalysis | null {
  const best = lines.find((l) => l.key === bestKey);
  if (!best) return null;
  const o = originOf(best);
  const corners = detectCorners(best, opts, o);
  const runs: Record<string, (CornerRun | null)[]> = {};
  for (const l of lines) runs[l.key] = measureCorners(best, corners, l, o);
  return { lines, bestKey, corners, runs, spacing: sampleSpacing(best) };
}
