import { SiteCrossNav, SiteFooter, SkipLink } from "@/components/brand/Chrome";
import { projects } from "@/lib/projects";
import { currentSession } from "@/lib/session";
import { InstallBanner } from "@/components/InstallBanner";
import { Toasts } from "@/components/Toasts";
import { TopBar } from "@/components/TopBar";
import { VerifyBanner } from "@/components/VerifyBanner";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";
import { anyActive } from "@/lib/live";
import type { User } from "@/lib/users";

/**
 * The signed-in chrome: the CrossNav of Ari's sites, Lapboard's header (two rows on desktop; a
 * top bar and a tab bar on phones), the content column and the shared footer.
 */
export async function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  const uid = user.id;
  const tracks = listTracks(uid);
  const sites = await projects();
  const va = (await currentSession())?.claims.va;
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      {va && <ViewAsBar email={user.email} staff={va.email} />}
      <SiteCrossNav projects={sites} />
      <TopBar tracks={tracks.map((t) => ({ id: t.id, name: t.name }))} current={getSettings(uid).defaultTrackId} liveActive={anyActive(uid)} admin={user.role === "admin" && !va} />
      <main id="main" className="wrap flex-1 pb-12 pt-8 lg:pt-10">
        {user.email_verified_at == null && <VerifyBanner email={user.email} />}
        <InstallBanner className="mb-8" />
        {children}
      </main>
      <SiteFooter projects={sites} className="pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0" />
      <Toasts />
    </div>
  );
}

/**
 * The mark of a view-as session (lib/view-as.ts): unified-admin staff looking at this account.
 * On every page, above everything; writes are refused (proxy.ts) and "End" signs out.
 */
function ViewAsBar({ email, staff }: { email: string; staff: string }) {
  return (
    <div role="note" className="border-b-2 border-accent-bright bg-ink-2">
      <div className="wrap flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
        <span className="label text-bone">View as</span>
        <span className="min-w-0 flex-1">
          <strong>{email}</strong>
          <span className="text-paper"> · read-only, for {staff} · this view is recorded in the audit log</span>
        </span>
        <form action="/api/auth/logout" method="post">
          <button type="submit" className="nav-link min-h-9">
            End view-as
          </button>
        </form>
      </div>
    </div>
  );
}
