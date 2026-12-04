import { describe, expect, it } from "vitest";
import { lapLine, longAccel } from "@/lib/corners";
import type { Trace } from "@/lib/data";
import { buildTimeline, frameAt, headingAt, indexAt, segAt, timeOfSample, windowTimes } from "@/lib/replay";
import { loopAnalysis } from "./fixtures/loop";

const a = loopAnalysis({ pace: [1, 1.05, 0.97] });
const trace = a.trace as unknown as Trace;
const timed = a.laps.filter((l) => l.num >= 1 && l.time_s != null);
const lines = timed.map((l) => lapLine(trace, l, "MPH", String(l.num), `Lap ${l.num}`)!);
const starts = Object.fromEntries(timed.map((l) => [String(l.num), l.start_t]));

describe("replay timeline", () => {
  it("lays the laps end to end in session time with a tick per lap", () => {
    const tl = buildTimeline(lines, starts);
    expect(tl.segs.map((s) => s.key)).toEqual(["1", "2", "3"]);
    expect(tl.t0).toBe(timed[0].start_t);
    expect(tl.t1).toBeCloseTo(timed[2].end_t!, 0);
    expect(tl.ticks.map((t) => t.label)).toEqual(["Lap 1", "Lap 2", "Lap 3"]);
    expect(segAt(tl, timed[1].start_t + 1)!.key).toBe("2");
    expect(segAt(tl, -5)!.key).toBe("1");
  });

  it("gives a line from another session (no start) a timeline of its own when selected", () => {
    const pb = { ...lines[1], key: "pb", label: "PB Dec 1" };
    const tl = buildTimeline([...lines, pb], starts, "pb");
    expect(tl.segs.map((s) => s.key)).toEqual(["pb"]);
    expect(tl.t0).toBe(0);
  });

  it("reads speed, lap time, distance, g, lean, altitude and gap at any moment", () => {
    const tl = buildTimeline(lines, starts);
    const best = lines[1];
    const t = timed[2].start_t + 5;
    const f = frameAt(tl, t, best, longAccel)!;
    expect(f.key).toBe("3");
    expect(f.lapT).toBeCloseTo(5, 5);
    expect(f.d).toBeGreaterThan(50);
    expect(f.v).toBeGreaterThan(5);
    expect(f.g).toBeDefined();
    expect(f.roll).toBeDefined();
    expect(f.alt).toBeGreaterThan(280);
    // lap 3 is slower than the best lap, so it is behind (positive gap)
    expect(f.delta!).toBeGreaterThan(0);
    // on the best lap there is no gap
    expect(frameAt(tl, timed[1].start_t + 5, best)!.delta).toBeUndefined();
    // first straight runs east
    expect(f.heading).toBeGreaterThan(45);
    expect(f.heading).toBeLessThan(135);
  });

  it("maps samples and corner windows to session time", () => {
    const tl = buildTimeline(lines, starts);
    const l = lines[0];
    expect(timeOfSample(tl, "1", 10)).toBeCloseTo(timed[0].start_t + l.t[10], 6);
    expect(timeOfSample(tl, "nope", 1)).toBeNull();
    const w = windowTimes(tl, "1", 100, 200)!;
    expect(w[0]).toBeGreaterThan(timed[0].start_t);
    expect(w[1]).toBeGreaterThan(w[0]);
    expect(indexAt(l, l.t[7])).toBeCloseTo(7, 6);
    expect(headingAt(l, 0)).toBeGreaterThanOrEqual(0);
  });
});
