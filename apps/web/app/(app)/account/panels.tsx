"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { postJson } from "@/components/AuthForm";
import { ActionButton, btnCls, btnDanger, btnGhost, Field, inputCls } from "@/components/forms";
import { addPasskey, getAssertion, passkeysSupported } from "@/components/passkey-client";
import { reauthBody, ReauthInputs } from "@/components/ReauthInputs";
import { Icon, Status } from "@/components/ui";

type Msg = { t: string; err: boolean } | null;

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <span role={msg.err ? "alert" : "status"} className={`text-[13px] ${msg.err ? "text-crit" : "text-ok"}`}>
      {msg.t}
    </span>
  );
}

const values = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;

/** A small form: inputs, one button, a message. `onSubmit` returns the message. */
function MiniForm({ children, submit, onSubmit, danger = false }: { children: ReactNode; submit: string; onSubmit: (v: Record<string, string>) => Promise<Msg>; danger?: boolean }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="grid max-w-md gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const v = values(e);
        setBusy(true);
        setMsg(null);
        setMsg(await onSubmit(v).catch(() => ({ t: "Network error. Is the server reachable?", err: true })));
        setBusy(false);
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-4 pt-1">
        <button className={danger ? btnDanger : btnCls} disabled={busy}>
          {busy ? "Working…" : submit}
        </button>
        <Note msg={msg} />
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- email and password */

export function EmailForm({ email }: { email: string }) {
  return (
    <MiniForm
      submit="Send confirmation link"
      onSubmit={async (v) => {
        const { ok, data } = await postJson("/api/account/email", { newEmail: v.newEmail, password: v.password });
        return { t: String(ok ? data.message : (data.error ?? "Failed.")), err: !ok };
      }}
    >
      <Field label="Current email">
        <input value={email} readOnly className={`${inputCls} text-muted`} />
      </Field>
      <Field label="New email">
        <input name="newEmail" type="email" autoComplete="email" className={inputCls} />
      </Field>
      <Field label="Your password">
        <input name="password" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
    </MiniForm>
  );
}

export function PasswordForm({ email }: { email: string }) {
  return (
    <MiniForm
      submit="Change password"
      onSubmit={async (v) => {
        if (v.newPassword !== v.confirm) return { t: "The two new passwords don't match.", err: true };
        const { ok, data } = await postJson("/api/auth/change", { newPassword: v.newPassword, currentPassword: v.currentPassword });
        return { t: ok ? "Password changed. Other browsers are now signed out." : String(data.error ?? "Failed."), err: !ok };
      }}
    >
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <Field label="Current password">
        <input name="currentPassword" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="New password" hint="At least 10 characters.">
          <input name="newPassword" type="password" autoComplete="new-password" className={inputCls} />
        </Field>
        <Field label="New password again">
          <input name="confirm" type="password" autoComplete="new-password" className={inputCls} />
        </Field>
      </div>
    </MiniForm>
  );
}

/* ---------------------------------------------------------------- recovery codes */

function CodesBox({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");
  return (
    <div className="grid gap-4 rounded-md border border-accent/50 bg-accent-soft p-4" role="status">
      <div>
        <div className="text-[13px] font-medium">Your recovery codes</div>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">
          Save these somewhere safe now: they are shown only once. Each one signs you in once if you lose your phone or passkey.
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 font-mono text-[15px] tracking-wider">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={btnGhost}
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => {});
            setCopied(true);
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={16} />
          {copied ? "Copied" : "Copy"}
        </button>
        <a className={btnGhost} download="lapboard-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text + "\n")}`}>
          <Icon name="download" size={16} />
          Download
        </a>
        <button type="button" className={btnCls} onClick={onDone}>
          I've saved them
        </button>
      </div>
    </div>
  );
}

export function RecoveryPanel({ active, left }: { active: boolean; left: number }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!active) return null;
  if (codes) return <CodesBox codes={codes} onDone={() => window.location.reload()} />;
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">Recovery codes</h3>
      <p className="text-[13px] text-muted">
        {left} of 10 unused.{left <= 3 && " Make new ones soon."}
      </p>
      {open ? (
        <MiniForm
          submit="Make new codes"
          onSubmit={async (v) => {
            const { ok, data } = await postJson("/api/account/recovery", { password: v.password });
            if (ok) setCodes(data.recoveryCodes as string[]);
            return ok ? null : { t: String(data.error ?? "Failed."), err: true };
          }}
        >
          <Field label="Your password" hint="The old codes stop working.">
            <input name="password" type="password" autoComplete="current-password" className={inputCls} />
          </Field>
        </MiniForm>
      ) : (
        <button type="button" className={`${btnGhost} justify-self-start`} onClick={() => setOpen(true)}>
          Make new recovery codes
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- TOTP */

/** `second`: the account already has a second factor (passkeys), so setup asks for one too. */
export function TotpPanel({ enabled, second, verified }: { enabled: boolean; second: boolean; verified: boolean }) {
  const [setup, setSetup] = useState<{ secret: string; svg: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [starting, setStarting] = useState(false);

  if (codes) return <CodesBox codes={codes} onDone={() => window.location.reload()} />;

  if (enabled)
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-medium">Authenticator app</h3>
          <Status tone="ok">On</Status>
        </div>
        {disabling ? (
          <MiniForm
            danger
            submit="Turn off"
            onSubmit={async (v) => {
              const { ok, data } = await postJson("/api/account/totp", { action: "disable", password: v.password, code: v.code });
              if (ok) window.location.reload();
              return ok ? { t: "Turned off.", err: false } : { t: String(data.error ?? "Failed."), err: true };
            }}
          >
            <Field label="Your password">
              <input name="password" type="password" autoComplete="current-password" className={inputCls} />
            </Field>
            <Field label="A code from the app, or a recovery code">
              <input name="code" inputMode="text" autoComplete="one-time-code" className={inputCls} />
            </Field>
          </MiniForm>
        ) : (
          <button type="button" className={`${btnDanger} justify-self-start`} onClick={() => setDisabling(true)}>
            Turn off the authenticator app
          </button>
        )}
      </div>
    );

  if (!setup)
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-medium">Authenticator app</h3>
          <Status tone="muted">Off</Status>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">Works with any authenticator app: Google Authenticator, 1Password, Authy, Aegis, Bitwarden…</p>
        {!verified ? (
          <p className="text-[13px] text-muted">Confirm your email address first: two-step sign-in needs it.</p>
        ) : starting ? (
          <MiniForm
            submit="Continue"
            onSubmit={async (v) => {
              const { ok, data } = await postJson("/api/account/totp", { action: "setup", ...reauthBody(v) });
              if (ok) setSetup({ secret: String(data.secret), svg: String(data.svg) });
              return ok ? null : { t: String(data.error ?? "Failed."), err: true };
            }}
          >
            <ReauthInputs second={second} />
          </MiniForm>
        ) : (
          <button type="button" className={`${btnCls} justify-self-start`} onClick={() => setStarting(true)}>
            Set up the authenticator app
          </button>
        )}
      </div>
    );

  return (
    <div className="grid gap-5">
      <h3 className="text-sm font-medium">Set up the authenticator app</h3>
      <ol className="grid gap-5 text-sm leading-relaxed">
        <li className="grid gap-3">
          <span>1. Scan this code with your authenticator app.</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.svg)}`}
            alt="QR code for your authenticator app"
            width={176}
            height={176}
            className="rounded-md bg-white p-2"
          />
          <span className="text-[13px] text-muted">
            Can't scan? Enter this key instead:{" "}
            <code className="select-all break-all font-mono text-fg">{setup.secret}</code>
          </span>
        </li>
        <li>
          <span>2. Type the 6-digit code it shows.</span>
          <div className="mt-3">
            <MiniForm
              submit="Turn on"
              onSubmit={async (v) => {
                const { ok, data } = await postJson("/api/account/totp", { action: "enable", code: v.code });
                if (ok) setCodes(data.recoveryCodes as string[]);
                return ok ? null : { t: String(data.error ?? "Failed."), err: true };
              }}
            >
              <Field label="Code">
                <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={`${inputCls} max-w-40 font-mono tracking-widest`} />
              </Field>
            </MiniForm>
          </div>
        </li>
      </ol>
    </div>
  );
}

/* ---------------------------------------------------------------- passkeys */

interface Passkey {
  id: string;
  name: string;
  created_at: number;
  last_used: number | null;
}

/** Adding or removing a passkey asks for the password (and a code when `second`: the account has two-step sign-in). */
export function PasskeysPanel({ initial, tz, second, verified }: { initial: Passkey[]; tz: string; second: boolean; verified: boolean }) {
  const [list, setList] = useState(initial);
  const [removing, setRemoving] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(passkeysSupported()), []);
  const when = (t: number | null) => (t ? new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: tz }) : "never");

  if (codes) return <CodesBox codes={codes} onDone={() => window.location.reload()} />;

  return (
    <div className="grid gap-6">
      {list.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {list.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              {editing === p.id ? (
                <form
                  className="flex flex-1 flex-wrap items-center gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const n = values(e).name;
                    const { ok, data } = await postJson(`/api/account/passkeys/${encodeURIComponent(p.id)}`, { name: n }, "PATCH");
                    if (ok) {
                      setList(list.map((x) => (x.id === p.id ? { ...x, name: n.trim() } : x)));
                      setEditing(null);
                    } else setMsg({ t: String(data.error ?? "Failed."), err: true });
                  }}
                >
                  <input name="name" defaultValue={p.name} maxLength={60} aria-label="Passkey name" className={`${inputCls} max-w-60`} autoFocus />
                  <button className={btnCls}>Save</button>
                  <button type="button" className={btnGhost} onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{p.name || "Passkey"}</span>
                    <span className="block truncate text-xs text-muted">
                      Added {when(p.created_at)} · last used {when(p.last_used)}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <button type="button" className={btnGhost} onClick={() => setEditing(p.id)}>
                      Rename
                    </button>
                    <button type="button" className={btnDanger} onClick={() => setRemoving(removing === p.id ? null : p.id)}>
                      Remove
                    </button>
                  </span>
                  {removing === p.id && (
                    <div className="w-full pt-2">
                      <MiniForm
                        danger
                        submit="Remove this passkey"
                        onSubmit={async (v) => {
                          const { ok, data } = await postJson(`/api/account/passkeys/${encodeURIComponent(p.id)}`, reauthBody(v), "DELETE");
                          if (ok) window.location.reload();
                          return ok ? { t: "Removed.", err: false } : { t: String(data.error ?? "Failed."), err: true };
                        }}
                      >
                        <ReauthInputs second={second} />
                      </MiniForm>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No passkeys yet.</p>
      )}
      {!verified ? (
        <p className="text-[13px] text-muted">Confirm your email address first: passkeys need it.</p>
      ) : supported ? (
        <form
          className="grid max-w-md gap-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = values(e);
            setBusy(true);
            setMsg(null);
            const r = await addPasskey(name.trim() || "Passkey", reauthBody(v)).catch(() => ({ error: "Network error. Is the server reachable?" }));
            setBusy(false);
            if ("error" in r) return setMsg({ t: r.error, err: true });
            if (r.recoveryCodes) return setCodes(r.recoveryCodes);
            window.location.reload();
          }}
        >
          <Field label="Name for the new passkey" hint="So you can tell them apart, e.g. Pixel or YubiKey.">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Passkey" className={inputCls} />
          </Field>
          <ReauthInputs second={second} />
          <button className={`${btnGhost} justify-self-start`} disabled={busy}>
            <Icon name="plus" size={16} />
            {busy ? "Waiting for the passkey…" : "Add a passkey"}
          </button>
        </form>
      ) : (
        <p className="text-[13px] text-muted">This browser can't make passkeys.</p>
      )}
      <Note msg={msg} />
    </div>
  );
}

/* ---------------------------------------------------------------- sign out everywhere */

export function SignOutEverywhere() {
  return (
    <ActionButton url="/api/account/signout" confirm="Sign out everywhere now? Every browser is signed out, and every paired phone is unpaired: pair your phone again afterwards.">
      <Icon name="logout" size={16} />
      Sign out everywhere
    </ActionButton>
  );
}

/* ---------------------------------------------------------------- delete */

export function DeletePanel({ email, totp, passkeys }: { email: string; totp: boolean; passkeys: boolean }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const second = totp || passkeys;

  if (!open)
    return (
      <button type="button" className={btnDanger} onClick={() => setOpen(true)}>
        Delete my account…
      </button>
    );

  async function go(form: HTMLFormElement, withPasskey: boolean) {
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setBusy(true);
    setMsg(null);
    const body: Record<string, unknown> = { confirm: v.confirm, password: v.password };
    if (v.code) body.code = v.code;
    if (withPasskey) {
      const a = await getAssertion("/api/account/reauth");
      if ("error" in a) {
        setBusy(false);
        return setMsg({ t: a.error, err: true });
      }
      body.passkey = a.response;
    }
    const { ok, data } = await postJson("/api/account/delete", body);
    setBusy(false);
    if (ok) window.location.href = String(data.redirect ?? "/login");
    else setMsg({ t: String(data.error ?? "Failed."), err: true });
  }

  return (
    <form
      noValidate
      className="grid max-w-md gap-5 rounded-md border border-crit/50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void go(e.currentTarget, false);
      }}
    >
      <p className="text-sm leading-relaxed">
        Everything in this account is deleted at once and for good. If you want a copy, download the export above first. The Lapboard app keeps the recordings on your
        phone.
      </p>
      <Field label={`Type your email (${email}) to confirm`}>
        <input name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className={inputCls} />
      </Field>
      <Field label="Your password">
        <input name="password" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
      {second && (
        <Field label={totp ? "A code from your authenticator app, or a recovery code" : "A recovery code"} hint={passkeys ? "Or leave it empty and use a passkey." : undefined}>
          <input name="code" autoComplete="one-time-code" className={inputCls} />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button className={btnDanger} disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}>
          {busy ? "Deleting…" : "Delete my account"}
        </button>
        {passkeys && (
          <button
            type="button"
            className={btnDanger}
            disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}
            onClick={(e) => void go(e.currentTarget.form!, true)}
          >
            Delete, confirming with a passkey
          </button>
        )}
        <button type="button" className={btnGhost} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <Note msg={msg} />
    </form>
  );
}
