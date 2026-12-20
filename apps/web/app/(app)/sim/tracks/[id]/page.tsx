import { notFound } from "next/navigation";
import { LapTrend } from "@/components/LapTrend";
import { SectorLegend, SectorStrip } from "@/components/SectorStrip";
import { SessionList } from "@/components/SessionList";
import { SimLinkPanel } from "@/components/sim/SimLinkPanel";
import { SimTag } from "@/components/sim/SimTag";
import { TrackMap } from "@/components/TrackMap";
import { Back, Empty, PageHead, Panel, Readout } from "@/components/ui";
import { searchSessions } from "@/lib/data";
import { getSettings } from "@/lib/db";
import { fmtDate, fmtDistance } from "@/lib/format";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import { pageUser } from "@/lib/session";
import { simLapTrend, simLeaderboard, simSectorStats, simSessionSectors, simTrackCars, simTrackOutline, userSimTrack } from "@/lib/sim";
import { simName } from "@/lib/sim-channels";
import { linkPanelData } from "@/lib/sim-link";

/** One sim track, like the Board for a real track: best lap, theoretical best, sectors, progress, cars, link (docs/spec/sim.md). */
export default async function SimTrackPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ car?: string }> }) {
  const uid = (await pageUser()).id;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const t = userSimTrack(uid, id);
  if (!t) notFound();
  const s = getSettings(uid);
  const cars = simTrackCars(uid, id);
  const carParam = Number((await searchParams).car) || undefined;
  const carId = cars.some((c) => c.id === carParam) ? carParam : undefined;
  const board = simLeaderboard(uid, id, { carId, limit: 10 });
  const { stats, theoretical, sectors: nSec } = simSectorStats(uid, id, carId);
  const trend = simLapTrend(uid, id);
  const shape = simTrackOutline(uid, id);
  const sessions = searchSessions(uid, { kind: "sim", limit: 200 }).rows.filter((x) => x.sim_track_id === id).slice(0, 12);
  const best = board[0];
  const strips = new Map<string, ReturnType<typeof simSessionSectors>>();
  const strip = (sid: string, carOf: number | null, lap: number) => {
    if (!strips.has(sid)) strips.set(sid, simSessionSectors(uid, sid, id, carId ?? carOf));
    return strips.get(sid)!.filter((x) => x.lap === lap);
  };
  const link = linkPanelData(uid, id);

  return (
    <>
      <PageHead
        eyebrow={<Back href="/sim/tracks">Sim tracks</Back>}
        title={t.name || t.key}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SimTag label={simName(t.sim)} />
            {t.length_m ? <span>{fmtDistance(t.length_m, s.units)}</span> : null}
            {nSec ? <span>{nSec} sectors</span> : null}
            {t.georef ? <span>Built from a real road</span> : null}
          </span>
        }
      />
      {cars.length > 1 && (
        <nav aria-label="Car" className="mb-6 flex flex-wrap gap-2 text-[13px]">
          <a href={`/sim/tracks/${id}`} aria-current={!carId ? "page" : undefined} className={`border px-2 py-1 ${!carId ? "border-accent-bright text-bone" : "border-line text-paper hover:text-bone"}`}>
            All cars
          </a>
          {cars.map((c) => (
            <a
              key={c.id}
              href={`/sim/tracks/${id}?car=${c.id}`}
              aria-current={carId === c.id ? "page" : undefined}
              className={`border px-2 py-1 ${carId === c.id ? "border-accent-bright text-bone" : "border-line text-paper hover:text-bone"}`}
            >
              {c.name}
            </a>
          ))}
        </nav>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5 sm:grid-cols-[auto_auto_auto_1fr] sm:gap-x-14">
        <Readout size="lg" label="Best lap" tone="pb" value={fmtLap(best?.time_s)} sub={best ? `${fmtDate(best.started_at, s.timezone)} · ${best.car ?? ""}` : "No valid laps yet"} />
        <Readout
          size="lg"
          label="Theoretical best"
          value={fmtLap(theoretical)}
          sub={theoretical && best ? `${fmtDelta(theoretical - best.time_s)} · best sectors summed` : `Needs every sector (${stats.length}/${nSec})`}
        />
        <Readout size="md" label="Sessions" value={sessions.length} sub={`${trend.reduce((a, b) => a + b.laps, 0)} valid laps`} />
        <Readout size="md" label="Cars" value={cars.length} sub={cars[0]?.name ?? ""} />
      </dl>

      <div className="mt-10 grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Fastest laps" right={<SectorLegend />}>
            {board.length ? (
              <ol>
                {board.map((l, i) => (
                  <li
                    key={`${l.session_id}:${l.num}`}
                    className="grid grid-cols-[1.25rem_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-line py-3 sm:grid-cols-[1.25rem_7.5rem_4.75rem_minmax(0,1fr)]"
                  >
                    <span className={`timing text-right text-[15px] ${i === 0 ? "text-bone" : "text-paper"}`}>{i + 1}</span>
                    <div className="min-w-0">
                      <a href={`/sim/sessions/${encodeURIComponent(l.session_id)}#lap-${l.num}`} className={`timing block text-[19px] leading-none hover:underline ${i === 0 ? "font-bold text-bone" : "text-bone"}`}>
                        {fmtLap(l.time_s)}
                      </a>
                      <span className="mt-1 block truncate text-xs text-paper">
                        {fmtDate(l.started_at, s.timezone, { month: "short", day: "numeric" })} · lap {l.num}
                        {l.car ? ` · ${l.car}` : ""}
                      </span>
                    </div>
                    <span className="timing text-right text-sm text-paper sm:text-left">{best && i > 0 ? `+${fmtLap(l.time_s - best.time_s)}` : ""}</span>
                    <div className="col-span-3 sm:col-span-1">
                      <SectorStrip sectors={strip(l.session_id, l.car_id, l.num)} total={l.time_s} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty>No valid laps yet. A lap counts once it is complete and the sim didn&apos;t flag it (all four wheels off track).</Empty>
            )}
          </Panel>
          <Panel title="Progress" right="Your best valid lap in each session">
            <LapTrend points={trend} tz={s.timezone} base="/sim/sessions" />
          </Panel>
          <Panel title="Recent sessions">
            <SessionList uid={uid} sessions={sessions} />
          </Panel>
        </div>
        <div className="grid min-w-0 content-start gap-10">
          <Panel title="Track" right={shape ? "Fastest lap, brighter = faster" : undefined}>
            {shape ? (
              <div className="panel p-3">
                <TrackMap trace={shape.trace} range={shape.range} className="aspect-[13/10] w-full" />
              </div>
            ) : (
              <Empty>The map appears after the first lap.</Empty>
            )}
          </Panel>
          <Panel title="Real track" right={link.link ? `Linked · ${link.link.method === "georef" ? "exact" : `fit ±${(link.link.residual_m ?? 0).toFixed(1)} m`}` : "Not linked"}>
            <SimLinkPanel simTrackId={id} data={link} />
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
                    <th scope="col" className="num">Laps</th>
                  </tr>
                </thead>
                <tbody className="timing text-[14px]">
                  {stats.map((x) => (
                    <tr key={x.sector}>
                      <td className="font-semibold">S{x.sector}</td>
                      <td className="num">
                        <a className="link" href={`/sim/sessions/${encodeURIComponent(x.best_session)}`}>
                          {fmtLap(x.best)}
                        </a>
                      </td>
                      <td className="num">{fmtLap(x.median)}</td>
                      <td className="num text-paper">+{fmtLap(x.median - x.best)}</td>
                      <td className="num text-paper">{x.count}</td>
                    </tr>
                  ))}
                </tbody>
                {theoretical != null && (
                  <tfoot className="timing text-[14px]">
                    <tr>
                      <td className="!border-0 font-sans text-[13px] text-paper">Sum</td>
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
    </>
  );
}
