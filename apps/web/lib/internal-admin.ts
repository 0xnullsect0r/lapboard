import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { ExtActor } from "@/lib/users";

/**
 * The internal admin API (/internal/admin/*) for the unified admin at admin.aricummings.com,
 * which calls lapboard-web on the private Docker network (http://lapboard-web:3000). Two locks:
 *
 * 1. Authorization: Bearer <LAPBOARD_ADMIN_TOKEN> (or the file named by
 *    LAPBOARD_ADMIN_TOKEN_FILE), compared in constant time. Without a token configured every
 *    route is 404, as if the area didn't exist.
 * 2. No proxy headers: the public reverse proxy (Nginx Proxy Manager) always adds X-Real-IP and
 *    X-Forwarded-For, the private caller never does, so a request carrying X-Real-IP or
 *    Forwarded, or an X-Forwarded-For, came through a proxy and gets a 404. One wrinkle: Next's
 *    own server fills in X-Forwarded-For with the socket's address when a request arrives without
 *    one (next/dist/server/base-server.js), so a route can't tell "absent" from that. The one
 *    X-Forwarded-For let through is therefore exactly what Next writes for a direct caller on the
 *    private network: a single private or loopback address. Anything else (a public address, a
 *    list of hops) was written by a proxy and is refused.
 *
 * Every write names its actor ({actor: {id, email}}), recorded in Lapboard's audit log.
 */

const MIN_TOKEN = 32;

/** The configured token, or null (unset, unreadable or shorter than 32 characters). */
export function adminToken(): string | null {
  let t = process.env.LAPBOARD_ADMIN_TOKEN?.trim() ?? "";
  const file = process.env.LAPBOARD_ADMIN_TOKEN_FILE?.trim();
  if (!t && file) {
    try {
      t = readFileSync(file, "utf8").trim();
    } catch {
      t = "";
    }
  }
  return t.length >= MIN_TOKEN ? t : null;
}

export { isPrivateAddress, viaProxy } from "@/lib/forwarded";
import { viaProxy } from "@/lib/forwarded";

const sha = (s: string) => createHash("sha256").update(s).digest();

export const notFound = () => NextResponse.json({ error: "not found", code: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });

/** For every /internal/admin route: null when the caller may go on, else the response to send. */
export function internalGate(req: Request): NextResponse | null {
  const expected = adminToken();
  if (!expected) return notFound();
  if (viaProxy(req.headers)) return notFound();
  const auth = req.headers.get("authorization") ?? "";
  const got = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!got || !timingSafeEqual(sha(got), sha(expected))) {
    return NextResponse.json({ error: "unauthorized", code: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  return null;
}

export const ActorBody = z.object({ id: z.number().int().nonnegative(), email: z.string().trim().min(3).max(254) });

/** The JSON body of a write, with its actor; or the 400 to send. */
export async function writeBody<T extends z.ZodRawShape>(req: Request, shape: T): Promise<{ actor: ExtActor; data: z.infer<z.ZodObject<T>> } | NextResponse> {
  const raw = await req.json().catch(() => null);
  const parsed = z.object({ actor: ActorBody, ...shape }).safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return NextResponse.json({ error: msg, code: "bad_request" }, { status: 400 });
  }
  const { actor, ...data } = parsed.data as { actor: ExtActor } & Record<string, unknown>;
  return { actor, data: data as z.infer<z.ZodObject<T>> };
}

/** Unix seconds as ISO 8601 (UTC), null kept. */
export const iso = (t: number | null | undefined) => (t == null ? null : new Date(t * 1000).toISOString());

/** A positive integer from a query or path value, else null. */
export function posInt(v: string | null | undefined): number | null {
  if (v == null || !/^\d{1,15}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 ? n : null;
}
