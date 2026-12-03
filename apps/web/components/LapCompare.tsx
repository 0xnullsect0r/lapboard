"use client";

import { useMemo, useState } from "react";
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
export function LapCompare({ laps, unit, reference }: { laps: LapSeries[]; unit: string; reference?: LapSeries & { label: string } }) {
  const options = useMemo(() => [...(reference ? [{ ...reference, key: "ref" }] : []), ...laps.map((l) => ({ ...l, key: String(l.num), label: `Lap ${l.num}` }))], [laps, reference]);
  const fastest = [...laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0];
  // A = the reference (your PB from another session) or this session's fastest
  // lap; B = the latest lap, or the fastest one if that's the latest.
  const latest = laps[laps.length - 1];
  const second = [...laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[1];
  const [aKey, setA] = useState(reference ? "ref" : String(latest && fastest && latest.num === fastest.num && second ? second.num : fastest?.num));
  const [bKey, setB] = useState(String(reference ? fastest?.num : latest?.num));
  const [hover, setHover] = useState<number | null>(null);
  const A = options.find((o) => o.key === aKey) ?? options[0];
  const B = options.find((o) => o.key === bKey) ?? options[0];
  if (!A || !B) return null;

  const W = 1200;
  const H1 = 220;
  const H2 = 120;
  const pad = { l: 48, r: 12 };
  const dMax = Math.min(A.d[A.d.length - 1], B.d[B.d.length - 1]);
  const vMax = Math.max(...A.v, ...B.v) * 1.05 || 1;
  const N = 400;
  const xs = Array.from({ length: N }, (_, i) => (i / (N - 1)) * dMax);
  const delta = xs.map((d) => at(B.d, B.t, d) - at(A.d, A.t, d));
  const dAbs = Math.max(0.5, ...delta.map(Math.abs));
  const X = (d: number) => pad.l + (d / dMax) * (W - pad.l - pad.r);
  const Yv = (v: number) => 10 + (1 - v / vMax) * (H1 - 20);
  const Yd = (v: number) => H2 / 2 - (v / dAbs) * (H2 / 2 - 8);
  const path = (s: LapSeries) => s.d.filter((d) => d <= dMax).map((d, i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Yv(s.v[i]).toFixed(1)}`).join("");
  const dPath = xs.map((d, i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Yd(delta[i]).toFixed(1)}`).join("");
  const hx = hover != null ? hover : null;
  const units = unit === "MPH" ? "mph" : "km/h";
  const final = delta[delta.length - 1];

  const pick = (val: string, set: (v: string) => void, label: string, color: string) => (
    <label className="flex items-center gap-2 text-[11px] tracking-widest text-muted">
      <i className="inline-block h-0.5 w-5" style={{ background: color }} />
      {label}
      <select value={val} onChange={(e) => set(e.target.value)} className="border border-line-strong bg-bg px-2 py-1 text-xs text-fg">
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label} {o.time != null ? `· ${fmt(o.time)}` : ""}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-4">
        {pick(aKey, setA, "A", "var(--muted)")}
        {pick(bKey, setB, "B", "var(--accent)")}
        <span className={`ml-auto text-sm font-bold ${final <= 0 ? "text-ok" : "text-crit"}`}>
          B {final <= 0 ? "gains" : "loses"} {fmt(Math.abs(final))}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H1 + H2 + 24}`}
        className="w-full touch-none select-none"
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(dMax, ((x - pad.l) / (W - pad.l - pad.r)) * dMax)));
        }}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label="Lap comparison: speed and time delta by distance"
      >
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={Yv(vMax * f)} y2={Yv(vMax * f)} stroke="var(--line)" />
            <text x={pad.l - 6} y={Yv(vMax * f) + 3} fontSize={10} textAnchor="end" fill="var(--muted)">
              {Math.round(vMax * f)}
            </text>
          </g>
        ))}
        <text x={pad.l} y={H1 + 2} fontSize={9} fill="var(--dim)" letterSpacing={2}>
          SPEED ({units.toUpperCase()})
        </text>
        <path d={path(A)} fill="none" stroke="var(--muted)" strokeWidth={1.4} />
        <path d={path(B)} fill="none" stroke="var(--accent)" strokeWidth={1.6} />
        <g transform={`translate(0, ${H1 + 12})`}>
          <line x1={pad.l} x2={W - pad.r} y1={Yd(0)} y2={Yd(0)} stroke="var(--line-strong)" />
          <path d={dPath} fill="none" stroke="var(--fg)" strokeWidth={1.4} />
          <text x={pad.l - 6} y={Yd(dAbs) + 3} fontSize={10} textAnchor="end" fill="var(--crit)">
            +{dAbs.toFixed(1)}
          </text>
          <text x={pad.l - 6} y={Yd(-dAbs) + 3} fontSize={10} textAnchor="end" fill="var(--ok)">
            −{dAbs.toFixed(1)}
          </text>
          <text x={pad.l} y={H2 + 8} fontSize={9} fill="var(--dim)" letterSpacing={2}>
            DELTA B − A (S)
          </text>
        </g>
        {hx != null && (
          <g>
            <line x1={X(hx)} x2={X(hx)} y1={0} y2={H1 + H2 + 12} stroke="var(--fg)" strokeOpacity={0.3} />
            <text x={Math.min(X(hx) + 6, W - 150)} y={14} fontSize={11} fill="var(--fg)">
              {(hx / 1000).toFixed(2)} km · A {Math.round(at(A.d, A.v, hx))} · B {Math.round(at(B.d, B.v, hx))} · Δ {fmt(at(B.d, B.t, hx) - at(A.d, A.t, hx))}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
