import { NextResponse } from "next/server";
import { ownedSession } from "@/lib/ids";
import { requireUser } from "@/lib/session";
import { serveSessionFile } from "@/lib/session-edit";

export const runtime = "nodejs";

/** The overlay video (streams with seeking), or a download of any of the user's session's files. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const { id, kind } = await ctx.params;
  const sid = ownedSession(u.id, id);
  if (!sid) return new Response("not found", { status: 404 });
  return serveSessionFile(req, u.id, sid, kind);
}
