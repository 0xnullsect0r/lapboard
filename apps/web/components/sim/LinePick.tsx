"use client";

import { projector } from "@/lib/geo";

/**
 * One driven line for the linking step (docs/spec/sim.md, "Linking"): the line in driving order with
 * direction chevrons and the start/finish flag at `mark`. With `onPick`, a click (or the arrow keys)
 * moves the flag to the nearest point of the line.
 */
export function LinePick({
  lat,
  lon,
  mark,
  onPick,
  label,
  w = 320,
  h = 220,
}: {
  lat: number[];
  lon: number[];
  mark: number;
  onPick?: (i: number) => void;
  label: string;
  w?: number;
  h?: number;
}) {
  if (lat.length < 2) return <div className="grid aspect-[16/11] place-items-center text-xs text-label">No line.</div>;
  const p = projector(lat, lon, w, h, 18);
  const pts = lat.map((a, i) => p(a, lon[i]));
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const at = (i: number) => {
    const a = pts[Math.max(0, Math.min(pts.length - 1, i))];
    const b = pts[Math.max(0, Math.min(pts.length - 1, i + Math.max(1, Math.round(pts.length / 80))))];
    return { x: a[0], y: a[1], deg: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI };
  };
  const chevrons = [0.12, 0.3, 0.5, 0.7, 0.88].map((f) => at(Math.floor(f * (pts.length - 1))));
  const m = at(mark);
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!onPick) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * w;
    const y = ((e.clientY - r.top) / r.height) * h;
    let best = 0;
    let bd = Infinity;
    pts.forEach(([px, py], i) => {
      const dd = (px - x) ** 2 + (py - y) ** 2;
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    onPick(best);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!onPick) return;
    const step = Math.max(1, Math.round(pts.length / 100));
    if (e.key === "ArrowRight" || e.key === "ArrowUp") onPick((mark + step) % pts.length);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onPick((mark - step + pts.length) % pts.length);
    else return;
    e.preventDefault();
  };
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={`aspect-[16/11] w-full ${onPick ? "cursor-crosshair" : ""}`}
      role={onPick ? "slider" : "img"}
      aria-label={label}
      aria-valuemin={onPick ? 0 : undefined}
      aria-valuemax={onPick ? pts.length - 1 : undefined}
      aria-valuenow={onPick ? mark : undefined}
      tabIndex={onPick ? 0 : undefined}
      onClick={pick}
      onKeyDown={key}
    >
      <path d={d} fill="none" stroke="var(--line-strong)" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
      <path d={d} fill="none" stroke="var(--paper)" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      {chevrons.map((c, i) => (
        <path key={i} d="M-4,-4 L3,0 L-4,4" transform={`translate(${c.x},${c.y}) rotate(${c.deg})`} fill="none" stroke="var(--accent-bright)" strokeWidth={1.75} />
      ))}
      <g transform={`translate(${m.x},${m.y})`}>
        <circle r={6} fill="var(--ink)" stroke="var(--bone)" strokeWidth={1.5} />
        <path d="M-3,-3 L4,0 L-3,3 Z" transform={`rotate(${m.deg})`} fill="var(--bone)" />
      </g>
    </svg>
  );
}
