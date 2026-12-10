import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Board } from "@/components/Board";
import { Landing } from "@/components/landing/Landing";
import { PublicFrame } from "@/components/landing/PublicFrame";
import { projects } from "@/lib/projects";
import { getUser } from "@/lib/session";
import { needsSetup } from "@/lib/users";

/**
 * "/": the board for a signed-in user, the landing page for everyone else (a fresh self-hosted
 * install with no account yet goes to /setup, as before). Outside the (app) group because its
 * layout would send a signed-out visitor to /login.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  if (await getUser()) return { title: "Lapboard" };
  return {
    title: "Lapboard: free lap timing, telemetry and overlay videos",
    description: "Record with your phone, upload, and get laps, sectors, speed traces, a rendered overlay video and live sharing. Free, with an Android app.",
    robots: { index: true, follow: true },
  };
}

export default async function Home() {
  const user = await getUser();
  if (!user) {
    if (needsSetup()) redirect("/setup");
    return (
      <PublicFrame projects={await projects()} banner>
        <Landing />
      </PublicFrame>
    );
  }
  return (
    <AppShell user={user}>
      <Board uid={user.id} />
    </AppShell>
  );
}
