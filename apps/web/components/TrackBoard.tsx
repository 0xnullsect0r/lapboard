import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { LapTrend } from "@/components/LapTrend";
import { SessionList } from "@/components/SessionList";
import { TrackMap } from "@/components/TrackMap";
import { Empty, PageHead, Panel, Readout } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { getTrack, lapTrend, layoutShape, leaderboard, listSessions, sectorStats, sessionSectors, trackLayouts } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { fmtDelta, fmtLap } from "@/lib/sectors";

/** Everything about one track: the board on "/" (default track) and /tracks/[id]. */
export function TrackBoard({ trackId, layoutParam, isDefault }: { trackId: number; layoutParam?: string; isDefault: boolean }) {
  const s = getSettings();
  const track = getTrack(trackId);
  if (!track) return <Empty>Track not found.</Empty>;
  const layouts = trackLayouts(trackId);
  const sessions = listSessions(trackId, 12);
  // Default to the layout with the most recent session.
  const layout = layouts.find((l) => String(l.id) === layoutParam) ?? layouts.find((l) => l.id === sessions.find((x) => x.layout_id)?.layout_id) ?? layouts[0];

  const head = (
    <PageHead
      eyebrow={isDefault ? "DEFAULT TRACK" : "TRACK"}
      title={track.name}
      right={
        <div className="flex flex-wrap items-center gap-2 text-[11px] tracking-widest">
          {layouts.length > 1 &&
            layouts.map((l) => (
              <a
                key={l.id}
                href={`/tracks/${trackId}?layout=${l.id}`}
                className={`border px-2 py-1 ${l.id === layout?.id ? "border-accent text-accent" : "border-line-strong text-muted hover:text-fg"}`}
                title={`${(JSON.parse(l.splits) as unknown[]).length + 1} sectors`}
              >
                {l.label.toUpperCase()}
              </a>
            ))}
          {!isDefault && (
            <a href={`/tracks/${trackId}/edit`} className="border border-line-strong px-2 py-1 text-muted hover:text-fg">
              EDIT
            </a>
          )}
        </div>
      }
    />
  );
  if (!layout) {
    return (
      <>
        {head}
        <Empty>No analysed sessions on this track yet.</Empty>
      </>
    );
  }

  const board = leaderboard(layout.id, 10);
  const { stats, theoretical, sectors: nSec } = sectorStats(layout.id);
  const trend = lapTrend(layout.id);
  const shape = layoutShape(layout.id);
  const best = board[0];
  const finish = layout.finish ? (JSON.parse(layout.finish) as [number, number]) : null;
  const splits = JSON.parse(layout.splits) as [number, number][];
  const stripCache = new Map<string, ReturnType<typeof sessionSectors>>();
  const strip = (sid: string, lap: number) => {
    if (!stripCache.has(sid)) stripCache.set(sid, sessionSectors(sid, layout.id));
    return stripCache.get(sid)!.filter((x) => x.lap === lap);
  };

  return (
    <>
      {head}
      <div className="grid grid-cols-2 gap-6 border border-line bg-panel p-4 sm:grid-cols-4">
        <Readout label="Best lap" tone="pb" value={fmtLap(best?.time_s)} sub={best ? `${fmtDate(best.started_at, s.timezone)} · lap ${best.num}` : "no complete laps"} />
        <Readout
          label="Theoretical best"
          tone="accent"
          value={fmtLap(theoretical)}
          sub={theoretical && best ? `${fmtDelta(theoretical - best.time_s)} vs best · sum of best sectors` : `needs every sector timed (${stats.length}/${nSec})`}
        />
        <Readout label="Sessions" value={sessions.length} sub={`${trend.reduce((a, b) => a + b.laps, 0)} timed laps on this layout`} />
        <Readout label="Last driven" value={<span className="text-xl sm:text-2xl">{fmtDate(sessions[0]?.started_at, s.timezone)}</span>} sub={`${nSec} sectors · ${layout.label}`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Panel title="Track" right={shape ? "fastest lap, shaded by speed" : undefined}>
          {shape ? (
            <TrackMap trace={shape.trace} range={[shape.start, shape.end]} finish={finish} splits={splits} className="aspect-[13/9] w-full" />
          ) : (
            <Empty>The map appears after the first complete lap.</Empty>
          )}
        </Panel>
        <Panel title="Sectors" right={`within ${(s.sectorMargin * 100).toFixed(0)}% of usual = green`}>
          {stats.length ? (
            <table className="w-full text-xs">
              <thead className="label text-left">
                <tr>
                  <th className="pb-2 font-normal">SECTOR</th>
                  <th className="pb-2 text-right font-normal">BEST</th>
                  <th className="pb-2 text-right font-normal">USUAL</th>
                  <th className="pb-2 text-right font-normal">SPREAD</th>
                  <th className="pb-2 text-right font-normal">TIMES</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((x) => (
                  <tr key={x.sector} className="border-t border-line">
                    <td className="py-2 font-bold">S{x.sector}</td>
                    <td className="py-2 text-right text-pb">
                      <a href={`/sessions/${encodeURIComponent(x.best_session)}`}>{fmtLap(x.best)}</a>
                    </td>
                    <td className="py-2 text-right">{fmtLap(x.median)}</td>
                    <td className="py-2 text-right text-muted">{fmtDelta(x.median - x.best)}</td>
                    <td className="py-2 text-right text-muted">{x.count}</td>
                  </tr>
                ))}
                {theoretical != null && (
                  <tr className="border-t border-line-strong">
                    <td className="py-2 text-muted">SUM</td>
                    <td className="py-2 text-right font-bold text-accent">{fmtLap(theoretical)}</td>
                    <td className="py-2 text-right">{fmtLap(stats.reduce((a, b) => a + b.median, 0))}</td>
                    <td colSpan={2} />
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <Empty>Sector times appear after the first lap.</Empty>
          )}
        </Panel>
      </div>

      <Panel title="Progress" right="best lap per session · purple = new best" className="mt-6">
        <LapTrend points={trend} tz={s.timezone} />
      </Panel>

      <Panel title="Fastest laps" right={<SectorLegend />} className="mt-6">
        {board.length ? (
          <ol className="grid gap-3">
            {board.map((l, i) => (
              <li key={`${l.session_id}:${l.num}`} className="grid grid-cols-[2rem_6.5rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[2rem_7rem_minmax(0,1fr)_12rem]">
                <span className={`text-sm font-bold ${i === 0 ? "text-pb" : "text-muted"}`}>{i + 1}</span>
                <a href={`/sessions/${encodeURIComponent(l.session_id)}#lap-${l.num}`} className={`text-sm font-bold ${i === 0 ? "text-pb" : ""}`}>
                  {fmtLap(l.time_s)}
                </a>
                <SectorStrip sectors={strip(l.session_id, l.num)} total={l.time_s} />
                <span className="hidden truncate text-right text-[11px] text-muted sm:block">
                  {fmtDate(l.started_at, s.timezone)} · lap {l.num}
                  {l.car ? ` · ${l.car}` : ""}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>No complete laps yet.</Empty>
        )}
      </Panel>

      <Panel title="Recent sessions" right={<a href={`/sessions?track=${trackId}`}>ALL →</a>} className="mt-6">
        <SessionList sessions={sessions} />
      </Panel>
    </>
  );
}
