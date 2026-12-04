import { NextResponse } from "next/server";
import { exportZip } from "@/lib/account";
import { allowAttempt } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { audit } from "@/lib/users";

export const runtime = "nodejs";

/** "Export my data": a zip of the account's metadata (JSON) and original CSV logs. No video. */
export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  if (!allowAttempt(`export:${u.id}`, 10, 3600_000)) return NextResponse.json({ error: "Too many exports. Try again later." }, { status: 429 });
  audit("account.exported", { actor: u.id, target: u.id });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(exportZip(u.id), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="lapboard-export-${day}.zip"`,
      "cache-control": "no-store",
    },
  });
}
