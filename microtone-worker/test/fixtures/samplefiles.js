// Sample files besides WAV, for samplefiles.py (and sfz2sf2.py through it).
//
// AIFF and AIFF-C are written here (aiff()). FLAC and Ogg Vorbis need their
// encoders, so they are COMMITTED in test/fixtures/samples/, made from the WAVs
// sources() gives (deterministic) — to make them again, write those WAVs out
// and run, in that folder:
//
//   flac -8 -b 1152 --keep-foreign-metadata -o mono16-loop.flac mono16-loop.wav
//   flac -5 -b 576 -o stereo24.flac stereo24.wav
//   oggenc -Q -q 3 -o tone.ogg tone.wav
//   oggdec -Q -R -b 16 -e 0 -s 1 -o tone.ogg.s16 tone.ogg
//
// (flac 1.5.0, vorbis-tools 1.4.3). tone.ogg.s16 is libvorbis's
// own decode, raw 16-bit little-endian, the reference the reader is held to.

import { wav } from "./sfz.js";

/** A deterministic noise in −1…1 (a 32-bit LCG). */
function noise(n, seed) {
  const out = new Float64Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x / 2147483648 - 1;
  }
  return out;
}

/** The sources' channels, in 16-bit units (wav() rounds them; 24-bit ×256). */
export function signals() {
  const mono = new Float64Array(6000);
  const n1 = noise(6000, 7);
  for (let i = 0; i < 6000; i++) {
    mono[i] = 8000 * Math.sin((2 * Math.PI * 440 * i) / 44100) + 600 * n1[i];
  }
  const l = new Float64Array(3000), r = new Float64Array(3000);
  const n2 = noise(3000, 11);
  for (let i = 0; i < 3000; i++) {
    l[i] = 12000 * Math.sin((2 * Math.PI * 261.6 * i) / 48000) + 40 * n2[i];
    r[i] = 11000 * Math.sin((2 * Math.PI * 262.6 * i) / 48000 + 0.3) - 40 * n2[i];
  }
  const tone = new Float64Array(6615);
  const n3 = noise(6615, 3);
  for (let i = 0; i < 6615; i++) {
    const env = Math.exp(-i / 3000);
    tone[i] = env * (9000 * Math.sin((2 * Math.PI * 330 * i) / 22050) +
                     4000 * Math.sin((2 * Math.PI * 990 * i) / 22050)) + 300 * n3[i];
  }
  return { mono, stereo: [l, r], tone };
}

/** The WAVs the committed FLAC and Ogg files were made from. */
export function sources() {
  const s = signals();
  return {
    "mono16-loop.wav": wav([s.mono], { rate: 44100, loop: [1000, 4999], unity: 69 }),
    "stereo24.wav": wav(s.stereo, { rate: 48000, bits: 24 }),
    "tone.wav": wav([s.tone], { rate: 22050 }),
  };
}

const enc = (s) => new TextEncoder().encode(s);

/** An IEEE 754 80-bit extended number, big-endian (AIFF's sampleRate). */
function extended80(v) {
  const out = new Uint8Array(10);
  if (v === 0) return out;
  let e = Math.floor(Math.log2(v));
  if (2 ** e > v) e -= 1;
  if (2 ** (e + 1) <= v) e += 1;
  const mant = BigInt(Math.round(v * 2 ** (63 - e)));
  const se = e + 16383;
  out[0] = se >> 8; out[1] = se & 0xff;
  for (let i = 0; i < 8; i++) out[2 + i] = Number((mant >> BigInt(8 * (7 - i))) & 0xffn);
  return out;
}

/**
 * An AIFF (or AIFF-C) file of `channels` arrays of integer sample values at
 * `bits` (1…32, written left-justified in whole bytes; 8-bit signed), or of
 * floats (±1) for fl32/fl64.
 *   compression  null (AIFF) or an AIFF-C type: "NONE", "sowt", "fl32", "fl64", "ima4"…
 *   loop         [begin, end) frames → MARK + INST sustain loop (mode 1)
 *   baseNote     INST's base note
 *   offset       SSND's offset (that many bytes of padding before the data)
 */
export function aiff(channels, { rate = 44100, bits = 16, compression = null, loop = null,
                                 baseNote = null, offset = 0 } = {}) {
  const n = channels[0].length, c = channels.length;
  const float = compression === "fl32" || compression === "fl64";
  const width = float ? (compression === "fl32" ? 4 : 8) : Math.ceil(bits / 8);
  const data = new Uint8Array(n * c * width);
  const dv = new DataView(data.buffer);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) {
      const o = (i * c + k) * width;
      const x = channels[k][i];
      if (compression === "fl32") dv.setFloat32(o, x, false);
      else if (compression === "fl64") dv.setFloat64(o, x, false);
      else {
        // left-justified: the value at `bits`, shifted up to the container
        let v = BigInt.asUintN(8 * width, BigInt(x) << BigInt(8 * width - bits));
        const bytes = [];
        for (let b = 0; b < width; b++) bytes.push(Number((v >> BigInt(8 * (width - 1 - b))) & 0xffn));
        if (compression === "sowt") bytes.reverse();
        for (let b = 0; b < width; b++) data[o + b] = bytes[b];
      }
    }
  }
  const chunks = [];
  const comm = new Uint8Array(compression ? 24 : 18);
  const cv = new DataView(comm.buffer);
  cv.setInt16(0, c); cv.setUint32(2, n); cv.setInt16(6, float ? (width * 8) : bits);
  comm.set(extended80(rate), 8);
  if (compression) { comm.set(enc(compression), 18); comm[22] = 0; } // empty pstring, padded
  chunks.push(["COMM", comm]);
  if (compression) chunks.push(["FVER", new Uint8Array([0xa2, 0x80, 0x51, 0x40])]);
  if (loop) {
    // two markers: id 1 at begin ("beg"), id 2 at end ("end"); each pstring padded even
    const mk = new Uint8Array(2 + 2 * (6 + 4));
    const mv = new DataView(mk.buffer);
    mv.setUint16(0, 2);
    mv.setInt16(2, 1); mv.setUint32(4, loop[0]); mk[8] = 3; mk.set(enc("beg"), 9);
    mv.setInt16(12, 2); mv.setUint32(14, loop[1]); mk[18] = 3; mk.set(enc("end"), 19);
    chunks.push(["MARK", mk]);
  }
  if (loop || baseNote != null) {
    const inst = new Uint8Array(20);
    const iv = new DataView(inst.buffer);
    inst[0] = baseNote ?? 60; inst[2] = 0; inst[3] = 127; inst[4] = 1; inst[5] = 127;
    if (loop) { iv.setInt16(8, 1); iv.setInt16(10, 1); iv.setInt16(12, 2); }
    chunks.push(["INST", inst]);
  }
  const ssnd = new Uint8Array(8 + offset + data.length);
  new DataView(ssnd.buffer).setUint32(0, offset);
  ssnd.set(data, 8 + offset);
  chunks.push(["SSND", ssnd]);
  const size = 4 + chunks.reduce((s, [, d]) => s + 8 + d.length + (d.length & 1), 0);
  const out = new Uint8Array(8 + size);
  const o = new DataView(out.buffer);
  out.set(enc("FORM"), 0); o.setUint32(4, size); out.set(enc(compression ? "AIFC" : "AIFF"), 8);
  let p = 12;
  for (const [id, d] of chunks) {
    out.set(enc(id), p); o.setUint32(p + 4, d.length); out.set(d, p + 8);
    p += 8 + d.length + (d.length & 1);
  }
  return out;
}
