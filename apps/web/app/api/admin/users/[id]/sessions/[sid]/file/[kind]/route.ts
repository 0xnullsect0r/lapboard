import { NextResponse } from "next/server";
import { ownedSession } from "@/lib/ids";
import { requireAdmin } from "@/lib/session";
import { serveSessionFile } from "@/lib/session-edit";

export const runtime = "nodejs";

/**
 * Admin "view as": the overlay video of a user's session, for the read-only session page
 * (the page view itself is audited). Overlay only, no downloads; GET only.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; sid: string; kind: string }> }) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const { id, sid, kind } = await ctx.params;
  const uid = Number(id);
  if (!Number.isInteger(uid) || kind !== "render") return new Response("not found", { status: 404 });
  const s = ownedSession(uid, sid);
  if (!s) return new Response("not found", { status: 404 });
  const url = new URL(req.url);
  url.searchParams.delete("download");
  return serveSessionFile(new Request(url, { headers: req.headers }), uid, s, "render");
}
