"use client";

import { Field, inputCls } from "@/components/forms";

/**
 * Re-authentication inputs for a form (docs/spec/accounts.md, "Re-authentication"): the
 * password, and when the account has two-step sign-in a code from the authenticator app
 * or a recovery code. The form sends them as `password` and `code`.
 */
export function ReauthInputs({ second }: { second: boolean }) {
  return (
    <>
      <Field label="Your password">
        <input name="password" type="password" autoComplete="current-password" className={inputCls} />
      </Field>
      {second && (
        <Field label="A code from your authenticator app, or a recovery code">
          <input name="code" autoComplete="one-time-code" className={inputCls} />
        </Field>
      )}
    </>
  );
}

/** The re-authentication part of a form's values, ready to post. */
export const reauthBody = (v: Record<string, string>) => ({ password: v.password ?? "", ...(v.code ? { code: v.code } : {}) });
