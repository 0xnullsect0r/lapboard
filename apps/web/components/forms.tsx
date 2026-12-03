"use client";

import { useState, type ReactNode } from "react";
import { postJson } from "@/components/AuthForm";

import { btnCls, btnGhost } from "@/components/styles";

export { btnActive, btnCls, btnDanger, btnGhost, inputCls } from "@/components/styles";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1.5">
      <span className="text-[13px] font-medium text-fg">{label}</span>
      {children}
      {hint && <span className="text-xs leading-relaxed text-muted [&_a]:text-accent">{hint}</span>}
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
        {busy ? "Working…" : armed ? confirm : children}
      </button>
      {err && <span role="alert" className="text-xs text-crit">{err}</span>}
    </span>
  );
}

/** Generic save form: collects named inputs, coerces by data-type, posts JSON. */
export function JsonForm({
  url,
  method = "POST",
  children,
  submit = "Save",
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
      <div className="flex items-center gap-4 pt-1">
        <button type="submit" disabled={state.busy} className={btnCls + " justify-self-start"}>
          {state.busy ? "Saving…" : submit}
        </button>
        {state.msg && <span role="status" className={`text-[13px] ${state.err ? "text-crit" : "text-ok"}`}>{state.msg}</span>}
      </div>
    </form>
  );
}
