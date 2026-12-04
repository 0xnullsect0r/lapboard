import type { Metadata } from "next";
import { CONTACT_EMAIL } from "@/components/landing/PublicFrame";
import { LegalPage } from "@/components/landing/LegalPage";

export const metadata: Metadata = { title: "Terms · Lapboard", robots: { index: true, follow: true } };

/** Terms of use for the website and the Android app. */
export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="2026-12-04">
      <p>
        Lapboard (the website at lapboard.nullsect0r.dev and the Lapboard Android app, published on Google Play as Artistech Endeavors) is a free service run
        by Ari Cummings in Oregon, USA (the &quot;operator&quot;, &quot;we&quot;). Contact: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. By
        creating an account or using the app you agree to these terms. The <a href="/privacy">privacy notice</a> explains what happens to your data.
      </p>

      <h2>The service</h2>
      <ul>
        <li>Lapboard stores and analyses the recordings you upload and renders overlay videos from them. It is free, and every account gets every feature.</li>
        <li>Storage is limited to 50 GB of video per account (this may change), and original phone videos are deleted 4 days after their overlay is rendered.</li>
        <li>The operator may change or end the service. If it is going to close, accounts will be told by email at least 30 days ahead so you can download your data.</li>
      </ul>

      <h2>No warranty</h2>
      <p>
        Lapboard is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind, express or implied, including that it is
        available, error-free, secure, fit for a particular purpose, or that lap times, speeds and other numbers are accurate. Keep your own copies of anything
        that matters to you (the app keeps its recordings on your phone). Lap times from Lapboard are not official timing.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the fullest extent the law allows, the operator is not liable for any indirect, incidental, special or consequential damages, or for lost data,
        lost profits, damage to vehicles or property, or injury, arising from your use of Lapboard.
      </p>

      <h2>Who can use it</h2>
      <ul>
        <li>You must be 18 or older.</li>
        <li>One person per account. Keep your password to yourself; turning on two-factor sign-in is a good idea. You are responsible for what happens under your account.</li>
      </ul>

      <h2>Driving safely and lawfully</h2>
      <ul>
        <li>
          <strong>You are responsible for driving safely and within the law.</strong> Lapboard is meant for race tracks, closed courses and other places where
          the way you are driving is allowed. On public roads, obey traffic law.
        </li>
        <li>
          <strong>Don&apos;t let the app distract you while driving.</strong> Set it up and mount the phone before you set off; don&apos;t handle the phone or
          read the screen while the car is moving. If you need to change something, stop safely first.
        </li>
        <li>Follow the rules of the track or event you are at, including any rules about cameras and live streaming.</li>
      </ul>

      <h2>Your content</h2>
      <ul>
        <li>
          What you upload stays yours. You let Lapboard store and process it, and show it to you and to the people you send share links to, only to run the
          service.
        </li>
        <li>Only upload recordings and video you have the right to. Don&apos;t share video or audio of other people without their consent.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>Don&apos;t:</p>
      <ul>
        <li>use Lapboard to break the law, or to stalk, harass or track other people;</li>
        <li>upload content that is illegal, or that you have no right to share;</li>
        <li>try to get into other accounts, attack or overload the service, get around its limits, or upload malware;</li>
        <li>use automated tools to scrape the service, or resell it.</li>
      </ul>

      <h2>Suspension and ending your account</h2>
      <p>
        You can delete your account at any time (see <a href="/delete-account">how</a>). The operator may suspend or delete accounts that break these terms,
        are abusive, or put the service or other users at risk, and will say why by email unless the law forbids it.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of the State of Oregon, USA, without regard to its conflict-of-law rules. Any dispute will be handled by the
        state or federal courts in Oregon, except where the law where you live gives you a right to bring it there.
      </p>

      <h2>Changes</h2>
      <p>If these terms change, the date at the top changes too. Continuing to use Lapboard after a change means you accept the new terms.</p>
    </LegalPage>
  );
}
