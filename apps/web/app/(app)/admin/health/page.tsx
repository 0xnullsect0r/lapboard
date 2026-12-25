import { PageHead, Panel, Readout } from "@/components/ui";
import { health, pageAdmin } from "@/lib/admin";
import { getSettings } from "@/lib/db";
import { fmtBytes, fmtDateTime } from "@/lib/format";
import { DISK_RED } from "@/lib/quota";
import { SimControls } from "@/components/admin/SimControls";
import { simSettings } from "@/lib/sim-settings";
import { simHealth } from "@/lib/sim";

export default async function AdminHealth() {
  const me = await pageAdmin();
  const tz = getSettings(me.id).timezone;
  const h = health();
  const maxDay = Math.max(1, ...h.days.map((d) => Math.max(d.signups, d.active)));
  const sim = simHealth();
  return (
    <>
      <PageHead eyebrow="Admin" title="Health" meta={`${h.users} accounts`} />
      {h.config.map((p) => (
        <p key={p} role="alert" className="mb-6 border border-danger/60 bg-ink-2 px-4 py-3 text-sm text-danger">
          {p}
        </p>
      ))}
      {h.disk.red && (
        <p role="alert" className="mb-6 border border-danger/60 bg-ink-2 px-4 py-3 text-sm text-danger">
          The data disk has {fmtBytes(h.disk.free)} free (under {fmtBytes(DISK_RED)}). Videos are refused once a video would leave under 10 GB; grow the disk.
        </p>
      )}
      <dl className="mb-10 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5 md:grid-cols-4">
        <Readout size="sm" label="Disk free" value={fmtBytes(h.disk.free)} tone={h.disk.red ? "crit" : "fg"} sub={`of ${fmtBytes(h.disk.total)}`} />
        <Readout size="sm" label="Database" value={fmtBytes(h.dbBytes)} />
        <Readout size="sm" label="Worker queue" value={`${h.totals.running} running`} sub={`${h.totals.queued} queued · ${h.totals.failed} failed (24 h)`} tone={h.totals.failed ? "crit" : "fg"} />
        <Readout size="sm" label="Live now" value={h.live} />
        <Readout size="sm" label="Mail outbox" value={`${h.outbox.pending ?? 0} pending`} sub={`${h.outbox.failed ?? 0} failed`} tone={h.outbox.failed ? "crit" : "fg"} />
      </dl>

      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <Panel title="Storage by kind">
          <table className="dtable text-[13px]">
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col" className="num">Files</th>
                <th scope="col" className="num">Size</th>
              </tr>
            </thead>
            <tbody>
              {h.byKind.map((k) => (
                <tr key={k.kind}>
                  <td>{k.kind === "render" ? "overlay video" : k.kind === "video" ? "raw video" : k.kind}</td>
                  <td className="num">{k.files}</td>
                  <td className="num">{fmtBytes(k.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Worker queue by user" right="Failed: last 24 h">
          {h.queue.length ? (
            <table className="dtable text-[13px]">
              <thead>
                <tr>
                  <th scope="col">User</th>
                  <th scope="col" className="num">Queued</th>
                  <th scope="col" className="num">Running</th>
                  <th scope="col" className="num">Held</th>
                  <th scope="col" className="num">Failed</th>
                </tr>
              </thead>
              <tbody>
                {h.queue.map((q) => (
                  <tr key={q.user_id}>
                    <td>
                      <a href={`/admin/users/${q.user_id}`} className="hover:underline">
                        {q.email}
                      </a>
                    </td>
                    <td className="num">{q.queued}</td>
                    <td className="num">{q.running}</td>
                    <td className="num">{q.held}</td>
                    <td className={`num ${q.failed ? "text-danger" : ""}`}>{q.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-paper">Nothing queued.</p>
          )}
        </Panel>
        <Panel title="Sim racing" right={`${sim.sessions} sim sessions · ${sim.users} drivers`} className="lg:col-span-2">
          <dl className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
            <Readout
              size="sm"
              label="Sim renders"
              value={`${sim.rendering} running`}
              sub={sim.autoThrottle.active ? `${sim.queued} queued · auto-throttle on: new renders at 30 fps` : `${sim.queued} queued${sim.autoThrottle.threshold ? ` · 30 fps above ${sim.autoThrottle.threshold}` : ""}`}
              tone={sim.autoThrottle.active ? "crit" : "fg"}
            />
            <Readout size="sm" label="Sim raw video" value={fmtBytes(sim.rawBytes)} />
            <Readout size="sm" label="Sim overlays" value={fmtBytes(sim.renderBytes)} />
            <Readout size="sm" label="Sim telemetry" value={fmtBytes(sim.simBytes)} sub={`${sim.tracks} tracks · ${sim.links} links`} />
          </dl>
          <SimControls initial={simSettings()} />
        </Panel>
        <Panel title="Sign-ups and active users" right="Last 30 days (UTC days)" className="lg:col-span-2">
          <ol className="grid grid-cols-[repeat(30,minmax(0,1fr))] items-end gap-1" aria-label="Per day">
            {h.days.map((d) => (
              <li key={d.day} className="flex h-28 flex-col justify-end gap-0.5" title={`${d.day}: ${d.signups} sign-ups, ${d.active} active`}>
                <span className="block bg-label" style={{ height: `${(d.active / maxDay) * 100}%` }} />
                <span className="block bg-bone" style={{ height: `${(d.signups / maxDay) * 100}%` }} />
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-paper">
            Bone: sign-ups · grey: active users (signed in, used the site or a phone, or uploaded). Today: {h.days.at(-1)?.signups ?? 0} sign-ups,{" "}
            {h.days.at(-1)?.active ?? 0} active.
          </p>
        </Panel>
        <Panel title="Recent server errors" right="Since the last restart" className="lg:col-span-2">
          {h.errors.length || h.failedJobs.length ? (
            <ul className="grid gap-2 font-mono text-xs">
              {h.errors.map((e, i) => (
                <li key={`e${i}`} className="text-danger">
                  {fmtDateTime(e.at, tz)} · {e.method} {e.path} · {e.message}
                </li>
              ))}
              {h.failedJobs.map((j) => (
                <li key={`j${j.id}`} className="text-paper">
                  {fmtDateTime(j.updated_at, tz)} · job #{j.id} {j.kind} {j.session_id} failed · {j.error.slice(-200)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-paper">No errors.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
