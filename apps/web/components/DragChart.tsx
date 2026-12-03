"use client";

import { niceTicks, useWidth } from "@/components/chart";

const MARKS: [number, string][] = [
  [18.288, "60 ft"],
  [100.584, "330 ft"],
  [201.168, "1/8"],
  [304.8, "1000 ft"],
  [402.336, "1/4"],
];

/**
 * Speed against distance from launch, one line per run. The best run is solid
 * cyan; the others are muted, each labelled at its end, so colour is never the
 * only way to tell them apart. Vertical guides mark the timing distances.
 */
export function DragChart({
  runs,
  best,
  unit,
  units,
  h = 260,
}: {
  runs: { run: number; d: number[]; v: number[] }[];
  best: number | undefined;
  unit: string;
  units: "imperial" | "metric";
  h?: number;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const shown = runs.filter((r) => r.d.length > 1);
  if (!shown.length) return <p className="text-sm text-muted">No speed trace for these runs.</p>;
  // trace speeds are in the session unit; show the owner's
  const k = unit === "MPH" ? (units === "metric" ? 1.609344 : 1) : units === "metric" ? 1 : 1 / 1.609344;
  const uLabel = units === "metric" ? "km/h" : "mph";
  const narrow = w < 560;
  const pad = { l: narrow ? 40 : 48, r: narrow ? 44 : 56, t: 22, b: 30 };
  const dMax = Math.max(...shown.map((r) => r.d[r.d.length - 1]));
  const xMax = Math.max(30, dMax);
  const vMax = Math.max(...shown.flatMap((r) => r.v)) * k * 1.08 || 1;
  const X = (d: number) => pad.l + (d / xMax) * (w - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - v / vMax) * (h - pad.t - pad.b);
  const vTicks = niceTicks(0, vMax, narrow ? 3 : 4, [5, 10, 20, 25, 50, 100]).filter((v) => v > 0);
  const marks = MARKS.filter(([d]) => d <= xMax);
  const order = [...shown].sort((a, b) => (a.run === best ? 1 : b.run === best ? -1 : 0));
  const path = (r: (typeof shown)[number]) => r.d.map((d, i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Y(r.v[i] * k).toFixed(1)}`).join("");
  const summary = `Speed by distance for ${shown.length} ${shown.length === 1 ? "run" : "runs"}${best ? `; run ${best} is the best` : ""}. Top speed ${Math.round(vMax / 1.08)} ${uLabel}.`;
  return (
    <div ref={ref} className="w-full">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full" role="img" aria-label={summary}>
        {vTicks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
            <text x={pad.l - 6} y={Y(v) + 4} fontSize={11} textAnchor="end" fill="var(--muted)">
              {v}
            </text>
          </g>
        ))}
        <text x={pad.l} y={pad.t - 8} fontSize={11} fill="var(--muted)" dx={4}>
          Speed, {uLabel}
        </text>
        {marks.map(([d, label]) => (
          <g key={label}>
            <line x1={X(d)} x2={X(d)} y1={pad.t} y2={h - pad.b} stroke="var(--line-strong)" strokeDasharray="2 4" />
            <text x={X(d)} y={h - pad.b + 17} fontSize={11} textAnchor="middle" fill="var(--muted)">
              {label}
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={w - pad.r} y1={Y(0)} y2={Y(0)} stroke="var(--line-strong)" />
        {order.map((r) => {
          const isBest = r.run === best;
          const last = r.d.length - 1;
          return (
            <g key={r.run}>
              <path d={path(r)} fill="none" stroke={isBest ? "var(--accent)" : "var(--dim)"} strokeWidth={isBest ? 1.8 : 1.2} strokeDasharray={isBest ? undefined : "5 3"} />
              <text x={X(r.d[last]) + 4} y={Y(r.v[last] * k) + 4} fontSize={11} fill={isBest ? "var(--accent)" : "var(--muted)"}>
                Run {r.run}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
