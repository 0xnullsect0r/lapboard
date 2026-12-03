import { STATUS_LABEL, VIDEO_LABEL } from "@/components/ui";
import { getSettings } from "@/lib/db";
import type { SessionRow } from "@/lib/data";
import { fmtDateTime, fmtDuration } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";

export function SessionList({ sessions, showTrack = false }: { sessions: SessionRow[]; showTrack?: boolean }) {
  const s = getSettings();
  if (!sessions.length) return <p className="text-xs text-dim">No sessions yet.</p>;
  return (
    <ul className="divide-y divide-line">
      {sessions.map((x) => (
        <li key={x.id}>
          <a href={`/sessions/${encodeURIComponent(x.id)}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-zebra sm:grid-cols-[12rem_minmax(0,1fr)_7rem_6rem_9rem]">
            <span className="text-xs">{fmtDateTime(x.started_at ?? x.created_at, s.timezone)}</span>
            <span className="order-3 col-span-2 truncate text-[11px] text-muted sm:order-none sm:col-span-1 sm:text-xs">
              {showTrack && x.track ? `${x.track} · ` : ""}
              {x.laps_done} {x.laps_done === 1 ? "lap" : "laps"} · {fmtDuration(x.duration_s)}
              {x.car ? ` · ${x.car}` : ""}
            </span>
            <span className="timing text-right text-lg">{fmtLap(x.best_lap_s)}</span>
            <span className="hidden text-right text-[10px] tracking-widest text-muted sm:block">{STATUS_LABEL[x.status] ?? x.status}</span>
            <span className={`hidden text-right text-[10px] tracking-widest sm:block ${x.video_status === "ready" ? "text-ok" : x.video_status === "failed" || x.video_status === "needs_input" ? "text-crit" : "text-muted"}`}>
              {VIDEO_LABEL[x.video_status] ?? x.video_status}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
