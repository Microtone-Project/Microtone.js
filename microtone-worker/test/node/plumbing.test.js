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

/** `cells` on the loop of 1000 frames, one frame a frame at C4, and beside it
 *  2, a loop of 300 behind 500 frames recorded at half the rate, 3, a one-shot
 *  at 48 kHz, and 4, a one-shot of 100 frames. Yields [frame, what `read` sees]
 *  whenever that changes. */
function changes(cells, frames, read, opts) {
  const eng = play(cells, opts), out = new Uint8Array(4), got = [];
  const inst = (slot, ptr, len, rate, ls, le, dnv) => {
    const rec = new Uint8Array(256), w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
    w16(0, ptr); w16(4, len); w16(6, rate); w16(10, ls); w16(12, le);
    rec[14] = le ? 1 : 0; rec[21] = 0x3f; rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = dnv;
    eng.uploadInstrument(slot, rec);
  };
  inst(2, 2000, 800, 24000, 500, 800, 100);
  inst(3, 4000, 3000, 48000, 0, 0, 255);
  inst(4, 8000, 100, 48000, 0, 0, 255);
  const v = eng.playheads[0].trackerState.voices[0];
  for (let f = 0; f < frames; f++) {
    eng.renderFrames(0, 1, out);
    const now = read(v);
    if (JSON.stringify(now) !== JSON.stringify(got.at(-1)?.[1])) got.push([f + 1, now]);
  }
  return got;
}
const ON = Z(0xd111), ROW = 5760;       // frames

test("under Z $D111 an instrument number waits for the end of the loop, to the frame", () => {
  const cells = { 0: { note: C4, fx: [ON] }, 1: { inst: 2 } }, seen = (v) => [v.instrumentId, v.noteVal - C4];
  const got = changes(cells, 2 * ROW, seen);
  assert.deepEqual(got, [[1, [1, 0]], [6000, [2, 0x1000]]], "the sixth pass ends 240 frames into the row, and the rate stands");
  // It plays on from the new sample's loop, in step.
  const pos = changes(cells, 6310, (v) => (v.instrumentId === 2 ? Math.round(v.samplePos * 1000) / 1000 : 0)).slice(1);
  assert.deepEqual([pos[0], pos[1], pos.at(-11), pos.at(-1)], [[6000, 500], [6001, 501], [6300, 500], [6310, 510]]);
  // Its volume counts on its row; nothing is struck, and a column still sets it.
  assert.deepEqual(changes(cells, 2 * ROW, (v) => v.noteVolume), [[1, 255], [ROW, 100]].map(([f, x]) => [f === 1 ? 1 : f, x]));
  assert.equal(changes({ ...cells, 1: { inst: 2, vol: [SET, 50] } }, 2 * ROW, (v) => v.noteVolume).at(-1)[1], 50);
  const serial = changes(cells, 2 * ROW, (v) => v.noteSerial);
  assert.equal(serial.length, 1);
  // Without the setting, and after Z $D110, a number acts on its row, as ever.
  for (const c of [{ ...cells, 0: { note: C4 } }, { ...cells, 1: { inst: 2, fx: [Z(0xd110)] } }]) assert.deepEqual(changes(c, 2 * ROW, seen), [[1, [1, 0]], [ROW, [2, 0]]]);
  // The setting lasts, over notes too, and may stand on the number's own row.
  assert.equal(changes({ 0: { note: C4, fx: [ON] }, 1: { note: C4 }, 2: { inst: 2 } }, 3 * ROW, seen).at(-1)[0], ROW + 5999, "(5760 is that note's first frame)");
  assert.equal(changes({ 0: { note: C4 }, 1: { inst: 2, fx: [[OP.OP_J, 0x0400], ON] } }, 2 * ROW, (v) => v.instrumentId).at(-1)[0], 6000);
});

test("Z $D111: the last number counts, and what does not wait", () => {
  const at = (cells, rows, read = (v) => v.instrumentId, opts) => changes({ 0: { note: C4, fx: [ON] }, ...cells }, rows * ROW, read, opts);
  assert.deepEqual(at({ 1: { inst: 1 } }, 2), [[1, 1]], "its own number: the loop goes on");
  // A pass of 20000 frames: two numbers in it, then one that takes them back.
  const long = { len: 20000 };
  assert.deepEqual(at({ 1: { inst: 2 }, 2: { inst: 3 } }, 4, undefined, long), [[1, 1], [20000, 3]].slice(0, 1), "3 has no loop: silence, and it waits on");
  assert.deepEqual(at({ 1: { inst: 3 }, 2: { inst: 2 } }, 4, undefined, long), [[1, 1], [20000, 2]]);
  assert.deepEqual(at({ 1: { inst: 2 }, 2: { inst: 1 } }, 4, undefined, long), [[1, 1]]);
  // A strike: with a number that one, without one the last named.
  assert.deepEqual(at({ 1: { inst: 2 }, 2: { note: C4, inst: 0 } }, 4, (v) => [v.instrumentId, v.noteVal - C4], long), [[1, [1, 0]], [2 * ROW, [2, 0]]]);
  assert.deepEqual(at({ 1: { inst: 2 }, 2: { note: C4, inst: 3 } }, 4, undefined, long), [[1, 1], [2 * ROW, 3]]);
  // A retrigger waits for no loop, and has the sample from its start.
  const q = at({ 1: { inst: 2 }, 2: { fx: [[OP.OP_Q, 0x0200]] } }, 3, (v) => [v.instrumentId, v.instrumentId === 2 && v.samplePos < 2], long);
  assert.deepEqual(q[1], [2 * ROW, [2, true]]);
  // A one-shot is waited out to its end; out of sample there is nothing to wait for.
  const shot = { loop: false, len: 7000 };
  assert.deepEqual(at({ 1: { inst: 2 } }, 3, (v) => [v.instrumentId, v.active], shot), [[1, [1, true]], [7000, [2, true]]]);
  assert.deepEqual(at({ 3: { inst: 2 } }, 5, (v) => [v.instrumentId, v.active], shot).slice(-2), [[7383, [1, false]], [3 * ROW, [2, true]]]);
  assert.equal(at({ 3: { inst: 4 } }, 5, (v) => v.active, shot).length, 2, "…and one without a loop leaves it silent");
  assert.deepEqual(at({ 3: { inst: 4 }, 4: { inst: 2 } }, 6, (v) => [v.instrumentId, v.active], shot).at(-1), [4 * ROW, [2, true]]);
  // A note that was cut stays cut.
  assert.equal(at({ 1: { note: 2, inst: 0 }, 2: { inst: 2 } }, 4, (v) => v.active).at(-1)[1], false);
});

test("Z $D111: a glide goes on over the switch, to the same place", () => {
  // Down $400 at $20 a tick from C4: the switch comes 240 frames into row 1, as an octave up.
  const cells = { 0: { note: C4, fx: [ON] }, 1: { note: C4 - 0x400, inst: 2, fx: [G(0x20)] } };
  const got = changes(cells, 9 * ROW, (v) => [v.instrumentId, v.noteVal - C4]);
  assert.deepEqual(got.slice(0, 3).map(([, x]) => x), [[1, 0], [2, 0x1000], [2, 0x1000 - 0x20]]);
  assert.deepEqual(got.at(-1)[1], [2, 0x1000 - 0x400], "the note, where the new sample has it");
  // An E or F beside the number strikes nothing.
  const bent = changes({ 0: { note: C4, fx: [ON] }, 1: { inst: 2, fx: [[OP.OP_F, 0x10]] } }, 2 * ROW, (v) => [v.instrumentId, v.noteSerial]);
  assert.deepEqual(bent.map(([, x]) => x[1]), [bent[0][1][1], bent[0][1][1]]);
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

test("the bend display shows a waiting instrument's pitch from its row on", () => {
  const cells = { 0: { note: C4, fx: [ON] }, 1: { note: C4 - 0x400, inst: 2, fx: [G(0x20)] }, 9: { inst: 1 } };
  const inst = (rate) => ({ isMeta: false, opl: null, psg: null, formant: null, extraPatches: null, resolvePatch: () => null,
    samplingRate: rate, sampleDetuneSigned: 0, dSampleDetune: 0, defaultNoteVolume: 255, defaultPan: 0x80, panEnvUseDefault: false });
  const rows = Array.from({ length: 64 }, (_, r) => {
    const x = cells[r] ?? {}, [[op, arg] = [0, 0], [op2, arg2] = [0, 0]] = x.fx ?? [];
    return Object.assign(Object.create(new TaudPlayData()), { note: x.note ?? 0, instrment: x.inst ?? (x.note ? 1 : 0), volumeEff: 3, volume: 0, panEff: 3, azimuth: 0, elevation: 0,
      effect: op, effectArg: arg, effect2: op2, effectArg2: arg2 });
  });
  const at = (off) => bendGhosts(off ? rows.map((c, r) => (r ? c : Object.assign(Object.create(c), { effectArg: 0xd110 }))) : rows,
    { rowLimit: 64, speed: 6, wide: true, instruments: [null, inst(48000), inst(24000)] });
  const on = at(false), off = at(true);
  assert.equal(on[2].note - off[2].note, 0x1000, "an octave up on the slower sample, as the engine has it");
  assert.equal(on[7].note - C4, 0x1000 - 0x3c0);
});

test("the argument's digits: which command, what it takes, or reserved", () => {
  const map = (arg) => [...fxArgFields(OP.OP_Z, arg)].join(",");
  assert.equal(map(0xd000), "0,1,-1,-1");
  assert.equal(map(0xd100), "0,1,2,2");
  assert.equal(map(0xd111), "0,1,2,2");
  assert.equal(map(0xdf20), "0,1,2,2");
  assert.equal(map(0xd200), "0,-1,-1,-1");
  assert.equal(map(0x0123), "0,1,1,1");
});
