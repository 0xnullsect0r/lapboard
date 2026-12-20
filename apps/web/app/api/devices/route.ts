import { NextResponse } from "next/server";
import { z } from "zod";
import { ReauthFields, reauthWith } from "@/lib/auth-flow";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { requireUser, requireVerifiedUser, sessionAgeSec } from "@/lib/session";
import { createPairCode, listDevices, revokeDevice } from "@/lib/tokens";
import { audit } from "@/lib/users";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ devices: listDevices(u.id) });
}

/** A pairing code without re-entering the password only this soon after signing in. */
const PAIR_FRESH_SEC = 15 * 60;

/**
 * New pairing code for the user's phone. Needs a confirmed email (403 otherwise); 10 per
 * hour. A phone token outlives cookies, so a browser signed in more than 15 minutes ago
 * must re-authenticate (password, plus a second factor when the account has one):
 * without it the answer is 403 {code: "reauth_required"}.
 */
export async function POST(req: Request) {
  const u = await requireVerifiedUser();
  if (u instanceof NextResponse) return u;
  if (!allowAttempt(`paircode:${u.id}`, 10, 3600_000)) return NextResponse.json({ error: "Too many pairing codes this hour. Try again later." }, { status: 429 });
  const body = z.object({ name: z.string().trim().min(1).max(80), kind: z.enum(["phone", "sim"]).optional(), ...ReauthFields }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Name the device." }, { status: 400 });
  if ((await sessionAgeSec()) > PAIR_FRESH_SEC) {
    if (!body.data.password) {
      return NextResponse.json({ error: `Enter your password to pair a ${body.data.kind === "sim" ? "sim PC" : "phone"} (you signed in more than 15 minutes ago).`, code: "reauth_required" }, { status: 403 });
    }
    const denied = await reauthWith(req, u, body.data, clientKey(req), "pair code");
    if (denied) return denied;
  }
  audit("device.pair_code", { actor: u.id, target: u.id, detail: body.data.name, ip: clientKey(req) });
  return NextResponse.json(createPairCode(u.id, body.data.name, body.data.kind ?? "phone"));
}

export async function DELETE(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  if (!revokeDevice(u.id, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  audit("device.revoked", { actor: u.id, target: u.id, detail: `device ${id}` });
  return NextResponse.json({ ok: true });
}
