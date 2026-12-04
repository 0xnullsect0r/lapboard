import type { Mail } from "@/lib/mail";

/**
 * Account security mails (docs/spec/accounts.md, "Mail"). Plain text, no
 * secrets beyond the one link a message is for. Queue with lib/mail queueMail().
 */
const NOT_YOU = (base: string) =>
  `If this wasn't you, reset your password now at ${base}/forgot and then use "Sign out everywhere" on ${base}/account.`;

export const resetMail = (to: string, link: string): Mail => ({
  to,
  subject: "Reset your Lapboard password",
  text: `Someone (hopefully you) asked to reset the password for this Lapboard account.\n\nChoose a new password here (the link works once, for 1 hour):\n\n${link}\n\nIf you didn't ask, ignore this mail; your password stays as it is.`,
});

/** /forgot for an address with no account: says so to that address only, never to the form. */
export const resetNoAccountMail = (to: string, base: string): Mail => ({
  to,
  subject: "Lapboard password reset",
  text: `Someone asked to reset a Lapboard password for this email address, but there is no Lapboard account with it.\n\nIf it was you, maybe you signed up with another address. You can also make a free account: ${base}/signup\n\nIf it wasn't you, ignore this mail.`,
});

export const passwordChangedMail = (to: string, base: string, how: "changed" | "reset"): Mail => ({
  to,
  subject: "Your Lapboard password was " + how,
  text: `The password for your Lapboard account was just ${how}. Every browser that was signed in has been signed out.\n\n${NOT_YOU(base)}`,
});

/**
 * After a password reset: what can still sign in. Passkeys stay (they are the owner's way
 * past a stolen password), so the mail lists them; phones were unpaired by the reset.
 */
export function resetFactorsMail(to: string, base: string, o: { passkeys: string[]; phones: string[]; totp: boolean }): Mail {
  const list = (xs: string[]) => xs.map((x) => `  - ${x.replace(/[\r\n]+/g, " ")}`).join("\n");
  const keys = o.passkeys.length
    ? `These passkeys can still sign in to the account:\n${list(o.passkeys)}\n\nIf you don't recognise one, remove it at ${base}/account.`
    : "The account has no passkeys.";
  const phones = o.phones.length
    ? `These phones were unpaired by the reset; pair the ones that are yours again from ${base}/account:\n${list(o.phones)}`
    : "No phones were paired.";
  const totp = o.totp ? "\n\nThe authenticator app stays on: signing in still asks for its code." : "";
  return {
    to,
    subject: "Check what can sign in to your Lapboard account",
    text: `Your Lapboard password was just reset.\n\n${keys}\n\n${phones}${totp}\n\n${NOT_YOU(base)}`,
  };
}

export const twoFactorMail =(to: string, base: string, on: boolean): Mail => ({
  to,
  subject: on ? "Two-step sign-in is on for Lapboard" : "Two-step sign-in was turned off for Lapboard",
  text: on
    ? `An authenticator app was added to your Lapboard account. Signing in now asks for a code from it after your password.\n\nKeep your recovery codes somewhere safe: each works once if you lose the phone.\n\n${NOT_YOU(base)}`
    : `The authenticator app was removed from your Lapboard account, so signing in no longer asks for its code.\n\n${NOT_YOU(base)}`,
});

export const passkeyAddedMail = (to: string, base: string, name: string): Mail => ({
  to,
  subject: "A new passkey was added to your Lapboard account",
  text: `A passkey named "${name}" was added to your Lapboard account. It can be used to sign in.\n\nYou can see and remove passkeys at ${base}/account.\n\n${NOT_YOU(base)}`,
});

export const emailChangeMail = (to: string, link: string): Mail => ({
  to,
  subject: "Confirm your new email for Lapboard",
  text: `Open this link to make this the email address of your Lapboard account (it works once, for 48 hours):\n\n${link}\n\nIf you didn't ask for this, ignore this mail; nothing changes.`,
});

/** Change requested to an address that already has an account: tell that address, reveal nothing to the form. */
export const emailTakenMail = (to: string, base: string): Mail => ({
  to,
  subject: "Lapboard: this email already has an account",
  text: `Someone asked to move a Lapboard account to this email address, but it already has its own Lapboard account, so nothing was changed.\n\nSign in: ${base}/login`,
});

export const emailChangedMail = (to: string, base: string, newEmail: string): Mail => ({
  to,
  subject: "Your Lapboard email address was changed",
  text: `The email address of your Lapboard account was changed to ${newEmail}. Mail about the account now goes there, and you sign in with it.\n\nIf this wasn't you, reply to this mail or contact the site's owner right away.`,
});

export const accountDeletedMail = (to: string): Mail => ({
  to,
  subject: "Your Lapboard account was deleted",
  text: `Your Lapboard account and everything in it (sessions, tracks, cars, videos, paired phones and share links) has been deleted. This can't be undone.\n\nThe Lapboard app on your phone still has its own recordings.\n\nThanks for using Lapboard.`,
});
