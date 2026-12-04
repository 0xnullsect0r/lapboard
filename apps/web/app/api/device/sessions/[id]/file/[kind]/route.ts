import { NextResponse } from "next/server";
import { sessionByClientId } from "@/lib/ids";
import { serveSessionFile } from "@/lib/session-edit";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** The overlay video (Range requests, for ExoPlayer) or any of the session's files, for the app. `id` is the client id. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const { id, kind } = await ctx.params;
  const sid = sessionByClientId(d.user_id, id);
  if (!sid) return new Response("not found", { status: 404 });
  return serveSessionFile(req, d.user_id, sid, kind);
}
