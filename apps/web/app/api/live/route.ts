import { NextResponse } from "next/server";
import { listLive } from "@/lib/live";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

/** Live and recent (last 24 h) live sessions, active first. */
export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ live: listLive() });
}
