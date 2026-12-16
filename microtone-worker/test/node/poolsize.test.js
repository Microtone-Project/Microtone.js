// Item 427 — the sample pool grows from 8 MiB to 256 MiB (TAUD_FILE_FORMAT.md
// §3): the image is a pool of 8, 16, 32, 64, 128 or 256 MiB and then the
// instrument bin, the pool's size read off the image's length; a metainstrument
// is recognised by bit 31 of its sample pointer (§7); a formant instrument's
// 24-bit pointers keep what it is made of in the first 16 MiB (§7.6).
//
// Pinned here: the size rule and the image helpers, the engine playing a sample
// from above 8 MiB exactly as it plays it from the bottom, the editor growing
// the pool for an import and undo giving it back byte for byte, a save and
// reload of a grown project, the sentinel, and the formant limit.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate, imagePoolSize } from "../../core/engine/constants.js";
import { buildMetaRecord, makeMetaLayer, TaudInst } from "../../core/engine/inst.js";
import {
  SAMPLEBIN_SIZE, SAMPLEINST_SIZE, INSTBIN_SIZE, POOL_MAX, FORMANT_POOL_LIMIT,
  poolSizeFor, growImage, trimImage, instBinOffset,
} from "../../core/format/taud-const.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { planImportRegion, planSampleImport, poolFreeBytes } from "../../src/doc/bankmerge.js";
import { planPoolDefrag } from "../../src/doc/pooldefrag.js";
import { planDeleteRegion } from "../../src/doc/bankmerge.js";
import { importBankOp } from "../../src/doc/ops.js";
import { UndoStack } from "../../src/doc/undo.js";

setSamplingRate(48000);

const MiB = 1048576;
const corpusDir = fileURLToPath(new URL("../corpus/", import.meta.url));
const load = (f) => new Document(parseTaud(readFileSync(corpusDir + f)));
const enc = (s) => new TextEncoder().encode(s);

test("the pool's size is read off the image: the largest of 8…256 MiB smaller than it", () => {
  assert.equal(imagePoolSize(SAMPLEINST_SIZE), 8 * MiB);
  assert.equal(imagePoolSize(SAMPLEINST_SIZE - 1000), 8 * MiB, "a short image keeps the 8 MiB pool");
  assert.equal(imagePoolSize(0), 8 * MiB);
  for (const m of [16, 32, 64, 128, 256]) {
    assert.equal(imagePoolSize(m * MiB + INSTBIN_SIZE), m * MiB);
    assert.equal(imagePoolSize(m * MiB + 256), m * MiB, "…short of records, still that pool");
    assert.equal(imagePoolSize(m * MiB), m / 2 * MiB);
  }
  assert.equal(poolSizeFor(0), 8 * MiB);
  assert.equal(poolSizeFor(8 * MiB), 8 * MiB);
  assert.equal(poolSizeFor(8 * MiB + 1), 16 * MiB);
  assert.equal(poolSizeFor(POOL_MAX), POOL_MAX);
  assert.equal(poolSizeFor(POOL_MAX + 1), null);
});

test("growImage moves the instrument bin to the new pool's end; trimImage gives it back", () => {
  const image = new Uint8Array(SAMPLEINST_SIZE);
  image[5] = 7; image[SAMPLEBIN_SIZE - 1] = 9;
  for (let k = 0; k < INSTBIN_SIZE; k++) image[SAMPLEBIN_SIZE + k] = (k * 13) & 0xff;
  assert.equal(growImage(image, 8 * MiB), image, "nothing to grow: the same array");
  const big = growImage(image, 20 * MiB);
  assert.equal(big.length, 32 * MiB + INSTBIN_SIZE);
  assert.equal(instBinOffset(big), 32 * MiB);
  assert.deepEqual(big.subarray(0, SAMPLEBIN_SIZE), image.subarray(0, SAMPLEBIN_SIZE));
  assert.deepEqual(big.subarray(32 * MiB), image.subarray(SAMPLEBIN_SIZE));
  assert.ok(big.subarray(SAMPLEBIN_SIZE, 32 * MiB).every((b) => b === 0));
  assert.deepEqual(trimImage(big), image, "an empty top comes back off");
  big[17 * MiB] = 1;
  assert.equal(trimImage(big).length, 32 * MiB + INSTBIN_SIZE, "a byte at 17 MiB keeps the 32 MiB pool");
  assert.equal(trimImage(big, 900 * MiB), big, "a junk record far past every pool keeps the pool, never grows it");
  assert.equal(trimImage(image), image);
  assert.throws(() => growImage(image, POOL_MAX + 1));
});

/** A looping 256-frame saw at `ptr`, played by the record in slot 1. */
function sawImage(poolSize, ptr) {
  const image = new Uint8Array(poolSize + INSTBIN_SIZE);
  for (let i = 0; i < 256; i++) image[ptr + i] = 16 + (i * 7) % 224;
  const rec = new Uint8Array(256);
  const dv = new DataView(rec.buffer);
  dv.setUint32(0, ptr, true);
  dv.setUint16(4, 256, true);   // length
  dv.setUint16(6, 32000, true); // rate at C4
  dv.setUint16(12, 256, true);  // loop end
  rec[14] = 1;                  // forward loop
  rec[21] = 0x3f;               // volume envelope node 0: full
  rec[171] = 255; rec[196] = 255;
  image.set(rec, poolSize + 256);
  return image;
}

function jamRender(image, slot = 1) {
  const eng = new TaudEngine();
  eng.uploadSampleInstBlob(image);
  eng.setMasterVolume(0, 255);
  eng.jamNote(0, eng.jamVoice(0), 0x5000, slot, false);
  const out = new Uint8Array(TRACKER_CHUNK * 2);
  const all = [];
  for (let i = 0; i < 40; i++) { eng.renderChunk(0, out); all.push(...out); }
  return Uint8Array.from(all);
}

test("the engine plays a sample above 8 MiB exactly as it plays it at the bottom", () => {
  const low = jamRender(sawImage(8 * MiB, 0x100));
  assert.ok(new Set(low).size > 8, "the saw sounds");
  for (const [pool, ptr] of [[16 * MiB, 12 * MiB], [64 * MiB, 40 * MiB + 3], [256 * MiB, 256 * MiB - 256]]) {
    assert.deepEqual(jamRender(sawImage(pool, ptr)), low, `a ${pool / MiB} MiB pool, the saw at ${ptr}`);
  }
  // …and a pointer past the pool reads $00, as the empty pool does, not
  // someone else's bytes
  const at = (ptr) => {
    const image = sawImage(8 * MiB, 0x100);
    new DataView(image.buffer).setUint32(8 * MiB + 256, ptr, true);
    return jamRender(image);
  };
  assert.deepEqual(at(12 * MiB), at(4 * MiB), "12 MiB in an 8 MiB pool reads as its empty bytes");
});

test("a metainstrument is bit 31 of the pointer: $FFFF in the high half or not", () => {
  const image = sawImage(8 * MiB, 0x100);
  const meta = buildMetaRecord([makeMetaLayer(1, 255, 0, 0x0000, 0xffff, 0, 63)]);
  assert.deepEqual([meta[2], meta[3]], [0xff, 0xff], "a writer still writes $FFFF");
  image.set(meta, 8 * MiB + 2 * 256);
  const reference = jamRender(image, 2);
  assert.ok(new Set(reference).size > 8);
  const other = Uint8Array.from(meta);
  other[2] = 0x00; other[3] = 0x80;        // bit 31 alone
  image.set(other, 8 * MiB + 2 * 256);
  assert.deepEqual(jamRender(image, 2), reference, "the engine reads bit 31");
  const inst = new TaudInst(2);
  inst.loadRecord(other);
  assert.ok(inst.isMeta, "…and so does the editor");
  const plain = Uint8Array.from(other);
  plain[3] = 0x7f;                          // bit 31 clear: a pointer, way past any pool
  inst.loadRecord(plain);
  assert.ok(!inst.isMeta);
});

test("an import past 8 MiB grows the pool; a save keeps it; undo gives it back byte for byte", () => {
  const doc = load("WHEN.taud");
  const before = doc.toBytes();
  assert.equal(doc.poolSize, 8 * MiB);
  const undo = new UndoStack(doc);
  const pcm = new Uint8Array(9 * MiB).map((_, i) => 128 + ((i >> 6) & 31));
  const plan = planImportRegion(doc, { channels: [pcm], rate: 16000, nameBytes: enc("long") });
  assert.equal(plan.error, undefined, plan.error);
  undo.apply(importBankOp(plan));
  const region = doc.sampleRegions().find((r) => r.len === pcm.length);
  assert.ok(region, "the region is there");
  const grown = poolSizeFor(region.ptr + region.len);
  assert.ok(grown > 8 * MiB);
  assert.equal(doc.poolSize, grown, "the smallest pool that holds what was there and 9 MiB more");
  assert.deepEqual(doc.sampleBin.subarray(region.ptr, region.ptr + 64), pcm.subarray(0, 64));
  assert.ok(poolFreeBytes(doc) > 200 * MiB, "the room is the largest pool's");

  const bytes = doc.toBytes();
  const back = new Document(parseTaud(bytes));
  assert.equal(back.sampleInstImage.length, grown + INSTBIN_SIZE);
  assert.equal(back.poolSize, grown);
  assert.deepEqual(back.sampleRegions().map((r) => [r.ptr, r.len]), doc.sampleRegions().map((r) => [r.ptr, r.len]));
  for (const s of doc.usedInstrumentSlots()) assert.deepEqual(back.instRecordBytes(s), doc.instRecordBytes(s), `slot ${s}`);
  assert.deepEqual(back.sampleBin.subarray(region.ptr, region.ptr + pcm.length), pcm);

  undo.undo();
  assert.equal(doc.poolSize, 8 * MiB, "undo gives the room back");
  assert.deepEqual(doc.toBytes(), before);
  undo.redo();
  assert.equal(doc.poolSize, grown);

  // Deleting the recording and packing the pool brings it down again.
  const del = planDeleteRegion(doc, region);
  assert.equal(del.error, undefined, del.error);
  undo.apply(importBankOp(del));
  const pack = planPoolDefrag(doc);
  if (!pack.noop) undo.apply(importBankOp(pack));
  assert.equal(doc.poolSize, 8 * MiB, "a packed pool comes back down");
});

test("a formant instrument's sample stays in the first 16 MiB", () => {
  const doc = load("WHEN.taud");
  const undo = new UndoStack(doc);
  const used = Math.max(...doc.sampleList().map((e) => e.ptr + e.len));
  // A recording that fills the pool up to the formant limit.
  const fill = planImportRegion(doc, { channels: [new Uint8Array(FORMANT_POOL_LIMIT - used).fill(0x90)], rate: 16000 });
  assert.equal(fill.error, undefined, fill.error);
  undo.apply(importBankOp(fill));
  const pcm = Uint8Array.from({ length: 128 }, (_, i) => 128 + Math.round(90 * Math.sin(i / 20)));
  const held = planSampleImport(doc, { pcm, rate: 33488, loop: true, nameBytes: enc("cycle"), limit: FORMANT_POOL_LIMIT });
  assert.ok(held.error, "no room below 16 MiB");
  const free = planSampleImport(doc, { pcm, rate: 33488, loop: true, nameBytes: enc("cycle") });
  assert.equal(free.error, undefined, free.error);
  assert.ok(free.samples[0].ptr >= FORMANT_POOL_LIMIT, "an ordinary sample goes above");
  undo.apply(importBankOp(free));
  assert.equal(doc.poolSize, 32 * MiB);
});
