import { NextResponse } from "next/server";
import { trackLine } from "@/lib/tracks";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * The recording screen's map: the decimated driven line of the track's best
 * lap with the sector of each point, and the sector times to colour against.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!deviceFromRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = Number((await ctx.params).id);
  const line = Number.isInteger(id) ? trackLine(id) : null;
  if (!line) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(line);
}
