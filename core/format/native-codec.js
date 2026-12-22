// Compression done by the platform's own compiled code, where it has some.
//
// Zstandard: the desktop app's (desktop-qt/src/codec.cpp, a service of its
// loopback server) — upstream's library, on several threads. A 256 MiB sample
// pool packs about five times faster than the WebAssembly encoder manages, the
// trip to the shell and back included, and unpacks in half the time fzstd
// takes without holding up the page. No browser has a Zstandard a page can
// call, so there it is zstd.js and fzstd.
//
// gzip: DecompressionStream, which every current browser has, the desktop
// app's included, so the shell offers none.
//
// Everything here may fail or decline, and the caller then uses the
// JavaScript or WebAssembly codec, whose word on a damaged file is the one a
// person reads. Native unpacking must never be the more trusting: gzip carries a
// CRC, which the stream checks; a Zstandard frame goes to the shell only when it
// carries a checksum, which the shell's own do and zstd.js's do not. Without
// one libzstd lets more damage through than fzstd (codec.h).

import { gunzipSync } from "../vendor/fflate.esm.js";
import { zstdContentSize } from "./compress.js";

/** The shell's codec, or null (every browser, and every worker: the shell
 *  tells pages alone). */
export const ZSTD_URL = globalThis.__MICROTONE_NATIVE__?.codec?.zstd ?? null;

/** Sections that unpack to less than this stay in the page: fzstd and fflate
 *  have done them before a request would be back. */
export const NATIVE_MIN = 1 << 20;

/** The shell's answer to `bytes`. They go as a Blob, which Chromium hands over
 *  several times faster than an array — and which is a copy, taken here. */
async function askShell(query, bytes) {
  const res = await fetch(`${ZSTD_URL}?${query}`, { method: "POST", body: new Blob([bytes]) });
  if (!res.ok) throw new Error(`the shell's codec: ${res.status} ${await res.text().catch(() => "")}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Each of `parts` as a Zstandard frame at `level`, made by the shell; only
 * where ZSTD_URL is. Rejects when it cannot. `onProgress(done, total)` hears of
 * each part as it is done, in bytes of input.
 *
 * The frames are not zstd.js's byte for byte (they carry a checksum, and see
 * codec.h), but as fixed by input and level.
 */
export function packZstdNative(parts, level, onProgress = null) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  let done = 0;
  return Promise.all(parts.map(async (part) => {
    const frame = await askShell(`pack=${level}`, part);
    done += part.length;
    onProgress?.(done, total);
    return frame;
  }));
}

const isGzip = (b) => b.length >= 18 && b[0] === 0x1f && b[1] === 0x8b && b[2] === 0x08;
/** A Zstandard frame with a checksum of its content (RFC 8878 §3.1.1.1.1.5). */
const isCheckedZstd = (b) => b.length >= 6 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd
  && (b[4] & 4) !== 0;

async function gunzipStream(blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A compressed section (gzip or Zstandard, by its magic) unpacked natively, a
 * Zstandard one zero-padded to `atLeast` bytes — or null, when it is small, there is nothing native for it, or it would not unpack.
 */
export async function unpackNative(bytes, atLeast = 0) {
  try {
    if (ZSTD_URL !== null && isCheckedZstd(bytes)) {
      const size = zstdContentSize(bytes);
      if (size === null || size < NATIVE_MIN) return null;
      const out = await askShell("unpack", bytes);
      if (out.length !== size) return null;
      if (out.length >= atLeast) return out;
      const padded = new Uint8Array(atLeast);
      padded.set(out);
      return padded;
    }
    if (isGzip(bytes) && typeof DecompressionStream === "function") {
      const n = bytes.length;   // the last four bytes: the unpacked size (RFC 1952 §2.3.1)
      const size = (bytes[n - 4] | (bytes[n - 3] << 8) | (bytes[n - 2] << 16) | (bytes[n - 1] << 24)) >>> 0;
      return size < NATIVE_MIN ? null : await gunzipStream(new Blob([bytes]));
    }
  } catch (err) {
    console.warn(`unpacking in the page instead: ${err.message}`);
  }
  return null;
}

/** A gzip file (a Uint8Array or a Blob) unpacked, natively where that works. */
export async function gunzip(file) {
  const blob = file instanceof Blob ? file : new Blob([file]);
  if (typeof DecompressionStream === "function") {
    try {
      return await gunzipStream(blob);
    } catch { /* damaged, or something after its end: fflate reads it or says why */ }
  }
  return gunzipSync(new Uint8Array(await blob.arrayBuffer()));
}
