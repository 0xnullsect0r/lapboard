import { NextResponse } from "next/server";
import { z } from "zod";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { UNVERIFIED_MESSAGE } from "@/lib/session";
import { redeemPairCode } from "@/lib/tokens";

export const runtime = "nodejs";

/** The phone app trades a one-time pairing code (made on the website by a signed-in, verified user) for its own token. */
export async function POST(req: Request) {
  if (!allowAttempt(`pair:${clientKey(req)}`, 10)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const body = z.object({ code: z.string().min(4).max(20) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Enter the pairing code." }, { status: 400 });
  const r = redeemPairCode(body.data.code);
  if (r === "unverified") return NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });
  if (!r) return NextResponse.json({ error: "That code is wrong or expired. Make a new one on the website under Settings → Devices." }, { status: 401 });
  return NextResponse.json({ token: r.token, device: r.device.name, kind: r.device.kind ?? "phone" });
}
