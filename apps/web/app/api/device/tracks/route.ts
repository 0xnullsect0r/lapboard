import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { DeviceCreateBody, issueText } from "@/lib/trackdef";
import { routeUpdatedMap } from "@/lib/route-store";
import { allTracksFull, createTrack, TrackError } from "@/lib/tracks";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** The user's tracks with their definitions, for the app's live timing cache; routeUpdatedAt says when to refetch its route. */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const def = getSettings(d.user_id).defaultTrackId;
  const routes = routeUpdatedMap(d.user_id);
  return NextResponse.json({
    tracks: allTracksFull(d.user_id).map((t) => ({
      id: t.id,
      name: t.name,
      definition: t.definition,
      version: t.version,
      isDefault: t.id === def,
      routeUpdatedAt: routes.get(t.id) ?? null,
    })),
  });
}

/** A track made on the phone: { name, definition } → { id, version }. */
export async function POST(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const body = DeviceCreateBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    return NextResponse.json(createTrack(d.user_id, body.data));
  } catch (e) {
    if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
