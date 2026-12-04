import { fmtDrag, fmtMps } from "@/components/DragRuns";
import { Panel, Readout } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { dragBests, type DragBestKey } from "@/lib/data";
import { fmtDate } from "@/lib/format";

const ITEMS: [DragBestKey, string][] = [
  ["60ft", "60 ft"],
  ["eighth", "1/8 mile"],
  ["quarter", "1/4 mile"],
  ["0-60mph", "0-60 mph"],
];

/** The board's drag records: best 60 ft, 1/8, 1/4 and 0-60 of all time. Nothing when there are no drag sessions. */
export function DragBoard({ uid, className = "" }: { uid: number; className?: string }) {
  const { sessions, runs, best } = dragBests(uid);
  if (!sessions) return null;
  const s = getSettings(uid);
  return (
    <Panel
      title="Drag"
      right={`Best of all time · ${runs} ${runs === 1 ? "run" : "runs"} in ${sessions} ${sessions === 1 ? "session" : "sessions"}`}
      className={className}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5 sm:grid-cols-4 sm:gap-x-14">
        {ITEMS.map(([k, label]) => {
          const b = best[k];
          return (
            <Readout
              key={k}
              size="md"
              label={label}
              tone={b ? "pb" : "fg"}
              value={
                b ? (
                  <a href={`/sessions/${encodeURIComponent(b.session_id)}#run-${b.run}`} className="hover:underline">
                    {fmtDrag(b.timeS)}
                  </a>
                ) : (
                  "—"
                )
              }
              sub={
                b
                  ? `${b.speedMps != null ? `${fmtMps(b.speedMps, s.units)} · ` : ""}${fmtDate(b.started_at, s.timezone, { month: "short", day: "numeric", year: "numeric" })}${b.car ? ` · ${b.car}` : ""}`
                  : "Not reached yet"
              }
            />
          );
        })}
      </dl>
    </Panel>
  );
}
