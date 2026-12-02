// Overlapping Ixmp patches: first match, round robin, random (file format
// §9.10 the entry header's mode, §9.11 alternatives and fallback patches;
// engine spec "Choosing the patch"). The engine's own trigger path is driven
// through jam notes, and each voice's activePatchIndex says which patch it
// sounded.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { TaudEngine } from "../../core/engine/engine.js";
import { setSamplingRate } from "../../core/engine/constants.js";
import {
  makeInstPatch, writePatchesBlob, parsePatchesBlob, TaudInst,
  PATCH_MODE_FIRST, PATCH_MODE_ROUND_ROBIN, PATCH_MODE_RANDOM,
} from "../../core/engine/inst.js";
import { parseIxmpSection, parseTaud } from "../../core/format/taud-parse.js";
import { buildIxmpSection } from "../../src/doc/ixmpsection.js";
import { Document } from "../../src/doc/document.js";
import { planIxmpCleanup } from "../../src/doc/cleanup.js";
import { setInstPatchesOp } from "../../src/doc/ops.js";
import { UndoStack } from "../../src/doc/undo.js";

setSamplingRate(32000);

const C4 = 0x5000;
const D4 = 0x5000 + Math.round(2 * 4096 / 12);
const C2 = 0x3000;

/** A patch over the base sample on pitches lo…hi (note words). */
const zone = (lo, hi, extra = {}) => makeInstPatch({
  pitchStart: lo, pitchEnd: hi, volumeStart: 0, volumeEnd: 63,
  samplePtr: 0, sampleLength: 256, loopEnd: 256, samplingRate: 32000, loopMode: 1, ...extra,
});

/** An engine whose instrument 1 has `patches` in `mode`. */
function engineWith(patches, mode, seed = 1) {
  const eng = new TaudEngine();
  eng._x.tw_seed(eng._e, seed);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(4, 256); w16(6, 32000); w16(12, 256);
  rec[14] = 1; rec[171] = 255; rec[182] = 0xff; rec[196] = 255;
  eng.uploadInstrument(1, rec);
  eng.uploadInstrumentPatches(1, writePatchesBlob(patches), mode);
  return eng;
}

/** The patch index each of `notes` sounds, struck one after another. */
function strike(eng, notes) {
  const vi = eng.jamVoice(0);
  return notes.map((n) => {
    eng.jamNote(0, vi, n, 1);
    return eng.playheads[0].trackerState.voices[vi].activePatchIndex;
  });
}

const three = () => [zone(0x20, 0xffff), zone(0x20, 0xffff), zone(0x20, 0xffff)];

test("first match (mode 0): the first patch that contains the note, every time", () => {
  const eng = engineWith(three(), PATCH_MODE_FIRST);
  assert.equal(eng.instruments[1].patchMode, 0);
  assert.deepEqual(strike(eng, Array(5).fill(C4)), [0, 0, 0, 0, 0]);
});

test("round robin: the alternatives in list order, and a playback starts again from the first", () => {
  const eng = engineWith(three(), PATCH_MODE_ROUND_ROBIN);
  assert.equal(eng.instruments[1].patchMode, 1);
  assert.deepEqual(strike(eng, Array(7).fill(C4)), [0, 1, 2, 0, 1, 2, 0]);
  eng.setTrackerRow(0, 0);   // every playback start resets the turns
  assert.deepEqual(strike(eng, [C4, C4]), [0, 1]);
});

test("round robin: each group of alternatives keeps its own turn", () => {
  // C4 and D4 each have two samples; struck alternately, each still rotates —
  // one counter for the whole instrument would leave C4 on its first sample.
  const eng = engineWith([
    zone(0x5000, 0x50ff), zone(0x5000, 0x50ff),
    zone(0x5100, 0x53ff), zone(0x5100, 0x53ff),
  ], PATCH_MODE_ROUND_ROBIN);
  assert.deepEqual(strike(eng, [C4, D4, C4, D4, C4, D4]), [0, 2, 1, 3, 0, 2]);
});

test("round robin over a partial overlap: the alternatives are the patches containing the note", () => {
  // Patch 1 covers only C4's octave: C2 has one alternative, C4 two.
  const eng = engineWith([zone(0x20, 0xffff), zone(0x5000, 0x5fff)], PATCH_MODE_ROUND_ROBIN);
  assert.deepEqual(strike(eng, [C2, C2, C2]), [0, 0, 0]);
});

test("random: never the same alternative twice in a row, every one used, reproducible from the seed", () => {
  const run = (seed) => strike(engineWith([...three(), zone(0x20, 0xffff)], PATCH_MODE_RANDOM, seed), Array(400).fill(C4));
  const a = run(7);
  for (let i = 1; i < a.length; i++) assert.notEqual(a[i], a[i - 1], `strike ${i} repeats`);
  const counts = [0, 0, 0, 0];
  for (const k of a) counts[k]++;
  for (const c of counts) assert.ok(c > 60 && c < 140, `roughly uniform: ${counts}`);
  assert.deepEqual(run(7), a, "same seed, same choices");
  assert.notDeepEqual(run(8), a);
  // The first note of a playback is drawn too, not always the first patch.
  const firsts = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => run(s)[0]));
  assert.ok(firsts.size > 1, `first strikes: ${[...firsts]}`);
});

test("a fallback patch sounds only where no ordinary patch does, and never takes a turn", () => {
  // The fallback is FIRST in the list and covers everything.
  const patches = [zone(0x20, 0xffff, { fallback: true }), zone(0x5000, 0x5fff), zone(0x5000, 0x5fff)];
  for (const mode of [PATCH_MODE_FIRST, PATCH_MODE_ROUND_ROBIN, PATCH_MODE_RANDOM]) {
    const eng = engineWith(patches, mode);
    const at = strike(eng, [C4, C4, C4, C4, C2, C2]);
    assert.ok(at.slice(0, 4).every((k) => k === 1 || k === 2), `mode ${mode}: C4 plays an ordinary patch: ${at}`);
    assert.deepEqual(at.slice(4), [0, 0], `mode ${mode}: C2, where no ordinary patch is, plays the fallback`);
  }
});

test("mode 3 is reserved and plays as first match", () => {
  const eng = engineWith(three(), 3);
  assert.equal(eng.instruments[1].patchMode, 0);
  assert.deepEqual(strike(eng, [C4, C4]), [0, 0]);
});

test("the wire: the fallback bit (version byte bit 6) and the mode (entry header byte 3 bits 2…3) round-trip", () => {
  const blob = writePatchesBlob([zone(0x20, 0xffff), zone(0x20, 0xffff, { fallback: true })]);
  assert.equal(blob[0] & 0x40, 0);
  const back = parsePatchesBlob(blob);
  assert.deepEqual(back.map((p) => p.fallback), [false, true]);
  assert.equal(back[1].pitchEnd, 0xffff, "the bit is the flag alone");
  const entries = [
    { instId: 0x201, count: 2, blob, mode: PATCH_MODE_RANDOM },
    { instId: 5, count: 2, blob, mode: PATCH_MODE_ROUND_ROBIN },
    { instId: 6, count: 2, blob },
  ];
  const payload = buildIxmpSection(entries);
  assert.equal(payload[3], 0x02 | (2 << 2), "instrument bits 8…9 and the mode share byte 3");
  assert.deepEqual(parseIxmpSection(payload).map((e) => [e.instId, e.mode]), [[0x201, 2], [5, 1], [6, 0]]);
});

test("the page's model: resolvePatches lists the alternatives, resolvePatch the first turn", () => {
  const inst = new TaudInst(1);
  inst.extraPatches = [zone(0x20, 0xffff, { fallback: true }), zone(0x5000, 0x5fff), zone(0x5000, 0x5fff)];
  inst.patchMode = PATCH_MODE_FIRST;
  assert.deepEqual(inst.resolvePatches(C4, 63), [inst.extraPatches[1]]);
  inst.patchMode = PATCH_MODE_ROUND_ROBIN;
  assert.deepEqual(inst.resolvePatches(C4, 63), inst.extraPatches.slice(1));
  assert.equal(inst.resolvePatch(C4, 63), inst.extraPatches[1]);
  assert.deepEqual(inst.resolvePatches(C2, 63), [inst.extraPatches[0]]);
});

const root = fileURLToPath(new URL("../../", import.meta.url));
const loadWhen = () => new Document(parseTaud(readFileSync(root + "test/corpus/WHEN.taud")));

test("the document: a mode is saved, survives a patch edit, and its alternatives survive cleanup", () => {
  const doc = loadWhen();
  const slot = doc.selectableInstrumentSlots()[0];
  const patches = [zone(0x1000, 0x8000), zone(0x2000, 0x3000), zone(0x1000, 0x8000), zone(0x20, 0xffff, { fallback: true })];
  const undo = new UndoStack(doc);
  undo.apply(setInstPatchesOp(slot, writePatchesBlob(patches), undefined, null, PATCH_MODE_ROUND_ROBIN));
  assert.equal(doc.instruments[slot].patchMode, 1);
  // An edit that does not name a mode keeps it.
  undo.apply(setInstPatchesOp(slot, writePatchesBlob(patches.slice(0, 3).concat([patches[3]]))));
  assert.equal(doc.instruments[slot].patchMode, 1);
  const reread = new Document(parseTaud(doc.toBytes()));
  assert.equal(reread.instruments[slot].patchMode, 1, "saved in the Ixmp entry header");
  assert.deepEqual(reread.instruments[slot].extraPatches.map((p) => p.fallback), [false, false, false, true]);

  // Cleanup: patch 1 lies inside patch 0, which would hide it in first match;
  // in round robin it is an alternative. The fallback is covered only where
  // the ordinary patches are, so it stays too.
  const plan = planIxmpCleanup(reread);
  const kept = plan.noop ? reread.instruments[slot].extraPatches
    : plan.ixmp.find((e) => (e.instId & 0x3ff) === slot);
  assert.ok(plan.noop || kept.count === 4, "every alternative kept");
  if (!plan.noop) assert.equal(kept.mode, 1, "and the mode with them");

  undo.undo();
  undo.undo();
  assert.equal(doc.instruments[slot].patchMode, 0, "undo puts the mode back");
});

test("cleanup in first match still drops a patch an earlier one hides, and a fully covered fallback", () => {
  const doc = loadWhen();
  const slot = doc.selectableInstrumentSlots()[0];
  const patches = [zone(0x20, 0xffff), zone(0x2000, 0x3000), zone(0x4000, 0x5000, { fallback: true })];
  new UndoStack(doc).apply(setInstPatchesOp(slot, writePatchesBlob(patches)));
  const plan = planIxmpCleanup(doc);
  const entry = plan.ixmp.find((e) => (e.instId & 0x3ff) === slot);
  assert.equal(entry.count, 1);
  for (const mode of [PATCH_MODE_ROUND_ROBIN, PATCH_MODE_RANDOM]) {
    new UndoStack(doc).apply(setInstPatchesOp(slot, writePatchesBlob(patches), undefined, null, mode));
    const p = planIxmpCleanup(doc);
    const e = p.ixmp.find((x) => (x.instId & 0x3ff) === slot);
    assert.equal(e.count, 2, `mode ${mode}: the inner patch is an alternative; the covered fallback still goes`);
  }
});

test("a note re-bound without a trigger keeps the alternative it sounds (a glide, a lone instrument byte)", async () => {
  const { TRACKER_CHUNK } = await import("../../core/engine/constants.js");
  const { EffectOp } = await import("../../core/engine/tables.js");
  for (const mode of [PATCH_MODE_ROUND_ROBIN, PATCH_MODE_RANDOM]) {
    const eng = engineWith(three(), mode, 3);
    const pat = new Uint8Array(512);
    for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
    const cell = (r, note, op = 0, arg = 0) => {
      pat[r * 8] = note & 0xff; pat[r * 8 + 1] = note >> 8; pat[r * 8 + 2] = 1;
      pat[r * 8 + 5] = op; pat[r * 8 + 6] = arg & 0xff; pat[r * 8 + 7] = arg >> 8;
    };
    cell(0, C4);                          // a trigger: takes a turn
    cell(1, D4, EffectOp.OP_G, 0x0100);   // a glide naming the instrument: re-binds
    cell(2, 0);                           // the instrument byte alone: re-binds
    cell(3, C4);                          // a trigger again: the next turn
    eng.uploadPattern(0, pat);
    const cue = new Uint8Array(64);
    for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
    cue[0] = 0; cue[1] = 0;
    eng.uploadCue(0, cue);
    eng.setBPM(0, 125); eng.setTickRate(0, 6); eng.setMasterVolume(0, 255);
    eng.setCuePosition(0, 0); eng.play(0);
    const voice = eng.playheads[0].trackerState.voices[0];
    const out = new Uint8Array(TRACKER_CHUNK * 2);
    const rowFrames = 6 * 0.02 * 32000;
    let done = 0;
    const at = (row) => {
      while (done < (row + 0.5) * rowFrames) { eng.renderChunk(0, out); done += TRACKER_CHUNK; }
      return voice.activePatchIndex;
    };
    const first = at(0);
    assert.equal(at(1), first, `mode ${mode}: the glide keeps the sample`);
    assert.equal(at(2), first, `mode ${mode}: the lone instrument byte keeps it`);
    assert.notEqual(at(3), first, `mode ${mode}: the next trigger takes the next turn`);
  }
});
