"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, btnDanger, btnGhost, inputCls } from "@/components/styles";

interface Data {
  link: { track_id: number; track: string; method: "georef" | "fit"; residual_m: number | null } | null;
  georef: boolean;
  tracks: { id: number; name: string }[];
  suggested: { id: number; name: string; gap: number } | null;
}

/** "This sim track is that real road": link, re-link or unlink (docs/spec/sim.md, "Linking"). */
export function SimLinkPanel({ simTrackId, data }: { simTrackId: number; data: Data }) {
  const [track, setTrack] = useState(String(data.suggested?.id ?? data.link?.track_id ?? data.tracks[0]?.id ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const url = `/api/sim/tracks/${simTrackId}/link`;
  const act = async (body: unknown, method = "POST") => {
    setBusy(true);
    setErr(null);
    const { ok, data: d } = await postJson(url, body, method);
    setBusy(false);
    if (ok) window.location.reload();
    else setErr(String(d.error ?? "Couldn't link."));
  };
  if (data.link) {
    const warn = data.link.method === "fit" && (data.link.residual_m ?? 0) > 15;
    return (
      <div className="grid gap-3 text-[13px]">
        <p className="text-paper">
          Linked to <a href={`/tracks/${data.link.track_id}`}>{data.link.track}</a>{" "}
          {data.link.method === "georef" ? "exactly (this sim track is built from the real road)." : `by fitting the lines (mean gap ${(data.link.residual_m ?? 0).toFixed(1)} m).`}
        </p>
        {warn && <p className="text-danger">The lines don&apos;t match well (over 15 m apart on average): corners and sectors may be off.</p>}
        <div className="flex flex-wrap gap-2">
          <a className={btnCls} href={`/sim/compare?track=${simTrackId}`}>
            Compare sim vs real
          </a>
          <button type="button" disabled={busy} className={btnDanger} onClick={() => act({}, "DELETE")}>
            Unlink
          </button>
        </div>
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
    );
  }
  if (!data.tracks.length) return <p className="text-[13px] text-paper">Record the real road with the Lapboard app first; then link this sim track to it to compare.</p>;
  return (
    <div className="grid gap-3 text-[13px]">
      <p className="text-paper">
        {data.georef
          ? data.suggested
            ? `This sim track is built from a real road, and it matches your track ${data.suggested.name}. Link them to compare your sim and real laps.`
            : "This sim track is built from a real road. Pick your real track for it."
          : "Pick the real track this sim track recreates. Lapboard fits the two driven lines together (rotation, scale, position)."}
      </p>
      <label className="grid gap-1.5">
        <span className="font-medium">Real track</span>
        <select value={track} onChange={(e) => setTrack(e.target.value)} className={inputCls}>
          {data.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !track} className={btnCls} onClick={() => act({ trackId: Number(track), method: data.georef ? "georef" : "fit" })}>
          {busy ? "Linking…" : "Link to real track"}
        </button>
        {data.georef && (
          <button type="button" disabled={busy || !track} className={btnGhost} onClick={() => act({ trackId: Number(track), method: "fit" })} title="Fit the lines instead of using the georef">
            Fit instead
          </button>
        )}
      </div>
      {err && <p role="alert" className="text-danger">{err}</p>}
    </div>
  );
}
