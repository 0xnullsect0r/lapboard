import "server-only";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getSettings } from "@/lib/db";
import { headersRequest, shareAllowed } from "@/lib/share-http";
import { resolveShare, type Share } from "@/lib/shares";

/** Thrown into the page as a plain message: the client is over the per-address limit. */
export class TooMany extends Error {}

/**
 * The share behind /s/<token> for a server component: rate limited per client address, then
 * resolved (revoked / expired / unknown → the 404 page). Cached per request, so the layout,
 * the page and generateMetadata count one view and one try.
 */
export const pageShare = cache(async (token: string): Promise<Share> => {
  const h = await headers();
  if (!shareAllowed(headersRequest(h), true)) throw new TooMany("Too many requests from your network. Wait a minute and reload.");
  const sh = resolveShare(token);
  if (!sh) notFound();
  return sh;
});

/** The owner's units and time zone: share viewers see numbers the way the owner does. */
export const ownerSettings = (sh: Share) => getSettings(sh.user_id);

/** Base path of a share's pages. */
export const shareBase = (token: string) => `/s/${token}`;
