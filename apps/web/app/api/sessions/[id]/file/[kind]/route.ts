import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { serveSessionFile } from "@/lib/session-edit";

export const runtime = "nodejs";

/** The overlay video (streams with seeking), or a download of any of the session's files. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const { id, kind } = await ctx.params;
  return serveSessionFile(req, decodeURIComponent(id), kind);
}
