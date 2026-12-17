import "server-only";
import { NextResponse } from "next/server";
import { checkPow, POW_MESSAGE } from "@/lib/pow";
import { allowAttempt, clientIp, clientKey } from "@/lib/ratelimit";
import { isTorExit, TOR_MESSAGE } from "@/lib/tor";
import { audit } from "@/lib/users";

/**
 * The gate in front of the two logged-out forms that send mail (sign-up and "forgot
 * password"): docs/spec/accounts.md, "Mail abuse". In order: no Tor exits; per client
 * address, `perHour` and `perDay` tries; a solved proof-of-work challenge. Returns the
 * refusal, or null to go on. Refusals are about the request, never about the address
 * typed in, so they tell nobody whether an account exists.
 */
export async function mailFormGate(
  req: Request,
  purpose: "signup" | "forgot",
  body: { pow?: unknown; nonce?: unknown } | null,
  perHour: number,
  perDay: number,
): Promise<NextResponse | null> {
  const ip = clientIp(req.headers);
  if (await isTorExit(ip)) {
    if (allowAttempt(`audit-tor:${ip}`, 1, 3600_000)) audit(`abuse.${purpose}_tor`, { ip });
    return NextResponse.json({ error: TOR_MESSAGE }, { status: 403 });
  }
  const key = clientKey(req);
  if (!allowAttempt(`${purpose}:${key}`, perHour, 3600_000) || !allowAttempt(`${purpose}-day:${key}`, perDay, 86_400_000))
    return NextResponse.json({ error: "Too many tries from here. Try again later." }, { status: 429 });
  if (!checkPow(purpose, body?.pow, body?.nonce)) {
    if (allowAttempt(`audit-pow:${key}`, 1, 3600_000)) audit(`abuse.${purpose}_pow`, { ip });
    return NextResponse.json({ error: POW_MESSAGE }, { status: 400 });
  }
  return null;
}
