/**
 * Corner analysis for the session page's speed map (docs/spec/website.md, "Speed map and corners").
 *
 * Pure functions over a lap's trace samples, so they run on the server (the page) and in tests.
 * Corners are found once, on a reference lap (the best one), from how fast the heading turns per
 * metre; every other lap is mapped onto them by position along the road, so C4 is the same bend on
 * every lap and every session of the track. When the track has a planned route its corners are used
 * instead (analyseLapsOnRoute). All speeds here are m/s, distances metres, times seconds.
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
  /** feet, as the trace has it (the replay's altitude readout and elevation chart) */
  alt?: number[];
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
  const alt = tr.alt && tr.alt.length === tr.t.length ? tr.alt : undefined;
  if (alt) line.alt = [];
  for (let i = a; i <= b; i++) {
    line.t.push(+(tr.t[i] - lap.start_t).toFixed(2));
    line.d.push(+(dist[i] - dist[a]).toFixed(1));
    line.lat.push(tr.lat[i]);
    line.lon.push(tr.lon[i]);
    line.v.push(+(Math.max(0, tr.spd[i]) * k).toFixed(2));
    if (roll) line.roll!.push(roll[i]);
    if (alt) line.alt!.push(alt[i]);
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
  /** rally grade 1 (hairpin) … 6 (flat): corners from the track's route only */
  grade?: number;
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
    const run = measureSpan(g, m, prevOut);
    if (!run) return null;
    after = run.to;
    prevOut = run.turnOut;
    return run;
  });
}

/**
 * Measure one corner on lap grid `g` between its mapped distances [from, turnIn, turnOut, to].
 * `prevOut` is the previous corner's turn-out on this lap (the braking search stops there).
 */
function measureSpan(g: Grid, m: number[], prevOut: number): CornerRun | null {
  const [from, turnIn, turnOut, to] = m;
  if (!(to > from)) return null;
  const mi = minIdx(g.v, gIdx(g, Math.max(from, turnIn - 20)), gIdx(g, Math.min(to, turnOut + 10)));
  const br = findBraking(g, gIdx(g, Math.max(prevOut, turnIn - APPROACH_MAX)), mi);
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
}

/* ---------------------------------------------------------------- corners from the track's route */

/** The parts of a planned route (lib/routes.ts) the corner analysis uses. */
export interface RouteRef {
  points: [number, number][];
  corners: { n: number; distM: number; startM: number; endM: number; dir: "L" | "R"; grade: number; apex: [number, number] }[];
}

/** A route in an analysis origin's metres: positions, distance along it, unwrapped segment headings. */
export interface RouteXY {
  x: number[];
  y: number[];
  s: number[];
  /** heading of segment i (point i to i + 1), radians CCW from east, unwrapped */
  hd: number[];
  L: number;
}

export function routeXY(points: [number, number][], o: Origin): RouteXY {
  const x: number[] = [];
  const y: number[] = [];
  const s: number[] = [];
  const hd: number[] = [];
  for (const [lat, lon] of points) {
    const px = (lon - o.lon0) * o.kx * M_PER_DEG;
    const py = (lat - o.lat0) * M_PER_DEG;
    if (x.length) {
      const d = Math.hypot(px - x[x.length - 1], py - y[y.length - 1]);
      if (d < 1e-6) continue;
      s.push(s[s.length - 1] + d);
    } else s.push(0);
    x.push(px);
    y.push(py);
  }
  let prev = 0;
  for (let i = 0; i + 1 < x.length; i++) {
    let th = Math.atan2(y[i + 1] - y[i], x[i + 1] - x[i]);
    if (i > 0) {
      while (th - prev > Math.PI) th -= 2 * Math.PI;
      while (th - prev < -Math.PI) th += 2 * Math.PI;
    }
    hd.push(th);
    prev = th;
  }
  return { x, y, s, hd, L: s[s.length - 1] ?? 0 };
}

/** Route heading (radians, unwrapped) at a distance along it. */
const routeHeadingAt = (r: RouteXY, m: number) => r.hd[Math.max(0, Math.min(r.hd.length - 1, floorIdx(r.s, m)))];

/** Off the route by more than this (m), a sample doesn't move the lap's progress. */
const ROUTE_LOST_M = 60;
/** A corner's key point only counts where the lap is this close to the route (m). */
const ROUTE_MATCH_M = 30;

/**
 * Progress along the route of each sample of a lap grid: the nearest point of the route near
 * the last progress (−50 … +300 m), never going backwards, so a loop that crosses itself or a
 * road driven twice doesn't jump. At the start (and after losing the route) the search covers
 * the rest of the route, preferring the earliest stretch that runs the same way.
 */
export function routeProgress(g: Grid, r: RouteXY): { s: number[]; off: number[] } {
  const out = { s: [] as number[], off: [] as number[] };
  const nseg = r.x.length - 1;
  if (nseg < 1) return out;
  let prev = 0;
  let lost = true;
  const proj = (i: number, k: number) => {
    const vx = r.x[k + 1] - r.x[k];
    const vy = r.y[k + 1] - r.y[k];
    const l2 = vx * vx + vy * vy || 1e-9;
    const t = Math.max(0, Math.min(1, ((g.x[i] - r.x[k]) * vx + (g.y[i] - r.y[k]) * vy) / l2));
    return { d: Math.hypot(r.x[k] + t * vx - g.x[i], r.y[k] + t * vy - g.y[i]), s: r.s[k] + t * (r.s[k + 1] - r.s[k]) };
  };
  let lostAt = 0;
  for (let i = 0; i < g.n; i++) {
    let bs = prev;
    let bd = Infinity;
    if (lost && (i - lostAt) % 10 !== 0) {
      // off the route: the full search runs every 10th sample (20 m), not every one
      out.s.push(prev);
      out.off.push(Infinity);
      continue;
    }
    if (lost) {
      // everything from the last progress on: within 15 m of the nearest, the earliest that runs our way
      const from = Math.max(0, floorIdx(r.s, prev - 50));
      let dmin = Infinity;
      const cand: { d: number; s: number; k: number }[] = [];
      for (let k = from; k < nseg; k++) {
        const p = proj(i, k);
        cand.push({ ...p, k });
        dmin = Math.min(dmin, p.d);
      }
      let pick: { d: number; s: number } | null = null;
      for (const c of cand) {
        let dh = Math.abs(r.hd[c.k] - g.hd[i]) % (2 * Math.PI);
        if (dh > Math.PI) dh = 2 * Math.PI - dh;
        if (c.d <= dmin + 15 && dh <= Math.PI / 3 && (!pick || c.s < pick.s)) pick = c;
      }
      if (!pick) pick = cand.find((c) => c.d === dmin)!;
      bs = pick.s;
      bd = pick.d;
    } else {
      const lo = Math.max(0, floorIdx(r.s, prev - 50));
      const hi = Math.min(nseg - 1, floorIdx(r.s, prev + 300));
      for (let k = lo; k <= hi; k++) {
        const p = proj(i, k);
        if (p.d < bd) {
          bd = p.d;
          bs = p.s;
        }
      }
    }
    if (bd <= ROUTE_LOST_M) {
      prev = Math.max(prev, bs);
      lost = false;
    } else if (!lost) {
      lost = true;
      lostAt = i + 1;
    }
    out.s.push(prev);
    out.off.push(bd);
  }
  return out;
}

/** Distance on the lap where its route progress first reaches route metre `m` (on the route), or null. */
export function lapDistAt(g: Grid, p: { s: number[]; off: number[] }, m: number): number | null {
  for (let i = 0; i < p.s.length; i++) {
    if (p.s[i] < m) continue;
    if (p.off[i] > ROUTE_MATCH_M) return null;
    if (i === 0) return p.s[0] - m > ROUTE_MATCH_M ? null : g.s[0];
    const span = p.s[i] - p.s[i - 1];
    const f = span > 0 ? (m - p.s[i - 1]) / span : 1;
    return g.s[i - 1] + f * (g.s[i] - g.s[i - 1]);
  }
  return null;
}

/**
 * Corners from the track's planned route instead of the best lap (docs/spec/navigation.md), so
 * the website and the phone number every corner the same way. Each lap is projected onto the
 * route by nearest distance along it with monotonic progress; a route corner's start, apex and
 * end become distances on the lap. The corner window (from / to) is set on the best lap as in
 * detectCorners and carried to the other laps by route metres. Route corners the best lap never
 * drove stay in the list with no runs, so numbers match the route. Null when no route corner maps.
 */
export function analyseLapsOnRoute(lines: LapLine[], bestKey: string, route: RouteRef): LapAnalysis | null {
  const best = lines.find((l) => l.key === bestKey);
  if (!best || route.points.length < 2 || !route.corners.length) return null;
  const o = originOf(best);
  const r = routeXY(route.points, o);
  const gb = toGrid(best, o);
  const pb = routeProgress(gb, r);
  const total = gb.s[gb.n - 1];
  const sAt = (d: number) => interpAt(gb.s, pb.s, d);

  // turn-in, apex and turn-out of every route corner on the best lap
  type Mapped = { c: RouteRef["corners"][number]; turnIn: number; apex: number; turnOut: number };
  const mapped: Mapped[] = [];
  for (const c of route.corners) {
    const turnIn = lapDistAt(gb, pb, c.startM);
    const apex = lapDistAt(gb, pb, c.distM);
    const turnOut = lapDistAt(gb, pb, c.endM);
    if (turnIn != null && apex != null && turnOut != null && turnOut > turnIn) mapped.push({ c, turnIn, apex, turnOut });
  }
  if (!mapped.length) return null;

  // Every route corner is listed (index n − 1, the UI relies on it); one the best lap never drove
  // keeps route distances for its description and has no run on any lap.
  const byN = new Map(mapped.map((m, i) => [m.c.n, i]));
  const corners: Corner[] = [];
  const keys: (number[] | null)[] = []; // route metres: from, turnIn, turnOut, to
  const sorted = [...route.corners].sort((a, b) => a.n - b.n);
  let prevTo = 0;
  for (const c of sorted) {
    const th = routeHeadingAt(r, c.distM);
    const left = c.dir === "L";
    const out: [number, number] = left ? [Math.sin(th), -Math.cos(th)] : [-Math.sin(th), Math.cos(th)];
    const base = {
      n: c.n,
      dir: left ? ("left" as const) : ("right" as const),
      angle: Math.round((Math.abs(routeHeadingAt(r, c.endM) - routeHeadingAt(r, c.startM)) * 180) / Math.PI),
      lat: c.apex[0],
      lon: c.apex[1],
      out: [+out[0].toFixed(3), +out[1].toFixed(3)] as [number, number],
      grade: c.grade,
    };
    const i = byN.get(c.n);
    if (i == null) {
      corners.push({ ...base, from: c.startM, turnIn: c.startM, apex: c.distM, turnOut: c.endM, to: c.endM });
      keys.push(null);
      continue;
    }
    const { turnIn, apex, turnOut } = mapped[i];
    const nextIn = i + 1 < mapped.length ? mapped[i + 1].turnIn : total;
    const to = Math.max(turnOut, Math.min(turnOut + 40, nextIn, total));
    const prevOut = i > 0 ? mapped[i - 1].turnOut : 0;
    const apexV = minIdx(gb.v, gIdx(gb, turnIn - 20), gIdx(gb, turnOut + 10));
    const brake = findBraking(gb, gIdx(gb, Math.max(prevOut, turnIn - APPROACH_MAX)), apexV);
    const open = Math.min(brake ? gb.s[brake.a] - 10 : turnIn - 30, turnIn - 30);
    const from = Math.min(turnIn, Math.max(prevTo, open, 0));
    prevTo = to;
    corners.push({ ...base, from: +from.toFixed(1), turnIn, apex, turnOut, to: +to.toFixed(1) });
    keys.push([sAt(from), c.startM, c.endM, sAt(to)]);
  }

  const runs: Record<string, (CornerRun | null)[]> = {};
  for (const l of lines) {
    let prevOut = 0;
    if (l === best) {
      runs[l.key] = corners.map((c, k) => {
        if (!keys[k]) return null;
        const run = measureSpan(gb, [c.from, c.turnIn, c.turnOut, c.to], prevOut);
        if (run) prevOut = run.turnOut;
        return run;
      });
      continue;
    }
    const g = toGrid(l, o);
    const p = routeProgress(g, r);
    runs[l.key] = keys.map((k) => {
      if (!k) return null;
      const m = k.map((x) => lapDistAt(g, p, x));
      if (m.some((x) => x == null)) return null;
      const run = measureSpan(g, m as number[], prevOut);
      if (run) prevOut = run.turnOut;
      return run;
    });
  }
  return { lines, bestKey, corners, runs, spacing: sampleSpacing(best), source: "route" };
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
  /** where the corners came from: the track's planned route, or found on the best lap */
  source: "route" | "lap";
}

/** Find corners on `bestKey`'s lap and measure every lap on them. */
export function analyseLaps(lines: LapLine[], bestKey: string, opts: Partial<CornerOptions> = {}): LapAnalysis | null {
  const best = lines.find((l) => l.key === bestKey);
  if (!best) return null;
  const o = originOf(best);
  const corners = detectCorners(best, opts, o);
  const runs: Record<string, (CornerRun | null)[]> = {};
  for (const l of lines) runs[l.key] = measureCorners(best, corners, l, o);
  return { lines, bestKey, corners, runs, spacing: sampleSpacing(best), source: "lap" };
}
