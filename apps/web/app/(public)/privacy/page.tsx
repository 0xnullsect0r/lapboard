import type { Metadata } from "next";
import { LegalPage } from "@/components/landing/LegalPage";

export const metadata: Metadata = { title: "Privacy · Lapboard", robots: { index: true, follow: true } };

/** Draft privacy notice (docs/spec/accounts.md: drafts for the owner's review). */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy notice" updated="December 4, 2026">
      <p>
        Lapboard is a free service at lapboard.nullsect0r.dev run by one person (the &quot;operator&quot;, contact: <strong>[operator&apos;s contact address, to be filled in]</strong>).
        This notice says what Lapboard stores about you, why, and for how long.
      </p>

      <h2>GPS traces are personal data</h2>
      <p>
        A recording is a log of where you were, second by second. Even on a race track, the start and end of a drive often show where you live, work or park.
        Lapboard treats every trace, live position and video as personal data: only you can see them, unless you make a share link.
      </p>

      <h2>What is stored</h2>
      <ul>
        <li>
          <strong>Account:</strong> your email address, an optional name, your password as a one-way hash (argon2id), and, if you turn them on, your two-factor
          secret (encrypted) and passkeys.
        </li>
        <li>
          <strong>Recordings:</strong> the telemetry files you upload (GPS, speed, G-force, and any OBD-II or sensor data), the laps, sectors and traces worked out
          from them, your phone&apos;s video, and the overlay video rendered from it. Track names, timing points, routes, car names and notes you enter.
        </li>
        <li>
          <strong>Live sessions:</strong> while you stream, your position, lap state and video pass through the server to anyone watching. Positions are kept in
          memory for the drive; a short summary (track, times, best lap) is kept for 24 hours after it ends.
        </li>
        <li>
          <strong>Phones:</strong> the name of each paired phone and when it last connected.
        </li>
        <li>
          <strong>Security records:</strong> the IP address and time of your last visit, and a log of sign-ins, failed sign-ins, password and two-factor changes,
          and administrator actions on your account.
        </li>
        <li>
          <strong>Share links:</strong> what each link shows, its options, how many times it was opened and when it was last opened. Not who opened it.
        </li>
      </ul>

      <h2>How long it is kept</h2>
      <ul>
        <li>
          <strong>Original phone video:</strong> deleted 4 days after its overlay video is ready, or 14 days after upload if no overlay could be made. Your phone
          keeps its own copy.
        </li>
        <li>
          <strong>Overlay videos, telemetry, laps and traces:</strong> kept until you delete the session or your account.
        </li>
        <li>
          <strong>Deleting your account</strong> removes your recordings, videos, tracks, cars, phones, share links and settings from the server. The security log
          keeps a one-way hash of your email address and the time of the deletion, not the address itself. Backups of the database roll over within{" "}
          <strong>[backup period, to be filled in]</strong>.
        </li>
      </ul>

      <h2>Email</h2>
      <p>
        Lapboard sends email only about your account: the address check when you sign up, password resets, and notices about security changes (password,
        two-factor, passkeys, email address) and storage running full. No newsletters or marketing. Mail is sent through Proton Mail&apos;s SMTP service.
      </p>

      <h2>No trackers</h2>
      <p>
        There are no ads, analytics services, tracking pixels or third-party cookies. The only cookie is the sign-in cookie. Fonts and scripts are served from
        Lapboard itself. When you open a map, your browser loads map tiles from Esri (satellite imagery) or OpenStreetMap, which see your IP address like any
        website you visit; Lapboard doesn&apos;t send them your data.
      </p>

      <h2>Sharing</h2>
      <p>
        A share link lets anyone who has it see what it covers, without an account. You choose what it includes, can hide the first and last 500 m of every
        drive, can set it to expire, and can revoke it at any time under Shared links. The overlay video is not trimmed by &quot;hide the first and last 500
        m&quot;: leave the video out of a link if it shows a place you want to keep private.
      </p>

      <h2>Who else sees your data</h2>
      <p>
        No one, except: people you send a share link to; the operator, who can see account details and, when needed to fix a problem, view an account&apos;s
        data read-only (every such view is logged); and the hosting provider of the server, <strong>[provider and country, to be filled in]</strong>. Your data
        is not sold or given to anyone else, unless the law requires it.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>Download everything you uploaded from your account page, delete single sessions, or delete the whole account.</li>
        <li>Ask the operator what is stored about you, or to correct it, at the contact address above.</li>
      </ul>
    </LegalPage>
  );
}
