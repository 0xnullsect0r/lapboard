import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { DeviceCreateBody, issueText } from "@/lib/trackdef";
import { routeUpdatedMap } from "@/lib/route-store";
import { allTracksFull, createTrack, TrackError } from "@/lib/tracks";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** Every track with its definition, for the app's live timing cache; routeUpdatedAt says when to refetch its route. */
export function GET(req: Request) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const def = getSettings().defaultTrackId;
  const routes = routeUpdatedMap();
  return NextResponse.json({
    tracks: allTracksFull().map((t) => ({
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
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = DeviceCreateBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    return NextResponse.json(createTrack(body.data));
  } catch (e) {
    if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
