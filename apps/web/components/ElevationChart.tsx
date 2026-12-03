"use client";

import { niceTicks, useWidth } from "@/components/chart";

/** Altitude along the drive (trace altitude is in feet), with distance below. */
export function ElevationChart({ d, altFt, units, h = 200 }: { d: number[]; altFt: number[]; units: "imperial" | "metric"; h?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  if (d.length < 2) return <p className="text-sm text-muted">No altitude in this recording.</p>;
  const metric = units === "metric";
  const alt = altFt.map((a) => (metric ? a * 0.3048 : a));
  const aUnit = metric ? "m" : "ft";
  const dist = metric ? { k: 1000, u: "km" } : { k: 1609.344, u: "mi" };
  const narrow = w < 560;
  const pad = { l: narrow ? 46 : 56, r: 12, t: 22, b: 30 };
  let lo = Math.min(...alt);
  let hi = Math.max(...alt);
  const minSpan = metric ? 10 : 30;
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const dMax = d[d.length - 1] || 1;
  const X = (x: number) => pad.l + (x / dMax) * (w - pad.l - pad.r);
  const Y = (a: number) => pad.t + (1 - (a - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const aTicks = niceTicks(lo, hi, narrow ? 3 : 4, [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]);
  const dTicks = niceTicks(0, dMax / dist.k, narrow ? 4 : 8, [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50]);
  const line = d.map((x, i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(alt[i]).toFixed(1)}`).join("");
  const area = `${line}L${X(dMax).toFixed(1)},${Y(lo).toFixed(1)}L${X(0).toFixed(1)},${Y(lo).toFixed(1)}Z`;
  const summary = `Elevation over ${(dMax / dist.k).toFixed(1)} ${dist.u}: from ${Math.round(alt[0])} to ${Math.round(alt[alt.length - 1])} ${aUnit}, lowest ${Math.round(Math.min(...alt))}, highest ${Math.round(Math.max(...alt))} ${aUnit}.`;
  return (
    <div ref={ref} className="w-full">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full" role="img" aria-label={summary}>
        {aTicks.map((a) => (
          <g key={a}>
            <line x1={pad.l} x2={w - pad.r} y1={Y(a)} y2={Y(a)} stroke="var(--line)" />
            <text x={pad.l - 6} y={Y(a) + 4} fontSize={11} textAnchor="end" fill="var(--muted)" className="tnum">
              {a}
            </text>
          </g>
        ))}
        <text x={pad.l} y={pad.t - 8} fontSize={11} fill="var(--muted)" dx={4}>
          Altitude, {aUnit}
        </text>
        <path d={area} fill="var(--accent)" fillOpacity={0.1} />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth={1.6} />
        <line x1={pad.l} x2={w - pad.r} y1={h - pad.b} y2={h - pad.b} stroke="var(--line-strong)" />
        {dTicks.map((x) => (
          <g key={x}>
            <line x1={X(x * dist.k)} x2={X(x * dist.k)} y1={h - pad.b} y2={h - pad.b + 4} stroke="var(--line-strong)" />
            <text x={X(x * dist.k)} y={h - pad.b + 17} fontSize={11} textAnchor={x === 0 ? "start" : "middle"} fill="var(--muted)">
              {x === 0 ? `0 ${dist.u}` : x}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
