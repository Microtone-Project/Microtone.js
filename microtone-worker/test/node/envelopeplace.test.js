// Z $DFxx, which places a note's envelopes, S $77…$7E, which stop them where
// they stand (TAUD_NOTE_EFFECTS.md "Z $Dxyz", "S $7x00"; engine spec §5.3.3), and the turn
// of a ping-pong loop (§8.2).

import { test } from "node:test";
import assert from "node:assert/strict";

import { EffectOp as OP } from "../../core/engine/tables.js";
import { minifloatFromDouble } from "../../core/engine/minifloat.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";
import { play, perTick, lane0, C4 } from "../fixtures/lane.js";

// The volume falls from full to 0 in a second, 50 ticks, and stays there; the
// fadeout takes 1/64 a tick once the key is up.
const second = minifloatFromDouble(1);
const FALL = { 14: 1 | 0x40, 15: 0, 16: 0x20, 21: 255, 22: second, 23: 0, 24: 0, 172: 16 };
const S = (arg) => [OP.OP_S, arg], Z = (arg) => [OP.OP_Z, arg];
const rows = (cells, n, read = (v) => +v.envVolume.toFixed(3), more = {}) => perTick(play(cells, { rec: { ...FALL, ...more } }), n, read);
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 0.006, `${what}: ${got}, not ${want}`);

test("Z $DF00 starts the envelopes over on the note that sounds, and lifts its key-off", () => {
  const plain = rows({ 0: { note: C4 } }, 24);
  near(plain[12], 1 - 12 / 50, "falling");
  const over = rows({ 0: { note: C4 }, 2: { fx: [Z(0xdf00)] } }, 24);
  assert.deepEqual(over.slice(0, 12), plain.slice(0, 12));
  assert.deepEqual(over.slice(12), plain.slice(0, 12), "from the top");
  const cells = { 0: { note: C4 }, 1: { note: 1 }, 2: { fx: [Z(0xdf00)] } };
  const key = perTick(play(cells, { rec: FALL }), 14, (v) => [v.keyOff, v.fadeoutVolume < 1, v.samplePos]);
  assert.deepEqual(key[11].slice(0, 2), [true, true]);
  assert.deepEqual(key[13].slice(0, 2), [false, false]);
  assert.ok(key[13][2] !== 0, "the sample goes on");
});

test("Z $DFxx puts them at that tick, past a sustain point too, and leaves the key alone", () => {
  near(rows({ 0: { note: C4, fx: [Z(0xdf19)] } }, 1)[0], 0.5, "tick 25 of 50");
  near(rows({ 0: { note: C4 }, 1: { fx: [[0, 0], Z(0xdf0a)] } }, 7)[6], 0.8, "from the second slot");
  near(rows({ 0: { note: C4, fx: [Z(0xdf28)] } }, 1, undefined, { 189: 0, 190: 0x20 })[0], 0.2, "a sustain on node 0");
  assert.equal(rows({ 0: { note: C4, fx: [Z(0xdffe)] } }, 1)[0], 0, "past the end: the last node");
  const off = perTick(play({ 0: { note: C4 }, 1: { note: 1 }, 2: { fx: [Z(0xdf05)] } }, { rec: FALL }), 13, (v) => v.keyOff);
  assert.equal(off[12], true);
});

test("Z $DFFF strikes a note under the envelopes, key-off and fade there are", () => {
  const plain = rows({ 0: { note: C4 } }, 18), kept = rows({ 0: { note: C4 }, 2: { note: C4 + 0x1000, inst: 0, fx: [Z(0xdfff)] } }, 18);
  kept.forEach((v, i) => near(v, plain[i], `tick ${i}`));
  const read = (v) => [v.noteVal, v.keyOff, +v.fadeoutVolume.toFixed(4), Math.round(v.samplePos)];
  const cells = (arg) => ({ 0: { note: C4 }, 1: { note: 1 }, 2: { note: C4 + 0x1000, inst: 0, fx: [arg ? Z(arg) : [0, 0]] } });
  const let_go = perTick(play(cells(0xdfff), { rec: FALL }), 14, read), struck = perTick(play(cells(0), { rec: FALL }), 14, read);
  assert.deepEqual(let_go[12].slice(0, 2), [C4 + 0x1000, true]);
  assert.ok(let_go[13][2] < let_go[11][2] && let_go[11][2] < 1, "the fade goes on");
  assert.equal(let_go[12][3], struck[12][3], "the sample starts again");
  assert.deepEqual(struck[12].slice(1, 3), [false, 1]);
  // Delayed, it is the delayed note's; on a silent lane it is nothing.
  const late = perTick(play({ 0: { note: C4 }, 2: { note: C4 + 0x1000, inst: 0, fx: [S(0xd300), Z(0xdfff)] } }, { rec: FALL }), 17, (v) => [v.noteVal, +v.envVolume.toFixed(3)]);
  assert.equal(late[15][0], C4 + 0x1000);
  near(late[15][1], plain[15], "kept by the delayed note");
  assert.equal(rows({ 0: { note: C4, fx: [Z(0xdfff)] } }, 1)[0], 1);
});

test("S $7700 stops the volume envelope at the tick before's value, and S $7800 lets it go on", () => {
  const plain = rows({ 0: { note: C4 } }, 30);
  const held = rows({ 0: { note: C4 }, 2: { fx: [S(0x7700)] }, 4: { fx: [S(0x7800)] } }, 30);
  assert.deepEqual(held.slice(12, 24), Array(12).fill(plain[11]));
  assert.deepEqual(held.slice(24, 30), plain.slice(12, 18), "from where it stopped");
  // Stopped on the tick it was struck, it has given nothing yet: full volume.
  assert.deepEqual(rows({ 0: { note: C4, fx: [S(0x7700)] } }, 4, undefined, { 21: 100 }), [1, 1, 1, 1]);
  assert.deepEqual(rows({ 0: { note: C4 }, 1: { fx: [S(0x7700)] }, 2: { fx: [S(0x7700)] } }, 14).slice(6), Array(8).fill(plain[5]), "said twice");
});

test("Z $DF00 lets a stopped envelope run again, and a kept strike leaves it stopped", () => {
  // Impulse Tracker writes the envelopes' flags afresh as an instrument begins
  // (IT_MUSIC.ASM InitPlayInstrument).
  const plain = rows({ 0: { note: C4 } }, 30);
  const again = rows({ 0: { note: C4 }, 1: { fx: [S(0x7700)] }, 2: { fx: [Z(0xdf00)] } }, 24);
  assert.deepEqual(again.slice(6, 12), Array(6).fill(plain[5]));
  assert.deepEqual(again.slice(12), plain.slice(0, 12));
  const kept = rows({ 0: { note: C4 }, 1: { fx: [S(0x7700)] }, 2: { note: C4, inst: 0, fx: [Z(0xdfff)] }, 3: { fx: [S(0x7800)] } }, 24);
  assert.deepEqual(kept.slice(6, 18), Array(12).fill(plain[5]));
  near(kept[23], plain[11], "and goes on from there");
});

test("a ping-pong loop's lap is twice its length: what the playhead overran is played on the way back", () => {
  const L = 32, step = 0.6;
  const eng = play({ 0: { note: C4 } }, { len: L, rec: { 6: 28800 & 0xff, 7: 28800 >> 8, 12: L, 14: 2 } });
  const out = new Uint8Array(TRACKER_CHUNK * 2);
  const lap = (t) => { const p = t % (2 * L); return p < L ? p : 2 * L - p; };
  eng.renderFrames(0, 1, out);
  const from = lane0(eng).samplePos;
  for (let n = 1; n <= 4000; n++) {
    eng.renderFrames(0, 1, out);
    assert.ok(Math.abs(lane0(eng).samplePos - lap(from + n * step)) < 1e-6, `frame ${n}: ${lane0(eng).samplePos}`);
  }
});
