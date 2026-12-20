import { notFound, redirect } from "next/navigation";
import { ChannelSetup } from "@/components/ChannelSetup";
import { DragChart } from "@/components/DragChart";
import { DragRuns, fmtDrag, fmtMps } from "@/components/DragRuns";
import { ElevationChart } from "@/components/ElevationChart";
import { ModeTag } from "@/components/ModeTag";
import { ActionButton } from "@/components/forms";
import { btnDanger, btnGhost } from "@/components/styles";
import { LapCompare } from "@/components/LapCompare";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { SpeedMap } from "@/components/speedmap/SpeedMap";
import { TrackMap } from "@/components/TrackMap";
import { Back, Empty, Icon, PageHead, Panel, Readout, STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import { UploadPanel } from "@/components/UploadStatus";
import { VideoPanel } from "@/components/VideoPanel";
import { guessWidget } from "@/lib/channels";
import { listCars, listTracks } from "@/lib/data";
import { fmtBytes, fmtDate, fmtDateTime, fmtDeg, fmtDistance, fmtDuration, fmtHeight, fmtSpeed } from "@/lib/format";
import { dragSeries } from "@/lib/geo";
import { MODE_LABEL } from "@/lib/modes";
import { channelConfigs } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { sessionPageData } from "@/lib/session-view";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { pageUser } from "@/lib/session";
import { uploadsBody } from "@/lib/upload-status";
import { rawVideoState } from "@/lib/quota";
import { ShareButton } from "@/components/share/ShareButton";
import { SessionMeta } from "./SessionMeta";

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const uid = (await pageUser()).id;
  const id = decodeURIComponent((await params).id);
  if (!isSafeId(id)) notFound();
  const data = sessionPageData(uid, id);
  if (!data) notFound();
  // Sim sessions have their own page (docs/spec/sim.md).
  if (data.x.kind === "sim") redirect(`/sim/sessions/${encodeURIComponent(id)}`);
  const { x, s, laps, sectors, trace, files, jobs, zones, mode, timedMode, segment, lapWord, trail, dragRuns, bestDrag, elevation, finish, splits, timed, pb, hasRaw, series, reference, speedMap, theoretical } = data;

  const extra = JSON.parse(x.extra) as { col: string; min: number; max: number }[];
  const cfg = channelConfigs(uid);
  const pending = extra.filter((e) => !(e.col in cfg));
  const uploads = x.status === "uploading" ? uploadsBody(uid, id) : null;
  const videoUploading = x.status === "uploading" && files.some((f) => f.kind === "video" && f.deleted_at == null && f.received < f.size);
  // Retention (docs/spec/accounts.md): when the original video goes, or why it's gone.
  const raw = rawVideoState(uid, id, undefined, (e) => fmtDate(e, s.timezone));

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
        right={x.status === "ready" ? <ShareButton kind="session" target={id} title={x.title} /> : undefined}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {mode !== "circuit" && <ModeTag mode={mode} />}
            <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
            {videoUploading ? (
              <Status tone="accent">Video uploading</Status>
            ) : (
              <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
            )}
            <span className="font-mono text-xs">{x.id}</span>
          </span>
        }
      />

      {uploads && uploads.uploads.length > 0 && <UploadPanel id={id} initial={uploads} />}

      {x.status === "failed" && (
        <div role="alert" className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 border border-danger/50 bg-ink-2 px-4 py-3 text-sm">
          <span className="text-danger">
            <Icon name="alert" size={18} />
          </span>
          <span className="min-w-0 flex-1">Analysis failed: {x.status_note || "see the job log under Files"}.</span>
          <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
            Retry analysis
          </ActionButton>
        </div>
      )}

      {raw?.note && (
        <p
          role={raw.tone === "warn" ? "alert" : undefined}
          data-testid="raw-video-note"
          className={`mb-6 max-w-3xl border bg-ink-2 px-4 py-3 text-sm ${raw.tone === "warn" ? "border-danger/50 text-bone" : "border-line text-paper"}`}
        >
          {raw.note}
        </p>
      )}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <VideoPanel id={id} hasRaw={hasRaw} rawGone={raw?.removed ? raw.noRender : null} videoUploading={videoUploading} initial={{ status: x.status, video_status: x.video_status, jobs: jobs.map((j) => ({ kind: j.kind, status: j.status, progress: j.progress, error: j.error, worker: j.worker })) }} />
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
              <Readout size="sm" label="Theoretical best" value={fmtLap(theoretical)} sub={theoretical != null && x.best_lap_s != null ? `${fmtDelta(theoretical - x.best_lap_s)} · best sectors` : "Needs every sector"} />
              <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} sub={`Top speed ${fmtSpeed(x.vmax, x.unit, s.units)}`} />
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
          <p className="mb-4 max-w-2xl text-sm leading-relaxed text-paper">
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
          <ol>
            <li aria-hidden className="hidden grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem_2rem] gap-x-4 border-b border-edge py-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-label sm:grid">
              <span>{segment ? "Run" : "Lap"}</span>
              <span>Time</span>
              <span>Gap</span>
              <span>Sectors</span>
              <span className="text-right">Top speed</span>
              <span />
            </li>
            {laps.map((l) => {
              const sx = sectors.filter((q) => q.lap === l.num);
              const isBest = l.time_s != null && l.time_s === x.best_lap_s;
              const tone = isBest ? "text-bone font-bold" : l.time_s == null ? "text-paper" : "text-bone";
              return (
                <li
                  id={`lap-${l.num}`}
                  key={l.num}
                  className="grid scroll-mt-20 grid-cols-[3.5rem_auto_minmax(0,1fr)_2rem] items-center gap-x-4 gap-y-2 border-b border-line py-3 target:bg-ink-3 sm:grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem_2rem] sm:py-2.5"
                >
                  {speedMap && l.num >= 1 && l.time_s != null ? (
                    <a href={`#replay-${l.num}`} className="text-[13px] text-paper underline-offset-4 hover:text-accent-bright hover:underline" title="Replay this lap on the speed map">
                      {`${lapWord} ${l.num}`}
                    </a>
                  ) : (
                    <span className="text-[13px] text-paper">{l.num === 0 ? "Out" : `${lapWord} ${l.num}`}</span>
                  )}
                  <span className={`timing text-[19px] leading-none ${tone}`}>{l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "In"}</span>
                  <span className="timing text-right text-sm text-paper sm:text-left">
                    {l.time_s != null && x.best_lap_s != null && !isBest ? `+${fmtLap(l.time_s - x.best_lap_s)}` : isBest ? <span className="font-sans text-xs">Best</span> : ""}
                  </span>
                  <span className="text-right sm:order-last">
                    {l.num >= 1 && l.time_s != null && <ShareButton compact kind="lap" target={`${id}:${l.num}`} title={`${lapWord} ${l.num} · ${fmtLap(l.time_s)}`} />}
                  </span>
                  <div className="col-span-4 sm:col-span-1">
                    {l.num >= 1 ? (
                      <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} />
                    ) : (
                      <span className="text-xs text-paper">Pit lane to the start line</span>
                    )}
                  </div>
                  <span className="hidden text-right text-[13px] text-paper tnum sm:block">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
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
          <SpeedMap analysis={speedMap.analysis} system={s.units} initialLap={speedMap.initial} starts={Object.fromEntries(laps.map((l) => [String(l.num), l.start_t]))} />
        </Panel>
      )}

      {timedMode && (series.length > 0 || reference) && (
        <Panel title="Compare laps" right="Speed and time gained, by distance" className="mt-12">
          <LapCompare laps={series} unit={x.unit} reference={reference} word={lapWord} />
        </Panel>
      )}

      <div className="mt-12 grid gap-x-14 gap-y-12 border-t border-line pt-10 lg:grid-cols-2">
        <Panel title="Details">
          <SessionMeta id={id} title={x.title} notes={x.notes} carId={x.car_id} cars={listCars(uid)} trackId={x.track_id} tracks={listTracks(uid).map((t) => ({ id: t.id, name: t.name }))} />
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
                    <span className="mr-2 bg-ink-3 px-1.5 py-0.5 font-mono text-xs uppercase text-paper">{f.kind}</span>
                    <span>{f.name}</span>
                  </td>
                  <td className="num whitespace-nowrap text-paper">
                    {f.deleted_at != null ? "Removed" : f.received < f.size ? (f.received === 0 && f.kind === "video" ? "Removed" : `${Math.round((f.received / f.size) * 100)}% uploaded`) : fmtBytes(f.size)}
                  </td>
                  <td className="num">
                    {f.received === f.size && f.size > 0 && (
                      <a
                        className="inline-grid size-8 place-items-center text-paper hover:bg-ink-3 hover:text-bone"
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
              <summary className="min-h-6 font-medium text-paper hover:text-bone">Job log ({jobs.length})</summary>
              <ul className="mt-2 grid gap-1.5 font-mono text-xs text-paper">
                {jobs.map((j) => (
                  <li key={j.id}>
                    #{j.id} {j.kind} · {j.status} · try {j.attempts}
                    {j.worker ? ` · ${j.worker}` : ""} · {fmtDateTime(j.updated_at, s.timezone)}
                    {j.error && <pre className="mt-1 whitespace-pre-wrap text-danger">{j.error.slice(-800)}</pre>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-10 border border-line p-4">
            <h3 className="h3">Delete session</h3>
            <p className="mb-3 mt-1 text-[13px] text-paper">Removes its laps, files and overlay video from this server.</p>
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "delete" }} confirm="Click again to delete" className={btnDanger}>
              Delete session
            </ActionButton>
          </div>
        </Panel>
      </div>
    </>
  );
}
