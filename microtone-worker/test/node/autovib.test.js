// Auto-vibrato's fade-in is ONE value (src/doc/autovib.js): FastTracker 2's
// sweep or ImpulseTracker's rate, never both. The engine plays the sweep when
// both are set (envelope.c te_advance_auto_vibrato), so the editor shows one,
// writes one, and opening a project drops a rate that sits beside a sweep.

import { test } from "node:test";
import assert from "node:assert/strict";

import { makeInstPatch, writePatchesBlob, parsePatchesBlob, buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { buildIxmpSection } from "../../src/doc/ixmpsection.js";
import {
  VIB_FADE_TIME, VIB_FADE_DEPTH, vibFadeMode, vibFadePair, switchVibFade, oneVibFadeRecord, oneVibFadeBlob,
} from "../../src/doc/autovib.js";

test("the mode follows the non-zero field; both zero is Time unless Depth is held", () => {
  assert.equal(vibFadeMode(0, 0), VIB_FADE_TIME);
  assert.equal(vibFadeMode(0, 0, true), VIB_FADE_DEPTH);
  assert.equal(vibFadeMode(9, 0, true), VIB_FADE_TIME);
  assert.equal(vibFadeMode(0, 9), VIB_FADE_DEPTH);
  assert.equal(vibFadeMode(9, 9), VIB_FADE_TIME, "the sweep wins, as in the engine");
  assert.deepEqual(vibFadePair(VIB_FADE_TIME, 40), { sweep: 40, rate: 0 });
  assert.deepEqual(vibFadePair(VIB_FADE_DEPTH, 40), { sweep: 0, rate: 40 });
});

test("switching keeps the time to full depth, within 1…255", () => {
  // Sweep 64 at depth 128: full depth after 64 ticks = 128 × 256 ÷ rate → rate 512, held at 255.
  assert.deepEqual(switchVibFade(64, 0, 128, VIB_FADE_DEPTH), { sweep: 0, rate: 255 });
  // Depth $80 at rate $80: 256 ticks → sweep 255 (the most it holds).
  assert.deepEqual(switchVibFade(0, 0x80, 0x80, VIB_FADE_TIME), { sweep: 255, rate: 0 });
  // Depth 32 at rate 64: 128 ticks → sweep 128, and back again.
  assert.deepEqual(switchVibFade(0, 64, 32, VIB_FADE_TIME), { sweep: 128, rate: 0 });
  assert.deepEqual(switchVibFade(128, 0, 32, VIB_FADE_DEPTH), { sweep: 0, rate: 64 });
  // Rate 255 at depth 1: a tick and a bit → sweep 1, never 0 (that would leave Time for "none").
  assert.deepEqual(switchVibFade(0, 255, 1, VIB_FADE_TIME), { sweep: 1, rate: 0 });
  // No depth to reach: the number moves across as it is.
  assert.deepEqual(switchVibFade(30, 0, 0, VIB_FADE_DEPTH), { sweep: 0, rate: 30 });
  // Nothing to move, or no switch at all.
  assert.deepEqual(switchVibFade(0, 0, 99, VIB_FADE_DEPTH), { sweep: 0, rate: 0 });
  assert.deepEqual(switchVibFade(12, 0, 99, VIB_FADE_TIME), { sweep: 12, rate: 0 });
});

/** A plain sampled instrument with the given auto-vibrato sweep and rate. */
function record(sweep, rate) {
  const rec = new Uint8Array(256);
  rec[4] = 0; rec[5] = 1; rec[12] = 0; rec[13] = 1; rec[14] = 1;
  rec[175] = 0x40; rec[176] = sweep; rec[177] = 0x80; rec[188] = rate;
  return rec;
}

test("a record keeps its sweep and drops a rate beside it; a table metainstrument is left alone", () => {
  const both = record(20, 30);
  const out = oneVibFadeRecord(both);
  assert.notEqual(out, both);
  assert.equal(out[176], 20);
  assert.equal(out[188], 0);
  assert.equal(both[188], 30, "the input is not changed");
  for (const rec of [record(20, 0), record(0, 30), record(0, 0)]) assert.equal(oneVibFadeRecord(rec), rec);
  const meta = buildMetaRecord([makeMetaLayer(2, 255, 0, 0x20, 0xffff, 0, 255), makeMetaLayer(3, 255, 0, 0x20, 0xffff, 0, 255)]);
  meta[176] = meta[176] || 1; meta[188] = meta[188] || 1;
  assert.equal(oneVibFadeRecord(meta), meta, "a layer table's bytes are not a vibrato");
});

test("a patch blob drops each rate that sits beside a sweep, whatever else it carries", () => {
  const env = Array.from({ length: 25 }, (_, k) => ({ value: 40, offset: k }));
  const patches = [
    makeInstPatch({ vibratoSweep: 5, vibratoRate: 6, vibratoDepth: 7, vibratoSpeed: 8, vibratoWaveform: 1,
      volEnv: env, volEnvLoop: 0x2000, hasExtra: true, fadeoutStep: 3, hasChanBlock: true, chanCount: 2, chanPtrs: [0x44] }),
    makeInstPatch({ vibratoRate: 9, vibratoDepth: 1, vibratoSpeed: 1, vibratoWaveform: 0 }),
    makeInstPatch({ vibratoSweep: 11, vibratoRate: 12, vibratoDepth: 1, vibratoSpeed: 1, vibratoWaveform: 0 }),
  ];
  const blob = writePatchesBlob(patches);
  const out = parsePatchesBlob(oneVibFadeBlob(blob));
  assert.deepEqual(out.map((p) => [p.vibratoSweep, p.vibratoRate]), [[5, 0], [0, 9], [11, 0]]);
  const before = parsePatchesBlob(blob);
  out.forEach((p, i) => assert.deepEqual({ ...p, vibratoRate: 0 }, { ...before[i], vibratoRate: 0 }));
  const one = writePatchesBlob([patches[1]]);
  assert.equal(oneVibFadeBlob(one), one);
  assert.equal(oneVibFadeBlob(null), null);
});

function project(rec, blob = null) {
  const image = new Uint8Array(SAMPLEBIN_SIZE + 1024 * 256);
  image.set(rec, SAMPLEBIN_SIZE + 256);
  const ixmp = blob ? [{ instId: 1, count: parsePatchesBlob(blob).length, blob }] : [];
  return new Document({
    kind: "taud", fmtVer: 3, is64Channel: false, signature: "test          ",
    sampleInstImage: image,
    songs: [{
      numVoices: 1, bpm: 125, tickRate: 6, tuningBaseNote: 0, tuningFreq: 0, globalFlags: 0,
      globalVolume: 128, mixingVolume: 128, surroundModel: 0,
      patterns: [], cues: [new Uint16Array(64).fill(0x7fff)],
    }],
    projSections: blob ? [{ fourcc: "Ixmp", payload: buildIxmpSection(ixmp) }] : [],
    ixmp,
    meta: { projectName: "", songMeta: {} },
  });
}

test("opening a project settles each fade-in, without marking it changed, and it saves that way", () => {
  const blob = writePatchesBlob([makeInstPatch({ vibratoSweep: 3, vibratoRate: 4, vibratoDepth: 1, vibratoSpeed: 1, vibratoWaveform: 0 })]);
  const doc = project(record(20, 30), blob);
  assert.equal(doc.settleVibratoFades(), 1);
  assert.equal(doc.dirty, false);
  const inst = doc.instruments[1];
  assert.deepEqual([inst.vibratoSweep, inst.vibratoRate], [20, 0]);
  assert.deepEqual([inst.extraPatches[0].vibratoSweep, inst.extraPatches[0].vibratoRate], [3, 0]);
  assert.equal(doc.settleVibratoFades(), 0, "nothing left to do");
  const again = new Document(parseTaud(doc.toBytes()));
  assert.equal(again.instruments[1].vibratoRate, 0);
  assert.equal(again.instruments[1].extraPatches[0].vibratoRate, 0);
  // Only the patches had both: the record is left as it was.
  const doc2 = project(record(0, 30), blob);
  assert.equal(doc2.settleVibratoFades(), 1);
  assert.equal(doc2.instruments[1].vibratoRate, 30);
  assert.equal(doc2.instruments[1].extraPatches[0].vibratoRate, 0);
  assert.equal(project(record(0, 30)).settleVibratoFades(), 0);
});
