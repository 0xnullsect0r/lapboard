import { NextResponse } from "next/server";
import { internalGate, writeBody } from "@/lib/internal-admin";
import { dropHeld, releaseHeld } from "@/lib/mail";
import { clientIp } from "@/lib/ratelimit";
import { audit } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /internal/admin/mail/<release|drop> with {actor: {id, email}} → {count}: mail the hourly
 * cap held ("Mail abuse" in docs/spec/accounts.md) is sent after all (release) or never (drop).
 * Written to the audit log with the actor.
 */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const denied = internalGate(req);
  if (denied) return denied;
  const { action } = await ctx.params;
  if (action !== "release" && action !== "drop") return NextResponse.json({ error: "not found", code: "not_found" }, { status: 404 });
  const b = await writeBody(req, {});
  if (b instanceof NextResponse) return b;
  const count = action === "release" ? releaseHeld() : dropHeld();
  audit(`mail.held_${action}`, { actorExt: b.actor, detail: `${count} mail(s)`, ip: clientIp(req.headers) });
  return NextResponse.json({ count }, { headers: { "cache-control": "no-store" } });
}
