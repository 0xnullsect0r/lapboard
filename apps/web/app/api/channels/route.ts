import { NextResponse } from "next/server";
import { z } from "zod";
import { ChannelConfig, channelConfigs, saveChannels } from "@/lib/ingest";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ channels: channelConfigs(u.id) });
}

/** { channels: { "<CSV column>": { widget, label, ... } } } — releases the user's renders waiting on these. */
export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const body = z.object({ channels: z.record(z.string().min(1).max(120), ChannelConfig) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings." }, { status: 400 });
  saveChannels(u.id, body.data.channels);
  return NextResponse.json({ ok: true });
}
