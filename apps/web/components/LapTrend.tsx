"use client";

import { niceTicks, useWidth } from "@/components/chart";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";

/**
 * Best lap per session over time on one layout. Lower is better, so faster is
 * up. Each point is labelled with its lap time; a session that set a new PB is
 * purple with how much it cut. The purple step is the PB as it stood.
 */
export function LapTrend({ points, tz, h = 220, base = "/sessions" }: { points: { session_id: string; started_at: number; best: number }[]; tz: string; h?: number; /** where a point links to (share links: their own pages) */ base?: string | null }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  if (points.length === 0) return <p className="text-sm text-paper">No timed laps yet.</p>;
  const narrow = w < 560;
  const pad = { l: narrow ? 52 : 64, r: 16, t: 30, b: 44 };
  const ys = points.map((p) => p.best);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (hi - lo < 2) {
    lo -= 1;
    hi += 1;
  }
  const span = hi - lo;
  lo -= span * 0.12;
  hi += span * 0.12;
  const iw = w - pad.l - pad.r;
  const x = (i: number) => pad.l + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => pad.t + ((v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  let best = Infinity;
  const pbIdx = new Set<number>();
  const running: number[] = [];
  points.forEach((p, i) => {
    if (p.best < best) {
      best = p.best;
      pbIdx.add(i);
    }
    running.push(best);
  });
  const ticks = niceTicks(lo, hi, narrow ? 3 : 4);
  const decimals = ticks.length > 1 && ticks[1] - ticks[0] < 1 ? 1 : 0;
  // date labels: every session when there is room, otherwise ends plus a few
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(iw / 110))));
  const step = points.map((_, i) => `${i ? "L" : "M"}${x(i)},${y(running[i])}${i < points.length - 1 ? `H${x(i + 1)}` : ""}`).join("");
  const first = points[0].best;
  const labelAll = points.length <= Math.max(2, Math.floor(iw / 90));
  const improved = first - best;
  const headline =
    points.length === 1
      ? `One session so far: ${fmtLap(best)}.`
      : improved > 0.05
        ? `Personal best ${fmtLap(best)}, ${(improved).toFixed(1)} s faster than your first session.`
        : `Personal best ${fmtLap(best)}, set in your first session.`;
  const summary = `Best lap per session, ${points.length} sessions from ${fmtDate(points[0].started_at, tz)} to ${fmtDate(points[points.length - 1].started_at, tz)}. Personal best ${fmtLap(best)}.`;
  return (
    <div ref={ref} className="w-full">
      <p className="mb-2 text-sm">
        {headline} <span className="text-paper">Higher on the chart is faster.</span>
      </p>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full" role="img" aria-label={summary}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={pad.l - 8} y={y(v) + 4} fontSize={12} textAnchor="end" fill="var(--paper)" className="timing">
              {fmtLap(v, decimals)}
            </text>
          </g>
        ))}
        <text x={pad.l - 8} y={14} fontSize={11} textAnchor="end" fill="var(--paper)">
          faster ↑
        </text>
        <line x1={pad.l} x2={w - pad.r} y1={h - pad.b} y2={h - pad.b} stroke="var(--line-strong)" />
        {points.length > 1 && <path d={points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.best)}`).join("")} fill="none" stroke="var(--label)" strokeWidth={1.5} />}
        {points.length > 1 && <path d={step} fill="none" stroke="var(--data-best)" strokeWidth={1.5} strokeOpacity={0.55} />}
        {points.map((p, i) => (
          <g key={p.session_id}>
            {(i % every === 0 || i === points.length - 1) && (
              <>
                <line x1={x(i)} x2={x(i)} y1={h - pad.b} y2={h - pad.b + 4} stroke="var(--line-strong)" />
                <text x={x(i)} y={h - pad.b + 18} fontSize={12} textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fill="var(--paper)">
                  {fmtDate(p.started_at, tz, { month: "short", day: "numeric" })}
                </text>
              </>
            )}
            <a href={base == null ? undefined : `${base}/${encodeURIComponent(p.session_id)}`} aria-label={`${fmtDate(p.started_at, tz)}: ${fmtLap(p.best)}${pbIdx.has(i) ? ", personal best at the time" : ""}`}>
              <circle cx={x(i)} cy={y(p.best)} r={12} fill="transparent" />
              {pbIdx.has(i) ? (
                <circle cx={x(i)} cy={y(p.best)} r={5} fill="var(--data-best)" stroke="var(--ink)" strokeWidth={2} />
              ) : (
                <circle cx={x(i)} cy={y(p.best)} r={4} fill="var(--ink)" stroke="var(--bone)" strokeWidth={1.75} />
              )}
              {(labelAll || pbIdx.has(i)) && (() => {
                const anchor = points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle";
                const dx = anchor === "start" ? -4 : anchor === "end" ? 4 : 0;
                const prevPb = i > 0 ? running[i - 1] : Infinity;
                const cut = pbIdx.has(i) && Number.isFinite(prevPb) ? prevPb - p.best : 0;
                return (
                  <text x={x(i) + dx} y={y(p.best) - 11} fontSize={12} textAnchor={anchor} className="timing" fill={pbIdx.has(i) ? "var(--data-best)" : "var(--paper)"} fontWeight={pbIdx.has(i) ? 600 : 400}>
                    {fmtLap(p.best)}
                    {cut > 0.05 && <tspan fill="var(--ok)">{`  −${cut.toFixed(1)} s PB`}</tspan>}
                    {pbIdx.has(i) && i === 0 && points.length > 1 && <tspan fill="var(--paper)" fontWeight={400}>{"  first"}</tspan>}
                  </text>
                );
              })()}
              <title>{`${fmtDate(p.started_at, tz)} · ${fmtLap(p.best)}${pbIdx.has(i) ? " · personal best at the time" : ""}`}</title>
            </a>
          </g>
        ))}
      </svg>
    </div>
  );
}
