import { NextResponse } from "next/server";
import { deviceFromRequest } from "@/lib/tokens";

export const runtime = "nodejs";

export function GET(req: Request) {
  const d = deviceFromRequest(req);
  if (!d) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ device: d.name, server: "lapboard" });
}
