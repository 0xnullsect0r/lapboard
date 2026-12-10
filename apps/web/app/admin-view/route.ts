import { NextResponse } from "next/server";
import { signSession, sessionCookie, VIEW_AS_TTL_SEC } from "@/lib/jwt";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { audit, getUserById, sessionSalt } from "@/lib/users";
import { peekViewAs, redeemViewAs } from "@/lib/view-as";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REASONS: Record<string, string> = {
  invalid: "This view-as link isn't valid.",
  expired: "This view-as link has expired. Links work for 60 seconds; ask the admin for a new one.",
  used: "This view-as link has already been used. Each link works once; ask the admin for a new one.",
  account: "The account this link is for no longer exists or is disabled.",
  "cross-site": "This view-as link has to be opened from its own page.",
};

const HEADERS = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)} · Lapboard</title></head><body>${body}</body></html>`;

function refuse(reason: string, status = 403): Response {
  const text = REASONS[reason] ?? REASONS.invalid;
  return new Response(page("View as: refused", `<h1>View as: refused</h1><p>${esc(text)}</p><p><a href="/">Lapboard</a></p>`), { status, headers: HEADERS });
}

const token = (v: FormDataEntryValue | string | null) => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);

/**
 * GET /admin-view?t=…: the link from the unified admin (lib/view-as.ts). Only checks the token
 * and shows one button; nothing is spent, so a mail or chat link scanner fetching the URL can't
 * use it up. A link that is already used, expired or forged gets the plain refusal page.
 */
export async function GET(req: Request) {
  if (!allowAttempt(`view-as:${clientKey(req)}`, 30)) return refuse("invalid", 429);
  const t = token(new URL(req.url).searchParams.get("t"));
  if (!t) return refuse("invalid");
  const r = await peekViewAs(t);
  if (!r.ok) return refuse(r.reason, r.reason === "invalid" ? 403 : 410);
  const body = `<h1>View as ${esc(r.email)}</h1>
<p>${esc(r.actor.email)} asked to look at this Lapboard account. The view is read-only, lasts 30 minutes, and is recorded in the audit log.</p>
<form method="post" action="/admin-view"><input type="hidden" name="t" value="${esc(t)}"><button type="submit">Open the account read-only</button></form>`;
  return new Response(page(`View as ${r.email}`, body), { status: 200, headers: HEADERS });
}

/**
 * POST /admin-view (the button above, t in the form): spends the token and signs this browser in
 * as the account in a read-only view-as session, then goes to the board. Same-origin only.
 * Redemption and refusals are audited.
 */
export async function POST(req: Request) {
  const ip = clientKey(req);
  if (!allowAttempt(`view-as:${ip}`, 30)) return refuse("invalid", 429);
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin && origin !== "null") {
    let same = false;
    try {
      same = new URL(origin).host === host;
    } catch {
      same = false;
    }
    if (!same) return refuse("cross-site");
  }
  const form = await req.formData().catch(() => null);
  const t = token(form?.get("t") ?? null);
  if (!t) return refuse("invalid");
  const r = await redeemViewAs(t);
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
