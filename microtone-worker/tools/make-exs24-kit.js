#!/usr/bin/env node
// The EXS24 / Sampler measurement kit (item 416, step 0): the test samples the
// Logic Pro X jobs play, written deterministically, and the checklist.
//
//   node tools/make-exs24-kit.js [OUTDIR]
//
// OUTDIR defaults to /media/torvald/Warehouse/_SOUNDFONTS/EXS24-kit. Nothing
// is committed from it: the WAVs are regenerated bit for bit by this script
// (test/node/exs24-kit.test.js pins their digests).
//
// Every file is mono, 48 kHz, 24-bit PCM, peak −6 dBFS (0.5), with a `smpl`
// chunk that names the root key and one forward loop over the WHOLE file, so a
// sampler that reads loops from a WAV starts looped and one that does not is
// set by hand. The tones are looped in whole periods: the loop's length L and
// its period count K are the smallest that put the pitch within 0.01 cent of
// the key's (`periodsFor`), so the seam is exact and the pitch is the key's;
// the file is that loop repeated up to the stated length.
//
//   noise.wav     10 s, white (uniform, seeded mulberry32)
//   saw-c3.wav    4 s, band-limited saw at C3 (MIDI 60, 261.6256 Hz)
//   sine-c3.wav   4 s, sine at C3
//   step.wav      2 s, a falling ramp +0.5 → −0.5: the loop seam jumps −0.5 → +0.5,
//                 and the VALUE says where in the file a sample came from
//   zones-a.wav   4 s, band-limited square at C2 (MIDI 48): the hollow one
//   zones-b.wav   4 s, band-limited saw at C3: the bright one

import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RATE = 48000;
const PEAK = 0.5;                                  // −6 dBFS

const mulberry32 = (a) => () => {
  a = (a + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const keyHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// The smallest K periods in L whole samples that put the pitch within 0.01 cent.
export function periodsFor(hz) {
  const r = RATE / hz;
  for (let K = 1; K <= 4096; K++) {
    const L = Math.round(K * r);
    const cents = 1200 * Math.log2(L / (K * r));
    if (Math.abs(cents) < 0.01) return { K, L, cents, hz: RATE * K / L };
  }
  throw new Error("no loop for " + hz);
}

// One loop of a band-limited wave (additive, normalised to PEAK), `kind` saw or square.
function toneLoop(kind, hz) {
  const { K, L } = periodsFor(hz);
  const top = Math.floor((L / K - 1) / 2);         // harmonics strictly below Nyquist
  const x = new Float64Array(L);
  for (let h = 1; h <= top; h++) {
    if (kind === "square" && h % 2 === 0) continue;
    const a = 1 / h, w = 2 * Math.PI * h * K / L;
    for (let n = 0; n < L; n++) x[n] += a * Math.sin(w * n);
  }
  return { x: norm(x), K, L };
}
function sineLoop(hz) {
  const { K, L } = periodsFor(hz);
  const x = new Float64Array(L);
  for (let n = 0; n < L; n++) x[n] = Math.sin(2 * Math.PI * K * n / L);
  return { x: norm(x), K, L };
}
function norm(x) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  return x.map((v) => v * PEAK / m);
}
const repeat = (loop, seconds) => {
  const M = Math.max(1, Math.round(seconds * RATE / loop.length));
  const out = new Float64Array(M * loop.length);
  for (let m = 0; m < M; m++) out.set(loop, m * loop.length);
  return out;
};

// RIFF/WAVE, mono 24-bit PCM, `smpl` with one forward loop over the whole file.
export function wav24(x, root) {
  const n = x.length, data = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-8388608, Math.min(8388607, Math.round(x[i] * 8388607)));
    data.writeIntLE(v, i * 3, 3);
  }
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(RATE, 4);
  fmt.writeUInt32LE(RATE * 3, 8); fmt.writeUInt16LE(3, 12); fmt.writeUInt16LE(24, 14);
  const smpl = Buffer.alloc(36 + 24);
  smpl.writeUInt32LE(Math.round(1e9 / RATE), 8);   // sample period, ns
  smpl.writeUInt32LE(root, 12);                    // MIDI unity note
  smpl.writeUInt32LE(1, 28);                       // one loop
  smpl.writeUInt32LE(0, 36 + 4);                   // forward
  smpl.writeUInt32LE(0, 36 + 8);                   // start
  smpl.writeUInt32LE(n - 1, 36 + 12);              // end (inclusive)
  const chunk = (id, b) => {
    const h = Buffer.alloc(8);
    h.write(id, 0, "ascii"); h.writeUInt32LE(b.length, 4);
    return Buffer.concat([h, b, b.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const body = Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", fmt), chunk("smpl", smpl), chunk("data", data)]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "ascii"); head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export function kitFiles() {
  const rnd = mulberry32(0x4558533);
  const noise = new Float64Array(10 * RATE);
  for (let i = 0; i < noise.length; i++) noise[i] = (rnd() * 2 - 1) * PEAK;

  const saw = toneLoop("saw", keyHz(60)), sine = sineLoop(keyHz(60));
  const za = toneLoop("square", keyHz(48)), zb = toneLoop("saw", keyHz(60));
  const L = 2 * RATE, step = new Float64Array(L);
  for (let i = 0; i < L; i++) step[i] = PEAK - (2 * PEAK) * i / (L - 1);

  return {
    "noise.wav": wav24(noise, 60),
    "saw-c3.wav": wav24(repeat(saw.x, 4), 60),
    "sine-c3.wav": wav24(repeat(sine.x, 4), 60),
    "step.wav": wav24(step, 60),
    "zones-a.wav": wav24(repeat(za.x, 4), 48),
    "zones-b.wav": wav24(repeat(zb.x, 4), 60),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? "/media/torvald/Warehouse/_SOUNDFONTS/EXS24-kit";
  mkdirSync(out, { recursive: true });
  for (const [name, bytes] of Object.entries(kitFiles())) {
    writeFileSync(`${out}/${name}`, bytes);
    console.log(`${name}  ${(bytes.length / 1024).toFixed(0)} KiB`);
  }
  for (const [k, hz] of [["C3", keyHz(60)], ["C2", keyHz(48)]]) {
    const p = periodsFor(hz);
    console.log(`${k}: ${hz.toFixed(4)} Hz, loop ${p.L} frames = ${p.K} periods, ${p.hz.toFixed(4)} Hz (${p.cents.toFixed(4)} cent)`);
  }
  writeFileSync(`${out}/CHECKLIST.md`,
    readFileSync(new URL("./exs24-kit-checklist.md", import.meta.url)));
  console.log("CHECKLIST.md");
}
