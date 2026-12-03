/**
 * A track's planned route (docs/spec/navigation.md): the road line you are meant to drive, set
 * before anyone drives it. Pure functions only (validation, resampling, corners, OSM parsing,
 * GPX parsing), so they run on the server, in the browser and in tests; storage is in
 * lib/route-store.ts.
 *
 * Geometry works in local metres: an equirectangular projection about the route's mean latitude,
 * good to well under 0.1 % over a few tens of kilometres.
 */
import { z } from "zod";

export type LatLon = [number, number];
export type RouteSource = "osm" | "lap" | "gpx" | "drawn";
export const ROUTE_SOURCES = ["osm", "lap", "gpx", "drawn"] as const;

export interface RouteCorner {
  /** 1-based, in driving order */
  n: number;
  /** the tightest point, metres along the route */
  distM: number;
  startM: number;
  endM: number;
  dir: "L" | "R";
  /** rally-style: 1 hairpin … 6 flat */
  grade: number;
  apex: LatLon;
}

export interface SideRoad {
  name: string;
  paved: boolean;
  points: LatLon[];
}

export interface Route {
  points: LatLon[];
  /** [fromIndex, name]: the road from that point on ("" = unnamed) */
  roadNames: [number, string][];
  sideRoads: SideRoad[];
  corners: RouteCorner[];
  lengthM: number;
  source: RouteSource;
  updatedAt: number;
}

/* ---------------------------------------------------------------- limits */

/** Stored points are at most this far apart (m). */
export const ROUTE_STEP_M = 10;
export const ROUTE_MAX_POINTS = 20000;
/** Side roads are kept within this distance of the route (m). */
export const SIDE_ROAD_M = 400;

/* ---------------------------------------------------------------- validation */

const Lat = z.number().finite().min(-90).max(90);
const Lon = z.number().finite().min(-180).max(180);
const Pt = z.tuple([Lat, Lon]);

export const SideRoadInput = z.object({
  name: z.string().max(200).default(""),
  paved: z.boolean().default(true),
  points: z.array(Pt).min(2).max(20000),
});

/** PUT body (cookie and device routes alike). */
export const RouteInput = z.object({
  points: z.array(Pt).min(2, "A route needs at least two points.").max(200000, "Too many points (at most 200 000)."),
  roadNames: z.array(z.tuple([z.number().int().min(0), z.string().max(200)])).max(20000).optional(),
  sideRoads: z.array(SideRoadInput).max(5000).optional(),
  source: z.enum(ROUTE_SOURCES),
});
export type RouteInputT = z.infer<typeof RouteInput>;

export const FromSessionBody = z.object({
  sessionId: z.string().min(1).max(200),
  lap: z.number().int().min(0),
});

export class RouteError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/* ---------------------------------------------------------------- local metres */

const M_PER_DEG = 111320;
const RAD = Math.PI / 180;

export interface Frame {
  lat0: number;
  lon0: number;
  kx: number;
}

export function frameOf(points: LatLon[]): Frame {
  let s = 0;
  for (const p of points) s += p[0];
  const lat0 = points.length ? s / points.length : 0;
  return { lat0, lon0: points[0]?.[1] ?? 0, kx: Math.cos(lat0 * RAD) };
}

export const toXY = (f: Frame, lat: number, lon: number): [number, number] => [(lon - f.lon0) * f.kx * M_PER_DEG, (lat - f.lat0) * M_PER_DEG];
export const fromXY = (f: Frame, x: number, y: number): LatLon => [f.lat0 + y / M_PER_DEG, f.lon0 + x / (f.kx * M_PER_DEG)];

/** Metres between two points (equirectangular about their mean latitude). */
export function segM(a: LatLon, b: LatLon): number {
  const kx = Math.cos(((a[0] + b[0]) / 2) * RAD);
  return Math.hypot((b[0] - a[0]) * M_PER_DEG, (b[1] - a[1]) * kx * M_PER_DEG);
}

/** Cumulative distance (m) at each point. */
export function cumDist(points: LatLon[]): number[] {
  const d = [0];
  for (let i = 1; i < points.length; i++) d.push(d[i - 1] + segM(points[i - 1], points[i]));
  return d;
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const r1 = (x: number) => Math.round(x * 10) / 10;

/* ---------------------------------------------------------------- resampling */

/** The point `s` metres along a polyline with cumulative distances `d`. */
export function pointAlong(points: LatLon[], d: number[], s: number): LatLon {
  if (s <= 0) return points[0];
  const n = points.length - 1;
  if (s >= d[n]) return points[n];
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (d[m] <= s) lo = m;
    else hi = m;
  }
  const span = d[hi] - d[lo];
  const f = span > 0 ? (s - d[lo]) / span : 0;
  return [points[lo][0] + f * (points[hi][0] - points[lo][0]), points[lo][1] + f * (points[hi][1] - points[lo][1])];
}

/**
 * Evenly spaced points at most `step` metres apart, from the first point to the last, plus where
 * each input point landed (index in the output), for carrying road names across.
 */
export function resample(points: LatLon[], step = ROUTE_STEP_M, maxPoints = ROUTE_MAX_POINTS): { points: LatLon[]; lengthM: number; index: number[] } {
  const d = cumDist(points);
  const L = d[d.length - 1];
  if (!(L > 1)) throw new RouteError("The route is shorter than a metre: its points are all in one place.");
  const n = Math.ceil(L / step);
  if (n + 1 > maxPoints) throw new RouteError(`The route is too long: at most ${Math.round(((maxPoints - 1) * step) / 1000)} km.`);
  const h = L / n;
  const out: LatLon[] = [];
  for (let k = 0; k <= n; k++) {
    const p = pointAlong(points, d, k * h);
    out.push([r6(p[0]), r6(p[1])]);
  }
  return { points: out, lengthM: L, index: d.map((x) => Math.min(n, Math.round(x / h))) };
}

/** Moving average of a polyline over ±`halfM` metres after resampling at `step` (driven lines are noisy). */
export function smoothLine(points: LatLon[], halfM = 8, step = 2): LatLon[] {
  const d = cumDist(points);
  const L = d[d.length - 1];
  if (!(L > step * 2)) return points;
  const n = Math.ceil(L / step);
  const pts: LatLon[] = [];
  for (let k = 0; k <= n; k++) pts.push(pointAlong(points, d, (k * L) / n));
  const h = Math.max(1, Math.round(halfM / step));
  const out: LatLon[] = [];
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - h);
    const b = Math.min(n, i + h);
    let la = 0;
    let lo = 0;
    for (let k = a; k <= b; k++) {
      la += pts[k][0];
      lo += pts[k][1];
    }
    out.push([la / (b - a + 1), lo / (b - a + 1)]);
  }
  // keep the ends where they were (the start line matters)
  out[0] = pts[0];
  out[n] = pts[n];
  return out;
}

/* ---------------------------------------------------------------- corners */

/** Curvature is measured over this window (m). */
export const CURV_WINDOW_M = 30;
/** A corner turns at least this much (degrees) … */
export const CORNER_MIN_DEG = 20;
/** … within this distance (m). */
export const CORNER_WITHIN_M = 250;
/** Same-direction bends closer than this are one corner (m). */
export const CORNER_MERGE_M = 40;
/** Curvature (°/m) below which the road counts as straight: 20° over 250 m is 0.08 °/m, so well under that. */
const EDGE_RATE = 0.03;
/** An intersection turn must change heading at least this much (degrees) over ±40 m. */
const JUNCTION_MIN_DEG = 8;
/** Grid step for corner detection (m). */
const GRID_M = 2;

/** Rally grade from the tightest radius (m). */
export function gradeOf(radiusM: number): number {
  if (radiusM > 400) return 6;
  if (radiusM > 200) return 5;
  if (radiusM > 100) return 4;
  if (radiusM > 50) return 3;
  if (radiusM > 25) return 2;
  return 1;
}

export const GRADE_WORD: Record<number, string> = { 1: "Hairpin", 2: "Sharp", 3: "Tight", 4: "Medium", 5: "Easy", 6: "Flat" };

/**
 * Heading (radians, CCW from east, unwrapped) and curvature (°/m, + = left) every GRID_M metres.
 * Headings are those of the route's segments, placed at each segment's middle and interpolated
 * between, so an arc drawn as 10 m chords reads as its true radius; curvature is the heading
 * change across a 30 m window centred on the point.
 */
export function curvature(points: LatLon[]): { s: number[]; hd: number[]; rate: number[]; frame: Frame; d: number[] } {
  const frame = frameOf(points);
  const d = cumDist(points);
  const L = d[d.length - 1];
  const midS: number[] = [];
  const midH: number[] = [];
  let prev = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    if (d[i + 1] - d[i] < 1e-6) continue;
    const [ax, ay] = toXY(frame, points[i][0], points[i][1]);
    const [bx, by] = toXY(frame, points[i + 1][0], points[i + 1][1]);
    let th = Math.atan2(by - ay, bx - ax);
    if (midH.length) {
      while (th - prev > Math.PI) th -= 2 * Math.PI;
      while (th - prev < -Math.PI) th += 2 * Math.PI;
    }
    midS.push((d[i] + d[i + 1]) / 2);
    midH.push(th);
    prev = th;
  }
  const headingAt = (m: number) => {
    if (m <= midS[0]) return midH[0];
    const last = midS.length - 1;
    if (m >= midS[last]) return midH[last];
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const k = (lo + hi) >> 1;
      if (midS[k] <= m) lo = k;
      else hi = k;
    }
    return midH[lo] + ((m - midS[lo]) / (midS[hi] - midS[lo])) * (midH[hi] - midH[lo]);
  };
  const n = Math.max(2, Math.floor(L / GRID_M) + 1);
  const s: number[] = [];
  const hd: number[] = [];
  const rate: number[] = [];
  const half = CURV_WINDOW_M / 2;
  for (let k = 0; k < n; k++) {
    const sk = Math.min(L, k * GRID_M);
    s.push(sk);
    hd.push(midS.length ? headingAt(sk) : 0);
    const a = Math.max(0, sk - half);
    const b = Math.min(L, sk + half);
    rate.push(midS.length && b > a ? (headingAt(b) - headingAt(a)) / RAD / (b - a) : 0);
  }
  return { s, hd, rate, frame, d };
}

/** Road name at a point index from run-length encoded names. */
export function nameAt(roadNames: [number, string][], i: number): string {
  let name = "";
  for (const [from, n] of roadNames) {
    if (from <= i) name = n;
    else break;
  }
  return name;
}

/**
 * Corners of a route (docs/spec/navigation.md): runs of same-sign curvature over a 30 m window,
 * merged when the same way round and under 40 m apart, kept when the heading changes by 20° or
 * more within some 250 m of the run; plus the turns where the route leaves one named road for
 * another, however gentle. Graded by the tightest radius, numbered in driving order.
 */
export function detectRouteCorners(points: LatLon[], roadNames: [number, string][] = []): RouteCorner[] {
  if (points.length < 3) return [];
  const { s, hd, rate, d } = curvature(points);
  const n = s.length;
  type Run = { a: number; b: number; sign: 1 | -1 };
  const runs: Run[] = [];
  let i = 0;
  while (i < n) {
    if (Math.abs(rate[i]) < EDGE_RATE) {
      i++;
      continue;
    }
    const sign = rate[i] > 0 ? 1 : -1;
    let b = i;
    while (b + 1 < n && rate[b + 1] * sign >= EDGE_RATE) b++;
    const last = runs[runs.length - 1];
    if (last && last.sign === sign && (i - last.b) * GRID_M < CORNER_MERGE_M) last.b = b;
    else runs.push({ a: i, b, sign });
    i = b + 1;
  }
  // heading change within the best 250 m stretch of each run: the sum of curvature over it
  const winN = Math.round(CORNER_WITHIN_M / GRID_M);
  const found: { startM: number; endM: number; apexI: number; sign: 1 | -1; maxRate: number }[] = [];
  for (const r of runs) {
    let best = 0;
    let acc = 0;
    for (let k = r.a; k <= r.b; k++) {
      acc += rate[k] * GRID_M * r.sign;
      if (k - r.a >= winN) acc -= rate[k - winN] * GRID_M * r.sign;
      best = Math.max(best, acc);
    }
    if (best < CORNER_MIN_DEG) continue;
    let apexI = r.a;
    for (let k = r.a; k <= r.b; k++) if (rate[k] * r.sign > rate[apexI] * r.sign) apexI = k;
    found.push({ startM: s[r.a], endM: s[r.b], apexI, sign: r.sign, maxRate: Math.abs(rate[apexI]) });
  }

  // intersection turns: the route leaves one named road for another
  const step = points.length > 1 ? d[d.length - 1] / (points.length - 1) : ROUTE_STEP_M;
  for (let k = 1; k < roadNames.length; k++) {
    const [idx, name] = roadNames[k];
    const prevName = roadNames[k - 1][1];
    if (!name || !prevName || name === prevName || idx <= 0 || idx >= points.length) continue;
    const sm = d[idx] ?? idx * step;
    if (found.some((c) => sm >= c.startM - 20 && sm <= c.endM + 20)) continue;
    const at = (m: number) => Math.max(0, Math.min(n - 1, Math.round(m / GRID_M)));
    const dh = (hd[at(sm + 40)] - hd[at(sm - 40)]) / RAD;
    if (Math.abs(dh) < JUNCTION_MIN_DEG) continue;
    const a = at(sm - 20);
    const b = at(sm + 20);
    const apexI = at(sm);
    let maxRate = 0;
    for (let q = a; q <= b; q++) maxRate = Math.max(maxRate, Math.abs(rate[q]));
    found.push({ startM: s[a], endM: s[b], apexI, sign: dh > 0 ? 1 : -1, maxRate });
  }

  found.sort((p, q) => s[p.apexI] - s[q.apexI]);
  return found.map((c, k) => {
    const apex = pointAlong(points, d, s[c.apexI]);
    const radius = c.maxRate > 0 ? 1 / (c.maxRate * RAD) : Infinity;
    return {
      n: k + 1,
      distM: r1(s[c.apexI]),
      startM: r1(c.startM),
      endM: r1(c.endM),
      dir: c.sign > 0 ? "L" : "R",
      grade: gradeOf(radius),
      apex: [r6(apex[0]), r6(apex[1])],
    };
  });
}

/* ---------------------------------------------------------------- building a route */

/** Road names given against the input points, moved onto the resampled ones; runs merged. */
function remapNames(names: [number, string][] | undefined, index: number[], n: number): [number, string][] {
  if (!names?.length) return [];
  const sorted = [...names].sort((a, b) => a[0] - b[0]);
  const out: [number, string][] = [];
  for (const [from, name] of sorted) {
    const at = from < index.length ? index[from] : n - 1;
    const nm = name.trim();
    if (out.length && out[out.length - 1][0] === at) out[out.length - 1][1] = nm;
    else out.push([at, nm]);
  }
  if (out[0][0] !== 0) out.unshift([0, ""]);
  return compactNames(out);
}

/** Drops runs that repeat the previous name. */
export function compactNames(names: [number, string][]): [number, string][] {
  const out: [number, string][] = [];
  for (const r of names) if (!out.length || out[out.length - 1][1] !== r[1]) out.push(r);
  return out;
}

const cleanSide = (r: SideRoad[] | undefined): SideRoad[] =>
  (r ?? []).map((x) => ({ name: x.name.trim(), paved: x.paved, points: x.points.map((p) => [r6(p[0]), r6(p[1])] as LatLon) }));

/** Validated input → the stored route: resampled, measured, with corners. */
export function buildRoute(input: RouteInputT, updatedAt: number): Route {
  const raw = input.points.filter((p, i) => i === 0 || p[0] !== input.points[i - 1][0] || p[1] !== input.points[i - 1][1]);
  if (raw.length < 2) throw new RouteError("A route needs at least two different points.");
  for (let i = 1; i < raw.length; i++) {
    if (segM(raw[i - 1], raw[i]) > 5000) throw new RouteError(`Points ${i} and ${i + 1} are more than 5 km apart: is this one route?`);
  }
  const rs = resample(raw);
  const roadNames = remapNames(input.roadNames, rs.index, rs.points.length);
  return {
    points: rs.points,
    roadNames,
    sideRoads: cleanSide(input.sideRoads),
    corners: detectRouteCorners(rs.points, roadNames),
    lengthM: r1(rs.lengthM),
    source: input.source,
    updatedAt,
  };
}

/** A route from a driven lap's line: smoothed (GPS wanders), then resampled like any other. */
export function routeFromLine(lat: number[], lon: number[], updatedAt: number): Route {
  const pts: LatLon[] = [];
  for (let i = 0; i < lat.length; i++) {
    if (!Number.isFinite(lat[i]) || !Number.isFinite(lon[i]) || (lat[i] === 0 && lon[i] === 0)) continue;
    const p: LatLon = [lat[i], lon[i]];
    if (!pts.length || segM(pts[pts.length - 1], p) >= 0.5) pts.push(p);
  }
  if (pts.length < 2) throw new RouteError("That lap has no usable GPS line.");
  return buildRoute({ points: smoothLine(pts), source: "lap" }, updatedAt);
}

/* ---------------------------------------------------------------- GPX (browser) */

/** Track points (trkpt), else route points (rtept), else waypoints (wpt) from GPX text, in file order. */
export function parseGpx(text: string): LatLon[] {
  for (const tag of ["trkpt", "rtept", "wpt"]) {
    const re = new RegExp(`<${tag}\\b([^>]*)>`, "g");
    const out: LatLon[] = [];
    for (const m of text.matchAll(re)) {
      const lat = /\blat\s*=\s*["']([^"']+)["']/.exec(m[1]);
      const lon = /\blon\s*=\s*["']([^"']+)["']/.exec(m[1]);
      const la = Number(lat?.[1]);
      const lo = Number(lon?.[1]);
      if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) out.push([la, lo]);
    }
    if (out.length >= 2) return out;
  }
  return [];
}

/* ---------------------------------------------------------------- nearest-segment index */

/** A grid of segments (in local metres) for "what is near this point" queries. */
export class SegIndex<T> {
  private cells = new Map<string, number[]>();
  private segs: { ax: number; ay: number; bx: number; by: number; data: T }[] = [];
  constructor(private cell: number) {}

  private key(cx: number, cy: number) {
    return `${cx},${cy}`;
  }

  add(ax: number, ay: number, bx: number, by: number, data: T) {
    const id = this.segs.length;
    this.segs.push({ ax, ay, bx, by, data });
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / (this.cell / 2)));
    const seen = new Set<string>();
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps;
      const y = ay + ((by - ay) * k) / steps;
      const key = this.key(Math.floor(x / this.cell), Math.floor(y / this.cell));
      if (seen.has(key)) continue;
      seen.add(key);
      const c = this.cells.get(key);
      if (c) c.push(id);
      else this.cells.set(key, [id]);
    }
  }

  /** Segments within `r` of (x, y), nearest first: distance, where along the segment (0–1), its direction (radians). */
  near(x: number, y: number, r: number): { d: number; t: number; dir: number; data: T }[] {
    const span = Math.ceil(r / this.cell);
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const seen = new Set<number>();
    const out: { d: number; t: number; dir: number; data: T }[] = [];
    for (let i = cx - span; i <= cx + span; i++) {
      for (let j = cy - span; j <= cy + span; j++) {
        for (const id of this.cells.get(this.key(i, j)) ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          const sg = this.segs[id];
          const vx = sg.bx - sg.ax;
          const vy = sg.by - sg.ay;
          const l2 = vx * vx + vy * vy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - sg.ax) * vx + (y - sg.ay) * vy) / l2)) : 0;
          const d = Math.hypot(sg.ax + t * vx - x, sg.ay + t * vy - y);
          if (d <= r) out.push({ d, t, dir: Math.atan2(vy, vx), data: sg.data });
        }
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }
}

/** Angle between two directions, ignoring which way along the line (0–90°). */
function lineAngle(a: number, b: number): number {
  let x = Math.abs(a - b) % Math.PI;
  if (x > Math.PI / 2) x = Math.PI - x;
  return x / RAD;
}

/* ---------------------------------------------------------------- OpenStreetMap roads */

export interface OsmWay {
  id: number;
  name: string;
  highway: string;
  paved: boolean;
  points: LatLon[];
}

const UNPAVED = new Set(["unpaved", "gravel", "dirt", "ground", "compacted", "fine_gravel", "earth", "grass"]);
/** Ways that are not roads a car drives (left out of the query and the parse). */
export const NOT_ROADS = ["footway", "path", "cycleway", "steps", "pedestrian", "bridleway", "corridor", "proposed", "construction", "platform", "elevator", "via_ferrata", "abandoned", "razed"];

/** Ways with a highway tag from an Overpass `out geom` answer. */
export function parseOverpass(json: unknown): OsmWay[] {
  const els = (json as { elements?: unknown[] })?.elements;
  if (!Array.isArray(els)) throw new RouteError("OpenStreetMap sent an answer without elements.", 502);
  const out: OsmWay[] = [];
  for (const e of els as { type?: string; id?: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[]) {
    const hw = e?.tags?.highway;
    if (e?.type !== "way" || !hw || NOT_ROADS.includes(hw) || !Array.isArray(e.geometry)) continue;
    const pts = e.geometry.filter((g) => g && Number.isFinite(g.lat) && Number.isFinite(g.lon)).map((g) => [g.lat, g.lon] as LatLon);
    if (pts.length < 2) continue;
    const name = (e.tags!.name ?? e.tags!.ref ?? "").trim();
    out.push({ id: e.id ?? 0, name, highway: hw, paved: !UNPAVED.has((e.tags!.surface ?? "").trim()), points: pts });
  }
  return out;
}

/** The Overpass QL for every road within SIDE_ROAD_M of the route (one request). */
export function overpassQuery(points: LatLon[], timeoutS = 55): string {
  const d = cumDist(points);
  const L = d[d.length - 1];
  const step = Math.max(25, L / 800);
  const pts: LatLon[] = [];
  for (let s = 0; s < L; s += step) pts.push(pointAlong(points, d, s));
  pts.push(points[points.length - 1]);
  const line = pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(",");
  const not = NOT_ROADS.join("|");
  return `[out:json][timeout:${timeoutS}];way["highway"]["highway"!~"^(${not})$"](around:${SIDE_ROAD_M},${line});out tags geom;`;
}

/** Douglas–Peucker in local metres. */
function simplify(xy: [number, number][], tol: number): number[] {
  const keep = new Uint8Array(xy.length);
  keep[0] = keep[xy.length - 1] = 1;
  const stack: [number, number][] = [[0, xy.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let fd = tol;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const vx = bx - ax;
    const vy = by - ay;
    const l = Math.hypot(vx, vy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const dd = Math.abs((xy[i][0] - ax) * vy - (xy[i][1] - ay) * vx) / l;
      if (dd > fd) {
        fd = dd;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => k && out.push(i));
  return out;
}

/** On the route's own road: this close (m) and running along it (within this angle). */
const ON_ROUTE_M = 15;
const ON_ROUTE_DEG = 30;

/**
 * The other roads near the route, for drawing: every way with a point within SIDE_ROAD_M,
 * without the stretches that are the route itself, clipped to the corridor.
 */
export function sideRoadsFor(route: LatLon[], ways: OsmWay[]): SideRoad[] {
  const f = frameOf(route);
  const idx = new SegIndex<number>(SIDE_ROAD_M);
  const rxy = route.map((p) => toXY(f, p[0], p[1]));
  for (let i = 0; i + 1 < rxy.length; i++) idx.add(rxy[i][0], rxy[i][1], rxy[i + 1][0], rxy[i + 1][1], i);
  const out: SideRoad[] = [];
  let total = 0;
  for (const w of ways) {
    // densify to ≤ 20 m so clipping is exact enough
    const xy: [number, number][] = [];
    for (let i = 0; i < w.points.length; i++) {
      const p = toXY(f, w.points[i][0], w.points[i][1]);
      if (i > 0) {
        const q = xy[xy.length - 1];
        const k = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 20);
        for (let j = 1; j < k; j++) xy.push([q[0] + ((p[0] - q[0]) * j) / k, q[1] + ((p[1] - q[1]) * j) / k]);
      }
      xy.push(p);
    }
    // each point: 0 = outside the corridor, 1 = on the route's own road, 2 = keep
    const cls = xy.map((p, i) => {
      const near = idx.near(p[0], p[1], SIDE_ROAD_M);
      if (!near.length) return 0;
      const a = xy[Math.max(0, i - 1)];
      const b = xy[Math.min(xy.length - 1, i + 1)];
      const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
      return near.some((c) => c.d <= ON_ROUTE_M && lineAngle(c.dir, dir) <= ON_ROUTE_DEG) ? 1 : 2;
    });
    let i = 0;
    while (i < xy.length) {
      if (cls[i] !== 2) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < xy.length && cls[j + 1] === 2) j++;
      // reach back onto the route where the side road joins it
      const a = i > 0 && cls[i - 1] === 1 ? i - 1 : i;
      const b = j + 1 < xy.length && cls[j + 1] === 1 ? j + 1 : j;
      if (b > a) {
        const piece = xy.slice(a, b + 1);
        const pts = simplify(piece, 2).map((k) => {
          const ll = fromXY(f, piece[k][0], piece[k][1]);
          return [r6(ll[0]), r6(ll[1])] as LatLon;
        });
        total += pts.length;
        if (total > 100000) return out;
        out.push({ name: w.name, paved: w.paved, points: pts });
      }
      i = j + 1;
    }
  }
  return out;
}

/** Road name at each route point: the nearest way running along it (else the nearest way, within 25 m), run-length encoded. */
export function roadNamesFor(route: LatLon[], ways: OsmWay[]): [number, string][] {
  const f = frameOf(route);
  const idx = new SegIndex<OsmWay>(50);
  for (const w of ways) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = toXY(f, w.points[i][0], w.points[i][1]);
      const b = toXY(f, w.points[i + 1][0], w.points[i + 1][1]);
      idx.add(a[0], a[1], b[0], b[1], w);
    }
  }
  const xy = route.map((p) => toXY(f, p[0], p[1]));
  const names = xy.map((p, i) => {
    const near = idx.near(p[0], p[1], 25);
    if (!near.length) return "";
    const a = xy[Math.max(0, i - 1)];
    const b = xy[Math.min(xy.length - 1, i + 1)];
    const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const along = near.find((c) => lineAngle(c.dir, dir) <= 35);
    return (along ?? near[0]).data.name;
  });
  // RLE, then fold runs under 3 points (30 m: crossing a junction) into the one before
  let runs: [number, string][] = [];
  names.forEach((n, i) => {
    if (!runs.length || runs[runs.length - 1][1] !== n) runs.push([i, n]);
  });
  const len = (k: number) => (k + 1 < runs.length ? runs[k + 1][0] : names.length) - runs[k][0];
  runs = runs.filter((_, k) => k === 0 || len(k) >= 3);
  return compactNames(runs);
}
