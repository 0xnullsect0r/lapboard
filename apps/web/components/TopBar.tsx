"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

function NavLink({ href, label }: { href: string; label: string }) {
  const path = usePathname();
  const active = href === "/" ? path === "/" : path.startsWith(href);
  return (
    <a href={href} className={`border-b py-0.5 ${active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}>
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
  if (!jobs || (!running && !queued)) return <span className="text-dim">IDLE</span>;
  return (
    <span className="flex items-center gap-2" title={running ? `${running.kind} · ${running.title}` : undefined}>
      <span className="tick-live size-1.5 bg-accent" />
      {running ? `${running.kind === "render" ? "RENDERING" : "ANALYZING"} ${Math.round(running.progress * 100)}%` : "QUEUED"}
      {queued > 0 && running ? <span className="text-dim">+{queued}</span> : null}
    </span>
  );
}

export function TopBar({ tracks, current }: { tracks: { id: number; name: string }[]; current: number | null }) {
  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-line px-4 py-3 text-xs sm:px-6">
      <a href="/" className="font-mono text-sm font-bold tracking-[0.35em] text-fg">
        LAPBOARD
      </a>
      <nav className="flex flex-wrap gap-5 tracking-widest">
        <NavLink href="/" label="BOARD" />
        <NavLink href="/tracks" label="TRACKS" />
        <NavLink href="/sessions" label="SESSIONS" />
        <NavLink href="/upload" label="UPLOAD" />
        <NavLink href="/settings" label="SETTINGS" />
      </nav>
      <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-1 tracking-wider text-muted">
        {tracks.length > 1 && (
          <label className="flex items-center gap-2">
            <span className="sr-only">Track</span>
            <select
              defaultValue={current ?? ""}
              onChange={(e) => (window.location.href = `/tracks/${e.target.value}`)}
              className="border border-line-strong bg-panel px-2 py-1 text-xs text-fg"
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
          <button type="submit" className="tracking-widest text-muted hover:text-fg">
            LOGOUT
          </button>
        </form>
      </div>
    </header>
  );
}
