import { LapCompare } from "@/components/LapCompare";
import { CompareMap } from "@/components/sim/CompareMap";
import { GGPlot } from "@/components/sim/GGPlot";
import { Empty, Panel, Readout } from "@/components/ui";
import { fmtDelta, fmtLap } from "@/lib/sectors";
import type { SimCompareData } from "@/lib/sim-compare-data";

const mps = (v: number, units: "imperial" | "metric") => Math.round(units === "metric" ? v * 3.6 : v / 0.44704);
const signed = (x: number | null, unit = "") => (x == null ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(unit === "m" ? 0 : 2)}${unit ? ` ${unit}` : ""}`);

/** The body of the sim vs real comparison: the owner's page and the simcompare share link both render it. */
export function SimCompareView({ data, units }: { data: SimCompareData; units: "imperial" | "metric" }) {
  const unit = units === "metric" ? "KM/H" : "MPH";
  const toUnit = (v: number) => (unit === "KM/H" ? v * 3.6 : v / 0.44704);
  const ser = (l: SimCompareData["sim"]["line"], num: number) => ({ num, time: l.time, d: l.d, t: l.t, v: l.v.map((v) => +toUnit(v).toFixed(1)) });
  const sp = units === "metric" ? "km/h" : "mph";
  const diff = data.sim.time != null && data.real.time != null ? data.sim.time - data.real.time : null;
  const gmax = Math.max(1.5, ...data.gg.sim.map((p) => Math.max(Math.abs(p[0]), Math.abs(p[1]))), ...data.gg.real.map((p) => Math.max(Math.abs(p[0]), Math.abs(p[1]))));
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5 sm:grid-cols-4 sm:gap-x-14">
        <Readout size="lg" label="Sim lap" value={fmtLap(data.sim.time)} sub={data.sim.valid ? (data.sim.car ?? "") : "Invalid lap (cut)"} />
        <Readout size="lg" label="Real lap" value={fmtLap(data.real.time)} sub={data.real.car ?? ""} />
        <Readout size="md" label="Difference" value={diff == null ? "—" : fmtDelta(diff)} sub={diff == null ? "" : diff < 0 ? "Sim faster" : "Real faster"} />
        <Readout size="md" label="Line gap" value={`${(data.offset.m.reduce((a, b) => a + Math.abs(b), 0) / Math.max(1, data.offset.m.length)).toFixed(1)} m`} sub="Mean distance between the lines" />
      </dl>
      {data.headlines.length > 0 && (
        <ul className="mt-6 grid max-w-3xl gap-1.5 text-sm">
          {data.headlines.map((h) => (
            <li key={h} className="flex gap-2">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 bg-accent-bright" />
              {h}
            </li>
          ))}
        </ul>
      )}

      <Panel title="Speed and time" right="Dashed: real lap · below zero: the sim lap is ahead" className="mt-12">
        <LapCompare laps={[ser(data.sim.line, data.sim.lap)]} unit={unit} reference={{ ...ser(data.real.line, data.real.lap), label: `Real lap ${data.real.lap}` }} word="Sim lap" />
      </Panel>

      <div className="mt-12 grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Panel title="Lines" right="On the real road">
          <div className="panel p-3">
            <CompareMap sim={data.sim.line} real={data.real.line} offset={data.offset} />
          </div>
        </Panel>
        <Panel title="Sectors" right="The real track's timing splits">
          {data.sectors.length ? (
            <table className="dtable text-[13px]">
              <thead>
                <tr>
                  <th scope="col">Sector</th>
                  <th scope="col" className="num">Sim</th>
                  <th scope="col" className="num">Real</th>
                  <th scope="col" className="num">Sim − real</th>
                </tr>
              </thead>
              <tbody className="timing text-[14px]">
                {data.sectors.map((x) => (
                  <tr key={x.n}>
                    <td className="font-semibold">S{x.n}</td>
                    <td className="num">{fmtLap(x.sim)}</td>
                    <td className="num">{fmtLap(x.real)}</td>
                    <td className={`num ${x.delta < 0 ? "text-ok" : x.delta > 0 ? "text-danger" : ""}`}>{fmtDelta(x.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>The real lap&apos;s track has no split points.</Empty>
          )}
        </Panel>
      </div>

      <Panel title="Corners" right={`${data.routeCorners ? "From the track's route" : "Found on the real track's fastest lap"} · gain: + = the sim lap is quicker`} className="mt-12">
        {data.corners.length ? (
          <div className="overflow-x-auto">
            <table className="dtable text-[13px]">
              <thead>
                <tr>
                  <th scope="col">Corner</th>
                  <th scope="col">Turn</th>
                  <th scope="col" className="num">Entry sim / real</th>
                  <th scope="col" className="num">Min sim / real</th>
                  <th scope="col" className="num">Exit sim / real</th>
                  <th scope="col" className="num">Brakes later</th>
                  <th scope="col" className="num">Lat g sim / real</th>
                  <th scope="col" className="num">Gain</th>
                </tr>
              </thead>
              <tbody className="timing text-[14px]">
                {data.corners.map((c) => (
                  <tr key={c.n}>
                    <td className="font-semibold">C{c.n}</td>
                    <td className="font-sans text-paper">
                      {c.dir === "left" ? "Left" : "Right"} {c.angle}°
                    </td>
                    <td className="num">{c.sim && c.real ? `${mps(c.sim.entry, units)} / ${mps(c.real.entry, units)}` : "—"}</td>
                    <td className="num">{c.sim && c.real ? `${mps(c.sim.min, units)} / ${mps(c.real.min, units)}` : "—"}</td>
                    <td className="num">{c.sim && c.real ? `${mps(c.sim.exit, units)} / ${mps(c.real.exit, units)}` : "—"}</td>
                    <td className="num">{signed(c.brakeLater, "m")}</td>
                    <td className="num">{c.simG != null && c.realG != null ? `${c.simG.toFixed(2)} / ${c.realG.toFixed(2)}` : "—"}</td>
                    <td className={`num ${c.gain != null && c.gain > 0 ? "text-ok" : c.gain != null && c.gain < 0 ? "text-danger" : ""}`}>{signed(c.gain)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-paper">Speeds in {sp}. A corner runs from just before the braking point to just past the exit, at the same places on both laps.</p>
          </div>
        ) : (
          <Empty>No corners found.</Empty>
        )}
      </Panel>

      <Panel title="g-g" right="Each dot a sample: lateral across, braking down, acceleration up" className="mt-12">
        <div className="grid gap-8 sm:grid-cols-2">
          <GGPlot title={`Sim lap ${data.sim.lap}`} points={data.gg.sim} max={Math.min(3, Math.ceil(gmax * 2) / 2)} />
          <GGPlot title={`Real lap ${data.real.lap}`} points={data.gg.real} max={Math.min(3, Math.ceil(gmax * 2) / 2)} />
        </div>
      </Panel>
    </>
  );
}
