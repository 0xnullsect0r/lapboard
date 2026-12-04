import { NextResponse } from "next/server";
import { StartBody, startUpload, UploadError } from "@/lib/ingest";
import { uploaderFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * Start or resume an upload: { name: "<TrackAddict base name>", files: [{ name, size }] }.
 * The phone (its token) or the signed-in browser; the account's email must be confirmed.
 * `session` in the answer is the client id the chunk and complete URLs use.
 */
export async function POST(req: Request) {
  const who = await uploaderFromRequest(req);
  if (who instanceof NextResponse) return who;
  const body = StartBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid upload." }, { status: 400 });
  try {
    const { id: _server, ...out } = startUpload(who.uid, body.data, who.source);
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof UploadError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
