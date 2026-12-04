import { NextResponse } from "next/server";
import { clientIdOf, sessionByClientId } from "@/lib/ids";
import { liveServerId } from "@/lib/live";
import { publicUrl } from "@/lib/mail";
import { isSafeId } from "@/lib/names";
import { CreateBody, createShareResponse } from "@/lib/share-http";
import { listShares, publicShare, splitLap, type Share } from "@/lib/shares";
import { requireDevice, requireVerifiedDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/** The phone's target (client ids) as a server target; null = no such thing of this user's. */
function serverTarget(uid: number, kind: string, raw: string): string | null {
  switch (kind) {
    case "session":
      return sessionByClientId(uid, encodeURIComponent(raw));
    case "lap": {
      const i = raw.lastIndexOf(":");
      if (i <= 0) return null;
      const sid = sessionByClientId(uid, encodeURIComponent(raw.slice(0, i)));
      return sid ? `${sid}:${raw.slice(i + 1)}` : null;
    }
    case "live":
      return isSafeId(raw) ? liveServerId(uid, raw) : null;
    case "track":
      return /^\d+$/.test(raw) ? raw : null;
    case "live_always":
      // The phone contract: target "". Only this kind has no target.
      return "";
    default:
      // "profile" (everything in the account) is made on the website only; anything else is unknown.
      return null;
  }
}

/** Kinds the phone may create (docs/spec/accounts.md, the phone's contract). */
const DEVICE_KINDS = new Set(["session", "lap", "live", "live_always", "track"]);

/** A share's target as the phone knows it (client ids). */
function clientTarget(uid: number, sh: Share): string {
  if (sh.kind === "session") return clientIdOf(uid, sh.target) ?? sh.target;
  if (sh.kind === "lap") {
    const p = splitLap(sh.target);
    return p ? `${clientIdOf(uid, p.sid) ?? p.sid}:${p.lap}` : sh.target;
  }
  if (sh.kind === "live") return sh.target.replace(new RegExp(`^u${uid}-`), "");
  return sh.target;
}

/**
 * POST /api/device/shares (docs/spec/accounts.md, the phone's contract):
 * {kind, target (client ids), options: {video, hideEnds}, expiresDays: null|1|7|30}
 * → 200 {url (absolute), id}; 404 {error} when the target isn't found; 403 email_unverified.
 */
export async function POST(req: Request) {
  const d = requireVerifiedDevice(req);
  if (d instanceof NextResponse) return d;
  const p = CreateBody.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (!DEVICE_KINDS.has(p.data.kind)) return NextResponse.json({ error: "Share everything from the website." }, { status: 400 });
  const target = serverTarget(d.user_id, p.data.kind, String(p.data.target ?? ""));
  if (target == null) return NextResponse.json({ error: "Nothing to share: that isn't on the server (upload it first)." }, { status: 404 });
  const res = await createShareResponse(d.user_id, { ...p.data, target }, publicUrl(req));
  if (res.status !== 200) return res;
  const body = (await res.json()) as { id: number; url: string };
  return NextResponse.json({ url: body.url, id: body.id });
}

/** The account's links (targets in client ids), for a list on the phone. */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  return NextResponse.json({ shares: listShares(d.user_id).map((s) => ({ ...publicShare(s), target: clientTarget(d.user_id, s) })) });
}
