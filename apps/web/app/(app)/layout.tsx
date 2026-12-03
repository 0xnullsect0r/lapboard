import { Toasts } from "@/components/Toasts";
import { TopBar } from "@/components/TopBar";
import { getSettings } from "@/lib/db";
import { listTracks } from "@/lib/data";
import { pageSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await pageSession();
  const tracks = listTracks();
  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar tracks={tracks.map((t) => ({ id: t.id, name: t.name }))} current={getSettings().defaultTrackId} />
      <main className="flex-1 px-4 py-6 sm:px-6">{children}</main>
      <Toasts />
    </div>
  );
}
