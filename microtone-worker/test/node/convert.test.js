// Conversion pipeline — the vendored *2taud.py converters running under the
// vendored Pyodide runtime, driven through the SAME convert-core the Web
// Worker uses. Slow (~1 s runtime boot + real conversions) but it proves the
// whole import path headlessly: tracker file in → parseable .taud out that
// the Document layer accepts.
//
// The MIDI test needs a soundfont: it uses GeneralUser-GS.sf2 from the repo
// root (32 MB, not committed) and auto-skips when absent — same pattern as
// the golden gate's local-only corpus songs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, BNKBANK_SOURCE, SF2TAUDIFY_SOURCE, converterFor,
  loadConverterRuntime, runConverter, buildArgv, taudifyArgv, progressOf,
} from "../../src/convert/convert-core.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { CUE_EMPTY, NUM_PATTERNS_MAX } from "../../core/format/taud-const.js";
import { tuningRatioOf } from "../../core/engine/tables.js";
import { TUNING_PRESETS, tuningPresetOf } from "../../src/doc/tuningpresets.js";
import { presetForNotation, surveyTuning } from "../../core/tuning/pitchtables.js";
import { Document, combineTpif, sampleSpans, isStereoSample } from "../../src/doc/document.js";
import { planImport, bankInventory } from "../../src/doc/bankmerge.js";
import { importBankOp } from "../../src/doc/ops.js";
import { UndoStack } from "../../src/doc/undo.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { SAMPLING_RATE } from "../../core/engine/constants.js";
import { patchIsStereo, patchVibratoInherits } from "../../core/engine/inst.js";
import {
  OPL_KIND_2OP, OPL_KIND_4OP, OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TOM, OPL_KIND_TC, OPL_KIND_HH,
} from "../../core/engine/opl.js";
import { unescapeName } from "../../core/format/names.js";
import { IMS_BANK, IMS_SONG, IMS_SONG_12RPB, IMS_EVENTS, JOHAB_TITLE, makeIms, makeBnk, LOUD_OP } from "../fixtures/ims.js";
import { SOP_SONG, SOP_SONG_RHYTHM, SOP_SONG_4OP, SOP_SONG_16RPB, SOP_SONG_VIB,
         SOP_SONG_V02, SOP_BLIP, sopStray, makeSop, sopPair } from "../fixtures/sop.js";
import { cueInstructionWords } from "../../core/format/taud-parse.js";
import { Fft, hannWindow } from "../../src/audio/fft.js";
import { makeS3m, adlibPatch, SINE_PATCH, SQUARE } from "../fixtures/s3m.js";
import { makeIt } from "../fixtures/it.js";
import { exportItSong } from "../../src/convert/itexport.js";
import {
  parseLoopsSection, loopsGuard, ILUP_RECORD, LOOP_FORWARD, LOOP_PINGPONG, PHASE_HELD, PHASE_RELEASED,
} from "../../core/format/loops-section.js";
import { renderSong } from "../../core/audio/offline-render.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const importDir = root + "test/corpus/import/";
const sf2Path = root + "GeneralUser-GS.sf2";

const sources = {};
for (const name of CONVERTER_SOURCES) {
  sources[name] = await readFile(root + "vendor/converters/" + name);
}
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
sources[BNKBANK_SOURCE] = await readFile(root + "src/convert/" + BNKBANK_SOURCE);
const py = await loadConverterRuntime({
  loadPyodide,
  indexURL: root + "vendor/pyodide/",
  sources,
});

/** Row `r` of a format-3 pattern (16-byte cells, §5.5): the word and the fine
 *  pitch, the columns' selectors and values, both effects. */
function wideCell(pat, r) {
  const o = r * 16;
  const word = pat[o] | (pat[o + 1] << 8);
  return {
    word, note: word >= 0x20 ? word + (pat[o + 13] >> 4) / 16 : word,
    inst: pat[o + 2],
    volSel: (pat[o + 8] >> 4) & 7, vol: pat[o + 3],
    panSel: pat[o + 8] & 0xf, az: pat[o + 4] | ((pat[o + 8] >> 7) << 8), el: (pat[o + 9] << 24) >> 24,
    op: pat[o + 5], arg: pat[o + 6] | (pat[o + 7] << 8),
    op2: pat[o + 10], arg2: pat[o + 11] | (pat[o + 12] << 8),
  };
}

function convert(fileName, opts = {}) {
  const conv = converterFor(fileName);
  const inPath = "/in." + fileName.toLowerCase().split(".").pop();
  const inputs = [{ path: inPath,
                    bytes: opts.bytes ?? readFileSync(importDir + fileName) }];
  if (conv.isMidi) inputs.push({ path: "/sf.sf2", bytes: readFileSync(sf2Path) });
  const bankPaths = (opts.banks ?? []).map((b, i) => `/bank${i}.bnk`);
  bankPaths.forEach((path, i) => inputs.push({ path, bytes: opts.banks[i] }));
  return runConverter(py, {
    script: conv.script,
    argv: buildArgv({
      isMidi: conv.isMidi, needsBank: conv.needsBank, inPath, sf2Path: "/sf.sf2",
      bankPaths, outPath: "/out.taud",
      rpb: opts.rpb ?? null, trimPatches: opts.trimPatches === true,
      keepDuplicatePatterns: opts.keepDuplicatePatterns === true,
      realign: opts.realign ?? null,
      quantise: opts.quantise ?? null,
      quantiseStrength: opts.quantiseStrength ?? 100,
    }),
    inputs,
    output: "/out.taud",
    onLog: () => {},
  });
}

test("converterFor maps extensions", () => {
  assert.equal(converterFor("song.XM").script, "xm2taud.py");
  assert.equal(converterFor("a.b.mod").script, "mod2taud.py");
  assert.ok(converterFor("x.MID").isMidi);
  assert.equal(converterFor("song.taud"), null);
  assert.equal(converterFor("noext"), null);
});

test("buildArgv pins MIDI rows-per-beat only when requested (item 62)", () => {
  const midi = (rpb) => buildArgv({ isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud", rpb });
  // auto (null / omitted / "auto") → no --rpb, converter picks the grid
  assert.deepEqual(midi(null), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(midi("auto"), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  // pinned value → --rpb N appended (string, matching the argparse choices)
  assert.deepEqual(midi(8), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8"]);
  assert.deepEqual(midi("16"), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "16"]);
  // rpb is MIDI-only — tracker argv never carries it
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.xm", outPath: "/out.taud", rpb: 8 }),
    ["/in.xm", "/out.taud", "-v", "--warnings"]);
});

test("buildArgv opts IN to stereo samples only when asked (item 90.1)", () => {
  const base = { isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" };
  assert.deepEqual(buildArgv(base), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, stereoSamples: false }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, stereoSamples: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--stereo-samples"]);
  // Stacks with the other MIDI options, in argparse-safe order.
  assert.deepEqual(buildArgv({ ...base, rpb: 8, trimPatches: true, stereoSamples: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8", "--trim-unused-patches", "--stereo-samples"]);
  // Tracker argv never carries it — it is a SoundFont concern.
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.it", outPath: "/out.taud", stereoSamples: true }),
    ["/in.it", "/out.taud", "-v", "--warnings"]);
});

test("buildArgv opts IN to patch trimming only when asked (item 75)", () => {
  const base = { isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" };
  // Default: NO flag — the converter keeps each preset's full zone map and the
  // editor's Housekeeping decides what to drop.
  assert.deepEqual(buildArgv(base), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, trimPatches: false }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, trimPatches: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--trim-unused-patches"]);
  // Composes with --rpb, and stays MIDI-only.
  assert.deepEqual(buildArgv({ ...base, rpb: 8, trimPatches: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8", "--trim-unused-patches"]);
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.xm", outPath: "/out.taud", trimPatches: true }),
    ["/in.xm", "/out.taud", "-v", "--warnings"]);
});

test("buildArgv opts IN to keeping duplicate patterns only when asked", () => {
  const base = { isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" };
  // Default: NO flag — the converter pools byte-identical patterns.
  assert.deepEqual(buildArgv(base), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, keepDuplicatePatterns: false }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, keepDuplicatePatterns: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--no-dedup-patterns"]);
  // Stacks with the other MIDI options, in argparse-safe order.
  assert.deepEqual(buildArgv({ ...base, rpb: 8, trimPatches: true, stereoSamples: true,
                               keepDuplicatePatterns: true }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8", "--trim-unused-patches",
     "--stereo-samples", "--no-dedup-patterns"]);
  // Pattern pooling is a MIDI-converter concern — tracker argv never carries it.
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud",
                               keepDuplicatePatterns: true }),
    ["/in.mod", "/out.taud", "-v", "--warnings"]);
});

test("buildArgv opts IN to quantisation only when asked (item 168)", () => {
  const base = { isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" };
  // Default: NO flag — the performance's own timing is what gets converted.
  assert.deepEqual(buildArgv(base), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, quantise: null }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, quantise: "off" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, quantise: "auto" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--quantise", "auto"]);
  assert.deepEqual(buildArgv({ ...base, quantise: "row" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--quantise", "row"]);
  assert.deepEqual(buildArgv({ ...base, quantise: 16 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--quantise", "16"]);
  // Full strength is the converter's own default, so it is never spelled out.
  assert.deepEqual(buildArgv({ ...base, quantise: 8, quantiseStrength: 100 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--quantise", "8"]);
  assert.deepEqual(buildArgv({ ...base, quantise: 8, quantiseStrength: 50 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--quantise", "8", "--quantise-strength", "50"]);
  // A strength with no grid is not a request to quantise.
  assert.deepEqual(buildArgv({ ...base, quantiseStrength: 50 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  // Stacks with the other MIDI options, in argparse-safe order.
  assert.deepEqual(buildArgv({ ...base, rpb: 8, trimPatches: true, stereoSamples: true,
                               keepDuplicatePatterns: true, quantise: "auto" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8", "--trim-unused-patches",
     "--stereo-samples", "--no-dedup-patterns", "--quantise", "auto"]);
  // Timing quantisation is a MIDI concern — tracker argv never carries it.
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud",
                               quantise: "auto" }),
    ["/in.mod", "/out.taud", "-v", "--warnings"]);
});

test("buildArgv opts IN to tempo realignment only when asked (item 183)", () => {
  const base = { isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" };
  // Default: NO flag — the file's own declared tempo is believed.
  assert.deepEqual(buildArgv(base), ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, realign: null }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, realign: "off" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings"]);
  assert.deepEqual(buildArgv({ ...base, realign: "auto" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--realign-tempo", "auto"]);
  // A punched-in tempo goes through as the number it is, fractions included.
  assert.deepEqual(buildArgv({ ...base, realign: 81 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--realign-tempo", "81"]);
  assert.deepEqual(buildArgv({ ...base, realign: 83.5 }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--realign-tempo", "83.5"]);
  // Realignment precedes quantisation on the command line as in the pipeline:
  // the grid has to be right before anything is snapped onto it.
  assert.deepEqual(buildArgv({ ...base, rpb: 8, trimPatches: true, stereoSamples: true,
                               keepDuplicatePatterns: true, realign: "auto", quantise: "row" }),
    ["/in.mid", "/sf.sf2", "/out.taud", "-v", "--warnings", "--rpb", "8", "--trim-unused-patches",
     "--stereo-samples", "--no-dedup-patterns", "--realign-tempo", "auto",
     "--quantise", "row"]);
  // A tempo map is a MIDI concern — tracker argv never carries it.
  assert.deepEqual(buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud",
                               realign: "auto" }),
    ["/in.mod", "/out.taud", "-v", "--warnings"]);
});

/** Drive midi2taud\'s tempo-realignment entry points on a synthetic event list.
 *  These need neither a soundfont nor a MIDI file: the functions under test take
 *  the (division, merged) pair parse_midi produces, and building one by hand is
 *  what makes the grid under test visible in the test itself. `body` runs with
 *  `M` bound to the module and must leave its result in `out`; stderr (where the
 *  converter puts the decision it made) comes back alongside it. */
function realignProbe(body) {
  const src = `
import contextlib, io, json, sys
sys.path.insert(0, "/converters")
import midi2taud as M

def events(tpq, bpm, onsets, tempo=True):
    """(division, merged) for note-ons at \`onsets\`, each a tenth of a beat long."""
    merged = []
    seq = 0
    if tempo:
        merged.append((0, seq, ('tempo', float(bpm)))); seq += 1
    for t in onsets:
        merged.append((t, seq, ('on', 0, 60, 100))); seq += 1
        merged.append((t + 10, seq, ('off', 0, 60))); seq += 1
    merged.sort(key=lambda e: (e[0], e[1]))
    return ('ppq', tpq), merged

_err = io.StringIO()
with contextlib.redirect_stderr(_err):
${body.split("\n").map((l) => "    " + l).join("\n")}
json.dumps({"out": out, "stderr": _err.getvalue()})
`;
  return JSON.parse(py.runPython(src));
}

/** A minimal 4-lane "M.K." module: one pattern, one note per row, each a
 *  period straight out of ProTracker's table. Synthesised rather than shipped
 *  as a corpus binary so the periods under test are visible right here. */
function makeMod(periods, effects = {}) {
  const N_SAMPLES = 31, CH = 4, SAMPLE_WORDS = 8;
  const head = 20 + N_SAMPLES * 30 + 1 + 1 + 128 + 4;
  const buf = new Uint8Array(head + 1024 + SAMPLE_WORDS * 2);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i); };
  put(0, "pt-grid probe");
  const s1 = 20;                       // sample 1's 30-byte header
  put(s1, "probe");
  buf[s1 + 23] = SAMPLE_WORDS;         // length in words (big-endian)
  buf[s1 + 25] = 64;                   // volume; finetune 0, loop len 1 = none
  buf[s1 + 29] = 1;
  const o = 20 + N_SAMPLES * 30;
  buf[o] = 1;                          // one order, and it plays pattern 0
  buf[o + 1] = 127;                    // restart
  put(o + 2 + 128, "M.K.");
  periods.forEach((period, row) => {
    const c = head + row * CH * 4;      // lane 0 of this row
    buf[c] = (period >> 8) & 0x0f;      // sample hi nibble 0 | period hi
    buf[c + 1] = period & 0xff;
    const [fx, arg] = effects[row] ?? [0, 0];
    buf[c + 2] = (1 << 4) | fx;         // sample 1 lo nibble, effect
    buf[c + 3] = arg;
  });
  return buf;
}

test("mod2taud turns EC0 into a volume of 0, since S $C0 is ScreamTracker's no-op", () => {
  // ProTracker's EC0 is silent from the first tick (mt_NoteCut), and a note
  // that follows without a sample number stays silent: the lane's volume is 0.
  // ECx for x > 0 stays the note cut it always was.
  const out = runConverter(py, {
    script: "mod2taud.py",
    argv: buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud" }),
    inputs: [{ path: "/in.mod", bytes: makeMod([428, 428, 428], { 0: [0xE, 0xC0], 2: [0xE, 0xC3] }) }],
    output: "/out.taud",
    onLog: () => {},
  });
  const [c0, , c2] = laneCells(parseTaud(out), 0);
  const SEL_SET = 0, SEL_FINE = 3;       // the column's selector (byte 8 of the wide cell)
  assert.equal(c0.op, 0, "EC0 must not leave an S command the engine ignores");
  assert.equal(c0.volSel, SEL_SET, "EC0 is the volume column's SET");
  assert.equal(c0.vol, 0, "to 0");
  assert.equal(c2.volSel, SEL_FINE, "ECx for x > 0 leaves the volume column alone");
  assert.equal(c2.op, 0x1c, "ECx stays S $Cx00");  // TOP_S
  assert.equal(c2.arg, 0xC300);
});

/** A one-lane "M.K." module of several patterns: `patterns` holds
 *  { row: [period, effect, arg] } for lane 0, every note on sample 1, whose
 *  default volume is `volume`. */
function makeModPatterns(patterns, orders, { volume = 64 } = {}) {
  const head = 20 + 31 * 30 + 1 + 1 + 128 + 4;
  const buf = new Uint8Array(head + patterns.length * 1024 + 16);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i); };
  put(20, "probe");
  buf[20 + 23] = 8;                    // 8 words
  buf[20 + 25] = volume;
  buf[20 + 29] = 1;
  for (let i = 1; i < 31; i++) buf[20 + i * 30 + 29] = 1;
  const o = 20 + 31 * 30;
  buf[o] = orders.length;
  buf[o + 1] = 127;
  orders.forEach((p, i) => { buf[o + 2 + i] = p; });
  put(o + 2 + 128, "M.K.");
  patterns.forEach((cells, p) => {
    for (const [row, [period, fx, arg]] of Object.entries(cells)) {
      const c = head + p * 1024 + Number(row) * 16;
      buf[c] = (period >> 8) & 0x0f;
      buf[c + 1] = period & 0xff;
      buf[c + 2] = (period ? 1 << 4 : 0) | fx;
      buf[c + 3] = arg;
    }
  });
  return buf;
}

const modToTaud = (bytes) => parseTaud(runConverter(py, {
  script: "mod2taud.py",
  argv: buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud" }),
  inputs: [{ path: "/in.mod", bytes }],
  output: "/out.taud",
  onLog: () => {},
}));

test("mod2taud reads Axy, 5xy and 6xy as ProTracker does: up wins, and $F is a speed", () => {
  // ProTracker slides UP by x whenever x is set, else down by y, and an $F
  // nibble is a speed of 15 — fine slides are EAx / EBx. Taud's D reads
  // Impulse Tracker's way (D $Fx00 and D $xF00 are fine slides, both nibbles
  // slide neither way, and a slide by 15 acts on the first tick as well), so
  // only the acting nibble crosses, and one by 15 goes to the volume column.
  const SEL_UP = 1, SEL_DOWN = 2, SEL_FINE = 3, TOP_D = 0x0d, TOP_L = 0x15;
  const cells = laneCells(modToTaud(makeModPatterns([{
    0: [428, 0xa, 0xf0], 1: [0, 0xa, 0xf3], 2: [0, 0xa, 0x3f], 3: [0, 0xa, 0x35],
    4: [0, 0xa, 0x0f], 5: [0, 0xa, 0x04], 6: [0, 0x5, 0x35], 7: [0, 0x6, 0xf2],
  }], [0])), 0);
  for (const r of [0, 1]) {
    assert.equal(cells[r].op, 0, `A${r ? "F3" : "F0"} leaves the effect slot empty`);
    assert.deepEqual([cells[r].volSel, cells[r].vol], [SEL_UP, 60], "and slides up 15 per tick (×4 on 0…255)");
  }
  assert.deepEqual([cells[2].op, cells[2].arg], [TOP_D, 0x3000], "A3F slides up 3, not a fine slide");
  assert.deepEqual([cells[3].op, cells[3].arg], [TOP_D, 0x3000], "A35 slides up 3, not nothing");
  assert.deepEqual([cells[4].op, cells[4].volSel, cells[4].vol], [0, SEL_DOWN, 60],
    "A0F slides down 15, in the column too: D's slide by 15 acts on the first tick");
  assert.deepEqual([cells[5].op, cells[5].arg], [TOP_D, 0x0400]);
  assert.deepEqual([cells[6].op, cells[6].arg], [TOP_L, 0x3000], "535: up 3, where L would let down win");
  assert.notEqual(cells[7].op, 0x14, "6F2: up 15, which K would take on the first tick too");
  assert.deepEqual([cells[7].volSel, cells[7].vol], [SEL_UP, 60]);
  assert.equal(cells[2].volSel, SEL_FINE, "the volume column stays empty beside a D");
});

test("a module is tuned as its own tracker plays it, by a tuning the Project tab names", () => {
  // A sample at 8363 Hz, on the note that plays it at its own rate: 8363 Hz in
  // FastTracker 2 and Impulse Tracker, 14317056 / 1712 in ScreamTracker 3, and
  // the PAL Amiga's clock over 428 in ProTracker. Each was measured on a held
  // note recorded in the program itself, to 0.05 cents (ScreamTracker's to its
  // card's own steps). Before 5.5.0 all of them came out 1.87 cents flat.
  const cell = { row: 0, ch: 0, note: 60, smp: 1 };
  const docs = {
    "proj.tunePtPal": [modToTaud(makeModPatterns([{ 0: [428, 0, 0] }], [0])), 3546895 / 428],
    "proj.tuneSt3": [parseTaud(convert("t.s3m", { bytes: makeS3m({ channels: [0], instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }], patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }]] }) })), 14317056 / 1712],
    "proj.tuneFt2It": [parseTaud(convert("t.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], patterns: [[cell]] }) })), 8363],
  };
  docs.xm = [xmOf({ "0:0": [49, 1, 0, 0, 0] }), 8363];
  for (const [name, [doc, rate]] of Object.entries(docs)) {
    const { tuningBaseNote: base, tuningFreq: freq } = doc.songs[0];
    assert.equal(TUNING_PRESETS[tuningPresetOf(base, freq)]?.key, name === "xm" ? "proj.tuneFt2It" : name, `${name}: ${freq} Hz`);
    const eng = new TaudEngine(48000);
    loadIntoEngine(eng, doc, 0);
    eng.play(0);
    eng.renderFrames(0, 64, new Uint8Array(128));
    const heard = eng.playheads[0].trackerState.voices[0].playbackRate * 48000;
    assert.ok(Math.abs(1200 * Math.log2(heard / rate)) < 0.03, `${name}: read at ${heard} Hz, not ${rate}`);
  }
});

test("mod2taud: a volume slide on a delayed row takes ProTracker's steps, 5 + 6 at speed 6", () => {
  // The delay is the row's own channel's in ProTracker's single effect column,
  // so it stands on another channel here.
  const mod = makeModPatterns([{ 0: [428, 0xa, 0x04], 1: [0, 0xe, 0xa2] }], [0]);
  const delay = mod.length > 1084 ? 1084 : 0;
  for (const row of [0, 1]) { mod[delay + row * 16 + 4 + 2] = 0x0e; mod[delay + row * 16 + 4 + 3] = 0xe1; }
  const cells = laneCells(modToTaud(mod), 0);
  assert.deepEqual([cells[0].op, cells[0].volSel, cells[0].vol], [0, 2, 18], "11 steps of 16 in 10 ticks: 17.6");
  assert.deepEqual([cells[1].op, cells[1].arg], [0x0d, 0x2f00], "EA2 on every repeat: the column's fine slide acts once");
});

test("mod2taud gives a sample of volume 0 a default note volume that is silent", () => {
  // Default Note Volume 0 means "not stated" — full volume — so a silent
  // sample needs 1, which rounds to note volume 0.
  const doc = new Document(modToTaud(makeModPatterns([{ 0: [428, 0, 0] }], [0], { volume: 0 })));
  assert.equal(doc.instruments[1].defaultNoteVolume, 1);
  const loud = new Document(modToTaud(makeModPatterns([{ 0: [428, 0, 0] }], [0], { volume: 64 })));
  assert.equal(loud.instruments[1].defaultNoteVolume, 255);
});

test("mod2taud resolves a shared pattern's recalls in each place it is played", () => {
  // Pattern 2's `400` follows 482 at its first order and 484 at its second;
  // each must recall the vibrato played just before it there, as ProTracker
  // does, rather than both taking the first visit's.
  const TOP_H = 0x11;
  const cells = laneCells(modToTaud(makeModPatterns([
    { 0: [428, 0x4, 0x82] }, { 0: [428, 0x4, 0x84] }, { 0: [0, 0x4, 0x00] },
  ], [0, 2, 1, 2])), 0);
  // Speed 8 × 17 × 5/6: ProTracker's vibrato rests on a row's first tick.
  // Depth 2 is 4 periods to each side, at 428 16 cents.
  assert.deepEqual([cells[64].op, cells[64].arg], [TOP_H, 0x711c], "after 482");
  assert.deepEqual([cells[192].op, cells[192].arg], [TOP_H, 0x7137], "after 484");
});

/** A "M.K." module of whole cells: `patterns` holds { "row:ch": [period,
 *  sample, effect, arg] }, `samples` [{length, volume, finetune, loop: [start,
 *  length]}] in bytes. */
function makePtMod(patterns, samples, orders = patterns.map((_, i) => i)) {
  const head = 1084, sizes = samples.reduce((n, x) => n + x.length, 0);
  const buf = new Uint8Array(head + patterns.length * 1024 + sizes);
  const dv = new DataView(buf.buffer);
  for (let i = 0; i < 31; i++) {
    const o = 20 + i * 30, x = samples[i];
    if (!x) { dv.setUint16(o + 28, 1); continue; }
    dv.setUint16(o + 22, x.length / 2);
    buf[o + 24] = (x.finetune ?? 0) & 15;
    buf[o + 25] = x.volume ?? 64;
    dv.setUint16(o + 26, (x.loop?.[0] ?? 0) / 2);
    dv.setUint16(o + 28, (x.loop?.[1] ?? 2) / 2);
  }
  buf[950] = orders.length;
  buf[951] = 127;
  orders.forEach((p, i) => { buf[952 + i] = p; });
  [..."M.K."].forEach((ch, i) => { buf[1080 + i] = ch.charCodeAt(0); });
  patterns.forEach((cells, p) => {
    for (const [at, [period, smp, fx, arg]] of Object.entries(cells)) {
      const [row, ch] = at.split(":").map(Number);
      const c = head + p * 1024 + (row * 4 + ch) * 4;
      buf.set([(smp & 0xf0) | (period >> 8), period & 255, ((smp & 15) << 4) | fx, arg], c);
    }
  });
  for (let i = head + patterns.length * 1024, k = 0; i < buf.length; i++, k++) buf[i] = k & 32 ? 80 : 176;
  return buf;
}
const LOOPED = { length: 256, loop: [0, 256] };
/** A pitch in note-word units, its sixteenths included. */
const pitchOf = (cell) => cell.note + (cell.fine ?? 0) / 16;
const cents = (from, to) => ((to - from) * 1200) / 4096;
const periodCents = (from, to) => 1200 * Math.log2(from / to);
/** One lane's cells, the two effect slots as `fx` [[op, arg], …]. */
function ptCells(doc, lane = 0) {
  const song = doc.songs[0], out = [];
  for (const cue of song.cues) {
    const pat = song.patterns[cue[lane] & 0x7fff];
    for (let r = 0; r < 64; r++) {
      const b = pat.subarray(r * 16, r * 16 + 16);
      const fx = [[b[5], b[6] | (b[7] << 8)], [b[10], b[11] | (b[12] << 8)]].filter(([op]) => op !== 0);
      out.push({ note: b[0] | (b[1] << 8), fine: b[13] >> 4, inst: b[2], vol: b[3], volSel: (b[8] >> 4) & 7, fx });
    }
  }
  return out;
}
const G = 0x10, H = 0x11, J = 0x13, O = 0x18, Q = 0x1a, S = 0x1c, COLON = 0xba, CUT = 2;

test("mod2taud: 3xx covers the periods it covers in ProTracker, wherever it is played", () => {
  // Eight periods a tick is 32 cents at C-2 and 65 an octave up; Taud's G
  // counts in pitch, so one argument cannot serve both.
  const run = (from, to) => ptCells(modToTaud(makePtMod([{
    "0:0": [from, 1, 0, 0], "1:0": [to, 0, 3, 8], "2:0": [0, 0, 3, 0], "3:0": [0, 0, 3, 0] }], [LOOPED])));
  for (const [from, to] of [[428, 214], [214, 113]]) {
    const cells = run(from, to);
    const [op, arg] = cells[1].fx[0];
    assert.equal(op, G);
    assert.ok(Math.abs(cents(0, arg * 5) - periodCents(from, from - 40)) < 3, `${from}: ${cents(0, arg * 5)} cents in the row`);
  }
});

test("a quick glide keeps the tracker's own steps: a leap, and what was left of it", () => {
  // An octave at speed C0, 192 of its 214 periods in the first tick: 1030 cents and 170, where
  // two of 600 were a swoop (2nd_pm.s3m; ST3.EXE 3.21 recorded, 2026-12-26). There on the same tick.
  const amiga = makeXmSong([{ rows: 16, "0:0": [49, 1, 0, 0, 0], "1:0": [61, 0, 0, 3, 0xc0] }]);
  amiga[74] = 0;
  const songs = {
    mod: modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "1:0": [214, 0, 3, 0xc0] }], [LOOPED])),
    s3m: s3mDoc({ 0: NOTE, 1: { note: 0x50, cmd: "G", info: 0xc0 } }),
    it: parseTaud(convert("leap.it", { bytes: makeIt({ channels: 1, linear: false, samples: [IT_SMP],
      patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 1, ch: 0, note: 72, cmd: 7, info: 0xc0 }]] }) })),
    xm: parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: amiga }], output: "/out.taud", onLog: () => {} })),
  };
  for (const [name, doc] of Object.entries(songs)) {
    const [op, arg] = ptCells(doc)[1].fx[0];
    assert.equal(op, G, name);
    assert.ok(Math.abs(cents(0, arg) - periodCents(428, 236)) < 1, `${name}: a first step of ${cents(0, arg).toFixed(1)} cents`);
  }
  // Three steps and more: the nearest to the tracker's that is there no sooner and no later.
  const three = ptCells(modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "1:0": [214, 0, 3, 80] }], [LOOPED])))[1].fx[0][1];
  assert.ok(three * 3 >= 4096 && three * 2 < 4096, `$${three.toString(16)} is there on the third tick`);
});

test("mod2taud: a glide left unfinished stops where ProTracker leaves it", () => {
  // Taud's G runs on to its target through rows without the command.
  const cells = ptCells(modToTaud(makePtMod([{
    "0:0": [428, 1, 0, 0], "1:0": [214, 0, 3, 4], "8:0": [0, 0, 3, 0] }], [LOOPED])));
  assert.equal(cells[1].note, 0x6000, "the note as written");
  assert.deepEqual([cells[2].fx, cells[9].fx], [[[0x23, 0xd000]], [[0x23, 0xd000]]], "Z $D000 where ProTracker's rests");
  assert.equal(cells[8].note, 0, "and 300 goes on from there");
  assert.ok(Math.abs(cents(0, cells[1].fx[0][1] * 5) - periodCents(428, 408)) < 3 && Math.abs(cents(0, cells[8].fx[0][1] * 5) - periodCents(408, 388)) < 3);
  // A row that holds its own note back holds a pause back too: the nearer note there.
  const late = ptCells(modToTaud(makePtMod([{
    "0:0": [428, 1, 0, 0], "1:0": [214, 0, 3, 4], "2:0": [428, 1, 0xe, 0xd2], "8:0": [0, 0, 3, 0] }], [LOOPED])));
  assert.ok(Math.abs(cents(late[0].note, pitchOf(late[1])) - periodCents(428, 408)) < 3, "the target is the row's end");
  // …but a note struck next ends it anyway, and the cell keeps the note.
  const kept = ptCells(modToTaud(makePtMod([{
    "0:0": [428, 1, 0, 0], "1:0": [214, 0, 3, 4], "2:0": [428, 1, 0, 0] }], [LOOPED])));
  assert.equal(kept[1].note, 0x6000);
});

test("mod2taud: vibrato by its period, an arpeggio in whole semitones, E5x from its own zero", () => {
  const cells = ptCells(modToTaud(makePtMod([{
    "0:0": [856, 1, 4, 0x4f], "1:0": [214, 1, 4, 0x4f], "2:0": [428, 1, 0, 0x37],
    "3:0": [428, 1, 0xe, 0x53], "4:0": [428, 1, 0xe, 0x50], "5:0": [428, 1, 0xe, 0x5f],
    "6:0": [428, 1, 4, 0x44] }], [LOOPED])));
  const wave = (r) => cells[r].fx.find(([op]) => op === S)[1];
  const depth = (r) => cells[r].fx.find(([op]) => op === H)[1] & 0xff;
  assert.equal(depth(0), 104, "30 periods to each side of 856");
  assert.equal(depth(1), 104, "…are four times as many cents at 214: a wide vibrato's 104");
  assert.deepEqual([0, 1, 6].map(wave), [0x3080, 0x30c0, 0x3080], "said by the S $3x beside it, and taken back");
  assert.deepEqual(cells[2].fx, [[J, 1024], [COLON, 2389]], "3 and 7 semitones, to a third of a cent");
  assert.deepEqual(cells[3].fx, [[S, 0x2b00]], "E53 is +3: S $2x counts from 8");
  assert.deepEqual(cells[4].fx, [], "E50 is in tune, not a semitone flat");
  assert.deepEqual(cells[5].fx, [[S, 0x2700]], "E5F is −1");
});

/** Lane 0 as the engine plays it: [seconds, instrument, frames a second its sample runs at, note volume] whenever the instrument
 *  or whether it sounds changes, and how many notes were struck. */
function lanePlays(doc, seconds) {
  const eng = new TaudEngine(), out = new Uint8Array(64), got = [];
  loadIntoEngine(eng, doc);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const v = eng.playheads[0].trackerState.voices[0];
  let was = "";
  for (let i = 0; i < seconds * 6000; i++) {
    eng.renderFrames(0, 8, out);
    const now = [v.instrumentId, v.active && v.rampOutSamples === 0].join();
    if (now !== was) got.push([i * 8 / 48000, v.active && v.rampOutSamples === 0 ? v.instrumentId : 0, v.playbackRate * SAMPLING_RATE, v.noteVolume]);
    was = now;
  }
  return { got, notes: v.noteSerial - 0 };
}
const PLUMB = 0x23, AT_LOOP = 0xd111;

test("mod2taud: a lone sample number stands as written, and swaps the sample at the end of the loop playing", () => {
  // InstrSwapRetrigger / PTInstrSwap: 4 loops of 256 at 428 end 123.6 ms in, 3.6 into row 1; the new sample goes on from ITS loop.
  const looped = { length: 4096, loop: [2048, 2048], volume: 32 };
  const doc = modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "1:0": [0, 2, 0, 0], "4:0": [0, 3, 0, 0], "8:0": [0, 1, 0, 0] }], [LOOPED, looped, { length: 512 }]));
  const cells = ptCells(doc);
  assert.deepEqual(cells[0].fx, [[PLUMB, AT_LOOP]], "the lane's numbers wait from here on");
  assert.deepEqual([1, 4, 8].map((r) => [cells[r].note, cells[r].inst, cells[r].volSel, cells[r].fx.length]), [[0, 2, 3, 0], [0, 3, 3, 0], [0, 1, 3, 0]]);
  const { got } = lanePlays(doc, 1.1), RATE = 3546895 / 428;
  const ends = [0, 1024 / RATE, (1024 + 2048 * 2) / RATE, 0.96];      // row 4 is at 480 ms, and the second pass of 2048 ends at 618
  assert.deepEqual(got.map(([, inst]) => inst), [1, 2, 0, 1], "a sample without a loop is silence, and out of it the next comes at once");
  got.forEach(([t], i) => assert.ok(Math.abs(t - ends[i]) < 0.0005, `${i}: at ${t.toFixed(4)}, not ${ends[i].toFixed(4)}`));
  assert.deepEqual([got[1][3], got[3][3]], [128, 255], "each with the volume of its number");
});

test("mod2taud: a sample's swap leaves the row its commands, and the pitch where the period has it", () => {
  // changing_waves.mod: a number beside an arpeggio, which takes both slots.
  const looped = { length: 4096, loop: [2048, 2048], volume: 32, finetune: 4 };
  const cells = { "0:0": [428, 1, 0, 0], "1:0": [0, 2, 0, 0x37], "2:0": [0, 2, 0xa, 0x04], "4:0": [214, 0, 3, 8], "5:0": [0, 1, 3, 0], "6:0": [0, 0, 3, 0] };
  const doc = modToTaud(makePtMod([cells], [LOOPED, looped])), got = ptCells(doc);
  // The number's finetune is ProTracker's at once: 428 and its row 4, whose nearest notes 3 and 7 on are 350 and 278.
  assert.deepEqual(got[1].fx, [350, 278].map((p, i) => [[0x13, 0xba][i], Math.round(4096 * Math.log2(428 / p))]));
  assert.deepEqual([got[1].note, got[1].inst, got[2].inst, got[2].fx], [0, 2, 2, [[0x0d, 0x0400]]]);
  assert.deepEqual([got[4].fx[0][0], got[5].fx[0][0], got[5].inst], [0x10, 0x10, 1]);
  // Finetune 4 is half a semitone: the rate stands, and the lane's note does not.
  const eng = new TaudEngine(), out = new Uint8Array(4096), hz = {};
  loadIntoEngine(eng, doc);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const ts = eng.playheads[0].trackerState, v = ts.voices[0];
  for (let row = 0, last = 0, guard = 0; row < 8 && guard < 9000; guard++) {
    last = [v.playbackRate * SAMPLING_RATE, v.instrumentId];
    eng.renderFrames(0, 64, out);
    if (ts.rowIndex !== row) { hz[row] = last; row = ts.rowIndex; }
  }
  const at = { 0: [428, 1], 2: [428, 2], 3: [428, 2], 4: [388, 2], 5: [348, 2], 6: [308, 1] };        // the loop that ends in row 6
  for (const [row, [period, inst]] of Object.entries(at)) {
    assert.equal(hz[row][1], inst, `row ${row}`);
    assert.ok(Math.abs(cents(0, 4096 * Math.log2(hz[row][0] * period / 3546895))) < 6, `row ${row}: ${(3546895 / hz[row][0]).toFixed(1)}, not ${period}`);
  }
});

test("mod2taud: where a swap cannot wait by itself, the new sample is struck", () => {
  // No slot before it: an arpeggio on every row. The swap is then a note on the tick it falls on, as long as that is the first.
  const looped = { length: 4096, loop: [2048, 2048], volume: 32 };
  const full = Object.fromEntries(Array.from({ length: 64 }, (_, r) => [`${r}:0`, [r ? 0 : 428, r ? 0 : 1, 0, 0x37]]));
  const cells = ptCells(modToTaud(makePtMod([{ ...full, "3:0": [0, 2, 0, 0x37] }], [LOOPED, looped])));
  assert.ok(cells.every((c) => c.fx.every(([op]) => op !== PLUMB)));
  assert.equal(cells[3].note, 0x5000);
  assert.ok(cells[3].inst === 2 || cells[3].inst > 2);
  // PTSwapEmpty.mod: a note on an empty slot leaves a voice that nothing but a note brings back.
  const empty = ptCells(modToTaud(makePtMod([{ "0:0": [428, 3, 0, 0], "1:0": [0, 1, 0, 0] }], [LOOPED])));
  assert.deepEqual([empty[1].note, empty[1].inst], [0x5000, 1]);
  // A number for the sample that plays asks for nothing.
  assert.ok(ptCells(modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "1:0": [0, 1, 0, 0] }], [LOOPED]))).every((c) => !c.fx.length));
});

test("mod2taud: EDx past the row, E9x and 9xx as ProTracker has them", () => {
  const long = { length: 16384 };
  const cells = ptCells(modToTaud(makePtMod([{
    "0:0": [428, 1, 0xf, 3], "1:0": [339, 1, 0xe, 0xd5], "3:0": [0, 0, 0, 0],
    "8:0": [428, 1, 9, 0x10], "9:0": [428, 0, 0, 0], "10:0": [428, 1, 9, 0x7f],
    "12:0": [428, 1, 0xf, 6], "13:0": [428, 1, 0xe, 0x93], "14:0": [0, 0, 0xe, 0x90] }], [long])));
  assert.ok(!cells[1].fx.some(([op]) => op === S), "a delay the row never reaches strikes nothing");
  assert.equal(cells.slice(1, 4).filter((c) => c.note >= 0x20 && c.fx.some(([op]) => op === G)).length, 1,
    "and its period is taken up once, without a new attack");
  assert.deepEqual(cells[8].fx, [[O, 0x1000]]);
  assert.deepEqual(cells[9].fx, [[O, 0x2000]], "the offset was added twice, and a bare note keeps it");
  assert.deepEqual(cells[10].fx, [[O, 0x4000]], "past the end: the sample is over");
  assert.deepEqual(cells[13].fx, [[Q, 0x0300]]);
  assert.deepEqual(cells[14].fx, [], "E90 does nothing");
});

test("mod2taud: a tempo counts from the tick after the row that sets it", () => {
  // SetTempo writes the latch of a running CIA timer (ProTracker 2.3a's CIA
  // player): the row's first tick is still the old tempo's, the song's 125 BPM.
  const T = 0x1d, A = 0x0a;
  const run = (cells) => { const doc = modToTaud(makePtMod([cells], [LOOPED])); return [doc.songs[0].bpm, (r, l) => ptCells(doc, l)[r].fx]; };
  const [bpm, at] = run({ "0:0": [428, 1, 0xf, 0x60], "0:1": [428, 1, 0, 0], "2:2": [0, 0, 0xf, 0x80], "4:0": [0, 0, 0xf, 0x80] });
  assert.equal(bpm, 125, "not the first row's 96");
  assert.deepEqual(at(0, 0), [], "beside a note it would hold the note back:");
  assert.deepEqual(at(0, 2), [[S, 0xd100], [T, (0x60 - 25) << 8]], "it goes to a cell with nothing in it");
  assert.deepEqual(at(2, 2), [[S, 0xd100], [T, (0x80 - 25) << 8]], "its own, where that is free");
  assert.deepEqual(at(4, 0), [[T, (0x80 - 25) << 8]], "the tempo it already has changes nothing");
  const [, full] = run(Object.fromEntries([0, 1, 2, 3].map((c) => [`1:${c}`, [428, 1, c ? 0 : 0xf, c ? 0 : 0x60]])));
  assert.deepEqual(full(1, 0), [[T, (0x60 - 25) << 8]], "no free cell: on the row");
  // At one tick a row the next tick is the next row's, each time.
  const [, fast] = run({ "0:0": [428, 1, 0xf, 1], "1:0": [0, 0, 0xf, 0x60], "3:0": [0, 0, 0xf, 0x80], "4:0": [0, 0, 0xf, 0x60] });
  const rows = [0, 1, 2, 3, 4, 5, 6].map((r) => [0, 1, 2, 3].flatMap((l) => fast(r, l)).filter(([op]) => op === T).map(([, arg]) => (arg >> 8) + 25));
  assert.deepEqual(rows, [[], [], [0x60], [], [0x80], [0x60], []]);
  assert.ok(fast(0, 0).some(([op]) => op === A));
});

test("mod2taud lays a song out as played where its jumps are not Taud's", () => {
  // DelayBreak: a row delay beside a pattern break skips the target row.
  const doc = modToTaud(makePtMod([
    { "0:0": [428, 1, 0xd, 0], "0:1": [0, 0, 0xe, 0xe1] },
    { "0:0": [428, 1, 0, 0], "1:0": [339, 1, 0, 0] }], [LOOPED]));
  const target = ptCells(doc)[0].fx.find(([op]) => op === 0x0c);
  assert.deepEqual(target, [0x0c, 1]);
  // PatLoop-Break: Taud forgets a loop at every cue, ProTracker never.
  const loop = modToTaud(makePtMod([
    { "0:0": [428, 1, 0xe, 0x60], "1:0": [0, 0, 0xe, 0x61], "1:1": [0, 0, 0xd, 0] },
    { "0:0": [339, 1, 0xe, 0x61], "1:0": [285, 1, 0xf, 0] }], [LOOPED]));
  assert.ok(!loop.songs[0].patterns.some((p) => p.some((b, i) => i % 16 === 5 && (b === 0x0b || b === 0x0c)) &&
    loop.songs[0].cues.length === 2), "either the walks agree, or the commands are gone");
});

test("mod2taud keeps ProTracker's limits out of other trackers' modules", () => {
  // Six channels: FastTracker or later. A slide below 113 goes on there.
  const mod = makePtMod([{ "0:0": [120, 1, 0, 0], "1:0": [0, 0, 1, 4] }], [LOOPED]);
  const inside = ptCells(modToTaud(mod));
  assert.deepEqual([inside[1].fx.length, inside[1].fx[0][0]], [1, 0x10], "ProTracker stops at 113, on the second tick: a glide to there");
  assert.equal(Math.round(428 / 2 ** ((inside[1].note - 0x5000) / 4096)), 113);
  const off = makePtMod([{ "0:0": [120, 1, 0, 0], "1:0": [0, 0, 1, 4], "2:3": [57, 1, 0, 0] }], [LOOPED]);
  assert.deepEqual(ptCells(modToTaud(off))[1].fx, [[0x0f, 4]], "a note off its table: not ProTracker's");
});

/** A one-lane, 32-row XM with one looping 32-byte instrument, its cells given
 *  as { row: [note, inst, vol, effect, param] }: the shape of the .xm that
 *  the probes of EC0 used. */
const makeXm = (cells) => makeXmSong([Object.fromEntries(Object.entries(cells).map(([r, c]) => [`${r}:0`, c]))],
  { lanes: 1, rows: 32 });

/** An XM with that instrument: each pattern's cells as { "row:lane": […] }, its
 *  own `rows` (else the option's) its length. */
function makeXmSong(patterns, { lanes = 2, rows = 64, orders = patterns.map((_, i) => i), restart = 0 } = {}) {
  const out = [];
  const bytes = (...b) => out.push(...b);
  const text = (str, n) => { for (let i = 0; i < n; i++) out.push(i < str.length ? str.charCodeAt(i) : 0); };
  const u16 = (v) => bytes(v & 255, v >> 8);
  const u32 = (v) => { u16(v & 0xffff); u16(v >>> 16); };
  text("Extended Module: ", 17); text("probe", 20); bytes(0x1a); text("probe", 20); u16(0x0104);
  u32(276);
  // order length, restart, lanes, patterns, instruments, flags (linear), speed, tempo
  [orders.length, restart, lanes, patterns.length, 1, 1, 6, 125].forEach(u16);
  for (let i = 0; i < 256; i++) bytes(orders[i] ?? 0);
  for (const { rows: own = rows, ...cells } of patterns) {
    u32(9); bytes(0); u16(own); u16(own * lanes * 5);
    for (let r = 0; r < own; r++) for (let c = 0; c < lanes; c++) bytes(...(cells[`${r}:${c}`] ?? [0, 0, 0, 0, 0]));
  }
  const inst0 = out.length;
  u32(263); text("inst", 22); bytes(0); u16(1); u32(40);
  while (out.length < inst0 + 263) bytes(0);
  u32(32); u32(0); u32(32); bytes(64, 0, 1, 128, 0, 0); text("smp", 22);
  let prev = 0;
  for (let k = 0; k < 32; k++) { const v = k % 2 ? 100 : -100; bytes((v - prev) & 255); prev = v; }
  return Uint8Array.from(out);
}

test("xm2taud turns EC0 into a volume of 0, and it beats the volume column", () => {
  // FastTracker 2's EC0 is as silent as ProTracker's (cs:0EEB): from the
  // first sample of the row, and the lane stays at volume 0 until an instrument
  // number sets it again. The effect runs after the volume column, so a volume
  // typed beside it is the one that loses.
  const run = (cells) => laneCells(parseTaud(runConverter(py, {
    script: "xm2taud.py",
    argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes: makeXm(cells) }],
    output: "/out.taud",
    onLog: () => {},
  })), 0);
  const SEL_SET = 0, SEL_FINE = 3;
  const cells = run({ 0: [49, 1, 0, 0x0e, 0xc0], 1: [49, 1, 0x50, 0x0e, 0xc0], 2: [49, 1, 0, 0x0e, 0xc3] });
  assert.equal(cells[0].op, 0, "EC0 must not leave an S command the engine ignores");
  assert.equal(cells[0].volSel, SEL_SET);
  assert.equal(cells[0].vol, 0);
  assert.equal(cells[1].volSel, SEL_SET, "a volume-column 64 beside EC0 loses to it");
  assert.equal(cells[1].vol, 0);
  assert.equal(cells[2].volSel, SEL_FINE, "ECx for x > 0 leaves the volume column alone");
  assert.equal(cells[2].op, 0x1c, "and stays S $Cx00");
  assert.equal(cells[2].arg, 0xc300);
});

test("xm2taud reads Axy as FastTracker 2 does, and up-by-15 beside a volume column falls back to D", () => {
  const run = (cells) => laneCells(parseTaud(runConverter(py, {
    script: "xm2taud.py",
    argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes: makeXm(cells) }],
    output: "/out.taud",
    onLog: () => {},
  })), 0);
  const SEL_SET = 0, SEL_UP = 1, TOP_D = 0x0d;
  const cells = run({ 0: [49, 1, 0, 0x0a, 0xf0], 1: [0, 0, 0x30, 0x0a, 0xf0], 2: [0, 0, 0, 0x0a, 0x35] });
  assert.equal(cells[0].op, 0);
  assert.deepEqual([cells[0].volSel, cells[0].vol], [SEL_UP, 60], "AF0: the volume column slides up 15 (×4 on 0…255)");
  assert.equal(cells[1].volSel, SEL_SET, "a volume-column SET keeps its column");
  assert.deepEqual([cells[1].op, cells[1].arg], [TOP_D, 0xe000], "and AF0 beside it is the nearest D, up 14");
  assert.deepEqual([cells[2].op, cells[2].arg], [TOP_D, 0x3000], "A35 slides up 3");
});

/** Lane 0 of a one-lane XM, as ptCells (or `read`) reads it. */
const xmCells = (cells, patch = () => {}, read = ptCells) => {
  const bytes = makeXm(cells);
  patch(bytes);
  return read(parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes }], output: "/out.taud", onLog: () => {} })), 0);
};
const XM_SPEED = 60 + 16, setSpeed = (n) => (b) => { b[XM_SPEED] = n; };

test("xm2taud: an arpeggio in FT2's order, which counts the ticks down, and in whole semitones", () => {
  const third = 1024, fifth = 2389;
  const at = (speed) => xmCells({ 0: [49, 1, 0, 0, 0x37] }, setSpeed(speed))[0].fx.map(([op, a]) => [op === J ? "J" : ":", a]);
  assert.deepEqual(at(6), [["J", fifth], [":", third]], "note, y, x");
  assert.deepEqual(at(3), [["J", fifth], [":", third]]);
  assert.deepEqual(at(4), [["J", third], [":", fifth]], "note, note, y, x: x, y has more ticks right than y, x");
  assert.deepEqual(at(5), [["J", third], [":", fifth]]);
});

test("xm2taud: vibrato by FT2's periods, at the pace of a row that rests on its first tick", () => {
  const H = 0x11;
  const [a] = xmCells({ 0: [49, 1, 0, 0x04, 0x44] });
  // 255 × 4 ÷ 32 = 31 of 1/64 semitone: 165.3 note-word units, over 127/64.
  assert.deepEqual(a.fx[0], [H, 0x3953], "speed 68 × 5 ÷ 6, depth 83");
  assert.deepEqual(xmCells({ 0: [49, 1, 0, 0x04, 0x44] }, setSpeed(1))[0].fx, [], "one tick a row: it never moves");
});

test("xm2taud: a delayed row takes FT2's steps, and its fine slides once", () => {
  const vol = (cell) => { const [c] = xmCells({ 0: cell }); return [c.volSel, c.vol]; };
  const delayed = (cell) => xmCells({ 0: [49, 1, 0, 0, 0], 1: cell });
  assert.deepEqual(vol([49, 1, 0x64, 0x0e, 0xe1]), [2, 18], "11 steps of 16 in 10 ticks");
  assert.deepEqual(vol([49, 1, 0x84, 0x0e, 0xe1]), [3, 16], "the column's fine slide, once in Taud too");
  assert.equal(delayed([0, 0, 0x64, 0, 0])[1].vol, 16, "no delay, no change");
});

test("xm2taud: E9x and Rxy strike on FT2's ticks as near as Q's countdown can", () => {
  const Q = 0x1a;
  // E93 in rows of their own: 3 | 3 | 3, never a row's first tick. The note
  // before them starts the countdown so.
  const e = xmCells({ 0: [49, 1, 0, 0, 0], 2: [0, 0, 0, 0x0e, 0x93], 3: [0, 0, 0, 0x0e, 0x93], 4: [0, 0, 0, 0x0e, 0x97] });
  assert.deepEqual([e[0].fx, e[2].fx, e[3].fx], [[[Q, 0x0900]], [[Q, 0x0600]], [[Q, 0x0300]]]);
  assert.deepEqual(e[4].fx, [], "E97 at speed 6 strikes nothing");
  // R82 beside a note: 1, 3, 5 in FT2. A tick late at its own pace beats twice as fast.
  assert.deepEqual(xmCells({ 0: [49, 1, 0, 0x1b, 0x82] })[0].fx, [[Q, 0x8200]]);
});

/** The volume (0…64) each lane is at on the last tick of each of its rows, played. */
function volumeEnds(doc, lanes, rows, speed = 6) {
  const eng = new TaudEngine(), out = new Uint8Array(4 * TRACKER_CHUNK), tick = SAMPLING_RATE * 2.5 / 125;
  loadIntoEngine(eng, doc, 0);
  eng.play(0);
  const render = (n) => { for (; n > 0; n -= TRACKER_CHUNK) eng.renderFrames(0, Math.min(n, TRACKER_CHUNK), out); };
  const ends = Array.from({ length: lanes }, () => []);
  render(tick * (speed - 0.5));
  for (let r = 0; r < rows; r++, render(tick * speed)) {
    const ts = eng.playheads[0].trackerState;
    ends.forEach((lane, l) => lane.push(ts.voices[l].noteVolume * 64 / ts.volMax));
  }
  return ends;
}

/** Every row but those `rolls` says yes to ends within a step of `want`. */
function endsAt(got, want, rolls, what) {
  want.forEach((v, r) => { if (!rolls(r)) assert.ok(Math.abs(got[r] - v) <= 1.01, `${what}, row ${r}: ${got[r].toFixed(1)} for ${v}`); });
}

const atVolume48 = (b) => { b[b.length - 72 + 12] = 48; };

test("xm2taud: Rxy remembers x and y each on its own, and R0y is the last x, not no change", () => {
  // Measured in FT2.EXE (cs:0989): R12, R02, R82, R02 ends its rows at 45, 42, 42, 42; R30 keeps the 2.
  const Q = 0x1a, R = 0x1b, qs = (...args) => {
    const c = xmCells(Object.fromEntries(args.map((a, r) => [r, r ? [0, 0, 0, R, a] : [49, 1, 0, R, a]])));
    return args.map((_, r) => c[r].fx.find(([op]) => op === Q)?.[1]);
  };
  assert.deepEqual(qs(0x12, 0x02, 0x82, 0x02), [0x1200, 0x1200, 0x8200, 0x8200]);
  assert.deepEqual(qs(0x12, 0x30, 0x00), [0x1200, 0x3200, 0x3200]);
  assert.deepEqual(qs(0x02, 0x03).map((a) => a >> 12), [0, 0], "nothing to remember: no change");
});

test("xm2taud: beside a volume in the volume column Rxy leaves the volume alone, and still remembers x", () => {
  // FT2.EXE (cs:043C): 32 all through the row, then 31, 30, 29.
  const Q = 0x1a, c = xmCells({ 0: [49, 1, 0, 0, 0], 1: [0, 0, 0x30, 0x1b, 0x12], 2: [0, 0, 0, 0x1b, 0x02] });
  assert.deepEqual([c[1].volSel, c[1].vol, c[1].fx], [0, 128, [[Q, 0x0200]]]);
  assert.deepEqual(c[2].fx, [[Q, 0x1200]]);
  // A slide or a pan there changes nothing about it.
  for (const vol of [0x92, 0xc4]) assert.deepEqual(xmCells({ 0: [49, 1, 0, 0, 0], 1: [0, 0, vol, 0x1b, 0x12] })[1].fx, [[Q, 0x1200]]);
});

test("xm2taud: the row after an Rxy says the volume FT2 is at, where Q left another", () => {
  // R72 beside a note: FT2 strikes on 1, 3, 5 and ends at 6 of 48, Q on 2, 4 and at 12.
  const SET = 0, TD = 0x0d, after = (cell) => { const c = xmCells({ 0: [49, 1, 0, 0x1b, 0x72], 1: cell }, atVolume48)[1]; return [c.volSel, c.vol, c.fx]; };
  assert.deepEqual(after([0, 0, 0, 0, 0]), [SET, 24, []]);
  assert.deepEqual(after([0, 0, 0, 0x0a, 0x02]), [SET, 24, [[TD, 0x0200]]], "beside a slide");
  assert.deepEqual(after([0, 0, 0x62, 0, 0]), [SET, 24, [[TD, 0x0200]]], "the volume column's slide makes room");
  assert.deepEqual(after([0, 0, 0x92, 0, 0]), [SET, 32, []], "a fine slide is in it");
  assert.notEqual(after([49, 1, 0, 0, 0])[0], SET, "a note with an instrument number has its own");
  // Nothing is said where the two agree.
  assert.notEqual(xmCells({ 0: [49, 1, 0, 0, 0], 1: [0, 0, 0, 0x1b, 0x12], 2: [0, 0, 0, 0, 0] })[2].volSel, SET);
});

/** Pairs of volume commands in one XM cell: [volume before, the cell, the volume
 *  FT2.EXE ends that row at, speed 6] (probes.py two-volumes; table of item 467). */
const TWO_VOLUMES = [
  [48, [0, 0, 0x50, 0x0e, 0xb1], 63], [48, [0, 0, 0x18, 0x0e, 0xa4], 12],     // a volume, then a fine slide
  [48, [0, 0, 0x50, 0x0c, 0x10], 16], [48, [0, 0, 0x84, 0x0c, 0x10], 16],     // Cxx beats what came first
  [48, [0, 0, 0x67, 0x0c, 0x20], 0], [64, [0, 0, 0x71, 0x0c, 0x10], 21],      // a slide goes on from it
  [48, [0, 0, 0x74, 0x0e, 0xc0], 20],
  [48, [0, 0, 0x84, 0x0e, 0xb3], 41], [48, [0, 0, 0x64, 0x0e, 0xa2], 30], [48, [0, 0, 0x82, 0x0a, 0x03], 31],
  [48, [0, 0, 0x62, 0x0a, 0x03], 23], [48, [0, 0, 0x62, 0x05, 0x03], 23],     // two slides one way
  [64, [0, 0, 0x74, 0x0a, 0x09], 35], [64, [0, 0, 0x64, 0x0a, 0x90], 64],     // and two that pull apart, from the edge
  [48, [0, 0, 0x74, 0x05, 0x09], 23],
  [48, [97, 0, 0x74, 0, 0], 20], [48, [97, 0, 0, 0x0e, 0xa5], 5],             // up from a key-off's cut
  [20, [97, 1, 0x99, 0x0e, 0xb1], 56], [20, [97, 1, 0x64, 0x0c, 0x20], 12],   // or from the sample's volume, 48
];
const xmSong = (cells, lanes, patch = () => {}) => {
  const bytes = makeXmSong([cells], { lanes, rows: 16 });
  patch(bytes);
  return parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes }], output: "/out.taud", onLog: () => {} }));
};

test("xm2taud: both volume commands of a cell count, the volume column's first", () => {
  const cells = {};
  TWO_VOLUMES.forEach(([from, cell], l) => { cells[`0:${l}`] = [49, 1, 0x10 + from, 0, 0]; cells[`1:${l}`] = cell; });
  const ends = volumeEnds(xmSong(cells, TWO_VOLUMES.length, atVolume48), TWO_VOLUMES.length, 3);
  TWO_VOLUMES.forEach(([from, cell, want], l) => {
    const what = `${cell[2].toString(16)} beside ${cell[3].toString(16)}${cell[4].toString(16).padStart(2, "0")} from ${from}`;
    assert.ok(Math.abs(ends[l][1] - want) < 0.5, `${what}: ${ends[l][1].toFixed(1)} for ${want}`);
    assert.ok(Math.abs(ends[l][2] - want) < 0.5, `${what}, the row after`);
  });
});

test("xm2taud: two volume commands are one volume column, and a slide that is left goes to D", () => {
  const SET = 0, UP = 1, DOWN = 2, FINE = 3, TD = 0x0d, G = 0x10, L = 0x15;
  const at = (...cell) => { const c = xmCells({ 0: [49, 1, 0, 0, 0], 1: [0, 0, ...cell] })[1]; return [c.volSel, c.vol, c.fx]; };
  assert.deepEqual(at(0x50, 0x0e, 0xb1), [SET, 251, []]);
  assert.deepEqual(at(0x67, 0x0c, 0x20), [SET, 128, [[TD, 0x0700]]]);
  assert.deepEqual(at(0x84, 0x0e, 0xb3), [FINE, 28, []], "down 4 and down 3 is down 7");
  assert.deepEqual(at(0x62, 0x0a, 0x03), [DOWN, 20, []]);
  // Taud's D is before its volume column, as FT2's column is before its effect.
  assert.deepEqual(at(0x74, 0x0a, 0x09), [DOWN, 36, [[TD, 0x4000]]]);
  // A glide keeps its L beside a volume, and is a G beside another slide.
  const glide = (vol, arg) => { const c = xmCells({ 0: [49, 1, 0, 0, 0], 1: [61, 0, 0, 0x03, 0x04], 2: [0, 0, vol, 0x05, arg] })[2]; return [c.volSel, c.vol, c.fx]; };
  assert.deepEqual(glide(0x30, 0x04), [SET, 128, [[L, 0x0400]]]);
  assert.deepEqual(glide(0x74, 0x09).slice(0, 2), [DOWN, 36]);
  assert.deepEqual(glide(0x74, 0x09)[2].map(([op]) => op), [G, TD]);
  // One command, or a second that does nothing, is written as ever.
  assert.deepEqual(at(0x67, 0, 0), [DOWN, 28, []]);
  assert.deepEqual(at(0x60, 0x0c, 0x20), [SET, 128, []]);
  assert.deepEqual(at(0x71, 0x0e, 0xa0), [UP, 4, []], "EA0 with nothing to recall");
});

test("xm2taud: a volume column that slides up after ECx's cut leaves FT2's volume on the next row", () => {
  // FT2.EXE: 48, 51, 54, 0, 3, 6. Taud cuts before that tick's slide: 9.
  const [ends] = volumeEnds(xmSong({ "0:0": [49, 1, 0, 0, 0], "1:0": [0, 0, 0x73, 0x0e, 0xc3] }, 2, atVolume48), 1, 4);
  endsAt(ends, [48, 6, 6, 6], (r) => r === 1, "73 EC3");
});

test("xm2taud: beside a row delay EC0 cuts again each time round, and a slide starts over from it", () => {
  // FT2.EXE: 0, 4, 8, 12, 16, 20, and the same once more. (volumeEnds counts the delayed row twice.)
  const [ends] = volumeEnds(xmSong({ "0:0": [49, 1, 0, 0, 0], "1:0": [0, 0, 0x74, 0x0e, 0xc0], "1:1": [0, 0, 0, 0x0e, 0xe1] }, 2, atVolume48), 1, 4);
  assert.ok(Math.abs(ends[2] - 20) < 0.5 && Math.abs(ends[3] - 20) < 0.5, `${ends}`);
});

test("xm2taud: a bare note that switches the instrument keeps the volume a cut, or a slide beside Cxx, left", () => {
  // FT2 resets the volume at an instrument number only, so the second instrument's note goes on at the first's.
  const second = (cell) => {
    const one = makeXmSong([{ "0:0": [49, 1, 0, 0, 0], "1:0": cell, "2:0": [0, 2, 0, 0x03, 0x00], "3:0": cell, "4:0": [49, 0, 0, 0, 0] }], { lanes: 2, rows: 16 });
    const inst = one.slice(one.length - 335), bytes = new Uint8Array(one.length + 335);
    bytes.set(one); bytes.set(inst, one.length); bytes[72] = 2;
    return volumeEnds(parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes }], output: "/out.taud", onLog: () => {} })), 1, 6)[0];
  };
  endsAt(second([0, 0, 0, 0x0e, 0xc3]), [64, 0, 64, 0, 0, 0], () => false, "EC3");
  endsAt(second([0, 0, 0x64, 0x0c, 0x20]), [64, 12, 64, 12, 12, 12], () => false, "64 C20");
});

test("xm2taud: in a pattern loop a row is told a volume only if it has that one every time round", () => {
  // Rows 1 and 2 are played twice. R62's two thirds are 11/16 in FT2: 48, 33, 22, 14; then 8, 5, 2.
  const doc = parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], output: "/out.taud", onLog: () => {},
    inputs: [{ path: "/in.xm", bytes: (() => { const b = makeXmSong([{ "0:0": [49, 1, 0, 0, 0], "1:0": [0, 0, 0, 0x1b, 0x62],
      "1:1": [0, 0, 0, 0x0e, 0x60], "2:1": [0, 0, 0, 0x0e, 0x61], "5:1": [0, 0, 0, 0x0d, 0] },
      { "0:0": [49, 1, 0, 0, 0] }]); atVolume48(b); return b; })() }] }));      // (D00, or FT2's E60 bug has it unrolled)
  const c = ptCells(doc);
  assert.notEqual(c[2].volSel, 0, "14 the first time and 2 the second");
  assert.deepEqual([c[3].volSel, c[3].vol], [0, 8]);
});

test("xm2taud: the volume follows FT2 through rolls among everything else that moves it", () => {
  // Random channels as FT2.EXE 2.09 played them: its realVol on each row's last tick.
  const lanes = [
    [[[49, 1, 151, 27, 226], [0, 0, 0, 0, 0], [0, 0, 0, 14, 209], [0, 0, 156, 27, 180], [0, 0, 0, 27, 228], [0, 0, 124, 27, 226], [0, 0, 0, 27, 2], [0, 0, 97, 27, 98], [0, 0, 0, 0, 0], [0, 1, 0, 27, 114], [0, 0, 200, 0, 0], [0, 1, 0, 0, 0], [49, 0, 159, 27, 49], [49, 0, 0, 27, 3]],
      [64, 64, 64, 64, 64, 64, 64, 24, 24, 6, 6, 48, 43, 35]],
    [[[49, 1, 0, 27, 5], [0, 0, 0, 27, 51], [0, 0, 34, 14, 210], [0, 0, 0, 27, 0], [0, 0, 45, 27, 101], [0, 0, 0, 0, 0], [0, 0, 125, 27, 96], [0, 0, 0, 27, 116], [0, 0, 0, 0, 0], [0, 0, 58, 27, 224], [49, 1, 0, 10, 13], [0, 0, 137, 27, 114], [0, 0, 122, 0, 0], [0, 0, 99, 27, 100]],
      [48, 40, 18, 10, 29, 29, 44, 22, 22, 42, 0, 0, 50, 22]],
    [[[49, 1, 0, 14, 193], [0, 0, 0, 12, 43], [0, 0, 0, 14, 180], [0, 0, 0, 27, 0], [0, 0, 0, 0, 0], [0, 0, 0, 12, 32], [0, 0, 122, 27, 226], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 27, 99], [0, 0, 0, 0, 0], [0, 0, 0, 27, 99], [0, 0, 0, 0, 0], [0, 0, 0, 14, 162]],
      [0, 43, 39, 39, 39, 32, 64, 64, 64, 29, 29, 12, 12, 14]],
    [[[49, 1, 0, 10, 64], [0, 0, 62, 0, 0], [0, 0, 25, 10, 8], [0, 0, 0, 27, 2], [0, 0, 0, 10, 2], [0, 0, 0, 27, 4], [0, 0, 0, 14, 147], [0, 0, 0, 27, 96], [0, 0, 40, 10, 64], [0, 0, 51, 0, 0], [0, 0, 123, 27, 85], [0, 0, 136, 0, 0], [0, 1, 0, 27, 4], [0, 0, 0, 0, 0]],
      [64, 46, 0, 0, 0, 0, 0, 0, 44, 35, 64, 56, 32, 32]],
    [[[49, 1, 0, 14, 196], [49, 1, 0, 27, 1], [0, 0, 0, 27, 2], [49, 1, 193, 14, 174], [0, 0, 0, 27, 80], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 147, 27, 100], [0, 0, 150, 14, 147], [0, 0, 0, 27, 3], [49, 1, 23, 27, 4], [0, 0, 0, 27, 53], [49, 0, 151, 0, 0], [0, 0, 0, 0, 0]],
      [0, 48, 48, 62, 14, 14, 14, 11, 17, 6, 7, 3, 10, 10]],
  ];
  const cells = Object.fromEntries(lanes.flatMap(([rows], l) => rows.map((c, r) => [`${r}:${l}`, c])));
  const bytes = makeXmSong([cells], { lanes: lanes.length });
  atVolume48(bytes);
  const got = volumeEnds(parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes }], output: "/out.taud", onLog: () => {} })), lanes.length, 14);
  lanes.forEach(([rows, want], l) => endsAt(got[l], want, (r) => rows[r][3] === 0x1b, `lane ${l}`));
});

test("the compilers' taud_roll is the engine's Q", () => {
  // Speed 1, so a row is a tick: SET v and Q $x100 in a row without a note strikes at once.
  const rows = Array.from({ length: 64 }, (_, r) => r * 4), at = [];
  const eng = new TaudEngine();
  const xs = Array.from({ length: 16 }, (_, x) => x), out = new Uint8Array(4 * TRACKER_CHUNK);
  const doc = s3mDoc(Object.fromEntries(xs.flatMap((x) => [[`0:${x}`, NOTE], ...rows.slice(1).map((_, r) => [`${r + 1}:${x}`, { vol: 32, cmd: "Q", info: x << 4 | 1 }])])), { channels: xs, speed: 1 });
  for (const cue of doc.songs[0].cues) xs.forEach((x) => { const p = doc.songs[0].patterns[cue[x] & 0x7fff]; if (!p) return;
    rows.forEach((v, r) => { if (r) p.set([0, 0, 0, v, 0, 0x1a, 0, x << 4 | 1, 0, 0, 0, 0, 0, 0, 0, 0], r * 16); }); });
  loadIntoEngine(eng, doc, 0);
  eng.play(0);
  const tick = SAMPLING_RATE * 2.5 / 125;
  for (let r = 0; r < 64; r++) {
    for (let n = r ? tick : tick / 2; n > 0; n -= TRACKER_CHUNK) eng.renderFrames(0, Math.min(n, TRACKER_CHUNK), out);
    at.push(xs.map((x) => eng.playheads[0].trackerState.voices[x].noteVolume));
  }
  const theirs = JSON.parse(py.runPython(`import json, sys
sys.path.insert(0, "/converters")
import taud_common as C
json.dumps([[C.taud_roll(x, v) for x in range(16)] for v in range(0, 256, 4)])`));
  assert.deepEqual(at.slice(1), theirs.slice(1));
});

test("a module that jumps to its own cue beside a break is compiled", () => {
  // B00 and a D30 in a pattern of 16 rows: the walk went on in row 30 of the same cue.
  const cells = { "0:0": [49, 1, 0, 3, 0x20], "3:0": [60, 0, 0, 3, 0x20], "9:0": [0, 0, 0, 0x0b, 0], "9:1": [0, 0, 0, 0x0d, 0x30] };
  const doc = parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], output: "/out.taud", onLog: () => {},
    inputs: [{ path: "/in.xm", bytes: makeXmSong([cells, { "0:0": [49, 1, 0, 0, 0] }], { rows: 16 }) }] }));
  assert.ok(doc.songs[0].cues.length >= 1);
});

test("xm2taud: the vibrato's memories are FT2's, which the volume column sets too", () => {
  // Each line measured in FastTracker 2.09 itself (its lanes' variables).
  const H = 0x11, K = 0x14, vib = (c) => c.fx.filter(([op]) => op === H || op === K);
  const c = xmCells({
    0: [49, 1, 0, 0x04, 0x48],
    1: [0, 0, 0xa2, 0, 0],          // A2 sets the speed and starts nothing
    2: [0, 0, 0xb0, 0, 0],          // B0 vibrates on: speed 2 now, depth 8
    3: [0, 0, 0xb8, 0x04, 0x48],    // both columns: two steps a tick
    4: [0, 0, 0, 0x06, 0x03],       // 603 goes on at speed 4
    5: [0, 0, 0, 0x06, 0x03],       // and again: Taud's memory holds it
    6: [0, 0, 0xa4, 0x0a, 0x03],    // A4 beside a volume slide is no vibrato
  });
  const depth = 0xa9; // 63 of 1/64 semitone
  assert.deepEqual([0, 1, 2, 3].map((r) => vib(c[r])),
    [[[H, 0x3900 | depth]], [], [[H, 0x1c00 | depth]], [[H, 0x7100 | depth]]]);
  assert.deepEqual([vib(c[4]), c[4].volSel, c[4].vol], [[[H, 0x3900 | depth]], 2, 12], "its slide in the volume column");
  assert.deepEqual(vib(c[5]), [[K, 0x0300]]);
  assert.deepEqual(c[6].fx, [[0x0d, 0x0300]]);
});

test("xm2taud: beside Rxy a volume of 0 and a pan of 0 count the first tick, as an empty column", () => {
  const Q = 0x1a;
  // R03 on a row of its own after a note: 2, 5 of six where tick 0 counts, 3 where it does not.
  const at = (vol) => { const c = xmCells({ 0: [49, 1, 0, 0, 0], 2: [0, 0, vol, 0x1b, 0x03] }); return [c[0].fx[0], c[2].fx[0]]; };
  const counted = [[Q, 0x0800], [Q, 0x0300]], skipped = [[Q, 0x0900], [Q, 0x0300]];
  for (const vol of [0x00, 0x10, 0xc0]) assert.deepEqual(at(vol), counted, `volume column ${vol.toString(16)}`);
  for (const vol of [0x30, 0xc5]) assert.deepEqual(at(vol), skipped, `volume column ${vol.toString(16)}`);
});

test("xm2taud: the pan stops at its edge, and the next row says so", () => {
  const cells = xmCells({ 0: [49, 1, 0, 0x08, 0x10], 1: [0, 0, 0, 0x19, 0x0f], 2: [0, 0, 0, 0, 0], 3: [0, 0, 0, 0x19, 0x20], 4: [0, 0, 0, 0, 0] }, undefined, laneCells);
  const pan = (r) => [cells[r].panSel, cells[r].az];
  assert.deepEqual(pan(1), [2, 15], "slides left past 0");
  assert.deepEqual(pan(2), [0, 0], "and stands there");
  assert.deepEqual(pan(3), [1, 2], "so the way back starts from the edge");
  assert.deepEqual(pan(4), [3, 0]);
});

test("mod2taud stamps notation 1 and its notes land on the ProTracker grid", () => {
  // A spread across PT's range, including all four entries whose octave is not
  // a clean doubling (D-3 190, E-3 170, G-3 143, G#3 135) plus B-1 453 — the
  // notes no octave-repeating table could place.
  const periods = [428, 404, 381, 339, 170, 143, 135, 190, 453, 856, 214, 113];
  const out = runConverter(py, {
    script: "mod2taud.py",
    argv: buildArgv({ isMidi: false, inPath: "/in.mod", outPath: "/out.taud" }),
    inputs: [{ path: "/in.mod", bytes: makeMod(periods) }],
    output: "/out.taud",
    onLog: () => {},
  });
  const doc = new Document(parseTaud(out));
  assert.equal(doc.meta.songMeta[0].notation, 1, "sMet notation must be ProTracker pitch");
  const preset = presetForNotation(doc.meta.songMeta[0].notation, doc);
  assert.equal(preset.name, "ProTracker Temperament"); // renamed in e31d771

  const onPt = surveyTuning(doc.songs[0], preset, null);
  assert.equal(onPt.total, periods.length);
  assert.equal(onPt.offGrid, 0, "a converted .mod must be fully in tune");
  assert.equal(onPt.wouldChange, 0, "and exactly on the grid, not merely near it");

  // The same notes under the old 12-TET default: the bug this fixes.
  assert.ok(surveyTuning(doc.songs[0], presetForNotation(120), null).offGrid > 0);
});

test("xm2taud under Pyodide → parseable, loadable document", () => {
  const out = convert("milky.xm");
  const doc = new Document(parseTaud(out));
  assert.equal(doc.kind, "taud");
  assert.equal(doc.songs.length, 1);
  assert.ok(doc.songs[0].patterns.length > 0);
  assert.ok(doc.usedInstrumentSlots().length > 0);
  assert.ok(doc.sampleList().length > 0);
  // #66: SNam is pool-ordered and 0-based — census sample 0 carries its own
  // name (before the fix a reserved leading '' shifted every name by one and
  // left sample 0 unnamed).
  assert.deepEqual(doc.sampleList().map((s) => s.name),
    ["beng", "bass", "perc", "lead"]);
});

test("it2taud under Pyodide → parseable, loadable document", () => {
  const out = convert("TUTE.IT");
  const doc = new Document(parseTaud(out));
  assert.equal(doc.kind, "taud");
  assert.ok(doc.songs[0].patterns.length > 0);
  assert.ok(doc.usedInstrumentSlots().length > 0);
  // #66: 0-based SNam, no leading-empty shift. TUTE.IT's samples 5 and 6
  // ("Open Hihat", "Bass Drum") are on no instrument's keyboard, so they are
  // not imported (they used to be, through keyboard entries read 4 bytes late).
  assert.deepEqual(doc.sampleList().map((s) => s.name),
    ["Aurora", "Synth Pad", "Panflute", "Low Strings"]);
  // Item 115.2: IT's song message rides across as PMsg, CR-separated lines
  // translated to LF and the editor's trailing padding trimmed.
  const msg = doc.projectString("PMsg");
  assert.ok(msg.startsWith("\n                               Twilight Tears\n\n"), msg.slice(0, 60));
  assert.ok(msg.includes("Composed as a very simple example of how to use virtual channels."));
  assert.ok(!msg.includes("\r"), "CR must not survive into PMsg");
  assert.ok(!/[ \t]\n/.test(msg), "trailing line padding must be trimmed");
  assert.ok(!msg.endsWith("\n"), "trailing blank lines must be trimmed");
});

test("it2taud carries NNA, and sample-mode files get Note Cut", () => {
  // Instrument mode: TUTE.IT's first five instruments are IT NNA 2,2,2,1,3 —
  // note off, continue and fade all present. IT numbers them 0=cut,
  // 1=continue, 2=off, 3=fade; Taud numbers them 0=off, 1=cut, 2=continue,
  // 3=fade, so the mapping is a permutation, not a copy. (Its sixth, NNA 0,
  // maps no key to a sample, so it plays nothing and gets no record; the
  // importer used to read the keyboard table 4 bytes late and found a sample
  // there in the volume envelope's node count.)
  const instMode = new Document(parseTaud(convert("TUTE.IT")));
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => instMode.instruments[s].newNoteAction),
    [0, 0, 0, 2, 3]);
  assert.equal(instMode.instruments[6].sampleLength, 0, "instrument 6 has no sample");

  // Sample mode: the same file with the header's "use instruments" flag
  // cleared. IT has no NNA there at all — a new note replaces the lane's
  // voice — so every slot must read Note Cut (1). It used to read Note Off,
  // which spawns a ghost per trigger that a sample with no volume envelope
  // and no fadeout never stops. Its default pan and auto-vibrato come from
  // the sample header too, so plant both on sample 1 and follow them across.
  const it = Buffer.from(readFileSync(importDir + "TUTE.IT"));
  it.writeUInt16LE(it.readUInt16LE(0x2c) & ~0x04, 0x2c);      // flags: no instruments
  const smpPtr = it.readUInt32LE(0xc0 + it.readUInt16LE(0x20) // OrdNum
                                     + 4 * it.readUInt16LE(0x22));  // + InsNum ptrs
  it[smpPtr + 0x2f] = 0x80 | 48;   // default pan, "use" bit set
  it[smpPtr + 0x4c] = 16;          // auto-vibrato speed  (Vis)
  it[smpPtr + 0x4d] = 32;          // auto-vibrato depth  (Vid)
  it[smpPtr + 0x4e] = 200;         // auto-vibrato rate   (Vir)
  it[smpPtr + 0x4f] = 2;           // auto-vibrato square (Vit)

  const smpMode = new Document(parseTaud(convert("TUTE.IT", { bytes: it })));
  const used = smpMode.usedInstrumentSlots();
  assert.ok(used.length > 0, "premise: sample mode still yields a playable song");
  for (const slot of used) {
    assert.equal(smpMode.instruments[slot].newNoteAction, 1, `slot ${slot} must cut`);
  }
  const one = smpMode.instruments[1];
  assert.equal(one.defaultPan, Math.round(48 * 255 / 64), "samplewise default pan");
  assert.equal(one.vibratoSpeed, Math.round(16 * 255 / 64));
  assert.equal(one.vibratoDepth, Math.round(32 * 255 / 64));
  assert.equal(one.vibratoRate, 200);
  assert.equal(one.vibratoWaveform, 5, "IT's square is one-sided: up, then on the note");
  // Everything else stays neutral: no instrument record means no envelopes.
  assert.equal(one.defaultCutoff, 0xff, "no filter in sample mode");
});

/**
 * Peak level of an offline render, 0…1.
 *
 * `renderChunk` writes **U8 stereo interleaved** — 0…255 about a centre of 128 —
 * whatever array it is handed, so silence is a buffer of 128s and not a buffer
 * of zeroes. Measuring |v| would therefore call silence full scale; the
 * deviation from the centre is the thing, and it is what makes "did it sound?"
 * an assertion that can actually fail.
 */
function renderPeak(doc, chunks = 400) {
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  eng.play(0);
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  let peak = 0;
  for (let i = 0; i < chunks; i++) {
    eng.renderChunk(0, buf);
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 127);
  }
  return peak;
}

/** Every {note trigger, effect opcode} pair the songs of `doc` carry, as
 *  [[note, inst, op], …]. Taud opcodes are base-36 digit values: G = 16, L = 21,
 *  S = 28. */
function triggerCells(doc) {
  const out = [];
  for (const song of doc.songs) {
    for (const pat of song.patterns) {
      for (let r = 0; r < 64; r++) {
        const c = wideCell(pat, r);
        if (c.word < 0x20) continue;              // not a pitch trigger
        out.push({ note: c.note, inst: c.inst, op: c.op, arg: c.arg, op2: c.op2, arg2: c.arg2 });
      }
    }
  }
  return out;
}

test("it2taud drops the instrument byte from porta-tied rows (item 169)", () => {
  // ImpulseTracker does not reset the envelopes when a note carries both an
  // instrument number and a tone portamento; the Taud engine deliberately DOES
  // re-attack there (item 124), so the converter writes the passage the way an
  // IT author's ear expects instead — without the instrument byte. TUTE.IT
  // carries three such rows (two G, one L), and every one of them names the
  // instrument the lane is already holding, so all three lose the byte.
  const cells = triggerCells(parseTaud(convert("TUTE.IT")));
  const tied = cells.filter((c) => c.op === 16 || c.op === 21);   // G, L
  assert.ok(tied.length > 0, "premise: the file HAS porta-tied notes");
  assert.deepEqual(tied.filter((c) => c.inst !== 0), [],
    "no porta-tied trigger may still carry an instrument byte");
  // The drop is surgical: ordinary triggers keep theirs.
  assert.ok(cells.some((c) => c.op !== 16 && c.op !== 21 && c.inst !== 0),
    "plain triggers still name their instrument");
});

test("failed conversion raises and leaves the runtime reusable", () => {
  assert.throws(() => {
    runConverter(py, {
      script: "xm2taud.py",
      argv: ["/nope.xm", "/out.taud"],
      inputs: [{ path: "/nope.xm", bytes: Uint8Array.from([0, 1, 2, 3]) }],
      output: "/out.taud",
      onLog: () => {},
    });
  });
  // runtime still healthy afterwards
  const out = convert("milky.xm");
  assert.equal(parseTaud(out).kind, "taud");
});

test(".tsii + .tpif (batch mode) combine EXACTLY into the single-file conversion",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    // midi2taud directory mode → shared bank + per-song pattern image
    py.FS.mkdirTree("/mididir");
    py.FS.mkdirTree("/outdir");
    py.FS.writeFile("/mididir/M_E1M1.mid", readFileSync(importDir + "M_E1M1.mid"));
    const tpifBytes = runConverter(py, {
      script: "midi2taud.py",
      argv: ["/mididir", "/sf.sf2", "/outdir"],
      inputs: [{ path: "/sf.sf2", bytes: readFileSync(sf2Path) }],
      output: "/outdir/M_E1M1.tpif",
      onLog: () => {},
    });
    const tsiiBytes = py.FS.readFile("/outdir/sf.tsii"); // sf_stem of /sf.sf2

    const tsii = parseTaud(new Uint8Array(tsiiBytes));
    const tpif = parseTaud(new Uint8Array(tpifBytes));
    assert.equal(tsii.kind, "tsii");
    assert.equal(tpif.kind, "tpif");
    assert.equal(tpif.sampleInstImage, null);

    const combined = combineTpif(tsii, tpif);
    const single = parseTaud(convert("M_E1M1.mid")); // same flags via buildArgv
    const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    assert.ok(eq(combined.sampleInstImage, single.sampleInstImage), "image byte-equal");
    const cs = combined.songs[0], ss = single.songs[0];
    assert.equal(cs.patterns.length, ss.patterns.length);
    cs.patterns.forEach((p, i) => assert.ok(eq(p, ss.patterns[i]), `pattern ${i}`));
    cs.cues.forEach((c, i) => assert.deepEqual([...c], [...ss.cues[i]], `cue ${i}`));
    assert.equal(cs.bpm, ss.bpm);
    assert.equal(cs.tickRate, ss.tickRate);

    // the combined document is a full, saveable .taud
    const doc = new Document(combined);
    assert.deepEqual(doc.meta.songMeta[0], new Document(single).meta.songMeta[0]);
    const re = parseTaud(doc.toBytes());
    assert.equal(re.kind, "taud");
    assert.ok(eq(re.sampleInstImage, combined.sampleInstImage));
  });

test("sf2bank: list presets + build bank + merge into a project (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const sf2 = { path: "/sf.sf2", bytes: readFileSync(sf2Path) };

    const listOut = runConverter(py, {
      script: SF2BANK_SOURCE,
      argv: ["list", "/sf.sf2", "/out.json"],
      inputs: [sf2],
      output: "/out.json",
      onLog: () => {},
    });
    const presets = JSON.parse(Buffer.from(listOut).toString());
    assert.ok(presets.length > 100, `GeneralUser lists ${presets.length} presets`);
    assert.ok(presets.some((p) => p.name === "Grand Piano" && p.bank === 0 && p.program === 0));
    assert.ok(presets.some((p) => p.bank === 128), "has drum kits");

    const sel = JSON.stringify([[0, 0], [128, 0]]); // Grand Piano + Standard 1
    const tsii = runConverter(py, {
      script: SF2BANK_SOURCE,
      argv: ["build", "/sf.sf2", "/sel.json", "/out.tsii", "--bpm", "125"],
      inputs: [sf2, { path: "/sel.json", bytes: new TextEncoder().encode(sel) }],
      output: "/out.tsii",
      onLog: () => {},
    });
    const src = new Document(parseTaud(tsii));
    assert.equal(src.kind, "tsii");
    const topLevel = src.usedInstrumentSlots().filter((s) => s <= 255);
    assert.equal(topLevel.length, 2, "one slot per selected preset");
    assert.equal(src.instrumentName(topLevel[0]), "Grand Piano");
    assert.ok(src.instruments[topLevel[1]].isPercussion, "drum kit carries the P flag");

    // merge into a real project through the same pipeline the UI uses
    const dest = new Document(parseTaud(readFileSync(root + "test/corpus/WHEN.taud")));
    const before = Buffer.from(dest.toBytes());
    const undo = new UndoStack(dest);
    const plan = planImport(dest, src, topLevel);
    assert.ok(!plan.error, plan.error);
    undo.apply(importBankOp(plan));
    const gp = plan.slotMap.get(topLevel[0]);
    assert.equal(dest.instrumentName(gp), "Grand Piano");
    undo.undo();
    assert.ok(Buffer.from(dest.toBytes()).equals(before), "undo byte-exact");
  });

// A Taud note volume is linear amplitude, and it is also the axis an Ixmp patch's
// volume range selects on. A SoundFont velocity is neither: the SF2 default
// modulator (§8.4.1) turns it into attenuation through a concave curve the bank
// may re-scale. So velocity
// must reach note volume — and a zone's velocity range its volume range —
// through the curve the SoundFont actually applies, or the layer a volume picks
// is not the layer that sounds at that loudness.
test("midi2taud: velocity reaches note volume through the SoundFont's own curve", () => {
  const r = JSON.parse(py.runPython(`
import json
import midi2taud as M
from taud_common import atten_cb_to_octet, META_GAIN
d = M._vel_axis(M._DEFAULT_VEL2ATT_MODS)
gu = M._vel_axis(((800, 0x0502, 0),))
def gaps(ax):
    out = []
    for b in range(1, 127):
        lo, hi = ax.vrange(1, b), ax.vrange(b + 1, 127)
        if lo and hi and lo[1] + 1 != hi[0]:
            out.append(b)
    return out
V = (0x0502, 48)                     # note-on velocity -> initialAttenuation
mods = M._zone_velocity_atten_mods
json.dumps({
    "fwd": [d.fwd[v] for v in (127, 100, 64, 32)],
    "gu": [gu.fwd[v] for v in (127, 100, 64, 32)],
    "repMonotone": all(ax.rep[x] <= ax.rep[x + 1] for ax in (d, gu) for x in range(255)),
    "gaps": gaps(d) + gaps(gu),
    "own": all((r := ax.vrange(v, v)) is None or r[0] <= ax.fwd[v] <= r[1] for ax in (d, gu) for v in range(9, 128)),
    "every": [v for v in range(1, 128) if gu.vrange(v, v) is None],
    "none": mods([], [], [], []),
    "inst": mods([], [(*V, 800, 0, 0)], [], []),
    "instThenPreset": mods([], [(*V, 800, 0, 0)], [], [(*V, 100, 0, 0)]),
    "presetOnly": mods([], [], [], [(*V, 100, 0, 0)]),
    "flat": mods([(*V, 0, 0, 0)], [], [], []),
    "shadowed": mods([], [], [(*V, 50, 0, 0)], [(*V, 100, 0, 0)]),
    "cc": M._gain_to_v8(255 * M._cc_gain(100) * M._cc_gain(127)),
    "boost": META_GAIN[atten_cb_to_octet(-60)],
    "unity": atten_cb_to_octet(0),
})`));
  assert.deepEqual(r.fwd, [255, 158, 65, 16],
    "255 x (vel/127)^2 — the SF2 default 960 cB concave curve; velocity 64 is 12 dB down, not 6");
  assert.deepEqual(r.gu, [255, 171, 81, 26], "GeneralUser's own 800 cB curve is shallower");
  assert.ok(r.repMonotone, "a louder note volume never stands for a softer velocity");
  assert.deepEqual(r.gaps, [], "velocity-adjacent zones meet on the axis without gap or overlap");
  assert.ok(r.own, "a zone of one velocity holds the volume that velocity is written at");
  assert.ok(r.every.every((v) => v <= 13), `velocities that share a volume with a louder one: ${r.every}`);
  // SF2 §9.5.1's modulator rules: the instrument replaces the default, the
  // preset adds to whatever the instrument left, and a preset-global modulator
  // identical to a preset-local one is replaced by it.
  assert.deepEqual(r.none, [[960, 0x0502, 0]], "no modulators: the default curve");
  assert.deepEqual(r.inst, [[800, 0x0502, 0]], "an instrument modulator replaces the default's amount");
  assert.deepEqual(r.instThenPreset, [[900, 0x0502, 0]], "a preset modulator adds to it");
  assert.deepEqual(r.presetOnly, [[1060, 0x0502, 0]], "…to the default's, if the instrument left it alone");
  assert.deepEqual(r.flat, [], "amount 0: velocity-insensitive");
  assert.deepEqual(r.shadowed, [[1060, 0x0502, 0]], "a local preset modulator shadows its global twin");
  assert.equal(r.cc, 158, "CC7 100 is (100/127)^2 through the same curve, not 100/127");
  assert.ok(Math.abs(r.boost - 1.995) < 0.01, `a negative attenuation is a +6 dB boost (${r.boost})`);
  assert.equal(r.unity, 159);
});

test("midi2taud: a tempo goes on a lane whose note does not wait", () => {
  // S $Dx holds its whole cell back, the tempo beside it too.
  const r = JSON.parse(py.runPython(`
import json
import midi2taud as M
def song(starts):
    s = M.Song()
    s.notes = []
    s.channels = [M._ChState() for _ in range(16)]
    for ch, start in starts:
        n = M.Note(ch, 60, 100, start, ('m', 0, 0), 0.0)
        n.end_ft, n.slot, n.vol8 = start + 5, 1, 200
        s.notes.append(n)
    s.notes.sort(key=lambda n: n.start_ft)
    s.tempo_ft, s.tempo_bpm = [0, 24], [120.0, 150.0]
    s.eot_ft = 96
    return s
def tempo(starts):
    cells = M.emit_cells(song(starts), {}, 6, 4, 8, False, 0, 32)[0]
    at = [(v, r) for (v, r), c in cells.items() if M.TOP_T in ((c.get('eff') or (0,))[0], (c.get('eff2') or (0,))[0])]
    return at, [M._cell_wait(cells[k]) for k in at]
json.dumps([tempo([(0, 0), (1, 1), (0, 26), (1, 24)]), tempo([(0, 0), (1, 1), (0, 26), (1, 25)])])`));
  assert.deepEqual(r[0], [[[1, 4]], [0]], "row 4: not lane 1, whose note is 2 ticks late");
  assert.deepEqual(r[1], [[[1, 4]], [1]], "every lane waits: the one that waits least");
});

test("midi2taud: every layer at a key keeps the SoundFont's sample and level (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    // GeneralUser's snare (kit key 40) lays a 529 cB-curve zone over a 900 cB one
    // in each velocity band, and a Taud note has ONE volume for every layer: the
    // key shares the dominant curve, and the minority layer's patches make up the
    // difference in their initial attenuation. Checked at every note volume, at the
    // velocity it stands for, against the SoundFont's own zone choice and attenuation.
    py.FS.writeFile("/gu.sf2", readFileSync(sf2Path));
    try {
      const r = JSON.parse(py.runPython(`
import json, math
import midi2taud as M
from taud_common import atten_cb_to_octet, META_GAIN
out = {}
for label, ik, key in (("snare", ('d', 0), 40), ("horns", ('m', 0, 60), 54)):
    sf = M.parse_sf2('/gu.sf2')
    nv = M.key_to_noteval(key)
    layers = M.build_presets(sf, [ik], {ik: {(nv, x): 1 for x in range(256)}}, None, {}, 4)[ik][1]
    sf.close()
    ref = M.parse_sf2('/gu.sf2')                  # unmerged: build_presets merged its own
    raw = M.resolve_preset(ref, ik, None)[1]
    axis = M._preset_vel_axes(raw)[key]
    zones = [z for z in M.merge_stereo_zones(list(raw)) if z.keylo <= key <= z.keyhi]
    ref.close()
    same, err = 0, []
    for x in range(1, 256):
        vel = axis.rep[x]
        want = {z.sample.index: -M._zone_atten_at(z, vel) / 10 for z in zones if z.vello <= vel <= z.velhi}
        got = {}
        for ti in layers:
            p = next((p for p in ti.patches
                      if p.rect[0] <= nv <= p.rect[1] and p.rect[2] <= x <= p.rect[3]), None)
            if p:
                got[p.zone.sample.index] = (20 * math.log10(x / 255) + 20 * math.log10(
                    META_GAIN[atten_cb_to_octet(p.zone.atten_cb)]))
        if sorted(got) == sorted(want):
            same += 1
            if vel >= 17:                         # below, a band's one correction spans many dB
                err += [abs(got[s] - want[s]) for s in got]
    out[label] = {"same": same, "mean": sum(err) / len(err), "max": max(err),
                  "layers": len(layers)}
json.dumps(out)`));
      for (const [label, s] of Object.entries(r)) {
        assert.ok(s.layers > 1, `${label}: premise — the key is layered (${s.layers} layers)`);
        assert.equal(s.same, 255, `${label}: every note volume sounds the SoundFont's samples`);
        assert.ok(s.mean < 0.3, `${label}: mean level error ${s.mean.toFixed(2)} dB`);
        assert.ok(s.max < 1.5, `${label}: worst level error ${s.max.toFixed(2)} dB`);
      }
    } finally {
      py.FS.unlink("/gu.sf2");
    }
  });

test("midi2taud writes the volume the SoundFont plays a velocity at (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    // Grand Piano, middle C, one note a beat at velocities 127 / 100 / 64 / 32,
    // under CC7 100. GeneralUser plays its piano through an 800 cB velocity curve.
    const ev = [];
    let last = 0;
    const at = (tick, ...bytes) => {
      let d = tick - last;
      const v = [d & 0x7f];
      while ((d >>= 7) > 0) v.unshift((d & 0x7f) | 0x80);
      ev.push(...v, ...bytes);
      last = tick;
    };
    at(0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);
    at(0, 0xc0, 0x00);
    at(0, 0xb0, 7, 100);
    [127, 100, 64, 32].forEach((vel, i) => {
      at(i * 480, 0x90, 60, vel);
      at(i * 480 + 240, 0x80, 60, 0);
    });
    at(4 * 480, 0xff, 0x2f, 0x00);
    const midi = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0,
      0x4d, 0x54, 0x72, 0x6b, 0, 0, (ev.length >> 8) & 0xff, ev.length & 0xff, ...ev]);
    const out = runConverter(py, {
      script: "midi2taud.py",
      argv: buildArgv({ isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" }),
      inputs: [{ path: "/in.mid", bytes: midi }, { path: "/sf.sf2", bytes: readFileSync(sf2Path) }],
      output: "/out.taud",
      onLog: () => {},
    });
    const vols = [], lane = [];
    for (const song of parseTaud(out).songs) {
      for (const pat of song.patterns) {
        for (let r = 0; r < 64; r++) {
          const c = wideCell(pat, r);
          if (c.word >= 0x20) vols.push(c.vol);
          for (const [op, arg] of [[c.op, c.arg], [c.op2, c.arg2]]) if (op === 0x16) lane.push(arg >> 8);
        }
      }
    }
    // 255 × (vel/127)^(1600/960), to the nearest volume in decibels.
    assert.deepEqual(vols.sort((a, b) => a - b), [26, 81, 171, 255],
      "255 x (vel/127)^(1600/960) — not the linear curve");
    assert.deepEqual(lane, [158], "CC7 100 is M $9E00 of 255: (100/127)^2, not 100/127");
  });

// Resampling a looped sample (pool overflow, length cap, the soundfont's 32 kHz
// floor) must keep the loop's length in TIME: a loop is a whole number of
// frames, and a 13-frame single-cycle loop rounded the wrong way is most of a
// semitone out (TAUD_CONVERSION_NOTES.md §1.2).
test("resampling keeps every loop a whole number of frames (loop_resample_ratio / scale_loop)", () => {
  const r = JSON.parse(py.runPython(`
import json
from taud_common import loop_resample_ratio, scale_loop
r = loop_resample_ratio(0.75, [(10, 23)])
json.dumps({
    "ratio": r,
    "loop": scale_loop(10, 23, r, 100),
    "shortest": loop_resample_ratio(0.6, [(0, 100), None, (40, 53)]),
    "unlooped": loop_resample_ratio(0.75, [None, (5, 6)]),
    "unity": scale_loop(3, 9, 1.0, 4),
    "slide": scale_loop(90, 100, 0.5, 49),
})`));
  // 13 frames at 0.75 would be 9.75: the ratio drops to 9/13, which makes it exactly 9.
  assert.equal(r.ratio, 9 / 13);
  assert.deepEqual(r.loop, [7, 16], "start rounds, length is carried whole");
  assert.equal(r.shortest, 7 / 13, "the shortest active loop sets the ratio");
  assert.equal(r.unlooped, 0.75, "no loop (or one under two frames): the ratio stands");
  assert.deepEqual(r.unity, [3, 9], "no resampling leaves a loop untouched");
  assert.deepEqual(r.slide, [44, 49], "a loop past the data slides back, keeping its length");
});

test("converters: the pool grows past 8 MiB instead of resampling (item 427)", () => {
  const r = JSON.parse(py.runPython(`
import json
import xm2taud
from taud_common import (pool_size_for, image_pool_size, is_image_size, SAMPLEBIN_SIZE,
                         SAMPLE_POOL_MAX, INSTBIN_SIZE)
M = 1024 * 1024
rule = [image_pool_size(n) // M for n in (0, 8 * M + INSTBIN_SIZE, 8 * M + 99, 16 * M + INSTBIN_SIZE,
                                          16 * M + 1, 256 * M + INSTBIN_SIZE, 999 * M)]
sizes = [pool_size_for(n) // M for n in (0, 8 * M, 8 * M + 1, 100 * M, 256 * M)]
proxies = [None]
for k in range(200):                  # 200 × 60000 frames: 11.4 MiB, more than 8 MiB
    s = xm2taud._XMSampleProxy()
    for a in s.__slots__:
        setattr(s, a, 0)
    s.name, s.pingpong, s.has_pan_env = 'n%d' % k, False, False
    s.vol_env_pts = s.pan_env_pts = None
    s.sample_data = bytes([16 + k % 200]) * 60000
    s.length, s.loop_begin, s.loop_end = 60000, 0, 0
    s.c2spd, s.flags, s.volume, s.panning, s.nna = 22050, 0, 64, 128, 1
    proxies.append(s)
blob, offsets, ratios = xm2taud.build_sample_inst_bin_xm(proxies[:256])
pool = image_pool_size(len(blob))
rec = blob[pool + 200 * 256:pool + 201 * 256]
u32 = lambda o: rec[o] | (rec[o + 1] << 8) | (rec[o + 2] << 16) | (rec[o + 3] << 24)
u16 = lambda o: rec[o] | (rec[o + 1] << 8)
json.dumps({"rule": rule, "sizes": sizes, "whole": is_image_size(len(blob)), "pool": pool // M,
            "ptr": u32(0), "len": u16(4), "rate": u16(6), "byte": blob[u32(0)],
            "ratios": sorted(set(ratios.values()))})`));
  assert.deepEqual(r.rule, [8, 8, 8, 16, 16, 256, 256], "the size rule is the engine's (imagePoolSize)");
  assert.deepEqual(r.sizes, [8, 8, 16, 128, 256]);
  assert.ok(r.whole, "the image is a whole pool and the instrument bin");
  assert.equal(r.pool, 16, "11.4 MiB of samples: the 16 MiB pool");
  assert.equal(r.ptr, 199 * 60000, "the last sample lies past 8 MiB…");
  assert.deepEqual([r.len, r.rate, r.byte], [60000, 22050, 16 + 199], "…whole, at its own rate");
  assert.deepEqual(r.ratios, [1], "nothing was resampled");
});

test("xm2taud: a sample over the length cap keeps its single-cycle loop in tune", () => {
  const r = JSON.parse(py.runPython(`
import json
import xm2taud
from taud_common import SAMPLEBIN_SIZE
P, n = 13, 70000                     # a 13-frame cycle, in a sample over the 65535-frame cap
s = xm2taud._XMSampleProxy()
for k in s.__slots__:
    setattr(s, k, 0)
s.name, s.pingpong, s.has_pan_env = 'saw', False, False
s.vol_env_pts = s.pan_env_pts = None
s.sample_data = bytes(128 + (i % P) * 4 for i in range(n))
s.length, s.loop_begin, s.loop_end = n, n - 10 * P, n - 9 * P
s.c2spd, s.flags, s.volume, s.panning, s.nna = 44100, 1, 64, 128, 1
blob, _offsets, ratios = xm2taud.build_sample_inst_bin_xm([None, s])
rec = blob[SAMPLEBIN_SIZE + 256:SAMPLEBIN_SIZE + 512]
u16 = lambda o: rec[o] | (rec[o + 1] << 8)
json.dumps({"len": u16(4), "rate": u16(6), "ls": u16(10), "le": u16(12), "ratio": ratios[1]})`));
  assert.ok(r.len <= 65535, `the sample fits the cap (${r.len} frames)`);
  // the loop's pitch is its rate over its length, against the source's 44100 / 13
  const cents = 1200 * Math.log2((r.rate / (r.le - r.ls)) / (44100 / 13));
  assert.ok(Math.abs(cents) < 0.1, `the loop is ${cents.toFixed(2)} cents off`);
  assert.equal(r.ratio, (r.le - r.ls) / 13, "O offsets follow the ratio actually applied");
});

// sf2taudify's GeneralUser GS — what the bundled archive is built from
// (tools/make-bundled-archive.js) — as a local copy, which git ignores.
const taudifiedGu = [root + "assets/GeneralUser-GS.taud.sf2", root + "assets/GeneralUser-GS.taud.sf2.gz"].find(existsSync);

test("sf2taudify keeps every looped zone's period of GeneralUser GS (skips without the SF2s)",
  { skip: (!existsSync(sf2Path) || !taudifiedGu) && "GeneralUser-GS.sf2 or its sf2taudify build not present" },
  () => {
    py.FS.writeFile("/gu.sf2", readFileSync(sf2Path));
    const taudified = readFileSync(taudifiedGu);
    py.FS.writeFile("/gu.taud.sf2", taudifiedGu.endsWith(".gz") ? gunzipSync(taudified) : taudified);
    try {
      const r = JSON.parse(py.runPython(`
import json, math
from midi2taud import parse_sf2
orig, bundled = parse_sf2('/gu.sf2'), parse_sf2('/gu.taud.sf2')
checked, worst = 0, 0.0
for key, (_name, zones) in orig.presets.items():
    for oz, bz in zip(zones, bundled.presets[key][1]):
        if oz.modes not in (1, 3) or oz.rate <= 32000:
            continue                 # unlooped, or never resampled
        L = oz.loop_abs_end - oz.loop_abs_start      # the zone's loop, offsets applied
        Lb = bz.loop_abs_end - bz.loop_abs_start
        if L < 2 or Lb < 2 or abs(Lb - L * bz.rate / oz.rate) >= 2:
            continue                 # a synthesized loop replaced the original
        checked += 1
        worst = max(worst, abs(1200 * math.log2((bz.rate / Lb) / (oz.rate / L))))
orig.close()
bundled.close()
json.dumps({"checked": checked, "worst": worst})`));
      assert.ok(r.checked > 2000, `checked ${r.checked} looped zones`);
      assert.ok(r.worst < 0.1, `a looped zone is ${r.worst.toFixed(2)} cents off its original`);
    } finally {
      py.FS.unlink("/gu.sf2");
      py.FS.unlink("/gu.taud.sf2");
    }
  });

test("bnkbank: list patches + build bank + merge into a project", () => {
  const bnk = { path: "/in.bnk", bytes: IMS_BANK };

  const listOut = runConverter(py, {
    script: BNKBANK_SOURCE,
    argv: ["list", "/in.bnk", "/out.json"],
    inputs: [bnk],
    output: "/out.json",
    onLog: () => {},
  });
  const patches = JSON.parse(Buffer.from(listOut).toString());
  assert.deepEqual(patches, [{ index: 0, name: "LEAD" }, { index: 1, name: "bass" }]);

  const sel = JSON.stringify([0, 1]);
  const tsii = runConverter(py, {
    script: BNKBANK_SOURCE,
    argv: ["build", "/in.bnk", "/sel.json", "/out.tsii"],
    inputs: [bnk, { path: "/sel.json", bytes: new TextEncoder().encode(sel) }],
    output: "/out.tsii",
    onLog: () => {},
  });
  const src = new Document(parseTaud(tsii));
  assert.equal(src.kind, "tsii");
  const topLevel = src.usedInstrumentSlots().filter((s) => s <= 255);
  assert.equal(topLevel.length, 2, "one OPL instrument per selected patch");
  for (const slot of topLevel) assert.ok(src.instruments[slot].isOpl);
  assert.equal(src.instrumentName(topLevel[0]), "LEAD");
  assert.equal(src.instrumentName(topLevel[1]), "bass");

  // merge into a real project through the same pipeline the UI uses
  const dest = new Document(parseTaud(readFileSync(root + "test/corpus/WHEN.taud")));
  const before = Buffer.from(dest.toBytes());
  const undo = new UndoStack(dest);
  const plan = planImport(dest, src, topLevel);
  assert.ok(!plan.error, plan.error);
  undo.apply(importBankOp(plan));
  const lead = plan.slotMap.get(topLevel[0]);
  assert.equal(dest.instrumentName(lead), "LEAD");
  assert.ok(dest.instruments[lead].isOpl, "still an OPL instrument after the merge");
  assert.equal(dest.instruments[lead].opl.feedback, 4, "…with its patch intact");
  undo.undo();
  assert.ok(Buffer.from(dest.toBytes()).equals(before), "undo byte-exact");
});

test("midi2taud with GeneralUser-GS → parseable document (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const out = convert("M_E1M1.mid");
    const doc = new Document(parseTaud(out));
    assert.equal(doc.kind, "taud");
    assert.ok(doc.songs[0].patterns.length > 0);
    const used = doc.usedInstrumentSlots();
    assert.ok(used.length > 0);
    // E1M1 layers presets → expect at least one Metainstrument, like the
    // corpus M_E1M1.taud built by the same converter natively
    assert.ok(used.some((s) => doc.instruments[s].isMeta));

    // Item 77: the converter pins MIDI key 60 to noteVal 0x5000, and key 60 is
    // concert middle C — so it must DECLARE concert. Declaring the tracker
    // default (C9 @ 8363) would now drag the whole song 1.87 cents flat, since
    // the engine no longer ignores these fields. A4 @ 440 is also the
    // exact-identity pair, so this render is unchanged by tuning existing.
    assert.equal(doc.songs[0].tuningBaseNote, 0x5c00, "must declare A4");
    assert.equal(doc.songs[0].tuningFreq, 440, "must declare 440 Hz");
    assert.ok(Object.is(tuningRatioOf(doc.songs[0].tuningBaseNote, doc.songs[0].tuningFreq), 1.0),
      "a concert declaration must be the exact-identity tuning");
  });

// Item 253 — every converter numbers its patterns LANE BY LANE (lane 1's in
// cue order from $0000, each next lane from a round number), the order
// Microtone's own Renumber gives; a part resting through a cue plays nothing
// there ($7FFF) rather than a blank pattern, wherever that sounds the same.
/** The pattern numbers in the order they first appear, lane by lane. */
function laneMajorFirsts(song) {
  const seen = new Set(), order = [];
  const lanes = song.cues.reduce((n, w) => Math.max(n, w.length), 0);
  for (let ch = 0; ch < lanes; ch++) {
    for (const w of song.cues) {
      const p = w[ch] & 0x7fff;
      if (p !== CUE_EMPTY && !seen.has(p)) { seen.add(p); order.push(p); }
    }
  }
  return order;
}
const isBlankPat = (bytes) => bytes.every((b, i) => b === (i % 16 === 8 ? 0x33 : 0));

test("tracker converters number their patterns lane by lane (item 253)", () => {
  for (const f of ["milky.xm", "TUTE.IT", "alternate past (31edo).mod"]) {
    for (const song of parseTaud(convert(f)).songs) {
      const firsts = laneMajorFirsts(song);
      assert.equal(firsts[0], 0, `${f}: the first lane's first pattern is $0000`);
      assert.ok(firsts.every((p, i) => i === 0 || p > firsts[i - 1]),
        `${f}: numbers rise lane by lane (${firsts.slice(0, 12).join(",")}…)`);
    }
  }
});

test("midi2taud numbers lane by lane and rests on $7FFF, not a blank $0000 (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    for (const opts of [{}, { keepDuplicatePatterns: true }]) {
      const song = parseTaud(convert("M_E1M1.mid", opts)).songs[0];
      const firsts = laneMajorFirsts(song);
      assert.equal(firsts[0], 0);
      assert.ok(firsts.every((p, i) => i === 0 || p > firsts[i - 1]), "numbers rise lane by lane");
      assert.ok(!isBlankPat(song.patterns[0]), "pattern $0000 is the first lane's music, not a filler");
      const rests = song.cues.reduce((n, w) => n + [...w.slice(0, song.numVoices)]
        .filter((x) => (x & 0x7fff) === CUE_EMPTY).length, 0);
      assert.ok(rests > 0, "a resting part leaves its slot empty");
    }
  });

test("midi2taud --rpb pins the grid: more rows-per-beat → more rows (item 62; skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const totalRows = (bytes) =>
      new Document(parseTaud(bytes)).songs[0].patterns
        .reduce((n, p) => n + (p ? p.length : 0), 0);
    const rows2 = totalRows(convert("M_E1M1.mid", { rpb: 2 }));
    const rows16 = totalRows(convert("M_E1M1.mid", { rpb: 16 }));
    // rows = beats × rpb (a pinned rpb is not bumped), so 16 rpb yields
    // materially more rows than 2 — proof the --rpb flag reached the converter.
    assert.ok(rows2 > 0 && rows16 > 0, "both conversions produced rows");
    assert.ok(rows16 > rows2 * 2,
      `expected 16-rpb (${rows16}) to far exceed 2-rpb (${rows2})`);
  });

/** A minimal SMF-0 whose notes last only `len` MIDI ticks — the shape a
 *  sequencer writes for GM percussion, which ignores note-off. Synthesised
 *  rather than shipped as a corpus binary so the durations under test are
 *  visible right here. One beat apart, a distinct melodic pitch each, a snare
 *  alongside every one of them, and a final note the SOURCE itself gives no
 *  length: on and off on one tick. */
function makeShortNoteMidi({ tpq = 480, len = 3, count = 8 } = {}) {
  const ev = [];
  const varlen = (n) => {
    const b = [n & 0x7f];
    n >>= 7;
    while (n > 0) { b.unshift((n & 0x7f) | 0x80); n >>= 7; }
    return b;
  };
  let last = 0;
  const at = (tick, ...bytes) => { ev.push(...varlen(tick - last), ...bytes); last = tick; };
  at(0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);   // 500000 µs/quarter = 120 BPM
  at(0, 0xc0, 0x00);                            // ch0  → Grand Piano
  at(0, 0xc9, 0x00);                            // ch9  → standard kit
  for (let i = 0; i < count; i++) {
    const t = i * tpq;
    at(t, 0x90, 60 + i, 100);
    at(t, 0x99, 38, 100);                       // snare, same instant
    at(t + len, 0x80, 60 + i, 0);
    at(t + len, 0x89, 38, 0);
  }
  const z = count * tpq;                        // no length: on and off together
  at(z, 0x90, 72, 100);
  at(z, 0x80, 72, 0);
  at(z + tpq, 0xff, 0x2f, 0x00);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (tpq >> 8) & 0xff, tpq & 0xff];
  const trk = [0x4d, 0x54, 0x72, 0x6b,
    (ev.length >>> 24) & 0xff, (ev.length >>> 16) & 0xff,
    (ev.length >>> 8) & 0xff, ev.length & 0xff];
  return new Uint8Array([...head, ...trk, ...ev]);
}

test("midi2taud keeps notes only a few MIDI ticks long (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    // 3 ticks at 480 PPQ is a fortieth of a fine tick on the grid the picker
    // chooses here (rpb 4 x speed 6 = 24 per beat, so 20 MIDI ticks each), so
    // every one of these notes used to round to zero length and be DROPPED —
    // this exact file converted to "MIDI contains no playable notes". The floor
    // holds anything the source gave a duration at one fine tick.
    const COUNT = 8;
    const out = runConverter(py, {
      script: "midi2taud.py",
      argv: buildArgv({ isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud" }),
      inputs: [
        { path: "/in.mid", bytes: makeShortNoteMidi({ len: 3, count: COUNT }) },
        { path: "/sf.sf2", bytes: readFileSync(sf2Path) },
      ],
      output: "/out.taud",
      onLog: () => {},
    });
    const cells = triggerCells(parseTaud(out));
    assert.equal(cells.length, COUNT * 2 + 1,
      `every 3-tick note survives: ${COUNT} melodic + ${COUNT} drum, and the one of no length`);

    // The melodic run is eight ASCENDING pitches, one per beat — so this also
    // says the rescued notes kept their own pitch and their own place, rather
    // than being smeared onto one row.
    const notes = [...new Set(cells.map((c) => c.note))].sort((a, b) => a - b);
    assert.equal(notes.length, COUNT + 2, "8 melodic pitches, the snare's and the last note's");
    const melodic = notes.slice(-COUNT - 1);
    for (let i = 1; i < melodic.length; i++) {
      assert.ok(melodic[i] > melodic[i - 1], "the melodic pitches ascend");
    }

    // …and so does a note the SOURCE gave no length, as a synth sounds it. Its
    // key 72 is an exact octave above middle C: $6000, above all eight.
    assert.equal(notes.at(-1), 0x6000, `pitches ${notes.map((n) => n.toString(16))}`);
  });

test("midi2taud: a note-off on the tick a key is struck again is the older note's; a note of no length is held one tick", () => {
  // [tick, note-on velocity or 0 for a note-off] on one key, 480 ticks a beat of
  // 24 fine ticks → [start, end, velocity] in fine ticks
  const song = (events, { pedal = [], end = 4800, channel = 0 } = {}) => {
    const evs = [...events.map(([t, v], i) => [t, i, v ? ["on", channel, 60, v] : ["off", channel, 60]]),
      ...pedal.map(([t, v]) => [t, -1, ["cc", channel, 64, v]]), [end, 1000, ["eot"]]].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return JSON.parse(py.runPython(`
import json, midi2taud
json.dumps([[n.start_ft, n.end_ft, n.vel] for n in midi2taud.extract_song(('ppq', 480),
    [(t, i, tuple(e)) for t, i, e in json.loads(${JSON.stringify(JSON.stringify(evs))})], 4, 6).notes])`));
  };
  const B = 480;
  // struck over: the first note-off ends the older note, the second this one
  assert.deepEqual(song([[0, 90], [B, 100], [B, 0], [3 * B, 0]]), [[0, 24, 90], [24, 72, 100]]);
  // two tracks on the channel, the older note's end twice over
  assert.deepEqual(song([[0, 80], [0, 90], [B, 0], [B, 100], [B, 0], [2 * B, 0]]), [[0, 24, 90], [24, 48, 100]]);
  // three deep: each note-off finds the oldest
  assert.deepEqual(song([[0, 80], [B, 90], [2 * B, 100], [2 * B, 0], [2 * B, 0], [4 * B, 0]]),
    [[0, 24, 80], [24, 48, 90], [48, 96, 100]]);
  // no note-off of its own to come: it has no length, and is held one fine tick
  assert.deepEqual(song([[0, 90], [B, 100], [B, 0], [3 * B, 70], [4 * B, 0]]), [[0, 24, 90], [24, 25, 100], [72, 96, 70]]);
  // nothing older sounded: a note-off much later is not this note's
  assert.deepEqual(song([[B, 100], [B, 0], [8 * B, 0]]), [[24, 25, 100]]);
  assert.deepEqual(song([[B, 100], [B, 0]], { channel: 9 }), [[24, 25, 100]], "a drum too");
  // struck three times on one tick: one note, the loudest; none where another begins there
  assert.deepEqual(song([[B, 50], [B, 0], [B, 90], [B, 0], [B, 70], [B, 0]]), [[24, 25, 90]]);
  assert.deepEqual(song([[B, 100], [B, 0], [B, 60], [2 * B, 0]]), [[24, 48, 60]]);
  // the pedal holds a note of no length as it holds any other
  assert.deepEqual(song([[B, 100], [B, 0]], { pedal: [[0, 127], [4 * B, 0]] }), [[24, 96, 100]]);
  // an overlap that ends later is as it was: the first note-off after a strike ends it
  assert.deepEqual(song([[0, 90], [B, 100], [2 * B, 0], [3 * B, 0]]), [[0, 24, 90], [24, 48, 100]]);
});

/** A phrase played by hand: eight notes a beat apart on ONE pitch, every onset
 *  and every release a few ticks off the grid, plus a flam — a ninth strike of
 *  the same key two ticks after the fourth, which quantising must fold into it
 *  rather than leave overlapping. */
function makeRaggedMidi({ tpq = 480, count = 8 } = {}) {
  const ev = [];
  const varlen = (n) => {
    const b = [n & 0x7f];
    n >>= 7;
    while (n > 0) { b.unshift((n & 0x7f) | 0x80); n >>= 7; }
    return b;
  };
  const events = [];
  const at = (tick, ...bytes) => events.push([tick, bytes]);
  at(0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);   // 120 BPM
  at(0, 0xc0, 0x00);
  const slopOn = [0, 23, -17, 31, -9, 14, -28, 6];
  const slopOff = [-19, 12, 27, -31, 8, -14, 21, -6];
  for (let i = 0; i < count; i++) {
    const on = Math.max(0, i * tpq + slopOn[i]);
    at(on, 0x90, 60, 100);
    at(on + tpq - 40 + slopOff[i], 0x80, 60, 0);
  }
  // The flam: two strikes of one key 30 ticks apart, each properly closed, so
  // both survive extraction as notes in their own right. At 480 PPQ on the grid
  // the picker chooses here they are 1.5 fine ticks apart and land on the SAME
  // grid point, which is the overlap this pass has to fold.
  const f = count * tpq;
  at(f, 0x90, 60, 100);
  at(f + 20, 0x80, 60, 0);
  at(f + 30, 0x90, 60, 100);
  at(f + 400, 0x80, 60, 0);
  at((count + 1) * tpq, 0xff, 0x2f, 0x00);
  events.sort((a, b) => a[0] - b[0]);
  let last = 0;
  for (const [tick, bytes] of events) { ev.push(...varlen(tick - last), ...bytes); last = tick; }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (tpq >> 8) & 0xff, tpq & 0xff];
  const trk = [0x4d, 0x54, 0x72, 0x6b,
    (ev.length >>> 24) & 0xff, (ev.length >>> 16) & 0xff,
    (ev.length >>> 8) & 0xff, ev.length & 0xff];
  return new Uint8Array([...head, ...trk, ...ev]);
}

/** Every cell carrying a note event, trigger or key-off, with its S $Dx delay. */
function noteCells(doc) {
  const out = [];
  for (const song of doc.songs) {
    for (const pat of song.patterns) {
      for (let r = 0; r < 64; r++) {
        const c = wideCell(pat, r);
        if (c.word === 0) continue;
        const sd = (op, arg) => (op === 0x1c && ((arg >>> 12) & 0xf) === 0xd ? (arg >>> 8) & 0xf : 0);
        const delay = sd(c.op, c.arg) || sd(c.op2, c.arg2);
        out.push({ note: c.note, delay, keyoff: c.word === 1, trigger: c.word >= 0x20 });
      }
    }
  }
  return out;
}

test("midi2taud --quantise snaps note ENDS too, and folds the overlaps it makes (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const count = 8;
    const midi = makeRaggedMidi({ count });
    const run = (opts) => runConverter(py, {
      script: "midi2taud.py",
      argv: buildArgv({ isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2",
                        outPath: "/out.taud", ...opts }),
      inputs: [{ path: "/in.mid", bytes: midi }, { path: "/sf.sf2", bytes: readFileSync(sf2Path) }],
      output: "/out.taud",
      onLog: () => {},
    });

    // Played as written, the ragged RELEASES need sub-row delays to express —
    // that residue is the thing end-quantisation removes.
    const played = noteCells(parseTaud(run({})));
    assert.ok(played.some((c) => c.keyoff && c.delay > 0),
      "premise: the unquantised import delays some key-offs into the row");

    const snapped = noteCells(parseTaud(run({ quantise: "row" })));
    assert.deepEqual(snapped.filter((c) => c.delay > 0), [],
      "on the row grid nothing needs a delay — onsets AND key-offs land on rows");
    assert.ok(snapped.some((c) => c.keyoff), "…and the key-offs are still there");

    // The flam is a ninth strike of the SAME key two ticks after the fourth.
    // Quantised onto one grid point it is one strike, not two overlapping ones,
    // so the triggers come back to the eight notes of the phrase.
    assert.equal(played.filter((c) => c.trigger).length, count + 2,
      "premise: the phrase plus BOTH halves of the flam");
    assert.equal(snapped.filter((c) => c.trigger).length, count + 1,
      "the flam's two strikes folded into the one grid point they share");
  });

test("midi2taud --quantise puts every onset on a row (item 168; skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    // S $Dx is the ONLY way a Taud pattern can say "this note starts part way
    // through the row", so it is the exact residue of off-grid timing: a
    // conversion quantised onto the row grid cannot need one, and an
    // unquantised conversion of the same MIDI does.
    // (In either effect column: midi2taud writes it in the second, item 361. A
    // delay of no ticks is a key-off inside the note's own row: its onset is on it.)
    const sd = (op, arg) => op === 0x1c && ((arg >>> 12) & 0xf) === 0xd && ((arg >>> 8) & 0xf) > 0;
    const subRowDelays = (bytes) => triggerCells(parseTaud(bytes))
      .filter((c) => sd(c.op, c.arg) || sd(c.op2, c.arg2)).length;

    const played = subRowDelays(convert("M_E1M1.mid"));
    assert.ok(played > 0, "premise: the unquantised import carries note delays");
    // …all of them in the second effect column, so the first stays free.
    assert.equal(triggerCells(parseTaud(convert("M_E1M1.mid"))).filter((c) => sd(c.op, c.arg)).length, 0,
      "midi2taud puts every S $Dx in the second effect column (item 361)");
    assert.equal(subRowDelays(convert("M_E1M1.mid", { quantise: "row" })), 0,
      "--quantise row leaves no sub-row timing to express");
    // "auto" picks the subdivision the onsets already use, which is never finer
    // than the row grid the picker chose for them.
    assert.equal(subRowDelays(convert("M_E1M1.mid", { quantise: "auto" })), 0,
      "--quantise auto lands on rows too");
    // …and strength 0 is a no-op, which is what makes the strength dial safe.
    assert.equal(subRowDelays(convert("M_E1M1.mid", { quantise: "row", quantiseStrength: 0 })),
      played, "strength 0 moves nothing");
  });

test("midi2taud infers the grid a mis-tempoed MIDI is really written on (item 183)", () => {
  // The canonical shape of the fault: PPQ 480 and a declared 100 BPM, but the
  // music's beat is 576 ticks — 1.2 quarter notes — so nothing in the file lines
  // up with a bar. The beat is really 0.72 s, i.e. 83⅓ BPM, and the rescale that
  // makes it one quarter note is x5/6.
  const r = realignProbe(`
ons = []
for bar in range(24):
    for b in range(4):
        t = (bar * 4 + b) * 576
        ons.append(t)
        if b % 2 == 0:
            ons.append(t + 288)
div, merged = events(480, 100, ons)
d = M.detect_musical_grid(div, merged)
out = {"bpm": d["bpm"], "ratio": d["ratio"], "beat": d["beat"],
       "coherence": d["coherence"], "deviation": d["deviation"]}
`).out;
  assert.ok(Math.abs(r.bpm - 250 / 3) < 0.01, `detected ${r.bpm} BPM, want 83.33`);
  assert.ok(Math.abs(r.ratio - 5 / 6) < 1e-4, `ratio ${r.ratio}, want 0.8333`);
  assert.ok(Math.abs(r.beat - 576) < 0.05, `beat ${r.beat} ticks, want 576`);
  // An exactly-gridded input has nothing for the fit to be uncertain about.
  assert.ok(r.coherence > 0.99, `coherence ${r.coherence}`);
  assert.ok(r.deviation < 0.01, `deviation ${r.deviation}`);
});

test("midi2taud realignment is inert on a MIDI already on its own grid (item 183)", () => {
  // The safety property the auto mode lives or dies by: a healthy file must come
  // out of --realign-tempo auto untouched, not rescaled by 0.99-something.
  const r = realignProbe(`
div, merged = events(480, 120, [i * 240 for i in range(200)])
d = M.detect_musical_grid(div, merged)
same = M.realign_tempo(div, merged, 'auto')
out = {"bpm": d["bpm"], "ratio": d["ratio"], "unchanged": same == merged}
`);
  assert.ok(Math.abs(r.out.bpm - 120) < 0.01, `detected ${r.out.bpm} BPM, want 120`);
  // The coherence sweep lands on the grid to within its own float noise, so the
  // ratio is 1 to about seven digits rather than exactly — orders of magnitude
  // inside the tolerance that decides there is nothing to do.
  assert.ok(Math.abs(r.out.ratio - 1) < 1e-5, `ratio ${r.out.ratio}, want 1`);
  assert.ok(r.out.unchanged, "a file already on the grid must not be rewritten");
  // The converter's own -v diagnostics share this stream; what must NOT be here
  // is the line that announces a rewrite to somebody who did not ask for -v.
  assert.ok(!/^note:/m.test(r.stderr), `it claimed to act: ${r.stderr}`);
});

test("midi2taud --realign-tempo BPM rescales ticks and tempo together (item 183)", () => {
  // Both halves move by the same factor, which is what keeps the performance
  // where it was in real time: the last event lands at the same second.
  const r = realignProbe(`
div, merged = events(480, 100, [i * 480 for i in range(11)])
before = merged[-1][0] / 480 * 60.0 / 100.0
out2 = M.realign_tempo(div, merged, 150.0)
tempo = [e[2][1] for e in out2 if e[2][0] == 'tempo']
after = out2[-1][0] / 480 * 60.0 / tempo[0]
out = {"lastTick": out2[-1][0], "wasLastTick": merged[-1][0], "tempo": tempo,
       "before": before, "after": after}
`).out;
  assert.deepEqual(r.tempo, [150]);
  assert.equal(r.lastTick, r.wasLastTick * 1.5);
  assert.ok(Math.abs(r.before - r.after) < 1e-9,
    `${r.before}s became ${r.after}s — the rescale must preserve real time`);
});

test("midi2taud realignment gives a tempo-less MIDI the tempo it now plays at (item 183)", () => {
  // Nothing to scale means nothing declares the new timeline's speed, so the
  // 120 BPM the file was riding by default has to be written down, scaled.
  const r = realignProbe(`
div, merged = events(480, 120, [i * 480 for i in range(11)], tempo=False)
out2 = M.realign_tempo(div, merged, 90.0)
out = {"tempos": [(e[0], e[2][1]) for e in out2 if e[2][0] == 'tempo'],
       "firstIsTempo": out2[0][2][0] == 'tempo'}
`).out;
  assert.deepEqual(r.tempos, [[0, 90]]);
  assert.ok(r.firstIsTempo, "the inserted tempo must sort ahead of the notes it governs");
});

test("midi2taud realignment refuses a MIDI with no grid at all (item 183)", () => {
  // Onsets at random intervals are not a mis-tempoed grid, they are no grid.
  // Auto has to say so and leave the timeline alone rather than invent a beat.
  const r = realignProbe(`
import random
random.seed(3)
t = 0
ons = []
for _ in range(300):
    t += random.randint(37, 611)
    ons.append(t)
div, merged = events(480, 120, ons)
d = M.detect_musical_grid(div, merged)
same = M.realign_tempo(div, merged, 'auto')
out = {"coherence": d["coherence"], "unchanged": same == merged}
`);
  assert.ok(r.out.coherence < 0.3, `coherence ${r.out.coherence} should be far from a grid`);
  assert.ok(r.out.unchanged, "a gridless MIDI must be left exactly as it was");
  assert.match(r.stderr, /no consistent grid/);
});

test("midi2taud --realign-tempo auto leaves a well-formed MIDI byte-identical (item 183; skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" }, () => {
    // The end of the same safety property, through the whole converter: E1M1
    // declares 220 BPM and means it, so asking for realignment must produce the
    // very same file as not asking.
    assert.deepEqual(convert("M_E1M1.mid", { realign: "auto" }),
                     convert("M_E1M1.mid"),
      "--realign-tempo auto must be a no-op on a MIDI whose beat IS its quarter note");
  });

test("midi2taud --no-dedup-patterns unshares patterns without changing the song (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const song = (bytes) => parseTaud(bytes).songs[0];
    const pooled = song(convert("M_E1M1.mid"));                              // default
    const unshared = song(convert("M_E1M1.mid", { keepDuplicatePatterns: true }));

    // The cue sheet is the same shape either way — only what its words POINT AT
    // changes, so walk both cue×lane grids and compare the pattern each cell
    // resolves to. Byte-identical everywhere ⇒ the song is note-for-note the same.
    assert.equal(unshared.cues.length, pooled.cues.length);
    const cellAt = (s, c, ch) => {
      const w = s.cues[c][ch] & CUE_EMPTY;
      return w === CUE_EMPTY ? "-" : Buffer.from(s.patterns[w]).toString("hex");
    };
    for (let c = 0; c < pooled.cues.length; c++) {
      for (let ch = 0; ch < pooled.cues[c].length; ch++) {
        assert.equal(cellAt(unshared, c, ch), cellAt(pooled, c, ch),
          `cue ${c} channel ${ch} differs`);
      }
    }

    // How often each pattern index is referenced. Pooling MUST produce reuse on
    // a song this repetitive (E1M1's silent columns alone repeat), and the flag
    // MUST remove all of it: one private pattern per occupied cue×lane cell.
    const refCounts = (s) => {
      const n = new Map();
      for (const words of s.cues) {
        for (const w of words) {
          const p = w & CUE_EMPTY;
          if (p !== CUE_EMPTY) n.set(p, (n.get(p) ?? 0) + 1);
        }
      }
      return n;
    };
    const pooledRefs = refCounts(pooled), unsharedRefs = refCounts(unshared);
    assert.ok([...pooledRefs.values()].some((n) => n > 1),
      "the default build should share at least one pattern between cues");
    assert.deepEqual([...unsharedRefs.values()].filter((n) => n > 1), [],
      "--no-dedup-patterns must leave no pattern referenced twice");
    // Same number of occupied cells, spread over strictly more patterns.
    assert.equal(unsharedRefs.size, [...pooledRefs.values()].reduce((a, b) => a + b, 0));
    assert.ok(unshared.patterns.length > pooled.patterns.length,
      `unshared (${unshared.patterns.length}) should exceed pooled (${pooled.patterns.length})`);
    assert.ok(unshared.patterns.length <= NUM_PATTERNS_MAX);
  });

test("midi2taud keeps every zone by default; --trim-unused-patches drops the untriggered ones (item 75; skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const patchCount = (bytes) => {
      const doc = new Document(parseTaud(bytes));
      return doc.usedInstrumentSlots()
        .reduce((n, s) => n + (doc.instruments[s].extraPatches?.length ?? 0), 0);
    };
    const full = convert("M_E1M1.mid");                          // default: no flag
    const trimmed = convert("M_E1M1.mid", { trimPatches: true });
    const nFull = patchCount(full), nTrim = patchCount(trimmed);
    // The default now carries each preset's whole zone map, so it must hold
    // strictly more patches than the trim-to-triggered build.
    assert.ok(nTrim > 0, "the trimmed build still has patches");
    assert.ok(nFull > nTrim, `default (${nFull}) should keep more patches than trimmed (${nTrim})`);
    // The extra patches are INERT for this song: the notes it actually plays are
    // untriggered-patch-free either way, so both banks must render identically.
    const render = (bytes) => {
      const doc = new Document(parseTaud(bytes));
      const eng = new TaudEngine();
      loadIntoEngine(eng, doc.toRenderable(0), 0);
      eng.setMasterVolume(0, 255);
      eng.setCuePosition(0, 0);
      eng.play(0);
      const out = new Uint8Array(TRACKER_CHUNK * 2);
      const acc = [];
      // ~2 s of audio: enough for every voice to speak, cheap to compare.
      for (let i = 0; i < 500; i++) { eng.renderChunk(0, out); acc.push(...out); }
      return acc;
    };
    assert.deepEqual(render(full), render(trimmed),
      "untriggered patches must not change what the song sounds like");
  });

// ── stereo samples (item 90) ───────────────────────────────────────────────

test("it2taud keeps an IT stereo sample as a stereo pair, --mono-samples folds it", () => {
  // TUTE-stereo.it is TUTE.IT with sample 1 ("Low Strings") turned into a
  // stereo sample whose right lane is the left inverted about the DC centre.
  const stereoDoc = new Document(parseTaud(convert("TUTE-stereo.it")));
  const monoDoc = new Document(parseTaud(convert("TUTE.IT")));

  const list = stereoDoc.sampleList();
  const pair = list.filter(isStereoSample);
  assert.equal(pair.length, 1, "exactly one sample came through stereo");
  assert.equal(pair[0].name, "Low Strings");
  assert.deepEqual(sampleSpans(pair[0]).length, 2);

  // Both lanes are pooled, and they genuinely differ.
  const [l, r] = sampleSpans(pair[0]);
  let diff = 0;
  for (let i = 0; i < pair[0].len; i++) {
    if (stereoDoc.sampleBin[l.ptr + i] !== stereoDoc.sampleBin[r.ptr + i]) diff++;
  }
  assert.ok(diff > pair[0].len * 0.9, `channels must differ (${diff}/${pair[0].len})`);

  // The census still names one sample per pair — same list as the mono file.
  assert.deepEqual(list.map((s) => s.name), monoDoc.sampleList().map((s) => s.name));

  // The instrument that plays it carries an 's' patch, and it sounds in stereo.
  const eng = new TaudEngine();
  loadIntoEngine(eng, parseTaud(convert("TUTE-stereo.it")));
  const slot = stereoDoc.usedInstrumentSlots()
    .find((s) => (stereoDoc.instruments[s].extraPatches ?? []).some(patchIsStereo));
  assert.ok(slot, "some instrument carries the stereo patch");
  eng.setMasterVolume(0, 255);
  eng.jamNote(0, 0, 0x5000, slot);
  assert.equal(eng.playheads[0].trackerState.voices[0].activeChanCount, 2);
  const out = new Uint8Array(TRACKER_CHUNK * 2);
  let spread = 0, level = 0, n = 0;
  for (let c = 0; c < 20; c++) {
    eng.renderChunk(0, out);
    const ts = eng.playheads[0].trackerState;
    for (let i = 0; i < ts.mixLeft.length; i++) {
      spread += Math.abs(ts.mixLeft[i] - ts.mixRight[i]);
      level += Math.abs(ts.mixLeft[i]);
      n++;
    }
  }
  assert.ok(level / n > 0.001, "the note must sound");
  assert.ok(spread / n > level / n * 0.5, "left and right must differ");

  // --mono-samples reproduces the old downmix: no stereo, no extra pool bytes.
  const folded = new Document(parseTaud(runConverter(py, {
    script: "it2taud.py",
    argv: ["/in.it", "/out.taud", "-v", "--mono-samples"],
    inputs: [{ path: "/in.it", bytes: readFileSync(importDir + "TUTE-stereo.it") }],
    output: "/out.taud",
    onLog: () => {},
  })));
  assert.equal(folded.sampleList().filter(isStereoSample).length, 0);
});

test("midi2taud --stereo-samples imports SF2 pairs as stereo (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const run = (extra) => new Document(parseTaud(runConverter(py, {
      script: "midi2taud.py",
      argv: buildArgv({
        isMidi: true, inPath: "/in.mid", sf2Path: "/sf.sf2", outPath: "/out.taud",
        ...extra,
      }),
      inputs: [
        { path: "/in.mid", bytes: readFileSync(importDir + "M_E1M1.mid") },
        { path: "/sf.sf2", bytes: readFileSync(sf2Path) },
      ],
      output: "/out.taud",
      onLog: () => {},
    })));
    const poolBytes = (doc) =>
      doc.sampleList().reduce((n, e) => n + e.len * sampleSpans(e).length, 0);

    const mono = run({});
    assert.equal(mono.sampleList().filter(isStereoSample).length, 0,
      "mono stays the default for MIDI imports");
    const stereo = run({ stereoSamples: true });
    // Whether GeneralUser's presets use stereo pairs at all is the SF2's
    // business; the invariants are that the flag never loses samples, never
    // shrinks the pool, and that any stereo entry is a genuine two-span pair
    // the engine will play as such.
    assert.equal(stereo.sampleList().length, mono.sampleList().length);
    assert.ok(poolBytes(stereo) >= poolBytes(mono));
    for (const e of stereo.sampleList().filter(isStereoSample)) {
      assert.equal(sampleSpans(e).length, 2);
      assert.notEqual(e.chanPtrs[0], e.ptr);
    }
    for (const slot of stereo.usedInstrumentSlots()) {
      for (const p of stereo.instruments[slot].extraPatches ?? []) {
        if (patchIsStereo(p)) assert.equal(p.chanPtrs.length, 1);
      }
    }
  });

test("sf2bank --stereo doubles the pool and marks the samples stereo (skips without the SF2)",
  { skip: !existsSync(sf2Path) && "GeneralUser-GS.sf2 not present in repo root" },
  () => {
    const sf2 = { path: "/sf.sf2", bytes: readFileSync(sf2Path) };
    const sel = JSON.stringify([[0, 0]]); // Grand Piano
    const build = (extra) => new Document(parseTaud(runConverter(py, {
      script: SF2BANK_SOURCE,
      argv: ["build", "/sf.sf2", "/sel.json", "/out.tsii", "--bpm", "125", ...extra],
      inputs: [sf2, { path: "/sel.json", bytes: new TextEncoder().encode(sel) }],
      output: "/out.tsii",
      onLog: () => {},
    })));
    const poolBytes = (doc) =>
      doc.sampleList().reduce((n, e) => n + e.len * sampleSpans(e).length, 0);

    const mono = build([]);
    const stereo = build(["--stereo"]);
    assert.equal(mono.sampleList().filter(isStereoSample).length, 0,
      "mono is still the default (item 90.1 is opt-in)");
    // GeneralUser's Grand Piano may or may not be built from stereo pairs; the
    // invariant either way is that --stereo never LOSES samples and never
    // shrinks the pool, and that any stereo entry costs exactly two spans.
    assert.equal(stereo.sampleList().length, mono.sampleList().length);
    assert.ok(poolBytes(stereo) >= poolBytes(mono));
    for (const e of stereo.sampleList().filter(isStereoSample)) {
      assert.equal(sampleSpans(e).length, 2);
      assert.notEqual(e.chanPtrs[0], e.ptr);
    }
  });

// ── AdLib / Iyagi Music Sound (item 171) ─────────────────────────────────────
//
// An .ims stores nothing but nine-character patch NAMES, so both halves are
// built here rather than committed: the format is small enough that writing it
// out documents it, and a fixture pair would only be two more opaque blobs.

test("converterFor knows which formats need an instrument bank", () => {
  assert.equal(converterFor("SONG.IMS").script, "ims2taud.py");
  assert.ok(converterFor("SONG.IMS").needsBank);
  assert.ok(!converterFor("song.xm").needsBank);
  assert.ok(!converterFor("song.mid").needsBank);
});

test("buildArgv passes AdLib banks most-specific-first", () => {
  assert.deepEqual(
    buildArgv({ needsBank: true, inPath: "/in.ims", outPath: "/out.taud",
                bankPaths: ["/bank0.bnk", "/bank1.bnk"] }),
    ["/in.ims", "/out.taud", "-v", "--warnings", "-b", "/bank0.bnk", "-b", "/bank1.bnk"]);
  // No bank paths is still a legal argv — the converter warns and goes silent.
  assert.deepEqual(buildArgv({ needsBank: true, inPath: "/in.ims", outPath: "/out.taud" }),
    ["/in.ims", "/out.taud", "-v", "--warnings"]);
});

test("ims2taud: an AdLib song plus its bank → a playable OPL-instrument document", () => {
  const bytes = convert("song.ims", { bytes: IMS_SONG, banks: [IMS_BANK] });
  const doc = parseTaud(bytes);
  assert.equal(doc.kind, "taud");
  assert.equal(doc.songs.length, 1);
  const song = doc.songs[0];
  // Melodic mode is nine OPL voices, and lane IS voice in this format.
  assert.equal(song.numVoices, 9);
  // Concert pitch, declared the one way the engine reads as an exact identity:
  // A4 @ 440 renders without a bit disturbed, so the song is an ordinary
  // 12-TET one to work on rather than one tuned 0.6 cents off to the chip.
  assert.equal(song.tuningBaseNote, 0x5c00);
  assert.equal(song.tuningFreq, 440);
  assert.equal(tuningRatioOf(song.tuningBaseNote, song.tuningFreq), 1.0);
  // The Johab title survives as the project name — through the \uHHHH escape
  // convention names ride, since these titles are Korean by nature.
  assert.equal(unescapeName(doc.meta.projectName), "검은");

  // Every patch the song names becomes a type-8 OPL instrument: the chip's own
  // registers in place of a sample, nothing in the auxiliary bin and no pool.
  const d = new Document(doc);
  const opls = d.instruments.filter((inst) => inst && inst.isOpl);
  assert.equal(opls.length, 2, "one OPL instrument per patch");
  for (const inst of opls) {
    assert.equal(inst.opl.kind, OPL_KIND_2OP);
    assert.equal(inst.isMeta, false, "no layer table to resolve");
    assert.equal(inst.newNoteAction, 1, "a retrigger keys the same channel on, as the driver does");
  }
  assert.ok(!d.instruments.slice(256).some((i) => i && (i.isOpl || i.sampleLength > 0)),
    "nothing lives in the auxiliary bin");
  // A bank's `connection` is the register bit the other way up: 1 is FM.
  const lead = opls.find((i) => i.opl.feedback === 4);
  assert.ok(lead, "LEAD's feedback 4 is register 0xC0's own");
  assert.equal(lead.opl.cntA, 0);
  assert.equal(lead.opl.ops[0].tl, 20, "the modulator's total level, bit for bit");
});

test("ims2taud: the converted song actually sounds", () => {
  const peak = renderPeak(parseTaud(convert("song.ims", { bytes: IMS_SONG, banks: [IMS_BANK] })));
  assert.ok(peak > 0.02, `converted IMS rendered silence (peak ${peak})`);
});

test("ims2taud: an unresolved patch name is a silent slot, not a failure", () => {
  const song = makeIms({ title: JOHAB_TITLE, events: IMS_EVENTS,
                         names: ["NOSUCH", "ALSONOT"] });
  const bytes = convert("song.ims", { bytes: song, banks: [IMS_BANK] });
  const doc = parseTaud(bytes);
  assert.equal(doc.songs.length, 1);
});

test("ims2taud gives a cue a whole number of bars", () => {
  // A pattern holds 64 rows and a bar of twelve-rows-a-beat 4/4 is 48, so a flat
  // 64-row cue would straddle every bar line and the song would be unusable to
  // remix. The cue plays 48 and says so with LEN; the last one says "halt at 48",
  // which is one instruction rather than two sharing a cue's two words.
  const doc = parseTaud(convert("song.ims", { bytes: IMS_SONG_12RPB, banks: [IMS_BANK] }));
  const song = doc.songs[0];
  assert.equal(doc.meta.songMeta[0].beatPri, 12, "twelve rows to the beat");
  assert.equal(doc.meta.songMeta[0].beatSec, 48, "…and forty-eight to the bar");
  assert.equal(doc.meta.songMeta[0].notation, 120, "displayed as 12-TET");
  const LEN_48 = (0x02 << 8) | 47;               // rows − 1
  const HALT_AT_48 = (0x01 << 8) | 0x40 | 48;    // the row count itself
  const words = song.cues.map((c) => cueInstructionWords(c)[0]);
  assert.ok(words.length >= 2, `expected several cues, got ${words.length}`);
  for (const w of words.slice(0, -1)) assert.equal(w, LEN_48);
  assert.equal(words[words.length - 1], HALT_AT_48);
});

test("…and leaves a 64-row cue alone when the bar already fits", () => {
  // Eight rows a beat is 32 to the bar: two whole bars fit a pattern, so there
  // is nothing to shorten and no LEN to write.
  const doc = parseTaud(convert("song.ims", { bytes: IMS_SONG, banks: [IMS_BANK] }));
  assert.equal(doc.meta.songMeta[0].beatSec, 32);
  const words = doc.songs[0].cues.map((c) => cueInstructionWords(c)[0]);
  for (const w of words.slice(0, -1)) assert.equal(w, 0, "no LEN on a full-length cue");
  assert.equal(words[words.length - 1], 0x0100, "a plain HALT ends it");
});

// ── SOP / the Korean OPL3 tracker ────────────────────────────────────────────
//
// The .ims family's OPL3 sibling: twenty tracks, stereo panning, eight wave
// shapes and four-operator instruments. Everything below is built rather than
// committed for the same reason the .ims pair is — see test/fixtures/sop.js.

test("converterFor knows a .sop needs no bank", () => {
  assert.equal(converterFor("SONG.SOP").script, "sop2taud.py");
  // The one thing that separates it from its .ims sibling: a SOP CARRIES its
  // instruments, so asking for a .BNK would send the user after a file that
  // does not exist.
  assert.ok(!converterFor("SONG.SOP").needsBank);
  assert.deepEqual(
    buildArgv({ needsBank: false, isMidi: false, inPath: "/in.sop", outPath: "/out.taud" }),
    ["/in.sop", "/out.taud", "-v", "--warnings"]);
});

test("sop2taud: an OPL3 tracker song → a playable OPL-instrument document", () => {
  const doc = parseTaud(convert("song.sop", { bytes: SOP_SONG }));
  assert.equal(doc.kind, "taud");
  assert.equal(doc.songs.length, 1);
  const song = doc.songs[0];
  // Track IS lane in this format, and the two that carry events are the two
  // that get lanes — the eighteen empty ones past them are not written out.
  assert.equal(song.numVoices, 2);
  // Concert pitch, declared the one way the engine reads as an exact identity.
  assert.equal(song.tuningBaseNote, 0x5c00);
  assert.equal(song.tuningFreq, 440);
  assert.equal(tuningRatioOf(song.tuningBaseNote, song.tuningFreq), 1.0);
  assert.equal(unescapeName(doc.meta.projectName), "SOP FIXTURE");
  // Eight ticks a beat is eight ROWS a beat: the file was written on a
  // tracker's grid already, so nothing is recovered and nothing is quantised.
  assert.equal(doc.meta.songMeta[0].beatPri, 8);
  assert.equal(doc.meta.songMeta[0].beatSec, 32);

  const d = new Document(doc);
  const opls = d.instruments.filter((i) => i && i.isOpl);
  assert.equal(opls.length, 2, "one OPL instrument per instrument the song selects");
  for (const inst of opls) {
    // Note starts every block at C on F-number 343, and the key scaling reads
    // the block and the F-number, so the patch says which range it lives on.
    assert.equal(inst.opl.lowFnum, true, "on Note's F-number range");
    assert.equal(inst.opl.kind, OPL_KIND_2OP);
  }
  // §6: the credits share the instrument table with the instruments, and they
  // are the composer's own — unlike an .iss's four name fields, which hold tool
  // defaults far more often than people — so they survive as the project message.
  assert.equal(unescapeName(d.projectString("PMsg")), "by nobody at all");
});

test("sop2taud: the converted song actually sounds", () => {
  const peak = renderPeak(parseTaud(convert("song.sop", { bytes: SOP_SONG })));
  assert.ok(peak > 0.02, `converted SOP rendered silence (peak ${peak})`);
});

test("sop2taud: panning moves the LANE, not the note", () => {
  // §4.2's panning is a track setting that survives every note after it, which
  // is what `S $80xx` means and what the panning column — the per-NOTE axis —
  // does not. 0 is right and 2 is left, and the chip's stereo switches are hard,
  // so the two ends of Taud's 8-bit lane pan are the honest reading of them.
  const doc = parseTaud(convert("song.sop", { bytes: SOP_SONG }));
  const pans = [];
  for (const pat of doc.songs[0].patterns) {
    for (let r = 0; r < 64; r++) {
      const c = wideCell(pat, r);
      for (const [op, arg] of [[c.op, c.arg], [c.op2, c.arg2]]) {
        if (op === 28 && (arg & 0xff00) === 0x8000) pans.push(arg & 0xff);
      }
    }
  }
  assert.deepEqual(pans.sort(), [0x00, 0xff], "hard left, then hard right");
});

test("sop2taud: a four-operator instrument becomes a four-operator OPL instrument", () => {
  // §3.3: Note joins a channel pair because the channel-mode table says so and
  // never because of the instrument. Both of the fixture's tracks select the
  // same type-0 instrument, but only track 0 is joined: there all four operators
  // sound, and on track 1 the instrument's first operator pair plays alone.
  const doc = parseTaud(convert("wide.sop", { bytes: SOP_SONG_4OP }));
  const d = new Document(doc);
  const instOf = (lane) => d.instruments[laneCells(doc, lane).find((c) => c.inst !== 0).inst];
  const wide = instOf(0), narrow = instOf(1);
  assert.ok(wide.isOpl && narrow.isOpl);
  assert.notEqual(wide, narrow, "one instrument, played two ways, is two voices");
  assert.equal(wide.opl.kind, OPL_KIND_4OP);
  assert.equal(narrow.opl.kind, OPL_KIND_2OP);
  // The two halves' CNT bits, 0 and 1: `1 → 2, and 3 → 4`.
  assert.deepEqual([wide.opl.cntA, wide.opl.cntB], [0, 1]);
  assert.equal(wide.opl.feedback, 3);
  assert.equal(wide.opl.ops[3].ws, 5, "an OPL3 waveform, kept");
  assert.equal(narrow.opl.ops[0].tl, wide.opl.ops[0].tl, "…and the narrow one is its first pair");
  assert.equal(doc.songs[0].numVoices, 2, "both tracks sound");
  assert.ok(renderPeak(doc) > 0.02, "a four-operator voice that renders silence is a wrong connection");
});

test("sop2taud: rhythm mode puts the drums on tracks 6…10", () => {
  // §4.1: the twenty tracks are not a flat list. In a percussive file slots
  // 6…10 ARE the bass drum, snare, tom, cymbal and hi-hat — the chip's five
  // rhythm-mode drums, each of which an OPL instrument can be.
  const doc = parseTaud(convert("drums.sop", { bytes: SOP_SONG_RHYTHM }));
  assert.equal(doc.songs[0].numVoices, 11, "one melodic track and the five drums");
  const d = new Document(doc);
  const struck = (lane) => laneCells(doc, lane).find((c) => c.inst !== 0 && c.note >= 0x20);
  const kinds = [6, 7, 8, 9, 10].map((lane) => d.instruments[struck(lane).inst].opl.kind);
  assert.deepEqual(kinds, [OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TOM, OPL_KIND_TC, OPL_KIND_HH]);
  for (const lane of [6, 7, 8, 9, 10]) {
    assert.ok(d.instruments[struck(lane).inst].isPercussion, "a retuner leaves drums alone");
  }
  // Only the tom has a pitch of its own: the snare's channel — the hi-hat's —
  // sits seven semitones above it and the cymbal shares it, whatever note the
  // file wrote on those tracks.
  const tom = struck(8).note;
  assert.equal(struck(9).note, tom, "the cymbal on the tom's channel");
  assert.equal(struck(7).note, struck(10).note, "the snare and the hi-hat share a channel");
  assert.ok(Math.abs(struck(7).note - tom - 2389) < 40, "seven semitones above the tom, on Note's table");
  const hh = d.instruments[struck(10).inst].opl, tc = d.instruments[struck(9).inst].opl;
  // A partner detune is whole 4096-TET units; the notes carry sixteenths.
  assert.equal(hh.partnerDetune, Math.round(tom - struck(10).note), "the hi-hat's partner is the tom's channel");
  assert.equal(tc.partnerDetune, Math.round(struck(7).note - tom), "…the cymbal's the snare's");
  const peak = renderPeak(doc);
  assert.ok(peak > 0.02, `converted SOP drums rendered silence (peak ${peak})`);
});

test("sop2taud: sixteen rows a beat is a bar to the pattern", () => {
  // A pattern holds 64 rows and a 4/4 bar at sixteen ticks a beat is exactly
  // that, so one cue is one bar with no LEN to write — where the eight-a-beat
  // songs above are thirty-two and fit two bars each.
  const doc = parseTaud(convert("fine.sop", { bytes: SOP_SONG_16RPB }));
  assert.equal(doc.meta.songMeta[0].beatPri, 16);
  assert.equal(doc.meta.songMeta[0].beatSec, 64);
  const words = doc.songs[0].cues.map((c) => cueInstructionWords(c)[0]);
  assert.ok(words.length >= 2, `expected several cues, got ${words.length}`);
  for (const w of words.slice(0, -1)) assert.equal(w, 0, "no LEN on a full-length cue");
  assert.equal(words[words.length - 1], 0x0100, "a plain HALT ends it");
});

test("sop2taud: the chip's vibrato is the patch's own bit, not an auto-vibrato", () => {
  // A YM3812 operator's `vib` bit opts into a shared LFO at 6.078 Hz and ±7
  // cents. An OPL voice runs that LFO itself, on its playhead's chip clock, so
  // the bit travels in the patch and the instrument's auto-vibrato stays off —
  // when it was an auto-vibrato it once came out eight times too slow and
  // eleven times too deep.
  const doc = parseTaud(convert("vib.sop", { bytes: SOP_SONG_VIB }));
  const opls = new Document(doc).instruments.filter((i) => i && i.isOpl);
  const vib = opls.find((i) => i.opl.ops[0].vib && i.opl.ops[1].vib);
  const plain = opls.find((i) => !i.opl.ops[0].vib && !i.opl.ops[1].vib);
  assert.ok(vib && plain, "one patch with the bit on both operators, one without");
  assert.equal(vib.opl.deepVibrato, false, "the AdLib driver never sets the depth bit");
  for (const i of opls) {
    assert.equal(i.vibratoDepth, 0, "no auto-vibrato on an OPL instrument");
    assert.equal(i.vibratoSpeed, 0);
  }
});

/** One lane's cells in song order, as wideCell's records. A cue's rows past its
 *  LEN are blank on disk, so reading all 64 of each adds nothing. */
function laneCells(doc, lane) {
  const song = doc.songs[0];
  const out = [];
  for (const cue of song.cues) {
    // The sign bit of a cue entry is one bit of an instruction word, not part
    // of the pattern number.
    const pat = song.patterns[cue[lane] & 0x7fff];
    if (!pat) continue;
    for (let r = 0; r < 64; r++) out.push(wideCell(pat, r));
  }
  return out;
}

/** The effect column of lane 0 as the .it export writes it: "R14", … */
function itEffects(doc) {
  const { bytes } = exportItSong(new Document(doc), 0);
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  const at = 0xc0 + v.getUint16(0x20, true) + 4 * (v.getUint16(0x22, true) + v.getUint16(0x24, true));
  let o = v.getUint32(at, true) + 8, mask = 0;
  const out = [], last = { fx: 0, arg: 0 };
  while (out.length < 64) {
    let said = "";
    for (let b = bytes[o++]; b !== 0; b = bytes[o++]) {
      if (b & 0x80) mask = bytes[o++];
      o += (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1);
      if (mask & 8) { last.fx = bytes[o++]; last.arg = bytes[o++]; }
      if ((b & 0x7f) === 1 && mask & 0x88) said = String.fromCharCode(64 + last.fx) + last.arg.toString(16).toUpperCase().padStart(2, "0");
    }
    out.push(said);
  }
  return out;
}

test("sop2taud: a version-0.2 WAV track becomes a lane of recorded samples", () => {
  // SOP §10: four tracks of the 개미맨 songs play samples carried inline in the
  // instrument table, on the game's mixer rather than the chip. Each becomes a
  // lane, and each sample an ordinary one-shot instrument.
  const doc = parseTaud(convert("v02.sop", { bytes: SOP_SONG_V02 }));
  assert.equal(doc.songs[0].numVoices, 21, "lanes up to the last track that carries events");
  const d = new Document(doc);
  const samples = d.instruments.filter((i) => i && !i.isMeta && i.sampleLength === SOP_BLIP.length);
  assert.equal(samples.length, 1, "the sample, once");
  const blip = samples[0];
  assert.equal(blip.samplingRate, 11025, "the rate the file says it was recorded at");
  // §10.6: note 24 plays a sample as recorded. Taud plays an instrument at its
  // rate on C4 — SOP note 60 — so the instrument is detuned up three octaves.
  assert.equal(blip.sampleDetune, 3 * 4096);
  assert.equal(blip.loopMode & 0x07, 0, "one-shot: nothing loops in the game's mixer");
  assert.ok(blip.volEnv8, "its volume envelope is 8-bit, as every format-3 instrument's is");
  // The file's samples are signed; Taud's pool is unsigned about $80.
  const pool = doc.sampleInstImage.subarray(blip.samplePtr, blip.samplePtr + blip.sampleLength);
  assert.deepEqual([...pool.subarray(0, 3)], SOP_BLIP.slice(0, 3).map((v) => (v & 0xff) ^ 0x80));

  const slot = d.instruments.indexOf(blip);
  const cells = laneCells(doc, 20);
  const triggers = cells.filter((c) => c.note >= 0x20);
  // §10.6: the note struck while FM slot 0 was selected is silence — no trigger
  // at all — and the two after the sample is selected are note 24 (C1) and 36.
  assert.deepEqual(triggers.map((c) => [c.note, c.inst]), [[0x2000, slot], [0x3000, slot]]);
  // `(v >> 1) + 1` of 64, linear: volume 127 is the whole of a format-3 cell's 0…255.
  assert.equal(triggers[0].vol, 255);
  // §10.6: a note's length is how long its sample plays — the first is cut
  // four rows in, and a sample has no release to play, so it is a CUT.
  const first = cells.findIndex((c) => c.note === 0x2000);
  assert.equal(cells[first + 4].note, 0x0002, "note cut where the note ends");
  assert.ok(!cells.some((c) => c.note === 0x0001), "never a key-off on a sample lane");
});

test("sop2taud: a version-0.2 pan of 64 is the centre, not silence", () => {
  // SOP §10.4: version 0.2 pans about 64, and the game reads it as Note's
  // three switches. Read as version 0.1, 64 is an invalid value that clears
  // both outputs — which is what the converter did, muting most of every
  // version-0.2 song's FM lanes.
  const doc = parseTaud(convert("v02.sop", { bytes: SOP_SONG_V02 }));
  const lead = laneCells(doc, 0);
  assert.ok(lead.some((c) => c.op === 28 && c.arg === 0x8080), "S $8080: the lane, centred");
  const strike = lead.find((c) => c.note >= 0x20);
  assert.ok(strike.vol > 0 && strike.volSel === 0, "struck at a volume, not muted");
});

test("sop2taud: the version-0.2 sample actually sounds", () => {
  const doc = parseTaud(convert("v02.sop", { bytes: SOP_SONG_V02 }));
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  eng.setVoiceMute(0, 0, true);                    // the FM lead: only the sample is left
  eng.play(0);
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  let peak = 0;
  for (let i = 0; i < 400; i++) {
    eng.renderChunk(0, buf);
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 127);
  }
  assert.ok(peak > 0.02, `the sample lane rendered silence (peak ${peak})`);
});

test("sop2taud: a control-track code on a sequenced track is read as Note reads it", () => {
  // SOP §4.3: MUSIC1.SOP carries a tempo on track 0, and a reader that keeps
  // the two code spaces apart refuses the whole file. NOTE.EXE reads every
  // code on every track, takes its tempo from the control track alone, and
  // honours a global volume wherever it is — as the player and IMS Studio do.
  const doc = parseTaud(convert("stray.sop", { bytes: sopStray() }));
  const plain = parseTaud(convert("plain.sop", { bytes: sopStray({ stray: false }) }));
  const [a, b] = [doc.songs[0], plain.songs[0]];
  assert.deepEqual([a.bpm, a.tickRate], [b.bpm, b.tickRate],
    "the control track's 157 sets the pace; track 0's 161 does nothing");
  // §5: a global volume scales every track's volume BEFORE the driver's
  // total-level curve, so it lands in the lanes' volume columns. 64 of 127
  // takes the note from volume 96 to 48, which the curve makes 39 total-level
  // steps under full rather than 16 — 17 dB, not the 6 a linear `V` would.
  assert.ok(!laneCells(doc, 0).some((c) => c.op === 31), "no V: it is not a linear gain");
  const second = (cells) => cells.filter((c) => c.note >= 0x20)[1].vol;
  const quiet = second(laneCells(doc, 0)), loud = second(laneCells(plain, 0));
  const db = 20 * Math.log10(quiet / loud);
  assert.ok(db < -15 && db > -21, `the second note ${db.toFixed(1)} dB under the plain song's`);
});

test("sop2taud: a tempo change takes the column a pan was in, and the pan waits", () => {
  // Both tracks pan on the row the tempo changes, so every effect column is
  // taken. A lost tempo puts the whole rest of the song out of time, and a pan
  // that arrives a row late barely shows: the tempo wins.
  const lead = sopPair({ mult: 1, eg: 1, attack: 15, tl: 20 }, { mult: 1, eg: 1, attack: 15 });
  const song = makeSop({
    title: "SOP CROWDED",
    instruments: [{ type: 1, shortName: "LEAD", data: lead }],
    tracks: [
      [{ delta: 0, code: 6, value: 0 }, { delta: 0, code: 2, value: 60, length: 32 },
       { delta: 8, code: 7, value: 2 }],
      [{ delta: 0, code: 6, value: 0 }, { delta: 0, code: 2, value: 48, length: 32 },
       { delta: 8, code: 7, value: 0 }],
      ...Array.from({ length: 18 }, () => []),
    ],
    control: [{ delta: 0, code: 3, value: 120 }, { delta: 8, code: 3, value: 150 }],
  });
  const doc = parseTaud(convert("crowded.sop", { bytes: song }));
  const lanes = [laneCells(doc, 0), laneCells(doc, 1)];
  assert.ok(lanes.some((l) => l[8].op === 0x0a || l[8].op === 0x1d), "the tempo is on row 8");
  for (const l of lanes) {
    const pans = l.map((c, r) => [r, c]).filter(([, c]) => c.op === 28 && (c.arg & 0xff00) === 0x8000);
    assert.equal(pans.length, 1, "each lane still pans, once");
    assert.ok(pans[0][0] === 8 || pans[0][0] === 9, `on row 8 or the one after (${pans[0][0]})`);
  }
});

test("sop2taud: a PCM instrument in a version-0.1 file is still refused", () => {
  // §3.1, §10.7: type 11 exists only in version 0.2. Its record carries its own
  // length, so guessing at one in a file that cannot have it would misread
  // every record after it — refusing is the only safe reading, as the library's.
  const v01 = Uint8Array.from(SOP_SONG_V02);
  v01[8] = 1;
  assert.throws(() => convert("v01.sop", { bytes: v01 }), /: error: SOP instrument 1: unknown instType 11$/);
});

test("ims2taud: a patch's feedback is the chip register's own", () => {
  // A rack had to build feedback out of a z⁻¹ tap and a scaling operator, and
  // got the scale wrong twice. An OPL instrument carries register 0xC0 as it is.
  const withFb = makeBnk([{ name: "FB", mod: { ...LOUD_OP, feedback: 7 }, car: LOUD_OP }]);
  const noFb = makeBnk([{ name: "FB", mod: { ...LOUD_OP, feedback: 0 }, car: LOUD_OP }]);
  const song = makeIms({ title: JOHAB_TITLE, events: IMS_EVENTS, names: ["FB", "FB"] });
  const voice = (bank) => new Document(parseTaud(convert("fb.ims", { bytes: song, banks: [bank] })))
    .instruments.find((i) => i && i.isOpl);
  assert.equal(voice(withFb).opl.feedback, 7);
  assert.equal(voice(noFb).opl.feedback, 0);
});

test("ims2taud: a patch change over a ringing note reaches it", () => {
  // The driver writes a patch change into the channel whatever it is doing, so
  // a note still releasing goes on releasing at the NEW patch's rate — a
  // corpus bass drum with release 0 rings forever otherwise. An instrument
  // byte with no note does the same to an OPL voice.
  const events = [
    0x00, 0xc0, 0x00,                  // channel 0 → patch 0
    0x00, 0x90, 60, 100,               // C4
    30, 0x80, 60, 0,                   // off: it releases
    30, 0xc0, 0x01,                    // …and patch 1 is loaded under it
    60, 0xfc,
  ];
  const song = makeIms({ title: JOHAB_TITLE, events, names: ["LEAD", "BASS"], totalTick: 240 });
  const doc = parseTaud(convert("repatch.ims", { bytes: song, banks: [IMS_BANK] }));
  const d = new Document(doc);
  const swap = laneCells(doc, 0).find((c) => c.note === 0 && c.inst !== 0);
  assert.ok(swap, "an instrument byte with no note");
  assert.equal(d.instruments[swap.inst].opl.feedback, 0, "the BASS patch, not LEAD");
  assert.equal(swap.volSel, 0, "…restating the channel's volume, which the byte would re-seed");
});

test("ims2taud: a drum sounds at its channel's pitch", () => {
  // ENGINE_SPEC §6 of the IMS library: only the bass drum and the tom carry a
  // pitch of their own. The snare's channel — the hi-hat's too — is retuned to
  // seven semitones above the tom whenever the tom changes, and the cymbal
  // shares the tom's, whatever note the file wrote on those channels.
  const bank = makeBnk([
    { name: "TOM", mod: { ...LOUD_OP, multiple: 2 }, car: LOUD_OP },
    { name: "SNARE", mod: { ...LOUD_OP, multiple: 3 }, car: LOUD_OP },
    { name: "HIHAT", mod: { ...LOUD_OP, multiple: 5 }, car: LOUD_OP },
    { name: "CYMBAL", mod: { ...LOUD_OP, multiple: 7 }, car: LOUD_OP },
  ]);
  const events = [
    0x00, 0xc8, 0x00, 0x00, 0xc7, 0x01, 0x00, 0xca, 0x02, 0x00, 0xc9, 0x03,
    0x00, 0x98, 60, 100,               // tom at C4 — chip note 48
    0x00, 0x97, 30, 100,               // snare: its own note means nothing
    0x00, 0x9a, 99, 100,               // hi-hat
    0x00, 0x99, 10, 100,               // cymbal
    60, 0xfc,
  ];
  const song = makeIms({ title: JOHAB_TITLE, events, percussive: true,
                         names: ["TOM", "SNARE", "HIHAT", "CYMBAL"], totalTick: 240 });
  const doc = parseTaud(convert("drums.ims", { bytes: song, banks: [bank] }));
  const d = new Document(doc);
  const hit = (lane) => laneCells(doc, lane).find((c) => c.note >= 0x20);
  const tom = hit(8).note;
  assert.equal(tom, 0x5000, "the tom plays its note");
  // Seven 12-TET semitones, to the sixteenth a format-3 cell holds: 2389⁵⁄₁₆.
  assert.equal(hit(7).note, tom + 2389.3125, "the snare, seven semitones up");
  assert.equal(hit(10).note, tom + 2389.3125, "the hi-hat on the snare's channel");
  assert.equal(hit(9).note, tom, "the cymbal on the tom's");
  const op = (lane) => d.instruments[hit(lane).inst].opl;
  assert.equal(op(7).kind, OPL_KIND_SD);
  assert.equal(op(7).partnerMult, 5, "the snare reads the hi-hat operator's accumulator");
  assert.equal(op(10).partnerMult, 7, "the hi-hat the cymbal's");
  assert.equal(op(9).partnerMult, 5, "the cymbal the hi-hat's");
  assert.equal(op(10).partnerDetune, -2389);
  assert.equal(op(9).partnerDetune, 2389);
  assert.ok(renderPeak(doc) > 0.02);
});

// ── OPL instruments in S3M and IT (item 209) ─────────────────────────────────
//
// An S3M's is Scream Tracker 3's own (ST3.EXE 3.21, read and recorded
// 2026-12-30); an IT's OPL samples are OpenMPT's own invention, and openmpt123
// is what they are measured against (2026-10-14).

/** Mid-note RMS of a converted song, both channels averaged. */
function midRms(doc) {
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  const r = renderSong(eng, 1.5);
  let l = 0, rr = 0;
  for (let i = 24000; i < 72000; i++) { l += r.f32[2 * i] ** 2; rr += r.f32[2 * i + 1] ** 2; }
  return (Math.sqrt(l / 48000) + Math.sqrt(rr / 48000)) / 2;
}

const FM_PATCH = adlibPatch({ mult: 1, tl: 18, ar: 15, dr: 3, sl: 5, eg: 0, ws: 2 },
  { mult: 2, tl: 4, ar: 15, dr: 2, sl: 4, eg: 0 }, { feedback: 5 });

test("s3m2taud and it2taud resolve a shared pattern's recalls in each place it is played", () => {
  // Pattern 2's D00 follows D04 at its first order and D30 at its second; each
  // must recall the slide played just before it THERE (ST3's shared memory,
  // IT's D/K/L cohort), not both the first visit's. Whatever the converter
  // makes of a D, the recalled row must come out as the row it recalls.
  const slide = (info) => [{ row: 0, ch: 0, note: info === 0 ? undefined : 0x40, cmd: 4, info }];
  const fx = ({ vol, op, arg }) => ({ vol, op, arg });
  const pick = (cells) => [64, 192].map((at) => fx(cells[at]));
  const want = (cells) => [0, 128].map((at) => fx(cells[at]));
  const s3m = laneCells(parseTaud(convert("recall.s3m", { bytes: makeS3m({
    channels: [0],
    instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }],
    patterns: [slide(0x04).map((c) => ({ ...c, inst: 1 })), slide(0x30), slide(0)],
    orders: [0, 2, 1, 2],
  }) })), 0);
  assert.notDeepEqual(want(s3m)[0], want(s3m)[1], "the two slides differ to begin with");
  assert.deepEqual(pick(s3m), want(s3m), "S3M: each D00 is the D before it");
  const it = laneCells(parseTaud(convert("recall.it", { bytes: makeIt({
    channels: 1,
    samples: [{ data: SQUARE, loop: true, vol: 64, gv: 64, c5: 8363 }],
    patterns: [slide(0x04).map((c) => ({ ...c, note: 60, smp: 1 })),
      slide(0x30).map((c) => ({ ...c, note: 60 })), slide(0)],
    orders: [0, 2, 1, 2],
  }) })), 0);
  assert.notDeepEqual(want(it)[0], want(it)[1]);
  assert.deepEqual(pick(it), want(it), "IT: each D00 is the D before it");
});

// The .IT round trip's import faults: the keyboard table's place and its
// note column, the fine slides' units, the default pan's `p` bit and the
// envelopes' clock (ITTECH.TXT; IT_MUSIC.ASM UpdateEnvelope).
const IT_SMP = { data: SQUARE, loop: true, vol: 64, gv: 64, c5: 8363 };

test("it2taud reads the keyboard at IMPI+0x40, and its note column rides a patch's detune", () => {
  // Keys 0…59 play sample 1 as they are; 60…119 play sample 2 one key up.
  // The volume envelope's 2 nodes are what +0x44 used to read as key 118's
  // sample.
  const doc = new Document(parseTaud(convert("kbd.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP, { ...IT_SMP, data: SQUARE.map((v) => v >> 1) }],
    instruments: [{ keyboard: (k) => (k < 60 ? [k, 1] : [Math.min(k + 1, 119), 2]),
      vol: [[64, 0], [0, 10]] }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }]],
  }) })));
  const inst = doc.instruments[1];
  const semi = 4096 / 12;
  // A detune a step or two off a semitone, and a rate that makes good the rest.
  const cents = (p) => 1200 * Math.log2(p.samplingRate / IT_SMP.c5) + p.sampleDetune * 1200 / 4096;
  const runs = inst.extraPatches.map((p) => [p.pitchStart, p.pitchEnd, Math.round(cents(p) * 10) / 10]);
  // TAUD_C4 = IT C-5; a range runs through the whole of its last note word,
  // so its ends are the words that hold the keys' pitches.
  const key = (k) => Math.floor(0x5000 + (k - 60) * semi);
  // The canonical sample (key 60's, sample 2) is transposed on 60…118, so
  // those need a patch; key 119 maps to itself, which the base record serves.
  assert.deepEqual(runs, [
    [0, key(59), 0],
    [key(60), key(118), 100],
  ]);
  assert.equal(inst.samplePtr, inst.extraPatches[1].samplePtr, "the base record is sample 2");
});

test("it2taud: a sample with a sustain loop and a loop gets an ILup list of both", () => {
  // SusAfterLoop.it's shape: the sustain loop 1000…1300 behind the loop 100…600.
  const data = Array.from({ length: 2000 }, (_, i) => 128 + Math.round(100 * Math.sin(i / 8)));
  const both = { data, vol: 64, gv: 64, c5: 8363,
    loop: { beg: 100, end: 600, pingpong: true }, sus: { beg: 1000, end: 1300 } };
  const one = { data, vol: 64, gv: 64, c5: 8363, sus: { beg: 900, end: 1300 } };
  const listOf = [
    { start: 1000, end: 1300, dir: LOOP_FORWARD, phase: PHASE_HELD, count: 0, xfade: 0, power: false },
    { start: 100, end: 600, dir: LOOP_PINGPONG, phase: PHASE_RELEASED, count: 0, xfade: 0, power: false },
  ];
  const strip = (e) => ({ inst: e.inst, patch: e.patch, length: e.length, playStart: e.playStart, loops: e.loops });

  // Sample mode: the record's own sample; a sustain loop alone needs no entry.
  const parsed = parseTaud(convert("loops.it", { bytes: makeIt({
    channels: 1, samples: [both, one], patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }]],
  }) }));
  const entries = parseLoopsSection(parsed.loops);
  assert.deepEqual(entries.map(strip), [{ inst: 1, patch: ILUP_RECORD, length: 2000, playStart: 0, loops: listOf }]);
  // The sixteen-bit fields keep the sustain loop, and the guard is theirs.
  const doc = new Document(parsed);
  const inst = doc.instruments[1];
  assert.deepEqual([inst.sampleLoopStart, inst.sampleLoopEnd, inst.loopMode & 7], [1000, 1300, 1 | 4]);
  assert.equal(entries[0].guard, loopsGuard({ ptr: inst.samplePtr, length: inst.sampleLength,
    playStart: inst.samplePlayStart, loopStart: 1000, loopEnd: 1300, loopMode: inst.loopMode }));
  const eng = new TaudEngine();
  loadIntoEngine(eng, parsed);
  eng.jamNote(0, 0, 0x5000, 1);
  assert.ok(eng.playheads[0].trackerState.voices[0].loopList, "the engine plays the list");

  // Exported to IT, the sample holds both loops again, where they were.
  const it = exportItSong(doc, 0).bytes;
  const dv = new DataView(it.buffer, it.byteOffset);
  const [ordNum, insNum, smpNum] = [dv.getUint16(0x20, true), dv.getUint16(0x22, true), dv.getUint16(0x24, true)];
  const heads = Array.from({ length: smpNum }, (_, i) => dv.getUint32(0xc0 + ordNum + 4 * (insNum + i), true));
  const h = heads.find((at) => dv.getUint32(at + 0x30, true) === 2000 && (it[at + 0x12] & 0x30) === 0x30);
  assert.ok(h !== undefined, "a sample with a sustain loop and a loop");
  assert.equal(it[h + 0x12] & 0xc0, 0x40, "the loop ping-pong, the sustain loop forward");
  assert.deepEqual([0x34, 0x38, 0x40, 0x44].map((o) => dv.getUint32(h + o, true)), [100, 600, 1000, 1300]);

  // Instrument mode: a keyboard patch's sample gets an entry of the patch's
  // (the record plays key 60's sample, the patch keys 0…59).
  const kbd = parseTaud(convert("loopsk.it", { bytes: makeIt({
    channels: 1, samples: [one, both],
    instruments: [{ keyboard: (k) => [k, k < 60 ? 2 : 1] }],
    patterns: [[{ row: 0, ch: 0, note: 48, smp: 1 }]],
  }) }));
  const kd = new Document(kbd);
  const pi = kd.instruments[1].extraPatches.findIndex((p) => p.loopStart === 1000);
  assert.ok(pi >= 0, "a patch plays sample 2");
  assert.deepEqual(parseLoopsSection(kbd.loops).map(strip),
    [{ inst: 1, patch: pi, length: 2000, playStart: 0, loops: listOf }]);
});

test("it2taud: an instrument's DfP (bit 7 clear) or a sample's (bit 7 set) sets the `p` bit", () => {
  const panOf = (inst) => [inst.defaultPan, (inst.panEnvLoop >> 7) & 1];
  const doc = new Document(parseTaud(convert("pan.it", { bytes: makeIt({
    channels: 1,
    samples: [IT_SMP, { ...IT_SMP, dfp: 0x80 | 48 }, { ...IT_SMP, dfp: 48 }],
    instruments: [
      { keyboard: (k) => [k, k < 60 ? 2 : 1], dfp: 16 },     // the sample's wins where it has one
      { keyboard: (k) => [k, 2] },                           // the sample's
      { keyboard: (k) => [k, 3] },                           // neither: no default pan
      { keyboard: (k) => [k, 1], dfp: 0x80 | 16 },           // "don't use"
      { keyboard: (k) => [k, k < 60 ? 1 : 2], dfp: 16 },     // …and the record has the sample's
    ],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }]],
  }) })));
  assert.deepEqual(panOf(doc.instruments[1]), [64, 1]);
  assert.deepEqual(doc.instruments[1].extraPatches.map((p) => p.defaultPan), [191],
    "sample 2's own pan overrides the instrument's (UPDATE.TXT, 2.13)");
  assert.deepEqual(panOf(doc.instruments[5]), [191, 1]);
  assert.deepEqual(doc.instruments[5].extraPatches.map((p) => p.defaultPan), [64], "sample 1 has none: the instrument's");
  assert.deepEqual(panOf(doc.instruments[2]), [191, 1]);
  assert.equal(panOf(doc.instruments[3])[1], 0);
  assert.equal(panOf(doc.instruments[4])[1], 0);

  const smpMode = new Document(parseTaud(convert("panS.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP, { ...IT_SMP, dfp: 0x80 | 48 }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 2 }]],
  }) })));
  assert.deepEqual(panOf(smpMode.instruments[2]), [191, 1]);
  assert.equal(panOf(smpMode.instruments[1])[1], 0);
});

// What IT.EXE does, asked of it with random channels: tsvm reference_materials/first-tick/probes/it_channels.py.
test("it2taud: a note without a number goes back to the default pan, and what an X says is the channel's", () => {
  const X = 24, pans = (name, song) => laneCells(parseTaud(convert(name, { bytes: makeIt({ channels: 1, ...song }) })), 0)
    .map((c) => (c.panSel === 0 ? c.az : null));
  const rows = (...cells) => [cells.map((c, row) => ({ row, ch: 0, ...c }))];
  const samples = [IT_SMP, { ...IT_SMP, dfp: 0x80 | 48 }];
  // 1 plays sample 1 and has a pan of its own, 2 none; an X between.
  const patterns = rows({ note: 60, smp: 1 }, { cmd: X, info: 0xc0 }, { note: 60 }, { note: 60, smp: 1 }, { note: 60, smp: 2 });
  const inst = pans("bare.it", { samples, patterns, instruments: [{ keyboard: (k) => [k, 1], dfp: 16 }, { keyboard: (k) => [k, 1] }] });
  assert.deepEqual(inst.slice(0, 5), [null, 0xc0, 64, null, 0xc0], "its own, written in; the next instrument has the channel's");
  // Without instruments the sample's pan becomes the channel's.
  const smp = pans("bareS.it", { samples, patterns: rows({ note: 60, smp: 2 }, { cmd: X, info: 0x20 }, { note: 60 }, { note: 60, smp: 1 }) });
  assert.deepEqual(smp.slice(0, 4), [null, 0x20, 191, null]);
});

test("it2taud: X00 is hard left, and recalls nothing", () => {
  const X = 24;
  const cells = laneCells(parseTaud(convert("x00.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 1, ch: 0, cmd: X, info: 0xc0 }, { row: 2, ch: 0, cmd: X, info: 0 }]] }) })), 0);
  assert.deepEqual(cells.slice(1, 3).map((c) => [c.panSel, c.az]), [[0, 0xc0], [0, 0]]);
});

test("it2taud: a number beside a note-off, a cut or a fade is the next note's, at the volume of the sample of ITS number", () => {
  // Instrument 2 plays sample 1; there is no sample 3.
  const samples = [{ ...IT_SMP, vol: 40 }, { ...IT_SMP, vol: 20 }];
  const instruments = [1, 1, 1].map((s) => ({ keyboard: (k) => [k, s] }));
  const run = (cells) => laneCells(parseTaud(convert("num.it", { bytes: makeIt({ channels: 1, samples, instruments,
    patterns: [cells.map((c, row) => ({ row, ch: 0, ...c }))] }) })), 0).slice(0, cells.length)
    .map((c) => [c.note < 0x20 ? c.note : "note", c.inst, c.volSel === 0 ? Math.round(c.vol * 64 / 255) : null]);
  for (const [it, taud] of [[255, 1], [254, 2], [246, 3], [200, 3]]) {
    assert.deepEqual(run([{ note: 60, smp: 1 }, { note: it, smp: 2 }, { note: 60 }]), [["note", 1, null], [taud, 2, 20], ["note", 0, null]]);
  }
  // Alone after one: beside another of the same, which changes nothing.
  assert.deepEqual(run([{ note: 60, smp: 1 }, { note: 255 }, { smp: 3 }, { note: 60 }]),
    [["note", 1, null], [1, 0, null], [1, 3, 64], ["note", 0, null]]);
});

test("it2taud: a tremolo is two volume steps for each of its depth, and comes back from .it so", () => {
  const R = 18;
  const doc = parseTaud(convert("trem.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1, cmd: R, info: 0x14 }, { row: 1, ch: 0, cmd: R, info: 0x2f },
      { row: 2, ch: 0, cmd: R, info: 0 }, { row: 3, ch: 0, cmd: R, info: 0x30 }]] }) }));
  // CommandR's peak is 2y of 64, R's 127/512 for each of its depth.
  assert.deepEqual(laneCells(doc, 0).slice(0, 4).map((c) => [c.op, c.arg]),
    [[0x1b, 0x1120], [0x1b, 0x2278], [0x1b, 0x2278], [0x1b, 0x3300]]);
  assert.deepEqual(itEffects(doc).slice(0, 4), ["R14", "R2F", "R2F", "R30"]);
});

test("it2taud: vibrato and panbrello as deep and as fast as Impulse Tracker's, and back", () => {
  const H = 8, U = 21, Y = 25, J = 10;
  const run = (cells, more) => parseTaud(convert("vib.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], ...more,
    patterns: [cells.map(([cmd, info], row) => ({ row, ch: 0, ...(row ? {} : { note: 60, smp: 1 }), cmd, info }))] }) }));
  const doc = run([[H, 0x44], [U, 0x4f], [H, 0x80], [Y, 0x44], [Y, 0x1f], [J, 0x37]]);
  // H: 1/16 semitone for each of the depth, 10.75 of Taud's. Y: a quarter of
  // the vibrato's pace, 2 of the pan's 64 for each. The H80 goes on at the
  // swing the U4F left (IT keeps one depth), which a U says exactly.
  const cells = laneCells(doc, 0);
  assert.deepEqual(cells.slice(0, 5).map((c) => [c.op, c.arg]),
    [[0x11, 0x442b], [0x1e, 0x44a1], [0x1e, 0x88a1], [0x22, 0x1120], [0x22, 0x0478]]);
  assert.deepEqual(cells.slice(3, 5).map((c) => [c.op2, c.arg2]), [[0x1c, 0x5400], [0x1c, 0x5400]], "no note restarts IT's panbrello");
  assert.deepEqual(itEffects(doc).slice(0, 6), ["H44", "U4F", "U8F", "Y44", "Y1F", "J37"]);
});

test("it2taud: no note starts a tremolo over, whatever its waveform, and the export says it back", () => {
  // CommandR alone moves IT's tremolo (IT_M_EFF.INC); recorded in tremolo.it.
  const R = 18, S = 19, D = 4;
  const doc = parseTaud(convert("tremkeep.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], patterns: [
    [{ row: 0, ch: 0, note: 60, smp: 1, cmd: R, info: 0x44 }, { row: 1, ch: 0, note: 60, smp: 1, cmd: R, info: 0 },
      { row: 2, ch: 0, cmd: S, info: 0x41 }, { row: 3, ch: 0, note: 60, smp: 1, cmd: R, info: 0 },
      { row: 4, ch: 0, cmd: S, info: 0x46 }, { row: 5, ch: 0, cmd: R, info: 0 }, { row: 6, ch: 0, cmd: D, info: 0x10 }]] }) }));
  const TR = 0x1b, TS = 0x1c;
  assert.deepEqual(laneCells(doc, 0).slice(0, 7).map((c) => [c.op, c.op2 ? c.arg2 : c.op === TS ? c.arg : 0]),
    [[TR, 0x4400], [TR, 0x4400], [TS, 0x4500], [TR, 0x4500], [0, 0], [TR, 0x4500], [0x0d, 0]], "S46 is none of IT's");
  assert.deepEqual(itEffects(doc).slice(0, 4), ["R44", "R44", "S41", "R44"]);
});

test("it2taud: a number naming no sample stops the notes after it as well", () => {
  // IT keeps the last number written (IT_MUSIC.ASM PreInitCommand: [DI+4]); one
  // naming no instrument is a blank one, whose keys all map to no sample.
  const n = (row, more) => ({ row, ch: 0, ...more }), V = 22;
  const doc = parseTaud(convert("nonum.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    instruments: [{ keyboard: (k) => [k, 1] }, { keyboard: (k) => [k, k < 60 ? 0 : 1] }],
    patterns: [[n(0, { note: 60, smp: 1 }), n(1, { smp: 9 }), n(2, { note: 62, cmd: V, info: 0x20 }), n(3, { note: 62, smp: 1 }),
      n(4, { note: 50, smp: 2 }), n(5, { note: 50 }), n(6, { note: 64 }), n(7, { note: 65 })]] }) }));
  assert.deepEqual(laneCells(doc, 0).slice(0, 8).map((c) => [c.note > 0x1f, c.inst, c.op]),
    [[true, 1, 0], [false, 0, 0], [false, 0, 0], [true, 1, 0], [false, 0, 0], [false, 0, 0], [true, 2, 0], [true, 0, 0]],
    "rows 2 and 5 are skipped whole; row 6 plays by the number of row 4");
});

test("it2taud: a random panbrello's speed is the ticks a value is held, both ways", () => {
  const S = 19, Y = 25;
  const doc = parseTaud(convert("panrnd.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], patterns: [
    [{ row: 0, ch: 0, note: 60, smp: 1, cmd: Y, info: 0x46 }, { row: 1, ch: 0, cmd: S, info: 0x53 }, { row: 2, ch: 0, cmd: Y, info: 0x46 },
      { row: 3, ch: 0, cmd: Y, info: 0xf1 }, { row: 4, ch: 0, cmd: S, info: 0x50 }, { row: 5, ch: 0, cmd: Y, info: 0x46 }]] }) }));
  assert.deepEqual(laneCells(doc, 0).slice(0, 6).map((c) => c.arg), [0x1130, 0x5300, 0x0430, 0x0f08, 0x5000, 0x1130]);
  assert.deepEqual(itEffects(doc).slice(0, 6), ["Y46", "S53", "Y46", "YF1", "S50", "Y46"]);
});

test("it2taud: S5x starts the panbrello over and no note does, and the export says it back", () => {
  // InitCommandS5x writes the position, InitCommandS3x / S4x only the shape
  // (IT_M_EFF.INC); recorded in PanbrelloHold.it.
  const S = 19, Y = 25, TY = 0x22, TS = 0x1c;
  const doc = parseTaud(convert("panover.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], patterns: [
    [{ row: 0, ch: 0, note: 60, smp: 1, cmd: Y, info: 0x66 }, { row: 1, ch: 0, note: 60, smp: 1, cmd: Y, info: 0x66 },
      { row: 2, ch: 0, cmd: S, info: 0x50 }, { row: 3, ch: 0, cmd: Y, info: 0x66 }, { row: 4, ch: 0, cmd: S, info: 0x51 },
      { row: 5, ch: 0, cmd: Y, info: 0x66 }]] }) }));
  assert.deepEqual(laneCells(doc, 0).slice(0, 6).map((c) => [c.op, c.op === TS ? c.arg : c.arg2]),
    [[TY, 0x5400], [TY, 0x5400], [TS, 0x5000], [TY, 0x5400], [TS, 0x5100], [TY, 0x5500]]);
  assert.deepEqual(itEffects(doc).slice(0, 6), ["Y66", "Y66", "S50", "Y66", "S51", "Y66"]);
});

test("it2taud: a surround channel plays a swinging instrument by a copy that does not swing", () => {
  // IT_MUSIC.ASM RandomPan leaves a pan of 100 alone; recorded in surround-pan.it.
  const S = 19, X = 24, n = (row, ch, smp, more) => ({ row, ch, note: 60, smp, ...more });
  const b = Buffer.from(makeIt({ channels: 2, samples: [IT_SMP], instruments: [{ keyboard: (k) => [k, 1] }, { keyboard: (k) => [k, 1] }],
    patterns: [[n(0, 0, 1), n(1, 0, 1, { cmd: S, info: 0x91 }), n(2, 0, 1), n(3, 0, 1, { cmd: X, info: 0x20 }), n(4, 0, 2, { cmd: S, info: 0x91 }), n(0, 1, 1)]] }));
  b[b.indexOf("IMPI") + 0x1b] = 40;                          // instrument 1 swings
  const doc = parseTaud(convert("surround.it", { bytes: b })), at = doc.sampleInstImage.length - 1024 * 256;
  assert.deepEqual(laneCells(doc, 0).slice(0, 5).map((c) => c.inst), [1, 3, 3, 1, 2], "till a pan ends it; instrument 2 has no swing");
  assert.equal(laneCells(doc, 1)[0].inst, 1, "the other channel is not surround");
  const swing = (i) => doc.sampleInstImage[at + i * 256 + 181];
  assert.ok(swing(1) > 0);
  assert.equal(swing(3), 0);
});

test("it2taud: a vibrato in both columns is one, at twice the speed and as deep as both", () => {
  // CommandH runs for each and the bends add up (IT_M_EFF.INC; VibratoDouble.it).
  const H = 8, D = 4, K = 11, U = 21, TH = 0x11, TK = 0x14, TU = 0x1e, TD = 0x0d;
  const run = (rows, more) => laneCells(parseTaud(convert("vib2.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], ...more,
    patterns: [rows.map((c, row) => ({ row, ch: 0, ...(row ? {} : { note: 60, smp: 1 }), ...c }))] }) })), 0)
    .slice(0, rows.length).map((c) => [c.op, c.arg, ...(c.op2 ? [c.op2, c.arg2] : [])]);
  const h = (n) => 203 + n, deep = (y, x) => Math.floor(y * (4096 / 192) * (64 / 127) * 2 * Math.cos(Math.PI * x / 64) + 0.5);
  const cells = run([
    { cmd: H, info: 0x44 }, { vol: h(2), cmd: H, info: 0x44 }, { vol: h(0), cmd: H, info: 0 },
    { cmd: K, info: 0x02 },               // K goes on at the column's depth, as an H
    { cmd: K, info: 0x02 }, { vol: h(2), cmd: D, info: 0x30 }, { vol: h(5), cmd: D, info: 0x30 },
    { cmd: U, info: 0x06 }, { cmd: K, info: 0x02 },
  ]);
  assert.deepEqual(cells, [
    [TH, 0x442b], [TH, 0x8800 | deep(2, 4)], [TH, 0x8800 | deep(2, 4)],
    [TH, 0x4416, TD, 0x0200], [TK, 0x0200], [TK, 0x3000], [TH, 0x4436, TD, 0x3000],
    [TU, 0x4441], [TU, 0x4441, TD, 0x0200],
  ]);
  // Old Effects double the effect column's depth and not the volume column's.
  assert.deepEqual(run([{ cmd: H, info: 0x42 }, { vol: h(2) }], { oldEffects: true }).map(([, a]) => a & 0xff), [0x2b, 0x16]);
});

test("a vibrato past H's 1.5 semitones is a wide one, and exports as deep", () => {
  const H = 8, TH = 0x11, TS = 0x1c;
  // FT2's 4xF is 119/64 semitone each way: 319 of H's units.
  const xm = xmCells({ 0: [49, 1, 0, 4, 0x4f], 1: [0, 0, 0, 4, 0x4c], 2: [0, 0, 0, 4, 0x4f], 3: [0, 0, 0xb4, 4, 0x40] });
  assert.deepEqual([0, 1, 2, 3].map((r) => [xm[r].fx[0][1] & 0xff, xm[r].fx[1][1]]),
    [[80, 0x30c0], [255, 0x3080], [80, 0x30c0], [83, 0x3080]]);
  // Impulse Tracker's own fit but for two at once; its plain sine needs no S.
  const doc = parseTaud(convert("deep.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], patterns: [[
    { row: 0, ch: 0, note: 60, smp: 1, cmd: H, info: 0x4f }, { row: 1, ch: 0, vol: 203, cmd: H, info: 0x4f }, { row: 2, ch: 0, cmd: H, info: 0x4f },
    { row: 3, ch: 0, cmd: H, info: 0x44 }]] }) }));
  const cells = laneCells(doc, 0).slice(0, 4).map((c) => [c.op, c.arg, c.op2, c.arg2]);
  assert.deepEqual(cells, [[TH, 0x44a1, 0, 0], [TH, 0x884f, TS, 0x3040], [TH, 0x44a1, TS, 0x3000], [TH, 0x442b, 0, 0]]);
  assert.deepEqual(itEffects(doc).slice(0, 4), ["H4F", "H8F", "H4F", "H44"], "the double one as deep as IT's H goes");
});

test("a glide ends where the tracker's stops, for Taud's goes on by itself", () => {
  const G = 7, D = 4, NOTE = { note: 60, smp: 1 }, show = (c) => [c.note, c.op, c.arg];
  const run = (rows) => parseTaud(convert("short.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [Object.entries(rows).map(([row, c]) => ({ row: Number(row), ch: 0, ...c }))] }) }));
  // Up an octave at 85 a tick, five ticks a row: two rows, a rest, and on.
  const doc = run({ 0: NOTE, 1: { note: 72, cmd: G, info: 4 }, 2: { cmd: G, info: 0 }, 4: { cmd: D, info: 1 },
    5: { cmd: G, info: 0 }, 6: { cmd: G, info: 0x7f } });
  const cells = laneCells(doc, 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((r) => show(cells[r])), [
    [0x6000, 0x10, 0x55], [0, 0x10, 0x56], [0, 0x23, 0xd000], [0, 0x0d, 0x0100],
    [0, 0x10, 0x55], [0, 0x10, 0x0a95]], "paused where it rests (85⅓ a tick, made up in its last row), the note as written, and on again");
  assert.deepEqual(itEffects(doc).slice(1, 7), ["G04", "G04", "", "D01", "G04", "G7F"], "and back");
  // Fine slides and the volume column's g count; a glide that arrives is left alone.
  const more = laneCells(run({ 0: NOTE, 1: { note: 61, cmd: G, info: 8 }, 2: { vol: 197, note: 72 }, 3: { cmd: 6, info: 0xf1 }, 4: { vol: 193 } }), 0);
  assert.deepEqual([1, 2, 4].map((r) => show(more[r])), [
    [0x5000 + 341.3125, 0x10, 0xab], [0x6000, 0x10, 0x155], [0, 0x10, 5141]], "g4 is 16, and g0 the F's F1: one memory");
  assert.deepEqual([more[3].op, more[3].op2, more[3].arg2], [0x0f, 0x23, 0xd000], "beside another effect");
  const xm = xmCells({ 0: [49, 1, 0, 0, 0], 1: [61, 0, 0, 3, 4], 2: [0, 0, 0, 0, 0], 3: [0, 0, 0, 3, 0] });
  assert.deepEqual([xm[1].note, xm[2].fx, xm[3].note], [0x6000, [[0x23, 0xd000]], 0], "XM alike");
});

test("a glide in a pattern loop stops short only on the passes the tracker's does", () => {
  // slumberjack.xm, order $11: 310 to E-5, then 300 to B-4 and to A-4, a rest
  // after each, three times round at speed 3. A row is two steps of a semitone,
  // so the first pass gets to D-5 and C-5, and the others arrive. Traced in
  // FT2.EXE 2.09 (tsvm reference_materials/fasttracker_2.09/probes/ft2trace.py).
  const G = 0x10, Z = 0x23, semi = 4096 / 12, L = (x) => [0, 0, 0, 0x0e, 0x60 | x], OFF = [97, 0, 0, 0, 0];
  const E5 = 65, B4 = 60, A4 = 58, D5 = 63;
  const song = (more = {}) => { const b = makeXmSong([{ rows: 32, "0:0": [D5, 1, 0, 0, 0], "1:0": [E5, 1, 0, 3, 0x10],
    "2:1": L(0), "4:0": [B4, 1, 0, 3, 0], "5:0": OFF, "6:0": [A4, 1, 0, 3, 0], "9:1": L(2), "12:0": [53, 1, 0, 0, 0],
    "31:1": [0, 0, 0, 0x0d, 0], ...more }]);          // (else the song goes round from the loop's row)
    b[XM_SPEED] = 3; return convert("loop.xm", { bytes: b }); };
  const doc = parseTaud(song()), cells = laneCells(doc, 0), show = (r) => [cells[r].note, cells[r].op, cells[r].arg];
  const at = (n) => cells[0].note + (n - D5) * semi;
  assert.ok(Math.abs(cells[4].note - at(B4)) < 1 && Math.abs(cells[6].note - at(A4)) < 1, "the notes as written");
  assert.deepEqual([4, 6].map((r) => cells[r].arg), [0, 0], "and 300 is a recall");
  assert.deepEqual([5, 7].map(show), [[1, Z, 0xd000], [0, Z, 0xd000]], "with a pause after each, for the passes that need it");
  // What is heard is what FastTracker 2 plays.
  const eng = new TaudEngine(), out = new Uint8Array(4096);
  loadIntoEngine(eng, doc);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const ends = [];
  const state = () => eng.playheads[0].trackerState;
  for (let last = 0, guard = 0; last < 12 && guard < 20000; guard++) {
    const note = state().voices[0].noteVal;
    eng.renderFrames(0, 64, out);
    const row = state().rowIndex;
    if (row !== last) { if (last === 4 || last === 6) ends.push((note - cells[0].note) / semi + D5); last = row; }
  }
  const want = [63, 61, B4, A4, B4, A4];
  assert.equal(ends.length, want.length);
  ends.forEach((n, i) => assert.ok(Math.abs(n - want[i]) < 0.01, `pass ${1 + (i >> 1)}: ${n.toFixed(2)} for ${want[i]}`));
  // No room for the pause: what most passes do.
  const full = laneCells(parseTaud(song({ "5:0": [97, 0, 0x81, 4, 0x44] })), 0);
  assert.ok(full[5].op && full[5].op2 && full[5].op !== G && full[5].op2 !== G, "a vibrato and its shape");
  assert.ok(Math.abs(full[4].note - at(B4)) < 1);
});

/** Where lane 0 stands at the end of each row it plays, in semitones over C4
 *  (428 of an Amiga's periods), and the pitch a period is there. */
function rowEnds(doc, n) {
  const eng = new TaudEngine(), out = new Uint8Array(4096), ends = [];
  loadIntoEngine(eng, doc);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const ts = eng.playheads[0].trackerState;
  let row = ts.rowIndex, note = 0;
  for (let guard = 0; ends.length < n && guard < 200000; guard++) {
    note = ts.voices[0].noteVal;
    eng.renderFrames(0, 64, out);
    if (ts.rowIndex !== row) { ends.push([row, (note - 0x5000) / (4096 / 12)]); row = ts.rowIndex; }
  }
  return ends;
}
const overC4 = (period) => 12 * Math.log2(428 / period);

test("a glide in a pattern loop, by periods: MOD, S3M, IT and XM alike, on every pass", () => {
  // A period is more of a pitch the higher the note, so a loop's passes want
  // another speed of G each. Every number here is the original tracker's own
  // (ProTracker's replayer, ST3.EXE, IT.EXE, FT2.EXE, recorded 2026-12-25; the
  // four agree to 2 cents): 3xx moves xx periods on two ticks a row.
  const PER = { D3: 190, E3: 170, C2: 428, B2: 226, A2: 254, E2: 339 }, OVER = { D3: 14, E3: 16, C2: 0, B2: 11, A2: 9, E2: 4 };
  const TONE = Array.from({ length: 64 }, (_, i) => Math.round(100 * Math.sin(Math.PI * i / 16)));
  /** cells: { row: [note, glide or null, instrument number beside it] }, loop [from, to, times]. */
  const songs = (cells, [from, to, times]) => {
    const u8 = TONE.map((v) => v + 128), rows = Object.entries(cells).map(([r, c]) => [Number(r), ...c]);
    const pt = { "0:2": [0, 0, 0xf, 3], [`${from}:1`]: [0, 0, 0xe, 0x60], [`${to}:1`]: [0, 0, 0xe, 0x60 | times], "24:1": [0, 0, 0xd, 0] };
    const xm = { "24:1": [0, 0, 0, 0x0d, 0], [`${from}:1`]: [0, 0, 0, 0xe, 0x60], [`${to}:1`]: [0, 0, 0, 0xe, 0x60 | times] };
    const s3 = [{ row: from, ch: 1, cmd: 19, info: 0xb0 }, { row: to, ch: 1, cmd: 19, info: 0xb0 | times }, { row: 24, ch: 1, cmd: 3, info: 0 }];
    const it = s3.slice(0, 2);
    for (const [r, n, g, num] of rows) {
      const smp = g === null || num ? 1 : 0, key = n === null ? null : OVER[n];
      pt[`${r}:0`] = [n === null ? 0 : PER[n], n === null ? 0 : smp, g === null ? 0 : 3, g ?? 0];
      xm[`${r}:0`] = [key === null ? 0 : 49 + key, key === null ? 0 : smp, 0, g === null ? 0 : 3, g ?? 0];
      const fx = g === null ? {} : { cmd: 7, info: g };
      s3.push({ row: r, ch: 0, ...(key === null ? {} : { note: ((4 + Math.floor(key / 12)) << 4) | (key % 12), inst: smp }), ...fx });
      it.push({ row: r, ch: 0, ...(key === null ? {} : { note: 60 + key, ...(smp && { smp }) }), ...fx });
    }
    const amiga = makeXmSong([{ rows: 32, ...xm }]);
    amiga[74] = 0; amiga[XM_SPEED] = 3;
    return {
      mod: modToTaud(makePtMod([pt], [Object.assign(TONE.map((v) => v & 255), { loop: [0, 64] })])),
      s3m: parseTaud(convert("loop.s3m", { bytes: makeS3m({ speed: 3, channels: [0, 8], patterns: [s3], instruments: [{ type: 1, data: u8, loop: true }] }) })),
      it: parseTaud(convert("loop.it", { bytes: makeIt({ speed: 3, channels: 2, linear: false, samples: [{ data: u8, loop: true }], patterns: [it] }) })),
      xm: parseTaud(convert("loop.xm", { bytes: amiga })),
    };
  };
  const near = (docs, want, cents) => {
    for (const [format, doc] of Object.entries(docs)) rowEnds(doc, want.length).forEach(([row, at], i) =>
      assert.ok(Math.abs(at - overC4(want[i])) < cents / 100, `${format} row ${row}, the ${i}th: ${at.toFixed(2)} for ${overC4(want[i]).toFixed(2)}`));
  };
  // Slumberjack's: the first pass stops short of B-2 and A-2, the others do not of B-2.
  const back = (pass) => [...pass, 0, 0].slice(0, 8);
  const slumber = songs({ 0: ["D3", null], 1: ["E3", 10], 4: ["B2", 10], 6: ["A2", 10], 12: ["E2", null] }, [2, 9, 2]);
  near(slumber, [190, 170, ...[[170, 170, 190, 190, 210, 210, 210, 210], [210, 210, 226, 226, 246, 246, 246, 246],
    [246, 246, 226, 226, 246, 246, 246, 246]].flatMap(back), 246, 246, 339], 25);
  for (const [format, doc] of Object.entries(slumber)) {
    const cells = laneCells(doc, 0);
    assert.ok(Math.abs(cells[4].note - 0x5000 - overC4(226) * 4096 / 12) < 40, `${format}: the note as written`);
    assert.deepEqual([cells[5].op, cells[5].arg], [0x23, 0xd000], `${format}: and a pause after it`);
    assert.deepEqual([cells[6].note, cells[6].op, cells[6].arg, cells[7].op], [0, 0x0e, 10, 0], `${format}: no pass gets to A-2, so it is a slide`);
  }
  // One glide over the loop's end and round again, which never gets there: a
  // period slide on each row, exact on all twelve. With a number beside it as well.
  for (const num of [0, 1]) {
    const seam = songs({ 0: ["E3", null], 2: ["C2", 4, num], 3: [null, 0], 4: [null, 0], 12: ["E2", null] }, [2, 4, 3]);
    near(seam, [170, 170, ...Array.from({ length: 12 }, (_, i) => 178 + 8 * i), 266, 266], num ? 45 : 8);
    for (const format of num ? ["mod", "s3m"] : Object.keys(seam)) {
      const c = laneCells(seam[format], 0)[2];
      assert.deepEqual([c.note, ...(c.inst ? [c.op, c.op2, c.arg2] : [0, c.op, c.arg])], [0, 0, 0x0e, 4], `${format}: E $0004, in the second slot beside a number, where it strikes nothing`);
    }
  }
  // Begun before the loop: all of its rows, or none.
  near(songs({ 0: ["E3", null], 1: ["C2", 3], 2: [null, 0], 3: [null, 0], 4: [null, 0], 12: ["E2", null] }, [2, 4, 3]),
    [170, ...Array.from({ length: 13 }, (_, i) => 176 + 6 * i), 248, 248], 8);
});

test("it2taud: a glide that a loop's end carries on stops after the loop", () => {
  const G = 7, S = 19;
  const doc = parseTaud(convert("loop.it", { bytes: makeIt({ channels: 2, samples: [IT_SMP], patterns: [[
    { row: 0, ch: 0, note: 48, smp: 1 }, { row: 1, ch: 0, note: 84, cmd: G, info: 4 }, { row: 1, ch: 1, cmd: S, info: 0xb0 },
    { row: 2, ch: 0, cmd: G, info: 4 }, { row: 2, ch: 1, cmd: S, info: 0xb2 }]] }) }));
  const cells = laneCells(doc, 0);
  assert.deepEqual([1, 2, 3].map((r) => [cells[r].note, cells[r].op, cells[r].arg]),
    [[0x7000, 0x10, 0x55], [0, 0x10, 0x55], [0, 0x23, 0xd000]]);
});

test("it2taud: a glide onto another sample takes it at the rate the old one ran at, as Impulse Tracker's does", () => {
  // Keys under 60 play a sine of 32 frames at 8363 Hz, the rest one of 64 at
  // 22050 Hz. The pitches at each row's end are IT.EXE 2.14's own, recorded
  // 2026-12-25 (semitones from 261.63 Hz).
  const sine = (n) => Array.from({ length: 512 }, (_, i) => 128 + Math.round(100 * Math.sin(2 * Math.PI * i / n)));
  const G = 7, samples = [{ data: sine(32), loop: true, c5: 8363 }, { data: sine(64), loop: true, c5: 22050 }];
  const patterns = [[{ row: 0, ch: 0, note: 52, smp: 1 }, { row: 4, ch: 0, note: 62, smp: 1, cmd: G, info: 0x20 }, { row: 5, ch: 0, cmd: G, info: 0x20 },
    { row: 12, ch: 0, note: 55, smp: 1, cmd: G, info: 0x28 }, { row: 13, ch: 0, cmd: G, info: 0 }, { row: 14, ch: 0, cmd: G, info: 0 },
    { row: 20, ch: 0, note: 64, cmd: G, info: 0x40 }]];
  const recorded = { true: { 3: -8.02, 4: -16.02, 5: -12.02, 11: -12.02, 12: -5.02, 14: -5.02 }, false: { 3: -8.02, 4: -18.31, 5: -16.41, 11: -16.41, 12: -5.02, 14: -5.02 } };
  for (const linear of [true, false]) {
    const doc = parseTaud(convert("take.it", { bytes: makeIt({ speed: 3, channels: 1, linear, samples, instruments: [{ keyboard: (k) => [k, k < 60 ? 1 : 2] }], patterns }) }));
    const cells = laneCells(doc, 0);
    assert.deepEqual([4, 12].map((r) => [cells[r].inst, cells[r].op, cells[r].op2, cells[r].arg2]), [[1, 0x10, 0x23, 0xd100], [1, 0x10, 0x23, 0xd100]]);
    assert.deepEqual([cells[20].inst, cells[20].op2], [0, 0], "without a number the old one glides on");
    const eng = new TaudEngine(), out = new Uint8Array(4096), heard = {};
    loadIntoEngine(eng, doc);
    eng.setCuePosition(0, 0);
    eng.play(0);
    const ts = eng.playheads[0].trackerState, v = ts.voices[0];
    for (let row = 0, hz = 0, guard = 0; row < 16 && guard < 9000; guard++) {
      hz = v.playbackRate * SAMPLING_RATE / (v.activeSamplingRate < 10000 ? 32 : 64);
      eng.renderFrames(0, 64, out);
      if (ts.rowIndex !== row) { heard[row] = 12 * Math.log2(hz / 261.63); row = ts.rowIndex; }
    }
    for (const [r, want] of Object.entries(recorded[linear])) assert.ok(Math.abs(heard[r] - want) < 0.06, `${linear ? "linear" : "Amiga"}, row ${r}: ${heard[r].toFixed(2)} for ${want}`);
  }
});

test("it2taud: Amiga slides, glides and vibratos count the periods of the sample's own rate", () => {
  // PitchSlideUpAmiga slides the frequency: one of IT's periods is C5Speed / 8363 of Taud's.
  const E = 5, F = 6, G = 7, H = 8, NOTE = { note: 60, smp: 1 };
  const run = (c5, more = {}) => { const doc = parseTaud(convert("amiga.it", { bytes: makeIt({ channels: 1, linear: false, samples: [{ ...IT_SMP, c5 }], ...more,
    patterns: [[{ row: 0, ch: 0, ...NOTE }, { row: 1, ch: 0, cmd: F, info: 4 }, { row: 2, ch: 0, cmd: E, info: 0xf3 }, { row: 3, ch: 0, vol: 106 },
      { row: 4, ch: 0, ...NOTE }, { row: 5, ch: 0, cmd: H, info: 0x44 }, { row: 6, ch: 0, note: 61, cmd: G, info: 1 }, { row: 7, ch: 0, cmd: G, info: 0 },
      { row: 8, ch: 0, note: 72, cmd: G, info: 1 }]] }) }));
    return { doc, args: laneCells(doc, 0).slice(1, 9).filter((c) => c.op).map((c) => c.arg & 0xffff) }; };
  const one = run(8363), four = run(4 * 8363);
  assert.deepEqual(one.args.slice(0, 4), [4, 0xf003, 4, 0x441c], "F04, EF3, the column's e1 and H44: 4 of 428 periods");
  assert.deepEqual(four.args.slice(0, 4), [16, 0xf00c, 16, 0x446f], "four times as far");
  // G01 is a period a tick, 14 of Taud's units there: 24 periods to C#5 take five rows.
  assert.ok(Math.abs(one.args[4] - 4096 / Math.log(2) / 428) < 1, `${one.args[4]}`);
  assert.ok(Math.abs(four.args[4] - 4 * one.args[4]) <= 3, `${four.args[4]}`);
  const back = ["", "F04", "EF3", "", "", "H44", "G01", "G01", "G01"];
  for (const { doc } of [one, four]) {
    const fx = itEffects(doc).slice(0, 9);
    assert.deepEqual([1, 2, 5, 6, 7, 8].map((r) => fx[r]), [1, 2, 5, 6, 7, 8].map((r) => back[r]), "and back");
  }
  // An instrument's key map transposes: a C5 that plays the sample an octave up.
  const up = run(8363, { instruments: [{ keyboard: (k) => [Math.min(119, k + 12), 1] }] });
  assert.deepEqual(up.args.slice(0, 2), [8, 0xf006]);
});

test("it2taud: a C5Speed past 65535 Hz keeps its pitch, in octaves of detune", () => {
  // Cut off at the field's top it played flat, by two octaves at 256 kHz.
  const doc = parseTaud(convert("high.it", { bytes: makeIt({ channels: 1, samples: [{ ...IT_SMP, c5: 256304 }], patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }]] }) }));
  const i = doc.sampleInstImage, dv = new DataView(i.buffer, i.byteOffset), o = i.length - 262144 + 256;
  assert.deepEqual([dv.getUint16(o + 6, true), dv.getInt16(o + 184, true)], [64076, 8192]);
  // …and in a key map's zones.
  const zones = parseTaud(convert("zones.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP, { ...IT_SMP, c5: 100000 }],
    instruments: [{ keyboard: (k) => [k, k < 72 ? 1 : 2] }], patterns: [[{ row: 0, ch: 0, note: 80, smp: 1 }]] }) }));
  const eng = new TaudEngine(48000);
  loadIntoEngine(eng, zones, 0);
  assert.ok([...eng.instruments[1].extraPatches ?? []].some((p) => p.samplingRate === 50000 && p.sampleDetune === 4096));
});

test("it2taud: Old Effects stops no recall, and a slide in both columns goes by one value", () => {
  // IT_M_EFF.INC: InitCommandE, F and J read no such flag; InitVolumeEffect and
  // InitCommandE write the one memory both columns slide by.
  const E = 5, F = 6, G = 7, J = 10, run = (cells) => laneCells(parseTaud(convert("old.it", { bytes: makeIt({ channels: 1, oldEffects: true, samples: [IT_SMP],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, ...cells.map((c, i) => ({ row: i + 1, ch: 0, ...c }))]] }) })), 0).slice(1, 1 + cells.length);
  const [, e0, , j0] = run([{ cmd: E, info: 3 }, { cmd: E, info: 0 }, { cmd: J, info: 0x47 }, { cmd: J, info: 0 }]);
  assert.equal(e0.arg, 64);
  assert.deepEqual([j0.arg, j0.arg2], [1365, 2389]);
  const both = run([{ vol: 105 + 9, cmd: E, info: 2 }, { vol: 115 + 9, cmd: E, info: 2 }, { vol: 105 + 1, cmd: E, info: 0 }]);
  assert.deepEqual(both.map((c) => [c.op ? c.arg : 0, c.op2]), [[85, 0], [0, 0], [171, 0]], "E02 twice, nothing, and e1's 4 twice");
  assert.equal(run([{ note: 72, vol: 193 + 2, cmd: G, info: 1 }])[0].arg, Math.round(8 * 64 / 3), "a g beside G is the g twice");
  void F;
});

test("it2taud: a number beside a glide puts the volume back, and starts nothing over but under Compatible Gxx", () => {
  // InitCommandG2 and G18; the volume recorded in IT.EXE. Its byte goes, for
  // Taud's would start the envelopes over.
  const G = 7, O = 15, KB = { keyboard: (k) => [k, 1] };
  const run = (opts, compat = false) => { const bytes = makeIt({ channels: 1, samples: [{ ...IT_SMP, vol: 48 }, { ...IT_SMP, vol: 20 }], ...opts, patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 1, ch: 0, vol: 8 },
    { row: 2, ch: 0, note: 72, smp: 1, cmd: G, info: 0x20 }, { row: 3, ch: 0, note: 60, smp: 1, vol: 193 + 5, cmd: O, info: 1 }, { row: 4, ch: 0, note: 72, smp: 1, vol: 7, cmd: G, info: 0x20 },
    { row: 5, ch: 0, note: 60, smp: 2, cmd: G, info: 0x20 }]] }); if (compat) bytes[0x2c] |= 0x20;
    return laneCells(parseTaud(convert("reset.it", { bytes })), 0).slice(2, 6).map((c) => [c.inst, c.volSel === 0 ? Math.round(c.vol * 64 / 255) : null]); };
  const ins = run({ instruments: [KB, KB] });
  assert.deepEqual(ins.slice(0, 3), [[0, 48], [0, 48], [0, 7]], "beside another effect too; the cell's own volume wins");
  assert.deepEqual(run({ instruments: [KB, KB] }, true).slice(0, 3).map((x) => x[0]), [1, 1, 1], "the byte stays under Compatible Gxx");
  // In sample mode there are no envelopes, and Compatible Gxx keeps the sample.
  assert.deepEqual(run({}, true), [[0, 48], [0, 48], [0, 7], [0, 48]]);
});

test("it2taud: with Old Effects any number beside a note-off starts the note over", () => {
  // noteoff3.it: the sample never fades out.
  const KB = { keyboard: (k) => [k, 1] };
  const c = laneCells(parseTaud(convert("off3.it", { bytes: makeIt({ channels: 1, oldEffects: true, samples: [IT_SMP], instruments: [KB, KB],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 2, ch: 0, note: 255, smp: 2 }, { row: 4, ch: 0, note: 62 }]] }) })), 0);
  assert.deepEqual([c[2].note, c[2].inst, c[2].op, c[2].arg], [1, 2, 35, 0xdf00], "Z $DF00 undoes the key-off on its own tick");
  assert.equal(c[4].inst, 0, "and the number beside it is the next note's (engine spec §5.2)");
});

test("it2taud: a filter opens at a note, not on one that sounds", () => {
  // Recorded in IT.EXE 2.14 with "MMX, Filtered" mixing.
  const Z = 26, cut = (cells) => laneCells(parseTaud(convert("z.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [cells.map(([row, note, info]) => ({ row, ch: 0, ...(note ? { note: 60, smp: 1 } : {}), ...(info === undefined ? {} : { cmd: Z, info }) }))] }) })), 0);
  const c = cut([[0, 1, 0x20], [1, 0, 0x7f], [2, 1], [3, 1, 0x40], [4, 1, 0x7f], [5, 0, 0x7e], [6, 1]]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((r) => (c[r].op ? [c[r].op, c[r].arg] : null)),
    [[5, 0x4000], null, [5, 0xff00], [5, 0x8000], [5, 0xff00], [5, 0xfc00], null]);
});

test("it2taud: E, F and G share one memory, but under Compatible Gxx", () => {
  // InitCommandG: bit 5 set, G has its own (ITTECH.TXT says the reverse).
  const E = 5, G = 7, NOTE = { note: 60, smp: 1 };
  const run = (compat) => { const bytes = makeIt({ channels: 1, samples: [IT_SMP], patterns: [[{ row: 0, ch: 0, ...NOTE },
    { row: 1, ch: 0, note: 72, cmd: G, info: 0x10 }, { row: 2, ch: 0, cmd: E, info: 0x03 }, { row: 3, ch: 0, note: 72, cmd: G, info: 0 },
    { row: 4, ch: 0, cmd: E, info: 0 }]] }); if (compat) bytes[0x2c] |= 0x20;
    return laneCells(parseTaud(convert("gef.it", { bytes })), 0).slice(1, 5).map((c) => c.arg); };
  assert.deepEqual(run(false), [0x155, 0x40, 0x40, 0x40], "G00 goes on at the E's 3");
  assert.deepEqual(run(true), [0x155, 0x40, 0x156, 0x40], "(341⅓ a tick, and the glide ends there)");
});

test("a global volume slide moves as many of Taud's 255 as of the tracker's own", () => {
  const W = 23, TW = 0x20;
  const run = (channels, rows) => { const doc = parseTaud(convert("w.it", { bytes: makeIt({ channels, samples: [IT_SMP],
    patterns: [[...Array.from({ length: channels }, (_, ch) => ({ row: 0, ch, note: 60, smp: 1 })), ...rows]] }) }));
    return { doc, at: (ch, r) => { const c = laneCells(doc, ch)[r]; return c.op ? [c.op, c.arg] : null; } }; };
  const it = run(2, [0x03, 0x00, 0x50, 0x1f, 0xf2, 0xff, 0x0c].map((info, i) => ({ row: i + 1, ch: 0, cmd: W, info })));
  assert.deepEqual([1, 2, 3, 4, 5].map((r) => it.at(0, r)),
    [[TW, 0x0600], [TW, 0x0600], [TW, 0xa000], [TW, 0x2f00], [TW, 0xf400]]);
  // More than one W's 15 (14 for a fine one down) goes on, on a lane with no effect there.
  assert.deepEqual([it.at(0, 6), it.at(1, 6)], [[TW, 0xfe00], [TW, 0xfe00]], "WFF is a fine slide down");
  assert.deepEqual([it.at(0, 7), it.at(1, 7)], [[TW, 0x0f00], [TW, 0x0900]]);
  assert.deepEqual(itEffects(it.doc).slice(1, 6), ["W03", "W03", "W50", "W1F", "WF2"], "and back");
  assert.deepEqual(run(1, [{ row: 1, ch: 0, cmd: W, info: 0x0c }]).at(1, 1), [TW, 0x0900], "a lane of its own where the song has no other");
  const muted = makeIt({ channels: 2, samples: [IT_SMP], patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 0, ch: 1, note: 72, smp: 1 },
    { row: 1, ch: 0, cmd: W, info: 0x0c }, { row: 2, ch: 1, cmd: W, info: 0x01 }]] });
  muted[0x41] |= 0x80;
  const lanes = parseTaud(convert("mute.it", { bytes: muted }));
  assert.deepEqual([0, 1, 2].map((r) => laneCells(lanes, 1)[r]).map((c) => [c.note, c.op]), [[0, 0], [0, TW], [0, TW]], "of a muted channel the commands alone (IT.EXE slides by its W)");
  // XM's is 0…64, its up wins, and an $F is a speed.
  const xm = xmCells({ 0: [49, 1, 0, 0, 0], 1: [0, 0, 0, 0x11, 0x02], 2: [0, 0, 0, 0x11, 0], 3: [0, 0, 0, 0x11, 0x31] });
  assert.deepEqual([1, 2, 3].map((r) => xm[r].fx), [[[TW, 0x0800]], [[TW, 0x0800]], [[TW, 0xc000]]]);
});

test("it2taud: Q strikes nothing once the sample has run out", () => {
  const Q = 17, short = { ...IT_SMP, loop: false, data: SQUARE.slice(0, 32) }, long = { ...IT_SMP };
  const ops = (smp, rows) => laneCells(parseTaud(convert("q.it", { bytes: makeIt({ channels: 1, samples: [smp],
    patterns: [rows] }) })), 0).slice(0, 3).map((c) => [c.op, c.arg]);
  const rows = [{ row: 0, ch: 0, note: 60, smp: 1, cmd: Q, info: 0x03 }, { row: 1, ch: 0, cmd: Q, info: 0x03 }];
  assert.deepEqual(ops(long, rows).slice(0, 2), [[0x1a, 0x0300], [0x1a, 0x0300]]);
  assert.deepEqual(ops(short, rows).slice(0, 2), [[0, 0], [0, 0]], "Taud's would start it again");
});

test("it2taud: a Q whose y is 0, or that recalls nothing, strikes on every tick", () => {
  // Recorded from IT.EXE 2.14p3: Q00 on a fresh channel, Q10, Q80 and the Q00 after it each strike six
  // times in a row of six ticks. Taud's Q $x000 does nothing.
  const args = (...infos) => laneCells(parseTaud(convert("q0.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [infos.map((info, row) => ({ row, ch: 0, ...(row ? {} : { note: 60, smp: 1 }), cmd: 17, info }))] }) })), 0)
    .slice(0, infos.length).map((c) => c.op === 0x1a ? c.arg : null);
  assert.deepEqual(args(0x00, 0x10, 0x00, 0x80, 0x03, 0x00), [0x0100, 0x1100, 0x1100, 0x8100, 0x0300, 0x0300]);
});

test("it2taud: Pxy slides the channel's one pan, in 64ths, and stops at the edges", () => {
  const P = 16, X = 24, S = 19, A = 1;
  const run = (rows, more) => {
    const doc = parseTaud(convert("pan.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP], ...more,
      patterns: [Object.entries(rows).map(([row, c]) => ({ row: Number(row), ch: 0, ...c }))] }) }));
    return { doc, at: (r) => { const c = laneCells(doc, 0)[r]; return [c.panSel, c.az, c.op]; } };
  };
  const NOTE = { note: 60, smp: 1 }, p = (info, c = {}) => ({ ...c, cmd: P, info });
  const NONE = [3, 0, 0];
  const forms = run({ 0: NOTE, 1: p(0x03), 2: p(0x20), 3: p(0), 4: p(0x4f), 5: p(0xf4), 6: p(0xff), 7: p(0x41) });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(forms.at),
    [[1, 12, 0], [2, 8, 0], [2, 8, 0], [3, 16, 0], [3, 0x100 | 16, 0], [3, 60, 0]], "a column slide, never Taud's P");
  assert.deepEqual(forms.at(7), NONE, "two nibbles that say nothing do nothing (InitCommandP)");
  assert.deepEqual(itEffects(forms.doc).slice(1, 7), ["P03", "P20", "P20", "P4F", "PF4", "PFF"], "and back");
  // What it reaches is the channel's: the next note stands there, X still says
  // the place itself, and speed 3 slides twice a row.
  const speed = run({ 0: { ...NOTE, cmd: A, info: 3 }, 1: p(0x02), 4: { cmd: X, info: 0x40 }, 6: NOTE });
  assert.deepEqual([speed.at(1), speed.at(4), speed.at(6)], [[1, 8, 0], [0, 64, 0], NONE]);
  // An edge is stated before the way back; beside a pan, the slide's end.
  const edge = run({ 0: NOTE, 1: p(0x80), 3: p(0x02), 5: p(0x80), 6: p(0x02), 8: p(0x02, { vol: 128 + 32 }) });
  assert.deepEqual([1, 2, 3, 5, 6, 7].map(edge.at), [[2, 32, 0], [0, 0, 0], [1, 8, 0], [2, 32, 0], [0, 40, 0], NONE]);
  assert.deepEqual(edge.at(8), [0, 128 + 40, 0]);
  // Surround has no side to slide from.
  assert.deepEqual(run({ 0: { ...NOTE, cmd: S, info: 0x91 }, 1: p(0x04) }).at(1), NONE);
});

test("it2taud: a fine slide is the coarse unit once, an extra-fine a quarter of it", () => {
  const E = 5, F = 6;
  const rows = [[E, 0xf2], [E, 0xe2], [F, 0xf1], [F, 0xe3], [E, 0x10]];
  const song = (linear) => laneCells(parseTaud(convert("fine.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP], linear,
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 },
      ...rows.map(([cmd, info], i) => ({ row: i + 1, ch: 0, cmd, info }))]],
  }) })), 0).slice(1, 1 + rows.length).map((c) => [c.op, c.arg]);
  const TE = 0x0e, TF = 0x0f;
  // Linear: 1/16 semitone = 64/3 units, 1/64 = 16/3; what one leaves over the next makes up: 43 + 10 of 53⅓.
  assert.deepEqual(song(true), [[TE, 0xf02b], [TE, 0xf00a], [TF, 0xf015], [TF, 0xf010], [TE, 0x0155]]);
  // Amiga: whole periods; FE3 (¾) after EE2 (½) nets ¼ up, carried to nothing.
  assert.deepEqual(song(false), [[TE, 0xf002], [0, 0], [TF, 0xf001], [0, 0], [TE, 0x0010]]);
});

test("it2taud: a linear slide goes as far as Impulse Tracker's, which counts whole hertz", () => {
  // Cents from the note after the slides, recorded in IT.EXE 2.14p3 on
  // 2026-12-25 (IT_MUSIC.ASM PitchSlideDownLinear: a table, the fraction
  // dropped on every tick; EE7 and F23 read misprinted entries).
  const E = 5, F = 6;
  const run = (note, slides, { stamp = [0x4e, 0x7e, 0x58, 0xe4], cwt = 0x214 } = {}) => {
    const cells = [{ row: 0, ch: 0, note, smp: 1 }];
    for (const [cmd, info, n] of slides) for (let i = 0; i < n; i++) cells.push({ row: 3 + cells.length, ch: 0, cmd, info });
    const bytes = makeIt({ speed: 5, channels: 1, samples: [IT_SMP], patterns: [cells] });
    bytes.set(stamp, 0x3c);                         // the editing time IT saves
    bytes[0x28] = cwt & 0xff;
    const ends = rowEnds(parseTaud(convert("slide.it", { bytes })), 60);
    return 100 * (ends[59][1] - ends[0][1]);
  };
  const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1, `${what}: ${got.toFixed(1)} for ${want}`);
  const down = [[E, 1, 50]], there = [[E, 1, 20], [F, 1, 20]];
  for (const [note, slides, want] of [[60, down, -1279.5], [60, [[F, 1, 50]], 1235.5], [60, [[E, 2, 50]], -2545.1],
    [60, [[E, 0xe3, 50]], -239.5], [60, [[E, 0xe7, 40]], -191.7], [60, [[F, 0xe7, 40]], 433.4], [36, [[F, 0x23, 1]], 798.6],
    [24, there, -158.7]]) near(run(note, slides), want, JSON.stringify(slides));
  // The released source (2.17 in its files), OpenMPT and whoever else only says "2.14" round.
  for (const as of [{ cwt: 0x217 }, { stamp: [0, 0, 0, 0] }, { stamp: [...Buffer.from("CHBI")] }]) {
    near(run(60, down, as), -1249.8, JSON.stringify(as));
    near(run(24, there, as), 0, JSON.stringify(as));
  }
});

test("it2taud: linear glides arrive with Impulse Tracker's, at their own speed beside a D, and EE0 slides nothing", () => {
  const D = 4, E = 5, F = 6, G = 7, S = 19, NOTE = { note: 60, smp: 1 };
  const run = (rows, more = {}) => parseTaud(convert("glide.it", { bytes: makeIt({ speed: 5, channels: 2, samples: [IT_SMP], ...more,
    patterns: [Object.entries(rows).map(([at, c]) => ({ row: Math.floor(at), ch: at % 1 ? 1 : 0, ...c }))] }) }));
  const show = (c) => [c.op, c.arg, c.op2, c.arg2];
  // InstrAfterMultisamplePorta.it: four ticks of 85⅓ to the key below, which has another sample.
  const semi = run({ 0: { note: 61, smp: 1 }, 1: { note: 60, vol: 193 + 2 }, 4: { smp: 1 } },
    { samples: [IT_SMP, IT_SMP], instruments: [{ keyboard: (k) => [k, k === 60 ? 2 : 1] }] });
  assert.deepEqual(show(laneCells(semi, 0)[1]), [0x10, 0x56, 0, 0]);
  assert.equal(rowEnds(semi, 3)[1][1], 0, "on the note as the row ends");
  // An L glides at the G before it: g4 is 16, whatever that was.
  for (const before of [{}, { 1: { note: 59, cmd: G, info: 0x40 } }]) {
    const cells = laneCells(run({ 0: NOTE, ...before, 2: { note: 48, vol: 193 + 4, cmd: D, info: 1 }, 3: { vol: 193 + 4, cmd: D, info: 1 } }), 0);
    assert.deepEqual(show(cells[2]), [0x10, 0x155, 0x0d, 0x0100]);
    assert.ok(cells[3].op === 0x15 || (cells[3].op === 0x10 && Math.abs(cells[3].arg - 0x155) <= 1), "and on");
  }
  const none = laneCells(run({ 0: NOTE, 1: { cmd: E, info: 0xe0 }, 2: { cmd: F, info: 0xf0 } }), 0);
  assert.deepEqual([none[1].op, none[2].op], [0, 0]);
  // A row in a pattern loop is one cell for all its passes; the rows after it make up for them.
  const loop = run({ 0: NOTE, 1.5: { cmd: S, info: 0xb0 }, 2: { cmd: E, info: 1 }, 3.5: { cmd: S, info: 0xb7 }, 4: { cmd: E, info: 1 }, 5: { cmd: E, info: 1 } });
  assert.equal(laneCells(loop, 0)[2].arg, 0x15);
  const ends = rowEnds(loop, 28), last = ends.at(-1)[1];
  assert.ok(Math.abs(last + 10 * 4 / 16) < 0.01, `${last.toFixed(3)} for -2.5`);
});

test("it2taud carries an Amiga-mode run of extra-fine slides as whole periods", () => {
  const E = 5;
  const cells = laneCells(parseTaud(convert("efine.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP], linear: false,
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 },
      ...Array.from({ length: 8 }, (_, i) => ({ row: i + 1, ch: 0, cmd: E, info: 0xe1 })),
      { row: 9, ch: 0, note: 62 },                          // a new note: the sum restarts
      ...Array.from({ length: 2 }, (_, i) => ({ row: i + 10, ch: 0, cmd: E, info: 0xe1 }))]],
  }) })), 0);
  const slid = cells.slice(1, 12).map((c) => (c.op === 0x0e ? c.arg & 0xfff : 0));
  // Two periods in all, and never more than half a one out on the way.
  const at = slid.map((_, i) => slid.slice(0, i + 1).reduce((a, b) => a + b, 0));
  assert.equal(at[7], 2);
  at.slice(0, 8).forEach((n, i) => assert.ok(Math.abs(n - (i + 1) / 4) <= 0.5, `row ${i + 1}: ${n}`));
  assert.ok(at[10] - at[8] <= 1, "a new note: the sum restarts");
});

test("it2taud times envelopes at the song's starting BPM, row 0's T over the header's", () => {
  const env = (tempo, t) => new Document(parseTaud(convert("env.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP], tempo,
    instruments: [{ keyboard: (k) => [k, 1], vol: [[64, 0], [32, 12], [0, 48]] }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1, ...(t ? { cmd: 20, info: t } : {}) }]],
  }) })));
  const a = env(150, null), b = env(125, 150), c = env(150, 0x05);
  assert.equal(b.songs[0].bpm, 150);
  assert.equal(c.songs[0].bpm, 150, "T $05 slides the tempo; it does not set it");
  assert.deepEqual(b.instruments[1].volEnvelopes, a.instruments[1].volEnvelopes);
  assert.notDeepEqual(env(125, null).instruments[1].volEnvelopes, a.instruments[1].volEnvelopes);
});

// The .IT round trip's second set (IT_M_EFF.INC InitVolumeEffect; TECH.DOC): the
// volume column's g0/h0 recalls, sample headers sharing one data block, the
// channels a subsong leaves empty, and ST3's fine slides and header flags.

test("it2taud resolves a volume-column g0/h0 against the G/H memory it shares", () => {
  const G = 7, H = 8;
  const cells = laneCells(parseTaud(convert("vcrecall.it", { bytes: makeIt({
    channels: 1, samples: [IT_SMP],
    patterns: [[
      { row: 0, ch: 0, note: 60, smp: 1, cmd: H, info: 0x81 },
      { row: 1, ch: 0, vol: 203 },                   // h0: carry on
      { row: 2, ch: 0, vol: 206 },                   // h3: depth 3, speed kept
      { row: 3, ch: 0, cmd: H, info: 0 },            // H00: depth 3 now
      { row: 4, ch: 0, note: 62, cmd: G, info: 4 },
      { row: 5, ch: 0, vol: 193 },                   // g0
    ]],
  }) })), 0).map((c) => [c.op, c.arg]);
  const TG = 0x10, TH = 0x11;
  assert.deepEqual(cells[0], [TH, 0x880b], "a depth of 1 is 1/16 semitone: 10.75 of Taud's");
  assert.deepEqual(cells[1], cells[0], "h0 is the H before it");
  assert.deepEqual(cells[2], [TH, 0x8820]);
  assert.deepEqual(cells[3], [TH, 0x8820], "H00 recalls the depth h3 set");
  assert.equal(cells[4][0], TG);
  assert.deepEqual(cells[5], cells[4], "g0 is the G before it");
});

test("it2taud pools sample headers that share a data block once, and only those", () => {
  const doc = new Document(parseTaud(convert("share.it", { bytes: makeIt({
    channels: 1,
    samples: [IT_SMP, { ...IT_SMP, shares: 0, c5: 9000 }, { ...IT_SMP, c5: 9000 }],
    patterns: [[1, 2, 3].map((smp, i) => ({ row: i, ch: 0, note: 60, smp }))],
  }) })));
  const [a, b, c] = [1, 2, 3].map((n) => doc.instruments[n]);
  assert.equal(b.samplePtr, a.samplePtr, "sample 2 plays sample 1's data");
  assert.equal(b.sampleLength, a.sampleLength);
  assert.notEqual(c.samplePtr, a.samplePtr, "sample 3 has a block of its own, alike or not");
  assert.notEqual(b.samplingRate, a.samplingRate);
});

test("it2taud keeps an empty channel before the last used one, and a volume-only one", () => {
  const doc = parseTaud(convert("gaps.it", { bytes: makeIt({
    channels: 5, samples: [IT_SMP],
    patterns: [[
      { row: 0, ch: 0, note: 60, smp: 1 },
      { row: 0, ch: 2, note: 64, smp: 1 },           // channel 1 stays empty
      { row: 4, ch: 3, vol: 0 },                     // a volume and nothing else
    ]],                                              // channel 4: empty, at the end
  }) }));
  assert.equal(doc.songs[0].numVoices, 4, "IT channel n is lane n; the tail goes");
  assert.ok(laneCells(doc, 1).every((c) => c.inst === 0), "channel 1 is an empty lane");
  assert.equal(laneCells(doc, 2)[0].inst, 1);
  assert.equal(laneCells(doc, 3)[4].vol, 0);
});

test("s3m2taud: ST3's vibrato and tremolo shapes, and its restart at every note", () => {
  // ST3.EXE 3.21 (cs:4050, 417C): the vibrato is added to the PERIOD, so its sine bends
  // down first (Taud's half a cycle on) and its square is down only; the
  // tremolo is added to the VOLUME, so its ramp climbs and its square is up
  // only. A note restarts the counter even under S34…S37 (cs:4A2E), so no
  // shape keeps Taud's phase. Every vibrato row carries the lane's shape.
  const H = 8, S = 19, TS = 28;
  const rows = [[H, 0x44], [S, 0x34], [0, 0], [H, 0x44], [S, 0x32], [0, 0], [H, 0], [S, 0x41], [S, 0x42], [S, 0x40], [S, 0x31], [0, 0], [H, 0]];
  const cells = laneCells(parseTaud(convert("lfo.s3m", { bytes: makeS3m({
    channels: [0],
    instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }],
    patterns: [rows.map(([cmd, info], i) => ({ row: i, ch: 0, cmd, info, ...(i === 0 ? { note: 0x40, inst: 1 } : {}) }))],
  }) })), 0).slice(0, rows.length);
  // (An S row holds the pitch the vibrato ended on, so its S may stand in the second slot;
  // a blank row puts the pitch back and leaves the next H its own.)
  const s = (c, i) => (rows[i][0] !== S ? null : c.op === TS ? c.arg : c.arg2);
  const beside = (c) => (c.op2 === TS ? c.arg2 : null);
  assert.deepEqual(cells.map(s), [null, 0x3080, null, null, 0x3a00, null, null, 0x4800, 0x4900, 0x4000, 0x3100, null, null],
    "S34 sine down first, restarting; S32 square down only; S41 ramp up; S42 square up only; S40 sine; S31 ramp down");
  assert.deepEqual([0, 3, 6, 12].map((i) => beside(cells[i])), [0x3080, 0x3080, 0x3a00, 0x3100],
    "each vibrato row names the shape in force, ST3's default sine included");
});

test("s3m2taud: a fine slide is a whole period once, an extra-fine a quarter, carried", () => {
  const E = 5, F = 6;
  // Flag $40 is ST3.00 volume slides (OpenMPT sets it), not linear frequency:
  // ST3 has no linear slides, so the song stays in period units.
  const lane = (rows) => laneCells(parseTaud(convert("fine.s3m", { bytes: makeS3m({
    channels: [0], flags: 0x40,
    instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 },
      ...rows.map(([cmd, info], i) => ({ row: i + 1, ch: 0, cmd, info }))]],
  }) })), 0).slice(1, 1 + rows.length);
  const TE = 0x0e, TF = 0x0f;
  // FE3 (¾) after EE2 (½) nets ¼ up, carried to nothing.
  assert.deepEqual(lane([[E, 0xf2], [E, 0xe2], [F, 0xf1], [F, 0xe3], [E, 0x10]]).map((c) => [c.op, c.arg]),
    [[TE, 0xf002], [0, 0], [TF, 0xf001], [0, 0], [TE, 0x0010]]);
  const run = lane(Array.from({ length: 8 }, () => [E, 0xe1]));
  let whole = 0;
  run.forEach((c, i) => {
    whole += c.op === TE ? c.arg & 0xfff : 0;
    assert.ok(Math.abs(whole - (i + 1) / 4) < 0.55, `row ${i}: ${whole} periods for ${(i + 1) / 4}`);
  });
  assert.equal(whole, 2, "eight quarters");
});

/** An S3M of whole cells on L1 (or `channels`), read back as ptCells. `rows` is
 *  { row or "row:ch": {note, inst, vol, cmd: "D", info} }. */
function s3mDoc(rows, { channels = [0], instruments = [SQ], ...head } = {}) {
  const cells = Object.entries(rows).map(([at, { cmd, ...c }]) => {
    const [row, ch = 0] = String(at).split(":").map(Number);
    return { row, ch, ...c, ...(cmd ? { cmd: cmd.charCodeAt(0) - 64 } : c.info ? { cmd: 0 } : {}) };
  });
  return parseTaud(convert("rules.s3m", { bytes: makeS3m({ channels, instruments, patterns: [cells], ...head }) }));
}
const SQ = { type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 };
const NOTE = { note: 0x40, inst: 1 };
const FINE = 3;         // a volume column's selector, its value signed by bit 7
const from64 = (v) => Math.round(v * 255 / 64);

test("s3m2taud: one memory for the channel's effects, which a bare parameter fills too", () => {
  const cells = ptCells(s3mDoc({ 0: NOTE, 1: { info: 0x37 }, 2: { cmd: "J", info: 0 },
    3: { cmd: "D", info: 0x02 }, 4: { cmd: "J", info: 0 }, 5: { cmd: "H", info: 0x44 }, 6: { cmd: "D", info: 0 } }));
  const semis = (c) => c.fx.map(([, arg]) => Math.round(arg * 12 / 4096));
  assert.equal(cells[2].fx[0][0], J, "J00 plays the 37 of a row with no command");
  assert.deepEqual(semis(cells[2]), [3, 7]);
  assert.deepEqual(semis(cells[4]).filter((n) => n), [2], "and then D's 02");
  assert.deepEqual(cells[6].fx[0], [0x0d, 0x0400], "H's parameter is remembered as well: 44, where down wins");
});

test("s3m2taud: a vibrato's speed of 0 is the last one, and a depth of 0 none, as ST3.EXE has it", () => {
  // cs:4057: `test al,0F0h` and nothing for the low nibble. OpenMPT keeps both,
  // and a file it wrote is read as it reads it.
  const depths = (cwtv) => ptCells(s3mDoc({ 0: { ...NOTE, cmd: "H", info: 0x48 }, 1: { cmd: "H", info: 0x40 }, 2: { cmd: "H", info: 0x08 }, 3: { cmd: "H", info: 0 } }, { cwtv }))
    .slice(0, 4).map((c) => c.fx.some(([op]) => op === H));
  assert.deepEqual(depths(0x1320), [true, false, true, true]);
  assert.deepEqual(depths(0x5129), [true, true, true, true]);
});

test("s3m2taud: a sample offset waits with the late note it belongs to", () => {
  const cells = ptCells(s3mDoc({ 0: { ...NOTE, cmd: "O", info: 0x01 }, 2: { note: 0x40, cmd: "S", info: 0xd2 } },
    { instruments: [{ ...SQ, data: Uint8Array.from({ length: 2000 }, (_, i) => 100 + (i & 31)), loop: false }] }));
  assert.deepEqual(cells[2].fx.map(([op]) => op).sort(), [O, S].sort());
  assert.deepEqual(cells[2].fx.find(([op]) => op === O), [O, 0x0100], "a note without a number starts where the last one did");
});

test("s3m2taud: a volume slide's first tick is ST3.00's, and K and L have none", () => {
  const slide = (cmd, info, head) => ptCells(s3mDoc({ 0: { ...NOTE, vol: 32 }, 1: { cmd, info } }, head))[1];
  const first = (c) => (c.volSel === FINE && c.vol ? c.vol : null);
  assert.equal(first(slide("D", 0x02)), null, "3.20: from the second tick on");
  for (const head of [{ cwtv: 0x1300 }, { flags: 0x40 }]) {
    const c = slide("D", 0x02, head);
    assert.ok(first(c) !== null, `${JSON.stringify(head)}: on the first tick too`);
    assert.deepEqual(c.fx, [[0x0d, 0x0200]]);
  }
  for (const [cmd, info] of [["K", 0xf2], ["L", 0x2f]]) {
    const c = slide(cmd, info);
    assert.equal(first(c), null, `${cmd}: no fine slide in an ST3 file`);
    assert.ok(c.fx.every(([op]) => op !== 0x0d));
  }
  // …and ST3.21 leaves the motion out as well, the pitch staying where the H ended (a
  // G to it); a later tracker's file has both.
  const after = (head) => ptCells(s3mDoc({ 0: { ...NOTE, cmd: "H", info: 0x44 }, 1: { cmd: "K", info: 0x2f } }, head))[1].fx;
  assert.deepEqual(after(), [[0x10, 0xffff]]);
  assert.ok(after({ cwtv: 0x5130 }).length > 0);
});

test("s3m2taud: a slide by 15 is Taud's own, first tick and all, and comes again with a delayed row", () => {
  const cell = (info, more = {}) => ptCells(s3mDoc({ 0: { ...NOTE, vol: 32 }, 1: { cmd: "D", info, ...more } }))[1];
  assert.deepEqual([cell(0x0f).fx, cell(0xf0).fx], [[[0x0d, 0x0f00]], [[0x0d, 0xf000]]]);
  assert.equal(cell(0x0f).vol, 0, "nothing in the column");
  const doc = s3mDoc({ "0:0": NOTE, "1:0": { cmd: "D", info: 0xf3 }, "1:1": { cmd: "S", info: 0xe2 } }, { channels: [0, 8] });
  assert.deepEqual(ptCells(doc)[1].fx, [[0x0d, 0xf300]], "DF3 on every repeat: the column's fine slide acts once");
});

test("s3m2taud: the header's volume, panning table, mono switch and master volume", () => {
  const first = (head) => { const d = s3mDoc({ "0:0": NOTE, "0:1": NOTE }, { channels: [0, 8], ...head });
    const at = (lane) => wideCell(d.songs[0].patterns[d.songs[0].cues[0][lane] & 0x7fff], 0).az;
    return { song: d.songs[0], pan: [at(0), at(1)] }; };
  assert.deepEqual(first({}).pan, [51, 204], "3 and 12 of 15 without a table");
  assert.deepEqual(first({ pan: [0, 9] }).pan, [0, 153]);
  assert.deepEqual(first({ pan: [0, 9], master: 0x30 }).pan, [128, 128], "a mono song has no sides");
  assert.equal(first({ gvol: 48 }).song.globalVolume, from64(48));
  assert.equal(first({ gvol: 0, cwtv: 0x1300 }).song.globalVolume, 255, "ST3.00 saved none and meant all");
  const louder = first({ master: 0xe0, cwtv: 0x5120 }).song.mixingVolume, plain = first({ cwtv: 0x5120 }).song.mixingVolume;
  assert.ok(Math.abs(first({ master: 0x98, cwtv: 0x5120 }).song.mixingVolume / plain - 0.5) < 0.01, "$18 is half of $30");
  assert.ok(louder > plain);
});

test("s3m2taud: a 16-bit sample keeps all its frames, a volume over 64 does nothing", () => {
  const data = Array.from({ length: 600 }, (_, i) => (i % 32 < 16 ? 0xf000 : 0x1000));
  const doc = s3mDoc({ 0: NOTE, 1: { cmd: "V", info: 0x41 }, 2: { cmd: "V", info: 0x20 }, 3: { cmd: "T", info: 0x1f },
    4: { cmd: "C", info: 0x65 }, 5: { vol: 40 } }, { instruments: [{ ...SQ, data, bits16: true, loop: false }] });
  assert.equal(new Document(doc).instruments[1].sampleLength, 600);
  const cells = ptCells(doc);
  assert.deepEqual(cells[1].fx, []);
  assert.deepEqual([cells[2].fx, cells[5].fx], [[], [[0x16, from64(32) << 8]]], "V $20, at the lane's next volume");
  assert.deepEqual(cells[3].fx, [], "a tempo below 32 is none");
  assert.deepEqual(cells[4].fx, [], "a break past row 63 is none (ST3.EXE cs:3DFC)");
});

test("s3m2taud: a channel has one place, and every way to move it writes the panning column", () => {
  // Taud adds the lane's pan (S $80xx, P) to the column's, where the channel's
  // own place is: S8C beside it once landed in the middle.
  const song = (rows, head) => { const d = s3mDoc(rows, { orders: [0, 0], ...head });
    return (cue, r) => { const c = wideCell(d.songs[0].patterns[d.songs[0].cues[cue][0] & 0x7fff], r); return { sel: c.panSel, az: c.az }; }; };
  const set = (at, cue, r) => { const c = at(cue, r); assert.equal(c.sel, 0, `cue ${cue} row ${r}`); return c.az; };
  const at = song({ 0: NOTE, 1: { cmd: "X", info: 0x19 }, 2: { cmd: "X", info: 0x80 }, 3: { cmd: "X", info: 0xa4 }, 4: { cmd: "S", info: 0x8c } });
  assert.deepEqual([0, 1, 2, 3, 4].map((r) => set(at, 0, r)), [51, 50, 255, 128, 204], "X is seven bits, S8x four");
  assert.equal(set(at, 1, 0), 204, "and it is still there in the next cue");
  const omp = { cwtv: 0x5120 };
  const col = song({ 0: NOTE, 1: { vol: 128 + 16 } }, omp);
  assert.deepEqual([set(col, 0, 1), set(col, 1, 0)], [64, 64]);
  assert.notEqual(song({ 0: NOTE, 1: { vol: 128 + 16 } })(0, 1).sel, 0, "ST3 has no panning in its volume column");
  const slid = song({ 0: NOTE, 1: { cmd: "P", info: 0x02 }, 2: { cmd: "P", info: 0 }, 3: { cmd: "P", info: 0x1f } }, omp);
  assert.deepEqual([slid(0, 1), slid(0, 2)], [{ sel: 1, az: 8 }, { sel: 1, az: 8 }], "right by 2 of 64 a tick, and P00 again");
  assert.equal(set(slid, 1, 0), 51 + 2 * 5 * 8 - 4, "ten ticks on, one fine step back");
  // The channel stops at the edge, where Taud's axis runs on: the edge is said
  // before the way back.
  const P = (info) => ({ cmd: "P", info });
  const edge = song({ 0: { ...NOTE, cmd: "X", info: 0x40 }, 1: P(0x80), 3: P(0x02), 5: P(0x80), 6: P(0x02), 7: P(0x02) }, omp);
  assert.deepEqual([edge(0, 1), set(edge, 0, 2), edge(0, 3)], [{ sel: 2, az: 32 }, 0, { sel: 1, az: 8 }]);
  assert.deepEqual([set(edge, 0, 6), edge(0, 7)], [40, { sel: 1, az: 8 }], "no column free: where the slide ends");
});

test("s3m2taud: O recalls, wraps round the loop, and past the end plays nothing", () => {
  const inst = { ...SQ, data: Array.from({ length: 2000 }, (_, i) => (i & 16 ? 200 : 50)) };
  const at = (rows, loop) => ptCells(s3mDoc(rows, { instruments: [{ ...inst, loop }] }));
  const offset = (c) => c.fx.find(([op]) => op === O)?.[1] ?? 0;
  const memory = at({ 0: { ...NOTE, cmd: "O", info: 2 }, 1: { note: 0x40 }, 2: NOTE, 3: { ...NOTE, cmd: "O", info: 0 } }, false);
  assert.deepEqual([0, 1, 2, 3].map((r) => offset(memory[r])), [512, 512, 0, 512],
    "a bare note starts there again, an instrument number from the beginning");
  assert.equal(offset(at({ 0: { ...NOTE, cmd: "O", info: 9 } }, false)[0]), 2000, "at the end: silence");
  assert.equal(offset(at({ 0: { ...NOTE, cmd: "O", info: 7 } }, [500, 1500])[0]), 500 + (1792 - 1500), "a GUS has wrapped");
});

// ── arpeggios that do not go so many semitones up (item 491) ────────────────

/** J's two offsets of a cell in semitones; -8 octaves is a sample that stands still. */
const arpOf = (c) => {
  assert.deepEqual(c.fx.map(([op]) => op), [J, COLON]);
  return c.fx.map(([, a]) => +(((a << 16) >> 16) * 12 / 4096).toFixed(2) + 0);
};

test("mod2taud: past the top of ProTracker's table an arpeggio comes round to low notes", () => {
  // Every number here is what the programs 1.1A, 1.1B and 2.3D send to Paula (tsvm protracker_1/probes/arpeggio.py).
  const at = (finetune, cells) => ptCells(modToTaud(makePtMod([cells], [{ ...LOOPED, finetune }])));
  const semis = (from, to) => 12 * Math.log2(from / to);
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.12, `${got} for ${want}`));
  const top = at(0, { "0:0": [113, 1, 0, 0x23], "1:0": [0, 0, 0, 0x4f], "2:0": [127, 1, 0, 0x13], "3:0": [120, 1, 0, 0x0c], "4:0": [113, 1, 0, 0x11], "5:0": [214, 1, 0, 0xbd] });
  near(arpOf(top[0]), [semis(113, 850), semis(113, 802)]);          // finetune +1's C-1 and C#1
  near(arpOf(top[1]), [semis(113, 757), semis(113, 401)]);
  assert.deepEqual([top[2].note, ...arpOf(top[2])], [at(0, { "0:0": [127, 1, 0, 0] })[0].note, 1, -96], "one past B-3 is a period of 0");
  near(arpOf(top[3]), [0, semis(120, 505)]);
  assert.deepEqual(arpOf(top[4]), [-96, -96]);
  near(arpOf(top[5]), [11, semis(214, 850)]);
  // …of the next finetune, +7's being -8, and behind -1 the editor's own data.
  near(arpOf(at(7, { "0:0": [113, 1, 0, 0x23] })[0]), [semis(108, 907), semis(108, 856)]);
  near(arpOf(at(-1, { "0:0": [113, 1, 0, 0x24] })[0]), [semis(114, 774), semis(114, 2314)]);
  // Paula holds the byte it has for 37 ms at 125 BPM: the second note of such a round is not heard either.
  assert.deepEqual(arpOf(at(0, { "0:0": [113, 1, 0, 0x15] })[0]), [-96, -96]);
  assert.ok(arpOf(at(0, { "0:0": [113, 1, 0xf, 180], "1:0": [0, 0, 0, 0x15] })[1])[1] > -40, "at 180 it is");
  // changing waves.mod, order 23: a real song.
  assert.ok(at(0, { "0:0": [120, 1, 0, 0xc0] })[0].fx[0][1] > 0x8000);
});

test("mod2taud: an arpeggio's notes are the table's, wherever a slide has left the channel", () => {
  const one = (cells) => ptCells(modToTaud(makePtMod([cells], [LOOPED])));
  const slid = one({ "0:0": [428, 1, 0, 0], "1:0": [0, 0, 0xe, 0x1a], "2:0": [0, 0, 0, 0x37], "3:0": [0, 0, 0, 0x30] });
  // 418 lies between C-2 and C#2 (404): the three semitones count from C#2, and the 0 is C#2 itself.
  const from = 12 * Math.log2(428 / 418);
  [[slid[2], [4, 8]], [slid[3], [4, 1]]].forEach(([c, want]) =>
    arpOf(c).forEach((v, i) => assert.ok(Math.abs(v - (want[i] - from)) < 0.12, `${v}, not ${want[i] - from}`)));
  // A module with a note ProTracker has not came from a tracker without its table.
  const later = one({ "0:0": [113, 1, 0, 0x47], "1:0": [107, 1, 0, 0] });
  assert.deepEqual(arpOf(later[0]), [4, 7].map((n) => +(Math.round(n * 4096 / 12) * 12 / 4096).toFixed(2)));
});

test("s3m2taud: ScreamTracker 3's limits stop an arpeggio's notes as they do any other", () => {
  // ST3.EXE 3.21, run: with the Amiga limits (flag $10) the E01 after a B-5 with J5C goes on from 453, without them from 226.
  const rows = { 0: { note: 0x59, inst: 1, cmd: "J", info: 0x15 }, 1: { note: 0x5b, inst: 1, cmd: "J", info: 0x5c }, 2: { note: 0x79, inst: 1, cmd: "J", info: 0x37 } };
  const free = ptCells(s3mDoc(rows)), held = ptCells(s3mDoc(rows, { flags: 0x10 }));
  assert.deepEqual([0, 1, 2].map((r) => arpOf(free[r]).map(Math.round)), [[1, 5], [5, 12], [3, 7]]);
  assert.deepEqual([0, 1, 2].map((r) => arpOf(held[r]).map(Math.round)), [[1, 2], [0, 0], [0, 0]]);
});

test("xm2taud: an arpeggio with one slot left counts from the nearest note too, in 75 cent steps", () => {
  // Up by 7 sixteenths the nearest note is the one below, by 9 the one above.
  const fx = (r) => xmCells({ 0: [49, 1, 0, 4, 0x44], 1: [0, 0, 0, 0xe, 0x17], 2: [0, 0, 0xb4, 0, 0x37], 3: [0, 0, 0, 0xe, 0x12], 4: [0, 0, 0xb4, 0, 0x37] }, setSpeed(4))[r].fx;
  const coarse = (r) => fx(r).find(([op]) => op === J)[1];
  assert.equal(fx(2).length, 2, "a vibrato of the volume column beside it");
  assert.equal(coarse(2), 0x0309, "2.56 and 6.56 semitones");
  assert.equal(coarse(4), 0x050a, "and 3.44 and 7.44 from the other side");
});

test("mon2taud: MONOTONE's arpeggio is whole semitones, not J's 75 cent bytes", () => {
  const bytes = new Uint8Array(0x15f + 64 * 2).fill(0);
  bytes.set([8, ...[..."MONOTONE"].map((c) => c.charCodeAt(0))]);
  bytes[0x5c] = bytes[0x5d] = 1;
  bytes.fill(0xff, 0x60, 0x15f);
  const cell = (row, note, arg) => new DataView(bytes.buffer).setUint16(0x15f + row * 2, (note << 9) | arg, true);
  cell(0, 40, 0o47); cell(1, 0, 0o37); cell(2, 40, 0);
  const cells = ptCells(parseTaud(convert("song.mon", { bytes })));
  assert.deepEqual([0, 1].map((r) => arpOf(cells[r]).map((v) => +v.toFixed(1))), [[4, 7], [3, 7]]);
  assert.deepEqual(cells[2].fx, []);
});

test("s3m2taud: slides in periods, from an arpeggio's last pitch, to a stop at nothing", () => {
  const C4 = 1712;        // ST3 counts quarters of an Amiga period
  const cells = ptCells(s3mDoc({ 0: NOTE, 1: { cmd: "F", info: 0x10 }, 2: { note: 0x47, cmd: "G", info: 0x04 },
    8: { note: 0x40, inst: 1, cmd: "J", info: 0x0c }, 9: { cmd: "E", info: 0xf1 },
    16: { note: 0x70, inst: 1 }, 17: { cmd: "F", info: 0xff }, 18: { cmd: "F", info: 0xff }, 19: { cmd: "F", info: 0xff }, 20: { cmd: "F", info: 0xff } }));
  assert.deepEqual(cells[1].fx, [[0x0f, 0x10]], "an F is an F: periods in both");
  // G04: 16 units a tick, five ticks, from where F10 left the channel.
  const from = C4 - 5 * 64, glide = cells[2].fx.find(([op]) => op === G)[1] * 5;
  assert.ok(Math.abs(cents(0, glide) - periodCents(from, from - 80)) < 4);
  // Six ticks of J0C end on the octave; the slide goes on from there.
  assert.ok(Math.abs(cents(0x5000, pitchOf(cells[9])) - periodCents(C4, C4 / 2 + 4)) < 3);
  assert.ok(cells.slice(17, 21).some((c) => c.note === CUT || c.fx.some(([op, a]) => op === S && a >> 12 === 0xc)),
    "a period of 0 stops the note");
});

test("s3m2taud, it2taud: what a slide's whole periods leave over is a fine slide beside it", () => {
  // 2nd_pm.s3m, lane 8: A-4 with F25 at speed 3, a sample of 8203 Hz. ST3 goes from period 1035
  // to 739 (ST3.EXE 3.21, recorded), in Taud's periods 36.4 a tick; two of 36 end 7 cents short.
  const s3m = ptCells(s3mDoc({ 0: { note: 0x49, inst: 1, cmd: "F", info: 0x25 }, 1: {} }, { speed: 3, instruments: [{ ...SQ, c2spd: 8203 }] }));
  const it = ptCells(parseTaud(convert("rest.it", { bytes: makeIt({ channels: 1, linear: false, speed: 3, samples: [{ ...IT_SMP, c5: 8203 }],
    patterns: [[{ row: 0, ch: 0, note: 69, smp: 1, cmd: 6, info: 0x25 }]] }) })));
  for (const [name, cells] of [["s3m", s3m], ["it", it]]) {
    assert.deepEqual(cells[0].fx, [[0x0f, 0x24], [0x0f, 0xf001]], name);
    const from = 428 * 2 ** (-(pitchOf(cells[0]) - 0x5000) / 4096);
    assert.ok(Math.abs(periodCents(from, from - 2 * 0x24 - 1) - periodCents(1035, 739)) < 3, name);
  }
  // Nothing beside a slide of whole periods, and nothing where a glide still waits to be paused.
  const plain = ptCells(s3mDoc({ 0: { ...NOTE, cmd: "F", info: 0x25 } }, { speed: 3 }));
  assert.deepEqual(plain[0].fx, [[0x0f, 0x25]]);
  const waits = ptCells(s3mDoc({ 0: { note: 0x49, inst: 1 }, 1: { note: 0x59, cmd: "G", info: 0x04 }, 2: { cmd: "F", info: 0x25 } },
    { speed: 3, instruments: [{ ...SQ, c2spd: 8203 }] }));
  assert.ok(waits[2].fx.filter(([op]) => op === 0x0f).length === 1 && waits[2].fx.length === 2, JSON.stringify(waits[2].fx));
});

test("s3m2taud, xm2taud, it2taud: behind a loop's end stand the frames that sound next", () => {
  // The engine's interpolation reads two frames on, whatever lies there: bb.s3m has silence at
  // another level behind its loops, a click each time round that neither ST3 nor IT makes.
  const data = Uint8Array.from({ length: 32 }, (_, i) => (i < 20 ? 150 + i : 0));
  const sampleOf = (doc) => { const im = doc.sampleInstImage, r = im.subarray(im.length - 262144 + 256), u = (o) => r[o] | (r[o + 1] << 8);
    return { data: [...im.subarray(u(0) + u(2) * 65536, u(0) + u(2) * 65536 + u(4))], loop: [u(10), u(12), r[14] & 7] }; };
  const with_ = (at, two) => { const d = [...data]; d[at] = two[0]; d[at + 1] = two[1]; return d; };
  const cell = [{ row: 0, ch: 0, note: 60, smp: 1 }];
  const s3m = (loop, d = data) => sampleOf(s3mDoc({ 0: NOTE }, { instruments: [{ ...SQ, data: d, loop }] }));
  const it = (smp) => sampleOf(parseTaud(convert("guard.it", { bytes: makeIt({ channels: 1, samples: [{ ...IT_SMP, data, ...smp }], patterns: [cell] }) })));

  assert.deepEqual(s3m([4, 20]), { data: with_(20, [154, 155]), loop: [4, 20, 1] });
  assert.deepEqual(it({ loop: { beg: 4, end: 20 } }), { data: with_(20, [154, 155]), loop: [4, 20, 1] });
  // A sample that ends with its loop grows by the two; a loop of one frame is that frame again.
  assert.deepEqual(s3m([4, 20], data.slice(0, 20)), { data: [...data.slice(0, 20), 154, 155], loop: [4, 20, 1] });
  assert.deepEqual(s3m([4, 5]).data, with_(5, [154, 154]));
  // No loop: as it was. A sustain loop is left at the key-off, and what is behind it plays.
  assert.deepEqual(s3m(null).data, [...data]);
  assert.deepEqual(it({ loop: null, sus: { beg: 4, end: 20 } }).data, [...data]);

  // A ping-pong loop turns round: its last two, last first.
  const b = makeXmSong([{ rows: 4, "0:0": [49, 1, 0, 0, 0] }]), smp = b.length - 32 - 40, dv = new DataView(b.buffer);
  const raw = []; for (let i = 0, v = 0; i < 32; i++) { v = (v + b[b.length - 32 + i]) & 0xff; raw.push(v ^ 0x80); }
  for (const [kind, two] of [[1, [raw[4], raw[5]]], [2, [raw[19], raw[18]]]]) {
    dv.setUint32(smp + 4, 4, true); dv.setUint32(smp + 8, 16, true); b[smp + 14] = kind;
    const got = sampleOf(parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: b }], output: "/out.taud", onLog: () => {} })));
    assert.deepEqual(got, { data: [...raw.slice(0, 20), ...two, ...raw.slice(22)], loop: [4, 20, kind] }, `XM loop type ${kind}`);
  }
});

test("s3m2taud: a note is held to ST3's longest period in an ST3 file only", () => {
  const low = { ...SQ, c2spd: 1024 };       // C-4 is 13981: G-2 would be 37000
  const pitch = (cwtv) => pitchOf(ptCells(s3mDoc({ 0: { note: 0x27, inst: 1 } }, { instruments: [low], cwtv }))[0]);
  assert.equal(Math.round(pitch(0x5120)), 0x5000 - 2 * 4096 + Math.round(7 * 4096 / 12));
  assert.ok(Math.abs(cents(0x5000, pitch(0x1320)) - periodCents(13981, 32767)) < 2);
});

test("s3m2taud: Q strikes a sample that is over, but nothing after ^^^", () => {
  const short = { ...SQ, data: SQUARE.slice(0, 16), loop: false };
  const cells = ptCells(s3mDoc({ 0: NOTE, 2: { cmd: "Q", info: 0x01 }, 4: { note: 254 }, 5: { cmd: "Q", info: 0x01 } }, { instruments: [short] }));
  // Taud's Q strikes a sample that has run out too. ST3's first strike is on
  // the row's second tick, and Taud's countdown would strike the first: the
  // note before is given a Q that strikes nothing and leaves it at 2.
  assert.deepEqual([cells[2].note, cells[2].fx], [0, [[Q, 0x0100]]]);
  assert.deepEqual(cells[0].fx, [[Q, 0x0700]]);
  assert.deepEqual([cells[5].note, cells[5].fx], [0, []]);
});

test("s3m2taud: the row after a roll says the volume ST3 is at, where Q left another", () => {
  // ST3.EXE 3.21: Q62 twice takes 48 to 18 and 3 (its two thirds are 10/16), Q's to 21 and 6.
  const at48 = { instruments: [{ ...SQ, volume: 48 }] }, SET = 0, TD = 0x0d;
  const c = ptCells(s3mDoc({ 0: { ...NOTE, cmd: "Q", info: 0x62 }, 1: { cmd: "Q", info: 0x62 }, 3: { cmd: "D", info: 0x01 } }, at48));
  assert.deepEqual([c[1].volSel, c[1].vol, c[1].fx], [SET, from64(18), [[Q, 0x6200]]]);
  assert.deepEqual([c[2].volSel, c[2].vol], [SET, from64(3)]);
  assert.deepEqual([c[3].volSel, c[3].vol, c[3].fx], [FINE, 0, [[TD, 0x0100]]], "said once");
  const fine = ptCells(s3mDoc({ 0: { ...NOTE, cmd: "Q", info: 0x62 }, 1: { cmd: "D", info: 0x2f } }, at48))[1];
  assert.deepEqual([fine.volSel, fine.vol, fine.fx], [SET, from64(20), []], "a fine slide is in it");
  // x = 0 is no change here, and only Q00 recalls.
  const x0 = ptCells(s3mDoc({ 0: { ...NOTE, cmd: "Q", info: 0x12 }, 1: { cmd: "Q", info: 0x02 }, 2: { cmd: "Q", info: 0x12 }, 3: { cmd: "Q", info: 0 } }, at48));
  assert.deepEqual(x0.slice(0, 4).map((k) => k.fx[0]?.[1]), [0x1200, 0x0200, 0x1200, 0x1200]);
});

test("s3m2taud: a note without an instrument number after SCx sounds at the volume the channel had", () => {
  // ST3's cut stops the voice (speed 0) and leaves avol at 48; Taud's takes the volume to 0.
  const c = ptCells(s3mDoc({ 0: NOTE, 1: { cmd: "S", info: 0xc2 }, 3: { note: 0x42 } }, { instruments: [{ ...SQ, volume: 48 }] }));
  assert.notEqual(c[2].volSel, 0, "nothing before the note: it would bring the old one back");
  assert.deepEqual([c[3].volSel, c[3].vol], [0, from64(48)]);
});

test("s3m2taud: the volume follows ST3 through rolls, cuts and delays, which share a counter", () => {
  // Random channels as ST3.EXE 3.21 played them (Sound Blaster): avol after each row. A row that cuts, and
  // those up to the next note, are silent there whatever it says.
  const lanes = [
    [[[64, 1, 255, 17, 1], [64, 1, 255, 0, 0], [64, 1, 255, 17, 101], [66, 0, 255, 0, 0], [255, 0, 255, 17, 98], [255, 0, 255, 17, 114], [64, 1, 255, 17, 98], [255, 0, 255, 4, 248], [255, 0, 255, 17, 98], [255, 0, 255, 17, 99], [255, 0, 255, 4, 253], [255, 0, 255, 0, 0]],
      [48, 48, 30, 30, 11, 1, 11, 3, 0, 0, 0, 0]],
    [[[64, 1, 255, 17, 115], [255, 0, 53, 17, 117], [255, 0, 255, 0, 0], [255, 0, 255, 17, 96], [255, 0, 255, 19, 213], [66, 0, 255, 17, 228], [255, 0, 255, 19, 212], [255, 1, 255, 0, 0], [255, 0, 255, 17, 99], [64, 1, 255, 17, 4], [255, 0, 255, 0, 0], [255, 0, 60, 0, 0], [64, 1, 255, 17, 5], [255, 0, 255, 4, 143], [255, 0, 255, 17, 227], [66, 0, 255, 0, 0], [255, 0, 255, 4, 4], [255, 0, 255, 0, 0], [255, 0, 255, 17, 101], [255, 0, 255, 17, 2], [255, 0, 255, 17, 117], [255, 0, 255, 17, 144]],
      [24, 26, 26, 26, 26, 39, 39, 48, 30, 48, 48, 60, 48, 56, 63, 63, 43, 43, 26, 26, 13, 13]],
  ];
  const rows = Object.fromEntries(lanes.flatMap(([cells], l) => cells.map(([note, inst, vol, cmd, info], r) => [`${r}:${l}`,
    { ...(note === 255 ? {} : { note }), ...(inst ? { inst } : {}), ...(vol === 255 ? {} : { vol }), ...(cmd ? { cmd: String.fromCharCode(64 + cmd), info } : {}) }]).filter(([, c]) => Object.keys(c).length)));
  const got = volumeEnds(s3mDoc(rows, { channels: [0, 1], instruments: [{ ...SQ, volume: 48 }] }), 2, 22);
  lanes.forEach(([cells, want], l) => endsAt(got[l], want, (r) => cells[r][3] === 17, `lane ${l}`));
});

test("s3m2taud: of two row delays the first of ST3's channel order counts", () => {
  // R1 is written in the first column, L1 in the second: L channels run first.
  const doc = s3mDoc({ "0:0": { ...NOTE, cmd: "S", info: 0xe1 }, "0:1": { ...NOTE, cmd: "S", info: 0xe3 } }, { channels: [8, 0] });
  const delays = [0, 1].flatMap((lane) => ptCells(doc, lane)[0].fx.filter(([op, a]) => op === S && a >> 12 === 0xe).map(([, a]) => (a >> 8) & 15));
  assert.deepEqual(delays, [3]);
});

test("s3m2taud lays a broken loop out as ST3 plays it: 1, then 4 2 1 2", () => {
  // weirdloop.s3m's rows. The break waits for the loop to end, and the last
  // order's break goes on in the first.
  const insts = [1, 2, 3, 4].map(() => SQ);
  const doc = s3mDoc({ 0: { note: 0x40, inst: 1, cmd: "C", info: 3 }, 1: { note: 0x40, inst: 2, cmd: "S", info: 0xb1 },
    2: { note: 0x40, inst: 3, cmd: "S", info: 0xb0 }, 3: { note: 0x40, inst: 4, cmd: "C", info: 1 } }, { instruments: insts });
  const cells = ptCells(doc);
  assert.deepEqual(cells.filter((c) => c.inst).map((c) => c.inst), [1, 4, 2, 1, 2]);
  assert.ok(cells.every((c) => c.fx.every(([op, a]) => op !== 0x0c && !(op === S && a >> 12 === 0xb))), "no break or loop is left");
  // …and round again from the 4, for good (played in ST3.EXE: rows 0, then 3 1 0 1).
  assert.deepEqual(cells.flatMap((c) => c.fx.filter(([op]) => op === 0x0b)), [[0x0b, 1]]);
});

test("mod2taud, s3m2taud: a break out of the last pattern goes round in the first, its patterns left as they are", () => {
  const B = 0x0b, C = 0x0c, NOTE2 = [428, 1, 0, 0];
  const flow = (doc) => { const s = doc.songs[0]; const at = (c, lane) => { const w = s.cues[c][lane] & 0x7fff; return w === 0x7fff ? null : new Document(doc).patternAt(0, w)?.[63]; };
    return [0, 1].map((c) => [0, 1, 2, 3].flatMap((l) => { const x = at(c, l); return x ? [[x.effect, x.effectArg], [x.effect2, x.effectArg2]].filter(([op]) => op === B || op === C) : []; })); };
  const mod = (arg) => modToTaud(makePtMod([{ "0:0": NOTE2 }, { "0:0": NOTE2, "63:1": [0, 0, 0xd, arg] }], [LOOPED]));
  assert.deepEqual(flow(mod(0x16)), [[], [[C, 16], [B, 0]]]);
  assert.deepEqual(flow(mod(0x00)), [[], [[C, 0]]], "to the first row: the song's end");
  const s3m = parseTaud(convert("round.s3m", { bytes: makeS3m({ channels: [0], instruments: [SQ],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }], [{ row: 63, ch: 0, cmd: 3, info: 0x16 }]] }) }));
  assert.deepEqual(flow(s3m), [[], [[C, 16], [B, 0]]]);
  // …and the engine goes there.
  const eng = new TaudEngine(48000);
  loadIntoEngine(eng, s3m, 0);
  eng.play(0);
  const buf = new Uint8Array(1024), seen = [];
  for (let n = 0; n < 48000 * 16 / 128; n++) {
    eng.renderFrames(0, 128, buf);
    const t = eng.playheads[0].trackerState, k = `${t.cuePos}:${t.rowIndex}`;
    if (seen.at(-1) !== k) seen.push(k);
  }
  assert.equal(seen[seen.indexOf("1:63") + 1], "0:16");
});

/** The first `rows` rows the engine plays of a song, as runs "cue:first-last";
 *  "end" where it stops. */
function heardRows(doc, rows = 400) {
  const eng = new TaudEngine(48000);
  loadIntoEngine(eng, doc, 0);
  eng.play(0);
  const buf = new Uint8Array(1024), runs = [];
  for (let n = 0; ;) {
    eng.renderFrames(0, 512, buf);
    if (!eng.playheads[0].isPlaying) { runs.push("end"); break; }
    const { cuePos: c, rowIndex: r } = eng.playheads[0].trackerState, last = runs.at(-1);
    if (last && last[0] === c && last[2] === r) continue;
    if (n++ === rows) break;
    if (last && last[0] === c && last[2] + 1 === r) last[2] = r;
    else runs.push([c, r, r]);
  }
  return runs.map((x) => (x === "end" ? x : `${x[0]}:${x[1]}-${x[2]}`)).join(" ");
}

test("it2taud: jumps, breaks and pattern loops lead where Impulse Tracker's do", () => {
  const B = 2, C = 3, S = 19, at = (row, ch, cmd, info) => ({ row, ch, cmd, info });
  const pat = (cells, rows = 64) => Object.assign([{ row: 0, ch: 0, note: 60, smp: 1 }, ...cells], { rows });
  const heard = (patterns, { orders, rows } = {}) =>
    heardRows(parseTaud(convert("flow.it", { bytes: makeIt({ samples: [IT_SMP], patterns, orders }) })), rows);
  // weirdloop.it's shape: 1 4 2 1 4 2, then 3 4 2 for ever (IT_M_EFF.INC
  // InitCommandC waits on a loop, InitCommandSBx leaves its start behind it).
  const weird = [1, 2, 3, 4].map((n, row) => ({ row, ch: 0, note: 48 + n, smp: 1 }));
  weird[0] = { ...weird[0], cmd: C, info: 3 }; weird[1] = { ...weird[1], cmd: S, info: 0xb1 };
  weird[2] = { ...weird[2], cmd: S, info: 0xb0 }; weird[3] = { ...weird[3], cmd: C, info: 1 };
  assert.equal(heard([Object.assign(weird, { rows: 32 })], { rows: 13 }),
    "0:0-0 1:0-0 2:0-0 3:0-0 4:0-0 5:0-1 4:0-0 5:0-1 4:0-0 5:0-1");
  // Agreeing songs are left as they are.
  assert.equal(heard([pat([]), pat([at(40, 1, C, 0)])]), "0:0-63 1:0-40 end");
  assert.equal(heard([pat([]), pat([at(40, 1, C, 32)])], { rows: 150 }), "0:0-63 1:0-40 0:32-63 1:0-12");
  // A jump to a "+++" goes on past it; one past the list goes round.
  assert.equal(heard([pat([]), pat([at(20, 1, B, 2)]), pat([])], { orders: [0, 1, 254, 2] }), "0:0-63 1:0-20 2:0-63 end");
  assert.equal(heard([pat([at(9, 1, B, 9)])], { rows: 17 }), "0:0-9 0:0-6");
  // A pattern of 80 rows is two cues: a break in the first leaves both, a loop
  // may cross the seam, and a break may land behind it.
  assert.equal(heard([pat([at(10, 1, C, 0)], 80), pat([])]), "0:0-10 1:0-63 end");
  assert.equal(heard([pat([at(60, 1, S, 0xb0), at(70, 1, S, 0xb1)], 80)]), "0:0-63 1:0-6 2:0-19 end");
  assert.equal(heard([pat([at(10, 1, C, 70)]), pat([], 80)]), "0:0-10 1:0-9 end");
  // A loop's start outlives its pattern.
  assert.equal(heard([pat([at(48, 1, S, 0xb0)]), pat([at(50, 1, S, 0xb1)])]), "0:0-63 1:0-50 2:0-15 end");
});

test("xm2taud: jumps, breaks and pattern loops lead where FastTracker 2's do", () => {
  // Each rule as FT2.EXE 2.09 itself plays it (tsvm reference_materials/
  // fasttracker_2.09, README "Which row comes next"); the long patterns are Taud's.
  const B = (x) => [0, 0, 0, 0x0b, x], D = (x) => [0, 0, 0, 0x0d, x], L = (x) => [0, 0, 0, 0x0e, 0x60 | x], E = (x) => [0, 0, 0, 0x0e, 0xe0 | x];
  const heard = (patterns, { count, ...opts } = {}) => heardRows(parseTaud(runConverter(py, { script: "xm2taud.py",
    argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: makeXmSong(patterns, opts) }], output: "/out.taud", onLog: () => {} })), count);
  const N = [49, 1, 0, 0, 0];
  // PatLoop-Weird.xm: 1 4 2 1 4 2, then 3 4 2 for ever.
  assert.equal(heard([{ rows: 4, "0:0": [49, 1, 0, 0x0d, 3], "1:0": [50, 1, 0, 0x0e, 0x61], "2:0": [51, 1, 0, 0x0e, 0x60], "3:0": [52, 1, 0, 0x0d, 1] }], { count: 13 }),
    "0:0-0 1:0-0 2:0-0 3:0-0 4:0-0 5:0-1 4:0-0 5:0-1 4:0-0 5:0-1");
  // Agreeing songs are left as they are.
  assert.equal(heard([{ "0:0": N }, { "40:1": D(0) }]), "0:0-63 1:0-40 end");
  assert.equal(heard([{ "0:0": N, "0:1": L(0), "7:1": L(1) }, { rows: 32 }]), "0:0-7 0:0-63 1:0-31 end", "a loop from row 0");
  // The row a loop began at is the next pattern's first, past the end too: one row, then on.
  assert.equal(heard([{ rows: 16, "12:0": L(0), "15:0": L(1) }, { rows: 16 }]), "0:0-15 1:0-3 2:0-3 end");
  assert.equal(heard([{ rows: 5, "3:0": L(0), "4:0": L(1) }, { rows: 2 }]), "0:0-4 1:0-1 2:0-0 end");
  // …and the next round's, where the loop was in the last pattern (PatLoop-Break.xm).
  assert.equal(heard([{ rows: 8, "2:0": L(0), "4:0": L(1) }], { count: 20 }), "0:0-1 1:0-2 2:0-5 1:0-2 2:0-5");
  // A row delay beside a break: made at once, and the row it leads to is not heard.
  assert.equal(heard([{ "8:0": E(2), "8:1": D(4) }, { "0:0": N }]), "0:0-8 1:0-58 end");
  assert.equal(heard([{ rows: 8, "2:0": L(0), "4:0": L(2), "4:1": E(2) }, { rows: 8, "0:0": N }]), "0:0-4 1:0-1 2:0-4 3:0-5 end");
  // The last order's break goes on at the restart position, as a Bxx past the end does.
  assert.equal(heard([{ rows: 8 }, { rows: 8 }, { rows: 8, "7:0": D(4) }], { restart: 1, count: 36 }), "0:0-7 1:0-7 2:0-7 1:4-7 2:0-7");
  assert.equal(heard([{ rows: 8 }, { rows: 8 }, { rows: 8, "7:0": B(9) }], { restart: 1, count: 40 }), "0:0-7 1:0-7 2:0-7 1:0-7 2:0-7");
  // A pattern of 80 rows is two cues.
  assert.equal(heard([{ rows: 80, "10:1": D(0) }, { "0:0": N }]), "0:0-10 1:0-63 end");
  assert.equal(heard([{ rows: 80, "60:1": L(0), "70:1": L(1) }, { "0:0": N }]), "0:0-63 1:0-6 2:0-19 3:0-3 end");
});

test("xm2taud: the E60 bug is an E6x's, and a Dxx or Bxx on the way out undoes it", () => {
  // MilkyTracker's manual: "when E60 is used on a pattern row x, the following pattern also starts from row x". FT2.EXE
  // 2.09, run on these very shapes: only once an E6x has gone back to it (cs:0A17; E60 alone writes the lane's loopRow).
  const fx = (e, x) => [0, 0, 0, e, x], L = (x) => fx(0x0e, 0x60 | x), N = [49, 1, 0, 0, 0], after = { rows: 16, "0:0": N };
  const heard = (first, second = after) => heardRows(parseTaud(convert("e60.xm", { bytes: makeXmSong([{ rows: 16, "0:0": N, ...first }, second, after]) })));
  const LOOP = { "4:1": L(0), "7:1": L(1) }, looped = "0:0-7 0:4-15";
  assert.equal(heard({ "4:1": L(0) }), "0:0-15 1:0-15 2:0-15 end", "E60 alone");
  assert.equal(heard({ "0:1": L(0), "3:1": L(3) }), "0:0-3 0:0-3 0:0-3 0:0-15 1:0-15 2:0-15 end", "the manual's own example: from row 0 nobody can tell");
  assert.equal(heard(LOOP), "0:0-7 1:0-11 2:0-11 3:0-15 end", "rows 4 to 15 again, then the next from its row 4, and the one after it from its top");
  assert.equal(heard({ ...LOOP, "15:0": fx(0x0d, 0) }), `${looped} 1:0-15 2:0-15 end`, "D00 on the last row");
  assert.equal(heard({ ...LOOP, "15:0": fx(0x0d, 5) }), `${looped} 1:5-15 2:0-15 end`, "D05");
  assert.equal(heard({ ...LOOP, "15:0": fx(0x0b, 2) }, { rows: 8 }), `${looped} 1:0-15 end`, "B02: the 16 rows of order 2; order 1's 8 never play, and make no cue");
  assert.equal(heard({ "5:1": L(0) }, { ...after, "9:1": L(1) }), "0:0-15 1:0-9 2:0-10 3:0-10 end", "an E60 is the lane's, and holds for the next pattern's E61");
});

test("module import: loops, breaks and glides tangled together still open", () => {
  // Each of these stopped the import, or put a glide into another pattern (random modules, 2026-12-25).
  const fx = (e, x) => [0, 0, 0, e, x], L = (x) => fx(0x0e, 0x60 | x), N = [49, 1, 0, 0, 0];
  const xm = (patterns, linear = true, opts = {}) => { const b = makeXmSong(patterns, { lanes: 4, ...opts }); if (!linear) b[74] = 0;
    return parseTaud(convert("tangle.xm", { bytes: b })); };
  // A loop with two ends never ends: fewer rows are played than the pattern has, and some of them twice.
  xm([{ rows: 16, "0:0": N, "4:3": L(1), "5:3": L(1) }]);
  // A break into the middle of a pattern whose loop has no start: it goes back to row 0.
  xm([{ rows: 16, "0:0": N, "9:1": fx(0x0d, 5) }, { rows: 16, "0:0": N, "6:0": [56, 1, 0, 3, 8], "8:1": L(1), "15:1": fx(0x0d, 0) }]);
  // E9x on a channel that never had a note.
  modToTaud(makeModPatterns([{}], [0]));
  modToTaud(makePtMod([{ "0:0": [0, 1, 0x0e, 0x92], "2:0": [0, 0, 0x0e, 0x91], "4:0": [428, 1, 0, 0] }], [LOOPED]));
  // A looped glide in Amiga periods has nothing to do with the notes other lanes strike beside it, nor with the pattern before.
  const glide = { rows: 32, "0:0": N, "0:2": [54, 1, 0, 0, 0], "1:1": L(0), "2:2": [64, 1, 0, 3, 4], "4:2": [54, 1, 0, 3, 5], "6:2": [61, 1, 0, 3, 16],
    "9:1": L(2), "12:2": N, "31:1": fx(0x0d, 0) };
  const beside = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((r) => [`${r}:0`, N]));
  const lane = (doc, cue) => ptCells(doc, 2).slice(cue * 64, cue * 64 + 32), before = { rows: 32, "0:0": N, "31:1": fx(0x0d, 0), "31:2": fx(0x0c, 0) };
  const alone = lane(xm([glide], false), 0), doc = xm([before, { ...glide, ...beside }], false);
  assert.deepEqual(lane(xm([{ ...glide, ...beside }], false), 0), alone);
  assert.deepEqual(lane(doc, 1), alone);
  assert.deepEqual(lane(doc, 0).filter((c) => c.note || c.fx.length), []);
});

/** makeXmSong's instrument with a volume envelope [[tick, value 0…64], …], a
 *  fadeout, a panning envelope and its sustain point; `len` frames, looped or not. */
function xmOf(cells, { rows = 16, env = null, sustain = null, envLoop = null, fade = 0, pan = null, panSustain = null, loop = true } = {}) {
  const b = makeXmSong([{ rows, ...cells }]);
  const at = b.length - 32 - 40 - 263, dv = new DataView(b.buffer);
  const points = (o, pts) => pts.forEach(([t, v], i) => { dv.setUint16(o + 4 * i, t, true); dv.setUint16(o + 4 * i + 2, v, true); });
  if (env) { points(at + 129, env); b[at + 225] = env.length; b[at + 233] = 1 | (sustain !== null ? 2 : 0) | (envLoop ? 4 : 0); b[at + 227] = sustain ?? 0; [b[at + 228], b[at + 229]] = envLoop ?? [0, 0]; }
  if (pan) { points(at + 177, pan); b[at + 226] = pan.length; b[at + 234] = 1 | (panSustain !== null ? 2 : 0); b[at + 230] = panSustain ?? 0; }
  dv.setUint16(at + 239, fade, true);
  if (!loop) dv.setUint32(at + 263 + 8, 0, true), b[at + 263 + 14] = 0;
  return parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: b }], output: "/out.taud", onLog: () => {} }));
}
const FALLING = [[0, 64], [60, 0]], KEYOFF = [97, 0, 0, 0, 0], BARE = [49, 0, 0, 0, 0], ALONE = [0, 1, 0, 0, 0];
/** One lane's cells as [note, inst, "Z $DF00"-style commands]. */
const said = (doc, rows) => { const cells = laneCells(doc, 0); return rows.map((r) => { const c = cells[r]; return [c.note, c.inst,
  [[c.op, c.arg], [c.op2, c.arg2]].filter(([op]) => op).map(([op, arg]) => `${op.toString(36).toUpperCase()} $${arg.toString(16).toUpperCase().padStart(4, "0")}`).join(" ")]; }); };

test("xm2taud: only an instrument number starts the envelopes over", () => {
  // FT2.EXE 2.09, read (getNewNote, triggerInstrument) and played: SampleChange,
  // Pickup, EnvOff and SetEnvPos.xm of OpenMPT's suite.
  const env = xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": BARE, "4:0": ALONE, "5:0": KEYOFF, "6:0": BARE, "8:0": [49, 1, 0, 0, 0] }, { env: FALLING, fade: 100 });
  assert.deepEqual(said(env, [0, 2, 4, 6, 8]), [[0x5000, 1, ""], [0x5000, 0, "Z $DFFF"], [0, 1, "Z $DF00"], [0x5000, 0, "Z $DFFF"], [0x5000, 1, ""]]);
  // Nothing to hear, nothing said: no envelope, no key-off.
  assert.deepEqual(said(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": BARE, "4:0": ALONE }), [2, 4]), [[0x5000, 0, ""], [0, 1, ""]]);
  // Lxx, and the rule its panning envelope goes by.
  const L = [0, 0, 0, 0x15, 0x30];
  assert.deepEqual(said(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": L }, { env: FALLING }), [2]), [[0, 0, "Z $DF30"]]);
  assert.deepEqual(said(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": L }, { pan: [[0, 32], [9, 64]] }), [2]), [[0, 0, ""]]);
});

test("xm2taud: a voice that has faded or run down is silent, not over", () => {
  const env = [[0, 64], [10, 0]];
  // Its envelope ends at tick 10, in row 1: a bare note there is not heard, and
  // an instrument number brings the note back, at the pitch glided to.
  const cells = { "0:0": [49, 1, 0, 0, 0], "3:0": BARE, "4:0": [61, 0, 0xff, 0, 0], "6:0": ALONE };
  const doc = xmOf(cells, { env });
  assert.deepEqual(said(doc, [3, 4, 6]), [[0x5000, 0, "Z $DFFF"], [0x6000, 0, "G $1400"], [0, 1, "Z $DF00"]]);
  const heard = tickByTick(doc, 40, (v) => [v.active, Math.round(v.envVolume * 64), v.noteVal]);
  assert.deepEqual(heard[17], [true, 0, 0x5000], "held at the envelope's end");
  assert.deepEqual([heard[23][1], heard[36][1], heard[36][2]], [0, 64, 0x6000]);
  assert.equal(xmOf({ "0:0": [49, 1, 0, 0, 0] }, { env }).sampleInstImage.at(-256 * 1023 + 15), 0, "only where the song brings it back");
  // …and one whose fade is done is over in Taud: struck again, where it has got to.
  const faded = xmOf({ "0:0": [49, 1, 0, 0, 0], "1:0": KEYOFF, "4:0": BARE, "5:0": ALONE }, { env: [[0, 64], [9, 63]], fade: 4000 });
  const [bare, alone] = said(faded, [4, 5]);
  assert.deepEqual(bare, [0, 0, ""]);
  assert.deepEqual(alone.slice(0, 2), [0x5000, 1]);
  assert.match(alone[2], /^O \$00[01]/, "by a sample offset");
});

test("xm2taud: the pitch is FastTracker 2's, sixteenths of a semitone and all", () => {
  // FT2.EXE 2.09 plays a finetune of -28 at period 2768, as if it were -32
  // (probes/ft2trace.py); 65535 Hz is all the rate field holds.
  const tuned = (fine, rel, cells) => { const b = makeXmSong([{ rows: 8, "0:0": [49, 1, 0, 0, 0], ...cells }]); const at = b.length - 32 - 40;
    b[at + 13] = fine & 0xff; b[at + 16] = rel & 0xff;
    return parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: b }], output: "/out.taud", onLog: () => {} })); };
  const rate = (doc) => { const i = doc.sampleInstImage, o = i.length - 262144 + 256, dv = new DataView(i.buffer, i.byteOffset); return dv.getUint16(o + 6, true) * 2 ** (dv.getInt16(o + 184, true) / 4096); };
  assert.equal(rate(tuned(-28, 29)), Math.round(8363 * 2 ** (28.75 / 12)));
  assert.ok(Math.abs(rate(tuned(0, 48)) / (8363 * 16) - 1) < 1e-5, "a rate past the field's 65535, in octaves of detune");
  // E5x is the note's pitch, in place of the sample's finetune; alone it is nothing.
  const e5 = laneCells(tuned(-32, 0, { "1:0": [49, 1, 0, 0xe, 0x50], "2:0": [0, 0, 0, 0xe, 0x5f], "3:0": [61, 0, 0, 3, 0xff], "4:0": [49, 1, 0, 0, 0] }), 0);
  const semis = (c) => +((c.note - 0x5000) * 12 / 4096).toFixed(2);
  assert.deepEqual([1, 3, 4].map((r) => semis(e5[r])), [-0.75, 11.25, 0], "and a portamento's after it");
  assert.deepEqual([e5[1].op, e5[2].op, e5[2].op2], [0, 0, 0]);
  // A sixteenth of a semitone is 21⅓ units: a run of them does not drift.
  const run = laneCells(tuned(0, 0, Object.fromEntries([1, 2, 3, 4, 5, 6].map((r) => [`${r}:0`, [0, 0, 0, 0xe, 0x11]]))), 0);
  assert.equal([1, 2, 3, 4, 5, 6].reduce((n, r) => n + (run[r].arg & 0xfff), 0), 128);
  // An arpeggio after a slide counts from the nearest note (relocateTon).
  const arp = laneCells(tuned(0, 0, { "1:0": [0, 0, 0, 0xe, 0x13], "2:0": [0, 0, 0, 0, 0x37] }), 0)[2];
  const slid = 3 / 16 * 4096 / 12;
  assert.deepEqual([arp.arg, arp.arg2], [7, 3].map((n) => Math.round(n * 4096 / 12 - slid)));
  // …and may lie below it (item 490): a slide up of 7 sixteenths, and 0 semitones from the note.
  const under = laneCells(tuned(0, 0, { "1:0": [0, 0, 0, 0xe, 0x17], "2:0": [0, 0, 0, 0, 0x30] }), 0)[2];
  assert.deepEqual([under.arg, under.arg2], [0, 3].map((n) => Math.round(n * 4096 / 12 - 7 / 16 * 4096 / 12) & 0xffff));
});

test("xm2taud: with Amiga frequencies a slide counts the periods of the sample's own pitch", () => {
  // Read out of FT2.EXE 2.09 tick by tick (probes/ft2trace.py), relative note 17
  // and finetune -28: 120 at speed 6, E1F three times, X13 four times, 48A.
  const b = makeXmSong([{ rows: 40, "0:0": [49, 1, 0, 0, 0], "2:0": [0, 0, 0, 1, 0x20], "12:0": [49, 1, 0, 0, 0], "14:0": [0, 0, 0, 0xe, 0x1f], "15:0": [0, 0, 0, 0xe, 0x1f],
    "18:0": [49, 1, 0, 0, 0], ...Object.fromEntries([19, 20, 21, 22].map((r) => [`${r}:0`, [0, 0, 0, 0x21, 0x13]])), "24:0": [49, 1, 0, 0, 0], "25:0": [0, 0, 0, 4, 0x8a] }]);
  b[74] = 0;
  const at = b.length - 32 - 40; b[at + 13] = 228; b[at + 16] = 17;
  const doc = parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], inputs: [{ path: "/in.xm", bytes: b }], output: "/out.taud", onLog: () => {} }));
  const cents = tickByTick(doc, 26 * 6, (v) => (v.renderPitch - 0x5000) * 1200 / 4096);
  const near = (got, want, within) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= within[i], `${got.map(Math.round)} for ${want}`));
  near(cents.slice(12, 17), [0, 378, 864, 1542, 2672], [1, 3, 5, 8, 15]);
  near([cents[16 * 6 - 1], cents[23 * 6 - 1]], [352, 31], [2, 3]);
  near([Math.min(...cents.slice(150))], [-199], [5]);
});

test("mod2taud, xm2taud: E71's tremolo ramp is up, then down from the volume; backwards past half a vibrato", () => {
  // ProTracker_v1.1b_CIA.s mt_tre_rampdown reads n_vibratopos; TremoloVibrato.xm in FT2 2.09.
  // At speed 6 a 72F moves 40 of its 256 steps a row, so 3 rows go by in each half.
  const UP = 0x4880, DOWN = 0x4100, trem = [7, 0x2f];
  const waves = (cells) => cells.map((c) => [c.op, c.op2].includes(0x1b) ? (c.op === 0x1c ? c.arg : c.arg2) : 0);
  const rows = (start) => Object.fromEntries(Array.from({ length: 6 }, (_, i) => [start + i, trem]));
  const mod = (cells) => waves(laneCells(modToTaud(makeModPatterns([Object.fromEntries(Object.entries({ 0: [0xe, 0x71], ...cells }).map(([r, [c, a]]) => [r, [r === "0" ? 428 : 0, c, a]]))], [0])), 0));
  assert.deepEqual(mod(rows(1)).slice(1, 7), [UP, UP, UP, DOWN, DOWN, DOWN]);
  // 480 leaves the vibrato at 5 × 32 = 160 of 256.
  assert.deepEqual(mod({ 1: [4, 0x81], ...rows(2) }).slice(2, 8), [DOWN, DOWN, DOWN, UP, UP, UP]);
  const xm = (cells) => waves(laneCells(xmOf(Object.fromEntries(Object.entries({ 0: [0xe, 0x71], ...cells }).map(([r, [c, a]]) => [`${r}:0`, r === "0" ? [49, 1, 0, c, a] : [0, 0, 0, c, a]]))), 0));
  assert.deepEqual(xm(rows(1)).slice(1, 7), [UP, UP, UP, DOWN, DOWN, DOWN]);
  assert.deepEqual(xm({ 1: [4, 0x81], ...rows(2) }).slice(2, 8), [DOWN, DOWN, DOWN, UP, UP, UP]);
  // The depth: 255 × 15 ÷ 64 of 64 volume steps, 59.
  assert.equal(laneCells(xmOf({ "0:0": [49, 1, 0, 7, 0x2f] }), 0)[0].arg & 0xff, 240);
});

test("xm2taud: a retrigger is E9x's whole instrument or Rxy's sample alone, and a delayed key-off starts it over", () => {
  const flag = (cells) => { const i = xmOf({ "0:0": [49, 1, 0, 0, 0], ...cells }, { env: FALLING }).sampleInstImage; return i[i.length - 262144 + 256 + 186] & 0x40; };
  assert.equal(flag({ "1:0": [0, 0, 0, 0xe, 0x92] }), 0x40);
  assert.equal(flag({ "1:0": [0, 0, 0, 0x1b, 0x02] }), 0);
  assert.deepEqual(said(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": [97, 0, 0xc0, 0xe, 0xd2] }, { env: FALLING }), [2]), [[0, 0, "S $D200 Z $DF00"]]);
  // PanOff.xm: the volume column's pan beside it is not heard.
  assert.equal(laneCells(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": [97, 0, 0xc0, 0xe, 0xd2] }, { env: FALLING }), 0)[2].panSel, 3);
});

test("xm2taud: a tone portamento picks up no silent lane, and what FT2 cannot strike is not struck", () => {
  const G = [49, 1, 0, 3, 0x20];
  assert.deepEqual(said(xmOf({ "0:0": G }), [0]), [[0, 1, ""]], "no note yet");
  const once = xmOf({ "0:0": [97 - 13, 1, 0, 0, 0], "4:0": [61, 1, 0, 3, 0x20] }, { loop: false });
  assert.deepEqual(said(once, [4]).map((x) => x[0]), [0], "32 frames were over long ago");
  assert.equal(said(xmOf({ "0:0": [49, 1, 0, 0, 0], "2:0": [49, 1, 0, 9, 1] }), [2])[0][0], 2, "9xx past the end: a note cut");
  // An instrument alone before any note sets the volume to 0 (PanMemory.xm).
  const c = laneCells(xmOf({ "0:0": ALONE, "2:0": BARE }), 0);
  assert.deepEqual([c[0].volSel, c[0].vol], [0, 0]);
});

/** `read(voice)` on each of the first `n` ticks of lane 0, at 125 BPM. */
function tickByTick(doc, n, read) {
  const eng = new TaudEngine(48000), buf = new Uint8Array(2048), out = [];
  loadIntoEngine(eng, doc, 0);
  eng.play(0);
  eng.renderFrames(0, 1, buf);
  for (let t = 0; t < n; t++) {
    out.push(read(eng.playheads[0].trackerState.voices[0]));
    for (let k = 0; k < 2; k++) eng.renderFrames(0, 480, buf);
  }
  return out;
}

/** An XM whose instrument 1 is a name and nothing else, and whose instrument 2 has `samples`, each
 *  [volume, finetune, relative note, pan, frames, looped], on the keys `keyOf(key)` gives them (key 1…96, 49 = C-4). */
function keyedXm(cells, keyOf, samples, { rows = 16, env = null, pan = null, linear = true } = {}) {
  const song = makeXmSong([{ rows, ...cells }]), out = [...song.slice(0, song.length - 32 - 40 - 263)];
  const put = (n, size) => { for (let i = 0; i < size; i++) out.push((n >>> (8 * i)) & 255); };
  const text = (s, n) => { for (let i = 0; i < n; i++) out.push(s.charCodeAt(i) || 0); };
  const points = (pts) => { for (let i = 0; i < 12; i++) { put(pts?.[i]?.[0] ?? 0, 2); put(pts?.[i]?.[1] ?? 0, 2); } };
  out[72] = 2; out[74] = linear ? 1 : 0;
  put(29, 4); text("by nobody", 22); put(0, 1); put(0, 2);
  put(263, 4); text("split", 22); put(0, 1); put(samples.length, 2); put(40, 4);
  for (let key = 1; key <= 96; key++) put(keyOf(key), 1);
  points(env); points(pan);
  [env?.length ?? 0, pan?.length ?? 0, 0, 0, 0, 0, 0, 0, env ? 1 : 0, pan ? 1 : 0, 0, 0, 0, 0].forEach((v) => put(v, 1));
  put(0, 24);
  for (const [i, [volume, fine, rel, at, frames, loop = true]] of samples.entries()) {
    put(frames, 4); put(0, 4); put(loop ? frames : 0, 4); put(volume, 1); put(fine, 1); put(loop ? 1 : 0, 1); put(at, 1); put(rel, 1); put(0, 1); text(`smp ${i}`, 22);
  }
  for (const [, , , , frames] of samples) for (let k = 0; k < frames; k++) put(k === 0 ? 100 : k % 2 ? -200 : 200, 1);
  return parseTaud(convert("keyed.xm", { bytes: Uint8Array.from(out) }));
}
const THREE = [[48, 0, 0, 128, 40], [30, 40, 12, 40, 60], [64, -64, -5, 200, 80]], LOW_HIGH = (key) => (key < 49 ? 1 : key < 61 ? 0 : 2);
/** The frames of the sample lane 0 plays (THREE's tell them apart), a cent count of its rate and its volume, 0…64, at the end of each row. */
const playsAt = (doc, rows) => { const all = tickByTick(doc, 6 * (rows.at(-1) + 1), (v) => [v.activeSampleLength - (v.activeSampleLength % 20),
  Math.round(1200 * Math.log2(v.activeSamplingRate / 8363) + (v.noteVal + v.activeSampleDetune - 0x5000) * 1200 / 4096), Math.round(v.noteVolume * 64 / 255)]);
  return rows.map((r) => all[6 * r + 5]); };

test("xm2taud: an instrument is the Taud instrument of its number, the other samples of its keys patches", () => {
  const doc = keyedXm({ "0:0": [49, 2, 0, 0, 0] }, (key) => (key === 96 ? 7 : LOW_HIGH(key)), [...THREE, [64, 0, 0, 128, 100]], { pan: [[0, 32], [9, 64]] });
  const d = new Document(doc), inst = d.instruments[2], patches = inst.extraPatches;
  assert.equal(laneCells(doc, 0)[0].inst, 2);
  assert.deepEqual([1, 2].map((i) => d._namesOf("INam")[i]), ["by nobody", "split"], "an instrument without a sample keeps its number too");
  assert.deepEqual([3, 4, 5].map((i) => d.instruments[i].sampleLength), [0, 0, 0]);
  assert.equal(inst.defaultNoteVolume, 191, "the record is C-4's sample");
  // Zones from one end of the axis to the other: B-3 and below, C-5 to A#7, and B-7, which has no sample.
  assert.deepEqual(patches.map((p) => [p.pitchStart, p.pitchEnd]), [[0, 0x4fff], [0x6000, 0x8ea9], [0x8eaa, 0xffff]]);
  assert.deepEqual(patches.map((p) => [p.defaultNoteVolume, p.defaultPan]), [[120, 66], [255, 177], [0, 255]]);
  assert.ok(patches.every((p) => patchVibratoInherits(p)), "the vibrato is the instrument's");
  assert.equal(patches[2].sampleLength, 1, "a frame of silence");
  // The panning envelope goes from each sample's own pan as far as FT2 has it go: to the right edge.
  assert.deepEqual([inst.panEnvelopes[1].value, patches[0].panEnv[1].value, patches[1].panEnv[1].value], [246, 159, 197]);
  assert.equal(patches[2].panEnv, null);
  assert.deepEqual(d._namesOf("SNam"), ["smp 0", "smp 1", "smp 2", "(rest)"], "a sample no key plays is left out");
});

test("xm2taud: each note is on its key's sample, also without a number, and stays there", () => {
  const at = (cells, rows, opts) => playsAt(keyedXm({ "0:0": [49, 2, 0, 0, 0], ...cells }, LOW_HIGH, THREE, opts), rows);
  // Before item 474 a bare note stayed on the last note's sample. The volume is the one there was.
  assert.deepEqual(at({ "1:0": [61, 0, 0, 0, 0], "2:0": [48, 0, 0, 0, 0], "3:0": [49, 0, 0, 0, 0] }, [0, 1, 2, 3]),
    [[40, 0, 48], [80, 650, 48], [60, 1131, 48], [40, 0, 48]]);
  for (const linear of [true, false]) {
    // 12 semitones up in five ticks, to C-5, which is the third sample's: the number there changes no sample…
    const slid = at({ "0:0": [59, 2, 0, 0, 0], "1:0": [0, 0, 0x20, 3, 0xff], "2:0": [61, 0, 0, 3, 0xff], "3:0": [0, 2, 0, 0, 0], "4:0": [0, 2, 0, 3, 0], "5:0": [61, 0, 0, 0, 0] }, [2, 3, 4, 5], { linear });
    assert.deepEqual(slid.map((x) => x[0]), [40, 40, 40, 80], `linear ${linear}`);
    assert.deepEqual(slid.map((x) => x[2]), [16, 48, 48, 48], "but puts its volume back");
  }
});

test("xm2taud: a note tuned off its key by E5x keeps the key's sample", () => {
  // C-5 a semitone down is where B-4 is, which has another sample, and is struck there too.
  const doc = keyedXm({ "0:0": [61, 2, 0, 0xe, 0x50], "1:0": [60, 2, 0, 0, 0], "2:0": [61, 2, 0, 0, 0], "3:0": [60, 2, 0, 0xe, 0x5f] }, LOW_HIGH,
    [[48, 0, 0, 128, 40], [30, 40, 12, 40, 60], [64, 0, 0, 200, 80]]);
  const got = playsAt(doc, [0, 1, 2, 3]);
  assert.deepEqual(got.map((x) => x[0]), [80, 40, 80, 40]);
  [1100, 1100, 1200, 1188].forEach((cents, r) => assert.ok(Math.abs(got[r][1] - cents) <= 1, `row ${r}: ${got[r][1]}`));
  const patches = new Document(doc).instruments[2].extraPatches;
  assert.ok(patches.every((p, i) => !i || p.pitchStart > patches[i - 1].pitchEnd), "no two overlap");
});

test("xm2taud: an instrument number beside a pitch slide or a glide strikes nothing", () => {
  const at = (cell) => tickByTick(keyedXm({ "0:0": [49, 2, 0, 0, 0], "1:0": [55, 0, 0, 3, 4], "2:0": cell }, LOW_HIGH, [[48, 0, 0, 128, 4000]], { env: [[0, 64], [40, 0]] }), 18,
    (v) => [Math.round(v.samplePos), +v.envVolume.toFixed(2)]);
  for (const cell of [[0, 2, 0, 1, 4], [0, 2, 0, 2, 4], [0, 2, 0, 0xe, 0x14], [0, 2, 0, 3, 0], [0, 2, 0x63, 1, 4]]) {
    const ticks = at(cell);
    assert.ok(ticks[12][0] > ticks[11][0], `${cell}: the sample goes on`);
    assert.ok(ticks[11][1] < 0.8 && ticks[12][1] > 0.95, `${cell}: the envelope starts over`);
  }
});

test("xm2taud: 9xx goes as far into a sample that was cut down as that one was", () => {
  const doc = keyedXm({ "0:0": [49, 2, 0, 9, 0x40], "1:0": [61, 0, 0, 9, 0x40], "2:0": [49, 0, 0, 9, 0x40] }, LOW_HIGH, [[48, 0, 0, 128, 30000], THREE[1], [64, 0, 0, 200, 131070]]);
  const cells = laneCells(doc, 0);
  assert.deepEqual([0, 1, 2].map((r) => cells[r].arg), [0x4000, 0x2000, 0x4000]);
});

/** A split IT instrument: keys below C-5 play a loop of 3200 frames, the others one of `long`. */
const splitIt = (cells, { long = 1600, compat = false } = {}) => {
  const wave = (n) => Uint8Array.from({ length: n }, (_, i) => (i % 32 < 16 ? 180 : 76)), smp = (n) => ({ data: wave(n), loop: true, vol: 64, gv: 64, c5: 8363 });
  const it = makeIt({ channels: 1, samples: [smp(3200), smp(long)], instruments: [{ keyboard: (k) => [k, k < 60 ? 1 : 2] }], patterns: [cells.map((c) => ({ ch: 0, ...c }))] });
  if (compat) it[0x2c] |= 0x20;
  return parseTaud(convert("split.it", { bytes: it }));
};

/** Lane 0's pitch at the end of each row, in cents above C-4, at speed 6. */
const centsOf = (doc, rows) => tickByTick(doc, rows * 6, (v) => Math.round((v.noteVal - 0x5000) * 1200 / 4096)).filter((_, t) => t % 6 === 5);

test("xm2taud: 300 goes back to the real target of a glide that was given a nearer one", () => {
  // Row 2 has no room for the pause (its slide, and the envelopes its number starts over), so row 1's note is where
  // the glide stops; row 3 needs the real one, and is itself cut short by row 4. FT2.EXE 2.09: probes/zones.py 88.
  const doc = xmOf({ "0:0": [67, 1, 0, 0, 0], "1:0": [54, 0, 0, 3, 0x0c], "2:0": [0, 1, 0, 1, 0x2e], "3:0": [0, 0, 0, 3, 0], "5:0": KEYOFF }, { env: FALLING });
  assert.deepEqual(centsOf(doc, 5), [1800, 1425, 2862, 2487, 2487]);
});

test("a tone portamento before any speed was set moves nothing, but back to a note the channel is past", () => {
  // Taud's G $0000 is the last speed. FT2.EXE (probes/zones.py 211), ST3.EXE 3.21 by its pitch; ProTracker's mt_TonePortNoChange.
  const xm = (cells) => centsOf(parseTaud(convert("still.xm", { bytes: makeXmSong([{ rows: 16, "0:0": [56, 1, 0, 0, 0], ...cells }]) })), 6);
  assert.deepEqual(xm({ "1:0": [62, 0, 0, 3, 0], "2:0": [0, 0, 0, 3, 0], "3:0": [59, 0, 0, 5, 0x10], "4:0": [0, 0, 0, 3, 0x10] }), [700, 700, 700, 700, 1000, 1000], "the last note is the target");
  assert.deepEqual(xm({ "1:0": [62, 0, 0, 3, 0], "2:0": [68, 0, 0, 0, 0], "3:0": [0, 0, 0, 3, 0], "4:0": [59, 0, 0, 3, 0] }), [700, 700, 1900, 1300, 1300, 1300]);
  const still = Array.from({ length: 12 }, (_, i) => i + 2);
  const s3m = parseTaud(convert("still.s3m", { bytes: makeS3m({ channels: [0], instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 1, ch: 0, note: 0x47, cmd: 7, info: 0 }, ...still.map((row) => ({ row, ch: 0, cmd: 7, info: 0 }))]] }) }));
  assert.deepEqual(new Set(centsOf(s3m, 14)), new Set([0]), "it used to creep, twice as far on every row");
  const mod = (effects) => { const b = makeMod([428, 285, ...Array(12).fill(0)], effects); b[20 + 29] = 8; return centsOf(modToTaud(b), 12); };     // looped
  const glide = Object.fromEntries(still.map((r) => [r, [3, 0]]));
  assert.deepEqual(new Set(mod({ 1: [3, 0], ...glide })), new Set([0]));
  // Slid past it first, ProTracker is at the note in one step, whatever the speed: it remembers which way the note
  // lay when it was named (n_toneportdirec; 1.1A, 1.1B and 2.3D themselves: periods 428, 428, 188, 285).
  assert.deepEqual(mod({ 1: [3, 0], 2: [1, 0x30], 3: [3, 0] }).slice(0, 5), [0, 0, 1424, 704, 704]);
  assert.deepEqual(mod({ 1: [3, 2], 2: [1, 0x30], 3: [3, 0] }).slice(0, 5), [0, 41, 1519, 704, 704]);
});

test("mod2taud: a slide that runs into ProTracker's limit is there on its tick, and stops", () => {
  const ticks = (periods, effects) => { const b = makeMod([...periods, ...Array(14 - periods.length).fill(0)], effects); b[20 + 29] = 8;
    return tickByTick(modToTaud(b), 18, (v) => Math.round((v.noteVal - 0x5000) * 1200 / 4096)); };
  // 1.1A, 1.1B and 2.3D: 190 and 120 end at 113 (2306 cents) on tick 3 of 5, 428 and 2C8 at 856 on tick 3, 1FF's like at once.
  assert.deepEqual(ticks([190], { 1: [1, 0x20] }).slice(9, 18), Array(9).fill(2306));
  assert.deepEqual(ticks([428], { 1: [2, 0xc8] }).slice(9, 18), Array(9).fill(-1200));
  assert.deepEqual(ticks([160], { 1: [1, 0x40] }).slice(6, 9), [1703, 2306, 2306]);
  // Beside a struck note only a slide will do: the note starts within a period or two of itself, and ends there too.
  const struck = ticks([428, 180], { 1: [1, 0x0f] }).slice(6);
  assert.ok(Math.abs(struck[0] - 1500) <= 20, `starts at ${struck[0]}`);
  assert.deepEqual(struck.slice(5), Array(7).fill(2306));
  // One that ends exactly on the limit, or short of it, is the slide it was.
  const exact = makeMod([188, 0, 428, 0], { 1: [1, 0x0f], 3: [1, 0x20] }); exact[20 + 29] = 8;
  const c = laneCells(modToTaud(exact), 0);
  // (In the second slot, for the sample number beside it.)
  assert.deepEqual([1, 3].map((r) => [c[r].op, c[r].op2, c[r].arg2, c[r].note]), [[0, 0x0f, 0x0f, 0], [0, 0x0f, 0x20, 0]]);
});

test("mod2taud: a sample number beside a slide or a glide strikes nothing", () => {
  // ProTracker reloads the volume and plays on. (1500 random modules in 1.1A, 1.1B and 2.3D: 1367 of 3000 channels
  // were off with such numbers, 21 now.) Taud strikes the note again at a number beside E, F or G in the first slot.
  const b = makeMod([428, 285, ...Array(12).fill(0)], { 1: [3, 4], 2: [3, 0], 3: [1, 2], 4: [2, 2], 5: [5, 1], 6: [3, 4] });
  const long = Uint8Array.from([...b, ...Array(20000).fill(0)]); long[20 + 22] = 10000 >> 8; long[20 + 23] = 10000 & 255;     // a one-shot of 20000 bytes
  const at = tickByTick(modToTaud(long), 48, (v) => [Math.round(v.samplePos), v.noteVal]);
  at.forEach(([pos], t) => t && assert.ok(pos > at[t - 1][0], `tick ${t}: the sample goes on`));
  assert.deepEqual([2, 3, 4, 5].map((r) => Math.round(428 / 2 ** ((at[6 * r + 5][1] - 0x5000) / 4096))), [388, 378, 388, 368]);
});

test("it2taud: a number beside Gxx leaves a note that has slid to other keys on its sample", () => {
  // IT.EXE 2.14p3: 415, 407, 407, 247 Hz of one sample, then a glide up past the split, which takes the other
  // sample there (554 Hz) but not under Compatible Gxx (277). The engine went by the slid pitch until item 477.
  const F = (info) => ({ cmd: 6, info }), G = (info) => ({ cmd: 7, info });
  const cells = [{ row: 0, note: 58, smp: 1 }, { row: 2, ...F(0x20) }, { row: 4, note: 59, smp: 1, ...G(1) }, { row: 6, smp: 1 }, { row: 8, note: 59, smp: 1 }, { row: 10, note: 61, smp: 1, ...G(0xff) }, { row: 12, smp: 1 }];
  for (const compat of [true, false]) {
    const frames = tickByTick(splitIt(cells, { compat }), 84, (v) => v.activeSampleLength).filter((_, t) => t % 12 === 11);
    const high = compat ? 3200 : 1600;
    assert.deepEqual(frames.map((n) => n - (n % 100)), [3200, 3200, 3200, 3200, 3200, high, high], `Compatible Gxx ${compat}`);
  }
});

test("it2taud: Oxx goes as far into a sample that was cut down as that one was", () => {
  const O = (row, note, info) => ({ row, ...(note ? { note, smp: 1 } : {}), cmd: 15, info });
  const at = (long) => { const cells = laneCells(splitIt([O(0, 58, 0x04), O(1, 72, 0x40), O(2, 58, 0x04), { row: 3, note: 72, smp: 1 }], { long }), 0); return [0, 1, 2].map((r) => cells[r].arg); };
  assert.deepEqual(at(131070), [0x0400, 0x2000, 0x0400], "only the long sample's");
  assert.deepEqual(at(60000), [0x0400, 0x4000, 0x0400]);
});

test("xm2taud: a bare note that switches the instrument keeps its volume under a slide in the volume column", () => {
  // Row 1 names instrument 2 beside a glide: the note goes on at its own sample's volume, 64. The bare note of row 2
  // plays instrument 2, whose sample's volume is 20, at 64 less the 5 of its volume column.
  const b = makeXmSong([{ rows: 16, "0:0": [49, 1, 0, 0, 0], "1:0": [0, 2, 0, 3, 0], "2:0": [49, 0, 0x85, 0, 0] }]);
  const two = Uint8Array.from([...b, ...b.slice(b.length - 335)]);
  two[72] = 2; two[two.length - 32 - 40 + 12] = 20;
  assert.deepEqual(volumeEnds(parseTaud(convert("two.xm", { bytes: two })), 1, 3)[0].map(Math.round), [64, 64, 59]);
});

test("xm2taud: a glide whose target the lane has passed is there in one step, from either side", () => {
  // FT2.EXE 2.09 (probes/zones.py): the target of row 1 is still the one row 3 goes to.
  for (const [to, note] of [[55, 67], [43, 31]]) {
    const cells = { "0:0": [49, 1, 0, 0, 0], "1:0": [to, 0, 0, 3, 1], "2:0": [note, 1, 0, 0, 0], "3:0": [0, 0, 0, 3, 0] };
    const doc = parseTaud(convert("past.xm", { bytes: makeXmSong([{ rows: 16, ...cells }]) }));
    assert.equal(playsAt(doc, [3])[0][1], (to - 49) * 100, `to ${to} from ${note}`);
  }
});

test("xm2taud: a panning envelope stays at a sustain point it reached before the key-off", () => {
  // PanSustainRelease.xm, recorded in FT2: reached at tick 4 and let go at 12,
  // the point is never left; let go on the very tick it is reached, it is
  // passed. A key-off later in the row that reaches it is told by the next row,
  // which is in time where the envelope rests there, as it does in that module.
  const pan = [[0, 32], [6, 0], [14, 0], [16, 64]], env = [[0, 64], [9, 64]];
  const at = (cells) => tickByTick(xmOf({ "0:0": [49, 1, 0, 0, 0], ...cells }, { env, pan, panSustain: 1 }), 24, (v) => +v.envPan.toFixed(2)).slice(-1)[0];
  assert.equal(at({ "2:0": KEYOFF }), 0);
  assert.equal(at({ "1:0": KEYOFF }), 0.96, "FT2's 255, by its own pan law");
  assert.equal(at({ "1:0": [0, 0, 0, 0x14, 1] }), 0);
});

test("xm2taud: an envelope's loop laps as FastTracker 2's does", () => {
  // Read out of FT2.EXE 2.09 tick by tick (probes/ft2trace.py). Its loop's end
  // and start are one tick: 8 ticks a lap here, where Taud's two nodes make 9.
  const play = (o, n, off) => tickByTick(xmOf({ "0:0": [49, 1, 0, 0, 0], ...(off ? { [`${off}:0`]: KEYOFF } : {}) }, o), n, (v) => (v.active ? v.envVolume * 64 : 0));
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 2.5, `tick ${i}: ${v}, not ${want[i]} (${got.map(Math.round)})`));
  near(play({ env: [[0, 64], [4, 0], [8, 64]], envLoop: [0, 2] }, 24), [64, 48, 32, 16, 0, 16, 32, 48, 64, 48, 32, 16, 0, 16, 32, 48, 64, 48, 32, 16, 0, 16, 32, 48]);
  // A loop from a node to itself is none.
  near(play({ env: [[0, 64], [4, 32], [12, 0]], envLoop: [1, 1] }, 14), [64, 56, 48, 40, 32, 28, 24, 20, 16, 12, 8, 4, 0, 0]);
  // A sustain point on the loop's end: it runs while the key is held, then goes on.
  near(play({ env: [[0, 64], [4, 32], [8, 48], [12, 0]], envLoop: [1, 2], sustain: 2 }, 26, 3),
    [64, 56, 48, 40, 32, 36, 40, 44, 32, 36, 40, 44, 32, 36, 40, 44, 32, 36, 40, 44, 48, 36, 24, 12, 0, 0]);
  // One behind the loop is never reached, key up or down.
  near(play({ env: [[0, 64], [4, 32], [8, 48], [12, 10]], envLoop: [0, 1], sustain: 3 }, 24, 2), Array.from({ length: 24 }, (_, i) => 64 - 8 * (i % 4)));
});

test("an envelope's node comes on its tick, whatever the tempo", () => {
  // Rounded to the nearest time Taud can store, half of them came a tick late.
  py.FS.writeFile("/envelope_offsets.py", readFileSync(root + "vendor/converters/taud_common.py"));
  const bad = py.runPython(`
import json, sys
sys.path.insert(0, "/")
from envelope_offsets import envelope_offsets, MINUFLOAT_LUT
bad = []
for bpm in range(32, 256):
    tps = bpm * 2 / 5
    for frames in ([0, 1, 2, 3, 9, 10], [0, 23, 24, 29, 30], [0, 6, 7], [0, 5, 17, 18, 31, 40, 41]):
        t = 0.0
        for k, i in enumerate(envelope_offsets(frames, tps)[:-1]):
            t += MINUFLOAT_LUT[i] * tps
            if not frames[k + 1] - 1 < t <= frames[k + 1]:
                bad.append((bpm, frames, k, t))
json.dumps(bad[:3])`);
  assert.deepEqual(JSON.parse(bad), []);
});

test("it2taud: a short ping-pong loop is IT's own lap, one frame short of there and back", () => {
  const data = Uint8Array.from({ length: 20 }, (_, i) => 100 + i);
  const at = (loopOnly) => { const bytes = makeIt({ samples: [{ data, loop: true, vol: 64, c5: 8363 }], patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }]] });
    const h = Buffer.from(bytes.buffer).indexOf("IMPS"); bytes[h + 0x12] |= 0x40; if (loopOnly) return bytes; return bytes; };
  const eng = new TaudEngine(48000);
  loadIntoEngine(eng, parseTaud(convert("pong.it", { bytes: at(true) })), 0);
  const i = eng.instruments[1];
  assert.deepEqual([i.loopMode & 3, i.sampleLoopStart, i.sampleLoopEnd, i.sampleLength], [1, 0, 39, 41]);
  const got = Array.from({ length: 41 }, (_, k) => eng.sampleBin[i.samplePtr + k]);
  assert.deepEqual(got, [...data, ...[...data.slice(1)].reverse(), data[0], data[1]]);     // (…and what sounds next)
});

test("it2taud: with Old Effects a lone instrument number starts the instrument over", () => {
  const env = [[64, 0], [0, 60]];
  const run = (oldEffects) => parseTaud(convert("over.it", { bytes: makeIt({ oldEffects, channels: 1, samples: [IT_SMP],
    instruments: [{ keyboard: (k) => [k, 1], vol: env }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 2, ch: 0, smp: 1 }, { row: 4, ch: 0, note: 255, smp: 1 }]] }) }));
  const words = (doc) => said(doc, [2, 4]).map(([note, , fx]) => [note, fx]);
  assert.deepEqual(words(run(true)), [[0, "Z $DF00"], [1, "Z $DF00"]]);
  assert.deepEqual(words(run(false)), [[0, ""], [1, ""]]);
});

test("it2taud: Oxx moves the playhead only beside a note or a number, and not after a note-off", () => {
  // IT_M_EFF.INC InitCommandO; OffsetWithInstr.it. One that does nothing still
  // sets the memory O00 recalls.
  const O = (row, more, info = 1) => ({ row, ch: 0, cmd: 15, info, ...more });
  const doc = parseTaud(convert("offset.it", { bytes: makeIt({ channels: 1, samples: [{ ...IT_SMP, data: Uint8Array.from({ length: 2000 }, (_, i) => 100 + (i & 31)) }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, O(1, {}, 3), O(2, { smp: 1 }), O(3, { note: 60, smp: 1 }, 0), { row: 4, ch: 0, note: 255 }, O(5, { smp: 1 }), O(6, { note: 60, smp: 1 }, 2)]] }) }));
  assert.deepEqual(said(doc, [1, 2, 3, 5, 6]).map((x) => x[2]), ["", "O $0100", "O $0100", "", "O $0200"]);
});

test("it2taud: the fade-out of an instrument with a volume envelope waits for its end", () => {
  // Said by the record alone (byte 173 bit 5), with nothing in the pattern.
  const inst = { keyboard: (k) => [k, 1], nna: 2 };
  const bytes = makeIt({ channels: 1, samples: [IT_SMP], instruments: [{ ...inst, vol: [[64, 0], [32, 60]] }, inst],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, { row: 2, ch: 0, note: 255 }, { row: 20, ch: 0, note: 60, smp: 2 }]] });
  for (let at = -1, b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength); (at = b.indexOf("IMPI", at + 1)) >= 0;) bytes[at + 0x14] = 96;
  const parsed = parseTaud(convert("waits.it", { bytes }));
  const doc = new Document(parsed);
  assert.deepEqual([1, 2].map((i) => [doc.instruments[i].volumeFadeoutLow, doc.instruments[i].fadeWaits]), [[96, true], [96, false]]);
  assert.deepEqual(said(parsed, [0, 2, 10, 20]).map((x) => x[2]), ["", "", "", ""]);
});

test("it2taud: an L with nothing in the glide's memory jumps up to its note, and never reaches one below", () => {
  // IT_M_EFF.INC InitCommandG3, CommandG; recorded in IT 2.14 (LxxWith0Portamento-*.it).
  const L = (row, note, info = 1) => ({ row, ch: 0, ...(note && { note, smp: 1 }), cmd: 12, info });
  const run = (...cells) => laneCells(parseTaud(convert("l0.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1 }, ...cells]] }) })), 0);
  const up = run(L(1, 72), L(2, 0, 0xf1));
  assert.deepEqual([up[1].note, up[1].op, up[1].arg, up[1].op2, up[1].arg2], [0x6000, 0x10, 4096, 0x0d, 0x0100], "an octave in one tick, and the slide");
  assert.deepEqual([up[2].note, up[2].op, up[2].op2], [0, 0x0d, 0], "nothing left to glide to");
  const down = run(L(1, 48));
  assert.deepEqual([down[1].note, down[1].op, down[1].op2], [0, 0x0d, 0]);
  const known = run({ row: 1, ch: 0, cmd: 7, info: 4 }, L(2, 48));
  assert.equal(known[2].op, 0x15, "a glide that has a speed is an L still");
});

test("it2taud: a volume column's motion waits for the note delay beside it", () => {
  const at = (vol, x) => laneCells(parseTaud(convert("wait.it", { bytes: makeIt({ channels: 1, samples: [IT_SMP],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1, cmd: 8, info: 0x44 }, { row: 1, ch: 0, vol, cmd: 19, info: 0xd0 | x }]] }) })), 0)[1];
  const none = at(95 + 3, 5);         // D3 beside SD5 at speed 6: no tick left
  assert.deepEqual([none.volSel, none.vol], [3, 0]);
  const some = at(95 + 2, 2);         // as it stands: Taud's waits too
  assert.deepEqual([some.volSel, some.vol], [2, 8]);
  // A vibrato sounds on the delayed tick itself (SlideDelay.it), as in IT.
  const v = at(203 + 6, 5);
  assert.deepEqual([[v.op, v.arg], [v.op2, v.arg2]].map(([op, arg]) => [op, op === 0x1c ? arg : arg & 0xff]).find(([op]) => op === 0x1c), [0x1c, 0xd500]);
  assert.ok([v.op, v.op2].some((op) => op === 0x11 || op === 0x1e), "H or U beside the delay");
});

test("a pattern left by a break above its last row's jump goes on to the next order", () => {
  // Counted as never going on, the orders after it became a song of their own (PatLoop-Various.xm).
  const back = { "8:1": [0, 0, 0, 0x0d, 0], "31:1": [0, 0, 0, 0x0b, 0] };
  const xm = parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes: makeXmSong([{ rows: 32, ...back }, { rows: 32, "0:0": [49, 1, 0, 0, 0] }]) }], output: "/out.taud", onLog: () => {} }));
  assert.equal(xm.songs.length, 1);
  assert.equal(heardRows(xm), "0:0-8 1:0-31 end");
  const mod = modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "8:1": [0, 0, 0xd, 0], "63:1": [0, 0, 0xb, 0] }, { "0:0": [428, 1, 0, 0] }], [LOOPED]));
  assert.equal(mod.songs.length, 1);
  // Beside the jump a break only names its row: the song does not go on.
  const two = modToTaud(makePtMod([{ "0:0": [428, 1, 0, 0], "63:0": [0, 0, 0xb, 0], "63:1": [0, 0, 0xd, 0] }, { "0:0": [428, 1, 0, 0] }], [LOOPED]));
  assert.equal(two.songs.length, 2);
});

test("s3m2taud: an AdLib instrument becomes an OPL instrument at its C2SPD", () => {
  const song = makeS3m({
    channels: [16],
    instruments: [{ type: 2, patch: FM_PATCH, volume: 48, c2spd: 16726 }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }]],
  });
  const d = new Document(parseTaud(convert("adlib.s3m", { bytes: song })));
  const inst = d.instruments[1];
  assert.ok(inst.isOpl, "a type-8 OPL instrument");
  assert.equal(inst.opl.kind, OPL_KIND_2OP);
  // cs:4E5F: the F-number is hz × 1024 ÷ 3125, 11.7 cents flat of the samples.
  assert.equal(inst.samplingRate, Math.round(16726 * 0.99325), "the C2SPD is the voice's rate, as flat as ST3 plays the chip");
  assert.equal(inst.opl.feedback, 5);
  assert.equal(inst.opl.ops[0].ws, 2, "D08: the modulator's wave");
  assert.equal(inst.opl.ops[1].mult, 2, "D01: the carrier's multiplier");
  assert.equal(inst.opl.ops[1].tl, 4, "D03: the carrier's level");
  // Volume 48 scales the carrier's own 63 − 4 = 59 by 49/64 to 45: fourteen
  // 0.75 dB steps down on the chip's curve, not 2.5 dB as a linear gain.
  assert.equal(inst.defaultNoteVolume, Math.round(255 * 10 ** (-0.75 * 14 / 20)));
});

test("s3m2taud: ^^^ keys an AdLib channel off, and still cuts a sample", () => {
  // ST3.EXE lets the key go (cs:4EB7), and the envelope's release is heard. A
  // sample's ^^^ is the cut it always was.
  const song = makeS3m({
    channels: [0, 16],
    instruments: [{ type: 1, data: SQUARE, loop: true }, { type: 2, patch: SINE_PATCH }],
    patterns: [[
      { row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 0, ch: 1, note: 0x40, inst: 2 },
      { row: 4, ch: 0, note: 254 }, { row: 4, ch: 1, note: 254 },
    ]],
  });
  const doc = parseTaud(convert("offs.s3m", { bytes: song }));
  assert.equal(laneCells(doc, 0)[4].note, 0x0002, "the sample is cut");
  assert.equal(laneCells(doc, 1)[4].note, 0x0001, "the AdLib channel is keyed off");
});

// ST3.EXE 3.21's own playing of these modules, recorded 2026-12-30 (tsvm
// reference_materials/screamtracker_3.21/README.md).
const adlibOf = (over, cwtv) => new Document(parseTaud(convert("a.s3m", { bytes: makeS3m({ channels: [16], cwtv,
  instruments: [{ type: 2, patch: SINE_PATCH, ...over }], patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }]] }) }))).instruments[1];

test("s3m2taud: an AdLib C2SPD of 999 or less is 8363, and only 16 bits of it count", () => {
  const flat = (hz) => Math.round(hz * 0.99325);
  for (const [c2spd, hz] of [[0, 8363], [500, 8363], [999, 8363], [1000, 1000], [8363 + 65536, 8363]]) {
    assert.equal(adlibOf({ c2spd }).samplingRate, flat(hz), `ST3, C2SPD ${c2spd}`);
  }
  assert.equal(adlibOf({ c2spd: 500 }, 0x5132).samplingRate, 1024, "OpenMPT's own file: its own rule, and in tune");
});

test("s3m2taud: an AdLib volume is taken as it is, not brought to 0…63 first", () => {
  const db = (cwtv) => Math.round(-20 * Math.log10(adlibOf({ volume: 48 }, cwtv).defaultNoteVolume / 255) / 0.75);
  assert.equal(db(), 15, "ST3: 63 × 49 ÷ 64 = 48, fifteen steps down (11.3 dB, recorded)");
  assert.equal(db(0x5132), 16, "OpenMPT: 47 of 63 first");
});

test("s3m2taud: a G beside a note on an AdLib channel is heard with the next row that has no command", () => {
  const cells = (cwtv) => laneCells(parseTaud(convert("g.s3m", { bytes: makeS3m({ channels: [16], cwtv,
    instruments: [{ type: 2, patch: SINE_PATCH }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 4, ch: 0, note: 0x50, cmd: 7, info: 8 }, { row: 5, ch: 0, cmd: 7, info: 0 }]] }) })), 0);
  for (const cwtv of [0x1300, 0x1301, 0x1320]) {
    const c = cells(cwtv);
    assert.ok([4, 5].every((r) => c[r].op !== 0x10 && c[r].op2 !== 0x10), `${cwtv.toString(16)}: no glide`);
    assert.ok(c[6].op || c[6].note, "the new pitch, on the row after");
  }
});

test("s3m2taud: S2x is heard from the next note without a number, whatever version wrote the file", () => {
  const notes = (cwtv) => laneCells(parseTaud(convert("s2.s3m", { bytes: makeS3m({ channels: [0], cwtv,
    instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1, cmd: 19, info: 0x27 }, { row: 4, ch: 0, note: 0x40 }, { row: 8, ch: 0, note: 0x40, inst: 1 }]] }) })), 0);
  for (const cwtv of [0x1300, 0x1301, 0x1303, 0x1320]) {
    const c = notes(cwtv), cents = (r) => (c[r].note - 0x5000) * 1200 / 4096;
    assert.equal(c[0].op, 0, "beside the note: nothing");
    assert.ok(Math.abs(cents(4) - 1200 * Math.log2(8757 / 8363)) < 1, `the bare note: ${cents(4)} cents`);
    assert.equal(c[8].note, 0x5000, "a number brings the sample's own rate back");
  }
});

test("s3m2taud: after ^^^ and a lone number a G slides down, and never arrives", () => {
  // On a Gravis, eight rows of G08 at speed 6: 261 Hz to 148.
  const rows = [{ row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 2, ch: 0, note: 254 }, { row: 4, ch: 0, inst: 1 },
    ...[5, 6, 7, 8, 9, 10, 11, 12].map((row) => ({ row, ch: 0, cmd: 7, info: 8 }))];
  const run = (cwtv) => {
    const doc = parseTaud(convert("cut.s3m", { bytes: makeS3m({ channels: [0], cwtv,
      instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }], patterns: [rows] }) }));
    return rowEnds(doc, 15)[14][1] * 100;          // cents from C-4
  };
  const st3 = run(0x1320);
  assert.ok(Math.abs(st3 - 1200 * Math.log2(148 / 261.3)) < 25, `${st3.toFixed(0)} cents`);
  assert.ok(Math.abs(run(0x5132)) < 1, "OpenMPT's own file: the target is gone, and nothing glides");
});

// The AdLib drums, global volume and lingering bends: ST3.EXE 3.21's registers,
// channel records and sound, 2027-01-01 (tsvm screamtracker_3.21/README.md).
const DRUM = (rr) => adlibPatch({ eg: 1, dr: 3, sl: 1, rr }, { eg: 1, dr: 3, sl: 1, rr });
const drumSong = (rows, { channels = [16, 25, 26, 27, 28, 29], types = [2, 4, 5, 6, 7], rr = 5, c2spd = 8363, ...more } = {}) =>
  parseTaud(convert("drums.s3m", { bytes: makeS3m({ channels, patterns: [rows],
    instruments: types.map((type) => ({ type, patch: DRUM(rr), volume: 32, c2spd })), ...more }) }));
const WAKE = { row: 0, ch: 0, note: 254 };      // a cell on a melody channel: the chip is driven from it on

test("s3m2taud: an AdLib drum is one tick of the drum, and rings on as what is a carrier without the rhythm mode", () => {
  const rows = [WAKE, ...[1, 2, 3, 4, 5].map((ch) => ({ row: 2 * ch, ch, note: 0x40, inst: ch }))];
  const parsed = drumSong(rows), doc = new Document(parsed);
  const struck = [1, 2, 3, 4, 5].map((ch) => laneCells(parsed, ch)[2 * ch]);
  const S = 0x1c, kinds = (slot) => {
    const inst = doc.instruments[slot];
    return inst.isMeta && !inst.isOpl ? inst.metaLayers.map((l) => doc.instruments[l.instIdx].opl.kind) : [inst.opl.kind];
  };
  // Kind 0 is the melody channel that rings, first: the lane's own voice, or the next strike would not
  // find it. 3 snare, 4 tom, 5 cymbal, 6 hi-hat; the bass drum, twice as loud, is its two operators twice.
  assert.deepEqual(struck.map((c) => kinds(c.inst)), [[0, 0], [0, 3], [4], [0, 5], [6]]);
  assert.deepEqual(struck.map((c) => [c.op, c.arg]), [[S, 0xd001], [S, 0xd001], [S, 0xd011], [S, 0xd001], [S, 0xd011]],
    "a key-off a tick after the strike, or a cut where nothing rings");
  assert.ok(struck.every((c) => c.vol === undefined || c.vol === null || c.volSel === 3 || c.vol === 0), "no volume of the instrument's");
});

test("s3m2taud: the levels of a drum, tick by tick, are the recorded ones", () => {
  const render = (doc) => { const eng = new TaudEngine(); loadIntoEngine(eng, doc, 0); return renderSong(eng, 2).f32; };
  const db = (f, from, to) => {
    let sum = 0, mean = 0;
    const a = Math.round(from * 48), b = Math.round(to * 48);
    for (let i = a; i < b; i++) mean += f[2 * i] / (b - a);
    for (let i = a; i < b; i++) sum += (f[2 * i] - mean) ** 2;
    return 10 * Math.log10(sum / (b - a) + 1e-12);
  };
  const held = render(parseTaud(convert("held.s3m", { bytes: makeS3m({ channels: [16], instruments: [{ type: 2, patch: SINE_PATCH }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1 }]] }) })));
  const full = db(held, 200, 800), at = 240;          // row 2 at speed 6, 125 BPM
  const heard = (ch, rr) => { const f = render(drumSong([WAKE, { row: 2, ch, note: 0x40, inst: ch }], { rr })); return (a, b) => db(f, at + a, at + b) - full; };
  // Release rate 2, against a held AdLib sine: the one tick, then 60…120 ms, 500…600 and 800…900.
  for (const [ch, name, want] of [[1, "bass drum", [5.2, -0.7, -3.5, -5.3]], [2, "snare", [4.4, -0.5, -3.2, -4.9]], [4, "cymbal", [4.4, -0.7, -3.3, -5.1]]]) {
    const lv = heard(ch, 2), got = [lv(1, 18), lv(60, 120), lv(500, 600), lv(800, 900)];
    // (On the first tick the tone waits behind the noise, up to 2.4 dB on top of it.)
    want.forEach((w, i) => assert.ok(Math.abs(got[i] - w) < (i ? 0.6 : 2.6), `${name}, window ${i}: ${got[i].toFixed(1)} dB, recorded ${w}`));
  }
  for (const [ch, name] of [[3, "tom"], [5, "hi-hat"]]) {
    const lv = heard(ch, 2);
    assert.ok(lv(1, 18) > 0, `${name} sounds`);
    assert.ok(lv(30, 120) < -60, `${name}: gone after its tick, whatever its release`);
  }
});

test("s3m2taud: what a drum channel plays, and what does nothing to it", () => {
  const notes = (rows, more) => laneCells(drumSong(rows, more), 1).map((c, r) => (c.note > 0x20 ? r : -1)).filter((r) => r >= 0);
  const snare = { channels: [16, 26], types: [4, 2] };
  const S = 19, G = 7, L = 12;
  assert.deepEqual(notes([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }, { row: 2, ch: 1, note: 0x42 }, { row: 4, ch: 1, note: 0x42, cmd: G, info: 4 },
    { row: 6, ch: 1, note: 0x42, cmd: L, info: 1 }, { row: 8, ch: 1, inst: 1 }, { row: 10, ch: 1, cmd: 17, info: 2 }, { row: 12, ch: 1, note: 254 },
    { row: 14, ch: 1, note: 0x40, cmd: S, info: 0xd2 }, { row: 16, ch: 1, note: 0x40, inst: 2 }, { row: 18, ch: 1, note: 0x40 }], snare), [0, 2, 6, 14],
  "an L strikes and a G does not; a melody instrument is not for a drum channel, nor the notes after it");
  assert.deepEqual(notes([{ row: 0, ch: 1, note: 0x40, inst: 1 }, { row: 4, ch: 0, cmd: 1, info: 6 }, { row: 4, ch: 1, note: 0x40 }], snare), [4],
    "nothing before the first cell on a melody channel (cs:4C3E)");
  assert.deepEqual(notes([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }], { channels: [16, 25], types: [3] }), [], "type 3 has no channel that takes it");
  assert.deepEqual(notes([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }], { channels: [16, 25], types: [2] }), [0], "channel 25 takes a melody instrument");
  const late = laneCells(drumSong([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1, cmd: S, info: 0xd2 }, { row: 1, ch: 1, note: 0x40, vol: 10, cmd: 4, info: 0x0f }], snare), 1);
  assert.equal(late[0].arg, 0xd201, "a delayed strike lets go a tick after itself");
  assert.deepEqual([late[1].op, late[1].arg, late[1].op2], [0x1c, 0xd001, 0], "no volume column and no slide");
  const quick = laneCells(drumSong([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }, { row: 3, ch: 1, note: 0x40 }, { row: 4, ch: 1, note: 0x40 }], { ...snare, speed: 1 }), 1);
  assert.deepEqual([quick[0].op, quick[1].note, quick[3].op, quick[4].note > 0x20, quick[5].note], [0, 1, 0, true, 1], "at speed 1 the next row lets go, or strikes");
  const slow = new Document(drumSong([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }], { channels: [16, 27], types: [5], c2spd: 500 }));
  assert.equal(slow.instruments[1].samplingRate, Math.round(500 * 0.99325), "a drum's C2SPD is taken as it is (cs:4D6F)");
  assert.ok(notes([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }], { ...snare, cwtv: 0x5132 }).length === 0, "another tracker's file: no drums");
});

test("s3m2taud: a hi-hat and a cymbal are built on where the other's channel was left", () => {
  const doc = drumSong([WAKE, { row: 0, ch: 1, note: 0x40, inst: 1 }, { row: 2, ch: 2, note: 0x50, inst: 2 },
    { row: 4, ch: 1, note: 0x40 }, { row: 6, ch: 1, note: 0x40 }, { row: 8, ch: 2, note: 0x50 }], { channels: [16, 28, 29], types: [6, 7] });
  const d = new Document(doc), cym = laneCells(doc, 1), hat = laneCells(doc, 2);
  const drum = (slot) => d.instruments[d.instruments[slot].metaLayers[1].instIdx].opl;
  assert.equal(drum(cym[4].inst).partnerDetune, 4096, "the hi-hat an octave up");
  assert.equal(drum(cym[4].inst).partnerMult, 1);
  assert.notEqual(cym[0].inst, cym[4].inst, "before it there was none");
  assert.equal(cym[6].inst, 0, "and the same again needs no other");
  assert.equal(d.instruments[hat[2].inst].opl.partnerDetune, -4096);
  assert.equal(doc.instrumentNames?.[cym[4].inst] ?? d.instrumentName?.(cym[4].inst) ?? "ADLIB", "ADLIB");
});

// Channels 6 to 8 of the chip are the drums' and the melody channels' 22 to 24 (tsvm screamtracker_3.21/probes/st3opl.py
// --random: the registers of random modules, row by row).
const centsUp = (from, to) => Math.round((to - from) * 1200 / 4096);

test("s3m2taud: a hi-hat retunes the snare that rings and becomes its modulator, whichever came first", () => {
  const rows = [WAKE, { row: 2, ch: 1, note: 0x40, inst: 1 }, { row: 6, ch: 2, note: 0x50, inst: 2 }, { row: 10, ch: 1, note: 0x40 }, { row: 10, ch: 2, note: 0x47 },
    { row: 14, ch: 1, note: 0x40 }, { row: 18, ch: 1, note: 0x40 }];
  const doc = drumSong(rows, { channels: [16, 26, 29], types: [4, 7], rr: 2 });
  const snare = laneCells(doc, 1), hat = laneCells(doc, 2), d = new Document(doc);
  const rings = (r) => d.instruments[d.instruments[slotAt(snare, r)].metaLayers[0].instIdx].opl.ops.slice(0, 2);
  assert.equal(centsUp(snare[2].note, snare[6].note), 1200, "struck again at the hi-hat's pitch: B7=12");
  assert.deepEqual([snare[6].op, snare[6].arg, snare[6].volSel], [0x1c, 0xd001, 0], "for a tick, at the volume it had fallen to");
  assert.ok(snare[6].vol > 160 && snare[6].vol < 230, `four rows of release rate 2: ${snare[6].vol}`);
  assert.deepEqual(rings(6).map((o) => [o.ar, o.dr, o.sl, o.rr]), [[15, 3, 16, 2], [15, 2, 496, 2]], "the hi-hat's operator, and one that falls as the snare did");
  assert.equal(centsUp(hat[10].note, snare[10].note), 0, "struck together: A7 is written by both, the hi-hat last");
  assert.deepEqual([rings(2)[0].ar, rings(10)[0].ar], [0, 15]);
  const after = rings(14)[0];
  assert.ok(after.ar === 15 && after.rr === 2 && after.tl > 0, "a hi-hat that rings from before is there too, as far down as it is");
  // Release rate 7: too far gone after eight rows to be a drum again. It is only given the pitch.
  const gone = laneCells(drumSong([WAKE, { row: 2, ch: 1, note: 0x40, inst: 1 }, { row: 5, ch: 2, note: 0x50, inst: 2 }], { channels: [16, 26, 29], types: [4, 7], rr: 7 }), 1)[5];
  assert.deepEqual([gone.note, gone.op, gone.op2, gone.arg2], [0, 0x0f, 0x13, 0], "a fine slide, at once beside J $0000");
});
/** The instrument a lane has at row `r`. */
const slotAt = (cells, r) => cells.slice(0, r + 1).reduce((was, c) => c.inst || was, 0);

test("s3m2taud: a snare under hi-hats is as loud and as bright as the recording", () => {
  const ring = adlibPatch({ eg: 1, dr: 1, sl: 1, rr: 2 }, { eg: 1, dr: 1, sl: 1, rr: 2 }), tick = adlibPatch({ mult: 3, tl: 16, eg: 1, dr: 4, sl: 2, rr: 3 }, { mult: 3, tl: 16, eg: 1, dr: 4, sl: 2, rr: 3 });
  const hats = [[6, 0x44], [12, 0x40], [24, 0x37], [27, 0x37], [32, 0x44]].map(([row, note]) => ({ row, ch: 2, note, inst: 2 }));
  const doc = parseTaud(convert("hats.s3m", { bytes: makeS3m({ channels: [16, 26, 29], instruments: [{ type: 4, patch: ring, volume: 63 }, { type: 7, patch: tick, volume: 63 }],
    patterns: [[WAKE, { row: 2, ch: 1, note: 0x40, inst: 1 }, { row: 20, ch: 1, note: 0x37, inst: 1 }, ...hats]] }) }));
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  const pcm = renderSong(eng, 4).f32, n = 2048, look = (row) => {
    const at = Math.round((row + 0.4) * 5760), re = new Float64Array(n), im = new Float64Array(n), { win } = hannWindow(n);
    for (let i = 0; i < n; i++) re[i] = pcm[2 * (at + i)] * win[i];
    new Fft(n).run(re, im);
    let all = 0, high = 0;
    for (let k = 1; k < n / 2; k++) { const p = re[k] ** 2 + im[k] ** 2; all += p; if (k * 48000 / n > 1000) high += p; }
    return [10 * Math.log10(all), 100 * high / all];
  };
  const [first] = look(4);
  // ST3.EXE, a Gravis: decibels from row 4's, and how much of it lies over 1 kHz (0 % on row 4).
  for (const [row, db, share] of [[8, -2.7, 84], [10, -4.1, 81], [14, -6.9, 84], [18, -9.6, 65], [25, -2.4, 74], [29, -5.1, 69]]) {
    const [level, over] = look(row);
    assert.ok(Math.abs(level - first - db) < 0.8, `row ${row}: ${(level - first).toFixed(1)} dB, recorded ${db}`);
    assert.ok(Math.abs(over - share) < 8, `row ${row}: ${over.toFixed(0)} % over 1 kHz, recorded ${share}`);
  }
});

test("s3m2taud: a drum that rings is that drum again with every strike", () => {
  const cym = (rr) => laneCells(drumSong([WAKE, { row: 2, ch: 1, note: 0x40, inst: 1 }, { row: 5, ch: 2, note: 0x20, inst: 2 }, { row: 8, ch: 2, note: 0x20 }],
    { channels: [16, 28, 25], types: [6, 2], rr }), 1);
  const long = cym(2), short = cym(9);
  assert.deepEqual([5, 8].map((r) => [centsUp(long[2].note, long[r].note), long[r].op, long[r].arg]), [[0, 0x1c, 0xd001], [0, 0x1c, 0xd001]], "the rhythm mode is on for the bass drum's tick: k3's cymbal under a tom");
  assert.ok(long[5].vol > long[8].vol, "quieter each time");
  assert.deepEqual([short[5].note, short[8].note], [0, 0], "and not where nothing rings");
});

test("s3m2taud: a drum takes the melody on its channel, or lets it go, and leaves it other registers", () => {
  const LEAD = adlibPatch({ tl: 20, ar: 15, dr: 2, sl: 2, rr: 4 }, { tl: 0, ar: 15, dr: 2, sl: 2, rr: 3 });
  const lanes = (type, on, rows) => {
    const doc = parseTaud(convert("share.s3m", { bytes: makeS3m({ channels: [23, on], patterns: [rows],
      instruments: [{ type: 2, patch: LEAD }, { type, patch: DRUM(2) }, { type: 2, patch: LEAD }] }) }));
    return [laneCells(doc, 0), laneCells(doc, 1), new Document(doc)];
  };
  const rows = [{ row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 4, ch: 1, note: 0x37, inst: 2 }, { row: 8, ch: 0, note: 0x47 }, { row: 12, ch: 0, note: 0x47, inst: 3 }];
  const [lead, snare, doc] = lanes(4, 26, rows);
  assert.equal(lead[4].note, 0x0002, "the snare is the carrier: the note is cut");
  assert.equal(snare[8].note, 0x0002, "and the melody takes it back");
  assert.ok(lead[8].inst > 3 && lead[12].inst === 3, "with the drum's registers till the instrument number changes");
  const mixed = doc.instruments[lead[8].inst].opl.ops, own = doc.instruments[1].opl.ops;
  assert.deepEqual([mixed[0], mixed[1].rr, mixed[1].tl], [own[0], 2, own[1].tl], "the carrier's but for its level");
  const [held, hat, withHat] = lanes(7, 29, [...rows, { row: 9, ch: 1, note: 0x37 }, { row: 11, ch: 0, cmd: 6, info: 2 }]);
  assert.equal(held[4].note, hat[4].note, "a hi-hat only lets it go, and it rings on at the hi-hat's pitch…");
  assert.deepEqual([held[4].op, held[4].arg], [0x1c, 0xd001]);
  const pair = withHat.instruments[held[4].inst].opl.ops;
  assert.deepEqual([pair[0].rr, pair[1].ar, pair[1].rr], [2, 0, 3], "…with the hi-hat for its modulator; an attack rate of 0 leaves its own envelope where it stands");
  assert.deepEqual([held[9].op, held[9].arg], [0x1c, 0xd001]);
  assert.ok(held[11].note > 0x20, "and an F, which writes the pitch, sets the key again (cs:4E86)");
  const both = lanes(4, 26, [{ row: 0, ch: 0, note: 0x40, inst: 1, cmd: 8, info: 0x44 }, { row: 4, ch: 0, cmd: 8, info: 0x44 }, { row: 4, ch: 1, note: 0x37, inst: 2 }])[0];
  assert.deepEqual([both[4].note > 0x20, both[4].op, both[4].arg], [true, 0x1c, 0xd100], "under a vibrato it is back a tick later");
});

test("s3m2taud: a tremolo and a tremor leave ST3's volume where they end", () => {
  const FROM = (v) => Math.round(v * 255 / 64);
  const said = (rows, cwtv) => { const c = ptCells(s3mDoc({ 0: { ...NOTE, vol: 32 }, ...rows }, { cwtv })); return (r) => (c[r].volSel === 0 ? c[r].vol : null); };
  // R38 at speed 6: the sine at 3, 6, 9, 12 of 64 after the first tick, 8 × 224 >> 7 … 46 on the last (read in [si+1A]).
  const trem = said({ 1: { cmd: "R", info: 0x38 }, 4: { cmd: "R", info: 0x38 }, 6: { cmd: "D", info: 0x01 } });
  assert.deepEqual([1, 2, 3, 4].map(trem), [null, FROM(46), null, FROM(32)], "46 behind it, and the next one swings about 32 again");
  // Beside no other command before it, I21 is heard for three ticks and shut for two; after one it starts shut.
  const shut = said({ 1: { cmd: "A", info: 6 }, 2: { cmd: "I", info: 0x21 }, 5: { cmd: "D", info: 0x10 } });
  assert.deepEqual([2, 3].map(shut), [null, 0], "shut on the row's last tick: silence, till something sets the volume");
  assert.equal(said({ 2: { cmd: "I", info: 0x21 } })(3), null, "open on it: nothing to say");
  assert.deepEqual([2, 3].map(said({ 1: { cmd: "A", info: 6 }, 2: { cmd: "I", info: 0x21 } }, 0x5132)), [null, null], "OpenMPT gives it back");
});

// FT2.EXE 2.09's outVol for these cells (tsvm fasttracker_2.09/probes/xmprobe.py; random channels: rolls.py --shake), 2027-01-01.
test("xm2taud: a tremolo and a tremor leave FT2's volume where they end, till something sets it", () => {
  const FROM = (v) => Math.round(v * 255 / 64);
  const c = xmCells({ 0: [49, 1, 0x30, 0, 0], 1: [0, 0, 0, 7, 0x38], 3: [49, 0, 0, 0, 0], 5: [0, 0, 0, 0xa, 0x01], 7: [0, 0, 0, 7, 0x38], 8: [0, 0, 0, 7, 0], 9: [0, 0, 0x90, 0, 0] });
  const said = (r) => (c[r].volSel === 0 ? c[r].vol : null);
  assert.deepEqual([1, 2, 3, 4].map(said), [null, FROM(61), null, null], "32 with 7 $38 is 61 on the last tick, and past a note without a number");
  assert.equal(said(5), FROM(32), "a slide goes on from the volume, not from there: 31 30 29 28 27");
  assert.deepEqual([6, 7, 8].map(said), [null, null, null], "27, and the tremolo about it again");
  assert.equal(said(9), null, "a fine slide by nothing copies the volume, where the lane is");
  // The tremor rests on a row's first tick, holding the gate; an instrument number starts it over.
  const doc = parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"], output: "/out.taud", onLog: () => {},
    inputs: [{ path: "/in.xm", bytes: makeXm({ 0: [49, 1, 0x38, 0, 0], 1: [0, 0, 0, 0x1d, 0x21], 2: [0, 0, 0, 0x1d, 0], 3: [0, 0, 0, 0x1d, 0], 4: [0, 0, 0, 0x1d, 0] }) }] }));
  const open = tickByTick(doc, 36, (v) => (v.rowVolume > 0 ? 1 : 0)).join("");
  assert.equal(open, "111111" + "111100" + "011100" + "011100" + "011100" + "000000", "shut on the last tick: silence behind it");
});

test("xm2taud: a roll beside a slide in the volume column: the slide first, then the strike", () => {
  const c = xmCells({ 0: [49, 1, 0x40, 0xe, 0x95], 1: [0, 0, 0x65, 0x1b, 0x72] });
  assert.deepEqual([c[2].volSel, c[2].vol], [0, 0], "FT2 is at 0 after the row, and Q, which strikes later, at 4 of 64");
});

test("xm2taud: what an Rxy counts after a cut, and after a slide that lands on silence", () => {
  // FT2 counts on after an ECx, and Taud's Q stands still till the next note: none is written, and the volume said.
  const cut = xmCells({ 0: [49, 1, 0x40, 0, 0], 1: [0, 0, 0, 0xe, 0xc2], 2: [0, 0, 0x40, 0, 0], 3: [0, 0, 0, 0x1b, 0x13] });
  assert.deepEqual([cut[3].fx, cut[4].volSel, cut[4].vol], [[], 0, Math.round(46 * 255 / 64)], "48 47 46");
  // cs:0989 tests what the volume column's handler left over: 0 where the fine slide came to 0, so the first tick counts.
  const silent = xmCells({ 0: [49, 1, 0x12, 0, 0], 1: [0, 0, 0x8b, 0x1b, 0x92] });
  assert.ok(Math.abs((silent[2].volSel === 0 ? silent[2].vol : 0) - 12) <= 1, `three strikes, 3 of 64: ${silent[2].vol}`);
});

test("s3m2taud: a note beside an L with an F in it is not struck, but is the next glide's", () => {
  const c = ptCells(s3mDoc({ 0: NOTE, 2: { note: 0x44, cmd: "L", info: 0x2f }, 4: { cmd: "G", info: 0x10 } }));
  assert.deepEqual([c[2].note, c[4].note > 0x20], [0, true], "cs:49E6, 3F98");
});

test("s3m2taud: ST3's global volume is each channel's own, taken in where its volume is worked out", () => {
  // Recorded on both cards: a held note does not hear of a V before its own volume
  // is set or slid, and an AdLib channel never does.
  const M = 0x16, V = 0x1f, insts = [{ type: 1, data: SQUARE, loop: true, volume: 64 }, { type: 2, patch: SINE_PATCH }];
  const rows = [{ row: 0, ch: 0, note: 0x40, inst: 1 }, { row: 0, ch: 1, note: 0x40, inst: 2 }, { row: 4, ch: 1, cmd: 22, info: 16 },
    { row: 8, ch: 0, cmd: 4, info: 1 }, { row: 12, ch: 1, note: 0x40, inst: 2 }, { row: 16, ch: 0, cmd: 22, info: 64 }, { row: 17, ch: 0, note: 0x40 }, { row: 18, ch: 0, vol: 32 }];
  const song = (more, chans = [0, 16]) => parseTaud(convert("v.s3m", { bytes: makeS3m({ channels: chans, instruments: insts, patterns: [rows], ...more }) }));
  const said = (doc, lane) => laneCells(doc, lane).flatMap((c, r) => [[c.op, c.arg], [c.op2, c.arg2]].filter(([op]) => op === M || op === V).map(([op, arg]) => [r, op, arg >> 8]));
  const st3 = song();
  assert.deepEqual(said(st3, 0), [[8, M, 64], [18, M, 255]], "at the slide after the V, and at the column after the next (a bare note works out nothing)");
  assert.deepEqual(said(st3, 1), [], "nothing on AdLib");
  assert.equal(st3.songs[0].globalVolume, 255);
  const header = song({ gvol: 32 });
  assert.deepEqual([header.songs[0].globalVolume, said(header, 0)[0], said(header, 1)], [255, [0, M, 128], []], "the header's is the samples' alone");
  assert.deepEqual(said(song({ cwtv: 0x5132 }), 1), [[4, V, 64]], "another tracker's file: one volume for all");
  const plain = parseTaud(convert("p.s3m", { bytes: makeS3m({ channels: [0], gvol: 32, instruments: insts, patterns: [[rows[0]]] }) }));
  assert.deepEqual([plain.songs[0].globalVolume, said(plain, 0)], [128, []], "samples alone and no V: the song's own");
});

test("s3m2taud: the bend a vibrato ends on stays till a row without a command, and an S2x keeps it", () => {
  // H4F at speed 6 after five ticks: ST3's sine at 40/64 of its cycle … its period 1712 + (255·sin)·15 ÷ 32.
  const rows = (cmd, info) => [{ row: 0, ch: 0, note: 0x40, inst: 1, cmd: 8, info: 0x3f }, { row: 1, ch: 0, cmd, info }];
  const run = (cwtv, cmd, info) => rowEnds(parseTaud(convert("bend.s3m", { bytes: makeS3m({ channels: [0], cwtv,
    instruments: [{ type: 1, data: SQUARE, loop: true, volume: 64, c2spd: 8363 }], patterns: [rows(cmd, info)] }) })), 5).map(([, semis]) => semis * 100);
  const bent = 1200 * Math.log2(1712 / (1712 + ((235 * 15) >> 5)));      // the fifth step of three: entry 12
  const s2x = run(0x1320, 19, 0x20), tempo = run(0x1320, 1, 6);
  for (const r of [1, 2, 3, 4]) assert.ok(Math.abs(s2x[r] - bent) < 6, `S20, row ${r}: ${s2x[r].toFixed(0)} cents, want ${bent.toFixed(0)}`);
  assert.ok(Math.abs(tempo[1] - bent) < 6 && Math.abs(tempo[3]) < 6, `another command: ${tempo[1].toFixed(0)} for its row, then ${tempo[3].toFixed(0)}`);
  assert.ok(run(0x5132, 19, 0x20).every((c) => Math.abs(c) < 1), "OpenMPT's own file puts the pitch back");
});

test("s3m2taud: on AdLib SCx cuts nothing, S2x tunes, and a tremolo needs a volume in the column", () => {
  const lane = (rows, cwtv) => laneCells(parseTaud(convert("a.s3m", { bytes: makeS3m({ channels: [16], cwtv,
    instruments: [{ type: 2, patch: SINE_PATCH }], patterns: [rows.map((c) => ({ ch: 0, ...c }))] }) })), 0);
  const cut = [{ row: 0, note: 0x40, inst: 1 }, { row: 2, cmd: 19, info: 0xc2 }];
  assert.equal(lane(cut)[2].op, 0, "ST3 stops a sample there (cs:435A), and the chip has none");
  assert.equal(lane(cut, 0x5132)[2].op, 0x1c, "OpenMPT cuts");
  const tuned = lane([{ row: 0, note: 0x40, inst: 1 }, { row: 2, cmd: 19, info: 0x27 }, { row: 4, note: 0x40 }]);
  assert.ok(Math.abs((tuned[4].note - tuned[0].note) * 1200 / 4096 - 1200 * Math.log2(8757 / 8363)) < 1);
  const R = 0x1b, trem = (vol) => lane([{ row: 0, note: 0x40, inst: 1, ...(vol ? { vol } : {}) }, { row: 1, cmd: 18, info: 0x88 }])[1];
  assert.deepEqual([trem(0).op, trem(20).op], [0, R], "it swings about the column's last volume (cs:419A, 4D09)");
  const late = lane([{ row: 0, note: 0x40, inst: 1, cmd: 7, info: 4 }, { row: 1, cmd: 1, info: 6 }]);
  assert.deepEqual([late[0].note, late[1].note, late[2].note > 0x20], [0, 0, true], "a first note beside a G waits for a row without a command too");
});

test("s3m2taud: an instrument plays on the channels of its kind alone", () => {
  const song = (cwtv) => parseTaud(convert("kind.s3m", { bytes: makeS3m({ channels: [0, 16], cwtv,
    instruments: [{ type: 1, data: SQUARE, loop: true }, { type: 2, patch: SINE_PATCH }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 2 }, { row: 1, ch: 0, note: 0x40 }, { row: 2, ch: 0, note: 0x40, inst: 1 },
      { row: 0, ch: 1, note: 0x40, inst: 1 }, { row: 2, ch: 1, note: 0x40, inst: 2 }]] }) }));
  const struck = (doc, lane) => laneCells(doc, lane).flatMap((c, r) => (c.note > 0x20 ? [r] : []));
  assert.deepEqual([struck(song(), 0), struck(song(), 1)], [[2], [2]], "cs:48FF, 4C74, recorded");
  assert.deepEqual(struck(song(0x5132), 0), [0, 1, 2], "OpenMPT plays any on any");
});

test("every converter writes format 3, its instruments' volume envelopes 8-bit", () => {
  // TAUD_FILE_FORMAT §5.1 and §7.2: the wide cell, and byte 14 bit 6 on every
  // instrument with an envelope — what the editor would otherwise have to
  // convert on opening.
  const files = {
    "mod": () => convert("f.mod", { bytes: makeMod([428, 381, 339]) }),
    "s3m": () => convert("f.s3m", { bytes: makeS3m({ channels: [16], instruments: [{ type: 2, patch: SINE_PATCH }],
      patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1, vol: 32 }]] }) }),
    "xm": () => runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"],
      inputs: [{ path: "/in.xm", bytes: makeXm({ 0: [49, 1, 0x30, 0, 0] }) }], output: "/out.taud", onLog: () => {} }),
    "it": () => convert("f.it", { bytes: makeIt({ samples: [{ data: SQUARE, loop: true }],
      patterns: [[{ row: 0, ch: 0, note: 60, smp: 1, vol: 32 }]] }) }),
    "ims": () => convert("song.ims", { bytes: IMS_SONG, banks: [IMS_BANK] }),
    "sop": () => convert("song.sop", { bytes: SOP_SONG }),
  };
  for (const [kind, make] of Object.entries(files)) {
    const parsed = parseTaud(make());
    assert.equal(parsed.fmtVer, 3, `${kind}: format 3`);
    const doc = new Document(parsed);
    const plain = doc.usedInstrumentSlots().filter((k) => !doc.instruments[k].isMeta);
    assert.ok(plain.length > 0, kind);
    for (const k of plain) assert.ok(doc.instruments[k].volEnv8, `${kind}: instrument ${k} 8-bit`);
    assert.equal(doc.upgradeVolEnvelopes(), 0, `${kind}: nothing left for the editor to convert`);
  }
});

test("xm2taud and it2taud carry a volume-column effect beside the main one as effect 2", () => {
  // A converter no longer drops one of two simultaneous commands (§5.5): the
  // column's vibrato rides the second effect. A tone portamento must stay in
  // slot 1 — only there does a G keep the row from retriggering — so the main
  // effect moves after it, which is the trackers' own order (column first).
  const TOP_G = 0x10, TOP_H = 0x11, TOP_R = 0x1b;
  const xm = laneCells(parseTaud(runConverter(py, { script: "xm2taud.py", argv: ["/in.xm", "/out.taud"],
    inputs: [{ path: "/in.xm", bytes: makeXm({ 0: [49, 1, 0xa4, 0, 0], 2: [0, 0, 0xb4, 0x07, 0x44], 4: [61, 0, 0xf3, 0x07, 0x44] }) }],
    output: "/out.taud", onLog: () => {} })), 0);
  assert.deepEqual([xm[2].op, xm[2].op2], [TOP_R, TOP_H], "XM: 7xy, then the column's vibrato");
  assert.deepEqual([xm[4].op, xm[4].op2], [TOP_G, TOP_R], "XM: the column's portamento first, 7xy after");
  const it = laneCells(parseTaud(convert("vc.it", { bytes: makeIt({ samples: [{ data: SQUARE, loop: true }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp: 1, cmd: 8, info: 0x44 }, { row: 2, ch: 0, vol: 207, cmd: 18, info: 0x44 },
      { row: 4, ch: 0, note: 72, vol: 197, cmd: 18, info: 0x44 }]] }) })), 0);
  assert.deepEqual([it[2].op, it[2].op2], [TOP_R, TOP_H], "IT: R, then the column's Hx");
  assert.deepEqual([it[4].op, it[4].op2], [TOP_G, TOP_R], "IT: the column's Gx first, R after");
});

test("s3m2taud: an AdLib volume goes through the chip's total-level curve", () => {
  // Recorded in ST3.EXE: volume 32 on a full-level carrier is 23.3 dB down.
  const song = makeS3m({
    channels: [16],
    instruments: [{ type: 2, patch: SINE_PATCH }],
    patterns: [[{ row: 0, ch: 0, note: 0x40, inst: 1, vol: 32 }]],
  });
  const cell = laneCells(parseTaud(convert("vol.s3m", { bytes: song })), 0)[0];
  assert.equal(cell.vol, Math.round(255 * 10 ** (-23.25 / 20)), "SET, on the curve (0…255)");
});

test("s3m2taud: an AdLib voice sits against a sample where this compiler puts it", () => {
  // Both centred (a mono song, and an AdLib channel is centred in any). The 5.40 dB are a setting: in ST3 the sound card's mixer decides it.
  const insts = [{ type: 1, data: SQUARE, loop: true }, { type: 2, patch: SINE_PATCH }];
  const one = (ch) => parseTaud(convert("bal.s3m", { bytes: makeS3m({
    channels: [0, 16], master: 0x30, instruments: insts,
    patterns: [[{ row: 0, ch, note: 0x40, inst: ch + 1 }]] }) }));
  const db = 20 * Math.log10(midRms(one(1)) / midRms(one(0)));
  assert.ok(Math.abs(db + 5.40) < 0.3, `OPL ${db.toFixed(2)} dB against the sample, want −5.40`);
});

test("it2taud: an OpenMPT OPL sample becomes an OPL instrument, on OpenMPT's level", () => {
  // An IMPS header with cvt 0x40 and twelve register bytes for a sample —
  // what OpenMPT writes for an OPL instrument. openmpt123 puts it 2.90 dB
  // under a full-scale square sample in an IT-structured file (its VSTV 48
  // against an S3M's 36), and volume 32 on the same curve as an S3M's.
  const smps = [{ data: SQUARE, loop: true }, { opl: FM_PATCH, c5: 8363 }];
  const doc = parseTaud(convert("opl.it", { bytes: makeIt({ samples: smps, patterns: [[
    { row: 0, ch: 0, note: 60, smp: 2, vol: 32 }]] }) }));
  const d = new Document(doc);
  assert.ok(d.instruments[2].isOpl);
  assert.equal(d.instruments[2].opl.feedback, 5);
  assert.equal(laneCells(doc, 0)[0].vol, Math.round(255 * 10 ** (-0.75 * 29 / 20)),
    "volume 32 on a TL-4 carrier: 63 − 59·33/64 = 33, 29 total-level steps down");
  const level = (smp) => midRms(parseTaud(convert("lvl.it", { bytes: makeIt({
    samples: [{ data: SQUARE, loop: true }, { opl: SINE_PATCH }],
    patterns: [[{ row: 0, ch: 0, note: 60, smp }]] }) })));
  const db = 20 * Math.log10(level(2) / level(1));
  assert.ok(Math.abs(db + 2.90) < 0.3, `OPL ${db.toFixed(2)} dB against the sample, want −2.90`);
});


// ── the soundfont library's conversion (sf2taudify.py under Pyodide) ─────────

/** The shdr records of an SF2: [{ name, frames, loop: [start, end], rate, link, type }]. */
function sampleHeaders(sf2) {
  const dv = new DataView(sf2.buffer, sf2.byteOffset, sf2.byteLength);
  const at = Buffer.from(sf2).indexOf("shdr");
  const n = dv.getUint32(at + 4, true) / 46 - 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = at + 8 + i * 46;
    const start = dv.getUint32(o + 20, true);
    out.push({
      name: Buffer.from(sf2.subarray(o, o + 20)).toString("latin1").replace(/\0.*$/, ""),
      frames: dv.getUint32(o + 24, true) - start,
      loop: [dv.getUint32(o + 28, true) - start, dv.getUint32(o + 32, true) - start],
      rate: dv.getUint32(o + 36, true), link: dv.getUint16(o + 42, true), type: dv.getUint16(o + 44, true),
    });
  }
  return out;
}

const sfInput = () => ({ path: "/sf.sf2", bytes: makeStereoSf2() });

test("sf2taudify under Pyodide: numpy from the vendored wheel, progress lines, stereo pairs kept aligned", async () => {
  await py.loadPackage("numpy", { messageCallback: () => {} });
  py.FS.writeFile(`/converters/${SF2TAUDIFY_SOURCE}`, readFileSync(root + SF2TAUDIFY_SOURCE));
  const progress = [];
  const gz = runConverter(py, {
    script: SF2TAUDIFY_SOURCE,
    argv: taudifyArgv("/sf.sf2", "/out.taud.sf2"),
    inputs: [sfInput()],
    output: "/out.taud.sf2.gz",
    cleanup: ["/out.taud.sf2"],
    onLog: (line) => { const f = progressOf(line); if (f !== null) progress.push(f); },
  });
  assert.throws(() => py.FS.stat("/out.taud.sf2"), "the plain .taud.sf2 is cleaned up");
  assert.ok(progress.length >= 2 && progress.every((f, i) => f >= 0 && f <= 1 && (i === 0 || f >= progress[i - 1])),
    `progress climbs from 0 to 1: ${progress}`);
  const out = gunzipSync(gz);
  assert.equal(Buffer.from(out.subarray(8, 12)).toString(), "sfbk");
  assert.ok(Buffer.from(out).includes("sf2taudify:"), "the INFO comment marks it (sflibrary.js taudified)");

  const s = Object.fromEntries(sampleHeaders(out).map((h, i) => [h.name, { ...h, index: i }]));
  for (const [l, r] of [["B(L)", "B(R)"], ["C(L)", "C(R)"], ["A(L)~slc", "A(R)~slc"]]) {
    assert.ok(s[l] && s[r], `${l} / ${r} present`);
    assert.equal(s[l].frames, s[r].frames, `${l} / ${r}: one length`);
    assert.deepEqual(s[l].loop, s[r].loop, `${l} / ${r}: one loop`);
    assert.equal(s[l].rate, s[r].rate, `${l} / ${r}: one rate`);
  }
  assert.ok(s["B(L)"].frames <= 65535, "the one-shot pair is capped (and given one synthesized loop)");
  // The split slice of a linked pair stays a linked pair.
  assert.equal(s["A(L)~slc"].link, s["A(R)~slc"].index);
  assert.equal(s["A(R)~slc"].link, s["A(L)~slc"].index);
  assert.deepEqual([s["A(L)~slc"].type, s["A(R)~slc"].type], [4, 2]);
});

test("sf2bank list: a preset with stereo sample pairs says so (the import list's ST chip)", () => {
  const presets = JSON.parse(Buffer.from(runConverter(py, {
    script: SF2BANK_SOURCE, argv: ["list", "/sf.sf2", "/out.json"],
    inputs: [sfInput()], output: "/out.json", onLog: () => {},
  })).toString());
  assert.deepEqual(presets.map((p) => [p.name, p.stereo]),
    [["split", true], ["oneshot", true], ["panned", true], ["mono", false]]);
});

test("bankInventory: an instrument with a stereo sample is marked stereo", () => {
  const tsii = runConverter(py, {
    script: SF2BANK_SOURCE,
    argv: ["build", "/sf.sf2", "/sel.json", "/out.tsii", "--bpm", "125", "--stereo"],
    inputs: [sfInput(), { path: "/sel.json", bytes: new TextEncoder().encode("[[0,2],[0,3]]") }],
    output: "/out.tsii", onLog: () => {},
  });
  const inv = bankInventory(new Document(parseTaud(tsii)));
  assert.deepEqual(inv.map((e) => [e.name, e.stereo]), [["panned", true], ["mono", false]]);
});

test("midi2taud: a volume attack shorter than a tick starts at the peak, a longer one keeps its rise", () => {
  const firstNode = (bpm) => {
    const tsii = runConverter(py, {
      script: SF2BANK_SOURCE,
      argv: ["build", "/sf.sf2", "/sel.json", "/out.tsii", "--bpm", String(bpm)],
      inputs: [sfInput(), { path: "/sel.json", bytes: new TextEncoder().encode("[[0,3]]") }],
      output: "/out.tsii", onLog: () => {},
    });
    const doc = new Document(parseTaud(tsii));
    return doc.instruments[doc.usedInstrumentSlots()[0]].volEnvelopes[0].value;
  };
  // 15 ms: under a 20 ms tick (125 BPM) — the engine would sound nothing for a
  // tick and ramp over the next; over an 8.3 ms one (300 BPM) it can be drawn.
  assert.equal(firstNode(125), 255, "the peak, on the 8-bit envelope");
  assert.equal(firstNode(300), 0);
});
