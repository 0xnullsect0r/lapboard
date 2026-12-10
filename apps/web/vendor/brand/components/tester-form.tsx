"use client";

// The closed-test sign-up, shared by Lapboard and Enclave. Posts JSON to the shared tester
// system (`POST /api/projects/<slug>/testers`, or `action` when a site forwards it itself).
// Nothing is stored until the address is confirmed from the mail it is sent. Form rules
// (MASTER.md): each error under its field via aria-describedby, a summary at the top that
// takes focus, and what was typed kept on failure.

import { useRef, useState, type FormEvent, type ReactElement } from "react";

export type TesterPlatform = "android" | "ios";

type Fields = "email" | "name" | "platforms" | "googleAccountEmail" | "appleIdEmail";
type Errors = Partial<Record<Fields | "form", string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks the form the way the server does, so most mistakes are caught before a round trip. */
export function validateTester(v: {
  email: string;
  name: string;
  platforms: TesterPlatform[];
  googleAccountEmail: string;
  appleIdEmail: string;
}): Errors {
  const e: Errors = {};
  if (!EMAIL.test(v.email.trim()) || v.email.trim().length > 254) e.email = "Enter the address we should write to, like name@example.com.";
  if (v.name.trim().length > 100) e.name = "Keep the name under 100 characters.";
  if (v.platforms.length === 0) e.platforms = "Choose at least one platform.";
  if (v.platforms.includes("android") && v.googleAccountEmail.trim() && !EMAIL.test(v.googleAccountEmail.trim()))
    e.googleAccountEmail = "That is not an email address.";
  if (v.platforms.includes("ios") && v.appleIdEmail.trim() && !EMAIL.test(v.appleIdEmail.trim())) e.appleIdEmail = "That is not an email address.";
  return e;
}

export function TesterForm({
  project,
  projectName,
  platforms,
  action,
}: {
  project: string;
  projectName: string;
  /** The platforms this project tests on; one is pre-selected when there is only one. */
  platforms: readonly TesterPlatform[];
  action?: string;
}): ReactElement {
  const startedAt = useRef<number>(Date.now());
  const summary = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [sentTo, setSentTo] = useState("");
  const [chosen, setChosen] = useState<TesterPlatform[]>(platforms.length === 1 ? [...platforms] : []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = {
      email: String(data.get("email") ?? ""),
      name: String(data.get("name") ?? ""),
      platforms: chosen,
      googleAccountEmail: String(data.get("googleAccountEmail") ?? ""),
      appleIdEmail: String(data.get("appleIdEmail") ?? ""),
    };
    const found = validateTester(value);
    if (Object.keys(found).length) {
      setErrors(found);
      requestAnimationFrame(() => summary.current?.focus());
      return;
    }
    setState("sending");
    try {
      const response = await fetch(action ?? `/api/projects/${project}/testers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: value.email.trim(),
          name: value.name.trim(),
          platforms: value.platforms,
          googleAccountEmail: value.platforms.includes("android") ? value.googleAccountEmail.trim() : "",
          appleIdEmail: value.platforms.includes("ios") ? value.appleIdEmail.trim() : "",
          website: String(data.get("website") ?? ""),
          elapsedMs: Date.now() - startedAt.current,
        }),
      });
      if (response.ok) {
        setSentTo(value.email.trim());
        setState("done");
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string; fields?: Errors };
      setErrors(
        body.fields && Object.keys(body.fields).length
          ? body.fields
          : { form: response.status === 429 ? "Too many tries from here. Wait a few minutes and send it again." : (body.error ?? "That did not go through. Try again in a moment.") },
      );
    } catch {
      setErrors({ form: "The site could not be reached. Check the connection and send it again." });
    }
    setState("idle");
    requestAnimationFrame(() => summary.current?.focus());
  }

  if (state === "done") {
    return (
      <div className="form-done" role="status">
        <p className="h3">Check your inbox</p>
        <p>
          A confirmation link is on its way to <strong>{sentTo}</strong>. Open it to join the {projectName} test; nothing is kept until you do. If
          nothing comes within a few minutes, look in spam, then send the form again.
        </p>
      </div>
    );
  }

  const list = Object.entries(errors).filter(([, m]) => m);
  const describe = (f: Fields, hint?: string) => [hint, errors[f] ? `${f}-error` : undefined].filter(Boolean).join(" ") || undefined;
  const toggle = (p: TesterPlatform) => setChosen((c) => (c.includes(p) ? c.filter((x) => x !== p) : [...c, p]));

  return (
    <form className="form" onSubmit={submit} noValidate aria-describedby={list.length ? "tester-summary" : undefined}>
      {list.length ? (
        <div className="form-summary" id="tester-summary" ref={summary} tabIndex={-1} role="alert">
          <p className="h3">{errors.form ? errors.form : "Fix these to send the form:"}</p>
          {errors.form ? null : (
            <ul>
              {list.map(([f, m]) => (
                <li key={f}>
                  <a className="link" href={`#tester-${f}`}>
                    {m}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <div className="field">
        <label className="field__label" htmlFor="tester-email">
          Email
        </label>
        <input className="field-input" id="tester-email" name="email" type="email" autoComplete="email" required aria-invalid={errors.email ? true : undefined} aria-describedby={describe("email")} />
        {errors.email ? <p className="field-error" id="email-error">{errors.email}</p> : null}
      </div>

      <div className="field">
        <label className="field__label" htmlFor="tester-name">
          Name (optional)
        </label>
        <input className="field-input" id="tester-name" name="name" type="text" autoComplete="name" maxLength={100} aria-invalid={errors.name ? true : undefined} aria-describedby={describe("name")} />
        {errors.name ? <p className="field-error" id="name-error">{errors.name}</p> : null}
      </div>

      {platforms.length > 1 ? (
        <fieldset className="field fieldset" id="tester-platforms" aria-describedby={describe("platforms")}>
          <legend className="field__label">Platforms</legend>
          {platforms.map((p) => (
            <label className="check" key={p}>
              <input type="checkbox" checked={chosen.includes(p)} onChange={() => toggle(p)} />
              {p === "android" ? "Android" : "iPhone (iOS)"}
            </label>
          ))}
          {errors.platforms ? <p className="field-error" id="platforms-error">{errors.platforms}</p> : null}
        </fieldset>
      ) : null}

      {chosen.includes("android") ? (
        <div className="field">
          <label className="field__label" htmlFor="tester-googleAccountEmail">
            Google account for Play (if different)
          </label>
          <p className="field__hint" id="google-hint">
            Google Play lets testers in by the Google account signed in on the phone.
          </p>
          <input className="field-input" id="tester-googleAccountEmail" name="googleAccountEmail" type="email" aria-invalid={errors.googleAccountEmail ? true : undefined} aria-describedby={describe("googleAccountEmail", "google-hint")} />
          {errors.googleAccountEmail ? <p className="field-error" id="googleAccountEmail-error">{errors.googleAccountEmail}</p> : null}
        </div>
      ) : null}

      {chosen.includes("ios") ? (
        <div className="field">
          <label className="field__label" htmlFor="tester-appleIdEmail">
            Apple ID for TestFlight (if different)
          </label>
          <input className="field-input" id="tester-appleIdEmail" name="appleIdEmail" type="email" aria-invalid={errors.appleIdEmail ? true : undefined} aria-describedby={describe("appleIdEmail")} />
          {errors.appleIdEmail ? <p className="field-error" id="appleIdEmail-error">{errors.appleIdEmail}</p> : null}
        </div>
      ) : null}

      {/* Left empty by people; filled by most bots. */}
      <div className="visually-hidden" aria-hidden="true">
        <label htmlFor="tester-website">Website</label>
        <input id="tester-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div>
        <button className="btn btn-primary" type="submit" disabled={state === "sending"}>
          {state === "sending" ? "Sending…" : `Join the ${projectName} test`}
        </button>
      </div>
    </form>
  );
}
