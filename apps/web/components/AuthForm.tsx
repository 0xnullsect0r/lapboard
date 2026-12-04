"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { btnCls, inputCls } from "@/components/styles";
import { Icon, Wordmark } from "@/components/ui";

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
    <div className="flex min-h-dvh flex-col">
      <header className="px-5 py-5 sm:px-8">
        <Wordmark />
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-16 pt-[8vh] sm:items-center sm:pt-0">
        <div className="w-full max-w-sm">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{title}</h1>
          {intro && <div className="mt-2 text-sm leading-relaxed text-muted">{intro}</div>}
          {done ? (
            <div role="status" className="mt-8 text-sm leading-relaxed [&_a]:font-medium [&_a]:text-accent">
              {done}
            </div>
          ) : (
          <form onSubmit={handle} className="mt-8 grid gap-5" noValidate>
            {fields.map((f) => (
              <label key={f.name} className="grid gap-1.5">
                <span className="text-[13px] font-medium">{f.label}</span>
                <input
                  name={f.name}
                  type={f.type}
                  autoComplete={f.autoComplete}
                  defaultValue={f.defaultValue}
                  required
                  aria-invalid={error ? true : undefined}
                  className={`${inputCls} min-h-11`}
                />
                {f.hint && <span className="text-xs text-muted">{f.hint}</span>}
              </label>
            ))}
            {error && (
              <p role="alert" className="flex items-start gap-2 text-sm text-crit">
                <Icon name="alert" size={17} className="mt-px" />
                {error}
              </p>
            )}
            <button type="submit" disabled={busy} className={`${btnCls} mt-1 min-h-11 w-full`}>
              {busy ? "Working…" : submit}
            </button>
          </form>
          )}
          {footer && <div className="mt-6 text-sm text-muted [&_a]:font-medium [&_a]:text-accent">{footer}</div>}
        </div>
      </main>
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
