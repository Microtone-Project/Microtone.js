// samplefiles.py — the WAV, AIFF, FLAC and Ogg Vorbis readers sfz.py reads an
// SFZ instrument's samples with, run under Pyodide as the app runs them:
// AIFF/AIFF-C written by test/fixtures/samplefiles.js in every layout the
// reader takes; FLAC and Ogg Vorbis committed in test/fixtures/samples/ (made
// by the reference encoders from that module's signals). The lossless ones
// give their source's values exactly; Vorbis stays within a rounding of
// libvorbis's own decode, and gives the same floats wherever it runs. Then a
// library whose samples are FLAC and AIFF makes the SoundFont its WAVs make,
// and an Ogg sample marks the archive's lossy-source loss.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS,
  loadConverterRuntime, runConverter, sfzJob,
} from "../../src/convert/convert-core.js";
import { openTsar, readProgram, readSample, TSAR_LOSS_8BIT, TSAR_LOSS_LOSSY_SOURCE } from "../../core/format/tsar.js";
import { wav } from "../fixtures/sfz.js";
import { signals, aiff } from "../fixtures/samplefiles.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = root + "test/fixtures/samples/";
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const READ = `
import json, sys, hashlib
sys.path.insert(0, '/converters')
import samplefiles as S
def probe(path, frames=True):
    i = S.read_info(path)
    if isinstance(i, str):
        return json.dumps({'error': i})
    out = {k: getattr(i, k) for k in ('format', 'rate', 'channels', 'frames', 'bits', 'kind', 'lossy', 'loop', 'unity')}
    if frames:
        try:
            v = S.read_frames(i)
        except S.FormatError as e:
            out['damaged'] = str(e)
        else:
            out['digest'] = hashlib.sha256(v.astype('<f8' if i.kind == 'float' else '<i8').tobytes()).hexdigest()
            out['values'] = v.T.tolist()
    return json.dumps(out)
`;
py.runPython(READ);

/** samplefiles' reading of `bytes`: header fields, `values` per channel. */
function probe(bytes, name = "/s/x") {
  py.FS.mkdirTree("/s");
  py.FS.writeFile(name, bytes);
  const r = JSON.parse(py.runPython(`probe(${JSON.stringify(name)})`));
  py.FS.unlink(name);
  return r;
}

const ints = (a, scale = 1) => Array.from(a, (x) => Math.round(x * scale));
const sig = signals();

test("samplefiles: AIFF and AIFF-C in every layout it takes, to the value", () => {
  const m16 = ints(sig.mono);
  const cases = [
    ["AIFF 16-bit", aiff([m16]), 16, [m16]],
    ["AIFF 24-bit stereo", aiff(sig.stereo.map((c) => ints(c, 256)), { bits: 24, rate: 48000 }), 24,
      sig.stereo.map((c) => ints(c, 256))],
    ["AIFF 8-bit (signed)", aiff([m16.map((v) => v >> 8)], { bits: 8 }), 8, [m16.map((v) => v >> 8)]],
    ["AIFF 12-bit: left-justified, so read at its container's 16", aiff([m16.map((v) => v >> 4)], { bits: 12 }), 16,
      [m16.map((v) => (v >> 4) * 16)]],
    ["AIFF 32-bit", aiff([m16.map((v) => v * 65536 + 12345)], { bits: 32 }), 32, [m16.map((v) => v * 65536 + 12345)]],
    ["AIFF-C NONE, SSND offset", aiff([m16], { compression: "NONE", offset: 6 }), 16, [m16]],
    ["AIFF-C sowt (little-endian)", aiff([m16], { compression: "sowt" }), 16, [m16]],
  ];
  for (const [what, bytes, bits, want] of cases) {
    const r = probe(bytes);
    assert.equal(r.format, "aiff", what);
    assert.equal(r.kind, "int", what);
    assert.equal(r.bits, bits, what);
    assert.equal(r.lossy, false, what);
    assert.deepEqual(r.values, want, what);
  }
  const f = sig.tone.map((v) => v / 32768);
  const f32 = probe(aiff([f], { compression: "fl32", rate: 22050 }));
  assert.equal(f32.kind, "float");
  assert.equal(f32.rate, 22050, "the 80-bit rate");
  assert.deepEqual(f32.values[0], Array.from(new Float32Array(f)), "fl32: the floats as stored");
  assert.deepEqual(probe(aiff([f], { compression: "fl64" })).values[0], Array.from(f), "fl64");
  assert.match(probe(aiff([m16], { compression: "ima4" })).error, /compressed as “ima4” are not read/);
});

test("samplefiles: an AIFF's sustain loop and base note (markers sit between frames)", () => {
  const r = probe(aiff([ints(sig.mono)], { loop: [1000, 5000], baseNote: 69 }));
  assert.deepEqual(r.loop, [1000, 5000], "begin marker to end marker, end exclusive");
  assert.equal(r.unity, 69);
});

test("samplefiles: FLAC — its source's values exactly; a WAV's smpl loop from the foreign metadata", async () => {
  const mono = probe(await readFile(fixtures + "mono16-loop.flac"));
  assert.equal(mono.format, "flac");
  assert.deepEqual([mono.rate, mono.channels, mono.bits, mono.frames], [44100, 1, 16, 6000]);
  assert.deepEqual(mono.values, [ints(sig.mono)]);
  assert.deepEqual(mono.loop, [1000, 5000], "the smpl chunk flac --keep-foreign-metadata keeps");
  assert.equal(mono.unity, 69);
  const st = probe(await readFile(fixtures + "stereo24.flac"));
  assert.deepEqual([st.rate, st.channels, st.bits, st.frames], [48000, 2, 24, 3000]);
  assert.deepEqual(st.values, sig.stereo.map((c) => ints(c, 256)), "24 bits, stereo decorrelated back");
  assert.equal(st.loop, null);
});

test("samplefiles: a damaged FLAC — its MD5 says so; a cut one too", async () => {
  const good = await readFile(fixtures + "mono16-loop.flac");
  const flipped = Uint8Array.from(good);
  flipped[flipped.length - 300] ^= 0x5a;
  const r = probe(flipped);
  assert.equal(r.frames, 6000, "the header is sound");
  assert.ok(r.damaged, "but the audio is not");
  const cut = probe(good.subarray(0, good.length - 2000));
  assert.ok(cut.damaged, "a file cut short");
  assert.match(probe(good.subarray(0, 30)).error, /FLAC/, "cut inside its metadata");
});

test("samplefiles: Ogg Vorbis — within a rounding of libvorbis, the same floats anywhere", async () => {
  const r = probe(await readFile(fixtures + "tone.ogg"));
  assert.equal(r.format, "vorbis");
  assert.equal(r.kind, "float");
  assert.equal(r.lossy, true);
  assert.deepEqual([r.rate, r.channels, r.frames], [22050, 1, 6615], "trimmed to the granule positions");
  const ref = new Int16Array(new Uint8Array(await readFile(fixtures + "tone.ogg.s16")).buffer);
  assert.equal(ref.length, r.frames);
  let worst = 0;
  for (let i = 0; i < ref.length; i++) {
    const ours = Math.max(-32768, Math.min(32767, r.values[0][i] * 32768));
    worst = Math.max(worst, Math.abs(ours - ref[i]));
  }
  assert.ok(worst <= 1, `oggdec's 16 bits to within one (rounding), worst ${worst}`);
  // the decoder's own sine and transform, no libm or FFT library: CPython and
  // Pyodide give these bits (checked by hand); a change to the decoder that
  // moves them is deliberate
  assert.equal(r.digest, "9600f6537074a843944abc5dc275f618a62ba74cf474c0648c43b81fc534a5d6");
});

test("samplefiles: what it does not read says what it is", () => {
  const id3mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 2, 0, 0, 0xff, 0xfb, 0x90, 0x64]);
  assert.match(probe(id3mp3).error, /MP3/);
  const oggOpus = new Uint8Array(64);
  oggOpus.set(new TextEncoder().encode("OggS"), 0);
  assert.ok(probe(oggOpus).error, "an Ogg stream that is not Vorbis");
});

// ── through sfz2tsar ────────────────────────────────────────────────────────

const text = (s) => new TextEncoder().encode(s);

/** A folder: a looped mono sample and a 24-bit stereo one, as `kind`. */
async function library(kind) {
  const files = { "Lib/a.sfz": text(`<region> sample=mono.${kind} key=60\n<region> sample=pad.${kind} key=62\n`) };
  if (kind === "wav") {
    files["Lib/mono.wav"] = wav([sig.mono], { loop: [1000, 4999], unity: 69 });
    files["Lib/pad.wav"] = wav(sig.stereo, { rate: 48000, bits: 24 });
  } else if (kind === "flac") {
    files["Lib/mono.flac"] = await readFile(fixtures + "mono16-loop.flac");
    files["Lib/pad.flac"] = await readFile(fixtures + "stereo24.flac");
  } else {
    files["Lib/mono.aif"] = aiff([ints(sig.mono)], { loop: [1000, 5000], baseNote: 69 });
    files["Lib/pad.aif"] = aiff(sig.stereo.map((c) => ints(c, 256)), { bits: 24, rate: 48000 });
  }
  return Object.entries(files).map(([path, bytes]) => ({ path: "/sfz/" + path, bytes }));
}

/** The archive the library's job makes of /sfz/Lib, as what it plays: every program
 *  (less its ISrc, which quotes each region's own `sample=`) and every sample. */
async function playedOf(inputs) {
  const bytes = runConverter(py, { ...sfzJob("/sfz/Lib", "/out.tsar", "/out.json", "Lib", "Lib"),
    inputs, output: "/out.tsar", onLog: () => {}, cleanup: ["/out.json"] });
  const arc = await openTsar(new Blob([bytes]));
  const programs = [];
  for (let i = 0; i < arc.programs.length; i++) {
    const p = await readProgram(arc, i);
    programs.push({ ...p, sections: p.sections.filter((x) => x.fourcc !== "ISrc") });
  }
  const samples = [];
  for (let n = 0; n < arc.samples.length; n++) samples.push(await readSample(arc, n));
  return { programs, samples, losses: arc.losses };
}

test("sfz2tsar: a library in FLAC or AIFF makes the archive its WAVs make", async () => {
  const fromWav = await playedOf(await library("wav"));
  for (const kind of ["flac", "aif"]) {
    const other = await playedOf((await library(kind)).filter((f) => !f.path.endsWith(".wav")));
    assert.deepEqual(other, fromWav, `${kind}: the same programs and samples`);
  }
});

test("sfz2tsar: an Ogg Vorbis sample is a lossy source (§3.1)", async () => {
  const inputs = [
    { path: "/sfz/Ogg/tone.ogg", bytes: await readFile(fixtures + "tone.ogg") },
    { path: "/sfz/Ogg/o.sfz", bytes: text("<region> sample=tone.ogg\n") },
  ];
  const made = runConverter(py, {
    ...sfzJob("/sfz/Ogg", "/out.tsar", "/out.json", "Ogg", "Ogg"),
    inputs, output: "/out.json", onLog: () => {},
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => p.FS.readFile(part.file)),
  });
  const arc = await openTsar(made[0]);
  assert.equal(arc.programs.length, 1);
  assert.equal(arc.losses, TSAR_LOSS_8BIT | TSAR_LOSS_LOSSY_SOURCE);
});

test("sfz2tsar: a sample whose header reads but whose audio is damaged is silence, and reported", async () => {
  const bad = Uint8Array.from(await readFile(fixtures + "mono16-loop.flac"));
  bad[bad.length - 300] ^= 0x5a;
  const log = [];
  const inputs = [
    { path: "/sfz/Bad/mono.flac", bytes: bad },
    { path: "/sfz/Bad/b.sfz", bytes: text("<region> sample=mono.flac key=60\n") },
  ];
  const made = runConverter(py, {
    ...sfzJob("/sfz/Bad", "/out.tsar", "/out.json", "Bad", "Bad"),
    inputs, output: "/out.json", onLog: (l) => log.push(l),
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => p.FS.readFile(part.file)),
  });
  assert.equal(log.filter((l) => /mono\.flac: .*MD5.*written as silence/.test(l)).length, 1, "warned once");
  const arc = await openTsar(made[0]);
  assert.equal(arc.programs.length, 1, "its region is built");
  assert.match(new TextDecoder("latin1").decode(made[0]), /1 damaged sample files, written as silence \(mono\.flac\)/,
    "and the archive's comment says so");
});
