import { notFound } from "next/navigation";
import { ViewAsBanner, viewAs } from "@/components/admin/ViewAs";
import { ViewSessionTable } from "@/components/admin/ViewSessionTable";
import { PageHead, Panel } from "@/components/ui";
import { getTrack, listSessions, trackLeaderboard } from "@/lib/data";
import { getSettings } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { fmtLap } from "@/lib/sectors";

/** Admin "view as": one of the user's tracks (best laps and sessions), read-only and audited. */
export default async function ViewAsTrack({ params }: { params: Promise<{ id: string; tid: string }> }) {
  const p = await params;
  const tid = Number(p.tid);
  if (!Number.isInteger(tid)) notFound();
  const { target, base } = await viewAs(p.id, `track ${tid}`);
  const t = getTrack(target.id, tid);
  if (!t) notFound();
  const tz = getSettings(target.id).timezone;
  const best = trackLeaderboard(target.id, tid, 15);
  const sessions = listSessions(target.id, tid, 200);
  return (
    <>
      <ViewAsBanner target={target} base={base} />
      <PageHead eyebrow={<a href={`${base}/tracks`}>Tracks</a>} title={t.name} meta={t.notes || undefined} />
      <Panel title="Best laps">
        {best.length ? (
          <ol className="grid gap-1 text-[13px]">
            {best.map((b, i) => (
              <li key={`${b.session_id}-${b.num}`} className="flex gap-4">
                <span className="w-6 text-paper">{i + 1}</span>
                <span className="timing w-24">{fmtLap(b.time_s)}</span>
                <a href={`${base}/sessions/${encodeURIComponent(b.session_id)}`} className="hover:underline">
                  {fmtDate(b.started_at, tz)} · lap {b.num}
                </a>
                <span className="text-paper">{b.car ?? ""}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-paper">No timed laps.</p>
        )}
      </Panel>
      <Panel title="Sessions" className="mt-10">
        <ViewSessionTable rows={sessions} base={base} tz={tz} />
      </Panel>
    </>
  );
}
