"use client";

import { useEffect } from "react";
import { LiveView } from "@/components/live/LiveView";

/** A live / live_always link's view: the live page, streams through /api/s/<token>/live. */
export function ShareLive({
  token,
  liveId,
  video,
  units,
  tz,
  meta,
  always,
}: {
  token: string;
  liveId: string;
  video: boolean;
  units: "imperial" | "metric";
  tz: string;
  meta: { trackName: string; mode: string; startedAt: number | null };
  always: boolean;
}) {
  return (
    <>
      {always && <LiveWatch token={token} current={liveId} />}
      <LiveView liveId={liveId} owner={false} share={null} shareToken={null} units={units} tz={tz} meta={meta} api={`/api/s/${token}/live`} video={video} />
    </>
  );
}

/**
 * live_always: checks every 20 s which drive the link shows; when the owner starts (or stops)
 * a drive, the page reloads onto it. `current` null = nobody is live now.
 */
export function LiveWatch({ token, current }: { token: string; current: string | null }) {
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/s/${token}`, { headers: { accept: "application/json" }, cache: "no-store" });
        if (!r.ok) return;
        const d = (await r.json()) as { live?: string | null };
        if ((d.live ?? null) !== current) window.location.reload();
      } catch {}
    }, 20_000);
    return () => clearInterval(t);
  }, [token, current]);
  return null;
}
