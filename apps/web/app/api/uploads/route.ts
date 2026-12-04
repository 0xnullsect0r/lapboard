import { NextResponse } from "next/server";
import { isSafeId } from "@/lib/names";
import { requireSession } from "@/lib/session";
import { uploadsBody } from "@/lib/upload-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Uploads in progress for the website's bars: every session still uploading, or `?session=<id>` for one. */
export async function GET(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = new URL(req.url).searchParams.get("session");
  if (id != null && !isSafeId(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  return NextResponse.json(uploadsBody(id ?? undefined), { headers: { "cache-control": "no-store" } });
}
