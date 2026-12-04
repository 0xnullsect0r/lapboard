"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, btnDanger, btnGhost, Field, inputCls } from "@/components/forms";
import { Icon } from "@/components/ui";

export function AccountForm({ email }: { email: string }) {
  const [msg, setMsg] = useState<{ t: string; err: boolean } | null>(null);
  return (
    <form
      className="grid max-w-md gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
        if (v.newPassword !== v.confirm) return setMsg({ t: "Passwords do not match.", err: true });
        const { ok, data } = await postJson("/api/auth/change", { newEmail: v.newEmail, newPassword: v.newPassword, currentPassword: v.currentPassword });
        setMsg({ t: ok ? "Saved. Other signed-in browsers are now signed out." : String(data.error ?? "Failed."), err: !ok });
      }}
    >
      <Field label="Email">
        <input name="newEmail" type="email" autoComplete="username" defaultValue={email} readOnly className={inputCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="New password" hint="At least 10 characters.">
          <input name="newPassword" type="password" autoComplete="new-password" className={inputCls} />
        </Field>
        <Field label="Confirm new password">
          <input name="confirm" type="password" autoComplete="new-password" className={inputCls} />
        </Field>
      </div>
      <Field label="Current password" hint="Required for any change here.">
        <input name="currentPassword" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
      <div className="flex items-center gap-4 pt-1">
        <button className={btnCls}>Change password</button>
        {msg && (
          <span role={msg.err ? "alert" : "status"} className={`text-[13px] ${msg.err ? "text-crit" : "text-ok"}`}>
            {msg.t}
          </span>
        )}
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

export function DevicesPanel({ initial, verified = true }: { initial: Device[]; verified?: boolean }) {
  const [devices, setDevices] = useState(initial);
  const [code, setCode] = useState<{ code: string; expiresAt: number; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("Pixel");
  const ago = (t: number | null) => (t ? new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="grid gap-6">
      {devices.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-3">
              <span className="flex min-w-0 items-center gap-3">
                <Icon name="phone" size={18} className="text-muted" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{d.name}</span>
                  <span className="block truncate text-xs text-muted">
                    Paired {ago(d.created_at)} · last seen {ago(d.last_seen)}
                  </span>
                </span>
              </span>
              <button
                className={btnDanger}
                onClick={async () => {
                  const r = await fetch(`/api/devices?id=${d.id}`, { method: "DELETE", headers: { accept: "application/json" } });
                  if (r.ok) setDevices(devices.filter((x) => x.id !== d.id));
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No phones paired yet.</p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-60">
          <Field label="Device name">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
        </div>
        <button
          className={btnGhost}
          disabled={!verified}
          onClick={async () => {
            setErr(null);
            const { ok, data } = await postJson("/api/devices", { name });
            if (ok) setCode({ code: String(data.code), expiresAt: Number(data.expiresAt), name });
            else setErr(String(data.error ?? "Couldn't make a code."));
          }}
        >
          Pair a phone
        </button>
      </div>
      {!verified && <p className="text-[13px] text-muted">Confirm your email address first: pairing a phone needs it.</p>}
      {err && (
        <p role="alert" className="text-[13px] text-crit">
          {err}
        </p>
      )}
      {code && (
        <div className="grid gap-3 rounded-md border border-accent/50 bg-accent-soft p-4" role="status">
          <div className="text-[13px] font-medium">Pairing code for {code.name}</div>
          <div className="font-mono text-[32px] font-medium leading-none tracking-[0.2em] text-fg">
            {code.code.slice(0, 4)}-{code.code.slice(4)}
          </div>
          <p className="text-[13px] leading-relaxed text-muted">
            Valid for 10 minutes, once. In the Lapboard app, enter <b className="font-medium text-fg">{origin}</b> and this code. On the phone itself, open the link
            instead.
          </p>
          <a className={btnGhost + " justify-self-start"} href={`lapboard://pair?server=${encodeURIComponent(origin)}&code=${code.code}`}>
            Open in the Lapboard app
          </a>
        </div>
      )}
    </div>
  );
}

export function CarsPanel({ initial }: { initial: { id: number; name: string; notes: string }[] }) {
  const [cars, setCars] = useState(initial);
  const [name, setName] = useState(initial.length ? "" : "2017 Honda Accord Touring V6");
  return (
    <div className="grid gap-6">
      {cars.length > 0 ? (
        <ul className="divide-y divide-line border-y border-line">
          {cars.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-3">
              <span className="text-sm font-medium">{c.name}</span>
              <button
                className={btnDanger}
                onClick={async () => {
                  const r = await fetch(`/api/cars/${c.id}`, { method: "DELETE", headers: { accept: "application/json" } });
                  if (r.ok) setCars(cars.filter((x) => x.id !== c.id));
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No cars yet.</p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-80">
          <Field label="Add a car">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
        </div>
        <button
          className={btnGhost}
          disabled={!name.trim()}
          onClick={async () => {
            const { ok, data } = await postJson("/api/cars", { name });
            if (ok) {
              setCars([...cars, { id: Number(data.id), name, notes: "" }]);
              setName("");
            }
          }}
        >
          Add car
        </button>
      </div>
    </div>
  );
}
