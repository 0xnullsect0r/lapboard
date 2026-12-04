import { NextResponse } from "next/server";
import { clientIdOf } from "@/lib/ids";
import { trackLine } from "@/lib/tracks";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * The recording screen's map: the decimated driven line of the track's best
 * lap with the sector of each point, and the sector times to colour against.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const id = Number((await ctx.params).id);
  const line = Number.isInteger(id) ? trackLine(d.user_id, id) : null;
  if (!line) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ...line, sessionId: line.sessionId != null ? (clientIdOf(d.user_id, line.sessionId) ?? line.sessionId) : null });
}
