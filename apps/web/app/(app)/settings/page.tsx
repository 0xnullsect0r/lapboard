import { ChannelSetup } from "@/components/ChannelSetup";
import { Field, JsonForm } from "@/components/forms";
import { btnGhost, inputCls } from "@/components/styles";
import { Group, Icon, PageHead } from "@/components/ui";
import { getSettings, all } from "@/lib/db";
import { listCars, listTracks } from "@/lib/data";
import { channelConfigs } from "@/lib/ingest";
import { pageUser } from "@/lib/session";
import { listDevices } from "@/lib/tokens";
import { has2fa } from "@/lib/mfa";
import { CarsPanel, DevicesPanel } from "./panels";
import { publicBase } from "@/lib/mail";

export default async function SettingsPage() {
  const me = await pageUser();
  const uid = me.id;
  const s = getSettings(uid);
  const tracks = listTracks(uid);
  const cars = listCars(uid);
  const cfg = channelConfigs(uid);
  const seen = new Map<string, { min: number; max: number }>();
  for (const r of all<{ extra: string }>("SELECT extra FROM sessions WHERE user_id = ? AND extra != '[]'", uid)) {
    for (const e of JSON.parse(r.extra) as { col: string; min: number; max: number }[]) {
      const p = seen.get(e.col);
      seen.set(e.col, { min: Math.min(p?.min ?? e.min, e.min), max: Math.max(p?.max ?? e.max, e.max) });
    }
  }
  const channelRows = Object.entries(cfg).map(([col, config]) => ({ col, config, min: seen.get(col)?.min ?? 0, max: seen.get(col)?.max ?? 0 }));
  const zones = Intl.supportedValuesOf("timeZone");

  return (
    <>
      <PageHead title="Settings" />
      <div className="max-w-5xl">
        <Group title="Preferences" description="What the board shows, the units and time zone everything is shown in, and how strict the sector colours are.">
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
        </Group>

        <Group title="Overlay rendering" description="The video with lap timer, sectors, map and gauges drawn over your phone footage.">
          <JsonForm url="/api/settings">
            <Field label="Quality" hint="Fast renders quickest with bigger files. High takes longest on the server's CPU.">
              <select name="renderQuality" defaultValue={s.renderQuality} className={inputCls}>
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="high">High</option>
              </select>
            </Field>
            <label className="flex min-h-8 items-center gap-3 text-sm">
              <input type="checkbox" name="autoRender" defaultChecked={s.autoRender} className="size-4 shrink-0 accent-[var(--accent)]" />
              Render the overlay video automatically after each upload
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="keepRawVideo" defaultChecked={s.keepRawVideo} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
              <span>
                Keep the original phone video after rendering
                <span className="mt-0.5 block text-xs text-paper">Needed to re-render after re-timing. About 2 GB per 15 minutes.</span>
              </span>
            </label>
          </JsonForm>
        </Group>

        <Group id="sim" title="Sim racing" description="What the Lapboard Sim companion uploads (unless it's set otherwise on the PC). Telemetry always uploads.">
          <JsonForm url="/api/settings">
            <Field label="Lap video to upload" hint="Best: the session's best valid lap, laps that beat your best on that track and car, and starred laps. The rest stays on the PC for 7 days.">
              <select name="simUpload" defaultValue={s.simUpload} className={inputCls}>
                <option value="best">Best, new PBs and starred laps</option>
                <option value="all">Every lap</option>
                <option value="none">None (telemetry only)</option>
              </select>
            </Field>
          </JsonForm>
        </Group>

        <Group id="devices" title="Devices" description="Phones running the Lapboard app and PCs running the Lapboard Sim companion. Each pairs once with a code and uploads with its own key, which you can revoke here.">
          <DevicesPanel server={publicBase()} initial={listDevices(uid)} verified={me.email_verified_at != null} second={has2fa(uid)} />
        </Group>

        <Group title="Data fields" description="Fields beyond a phone-only log: OBD-II, external GPS, sensors. How each is drawn in the overlay.">
          {channelRows.length ? (
            <ChannelSetup channels={channelRows} />
          ) : (
            <p className="text-sm leading-relaxed text-paper">
              Nothing yet. When a log arrives with fields beyond a phone-only TrackAddict log (RPM, throttle, coolant, boost…), Lapboard asks how to show each
              one in the overlay, once, and the choices appear here.
            </p>
          )}
        </Group>

        <Group id="cars" title="Cars" description="Given to sessions so laps can be compared car to car.">
          <CarsPanel initial={cars} />
        </Group>

        <Group title="Account" description="Your name, email, password, two-step sign-in, passkeys, storage, data export and account deletion.">
          <a className={btnGhost} href="/account">
            Open your account
            <Icon name="arrow-right" size={16} />
          </a>
        </Group>

        <Group title="Export" description="Everything except videos and raw files, as one JSON file.">
          <a className={btnGhost} href="/api/export">
            <Icon name="download" size={16} />
            Export JSON
          </a>
        </Group>
      </div>
    </>
  );
}
