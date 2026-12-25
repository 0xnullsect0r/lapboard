/**
 * Sim vs real lap comparison (docs/spec/sim.md, "Compare"). Pure functions over two LapLines that
 * both have real coordinates (a georef sim track, or a fit link's transform), so they share the
 * real road's distance axis. Tested in test/simcompare.test.ts.
 */
import { analyseLaps, analyseLapsOnRoute, interpAt, type Corner, type CornerRun, type LapAnalysis, type LapLine, type RouteRef } from "@/lib/corners";

const R = 6371000;

/** Local metres around a reference point. */
function proj(lat0: number, lon0: number) {
  const k = Math.cos((lat0 * Math.PI) / 180);
  return (lat: number, lon: number): [number, number] => [((lon - lon0) * Math.PI * R * k) / 180, ((lat - lat0) * Math.PI * R) / 180];
}

/** Distance along `l` (m) of the sample nearest to (lat, lon), searched after `after` metres. */
export function distOfPoint(l: LapLine, lat: number, lon: number, after = -1): number {
  const p = proj(lat, lon);
  let best = Infinity;
  // No sample left after `after` (a split at the very end, or out of order): stay at `after` rather
  // than jumping back to 0, which gave sectorDeltas a negative sector and an over-long next one.
  let bd = Math.max(0, after);
  for (let i = 0; i < l.lat.length; i++) {
    if (l.d[i] <= after) continue;
    const [x, y] = p(l.lat[i], l.lon[i]);
    const dd = x * x + y * y;
    if (dd < best) {
      best = dd;
      bd = l.d[i];
    }
  }
  return bd;
}

export interface SectorDelta {
  n: number;
  sim: number;
  real: number;
  delta: number;
}

/** Per-sector times on both laps, cut at the real track's split points (lat, lon). */
export function sectorDeltas(sim: LapLine, real: LapLine, splits: [number, number][]): SectorDelta[] {
  const cut = (l: LapLine) => {
    const ds = [0];
    let after = -1;
    for (const [la, lo] of splits) {
      const d = distOfPoint(l, la, lo, after);
      ds.push(d);
      after = d;
    }
    ds.push(l.d[l.d.length - 1]);
    return ds.map((d) => interpAt(l.d, l.t, d));
  };
  const ts = cut(sim);
  const tr = cut(real);
  const out: SectorDelta[] = [];
  for (let i = 1; i < ts.length; i++) {
    const a = ts[i] - ts[i - 1];
    const b = tr[i] - tr[i - 1];
    out.push({ n: i, sim: +a.toFixed(3), real: +b.toFixed(3), delta: +(a - b).toFixed(3) });
  }
  return out;
}

/**
 * Running time difference (sim minus real, s; below zero = sim ahead) and both speeds (m/s), on
 * `n` points along the real lap's distance. Distances are matched by share of the lap, as the
 * session page's compare does, so a slightly different measured length doesn't pile up.
 */
export function deltaSeries(sim: LapLine, real: LapLine, n = 500) {
  const L = real.d[real.d.length - 1] || 1;
  const S = sim.d[sim.d.length - 1] || 1;
  const d: number[] = [];
  const dt: number[] = [];
  const vs: number[] = [];
  const vr: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * L;
    const xs = (x / L) * S;
    d.push(Math.round(x));
    dt.push(+(interpAt(sim.d, sim.t, xs) - interpAt(real.d, real.t, x)).toFixed(3));
    vs.push(+interpAt(sim.d, sim.v, xs).toFixed(2));
    vr.push(+interpAt(real.d, real.v, x).toFixed(2));
  }
  return { d, dt, sim: vs, real: vr };
}

/** Signed lateral offset (m, + = sim to the right of the real line) at `n` points along the real lap. */
export function lineOffset(sim: LapLine, real: LapLine, n = 400): { d: number[]; m: number[] } {
  const p = proj(real.lat[0], real.lon[0]);
  const sx = sim.lat.map((la, i) => p(la, sim.lon[i]));
  // A lap without coordinates has no line to measure (and sx[bi] below would throw).
  if (!sx.length || !real.lat.length) return { d: [], m: [] };
  const L = real.d[real.d.length - 1] || 1;
  const d: number[] = [];
  const m: number[] = [];
  let j0 = 0;
  for (let k = 0; k < n; k++) {
    const x = (k / (n - 1)) * L;
    const lat = interpAt(real.d, real.lat, x);
    const lon = interpAt(real.d, real.lon, x);
    const lat2 = interpAt(real.d, real.lat, Math.min(L, x + 5));
    const lon2 = interpAt(real.d, real.lon, Math.min(L, x + 5));
    const [px, py] = p(lat, lon);
    const [qx, qy] = p(lat2, lon2);
    const hx = qx - px;
    const hy = qy - py;
    const hl = Math.hypot(hx, hy) || 1;
    // nearest sim sample around the same share of the lap (laps run the same way and start at the line)
    const guess = Math.round((x / L) * (sx.length - 1));
    const span = Math.max(60, Math.round(sx.length * 0.04));
    let best = Infinity;
    let bi = guess;
    for (let j = Math.max(0, Math.min(guess, j0) - span); j < Math.min(sx.length, guess + span); j++) {
      const dd = (sx[j][0] - px) ** 2 + (sx[j][1] - py) ** 2;
      if (dd < best) {
        best = dd;
        bi = j;
      }
    }
    j0 = bi;
    const [ex, ey] = [sx[bi][0] - px, sx[bi][1] - py];
    // right of travel = cross(heading, offset) < 0 in east/north axes
    const side = (hx * ey - hy * ex) / hl;
    d.push(Math.round(x));
    m.push(+(-side).toFixed(2));
  }
  return { d, m };
}

export interface CornerCompare {
  n: number;
  dir: "left" | "right";
  angle: number;
  grade?: number;
  sim: CornerRun | null;
  real: CornerRun | null;
  /** seconds the sim lap gained (+) or lost (−) through the corner window */
  gain: number | null;
  /** metres the sim lap braked later (+) or earlier (−) than the real lap */
  brakeLater: number | null;
  /** peak lateral g in the corner window */
  simG: number | null;
  realG: number | null;
}

/** Corners from the real track (its route's, or found on its fastest lap) measured on both laps. */
export function cornerCompare(
  sim: LapLine,
  real: LapLine,
  realRef: LapLine,
  route: RouteRef | null,
  g?: { sim?: { d: number[]; glat: number[] }; real?: { d: number[]; glat: number[] } },
): { corners: CornerCompare[]; analysis: LapAnalysis | null } {
  const lines = [realRef, ...(real === realRef ? [] : [real]), sim];
  const analysis = (route?.corners.length ? analyseLapsOnRoute(lines, realRef.key, route) : null) ?? analyseLaps(lines, realRef.key);
  if (!analysis) return { corners: [], analysis: null };
  const peak = (s: { d: number[]; glat: number[] } | undefined, a: number, b: number) => {
    if (!s) return null;
    let m = 0;
    for (let i = 0; i < s.d.length; i++) if (s.d[i] >= a && s.d[i] <= b) m = Math.max(m, Math.abs(s.glat[i]));
    return +m.toFixed(2);
  };
  const scale = (real.d[real.d.length - 1] || 1) / (sim.d[sim.d.length - 1] || 1);
  const out = analysis.corners.map((c: Corner, i: number) => {
    const s = analysis.runs[sim.key]?.[i] ?? null;
    const r = analysis.runs[real.key]?.[i] ?? null;
    return {
      n: c.n,
      dir: c.dir,
      angle: Math.round(c.angle),
      grade: c.grade,
      sim: s,
      real: r,
      gain: s && r ? +(r.time - s.time).toFixed(2) : null,
      // each lap's metres scaled to the real lap's length (measured lengths differ by a few tenths of a %)
      brakeLater: s?.brake && r?.brake ? Math.round(s.brake.start * scale - r.brake.start) : null,
      simG: s ? peak(g?.sim, s.from, s.to) : null,
      realG: r ? peak(g?.real, r.from, r.to) : null,
    };
  });
  return { corners: out, analysis };
}

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m ? `${m}:${r.toFixed(1).padStart(4, "0")}` : r.toFixed(1);
};

/** The one-line takeaways at the top of the compare page. */
export function headlines(o: { simTime: number | null; realTime: number | null; sectors: SectorDelta[]; corners: CornerCompare[]; offset: { m: number[] } }): string[] {
  const out: string[] = [];
  if (o.simTime != null && o.realTime != null) {
    const d = o.simTime - o.realTime;
    // Under 0.05 s rounds to 0.0: say so, rather than "0.0 s slower".
    if (Math.abs(d) < 0.05) out.push(`Sim ${fmt(o.simTime)} vs real ${fmt(o.realTime)}: the same time.`);
    else out.push(`Sim ${fmt(o.simTime)} vs real ${fmt(o.realTime)}: ${Math.abs(d).toFixed(1)} s ${d < 0 ? "faster" : "slower"} in the sim.`);
  }
  if (o.sectors.length > 1) {
    const s = [...o.sectors].sort((a, b) => a.delta - b.delta);
    const best = s[0];
    const worst = s[s.length - 1];
    if (best.delta < 0) out.push(`Biggest sim gain in sector ${best.n} (${Math.abs(best.delta).toFixed(1)} s).`);
    if (worst.delta > 0) out.push(`The sim is slower in sector ${worst.n} (+${worst.delta.toFixed(1)} s).`);
  }
  const late = o.corners.filter((c) => c.brakeLater != null).sort((a, b) => Math.abs(b.brakeLater!) - Math.abs(a.brakeLater!))[0];
  if (late && Math.abs(late.brakeLater!) >= 10)
    out.push(`You brake ${Math.abs(late.brakeLater!)} m ${late.brakeLater! > 0 ? "later" : "earlier"} in the sim at C${late.n}.`);
  const fast = o.corners.filter((c) => c.sim && c.real).sort((a, b) => b.sim!.min - b.real!.min - (a.sim!.min - a.real!.min))[0];
  if (fast && fast.sim && fast.real && fast.sim.min - fast.real.min > 1)
    out.push(`C${fast.n}: ${((fast.sim.min - fast.real.min) * 3.6).toFixed(0)} km/h more minimum speed in the sim.`);
  if (o.offset.m.length) {
    const mean = o.offset.m.reduce((a, b) => a + Math.abs(b), 0) / o.offset.m.length;
    out.push(`The two lines are ${mean.toFixed(1)} m apart on average.`);
  }
  return out;
}

/** g-g points (lateral, longitudinal) of a lap, at most `n`. */
export function ggPoints(glat: number[], glong: number[], n = 1500): [number, number][] {
  const step = Math.max(1, Math.floor(glat.length / n));
  const out: [number, number][] = [];
  // Dropouts (NaN) are skipped: they'd serialise as null points in the chart.
  for (let i = 0; i < glat.length; i += step) if (Number.isFinite(glat[i]) && Number.isFinite(glong[i])) out.push([+glat[i].toFixed(2), +glong[i].toFixed(2)]);
  return out;
}
