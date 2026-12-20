import { describe, expect, it } from "vitest";
import type { LapLine } from "@/lib/corners";
import { cornerCompare, deltaSeries, headlines, lineOffset, sectorDeltas } from "@/lib/simcompare";

const M = 111320;
/** A loop with a few distinct bends around (45, -123), driven at speed v(s) (m/s), `shift` m to the right. */
function lap(key: string, speed: (s: number) => number, shift = 0): LapLine {
  const pts: [number, number][] = [];
  const N = 3000;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * 2 * Math.PI;
    const r = 800 + 220 * Math.sin(3 * a) + 90 * Math.cos(7 * a);
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const l: LapLine = { key, num: 1, label: key, time: null, t: [0], d: [0], lat: [], lon: [], v: [] };
  const k = Math.cos((45 * Math.PI) / 180);
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    // right of travel (counter-clockwise loop) = outward normal
    const [nx, ny] = (() => {
      const [a, b] = pts[Math.min(i + 1, pts.length - 1)];
      const [c, d] = pts[Math.max(i - 1, 0)];
      const hx = a - c;
      const hy = b - d;
      const h = Math.hypot(hx, hy) || 1;
      return [hy / h, -hx / h];
    })();
    l.lat.push(45 + (y + ny * shift) / M);
    l.lon.push(-123 + (x + nx * shift) / (M * k));
    if (i) {
      const step = Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
      l.d.push(l.d[i - 1] + step);
      l.t.push(l.t[i - 1] + step / speed(l.d[i]));
    }
    l.v.push(speed(l.d[i]));
  }
  l.time = l.t[l.t.length - 1];
  return l;
}

describe("sim vs real compare", () => {
  const real = lap("real", () => 30);
  const sim = lap("sim", (s) => (s < 2000 ? 33 : 30), 3);

  it("cumulative delta: the sim gains in the first 2 km, then holds", () => {
    const d = deltaSeries(sim, real);
    const at = (m: number) => d.dt[d.d.findIndex((x) => x >= m)];
    expect(at(1000)).toBeLessThan(-2);
    expect(Math.abs(d.dt[d.dt.length - 1] - (sim.time! - real.time!))).toBeLessThan(0.2);
    expect(d.sim[10]).toBeCloseTo(33, 0);
  });

  it("sector deltas at the real track's splits sum to the lap difference", () => {
    const i1 = 1000;
    const i2 = 2000;
    const splits: [number, number][] = [
      [real.lat[i1], real.lon[i1]],
      [real.lat[i2], real.lon[i2]],
    ];
    const s = sectorDeltas(sim, real, splits);
    expect(s.length).toBe(3);
    expect(s[0].delta).toBeLessThan(0);
    expect(s.reduce((a, b) => a + b.delta, 0)).toBeCloseTo(sim.time! - real.time!, 1);
  });

  it("lateral offset: the sim line 3 m to the right reads +3 m", () => {
    const o = lineOffset(sim, real);
    const mid = o.m.slice(20, -20);
    const mean = mid.reduce((a, b) => a + b, 0) / mid.length;
    expect(mean).toBeGreaterThan(2.3);
    expect(mean).toBeLessThan(3.7);
  });

  it("corners found on the real lap are measured on both, numbered the same", () => {
    const { corners } = cornerCompare(sim, real, real, null);
    expect(corners.length).toBeGreaterThan(2);
    expect(corners.every((c) => c.sim && c.real)).toBe(true);
    expect(corners.map((c) => c.n)).toEqual(corners.map((_, i) => i + 1));
    const h = headlines({ simTime: sim.time, realTime: real.time, sectors: [], corners, offset: lineOffset(sim, real) });
    expect(h[0]).toMatch(/faster in the sim/);
  });
});
