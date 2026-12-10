import { NextResponse } from "next/server";
import { relyingParty } from "@/lib/passkeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * WebAuthn Related Origin Requests: a browser asked to use the RP ID (lapboard.nullsect0r.dev)
 * from another origin fetches this from the RP ID's host and lets the origins listed here use
 * its passkeys. Served on every host (they are one instance); 404 when nothing is related.
 */
export function GET() {
  let related: string[] = [];
  try {
    related = relyingParty().related;
  } catch {
    // no PUBLIC_URL in production: passkeys are off
  }
  if (!related.length) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ origins: related }, { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" } });
}
