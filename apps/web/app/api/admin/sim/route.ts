import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { setSimSettings, simSettings } from "@/lib/sim-settings";
import { audit } from "@/lib/users";

export const runtime = "nodejs";

const Body = z.object({
  videoEnabled: z.boolean().optional(),
  maxRenderHeight: z.union([z.literal(720), z.literal(1080)]).optional(),
  maxRenderFps: z.union([z.literal(30), z.literal(60)]).optional(),
  maxClips: z.number().int().min(1).max(20).optional(),
  autoThrottleQueue: z.number().int().min(0).max(100).optional(),
});

/** Admin → Health → Sim racing: site-wide sim video controls (docs/spec/sim.md, "Video storage and cost"). */
export async function POST(req: Request) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  setSimSettings(b.data);
  audit("admin.sim_settings", { actor: a.id, detail: JSON.stringify(b.data) });
  return NextResponse.json({ ok: true, settings: simSettings() });
}
