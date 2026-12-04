import type { Metadata } from "next";
import { LegalPage } from "@/components/landing/LegalPage";

export const metadata: Metadata = { title: "Terms · Lapboard", robots: { index: true, follow: true } };

/** Draft terms of use (docs/spec/accounts.md: drafts for the owner's review). */
export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="December 4, 2026">
      <p>
        Lapboard is a free service run by one person (the &quot;operator&quot;, contact: <strong>[operator&apos;s contact address, to be filled in]</strong>). By
        making an account you agree to these terms.
      </p>

      <h2>The service</h2>
      <ul>
        <li>Lapboard stores and analyses the recordings you upload and renders overlay videos from them. Every account gets every feature, free.</li>
        <li>
          It is provided as is, without any guarantee that it is available, error-free or that lap times are accurate. Don&apos;t rely on it for anything
          where a wrong number or a lost file would cost you: keep your own copies (the phone app keeps its recordings).
        </li>
        <li>Storage is limited to 50 GB of video per account (the operator may change this), and original phone videos are deleted 4 days after their overlay is ready.</li>
        <li>The operator may change or end the service. If it is going to close, accounts will be told by email at least 30 days ahead so you can download your data.</li>
      </ul>

      <h2>Your account</h2>
      <ul>
        <li>One person per account. Keep your password to yourself; turning on two-factor sign-in is a good idea.</li>
        <li>You must be old enough to agree to these terms where you live, and at least 16.</li>
      </ul>

      <h2>Your content</h2>
      <ul>
        <li>
          What you upload stays yours. You let Lapboard store, process and show it to you, and to the people you send share links to, only to run the
          service.
        </li>
        <li>Only upload recordings and video you have the right to, and don&apos;t share links to video of other people without their consent.</li>
      </ul>

      <h2>Safety and the law</h2>
      <ul>
        <li>
          Lapboard is meant for closed courses, track days and other places where driving fast is allowed. Obey traffic law on public roads, and don&apos;t
          handle the phone while driving.
        </li>
        <li>Don&apos;t use the service to break the law, to attack it or other users, or to upload malware.</li>
      </ul>

      <h2>Ending an account</h2>
      <p>
        You can delete your account at any time. The operator may disable an account that breaks these terms or puts the service at risk, and will say why
        by email unless the law forbids it.
      </p>

      <h2>Liability</h2>
      <p>
        <strong>[Limitation of liability and governing law, to be filled in by the operator.]</strong>
      </p>
    </LegalPage>
  );
}
