"use client";

import { useEffect, useState } from "react";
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
export function VideoPanel({ id, initial, hasRaw }: { id: string; initial: Status; hasRaw: boolean }) {
  const [st, setSt] = useState<Status>(initial);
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
      <div className="grid gap-3">
        <video src={src} controls preload="metadata" playsInline className="aspect-video w-full bg-black" />
        <div className="flex flex-wrap gap-2">
          <a className={btnGhost} href={`${src}?download`}>
            DOWNLOAD VIDEO
          </a>
          {hasRaw && (
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "render" }}>
              RE-RENDER
            </ActionButton>
          )}
        </div>
      </div>
    );
  }
  const job = st.jobs.find((j) => j.kind === (st.status === "analyzing" ? "analyze" : "render"));
  const pct = job?.status === "running" ? Math.round(job.progress * 100) : 0;
  return (
    <div className="grid aspect-video w-full place-items-center border border-line bg-bg p-6">
      <div className="grid w-full max-w-md gap-4 text-center">
        <div className="label">{st.status === "analyzing" ? "ANALYZING TELEMETRY" : "OVERLAY VIDEO"}</div>
        <p className="text-xs leading-relaxed text-muted">{st.status === "analyzing" ? "Working out laps and sectors…" : MSG[st.video_status] ?? st.video_status}</p>
        {busy && (
          <div className="h-1.5 w-full bg-line">
            <div className="h-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(pct, 2)}%` }} />
          </div>
        )}
        {busy && job?.status === "running" && <div className="text-xs text-accent">{pct}% · {job.worker}</div>}
        {st.video_status === "failed" && job?.error && <pre className="max-h-32 overflow-auto whitespace-pre-wrap text-left text-[10px] text-crit">{job.error}</pre>}
        {(st.video_status === "failed" || st.video_status === "waiting") && hasRaw && (
          <div>
            <ActionButton url={`/api/sessions/${encodeURIComponent(id)}`} body={{ action: "render" }} className={btnGhost}>
              {st.video_status === "failed" ? "RETRY RENDER" : "RENDER NOW"}
            </ActionButton>
          </div>
        )}
      </div>
    </div>
  );
}
