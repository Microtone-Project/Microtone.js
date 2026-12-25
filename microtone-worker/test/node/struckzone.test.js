// An instrument number that strikes nothing finds the sounding note's patch by
// the pitch the note was STRUCK at, not by where slides have taken the lane
// (TAUD_ENGINE_SPEC §5.4): a note bent into the next zone keeps its sample.
// (hysteria.taud swapped its guitar's samples in the middle of 22 held notes.)

import { test } from "node:test";
import assert from "node:assert/strict";

import { EffectOp as OP } from "../../core/engine/tables.js";
import { makeInstPatch, writePatchesBlob } from "../../core/engine/inst.js";
import { bendGhosts } from "../../src/doc/bendghosts.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { play, perTick, SET, C4 } from "../fixtures/lane.js";

const E = (arg) => [OP.OP_E, arg], F = (arg) => [OP.OP_F, arg], G = (arg) => [OP.OP_G, arg], Z = (arg) => [OP.OP_Z, arg];
const SPLIT = C4 + 0x400;               // the record below it, a patch from it on: another sample, at half the rate and volume 100
const HIGH = { pitchStart: SPLIT, pitchEnd: 0xffff, volumeStart: 0, volumeEnd: 63, samplePtr: 3000, sampleLength: 600, loopEnd: 600, loopMode: 1, samplingRate: 24000, defaultNoteVolume: 100 };

/** What lane 0 stands at on the last tick of each row: [frames of its sample, 1000 or 600; pitch above C4; volume]. */
function rowsOf(cells, rows, { patches = [HIGH], two = null } = {}) {
  const eng = play(cells);
  eng.uploadInstrumentPatches(1, writePatchesBlob(patches.map(makeInstPatch)));
  if (two) { eng.uploadInstrument(2, two); eng.uploadInstrumentPatches(2, writePatchesBlob([makeInstPatch(HIGH)])); }
  return perTick(eng, rows * 6, (v) => [v.activeSampleLength, Math.round(v.noteVal - C4), v.noteVolume]).filter((_, t) => t % 6 === 5);
}
const lengths = (...args) => rowsOf(...args).map((x) => x[0]);
const record = (len) => { const r = new Uint8Array(256); r[4] = len & 255; r[5] = len >> 8; r[6] = 0x80; r[7] = 0xbb; r[12] = r[4]; r[13] = r[5]; r[14] = 1; r[21] = 0x3f; r[171] = 255; r[182] = r[183] = 0xff; r[196] = 200; return r; };

test("a number on a note bent into the next zone keeps its sample: alone, beside a glide, after one", () => {
  const up = { 0: { note: C4 }, 1: { fx: [F(0x100)] } };                    // 5 ticks: $500 up, past the split
  assert.deepEqual(rowsOf({ ...up, 2: { inst: 1 } }, 3), [[1000, 0, 255], [1000, 0x500, 255], [1000, 0x500, 255]]);
  assert.deepEqual(lengths({ ...up, 2: { note: C4, fx: [G(0x40)] }, 3: { inst: 1 }, 4: { note: SPLIT + 0x200, fx: [G(0x200)] }, 5: { note: C4, fx: [G(0x200)] } }, 6), Array(6).fill(1000));
  // …and down out of its own.
  const down = { 0: { note: SPLIT + 0x100 }, 1: { fx: [E(0x100)] }, 2: { inst: 1 }, 3: { note: SPLIT, fx: [G(0x200)] } };
  assert.deepEqual(rowsOf(down, 4).map(([len, , vol]) => [len, vol]), Array(4).fill([600, 100]));
});

test("a number puts back the volume of the struck note's sample", () => {
  const cells = { 0: { note: C4, vol: [SET, 30] }, 1: { fx: [F(0x100)] }, 2: { inst: 1 } };
  assert.deepEqual(rowsOf(cells, 3).map((x) => x[2]), [30, 30, 255], "the record's, not the patch's 100");
});

test("a struck note goes by its own pitch, whatever the lane did before", () => {
  const cells = { 0: { note: C4 }, 1: { fx: [F(0x100)] }, 2: { note: SPLIT + 0x80, inst: 0 }, 3: { note: C4 + 0x80, inst: 0 }, 4: { fx: [F(0x100)] }, 5: { note: C4 + 0x500 } };
  assert.deepEqual(lengths(cells, 6), [1000, 1000, 600, 1000, 1000, 600]);
  // A number beside a pitch slide with no note strikes the lane's note where it stands (§5.2).
  assert.deepEqual(lengths({ 0: { note: C4 }, 1: { fx: [F(0x100)] }, 2: { inst: 1, fx: [F(0x01)] }, 3: { inst: 1 } }, 4), [1000, 1000, 600, 600]);
});

test("another instrument's number finds that one's patch by the struck note too", () => {
  const cells = { 0: { note: C4 }, 1: { fx: [F(0x100)] }, 2: { inst: 2 }, 3: { note: C4, inst: 2, fx: [G(0x100)] } };
  assert.deepEqual(lengths(cells, 4, { two: record(800) }), [1000, 1000, 800, 800]);
});

test("a sample taken without a strike (Z $D100, Z $D111) brings its own note along", () => {
  // The glide's note is the high sample's: the numbers after it keep that one, wherever the rate put the lane.
  const taken = { 0: { note: C4 }, 1: { note: SPLIT, inst: 1, fx: [G(0x01), Z(0xd100)] }, 2: { inst: 1 }, 3: { note: C4, fx: [G(0x01)] } };
  assert.deepEqual(lengths(taken, 4), [1000, 600, 600, 600]);
  // Alone it takes the struck note's.
  assert.deepEqual(lengths({ 0: { note: C4 }, 1: { fx: [F(0x100)] }, 2: { inst: 1, fx: [Z(0xd100)] } }, 3), [1000, 1000, 1000]);
  const waits = { 0: { note: C4, fx: [Z(0xd111)] }, 1: { fx: [F(0x100)] }, 2: { inst: 1 }, 4: { note: SPLIT, inst: 1, fx: [G(0x01)] }, 6: { inst: 1 } };
  assert.deepEqual(lengths(waits, 8), [1000, 1000, 1000, 1000, 600, 600, 600, 600]);
});

test("the bend display takes the volume and the pitch the engine does", () => {
  const cells = { 0: { note: C4 }, 1: { fx: [F(0x100)] }, 2: { inst: 1, fx: [[0, 0], Z(0xd100)] }, 3: { fx: [F(0x40)] }, 4: { note: SPLIT, inst: 1, fx: [G(0x10), Z(0xd100)] }, 5: { fx: [G(0)] } };
  const eng = play(cells);
  eng.uploadInstrumentPatches(1, writePatchesBlob([makeInstPatch(HIGH)]));
  const stands = perTick(eng, 48, (v) => v.noteVal).filter((_, t) => t % 6 === 0);
  const rows = Array.from({ length: 64 }, (_, r) => { const x = cells[r] ?? {}, [[op, arg] = [0, 0], [op2, arg2] = [0, 0]] = x.fx ?? [];
    return Object.assign(Object.create(new TaudPlayData()), { note: x.note ?? 0, instrment: x.inst ?? (x.note ? 1 : 0), volumeEff: 3, volume: 0, panEff: 3, azimuth: 0, elevation: 0, effect: op, effectArg: arg, effect2: op2, effectArg2: arg2 }); });
  const ghosts = bendGhosts(rows, { rowLimit: 64, speed: 6, wide: true, instruments: eng.instruments });
  const seen = [2, 5, 6, 7].filter((r) => ghosts[r]?.note != null);
  assert.deepEqual(seen, [2, 5, 6, 7]);
  for (const r of seen) assert.equal(ghosts[r].note, stands[r], `row ${r}`);
});
