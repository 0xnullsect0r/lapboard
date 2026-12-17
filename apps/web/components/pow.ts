"use client";

/**
 * The browser side of the sign-up / forgot-password proof-of-work (lib/pow.ts): fetch a
 * challenge, then find a nonce whose SHA-256("<challenge>:<nonce>") starts with `bits` zero
 * bits. The search runs in a Web Worker (public/pow-worker.js: a small SHA-256, no libraries)
 * so the page stays responsive. Forms start it when they appear, so it is usually done before Submit.
 */


export interface PowSolution {
  pow: string;
  nonce: string;
}

/** Fetches a challenge for `purpose` and solves it. Rejects with a message to show on failure. */
export async function solvePow(purpose: "signup" | "forgot"): Promise<PowSolution> {
  const res = await fetch(`/api/auth/pow?for=${purpose}`, { cache: "no-store", headers: { accept: "application/json" } });
  const data = (await res.json().catch(() => ({}))) as { challenge?: string; bits?: number; error?: string };
  if (!res.ok || !data.challenge) throw new Error(data.error ?? "The form's anti-spam check couldn't start. Reload the page and try again.");
  if (!data.bits) return { pow: data.challenge, nonce: "0" };
  const w = new Worker("/pow-worker.js");
  try {
    const nonce = await new Promise<string>((resolve, reject) => {
      w.onmessage = (e) => resolve(String((e.data as { nonce: string }).nonce));
      w.onerror = () => reject(new Error("The form's anti-spam check failed in this browser. Try another browser."));
      w.postMessage({ challenge: data.challenge, bits: data.bits });
    });
    return { pow: data.challenge, nonce };
  } finally {
    w.terminate();
  }
}

/**
 * Starts solving now and hands back a getter for the result: each call to the getter returns
 * the current solution and starts the next one (a challenge works once).
 */
export function powSupply(purpose: "signup" | "forgot"): () => Promise<PowSolution> {
  let next = solvePow(purpose);
  next.catch(() => {});
  return () => {
    const cur = next;
    next = solvePow(purpose);
    next.catch(() => {});
    return cur;
  };
}
