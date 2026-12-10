import { SiteCrossNav, SiteFooter, SkipLink } from "@/components/brand/Chrome";
import { projects } from "@/lib/projects";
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
export async function AppShell({ user, children, banner }: { user: User; children: React.ReactNode; banner?: React.ReactNode }) {
  const uid = user.id;
  const tracks = listTracks(uid);
  const sites = await projects();
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      <SiteCrossNav projects={sites} />
      <TopBar tracks={tracks.map((t) => ({ id: t.id, name: t.name }))} current={getSettings(uid).defaultTrackId} liveActive={anyActive(uid)} admin={user.role === "admin"} />
      <main id="main" className="wrap flex-1 pb-12 pt-8 lg:pt-10">
        {banner}
        {user.email_verified_at == null && <VerifyBanner email={user.email} />}
        <InstallBanner className="mb-8" />
        {children}
      </main>
      <SiteFooter projects={sites} className="pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0" />
      <Toasts />
    </div>
  );
}
