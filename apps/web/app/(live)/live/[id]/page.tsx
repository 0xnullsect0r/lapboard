import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LiveView } from "@/components/live/LiveView";
import { Empty, PageHead, Wordmark } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { safeDecode } from "@/lib/ids";
import { currentShare, liveAccess, liveOwner as liveOwnerOf, liveSnapshot } from "@/lib/live";
import { getUser } from "@/lib/session";
import { ShareButton } from "@/components/share/ShareButton";

/**
 * /live/:id. Outside the (app) group because a share link opens it without a
 * login: the owner gets the usual shell around it, a share-link viewer gets
 * the page alone (no nav, no links to anything else).
 */
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const metadata: Metadata = { title: "Live · Lapboard", referrer: "same-origin" };

/** The bare frame for a share-link viewer. */
function ShareFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="flex h-13 items-center border-b border-line px-4 pt-[env(safe-area-inset-top)] sm:px-6 lg:px-10">
        <Wordmark />
        <span className="ml-auto text-xs text-muted">Read-only live view</span>
      </header>
      <main id="main" className="px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-10 lg:pt-8">
        <div className="mx-auto max-w-[1360px]">{children}</div>
      </main>
    </div>
  );
}

export default async function LivePage({ params, searchParams }: Props) {
  const id = safeDecode((await params).id) ?? "";
  const q = await searchParams;
  const share = typeof q.share === "string" ? q.share : null;
  const user = await getUser();
  const access = liveAccess(user?.id ?? null, id, share);
  const owner = access === "owner";

  if (!user && !share) redirect(`/login?next=${encodeURIComponent(`/live/${encodeURIComponent(id)}`)}`);
  // Signed in, no link, and not theirs: the same as a missing one.
  if (user && !access && !share) notFound();
  if (!access) {
    return (
      <ShareFrame>
        <PageHead title="This link no longer works" />
        <div className="max-w-2xl">
          <Empty>Share links stop working when the owner revokes them, and 24 hours after the drive ends. Ask for a new one.</Empty>
        </div>
      </ShareFrame>
    );
  }

  const snap = liveSnapshot(id);
  if (!snap) {
    if (!owner || !user) notFound();
    return (
      <AppShell user={user}>
        <PageHead title="No such live session" />
        <div className="max-w-2xl">
          <Empty>
            Nothing has been sent for this id. Live sessions are listed on the <a href="/live">Live page</a> while they run and for 24 hours after.
          </Empty>
        </div>
      </AppShell>
    );
  }

  // A share viewer sees the owner's units and time zone, as before accounts.
  const set = getSettings(owner && user ? user.id : (liveOwnerOf(id) ?? 0));
  const token = owner && user ? currentShare(user.id, id) : null;
  const view = (
    <LiveView
      liveId={id}
      owner={owner}
      share={owner ? null : share}
      shareToken={token}
      units={set.units}
      tz={set.timezone}
      meta={{ trackName: snap.trackName, mode: snap.mode, startedAt: snap.startedAt }}
      shareSlot={owner ? <ShareButton kind="live" target={id} title={snap.trackName || "Live drive"} /> : undefined}
    />
  );
  return owner && user ? <AppShell user={user}>{view}</AppShell> : <ShareFrame>{view}</ShareFrame>;
}
