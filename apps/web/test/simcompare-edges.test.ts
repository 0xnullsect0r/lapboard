import { describe, expect, it } from "vitest";
import type { LapLine } from "@/lib/corners";
import { distOfPoint, ggPoints, headlines, lineOffset } from "@/lib/simcompare";
import { fitSimilarity } from "@/lib/simfit";

function straight(n = 50): LapLine {
  const l: LapLine = { key: "a", num: 1, label: "a", time: null, t: [], d: [], lat: [], lon: [], v: [] };
  for (let i = 0; i < n; i++) {
    l.lat.push(45 + (i * 10) / 111320);
    l.lon.push(-123);
    l.d.push(i * 10);
    l.t.push(i);
    l.v.push(10);
  }
  return l;
}

describe("sim compare edge cases", () => {
  it("a split past the last sample stays at `after` instead of jumping back to 0", () => {
    const l = straight();
    expect(distOfPoint(l, l.lat[49], l.lon[49], 490)).toBe(490);
  });

  it("a lap without coordinates has no offset line (no throw)", () => {
    const empty: LapLine = { key: "e", num: 1, label: "e", time: null, t: [], d: [], lat: [], lon: [], v: [] };
    expect(lineOffset(empty, straight())).toEqual({ d: [], m: [] });
  });

  it("a near-identical lap time reads as the same time, not 0.0 s slower", () => {
    const h = headlines({ simTime: 60.02, realTime: 60, sectors: [], corners: [], offset: { m: [] } });
    expect(h[0]).toContain("the same time");
  });

  it("g-g points skip NaN dropouts", () => {
    expect(ggPoints([0.1, NaN, 0.3], [0.2, 0.5, NaN])).toEqual([[0.1, 0.2]]);
  });

  it("a fit with too few points reports an infinite residual, not NaN", () => {
    const f = fitSimilarity({ x: [0, 1], y: [0, 0] }, { x: [0, 1, 2, 3], y: [0, 0, 1, 1] });
    expect(f.residual).toBe(Infinity);
  });
});
