import { notFound } from "next/navigation";
import { ActionButton } from "@/components/forms";
import { LapCompare } from "@/components/LapCompare";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { SimChannels } from "@/components/sim/SimChannels";
import { LapStar, OffsetNudge } from "@/components/sim/SimControls";
import { SimTag } from "@/components/sim/SimTag";
import { SpeedMap } from "@/components/speedmap/SpeedMap";
import { btnCls, btnDanger, btnGhost } from "@/components/styles";
import { TrackMap } from "@/components/TrackMap";
import { Back, Empty, Icon, PageHead, Panel, Readout, STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import { VideoPanel } from "@/components/VideoPanel";
import { ShareButton } from "@/components/share/ShareButton";
import { fmtBytes, fmtDateTime, fmtDistance, fmtDuration, fmtSpeed } from "@/lib/format";
import { isSafeId } from "@/lib/names";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { pageUser } from "@/lib/session";
import { simName } from "@/lib/sim-channels";
import { simSessionPageData } from "@/lib/sim-view";

const TRACE_LABEL: Record<string, string> = { thr: "throttle", brk: "brake", steer: "steering", gear: "gear", rpm: "RPM", fuel: "fuel", abs: "ABS", tc: "TC", ers: "ERS" };

/** A sim session: the real session page's parts plus the sim tabs (docs/spec/sim.md, "Website UI"). */
export default async function SimSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const uid = (await pageUser()).id;
  const id = decodeURIComponent((await params).id);
  if (!isSafeId(id)) notFound();
  const p = simSessionPageData(uid, id);
  if (!p) notFound();
  const { x, s, sim, laps, sectors, trace, files, jobs, timed, theoretical, series, reference, pb, link, speedMap, hasRaw, channels } = p;
  const validBest = x.best_lap_s;
  const clips = sim?.clips ?? [];
  const lapOfClip = (n: number) => laps.find((l) => l.num === n);
  const chapters = clips.map((c) => ({ label: `Lap ${c.lap}${lapOfClip(c.lap)?.time_s != null ? ` · ${fmtLap(lapOfClip(c.lap)!.time_s)}` : ""}`, start: c.videoStart }));
  const bestNum = laps.find((l) => l.valid === 1 && l.time_s != null && l.time_s === validBest)?.num ?? null;
  const geo = !!trace?.geo;

  return (
    <>
      <PageHead
        eyebrow={
          <span className="flex flex-wrap items-center gap-x-2">
            {x.sim_track_id ? <Back href={`/sim/tracks/${x.sim_track_id}`}>{x.track_name ?? "Sim track"}</Back> : <Back href="/sim">Sim Racing</Back>}
            <span aria-hidden>·</span>
            <span>{fmtDateTime(x.started_at ?? x.created_at, s.timezone)}</span>
          </span>
        }
        title={x.title}
        right={
          <div className="flex flex-wrap gap-2">
            {link && bestNum != null && (
              <a className={btnCls} href={`/sim/compare?sim=${encodeURIComponent(id)}:${bestNum}`}>
                Compare with real
              </a>
            )}
            {x.status === "ready" && <ShareButton kind="session" target={id} title={x.title} />}
          </div>
        }
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SimTag label={simName(x.sim)} />
            <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
            <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
            {x.car_name && <span>{x.car_name}</span>}
          </span>
        }
      />

      {x.status === "failed" && (
        <div role="alert" className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 border border-danger/50 bg-ink-2 px-4 py-3 text-sm">
          <span className="text-danger">
            <Icon name="alert" size={18} />
          </span>
          <span className="min-w-0 flex-1">Analysis failed: {jobs.find((j) => j.error)?.error.split("\n")[0] || "see the job log under Files"}.</span>
          <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "reanalyze" }}>
            Retry analysis
          </ActionButton>
        </div>
      )}

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-3">
          <VideoPanel
            id={id}
            hasRaw={hasRaw}
            chapters={chapters}
            noneMessage="No lap video for this session. The companion uploads the best lap, a new personal best and starred laps; push any other lap from its lap list."
            initial={{ status: x.status, video_status: x.video_status, jobs: jobs.map((j) => ({ kind: j.kind, status: j.status, progress: j.progress, error: j.error, worker: j.worker })) }}
          />
          {clips.length > 0 && <OffsetNudge id={id} offset={p.offset} fps={sim?.video?.fps || 60} />}
        </div>
        <div className="grid content-start gap-8">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
            <Readout
              size="lg"
              label="Best lap"
              tone="pb"
              value={fmtLap(validBest)}
              sub={pb && validBest != null ? (pb.session_id === id ? "Personal best on this car" : `${fmtDelta(validBest - pb.time_s)} to your best`) : "Valid laps only"}
            />
            <Readout size="lg" label="Timed laps" value={timed.length} sub={`${timed.filter((l) => l.valid === 1).length} valid · ${fmtDuration(x.duration_s)} on track`} />
            <Readout size="sm" label="Theoretical best" value={fmtLap(theoretical)} sub={theoretical != null && validBest != null ? `${fmtDelta(theoretical - validBest)} · best sectors` : "Needs every sector"} />
            <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} sub={`Top speed ${fmtSpeed(x.vmax, x.unit, s.units)}`} />
          </dl>
          <Panel title="Driven line" right={geo ? "On the real road (geo-referenced)" : p.sectorCount ? `${p.sectorCount} sectors` : undefined}>
            {trace ? (
              <div className="panel p-3">
                <TrackMap trace={trace} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>The line appears once the telemetry is analysed.</Empty>
            )}
          </Panel>
          {x.sim_track_id && !link && (
            <p className="text-[13px] text-paper">
              Is this a real road you drive? <a href={`/sim/tracks/${x.sim_track_id}#link`}>Link the sim track to your real track</a> to compare.
            </p>
          )}
        </div>
      </div>

      <Panel title="Laps" right={<SectorLegend />} className="mt-12">
        {laps.length ? (
          <ol>
            <li aria-hidden className="hidden grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem_2rem] gap-x-4 border-b border-edge py-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-label sm:grid">
              <span>Lap</span>
              <span>Time</span>
              <span>Gap</span>
              <span>Sectors</span>
              <span className="text-right">Top speed</span>
              <span />
            </li>
            {laps.map((l) => {
              const sx = sectors.filter((q) => q.lap === l.num);
              const isBest = l.num === bestNum;
              const tone = isBest ? "text-bone font-bold" : l.time_s == null || l.valid === 0 ? "text-paper" : "text-bone";
              return (
                <li
                  id={`lap-${l.num}`}
                  key={l.num}
                  className="grid scroll-mt-20 grid-cols-[3.5rem_auto_minmax(0,1fr)_2rem] items-center gap-x-4 gap-y-2 border-b border-line py-3 target:bg-ink-3 sm:grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem_2rem] sm:py-2.5"
                >
                  <span className="text-[13px] text-paper">{l.num === 0 ? "Out" : `Lap ${l.num}`}</span>
                  <span className={`timing text-[19px] leading-none ${tone}`}>
                    {l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "In"}
                    {l.time_s != null && l.valid === 0 && (
                      <span className="ml-2 border border-danger/60 px-1 py-px align-middle font-sans text-[10px] font-medium uppercase text-danger" title="The sim flagged this lap (wheels off track)">
                        Invalid
                      </span>
                    )}
                  </span>
                  <span className="timing text-right text-sm text-paper sm:text-left">
                    {l.time_s != null && validBest != null && !isBest ? `${l.time_s >= validBest ? "+" : "−"}${fmtLap(Math.abs(l.time_s - validBest))}` : isBest ? <span className="font-sans text-xs">Best</span> : ""}
                  </span>
                  <span className="text-right sm:order-last">{l.num >= 1 && l.time_s != null && <LapStar id={id} lap={l.num} starred={l.starred === 1} />}</span>
                  <div className="col-span-4 sm:col-span-1">
                    {l.num >= 1 ? <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} /> : <span className="text-xs text-paper">Pit lane to the start line</span>}
                  </div>
                  <span className="hidden text-right text-[13px] text-paper tnum sm:block">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          <Empty>{x.status === "ready" ? "No laps: this session never crossed the start/finish line." : "Laps appear once the telemetry is analysed."}</Empty>
        )}
      </Panel>

      {channels.length > 0 && (
        <Panel title="Telemetry" right={`By distance · ${Object.keys(trace?.ch ?? {}).filter((k) => k in TRACE_LABEL).map((k) => TRACE_LABEL[k]).join(", ")}`} className="mt-12" id="telemetry">
          <SimChannels
            laps={channels}
            units={s.units}
            best={bestNum}
            extra={
              <dl className="grid max-w-2xl grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:grid-cols-3">
                <div>
                  <dt className="label">Car</dt>
                  <dd className="mt-1">{sim?.car.name ?? "—"}</dd>
                  <dd className="font-mono text-xs text-paper">{sim?.car.key}</dd>
                </div>
                <div>
                  <dt className="label">Track</dt>
                  <dd className="mt-1">{sim?.track.name ?? "—"}</dd>
                  <dd className="font-mono text-xs text-paper">
                    {sim?.track.key}
                    {sim?.track.layout ? ` / ${sim.track.layout}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="label">Sim</dt>
                  <dd className="mt-1">{simName(x.sim)}</dd>
                  <dd className="text-xs text-paper">{sim?.simVersion || "—"}</dd>
                </div>
                <div>
                  <dt className="label">Lapboard app / companion</dt>
                  <dd className="mt-1 font-mono text-xs">
                    {sim?.appVersion || "—"} / {sim?.companionVersion || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="label">Video</dt>
                  <dd className="mt-1 text-xs">{sim?.video?.w ? `${sim.video.w}×${sim.video.h} · ${sim.video.fps} fps · ${sim.video.backend}` : "None"}</dd>
                </div>
                <div>
                  <dt className="label">Channels</dt>
                  <dd className="mt-1 text-xs text-paper">{sim?.channels.length ?? 0} recorded at 20 Hz</dd>
                </div>
              </dl>
            }
          />
        </Panel>
      )}

      {speedMap && (
        <Panel title="Speed map and corners" right="On the real road: satellite imagery" className="mt-12" id="speed-map">
          <SpeedMap analysis={speedMap.analysis} system={s.units} initialLap={speedMap.initial} starts={Object.fromEntries(laps.map((l) => [String(l.num), l.start_t]))} />
        </Panel>
      )}

      {(series.length > 0 || reference) && (
        <Panel title="Compare laps" right="Speed and time gained, by distance" className="mt-12">
          <LapCompare laps={series} unit={x.unit} reference={reference} />
        </Panel>
      )}

      <div className="mt-12 grid gap-x-14 gap-y-12 border-t border-line pt-10 lg:grid-cols-2">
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
                  <td className="num whitespace-nowrap text-paper">{f.deleted_at != null ? "Removed" : f.received < f.size ? `${Math.round((f.received / f.size) * 100)}% uploaded` : fmtBytes(f.size)}</td>
                  <td className="num">
                    {f.received === f.size && f.size > 0 && f.deleted_at == null && (
                      <a className="inline-grid size-8 place-items-center text-paper hover:bg-ink-3 hover:text-bone" href={`/api/sessions/${encodeURIComponent(id)}/file/${f.kind}?download`} aria-label={`Download ${f.name}`}>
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
        </Panel>
        <Panel title="Delete">
          <div className="border border-line p-4">
            <h3 className="h3">Delete session</h3>
            <p className="mb-3 mt-1 text-[13px] text-paper">Removes its laps, telemetry and lap video from this server. The companion keeps its local copy for its retention period.</p>
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "delete" }} confirm="Click again to delete" className={btnDanger}>
              Delete session
            </ActionButton>
          </div>
        </Panel>
      </div>
    </>
  );
}
