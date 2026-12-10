"use client";

import { useState } from "react";
import { niceTicks, useWidth } from "@/components/chart";
import { type Corner, type CornerRun, interpAt, type LapLine } from "@/lib/corners";
import type { Units } from "./units";

export interface ChartLap {
  line: LapLine;
  run: CornerRun;
  label: string;
}

/** A lap's speed through the corner window, its distances put on the reference lap's scale. */
function series(c: Corner, l: ChartLap, pad: number) {
  const k = (c.to - c.from) / (l.run.to - l.run.from || 1);
  const x: number[] = [];
  const v: number[] = [];
  for (let i = 0; i < l.line.d.length; i++) {
    const d = l.line.d[i];
    if (d < l.run.from - pad || d > l.run.to + pad) continue;
    x.push((d - l.run.from) * k);
    v.push(l.line.v[i]);
  }
  return { x, v, at: (d: number) => (d - l.run.from) * k };
}

/**
 * Speed against distance through one corner: the selected lap in bone, the comparison dashed,
 * the braking zone shaded and the slowest point marked. Arrow keys move the readout.
 */
export function CornerChart({ corner, a, b, u }: { corner: Corner; a: ChartLap; b: ChartLap | null; u: Units }) {
  const [ref, w] = useWidth<HTMLDivElement>(360);
  const [hx, setHx] = useState<number | null>(null);
  const pad = 20;
  const A = series(corner, a, pad);
  const B = b ? series(corner, b, pad) : null;
  const span = corner.to - corner.from;
  const x0 = -pad;
  const x1 = span + pad;
  const vs = [...A.v, ...(B?.v ?? [])].map(u.speed);
  const lo = Math.max(0, Math.floor((Math.min(...vs) - 5) / 5) * 5);
  const hi = Math.ceil((Math.max(...vs) + 3) / 5) * 5;
  const H = 190;
  const P = { l: 36, r: 10, t: 10, b: 26 };
  const X = (x: number) => P.l + ((x - x0) / (x1 - x0)) * (w - P.l - P.r);
  const Y = (v: number) => P.t + (1 - (u.speed(v) - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  const path = (s: { x: number[]; v: number[] }) => s.x.map((x, i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(s.v[i]).toFixed(1)}`).join("");
  const yTicks = niceTicks(lo, hi, 3, [5, 10, 20, 25, 50]);
  const xTicks = niceTicks(0, u.short(span), w < 420 ? 3 : 5, [10, 20, 25, 50, 100, 200, 250, 500]).map(u.fromShort);
  const readAt = (s: { x: number[]; v: number[] }, x: number) => (s.x.length ? interpAt(s.x, s.v, x) : NaN);
  const brakeA = a.run.brake;

  return (
    <div className="grid gap-1.5">
      <div className="min-h-5 text-xs text-paper tnum" aria-hidden>
        {hx != null ? (
          <>
            <span className="text-bone">{u.fmtShort(hx)}</span> into the corner · <span className="text-accent-bright">{a.label} {u.fmtSpeed(readAt(A, hx))}</span>
            {B && b && (
              <>
                {" "}
                · {b.label} {u.fmtSpeed(readAt(B, hx))}
              </>
            )}
          </>
        ) : (
          <>Speed, {u.speedUnit}, by distance from the start of the corner</>
        )}
      </div>
      <div ref={ref} className="w-full">
        <svg
          width={w}
          height={H}
          viewBox={`0 0 ${w} ${H}`}
          tabIndex={0}
          role="img"
          aria-label={`Speed through corner ${corner.n}: ${a.label} slowest ${u.fmtSpeed(a.run.min)}${b ? `, ${b.label} slowest ${u.fmtSpeed(b.run.min)}` : ""}.`}
          className="block max-w-full touch-none select-none"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * w;
            setHx(Math.max(x0, Math.min(x1, x0 + ((px - P.l) / (w - P.l - P.r)) * (x1 - x0))));
          }}
          onPointerLeave={() => setHx(null)}
          onKeyDown={(e) => {
            const step = (x1 - x0) / 50;
            if (e.key === "ArrowRight") setHx((h) => Math.min(x1, (h ?? x0) + step));
            else if (e.key === "ArrowLeft") setHx((h) => Math.max(x0, (h ?? x0) - step));
            else if (e.key === "Escape" && hx != null) setHx(null);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {brakeA && (
            <rect x={X(A.at(brakeA.start))} width={Math.max(1, X(A.at(brakeA.end)) - X(A.at(brakeA.start)))} y={P.t} height={H - P.t - P.b} fill="var(--danger)" fillOpacity={0.1} />
          )}
          <rect x={X(0)} width={X(span) - X(0)} y={H - P.b} height={3} fill="var(--line-strong)" />
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={P.l} x2={w - P.r} y1={yOf(v)} y2={yOf(v)} stroke="var(--line)" />
              <text x={P.l - 6} y={yOf(v) + 4} fontSize={11} textAnchor="end" fill="var(--paper)">
                {v}
              </text>
            </g>
          ))}
          {xTicks.map((d) => (
            <text key={d} x={X(d)} y={H - 8} fontSize={11} textAnchor="middle" fill="var(--paper)">
              {u.fmtShortNum(d)}
            </text>
          ))}
          <text x={w - P.r} y={H - 8} fontSize={11} textAnchor="end" fill="var(--paper)">
            {u.shortUnit}
          </text>
          {B && <path d={path(B)} fill="none" stroke="var(--paper)" strokeWidth={1.4} strokeDasharray="5 4" />}
          <path d={path(A)} fill="none" stroke="var(--bone)" strokeWidth={2} />
          {b && B && <circle cx={X(B.at(b.run.minAt))} cy={Y(b.run.min)} r={3.5} fill="var(--ink)" stroke="var(--paper)" strokeWidth={1.5} />}
          <circle cx={X(A.at(a.run.minAt))} cy={Y(a.run.min)} r={4} fill="var(--bone)" stroke="var(--ink)" strokeWidth={1.5} />
          {hx != null && <line x1={X(hx)} x2={X(hx)} y1={P.t} y2={H - P.b} stroke="var(--bone)" strokeOpacity={0.45} />}
        </svg>
      </div>
    </div>
  );

  function yOf(disp: number) {
    return P.t + (1 - (disp - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  }
}
