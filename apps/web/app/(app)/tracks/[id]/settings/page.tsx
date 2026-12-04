import { notFound } from "next/navigation";
import { ActionButton, Field, JsonForm } from "@/components/forms";
import { btnDanger, btnGhost, inputCls } from "@/components/styles";
import { Back, Group, Icon, PageHead } from "@/components/ui";
import { getSettings, one } from "@/lib/db";
import { pageUser } from "@/lib/session";
import { getTrackFull } from "@/lib/tracks";

export default async function TrackSettings({ params }: { params: Promise<{ id: string }> }) {
  const uid = (await pageUser()).id;
  const id = Number((await params).id);
  const t = getTrackFull(uid, id);
  if (!t) notFound();
  const isDefault = getSettings(uid).defaultTrackId === id;
  const n = one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE track_id = ? AND user_id = ?", id, uid)!.n;
  return (
    <>
      <PageHead eyebrow={<Back href={`/tracks/${id}`}>{t.name}</Back>} title="Track settings" />
      <div className="max-w-5xl">
        <Group title="Track" description="Recordings whose TrackAddict name matches are put on this track. Renaming keeps its sessions here.">
          <JsonForm url={`/api/tracks/${id}`} method="PATCH">
            <Field label="Name">
              <input name="name" required defaultValue={t.name} className={inputCls} />
            </Field>
            <Field label="Notes" hint="Surface, layout changes, where to park.">
              <textarea name="notes" defaultValue={t.notes} rows={4} className={inputCls} />
            </Field>
            <label className="flex min-h-8 items-center gap-3 text-sm">
              <input type="checkbox" name="makeDefault" defaultChecked={isDefault} disabled={isDefault} className="size-4 accent-[var(--accent)]" />
              {isDefault ? "This is the default track (shown on the board)" : "Make default (show this track on the board)"}
            </label>
          </JsonForm>
        </Group>
        <Group title="Timing" description="Where laps start and end and where the sectors split.">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line bg-panel px-4 py-3">
            <p className="text-sm">
              {t.definition ? (
                <>
                  Timed by Lapboard: {t.definition.mode === "segment" ? "point to point" : "circuit"}, {t.definition.splits.length + 1}{" "}
                  {t.definition.splits.length ? "sectors" : "sector"}
                  <span className="text-muted"> · version {t.version}</span>
                </>
              ) : (
                "Timed by TrackAddict's points from each recording."
              )}
            </p>
            <a className={btnGhost} href={`/tracks/${id}/edit`}>
              <Icon name="pencil" size={15} />
              Edit timing
            </a>
          </div>
        </Group>
        <Group title="Delete track" description="Removes the track and its timing points. Sessions are never deleted with it.">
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
        </Group>
      </div>
    </>
  );
}
