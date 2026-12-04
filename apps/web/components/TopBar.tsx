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
  { href: "/upload", label: "Upload", icon: "upload" },
  { href: "/shares", label: "Shared links", icon: "share" },
  { href: "/settings", label: "Settings", icon: "settings" },
] as const;
/** The phone tab bar keeps five sections (Live sits in its top bar; shared links are reached from the share sheet). */
const PHONE_HIDDEN = new Set<string>(["/live", "/shares"]);

function useActive() {
  const path = usePathname();
  return (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
}

/** Polls the job queue so a render in progress shows up on every page. */
function QueueTick() {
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
      <span className="flex items-center gap-2 text-xs text-muted">
        <span aria-hidden className="size-1.5 rounded-full bg-dim" />
        Worker idle
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-fg" title={running ? `${running.kind} · ${running.title}` : undefined}>
      <span aria-hidden className="tick-live size-1.5 shrink-0 bg-accent" />
      <span className="truncate">
        {running ? `${running.kind === "render" ? "Rendering" : "Analysing"} ${Math.round(running.progress * 100)}%` : `${queued} queued`}
        {queued > 0 && running ? <span className="text-muted"> · {queued} queued</span> : null}
      </span>
    </span>
  );
}

function TrackSwitch({ tracks, current }: { tracks: { id: number; name: string }[]; current: number | null }) {
  if (tracks.length < 2) return null;
  return (
    <label className="grid gap-1.5">
      <span className="label">Jump to track</span>
      <select
        defaultValue={current ?? ""}
        onChange={(e) => (window.location.href = `/tracks/${e.target.value}`)}
        className="min-h-9 w-full rounded-md border border-line-strong bg-bg px-2.5 text-sm text-fg hover:border-dim"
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
        className={`flex min-h-9 items-center gap-2.5 rounded-md text-sm text-muted transition-colors hover:bg-panel-2 hover:text-fg ${compact ? "min-w-9 justify-center" : "w-full px-2.5"}`}
      >
        <Icon name="logout" size={17} />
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
  <span className={`tick-live size-1.5 shrink-0 bg-accent ${className}`}>
    <span className="sr-only">(a session is live)</span>
  </span>
);

/**
 * Navigation. Desktop: a left rail (sections, track switch, worker status, log out).
 * Phone: a slim top bar and a five-item tab bar at the bottom, in thumb reach.
 */
export function TopBar({ tracks, current, liveActive = false, admin = false }: { tracks: { id: number; name: string }[]; current: number | null; liveActive?: boolean; admin?: boolean }) {
  const active = useActive();
  const liveNow = useLiveNow(liveActive);
  return (
    <>
      {/* desktop rail */}
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line bg-bg px-3 py-5 lg:flex">
        <a href="/" className="mb-7 flex min-h-9 items-center rounded-md px-2.5" aria-label="Lapboard home">
          <Wordmark />
        </a>
        <nav aria-label="Main" className="grid gap-0.5">
          {NAV.map((n) => {
            const on = active(n.href);
            return (
              <a
                key={n.href}
                href={n.href}
                aria-current={on ? "page" : undefined}
                className={`relative flex min-h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${
                  on ? "bg-panel-2 font-medium text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg"
                }`}
              >
                {on && <span aria-hidden className="absolute inset-y-2 -left-3 w-[3px] rounded-r bg-accent" />}
                <Icon name={n.icon} size={17} className={on ? "text-accent" : ""} />
                {n.label}
                {n.href === "/live" && liveNow && <LiveDot className="ml-auto mr-1" />}
              </a>
            );
          })}
        </nav>
        {admin && (
          <nav aria-label="Admin" className="mt-4 grid border-t border-line pt-3">
            <a
              href="/admin"
              aria-current={active("/admin") ? "page" : undefined}
              className={`flex min-h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors ${active("/admin") ? "bg-panel-2 font-medium text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg"}`}
            >
              <Icon name="settings" size={17} />
              Admin
            </a>
          </nav>
        )}
        <div className="mt-6 px-2.5">
          <TrackSwitch tracks={tracks} current={current} />
        </div>
        <div className="mt-auto grid gap-3 border-t border-line pt-4">
          <div className="px-2.5">
            <QueueTick />
          </div>
          <a
            href="/account"
            aria-current={active("/account") ? "page" : undefined}
            className={`flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors hover:bg-panel-2 hover:text-fg ${active("/account") ? "text-fg" : "text-muted"}`}
          >
            <Icon name="user" size={17} />
            Account
          </a>
          <LogOut />
        </div>
      </aside>

      {/* phone top bar */}
      <header className="sticky top-0 z-30 flex h-13 items-center gap-3 border-b border-line bg-bg/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur lg:hidden">
        <a href="/" aria-label="Lapboard home" className="flex min-h-9 items-center">
          <Wordmark />
        </a>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <QueueTick />
          {/* the tab bar keeps five sections; Live sits up here on phones */}
          <a
            href="/live"
            aria-current={active("/live") ? "page" : undefined}
            className={`flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors hover:bg-panel-2 ${
              liveNow || active("/live") ? "text-fg" : "text-muted"
            }`}
          >
            <Icon name="live" size={18} className={liveNow ? "text-accent" : ""} />
            Live
            {liveNow && <LiveDot />}
          </a>
          <a
            href="/shares"
            aria-label="Shared links"
            aria-current={active("/shares") ? "page" : undefined}
            className={`grid min-h-9 min-w-9 place-items-center rounded-md transition-colors hover:bg-panel-2 ${active("/shares") ? "text-fg" : "text-muted"}`}
          >
            <Icon name="share" size={17} />
          </a>
          <LogOut compact />
        </div>
      </header>

      {/* phone tab bar */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        {NAV.filter((n) => !PHONE_HIDDEN.has(n.href)).map((n) => {
          const on = active(n.href);
          return (
            <a
              key={n.href}
              href={n.href}
              aria-current={on ? "page" : undefined}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium ${on ? "text-fg" : "text-muted"}`}
            >
              {on && <span aria-hidden className="absolute inset-x-5 top-0 h-[2px] rounded-b bg-accent" />}
              <Icon name={n.icon} size={20} className={on ? "text-accent" : ""} />
              {n.label}
            </a>
          );
        })}
      </nav>
    </>
  );
}
