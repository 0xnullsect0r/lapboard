import { SimTrackList } from "@/components/sim/SimTrackList";
import { Back, Empty, PageHead } from "@/components/ui";
import { pageUser } from "@/lib/session";
import { userSimTracks } from "@/lib/sim";

export const metadata = { title: "Sim tracks" };

export default async function SimTracks() {
  const uid = (await pageUser()).id;
  const tracks = userSimTracks(uid);
  return (
    <>
      <PageHead eyebrow={<Back href="/sim">Sim Racing</Back>} title="Sim tracks" meta={tracks.length ? `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} driven` : undefined} />
      {tracks.length ? (
        <SimTrackList uid={uid} tracks={tracks} />
      ) : (
        <div className="max-w-2xl">
          <Empty>
            No sim tracks yet. Drive any Assetto Corsa track with the <a href="/sim/download">Lapboard Sim kit</a> running and it shows up here.
          </Empty>
        </div>
      )}
    </>
  );
}
