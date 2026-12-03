import { notFound } from "next/navigation";
import { ChannelSetup } from "@/components/ChannelSetup";
import { ActionButton } from "@/components/forms";
import { btnDanger, btnGhost } from "@/components/styles";
import { LapCompare } from "@/components/LapCompare";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { TrackMap } from "@/components/TrackMap";
import { Empty, PageHead, Panel, Readout, STATUS_LABEL } from "@/components/ui";
import { VideoPanel } from "@/components/VideoPanel";
import { guessWidget } from "@/lib/channels";
import { getSettings, one } from "@/lib/db";
import { getSessionRow, leaderboard, listCars, listTracks, sessionFiles, sessionLaps, sessionSectors, sessionTrace } from "@/lib/data";
import { fmtBytes, fmtDateTime, fmtDistance, fmtDuration, fmtSpeed } from "@/lib/format";
import { lapSeries } from "@/lib/geo";
import { channelConfigs } from "@/lib/ingest";
import { sessionJobs } from "@/lib/jobs";
import { isSafeId } from "@/lib/names";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { parseStoredDefinition } from "@/lib/trackdef";
import { SessionMeta } from "./SessionMeta";

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent((await params).id);
  if (!isSafeId(id)) notFound();
  const x = getSessionRow(id);
  if (!x) notFound();
  const s = getSettings();
  const laps = sessionLaps(id);
  const sectors = sessionSectors(id, x.layout_id);
  const trace = sessionTrace(id);
  const files = sessionFiles(id);
  const jobs = sessionJobs(id);
  const layout = x.layout_id
    ? one<{ finish: string | null; splits: string; label: string; definition: string | null }>("SELECT finish, splits, label, definition FROM layouts WHERE id = ?", x.layout_id)
    : undefined;
  const ldef = parseStoredDefinition(layout?.definition);
  const zones = ldef ? [...(ldef.start ? [ldef.start] : []), ...ldef.splits, ldef.finish] : [];
  const segment = ldef?.mode === "segment";
  const lapWord = segment ? "RUN" : "LAP";
  const finish = layout?.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = layout ? (JSON.parse(layout.splits) as [number, number][]) : [];
  const timed = laps.filter((l) => l.num >= 1 && l.time_s != null);
  const pb = x.layout_id ? leaderboard(x.layout_id, 1)[0] : undefined;
  const hasRaw = files.some((f) => f.kind === "video" && f.received === f.size && f.size > 0);
  const series = trace ? lapSeries(trace, laps) : [];

  // Personal-best lap from another session, as the default comparison reference.
  let reference: (ReturnType<typeof lapSeries>[number] & { label: string }) | undefined;
  if (pb && pb.session_id !== id) {
    const t = sessionTrace(pb.session_id);
    const l = sessionLaps(pb.session_id).filter((q) => q.num === pb.num);
    const ser = t ? lapSeries(t, l)[0] : undefined;
    if (ser) reference = { ...ser, label: `PB ${fmtDateTime(pb.started_at, s.timezone)}` };
  }

  const extra = JSON.parse(x.extra) as { col: string; min: number; max: number }[];
  const cfg = channelConfigs();
  const pending = extra.filter((e) => !(e.col in cfg));

  return (
    <>
      <PageHead
        eyebrow={
          <span>
            {x.track_id ? <a href={`/tracks/${x.track_id}`}>{x.track}</a> : "UNASSIGNED"} · {fmtDateTime(x.started_at ?? x.created_at, s.timezone)}
          </span>
        }
        title={x.title}
        right={<span className="text-[10px] tracking-widest text-muted">{STATUS_LABEL[x.status] ?? x.status} · {x.id}</span>}
      />

      {x.status === "failed" && (
        <div className="mb-6 border border-crit/60 px-4 py-3 text-xs text-crit">
          Analysis failed: {x.status_note || "see the job log below"}.{" "}
          <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
            RETRY
          </ActionButton>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel title="Overlay video">
          <VideoPanel id={id} hasRaw={hasRaw} initial={{ status: x.status, video_status: x.video_status, jobs: jobs.map((j) => ({ kind: j.kind, status: j.status, progress: j.progress, error: j.error, worker: j.worker })) }} />
        </Panel>
        <div className="grid content-start gap-6">
          <div className="grid grid-cols-2 gap-5 panel p-4">
            <Readout
              label="Best lap"
              tone={pb && x.best_lap_s != null && pb.session_id === id ? "pb" : "fg"}
              value={fmtLap(x.best_lap_s)}
              sub={pb && x.best_lap_s != null ? (pb.session_id === id ? "personal best" : `${fmtDelta(x.best_lap_s - pb.time_s)} vs PB`) : undefined}
            />
            <Readout label={segment ? "Runs" : "Laps"} value={timed.length} sub={`${fmtDuration(x.duration_s)} total`} />
            <Readout label="Distance" value={<span className="text-xl sm:text-2xl">{fmtDistance(x.distance_m, s.units)}</span>} />
            <Readout label="Top speed" value={<span className="text-xl sm:text-2xl">{fmtSpeed(x.vmax, x.unit, s.units)}</span>} />
          </div>
          <Panel title="Map" right={splits.length ? `${splits.length + 1} sectors` : undefined}>
            {trace ? <TrackMap trace={trace} finish={finish} splits={splits} zones={zones} className="aspect-[13/9] w-full" /> : <Empty>No trace yet.</Empty>}
          </Panel>
        </div>
      </div>

      {pending.length > 0 && (
        <Panel title="New data fields" right="asked once per field" className="mt-6">
          <p className="mb-4 text-xs leading-relaxed text-muted">
            This log has fields a phone-only TrackAddict log doesn&apos;t, probably from an OBD-II adapter or external sensor. Pick how each should
            appear in the overlay. The choice is saved for every future session.
          </p>
          <ChannelSetup channels={pending.map((e) => ({ ...e, config: guessWidget(e.col) }))} />
        </Panel>
      )}

      <Panel title={segment ? "Runs" : "Laps"} right={<SectorLegend />} className="mt-6">
        {laps.length ? (
          <div className="grid gap-2">
            {laps.map((l) => {
              const sx = sectors.filter((q) => q.lap === l.num);
              const isBest = l.time_s != null && l.time_s === x.best_lap_s;
              return (
                <div id={`lap-${l.num}`} key={l.num} className="grid grid-cols-[3rem_6.5rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[3rem_7rem_6rem_minmax(0,1fr)_5rem]">
                  <span className="label">{l.num === 0 ? "OUT" : `${lapWord} ${l.num}`}</span>
                  <span className={`timing text-xl ${isBest ? (pb?.session_id === id ? "text-pb" : "text-accent") : ""}`}>{l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "IN"}</span>
                  <span className="hidden text-xs text-muted sm:block">{l.time_s != null && x.best_lap_s != null && !isBest ? fmtDelta(l.time_s - x.best_lap_s) : ""}</span>
                  {l.num >= 1 ? <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} /> : <span className="text-[11px] text-dim">to the start line</span>}
                  <span className="hidden text-right text-xs text-muted sm:block">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty>{x.status === "ready" ? "No laps: this recording never crossed the start/finish line." : "Laps appear once the telemetry is analysed."}</Empty>
        )}
      </Panel>

      {(series.length > 0 || reference) && (
        <Panel title="Compare laps" right="drag across the chart to read values" className="mt-6">
          <LapCompare laps={series} unit={x.unit} reference={reference} />
        </Panel>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Details">
          <SessionMeta id={id} title={x.title} notes={x.notes} carId={x.car_id} cars={listCars()} trackId={x.track_id} tracks={listTracks().map((t) => ({ id: t.id, name: t.name }))} />
        </Panel>
        <Panel title="Files">
          <ul className="grid gap-2 text-xs">
            {files.map((f) => (
              <li key={f.kind} className="flex items-center justify-between gap-3 border-b border-line pb-2">
                <span className="min-w-0 truncate">
                  <span className="label mr-2">{f.kind}</span>
                  {f.name}
                </span>
                <span className="flex shrink-0 items-center gap-3 text-muted">
                  {f.received < f.size ? (f.received === 0 && f.kind === "video" ? "removed" : `${Math.round((f.received / f.size) * 100)}% uploaded`) : fmtBytes(f.size)}
                  {f.received === f.size && f.size > 0 && (
                    <a className="text-accent" href={`/api/sessions/${encodeURIComponent(id)}/file/${f.kind}?download`}>
                      ↓
                    </a>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
              RE-ANALYZE
            </ActionButton>
            {hasRaw && x.video_status === "ready" && (
              <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "drop-raw" }} confirm="REALLY DELETE ORIGINAL?" className={btnGhost}>
                DELETE ORIGINAL VIDEO
              </ActionButton>
            )}
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "delete" }} confirm="CLICK AGAIN TO DELETE" className={btnDanger}>
              DELETE SESSION
            </ActionButton>
          </div>
          {jobs.length > 0 && (
            <details className="mt-4 text-[11px] text-muted">
              <summary className="cursor-pointer tracking-widest">JOB LOG</summary>
              <ul className="mt-2 grid gap-1">
                {jobs.map((j) => (
                  <li key={j.id}>
                    #{j.id} {j.kind} · {j.status} · try {j.attempts}
                    {j.worker ? ` · ${j.worker}` : ""} · {fmtDateTime(j.updated_at, s.timezone)}
                    {j.error && <pre className="mt-1 whitespace-pre-wrap text-crit">{j.error.slice(-800)}</pre>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      </div>
    </>
  );
}
