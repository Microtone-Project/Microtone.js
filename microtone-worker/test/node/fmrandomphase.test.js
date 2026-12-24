// Item 393 — an FM rack's RANDOM PHASE (byte 0 bit 2, TAUD_FILE_FORMAT §7.7;
// engine spec §5.5.1), and item 395's rule that a rack is ONE note against the
// polyphony limit, its operators not counted.
//
// Random phase is a shift in TIME of the whole patch: every looping operator
// moves by its own playback rate times one span, the span a random fraction
// of the struck note's period. So what is pinned is the relation between the
// operators (an octave operator moved twice as far round its cycle as the
// fundamental), the span's range, that a one-shot operator does not move, and
// that a rack without the bit starts exactly where it always did.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { TaudEngine } from "../../core/engine/engine.js";
import { SAMPLING_RATE, setSamplingRate } from "../../core/engine/constants.js";
import { SPAN } from "../fixtures/span.js";
import { buildMetaRecord, makeMetaLayer, TaudInst, FmOp, META_TYPE_FM, META_FM_RANDOM_PHASE } from "../../core/engine/inst.js";
import { setRandomSource, makeSeededRandom } from "../../core/engine/rng.js";
import { metaFlags, metaRecordWithFlags } from "../../src/doc/metaedit.js";
import { planCreateFm, planEasyFm, planTimbreFm } from "../../src/doc/bankmerge.js";
import { easyNewModel } from "../../src/doc/fmeasy.js";
import { importBankOp, setMetaRecordOp } from "../../src/doc/ops.js";
import { Document } from "../../src/doc/document.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { defaultTimbreSettings, designFromSettings, timbreSpec } from "../../src/doc/timbredesign.js";

setSamplingRate(32000);

const op = (slot, detune = 0) => makeMetaLayer(slot, 159, detune, 0x0000, 0xffff, 0, 63);

/** A 256-frame sine in `slot`, looping (forward or ping-pong) or one-shot. At
 *  32 kHz and C2SPD 32000 it plays at rate 1.0 at C-4. */
function uploadCycle(eng, slot, ptr, { loop = 1, nna = 0, length = 256 } = {}) {
  for (let i = 0; i < length; i++) eng.sampleBin[ptr + i] = 128 + Math.round(120 * Math.sin((2 * Math.PI * i) / 256));
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  rec[0] = ptr & 0xff; rec[1] = (ptr >> 8) & 0xff; rec[2] = (ptr >> 16) & 0xff;
  w16(4, length); // sampleLength
  w16(6, 32000);  // samplingRate @C4
  w16(12, 256);   // loopEnd
  rec[14] = loop; // 0 none, 1 forward, 2 ping-pong
  rec[21] = 0x3f; // vol env node 0 = full
  rec[171] = 255; // instGlobalVolume
  rec[186] = nna & 0x03;
  rec[196] = 255; // defaultNoteVolume
  eng.uploadInstrument(slot, rec);
}

function play(eng, rows) {
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  for (const c of rows) {
    const o = c.row * 8;
    pat[o] = c.note & 0xff; pat[o + 1] = (c.note >>> 8) & 0xff;
    pat[o + 2] = c.inst;
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0x00; cue[1] = 0x00;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
}

const CHUNKS_PER_TICK = (SAMPLING_RATE * 2.5) / 125 / SPAN;
const render = (eng, chunks) => { const out = new Uint8Array(SPAN * 2); for (let i = 0; i < chunks; i++) eng.renderFrames(0, SPAN, out); };
const ts0 = (eng) => eng.playheads[0].trackerState;
/** One period of C-4 at 32 kHz, in output samples. */
const PERIOD = 32000 / 261.6255653005986;

/** A rack of a fundamental, an octave operator and (optionally) a one-shot
 *  fundamental, summed, struck at C-4 on a jam voice: the trigger runs at
 *  once, so the operators are read where the trigger left them. */
function rackAfterTrigger({ randomPhase, seed = 7, oneShot = false, pingPong = false }) {
  setRandomSource(makeSeededRandom(seed));
  const eng = new TaudEngine();
  setRandomSource(null);
  uploadCycle(eng, 1, 0);
  uploadCycle(eng, 2, 512, { loop: pingPong ? 2 : 1 });
  uploadCycle(eng, 4, 1024, { loop: 0 });
  // Two octaves up on a ping-pong loop: far enough to run off its end.
  const ops = [op(1), op(2, pingPong ? 0x2000 : 0x1000)];
  const prog = [0, 1, FmOp.ADD];
  if (oneShot) { ops.push(op(4)); prog.push(2, FmOp.ADD); }
  eng.uploadInstrument(3, buildMetaRecord(ops, { type: META_TYPE_FM, program: Uint16Array.from(prog), randomPhase }));
  const vi = eng.jamVoice(0);
  eng.jamNote(0, vi, 0x5000, 3);
  return ts0(eng).voices[vi].fmRig.voices;
}

test("the bit is a rack's: it round-trips, and a layered record never carries it", () => {
  const fm = buildMetaRecord([op(1), op(2)], { type: META_TYPE_FM, randomPhase: true });
  assert.equal(fm[0] & META_FM_RANDOM_PHASE, META_FM_RANDOM_PHASE);
  const inst = new TaudInst(5);
  inst.loadRecord(fm);
  inst.metaRaw = fm;
  assert.equal(metaFlags(inst).randomPhase, true);
  const off = metaRecordWithFlags(inst, { randomPhase: false });
  assert.equal(off[0] & META_FM_RANDOM_PHASE, 0, "the Options switch clears it…");
  assert.deepEqual(off.slice(1), fm.slice(1), "…and touches nothing else");
  const layered = buildMetaRecord([op(1), op(2)], { randomPhase: true });
  assert.equal(layered[0] & META_FM_RANDOM_PHASE, 0);
});

test("without the bit a rack starts where it always did", () => {
  const [fund, octave] = rackAfterTrigger({ randomPhase: false });
  assert.equal(fund.samplePos, 0);
  assert.equal(octave.samplePos, 0);
});

test("with it, the whole patch starts a random fraction of a period in — every operator by the same time", () => {
  const seen = new Set();
  for (const seed of [1, 2, 3, 4, 5]) {
    const [fund, octave] = rackAfterTrigger({ randomPhase: true, seed });
    const d = fund.samplePos;
    assert.ok(d > 0 && d < PERIOD, `the fundamental moves less than a period (${d})`);
    assert.equal(octave.samplePos, (2 * d) % 256, "the octave operator moved twice as far round its loop");
    seen.add(d);
    assert.equal(rackAfterTrigger({ randomPhase: true, seed })[0].samplePos, d, "the same seed, the same start");
  }
  assert.equal(seen.size, 5, "each note somewhere else");
});

test("a one-shot operator keeps its start; a ping-pong one folds back off its end", () => {
  const [fund, , oneShot] = rackAfterTrigger({ randomPhase: true, oneShot: true, seed: 11 });
  assert.ok(fund.samplePos > 0);
  assert.equal(oneShot.samplePos, 0, "a sound with a beginning is not moved into");
  // A ping-pong operator two octaves up: out to its loop's end and back is one lap.
  let back = 0;
  for (const seed of [21, 22, 23, 24, 25, 26, 27, 28]) {
    const [f, o] = rackAfterTrigger({ randomPhase: true, pingPong: true, seed });
    const t = (4 * f.samplePos) % 512;
    if (t < 256) {
      assert.equal(o.samplePos, t);
      assert.equal(o.forward, true);
    } else {
      assert.equal(o.samplePos, 256 - (t - 256));
      assert.equal(o.forward, false, "heading back");
      back++;
    }
  }
  assert.ok(back > 0, "some started on the way back");
});

test("a rack is one note against the polyphony limit; its operators are not counted", () => {
  const eng = new TaudEngine();
  uploadCycle(eng, 1, 0, { nna: 2 }); // Continue: every note leaves a ghost
  uploadCycle(eng, 2, 512);
  eng.uploadInstrument(3, buildMetaRecord([op(1), op(2, 0x1000), op(2, 0x1800)],
    { type: META_TYPE_FM, program: Uint16Array.from([0, 1, FmOp.ADD, 2, FmOp.ADD]) }));
  eng.setPolyphony(2);
  play(eng, [0, 1, 2, 3, 4].map((row) => ({ row, note: 0x5000 + row * 0x100, inst: 3 })));
  render(eng, CHUNKS_PER_TICK * 6 * 5 + 2);
  const bg = ts0(eng).backgroundVoices;
  const ghosts = bg.filter((v) => v.fmRig !== null && v.active && v.rampOutSamples === 0);
  assert.equal(ghosts.length, 2, "two released racks ring on — the limit — with six operator voices between them");
  for (const g of ghosts) {
    assert.equal(bg.filter((v) => v.fmOperator && v.fmParent === g).length, 2, "each whole");
  }
  const live = bg.filter((v) => v.fmOperator && v.fmParent === ts0(eng).voices[0]);
  assert.equal(live.length, 2, "and the lane's own rack keeps its operators");
});

// ── the editor ──────────────────────────────────────────────────────────────

const demo = () => new Document(parseTaud(readFileSync(
  new URL("../../assets/demo_projects/Daisy_bell.taud", import.meta.url))));
const bit = (doc, slot) => (doc.instruments[slot].metaRaw[0] & META_FM_RANDOM_PHASE) !== 0;

test("a new rack starts at a random phase; a rewritten one keeps what it had", () => {
  const doc = demo();
  const cands = doc.selectableInstrumentSlots().filter((x) => !doc.instruments[x].isMeta && !doc.instruments[x].isHighMeta);
  const p = planCreateFm(doc, [{ slot: cands[0], count: 2 }], "Plain");
  importBankOp(p).apply(doc);
  assert.ok(bit(doc, p.metaSlot), "New FM rack");
  const e = planEasyFm(doc, null, easyNewModel(4), "Easy");
  importBankOp(e).apply(doc);
  assert.ok(bit(doc, e.metaSlot), "New Easy rack");

  // An existing rack the person switched it off on keeps it off through the
  // Timbre designer's rewrite and an Easy edit.
  setMetaRecordOp(e.metaSlot, metaRecordWithFlags(doc.instruments[e.metaSlot], { randomPhase: false })).apply(doc);
  assert.equal(bit(doc, e.metaSlot), false);
  const s = { ...defaultTimbreSettings(), partials: 3 };
  importBankOp(planTimbreFm(doc, e.metaSlot, timbreSpec(designFromSettings(s, null), s))).apply(doc);
  assert.equal(bit(doc, e.metaSlot), false, "the Timbre designer left it off");
});
