// Block clipboard (item 17): the pure block helpers (clipboard.js) and the
// multi-cell invertible op (setCellsBytesOp) used by Timeline/Pattern
// copy/cut/paste/delete.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  emptyCellBytes, cellToBytes, makeBlock, blockCell, overlayCols, filledCols, pasteColumns, insertPasteRows,
} from "../../src/doc/clipboard.js";
import {
  COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX, COL_FX2, ALL_COLS, subToCol, colsForSubs,
  SUB_NOTE, SUB_INST, SUB_VOL, SUB_PAN, SUB_FX_OP, SUB_FX_ARG, SUB_FX2_OP, SUB_FX2_ARG,
} from "../../src/ui/edit.js";
import { setCellsBytesOp } from "../../src/doc/ops.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { UndoStack } from "../../src/doc/undo.js";

const corpusDir = fileURLToPath(new URL("../corpus/", import.meta.url));
const loadWhen = () => new Document(parseTaud(readFileSync(corpusDir + "WHEN.taud")));

test("emptyCellBytes: converter blank-cell convention (0xC0 vol/pan)", () => {
  const b = emptyCellBytes();
  assert.equal(b.length, 8);
  assert.equal(b[3], 0xc0);
  assert.equal(b[4], 0xc0);
  for (const off of [0, 1, 2, 5, 6, 7]) assert.equal(b[off], 0);
});

test("cellToBytes round-trips through TaudPlayData", () => {
  const cell = new TaudPlayData();
  cell.note = 0x5155; cell.instrment = 0x0c; cell.volume = 0x2a; cell.volumeEff = 1;
  cell.pan = 0x10; cell.panEff = 2; cell.effect = 5; cell.effectArg = 0xbeef;
  const bytes = cellToBytes(cell);
  const back = new TaudPlayData();
  for (let i = 0; i < 8; i++) back.setByte(i, bytes[i]);
  assert.deepEqual({ ...back }, { ...cell });
});

test("makeBlock: rows×chans of blank cells; blockCell addresses row-major", () => {
  const block = makeBlock(3, 2);
  assert.equal(block.rows, 3);
  assert.equal(block.chans, 2);
  assert.equal(block.cells.length, 3 * 2 * 8);
  // every slot starts blank
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      assert.deepEqual([...blockCell(block, r, c)], [...emptyCellBytes()]);
    }
  }
  // writes to (1,1) do not bleed into neighbours
  blockCell(block, 1, 1).set([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...blockCell(block, 1, 1)], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...blockCell(block, 1, 0)], [...emptyCellBytes()]);
  assert.deepEqual([...blockCell(block, 0, 1)], [...emptyCellBytes()]);
});

test("setCellsBytesOp: multi-pattern write, dirty tags, undo/redo byte-exact", () => {
  const doc = loadWhen();
  const before = Buffer.from(doc.toBytes());
  const undo = new UndoStack(doc);

  const w = [
    { pat: 0, row: 5, bytes: Uint8Array.from([0x55, 0x51, 0x0c, 0x2a | 0x40, 0x10 | 0x80, 5, 0xef, 0xbe]) },
    { pat: 2, row: 9, bytes: emptyCellBytes() },
  ];
  const op = setCellsBytesOp(0, w);
  // dirty covers every touched pattern (order-independent)
  const tags = op.dirty().map((t) => t.pat).sort((a, b) => a - b);
  assert.deepEqual(tags, [0, 2]);

  undo.apply(op);
  assert.deepEqual([...cellToBytes(doc.songs[0].patterns[0][5])], [...w[0].bytes]);
  assert.deepEqual([...cellToBytes(doc.songs[0].patterns[2][9])], [...w[1].bytes]);
  const after = Buffer.from(doc.toBytes());
  assert.ok(!after.equals(before));

  undo.undo();
  assert.ok(Buffer.from(doc.toBytes()).equals(before), "undo byte-exact");
  undo.redo();
  assert.ok(Buffer.from(doc.toBytes()).equals(after), "redo byte-exact");
});

test("subToCol / colsForSubs: sub-cursor → logical columns (fx op+arg = one)", () => {
  assert.equal(subToCol(SUB_NOTE), COL_NOTE);
  assert.equal(subToCol(SUB_INST), COL_INST);
  assert.equal(subToCol(SUB_VOL), COL_VOL);
  assert.equal(subToCol(SUB_PAN), COL_PAN);
  assert.equal(subToCol(SUB_FX_OP), COL_FX);
  assert.equal(subToCol(SUB_FX_ARG), COL_FX);
  assert.equal(subToCol(SUB_FX2_OP), COL_FX2);
  assert.equal(subToCol(SUB_FX2_ARG), COL_FX2);
  assert.deepEqual(colsForSubs(SUB_INST, SUB_VOL), [COL_INST, COL_VOL]);
  assert.deepEqual(colsForSubs(SUB_VOL, SUB_INST), [COL_INST, COL_VOL], "order-independent");
  assert.deepEqual(colsForSubs(SUB_NOTE, SUB_FX2_ARG), ALL_COLS, "full span = all columns");
  assert.deepEqual(colsForSubs(SUB_FX_OP, SUB_FX_ARG), [COL_FX], "op+arg collapse to fx");
  assert.deepEqual(colsForSubs(SUB_FX2_OP, SUB_FX2_ARG), [COL_FX2], "…and so do the second's");
  // A cell whose second effect is HIDDEN spans only as far as the first one, so
  // the block operations leave the second effect alone (edit.js lastSub).
  assert.deepEqual(colsForSubs(SUB_NOTE, SUB_FX_ARG),
    [COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX], "hidden fx2 is outside the span");
});

test("overlayCols: only the named columns overwrite; others keep dest bytes", () => {
  // dest: note C4, inst 0x05, vol 0x20, pan 0x30, fx A0F00
  const dest = Uint8Array.from([0x00, 0x50, 0x05, 0x20, 0x30, 0x0a, 0x00, 0x0f]);
  // src: note D4, inst 0x0A, vol 0x3F, pan 0x00, fx B1234
  const src = Uint8Array.from([0x00, 0x54, 0x0a, 0x3f, 0x00, 0x0b, 0x34, 0x12]);

  // overlay only inst + vol
  const out = overlayCols(Uint8Array.from(dest), src, [COL_INST, COL_VOL]);
  assert.equal(out[2], 0x0a, "inst overwritten");
  assert.equal(out[3], 0x3f, "vol overwritten");
  assert.equal(out[0], 0x00); assert.equal(out[1], 0x50, "note untouched");
  assert.equal(out[4], 0x30, "pan untouched");
  assert.deepEqual([...out.subarray(5, 8)], [0x0a, 0x00, 0x0f], "fx untouched");

  // all columns = full overwrite
  assert.deepEqual([...overlayCols(Uint8Array.from(dest), src, ALL_COLS)], [...src]);
});

test("filledCols: only columns that differ from the blank cell survive", () => {
  assert.deepEqual(filledCols(emptyCellBytes(), ALL_COLS), [], "a blank cell is all holes");
  // note D4 only: the rest of the cell is the blank image
  const noteOnly = emptyCellBytes(); noteOnly[0] = 0x00; noteOnly[1] = 0x54;
  assert.deepEqual(filledCols(noteOnly, ALL_COLS), [COL_NOTE]);
  // the selection's columns still bound it: a note-only cell over inst+vol is
  // nothing at all
  assert.deepEqual(filledCols(noteOnly, [COL_INST, COL_VOL]), []);
  // blank is byte-exact: a key-off and a SET-volume-0 are commands, not holes
  const keyOff = emptyCellBytes(); keyOff[0] = 0x01;
  assert.deepEqual(filledCols(keyOff, ALL_COLS), [COL_NOTE], "key-off fills the note column");
  const vol0 = emptyCellBytes(); vol0[3] = 0x00;
  assert.deepEqual(filledCols(vol0, ALL_COLS), [COL_VOL], "SET volume 0 fills the volume column");
  // an effect counts by opcode OR argument
  const fxArg = emptyCellBytes(); fxArg[7] = 0x12;
  assert.deepEqual(filledCols(fxArg, ALL_COLS), [COL_FX]);
  // the 8-byte cell has no second effect, so it can never fill one
  const full = Uint8Array.from([0x00, 0x54, 0x0a, 0x3f, 0x00, 0x0b, 0x34, 0x12]);
  assert.deepEqual(filledCols(full, ALL_COLS), [COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX]);
});

test("filledCols: a wide cell reads its shared selector byte per column", () => {
  const W = () => emptyCellBytes(true);
  assert.deepEqual(filledCols(W(), ALL_COLS), [], "a blank wide cell is all holes");
  // byte 8 carries both selectors: moving only the volume's leaves pan a hole
  const volSel = W(); volSel[8] = 0x03; // volume selector SET, pan still FINE
  assert.deepEqual(filledCols(volSel, ALL_COLS), [COL_VOL]);
  const panSel = W(); panSel[8] = 0x30; // pan selector SET, volume still FINE
  assert.deepEqual(filledCols(panSel, ALL_COLS), [COL_PAN]);
  // the elevation alone is enough to fill the panning column
  const elev = W(); elev[9] = 0x10;
  assert.deepEqual(filledCols(elev, ALL_COLS), [COL_PAN]);
  const fx2 = W(); fx2[10] = 0x0b;
  assert.deepEqual(filledCols(fx2, ALL_COLS), [COL_FX2]);
});

test("porous overlay: the source's blank columns leave the destination's own", () => {
  // dest: note C4, inst 0x05, vol 0x20, pan 0x30, fx A0F00
  const dest = Uint8Array.from([0x00, 0x50, 0x05, 0x20, 0x30, 0x0a, 0x00, 0x0f]);
  // src: note D4 and an instrument, nothing else
  const src = emptyCellBytes(); src[1] = 0x54; src[2] = 0x0a;
  const out = overlayCols(Uint8Array.from(dest), src, filledCols(src, ALL_COLS));
  assert.deepEqual([...out], [0x00, 0x54, 0x0a, 0x20, 0x30, 0x0a, 0x00, 0x0f],
    "note + inst pasted, vol/pan/fx kept");
  // the plain paste of the same cell blanks them instead
  assert.deepEqual([...overlayCols(Uint8Array.from(dest), src, ALL_COLS)], [...src]);
});

test("copy → paste block: bytes land verbatim at the destination", () => {
  const doc = loadWhen();
  const undo = new UndoStack(doc);
  const pat = doc.songs[0].patterns[0];

  // capture rows 0..2 of pattern 0 into a 1-lane block (Pattern-view copy)
  const block = makeBlock(3, 1);
  for (let r = 0; r < 3; r++) blockCell(block, r, 0).set(cellToBytes(pat[r]));

  // paste at row 20 (Pattern-view paste)
  const writes = [];
  for (let r = 0; r < 3; r++) {
    writes.push({ pat: 0, row: 20 + r, bytes: Uint8Array.from(blockCell(block, r, 0)) });
  }
  undo.apply(setCellsBytesOp(0, writes));

  for (let r = 0; r < 3; r++) {
    assert.deepEqual([...cellToBytes(pat[20 + r])], [...cellToBytes(pat[r])], `row ${r} pasted`);
  }
});

// ── the other ways to paste ──

/** A wide cell's bytes: note, instrument, volume (SET), effect, second effect. */
function wideCell({ note = 0, inst = 0, vol = null, fx = 0, fx2 = 0 } = {}) {
  const c = new TaudPlayData();
  Object.assign(c, { note, instrment: inst, effect: fx, effect2: fx2, panEff: 3, azimuth: 0, elevation: 0 });
  Object.assign(c, vol === null ? { volume: 0, volumeEff: 3 } : { volume: vol, volumeEff: 0 });
  return c;
}
const wideBytes = (o) => cellToBytes(wideCell(o), true);

test("pasteColumns: what each way of pasting writes over a cell", () => {
  const block = wideBytes({ note: 0x5000, vol: 64 });
  const nothing = wideBytes({}), vol = wideBytes({ vol: 10 }), full = wideBytes({ note: 0x6000, inst: 1, vol: 10 });
  const hidden = wideBytes({ fx2: 5 });
  const cols = (mode, dest, of = ALL_COLS) => pasteColumns(mode, block, dest, of);
  assert.deepEqual(cols("", full), ALL_COLS, "over it, blanks and all");
  assert.deepEqual(cols("porous", full), [COL_NOTE, COL_VOL], "what the block has");
  assert.deepEqual(cols("mix", nothing), [COL_NOTE, COL_VOL]);
  assert.deepEqual(cols("mix", vol), [], "a cell with anything in it is left alone");
  assert.deepEqual(cols("mix", hidden, [COL_NOTE]), [], "…in a column the block does not have, too");
  assert.deepEqual(cols("fill", vol), [COL_NOTE], "the volume there stays");
  assert.deepEqual(cols("fill", full), []);
  assert.deepEqual(cols("fill", nothing, [COL_VOL]), [COL_VOL]);
});

test("insertPasteRows: the rows go in and what was there moves down", () => {
  const cells = Array.from({ length: 64 }, (_, r) => wideCell({ note: 0x5000 + r, vol: r, fx2: r }));
  const block = [wideBytes({ note: 0x7000 }), wideBytes({ note: 0x7001, vol: 9 })];
  const at = (writes, r) => { const c = new TaudPlayData(); writes.find((w) => w.row === r).bytes.forEach((b, i) => c.setByteWide(i, b)); return c; };
  // whole cells, whose hidden second effect is not in the block: it goes along
  const whole = insertPasteRows(cells, 3, 10, block, [0, 1, 2, 3, 4], true);
  assert.deepEqual(whole.map((w) => w.row), Array.from({ length: 54 }, (_, i) => 10 + i));
  assert.ok(whole.every((w) => w.pat === 3));
  assert.deepEqual([at(whole, 10).note, at(whole, 10).volumeEff, at(whole, 10).effect2], [0x7000, 3, 0], "the block's row, and nothing of the old one");
  assert.deepEqual([at(whole, 11).note, at(whole, 11).volume], [0x7001, 9]);
  for (const r of [12, 40, 63]) assert.deepEqual([at(whole, r).note, at(whole, r).volume, at(whole, r).effect2], [0x5000 + r - 2, r - 2, r - 2]);
  // volumes alone make room for volumes alone
  const vols = insertPasteRows(cells, 3, 10, block, [COL_VOL], true);
  assert.deepEqual([at(vols, 11).note, at(vols, 11).volume, at(vols, 11).effect2], [0x500b, 9, 11]);
  assert.deepEqual([at(vols, 12).note, at(vols, 12).volume], [0x500c, 10]);
  // a block longer than what is left ends with the pattern
  assert.equal(insertPasteRows(cells, 3, 63, block, ALL_COLS, true).length, 1);
});
