#!/usr/bin/env node
// The EXS24 measurement job, batches 2 and 3 (item 416): the MIDI files their checklists
// play, written deterministically, and the checklists.
//
//   node tools/make-exs24-midi.js [OUTDIR]
//
// OUTDIR defaults to /media/torvald/Warehouse/_SOUNDFONTS/EXS24-kit. The files
// go to OUTDIR/midi/, the checklists to OUTDIR/CHECKLIST-2.md … CHECKLIST-5.md. 120 BPM, 480 per
// quarter: one second is 960 ticks, so a note's time in the checklist is its
// time in the bounce. Channel 1, note numbers as MIDI says (48 is what the
// first batch's "C3" was: the user's middle C is C4, the roots were set to it).

import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TPS = 960;                                   // ticks a second at 120 BPM

const vlq = (n) => {
  const out = [n & 0x7f];
  while ((n >>= 7) > 0) out.unshift((n & 0x7f) | 0x80);
  return out;
};

/** A format-0 file of `notes` [{at, len, key, vel}] (seconds). The track ends
 *  `tail` seconds after the last note, so a bounce that follows the region
 *  has room for the release. */
export function smf(notes, tail = 1) {
  const ev = [];
  for (const n of notes) {
    ev.push({ t: Math.round(n.at * TPS), o: 1, b: [0x90, n.key, n.vel] });
    ev.push({ t: Math.round((n.at + n.len) * TPS), o: 0, b: [0x80, n.key, 0] });
  }
  ev.sort((a, b) => a.t - b.t || a.o - b.o);
  const track = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20];           // 500000 µs a quarter
  let t = 0;
  for (const e of ev) { track.push(...vlq(e.t - t), ...e.b); t = e.t; }
  const end = Math.round((Math.max(...notes.map((n) => n.at + n.len)) + tail) * TPS);
  track.push(...vlq(end - t), 0xff, 0x2f, 0x00);
  const be32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...be32(6), 0, 0, 0, 1, 0x01, 0xe0,
    0x4d, 0x54, 0x72, 0x6b, ...be32(track.length), ...track]);
}

const N = 48;                                       // the roots' key
const each = (keys, vels, every, len) => keys.map((key, i) => ({ at: i * every, len, key, vel: vels[i] }));

/** name → { notes, bounce }: `bounce` is how long the checklist asks the bounce to run. */
export const MIDI = {
  "hold4":          { notes: [{ at: 0, len: 4, key: N, vel: 127 }], bounce: 7 },
  "hold2":          { notes: [{ at: 0, len: 2, key: N, vel: 127 }], bounce: 6 },
  "hold11":         { notes: [{ at: 0, len: 11, key: N, vel: 127 }], bounce: 13 },
  "keys-c1-c3-c5":  { notes: each([24, 48, 72], [127, 127, 127], 2, 1.5), bounce: 6.5 },
  "vel-1-64-127-long": { notes: [1, 64, 127].map((vel, i) => ({ at: 10 * i, len: 8, key: N, vel })), bounce: 29 },
  "vel-1-64-127":   { notes: each([N, N, N], [1, 64, 127], 2, 1.5), bounce: 6.5 },
  "repeat30":       { notes: Array.from({ length: 30 }, (_, i) => ({ at: i * 0.5, len: 0.3, key: N, vel: 127 })), bounce: 16 },
  "legato-glide":   { notes: [{ at: 0, len: 6, key: N, vel: 100 }, { at: 1, len: 6, key: N + 12, vel: 100 }], bounce: 9 },
};

export const midiFiles = () => Object.fromEntries(Object.entries(MIDI).map(([k, v]) => [k + ".mid", smf(v.notes, v.bounce - Math.max(...v.notes.map((n) => n.at + n.len)))]));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? "/media/torvald/Warehouse/_SOUNDFONTS/EXS24-kit";
  mkdirSync(out + "/midi", { recursive: true });
  for (const [name, bytes] of Object.entries(midiFiles())) {
    writeFileSync(`${out}/midi/${name}`, bytes);
    console.log(`midi/${name}  ${bytes.length} bytes`);
  }
  writeFileSync(`${out}/CHECKLIST-2.md`, readFileSync(new URL("./exs24-kit-checklist-2.md", import.meta.url)));
  console.log("CHECKLIST-2.md");
  writeFileSync(`${out}/CHECKLIST-3.md`, readFileSync(new URL("./exs24-kit-checklist-3.md", import.meta.url)));
  console.log("CHECKLIST-3.md");
  writeFileSync(`${out}/CHECKLIST-4.md`, readFileSync(new URL("./exs24-kit-checklist-4.md", import.meta.url)));
  console.log("CHECKLIST-4.md");
  writeFileSync(`${out}/CHECKLIST-5.md`, readFileSync(new URL("./exs24-kit-checklist-5.md", import.meta.url)));
  console.log("CHECKLIST-5.md");
}
