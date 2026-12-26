// Sample loop lists — the `ILup` section (file format §9.23, engine spec §8.2
// "Loop lists"): a record's or a patch's sample plays a list of loops, each in
// a phase of the note and for a count. Impulse Tracker's sustain loop and loop
// are the list [sustain, held only], [loop, after release only].
//
// Every engine check goes through the host API on TaudEngine; a voice's
// playhead moves one frame an output sample (32 kHz engine, 32 kHz sample at C4).

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { makeInstPatch, writePatchesBlob } from "../../core/engine/inst.js";
import { engineParts } from "../fixtures/engine-parts.js";
import {
  buildLoopsSection, parseLoopsSection, loopsGuard, ILUP_RECORD,
  LOOP_FORWARD, LOOP_PINGPONG, PHASE_ALWAYS, PHASE_HELD, PHASE_RELEASED,
} from "../../core/format/loops-section.js";

setSamplingRate(32000);

const C4 = 0x5000;
const LEN = 4000;
const w16 = (rec, o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };

/** A record over a LEN-frame sample at 0 whose sixteen-bit loop is
 *  `loopStart`…`loopEnd` in `loopMode` (byte 14's low bits). */
function record({ loopStart = 1000, loopEnd = 1300, loopMode = 1 | 4 } = {}) {
  const rec = new Uint8Array(256);
  w16(rec, 4, LEN);
  w16(rec, 6, 32000);
  w16(rec, 10, loopStart);
  w16(rec, 12, loopEnd);
  rec[14] = loopMode;
  rec[21] = 0x3f;
  rec[171] = 255;
  rec[182] = 0xff;
  rec[196] = 255;
  return rec;
}
const fieldsOf = (rec) => ({
  ptr: rec[0] | (rec[1] << 8) | (rec[2] << 16) | (rec[3] << 24),
  length: rec[4] | (rec[5] << 8), playStart: rec[8] | (rec[9] << 8),
  loopStart: rec[10] | (rec[11] << 8), loopEnd: rec[12] | (rec[13] << 8), loopMode: rec[14],
});

function makeEngine() {
  const eng = new TaudEngine();
  const bin = eng.sampleBin;
  for (let i = 0; i < LEN; i++) bin[i] = 128 + Math.round(100 * Math.sin((2 * Math.PI * i) / 100));
  eng.setMasterVolume(0, 255);
  return eng;
}

/** An entry for slot 1's record `rec` with `loops`. */
const recordEntry = (rec, loops, extra = {}) => ({
  inst: 1, patch: ILUP_RECORD, guard: loopsGuard(fieldsOf(rec)), length: LEN, playStart: 0, loops, ...extra,
});
const loop = (start, end, dir, phase, count = 0, xfade = 0, power = false) => ({ start, end, dir, phase, count, xfade, power });

/** SusAfterLoop.it's shape: a sustain loop at 1000…1300 behind a loop at
 *  100…600 (it2taud writes the sustain loop into the sixteen-bit fields). */
const IT_LIST = [loop(1000, 1300, LOOP_FORWARD, PHASE_HELD), loop(100, 600, LOOP_FORWARD, PHASE_RELEASED)];

const v0 = (eng) => eng.playheads[0].trackerState.voices[0];
/** Render `n` output frames, in spans of at most a chunk. */
function run(eng, n) {
  for (; n > 0; n -= TRACKER_CHUNK) eng.renderFrames(0, Math.min(n, TRACKER_CHUNK));
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} ≠ ${b}`);
/** Where a forward loop start…end brings a playhead at p. */
const inLoop = (p, s, e) => (p < e ? p : s + ((p - e) % (e - s)));

test("the section round-trips, and a reader stops at an entry it cannot know", () => {
  const rec = record();
  const entries = [recordEntry(rec, IT_LIST), { ...recordEntry(rec, [loop(0, 10, LOOP_PINGPONG, PHASE_ALWAYS, 3)]), patch: 2 }];
  const bytes = buildLoopsSection(entries);
  assert.equal(bytes.length, 16 + 24 + 16 + 12);
  assert.deepEqual(parseLoopsSection(bytes).map(({ version, ...e }) => e), entries);
  const faded = [recordEntry(rec, [loop(1000, 1300, LOOP_FORWARD, PHASE_ALWAYS, 3, 299, true)])];
  const fb = buildLoopsSection(faded);
  assert.deepEqual([fb[16 + 8], fb[16 + 10] | (fb[16 + 11] << 8)], [LOOP_FORWARD | 0x10, 299], "bit 4, then the frames");
  assert.deepEqual(parseLoopsSection(fb).map(({ version, ...e }) => e), faded);
  const later = Uint8Array.from(bytes);
  later[40 + 6] = 1;                     // the second entry: version 1
  assert.equal(parseLoopsSection(later).length, 1, "the first entry stands");
  assert.equal(buildLoopsSection([]), null);
});

test("without an entry, a sustain loop lets go to the sample's end, as ever", () => {
  const eng = makeEngine();
  eng.uploadInstrument(1, record());
  eng.jamNote(0, 0, C4, 1);
  run(eng, TRACKER_CHUNK * 3);
  assert.equal(v0(eng).loopList, null);
  eng.jamKeyOff(0, 0);
  const before = v0(eng).samplePos;
  run(eng, TRACKER_CHUNK);
  near(v0(eng).samplePos, before + TRACKER_CHUNK, "plays on, unlooped");
});

test("a sustain loop behind a loop: held, the playhead passes through the loop; released, it wraps into it", () => {
  const eng = makeEngine();
  const rec = record();
  eng.uploadInstrument(1, rec);
  eng.setLoops(buildLoopsSection([recordEntry(rec, IT_LIST)]));
  eng.jamNote(0, 0, C4, 1);
  const v = v0(eng);
  assert.equal(v.loopIdx, 0);
  assert.equal(v.activeSampleLoopStart, 1000);
  assert.equal(v.activeLoopMode, 1, "a forward loop, no sustain bit");
  run(eng, TRACKER_CHUNK);                        // 512: inside 100…600, not looped
  near(v.samplePos, TRACKER_CHUNK, "the loop at 100…600 is not open while held");
  run(eng, TRACKER_CHUNK * 2);                    // 1536: in the sustain loop
  near(v.samplePos, inLoop(3 * TRACKER_CHUNK, 1000, 1300), "held in the sustain loop");
  const p = v.samplePos;
  eng.jamKeyOff(0, 0);
  run(eng, TRACKER_CHUNK);
  assert.equal(v.loopIdx, 1);
  assert.equal(v.activeSampleLoopStart, 100);
  assert.equal(v.activeSampleLoopEnd, 600);
  // Wrapped in at once by the loop's length (SusAfterLoop.it), then looped on.
  const q = 100 + ((p - 600) % 500);
  near(v.samplePos, 100 + ((q - 100 + TRACKER_CHUNK) % 500), "in the loop after release");
});

test("a loop that contains the sustain loop takes over where the playhead is", () => {
  const eng = makeEngine();
  const rec = record({ loopStart: 100, loopEnd: 2000, loopMode: 1 });
  eng.uploadInstrument(1, rec);
  eng.setLoops(buildLoopsSection([recordEntry(rec,
    [loop(1000, 1300, LOOP_FORWARD, PHASE_HELD), loop(100, 2000, LOOP_FORWARD, PHASE_RELEASED)])]));
  eng.jamNote(0, 0, C4, 1);
  run(eng, TRACKER_CHUNK * 3);
  const p = v0(eng).samplePos;
  eng.jamKeyOff(0, 0);
  run(eng, TRACKER_CHUNK);
  near(v0(eng).samplePos, p + TRACKER_CHUNK, "no jump: the loop holds the playhead");
  run(eng, TRACKER_CHUNK * 2);
  near(v0(eng).samplePos, inLoop(p + 3 * TRACKER_CHUNK, 100, 2000), "and loops it");
});

test("a ping-pong sustain loop keeps its direction into a ping-pong loop; a forward loop turns it forward", () => {
  const go = (dir) => {
    const eng = makeEngine();
    const rec = record({ loopMode: 2 | 4 });
    eng.uploadInstrument(1, rec);
    eng.setLoops(buildLoopsSection([recordEntry(rec,
      [loop(1000, 1300, LOOP_PINGPONG, PHASE_HELD), loop(900, 1400, dir, PHASE_RELEASED)])]));
    eng.jamNote(0, 0, C4, 1);
    // Out to 1300 by frame 1300, back down from there: at 1536 the playhead
    // moves backwards, inside both loops.
    run(eng, TRACKER_CHUNK * 3);
    assert.equal(v0(eng).forward, false);
    const p = v0(eng).samplePos;
    eng.jamKeyOff(0, 0);
    run(eng, TRACKER_CHUNK / 8);
    return { v: v0(eng), p };
  };
  const pp = go(LOOP_PINGPONG);
  assert.equal(pp.v.forward, false, "ping-pong: still backwards");
  near(pp.v.samplePos, pp.p - TRACKER_CHUNK / 8, "backwards");
  const fw = go(LOOP_FORWARD);
  assert.equal(fw.v.forward, true, "forward: turned forwards");
  near(fw.v.samplePos, fw.p + TRACKER_CHUNK / 8, "forwards");
});

test("a count: the loop repeats that many times, then the playhead goes on to the next", () => {
  const eng = makeEngine();
  const rec = record({ loopStart: 0, loopEnd: 0, loopMode: 0 });
  eng.uploadInstrument(1, rec);
  // 0…200 twice more (three passes, 600 frames), then 1000…1100 for ever.
  eng.setLoops(buildLoopsSection([recordEntry(rec,
    [loop(0, 200, LOOP_FORWARD, PHASE_ALWAYS, 2), loop(1000, 1100, LOOP_FORWARD, PHASE_ALWAYS)])]));
  eng.jamNote(0, 0, C4, 1);
  run(eng, 590);
  assert.equal(v0(eng).loopIdx, 0, "the third pass");
  near(v0(eng).samplePos, 190, "two wraps");
  run(eng, 210);
  assert.equal(v0(eng).loopIdx, 1, "the count is spent by frame 600");
  // After 600 frames the playhead is at 200 and goes on: frame f is at f − 400.
  near(v0(eng).samplePos, 400, "past the spent loop");
  run(eng, 1200);
  near(v0(eng).samplePos, inLoop(2000 - 400, 1000, 1100), "in the next loop");
});

test("an always loop the playhead has passed is passed over", () => {
  const eng = makeEngine();
  const rec = record({ loopStart: 0, loopEnd: 0, loopMode: 0 });
  eng.uploadInstrument(1, rec);
  // Held at 1000…1300; at release the list goes on to 100…600 — always, and
  // behind the playhead, so passed over — and then plays out.
  eng.setLoops(buildLoopsSection([recordEntry(rec,
    [loop(1000, 1300, LOOP_FORWARD, PHASE_HELD), loop(100, 600, LOOP_FORWARD, PHASE_ALWAYS)])]));
  eng.jamNote(0, 0, C4, 1);
  run(eng, TRACKER_CHUNK * 3);
  const p = v0(eng).samplePos;
  eng.jamKeyOff(0, 0);
  run(eng, TRACKER_CHUNK);
  assert.equal(v0(eng).loopIdx, 2, "past the end of the list");
  assert.equal(v0(eng).activeLoopMode, 0);
  near(v0(eng).samplePos, p + TRACKER_CHUNK, "plays on");
});

test("a crossfade: each pass that jumps fades in the frames one loop back; the last pass plays the sample as it is", () => {
  for (const power of [false, true]) {
    const eng = makeEngine();
    const P = engineParts(eng);
    const rec = record({ loopStart: 0, loopEnd: 0, loopMode: 0 });
    eng.uploadInstrument(1, rec);
    // 1000…1250 (not a whole number of the sine's 100-frame cycles), crossfaded
    // over its last 100 frames, two jumps: three passes, then on to the end.
    eng.setLoops(buildLoopsSection([recordEntry(rec, [loop(1000, 1250, LOOP_FORWARD, PHASE_ALWAYS, 2, 100, power)])]));
    eng.jamNote(0, 0, C4, 1);
    run(eng, 1);
    const v = v0(eng), inst = eng.instruments[1], bin = eng.sampleBin;
    const s = (i) => (bin[i] - 127.5) / 127.5;
    let jumps = 0, faded = 0, raw = 0;
    for (let f = 0; f < 2000; f++) {
      const p = v.samplePos;
      assert.equal(p, Math.round(p), "a whole frame each output sample");
      const out = P.fetchTrackerSample(v, inst, 0);
      const inFade = p >= 1150 && p < 1250;
      let want = s(p);
      if (inFade && jumps < 2) {
        const w = (p - 1150) / 100;
        want = power ? s(p) * Math.sqrt(1 - w) + s(p - 250) * Math.sqrt(w) : s(p) * (1 - w) + s(p - 250) * w;
        faded++;
      } else if (inFade) raw++;
      assert.ok(Math.abs(out - want) < 1e-12, `${power ? "equal power" : "linear"}, frame ${f} at ${p}: ${out} ≠ ${want}`);
      if (v.samplePos < p) jumps++;
    }
    assert.equal(jumps, 2);
    assert.equal(faded, 200, "the two passes that jump are faded");
    assert.equal(raw, 100, "the third pass is not");
  }
});

test("a crossfade is limited to the loop and to the frames before its start; a ping-pong loop has none", () => {
  const eng = makeEngine();
  const rec = record({ loopStart: 0, loopEnd: 0, loopMode: 0 });
  eng.uploadInstrument(1, rec);
  eng.setLoops(buildLoopsSection([recordEntry(rec, [
    loop(100, 400, LOOP_FORWARD, PHASE_HELD, 0, 5000), loop(1000, 1100, LOOP_FORWARD, PHASE_HELD, 0, 5000, true),
    loop(2000, 2300, LOOP_PINGPONG, PHASE_ALWAYS, 0, 50, true)])]));
  eng.jamNote(0, 0, C4, 1);
  const L = v0(eng).loopList.loops;
  assert.deepEqual([L[0].xfade, L[1].xfade, L[2].xfade], [100, 100, 0]);
  assert.deepEqual([L[0].xfadePower, L[1].xfadePower, L[2].xfadePower], [false, true, false]);
});

test("an entry whose guard no longer matches is not played; a patch's entry is the patch's", () => {
  const eng = makeEngine();
  const rec = record();
  eng.uploadInstrument(1, rec);
  eng.setLoops(buildLoopsSection([recordEntry(rec, IT_LIST)]));
  eng.jamNote(0, 0, C4, 1);
  assert.ok(v0(eng).loopList, "attached");
  // The record rewritten under the entry (its loop end moved): switched off.
  eng.uploadInstrument(1, record({ loopEnd: 1301 }));
  eng.jamNote(0, 0, C4, 1);
  assert.equal(v0(eng).loopList, null);
  assert.equal(v0(eng).activeSampleLoopEnd, 1301);

  // A full-range patch with its own entry; the record has none.
  const zone = makeInstPatch({ pitchStart: 0x20, pitchEnd: 0xffff, volumeStart: 0, volumeEnd: 63,
    samplePtr: 0, sampleLength: LEN, loopStart: 1000, loopEnd: 1300, samplingRate: 32000, loopMode: 1 | 4 });
  eng.uploadInstrument(1, rec);
  eng.uploadInstrumentPatches(1, writePatchesBlob([zone]));
  const guard = loopsGuard({ ptr: 0, length: LEN, playStart: 0, loopStart: 1000, loopEnd: 1300, loopMode: 5 });
  eng.setLoops(buildLoopsSection([{ inst: 1, patch: 0, guard, length: LEN, playStart: 0, loops: IT_LIST }]));
  eng.jamNote(0, 0, C4, 1);
  assert.equal(v0(eng).activePatchIndex, 0);
  assert.equal(v0(eng).loopIdx, 0);
  assert.ok(v0(eng).loopList, "the patch's entry");
  // Re-uploading the patches attaches it again (the engine re-checks).
  eng.uploadInstrumentPatches(1, writePatchesBlob([zone]));
  eng.jamNote(0, 0, C4, 1);
  assert.ok(v0(eng).loopList);
});

test("an entry's length and play start stand in for the record's", () => {
  const eng = makeEngine();
  const rec = record();
  eng.uploadInstrument(1, rec);
  eng.setLoops(buildLoopsSection([recordEntry(rec, IT_LIST, { length: 3000, playStart: 1100 })]));
  eng.jamNote(0, 0, C4, 1);
  assert.equal(v0(eng).activeSampleLength, 3000);
  near(v0(eng).samplePos, 1100, "starts at the entry's play start");
  assert.equal(v0(eng).loopIdx, 0, "inside the held loop");
});

// ── the editor: a list belongs to its sample (src/doc/loops.js) ────────────

import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEINST_SIZE, SAMPLEBIN_SIZE } from "../../core/format/taud-const.js";
import { Document } from "../../src/doc/document.js";
import { UndoStack } from "../../src/doc/undo.js";
import { importBankOp, renumberInstrumentOp, setInstPatchesOp, setInstFieldOp } from "../../src/doc/ops.js";
import { planImport, buildIxmpSection } from "../../src/doc/bankmerge.js";
import { planRenumberInstrument, planBankExport } from "../../src/doc/cleanup.js";
import { planPoolDefrag } from "../../src/doc/pooldefrag.js";
import { loopAnchors, anchoredEntries } from "../../src/doc/loops.js";

const A = { ptr: 3000, len: 2000 };   // a hole below it, for the defrag
const B = { ptr: 6000, len: 500 };

/** Instrument 1's record plays sample A (a sustain loop); instrument 2's
 *  patch 0 plays B, patch 1 plays A. A list on 1's record and on 2's patch 1. */
function loopProject() {
  const image = new Uint8Array(SAMPLEINST_SIZE);
  for (let i = 0; i < A.len; i++) image[A.ptr + i] = 128 + Math.round(90 * Math.sin(i / 7));
  for (let i = 0; i < B.len; i++) image[B.ptr + i] = (i * 13) & 0xff;
  const rec = record();
  rec[0] = A.ptr & 0xff; rec[1] = A.ptr >> 8;
  w16(rec, 4, A.len);
  image.set(rec, SAMPLEBIN_SIZE + 256);
  const rec2 = record({ loopStart: 0, loopEnd: 0, loopMode: 0 });
  rec2[0] = B.ptr & 0xff; rec2[1] = B.ptr >> 8;
  w16(rec2, 4, B.len);
  image.set(rec2, SAMPLEBIN_SIZE + 512);
  const zoneOf = (s, lo, hi, loop) => makeInstPatch({ pitchStart: lo, pitchEnd: hi, volumeStart: 0, volumeEnd: 63,
    samplePtr: s.ptr, sampleLength: s.len, samplingRate: 32000, ...loop });
  const blob = writePatchesBlob([zoneOf(B, 0x20, 0x4fff, {}), zoneOf(A, 0x5000, 0xffff, { loopStart: 1000, loopEnd: 1300, loopMode: 5 })]);
  const ixmp = [{ instId: 2, count: 2, blob, mode: 0 }];
  const gA = { length: A.len, loopStart: 1000, loopEnd: 1300, loopMode: 5, playStart: 0 };
  const lup = buildLoopsSection([
    { inst: 1, patch: ILUP_RECORD, guard: loopsGuard({ ptr: A.ptr, ...gA }), length: A.len, playStart: 0, loops: IT_LIST },
    { inst: 2, patch: 1, guard: loopsGuard({ ptr: A.ptr, ...gA }), length: A.len, playStart: 0, loops: IT_LIST },
  ]);
  const emptyPat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { emptyPat[r * 8 + 3] = 0xc0; emptyPat[r * 8 + 4] = 0xc0; }
  return new Document({
    kind: "taud", fmtVer: 2, is64Channel: false, signature: "Microtone.js  ",
    sampleInstImage: image,
    songs: [{ numVoices: 32, bpm: 125, tickRate: 6, tuningBaseNote: 0x4500, tuningFreq: 440, globalFlags: 0,
      globalVolume: 128, mixingVolume: 48, patterns: [emptyPat], cues: [new Uint16Array(64).fill(0x7fff)] }],
    projSections: [{ fourcc: "Ixmp", payload: buildIxmpSection(ixmp) }, { fourcc: "ILup", payload: lup }],
    ixmp, meta: { projectName: "loops", songMeta: {} },
  });
}
const where = (doc) => doc.loopEntries().map((e) => [e.inst, e.patch]);

test("the editor: a list follows its sample through a renumber, and back through the undo", () => {
  const doc = loopProject();
  assert.deepEqual(where(doc), [[1, ILUP_RECORD], [2, 1]]);
  const undo = new UndoStack(doc);
  undo.apply(renumberInstrumentOp(planRenumberInstrument(doc, 1, 9)));
  assert.deepEqual(where(doc), [[2, 1], [9, ILUP_RECORD]]);
  undo.undo();
  assert.deepEqual(where(doc), [[1, ILUP_RECORD], [2, 1]]);
});

test("the editor: thousands of patches on one sample, each with its list, are placed at once", () => {
  // an instrument with a patch a key has them (midi2taud's _key_patches): every
  // patch held against every other's 60000 frames took minutes
  const len = 60000, n = 3000, image = new Uint8Array(SAMPLEINST_SIZE);
  for (let i = 0; i < len; i++) { image[i] = (i * 31) & 0xff; image[100000 + i] = image[i]; }
  image[100000 + len - 1] ^= 1;                    // a second sample, another by its last frame alone
  const f = (k) => ({ ptr: k % 2 ? 100000 : 0, length: len, playStart: 0, loopStart: 1000, loopEnd: 1300, loopMode: 1 });
  const samples = Array.from({ length: n }, (_, k) => ({ inst: 1, patch: k, f: f(k) }));
  const lists = samples.map((s, k) => ({ inst: 1, patch: k, guard: loopsGuard(s.f), length: len, playStart: 0,
    loops: [{ ...IT_LIST[0], start: k % 2 ? 1000 : 900 }] }));
  const t0 = performance.now();
  const anchors = loopAnchors(buildLoopsSection(lists), samples, image);
  // each patch in its place, then all of them moved one down and one with no place of its own
  const moved = [...samples.slice(1).map((s) => ({ ...s, patch: s.patch - 1 })), { inst: 2, patch: 0, f: f(1) }];
  const still = anchoredEntries(anchors, samples, image), after = anchoredEntries(anchors, moved, image);
  assert.ok(performance.now() - t0 < 5000, `${Math.round(performance.now() - t0)} ms`);
  assert.equal(new Set(anchors.map((a) => a.pcm)).size, 2, "one copy a sample");
  assert.deepEqual(still.map((e) => [e.patch, e.loops[0].start]), samples.map((_, k) => [k, k % 2 ? 1000 : 900]));
  assert.deepEqual(after.map((e) => [e.inst, e.patch, e.loops[0].start]),
    moved.map((s) => [s.inst, s.patch, s.f.ptr ? 1000 : 900]), "a list goes with the sample it was written for");
});

test("the editor: a defrag moves the sample, and the list is guarded by where it went", () => {
  const doc = loopProject();
  const undo = new UndoStack(doc);
  const plan = planPoolDefrag(doc);
  assert.ok(!plan.error && !plan.noop, plan.error ?? "nothing to defragment");
  undo.apply(importBankOp(plan));
  const inst = doc.instruments[1];
  assert.notEqual(inst.samplePtr, A.ptr, "the sample moved");
  const e = doc.loopEntries();
  assert.deepEqual(e.map((x) => [x.inst, x.patch]), [[1, ILUP_RECORD], [2, 1]]);
  assert.equal(e[0].guard, loopsGuard({ ptr: inst.samplePtr, length: A.len, playStart: 0, loopStart: 1000, loopEnd: 1300, loopMode: 5 }));
  // …and the engine plays it there.
  const eng = makeEngine();
  doc._rebuildInstRegion();
  eng.uploadSampleInstBlob(doc.sampleInstImage);
  eng.setLoops(doc.loops());
  eng.jamNote(0, 0, C4, 1);
  assert.ok(v0(eng).loopList);
});

test("the editor: a patch deleted below a list moves the list down with its patch", () => {
  const doc = loopProject();
  const undo = new UndoStack(doc);
  const patches = doc.instruments[2].extraPatches;
  undo.apply(setInstPatchesOp(2, writePatchesBlob([patches[1]])));
  assert.deepEqual(where(doc), [[1, ILUP_RECORD], [2, 0]]);
  undo.undo();
  assert.deepEqual(where(doc), [[1, ILUP_RECORD], [2, 1]]);
});

test("the editor: an edit of the loop fields leaves that sample without its list", () => {
  const doc = loopProject();
  const undo = new UndoStack(doc);
  undo.apply(setInstFieldOp(1, "sampleLoopEnd", 1299));
  assert.deepEqual(where(doc), [[2, 1]]);
  undo.undo();
  assert.deepEqual(where(doc), [[1, ILUP_RECORD], [2, 1]]);
});

test("the editor: a save writes the lists where they now are", () => {
  const doc = loopProject();
  new UndoStack(doc).apply(renumberInstrumentOp(planRenumberInstrument(doc, 1, 9)));
  const again = new Document(parseTaud(doc.toBytes()));
  assert.deepEqual(where(again), [[2, 1], [9, ILUP_RECORD]]);
  assert.deepEqual(parseLoopsSection(again.projSections.find((s) => s.fourcc === "ILup").payload).map((e) => [e.inst, e.patch]),
    [[2, 1], [9, ILUP_RECORD]], "the file itself");
});

test("the editor: an import brings the lists, and a bank export takes them", () => {
  const src = loopProject();
  const dest = loopProject();
  const plan = planImport(dest, src, [1]);
  assert.ok(!plan.error, plan.error);
  const undo = new UndoStack(dest);
  undo.apply(importBankOp(plan));
  const slot = plan.insts[0].destSlot;
  assert.ok(where(dest).some(([i, p]) => i === slot && p === ILUP_RECORD), "the imported instrument has its list");
  undo.undo();
  assert.deepEqual(where(dest), [[1, ILUP_RECORD], [2, 1]]);

  const bank = new Document(planBankExport(src, [2]));
  assert.deepEqual(where(bank), [[2, 1]]);
});
