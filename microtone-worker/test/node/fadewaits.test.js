// Byte 173 bit 5: the instrument's fade-out waits for its volume envelope
// (engine spec §7.6), Impulse Tracker's rule (IT_MUSIC.ASM
// UpdateVolumeEnvelope; recorded in IT 2.14: a note let go by its New Note
// Action plays a release of 100 ticks to its end, whatever the fade-out).
// Without the bit the fade-out begins at the key-off, FastTracker 2's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";

setSamplingRate(32000);

const C4 = 0x5000, KEY_OFF = 0x0001, WAITS = 0x20, NNA_OFF = 0, NNA_CUT = 1;

/** Instrument 1: a square, a fade-out of 8 ticks, a volume envelope of `nodes`
 *  ([value, minifloat], 0…63); instrument 2 the same, silent. */
function engine({ nodes, sus = 0, loop = 0, waits = true, nna = NNA_CUT }, cells) {
  const eng = new TaudEngine();
  for (let i = 0; i < 256; i++) eng.sampleBin[i] = i < 128 ? 0x40 : 0xc0;
  for (const slot of [1, 2]) {
    const r = new Uint8Array(256), w16 = (o, v) => { r[o] = v & 0xff; r[o + 1] = v >> 8; };
    w16(4, 256); w16(6, 32000); w16(12, 256); r[14] = 1;
    nodes.forEach(([v, t], n) => { r[21 + 2 * n] = v; r[22 + 2 * n] = t; });
    w16(15, 0x2000 | loop); w16(189, sus);
    w16(172, 128); r[173] |= waits ? WAITS : 0;
    r[171] = slot === 1 ? 255 : 0; r[182] = 255; r[186] = nna; r[196] = 255;
    eng.uploadInstrument(slot, r);
  }
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  for (const [row, note, inst] of cells) { pat[row * 8] = note & 255; pat[row * 8 + 1] = note >> 8; pat[row * 8 + 2] = inst; }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64).fill(0xff);
  for (let i = 1; i < 64; i += 2) cue[i] = 0x7f;
  cue[0] = cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6); eng.setMasterVolume(0, 255);     // a row is 0.12 s
  eng.setCuePosition(0, 0); eng.play(0);
  return eng;
}
/** The voice of lane 0 (or the first ghost) at the middle of `row`; null when
 *  it sounds no more. */
function at(eng, row, ghost = false) {
  const out = new Uint8Array(TRACKER_CHUNK * 2), ts = eng.playheads[0].trackerState;
  while (!(ts.rowIndex === row && ts.tickInRow >= 3)) eng.renderChunk(0, out);
  const v = ghost ? ts.backgroundVoices.find((x) => x.active) : ts.voices[0];
  return v?.active ? v : null;
}
const SUSTAIN_1 = 0x20 | 1 << 8 | 1;
// Held at node 1; let go: 0.5 s (four rows) down to 16, where it ends.
const RELEASE = { nodes: [[63, 8], [63, 95], [16, 0]], sus: SUSTAIN_1 };
const LET_GO = [[0, C4, 1], [2, KEY_OFF, 0]];

test("a note let go plays its volume envelope to the end, and fades there", () => {
  const eng = engine(RELEASE, LET_GO);
  assert.equal(at(eng, 1).fadeoutVolume, 1);
  assert.equal(at(eng, 5).fadeoutVolume, 1, "three rows after the key-off, still on its way down");
  assert.ok(at(eng, 6).fadeoutVolume < 1, "at its last node the fade-out has begun");
  assert.equal(at(eng, 9), null, "…and 8 ticks end it");
});

test("without the bit the fade-out begins at the key-off", () => {
  const eng = engine({ ...RELEASE, waits: false }, LET_GO);
  assert.ok(at(eng, 2).fadeoutVolume < 1);
  assert.equal(at(eng, 5), null);
});

test("a held note fades where its envelope ends above 0, but not in a sustain loop", () => {
  const ends = [[63, 64], [32, 0]];                         // 0.25 s
  const eng = engine({ nodes: ends }, [[0, C4, 1]]);
  assert.equal(at(eng, 1).fadeoutVolume, 1);
  assert.ok(at(eng, 2).fadeoutVolume < 1);
  assert.equal(at(eng, 5), null);
  assert.equal(at(engine({ nodes: ends, waits: false }, [[0, C4, 1]]), 9).fadeoutVolume, 1, "without the bit it rings on");
  assert.equal(at(engine({ nodes: ends, sus: SUSTAIN_1 }, [[0, C4, 1]]), 9).fadeoutVolume, 1, "held in its sustain");
});

test("an envelope with a loop never ends: its fade-out begins at the key-off", () => {
  const eng = engine({ nodes: [[63, 8], [40, 8], [63, 0]], loop: 0x20 | 0 << 8 | 2 }, LET_GO);
  assert.equal(at(eng, 1).fadeoutVolume, 1);
  assert.ok(at(eng, 2).fadeoutVolume < 1);
});

test("a note let go by the New Note Action waits as well", () => {
  const cells = [[0, C4, 1], [2, C4, 2]];
  assert.equal(at(engine({ ...RELEASE, nna: NNA_OFF }, cells), 5, true).fadeoutVolume, 1);
  assert.equal(at(engine({ ...RELEASE, nna: NNA_OFF, waits: false }, cells), 5, true), null);
});
