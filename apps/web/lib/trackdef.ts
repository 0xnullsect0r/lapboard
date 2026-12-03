/**
 * Lapboard track definitions: the timing points a track is timed from.
 * Shared by the server (validation, layout keys) and the editor (live
 * warnings, auto heading, the approximate preview). No server imports here.
 *
 * The crossing rule matches the worker (apps/worker/lapboard_worker/overlay.py
 * point_passes / apply_definition): a pass is the closest approach while inside
 * the radius, heading within ±45° when set, speed ≥ 3 m/s, and at least 8 s
 * after the previous pass of the same point.
 */
import { z } from "zod";

export const RADIUS_MIN = 5;
export const RADIUS_MAX = 200;
export const RADIUS_DEFAULT = 20;
export const MAX_SPLITS = 30;
export const MIN_SPACING_M = 10;
export const HEADING_TOLERANCE = 45;
export const MIN_GAP_S = 8;
export const MIN_SPEED_MPS = 3;
export const AUTO_HEADING_M = 25;
export const WIDE_RADIUS_M = 60;

export const TimingPoint = z.object({
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
  radius: z.number().finite().min(RADIUS_MIN).max(RADIUS_MAX).default(RADIUS_DEFAULT),
  heading: z.number().finite().min(0).max(359).nullable().default(null),
});
export type TimingPointT = z.infer<typeof TimingPoint>;

export type Mode = "circuit" | "segment";

export interface Definition {
  mode: Mode;
  start: TimingPointT | null;
  finish: TimingPointT;
  splits: TimingPointT[];
  version: number;
  updatedAt: number;
}

/** What a client sends: version/updatedAt are the server's to set. */
export const DefinitionInput = z
  .object({
    mode: z.enum(["circuit", "segment"]),
    start: TimingPoint.nullable().optional(),
    finish: TimingPoint.nullable().optional(),
    splits: z.array(TimingPoint).max(MAX_SPLITS, `At most ${MAX_SPLITS} splits.`).default([]),
    version: z.number().optional(),
    updatedAt: z.number().optional(),
  })
  .superRefine((d, ctx) => {
    if (!d.finish) ctx.addIssue({ code: "custom", path: ["finish"], message: d.mode === "circuit" ? "A circuit needs a start/finish point." : "A point-to-point track needs a finish point." });
    if (d.mode === "segment" && !d.start) ctx.addIssue({ code: "custom", path: ["start"], message: "A point-to-point track needs a start point." });
    if (!d.finish) return;
    const pts = namedPoints({ mode: d.mode, start: d.mode === "segment" ? (d.start ?? null) : null, finish: d.finish, splits: d.splits });
    const clash = spacingProblem(pts);
    if (clash) ctx.addIssue({ code: "custom", path: ["splits"], message: clash });
  })
  .transform(
    (d): Omit<Definition, "version" | "updatedAt"> => ({
      mode: d.mode,
      start: d.mode === "segment" ? (d.start ?? null) : null,
      finish: d.finish!,
      splits: d.splits,
    }),
  );

export function parseStoredDefinition(json: string | null | undefined): Definition | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Definition;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- geometry */

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from 1 to 2, degrees 0..360 (0 = north). */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const headingDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** Distance from p to segment a–b in metres, and where along it (0..1). Local flat projection. */
function segDist(plat: number, plon: number, alat: number, alon: number, blat: number, blon: number): { d: number; f: number } {
  const kx = Math.cos(rad(plat)) * 111320;
  const ky = 110540;
  const ax = (alon - plon) * kx;
  const ay = (alat - plat) * ky;
  const bx = (blon - plon) * kx;
  const by = (blat - plat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const f = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return { d: Math.hypot(ax + f * dx, ay + f * dy), f };
}

/* ---------------------------------------------------------------- naming, spacing, warnings */

export interface NamedPoint {
  role: "start" | "finish" | "split";
  index: number; // split index (0-based) for splits
  name: string;
  p: TimingPointT;
}

export function namedPoints(d: { mode: Mode; start: TimingPointT | null; finish: TimingPointT | null; splits: TimingPointT[] }): NamedPoint[] {
  const out: NamedPoint[] = [];
  if (d.mode === "segment" && d.start) out.push({ role: "start", index: -1, name: "Start", p: d.start });
  d.splits.forEach((p, i) => out.push({ role: "split", index: i, name: `Split ${i + 1}`, p }));
  if (d.finish) out.push({ role: "finish", index: -1, name: d.mode === "segment" ? "Finish" : "Start/finish", p: d.finish });
  return out;
}

/** The first pair of points closer than MIN_SPACING_M, as a sentence; null when fine. */
export function spacingProblem(pts: NamedPoint[]): string | null {
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const d = distanceM(pts[i].p.lat, pts[i].p.lon, pts[j].p.lat, pts[j].p.lon);
      if (d < MIN_SPACING_M) return `${pts[i].name} is ${Math.round(d)} m from ${pts[j].name} — points need ${MIN_SPACING_M} m between them`;
    }
  return null;
}

export interface RefLine {
  sessionId: string;
  startedAt: number | null;
  points: [number, number][];
  /** Only on the newest line: seconds and m/s per point, for the preview. */
  t?: number[];
  mps?: number[];
}

/** Closest approach of any reference line to (lat, lon), and the travel direction there. */
export function nearestOnLines(lines: RefLine[], lat: number, lon: number): { d: number; heading: number } | null {
  let best: { d: number; heading: number } | null = null;
  for (const l of lines) {
    const P = l.points;
    for (let i = 1; i < P.length; i++) {
      const [alat, alon] = P[i - 1];
      const [blat, blon] = P[i];
      if (alat === blat && alon === blon) continue;
      const { d } = segDist(lat, lon, alat, alon, blat, blon);
      if (!best || d < best.d) best = { d, heading: bearingDeg(alat, alon, blat, blon) };
    }
  }
  return best;
}

/** Heading from the driving near a point, when a reference line passes within AUTO_HEADING_M. */
export function autoHeading(lines: RefLine[], lat: number, lon: number): number | null {
  const n = nearestOnLines(lines, lat, lon);
  return n && n.d <= AUTO_HEADING_M ? Math.round(n.heading) % 360 : null;
}

export interface Warning {
  level: "error" | "warn";
  text: string;
}

export function definitionWarnings(
  d: { mode: Mode; start: TimingPointT | null; finish: TimingPointT | null; splits: TimingPointT[] },
  lines: RefLine[],
): Warning[] {
  const out: Warning[] = [];
  if (!d.finish) out.push({ level: "error", text: d.mode === "circuit" ? "Place the start/finish point." : "Place the finish point." });
  if (d.mode === "segment" && !d.start) out.push({ level: "error", text: "Place the start point." });
  if (d.splits.length > MAX_SPLITS) out.push({ level: "error", text: `At most ${MAX_SPLITS} splits.` });
  const pts = namedPoints(d);
  const clash = spacingProblem(pts);
  if (clash) out.push({ level: "error", text: clash });
  for (const n of pts) {
    if (n.p.radius < RADIUS_MIN || n.p.radius > RADIUS_MAX) out.push({ level: "error", text: `${n.name}: radius must be ${RADIUS_MIN}–${RADIUS_MAX} m` });
    else if (n.p.radius > WIDE_RADIUS_M) out.push({ level: "warn", text: `${n.name}: radius ${Math.round(n.p.radius)} m may trigger on nearby roads` });
    if (lines.length) {
      const near = nearestOnLines(lines, n.p.lat, n.p.lon);
      if (near && near.d > n.p.radius) out.push({ level: "warn", text: `${n.name}: none of your recent laps came within its radius (closest ${Math.round(near.d)} m)` });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- layout key (matches the worker's definition_key) */

const r5 = (p: { lat: number; lon: number } | null | undefined) => (p ? `${p.lat.toFixed(5)},${p.lon.toFixed(5)}` : "-");

export function definitionKey(d: { mode: Mode; start: TimingPointT | null; finish: TimingPointT; splits: TimingPointT[] }): string {
  const parts = [d.mode, d.mode === "segment" ? r5(d.start) : "", r5(d.finish), ...d.splits.map(r5)];
  return "def:" + parts.join("|");
}

/* ---------------------------------------------------------------- the editor's approximate preview */

export interface PreviewResult {
  laps: { num: number; time: number }[];
  sectors: number; // per lap
  completeMin: number | null; // fewest complete sectors on any timed lap
}

/** Passes of a point along a 4 Hz line, sampled every 0.05 s by linear interpolation. */
export function pointPasses(line: { t: number[]; points: [number, number][]; mps: number[] }, p: TimingPointT, step = 0.05): number[] {
  const { t, points: P, mps } = line;
  if (t.length < 3) return [];
  const kx = Math.cos(rad(p.lat));
  const out: number[] = [];
  let seg = 0;
  let inside = false;
  let bestD = Infinity;
  let bestT = 0;
  let bestSeg = 0;
  const flush = () => {
    let ok = true;
    const a = P[bestSeg];
    const b = P[Math.min(P.length - 1, bestSeg + 1)];
    if (p.heading != null && (a[0] !== b[0] || a[1] !== b[1])) ok = headingDiff(bearingDeg(a[0], a[1], b[0], b[1]), p.heading) <= HEADING_TOLERANCE;
    const f = t[bestSeg + 1] > t[bestSeg] ? (bestT - t[bestSeg]) / (t[bestSeg + 1] - t[bestSeg]) : 0;
    const v = mps[bestSeg] + (mps[Math.min(mps.length - 1, bestSeg + 1)] - mps[bestSeg]) * f;
    if (ok && v < MIN_SPEED_MPS) ok = false;
    if (ok && (!out.length || bestT - out[out.length - 1] >= MIN_GAP_S)) out.push(bestT);
  };
  const end = t[t.length - 1];
  for (let tt = t[0]; tt < end; tt += step) {
    while (seg < t.length - 2 && t[seg + 1] <= tt) seg++;
    const span = t[seg + 1] - t[seg];
    const f = span > 0 ? (tt - t[seg]) / span : 0;
    const lat = P[seg][0] + (P[seg + 1][0] - P[seg][0]) * f;
    const lon = P[seg][1] + (P[seg + 1][1] - P[seg][1]) * f;
    const d = Math.hypot((lon - p.lon) * kx, lat - p.lat) * 111320;
    if (d <= p.radius) {
      if (!inside || d < bestD) {
        bestD = d;
        bestT = tt;
        bestSeg = seg;
      }
      inside = true;
    } else if (inside) {
      flush();
      inside = false;
      bestD = Infinity;
    }
  }
  if (inside) flush();
  return out;
}

/** Laps and sectors of one line under a definition, as the worker would time them. */
export function previewTiming(line: { t: number[]; points: [number, number][]; mps: number[] }, d: { mode: Mode; start: TimingPointT | null; finish: TimingPointT; splits: TimingPointT[] }): PreviewResult {
  type Ev = [number, "F" | "S" | "X", number];
  const ev: Ev[] = pointPasses(line, d.finish).map((t) => [t, "F", 0]);
  if (d.mode === "segment" && d.start) ev.push(...pointPasses(line, d.start).map((t): Ev => [t, "S", 0]));
  d.splits.forEach((sp, i) => ev.push(...pointPasses(line, sp).map((t): Ev => [t, "X", i + 1])));
  ev.sort((a, b) => a[0] - b[0]);
  const n = d.splits.length + 1;
  const marks: [number, number, number][] = [[0, 0, 0]];
  const starts: Record<number, number> = {};
  const times: Record<number, number> = {};
  let lap = 0;
  let sector = 0;
  let running = false;
  for (const [t, kind, i] of ev) {
    if (d.mode === "segment") {
      if (kind === "S" && !running) {
        lap++;
        sector = 1;
        running = true;
        starts[lap] = t;
        marks.push([t, lap, 1]);
      } else if (kind === "X" && running && i + 1 > sector) {
        sector = i + 1;
        marks.push([t, lap, sector]);
      } else if (kind === "F" && running) {
        times[lap] = t - starts[lap];
        running = false;
        marks.push([t, lap, n + 1]);
      }
    } else if (kind === "F") {
      if (lap >= 1) times[lap] = t - starts[lap];
      lap++;
      sector = 1;
      starts[lap] = t;
      marks.push([t, lap, 1]);
    } else if (kind === "X" && lap >= 1 && i + 1 > sector) {
      sector = i + 1;
      marks.push([t, lap, sector]);
    }
  }
  const complete: Record<number, number> = {};
  for (let k = 1; k < marks.length; k++) {
    const [, la, sa] = marks[k - 1];
    const [, lb, sb] = marks[k];
    if (la < 1 || sa < 1 || sa > n) continue;
    const ok = (lb === la && sb === sa + 1) || (lb === la + 1 && sb === 1 && sa === n);
    if (ok) complete[la] = (complete[la] ?? 0) + 1;
  }
  const laps = Object.entries(times).map(([k, v]) => ({ num: Number(k), time: v }));
  return { laps, sectors: n, completeMin: laps.length ? Math.min(...laps.map((l) => complete[l.num] ?? 0)) : null };
}

/* ---------------------------------------------------------------- request bodies */

const Name = z.string().trim().min(1, "Name the track.").max(120);

export const CreateTrackBody = z.object({
  name: Name,
  notes: z.string().max(20000).optional(),
  definition: DefinitionInput.nullable().optional(),
  makeDefault: z.boolean().optional(),
});

export const PatchTrackBody = z.object({
  name: Name.optional(),
  notes: z.string().max(20000).optional(),
  makeDefault: z.boolean().optional(),
  definition: DefinitionInput.nullable().optional(),
  layouts: z.record(z.string(), z.string().trim().min(1).max(60)).optional(),
});

export const DeviceCreateBody = z.object({ name: Name, definition: DefinitionInput });
export const DevicePutBody = z.object({ definition: DefinitionInput, baseVersion: z.number().int().min(0) });

/** One readable line from a zod error. */
export function issueText(e: z.ZodError): string {
  const i = e.issues[0];
  if (!i) return "Invalid request.";
  const where = i.path.filter((p) => typeof p !== "symbol").join(".");
  return i.code === "custom" || !where ? i.message : `${where}: ${i.message}`;
}
