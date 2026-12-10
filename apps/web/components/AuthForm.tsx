"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { btnCls, inputCls } from "@/components/styles";
import { Icon } from "@/components/ui";

export interface Field {
  name: string;
  label: string;
  type: "email" | "password" | "text";
  autoComplete: string;
  hint?: string;
  defaultValue?: string;
}

/** Sign-in style form: labelled inputs, one action, inline error. */
export function AuthForm({
  title,
  intro,
  fields,
  submit,
  onSubmit,
  footer,
  done,
}: {
  title: string;
  intro?: ReactNode;
  fields: Field[];
  submit: string;
  onSubmit: (values: Record<string, string>) => Promise<string | null>;
  /** Under the form: links to the other auth pages. */
  footer?: ReactNode;
  /** Shown instead of the form (e.g. "check your email" after signing up). */
  done?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  // A failed form moves focus to its summary at the top (the shared form rules).
  useEffect(() => {
    if (error) summary.current?.focus();
  }, [error]);

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const values = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    const err = await onSubmit(values).catch(() => "Network error. Is the server reachable?");
    setError(err);
    setBusy(false);
  }

  return (
    <div>
      <p className="label">Lapboard account</p>
      <h1 className="mt-2 font-mono text-[28px] font-bold leading-[1.1] tracking-[-0.01em]">{title}</h1>
      {intro && <div className="mt-3 text-[15px] leading-relaxed text-paper">{intro}</div>}
      {done ? (
        <div role="status" className="form-done mt-8 text-[15px] leading-relaxed [&_a]:text-accent-bright [&_a]:underline">
          {done}
        </div>
      ) : (
        <form onSubmit={handle} className="form mt-8" noValidate aria-describedby={error ? "auth-error" : undefined}>
          {error && (
            <div ref={summary} tabIndex={-1} id="auth-error" role="alert" className="form-summary flex items-start gap-2 text-sm">
              <Icon name="alert" size={17} className="mt-px shrink-0 text-danger" />
              {error}
            </div>
          )}
          {fields.map((f) => (
            <label key={f.name} className="field">
              <span className="field__label">{f.label}</span>
              <input
                name={f.name}
                type={f.type}
                autoComplete={f.autoComplete}
                defaultValue={f.defaultValue}
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "auth-error" : undefined}
                className={inputCls}
              />
              {f.hint && <span className="field__hint">{f.hint}</span>}
            </label>
          ))}
          <button type="submit" disabled={busy} className={`${btnCls} w-full`}>
            {busy ? "Working…" : submit}
          </button>
        </form>
      )}
      {footer && <div className="mt-8 border-t border-line pt-6 text-sm leading-relaxed text-paper [&_a]:text-accent-bright [&_a]:underline [&_a]:underline-offset-2">{footer}</div>}
    </div>
  );
}

export async function postJson(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
