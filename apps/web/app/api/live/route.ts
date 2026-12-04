import { NextResponse } from "next/server";
import { listLive } from "@/lib/live";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

/** The user's live and recent (last 24 h) live sessions, active first. */
export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ live: listLive(u.id) });
}
