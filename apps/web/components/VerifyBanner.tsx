"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnGhost } from "@/components/styles";

/** Until the email is confirmed: what is blocked, and a way to get the link again. */
export function VerifyBanner({ email }: { email: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div role="status" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-line-strong bg-panel px-4 py-3 text-sm">
      <p className="min-w-0 flex-1">
        Confirm your email address: we sent a link to <b className="font-medium">{email}</b>. Until then you can look around, but not pair a phone, upload or go
        live.
      </p>
      <button
        type="button"
        disabled={busy}
        className={btnGhost}
        onClick={async () => {
          setBusy(true);
          const { ok, data } = await postJson("/api/auth/verify/resend", {});
          setBusy(false);
          setMsg(ok ? (data.verified ? "Already confirmed: reload the page." : "Sent. Check your inbox (and spam).") : String(data.error ?? "Couldn't send."));
        }}
      >
        {busy ? "Sending…" : "Resend"}
      </button>
      {msg && <span className="w-full text-[13px] text-muted">{msg}</span>}
    </div>
  );
}
