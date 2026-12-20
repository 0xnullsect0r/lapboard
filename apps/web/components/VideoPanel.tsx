"use client";

import { useEffect, useRef, useState } from "react";
import { ActionButton, btnGhost } from "@/components/forms";

interface Status {
  status: string;
  video_status: string;
  jobs: { kind: string; status: string; progress: number; error: string; worker: string }[];
}

const MSG: Record<string, string> = {
  none: "This recording has no video. Upload the .mp4 with it to get an overlay render.",
  waiting: "The video is uploaded. Auto-render is off, so start the render below.",
  queued: "Render queued. It starts as soon as the worker is free.",
  rendering: "Rendering the overlay…",
  failed: "The render failed.",
  needs_input: "This log has data fields Lapboard hasn't seen before. Choose how to show them (below) and the render starts.",
};

/** The overlay video once rendered; until then, live render status. */
/** `rawGone`: why re-rendering isn't possible (the original video was removed), shown on a disabled button. */
export function VideoPanel({
  id,
  initial,
  hasRaw,
  videoUploading = false,
  rawGone = null,
  chapters = [],
  noneMessage,
}: {
  id: string;
  initial: Status;
  hasRaw: boolean;
  videoUploading?: boolean;
  rawGone?: string | null;
  /** Sim sessions: one clip per lap in the video; buttons jump to each (docs/spec/sim.md). */
  chapters?: { label: string; start: number }[];
  noneMessage?: string;
}) {
  const [st, setSt] = useState<Status>(initial);
  const vref = useRef<HTMLVideoElement>(null);
  const busy = st.status === "analyzing" || st.video_status === "queued" || st.video_status === "rendering";
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { headers: { accept: "application/json" } });
      if (!r.ok) return;
      const next = (await r.json()) as Status;
      if (next.video_status === "ready" || next.status !== st.status) window.location.reload();
      setSt(next);
    }, 3000);
    return () => clearInterval(t);
  }, [busy, id, st.status]);

  const src = `/api/sessions/${encodeURIComponent(id)}/file/render`;
  if (st.video_status === "ready") {
    return (
      <div className="grid content-start gap-3">
        <video ref={vref} src={src} controls preload="metadata" playsInline className="aspect-video w-full bg-ink" />
        {chapters.length > 1 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Laps in this video">
            {chapters.map((c) => (
              <button
                key={c.label}
                type="button"
                className="border border-line px-2 py-1 text-xs text-paper hover:border-accent-bright hover:text-bone"
                onClick={() => {
                  if (!vref.current) return;
                  vref.current.currentTime = c.start;
                  void vref.current.play();
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <a className={btnGhost} href={`${src}?download`}>
            Download video
          </a>
          {hasRaw && (
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "render" }}>
              Re-render
            </ActionButton>
          )}
          {!hasRaw && rawGone && (
            <button type="button" disabled aria-describedby={`rawgone-${id}`} title={rawGone} className={`${btnGhost} cursor-not-allowed opacity-50`}>
              Re-render
            </button>
          )}
        </div>
        {!hasRaw && rawGone && (
          <p id={`rawgone-${id}`} className="text-xs text-paper">
            {rawGone}
          </p>
        )}
      </div>
    );
  }
  const job = st.jobs.find((j) => j.kind === (st.status === "analyzing" ? "analyze" : "render"));
  const pct = job?.status === "running" ? Math.round(job.progress * 100) : 0;
  return (
    <div className="grid min-h-40 w-full content-center border border-line bg-ink-2 p-5 sm:aspect-video sm:p-10">
      <div className="grid w-full max-w-md gap-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="text-paper">
            <rect x="2" y="5" width="15" height="14" rx="2" />
            <path d="m17 10 5-3v10l-5-3" />
          </svg>
          {st.status === "analyzing" ? "Analysing telemetry" : "Overlay video"}
        </div>
        <p className="text-sm leading-relaxed text-paper">{st.status === "analyzing"
            ? "Working out laps and sectors…"
            : videoUploading && st.status === "uploading"
              ? "The video is still uploading. The overlay renders after the analysis, once every file is in."
              : (st.video_status === "none" && noneMessage) || (MSG[st.video_status] ?? st.video_status)}</p>
        {busy && (
          <div className="h-1.5 w-full overflow-hidden bg-line" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(pct, 2)}%` }} />
          </div>
        )}
        {busy && job?.status === "running" && <div className="text-xs text-paper tnum">
            <span className="text-bone">{pct}%</span> · {job.worker}
          </div>}
        {st.video_status === "failed" && job?.error && <pre className="max-h-32 overflow-auto whitespace-pre-wrap bg-ink p-2 text-left font-mono text-xs text-danger">{job.error}</pre>}
        {(st.video_status === "failed" || st.video_status === "waiting") && hasRaw && (
          <div>
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "render" }} className={btnGhost}>
              {st.video_status === "failed" ? "Retry render" : "Render now"}
            </ActionButton>
          </div>
        )}
      </div>
    </div>
  );
}
