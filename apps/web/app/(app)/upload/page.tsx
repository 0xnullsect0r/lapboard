import { PageHead, Panel } from "@/components/ui";
import { listTracks } from "@/lib/data";
import { pageUser } from "@/lib/session";
import { Uploader } from "./Uploader";

export default async function UploadPage() {
  const uid = (await pageUser()).id;
  const step = (n: number, body: React.ReactNode) => (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3">
      <span aria-hidden className="timing grid size-7 place-items-center rounded-full border border-line-strong text-[13px] text-muted">
        {n}
      </span>
      <div className="pt-0.5 text-sm leading-relaxed text-muted [&_a]:font-medium [&_a]:text-accent [&_b]:font-medium [&_b]:text-fg">{body}</div>
    </li>
  );
  return (
    <>
      <PageHead eyebrow="Add sessions" title="Upload" meta="A TrackAddict recording: the .csv, plus the .mp4 if you want an overlay video." />
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel title="From this computer">
          <Uploader tracks={listTracks(uid).map((t) => ({ id: t.id, name: t.name }))} />
        </Panel>
        <Panel title="From your phone">
          <ol className="grid gap-4">
            {step(
              1,
              <>
                Install the Lapboard app. The APK is on the <a href="https://github.com/0xnullsect0r/lapboard/releases/latest">latest release</a>.
              </>,
            )}
            {step(
              2,
              <>
                Pair it with a code from <a href="/settings#devices">Settings → Devices</a>.
              </>,
            )}
            {step(
              3,
              <>
                Tap <b>Upload</b> next to a recording. With Shizuku running, the app reads TrackAddict&apos;s folder directly and can upload new drives on its own over
                Wi-Fi. Without it, share the files from TrackAddict to Lapboard.
              </>,
            )}
          </ol>
          <p className="mt-6 border-t border-line pt-4 text-[13px] leading-relaxed text-muted">
            From the laptop: <code className="rounded-sm bg-panel-2 px-1.5 py-0.5 font-mono text-[12px] text-fg">racerender.py push &lt;session&gt;</code> sends a
            session pulled over USB.
          </p>
        </Panel>
      </div>
    </>
  );
}
