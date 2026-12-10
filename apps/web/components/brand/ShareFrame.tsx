import { Frame, type Projects } from "@/components/brand/Chrome";
import { Wordmark } from "@/components/ui";

/**
 * The frame of a read-only shared view (/s/<token>/…, a live share link): the CrossNav, the
 * name, what this is, the shared footer, and nothing that leads into the owner's account.
 */
export function ShareFrame({ projects, label, children }: { projects: Projects; label: string; children: React.ReactNode }) {
  return (
    <Frame
      projects={projects}
      mainClass="wrap flex-1 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-8"
      header={
        <>
          <a href="/" aria-label="Lapboard" className="site-header__name">
            <Wordmark />
          </a>
          <span className="flex items-center gap-x-6">
            <span className="label hidden sm:inline">{label}</span>
            <a href="/signup" className="nav-link">
              Make your own account
            </a>
          </span>
        </>
      }
    >
      {children}
    </Frame>
  );
}
