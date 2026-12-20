import { SimCompareView } from "@/components/sim/SimCompareView";
import { Back, Empty, PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";
import { pageUser } from "@/lib/session";
import { simCompareData } from "@/lib/sim-compare-data";
import { ShareButton } from "@/components/share/ShareButton";
import { btnGhost, inputCls } from "@/components/styles";

export const metadata = { title: "Sim vs real" };

/** /sim/compare?sim=<session:lap>&real=<session:lap> (or ?track=<sim track>): docs/spec/sim.md, "Compare". */
export default async function SimComparePage({ searchParams }: { searchParams: Promise<{ sim?: string; real?: string; track?: string }> }) {
  const uid = (await pageUser()).id;
  const q = await searchParams;
  const s = getSettings(uid);
  const data = simCompareData(uid, { sim: q.sim, real: q.real, track: Number(q.track) || null });
  if ("error" in data) {
    return (
      <>
        <PageHead eyebrow={<Back href={data.simTrackId ? `/sim/tracks/${data.simTrackId}` : "/sim"}>Sim Racing</Back>} title="Sim vs real" />
        <div className="max-w-2xl">
          <Empty>
            {data.error} {data.simTrackId ? <a href={`/sim/tracks/${data.simTrackId}`}>Open the sim track</a> : null}
          </Empty>
        </div>
      </>
    );
  }
  const target = `${data.sim.sid}:${data.sim.lap}|${data.real.sid}:${data.real.lap}`;
  return (
    <>
      <PageHead
        eyebrow={<Back href={`/sim/tracks/${data.simTrackId}`}>{data.track} · sim</Back>}
        title="Sim vs real"
        meta={`${data.track}: sim lap ${fmtLap(data.sim.time)} (${data.sim.car ?? "sim car"}) against real lap ${fmtLap(data.real.time)}${data.real.car ? ` (${data.real.car})` : ""}`}
        right={<ShareButton kind="simcompare" target={target} title={`Sim vs real · ${data.track}`} />}
      />
      <form method="get" className="mb-8 flex flex-wrap items-end gap-3 text-[13px]">
        <label className="grid gap-1">
          <span className="label">Sim lap</span>
          <select name="sim" defaultValue={`${data.sim.sid}:${data.sim.lap}`} className={`${inputCls} min-h-9 py-1`}>
            {data.choices.sim.map((c) => (
              <option key={c.ref} value={c.ref}>
                {fmtLap(c.time)} · {fmtDate(c.at, s.timezone)} · {c.car ?? ""}
              </option>
            ))}
            {!data.choices.sim.some((c) => c.ref === `${data.sim.sid}:${data.sim.lap}`) && <option value={`${data.sim.sid}:${data.sim.lap}`}>{fmtLap(data.sim.time)} (this lap)</option>}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="label">Real lap</span>
          <select name="real" defaultValue={`${data.real.sid}:${data.real.lap}`} className={`${inputCls} min-h-9 py-1`}>
            {data.choices.real.map((c) => (
              <option key={c.ref} value={c.ref}>
                {fmtLap(c.time)} · {fmtDate(c.at, s.timezone)}
                {c.car ? ` · ${c.car}` : ""}
              </option>
            ))}
          </select>
        </label>
        <button className={btnGhost}>Compare</button>
      </form>
      <SimCompareView data={data} units={s.units} />
    </>
  );
}
