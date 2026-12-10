import type { Metadata } from "next";
import { ShareFrame } from "@/components/brand/ShareFrame";
import { projects } from "@/lib/projects";

/**
 * The frame of every share-link page (/s/<token>/…): see components/brand/ShareFrame. Never indexed.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "same-origin",
};

export const dynamic = "force-dynamic";

export default async function ShareLayout({ children }: { children: React.ReactNode }) {
  return (
    <ShareFrame projects={await projects()} label="Shared read-only">
      {children}
    </ShareFrame>
  );
}
