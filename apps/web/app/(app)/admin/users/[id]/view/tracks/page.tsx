import { ViewAsBanner, viewAs } from "@/components/admin/ViewAs";
import { PageHead } from "@/components/ui";
import { listTracks } from "@/lib/data";
import { fmtLap } from "@/lib/sectors";

/** Admin "view as": the user's tracks, read-only and audited. */
export default async function ViewAsTracks({ params }: { params: Promise<{ id: string }> }) {
  const { target, base } = await viewAs((await params).id, "tracks");
  const tracks = listTracks(target.id);
  return (
    <>
      <ViewAsBanner target={target} base={base} />
      <PageHead eyebrow={target.email} title="Tracks" meta={`${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`} />
      {tracks.length ? (
        <table className="dtable text-[13px]">
          <thead>
            <tr>
              <th scope="col">Track</th>
              <th scope="col" className="num">Sessions</th>
              <th scope="col" className="num">Best lap</th>
            </tr>
          </thead>
          <tbody>
            {tracks.map((t) => (
              <tr key={t.id}>
                <td>
                  <a href={`${base}/tracks/${t.id}`} className="font-medium text-bone hover:underline">
                    {t.name}
                  </a>
                </td>
                <td className="num">{t.sessions}</td>
                <td className="num timing">{fmtLap(t.best_lap_s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-paper">No tracks.</p>
      )}
    </>
  );
}
