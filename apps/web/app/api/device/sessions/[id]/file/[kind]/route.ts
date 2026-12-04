import { NextResponse } from "next/server";
import { serveSessionFile } from "@/lib/session-edit";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** The overlay video (Range requests, for ExoPlayer) or any of the session's files, for the app. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, kind } = await ctx.params;
  return serveSessionFile(req, decodeURIComponent(id), kind);
}
