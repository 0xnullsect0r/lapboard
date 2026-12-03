import { notFound } from "next/navigation";
import { Field, JsonForm, inputCls } from "@/components/forms";
import { PageHead, Panel } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { getTrack } from "@/lib/data";

export default async function EditTrack({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const t = getTrack(id);
  if (!t) notFound();
  const isDefault = getSettings().defaultTrackId === id;
  return (
    <>
      <PageHead eyebrow={<a href={`/tracks/${id}`}>← {t.name}</a>} title="Edit track" />
      <div className="grid max-w-3xl gap-6">
        <Panel title="Track">
          <JsonForm url={`/api/tracks/${id}`} method="PATCH">
            <Field label="Name" hint="New recordings are matched to a track by the name TrackAddict gives them. Renaming here keeps the old sessions together.">
              <input name="name" defaultValue={t.name} className={inputCls} />
            </Field>
            <Field label="Notes">
              <textarea name="notes" defaultValue={t.notes} rows={4} className={inputCls} />
            </Field>
            <label className="flex items-center gap-3 text-xs">
              <input type="checkbox" name="makeDefault" defaultChecked={isDefault} className="accent-[var(--accent)]" />
              Show this track on the board (default track)
            </label>
          </JsonForm>
        </Panel>
      </div>
    </>
  );
}
