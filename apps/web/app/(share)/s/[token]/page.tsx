import type { Metadata } from "next";
import { LiveWatch, ShareLive } from "@/components/share/ShareLive";
import { ShareLapCard, ShareProfileView, ShareSessionView, ShareTrackView } from "@/components/share/ShareViews";
import { Empty, PageHead } from "@/components/ui";
import { SimCompareView } from "@/components/sim/SimCompareView";
import { simCompareData } from "@/lib/sim-compare-data";
import { getSessionRow, sessionLaps } from "@/lib/data";
import { fmtDateTime } from "@/lib/format";
import { publicUrl } from "@/lib/mail";
import { liveSnapshot } from "@/lib/live";
import { fmtLap } from "@/lib/sectors";
import { ownerSettings, pageShare, shareBase } from "@/lib/share-page";
import { lastDrive, liveTarget, noteView, splitLap, targetSession, type Share } from "@/lib/shares";

type Props = { params: Promise<{ token: string }> };

/** Title and preview (lap and session links get an OG image). Nothing that isn't on the page. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const sh = await pageShare(token);
  const base = { robots: { index: false, follow: false }, metadataBase: new URL(publicUrl()) } satisfies Metadata;
  const sid = targetSession(sh);
  const row = sid ? getSessionRow(sh.user_id, sid) : undefined;
  if (sh.kind === "lap" && row) {
    const p = splitLap(sh.target)!;
    const lap = sessionLaps(sh.user_id, p.sid).find((l) => l.num === p.lap);
    const title = `${fmtLap(lap?.time_s)} · Lap ${p.lap}${row.track ? ` at ${row.track}` : ""}`;
    return { ...base, title, openGraph: { title, siteName: "Lapboard", images: [{ url: `${shareBase(token)}/og.png`, width: 1200, height: 630 }] }, twitter: { card: "summary_large_image" } };
  }
  if (sh.kind === "session" && row) {
    const title = `${row.title}${row.track ? ` · ${row.track}` : ""}`;
    return { ...base, title: `${title} · Lapboard`, openGraph: { title, siteName: "Lapboard", images: [{ url: `${shareBase(token)}/og.png`, width: 1200, height: 630 }] }, twitter: { card: "summary_large_image" } };
  }
  const titles: Record<string, string> = { track: "Track", profile: "Logbook", live: "Live drive", live_always: "Live", simcompare: "Sim vs real" };
  return { ...base, title: `${titles[sh.kind] ?? "Shared"} · Lapboard` };
}

function LiveLink({ sh, token }: { sh: Share; token: string }) {
  const s = ownerSettings(sh);
  const id = liveTarget(sh);
  const snap = id ? liveSnapshot(id) : null;
  if (!id || !snap) {
    if (sh.kind === "live") {
      return (
        <>
          <PageHead title="This drive is over" />
          <div className="max-w-2xl">
            <Empty>A live link shows its drive while it runs and for 24 hours after. This one has finished.</Empty>
          </div>
        </>
      );
    }
    const last = lastDrive(sh.user_id);
    return (
      <>
        <LiveWatch token={token} current={null} />
        <PageHead eyebrow="Live" title="Not live right now" />
        <div className="max-w-2xl">
          <Empty>
            {last ? `Last drive was ${fmtDateTime(last.at, s.timezone)}${last.track ? ` at ${last.track}` : ""}. ` : ""}
            Keep this page open: it switches to the live view by itself when the next drive starts.
          </Empty>
        </div>
      </>
    );
  }
  return (
    <ShareLive
      token={token}
      liveId={id}
      video={sh.options.video}
      units={s.units}
      tz={s.timezone}
      meta={{ trackName: snap.trackName, mode: snap.mode, startedAt: snap.startedAt }}
      always={sh.kind === "live_always"}
    />
  );
}

/** A sim vs real comparison (docs/spec/sim.md): the owner's two laps, read-only. */
function ShareSimCompare({ sh }: { sh: Share }) {
  const s = ownerSettings(sh);
  const [a, b] = sh.target.split("|");
  const data = simCompareData(sh.user_id, { sim: a, real: b, shared: true });
  if ("error" in data) {
    return (
      <>
        <PageHead title="Sim vs real" />
        <div className="max-w-2xl">
          <Empty>This comparison is no longer available.</Empty>
        </div>
      </>
    );
  }
  return (
    <>
      <PageHead eyebrow="Sim vs real" title={data.track} meta={`Sim lap ${fmtLap(data.sim.time)} against real lap ${fmtLap(data.real.time)}`} />
      <SimCompareView data={data} units={s.units} />
    </>
  );
}

/** /s/<token>: whatever the link covers, read-only. */
export default async function SharePage({ params }: Props) {
  const { token } = await params;
  const sh = await pageShare(token);
  noteView(sh);
  const base = shareBase(token);
  switch (sh.kind) {
    case "lap":
      return <ShareLapCard sh={sh} token={token} />;
    case "session":
      return <ShareSessionView sh={sh} token={token} sid={sh.target} />;
    case "track":
      return <ShareTrackView sh={sh} trackId={Number(sh.target)} base={base} />;
    case "profile":
      return <ShareProfileView sh={sh} base={base} />;
    case "live":
    case "live_always":
      return <LiveLink sh={sh} token={token} />;
    case "simcompare":
      return <ShareSimCompare sh={sh} />;
  }
}
