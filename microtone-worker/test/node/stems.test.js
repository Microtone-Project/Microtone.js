// Stem export (item 93): the mixer tap must be inert, the tracks must partition
// the mix exactly, percussion must split per drum, and the 24-bit mono WAV +
// stored ZIP must be readable by a third party (fflate's own unzip).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { unzipSync } from "../../core/vendor/fflate.esm.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { TRACKER_CHUNK, SAMPLING_RATE } from "../../core/engine/constants.js";
import {
  StemBus, StemZip, renderStemsAsync, zipStems, labelStems,
  sanitiseName, stemFileName,
} from "../../src/audio/stem-export.js";

import { encodeWavBuffer } from "../../src/audio/wavwrite.js";

const corpusDir = fileURLToPath(new URL("../corpus/", import.meta.url));
const load = (name) => new Document(parseTaud(readFileSync(corpusDir + name + ".taud")));
const renderable = (name) => load(name).toRenderable(0);

/** Render `seconds` with a stem bus attached, returning the device output too. */
function renderWithBus(docLike, seconds, perVoice) {
  const eng = new TaudEngine();
  loadIntoEngine(eng, docLike, 0);
  const nChunks = Math.ceil((seconds * SAMPLING_RATE) / TRACKER_CHUNK);
  const bus = new StemBus(eng, perVoice, nChunks * TRACKER_CHUNK);
  bus.attach();
  const chunk = new Uint8Array(TRACKER_CHUNK * 2);
  const u8 = new Uint8Array(nChunks * TRACKER_CHUNK * 2);
  const f32 = new Float32Array(nChunks * TRACKER_CHUNK * 2);
  const ts = eng.playheads[0].trackerState;
  eng.setCuePosition(0, 0);
  eng.play(0);
  let frames = 0;
  for (let c = 0; c < nChunks; c++) {
    bus.base = frames;
    if (!eng.isPlaying(0) || eng.renderChunk(0, chunk) === null) break;
    u8.set(chunk, c * TRACKER_CHUNK * 2);
    for (let n = 0; n < TRACKER_CHUNK; n++) {
      f32[(c * TRACKER_CHUNK + n) * 2] = ts.mixLeft[n];
      f32[(c * TRACKER_CHUNK + n) * 2 + 1] = ts.mixRight[n];
    }
    frames += TRACKER_CHUNK;
  }
  bus.detach();
  return { stems: bus.finish(), frames, u8: u8.subarray(0, frames * 2), f32: f32.subarray(0, frames * 2) };
}

test("attaching a stem bus leaves the main render bit-identical", () => {
  for (const name of ["WHEN", "Onestop"]) {
    const doc = renderable(name);
    const eng = new TaudEngine();
    loadIntoEngine(eng, doc, 0);
    const plain = renderSong(eng, 4);
    for (const perVoice of [false, true]) {
      const tapped = renderWithBus(renderable(name), 4, perVoice);
      assert.equal(tapped.frames, plain.frames, `${name} frame count`);
      assert.deepEqual(tapped.u8, plain.u8, `${name} u8 output (perVoice=${perVoice})`);
      assert.deepEqual(tapped.f32, plain.f32, `${name} f32 mix bus (perVoice=${perVoice})`);
    }
  }
});

test("stems partition the same signal in both arrangements", () => {
  // Per-voice and per-instrument slice the SAME set of voice contributions, so
  // their sample-wise totals must agree (float grouping order aside).
  const byInst = renderWithBus(renderable("Onestop"), 4, false);
  const byVoice = renderWithBus(renderable("Onestop"), 4, true);
  assert.ok(byInst.stems.length > 1 && byVoice.stems.length > 1, "several tracks each way");

  let worst = 0;
  let energy = 0;
  for (let i = 0; i < byInst.frames; i++) {
    let a = 0;
    let b = 0;
    for (const s of byInst.stems) a += s.buf[i];
    for (const s of byVoice.stems) b += s.buf[i];
    worst = Math.max(worst, Math.abs(a - b));
    energy += Math.abs(a);
  }
  assert.ok(energy > 0, "the render was not silent");
  assert.ok(worst < 1e-5, `totals agree (worst delta ${worst})`);
});

test("a silent channel gets no track, and per-voice tracks stay on their channel", () => {
  const r = renderWithBus(renderable("WHEN"), 4, true);
  const channels = r.stems.map((s) => s.channel);
  assert.deepEqual(channels, [...channels].sort((a, b) => a - b), "ordered by channel");
  assert.equal(new Set(channels).size, channels.length, "one track per channel");
  for (const s of r.stems) assert.ok(s.peak > 0, `channel ${s.channel} is audible`);
});

test("a percussion instrument splits into one track per drum", () => {
  // Onestop is a GM MIDI conversion: its drum kit is a percussion-flagged
  // instrument whose sub-instruments/patches are the individual drums.
  const doc = load("Onestop");
  const r = renderWithBus(doc.toRenderable(0), 20, false);
  const rectOf = (s) => {
    const p = doc.instruments[s.sub].extraPatches[s.patchIdx];
    return `${p.pitchStart}..${p.pitchEnd}`;
  };
  const percTops = new Set();
  for (const s of r.stems) if (s.split) percTops.add(s.top);
  assert.ok(percTops.size > 0, "a percussion instrument sounded");
  for (const top of percTops) {
    const drums = r.stems.filter((s) => s.top === top);
    assert.ok(drums.length > 1, `slot ${top} split into ${drums.length} tracks`);
    // One track per DRUM: a kick layered from two metainstrument sub-instruments
    // is one track, not two, so the pitch rects must all be distinct.
    const rects = drums.map(rectOf);
    assert.equal(new Set(rects).size, rects.length, "no drum is split across tracks");
    assert.ok(drums.every((s) => s.patchIdx >= 0), "every drum track came from a patch");
  }
  // Non-percussion instruments stay whole, one track each.
  const melodic = r.stems.filter((s) => !s.split).map((s) => s.top);
  assert.equal(new Set(melodic).size, melodic.length, "one track per melodic instrument");
});

test("labels name melodic tracks by instrument and drums by sample", () => {
  const doc = load("Onestop");
  const r = renderWithBus(doc.toRenderable(0), 8, false);
  labelStems(r.stems, doc, "instrument");
  for (const s of r.stems) {
    assert.match(s.label, /^I[0-9A-F]{2} .+/, `label "${s.label}"`);
    assert.equal(s.label, sanitiseName(s.label), "labels are already filename-safe");
  }
  const names = r.stems.map((s) => s.label);
  assert.equal(new Set(names).size, names.length, "labels are unique");

  const v = renderWithBus(doc.toRenderable(0), 4, true);
  labelStems(v.stems, doc, "voice");
  for (const s of v.stems) assert.match(s.label, /^Lane\d\d/, `lane label "${s.label}"`);
});

test("sanitiseName strips path separators and keeps non-ASCII", () => {
  assert.equal(sanitiseName("Lead/Bass:2"), "Lead Bass 2");
  assert.equal(sanitiseName("../../etc/passwd"), "etc passwd");
  assert.equal(sanitiseName("  "), "track");
  assert.equal(sanitiseName("", "fallback"), "fallback");
  assert.equal(sanitiseName("피아노"), "피아노");
  assert.equal(sanitiseName("\\u D0DC"[0] + "a"), "a"); // stray escape debris
  assert.equal(stemFileName("song", 3, "Kick Drum 1"), "song_03_Kick Drum 1.wav");
  assert.equal(stemFileName("song", 12, "Hat/Open"), "song_12_Hat Open.wav");
});

/** A mono track as the export writes it. */
const wav24 = (f32) => encodeWavBuffer(f32, { channels: 1, sampleRate: 48000, bits: 24 });

test("a track is a 24-bit 48 kHz mono WAV of exact samples", () => {
  const src = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
  const wav = wav24(src);
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), "WAVE");
  assert.equal(dv.getUint16(20, true), 1, "PCM");
  assert.equal(dv.getUint16(22, true), 1, "mono");
  assert.equal(dv.getUint32(24, true), 48000, "48 kHz");
  assert.equal(dv.getUint32(28, true), 48000 * 3, "byte rate");
  assert.equal(dv.getUint16(32, true), 3, "block align");
  assert.equal(dv.getUint16(34, true), 24, "24 bits");
  assert.equal(dv.getUint32(40, true), src.length * 3, "data size");
  assert.equal(wav.length % 2, 0, "RIFF word alignment");

  const sample = (i) => {
    const o = 44 + i * 3;
    const u = wav[o] | (wav[o + 1] << 8) | (wav[o + 2] << 16);
    return u >= 0x800000 ? u - 0x1000000 : u;
  };
  assert.equal(sample(0), 0);
  assert.equal(sample(1), Math.round(0.5 * 8388607));
  assert.equal(sample(2), Math.round(-0.5 * 8388607)); // half-up, like the 16-bit encoder
  assert.equal(sample(3), 8388607, "+1.0 is full scale");
  assert.equal(sample(4), -8388607);
  assert.equal(sample(5), 8388607, "clamped");
  assert.equal(sample(6), -8388607, "clamped");
});

test("zipStems produces an archive fflate can read back", () => {
  const files = [
    { name: "song_01_Piano.wav", bytes: wav24(new Float32Array([0.25, -0.25])) },
    { name: "song_02_피아노.wav", bytes: wav24(new Float32Array([0.5])) },
  ];
  const out = unzipSync(new Uint8Array(Buffer.concat(zipStems(files))));
  assert.deepEqual(Object.keys(out).sort(), files.map((f) => f.name).sort());
  for (const f of files) assert.deepEqual(out[f.name], f.bytes, `${f.name} round-trips byte-exact`);
});

test("a file given in parts, Blobs among them, is the file given whole", async () => {
  const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37) & 255);
  const whole = new StemZip(), parts = new StemZip();
  whole.addFile("a.wav", bytes);
  await parts.addParts("a.wav", [bytes.subarray(0, 44), new Blob([bytes.subarray(44, 3000)]), bytes.subarray(3000)]);
  parts.time = whole.time; parts.date = whole.date;
  const flat = async (chunks) => new Uint8Array(await new Blob(chunks).arrayBuffer());
  const out = unzipSync(await flat(parts.finish()));
  assert.deepEqual(out["a.wav"], bytes);
  assert.equal(parts.entries[0].shared[4][1], whole.entries[0].shared[4][1], "the same sum");
});

test("an archive past 4 GB is a ZIP64 one: no offset wraps round", () => {
  const zip = new StemZip(), five = 5 * 2 ** 30;
  zip.addFile("near.wav", new Uint8Array([1, 2, 3]));
  zip.size = five;                                    // as if gigabytes had gone in here
  zip.addFile("far.wav", new Uint8Array([4, 5]));
  const dirAt = zip.size, tail = Buffer.concat(zip.finish().slice(4)), dv = new DataView(tail.buffer, tail.byteOffset, tail.length);
  const far = 46 + 8;                                 // the second entry
  assert.equal(dv.getUint32(0, true), 0x02014b50);
  assert.deepEqual([dv.getUint32(42, true), dv.getUint16(30, true)], [0, 0], "a file near the start stays as it was");
  assert.equal(dv.getUint32(far, true), 0x02014b50);
  assert.equal(dv.getUint32(far + 42, true), 0xffffffff);
  assert.deepEqual([dv.getUint16(far + 53, true), dv.getUint16(far + 55, true), Number(dv.getBigUint64(far + 57, true))], [1, 8, five]);
  const end = tail.length - 22, locator = end - 20, end64 = locator - 56;
  assert.equal(dv.getUint32(end, true), 0x06054b50);
  assert.deepEqual([dv.getUint16(end + 10, true), dv.getUint32(end + 16, true)], [2, 0xffffffff]);
  assert.equal(dv.getUint32(locator, true), 0x07064b50);
  assert.equal(Number(dv.getBigUint64(locator + 8, true)), dirAt + end64, "the locator points at the ZIP64 end record");
  assert.equal(dv.getUint32(end64, true), 0x06064b50);
  assert.deepEqual([Number(dv.getBigUint64(end64 + 32, true)), Number(dv.getBigUint64(end64 + 48, true))], [2, dirAt]);
});

/** The audio of a track's file. */
const samplesOf = (stem) => {
  const wav = Buffer.concat(stem.blocks);
  assert.equal(wav.toString("latin1", 36, 40), "data");
  return wav.subarray(44, 44 + wav.readUInt32LE(40));
};

test("renderStemsAsync is as long as it was asked to be, reports progress and can be aborted", async () => {
  const doc = renderable("WHEN");
  const r = await renderStemsAsync(doc, 0, 2.0071, { mode: "instrument", yieldMs: 0 });
  assert.ok(r.stems.length > 0, "produced tracks");
  assert.equal(r.frames, Math.floor(2.0071 * SAMPLING_RATE), "as the mixdown is (surround-export.js)");
  for (const s of r.stems) assert.equal(samplesOf(s).length, r.frames * 3, "every track is the whole render");

  const ctrl = new AbortController();
  let ticks = 0;
  const aborted = await renderStemsAsync(doc, 0, 60, {
    yieldMs: 0,
    signal: ctrl.signal,
    onProgress: () => { if (++ticks === 2) ctrl.abort(); },
  });
  assert.equal(aborted.aborted, true);
  assert.deepEqual(aborted.stems, []);
});

test("tracks written window by window are the ones gathered whole, those that come in late too", async () => {
  const seconds = 480 * TRACKER_CHUNK / SAMPLING_RATE; // 5.1 s: three windows and a part
  for (const mode of ["voice", "instrument"]) {
    const whole = renderWithBus(renderable("Onestop"), seconds, mode === "voice");
    const r = await renderStemsAsync(renderable("Onestop"), 0, seconds, { mode, yieldMs: 1000 });
    assert.equal(r.stems.length, whole.stems.length);
    let late = 0;
    r.stems.forEach((s, k) => {
      const want = Buffer.from(wav24(whole.stems[k].buf)).subarray(44, 44 + r.frames * 3);
      assert.ok(samplesOf(s).equals(want), `${mode} track ${k}`);
      if (whole.stems[k].buf.findIndex((v) => v !== 0) >= 128 * TRACKER_CHUNK) late++;
    });
    assert.ok(late > 0, `${mode}: a track that begins after the first window`);
  }
});

test("stem content is the pre-pan voice signal (a hard-panned voice keeps full level)", async () => {
  // WHEN's lanes carry real pan values; the stem must not be attenuated by
  // the pan law, so its peak is >= the peak of either mix side it feeds.
  const doc = renderable("WHEN");
  const r = renderWithBus(doc, 4, true);
  let mixPeak = 0;
  for (let i = 0; i < r.f32.length; i++) mixPeak = Math.max(mixPeak, Math.abs(r.f32[i]));
  const stemTotal = r.stems.reduce((a, s) => a + s.peak, 0);
  assert.ok(stemTotal >= mixPeak, "pre-pan tracks are at least as loud as the mix");
});
