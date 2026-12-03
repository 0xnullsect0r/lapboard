import type { SectorColor } from "@/lib/sectors";
import { fmtLap } from "@/lib/sectors";

export const SECTOR_CLASS: Record<SectorColor, string> = {
  purple: "bg-pb text-bg",
  green: "bg-ok text-bg",
  yellow: "bg-slow text-bg",
  grey: "bg-line-strong text-fg",
};
export const SECTOR_TEXT: Record<SectorColor, string> = {
  purple: "text-pb",
  green: "text-ok",
  yellow: "text-slow",
  grey: "text-muted",
};

/**
 * One lap as a timing-screen strip: each sector a block whose width is its
 * share of the lap, coloured purple / green / yellow against your history.
 */
export function SectorStrip({ sectors, total }: { sectors: { sector: number; time_s: number; color: SectorColor; complete: number }[]; total: number }) {
  if (!sectors.length) return <div className="h-7 border border-dashed border-line" />;
  return (
    <div className="flex h-7 w-full gap-px overflow-hidden" role="list">
      {sectors.map((s) => (
        <div
          key={s.sector}
          role="listitem"
          title={`S${s.sector} ${fmtLap(s.time_s)}${s.complete ? "" : " (missed split)"}`}
          className={`flex min-w-0 items-center justify-between gap-1 px-1.5 text-[10px] font-bold ${SECTOR_CLASS[s.color]} ${s.complete ? "" : "opacity-60 [background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgba(0,0,0,.25)_4px_8px)]"}`}
          style={{ flexGrow: Math.max(s.time_s / total, 0.02), flexBasis: 0 }}
        >
          <span className="truncate">S{s.sector}</span>
          <span className="hidden truncate sm:inline">{fmtLap(s.time_s, 1)}</span>
        </div>
      ))}
    </div>
  );
}

export function SectorLegend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] tracking-widest text-muted">
      <span className="flex items-center gap-1.5"><i className="inline-block size-2 bg-pb" />PERSONAL BEST</span>
      <span className="flex items-center gap-1.5"><i className="inline-block size-2 bg-ok" />USUAL</span>
      <span className="flex items-center gap-1.5"><i className="inline-block size-2 bg-slow" />SLOWER</span>
      <span className="flex items-center gap-1.5"><i className="inline-block size-2 bg-line-strong" />NO REFERENCE</span>
    </div>
  );
}
