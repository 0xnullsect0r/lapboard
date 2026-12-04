import { notFound } from "next/navigation";
import { ShareSessionView } from "@/components/share/ShareViews";
import { getSessionRow } from "@/lib/data";
import { safeDecode } from "@/lib/ids";
import { pageShare, shareBase } from "@/lib/share-page";
import { sessionInScope } from "@/lib/shares";

/** A session inside a track or "everything" link. Anything the link doesn't cover is 404. */
export default async function ShareSessionPage({ params }: { params: Promise<{ token: string; id: string }> }) {
  const p = await params;
  const sh = await pageShare(p.token);
  const sid = safeDecode(p.id) ?? "";
  if ((sh.kind !== "track" && sh.kind !== "profile") || !sessionInScope(sh, sid)) notFound();
  const row = getSessionRow(sh.user_id, sid);
  const base = shareBase(p.token);
  const back =
    sh.kind === "track"
      ? { href: base, label: row?.track ?? "Track" }
      : row?.track_id
        ? { href: `${base}/tracks/${row.track_id}`, label: row.track ?? "Track" }
        : { href: base, label: "Everything" };
  return <ShareSessionView sh={sh} token={p.token} sid={sid} back={back} />;
}
