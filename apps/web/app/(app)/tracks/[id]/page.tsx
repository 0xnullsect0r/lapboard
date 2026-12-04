import { notFound } from "next/navigation";
import { TrackBoard } from "@/components/TrackBoard";
import { getTrack } from "@/lib/data";
import { pageUser } from "@/lib/session";

export default async function TrackPage({ params }: { params: Promise<{ id: string }> }) {
  const uid = (await pageUser()).id;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || !getTrack(uid, id)) notFound();
  return <TrackBoard uid={uid} trackId={id} isDefault={false} />;
}
