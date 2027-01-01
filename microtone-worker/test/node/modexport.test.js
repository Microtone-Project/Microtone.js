// ProTracker export (item 219) — src/convert/modexport.js, the inverse of
// mod2taud.py. The strong test is the round trip: a module mod2taud imports
// (under the vendored Pyodide, as convert.test.js runs it) exports as the SAME
// BYTES. The rest build small projects by hand and check one rule each: the
// prerequisites that stop an export, the pitch mapping of a song written in
// Microtone, the cue sheet written into the patterns, the bounce of an OPL
// instrument.
//
// "alternate past" (the 31-TET piece the item names) is local-only, like the
// golden gate's corpus: its leg skips when the files are absent.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, loadConverterRuntime, runConverter, buildArgv,
} from "../../src/convert/convert-core.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEINST_SIZE, SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { PT_PERIODS } from "../../core/tuning/pitchtables.js";
import { Document } from "../../src/doc/document.js";
import { UndoStack } from "../../src/doc/undo.js";
import { importBankOp } from "../../src/doc/ops.js";
import { planCreateOpl } from "../../src/doc/bankmerge.js";
import { defaultOplRecord } from "../../src/doc/opledit.js";
import { exportItSong } from "../../src/convert/itexport.js";
import { arpSemitones, exportModSong, exportModSongs, modFileName } from "../../src/convert/modexport.js";
import { PT_WALK } from "../../src/convert/ptarpeggio.js";

const root = fileURLToPath(new URL("../../", import.meta.url));

// ── a module, byte for byte as the exporter writes one ──────────────────────

const CH = 4;

/** cells: { "row:ch": [period, sample, effect, arg] } per pattern. */
function makeMod({ title, samples, orders, patterns }) {
  const sampleBytes = samples.reduce((n, s) => n + (s?.data.length ?? 0), 0);
  const buf = new Uint8Array(1084 + patterns.length * 1024 + sampleBytes);
  const dv = new DataView(buf.buffer);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i); };
  put(0, title);
  for (let i = 0; i < 31; i++) {
    const o = 20 + i * 30;
    const s = samples[i];
    if (!s) { dv.setUint16(o + 28, 1); continue; }
    put(o, s.name);
    dv.setUint16(o + 22, s.data.length / 2);
    buf[o + 24] = s.finetune & 15;
    buf[o + 25] = s.volume;
    dv.setUint16(o + 26, s.loop ? s.loop[0] / 2 : 0);
    dv.setUint16(o + 28, s.loop ? s.loop[1] / 2 : 1);
  }
  buf[950] = orders.length;
  buf[951] = 0x7f;
  orders.forEach((p, i) => { buf[952 + i] = p; });
  put(1080, "M.K.");
  patterns.forEach((cells, p) => {
    for (const [key, [period, smp, fx, arg]] of Object.entries(cells)) {
      const [row, ch] = key.split(":").map(Number);
      const o = 1084 + p * 1024 + (row * CH + ch) * 4;
      buf[o] = (smp & 0xf0) | (period >> 8);
      buf[o + 1] = period & 0xff;
      buf[o + 2] = ((smp & 15) << 4) | fx;
      buf[o + 3] = arg;
    }
  });
  let o = 1084 + patterns.length * 1024;
  for (const s of samples) {
    if (!s) continue;
    buf.set(Uint8Array.from(s.data, (v) => v & 0xff), o);
    o += s.data.length;
  }
  return buf;
}

const ramp = (n, step) => Array.from({ length: n }, (_, i) => ((i * step) % 200) - 100);

let runtime = null;
/** A module through mod2taud, as the app runs it. */
async function imported(bytes) {
  if (runtime === null) {
    const sources = {};
    for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
    runtime = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
  }
  return runConverter(runtime, {
    script: "mod2taud.py",
    argv: buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud" }),
    inputs: [{ path: "/in.mod", bytes }],
    output: "/out.taud",
    onLog: () => {},
  });
}

test("an imported module exports as the same bytes", async () => {

  // Every ProTracker effect the importer carries across without changing it,
  // on all four channels, the patterns in first-use order (the importer
  // renumbers them that way, so any other order could not come back).
  const P = PT_PERIODS;
  const mod = makeMod({
    title: "roundtrip",
    samples: [
      { name: "looped", finetune: 3, volume: 40, data: ramp(64, 7), loop: [16, 32] },
      { name: "one-shot", finetune: -2, volume: 64, data: ramp(8192, 13) },
    ],
    orders: [0, 1, 0],
    patterns: [
      {
        "0:0": [P[24], 1, 0xf, 0x04], "0:1": [P[28], 2, 0xf, 0x78], "0:2": [P[31], 1, 0x0, 0x37],
        "0:3": [P[12], 2, 0xc, 0x20],
        "1:0": [0, 0, 0x1, 0x05], "2:0": [0, 0, 0x2, 0x03], "3:0": [P[26], 0, 0x3, 0x08],
        "4:0": [0, 0, 0x5, 0x03], "5:0": [0, 0, 0x5, 0x30],
        "1:1": [0, 0, 0x4, 0x46], "2:1": [0, 0, 0x6, 0x02], "3:1": [0, 0, 0x7, 0x34],
        "4:1": [P[30], 2, 0x9, 0x10], "5:1": [0, 0, 0xa, 0x04], "6:1": [0, 0, 0xa, 0x30],
        "1:2": [0, 0, 0xe, 0x13], "2:2": [0, 0, 0xe, 0x22], "3:2": [0, 0, 0xe, 0xa2],
        "4:2": [0, 0, 0xe, 0xb3], "5:2": [P[33], 2, 0xe, 0xd2], "6:2": [0, 0, 0xe, 0xc3],
        "1:3": [0, 0, 0xe, 0x31], "2:3": [0, 0, 0xe, 0x42], "3:3": [0, 0, 0xe, 0x71],
        "4:3": [P[20], 2, 0xe, 0x53], "5:3": [P[18], 2, 0xe, 0x93], "6:3": [0, 0, 0xe, 0xf5],
        "7:3": [P[47], 1, 0xc, 0x40], "8:3": [P[12], 1, 0xc, 0x00],
        // E71's ramp, which goes to Taud as one of two from row to row.
        "10:3": [0, 0, 0x7, 0x48], "11:3": [0, 0, 0x7, 0x48], "12:3": [0, 0, 0x7, 0x48], "13:3": [0, 0, 0x7, 0x48],
        // (A tempo alone in its cell comes in beside S $D100, ProTracker's tick late.)
        "9:2": [0, 0, 0xf, 0x80], "20:1": [0, 0, 0xf, 0x7d],
        "62:0": [0, 0, 0xe, 0xe1], "63:1": [0, 0, 0xd, 0x16],
      },
      {
        "0:0": [P[20], 1, 0, 0], "0:1": [P[21], 2, 0, 0], "0:2": [P[22], 1, 0, 0], "0:3": [P[23], 2, 0, 0],
        // (Behind row 16, where the break comes in: a loop entered past its E60 goes elsewhere the second time round.)
        "18:0": [0, 0, 0xe, 0x60], "26:0": [0, 0, 0xe, 0x62],
      },
    ],
  });
  const taud = await imported(mod);
  const r = exportModSong(new Document(parseTaud(taud)), 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.bytes.length, mod.length);
  const first = r.bytes.findIndex((b, i) => b !== mod[i]);
  assert.equal(first, -1, `first difference at byte ${first}`);
});

test("alternate past (31-TET) comes back as the same music", { skip: !existsSync(root + "../alternate past.mod") }, async () => {
  const mod = readFileSync(root + "../alternate past.mod");
  const r = exportModSong(new Document(parseTaud(await imported(new Uint8Array(mod)))), 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings.map((w) => w.code), ["microtonal"]);
  const out = Buffer.from(r.bytes);
  assert.deepEqual(out.subarray(0, 952), mod.subarray(0, 952), "title, samples, song length");
  const tail = (f) => f.subarray(1084 + (Math.max(...f.subarray(952, 952 + 128)) + 1) * 1024);
  assert.deepEqual(tail(out), tail(mod), "sample data");
  // Taud writes what a 3xx DOES at its place, so another speed that gets there
  // on the same tick may come back; imported again, it is the same song. (The
  // steps on the way are the exporter's own sixteenth out at most: this file's
  // finetuned samples slide by the period as written, a ProTracker's by the tuned one.)
  const cellsOf = (bytes) => {
    const song = parseTaud(bytes).songs[0];
    return song.cues.map((cue) => [...cue.slice(0, 4)].map((w) => song.patterns[w & 0x7fff]));
  };
  const a = cellsOf(await imported(new Uint8Array(mod))), b = cellsOf(await imported(r.bytes));
  assert.equal(b.length, a.length);
  a.forEach((lanes, c) => lanes.forEach((pat, lane) => {
    for (let row = 0; row < 64; row++) {
      const x = pat.subarray(row * 16, row * 16 + 16), y = b[c][lane].subarray(row * 16, row * 16 + 16);
      const glide = x[5] === 0x10 && y[5] === 0x10;
      const g = (cell) => cell[6] | (cell[7] << 8);
      if (glide) assert.ok(Math.abs(g(x) - g(y)) <= Math.max(2, g(x) / 16), `cue ${c} lane ${lane} row ${row}: G ${g(x)} → ${g(y)}`);
      const rest = (cell) => [...cell].filter((_, i) => !glide || (i !== 6 && i !== 7));
      assert.deepEqual(rest(y), rest(x), `cue ${c} lane ${lane} row ${row}`);
    }
  }));
});

// ── projects built by hand ──────────────────────────────────────────────────

const EMPTY_CUE = 0x7fff;

/**
 * A Document with `patterns` (index → {row: cell}) and `cues` (each a list of
 * pattern indices, lane by lane; `inst` an instruction word). A cell is
 * {note, inst, vol: [sel, value], pan: [sel, value], fx, arg}.
 */
function project({ patterns = {}, cues = [], flags = 1, bpm = 125, tick = 6,
  tuning = [0xa000, 8363], instruments = [], fmt = 2, notation = null } = {}) {
  const image = new Uint8Array(SAMPLEINST_SIZE);
  let ptr = 0;
  for (const s of instruments) {
    const dv = new DataView(image.buffer, SAMPLEBIN_SIZE + s.slot * 256, 256);
    const rec = new Uint8Array(image.buffer, SAMPLEBIN_SIZE + s.slot * 256, 256);
    image.set(s.data, ptr);
    dv.setUint32(0, ptr, true);
    dv.setUint16(4, s.data.length, true);
    dv.setUint16(6, s.rate ?? 8363, true);
    dv.setUint16(10, s.loop?.[0] ?? 0, true);
    dv.setUint16(12, s.loop?.[1] ?? 0, true);
    rec[14] = s.loop ? (s.pingpong ? 2 : 1) : 0;
    dv.setUint16(15, 0x2020, true);
    rec[21] = 63;
    rec[171] = 0xff;
    rec[182] = 0xff;
    rec[183] = 0xff;
    rec[196] = s.dnv ?? 0xff;
    ptr += s.data.length;
  }
  const npat = Math.max(-1, ...Object.keys(patterns).map(Number)) + 1;
  const pats = [];
  for (let p = 0; p < npat; p++) {
    const bytes = new Uint8Array(512);
    for (let r = 0; r < 64; r++) { bytes[r * 8 + 3] = 0xc0; bytes[r * 8 + 4] = 0xc0; }
    for (const [row, c] of Object.entries(patterns[p] ?? {})) {
      const o = Number(row) * 8;
      bytes[o] = (c.note ?? 0) & 0xff;
      bytes[o + 1] = ((c.note ?? 0) >> 8) & 0xff;
      bytes[o + 2] = c.inst ?? 0;
      if (c.vol) bytes[o + 3] = (c.vol[0] << 6) | c.vol[1];
      if (c.pan) bytes[o + 4] = (c.pan[0] << 6) | c.pan[1];
      bytes[o + 5] = c.fx ?? 0;
      bytes[o + 6] = (c.arg ?? 0) & 0xff;
      bytes[o + 7] = ((c.arg ?? 0) >> 8) & 0xff;
    }
    pats.push(bytes);
  }
  const cueWords = (cues.length ? cues : [[]]).map((cue) => {
    const lanes = Array.isArray(cue) ? cue : cue.lanes;
    const words = new Uint16Array(64).fill(EMPTY_CUE);
    lanes.forEach((p, ch) => { if (p !== null) words[ch] = p; });
    const w = cue.inst ?? 0;
    for (let k = 0; k < 16; k++) words[k] = (words[k] & 0x7fff) | (((w >> k) & 1) << 15);
    return words;
  });
  return new Document({
    kind: "taud", fmtVer: fmt, is64Channel: false, signature: "Microtone.js  ",
    sampleInstImage: image,
    songs: [{
      numVoices: 32, bpm, tickRate: tick, tuningBaseNote: tuning[0], tuningFreq: tuning[1],
      globalFlags: flags, globalVolume: 255, mixingVolume: 180,
      patterns: pats, cues: cueWords,
    }],
    projSections: [], ixmp: [],
    meta: { projectName: "hand-built", songMeta: notation === null ? {} : { 0: { notation } } },
  });
}

const C4 = 0x5000;
const SEMI = 4096 / 12;
const note = (semis) => Math.round(C4 + semis * SEMI);
const SINE = Uint8Array.from({ length: 64 }, (_, i) => 128 + Math.round(100 * Math.sin((2 * Math.PI * i) / 64)));
const inst1 = { slot: 1, data: SINE, loop: [0, 64] };

/** One exported cell: {period, sample, fx, arg}. */
function cellOf(bytes, order, row, ch) {
  const p = bytes[952 + order];
  const o = 1084 + p * 1024 + (row * CH + ch) * 4;
  return {
    period: ((bytes[o] & 15) << 8) | bytes[o + 1],
    sample: (bytes[o] & 0xf0) | (bytes[o + 2] >> 4),
    fx: bytes[o + 2] & 15,
    arg: bytes[o + 3],
  };
}

const codes = (list) => list.map((f) => f.code).sort();

test("a slide into ProTracker's limit goes out as a slide again, and its rest is not a lost effect", async () => {
  const mod = makeMod({ title: "limits", samples: [{ name: "looped", finetune: 0, volume: 64, data: ramp(64, 7), loop: [0, 64] }], orders: [0], patterns: [{
    "0:0": [190, 1, 0, 0], "1:0": [0, 0, 1, 0x20], "3:0": [180, 1, 1, 0x0f], "5:0": [428, 1, 0, 0], "6:0": [0, 0, 2, 0xc8], "8:0": [240, 0, 3, 0x05],
    "0:1": [508, 1, 2, 0x50], "2:1": [151, 1, 0, 0], "3:1": [0, 0, 3, 0x10], "4:1": [113, 0, 3, 0x04] }] });
  const doc = new Document(parseTaud(await imported(mod))), r = exportModSong(doc, 0);
  assert.deepEqual([r.errors, r.warnings], [[], []]);
  const at = (row, ch) => { const o = 1084 + (row * 4 + ch) * 4; return [((r.bytes[o] & 15) << 8) | r.bytes[o + 1], r.bytes[o + 2] & 15, r.bytes[o + 3]]; };
  // The least speed that is there on the same tick (77 periods in 3, 428 in 3): ProTracker stops at 113 and 856 by itself.
  assert.deepEqual([at(1, 0), at(6, 0)], [[0, 1, 26], [0, 2, 143]]);
  assert.deepEqual([at(3, 0), at(0, 1)], [[180, 1, 14], [508, 2, 70]], "beside a note, the coarse slide and its rest as one");
  assert.equal(at(8, 0)[1], 3, "a glide elsewhere stays one");
  assert.equal(at(4, 1)[1], 3, "so does one that is not there within its row");
  const it = exportItSong(doc, 0);
  assert.deepEqual(it.warnings.filter((w) => (w.code ?? w) === "effect2"), []);
});

test("the prerequisites stop an export, and say where", () => {
  const busy = { 0: { note: C4, inst: 1 } };
  const five = project({ patterns: { 0: busy }, cues: [[0, 0, 0, 0, 0]], instruments: [inst1] });
  assert.deepEqual(codes(exportModSong(five, 0).errors), ["lanes"]);

  const linear = project({ patterns: { 0: busy }, cues: [[0]], instruments: [inst1], flags: 0 });
  assert.deepEqual(codes(exportModSong(linear, 0).errors), ["toneMode"]);

  // Tempi too far apart for one ratio to bring both into 32…255 (any one
  // alone is no obstacle, below).
  const apart = project({ patterns: { 0: { ...busy, 8: { fx: 0x1d, arg: 0x0700 } } }, cues: [[0]], instruments: [inst1], bpm: 1000, tick: 40 });
  assert.deepEqual(codes(exportModSong(apart, 0).errors), ["speed", "tempo"]);

  const detuned = project({ patterns: { 0: busy }, cues: [[0]], instruments: [inst1], tuning: [0x5c00, 432] });
  assert.deepEqual(codes(exportModSong(detuned, 0).errors), ["tuning"]);
  for (const t of [[0x5c00, 440], [0x5000, 262], [0, 0]]) {
    const ok = project({ patterns: { 0: busy }, cues: [[0]], instruments: [inst1], tuning: t });
    assert.deepEqual(exportModSong(ok, 0).errors, [], `tuning ${t}`);
  }

  // M (lane volume) has no ProTracker word; the first place it is used is named.
  const m = project({
    patterns: { 0: { ...busy, 5: { fx: 0x16, arg: 0x2000 }, 9: { fx: 0x16, arg: 0x1000 } } },
    cues: [[null, 0]], instruments: [inst1],
  });
  const [err] = exportModSong(m, 0).errors;
  assert.equal(err.code, "effect");
  assert.deepEqual(err.args, { fx: "M" });
  assert.equal(err.count, 2);
  assert.deepEqual(err.where, { cue: 0, lane: 1, row: 5 });
  assert.equal(exportModSong(m, 0).bytes, null, "nothing is written");

});

test("a format-3 project exports the module its version-2 original did", () => {
  // The editor holds every project in format 3; the export reads it through
  // the narrow view (doc/upgrade.js narrowedForExport), the inverse of the
  // widening, so the module comes out byte for byte — but for a volume SET,
  // which says the LEVEL the song plays at: round(v × 64 ÷ 255) of the wide
  // volume (modexport vol64), the exact inverse of the converters' own
  // round(V × 255 ÷ 64). Version 2's 32 widens to 130 of 255 (0.510), which a
  // module says as C21 (0.516) rather than the C20 (0.500) version 2 wrote.
  const pats = { 0: { 0: { note: note(0), inst: 1, vol: [0, 0x20] }, 1: { note: note(4), pan: [0, 0x10] },
                      2: { note: note(7) }, 3: { vol: [3, 0x25] } } };
  const narrow = project({ patterns: pats, cues: [[0]], instruments: [inst1] });
  const wide = project({ patterns: pats, cues: [[0]], instruments: [inst1] });
  wide.upgradeToWideCells();
  const a = exportModSong(narrow, 0), b = exportModSong(wide, 0);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(b.warnings, a.warnings);
  assert.deepEqual([cellOf(a.bytes, 0, 0, 0).fx, cellOf(a.bytes, 0, 0, 0).arg], [0xc, 0x20]);
  assert.deepEqual([cellOf(b.bytes, 0, 0, 0).fx, cellOf(b.bytes, 0, 0, 0).arg], [0xc, 0x21]);
  const sameBut = Uint8Array.from(b.bytes);
  const at = 1084 + b.bytes[952] * 1024 + 3;   // row 0, channel 0: the Cxx argument
  sameBut[at] = a.bytes[at];
  assert.deepEqual(sameBut, a.bytes, "everything else byte for byte");

  // An effect by itself is the row's one effect, whichever slot it stands in.
  const cell = wide.songs[0].patterns[0][2];
  cell.effect2 = 0x1c; cell.effectArg2 = 0xd200;
  const one = exportModSong(wide, 0);
  assert.deepEqual(one.warnings, a.warnings);
  assert.deepEqual([cellOf(one.bytes, 0, 2, 0).fx, cellOf(one.bytes, 0, 2, 0).arg], [0xe, 0xd2]);

  // What a module cannot say is counted, not refused.
  cell.effect = 0x0d; cell.effectArg = 0x0400;
  const behind = wide.songs[0].patterns[0][1];
  behind.panEff = 0; behind.azimuth = 384; behind.elevation = 0;
  const r = exportModSong(wide, 0);
  assert.notEqual(r.bytes, null);
  assert.deepEqual(codes(r.warnings).filter((c) => c === "effect2" || c === "position"), ["effect2", "position"]);
});

/** A project in the wide cell, with `cells` ({pattern: {row: fields}}) written over it. */
function wideProject(spec, cells = {}) {
  const doc = project(spec);
  doc.upgradeToWideCells();
  for (const [p, rows] of Object.entries(cells)) for (const [r, f] of Object.entries(rows)) Object.assign(doc.songs[0].patterns[p][r], f);
  return doc;
}
/** Row `row` of order 0 as its four channels' [note?, effect as three digits]. */
const rowOf = (bytes, row, p = 0) => [0, 1, 2, 3].map((ch) => {
  const c = cellOf(bytes, p, row, ch);
  return [c.period > 0, c.fx.toString(16) + c.arg.toString(16).padStart(2, "0")];
});
const S = 0x1c;

test("a song too fast, too slow or at too high a speed for ProTracker keeps its tempo (item 448)", () => {
  const tune = { patterns: { 0: { 0: { note: C4, inst: 1 }, 1: { note: note(1), inst: 1 } } }, cues: [[0]], instruments: [inst1] };
  const half = (tick) => Math.min(15, tick >> 1); // as far as a note delay reaches
  const of = (bpm, tick) => {
    const r = exportModSong(wideProject({ ...tune, bpm, tick }, { 0: { 1: { effect2: S, effectArg2: 0xd000 | half(tick) << 8 } } }), 0);
    assert.deepEqual(r.errors, []);
    const said = rowOf(r.bytes, 0).map(([, f]) => f).filter((f) => f[0] === "f").map((f) => parseInt(f.slice(1), 16));
    const speed = said.find((v) => v < 32) ?? 6, tempo = said.find((v) => v >= 32) ?? 125;
    return { r, speed, tempo, row: (speed * 2500) / tempo, late: rowOf(r.bytes, 1)[0][1] };
  };
  for (const [bpm, tick] of [[375, 18], [1000, 24], [28, 6], [125, 40], [500, 6]]) {
    const { r, speed, tempo, row, late } = of(bpm, tick);
    assert.deepEqual(codes(r.warnings), ["tempoScaled"], `${tick} at ${bpm}`);
    assert.ok(speed >= 1 && speed <= 31 && tempo >= 32 && tempo <= 255, `${speed} at ${tempo}`);
    assert.ok(Math.abs(row / ((tick * 2500) / bpm) - 1) <= 0.005, `${tick} at ${bpm}: a row lasts as long, ${row} ms`);
    assert.equal(late, "ed" + Math.round((half(tick) * speed) / tick).toString(16), "a note half a row late is that late still");
  }
  // In range already: the song is not touched, and nothing is said.
  assert.deepEqual(codes(of(255, 6).r.warnings), []);
});

test("where a fast song has no ticks to spare, its rows are folded into four channels (item 448)", () => {
  // Speed 3 at 404 BPM: two rows in one, a tick for each. One lane has music.
  // (Its slides need more ticks than one a row.)
  const slides = Object.fromEntries([...Array(8).keys()].map((k) => [20 + 2 * k, { fx: 0x0d, arg: 0x0100 }]));
  const cells = { ...slides, 0: { note: C4, inst: 1 }, 3: { note: note(1), inst: 1 }, 5: { note: 1 }, 6: { note: note(2), inst: 1 }, 7: { note: note(3), inst: 1 }, 9: { note: 2 } };
  const doc = wideProject({ patterns: { 0: cells }, cues: [[0], [0]], instruments: [inst1], bpm: 404, tick: 3 });
  const before = JSON.stringify(doc.songs[0].patterns);
  const r = exportModSong(doc, 0);
  assert.deepEqual(r.errors, []);
  const fold = r.warnings.find((w) => w.code === "tempoFolded");
  assert.deepEqual(fold.args, { n: 2, bpm: 404, to: 135, was: 3, speed: 2 });
  assert.ok(!codes(r.warnings).includes("tempoLost"));
  assert.equal(JSON.stringify(doc.songs[0].patterns), before, "the project itself is not touched");
  assert.equal(r.bytes[950], 1, "two cues in one pattern");
  const struck = [...Array(6).keys()].flatMap((row) => rowOf(r.bytes, row).flatMap(([n, f], ch) => (n ? [[row, ch, f.startsWith("ed") ? f : ""]] : [])));
  // Old rows 0, 3, 6 and 7, of which two make a row: 7 has no room beside 6 and
  // goes to a channel that is free.
  assert.deepEqual(struck.map(([row, , f]) => [row, f]), [[0, ""], [1, "ed1"], [3, ""], [3, "ed1"]]);
  assert.notEqual(struck[2][1], struck[3][1]);
  // The cut on row 9 is row 4's second half: ECx, on the channel of the note it ends.
  assert.equal(rowOf(r.bytes, 4)[struck[3][1]][1], "ec1");
  // With four busy channels there is nowhere to go: the notes are counted.
  const run = Object.fromEntries([...Array(16).keys()].map((k) => [k, { note: note(k % 12), inst: 1 }]));
  const full = exportModSong(wideProject({ patterns: { 0: run }, cues: [[0, 0, 0, 0]], instruments: [inst1], bpm: 404, tick: 3 }), 0);
  assert.notEqual(full.bytes, null);
  const [one] = full.warnings.filter((w) => w.code.startsWith("tempo") && w.code !== "tempoLost");
  // …unless a row of one tick keeps them all, nothing in the song needing more.
  assert.deepEqual([one.code, one.args.speed, codes(full.warnings).includes("tempoLost")], ["tempoScaled", 1, false]);
});

test("a speed, a tempo or a jump is never lost to another effect", () => {
  const D = 0x0d, C = 0x0c, A = 0x0a, T = 0x1d;
  // Four channels with an effect each on the first row, and a song that has to say both its speed and its tempo.
  const rows = { 0: { 0: { note: C4, inst: 1, fx: S, arg: 0x8000 | 0x40 } }, 1: { 0: { fx: D, arg: 0x0400 } },
    2: { 0: { note: C4, inst: 1, vol: [0, 20] } }, 3: { 0: { fx: 0x13, arg: 0x4700 } } };
  const r = exportModSong(project({ patterns: rows, cues: [[0, 1, 2, 3]], instruments: [inst1], bpm: 200, tick: 4 }), 0);
  const first = rowOf(r.bytes, 0).map(([, f]) => f);
  assert.ok(first.includes("f04") && first.includes("fc8"), `${first}`);
  assert.ok(first.includes("c14"), "the volume is worth more than the panning");
  assert.ok(!codes(r.warnings).includes("flowLost"));
  // Beside another effect in the cell, each goes to another channel.
  const doc = wideProject({ patterns: { 0: { 0: { note: C4, inst: 1 } } }, cues: [[0], [0]], instruments: [inst1] },
    { 0: { 4: { effect: D, effectArg: 0x0400, effect2: A, effectArg2: 0x0300 }, 8: { effect: D, effectArg: 0x0400, effect2: T, effectArg2: 0x7d00 },
      12: { effect: D, effectArg: 0x0400, effect2: C, effectArg2: 5 } } });
  const q = exportModSong(doc, 0);
  assert.deepEqual(codes(q.warnings), []);
  assert.deepEqual([4, 8, 12].map((row) => rowOf(q.bytes, row).map(([, f]) => f).slice(0, 2)), [["a04", "f03"], ["a04", "f96"], ["a04", "d05"]]);
});

test("a pattern loop beside another effect goes to another channel, both ends of it (item 451)", () => {
  const D = 0x0d, slide = { effect: D, effectArg: 0x0400 }, loop = (x) => ({ effect2: S, effectArg2: 0xb000 | x << 8 });
  const spec = (n) => ({ patterns: Object.fromEntries([...Array(n).keys()].map((p) => [p, { 0: { note: C4, inst: 1 }, ...(p ? { 6: { fx: 0x13, arg: 0x4700 } } : {}) }])),
    cues: [[...Array(n).keys()], [...Array(n).keys()]], instruments: [inst1] });
  const cells = { 0: { 2: { effect: S, effectArg: 0xb000 }, 6: { ...slide, ...loop(2) }, 10: { ...slide, effect2: S, effectArg2: 0xe300 }, 14: { effect: S, effectArg: 0xb000, ...loop(3) } } };
  const effects = (r, row) => rowOf(r.bytes, row).map(([, f]) => f);
  const r = exportModSong(wideProject(spec(1), cells), 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual([effects(r, 2).slice(0, 2), effects(r, 6).slice(0, 2)], [["000", "e60"], ["a04", "e62"]]);
  assert.deepEqual(effects(r, 10).slice(0, 2), ["a04", "ee3"], "a pattern delay as well");
  assert.equal(effects(r, 14)[0], "ee3", "a loop of one row is a row that lasts as long");
  assert.deepEqual(codes(r.warnings), []);
  // No channel with room at both ends: the slide gives way to the loop.
  const full = exportModSong(wideProject(spec(4), cells), 0);
  assert.deepEqual([effects(full, 2)[0], effects(full, 6)[0]], ["e60", "e62"]);
  assert.ok(codes(full.warnings).includes("effect2"));
});

test("a note's delay stands before its other effect, and its end comes on its tick", () => {
  const D = 0x0d;
  const doc = wideProject({ patterns: { 0: { 0: { note: C4, inst: 1 }, 2: { note: note(2), inst: 1 }, 4: { note: 2 }, 6: { note: C4, inst: 1 }, 8: { note: note(1), inst: 1 }, 9: {}, 10: { note: note(3) } } },
    cues: [[0]], instruments: [inst1] }, { 0: { 2: { effect: D, effectArg: 0x0400, effect2: S, effectArg2: 0xd300 }, 4: { effect: S, effectArg: 0xd200 },
    8: { effect: S, effectArg: 0xd014 } } });
  const r = exportModSong(doc, 0), at = (row) => rowOf(r.bytes, row)[0][1];
  assert.equal(at(2), "ed3");
  assert.equal(at(4), "ec2", "a cut on the row's third tick");
  assert.equal(at(8), "ec4", "S $D014 cuts its own note on the fifth");
  assert.equal(cellOf(r.bytes, 0, 10, 0).sample, 1, "and the note after it says its sample, for its volume");
});

test("a delayed key-off is a cut on its tick, and no obstacle", () => {
  const CARET = 0xde, KEYOFF = 1;
  // Its key-off ends the note (a sustain loop), or does nothing to it.
  const of = (cell, { ends = true, note: n = KEYOFF, ...more } = {}) => {
    const doc = wideProject({ patterns: { 0: { 0: { note: C4, inst: 1 }, 4: { note: n }, 8: { note: note(2) } } }, cues: [[0]], instruments: [inst1], ...more }, { 0: { 4: cell } });
    if (ends) { const rec = doc.instruments[1]; rec.loopMode |= 4; assert.ok(rec.sampleLoopSustain); }
    const r = exportModSong(doc, 0);
    assert.deepEqual(r.errors, []);
    return [rowOf(r.bytes, 4)[0][1], codes(r.warnings), cellOf(r.bytes, 0, 8, 0).sample, r];
  };
  const one = (arg, more = {}) => of({ effect: CARET, effectArg: arg }, more).slice(0, 3);
  assert.deepEqual(one(0x0300), ["ec3", ["keyOff"], 1], "and the next note says its sample, for its volume");
  assert.deepEqual(of({ effect2: CARET, effectArg2: 0x0340 }).slice(0, 2), ["ec3", ["keyOff"]], "in either slot, whatever its velocity");
  assert.deepEqual(one(0x0020), ["c00", ["keyOff"], 1], "at once");
  assert.deepEqual(one(0xff20), ["c00", ["keyOff"], 1], "a velocity alone");
  assert.deepEqual(one(0x0600), ["000", [], 0], "a row of six ticks has no seventh");
  assert.deepEqual(one(0x1200, { tick: 24 }), ["ecf", ["keyOff", "rounded"], 1], "ProTracker counts to 15");
  assert.deepEqual(one(0x0300, { ends: false }), ["000", [], 0], "a key-off that ends nothing");
  assert.deepEqual(one(0x0300, { note: 0 }), ["000", [], 0], "without a key-off it says nothing");
  // Beside another effect: the key-off's tick is what the row has the least room to lose…
  const D = { effect: 0x0d, effectArg: 0x0400 }, late = { effect2: CARET, effectArg2: 0x0300 };
  assert.deepEqual(of({ ...D, ...late }).slice(0, 2), ["ec3", ["keyOff", "noteEnd"]]);
  assert.deepEqual(of({ ...D, ...late }, { ends: false }).slice(0, 2), ["a04", []], "…where there is one");
  assert.deepEqual(of({ ...D, ...late }, { note: 0 }).slice(0, 2), ["a04", []]);
  // …a tempo goes to another channel, a note delay says when by itself, and a waveform waits.
  const [fx, warned, , tempo] = of({ effect: 0x1d, effectArg: 0x8000, ...late });
  assert.deepEqual([fx, warned], ["ec3", ["keyOff"]]);
  assert.ok(rowOf(tempo.bytes, 4).slice(1).some(([, e]) => e[0] === "f"), "the tempo");
  assert.equal(of({ effect: S, effectArg: 0xd200, ...late })[0], "ec2");
  assert.equal(of({ effect: CARET, effectArg: 0x0300, effect2: S, effectArg2: 0x3200 })[0], "ec3");
});

test("a note's end stands before any other effect of its cell, or the note rings on", () => {
  const KEYOFF = 1, CUT = 2, FADE = 3, D = 0x0d, G = 0x10, H = 0x11, A = 0x0a, T = 0x1d, V = 0x1f;
  const slide = { effect: D, effectArg: 0x0400 };
  const of = (cell, { ends = true, note: n = KEYOFF, lanes = 1, others = {} } = {}) => {
    const patterns = Object.fromEntries([...Array(lanes).keys()].map((p) => [p, { 0: { note: C4, inst: 1 }, ...(p ? { 4: others } : { 4: { note: n }, 8: { note: note(2) } }) }]));
    const doc = wideProject({ patterns, cues: [[...Array(lanes).keys()]], instruments: [inst1] }, { 0: { 4: cell } });
    if (ends) doc.instruments[1].loopMode |= 4;
    const r = exportModSong(doc, 0);
    return { ...r, row: r.bytes && rowOf(r.bytes, 4).map(([, e]) => e), codes: codes(r.warnings), next: r.bytes && cellOf(r.bytes, 0, 8, 0).sample };
  };
  const one = (cell, more) => { const r = of(cell, more); assert.deepEqual(r.errors, []); return [r.row[0], r.codes]; };
  for (const [what, n, told] of [["a key-off", KEYOFF, ["keyOff", "noteEnd"]], ["a fade", FADE, ["keyOff", "noteEnd"]], ["a cut", CUT, ["noteEnd"]]]) {
    assert.deepEqual(one(slide, { note: n }), ["c00", told], `${what} beside a slide`);
    assert.deepEqual(one({ effect2: H, effectArg2: 0x4040 }, { note: n }), ["c00", told], `${what} beside a vibrato, in the other slot`);
    assert.deepEqual(one({ effect: G, effectArg: 0x0020 }, { note: n }), ["c00", told], `${what} beside a glide that goes on`);
    assert.deepEqual(one({ ...slide, effect2: S, effectArg2: 0xd200 }, { note: n }), ["ec2", told], `${what} on its own tick`);
    assert.equal(of(slide, { note: n }).next, 1, "and the next note says its sample, for its volume");
  }
  assert.deepEqual(one(slide, { ends: false }), ["a04", []], "a key-off that ends nothing takes no room");
  // The end S $D0ny puts to a note, from either slot.
  const end = [S, 0xd013];
  assert.deepEqual(one({ ...slide, effect2: end[0], effectArg2: end[1] }, { note: 0 }), ["ec3", ["noteEnd"]]);
  assert.deepEqual(one({ effect: end[0], effectArg: end[1], effect2: D, effectArg2: 0x0400 }, { note: 0 }), ["ec3", ["noteEnd"]]);
  assert.deepEqual(one({ effect: G, effectArg: 0x0020, effect2: end[0], effectArg2: end[1] }, { note: note(4) })[0].slice(0, 1), "3", "a glide's note would be struck without it");
  // S $Cx is an end itself: after a key-off the release sounds till then, after a cut nothing does.
  assert.deepEqual(one({ effect: S, effectArg: 0xc300 }), ["ec3", ["keyOff"]]);
  assert.deepEqual(one({ effect: S, effectArg: 0xc900 }), ["c00", ["keyOff"]], "on a tick the row does not have");
  assert.deepEqual(one({ effect: S, effectArg: 0xc300 }, { note: CUT }), ["c00", []]);
  // What the song goes by moves to another channel, out of both slots, and loops and all.
  const moved = (cell, more) => { const r = of(cell, more); assert.deepEqual(r.errors, []); return [r.row[0], r.row.slice(1).filter((e) => e !== "000").sort(), r.codes]; };
  assert.deepEqual(moved({ effect: T, effectArg: 0x8000 }), ["c00", ["f99"], ["keyOff"]]);
  assert.deepEqual(moved({ effect: A, effectArg: 0x0400, effect2: T, effectArg2: 0x8000 }), ["c00", ["f04", "f99"], ["keyOff"]]);
  assert.deepEqual(moved({ effect: S, effectArg: 0xb300 }), ["c00", ["e63"], ["keyOff"]]);
  assert.deepEqual(moved({ effect: S, effectArg: 0xb000, effect2: S, effectArg2: 0xb300 }), ["c00", ["d00"], ["keyOff", "laidOut"]], "a loop of one row, which strikes its note again each time");
  // With an effect on every channel, a slide gives way to the tempo before a note's end does.
  for (const cell of [{ effect: T, effectArg: 0x8000 }, { effect: T, effectArg: 0x8000, effect2: S, effectArg2: 0xd200 }]) {
    const full = of(cell, { lanes: 4, others: { fx: H, arg: 0x4040 } });
    assert.match(full.row[0], /^(c00|ec2)$/);
    assert.equal(full.row.filter((e) => e === "f99").length, 1);
  }
  // An effect ProTracker has no word for stops the export from the first slot, and never from the second.
  assert.deepEqual(of({ effect: V, effectArg: 0x8000 }).errors.map((e) => e.code), ["effect"]);
  assert.deepEqual(one({ effect: end[0], effectArg: end[1], effect2: V, effectArg2: 0x8000 }, { note: 0 }), ["ec3", ["noteEnd"]]);
  // A speed in the second slot counts for its row: the key-off on tick 5 never comes at speed 4.
  assert.deepEqual(one({ effect: 0xde, effectArg: 0x0500, effect2: A, effectArg2: 0x0400 }), ["f04", []]);
});

test("a 12-tone song takes ProTracker's own periods, a microtonal one raw periods", () => {
  const tune = { 0: { note: note(0), inst: 1 }, 1: { note: note(4) }, 2: { note: note(7) }, 3: { note: note(-12) } };
  const r = exportModSong(project({ patterns: { 0: tune }, cues: [[0]], instruments: [inst1], tuning: [0x5c00, 440] }), 0);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([0, 1, 2, 3].map((row) => cellOf(r.bytes, 0, row, 0).period), [428, 339, 285, 856]);
  assert.equal(cellOf(r.bytes, 0, 0, 0).sample, 1);

  const quarter = { 0: { note: note(0), inst: 1 }, 1: { note: note(0.5) } };
  const q = exportModSong(project({ patterns: { 0: quarter }, cues: [[0]], instruments: [inst1] }), 0);
  assert.deepEqual(codes(q.warnings), ["microtonal"]);
  assert.equal(cellOf(q.bytes, 0, 0, 0).period, 428);
  assert.equal(cellOf(q.bytes, 0, 1, 0).period, Math.round(428 * 2 ** (-0.5 / 12)));
});

test("ProTracker Temperament notes come out as the table's own periods", () => {
  const ptNote = (period) => Math.round(C4 + 4096 * Math.log2(428 / period));
  // The table's extension octaves stray 35-71 units from 12-TET: that must not make the song microtonal.
  const periods = [856, 428, 285, 113, 75];
  const cells = {};
  periods.forEach((p, i) => { cells[i] = { note: ptNote(p), ...(i === 0 ? { inst: 1 } : {}) }; });
  const r = exportModSong(project({ patterns: { 0: cells }, cues: [[0]], instruments: [inst1] }), 0);
  assert.deepEqual(codes(r.warnings), ["range"], "no microtonal warning");
  assert.deepEqual(periods.map((_, i) => cellOf(r.bytes, 0, i, 0).period), periods);
});

test("a song written in Amiga periods exports its periods as written (item 359)", () => {
  const at = (period) => Math.round(C4 + 4096 * Math.log2(428 / period));
  const periods = [428, 427, 400, 300, 0x0d6];
  const cells = {};
  periods.forEach((p, i) => { cells[i] = { note: at(p), ...(i === 0 ? { inst: 1 } : {}) }; });
  const r = exportModSong(project({ patterns: { 0: cells }, cues: [[0]], instruments: [inst1], notation: 2 }), 0);
  assert.deepEqual(codes(r.warnings), ["rawPeriods"]);
  assert.deepEqual(periods.map((_, i) => cellOf(r.bytes, 0, i, 0).period), periods);
  // On ProTracker's table, nothing to say — and still the periods written.
  const onTable = [428, 339, 285, 214];
  const t = {};
  onTable.forEach((p, i) => { t[i] = { note: at(p), ...(i === 0 ? { inst: 1 } : {}) }; });
  const q = exportModSong(project({ patterns: { 0: t }, cues: [[0]], instruments: [inst1], notation: 2 }), 0);
  assert.deepEqual(q.warnings, []);
  assert.deepEqual(onTable.map((_, i) => cellOf(q.bytes, 0, i, 0).period), onTable);
});

test("a sample recorded high is resampled into ProTracker's range, its finetune kept", () => {
  // A 44.1 kHz sample played at C4 would need a period of 81 — past ProTracker's
  // B-3 (113). Down an octave it sounds as F-3 with a finetune of -2.
  const hifi = { slot: 1, data: Uint8Array.from({ length: 2000 }, (_, i) => 128 + ((i * 37) % 100) - 50), rate: 44100, loop: [400, 2000] };
  const r = exportModSong(project({ patterns: { 0: { 0: { note: C4, inst: 1 } } }, cues: [[0]], instruments: [hifi] }), 0);
  assert.deepEqual(codes(r.warnings), ["resampled"]);
  const dv = new DataView(r.bytes.buffer);
  assert.equal(dv.getUint16(42) * 2, 1000, "half the frames");
  assert.equal(dv.getUint16(46) * 2, 200, "loop start follows");
  assert.equal(dv.getUint16(48) * 2, 800, "loop length follows");
  assert.equal(r.bytes[44], 14, "finetune -2");
  assert.equal(cellOf(r.bytes, 0, 0, 0).period, 160, "F-3");
});

test("a ping-pong loop is unrolled into a forward one", () => {
  const pp = { slot: 1, data: Uint8Array.from({ length: 40 }, (_, i) => 128 + i), loop: [10, 30], pingpong: true };
  const r = exportModSong(project({ patterns: { 0: { 0: { note: C4, inst: 1 } } }, cues: [[0]], instruments: [pp] }), 0);
  const dv = new DataView(r.bytes.buffer);
  const len = dv.getUint16(42) * 2;
  assert.equal(len, 30 + 18, "the loop and its way back; what lay past it goes");
  assert.equal(dv.getUint16(46) * 2, 10);
  assert.equal(dv.getUint16(48) * 2, 38);
  const data = new Int8Array(r.bytes.buffer, r.bytes.length - len, len);
  assert.deepEqual([...data.subarray(28, 32)], [28, 29, 28, 27], "turns at the loop end");
});

test("the cue sheet and the song's starting speed are written into the patterns", () => {
  const PATLEN = (n) => 0x0200 | (n - 1);
  const JUMP = (n) => 0xf000 | n;
  const HALT = 0x0100;
  const doc = project({
    patterns: { 0: { 0: { note: C4, inst: 1 } }, 1: { 0: { note: note(2), inst: 1 } } },
    cues: [{ lanes: [0], inst: PATLEN(32) }, { lanes: [1], inst: JUMP(0) }, { lanes: [0], inst: HALT }, [1]],
    instruments: [inst1], bpm: 150, tick: 3,
  });
  const r = exportModSong(doc, 0);
  assert.deepEqual(r.errors, []);
  assert.equal(r.bytes[950], 3, "the song ends at the halt");
  // Into the first free effect slots of row 0 — the note's own is free.
  assert.deepEqual(cellOf(r.bytes, 0, 0, 0), { period: 428, sample: 1, fx: 0xf, arg: 3 }, "speed 3");
  assert.deepEqual(cellOf(r.bytes, 0, 0, 1), { period: 0, sample: 0, fx: 0xf, arg: 150 }, "150 BPM");
  assert.deepEqual(cellOf(r.bytes, 0, 31, 0), { period: 0, sample: 0, fx: 0xd, arg: 0 }, "the cue's 32 rows");
  assert.deepEqual(cellOf(r.bytes, 1, 63, 0), { period: 0, sample: 0, fx: 0xb, arg: 0 }, "the jump");
  // Order 0 carries the speed and the break, order 2 plays the same lane
  // pattern without them: two patterns, not one.
  assert.notEqual(r.bytes[952], r.bytes[954]);
});

test("columns: a slide rides a portamento, a clash keeps the effect, a cut restores the sample", () => {
  const doc = project({
    patterns: {
      0: {
        0: { note: C4, inst: 1, fx: 0x10, arg: 0x00ab },               // G $00AB: 12 periods at C-4 → 3 0C
        1: { note: note(5), fx: 0x10, arg: 0, vol: [2, 3] },            // G recall + slide down → 5 03
        2: { fx: 0x11, arg: 0x4466, vol: [0, 20] },                     // H + volume SET: H stays, 4 × 6/5 its speed
        3: { note: 2 },                                                 // cut → C00
        4: { note: note(7) },                                           // bare note after a cut: sample 1 again
        5: { fx: 0x0f, arg: 0x0003 },                                   // F $0003 → 1 03
        6: { fx: 0x0e, arg: 0 },                                        // E recall of F's 3 → 2 03
        7: { fx: 0x13, arg: 0x0409 },                                   // J → 0 37
        8: { fx: 0x13, arg: 0 },                                        // J recall → 0 37
      },
    },
    cues: [[0]], instruments: [inst1],
  });
  const r = exportModSong(doc, 0);
  assert.deepEqual(r.errors, []);
  const at = (row) => cellOf(r.bytes, 0, row, 0);
  assert.deepEqual([at(0).fx, at(0).arg], [3, 12]);
  assert.deepEqual([at(1).fx, at(1).arg], [5, 3]);
  assert.deepEqual([at(2).fx, at(2).arg], [4, 0x56]);
  assert.deepEqual([at(3).fx, at(3).arg], [0xc, 0]);
  assert.equal(at(4).sample, 1);
  assert.deepEqual([at(5).fx, at(5).arg], [1, 3]);
  assert.deepEqual([at(6).fx, at(6).arg], [2, 3]);
  assert.deepEqual([at(7).fx, at(7).arg], [0, 0x37]);
  assert.deepEqual([at(8).fx, at(8).arg], [0, 0x37]);
  assert.deepEqual(r.warnings.find((w) => w.code === "dropped").args, { n: 1 });
});

test("an arpeggio that goes down is the same notes above, for a tracker's only goes up (item 490)", () => {
  let told = 0;
  const semis = (units) => arpSemitones(units & 0xffff, () => told++);
  const at = (n) => Math.round((n * 4096) / 12) || 1;
  assert.deepEqual([0, 3, 7, 15].map((n) => semis(at(n))), [0, 3, 7, 15]);
  assert.equal(told, 0);
  assert.deepEqual([-1, -5, -12, -17, -24].map((n) => semis(at(n))), [11, 7, 12, 7, 12]);
  assert.equal(told, 5, "and each of them is told");
  assert.equal(semis(-0x8000), 0, "a sample ProTracker has stopped is no note");
});

test("the arpeggio's table is the importer's", { skip: spawnSync("python3", ["-c", "pass"]).status !== 0 }, () => {
  const run = spawnSync("python3", ["-B", "-c", "import json, mod2taud; print(json.dumps(mod2taud.PT_WALK))"],
    { encoding: "utf8", cwd: root + "vendor/converters", env: { ...process.env, PYTHONPATH: root + "vendor/converters" } });
  assert.deepEqual(JSON.parse(run.stdout), PT_WALK, run.stderr);
});

test("an arpeggio comes back as the digits it was, off the top of the table and after a slide (item 491)", async () => {
  const P = PT_PERIODS, sample = (finetune) => ({ name: "s", finetune, volume: 64, data: ramp(64, 7), loop: [0, 64] });
  for (const finetune of [0, 7, -8, -1, 3]) {
    const mod = makeMod({ title: "arpeggio", samples: [sample(finetune)], orders: [0], patterns: [{
      "0:0": [P[47], 1, 0, 0x34], "1:0": [0, 0, 0, 0x8f], "2:0": [P[44], 1, 0, 0x37], "3:0": [P[46], 1, 0, 0x03], "4:0": [P[40], 1, 0, 0x7d],
      "5:0": [P[12], 1, 0, 0x47], "6:0": [P[24], 1, 0, 0], "7:0": [0, 0, 2, 3], "8:0": [0, 0, 0, 0x37], "9:0": [0, 0, 1, 7], "10:0": [0, 0, 0, 0xcf],
      "0:1": [P[36], 1, 0, 0], "1:1": [P[43], 0, 3, 20], "2:1": [0, 0, 3, 20], "3:1": [0, 0, 0, 0x4c], "4:1": [0, 0, 0xe, 0x25], "5:1": [0, 0, 0, 0x4c],
    }] });
    const r = exportModSong(new Document(parseTaud(await imported(mod))), 0);
    assert.deepEqual(r.errors, []);
    for (let ch = 0; ch < 2; ch++) {
      for (let row = 0; row < 11; row++) {
        const [was, now] = [mod, r.bytes].map((b) => cellOf(b, 0, row, ch));
        if (was.fx === 0) assert.deepEqual([now.fx, now.arg.toString(16)], [0, was.arg.toString(16)], `finetune ${finetune}, channel ${ch + 1}, row ${row}`);
      }
    }
    // (Slides on a tuned sample come to no whole periods of the note, and are told as rounded.)
    if (finetune === 0) assert.deepEqual(r.warnings, []);
  }
});

test("an arpeggio that would leave ProTracker's table: the sample goes down an octave, or the note does", () => {
  const J = 0x13;       // (B-3 is C4 + 23)
  const run = (cells) => {
    const r = exportModSong(project({ cues: [[0]], instruments: [inst1], patterns: { 0: cells } }), 0);
    return { r, at: (row) => cellOf(r.bytes, 0, row, 0) };
  };
  // Room below: every note an octave lower, on a sample of half the length.
  const fits = run({ 0: { note: note(20), inst: 1, fx: J, arg: 0x0509 } });
  assert.deepEqual([fits.at(0).period, fits.at(0).arg], [PT_PERIODS[PT_PERIODS.indexOf(428) + 20 - 12], 0x47]);
  // None: a note as low as ProTracker has holds the sample where it is. What has no place is the note itself again.
  const full = run({ 0: { note: note(20), inst: 1, fx: J, arg: 0x0309 }, 1: { note: note(-12), inst: 1 }, 2: { note: note(20), inst: 1, fx: J, arg: 0x0410 } });
  assert.deepEqual([full.at(0).period, full.at(0).arg, full.at(2).arg], [PT_PERIODS[PT_PERIODS.indexOf(428) + 20], 0x20, 0x30]);
  assert.equal(full.r.warnings.find((w) => w.code === "rounded").args.n, 2);
  // A song with a note beyond the three octaves is not ProTracker's to play, and what does play it goes up.
  const beyond = run({ 0: { note: note(20), inst: 1, fx: J, arg: 0x0509 }, 1: { note: note(-14), inst: 1 }, 2: { note: note(25), inst: 1 } });
  assert.ok(beyond.r.warnings.some((w) => w.code === "range"));
  assert.equal(beyond.at(0).arg, 0x47);
});

test("a slide into ProTracker's limit on a tuned sample is that slide again, and the arpeggio after it the same", async () => {
  // 113 is no note of finetune -3's, whose highest is 116. (107, past the table, once had the whole song taken for another tracker's.)
  const P = PT_PERIODS;
  const mod = makeMod({ title: "limit", samples: [{ name: "s", finetune: -3, volume: 64, data: ramp(64, 7), loop: [0, 64] }], orders: [0],
    patterns: [{ "0:0": [P[47], 1, 0, 0x5f], "1:0": [0, 0, 1, 0x0a], "2:0": [0, 0, 0, 0x75], "3:0": [P[47], 1, 0, 0x34] }] });
  const r = exportModSong(new Document(parseTaud(await imported(mod))), 0);
  const cells = (b) => [0, 1, 2, 3].map((row) => cellOf(b, 0, row, 0));
  assert.deepEqual(cells(r.bytes).map((c) => [c.period, c.fx]), cells(mod).map((c) => [c.period, c.fx]));
  assert.deepEqual([0, 2, 3].map((row) => cells(r.bytes)[row].arg), [0x5f, 0x75, 0x34]);
  assert.ok(!r.warnings.some((w) => w.code === "range"));
});

test("the pitch correction an importer writes is nothing to the module it came from", async () => {
  // 1 period a tick on a sample of finetune +7 is 1.06 of Taud's: the lane is put right by a G $FFFF of its own.
  const P = PT_PERIODS;
  const mod = makeMod({ title: "right", samples: [{ name: "s", finetune: 6, volume: 64, data: ramp(64, 7), loop: [0, 64] }], orders: [0],
    patterns: [{ "0:0": [P[38], 1, 0, 0], "1:0": [0, 0, 1, 6], "3:0": [0, 0, 0, 0x37], "4:0": [0, 0, 2, 0x0b], "6:0": [P[36], 1, 0, 0] }] });
  const r = exportModSong(new Document(parseTaud(await imported(mod))), 0);
  for (let row = 0; row < 7; row++) assert.deepEqual(cellOf(r.bytes, 0, row, 0), cellOf(mod, 0, row, 0), `row ${row}`);
});

test("at one tick a row an oscillator's speed goes out as it stands", () => {
  const doc = project({ tick: 1, cues: [[0]], instruments: [inst1],
    patterns: { 0: { 1: { note: C4, inst: 1, fx: 0x1b, arg: 0x4480 }, 2: { fx: 0x11, arg: 0x3322 } } } });
  const r = exportModSong(doc, 0), at = (row) => cellOf(r.bytes, 0, row, 0);
  assert.deepEqual([at(1), at(2)].map((c) => [c.fx, c.arg >> 4]), [[7, 4], [4, 3]]);
  assert.equal(at(1).arg & 15, 8, "a tremolo's depth, 16 of R's steps to each");
});

test("slides, glides and vibratos count the periods of the sample as it goes in", () => {
  const G = 0x10, H = 0x11, E = 0x0e, F = 0x0f;
  const run = (base, rate) => {
    const n = note(base), data = SINE.slice(0, 64);
    const doc = project({ patterns: { 0: { 0: { note: n, inst: 1 }, 1: { fx: F, arg: 6 }, 2: { fx: F, arg: 6 }, 3: { fx: E, arg: 0xf008 },
      4: { fx: E, arg: 9 }, 8: { note: n, inst: 1 }, 9: { fx: H, arg: 0x3380 }, 10: { note: n + 1024, fx: G, arg: 0x40 } } },
    cues: [[0]], instruments: [{ slot: 1, data, loop: [0, 64], rate }] });
    const r = exportModSong(doc, 0), at = (row) => { const c = cellOf(r.bytes, 0, row, 0); return c.fx.toString(16) + c.arg.toString(16).padStart(2, "0"); };
    return { cells: [1, 2, 3, 4, 9, 10].map(at), moved: r.warnings.some((w) => w.code === "resampled") };
  };
  // Middle C at 8363 Hz: a module's period is Taud's.
  assert.deepEqual(run(0, 8363), { cells: ["106", "106", "e28", "209", "449", "305"], moved: false });
  // Two octaves up, moved down one: periods an octave long, twice as many. A
  // fine slide of 16 has no E2x, and goes over the row (15, and 1 to the next).
  assert.deepEqual(run(24, 8363).cells.slice(0, 4), ["10c", "10c", "203", "212"]);
  // The same C from a sample of four times the rate, moved down one: half, and
  // the half period a tick that 9 leaves is made good, not lost.
  const high = run(0, 33452);
  assert.equal(high.moved, true);
  assert.deepEqual(high.cells.slice(0, 3), ["103", "103", "e24"]);
  assert.deepEqual(high.cells.slice(4), ["445", "302"], "the vibrato and the glide alike");
});

test("a glide is written on every row it goes on over, and finished later where one had no room", () => {
  const G = 0x10;
  const doc = project({ patterns: { 0: { 0: { note: C4, inst: 1 }, 1: { note: note(11), fx: G, arg: 0x0040 },
    3: { fx: 0x0d, arg: 0x0100 }, 4: { vol: [0, 40] }, 5: { fx: G, arg: 0x0080 } } }, cues: [[0]], instruments: [inst1] });
  const r = exportModSong(doc, 0), at = (row) => { const o = 1084 + row * 16; return [r.bytes[o + 2] & 15, r.bytes[o + 3]]; };
  const letters = Array.from({ length: 14 }, (_, row) => at(row)[0]);
  assert.deepEqual(letters.slice(0, 9), [0, 3, 3, 5, 0xc, 3, 3, 3, 3]);
  assert.ok(letters.slice(9).includes(0), "and stops");
  assert.ok(at(5)[1] > at(1)[1], "faster from the second G on");
  assert.equal(r.warnings.find((w) => w.code === "glide"), undefined, "the volume's row was made good");
});

test("instrument numbers that wait for the loop's end are a MOD's own", () => {
  const Z = 0x23, second = { ...inst1, slot: 2 };
  const doc = project({ patterns: { 0: { 0: { note: C4, inst: 1, fx: Z, arg: 0xd111 }, 2: { inst: 2 }, 4: { inst: 1, fx: 0x0d, arg: 0x0100 } } }, cues: [[0]], instruments: [inst1, second] });
  doc.upgradeToWideCells();
  const r = exportModSong(doc, 0), at = (row) => { const o = 1084 + row * 16; return [((r.bytes[o] & 15) << 8) | r.bytes[o + 1], (r.bytes[o] & 0xf0) | (r.bytes[o + 2] >> 4), r.bytes[o + 2] & 15, r.bytes[o + 3]]; };
  assert.deepEqual([at(2), at(4)], [[0, 2, 0, 0], [0, 1, 0xa, 1]]);
  assert.deepEqual(codes(r.warnings), []);
});

test("a paused glide is a 3xx that stops, and the note after it a new one", () => {
  const G = 0x10, Z = 0x23;
  const doc = project({ patterns: { 0: { 0: { note: C4, inst: 1 }, 1: { note: note(11), fx: G, arg: 0x0040 }, 3: { fx: Z, arg: 0xd000 },
    6: { fx: G, arg: 0x0040 }, 7: { fx: Z, arg: 0xd000 }, 9: { note: note(1), fx: G, arg: 0x0040 } } }, cues: [[0]], instruments: [inst1] });
  doc.upgradeToWideCells();
  const r = exportModSong(doc, 0), at = (row) => { const o = 1084 + row * 16; return [((r.bytes[o] & 15) << 8) | r.bytes[o + 1], r.bytes[o + 2] & 15]; };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((row) => at(row)[1]), [3, 3, 0, 0, 0, 3, 0, 0, 3]);
  assert.ok(at(9)[0] > at(1)[0], "its own period");
  assert.deepEqual(codes(r.warnings), ["rounded"], "the speeds, to whole periods; nothing is lost");
});

test("an OPL instrument is bounced into a looped sample at the engine's level", () => {
  const doc = project({
    patterns: { 0: { 0: { note: C4, inst: 1 }, 16: { note: note(4) } } },
    cues: [[0]], tuning: [0x5c00, 440],
  });
  doc.undo = new UndoStack(doc);
  const plan = planCreateOpl(doc, defaultOplRecord(), "Organ");
  doc.undo.apply(importBankOp(plan));
  assert.equal(plan.metaSlot, 1);
  const r = exportModSong(doc, 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings.find((w) => w.code === "bounced").args, { names: "Organ" });
  const dv = new DataView(r.bytes.buffer);
  const len = dv.getUint16(42) * 2;
  const loopLen = dv.getUint16(48) * 2;
  assert.ok(len > 10000, `a held note, not a click (${len} bytes)`);
  assert.ok(loopLen > 2 && dv.getUint16(46) * 2 + loopLen <= len, "the default patch sustains: looped");
  const data = new Int8Array(r.bytes.buffer, r.bytes.length - len, len);
  const peak = data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak > 40, `audible (${peak})`);
  // Both notes are on the 12-tone grid, so they are table periods.
  assert.ok(PT_PERIODS.includes(cellOf(r.bytes, 0, 0, 0).period));
});

test("every song is its own module", () => {
  const doc = project({ patterns: { 0: { 0: { note: C4, inst: 1 } } }, cues: [[0]], instruments: [inst1] });
  doc.songs.push(doc.songs[0]);
  const all = exportModSongs(doc);
  assert.equal(all.length, 2);
  assert.ok(all.every((r) => r.bytes !== null));
  assert.equal(modFileName("song", 1, 2), "song-2.mod");
  assert.equal(modFileName("song", 0, 1), "song.mod");
});
