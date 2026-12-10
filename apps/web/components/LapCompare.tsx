"use client";

import { useMemo, useState } from "react";
import { niceTicks, useWidth } from "@/components/chart";
import type { LapSeries } from "@/lib/geo";

const fmt = (s: number) => {
  const m = Math.floor(Math.abs(s) / 60);
  const r = m ? (Math.abs(s) - m * 60).toFixed(2).padStart(5, "0") : Math.abs(s).toFixed(2);
  return `${s < 0 ? "−" : ""}${m ? `${m}:${r}` : r}`;
};

/** Interpolate y at x on a monotone x series. */
function at(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  let lo = 0;
  let hi = xs.length - 1;
  if (x >= xs[hi]) return ys[hi];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= x) lo = m;
    else hi = m;
  }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

/**
 * Two laps against distance: speed traces overlaid, and the running time
 * delta (B minus A; below zero = B is ahead).
 */
export function LapCompare({ laps, unit, reference, word = "Lap" }: { laps: LapSeries[]; unit: string; reference?: LapSeries & { label: string }; word?: string }) {
  const options = useMemo(() => [...(reference ? [{ ...reference, key: "ref" }] : []), ...laps.map((l) => ({ ...l, key: String(l.num), label: `${word} ${l.num}` }))], [laps, reference, word]);
  const fastest = [...laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0];
  // A = the reference (your PB from another session) or this session's fastest
  // lap; B = the latest lap, or the fastest one if that's the latest.
  const latest = laps[laps.length - 1];
  const second = [...laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[1];
  const [aKey, setA] = useState(reference ? "ref" : String(latest && fastest && latest.num === fastest.num && second ? second.num : fastest?.num));
  const [bKey, setB] = useState(String(reference ? fastest?.num : latest?.num));
  const [hover, setHover] = useState<number | null>(null);
  const [ref, w] = useWidth<HTMLDivElement>(1000);
  const A = options.find((o) => o.key === aKey) ?? options[0];
  const B = options.find((o) => o.key === bKey) ?? options[0];
  if (!A || !B) return null;

  const W = w;
  const narrow = W < 560;
  const H1 = narrow ? 170 : 210;
  const H2 = narrow ? 96 : 120;
  const GAP = 34;
  const pad = { l: narrow ? 40 : 48, r: 12, t: 8 };
  const dMax = Math.min(A.d[A.d.length - 1], B.d[B.d.length - 1]);
  const vMax = Math.max(...A.v, ...B.v) * 1.05 || 1;
  const N = 400;
  const xs = Array.from({ length: N }, (_, i) => (i / (N - 1)) * dMax);
  const delta = xs.map((d) => at(B.d, B.t, d) - at(A.d, A.t, d));
  const dAbs = Math.max(0.5, ...delta.map(Math.abs));
  const X = (d: number) => pad.l + (d / dMax) * (W - pad.l - pad.r);
  const Yv = (v: number) => pad.t + (1 - v / vMax) * (H1 - pad.t);
  const top2 = H1 + GAP;
  const Yd = (v: number) => top2 + H2 / 2 - (v / dAbs) * (H2 / 2 - 6);
  const path = (s: LapSeries) => s.d.filter((d) => d <= dMax).map((d, i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Yv(s.v[i]).toFixed(1)}`).join("");
  const dPath = xs.map((d, i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Yd(delta[i]).toFixed(1)}`).join("");
  const dArea = `${dPath}L${X(dMax).toFixed(1)},${Yd(0).toFixed(1)}L${X(0).toFixed(1)},${Yd(0).toFixed(1)}Z`;
  const hx = hover != null ? hover : null;
  const units = unit === "MPH" ? "mph" : "km/h";
  const distUnit = unit === "MPH" ? { k: 1609.344, u: "mi" } : { k: 1000, u: "km" };
  const final = delta[delta.length - 1];
  const vTicks = niceTicks(0, vMax, narrow ? 3 : 4, [5, 10, 20, 25, 50, 100]).filter((v) => v > 0);
  const dTicks = niceTicks(0, dMax / distUnit.k, narrow ? 4 : 8, [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10]);
  const H = top2 + H2 + 22;
  const nudge = (by: number) => setHover((h) => Math.max(0, Math.min(dMax, (h ?? 0) + by * dMax)));

  const pick = (val: string, set: (v: string) => void, label: string, swatch: string) => (
    <label className="flex items-center gap-2 text-[13px] font-medium text-bone">
      <i aria-hidden className={`inline-block h-[3px] w-5 ${swatch}`} />
      {label}
      <select value={val} onChange={(e) => set(e.target.value)} className="min-h-9 border border-line-strong bg-ink px-2.5 text-sm text-bone hover:border-label">
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label} {o.time != null ? `· ${fmt(o.time)}` : ""}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {pick(aKey, setA, "A", "bg-label")}
        {pick(bKey, setB, "B", "bg-bone")}
        <p className="text-sm text-paper sm:ml-auto">
          Over the lap, B {final <= 0 ? "gains" : "loses"}{" "}
          <span className={`timing text-base ${final <= 0 ? "text-ok" : "text-danger"}`}>
            {final <= 0 ? "−" : "+"}
            {fmt(Math.abs(final))} s
          </span>
        </p>
      </div>
      <div className="min-h-5 text-xs text-paper tnum" aria-hidden>
        {hx != null ? (
          <>
            <span className="text-bone">{(hx / distUnit.k).toFixed(2)} {distUnit.u}</span> · A {Math.round(at(A.d, A.v, hx))} {units} · B {Math.round(at(B.d, B.v, hx))} {units} · Δ{" "}
            <span className="text-bone">{fmt(at(B.d, B.t, hx) - at(A.d, A.t, hx))} s</span>
          </>
        ) : (
          "Point at the chart, or focus it and use the arrow keys, to read values at a distance."
        )}
      </div>
      <div ref={ref} className="w-full">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          tabIndex={0}
          className="block max-w-full touch-none select-none "
          onPointerMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const x = ((e.clientX - r.left) / r.width) * W;
            setHover(Math.max(0, Math.min(dMax, ((x - pad.l) / (W - pad.l - pad.r)) * dMax)));
          }}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") nudge(0.01);
            else if (e.key === "ArrowLeft") nudge(-0.01);
            else if (e.key === "Escape") setHover(null);
            else return;
            e.preventDefault();
          }}
          role="img"
          aria-label={`Lap comparison by distance: speed of A and B, and the running time delta. Over the lap B ${final <= 0 ? "gains" : "loses"} ${fmt(Math.abs(final))} seconds.`}
        >
          <defs>
            <clipPath id="lc-up">
              <rect x={0} y={top2} width={W} height={Yd(0) - top2} />
            </clipPath>
            <clipPath id="lc-down">
              <rect x={0} y={Yd(0)} width={W} height={top2 + H2 - Yd(0)} />
            </clipPath>
          </defs>
          {/* speed */}
          {vTicks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={Yv(v)} y2={Yv(v)} stroke="var(--line)" />
              <text x={pad.l - 6} y={Yv(v) + 4} fontSize={11} textAnchor="end" fill="var(--paper)">
                {v}
              </text>
            </g>
          ))}
          <line x1={pad.l} x2={W - pad.r} y1={Yv(0)} y2={Yv(0)} stroke="var(--line-strong)" />
          <text x={pad.l} y={pad.t + 4} fontSize={11} fill="var(--paper)" dx={4}>
            Speed, {units}
          </text>
          <path d={path(A)} fill="none" stroke="var(--label)" strokeWidth={1.4} strokeDasharray="5 3" />
          <path d={path(B)} fill="none" stroke="var(--bone)" strokeWidth={1.6} />
          {/* delta */}
          <path d={dArea} fill="var(--ok)" fillOpacity={0.16} clipPath="url(#lc-down)" />
          <path d={dArea} fill="var(--danger)" fillOpacity={0.16} clipPath="url(#lc-up)" />
          <line x1={pad.l} x2={W - pad.r} y1={Yd(0)} y2={Yd(0)} stroke="var(--line-strong)" />
          <path d={dPath} fill="none" stroke="var(--bone)" strokeWidth={1.3} />
          <text x={pad.l - 6} y={Yd(dAbs) + 4} fontSize={11} textAnchor="end" fill="var(--danger)">
            +{dAbs.toFixed(1)}
          </text>
          <text x={pad.l - 6} y={Yd(0) + 4} fontSize={11} textAnchor="end" fill="var(--paper)">
            0
          </text>
          <text x={pad.l - 6} y={Yd(-dAbs) + 4} fontSize={11} textAnchor="end" fill="var(--ok)">
            −{dAbs.toFixed(1)}
          </text>
          <text x={pad.l} y={top2 - 8} fontSize={11} fill="var(--paper)" dx={4}>
            Delta B − A, s (below the line = B ahead)
          </text>
          {/* distance axis */}
          {dTicks.map((d) => (
            <g key={d}>
              <line x1={X(d * distUnit.k)} x2={X(d * distUnit.k)} y1={top2 + H2} y2={top2 + H2 + 4} stroke="var(--line-strong)" />
              <text x={X(d * distUnit.k)} y={top2 + H2 + 17} fontSize={11} textAnchor={d === 0 ? "start" : "middle"} fill="var(--paper)">
                {d === 0 ? `0 ${distUnit.u}` : d}
              </text>
            </g>
          ))}
          {hx != null && <line x1={X(hx)} x2={X(hx)} y1={0} y2={top2 + H2} stroke="var(--bone)" strokeOpacity={0.4} />}
        </svg>
      </div>
    </div>
  );
}
