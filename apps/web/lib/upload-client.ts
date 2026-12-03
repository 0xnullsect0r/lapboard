/**
 * Resumable chunked upload, shared by the browser uploader. The phone app
 * speaks the same protocol (see docs/upload-protocol.md).
 */
export interface UploadProgress {
  file: string;
  sent: number;
  total: number;
}

export async function uploadSession(
  base: string,
  files: File[],
  onProgress: (p: UploadProgress) => void,
  headers: Record<string, string> = {},
  trackId: number | null = null,
): Promise<{ session: string; url: string }> {
  const j = { "content-type": "application/json", accept: "application/json", ...headers };
  const start = await fetch("/api/device/uploads", {
    method: "POST",
    headers: j,
    body: JSON.stringify({ name: base, files: files.map((f) => ({ name: f.name, size: f.size })), ...(trackId != null ? { trackId } : {}) }),
  });
  const s = await start.json();
  if (!start.ok) throw new Error(s.error ?? "Could not start the upload.");
  const chunk: number = s.chunkSize;
  for (const row of s.files as { kind: string; name: string; size: number; received: number }[]) {
    const f = files.find((x) => x.name === row.name)!;
    let off = row.received;
    onProgress({ file: f.name, sent: off, total: f.size });
    while (off < f.size) {
      const end = Math.min(f.size, off + chunk);
      let tries = 0;
      for (;;) {
        try {
          const r = await fetch(`/api/device/uploads/${encodeURIComponent(s.session)}/${row.kind}?offset=${off}`, {
            method: "PUT",
            headers: { "content-type": "application/octet-stream", ...headers },
            body: f.slice(off, end),
          });
          const d = await r.json();
          if (r.status === 409 && typeof d.received === "number") {
            off = d.received;
            break;
          }
          if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
          off = d.received;
          break;
        } catch (e) {
          if (++tries >= 5) throw e;
          await new Promise((res) => setTimeout(res, 1000 * tries));
        }
      }
      onProgress({ file: f.name, sent: off, total: f.size });
    }
  }
  const done = await fetch(`/api/device/uploads/${encodeURIComponent(s.session)}/complete`, { method: "POST", headers: j });
  const d = await done.json();
  if (!done.ok) throw new Error(d.error ?? "Upload incomplete.");
  return { session: d.session, url: d.url };
}

/** Groups picked files by TrackAddict base name (Log-… <track> - <lap>). */
export function groupByBase(files: File[]): Map<string, File[]> {
  const m = new Map<string, File[]>();
  for (const f of files) {
    if (!/\.(csv|mp4|mov|tad|txt)$/i.test(f.name)) continue;
    const base = f.name.replace(/\.(csv|mp4|mov|tad|txt)$/i, "");
    m.set(base, [...(m.get(base) ?? []), f]);
  }
  return m;
}
