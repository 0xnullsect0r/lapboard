import { SimTag } from "@/components/sim/SimTag";
import { Panel } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { homeSimTile } from "@/lib/sim";

/** The board's "Sim racing" tile: the newest sim sessions with the SIM badge. Nothing when the user has none. */
export function SimHomeTile({ uid, className = "" }: { uid: number; className?: string }) {
  const tile = homeSimTile(uid);
  if (!tile) return null;
  const s = getSettings(uid);
  return (
    <Panel
      title="Sim racing"
      right={
        <a href="/sim" className="hover:underline">
          {tile.total} {tile.total === 1 ? "session" : "sessions"} · all sim racing
        </a>
      }
      className={className}
    >
      <ul className="border-t border-line-strong">
        {tile.recent.map((x) => {
          const when = x.started_at ?? x.created_at;
          return (
            <li key={x.id} className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 border-b border-line py-2.5 hover:bg-ink-3 sm:px-2">
              <div className="min-w-0">
                <a href={`/sim/sessions/${encodeURIComponent(x.id)}`} className="font-medium text-bone after:absolute after:inset-0 hover:underline">
                  {x.track_name ?? "Sim session"}
                </a>
                <SimTag className="ml-2" />
                <div className="mt-0.5 truncate text-xs text-paper">
                  {fmtDate(when, s.timezone)}
                  {x.car_name ? ` · ${x.car_name}` : ""}
                  {` · ${x.laps_done} ${x.laps_done === 1 ? "lap" : "laps"}`}
                </div>
              </div>
              <div className="timing text-right text-[17px]">{fmtLap(x.best_lap_s)}</div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
