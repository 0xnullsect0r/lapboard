import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, adminMarkVerified, adminUser, clientIp, deleteUser, reset2fa, resendVerification, setDisabled, setQuota } from "@/lib/admin";
import { GB } from "@/lib/quota";
import { requireAdmin } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

async function target(ctx: Ctx) {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && adminUser(id) ? id : null;
}

function fail(e: unknown) {
  if (e instanceof AdminError) return NextResponse.json({ error: e.message }, { status: e.status });
  throw e;
}

export async function GET(_req: Request, ctx: Ctx) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const id = await target(ctx);
  if (id == null) return notFound();
  return NextResponse.json(adminUser(id), { headers: { "cache-control": "no-store" } });
}

const Patch = z.union([z.object({ quotaGB: z.number().min(0).max(102400) }), z.object({ quotaBytes: z.number().int().min(0) })]);

/** Change the user's storage quota: {quotaGB} or {quotaBytes}. */
export async function PATCH(req: Request, ctx: Ctx) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const id = await target(ctx);
  if (id == null) return notFound();
  const body = Patch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Give a quota in GB." }, { status: 400 });
  const bytes = "quotaGB" in body.data ? Math.round(body.data.quotaGB * GB) : body.data.quotaBytes;
  try {
    setQuota(a.id, id, bytes, clientIp(req));
  } catch (e) {
    return fail(e);
  }
  return NextResponse.json({ ok: true, quota: bytes });
}

const Action = z.object({ action: z.enum(["disable", "enable", "resend_verification", "mark_verified", "reset_2fa"]) });

export async function POST(req: Request, ctx: Ctx) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const id = await target(ctx);
  if (id == null) return notFound();
  const body = Action.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  const ip = clientIp(req);
  try {
    switch (body.data.action) {
      case "disable":
        setDisabled(a.id, id, true, ip);
        break;
      case "enable":
        setDisabled(a.id, id, false, ip);
        break;
      case "resend_verification":
        resendVerification(a.id, id, req, ip);
        break;
      case "mark_verified":
        adminMarkVerified(a.id, id, ip);
        break;
      case "reset_2fa":
        reset2fa(a.id, id, ip);
        break;
    }
  } catch (e) {
    return fail(e);
  }
  return NextResponse.json({ ok: true });
}

/** Delete the account and everything in it. Body {confirm: "<the account's email>"}. */
export async function DELETE(req: Request, ctx: Ctx) {
  const a = await requireAdmin();
  if (a instanceof NextResponse) return a;
  const id = await target(ctx);
  if (id == null) return notFound();
  const body = z.object({ confirm: z.string().max(254) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Type the account's email address to confirm." }, { status: 400 });
  try {
    deleteUser(a.id, id, body.data.confirm, clientIp(req));
  } catch (e) {
    return fail(e);
  }
  return NextResponse.json({ ok: true, redirect: "/admin" });
}
