import { NextResponse } from "next/server";
import { z } from "zod";
import { getSettings, setSettings } from "@/lib/db";
import { ownsCar, ownsTrack } from "@/lib/ids";
import { requireUser } from "@/lib/session";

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
    simUpload: z.enum(["best", "all", "none"]),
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
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json(getSettings(u.id));
}

export async function POST(req: Request) {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings." }, { status: 400 });
  const d = body.data;
  // Default track and car must be the user's own.
  if (d.defaultTrackId != null && !ownsTrack(u.id, d.defaultTrackId)) return NextResponse.json({ error: "No such track." }, { status: 400 });
  if (d.defaultCarId != null && !ownsCar(u.id, d.defaultCarId)) return NextResponse.json({ error: "No such car." }, { status: 400 });
  setSettings(u.id, d);
  return NextResponse.json(getSettings(u.id));
}
