import { InstallBanner } from "@/components/InstallBanner";
import { Toasts } from "@/components/Toasts";
import { TopBar } from "@/components/TopBar";
import { VerifyBanner } from "@/components/VerifyBanner";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";
import { anyActive } from "@/lib/live";
import type { User } from "@/lib/users";

/** The signed-in chrome: rail (desktop) or top bar + tab bar (phone), and the content column. */
export function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  const uid = user.id;
  const tracks = listTracks(uid);
  return (
    <div className="min-h-dvh lg:flex">
      <a href="#main" className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <TopBar tracks={tracks.map((t) => ({ id: t.id, name: t.name }))} current={getSettings(uid).defaultTrackId} liveActive={anyActive(uid)} admin={user.role === "admin"} />
      <main id="main" className="min-w-0 flex-1 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-9">
        <div className="mx-auto max-w-[1360px]">
          {user.email_verified_at == null && <VerifyBanner email={user.email} />}
          <InstallBanner className="mb-6" />
          {children}
        </div>
      </main>
      <Toasts />
    </div>
  );
}
