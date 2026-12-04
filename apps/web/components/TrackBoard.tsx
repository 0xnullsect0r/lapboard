import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { LapTrend } from "@/components/LapTrend";
import { SessionList } from "@/components/SessionList";
import { TrackMap } from "@/components/TrackMap";
import { btnGhost } from "@/components/styles";
import { Back, Empty, Icon, PageHead, Panel, Readout } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { getTrack, layoutShape, listSessions, sectorStats, sessionSectors, trackLapTrend, trackLayouts, trackLeaderboard } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { definitionKey, parseStoredDefinition } from "@/lib/trackdef";
import { getTrackFull } from "@/lib/tracks";
import { isTimed } from "@/lib/modes";
import { RoutePanel } from "@/components/route/RoutePanel";
import { ShareButton } from "@/components/share/ShareButton";
import { getRoute, routeLapChoices } from "@/lib/route-store";

/** Everything about one track: the board on "/" (default track) and /tracks/[id]. */
export function TrackBoard({ uid, trackId, isDefault }: { uid: number; trackId: number; isDefault: boolean }) {
  const s = getSettings(uid);
  const track = getTrack(uid, trackId);
  if (!track) return <Empty>Track not found.</Empty>;
  const layouts = trackLayouts(uid, trackId);
  const sessions = listSessions(uid, trackId, 12);
  // Sector table, map and theoretical best follow the newest timing setup;
  // laps from older setups still show, each with its own sectors.
  // With Lapboard timing points, that is the layout their key names (once a session has been timed with them).
  const full = getTrackFull(uid, trackId);
  const defKey = full?.definition ? definitionKey(full.definition) : null;
  const layout =
    layouts.find((l) => l.key === defKey) ?? layouts.find((l) => l.id === sessions.find((x) => x.layout_id && isTimed(x.mode))?.layout_id) ?? layouts[layouts.length - 1];

  const head = (
    <PageHead
      eyebrow={isDefault ? "Default track" : <Back href="/tracks">Tracks</Back>}
      title={track.name}
      meta={
        full?.definition
          ? `Timed by Lapboard · ${full.definition.mode === "segment" ? "point to point · " : ""}${full.definition.splits.length + 1} sector${full.definition.splits.length ? "s" : ""}`
          : "Timed by TrackAddict's points"
      }
      right={
        <div className="flex flex-wrap items-center gap-2">
          <ShareButton kind="track" target={String(trackId)} title={track.name} />
          <a href={`/tracks/${trackId}/edit`} className={btnGhost}>
            <Icon name="pencil" size={15} />
            Edit timing
          </a>
          <a href={`/tracks/${trackId}/settings`} className={btnGhost}>
            Track settings
          </a>
        </div>
      }
    />
  );
  // The planned route: on the track's own page (the board on "/" stays about lap times).
  const routeSection = isDefault ? null : (
    <Panel title="Route" right="The road you plan to drive: the phone navigates along it" className="mt-12" id="route">
      <RoutePanel
        trackId={trackId}
        route={getRoute(uid, trackId)}
        choices={routeLapChoices(uid, trackId).map((c) => ({ sessionId: c.sessionId, label: `${fmtDate(c.startedAt, s.timezone)} · ${c.title}`, laps: c.laps }))}
        system={s.units}
        timezone={s.timezone}
      />
    </Panel>
  );
  if (!layout) {
    return (
      <>
        {head}
        <Empty>
          No analysed sessions on this track yet. <a href="/upload">Upload a recording</a> driven here and its laps show up on this page.
        </Empty>
        {routeSection}
      </>
    );
  }

  const board = trackLeaderboard(uid, trackId, 10);
  const { stats, theoretical, sectors: nSec } = sectorStats(uid, layout.id);
  const trend = trackLapTrend(uid, trackId);
  const shape = layoutShape(uid, layout.id);
  const best = board[0];
  const finish = layout.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = JSON.parse(layout.splits) as [number, number][];
  const ldef = parseStoredDefinition(layout.definition);
  const zones = ldef ? [...(ldef.start ? [ldef.start] : []), ...ldef.splits, ldef.finish] : [];
  const stripCache = new Map<string, ReturnType<typeof sessionSectors>>();
  const strip = (sid: string, layoutId: number | null, lap: number) => {
    if (!stripCache.has(sid)) stripCache.set(sid, sessionSectors(uid, sid, layoutId));
    return stripCache.get(sid)!.filter((x) => x.lap === lap);
  };
  const laps = trend.reduce((a, b) => a + b.laps, 0);

  return (
    <>
      {head}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5 sm:grid-cols-[auto_auto_auto_1fr] sm:gap-x-14">
        <Readout size="lg" label="Best lap" tone="pb" value={fmtLap(best?.time_s)} sub={best ? `${fmtDate(best.started_at, s.timezone)} · lap ${best.num}` : "No complete laps"} />
        <Readout
          size="lg"
          label="Theoretical best"
          value={fmtLap(theoretical)}
          sub={theoretical && best ? `${fmtDelta(theoretical - best.time_s)} · best sectors summed` : `Needs every sector timed (${stats.length}/${nSec})`}
        />
        <Readout size="md" label="Sessions" value={sessions.length} sub={`${laps} timed ${laps === 1 ? "lap" : "laps"}`} />
        <Readout size="md" label="Last driven" value={fmtDate(sessions[0]?.started_at, s.timezone)} sub={`${nSec} sector${nSec === 1 ? "" : "s"}`} />
      </dl>

      <div className="mt-10 grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Fastest laps" right={<SectorLegend />}>
            {board.length ? (
              <ol className="border-t border-line-strong">
                {board.map((l, i) => (
                  <li
                    key={`${l.session_id}:${l.num}`}
                    className="grid grid-cols-[1.25rem_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-line py-3 sm:grid-cols-[1.25rem_7.5rem_4.75rem_minmax(0,1fr)]"
                  >
                    <span className={`timing text-right text-[15px] ${i === 0 ? "text-pb" : "text-muted"}`}>{i + 1}</span>
                    <div className="min-w-0">
                      <a href={`/sessions/${encodeURIComponent(l.session_id)}#lap-${l.num}`} className={`timing block text-[19px] leading-none hover:underline ${i === 0 ? "text-pb" : "text-fg"}`}>
                        {fmtLap(l.time_s)}
                      </a>
                      <span className="mt-1 block truncate text-xs text-muted">
                        {fmtDate(l.started_at, s.timezone, { month: "short", day: "numeric" })} · lap {l.num}
                        {l.car ? ` · ${l.car}` : ""}
                      </span>
                    </div>
                    <span className="timing text-right text-sm text-muted sm:text-left">{best && i > 0 ? `+${fmtLap(l.time_s - best.time_s)}` : ""}</span>
                    <div className="col-span-3 sm:col-span-1">
                      <SectorStrip sectors={strip(l.session_id, l.layout_id, l.num)} total={l.time_s} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty>No complete laps yet. Laps appear once a recording crosses the start/finish line twice.</Empty>
            )}
          </Panel>

          <Panel title="Progress" right="Your best lap in each session · purple = new personal best">
            <LapTrend points={trend} tz={s.timezone} />
          </Panel>

          <Panel
            title="Recent sessions"
            right={
              <a className="inline-flex min-h-6 items-center gap-1 text-[13px] font-medium text-accent hover:underline" href={`/sessions?track=${trackId}`}>
                All sessions <Icon name="arrow-right" size={14} />
              </a>
            }
          >
            <SessionList uid={uid} sessions={sessions} />
          </Panel>
        </div>

        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Track" right={shape ? "Fastest lap, brighter = faster" : undefined}>
            {shape ? (
              <div className="panel p-3">
                <TrackMap trace={shape.trace} range={[shape.start, shape.end]} finish={finish} splits={splits} zones={zones} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>The map appears after the first complete lap.</Empty>
            )}
          </Panel>
          <Panel title="Sectors" right={`Green: within ${(s.sectorMargin * 100).toFixed(0)}% of usual`}>
            {stats.length ? (
              <table className="dtable text-[13px]">
                <thead>
                  <tr>
                    <th scope="col">Sector</th>
                    <th scope="col" className="num">Best</th>
                    <th scope="col" className="num">Usual</th>
                    <th scope="col" className="num">Spread</th>
                    <th scope="col" className="num">
                      <abbr title="Times driven" className="no-underline">Runs</abbr>
                    </th>
                  </tr>
                </thead>
                <tbody className="timing text-[14px]">
                  {stats.map((x) => (
                    <tr key={x.sector}>
                      <td className="font-semibold">S{x.sector}</td>
                      <td className="num">
                        <a className="text-pb hover:underline" href={`/sessions/${encodeURIComponent(x.best_session)}`}>
                          {fmtLap(x.best)}
                        </a>
                      </td>
                      <td className="num">{fmtLap(x.median)}</td>
                      <td className="num text-muted">+{fmtLap(x.median - x.best)}</td>
                      <td className="num text-muted">{x.count}</td>
                    </tr>
                  ))}
                </tbody>
                {theoretical != null && (
                  <tfoot className="timing text-[14px]">
                    <tr>
                      <td className="!border-0 font-sans text-[13px] text-muted">Sum</td>
                      <td className="num !border-0 font-semibold">{fmtLap(theoretical)}</td>
                      <td className="num !border-0">{fmtLap(stats.reduce((a, b) => a + b.median, 0))}</td>
                      <td colSpan={2} className="!border-0" />
                    </tr>
                  </tfoot>
                )}
              </table>
            ) : (
              <Empty>Sector times appear after the first lap.</Empty>
            )}
          </Panel>
        </div>
      </div>
      {routeSection}
    </>
  );
}
