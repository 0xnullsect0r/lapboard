"use client";

import { useEffect, useState } from "react";
import type { LiveSummary } from "@/lib/live-shared";

/**
 * One shared poll of GET /api/live for everything on the page that shows live
 * state (the nav dot, the board strip, the /live list). Every 5 s while the tab
 * is visible; stops when nothing is listening.
 */
type Fn = (l: LiveSummary[]) => void;
const subs = new Set<Fn>();
let last: LiveSummary[] | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function tick() {
  if (document.hidden) return;
  try {
    const r = await fetch("/api/live", { headers: { accept: "application/json" } });
    if (!r.ok) return;
    last = (await r.json()).live as LiveSummary[];
    for (const f of subs) f(last);
  } catch {}
}

const onVisible = () => {
  if (!document.hidden) tick();
};

export function useLiveList(initial: LiveSummary[] | null = null): LiveSummary[] | null {
  const [list, setList] = useState<LiveSummary[] | null>(initial ?? last);
  useEffect(() => {
    subs.add(setList);
    if (!timer) {
      tick();
      timer = setInterval(tick, 5000);
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      subs.delete(setList);
      if (!subs.size && timer) {
        clearInterval(timer);
        timer = null;
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, []);
  return list;
}
