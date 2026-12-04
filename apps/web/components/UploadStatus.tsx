"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { fmtAgo, fmtBytesOf, fmtEta, fmtSpeed, progressLine, type FileProgress, type UploadProgress, type UploadsBody } from "@/lib/upload-progress";

/**
 * Upload progress on the website (docs/spec/website.md, "Upload status").
 * Every component reading the same URL shares one poller, which runs every
 * POLL_MS only while something is uploading and the tab is visible.
 */
export const POLL_MS = 4000;

interface Store {
  data: UploadsBody;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
}
const stores = new Map<string, Store>();

function storeFor(url: string, initial: UploadsBody): Store {
  let s = stores.get(url);
  if (!s) {
    s = { data: initial, listeners: new Set(), timer: null };
    stores.set(url, s);
  } else if (initial.now > s.data.now) {
    s.data = initial;
  }
  return s;
}

function schedule(url: string, s: Store) {
  const want = s.listeners.size > 0 && s.data.uploads.length > 0;
  if (want && !s.timer) {
    s.timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
        if (!r.ok) return;
        s.data = (await r.json()) as UploadsBody;
        for (const l of s.listeners) l();
        schedule(url, s);
      } catch {
        /* offline for a moment: try again next tick */
      }
    }, POLL_MS);
  } else if (!want && s.timer) {
    clearInterval(s.timer);
    s.timer = null;
  }
}

/**
 * The uploads in progress, live. `onGone` runs when one finishes (or is
 * deleted): "refresh" re-renders the server page, "reload" reloads it.
 */
export function useUploads(initial: UploadsBody, session?: string, onGone?: "refresh" | "reload"): UploadsBody {
  const url = session ? `/api/uploads?session=${encodeURIComponent(session)}` : "/api/uploads";
  const s = storeFor(url, initial);
  const data = useSyncExternalStore(
    (l) => {
      s.listeners.add(l);
      schedule(url, s);
      return () => {
        s.listeners.delete(l);
        schedule(url, s);
      };
    },
    () => s.data,
    () => initial,
  );
  const router = useRouter();
  const prev = useRef<string[]>(data.uploads.map((u) => u.id));
  useEffect(() => {
    const ids = data.uploads.map((u) => u.id);
    const gone = prev.current.some((id) => !ids.includes(id));
    prev.current = ids;
    if (!gone || !onGone) return;
    if (onGone === "reload") window.location.reload();
    else router.refresh();
  }, [data, onGone, router]);
  return data;
}

/** A slim bar: accent while moving, grey while paused, green when done. */
export function UploadBar({ pct, paused, done, label, className = "" }: { pct: number; paused?: boolean; done?: boolean; label: string; className?: string }) {
  const fill = done ? "bg-ok" : paused ? "bg-dim" : "bg-accent";
  return (
    <div className={`h-1 w-full overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className={`h-full rounded-full ${fill} transition-[width] duration-700`} style={{ width: `${Math.max(pct, 1)}%` }} />
    </div>
  );
}

/** "1 upload in progress" (or nothing), linking to the sessions list. */
export function UploadsNote({ initial, className = "" }: { initial: UploadsBody; className?: string }) {
  const { uploads } = useUploads(initial, undefined, "refresh");
  if (!uploads.length) return null;
  const paused = uploads.every((u) => u.paused);
  const one = uploads.length === 1 ? uploads[0] : null;
  return (
    <a
      href={one ? `/sessions/${encodeURIComponent(one.id)}` : "/sessions"}
      className={`inline-flex min-h-8 items-center gap-2 rounded-md border border-line bg-panel px-3 text-[13px] text-muted hover:border-line-strong hover:text-fg ${className}`}
    >
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${paused ? "bg-dim" : "animate-pulse bg-accent"}`} />
      <span className="text-fg">
        {uploads.length} {uploads.length === 1 ? "upload" : "uploads"} {paused ? "paused" : "in progress"}
      </span>
      {one && <span className="tnum">· {one.pct}%</span>}
    </a>
  );
}

/** Under a session's date in the sessions list. */
export function UploadRow({ id, initial }: { id: string; initial: UploadsBody }) {
  const { uploads } = useUploads(initial, undefined, "refresh");
  const u = uploads.find((x) => x.id === id);
  if (!u) return null;
  return (
    <div className="mt-1.5 grid max-w-md gap-1">
      <UploadBar pct={u.pct} paused={u.paused} done={u.done} label={`Upload progress, ${u.pct}%`} />
      <div className={`text-xs tnum ${u.paused ? "text-dim" : "text-muted"}`}>{progressLine(u)}</div>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { csv: "CSV", video: "Video", tad: "TAD", txt: "Notes" };

function FileLine({ f }: { f: FileProgress }) {
  const tone = f.done ? "text-ok" : f.paused ? "text-dim" : "text-muted";
  let state: string;
  if (f.done) state = "Done";
  else if (f.paused) state = `Paused · last data ${fmtAgo(f.idle ?? 0)}`;
  else if (f.speed != null) state = `${fmtSpeed(f.speed)}${f.eta != null ? ` · ${fmtEta(f.eta)}` : ""}`;
  else if (f.received === 0 && (f.idle ?? 0) < 30) state = "Waiting to start";
  else state = f.idle != null && f.idle >= 30 ? `Last data ${fmtAgo(f.idle)}` : "Measuring speed…";
  return (
    <li className="grid gap-x-4 gap-y-1.5 border-b border-line py-3 sm:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,16rem)] sm:items-center">
      <span className="flex items-center gap-2 sm:block">
        <span className="rounded-sm bg-panel-2 px-1.5 py-0.5 font-mono text-xs uppercase text-muted">{KIND_LABEL[f.kind] ?? f.kind}</span>
        <span className="truncate text-[13px] sm:hidden">{f.name}</span>
      </span>
      <div className="grid min-w-0 gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="hidden truncate sm:block" title={f.name}>
            {f.name}
          </span>
          <span className="shrink-0 tnum text-muted">
            <span className={f.done ? "text-ok" : "text-fg"}>{f.pct}%</span> · {fmtBytesOf(f.received, f.size)}
          </span>
        </div>
        <UploadBar pct={f.pct} paused={f.paused} done={f.done} label={`${KIND_LABEL[f.kind] ?? f.kind} upload, ${f.pct}%`} />
      </div>
      <span className={`text-xs tnum sm:text-right ${tone}`}>{state}</span>
    </li>
  );
}

/** What happens once the bytes are in, as lib/ingest.ts does it. */
function nextStep(u: UploadProgress, autoRender: boolean): string {
  const video = u.files.some((f) => f.kind === "video");
  if (u.done) return "Every file is in. Waiting for the phone to finish the upload; analysis starts then.";
  const after = video
    ? autoRender
      ? "Analysis starts once every file is in, the video included; the overlay video renders right after."
      : "Analysis starts once every file is in, the video included. Auto-render is off, so start the overlay render from this page afterwards."
    : "Analysis starts as soon as the upload is complete.";
  return u.paused ? `${after} The phone pauses when it loses signal, or off Wi-Fi with Wi-Fi only on; it resumes where it stopped.` : after;
}

/** The session page's panel, shown while the session is uploading. */
export function UploadPanel({ id, initial }: { id: string; initial: UploadsBody }) {
  const { uploads, autoRender } = useUploads(initial, id, "reload");
  const u = uploads.find((x) => x.id === id);
  if (!u) return null;
  return (
    <section aria-label="Upload" className="mb-8 rounded-md border border-line bg-panel px-4 pb-1 pt-4 sm:px-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold leading-6">{u.done ? "Upload finishing" : u.paused ? "Upload paused" : "Uploading"}</h2>
        <span className={`text-xs tnum ${u.paused ? "text-dim" : "text-muted"}`}>{progressLine(u, "").replace(/^Paused · /, "")}</span>
      </div>
      <UploadBar pct={u.pct} paused={u.paused} done={u.done} label={`Upload progress, ${u.pct}%`} className="mt-2.5 h-1.5" />
      <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-muted">{nextStep(u, autoRender)}</p>
      <ul className="mt-2 [&>li:last-child]:border-b-0">
        {u.files.map((f) => (
          <FileLine key={f.kind} f={f} />
        ))}
      </ul>
    </section>
  );
}
