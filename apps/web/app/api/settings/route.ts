import { NextResponse } from "next/server";
import { z } from "zod";
import { getSettings, setSettings } from "@/lib/db";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

const Body = z
  .object({
    defaultTrackId: z.number().int().nullable(),
    defaultCarId: z.number().int().nullable(),
    units: z.enum(["imperial", "metric"]),
    sectorMargin: z.number().min(0).max(0.5),
    renderQuality: z.enum(["fast", "balanced", "high"]),
    autoRender: z.boolean(),
    keepRawVideo: z.boolean(),
    timezone: z.string().min(1).max(64).refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone."),
  })
  .partial();

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json(getSettings());
}

export async function POST(req: Request) {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings." }, { status: 400 });
  setSettings(body.data);
  return NextResponse.json(getSettings());
}
