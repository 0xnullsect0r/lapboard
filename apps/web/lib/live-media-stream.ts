import "server-only";
import { shareValid, subscribe } from "@/lib/live";
import { mediaStart, subscribeMedia } from "@/lib/live-media";
import { encodeFrame, FRAME } from "@/lib/live-media-shared";

export const MEDIA_HEARTBEAT_MS = 10_000;

export const MEDIA_HEADERS = {
  "Content-Type": "application/octet-stream",
  // no-transform also keeps the Node server's gzip from holding chunks back
  "Cache-Control": "no-cache, no-transform",
  // Nginx (Proxy Manager): pass each chunk straight through, don't buffer
  "X-Accel-Buffering": "no",
};

/**
 * The live video for one viewer: the current init and the newest fragments, then every init and
 * fragment as the phone posts them, and a heartbeat frame every 10 s. A share-link viewer is cut
 * off when the link is revoked or expires. Released when the client goes away.
 */
export function liveMediaStream(id: string, o: { share: string | null; signal?: AbortSignal; heartbeatMs?: number; valid?: () => boolean }): ReadableStream<Uint8Array> {
  const viaShare = o.share != null || o.valid != null;
  const valid = o.valid ?? (() => shareValid(id, o.share));
  let cleanup = () => {};
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      let done = false;
      const close = () => {
        cleanup();
        try {
          ctrl.close();
        } catch {}
      };
      const write = (b: Uint8Array) => {
        if (done) return;
        try {
          ctrl.enqueue(b);
        } catch {
          cleanup();
        }
      };
      const start = mediaStart(id);
      if (start.init) {
        write(encodeFrame(FRAME.INIT, { epoch: start.init.epoch, codecs: start.init.codecs, quality: start.init.quality }, start.init.data));
        for (const f of start.frags) write(encodeFrame(FRAME.FRAG, { epoch: f.epoch, seq: f.seq, durMs: f.durMs }, f.data));
      } else write(encodeFrame(FRAME.HEARTBEAT, {}));
      const unMedia = subscribeMedia(id, (m) => {
        if (m.kind === "init") write(encodeFrame(FRAME.INIT, { epoch: m.init.epoch, codecs: m.init.codecs, quality: m.init.quality }, m.init.data));
        else write(encodeFrame(FRAME.FRAG, { epoch: m.frag.epoch, seq: m.frag.seq, durMs: m.frag.durMs }, m.frag.data));
      });
      const unLive = subscribe(id, (m) => {
        if (m.event === "revoked" && viaShare) close();
      });
      const hb = setInterval(() => {
        if (viaShare && !valid()) return close();
        write(encodeFrame(FRAME.HEARTBEAT, {}));
      }, o.heartbeatMs ?? MEDIA_HEARTBEAT_MS);
      const onAbort = () => close();
      cleanup = () => {
        if (done) return;
        done = true;
        clearInterval(hb);
        unMedia();
        unLive();
        o.signal?.removeEventListener("abort", onAbort);
      };
      if (o.signal?.aborted) return close();
      o.signal?.addEventListener("abort", onAbort);
    },
    cancel() {
      cleanup();
    },
  });
}
