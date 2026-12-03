"use client";

import { useState, type FormEvent, type ReactNode } from "react";

export interface Field {
  name: string;
  label: string;
  type: "email" | "password" | "text";
  autoComplete: string;
  hint?: string;
  defaultValue?: string;
}

/** Fleetboard's console-styled form: labelled mono inputs, one action, inline error. */
export function AuthForm({
  title,
  intro,
  fields,
  submit,
  onSubmit,
}: {
  title: string;
  intro?: ReactNode;
  fields: Field[];
  submit: string;
  onSubmit: (values: Record<string, string>) => Promise<string | null>;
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
      <header className="border-b border-line">
        <div className="flex items-center gap-2.5 px-4 py-3 sm:px-6">
          <svg width={26} height={26} viewBox="0 0 32 32" aria-hidden>
            <path d="M7 4h7l-5 24H2z" fill="var(--accent)" />
            <path d="M18 4h7l-5 24h-7z" fill="var(--fg)" opacity="0.9" />
            <path d="M28 18h3l-2 10h-3z" fill="var(--pb)" />
          </svg>
          <span className="font-display text-xl font-extrabold italic tracking-tight">
            LAP<span className="text-accent">BOARD</span>
          </span>
        </div>
        <div className="checker" />
      </header>
      <main className="grid flex-1 place-items-center px-4 py-10 sm:px-6">
       <div className="panel w-full max-w-md p-7">
        <h1 className="font-display text-3xl font-extrabold italic uppercase tracking-tight">{title}</h1>
        {intro && <div className="mt-3 text-sm leading-relaxed text-muted">{intro}</div>}
        <form onSubmit={handle} className="mt-7 grid gap-5" noValidate>
          {fields.map((f) => (
            <label key={f.name} className="grid gap-1.5">
              <span className="label">{f.label}</span>
              <input
                name={f.name}
                type={f.type}
                autoComplete={f.autoComplete}
                defaultValue={f.defaultValue}
                required
                className="rounded-lg border border-line-strong bg-bg px-3 py-2.5 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft"
              />
              {f.hint && <span className="text-[11px] text-dim">{f.hint}</span>}
            </label>
          ))}
          {error && (
            <p role="alert" className="flex items-center gap-2 text-sm text-crit">
              <span className="inline-block size-1.5 rounded-full bg-crit" />
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-accent px-5 py-2.5 font-display text-sm font-bold italic uppercase tracking-[0.12em] text-accent-ink shadow-[0_0_24px_-6px_var(--accent)] hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "WORKING…" : submit}
          </button>
        </form>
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
