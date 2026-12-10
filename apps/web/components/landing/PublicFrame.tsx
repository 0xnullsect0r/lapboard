import type { ReactNode } from "react";
import { Frame, type Projects } from "@/components/brand/Chrome";
import { InstallBanner } from "@/components/InstallBanner";
import { btnCls } from "@/components/styles";
import { Wordmark } from "@/components/ui";

export const APK_URL = "https://github.com/0xnullsect0r/lapboard/releases/latest";
export { REPO_URL } from "@/components/brand/Chrome";
/** Google Play closed test (see /app): anyone can join through the public testers group. */
export const TESTERS_GROUP_URL = "https://groups.google.com/g/lapboard-testers";
export const PLAY_OPT_IN_URL = "https://play.google.com/apps/testing/dev.nullsect0r.lapboard";
export const PLAY_LISTING_URL = "https://play.google.com/store/apps/details?id=dev.nullsect0r.lapboard";
export const CONTACT_EMAIL = "lapboard@nullsect0r.dev";

/**
 * The frame of the signed-out pages (landing, /app, /test, terms, privacy, /delete-account): the
 * CrossNav, Lapboard's header with the two ways in, the page, the shared footer.
 * `banner`: the dismissible "Get the Android app" strip under the header (the landing page only).
 */
export function PublicFrame({ projects, children, banner = false }: { projects: Projects; children: ReactNode; banner?: boolean }) {
  return (
    <Frame
      projects={projects}
      header={
        <>
          <a href="/" aria-label="Lapboard home" className="site-header__name">
            <Wordmark />
          </a>
          <nav aria-label="Account" className="flex items-center gap-x-6">
            <a href="/app" className="nav-link hidden sm:flex">
              Android app
            </a>
            <a href="/login" className="nav-link">
              Sign in
            </a>
            <a href="/signup" className={`${btnCls} hidden sm:inline-flex`}>
              Create a free account
            </a>
          </nav>
        </>
      }
    >
      {banner && (
        <div className="wrap">
          <InstallBanner className="mt-6" />
        </div>
      )}
      {children}
    </Frame>
  );
}
