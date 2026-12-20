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
    <div className="grid gap-5">
      {tracks.length > 0 && (
        <div className="grid gap-1.5">
          <label htmlFor="upload-track" className="text-[13px] font-medium">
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
          <span id="upload-track-hint" className="text-xs text-paper">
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
        className={`grid cursor-pointer place-items-center border-2 border-dashed px-6 py-14 text-center text-sm leading-relaxed transition-colors focus-within:border-accent-bright ${drag ? "border-accent-bright bg-ink-3 text-bone" : "border-line-strong bg-ink-2 text-paper hover:border-label"}`}
      >
        <input type="file" multiple accept=".csv,.mp4,.mov,.tad,.txt,.lbsim" className="sr-only" onChange={(e) => add(e.target.files)} />
        <span className="grid justify-items-center gap-3">
          <span className="grid size-10 place-items-center bg-ink-3 text-bone">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
            </svg>
          </span>
          <span>
            <span className="font-medium text-bone">Drop a recording here</span>, or <span className="font-medium text-accent-bright">choose files</span>
          </span>
          <span className="max-w-md text-[13px]">
            The <b className="font-medium text-bone">.csv</b> is required; add the <b className="font-medium text-bone">.mp4</b> for an overlay video. Large videos resume if
            the connection drops. A Lapboard Sim <b className="font-medium text-bone">.lbsim</b> file uploads the same way.
          </span>
        </span>
      </label>
      {items.map((it) => {
        const total = it.files.reduce((a, f) => a + f.size, 0);
        return (
          <div key={it.base} className="grid gap-2 border border-line bg-ink-2 p-3 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate font-medium">{it.base}</span>
              <span className="shrink-0 text-xs text-paper tnum">
                {it.files.map((f) => f.name.split(".").pop()).join(" + ")} · {fmtBytes(total)}
              </span>
            </div>
            {it.state !== "ready" && (
              <div className="h-1 w-full overflow-hidden bg-line" role="progressbar" aria-label={`${it.base} upload`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((it.sent / total) * 100)}>
                <div className={`h-full ${it.state === "error" ? "bg-danger" : "bg-accent"}`} style={{ width: `${(it.sent / total) * 100}%` }} />
              </div>
            )}
            {it.state === "done" && it.url && (
              <a className="font-medium text-ok hover:underline" href={it.url}>
                Uploaded. Open the session
              </a>
            )}
            {it.error && <span role="alert" className="text-danger">{it.error}</span>}
            {!it.files.some((f) => /\.(csv|lbsim)$/i.test(f.name)) && <span className="text-danger">Missing the .csv for this recording.</span>}
          </div>
        );
      })}
      {items.some((i) => i.state === "ready" || i.state === "error") && (
        <button type="button" className={btnCls + " justify-self-start"} onClick={run}>
          Upload {items.filter((i) => i.state === "ready" || i.state === "error").length === 1 ? "recording" : "recordings"}
        </button>
      )}
    </div>
  );
}
