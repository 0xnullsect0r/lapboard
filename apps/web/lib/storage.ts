import "server-only";
import { createReadStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { open, rename } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { dataDir } from "@/lib/db";
import { isSafeId } from "@/lib/names";

/** DATA_DIR/sessions/<id>/raw/<kind>.<ext> and DATA_DIR/sessions/<id>/render/overlay.mp4 */
export function sessionDir(id: string): string {
  if (!isSafeId(id)) throw new Error("unsafe session id");
  return path.join(dataDir(), "sessions", id);
}

const EXT: Record<string, string> = { csv: "csv", video: "mp4", tad: "tad", txt: "txt", sim: "lbsim" };

export function rawPath(id: string, kind: string): string {
  if (!(kind in EXT)) throw new Error("unknown kind");
  return path.join(sessionDir(id), "raw", `${kind}.${EXT[kind]}`);
}
export const renderPath = (id: string) => path.join(sessionDir(id), "render", "overlay.mp4");
export const relToData = (p: string) => path.relative(dataDir(), p);

export function fileSize(p: string): number {
  try {
    return statSync(p).size;
  } catch {
    return 0;
  }
}

/** Writes a request body at `offset`; returns the bytes written. Caps the body at `max`. */
export async function writeChunk(p: string, offset: number, body: ReadableStream<Uint8Array> | null, max: number): Promise<number> {
  if (!body) return 0;
  mkdirSync(path.dirname(p), { recursive: true });
  const fh = await open(p, existsSync(p) ? "r+" : "w");
  let pos = offset;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (pos + value.byteLength - offset > max) throw new Error("chunk too large");
      await fh.write(value, 0, value.byteLength, pos);
      pos += value.byteLength;
    }
    await fh.truncate(pos);
  } finally {
    await fh.close();
  }
  return pos - offset;
}

export const promote = (from: string, to: string) => rename(from, to);
export const removeTree = (p: string) => rmSync(p, { recursive: true, force: true });

/** Serves a file with Range support (video seeking). */
export function serveFile(req: Request, p: string, type: string, downloadName?: string): Response {
  const size = fileSize(p);
  if (!size) return new Response("not found", { status: 404 });
  const headers: Record<string, string> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=0, must-revalidate",
  };
  if (downloadName) headers["content-disposition"] = `attachment; filename="${downloadName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    const stream = Readable.toWeb(createReadStream(p, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  const stream = Readable.toWeb(createReadStream(p)) as ReadableStream;
  return new Response(stream, { status: 200, headers: { ...headers, "content-length": String(size) } });
}
