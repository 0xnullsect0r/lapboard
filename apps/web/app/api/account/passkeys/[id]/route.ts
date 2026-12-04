import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/auth-flow";
import { removePasskey, renamePasskey } from "@/lib/passkeys";
import { clientKey } from "@/lib/ratelimit";
import { issueSession, requireUser } from "@/lib/session";
import { audit, bumpEpoch, getUserById } from "@/lib/users";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ name: z.string().trim().min(1, "Give it a name.").max(60) });

/** Rename one of your passkeys. Another user's id is 404. */
export async function PATCH(req: Request, { params }: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid input.");
  if (!renamePasskey(u.id, id, parsed.data.name)) return jsonError("not found", 404);
  return NextResponse.json({ ok: true });
}

/** Remove a passkey: it stops working at once, and every other browser is signed out. */
export async function DELETE(req: Request, { params }: Ctx) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const { id } = await params;
  if (!removePasskey(u.id, id)) return jsonError("not found", 404);
  bumpEpoch(u.id);
  audit("auth.passkey_removed", { actor: u.id, target: u.id, ip: clientKey(req) });
  return issueSession(NextResponse.json({ ok: true }), getUserById(u.id)!);
}
