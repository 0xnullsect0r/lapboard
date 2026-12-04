import { notFound } from "next/navigation";
import { ShareTrackView } from "@/components/share/ShareViews";
import { pageShare, shareBase } from "@/lib/share-page";
import { trackInScope } from "@/lib/shares";

/** A track inside an "everything" link (a track link shows its track at /s/<token> itself). */
export default async function ShareTrackPage({ params }: { params: Promise<{ token: string; id: string }> }) {
  const p = await params;
  const sh = await pageShare(p.token);
  const id = Number(p.id);
  if (sh.kind !== "profile" || !Number.isInteger(id) || !trackInScope(sh, id)) notFound();
  const base = shareBase(p.token);
  return <ShareTrackView sh={sh} trackId={id} base={base} back={{ href: base, label: "Everything" }} />;
}
