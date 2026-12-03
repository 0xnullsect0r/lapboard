import { Empty, PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";

export default async function Tracks() {
  const s = getSettings();
  const tracks = listTracks();
  return (
    <>
      <PageHead eyebrow="ALL TRACKS" title="Tracks" />
      {tracks.length === 0 ? (
        <Empty>Tracks are created from the track name TrackAddict puts in each recording.</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tracks.map((t) => (
            <a key={t.id} href={`/tracks/${t.id}`} className="group panel p-5 transition-colors hover:border-accent">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-2xl font-extrabold italic uppercase">{t.name}</h2>
                {t.id === s.defaultTrackId && <span className="rounded-full bg-accent px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-widest text-accent-ink">Default</span>}
              </div>
              <div className="mt-6 grid grid-cols-3 gap-3">
                <div>
                  <div className="label">BEST</div>
                  <div className="timing mt-1 text-2xl text-pb">{fmtLap(t.best_lap_s)}</div>
                </div>
                <div>
                  <div className="label">SESSIONS</div>
                  <div className="mt-1 text-lg font-bold">{t.sessions}</div>
                </div>
                <div>
                  <div className="label">LAST</div>
                  <div className="mt-1 text-sm">{fmtDate(t.last_at, s.timezone)}</div>
                </div>
              </div>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
