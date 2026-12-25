// The thin mono bar above every site's own header: Ari Cummings · Slate Rain · Lapboard ·
// Enclave · MultiForge · Aetheris · INIS Online · Blindspot · Obelisk · Ghost Kit · eDEX-DE · eDEX Launcher · eDEX-OS · Share · IronKey · Jobrythm, the current site marked. Each name carries its own site's
// colour mark; nothing else on a page uses another site's accent.

import type { ReactElement } from "react";
import { MAIN_SITE, type ProjectEntry, type SiteSlug } from "../projects";

export function CrossNav({ current, projects }: { current: SiteSlug; projects: readonly ProjectEntry[] }): ReactElement {
  const items = [MAIN_SITE, ...projects];
  return (
    <nav className="crossnav" aria-label="Ari's sites">
      <div className="wrap">
        <ul className="crossnav__list">
          {items.map((p) => (
            <li key={p.slug}>
              <a className="crossnav__link" href={p.url} data-to={p.slug} aria-current={p.slug === current ? "true" : undefined}>
                <span className="crossnav__mark" aria-hidden="true" />
                {p.name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
