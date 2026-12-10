import { btnCls, btnGhost } from "@/components/styles";
import { Icon } from "@/components/ui";
import { ActionBox, NumberedRows, Section, SpecTable } from "@/vendor/brand/components/parts";
import { REPO_URL } from "./PublicFrame";

const STEPS = [
  {
    n: "01",
    t: "Record",
    d: "Drive with the Lapboard app on an Android phone, or keep using TrackAddict and let the app pick up its recordings. A phone on a mount is enough; an OBD-II adapter adds engine data.",
  },
  {
    n: "02",
    t: "Upload",
    d: "One tap, or automatically on Wi-Fi. Uploads resume where they stopped. You can also drop the CSV and video on the website.",
  },
  {
    n: "03",
    t: "Read it back",
    d: "Laps and sectors are worked out on the server, the overlay video is rendered, and the session joins your history for that track.",
  },
];

const FEATURES: { t: string; d: string }[] = [
  { t: "Lap and sector times", d: "Every lap as a timing strip. Purple is a personal best, green is your usual pace, yellow is slower. Theoretical best from your best sectors." },
  { t: "Overlay video", d: "Speed, G-force, track map, lap timer and sectors drawn over your phone's video, rendered for every session that has one." },
  { t: "Speed map and corners", d: "Your line on satellite imagery, coloured by speed or braking, with each corner's entry, minimum and exit speed, and a replay." },
  { t: "Compare laps", d: "Speed and time gained by distance, against any lap of the session or your personal best on that track." },
  { t: "Live", d: "Stream position, lap times and video from the car while you drive. Friends watch in a browser, no account needed." },
  { t: "Share links", d: "A lap, a session, a track or everything, read-only. Hide the first and last 500 m so home stays off the map. Revoke any time." },
];

const PLATFORMS: [string, string, string][] = [
  ["Android", "The Lapboard app: records, times laps live, uploads", "Closed test on Google Play (anyone can join) or the APK from GitHub"],
  ["Web", "Board, sessions, speed maps, compare, uploads, live view", "Any current browser"],
  ["iPhone", "No app. Upload TrackAddict recordings on the website", "Any current browser"],
];

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "How much storage do I get?",
    a: (
      <>
        50 GB per account for video. Lap data is kept until you delete it. The original phone video is deleted 4 days after its overlay video is ready; the
        overlay is kept, and your phone keeps its own copy.
      </>
    ),
  },
  { q: "Who can see my tracks?", a: <>Nobody but you. There are no public leaderboards; nobody sees your drives unless you send them a link.</> },
  {
    q: "Are there ads or trackers?",
    a: (
      <>
        No. GPS traces are personal data and are treated that way: see the{" "}
        <a href="/privacy" className="link">
          privacy notice
        </a>
        .
      </>
    ),
  },
  {
    q: "Can I run my own?",
    a: (
      <>
        Yes. The server and the app are open source (AGPL-3.0); you can host Lapboard yourself from the{" "}
        <a href={REPO_URL} className="link" rel="noopener">
          GitHub repository
        </a>
        .
      </>
    ),
  },
];

/** The timing language, explained: the one graphic on the page, a lap drawn as a timing strip. */
function StripArt() {
  const cells: [string, string, string, string][] = [
    ["S1", "25.2", "bg-data-usual", "1.1fr"],
    ["S2", "22.5", "bg-data-best", "0.8fr"],
    ["S3", "26.9", "bg-data-slow", "1.3fr"],
    ["S4", "18.4", "bg-data-usual", "0.9fr"],
  ];
  return (
    <figure className="cell bg-ink-2 p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-4">
        <span className="label">Lap 3</span>
        <span className="timing text-[28px] leading-none sm:text-[34px]">1:33.0</span>
      </div>
      <div className="mt-5 grid gap-1" style={{ gridTemplateColumns: cells.map((c) => c[3]).join(" ") }} aria-hidden>
        {cells.map(([n, t, bg]) => (
          <span key={n} className={`flex h-12 items-end justify-between px-2 pb-1.5 font-mono text-[11px] font-semibold text-ink ${bg}`}>
            <span>{n}</span>
            <span className="tnum">{t}</span>
          </span>
        ))}
      </div>
      <figcaption className="mt-5 grid gap-2 text-[14px]">
        <p className="flex items-baseline gap-3">
          <span aria-hidden className="size-2.5 shrink-0 bg-data-best" />
          <span>
            <strong>Purple</strong> <span className="text-paper">your best ever through that sector</span>
          </span>
        </p>
        <p className="flex items-baseline gap-3">
          <span aria-hidden className="size-2.5 shrink-0 bg-data-usual" />
          <span>
            <strong>Green</strong> <span className="text-paper">within 3% of your usual time</span>
          </span>
        </p>
        <p className="flex items-baseline gap-3">
          <span aria-hidden className="size-2.5 shrink-0 bg-data-slow" />
          <span>
            <strong>Yellow</strong> <span className="text-paper">slower than usual</span>
          </span>
        </p>
      </figcaption>
    </figure>
  );
}

/** "/" for signed-out visitors: what Lapboard is, plainly, and the two ways in. */
export function Landing() {
  return (
    <>
      <section className="wrap grid gap-x-16 gap-y-10 pb-4 pt-12 sm:pt-20 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end">
        <div className="min-w-0">
          <ul className="facts">
            <li>Free</li>
            <li>Android app</li>
            <li>Web</li>
            <li>AGPL-3.0</li>
          </ul>
          <h1 className="h1 mt-5">Lapboard</h1>
          <p className="mt-5 max-w-xl font-mono text-[19px] font-medium leading-snug text-bone sm:text-[22px]">
            Lap times, telemetry and overlay video from your phone.
          </p>
          <div className="actions mt-8">
            <a href="/signup" className={btnCls}>
              Create a free account
            </a>
            <a href="/app" className={btnGhost}>
              <Icon name="download" size={17} />
              Get the Android app
            </a>
          </div>
          <p className="mt-4 text-sm text-label">The Android app is in a test on Google Play that anyone can join, or you can install the APK from GitHub.</p>
        </div>
        <StripArt />
      </section>

      <Section label="What it is" id="what">
        <div className="reading grid gap-4 text-[17px] leading-relaxed text-paper">
          <p>
            Lapboard is a logbook for track days, autocross, hill climbs, drag strips and trail drives. Record with your phone, upload, and get your laps,
            sectors, speed traces and a rendered overlay video.
          </p>
          <p>
            It&apos;s free, with every feature, for anyone. Every lap is drawn as a timing strip, on the website and in the overlay video, so you see where
            the time went at a glance.
          </p>
        </div>
      </Section>

      <Section label="How it works" id="how">
        <NumberedRows items={STEPS.map((s) => ({ name: s.t, text: s.d }))} />
      </Section>

      <Section label="What you get" id="features">
        <NumberedRows items={FEATURES.map((f) => ({ name: f.t, text: f.d }))} />
      </Section>

      <section className="wrap section">
        <ActionBox title="Next session, keep the data." text="The same for every account. No paid tier.">
          <a href="/signup" className={btnCls}>
            Create a free account
          </a>
          <a href="/app" className={btnGhost}>
            Get the Android app
          </a>
        </ActionBox>
      </section>

      <Section label="Platforms" id="platforms">
        <SpecTable caption="Where Lapboard runs" head={["Platform", "What you get", "How"]} rows={PLATFORMS} />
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

      {/* phones: the one main action stays in reach */}
      <div className="sticky bottom-0 z-20 mt-16 border-t border-edge bg-ink px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:hidden">
        <a href="/signup" className={`${btnCls} w-full`}>
          Create a free account
        </a>
      </div>
    </>
  );
}
