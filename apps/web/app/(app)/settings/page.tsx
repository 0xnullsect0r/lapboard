import { ChannelSetup } from "@/components/ChannelSetup";
import { Field, JsonForm } from "@/components/forms";
import { inputCls } from "@/components/styles";
import { PageHead, Panel } from "@/components/ui";
import { getSettings, all } from "@/lib/db";
import { listCars, listTracks } from "@/lib/data";
import { channelConfigs } from "@/lib/ingest";
import { pageSession } from "@/lib/session";
import { listDevices } from "@/lib/tokens";
import { AccountForm, CarsPanel, DevicesPanel } from "./panels";

export default async function SettingsPage() {
  const me = await pageSession();
  const s = getSettings();
  const tracks = listTracks();
  const cars = listCars();
  const cfg = channelConfigs();
  const seen = new Map<string, { min: number; max: number }>();
  for (const r of all<{ extra: string }>("SELECT extra FROM sessions WHERE extra != '[]'")) {
    for (const e of JSON.parse(r.extra) as { col: string; min: number; max: number }[]) {
      const p = seen.get(e.col);
      seen.set(e.col, { min: Math.min(p?.min ?? e.min, e.min), max: Math.max(p?.max ?? e.max, e.max) });
    }
  }
  const channelRows = Object.entries(cfg).map(([col, config]) => ({ col, config, min: seen.get(col)?.min ?? 0, max: seen.get(col)?.max ?? 0 }));
  const zones = Intl.supportedValuesOf("timeZone");

  return (
    <>
      <PageHead eyebrow="LAPBOARD" title="Settings" />
      <div className="grid max-w-4xl gap-6">
        <Panel title="Preferences">
          <JsonForm url="/api/settings">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Default track" hint="Shown on the board.">
                <select name="defaultTrackId" data-type="number" defaultValue={s.defaultTrackId ?? ""} className={inputCls}>
                  {tracks.length === 0 && <option value="">No tracks yet</option>}
                  {tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Default car" hint="Given to new sessions.">
                <select name="defaultCarId" data-type="number" defaultValue={s.defaultCarId ?? ""} className={inputCls}>
                  <option value="">—</option>
                  {cars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Units">
                <select name="units" defaultValue={s.units} className={inputCls}>
                  <option value="imperial">mph, miles</option>
                  <option value="metric">km/h, kilometres</option>
                </select>
              </Field>
              <Field label="Time zone">
                <select name="timezone" defaultValue={s.timezone} className={inputCls}>
                  {zones.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </select>
              </Field>
              <Field label="Green sector margin (%)" hint="A sector within this much of your usual (median) time is green; slower is yellow. Beating every earlier time is purple.">
                <input name="sectorMargin" data-type="percent" type="number" min={0} max={50} step={0.5} defaultValue={+(s.sectorMargin * 100).toFixed(1)} className={inputCls} />
              </Field>
            </div>
          </JsonForm>
        </Panel>

        <Panel title="Overlay rendering">
          <JsonForm url="/api/settings">
            <Field label="Quality" hint="Fast renders quickest with bigger files. High takes longest on the server's CPU.">
              <select name="renderQuality" defaultValue={s.renderQuality} className={inputCls}>
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="high">High</option>
              </select>
            </Field>
            <label className="flex items-center gap-3 text-xs">
              <input type="checkbox" name="autoRender" defaultChecked={s.autoRender} className="accent-[var(--accent)]" />
              Render the overlay video automatically after each upload
            </label>
            <label className="flex items-center gap-3 text-xs">
              <input type="checkbox" name="keepRawVideo" defaultChecked={s.keepRawVideo} className="accent-[var(--accent)]" />
              Keep the original phone video after rendering (needed to re-render after re-timing; about 2 GB per 15 minutes)
            </label>
          </JsonForm>
        </Panel>

        <Panel title="Devices" right="the Lapboard phone app">
          <div id="devices" />
          <DevicesPanel initial={listDevices()} />
        </Panel>

        <Panel title="Data fields" right="OBD-II, external GPS, sensors">
          {channelRows.length ? (
            <ChannelSetup channels={channelRows} />
          ) : (
            <p className="text-xs leading-relaxed text-muted">
              Nothing yet. When a log arrives with fields beyond a phone-only TrackAddict log (RPM, throttle, coolant, boost…), Lapboard asks how to show each
              one in the overlay, once, and the choices appear here.
            </p>
          )}
        </Panel>

        <Panel title="Cars">
          <div id="cars" />
          <CarsPanel initial={cars} />
        </Panel>

        <Panel title="Account">
          <AccountForm email={me.sub} />
        </Panel>

        <Panel title="Data">
          <p className="mb-3 text-xs text-muted">Everything except videos and raw files, as one JSON file.</p>
          <a className="border border-line-strong px-3 py-1.5 text-[11px] tracking-[0.2em] text-muted hover:text-fg" href="/api/export">
            EXPORT JSON
          </a>
        </Panel>
      </div>
    </>
  );
}
