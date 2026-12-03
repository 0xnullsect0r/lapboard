import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { CreateTrackBody, issueText } from "@/lib/trackdef";
import { allTracksFull, createTrack, TrackError } from "@/lib/tracks";

export const runtime = "nodejs";

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ tracks: allTracksFull() });
}

/** { name, notes?, definition?, makeDefault? } → { id } (409 when the name is taken). */
export async function POST(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = CreateTrackBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    const r = createTrack(body.data);
    return NextResponse.json({ id: r.id, version: r.version });
  } catch (e) {
    if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
