"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnDanger, btnGhost, Field, inputCls } from "@/components/forms";
import { Icon } from "@/components/ui";
import { reauthBody, ReauthInputs } from "@/components/ReauthInputs";

interface Device {
  id: number;
  name: string;
  created_at: number;
  last_seen: number | null;
}

/** Pairing from a session older than 15 minutes asks for the password (and a code when `second`). */
export function DevicesPanel({ initial, verified = true, second = false, server }: { initial: Device[]; verified?: boolean; second?: boolean; server?: string | null }) {
  const [reauth, setReauth] = useState(false);
  const [devices, setDevices] = useState(initial);
  const [code, setCode] = useState<{ code: string; expiresAt: number; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("Pixel");
  const ago = (t: number | null) => (t ? new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
  // The address to pair with: the site's public address (PUBLIC_URL), else the one in the address bar.
  const origin = server ?? (typeof window !== "undefined" ? window.location.origin : "");
  return (
    <div className="grid gap-6">
      {devices.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-3">
              <span className="flex min-w-0 items-center gap-3">
                <Icon name="phone" size={18} className="text-paper" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{d.name}</span>
                  <span className="block truncate text-xs text-paper">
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
        <p className="text-sm text-paper">No phones paired yet.</p>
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
            if (ok) {
              setReauth(false);
              setCode({ code: String(data.code), expiresAt: Number(data.expiresAt), name });
            } else if (data.code === "reauth_required") setReauth(true);
            else setErr(String(data.error ?? "Couldn't make a code."));
          }}
        >
          Pair a phone
        </button>
      </div>
      {reauth && (
        <form
          noValidate
          className="grid max-w-md gap-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
            setErr(null);
            const { ok, data } = await postJson("/api/devices", { name, ...reauthBody(v) });
            if (ok) {
              setReauth(false);
              setCode({ code: String(data.code), expiresAt: Number(data.expiresAt), name });
            } else setErr(String(data.error ?? "Couldn't make a code."));
          }}
        >
          <p className="text-[13px] text-paper">You signed in a while ago: confirm it's you to pair a phone.</p>
          <ReauthInputs second={second} />
          <button className={`${btnGhost} justify-self-start`}>Pair a phone</button>
        </form>
      )}
      {!verified && <p className="text-[13px] text-paper">Confirm your email address first: pairing a phone needs it.</p>}
      {err && (
        <p role="alert" className="text-[13px] text-danger">
          {err}
        </p>
      )}
      {code && (
        <div className="grid gap-3 border border-accent-bright/50 bg-ink-3 p-4" role="status">
          <div className="text-[13px] font-medium">Pairing code for {code.name}</div>
          <div className="font-mono text-[32px] font-medium leading-none tracking-[0.2em] text-bone">
            {code.code.slice(0, 4)}-{code.code.slice(4)}
          </div>
          <p className="text-[13px] leading-relaxed text-paper">
            Valid for 10 minutes, once. In the Lapboard app, enter <b className="font-medium text-bone">{origin}</b> and this code. On the phone itself, open the link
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
        <p className="text-sm text-paper">No cars yet.</p>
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
