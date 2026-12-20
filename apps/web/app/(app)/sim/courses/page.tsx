import { REPO_URL } from "@/components/brand/Chrome";
import { SimTag } from "@/components/sim/SimTag";
import { btnCls, btnGhost } from "@/components/styles";
import { Back, Icon, PageHead } from "@/components/ui";
import { all, getSettings, one } from "@/lib/db";
import { fmtDistance } from "@/lib/format";
import { pageUser } from "@/lib/session";
import { GEOREF } from "@/lib/sim-georef";

export const metadata = { title: "Lapboard Courses" };

/** /sim/courses: real roads built for sims, geo-referenced so they link to real tracks exactly (docs/spec/sim.md). */
export default async function Courses() {
  const uid = (await pageUser()).id;
  const s = getSettings(uid);
  const courses = Object.entries(GEOREF)
    .filter(([, v]) => v.course)
    .map(([key, v]) => {
      const [sim, k, layout] = key.split(":");
      const st = one<{ id: number }>("SELECT id FROM sim_tracks WHERE sim = ? AND key = ? AND layout = ?", sim, k, layout);
      const driven = st ? !!one("SELECT 1 AS x FROM sessions WHERE user_id = ? AND sim_track_id = ? AND kind = 'sim'", uid, st.id) : false;
      const real = all<{ id: number; name: string }>("SELECT id, name FROM tracks WHERE user_id = ? AND name = ? COLLATE NOCASE", uid, v.course!.real);
      return { key, sim, k, c: v.course!, st: st?.id ?? null, driven, real: real[0] ?? null };
    });
  return (
    <>
      <PageHead
        eyebrow={<Back href="/sim">Sim Racing</Back>}
        title="Lapboard Courses"
        meta="Real roads rebuilt for sims, placed on the map to the metre: drive one and Lapboard lines it up with your real laps there by itself."
      />
      <ul className="grid gap-6 lg:grid-cols-2">
        {courses.map(({ key, sim, k, c, st, driven, real }) => (
          <li key={key} className="grid content-start gap-4 border border-line bg-ink-2 p-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-lg font-semibold">{c.title}</h2>
              <SimTag label={sim === "ac" ? "Assetto Corsa" : sim} />
              <span className="text-[13px] text-paper">{fmtDistance(c.lengthM, s.units)}</span>
            </div>
            <p className="text-sm leading-relaxed text-paper">{c.blurb}</p>
            <p className="text-[13px] text-paper">
              Install: unzip into <code>assettocorsa/content/tracks/</code> (you get <code>{k}/</code>), or drop the zip on Content Manager. Track name in the game:{" "}
              <b className="text-bone">{c.title}</b>.
            </p>
            <div className="flex flex-wrap gap-2">
              <a className={btnCls} href={`${REPO_URL}/releases/latest/download/${c.download}`}>
                <Icon name="download" size={16} />
                {c.download}
              </a>
              {st && driven && (
                <a className={btnGhost} href={`/sim/tracks/${st}`}>
                  Your laps
                </a>
              )}
            </div>
            <p className="text-xs text-paper">
              {real
                ? `You have a real track called ${real.name}: your sim laps here link to it automatically.`
                : `Record ${c.real} for real with the Lapboard app and your sim laps link to it automatically.`}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
