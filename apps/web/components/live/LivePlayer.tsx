"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui";
import { FRAME, FrameReader, type InitMeta } from "@/lib/live-media-shared";

/**
 * The live camera/mic feed (docs/spec/live.md, "Live video and audio"): reads the binary frame
 * stream from /api/live/:id/media and plays it through Media Source Extensions. Starts muted
 * (browsers only autoplay muted), keeps near the live edge, and says so when fragments stop.
 */

/** How far behind the newest buffered frame playback may drift before it jumps forward. */
const MAX_BEHIND_S = 3;
const EDGE_S = 0.5;
const KEEP_S = 30;
const STALL_MS = 4000;

type MSCtor = typeof MediaSource;
const mediaSourceCtor = (): MSCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { ManagedMediaSource?: MSCtor; MediaSource?: MSCtor };
  return w.ManagedMediaSource ?? w.MediaSource ?? null;
};

const mimeOf = (codecs: string) => `${codecs.includes("avc1") ? "video" : "audio"}/mp4; codecs="${codecs}"`;
const kinds = (codecs: string) => `${codecs.includes("avc1") ? "v" : ""}${codecs.includes("mp4a") ? "a" : ""}`;

interface Status {
  quality: string | null;
  audioOnly: boolean;
  lastFragAt: number | null;
  error: string | null;
  gotInit: boolean;
}

/** One MediaSource + SourceBuffer with an append queue. */
class Pipe {
  ms: MediaSource;
  sb: SourceBuffer | null = null;
  url: string;
  queue: Uint8Array[] = [];
  codecs: string;
  closed = false;

  constructor(
    private video: HTMLVideoElement,
    codecs: string,
    private onError: (m: string) => void,
  ) {
    const Ctor = mediaSourceCtor()!;
    this.codecs = codecs;
    this.ms = new Ctor();
    this.url = URL.createObjectURL(this.ms);
    video.src = this.url;
    this.ms.addEventListener(
      "sourceopen",
      () => {
        if (this.closed) return;
        try {
          this.sb = this.ms.addSourceBuffer(mimeOf(codecs));
          // sequence: fragments play end to end, so dropped fragments and a new epoch whose clock restarts leave no gaps
          this.sb.mode = "sequence";
          this.sb.addEventListener("updateend", () => this.pump());
          this.pump();
        } catch (e) {
          this.onError(`This browser can't play the live video (${(e as Error).message})`);
        }
      },
      { once: true },
    );
  }

  /** A new init of the same track set: switch codec strings when they changed. */
  reinit(codecs: string, init: Uint8Array) {
    if (codecs !== this.codecs) {
      this.queue.push(new Uint8Array(0)); // marker: changeType before the init
      this.pendingType = codecs;
      this.codecs = codecs;
    }
    this.append(init);
  }
  private pendingType: string | null = null;

  append(b: Uint8Array) {
    this.queue.push(b);
    this.pump();
  }

  private pump() {
    const sb = this.sb;
    if (!sb || sb.updating || this.closed || this.ms.readyState !== "open") return;
    // trim what's well behind the play position
    const v = this.video;
    if (sb.buffered.length && v.currentTime - sb.buffered.start(0) > KEEP_S + 5) {
      try {
        sb.remove(0, v.currentTime - KEEP_S);
        return;
      } catch {}
    }
    const next = this.queue.shift();
    if (!next) return;
    try {
      if (next.length === 0) {
        if (this.pendingType && "changeType" in sb) sb.changeType(mimeOf(this.pendingType));
        this.pendingType = null;
        this.pump();
        return;
      }
      sb.appendBuffer(next as BufferSource);
    } catch (e) {
      if ((e as DOMException).name === "QuotaExceededError" && sb.buffered.length) {
        this.queue.unshift(next);
        try {
          sb.remove(0, Math.max(sb.buffered.start(0) + 1, v.currentTime - 5));
        } catch {}
        return;
      }
      this.onError(`Live video error: ${(e as Error).message}`);
    }
  }

  close() {
    this.closed = true;
    this.queue = [];
    try {
      if (this.ms.readyState === "open") this.ms.endOfStream();
    } catch {}
    URL.revokeObjectURL(this.url);
  }
}

export function LivePlayer({ liveId, share, active, ended, url: override }: { liveId: string; share: string | null; active: boolean; ended: boolean; url?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [st, setSt] = useState<Status>({ quality: null, audioOnly: false, lastFragAt: null, error: null, gotInit: false });
  const [now, setNow] = useState(() => Date.now());
  const supported = typeof window === "undefined" || mediaSourceCtor() != null;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v || !mediaSourceCtor()) return;
    const ac = new AbortController();
    let pipe: Pipe | null = null;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const url = override ?? `/api/live/${encodeURIComponent(liveId)}/media${share ? `?share=${encodeURIComponent(share)}` : ""}`;
    const fail = (m: string) => setSt((s) => ({ ...s, error: m }));

    const onInit = (meta: InitMeta, data: Uint8Array) => {
      if (!pipe || kinds(pipe.codecs) !== kinds(meta.codecs)) {
        // first stream, or the track set changed (video stopped / came back): a new MediaSource
        pipe?.close();
        pipe = new Pipe(v, meta.codecs, fail);
        pipe.append(data);
      } else pipe.reinit(meta.codecs, data);
      setSt((s) => ({ ...s, quality: meta.quality, audioOnly: !meta.codecs.includes("avc1"), gotInit: true, error: null }));
    };

    const connect = async () => {
      try {
        const r = await fetch(url, { signal: ac.signal, cache: "no-store" });
        if (r.status === 401 || r.status === 404) {
          stopped = true;
          return;
        }
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        const reader = r.body.getReader();
        const fr = new FrameReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const f of fr.push(value)) {
            if (f.kind === FRAME.INIT) onInit(f.meta, f.data);
            else if (f.kind === FRAME.FRAG && pipe) {
              pipe.append(f.data);
              setSt((s) => ({ ...s, lastFragAt: Date.now() }));
            }
          }
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        console.debug("live video stream", e);
      }
      // stream ended (server restart, network): reconnect with a fresh MediaSource
      if (!stopped && !ac.signal.aborted) {
        pipe?.close();
        pipe = null;
        retry = setTimeout(connect, 2000);
      }
    };
    connect();

    // keep near the live edge, skip gaps from dropped fragments, keep playing
    const edge = setInterval(() => {
      const b = v.buffered;
      if (!b.length) return;
      const end = b.end(b.length - 1);
      const t = v.currentTime;
      let inRange = false;
      for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i)) inRange = true;
      if (end - t > MAX_BEHIND_S || (!inRange && end - EDGE_S > t) || t > end + 1) v.currentTime = Math.max(b.start(b.length - 1), end - EDGE_S);
      if (v.paused && end - v.currentTime > 0.2) v.play().catch(() => {});
    }, 500);

    return () => {
      ac.abort();
      if (retry) clearTimeout(retry);
      clearInterval(edge);
      pipe?.close();
      v.removeAttribute("src");
      v.load();
    };
  }, [liveId, share, override]);

  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);

  // a finished drive that never had video: no panel
  if (ended && !st.gotInit) return null;

  const stalled = st.gotInit && (st.lastFragAt == null ? true : now - st.lastFragAt > STALL_MS);
  const label = !st.gotInit ? null : st.audioOnly ? "Live audio" : `${st.quality} · live`;
  let overlay: string | null = null;
  if (!supported) overlay = "This browser can't play live video.";
  else if (st.error) overlay = st.error;
  else if (!st.gotInit) overlay = active ? "Waiting for live video…" : "No live video right now.";
  else if (ended) overlay = "The drive has finished.";
  else if (stalled) overlay = "Video paused (signal)";

  return (
    <figure className="relative overflow-hidden rounded-lg border border-line bg-black" aria-label="Live video">
      <div className="relative aspect-video w-full">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a live camera feed has no captions */}
        <video ref={video} className={`absolute inset-0 h-full w-full object-contain ${st.audioOnly ? "invisible" : ""}`} muted playsInline autoPlay disableRemotePlayback />
        {st.audioOnly && !overlay && (
          <div className="absolute inset-0 grid place-items-center text-sm text-muted">
            <span className="inline-flex items-center gap-2">
              <Icon name="volume-on" size={18} /> Live audio only
            </span>
          </div>
        )}
        {overlay && (
          <div className="absolute inset-0 grid place-items-center bg-black/55 px-6 text-center text-sm text-muted">
            <span className={stalled && !st.error ? "text-slow" : ""}>{overlay}</span>
          </div>
        )}
      </div>
      <figcaption className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5">
        {label ? (
          <span className={`inline-flex items-center gap-1.5 rounded bg-black/65 px-2 py-1 text-[12px] font-medium tnum ${stalled ? "text-slow" : "text-fg"}`}>
            <span aria-hidden className={`size-1.5 rounded-full ${stalled ? "bg-slow" : "bg-crit tick-live"}`} />
            {label}
          </span>
        ) : (
          <span />
        )}
        {st.gotInit && (
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded bg-black/65 px-2.5 text-[13px] font-medium text-fg hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-accent"
            aria-pressed={!muted}
          >
            <Icon name={muted ? "volume-off" : "volume-on"} size={16} />
            {muted ? "Unmute" : "Mute"}
          </button>
        )}
      </figcaption>
    </figure>
  );
}
