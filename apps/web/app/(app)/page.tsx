import { DragBoard } from "@/components/DragBoard";
import { LiveNow } from "@/components/live/LiveList";
import { TrackBoard } from "@/components/TrackBoard";
import { Empty, PageHead } from "@/components/ui";
import { UploadsNote } from "@/components/UploadStatus";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";
import { listLive } from "@/lib/live";
import { uploadsBody } from "@/lib/upload-status";

export default async function Board() {
  const s = getSettings();
  const tracks = listTracks();
  const id = tracks.find((t) => t.id === s.defaultTrackId)?.id ?? tracks[0]?.id;
  const uploads = uploadsBody();
  const live = (
    <>
      <LiveNow initial={listLive().filter((l) => l.active)} />
      {uploads.uploads.length > 0 && <UploadsNote initial={uploads} className="mb-5" />}
    </>
  );
  if (!id) {
    return (
      <>
        {live}
        <PageHead eyebrow="Board" title="No sessions yet" />
        <div className="max-w-2xl">
          <Empty>
            Pair the Lapboard phone app in <a href="/settings#devices">Settings → Devices</a> and upload a TrackAddict recording, or drop the files on the{" "}
            <a href="/upload">upload page</a>. Tracks, laps and the overlay video appear here once it is analysed.
          </Empty>
        </div>
        <DragBoard className="mt-12" />
      </>
    );
  }
  return (
    <>
      {live}
      <TrackBoard trackId={id} isDefault />
      <DragBoard className="mt-12" />
    </>
  );
}
