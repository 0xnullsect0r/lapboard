import type { Metadata } from "next";
import { CONTACT_EMAIL } from "@/components/landing/PublicFrame";
import { LegalPage } from "@/components/landing/LegalPage";

export const metadata: Metadata = { title: "Privacy · Lapboard", robots: { index: true, follow: true } };

/** Privacy notice for the website and the Android app (also linked from the Google Play listing). */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy notice" updated="2026-12-04">
      <p>
        Lapboard is a free lap timing service: the website at lapboard.nullsect0r.dev and the Lapboard Android app (published on Google Play as Artistech
        Endeavors). It is run by one person, Ari Cummings, in Oregon, USA (the &quot;operator&quot;, &quot;we&quot;). Contact:{" "}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. This notice says what Lapboard stores about you, why, who else is involved, and for how long.
      </p>

      <h2>GPS traces are personal data</h2>
      <p>
        A recording is a log of where you were, second by second. Even on a race track, the start and end of a drive can show where you live, work or park.
        Lapboard treats every trace, live position and video as personal data. Only you can see them, unless you make a share link.
      </p>

      <h2>What is collected</h2>
      <ul>
        <li>
          <strong>Account:</strong> your email address, an optional name, your password as a one-way hash (argon2id), and, if you turn them on, your two-factor
          secret (encrypted) and passkeys.
        </li>
        <li>
          <strong>Telemetry, including location:</strong> the recordings you upload, from the app or the website. They contain GPS position, speed and G-force
          over time, and any OBD-II or sensor data. Lapboard works out laps, sectors and traces from them. It also stores the track names, timing points,
          routes, car names and notes you enter.
        </li>
        <li>
          <strong>Videos, with audio:</strong> the video your phone records during a session, which includes sound from the phone&apos;s microphone, and the
          overlay video Lapboard renders from it.
        </li>
        <li>
          <strong>Live streams:</strong> when you go live, your position, lap times and video (with audio) pass through the server to the people watching. Positions
          are held in memory during the drive; a short summary (track, times, best lap) is kept for 24 hours after it ends.
        </li>
        <li>
          <strong>Paired phones:</strong> the name of each phone you pair with your account and when it last connected.
        </li>
        <li>
          <strong>Security records:</strong> the IP address and time of your last visit, and a log of sign-ins, failed sign-ins, password and two-factor changes,
          and administrator actions on your account.
        </li>
        <li>
          <strong>Share links:</strong> what each link shows, its options, how many times it was opened and when. Not who opened it.
        </li>
      </ul>
      <p>
        The Android app only records location, video and audio while you are recording or streaming a session, and only uploads to your own account. Recordings
        stay on your phone until you delete them there.
      </p>

      <h2>Why it is used</h2>
      <p>
        Only to run the service for you: to show you your laps and videos, to render overlay videos, to stream live sessions to the people you choose, to keep
        your account secure, and to send you account email. Your data is not sold, rented or used for advertising, and there are no ads.
      </p>

      <h2>Who can see it</h2>
      <ul>
        <li>
          <strong>You.</strong> Everything in your account is private to you by default.
        </li>
        <li>
          <strong>People you share with.</strong> A share link lets anyone who has it see what it covers, without an account. You choose what it includes, can
          hide the first and last 500 m of every drive, can set it to expire, and can revoke it at any time. &quot;Hide the first and last 500 m&quot; does not
          cut the overlay video: leave the video out of a link if it shows a place you want to keep private. A live share link shows your position while you
          drive.
        </li>
        <li>
          <strong>The operator</strong>, who can see account details and, when needed to fix a problem, view an account&apos;s data read-only. Every such view
          is logged.
        </li>
        <li>
          <strong>Anyone the law requires us to disclose data to</strong>, such as under a valid court order. Nobody else.
        </li>
      </ul>

      <h2>Where it is stored, and the services involved</h2>
      <p>
        Lapboard runs on a single server owned and run by the operator in Oregon, USA. There is no cloud hosting provider and no separate off-site backup of
        user data. A few outside services are involved:
      </p>
      <ul>
        <li>
          <strong>Proton Mail</strong> sends Lapboard&apos;s email (through its SMTP service), so it handles your email address and the message.
        </li>
        <li>
          <strong>Esri</strong> serves the satellite map tiles on the website and in the app. Your browser or phone downloads them straight from Esri, which
          sees your IP address and which map tiles are requested, and so roughly which area you are looking at. If you switch a map on the website to the street
          layer, the tiles come from <strong>OpenStreetMap</strong> in the same way. Lapboard does not send these services your recordings.
        </li>
        <li>
          <strong>Navigate mode and the in-car street map</strong> (phone app) use open, OpenStreetMap-based services: map tiles from{" "}
          <strong>OpenFreeMap</strong>, routes from the <strong>FOSSGIS</strong> OSRM server and place search from <strong>OpenStreetMap&apos;s Nominatim</strong>.
          The phone contacts them directly with what each needs: the area shown, the start and end of a route (and your position when it reroutes), and
          what you type in search. They see your IP address; the requests carry the app&apos;s name and version but no account or device details. You can
          point the app at other servers in Settings. The trip itself (start, destination, route) is kept only on your phone and is not uploaded.
        </li>
        <li>
          <strong>GitHub</strong> hosts the app&apos;s APK downloads. If you install the APK, downloading it and the app&apos;s update checks contact GitHub,
          which sees your IP address.
        </li>
        <li>
          <strong>Google Play</strong>, if you install the app from Google Play: Google handles the install and updates under its own privacy policy. Joining
          the testers group on Google Groups is also handled by Google.
        </li>
      </ul>

      <h2>No ads, no analytics, no trackers</h2>
      <p>
        There are no ads, analytics services, tracking pixels or third-party cookies, on the website or in the app. The website&apos;s only cookie is the
        sign-in cookie. Whether you closed the &quot;Get the Android app&quot; banner is remembered in your browser&apos;s local storage and never sent
        anywhere. Fonts and scripts are served by Lapboard itself.
      </p>

      <h2>Email</h2>
      <p>
        Lapboard emails you only about your account: the address check when you sign up, password resets, and notices about security changes (password,
        two-factor, passkeys, email address) and storage running full. No newsletters or marketing.
      </p>

      <h2>How long it is kept</h2>
      <ul>
        <li>
          <strong>Original phone video:</strong> deleted 4 days after its overlay video is rendered, or 14 days after upload if no overlay is rendered. Your phone
          keeps its own copy.
        </li>
        <li>
          <strong>Overlay videos, telemetry, laps, tracks and account data:</strong> kept until you delete them, or delete your account.
        </li>
        <li>
          <strong>Deleting your account</strong> removes everything in it from the server immediately: recordings, videos, tracks, cars, paired phones, share
          links and settings. As there are no separate backups, deleted data is gone for good. The security log keeps only a one-way hash of your email
          address and the time of the deletion, not the address itself.
        </li>
      </ul>

      <h2>Your rights and choices</h2>
      <ul>
        <li>
          <strong>Export:</strong> download your sessions, laps, sectors, tracks and cars, with each session&apos;s original log, from your{" "}
          <a href="/account">account page</a>.
        </li>
        <li>
          <strong>Delete:</strong> delete single sessions or videos, revoke share links, unpair phones, or delete your whole account. See{" "}
          <a href="/delete-account">how to delete your account or data</a>.
        </li>
        <li>
          <strong>Ask:</strong> email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> to ask what is stored about you, to have it corrected or deleted,
          or with any other privacy question.
        </li>
      </ul>

      <h2>Age</h2>
      <p>Lapboard is for adults. You must be 18 or older to use it, and it does not knowingly collect data from anyone younger.</p>

      <h2>Changes</h2>
      <p>
        If this notice changes, the date at the top changes too.
      </p>
    </LegalPage>
  );
}
