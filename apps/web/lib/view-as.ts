import "server-only";
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { now, one, run } from "@/lib/db";
import { configuredPublicUrl, PublicUrlError } from "@/lib/mail";
import { subKey } from "@/lib/secret";
import { AdminError } from "@/lib/admin";
import { audit, getUserById, type ExtActor } from "@/lib/users";

/**
 * "View as" for the unified admin (docs/spec/accounts.md, "Admin"). The admin asks Lapboard
 * (POST /internal/admin/users/:id/view-as) for a link; Lapboard signs a token (HS256, its own
 * sub-key and audience) that lasts 60 seconds and works once (its id is stored in
 * view_as_tokens and spent on redemption). The link is always on PUBLIC_URL's origin. Opening
 * it (GET /admin-view?t=…) shows a page with one button; pressing it (POST) spends the token
 * and signs the browser in as that user in a view-as session (so a link scanner fetching the
 * URL can't use it up): 30 minutes, marked in the cookie, a banner on every page,
 * and every write refused (proxy.ts). Issuing and redeeming are both audited.
 */
export const VIEW_AS_LINK_SEC = 60;
const AUD = "lapboard-view-as";
const key = () => subKey("lapboard:view-as");

export async function issueViewAs(uid: number, actor: ExtActor, ip?: string): Promise<{ url: string; expiresAt: number }> {
  const u = getUserById(uid);
  if (!u) throw new AdminError("not found", 404, "not_found");
  if (u.disabled_at != null) throw new AdminError("That account is disabled; enable it to view as it.", 409, "disabled");
  // The link is always on the configured public address (PUBLIC_URL), never a fallback.
  const configured = configuredPublicUrl();
  if (!configured) throw new PublicUrlError();
  const origin = new URL(configured).origin;
  const jti = randomUUID();
  const t = now();
  const expiresAt = t + VIEW_AS_LINK_SEC;
  const token = await new SignJWT({ uid, act: { id: actor.id, email: actor.email } })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(jti)
    .setIssuer("lapboard")
    .setAudience(AUD)
    .setIssuedAt(t)
    .setExpirationTime(expiresAt)
    .sign(key());
  run("DELETE FROM view_as_tokens WHERE expires_at < ?", t - 86400);
  run("INSERT INTO view_as_tokens (jti, user_id, actor, expires_at) VALUES (?, ?, ?, ?)", jti, uid, JSON.stringify({ id: actor.id, email: actor.email }), expiresAt);
  audit("admin.view_as_link", { actorExt: actor, target: uid, detail: "view-as link issued (60 s, single use)", ip });
  return { url: `${origin}/admin-view?t=${encodeURIComponent(token)}`, expiresAt };
}

export type Redeemed = { ok: true; userId: number; email: string; actor: ExtActor } | { ok: false; reason: "invalid" | "expired" | "used" | "account" };

/**
 * Checks a view-as token; with `spend`, also uses it up. A replayed, expired, forged or foreign
 * token is refused. Opening the link (GET, which mail and chat link scanners do too) only
 * checks; the token is spent when the person presses the button on that page (POST).
 */
async function check(token: string, t: number, spend: boolean): Promise<Redeemed> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "lapboard", audience: AUD, currentDate: new Date(t * 1000) }));
  } catch (e) {
    return { ok: false, reason: (e as { code?: string })?.code === "ERR_JWT_EXPIRED" ? "expired" : "invalid" };
  }
  const jti = typeof payload.jti === "string" ? payload.jti : "";
  const row = one<{ user_id: number; actor: string; expires_at: number; used_at: number | null }>("SELECT user_id, actor, expires_at, used_at FROM view_as_tokens WHERE jti = ?", jti);
  if (!row || row.user_id !== payload.uid) return { ok: false, reason: "invalid" };
  if (row.used_at != null) return { ok: false, reason: "used" };
  if (row.expires_at < t) return { ok: false, reason: "expired" };
  const u = getUserById(row.user_id);
  if (!u || u.disabled_at != null) return { ok: false, reason: "account" };
  // The condition is the claim: two redemptions can't both spend one token.
  if (spend && Number(run("UPDATE view_as_tokens SET used_at = ? WHERE jti = ? AND used_at IS NULL", t, jti).changes) !== 1) return { ok: false, reason: "used" };
  return { ok: true, userId: u.id, email: u.email, actor: JSON.parse(row.actor) as ExtActor };
}

/** Is this token good to redeem? Spends nothing (GET /admin-view). */
export const peekViewAs = (token: string, t = now()) => check(token, t, false);

/** Checks and spends a view-as token (POST /admin-view). */
export const redeemViewAs = (token: string, t = now()) => check(token, t, true);
