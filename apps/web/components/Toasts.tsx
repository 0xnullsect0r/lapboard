"use client";

import { useEffect, useState } from "react";

/**
 * Toasts for saves, queued jobs and errors. Anything can raise one with
 * toast("Saved."); a message can also survive a page load (toastNext) so a
 * save that navigates still says what happened. Confirmations go after 4 s;
 * errors stay until closed.
 */
type Kind = "ok" | "error";
interface Toast {
  id: number;
  kind: Kind;
  text: string;
}

const EVENT = "lapboard:toast";
const NEXT_KEY = "lapboard:toast";

export function toast(text: string, kind: Kind = "ok") {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { text, kind } }));
}

/** Shows the toast on the next page this tab loads. */
export function toastNext(text: string, kind: Kind = "ok") {
  try {
    sessionStorage.setItem(NEXT_KEY, JSON.stringify({ text, kind }));
  } catch {}
}

let seq = 0;

export function Toasts() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const add = (text: string, kind: Kind) => {
      const id = ++seq;
      setItems((cur) => [...cur.slice(-3), { id, kind, text }]);
      if (kind === "ok") setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), 4000);
    };
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; kind: Kind }>).detail;
      add(d.text, d.kind);
    };
    window.addEventListener(EVENT, on);
    try {
      const pending = sessionStorage.getItem(NEXT_KEY);
      if (pending) {
        sessionStorage.removeItem(NEXT_KEY);
        const d = JSON.parse(pending) as { text: string; kind: Kind };
        add(d.text, d.kind);
      }
    } catch {}
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const ok = items.filter((t) => t.kind === "ok");
  const errors = items.filter((t) => t.kind === "error");
  const item = (t: Toast) => (
    <div
      key={t.id}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border bg-panel px-4 py-3 text-sm shadow-[0_8px_30px_-12px_rgba(0,0,0,0.6)] ${
        t.kind === "error" ? "border-crit/70" : "border-line-strong"
      }`}
    >
      <span aria-hidden className={`mt-1.5 h-3 w-1.5 shrink-0 -skew-x-12 ${t.kind === "error" ? "bg-crit" : "bg-accent"}`} />
      <span className="min-w-0 flex-1 leading-snug">{t.text}</span>
      <button
        type="button"
        aria-label="Close message"
        onClick={() => setItems((cur) => cur.filter((x) => x.id !== t.id))}
        className="-my-1 -mr-2 grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[1000] grid gap-2 sm:left-auto sm:right-5 sm:bottom-5 sm:w-96">
      <div role="alert" className="grid gap-2">
        {errors.map(item)}
      </div>
      <div role="status" aria-live="polite" className="grid gap-2">
        {ok.map(item)}
      </div>
    </div>
  );
}
