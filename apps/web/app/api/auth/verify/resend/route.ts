import { NextResponse } from "next/server";
import { publicUrl, queueMail, verifyMail } from "@/lib/mail";
import { allowAttempt } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";
import { issueEmailToken } from "@/lib/users";

export const runtime = "nodejs";

/** The "Resend" on the unverified banner: a fresh confirmation link (the old one stops working). 3 per hour. */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  if (u.email_verified_at != null) return NextResponse.json({ ok: true, verified: true });
  if (!allowAttempt(`verify-resend:${u.id}`, 3, 3600_000)) return NextResponse.json({ error: "Sent three already this hour. Check your spam folder, or try later." }, { status: 429 });
  const token = issueEmailToken(u.id, "verify");
  queueMail(verifyMail(u.email, `${publicUrl(req)}/verify?token=${token}`), "verify");
  return NextResponse.json({ ok: true });
}
