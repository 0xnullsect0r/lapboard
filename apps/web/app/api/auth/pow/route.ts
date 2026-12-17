import { NextResponse } from "next/server";
import { issueChallenge } from "@/lib/pow";
import { allowAttempt, clientIp, clientKey } from "@/lib/ratelimit";
import { isTorExit, TOR_MESSAGE } from "@/lib/tor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A proof-of-work challenge for the sign-up or forgot-password form (lib/pow.ts). 30 per hour per client. */
export async function GET(req: Request) {
  const purpose = new URL(req.url).searchParams.get("for") === "forgot" ? "forgot" : "signup";
  if (await isTorExit(clientIp(req.headers))) return NextResponse.json({ error: TOR_MESSAGE }, { status: 403 });
  if (!allowAttempt(`pow:${clientKey(req)}`, 30, 3600_000)) return NextResponse.json({ error: "Too many tries from here. Try again later." }, { status: 429 });
  return NextResponse.json(issueChallenge(purpose), { headers: { "cache-control": "no-store" } });
}
