"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { inputCls } from "@/components/styles";

/** The site's sim video switches (admin → Health). */
export function SimControls({ initial }: { initial: { videoEnabled: boolean; maxRenderHeight: number; maxRenderFps: number; maxClips: number; autoThrottleQueue: number } }) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const save = async (patch: Partial<typeof s>) => {
    const next = { ...s, ...patch };
    const { ok, data } = await postJson("/api/admin/sim", patch);
    if (ok) {
      setS(next);
      setMsg("Saved.");
    } else setMsg(String(data.error ?? "Couldn't save."));
  };
  return (
    <div className="grid gap-4 text-[13px]">
      <label className="flex items-center gap-3">
        <input type="checkbox" checked={s.videoEnabled} onChange={(e) => save({ videoEnabled: e.target.checked })} />
        <span>Render overlays for sim lap video (off: sim sessions keep telemetry only; companions stop recording)</span>
      </label>
      <div className="flex flex-wrap gap-4">
        <label className="grid gap-1">
          <span className="label">Max resolution</span>
          <select className={`${inputCls} min-h-9 py-1`} value={s.maxRenderHeight} onChange={(e) => save({ maxRenderHeight: Number(e.target.value) })}>
            <option value={1080}>1080p</option>
            <option value={720}>720p</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="label">Max frame rate</span>
          <select className={`${inputCls} min-h-9 py-1`} value={s.maxRenderFps} onChange={(e) => save({ maxRenderFps: Number(e.target.value) })}>
            <option value={60}>60 fps</option>
            <option value={30}>30 fps (if the render queue backs up)</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="label">30 fps when queue over</span>
          <input
            className={`${inputCls} min-h-9 w-20 py-1`}
            type="number"
            min={0}
            max={100}
            defaultValue={s.autoThrottleQueue}
            title="Sim renders queued while more than this many are waiting render at 30 fps. 0 turns it off."
            onBlur={(e) => save({ autoThrottleQueue: Math.max(0, Math.min(100, Math.round(Number(e.target.value)) || 0)) })}
          />
        </label>
        <label className="grid gap-1">
          <span className="label">Lap clips per session</span>
          <input className={`${inputCls} min-h-9 w-20 py-1`} type="number" min={1} max={20} defaultValue={s.maxClips} onBlur={(e) => save({ maxClips: Math.max(1, Math.min(20, Number(e.target.value) || 5)) })} />
        </label>
      </div>
      <p className="text-xs text-paper">Auto-throttle: a sim render queued while more than that many sim renders are waiting is rendered at 30 fps (0 = off).</p>
      <p className="text-xs text-paper">Companions read these when a session starts (GET /api/device/sim): they cap what they record and how many laps they upload.</p>
      {msg && <p className="text-xs text-paper">{msg}</p>}
    </div>
  );
}
