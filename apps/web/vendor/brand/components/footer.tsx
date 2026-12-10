// The shared footer: every site linked, the licence, contact. A site may add its own links
// (`extra`) and its own small print (`note`) above the shared line.

import type { ReactElement, ReactNode } from "react";
import { MAIN_SITE, type ProjectEntry, type SiteSlug } from "../projects";

export function Footer({
  current,
  projects,
  extra,
  note,
  year,
}: {
  current: SiteSlug;
  projects: readonly ProjectEntry[];
  extra?: ReactNode;
  note?: ReactNode;
  year: number;
}): ReactElement {
  const items = [MAIN_SITE, ...projects];
  return (
    <footer className="site-footer">
      <div className="wrap site-footer__inner">
        {extra ? <div className="site-footer__links">{extra}</div> : null}
        <ul className="site-footer__links" aria-label="Ari's sites">
          {items.map((p) => (
            <li key={p.slug}>
              <a className="nav-link" href={p.url} aria-current={p.slug === current ? "page" : undefined}>
                {p.name}
              </a>
            </li>
          ))}
          <li>
            <a className="nav-link" href="mailto:contact@aricummings.com">
              Contact
            </a>
          </li>
        </ul>
        {note ? <div className="site-footer__note">{note}</div> : null}
        <p className="label">
          © {year} Ari Cummings · This site&apos;s code is AGPL-3.0
        </p>
      </div>
    </footer>
  );
}
