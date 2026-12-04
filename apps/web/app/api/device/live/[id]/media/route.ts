import { NextResponse } from "next/server";
import { ingestMedia, MAX_MEDIA_BYTES, parseMeta } from "@/lib/live-media";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Reads at most `max` bytes of the body; null when it is longer. */
async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > max) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * One piece of the phone's live fMP4 stream (docs/spec/live.md): ?kind=init&epoch&codecs&quality
 * or ?kind=frag&epoch&seq&dur, the body being the bytes. Best effort; 409 asks for the init again.
 */
export async function POST(req: Request, ctx: Ctx) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = decodeURIComponent((await ctx.params).id);
  const meta = parseMeta(new URL(req.url).searchParams);
  if (typeof meta === "string") return NextResponse.json({ error: meta }, { status: 400 });
  const data = await readCapped(req, MAX_MEDIA_BYTES);
  if (data == null) return NextResponse.json({ error: "too large" }, { status: 413 });
  const r = ingestMedia(id, meta, data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
