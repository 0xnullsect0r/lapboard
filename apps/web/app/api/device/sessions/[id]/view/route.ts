import { NextResponse } from "next/server";
import { existingSession } from "@/lib/session-edit";
import { deviceSessionView } from "@/lib/session-view";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** Everything the website's session page shows, as one JSON bundle for the app (server-api.md, "Session view"). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = existingSession((await ctx.params).id);
  const view = id ? deviceSessionView(id) : null;
  if (!view) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "private, no-store" } });
}
