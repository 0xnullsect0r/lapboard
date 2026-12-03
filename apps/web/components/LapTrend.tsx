import { fmtLap } from "@/lib/sectors";
import { fmtDate } from "@/lib/format";

/** Best lap per session over time on one layout. Lower is better, so the axis runs fast at the top. */
export function LapTrend({ points, tz, w = 1200, h = 220 }: { points: { session_id: string; started_at: number; best: number }[]; tz: string; w?: number; h?: number }) {
  if (points.length === 0) return <p className="text-xs text-dim">No timed laps yet.</p>;
  const pad = { l: 64, r: 12, t: 12, b: 26 };
  const ys = points.map((p) => p.best);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (hi - lo < 1) {
    lo -= 1;
    hi += 1;
  }
  const span = hi - lo;
  lo -= span * 0.1;
  hi += span * 0.1;
  const x = (i: number) => pad.l + (points.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + ((v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  let best = Infinity;
  const pbIdx = new Set<number>();
  points.forEach((p, i) => {
    if (p.best < best) {
      best = p.best;
      pbIdx.add(i);
    }
  });
  const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Best lap per session">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />
          <text x={pad.l - 8} y={y(v) + 3} fontSize={10} textAnchor="end" fill="var(--muted)">
            {fmtLap(v, 1)}
          </text>
        </g>
      ))}
      <path d={points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.best)}`).join("")} fill="none" stroke="var(--line-strong)" strokeWidth={1.5} />
      {points.map((p, i) => (
        <a key={p.session_id} href={`/sessions/${encodeURIComponent(p.session_id)}`}>
          <circle cx={x(i)} cy={y(p.best)} r={pbIdx.has(i) ? 5 : 3.5} fill={pbIdx.has(i) ? "var(--pb)" : "var(--accent)"}>
            <title>{`${fmtDate(p.started_at, tz)} · ${fmtLap(p.best)}${pbIdx.has(i) ? " · personal best at the time" : ""}`}</title>
          </circle>
        </a>
      ))}
      {points.length > 1 && (
        <>
          <text x={pad.l} y={h - 6} fontSize={10} fill="var(--muted)">{fmtDate(points[0].started_at, tz)}</text>
          <text x={w - pad.r} y={h - 6} fontSize={10} textAnchor="end" fill="var(--muted)">{fmtDate(points[points.length - 1].started_at, tz)}</text>
        </>
      )}
    </svg>
  );
}
