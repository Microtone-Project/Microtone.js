// Invert loop — `S $F0xx`'s per-instrument mask (TAUD_ENGINE_SPEC.md §8.4).
//
// The mask is sized against the loop the voice is sounding, so two voices of
// one instrument on different Ixmp patches can disagree about its size. A STEP
// (tick time, voices in lane order in every port) starts a fresh mask for its
// own loop; a READ must not touch it. A read that discarded the mismatched
// mask made what a voice heard depend on the order the mixer visits voices in
// — span by span here, sample by sample in libtaudplay and TSVM — and an NNA
// ghost on another patch wiped the inversion out from under the lane writing
// it (item 262: taudplay-c fuzz seeds 106 and 129).

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { EffectOp as OP } from "../../core/engine/tables.js";
import { play, perTick, C4 } from "../fixtures/lane.js";

function inst() {
  const eng = new TaudEngine();
  const rec = new Uint8Array(256);
  rec[4] = 0x00; rec[5] = 0x01;   // sample length 256
  rec[10] = 125; rec[12] = 231;   // loop 125…231: 106 bytes
  rec[14] = 1;
  eng.uploadInstrument(6, rec);
  return eng.instruments[6];
}

test("a read against another loop length sees no inversion and keeps the mask", () => {
  const i6 = inst();
  i6.toggleInvertBit(1, 106);
  const mask = i6.invertMask;
  assert.ok(i6.invertBit(1, 106));
  // A ghost on a 14-byte patch loop reads the same instrument.
  assert.equal(i6.invertBit(1, 14), false);
  assert.equal(i6.invertMask, mask, "the read must not discard the mask");
  assert.ok(i6.invertBit(1, 106), "the lane writing the mask still hears it");
});

test("reads are order-free: interleaving readers changes no answer", () => {
  const readers = [106, 14, 106, 1, 106];
  const answers = (order) => {
    const i6 = inst();
    for (const k of [1, 2, 5, 9]) i6.toggleInvertBit(k, 106);
    const out = new Map();
    for (const r of order) out.set(r, [0, 1, 2, 5, 9, 13].map((k) => i6.invertBit(k, readers[r])));
    return out;
  };
  const fwd = answers([0, 1, 2, 3, 4]);
  const rev = answers([4, 3, 2, 1, 0]);
  for (let r = 0; r < readers.length; r++) assert.deepEqual(fwd.get(r), rev.get(r));
  assert.deepEqual(fwd.get(0), [false, true, true, true, true, false]);
  assert.deepEqual(fwd.get(1), [false, false, false, false, false, false]);
});

test("a step against another loop length starts a fresh, cleared mask", () => {
  const i6 = inst();
  i6.toggleInvertBit(1, 106);
  i6.toggleInvertBit(3, 14);
  assert.equal(i6.invertMask.length, 2);
  assert.equal(i6.invertBit(1, 14), false);
  assert.ok(i6.invertBit(3, 14));
  assert.equal(i6.invertBit(1, 106), false, "the 106-byte mask is gone");
});

// The clock and the cursor are the ProTracker TRACKER's (1.1B's binary, unpacked:
// mt_UpdateFunk $F4EC, called from the later ticks' routine alone, $EC86; and
// n_wavestart set in the sample-number branch alone, $E9B8 and $E9E4).
const cursor = (eng, ticks) => perTick(eng, ticks, (v) => v.invertWritePos);
const S = (arg) => [[OP.OP_S, arg]];

test("it steps on a row's later ticks, and on the first of the command's own row", () => {
  // $80 steps on every tick that counts.
  const at = cursor(play({ 0: { note: C4 }, 1: { fx: S(0xf080) } }), 24);
  assert.deepEqual(at, [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 11, 12, 13, 14, 15, 16]);
  // A pattern delay plays its row again from the later ticks' routine, all six of them.
  const held = cursor(play({ 0: { note: C4 }, 1: { fx: S(0xf080) }, 2: { fx: S(0xe100) } }), 25);
  assert.deepEqual(held.slice(12), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 17]);
});

test("its count runs on under another S $F0xx, and stands still under S $F000", () => {
  // $20 is a step every fourth tick: 6 of them in row 1, and two are over.
  const ends = (rows) => cursor(play({ 0: { note: C4 }, 1: { fx: S(0xf020) }, ...rows }), 31).filter((_, t) => t % 6 === 5).slice(1);
  assert.deepEqual(ends({ 2: { fx: S(0xf020) } }), [1, 3, 4, 5]);
  assert.deepEqual(ends({ 2: { fx: S(0xf000) }, 3: { fx: S(0xf020) } }), [1, 1, 3, 4]);
});

test("a note without an instrument number sweeps on; a number starts the loop over, with a note or without", () => {
  const G = [[OP.OP_G, 0x0010]];
  const eng = play({
    0: { note: C4 }, 1: { fx: S(0xf080) },
    2: { note: C4 + 0x100, inst: 0 }, 3: { note: C4 }, 4: { inst: 1 }, 5: { note: C4 + 0x100, inst: 1, fx: G }, 6: { note: C4, inst: 0, fx: G },
  });
  const ends = cursor(eng, 42).filter((_, t) => t % 6 === 5);
  assert.deepEqual(ends, [0, 6, 11, 5, 5, 5, 10]);
  // The bytes it turns over are the instrument's, through all of these: 1 to 5 four
  // times, 6 to 10 twice, 11 once.
  assert.deepEqual(Array.from({ length: 13 }, (_, i) => i).filter((i) => eng.instruments[1].invertBit(i, 1000)), [11]);
});
