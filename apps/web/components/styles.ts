/** Shared class strings. A plain module so server components can use them too. */
const base =
  "inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3.5 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45";
export const inputCls =
  "w-full min-h-9 rounded-md border border-line-strong bg-bg px-3 py-1.5 text-base text-fg outline-none transition-colors duration-150 placeholder:text-dim hover:border-dim focus:border-accent focus:ring-2 focus:ring-accent-soft sm:text-sm aria-[invalid=true]:border-crit";
/** The one primary action on a screen. */
export const btnCls = `${base} bg-accent text-accent-ink hover:bg-[color-mix(in_srgb,var(--accent)_86%,var(--fg))]`;
/** Secondary actions. */
export const btnGhost = `${base} border border-line-strong bg-panel text-fg hover:border-dim hover:bg-panel-2`;
/** Destructive: red text, a red edge on hover; the confirm step is the second click. */
export const btnDanger = `${base} border border-line-strong bg-panel text-crit hover:border-crit hover:bg-[color-mix(in_srgb,var(--crit)_10%,var(--panel))]`;
/** Pressed / active state of a secondary toggle button. */
export const btnActive = `${base} border border-accent bg-accent-soft text-fg`;
/** Inline text action. */
export const linkCls = "font-medium text-accent underline-offset-4 hover:underline";
