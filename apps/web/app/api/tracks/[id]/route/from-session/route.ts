import { NextResponse } from "next/server";
import { readJson, routeFail, trackIdOf } from "@/lib/route-http";
import { routeFromSession } from "@/lib/route-store";
import { FromSessionBody } from "@/lib/routes";
import { requireSession } from "@/lib/session";
import { issueText } from "@/lib/trackdef";

export const runtime = "nodejs";

/** { sessionId, lap } → the route from that lap's driven line (smoothed, resampled), source "lap": { route }. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = FromSessionBody.safeParse(await readJson(req, 64 * 1024));
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    return NextResponse.json({ route: routeFromSession(await trackIdOf(ctx), body.data.sessionId, body.data.lap) });
  } catch (e) {
    return routeFail(e);
  }
}
