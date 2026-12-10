import "server-only";
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { allowAttempt, clientKey } from "@/lib/ratelimit";
import { createShare, EXPIRY_DAYS, publicShare, resolveShare, SHARE_KINDS, type CreateInput, type Share, type ShareKind } from "@/lib/shares";
import { z } from "zod";
import { token } from "@/lib/brand-colors";

/** Requests per minute per client address on the public share pages and their APIs (video seeking makes many). */
export const SHARE_RATE = 600;
export const SHARE_PAGE_RATE = 60;

/** Rate limit for /s/* and /api/s/*: false when the client is over. */
export const shareAllowed = (req: Request, page = false) =>
  page ? allowAttempt(`share-page:${clientKey(req)}`, SHARE_PAGE_RATE, 60_000) : allowAttempt(`share:${clientKey(req)}`, SHARE_RATE, 60_000);

/** A Request-like object from next/headers, for the rate limiter in server components. */
export const headersRequest = (h: Headers) => new Request("http://share.local/", { headers: h });

export const NOINDEX = { "x-robots-tag": "noindex, nofollow", "referrer-policy": "same-origin" };

export const notFound = () => NextResponse.json({ error: "not found" }, { status: 404, headers: NOINDEX });
export const tooMany = () => NextResponse.json({ error: "too many requests" }, { status: 429, headers: { ...NOINDEX, "retry-after": "60" } });

/** For /api/s/<token>/...: the share, or the response to send instead. */
export function shareFromRoute(req: Request, token: string): Share | NextResponse {
  if (!shareAllowed(req)) return tooMany();
  return resolveShare(token) ?? notFound();
}

/** Adds the noindex headers to a response from elsewhere (file serving). */
export function noindex(res: Response): Response {
  for (const [k, v] of Object.entries(NOINDEX)) res.headers.set(k, v);
  return res;
}

/* ---------------------------------------------------------------- creating links (website and phone) */

const Options = z
  .object({ video: z.boolean().optional(), download: z.boolean().optional(), showCar: z.boolean().optional(), hideEnds: z.boolean().optional() })
  .partial()
  .optional();
export const Expiry = z.union([z.null(), z.literal(EXPIRY_DAYS[0]), z.literal(EXPIRY_DAYS[1]), z.literal(EXPIRY_DAYS[2])]).optional();

export const CreateBody = z.object({
  kind: z.enum(SHARE_KINDS),
  target: z.union([z.string().max(200), z.number().int()]).default(""),
  options: Options,
  label: z.string().max(120).optional(),
  expiresDays: Expiry,
});
export const PatchBody = z.object({ options: Options, label: z.string().max(120).optional(), expiresDays: Expiry });

/** A QR code of `url` as an SVG data URL (CSP allows data: images). */
export async function qrDataUrl(url: string): Promise<string> {
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: token("ink"), light: token("qr-paper") } });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** Shared by POST /api/shares and POST /api/device/shares once the target is a server id. */
export async function createShareResponse(uid: number, input: CreateInput & { kind: ShareKind }, base: string) {
  const made = createShare(uid, input);
  if (!made) return NextResponse.json({ error: "Nothing to share: that target doesn't exist or isn't yours." }, { status: 404 });
  const url = `${base}${made.path}`;
  return NextResponse.json({ id: made.id, url, path: made.path, qr: await qrDataUrl(url), share: publicShare(made.share) });
}
