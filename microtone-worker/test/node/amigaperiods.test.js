// The Amiga periods notation (item 359): notation index 2 shows a note as the
// period that sounds it, %HHH, and the note column takes the period in hex.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  pitchTablePresets, presetForNotation, finePreset, amigaPeriodOf, amigaPeriodExact, noteOfAmigaPeriod,
  onAmigaPeriod, stepNoteInTable, quantiseNote, AMIGA_PERIOD_MAX, PT_PERIODS,
} from "../../core/tuning/pitchtables.js";
import { interpretEditKey, rawNoteView, PERIOD_ENTRY, SUB_NOTE, nudgeColumn, COL_NOTE } from "../../src/ui/edit.js";
import { noteCellText } from "../../src/ui/cellpaint.js";
import { createBendSim } from "../../src/doc/bendghosts.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { EffectOp } from "../../core/engine/tables.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, PATTERN_BYTES_WIDE, CELL_BYTES_WIDE } from "../../core/engine/constants.js";
import { fillSnapshotInto } from "../../core/worklet/engine-commands.js";
import {
  SNAP_FLOATS, SNAP_HEADER_SIZE, SNAP_V_ACTIVE, SNAP_V_NOTE, SNAP_EP_COUNT, SNAP_EP_ENTRIES, SNAP_EP_STRUCK_NOTE,
} from "../../core/worklet/protocol.js";

const P = finePreset(pitchTablePresets[2]);

test("every three-digit period is a note that reads back as itself", () => {
  for (let p = 1; p <= AMIGA_PERIOD_MAX; p++) {
    const n = noteOfAmigaPeriod(p);
    assert.ok(n >= 0x20 && n <= 0xffff, `period ${p} → ${n}`);
    assert.equal(n, Math.round(n * 16) / 16, "a 65536-TET note");
    assert.equal(amigaPeriodOf(n), p);
    assert.ok(onAmigaPeriod(n));
    // A whole 4096-TET word (a narrow cell) still reads back as the period.
    assert.equal(amigaPeriodOf(Math.round(n)), p);
  }
  // Period 428 is C4, as the engine's Amiga mode and mod2taud have it.
  assert.equal(noteOfAmigaPeriod(428), 0x5000);
  assert.equal(amigaPeriodOf(0x10), null, "a sentinel has no period");
  assert.equal(amigaPeriodOf(0xffff), null, "above period 1");
});

test("notation 2 is the periods notation, in both forms", () => {
  assert.equal(presetForNotation(2).periods, true);
  assert.equal(P.periods, true);
  assert.equal(rawNoteView(false, P), PERIOD_ENTRY);
  assert.equal(rawNoteView(true, P), true, "the Raw toggle still shows hex words");
  assert.equal(rawNoteView(false, pitchTablePresets[0]), true);
  assert.equal(rawNoteView(false, pitchTablePresets[120]), false);
});

test("the note cell shows %HHH, off-grid between whole periods", () => {
  assert.deepEqual(noteCellText(0x5000, P, false, true), { text: "%1AC", ink: "note" });
  assert.deepEqual(noteCellText(noteOfAmigaPeriod(0xd6), P, false, true), { text: "%0D6", ink: "note" });
  assert.equal(noteCellText(0x5000 + 3, P, false, true).ink, "offGrid");
  // A whole note word rounded from a period (a .mod's) is on it.
  assert.equal(noteCellText(Math.round(noteOfAmigaPeriod(0x7f)), P, false, true).ink, "note");
  // The Raw toggle wins; a sentinel stays a sentinel; out of reach, the word.
  assert.equal(noteCellText(0x5000, P, true, false).text, "5000");
  assert.equal(noteCellText(0x0001, P, false, true).ink, "sentinel");
  assert.equal(noteCellText(0xff00, P, false, false).ink, "dim");
});

test("typing hex shifts digits into the period", () => {
  const ctx = { octave: 4, currentInst: 3, preset: P, rawHex: PERIOD_ENTRY, wideCells: true };
  const cell = new TaudPlayData();
  const type = (key) => {
    const a = interpretEditKey({ code: `Key${key}`, key, repeat: false }, SUB_NOTE, 0, cell, ctx);
    if (a?.fields) Object.assign(cell, a.fields);
    return a;
  };
  // A leading zero on an empty cell writes nothing.
  assert.deepEqual(type("0"), { consumed: true });
  assert.equal(cell.note, 0);
  type("d");
  assert.equal(amigaPeriodOf(cell.note), 0x00d);
  const a = type("6");
  assert.equal(amigaPeriodOf(cell.note), 0x0d6);
  assert.equal(cell.note, noteOfAmigaPeriod(0x0d6));
  assert.equal(a.fields.instrment, undefined, "raw entry stamps no instrument, as Raw does");
  assert.equal(a.advanceRow, undefined);
  // Three more digits replace it whole.
  for (const k of "1ac") type(k);
  assert.equal(cell.note, 0x5000);
  // Not a hex digit: swallowed.
  assert.deepEqual(interpretEditKey({ code: "KeyZ", key: "z" }, SUB_NOTE, 0, cell, ctx), { consumed: true });
});

test("a step is one period, up in pitch is shorter", () => {
  assert.equal(stepNoteInTable(0x5000, P, 1), noteOfAmigaPeriod(427));
  assert.equal(stepNoteInTable(0x5000, P, -1), noteOfAmigaPeriod(429));
  assert.equal(stepNoteInTable(noteOfAmigaPeriod(1), P, 1), noteOfAmigaPeriod(1), "clamps at %001");
  // An off-period note snaps to its nearest period's neighbour.
  const off = 0x5000 + 3;
  assert.equal(Math.round(amigaPeriodExact(off)), 428);
  assert.deepEqual(nudgeColumn(COL_NOTE, { note: 0x5000 }, 1, false, { preset: P }), { note: noteOfAmigaPeriod(427) });
  // ProTracker's table is a set of periods like any other.
  assert.ok(PT_PERIODS.every((p) => onAmigaPeriod(noteOfAmigaPeriod(p))));
});

/** An engine playing `rows` ({note, op, arg}, one a row, speed 6) on lane 0. */
function playing(rows, toneMode = 0) {
  const eng = new TaudEngine();
  eng.setCellFormat(true);
  for (let i = 0; i < 1000; i++) eng.sampleBin[i] = 128 + ((i % 100) - 50);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, 1000); w16(6, 32000); w16(12, 1000);
  rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[196] = 255;
  eng.uploadInstrument(1, rec);
  const pat = new Uint8Array(PATTERN_BYTES_WIDE);
  for (let r = 0; r < 64; r++) {
    const o = r * CELL_BYTES_WIDE;
    pat[o + 8] = 0x33; // vol + pan = FINE 0
    const { note, op = 0, arg = 0 } = rows[r] ?? {};
    if (note !== undefined) {
      pat[o] = Math.floor(note) & 0xff; pat[o + 1] = Math.floor(note) >> 8;
      pat[o + 13] = ((note % 1) * 16) << 4;
      pat[o + 2] = 1;
    }
    pat[o + 5] = op; pat[o + 6] = arg & 0xff; pat[o + 7] = arg >> 8;
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setTrackerMixerFlags(0, toneMode);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
  return eng;
}

/** Render the first `rows` rows, calling `at(row, tick)` once a tick (a chunk
 *  is shorter than a tick, so none is skipped). */
function eachTick(eng, rows, at) {
  const out = new Uint8Array(TRACKER_CHUNK * 2);
  const ts = eng.playheads[0].trackerState;
  let last = -1, seen = 0;
  for (let i = 0; i < 100000; i++) {
    eng.renderChunk(0, out);
    if (ts.rowIndex >= rows) break;
    const now = ts.rowIndex * 6 + ts.tickInRow;
    if (now === last) continue;
    last = now; seen++;
    at(ts.rowIndex, ts.tickInRow);
  }
  assert.equal(seen, rows * 6, "every tick was seen");
}

test("a sounding note reaches the page with its sixteenths, so a period reads as its period", () => {
  // The Timeline's lane header paints the note the snapshot gives it: cut to
  // a whole note word, most periods read as off-grid while they played.
  // ProTracker's own periods and an octave of 31-TET ones off its table, a
  // note a row.
  const edo31 = Array.from({ length: 32 }, (_, i) => Math.round(428 / 2 ** (i / 31)));
  const periods = [...new Set([...edo31, ...PT_PERIODS])].slice(0, 63);
  const eng = playing(periods.map((p) => ({ note: noteOfAmigaPeriod(p) })));
  const f = new Float32Array(SNAP_FLOATS);
  eachTick(eng, periods.length, (row, tick) => {
    if (tick !== 1) return; // the row's note has been struck by its second tick
    fillSnapshotInto(eng, 0, f);
    const p = periods[row], note = noteOfAmigaPeriod(p);
    assert.equal(f[SNAP_HEADER_SIZE + SNAP_V_ACTIVE], 1);
    assert.equal(f[SNAP_HEADER_SIZE + SNAP_V_NOTE], note, `period ${p}, the lane's own voice`);
    assert.ok(f[SNAP_EP_COUNT] >= 1);
    assert.equal(f[SNAP_EP_ENTRIES + SNAP_EP_STRUCK_NOTE], note, `period ${p}, the list of sounding voices`);
    assert.deepEqual(noteCellText(f[SNAP_HEADER_SIZE + SNAP_V_NOTE], P),
      { text: "%" + p.toString(16).toUpperCase().padStart(3, "0"), ink: "note" });
  });
  const cut = periods.filter((p) => !onAmigaPeriod(Math.floor(noteOfAmigaPeriod(p)))).length;
  assert.ok(cut >= 10, `${cut} of these periods need the fraction`);
});

test("an E or F slide goes from period to period, however many rows it runs", () => {
  // Every row starts its slide afresh from the note, so what a step rounds
  // away adds up: whole note words left a long slide between two periods.
  const rows = [];
  for (let r = 0; r < 62; r++) {
    if (r < 30) rows.push({ op: EffectOp.OP_E, arg: 0x0002 });          // down, 2 a tick
    else if (r < 46) rows.push({ op: EffectOp.OP_F, arg: 0xf001 });     // fine: up 1, once a row
    else rows.push({ op: EffectOp.OP_F, arg: 0x0003 });                 // up, 3 a tick
  }
  rows[0].note = noteOfAmigaPeriod(214);
  const eng = playing(rows, 1);
  const v = eng.playheads[0].trackerState.voices[0];
  eachTick(eng, rows.length, (row, tick) => {
    // A tick's step is taken as it starts, and a row's first tick has none.
    const p = row < 30 ? 214 + 2 * (row * 5 + tick)
      : row < 46 ? 514 - (row - 29)
        : 498 - 3 * ((row - 46) * 5 + tick);
    assert.equal(amigaPeriodOf(v.noteVal), p, `row ${row} tick ${tick}`);
    assert.ok(onAmigaPeriod(v.noteVal), `row ${row} tick ${tick}: ${v.noteVal} is on period ${p}`);
    assert.ok(Math.abs(v.noteVal - noteOfAmigaPeriod(p)) <= 0.25, `row ${row} tick ${tick}: no drift`);
    assert.equal(v.noteVal, quantiseNote(v.noteVal), "on the 65536-TET grid");
  });
});

test("the bend ghosts slide as the engine does, in periods and in Hz", () => {
  for (const toneMode of [1, 2]) {
    const rows = Array.from({ length: 40 }, (_, r) => (
      r % 4 === 3 ? { op: EffectOp.OP_F, arg: 0xf003 }
        : r < 20 ? { op: EffectOp.OP_E, arg: 0x0001 + (r % 3) } : { op: EffectOp.OP_F, arg: 0x0002 }));
    rows[0].note = noteOfAmigaPeriod(319);
    const pattern = Array.from({ length: 64 }, (_, r) => {
      const c = new TaudPlayData();
      const { note = 0, op = 0, arg = 0 } = rows[r] ?? {};
      return Object.assign(c, { note, instrment: note ? 1 : 0, effect: op, effectArg: arg, volumeEff: 3, volume: 0, panEff: 3, pan: 0 });
    });
    const pitches = [];
    createBendSim({ speed: 6, toneMode, wide: true }).run(pattern, { pitches });
    const eng = playing(rows, toneMode);
    const v = eng.playheads[0].trackerState.voices[0];
    let fractions = 0;
    eachTick(eng, rows.length, (row, tick) => {
      if (tick !== 0) return;
      assert.equal(v.noteVal, pitches[row], `mode ${toneMode}, row ${row}`);
      if (v.noteVal % 1 !== 0) fractions++;
    });
    assert.ok(fractions > 20, `mode ${toneMode}: slides land on sixteenths (${fractions} rows)`);
  }
});
