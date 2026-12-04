import { NextResponse } from "next/server";
import { fileRow, MAX_CHUNK, setReceived } from "@/lib/ingest";
import { isSafeId } from "@/lib/names";
import { fileSize, rawPath, writeChunk } from "@/lib/storage";
import { uploaderFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; kind: string }> };

async function target(req: Request, ctx: Ctx) {
  if (!(await uploaderFromRequest(req))) return { err: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const { id, kind } = await ctx.params;
  const sid = decodeURIComponent(id);
  if (!isSafeId(sid)) return { err: NextResponse.json({ error: "bad id" }, { status: 400 }) };
  const row = fileRow(sid, kind);
  if (!row || row.kind === "render") return { err: NextResponse.json({ error: "Start the upload first." }, { status: 404 }) };
  return { sid, kind, row };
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
  let wrote: number;
  try {
    wrote = await writeChunk(p, offset, req.body, room);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOSPC" || code === "EDQUOT") {
      return NextResponse.json({ error: "The server is out of disk space.", received: have }, { status: 507 });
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
