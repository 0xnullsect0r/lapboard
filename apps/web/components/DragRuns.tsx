import type { DragRunT } from "@/lib/modes";

/** Drag times: seconds with three decimals (no minutes: nothing here takes one). */
export const fmtDrag = (s: number | null | undefined) => (s == null || !Number.isFinite(s) ? "—" : s.toFixed(3));

/** A speed in m/s in the owner's units. */
export function fmtMps(v: number | null | undefined, units: "imperial" | "metric", withUnit = true): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const x = units === "metric" ? v * 3.6 : v / 0.44704;
  return `${x.toFixed(1)}${withUnit ? (units === "metric" ? " km/h" : " mph") : ""}`;
}

type Col = { key: string; label: string; title: string; time: (r: DragRunT) => number | undefined; trap?: (r: DragRunT) => number | undefined };

const split = (k: string) => (r: DragRunT) => r.splits[k]?.timeS;
const trap = (k: string) => (r: DragRunT) => r.splits[k]?.speedMps;

export const DRAG_COLUMNS: Col[] = [
  { key: "60ft", label: "60 ft", title: "Time to 60 feet", time: split("60ft") },
  { key: "330ft", label: "330 ft", title: "Time to 330 feet", time: split("330ft") },
  { key: "eighth", label: "1/8 mile", title: "Eighth mile: time and trap speed", time: split("eighth"), trap: trap("eighth") },
  { key: "1000ft", label: "1000 ft", title: "Time to 1000 feet", time: split("1000ft") },
  { key: "quarter", label: "1/4 mile", title: "Quarter mile: time and trap speed", time: split("quarter"), trap: trap("quarter") },
  { key: "0-60mph", label: "0-60 mph", title: "Time from launch to 60 mph", time: (r) => r.speedSplits["0-60mph"] },
  { key: "0-100kmh", label: "0-100 km/h", title: "Time from launch to 100 km/h", time: (r) => r.speedSplits["0-100kmh"] },
];

/** The run with the best quarter mile, else the best eighth, else the best 60 ft. */
export function bestRun(runs: DragRunT[]): DragRunT | undefined {
  for (const k of ["quarter", "eighth", "60ft"]) {
    const has = runs.filter((r) => r.splits[k]);
    if (has.length) return has.reduce((a, b) => (b.splits[k]!.timeS < a.splits[k]!.timeS ? b : a));
  }
  return undefined;
}

/** Every run of a drag session; the best time in each column is purple. */
export function DragRuns({ runs, units }: { runs: DragRunT[]; units: "imperial" | "metric" }) {
  const cols = DRAG_COLUMNS.filter((c) => runs.some((r) => c.time(r) != null));
  const best = new Map(cols.map((c) => [c.key, Math.min(...runs.map((r) => c.time(r) ?? Infinity))]));
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <table className="dtable text-[13px]">
        <thead>
          <tr>
            <th scope="col">Run</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className="num" title={c.title}>
                {c.label}
              </th>
            ))}
            <th scope="col" className="num">
              Top speed
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.run} id={`run-${r.run}`} className="scroll-mt-20 target:bg-accent-soft">
              <td className="whitespace-nowrap text-muted">Run {r.run}</td>
              {cols.map((c) => {
                const t = c.time(r);
                const isBest = t != null && runs.length > 1 && t === best.get(c.key);
                const tr = c.trap?.(r);
                return (
                  <td key={c.key} className="num whitespace-nowrap">
                    <span className={`timing text-[17px] ${t == null ? "text-muted" : isBest ? "text-pb" : "text-fg"}`}>{fmtDrag(t)}</span>
                    {isBest && <span className="sr-only"> (best)</span>}
                    {tr != null && <span className="ml-1.5 text-xs text-muted tnum">@ {fmtMps(tr, units, false)}</span>}
                  </td>
                );
              })}
              <td className="num whitespace-nowrap text-muted tnum">{fmtMps(r.vmaxMps, units)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
