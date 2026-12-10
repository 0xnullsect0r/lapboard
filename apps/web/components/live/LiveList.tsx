"use client";

import { Empty, Icon, Status } from "@/components/ui";
import type { LiveSummary } from "@/lib/live-shared";
import { asMode, MODE_LABEL } from "@/lib/modes";
import { fmtLap } from "@/lib/sectors";
import { useLiveList } from "./useLiveList";

const href = (l: LiveSummary) => `/live/${encodeURIComponent(l.liveId)}`;
const time = (ms: number | null, tz: string) =>
  ms == null ? "—" : new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms));

function state(l: LiveSummary) {
  if (l.active) return <Status tone="accent">Live</Status>;
  if (l.ended) return <Status tone="muted">Finished</Status>;
  return <Status tone="slow">Signal lost</Status>;
}

/** /live: live and recent sessions, refreshed every few seconds. */
export function LiveList({ initial, tz }: { initial: LiveSummary[]; tz: string }) {
  const list = useLiveList(initial) ?? initial;
  if (!list.length)
    return (
      <div className="max-w-2xl">
        <Empty>
          Nothing live right now. Turn on <strong className="font-medium text-bone">Settings → Live telemetry</strong> in the phone app and start recording: the drive shows up here within a second, and stays listed for 24 hours after it ends.
        </Empty>
      </div>
    );
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <table className="dtable text-[13px]">
        <thead>
          <tr>
            <th scope="col">Track</th>
            <th scope="col">Status</th>
            <th scope="col" className="hidden sm:table-cell">
              Started
            </th>
            <th scope="col" className="num">
              Lap
            </th>
            <th scope="col" className="num">
              Best
            </th>
            <th scope="col" className="w-8">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((l) => (
            <tr key={l.liveId} className="relative">
              <td className="min-w-0">
                <a href={href(l)} className="font-medium text-bone after:absolute after:inset-0 hover:text-accent-bright">
                  {l.trackName || "Untitled drive"}
                </a>
                <div className="text-xs text-paper">
                  {MODE_LABEL[asMode(l.mode)]}
                  <span className="sm:hidden"> · {time(l.startedAt, tz)}</span>
                </div>
              </td>
              <td className="whitespace-nowrap">{state(l)}</td>
              <td className="hidden whitespace-nowrap text-paper tnum sm:table-cell">{time(l.startedAt, tz)}</td>
              <td className="num timing text-[15px]">{l.lap ?? "—"}</td>
              <td className={`num timing text-[17px] ${l.bestLapS != null ? "text-bone" : "text-paper"}`}>{fmtLap(l.bestLapS)}</td>
              <td className="text-paper">
                <Icon name="arrow-right" size={15} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The board's "Live now" strip: only while something is being recorded. */
export function LiveNow({ initial }: { initial: LiveSummary[] }) {
  const list = (useLiveList(initial) ?? initial).filter((l) => l.active);
  if (!list.length) return null;
  return (
    <section aria-label="Live now" className="mb-8 grid gap-2">
      {list.map((l) => (
        <a
          key={l.liveId}
          href={href(l)}
          className="group flex flex-wrap items-center gap-x-4 gap-y-1 border border-line-strong bg-ink-2 px-4 py-3 transition-colors hover:border-accent-bright"
        >
          <span className="inline-flex items-center gap-2 text-sm font-medium text-accent-bright">
            <span aria-hidden className="tick-live size-2 bg-accent" />
            Live now
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-bone">{l.trackName || "Untitled drive"}</span>
          <span className="text-[13px] text-paper">
            {MODE_LABEL[asMode(l.mode)]}
            {l.lap != null && ` · lap ${l.lap}`}
          </span>
          {l.bestLapS != null && (
            <span className="text-[13px] text-paper">
              best <span className="timing text-[15px] text-bone">{fmtLap(l.bestLapS)}</span>
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-accent-bright">
            Watch <Icon name="arrow-right" size={14} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </a>
      ))}
    </section>
  );
}
