import { NextResponse } from "next/server";
import { safeDecode, sessionByClientId } from "@/lib/ids";
import { fileRow, MAX_CHUNK, setReceived } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { fileSize, rawPath, writeChunk } from "@/lib/storage";
import { uploaderFromRequest } from "@/lib/tokens";
import { checkChunk } from "@/lib/quota";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; kind: string }> };

/** `id` is the client id; the upload must be one the uploader's account started (else 404). */
async function target(req: Request, ctx: Ctx) {
  const who = await uploaderFromRequest(req);
  if (who instanceof NextResponse) return { err: who };
  const { id, kind } = await ctx.params;
  const cid = safeDecode(id);
  if (cid == null || !isSafeId(cid)) return { err: NextResponse.json({ error: "bad id" }, { status: 400 }) };
  const sid = sessionByClientId(who.uid, id);
  const row = sid ? fileRow(sid, kind) : undefined;
  if (!sid || !row || row.kind === "render") return { err: NextResponse.json({ error: "Start the upload first." }, { status: 404 }) };
  return { sid, kind, row, uid: who.uid };
}

/** How far this file got: resume from `received`. */
export async function GET(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if ("err" in t) return t.err;
  return NextResponse.json({ size: t.row.size, received: Math.min(t.row.received, fileSize(rawPath(t.sid, t.kind))) });
}

/** PUT ?offset=N with the next chunk as the raw body. Offsets must follow on from `received`. */
export async function PUT(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if ("err" in t) return t.err;
  const offset = Number(new URL(req.url).searchParams.get("offset") ?? "NaN");
  const p = rawPath(t.sid, t.kind);
  const have = Math.min(t.row.received, fileSize(p));
  if (!Number.isInteger(offset) || offset !== have) {
    return NextResponse.json({ error: "offset mismatch", received: have }, { status: 409 });
  }
  const room = Math.min(MAX_CHUNK, t.row.size - offset);
  // Quota or disk ran out mid-video: the phone stops sending it and calls /complete,
  // which marks the video dropped and processes the telemetry.
  const refused = checkChunk(t.uid, t.kind, room);
  if (refused) return NextResponse.json({ ...refused.body, received: have }, { status: refused.status });
  let wrote: number;
  try {
    wrote = await writeChunk(p, offset, req.body, room);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOSPC" || code === "EDQUOT") {
      return NextResponse.json({ error: "The server is out of disk space.", code: "disk", received: have }, { status: 507 });
    }
    if (e instanceof Error && e.message === "chunk too large") {
      return NextResponse.json({ error: "chunk too large", received: have }, { status: 413 });
    }
    console.error("upload chunk failed", t.sid, e);
    return NextResponse.json({ error: `Server could not save the chunk: ${e instanceof Error ? e.message : String(e)}`, received: have }, { status: 500 });
  }
  setReceived(t.sid, t.kind, offset + wrote);
  return NextResponse.json({ received: offset + wrote, size: t.row.size });
}
