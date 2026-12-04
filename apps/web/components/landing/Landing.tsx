import { btnCls, btnGhost } from "@/components/styles";
import { Icon } from "@/components/ui";
import { PublicFrame, REPO_URL } from "./PublicFrame";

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

/** "/" for signed-out visitors: what Lapboard is, plainly, and the two ways in. */
export function Landing() {
  return (
    <PublicFrame banner>
      <section className="border-b border-line">
        <div className="mx-auto grid max-w-[1180px] gap-x-16 gap-y-10 px-5 pb-16 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:pb-24">
          <div className="min-w-0">
            <p className="label">Free · Android app · Web</p>
            <h1 className="mt-4 font-display text-[44px] font-semibold uppercase leading-[0.95] tracking-[-0.01em] text-balance sm:text-[68px] lg:text-[80px]">
              Lap times, telemetry and overlay video from your phone.
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-muted">
              Lapboard is a logbook for track days, autocross, hill climbs, drag strips and trail drives. Record with your phone, upload, and get your laps,
              sectors, speed traces and a rendered overlay video. It&apos;s free, with every feature, for anyone.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="/signup" className={`${btnCls} min-h-11 px-5 text-[15px]`}>
                Create a free account
              </a>
              <a href="/app" className={`${btnGhost} min-h-11 px-5 text-[15px]`}>
                <Icon name="download" size={17} />
                Get the Android app
              </a>
            </div>
            <p className="mt-4 text-[13px] text-muted">The Android app is in a test on Google Play that anyone can join, or you can install the APK from GitHub. There is no iPhone app.</p>
          </div>

          {/* the timing language, explained: the one graphic on the page */}
          <figure className="self-end">
            <div className="grid grid-cols-[1.1fr_0.8fr_1.3fr_0.9fr] gap-1" aria-hidden>
              <span className="h-14 rounded-[3px] bg-ok" />
              <span className="h-14 rounded-[3px] bg-pb" />
              <span className="h-14 rounded-[3px] bg-slow" />
              <span className="h-14 rounded-[3px] bg-ok" />
            </div>
            <figcaption className="mt-5 grid gap-3 text-[14px]">
              <p className="flex items-baseline gap-3">
                <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-pb" />
                <span>
                  <strong className="font-semibold text-fg">Purple</strong> <span className="text-muted">your best ever through that sector</span>
                </span>
              </p>
              <p className="flex items-baseline gap-3">
                <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-ok" />
                <span>
                  <strong className="font-semibold text-fg">Green</strong> <span className="text-muted">within 3% of your usual time</span>
                </span>
              </p>
              <p className="flex items-baseline gap-3">
                <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-slow" />
                <span>
                  <strong className="font-semibold text-fg">Yellow</strong> <span className="text-muted">slower than usual</span>
                </span>
              </p>
              <p className="text-[13px] leading-relaxed text-muted">Every lap is drawn as a strip like this, on the website and in the overlay video, so you see where the time went at a glance.</p>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="border-b border-line" aria-labelledby="how">
        <div className="mx-auto max-w-[1180px] px-5 py-16 sm:px-8 lg:py-20">
          <h2 id="how" className="label">
            How it works
          </h2>
          <ol className="mt-6 grid border-t border-line-strong md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.n} className={`grid content-start gap-3 border-b border-line py-6 md:border-b-0 md:py-8 ${i > 0 ? "md:border-l md:pl-8" : ""} ${i < 2 ? "md:pr-8" : ""}`}>
                <span className="timing text-[15px] text-accent">{s.n}</span>
                <h3 className="text-[19px] font-semibold">{s.t}</h3>
                <p className="text-[14px] leading-relaxed text-muted">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-b border-line" aria-labelledby="what">
        <div className="mx-auto grid max-w-[1180px] gap-x-16 gap-y-8 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:py-20">
          <div>
            <h2 id="what" className="text-[26px] font-semibold leading-tight">
              What you get
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">The same for every account. No paid tier.</p>
          </div>
          <dl className="grid gap-x-12 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.t} className="border-t border-line py-5">
                <dt className="text-[15px] font-semibold">{f.t}</dt>
                <dd className="mt-1.5 text-[14px] leading-relaxed text-muted">{f.d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="border-b border-line" aria-labelledby="fine">
        <div className="mx-auto grid max-w-[1180px] gap-x-16 gap-y-8 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:py-20">
          <h2 id="fine" className="text-[26px] font-semibold leading-tight">
            The fine print, up front
          </h2>
          <ul className="grid gap-4 text-[14px] leading-relaxed text-muted [&_strong]:font-semibold [&_strong]:text-fg">
            <li>
              <strong>Storage.</strong> 50 GB per account for video. Lap data is kept until you delete it. The original phone video is deleted 4 days after its
              overlay video is ready; the overlay is kept, and your phone keeps its own copy.
            </li>
            <li>
              <strong>Your tracks are private.</strong> There are no public leaderboards. Nobody sees your drives unless you send them a link.
            </li>
            <li>
              <strong>No ads, no trackers.</strong> GPS traces are personal data and are treated that way: see the <a href="/privacy" className="font-medium text-accent hover:underline">privacy notice</a>.
            </li>
            <li>
              <strong>Run your own.</strong> The server and the app are open source; you can host Lapboard yourself from the{" "}
              <a href={REPO_URL} className="font-medium text-accent hover:underline" rel="noopener">
                GitHub repository
              </a>
              .
            </li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="start">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-end justify-between gap-6 px-5 py-16 sm:px-8 lg:py-20">
          <h2 id="start" className="font-display text-[34px] font-semibold uppercase leading-none sm:text-[44px]">
            Next session, keep the data.
          </h2>
          <div className="flex flex-wrap gap-3">
            <a href="/signup" className={`${btnCls} min-h-11 px-5 text-[15px]`}>
              Create a free account
            </a>
            <a href="/app" className={`${btnGhost} min-h-11 px-5 text-[15px]`}>
              Get the Android app
            </a>
          </div>
        </div>
      </section>

      {/* phones: the one main action stays in reach */}
      <div className="sticky bottom-0 z-20 border-t border-line bg-bg/95 px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
        <a href="/signup" className={`${btnCls} min-h-11 w-full text-[15px]`}>
          Create a free account
        </a>
      </div>
    </PublicFrame>
  );
}
