import { btnCls } from "@/components/styles";
import { TrackMap } from "@/components/TrackMap";
import { Empty, PageHead } from "@/components/ui";
import { getSettings, one } from "@/lib/db";
import { listTracks, sessionTrace, trackLeaderboard, type Lap } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { getTrackFull } from "@/lib/tracks";

/** The fastest lap's line, or failing that the newest session's whole drive. */
function outline(trackId: number) {
  const best = trackLeaderboard(trackId, 1)[0];
  if (best) {
    const lap = one<Lap>("SELECT num, time_s, start_t, end_t, vmax FROM laps WHERE session_id = ? AND num = ?", best.session_id, best.num);
    const trace = sessionTrace(best.session_id);
    if (trace && lap?.end_t != null) return { trace, range: [lap.start_t, lap.end_t] as [number, number] };
  }
  const s = one<{ id: string }>("SELECT s.id FROM sessions s JOIN traces t ON t.session_id = s.id WHERE s.track_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT 1", trackId);
  const trace = s ? sessionTrace(s.id) : null;
  return trace ? { trace, range: undefined } : null;
}

export default async function Tracks() {
  const s = getSettings();
  const tracks = listTracks();
  return (
    <>
      <PageHead
        eyebrow="ALL TRACKS"
        title="Tracks"
        right={
          <a href="/tracks/new" className={`${btnCls} grid min-h-10 place-items-center`}>
            Add track
          </a>
        }
      />
      {tracks.length === 0 ? (
        <Empty>
          No tracks yet. <a className="text-accent underline-offset-4 hover:underline" href="/tracks/new">Add one</a>, or they appear from your recordings.
        </Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tracks.map((t) => {
            const full = getTrackFull(t.id);
            const def = full?.definition;
            const shape = outline(t.id);
            return (
              <article key={t.id} className="group panel relative flex flex-col p-5 transition-colors hover:border-accent focus-within:border-accent">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-display text-2xl font-extrabold italic uppercase leading-tight">
                    <a href={`/tracks/${t.id}`} className="outline-none after:absolute after:inset-0 after:rounded-[14px] focus-visible:after:outline-2 focus-visible:after:outline-accent">
                      {t.name}
                    </a>
                  </h2>
                  {t.id === s.defaultTrackId && (
                    <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-widest text-accent-ink">Default</span>
                  )}
                </div>
                <div className="mt-3 aspect-[16/7] w-full">
                  {shape ? (
                    <TrackMap trace={shape.trace} range={shape.range} w={320} h={140} animate={false} className="h-full w-full" />
                  ) : (
                    <div className="grid h-full place-items-center rounded-lg border border-dashed border-line text-xs text-dim">No drive recorded yet</div>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div>
                    <div className="label">Best</div>
                    <div className="timing mt-1 text-2xl text-pb">{fmtLap(t.best_lap_s)}</div>
                  </div>
                  <div>
                    <div className="label">Sessions</div>
                    <div className="timing mt-1 text-2xl">{t.sessions}</div>
                  </div>
                  <div>
                    <div className="label">Last</div>
                    <div className="mt-1.5 text-sm">{fmtDate(t.last_at, s.timezone)}</div>
                  </div>
                </div>
                <p className="mt-4 border-t border-line pt-3 text-xs">
                  {def ? (
                    <span className="text-muted">
                      <span className="text-ok">Timed by Lapboard</span> · {def.mode === "segment" ? "point to point · " : ""}
                      {def.splits.length + 1} {def.splits.length ? "sectors" : "sector"}
                    </span>
                  ) : (
                    <span className="text-muted">
                      Timed by TrackAddict&apos;s points —{" "}
                      <a href={`/tracks/${t.id}/edit`} className="relative z-10 text-accent underline-offset-4 hover:underline">
                        set yours
                      </a>
                    </span>
                  )}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
