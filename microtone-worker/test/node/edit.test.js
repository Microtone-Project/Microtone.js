import { test } from "node:test";
import assert from "node:assert/strict";

import {
  interpretEditKey, capKey, nudgeColumn, nudgeColumns, nudgeCursor, gridStepRow, lookahead, rawNoteView, semiToNote, semiToNoteInTable,
  subIsEmpty, subCharPos, charToSub, subToCol, SUB_POSITIONS, SUB_NIBBLES, stepNoteCell,
  volPanOp, volPanArg, volPanStep, fineSigned, fineValue,
  SUB_NOTE, SUB_INST, SUB_VOL, SUB_PAN, SUB_FX_OP, SUB_FX_ARG,
  COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX,
  cellGeom as geomOf, colCharRange as rangesOf, subPositions as walkOf, ARG_NARROW, narrowArguments, setNarrowArguments,
} from "../../src/ui/edit.js";
import { volToStr, panToStr, rangeToStr, noteCentsOff } from "../../src/ui/notenames.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { MIDDLE_C } from "../../core/engine/constants.js";
import { pitchTablePresets } from "../../core/tuning/pitchtables.js";
import { normaliseKeymap, DEFAULT_KEYMAP } from "../../src/ui/keymap.js";
import { TWO_ROW_SEMIS, TWO_ROW_PIANO } from "../fixtures/tworowpiano.js";

// Most of this file exercises the interpreter under a layout that leaves the
// bottom row to the sentinels (the retired two-row piano, now a fixture); the
// default layout, which takes it, has its own tests below.
const ctx = { octave: 4, currentInst: 0x12, keymap: TWO_ROW_PIANO };

test("semiToNote: C4 = MIDDLE_C, octave steps are 4096", () => {
  assert.equal(semiToNote(4, 0), MIDDLE_C);
  assert.equal(semiToNote(5, 0), MIDDLE_C + 4096);
  assert.equal(semiToNote(4, 12), MIDDLE_C + 4096);
  assert.equal(semiToNote(4, 7), MIDDLE_C + Math.round((7 * 4096) / 12));
});

test("semiToNoteInTable: 12-TET/Raw/absent fall back to plain 12-EDO", () => {
  for (const preset of [undefined, pitchTablePresets[0], pitchTablePresets[120]]) {
    for (const semi of [0, 1, 5, 7, 11, 12]) {
      assert.equal(semiToNoteInTable(4, semi, preset), semiToNote(4, semi));
    }
  }
});

test("semiToNoteInTable: non-12 tuning snaps keys onto the scale degrees", () => {
  const p24 = pitchTablePresets[240]; // 24-TET, table entries per quarter-tone
  // Root key still lands on the anchor C4.
  assert.equal(semiToNoteInTable(4, 0, p24), MIDDLE_C);
  // A white key snaps to the nearest 24-TET degree (an exact table entry).
  const e = semiToNoteInTable(4, 4, p24); // ~major third
  const off = (e - MIDDLE_C) % p24.interval;
  assert.ok(p24.table.includes(off), `offset ${off.toString(16)} is a 24-TET degree`);
  // Top C wraps up one period.
  assert.equal(semiToNoteInTable(4, 12, p24), MIDDLE_C + p24.interval);
});

test("semiToNoteInTable: absolute (ProTracker, interval 0) snaps without looping", () => {
  const pt = pitchTablePresets[1]; // ProTracker pitch — interval 0, absolute table
  assert.equal(pt.interval, 0, "ProTracker preset is absolute");
  const base = pt.base;
  // Every jam key must return a real table degree (regression: interval 0 used
  // to spin `while (pos >= interval)` forever and lock the browser).
  for (let oct = 0; oct <= 9; oct++) {
    for (let semi = 0; semi <= 12; semi++) {
      const note = semiToNoteInTable(oct, semi, pt);
      assert.ok(pt.table.some((off) => base + off === note),
        `oct ${oct} semi ${semi} → ${note.toString(16)} is a ProTracker degree`);
    }
  }
  // Root key at C4 snaps to the nearest PT degree to concert C4.
  const c4 = semiToNoteInTable(4, 0, pt);
  const dist = Math.min(...pt.table.map((off) => Math.abs(base + off - MIDDLE_C)));
  assert.equal(Math.abs(c4 - MIDDLE_C), dist, "C4 key picks the nearest degree");
});

// ── semitone layouts: the two-row piano fixture, with its three half-sharp keys ──

test("semiToNote: the half-sharp keys land midway between their neighbours", () => {
  const q = semiToNote(4, TWO_ROW_SEMIS.KeyQ);   // B half-sharp, octave below
  const r = semiToNote(4, TWO_ROW_SEMIS.KeyR);   // E half-sharp
  const i = semiToNote(4, TWO_ROW_SEMIS.KeyI);   // B half-sharp
  assert.equal(r, MIDDLE_C + Math.round((4.5 * 4096) / 12));
  assert.equal(i, MIDDLE_C + Math.round((11.5 * 4096) / 12));
  // Strictly between the white keys they sit between, a quarter-tone from each.
  const quarter = 4096 / 24;
  for (const [mid, lo, hi] of [[q, semiToNote(3, 11), semiToNote(4, 0)],
                               [r, semiToNote(4, 4), semiToNote(4, 5)],
                               [i, semiToNote(4, 11), semiToNote(4, 12)]]) {
    assert.ok(lo < mid && mid < hi, `${lo} < ${mid} < ${hi}`);
    assert.ok(Math.abs(mid - lo - quarter) <= 1 && Math.abs(hi - mid - quarter) <= 1);
  }
});

test("semiToNoteInTable: every jam key rises, and Q borrows the period below", () => {
  const codes = Object.entries(TWO_ROW_SEMIS).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  // 12-TET/Raw fall through to semiToNote; the rest go through the lattice snap.
  // [preset, Q is STRICTLY below C] — a table too coarse to hold a quarter-tone
  // (5-TET) snaps Q onto C itself, which is the nearest degree it HAS; keys may
  // tie there, but they must never invert.
  const cases = [[undefined, true], [pitchTablePresets[120], true], [pitchTablePresets[240], true],
                 [pitchTablePresets[310], true], [pitchTablePresets[35130], true],
                 [pitchTablePresets[50], false]];
  for (const [preset, strictQ] of cases) {
    const name = preset?.name ?? "raw";
    let prev = -Infinity;
    for (const code of codes) {
      const note = semiToNoteInTable(4, TWO_ROW_SEMIS[code], preset);
      assert.ok(note >= prev, `${name} ${code}: ${note} >= ${prev}`);
      prev = note;
    }
    // Q is BELOW the octave root: the lattice walk has to borrow a period
    // rather than leave pos negative (which used to make Q sound as plain C).
    const q = semiToNoteInTable(4, TWO_ROW_SEMIS.KeyQ, preset);
    const c = semiToNoteInTable(4, 0, preset);
    assert.ok(strictQ ? q < c : q <= c, `${name}: Q (${q}) is not above C (${c})`);
  }
});

test("semiToNoteInTable: half-sharp keys reach the quarter-tone degrees", () => {
  const p24 = pitchTablePresets[240]; // 24-TET: the degrees ARE quarter-tones
  for (const semi of [TWO_ROW_SEMIS.KeyQ, TWO_ROW_SEMIS.KeyR, TWO_ROW_SEMIS.KeyI]) {
    const note = semiToNoteInTable(4, semi, p24);
    const off = ((note - MIDDLE_C) % p24.interval + p24.interval) % p24.interval;
    assert.ok(p24.table.includes(off), `offset ${off.toString(16)} is a 24-TET degree`);
    // …and it is an ODD degree — one no white/black key can reach.
    assert.equal(p24.table.indexOf(off) % 2, 1, "a genuine quarter-tone degree");
  }
  // In 12-TET the key still sounds the quarter-tone; the cell shows it as a
  // cents deviation off the nearest named degree (E+50 = F-50, same pitch).
  assert.equal(
    Math.abs(noteCentsOff(semiToNoteInTable(4, TWO_ROW_SEMIS.KeyR, pitchTablePresets[120]))), 50);
});

test("semiToNoteInTable: absolute (ProTracker) survives the extended region", () => {
  const pt = pitchTablePresets[1];
  for (let oct = 0; oct <= 9; oct++) {
    for (const semi of Object.values(TWO_ROW_SEMIS)) {
      const note = semiToNoteInTable(oct, semi, pt);
      assert.ok(pt.table.some((off) => pt.base + off === note),
        `oct ${oct} semi ${semi} → ${note.toString(16)} is a ProTracker degree`);
    }
  }
});

test("note column: the new keys enter notes, ` z x c v still don't", () => {
  const cell = new TaudPlayData();
  for (const code of ["KeyQ", "KeyR", "KeyI", "KeyO", "KeyP", "KeyL", "Semicolon"]) {
    const a = interpretEditKey({ code, key: code.slice(-1).toLowerCase() }, SUB_NOTE, 0, cell, ctx);
    assert.equal(a.fields.note, semiToNote(4, TWO_ROW_SEMIS[code]), code);
    assert.equal(a.jamNote, a.fields.note, `${code} auditions what it writes`);
  }
  const z = interpretEditKey({ code: "KeyZ", key: "z" }, SUB_NOTE, 0, cell, ctx);
  assert.equal(z.fields.note, 0x0001, "z is still key-off");
});

test("note column: entry follows the active notation preset", () => {
  const cell = new TaudPlayData();
  const p24 = pitchTablePresets[240];
  // No keymap in the context = the default, Double-Deck Piano 12.
  const a = interpretEditKey({ code: "KeyD", key: "d" }, SUB_NOTE, 0, cell,
    { octave: 4, currentInst: 0, preset: p24 });
  assert.equal(a.fields.note, semiToNoteInTable(4, 3, p24)); // KeyD = semitone 3
});

test("note column: piano key writes note + adopts current inst + jams", () => {
  const cell = new TaudPlayData();
  const a = interpretEditKey({ code: "KeyA", key: "a" }, SUB_NOTE, 0, cell, ctx);
  assert.equal(a.fields.note, MIDDLE_C);
  assert.equal(a.fields.instrment, 0x12);
  assert.equal(a.jamNote, MIDDLE_C);
  assert.ok(a.advanceRow);
});

test("note column: autorepeat on a held piano key is swallowed", () => {
  const cell = new TaudPlayData();
  const rep = interpretEditKey({ code: "KeyA", key: "a", repeat: true }, SUB_NOTE, 0, cell, ctx);
  assert.ok(rep, "consumed (nothing else may see the key)");
  assert.equal(rep.fields, undefined, "no cell write");
  assert.equal(rep.jamNote, undefined, "no retrigger");
  assert.ok(!rep.advanceRow, "no row advance");
  // Raw-hex entry is typing, not a piano: repeats still shift digits in.
  const raw = interpretEditKey({ code: "KeyA", key: "a", repeat: true }, SUB_NOTE, 0, cell,
    { ...ctx, rawHex: true });
  assert.equal(raw.fields.note, 0x000a);
});

test("note column specials: keyoff/clear (Digit1/2/3 removed, item 47.3)", () => {
  const cell = new TaudPlayData();
  // The backtick is selection mode now (app.js), not key-off: the interpreter leaves it alone.
  assert.equal(interpretEditKey({ code: "Backquote", key: "`" }, SUB_NOTE, 0, cell, ctx), null);
  // Digit 1/2/3 no longer insert sentinels on the note column.
  assert.equal(interpretEditKey({ code: "Digit1", key: "1" }, SUB_NOTE, 0, cell, ctx), null);
  assert.equal(interpretEditKey({ code: "Digit2", key: "2" }, SUB_NOTE, 0, cell, ctx), null);
  assert.equal(interpretEditKey({ code: "Digit3", key: "3" }, SUB_NOTE, 0, cell, ctx), null);
  const clr = interpretEditKey({ code: "Delete", key: "Delete" }, SUB_NOTE, 0, cell, ctx);
  assert.deepEqual(clr.fields, { note: 0, instrment: 0 });
});

test("note column: the default layout is Double-Deck Piano 12, sentinels on Shift", () => {
  const cell = new TaudPlayData();
  const dctx = { octave: 4, currentInst: 0x12 };   // no keymap: the default
  assert.equal(DEFAULT_KEYMAP.name, "Double-Deck Piano 12");
  // z is C of the lower deck, q C of the upper one, an octave up.
  const z = interpretEditKey({ code: "KeyZ", key: "z" }, SUB_NOTE, 0, cell, dctx);
  assert.equal(z.fields.note, MIDDLE_C);
  assert.equal(z.jamNote, MIDDLE_C);
  const q = interpretEditKey({ code: "KeyQ", key: "q" }, SUB_NOTE, 0, cell, dctx);
  assert.equal(q.fields.note, semiToNote(5, 0));
  // a, f and k are the gaps between the black keys: they play nothing.
  for (const code of ["KeyA", "KeyF", "KeyK"]) {
    assert.equal(interpretEditKey({ code, key: code.slice(3).toLowerCase() }, SUB_NOTE, 0, cell, dctx), null, code);
  }
  // The sentinels answer to Shift.
  for (const [code, note] of [["KeyZ", 1], ["KeyX", 2], ["KeyC", 3], ["KeyV", 4], ["KeyB", 0x10]]) {
    const a = interpretEditKey({ code, key: code.slice(3), shiftKey: true }, SUB_NOTE, 0, cell, dctx);
    assert.equal(a.fields.note, note, `Shift+${code}`);
  }
});

test("note column: taut z/x/c/v sentinels, inserted not auditioned", () => {
  const cell = new TaudPlayData();
  for (const [code, note] of [["KeyZ", 1], ["KeyX", 2], ["KeyC", 3], ["KeyV", 4]]) {
    const a = interpretEditKey({ code, key: code.slice(3).toLowerCase() }, SUB_NOTE, 0, cell, ctx);
    assert.equal(a.fields.note, note, `${code} → 0x000${note}`);
    assert.ok(a.advanceRow, `${code} advances the row`);
    assert.equal(a.jamNote, undefined, `${code} is not auditioned`);
  }
});

test("note column: `b` places an interrupt marker, and does NOT advance the row", () => {
  const cell = new TaudPlayData();
  const a = interpretEditKey({ code: "KeyB", key: "b" }, SUB_NOTE, 0, cell, ctx);
  assert.deepEqual(a.fields, { note: 0x0010 }, "Int0");
  assert.ok(!a.advanceRow, "the number is the next thing the hand wants, not the next row");
  assert.equal(a.jamNote, undefined, "nothing to audition — it makes no sound");
  // It does not stamp the current instrument the way a note does: the marker
  // ignores the instrument column, so writing one there would be a lie.
  assert.equal(a.fields.instrment, undefined);
});

test("raw hex entry still wins over `b` on the note column", () => {
  const cell = new TaudPlayData();
  const raw = interpretEditKey({ code: "KeyB", key: "b" }, SUB_NOTE, 0, cell,
    { ...ctx, rawHex: true });
  assert.equal(raw.fields.note, 0x000b, "raw hex reads `b` as the digit $B, not a marker");
});

test("Ctrl+↑/↓ walks an interrupt marker Int0…IntF and clamps; Ctrl+←/→ leaves it", () => {
  const cell = new TaudPlayData();
  cell.note = 0x0010;
  assert.equal(nudgeColumn(COL_NOTE, cell, -1, false, ctx), null, "Int0 is the floor");
  assert.equal(nudgeColumn(COL_NOTE, cell, +1, false, ctx).note, 0x0011);
  assert.equal(nudgeColumn(COL_NOTE, cell, +1, true, ctx), null, "a number has no period");
  cell.note = 0x001f;
  assert.equal(nudgeColumn(COL_NOTE, cell, +1, false, ctx), null, "IntF is the ceiling");
  assert.equal(nudgeColumn(COL_NOTE, cell, -1, false, ctx).note, 0x001e);
});

test("stepNoteCell: markers walk, other sentinels hold still, notes step by a degree", () => {
  for (let n = 0; n < 16; n++) {
    assert.equal(stepNoteCell(0x0010 + n, null, +1), 0x0010 + Math.min(n + 1, 15));
    assert.equal(stepNoteCell(0x0010 + n, null, -1), 0x0010 + Math.max(n - 1, 0));
  }
  for (const sentinel of [0x0000, 0x0001, 0x0002, 0x0003, 0x0004, 0x000f]) {
    assert.equal(stepNoteCell(sentinel, null, +1), sentinel, `$${sentinel.toString(16)} holds`);
    assert.equal(stepNoteCell(sentinel, null, -1), sentinel);
  }
  assert.equal(stepNoteCell(MIDDLE_C, null, +1), MIDDLE_C + 1, "a note is still a note");
});

test("inst column: two-nibble hex entry", () => {
  const cell = new TaudPlayData();
  const hi = interpretEditKey({ code: "Digit2", key: "2" }, SUB_INST, 0, cell, ctx);
  assert.equal(hi.fields.instrment, 0x20);
  assert.ok(hi.advanceNib);
  cell.instrment = 0x20;
  const lo = interpretEditKey({ code: "KeyA", key: "a" }, SUB_INST, 1, cell, ctx);
  assert.equal(lo.fields.instrment, 0x2a);
  assert.ok(lo.advanceRow);
});

test("vol column: hex entry promotes the no-op sentinel to SET", () => {
  const cell = new TaudPlayData(); // volume 0, volumeEff 0 by default
  cell.volumeEff = 3; cell.volume = 0; // explicit no-op sentinel
  const hi = interpretEditKey({ code: "Digit3", key: "3" }, SUB_VOL, 0, cell, ctx);
  assert.equal(hi.fields.volume, 0x30);
  assert.equal(hi.fields.volumeEff, 0); // SET
});

test("subIsEmpty: a wheel over a dotted sub-column only scrolls (no edit)", () => {
  // A convention-blank pattern cell: vol/pan no-op sentinels, everything else 0.
  const blank = new TaudPlayData();
  blank.volumeEff = 3; blank.panEff = 3; // 0xC0/0xC0 -> "···"/"···"
  for (const sub of [SUB_NOTE, SUB_INST, SUB_VOL, SUB_PAN, SUB_FX_OP, SUB_FX_ARG]) {
    assert.equal(subIsEmpty(sub, blank), true);
  }

  // note: a pitched note (>= 0x20) is steppable, and so is an interrupt marker
  // (item 181) — its number is a value. The other sentinels count as empty.
  const note = new TaudPlayData(); note.note = MIDDLE_C;
  assert.equal(subIsEmpty(SUB_NOTE, note), false);
  note.note = 0x0001; // key-off sentinel
  assert.equal(subIsEmpty(SUB_NOTE, note), true);
  note.note = 0x000f; // last reserved sentinel
  assert.equal(subIsEmpty(SUB_NOTE, note), true);
  for (let n = 0; n < 16; n++) {
    note.note = 0x0010 + n;
    assert.equal(subIsEmpty(SUB_NOTE, note), false, `Int${n} is steppable`);
  }

  // Each filled sub-column is editable independently of the others.
  const cell = new TaudPlayData();
  cell.volumeEff = 3; cell.panEff = 3; // start fully blank
  cell.instrment = 1;
  assert.equal(subIsEmpty(SUB_INST, cell), false);
  assert.equal(subIsEmpty(SUB_VOL, cell), true); // vol still a dot -> untouched

  cell.volumeEff = 0; cell.volume = 0x20; // a real SET volume
  assert.equal(subIsEmpty(SUB_VOL, cell), false);

  cell.panEff = 2; cell.pan = 0x10; // pan slide
  assert.equal(subIsEmpty(SUB_PAN, cell), false);

  // fx opcode + arg share one visual column: empty only when both are 0.
  const fx = new TaudPlayData();
  assert.equal(subIsEmpty(SUB_FX_OP, fx), true);
  assert.equal(subIsEmpty(SUB_FX_ARG, fx), true);
  fx.effect = 1;
  assert.equal(subIsEmpty(SUB_FX_OP, fx), false);
  assert.equal(subIsEmpty(SUB_FX_ARG, fx), false);
});

test("fx column: base-36 opcode then 4 arg nibbles", () => {
  const cell = new TaudPlayData();
  const op = interpretEditKey({ code: "KeyT", key: "t" }, SUB_FX_OP, 0, cell, ctx);
  assert.equal(op.fields.effect, 29); // 't' = OP_T
  assert.ok(op.advanceNib);
  const n0 = interpretEditKey({ code: "Digit7", key: "7" }, SUB_FX_ARG, 0, cell, ctx);
  assert.equal(n0.fields.effectArg, 0x7000);
  cell.effectArg = 0x7000;
  const n3 = interpretEditKey({ code: "KeyF", key: "f" }, SUB_FX_ARG, 3, cell, ctx);
  assert.equal(n3.fields.effectArg, 0x700f);
  assert.ok(n3.advanceRow);
});

test("rawNoteView: Raw toggle on OR a Raw notation preset", () => {
  assert.equal(rawNoteView(true, pitchTablePresets[120]), true, "toggle on");
  assert.equal(rawNoteView(false, pitchTablePresets[120]), false, "12-TET, toggle off");
  assert.equal(rawNoteView(false, pitchTablePresets[0]), true, "Raw preset (empty table)");
  assert.equal(rawNoteView(false, null), true, "no preset");
});

test("raw-hex note entry shifts in + overrides jam/sentinels", () => {
  const rctx = { octave: 4, currentInst: 5, preset: pitchTablePresets[120], rawHex: true };
  const cell = new TaudPlayData();
  // hex digits shift into the 16-bit word, left-to-right
  cell.note = 0;
  assert.equal(interpretEditKey({ code: "Digit5", key: "5" }, SUB_NOTE, 0, cell, rctx).fields.note, 0x0005);
  cell.note = 0x0567;
  const a = interpretEditKey({ code: "KeyA", key: "a" }, SUB_NOTE, 0, cell, rctx); // 'a' = hex A, NOT jam C
  assert.equal(a.fields.note, 0x567a);
  assert.equal(a.jamNote, undefined, "no audition on raw hex entry");
  // 'c' is hex 0xC — shifts in, does NOT insert the fade sentinel
  cell.note = 0x0012;
  assert.equal(interpretEditKey({ code: "KeyC", key: "c" }, SUB_NOTE, 0, cell, rctx).fields.note, 0x012c);
  // non-hex keys (jam 's', sentinel 'z', backquote) are swallowed: consumed, no edit, no jam
  for (const [code, key] of [["KeyS", "s"], ["KeyZ", "z"], ["Backquote", "`"]]) {
    const r = interpretEditKey({ code, key }, SUB_NOTE, 0, cell, rctx);
    assert.ok(r && !r.fields && r.jamNote === undefined, `${key} swallowed (no jam/sentinel)`);
  }
  // Delete clears the note + instrument
  assert.deepEqual(
    interpretEditKey({ code: "Delete", key: "Delete" }, SUB_NOTE, 0, cell, rctx).fields,
    { note: 0, instrment: 0 });
});

test("non-edit keys pass through", () => {
  const cell = new TaudPlayData();
  assert.equal(interpretEditKey({ code: "KeyG", key: "g" }, SUB_INST, 0, cell, ctx), null);
  // KeyN is off both jam rows (item 133 took ; and the rest of the top row).
  assert.equal(interpretEditKey({ code: "KeyN", key: "n" }, SUB_NOTE, 0, cell, ctx), null);
});

// ── Ctrl+arrows: nudge a column ──
test("nudge note: ↑/↓ a period, ←/→ a degree (12-TET); sentinels hold", () => {
  const nctx = { preset: pitchTablePresets[120] };
  const cell = new TaudPlayData(); cell.note = MIDDLE_C;
  assert.equal(nudgeColumn(COL_NOTE, cell, -1, true, nctx).note, MIDDLE_C - 0x1000);
  assert.equal(nudgeColumn(COL_NOTE, cell, +1, true, nctx).note, MIDDLE_C + 0x1000);
  assert.equal(nudgeColumn(COL_NOTE, cell, +1, false, nctx).note,
    MIDDLE_C + pitchTablePresets[120].table[1]);
  cell.note = 0x0001;
  assert.equal(nudgeColumn(COL_NOTE, cell, -1, true, nctx), null);
});

test("nudge numbers: by 16 or 1, clamped, and never into an empty column", () => {
  const cell = new TaudPlayData();
  assert.equal(nudgeColumn(COL_INST, cell, +1, false), null, "no instrument is conjured");
  cell.instrment = 2;
  assert.equal(nudgeColumn(COL_INST, cell, +1, true).instrment, 18);
  assert.equal(nudgeColumn(COL_INST, cell, -1, true).instrment, 1, "clamped at 1, not 0");
  cell.volume = 0x20; cell.volumeEff = 0;
  assert.equal(nudgeColumn(COL_VOL, cell, -1, false).volume, 0x1f);
  assert.equal(nudgeColumn(COL_VOL, cell, +1, true).volume, 0x30);
  cell.volume = 0x38;
  assert.equal(nudgeColumn(COL_VOL, cell, +1, true).volume, 0x3f, "clamped at the top");
  cell.pan = 0x20; cell.panEff = 0;
  assert.equal(nudgeColumn(COL_PAN, cell, -1, false).pan, 0x1f);
  cell.effect = 4; cell.effectArg = 0x0100;
  assert.equal(nudgeColumn(COL_FX, cell, +1, true).effectArg, 0x0110);
  assert.equal(nudgeCursor(SUB_FX_OP, 0, cell, -1, false, {}).effectArg, 0x00ff,
    "the opcode's cursor nudges the argument");
});

test("nudge a fine slide: signed, stops at ±1 instead of turning round", () => {
  const cell = new TaudPlayData();
  cell.volumeEff = 3; cell.volume = 0x20 | 3; // fine up 3
  assert.equal(fineSigned(nudgeColumn(COL_VOL, cell, -1, true).volume, 3), 1);
  assert.equal(fineSigned(nudgeColumn(COL_VOL, cell, +1, true).volume, 3), 0x13);
});

test("nudgeColumns merges every column of a band", () => {
  const cell = new TaudPlayData();
  cell.note = MIDDLE_C; cell.instrment = 3;
  cell.volumeEff = 3; cell.volume = 0; // the empty column's no-op sentinel
  const f = nudgeColumns([COL_NOTE, COL_INST, COL_VOL], cell, +1, true, { preset: pitchTablePresets[120] });
  assert.deepEqual(f, { note: MIDDLE_C + 0x1000, instrment: 19 });
});

test("gridStepRow walks to beats per cue, and to cue starts", () => {
  const entries = [{ startRow: 0, rowLimit: 64 }, { startRow: 64, rowLimit: 48 }];
  assert.equal(gridStepRow(entries, 0, +1, 4), 4);
  assert.equal(gridStepRow(entries, 5, +1, 4), 8, "off-grid lands on the next beat");
  assert.equal(gridStepRow(entries, 5, -1, 4), 4, "up lands on this beat's start");
  assert.equal(gridStepRow(entries, 62, +1, 16), 64, "into the next cue");
  assert.equal(gridStepRow(entries, 64, -1, 16), 48, "the previous cue's last beat");
  assert.equal(gridStepRow(entries, 100, +1, 16), 111, "stops on the last row");
  assert.equal(gridStepRow(entries, 10, +1, Infinity), 64);
  assert.equal(gridStepRow(entries, 70, -1, Infinity), 64);
  assert.equal(gridStepRow(entries, 64, -1, Infinity), 0);
  assert.equal(gridStepRow(entries, 0, -1, 4), 0);
});

// ── item 42: lookahead-scroll (18% edge / 64% central band) ──
test("lookahead: cursor free in the central 64%, scrolls at the 18% edge", () => {
  // vis 20 → edge = floor(20*0.18) = 3; central band = [top+3 .. top+16].
  assert.equal(lookahead(50, 45, 20, 1000), 45, "inside band → no scroll");
  assert.equal(lookahead(47, 45, 20, 1000), 44, "top edge → scroll up to the band");
  assert.equal(lookahead(63, 45, 20, 1000), 47, "bottom edge → scroll down to the band");
  assert.equal(lookahead(2, 5, 20, 1000), 0, "clamps at 0");
  assert.equal(lookahead(70, 45, 20, 47), 47, "clamps at maxScroll");
  assert.equal(lookahead(3, 0, 0, 100), 0, "vis 0 → clamp only");
});

// ── item 86: Backspace erases like Delete on the pattern grids ──
test("Backspace clears every column, exactly as Delete does", () => {
  const mk = () => {
    const c = new TaudPlayData();
    c.note = MIDDLE_C; c.instrment = 0x11;
    c.volume = 0x20; c.volumeEff = 0;
    c.pan = 0x20; c.panEff = 0;
    c.effect = 5; c.effectArg = 0x1234;
    return c;
  };
  const rctx = { ...ctx, preset: pitchTablePresets[120] };
  // The argument digits and the note/inst/fx columns: identical to Delete.
  for (const [sub, nib] of [[SUB_NOTE, 0], [SUB_INST, 0], [SUB_INST, 1],
                            [SUB_VOL, 1], [SUB_VOL, 2], [SUB_PAN, 1], [SUB_PAN, 2],
                            [SUB_FX_OP, 0], [SUB_FX_ARG, 0], [SUB_FX_ARG, 3]]) {
    const del = interpretEditKey({ code: "Delete", key: "Delete" }, sub, nib, mk(), rctx);
    const bsp = interpretEditKey({ code: "Backspace", key: "Backspace" }, sub, nib, mk(), rctx);
    assert.deepEqual(bsp, del, `sub ${sub} nib ${nib}`);
  }
  // …including in raw-hex note mode.
  const raw = { ...rctx, rawHex: true };
  assert.deepEqual(
    interpretEditKey({ code: "Backspace", key: "Backspace" }, SUB_NOTE, 0, mk(), raw).fields,
    { note: 0, instrment: 0 });
});

// ── item 87: the vol/pan symbol cell ──
test("vol/pan columns are three positions wide: symbol + two digits", () => {
  assert.deepEqual(SUB_NIBBLES, [1, 2, 3, 3, 1, 4]);
  // char 8 = vol symbol, 9/10 its digits; 12 = pan symbol, 13/14 its digits
  assert.deepEqual(subCharPos(SUB_VOL, 0), [8, 1]);
  assert.deepEqual(subCharPos(SUB_VOL, 2), [10, 1]);
  assert.deepEqual(subCharPos(SUB_PAN, 0), [12, 1]);
  assert.deepEqual(charToSub(8), [SUB_VOL, 0]);
  assert.deepEqual(charToSub(10), [SUB_VOL, 2]);
  assert.deepEqual(charToSub(12), [SUB_PAN, 0]);
  assert.deepEqual(charToSub(14), [SUB_PAN, 2]);
  // Every position is reachable by walking the cursor, in reading order.
  const walk = SUB_POSITIONS.filter(([s]) => s === SUB_VOL || s === SUB_PAN);
  assert.deepEqual(walk, [[SUB_VOL, 0], [SUB_VOL, 1], [SUB_VOL, 2],
                          [SUB_PAN, 0], [SUB_PAN, 1], [SUB_PAN, 2]]);
  // The logical clipboard column is unchanged — the symbol travels with its value.
  assert.equal(subToCol(SUB_VOL), 2);
  assert.equal(subToCol(SUB_PAN), 3);
});

test("volPanOp/volPanArg: the engine's bit-5 fine direction reads as a symbol", () => {
  // SEL_FINE with bit 5 SET raises the value (AudioAdapter.kt:2980/3001).
  assert.equal(volPanOp(0x2a, 3), "fineUp");
  assert.equal(volPanArg(0x2a, 3), 0x0a, "argument is the magnitude alone");
  assert.equal(volPanOp(0x0a, 3), "fineDown");
  assert.equal(volPanArg(0x0a, 3), 0x0a);
  assert.equal(volPanOp(0x00, 3), "none", "$C0 is the empty-cell sentinel");
  assert.equal(volPanOp(0x30, 0), "set");
  assert.equal(volPanArg(0x30, 0), 0x30, "a set/slide argument is the full 6 bits");
  assert.equal(volPanOp(0x05, 1), "up");
  assert.equal(volPanOp(0x05, 2), "down");
  // signed round-trip
  for (const s of [-0x1f, -1, 1, 0x1f]) assert.equal(fineSigned(fineValue(s), 3), s);
  assert.equal(fineValue(0), 0, "zero delta IS the no-op sentinel");
});

test("symbol cell keys: vol ^u/vd/+=/−, pan >r/<l/+=/−, '.' set", () => {
  const cell = new TaudPlayData();
  cell.volume = 0x2a; cell.volumeEff = 0;   // set volume $2A
  cell.pan = 0x2a; cell.panEff = 0;
  const key = (k, code = "") => ({ code, key: k });
  const volOf = (k, code) => interpretEditKey(key(k, code), SUB_VOL, 0, cell, ctx);
  const panOf = (k, code) => interpretEditKey(key(k, code), SUB_PAN, 0, cell, ctx);

  // Slides keep the argument the user can see and only swap the operation.
  for (const k of ["^", "u"]) assert.deepEqual(volOf(k).fields, { volume: 0x2a, volumeEff: 1 }, k);
  for (const k of ["v", "d"]) assert.deepEqual(volOf(k).fields, { volume: 0x2a, volumeEff: 2 }, k);
  for (const k of [">", "r"]) assert.deepEqual(panOf(k).fields, { pan: 0x2a, panEff: 1 }, k);
  for (const k of ["<", "l"]) assert.deepEqual(panOf(k).fields, { pan: 0x2a, panEff: 2 }, k);
  // Shift+Period is '>' on the pan column, NOT the clear key.
  assert.deepEqual(panOf(">", "Period").fields, { pan: 0x2a, panEff: 1 });

  // Fine slides re-read the argument as a magnitude (00..1F): $2A → $0A.
  for (const k of ["+", "="]) {
    assert.deepEqual(volOf(k).fields, { volume: 0x20 | 0x0a, volumeEff: 3 }, k);
    assert.deepEqual(panOf(k).fields, { pan: 0x20 | 0x0a, panEff: 3 }, k);
  }
  assert.deepEqual(volOf("-").fields, { volume: 0x0a, volumeEff: 3 });
  assert.deepEqual(panOf("-").fields, { pan: 0x0a, panEff: 3 });

  // '.' / Delete / Backspace select "set" (they do NOT blank the column here).
  cell.volumeEff = 1;
  for (const [k, code] of [[".", "Period"], ["Delete", "Delete"], ["Backspace", "Backspace"]]) {
    assert.deepEqual(interpretEditKey(key(k, code), SUB_VOL, 0, cell, ctx).fields,
      { volume: 0x2a, volumeEff: 0 }, code);
  }
  // Every symbol key steps onto the argument's first digit.
  cell.volumeEff = 0;
  assert.ok(volOf("^").advanceNib);
});

test("symbol cell: a fine slide never carries a zero argument", () => {
  const cell = new TaudPlayData();
  cell.volume = 0; cell.volumeEff = 3;      // the $C0 empty cell
  // Selecting fine on a blank argument seeds a magnitude of 1…
  assert.deepEqual(interpretEditKey({ code: "", key: "+" }, SUB_VOL, 0, cell, ctx).fields,
    { volume: 0x21, volumeEff: 3 }, "fine up by 1");
  assert.deepEqual(interpretEditKey({ code: "", key: "-" }, SUB_VOL, 0, cell, ctx).fields,
    { volume: 0x01, volumeEff: 3 }, "fine down by 1");
  // …and "set" on an empty cell stays empty: Delete must never conjure a
  // "set volume 00" (which would silence the note) out of a blank column.
  const set = interpretEditKey({ code: "Delete", key: "Delete" }, SUB_VOL, 0, cell, ctx);
  assert.ok(set && !set.fields, "consumed, no edit");
});

test("argument digits: fine magnitude is 00..1F and zero clears the cell", () => {
  const cell = new TaudPlayData();
  cell.volume = 0x20 | 0x1f; cell.volumeEff = 3;  // fine up by $1F
  // high digit carries bit 4 only — 2..F all read as 1, keeping 00..1F
  assert.deepEqual(interpretEditKey({ code: "Digit0", key: "0" }, SUB_VOL, 1, cell, ctx).fields,
    { volume: 0x20 | 0x0f, volumeEff: 3 });
  assert.deepEqual(interpretEditKey({ code: "KeyF", key: "f" }, SUB_VOL, 1, cell, ctx).fields,
    { volume: 0x20 | 0x1f, volumeEff: 3 }, "clamped to 1");
  // low digit
  assert.deepEqual(interpretEditKey({ code: "Digit3", key: "3" }, SUB_VOL, 2, cell, ctx).fields,
    { volume: 0x20 | 0x13, volumeEff: 3 });
  // …the direction bit survives every digit edit
  cell.volume = 0x0f; // fine DOWN by $F
  assert.deepEqual(interpretEditKey({ code: "Digit2", key: "2" }, SUB_VOL, 2, cell, ctx).fields,
    { volume: 0x02, volumeEff: 3 }, "still a fine down");
  // typing the magnitude down to zero clears the cell like $C0 would
  cell.volume = 0x20 | 0x10;
  assert.deepEqual(interpretEditKey({ code: "Digit0", key: "0" }, SUB_VOL, 1, cell, ctx).fields,
    { volume: 0, volumeEff: 3 }, "fine slide of zero = the no-op sentinel");
  // a set/slide argument keeps its full 6-bit range
  cell.volume = 0x00; cell.volumeEff = 0;
  assert.deepEqual(interpretEditKey({ code: "Digit3", key: "3" }, SUB_VOL, 1, cell, ctx).fields,
    { volume: 0x30, volumeEff: 0 });
});

test("volPanStep (wheel): fine steps its signed delta, never through zero", () => {
  const cell = new TaudPlayData();
  cell.volume = 0x20 | 0x05; cell.volumeEff = 3;    // fine up 5
  assert.deepEqual(volPanStep(false, cell, +1), { volume: 0x26, volumeEff: 3 });
  assert.deepEqual(volPanStep(false, cell, -1), { volume: 0x24, volumeEff: 3 });
  cell.volume = 0x20 | 0x01;                        // fine up 1 — one step from zero
  assert.equal(volPanStep(false, cell, -1), null, "stops rather than flipping direction");
  cell.volume = 0x01;                               // fine down 1
  assert.equal(volPanStep(false, cell, +1), null);
  assert.deepEqual(volPanStep(false, cell, -1), { volume: 0x02, volumeEff: 3 }, "deeper drop");
  // plain values still step ±1 and clamp
  cell.volume = 0x3f; cell.volumeEff = 0;
  assert.equal(volPanStep(false, cell, +1), null, "clamped at 3F");
  assert.deepEqual(volPanStep(false, cell, -1), { volume: 0x3e, volumeEff: 0 });
  cell.pan = 0x10; cell.panEff = 2;
  assert.deepEqual(volPanStep(true, cell, +1), { pan: 0x11, panEff: 2 });
});

test("volToStr/panToStr: symbol + argument, fine shows its magnitude", () => {
  assert.equal(volToStr(0, 3), "···", "empty cell");
  assert.equal(volToStr(0x3f, 0), " 3F", "set = blank symbol");
  assert.equal(volToStr(0x0a, 1), "˄0A", "vol slide up tick");
  assert.equal(volToStr(0x0a, 2), "˅0A", "vol slide down tick");
  assert.equal(volToStr(0x20 | 0x0a, 3), "+0A", "fine up");
  assert.equal(volToStr(0x0a, 3), "−0A", "fine down");
  assert.equal(panToStr(0x20, 0), " 20", "pan set = blank symbol");
  assert.equal(panToStr(0x03, 1), "˃03", "pan slide right tick");
  assert.equal(panToStr(0x03, 2), "˂03", "pan slide left tick");
  assert.equal(panToStr(0x20 | 0x03, 3), "+03");
  assert.equal(panToStr(0x03, 3), "−03");
});

test("rangeToStr: open bounds collapse to ~note / note~ / whole range (item 91)", () => {
  assert.equal(rangeToStr(0x0020, MIDDLE_C), "~C-4", "sentinel low bound (0x0020)");
  assert.equal(rangeToStr(0x0000, MIDDLE_C), "~C-4", "sentinel low bound (0x0000)");
  assert.equal(rangeToStr(MIDDLE_C, 0xffff), "C-4~", "sentinel high bound");
  assert.equal(rangeToStr(0x0020, 0xffff), "whole range");
  assert.equal(rangeToStr(0x0000, 0xffff), "whole range");
  assert.equal(rangeToStr(MIDDLE_C, MIDDLE_C + 4096), "C-4‥C-5", "both bounds real notes");
});

// ── keymaps on the note column: the Z row, and the Quote key ──

const zRowMap = normaliseKeymap({
  name: "four rows", unit: "deg", rows: ["N", "Q", "A", "Z"],
  origin: { code: "KeyA", value: 0 }, x: 1, y: 10,
});

test("note column: a three-row keymap leaves every sentinel where it was", () => {
  const cell = new TaudPlayData();
  const threeRow = { ...ctx, keymap: normaliseKeymap({ rows: ["N", "Q", "A"], x: 1, y: 10 }) };
  for (const [code, note] of [["KeyZ", 1], ["KeyX", 2], ["KeyC", 3], ["KeyV", 4], ["KeyB", 0x10]]) {
    const a = interpretEditKey({ code, key: code.slice(-1).toLowerCase() }, SUB_NOTE, 0, cell, threeRow);
    assert.equal(a.fields.note, note, code);
    assert.equal(a.jamNote, undefined, `${code} is inserted, not auditioned`);
  }
  assert.equal(interpretEditKey({ code: "Period", key: "." }, SUB_NOTE, 0, cell, threeRow).fields.note, 0);
});

test("note column: a Z-row keymap turns the sentinel keys into notes", () => {
  const cell = new TaudPlayData();
  const c = { ...ctx, keymap: zRowMap };
  for (const code of ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "Period"]) {
    const a = interpretEditKey({ code, key: "x" }, SUB_NOTE, 0, cell, c);
    assert.ok(a.fields.note >= 0x20, `${code} plays a pitch, not a sentinel`);
    assert.equal(a.jamNote, a.fields.note, `${code} auditions what it writes`);
  }
});

test("note column: a Z-row keymap moves the sentinels onto Shift", () => {
  const cell = new TaudPlayData();
  const c = { ...ctx, keymap: zRowMap };
  for (const [code, note] of [["KeyZ", 1], ["KeyX", 2], ["KeyC", 3], ["KeyV", 4], ["KeyB", 0x10]]) {
    const a = interpretEditKey({ code, key: "x", shiftKey: true }, SUB_NOTE, 0, cell, c);
    assert.equal(a.fields.note, note, `Shift+${code}`);
    assert.equal(a.jamNote, undefined, "still inserted, not auditioned");
  }
  // The interrupt keeps its "don't advance" rule wherever it is reached from.
  assert.ok(!interpretEditKey({ code: "KeyB", key: "b", shiftKey: true }, SUB_NOTE, 0, cell, c).advanceRow);
  // Shift on a three-row map changes nothing — the keys never moved.
  const plain = interpretEditKey({ code: "KeyX", key: "x", shiftKey: true }, SUB_NOTE, 0, cell, ctx);
  assert.equal(plain.fields.note, 2);
});

test("note column: Delete is never relocated, and the backtick is never a note", () => {
  const cell = new TaudPlayData();
  for (const c of [ctx, { ...ctx, keymap: zRowMap }]) {
    assert.equal(interpretEditKey({ code: "Backquote", key: "`" }, SUB_NOTE, 0, cell, c), null);
    assert.deepEqual(
      interpretEditKey({ code: "Delete", key: "Delete" }, SUB_NOTE, 0, cell, c).fields,
      { note: 0, instrment: 0 },
    );
  }
});

test("note column: the Quote key writes whatever it is configured to", () => {
  const cell = new TaudPlayData();
  const press = (quoteKey) =>
    interpretEditKey({ code: "Quote", key: "'" }, SUB_NOTE, 0, cell, { ...ctx, quoteKey });
  assert.equal(press("off").fields.note, 0x0001);
  assert.equal(press("cut").fields.note, 0x0002);
  assert.equal(press("fade").fields.note, 0x0003);
  assert.equal(press("fastfade").fields.note, 0x0004);
  assert.deepEqual(press("clear").fields, { note: 0, instrment: 0 });
  assert.equal(press("none"), null, "inert, and the key falls through to nothing");
  assert.ok(press("cut").advanceRow, "it behaves like the sentinel it writes");
  assert.equal(press("cut").jamNote, undefined, "inserted, not auditioned");
  // The default applies when nothing was configured, under any keymap.
  assert.equal(interpretEditKey({ code: "Quote", key: "'" }, SUB_NOTE, 0, cell, ctx).fields.note, 0x0002);
  assert.equal(
    interpretEditKey({ code: "Quote", key: "'" }, SUB_NOTE, 0, cell, { ...ctx, keymap: zRowMap }).fields.note,
    0x0002,
    "no keymap can claim Quote, which is the point of it",
  );
});

test("note column: Shift+Quote is a slot of its own (item 425)", () => {
  const cell = new TaudPlayData();
  const shift = (c) => interpretEditKey({ code: "Quote", key: '"', shiftKey: true }, SUB_NOTE, 0, cell, c);
  assert.equal(shift(ctx).fields.note, 0x0001, "key-off out of the box");
  assert.equal(shift({ ...ctx, keymap: zRowMap }).fields.note, 0x0001, "under a Z-row keymap as well");
  assert.equal(shift({ ...ctx, quoteKey: "fade", shiftQuoteKey: "fastfade" }).fields.note, 0x0004);
  assert.equal(shift({ ...ctx, shiftQuoteKey: "none" }), null);
  assert.equal(
    interpretEditKey({ code: "Quote", key: "'" }, SUB_NOTE, 0, cell, { ...ctx, shiftQuoteKey: "fade" }).fields.note,
    0x0002, "the unshifted key keeps its own setting",
  );
});

test("note column: a deg keymap enters the tuning's own degrees", () => {
  const cell = new TaudPlayData();
  const p41 = pitchTablePresets[410];
  const run = normaliseKeymap({
    name: "run", unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
  });
  const c = { octave: 4, currentInst: 0, preset: p41, keymap: run };
  // Ten adjacent keys, ten ADJACENT degrees of 41 — the thing the old
  // semitone-snapping keyboard could not do.
  const notes = ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon"]
    .map((code) => interpretEditKey({ code, key: "a" }, SUB_NOTE, 0, cell, c).fields.note);
  assert.deepEqual(notes, p41.table.slice(0, 10).map((off) => MIDDLE_C + off));
});

// ── a click on a keymap strip cap (item 207) ──

test("a strip cap is the cap's own piano key, whatever the Z row is doing", () => {
  const cell = new TaudPlayData();
  // Under a four-row map X is a note (its cut sentinel moved to Shift+X), and
  // the cap must reach the note — the strip never sends Shift.
  const a = interpretEditKey(capKey("KeyX"), SUB_NOTE, 0, cell, { ...ctx, keymap: zRowMap });
  assert.ok(a.fields.note >= 0x20, "a pitch, not the cut sentinel");
  assert.equal(a.jamNote, a.fields.note, "auditions what it writes");
  assert.equal(a.fields.instrment, ctx.currentInst, "stamps the current instrument");
  assert.ok(a.advanceRow, "and steps like a key");
  // The grids send a cap with raw hex OFF whatever the column shows, so D is
  // the note it plays, not the digit $D shifted into the note word.
  const d = interpretEditKey(capKey("KeyD"), SUB_NOTE, 0, cell, { ...ctx, keymap: zRowMap, rawHex: false });
  assert.ok(d.fields.note >= 0x20, "D is a note");
  assert.equal(capKey("KeyA").repeat, false, "never an autorepeat, which the piano swallows");
});

// ── narrow arguments (item 412) ──────────────────────────────────────────────
// Settings → User interface: the volume's, panning's and effects' digits a
// Motif Transport cell wide. The geometry is the one thing the grids read, so
// the caret, the clicks and the selection bands all follow it.

test("narrow arguments: the instrument, volume and panning columns narrow whole, the effects' digits, and the cell by exactly their share", () => {
  for (const surround of [0, 1, 2]) {
    for (const fx2 of [false, true]) {
      const whole = geomOf(true, fx2, surround, false);
      const narrow = geomOf(true, fx2, surround, true);
      assert.equal(whole.arg, 1);
      assert.equal(narrow.arg, ARG_NARROW);
      // the note keeps its width, so the instrument starts where it did
      assert.equal(narrow.inst, whole.inst);
      assert.equal(narrow.instW, 2 * ARG_NARROW);
      assert.equal(narrow.vol, narrow.inst + narrow.instW + 1);
      // the instrument's 2, the volume's 3 and the panning's columns whole
      // (symbol included), the effects' digits (not their command letters)
      const digits = 2 + 3 + whole.panChars + 4 * (fx2 ? 2 : 1);
      assert.ok(Math.abs(whole.chars - narrow.chars - digits * (1 - ARG_NARROW)) < 1e-9,
        `surround ${surround}, fx2 ${fx2}: ${whole.chars} → ${narrow.chars}`);
    }
  }
});

test("narrow arguments: the caret and a click agree on every position, and the columns tile the cell", () => {
  for (const narrow of [false, true]) {
    setNarrowArguments(narrow);
    assert.equal(narrowArguments(), narrow);
    for (const surround of [0, 1, 2]) {
      for (const fx2 of [false, true]) {
        const g = geomOf(true, fx2, surround);
        assert.equal(g.arg, narrow ? ARG_NARROW : 1);
        for (const [sub, nib] of walkOf(true, fx2, surround)) {
          if (sub === 0) continue;   // the note column is one caret
          const [x, w] = subCharPos(sub, nib, true, surround);
          if (sub === SUB_INST) assert.equal(w, g.arg, "an instrument digit is as narrow as the rest");
          assert.deepEqual(charToSub(x + w / 2, true, fx2, surround), [sub, nib], `${sub}/${nib} at ${x}`);
        }
        const r = rangesOf(true, fx2, surround);
        for (let i = 1; i < r.length; i++) assert.equal(r[i][0], r[i - 1][1]);
        assert.equal(r[fx2 ? 5 : 4][1], g.chars);
      }
    }
  }
  setNarrowArguments(false);
});

test("the effect column takes the controller commands' symbols (item 422)", () => {
  const cell = { note: 0, instrment: 0, volume: 0, volumeEff: 3, pan: 0, panEff: 3, effect: 0, effectArg: 0, effect2: 0, effectArg2: 0 };
  const ctx = { octave: 4, inst: 1, noteFor: () => 0 };
  for (const [key, op] of [["!", 0xa1], ["#", 0xa3], ["$", 0xa4], ["%", 0xa5], [":", 0xba], ["@", 0xc0], ["^", 0xde], ["/", 0xaf]]) {
    assert.deepEqual(interpretEditKey({ code: "Digit1", key }, SUB_FX_OP, 0, cell, ctx),
      { fields: { effect: op }, advanceNib: true }, key);
  }
  assert.equal(interpretEditKey({ code: "Digit7", key: "&" }, SUB_FX_OP, 0, cell, ctx), null);
});
