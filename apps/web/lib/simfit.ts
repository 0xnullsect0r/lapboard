/**
 * 2D similarity fit (rotation, uniform scale, translation) of one driven line onto another: the
 * "fit link" between a sim track without georef and a real track (docs/spec/sim.md, "Linking").
 * Iterative closest point with Umeyama's closed-form step, started from several headings (or the
 * user's start/finish marks) so it doesn't settle in a wrong local minimum. Pure; tested in
 * test/simfit.test.ts.
 */
export interface Line {
  x: number[];
  y: number[];
}
export interface Similarity {
  s: number;
  cos: number;
  sin: number;
  tx: number;
  ty: number;
  /** Mean distance (m) from the transformed source line to the target line. */
  residual: number;
}

const apply = (t: Omit<Similarity, "residual">, x: number, y: number): [number, number] => [t.s * (t.cos * x - t.sin * y) + t.tx, t.s * (t.sin * x + t.cos * y) + t.ty];

function subsample(l: Line, n: number): Line {
  const step = Math.max(1, Math.floor(l.x.length / n));
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < l.x.length; i += step) {
    x.push(l.x[i]);
    y.push(l.y[i]);
  }
  return { x, y };
}

/** A grid index over the target so nearest-point lookups stay fast. */
class Grid {
  private cells = new Map<string, number[]>();
  constructor(
    private l: Line,
    private size: number,
  ) {
    for (let i = 0; i < l.x.length; i++) {
      const k = this.key(Math.floor(l.x[i] / size), Math.floor(l.y[i] / size));
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    }
  }
  private key = (i: number, j: number) => `${i},${j}`;
  nearest(x: number, y: number): [number, number] {
    const ci = Math.floor(x / this.size);
    const cj = Math.floor(y / this.size);
    let best = -1;
    let bd = Infinity;
    for (let r = 0; r < 64; r++) {
      for (let i = ci - r; i <= ci + r; i++) {
        for (let j = cj - r; j <= cj + r; j++) {
          if (r && Math.abs(i - ci) !== r && Math.abs(j - cj) !== r) continue;
          for (const k of this.cells.get(this.key(i, j)) ?? []) {
            const d = (this.l.x[k] - x) ** 2 + (this.l.y[k] - y) ** 2;
            if (d < bd) {
              bd = d;
              best = k;
            }
          }
        }
      }
      // Found something, and the next ring can't be nearer than what we have.
      if (best >= 0 && Math.sqrt(bd) <= r * this.size) break;
    }
    if (best < 0) {
      for (let k = 0; k < this.l.x.length; k++) {
        const d = (this.l.x[k] - x) ** 2 + (this.l.y[k] - y) ** 2;
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
    }
    return [best, Math.sqrt(bd)];
  }
}

/** Umeyama: the similarity taking points a onto points b (least squares). */
function umeyama(ax: number[], ay: number[], bx: number[], by: number[]): Omit<Similarity, "residual"> {
  const n = ax.length;
  let max = 0, may = 0, mbx = 0, mby = 0;
  for (let i = 0; i < n; i++) {
    max += ax[i];
    may += ay[i];
    mbx += bx[i];
    mby += by[i];
  }
  max /= n;
  may /= n;
  mbx /= n;
  mby /= n;
  let sxx = 0, sxy = 0, va = 0;
  for (let i = 0; i < n; i++) {
    const px = ax[i] - max, py = ay[i] - may, qx = bx[i] - mbx, qy = by[i] - mby;
    sxx += px * qx + py * qy; // cos part
    sxy += px * qy - py * qx; // sin part
    va += px * px + py * py;
  }
  const ang = Math.atan2(sxy, sxx);
  const s = va > 0 ? Math.hypot(sxx, sxy) / va : 1;
  const cos = Math.cos(ang), sin = Math.sin(ang);
  return { s, cos, sin, tx: mbx - s * (cos * max - sin * may), ty: mby - s * (sin * max + cos * may) };
}

function lengthOf(l: Line) {
  let d = 0;
  for (let i = 1; i < l.x.length; i++) d += Math.hypot(l.x[i] - l.x[i - 1], l.y[i] - l.y[i - 1]);
  return d;
}

function icp(src: Line, grid: Grid, dst: Line, t0: Omit<Similarity, "residual">, iters = 40, fixScale = false): Similarity {
  let t = t0;
  let res = Infinity;
  for (let it = 0; it < iters; it++) {
    const bx: number[] = [], by: number[] = [], ax: number[] = [], ay: number[] = [];
    let sum = 0;
    const ds: number[] = [];
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < src.x.length; i++) {
      const [x, y] = apply(t, src.x[i], src.y[i]);
      const [k, d] = grid.nearest(x, y);
      pairs.push([i, k, d]);
      ds.push(d);
      sum += d;
    }
    // Trim the worst 10 % (pit lanes, detours) from each step.
    const cut = [...ds].sort((p, q) => p - q)[Math.floor(ds.length * 0.9)] ?? Infinity;
    for (const [i, k, d] of pairs) {
      if (d > cut) continue;
      ax.push(src.x[i]);
      ay.push(src.y[i]);
      bx.push(dst.x[k]);
      by.push(dst.y[k]);
    }
    const r = sum / src.x.length;
    if (ax.length < 3) break;
    const next = umeyama(ax, ay, bx, by);
    if (fixScale) {
      next.s = t.s;
    }
    const done = Math.abs(res - r) < 1e-3;
    res = r;
    t = next;
    if (done) break;
  }
  // Final residual with the final transform.
  let sum = 0;
  for (let i = 0; i < src.x.length; i++) sum += grid.nearest(...apply(t, src.x[i], src.y[i]))[1];
  return { ...t, residual: sum / src.x.length };
}

/** Sim tracks are close to 1:1 with their real road; a fitted scale outside this is a collapse. */
const MIN_SCALE = 0.2;
const MAX_SCALE = 5;

/** Mean distance (m) from the target's points to the transformed source line. */
function reverseResidual(src: Line, dst: Line, t: Omit<Similarity, "residual">): number {
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < src.x.length; i++) {
    const [a, b] = apply(t, src.x[i], src.y[i]);
    x.push(a);
    y.push(b);
  }
  const g = new Grid({ x, y }, 25);
  let sum = 0;
  for (let i = 0; i < dst.x.length; i++) sum += g.nearest(dst.x[i], dst.y[i])[1];
  return sum / dst.x.length;
}

/**
 * Fits `src` onto `dst`. With `marks` (one point on each line, e.g. both start/finish lines) the
 * search starts there; otherwise from 12 headings around the centroids. Scale starts from the
 * length ratio (a sim track is usually 1:1 with its real road).
 */
export function fitSimilarity(srcFull: Line, dstFull: Line, marks?: { src: [number, number]; dst: [number, number] }): Similarity {
  // Too few points to fit: identity with an infinite residual (it used to come back as NaN, which
  // compares false against the 15 m warning, so a non-fit read as fine).
  if (srcFull.x.length < 3 || dstFull.x.length < 3) return { s: 1, cos: 1, sin: 0, tx: 0, ty: 0, residual: Infinity };
  const src = subsample(srcFull, 400);
  const dst = subsample(dstFull, 6000);
  const grid = new Grid(dst, 25);
  const cx = (l: Line) => l.x.reduce((a, b) => a + b, 0) / l.x.length;
  const cy = (l: Line) => l.y.reduce((a, b) => a + b, 0) / l.y.length;
  const ratio = lengthOf(dstFull) / Math.max(1, lengthOf(srcFull));
  const s0 = Number.isFinite(ratio) && ratio > 0.5 && ratio < 2 ? ratio : 1;
  const [ox, oy] = marks ? marks.src : [cx(src), cy(src)];
  const [px, py] = marks ? marks.dst : [cx(dst), cy(dst)];
  let best: Similarity | null = null;
  for (let k = 0; k < 12; k++) {
    const ang = (k / 12) * 2 * Math.PI;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const t0 = { s: s0, cos, sin, tx: px - s0 * (cos * ox - sin * oy), ty: py - s0 * (sin * ox + cos * oy) };
    // A few steps with the scale held, then free.
    const warm = icp(src, grid, dst, t0, 8, true);
    let r = icp(src, grid, dst, warm, 40);
    // ICP can shrink the source onto a few target points (scale -> 0): the one-way residual is then
    // ~0, a "perfect" fit that maps the whole sim track to one spot. Outside a sane scale band, score
    // it by how far the target lies from the transformed source instead, so it loses and warns.
    if (!(r.s > MIN_SCALE && r.s < MAX_SCALE)) r = { ...r, residual: Math.max(r.residual, reverseResidual(src, dst, r)) };
    if (!best || r.residual < best.residual) best = r;
  }
  return best!;
}
