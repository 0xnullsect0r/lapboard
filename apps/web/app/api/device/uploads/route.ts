import { NextResponse } from "next/server";
import { StartBody, startUpload, UploadError } from "@/lib/ingest";
import { uploaderFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

/** Start or resume an upload: { name: "<TrackAddict base name>", files: [{ name, size }] }. */
export async function POST(req: Request) {
  const who = await uploaderFromRequest(req);
  if (!who) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = StartBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid upload." }, { status: 400 });
  try {
    return NextResponse.json(startUpload(body.data, who));
  } catch (e) {
    if (e instanceof UploadError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
