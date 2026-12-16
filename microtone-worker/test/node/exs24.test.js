// exs24.py — Logic's EXS24 / Sampler instruments (.exs) read into their own
// model — and exs2tsar.py, which compiles that model into a Taud Sound
// Archive (the File view's Add EXS folder…), run under Pyodide as the app
// runs them, on instruments test/fixtures/exs24.js writes byte by byte: both
// byte orders, the parameter tables, what a zone, its group and the
// instrument's parameters become in the archive's zones (seconds, cents,
// centibels: nothing of SFZ or SoundFont 2 between), the samples found by
// name where the instrument's own paths lead nowhere, and the archive.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS, loadConverterRuntime, runConverter, sfzJob,
} from "../../src/convert/convert-core.js";
import {
  openTsar, programBank, readProgram, parseSourceZones, parseControlLayers,
  TSAR_CTL_NOTE, TSAR_CTL_RELEASE, TSAR_CTL_SRC_CC,
} from "../../core/format/tsar.js";
import { parseLoopsSection } from "../../core/format/loops-section.js";
import { exs } from "../fixtures/exs24.js";
import { wav } from "../fixtures/sfz.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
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
    loopStart: 10, loopEnd: 3000, loopDir: 2, loopXfade: 5 },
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
  0x5a: -30, 0x52: 64, 0x53: 127, 0x38: 0, 0x54: 0, 0x51: 127, 0x55: 52,   // velocity, envelope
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

// The model exs24 reads, and what exs2tsar compiles of it: per program (an
// articulation), its zones' physical fields, its turns, its release
// instrument; the report's notes and the folders of the samples not found.
py.runPython(`
import json
def exs_model(path):
    import exs24
    x = exs24.read_exs(open(path, 'rb').read())
    pick = lambda o: {k: getattr(o, k) for k in o.__slots__ if k != 'raw'}
    return json.dumps(dict(name=x.name, zones=[pick(z) for z in x.zones],
                           groups=[pick(g) for g in x.groups], samples=[pick(s) for s in x.samples],
                           params={hex(k): v for k, v in sorted(x.params.items())}))

def exs_zones(path, under):
    import tsar_common, exs24, exs2tsar
    exs2tsar.missing.clear()
    bank, gone = tsar_common.Bank(), tsar_common.Unsupported()
    x = exs24.read_exs(open(path, 'rb').read())
    ps = exs2tsar.instrument_presets(x, 'Fixture', exs24.SampleIndex(under), {}, bank, gone)
    def zd(z):
        return dict(sample=z.sample.name, keys=[z.keylo, z.keyhi], vels=[z.vello, z.velhi],
                    root=z.rootkey, cents=z.tune_cents, scale=z.scale, pan=z.pan, modes=z.modes,
                    loop=[z.loop_abs_start, z.loop_abs_end], window=[z.a_start, z.a_end],
                    reversed=z.sample.reverse, xfade=z.xfade, atten=z.atten_cb, curve=list(z.curve),
                    attack=z.env_attack, release=z.env_release, vib=[z.vib_cents, z.vib_hz],
                    cutoff=z.filter_fc, excl=z.excl_class, src=len(z.src.data))
    return json.dumps(dict(
        programs=[dict(name=p.name, zones=[zd(z) for z in p.zones], mode=p.mode,
                       alts=[[zd(z) for z in q.zones] for q in p.alts if q is not None],
                       rel=None if p.rel is None else [zd(z) for z in p.rel.zones]) for p in ps],
        notes=gone.notes, missing=exs2tsar.missing))
`);
const modelOf = (path) => JSON.parse(py.globals.get("exs_model")(path));
const zonesOf = (path, under) => JSON.parse(py.globals.get("exs_zones")(path, under));

const library = () => [
  { path: "/exs/Kit/Instruments/Fixture.exs", bytes: instrument() },
  { path: "/exs/Kit/Audio/Piano/Piano C3.wav", bytes: wav([tone(4000, 0.05)]) },
  { path: "/exs/Kit/Audio/Piano/Piano C3 2.wav", bytes: wav([tone(4000, 0.06)]) },
  // the same name in another folder: the recorded folder wins the tie
  { path: "/exs/Kit/Other/Piano C3.wav", bytes: wav([tone(4000, 0.2)]) },
  { path: "/exs/Kit/Audio/Click.wav", bytes: wav([tone(3000, 0.3)]) },
  { path: "/exs/Kit/README.md", bytes: new TextEncoder().encode("Free to use.\n") },
];

/** The archive the library's job makes of `dir`. */
const archiveOf = (inputs, dir, name = "Kit") => runConverter(py, {
  ...sfzJob(dir, "/out.tsar", "/out.json", name, name, { exs: true }),
  inputs, output: "/out.tsar", onLog: quiet, cleanup: ["/out.json"],
});

test("exs24: the blocks in either byte order, both parameter tables", () => {
  lay([{ path: "/x/le.exs", bytes: instrument(false) }, { path: "/x/be.exs", bytes: instrument(true) }]);
  const le = modelOf("/x/le.exs");
  assert.equal(le.name, "Fixture");
  assert.deepEqual(modelOf("/x/be.exs"), le, "a big-endian file reads the same");
  assert.equal(le.params["0x2d"], -12, "signed, from the byte table");
  assert.equal(le.params["0x16d"], 0, "an id past $FF, from the pair list");
  assert.equal(le.params["0x7"], -4);
  assert.equal(le.zones.length, ZONES.length);
  assert.equal(le.samples[1].file, "Piano C3 2.wav", "the full name, not the header's cut one");
});

test("exs2tsar: a zone, its group and the instrument's parameters as the archive's zones", () => {
  lay(library());
  const got = zonesOf("/exs/Kit/Instruments/Fixture.exs", "/exs/Kit");
  assert.equal(got.programs.length, 1, "one key switch: one articulation");
  const p = got.programs[0];
  assert.equal(p.name, "Fixture (Legato)");
  assert.equal(p.mode, 1, "two round-robin groups: turns");
  const all = [p.zones, ...p.alts].flat();
  const main = all.find((z) => z.sample === "Piano C3" && z.keys[0] === 42);
  // Transpose −12 moves the zones and keeps the pitch: keys 30…60 answer notes 42…72
  assert.deepEqual(main.keys, [42, 72]);
  assert.equal(main.root, 60);
  assert.deepEqual(main.vels, [10, 127]);
  assert.equal(main.cents, 296, "zone + instrument: 3 semitones and −4 cents");
  assert.ok(Math.abs(main.atten - 130) < 1e-9, "−6 −3 −4 dB");
  assert.equal(main.pan, -50, "−20 + 10 of ±100, a full side 500");
  assert.deepEqual(main.window, [12, 3990]);
  assert.equal(main.modes, 1);
  assert.deepEqual(main.loop, [100, 2100]);
  assert.deepEqual(main.xfade, [Math.round(0.009 * 44100), false], "9 ms, a linear one");
  assert.equal(main.attack, 10, "10 s × (v/127)⁴ (the two attack bytes are one)");
  assert.ok(Math.abs(main.release - 0.2810596432774488 * 5) < 1e-12,
    "Logic's release is the time of a 20 dB fall: five times it for the builder's 100 dB");
  assert.deepEqual([main.vib[0], +main.vib[1].toFixed(5)], [300, 4.83471], "LFO 1 at 25 %: ±300 cents, the default rate");
  assert.ok(Math.abs(main.cutoff - 1200 * Math.log2(137.87919131187385 / 8.176)) < 1e-9,
    "knob 400 → 317.4 Hz × 0.435 (four poles)");
  // Level via Vel −30 (15 dB), the default curve −10: linear in dB along ln(1 + 3x) ÷ ln 4
  const db = (v) => -main.curve[v - 1] / 10;
  assert.ok(Math.abs(db(127)) < 1e-9);
  assert.ok(Math.abs(db(64) - (-15 * (1 - Math.log1p((3 * 64) / 127) / Math.log(4)))) < 1e-9);
  assert.ok(Math.abs(db(1) + 14.76) < 0.1);
  assert.ok(main.src > 84, "its source is the zone's block and its group's");

  const rr = [p.zones, ...p.alts].map((zs) => zs.filter((z) => z.keys[0] === 73).map((z) => z.sample));
  assert.deepEqual(rr, [["Piano C3"], ["Piano C3 2"]], "a round-robin group a turn each");
  const rr1 = all.find((z) => z.keys[0] === 73 && z.sample === "Piano C3");
  assert.equal(rr1.modes, 3, "play to end on release: a loop held until the key lifts");
  assert.equal(rr1.xfade, null, "an alternating loop has no crossfade");
  const rr2 = all.find((z) => z.sample === "Piano C3 2");
  assert.deepEqual(rr2.window, [0, 4000], "an end at the sample's length is the sample's end");
  assert.equal(rr2.modes, 0);
  const soft = all.find((z) => z.root === 48);
  assert.deepEqual([soft.keys, soft.vels], [[52, 62], [1, 64]], "the group's ranges limit the zone's");
  const hat = all.find((z) => z.excl);
  assert.equal(hat.excl, 1, "an exclusive group is a choke class");
  assert.ok(hat.release > 100 && hat.reversed, "one shot, reversed");
  assert.equal(p.rel.length, 1, "the release-trigger group is the release instrument");
  assert.equal(p.rel[0].sample, "Click", "another extension when the name is not there");
  assert.equal(p.rel[0].scale, 0, "Pitch off: no key tracking");
  assert.deepEqual(got.missing, { Lost: 1 });
  assert.equal(got.notes["zones whose sample is missing"], 1);
  assert.equal(got.notes["modulation-matrix routings to pitch"], undefined, "LFO 1 → pitch is converted");
  assert.equal(got.notes["groups selected by pitch bend"], 1);
  assert.equal(got.notes["backward and alternating loops (played forward)"], 1);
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

test("exs2tsar: a folder of EXS24 instruments → one archive, round robins as turns", async () => {
  const arc = await openTsar(new Blob([archiveOf(library(), "/exs/Kit")]));
  assert.equal(arc.source, "Kit");
  assert.equal(arc.info.ISFT, "exs2tsar 3");
  assert.match(arc.notes, /Free to use/, "the read-me travels");
  assert.deepEqual(arc.programs.map((p) => p.name), ["Instruments/Fixture (Legato)"]);
  assert.match(arc.info.ICMT, /zones whose sample is missing/);
  const bank = await programBank(arc, 0);
  assert.ok(bank.ixmp.some((e) => e.mode === 1), "the round robin takes turns (Ixmp mode 1)");
  // each zone keeps the EXS24 zone it was compiled from, its block and its group's (ISrc kind 3)
  const isrc = (await readProgram(arc, 0)).sections.find((x) => x.fourcc === "ISrc");
  const entries = parseSourceZones(isrc.payload);
  const zones = entries.filter((e) => e.slot !== 0).map((e) => e.zone);
  assert.ok(zones.every((z) => z.kind === "exs"));
  const magic = (b, at) => String.fromCharCode(...b.subarray(at + 16, at + 20));
  assert.equal(magic(zones[0].blocks, 0), "TBOS", "the zone's block as the file has it");
  // and the file's own blocks — its instrument and parameter blocks — once, on slot 0 (kind 4)
  const own = entries.filter((e) => e.slot === 0);
  assert.equal(own.length, 1);
  assert.equal(own[0].zone.kind, "exsFile");
  assert.equal(magic(own[0].zone.blocks, 0), "TBOS", "whole blocks, as the file has them");
}); 

test("exs2tsar: no sample anywhere in the folder — one line naming where they were", () => {
  const files = [{ path: "/exs2/Lib/a.exs", bytes: exs({ zones: [{ sample: 0 }], samples: [SAMPLES[3]] }) },
    { path: "/exs2/Lib/b.exs", bytes: new TextEncoder().encode("not an instrument") }];
  assert.throws(() => archiveOf(files, "/exs2/Lib", "Lib"),
    (err) => err.message === "error: samples not in the folder: Lost", (err) => err.message);
});

test("exs2tsar: a zone's loop crossfade becomes the program's ILup entry", async () => {
  // a looped zone with a 40 ms equal-power crossfade, a sustain loop with a linear one of 20 ms
  const zones = [
    { name: "pad", key: 60, lokey: 0, hikey: 59, loop: true, loopPower: true, loopStart: 800, loopEnd: 3000, loopXfade: 40, sample: 0 },
    { name: "hold", key: 72, lokey: 60, hikey: 127, loop: true, loopToEnd: true, loopStart: 500, loopEnd: 3500, loopXfade: 20, sample: 0 },
  ];
  const files = [{ path: "/xf/Lib/Pad.exs", bytes: exs({ name: "Pad", zones, samples: [SAMPLES[0]] }) },
    { path: "/xf/Lib/Piano C3.wav", bytes: wav([tone(4000, 0.05)]) }];
  const arc = await openTsar(new Blob([archiveOf(files, "/xf/Lib", "Lib")]));
  const bank = await programBank(arc, 0);
  const sec = bank.projSections.find((x) => x.fourcc === "ILup");
  assert.ok(sec, "the imported bank carries the ILup section");
  const loops = parseLoopsSection(sec.payload).flatMap((e) => e.loops);
  const want = (ms) => Math.round((ms * 44100) / 1000);   // the fixture's WAV rate
  const pad = loops.find((l) => l.power);
  assert.ok(pad, "the equal-power one");
  assert.equal(pad.xfade, want(40));
  assert.equal(pad.dir, 1);
  assert.equal(pad.phase, 0, "always");
  const hold = loops.find((l) => !l.power);
  assert.equal(hold.xfade, want(20));
  assert.equal(hold.phase, 1, "a sustain loop is held only: the sound plays on past it after the release");
  assert.equal(pad.end - pad.start, 2200);
  assert.equal(hold.end - hold.start, 3000);
});

test("exs2tsar: groups a controller enables away from its rest become controller layers (ICtl), left out of an import", async () => {
  const groups = [
    { name: "Plain" },                                          // 0
    { name: "Pedal down", enableBy: 3, cc: 64, ccLo: 64, ccHi: 127 },   // 1: held off at rest
    { name: "Pedal up", enableBy: 3, cc: 64, ccLo: 0, ccHi: 63 },       // 2: plays at rest
    { name: "Down, let go", enableBy: 3, cc: 64, ccLo: 64, ccHi: 127, release: true },   // 3
  ];
  const plain = [
    { name: "a", key: 60, lokey: 0, hikey: 63, group: 0, sample: 0 },
    { name: "up", key: 60, lokey: 64, hikey: 127, group: 2, sample: 1 },
  ];
  const down = [
    { name: "down", key: 60, group: 1, sample: 2 },
    { name: "down off", key: 60, group: 3, sample: 2 },
  ];
  const samples = [SAMPLES[0], SAMPLES[1], SAMPLES[2]];
  const audio = [{ path: "Piano C3.wav", bytes: wav([tone(4000, 0.05)]) }, { path: "Piano C3 2.wav", bytes: wav([tone(4000, 0.06)]) },
    { path: "Click.wav", bytes: wav([tone(3000, 0.3)]) }];
  const lib = (dir, zones) => [{ path: `${dir}/P.exs`, bytes: exs({ name: "P", zones, groups, samples, params: PARAMS }) },
    ...audio.map((a) => ({ path: `${dir}/${a.path}`, bytes: a.bytes }))];
  const withCtl = await openTsar(new Blob([archiveOf(lib("/ctl/A", [...plain, ...down]), "/ctl/A", "A")]));
  const without = await openTsar(new Blob([archiveOf(lib("/ctl/B", plain), "/ctl/B", "B")]));
  assert.doesNotMatch(withCtl.info.ICMT ?? "", /held off by a controller/, "nothing is left out for it any more");
  assert.equal(withCtl.programs[0].poolSize, without.programs[0].poolSize, "a controller layer costs the program nothing");
  const prog = await readProgram(withCtl, 0);
  const ctl = parseControlLayers(prog.sections.find((s) => s.fourcc === "ICtl").payload);
  assert.deepEqual(ctl.map((e) => [e.owner, e.how, e.conds.map((c) => [c.source, c.trigger, c.number, c.lo, c.hi])]),
    [[1, TSAR_CTL_NOTE, [[TSAR_CTL_SRC_CC, false, 64, 64, 127]]], [1, TSAR_CTL_RELEASE, [[TSAR_CTL_SRC_CC, false, 64, 64, 127]]]]);
  assert.ok(ctl.every((e) => e.slot >= 0x100), "in the auxiliary bin");
  const slots = new Set(prog.records.map((r) => r.slot));
  assert.ok(ctl.every((e) => slots.has(e.slot)), "each layer is a record of the program");
  // its zones keep their source words, as every zone does
  const isrc = parseSourceZones(prog.sections.find((s) => s.fourcc === "ISrc").payload);
  assert.ok(ctl.every((e) => isrc.some((z) => z.slot === e.slot && z.zone?.kind === "exs")));
  // today's import is the program without them, to the byte
  const json = (b) => JSON.stringify(b, (k, v) => (v instanceof Uint8Array ? Array.from(v).join(",") : v));
  assert.equal(json(await programBank(withCtl, 0)), json(await programBank(without, 0)));
});
