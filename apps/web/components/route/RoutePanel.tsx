"use client";

import dynamic from "next/dynamic";
import { useId, useRef, useState } from "react";
import { postJson } from "@/components/AuthForm";
import { btnCls, btnDanger, btnGhost } from "@/components/styles";
import { toastNext } from "@/components/Toasts";
import { fmtDateTime } from "@/lib/format";
import { GRADE_WORD, parseGpx, type Route, type RouteSource } from "@/lib/routes";
import { fmtLap } from "@/lib/sectors";

const RouteLeaflet = dynamic(() => import("./RouteLeaflet"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-muted">Loading the map…</div>,
});

export interface LapChoice {
  sessionId: string;
  label: string;
  laps: { num: number; time: number | null }[];
}

export const SOURCE_LABEL: Record<RouteSource, string> = { osm: "OpenStreetMap roads", lap: "A driven lap", gpx: "GPX file", drawn: "Drawn" };

const selCls = "min-h-9 w-full rounded-md border border-line-strong bg-bg px-2.5 text-sm text-fg hover:border-dim focus:border-accent focus:outline-none";

/** "3 sharp, 5 tight, 2 easy": corners by grade, tightest first. */
function gradeSummary(r: Route): string {
  const by = new Map<number, number>();
  for (const c of r.corners) by.set(c.grade, (by.get(c.grade) ?? 0) + 1);
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([g, n]) => `${n} ${(GRADE_WORD[g] ?? "").toLowerCase()}`)
    .join(", ");
}

/**
 * The track page's Route panel (docs/spec/navigation.md): the planned route on the map with its
 * corners and the roads around it, what it is, and the ways to set it.
 */
export function RoutePanel({ trackId, route, choices, system, timezone }: { trackId: number; route: Route | null; choices: LapChoice[]; system: "imperial" | "metric"; timezone: string }) {
  const [busy, setBusy] = useState<null | "lap" | "gpx" | "osm" | "delete">(null);
  const [err, setErr] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [sid, setSid] = useState(choices[0]?.sessionId ?? "");
  const choice = choices.find((c) => c.sessionId === sid);
  const fastest = choice ? [...choice.laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0]?.num : undefined;
  const [lap, setLap] = useState<number | undefined>(fastest);
  const file = useRef<HTMLInputElement>(null);
  const ids = useId();
  const base = `/api/tracks/${trackId}/route`;

  const run = async (kind: NonNullable<typeof busy>, url: string, body: unknown, method: string, done: string) => {
    setBusy(kind);
    setErr(null);
    const { ok, data } = await postJson(url, body, method);
    setBusy(null);
    if (!ok) return setErr(String(data.error ?? "That didn't work."));
    toastNext(done);
    window.location.reload();
  };

  const importGpx = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    if (f.size > 50 * 1024 * 1024) return setErr("That file is over 50 MB.");
    const points = parseGpx(await f.text());
    if (file.current) file.current.value = "";
    if (points.length < 2) return setErr("No track or route points in that file.");
    if (points.length > 200000) return setErr(`That file has ${points.length.toLocaleString()} points; at most 200 000.`);
    await run("gpx", base, { points, source: "gpx" }, "PUT", `Route imported from ${f.name}.`);
  };

  const len = (m: number) => (system === "metric" ? `${(m / 1000).toFixed(2)} km` : `${(m / 1609.344).toFixed(2)} mi`);
  const named = route ? new Set(route.roadNames.map((r) => r[1]).filter(Boolean)).size : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className={`panel overflow-hidden p-0 ${route ? "h-[min(60vh,480px)] min-h-[300px]" : "self-start"}`}>
        {route ? (
          <RouteLeaflet route={route} />
        ) : (
          <div className="grid min-h-40 place-items-center px-6 py-8 text-center text-sm leading-relaxed text-muted">
            <p className="max-w-sm">
              No route yet. A route is the road you plan to drive: the phone navigates along it and calls the corners, and the session pages number corners from it.
            </p>
          </div>
        )}
      </div>

      <div className="grid content-start gap-5">
        {route && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4">
            <div>
              <dt className="label">Length</dt>
              <dd className="timing mt-1 text-2xl leading-none">{len(route.lengthM)}</dd>
            </div>
            <div>
              <dt className="label">Corners</dt>
              <dd className="timing mt-1 text-2xl leading-none">{route.corners.length}</dd>
            </div>
            <div>
              <dt className="label">Source</dt>
              <dd className="mt-1 text-[13px]">{SOURCE_LABEL[route.source] ?? route.source}</dd>
            </div>
            <div>
              <dt className="label">Updated</dt>
              <dd className="mt-1 text-[13px]">{fmtDateTime(route.updatedAt, timezone)}</dd>
            </div>
            <div className="col-span-2 text-xs leading-relaxed text-muted">
              {route.corners.length > 0 && <p>{gradeSummary(route)}.</p>}
              <p>
                {named || route.sideRoads.length
                  ? `${named} named ${named === 1 ? "road" : "roads"} on the route, ${route.sideRoads.length} side ${route.sideRoads.length === 1 ? "road" : "roads"} around it.`
                  : "No road names or side roads yet: fetch them from OpenStreetMap."}
              </p>
            </div>
          </dl>
        )}

        <section className="grid gap-2" aria-labelledby={`${ids}-lap`}>
          <h3 id={`${ids}-lap`} className="text-[13px] font-medium">
            Use a lap
          </h3>
          {choices.length ? (
            <>
              <label className="sr-only" htmlFor={`${ids}-s`}>
                Session
              </label>
              <select
                id={`${ids}-s`}
                className={selCls}
                value={sid}
                onChange={(e) => {
                  setSid(e.target.value);
                  const c = choices.find((x) => x.sessionId === e.target.value);
                  setLap(c ? [...c.laps].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9))[0]?.num : undefined);
                }}
              >
                {choices.map((c) => (
                  <option key={c.sessionId} value={c.sessionId}>
                    {c.label}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <label className="sr-only" htmlFor={`${ids}-l`}>
                  Lap
                </label>
                <select id={`${ids}-l`} className={selCls} value={lap ?? ""} onChange={(e) => setLap(Number(e.target.value))}>
                  {choice?.laps.map((l) => (
                    <option key={l.num} value={l.num}>
                      Lap {l.num}
                      {l.time != null ? ` · ${fmtLap(l.time)}` : ""}
                      {l.num === fastest ? " (fastest)" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={route ? btnGhost : btnCls}
                  disabled={!!busy || lap == null}
                  onClick={() => run("lap", `${base}/from-session`, { sessionId: sid, lap }, "POST", `Route made from lap ${lap}.`)}
                >
                  {busy === "lap" ? "Working…" : route ? "Replace" : "Use lap"}
                </button>
              </div>
              <p className="text-xs text-muted">The driven line, smoothed. Fetch road names afterwards so turns onto other roads become corners.</p>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted">No timed laps on this track yet.</p>
          )}
        </section>

        <section className="grid gap-2 border-t border-line pt-4">
          <input ref={file} type="file" accept=".gpx,application/gpx+xml,application/xml,text/xml" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => importGpx(e.target.files?.[0])} />
          <button type="button" className={`${btnGhost} justify-self-start`} disabled={!!busy} onClick={() => file.current?.click()}>
            {busy === "gpx" ? "Importing…" : "Import GPX"}
          </button>
          <p className="text-xs text-muted">Track points, or route points when the file has no track.</p>
        </section>

        {route && (
          <section className="grid gap-2 border-t border-line pt-4">
            <button type="button" className={`${btnGhost} justify-self-start`} disabled={!!busy} onClick={() => run("osm", `${base}/side-roads`, {}, "POST", "Side roads and road names fetched from OpenStreetMap.")}>
              {busy === "osm" ? "Asking OpenStreetMap…" : "Fetch side roads and road names"}
            </button>
            <p className="text-xs text-muted">{busy === "osm" ? "This can take up to a minute." : "From OpenStreetMap: the roads within 400 m, and the name of the road at each point."}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className={btnDanger}
                disabled={!!busy}
                onClick={() => {
                  if (!armed) {
                    setArmed(true);
                    setTimeout(() => setArmed(false), 4000);
                    return;
                  }
                  run("delete", base, {}, "DELETE", "Route deleted.");
                }}
              >
                {busy === "delete" ? "Deleting…" : armed ? "Click again to delete" : "Delete route"}
              </button>
            </div>
          </section>
        )}

        {err && (
          <p role="alert" className="rounded-md border border-crit/50 bg-panel px-3 py-2 text-[13px] text-crit">
            {err}
          </p>
        )}
      </div>
    </div>
  );
}
