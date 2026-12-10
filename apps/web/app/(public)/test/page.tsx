import type { Metadata } from "next";
import { PLAY_OPT_IN_URL, TESTERS_GROUP_URL } from "@/components/landing/PublicFrame";
import { TesterForm } from "@/vendor/brand/components/tester-form";
import { Section } from "@/vendor/brand/components/parts";

export const metadata: Metadata = {
  title: "Join the Lapboard test",
  description: "Sign up for the closed test of the Lapboard Android app on Google Play: leave your email, confirm it, and you get the invite.",
  robots: { index: true, follow: true },
};

/** /test (public): the closed-test sign-up (the shared tester system), with the manual route as a fallback. */
export default function TestPage() {
  return (
    <>
      <section className="wrap pt-12 sm:pt-20">
        <ul className="facts">
          <li>Android</li>
          <li>Closed test on Google Play</li>
          <li>Free</li>
        </ul>
        <h1 className="h1 mt-5 max-w-4xl text-balance">Join the Lapboard test</h1>
        <p className="reading mt-6 text-[17px] leading-relaxed text-paper">
          Google requires a new developer&apos;s app to be tested by at least 12 people for 14 days before it can be on Google Play for everyone. Leave
          your email, confirm it from the mail you get, and the invite with the Play link follows. If you can, keep the app installed for 14 days.
        </p>
      </section>

      <Section label="Sign up" id="sign-up">
        <TesterForm project="lapboard" projectName="Lapboard" platforms={["android"]} action="/api/testers" />
      </Section>

      <Section label="Or join by hand" id="by-hand">
        <div className="reading grid gap-3 text-[16px] leading-relaxed text-paper">
          <p>
            Join the{" "}
            <a className="link" href={TESTERS_GROUP_URL} rel="noopener">
              Lapboard testers group
            </a>{" "}
            with the Google account on your phone, then press Become a tester on{" "}
            <a className="link" href={PLAY_OPT_IN_URL} rel="noopener">
              Google Play&apos;s testing page
            </a>
            . The <a className="link" href="/app">app page</a> has every step and the APK.
          </p>
        </div>
      </Section>
    </>
  );
}
