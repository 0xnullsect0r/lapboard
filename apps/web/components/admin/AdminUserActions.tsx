"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, btnDanger, inputCls } from "@/components/styles";

/** Quota (GB) form for /admin/users/:id. */
export function QuotaForm({ id, gb }: { id: number; gb: number }) {
  const [v, setV] = useState(String(gb));
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const { ok, data } = await postJson(`/api/admin/users/${id}`, { quotaGB: Number(v) }, "PATCH");
        setMsg({ text: ok ? "Saved." : String(data.error ?? "Failed."), err: !ok });
        if (ok) window.location.reload();
      }}
    >
      <label className="grid gap-1.5">
        <span className="text-[13px] font-medium">Storage quota (GB)</span>
        <input type="number" min={0} step="any" value={v} onChange={(e) => setV(e.target.value)} className={`${inputCls} w-36`} />
      </label>
      <button type="submit" className={btnCls}>
        Save quota
      </button>
      {msg && (
        <span role="status" className={`text-[13px] ${msg.err ? "text-danger" : "text-ok"}`}>
          {msg.text}
        </span>
      )}
    </form>
  );
}

/** Delete with a typed confirmation: the account's email. */
export function DeleteUserForm({ id, email }: { id: number; email: string }) {
  const [v, setV] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const match = v.trim().toLowerCase() === email.toLowerCase();
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!match) return;
        setBusy(true);
        const { ok, data } = await postJson(`/api/admin/users/${id}`, { confirm: v }, "DELETE");
        setBusy(false);
        if (!ok) return setErr(String(data.error ?? "Failed."));
        window.location.href = typeof data.redirect === "string" ? data.redirect : "/admin";
      }}
    >
      <label className="grid gap-1.5">
        <span className="text-[13px] font-medium">
          Type <span className="font-mono">{email}</span> to confirm
        </span>
        <input value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" spellCheck={false} className={`${inputCls} max-w-sm`} />
      </label>
      <button type="submit" disabled={!match || busy} className={`${btnDanger} justify-self-start disabled:opacity-50`}>
        {busy ? "Deleting…" : "Delete account and all its data"}
      </button>
      {err && (
        <span role="alert" className="text-xs text-danger">
          {err}
        </span>
      )}
    </form>
  );
}
