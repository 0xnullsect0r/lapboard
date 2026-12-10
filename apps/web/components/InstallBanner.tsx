"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui";

/** localStorage key: set once the banner is closed, so it stays closed in this browser. */
export const INSTALL_BANNER_KEY = "lapboard.installBanner.dismissed";

/**
 * Pages that never get the banner: the install page itself, share-link pages (/s/…), live share
 * views (/live/<id>) and the admin area.
 */
export function installBannerHidden(pathname: string | null | undefined): boolean {
  const p = pathname ?? "";
  return p === "/app" || p.startsWith("/app/") || p === "/test" || p.startsWith("/s/") || p.startsWith("/live/") || p === "/admin" || p.startsWith("/admin/");
}

/**
 * "Get the Android app": a slim strip that links to /app, until closed. Renders nothing on the
 * server and until the browser has checked localStorage, so a closed banner never flashes. Not
 * shown on iPhone/iPad, where there is no app to get.
 */
export function InstallBanner({ className = "" }: { className?: string }) {
  const pathname = usePathname();
  const [show, setShow] = useState(false);

  useEffect(() => {
    let closed = false;
    try {
      closed = window.localStorage.getItem(INSTALL_BANNER_KEY) === "1";
    } catch {}
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setShow(!closed && !ios);
  }, []);

  if (!show || installBannerHidden(pathname)) return null;
  return (
    <div role="region" aria-label="Android app" className={`flex items-center gap-3 border border-line-strong bg-ink-2 py-1.5 pl-3.5 pr-1.5 text-sm ${className}`}>
      <Icon name="phone" size={16} className="shrink-0 text-accent-bright" />
      <a href="/app" className="min-w-0 flex-1 py-1.5 hover:underline underline-offset-4">
        <span className="font-medium text-bone">Get the Android app</span>
        <span className="text-paper"> — join the beta on Google Play</span>
      </a>
      <button
        type="button"
        aria-label="Close"
        className="grid size-9 shrink-0 place-items-center text-paper hover:bg-ink-3 hover:text-bone"
        onClick={() => {
          try {
            window.localStorage.setItem(INSTALL_BANNER_KEY, "1");
          } catch {}
          setShow(false);
        }}
      >
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}
