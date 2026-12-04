import { NextResponse } from "next/server";
import { getUserById } from "@/lib/users";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** The paired phone checks its token: its name, and the account it belongs to. */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const u = getUserById(d.user_id);
  return NextResponse.json({ device: d.name, server: "lapboard", account: { email: u?.email ?? "", name: u?.name ?? "", verified: d.verified } });
}
