import { REPO_URL } from "@/components/brand/Chrome";
import { btnCls, btnGhost } from "@/components/styles";
import { Back, Icon, PageHead, Panel } from "@/components/ui";

export const metadata = { title: "Get the Lapboard Sim kit" };

const DL = `${REPO_URL}/releases/latest/download`;

/** /sim/download: the kit and how to set it up (docs/spec/sim.md, "Distribution"). */
export default function SimDownload() {
  const asset = (name: string, label: string, note: string, primary = false) => (
    <li className="grid gap-1 border-b border-line py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6">
      <div className="min-w-0">
        <div className="text-[15px] font-semibold">{label}</div>
        <div className="text-[13px] text-paper">{note}</div>
      </div>
      <a className={`${primary ? btnCls : btnGhost} justify-self-start`} href={`${DL}/${name}`}>
        <Icon name="download" size={16} />
        {name}
      </a>
    </li>
  );
  return (
    <>
      <PageHead
        eyebrow={<Back href="/sim">Sim Racing</Back>}
        title="Get the Lapboard Sim kit"
        meta="Free. Assetto Corsa now (with or without Custom Shaders Patch); BeamNG is planned."
      />
      <div className="grid gap-x-14 gap-y-12 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <Panel title="Downloads" right={<a href={`${REPO_URL}/releases/latest`}>All release files</a>}>
          <ul className="border-t border-line-strong">
            {asset("lapboard-sim-ac-app.zip", "Assetto Corsa app", "The in-game half. Drag the zip into Content Manager, or unzip it into your assettocorsa folder.", true)}
            {asset("LapboardSim-windows-x64.exe", "Companion for Windows", "Portable, no installer; ffmpeg included. Windows 10 or 11. Beta: video capture on Windows is new.", true)}
            {asset("LapboardSim-x86_64.AppImage", "Companion for Linux", "For Assetto Corsa under Steam Proton. Needs gpu-screen-recorder (or OBS) for video.")}
          </ul>
        </Panel>
        <Panel title="Set up in four steps">
          <ol className="grid gap-5 text-sm leading-relaxed">
            <li>
              <b className="text-bone">1. Install the app.</b> Content Manager: drop <code>lapboard-sim-ac-app.zip</code> on its window and confirm. By hand: unzip it so you
              get <code>assettocorsa/apps/python/lapboard/</code>. Then turn on <b>Lapboard</b> in Content Manager → Settings → Assetto Corsa → Apps (or the in-game
              app bar).
            </li>
            <li>
              <b className="text-bone">2. Run the companion.</b> Windows: start <code>LapboardSim-windows-x64.exe</code>. SmartScreen will say it&apos;s from an unknown
              publisher (it isn&apos;t code-signed yet): choose <b>More info → Run anyway</b>. Allow it through the firewall if asked (it only listens on 127.0.0.1).
              Linux: <code>chmod +x LapboardSim-x86_64.AppImage</code> and run it.
            </li>
            <li>
              <b className="text-bone">3. Pair it.</b> Here, open <a href="/settings#devices">Settings → Devices</a> and choose <b>Pair a sim PC</b>. Type the code into
              the companion.
            </li>
            <li>
              <b className="text-bone">4. Drive.</b> The in-game widget shows <i>Recording</i>. When you leave the session, it appears under{" "}
              <a href="/sim">Sim Racing</a> a minute later, with the video of your best lap.
            </li>
          </ol>
        </Panel>
      </div>

      <Panel title="What gets recorded" className="mt-12">
        <div className="grid max-w-4xl gap-3 text-sm leading-relaxed text-paper">
          <p>
            Telemetry for the whole session (position, speed, inputs, gear and rpm, tyres, brakes, fuel, aids) and video of the screen the game is on, only while a
            session is running. <b className="text-bone">Anything else on that screen is recorded too</b>, including notifications and overlays: turn them off or
            use OBS with a game-only capture if that matters to you. Sound is off unless you turn on <b>Game audio</b>, which records everything the PC plays, voice
            chat too.
          </p>
          <p>
            Only chosen laps leave your PC: by default the session&apos;s best valid lap, any lap that beats your best on that track and car, and laps you star
            (the <b>Keep this lap</b> button in the game, or ★ in the companion). The rest stays on your PC for 7 days, and you can upload any of it from the
            companion&apos;s Sessions tab. Video counts against your storage like phone video; the original is removed 4 days after its overlay is ready.
          </p>
          <p>Sim sessions are private and never appear on your real tracks, boards or personal bests.</p>
        </div>
      </Panel>

      <Panel title="Troubleshooting" className="mt-12">
        <dl className="grid max-w-4xl gap-5 text-sm leading-relaxed">
          <div>
            <dt className="font-semibold">The widget says “Companion not running”</dt>
            <dd className="text-paper">Start the companion. A firewall can block 127.0.0.1 UDP port 9777: allow LapboardSim. Only one companion can run at a time.</dd>
          </div>
          <div>
            <dt className="font-semibold">The Lapboard app doesn&apos;t show up in the game</dt>
            <dd className="text-paper">
              Check that <code>assettocorsa/apps/python/lapboard/lapboard.py</code> exists (not one folder deeper) and that the app is enabled. Errors go to{" "}
              <code>Documents/Assetto Corsa/logs/py_log.txt</code>.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Linux / Steam Proton</dt>
            <dd className="text-paper">
              The game&apos;s UDP reaches the Linux companion directly. For video install <code>gpu-screen-recorder</code> (Arch: <code>pacman -S gpu-screen-recorder</code>;
              Flatpak: <code>com.dec05eba.gpu_screen_recorder</code>) or run OBS with its websocket server on. Pick the backend and monitor in the companion&apos;s
              Settings.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Video and telemetry are a little out of step</dt>
            <dd className="text-paper">
              Each sim session page has a <b>Video sync</b> nudge (±1 frame, ±0.1 s); saving it re-renders the overlay. gpu-screen-recorder and Windows capture are
              dated to the frame; OBS to a frame or two.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">No video at all</dt>
            <dd className="text-paper">
              The companion&apos;s Status tab says why (backend missing, OBS not reachable). Telemetry still uploads. On Windows the capture needs ffmpeg 6.1+
              (bundled) and Windows 10 or later.
            </dd>
          </div>
        </dl>
      </Panel>
    </>
  );
}
