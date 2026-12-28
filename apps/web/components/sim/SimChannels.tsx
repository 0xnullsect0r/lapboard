"use client";

import { useMemo, useState } from "react";
import { niceTicks, useWidth } from "@/components/chart";

export interface SimLapData {
  num: number;
  time: number | null;
  valid: boolean;
  /** metres from the lap's start */
  d: number[];
  ch: Record<string, number[]>;
}

type Row = { key: string; label: string; unit: string; scale?: number; min?: number; max?: number; step?: boolean; decimals?: number };

const TABS: { id: string; label: string; rows: Row[] }[] = [
  {
    id: "inputs",
    label: "Inputs",
    rows: [
      { key: "thr", label: "Throttle", unit: "%", scale: 100, min: 0, max: 100 },
      { key: "brk", label: "Brake", unit: "%", scale: 100, min: 0, max: 100 },
      { key: "steer", label: "Steering", unit: "°", decimals: 0 },
      { key: "gear", label: "Gear", unit: "", step: true, decimals: 0 },
      { key: "rpm", label: "RPM", unit: "rpm", decimals: 0 },
      { key: "clu", label: "Clutch", unit: "%", scale: 100, min: 0, max: 100 },
    ],
  },
  {
    id: "tyres",
    label: "Tyres",
    rows: ["FL", "FR", "RL", "RR"].flatMap((w) => [
      { key: `tyreTemp${w}`, label: `${w} core temp`, unit: "°C", decimals: 0 },
      { key: `tyrePress${w}`, label: `${w} pressure`, unit: "psi", decimals: 1 },
    ]),
  },
  {
    id: "brakes",
    label: "Brakes",
    rows: ["FL", "FR", "RL", "RR"].map((w) => ({ key: `brakeTemp${w}`, label: `${w} brake temp`, unit: "°C", decimals: 0 })),
  },
  { id: "fuel", label: "Fuel", rows: [
    { key: "fuel", label: "Fuel", unit: "L", decimals: 1 },
    { key: "ers", label: "ERS charge", unit: "%", scale: 100, min: 0, max: 100 },
  ] },
];

function at(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return NaN;
  let lo = 0;
  let hi = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[hi]) return ys[hi];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= x) lo = m;
    else hi = m;
  }
  return ys[lo];
}

/**
 * The sim tabs on a sim session page (docs/spec/sim.md): inputs, tyres, brakes and fuel by distance
 * for one lap, as small multiples (one line per chart, so no colour has to carry identity) with
 * one shared crosshair. A second lap can be overlaid dashed for comparison.
 */
export function SimChannels({ laps, units, best, extra }: { laps: SimLapData[]; units: "imperial" | "metric"; best: number | null; extra?: React.ReactNode }) {
  const timed = laps.filter((l) => l.d.length > 1);
  const [tab, setTab] = useState("inputs");
  const [aKey, setA] = useState(String(best ?? timed[0]?.num ?? ""));
  const [bKey, setB] = useState("");
  const [hover, setHover] = useState<number | null>(null);
  const [ref, w] = useWidth<HTMLDivElement>(900);
  const A = timed.find((l) => String(l.num) === aKey) ?? timed[0];
  const B = timed.find((l) => String(l.num) === bKey && l !== A);
  const rows = useMemo(() => (TABS.find((t) => t.id === tab)?.rows ?? []).filter((r) => A?.ch[r.key]?.length && A.ch[r.key].some((v) => v !== 0)), [tab, A]);
  if (!A) return <p className="text-sm text-paper">No complete laps with channel data.</p>;
  const mi = units === "imperial";
  const dMax = A.d[A.d.length - 1] || 1;
  const pad = { l: 56, r: 12 };
  const H = 74;
  const X = (d: number) => pad.l + (d / dMax) * (w - pad.l - pad.r);
  const lapLabel = (l: SimLapData) => `Lap ${l.num}${l.time != null ? ` · ${fmt(l.time)}` : ""}${l.valid ? "" : " · invalid"}`;
  const tabsHere = TABS.filter((t) => t.rows.some((r) => A.ch[r.key]?.length));
  const distTicks = niceTicks(0, dMax / (mi ? 1609.344 : 1000), 6, [0.1, 0.2, 0.5, 1, 2, 5, 10]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div role="tablist" aria-label="Channels" className="flex flex-wrap gap-1">
          {tabsHere.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`border px-3 py-1.5 text-[13px] font-medium ${tab === t.id ? "border-accent-bright bg-ink-3 text-bone" : "border-line text-paper hover:text-bone"}`}
            >
              {t.label}
            </button>
          ))}
          {extra && (
            <button
              role="tab"
              type="button"
              aria-selected={tab === "car"}
              onClick={() => setTab("car")}
              className={`border px-3 py-1.5 text-[13px] font-medium ${tab === "car" ? "border-accent-bright bg-ink-3 text-bone" : "border-line text-paper hover:text-bone"}`}
            >
              Car & setup
            </button>
          )}
        </div>
        {tab !== "car" && (
          <div className="flex flex-wrap gap-3 text-[13px]">
            <label className="grid gap-1">
              <span className="label">Lap</span>
              <select value={String(A.num)} onChange={(e) => setA(e.target.value)} className="field-input min-h-9 py-1 text-sm">
                {timed.map((l) => (
                  <option key={l.num} value={l.num}>
                    {lapLabel(l)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="label">Against (dashed)</span>
              <select value={bKey} onChange={(e) => setB(e.target.value)} className="field-input min-h-9 py-1 text-sm">
                <option value="">None</option>
                {timed
                  .filter((l) => l !== A)
                  .map((l) => (
                    <option key={l.num} value={l.num}>
                      {lapLabel(l)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        )}
      </div>
      {tab === "car" ? (
        extra
      ) : (
        <div ref={ref} className="relative">
          <svg
            width={w}
            height={rows.length * (H + 14) + 24}
            role="img"
            aria-label={`${tabsHere.find((t) => t.id === tab)?.label} by distance, lap ${A.num}`}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const d = ((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * dMax;
              setHover(d >= 0 && d <= dMax ? d : null);
            }}
            onMouseLeave={() => setHover(null)}
          >
            {rows.map((r, i) => {
              const k = r.scale ?? 1;
              const ya = A.ch[r.key].map((v) => v * k);
              const yb = B?.ch[r.key]?.map((v) => v * k);
              const all = yb ? ya.concat(yb) : ya;
              let lo = r.min ?? Math.min(...all);
              let hi = r.max ?? Math.max(...all);
              if (hi - lo < 1e-6) {
                hi += 1;
                lo -= 1;
              }
              const top = i * (H + 14) + 4;
              const Y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * H;
              const path = (ds: number[], ys: number[]) => {
                let s = "";
                const step = Math.max(1, Math.floor(ds.length / (w * 1.5)));
                for (let j = 0; j < ds.length; j += step) {
                  const x = X(ds[j]).toFixed(1);
                  const y = Y(ys[j]).toFixed(1);
                  if (!s) s = `M${x},${y}`;
                  else if (r.step) s += `H${x}V${y}`;
                  else s += `L${x},${y}`;
                }
                return s;
              };
              const hv = hover != null ? at(A.d, ya, hover) : null;
              const hb = hover != null && yb && B ? at(B.d, yb, hover) : null;
              const dp = r.decimals ?? 0;
              return (
                <g key={r.key}>
                  <line x1={pad.l} x2={w - pad.r} y1={top + H} y2={top + H} stroke="var(--line)" />
                  <line x1={pad.l} x2={w - pad.r} y1={top} y2={top} stroke="var(--line)" strokeOpacity={0.5} />
                  <text x={pad.l - 6} y={top + 10} fontSize={11} textAnchor="end" fill="var(--paper)">
                    {hi.toFixed(dp)}
                  </text>
                  <text x={pad.l - 6} y={top + H} fontSize={11} textAnchor="end" fill="var(--paper)">
                    {lo.toFixed(dp)}
                  </text>
                  <text x={pad.l + 4} y={top + 11} fontSize={11} fill="var(--paper)">
                    {r.label}
                    {r.unit ? ` (${r.unit})` : ""}
                    {hv != null && Number.isFinite(hv) ? ` · ${hv.toFixed(dp)}${hb != null && Number.isFinite(hb) ? ` vs ${hb.toFixed(dp)}` : ""}` : ""}
                  </text>
                  {yb && B && <path d={path(B.d, yb)} fill="none" stroke="var(--label)" strokeWidth={1.4} strokeDasharray="5 3" />}
                  <path d={path(A.d, ya)} fill="none" stroke="var(--bone)" strokeWidth={1.6} />
                </g>
              );
            })}
            {distTicks.map((t) => {
              const d = t * (mi ? 1609.344 : 1000);
              const y = rows.length * (H + 14);
              return (
                <g key={t}>
                  <line x1={X(d)} x2={X(d)} y1={y - 10} y2={y - 6} stroke="var(--line-strong)" />
                  <text x={X(d)} y={y + 8} fontSize={11} textAnchor={t === 0 ? "start" : "middle"} fill="var(--paper)">
                    {t}
                    {t === 0 ? (mi ? " mi" : " km") : ""}
                  </text>
                </g>
              );
            })}
            {hover != null && <line x1={X(hover)} x2={X(hover)} y1={0} y2={rows.length * (H + 14) - 6} stroke="var(--bone)" strokeOpacity={0.4} />}
          </svg>
        </div>
      )}
    </div>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}
