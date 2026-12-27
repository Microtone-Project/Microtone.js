// What a soundfont's note does once its key is let go (midi2taud.py _release_leg and
// _zone_fadeout; TAUD_CONVERSION_NOTES.md §7.5): a sound that holds has the SoundFont's
// release, so many dB a second, in its volume envelope; one still falling has the
// volume fadeout, from wherever it has got to. Heard in the engine, and the same
// through a sound archive at any tempo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  loadConverterRuntime, runConverter, CONVERTER_SOURCES, SF2BANK_SOURCE, SF2TSAR_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS, tsarArgv,
} from "../../src/convert/convert-core.js";
import { parseTaud, parseIxmpSection } from "../../core/format/taud-parse.js";
import { parsePatchesBlob } from "../../core/engine/inst.js";
import { openTsar, programBank, programAt } from "../../core/format/tsar.js";
import { minifyTsar } from "../../core/format/tsar-minify.js";
import { releaseFadeSeconds, releasesToFades } from "../../core/format/minify-envelopes.js";
import { SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { MINIFLOAT_LUT } from "../../core/engine/minifloat.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const sf2 = makeStereoSf2({ releases: true, level: 30000 });
const quiet = () => {};
const LETGO = 4, FALLING = 5, KEYED = 6;

/** One note of `program`, `beats` long at 120 BPM, and four seconds after it. */
function midi(program, key, beats) {
  const vl = (n) => { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; };
  const t = [0, 0xc0, program, 0, 0x90, key, 127, ...vl(beats * 480), 0x80, key, 0, ...vl(8 * 480), 0xff, 0x2f, 0];
  return Uint8Array.from([..."MThd"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 6, 0, 0, 0, 1, 480 >> 8, 480 & 255],
    [..."MTrk"].map((c) => c.charCodeAt(0)), [0, 0, t.length >> 8, t.length & 255], t));
}
const convert = (program, key, beats, argv = []) => parseTaud(runConverter(py, {
  script: "midi2taud.py", argv: ["/in.mid", "/sf.sf2", "/out.taud", ...argv],
  inputs: [{ path: "/in.mid", bytes: midi(program, key, beats) }, { path: "/sf.sf2", bytes: sf2 }], output: "/out.taud", onLog: quiet,
}));
const record = (bank, slot = 1) => bank.sampleInstImage.subarray(SAMPLEBIN_SIZE + slot * 256, SAMPLEBIN_SIZE + slot * 256 + 256);
const fadeOf = (r) => r[172] | ((r[173] & 0x0f) << 8);
const nnaOf = (r) => (r[186] & 3) | ((r[186] >> 5) & 1) << 2;
/** A record's volume envelope as a patch's block. */
const volBlock = (r) => Uint8Array.from([r[15], r[16], r[189], r[190], ...r.subarray(21, 71)]);

/** The level in dB of the 40 ms from `t` seconds on, the render's own scale. */
function listen(doc) {
  const engine = new TaudEngine();
  loadIntoEngine(engine, doc, 0);
  const { f32 } = renderSong(engine, 4);              // 48 kHz, left and right in turns
  return (t) => {
    const a = 2 * Math.round(t * 48000), n = 2 * 1920;
    let e = 0;
    for (let i = a; i < a + n; i++) e += (f32[i] ?? 0) ** 2;
    return 10 * Math.log10(e / n + 1e-12);
  };
}

test("a sound that holds is let go as the SoundFont says: evenly in dB, 100 dB in its release time", () => {
  const doc = convert(LETGO, 48, 2);                 // 1 s held, a release of 1 s
  const r = record(doc);
  assert.equal(nnaOf(r), 4, "New Note Action: Release");
  const at = listen(doc), held = at(0.8);
  for (const s of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3]) {
    const want = -100 * (s + 0.02);                  // the middle of the window
    assert.ok(Math.abs(at(1 + s) - held - want) < 2.5, `${s} s on: ${(at(1 + s) - held).toFixed(1)} dB, ${want.toFixed(1)} in the SoundFont`);
  }
  assert.ok(at(1.7) - held < -60, "and then it is over");
});

test("a sound still falling when it is let go fades from where it is, never from its sustain level", () => {
  for (const program of [FALLING, LETGO]) {          // alone, and as a patch beside one that holds
    const doc = convert(program, 72, 2);
    const at = listen(doc), before = at(0.94);
    assert.ok(Math.abs(at(1) - before) < 4, `no step down at the key-off (${(at(1) - before).toFixed(1)} dB)`);
    assert.ok(at(1.2) > before - 14, "still sounding a fifth of a second on");
    assert.ok(at(1.5) < before - 45, "over once the SoundFont's release has fallen 20 dB");
  }
  const doc = convert(FALLING, 72, 2), r = record(doc);
  // 1024 ÷ stored ticks of 2.5 ÷ BPM seconds
  assert.equal(fadeOf(r), Math.round(1024 * 2.5 / (doc.songs[0].bpm * 0.2 * 2)), "a fifth of the release time");
  assert.equal(r[189] & 0x20, 0, "no sustain for a key-off to jump to");
  assert.equal(nnaOf(r), 4);
});

test("a decay falls evenly in dB between its nodes, after a hold that does not slope", () => {
  const at = listen(convert(FALLING, 72, 4)), start = at(0.02);
  for (const s of [0.2, 0.4, 0.6, 0.8, 1, 1.2]) {
    const want = -25 * s;                            // 100 dB in 4 s
    assert.ok(Math.abs(at(0.02 + s) - start - want) < 1.5, `${s} s in: ${(at(0.02 + s) - start).toFixed(1)} dB, ${want} in the SoundFont`);
  }
  const keyed = listen(convert(KEYED, 36, 4));       // held 0.1 s at key 60, 0.4 two octaves down
  assert.ok(Math.abs(keyed(0.34) - keyed(0.05)) < 1, "level all through the hold");
});

test("an envelope's hold and decay go by the key (SF2 generators 39 and 40)", () => {
  for (const [key, hold, decay] of [[36, 0.4, 4], [48, 0.2, 2], [60, 0.1, 1]]) {
    const at = listen(convert(KEYED, key, 4)), t = hold + decay * 0.2;   // 20 dB down
    const got = at(t - 0.02) - at(0);
    assert.ok(Math.abs(got + 20) < 3.5, `key ${key}: ${got.toFixed(1)} dB after ${t.toFixed(2)} s`);
  }
});

test("--fadeout is the release, for every sound", () => {
  const r = record(convert(LETGO, 48, 2, ["--fadeout", "77"]));
  assert.equal(fadeOf(r), 77);
  assert.equal(releaseFadeSeconds(volBlock(r)), null, "and nothing of it is left in the envelope");
});

test("the fade that stands for an envelope's release: the time it falls 20 dB, the same in both languages", () => {
  const doc = convert(LETGO, 48, 2);
  const block = volBlock(record(doc));
  const sec = releaseFadeSeconds(block);
  assert.ok(Math.abs(sec - 0.2) < 0.02, `a release of 1 s: ${sec} s`);
  const nodes = [];
  for (let k = 0; k < 25; k++) nodes.push([block[4 + 2 * k], block[5 + 2 * k]]);
  const python = py.runPython(`
import sys; sys.path.insert(0, "/converters")
from samplefit import release_fade_seconds
release_fade_seconds(${JSON.stringify(nodes)}, ${block[2] | (block[3] << 8)})`);
  assert.equal(python, sec);
  const total = nodes.slice((block[2] & 31)).reduce((t, [, d]) => t + MINIFLOAT_LUT[d], 0);
  assert.ok(total > 0.4 && total < 0.7, `down to nothing in ${total} s`);
});

test("releases made fades (Motif's `fadeout` and `min_fadeout`): each voice's own, its envelope then holding", () => {
  const doc = convert(LETGO, 48, 2);
  const rec = Uint8Array.from(record(doc)), before = fadeOf(rec);
  const zones = parseIxmpSection(doc.projSections.find((q) => q.fourcc === "Ixmp").payload).flatMap((e) => parsePatchesBlob(e.blob));
  const step = (sec) => Math.round(2560 / (sec * doc.songs[0].bpm));
  releasesToFades(rec, zones, doc.songs[0].bpm);
  assert.equal(releaseFadeSeconds(volBlock(rec)), null);
  for (const z of zones.filter((q) => q.volEnv)) assert.equal(z.volEnv[z.volEnvSustain & 31].offset === 0 || !(z.volEnvSustain & 0x20), true);
  const fades = [fadeOf(rec), ...zones.map((z) => (z.hasExtra ? z.fadeoutStep : fadeOf(rec)))];
  assert.ok(fades.some((f) => Math.abs(f - step(0.2)) <= 3), `the sound that holds, 20 dB in 0.2 s: ${fades}`);
  assert.ok(fades.some((f) => f === step(0.4)), `the one that falls keeps its own (${fades}; the record had ${before})`);
});

test("a loop midi2taud makes has an envelope of its own, so its release is a fade", () => {
  const r = record(convert(1, 60, 2));               // "oneshot": 80000 frames, no loop, a release of 1 ms
  assert.equal(r[189] & 0x20, 0);
  assert.ok(fadeOf(r) > 0, "a note that nothing would end");
});

test("through an archive: the same instrument at any tempo, and minified a long sample's release is a fade with its time", async () => {
  const archive = await openTsar(runConverter(py, {
    script: SF2TSAR_SOURCE, argv: tsarArgv("/sf.sf2", "/out.tsar", "R.sf2"),
    inputs: [{ path: "/sf.sf2", bytes: sf2 }], output: "/out.tsar", onLog: quiet, cleanup: ["/out.tsar.taud.sf2.tmp"],
  }));
  for (const bpm of [125, 90, 250]) {
    for (const program of [LETGO, FALLING, KEYED]) {
      const want = parseTaud(runConverter(py, {
        script: SF2BANK_SOURCE, argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", String(bpm), "--stereo"],
        inputs: [{ path: "/in.sf2", bytes: sf2 }, { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify([[0, program]])) }],
        output: "/out.tsii", onLog: quiet,
      }));
      const got = await programBank(archive, programAt(archive, 0, program).index, { bpm });
      assert.deepEqual(record(got), record(want), `program ${program} at ${bpm} BPM: the record`);
      const ixmp = (b) => b.projSections.filter((s) => s.fourcc === "Ixmp").map((s) => [...s.payload]);
      assert.deepEqual(ixmp(got), ixmp(want), "and its patches");
    }
  }
  const mini = await openTsar(new Uint8Array(await (await minifyTsar(archive)).blob.arrayBuffer()));
  for (const bpm of [125, 90]) {
    const [a, b] = [await programBank(archive, 1, { bpm }), await programBank(mini, 1, { bpm })];
    assert.ok(fadeOf(record(a)) > 0, "the import's own loop: its release is a fade");
    assert.deepEqual(record(b).subarray(15), record(a).subarray(15), "a minified archive says the same");
  }
  const short = await programBank(mini, programAt(mini, 0, LETGO).index, { bpm: 125 });
  const ixmp = parseIxmpSection(short.projSections.find((q) => q.fourcc === "Ixmp").payload);
  const blocks = [volBlock(record(short)), ...ixmp.flatMap((e) => parsePatchesBlob(e.blob)).filter((q) => q.volEnv !== null)
    .map((q) => Uint8Array.from([q.volEnvLoop & 255, q.volEnvLoop >> 8, q.volEnvSustain & 255, q.volEnvSustain >> 8, ...q.volEnv.flatMap((n) => [n.value, n.offset])]))];
  assert.equal(blocks.filter((b) => releaseFadeSeconds(b) !== null).length, 1, "a short sample's release stays in its envelope");
});
