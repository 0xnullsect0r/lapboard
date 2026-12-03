import { NextResponse } from "next/server";
import { one } from "@/lib/db";
import { isSafeId } from "@/lib/names";
import { requireSession } from "@/lib/session";
import { rawPath, renderPath, serveFile } from "@/lib/storage";

export const runtime = "nodejs";

/** The overlay video (streams with seeking), or a download of any of the session's files. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const { id: raw, kind } = await ctx.params;
  const id = decodeURIComponent(raw);
  if (!isSafeId(id)) return new Response("not found", { status: 404 });
  const title = one<{ title: string }>("SELECT title FROM sessions WHERE id = ?", id)?.title;
  if (!title) return new Response("not found", { status: 404 });
  const dl = new URL(req.url).searchParams.has("download");
  const base = `${id} ${title}`;
  switch (kind) {
    case "render":
      return serveFile(req, renderPath(id), "video/mp4", dl ? `${base} overlay.mp4` : undefined);
    case "video":
      return serveFile(req, rawPath(id, "video"), "video/mp4", dl ? `${base}.mp4` : undefined);
    case "csv":
      return serveFile(req, rawPath(id, "csv"), "text/csv", `${base}.csv`);
    case "tad":
      return serveFile(req, rawPath(id, "tad"), "application/octet-stream", `${base}.tad`);
    default:
      return new Response("not found", { status: 404 });
  }
}
