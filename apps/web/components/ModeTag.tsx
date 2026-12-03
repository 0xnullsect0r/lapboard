import { asMode, MODE_LABEL } from "@/lib/modes";

/** A small quiet tag naming a non-circuit recording mode ("Drag", "Trail"…). */
export function ModeTag({ mode, className = "" }: { mode: string; className?: string }) {
  const m = asMode(mode);
  return (
    <span className={`inline-block rounded-[3px] border border-line-strong px-1.5 py-px align-[1px] text-xs font-medium leading-4 text-muted ${className}`} title={`Recording mode: ${MODE_LABEL[m]}`}>
      {MODE_LABEL[m]}
    </span>
  );
}
