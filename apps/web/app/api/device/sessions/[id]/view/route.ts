import { NextResponse } from "next/server";
import { sessionByClientId } from "@/lib/ids";
import { deviceSessionView } from "@/lib/session-view";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** Everything the website's session page shows, as one JSON bundle for the app (server-api.md, "Session view"). `id` is the client id. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const id = sessionByClientId(d.user_id, (await ctx.params).id);
  const view = id ? deviceSessionView(d.user_id, id) : null;
  if (!view) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "private, no-store" } });
}
