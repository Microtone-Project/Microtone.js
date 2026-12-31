// An effect does the same in a cell's second slot as in its first
// (TAUD_FILE_FORMAT.md §5.1). The two that the row pass has to look for before
// it runs the slots are the ditto (`7`, core/engine/c/src/row.c ditto_arg and
// ditto_cell) and the glide's note (`G`, `L`: row_glides). src/doc/ditto.js and
// src/doc/bendghosts.js are their twins, held against the engine here.

import { test } from "node:test";
import assert from "node:assert/strict";

import { EffectOp as OP } from "../../core/engine/tables.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { dittoGhosts, dittoCell } from "../../src/doc/ditto.js";
import { bendGhosts } from "../../src/doc/bendghosts.js";
import { narrowCell } from "../../src/doc/upgrade.js";
import { playedRows } from "../../src/convert/modexport.js";
import { play, perTick, lane0, SET, FINE, C4 } from "../fixtures/lane.js";

const NONE = [0, 0], SPEED = 6;
const pitches = (cells, rows, opts) => perTick(play(cells, opts), rows * SPEED, (v) => v.noteVal);
const volumes = (cells, rows) => perTick(play(cells), rows * SPEED, (v) => v.rowVolume);

/** lane.js's cells as the decoded rows the editor's functions read. */
function decoded(cells) {
  return Array.from({ length: 64 }, (_, r) => {
    const c = cells[r] ?? {}, d = new TaudPlayData();
    d.note = c.note ?? 0; d.instrment = c.inst ?? (c.note ? 1 : 0);
    [d.volumeEff, d.volume] = c.vol ?? [FINE, 0];
    d.panEff = FINE;
    [[d.effect, d.effectArg], [d.effect2, d.effectArg2] = NONE] = c.fx?.length ? c.fx : [NONE];
    return d;
  });
}
const slots = (c) => [[c.effect, c.effectArg], [c.effect2, c.effectArg2]];

test("a ditto repeats from either slot, and beside another effect", () => {
  const song = (fx) => ({ 0: { note: C4 }, 1: { note: C4 + 0x100 }, 2: { fx } });
  const want = [0, 1, 0, 1, 0, 1, 1].flatMap((k) => Array(SPEED).fill(C4 + k * 0x100));
  const ditto = [OP.OP_7, 0x0202];
  for (const fx of [[ditto], [NONE, ditto], [[OP.OP_7, 0], ditto], [[OP.OP_7, 0x0202], [OP.OP_7, 0x0101]]]) {
    assert.deepEqual(pitches(song(fx), 7), want, JSON.stringify(fx));
  }
  // The other slot is the arming row's own, whichever it is.
  const D = [OP.OP_D, 0x0400], loud = { vol: [SET, 200] };
  const levels = [ditto, D].map((_, k) => volumes({ 0: { note: C4, ...loud }, 1: { fx: k ? [ditto, D].map(([op, a]) => [op, op === OP.OP_7 ? 0x0102 : a]) : [D, [OP.OP_7, 0x0102]] } }, 3));
  assert.deepEqual(levels[0], levels[1]);
  assert.deepEqual(levels[0].slice(SPEED), [200, 184, 168, 152, 136, 120, 200, 200, 200, 200, 200, 200]);
});

test("`0 $xxxx` puts nothing in the place of the one effect a ditto would copy there", () => {
  const F = [OP.OP_F, 0x0010], D = [OP.OP_D, 0x0400], nop = [0, 1], vol = [SET, 200];
  const cells = (fx) => ({ 0: { note: C4, vol, fx: [F, D] }, 1: { fx: [[OP.OP_7, 0x0103]] }, 2: { fx } });
  const at = (fx) => perTick(play(cells(fx)), 4 * SPEED, (v) => [v.noteVal - C4, v.rowVolume]);
  const step = (p, d) => Array.from({ length: SPEED }, (_, t) => [p * t, 200 - d * t]);
  const whole = step(16, 16);
  for (const [fx, row] of [[[], whole], [[nop], step(0, 16)], [[NONE, nop], step(16, 0)], [[nop, nop], step(0, 0)]]) {
    assert.deepEqual(at(fx), [...whole, ...whole, ...row, ...whole], `${JSON.stringify(fx)}: the note, the volume and the rows after it are repeated all the same`);
    const g = dittoGhosts(decoded(cells(fx)), 64, true)[2];
    assert.deepEqual([g.fx, g.fx2], [fx[0]?.[1] ? null : F, fx[1]?.[1] ? null : D], "and the grids show it so");
  }
});

test("a play from inside a ditto in the second slot has it", () => {
  const cells = { 0: { note: C4 }, 1: { fx: [NONE, [OP.OP_7, 0x0104]] } };
  const eng = play(cells);
  eng.stop?.(0);
  eng.setCuePosition(0, 0);
  eng.setTrackerRow(0, 3);
  const v = lane0(eng);
  assert.deepEqual([v.dittoActive, v.dittoSourceStart, v.dittoLength, v.dittoEndRow], [true, 0, 1, 4]);
});

test("a ditto repeats the second slot as it does the first", () => {
  const D = [OP.OP_D, 0x0400], F = [OP.OP_F, 0x0010], vol = [SET, 200], arm = { fx: [[OP.OP_7, 0x0101]] };
  const slid = [200, 184, 168, 152, 136, 120];
  assert.deepEqual(volumes({ 0: { note: C4, vol, fx: [NONE, D] }, 1: arm }, 2), [...slid, ...slid], "alone in it");
  // A row's own effect takes the place of its own slot's alone.
  const both = perTick(play({ 0: { note: C4, vol, fx: [F, D] }, 1: { note: C4 }, 2: { fx: [[OP.OP_7, 0x0201]] }, 3: { note: C4, fx: [[OP.OP_E, 0x0010]] } }), 4 * SPEED,
    (v) => [v.noteVal - C4, v.rowVolume]);
  assert.deepEqual(both.slice(2 * SPEED, 3 * SPEED), slid.map((l, t) => [16 * t, l]));
  const over = perTick(play({ 0: { note: C4, vol, fx: [F, D] }, 1: arm, 2: { fx: [[OP.OP_7, 0x0201], NONE] } }), 3 * SPEED, (v) => [v.noteVal - C4, v.rowVolume]);
  assert.deepEqual(over.slice(2 * SPEED), slid.map((l, t) => [16 * t, l]));
});

test("a `:` is repeated with the command it stands beside, or not at all", () => {
  const J = [OP.OP_J, 0x0555], more = [OP.OP_COLON, 0x0955], D = [OP.OP_D, 0x0400];
  const row = (fx) => { const [raw, src] = [decoded({ 0: { fx } })[0], decoded({ 0: { fx: [J, more] } })[0]]; return slots(dittoCell(raw, src, true)); };
  assert.deepEqual(row([]), [J, more]);
  assert.deepEqual(row([D]), [D, NONE]);
  assert.deepEqual(row([NONE, D]), [NONE, D]);
  assert.deepEqual(row([[OP.OP_7, 0x0101]]), [J, more]);
  assert.deepEqual(row([[OP.OP_7, 0x0101], D]), [NONE, D]);
});

test("a glide from the second slot bends the note and strikes nothing", () => {
  const D = [OP.OP_D, 0x0100], G = [OP.OP_G, 0x0020];
  const song = (fx, note = C4 + 0x100) => ({ 0: { note: C4 }, 1: { note, inst: 0, fx } });
  const read = (v) => [v.noteVal, v.rowVolume, v.samplePos];
  const run = (fx) => perTick(play(song(fx)), 4 * SPEED, read);
  const first = run([G, D]);
  assert.deepEqual(first.slice(SPEED, SPEED + 3).map(([p]) => p - C4), [0, 0x20, 0x40]);
  assert.deepEqual(run([D, G]), first);
  assert.deepEqual(run([NONE, G]), run([G]));
  // L goes on with G's speed.
  const on = (fx) => perTick(play({ 0: { note: C4 }, 1: { note: C4 + 8, inst: 0, fx: [G] }, 2: { note: C4 + 0x100, inst: 0, fx } }), 4 * SPEED, read);
  assert.deepEqual(on([[OP.OP_H, 0], [OP.OP_L, 0x0100]]).map(([, , pos]) => pos), on([[OP.OP_L, 0x0100], [OP.OP_H, 0]]).map(([, , pos]) => pos));
  assert.notDeepEqual(run([D]), first);
});

test("a slide beside a number alone strikes from the first slot, and only bends from the second", () => {
  // Compilers write it so (TAUD_CONVERSION_NOTES.md §2.2): a tracker's number puts back the volume alone.
  const F = [OP.OP_F, 0x0010];
  const at = (fx) => perTick(play({ 0: { note: C4 }, 1: { inst: 1, fx } }), 8, (v) => v.samplePos)[6];
  assert.ok(at([F]) < at([NONE, F]) / 2);
});

/** Random lanes with the commands of both slots, from a seed. */
function lane(seed) {
  let x = seed * 2654435761 >>> 0;
  const rnd = (n) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
  const effect = (r) => [NONE, NONE, [OP.OP_7, (1 + rnd(Math.max(r, 1))) << 8 | rnd(4)], [OP.OP_G, 0x10 * rnd(9)], [OP.OP_L, 0x0100], [OP.OP_D, 0x0100 << rnd(2) * 4],
    [OP.OP_E, 0x10], [OP.OP_F, 0x18], [OP.OP_COLON, 0x0100], [OP.OP_J, 0x0407], [OP.OP_7, 0], [0, 1 + rnd(99)]][rnd(12)];
  const cells = {};
  for (let r = 0; r < 24; r++) {
    const c = cells[r] = {};
    if (r === 0 || rnd(3) === 0) { c.note = C4 + 0x40 * (rnd(33) - 16); c.inst = r === 0 || rnd(2) ? 1 : 0; }
    if (r > 0 && rnd(2)) c.fx = [effect(r), effect(r)];
    if (rnd(5) === 0) c.vol = [SET, 100 + rnd(100)];
  }
  return cells;
}

test("the editor's twins have what the engine plays, over random lanes", () => {
  let covered = 0, armed2 = 0, glided2 = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const cells = lane(seed), rows = decoded(cells), ditto = dittoGhosts(rows, 64, true);
    const pitches = [];
    bendGhosts(rows, { speed: SPEED, wide: true, instruments: null, ditto, pitches });
    // (The engine reads a row before its first frame.)
    const heard = perTick(play(cells), 24 * SPEED, (v) => v.noteVal).filter((_, t) => t % SPEED === 0);
    for (let r = 0; r < 24; r++) {
      if (pitches[r] !== null && pitches[r] !== undefined) assert.ok(Math.abs(pitches[r] - heard[r]) < 1e-6, `seed ${seed}, row ${r}: ${pitches[r]} and ${heard[r]}`);
      covered += ditto[r] !== null;
      armed2 += rows[r].effect !== OP.OP_7 && rows[r].effect2 === OP.OP_7 && rows[r].effectArg2 !== 0;
      glided2 += rows[r].note !== 0 && rows[r].effect !== OP.OP_G && rows[r].effect2 === OP.OP_G;
    }
  }
  assert.ok(covered > 100 && armed2 > 15 && glided2 > 5, `${covered}, ${armed2}, ${glided2}`);
});

test("the ghosts show the second slot's too, where it is blank", () => {
  const D = [OP.OP_D, 0x0400], H = [OP.OP_H, 0x4420];
  const g = dittoGhosts(decoded({ 0: { note: C4, fx: [D, H] }, 1: { fx: [NONE, [OP.OP_7, 0x0103]] }, 2: { fx: [H] } }), 64, true);
  assert.deepEqual([g[1].note, g[1].fx, g[1].fx2], [C4, D, null], "the arming slot shows what was typed");
  assert.deepEqual([g[2].fx, g[2].fx2], [null, H]);
  assert.deepEqual([g[3].fx, g[3].fx2], [D, H]);
  assert.equal(g[4], null);
});

test("an exporter writes a ditto's rows out from either slot, and a glide stays one", () => {
  const D = [OP.OP_D, 0x0400], G = [OP.OP_G, 0x0100];
  const rows = (cells) => { const lost = { effect2: 0, position: 0 }, pat = decoded(cells).map((c) => narrowCell(c, lost)); return { lost, out: playedRows({ patternAt: () => pat }, 0, 0, 64) }; };
  const from = (fx) => rows({ 0: { note: C4, fx: [NONE, D] }, 1: { fx } });
  for (const fx of [[[OP.OP_7, 0x0102]], [NONE, [OP.OP_7, 0x0102]]]) {
    const { lost, out } = from(fx);
    assert.deepEqual(out.slice(0, 4).map((c) => [c.note, c.fx, c.arg]), [[C4, ...D], [C4, ...D], [C4, ...D], [0, 0, 0]]);
    assert.equal(lost.effect2, 0, "a ditto is no effect to lose");
  }
  // A written nothing is no effect to lose either, nor one to stand beside.
  for (const [fx, one] of [[[D, [0, 0x3f]], D], [[[0, 1], D], D]]) {
    const { lost, out } = rows({ 0: { note: C4, fx } });
    assert.deepEqual([out[0].fx, out[0].arg, out[0].second, lost.effect2], [...one, undefined, 0]);
  }
  const { out } = rows({ 0: { note: C4 }, 1: { note: C4 + 0x100, inst: 0, fx: [D, G] } });
  assert.deepEqual([out[1].fx, out[1].arg, out[1].second], [...G, D]);
});
