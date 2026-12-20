import { projector } from "@/lib/geo";

/**
 * The sim and real lines on one plane (SVG, no tiles): real dashed, sim solid and brighter where the
 * two lines are further apart (one hue, more opacity = more metres). docs/spec/sim.md, "Compare".
 */
export function CompareMap({
  sim,
  real,
  offset,
  w = 640,
  h = 480,
  className = "",
}: {
  sim: { lat: number[]; lon: number[]; d: number[] };
  real: { lat: number[]; lon: number[] };
  offset: { d: number[]; m: number[] };
  w?: number;
  h?: number;
  className?: string;
}) {
  const p = projector([...real.lat, ...sim.lat], [...real.lon, ...sim.lon], w, h);
  const path = (lat: number[], lon: number[]) => {
    const step = Math.max(1, Math.floor(lat.length / 1200));
    let s = "";
    for (let i = 0; i < lat.length; i += step) {
      const [x, y] = p(lat[i], lon[i]);
      s += `${s ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    }
    return s;
  };
  // sim segments bucketed by |offset| (0–2, 2–5, 5–10, 10+ m)
  const L = sim.d[sim.d.length - 1] || 1;
  const R = offset.d[offset.d.length - 1] || 1;
  const off = (d: number) => {
    const x = (d / L) * R;
    let j = 0;
    while (j < offset.d.length - 1 && offset.d[j + 1] < x) j++;
    return Math.abs(offset.m[j] ?? 0);
  };
  const buckets: string[][] = [[], [], [], []];
  const step = Math.max(1, Math.floor(sim.lat.length / 1500));
  for (let i = step; i < sim.lat.length; i += step) {
    const o = off(sim.d[i]);
    const k = o < 2 ? 0 : o < 5 ? 1 : o < 10 ? 2 : 3;
    const [x0, y0] = p(sim.lat[i - step], sim.lon[i - step]);
    const [x1, y1] = p(sim.lat[i], sim.lon[i]);
    buckets[k].push(`M${x0.toFixed(1)},${y0.toFixed(1)}L${x1.toFixed(1)},${y1.toFixed(1)}`);
  }
  const alpha = [0.35, 0.6, 0.85, 1];
  return (
    <figure className={className}>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" role="img" aria-label="Sim and real driving lines on one map">
        <path d={path(real.lat, real.lon)} fill="none" stroke="var(--label)" strokeWidth={2} strokeDasharray="6 4" />
        {buckets.map((b, k) => (b.length ? <path key={k} d={b.join("")} fill="none" stroke="var(--accent-bright)" strokeOpacity={alpha[k]} strokeWidth={2} strokeLinecap="round" /> : null))}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-paper">
        <span className="inline-flex items-center gap-2">
          <svg width="22" height="6" aria-hidden>
            <line x1="0" x2="22" y1="3" y2="3" stroke="var(--label)" strokeWidth="2" strokeDasharray="6 4" />
          </svg>
          Real lap
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="22" height="6" aria-hidden>
            <line x1="0" x2="22" y1="3" y2="3" stroke="var(--accent-bright)" strokeWidth="2" />
          </svg>
          Sim lap, brighter = further from the real line (2, 5, 10 m steps)
        </span>
      </figcaption>
    </figure>
  );
}
