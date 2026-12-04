import type { Metadata } from "next";
import { LiveList } from "@/components/live/LiveList";
import { PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { listLive } from "@/lib/live";
import { pageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Live · Lapboard" };

export default async function LivePage() {
  const uid = (await pageUser()).id;
  const list = listLive(uid);
  const n = list.filter((l) => l.active).length;
  return (
    <>
      <PageHead title="Live" meta={n ? `${n} recording now` : "Drives the phone streams while recording, kept for 24 hours"} />
      <LiveList initial={list} tz={getSettings(uid).timezone} />
    </>
  );
}
