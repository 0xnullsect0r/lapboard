import { DragChart } from "@/components/DragChart";
import { DragRuns, fmtDrag } from "@/components/DragRuns";
import { ElevationChart } from "@/components/ElevationChart";
import { LapCompare } from "@/components/LapCompare";
import { LapTrend } from "@/components/LapTrend";
import { ModeTag } from "@/components/ModeTag";
import { SECTOR_TEXT, SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { SpeedMap } from "@/components/speedmap/SpeedMap";
import { TrackMap } from "@/components/TrackMap";
import { btnGhost } from "@/components/styles";
import { Back, Empty, Icon, PageHead, Panel, Readout } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { getTrack, layoutShape, listSessions, listTracks, sectorStats, trackLapTrend, trackLayouts, trackLeaderboard, type SessionRow, type Trace } from "@/lib/data";
import { fmtDate, fmtDateTime, fmtDistance, fmtDuration, fmtSpeed } from "@/lib/format";
import { dragSeries, lapSeries, sliceIdx } from "@/lib/geo";
import { isTimed, MODE_LABEL } from "@/lib/modes";
import { getRoute } from "@/lib/route-store";
import { sessionPageData } from "@/lib/session-view";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { splitLap, traceFilter, type Share } from "@/lib/shares";
import { trimLatLon } from "@/lib/share-trim";
import { definitionKey } from "@/lib/trackdef";
import { getTrackFull } from "@/lib/tracks";
import { fileSize, renderPath } from "@/lib/storage";

/*
 * Read-only views behind share links (docs/spec/accounts.md, "Sharing"). Every one reads under
 * the owner's uid, only for a target the caller has already checked is in the link's scope, and
 * pushes every trace through the link's filter (hideEnds) before anything is derived from it.
 * Links inside a view stay inside the link (`base` = /s/<token>).
 */

const fileUrl = (token: string, sid: string, kind: string, download = false) =>
  `/api/s/${token}/file/${encodeURIComponent(sid)}/${kind}${download ? "?download" : ""}`;

const others = (sh: Share) => sh.kind === "track" || sh.kind === "profile";
const renderReady = (sid: string, status: string) => status === "ready" && fileSize(renderPath(sid)) > 0;

function HiddenNote({ sh }: { sh: Share }) {
  if (!sh.options.hideEnds) return null;
  return <p className="mt-2 text-xs text-muted">The first and last 500 m of each drive are left out of the maps.</p>;
}

function Downloads({ sh, token, sid, hasRaw }: { sh: Share; token: string; sid: string; hasRaw: boolean }) {
  if (!sh.options.download) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <a className={btnGhost} href={fileUrl(token, sid, "render", true)}>
        <Icon name="download" size={15} />
        Overlay video
      </a>
      {hasRaw && (
        <a className={btnGhost} href={fileUrl(token, sid, "video", true)}>
          <Icon name="download" size={15} />
          Original video
        </a>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- lap card */

/** One lap: the time, sectors, speed trace and map, and the overlay video cued to it. */
export function ShareLapCard({ sh, token }: { sh: Share; token: string }) {
  const p = splitLap(sh.target);
  const d = p ? sessionPageData(sh.user_id, p.sid, { transform: traceFilter(sh), others: false, route: !sh.options.hideEnds }) : null;
  const lap = d?.laps.find((l) => l.num === p!.lap && l.time_s != null);
  if (!p || !d || !lap) return <Empty>This lap is no longer on the server.</Empty>;
  const { x, s } = d;
  const sectors = d.sectors.filter((q) => q.lap === lap.num);
  // against the session's best lap (or, for the best lap, the next fastest): both are in this session
  // (only a lap hideEnds left whole: a cut one would compare wrongly)
  const whole = (l: { start_t: number; end_t: number | null }) => !!d.trace && l.end_t != null && l.start_t >= d.trace.t[0] && l.end_t <= d.trace.t[d.trace.t.length - 1];
  const other = d.timed.filter((l) => l.num !== lap.num && whole(l)).sort((q, r) => q.time_s! - r.time_s!)[0];
  const series = d.trace ? lapSeries(d.trace, other ? [other, lap] : [lap]) : [];
  const best = x.best_lap_s != null && lap.time_s === x.best_lap_s;
  const inRange = d.trace && lap.end_t != null ? sliceIdx(d.trace, lap.start_t, lap.end_t) : null;
  const hasMap = !!inRange && inRange[1] - inRange[0] >= 2;
  const video = sh.options.video && renderReady(p.sid, x.video_status);
  const when = x.started_at ?? x.created_at;

  return (
    <article className="mx-auto max-w-5xl">
      <header className="grid gap-x-10 gap-y-4 border-b border-line pb-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <div className="min-w-0">
          <p className="text-[13px] text-muted">
            {x.track ?? "Unassigned"} · {fmtDate(when, s.timezone)}
            {sh.options.showCar && x.car ? ` · ${x.car}` : ""}
          </p>
          <h1 className="mt-1 text-[22px] font-semibold leading-tight sm:text-[26px]">
            {d.lapWord} {lap.num}
            {best && <span className="ml-3 align-middle text-xs font-medium text-pb">Best of the session</span>}
          </h1>
        </div>
        <div className={`timing text-[64px] leading-[0.9] sm:text-[88px] ${best ? "text-pb" : "text-fg"}`}>{fmtLap(lap.time_s)}</div>
      </header>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-line py-5 sm:grid-cols-4">
        <Readout size="sm" label="Top speed" value={fmtSpeed(lap.vmax, x.unit, s.units)} />
        <Readout size="sm" label="Session best" value={fmtLap(x.best_lap_s)} sub={x.best_lap_s != null && !best ? `${fmtDelta(lap.time_s! - x.best_lap_s)} to it` : undefined} />
        <Readout size="sm" label={`${d.lapWord}s in session`} value={d.timed.length} />
        <Readout size="sm" label="Theoretical best" value={fmtLap(d.theoretical)} sub="Session's best sectors" />
      </dl>

      {sectors.length > 0 && (
        <Panel title="Sectors" right={<SectorLegend />} className="mt-8">
          <SectorStrip sectors={sectors} total={lap.time_s ?? 1} />
          <ol className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            {sectors.map((q) => (
              <li key={q.sector} className="flex items-baseline gap-2">
                <span className="text-xs text-muted">S{q.sector}</span>
                <span className={`timing text-[19px] ${SECTOR_TEXT[q.color]}`}>{fmtLap(q.time_s)}</span>
              </li>
            ))}
          </ol>
        </Panel>
      )}

      <div className={`mt-10 grid gap-x-10 gap-y-10 ${video ? "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" : "lg:grid-cols-2"}`}>
        {video && (
          <Panel title="Overlay video" right="Starts at this lap">
            <video
              src={`${fileUrl(token, p.sid, "render")}#t=${Math.max(0, lap.start_t).toFixed(2)}${lap.end_t != null ? `,${lap.end_t.toFixed(2)}` : ""}`}
              controls
              preload="metadata"
              playsInline
              className="aspect-video w-full rounded-lg bg-black"
            />
            <div className="mt-3">
              <Downloads sh={sh} token={token} sid={p.sid} hasRaw={d.hasRaw} />
            </div>
          </Panel>
        )}
        <Panel title="Line" right="Brighter = faster">
          {hasMap ? (
            <div className="panel p-3">
              <TrackMap trace={d.trace!} range={[lap.start_t, lap.end_t!]} finish={d.finish} splits={d.splits} zones={d.zones} className="aspect-[13/10] w-full" />
            </div>
          ) : (
            <Empty>No map for this lap.</Empty>
          )}
          <HiddenNote sh={sh} />
        </Panel>
      </div>

      {series.length > 0 && (
        <Panel
          title="Speed"
          right={other ? `Against ${d.lapWord.toLowerCase()} ${other.num}, ${other.time_s! < lap.time_s! ? "the session best" : "the next fastest"}` : "By distance from the line"}
          className="mt-10"
        >
          <LapCompare laps={series} unit={x.unit} word={d.lapWord} />
        </Panel>
      )}
      {!video && (
        <div className="mt-8">
          <Downloads sh={sh} token={token} sid={p.sid} hasRaw={d.hasRaw} />
        </div>
      )}
    </article>
  );
}

/* ---------------------------------------------------------------- session */

/** The session page, read-only: no edit, no files list, no jobs, no notes. */
export function ShareSessionView({ sh, token, sid, back }: { sh: Share; token: string; sid: string; back?: { href: string; label: string } }) {
  const d = sessionPageData(sh.user_id, sid, { transform: traceFilter(sh), others: others(sh), route: !sh.options.hideEnds });
  if (!d) return <Empty>This session is no longer on the server.</Empty>;
  const { x, s, laps, sectors, trace, mode, timedMode, segment, lapWord, trail, dragRuns, bestDrag, elevation, finish, splits, timed, pb, speedMap, theoretical, zones } = d;
  const video = sh.options.video && renderReady(sid, x.video_status);
  const isPb = pb && x.best_lap_s != null && pb.session_id === sid;

  return (
    <>
      <PageHead
        eyebrow={
          <span className="flex flex-wrap items-center gap-x-2">
            {back ? <Back href={back.href}>{back.label}</Back> : <span>{x.track ?? "Unassigned"}</span>}
            <span aria-hidden>·</span>
            <span>{fmtDateTime(x.started_at ?? x.created_at, s.timezone)}</span>
          </span>
        }
        title={x.title}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {mode !== "circuit" && <ModeTag mode={mode} />}
            {sh.options.showCar && x.car && <span>{x.car}</span>}
            <span>{fmtDuration(x.duration_s)}</span>
          </span>
        }
      />

      <div className={`grid gap-x-10 gap-y-8 ${video ? "xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]" : "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"}`}>
        {video ? (
          <div className="grid content-start gap-3">
            <video src={fileUrl(token, sid, "render")} controls preload="metadata" playsInline className="aspect-video w-full rounded-lg bg-black" />
            <Downloads sh={sh} token={token} sid={sid} hasRaw={d.hasRaw} />
          </div>
        ) : (
          <Panel title="Driven line">
            {trace ? (
              <div className="panel p-3">
                <TrackMap trace={trace} finish={finish} splits={splits} zones={zones} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>No GPS trace to show.</Empty>
            )}
            <HiddenNote sh={sh} />
          </Panel>
        )}
        <div className="grid content-start gap-8">
          {timedMode ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout size="lg" label={segment ? "Best run" : "Best lap"} tone={isPb ? "pb" : "fg"} value={fmtLap(x.best_lap_s)} sub={isPb ? "Personal best" : undefined} />
              <Readout size="lg" label={segment ? "Runs" : "Timed laps"} value={timed.length} sub={`${fmtDuration(x.duration_s)} on track`} />
              <Readout size="sm" label="Theoretical best" value={fmtLap(theoretical)} sub={theoretical != null && x.best_lap_s != null ? `${fmtDelta(theoretical - x.best_lap_s)} · best sectors` : "Needs every sector"} />
              <Readout size="sm" label="Distance" value={fmtDistance(x.distance_m, s.units)} sub={`Top speed ${fmtSpeed(x.vmax, x.unit, s.units)}`} />
            </dl>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5">
              <Readout size="md" label="Distance" value={fmtDistance(x.distance_m, s.units)} />
              <Readout size="md" label="Duration" value={fmtDuration(x.duration_s)} />
              <Readout size="sm" label="Top speed" value={fmtSpeed(x.vmax, x.unit, s.units)} />
              <Readout size="sm" label="Mode" value={<span className="font-sans font-medium">{MODE_LABEL[mode]}</span>} />
            </dl>
          )}
          {video && (
            <Panel title="Driven line">
              {trace ? (
                <div className="panel p-3">
                  <TrackMap trace={trace} finish={finish} splits={splits} zones={zones} className="aspect-[13/10] w-full" />
                </div>
              ) : (
                <Empty>No GPS trace to show.</Empty>
              )}
              <HiddenNote sh={sh} />
            </Panel>
          )}
        </div>
      </div>

      {mode === "drag" && (
        <Panel title="Runs" className="mt-12">
          {dragRuns.length ? <DragRuns runs={dragRuns} units={s.units} /> : <Empty>No runs.</Empty>}
          {trace && dragRuns.length > 0 && (
            <div className="mt-8">
              <DragChart runs={dragSeries(trace, dragRuns)} best={bestDrag?.run} unit={x.unit} units={s.units} />
            </div>
          )}
          {bestDrag && <p className="mt-2 text-xs text-muted">Best: run {bestDrag.run}, {fmtDrag((bestDrag.splits.quarter ?? bestDrag.splits.eighth ?? bestDrag.splits["60ft"])?.timeS)}</p>}
        </Panel>
      )}

      {mode === "trail" && elevation && (
        <Panel title="Elevation" right={trail ? "" : undefined} className="mt-12">
          <ElevationChart d={elevation.d} altFt={elevation.alt} units={s.units} />
        </Panel>
      )}

      {timedMode && laps.length > 0 && (
        <Panel title={segment ? "Runs" : "Laps"} right={<SectorLegend />} className="mt-12">
          <ol className="border-t border-line-strong">
            {laps.map((l) => {
              const sx = sectors.filter((q) => q.lap === l.num);
              const isBest = l.time_s != null && l.time_s === x.best_lap_s;
              return (
                <li
                  id={`lap-${l.num}`}
                  key={l.num}
                  className="grid scroll-mt-20 grid-cols-[3.5rem_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-line py-3 target:bg-accent-soft sm:grid-cols-[3.5rem_6.25rem_5rem_minmax(0,1fr)_4.5rem] sm:py-2.5"
                >
                  {speedMap && l.num >= 1 && l.time_s != null ? (
                    <a href={`#replay-${l.num}`} className="text-[13px] text-muted underline-offset-4 hover:text-accent hover:underline">{`${lapWord} ${l.num}`}</a>
                  ) : (
                    <span className="text-[13px] text-muted">{l.num === 0 ? "Out" : `${lapWord} ${l.num}`}</span>
                  )}
                  <span className={`timing text-[19px] leading-none ${isBest ? "text-pb" : l.time_s == null ? "text-muted" : "text-fg"}`}>{l.time_s != null ? fmtLap(l.time_s) : l.num === 0 ? "—" : "In"}</span>
                  <span className="timing text-right text-sm text-muted sm:text-left">
                    {l.time_s != null && x.best_lap_s != null && !isBest ? `+${fmtLap(l.time_s - x.best_lap_s)}` : isBest ? <span className="font-sans text-xs">Best</span> : ""}
                  </span>
                  <div className="col-span-3 sm:col-span-1">
                    {l.num >= 1 ? <SectorStrip sectors={sx} total={l.time_s ?? sx.reduce((a, b) => a + b.time_s, 0) ?? 1} /> : <span className="text-xs text-muted">Pit lane to the start line</span>}
                  </div>
                  <span className="hidden text-right text-[13px] text-muted tnum sm:block">{fmtSpeed(l.vmax, x.unit, s.units)}</span>
                </li>
              );
            })}
          </ol>
        </Panel>
      )}

      {speedMap && (
        <Panel title="Speed map and replay" right="The line coloured by what you pick" className="mt-12" id="speed-map">
          <SpeedMap analysis={speedMap.analysis} system={s.units} initialLap={speedMap.initial} starts={Object.fromEntries(laps.map((l) => [String(l.num), l.start_t]))} />
        </Panel>
      )}

      {timedMode && (d.series.length > 0 || d.reference) && (
        <Panel title="Compare laps" right="Speed and time gained, by distance" className="mt-12">
          <LapCompare laps={d.series} unit={x.unit} reference={d.reference} word={lapWord} />
        </Panel>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- sessions table */

function Sessions({ rows, base, tz, showTrack, showCar }: { rows: SessionRow[]; base: string; tz: string; showTrack: boolean; showCar: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted">No sessions yet.</p>;
  return (
    <table className="dtable text-[13px]">
      <thead>
        <tr>
          <th scope="col">Date</th>
          {showTrack && <th scope="col" className="hidden md:table-cell">Track</th>}
          <th scope="col" className="hidden num sm:table-cell">Laps</th>
          <th scope="col" className="hidden num md:table-cell">Duration</th>
          {showCar && <th scope="col" className="hidden lg:table-cell">Car</th>}
          <th scope="col" className="num">Best lap</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => {
          const when = x.started_at ?? x.created_at;
          const timed = isTimed(x.mode);
          return (
            <tr key={x.id} className="relative">
              <td className="py-2.5">
                <a href={`${base}/sessions/${encodeURIComponent(x.id)}`} className="font-medium text-fg after:absolute after:inset-0 hover:underline">
                  {fmtDate(when, tz)}
                  <span className="font-normal text-muted"> · {fmtDate(when, tz, { hour: "numeric", minute: "2-digit" })}</span>
                </a>
                {x.mode !== "circuit" && <ModeTag mode={x.mode} className="ml-2" />}
              </td>
              {showTrack && <td className="hidden max-w-48 truncate text-muted md:table-cell">{x.track ?? "Unassigned"}</td>}
              <td className={`hidden num timing text-[14px] sm:table-cell ${timed ? "" : "text-muted"}`}>{timed ? x.laps_done : "—"}</td>
              <td className="hidden num timing text-[14px] text-muted md:table-cell">{fmtDuration(x.duration_s)}</td>
              {showCar && <td className="hidden max-w-48 truncate text-muted lg:table-cell">{x.car ?? "—"}</td>}
              <td className="num timing text-[17px]">{fmtLap(x.best_lap_s)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ---------------------------------------------------------------- track */

/** A route as a trace TrackMap can draw. */
const routeTrace = (pts: [number, number][]): Trace => ({ hz: 1, t: pts.map((_, i) => i), lat: pts.map((p) => p[0]), lon: pts.map((p) => p[1]), spd: pts.map(() => 0) });

/** One track: best laps, progress, every session on it, the map and the planned route. */
export function ShareTrackView({ sh, trackId, base, back }: { sh: Share; trackId: number; base: string; back?: { href: string; label: string } }) {
  const uid = sh.user_id;
  const s = getSettings(uid);
  const track = getTrack(uid, trackId);
  if (!track) return <Empty>This track is no longer on the server.</Empty>;
  const tf = traceFilter(sh);
  const sessions = listSessions(uid, trackId, 200);
  const layouts = trackLayouts(uid, trackId);
  const full = getTrackFull(uid, trackId);
  const defKey = full?.definition ? definitionKey(full.definition) : null;
  const layout = layouts.find((l) => l.key === defKey) ?? layouts.find((l) => l.id === sessions.find((x) => x.layout_id && isTimed(x.mode))?.layout_id) ?? layouts[layouts.length - 1];
  const board = trackLeaderboard(uid, trackId, 10);
  const best = board[0];
  const trend = trackLapTrend(uid, trackId);
  const theoretical = layout ? sectorStats(uid, layout.id).theoretical : null;
  const rawShape = layout ? layoutShape(uid, layout.id) : null;
  const shapeTrace = rawShape ? (tf ? tf(rawShape.trace) : rawShape.trace) : null;
  const shapeOk = rawShape && shapeTrace ? (() => {
    const [a, b] = sliceIdx(shapeTrace, rawShape.start, rawShape.end);
    return b - a >= 2;
  })() : false;
  const finish = layout?.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = layout ? (JSON.parse(layout.splits) as [number, number][]) : [];
  const route = getRoute(uid, trackId);
  const routePts = route ? (sh.options.hideEnds ? trimLatLon(route.points as [number, number][]) : (route.points as [number, number][])) : [];
  const laps = trend.reduce((a, b) => a + b.laps, 0);

  return (
    <>
      <PageHead eyebrow={back ? <Back href={back.href}>{back.label}</Back> : "Track"} title={track.name} meta={`${sessions.length} ${sessions.length === 1 ? "session" : "sessions"} · ${laps} timed laps`} />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5 sm:grid-cols-[auto_auto_auto_1fr] sm:gap-x-14">
        <Readout size="lg" label="Best lap" tone="pb" value={fmtLap(best?.time_s)} sub={best ? `${fmtDate(best.started_at, s.timezone)} · lap ${best.num}` : "No complete laps"} />
        <Readout size="lg" label="Theoretical best" value={fmtLap(theoretical)} sub={theoretical && best ? `${fmtDelta(theoretical - best.time_s)} · best sectors summed` : "Needs every sector timed"} />
        <Readout size="md" label="Sessions" value={sessions.length} />
        <Readout size="md" label="Last driven" value={fmtDate(sessions[0]?.started_at, s.timezone)} />
      </dl>

      <div className="mt-10 grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Fastest laps">
            {board.length ? (
              <ol className="border-t border-line-strong">
                {board.map((l, i) => (
                  <li key={`${l.session_id}:${l.num}`} className="grid grid-cols-[1.25rem_auto_minmax(0,1fr)] items-center gap-x-4 border-b border-line py-3">
                    <span className={`timing text-right text-[15px] ${i === 0 ? "text-pb" : "text-muted"}`}>{i + 1}</span>
                    <a href={`${base}/sessions/${encodeURIComponent(l.session_id)}#lap-${l.num}`} className={`timing text-[19px] leading-none hover:underline ${i === 0 ? "text-pb" : "text-fg"}`}>
                      {fmtLap(l.time_s)}
                    </a>
                    <span className="truncate text-xs text-muted">
                      {fmtDate(l.started_at, s.timezone, { month: "short", day: "numeric" })} · lap {l.num}
                      {sh.options.showCar && l.car ? ` · ${l.car}` : ""}
                      {best && i > 0 ? ` · +${fmtLap(l.time_s - best.time_s)}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty>No complete laps yet.</Empty>
            )}
          </Panel>
          <Panel title="Progress" right="Best lap in each session · purple = new personal best">
            <LapTrend points={trend} tz={s.timezone} base={`${base}/sessions`} />
          </Panel>
          <Panel title="Sessions">
            <Sessions rows={sessions} base={base} tz={s.timezone} showTrack={false} showCar={sh.options.showCar} />
          </Panel>
        </div>
        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Track" right={shapeOk ? "Fastest lap, brighter = faster" : undefined}>
            {shapeOk && rawShape && shapeTrace ? (
              <div className="panel p-3">
                <TrackMap trace={shapeTrace} range={[rawShape.start, rawShape.end]} finish={finish} splits={splits} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>The map appears after the first complete lap.</Empty>
            )}
          </Panel>
          {routePts.length >= 2 && (
            <Panel title="Route" right="The planned road">
              <div className="panel p-3">
                <TrackMap trace={routeTrace(routePts)} className="aspect-[13/10] w-full" animate={false} />
              </div>
              <HiddenNote sh={sh} />
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- profile */

/** Everything: every track and every session of the owner. */
export function ShareProfileView({ sh, base }: { sh: Share; base: string }) {
  const uid = sh.user_id;
  const s = getSettings(uid);
  const tracks = listTracks(uid);
  const sessions = listSessions(uid, undefined, 500);
  return (
    <>
      <PageHead eyebrow="Shared logbook" title="Tracks and sessions" meta={`${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} · ${sessions.length} sessions`} />
      <div className="grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Panel title="Tracks">
          {tracks.length ? (
            <ul className="border-t border-line-strong">
              {tracks.map((t) => (
                <li key={t.id} className="relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-line py-3">
                  <a href={`${base}/tracks/${t.id}`} className="truncate font-medium after:absolute after:inset-0 hover:underline">
                    {t.name}
                  </a>
                  <span className="timing text-[19px] text-pb">{fmtLap(t.best_lap_s)}</span>
                  <span className="text-xs text-muted">
                    {t.sessions} {t.sessions === 1 ? "session" : "sessions"}
                    {t.last_at ? ` · last ${fmtDate(t.last_at, s.timezone)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No tracks yet.</Empty>
          )}
        </Panel>
        <Panel title="Sessions">
          <Sessions rows={sessions} base={base} tz={s.timezone} showTrack showCar={sh.options.showCar} />
        </Panel>
      </div>
    </>
  );
}
