import { TrackBoard } from "@/components/TrackBoard";
import { Empty, PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";

export default async function Board() {
  const s = getSettings();
  const tracks = listTracks();
  const id = tracks.find((t) => t.id === s.defaultTrackId)?.id ?? tracks[0]?.id;
  if (!id) {
    return (
      <>
        <PageHead eyebrow="LAPBOARD" title="No sessions yet" />
        <Empty>
          Pair the Lapboard phone app in <a className="text-accent" href="/settings#devices">Settings → Devices</a> and upload a
          TrackAddict recording, or drop the files on the <a className="text-accent" href="/upload">upload page</a>.
          <br />
          Tracks, laps and the overlay video appear here once it is analysed.
        </Empty>
      </>
    );
  }
  return <TrackBoard trackId={id} isDefault />;
}
