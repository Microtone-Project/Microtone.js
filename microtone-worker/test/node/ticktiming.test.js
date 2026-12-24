// When an effect acts: TAUD_ENGINE_SPEC.md §2.2, §6.1. A tick's effects run at
// the START of the tick, and which of them act on a row's first tick is
// Impulse Tracker's rule (IT_MUSIC.ASM UpdateData, IT_M_EFF.INC).

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { CELL_BYTES_WIDE, PATTERN_BYTES_WIDE, TRACKER_CHUNK } from "../../core/engine/constants.js";
import { buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { EffectOp as OP } from "../../core/engine/tables.js";
import { engineParts } from "../fixtures/engine-parts.js";
import { play, perTick, lane0, TICK, SET, UP, DOWN, FINE, C4 } from "../fixtures/lane.js";

const PARTS = engineParts();
const LFO_PHASE_STEPS = 1088; // 64 entries × 17 steps

const volumes = (eng, n) => perTick(eng, n, (v) => v.rowVolume);

test("a slide's first step is heard on the row's second tick, and the last on its last", () => {
  const cells = { 0: { note: C4, vol: [SET, 200], fx: [[OP.OP_D, 0x0400]] } };
  assert.deepEqual(volumes(play(cells), 8), [200, 184, 168, 152, 136, 120, 120, 120]);
  const column = { 0: { note: C4, vol: [SET, 200] }, 1: { vol: [DOWN, 10] } };
  assert.deepEqual(volumes(play(column), 13).slice(6), [200, 190, 180, 170, 160, 150, 150]);
  const pitch = { 0: { note: C4, fx: [[OP.OP_F, 0x0010]] } };
  assert.deepEqual(perTick(play(pitch), 7, (v) => v.noteVal - C4), [0, 16, 32, 48, 64, 80, 80]);
  const glide = { 0: { note: C4 }, 1: { note: C4 + 64, inst: 0, fx: [[OP.OP_G, 0x0020]] } };
  assert.deepEqual(perTick(play(glide), 10, (v) => v.noteVal - C4).slice(6), [0, 32, 64, 64]);
});

test("a pitch slide and a volume slide in one cell both run, whichever slot each is in", () => {
  const E = [OP.OP_E, 0x0010], F = [OP.OP_F, 0x0010], D = [OP.OP_D, 0x0400], up = [OP.OP_D, 0x1000];
  const run = (fx) => perTick(play({ 0: { note: C4, vol: [SET, 200], fx } }), 7, (v) => [v.noteVal - C4, v.rowVolume]);
  const both = (pitch, vol) => [0, 1, 2, 3, 4, 5, 5].map((t) => [0 + pitch * t, 200 + vol * t]);
  assert.deepEqual(run([E, D]), both(-16, -16));
  assert.deepEqual(run([D, E]), both(-16, -16));
  assert.deepEqual(run([up, F]), both(16, 4));
  // Two of a kind: the second slot's.
  assert.deepEqual(run([E, F]), both(16, 0));
  assert.deepEqual(run([D, up]), both(0, 4));
});

test("a volume slide by 15 takes a step on the first tick too; the fine forms only that one", () => {
  const run = (arg, vol = 0) => volumes(play({ 0: { note: C4, vol: [SET, vol] }, 1: { fx: [[OP.OP_D, arg]] } }), 13).slice(6);
  assert.deepEqual(run(0x0f00, 250), [190, 130, 70, 10, 0, 0, 0]);
  assert.deepEqual(run(0xf000), [60, 120, 180, 240, 255, 255, 255]);
  assert.deepEqual(run(0xff00), [60, 60, 60, 60, 60, 60, 60]);
  assert.deepEqual(run(0x2f00), [8, 8, 8, 8, 8, 8, 8]);
  const k = volumes(play({ 0: { note: C4, vol: [SET, 250] }, 1: { fx: [[OP.OP_K, 0x0f00]] } }), 8).slice(6);
  assert.deepEqual(k, [190, 130], "K and L alike");
});

test("a tone portamento goes on by itself, and a G without a note changes its speed", () => {
  const set = { 0: { note: C4 }, 1: { note: C4 + 0x400, inst: 0, fx: [[OP.OP_G, 0x0010]] } };
  /** The pitch on each tick of rows 2…4, from the note. */
  const run = (rows) => perTick(play({ ...set, ...rows }), 30, (v) => v.noteVal - C4).slice(12);
  const steps = (from, ...speeds) => speeds.flatMap((s) => { const at = from; from += 5 * s; return [0, 1, 2, 3, 4, 5].map((t) => at + t * s); });
  const on = steps(80, 0x10, 0x10, 0x10);
  assert.deepEqual(run({}), on, "over empty rows");
  assert.deepEqual(run({ 3: { fx: [[OP.OP_G, 0]] } }), on, "G $0000 neither stops nor changes it");
  for (const row of [{ fx: [[OP.OP_D, 0x0100]] }, { fx: [[OP.OP_J, 0x0407]] }, { fx: [[OP.OP_H, 0x4420]] }, { fx: [[OP.OP_Q, 0x0300]] }, { fx: [[OP.OP_L, 0x0100]] }, { note: 1 }]) {
    assert.deepEqual(run({ 3: row }), on, JSON.stringify(row));
  }
  assert.deepEqual(run({ 3: { fx: [[OP.OP_G, 0x0020]] } }), steps(80, 0x10, 0x20, 0x20), "faster from the row's second tick, and it stays");
  assert.deepEqual(run({ 3: { fx: [[OP.OP_D, 0x0100], [OP.OP_G, 0x0004]] } }), steps(80, 0x10, 4, 4), "slower, from the second slot");
  assert.deepEqual(run({ 3: { note: C4, inst: 0, fx: [[OP.OP_G, 0]] } }), steps(80, 0x10, -0x10, -0x10), "a new target at the speed in force");
  assert.deepEqual(run({ 3: { note: C4 - 0x100 } }).slice(6), Array(12).fill(-0x100), "a struck note ends it");
});

test("an arpeggio's first tick is the note, and the row's ticks go note, x, y", () => {
  const eng = play({ 0: { note: C4, fx: [[OP.OP_J, 0x0407]] } });
  assert.deepEqual(perTick(eng, 7, (v) => v.renderPitch - C4), [0, 0x400, 0x700, 0, 0x400, 0x700, 0]);
});

test("the oscillators step, then are read, on every tick of the row", () => {
  const at = (t, speed) => PARTS.lfoSampleWide(((t + 1) * speed) % LFO_PHASE_STEPS, 0);
  const ticks = Array.from({ length: 12 }, (_, t) => t);
  const fx = (op, arg) => ({ 0: { note: C4, vol: [SET, 128], fx: [[op, arg]] }, 1: { fx: [[op, arg]] } });
  assert.deepEqual(perTick(play(fx(OP.OP_H, 0x4440)), 12, (v) => v.renderPitch - C4),
    ticks.map((t) => (at(t, 0x44) * 0x40) >> 6));
  assert.deepEqual(volumes(play(fx(OP.OP_R, 0x4440)), 12), ticks.map((t) => 128 + 4 * ((at(t, 0x44) * 0x40) >> 9)));
  assert.deepEqual(perTick(play(fx(OP.OP_Y, 0x4440)), 12, (v) => v.panbrelloOffset), ticks.map((t) => (at(t, 0x44) * 0x40) >> 7));
});

test("every struck note starts the vibrato over, one without a vibrato beside it too; a rest does not", () => {
  const at = (t) => (PARTS.lfoSampleWide(((t + 1) * 0x44) % LFO_PHASE_STEPS, 0) * 0x40) >> 6;
  const H = [[OP.OP_H, 0x4440]];
  /** The vibrato of row 3, after one on row 0 and what stands on row 2. */
  const late = (row2, wave = 0x3000) => perTick(play({ 0: { note: C4, fx: [...H, [OP.OP_S, wave]] }, 2: row2, 3: { fx: H } }), 24, (v) => v.renderPitch - C4).slice(18);
  const from = (t) => [0, 1, 2, 3, 4, 5].map((k) => at(t + k));
  assert.notDeepEqual(from(0), from(6));
  assert.deepEqual(late({ note: C4 }), from(0), "from the note's own pitch: not Impulse Tracker's rule, on purpose (spec §6)");
  assert.deepEqual(late({}), from(6), "the same note: on from where it stood");
  assert.deepEqual(late({ note: C4 }, 0x3400), from(6), "S $3400 keeps the phase over a note");
});

test("S $3xyy's bit 6 makes the lane's vibrato four times as wide, till the next S $3x", () => {
  const at = (t) => PARTS.lfoSampleWide(((t + 1) * 0x44) % LFO_PHASE_STEPS, 0);
  const run = (op, arg, wave, next) => perTick(play({ 0: { note: C4, fx: [[op, arg], [OP.OP_S, wave]] }, 1: { fx: next } }), 12, (v) => v.renderPitch - C4);
  const swings = (t, shift) => (at(t) * 0x40) >> shift, ticks = Array.from({ length: 12 }, (_, t) => t);
  assert.deepEqual(run(OP.OP_H, 0x4440, 0x3040, [[OP.OP_K, 0x0100]]), ticks.map((t) => swings(t, 4)), "H, and the K after it");
  assert.deepEqual(run(OP.OP_U, 0x4440, 0x3040, [[OP.OP_U, 0]]), ticks.map((t) => swings(t, 6)), "U, as far as an H");
  assert.deepEqual(run(OP.OP_H, 0x4440, 0x3040, [[OP.OP_H, 0], [OP.OP_S, 0x3000]]),
    ticks.map((t) => swings(t, t < 6 ? 4 : 6)), "S $3000 ends it");
  const r = (wave) => volumes(play({ 0: { note: C4, vol: [SET, 128], fx: [[OP.OP_R, 0x4440], [OP.OP_S, wave]] } }), 6);
  assert.deepEqual(r(0x4040), r(0x4000), "the vibrato's alone");
});

test("a tremor's phases are whole ticks, the first tick among them, and run on over rows", () => {
  const i = [[OP.OP_I, 0x0100]]; // on 2, off 1
  assert.deepEqual(volumes(play({ 0: { note: C4, fx: i }, 1: { fx: i } }), 12).map((v) => (v ? 1 : 0)),
    [1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0]);
  const five = [[OP.OP_I, 0x0201]]; // on 3, off 2
  assert.deepEqual(volumes(play({ 0: { note: C4, fx: five }, 1: { fx: five } }), 12).map((v) => (v ? 1 : 0)),
    [1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1]);
});

test("a delayed note is not slid on the tick it is struck", () => {
  const eng = play({ 0: { note: C4, vol: [SET, 200], fx: [[OP.OP_D, 0x0400], [OP.OP_S, 0xd300]] } });
  assert.deepEqual(perTick(eng, 6, (v) => (v.active ? v.rowVolume : null)), [null, null, null, 200, 184, 168]);
});

test("a pattern delay's repeat runs the effects again, and of the columns only the slides", () => {
  const delay = { 1: { fx: [[OP.OP_S, 0xe100]] } };
  const lane = (cell) => play(null, { lanes: [{ 0: { note: C4, vol: [SET, 200] }, 1: cell }, delay] });
  const row1 = (cell) => volumes(lane(cell), 18).slice(6);
  assert.deepEqual(row1({ vol: [SET, 100], fx: [[OP.OP_D, 0x0200]] }),
    [100, 92, 84, 76, 68, 60, 60, 52, 44, 36, 28, 20], "the SET is not said twice");
  assert.deepEqual(row1({ vol: [FINE, 20] }), Array(12).fill(180), "a fine slide acts once");
  assert.deepEqual(row1({ vol: [DOWN, 5] }), [200, 195, 190, 185, 180, 175, 175, 170, 165, 160, 155, 150]);
  assert.deepEqual(row1({ fx: [[OP.OP_D, 0xf500]] }), [...Array(6).fill(180), ...Array(6).fill(160)], "D's on every repeat");
});

/** The ticks on which lane 0's sample starts over. */
function strikes(eng, n) {
  let last = Infinity;
  return perTick(eng, n, (v) => { const hit = v.active && v.samplePos <= 2 && last > 2; last = v.active ? v.samplePos : Infinity; return hit; })
    .flatMap((hit, t) => (hit ? [t] : []));
}

test("Q counts down from row to row; a note on the row loads it, one without does not", () => {
  const long = { len: 20000 };
  const q = (y) => [[OP.OP_Q, y << 8]];
  assert.deepEqual(strikes(play({ 0: { note: C4, fx: q(4) }, 1: { fx: q(4) } }, long), 12), [0, 4, 8]);
  assert.deepEqual(strikes(play({ 0: { note: C4, fx: q(4) }, 1: { note: C4, fx: q(4) } }, long), 12), [0, 4, 6, 10]);
  assert.deepEqual(strikes(play({ 0: { note: C4 }, 1: { fx: q(3) } }, long), 12), [0, 6, 9], "nothing counted yet: at once");
  assert.deepEqual(strikes(play({ 0: { note: C4, fx: q(4) }, 2: { fx: q(4) } }, long), 18), [0, 4, 14], "still over a row without");
});

// The one deliberate exception to Impulse Tracker's rules (engine spec §6): its
// Q strikes nothing once the sample has ended. it2taud leaves such a Q out.
test("Q strikes a sample that has run out, but no note that was cut or faded out", () => {
  const short = { loop: false, len: 500 };
  const q = [[OP.OP_Q, 0x0200]];
  assert.deepEqual(strikes(play({ 0: { note: C4, fx: q } }, short), 6), [0, 2, 4]);
  const eng = play({ 0: { note: C4 }, 2: { fx: q } }, short);
  assert.deepEqual(perTick(eng, 14, (v) => v.active).slice(1, 12), Array(11).fill(false), "it had stopped");
  assert.equal(lane0(eng).active, true);
  assert.equal(lane0(eng).rowVolume, 255, "at the volume it had");
  assert.deepEqual(strikes(play({ 0: { note: C4 }, 1: { note: 2, inst: 0 }, 2: { fx: q } }, short), 18), [0], "cut after it had run out");
  assert.deepEqual(strikes(play({ 0: { note: C4 }, 1: { note: 2, inst: 0 }, 2: { fx: q } }), 18), [0], "cut while it sounded");
});

// Impulse Tracker's CommandQ (IT_M_EFF.INC) writes the sample's position alone;
// recorded in IT.EXE 2.14, whose released note dies away under a roll.
test("Q starts the sample over and nothing else of the note", () => {
  // A volume envelope from 63 to 0 over some 24 ticks; a fade of 64/1024 a tick.
  const rec = { 15: 0, 16: 0x20, 21: 0x3f, 22: 0x78, 23: 0, 24: 0, 172: 64, 173: 0 };
  const q = [[OP.OP_Q, 0x0200]], rows = (more) => ({ 0: { note: C4, fx: q }, 1: { fx: q, ...more }, 2: { fx: q } });
  const look = (cells, flag = 0) => perTick(play(cells, { len: 20000, rec: { ...rec, 186: flag } }), 18,
    (v) => [v.samplePos <= 2, +v.envVolume.toFixed(3), v.keyOff, v.fadeoutVolume]);
  const plain = perTick(play({ 0: { note: C4 } }, { len: 20000, rec }), 18, (v) => +v.envVolume.toFixed(3));
  assert.ok(plain[17] < plain[1] && plain[17] > 0, "an envelope that falls all along");
  const held = look(rows({}));
  assert.deepEqual(held.map((x) => x[0]).slice(0, 7), [true, false, true, false, true, false, true], "struck every other tick");
  assert.deepEqual(held.map((x) => x[1]), plain, "the envelope as if there were no Q");
  const off = look(rows({ note: 1, inst: 0 }));
  assert.ok(off.slice(6).every((x) => x[2]), "a key-off stays");
  assert.deepEqual(off.slice(6, 10).map((x) => x[3]), [1, 1 - 1 / 16, 1 - 2 / 16, 1 - 3 / 16], "and its fade goes on");
  const fresh = look(rows({ note: 1, inst: 0 }), 0x41);      // byte 186 bit 6, New Note Action cut
  assert.ok(fresh.some((x, t) => t > 6 && x[0] && !x[2] && x[3] === 1), "one that follows the New Note Action is a new note");
});

test("a note out of its sample keeps its clocks for the Q that strikes it", () => {
  const rec = { 16: 0x20, 21: 0x3f, 22: 0x78, 23: 0, 24: 0 };
  const eng = play({ 0: { note: C4 }, 2: { fx: [[OP.OP_Q, 0x0200]] } }, { loop: false, len: 500, rec });
  const seen = perTick(eng, 14, (v) => [v.active, v.envVolume]);
  assert.equal(seen[5][0], false);
  assert.equal(seen[12][0], true, "struck on the third row");
  const looped = perTick(play({ 0: { note: C4 } }, { rec }), 14, (v) => v.envVolume);
  assert.deepEqual(seen.map((x) => x[1]), looped, "with the envelope where a note that goes on has it");
});

test("beside a note delay the columns wait for the tick it names, a slide for the one after", () => {
  const s = (x) => [[OP.OP_S, 0xd000 | x << 8]];
  const row1 = (cell) => volumes(play({ 0: { note: C4, vol: [SET, 200] }, 1: cell }), 12).slice(6);
  assert.deepEqual(row1({ note: C4, vol: [SET, 100], fx: s(3) }), [200, 200, 200, 100, 100, 100]);
  assert.deepEqual(row1({ vol: [SET, 100], fx: s(2) }), [200, 200, 100, 100, 100, 100], "without a note too");
  assert.deepEqual(row1({ note: C4, inst: 0, vol: [DOWN, 10], fx: s(2) }), [200, 200, 200, 190, 180, 170]);
  assert.deepEqual(row1({ vol: [FINE, 20], fx: s(4) }), [200, 200, 200, 200, 180, 180]);
  assert.deepEqual(row1({ note: C4, vol: [SET, 100], fx: s(7) }), Array(6).fill(200), "past the row's end, never");
  assert.deepEqual(row1({ note: 1, inst: 0, vol: [SET, 100], fx: s(3) }), [200, 200, 200, 100, 100, 100], "nor a key-off's before it");
});

// `S $Dx` delays the ROW, not the note (Impulse Tracker's SDx reads nothing of
// its cell before its tick: IT_M_EFF.INC InitCommandSDx).
test("a note delay holds the other effect back too, and the delayed tick is its first", () => {
  const s = (x, y = 0) => [OP.OP_S, 0xd000 | x << 8 | y];
  const row1 = (cell, read = (v) => v.rowVolume, opts) => perTick(play({ 0: { note: C4, vol: [SET, 200] }, 1: cell }, opts), 12, read).slice(6);
  const pitch = (v) => v.noteVal - C4;
  assert.deepEqual(row1({ fx: [s(3), [OP.OP_D, 0x0200]] }), [200, 200, 200, 200, 192, 184], "in either slot");
  assert.deepEqual(row1({ fx: [[OP.OP_F, 0x0010], s(2)] }, pitch), [0, 0, 0, 0x10, 0x20, 0x30], "the slide too, on the note that sounds");
  assert.deepEqual(row1({ note: C4 + 0x100, inst: 0, fx: [[OP.OP_G, 0x0010], s(3)] }, pitch), [0, 0, 0, 0, 0x10, 0x20], "a glide's target is the delayed tick's");
  assert.deepEqual(row1({ fx: [[OP.OP_J, 0x4000], s(2)] }, (v) => Math.round(v.pitchModDelta)).map((x) => x !== 0),
    [false, false, false, true, false, false], "an arpeggio starts from the note");
  assert.deepEqual(row1({ fx: [[OP.OP_D, 0x0200], s(6)] }), Array(6).fill(200), "past the row's end it never comes");
  // A cut names a tick of the row, and is read on the cell's.
  assert.deepEqual(row1({ note: C4, vol: [SET, 100], fx: [s(2), [OP.OP_S, 0xc400]] }), [200, 200, 100, 100, 0, 0]);
  assert.deepEqual(row1({ note: C4, vol: [SET, 100], fx: [s(3), [OP.OP_S, 0xc200]] }), [200, 200, 200, 100, 100, 100], "one before it never comes");
  // …and the action of S $Dxny counts from it, as ever.
  const acted = perTick(play({ 0: { note: C4 }, 1: { fx: [s(2, 0x12), [OP.OP_D, 0x0200]] } }), 12, (v) => v.active && v.rampOutSamples === 0);
  assert.deepEqual(acted.slice(6, 11), [true, true, true, true, false], "cut on tick 2 + 2");
});

test("the song's own commands wait with their cell: a speed, a tempo, a pattern delay", () => {
  const s = (x) => [OP.OP_S, 0xd000 | x << 8];
  const states = (cell, n) => {
    const eng = play({ 0: cell });
    return perTick(eng, n, () => { const t = eng.playheads[0].trackerState; return [t.rowIndex, eng.playheads[0].tickRate, eng.playheads[0].bpm]; });
  };
  assert.deepEqual(states({ fx: [[OP.OP_A, 0x0400], s(2)] }, 5).map(([r, sp]) => [r, sp]), [[0, 6], [0, 6], [0, 4], [0, 4], [1, 4]]);
  const t = play({ 0: { fx: [[OP.OP_T, 0x7d00], s(1)] } });
  assert.equal(perTick(t, 1, () => t.playheads[0].bpm)[0], 125, "125 till its tick");
  assert.equal(perTick(t, 1, () => t.playheads[0].bpm)[0], 150);
  assert.deepEqual(states({ fx: [[OP.OP_S, 0xe100], s(2)] }, 13).map(([r]) => r), [...Array(12).fill(0), 1]);
  assert.deepEqual(states({ fx: [[OP.OP_A, 0x0300], s(7)] }, 7).map(([r, sp]) => [r, sp]).slice(5), [[0, 6], [1, 6]], "never past the row's end");
});

test("a pattern delay plays a delayed row again whole, note or none", () => {
  // IT_MUSIC.ASM UpdateEffectData gives SDx its cell back before the tick.
  const lanes = [{ 0: { note: C4, vol: [SET, 200] }, 1: { vol: [FINE, 20], fx: [[OP.OP_S, 0xd200]] } }, { 1: { fx: [[OP.OP_S, 0xe100]] } }];
  assert.deepEqual(volumes(play(null, { lanes }), 18).slice(6), [200, 200, 180, 180, 180, 180, 180, 180, 160, 160, 160, 160]);
});

test("a retriggered metainstrument brings back the layers that ran out, and only for its own note", () => {
  // Slot 3 layers a short one-shot (1) and a longer one (2).
  const eng = play({});
  const rec = (len) => {
    const r = new Uint8Array(256);
    r[4] = len & 0xff; r[5] = len >> 8; r[6] = 48000 & 0xff; r[7] = 48000 >> 8;
    r[21] = 0x3f; r[171] = 255; r[182] = r[183] = 0xff; r[196] = 255;
    return r;
  };
  eng.uploadInstrument(1, rec(500));
  eng.uploadInstrument(2, rec(3000));
  eng.uploadInstrument(3, buildMetaRecord([1, 2].map((slot) => makeMetaLayer(slot, 159, 0, 0, 0xffff, 0, 63))));
  const pat = new Uint8Array(PATTERN_BYTES_WIDE);
  for (let r = 0; r < 64; r++) pat[r * CELL_BYTES_WIDE + 8] = 0x33;
  pat[1] = 0x50; pat[2] = 3;
  const o = CELL_BYTES_WIDE; pat[o + 5] = OP.OP_Q; pat[o + 7] = 0x06;
  const n = 3 * CELL_BYTES_WIDE; pat[n + 1] = 0x50; pat[n + 2] = 1;
  eng.uploadPattern(0, pat);
  const ts = eng.playheads[0].trackerState;
  const state = perTick(eng, 20, (v) => [v.active, ts.backgroundVoices.map((b) => b.active)]);
  assert.deepEqual(state[0], [true, [true]]);
  assert.deepEqual(state[2], [false, [true]], "the first layer has run out");
  assert.deepEqual(state[5], [false, [false]], "and the second, which stays for a Q");
  assert.deepEqual(state[6], [true, [true]], "Q on the next row's first tick strikes both");
  assert.deepEqual(state[19][1], [], "another note lets the parked layer go");
});

test("a filtered note is filtered from its first frame", () => {
  const eng = play({ 0: { note: C4 } }, { rec: { 182: 60, 183: 0 } });
  eng.renderFrames(0, 1, new Uint8Array(TRACKER_CHUNK * 2));
  assert.equal(lane0(eng).filterCutoffCached, 60);
});
