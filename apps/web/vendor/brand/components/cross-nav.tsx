"use client";
// The thin mono bar above every site's own header: Ari Cummings, then every project in impressiveness order
// (projects.ts), the current site marked. Each name carries its own site's colour mark; nothing else on a page
// uses another site's accent.
//
// Wide screens: when the names don't fit on one row inside the content width, the rest wrap into rows that stay
// hidden, and a small arrow at the right end of the first row shows them. Phones (under 640px): no tab strip and no
// sideways scrolling, but a selector naming the site you are on, which opens the whole list in the same order
// (Ari, 2026-12-30). Without script every name wraps visibly (the selector needs script, so it is hidden then).

import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { MAIN_SITE, type ProjectEntry, type SiteSlug } from "../projects";

export function CrossNav({ current, projects }: { current: SiteSlug; projects: readonly ProjectEntry[] }): ReactElement {
  const items = [MAIN_SITE, ...projects];
  const list = useRef<HTMLUListElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const id = useId();

  useEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const measure = () => {
      const first = ul.firstElementChild as HTMLElement | null;
      const last = ul.lastElementChild as HTMLElement | null;
      // Overflowing = the last name sits on a lower row than the first.
      setOverflows(!!first && !!last && last.offsetTop > first.offsetTop + 1);
    };
    measure();
    setReady(true);
    const ro = new ResizeObserver(measure);
    ro.observe(ul);
    return () => ro.disconnect();
  }, []);

  const collapsed = overflows && !open;
  const here = items.find((p) => p.slug === current) ?? MAIN_SITE;
  return (
    <nav className="crossnav" aria-label="Ari's sites">
      <div className={`wrap crossnav__inner${open ? " crossnav__inner--open" : ""}`} data-ready={ready ? "" : undefined}>
        <button type="button" className="crossnav__select" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span className="crossnav__link" data-to={here.slug}>
            <span className="crossnav__mark" aria-hidden="true" />
            {here.name}
          </span>
          <span className="crossnav__select-hint">All sites</span>
          <span className={`crossnav__arrow${open ? " crossnav__arrow--up" : ""}`} aria-hidden="true" />
        </button>
        <ul ref={list} id={id} className={`crossnav__list${collapsed ? " crossnav__list--collapsed" : ""}`}>
          {items.map((p) => (
            <li key={p.slug}>
              <a className="crossnav__link" href={p.url} data-to={p.slug} aria-current={p.slug === current ? "true" : undefined}>
                <span className="crossnav__mark" aria-hidden="true" />
                {p.name}
              </a>
            </li>
          ))}
        </ul>
        {overflows ? (
          <button type="button" className="crossnav__more" aria-expanded={open} aria-controls={id} aria-label={open ? "Show fewer sites" : "Show all sites"} onClick={() => setOpen((o) => !o)}>
            <span className={`crossnav__arrow${open ? " crossnav__arrow--up" : ""}`} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </nav>
  );
}
