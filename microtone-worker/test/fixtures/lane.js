// One lane of a format-3 song in an engine of its own, and a look at its voice
// tick by tick.

import { TaudEngine } from "../../core/engine/engine.js";
import { CELL_BYTES_WIDE, PATTERN_BYTES_WIDE, TRACKER_CHUNK } from "../../core/engine/constants.js";

export const TICK = 960; // 125 BPM at 48 kHz
export const SET = 0, UP = 1, DOWN = 2, FINE = 3;
export const C4 = 0x5000;

/** An engine at format 3 playing one lane of `cells` ({row: cell}); instrument
 *  1 is a loop, `len` frames long, or a one-shot. */
export function play(cells, { loop = true, len = 1000, lanes = [cells], speed = 6, rec: more = {} } = {}) {
  const eng = new TaudEngine();
  eng.setCellFormat(true);
  for (let i = 0; i < 20000; i++) eng.sampleBin[i] = 128 + ((i % 100) - 50);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, len); w16(6, 48000); w16(12, loop ? len : 0);
  rec[14] = loop ? 1 : 0;
  rec[21] = 0x3f; rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = 255;
  for (const [k, v] of Object.entries(more)) rec[k] = v;
  eng.uploadInstrument(1, rec);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  lanes.forEach((rows, lane) => {
    const pat = new Uint8Array(PATTERN_BYTES_WIDE);
    for (let r = 0; r < 64; r++) {
      const o = r * CELL_BYTES_WIDE, c = rows[r] ?? {};
      const [vsel, vval] = c.vol ?? [FINE, 0];
      pat[o] = (c.note ?? 0) & 0xff; pat[o + 1] = (c.note ?? 0) >> 8;
      pat[o + 2] = c.inst ?? (c.note ? 1 : 0);
      pat[o + 3] = vval;
      pat[o + 8] = (vsel << 4) | FINE;
      const [[op, arg] = [0, 0], [op2, arg2] = [0, 0]] = c.fx ?? [];
      pat[o + 5] = op; pat[o + 6] = arg & 0xff; pat[o + 7] = arg >> 8;
      pat[o + 10] = op2; pat[o + 11] = arg2 & 0xff; pat[o + 12] = arg2 >> 8;
    }
    eng.uploadPattern(lane, pat);
    cue[lane * 2] = lane; cue[lane * 2 + 1] = 0;
  });
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125);
  eng.setTickRate(0, speed);
  eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
  return eng;
}

export const lane0 = (eng) => eng.playheads[0].trackerState.voices[0];

/** `read(voice)` on the first frame of each of `n` ticks. */
export function perTick(eng, n, read) {
  const out = new Uint8Array(TRACKER_CHUNK * 2), got = [];
  const run = (frames) => { for (let left = frames; left > 0; left -= TRACKER_CHUNK) eng.renderFrames(0, Math.min(left, TRACKER_CHUNK), out); };
  run(1);
  for (let t = 0; t < n; t++) { got.push(read(lane0(eng))); run(TICK); }
  return got;
}
