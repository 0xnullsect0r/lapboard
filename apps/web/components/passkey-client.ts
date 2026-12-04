"use client";

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { postJson } from "@/components/AuthForm";

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

/** Turns a WebAuthn failure into one plain sentence (cancelled is the common one). */
export function passkeyError(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return "The passkey prompt was closed or timed out.";
  if (name === "InvalidStateError") return "This device already has a passkey for your account.";
  if (name === "SecurityError") return "Passkeys don't work on this address. Open the site at its normal address.";
  return "The passkey didn't work. Try again.";
}

/**
 * Asks the browser for a passkey assertion with options from `optionsUrl`.
 * Returns the response to send on, or an error sentence.
 */
export async function getAssertion(optionsUrl: string, body: unknown = {}): Promise<{ response: unknown } | { error: string; restart?: boolean }> {
  const o = await postJson(optionsUrl, body);
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start the passkey."), restart: o.data.restart === true };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { response: await startAuthentication({ optionsJSON: o.data.options as any }) };
  } catch (e) {
    return { error: passkeyError(e) };
  }
}

/** Registers a new passkey for the signed-in account. */
/** `reauth`: the password, and a code when the account has two-step sign-in (the server asks for them). */
export async function addPasskey(name: string, reauth: { password: string; code?: string }): Promise<{ ok: true; recoveryCodes?: string[] } | { error: string }> {
  const o = await postJson("/api/account/passkeys", { step: "options", ...reauth });
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start.") };
  let response;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    response = await startRegistration({ optionsJSON: o.data.options as any });
  } catch (e) {
    return { error: passkeyError(e) };
  }
  const r = await postJson("/api/account/passkeys", { step: "finish", name, response });
  if (!r.ok) return { error: String(r.data.error ?? "Couldn't save the passkey.") };
  return { ok: true, recoveryCodes: r.data.recoveryCodes as string[] | undefined };
}
