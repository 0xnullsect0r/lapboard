import { notFound } from "next/navigation";
import { ActionButton, Field, JsonForm } from "@/components/forms";
import { btnDanger, inputCls } from "@/components/styles";
import { PageHead, Panel } from "@/components/ui";
import { getSettings, one } from "@/lib/db";
import { getTrackFull } from "@/lib/tracks";

export default async function TrackSettings({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const t = getTrackFull(id);
  if (!t) notFound();
  const isDefault = getSettings().defaultTrackId === id;
  const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE track_id = ?", id)!.n;
  return (
    <>
      <PageHead eyebrow={<a href={`/tracks/${id}`}>← {t.name}</a>} title="Track settings" />
      <div className="grid max-w-3xl gap-6">
        <Panel title="Track">
          <JsonForm url={`/api/tracks/${id}`} method="PATCH">
            <Field label="Name" hint="Recordings whose TrackAddict name matches are put on this track. Renaming keeps its sessions here.">
              <input name="name" required defaultValue={t.name} className={inputCls} />
            </Field>
            <Field label="Notes">
              <textarea name="notes" defaultValue={t.notes} rows={4} className={inputCls} />
            </Field>
            <label className="flex min-h-8 items-center gap-3 text-sm">
              <input type="checkbox" name="makeDefault" defaultChecked={isDefault} disabled={isDefault} className="size-4 accent-[var(--accent)]" />
              {isDefault ? "This is the default track (shown on the board)" : "Make default (show this track on the board)"}
            </label>
          </JsonForm>
        </Panel>
        <Panel title="Timing" right={t.definition ? `version ${t.version}` : undefined}>
          <p className="text-sm text-muted">
            {t.definition
              ? `Timed by Lapboard: ${t.definition.mode === "segment" ? "point to point" : "circuit"}, ${t.definition.splits.length + 1} ${t.definition.splits.length ? "sectors" : "sector"}.`
              : "Timed by TrackAddict's points from each recording."}{" "}
            <a className="text-accent underline-offset-4 hover:underline" href={`/tracks/${id}/edit`}>
              Edit timing →
            </a>
          </p>
        </Panel>
        <Panel title="Delete">
          <div className="flex flex-wrap items-center gap-4">
            {n > 0 ? (
              <>
                <button type="button" disabled aria-describedby="del-why" className={btnDanger}>
                  Delete track
                </button>
                <span id="del-why" className="text-sm text-muted">
                  Move or delete its {n} {n === 1 ? "session" : "sessions"} first.
                </span>
              </>
            ) : (
              <>
                <ActionButton url={`/api/tracks/${id}`} method="DELETE" confirm="Click again to delete" className={btnDanger}>
                  Delete track
                </ActionButton>
                <span className="text-sm text-muted">It has no sessions. Its timing points go with it.</span>
              </>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
