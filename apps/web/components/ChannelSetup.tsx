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
          <fieldset key={c.col} className="grid gap-3 border border-line p-3">
            <legend className="px-1 text-xs font-bold">
              {c.col} <span className="font-normal text-muted">· seen {c.min.toFixed(1)} – {c.max.toFixed(1)}</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {WIDGETS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  title={o.hint}
                  onClick={() => set(i, "widget", o.value)}
                  className={`border px-2.5 py-1 text-[11px] tracking-widest ${w === o.value ? "border-accent bg-accent-soft text-accent" : "border-line-strong text-muted hover:text-fg"}`}
                >
                  {o.label.toUpperCase()}
                </button>
              ))}
            </div>
            {w !== "hide" && !compact && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                  LABEL
                  <input className={inputCls} maxLength={14} value={String(c.config.label ?? "")} onChange={(e) => set(i, "label", e.target.value || undefined)} />
                </label>
                {(w === "number" || w === "graph" || w === "bar") && (
                  <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                    UNIT
                    <input className={inputCls} maxLength={8} value={String(c.config.unit ?? "")} onChange={(e) => set(i, "unit", e.target.value || undefined)} />
                  </label>
                )}
                {(w === "bar" || w === "rpm") && (
                  <>
                    <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                      MIN
                      <input className={inputCls} type="number" value={String(c.config.min ?? "")} onChange={(e) => set(i, "min", num(e.target.value))} />
                    </label>
                    <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                      MAX
                      <input className={inputCls} type="number" value={String(c.config.max ?? "")} onChange={(e) => set(i, "max", num(e.target.value))} />
                    </label>
                  </>
                )}
                {w === "rpm" && (
                  <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                    REDLINE
                    <input className={inputCls} type="number" value={String(c.config.redline ?? "")} onChange={(e) => set(i, "redline", num(e.target.value))} />
                  </label>
                )}
                {w === "number" && (
                  <>
                    <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                      RED AT OR ABOVE
                      <input className={inputCls} type="number" value={String(c.config.warn ?? "")} onChange={(e) => set(i, "warn", num(e.target.value))} />
                    </label>
                    <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                      RED AT OR BELOW
                      <input className={inputCls} type="number" value={String(c.config.low_warn ?? "")} onChange={(e) => set(i, "low_warn", num(e.target.value))} />
                    </label>
                  </>
                )}
                {w === "graph" && (
                  <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                    WINDOW (S)
                    <input className={inputCls} type="number" value={String(c.config.window ?? 20)} onChange={(e) => set(i, "window", num(e.target.value))} />
                  </label>
                )}
                {(w === "number" || w === "graph") && (
                  <label className="grid gap-1 text-[10px] tracking-widest text-muted">
                    DECIMALS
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
          SAVE DISPLAY CHOICES
        </button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  );
}
