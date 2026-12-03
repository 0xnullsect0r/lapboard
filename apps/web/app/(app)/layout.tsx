import { AppShell } from "@/components/AppShell";
import { pageSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await pageSession();
  return <AppShell>{children}</AppShell>;
}
