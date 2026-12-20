"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useLiveList } from "@/components/live/useLiveList";
import { Icon, Wordmark } from "@/components/ui";

const NAV = [
  { href: "/", label: "Board", icon: "board" },
  { href: "/live", label: "Live", icon: "live" },
  { href: "/tracks", label: "Tracks", icon: "tracks" },
  { href: "/sessions", label: "Sessions", icon: "sessions" },
  { href: "/sim", label: "Sim Racing", icon: "sim" },
  { href: "/upload", label: "Upload", icon: "upload" },
  { href: "/shares", label: "Shared links", icon: "share" },
  { href: "/settings", label: "Settings", icon: "settings" },
] as const;
/** The phone tab bar keeps five sections (Live sits in its top bar; shared links are reached from the share sheet). */
const PHONE_HIDDEN = new Set<string>(["/live", "/shares", "/sim"]);

function useActive() {
  const path = usePathname();
  return (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
}

/** Polls the job queue so a render in progress shows up on every page. */
function QueueTick({ compact = false }: { compact?: boolean }) {
  const [jobs, setJobs] = useState<{ kind: string; status: string; progress: number; title: string }[] | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await fetch("/api/jobs", { headers: { accept: "application/json" } });
        if (r.ok && !stop) setJobs((await r.json()).jobs);
      } catch {}
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  const running = jobs?.find((j) => j.status === "running");
  const queued = jobs?.filter((j) => j.status === "queued").length ?? 0;
  if (!jobs || (!running && !queued))
    return (
      <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-label">
        <span aria-hidden className="size-1.5 border border-label" />
        <span className={compact ? "sr-only" : undefined}>Worker idle</span>
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-bone" title={running ? `${running.kind} · ${running.title}` : undefined}>
      <span aria-hidden className="tick-live size-1.5 shrink-0 bg-accent-bright" />
      <span className={compact ? "sr-only" : "truncate"}>
        {running ? `${running.kind === "render" ? "Rendering" : "Analysing"} ${Math.round(running.progress * 100)}%` : `${queued} queued`}
        {queued > 0 && running ? <span className="text-paper"> · {queued} queued</span> : null}
      </span>
    </span>
  );
}

function TrackSwitch({ tracks, current }: { tracks: { id: number; name: string }[]; current: number | null }) {
  if (tracks.length < 2) return null;
  return (
    <label className="flex items-center gap-3">
      <span className="label">Jump to track</span>
      <select
        defaultValue={current ?? ""}
        onChange={(e) => (window.location.href = `/tracks/${e.target.value}`)}
        className="field-input min-h-9 w-56 py-1 text-sm"
      >
        {tracks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function LogOut({ compact = false }: { compact?: boolean }) {
  return (
    <form action="/api/auth/logout" method="post">
      <button
        type="submit"
        aria-label={compact ? "Log out" : undefined}
        className={`nav-link gap-2 ${compact ? "min-w-11 justify-center" : ""}`}
      >
        <Icon name="logout" size={15} />
        {!compact && "Log out"}
      </button>
    </form>
  );
}

/** A live session is being recorded right now (server-rendered first, then the shared poll). */
function useLiveNow(initial: boolean): boolean {
  const list = useLiveList();
  return list ? list.some((l) => l.active) : initial;
}

/** The "something is live" dot next to the Live nav item. */
const LiveDot = ({ className = "" }: { className?: string }) => (
  <span className={`tick-live size-1.5 shrink-0 bg-accent-bright ${className}`}>
    <span className="sr-only">(a session is live)</span>
  </span>
);

/**
 * Navigation, under the CrossNav. Desktop: the site header in two rows (the name, worker status,
 * account and log out; then the sections and the track switch). Phone: a slim top bar and a
 * five-item tab bar at the bottom, in thumb reach.
 */
export function TopBar({ tracks, current, liveActive = false, admin = false }: { tracks: { id: number; name: string }[]; current: number | null; liveActive?: boolean; admin?: boolean }) {
  const active = useActive();
  const liveNow = useLiveNow(liveActive);
  return (
    <>
      {/* desktop header */}
      <header className="site-header hidden lg:block">
        <div className="wrap">
          <div className="flex min-h-14 items-center gap-6 border-b border-line">
            <a href="/" className="site-header__name" aria-label="Lapboard home">
              <Wordmark />
            </a>
            <div className="ml-auto flex min-w-0 items-center gap-6">
              <QueueTick />
              {admin && (
                <a href="/admin" className="nav-link" aria-current={active("/admin") ? "page" : undefined}>
                  Admin
                </a>
              )}
              <a href="/account" className="nav-link gap-2" aria-current={active("/account") ? "page" : undefined}>
                <Icon name="user" size={15} />
                Account
              </a>
              <LogOut />
            </div>
          </div>
          <div className="flex items-center gap-6">
            <nav aria-label="Main" className="flex flex-wrap gap-x-6">
              {NAV.map((n) => (
                <a key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className="nav-link gap-2">
                  {n.label}
                  {n.href === "/live" && liveNow && <LiveDot />}
                </a>
              ))}
            </nav>
            <div className="ml-auto">
              <TrackSwitch tracks={tracks} current={current} />
            </div>
          </div>
        </div>
      </header>

      {/* phone top bar */}
      <header className="site-header lg:hidden">
        <div className="flex min-h-13 items-center gap-2 px-4 pt-[env(safe-area-inset-top)]">
          <a href="/" aria-label="Lapboard home" className="flex min-h-11 items-center">
            <Wordmark />
          </a>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <QueueTick compact />
            {/* the tab bar keeps five sections; Live sits up here on phones */}
            <a
              href="/live"
              aria-current={active("/live") ? "page" : undefined}
              className="nav-link shrink-0 gap-1.5 px-2"
            >
              Live
              {liveNow && <LiveDot />}
            </a>
            <a href="/shares" aria-label="Shared links" aria-current={active("/shares") ? "page" : undefined} className="nav-link min-w-11 justify-center">
              <Icon name="share" size={17} />
            </a>
            <LogOut compact />
          </div>
        </div>
      </header>

      {/* phone tab bar */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-edge bg-ink pb-[env(safe-area-inset-bottom)] lg:hidden">
        {NAV.filter((n) => !PHONE_HIDDEN.has(n.href)).map((n) => {
          const on = active(n.href);
          return (
            <a
              key={n.href}
              href={n.href}
              aria-current={on ? "page" : undefined}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.08em] transition-colors ${on ? "text-bone" : "text-paper hover:text-bone"}`}
            >
              {on && <span aria-hidden className="absolute inset-x-3 top-0 h-[2px] bg-accent-bright" />}
              <Icon name={n.icon} size={19} className={on ? "text-accent-bright" : ""} />
              {n.label}
            </a>
          );
        })}
      </nav>
    </>
  );
}
