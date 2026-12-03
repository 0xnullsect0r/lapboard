import type { Metadata } from "next";
import { LiveList } from "@/components/live/LiveList";
import { PageHead } from "@/components/ui";
import { getSettings } from "@/lib/db";
import { listLive } from "@/lib/live";

export const metadata: Metadata = { title: "Live · Lapboard" };

export default function LivePage() {
  const list = listLive();
  const n = list.filter((l) => l.active).length;
  return (
    <>
      <PageHead title="Live" meta={n ? `${n} recording now` : "Drives the phone streams while recording, kept for 24 hours"} />
      <LiveList initial={list} tz={getSettings().timezone} />
    </>
  );
}
