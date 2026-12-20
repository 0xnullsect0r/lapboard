import { SimTag } from "@/components/sim/SimTag";
import { TrackMap } from "@/components/TrackMap";
import { getSettings } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { simTrackOutline, type SimTrackSummary } from "@/lib/sim";
import { simName } from "@/lib/sim-channels";

/** Sim tracks as rows: outline of the best lap, name, best lap, link to a real track. */
export function SimTrackList({ uid, tracks, compact = false }: { uid: number; tracks: SimTrackSummary[]; compact?: boolean }) {
  const s = getSettings(uid);
  return (
    <ul className="border-t border-line-strong">
      {tracks.map((t) => {
        const shape = simTrackOutline(uid, t.id);
        return (
          <li
            key={t.id}
            className={`group relative grid items-center gap-x-5 gap-y-2 border-b border-line py-3 hover:bg-ink-3 sm:px-2 ${compact ? "grid-cols-[72px_minmax(0,1fr)]" : "grid-cols-[88px_minmax(0,1fr)] sm:grid-cols-[128px_minmax(0,1fr)_auto]"}`}
          >
            <div className="panel aspect-[16/10] w-full p-1.5">
              {shape ? (
                <TrackMap trace={shape.trace} range={shape.range} w={200} h={125} animate={false} className="h-full w-full" />
              ) : (
                <div className="grid h-full place-items-center text-center text-xs text-paper">No lap yet</div>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="text-[15px] font-semibold leading-snug">
                  <a href={`/sim/tracks/${t.id}`} className="after:absolute after:inset-0 hover:underline">
                    {t.name || t.key}
                  </a>
                </h3>
                <SimTag label={t.sim === "ac" ? "AC" : simName(t.sim)} />
                {t.georef && <span className="border border-line-strong px-1.5 py-px text-xs font-medium text-paper" title="Built from a real road: geo-referenced">Real road</span>}
              </div>
              <p className="mt-1 text-[13px] text-paper">
                {t.sessions} {t.sessions === 1 ? "session" : "sessions"} · {t.laps} {t.laps === 1 ? "lap" : "laps"}
                {t.last_at ? ` · ${fmtDate(t.last_at, s.timezone)}` : ""}
                {t.linked_track ? ` · linked to ${t.linked_track}` : ""}
              </p>
            </div>
            {!compact && (
              <div className="col-span-2 text-left sm:col-span-1 sm:text-right">
                <div className="label">Best lap</div>
                <div className="timing mt-1 text-xl">{fmtLap(t.best_lap_s)}</div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
