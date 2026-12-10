import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, adminMarkVerified, adminUser, deleteUser, reset2fa, setDisabled } from "@/lib/admin";
import { internalGate, iso, notFound, posInt, writeBody } from "@/lib/internal-admin";
import { clientIp } from "@/lib/ratelimit";
import { getUserById } from "@/lib/users";
import { issueViewAs } from "@/lib/view-as";
import { PublicUrlError } from "@/lib/mail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const done = () => new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });

function fail(e: unknown) {
  if (e instanceof AdminError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  if (e instanceof PublicUrlError) return NextResponse.json({ error: e.message, code: "public_url" }, { status: 503 });
  throw e;
}

/**
 * POST /internal/admin/users/:id/<action> with {actor: {id, email}, …}:
 * - disable {disabled: true|false} → 204
 * - delete → 204 (the account, its files and everything in it)
 * - verify-email → 204
 * - reset-2fa → 204 (TOTP, passkeys and recovery codes cleared)
 * - view-as → {url, expiresAt}: a single-use link that works for 60 seconds
 * Refusals: {error, code}. Every one is written to Lapboard's audit log with the actor.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; action: string }> }) {
  const denied = internalGate(req);
  if (denied) return denied;
  const p = await ctx.params;
  const id = posInt(p.id);
  if (id == null || !adminUser(id)) return notFound();
  const ip = clientIp(req.headers);
  try {
    switch (p.action) {
      case "disable": {
        const b = await writeBody(req, { disabled: z.boolean() });
        if (b instanceof NextResponse) return b;
        setDisabled({ ext: b.actor }, id, b.data.disabled, ip);
        return done();
      }
      case "delete": {
        const b = await writeBody(req, {});
        if (b instanceof NextResponse) return b;
        deleteUser({ ext: b.actor }, id, getUserById(id)!.email, ip);
        return done();
      }
      case "verify-email": {
        const b = await writeBody(req, {});
        if (b instanceof NextResponse) return b;
        adminMarkVerified({ ext: b.actor }, id, ip);
        return done();
      }
      case "reset-2fa": {
        const b = await writeBody(req, {});
        if (b instanceof NextResponse) return b;
        reset2fa({ ext: b.actor }, id, ip);
        return done();
      }
      case "view-as": {
        const b = await writeBody(req, {});
        if (b instanceof NextResponse) return b;
        const v = await issueViewAs(id, b.actor, ip);
        return NextResponse.json({ url: v.url, expiresAt: iso(v.expiresAt) }, { headers: { "cache-control": "no-store" } });
      }
      default:
        return notFound();
    }
  } catch (e) {
    return fail(e);
  }
}
