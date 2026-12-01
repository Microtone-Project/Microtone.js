// Item 395 — SUMMED operators (engine spec §5.5.1 "Summed operators"): an
// operator that only adds into a rack (or is multiplied by Easy Mode's
// constant principal) and whose cycle stays clear of the engine's Nyquist
// frequency is read once an output frame and added after the rack's low-pass,
// a frame late, instead of N times a frame through it. What is pinned: which
// operators a program lets go (the C rule itself, through the engine's
// parts), which a note takes (its sample, its pitch), that a split rack
// sounds like the same rack run whole at its own rate, and that a released
// note carries its split.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";
import { buildMetaRecord, makeMetaLayer, FmOp, META_TYPE_FM, FM_WORD_MOD, FM_WORD_FB } from "../../core/engine/inst.js";
import { engineParts } from "../fixtures/engine-parts.js";

const { ADD, MUL, NEG, DUP } = FmOp;
const MOD = (k) => FM_WORD_MOD | k;
const FB = (k) => FM_WORD_FB | k;

test("a program lets go the operators that only add — and none a term of the principal alone reaches", () => {
  const P = engineParts(new TaudEngine());
  const bits = (...ks) => ks.reduce((m, k) => m | (1 << k), 0);
  // Plain sums: every operator.
  assert.equal(P.fmSummedCandidates([0, 1, ADD, 2, ADD], 3), bits(0, 1, 2));
  // Eighth's Keys: operator 5 bends operator 0; 1…4 add.
  assert.equal(P.fmSummedCandidates([5, MOD(0), 1, ADD, 2, ADD, 3, ADD, 4, ADD], 6), bits(1, 2, 3, 4));
  // Easy Mode: the sum times the constant principal, which both halves read.
  assert.equal(P.fmSummedCandidates([1, 2, ADD, 3, ADD, 0, MUL], 4), bits(1, 2, 3));
  // …negated or doubled is still a sum.
  assert.equal(P.fmSummedCandidates([1, NEG, 2, DUP, ADD, ADD, 0, MUL], 3), bits(1, 2));
  // A ring modulator multiplies two operators: neither.
  assert.equal(P.fmSummedCandidates([0, 1, MUL, 2, ADD], 3), bits(2));
  // Eighth's drums, op0·op1 + op0: nothing.
  assert.equal(P.fmSummedCandidates([0, 1, MUL, 0, ADD], 2), 0);
  // A feedback tap reads its operator a sub-step late: that operator stays.
  // (Operator 0 is in no word of it: it is no candidate either.)
  assert.equal(P.fmSummedCandidates([FB(1), MOD(1), 2, ADD], 3), bits(2));
  // A modulation chain: only the carrier at its end is free of it… and it is
  // modulated, so nothing.
  assert.equal(P.fmSummedCandidates([2, MOD(1), MOD(0)], 3), 0);
  // The principal is shared only when it is DSP-only; added once more, it
  // would be heard in both halves, so nothing splits.
  assert.equal(P.fmSummedCandidates([1, 2, ADD, 0, MUL, 0, ADD], 3), 0);
  // Out-of-range operators are skipped as the engine skips them.
  assert.equal(P.fmSummedCandidates([0, 9, ADD], 2), bits(0));
});

const op = (slot, detune = 0) => makeMetaLayer(slot, 159, detune, 0x0000, 0xffff, 0, 63);

/** A 256-frame sine in `slot` (or silence), looping forward or one-shot. */
function uploadCycle(eng, slot, ptr, { loop = 1, silent = false, nna = 0 } = {}) {
  for (let i = 0; i < 256; i++) eng.sampleBin[ptr + i] = silent ? 128 : 128 + Math.round(120 * Math.sin((2 * Math.PI * i) / 256));
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  rec[0] = ptr & 0xff; rec[1] = (ptr >> 8) & 0xff; rec[2] = (ptr >> 16) & 0xff;
  w16(4, 256);    // sampleLength
  w16(6, 32000);  // samplingRate @C4
  w16(12, 256);   // loopEnd
  rec[14] = loop;
  rec[21] = 0x3f; // vol env node 0 = full
  rec[171] = 255; // instGlobalVolume
  rec[186] = nna & 0x03;
  rec[196] = 255; // defaultNoteVolume
  eng.uploadInstrument(slot, rec);
}

/** Slots 1 and 2 sines (2 an octave operator's), 3 silence, 4 a one-shot sine. */
function engineWithCycles() {
  const eng = new TaudEngine();
  uploadCycle(eng, 1, 0);
  uploadCycle(eng, 2, 512);
  uploadCycle(eng, 3, 1024, { silent: true });
  uploadCycle(eng, 4, 1536, { loop: 0 });
  eng.setMasterVolume(0, 255);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  return eng;
}

function rack(eng, slot, ops, program) {
  eng.uploadInstrument(slot, buildMetaRecord(ops, { type: META_TYPE_FM, program: Uint16Array.from(program) }));
}

/** Strike `slot` at `note` on a jam voice; its rig and the voice index. */
function strike(eng, slot, note = 0x5000) {
  const vi = eng.jamVoice(0);
  eng.jamNote(0, vi, note, slot);
  return { vi, rig: eng.playheads[0].trackerState.voices[vi].fmRig };
}

test("a note splits the operators whose cycles stay clear of Nyquist; the rest run at the rack's rate", () => {
  const eng = engineWithCycles();
  rack(eng, 10, [op(1), op(2, 0x1000), op(2, 0x1800)], [0, 1, ADD, 2, ADD]);
  let { rig } = strike(eng, 10);
  assert.equal(rig.summed, 0b111);
  assert.ok(rig.allSummed, "nothing left at the rack's rate");
  assert.equal(rig.voices[1].filterOversample, 1, "a summed operator's filter runs at the engine's rate");

  // A one-shot operator is a sound with a beginning, not a cycle: it stays.
  rack(eng, 11, [op(1), op(4, 0x1000)], [0, 1, ADD]);
  ({ rig } = strike(eng, 11));
  assert.equal(rig.summed, 0b01);
  assert.equal(rig.allSummed, false);
  assert.ok(rig.voices[1].filterOversample > 1);

  // Six octaves up the octave-and-a-half operator's sine reaches past 0.4 of
  // the engine's rate (its band is its steepest step's, a little above its
  // own frequency): it stays; the fundamental and the octave go.
  ({ rig } = strike(eng, 10, 0xb000));
  assert.equal(rig.summed, 0b011);
  assert.equal(rig.allSummed, false);

  // A modulated fundamental stays, with its modulator; the octave above goes.
  rack(eng, 12, [op(1), op(2, 0x1000), op(3)], [2, MOD(0), 1, ADD]);
  ({ rig } = strike(eng, 12));
  assert.equal(rig.summed, 0b010);
});

/** The float mix bus of `chunks` chunks of `slot` struck at C-4. */
function renderJam(slot, program, ops, chunks = 24) {
  const eng = engineWithCycles();
  rack(eng, slot, ops, program);
  strike(eng, slot);
  const ts = eng.playheads[0].trackerState;
  const out = new Float64Array(chunks * TRACKER_CHUNK);
  const u8 = new Uint8Array(TRACKER_CHUNK * 2);
  for (let c = 0; c < chunks; c++) {
    eng.renderChunk(0, u8);
    for (let n = 0; n < TRACKER_CHUNK; n++) out[c * TRACKER_CHUNK + n] = ts.mixLeft[n];
  }
  return out;
}

function diffDb(a, b) {
  let s = 0, d = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * a[i]; d += (a[i] - b[i]) ** 2; }
  return 10 * Math.log10(d / s);
}

test("a split rack sounds like the same rack run whole at its own rate", () => {
  // Operator 3 is mixed at gain 0 — an exact 0, where a byte of 128 is
  // +1/255 — so modulating by it moves no read, but makes what it modulates
  // run at the rack's rate. So `whole` is the rack with nothing split, the
  // old path, and the others split it.
  const ops = [op(1), op(2, 0x1000), op(2, 0x1800), makeMetaLayer(3, 0, 0, 0x0000, 0xffff, 0, 63)];
  const whole = renderJam(20, [3, MOD(0), 3, MOD(1), ADD, 3, MOD(2), ADD], ops);
  const split = renderJam(20, [0, 1, ADD, 2, ADD], ops);
  const half = renderJam(20, [3, MOD(0), 1, ADD, 2, ADD], ops);
  let peak = 0;
  for (const x of whole) peak = Math.max(peak, Math.abs(x));
  assert.ok(peak > 0.1, "the rack sounds");
  // Held a frame, the split halves are about −51 dB from the whole rack
  // (the low-pass's colouring above 18 kHz, and its delay against a frame's);
  // without the hold, about −33 and −36.
  assert.ok(diffDb(whole, split) < -40, `all split: ${diffDb(whole, split).toFixed(1)} dB`);
  // Two split against one still through the low-pass.
  assert.ok(diffDb(whole, half) < -40, `half split: ${diffDb(whole, half).toFixed(1)} dB`);
});

/** Play `rows` ({row, note, inst}) from a pattern at 125 BPM, speed 6. */
function play(eng, rows) {
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  for (const c of rows) {
    const o = c.row * 8;
    pat[o] = c.note & 0xff; pat[o + 1] = (c.note >>> 8) & 0xff;
    pat[o + 2] = c.inst;
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0x00; cue[1] = 0x00;
  eng.uploadCue(0, cue);
  eng.setCuePosition(0, 0);
  eng.play(0);
}

test("a released note carries its split, and its held value, onto the ghost", () => {
  const eng = engineWithCycles();
  uploadCycle(eng, 1, 0, { nna: 2 }); // Continue: the next note leaves a ghost
  rack(eng, 10, [op(1), op(2, 0x1000), op(3)], [2, MOD(0), 1, ADD]);
  play(eng, [{ row: 0, note: 0x5000, inst: 10 }, { row: 1, note: 0x5400, inst: 10 }]);
  const ts = eng.playheads[0].trackerState;
  const u8 = new Uint8Array(TRACKER_CHUNK * 2);
  // Up to the second row (a row is six ticks of 960 frames at 48 kHz).
  let rig = null, held = 0;
  for (let f = 0; f + TRACKER_CHUNK <= 5760; f += TRACKER_CHUNK) {
    eng.renderChunk(0, u8);
    rig = ts.voices[0].fmRig;
    held = rig.summedHeld;
  }
  assert.equal(rig.summed, 0b010);
  assert.notEqual(held, 0);
  eng.renderChunk(0, u8);
  const ghost = ts.backgroundVoices.find((v) => v.fmRig !== null && !v.fmOperator && v.active);
  assert.ok(ghost, "the old note rings on");
  assert.equal(ghost.fmRig.summed, 0b010);
  assert.equal(ghost.fmRig.allSummed, false);
  const gop = ghost.fmRig.voices[1];
  assert.ok(gop.fmOperator);
  assert.equal(gop.filterOversample, 1, "its summed operator keeps the engine's rate");
  assert.ok(ts.voices[0].fmRig.voices[1].filterOversample === 1, "and the new note has its own");
});
