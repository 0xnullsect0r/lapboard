"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DragRuns, fmtMps } from "@/components/DragRuns";
import { SECTOR_MARK, SECTOR_TEXT, SectorStrip } from "@/components/SectorStrip";
import { btnDanger, btnGhost, inputCls } from "@/components/styles";
import { toast } from "@/components/Toasts";
import { Back, Empty, Icon, PageHead, Panel, Readout } from "@/components/ui";
import { ACTIVE_MS, KEEP_POINTS, liveColour, type LiveEvent, type LivePoint, type LiveSnapshot, type LiveState, type LiveTrack } from "@/lib/live-shared";
import { DRAG_SPEED_SPLITS, MODE_LABEL, asMode, type DragRunT } from "@/lib/modes";
import { fmtDelta, fmtLap, type SectorColor } from "@/lib/sectors";
import { distanceM } from "@/lib/trackdef";
import type { LiveSpan } from "./LiveMap";
import { LivePlayer } from "./LivePlayer";

const LiveMap = dynamic(() => import("./LiveMap"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center border border-line bg-ink-3 text-sm text-paper">Loading the map…</div>,
});

type Units = "imperial" | "metric";

export interface LiveViewProps {
  liveId: string;
  /** Signed-in owner (share controls, session link) or a share-link viewer. */
  owner: boolean;
  share: string | null;
  /** The owner's current share token, if a link exists. */
  shareToken: string | null;
  units: Units;
  tz: string;
  meta: { trackName: string; mode: string; startedAt: number | null };
  /** Share-link viewers through /s/<token>: the base of the stream and media URLs (…/stream, …/media). */
  api?: string;
  /** Show the live video (a share link can leave it out). */
  video?: boolean;
  /** The owner's share control (the share sheet). */
  shareSlot?: ReactNode;
  /** The site's public address (PUBLIC_URL) for a share link shown here. */
  publicBase?: string | null;
}

const WORD: Record<SectorColor, string> = { purple: "personal best", green: "usual", yellow: "slower", grey: "no reference" };
const DRAG_LABEL: Record<string, string> = {
  "60ft": "60 ft",
  "330ft": "330 ft",
  eighth: "1/8 mile",
  "1000ft": "1000 ft",
  quarter: "1/4 mile",
  "0-30mph": "0-30 mph",
  "0-60mph": "0-60 mph",
  "0-100kmh": "0-100 km/h",
  "0-100mph": "0-100 mph",
  "60-130mph": "60-130 mph",
};

const agoText = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

/** Lean as the phone reports it: degrees from upright, positive to the right. */
const fmtLean = (r: number | null | undefined) => (r == null ? "—" : `${Math.abs(r).toFixed(0)}°${Math.abs(r) >= 1 ? (r > 0 ? " R" : " L") : ""}`);

/** When the car last passed through a gate: the closest fix of its latest visit inside the radius. */
function lastGatePass(pts: LivePoint[], gate: { lat: number; lon: number; radius: number }, before: number): number | null {
  const r = Math.max(gate.radius, 15);
  let best: LivePoint | null = null;
  let bestD = Infinity;
  let inVisit = false;
  for (let i = pts.length - 1; i >= 0; i--) {
    if (pts[i][0] > before) continue;
    const d = distanceM(pts[i][1], pts[i][2], gate.lat, gate.lon);
    if (d <= r) {
      inVisit = true;
      if (d < bestD) {
        bestD = d;
        best = pts[i];
      }
    } else if (inVisit) break;
  }
  return best?.[0] ?? null;
}

/** The current lap on the map: finished sectors in their colours, the one being driven in grey. */
function lapSpans(pts: LivePoint[], state: LiveState | null, events: LiveEvent[], track: LiveTrack | null, mode: string): LiveSpan[] {
  if (!pts.length || !state?.lap || (mode !== "circuit" && mode !== "segment")) return [];
  const lap = state.lap;
  const now = pts.at(-1)![0];
  const prevLap = events.findLast((e) => e.type === "lap" && e.lap === lap - 1);
  const gate = track ? (track.mode === "segment" ? (track.start ?? track.finish) : track.finish) : null;
  const firstSector = events.find((e) => e.type === "sector" && e.lap === lap);
  const start = prevLap?.t ?? (gate ? lastGatePass(pts, gate, firstSector?.t ?? now) : null) ?? pts[0][0];
  const sectors = events.filter((e): e is Extract<LiveEvent, { type: "sector" }> => e.type === "sector" && e.lap === lap).sort((a, b) => a.sector - b.sector);
  const spans: LiveSpan[] = [];
  let t0 = start;
  for (const s of sectors) {
    const color = liveColour(s.colour);
    spans.push({ t0, t1: s.t, color, label: `S${s.sector} · ${fmtLap(s.timeS)} · ${WORD[color]}` });
    t0 = s.t;
  }
  spans.push({ t0, t1: now, color: "grey", label: `S${(sectors.at(-1)?.sector ?? 0) + 1} · being driven` });
  return spans;
}

interface LapRow {
  lap: number;
  timeS: number | null;
  best: boolean;
  sectors: { sector: number; time_s: number; color: SectorColor; complete: number }[];
}

function lapRows(events: LiveEvent[], current: number | null | undefined): LapRow[] {
  const laps = new Map<number, LapRow>();
  const row = (lap: number) => {
    let r = laps.get(lap);
    if (!r) laps.set(lap, (r = { lap, timeS: null, best: false, sectors: [] }));
    return r;
  };
  for (const e of events) {
    if (e.type === "lap") {
      const r = row(e.lap);
      r.timeS = e.timeS;
      r.best = !!e.best;
    } else if (e.type === "sector") {
      const r = row(e.lap);
      r.sectors = [...r.sectors.filter((s) => s.sector !== e.sector), { sector: e.sector, time_s: e.timeS, color: liveColour(e.colour), complete: 1 }].sort((a, b) => a.sector - b.sector);
    }
  }
  if (current) row(current);
  return [...laps.values()].sort((a, b) => b.lap - a.lap);
}

function dragRuns(events: LiveEvent[], pts: LivePoint[]): DragRunT[] {
  const runs = new Map<number, DragRunT>();
  for (const e of events) {
    if (e.type !== "drag") continue;
    let r = runs.get(e.run);
    if (!r) runs.set(e.run, (r = { run: e.run, t0S: (e.t - e.timeS * 1000) / 1000, splits: {}, speedSplits: {}, vmaxMps: 0, distanceM: 0 }));
    if ((DRAG_SPEED_SPLITS as readonly string[]).includes(e.key)) r.speedSplits[e.key] = e.timeS;
    else r.splits[e.key] = { timeS: e.timeS, speedMps: e.speedMps ?? 0 };
    // top speed from the fixes between launch and this split
    const t0 = r.t0S * 1000;
    for (const p of pts) if (p[0] >= t0 && p[0] <= e.t && p[3] > r.vmaxMps) r.vmaxMps = p[3];
  }
  return [...runs.values()].sort((a, b) => a.run - b.run);
}

function eventText(e: LiveEvent, units: Units, segment: boolean): { text: string; color: SectorColor | null } {
  const lapWord = segment ? "Run" : "Lap";
  if (e.type === "lap") return { text: `${lapWord} ${e.lap} · ${fmtLap(e.timeS, 1)}${e.best ? " · personal best" : ""}`, color: e.best ? "purple" : null };
  if (e.type === "sector") {
    const c = liveColour(e.colour);
    return { text: `${lapWord} ${e.lap} sector ${e.sector} · ${fmtLap(e.timeS, 2)} · ${WORD[c]}`, color: c === "grey" ? null : c };
  }
  return { text: `Run ${e.run} · ${DRAG_LABEL[e.key] ?? e.key} · ${e.timeS.toFixed(3)} s${e.speedMps ? ` · ${fmtMps(e.speedMps, units)}` : ""}`, color: null };
}

/* ---------------------------------------------------------------- stream */

interface View {
  loaded: boolean;
  trackName: string;
  mode: string;
  track: LiveTrack | null;
  startedAt: number | null;
  state: LiveState | null;
  /** Local ms when the latest state arrived (null: no batch since the server started). */
  stateAt: number | null;
  events: LiveEvent[];
  ended: boolean;
  sessionId: string | null;
  closed: boolean;
}

function useLiveStream(liveId: string, share: string | null, meta: LiveViewProps["meta"], api?: string) {
  const points = useRef<LivePoint[]>([]);
  const [rev, setRev] = useState(0);
  const [v, setV] = useState<View>({ loaded: false, ...meta, track: null, state: null, stateAt: null, events: [], ended: false, sessionId: null, closed: false });

  useEffect(() => {
    const url = api ? `${api}/stream` : `/api/live/${encodeURIComponent(liveId)}/stream${share ? `?share=${encodeURIComponent(share)}` : ""}`;
    const es = new EventSource(url);
    const on = <T,>(name: string, f: (d: T) => void) => es.addEventListener(name, (e) => f(JSON.parse((e as MessageEvent).data) as T));
    on<LiveSnapshot>("snapshot", (s) => {
      points.current = s.points;
      setRev((r) => r + 1);
      setV({
        loaded: true,
        trackName: s.trackName,
        mode: s.mode,
        track: s.track,
        startedAt: s.startedAt,
        state: s.state,
        stateAt: s.ageMs != null ? Date.now() - s.ageMs : null,
        events: s.events,
        ended: s.ended,
        sessionId: s.sessionId,
        closed: false,
      });
    });
    on<{ points: LivePoint[] }>("points", (d) => {
      const p = points.current;
      p.push(...d.points);
      if (p.length > KEEP_POINTS * 1.1) points.current = p.slice(p.length - KEEP_POINTS);
      setRev((r) => r + 1);
    });
    on<{ state: LiveState }>("state", (d) => setV((x) => ({ ...x, state: d.state, stateAt: Date.now() })));
    on<LiveEvent>("event", (e) => setV((x) => ({ ...x, events: [...x.events, e] })));
    on("ended", () => setV((x) => ({ ...x, ended: true })));
    on<{ sessionId: string }>("session", (d) => setV((x) => ({ ...x, sessionId: d.sessionId })));
    // A refused stream (revoked or expired link, signed out) closes for good.
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) setV((x) => ({ ...x, closed: true }));
    };
    return () => es.close();
  }, [liveId, share, api]);

  return { points: points.current, rev, v };
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/* ---------------------------------------------------------------- pieces */

function LiveStatus({ v, now }: { v: View; now: number }) {
  if (v.ended)
    return (
      <span className="inline-flex items-center gap-2 text-sm font-medium text-paper">
        <span aria-hidden className="size-2 bg-label" />
        Finished
      </span>
    );
  if (v.stateAt == null)
    return (
      <span className="inline-flex items-center gap-2 text-sm font-medium text-paper">
        <span aria-hidden className="size-2 bg-label" />
        {v.loaded ? "No signal since the server restarted" : "Connecting…"}
      </span>
    );
  const age = now - v.stateAt;
  if (age < ACTIVE_MS)
    return (
      <span className="inline-flex items-center gap-2 text-sm font-medium text-accent-bright">
        <span aria-hidden className="tick-live size-2 bg-accent" />
        Live <span className="tnum font-normal text-paper">· {agoText(age)}</span>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium text-bone">
      <span aria-hidden className="size-2 rotate-45 border border-danger" />
      Signal lost <span className="tnum font-normal">· {agoText(age)}</span>
    </span>
  );
}

function ShareControl({ liveId, token, base }: { liveId: string; token: string | null; base?: string | null }) {
  // relative until shown: on the site's public address (PUBLIC_URL), else the one in the address bar
  const [url, setUrl] = useState(token ? `/live/${encodeURIComponent(liveId)}?share=${token}` : null);
  const origin = base ?? (typeof window !== "undefined" ? window.location.origin : null);
  const full = url && origin ? new URL(url, origin).toString() : (url ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const api = `/api/live/${encodeURIComponent(liveId)}/share`;
  const create = async () => {
    setBusy(true);
    try {
      const r = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
      setUrl(d.url);
      setOpen(true);
    } catch (e) {
      toast(`Couldn't make a share link: ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(full);
      toast("Share link copied.");
    } catch {
      toast("Couldn't copy: select the link and copy it by hand.", "error");
    }
  };
  const revoke = async () => {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 4000);
      return;
    }
    setBusy(true);
    const r = await fetch(api, { method: "DELETE" });
    setBusy(false);
    setArmed(false);
    if (!r.ok) return toast("Couldn't revoke the link.", "error");
    setUrl(null);
    setOpen(false);
    toast("Share link revoked. Anyone watching through it is cut off.");
  };
  return (
    <div className="relative">
      <button type="button" className={btnGhost} disabled={busy} aria-expanded={open} onClick={() => (url ? setOpen((o) => !o) : create())}>
        <Icon name="link" size={15} />
        {url ? "Share link" : "Share"}
      </button>
      {open && url && (
        <div className="panel absolute right-0 top-full z-[1100] mt-2 grid w-[min(26rem,calc(100vw-2rem))] gap-3 p-4 ">
          <label className="grid gap-1.5">
            <span className="text-[13px] font-medium">Anyone with this link can watch this drive</span>
            <input readOnly value={full} onFocus={(e) => e.currentTarget.select()} className={`${inputCls} font-mono text-[12px] sm:text-[12px]`} />
          </label>
          <p className="text-xs leading-relaxed text-paper">Read-only, this drive only, no other pages. It stops working 24 hours after the drive ends.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnGhost} onClick={copy}>
              <Icon name="copy" size={15} />
              Copy link
            </button>
            <button type="button" className={btnDanger} disabled={busy} onClick={revoke}>
              {armed ? "Click again to revoke" : "Revoke"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Feed({ events, units, segment }: { events: LiveEvent[]; units: Units; segment: boolean }) {
  const list = events.slice(-40).reverse();
  if (!list.length) return <p className="text-sm text-paper">Laps, sectors and runs show up here as they happen.</p>;
  return (
    <ol className="grid text-[13px]" aria-live="polite" aria-relevant="additions">
      {list.map((e, i) => {
        const { text, color } = eventText(e, units, segment);
        return (
          <li key={`${e.t}-${i}-${text}`} className="flex items-baseline gap-2 border-b border-line py-1.5 last:border-b-0">
            <span className={`size-1.5 shrink-0 translate-y-[-1px] ${color ? SECTOR_MARK[color] : "bg-label"}`} aria-hidden />
            <span className={`min-w-0 flex-1 tnum ${color ? SECTOR_TEXT[color] : "text-bone"}`}>{text}</span>
          </li>
        );
      })}
    </ol>
  );
}

function LapTable({ rows, segment, bestLapS }: { rows: LapRow[]; segment: boolean; bestLapS: number | null | undefined }) {
  if (!rows.length) return <p className="text-sm text-paper">No {segment ? "runs" : "laps"} finished yet.</p>;
  // purple: the best lap of this drive (each lap was a best when it happened; only the current one stays purple)
  const best = Math.min(...rows.map((r) => r.timeS ?? Infinity));
  return (
    <table className="dtable text-[13px]">
      <thead>
        <tr>
          <th scope="col">{segment ? "Run" : "Lap"}</th>
          <th scope="col" className="num">
            Time
          </th>
          <th scope="col" className="w-[45%]">
            Sectors
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const isBest = r.timeS != null && r.timeS === best;
          // a lap still running is drawn against the best lap, so its strip fills in as it goes
          const done = r.sectors.reduce((a, s) => a + s.time_s, 0);
          const total = r.timeS ?? Math.max(bestLapS ?? 0, done);
          return (
            <tr key={r.lap}>
              <td className="whitespace-nowrap text-paper">{r.lap}</td>
              <td className="num whitespace-nowrap">
                {r.timeS != null ? (
                  <span className={`timing text-[17px] ${isBest ? "font-bold text-bone" : "text-bone"}`}>
                    {fmtLap(r.timeS)}
                    {isBest && <span className="sr-only"> (best)</span>}
                  </span>
                ) : (
                  <span className="text-xs text-paper">running</span>
                )}
              </td>
              <td>{r.sectors.length ? <SectorStrip sectors={r.sectors} total={total || 1} /> : <span className="text-xs text-paper">—</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ---------------------------------------------------------------- page */

export function LiveView(p: LiveViewProps) {
  const { points, rev, v } = useLiveStream(p.liveId, p.share, p.meta, p.api);
  const now = useNow(200);
  const [follow, setFollow] = useState(true);
  const mode = asMode(v.mode);
  const timed = mode === "circuit" || mode === "segment";
  const segment = mode === "segment" || v.track?.mode === "segment";
  const st = v.state;
  const active = !v.ended && v.stateAt != null && now - v.stateAt < ACTIVE_MS;
  const last = points.at(-1);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spans = useMemo(() => lapSpans(points, st, v.events, v.track, mode), [rev, st, v.events, v.track, mode]);
  const rows = useMemo(() => (timed ? lapRows(v.events, v.ended ? null : st?.lap) : []), [timed, v.events, v.ended, st?.lap]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const runs = useMemo(() => (mode === "drag" ? dragRuns(v.events, points) : []), [mode, v.events, rev]);

  // after Stop the phone's last state is the lap it never started: no clock then
  const clock = st?.lapElapsedS != null && !v.ended ? st.lapElapsedS + (active && v.stateAt != null ? (now - v.stateAt) / 1000 : 0) : null;
  const delta = st?.sectorDeltaS ?? null;
  const deltaTone = delta == null ? "muted" : delta < 0 ? "ok" : delta > 0 ? "crit" : "fg";
  const started = v.startedAt != null ? new Intl.DateTimeFormat("en-US", { timeZone: p.tz, hour: "numeric", minute: "2-digit" }).format(new Date(v.startedAt)) : null;
  const lapWord = segment ? "Run" : "Lap";

  const head = (
    <PageHead
      eyebrow={p.owner ? <Back href="/live">Live</Back> : "Shared live view"}
      title={v.trackName || "Untitled drive"}
      meta={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <LiveStatus v={v} now={now} />
          <span>
            {MODE_LABEL[mode]}
            {started && ` · started ${started}`}
          </span>
        </span>
      }
      right={p.owner ? (p.shareSlot ?? <ShareControl liveId={p.liveId} token={p.shareToken} base={p.publicBase} />) : undefined}
    />
  );

  let bar: ReactNode = null;
  if (timed)
    bar = (
      <dl className="grid grid-cols-3 gap-x-4 gap-y-5 border-y border-line py-4 sm:grid-cols-[repeat(5,minmax(0,1fr))]">
        <Readout label="Sector delta" value={delta == null ? "—" : fmtDelta(delta)} tone={deltaTone} sub={delta == null ? "against your best" : delta < 0 ? "gaining" : delta > 0 ? "losing" : "even"} />
        <Readout label={`Predicted ${lapWord.toLowerCase()}`} value={fmtLap(st?.predictedS, 1)} sub={st?.deltaS != null ? `${fmtDelta(st.deltaS)} vs best` : " "} />
        <Readout label={`${lapWord} ${st?.lap ?? "—"}${st?.sector ? ` · sector ${st.sector}` : ""}`} value={clock == null ? "—" : fmtLap(clock, 1)} tone="accent" sub={active ? "running" : v.ended ? "finished" : "paused"} />
        <Readout label={`Last ${lapWord.toLowerCase()}`} value={fmtLap(st?.lastLapS)} size="sm" />
        <Readout label={`Best ${lapWord.toLowerCase()}`} value={fmtLap(st?.bestLapS)} tone="pb" size="sm" />
      </dl>
    );

  const motion = (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
      <Readout label="Speed" value={last ? fmtMps(last[3], p.units) : "—"} size="sm" />
      {mode === "trail" ? (
        <>
          <Readout label="Roll" value={fmtLean(last?.[5])} size="sm" />
          <Readout label="Pitch" value={st?.pitchDeg != null ? `${st.pitchDeg.toFixed(0)}°` : "—"} size="sm" sub={st?.pitchDeg == null ? "not sent by the phone" : undefined} />
        </>
      ) : (
        <Readout label="Lean angle" value={fmtLean(last?.[5])} size="sm" />
      )}
    </dl>
  );

  const map = (
    <div className="relative h-[52vh] min-h-[300px] lg:h-[calc(100dvh-19rem)] lg:min-h-[480px]">
      <LiveMap points={points} rev={rev} track={v.track} spans={spans} follow={follow} onUserMove={() => setFollow(false)} />
      {!follow && points.length > 0 && (
        <button type="button" onClick={() => setFollow(true)} className={`${btnGhost} absolute bottom-9 right-3 z-[500] `}>
          <Icon name="locate" size={15} />
          Follow the car
        </button>
      )}
    </div>
  );

  return (
    <>
      {head}
      {v.sessionId && p.owner && (
        <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border border-line bg-ink-2 px-4 py-3 text-sm">
          <Icon name="check" size={16} className="text-ok" />
          <span className="min-w-0 flex-1">Recording finished and uploaded.</span>
          <a href={`/sessions/${encodeURIComponent(v.sessionId)}`} className="inline-flex items-center gap-1.5 font-medium text-accent-bright hover:underline">
            Open the session <Icon name="arrow-right" size={14} />
          </a>
        </div>
      )}
      {v.closed && (
        <div className="mb-6">
          <Empty>{p.owner ? "The live stream stopped. Reload the page to reconnect." : "This share link has expired or was revoked. Ask for a new one."}</Empty>
        </div>
      )}
      {v.loaded && !points.length && !v.ended && !v.closed && (
        <div className="mb-6">
          <Empty>Waiting for the first position from the phone. It shows up here within a second of the next batch.</Empty>
        </div>
      )}

      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)] lg:gap-x-10">
        {/* phones: live video, then the map, numbers below; desktop: video and delta bar across the top of the map column */}
        <div className="order-2 min-w-0 lg:order-1">
          {!v.closed && p.video !== false && (
            <div className="mb-5">
              <LivePlayer liveId={p.liveId} share={p.share} active={active} ended={v.ended} url={p.api ? `${p.api}/media` : undefined} />
            </div>
          )}
          <div className="hidden lg:mb-5 lg:block">{bar}</div>
          {map}
          {/* drag splits need the width: under the map */}
          {mode === "drag" && (
            <Panel title="Runs" className="mt-8" right={runs.length ? `${runs.length} ${runs.length === 1 ? "run" : "runs"}` : undefined}>
              {runs.length ? <DragRuns runs={runs} units={p.units} /> : <p className="text-sm text-paper">Runs show up here as each split is reached.</p>}
            </Panel>
          )}
        </div>
        <div className="order-3 min-w-0 lg:hidden">{bar}</div>
        <aside className="order-4 grid min-w-0 content-start gap-8 lg:order-2" aria-label="Live numbers">
          {motion}
          {timed && (
            <Panel title={segment ? "Runs" : "Laps"} right={rows.length ? `${rows.filter((r) => r.timeS != null).length} done` : undefined}>
              <LapTable rows={rows} segment={segment} bestLapS={st?.bestLapS} />
            </Panel>
          )}
          <Panel title="Events">
            <Feed events={v.events} units={p.units} segment={segment} />
          </Panel>
        </aside>
      </div>
    </>
  );
}
