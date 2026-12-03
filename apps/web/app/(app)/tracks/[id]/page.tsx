import { TrackBoard } from "@/components/TrackBoard";

export default async function TrackPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ layout?: string }> }) {
  const id = Number((await params).id);
  const { layout } = await searchParams;
  return <TrackBoard trackId={id} layoutParam={layout} isDefault={false} />;
}
