import { describe, expect, it } from "vitest";
import { autoHeading, DefinitionInput, definitionKey, definitionWarnings, previewTiming, type TimingPointT } from "@/lib/trackdef";

const P = (lat: number, lon: number, extra: Partial<TimingPointT> = {}): TimingPointT => ({ lat, lon, radius: 20, heading: null, ...extra });
// ~111 m per 0.001° of latitude
const finish = P(45.1093, -123.432089);
const split = P(45.1103, -123.432089);

describe("definition validation", () => {
  it("accepts a circuit and fills defaults", () => {
    const r = DefinitionInput.safeParse({ mode: "circuit", finish: { lat: 45.1, lon: -123.4 }, splits: [{ lat: 45.2, lon: -123.4, heading: 92 }], start: P(1, 1) });
    expect(r.success).toBe(true);
    expect(r.data!.finish.radius).toBe(20);
    expect(r.data!.finish.heading).toBeNull();
    expect(r.data!.splits[0].heading).toBe(92);
    expect(r.data!.start).toBeNull(); // circuits have no separate start
  });

  it.each([
    ["radius below 5", { mode: "circuit", finish: { ...finish, radius: 4 } }],
    ["radius above 200", { mode: "circuit", finish: { ...finish, radius: 201 } }],
    ["heading 360", { mode: "circuit", finish: { ...finish, heading: 360 } }],
    ["negative heading", { mode: "circuit", finish: { ...finish, heading: -1 } }],
    ["latitude out of range", { mode: "circuit", finish: { ...finish, lat: 91 } }],
    ["circuit without finish", { mode: "circuit", finish: null }],
    ["segment without start", { mode: "segment", finish }],
    ["segment without finish", { mode: "segment", start: finish }],
    ["31 splits", { mode: "circuit", finish, splits: Array.from({ length: 31 }, (_, i) => P(45 + i * 0.01, -123)) }],
    ["unknown mode", { mode: "drag", finish }],
  ])("rejects %s", (_n, body) => {
    expect(DefinitionInput.safeParse(body).success).toBe(false);
  });

  it("accepts radius 5 and 200, heading 0 and 359, 30 splits", () => {
    expect(DefinitionInput.safeParse({ mode: "circuit", finish: { ...finish, radius: 5, heading: 0 } }).success).toBe(true);
    expect(DefinitionInput.safeParse({ mode: "circuit", finish: { ...finish, radius: 200, heading: 359 } }).success).toBe(true);
    const splits = Array.from({ length: 30 }, (_, i) => P(46 + i * 0.01, -123));
    expect(DefinitionInput.safeParse({ mode: "circuit", finish, splits }).success).toBe(true);
  });

  it("needs 10 m between points and says which", () => {
    const close = P(finish.lat + 0.00007, finish.lon); // ~8 m
    const r = DefinitionInput.safeParse({ mode: "circuit", finish, splits: [split, close] });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0].message).toMatch(/^Split 2 is 8 m from Start\/finish — points need 10 m between them$/);
    const seg = DefinitionInput.safeParse({ mode: "segment", start: finish, finish: P(finish.lat + 0.00005, finish.lon) });
    expect(seg.success).toBe(false);
  });
});

describe("layout key", () => {
  it("matches the worker's definition_key format", () => {
    expect(definitionKey({ mode: "circuit", start: null, finish, splits: [split] })).toBe("def:circuit||45.10930,-123.43209|45.11030,-123.43209");
    expect(definitionKey({ mode: "segment", start: split, finish, splits: [] })).toBe("def:segment|45.11030,-123.43209|45.10930,-123.43209");
  });
});

/** A 1 km-circumference circle driven at 25 m/s, 4 Hz, starting at the finish heading east (clockwise from north). */
function circle(laps: number) {
  const r = 1000 / (2 * Math.PI);
  const lat0 = 45;
  const lon0 = -123;
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  const t: number[] = [];
  const points: [number, number][] = [];
  const mps: number[] = [];
  const period = 1000 / 25;
  for (let s = 0; s <= laps * period + 5; s += 0.25) {
    const a = (2 * Math.PI * s) / period; // angle from north, clockwise
    t.push(s);
    points.push([lat0 + (r * Math.cos(a)) / 111320, lon0 + (r * Math.sin(a)) / kx]);
    mps.push(25);
  }
  const at = (a: number) => P(lat0 + (r * Math.cos(a)) / 111320, lon0 + (r * Math.sin(a)) / kx);
  return { line: { t, points, mps }, at };
}

describe("editor preview timing", () => {
  it("times laps and sectors like the worker", () => {
    const { line, at } = circle(5);
    const def = { mode: "circuit" as const, start: null, finish: at(0.3), splits: [at(1.5), at(3), at(4.5)] };
    const r = previewTiming(line, def);
    expect(r.laps.length).toBe(5);
    for (const l of r.laps) expect(l.time).toBeCloseTo(40, 1);
    expect(r.sectors).toBe(4);
    expect(r.completeMin).toBe(4);
  });

  it("ignores passes in the wrong direction", () => {
    const { line, at } = circle(3);
    const f = at(0.3);
    // heading east-ish at the top of a clockwise circle; 180° off means no laps
    const r = previewTiming(line, { mode: "circuit", start: null, finish: { ...f, heading: 290 }, splits: [] });
    expect(r.laps.length).toBe(0);
  });

  it("times a point-to-point run", () => {
    const { line, at } = circle(1);
    const r = previewTiming(line, { mode: "segment", start: at(0.5), finish: at(3.5), splits: [at(2)] });
    expect(r.laps.length).toBe(1);
    expect(r.laps[0].time).toBeCloseTo((40 * 3) / (2 * Math.PI), 0);
    expect(r.completeMin).toBe(2);
  });

  it("takes the heading from nearby driving and warns about unreachable points", () => {
    const { line, at } = circle(1);
    const lines = [{ sessionId: "a", startedAt: 0, points: line.points }];
    const top = at(0);
    expect(autoHeading(lines, top.lat, top.lon)).toBeGreaterThanOrEqual(85);
    expect(autoHeading(lines, top.lat, top.lon)).toBeLessThanOrEqual(95);
    expect(autoHeading(lines, top.lat + 0.01, top.lon)).toBeNull();
    const w = definitionWarnings({ mode: "circuit", start: null, finish: top, splits: [P(top.lat + 0.001, top.lon), { ...at(2), radius: 80 }] }, lines);
    expect(w.some((x) => x.level === "warn" && /^Split 1: none of your recent laps came within its radius \(closest \d+ m\)$/.test(x.text))).toBe(true);
    expect(w.some((x) => /^Split 2: radius 80 m may trigger on nearby roads$/.test(x.text))).toBe(true);
    expect(w.some((x) => x.level === "error")).toBe(false);
  });
});
