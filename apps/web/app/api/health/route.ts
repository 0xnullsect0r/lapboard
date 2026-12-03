import { NextResponse } from "next/server";
import { one } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  one("SELECT 1");
  return NextResponse.json({ ok: true });
}
