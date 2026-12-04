import { NextResponse } from "next/server";
import { z } from "zod";
import { allowAttempt } from "@/lib/ratelimit";
import { requireUser, requireVerifiedUser } from "@/lib/session";
import { createPairCode, listDevices, revokeDevice } from "@/lib/tokens";
import { audit } from "@/lib/users";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ devices: listDevices(u.id) });
}

/** New pairing code for the user's phone. Needs a confirmed email (403 otherwise); 10 per hour. */
export async function POST(req: Request) {
  const u = await requireVerifiedUser();
  if (u instanceof NextResponse) return u;
  if (!allowAttempt(`paircode:${u.id}`, 10, 3600_000)) return NextResponse.json({ error: "Too many pairing codes this hour. Try again later." }, { status: 429 });
  const body = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Name the device." }, { status: 400 });
  return NextResponse.json(createPairCode(u.id, body.data.name));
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
