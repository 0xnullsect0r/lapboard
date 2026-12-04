"use client";

import { useState } from "react";
import { btnCls, btnDanger, btnGhost, inputCls } from "@/components/styles";
import { toast } from "@/components/Toasts";
import { Empty } from "@/components/ui";
import { KIND_LABEL, type ShareKind, type ShareOptions } from "@/lib/share-kinds";

export interface ShareItem {
  id: number;
  kind: ShareKind;
  target: string;
  label: string;
  options: ShareOptions;
  createdAt: number;
  expiresAt: number | null;
  expired: boolean;
  views: number;
  lastViewedAt: number | null;
}

const when = (t: number | null, tz: string) =>
  t == null ? "—" : new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(t * 1000));

const OPTS: { k: keyof ShareOptions; label: string }[] = [
  { k: "video", label: "Video" },
  { k: "download", label: "Downloads" },
  { k: "showCar", label: "Car name" },
  { k: "hideEnds", label: "Hide first/last 500 m" },
];

function Row({ s, tz, onChange, onGone }: { s: ShareItem; tz: string; onChange: (s: ShareItem) => void; onGone: () => void }) {
  const [edit, setEdit] = useState(false);
  const [opt, setOpt] = useState(s.options);
  const [label, setLabel] = useState(s.label);
  const [expiry, setExpiry] = useState("keep");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = s.kind === "live" || s.kind === "live_always";

  const save = async () => {
    setBusy(true);
    const body: Record<string, unknown> = { options: opt, label };
    if (expiry !== "keep") body.expiresDays = expiry === "" ? null : Number(expiry);
    const r = await fetch(`/api/shares/${s.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return toast("Couldn't save the link.", "error");
    onChange({ ...s, ...(await r.json()).share });
    setEdit(false);
    toast("Saved. People with the link see the change on their next load.");
  };
  const revoke = async () => {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 4000);
      return;
    }
    setBusy(true);
    const r = await fetch(`/api/shares/${s.id}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return toast("Couldn't revoke the link.", "error");
    toast("Link revoked. It no longer opens.");
    onGone();
  };

  return (
    <tr className="align-top">
      <td className="py-3">
        <span className="mr-2 rounded-sm bg-panel-2 px-1.5 py-0.5 text-xs font-medium text-muted">{KIND_LABEL[s.kind]}</span>
        <span className="font-medium">{s.label}</span>
        <div className="mt-1 text-xs text-muted">
          {OPTS.filter((o) => s.options[o.k] && !(live && o.k === "download")).map((o) => o.label).join(" · ") || "Telemetry only"}
        </div>
        {edit && (
          <div className="mt-3 grid max-w-md gap-3 rounded-md border border-line p-3">
            <label className="grid gap-1">
              <span className="label">Label (only you see it)</span>
              <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} className={inputCls} />
            </label>
            <div className="grid gap-1">
              {OPTS.filter((o) => !(live && o.k === "download")).map((o) => (
                <label key={o.k} className="flex min-h-8 items-center gap-2.5 text-sm">
                  <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={opt[o.k]} onChange={(e) => setOpt({ ...opt, [o.k]: e.target.checked })} />
                  {o.label}
                </label>
              ))}
            </div>
            <label className="grid gap-1">
              <span className="label">Expires</span>
              <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputCls}>
                <option value="keep">Keep as is ({s.expiresAt ? when(s.expiresAt, tz) : "never"})</option>
                <option value="">Never</option>
                <option value="1">24 hours from now</option>
                <option value="7">7 days from now</option>
                <option value="30">30 days from now</option>
              </select>
            </label>
            <div className="flex gap-2">
              <button type="button" className={btnCls} disabled={busy} onClick={save}>
                Save
              </button>
              <button type="button" className={btnGhost} onClick={() => setEdit(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </td>
      <td className="num timing py-3 text-[15px]">{s.views}</td>
      <td className="hidden py-3 text-muted md:table-cell">{when(s.lastViewedAt, tz)}</td>
      <td className="hidden py-3 md:table-cell">{s.expired ? <span className="text-crit">Expired</span> : s.expiresAt ? when(s.expiresAt, tz) : <span className="text-muted">Never</span>}</td>
      <td className="py-3">
        <div className="flex flex-wrap justify-end gap-2">
          {!edit && (
            <button type="button" className={btnGhost} onClick={() => setEdit(true)}>
              Edit
            </button>
          )}
          <button type="button" className={btnDanger} disabled={busy} onClick={revoke}>
            {armed ? "Click again" : "Revoke"}
          </button>
        </div>
      </td>
    </tr>
  );
}

/** The user's links, newest first. */
export function ShareList({ initial, tz }: { initial: ShareItem[]; tz: string }) {
  const [items, setItems] = useState(initial);
  if (!items.length)
    return (
      <div className="max-w-2xl">
        <Empty>
          No links yet. Use <strong className="font-medium text-fg">Share</strong> on a session, a lap, a track or a live drive, or share everything with the button above.
        </Empty>
      </div>
    );
  return (
    <table className="dtable text-[13px]">
      <thead>
        <tr>
          <th scope="col">Link</th>
          <th scope="col" className="num">Views</th>
          <th scope="col" className="hidden md:table-cell">Last viewed</th>
          <th scope="col" className="hidden md:table-cell">Expires</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((s) => (
          <Row key={s.id} s={s} tz={tz} onChange={(n) => setItems((xs) => xs.map((x) => (x.id === n.id ? n : x)))} onGone={() => setItems((xs) => xs.filter((x) => x.id !== s.id))} />
        ))}
      </tbody>
    </table>
  );
}
