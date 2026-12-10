import type { ReactNode } from "react";

/** A text page in the public frame: terms, privacy, account deletion. One reading column. */
export function LegalPage({ title, updated, intro, children }: { title: string; updated?: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <article className="wrap py-12 sm:py-16">
      <div className="reading">
        <div className="label-rule">
          <p className="label-rule__text">&mdash; Lapboard &mdash;</p>
          <div className="label-rule__line" aria-hidden />
        </div>
        <h1 className="mt-6 font-mono text-[30px] font-bold leading-[1.1] tracking-[-0.01em] sm:text-[40px]">{title}</h1>
        {updated && <p className="label mt-3">Last updated: {updated}</p>}
        {intro && <div className="mt-6 text-[17px] leading-relaxed text-bone">{intro}</div>}
        <div className="mt-8 grid gap-4 text-[16px] leading-relaxed text-paper [&_a]:text-accent-bright [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mt-8 [&_h2]:scroll-mt-28 [&_h2]:border-t [&_h2]:border-line [&_h2]:pt-6 [&_h2]:font-mono [&_h2]:text-[17px] [&_h2]:font-semibold [&_h2]:text-bone [&_li]:ml-5 [&_li]:list-disc [&_ol>li]:list-decimal [&_ol]:grid [&_ol]:gap-2 [&_strong]:text-bone [&_ul]:grid [&_ul]:gap-2">
          {children}
        </div>
      </div>
    </article>
  );
}
