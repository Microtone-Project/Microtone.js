// What an import makes of an archive's controllers (src/doc/tsarcontrol.js,
// tsarBank's `controllers`, TAUD_SOUND_ARCHIVE.md §9.7, item 422): the sounds a
// pedal, the wheel or aftertouch brings in become layers with conditions, what
// a note's end sounds under the pedal goes to its release instrument, what a
// controller's move sounds is struck by it, and what a controller moves —
// SoundFont modulators, SFZ *_onccN, an EXS24 LFO by the wheel — becomes a
// route. Each is played: the archive built by the converters as the app runs
// them, imported, saved, loaded back, and sounded by the engine.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS, loadConverterRuntime, runConverter, sfzJob,
} from "../../src/convert/convert-core.js";
import { openTsar, readProgram } from "../../core/format/tsar.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { tsarBank } from "../../src/doc/tsarbank.js";
import { controllerProgram } from "../../src/doc/tsarcontrol.js";
import { Document } from "../../src/doc/document.js";
import { planImport, applyPlan } from "../../src/doc/bankmerge.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { EffectOp } from "../../core/engine/tables.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import * as M from "../../core/format/inst-mod-section.js";
import { wav } from "../fixtures/sfz.js";
import { exs } from "../fixtures/exs24.js";

setSamplingRate(32000);
const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const { OP_HASH, OP_BANG } = EffectOp;
const ROW = 6 * 640;
const UP = { source: M.CTL_SUSTAIN, lo: 0, hi: 63 }, DOWN = { source: M.CTL_SUSTAIN, lo: 64, hi: 127 };
const noise = (n, seed) => { let s = seed >>> 0; return Array.from({ length: n }, () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return ((s >>> 16) & 0x3fff) - 8192; }); };

/** The archive the app makes of a folder of files (path → bytes). */
async function archive(name, files, exsFolder = false) {
  const inputs = Object.entries(files).map(([p, bytes]) => ({ path: `/lib/${name}/${p}`, bytes }));
  const bytes = runConverter(py, {
    ...sfzJob(`/lib/${name}`, "/out.tsar", "/out.json", name, name, exsFolder ? { exs: true } : undefined), inputs, output: "/out.json",
    onLog: () => {},
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => {
      const b = p.FS.readFile(part.file); p.FS.unlink(part.file); return b;
    })[0],
  });
  return openTsar(bytes);
}
const sfz = (name, body, samples = ["a", "b", "c", "d", "e"]) => archive(name, {
  "P.sfz": new TextEncoder().encode(body.replaceAll(/sample=(\w)\b/g, "sample=$1.wav")),
  ...Object.fromEntries(samples.map((n, k) => [`${n}.wav`, wav([noise(6000 + k, 20 + k)], { rate: 32000 })])),
});

/** Program 0 in a project of its own, saved and loaded back: {doc, root}. */
async function imported(arc, opts = {}) {
  const { doc: bank, roots } = await tsarBank(arc, [0], { bpm: 125, controllers: true, ...opts });
  const doc = new Document(parseTaud(await readFile(root + "assets/demo_projects/Eighth.taud")));
  const plan = planImport(doc, bank, roots);
  assert.equal(plan.error, undefined);
  applyPlan(doc, plan);
  return { doc: new Document(parseTaud(doc.toBytes())), root: plan.slotMap.get(roots[0]) };
}

/** Lane 0 of a new engine playing `rows` ([[row, note, op, arg]]) on the
 *  instrument, at `samples` in: what sounds, as [slot, the sample's name]. */
function play({ doc, root: slot }, rows, samples, vol = 0x30) {
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc.toRenderable(0), 0);
  eng.setCellFormat(false);
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  for (const [row, note, op = 0, arg = 0] of rows) {
    pat.set([note & 0xff, note >> 8, note >= 0x20 ? slot : 0, note >= 0x20 ? vol : 0xc0, 0xc0, op, arg & 0xff, arg >> 8], row * 8);
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(128).fill(0xff);
  for (let c = 0; c < 64; c++) cue[2 * c + 1] = 0x7f;
  cue[0] = 0; cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  for (let n = 0; n < samples; n += TRACKER_CHUNK) eng.renderChunk(0, buf);
  const ts = eng.playheads[0].trackerState, names = new Map(doc.sampleList().map((e) => [e.ptr, e.name]));
  const voices = [ts.voices[0], ...ts.backgroundVoices].filter((v) => v.active);
  return { eng, voices, names: voices.map((v) => names.get(v.activeSamplePtr)) };
}
const items = ({ doc }) => new Map(doc.usedInstrumentSlots().map((s) => [doc.instrumentName(s), doc.instModItems(s)]).filter(([, l]) => l.length));

const PIANO = `<control> set_cc1=10
<group> pitch_keycenter=60
<region> sample=a hicc64=63 lokey=0 hikey=63
<region> sample=c lokey=64 hikey=127
<region> sample=d trigger=release
<region> sample=b locc64=64 lokey=0 hikey=63
<region> sample=e trigger=release locc64=64 rt_decay=6
`;

test("a pedal's own samples: the pedal picks them, on the note's own row; at rest the instrument is what it was", async () => {
  const p = await imported(await sfz("Pedal", PIANO));
  const at = (note, op, arg) => play(p, [[0, note, op, arg]], 640).names;
  assert.deepEqual(at(0x5000), ["a"]);
  assert.deepEqual(at(0x5000, OP_HASH, 0xff3f), ["a"]);
  assert.deepEqual(at(0x5000, OP_HASH, 0xff40), ["b"]);
  // a region with no pedal condition of its own sounds under either
  assert.deepEqual(at(0x5800), ["c"]);
  assert.deepEqual(at(0x5800, OP_HASH, 0xff7f), ["c"]);
  // the conditions name what they are of, and cover only their zones
  const its = items(p);
  const cond = (i) => [i.source, i.lo, i.hi, i.noteLo, i.noteHi];
  const below = 0x5000 + Math.round((3.5 * 4096) / 12);
  const pedalUp = [...its].find(([n]) => n === "P")[1].filter((i) => i.kind === M.MOD_CONDITION);
  assert.equal(pedalUp.length, 1);
  assert.deepEqual(cond(pedalUp[0]).slice(0, 3), [UP.source, UP.lo, UP.hi]);
  assert.ok(Math.abs(pedalUp[0].noteHi - below) <= 2 && pedalUp[0].noteLo <= 0x20, `${pedalUp[0].noteLo}…${pedalUp[0].noteHi}`);
  assert.deepEqual(cond(its.get("P (CC 64 64\u2026127)")[0]), [DOWN.source, DOWN.lo, DOWN.hi, 0, 0xffff]);
  // …and it is one instrument to a person: its layers are sub-instruments
  assert.equal(p.doc.usedInstrumentSlots().filter((s) => s < 256 && p.doc.instrumentName(s) === "P").length, 1);
  assert.ok(p.doc.instruments[p.root].metaLayers.length === 2);
  // Without `controllers` it is the program at rest, as it always was
  const plain = await imported(await sfz("Pedal", PIANO), { controllers: false });
  assert.equal(plain.doc.instModsPayload(), null);
  assert.equal(plain.doc.instruments[plain.root].isMeta, false);
  assert.deepEqual(play(plain, [[0, 0x5000, OP_HASH, 0xff7f]], 640).names, ["a"]);
});

test("a release under the pedal: with the key-off the rest's, held by the pedal its own", async () => {
  const p = await imported(await sfz("Pedal", PIANO));
  const rel = (rows, n) => play(p, rows, n).names.filter((s) => s === "d" || s === "e").sort();
  assert.deepEqual(rel([[0, 0x5000], [1, 1]], ROW + 640), ["d"]);
  // the pedal still down holds the note: nothing is let go
  assert.deepEqual(rel([[0, 0x5000, OP_HASH, 0xff7f], [1, 1]], ROW * 2), []);
});

test("the pedal's own noise, and aftertouch's layer: struck by the move, and by the value", async () => {
  const p = await imported(await sfz("Noise", `<group> pitch_keycenter=60
<region> sample=a hikey=127
<region> sample=e on_locc64=64 on_hicc64=127 pitch_keycenter=48
<region> sample=b lochanaft=100
<region> sample=c locc21=64
<region> sample=d on_locc21=1 on_hicc21=127
`));
  assert.deepEqual(play(p, [[0, 0x5000]], 640).names, ["a"]);
  const moved = play(p, [[0, 0x5000], [1, 0, OP_HASH, 0xff60]], ROW + 640);
  assert.deepEqual(moved.names, ["a", "e"]);
  assert.equal(moved.voices[1].noteVal, 0x4000, "at the pitch it is recorded at");
  assert.deepEqual(play(p, [[0, 0x5000, OP_BANG, 0xff70]], 640).names.sort(), ["a", "b"]);
  // CC 21 is no command's to set: its layers are left out
  assert.ok(!p.doc.sampleList().some((e) => e.name === "c" || e.name === "d"));
});

test("SFZ *_onccN on the controllers a command sets become routes from where set_ccN rests them", async () => {
  const p = await imported(await sfz("Routes", `<control> set_cc1=127 set_cc2=20
<region> sample=a pitch_keycenter=60 volume_oncc2=12 gain_cc1=-6 pan_oncc4=-50 tune_oncc4=100 cutoff=2000 fil_type=lpf_2p
 cutoff_oncc1=2400 cutoff_chanaft=1200 amplitude_oncc1=100 pitchlfo_freq=5 pitchlfo_depthcc2=30 volume_oncc21=9
 lfo01_freq=6 lfo01_pitch_oncc4=40 volume_curvecc2=2
`));
  const got = [...items(p).values()][0].map((i) => [i.kind, i.source, i.amount, i.rest, i.curve, i.param]);
  const { CURVE_REVERSED: R } = M;
  for (const want of [
    [M.MOD_VOLUME, M.CTL_BREATH, 120, 20, R, 0], [M.MOD_VOLUME, M.CTL_MODULATION, -60, 127, 0, 0],
    [M.MOD_PAN, M.CTL_FOOT, -250, 0, 0, 0], [M.MOD_PITCH, M.CTL_FOOT, 100, 0, 0, 0],
    [M.MOD_CUTOFF, M.CTL_MODULATION, 2400, 127, 0, 0], [M.MOD_CUTOFF, M.CTL_AFTERTOUCH, 1200, 0, 0, 0],
    [M.MOD_GAIN, M.CTL_MODULATION, 1000, 127, 0, 0],
    [M.MOD_VIBRATO, M.CTL_BREATH, 30, 20, 0, 5 * 256], [M.MOD_VIBRATO, M.CTL_FOOT, 40, 0, 0, 6 * 256],
  ]) assert.ok(got.some((g) => JSON.stringify(g) === JSON.stringify(want)), `${want} in ${JSON.stringify(got)}`);
  assert.equal(got.length, 9, "and nothing of CC 21");
  // a single instrument with no layer to it stays a single instrument
  assert.equal(p.doc.instruments[p.root].isMeta, false);
  const quiet = play(p, [[0, 0x5000, OP_HASH, 0x00ff]], 640).voices[0], full = play(p, [[0, 0x5000]], 640).voices[0];
  assert.ok(full.currentMixVolume > 0 && quiet.currentMixVolume < 1e-9, "amplitude_oncc1 with the wheel at 0");
});

test("EXS24: a group the pedal switches, and the wheel's vibrato", async () => {
  const LFO1 = -12, PITCH = 6, WHEEL = 1;
  const arc = await archive("X", {
    "P.exs": exs({
      name: "P", groups: [{ name: "up", enableBy: 3, cc: 64, ccLo: 0, ccHi: 63 }, { name: "down", enableBy: 3, cc: 64, ccLo: 64, ccHi: 127 }],
      zones: [{ name: "u", key: 60, group: 0, sample: 0 }, { name: "d", key: 60, group: 1, sample: 1 }],
      samples: [{ name: "a.wav", file: "a.wav", frames: 6000, rate: 32000 }, { name: "b.wav", file: "b.wav", frames: 6001, rate: 32000 }],
      params: { 0x3d: 99, 0xad: PITCH, 0xae: LFO1, 0xaf: WHEEL, 0xb0: 0, 0xb1: 100 },
    }),
    "a.wav": wav([noise(6000, 1)], { rate: 32000 }), "b.wav": wav([noise(6001, 2)], { rate: 32000 }),
  }, true);
  const p = await imported(arc);
  assert.deepEqual(play(p, [[0, 0x5000]], 640).names, ["a"]);
  assert.deepEqual(play(p, [[0, 0x5000, OP_HASH, 0xff7f]], 640).names, ["b"]);
  for (const l of items(p).values()) {
    const v = l.filter((i) => i.kind === M.MOD_VIBRATO).map((i) => [i.source, i.amount, i.param]);
    assert.deepEqual(v, [[M.CTL_MODULATION, 120, Math.round(5.15 * 256)]]);
  }
});

test("SoundFont: the wheel and aftertouch move the vibrato as §8.4's default modulators say, in every program", async () => {
  const arc = await openTsar(gunzipSync(await readFile(root + "assets/GeneralUser-GS.tsar.gz")));
  let vib = 0;
  for (const p of arc.programs) {
    const out = controllerProgram(await readProgram(arc, p.index));
    const sec = out.sections.find((s) => s.fourcc === M.IMOD_FOURCC);
    for (const { items: l } of sec ? M.parseInstModSection(sec.payload).values() : []) {
      assert.ok(l.every((i) => i.kind !== M.MOD_CONDITION), p.name);
      if (l.some((i) => i.kind === M.MOD_VIBRATO && i.source === M.CTL_MODULATION && i.amount > 0 && i.param > 0)) vib++;
    }
    assert.deepEqual(out.records.map((r) => r.slot), (await readProgram(arc, p.index)).records.map((r) => r.slot), `${p.name}: no slot moves`);
  }
  assert.ok(vib >= arc.programs.length * 0.9, `${vib} of ${arc.programs.length}`);
  const violin = arc.programs.find((q) => q.bank === 0 && q.program === 40);
  const { doc: bank, roots } = await tsarBank(arc, [violin.index], { bpm: 125, controllers: true });
  const doc = new Document(parseTaud(await readFile(root + "assets/demo_projects/Eighth.taud")));
  const plan = planImport(doc, bank, roots);
  applyPlan(doc, plan);
  const p = { doc, root: plan.slotMap.get(roots[0]) };
  const swing = (arg) => {
    const { eng } = play(p, [[0, 0x5000, OP_HASH, arg]], 0);
    const buf = new Uint8Array(TRACKER_CHUNK * 2), x = [];
    for (let n = 0; n < 32000; n += TRACKER_CHUNK) { eng.renderChunk(0, buf); x.push(eng.playheads[0].trackerState.voices[0].renderPitch); }
    return ((Math.max(...x) - Math.min(...x)) * 1200) / 4096;
  };
  assert.ok(swing(0x7fff) > swing(0x00ff) + 20, `${swing(0x00ff)} → ${swing(0x7fff)} cents`);
});
