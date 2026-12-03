"use client";

import { Field, JsonForm, inputCls } from "@/components/forms";

export function SessionMeta({ id, title, notes, carId, cars }: { id: string; title: string; notes: string; carId: number | null; cars: { id: number; name: string }[] }) {
  return (
    <JsonForm url={`/api/sessions/${encodeURIComponent(id)}`} method="PATCH">
      <Field label="Title">
        <input name="title" defaultValue={title} className={inputCls} />
      </Field>
      <Field label="Car" hint={cars.length ? undefined : <>Add cars in <a className="text-accent" href="/settings#cars">Settings</a>.</>}>
        <select name="car_id" data-type="number" defaultValue={carId ?? ""} className={inputCls}>
          <option value="">—</option>
          {cars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Notes" hint="Weather, tires, passengers, what you tried.">
        <textarea name="notes" defaultValue={notes} rows={5} className={inputCls} />
      </Field>
    </JsonForm>
  );
}
