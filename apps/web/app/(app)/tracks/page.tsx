import { btnCls } from "@/components/styles";
import { TrackMap } from "@/components/TrackMap";
import { Empty, Icon, PageHead, Status } from "@/components/ui";
import { getSettings, one } from "@/lib/db";
import { listTracks, sessionLaps, sessionTrace, trackLeaderboard } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { routeUpdatedMap } from "@/lib/route-store";
import { pageUser } from "@/lib/session";
import { getTrackFull } from "@/lib/tracks";

/** The fastest lap's line, or failing that the newest session's whole drive. */
function outline(uid: number, trackId: number) {
  const best = trackLeaderboard(uid, trackId, 1)[0];
  if (best) {
    const lap = sessionLaps(uid, best.session_id).find((l) => l.num === best.num);
    const trace = sessionTrace(uid, best.session_id);
    if (trace && lap?.end_t != null) return { trace, range: [lap.start_t, lap.end_t] as [number, number] };
  }
  const s = one<{ id: string }>("SELECT s.id FROM sessions s JOIN traces t ON t.session_id = s.id WHERE s.track_id = ? AND s.user_id = ? ORDER BY COALESCE(s.started_at, s.created_at) DESC LIMIT 1", trackId, uid);
  const trace = s ? sessionTrace(uid, s.id) : null;
  return trace ? { trace, range: undefined } : null;
}

export default async function Tracks() {
  const uid = (await pageUser()).id;
  const s = getSettings(uid);
  const tracks = listTracks(uid);
  const routes = routeUpdatedMap(uid);
  return (
    <>
      <PageHead
        eyebrow="Library"
        title="Tracks"
        meta={tracks.length ? `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}` : undefined}
        right={
          <a href="/tracks/new" className={btnCls}>
            <Icon name="plus" size={16} />
            Add track
          </a>
        }
      />
      {tracks.length === 0 ? (
        <div className="max-w-2xl">
          <Empty>
            No tracks yet. <a href="/tracks/new">Add one</a> by placing its timing points on a map, or upload a recording and its track is created from
            TrackAddict&apos;s name for it.
          </Empty>
        </div>
      ) : (
        <ul className="border-t border-line-strong">
          {tracks.map((t) => {
            const full = getTrackFull(uid, t.id);
            const def = full?.definition;
            const shape = outline(uid, t.id);
            return (
              <li key={t.id} className="group relative grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-5 gap-y-3 border-b border-line py-4 hover:bg-zebra sm:grid-cols-[128px_minmax(0,1fr)_auto] sm:px-2">
                <div className="panel aspect-[16/10] w-full p-1.5">
                  {shape ? (
                    <TrackMap trace={shape.trace} range={shape.range} w={200} h={125} animate={false} className="h-full w-full" />
                  ) : (
                    <div className="grid h-full place-items-center text-center text-xs text-muted">No drive yet</div>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 className="text-base font-semibold leading-snug">
                      <a href={`/tracks/${t.id}`} className="after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:outline-2 focus-visible:after:outline-accent">
                        {t.name}
                      </a>
                    </h2>
                    {t.id === s.defaultTrackId && <span className="rounded-sm border border-line-strong px-1.5 py-px text-xs font-medium text-muted">Default</span>}
                    {routes.has(t.id) && (
                      <span title="Has a planned route" className="inline-flex items-center gap-1.5 rounded-sm border border-line-strong px-1.5 py-px text-xs font-medium text-muted">
                        <span aria-hidden className="size-1.5 rounded-full bg-[#2E9BFF]" />
                        Route
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[13px] text-muted">
                    {def ? (
                      <>
                        Timed by Lapboard · {def.mode === "segment" ? "point to point · " : ""}
                        {def.splits.length + 1} {def.splits.length ? "sectors" : "sector"}
                      </>
                    ) : (
                      <>
                        Timed by TrackAddict&apos;s points ·{" "}
                        <a href={`/tracks/${t.id}/edit`} className="relative z-10 font-medium text-accent hover:underline">
                          Set your own
                        </a>
                      </>
                    )}
                  </p>
                  {t.notes && <p className="mt-1 line-clamp-1 text-[13px] text-muted">{t.notes}</p>}
                </div>
                <dl className="col-span-2 grid grid-cols-3 gap-x-8 sm:col-span-1 sm:flex sm:gap-x-10 sm:text-right">
                  <div>
                    <dt className="label">Best lap</dt>
                    <dd className="timing mt-0.5 text-[19px] text-pb">{fmtLap(t.best_lap_s)}</dd>
                  </div>
                  <div>
                    <dt className="label">Sessions</dt>
                    <dd className="timing mt-0.5 text-[19px]">{t.sessions}</dd>
                  </div>
                  <div className="sm:min-w-28">
                    <dt className="label">Last driven</dt>
                    <dd className="mt-1 text-[13px]">{t.last_at ? fmtDate(t.last_at, s.timezone) : <Status tone="muted">Never</Status>}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
