import { SessionList } from "@/components/SessionList";
import { SimTrackList } from "@/components/sim/SimTrackList";
import { btnCls, btnGhost } from "@/components/styles";
import { Empty, Icon, PageHead, Panel } from "@/components/ui";
import { searchSessions } from "@/lib/data";
import { one } from "@/lib/db";
import { pageUser } from "@/lib/session";
import { userSimTracks } from "@/lib/sim";

export const metadata = { title: "Sim Racing" };

/** /sim: the user's sim sessions and sim tracks, and the kit when no sim PC is paired yet (docs/spec/sim.md). */
export default async function SimHome() {
  const uid = (await pageUser()).id;
  const { rows, total } = searchSessions(uid, { kind: "sim", limit: 20 });
  const tracks = userSimTracks(uid);
  const paired = !!one("SELECT 1 AS x FROM devices WHERE user_id = ? AND kind = 'sim'", uid);
  return (
    <>
      <PageHead
        eyebrow="Sim racing"
        title="Sim Racing"
        meta={total ? `${total} sim ${total === 1 ? "session" : "sessions"} · ${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}` : "Assetto Corsa laps with video, overlay and every channel"}
        right={
          <div className="flex flex-wrap gap-2">
            <a href="/sim/courses" className={btnGhost}>
              Courses
            </a>
            <a href="/sim/download" className={btnCls}>
              <Icon name="download" size={16} />
              Get the kit
            </a>
          </div>
        }
      />
      {!paired && (
        <section className="mb-10 grid max-w-3xl gap-3 border border-accent-bright/50 bg-ink-2 p-5">
          <h2 className="h3">Drive in Assetto Corsa, see it here</h2>
          <p className="text-sm leading-relaxed text-paper">
            The free Lapboard Sim kit is a small in-game app plus a desktop companion. It records each lap&apos;s telemetry and video, then uploads them here: lap and sector
            times, an overlay video, inputs, tyres, and a comparison with your real laps on the same road.
          </p>
          <ol className="grid gap-1 text-sm text-paper">
            <li>1. Install the in-game app (drag the zip into Content Manager).</li>
            <li>2. Run the Lapboard Sim companion.</li>
            <li>
              3. Pair it: <a href="/settings#devices">Settings → Devices → Pair a sim PC</a>.
            </li>
            <li>4. Drive. Sessions appear here a minute after you finish.</li>
          </ol>
          <a href="/sim/download" className={`${btnCls} justify-self-start`}>
            Get the kit
          </a>
        </section>
      )}
      <div className="grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Recent sim sessions" right={total > rows.length ? `${rows.length} of ${total}` : undefined}>
          {rows.length ? <SessionList uid={uid} sessions={rows} showTrack /> : <Empty>No sim sessions yet. Once the companion is paired, every session you drive lands here.</Empty>}
        </Panel>
        <Panel title="Sim tracks" right={<a href="/sim/tracks">All tracks</a>}>
          {tracks.length ? <SimTrackList uid={uid} tracks={tracks.slice(0, 6)} compact /> : <Empty>Tracks you drive show up here, with your best lap and sectors.</Empty>}
        </Panel>
      </div>
    </>
  );
}
