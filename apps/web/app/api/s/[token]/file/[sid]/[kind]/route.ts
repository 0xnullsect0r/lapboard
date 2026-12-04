import { NextResponse } from "next/server";
import { safeDecode } from "@/lib/ids";
import { noindex, notFound, shareFromRoute } from "@/lib/share-http";
import { sessionInScope } from "@/lib/shares";
import { serveSessionFile } from "@/lib/session-edit";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ token: string; sid: string; kind: string }> };

/**
 * A share link's videos: the overlay render (to watch: options.video; as a download:
 * options.download) and the original phone video (options.download only), for a session the
 * link covers. Nothing else (no CSV, no other session): 404.
 */
export async function GET(req: Request, ctx: Ctx) {
  const p = await ctx.params;
  const sh = shareFromRoute(req, p.token);
  if (sh instanceof NextResponse) return sh;
  const sid = safeDecode(p.sid) ?? "";
  if (!sessionInScope(sh, sid)) return notFound();
  const dl = new URL(req.url).searchParams.has("download");
  const ok = p.kind === "render" ? (dl ? sh.options.download : sh.options.video || sh.options.download) : p.kind === "video" ? sh.options.download : false;
  if (!ok) return notFound();
  return noindex(serveSessionFile(req, sh.user_id, sid, p.kind));
}
