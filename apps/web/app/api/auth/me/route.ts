import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ id: u.id, email: u.email, name: u.name, role: u.role, verified: u.email_verified_at != null });
}
