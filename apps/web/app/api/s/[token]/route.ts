import { NextResponse } from "next/server";
import { NOINDEX, shareFromRoute } from "@/lib/share-http";
import { liveTarget } from "@/lib/shares";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What kind of link this is and, for live links, which drive it shows now (null: not live). */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const sh = shareFromRoute(req, (await ctx.params).token);
  if (sh instanceof NextResponse) return sh;
  const live = sh.kind === "live" || sh.kind === "live_always" ? liveTarget(sh) : undefined;
  return NextResponse.json({ kind: sh.kind, ...(live !== undefined ? { live } : {}) }, { headers: NOINDEX });
}
