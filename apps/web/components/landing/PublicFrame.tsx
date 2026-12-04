import type { ReactNode } from "react";
import { btnCls } from "@/components/styles";
import { Wordmark } from "@/components/ui";

export const APK_URL = "https://github.com/0xnullsect0r/lapboard/releases/latest";
export const REPO_URL = "https://github.com/0xnullsect0r/lapboard";

/** Header and footer of the signed-out pages (landing, terms, privacy). */
export function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[1180px] items-center gap-3 px-5 pt-[env(safe-area-inset-top)] sm:px-8">
          <a href="/" aria-label="Lapboard home" className="flex min-h-11 items-center">
            <Wordmark />
          </a>
          <nav aria-label="Account" className="ml-auto flex items-center gap-1 sm:gap-2">
            <a href="/login" className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted hover:text-fg">
              Sign in
            </a>
            <a href="/signup" className={`${btnCls} hidden sm:inline-flex`}>
              Create a free account
            </a>
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto grid max-w-[1180px] gap-6 px-5 py-8 text-[13px] text-muted sm:grid-cols-[1fr_auto] sm:px-8">
          <div className="grid gap-2">
            <Wordmark />
            <p className="max-w-md leading-relaxed">Free lap timing, telemetry and overlay videos. Run by one person, no ads, no trackers.</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-start gap-x-6 gap-y-2">
            <a href="/signup" className="min-h-6 hover:text-fg">
              Create an account
            </a>
            <a href="/login" className="min-h-6 hover:text-fg">
              Sign in
            </a>
            <a href={APK_URL} className="min-h-6 hover:text-fg" rel="noopener">
              Android app
            </a>
            <a href={REPO_URL} className="min-h-6 hover:text-fg" rel="noopener">
              Source code
            </a>
            <a href="/privacy" className="min-h-6 hover:text-fg">
              Privacy
            </a>
            <a href="/terms" className="min-h-6 hover:text-fg">
              Terms
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
