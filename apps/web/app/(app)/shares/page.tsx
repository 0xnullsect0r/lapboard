import type { Metadata } from "next";
import { ShareButton } from "@/components/share/ShareButton";
import { ShareList } from "@/components/share/ShareList";
import { PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { listShares, publicShare } from "@/lib/shares";
import { pageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Shared links · Lapboard" };

/**
 * Every share link the user has made (docs/spec/accounts.md, "Sharing"): what it shows, views,
 * expiry; change its options or revoke it. Also makes the two account-wide links.
 * (Meant to live at /account/shares once the account pages exist; the integrator moves it.)
 */
export default async function SharesPage() {
  const u = await pageUser();
  const s = getSettings(u.id);
  const verified = u.email_verified_at != null;
  return (
    <>
      <PageHead
        eyebrow="Sharing"
        title="Shared links"
        meta="Read-only links anyone can open without an account. Revoking one stops it at once."
        right={
          verified ? (
            <div className="flex flex-wrap gap-2">
              <ShareButton kind="profile" target="" title="Everything" label="Share everything" />
              <ShareButton kind="live_always" target="" title="Always-live link" label="Always-live link" />
            </div>
          ) : undefined
        }
      />
      <ShareList initial={listShares(u.id).map((x) => publicShare(x))} tz={s.timezone} />
    </>
  );
}
