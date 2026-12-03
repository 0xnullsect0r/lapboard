import { TrackEditor } from "@/components/editor/TrackEditor";
import { PageHead } from "@/components/ui";

export default function NewTrack() {
  return (
    <>
      <PageHead eyebrow={<a href="/tracks">← Tracks</a>} title="Add track" />
      <TrackEditor track={null} sessions={0} withVideo={0} videoMinutes={0} canSuggest={false} backHref="/tracks" />
    </>
  );
}
