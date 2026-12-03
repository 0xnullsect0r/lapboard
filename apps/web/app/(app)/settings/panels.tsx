"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, btnDanger, btnGhost, Field, inputCls } from "@/components/forms";

export function AccountForm({ email }: { email: string }) {
  const [msg, setMsg] = useState<{ t: string; err: boolean } | null>(null);
  return (
    <form
      className="grid max-w-md gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
        if (v.newPassword !== v.confirm) return setMsg({ t: "Passwords do not match.", err: true });
        const { ok, data } = await postJson("/api/auth/change", { newEmail: v.newEmail, newPassword: v.newPassword, currentPassword: v.currentPassword });
        setMsg({ t: ok ? "Saved. Other signed-in browsers are now signed out." : String(data.error ?? "Failed."), err: !ok });
      }}
    >
      <Field label="Email">
        <input name="newEmail" type="email" autoComplete="username" defaultValue={email} className={inputCls} />
      </Field>
      <Field label="New password" hint="At least 10 characters.">
        <input name="newPassword" type="password" autoComplete="new-password" className={inputCls} />
      </Field>
      <Field label="Confirm new password">
        <input name="confirm" type="password" autoComplete="new-password" className={inputCls} />
      </Field>
      <Field label="Current password">
        <input name="currentPassword" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
      <div className="flex items-center gap-4">
        <button className={btnCls}>UPDATE</button>
        {msg && <span className={`text-xs ${msg.err ? "text-crit" : "text-ok"}`}>{msg.t}</span>}
      </div>
    </form>
  );
}

interface Device {
  id: number;
  name: string;
  created_at: number;
  last_seen: number | null;
}

export function DevicesPanel({ initial }: { initial: Device[] }) {
  const [devices, setDevices] = useState(initial);
  const [code, setCode] = useState<{ code: string; expiresAt: number; name: string } | null>(null);
  const [name, setName] = useState("Pixel");
  const ago = (t: number | null) => (t ? new Date(t * 1000).toLocaleString() : "never");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-56">
          <Field label="Device name">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
        </div>
        <button
          className={btnCls}
          onClick={async () => {
            const { ok, data } = await postJson("/api/devices", { name });
            if (ok) setCode({ code: String(data.code), expiresAt: Number(data.expiresAt), name });
          }}
        >
          PAIR A PHONE
        </button>
      </div>
      {code && (
        <div className="grid gap-3 border border-accent/60 bg-accent-soft p-4">
          <div className="label">PAIRING CODE · VALID 10 MINUTES · ONE USE</div>
          <div className="font-mono text-4xl font-bold tracking-[0.3em] text-accent">{code.code.slice(0, 4)}-{code.code.slice(4)}</div>
          <p className="text-xs leading-relaxed text-muted">
            In the Lapboard app, enter <b className="text-fg">{origin}</b> and this code. On the phone itself, tap the button instead.
          </p>
          <a className={btnGhost + " justify-self-start"} href={`lapboard://pair?server=${encodeURIComponent(origin)}&code=${code.code}`}>
            OPEN IN THE LAPBOARD APP
          </a>
        </div>
      )}
      {devices.length ? (
        <ul className="divide-y divide-line text-xs">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <b>{d.name}</b> <span className="text-muted">· paired {ago(d.created_at)} · last seen {ago(d.last_seen)}</span>
              </span>
              <button
                className={btnDanger}
                onClick={async () => {
                  const r = await fetch(`/api/devices?id=${d.id}`, { method: "DELETE", headers: { accept: "application/json" } });
                  if (r.ok) setDevices(devices.filter((x) => x.id !== d.id));
                }}
              >
                REVOKE
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-dim">No phones paired.</p>
      )}
    </div>
  );
}

export function CarsPanel({ initial }: { initial: { id: number; name: string; notes: string }[] }) {
  const [cars, setCars] = useState(initial);
  const [name, setName] = useState(initial.length ? "" : "2017 Honda Accord Touring V6");
  return (
    <div className="grid gap-4">
      <ul className="divide-y divide-line text-xs">
        {cars.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 py-2">
            <span className="font-bold">{c.name}</span>
            <button
              className={btnDanger}
              onClick={async () => {
                const r = await fetch(`/api/cars/${c.id}`, { method: "DELETE", headers: { accept: "application/json" } });
                if (r.ok) setCars(cars.filter((x) => x.id !== c.id));
              }}
            >
              REMOVE
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-72">
          <Field label="Add a car">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
        </div>
        <button
          className={btnCls}
          disabled={!name.trim()}
          onClick={async () => {
            const { ok, data } = await postJson("/api/cars", { name });
            if (ok) {
              setCars([...cars, { id: Number(data.id), name, notes: "" }]);
              setName("");
            }
          }}
        >
          ADD
        </button>
      </div>
    </div>
  );
}
