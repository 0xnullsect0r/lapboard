import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { DevicePutBody, issueText } from "@/lib/trackdef";
import { deleteTrack, putDeviceDefinition, TrackError } from "@/lib/tracks";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * { definition, baseVersion } → { id, version }. When the server copy moved on
 * since the app last synced, 409 with that copy so the app can merge or ask.
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = Number((await ctx.params).id);
  const body = DevicePutBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    const r = putDeviceDefinition(id, body.data.definition, body.data.baseVersion);
    if (!r.ok) {
      const t = r.track;
      return NextResponse.json(
        {
          error: "The track changed on the server since this copy.",
          track: { id: t.id, name: t.name, definition: t.definition, version: t.version, isDefault: getSettings().defaultTrackId === t.id },
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ id, version: r.version });
  } catch (e) {
    if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

/** Deletes a track that has no sessions (same rule as the website): { ok }, 409 if it has sessions. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    deleteTrack(Number((await ctx.params).id));
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof TrackError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
