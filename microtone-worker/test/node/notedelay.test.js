// `S $Dxny` on a glide row, and with a zero delay (Note Effects: "`S D0**` plays the note normally
// on tick 0"). The row pass used to defer ANY row naming the effect, x = 0
// included, to the tick events — which run from tick 1 — so the note was never
// triggered at all: ProTracker's ED0 and FastTracker's Kxx (both converted to
// `S $D0…`) silenced the note on their row. Now only a delay defers; the
// action `$n` after `$y` ticks is scheduled either way.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";

setSamplingRate(32000);

const SAMPLE_LEN = 32000;
const TICK = 640;          // 125 BPM at 32 kHz

/** Slot 1: a long sample, fadeout 1024 (a key-off ends it a tick later). */
function makeEngine() {
  const eng = new TaudEngine();
  for (let i = 0; i < SAMPLE_LEN; i++) eng.sampleBin[i] = 0x80 + ((i & 1) ? 60 : -60);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(4, SAMPLE_LEN);
  w16(6, 32000);
  w16(12, SAMPLE_LEN);
  rec[21] = 0x3f;
  rec[171] = 255;
  rec[173] = 0x04;    // fadeout $400
  rec[196] = 255;
  eng.uploadInstrument(1, rec);
  return eng;
}

/** Row 0: C4 on instrument 1 with S `arg` (or no effect). Speed 6. */
function play(eng, arg) {
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  pat[0] = 0x00; pat[1] = 0x50; pat[2] = 1;
  if (arg !== null) { pat[5] = 0x1c; pat[6] = arg & 0xff; pat[7] = arg >> 8; }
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

test("S $D000 plays the note on tick 0, as a row without it does", () => {
  const plain = makeEngine(), zero = makeEngine();
  play(plain, null);
  play(zero, 0xd000);
  render(plain, TICK * 2);
  render(zero, TICK * 2);
  assert.equal(voiceOf(zero).active, true, "the note sounds");
  assert.equal(voiceOf(zero).samplePos, voiceOf(plain).samplePos, "…from the same moment");
});

test("S $D00y keys the note off y ticks after it triggered on tick 0 (FastTracker's Kxx)", () => {
  const eng = makeEngine();
  play(eng, 0xd003);
  render(eng, TICK * 2);
  assert.equal(voiceOf(eng).active, true, "sounding before the key-off");
  assert.equal(voiceOf(eng).keyOff, false);
  render(eng, TICK * 3);
  assert.equal(voiceOf(eng).keyOff, true, "released on tick 3");
});

test("a real delay still defers the note", () => {
  const eng = makeEngine();
  play(eng, 0xd200);
  render(eng, TICK);
  assert.equal(voiceOf(eng).active, false, "silent before tick 2");
  render(eng, TICK * 3);
  assert.equal(voiceOf(eng).active, true, "sounding after it");
});

test("a glide row's S $D0ny still keys off: the action is the row's, glide or not", () => {
  // Row 0: C4. Row 1: D4 with G $0010 (slot 1) and S $D003 (slot 2) — the lane
  // is sounding, so the row glides instead of triggering, and keys off on tick 3.
  const eng = makeEngine();
  eng.setCellFormat(true);
  const pat = new Uint8Array(1024);
  for (let r = 0; r < 64; r++) pat[r * 16 + 8] = 0x33;
  pat[0] = 0x00; pat[1] = 0x50; pat[2] = 1;
  pat[16] = 0x00; pat[17] = 0x52;
  pat[16 + 5] = 0x10; pat[16 + 6] = 0x10; pat[16 + 7] = 0x00;    // G $0010
  pat[16 + 10] = 0x1c; pat[16 + 11] = 0x03; pat[16 + 12] = 0xd0; // S $D003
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
  render(eng, TICK * 8);
  assert.equal(voiceOf(eng).keyOff, false, "gliding, not yet released (row 1, tick 2)");
  assert.ok(voiceOf(eng).tonePortaTarget > 0x5000, "…towards D4");
  render(eng, TICK * 2);
  assert.equal(voiceOf(eng).keyOff, true, "released on row 1's tick 3");
});
