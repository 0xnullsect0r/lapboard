import { notFound } from "next/navigation";
import { ViewAsBanner, viewAs } from "@/components/admin/ViewAs";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { TrackMap } from "@/components/TrackMap";
import { Empty, PageHead, Panel, Readout, STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import { fmtBytes, fmtDate, fmtDateTime, fmtDistance, fmtDuration, fmtSpeed } from "@/lib/format";
import { isSafeId } from "@/lib/names";
import { rawVideoState } from "@/lib/quota";
import { fmtLap } from "@/lib/sectors";
import { sessionPageData } from "@/lib/session-view";

/**
 * Admin "view as": one of the user's sessions, read-only and audited. The same data as the
 * owner's session page (sessionPageData under the owner's uid) without any control that writes.
 */
export default async function ViewAsSession({ params }: { params: Promise<{ id: string; sid: string }> }) {
  const p = await params;
  const sid = decodeURIComponent(p.sid);
  if (!isSafeId(sid)) notFound();
  const { target, base } = await viewAs(p.id, `session ${sid}`);
  const data = sessionPageData(target.id, sid);
  if (!data) notFound();
  const { x, s, laps, sectors, trace, files, jobs, zones, finish, splits, timed, timedMode, segment, lapWord, theoretical } = data;
  const raw = rawVideoState(target.id, sid, undefined, (e) => fmtDate(e, s.timezone));
  const video = `/api/admin/users/${target.id}/sessions/${encodeURIComponent(sid)}/file/render`;
  return (
    <>
      <ViewAsBanner target={target} base={base} />
      <PageHead
        eyebrow={
          <span>
            {x.track_id ? <a href={`${base}/tracks/${x.track_id}`}>{x.track}</a> : "Unassigned"} · {fmtDateTime(x.started_at ?? x.created_at, s.timezone)}
          </span>
        }
        title={x.title}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
            <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
            <span className="font-mono text-xs">{x.id}</span>
          </span>
        }
      />
      {raw?.note && <p className="mb-6 max-w-3xl rounded-md border border-line bg-panel px-4 py-3 text-sm text-muted">{raw.note}</p>}
      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {x.video_status === "ready" ? (
          <video src={video} controls preload="metadata" playsInline className="aspect-video w-full rounded-lg bg-black" />
        ) : (
          <Empty>No overlay video ({VIDEO_LABEL[x.video_status] ?? x.video_status}).</Empty>
        )}
        <div className="grid content-start gap-8">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
            {timedMode && <Readout size="lg" label={segment ? "Best run" : "Best lap"} value={fmtLap(x.best_lap_s)} />}
            {timedMode && <Readout size="lg" label={segment ? "Runs" : "Timed laps"} value={timed.length} />}
            {timedMode && <Readout size="sm" label="Theoretical best" value={fmtLap(theoretical)} />}
            <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} sub={`Top speed ${fmtSpeed(x.vmax, x.unit, s.units)}`} />
            <Readout size="sm" label="Duration" value={fmtDuration(x.duration_s)} />
          </dl>
          <Panel title="Driven line">
            {trace ? (
              <div className="panel p-3">
                <TrackMap trace={trace} finish={finish} splits={splits} zones={zones} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>No GPS trace.</Empty>
            )}
          </Panel>
        </div>
      </div>

      {timedMode && (
        <Panel title={segment ? "Runs" : "Laps"} right={<SectorLegend />} className="mt-12">
          {laps.length ? (
            <ol className="border-t border-line-strong">
              {laps.map((l) => {
                const sx = sectors.filter((q) => q.lap === l.num);
                return (
                  <li key={l.num} className="grid grid-cols-[3.5rem_6.25rem_minmax(0,1fr)_4.5rem] items-center gap-x-4 border-b border-line py-2.5">
                    <span className="text-[13px] text-muted">{l.num === 0 ? "Out" : `${lapWord} ${l.num}`}</span>
                    <span className="timing text-[19px] leading-none">{l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "In"}</span>
                    <div>{l.num >= 1 ? <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} /> : null}</div>
                    <span className="text-right text-[13px] text-muted tnum">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <Empty>No laps.</Empty>
          )}
        </Panel>
      )}

      <div className="mt-12 grid gap-x-14 gap-y-12 border-t border-line pt-10 lg:grid-cols-2">
        <Panel title="Details">
          <dl className="grid gap-2 text-[13px]">
            <div>
              <dt className="label">Car</dt>
              <dd>{x.car ?? "—"}</dd>
            </div>
            <div>
              <dt className="label">Notes</dt>
              <dd className="whitespace-pre-wrap">{x.notes || "—"}</dd>
            </div>
            <div>
              <dt className="label">Source</dt>
              <dd>{x.source}</dd>
            </div>
          </dl>
        </Panel>
        <Panel title="Files">
          <table className="dtable text-[13px]">
            <tbody>
              {files.map((f) => (
                <tr key={f.kind}>
                  <td>
                    <span className="mr-2 rounded-sm bg-panel-2 px-1.5 py-0.5 font-mono text-xs uppercase text-muted">{f.kind}</span>
                    {f.name}
                  </td>
                  <td className="num text-muted">{f.deleted_at != null ? `Removed (${f.drop_reason ?? "dropped"})` : f.received < f.size ? `${Math.round((f.received / Math.max(1, f.size)) * 100)}% uploaded` : fmtBytes(f.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {jobs.length > 0 && (
            <ul className="mt-6 grid gap-1.5 font-mono text-xs text-muted">
              {jobs.map((j) => (
                <li key={j.id}>
                  #{j.id} {j.kind} · {j.status} · try {j.attempts} · {fmtDateTime(j.updated_at, s.timezone)}
                  {j.error && <pre className="mt-1 whitespace-pre-wrap text-crit">{j.error.slice(-800)}</pre>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
