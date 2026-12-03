"use client";

import dynamic from "next/dynamic";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { postJson } from "@/components/AuthForm";
import { btnActive, btnCls, btnDanger, btnGhost, inputCls } from "@/components/forms";
import { Icon } from "@/components/ui";
import { toast, toastNext } from "@/components/Toasts";
import { parseCoords } from "@/lib/coords";
import { fmtLap } from "@/lib/sectors";
import {
  autoHeading,
  definitionWarnings,
  MAX_SPLITS,
  previewTiming,
  RADIUS_DEFAULT,
  RADIUS_MAX,
  RADIUS_MIN,
  type Definition,
  type Mode,
  type RefLine,
  type TimingPointT,
} from "@/lib/trackdef";
import type { MapPoint } from "./EditorMap";

const EditorMap = dynamic(() => import("./EditorMap"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center rounded-lg border border-line bg-panel-2 text-sm text-muted">Loading the map…</div>,
});

/* ---------------------------------------------------------------- state */

type HeadingSource = "auto" | "manual";
interface EP extends TimingPointT {
  id: string;
  src: HeadingSource;
}
interface State {
  mode: Mode;
  start: EP | null;
  finish: EP | null;
  splits: EP[];
}
type Place = null | "finish" | "start" | "split" | "move";

let nextId = 1;
const ep = (p: TimingPointT, src: HeadingSource, id = `p${nextId++}`): EP => ({ ...p, id, src });

function fromDefinition(d: Definition | null | undefined): State {
  if (!d) return { mode: "circuit", start: null, finish: null, splits: [] };
  return {
    mode: d.mode,
    start: d.start ? ep(d.start, "manual", "start") : null,
    finish: ep(d.finish, "manual", "finish"),
    splits: d.splits.map((p) => ep(p, "manual")),
  };
}

const strip = (p: EP | null): TimingPointT | null => (p ? { lat: +p.lat.toFixed(7), lon: +p.lon.toFixed(7), radius: Math.round(p.radius * 10) / 10, heading: p.heading } : null);

function toDefinition(s: State) {
  return {
    mode: s.mode,
    start: s.mode === "segment" ? strip(s.start) : null,
    finish: strip(s.finish),
    splits: s.splits.map((p) => strip(p)!),
  };
}

const isEmpty = (s: State) => !s.finish && !s.splits.length && (s.mode === "circuit" || !s.start);

/* ---------------------------------------------------------------- small pieces */

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-md border border-line-strong bg-bg p-[3px]">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={`min-h-9 rounded-[5px] px-3 text-sm transition-colors ${
            value === o.v ? "bg-panel-2 font-medium text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-fg"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A small compass: click to set the heading (the number input is the keyboard way). */
function Dial({ heading, onPick }: { heading: number | null; onPick: (deg: number) => void }) {
  return (
    <svg
      viewBox="-30 -30 60 60"
      className="size-14 shrink-0 cursor-pointer"
      aria-hidden
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - (r.left + r.width / 2);
        const y = e.clientY - (r.top + r.height / 2);
        onPick(Math.round(((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360) % 360);
      }}
    >
      <circle r="27" fill="var(--bg)" stroke="var(--line-strong)" strokeWidth="1.5" />
      {[0, 90, 180, 270].map((a) => (
        <line key={a} x1="0" y1="-27" x2="0" y2="-22" stroke="var(--muted)" strokeWidth="1.5" transform={`rotate(${a})`} />
      ))}
      <text y="-13" textAnchor="middle" fontSize="8" fill="var(--muted)" fontWeight="700">
        N
      </text>
      {heading != null ? (
        <g transform={`rotate(${heading})`}>
          <line x1="0" y1="10" x2="0" y2="-20" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
          <path d="M-5 -15 L0 -24 L5 -15 Z" fill="var(--accent)" />
        </g>
      ) : (
        <circle r="3" fill="var(--dim)" />
      )}
    </svg>
  );
}

function NumField({
  label,
  value,
  onCommit,
  min,
  max,
  step,
  id,
  suffix,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  min: number;
  max: number;
  step: number;
  id: string;
  suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setText(String(value));
    setErr(null);
  }, [value]);
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          inputMode="decimal"
          value={text}
          aria-invalid={!!err}
          aria-describedby={err ? `${id}-err` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value.replace(",", "."));
            if (e.target.value.trim() === "" || !Number.isFinite(v)) return setErr("Enter a number.");
            if (v < min || v > max) return setErr(`Between ${min} and ${max}.`);
            setErr(null);
            onCommit(v);
          }}
          className={`${inputCls} font-mono ${err ? "border-crit focus:border-crit" : ""}`}
          step={step}
        />
        {suffix && <span className="text-[13px] text-muted">{suffix}</span>}
      </div>
      {err && (
        <span id={`${id}-err`} className="text-xs text-crit">
          {err}
        </span>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- the editor */

export interface EditorProps {
  track: { id: number; name: string; notes: string; definition: Definition | null; version: number } | null;
  sessions: number;
  withVideo: number;
  videoMinutes: number;
  canSuggest: boolean;
  backHref: string;
  /** the track's planned route, drawn under the timing points */
  route?: [number, number][] | null;
}

export function TrackEditor({ track, sessions, withVideo, videoMinutes, canSuggest, backHref, route }: EditorProps) {
  const isNew = !track;
  const [name, setName] = useState(track?.name ?? "");
  const [notes, setNotes] = useState(track?.notes ?? "");
  const [st, setSt] = useState<State>(() => fromDefinition(track?.definition));
  const [selected, setSelected] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>(() => (track?.definition ? null : "finish"));
  const [lines, setLines] = useState<RefLine[]>([]);
  const [showLines, setShowLines] = useState(true);
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom?: number; seq: number } | null>(null);
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
  const [search, setSearch] = useState("");
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [geo, setGeo] = useState<"unknown" | "denied" | "busy">("unknown");
  const [busy, setBusy] = useState(false);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [render, setRender] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const baseline = useRef(JSON.stringify({ name: track?.name ?? "", notes: track?.notes ?? "", d: toDefinition(fromDefinition(track?.definition)) }));
  const dirty = JSON.stringify({ name, notes, d: toDefinition(st) }) !== baseline.current;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  /* reference lines (your driving on this track) */
  useEffect(() => {
    if (!track) return;
    fetch(`/api/tracks/${track.id}/reference?sessions=5`, { headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : { lines: [] }))
      .then((d: { lines: RefLine[] }) => setLines(d.lines ?? []))
      .catch(() => toast("Couldn't load your driving for this track.", "error"));
  }, [track]);

  /* geolocation permission */
  useEffect(() => {
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (p.state === "denied") setGeo("denied");
        p.onchange = () => setGeo(p.state === "denied" ? "denied" : "unknown");
      })
      .catch(() => {});
  }, []);

  /* unsaved-changes guard: leaving the page, and in-app links */
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const click = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.closest(".leaflet-control-attribution")) return;
      if (!window.confirm("Leave without saving? Your changes to the timing points will be lost.")) e.preventDefault();
      else dirtyRef.current = false;
    };
    window.addEventListener("beforeunload", before);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", before);
      document.removeEventListener("click", click, true);
    };
  }, []);

  /* Esc leaves place mode */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && place) setPlace(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [place]);

  /* ------------------------------------------------ editing helpers */

  const heading = useCallback((lat: number, lon: number) => autoHeading(lines, lat, lon), [lines]);

  /** Moves a point; an automatic heading follows the driving at the new spot, a manual one stays. */
  const moved = useCallback((p: EP, lat: number, lon: number): EP => ({ ...p, lat, lon, heading: p.src === "auto" ? heading(lat, lon) : p.heading }), [heading]);

  const update = (key: string, f: (p: EP) => EP) =>
    setSt((s) => ({
      ...s,
      start: key === "start" && s.start ? f(s.start) : s.start,
      finish: key === "finish" && s.finish ? f(s.finish) : s.finish,
      splits: s.splits.map((p) => (p.id === key ? f(p) : p)),
    }));

  const placeAt = (lat: number, lon: number) => {
    if (!place) return;
    const fresh = (id?: string): EP => ep({ lat, lon, radius: RADIUS_DEFAULT, heading: heading(lat, lon) }, "auto", id);
    if (place === "finish") {
      setSt((s) => ({ ...s, finish: s.finish ? moved(s.finish, lat, lon) : fresh("finish") }));
      setSelected("finish");
      setPlace(st.mode === "segment" || st.finish ? null : "split");
    } else if (place === "start") {
      setSt((s) => ({ ...s, start: s.start ? moved(s.start, lat, lon) : fresh("start") }));
      setSelected("start");
      setPlace(st.finish ? null : "finish");
    } else if (place === "split") {
      if (st.splits.length >= MAX_SPLITS) return toast(`A track can have at most ${MAX_SPLITS} splits.`, "error");
      const p = fresh();
      setSt((s) => {
        const at = s.splits.findIndex((x) => x.id === selected);
        const splits = [...s.splits];
        splits.splice(at >= 0 ? at + 1 : splits.length, 0, p);
        return { ...s, splits };
      });
      setSelected(p.id);
    } else if (place === "move" && selected) {
      update(selected, (p) => moved(p, lat, lon));
      setPlace(null);
    }
  };

  const select = (key: string, zoom = false) => {
    setSelected(key);
    if (zoom) {
      const p = key === "start" ? st.start : key === "finish" ? st.finish : st.splits.find((x) => x.id === key);
      if (p) setFocus({ lat: p.lat, lon: p.lon, seq: Date.now() });
    }
  };

  const remove = (key: string) => {
    setSt((s) => ({ ...s, start: key === "start" ? null : s.start, finish: key === "finish" ? null : s.finish, splits: s.splits.filter((p) => p.id !== key) }));
    if (selected === key) setSelected(null);
    setArmed(null);
  };

  const shift = (key: string, by: -1 | 1) =>
    setSt((s) => {
      const i = s.splits.findIndex((p) => p.id === key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= s.splits.length) return s;
      const splits = [...s.splits];
      [splits[i], splits[j]] = [splits[j], splits[i]];
      return { ...s, splits };
    });

  const setMode = (m: Mode) => {
    setSt((s) => ({ ...s, mode: m }));
    if (m === "circuit" && selected === "start") setSelected(null);
    if (place === "start" && m === "circuit") setPlace(null);
  };

  const useLocation = () => {
    if (!navigator.geolocation) return setGeo("denied");
    setGeo("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo("unknown");
        const { latitude: lat, longitude: lon } = pos.coords;
        setFocus({ lat, lon, zoom: 18, seq: Date.now() });
        if (place) placeAt(lat, lon);
        else setPin({ lat, lon });
      },
      (err) => {
        setGeo(err.code === err.PERMISSION_DENIED ? "denied" : "unknown");
        toast(err.code === err.PERMISSION_DENIED ? "Location is blocked for this site. Allow it in the browser to use your position." : `Couldn't get your location: ${err.message}`, "error");
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const goTo = (e: React.FormEvent) => {
    e.preventDefault();
    const c = parseCoords(search);
    if (!c) return setSearchErr("Enter coordinates like 45.1093, -123.4320. Place names aren't supported.");
    setSearchErr(null);
    setPin(c);
    setFocus({ ...c, zoom: 18, seq: Date.now() });
  };

  const suggest = async () => {
    if (!track) return;
    const r = await fetch(`/api/tracks/${track.id}/suggest`, { headers: { accept: "application/json" } });
    const d = (await r.json().catch(() => null)) as { finish: TimingPointT; splits: TimingPointT[] } | null;
    if (!r.ok || !d) return toast("No TrackAddict points found in this track's recordings.", "error");
    setSt({ mode: "circuit", start: null, finish: ep(d.finish, "manual", "finish"), splits: d.splits.map((p) => ep(p, "manual")) });
    setSelected("finish");
    setPlace(null);
    setFocus({ lat: d.finish.lat, lon: d.finish.lon, zoom: 15, seq: Date.now() });
    toast(`Loaded TrackAddict's start/finish and ${d.splits.length} splits. Adjust them, then save.`);
  };

  /* ------------------------------------------------ derived */

  const list = useMemo(() => {
    const out: { key: string; name: string; short: string; kind: MapPoint["kind"]; p: EP; splitIndex: number }[] = [];
    if (st.mode === "segment" && st.start) out.push({ key: "start", name: "Start", short: "A", kind: "start", p: st.start, splitIndex: -1 });
    st.splits.forEach((p, i) => out.push({ key: p.id, name: `Split ${i + 1}`, short: String(i + 1), kind: "split", p, splitIndex: i }));
    if (st.finish) out.push({ key: "finish", name: st.mode === "segment" ? "Finish" : "Start/finish", short: st.mode === "segment" ? "B" : "", kind: st.mode === "segment" ? "end" : "finish", p: st.finish, splitIndex: -1 });
    return out;
  }, [st]);

  const mapPoints: MapPoint[] = useMemo(
    () => list.map((x) => ({ key: x.key, kind: x.kind, label: x.short, name: x.name, lat: x.p.lat, lon: x.p.lon, radius: x.p.radius, heading: x.p.heading })),
    [list],
  );

  const def = toDefinition(st);
  const warnings = useMemo(() => (isEmpty(st) ? [] : definitionWarnings(def, lines)), [JSON.stringify(def), lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocking = warnings.filter((w) => w.level === "error");
  const sectors = st.splits.length + 1;

  const deferred = useDeferredValue(JSON.stringify(def));
  const newest = lines.find((l) => l.t && l.mps);
  const preview = useMemo(() => {
    const d = JSON.parse(deferred) as ReturnType<typeof toDefinition>;
    if (!newest?.t || !newest.mps || !d.finish || (d.mode === "segment" && !d.start)) return null;
    return previewTiming({ t: newest.t, points: newest.points, mps: newest.mps }, { ...d, finish: d.finish });
  }, [deferred, newest]);

  /* ------------------------------------------------ saving */

  const validName = () => {
    if (!name.trim()) {
      setNameErr("Name the track.");
      document.getElementById("track-name")?.focus();
      return false;
    }
    setNameErr(null);
    return true;
  };

  async function save(retime: boolean) {
    if (!validName()) return;
    if (blocking.length && !isEmpty(st)) {
      setSaveErr(blocking[0].text);
      return;
    }
    setBusy(true);
    setSaveErr(null);
    const body = { name: name.trim(), notes, definition: isEmpty(st) ? null : def };
    const r = isNew ? await postJson("/api/tracks", body) : await postJson(`/api/tracks/${track.id}`, body, "PATCH");
    if (!r.ok) {
      setBusy(false);
      const msg = String(r.data.error ?? "Saving failed.");
      setSaveErr(msg);
      if (/name/i.test(msg)) setNameErr(msg);
      return toast(`Not saved: ${msg}`, "error");
    }
    const id = isNew ? Number(r.data.id) : track.id;
    if (retime) {
      const q = await postJson(`/api/tracks/${id}/retime`, { render });
      if (!q.ok) {
        setBusy(false);
        return toast(`Saved, but re-timing didn't start: ${String(q.data.error ?? "unknown error")}`, "error");
      }
      const n = Number(q.data.queued);
      const rr = Number(q.data.renders);
      toastNext(`Saved. Re-timing ${n} ${n === 1 ? "session" : "sessions"}${rr ? `, then re-rendering ${rr} ${rr === 1 ? "video" : "videos"}` : ""}.`);
    } else toastNext(isNew ? "Track created." : `Saved timing points (version ${String(r.data.version)}).`);
    dirtyRef.current = false;
    window.location.href = `/tracks/${id}`;
  }

  /* ------------------------------------------------ render */

  const placeHint: Record<Exclude<Place, null>, string> = {
    finish: st.mode === "segment" ? "Click the map to place the finish" : "Click the map to place the start/finish",
    start: "Click the map to place the start",
    split: "Click the map to add a split",
    move: "Click the map to move the selected point",
  };
  const selName = list.find((x) => x.key === selected)?.name;

  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* map column */}
      <div className="grid content-start gap-3 lg:sticky lg:top-6 lg:self-start">
        <div className="flex flex-wrap items-start gap-2">
          <form onSubmit={goTo} className="grid min-w-0 flex-1 basis-72 gap-1" role="search">
            <label htmlFor="goto" className="sr-only">
              Go to coordinates or place
            </label>
            <div className="flex gap-2">
              <input
                id="goto"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Go to coordinates or place"
                aria-describedby={searchErr ? "goto-err" : undefined}
                aria-invalid={!!searchErr}
                className={`${inputCls} font-mono`}
              />
              <button type="submit" className={`${btnGhost} shrink-0`}>
                Go
              </button>
            </div>
            {searchErr && (
              <span id="goto-err" className="text-xs text-crit">
                {searchErr}
              </span>
            )}
          </form>
          <span title={geo === "denied" ? "Location is blocked for this site in the browser" : undefined}>
            <button type="button" onClick={useLocation} disabled={geo === "denied" || geo === "busy"} className={btnGhost}>
              <Icon name="locate" size={16} />
              {geo === "busy" ? "Locating…" : "Use my location"}
            </button>
          </span>
        </div>
        <p aria-live="polite" className={`flex min-h-9 items-center gap-2.5 rounded-md border px-3 text-[13px] ${place ? "border-accent bg-accent-soft text-fg" : "border-line bg-panel text-muted"}`}>
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${place ? "tick-live bg-accent" : "bg-dim"}`} />
          {place ? (
            <span>
              {placeHint[place]}
              <span className="text-muted"> · Esc to stop</span>
            </span>
          ) : selName ? (
            <span>{selName} selected. Drag it, or choose Move selected.</span>
          ) : (
            <span>Choose what to place, or select a point on the map.</span>
          )}
        </p>
        <div className="relative h-[60vh] min-h-80 lg:h-[calc(100dvh-13rem)]">
          <EditorMap
            points={mapPoints}
            selected={selected}
            placing={!!place}
            lines={lines}
            showLines={showLines}
            route={route}
            focus={focus}
            pin={pin}
            onClick={placeAt}
            onSelect={(k) => select(k)}
            onDrag={(k, lat, lon) => {
              update(k, (p) => moved(p, lat, lon));
              setSelected(k);
            }}
          />
        </div>
        <p className="text-xs leading-relaxed text-muted">
          {route ? "Blue: the track's planned route. " : ""}
          {lines.length ? `Cyan lines: your last ${lines.length} ${lines.length === 1 ? "drive" : "drives"} here, newest brightest. ` : isNew ? "Your driving shows here once the track has sessions. " : ""}
          Drag a point to move it, or select it and use the inputs. Arrow keys pan the map, + and − zoom.
        </p>
      </div>

      {/* inspector */}
      <div className="grid content-start gap-4">
        <section className="panel grid gap-4 p-4">
          <div className="grid gap-1.5">
            <label htmlFor="track-name" className="text-[13px] font-medium">
              Track name
            </label>
            <input
              id="track-name"
              value={name}
              required
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() && setNameErr(null)}
              aria-invalid={!!nameErr}
              aria-describedby={nameErr ? "track-name-err" : undefined}
              className={`${inputCls} ${nameErr ? "border-crit" : ""}`}
            />
            {nameErr && (
              <span id="track-name-err" className="text-xs text-crit">
                {nameErr}
              </span>
            )}
          </div>
          <details className="group" open={!!notes && isNew}>
            <summary className="min-h-6 cursor-pointer select-none text-[13px] font-medium text-muted hover:text-fg">Notes</summary>
            <label htmlFor="track-notes" className="sr-only">
              Notes
            </label>
            <textarea id="track-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${inputCls} mt-2`} />
          </details>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium">Mode</span>
            <Seg
              label="Mode"
              value={st.mode}
              onChange={setMode}
              options={[
                { v: "circuit", label: "Circuit (laps)" },
                { v: "segment", label: "Point to point" },
              ]}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium">Place on the map</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-2">
              {(st.mode === "segment"
                ? ([
                    ["start", st.start ? "Move start" : "Place start"],
                    ["finish", st.finish ? "Move finish" : "Place finish"],
                  ] as const)
                : ([["finish", st.finish ? "Move start/finish" : "Place start/finish"]] as const)
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={place === k} onClick={() => setPlace(place === k ? null : k)} className={`${place === k ? btnActive : btnGhost} whitespace-normal py-1.5 text-center leading-tight`}>
                  {label}
                </button>
              ))}
              <button type="button" aria-pressed={place === "split"} onClick={() => setPlace(place === "split" ? null : "split")} className={`${place === "split" ? btnActive : btnGhost} whitespace-normal py-1.5 text-center leading-tight`}>
                Add split
              </button>
              <button
                type="button"
                aria-pressed={place === "move"}
                disabled={!selected}
                title={selected ? undefined : "Select a point first"}
                onClick={() => setPlace(place === "move" ? null : "move")}
                className={`${place === "move" ? btnActive : btnGhost} whitespace-normal py-1.5 text-center leading-tight`}
              >
                Move selected
              </button>
            </div>
          </div>
          {lines.length > 0 && (
            <label className="flex min-h-8 items-center gap-3 text-sm">
              <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} className="size-4 accent-[var(--accent)]" />
              Show my driving
            </label>
          )}
          {canSuggest && !track?.definition && (
            <button type="button" onClick={suggest} className={`${btnGhost} justify-self-start`}>
              Start from TrackAddict&apos;s points
            </button>
          )}
        </section>

        <section className="panel overflow-hidden" aria-labelledby="pts-title">
          <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
            <h2 id="pts-title" className="text-[15px] font-semibold">
              Timing points
            </h2>
            <span className="text-xs text-muted tnum">
              Sectors: {isEmpty(st) ? "—" : sectors}
            </span>
          </div>
          {list.length === 0 ? (
            <p className="px-4 py-5 text-sm leading-relaxed text-muted">
              {st.mode === "segment" ? "Place the start, then the finish." : "Place the start/finish line first, then add splits in driving order."}
              {!isNew && " With no points, sessions keep TrackAddict's timing."}
            </p>
          ) : (
            <ol className="divide-y divide-line">
              {list.map((x) => (
                <PointRow
                  key={x.key}
                  item={x}
                  selected={selected === x.key}
                  splits={st.splits.length}
                  lines={lines}
                  armed={armed === x.key}
                  onSelect={() => select(x.key, true)}
                  onChange={(f) => update(x.key, f)}
                  onShift={(by) => shift(x.key, by)}
                  onDelete={() => {
                    if (armed !== x.key) {
                      setArmed(x.key);
                      setTimeout(() => setArmed((a) => (a === x.key ? null : a)), 4000);
                      return;
                    }
                    remove(x.key);
                  }}
                />
              ))}
            </ol>
          )}
          {warnings.length > 0 && (
            <ul className="grid gap-2 border-t border-line px-4 py-3 text-[13px]" aria-live="polite">
              {warnings.map((w) => (
                <li key={w.text} className={`flex gap-2 ${w.level === "error" ? "text-crit" : "text-slow"}`}>
                  <span className="mt-px">
                    <Icon name="alert" size={15} />
                  </span>
                  <span>
                    <span className="sr-only">{w.level === "error" ? "Must fix: " : "Warning: "}</span>
                    {w.text}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel p-4" aria-labelledby="pv-title">
          <h2 id="pv-title" className="text-[15px] font-semibold">
            Preview
          </h2>
          <p className="text-xs text-muted">Approximate, from your newest drive. Saving re-times exactly.</p>
          <div className="mt-3 text-sm" aria-live="polite">
            {!newest ? (
              <span className="text-muted">{isNew ? "The preview needs a session on this track." : "No driving on this track to preview with yet."}</span>
            ) : !preview ? (
              <span className="text-muted">Place the {st.mode === "segment" ? "start and finish" : "start/finish"} to see laps from your newest drive.</span>
            ) : preview.laps.length === 0 ? (
              <span className="text-slow">No {st.mode === "segment" ? "runs" : "laps"} in your newest drive with these points. Check the positions and directions.</span>
            ) : (
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                {preview.laps.map((l) => (
                  <span key={l.num} className="whitespace-nowrap">
                    <span className="mr-1.5 text-xs text-muted">
                      {st.mode === "segment" ? "Run" : "Lap"} {l.num}
                    </span>
                    <span className="timing text-xl">{fmtLap(l.time, 1)}</span>
                  </span>
                ))}
                <span className={`text-xs ${preview.completeMin === preview.sectors ? "text-ok" : "text-slow"}`}>
                  {preview.completeMin}/{preview.sectors} sectors
                </span>
              </span>
            )}
          </div>
        </section>

        <div className="grid gap-2">
          {saveErr && (
            <p role="alert" className="text-xs text-crit">
              {saveErr}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => save(false)} className={!isNew && sessions > 0 ? btnGhost : btnCls}>
              {busy ? "Saving…" : isNew ? "Create track" : "Save"}
            </button>
            {!isNew && sessions > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!validName()) return;
                  if (blocking.length && !isEmpty(st)) return setSaveErr(blocking[0].text);
                  dialog.current?.showModal();
                }}
                className={btnCls}
              >
                Save and re-time sessions
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (dirty && !window.confirm("Leave without saving? Your changes to the timing points will be lost.")) return;
                dirtyRef.current = false;
                window.location.href = backHref;
              }}
              className="inline-flex min-h-9 items-center px-2 text-sm text-muted hover:text-fg"
            >
              Cancel
            </button>
            {dirty && (
              <span className="flex items-center gap-1.5 text-xs text-slow">
                <span aria-hidden className="size-1.5 rounded-full bg-slow" />
                Unsaved changes
              </span>
            )}
          </div>
        </div>
      </div>

      <dialog ref={dialog} className="lb-dialog m-auto w-[min(30rem,calc(100vw-2rem))] rounded-lg border border-line-strong bg-panel p-0 text-fg shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]" aria-labelledby="rt-title">
        <form
          method="dialog"
          className="grid gap-4 p-5 sm:p-6"
          onSubmit={(e) => {
            e.preventDefault();
            dialog.current?.close();
            save(true);
          }}
        >
          <h2 id="rt-title" className="text-lg font-semibold">
            Re-time {sessions} {sessions === 1 ? "session" : "sessions"}?
          </h2>
          <p className="text-sm text-muted">Lap times and sector colours update. Sessions timed with older points keep their own laps until this finishes.</p>
          {withVideo > 0 && (
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" checked={render} onChange={(e) => setRender(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
              <span>
                Re-render overlay videos that still have their original ({withVideo} {withVideo === 1 ? "video" : "videos"}, ≈ {Math.max(1, Math.round(videoMinutes))} min of footage)
              </span>
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" className={btnGhost} onClick={() => dialog.current?.close()}>
              Back
            </button>
            <button type="submit" className={btnCls} autoFocus>
              Save and re-time
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

const inputNarrow = inputCls.replace("w-full ", "");


/* ---------------------------------------------------------------- one point in the list */

function PointRow({
  item,
  selected,
  splits,
  lines,
  armed,
  onSelect,
  onChange,
  onShift,
  onDelete,
}: {
  item: { key: string; name: string; short: string; kind: MapPoint["kind"]; p: EP; splitIndex: number };
  selected: boolean;
  splits: number;
  lines: RefLine[];
  armed: boolean;
  onSelect: () => void;
  onChange: (f: (p: EP) => EP) => void;
  onShift: (by: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { p, key, name } = item;
  const auto = lines.length ? autoHeading(lines, p.lat, p.lon) : null;
  const id = `pt-${key}`;
  const dir = p.heading == null ? "any direction" : `heading ${Math.round(p.heading)}°${p.src === "auto" ? " (from your driving)" : ""}`;
  return (
    <li className={selected ? "bg-panel-2/60" : ""}>
      <div className={`flex items-center gap-3 border-l-2 py-2.5 pl-3.5 pr-4 ${selected ? "border-accent" : "border-transparent"}`}>
        <Badge kind={item.kind} label={item.short} />
        <button type="button" onClick={onSelect} aria-expanded={selected} aria-controls={`${id}-body`} className="min-w-0 flex-1 text-left">
          <span className="block text-sm font-semibold">{name}</span>
          <span className="block truncate font-mono text-xs text-muted">
            {p.lat.toFixed(6)}, {p.lon.toFixed(6)}
          </span>
          <span className="block text-xs text-muted">
            r {Math.round(p.radius)} m · {dir}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {item.splitIndex >= 0 && (
            <>
              <IconBtn label={`Move ${name} up`} disabled={item.splitIndex === 0} onClick={() => onShift(-1)}>
                <path d="M6 10l4-4 4 4" />
              </IconBtn>
              <IconBtn label={`Move ${name} down`} disabled={item.splitIndex === splits - 1} onClick={() => onShift(1)}>
                <path d="M6 7l4 4 4-4" />
              </IconBtn>
            </>
          )}
        </div>
      </div>
      {selected && (
        <div id={`${id}-body`} className="grid gap-4 border-l-2 border-accent pb-5 pl-3.5 pr-4 pt-1">
          <div className="grid grid-cols-2 gap-3">
            <NumField id={`${id}-lat`} label="Latitude" value={+p.lat.toFixed(7)} min={-90} max={90} step={0.000001} onCommit={(v) => onChange((q) => ({ ...q, lat: v, heading: q.src === "auto" ? autoHeading(lines, v, q.lon) : q.heading }))} />
            <NumField id={`${id}-lon`} label="Longitude" value={+p.lon.toFixed(7)} min={-180} max={180} step={0.000001} onCommit={(v) => onChange((q) => ({ ...q, lon: v, heading: q.src === "auto" ? autoHeading(lines, q.lat, v) : q.heading }))} />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-r`} className="label">
              Radius
            </label>
            <div className="flex items-center gap-3">
              <input
                id={`${id}-r`}
                type="range"
                min={RADIUS_MIN}
                max={100}
                step={1}
                value={Math.min(100, p.radius)}
                onChange={(e) => onChange((q) => ({ ...q, radius: Number(e.target.value) }))}
                className="h-9 min-w-0 flex-1 accent-[var(--accent)]"
              />
              <input
                type="number"
                aria-label={`${name} radius in metres`}
                min={RADIUS_MIN}
                max={RADIUS_MAX}
                value={p.radius}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= RADIUS_MIN && v <= RADIUS_MAX) onChange((q) => ({ ...q, radius: v }));
                }}
                className={`${inputNarrow} w-20 font-mono`}
              />
              <span className="text-[13px] text-muted">m</span>
            </div>
          </div>
          <fieldset className="grid gap-2">
            <legend className="label mb-1.5">Direction</legend>
            <div className="flex items-center gap-4">
              <Dial heading={p.heading} onPick={(deg) => onChange((q) => ({ ...q, heading: deg, src: "manual" }))} />
              <div className="grid flex-1 gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <label className="flex min-h-8 items-center gap-2">
                    <input type="radio" name={`${id}-dir`} checked={p.heading == null} onChange={() => onChange((q) => ({ ...q, heading: null, src: "manual" }))} className="size-4 accent-[var(--accent)]" />
                    Any
                  </label>
                  <label className="flex min-h-8 items-center gap-2">
                    <input
                      type="radio"
                      name={`${id}-dir`}
                      checked={p.heading != null}
                      onChange={() => onChange((q) => ({ ...q, heading: auto ?? 0, src: "manual" }))}
                      className="size-4 accent-[var(--accent)]"
                    />
                    Degrees
                  </label>
                  {p.heading != null && (
                    <input
                      type="number"
                      min={0}
                      max={359}
                      aria-label={`${name} heading in degrees`}
                      value={Math.round(p.heading)}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) onChange((q) => ({ ...q, heading: ((Math.round(v) % 360) + 360) % 360, src: "manual" }));
                      }}
                      className={`${inputNarrow} w-20 font-mono`}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <button
                    type="button"
                    disabled={auto == null}
                    onClick={() => onChange((q) => ({ ...q, heading: auto, src: "auto" }))}
                    className={`${btnGhost} min-h-8 px-2.5 text-[13px]`}
                    title={auto == null ? "None of your recent driving passes within 25 m" : undefined}
                  >
                    Use my driving
                  </button>
                  {p.src === "auto" && p.heading != null ? `Heading ${Math.round(p.heading)}° (from your driving)` : auto == null && lines.length ? "No driving within 25 m" : null}
                </div>
              </div>
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onDelete} className={btnDanger}>
              {armed ? "Click again to delete" : `Delete ${name.toLowerCase()}`}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function Badge({ kind, label }: { kind: MapPoint["kind"]; label: string }) {
  if (kind === "finish")
    return (
      <span aria-hidden className="grid size-7 shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-[4px] border border-line-strong">
        <span className="bg-fg" />
        <span className="bg-bg" />
        <span className="bg-bg" />
        <span className="bg-fg" />
      </span>
    );
  const cls = kind === "split" ? "rounded-full border-2 border-accent bg-panel text-fg" : kind === "start" ? "rounded-[4px] bg-ok text-[#04160b]" : "rounded-[4px] bg-fg text-bg";
  return (
    <span aria-hidden className={`timing grid size-7 shrink-0 place-items-center text-sm ${cls}`}>
      {label}
    </span>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="grid size-9 place-items-center rounded-md border border-line-strong text-muted transition-colors hover:border-dim hover:bg-panel-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-35">
      <svg width="18" height="18" viewBox="0 0 20 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
