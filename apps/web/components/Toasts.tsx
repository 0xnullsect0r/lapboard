"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui";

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
      className="pointer-events-auto flex items-start gap-3 rounded-lg border border-line-strong bg-panel py-3 pl-3.5 pr-2 text-sm text-fg shadow-[0_10px_30px_-12px_rgba(0,0,0,0.55)]"
    >
      <span className={`mt-px ${t.kind === "error" ? "text-crit" : "text-ok"}`}>
        <Icon name={t.kind === "error" ? "alert" : "check"} size={18} />
      </span>
      <span className="min-w-0 flex-1 leading-snug">
        <span className="sr-only">{t.kind === "error" ? "Error: " : ""}</span>
        {t.text}
      </span>
      <button
        type="button"
        aria-label="Close message"
        onClick={() => setItems((cur) => cur.filter((x) => x.id !== t.id))}
        className="-my-1.5 grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
      >
        <Icon name="x" size={16} />
      </button>
    </div>
  );
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[1000] grid gap-2 sm:left-auto sm:right-6 sm:w-96 lg:bottom-6">
      <div role="alert" className="grid gap-2">
        {errors.map(item)}
      </div>
      <div role="status" aria-live="polite" className="grid gap-2">
        {ok.map(item)}
      </div>
    </div>
  );
}
