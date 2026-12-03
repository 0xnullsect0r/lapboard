import { NextResponse } from "next/server";
import { z } from "zod";
import { allowAttempt, clientKey } from "@/lib/user";
import { redeemPairCode } from "@/lib/tokens";

export const runtime = "nodejs";

/** The phone app trades a one-time pairing code (shown in Settings → Devices) for its own token. */
export async function POST(req: Request) {
  if (!allowAttempt(`pair:${clientKey(req)}`, 10)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const body = z.object({ code: z.string().min(4).max(20) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Enter the pairing code." }, { status: 400 });
  const r = redeemPairCode(body.data.code);
  if (!r) return NextResponse.json({ error: "That code is wrong or expired. Make a new one in Settings → Devices." }, { status: 401 });
  return NextResponse.json({ token: r.token, device: r.device.name });
}
