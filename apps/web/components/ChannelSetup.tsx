"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, inputCls } from "@/components/forms";

const WIDGETS: { value: string; label: string; hint: string }[] = [
  { value: "number", label: "Number", hint: "big readout; temperatures, pressures, AFR" },
  { value: "bar", label: "Bar", hint: "fill bar from min to max; throttle, brake pressure" },
  { value: "rpm", label: "Tachometer", hint: "segmented tach with shift lights at redline" },
  { value: "gear", label: "Gear", hint: "large gear digit" },
  { value: "graph", label: "Graph", hint: "sparkline of the last N seconds; boost, AFR" },
  { value: "hide", label: "Hide", hint: "don't draw it" },
];

export interface ChannelDraft {
  col: string;
  min: number;
  max: number;
  config: Record<string, unknown>;
}

/**
 * How to draw data fields beyond a phone-only log (OBD-II, external GPS,
 * sensors). Asked once per field; saved choices apply to every later render.
 */
export function ChannelSetup({ channels, compact = false }: { channels: ChannelDraft[]; compact?: boolean }) {
  const [rows, setRows] = useState(channels.map((c) => ({ ...c, config: { ...c.config } })));
  const [msg, setMsg] = useState<string | null>(null);
  const set = (i: number, k: string, v: unknown) => setRows((r) => r.map((x, j) => (j === i ? { ...x, config: { ...x.config, [k]: v } } : x)));
  const num = (v: string) => (v === "" ? undefined : Number(v));

  return (
    <div className="grid gap-4">
      {rows.map((c, i) => {
        const w = String(c.config.widget ?? "number");
        return (
          <fieldset key={c.col} className="grid gap-3 border border-line bg-ink-2 p-4">
            <legend className="px-1 text-sm font-semibold">
              {c.col} <span className="font-normal text-paper tnum">· seen {c.min.toFixed(1)} to {c.max.toFixed(1)}</span>
            </legend>
            <div role="group" aria-label={`Show ${c.col} as`} className="flex flex-wrap gap-1.5">
              {WIDGETS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  title={o.hint}
                  aria-pressed={w === o.value}
                  onClick={() => set(i, "widget", o.value)}
                  className={`min-h-8 border px-3 text-[13px] transition-colors ${w === o.value ? "border-accent-bright bg-ink-3 font-medium text-bone" : "border-line-strong text-paper hover:border-label hover:text-bone"}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {w !== "hide" && !compact && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <p className="col-span-full -mt-1 text-xs text-paper first-letter:uppercase">{WIDGETS.find((o) => o.value === w)?.hint}</p>
                <label className="grid gap-1 text-[13px] font-medium text-bone">
                  Label
                  <input className={inputCls} maxLength={14} value={String(c.config.label ?? "")} onChange={(e) => set(i, "label", e.target.value || undefined)} />
                </label>
                {(w === "number" || w === "graph" || w === "bar") && (
                  <label className="grid gap-1 text-[13px] font-medium text-bone">
                    Unit
                    <input className={inputCls} maxLength={8} value={String(c.config.unit ?? "")} onChange={(e) => set(i, "unit", e.target.value || undefined)} />
                  </label>
                )}
                {(w === "bar" || w === "rpm") && (
                  <>
                    <label className="grid gap-1 text-[13px] font-medium text-bone">
                      Min
                      <input className={inputCls} type="number" value={String(c.config.min ?? "")} onChange={(e) => set(i, "min", num(e.target.value))} />
                    </label>
                    <label className="grid gap-1 text-[13px] font-medium text-bone">
                      Max
                      <input className={inputCls} type="number" value={String(c.config.max ?? "")} onChange={(e) => set(i, "max", num(e.target.value))} />
                    </label>
                  </>
                )}
                {w === "rpm" && (
                  <label className="grid gap-1 text-[13px] font-medium text-bone">
                    Redline
                    <input className={inputCls} type="number" value={String(c.config.redline ?? "")} onChange={(e) => set(i, "redline", num(e.target.value))} />
                  </label>
                )}
                {w === "number" && (
                  <>
                    <label className="grid gap-1 text-[13px] font-medium text-bone">
                      Red at or above
                      <input className={inputCls} type="number" value={String(c.config.warn ?? "")} onChange={(e) => set(i, "warn", num(e.target.value))} />
                    </label>
                    <label className="grid gap-1 text-[13px] font-medium text-bone">
                      Red at or below
                      <input className={inputCls} type="number" value={String(c.config.low_warn ?? "")} onChange={(e) => set(i, "low_warn", num(e.target.value))} />
                    </label>
                  </>
                )}
                {w === "graph" && (
                  <label className="grid gap-1 text-[13px] font-medium text-bone">
                    Window (s)
                    <input className={inputCls} type="number" value={String(c.config.window ?? 20)} onChange={(e) => set(i, "window", num(e.target.value))} />
                  </label>
                )}
                {(w === "number" || w === "graph") && (
                  <label className="grid gap-1 text-[13px] font-medium text-bone">
                    Decimals
                    <input className={inputCls} type="number" min={0} max={3} value={String(c.config.decimals ?? 1)} onChange={(e) => set(i, "decimals", num(e.target.value))} />
                  </label>
                )}
              </div>
            )}
          </fieldset>
        );
      })}
      <div className="flex items-center gap-4">
        <button
          type="button"
          className={btnCls}
          onClick={async () => {
            const payload = Object.fromEntries(rows.map((r) => [r.col, Object.fromEntries(Object.entries(r.config).filter(([, v]) => v !== undefined && v !== ""))]));
            const { ok, data } = await postJson("/api/channels", { channels: payload });
            if (!ok) return setMsg(String(data.error ?? "Failed."));
            setMsg("Saved.");
            window.location.reload();
          }}
        >
          Save display choices
        </button>
        {msg && <span role="status" className="text-[13px] text-paper">{msg}</span>}
      </div>
    </div>
  );
}
