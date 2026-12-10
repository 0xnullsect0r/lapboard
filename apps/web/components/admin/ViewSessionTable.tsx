import { STATUS_LABEL, Status, VIDEO_LABEL, statusTone, videoTone } from "@/components/ui";
import type { SessionRow } from "@/lib/data";
import { fmtDate, fmtDuration } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";

/** A user's sessions for the read-only "view as" pages: links stay inside /admin/users/:id/view. */
export function ViewSessionTable({ rows, base, tz }: { rows: SessionRow[]; base: string; tz: string }) {
  if (!rows.length) return <p className="text-sm text-paper">No sessions.</p>;
  return (
    <table className="dtable text-[13px]">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Title</th>
          <th scope="col" className="hidden md:table-cell">Track</th>
          <th scope="col" className="num">Laps</th>
          <th scope="col" className="hidden num md:table-cell">Duration</th>
          <th scope="col" className="num">Best lap</th>
          <th scope="col" className="hidden md:table-cell">Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => (
          <tr key={x.id}>
            <td className="whitespace-nowrap">
              <a href={`${base}/sessions/${encodeURIComponent(x.id)}`} className="font-medium text-bone hover:underline">
                {fmtDate(x.started_at ?? x.created_at, tz)}
              </a>
            </td>
            <td className="[overflow-wrap:anywhere]">{x.title}</td>
            <td className="hidden md:table-cell">{x.track ?? "—"}</td>
            <td className="num">{x.laps_done}</td>
            <td className="hidden num md:table-cell">{fmtDuration(x.duration_s)}</td>
            <td className="num timing">{fmtLap(x.best_lap_s)}</td>
            <td className="hidden md:table-cell">
              <span className="flex gap-2">
                <Status tone={statusTone(x.status)}>{STATUS_LABEL[x.status] ?? x.status}</Status>
                <Status tone={videoTone(x.video_status)}>{VIDEO_LABEL[x.video_status] ?? x.video_status}</Status>
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
