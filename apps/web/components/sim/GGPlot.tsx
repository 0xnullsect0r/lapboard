/** A g-g diagram (lateral across, longitudinal up), one per lap so identity is in the title, not a colour. */
export function GGPlot({ title, points, max = 1.5, size = 240 }: { title: string; points: [number, number][]; max?: number; size?: number }) {
  const c = size / 2;
  const k = (size / 2 - 14) / max;
  const rings = [0.5, 1.0, 1.5].filter((r) => r <= max + 1e-9);
  const peakLat = points.reduce((a, p) => Math.max(a, Math.abs(p[0])), 0);
  const peakBrake = points.reduce((a, p) => Math.max(a, -p[1]), 0);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-paper tnum">
          peak {peakLat.toFixed(2)} g lateral · {peakBrake.toFixed(2)} g braking
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-auto w-full max-w-[320px]" role="img" aria-label={`${title}: g-g diagram`}>
        {rings.map((r) => (
          <g key={r}>
            <circle cx={c} cy={c} r={r * k} fill="none" stroke="var(--line)" />
            <text x={c + r * k * 0.71 + 2} y={c - r * k * 0.71 - 2} fontSize={10} fill="var(--paper)">
              {r}
            </text>
          </g>
        ))}
        <line x1={c} x2={c} y1={6} y2={size - 6} stroke="var(--line)" />
        <line x1={6} x2={size - 6} y1={c} y2={c} stroke="var(--line)" />
        {points.map(([gl, gn], i) => (
          <circle key={i} cx={c + gl * k} cy={c - gn * k} r={1.6} fill="var(--bone)" fillOpacity={0.35} />
        ))}
        <text x={size - 8} y={c - 6} fontSize={10} textAnchor="end" fill="var(--paper)">
          right
        </text>
        <text x={c + 6} y={14} fontSize={10} fill="var(--paper)">
          accel
        </text>
        <text x={c + 6} y={size - 8} fontSize={10} fill="var(--paper)">
          brake
        </text>
      </svg>
    </figure>
  );
}
