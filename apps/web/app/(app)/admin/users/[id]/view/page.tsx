import { ViewAsBanner, viewAs } from "@/components/admin/ViewAs";
import { ViewSessionTable } from "@/components/admin/ViewSessionTable";
import { PageHead } from "@/components/ui";
import { searchSessions } from "@/lib/data";
import { getSettings } from "@/lib/db";

/** Admin "view as": the user's sessions list, read-only and audited. */
export default async function ViewAsSessions({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ n?: string }> }) {
  const { target, base } = await viewAs((await params).id, "sessions");
  const limit = Math.min(5000, Math.max(100, Number((await searchParams).n) || 100));
  const { rows, total } = searchSessions(target.id, { sort: "newest", limit, kind: "all" });
  return (
    <>
      <ViewAsBanner target={target} base={base} />
      <PageHead eyebrow={target.email} title="Sessions" meta={`${total} ${total === 1 ? "session" : "sessions"}`} />
      <ViewSessionTable rows={rows} base={base} tz={getSettings(target.id).timezone} />
      {total > rows.length && (
        <a href={`${base}?n=${limit + 100}`} className="mt-5 inline-block text-sm text-accent-bright hover:underline">
          Show more
        </a>
      )}
    </>
  );
}
