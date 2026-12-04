import { NextResponse } from "next/server";
import { cookieFrom } from "@/lib/auth-flow";
import { SESSION_COOKIE, sessionCookie, verifySession } from "@/lib/jwt";
import { revokeSessionId } from "@/lib/users";

export const runtime = "nodejs";

/**
 * Signs this browser out. The cookie is cleared and its id (jti) recorded in
 * revoked_sessions until it would have expired, so a copy of it (another tab,
 * a stolen cookie) stops working too. Other browsers stay signed in.
 * Form posts get a redirect to /login; fetch callers get JSON.
 * The Location is relative: behind a proxy, req.url is the container's address.
 */
export async function POST(req: Request) {
  const c = await verifySession(cookieFrom(req, SESSION_COOKIE));
  if (c) revokeSessionId(c.jti, c.exp);
  const wantsJson = req.headers.get("accept")?.includes("application/json");
  const res = wantsJson ? NextResponse.json({ ok: true }) : new NextResponse(null, { status: 303, headers: { Location: "/login" } });
  res.cookies.set(sessionCookie("", 0));
  return res;
}
