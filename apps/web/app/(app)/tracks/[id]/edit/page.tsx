import { notFound } from "next/navigation";
import { TrackEditor } from "@/components/editor/TrackEditor";
import { Back, PageHead } from "@/components/ui";
import { routeLine } from "@/lib/route-store";
import { getTrackFull, retimeInfo, suggestPoints } from "@/lib/tracks";

/** The timing editor: start/finish, splits, radius and direction for each. */
export default async function EditTiming({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const t = getTrackFull(id);
  if (!t) notFound();
  const info = retimeInfo(id);
  return (
    <>
      <PageHead eyebrow={<Back href={`/tracks/${id}`}>{t.name}</Back>} title="Edit timing" />
      <TrackEditor
        track={t}
        sessions={info.sessions}
        withVideo={info.withVideo}
        videoMinutes={info.videoSeconds / 60}
        canSuggest={!t.definition && suggestPoints(id) != null}
        backHref={`/tracks/${id}`}
        route={routeLine(id)}
      />
    </>
  );
}
