import { SessionList } from "@/components/SessionList";
import { btnGhost, inputCls } from "@/components/styles";
import { Empty, PageHead, Panel } from "@/components/ui";
import { listTracks, searchSessions } from "@/lib/data";

const PAGE = 50;

export default async function Sessions({ searchParams }: { searchParams: Promise<{ track?: string; q?: string; sort?: string; n?: string }> }) {
  const sp = await searchParams;
  const tracks = listTracks();
  const tid = sp.track ? Number(sp.track) || undefined : undefined;
  const q = (sp.q ?? "").slice(0, 100);
  const sort = sp.sort === "fastest" ? "fastest" : "newest";
  const limit = Math.min(5000, Math.max(PAGE, Number(sp.n) || PAGE));
  const { rows, total } = searchSessions({ trackId: tid, q, sort, limit });
  const href = (patch: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const all = { track: tid, q: q || undefined, sort: sort === "newest" ? undefined : sort, ...patch };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "") u.set(k, String(v));
    const s = u.toString();
    return s ? `/sessions?${s}` : "/sessions";
  };
  const pill = (active: boolean) =>
    `inline-grid min-h-9 place-items-center whitespace-nowrap rounded-full border px-3.5 font-display text-[11px] font-semibold uppercase tracking-widest ${
      active ? "border-accent bg-accent text-accent-ink" : "border-line-strong text-muted hover:border-accent hover:text-accent"
    }`;
  return (
    <>
      <PageHead eyebrow="LOGBOOK" title="Sessions" />
      <nav aria-label="Filter by track" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        <a href={href({ track: undefined, n: undefined })} aria-current={!tid ? "page" : undefined} className={pill(!tid)}>
          All
        </a>
        {tracks.map((t) => (
          <a key={t.id} href={href({ track: t.id, n: undefined })} aria-current={tid === t.id ? "page" : undefined} className={pill(tid === t.id)}>
            {t.name}
          </a>
        ))}
      </nav>
      <form method="get" action="/sessions" role="search" className="mb-4 flex flex-wrap items-end gap-3">
        {tid && <input type="hidden" name="track" value={tid} />}
        <div className="grid min-w-0 flex-1 basis-60 gap-1.5">
          <label htmlFor="q" className="label">
            Search
          </label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Title or notes" className={`${inputCls} min-h-10`} />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="sort" className="label">
            Sort
          </label>
          <select id="sort" name="sort" defaultValue={sort} className={`${inputCls} min-h-10 w-44`}>
            <option value="newest">Newest</option>
            <option value="fastest">Fastest lap</option>
          </select>
        </div>
        <button type="submit" className={`${btnGhost} min-h-10`}>
          Apply
        </button>
      </form>
      <Panel title={q ? `Matching “${q}”` : "All sessions"} right={`${Math.min(rows.length, total)} of ${total}`}>
        {rows.length ? (
          <>
            <SessionList sessions={rows} showTrack={!tid} />
            {total > rows.length && (
              <div className="mt-4 flex justify-center">
                <a href={href({ n: limit + PAGE })} className={`${btnGhost} grid min-h-10 place-items-center px-5`}>
                  Show more ({total - rows.length} left)
                </a>
              </div>
            )}
          </>
        ) : (
          <Empty>{q ? <>No sessions match “{q}”. <a className="text-accent" href={href({ q: undefined })}>Clear the search</a>.</> : <>No sessions yet. <a className="text-accent" href="/upload">Upload a recording</a>.</>}</Empty>
        )}
      </Panel>
    </>
  );
}
