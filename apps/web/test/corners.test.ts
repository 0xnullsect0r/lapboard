import { describe, expect, it } from "vitest";
import { ACCEL_G, analyseLaps, analyseLapsOnRoute, deltaAt, detectCorners, G, lapLine, type LapLine, longAccel, measureCorners } from "@/lib/corners";
import { buildRoute } from "@/lib/routes";
import { accelColor, COAST, LEAN_UPRIGHT, leanColor, luminance, SPEED_STOPS, speedColor } from "@/lib/ramps";

/* ---------------------------------------------------------------- a synthetic track */

type Piece = { straight: number } | { turn: "left" | "right"; deg: number; r: number };
const LAT0 = 45.1;
const LON0 = -123.4;
const KX = Math.cos((LAT0 * Math.PI) / 180);
const BRAKE = 6; // m/s²
const PUSH = 3; // m/s²

interface Built {
  line: LapLine;
  /** per corner piece: turn-in, middle and turn-out distances, and the planned braking start */
  arcs: { dir: "left" | "right"; a: number; mid: number; b: number; brakeAt: number }[];
}

/**
 * Drive the pieces: a speed profile that brakes at BRAKE m/s² to reach each bend's speed
 * at turn-in (lowest at its middle), accelerates at PUSH m/s² out of it, capped at vmax;
 * sampled at 4 Hz like a stored trace. `shift` moves the whole line east (m).
 */
function build(pieces: Piece[], o: { vmax?: number; shift?: number; south?: number; key?: string } = {}): Built {
  const vmax = o.vmax ?? 30;
  const ds = 0.5;
  const xs: number[] = [];
  const ys: number[] = [];
  const target: number[] = [];
  const arcs: Built["arcs"] = [];
  let x = o.shift ?? 0;
  let y = -(o.south ?? 0);
  let th = Math.PI / 2; // north
  for (const p of pieces) {
    if ("straight" in p) {
      for (let s = 0; s < p.straight; s += ds) {
        xs.push(x);
        ys.push(y);
        target.push(vmax);
        x += Math.cos(th) * ds;
        y += Math.sin(th) * ds;
      }
    } else {
      const len = (p.deg * Math.PI * p.r) / 180;
      const vc = Math.min(vmax, Math.sqrt(5 * p.r));
      const a = xs.length * ds;
      arcs.push({ dir: p.turn, a, mid: a + len / 2, b: a + len, brakeAt: 0 });
      const sign = p.turn === "left" ? 1 : -1;
      for (let s = 0; s < len; s += ds) {
        xs.push(x);
        ys.push(y);
        target.push(Math.min(vmax, vc * (1 + (0.15 * Math.abs(s - len / 2)) / (len / 2))));
        x += Math.cos(th) * ds;
        y += Math.sin(th) * ds;
        th += (sign * ds) / p.r;
      }
    }
  }
  const n = xs.length;
  const v = target.slice();
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * BRAKE * ds));
  v[0] = Math.min(v[0], 20);
  for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * PUSH * ds));
  // planned braking start: the last point before turn-in where the speed stopped rising/holding
  for (const arc of arcs) {
    let i = Math.round(arc.a / ds);
    while (i > 0 && v[i - 1] > v[i] + 1e-9) i--;
    arc.brakeAt = i * ds;
  }
  // time along the line, then 4 Hz samples
  const tt = [0];
  for (let i = 1; i < n; i++) tt.push(tt[i - 1] + (2 * ds) / (v[i] + v[i - 1]));
  const line: LapLine = { key: o.key ?? "1", num: 1, label: "Lap 1", time: tt[n - 1], t: [], d: [], lat: [], lon: [], v: [] };
  let j = 0;
  for (let t = 0; t <= tt[n - 1]; t += 0.25) {
    while (j < n - 2 && tt[j + 1] < t) j++;
    const f = (t - tt[j]) / (tt[j + 1] - tt[j]);
    const X = xs[j] + f * (xs[j + 1] - xs[j]);
    const Y = ys[j] + f * (ys[j + 1] - ys[j]);
    line.t.push(+t.toFixed(2));
    line.d.push((j + f) * ds);
    line.lat.push(LAT0 + Y / 111320);
    line.lon.push(LON0 + X / (111320 * KX));
    line.v.push(v[j] + f * (v[j + 1] - v[j]));
  }
  return { line, arcs };
}

const TRACK: Piece[] = [
  { straight: 300 },
  { turn: "right", deg: 90, r: 40 }, // C1
  { straight: 250 },
  { turn: "left", deg: 60, r: 80 }, // C2
  { straight: 150 },
  { turn: "right", deg: 40, r: 150 }, // C3: a fast sweeper
  { straight: 120 },
  { turn: "left", deg: 15, r: 220 }, // a kink: too gentle and too small to count
  { straight: 300 },
  { turn: "left", deg: 120, r: 30 }, // C4: hairpin
  { straight: 220 },
  { turn: "right", deg: 45, r: 50 }, // C5 and C6: an S-bend, two corners
  { turn: "left", deg: 45, r: 50 },
  { straight: 250 },
];

describe("corner detection", () => {
  const { line, arcs } = build(TRACK);
  const real = arcs.filter((_, i) => i !== 3); // drop the kink
  const corners = detectCorners(line);

  it("finds each bend once, in driving order, with its direction and angle", () => {
    expect(corners.map((c) => c.dir)).toEqual(["right", "left", "right", "left", "right", "left"]);
    expect(corners.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6]);
    const want = [90, 60, 40, 120, 45, 45];
    corners.forEach((c, i) => expect(Math.abs(c.angle - want[i])).toBeLessThan(12));
    for (let i = 1; i < corners.length; i++) expect(corners[i].from).toBeGreaterThanOrEqual(corners[i - 1].to);
  });

  it("puts turn-in and turn-out at the ends of the bend and the marker on it", () => {
    corners.forEach((c, i) => {
      expect(Math.abs(c.turnIn - real[i].a)).toBeLessThan(25);
      expect(Math.abs(c.turnOut - real[i].b)).toBeLessThan(25);
      expect(c.apex).toBeGreaterThan(real[i].a - 10);
      expect(c.apex).toBeLessThan(real[i].b + 10);
    });
    // the outside of a right-hander is to the left of travel: C1 is entered heading north, so west
    expect(corners[0].out[0]).toBeLessThan(0);
  });

  it("measures the minimum speed at the bend's middle and the braking point before it", () => {
    const runs = measureCorners(line, corners, line);
    runs.forEach((r, i) => {
      expect(r).not.toBeNull();
      expect(Math.abs(r!.minAt - real[i].mid)).toBeLessThan(15);
      expect(r!.min).toBeLessThan(r!.entry);
      expect(r!.time).toBeGreaterThan(0);
    });
    // C1 and C4 come off a 30 m/s straight: braking starts where the plan says, at about 0.6 g
    for (const i of [0, 3]) {
      const b = runs[i]!.brake!;
      expect(b).not.toBeNull();
      expect(Math.abs(b.start - real[i].brakeAt)).toBeLessThan(12);
      expect(b.peakG).toBeGreaterThan(0.45);
      expect(b.peakG).toBeLessThan(0.75);
      expect(Math.abs(runs[i]!.entry - 30)).toBeLessThan(1.5);
    }
  });

  it("merges same-direction bends a few metres apart into one corner", () => {
    const { line: l } = build([{ straight: 200 }, { turn: "right", deg: 30, r: 60 }, { straight: 20 }, { turn: "right", deg: 30, r: 60 }, { straight: 200 }]);
    const c = detectCorners(l);
    expect(c).toHaveLength(1);
    expect(Math.abs(c[0].angle - 60)).toBeLessThan(10);
  });

  it("finds nothing on a straight", () => {
    expect(detectCorners(build([{ straight: 800 }]).line)).toEqual([]);
  });
});

describe("mapping corners onto other laps", () => {
  const ref = build(TRACK, { key: "ref" });
  const corners = detectCorners(ref.line);

  it("follows each corner by position when the lap starts earlier, runs 2 m wide and slower", () => {
    const other = build([{ straight: 315 }, ...TRACK.slice(1)], { vmax: 26, shift: 2, south: 15, key: "2" });
    const runs = measureCorners(ref.line, corners, other.line);
    expect(runs.every((r) => r != null)).toBe(true);
    runs.forEach((r, i) => {
      expect(Math.abs(r!.turnIn - (corners[i].turnIn + 15))).toBeLessThan(6);
      // C3 is flat out at 26 m/s: no single slowest point to check
      if (i !== 2) expect(Math.abs(r!.minAt - (ref.arcs.filter((_, k) => k !== 3)[i].mid + 15))).toBeLessThan(15);
    });
    // slower on the straights: more time through the corners that start from one
    const own = measureCorners(ref.line, corners, ref.line);
    expect(runs[0]!.time).toBeGreaterThan(own[0]!.time);
  });

  it("leaves out corners the lap never drove (a detour) and keeps the ones before", () => {
    const detour = build([...TRACK.slice(0, 8), { straight: 100 }, { turn: "right", deg: 90, r: 60 }, { straight: 500 }], { key: "d" });
    const runs = measureCorners(ref.line, corners, detour.line);
    expect(runs.slice(0, 3).every((r) => r != null)).toBe(true);
    expect(runs[3]).toBeNull();
  });

  it("analyseLaps finds corners on the best lap and measures every lap", () => {
    const other = build(TRACK, { vmax: 27, key: "2" });
    const a = analyseLaps([other.line, ref.line], "ref")!;
    expect(a.corners).toHaveLength(6);
    expect(Object.keys(a.runs).sort()).toEqual(["2", "ref"]);
    expect(a.spacing).toBeGreaterThan(1);
    expect(analyseLaps([other.line], "nope")).toBeNull();
  });
});

describe("corners from the track's route", () => {
  const ref = build(TRACK, { key: "ref" });
  // the planned route: the same road, as a GPX would give it (every 10 m), with a lead-in before the start line
  const lead = 60;
  const pts: [number, number][] = [[ref.line.lat[0] - lead / 111320, ref.line.lon[0]]];
  for (let i = 0; i < ref.line.d.length; i++) if (i === 0 || ref.line.d[i] - ref.line.d[i - 1] > 0) pts.push([ref.line.lat[i], ref.line.lon[i]]);
  const route = buildRoute({ points: pts, source: "gpx" }, 1);
  const real = ref.arcs.filter((_, i) => i !== 3);

  it("uses the route's corners and numbers, mapped onto the best lap", () => {
    expect(route.corners.map((c) => c.dir)).toEqual(["R", "L", "R", "L", "R", "L"]);
    const a = analyseLapsOnRoute([ref.line], "ref", route)!;
    expect(a.source).toBe("route");
    expect(a.corners.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.corners.map((c) => c.dir)).toEqual(["right", "left", "right", "left", "right", "left"]);
    a.corners.forEach((c, i) => {
      // route metres are lap metres + the lead-in; turn-in within the 30 m curvature window of the bend
      expect(Math.abs(c.turnIn - real[i].a)).toBeLessThan(30);
      expect(Math.abs(c.turnOut - real[i].b)).toBeLessThan(30);
      expect(c.apex).toBeGreaterThan(real[i].a - 15);
      expect(c.apex).toBeLessThan(real[i].b + 15);
      expect(c.grade).toBe(route.corners[i].grade);
      expect(c.lat).toBe(route.corners[i].apex[0]);
    });
    for (let i = 1; i < a.corners.length; i++) expect(a.corners[i].from).toBeGreaterThanOrEqual(a.corners[i - 1].to);
    // the hairpin (r 30 m) is sharper than the sweeper (r 150 m)
    expect(a.corners[3].grade!).toBeLessThan(a.corners[2].grade!);
    const own = a.runs.ref;
    own.forEach((r, i) => {
      expect(r).not.toBeNull();
      expect(Math.abs(r!.minAt - real[i].mid)).toBeLessThan(15);
    });
    expect(Math.abs(own[0]!.brake!.start - real[0].brakeAt)).toBeLessThan(12);
  });

  it("projects other laps onto the route: a different start, 2 m wide and slower, still gets every corner", () => {
    const other = build([{ straight: 315 }, ...TRACK.slice(1)], { vmax: 26, shift: 2, south: 15, key: "2" });
    const a = analyseLapsOnRoute([ref.line, other.line], "ref", route)!;
    const runs = a.runs["2"];
    expect(runs.every((r) => r != null)).toBe(true);
    runs.forEach((r, i) => expect(Math.abs(r!.turnIn - (a.corners[i].turnIn + 15))).toBeLessThan(6));
    expect(runs[0]!.time).toBeGreaterThan(a.runs.ref[0]!.time);
  });

  it("leaves out corners a lap never drove, and falls back when nothing follows the route", () => {
    const detour = build([...TRACK.slice(0, 8), { straight: 100 }, { turn: "right", deg: 90, r: 60 }, { straight: 500 }], { key: "d" });
    const a = analyseLapsOnRoute([ref.line, detour.line], "ref", route)!;
    expect(a.runs.d.slice(0, 3).every((r) => r != null)).toBe(true);
    expect(a.runs.d.slice(3).every((r) => r == null)).toBe(true);
    // a route 5 km away: no corner maps
    const far = buildRoute({ points: pts.map(([la, lo]) => [la + 0.05, lo] as [number, number]), source: "gpx" }, 1);
    expect(analyseLapsOnRoute([ref.line], "ref", far)).toBeNull();
    expect(analyseLapsOnRoute([ref.line], "ref", { points: pts, corners: [] })).toBeNull();
  });

  it("keeps a route corner the best lap didn't reach in the list, with no runs", () => {
    // the best lap stops after C3
    const short = build(TRACK.slice(0, 8), { key: "s" });
    const a = analyseLapsOnRoute([short.line], "s", route)!;
    expect(a.corners.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.runs.s.map((r) => r != null)).toEqual([true, true, true, false, false, false]);
  });
});

describe("lap samples", () => {
  it("cuts a lap out of a session trace with speeds in m/s", () => {
    const tr = { hz: 4, t: [0, 1, 2, 3, 4, 5, 6, 7], lat: [45, 45.0001, 45.0002, 45.0003, 45.0004, 45.0005, 45.0006, 45.0007], lon: Array(8).fill(-123), spd: [10, 20, 30, 40, 50, 60, 70, 80] };
    const l = lapLine(tr, { num: 2, time_s: 5, start_t: 1, end_t: 6 }, "MPH")!;
    expect(l.t).toEqual([0, 1, 2, 3, 4, 5]);
    expect(l.d[0]).toBe(0);
    expect(l.d[5]).toBeCloseTo(55.6, 0);
    expect(l.v[0]).toBeCloseTo(20 * 0.44704, 2);
    expect(l.roll).toBeUndefined();
    expect(lapLine(tr, { num: 3, time_s: null, start_t: 6, end_t: null }, "MPH")).toBeNull();
    const withRoll = lapLine({ ...tr, roll: [0, 1, 2, 3, 4, 5, 6, 7] }, { num: 2, time_s: 5, start_t: 1, end_t: 6 }, "KM/H")!;
    expect(withRoll.roll).toEqual([1, 2, 3, 4, 5, 6]);
    expect(withRoll.v[0]).toBeCloseTo(20 / 3.6, 2);
  });

  it("longitudinal g from the speed, and the delta to the best lap by share of the lap", () => {
    const t = Array.from({ length: 41 }, (_, i) => i * 0.25);
    const v = t.map((x) => 30 - 6 * x * 0.5);
    const d = t.map((x) => 30 * x - 1.5 * x * x);
    const l: LapLine = { key: "a", num: 1, label: "", time: 10, t, d, v, lat: t.map(() => 45), lon: t.map(() => -123) };
    const a = longAccel(l);
    expect(a[20]).toBeCloseTo(-3 / G, 2);
    expect(deltaAt(l, l, 50)).toBeCloseTo(0, 6);
    const slow: LapLine = { ...l, t: t.map((x) => x * 1.1) };
    expect(deltaAt(slow, l, d[40])).toBeCloseTo(1, 1);
  });
});

describe("colour ramps", () => {
  it("speed runs slow-red to fast-green and gets lighter the whole way", () => {
    expect(speedColor(10, 10, 50)).toBe(SPEED_STOPS[0]);
    expect(speedColor(50, 10, 50)).toBe(SPEED_STOPS[SPEED_STOPS.length - 1]);
    expect(speedColor(99, 10, 50)).toBe(SPEED_STOPS[SPEED_STOPS.length - 1]);
    expect(speedColor(0, 10, 50)).toBe(SPEED_STOPS[0]);
    let prev = -1;
    for (let v = 10; v <= 50; v += 0.5) {
      const L = luminance(speedColor(v, 10, 50));
      expect(L).toBeGreaterThanOrEqual(prev - 0.004); // 8-bit rounding jitter only
      prev = L;
    }
    // first and last stop far enough apart to tell without hue
    for (let i = 1; i < SPEED_STOPS.length; i++) expect(luminance(SPEED_STOPS[i])).toBeGreaterThan(luminance(SPEED_STOPS[i - 1]));
    expect((luminance(SPEED_STOPS[5]) + 0.05) / (luminance(SPEED_STOPS[0]) + 0.05)).toBeGreaterThan(3);
  });

  it("braking red, coasting grey, accelerating green, split at ±0.1 g", () => {
    expect(accelColor(0)).toBe(COAST);
    expect(accelColor(ACCEL_G * 0.9)).toBe(COAST);
    expect(accelColor(-ACCEL_G * 0.9)).toBe(COAST);
    const red = accelColor(-0.4);
    const green = accelColor(0.25);
    expect(parseInt(red.slice(1, 3), 16)).toBeGreaterThan(parseInt(red.slice(3, 5), 16));
    expect(parseInt(green.slice(3, 5), 16)).toBeGreaterThan(parseInt(green.slice(1, 3), 16));
    // harder braking is deeper red; beyond the end of the ramp it stays put
    expect(luminance(accelColor(-0.5))).toBeLessThan(luminance(accelColor(-0.15)));
    expect(accelColor(-2)).toBe(accelColor(-0.6));
  });

  it("lean: one hue each way, bone upright", () => {
    expect(leanColor(0, 30)).toBe(LEAN_UPRIGHT);
    const l = leanColor(-30, 30);
    const r = leanColor(30, 30);
    expect(parseInt(l.slice(5, 7), 16)).toBeGreaterThan(parseInt(l.slice(1, 3), 16)); // violet
    expect(parseInt(r.slice(1, 3), 16)).toBeGreaterThan(parseInt(r.slice(5, 7), 16)); // amber
  });
});
