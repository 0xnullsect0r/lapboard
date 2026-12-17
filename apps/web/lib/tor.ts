import "server-only";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/db";

/**
 * Tor exit addresses (docs/spec/accounts.md, "Mail abuse"): sign-up, password reset and
 * their proof-of-work challenge refuse them, since every request that mailed strangers came
 * through Tor. The list is the Tor Project's bulk exit list, fetched at most hourly and kept in
 * DATA_DIR so a restart without network still knows it. TOR_BLOCK=false turns it off.
 */
const URL_DEFAULT = "https://check.torproject.org/torbulkexitlist";
const REFRESH_MS = 3600_000;

declare global {
  var __lapTor: { ips: Set<string>; fetchedAt: number; loading: Promise<void> | null } | undefined;
}
const st = () => (globalThis.__lapTor ??= { ips: new Set(), fetchedAt: 0, loading: null });
const file = () => path.join(dataDir(), "tor-exits.txt");

export const torBlockOn = () => process.env.TOR_BLOCK !== "false";

function parse(text: string): Set<string> {
  return new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && /^[0-9a-fA-F:.]+$/.test(l)),
  );
}

/** For tests (and an air-gapped install): set the list directly. */
export function setTorExits(ips: Iterable<string>) {
  const s = st();
  s.ips = new Set(ips);
  s.fetchedAt = Date.now();
}

async function refresh() {
  const s = st();
  if (s.fetchedAt === 0) {
    try {
      s.ips = parse(readFileSync(file(), "utf8"));
    } catch {
      /* no saved copy yet */
    }
  }
  try {
    const res = await fetch(process.env.TOR_EXIT_LIST_URL || URL_DEFAULT, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const ips = parse(text);
    if (ips.size > 100) {
      s.ips = ips;
      try {
        writeFileSync(file(), text);
      } catch {
        /* read-only data dir: keep it in memory */
      }
    }
  } catch (e) {
    console.error("[tor] exit list fetch failed:", e instanceof Error ? e.message : e);
  }
  s.fetchedAt = Date.now();
}

/** Is `ip` a Tor exit? Refreshes the list in the background when it is older than an hour. */
export async function isTorExit(ip: string): Promise<boolean> {
  if (!torBlockOn() || process.env.VITEST && !globalThis.__lapTor) return false;
  const s = st();
  if (Date.now() - s.fetchedAt > REFRESH_MS && !s.loading) {
    s.loading = refresh().finally(() => (s.loading = null));
    // The first call waits for the list; later refreshes happen in the background.
    if (s.ips.size === 0) await s.loading;
  }
  const a = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return s.ips.has(a);
}

export const TOR_MESSAGE =
  "Sign-up and password reset aren't available over Tor, because they were used to send mail to strangers. Use a regular connection, or email lapboard@nullsect0r.dev.";
