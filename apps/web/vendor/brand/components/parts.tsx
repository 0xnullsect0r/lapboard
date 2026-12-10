// The small shared pieces every project page is built from. Styled only by brand.css.

import type { ReactElement, ReactNode } from "react";

/** A section's title: the mono label on a rule, label left, the rule continuing. */
export function LabelRule({ label, id, as: Tag = "h2" }: { label: string; id?: string; as?: "h2" | "h3" | "p" }): ReactElement {
  return (
    <div className="label-rule" id={id}>
      <Tag className="label-rule__text">&mdash; {label} &mdash;</Tag>
      <div className="label-rule__line" aria-hidden="true" />
    </div>
  );
}

/** A page section: the rule, then its content. */
export function Section({ label, id, children }: { label: string; id?: string; children: ReactNode }): ReactElement {
  return (
    <section className="wrap section">
      <LabelRule label={label} id={id} />
      <div className="section__body">{children}</div>
    </section>
  );
}

/** Numbered rows (01, 02, …) instead of a card grid. */
export function NumberedRows({ items }: { items: readonly { name: string; text?: ReactNode; href?: string }[] }): ReactElement {
  return (
    <ol className="rows">
      {items.map((item, i) => {
        const inner = (
          <>
            <span className="row__num">{String(i + 1).padStart(2, "0")}</span>
            <h3 className="row__name">{item.name}</h3>
            {item.text ? <p className="row__text">{item.text}</p> : null}
          </>
        );
        return (
          <li key={`${i}-${item.name}`}>
            {item.href ? (
              <a className="row" href={item.href}>
                {inner}
              </a>
            ) : (
              <div className="row">{inner}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** One bordered box with the page's main action. */
export function ActionBox({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="action-box">
      <div>
        <p className="action-box__title">{title}</p>
        {text ? <p className="action-box__text">{text}</p> : null}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}

/** The mono facts line under a name: a few short facts, dot-separated. */
export function FactsLine({ facts }: { facts: readonly string[] }): ReactElement {
  return (
    <ul className="facts">
      {facts.map((f) => (
        <li key={f}>{f}</li>
      ))}
    </ul>
  );
}

/** A spec or platforms table: a row head per line. */
export function SpecTable({ caption, head, rows }: { caption: string; head: readonly string[]; rows: readonly (readonly ReactNode[])[] }): ReactElement {
  return (
    <div className="scroll-x">
      <table className="spec">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {c}
                  </th>
                ) : (
                  <td key={j}>{c}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An action as a link: filled (the one) or outlined (the other). */
export function ButtonLink({ href, kind = "primary", children, external }: { href: string; kind?: "primary" | "secondary"; children: ReactNode; external?: boolean }): ReactElement {
  return (
    <a className={`btn btn-${kind}`} href={href} {...(external ? { rel: "noopener" } : {})}>
      {children}
    </a>
  );
}

/** A status word in a 1px box. */
export function Chip({ children }: { children: ReactNode }): ReactElement {
  return <span className="chip">{children}</span>;
}
