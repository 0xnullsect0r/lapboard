import { PageHead, Panel } from "@/components/ui";
import { listTracks } from "@/lib/data";
import { Uploader } from "./Uploader";

export default function UploadPage() {
  return (
    <>
      <PageHead eyebrow="ADD SESSIONS" title="Upload" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="From this computer">
          <Uploader tracks={listTracks().map((t) => ({ id: t.id, name: t.name }))} />
        </Panel>
        <Panel title="From your phone">
          <ol className="grid list-decimal gap-3 pl-4 text-xs leading-relaxed text-muted">
            <li>
              Install the Lapboard app (APK on the <a className="text-accent" href="https://github.com/0xnullsect0r/lapboard/releases/latest">latest release</a>).
            </li>
            <li>
              Pair it with a code from <a className="text-accent" href="/settings#devices">Settings → Devices</a>.
            </li>
            <li>
              Tap <b className="text-fg">Upload</b> next to a recording. With Shizuku running, the app reads TrackAddict&apos;s folder directly and can upload new drives on its own over Wi-Fi.
              Without it, share the files from TrackAddict to Lapboard.
            </li>
          </ol>
          <p className="mt-4 text-xs leading-relaxed text-muted">
            From the laptop: <code className="text-fg">racerender.py push &lt;session&gt;</code> sends a session pulled over USB.
          </p>
        </Panel>
      </div>
    </>
  );
}
