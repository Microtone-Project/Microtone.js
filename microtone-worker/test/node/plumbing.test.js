// The plumbing commands, Z $Dxyz (TAUD_NOTE_EFFECTS.md): what a converter says
// about a lane and a song written in Taud does not. ($DFxx, the envelopes, is
// envelopeplace.test.js's.)

import { test } from "node:test";
import assert from "node:assert/strict";

import { EffectOp as OP } from "../../core/engine/tables.js";
import { play, perTick, SET, C4 } from "../fixtures/lane.js";
import { fxArgFields } from "../../src/ui/notenames.js";
import { bendGhosts } from "../../src/doc/bendghosts.js";
import { TaudPlayData } from "../../core/engine/state.js";

const Z = (arg) => [OP.OP_Z, arg], G = (arg) => [OP.OP_G, arg];
const ends = (cells, rows, read = (v) => v.noteVal - C4) => perTick(play(cells), rows * 6, read).filter((_, t) => t % 6 === 5);
const glide = { 0: { note: C4 }, 1: { note: C4 + 0x400, inst: 0, fx: [G(0x10)] } };

test("Z $D000 pauses a glide: its note and G's speed stay, for the next G or L", () => {
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000)] } }, 7), [0, 80, 160, 160, 160, 160, 160]);
  for (const on of [G(0), [OP.OP_L, 0x0100]]) assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000)] }, 5: { fx: [on] } }, 7), [0, 80, 160, 160, 160, 240, 320], "on again");
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000)] }, 5: { fx: [G(0x20)] } }, 7), [0, 80, 160, 160, 160, 320, 480], "at another speed");
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000)] }, 5: { note: C4, inst: 0, fx: [G(0)] } }, 7), [0, 80, 160, 160, 160, 80, 0], "to another note");
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000)] }, 4: { note: C4 + 0x100 }, 5: { fx: [G(0)] } }, 7).slice(4), [0x100, 0x100, 0x100], "a struck note forgets it");
  // In one cell the second slot has the last word; a key-off keeps it from nothing.
  assert.deepEqual(ends({ ...glide, 3: { fx: [G(0x10), Z(0xd000)] } }, 5), [0, 80, 160, 160, 160]);
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000), G(0x10)] } }, 5), [0, 80, 160, 240, 320]);
  assert.deepEqual(ends({ ...glide, 3: { note: 1, inst: 0, fx: [Z(0xd000)] } }, 5), [0, 80, 160, 160, 160]);
  // A pitch slide goes on over a paused glide.
  assert.deepEqual(ends({ ...glide, 3: { fx: [Z(0xd000), [OP.OP_E, 0x08]] } }, 5), [0, 80, 160, 120, 120]);
});

test("a plumbing command that is not defined does nothing, in a surround song too", () => {
  for (const arg of [0xd001, 0xd042, 0xd101, 0xd200, 0xdeff]) {
    assert.deepEqual(ends({ ...glide, 3: { fx: [Z(arg)] } }, 5), [0, 80, 160, 240, 320], arg.toString(16));
  }
  const eng = play({ 0: { note: C4, fx: [[OP.OP_4, 0x0080]] }, 1: { fx: [Z(0xd7ff)] }, 2: { fx: [Z(0x07ff)] } });
  eng.setSurroundModel(0, 1);
  const az = perTick(eng, 18, (v) => v.panAzimuth);
  assert.equal(az[11], az[0], "no spatial slide");
  assert.notEqual(az[17], az[11], "…which Z $0xxx is");
});

test("Z $D100 takes the row's instrument from its sample's start, at the rate the lane ran at", () => {
  const rate = (v) => v.playbackRate;
  const two = (cells) => {
    const eng = play(cells), rec = new Uint8Array(256);
    const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
    w16(0, 2000); w16(4, 800); w16(6, 24000); w16(12, 800);     // half instrument 1's rate
    rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = 100;
    eng.uploadInstrument(2, rec);
    return eng;
  };
  const read = (v) => [v.instrumentId, v.noteVal - C4, +rate(v).toFixed(4), v.noteVolume];
  const cells = { 0: { note: C4, vol: [SET, 200] }, 1: { note: C4, inst: 2, fx: [G(0x200), Z(0xd100)] } };
  const got = perTick(two(cells), 24, read), plain = perTick(two({ ...cells, 1: { note: C4, inst: 2, fx: [G(0x200)] } }), 24, read);
  assert.deepEqual(got[6].slice(0, 3), [2, 0x1000, got[5][2]], "an octave up, where the slower sample runs as fast");
  assert.deepEqual([got[7][1], got[11][1], got[17][1]], [0xe00, 0x600, 0], "and glides from there to its note");
  assert.equal(got[6][3], plain[6][3], "the number's volume, as beside any glide");
  assert.deepEqual(plain[6].slice(0, 2), [2, 0], "without it the note stands where it stood");
  const at = (c) => perTick(two(c), 7, (v) => v.samplePos)[6];
  assert.ok(at(cells) < 5, "from the sample's start");
  // The number alone: the same, with no note to glide to.
  assert.deepEqual(perTick(two({ 0: { note: C4 }, 1: { note: 0, inst: 2, fx: [[0, 0], Z(0xd100)] } }), 12, read).map((x) => x[1]).slice(5), [0, ...Array(6).fill(0x1000)]);
  // Beside a struck note, or without a number, it is not read.
  assert.deepEqual(perTick(two({ 0: { note: C4 }, 1: { note: C4 + 0x100, inst: 2, fx: [Z(0xd100)] } }), 7, read)[6].slice(0, 2), [2, 0x100]);
  assert.deepEqual(perTick(two({ 0: { note: C4 }, 1: { note: 0, inst: 0, fx: [Z(0xd100)] } }), 7, read)[6].slice(0, 2), [1, 0]);
});

test("the bend display follows the pause and the sample taken", () => {
  const cells = { 0: { note: C4 }, 1: { note: C4 + 0x400, inst: 0, fx: [G(0x10)] }, 3: { fx: [Z(0xd000)] }, 5: { fx: [G(0)] },
    7: { note: C4, inst: 2, fx: [G(0x20), Z(0xd100)] }, 9: { fx: [Z(0xd000)] } };
  const eng = play(cells), rec = new Uint8Array(256);
  rec[1] = 8; rec[5] = 3; rec[6] = 0xc0; rec[7] = 0x5d; rec[13] = 3; rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = 255; // 24000 Hz
  eng.uploadInstrument(2, rec);
  const stands = perTick(eng, 72, (v) => v.noteVal).filter((_, t) => t % 6 === 0);
  const rows = Array.from({ length: 64 }, (_, r) => {
    const c = new TaudPlayData(), x = cells[r] ?? {}, [[op, arg] = [0, 0], [op2, arg2] = [0, 0]] = x.fx ?? [];
    return Object.assign(Object.create(c), { note: x.note ?? 0, instrment: x.inst ?? (x.note ? 1 : 0), volumeEff: 3, volume: 0, panEff: 3, azimuth: 0, elevation: 0,
      effect: op, effectArg: arg, effect2: op2, effectArg2: arg2 });
  });
  const ghosts = bendGhosts(rows, { rowLimit: 64, speed: 6, wide: true, instruments: eng.instruments });
  const seen = [2, 3, 4, 5, 6, 8, 9, 10, 11].filter((r) => ghosts[r]?.note != null);
  for (const r of seen) assert.equal(ghosts[r].note, stands[r], `row ${r}`);
  assert.ok(seen.includes(3) && seen.includes(8) && stands[8] > C4 + 0x800, "glides on both sides of the switch");
});

test("the argument's digits: a command's own, a tick, or reserved", () => {
  const map = (arg) => [...fxArgFields(OP.OP_Z, arg)].join(",");
  assert.equal(map(0xd000), "0,0,0,0");
  assert.equal(map(0xd100), "0,0,0,0");
  assert.equal(map(0xdf20), "0,0,1,1");
  assert.equal(map(0xd200), "0,-1,-1,-1");
  assert.equal(map(0x0123), "0,1,1,1");
});
