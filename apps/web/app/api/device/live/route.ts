import { NextResponse } from "next/server";
import { ingestBatch } from "@/lib/live";
import { LiveBatch, MAX_BATCH_BYTES } from "@/lib/live-shared";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** Reads at most `max` bytes of the body; null when it is longer. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > max) return null;
  if (!req.body) return "";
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
  return Buffer.concat(chunks).toString("utf8");
}

/** One live telemetry batch from the recording phone (docs/spec/live.md). Best effort: { ok: true }, or an error the app drops. */
export async function POST(req: Request) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const text = await readCapped(req, MAX_BATCH_BYTES);
  if (text == null) return NextResponse.json({ error: "batch too large" }, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const body = LiveBatch.safeParse(json);
  if (!body.success) {
    const i = body.error.issues[0];
    return NextResponse.json({ error: `${i?.path.join(".") || "body"}: ${i?.message ?? "invalid"}` }, { status: 400 });
  }
  const r = ingestBatch(body.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
