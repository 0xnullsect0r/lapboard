"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { btnGhost } from "@/components/styles";
import { Icon } from "@/components/ui";
import { ACCEL_G, type CornerRun, deltaAt, type LapAnalysis, type LapLine, longAccel, pointAt } from "@/lib/corners";
import { accelColor, BRAKE_FULL, COAST, leanColor, SPEED_STOPS, speedColor, THROTTLE_FULL } from "@/lib/ramps";
import { buildTimeline, frameAt as replayFrame, segAt, timeOfSample, windowTimes } from "@/lib/replay";
import { CornerChart } from "./CornerChart";
import { Replay, ReplayChart, ReplayStore } from "./Replay";
import type { MapMark, ReplayMarker } from "./SpeedLeaflet";
import { fmtClock, fmtGap, type Units, units as unitsOf } from "./units";

const SpeedLeaflet = dynamic(() => import("./SpeedLeaflet"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading map…</div>,
});

type Mode = "speed" | "accel" | "lean";

/** Within this many seconds a corner counts as even with the best lap (no colour). */
const EVEN = 0.05;

const selCls = "min-h-9 rounded-md border border-line-strong bg-bg px-2.5 text-sm text-fg hover:border-dim";

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-grid auto-cols-auto grid-flow-col gap-1 rounded-md border border-line-strong bg-bg p-[3px]">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={`min-h-8 whitespace-nowrap rounded-[5px] px-3 text-sm transition-colors ${
            value === o.v ? "bg-panel-2 font-medium text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-fg"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const gapTone = (g: number | null | undefined) => (g == null || Math.abs(g) < EVEN ? "text-muted" : g < 0 ? "text-ok" : "text-crit");

/**
 * Colour of each segment of the line for the chosen measure, and what the legend needs. Speed
 * spans the lap (from its 2nd percentile, so one stop doesn't wash the rest out), or just the
 * corner window when zoomed in, so braking, the slowest point and the exit read apart.
 */
function paint(line: LapLine, mode: Mode, win: { from: number; to: number } | null) {
  const n = line.v.length;
  if (mode === "accel") {
    const a = longAccel(line);
    return { colors: Array.from({ length: n - 1 }, (_, i) => accelColor(Math.round(((a[i] + a[i + 1]) / 2) * 40) / 40)), values: a };
  }
  if (mode === "lean" && line.roll) {
    const r = line.roll;
    const max = Math.max(5, ...r.map(Math.abs));
    return { colors: Array.from({ length: n - 1 }, (_, i) => leanColor(Math.round((r[i] + r[i + 1]) / 2), max)), values: r, max };
  }
  let lo: number;
  let hi: number;
  if (win) {
    const vs = line.v.filter((_, i) => line.d[i] >= win.from - 15 && line.d[i] <= win.to + 15);
    lo = Math.min(...vs);
    hi = Math.max(...vs);
  } else {
    const sorted = [...line.v].sort((a, b) => a - b);
    lo = sorted[Math.floor(sorted.length * 0.02)];
    hi = sorted[sorted.length - 1];
  }
  if (!(hi - lo >= 2)) hi = lo + 2;
  const q = (hi - lo) / 40;
  const colors = Array.from({ length: n - 1 }, (_, i) => {
    const v = Math.max(lo, Math.min(hi, (line.v[i] + line.v[i + 1]) / 2));
    return speedColor(lo + Math.round((v - lo) / q) * q, lo, hi);
  });
  return { colors, values: line.v, lo, hi };
}

export function SpeedMap({
  analysis,
  system,
  initialLap,
  starts,
}: {
  analysis: LapAnalysis;
  system: "imperial" | "metric";
  initialLap: string;
  /** session seconds each of this session's laps starts at (line key → start_t), for the replay */
  starts: Record<string, number>;
}) {
  const { lines, corners, runs, bestKey } = analysis;
  const u = useMemo(() => unitsOf(system), [system]);
  const byKey = useMemo(() => new Map(lines.map((l) => [l.key, l])), [lines]);
  const best = byKey.get(bestKey)!;
  const fastestOther = (k: string) =>
    lines
      .filter((l) => l.key !== k)
      .sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0]?.key ?? "";
  const [lapKey, setLapKey] = useState(byKey.has(initialLap) ? initialLap : bestKey);
  const [cmpKey, setCmpKey] = useState(lapKey !== bestKey ? bestKey : fastestOther(lapKey));
  const [mode, setMode] = useState<Mode>("speed");
  const [sel, setSel] = useState<number | null>(null);
  const [showCmp, setShowCmp] = useState(true);
  const mapBox = useRef<HTMLDivElement>(null);

  const line = byKey.get(lapKey) ?? best;
  const cmp = cmpKey && cmpKey !== lapKey ? (byKey.get(cmpKey) ?? null) : null;
  const hasLean = lines.some((l) => l.roll);
  const m = mode === "lean" && !line.roll ? "speed" : mode;
  const own0 = runs[line.key];
  const win = useMemo(() => {
    const r = sel != null ? own0?.[sel - 1] : null;
    return r ? { from: r.from, to: r.to } : null;
  }, [own0, sel]);
  const painted = useMemo(() => paint(line, m, win), [line, m, win]);
  const accel = useMemo(() => (m === "accel" ? painted.values : null), [m, painted]);
  const own = runs[line.key] ?? [];
  const bestRuns = runs[bestKey] ?? [];
  const cmpRuns = cmp ? (runs[cmp.key] ?? []) : [];
  const isBest = line.key === bestKey;

  const corner = sel != null ? corners[sel - 1] : null;
  const run = sel != null ? own[sel - 1] : null;
  const cmpRun = sel != null && cmp ? cmpRuns[sel - 1] : null;

  const pick = useCallback(
    (n: number | null) => {
      setSel(n);
      if (n == null) return;
      const box = mapBox.current?.getBoundingClientRect();
      if (box && (box.top < 0 || box.top > window.innerHeight * 0.5)) {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        mapBox.current!.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
      }
    },
    [],
  );

  // ← / → step through corners, Esc goes back to the whole lap
  useEffect(() => {
    if (sel == null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, select, textarea, [contenteditable]") || t.closest(".leaflet-container"))) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") setSel((s) => (s == null ? s : Math.min(corners.length, s + 1)));
      else if (e.key === "ArrowLeft") setSel((s) => (s == null ? s : Math.max(1, s - 1)));
      else if (e.key === "Escape") setSel(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, corners.length]);

  const marks = useMemo<MapMark[]>(() => {
    if (!run) return [];
    const at = (l: LapLine, d: number) => pointAt(l, d);
    const out: MapMark[] = [];
    if (run.brake) out.push({ kind: "brake", ...pick2(at(line, run.brake.start)), label: `Brake ${Math.round(u.speed(run.entry))}` });
    else out.push({ kind: "entry", ...pick2(at(line, run.from)), label: `In ${Math.round(u.speed(run.entry))}` });
    out.push({ kind: "min", ...pick2(at(line, run.minAt)), label: `Min ${Math.round(u.speed(run.min))}` });
    out.push({ kind: "exit", ...pick2(at(line, run.to)), label: `Out ${Math.round(u.speed(run.exit))}` });
    if (cmp && cmpRun && showCmp) {
      if (cmpRun.brake) out.push({ kind: "brake", ...pick2(at(cmp, cmpRun.brake.start)), label: "", other: true });
      out.push({ kind: "min", ...pick2(at(cmp, cmpRun.minAt)), label: "", other: true });
    }
    return out;
  }, [run, cmp, cmpRun, showCmp, line, u]);

  const focus = useMemo(() => (run ? { from: run.from, to: run.to } : null), [run]);
  // In the corner view the selected corner's tag would sit on its markers; the side column names it.
  const cornerPins = useMemo(
    () =>
      corners
        .filter((c) => c.n !== sel)
        .map((c) => {
          // on this lap's own line, halfway through the bend
          const r = own[c.n - 1];
          const p = r ? pointAt(line, (r.turnIn + r.turnOut) / 2) : c;
          return { ...c, lat: p.lat, lon: p.lon };
        }),
    [corners, own, line, sel],
  );

  const lapOptions = lines.map((l) => (
    <option key={l.key} value={l.key}>
      {l.label}
      {l.time != null ? ` · ${fmtLapShort(l.time)}` : ""}
      {l.key === bestKey ? " (best)" : ""}
    </option>
  ));

  const deltas = own.map((r, i) => (r && bestRuns[i] && !isBest ? r.time - bestRuns[i]!.time : null));
  const ranked = deltas.map((g, i) => ({ g, n: i + 1 })).filter((x): x is { g: number; n: number } => x.g != null);
  const lost = [...ranked].sort((a, b) => b.g - a.g).filter((x) => x.g >= EVEN).slice(0, 3);
  const gained = [...ranked].sort((a, b) => a.g - b.g).filter((x) => x.g <= -EVEN).slice(0, 3);
  const coarse = analysis.spacing > 15;

  /* ---------------------------------------------------------------- replay */
  const accelOf = useMemo(() => {
    const cache = new Map<LapLine, number[]>();
    return (l: LapLine) => {
      let a = cache.get(l);
      if (!a) cache.set(l, (a = longAccel(l)));
      return a;
    };
  }, []);
  const tl = useMemo(() => buildTimeline(lines, starts, starts[lapKey] == null ? lapKey : undefined), [lines, starts, lapKey]);
  const store = useMemo(() => new ReplayStore(starts[initialLap] ?? 0), [starts, initialLap]);
  const marker = useRef<ReplayMarker | null>(null);
  const [follow, setFollow] = useState(false);
  const range = useMemo<[number, number]>(() => {
    const w = run ? windowTimes(tl, line.key, run.from, run.to) : null;
    return w ?? [tl.t0, tl.t1];
  }, [tl, run, line.key]);
  const frameAt = useCallback((t: number) => replayFrame(tl, t, best, accelOf), [tl, best, accelOf]);
  const lapRef = useRef(lapKey);
  lapRef.current = lapKey;
  const selRef = useRef(sel);
  selRef.current = sel;
  const followRef = useRef(follow);
  followRef.current = follow;
  // the marker moves on every change; crossing into another lap selects that lap
  useEffect(() => {
    const draw = () => {
      const t = store.get();
      const seg = segAt(tl, t);
      if (seg && seg.key !== lapRef.current && selRef.current == null) {
        setLapKey(seg.key);
        setCmpKey((c) => (c === seg.key ? (seg.key !== bestKey ? bestKey : fastestOther(seg.key)) : c));
      }
      const f = frameAt(t);
      if (f) marker.current?.set(f.lat, f.lon, f.heading, followRef.current);
    };
    draw();
    return store.subscribe(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, tl, frameAt]);
  // the Lap select puts the replay at the start of that lap
  const chooseLap = (k: string) => {
    setLapKey(k);
    if (cmpKey === k) setCmpKey(k !== bestKey ? bestKey : fastestOther(k));
    if (starts[k] != null) store.set(starts[k]);
  };
  // "Lap 3" in the Laps panel links to #replay-3: jump there and bring the map into view
  useEffect(() => {
    const go = () => {
      const m = /^#replay-(\d+)$/.exec(window.location.hash);
      if (!m || starts[m[1]] == null) return;
      setSel(null);
      setLapKey(m[1]);
      store.set(starts[m[1]]);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      mapBox.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [starts, store]);
  const onPick = useCallback(
    (i: number) => {
      const t = timeOfSample(tl, line.key, i);
      if (t != null) store.set(Math.max(range[0], Math.min(range[1], t)));
    },
    [tl, line.key, store, range],
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <label className="flex items-center gap-2 text-[13px] font-medium text-fg">
          Lap
          <select value={lapKey} onChange={(e) => chooseLap(e.target.value)} className={selCls}>
            {lapOptions}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] font-medium text-fg">
          Compare
          <select value={cmp ? cmpKey : ""} onChange={(e) => setCmpKey(e.target.value)} className={selCls}>
            <option value="">None</option>
            {lines
              .filter((l) => l.key !== lapKey)
              .map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                  {l.time != null ? ` · ${fmtLapShort(l.time)}` : ""}
                </option>
              ))}
          </select>
        </label>
        <div className="sm:ml-auto">
          <Seg
            label="Colour the line by"
            value={m}
            onChange={setMode}
            options={[
              { v: "speed", label: "Speed" },
              { v: "accel", label: "Braking / throttle" },
              ...(hasLean && line.roll ? [{ v: "lean" as const, label: "Lean" }] : []),
            ]}
          />
        </div>
      </div>

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="grid min-w-0 content-start gap-3">
          <div ref={mapBox} className="panel h-[min(64vh,560px)] min-h-[320px] scroll-mt-20 overflow-hidden p-0 sm:h-[min(70vh,640px)]">
            <SpeedLeaflet
              line={line}
              colors={painted.colors}
              cmp={showCmp ? cmp : null}
              corners={cornerPins}
              selected={sel}
              focus={focus}
              marks={marks}
              onCorner={pick}
              onPick={onPick}
              marker={marker}
            />
          </div>
          <Legend mode={m} painted={painted} u={u} zoomed={!!corner} cmp={showCmp && corner ? cmp : null} />
          {tl.segs.length > 0 && (
            <div className="grid min-w-0 gap-4 pt-1">
              <Replay store={store} tl={tl} range={range} frameAt={frameAt} u={u} follow={follow} setFollow={setFollow} scope={corner ? `Corner ${corner.n}` : null} />
              <ReplayChart store={store} tl={tl} range={range} u={u} />
            </div>
          )}
        </div>

        <aside className="min-w-0" aria-live="polite">
          {corner ? (
            <CornerDetail
              key={corner.n}
              n={corner.n}
              count={corners.length}
              corner={corner}
              line={line}
              run={run ?? null}
              cmp={cmp}
              cmpRun={cmpRun ?? null}
              bestGap={run && bestRuns[corner.n - 1] && !isBest && cmp?.key !== bestKey ? run.time - bestRuns[corner.n - 1]!.time : null}
              bestLabel={best.label}
              showCmp={showCmp}
              setShowCmp={setShowCmp}
              u={u}
              onPick={pick}
            />
          ) : (
            <div className="grid gap-5">
              <div>
                <h3 className="text-[15px] font-semibold">
                  {line.label}
                  {isBest && <span className="font-normal text-muted">, the best lap</span>}
                </h3>
                <p className="mt-1 text-[13px] text-muted">
                  {analysis.source === "route"
                    ? `${corners.length} corners from the track's route, matched by position on every lap, so a corner has the same number here and on the phone.`
                    : `${corners.length} corners, found on ${isBest ? "this lap" : best.label} and matched by position on every lap, so a corner keeps its number.`}
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4">
                <div>
                  <dt className="label">Lap time</dt>
                  <dd className="timing mt-1 text-2xl leading-none">{line.time != null ? fmtLapShort(line.time) : "—"}</dd>
                </div>
                {isBest ? (
                  <div>
                    <dt className="label">Corners</dt>
                    <dd className="timing mt-1 text-2xl leading-none">{corners.length}</dd>
                  </div>
                ) : (
                  <div>
                    <dt className="label">vs {best.label}</dt>
                    <dd className={`timing mt-1 text-2xl leading-none ${gapTone(line.time != null && best.time != null ? line.time - best.time : null)}`}>
                      {line.time != null && best.time != null ? fmtGap(line.time - best.time) : "—"}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="label">Slowest</dt>
                  <dd className="timing mt-1 text-lg leading-none">{u.fmtSpeed(Math.min(...line.v))}</dd>
                </div>
                <div>
                  <dt className="label">Fastest</dt>
                  <dd className="timing mt-1 text-lg leading-none">{u.fmtSpeed(Math.max(...line.v))}</dd>
                </div>
              </dl>
              {!isBest && (lost.length > 0 || gained.length > 0) && (
                <div className="grid grid-cols-2 gap-x-6">
                  <CornerList title={`Lost to ${best.label}`} items={lost} onPick={pick} />
                  <CornerList title="Gained" items={gained} onPick={pick} />
                </div>
              )}
              <p className="text-[13px] leading-relaxed text-muted">
                Pick a corner number on the map, or a row below, to zoom in on it.{" "}
                <span className="hidden [@media(hover:hover)]:inline">
                  Then <kbd className="font-sans text-fg">←</kbd> <kbd className="font-sans text-fg">→</kbd> step through the corners and{" "}
                  <kbd className="font-sans text-fg">Esc</kbd> goes back to the whole lap.
                </span>
              </p>
              {coarse && (
                <p className="text-[13px] leading-relaxed text-slow">
                  This lap&apos;s trace has a point every {Math.round(analysis.spacing)} m, so braking points and corner speeds are approximate. Re-analyse the session to refresh it.
                </p>
              )}
            </div>
          )}
        </aside>
      </div>

      <div className="mt-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-[15px] font-semibold leading-6">Corners</h3>
          <span className="text-xs text-muted">
            {line.label}
            {isBest ? ", the best lap" : `, gap to ${best.label} through each corner`}
          </span>
        </div>
        <CornerTable
          corners={corners}
          own={own}
          deltas={deltas}
          sel={sel}
          onPick={pick}
          u={u}
          isBest={isBest}
          bestLabel={best.label}
          cmpDeltas={cmp && cmp.key !== bestKey ? own.map((r, i) => (r && cmpRuns[i] ? r.time - cmpRuns[i]!.time : null)) : null}
          cmpLabel={cmp?.label ?? null}
        />
      </div>
    </div>
  );
}

function pick2(p: { lat: number; lon: number }) {
  return { lat: p.lat, lon: p.lon };
}

function fmtLapShort(s: number) {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m ? `${m}:${r.toFixed(3).padStart(6, "0")}` : r.toFixed(3);
}

function CornerList({ title, items, onPick }: { title: string; items: { g: number; n: number }[]; onPick: (n: number) => void }) {
  if (!items.length) return <div />;
  return (
    <div className="min-w-0">
      <h4 className="label mb-1.5">{title}</h4>
      <ul className="grid gap-0.5">
        {items.map((x) => (
          <li key={x.n}>
            <button type="button" onClick={() => onPick(x.n)} className="flex min-h-7 w-full items-baseline justify-between gap-3 rounded-sm text-left text-[13px] hover:text-accent">
              <span>Corner {x.n}</span>
              <span className={`timing text-[15px] ${gapTone(x.g)}`}>{fmtGap(x.g)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Legend({ mode, painted, u, zoomed, cmp }: { mode: Mode; painted: ReturnType<typeof paint>; u: Units; zoomed: boolean; cmp: LapLine | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted">
      {mode === "speed" && painted.lo != null && painted.hi != null && (
        <div className="flex items-center gap-2">
          <span className="timing text-[13px] text-fg">{Math.round(u.speed(painted.lo))}</span>
          <span aria-hidden className="h-2.5 w-36 rounded-[2px] sm:w-48" style={{ background: `linear-gradient(90deg, ${SPEED_STOPS.join(", ")})` }} />
          <span className="timing text-[13px] text-fg">{Math.round(u.speed(painted.hi))}</span>
          <span>{u.speedUnit}, slow to fast {zoomed ? "in this corner" : "on this lap"}</span>
        </div>
      )}
      {mode === "accel" && (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-10 rounded-[2px]" style={{ background: `linear-gradient(90deg, ${accelColor(-ACCEL_G)}, ${accelColor(-BRAKE_FULL)})` }} />
            Braking, {ACCEL_G}–{BRAKE_FULL}+ g
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-5 rounded-[2px]" style={{ background: COAST }} />
            Coasting, under {ACCEL_G} g
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-10 rounded-[2px]" style={{ background: `linear-gradient(90deg, ${accelColor(ACCEL_G)}, ${accelColor(THROTTLE_FULL)})` }} />
            Accelerating, {ACCEL_G}–{THROTTLE_FULL}+ g
          </li>
        </ul>
      )}
      {mode === "lean" && painted.max != null && (
        <div className="flex items-center gap-2">
          <span>Left {Math.round(painted.max)}°</span>
          <span aria-hidden className="h-2.5 w-40 rounded-[2px]" style={{ background: `linear-gradient(90deg, ${leanColor(-painted.max, painted.max)}, ${leanColor(0, painted.max)}, ${leanColor(painted.max, painted.max)})` }} />
          <span>Right {Math.round(painted.max)}°</span>
        </div>
      )}
      {zoomed && cmp && (
        <span className="flex items-center gap-1.5">
          <svg aria-hidden width="22" height="6">
            <path d="M0 3H22" stroke="var(--fg)" strokeWidth="2" strokeDasharray="5 4" />
          </svg>
          {cmp.label}
        </span>
      )}
    </div>
  );
}

function CornerDetail({
  n,
  count,
  corner,
  line,
  run,
  cmp,
  cmpRun,
  bestGap,
  bestLabel,
  showCmp,
  setShowCmp,
  u,
  onPick,
}: {
  n: number;
  count: number;
  corner: LapAnalysis["corners"][number];
  line: LapLine;
  run: CornerRun | null;
  cmp: LapLine | null;
  cmpRun: CornerRun | null;
  bestGap: number | null;
  bestLabel: string;
  showCmp: boolean;
  setShowCmp: (v: boolean) => void;
  u: Units;
  onPick: (n: number | null) => void;
}) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
  }, []);
  // Cells are numbers only; the unit is in the row label, so three columns fit beside the map.
  const sp = (v: number | undefined) => (v == null ? null : Math.round(u.speed(v)));
  const ft = (m: number | null | undefined) => (m == null ? null : Math.round(u.short(m)));
  const num = (x: number | null, d = 0) => (x == null ? "—" : x.toFixed(d));
  const diff = (a: number | null, b: number | null, d = 0) => {
    if (a == null || b == null) return "";
    const x = +(a - b).toFixed(d);
    return `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x).toFixed(d)}`;
  };
  const brakeBefore = (r: CornerRun | null | undefined) => (r?.brake ? r.turnIn - r.brake.start : null);
  // braking that starts inside the bend (trail braking) reads "39 past", not "−39"
  const bp = (r: CornerRun) => {
    const x = ft(brakeBefore(r))!;
    return x < 0 ? `${-x} past` : String(x);
  };
  const S = u.speedUnit;
  const D = u.shortUnit;
  const rows: { k: string; a: string; b: string; d: string }[] = run
    ? [
        { k: `${run.brake ? "Entry, at the brakes" : "Entry"} (${S})`, a: num(sp(run.entry)), b: num(sp(cmpRun?.entry)), d: diff(sp(run.entry), sp(cmpRun?.entry)) },
        {
          k: `Brakes before turn-in (${D})`,
          a: run.brake ? bp(run) : "None",
          b: cmpRun ? (cmpRun.brake ? bp(cmpRun) : "None") : "—",
          d: diff(ft(brakeBefore(run)), ft(brakeBefore(cmpRun))),
        },
        { k: `Braking distance (${D})`, a: num(ft(run.brake?.dist)), b: num(ft(cmpRun?.brake?.dist)), d: diff(ft(run.brake?.dist), ft(cmpRun?.brake?.dist)) },
        { k: "Braking time (s)", a: num(run.brake?.time ?? null, 1), b: num(cmpRun?.brake?.time ?? null, 1), d: diff(run.brake?.time ?? null, cmpRun?.brake?.time ?? null, 1) },
        { k: "Peak braking (g)", a: num(run.brake?.peakG ?? null, 2), b: num(cmpRun?.brake?.peakG ?? null, 2), d: "" },
        { k: `Slowest (${S})`, a: num(sp(run.min)), b: num(sp(cmpRun?.min)), d: diff(sp(run.min), sp(cmpRun?.min)) },
        { k: `Exit (${S})`, a: num(sp(run.exit)), b: num(sp(cmpRun?.exit)), d: diff(sp(run.exit), sp(cmpRun?.exit)) },
      ]
    : [];
  const gap = run && cmpRun ? run.time - cmpRun.time : null;

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 ref={head} tabIndex={-1} className="text-[15px] font-semibold outline-none">
            Corner {n} <span className="font-normal text-muted">of {count}</span>
          </h3>
          <p className="mt-0.5 text-[13px] text-muted">
            {corner.dir === "left" ? "Left" : "Right"}, {corner.angle}° · {u.fmtLong(run?.turnIn ?? corner.turnIn)} into the lap
          </p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" className={`${btnGhost} px-2`} onClick={() => onPick(Math.max(1, n - 1))} disabled={n <= 1} aria-label="Previous corner" title="Previous corner (←)">
            <Icon name="chevron-left" size={16} />
          </button>
          <button type="button" className={`${btnGhost} px-2`} onClick={() => onPick(Math.min(count, n + 1))} disabled={n >= count} aria-label="Next corner" title="Next corner (→)">
            <Icon name="chevron-right" size={16} />
          </button>
          <button type="button" className={`${btnGhost} px-2.5`} onClick={() => onPick(null)} title="Whole lap (Esc)">
            Whole lap
          </button>
        </div>
      </div>

      {!run ? (
        <p className="rounded-md border border-line bg-panel px-4 py-3 text-sm text-muted">
          {line.label} didn&apos;t drive this corner (a different route, or the lap ended first).
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-6 border-y border-line py-4">
            <div>
              <dt className="label">Time through</dt>
              <dd className="timing mt-1 text-[30px] leading-none">{run.time.toFixed(2)}</dd>
              <dd className="mt-1 text-xs text-muted">{u.fmtShort(run.to - run.from)} of road</dd>
            </div>
            {cmp ? (
              <div>
                <dt className="label">vs {cmp.label}</dt>
                <dd className={`timing mt-1 text-[30px] leading-none ${gapTone(gap)}`}>{gap != null ? fmtGap(gap) : "—"}</dd>
                {gap == null && <dd className="mt-1 text-xs text-muted">Not driven on {cmp.label}</dd>}
                {bestGap != null && (
                  <dd className="mt-1 text-xs text-muted">
                    <span className={gapTone(bestGap)}>{fmtGap(bestGap)}</span> vs {bestLabel}
                  </dd>
                )}
              </div>
            ) : bestGap != null ? (
              <div>
                <dt className="label">vs {bestLabel}</dt>
                <dd className={`timing mt-1 text-[30px] leading-none ${gapTone(bestGap)}`}>{fmtGap(bestGap)}</dd>
              </div>
            ) : (
              <div>
                <dt className="label">Slowest</dt>
                <dd className="timing mt-1 text-[30px] leading-none">{u.fmtSpeed(run.min)}</dd>
              </div>
            )}
          </dl>

          <table className="dtable text-[13px] [&_td]:!px-1.5 [&_th]:!px-1.5 [&_tr>*:first-child]:!pl-0 [&_tr>*:last-child]:!pr-0">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Measure</span>
                </th>
                <th scope="col" className="num text-accent">
                  {line.label}
                </th>
                {cmp && (
                  <th scope="col" className="num">
                    {cmp.label}
                  </th>
                )}
                {cmp && (
                  <th scope="col" className="num">
                    Diff
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.k}>
                  <th scope="row" className="!border-b-line py-2 text-left font-normal leading-snug text-muted">
                    {r.k}
                  </th>
                  <td className="num timing text-[15px]">{r.a}</td>
                  {cmp && <td className="num timing text-[15px] text-muted">{r.b}</td>}
                  {cmp && <td className="num timing w-10 text-[13px] text-muted">{r.d}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          <CornerChart
            corner={corner}
            u={u}
            a={{ line, run, label: line.label }}
            b={cmp && cmpRun && showCmp ? { line: cmp, run: cmpRun, label: cmp.label } : null}
          />
          {cmp && (
            <label className="flex min-h-6 items-center gap-2 text-[13px] text-muted">
              <input type="checkbox" checked={showCmp} onChange={(e) => setShowCmp(e.target.checked)} className="accent-[var(--accent)]" />
              Show {cmp.label}&apos;s line and trace
            </label>
          )}
        </>
      )}
    </div>
  );
}

function CornerTable({
  corners,
  own,
  deltas,
  sel,
  onPick,
  u,
  isBest,
  bestLabel,
  cmpDeltas,
  cmpLabel,
}: {
  corners: LapAnalysis["corners"];
  own: (CornerRun | null)[];
  deltas: (number | null)[];
  sel: number | null;
  onPick: (n: number) => void;
  u: Units;
  isBest: boolean;
  bestLabel: string;
  cmpDeltas: (number | null)[] | null;
  cmpLabel: string | null;
}) {
  if (!corners.length) {
    return <p className="rounded-md border border-line bg-panel px-4 py-5 text-sm text-muted">No corners found: this lap never turns more than 25° in one go.</p>;
  }
  return (
    <div className="max-w-4xl">
      <div className="max-h-[34rem] overflow-y-auto overscroll-contain">
        <table className="dtable text-[13px]">
          <thead className="sticky top-0 z-10 bg-bg">
            <tr>
              <th scope="col">Corner</th>
              <th scope="col" className="hidden sm:table-cell">
                Turn
              </th>
              <th scope="col" className="num">
                Entry
              </th>
              <th scope="col" className="num hidden md:table-cell">
                Braking
              </th>
              <th scope="col" className="num">
                Min
              </th>
              <th scope="col" className="num">
                Exit
              </th>
              <th scope="col" className="num">
                Time
              </th>
              {!isBest && (
                <th scope="col" className="num">
                  <span className="sm:hidden">Gap</span>
                  <span className="hidden sm:inline">vs {bestLabel}</span>
                </th>
              )}
              {cmpDeltas && (
                <th scope="col" className="num hidden sm:table-cell">
                  vs {cmpLabel}
                </th>
              )}
            </tr>
          </thead>
        <tbody>
          {corners.map((c, i) => {
            const r = own[i];
            const g = deltas[i];
            const on = sel === c.n;
            return (
              <tr
                key={c.n}
                onClick={() => onPick(c.n)}
                className={`cursor-pointer ${on ? "!bg-accent-soft" : ""}`}
                aria-selected={on}
              >
                <td className="whitespace-nowrap">
                  <button type="button" onClick={(e) => (e.stopPropagation(), onPick(c.n))} className="timing text-[15px] text-fg hover:text-accent" aria-label={`Corner ${c.n}, zoom in`}>
                    C{c.n}
                  </button>
                </td>
                <td className="hidden whitespace-nowrap text-muted sm:table-cell">
                  {c.dir === "left" ? "Left" : "Right"} {c.angle}°
                </td>
                {r ? (
                  <>
                    <td className="num timing text-[15px]">{Math.round(u.speed(r.entry))}</td>
                    <td className="num hidden whitespace-nowrap text-muted md:table-cell">{r.brake ? u.fmtShort(r.brake.dist) : "—"}</td>
                    <td className="num timing text-[15px]">{Math.round(u.speed(r.min))}</td>
                    <td className="num timing text-[15px]">{Math.round(u.speed(r.exit))}</td>
                    <td className="num timing text-[15px]">{r.time.toFixed(2)}</td>
                    {!isBest && <td className={`num timing text-[15px] ${gapTone(g)}`}>{g != null ? fmtGap(g) : "—"}</td>}
                    {cmpDeltas && <td className={`num timing hidden text-[15px] sm:table-cell ${gapTone(cmpDeltas[i])}`}>{cmpDeltas[i] != null ? fmtGap(cmpDeltas[i]) : "—"}</td>}
                  </>
                ) : (
                  <td colSpan={8} className="text-muted">
                    Not driven on this lap
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Speeds in {u.speedUnit}, braking as distance. Time runs from just before the braking point to just past the exit, between the same two places on every lap. Gaps:
        minus is quicker.
      </p>
    </div>
  );
}
