/**
 * The speed map's replay (Slopes-style scrubber): the session's timed laps laid end to end on one
 * timeline of session seconds, and the readouts at any moment on it. Pure, so the page, the tests
 * and the phone (a Kotlin port in the app's data/Replay.kt) agree. docs/spec/website.md, "Replay".
 */
import { deltaAt, interpAt, type LapLine } from "@/lib/corners";

export interface ReplaySeg {
  key: string;
  /** session seconds of the line's first sample */
  start: number;
  end: number;
  line: LapLine;
}

export interface Timeline {
  segs: ReplaySeg[];
  t0: number;
  t1: number;
  /** lap starts, for the tick marks */
  ticks: { t: number; label: string; key: string }[];
}

/**
 * One segment per line that has a session start time (this session's laps), in time order; a line
 * with no start (the PB from another session) gets a timeline of its own when it is the selected one.
 */
export function buildTimeline(lines: LapLine[], starts: Record<string, number>, selected?: string): Timeline {
  const own = lines.filter((l) => starts[l.key] != null && l.t.length > 1);
  let segs: ReplaySeg[] = own.map((l) => ({ key: l.key, start: starts[l.key], end: starts[l.key] + l.t[l.t.length - 1], line: l })).sort((a, b) => a.start - b.start);
  if (selected && !segs.some((s) => s.key === selected)) {
    const l = lines.find((q) => q.key === selected);
    if (l && l.t.length > 1) segs = [{ key: l.key, start: 0, end: l.t[l.t.length - 1], line: l }];
  }
  if (!segs.length) return { segs, t0: 0, t1: 0, ticks: [] };
  return { segs, t0: segs[0].start, t1: segs[segs.length - 1].end, ticks: segs.map((s) => ({ t: s.start, label: s.line.label, key: s.key })) };
}

/** The segment at session time t (the last one whose start is at or before it, clamped). */
export function segAt(tl: Timeline, t: number): ReplaySeg | null {
  if (!tl.segs.length) return null;
  let s = tl.segs[0];
  for (const q of tl.segs) if (q.start <= t + 1e-9) s = q;
  return s;
}

/** Fractional sample index of lap-time τ on a line (binary search on t). */
export function indexAt(l: LapLine, tau: number): number {
  const n = l.t.length;
  if (tau <= l.t[0]) return 0;
  if (tau >= l.t[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (l.t[m] <= tau) lo = m;
    else hi = m;
  }
  const span = l.t[hi] - l.t[lo];
  return lo + (span > 0 ? (tau - l.t[lo]) / span : 0);
}

const lerp = (xs: number[] | undefined, f: number) => {
  if (!xs || !xs.length) return undefined;
  const i = Math.floor(f);
  const j = Math.min(xs.length - 1, i + 1);
  return xs[i] + (xs[j] - xs[i]) * (f - i);
};

/** Compass heading (degrees, 0 = north) of the line around sample index f. */
export function headingAt(l: LapLine, f: number): number {
  const n = l.lat.length;
  let i = Math.max(0, Math.floor(f) - 1);
  let j = Math.min(n - 1, Math.floor(f) + 2);
  if (i === j) return 0;
  const k = Math.cos((l.lat[i] * Math.PI) / 180);
  let dx = (l.lon[j] - l.lon[i]) * k;
  let dy = l.lat[j] - l.lat[i];
  // stopped: look further for a direction
  while (dx === 0 && dy === 0 && (i > 0 || j < n - 1)) {
    i = Math.max(0, i - 1);
    j = Math.min(n - 1, j + 1);
    dx = (l.lon[j] - l.lon[i]) * k;
    dy = l.lat[j] - l.lat[i];
  }
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

export interface Frame {
  key: string;
  label: string;
  /** fractional sample index on the segment's line */
  f: number;
  lat: number;
  lon: number;
  heading: number;
  /** m/s */
  v: number;
  /** seconds into the lap */
  lapT: number;
  /** metres into the lap */
  d: number;
  roll?: number;
  /** longitudinal g */
  g?: number;
  /** feet */
  alt?: number;
  /** seconds against the best lap at this point (− = ahead); undefined on the best lap itself */
  delta?: number;
}

/** Everything the readouts need at session time t. `accel` is the line's longitudinal g per sample. */
export function frameAt(tl: Timeline, t: number, best: LapLine | null, accel?: (l: LapLine) => number[] | undefined): Frame | null {
  const seg = segAt(tl, t);
  if (!seg) return null;
  const l = seg.line;
  const tau = Math.max(0, Math.min(l.t[l.t.length - 1], t - seg.start));
  const f = indexAt(l, tau);
  const d = lerp(l.d, f)!;
  return {
    key: seg.key,
    label: l.label,
    f,
    lat: lerp(l.lat, f)!,
    lon: lerp(l.lon, f)!,
    heading: headingAt(l, f),
    v: lerp(l.v, f)!,
    lapT: tau,
    d,
    roll: lerp(l.roll, f),
    g: lerp(accel?.(l), f),
    alt: lerp(l.alt, f),
    delta: best && best.key !== l.key ? deltaAt(l, best, d) : undefined,
  };
}

/** Session time of sample i of the segment `key` (tapping the line snaps the scrubber there). */
export function timeOfSample(tl: Timeline, key: string, i: number): number | null {
  const s = tl.segs.find((q) => q.key === key);
  return s ? s.start + s.line.t[Math.max(0, Math.min(s.line.t.length - 1, i))] : null;
}

/** Session times of the corner window [from, to] (metres on the lap) of segment `key`. */
export function windowTimes(tl: Timeline, key: string, from: number, to: number): [number, number] | null {
  const s = tl.segs.find((q) => q.key === key);
  if (!s) return null;
  return [s.start + interpAt(s.line.d, s.line.t, from), s.start + interpAt(s.line.d, s.line.t, to)];
}

export const REPLAY_SPEEDS = [1, 2, 5, 10, 30] as const;
