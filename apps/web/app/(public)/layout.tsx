import { PublicFrame } from "@/components/landing/PublicFrame";
import { projects } from "@/lib/projects";

/** /app, /test, /privacy, /terms, /delete-account: the public frame around each. */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  return <PublicFrame projects={await projects()}>{children}</PublicFrame>;
}
