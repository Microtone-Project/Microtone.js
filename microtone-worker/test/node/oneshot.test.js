// One-shot samples (loop mode 3, engine spec §8.2) play to their end whatever
// the key does: a key-off passes them by, so neither the fadeout nor the
// envelope's release starts (item 392). Before, mode 3 was mode 0 to the
// letter, and a one-shot with a fadeout stopped at its key-off.
//
// The instrument here is built so that a key-off is AUDIBLE: fadeout 1024 —
// "kill on key-off" — so a voice that took the key-off is gone a tick later,
// and one that did not still plays its sample to the end.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";

setSamplingRate(32000);

const SAMPLE_LEN = 8000;   // a quarter of a second at rate 1.0
const TICK = 640;          // 125 BPM at 32 kHz
const ROW = 6 * TICK;

/** Slot 1: a SAMPLE_LEN-byte sample at playback rate 1.0, loop mode `loopMode`,
 *  fadeout 1024 (one tick after a key-off). */
function makeEngine(loopMode) {
  const eng = new TaudEngine();
  for (let i = 0; i < SAMPLE_LEN; i++) eng.sampleBin[i] = 0x80 + ((i & 1) ? 60 : -60);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(4, SAMPLE_LEN);
  w16(6, 32000);
  w16(10, 0);
  w16(12, SAMPLE_LEN);
  rec[14] = loopMode;
  rec[21] = 0x3f;     // vol env node 0 = full
  rec[171] = 255;
  rec[172] = 0x00;    // fadeout 1024: $400 — low byte 0…
  rec[173] = 0x04;    // …high nibble 4
  rec[196] = 255;
  eng.uploadInstrument(1, rec);
  return eng;
}

/** Row 0: C4 on instrument 1. Row 1: `row1` — a note word (a sentinel), and
 *  optionally an effect [opcode, argument]. */
function loadRows(eng, row1Note, row1Effect = null) {
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  pat[0] = 0x00; pat[1] = 0x50; pat[2] = 1;
  pat[8] = row1Note & 0xff; pat[9] = row1Note >> 8;
  if (row1Effect) {
    pat[8 + 5] = row1Effect[0];
    pat[8 + 6] = row1Effect[1] & 0xff;
    pat[8 + 7] = row1Effect[1] >> 8;
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0x00; cue[1] = 0x00;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
}

function render(eng, samples) {
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  for (let i = 0; i < Math.ceil(samples / TRACKER_CHUNK); i++) eng.renderChunk(0, buf);
}

const voiceOf = (eng) => eng.playheads[0].trackerState.voices[0];

/** Where the lane's voice stands two rows in: past row 1's key-off by a row. */
function afterKeyOff(loopMode, row1Note = 0x0001, row1Effect = null) {
  const eng = makeEngine(loopMode);
  loadRows(eng, row1Note, row1Effect);
  render(eng, ROW * 2);
  const v = voiceOf(eng);
  return { active: v.active, keyOff: v.keyOff, pos: v.samplePos, fade: v.fadeoutVolume };
}

test("a key-off ends a plain sample (mode 0) — the fadeout runs", () => {
  const v = afterKeyOff(0);
  assert.equal(v.active, false, "fadeout 1024 cuts it a tick after the key-off");
});

test("a key-off passes a one-shot (mode 3) by: it plays on, unreleased", () => {
  const v = afterKeyOff(3);
  assert.equal(v.active, true, "still sounding a row after the key-off");
  assert.equal(v.keyOff, false, "never released");
  assert.equal(v.fade, 1, "no fadeout");
  assert.ok(v.pos > ROW * 1.5, `…and still playing through its sample (at ${v.pos})`);
});

test("a one-shot ends at its own end, as mode 0 does", () => {
  const eng = makeEngine(3);
  loadRows(eng, 0x0001);
  render(eng, SAMPLE_LEN + ROW);
  assert.equal(voiceOf(eng).active, false);
});

test("S $Dxny's key-off and release actions pass a one-shot by too", () => {
  // Row 1 sounds C4 again with S $D001 (key-off one tick after the note) or
  // S $D041 (release one tick after it).
  for (const arg of [0xd001, 0xd041]) {
    const plain = afterKeyOff(0, 0x5000, [0x1c, arg]);
    const shot = afterKeyOff(3, 0x5000, [0x1c, arg]);
    assert.equal(plain.active, false, `S $${arg.toString(16)}: mode 0 is released`);
    assert.equal(shot.active, true, `S $${arg.toString(16)}: the one-shot plays on`);
  }
});

test("a note cut and a note fade still end a one-shot", () => {
  assert.equal(afterKeyOff(3, 0x0002).active, false, "note cut");
  assert.equal(afterKeyOff(3, 0x0003).active, false, "note fade");
});
