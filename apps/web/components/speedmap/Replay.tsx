"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { niceTicks, useWidth } from "@/components/chart";
import type { LapLine } from "@/lib/corners";
import { type Frame, REPLAY_SPEEDS, type Timeline } from "@/lib/replay";
import { fmtClock, fmtGap, type Units } from "./units";

/**
 * The replay position (session seconds), outside React: the map marker, the scrubber thumb, the
 * chart cursor and the readouts subscribe to it, so a frame never re-renders the speed map.
 */
export class ReplayStore {
  private t: number;
  private subs = new Set<() => void>();
  constructor(t: number) {
    this.t = t;
  }
  get = () => this.t;
  set = (t: number) => {
    if (!Number.isFinite(t) || t === this.t) return;
    this.t = t;
    for (const f of this.subs) f();
  };
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };
}

export const useReplayT = (store: ReplayStore) => useSyncExternalStore(store.subscribe, store.get, store.get);

const segBtn = (on: boolean) =>
  `min-h-8 whitespace-nowrap rounded-[5px] px-2.5 text-[13px] transition-colors ${on ? "bg-panel-2 font-medium text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-fg"}`;

/** Drag to a fraction of an element's width, with the pointer captured (mouse and touch alike). */
function useDrag(onFrac: (f: number) => void) {
  const cb = useRef(onFrac);
  cb.current = onFrac;
  return useMemo(() => {
    const at = (e: React.PointerEvent<HTMLElement | SVGElement>) => {
      const r = (e.currentTarget as Element).getBoundingClientRect();
      cb.current(Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1))));
    };
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement | SVGElement>) => {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        at(e);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement | SVGElement>) => {
        if ((e.currentTarget as Element).hasPointerCapture(e.pointerId)) at(e);
      },
    };
  }, []);
}

export interface ReplayProps {
  store: ReplayStore;
  tl: Timeline;
  /** session seconds the scrubber covers: the timeline, or the zoomed corner's window */
  range: [number, number];
  frameAt: (t: number) => Frame | null;
  u: Units;
  follow: boolean;
  setFollow: (v: boolean) => void;
  /** "Corner 4" in the corner view */
  scope: string | null;
}

/** Play / pause, the scrubber with lap ticks, speed and follow, the live readouts, and the chart. */
export function Replay({ store, tl, range, frameAt, u, follow, setFollow, scope }: ReplayProps) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof REPLAY_SPEEDS)[number]>(1);
  const [r0, r1] = range;
  const span = Math.max(1e-6, r1 - r0);
  const toT = useCallback((f: number) => store.set(r0 + f * span), [store, r0, span]);
  const drag = useDrag((f) => {
    setPlaying(false);
    toT(f);
  });

  // keep the position inside the range (zooming into a corner moves it there)
  useEffect(() => {
    const t = store.get();
    if (t < r0 || t > r1) store.set(r0);
  }, [store, r0, r1]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let id = 0;
    if (store.get() >= r1 - 1e-3) store.set(r0);
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = store.get() + dt * speed;
      if (next >= r1) {
        store.set(r1);
        setPlaying(false);
        return;
      }
      store.set(next);
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [playing, speed, store, r0, r1]);

  // Space toggles play when the replay has focus within; Home / End jump.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === " " || e.key === "k") setPlaying((p) => !p);
    else if (e.key === "ArrowRight" && e.shiftKey) store.set(Math.min(r1, store.get() + 5));
    else if (e.key === "ArrowLeft" && e.shiftKey) store.set(Math.max(r0, store.get() - 5));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="grid min-w-0 gap-3" onKeyDown={onKey}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="grid size-10 shrink-0 place-items-center rounded-md bg-accent text-accent-ink hover:bg-[color-mix(in_srgb,var(--accent)_86%,var(--fg))]"
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause (space)" : "Play (space)"}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="currentColor">
            {playing ? <path d="M3 2h3.5v12H3zM9.5 2H13v12H9.5z" /> : <path d="M3.5 1.8v12.4L14 8z" />}
          </svg>
        </button>
        <Scrubber store={store} tl={tl} r0={r0} r1={r1} drag={drag} scope={scope} />
        <Clock store={store} r0={r0} r1={r1} />
      </div>
      <Readouts store={store} frameAt={frameAt} u={u} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="radiogroup" aria-label="Replay speed" className="inline-grid grid-flow-col gap-0.5 rounded-md border border-line-strong bg-bg p-[3px]">
          {REPLAY_SPEEDS.map((x) => (
            <button key={x} type="button" role="radio" aria-checked={speed === x} onClick={() => setSpeed(x)} className={segBtn(speed === x)}>
              {x}×
            </button>
          ))}
        </div>
        <label className="flex min-h-8 items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-[var(--accent)]" />
          Follow on the map
        </label>
        <span className="text-xs text-muted sm:ml-auto">Drag the bar or the chart, or click the line on the map.</span>
      </div>
    </div>
  );
}

function Scrubber({ store, tl, r0, r1, drag, scope }: { store: ReplayStore; tl: Timeline; r0: number; r1: number; drag: ReturnType<typeof useDrag>; scope: string | null }) {
  const t = useReplayT(store);
  const span = Math.max(1e-6, r1 - r0);
  const f = Math.max(0, Math.min(1, (t - r0) / span));
  const ticks = tl.ticks.filter((k) => k.t > r0 + 1e-6 && k.t < r1 - 1e-6);
  return (
    <div
      {...drag}
      role="slider"
      tabIndex={0}
      aria-label={scope ? `Replay position in ${scope}` : "Replay position"}
      aria-valuemin={0}
      aria-valuemax={Math.round(span)}
      aria-valuenow={Math.round(t - r0)}
      aria-valuetext={fmtClock(t - r0)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 5 : span / 100;
        if (e.key === "ArrowRight") store.set(Math.min(r1, t + step));
        else if (e.key === "ArrowLeft") store.set(Math.max(r0, t - step));
        else if (e.key === "Home") store.set(r0);
        else if (e.key === "End") store.set(r1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      className="relative h-10 min-w-0 flex-1 cursor-pointer touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line-strong" />
      <div className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-accent" style={{ width: `${f * 100}%` }} />
      {ticks.map((k) => (
        <div key={k.key} className="absolute top-1/2 h-4 w-[2px] -translate-x-1/2 -translate-y-1/2 bg-muted" style={{ left: `${((k.t - r0) / span) * 100}%` }} title={k.label} />
      ))}
      {ticks.map((k) => (
        <span key={`l${k.key}`} className="pointer-events-none absolute top-0 -translate-x-1/2 text-[10px] leading-none text-muted" style={{ left: `${((k.t - r0) / span) * 100}%` }}>
          {k.label.replace(/^(Lap|Run) /, "L")}
        </span>
      ))}
      <div className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-accent shadow-[0_0_0_1px_var(--accent)]" style={{ left: `${f * 100}%` }} />
    </div>
  );
}

function Clock({ store, r0, r1 }: { store: ReplayStore; r0: number; r1: number }) {
  const t = useReplayT(store);
  return (
    <span className="timing w-[7.5rem] shrink-0 text-right text-[15px] leading-none">
      {fmtClock(Math.max(0, t - r0))}
      <span className="text-muted"> / {fmtClock(r1 - r0)}</span>
    </span>
  );
}

function Readouts({ store, frameAt, u }: { store: ReplayStore; frameAt: (t: number) => Frame | null; u: Units }) {
  const t = useReplayT(store);
  const f = frameAt(t);
  if (!f) return null;
  const cell = (label: string, value: string, cls = "") => (
    <div className="min-w-0">
      <dt className="label truncate">{label}</dt>
      <dd className={`timing mt-1 text-xl leading-none ${cls}`}>{value}</dd>
    </div>
  );
  const tone = f.delta == null || Math.abs(f.delta) < 0.05 ? "" : f.delta < 0 ? "text-ok" : "text-crit";
  return (
    <dl className="grid grid-cols-3 gap-x-4 gap-y-3 border-y border-line py-3 sm:grid-cols-4 lg:grid-cols-7" aria-live="off">
      {cell("Speed", u.fmtSpeed(f.v))}
      {cell(`${f.label} time`, fmtClock(f.lapT))}
      {cell("Distance", u.fmtLong(f.d))}
      {cell("Gap to best", f.delta == null ? "Best lap" : fmtGap(f.delta), f.delta == null ? "text-muted !font-sans !text-sm" : tone)}
      {f.g != null && cell(f.g <= -0.1 ? "Braking" : f.g >= 0.1 ? "Accelerating" : "Coasting", `${Math.abs(f.g).toFixed(2)} g`)}
      {f.roll != null && cell("Lean", `${Math.abs(f.roll).toFixed(0)}° ${f.roll < -0.5 ? "L" : f.roll > 0.5 ? "R" : ""}`)}
      {f.alt != null && cell("Altitude", `${Math.round(u.short(f.alt * 0.3048))} ${u.shortUnit}`)}
    </dl>
  );
}

/** Speed (or elevation) against session time over the replay range, cursor synced with the map. */
export function ReplayChart({ store, tl, range, u, onUserMove }: { store: ReplayStore; tl: Timeline; range: [number, number]; u: Units; onUserMove?: () => void }) {
  const hasAlt = tl.segs.some((s) => s.line.alt);
  const [mode, setMode] = useState<"speed" | "alt">("speed");
  const m = mode === "alt" && !hasAlt ? "speed" : mode;
  const [ref, w] = useWidth<HTMLDivElement>(800);
  const [r0, r1] = range;
  const span = Math.max(1e-6, r1 - r0);
  const H = 150;
  const P = { l: 40, r: 8, t: 8, b: 22 };
  const pts = useMemo(() => {
    const xs: number[] = [];
    const ys: number[] = [];
    const breaks: number[] = [];
    for (const s of tl.segs) {
      const l: LapLine = s.line;
      const vals = m === "alt" ? l.alt : l.v;
      if (!vals) continue;
      breaks.push(xs.length);
      for (let i = 0; i < l.t.length; i++) {
        const t = s.start + l.t[i];
        if (t < r0 || t > r1) continue;
        xs.push(t);
        ys.push(m === "alt" ? u.short(vals[i] * 0.3048) : u.speed(vals[i]));
      }
    }
    return { xs, ys, breaks: new Set(breaks) };
  }, [tl, m, r0, r1, u]);
  const lo0 = pts.ys.length ? Math.min(...pts.ys) : 0;
  const hi0 = pts.ys.length ? Math.max(...pts.ys) : 1;
  const lo = m === "speed" ? Math.max(0, Math.floor(lo0 / 10) * 10) : Math.floor(lo0 - 2);
  const hi = m === "speed" ? Math.ceil((hi0 + 2) / 10) * 10 : Math.ceil(hi0 + 2);
  const X = (t: number) => P.l + ((t - r0) / span) * (w - P.l - P.r);
  const Y = (v: number) => P.t + (1 - (v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  // one path per lap, each closed down to the axis for the fill
  let d = "";
  let area = "";
  let runStart = 0;
  for (let i = 0; i <= pts.xs.length; i++) {
    if (i === pts.xs.length || (i > 0 && pts.breaks.has(i))) {
      if (i - runStart > 1) {
        let seg = "";
        for (let j = runStart; j < i; j++) seg += `${j === runStart ? "M" : "L"}${X(pts.xs[j]).toFixed(1)},${Y(pts.ys[j]).toFixed(1)}`;
        d += seg;
        area += `${seg}L${X(pts.xs[i - 1]).toFixed(1)},${H - P.b}L${X(pts.xs[runStart]).toFixed(1)},${H - P.b}Z`;
      }
      runStart = i;
    }
  }
  const yTicks = niceTicks(lo, hi, 3, m === "speed" ? [10, 20, 25, 50] : [5, 10, 20, 25, 50, 100, 200]);
  const xTicks = niceTicks(0, span, w < 480 ? 4 : 8, [5, 10, 15, 20, 30, 60, 120, 300, 600]);

  // the cursor follows the store without re-rendering the chart
  const cursor = useRef<SVGLineElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const draw = () => {
      const t = store.get();
      const x = X(Math.max(r0, Math.min(r1, t)));
      cursor.current?.setAttribute("x1", String(x));
      cursor.current?.setAttribute("x2", String(x));
      // value at t: nearest point
      let lo2 = 0;
      let hi2 = pts.xs.length - 1;
      while (hi2 - lo2 > 1) {
        const mid = (lo2 + hi2) >> 1;
        if (pts.xs[mid] <= t) lo2 = mid;
        else hi2 = mid;
      }
      if (pts.xs.length && dot.current) {
        dot.current.setAttribute("cx", String(x));
        dot.current.setAttribute("cy", String(Y(pts.ys[lo2])));
      }
    };
    draw();
    return store.subscribe(draw);
  });
  const drag = useDrag((f) => {
    onUserMove?.();
    const x = f * w;
    store.set(r0 + Math.max(0, Math.min(1, (x - P.l) / (w - P.l - P.r))) * span);
  });

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted">{m === "speed" ? `Speed, ${u.speedUnit}` : `Elevation, ${u.shortUnit}`} · drag to move the marker</span>
        {hasAlt && (
          <div role="radiogroup" aria-label="Chart" className="inline-grid grid-flow-col gap-0.5 rounded-md border border-line-strong bg-bg p-[3px]">
            <button type="button" role="radio" aria-checked={m === "speed"} onClick={() => setMode("speed")} className={segBtn(m === "speed")}>
              Speed
            </button>
            <button type="button" role="radio" aria-checked={m === "alt"} onClick={() => setMode("alt")} className={segBtn(m === "alt")}>
              Elevation
            </button>
          </div>
        )}
      </div>
      <div ref={ref} className="min-w-0">
        <svg width={w} height={H} className="block cursor-crosshair touch-none select-none" {...drag} aria-label={m === "speed" ? "Speed over the replay" : "Elevation over the replay"} role="img">
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={P.l} x2={w - P.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
              <text x={P.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="tnum">
                {v}
              </text>
            </g>
          ))}
          {xTicks.map((s) => (
            <text key={s} x={X(r0 + s)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--muted)" className="tnum">
              {fmtClock(s).replace(/\.0$/, "")}
            </text>
          ))}
          {tl.ticks
            .filter((k) => k.t > r0 && k.t < r1)
            .map((k) => (
              <line key={k.key} x1={X(k.t)} x2={X(k.t)} y1={P.t} y2={H - P.b} stroke="var(--line-strong)" strokeDasharray="3 4" />
            ))}
          {area && <path d={area} fill="var(--accent-soft)" />}
          <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.75" strokeLinejoin="round" />
          <line ref={cursor} y1={P.t} y2={H - P.b} stroke="var(--fg)" strokeWidth="1.5" />
          <circle ref={dot} r="4" fill="var(--accent)" stroke="var(--bg)" strokeWidth="2" />
        </svg>
      </div>
    </div>
  );
}
