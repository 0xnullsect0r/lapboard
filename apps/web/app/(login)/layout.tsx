import { Frame } from "@/components/brand/Chrome";
import { Wordmark } from "@/components/ui";
import { projects } from "@/lib/projects";

/** The frame of the sign-in pages: the CrossNav, the header, one narrow column, the footer. */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <Frame
      projects={await projects()}
      mainClass="wrap flex-1 py-12 sm:py-20"
      header={
        <>
          <a href="/" className="site-header__name" aria-label="Lapboard home">
            <Wordmark />
          </a>
          <a href="/app" className="nav-link">
            Android app
          </a>
        </>
      }
    >
      <div className="mx-auto w-full max-w-[var(--form-max)]">{children}</div>
    </Frame>
  );
}
