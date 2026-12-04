import { NextResponse } from "next/server";
import { publicUrl } from "@/lib/mail";
import { CreateBody, createShareResponse } from "@/lib/share-http";
import { listShares, publicShare } from "@/lib/shares";
import { requireUser, requireVerifiedUser } from "@/lib/session";

export const runtime = "nodejs";

/** The signed-in user's share links (never their tokens: those are shown once, when made). */
export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ shares: listShares(u.id).map((s) => publicShare(s)) });
}

/**
 * Makes a share link (docs/spec/accounts.md, "Sharing"). Targets are website (server) ids:
 * lap "<session id>:<lap no>", session id, track id, live id, "" for profile / live_always.
 * → {id, url, path, qr (SVG data URL), share}; 404 when the target isn't the user's.
 */
export async function POST(req: Request) {
  const u = await requireVerifiedUser();
  if (u instanceof NextResponse) return u;
  const p = CreateBody.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  return createShareResponse(u.id, { ...p.data, target: String(p.data.target) }, publicUrl(req));
}
