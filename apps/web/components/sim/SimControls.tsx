"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnGhost } from "@/components/styles";

/** Nudge telemetry against the video (docs/spec/sim.md, "Clock"): + = telemetry later. Saving re-renders while the raw clip is kept. */
export function OffsetNudge({ id, offset, fps }: { id: string; offset: number; fps: number }) {
  const [v, setV] = useState(offset);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const frame = 1 / (fps || 60);
  const save = async (next: number) => {
    setBusy(true);
    const { ok, data } = await postJson(`/api/sim/sessions/${encodeURIComponent(id)}`, { action: "offset", value: +next.toFixed(3) });
    setBusy(false);
    if (ok) {
      setV(next);
      setMsg(data.rerender === false ? "Saved; the raw video is gone so the overlay can't be re-rendered." : "Saved. The overlay re-renders with the new offset.");
    } else setMsg(String(data.error ?? "Couldn't save."));
  };
  const btn = (label: string, d: number) => (
    <button key={label} type="button" disabled={busy} className={`${btnGhost} min-h-8 px-2 py-1 text-xs`} onClick={() => save(v + d)}>
      {label}
    </button>
  );
  return (
    <div className="grid gap-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-paper">Video sync</span>
        <span className="timing text-bone">
          {v >= 0 ? "+" : ""}
          {(v * 1000).toFixed(0)} ms
        </span>
        {btn("−0.1 s", -0.1)}
        {btn("−1 frame", -frame)}
        {btn("+1 frame", frame)}
        {btn("+0.1 s", 0.1)}
        {v !== 0 && (
          <button type="button" disabled={busy} className={`${btnGhost} min-h-8 px-2 py-1 text-xs`} onClick={() => save(0)}>
            Reset
          </button>
        )}
      </div>
      {msg && <p className="text-xs text-paper">{msg}</p>}
    </div>
  );
}

/** ★ on a sim lap: starred laps' video is kept and uploaded by the companion. */
export function LapStar({ id, lap, starred }: { id: string; lap: number; starred: boolean }) {
  const [on, setOn] = useState(starred);
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? "Starred: kept" : "Star this lap"}
      className={`inline-grid size-8 place-items-center text-base ${on ? "text-accent-bright" : "text-label hover:text-bone"}`}
      onClick={async () => {
        const { ok } = await postJson(`/api/sim/sessions/${encodeURIComponent(id)}`, { action: "star", lap, starred: !on });
        if (ok) setOn(!on);
      }}
    >
      <span aria-hidden>{on ? "★" : "☆"}</span>
      <span className="sr-only">{on ? "Unstar lap" : "Star lap"}</span>
    </button>
  );
}
