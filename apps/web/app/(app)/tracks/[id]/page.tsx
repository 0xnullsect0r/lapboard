import { TrackBoard } from "@/components/TrackBoard";

export default async function TrackPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return <TrackBoard trackId={id} isDefault={false} />;
}
