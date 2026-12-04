import { NextResponse } from "next/server";
import { StartBody, startUpload, UploadError } from "@/lib/ingest";
import { uploaderFromRequest } from "@/lib/tokens";
import { serverIdFor } from "@/lib/ids";
import { parseName } from "@/lib/names";
import { checkUploadStart } from "@/lib/quota";

export const runtime = "nodejs";

/**
 * Start or resume an upload: { name: "<TrackAddict base name>", files: [{ name, size }] }.
 * The phone (its token) or the signed-in browser; the account's email must be confirmed.
 * `session` in the answer is the client id the chunk and complete URLs use.
 * 507 {error, code: "quota" | "disk"} when a declared video doesn't fit the account's
 * quota or the server's disk; nothing is started, and the same body without the video
 * then succeeds (telemetry is refused for quota only past the quota + 1 GB). 429 {code:
 * "uploads"} with five uploads already open, 507 {code: "disk"} when the disk is short.
 */
export async function POST(req: Request) {
  const who = await uploaderFromRequest(req);
  if (who instanceof NextResponse) return who;
  const body = StartBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid upload." }, { status: 400 });
  const refused = checkUploadStart(who.uid, serverIdFor(who.uid, parseName(body.data.name).id), body.data.files);
  if (refused) return NextResponse.json(refused.body, { status: refused.status });
  try {
    const { id: _server, ...out } = startUpload(who.uid, body.data, who.source);
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof UploadError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
