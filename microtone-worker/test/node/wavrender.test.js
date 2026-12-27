// The stereo file (item 38): written as it is rendered, it must be the bytes of
// the whole-buffer encoder (offline-render.js renderToWav), as long as it was
// asked to be, and it drives the progress callback and honours an AbortSignal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { renderToWav, WAV_CLEAN, WAV_GRITTY } from "../../core/audio/offline-render.js";
import { AUDIO_EXPORT_FORMATS, renderExportAsync, exportLimit } from "../../src/audio/surround-export.js";
import { songLength } from "../../src/convert/playorder.js";
import { documentOf } from "../../tools/flowfuzz-play.mjs";
import { WavWriter, WAV_MAX_DATA } from "../../src/audio/wavwrite.js";

const corpusDir = fileURLToPath(new URL("../corpus/", import.meta.url));
const loadWhen = () => new Document(parseTaud(readFileSync(corpusDir + "WHEN.taud"))).toRenderable(0);
const flat = (blocks) => new Uint8Array(Buffer.concat(blocks));

test("a stereo file written as it is rendered is the whole-buffer encoder's, clean and gritty", async () => {
  const doc = loadWhen();
  for (const quality of [WAV_CLEAN, WAV_GRITTY]) {
    const whole = renderToWav(doc, 0, 3.2, 48000, "fold", quality);          // 300 chunks to the frame
    const r = await renderExportAsync(doc, 0, 3.2, { format: "stereo", quality, yieldMs: 0 });
    assert.equal(r.aborted, false);
    assert.equal(r.seconds, whole.seconds);
    assert.deepEqual(flat(r.blocks), whole.bytes, quality);
  }
});

test("a file is as long as it was asked to be, whatever the engine's chunk", async () => {
  const doc = loadWhen();
  for (const format of ["stereo", "ambix1"]) {
    const r = await renderExportAsync(doc, 0, 0.7531, { format });
    assert.equal(r.frames, Math.floor(0.7531 * 48000), format);
  }
});

test("a song that halts ends its own file", async () => {
  const doc = documentOf({ speed: 6, bpm: 125, patterns: [{ "0.0": { n: 0, i: 1 } }], cues: [[0, 8, ["halt"]]] });
  const { halts, seconds } = songLength(doc, 0);
  const r = await renderExportAsync(doc.toRenderable(0), 0, seconds + 1, { format: "stereo" });
  assert.ok(halts && r.halted);
  assert.ok(r.seconds >= seconds - 1e-3 && r.seconds < seconds + 512 / 48000, `${r.seconds} s of ${seconds}`);
});

test("a render drives onProgress monotonically up to 1", async () => {
  const seen = [];
  await renderExportAsync(loadWhen(), 0, 3, { format: "stereo", yieldMs: 0, onProgress: (f) => seen.push(f) });
  assert.ok(seen.length > 1, "progress fired");
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], "monotonic");
  assert.ok(seen.every((f) => f >= 0 && f <= 1), "fractions in [0,1]");
  assert.equal(seen[seen.length - 1], 1, "reaches 1 at the end");
});

test("a render stops on an aborted signal, and has no file then", async () => {
  const ctrl = new AbortController();
  let ticks = 0;
  const r = await renderExportAsync(loadWhen(), 0, 30, {
    format: "stereo", yieldMs: 0, signal: ctrl.signal, onProgress: () => { if (++ticks === 2) ctrl.abort(); },
  });
  assert.equal(r.aborted, true);
  assert.equal(r.blocks, null);
  assert.ok(r.seconds < 30, "stopped short of the length");
});

test("packing the blocks as they come leaves the file as it is", () => {
  const block = new Float32Array(1 << 20).map((_, i) => ((i * 7919) % 2001) / 1000 - 1);
  const write = (pack) => {
    const w = new WavWriter({ channels: 2, sampleRate: 48000, bits: 24, pack });
    for (let i = 0; i < 23; i++) w.push(block, block.length / 2);            // 69 MB: two packs and a rest
    return w.finish();
  };
  let packs = 0;
  const packed = write((blocks) => { packs++; return Buffer.concat(blocks); });
  assert.equal(packs, 2);
  assert.ok(Buffer.concat(packed).equals(Buffer.concat(write(null))));
});

test("no target's longest file is past what a WAV's 32-bit sizes hold", () => {
  for (const f of AUDIO_EXPORT_FORMATS) {
    for (const rate of [32000, 44100, 48000, 96000]) {
      const bytes = exportLimit(f.id, rate) * rate * f.channels * (f.bits / 8);
      assert.ok(bytes <= WAV_MAX_DATA && bytes > WAV_MAX_DATA - 2 * rate * f.channels * (f.bits / 8), `${f.id} ${rate}`);
    }
  }
  assert.equal(exportLimit("stereo", 48000, WAV_GRITTY), 2 * exportLimit("stereo", 48000));
});
