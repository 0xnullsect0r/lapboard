/**
 * A synthetic circuit for tests (and local demo data): a 600 × 300 m rounded rectangle driven
 * anticlockwise, with an out lap, `laps` timed laps and an in lap, as the worker's analysis JSON.
 * No imports, so plain Node can load it too (type stripping).
 */
export const LAT0 = 45.1;
export const LON0 = -123.4;
const KX = Math.cos((LAT0 * Math.PI) / 180);
const ll = (x: number, y: number): [number, number] => [LAT0 + y / 111320, LON0 + x / (111320 * KX)];

const W = 600;
const H = 300;
const R = 40;
const SX = W - 2 * R;
const SY = H - 2 * R;
const ARC = (Math.PI * R) / 2;
export const LOOP_M = 2 * SX + 2 * SY + 4 * ARC;

/** Position (m) and heading on the loop at distance s from the middle of the bottom straight. */
export function loopXY(s0: number): { x: number; y: number } {
  let s = (((s0 + SX / 2) % LOOP_M) + LOOP_M) % LOOP_M;
  const segs: [number, (u: number) => [number, number]][] = [
    [SX, (u) => [R + u, 0]],
    [ARC, (u) => { const a = -Math.PI / 2 + u / R; return [W - R + R * Math.cos(a), R + R * Math.sin(a)]; }],
    [SY, (u) => [W, R + u]],
    [ARC, (u) => { const a = u / R; return [W - R + R * Math.cos(a), H - R + R * Math.sin(a)]; }],
    [SX, (u) => [W - R - u, H]],
    [ARC, (u) => { const a = Math.PI / 2 + u / R; return [R + R * Math.cos(a), H - R + R * Math.sin(a)]; }],
    [SY, (u) => [0, H - R - u]],
    [ARC, (u) => { const a = Math.PI + u / R; return [R + R * Math.cos(a), R + R * Math.sin(a)]; }],
  ];
  for (const [len, f] of segs) {
    if (s <= len) {
      const [x, y] = f(s);
      return { x: x - W / 2, y: y - H / 2 };
    }
    s -= len;
  }
  return { x: -W / 2 + R, y: -H / 2 };
}

/** Distances (from the finish) of the four corner middles. */
const C1 = SX / 2 + ARC / 2;
const CORNERS = [C1, C1 + SY + ARC, C1 + SY + SX + 2 * ARC, C1 + 2 * SY + SX + 3 * ARC];
function cornerDist(s: number): number {
  const u = ((s % LOOP_M) + LOOP_M) % LOOP_M;
  return Math.min(...CORNERS.flatMap((c) => [Math.abs(u - c), Math.abs(u - c - LOOP_M), Math.abs(u - c + LOOP_M)]));
}

/** The route of the loop, a point every 5 m, for PUT /route. */
export function loopRoute(): [number, number][] {
  const pts: [number, number][] = [];
  for (let s = 0; s < LOOP_M; s += 5) {
    const p = loopXY(s);
    pts.push(ll(p.x, p.y));
  }
  return pts;
}

/** Splits at a third and two thirds of the lap. */
export const loopSplits = (): [number, number][] => [LOOP_M / 3, (2 * LOOP_M) / 3].map((s) => { const p = loopXY(s); return ll(p.x, p.y); });
export const loopFinish = (): [number, number] => ll(loopXY(0).x, loopXY(0).y);

/**
 * The worker's analysis of a session driving the loop: 4 Hz trace (mph), laps and sectors.
 * `pace` scales each timed lap's speed (1 = 30 m/s straights, 13 m/s corners).
 */
export function loopAnalysis(o: { pace: number[]; track?: string; startedAt?: number; key?: string; hz?: number }) {
  const hz = o.hz ?? 4;
  const dt = 1 / hz;
  const t: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  const spd: number[] = [];
  const alt: number[] = [];
  const roll: number[] = [];
  const n = o.pace.length;
  // out lap starts 200 m before the line; in lap ends 250 m after the last crossing
  let s = -200;
  let time = 0;
  const end = n * LOOP_M + 250;
  // crossing time of every third of a lap: marks[3i] is the line at the start of lap i + 1
  const targets = Array.from({ length: 3 * n + 1 }, (_, j) => (j * LOOP_M) / 3);
  const marks: number[] = [];
  while (s <= end) {
    const lap = Math.max(0, Math.min(n - 1, Math.floor(s / LOOP_M)));
    const pace = s < 0 ? 0.8 : s > n * LOOP_M ? 0.6 : o.pace[lap];
    const v = Math.min(time * 6 + 2, (13 + 17 * Math.min(1, cornerDist(s) / 140)) * pace);
    const p = loopXY(s);
    const [la, lo] = ll(p.x, p.y);
    t.push(+time.toFixed(2));
    lat.push(+la.toFixed(7));
    lon.push(+lo.toFixed(7));
    spd.push(+(v / 0.44704).toFixed(2));
    alt.push(+(300 + 12 * Math.sin((2 * Math.PI * s) / LOOP_M)).toFixed(1));
    roll.push(+(cornerDist(s) < ARC / 2 + 10 ? -18 * pace : 0).toFixed(1));
    const ds = v * dt;
    while (marks.length < targets.length && s + ds >= targets[marks.length]) marks.push(time + ((targets[marks.length] - s) / ds) * dt);
    s += ds;
    time += dt;
  }
  const r3 = (x: number) => +x.toFixed(3);
  const line = (i: number) => marks[3 * i];
  const laps = [{ num: 0, start_t: 0, end_t: r3(line(0)), time_s: null as number | null, vmax: 60 as number | null }];
  for (let i = 0; i < n; i++) laps.push({ num: i + 1, start_t: r3(line(i)), end_t: r3(line(i + 1)), time_s: r3(line(i + 1) - line(i)), vmax: +(67 * o.pace[i]).toFixed(1) });
  laps.push({ num: n + 1, start_t: r3(line(n)), end_t: r3(time), time_s: null, vmax: 40 });
  const sectors: { lap: number; sector: number; start_t: number; end_t: number; time_s: number; complete: boolean }[] = [];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) {
      const a = marks[3 * i + k];
      const b = marks[3 * i + k + 1];
      sectors.push({ lap: i + 1, sector: k + 1, start_t: r3(a), end_t: r3(b), time_s: r3(b - a), complete: true });
    }
  return {
    track: o.track ?? "Test Loop",
    started_at: o.startedAt ?? 1796267797,
    duration_s: r3(time),
    distance_m: +(end + 200).toFixed(1),
    vmax: Math.max(...spd),
    unit: "MPH" as const,
    layout: { key: o.key ?? "loop", finish: loopFinish(), splits: loopSplits() },
    laps,
    sectors,
    extra: [],
    trace: { hz, t, lat, lon, spd, alt, roll },
    meta: {},
  };
}
