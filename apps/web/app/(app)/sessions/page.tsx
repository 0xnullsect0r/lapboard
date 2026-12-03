import { SessionList } from "@/components/SessionList";
import { PageHead, Panel } from "@/components/ui";
import { listSessions, listTracks } from "@/lib/data";

export default async function Sessions({ searchParams }: { searchParams: Promise<{ track?: string }> }) {
  const { track } = await searchParams;
  const tracks = listTracks();
  const tid = track ? Number(track) : undefined;
  const sessions = listSessions(tid, 500);
  return (
    <>
      <PageHead
        eyebrow="LOGBOOK"
        title="Sessions"
        right={
          <nav className="flex flex-wrap gap-2 text-[11px] tracking-widest">
            <a href="/sessions" className={`border px-2 py-1 ${!tid ? "border-accent text-accent" : "border-line-strong text-muted"}`}>
              ALL
            </a>
            {tracks.map((t) => (
              <a key={t.id} href={`/sessions?track=${t.id}`} className={`border px-2 py-1 ${tid === t.id ? "border-accent text-accent" : "border-line-strong text-muted"}`}>
                {t.name.toUpperCase()}
              </a>
            ))}
          </nav>
        }
      />
      <Panel>
        <SessionList sessions={sessions} showTrack={!tid} />
      </Panel>
    </>
  );
}
