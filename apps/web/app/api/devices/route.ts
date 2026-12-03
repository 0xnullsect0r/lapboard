import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import { createPairCode, listDevices, revokeDevice } from "@/lib/tokens";

export const runtime = "nodejs";

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ devices: listDevices() });
}

/** New pairing code for the phone app. */
export async function POST(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Name the device." }, { status: 400 });
  return NextResponse.json(createPairCode(body.data.name));
}

export async function DELETE(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  revokeDevice(id);
  return NextResponse.json({ ok: true });
}
