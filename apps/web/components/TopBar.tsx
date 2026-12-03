"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

function NavLink({ href, label }: { href: string; label: string }) {
  const path = usePathname();
  const active = href === "/" ? path === "/" : path.startsWith(href);
  return (
    <a
      href={href}
      className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 font-display text-[13px] font-bold italic uppercase tracking-[0.1em] transition-colors ${
        active ? "bg-accent text-accent-ink" : "text-muted hover:bg-panel-2 hover:text-fg"
      }`}
    >
      {label}
    </a>
  );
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
      <span className="flex items-center gap-2 text-dim">
        <span className="size-1.5 rounded-full bg-dim" />
        IDLE
      </span>
    );
  return (
    <span className="flex items-center gap-2" title={running ? `${running.kind} · ${running.title}` : undefined}>
      <span className="tick-live size-2 bg-accent" />
      {running ? `${running.kind === "render" ? "RENDERING" : "ANALYZING"} ${Math.round(running.progress * 100)}%` : "QUEUED"}
      {queued > 0 && running ? <span className="text-dim">+{queued}</span> : null}
    </span>
  );
}

/** Two skewed bars: a cyan lap and a white sector. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M7 4h7l-5 24H2z" fill="var(--accent)" />
      <path d="M18 4h7l-5 24h-7z" fill="var(--fg)" opacity="0.9" />
      <path d="M28 18h3l-2 10h-3z" fill="var(--pb)" />
    </svg>
  );
}

export function TopBar({ tracks, current }: { tracks: { id: number; name: string }[]; current: number | null }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
     <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-xs sm:px-6">
      <a href="/" className="flex items-center gap-2.5" aria-label="Lapboard home">
        <Logo />
        <span className="font-display text-xl font-extrabold italic tracking-tight text-fg">
          LAP<span className="text-accent">BOARD</span>
        </span>
      </a>
      <nav aria-label="Main" className="order-last -mx-4 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto px-4 pb-0.5 sm:order-none sm:mx-0 sm:w-auto sm:px-0">
        <NavLink href="/" label="BOARD" />
        <NavLink href="/tracks" label="TRACKS" />
        <NavLink href="/sessions" label="SESSIONS" />
        <NavLink href="/upload" label="UPLOAD" />
        <NavLink href="/settings" label="SETTINGS" />
      </nav>
      <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-1 font-display text-[13px] font-semibold uppercase tracking-wider text-muted">
        {tracks.length > 1 && (
          <label className="flex items-center gap-2">
            <span className="sr-only">Track</span>
            <select
              defaultValue={current ?? ""}
              onChange={(e) => (window.location.href = `/tracks/${e.target.value}`)}
              className="rounded-full border border-line-strong bg-panel px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-wider text-fg"
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <QueueTick />
        <form action="/api/auth/logout" method="post">
          <button type="submit" className="font-display font-semibold uppercase tracking-widest text-muted hover:text-crit">
            Log out
          </button>
        </form>
      </div>
     </div>
     <div className="checker" />
    </header>
  );
}
