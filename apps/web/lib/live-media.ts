import "server-only";
import { isSafeId } from "@/lib/names";

/**
 * Live video/audio relay (docs/spec/live.md, "Live video and audio"). In memory only: per live
 * session the current epoch's fMP4 init segment and a short ring of the newest fragments. Nothing
 * is persisted; the normal upload brings the real video.
 */

export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
export const RING_FRAGMENTS = 8;
export const RING_MS = 12_000;
export const RING_BYTES = 8 * 1024 * 1024;
export const IDLE_MS = 120_000;
export const MAX_ENTRIES = 20;
/** Fragments a new viewer starts with (the newest ones). */
export const START_FRAGMENTS = 2;

export interface MediaInit {
  epoch: number;
  codecs: string;
  quality: string;
  data: Uint8Array;
}
export interface MediaFragment {
  epoch: number;
  seq: number;
  durMs: number;
  data: Uint8Array;
}
export type MediaMessage = { kind: "init"; init: MediaInit } | { kind: "frag"; frag: MediaFragment };
type Listener = (m: MediaMessage) => void;

interface Entry {
  id: string;
  init: MediaInit | null;
  frags: MediaFragment[];
  lastAt: number;
}

interface Hub {
  entries: Map<string, Entry>;
  listeners: Map<string, Set<Listener>>;
}

declare global {
  var __lapMedia: Hub | undefined;
}
const hub = (): Hub => (globalThis.__lapMedia ??= { entries: new Map(), listeners: new Map() });

export function resetMedia() {
  globalThis.__lapMedia = undefined;
}

function emit(id: string, m: MediaMessage) {
  for (const l of hub().listeners.get(id) ?? []) {
    try {
      l(m);
    } catch {
      // a gone viewer; its own cleanup removes it
    }
  }
}

function sweep(now: number) {
  const h = hub();
  for (const [id, e] of h.entries) if (now - e.lastAt > IDLE_MS && !h.listeners.get(id)?.size) h.entries.delete(id);
  if (h.entries.size > MAX_ENTRIES) {
    const old = [...h.entries.values()].sort((a, b) => a.lastAt - b.lastAt);
    for (const e of old.slice(0, h.entries.size - MAX_ENTRIES)) h.entries.delete(e.id);
  }
}

/** Codec strings as MediaSource takes them: avc1.PPCCLL and/or mp4a.40.N, comma separated. */
const CODECS = /^(avc1\.[0-9a-fA-F]{6}|mp4a\.40\.\d{1,2})(, ?(avc1\.[0-9a-fA-F]{6}|mp4a\.40\.\d{1,2}))?$/;
const QUALITY = /^(\d{3,4}p\d{2}|audio)$/;

export type PostMeta =
  | { kind: "init"; epoch: number; codecs: string; quality: string }
  | { kind: "frag"; epoch: number; seq: number; durMs: number };

/** The query of a device POST, validated. */
export function parseMeta(q: URLSearchParams): PostMeta | string {
  const kind = q.get("kind");
  const int = (k: string, max: number) => {
    const v = Number(q.get(k));
    return Number.isInteger(v) && v >= 0 && v <= max ? v : null;
  };
  const epoch = int("epoch", 1e9);
  if (epoch == null) return "bad epoch";
  if (kind === "init") {
    const codecs = q.get("codecs") ?? "";
    const quality = q.get("quality") ?? "";
    if (!CODECS.test(codecs)) return "bad codecs";
    if (!QUALITY.test(quality)) return "bad quality";
    return { kind, epoch, codecs, quality };
  }
  if (kind === "frag") {
    const seq = int("seq", 1e9);
    const durMs = int("dur", 30_000);
    if (seq == null) return "bad seq";
    if (durMs == null) return "bad dur";
    return { kind, epoch, seq, durMs };
  }
  return "bad kind";
}

/** First box type of an MP4 buffer ("ftyp", "moof", …) or null. */
function firstBox(d: Uint8Array): string | null {
  if (d.length < 8) return null;
  return String.fromCharCode(d[4], d[5], d[6], d[7]);
}

export type MediaResult = { ok: true; accepted: boolean } | { ok: false; status: number; error: string };

/** One POST from the phone. An init starts its epoch (older epochs are dropped); fragments must follow their init in order. */
export function ingestMedia(id: string, meta: PostMeta, data: Uint8Array, now = Date.now()): MediaResult {
  if (!isSafeId(id)) return { ok: false, status: 400, error: "bad liveId" };
  const h = hub();
  let e = h.entries.get(id);
  if (meta.kind === "init") {
    if (firstBox(data) !== "ftyp") return { ok: false, status: 400, error: "init must start with ftyp" };
    if (e?.init && meta.epoch < e.init.epoch) return { ok: true, accepted: false };
    if (e?.init && meta.epoch === e.init.epoch && e.init.codecs === meta.codecs && e.init.data.length === data.length) {
      e.lastAt = now; // the phone re-sends its init after a failed post: same epoch, keep the ring
      return { ok: true, accepted: false };
    }
    if (!e) {
      e = { id, init: null, frags: [], lastAt: now };
      h.entries.set(id, e);
      sweep(now);
    }
    e.init = { epoch: meta.epoch, codecs: meta.codecs, quality: meta.quality, data };
    e.frags = [];
    e.lastAt = now;
    emit(id, { kind: "init", init: e.init });
    return { ok: true, accepted: true };
  }
  if (firstBox(data) !== "moof") return { ok: false, status: 400, error: "fragment must start with moof" };
  // a fragment without its init (server restarted): 409 tells the phone to send the init again
  if (!e?.init || meta.epoch > e.init.epoch) return { ok: false, status: 409, error: "init first" };
  if (meta.epoch < e.init.epoch) return { ok: true, accepted: false };
  const last = e.frags.at(-1);
  if (last && meta.seq <= last.seq) return { ok: true, accepted: false };
  const frag: MediaFragment = { epoch: meta.epoch, seq: meta.seq, durMs: meta.durMs, data };
  e.frags.push(frag);
  e.lastAt = now;
  let bytes = e.frags.reduce((n, f) => n + f.data.length, 0);
  let ms = e.frags.reduce((n, f) => n + f.durMs, 0);
  while (e.frags.length > 1 && (e.frags.length > RING_FRAGMENTS || ms > RING_MS || bytes > RING_BYTES)) {
    const f = e.frags.shift()!;
    bytes -= f.data.length;
    ms -= f.durMs;
  }
  emit(id, { kind: "frag", frag });
  return { ok: true, accepted: true };
}

/** What a new viewer starts with: the init and the newest fragments. */
export function mediaStart(id: string): { init: MediaInit | null; frags: MediaFragment[]; lastAt: number | null } {
  const e = isSafeId(id) ? hub().entries.get(id) : undefined;
  if (!e) return { init: null, frags: [], lastAt: null };
  return { init: e.init, frags: e.frags.slice(-START_FRAGMENTS), lastAt: e.lastAt };
}

export function subscribeMedia(id: string, l: Listener): () => void {
  const h = hub();
  let set = h.listeners.get(id);
  if (!set) h.listeners.set(id, (set = new Set()));
  set.add(l);
  return () => {
    const s = h.listeners.get(id);
    if (!s) return;
    s.delete(l);
    if (!s.size) h.listeners.delete(id);
  };
}

/** Forgets live session `id`'s video (its account was deleted). */
export function dropMedia(id: string) {
  const h = hub();
  h.entries.delete(id);
  h.listeners.delete(id);
}

export const mediaListenerCount =(id: string) => hub().listeners.get(id)?.size ?? 0;

