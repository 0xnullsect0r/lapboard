"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, inputCls } from "@/components/forms";

export function TrackLayouts({ trackId, layouts }: { trackId: number; layouts: { id: number; label: string; sectors: number }[] }) {
  const [vals, setVals] = useState(Object.fromEntries(layouts.map((l) => [l.id, l.label])));
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      {layouts.map((l) => (
        <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-3">
          <input value={vals[l.id]} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value })} className={inputCls} aria-label={`Layout ${l.id} name`} />
          <span className="text-xs text-muted">{l.sectors} sectors</span>
        </div>
      ))}
      <div className="flex items-center gap-4">
        <button
          className={btnCls}
          onClick={async () => {
            const { ok, data } = await postJson(`/api/tracks/${trackId}`, { layouts: vals }, "PATCH");
            setMsg(ok ? "Saved." : String(data.error ?? "Failed."));
          }}
        >
          SAVE NAMES
        </button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  );
}
