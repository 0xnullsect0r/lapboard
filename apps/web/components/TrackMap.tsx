import type { Trace } from "@/lib/data";
import { projector, sliceIdx } from "@/lib/geo";

/**
 * The driven line as SVG, coloured by speed (dim → amber), with the
 * start/finish flag and split markers. `range` limits it to one lap.
 */
export function TrackMap({
  trace,
  range,
  finish,
  splits = [],
  w = 520,
  h = 360,
  className = "",
  animate = true,
  zones = [],
}: {
  trace: Trace;
  range?: [number, number];
  finish?: [number, number] | null;
  splits?: [number, number][];
  w?: number;
  h?: number;
  className?: string;
  animate?: boolean;
  /** Lapboard timing points: each trigger radius (metres) and heading arrow. */
  zones?: { lat: number; lon: number; radius: number; heading: number | null }[];
}) {
  const [a, b] = range ? sliceIdx(trace, range[0], range[1]) : [0, trace.t.length - 1];
  const lat = trace.lat.slice(a, b + 1);
  const lon = trace.lon.slice(a, b + 1);
  const spd = trace.spd.slice(a, b + 1);
  if (lat.length < 2) return <div className={`grid place-items-center text-xs text-dim ${className}`}>No GPS trace.</div>;
  const p = projector(lat, lon, w, h);
  const vmax = Math.max(...spd) || 1;
  const step = Math.max(1, Math.floor(lat.length / 900));
  const pts: [number, number][] = [];
  const vs: number[] = [];
  for (let i = 0; i < lat.length; i += step) {
    pts.push(p(lat[i], lon[i]));
    vs.push(spd[i]);
  }
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  // Bucket segments by speed so the path stays a handful of elements.
  const buckets: string[][] = [[], [], [], [], []];
  for (let i = 1; i < pts.length; i++) {
    const k = Math.min(4, Math.floor(((vs[i] + vs[i - 1]) / 2 / vmax) * 5));
    buckets[k].push(`M${pts[i - 1][0].toFixed(1)},${pts[i - 1][1].toFixed(1)}L${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}`);
  }
  const alpha = [0.25, 0.4, 0.6, 0.8, 1];
  const fin = finish ? p(finish[0], finish[1]) : null;
  const zoneEls = zones.map((z, i) => {
    const [x, y] = p(z.lat, z.lon);
    const r = Math.max(2, Math.abs(p(z.lat + z.radius / 111320, z.lon)[1] - y));
    return (
      <g key={`z${i}`}>
        <circle cx={x} cy={y} r={r} fill="var(--accent)" fillOpacity={0.1} stroke="var(--accent)" strokeOpacity={0.6} strokeWidth={1} />
        {z.heading != null && (
          <g transform={`translate(${x},${y}) rotate(${z.heading})`}>
            <path d={`M0 ${-r - 2}L0 ${-r - 12}`} stroke="var(--accent)" strokeWidth={1.5} />
            <path d={`M-3.5 ${-r - 9}L0 ${-r - 15}L3.5 ${-r - 9}Z`} fill="var(--accent)" />
          </g>
        )}
      </g>
    );
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} role="img" aria-label="Track map">
      <path d={line} fill="none" stroke="var(--line-strong)" strokeOpacity={0.7} strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
      <path d={line} fill="none" stroke="var(--accent)" strokeOpacity={0.12} strokeWidth={3} pathLength={1} className={animate ? "trace-draw" : ""} />
      {buckets.map((segs, k) => (
        <path key={k} d={segs.join("")} fill="none" stroke="var(--accent)" strokeOpacity={alpha[k]} strokeWidth={2.2} strokeLinecap="round" />
      ))}
      {zoneEls}
      {splits.map(([la, lo], i) => {
        const [x, y] = p(la, lo);
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={4} fill="var(--bg)" stroke="var(--fg)" strokeWidth={1.5} />
            <text x={x + 8} y={y - 6} fontSize={12} fontWeight={600} fill="var(--fg)" className="timing" paintOrder="stroke" stroke="var(--bg)" strokeWidth={3}>
              {i + 1}
            </text>
          </g>
        );
      })}
      {fin && (
        <g transform={`translate(${fin[0]},${fin[1]})`}>
          <rect x={-5} y={-5} width={10} height={10} fill="var(--fg)" />
          <rect x={-5} y={-5} width={5} height={5} fill="var(--bg)" />
          <rect x={0} y={0} width={5} height={5} fill="var(--bg)" />
        </g>
      )}
    </svg>
  );
}
