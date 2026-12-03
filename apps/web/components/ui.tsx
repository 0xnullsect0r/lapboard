import type { ReactNode } from "react";

export function Panel({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel overflow-hidden ${className}`}>
      {(title || right) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-5 py-3">
          <h2 className="tag">{title}</h2>
          {right && <div className="text-xs text-muted">{right}</div>}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Readout({ label, value, sub, tone = "fg" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "fg" | "accent" | "pb" | "ok" }) {
  const color = { fg: "text-fg", accent: "text-accent", pb: "text-pb", ok: "text-ok" }[tone];
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={`timing mt-1 truncate text-3xl sm:text-4xl ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function PageHead({ eyebrow, title, right }: { eyebrow?: ReactNode; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="label mb-1 text-accent">{eyebrow}</div>}
        <h1 className="font-display text-4xl font-extrabold italic uppercase tracking-tight sm:text-5xl">{title}</h1>
      </div>
      {right}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line-strong px-4 py-10 text-center text-sm leading-relaxed text-muted">{children}</div>;
}

export const STATUS_LABEL: Record<string, string> = {
  uploading: "UPLOADING",
  analyzing: "ANALYZING",
  ready: "READY",
  failed: "FAILED",
};
export const VIDEO_LABEL: Record<string, string> = {
  none: "NO VIDEO",
  waiting: "VIDEO WAITING",
  queued: "RENDER QUEUED",
  rendering: "RENDERING",
  ready: "VIDEO READY",
  failed: "RENDER FAILED",
  needs_input: "NEEDS CHANNEL SETUP",
};
