import type { Metadata } from "next";
import { CONTACT_EMAIL } from "@/components/landing/PublicFrame";
import { LegalPage } from "@/components/landing/LegalPage";

export const metadata: Metadata = {
  title: "Delete your account · Lapboard",
  description: "How to delete your Lapboard account and data, or only some of your data.",
  robots: { index: true, follow: true },
};

/** Public (no sign-in): the account deletion page Google Play links to. */
export default function DeleteAccountPage() {
  return (
    <LegalPage
      title="Delete your Lapboard account"
      intro={<p>Lapboard, by Artistech Endeavors, is the lap timing website at lapboard.nullsect0r.dev and its Android app. You can delete your account and everything in it at any time.</p>}
    >
      <h2>How to delete your account</h2>
      <ol>
        <li>
          Sign in at <a href="/login">lapboard.nullsect0r.dev</a>.
        </li>
        <li>
          Open <a href="/account#delete">Account</a> (in the side menu, or under Settings on a phone) and scroll to <strong>Delete account</strong>.
        </li>
        <li>Type your email address, enter your password (and a two-factor code or passkey, if you use one), and confirm.</li>
      </ol>
      <p>
        Can&apos;t sign in? Email <a href={`mailto:${CONTACT_EMAIL}?subject=Delete%20my%20Lapboard%20account`}>{CONTACT_EMAIL}</a> from the address your
        account uses and ask for it to be deleted. The request has to come from that address, so we know it is yours.
      </p>
      <p>Uninstalling the app does not delete your account.</p>

      <h2>What is deleted</h2>
      <p>Everything, immediately and for good. There are no separate backups to restore it from.</p>
      <ul>
        <li>your account: email address, name, password and two-factor settings, passkeys;</li>
        <li>your sessions and telemetry, including GPS traces, laps and sectors;</li>
        <li>your videos: original phone videos and rendered overlay videos;</li>
        <li>your tracks, routes and cars;</li>
        <li>your share links, which stop working at once;</li>
        <li>your paired phones, which are signed out.</li>
      </ul>
      <p>If you want a copy first, download the export on the Account page before you delete.</p>

      <h2>What is kept</h2>
      <p>
        Only a one-way hash of your email address and the time of the deletion, in the security log. The address itself can&apos;t be read back from it.
        Recordings on your phone stay there until you delete them in the app or uninstall it.
      </p>

      <h2 id="data">Delete some data without deleting your account</h2>
      <ul>
        <li>
          <strong>Sessions and videos:</strong> open a session on the website and use <strong>Delete session</strong> or <strong>Delete original video</strong>{" "}
          at the bottom of its page, or delete it in the app.
        </li>
        <li>
          <strong>Share links:</strong> revoke any of them under <a href="/shares">Shared links</a>.
        </li>
        <li>
          <strong>Paired phones:</strong> unpair them on the <a href="/account#phones">Account</a> page.
        </li>
      </ul>
      <p>
        Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. See also the <a href="/privacy">privacy notice</a>.
      </p>
    </LegalPage>
  );
}
