// Compressed-section codec. TSVM's CompressorDelegate sniffs the 4-byte magic
// on decompress (gzip 1F 8B 08 vs zstd 28 B5 2F FD, CompressorDelegate.kt:99-122)
// and — despite the "gzip" JS namespace — WRITES zstd (CompressorDelegate.kt:106).
// We decompress both. comp() writes gzip: synchronous, for the byte view
// writeTaud makes. A save writes Zstandard instead, through zstd.js.

import { gzipSync, gunzipSync } from "../vendor/fflate.esm.js";
import { decompress as zstdDecompress } from "../vendor/fzstd.esm.js";

/** Decompress a gzip- or zstd-compressed section (auto-detected by magic). */
export function decomp(bytes, expectedSize) {
  if (bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) {
    return gunzipSync(bytes);
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd
  ) {
    if (!expectedSize) return zstdDecompress(bytes);
    // `expectedSize` is the least the section holds (a short one comes back
    // zero-padded to it); a sample image may hold more (a pool of 16…256 MiB,
    // item 427), which the frame's content size says.
    const size = zstdContentSize(bytes);
    if (size !== null) {
      // fzstd works in the end of the buffer it is given and leaves its scratch
      // there, so what lies past the content is blanked.
      return zstdDecompress(bytes, new Uint8Array(Math.max(size, expectedSize))).fill(0, size);
    }
    const out = zstdDecompress(bytes);
    if (out.length >= expectedSize) return out;
    const padded = new Uint8Array(expectedSize);
    padded.set(out);
    return padded;
  }
  throw new Error(
    `taud: unknown compression magic ${bytes[0]?.toString(16)} ${bytes[1]?.toString(16)}`
  );
}

/** Compress a section for writeTaud (gzip; every loader sniffs the magic).
 *  mtime 0 like the *2taud converters — without it fflate stamps the current
 *  time into the gzip header and toBytes() stops being deterministic. */
export function comp(bytes) {
  return gzipSync(bytes, { mtime: 0 });
}

/** The content size a Zstandard frame header declares (RFC 8878 §3.1.1.1),
 *  or null when it declares none. */
export function zstdContentSize(b) {
  if (b.length < 6) return null;
  const fhd = b[4];
  const fcsFlag = fhd >>> 6, single = (fhd >>> 5) & 1, did = fhd & 3;
  let o = 5 + (single ? 0 : 1) + [0, 1, 2, 4][did];
  const n = fcsFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
  if (n === 0 || o + n > b.length) return null;
  let v = 0;
  for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i];
  return n === 2 ? v + 256 : v;
}
