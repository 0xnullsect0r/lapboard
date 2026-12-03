"use client";

import { useState, type ReactNode } from "react";
import { postJson } from "@/components/AuthForm";

export const inputCls = "w-full rounded-lg border border-line-strong bg-bg px-3 py-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft";
export const btnCls = "rounded-lg bg-accent px-5 py-2 font-display text-sm font-bold italic uppercase tracking-[0.12em] text-accent-ink shadow-[0_0_24px_-6px_var(--accent)] hover:brightness-110 disabled:opacity-50";
export const btnGhost = "rounded-lg border border-line-strong px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.12em] text-muted hover:border-accent hover:text-accent disabled:opacity-50";
export const btnDanger = "rounded-lg border border-crit/60 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.12em] text-crit hover:bg-crit hover:text-white disabled:opacity-50";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-relaxed text-dim">{hint}</span>}
    </label>
  );
}

/** A button that posts JSON and reloads (or redirects) on success. */
export function ActionButton({
  url,
  body,
  method = "POST",
  children,
  confirm,
  className = btnGhost,
}: {
  url: string;
  body?: unknown;
  method?: string;
  children: ReactNode;
  confirm?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        className={className}
        onClick={async () => {
          if (confirm && !armed) {
            setArmed(true);
            setTimeout(() => setArmed(false), 4000);
            return;
          }
          setBusy(true);
          setErr(null);
          const { ok, data } = await postJson(url, body ?? {}, method);
          setBusy(false);
          if (!ok) return setErr(String(data.error ?? "Failed."));
          if (typeof data.redirect === "string") window.location.href = data.redirect;
          else window.location.reload();
        }}
      >
        {busy ? "WORKING…" : armed ? confirm : children}
      </button>
      {err && <span className="text-[11px] text-crit">{err}</span>}
    </span>
  );
}

/** Generic save form: collects named inputs, coerces by data-type, posts JSON. */
export function JsonForm({
  url,
  method = "POST",
  children,
  submit = "SAVE",
  onDone,
}: {
  url: string;
  method?: string;
  children: ReactNode;
  submit?: string;
  onDone?: (data: Record<string, unknown>) => void;
}) {
  const [state, setState] = useState<{ busy: boolean; msg: string | null; err: boolean }>({ busy: false, msg: null, err: false });
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const body: Record<string, unknown> = {};
        for (const el of Array.from(e.currentTarget.elements) as HTMLInputElement[]) {
          if (!el.name) continue;
          const t = el.dataset.type;
          if (el.type === "checkbox") body[el.name] = el.checked;
          else if (t === "number") body[el.name] = el.value === "" ? null : Number(el.value);
          else if (t === "percent") body[el.name] = Number(el.value) / 100;
          else body[el.name] = el.value;
        }
        setState({ busy: true, msg: null, err: false });
        const { ok, data } = await postJson(url, body, method);
        setState({ busy: false, msg: ok ? "Saved." : String(data.error ?? "Failed."), err: !ok });
        if (ok) onDone?.(data);
      }}
    >
      {children}
      <div className="flex items-center gap-4">
        <button type="submit" disabled={state.busy} className={btnCls + " justify-self-start"}>
          {state.busy ? "SAVING…" : submit}
        </button>
        {state.msg && <span className={`text-xs ${state.err ? "text-crit" : "text-ok"}`}>{state.msg}</span>}
      </div>
    </form>
  );
}
