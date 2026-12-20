import { isSafeId } from "@/lib/names";
import { rawPath, serveFile } from "@/lib/storage";
import { isWorker } from "@/lib/tokens";

export const runtime = "nodejs";

/** Raw files for workers that don't share the data volume. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  if (!isWorker(req)) return new Response("unauthorized", { status: 401 });
  const { id, kind } = await ctx.params;
  const sid = decodeURIComponent(id);
  if (!isSafeId(sid) || !["csv", "video", "tad", "txt", "sim"].includes(kind)) return new Response("not found", { status: 404 });
  return serveFile(req, rawPath(sid, kind), "application/octet-stream");
}
