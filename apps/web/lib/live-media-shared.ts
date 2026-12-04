/**
 * The viewer stream's framing (docs/spec/live.md), shared by the server route and the browser
 * player: `[kind u8][metaLen u16 BE][dataLen u32 BE][meta JSON][data]`.
 */
export const FRAME = { HEARTBEAT: 0, INIT: 1, FRAG: 2 } as const;
export const HEADER_BYTES = 7;
/** Larger frames than this are a broken stream. */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;

export type InitMeta = { epoch: number; codecs: string; quality: string };
export type FragMeta = { epoch: number; seq: number; durMs: number };
export type Frame =
  | { kind: typeof FRAME.HEARTBEAT; meta: Record<string, unknown>; data: Uint8Array }
  | { kind: typeof FRAME.INIT; meta: InitMeta; data: Uint8Array }
  | { kind: typeof FRAME.FRAG; meta: FragMeta; data: Uint8Array };

export function encodeFrame(kind: number, meta: unknown, data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const m = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(HEADER_BYTES + m.length + data.length);
  const v = new DataView(out.buffer);
  v.setUint8(0, kind);
  v.setUint16(1, m.length);
  v.setUint32(3, data.length);
  out.set(m, HEADER_BYTES);
  out.set(data, HEADER_BYTES + m.length);
  return out;
}

/** Splits a byte stream into frames as chunks arrive (chunks may cut frames anywhere). */
export class FrameReader {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): Frame[] {
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf);
    b.set(chunk, this.buf.length);
    const out: Frame[] = [];
    let p = 0;
    const dec = new TextDecoder();
    while (b.length - p >= HEADER_BYTES) {
      const v = new DataView(b.buffer, b.byteOffset + p);
      const kind = v.getUint8(0);
      const ml = v.getUint16(1);
      const dl = v.getUint32(3);
      if (ml + dl > MAX_FRAME_BYTES) throw new Error("frame too large");
      if (b.length - p < HEADER_BYTES + ml + dl) break;
      const meta = JSON.parse(dec.decode(b.subarray(p + HEADER_BYTES, p + HEADER_BYTES + ml)));
      const data = b.slice(p + HEADER_BYTES + ml, p + HEADER_BYTES + ml + dl);
      out.push({ kind, meta, data } as Frame);
      p += HEADER_BYTES + ml + dl;
    }
    this.buf = b.slice(p);
    return out;
  }
}
