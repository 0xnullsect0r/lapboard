import type { Metadata } from "next";
import { APK_URL, PLAY_LISTING_URL, PLAY_OPT_IN_URL, TESTERS_GROUP_URL } from "@/components/landing/PublicFrame";
import { ActionBox, Section } from "@/vendor/brand/components/parts";
import { TesterForm } from "@/vendor/brand/components/tester-form";
import { btnGhost } from "@/components/styles";
import { Icon } from "@/components/ui";

export const metadata: Metadata = {
  title: "Get the Lapboard app",
  description: "The Lapboard Android app is in a closed test on Google Play that anyone can join in three steps, or install the APK directly.",
  robots: { index: true, follow: true },
};

const STEPS: { n: string; t: string; d: React.ReactNode; href: string; cta: string }[] = [
  {
    n: "01",
    t: "Join the testers group",
    d: (
      <>
        Open the Lapboard testers group on Google Groups and press <strong>Join group</strong>. Use the Google account that
        is signed in on your phone&apos;s Play Store.
      </>
    ),
    href: TESTERS_GROUP_URL,
    cta: "Open the testers group",
  },
  {
    n: "02",
    t: "Become a tester",
    d: (
      <>
        On Google Play&apos;s testing page, press <strong>Become a tester</strong>. It can take a few minutes after joining
        the group before Google lets you in: if it says the app isn&apos;t available, wait a little and try again.
      </>
    ),
    href: PLAY_OPT_IN_URL,
    cta: "Become a tester",
  },
  {
    n: "03",
    t: "Install from Google Play",
    d: <>Install Lapboard from its Play Store page like any other app. It updates through Google Play from then on.</>,
    href: PLAY_LISTING_URL,
    cta: "Open in Google Play",
  },
];

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "Why a closed test?",
    a: (
      <>
        Google requires a new developer&apos;s app to be tested by at least 12 people for 14 days before it can be released publicly on Google Play. Joining
        helps get Lapboard there. If you can, please keep the app installed for 14 days.
      </>
    ),
  },
  { q: "Does it cost anything?", a: <>No. The app and the Lapboard service are free, with every feature, and there are no ads.</> },
  {
    q: "Do I need an account?",
    a: (
      <>
        Yes, a free Lapboard account: the app uploads your sessions to it. <a href="/signup" className="link">Create one</a>{" "}
        here or in the app.
      </>
    ),
  },
  { q: "Is there an iPhone app?", a: <>No. Lapboard is Android only. On an iPhone you can still upload TrackAddict recordings on the website.</> },
  {
    q: "Is my data private?",
    a: (
      <>
        Your sessions are only visible to you unless you make a share link. See the{" "}
        <a href="/privacy" className="link">
          privacy notice
        </a>
        .
      </>
    ),
  },
];

/** /app (public): how to get the Android app while it is in Google Play's closed test. */
export default function AppPage() {
  return (
    <>
      <section className="wrap pt-12 sm:pt-20">
        <ul className="facts">
          <li>Android</li>
          <li>Closed test on Google Play</li>
          <li>Free</li>
        </ul>
        <h1 className="h1 mt-5 max-w-4xl text-balance">Get the Lapboard app</h1>
        <p className="reading mt-6 text-[17px] leading-relaxed text-paper">
          The Lapboard Android app is in a closed test on Google Play. Anyone can join: sign up below, or take the three steps yourself. It takes a couple
          of minutes, and you get the same app and updates as everyone else.
        </p>
      </section>

      <Section label="Sign up for the test" id="sign-up">
        <div className="grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
          <TesterForm project="lapboard" projectName="Lapboard" platforms={["android"]} action="/api/testers" />
          <p className="max-w-md text-[15px] leading-relaxed text-paper">
            Leave your email and confirm it from the mail you get; the invite with the Google Play link follows. Rather do it yourself? The three steps
            below work too.
          </p>
        </div>
      </Section>

      <Section label="Or join in three steps" id="steps">
        <ol className="rows">
          {STEPS.map((s) => (
            <li key={s.n} className="row">
              <span className="row__num">{s.n}</span>
              <h3 className="row__name">{s.t}</h3>
              <div className="row__text grid gap-4">
                <p>{s.d}</p>
                <a href={s.href} className={`${btnGhost} justify-self-start`} rel="noopener">
                  {s.cta}
                  <Icon name="arrow-right" size={16} />
                </a>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section label="Or install the APK directly" id="apk">
        <ActionBox
          title="The APK from GitHub"
          text={
            <>
              No Google Play needed: download the latest APK from the project&apos;s GitHub releases and open it on your phone (Android will ask you to allow
              installs from your browser). The app checks for new versions and updates itself. If you switch between the APK and the Google Play version
              later, Android may ask you to uninstall the other one first. Your sessions are kept on the server, so you only need to sign in again.
            </>
          }
        >
          <a href={APK_URL} className={btnGhost} rel="noopener">
            <Icon name="download" size={17} />
            Download the APK
          </a>
        </ActionBox>
      </Section>

      <Section label="Questions" id="faq">
        <dl className="reading grid">
          {FAQ.map((f) => (
            <div key={f.q} className="border-t border-line py-5">
              <dt className="h3">{f.q}</dt>
              <dd className="mt-2 text-[16px] leading-relaxed text-paper">{f.a}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
