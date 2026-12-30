import { base58, base64 } from "@scure/base";

const utf8 = new TextEncoder();

export const toBase58 = (b: Uint8Array): string => base58.encode(b);
export const fromBase58 = (s: string): Uint8Array => base58.decode(s);
export const toBase64 = (b: Uint8Array): string => base64.encode(b);
export const fromBase64 = (s: string): Uint8Array => base64.decode(s);

/**
 * Joins strings into one unambiguous byte string: every part is UTF-8 with a
 * 4-byte length in front, so two different lists can never encode the same.
 */
export function encodeParts(parts: string[]): Uint8Array {
  const chunks = parts.map((p) => utf8.encode(p));
  const out = new Uint8Array(chunks.reduce((n, c) => n + 4 + c.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const c of chunks) {
    view.setUint32(at, c.length);
    out.set(c, at + 4);
    at += 4 + c.length;
  }
  return out;
}
