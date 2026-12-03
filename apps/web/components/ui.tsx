import type { ReactNode } from "react";

export function Panel({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border border-line bg-panel ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-2">
          <h2 className="label">{title}</h2>
          {right && <div className="text-[11px] text-muted">{right}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Readout({ label, value, sub, tone = "fg" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "fg" | "accent" | "pb" | "ok" }) {
  const color = { fg: "text-fg", accent: "text-accent", pb: "text-pb", ok: "text-ok" }[tone];
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={`mt-1 truncate font-mono text-2xl font-bold sm:text-3xl ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

export function PageHead({ eyebrow, title, right }: { eyebrow?: ReactNode; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="label mb-1">{eyebrow}</div>}
        <h1 className="font-display text-3xl font-medium tracking-tight sm:text-4xl">{title}</h1>
      </div>
      {right}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="border border-dashed border-line-strong px-4 py-10 text-center text-xs leading-relaxed text-muted">{children}</div>;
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
