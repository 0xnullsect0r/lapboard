import type { ReactNode } from "react";

/**
 * A titled section. No card: a heading, an optional note on the right, and the
 * content. Hierarchy comes from type and spacing; frames are kept for real surfaces.
 */
export function Panel({ title, right, children, className = "", id }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`min-w-0 ${className}`} id={id}>
      {(title || right) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
          {title && <h2 className="label-rule__text">&mdash; {title} &mdash;</h2>}
          <div className="label-rule__line min-w-6" aria-hidden />
          {right && <div className="text-xs text-paper">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A number with its label: label above, value in timing numerals, one-line note. */
export function Readout({
  label,
  value,
  sub,
  tone = "fg",
  size = "md",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "fg" | "accent" | "pb" | "ok" | "crit" | "slow" | "muted";
  size?: "lg" | "md" | "sm";
}) {
  // Data colours stay in charts and strips: a personal best reads as words here, not purple.
  const color = { fg: "text-bone", accent: "text-accent-bright", pb: "text-bone", ok: "text-ok", crit: "text-danger", slow: "text-bone", muted: "text-paper" }[tone];
  const sz = { lg: "text-[30px] sm:text-[40px] leading-none", md: "text-[24px] sm:text-[28px] leading-none", sm: "text-base sm:text-lg leading-tight" }[size];
  return (
    <div className="min-w-0">
      <dt className="label">{label}</dt>
      <dd className={`timing mt-2 truncate ${sz} ${color}`}>{value}</dd>
      {sub && <dd className="mt-1 truncate text-xs text-paper">{sub}</dd>}
    </div>
  );
}

/** Page title. `eyebrow` is context (a back link or what this page is), `meta` a quiet line under the title. */
export function PageHead({ eyebrow, title, meta, right }: { eyebrow?: ReactNode; title: ReactNode; meta?: ReactNode; right?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        {eyebrow && <div className="label mb-2 [&_a]:hover:text-bone">{eyebrow}</div>}
        <h1 className="font-mono text-[28px] font-bold leading-[1.05] tracking-[-0.01em] text-balance sm:text-[36px]">{title}</h1>
        {meta && <div className="mt-2 text-sm text-paper">{meta}</div>}
      </div>
      {right}
    </header>
  );
}

/** A settings group: what it is and why on the left, the controls on the right. */
export function Group({ title, description, children, id }: { title: ReactNode; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="grid scroll-mt-28 gap-x-12 gap-y-4 border-t border-line py-8 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <div>
        <h2 className="h3">{title}</h2>
        {description && <div className="mt-2 text-sm leading-relaxed text-paper [&_a]:text-accent-bright [&_a]:underline [&_a]:underline-offset-2">{description}</div>}
      </div>
      <div className="min-w-0 max-w-2xl">{children}</div>
    </section>
  );
}

/** Nothing here yet: says why, and what to do. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="border border-line-strong bg-ink-2 px-4 py-5 text-sm leading-relaxed text-paper [&_a]:text-accent-bright [&_a]:underline [&_a]:underline-offset-2">{children}</div>;
}

/** Back link used as a page eyebrow. */
export function Back({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="inline-flex min-h-6 items-center gap-1 text-paper hover:text-bone">
      <Icon name="chevron-left" size={14} />
      {children}
    </a>
  );
}

export const STATUS_LABEL: Record<string, string> = {
  uploading: "Uploading",
  analyzing: "Analysing",
  ready: "Ready",
  failed: "Failed",
};
export const VIDEO_LABEL: Record<string, string> = {
  none: "No video",
  waiting: "Video waiting",
  queued: "Render queued",
  rendering: "Rendering",
  ready: "Video ready",
  failed: "Render failed",
  needs_input: "Needs field setup",
};

/** A status word with a small shape, so the state never rests on colour alone. */
export function Status({ tone, children }: { tone: "ok" | "crit" | "muted" | "accent" | "slow"; children: ReactNode }) {
  // "slow" is a warning on the chrome: words and a hollow mark, not the data yellow.
  const c = { ok: "text-ok", crit: "text-danger", muted: "text-paper", accent: "text-accent-bright", slow: "text-bone" }[tone];
  const dot = { ok: "bg-ok", crit: "bg-danger", muted: "bg-label", accent: "bg-accent-bright", slow: "border border-bone" }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[11px] font-medium uppercase tracking-[0.08em] ${c}`}>
      <span aria-hidden className={`size-1.5 shrink-0 ${tone === "crit" ? "rotate-45" : ""} ${dot}`} />
      {children}
    </span>
  );
}

export const videoTone = (v: string): "ok" | "crit" | "muted" | "accent" =>
  v === "ready" ? "ok" : v === "failed" || v === "needs_input" ? "crit" : v === "queued" || v === "rendering" ? "accent" : "muted";
export const statusTone = (v: string): "ok" | "crit" | "muted" | "accent" => (v === "ready" ? "ok" : v === "failed" ? "crit" : v === "analyzing" || v === "uploading" ? "accent" : "muted");

/* ---------------------------------------------------------------- icons (Lucide shapes, 1.75 stroke) */

const PATHS: Record<string, ReactNode> = {
  board: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <path d="M4 22v-7" />
    </>
  ),
  tracks: (
    <>
      <circle cx="6" cy="19" r="3" />
      <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
      <circle cx="18" cy="5" r="3" />
    </>
  ),
  sessions: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  sim: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2" />
      <path d="M3.5 10.5c3-1 5.5-1.5 8.5-1.5s5.5.5 8.5 1.5M10.5 13.5 7 20M13.5 13.5 17 20" />
    </>
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M17 8l-5-5-5 5M12 3v12" />
    </>
  ),
  settings: <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" />,
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4M12 16h.01" />
    </>
  ),
  x: <path d="M18 6 6 18M6 6l12 12" />,
  download: <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />,
  "chevron-left": <path d="m15 18-6-6 6-6" />,
  "chevron-right": <path d="m9 18 6-6-6-6" />,
  "chevron-up": <path d="m18 15-6-6-6 6" />,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  "arrow-right": <path d="M5 12h14M12 5l7 7-7 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  locate: (
    <>
      <path d="M2 12h3M19 12h3M12 2v3M12 19v3" />
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  pencil: <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  live: (
    <>
      <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
      <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
      <circle cx="12" cy="12" r="2" />
      <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
      <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  copy: (
    <>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </>
  ),
  "volume-on": (
    <>
      <path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z" />
      <path d="M16 9a5 5 0 0 1 0 6M19.4 18.4a9 9 0 0 0 0-12.8" />
    </>
  ),
  "volume-off": (
    <>
      <path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z" />
      <path d="M22 9l-6 6M16 9l6 6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  share: (
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98" />
    </>
  ),
  phone: (
    <>
      <rect width="14" height="20" x="5" y="2" rx="2" />
      <path d="M12 18h.01" />
    </>
  ),
};

export function Icon({ name, size = 18, className = "" }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}>
      {PATHS[name]}
    </svg>
  );
}

/** The mark: three slanted timing bars on a square, in the site's accent and bone. */
export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="31" height="31" x="0.5" y="0.5" className="fill-ink stroke-edge" />
      <path d="M9 6h6l-4.5 20H4.5z" className="fill-accent-bright" />
      <path d="M18 6h6l-4.5 20h-6z" className="fill-bone" />
      <path d="M27 17h2.5l-2 9H25z" className="fill-bone" />
    </svg>
  );
}

/** The name, set like every site's: mono, bold, uppercase, tracked. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <Logo />
      <span className="font-mono text-[15px] font-bold uppercase tracking-[0.08em] text-bone">Lapboard</span>
    </span>
  );
}
