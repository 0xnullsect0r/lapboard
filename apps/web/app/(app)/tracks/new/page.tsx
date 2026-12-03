import { TrackEditor } from "@/components/editor/TrackEditor";
import { Back, PageHead } from "@/components/ui";

export default function NewTrack() {
  return (
    <>
      <PageHead eyebrow={<Back href="/tracks">Tracks</Back>} title="Add track" meta="Name it and place the start/finish on the map. Splits are optional." />
      <TrackEditor track={null} sessions={0} withVideo={0} videoMinutes={0} canSuggest={false} backHref="/tracks" />
    </>
  );
}
