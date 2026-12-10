"use client";

import { useState } from "react";
import { postJson } from "@/components/AuthForm";
import { Field } from "@/components/forms";
import { btnCls, inputCls } from "@/components/styles";
import { toast, toastNext } from "@/components/Toasts";

/** Title, track, car and notes. Changing the track re-times the session, so the button says so first. */
export function SessionMeta({
  id,
  title,
  notes,
  carId,
  cars,
  trackId,
  tracks,
}: {
  id: string;
  title: string;
  notes: string;
  carId: number | null;
  cars: { id: number; name: string }[];
  trackId: number | null;
  tracks: { id: number; name: string }[];
}) {
  const [track, setTrack] = useState(trackId == null ? "" : String(trackId));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const moving = track !== (trackId == null ? "" : String(trackId));
  const target = tracks.find((t) => String(t.id) === track)?.name;

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body: Record<string, unknown> = {
          title: String(f.get("title") ?? ""),
          notes: String(f.get("notes") ?? ""),
          car_id: f.get("car_id") ? Number(f.get("car_id")) : null,
        };
        if (moving) body.track_id = track ? Number(track) : null;
        setBusy(true);
        setMsg(null);
        const { ok, data } = await postJson(`/api/sessions/${encodeURIComponent(id)}`, body, "PATCH");
        setBusy(false);
        if (!ok) {
          const text = String(data.error ?? "Saving failed.");
          setMsg({ text, err: true });
          return toast(`Not saved: ${text}`, "error");
        }
        if (moving) {
          toastNext(target ? `Moved to ${target}. Re-timing with its points.` : "Removed from its track. Re-analysing.");
          window.location.reload();
          return;
        }
        setMsg({ text: "Saved.", err: false });
        toast("Session details saved.");
      }}
    >
      <Field label="Title">
        <input name="title" defaultValue={title} className={inputCls} />
      </Field>
      <div className="grid gap-1.5">
        <label htmlFor="session-track" className="text-[13px] font-medium">
          Track
        </label>
        <select id="session-track" value={track} onChange={(e) => setTrack(e.target.value)} aria-describedby={moving ? "session-track-note" : undefined} className={inputCls}>
          <option value="">None</option>
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        {moving && (
          <span id="session-track-note" className="text-xs leading-relaxed text-bone">
            {target ? `Saving moves this session to ${target} and re-times it with that track's points.` : "Saving takes this session off its track; it is analysed again without one."} Lap times and sector colours change.
          </span>
        )}
      </div>
      <Field label="Car" hint={cars.length ? undefined : <>Add cars in <a className="text-accent-bright" href="/settings#cars">Settings</a>.</>}>
        <select name="car_id" defaultValue={carId ?? ""} className={inputCls}>
          <option value="">—</option>
          {cars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Notes" hint="Weather, tires, passengers, what you tried.">
        <textarea name="notes" defaultValue={notes} rows={5} className={inputCls} />
      </Field>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={busy} className={btnCls}>
          {busy ? "Saving…" : moving ? "Save and re-time" : "Save"}
        </button>
        {msg && <span role="status" className={`text-[13px] ${msg.err ? "text-danger" : "text-ok"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
