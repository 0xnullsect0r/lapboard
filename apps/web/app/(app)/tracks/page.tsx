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
        <div className="grid gap-px border border-line bg-line sm:grid-cols-2 xl:grid-cols-3">
          {tracks.map((t) => (
            <a key={t.id} href={`/tracks/${t.id}`} className="group bg-panel p-5 hover:bg-panel-2">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-xl font-medium">{t.name}</h2>
                {t.id === s.defaultTrackId && <span className="border border-accent px-1.5 py-0.5 text-[9px] tracking-widest text-accent">DEFAULT</span>}
              </div>
              <div className="mt-6 grid grid-cols-3 gap-3">
                <div>
                  <div className="label">BEST</div>
                  <div className="mt-1 text-lg font-bold text-pb">{fmtLap(t.best_lap_s)}</div>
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
