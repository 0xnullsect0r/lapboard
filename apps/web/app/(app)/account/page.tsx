import type { Metadata } from "next";
import { Field, JsonForm } from "@/components/forms";
import { btnGhost, inputCls } from "@/components/styles";
import { Group, Icon, PageHead } from "@/components/ui";
import { storageUsed } from "@/lib/account";
import { getSettings } from "@/lib/db";
import { fmtBytes, fmtDate } from "@/lib/format";
import { has2fa, recoveryLeft, totpEnabled } from "@/lib/mfa";
import { listPasskeys } from "@/lib/passkeys";
import { pageUser } from "@/lib/session";
import { listDevices } from "@/lib/tokens";
import { DevicesPanel } from "../settings/panels";
import { DeletePanel, EmailForm, PasskeysPanel, PasswordForm, RecoveryPanel, SignOutEverywhere, TotpPanel } from "./panels";
import { publicBase } from "@/lib/mail";

export const metadata: Metadata = { title: "Account · Lapboard" };

export default async function AccountPage() {
  const me = await pageUser();
  const uid = me.id;
  const tz = getSettings(uid).timezone;
  const totp = totpEnabled(uid);
  const passkeys = listPasskeys(uid);
  const twoStep = has2fa(uid);
  const st = storageUsed(uid);
  const pct = st.quota > 0 ? Math.min(100, (st.used / st.quota) * 100) : 0;

  return (
    <>
      <PageHead title="Account" meta={`${me.email} · member since ${fmtDate(me.created_at, tz)}`} />
      <div className="max-w-5xl">
        <Group title="Name" description="Shown on your account and on things you share.">
          <JsonForm url="/api/account/profile">
            <div className="max-w-md">
              <Field label="Your name">
                <input name="name" defaultValue={me.name} maxLength={80} autoComplete="name" className={inputCls} />
              </Field>
            </div>
          </JsonForm>
        </Group>

        <Group title="Email" description="You sign in with it, and account mail goes there. A new address has to be confirmed from its inbox before it takes over.">
          <EmailForm email={me.email} />
        </Group>

        <Group title="Password" description="Changing it signs out every other browser. We'll send a notice to your email.">
          <PasswordForm email={me.email} />
        </Group>

        <Group
          id="two-step"
          title="Two-step sign-in"
          description="After your password, Lapboard also asks for a code from an authenticator app or a passkey, so a leaked password alone isn't enough."
        >
          <div className="grid gap-8">
            <TotpPanel enabled={totp} second={passkeys.length > 0} verified={me.email_verified_at != null} />
            <RecoveryPanel active={twoStep} left={recoveryLeft(uid)} />
          </div>
        </Group>

        <Group
          id="passkeys"
          title="Passkeys"
          description="Sign in with your phone's or computer's screen lock, or a security key, instead of typing a password. With a passkey added, a password sign-in also asks for it."
        >
          <PasskeysPanel initial={passkeys} tz={tz} second={twoStep} verified={me.email_verified_at != null} />
        </Group>

        <Group id="phones" title="Paired phones" description="Phones running the Lapboard app. Each uploads with its own key, which you can revoke here.">
          <DevicesPanel server={publicBase()} initial={listDevices(uid)} verified={me.email_verified_at != null} second={twoStep} />
        </Group>

        <Group title="Storage" description="Videos and logs count toward your storage. Once it is full, logs still upload for another 1 GB; videos stop.">
          <div className="grid max-w-md gap-3">
            <div className="flex items-baseline justify-between text-sm">
              <span className="timing text-lg">{fmtBytes(st.used)}</span>
              <span className="text-paper">of {fmtBytes(st.quota)}</span>
            </div>
            <div className="h-2 overflow-hidden bg-ink-3" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Storage used">
              <div className={`h-full ${pct >= 90 ? "bg-danger" : "bg-bone"}`} style={{ width: `${pct}%` }} />
            </div>
            <dl className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <dt className="text-paper">Original videos</dt>
                <dd className="timing mt-0.5 text-sm">{fmtBytes(st.rawVideo)}</dd>
              </div>
              <div>
                <dt className="text-paper">Overlay videos</dt>
                <dd className="timing mt-0.5 text-sm">{fmtBytes(st.overlays)}</dd>
              </div>
              <div>
                <dt className="text-paper">Logs and other</dt>
                <dd className="timing mt-0.5 text-sm">{fmtBytes(st.telemetry)}</dd>
              </div>
            </dl>
          </div>
        </Group>

        <Group title="Signed-in browsers" description="Signs out every browser, this one included, and unpairs every phone (pair them again afterwards).">
          <SignOutEverywhere />
        </Group>

        <Group title="Export your data" description="A zip with your sessions, laps, sectors, tracks and cars as JSON, and each session's original CSV log. Videos aren't included.">
          <a className={btnGhost} href="/api/account/export">
            <Icon name="download" size={16} />
            Download zip
          </a>
        </Group>

        <Group id="delete" title="Delete account" description="Deletes everything: sessions, videos, tracks, cars, share links and paired phones. This can't be undone.">
          <DeletePanel email={me.email} totp={totp} passkeys={passkeys.length > 0} />
        </Group>
      </div>
    </>
  );
}
