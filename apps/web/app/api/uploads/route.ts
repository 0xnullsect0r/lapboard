import { NextResponse } from "next/server";
import { isSafeId } from "@/lib/names";
import { requireUser } from "@/lib/session";
import { uploadsBody } from "@/lib/upload-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Uploads in progress for the website's bars: every session still uploading, or `?session=<id>` for one. */
export async function GET(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = new URL(req.url).searchParams.get("session");
  if (id != null && !isSafeId(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  return NextResponse.json(uploadsBody(u.id, id ?? undefined), { headers: { "cache-control": "no-store" } });
}
