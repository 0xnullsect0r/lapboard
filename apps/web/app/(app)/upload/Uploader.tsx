"use client";

import { useState } from "react";
import { btnCls, inputCls } from "@/components/styles";
import { groupByBase, uploadSession, type UploadProgress } from "@/lib/upload-client";
import { fmtBytes } from "@/lib/format";

interface Item {
  base: string;
  files: File[];
  state: "ready" | "uploading" | "done" | "error";
  progress?: UploadProgress;
  sent: number;
  url?: string;
  error?: string;
}

/** Drop a TrackAddict recording's files (.csv required, .mp4 for the overlay video). */
export function Uploader({ tracks }: { tracks: { id: number; name: string }[] }) {
  const [track, setTrack] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const add = (list: FileList | null) => {
    if (!list) return;
    const groups = groupByBase(Array.from(list));
    setItems((cur) => [...cur.filter((c) => !groups.has(c.base)), ...[...groups].map(([base, files]) => ({ base, files, state: "ready" as const, sent: 0 }))]);
  };
  const patch = (base: string, p: Partial<Item>) => setItems((cur) => cur.map((c) => (c.base === base ? { ...c, ...p } : c)));

  async function run() {
    for (const it of items.filter((i) => i.state === "ready" || i.state === "error")) {
      patch(it.base, { state: "uploading", error: undefined });
      const doneBytes: Record<string, number> = {};
      try {
        const r = await uploadSession(
          it.base,
          it.files,
          (p) => {
            doneBytes[p.file] = p.sent;
            patch(it.base, { progress: p, sent: Object.values(doneBytes).reduce((a, b) => a + b, 0) });
          },
          {},
          track ? Number(track) : null,
        );
        patch(it.base, { state: "done", url: r.url });
      } catch (e) {
        patch(it.base, { state: "error", error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  return (
    <div className="grid gap-4">
      {tracks.length > 0 && (
        <div className="grid gap-1.5">
          <label htmlFor="upload-track" className="label">
            Track
          </label>
          <select id="upload-track" value={track} onChange={(e) => setTrack(e.target.value)} aria-describedby="upload-track-hint" className={`${inputCls} sm:max-w-sm`}>
            <option value="">Auto-detect</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <span id="upload-track-hint" className="text-[11px] text-dim">
            Auto-detect uses the track name in the recording, then the position of a track&apos;s start/finish.
          </span>
        </div>
      )}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          add(e.dataTransfer.files);
        }}
        className={`grid cursor-pointer place-items-center border border-dashed px-4 py-12 text-center text-xs leading-relaxed ${drag ? "border-accent bg-accent-soft text-accent" : "border-line-strong text-muted"}`}
      >
        <input type="file" multiple accept=".csv,.mp4,.mov,.tad,.txt" className="sr-only" onChange={(e) => add(e.target.files)} />
        <span>
          Drop a TrackAddict recording here, or click to choose files.
          <br />
          The <b className="text-fg">.csv</b> is required; add the <b className="text-fg">.mp4</b> for an overlay video. Large videos resume if the connection drops.
        </span>
      </label>
      {items.map((it) => {
        const total = it.files.reduce((a, f) => a + f.size, 0);
        return (
          <div key={it.base} className="grid gap-2 border border-line p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate font-bold">{it.base}</span>
              <span className="shrink-0 text-muted">
                {it.files.map((f) => f.name.split(".").pop()).join(" + ")} · {fmtBytes(total)}
              </span>
            </div>
            {it.state !== "ready" && (
              <div className="h-1 w-full bg-line">
                <div className={`h-full ${it.state === "error" ? "bg-crit" : "bg-accent"}`} style={{ width: `${(it.sent / total) * 100}%` }} />
              </div>
            )}
            {it.state === "done" && it.url && (
              <a className="text-ok" href={it.url}>
                Uploaded. Open the session →
              </a>
            )}
            {it.error && <span className="text-crit">{it.error}</span>}
            {!it.files.some((f) => f.name.toLowerCase().endsWith(".csv")) && <span className="text-crit">Missing the .csv for this recording.</span>}
          </div>
        );
      })}
      {items.some((i) => i.state === "ready" || i.state === "error") && (
        <button type="button" className={btnCls + " justify-self-start"} onClick={run}>
          UPLOAD
        </button>
      )}
    </div>
  );
}
