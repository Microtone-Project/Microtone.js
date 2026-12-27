// The Taud Sound Archive (assets/TAUD_SOUND_ARCHIVE.md) end to end, under
// Pyodide as the app runs its converters: sf2tsar.py makes an archive of
// test/fixtures/sf2.js's soundfont, core/format/tsar.js reads it, and a
// program imported at a tempo is the bank sf2bank.py builds of that preset at
// that tempo from the .sf2 itself — the archive's promise (§10): its samples
// are kept whole, and the import fits them as a conversion does (§9.4). Then the archive-only sections,
// a MIDI converted through an archive (midi2taud's .tpif + programs, laid over
// src/doc/tsarbank.js's bank), and an SFZ folder's round robins and random
// layers as Ixmp modes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SOUNDFONT_SOURCES, SF2TSAR_SOURCE, TSAR_DOCS,
  loadConverterRuntime, runConverter, tsarArgv, sfzJob, buildArgv, progressOf,
} from "../../src/convert/convert-core.js";
import {
  openTsar, readProgram, readSample, programBank, programBanks, fadeStored, isTsar, programAt, bankParsed,
  splitIxmp, joinIxmp,
  parseGeometry, parseSourceZones, readDocs, TSAR_FLAG_MULTICHANNEL, TSAR_FLAG_DRUM_KIT, TSAR_ONLY_SECTIONS,
  TSAR_LOSS_8BIT, TSAR_LOSS_CHANNELS, TSAR_LOSS_TRUNCATED, parseControlLayers, controlLayerSlots,
  TSAR_CTL_NOTE, TSAR_CTL_RELEASE, TSAR_CTL_MOVE, TSAR_CTL_SRC_CC, TSAR_CTL_SRC_CHANNEL_AT,
} from "../../core/format/tsar.js";
import { gunzipSync } from "node:zlib";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document, combineTpif } from "../../src/doc/document.js";
import { tsarBank, tsarPoolNeed, tsarSelection } from "../../src/doc/tsarbank.js";
import { planReplaceInstrument, replaceInstrumentOp, replaceBudget } from "../../src/doc/replaceinst.js";
import { slotDemand } from "../../src/doc/cleanup.js";
import { planImport, poolFreeBytes } from "../../src/doc/bankmerge.js";
import { importBankOp, setMetaRecordOp } from "../../src/doc/ops.js";
import { UndoStack } from "../../src/doc/undo.js";
import { foldLevels } from "../../src/doc/levelfold.js";
import { SAMPLEINST_SIZE, SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { parsePatchesBlob, patchVibratoInherits, buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { wav } from "../fixtures/sfz.js";
import { normalGain, lowered, octetEighths, nearestOctet } from "../../core/format/sample-gain.js";
import { minifyTsar } from "../../core/format/tsar-minify.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);   // as the worker installs them
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

// Its samples at full scale: an archive stores them as a conversion has them
// (a quieter sample is raised to full scale, §8.1 — "a quiet soundfont" below).
const sf2 = makeStereoSf2({ level: 30000 });
const quiet = () => {};
// Programs with a window the import cannot resample whole (item 419): it is given recipe K's
// loop (minify-loop.js) where a conversion (sf2bank.py → samplefit.py) still synthesizes the old
// seam-matched loop under the ten-second decay. They are the one place the import is NOT a
// conversion's build; "an import of K" below says what it is instead.
const RECIPE_K = new Set(["oneshot"]);

// The soundfont as the library takes it in: one archive, progress as it goes.
const progress = [];
const archive = runConverter(py, {
  script: SF2TSAR_SOURCE, argv: tsarArgv("/sf.sf2", "/out.tsar", "Stereo test.sf2"),
  inputs: [{ path: "/sf.sf2", bytes: sf2 }], output: "/out.tsar",
  onLog: (line) => { const f = progressOf(line); if (f !== null) progress.push(f); },
  cleanup: ["/out.tsar.taud.sf2.tmp"],
});

/** sf2bank.py build of one preset at `bpm`, as Instruments → New… makes it. */
function sf2bank(bank, program, bpm, stereo) {
  return parseTaud(runConverter(py, {
    script: SF2BANK_SOURCE,
    argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", String(bpm), ...(stereo ? ["--stereo"] : [])],
    inputs: [{ path: "/in.sf2", bytes: sf2 },
             { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify([[bank, program]])) }],
    output: "/out.tsii", onLog: quiet,
  }));
}

/** Where two parsed banks differ: image bytes and sections. */
function bankDiff(a, b, { slack = 0 } = {}) {
  const out = [];
  for (let k = 0; k < a.sampleInstImage.length; k++) {
    // `slack`: how far a pool byte may be off (a fold of 8-bit samples) —
    // and then a loop synthesized over those bytes may land elsewhere
    // (a record's loop words, 10–13)
    const d = Math.abs(a.sampleInstImage[k] - b.sampleInstImage[k]);
    if (k >= SAMPLEBIN_SIZE && slack && ((k - SAMPLEBIN_SIZE) & 0xff) >= 10 && ((k - SAMPLEBIN_SIZE) & 0xff) < 14) continue;
    if (d > (k < SAMPLEBIN_SIZE ? slack : 0)) { out.push(`image @${k}`); break; }
  }
  const secs = (x) => new Map(x.projSections.map((s) => [s.fourcc, Buffer.from(s.payload).toString("hex")]));
  const sa = secs(a), sb = secs(b);
  for (const k of new Set([...sa.keys(), ...sb.keys()])) if (sa.get(k) !== sb.get(k)) out.push(`section ${k}`);
  return out;
}

test("sf2tsar: the soundfont as an archive — provenance, a program per preset, samples as 8-bit WAVs", async () => {
  assert.ok(isTsar(archive));
  assert.ok(progress.length >= 2 && progress.at(-1) === 1, `progress ${progress}`);
  assert.ok(progress.every((f, i) => i === 0 || f >= progress[i - 1]), "progress only goes forward");
  const arc = await openTsar(archive);
  assert.equal(arc.version, 3);
  assert.equal(new TextDecoder().decode(archive.subarray(0, 4)), "RF64", "version 3 is an RF64 form (§2)");
  assert.equal(new TextDecoder().decode(archive.subarray(12, 16)), "ds64", "ds64 first (§2.1)");
  assert.equal(arc.end, archive.length, "ds64's RIFF size is the file's");
  assert.equal(arc.refBpm, 125);
  assert.equal(arc.losses, TSAR_LOSS_8BIT, "8 bits of a SoundFont's 16: its one loss (§3.1)");
  const docs = await readDocs(arc);
  assert.deepEqual(docs.map((d) => d.name), TSAR_DOCS, "it carries the format's documents, in order (§4.3)");
  for (const d of docs) {
    assert.equal(gunzipSync(d.gz).toString("utf8"), (await readFile(root + "assets/" + d.name)).toString("utf8"));
  }
  assert.equal(arc.source, "Stereo test.sf2", "the file name it was added as");
  assert.match(arc.info.ISFT, /^sf2tsar /);
  assert.deepEqual(arc.programs.map((p) => [p.bank, p.program, p.name]),
    [[0, 0, "split"], [0, 1, "oneshot"], [0, 2, "panned"], [0, 3, "mono"]]);
  assert.deepEqual(arc.programs.map((p) => (p.flags & TSAR_FLAG_MULTICHANNEL) !== 0), [true, true, true, false],
    "every kind of pair the bank build keeps together is a stereo sample, the hard-panned monos included");
  assert.ok(arc.programs.every((p) => (p.flags & TSAR_FLAG_DRUM_KIT) === 0));
  assert.equal(programAt(arc, 0, 3)?.index, 3);
  assert.equal(programAt(arc, 128, 0), undefined);
  for (const s of arc.samples) {
    const got = await readSample(arc, s.index);
    assert.equal(got.channels, s.channels);
    assert.equal(got.frames, s.frames);
    assert.equal(got.data.length, s.frames * s.channels);
    assert.equal(s.fold, 0xffffffff, "a SoundFont's archive stores no folds (§10)");
  }
  // every program's slot 1, map in ascending order, pool size what its
  // samples take once fitted (here: all of each window it plays, §4.1)
  for (const p of arc.programs) {
    const prog = await readProgram(arc, p.index);
    assert.equal(prog.records[0].slot, 1);
    let end = 0;
    for (const m of prog.map) {
      assert.ok(m.addr >= end, "map entries ascend without overlap");
      const s = arc.samples[m.sample];
      end = m.addr + s.frames * s.channels;
    }
    assert.ok(end > 0);
    const bank = await programBank(arc, p.index, { fold: false });
    const doc = new Document(bank);
    const used = doc.sampleList().reduce((n, e) => n + e.len * (1 + (e.chanPtrs?.length ?? 0)), 0);
    if (RECIPE_K.has(p.name)) assert.ok(used < p.poolSize, `${p.name}: its loop is shorter than the cap the index counts (${used} of ${p.poolSize})`);
    else assert.equal(used, p.poolSize, `${p.name}: the pool size is what it takes`);
    const fourccs = prog.sections.map((s) => s.fourcc);
    const fades = prog.records.some((r) => (r.bytes[172] | ((r.bytes[173] & 0x0f) << 8)) > 0);
    assert.equal(fourccs.includes("IFdt"), fades, `${p.name}: its fades as times, where it has any (sf2-release.test.js)`);
    assert.ok(fourccs.includes("IMid"), `${p.name}: its velocity curves`);
  }
});

test("a program imported at a tempo is sf2bank's build of the preset at that tempo — stereo and folded", async () => {
  const arc = await openTsar(archive);
  for (const bpm of [125, 90]) {
    for (const fold of [false, true]) {
      for (const p of arc.programs) {
        if (RECIPE_K.has(p.name)) continue;
        const got = await programBank(arc, p.index, { bpm, fold });
        const want = sf2bank(p.bank, p.program, bpm, !fold);
        // a conversion mixes a pair to mono from its 16 bits, an 8-bit
        // archive from its 8: a step apart at most (§9.3)
        assert.deepEqual(bankDiff(want, got, { slack: fold ? 1 : 0 }), [], `${p.name} at ${bpm} BPM${fold ? ", folded" : ""}`);
        assert.ok(!got.projSections.some((s) => TSAR_ONLY_SECTIONS.includes(s.fourcc)),
          "the archive-only sections stay behind (§7.3)");
      }
    }
  }
});

test("…except where a conversion folds a sub-tick attack: only that preset, only past the reference tempo's tick", async () => {
  // "mono" has a 15 ms attack: under a tick at 125 BPM (20 ms) it is folded
  // into the note's start, over one at 300 (8.3 ms) a converter keeps it —
  // and the archive, built at 125, keeps the fold (§7.4).
  const arc = await openTsar(archive);
  const differ = [];
  for (const p of arc.programs) {
    if (RECIPE_K.has(p.name)) continue;
    if (bankDiff(sf2bank(p.bank, p.program, 300, true), await programBank(arc, p.index, { bpm: 300 })).length) {
      differ.push(p.name);
    }
  }
  assert.deepEqual(differ, ["mono"]);
});

test("an import of recipe K (item 419): a stereo pair gets one loop for both channels, a fold one for its mix — never a conversion's seam-matched loop", async () => {
  const arc = await openTsar(archive);
  const i = arc.programs.find((p) => p.name === "oneshot").index;
  const logs = [];
  for (const fold of [false, true]) {
    const doc = new Document(await programBank(arc, i, { fold, log: (m) => logs.push(m) }));
    const [e] = doc.sampleList();
    assert.ok(e.len > 0 && e.len <= 65535);
    assert.equal(e.chanPtrs?.length ?? 0, fold ? 0 : 1, fold ? "a fold is mono" : "both channels, laid out as one window");
    const inst = Object.values(doc.instruments).find((x) => x && x.sampleLength === e.len) ?? doc.instruments[1];
    assert.equal(inst.loopMode & 3, 1, "the loop plays forward");
    assert.ok(inst.sampleLoopEnd - inst.sampleLoopStart >= 0.2 * inst.samplingRate, "one long loop");
    assert.ok(doc.loopEntries().length >= 1, "counted: the sound ends as the recording did");
  }
  assert.equal(logs.filter((m) => /onset .* loop of/.test(m)).length, 2, logs.join("; "));
});

test("an archive keeps every sample whole, at its own rate: IGeo says what 16 bits cannot, ISrc keeps the zones", async () => {
  const arc = await openTsar(archive);
  const oneshot = arc.programs.findIndex((p) => p.name === "oneshot");
  const prog = await readProgram(arc, oneshot);
  const s = await readSample(arc, prog.map[0].sample);
  assert.deepEqual([s.frames, s.channels, s.rate], [80000, 2, 32000], "past the cap, and not resampled");
  const geo = parseGeometry(prog.sections.find((x) => x.fourcc === "IGeo").payload);
  assert.equal(geo.get("1:r")?.length, 80000, "the record's own length, whole");
  const zones = parseSourceZones(prog.sections.find((x) => x.fourcc === "ISrc").payload);
  assert.ok(zones.length > 0 && zones.every((z) => z.zone !== null));
  // the 15 ms attack of "mono" is the zone's own generator, whatever a tick is
  const mono = await readProgram(arc, arc.programs.findIndex((p) => p.name === "mono"));
  const mz = parseSourceZones(mono.sections.find((x) => x.fourcc === "ISrc").payload);
  assert.equal(mz.find((z) => z.patch === null).zone.igen.get(34), (-7271) & 0xffff);
  assert.ok(![...mz[0].zone.igen.keys()].includes(53), "sampleID is the archive's map's to say");
});

test("a 16-bit archive imports as its 8-bit one does — and folds a pair exactly as a conversion does", async () => {
  const arc8 = await openTsar(archive);
  const arc16 = await openTsar(runConverter(py, {
    script: SF2TSAR_SOURCE, argv: [...tsarArgv("/sf.sf2", "/o16.tsar", "Stereo test.sf2"), "--16bit"],
    inputs: [{ path: "/sf.sf2", bytes: sf2 }], output: "/o16.tsar", onLog: quiet,
  }));
  for (const x of arc16.samples) assert.equal((await readSample(arc16, x.index)).bits, 16);
  assert.equal(arc16.losses, 0, "kept whole: nothing lost");
  for (const p of arc8.programs) {
    if (RECIPE_K.has(p.name)) continue;      // its loop is made from the samples' own depth: a 16-bit archive's differs, by design
    for (const fold of [false, true]) {
      const got = await programBank(arc16, p.index, { fold });
      assert.deepEqual(bankDiff(await programBank(arc8, p.index, { fold }), got, { slack: fold ? 1 : 0 }), [],
        `${p.name}${fold ? ", folded" : ""}`);
      assert.deepEqual(bankDiff(sf2bank(p.bank, p.program, 125, !fold), got), [], `${p.name}${fold ? ", folded" : ""}: a conversion's`);
    }
  }
});

// ── A quiet soundfont: its samples raised to full scale (§8.1) ──

/** Program `i` of `bank` (a parsed bank) struck at C4 on slot 1: the mix bus's
 *  first `chunks` chunks, both sides, as floats. */
function hear(bank, chunks = 6) {
  const eng = new TaudEngine();
  eng.uploadSampleInstBlob(bank.sampleInstImage);
  for (const e of bank.ixmp) eng.uploadInstrumentPatches(e.instId & 0x3ff, e.blob, e.mode);
  eng.setMasterVolume(0, 255);
  const vi = eng.jamVoice(0);
  eng.jamNote(0, vi, 0x5000, 1);
  const out = [];
  const ts = eng.playheads[0].trackerState;
  for (let k = 0; k < chunks; k++) {
    eng.renderChunk(0);
    out.push(...ts.mixLeft, ...ts.mixRight);
  }
  return Float64Array.from(out);
}
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** How far `x` lies from `ideal`, in dB below `ideal`'s own level. */
const errDb = (x, ideal) => 20 * Math.log10(rms(x.map((v, k) => v - ideal[k])) / rms(ideal));

const QUIET = 400, LOUD = 20000;   // −34 dB apart, noise and all (fixtures/sf2.js)
const quietSf2 = makeStereoSf2({ level: QUIET }), loudSf2 = makeStereoSf2({ level: LOUD });
const quietArchive = (bits16 = false) => runConverter(py, {
  script: SF2TSAR_SOURCE, argv: [...tsarArgv("/q.sf2", "/q.tsar", "Quiet.sf2"), ...(bits16 ? ["--16bit"] : [])],
  inputs: [{ path: "/q.sf2", bytes: quietSf2 }], output: "/q.tsar", onLog: quiet,
});
const buildOf = (bytes, bank, program) => parseTaud(runConverter(py, {
  script: SF2BANK_SOURCE,
  argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", "125", "--stereo"],
  inputs: [{ path: "/in.sf2", bytes },
           { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify([[bank, program]])) }],
  output: "/out.tsii", onLog: quiet,
}));

test("the gain rule: tsar_common.py's and sample-gain.js's are one", () => {
  py.runPython("import tsar_common");
  const cases = [];
  for (const peak of [0, 1, 7, 100, 520, 4096, 16384, 29000, 32000, 32500, 32767, 32768]) {
    for (const os of [[159], [0], [159, 87], [52, 183, 207], [1], [255], [64, 120, 200], [30, 31, 63]]) cases.push([peak, os]);
  }
  const got = JSON.parse(py.runPython(`import json, tsar_common as t
json.dumps([[t.normal_gain(p, o), [t.lowered(x, t.normal_gain(p, o)) for x in o]] for p, o in ${JSON.stringify(cases)}])`));
  cases.forEach(([peak, os], k) => {
    const g = normalGain(peak, os);
    assert.deepEqual(got[k], [g, os.map((o) => lowered(o, g))], `peak ${peak}, octets ${os}`);
  });
  const levels = JSON.parse(py.runPython(`import json, tsar_common as t
json.dumps([t.octet_eighths(o) for o in range(256)] + [t.nearest_octet(e) for e in range(-700, 200)])`));
  assert.deepEqual(levels, [...Array.from({ length: 256 }, (_, o) => octetEighths(o)),
                            ...Array.from({ length: 900 }, (_, k) => nearestOctet(k - 700))]);
  // the table's edges, as File Format §7.10 gives them
  assert.deepEqual([255, 232, 231, 208, 207, 159, 112, 111, 88, 87, 64, 63, 2, 1, 0].map((o) => octetEighths(o) / 8),
    [24, 12.5, 12, 6.25, 6, 0, -5.875, -6, -11.75, -12, -23.5, -24, -85, -86, 0]);
  assert.equal(normalGain(32767, [159]), 0, "already at full scale: no gain");
  assert.equal(normalGain(0, [159]), 0, "silence: no gain");
});

test("a quiet soundfont: its 8-bit archive raises every sample to full scale and its players' attenuation takes it back", async () => {
  const arc = await openTsar(quietArchive());
  for (const x of arc.samples) {
    const { data } = await readSample(arc, x.index);
    const peak = data.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0);
    assert.ok(peak >= 113, `${x.name}: at full scale within the octet table's step (peak ${peak} of 128)`);
  }
  for (const p of arc.programs) {
    if (RECIPE_K.has(p.name)) continue;
    const got = await programBank(arc, p.index, { bpm: 125 });
    const plain = buildOf(quietSf2, p.bank, p.program);
    const ideal = hear(buildOf(loudSf2, p.bank, p.program)).map((v) => (v * QUIET) / LOUD);
    const a = hear(got), b = hear(plain);
    // a quiet sample's top byte is mostly rounding: its level is the recording's, not the conversion's
    assert.ok(Math.abs(20 * Math.log10(rms(a) / rms(ideal))) < 0.2, `${p.name}: the level the recording has (${rms(a)} vs ${rms(ideal)})`);
    assert.ok(errDb(a, ideal) < errDb(b, ideal) - 20,
      `${p.name}: its 8 bits whole — ${errDb(a, ideal).toFixed(1)} dB of error against a conversion's ${errDb(b, ideal).toFixed(1)}`);
    const rec = got.sampleInstImage[SAMPLEBIN_SIZE + 256 + 251];
    assert.ok(octetEighths(rec) <= -30 * 8, `${p.name}: its record ${(octetEighths(rec) / 8)} dB`);
  }
});

test("a quiet 16-bit archive minified: every sample raised before its top byte is taken, its players' attenuation lowered as much", async () => {
  const arc16 = await openTsar(quietArchive(true));
  const { blob } = await minifyTsar(arc16);
  const arc = await openTsar(new Uint8Array(await blob.arrayBuffer()));
  for (const x of arc.samples) {
    const { data, bits } = await readSample(arc, x.index);
    assert.equal(bits, 8);
    const peak = data.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0);
    assert.ok(peak >= 113, `${x.name}: peak ${peak} of 128`);
  }
  for (const p of arc.programs) {
    if (RECIPE_K.has(p.name)) continue;
    // the 16-bit archive's own import takes the top byte of its quiet samples
    const a = hear(await programBank(arc, p.index, { bpm: 125 })), b = hear(await programBank(arc16, p.index, { bpm: 125 }));
    const ideal = hear(buildOf(loudSf2, p.bank, p.program)).map((v) => (v * QUIET) / LOUD);
    assert.ok(Math.abs(20 * Math.log10(rms(a) / rms(ideal))) < 0.2, `${p.name}: the level the recording has (${rms(a)} vs ${rms(ideal)})`);
    assert.ok(errDb(a, ideal) < errDb(b, ideal) - 20, `${p.name}: ${errDb(a, ideal).toFixed(1)} dB against ${errDb(b, ideal).toFixed(1)}`);
  }
});

test("an import folds the attenuation into the knob: Global Volume, or the layers' Mix Volume — the loudest player at unity, the level kept", async () => {
  const arc = await openTsar(quietArchive());
  const dB = (o) => octetEighths(o) / 8;
  /** Every player's attenuation octet under `slot`, and the knob over it (dB). */
  const players = (doc, slot, knob = 0) => {
    const inst = doc.instruments[slot];
    if (inst.isMeta) return inst.metaLayers.flatMap((l) => players(doc, l.instIdx & 0x3ff, knob + dB(l.mixOctet)));
    const gv = knob + 20 * Math.log10(inst.instGlobalVolume / 255);
    const os = (inst.extraPatches ?? []).filter((q) => q.sampleLength > 0)
      .map((q) => (q.hasExtra ? q.extraInitialAttenOctet : inst.initialAttenOctet));
    if (inst.sampleLength > 0) os.push(inst.initialAttenOctet);
    return os.map((o) => ({ att: dB(o), knob: gv }));
  };
  for (const p of arc.programs) {
    const kept = (await tsarBank(arc, [p.index], { bpm: 125, keepLevels: true })).doc;
    const { doc } = await tsarBank(arc, [p.index], { bpm: 125 });
    const was = players(kept, 1), now = players(doc, 1);
    assert.equal(now.length, was.length);
    assert.ok(Math.max(...was.map((x) => x.att)) <= -30, `${p.name}: a quiet program's players are well down`);
    // at unity within one step of the knob, never past it: Global Volume is
    // rounded up (5 is 1.9 dB above 4), a mix octet to the table's step there
    const root = doc.instruments[1];
    const step = root.isMeta ? 1 : -20 * Math.log10((root.instGlobalVolume - 1) / root.instGlobalVolume);
    const loud = Math.max(...now.map((x) => x.att));
    assert.ok(loud <= 0 && loud >= -step - 1 / 16, `${p.name}: its loudest player at unity, within a step of its knob (${loud} dB)`);
    now.forEach((x, k) => assert.ok(Math.abs(x.att + x.knob - was[k].att - was[k].knob) <= 0.125,
      `${p.name}: player ${k} at the level it had (${x.att + x.knob} vs ${was[k].att + was[k].knob})`));
    assert.ok(now.every((x) => x.knob <= -30), `${p.name}: the knob carries the level`);
    if (root.isMeta) {
      assert.ok(root.metaLayers.every((l) => dB(l.mixOctet) <= -30), `${p.name}: in its layers' mix`);
      assert.ok(root.metaLayers.every((l) => doc.instruments[l.instIdx & 0x3ff].instGlobalVolume === 255), `${p.name}: not in a layer's own Global Volume`);
    } else assert.ok(root.instGlobalVolume < 10, `${p.name}: in its Global Volume (${root.instGlobalVolume})`);
    const a = hear(doc), b = hear(kept);
    assert.ok(Math.abs(20 * Math.log10(rms(a) / rms(b))) < 0.15, `${p.name}: sounds as loud (${rms(a)} vs ${rms(b)})`);
    // once is all: a folded bank folded again is left as it is
    const once = foldLevels(await programBank(arc, p.index, { bpm: 125 }));
    const twice = foldLevels(bankParsed(Uint8Array.from(once.sampleInstImage),
      once.projSections.map((x) => ({ ...x, payload: Uint8Array.from(x.payload) }))));
    assert.deepEqual(Buffer.from(twice.sampleInstImage), Buffer.from(once.sampleInstImage), `${p.name}: folded twice is folded once`);
    assert.deepEqual(twice.ixmp.map((e) => Buffer.from(e.blob)), once.ixmp.map((e) => Buffer.from(e.blob)), `${p.name}: its patches too`);
  }

  // A layered instrument (none of this soundfont's is): "mono" at slot 300
  // under two layers at 0 and −1 dB. A layer voice reads its own record's
  // Global Volume, never the metainstrument's — the layers' mix takes it.
  const mono = arc.programs.find((p) => p.name === "mono");
  const layered = async () => {
    const b = await programBank(arc, mono.index, { bpm: 125 });
    const img = Uint8Array.from(b.sampleInstImage), at = (s) => SAMPLEBIN_SIZE + s * 256;
    img.copyWithin(at(300), at(1), at(2));
    const meta = new Uint8Array(256);
    meta[1] = 2; meta[2] = 0xff; meta[3] = 0xff;
    for (const [n, mix] of [[0, 159], [1, 151]]) {
      const o = 4 + 10 * n;
      meta.set([300 & 0xff, mix, 0, 0, 0, 0, 0xff, 0xff, (300 >> 8) << 6, 63], o);
    }
    img.set(meta, at(1));
    const sections = b.projSections.map((x) => {
      if (x.fourcc !== "Ixmp") return { ...x, payload: Uint8Array.from(x.payload) };
      const es = splitIxmp(x.payload);
      for (const e of es) { e.header[0] = 300 & 0xff; e.header[3] = (e.header[3] & ~3) | (300 >> 8); }
      return { fourcc: "Ixmp", payload: joinIxmp(es) };
    });
    return bankParsed(img, sections);
  };
  const keptL = await layered(), doc = new Document(foldLevels(await layered()));
  const was = players(new Document(keptL), 1), now = players(doc, 1);
  const mixes = doc.instruments[1].metaLayers.map((l) => dB(l.mixOctet));
  assert.ok(mixes[0] <= -30 && Math.abs(mixes[1] - mixes[0] + 1) <= 0.125, `the layers' mix took it, a decibel apart still (${mixes})`);
  assert.equal(doc.instruments[300].instGlobalVolume, 255, "the layer's own Global Volume as it was");
  const loud = Math.max(...now.map((x) => x.att));
  assert.ok(loud <= 0 && loud >= -1 - 1 / 16, `its loudest player at unity, within the mix's step (${loud} dB)`);
  now.forEach((x, k) => assert.ok(Math.abs(x.att + x.knob - was[k].att - was[k].knob) <= 0.125, `layer player ${k} at the level it had`));
  const a = hear(doc), b = hear(keptL);
  assert.ok(Math.abs(20 * Math.log10(rms(a) / rms(b))) < 0.15, `layered: sounds as loud (${rms(a)} vs ${rms(b)})`);
});

test("programs fitted together into a budget: every sample shrunk by one ratio, as a conversion's pool pass", async () => {
  const arc = await openTsar(archive);
  const all = arc.programs.map((p) => p.index);
  const room = (banks) => banks.reduce((n, b) => n + new Document(b).sampleList()
    .reduce((m, e) => m + e.len * (1 + (e.chanPtrs?.length ?? 0)), 0), 0);
  const whole = room(await programBanks(arc, all, { fold: false }));
  const budget = Math.floor(whole / 3);
  const logs = [];
  const shrunk = [];
  const fitted = await programBanks(arc, all, { fold: false, budget, log: (m) => logs.push(m), onShrunk: (r) => shrunk.push(r) });
  assert.ok(shrunk.length === 1 && shrunk[0] > 0.2 && shrunk[0] < 1, `told once, by how much: ${shrunk}`);
  await programBanks(arc, all, { fold: false, onShrunk: () => assert.fail("they fit a whole pool") });
  const used = room(fitted);
  assert.ok(used <= budget && used > budget * 0.9, `${used} of ${budget}`);
  // the same programs through tsarBank, budget given: one bank, within it
  const { doc } = await tsarBank(arc, all, { budget });
  assert.ok(doc.sampleList().reduce((m, e) => m + e.len * (1 + (e.chanPtrs?.length ?? 0)), 0) <= budget);
});

test("fades: the stored fadeout is the formula's, ties to even, and the writer's and reader's agree", () => {
  const cases = [];
  for (const sec of [0.02, 0.1, 0.25, 0.5, 1, 1.6, 2.048, 4, 10, 40]) {
    for (const bpm of [32, 90, 120, 125, 200, 255, 999]) cases.push([sec, bpm]);
  }
  const fromPy = JSON.parse(py.runPython(`
import json, struct, tsar
json.dumps([tsar.fade_stored(tsar.f32(s), b) for s, b in ${JSON.stringify(cases)}])`));
  const f32 = (x) => Math.fround(x);
  assert.deepEqual(cases.map(([s, b]) => fadeStored(f32(s), b)), fromPy);
  // 2560 ÷ (1.6 × 125) = 12.8 → 13; an exact tie (2560 ÷ 1024 = 2.5, and
  // 2560 ÷ 5120 = ½ before the floor of 1) rounds to the even neighbour
  assert.equal(fadeStored(f32(1.6), 125), 13);
  assert.equal(fadeStored(4, 256), 2);
  assert.equal(fadeStored(1, 1024), 2);
  assert.equal(fadeStored(2, 2048), 1);
  assert.equal(fadeStored(1e-6, 125), 4095);
  assert.equal(fadeStored(1e6, 125), 1);
});

test("tsarBank: programs as one bank — roots from $01, every sample once, the pool the index promises", async () => {
  const arc = await openTsar(archive);
  const order = [3, 0, 2];
  const { doc, roots } = await tsarBank(arc, order, { bpm: 125 });
  assert.deepEqual(roots, [1, 2, 3]);
  const used = doc.sampleList().reduce((n, e) => n + e.len, 0);
  assert.ok(used > 0 && used <= tsarPoolNeed(arc, order), `${used} ≤ ${tsarPoolNeed(arc, order)}`);
  // the same program twice: its samples land once
  const twice = await tsarBank(arc, [3, 3], { bpm: 125 });
  assert.deepEqual(twice.roots, [1, 2]);
  const one = (await tsarBank(arc, [3], { bpm: 125 })).doc.sampleList().reduce((n, e) => n + e.len, 0);
  assert.equal(twice.doc.sampleList().reduce((n, e) => n + e.len, 0), one);
});

// ── MIDI through an archive ──

/** A format-0 MIDI: program changes, then notes [channel, key, velocity, start, length] in ticks. */
function smf(programs, notes, ppq = 96) {
  const ev = [];
  for (const [ch, prog] of programs) ev.push([0, [0xc0 | ch, prog]]);
  for (const [ch, key, vel, at, len] of notes) {
    ev.push([at, [0x90 | ch, key, vel]], [at + len, [0x80 | ch, key, 0]]);
  }
  ev.sort((a, b) => a[0] - b[0]);
  const body = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]; // 120 BPM
  let t = 0;
  const vlq = (n) => {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift(0x80 | (n & 0x7f));
    return out;
  };
  for (const [at, bytes] of ev) { body.push(...vlq(at - t), ...bytes); t = at; }
  body.push(0x00, 0xff, 0x2f, 0x00);
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return Uint8Array.from([
    ...[0x4d, 0x54, 0x68, 0x64], ...u32(6), 0, 0, 0, 1, ppq >> 8, ppq & 255,
    ...[0x4d, 0x54, 0x72, 0x6b], ...u32(body.length), ...body,
  ]);
}

const song = smf([[0, 3], [1, 0]], [
  [0, 60, 100, 0, 96], [0, 64, 60, 96, 96], [0, 67, 127, 192, 192],
  [1, 48, 90, 0, 192], [1, 55, 40, 192, 192], [0, 72, 20, 384, 48],
]);

test("midi2taud through an archive: the song alone and the programs it plays, the same patterns as through the .sf2", async () => {
  const opts = { isMidi: true, inPath: "/in.mid", rpb: null };
  const direct = parseTaud(runConverter(py, {
    script: "midi2taud.py", argv: buildArgv({ ...opts, sf2Path: "/sf.sf2", outPath: "/out.taud" }),
    inputs: [{ path: "/in.mid", bytes: song }, { path: "/sf.sf2", bytes: sf2 }],
    output: "/out.taud", onLog: quiet,
  }));
  const argv = buildArgv({ ...opts, sf2Path: "/tsar/library.tsar", tsar: true, outPath: "/out.tpif",
                           trimPatches: true, stereoSamples: true });
  assert.ok(!argv.includes("--trim-unused-patches") && !argv.includes("--stereo-samples"),
    "an archive's programs come whole, and the import folds or keeps stereo itself");
  // (the app mounts the archive with WORKERFS, which needs a worker's
  // FileReaderSync: here it is a plain file at the same path)
  const { tpif, programs } = runConverter(py, {
    script: "midi2taud.py", argv,
    inputs: [{ path: "/in.mid", bytes: song }, { path: "/tsar/library.tsar", bytes: archive }],
    output: "/out.tpif", cleanup: ["/out.tpif.json"], onLog: quiet,
    read: (p) => ({
      tpif: p.FS.readFile("/out.tpif"),
      programs: JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.tpif.json"))).programs,
    }),
  });
  assert.deepEqual(programs, [3, 0], "first-use order: lane 1's mono, lane 2's split");
  const tp = parseTaud(tpif);
  assert.equal(tp.kind, "tpif");
  const a = direct.songs[0], b = tp.songs[0];
  assert.equal(b.bpm, a.bpm);
  assert.equal(b.numPats, a.numPats);
  for (let p = 0; p < a.numPats; p++) {
    assert.deepEqual(Buffer.from(b.patterns[p]), Buffer.from(a.patterns[p]), `pattern ${p}: notes, volumes, slots`);
  }
  assert.deepEqual(b.cues, a.cues);

  // …laid over the programs as the app does
  const arc = await openTsar(new Blob([archive]));
  const { doc: bank, roots } = await tsarBank(arc, programs, { bpm: b.bpm, fold: true });
  assert.deepEqual(roots, [1, 2]);
  const doc = new Document(combineTpif(bank, tp));
  assert.equal(doc.songs.length, 1);
  assert.deepEqual(doc.usedInstrumentSlots().filter((s) => s <= 255), [1, 2]);
});

test("midi2taud through an archive: note volumes from IMid are the soundfont's", () => {
  py.FS.writeFile("/v.tsar", archive);
  const vols = JSON.parse(py.runPython(`
import json, sys
sys.argv = ['midi2taud.py']
import midi2taud as M
from types import SimpleNamespace
src = M.TsarSoundfont('/v.tsar')
notes = [SimpleNamespace(inst_key=('m', 0, 3), key=k, vel=v, drum=False, ch=0, start_ft=0)
         for k in (40, 60, 80) for v in (1, 20, 64, 100, 127)]
src.assign_note_volumes(SimpleNamespace(notes=notes), None)
json.dumps([n.vol8 for n in notes])`));
  assert.equal(vols.length, 15);
  assert.ok(vols.every((v, i) => i % 5 === 0 || v >= vols[i - 1]), `rising with velocity: ${vols}`);
  assert.equal(vols[4], 255, "full velocity, full volume");
});

// ── SFZ round robins and random layers ──

function noise(n, seed) {
  const out = new Float64Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    out[i] = 12000 * ((s / 0x7fffffff) * 2 - 1) * Math.exp(-i / 2000);
  }
  return out;
}

const text = (s) => new TextEncoder().encode(s);
const kit = () => [
  ...[["kick", 1], ["sn1", 2], ["sn2", 3], ["sn3", 4], ["hh1", 5], ["hh2", 6]]
    .map(([n, seed]) => ({ path: `/sfz/Kit/${n}.wav`, bytes: wav([noise(8000, seed)], { rate: 32000 }) })),
  { path: "/sfz/Kit/kit.sfz", bytes: text(`<group> pitch_keytrack=0
<region> key=36 sample=kick.wav
<group> pitch_keytrack=0 key=38 seq_length=3
<region> seq_position=1 sample=sn1.wav
<region> seq_position=2 sample=sn2.wav
<region> seq_position=3 sample=sn3.wav
<group> pitch_keytrack=0 key=42
<region> lorand=0 hirand=0.5 sample=hh1.wav
<region> lorand=0.5 hirand=1 sample=hh2.wav
`) },
  { path: "/sfz/Kit/hats.sfz", bytes: text(`<group> key=42 pitch_keytrack=0
<region> lorand=0 hirand=0.25 sample=hh1.wav
<region> lorand=0.25 hirand=1 sample=hh2.wav
`) },
  { path: "/sfz/Kit/LICENSE.txt", bytes: text("Free for all.\r\nNo warranty.\r\n") },
];

test("sfz2tsar: round robins and random layers become turns — Ixmp round robin and random", async () => {
  const made = runConverter(py, {
    ...sfzJob("/sfz/Kit", "/out.tsar", "/out.json", "Kit", "Kit"),
    inputs: kit(), output: "/out.json", onLog: quiet,
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => {
      const bytes = p.FS.readFile(part.file);
      p.FS.unlink(part.file);
      return { ...part, bytes };
    }),
  });
  assert.equal(made.length, 1, "one archive for the folder");
  const arc = await openTsar(made[0].bytes);
  assert.equal(arc.source, "Kit");
  assert.equal(arc.notes, "== LICENSE.txt ==\nFree for all.\nNo warranty.", "the licence travels, as it came");
  assert.deepEqual(arc.programs.map((p) => [p.name, p.bank, p.program]), [["hats", 0, 0], ["kit", 0, 1]]);
  assert.equal(arc.programs[0].flags & TSAR_FLAG_DRUM_KIT, 0, "one key is no kit");
  assert.equal(arc.samples.length, 6, "a sample both instruments play is stored once");
  assert.equal(arc.losses, TSAR_LOSS_8BIT, "16-bit samples kept in 8");

  const modeOf = async (i) => {
    const bank = await programBank(arc, i);
    const e = bank.ixmp.find((x) => (x.instId & 0x3ff) === 1);
    return { mode: e?.mode ?? 0, count: e?.count ?? 0 };
  };
  // hats: random over [0, .25) and [.25, 1) — hh1 listed once, hh2 three
  // times, so the even draw gives them their 1 : 3 chances
  assert.deepEqual(await modeOf(0), { mode: 2, count: 4 });
  // kit: the snare's three turns in order, the kick in each, the random
  // hi-hat inside a round robin left out but for its first
  const k = await modeOf(1);
  assert.equal(k.mode, 1);
  assert.ok(k.count >= 4, `kick + three snares at least: ${k.count}`);
  // and they import: one undo step's bank
  const { doc, roots } = await tsarBank(arc, [0, 1], { bpm: 125 });
  assert.deepEqual(roots, [1, 2]);
  assert.deepEqual(doc.ixmp.map((e) => [e.instId & 0x3ff, e.mode]), [[1, 2], [2, 1]], "the modes survive the import");
});

// ── Turns the first turn does not shape: rests, cells, cycles, chances ──

/** A folder of SFZ instruments, one sample each name (distinct noise). */
const folder = (name, sfz, samples) => [
  ...samples.map((n, k) => ({ path: `/sfz/${name}/${n}.wav`, bytes: wav([noise(6000, 20 + k)], { rate: 32000 }) })),
  ...Object.entries(sfz).map(([f, body]) => ({ path: `/sfz/${name}/${f}.sfz`, bytes: text(body) })),
];

/** The archive sfz2tsar makes of a folder, open; its bytes as `bytes`. */
async function archiveOf(name, inputs) {
  const made = runConverter(py, {
    ...sfzJob(`/sfz/${name}`, "/out.tsar", "/out.json", name, name),
    inputs, output: "/out.json", onLog: quiet,
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => {
      const bytes = p.FS.readFile(part.file);
      p.FS.unlink(part.file);
      return bytes;
    }),
  });
  return Object.assign(await openTsar(made[0]), { bytes: made[0] });
}

/** Program `i` in an engine of its own, and a striker: the sample each of
 *  `notes` (note words) sounds through the engine's own trigger path — its
 *  pool address, or "rest" for the silent frame. */
async function striker(arc, i, seed = 1) {
  const bank = await programBank(arc, i, { bpm: 125 });
  const eng = new TaudEngine();
  eng._x.tw_seed(eng._e, seed);
  eng.uploadSampleInstBlob(bank.sampleInstImage);
  for (const e of bank.ixmp) eng.uploadInstrumentPatches(e.instId & 0x3ff, e.blob, e.mode);
  const vi = eng.jamVoice(0);
  const patches = new Map(bank.ixmp.map((e) => [e.instId & 0x3ff, parsePatchesBlob(e.blob)]));
  const strike = (notes) => notes.map((n) => {
    eng.jamNote(0, vi, n, 1);
    const v = eng.playheads[0].trackerState.voices[vi];
    return v.activeSampleLength === 1 ? "rest" : v.activeSamplePtr;
  });
  return { bank, patches, strike, voice: () => eng.playheads[0].trackerState.voices[vi] };
}

/** MIDI key `k`'s pitch in note words (midi2taud key_to_noteval), checked
 *  to lie inside one of the program's patches. */
const keyOf = (patches, k) => {
  const at = 0x5000 + ((k - 60) * 4096) / 12;
  const p = [...patches.values()].flat().find((q) => q.pitchStart <= at && at <= q.pitchEnd);
  assert.ok(p, `a patch at key ${k}`);
  return at;
};

const TURNS = {
  // a two-turn cycle with its second turn empty: a rest, never the first again
  rest: `<region> key=60 seq_length=2 seq_position=1 pitch_keytrack=0 sample=a.wav
`,
  // the second turn split where the first is not, and reaching a key the
  // first never plays (which once fell out of the program)
  split: `<group> seq_length=2
<region> seq_position=1 lokey=60 hikey=64 sample=a.wav
<region> seq_position=2 lokey=60 hikey=62 sample=b.wav
<region> seq_position=2 lokey=63 hikey=66 sample=c.wav
`,
  // cycles of two and of three on one key: six turns, both layers in step
  cycles: `<group> key=60 pitch_keytrack=0
<region> seq_length=2 seq_position=1 sample=a.wav
<region> seq_length=2 seq_position=2 sample=b.wav
<region> seq_length=3 seq_position=1 sample=c.wav
`,
};

test("sfz2tsar: a turn that plays nothing is a rest, and the engine hears silence", async () => {
  const arc = await archiveOf("Turns", folder("Turns", TURNS, ["a", "b", "c"]));
  const i = arc.programs.findIndex((p) => p.name === "rest");
  const { patches, strike, voice } = await striker(arc, i);
  const C4 = keyOf(patches, 60);
  const got = strike(Array(6).fill(C4));
  assert.equal(got[1], "rest");
  assert.deepEqual(got, [got[0], "rest", got[0], "rest", got[0], "rest"], `a, rest, a, …: ${got}`);
  const rest = [...patches.values()].flat().find((q) => q.sampleLength === 1);
  assert.ok(rest && (rest.volEnvLoop >> 13) & 1, "the rest has a volume envelope of its own");
  assert.equal(voice().envVolume, 0, "…which holds the rest's voice at zero");
  strike([C4]);
  assert.ok(voice().envVolume > 0, "and the sounding turn is heard");
  assert.ok(arc.samples.some((s) => s.frames === 1 && s.name === "(rest)"), "one silent frame, stored once");
});

test("sfz2tsar: turns split differently are cut into cells — nothing a turn plays is left out", async () => {
  const arc = await archiveOf("Turns", folder("Turns", TURNS, ["a", "b", "c"]));
  const i = arc.programs.findIndex((p) => p.name === "split");
  const { patches, strike } = await striker(arc, i);
  const [k61, k64, k65] = [61, 64, 65].map((k) => keyOf(patches, k));
  const lo = strike([k61, k61, k61]);
  const mid = strike([k64, k64, k64]);
  const hi = strike([k65, k65, k65]);
  assert.equal(lo[0], mid[0], "the first turn's sample on both sides of the second turn's split");
  assert.notEqual(lo[0], lo[1]);
  assert.notEqual(mid[1], lo[1], "…and the second turn's two samples either side of it");
  assert.deepEqual(lo, [lo[0], lo[1], lo[0]]);
  assert.deepEqual(mid, [mid[0], mid[1], mid[0]]);
  assert.deepEqual(hi, ["rest", mid[1], "rest"], "a key only the second turn plays: rest, then its sample");
  const all = [...patches.values()].flat();
  assert.equal(all.length, 6, `three cells of two turns: ${all.length}`);
});

test("sfz2tsar: round robins of different lengths turn on their common cycle", async () => {
  const arc = await archiveOf("Turns", folder("Turns", TURNS, ["a", "b", "c"]));
  const i = arc.programs.findIndex((p) => p.name === "cycles");
  const bank = await programBank(arc, i, { bpm: 125 });
  // two layers (a or b, and c alongside), each a cycle whose period divides six
  const lists = bank.ixmp.filter((e) => (e.instId & 0x3ff) >= 0x100)
    .map((e) => parsePatchesBlob(e.blob).map((q) => (q.sampleLength === 1 ? "rest" : q.samplePtr)));
  assert.equal(lists.length, 2, "a layer for each region a note can sound with another");
  const turn = (t) => lists.map((l) => l[t % l.length]).filter((x) => x !== "rest").sort();
  const sets = [0, 1, 2, 3, 4, 5].map(turn);
  const [a, c] = sets[0];
  const b = sets[1][0];
  const expect = [[a, c], [b], [a], [b, c], [a], [b]].map((x) => x.slice().sort());
  assert.deepEqual(sets, expect, "a+c, b, a, b+c, a, b — then again");
  assert.equal(new Set([a, b, c]).size, 3);
});

test("sfz2tsar: uneven random ranges keep their chances through the engine's draw", async () => {
  const arc = await archiveOf("Kit", kit());
  const { patches, strike } = await striker(arc, 0, 7);
  const got = strike(Array(800).fill(keyOf(patches, 42)));
  const ptrs = [...new Set(got)];
  assert.equal(ptrs.length, 2);
  const lists = [...patches.values()].flat();
  const once = ptrs.find((p) => lists.filter((q) => q.samplePtr === p).length === 1);
  const share = got.filter((x) => x === once).length / got.length;
  assert.ok(share > 0.18 && share < 0.32, `the quarter's sample about a quarter of the time: ${share}`);
});

test("sfz2tsar: random ranges that miss each other by a sliver meet; a stretch meant silent stays a rest", async () => {
  const arc = await archiveOf("Gaps", folder("Gaps", {
    // the author's slip the SFZ reference warns of: 0.1 % of notes silent in
    // a player — once a turn in seventeen, before the seam was closed
    gap: `<group> key=60 pitch_keytrack=0
<region> hirand=0.500 sample=a.wav
<region> lorand=0.501 sample=b.wav
`,
    // the same slip the other way: 0.1 % of notes doubled
    overlap: `<group> key=60 pitch_keytrack=0
<region> hirand=0.501 sample=a.wav
<region> lorand=0.500 sample=b.wav
`,
    // a narrow range with a sample of its own is a rare variant, kept
    rare: `<group> key=60 pitch_keytrack=0
<region> hirand=0.995 sample=a.wav
<region> lorand=0.995 sample=b.wav
`,
    // silent half the time on purpose: the rest keeps its share
    half: `<region> key=60 pitch_keytrack=0 lorand=0.5 sample=a.wav
`,
  }, ["a", "b"]));
  const program = (name) => striker(arc, arc.programs.findIndex((p) => p.name === name), 7);
  for (const name of ["gap", "overlap"]) {
    const s = await program(name);
    assert.equal(s.patches.size, 1, `${name}: one layer — no note sounds two samples`);
    const all = [...s.patches.values()].flat();
    assert.equal(all.filter((q) => q.sampleLength === 1).length, 0, `${name}: no rest listed`);
    assert.equal(all.length, 2, `${name}: a and b, once each`);
    const got = s.strike(Array(400).fill(keyOf(s.patches, 60)));
    assert.ok(!got.includes("rest"), `${name}: every note sounds`);
    assert.equal(new Set(got).size, 2, `${name}: both samples drawn`);
  }
  const rare = await program("rare");
  assert.equal(new Set([...rare.patches.values()].flat().map((q) => q.samplePtr)).size, 2, "the rare variant is listed");
  const half = await program("half");
  const h = half.strike(Array(400).fill(keyOf(half.patches, 60)));
  const share = h.filter((x) => x === "rest").length / h.length;
  assert.ok(share > 0.4 && share < 0.6, `silent about half the time: ${share}`);
});

test("sfz2tsar: its losses — more than two channels, 8 bits of 24; full scale rounded up is no clip", async () => {
  const full = Array(4000).fill(32767.99);       // 24-bit $7FFFFD: 32768 at 16 bits, a step over
  const arc = await archiveOf("Wide", [
    { path: "/sfz/Wide/w.wav", bytes: wav([full, full, full], { rate: 32000, bits: 24 }) },
    { path: "/sfz/Wide/w.sfz", bytes: text("<region> sample=w.wav\n") },
  ]);
  assert.equal(arc.losses, TSAR_LOSS_8BIT | TSAR_LOSS_CHANNELS);
});

test("a sample recorded above 65535 Hz keeps its pitch: octaves of the rate go in the detune", async () => {
  // Cut off at the field's top a 96 kHz sample played 6.6 semitones flat.
  const arc = await archiveOf("Hi", [
    { path: "/sfz/Hi/w.wav", bytes: wav([noise(8000, 3)], { rate: 96000 }) },
    { path: "/sfz/Hi/w.sfz", bytes: text("<region> sample=w.wav pitch_keycenter=60\n") },
  ]);
  const [bank] = await programBanks(arc, [arc.programs[0].index], { bpm: 125 });
  const i = bank.sampleInstImage, dv = new DataView(i.buffer, i.byteOffset);
  const rates = [];
  for (let slot = 1; slot < 1024; slot++) { const o = i.length - 262144 + slot * 256; if (dv.getUint16(o + 4, true) && dv.getUint16(o + 6, true)) rates.push([dv.getUint16(o + 6, true), dv.getInt16(o + 184, true)]); }
  assert.ok(rates.length > 0);
  for (const [rate, detune] of rates) assert.ok(Math.abs(rate * 2 ** (detune / 4096) / 96000 - 1) < 1e-4, `${rate} Hz, detune ${detune}`);
});

/** The pitch MIDI key `key` sounds at in a bank's instrument $01, in cents from its
 *  sample's own (every alternative's, as one list): its patches', else the record's. */
function keyCents(bank, key) {
  const at = 0x5000 + ((key - 60) * 4096) / 12;
  const ix = bank.ixmp.find((e) => (e.instId & 0x3ff) === 1);
  const on = (ix ? parsePatchesBlob(ix.blob) : []).filter((p) => p.pitchStart <= at && at <= p.pitchEnd);
  const i = bank.sampleInstImage, rec = new DataView(i.buffer, i.byteOffset).getInt16(SAMPLEBIN_SIZE + 256 + 184, true);
  return (on.length ? on.map((p) => p.sampleDetune) : [rec]).map((d) => ((at - 0x5000 + d) * 1200) / 4096);
}

test("scaleTuning: every key of a soundfont's zone at its own pitch, a preset's added to its instrument's", async () => {
  const bytes = makeStereoSf2({ spacing: true, level: 30000 });
  const arc = await openTsar(runConverter(py, {
    script: SF2TSAR_SOURCE, argv: tsarArgv("/s.sf2", "/s.tsar", "spacing.sf2"),
    inputs: [{ path: "/s.sf2", bytes }], output: "/s.tsar", onLog: quiet, cleanup: ["/s.tsar.taud.sf2.tmp"],
  }));
  for (const [program, name, perKey] of [[4, "spread", 50], [5, "narrowed", 10]]) {
    const built = parseTaud(runConverter(py, {
      script: SF2BANK_SOURCE, argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", "125"],
      inputs: [{ path: "/in.sf2", bytes },
               { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify([[0, program]])) }],
      output: "/out.tsii", onLog: quiet,
    }));
    const i = arc.programs.findIndex((p) => p.name === name);
    const bank = await programBank(arc, i, { bpm: 125, fold: true });
    assert.deepEqual(bankDiff(bank, built), [], `${name}: the archive's program is the conversion's`);
    for (let key = 36; key <= 84; key++) {
      const want = -300 + (key <= 60 ? (key - 60) * perKey : 0);
      const [got] = keyCents(bank, key);
      assert.ok(Math.abs(got - want) < 0.2, `${name}, key ${key}: ${got} cents, not ${want}`);
    }
  }
});

test("SFZ pitch_keytrack: every key at its own pitch, downwards too, and no more patches than that takes", async () => {
  const region = (track) => `<region> lokey=48 hikey=72 pitch_keycenter=60 pitch_keytrack=${track}`;
  const arc = await archiveOf("Track", folder("Track", {
    whole: `${region(100)} sample=a.wav\n`,
    nearly: `${region(99)} sample=a.wav\n`,
    half: `${region(50)} sample=a.wav\n`,
    down: `${region(-100)} sample=a.wav\n`,
    fixed: `${region(0)} sample=a.wav\n`,
    turns: `${region(50)} seq_length=2 seq_position=1 sample=a.wav\n${region(50)} seq_length=2 seq_position=2 tune=7 sample=b.wav\n`,
  }, ["a", "b"]));
  assert.ok(!/keytrack/.test(arc.comment ?? ""), "nothing is said to be left out");
  const patches = {};
  for (const [name, perKey, turns] of [["whole", 100, [0]], ["nearly", 99, [0]], ["half", 50, [0]], ["down", -100, [0]],
    ["fixed", 0, [0]], ["turns", 50, [0, 7]]]) {
    const bank = await programBank(arc, arc.programs.findIndex((p) => p.name.endsWith(name)), { bpm: 125 });
    for (let key = 48; key <= 72; key++) {
      const got = keyCents(bank, key);
      assert.equal(got.length, turns.length, `${name}, key ${key}: ${turns.length} alternatives`);
      turns.forEach((tune, k) => assert.ok(Math.abs(got[k] - tune - (key - 60) * perKey) < 0.7,
        `${name}, key ${key}: ${got[k]} cents, not ${tune + (key - 60) * perKey}`));
    }
    const ix = bank.ixmp.find((e) => (e.instId & 0x3ff) === 1);
    patches[name] = ix ? parsePatchesBlob(ix.blob).length : 0;
  }
  // one of a program's patches is its record's; a cent a key is within reach of a neighbour
  assert.deepEqual(patches, { whole: 0, nearly: 12, half: 24, down: 24, fixed: 24, turns: 50 });
});

// ── Trimmed to the song: what Trim asks for, and what a full pool gets ──

test("tsarBank trim: only the patches the song can strike come in, every alternative of a struck key kept", async () => {
  const arc = await archiveOf("Zones", folder("Zones", {
    keys: `<region> lokey=0 hikey=59 pitch_keycenter=48 sample=a.wav
<group> lokey=60 hikey=71 pitch_keycenter=64 seq_length=2
<region> seq_position=1 sample=b.wav
<region> seq_position=2 sample=c.wav
<group>
<region> lokey=72 hikey=127 pitch_keycenter=84 sample=d.wav
`,
  }, ["a", "b", "c", "d"]));
  const play = smf([[0, 0]], [[0, 64, 100, 0, 96], [0, 66, 80, 96, 96]]);
  const { tpif, programs } = runConverter(py, {
    script: "midi2taud.py",
    argv: buildArgv({ isMidi: true, inPath: "/in.mid", rpb: null, sf2Path: "/z.tsar", tsar: true, outPath: "/out.tpif" }),
    inputs: [{ path: "/in.mid", bytes: play }, { path: "/z.tsar", bytes: arc.bytes }],
    output: "/out.tpif", cleanup: ["/out.tpif.json"], onLog: quiet,
    read: (p) => ({ tpif: p.FS.readFile("/out.tpif"),
                    programs: JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.tpif.json"))).programs }),
  });
  assert.deepEqual(programs, [0]);
  const song = parseTaud(tpif);
  const songDoc = new Document(combineTpif(bankParsed(new Uint8Array(SAMPLEINST_SIZE)), song));
  const whole = (await tsarBank(arc, programs, { bpm: song.songs[0].bpm, fold: true })).doc;
  const cut = (await tsarBank(arc, programs, { bpm: song.songs[0].bpm, fold: true, trim: songDoc })).doc;
  const zones = (doc) => doc.instruments[1].extraPatches.map((p) => `${p.pitchStart}-${p.pitchEnd}`);
  const at = (k) => 0x5000 + ((k - 60) * 4096) / 12;
  const covering = (doc, k) => doc.instruments[1].extraPatches.filter((p) => p.pitchStart <= at(k) && at(k) <= p.pitchEnd).length;
  assert.equal(covering(whole, 30) + covering(whole, 100) > 0, true, `the whole program has the far zones: ${zones(whole)}`);
  assert.equal(covering(cut, 30) + covering(cut, 100), 0, `trimmed, they are gone: ${zones(cut)}`);
  assert.equal(covering(cut, 64), covering(whole, 64), "the struck key keeps both turns");
  assert.equal(covering(cut, 64), 2);
  assert.equal(cut.instruments[1].patchMode, 1, "still a round robin");
  const bytes = (doc) => doc.sampleList().reduce((n, e) => n + e.len, 0);
  assert.ok(bytes(cut) < bytes(whole), `${bytes(cut)} < ${bytes(whole)} pool bytes`);
});

test("replace an instrument: only what its notes reach comes in, trimmed before the build, into its own slot", async () => {
  const arc = await archiveOf("Zones", folder("Zones", {
    keys: `<region> lokey=0 hikey=59 pitch_keycenter=48 sample=a.wav
<group> lokey=60 hikey=71 pitch_keycenter=64 seq_length=2
<region> seq_position=1 sample=b.wav
<region> seq_position=2 sample=c.wav
<group>
<region> lokey=72 hikey=127 pitch_keycenter=84 sample=d.wav
`,
  }, ["a", "b", "c", "d"]));
  // a project whose song plays keys 64 and 66 on $01, which holds the whole program…
  const play = smf([[0, 0]], [[0, 64, 100, 0, 96], [0, 66, 80, 96, 96]]);
  const tpif = runConverter(py, {
    script: "midi2taud.py",
    argv: buildArgv({ isMidi: true, inPath: "/in.mid", rpb: null, sf2Path: "/z.tsar", tsar: true, outPath: "/out.tpif" }),
    inputs: [{ path: "/in.mid", bytes: play }, { path: "/z.tsar", bytes: arc.bytes }],
    output: "/out.tpif", cleanup: ["/out.tpif.json"], onLog: quiet,
  });
  const song = parseTaud(tpif);
  const project = new Document(combineTpif(bankParsed(new Uint8Array(SAMPLEINST_SIZE)), song));
  const whole = await tsarBank(arc, [0], { bpm: 125, fold: true });
  new UndoStack(project).apply(importBankOp(planImport(project, whole.doc, whole.roots)));
  assert.ok(project.usedInstrumentSlots().includes(1));
  // …and a layered instrument in $02 that sounds $01 as its layer
  new UndoStack(project).apply(setMetaRecordOp(2, buildMetaRecord([makeMetaLayer(1, 0xff, 0, 0, 0xffff, 0, 0x3f)])));
  const at = (k) => 0x5000 + ((k - 60) * 4096) / 12;
  const covering = (doc, slot, k) => doc.instruments[slot].extraPatches.filter((p) => p.pitchStart <= at(k) && at(k) <= p.pitchEnd).length;
  const poolBytes = (doc) => doc.sampleList().reduce((n, e) => n + e.len, 0);
  const before = { patches: project.instruments[1].extraPatches.length, pool: poolBytes(project) };
  assert.ok(covering(project, 1, 30) + covering(project, 1, 100) > 0, "the whole program is in");

  const demand = slotDemand(project, 1);
  assert.ok(demand, "the song plays $01");
  assert.equal(slotDemand(project, 9), null, "nothing plays $09");
  const budget = replaceBudget(project, 1);
  assert.ok(budget > poolFreeBytes(project), "the old instrument's samples count as room");
  const src = await tsarBank(arc, [0], { bpm: 125, fold: true, demands: [demand], budget });
  const plan = planReplaceInstrument(project, 1, src.doc, src.roots[0]);
  assert.equal(plan.error, undefined, plan.error);
  assert.deepEqual(project.instruments[1].extraPatches.length, before.patches, "planning shows nothing");
  const undo = new UndoStack(project);
  undo.apply(replaceInstrumentOp(plan));
  assert.equal(covering(project, 1, 30) + covering(project, 1, 100), 0, "the zones nothing plays stayed out");
  assert.equal(covering(project, 1, 64), 2, "the struck key keeps both turns");
  assert.ok(poolBytes(project) < before.pool, `the old samples went: ${poolBytes(project)} < ${before.pool}`);
  assert.deepEqual(project.instruments[2].metaLayers.map((l) => l.instIdx & 0x3ff), [1], "the layer still sounds $01");
  assert.deepEqual(project.usedInstrumentSlots().filter((s) => s <= 0xff), [1, 2], "into $01, nothing beside it");
  // a reload sees the same
  const again = new Document(parseTaud(project.toBytes()));
  assert.equal(covering(again, 1, 64), 2);
  assert.equal(covering(again, 1, 30) + covering(again, 1, 100), 0);
  undo.undo();
  assert.equal(project.instruments[1].extraPatches.length, before.patches, "one undo brings the old one back");
  assert.equal(poolBytes(project), before.pool);
  undo.redo();
  assert.equal(covering(project, 1, 64), 2, "and redo the new");
  assert.equal(planReplaceInstrument(project, 9, src.doc, src.roots[0]).error, "That instrument slot is empty.");
});

test("tsarSelection: a MIDI address finds its program as sf2bank finds a preset", () => {
  const arc = { info: { INAM: "T" }, programs: [
    { index: 0, bank: 0, program: 5 }, { index: 1, bank: 8, program: 5 }, { index: 2, bank: 128, program: 0 },
    { index: 3, bank: 3, program: 9 }, { index: 4, bank: 1, program: 9 }, { index: 5, bank: 128, program: 16 },
  ] };
  assert.deepEqual(tsarSelection(arc, [[8, 5], [7, 5], [128, 16], [128, 25], [2, 9]]), [1, 0, 5, 2, 4],
    "the address; else bank 0 (a kit: kit 0); else the lowest bank with the program");
  assert.throws(() => tsarSelection(arc, [[0, 77]]), /no preset 0:77/);
});

// ── Motif's bank from an archive ──

test("Motif through an archive builds the song it builds through the .sf2's bank", async () => {
  const { buildProject } = await import("../../src/motif/build.js");
  const src = `tml 2
song { title: "Arc", bars: 2, bar_rows: 16, beat_rows: 4, tempo: 140, retune: true }
instrument MONO { bank: 0, program: 3 }
instrument SPLIT { bank: 0, program: 0 }
lane m { inst: MONO }
lane s { inst: SPLIT }
section "all" 1..2
melody(m, 0, "C4:4@50 E4:4@40 G4:8@60")
melody(s, 0, "C3:8@45 G3:8@30")
`;
  const arc = await openTsar(archive);
  const viaSf2 = await buildProject(src, {
    sf2Bank: async (selection, { bpm }) => runConverter(py, {
      script: SF2BANK_SOURCE, argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", String(bpm)],
      inputs: [{ path: "/in.sf2", bytes: sf2 },
               { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify(selection)) }],
      output: "/out.tsii", onLog: quiet,
    }),
  });
  const viaArc = await buildProject(src, {
    sf2Bank: async (selection, { bpm }) => {
      const { doc } = await tsarBank(arc, tsarSelection(arc, selection), { bpm, fold: true, keepLevels: true });
      return { sampleInstImage: doc.sampleInstImage, ixmp: doc.ixmp, projSections: doc.projSections };
    },
  });
  const a = viaSf2.doc, b = viaArc.doc;
  const cells = (doc) => doc.songs[0].patterns.map((rows) => rows?.map((c) => `${c.note}:${c.instrment}:${c.volume}:${c.effect}`).join(" "));
  assert.ok(cells(a).join("").includes(":1:") && cells(a).join("").includes(":2:"), "both instruments play");
  assert.deepEqual(cells(b), cells(a));
  // the instruments the song plays, by what they are (where they sit differs)
  // (the pcm a step apart at most: SPLIT is a pair folded from 8 bits, §9.3)
  const pcm = (doc, ptr, len) => doc.sampleInstImage.slice(ptr, ptr + len);
  const what = (doc, slot) => {
    const inst = doc.instruments[slot];
    if (inst.isMeta) return { layers: inst.metaLayers.map((l) => what(doc, l.instIdx & 0x3ff)) };
    return { base: pcm(doc, inst.samplePtr, inst.sampleLength), fade: inst.fadeout, mode: inst.patchMode,
             patches: (inst.extraPatches ?? []).map((p) => ({ ...p, samplePtr: 0, pcm: pcm(doc, p.samplePtr, p.sampleLength) })) };
  };
  const near = (x, y, at) => {
    if (x instanceof Uint8Array) {
      assert.equal(x.length, y.length, at);
      assert.ok(x.every((v, k) => Math.abs(v - y[k]) <= 1), `${at}: samples within a step`);
    } else if (x && typeof x === "object") {
      assert.deepEqual(Object.keys(x), Object.keys(y), at);
      for (const k of Object.keys(x)) near(x[k], y[k], `${at}.${k}`);
    } else assert.equal(x, y, at);
  };
  for (const slot of [1, 2]) near(what(b, slot), what(a, slot), `slot ${slot}`);
  assert.ok(viaSf2.report.retunedGroups > 0, "the zones were measured and re-tuned");
  assert.equal(viaArc.report.retunedGroups, viaSf2.report.retunedGroups);
});

// ── A SoundFont's pitch LFO: auto-vibrato, fitted to the tempo like a fade ──

test("a SoundFont's pitch LFO becomes auto-vibrato, and an archive fits it to the song's tempo", async () => {
  const vsf2 = makeStereoSf2({ vibrato: true, level: 30000 });   // at full scale: stored as it is (§8.1)
  const varc = await openTsar(runConverter(py, {
    script: SF2TSAR_SOURCE, argv: tsarArgv("/v.sf2", "/v.tsar", "vibrato.sf2"),
    inputs: [{ path: "/v.sf2", bytes: vsf2 }], output: "/v.tsar", onLog: quiet,
    cleanup: ["/v.tsar.taud.sf2.tmp"],
  }));
  const built = (bpm) => parseTaud(runConverter(py, {
    script: SF2BANK_SOURCE, argv: ["build", "/in.sf2", "/sel.json", "/out.tsii", "--bpm", String(bpm)],
    inputs: [{ path: "/in.sf2", bytes: vsf2 },
             { path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify([[0, 4]])) }],
    output: "/out.tsii", onLog: quiet,
  }));
  const i = varc.programs.findIndex((p) => p.name === "vibrato");
  const prog = await readProgram(varc, i);
  assert.ok(prog.sections.some((s) => s.fourcc === "IVbt"), "the rates and delays are kept as times");

  /** The auto-vibrato a MIDI key plays with: its patch's, else the record's. */
  const vibAt = (bank, key) => {
    const at = 0x5000 + ((key - 60) * 4096) / 12;
    const rec = (k) => bank.sampleInstImage[SAMPLEBIN_SIZE + 256 + k];
    const ix = bank.ixmp.find((e) => (e.instId & 0x3ff) === 1);
    const patches = ix ? parsePatchesBlob(ix.blob) : [];
    const p = patches.find((q) => q.pitchStart <= at && at <= q.pitchEnd);
    if (p && !patchVibratoInherits(p)) return [p.vibratoSpeed, p.vibratoSweep, p.vibratoDepth];
    return [rec(175), rec(176), rec(187)];
  };
  for (const bpm of [125, 150, 90]) {
    const fromArc = await programBank(varc, i, { bpm, fold: true });
    // speed = Hz × 2560 ÷ BPM, sweep = delay × BPM ÷ 2.5, depth = cents × 2.55
    const sp = (hz) => Math.min(255, Math.round((hz * 2560) / bpm));
    assert.deepEqual(vibAt(fromArc, 30), [sp(5), Math.round((0.5 * bpm) / 2.5), 51], `${bpm} BPM: the vibrato LFO`);
    assert.deepEqual(vibAt(fromArc, 60), [sp(3), 0, 102], `${bpm} BPM: the modulation LFO, where the vibrato one is unset`);
    assert.equal(vibAt(fromArc, 100)[2], 0, `${bpm} BPM: deeper than a semitone is left out`);
    assert.deepEqual(bankDiff(fromArc, built(bpm)), [], `${bpm} BPM: the archive's program equals the preset built at that tempo`);
  }
});

test("SFZ: amp_random and pan_random become the program's swing, pitchlfo its auto-vibrato", async () => {
  const arc = await archiveOf("Rand", folder("Rand", {
    rand: `<region> lokey=0 hikey=63 pitch_keycenter=48 amp_random=6 pan_random=-40 sample=a.wav
<region> lokey=64 hikey=127 pitch_keycenter=72 amp_random=6 pan_random=40 sample=b.wav
`,
    wobble: `<region> pitch_keycenter=60 pitchlfo_depth=25 pitchlfo_freq=5 pitchlfo_delay=0.4 sample=a.wav
`,
    plain: `<region> pitch_keycenter=60 sample=a.wav
`,
  }, ["a", "b"]));
  const byName = (n) => arc.programs.findIndex((p) => p.name === n);
  const rec = async (n, k, bpm = 125) => {
    const bank = await programBank(arc, byName(n), { bpm, fold: true });
    return k.map((b) => bank.sampleInstImage[SAMPLEBIN_SIZE + 256 + b]);
  };
  // ±3 dB about a level raised 3 dB: 1 + 105/255 is +3.0 dB; ±40 % of a side
  assert.deepEqual(await rec("rand", [174, 181]), [105, 51]);
  // Its upper half has room under the instrument's full volume (Engine Spec
  // §4.3): the volume steps back 3 dB, the attenuation makes it up.
  const [[vol, att], [vol0, att0]] = [await rec("rand", [171, 251]), await rec("plain", [171, 251])];
  assert.deepEqual([vol, vol0], [180, 255]);
  assert.ok(vol * (1 + 105 / 255) <= 255);
  // (rand is raised 3 dB for ARIA's 0…+6, plain is not.)
  const db = (v, a) => 20 * Math.log10(v / 255) + octetEighths(a) / 8;
  assert.ok(Math.abs(db(vol, att) - db(vol0, att0) - 3) < 0.25, `${db(vol, att)} against ${db(vol0, att0)}`);
  assert.deepEqual(await rec("plain", [174, 181]), [0, 0], "no random, no swing");
  // 5 Hz, 0.4 s in, 25 cents: speed 102, sweep 20, depth 64 at 125 BPM; at 100, 128 and 16
  assert.deepEqual(await rec("wobble", [175, 176, 187]), [102, 20, 64]);
  assert.deepEqual(await rec("wobble", [175, 176, 187], 100), [128, 16, 64]);
  assert.deepEqual(await rec("plain", [175, 176, 187]), [0, 0, 0]);
});

test("an archive the app writes (a minified one) reads in tsar.py as in tsar.js, its documents too", async () => {
  const { minifyTsar } = await import("../../core/format/tsar-minify.js");
  const arc = await openTsar(archive);
  const { blob, cut } = await minifyTsar(arc);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mini = await openTsar(bytes);
  assert.ok(cut > 0);
  assert.equal(mini.losses, TSAR_LOSS_8BIT | TSAR_LOSS_TRUNCATED, "the original's, and a cut");
  py.FS.writeFile("/js.tsar", bytes);
  try {
    const got = JSON.parse(py.runPython(`
import json, tsar
r = tsar.TsarReader('/js.tsar')
p = r.read_program(0)
out = json.dumps([r.version, r.losses, r.source, [(e.name, e.bank, e.program, e.pool_size) for e in r.programs],
                  [(s[1], s[2]) for s in r.samples], [n for n, _ in r.docs()],
                  sorted(p['records']), p['map'], len(r.sample_wav(0))])
r.close()
out`));
    assert.deepEqual(got, [
      3, mini.losses, mini.source, mini.programs.map((e) => [e.name, e.bank, e.program, e.poolSize]),
      mini.samples.map((s) => [s.frames, s.channels]), TSAR_DOCS,
      (await readProgram(mini, 0)).records.map((r) => r.slot), (await readProgram(mini, 0)).map.map((m) => [m.addr, m.sample]),
      mini.samples[0] && (await (async () => { const { readWav } = await import("../../core/format/tsar.js"); return (await readWav(mini, 0)).length; })()),
    ]);
  } finally {
    py.FS.unlink("/js.tsar");
  }
});

test("SFZ: release regions become the program's release instrument (IRel), carried through an import", async () => {
  const arc = await archiveOf("Rel", folder("Rel", {
    damped: `<region> pitch_keycenter=60 sample=a.wav
<group> trigger=release rt_decay=3 rt_dead=on pitch_keycenter=60
<region> lokey=0 hikey=63 sample=b.wav
<region> lokey=64 hikey=127 sample=c.wav
`,
    keyed: `<region> pitch_keycenter=60 sample=a.wav
<region> trigger=release_key pitch_keycenter=60 sample=b.wav
`,
    plain: `<region> pitch_keycenter=60 sample=a.wav
`,
  }, ["a", "b", "c"]));
  const byName = (n) => arc.programs.findIndex((p) => p.name === n);
  const { parseReleaseSection, IREL_KEY, IREL_LIVE } = await import("../../core/format/release-section.js");
  const entryOf = async (n) => {
    const doc = new Document(await programBank(arc, byName(n), { bpm: 125 }));
    return { doc, e: doc.releaseEntry(1) };
  };
  const damped = await entryOf("damped");
  assert.ok(damped.e, "a release entry whose guard the names match");
  assert.ok(damped.e.release >= 0x100, `in the auxiliary bin: $${damped.e.release.toString(16)}`);
  assert.equal(damped.e.flags, IREL_LIVE, "rt_dead=on");
  assert.equal(damped.e.decay, 48, "3 dB a second, in sixteenths");
  assert.equal(damped.doc.instrumentName(damped.e.release), "damped (release)");
  const ri = damped.doc.instruments[damped.e.release];
  assert.equal(ri.extraPatches?.length, 1, "both of its regions: the record's, and a patch");
  assert.notEqual(ri.extraPatches[0].samplePtr, ri.samplePtr);
  const keyed = await entryOf("keyed");
  assert.equal(keyed.e.flags, IREL_KEY, "release_key");
  assert.equal(keyed.e.decay, 0);
  assert.equal((await entryOf("plain")).e, null, "no release regions, no entry");
  // Through New…'s import: the release lands beside its owner, re-guarded,
  // its samples in the pool; a trim keeps its patches.
  for (const trim of [false, true]) {
    let song = null;
    if (trim) {
      const p = await programBank(arc, byName("damped"), { bpm: 125 });
      song = new Document(p);
      // keys 60 and 70: a region of the release's each, so both must stay
      song.songs = [{ patterns: [[{ note: 0x5000, instrment: 2, effect: 0 }, { note: 0x5d55, instrment: 2, effect: 0 }]] }];   // program k on slot k + 1
    }
    const { doc, roots } = await tsarBank(arc, [byName("plain"), byName("damped")], { bpm: 125, trim: song });
    const e = doc.releaseEntry(roots[1]);
    assert.ok(e, `trim ${trim}: imported with its release`);
    assert.equal(doc.releaseEntry(roots[0]), null);
    assert.equal(doc.instruments[roots[1]].releaseSlot, e.release);
    assert.equal(doc.instruments[e.release].extraPatches?.length, 1, `trim ${trim}: its patches stay`);
    assert.equal(parseReleaseSection(doc.releasesForEngine().bytes).size, 1);
    // …and the engine sounds it as the note is let go.
    const eng = new TaudEngine();
    eng.uploadSampleInstBlob(doc.sampleInstImage);
    for (const x of doc.ixmp) eng.uploadInstrumentPatches(x.instId & 0x3ff, x.blob, x.mode);
    const rel = doc.releasesForEngine();
    eng.setReleases(rel.bytes, rel.names);
    const vi = eng.jamVoice(0);
    eng.jamNote(0, vi, 0x5000, roots[1]);
    const buf = new Uint8Array(4096);
    for (let k = 0; k < 4; k++) eng.renderChunk(0, buf);
    eng.jamRelease(0, vi);
    eng.renderChunk(0, buf);
    const sounding = eng.playheads[0].trackerState.backgroundVoices.filter((v) => v.active && v.instrumentId === e.release);
    assert.equal(sounding.length, 1, `trim ${trim}: the release sounds`);
  }
});

test("SFZ: what a controller holds off or sounds becomes the program's controller layers (ICtl), left out of an import", async () => {
  // a pedal piano: pedal-up notes at rest, pedal-down notes (a round robin of
  // their own), a pedal-down release, the pedal's own noise sounded by its
  // move, and a region only aftertouch reaches
  const own = `<control> set_cc1=10
<curve> curve_index=7 v000=0 v127=1
<group> pitch_keycenter=60
<region> sample=a hicc64=63 lokey=0 hikey=63 seq_length=2 seq_position=1
<region> sample=b hicc64=63 lokey=0 hikey=63 seq_length=2 seq_position=2
<region> sample=c lokey=64 hikey=127
<region> sample=d trigger=release
`.replaceAll(/sample=(\w)/g, "sample=$1.wav");
  const gated = `<region> sample=b locc64=64
<region> sample=c locc64=64 seq_length=2 seq_position=2
<region> sample=d trigger=release locc64=64 rt_decay=6
<region> sample=e on_locc64=64 on_hicc64=127 lokey=0 hikey=127
<region> sample=e lochanaft=100 lokey=0 hikey=30
`.replaceAll(/sample=(\w)/g, "sample=$1.wav");
  const names = ["a", "b", "c", "d", "e"];
  const withCtl = await archiveOf("CtlA", folder("CtlA", { piano: own + gated }, names));
  const without = await archiveOf("CtlB", folder("CtlB", { piano: own }, names));
  assert.doesNotMatch(withCtl.info.ICMT ?? "", /controller|chanaft/, `nothing left out for them: ${withCtl.info.ICMT}`);
  assert.equal(withCtl.programs[0].poolSize, without.programs[0].poolSize, "a controller layer costs the program nothing");
  const prog = await readProgram(withCtl, 0);
  const layers = parseControlLayers(prog.sections.find((s) => s.fourcc === "ICtl").payload);
  const cond = (src, n, lo, hi, trigger = false) => [src, trigger, n, lo, hi];
  assert.deepEqual(layers.map((e) => [e.how, e.conds.map((c) => [c.source, c.trigger, c.number, c.lo, c.hi])]), [
    [TSAR_CTL_NOTE, [cond(TSAR_CTL_SRC_CC, 64, 64, 127)]],
    [TSAR_CTL_RELEASE, [cond(TSAR_CTL_SRC_CC, 64, 64, 127)]],
    [TSAR_CTL_MOVE, [cond(TSAR_CTL_SRC_CC, 64, 64, 127, true)]],
    [TSAR_CTL_NOTE, [cond(TSAR_CTL_SRC_CHANNEL_AT, 0, 100, 127)]],
  ]);
  assert.equal(layers[1].decay, 96, "the release layer's rt_decay, as IRel keeps it");
  const records = new Map(prog.records.map((r) => [r.slot, r.bytes]));
  const left = controlLayerSlots(records, prog.sections);
  assert.ok(layers.every((e) => e.slot >= 0x100 && left.has(e.slot)), "in the auxiliary bin, reached from nothing of the program's own");
  // the source words: each region's, its <control> under it; the file's curves on slot 0
  const isrc = parseSourceZones(prog.sections.find((s) => s.fourcc === "ISrc").payload);
  for (const e of layers) assert.ok(isrc.some((z) => z.slot === e.slot || left.has(z.slot)), "a layer's zones keep their regions");
  assert.ok(isrc.some((z) => left.has(z.slot) && /^on_locc64=64$/m.test(z.zone.text)));
  assert.ok(isrc.filter((z) => z.slot !== 0).every((z) => /<control>\nset_cc1=10\n$/.test(z.zone.text)));
  const file = isrc.filter((z) => z.slot === 0);
  assert.deepEqual(file.map((z) => [z.zone.kind, z.zone.text]), [["sfzFile", "<curve>\ncurve_index=7\nv000=0\nv127=1\n"]]);
  // today's import — alone, and through New… with the release — is the program without them, to the byte
  const json = (b) => JSON.stringify(b, (k, v) => (v instanceof Uint8Array ? Array.from(v).join(",") : v));
  for (const bpm of [125, 90]) assert.equal(json(await programBank(withCtl, 0, { bpm })), json(await programBank(without, 0, { bpm })));
  const a = await tsarBank(withCtl, [0], { bpm: 125 }), b = await tsarBank(without, [0], { bpm: 125 });
  assert.deepEqual(a.roots, b.roots);
  assert.ok(Buffer.from(a.doc.toBytes()).equals(Buffer.from(b.doc.toBytes())), "the same project bytes");
  // a minified archive keeps them, and they still cost nothing
  const { minifyTsar } = await import("../../core/format/tsar-minify.js");
  const mA = await openTsar((await minifyTsar(withCtl)).blob), mB = await openTsar((await minifyTsar(without)).blob);
  assert.equal(mA.programs[0].poolSize, mB.programs[0].poolSize);
  const kept = await readProgram(mA, 0);
  assert.deepEqual(parseControlLayers(kept.sections.find((s) => s.fourcc === "ICtl").payload), layers);
  assert.equal(json(await programBank(mA, 0, { bpm: 125 })), json(await programBank(mB, 0, { bpm: 125 })));
});
