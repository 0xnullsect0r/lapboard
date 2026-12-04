import { NextResponse } from "next/server";
import { activeJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ jobs: activeJobs(u.id) });
}
