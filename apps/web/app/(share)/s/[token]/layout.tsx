import type { Metadata } from "next";
import { Wordmark } from "@/components/ui";

/**
 * The frame of every share-link page (/s/<token>/…): the wordmark, "read-only", and nothing
 * that leads into the owner's account. Never indexed.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "same-origin",
};

export const dynamic = "force-dynamic";

export default function ShareLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-13 items-center border-b border-line px-4 pt-[env(safe-area-inset-top)] sm:px-6 lg:px-10">
        <a href="/" aria-label="Lapboard" className="flex min-h-9 items-center">
          <Wordmark />
        </a>
        <span className="ml-auto text-xs text-muted">Shared read-only</span>
      </header>
      <main id="main" className="flex-1 px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-10 lg:pt-8">
        <div className="mx-auto max-w-[1360px]">{children}</div>
      </main>
      <footer className="border-t border-line px-4 py-5 text-xs text-muted sm:px-6 lg:px-10">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-5 gap-y-2">
          <span>Lap times, telemetry and overlay videos from a phone. Free.</span>
          <a href="/signup" className="font-medium text-accent hover:underline">
            Make your own account
          </a>
          <span className="ml-auto flex gap-4">
            <a href="/privacy" className="hover:text-fg">
              Privacy
            </a>
            <a href="/terms" className="hover:text-fg">
              Terms
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
