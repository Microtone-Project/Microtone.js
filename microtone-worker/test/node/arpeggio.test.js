// Arpeggio… (items 484, 490): two intervals up or down from a note → the `J`
// that plays them.
// What the command means is read back through pitchplot.js `arpOffsets`, the
// twin of effects.c OP_J, so nothing here restates the format.

import test from "node:test";
import assert from "node:assert/strict";

import { EffectOp } from "../../core/engine/tables.js";
import { finePreset, isAbsolute, noteOfAmigaPeriod, pitchTablePresets } from "../../core/tuning/pitchtables.js";
import { arpeggioCommand, planArpeggio, stepUnits, stepsFitBytes, stepsOfOffset } from "../../src/doc/arpeggio.js";
import { noteBefore, patternNoteBefore } from "../../src/doc/instcontext.js";
import { arpOffsets } from "../../src/ui/pitchplot.js";
import { blockToolItems, isBlockTool, typedInterval } from "../../src/ui/blocktools.js";
import { COL_FX, COL_FX2, COL_INST, COL_NOTE, COL_PAN, COL_VOL } from "../../src/ui/edit.js";

const { OP_J, OP_COLON, OP_D, OP_O } = EffectOp;
const P = Object.fromEntries(Object.entries(pitchTablePresets).map(([k, p]) => [k, finePreset(p)]));
const C4 = 0x5000;
const typed = (...texts) => texts.map(typedInterval);
const cmd = (a, b, preset, note = C4) => arpeggioCommand(typed(a, b), note, preset);
const cents = (units) => (units * 1200) / 4096;

/** A cell's bytes with the two effects given as [op, arg]. */
function cell(fx = [0, 0], fx2 = [0, 0], more = {}) {
  const bytes = new Uint8Array(16);
  [[5, fx], [10, fx2]].forEach(([at, [op, arg]]) => { bytes[at] = op; bytes[at + 1] = arg & 0xff; bytes[at + 2] = arg >>> 8; });
  return { pat: 0, row: 0, bytes, note: C4, preset: P[120], interrupt: false, ...more };
}
const fxOf = (b) => ({ effect: b[5], effectArg: b[6] | (b[7] << 8), effect2: b[10], effectArg2: b[11] | (b[12] << 8) });
/** The offsets the engine would play a cell with, after a row that left `mem`. */
const played = (b, mem = { j: 0x1234, jExt1: 0x321, jExt2: 0x654 }) => arpOffsets(fxOf(b), true, mem);

test("what a box takes: steps, cents, a ratio, 65536-TET steps in hex", () => {
  assert.deepEqual(typedInterval("7"), { steps: 7 });
  assert.deepEqual(typedInterval(" +7 "), { steps: 7 });
  assert.deepEqual(typedInterval("0"), { steps: 0 });
  assert.ok(Math.abs(cents(typedInterval("386c").units) - 386) < 0.01);
  assert.ok(Math.abs(cents(typedInterval("5/4").units) - 386.314) < 0.01);
  assert.deepEqual(typedInterval("5:4"), typedInterval("5/4"));
  assert.deepEqual(typedInterval("$5550"), { units: 0x555 });
  for (const bad of ["", " ", "1.5", ".5", "E-4", "5/0", "c", "4 7"]) assert.equal(typedInterval(bad), null, bad);
});

test("the documents' own examples: a minor and a major chord in 12-TET", () => {
  assert.deepEqual(cmd("3", "7", P[120]), { arg: 0x0400, ext: 0x0955 });
  assert.deepEqual(cmd("4", "7", P[120]), { arg: 0x0555, ext: 0x0955 });
  assert.deepEqual(cmd("5/4", "3/2", P[120]), { arg: 0x0527, ext: 0x095c });
  assert.deepEqual(cmd("12", "24", P[120]), { arg: 0x1000, ext: 0x2000 });
});

test("one slot is for steps of 1-, 2-, 4-, 8- and 16-TET alone", () => {
  for (const presets of [pitchTablePresets, P]) {
    assert.deepEqual(Object.values(presets).filter(stepsFitBytes).map((p) => p.name),
      ["Octave only", "2-TET", "4-TET", "8-TET", "16-TET"]);
  }
  assert.deepEqual(cmd("5", "9", P[160]), { arg: 0x0509, ext: null });
  assert.deepEqual(cmd("1", "2", P[10]), { arg: 0x1020, ext: null });
  assert.deepEqual(cmd("3", "0", P[40]), { arg: 0x0c00, ext: null });
  // The same size typed any other way, or one of the two: the long form.
  assert.deepEqual(cmd("375c", "9", P[160]), { arg: 0x0500, ext: 0x0900 });
  assert.deepEqual(cmd("3", "6", P[120]), { arg: 0x0400, ext: 0x0800 });
});

test("0 recalls, so an interval of nothing is a 1 in the long form", () => {
  assert.deepEqual(cmd("0", "7", P[120]), { arg: 1, ext: 0x0955 });
  assert.deepEqual(cmd("7", "0", P[120]), { arg: 0x0955, ext: 1 });
  for (const p of [P[120], P[160], P[0]]) assert.deepEqual(cmd("0", "0", p), { error: "still" });
});

test("the long form goes down as well, and is heard as typed (item 490)", () => {
  assert.deepEqual(cmd("-3", "7", P[120]), { arg: 0xfc00, ext: 0x0955 });
  assert.deepEqual(cmd("-5", "-12", P[120]), { arg: 0xf955, ext: 0xf000 });
  assert.deepEqual(cmd("4/5", "-1200c", P[120]), { arg: 0xfad9, ext: 0xf000 });
  for (const [a, b, want] of [["-3", "7", [-0x400, 0x955]], ["-5", "-12", [-0x6ab, -0x1000]], ["0", "-1", [1, -0x155]]]) {
    const { writes } = planArpeggio([cell()], typed(a, b), 5);
    assert.deepEqual(played(writes[0].bytes), want, `${a} ${b}`);
  }
  // The short form is bytes and only goes up, so one interval down is enough for the long one.
  assert.deepEqual(cmd("5", "-4", P[160]), { arg: 0x0500, ext: 0xfc00 });
  assert.deepEqual(cmd("5", "4", P[160]), { arg: 0x0504, ext: null });
});

test("how far each form reaches", () => {
  assert.deepEqual(cmd("95", "-96", P[120]), { arg: 0x7eab, ext: 0x8000 });
  assert.deepEqual(cmd("96", "7", P[120]), { error: "range" }, "eight octaves up is one unit too many");
  assert.deepEqual(cmd("7", "-97", P[120]), { error: "range" });
  assert.deepEqual(cmd("255", "1", P[160]), { arg: 0xff01, ext: null });
  assert.deepEqual(cmd("256", "1", P[160]), { error: "range" });
  assert.deepEqual(cmd("255", "-1", P[160]), { error: "range" }, "…and the long form less far than the short");
});

test("steps of an unequal scale are counted from the note", () => {
  const pyth = P[10121], [d0, d1, d2] = pyth.table;
  assert.equal(stepUnits(1, C4 + d0, pyth), d1);
  assert.equal(stepUnits(1, C4 + d1, pyth), d2 - d1);
  assert.notEqual(Math.round(d1), Math.round(d2 - d1));
  assert.equal(stepUnits(12, C4 + d1, pyth), 0x1000);
  assert.equal(stepUnits(-1, C4, pyth), pyth.table[11] - 0x1000);
  // A detuned note takes its detune along; with no note, middle C stands in.
  assert.equal(stepUnits(1, C4 + 9, pyth), d1);
  assert.equal(stepUnits(1, 0, pyth), d1);
  assert.equal(stepUnits(1, 0x15, pyth), d1);
});

test("notations with no scale of their own have steps too", () => {
  assert.equal(stepUnits(0x5550, C4, P[0]), 0x555); // Raw: 65536-TET steps
  assert.equal(stepUnits(28, C4, P[2]), noteOfAmigaPeriod(400) - C4); // a period shorter by 28
  assert.equal(stepUnits(1000, C4, P[1]), P[1].table.at(-1) - 0x2000); // ProTracker's table ends
  assert.ok(Math.abs(stepUnits(13, C4, P[35130]) - 4096 * Math.log2(3)) < 1); // Bohlen–Pierce: a tritave
});

test("a J read back gives the steps that wrote it, in every notation", () => {
  let n = 0;
  for (const p of Object.values(P)) {
    if (p.table.length === 0) continue;
    const roots = isAbsolute(p) ? [0, 7, 20] : p.table.map((_, i) => i);
    for (const i of roots) {
      const note = (p.base ?? C4) + p.table[i];
      const top = isAbsolute(p) ? p.table.length - 1 - i : 2 * p.table.length + 1;
      const low = isAbsolute(p) ? 0 - i : -2 * p.table.length - 1;
      for (let k = low; k <= top; k++) {
        assert.equal(stepsOfOffset(Math.round(stepUnits(k, note, p)), note, p), k, `${p.name} degree ${i}, ${k} steps`);
        n++;
      }
    }
  }
  assert.ok(n > 20000);
  assert.equal(stepsOfOffset(0x527, C4, P[120]), null); // 5/4 is no number of semitones
  assert.equal(stepsOfOffset(0x527, C4, P[0]), 0x5270);
  assert.equal(stepsOfOffset(Math.round(stepUnits(28, C4, P[2])), C4, P[2]), 28);
});

test("the long form goes J first whichever column is in play, and is heard as typed", () => {
  for (const slot of [5, 10]) {
    const { writes, lost } = planArpeggio([cell()], typed("4", "7"), slot);
    assert.deepEqual(fxOf(writes[0].bytes), { effect: OP_J, effectArg: 0x0555, effect2: OP_COLON, effectArg2: 0x0955 });
    assert.deepEqual(played(writes[0].bytes), [0x555, 0x955]);
    assert.equal(lost, 0);
  }
});

test("the short form keeps to its column, and no `:` or `J` beside it changes it", () => {
  const at16 = { preset: P[160] };
  for (const slot of [5, 10]) {
    const mine = (own, beside) => (slot === 5 ? cell(own, beside, at16) : cell(beside, own, at16));
    const other = slot === 5 ? "effect2" : "effect";
    let p = planArpeggio([mine([0, 0], [OP_D, 0x0a00])], typed("5", "9"), slot);
    assert.deepEqual(played(p.writes[0].bytes), [0x500, 0x900]);
    assert.equal(fxOf(p.writes[0].bytes)[other], OP_D); // a slide there stays
    assert.equal(p.lost, 0);
    // Left behind by a long arpeggio, a `:` would make the two bytes one offset.
    for (const [own, beside] of [[[OP_J, 0x555], [OP_COLON, 0x955]], [[OP_COLON, 0x955], [OP_J, 0x555]]]) {
      p = planArpeggio([mine(own, beside)], typed("5", "9"), slot);
      assert.deepEqual(played(p.writes[0].bytes), [0x500, 0x900]);
      assert.equal(fxOf(p.writes[0].bytes)[other], 0);
      assert.equal(p.lost, 0);
    }
  }
});

test("every other command written over is counted, an old arpeggio's halves are not", () => {
  const lost = (c, slot = 5, ivs = typed("4", "7")) => planArpeggio([c], ivs, slot).lost;
  assert.equal(lost(cell([0, 0], [OP_D, 0x0a00])), 1);
  assert.equal(lost(cell([OP_D, 0x0a00], [0, 0]), 10), 1);
  assert.equal(lost(cell([OP_D, 0x0a00], [OP_O, 0x100])), 2);
  assert.equal(lost(cell([OP_D, 0x0a00], [OP_O, 0x100], { preset: P[160] }), 5, typed("5", "9")), 1); // one slot, one lost
  assert.equal(lost(cell([OP_J, 0x555], [OP_COLON, 0x123])), 0);
  assert.equal(lost(cell([OP_O, 0x100], [OP_COLON, 0x123])), 2);
});

test("an interrupt whose argument changes is told, whichever way it changes", () => {
  const INT = { interrupt: true };
  const plan = (c, slot = 5, ivs = typed("4", "7")) => {
    const { interrupts, lost } = planArpeggio([c], ivs, slot);
    return [interrupts, lost];
  };
  assert.deepEqual(plan(cell([0, 0], [0, 0], INT)), [1, 0]); // the long form's `:` gives it one
  assert.deepEqual(plan(cell([OP_D, 0x0a00], [OP_COLON, 0x123], INT)), [1, 1]); // …or another one
  assert.deepEqual(plan(cell([OP_COLON, 0x955], [0, 0], INT)), [0, 0]); // …or, by chance, the same
  // The short form brings no `:`, and takes one away.
  const short = { ...INT, preset: P[160] }, ivs = typed("5", "9");
  assert.deepEqual(plan(cell([0, 0], [0, 0], short), 5, ivs), [0, 0]);
  assert.deepEqual(plan(cell([OP_J, 0x505], [OP_COLON, 0x123], short), 5, ivs), [1, 0]);
  assert.deepEqual(plan(cell([OP_COLON, 0x123], [0, 0], short), 5, ivs), [1, 0]);
  assert.deepEqual(plan(cell([OP_J, 0x505], [OP_COLON, 0], short), 5, ivs), [0, 0]); // `: $0000` is no argument
  // Nothing is said of a row without a marker.
  assert.deepEqual(plan(cell([OP_J, 0x505], [OP_COLON, 0x123])), [0, 0]);
});

test("a block: each cell by its own note, and nothing written where nothing changes", () => {
  const pyth = P[10121];
  const cells = [0, 1].map((d) => cell([0, 0], [0, 0], { row: d, note: C4 + pyth.table[d], preset: pyth }));
  const p = planArpeggio(cells, typed("1", "7"), 5);
  assert.equal(p.writes.length, 2);
  assert.notDeepEqual(p.commands[0], p.commands[1]);
  p.commands.forEach((c, i) => assert.deepEqual(played(p.writes[i].bytes), [c.arg, c.ext]));
  assert.ok(cells.every((c) => c.bytes.every((b) => b === 0)), "the cells themselves are not touched");
  const again = planArpeggio(p.writes.map((w, i) => ({ ...cells[i], bytes: w.bytes })), typed("1", "7"), 5);
  assert.deepEqual([again.writes.length, again.lost], [0, 0]);
});

test("the note above: up the lane through the cues, past sentinels", () => {
  const pattern = (notes) => Array.from({ length: 64 }, (_, r) => ({ note: notes[r] ?? 0, instrment: 0 }));
  const words = (...pats) => { const w = new Uint16Array(66).fill(0x7fff); pats.forEach((p, i) => { w[i] = p; }); w[64] = w[65] = 0; return w; };
  const song = { patterns: [pattern({ 3: 0x5400, 5: 0x01 }), pattern({ 8: 0x5955 })], cues: [words(0, 1), words(1)] };
  assert.equal(noteBefore(song, 0, 0, 3), 0);
  assert.equal(noteBefore(song, 0, 0, 10), 0x5400); // a key-off is no note
  assert.equal(noteBefore(song, 0, 1, 4), 0x5400);
  assert.equal(noteBefore(song, 0, 1, 9), 0x5955);
  assert.equal(patternNoteBefore(song, 1, 9), 0x5955);
  assert.equal(patternNoteBefore(song, 1, 8), 0); // first played on lane 1 of cue 0
  assert.equal(patternNoteBefore(song, 7, 8), 0);
});

test("the menu: beside either effect column, for one cell or a block", () => {
  const ids = (cols, opts) => blockToolItems(cols, opts).map((i) => i.id).join(",");
  assert.ok(ids([COL_FX], { wide: true }).includes("arpeggio,setBpm"));
  assert.ok(ids([COL_FX2], { wide: true, block: true }).includes("arpeggio,setBpm,fxFill"));
  // A block over more columns has it too, wherever it reaches an effect: both
  // effect columns, the whole cell, a narrow cell's one field of note and effects.
  assert.equal(ids([COL_FX, COL_FX2], { wide: true, block: true }), "arpeggio,findchange");
  assert.equal(ids([COL_NOTE, COL_FX, COL_FX2], { wide: true, block: true }), "transpose,arpeggio,findchange");
  assert.ok(ids([COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX], { wide: true, block: true }).includes("arpeggio"));
  assert.ok(!ids([COL_NOTE, COL_INST], { wide: true, block: true }).includes("arpeggio"));
  assert.ok(!ids([COL_FX], {}).includes("arpeggio"), "a cell with one effect slot cannot hold it");
  assert.equal(isBlockTool("arpeggio"), true);
});
