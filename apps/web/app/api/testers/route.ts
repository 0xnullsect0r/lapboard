import { NextResponse } from "next/server";
import { adminToken } from "@/lib/internal-admin";
import { allowAttempt, clientIp, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Largest sign-up body accepted (JSON). */
export const MAX_BODY = 8 * 1024;
const TIMEOUT_MS = 5000;

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The shared tester system on the main site's API, reached on the private network. */
const upstream = () => `${(process.env.ARI_API_INTERNAL?.trim() || "http://api:8082").replace(/\/+$/, "")}/internal/projects/lapboard/testers`;

/** The body as text, or null when it is larger than MAX_BODY (read no further than that). */
async function readCapped(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/**
 * POST /api/testers: the closed-test sign-up on /test and /app (the shared TesterForm). The JSON
 * body (at most 8 KB) goes unchanged to the main site's tester system
 * (ARI_API_INTERNAL/internal/projects/lapboard/testers, default http://api:8082) with the
 * shared LAPBOARD_ADMIN_TOKEN and the visitor's address (X-Client-IP, as lib/ratelimit works it
 * out); its status and JSON come back as they are. That system validates, rate-limits and sends
 * the confirmation mail; nothing is stored here. 502 {code: "upstream"} when it can't be reached
 * within 5 seconds.
 */
export async function POST(req: Request) {
  if (!allowAttempt(`testers:${clientKey(req)}`, 30, 10 * 60_000)) {
    return json({ error: "Too many tries from here. Wait a few minutes and send it again.", code: "rate_limited" }, 429);
  }
  const text = await readCapped(req);
  if (text == null) return json({ error: "That is too much to send.", code: "too_large" }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return json({ error: "Send the form as JSON.", code: "bad_request" }, 400);
  const token = adminToken();
  if (!token) return json({ error: "The sign-up service is not set up on this server.", code: "not_configured" }, 503);
  let res: Response;
  let body: string;
  try {
    res = await fetch(upstream(), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Client-IP": clientIp(req.headers) },
      body: text,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
      cache: "no-store",
    });
    body = await res.text();
  } catch {
    return json({ error: "The sign-up service is not reachable right now.", code: "upstream" }, 502);
  }
  return new Response(body, { status: res.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
