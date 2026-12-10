// exs24.py — Logic's EXS24 / Sampler instruments (.exs) read as SFZ regions,
// and sfz2sf2.py --exs, the File view's Add EXS folder…, run under Pyodide
// as the app runs it, on instruments test/fixtures/exs24.js writes byte by
// byte: both byte orders, the parameter tables, what a zone, its group and
// the instrument's parameters say in SFZ's words, the samples found by name
// where the instrument's own paths lead nowhere, and the archive.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SF2TAUDIFY_SOURCE, SFZ2SF2_SOURCE, SAMPLEFILES_SOURCE, EXS24_SOURCE,
  SF2TSAR_SOURCE, TSAR_DOCS, loadConverterRuntime, runConverter, sfzArgv,
} from "../../src/convert/convert-core.js";
import { openTsar, programBank } from "../../core/format/tsar.js";
import { exs } from "../fixtures/exs24.js";
import { wav } from "../fixtures/sfz.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
sources[SF2TSAR_SOURCE] = await readFile(root + "src/convert/" + SF2TSAR_SOURCE);
sources[SF2TAUDIFY_SOURCE] = await readFile(root + SF2TAUDIFY_SOURCE);
sources[SFZ2SF2_SOURCE] = await readFile(root + SFZ2SF2_SOURCE);
sources[SAMPLEFILES_SOURCE] = await readFile(root + SAMPLEFILES_SOURCE);
sources[EXS24_SOURCE] = await readFile(root + EXS24_SOURCE);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const quiet = () => {};
const tone = (n, f) => Array.from({ length: n }, (_, i) => Math.round(9000 * Math.sin(i * f)));

/** The library's instrument: every kind of group the converter reads. */
const GROUPS = [
  { name: "Main", volume: -3, pan: 10 },                           // 0
  { name: "RR one", enableBy: 2, rr: -1 },                         // 1
  { name: "RR two", enableBy: 2, rr: 0 },                          // 2
  { name: "Noise off", release: true },                            // 3
  { name: "Muted", mute: true },                                   // 4
  { name: "Soft", minvel: 1, maxvel: 64, startNote: 40 },          // 5
  { name: "Legato", enableBy: 1, enableNote: 24 },                 // 6
  { name: "Bent", enableBy: 4 },                                   // 7
  { name: "Hats", exclusive: 3, env1: [0, 0, 0, 20] },             // 8
];
const SAMPLES = [
  { file: "Piano C3.wav", frames: 4000, folder: "/Volumes/Kit/Audio/Piano" },
  { file: "Piano C3 2.wav", short: "Piano C3 2#7DC52D.wav", frames: 4000, folder: "/Volumes/Kit/Audio/Piano" },
  { file: "Click.aif", frames: 3000, folder: "/Users/x/Click" },   // found as Click.wav
  { file: "Gone.wav", frames: 100, folder: "/Users/x/Elsewhere/Lost" },
];
const ZONES = [
  { name: "main", key: 48, lokey: 30, hikey: 60, lovel: 10, hivel: 127, fine: -7, coarse: 2, pan: -20,
    volume: -6, start: 12, end: 3990, loop: true, loopStart: 100, loopEnd: 2100, loopXfade: 9, group: 0, sample: 0 },
  { name: "rr1", key: 62, lokey: 61, hikey: 64, group: 1, sample: 0, loop: true, loopToEnd: true,
    loopStart: 10, loopEnd: 3000, loopDir: 2 },
  { name: "rr2", key: 62, lokey: 61, hikey: 64, group: 2, sample: 1, end: 4000 },
  { name: "rel", key: 60, lokey: 70, hikey: 72, group: 3, sample: 2, pitch: false },
  { name: "muted", key: 60, group: 4, sample: 0 },
  { name: "soft", key: 36, lokey: 30, hikey: 50, group: 5, sample: 0 },
  { name: "soft, out of reach", key: 36, lokey: 30, hikey: 39, group: 5, sample: 0 },
  { name: "switched", key: 60, lokey: 80, hikey: 90, group: 6, sample: 0 },
  { name: "bent", key: 60, group: 7, sample: 0 },
  { name: "hat", key: 42, lokey: 42, hikey: 42, group: 8, sample: 2, oneshot: true, reverse: true },
  { name: "lost", key: 60, lokey: 100, hikey: 100, sample: 3 },
  { name: "empty", key: 60, sample: -1 },
];
const PARAMS = {
  0x07: -4, 0x0e: 1, 0x0f: 3, 0x2d: -12,               // master volume, tune, transpose
  0x5a: -30, 0x52: 64, 0x53: 127, 0x58: 0, 0x54: 0, 0x51: 127, 0x55: 52,   // velocity, envelope
  0x1e: 400, 0x1d: 0,                                  // a closed filter (no switch: older file)
  [0xad + 6]: 6, [0xad + 7]: -12, [0xad + 8]: -1, [0xad + 9]: 250, [0xad + 10]: 250,  // LFO 1 → pitch, no via
  0x16d: 0,                                            // a second-table parameter
};
const instrument = (be = false) => exs({ name: "Fixture", zones: ZONES, groups: GROUPS, samples: SAMPLES, params: PARAMS, be });

/** Lay `files` [{path, bytes}] into the runtime's file system. */
function lay(files) {
  for (const f of files) {
    py.FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")));
    py.FS.writeFile(f.path, f.bytes);
  }
}

/** exs24.regions over the instrument at `path`, samples under `under`:
 *  [{op, offset}], the notes and the missing folders. */
function regionsOf(path, under) {
  return JSON.parse(py.runPython(`
import json, exs24
exs24.missing.clear()
notes = {}
x = exs24.read_exs(open(${JSON.stringify(path)}, 'rb').read())
rs = exs24.regions(x, exs24.SampleIndex(${JSON.stringify(under)}),
                   lambda w: notes.__setitem__(w, notes.get(w, 0) + 1))
json.dumps(dict(name=x.name, regions=[dict(op=op, group=g[2], offset=o) for op, g, o in rs],
                notes=notes, missing=exs24.missing))`));
}

const library = () => [
  { path: "/exs/Kit/Instruments/Fixture.exs", bytes: instrument() },
  { path: "/exs/Kit/Audio/Piano/Piano C3.wav", bytes: wav([tone(4000, 0.05)]) },
  { path: "/exs/Kit/Audio/Piano/Piano C3 2.wav", bytes: wav([tone(4000, 0.06)]) },
  // the same name in another folder: the recorded folder wins the tie
  { path: "/exs/Kit/Other/Piano C3.wav", bytes: wav([tone(4000, 0.2)]) },
  { path: "/exs/Kit/Audio/Click.wav", bytes: wav([tone(3000, 0.3)]) },
  { path: "/exs/Kit/README.md", bytes: new TextEncoder().encode("Free to use.\n") },
];

test("exs24: the blocks in either byte order, both parameter tables", () => {
  lay([{ path: "/x/le.exs", bytes: instrument(false) }, { path: "/x/be.exs", bytes: instrument(true) }]);
  const le = regionsOf("/x/le.exs", "/nowhere");
  const be = regionsOf("/x/be.exs", "/nowhere");
  assert.equal(le.name, "Fixture");
  assert.deepEqual(be, le, "a big-endian file reads the same");
  const params = JSON.parse(py.runPython(`
import json, exs24
x = exs24.read_exs(open('/x/le.exs', 'rb').read())
json.dumps({hex(k): v for k, v in sorted(x.params.items())})`));
  assert.equal(params["0x2d"], -12, "signed, from the byte table");
  assert.equal(params["0x16d"], 0, "an id past $FF, from the pair list");
  assert.equal(params["0x7"], -4);
});

test("exs24: zones, groups and parameters in SFZ's words", () => {
  lay(library());
  const got = regionsOf("/exs/Kit/Instruments/Fixture.exs", "/exs/Kit");
  const [main, rr1, rr2, rel, soft, sw, hat, lost] = got.regions;
  assert.equal(got.regions.length, 8, "muted, out-of-range, bent and empty zones left out");
  assert.deepEqual(main.op, {
    sample: "/exs/Kit/Audio/Piano/Piano C3.wav", lokey: "30", hikey: "60", lovel: "10", hivel: "127",
    pitch_keycenter: "48", transpose: "3", tune: "-4",             // zone + instrument tune
    volume: "-13", pan: "-20",                                     // −6 −3 −4; (−20 + 10) × 2
    offset: "12", end: "3989",                                     // end: the last frame played
    loop_mode: "loop_continuous", loop_start: "100", loop_end: "2099",
    ampeg_attack: "10", ampeg_vel2attack: "-9.355081", ampeg_release: "0.28106",   // 10 s × (v/127)⁴
    amp_veltrack: "50",
  });
  assert.equal(main.offset, -12, "Transpose moves zones and pitch: the incoming note");
  assert.equal(main.group, 0);
  assert.equal(rr1.op.seq_length, "2");
  assert.equal(rr1.op.seq_position, "1");
  assert.equal(rr2.op.seq_position, "2");
  assert.equal(rr1.op.loop_mode, "loop_sustain", "play to end on release");
  assert.equal(rr1.op.loop_type, "alternate");
  assert.equal(rr2.op.sample, "/exs/Kit/Audio/Piano/Piano C3 2.wav", "the full name, not the header's cut one");
  assert.equal(rr2.op.end, undefined, "an end at the sample's length is no end");
  assert.equal(rr2.op.loop_mode, "no_loop");
  assert.equal(rel.op.trigger, "release");
  assert.equal(rel.op.pitch_keytrack, "0");
  assert.equal(rel.op.sample, "/exs/Kit/Audio/Click.wav", "another extension when the name is not there");
  assert.deepEqual([soft.op.lokey, soft.op.hikey, soft.op.lovel, soft.op.hivel], ["40", "50", "1", "64"],
    "the group's ranges limit the zone's");
  assert.deepEqual([sw.op.sw_last, sw.op.sw_label], ["24", "Legato"]);
  assert.deepEqual([hat.op.group, hat.op.off_by], ["3", "3"]);
  assert.equal(hat.op.loop_mode, "one_shot");
  assert.equal(hat.op.direction, "reverse");
  assert.equal(hat.op.ampeg_release, "1.033035", "a group's offset adds to the envelope's time");
  assert.equal(lost.op.sample, "Gone.wav", "a sample not found keeps its name, for the report");
  assert.deepEqual(got.missing, { Lost: 1 });
  assert.equal(got.notes["instruments with their filter on (EXS24 filters are not converted)"], 1);
  assert.equal(got.notes["modulation-matrix routings to pitch"], 1);
  assert.equal(got.notes["groups selected by pitch bend"], 1);
  assert.equal(got.notes["loop crossfades"], 1);
});

test("exs24: the recorded folder breaks a tie between samples of one name", () => {
  lay(library());
  const pick = (folder) => py.runPython(`
import exs24
s = exs24.Sample(); s.file, s.folder = 'Piano C3.wav', ${JSON.stringify(folder)}
exs24.SampleIndex('/exs/Kit').find(s)`);
  assert.equal(pick("/Volumes/Kit/Audio/Piano"), "/exs/Kit/Audio/Piano/Piano C3.wav");
  assert.equal(pick("/Users/y/Other"), "/exs/Kit/Other/Piano C3.wav");
  assert.equal(pick(""), "/exs/Kit/Audio/Piano/Piano C3.wav", "no folder: the first in path order");
});

test("sfz2sf2 --exs --tsar: a folder of EXS24 instruments → one archive, round robins as turns", async () => {
  const made = runConverter(py, {
    script: SFZ2SF2_SOURCE, argv: sfzArgv("/exs/Kit", "/out.tsar", "/out.json", "Kit", "Kit", { exs: true }),
    inputs: library(), output: "/out.json", onLog: quiet,
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => {
      const bytes = p.FS.readFile(part.file);
      p.FS.unlink(part.file);
      return { ...part, bytes };
    }),
  });
  assert.equal(made.length, 1);
  const arc = await openTsar(made[0].bytes);
  assert.equal(arc.source, "Kit");
  assert.equal(arc.info.ISFT, "sfz2sf2 3 exs24");
  assert.match(arc.notes, /Free to use/, "the read-me travels");
  // one program per key switch, the zones of no switch in each (as SFZ's)
  assert.deepEqual(arc.programs.map((p) => p.name), ["Instruments/Fixture (Legato)"]);
  assert.match(arc.info.ICMT, /regions whose sample is missing/);
  assert.match(arc.info.ICMT, /EXS24 filters are not converted/);
  const bank = await programBank(arc, 0);
  assert.ok(bank.ixmp.some((e) => e.mode === 1), "the round robin takes turns (Ixmp mode 1)");
});

test("sfz2sf2 --exs: no sample anywhere in the folder — one line naming where they were", () => {
  const files = [{ path: "/exs2/Lib/a.exs", bytes: exs({ zones: [{ sample: 0 }], samples: [SAMPLES[3]] }) },
    { path: "/exs2/Lib/b.exs", bytes: new TextEncoder().encode("not an instrument") }];
  assert.throws(() => runConverter(py, {
    script: SFZ2SF2_SOURCE, argv: sfzArgv("/exs2/Lib", "/o.tsar", "/o.json", "Lib", "Lib", { exs: true }),
    inputs: files, output: "/o.json", onLog: quiet, cleanup: ["/o.tsar"],
  }), (err) => err.message === "error: samples not in the folder: Lost", err => err.message);
});
