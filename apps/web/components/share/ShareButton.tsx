"use client";

import { useEffect, useId, useRef, useState } from "react";
import { btnCls, btnGhost, inputCls } from "@/components/styles";
import { toast } from "@/components/Toasts";
import { Icon } from "@/components/ui";
import { defaultOptions, KIND_SCOPE, type ShareKind, type ShareOptions } from "@/lib/share-kinds";

const EXPIRY = [
  { v: "", label: "Never" },
  { v: "1", label: "24 hours" },
  { v: "7", label: "7 days" },
  { v: "30", label: "30 days" },
];

interface Made {
  url: string;
  qr: string;
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-start gap-3 py-1">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
      <span className="grid gap-0.5">
        <span className="text-sm">{label}</span>
        {hint && <span className="text-xs leading-snug text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/**
 * The share sheet (docs/spec/accounts.md, "Sharing"): pick what the link includes and how long
 * it lasts, make it, then copy it, hand it to the system share, or show the QR code. Links are
 * stored hashed, so a made link is shown here once; the list at /shares manages them.
 */
export function ShareSheet({ kind, target, title, onClose }: { kind: ShareKind; target: string; title: string; onClose: () => void }) {
  const [opt, setOpt] = useState<ShareOptions>(() => defaultOptions(kind));
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const hid = useId();
  const live = kind === "live" || kind === "live_always";
  const set = (k: keyof ShareOptions) => (v: boolean) => setOpt((o) => ({ ...o, [k]: v }));

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/shares", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ kind, target, options: opt, expiresDays: expiry ? Number(expiry) : null }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
      setMade({ url: d.url, qr: d.qr });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.url);
      toast("Link copied.");
    } catch {
      toast("Couldn't copy: select the link and copy it by hand.", "error");
    }
  };
  const systemShare = async () => {
    if (!made) return;
    try {
      await navigator.share({ title: `Lapboard: ${title}`, url: made.url });
    } catch {}
  };
  const canShare = typeof navigator !== "undefined" && "share" in navigator;

  return (
    <dialog
      ref={ref}
      aria-labelledby={hid}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto w-[min(30rem,calc(100vw-1.5rem))] rounded-lg border border-line-strong bg-panel p-0 text-fg shadow-[0_24px_60px_-20px_rgba(0,0,0,0.7)] backdrop:bg-black/60"
    >
      <div className="grid gap-5 p-5">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="label">Share</p>
            <h2 id={hid} className="mt-0.5 truncate text-[17px] font-semibold">
              {title}
            </h2>
          </div>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="-mr-2 -mt-1 grid size-9 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg">
            <Icon name="x" size={18} />
          </button>
        </header>

        {!made ? (
          <>
            <p className="text-[13px] leading-relaxed text-muted">
              Anyone with the link sees {KIND_SCOPE[kind]}. Read-only, no account needed, nothing else of yours.
            </p>
            <fieldset className="grid gap-0.5">
              <legend className="label mb-1">Include</legend>
              <Check label={live ? "Live video" : "Overlay video"} checked={opt.video} onChange={set("video")} />
              {!live && <Check label="Video downloads" hint="The overlay and the original phone video, while the server has it." checked={opt.download} onChange={set("download")} />}
              <Check label="Car name" checked={opt.showCar} onChange={set("showCar")} />
              <Check
                label="Hide the first and last 500 m"
                hint={`Keeps where you start and finish (home, say) off the maps and replays.${opt.video ? " The video itself isn't cut." : ""}`}
                checked={opt.hideEnds}
                onChange={set("hideEnds")}
              />
            </fieldset>
            <label className="grid gap-1.5">
              <span className="label">Link works for</span>
              <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputCls}>
                {EXPIRY.map((x) => (
                  <option key={x.v} value={x.v}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            {err && (
              <p role="alert" className="text-sm text-crit">
                Couldn&apos;t make the link: {err}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={btnGhost} onClick={() => ref.current?.close()}>
                Cancel
              </button>
              <button type="button" className={btnCls} onClick={create} disabled={busy}>
                <Icon name="link" size={15} />
                {busy ? "Making the link…" : "Make link"}
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="grid gap-1.5">
              <span className="label">Your link</span>
              <input readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} className={`${inputCls} font-mono text-[12px] sm:text-[12px]`} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnCls} onClick={copy}>
                <Icon name="copy" size={15} />
                Copy link
              </button>
              {canShare && (
                <button type="button" className={btnGhost} onClick={systemShare}>
                  Share…
                </button>
              )}
            </div>
            <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- a generated SVG data URL */}
              <img src={made.qr} alt="QR code of the link" width={136} height={136} className="rounded-md bg-white p-1.5" />
              <p className="text-xs leading-relaxed text-muted">
                Scan to open on a phone. This is the only time the link is shown: copy it now. Revoke it or change what it shows under{" "}
                <a href="/shares" className="font-medium text-accent hover:underline">
                  Shared links
                </a>
                .
              </p>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

/** A Share button that opens the sheet. `compact`: an icon button (lap rows). */
export function ShareButton({ kind, target, title, compact = false, label = "Share" }: { kind: ShareKind; target: string; title: string; compact?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Share ${title}`}
          title="Share this lap"
          className="inline-grid size-8 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
        >
          <Icon name="share" size={15} />
        </button>
      ) : (
        <button type="button" className={btnGhost} onClick={() => setOpen(true)}>
          <Icon name="share" size={15} />
          {label}
        </button>
      )}
      {open && <ShareSheet kind={kind} target={target} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}
