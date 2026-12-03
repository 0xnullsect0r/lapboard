import { NextResponse } from "next/server";
import { activeJobs } from "@/lib/jobs";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const s = await requireSession();
  if (s instanceof NextResponse) return s;
  return NextResponse.json({ jobs: activeJobs() });
}
