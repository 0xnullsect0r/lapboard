import { describe, expect, it } from "vitest";
import {
  buildRoute,
  cumDist,
  detectRouteCorners,
  gradeOf,
  type LatLon,
  parseGpx,
  parseOverpass,
  resample,
  roadNamesFor,
  RouteError,
  RouteInput,
  routeFromLine,
  sideRoadsFor,
} from "@/lib/routes";

/* ---------------------------------------------------------------- synthetic roads */

const LAT0 = 45.1;
const LON0 = -123.4;
const KX = Math.cos((LAT0 * Math.PI) / 180);
const ll = (x: number, y: number): LatLon => [LAT0 + y / 111320, LON0 + x / (111320 * KX)];

export type Piece = { straight: number } | { turn: "left" | "right"; deg: number; r: number };

/** Points every `ds` metres along straights and arcs, starting north from (x0, y0). Also the distance where each piece starts. */
export function road(pieces: Piece[], ds = 5, x0 = 0, y0 = 0, th0 = Math.PI / 2): { points: LatLon[]; at: number[] } {
  let x = x0;
  let y = y0;
  let th = th0;
  let s = 0;
  const points: LatLon[] = [ll(x, y)];
  const at: number[] = [];
  for (const p of pieces) {
    at.push(s);
    if ("straight" in p) {
      const n = Math.max(1, Math.round(p.straight / ds));
      for (let k = 0; k < n; k++) {
        x += (Math.cos(th) * p.straight) / n;
        y += (Math.sin(th) * p.straight) / n;
        points.push(ll(x, y));
      }
      s += p.straight;
    } else {
      const len = (p.deg * Math.PI * p.r) / 180;
      const n = Math.max(2, Math.round(len / ds));
      const sign = p.turn === "left" ? 1 : -1;
      for (let k = 0; k < n; k++) {
        // exact arc points
        const cx = x - sign * Math.sin(th) * p.r;
        const cy = y + sign * Math.cos(th) * p.r;
        const a0 = Math.atan2(y - cy, x - cx);
        const a1 = a0 + (sign * len) / n / p.r;
        x = cx + Math.cos(a1) * p.r;
        y = cy + Math.sin(a1) * p.r;
        th += (sign * len) / n / p.r;
        points.push(ll(x, y));
      }
      s += len;
    }
  }
  return { points, at };
}

describe("route validation and resampling", () => {
  it("accepts a plain body and rejects bad points and sources", () => {
    expect(RouteInput.safeParse({ points: [[45, -123], [45.001, -123]], source: "gpx" }).success).toBe(true);
    expect(RouteInput.safeParse({ points: [[45, -123]], source: "gpx" }).success).toBe(false);
    expect(RouteInput.safeParse({ points: [[95, -123], [45, -123]], source: "gpx" }).success).toBe(false);
    expect(RouteInput.safeParse({ points: [[45, -123], [45.001, -123]], source: "satnav" }).success).toBe(false);
    expect(RouteInput.safeParse({ points: [[45, "x"], [45.001, -123]], source: "gpx" }).success).toBe(false);
  });

  it("resamples to even spacing of at most 10 m and keeps the length", () => {
    const { points } = road([{ straight: 503 }], 50);
    const r = resample(points);
    const d = cumDist(r.points);
    expect(r.lengthM).toBeCloseTo(503, 0);
    expect(d[d.length - 1]).toBeCloseTo(503, 0);
    for (let i = 1; i < d.length; i++) expect(d[i] - d[i - 1]).toBeLessThanOrEqual(10.01);
    expect(r.points.length).toBe(52);
    expect(r.index[0]).toBe(0);
    expect(r.index[r.index.length - 1]).toBe(r.points.length - 1);
  });

  it("refuses routes over 20 000 points, a single spot, and giant jumps", () => {
    expect(() => resample(road([{ straight: 210000 }], 1000).points)).toThrow(RouteError);
    expect(() => buildRoute({ points: [[45, -123], [45, -123]], source: "drawn" }, 1)).toThrow(RouteError);
    expect(() => buildRoute({ points: [[45, -123], [45.1, -123]], source: "drawn" }, 1)).toThrow(/5 km/);
  });

  it("carries road names onto the resampled points", () => {
    const { points } = road([{ straight: 200 }, { straight: 200 }], 50);
    // input point 4 is at 200 m → resampled index 20
    const r = buildRoute({ points, roadNames: [[0, "A Rd"], [4, "B Rd"]], source: "osm" }, 7);
    expect(r.roadNames).toEqual([
      [0, "A Rd"],
      [20, "B Rd"],
    ]);
    expect(r.updatedAt).toBe(7);
    expect(r.source).toBe("osm");
  });
});

describe("route corners", () => {
  it("grades by radius", () => {
    expect([10, 25, 30, 50, 80, 150, 300, 401, 5000].map(gradeOf)).toEqual([1, 1, 2, 2, 3, 4, 5, 6, 6]);
  });

  it("finds a 90° left of radius 30 m (grade 2) and an easy right (grade 5), in order", () => {
    const { points, at } = road([{ straight: 400 }, { turn: "left", deg: 90, r: 30 }, { straight: 400 }, { turn: "right", deg: 35, r: 300 }, { straight: 400 }]);
    const r = buildRoute({ points, source: "drawn" }, 1);
    expect(r.corners).toHaveLength(2);
    const [c1, c2] = r.corners;
    expect(c1).toMatchObject({ n: 1, dir: "L", grade: 2 });
    expect(c2).toMatchObject({ n: 2, dir: "R", grade: 5 });
    // the left: bend from 400 m to 447 m
    expect(c1.distM).toBeGreaterThan(at[1] - 5);
    expect(c1.distM).toBeLessThan(at[2] + 5);
    expect(c1.startM).toBeLessThan(c1.distM);
    expect(c1.endM).toBeGreaterThan(c1.distM);
    expect(c1.startM).toBeGreaterThan(at[1] - 30);
    expect(c1.endM).toBeLessThan(at[2] + 30);
    expect(c2.distM).toBeGreaterThan(at[3]);
    expect(c2.distM).toBeLessThan(at[4]);
    // apex on the bend
    const d = cumDist(r.points);
    const i = d.findIndex((x) => x >= c1.distM);
    expect(Math.abs(r.points[i][0] - c1.apex[0])).toBeLessThan(0.0002);
    expect(r.lengthM).toBeCloseTo(400 + (Math.PI * 30) / 2 + 400 + (35 * Math.PI * 300) / 180 + 400, -1);
  });

  it("reads the true radius off 10 m chords: one grade per radius band", () => {
    for (const [r, grade] of [
      [18, 1],
      [30, 2],
      [70, 3],
      [150, 4],
      [250, 5],
      [320, 5],
      [600, 6],
    ] as const) {
      const c = buildRoute({ points: road([{ straight: 300 }, { turn: "left", deg: 90, r }, { straight: 300 }], 5).points, source: "gpx" }, 1).corners;
      expect(c.map((x) => x.grade), `r ${r}`).toEqual([grade]);
    }
  });

  it("finds no corners on a straight line, or on a bend too gentle to count", () => {
    expect(buildRoute({ points: road([{ straight: 3000 }]).points, source: "gpx" }, 1).corners).toEqual([]);
    // 15° over 400 m
    expect(detectRouteCorners(resample(road([{ straight: 300 }, { turn: "left", deg: 15, r: 1500 }, { straight: 300 }]).points).points)).toEqual([]);
  });

  it("merges same-way bends under 40 m apart, keeps an S-bend as two", () => {
    const merged = resample(road([{ straight: 300 }, { turn: "right", deg: 30, r: 60 }, { straight: 20 }, { turn: "right", deg: 30, r: 60 }, { straight: 300 }]).points).points;
    expect(detectRouteCorners(merged)).toHaveLength(1);
    const s = resample(road([{ straight: 300 }, { turn: "right", deg: 60, r: 50 }, { turn: "left", deg: 60, r: 50 }, { straight: 300 }]).points).points;
    expect(detectRouteCorners(s).map((c) => c.dir)).toEqual(["R", "L"]);
  });

  it("makes a gentle turn onto another named road a corner", () => {
    const { points } = road([{ straight: 500 }, { turn: "right", deg: 12, r: 150 }, { straight: 500 }]);
    const rs = resample(points);
    expect(detectRouteCorners(rs.points)).toEqual([]);
    const at = rs.index[Math.round(points.length / 2)];
    const c = detectRouteCorners(rs.points, [
      [0, "Rock Creek Rd"],
      [at, "Red Prairie Rd"],
    ]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ n: 1, dir: "R" });
    expect(Math.abs(c[0].distM - 515)).toBeLessThan(25);
    // same name on, or no name: no corner
    expect(detectRouteCorners(rs.points, [[0, "Rock Creek Rd"], [at, ""]])).toEqual([]);
  });
});

describe("routes from laps and files", () => {
  it("smooths a wobbly driven line and still finds the bend", () => {
    const { points } = road([{ straight: 400 }, { turn: "left", deg: 90, r: 40 }, { straight: 400 }], 3);
    // ±1.5 m of GPS wander
    const lat = points.map((p, i) => p[0] + (Math.sin(i * 1.7) * 1.5) / 111320);
    const lon = points.map((p, i) => p[1] + (Math.cos(i * 2.3) * 1.5) / (111320 * KX));
    const r = routeFromLine(lat, lon, 3);
    expect(r.source).toBe("lap");
    expect(r.corners).toHaveLength(1);
    expect(r.corners[0].dir).toBe("L");
    expect(r.corners[0].grade).toBeLessThanOrEqual(3);
    expect(() => routeFromLine([0], [0], 1)).toThrow(RouteError);
  });

  it("reads GPX track points, else route points", () => {
    const trk = `<?xml version="1.0"?><gpx><trk><trkseg><trkpt lat="45.1" lon="-123.4"><ele>3</ele></trkpt><trkpt lon='-123.41' lat='45.2'/></trkseg></trk></gpx>`;
    expect(parseGpx(trk)).toEqual([
      [45.1, -123.4],
      [45.2, -123.41],
    ]);
    expect(parseGpx(`<gpx><rte><rtept lat="1" lon="2"/><rtept lat="3" lon="4"/></rte></gpx>`)).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(parseGpx("<gpx/>")).toEqual([]);
  });
});

describe("OpenStreetMap side roads and road names", () => {
  // the route: north 1 km on Main St, then east 1 km on Oak Rd
  const route = resample(road([{ straight: 1000 }, { turn: "right", deg: 90, r: 15 }, { straight: 1000 }], 5).points).points;
  const geom = (pts: LatLon[]) => pts.map(([lat, lon]) => ({ lat, lon }));
  const osm = {
    elements: [
      { type: "way", id: 1, tags: { highway: "secondary", name: "Main St" }, geometry: geom([ll(0, -200), ll(0, 1015)]) },
      { type: "way", id: 2, tags: { highway: "residential", name: "Oak Rd" }, geometry: geom([ll(0, 1015), ll(1500, 1015)]) },
      // crosses Main St at 500 m, running 2 km east-west: clipped to the 400 m corridor
      { type: "way", id: 3, tags: { highway: "unclassified", name: "Cross Ln", surface: "gravel" }, geometry: geom([ll(-1000, 500), ll(1000, 500)]) },
      { type: "way", id: 4, tags: { highway: "footway", name: "Trail" }, geometry: geom([ll(50, 0), ll(50, 900)]) },
      { type: "node", id: 5, lat: 1, lon: 2 },
    ],
  };

  it("parses ways with a highway tag, paved unless the surface says not", () => {
    const ways = parseOverpass(osm);
    expect(ways.map((w) => w.name)).toEqual(["Main St", "Oak Rd", "Cross Ln"]);
    expect(ways.map((w) => w.paved)).toEqual([true, true, false]);
    expect(() => parseOverpass({})).toThrow(RouteError);
  });

  it("keeps other roads within 400 m, without the route's own road", () => {
    const side = sideRoadsFor(route, parseOverpass(osm));
    const cross = side.filter((s) => s.name === "Cross Ln");
    // it crosses the route: one piece through it, ending ~400 m out each side
    expect(cross).toHaveLength(1);
    expect(cross[0].paved).toBe(false);
    const xs = cross[0].points.map((p) => (p[1] - LON0) * 111320 * KX);
    expect(Math.min(...xs)).toBeLessThan(-370);
    expect(Math.min(...xs)).toBeGreaterThan(-401);
    expect(Math.max(...xs)).toBeGreaterThan(370);
    expect(Math.max(...xs)).toBeLessThan(401);
    // Main St south of the start and Oak Rd past the end stick out of the route: kept, but Main St along the route is not
    for (const s of side.filter((x) => x.name === "Main St")) {
      for (const p of s.points) expect((p[0] - LAT0) * 111320).toBeLessThan(16);
    }
    for (const s of side.filter((x) => x.name === "Oak Rd")) {
      for (const p of s.points) expect((p[1] - LON0) * 111320 * KX).toBeGreaterThan(1000);
    }
  });

  it("names the road at each route point, ignoring crossings", () => {
    const names = roadNamesFor(route, parseOverpass(osm));
    expect(names.map((n) => n[1])).toEqual(["Main St", "Oak Rd"]);
    const turnAt = names[1][0];
    const d = cumDist(route);
    expect(Math.abs(d[turnAt] - 1012)).toBeLessThan(25);
    // and the turn onto Oak Rd is a corner
    const r = buildRoute({ points: route, roadNames: names, source: "osm" }, 1);
    expect(r.corners).toHaveLength(1);
    expect(r.corners[0]).toMatchObject({ dir: "R", grade: 1 });
  });
});
