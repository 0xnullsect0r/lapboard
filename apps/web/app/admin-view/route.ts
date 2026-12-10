import { NextResponse } from "next/server";
import { signSession, sessionCookie, VIEW_AS_TTL_SEC } from "@/lib/jwt";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { audit, getUserById, sessionSalt } from "@/lib/users";
import { redeemViewAs } from "@/lib/view-as";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REASONS: Record<string, string> = {
  invalid: "This view-as link isn't valid.",
  expired: "This view-as link has expired. Links work for 60 seconds; ask the admin for a new one.",
  used: "This view-as link has already been used. Each link works once; ask the admin for a new one.",
  account: "The account this link is for no longer exists or is disabled.",
};

function refuse(reason: string, status = 403): Response {
  const text = REASONS[reason] ?? REASONS.invalid;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>View as: refused · Lapboard</title></head><body><h1>View as: refused</h1><p>${text}</p><p><a href="/">Lapboard</a></p></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
}

/**
 * GET /admin-view?t=…: redeems a view-as link from the unified admin (lib/view-as.ts). Signs
 * this browser in as the account in a read-only view-as session and goes to the board; a
 * replayed, expired or forged link gets a plain refusal page. Redemption is audited.
 */
export async function GET(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`view-as:${ip}`, 20)) return refuse("invalid", 429);
  const token = new URL(req.url).searchParams.get("t") ?? "";
  if (!token || token.length > 4096) return refuse("invalid");
  const r = await redeemViewAs(token);
  if (!r.ok) {
    audit("admin.view_as_refused", { detail: r.reason, ip });
    return refuse(r.reason, r.reason === "invalid" ? 403 : 410);
  }
  const u = getUserById(r.userId)!;
  const ss = sessionSalt(u.id)!;
  audit("admin.view_as_start", { actorExt: r.actor, target: u.id, detail: "view-as session started (read-only, 30 min)", ip });
  const res = new NextResponse(null, { status: 303, headers: { Location: "/", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  res.cookies.set(sessionCookie(await signSession({ uid: u.id, adm: false, ep: u.epoch, ss, va: r.actor }), VIEW_AS_TTL_SEC));
  return res;
}
