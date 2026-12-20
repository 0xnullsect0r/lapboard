import { ModeTag } from "@/components/ModeTag";
import { SimTag } from "@/components/sim/SimTag";
import { UploadRow } from "@/components/UploadStatus";
import { STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import { isTimed } from "@/lib/modes";
import { getSettings } from "@/lib/db";
import type { SessionRow } from "@/lib/data";
import { fmtDate, fmtDuration } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { uploadsBody } from "@/lib/upload-status";

/** The logbook as a table. On a phone the secondary columns fold into a line under the date. */
export function SessionList({ uid, sessions, showTrack = false }: { uid: number; sessions: SessionRow[]; showTrack?: boolean }) {
  const s = getSettings(uid);
  if (!sessions.length) return <p className="text-sm text-paper">No sessions yet.</p>;
  const uploads = sessions.some((x) => x.status === "uploading") ? uploadsBody(uid) : null;
  return (
    <table className="dtable text-[13px]">
      <thead>
        <tr>
          <th scope="col">Date</th>
          {showTrack && <th scope="col" className="hidden md:table-cell">Track</th>}
          <th scope="col" className="hidden num sm:table-cell">Laps</th>
          <th scope="col" className="hidden num md:table-cell">Duration</th>
          <th scope="col" className="hidden lg:table-cell">Car</th>
          <th scope="col" className="num">Best lap</th>
          <th scope="col" className="hidden md:table-cell">Status</th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((x) => {
          const when = x.started_at ?? x.created_at;
          const failed = x.status !== "ready";
          const timed = isTimed(x.mode);
          const lapWord = x.mode === "segment" ? "run" : "lap";
          return (
            <tr key={x.id} className="relative">
              <td className="py-2.5">
                <a href={`${x.kind === "sim" ? "/sim/sessions" : "/sessions"}/${encodeURIComponent(x.id)}`} className="font-medium text-bone after:absolute after:inset-0 hover:underline">
                  {fmtDate(when, s.timezone)}
                  <span className="font-normal text-paper"> · {fmtDate(when, s.timezone, { hour: "numeric", minute: "2-digit" })}</span>
                </a>
                {x.mode !== "circuit" && <ModeTag mode={x.mode} className="ml-2" />}
                {x.kind === "sim" && <SimTag className="ml-2" />}
                <div className="mt-0.5 text-xs text-paper md:hidden">
                  {showTrack && x.track ? `${x.track} · ` : ""}
                  {timed ? `${x.laps_done} ${x.laps_done === 1 ? lapWord : `${lapWord}s`} · ` : ""}
                  {fmtDuration(x.duration_s)}
                  {failed ? ` · ${STATUS_LABEL[x.status] ?? x.status}` : x.video_status === "ready" ? " · video" : ""}
                </div>
                {uploads && x.status === "uploading" && <UploadRow id={x.id} initial={uploads} />}
              </td>
              {showTrack && <td className="hidden max-w-48 truncate text-paper md:table-cell">{x.track ?? "Unassigned"}</td>}
              <td className={`hidden num timing text-[14px] sm:table-cell ${timed ? "" : "text-paper"}`}>{timed ? x.laps_done : "—"}</td>
              <td className="hidden num timing text-[14px] text-paper md:table-cell">{fmtDuration(x.duration_s)}</td>
              <td className="hidden max-w-48 truncate text-paper lg:table-cell">{x.car ?? "—"}</td>
              <td className="num timing text-[17px]">{fmtLap(x.best_lap_s)}</td>
              <td className="hidden md:table-cell">
                {failed ? (
                  <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
                ) : (
                  <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
