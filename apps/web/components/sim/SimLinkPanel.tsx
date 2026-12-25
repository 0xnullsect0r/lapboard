"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { LinePick } from "@/components/sim/LinePick";
import { btnCls, btnDanger, btnGhost, inputCls } from "@/components/styles";

interface Data {
  link: { track_id: number; track: string; method: "georef" | "fit"; residual_m: number | null } | null;
  georef: boolean;
  tracks: { id: number; name: string }[];
  suggested: { id: number; name: string; gap: number } | null;
}

/** GET /api/sim/tracks/[id]/link?track=: both lines, start/finish first, in driving order. */
interface Lines {
  sim: { lat: number[]; lon: number[]; x: number[] | null; z: number[] | null; geo: boolean };
  real: { lat: number[]; lon: number[] };
}

/** Mean gap above which a fit is flagged (docs/spec/sim.md, "Linking"). */
export const FIT_WARN_M = 15;

type Step = { kind: "pick" } | { kind: "confirm"; method: "georef" | "fit"; lines: Lines } | { kind: "done"; method: "georef" | "fit"; residual: number | null; track: string };

/**
 * "This sim track is that real road": link, re-link or unlink (docs/spec/sim.md, "Linking").
 * Georef: pick the real track, then confirm direction and start/finish (pre-filled from both laps).
 * Fit: pick the real track, mark start/finish on both maps and confirm the direction; the result shows
 * the fit's mean gap and warns above 15 m.
 */
export function SimLinkPanel({ simTrackId, data }: { simTrackId: number; data: Data }) {
  const [track, setTrack] = useState(String(data.suggested?.id ?? data.link?.track_id ?? data.tracks[0]?.id ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [simMark, setSimMark] = useState(0);
  const [realMark, setRealMark] = useState(0);
  const [sameWay, setSameWay] = useState(false);
  const url = `/api/sim/tracks/${simTrackId}/link`;
  const trackName = data.tracks.find((t) => String(t.id) === track)?.name ?? "";

  const start = async (method: "georef" | "fit") => {
    setBusy(true);
    setErr(null);
    const res = await fetch(`${url}?track=${encodeURIComponent(track)}`, { headers: { accept: "application/json" } }).catch(() => null);
    const d = res ? ((await res.json().catch(() => ({}))) as Lines & { error?: string }) : { error: "Couldn't reach the server." };
    setBusy(false);
    if (!res?.ok || "error" in d) return setErr(String((d as { error?: string }).error ?? "Couldn't load the lines."));
    setSimMark(0);
    setRealMark(0);
    setSameWay(false);
    setStep({ kind: "confirm", method, lines: d as Lines });
  };

  const link = async (method: "georef" | "fit", lines: Lines) => {
    const body: Record<string, unknown> = { trackId: Number(track), method };
    if (method === "fit" && lines.sim.x && lines.sim.z) {
      body.marks = { sim: [lines.sim.x[simMark], lines.sim.z[simMark]], real: [lines.real.lat[realMark], lines.real.lon[realMark]] };
    }
    setBusy(true);
    setErr(null);
    const { ok, data: d } = await postJson(url, body);
    setBusy(false);
    if (!ok) return setErr(String(d.error ?? "Couldn't link."));
    const l = d.link as { residual_m?: number | null; track?: string } | undefined;
    setStep({ kind: "done", method, residual: l?.residual_m ?? null, track: l?.track ?? trackName });
  };

  const unlink = async () => {
    setBusy(true);
    setErr(null);
    const { ok, data: d } = await postJson(url, {}, "DELETE");
    setBusy(false);
    if (ok) window.location.reload();
    else setErr(String(d.error ?? "Couldn't unlink."));
  };

  const errEl = err && (
    <p role="alert" className="text-danger">
      {err}
    </p>
  );

  if (step.kind === "done") {
    const warn = step.method === "fit" && (step.residual ?? 0) > FIT_WARN_M;
    return (
      <div className="grid gap-3 text-[13px]">
        <p className="text-paper">
          Linked to {step.track}{" "}
          {step.method === "georef" ? "exactly." : `by fitting the lines: mean gap ${step.residual != null ? `${step.residual.toFixed(1)} m` : "unknown"}.`}
        </p>
        {warn && <p className="text-danger">The lines don&apos;t match well (over {FIT_WARN_M} m apart on average): corners and sectors may be off. Try marking start/finish more carefully.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnCls} onClick={() => window.location.reload()}>
            Done
          </button>
          {step.method === "fit" && (
            <button type="button" disabled={busy} className={btnGhost} onClick={() => start("fit")}>
              Mark again
            </button>
          )}
        </div>
      </div>
    );
  }

  if (step.kind === "confirm") {
    const { method, lines } = step;
    const fit = method === "fit";
    const canMark = !fit || (!!lines.sim.x && !!lines.sim.z);
    return (
      <div className="grid gap-3 text-[13px]">
        <p className="text-paper">
          {fit
            ? "Click each map where the start/finish line is (arrow keys nudge it). The arrows show the way each lap was driven: they must go the same way round."
            : "Start/finish is pre-filled from the start of each lap. Check the arrows go the same way round on both maps."}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <figure className="panel p-2">
            <LinePick lat={lines.sim.lat} lon={lines.sim.lon} mark={simMark} onPick={fit && canMark ? setSimMark : undefined} label="Sim track: start/finish and direction" />
            <figcaption className="label mt-1">Sim lap</figcaption>
          </figure>
          <figure className="panel p-2">
            <LinePick lat={lines.real.lat} lon={lines.real.lon} mark={realMark} onPick={fit ? setRealMark : undefined} label={`${trackName}: start/finish and direction`} />
            <figcaption className="label mt-1">{trackName}</figcaption>
          </figure>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={sameWay} onChange={(e) => setSameWay(e.target.checked)} />
          <span>Both laps go the same way round{fit ? " and the flags are on the start/finish" : ""}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !sameWay} className={btnCls} onClick={() => link(method, lines)}>
            {busy ? "Linking…" : fit ? "Fit and link" : "Confirm link"}
          </button>
          <button type="button" disabled={busy} className={btnGhost} onClick={() => setStep({ kind: "pick" })}>
            Back
          </button>
        </div>
        {!sameWay && <p className="text-xs text-paper">Laps driven the other way round can&apos;t be compared: drive the sim track the same direction as the real road.</p>}
        {errEl}
      </div>
    );
  }

  if (data.link) {
    const warn = data.link.method === "fit" && (data.link.residual_m ?? 0) > FIT_WARN_M;
    return (
      <div className="grid gap-3 text-[13px]">
        <p className="text-paper">
          Linked to <a href={`/tracks/${data.link.track_id}`}>{data.link.track}</a>{" "}
          {data.link.method === "georef" ? "exactly (this sim track is built from the real road)." : `by fitting the lines (mean gap ${(data.link.residual_m ?? 0).toFixed(1)} m).`}
        </p>
        {warn && <p className="text-danger">The lines don&apos;t match well (over {FIT_WARN_M} m apart on average): corners and sectors may be off.</p>}
        <div className="flex flex-wrap gap-2">
          <a className={btnCls} href={`/sim/compare?track=${simTrackId}`}>
            Compare sim vs real
          </a>
          {data.link.method === "fit" && (
            <button type="button" disabled={busy} className={btnGhost} onClick={() => start("fit")}>
              Re-mark
            </button>
          )}
          <button type="button" disabled={busy} className={btnDanger} onClick={unlink}>
            Unlink
          </button>
        </div>
        {errEl}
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
          : "Pick the real track this sim track recreates. Next you mark start/finish on both maps, and Lapboard fits the two driven lines together (rotation, scale, position)."}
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
        <button type="button" disabled={busy || !track} className={btnCls} onClick={() => start(data.georef ? "georef" : "fit")}>
          {busy ? "Loading…" : "Next"}
        </button>
        {data.georef && (
          <button type="button" disabled={busy || !track} className={btnGhost} onClick={() => start("fit")} title="Fit the lines instead of using the georef">
            Fit instead
          </button>
        )}
      </div>
      {errEl}
    </div>
  );
}
