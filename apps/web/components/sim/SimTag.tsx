/** The SIM badge on sim sessions and tracks (docs/spec/sim.md), next to ModeTag. */
export function SimTag({ className = "", label = "SIM" }: { className?: string; label?: string }) {
  return (
    <span
      title="Sim racing session"
      className={`inline-flex items-center gap-1.5 border border-accent-bright/60 px-1.5 py-px align-middle font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-bright ${className}`}
    >
      {label}
    </span>
  );
}
