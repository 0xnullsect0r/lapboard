import type { ReactNode } from "react";
import { PublicFrame } from "./PublicFrame";

/** A legal text page. `draft`: the banner saying the owner hasn't reviewed it yet. */
export function LegalPage({ title, updated, draft = true, children }: { title: string; updated: string; draft?: boolean; children: ReactNode }) {
  return (
    <PublicFrame>
      <article className="mx-auto max-w-[44rem] px-5 py-12 sm:px-8 sm:py-16">
        {draft && (
          <p role="note" className="mb-8 rounded-md border border-slow/60 bg-panel px-4 py-3 text-[13px] leading-relaxed text-slow">
            Draft for the owner&apos;s review. This text has not been checked by a lawyer and may change before it takes effect.
          </p>
        )}
        <h1 className="text-[30px] font-semibold leading-tight">{title}</h1>
        <p className="mt-2 text-[13px] text-muted">Last updated {updated}</p>
        <div className="mt-8 grid gap-4 text-[15px] leading-relaxed text-muted [&_a]:font-medium [&_a]:text-accent [&_h2]:mt-6 [&_h2]:text-[18px] [&_h2]:font-semibold [&_h2]:text-fg [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-fg [&_ul]:grid [&_ul]:gap-2">
          {children}
        </div>
      </article>
    </PublicFrame>
  );
}
