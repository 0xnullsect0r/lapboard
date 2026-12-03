import { NextResponse } from "next/server";
import { z } from "zod";
import { ChannelConfig, channelConfigs, saveChannels } from "@/lib/ingest";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ channels: channelConfigs() });
}

/** { channels: { "<CSV column>": { widget, label, ... } } } — releases renders waiting on these. */
export async function POST(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = z.object({ channels: z.record(z.string().min(1).max(120), ChannelConfig) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings." }, { status: 400 });
  saveChannels(body.data.channels);
  return NextResponse.json({ ok: true });
}
