import { notFound } from "next/navigation";
import { ChannelSetup } from "@/components/ChannelSetup";
import { DragChart } from "@/components/DragChart";
import { bestRun, DragRuns, fmtDrag, fmtMps } from "@/components/DragRuns";
import { ElevationChart } from "@/components/ElevationChart";
import { ModeTag } from "@/components/ModeTag";
import { ActionButton } from "@/components/forms";
import { btnDanger, btnGhost } from "@/components/styles";
import { LapCompare } from "@/components/LapCompare";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { SpeedMap } from "@/components/speedmap/SpeedMap";
import { TrackMap } from "@/components/TrackMap";
import { Back, Empty, Icon, PageHead, Panel, Readout, STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import { VideoPanel } from "@/components/VideoPanel";
import { guessWidget } from "@/lib/channels";
import { getSettings, one } from "@/lib/db";
import { getSessionRow, leaderboard, listCars, listTracks, sessionFiles, sessionLaps, sessionSectors, sessionTrace, trackLeaderboard } from "@/lib/data";
import { fmtBytes, fmtDateTime, fmtDeg, fmtDistance, fmtDuration, fmtHeight, fmtSpeed } from "@/lib/format";
import { dragSeries, elevationSeries, lapSeries } from "@/lib/geo";
import { asMode, isTimed, MODE_LABEL, sessionModeData } from "@/lib/modes";
import { channelConfigs } from "@/lib/ingest";
import { sessionJobs } from "@/lib/jobs";
import { sessionLapAnalysis } from "@/lib/lapanalysis";
import { isSafeId } from "@/lib/names";
import { getRoute } from "@/lib/route-store";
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
  const mode = asMode(x.mode);
  const timedMode = isTimed(mode);
  const segment = mode === "segment" || (mode === "circuit" && ldef?.mode === "segment");
  const lapWord = segment ? "Run" : "Lap";
  const { drag, trail } = sessionModeData(x.meta);
  const dragRuns = mode === "drag" ? (drag ?? []) : [];
  const bestDrag = bestRun(dragRuns);
  const elevation = mode === "trail" && trace ? elevationSeries(trace) : null;
  const finish = layout?.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = layout ? (JSON.parse(layout.splits) as [number, number][]) : [];
  const timed = laps.filter((l) => l.num >= 1 && l.time_s != null);
  const pb = x.layout_id ? leaderboard(x.layout_id, 1)[0] : undefined;
  const hasRaw = files.some((f) => f.kind === "video" && f.received === f.size && f.size > 0);
  const series = trace && timedMode ? lapSeries(trace, laps) : [];

  // Personal-best lap from another session, as the default comparison reference.
  let reference: (ReturnType<typeof lapSeries>[number] & { label: string }) | undefined;
  if (timedMode && pb && pb.session_id !== id) {
    const t = sessionTrace(pb.session_id);
    const l = sessionLaps(pb.session_id).filter((q) => q.num === pb.num);
    const ser = t ? lapSeries(t, l)[0] : undefined;
    if (ser) reference = { ...ser, label: `PB ${fmtDateTime(pb.started_at, s.timezone)}` };
  }

  // Corners are found on the fastest lap on this track (any timing setup, it is the same road), so
  // their numbers match from session to session.
  const trackBest = x.track_id ? trackLeaderboard(x.track_id, 1)[0] : pb;
  // With a planned route, its corners are used instead, numbered like the phone's.
  const route = timedMode && x.track_id ? getRoute(x.track_id) : null;
  const speedMap = timedMode ? sessionLapAnalysis({ id, trace, laps, unit: x.unit, pb: trackBest, word: lapWord, timezone: s.timezone, route }) : null;

  const extra = JSON.parse(x.extra) as { col: string; min: number; max: number }[];
  const cfg = channelConfigs();
  const pending = extra.filter((e) => !(e.col in cfg));

  return (
    <>
      <PageHead
        eyebrow={
          <span className="flex flex-wrap items-center gap-x-2">
            {x.track_id ? <Back href={`/tracks/${x.track_id}`}>{x.track}</Back> : <span>Unassigned</span>}
            <span aria-hidden>·</span>
            <span>{fmtDateTime(x.started_at ?? x.created_at, s.timezone)}</span>
          </span>
        }
        title={x.title}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {mode !== "circuit" && <ModeTag mode={mode} />}
            <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
            <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
            <span className="font-mono text-xs">{x.id}</span>
          </span>
        }
      />

      {x.status === "failed" && (
        <div role="alert" className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-crit/50 bg-panel px-4 py-3 text-sm">
          <span className="text-crit">
            <Icon name="alert" size={18} />
          </span>
          <span className="min-w-0 flex-1">Analysis failed: {x.status_note || "see the job log under Files"}.</span>
          <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
            Retry analysis
          </ActionButton>
        </div>
      )}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <VideoPanel id={id} hasRaw={hasRaw} initial={{ status: x.status, video_status: x.video_status, jobs: jobs.map((j) => ({ kind: j.kind, status: j.status, progress: j.progress, error: j.error, worker: j.worker })) }} />
        <div className="grid content-start gap-8">
          {timedMode ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout
                size="lg"
                label={segment ? "Best run" : "Best lap"}
                tone={pb && x.best_lap_s != null && pb.session_id === id ? "pb" : "fg"}
                value={fmtLap(x.best_lap_s)}
                sub={pb && x.best_lap_s != null ? (pb.session_id === id ? "Personal best" : `${fmtDelta(x.best_lap_s - pb.time_s)} to your best`) : undefined}
              />
              <Readout size="lg" label={segment ? "Runs" : "Timed laps"} value={timed.length} sub={`${fmtDuration(x.duration_s)} on track`} />
              <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} />
              <Readout size="sm" label="Top speed" value={fmtSpeed(x.vmax, x.unit, s.units)} />
            </dl>
          ) : mode === "drag" ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout
                size="lg"
                label={bestDrag?.splits.quarter ? "Best 1/4 mile" : bestDrag?.splits.eighth ? "Best 1/8 mile" : "Best 60 ft"}
                value={fmtDrag((bestDrag?.splits.quarter ?? bestDrag?.splits.eighth ?? bestDrag?.splits["60ft"])?.timeS)}
                sub={bestDrag ? `Run ${bestDrag.run}${(bestDrag.splits.quarter ?? bestDrag.splits.eighth) ? ` · ${fmtMps((bestDrag.splits.quarter ?? bestDrag.splits.eighth)!.speedMps, s.units)} trap` : ""}` : "No runs past 60 ft"}
              />
              <Readout size="lg" label="Runs" value={dragRuns.length} sub={`${fmtDuration(x.duration_s)} recorded`} />
              <Readout size="sm" label="Best 60 ft" value={fmtDrag(dragRuns.length ? Math.min(...dragRuns.map((r) => r.splits["60ft"]?.timeS ?? Infinity)) : null)} />
              <Readout size="sm" label="Top speed" value={fmtSpeed(x.vmax, x.unit, s.units)} />
            </dl>
          ) : mode === "trail" ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout size="md" label="Max pitch up" value={fmtDeg(trail?.maxPitchDeg)} sub="Nose up" />
              <Readout size="md" label="Max pitch down" value={fmtDeg(trail?.minPitchDeg != null ? -trail.minPitchDeg : null)} sub="Nose down" />
              <Readout size="md" label="Max roll left" value={fmtDeg(trail?.minRollDeg != null ? -trail.minRollDeg : null)} sub="Left side down" />
              <Readout size="md" label="Max roll right" value={fmtDeg(trail?.maxRollDeg)} sub="Right side down" />
              <Readout size="sm" label="Climb" value={fmtHeight(trail?.climbM, s.units)} />
              <Readout size="sm" label="Descent" value={fmtHeight(trail?.descentM, s.units)} />
              <Readout size="sm" label="Top speed" value={fmtSpeed(x.vmax, x.unit, s.units)} />
              <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} sub={`${fmtDuration(x.duration_s)} recorded`} />
            </dl>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout size="md" label="Distance" value={fmtDistance(x.distance_m, s.units)} />
              <Readout size="md" label="Duration" value={fmtDuration(x.duration_s)} />
              <Readout size="sm" label="Top speed" value={fmtSpeed(x.vmax, x.unit, s.units)} />
              <Readout size="sm" label="Mode" value={<span className="font-sans font-medium">{MODE_LABEL[mode]}</span>} sub="Recorded without timing" />
            </dl>
          )}
          <Panel title="Driven line" right={splits.length ? `${splits.length + 1} sectors` : undefined}>
            {trace ? (
              <div className="panel p-3">
                <TrackMap trace={trace} finish={finish} splits={splits} zones={zones} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>No GPS trace yet. It appears once the telemetry is analysed.</Empty>
            )}
          </Panel>
        </div>
      </div>

      {pending.length > 0 && (
        <Panel title="New data fields" right="Asked once per field" className="mt-12">
          <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">
            This log has fields a phone-only TrackAddict log doesn&apos;t, probably from an OBD-II adapter or external sensor. Pick how each should appear in the
            overlay. The choice is saved for every future session.
          </p>
          <ChannelSetup channels={pending.map((e) => ({ ...e, config: guessWidget(e.col) }))} />
        </Panel>
      )}

      {mode === "drag" && (
        <>
          <Panel title="Runs" right={dragRuns.length > 1 ? "Purple: best in each column · trap speed after @" : "Trap speed after @"} className="mt-12">
            {dragRuns.length ? (
              <DragRuns runs={dragRuns} units={s.units} />
            ) : (
              <Empty>
                {x.status === "ready"
                  ? "No runs: a run starts after a second or more stopped and counts once it reaches 60 ft."
                  : "Runs appear once the telemetry is analysed."}
              </Empty>
            )}
          </Panel>
          {trace && dragRuns.length > 0 && (
            <Panel title="Speed by distance" right="From launch · dashed: other runs" className="mt-12">
              <DragChart runs={dragSeries(trace, dragRuns)} best={bestDrag?.run} unit={x.unit} units={s.units} />
            </Panel>
          )}
        </>
      )}

      {mode === "trail" && (
        <Panel title="Elevation" right={trail ? `${fmtHeight(trail.climbM, s.units)} up · ${fmtHeight(trail.descentM, s.units)} down` : undefined} className="mt-12">
          {elevation ? (
            <ElevationChart d={elevation.d} altFt={elevation.alt} units={s.units} />
          ) : (
            <Empty>{x.status === "ready" ? "No altitude in this recording." : "The elevation profile appears once the telemetry is analysed."}</Empty>
          )}
        </Panel>
      )}

      {timedMode && (
      <Panel title={segment ? "Runs" : "Laps"} right={<SectorLegend />} className="mt-12">
        {laps.length ? (
          <ol className="border-t border-line-strong">
            <li aria-hidden className="hidden grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem] gap-x-4 border-b border-line py-2 text-xs font-medium text-muted sm:grid">
              <span>{segment ? "Run" : "Lap"}</span>
              <span>Time</span>
              <span>Gap</span>
              <span>Sectors</span>
              <span className="text-right">Top speed</span>
            </li>
            {laps.map((l) => {
              const sx = sectors.filter((q) => q.lap === l.num);
              const isBest = l.time_s != null && l.time_s === x.best_lap_s;
              const tone = isBest ? (pb?.session_id === id ? "text-pb" : "text-fg font-bold") : l.time_s == null ? "text-muted" : "text-fg";
              return (
                <li
                  id={`lap-${l.num}`}
                  key={l.num}
                  className="grid scroll-mt-20 grid-cols-[3.5rem_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-line py-3 target:bg-accent-soft sm:grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem] sm:py-2.5"
                >
                  <span className="text-[13px] text-muted">{l.num === 0 ? "Out" : `${lapWord} ${l.num}`}</span>
                  <span className={`timing text-[19px] leading-none ${tone}`}>{l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "In"}</span>
                  <span className="timing text-right text-sm text-muted sm:text-left">
                    {l.time_s != null && x.best_lap_s != null && !isBest ? `+${fmtLap(l.time_s - x.best_lap_s)}` : isBest ? <span className="font-sans text-xs">Best</span> : ""}
                  </span>
                  <div className="col-span-3 sm:col-span-1">
                    {l.num >= 1 ? (
                      <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} />
                    ) : (
                      <span className="text-xs text-muted">Pit lane to the start line</span>
                    )}
                  </div>
                  <span className="hidden text-right text-[13px] text-muted tnum sm:block">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          <Empty>{x.status === "ready" ? "No laps: this recording never crossed the start/finish line." : "Laps appear once the telemetry is analysed."}</Empty>
        )}
      </Panel>
      )}

      {speedMap && (
        <Panel title="Speed map and corners" right="Satellite imagery, the line coloured by what you pick" className="mt-12" id="speed-map">
          <SpeedMap analysis={speedMap.analysis} system={s.units} initialLap={speedMap.initial} />
        </Panel>
      )}

      {timedMode && (series.length > 0 || reference) && (
        <Panel title="Compare laps" right="Speed and time gained, by distance" className="mt-12">
          <LapCompare laps={series} unit={x.unit} reference={reference} word={lapWord} />
        </Panel>
      )}

      <div className="mt-12 grid gap-x-14 gap-y-12 border-t border-line pt-10 lg:grid-cols-2">
        <Panel title="Details">
          <SessionMeta id={id} title={x.title} notes={x.notes} carId={x.car_id} cars={listCars()} trackId={x.track_id} tracks={listTracks().map((t) => ({ id: t.id, name: t.name }))} />
        </Panel>
        <Panel title="Files">
          <table className="dtable text-[13px]">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col" className="num">Size</th>
                <th scope="col" className="w-10">
                  <span className="sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.kind}>
                  <td className="[overflow-wrap:anywhere]">
                    <span className="mr-2 rounded-sm bg-panel-2 px-1.5 py-0.5 font-mono text-xs uppercase text-muted">{f.kind}</span>
                    <span>{f.name}</span>
                  </td>
                  <td className="num whitespace-nowrap text-muted">
                    {f.received < f.size ? (f.received === 0 && f.kind === "video" ? "Removed" : `${Math.round((f.received / f.size) * 100)}% uploaded`) : fmtBytes(f.size)}
                  </td>
                  <td className="num">
                    {f.received === f.size && f.size > 0 && (
                      <a
                        className="inline-grid size-8 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
                        href={`/api/sessions/${encodeURIComponent(id)}/file/${f.kind}?download`}
                        aria-label={`Download ${f.name}`}
                        title="Download"
                      >
                        <Icon name="download" size={16} />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-5 flex flex-wrap gap-2">
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
              Re-analyse
            </ActionButton>
            {hasRaw && x.video_status === "ready" && (
              <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "drop-raw" }} confirm="Click again to delete it" className={btnGhost}>
                Delete original video
              </ActionButton>
            )}
          </div>
          {jobs.length > 0 && (
            <details className="mt-6 text-[13px]">
              <summary className="min-h-6 font-medium text-muted hover:text-fg">Job log ({jobs.length})</summary>
              <ul className="mt-2 grid gap-1.5 font-mono text-xs text-muted">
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
          <div className="mt-10 rounded-md border border-line p-4">
            <h3 className="text-sm font-semibold">Delete session</h3>
            <p className="mb-3 mt-1 text-[13px] text-muted">Removes its laps, files and overlay video from this server.</p>
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "delete" }} confirm="Click again to delete" className={btnDanger}>
              Delete session
            </ActionButton>
          </div>
        </Panel>
      </div>
    </>
  );
}
