import type { ReactNode } from "react";
import { CrossNav } from "@/vendor/brand/components/cross-nav";
import { Footer } from "@/vendor/brand/components/footer";
import type { ProjectEntry } from "@/vendor/brand/projects";

/**
 * The shared chrome around every Lapboard page (vendor/brand): the CrossNav of Ari's sites
 * above Lapboard's own header, and the shared footer. The project list is read once per
 * request by the layout (lib/projects.ts) and passed down, so these stay plain components.
 */
export type Projects = readonly ProjectEntry[];

export const REPO_URL = "https://github.com/0xnullsect0r/lapboard";

export function SiteCrossNav({ projects }: { projects: Projects }) {
  return <CrossNav current="lapboard" projects={projects} />;
}

/** The shared footer, with Lapboard's own links and small print above the shared line. */
export function SiteFooter({ projects, className = "" }: { projects: Projects; className?: string }) {
  return (
    <div className={className}>
      <Footer
        current="lapboard"
        projects={projects}
        year={new Date().getFullYear()}
        extra={
          <>
            <a className="nav-link" href="/app">
              Android app
            </a>
            <a className="nav-link" href="/test">
              Join the test
            </a>
            <a className="nav-link" href={REPO_URL} rel="noopener">
              Source code
            </a>
            <a className="nav-link" href="/privacy">
              Privacy
            </a>
            <a className="nav-link" href="/terms">
              Terms
            </a>
            <a className="nav-link" href="/delete-account">
              Delete account
            </a>
          </>
        }
        note="Lapboard: free lap timing, telemetry and overlay videos. Run by one person, no ads, no trackers."
      />
    </div>
  );
}

/** Skip link, first in every page. */
export function SkipLink() {
  return (
    <a href="#main" className="sr-only z-50 bg-accent px-3 py-2 font-mono text-sm font-semibold uppercase text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
      Skip to content
    </a>
  );
}

/** A page with the CrossNav, a header (`header`: its inner content), `children` as #main, and the footer. */
export function Frame({ projects, header, children, mainClass = "flex-1" }: { projects: Projects; header: ReactNode; children: ReactNode; mainClass?: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      <SiteCrossNav projects={projects} />
      <header className="site-header">
        <div className="wrap site-header__inner">{header}</div>
      </header>
      <main id="main" className={mainClass}>
        {children}
      </main>
      <SiteFooter projects={projects} />
    </div>
  );
}
