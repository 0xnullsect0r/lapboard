import { SessionList } from "@/components/SessionList";
import { btnGhost, inputCls } from "@/components/styles";
import { Empty, PageHead } from "@/components/ui";
import { UploadsNote } from "@/components/UploadStatus";
import { listTracks, searchSessions } from "@/lib/data";
import { pageUser } from "@/lib/session";
import { uploadsBody } from "@/lib/upload-status";

const PAGE = 50;

export default async function Sessions({ searchParams }: { searchParams: Promise<{ track?: string; q?: string; sort?: string; n?: string }> }) {
  const uid = (await pageUser()).id;
  const sp = await searchParams;
  const tracks = listTracks(uid);
  const tid = sp.track ? Number(sp.track) || undefined : undefined;
  const q = (sp.q ?? "").slice(0, 100);
  const sort = sp.sort === "fastest" ? "fastest" : "newest";
  const limit = Math.min(5000, Math.max(PAGE, Number(sp.n) || PAGE));
  const { rows, total } = searchSessions(uid, { trackId: tid, q, sort, limit });
  const uploads = uploadsBody(uid);
  const href = (patch: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const all = { track: tid, q: q || undefined, sort: sort === "newest" ? undefined : sort, ...patch };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "") u.set(k, String(v));
    const s = u.toString();
    return s ? `/sessions?${s}` : "/sessions";
  };
  const tab = (active: boolean) =>
    `relative inline-flex min-h-10 items-center whitespace-nowrap px-1 text-sm transition-colors ${
      active ? "font-medium text-bone after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:bg-accent" : "text-paper hover:text-bone"
    }`;
  return (
    <>
      <PageHead
        eyebrow="Logbook"
        title="Sessions"
        meta={`${total} ${total === 1 ? "session" : "sessions"}${tid ? ` on ${tracks.find((t) => t.id === tid)?.name ?? "this track"}` : ""}`}
        right={uploads.uploads.length > 0 ? <UploadsNote initial={uploads} /> : undefined}
      />
      <nav aria-label="Filter by track" className="-mx-4 mb-5 flex gap-5 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0">
        <a href={href({ track: undefined, n: undefined })} aria-current={!tid ? "page" : undefined} className={tab(!tid)}>
          All tracks
        </a>
        {tracks.map((t) => (
          <a key={t.id} href={href({ track: t.id, n: undefined })} aria-current={tid === t.id ? "page" : undefined} className={tab(tid === t.id)}>
            {t.name}
          </a>
        ))}
      </nav>
      <form method="get" action="/sessions" role="search" className="mb-6 flex flex-wrap items-end gap-3">
        {tid && <input type="hidden" name="track" value={tid} />}
        <div className="grid min-w-0 flex-1 basis-60 gap-1.5 sm:max-w-sm">
          <label htmlFor="q" className="text-[13px] font-medium">
            Search
          </label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Title or notes" className={inputCls} />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="sort" className="text-[13px] font-medium">
            Sort
          </label>
          <select id="sort" name="sort" defaultValue={sort} className={`${inputCls} w-40`}>
            <option value="newest">Newest first</option>
            <option value="fastest">Fastest lap</option>
          </select>
        </div>
        <button type="submit" className={btnGhost}>
          Apply
        </button>
        {q && (
          <a href={href({ q: undefined })} className="inline-flex min-h-9 items-center text-sm text-paper hover:text-bone">
            Clear search
          </a>
        )}
      </form>
      {rows.length ? (
        <>
          {q && (
            <p className="mb-3 text-[13px] text-paper">
              {total} {total === 1 ? "match" : "matches"} for “{q}”
            </p>
          )}
          <SessionList uid={uid} sessions={rows} showTrack={!tid} />
          {total > rows.length && (
            <div className="mt-5 flex items-center gap-4">
              <a href={href({ n: limit + PAGE })} className={btnGhost}>
                Show {Math.min(PAGE, total - rows.length)} more
              </a>
              <span className="text-[13px] text-paper">
                {rows.length} of {total} shown
              </span>
            </div>
          )}
        </>
      ) : (
        <div className="max-w-2xl">
          <Empty>
            {q ? (
              <>
                No sessions match “{q}”. <a href={href({ q: undefined })}>Clear the search</a>.
              </>
            ) : (
              <>
                No sessions yet. <a href="/upload">Upload a recording</a>.
              </>
            )}
          </Empty>
        </div>
      )}
    </>
  );
}
