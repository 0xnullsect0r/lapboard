import type { SectorColor } from "@/lib/sectors";
import { fmtLap } from "@/lib/sectors";

export const SECTOR_CLASS: Record<SectorColor, string> = {
  purple: "bg-data-best text-ink",
  green: "bg-data-usual text-ink",
  yellow: "bg-data-slow text-ink",
  grey: "bg-ink-3 text-paper ring-1 ring-inset ring-line-strong",
};
/** Sector times as text: neutral (the data colours stay in the strip and its marks). */
export const SECTOR_TEXT: Record<SectorColor, string> = {
  purple: "text-bone font-bold",
  green: "text-bone",
  yellow: "text-bone",
  grey: "text-paper",
};
/** The small square mark next to a sector time: the strip's colour, as data. */
export const SECTOR_MARK: Record<SectorColor, string> = {
  purple: "bg-data-best",
  green: "bg-data-usual",
  yellow: "bg-data-slow",
  grey: "border border-label",
};
const SECTOR_WORD: Record<SectorColor, string> = {
  purple: "personal best",
  green: "usual",
  yellow: "slower",
  grey: "no reference",
};

/**
 * One lap as a timing-screen strip: each sector a block whose width is its
 * share of the lap, coloured purple / green / yellow against your history.
 * Each block shows its name and time when it has room (container queries),
 * and always carries them for screen readers and on hover.
 */
export function SectorStrip({ sectors, total }: { sectors: { sector: number; time_s: number; color: SectorColor; complete: number }[]; total: number }) {
  if (!sectors.length) return <div className="h-6 border border-dashed border-line-strong" aria-label="No sector times" />;
  return (
    <ul className="flex h-6 w-full gap-[3px]">
      {sectors.map((s) => (
        <li
          key={s.sector}
          title={`S${s.sector} ${fmtLap(s.time_s)} · ${SECTOR_WORD[s.color]}${s.complete ? "" : " (missed split)"}`}
          className={`@container flex min-w-0 items-center ${SECTOR_CLASS[s.color]} ${s.complete ? "" : "opacity-60 [background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgba(0,0,0,.22)_4px_8px)]"}`}
          style={{ flexGrow: Math.max(s.time_s / total, 0.02), flexBasis: 0 }}
        >
          <span className="sr-only">
            Sector {s.sector}, {fmtLap(s.time_s)}, {SECTOR_WORD[s.color]}
            {s.complete ? "" : ", missed split"}
          </span>
          <span aria-hidden className="timing flex w-full min-w-0 items-center justify-between gap-1 px-1.5 text-[12px] leading-none">
            <span className="hidden font-semibold @[1.75rem]:inline">S{s.sector}</span>
            <span className="hidden @[5rem]:inline">{fmtLap(s.time_s, 1)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SectorLegend() {
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <i aria-hidden className={`inline-block size-2.5 ${cls}`} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-paper">
      {item("bg-data-best", "Personal best")}
      {item("bg-data-usual", "Usual")}
      {item("bg-data-slow", "Slower")}
      {item("bg-ink-3 ring-1 ring-inset ring-line-strong", "No reference")}
    </div>
  );
}
