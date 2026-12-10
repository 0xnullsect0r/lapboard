/**
 * Shared class strings. A plain module so server components can use them too. Buttons and
 * inputs are the shared system's (vendor/brand/brand.css: .btn, .field-input); these only add
 * Lapboard's variants on top.
 */
const base = "btn whitespace-nowrap";
export const inputCls = "field-input";
/** The one primary action on a screen: filled with the accent, ink label. */
export const btnCls = `${base} btn-primary`;
/** Secondary actions: outlined. */
export const btnGhost = `${base} btn-secondary`;
/** Destructive: danger text, a danger edge on hover; the confirm step is the second click. */
export const btnDanger = `${base} btn-secondary text-danger hover:border-danger`;
/** Pressed / active state of a secondary toggle button. */
export const btnActive = `${base} btn-secondary border-accent-bright bg-ink-3 text-bone`;
/** Inline text action. */
export const linkCls = "link";
