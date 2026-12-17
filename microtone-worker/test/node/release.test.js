// Release triggers (TAUD_FILE_FORMAT.md §9.22, engine spec §5.10, item 404):
// the engine sounds an instrument's release instrument once, as the note is
// let go — by a key-off, a fade or a cut, by a new note on the lane, by a New
// Note Action, a past-note action, a lifted audition key — as background
// voices of the lane, at the note's pitch and volume, held seconds × decay ÷ 16
// dB down. The KEY flag fires it when the key leaves the lane under a
// "continue"; LIVE drops the release of a note already silent. A stop, a
// seek, the polyphony limit and a stopped audition never fire one. A release
// fired from the lane's own note follows the lane's E, F, G and L until the
// lane strikes a new note: the let-go note sounds on through it, so a G with
// no instrument on a quiet lane bends the release and strikes nothing.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { buildReleaseSection, releaseGuard, IREL_KEY, IREL_LIVE } from "../../core/format/release-section.js";
import { buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import * as IMX from "../../core/engine/imix.js";

setSamplingRate(32000);

const TICK = 640;          // 125 BPM at 32 kHz
const ROW = 6 * TICK;
const LEAD = 1, REL = 2;
const NAMES = ["", "Lead", "Rel"];
const te = new TextEncoder();
const INAM = te.encode(NAMES.join("\x1e"));

/** Slot 1: a looping square (or, `short`, a 1000-frame one-shot-length
 *  sample that ends by itself); slot 2: a 4000-frame release sample. `nna`
 *  is slot 1's New Note Action (byte 186: 0 off, 1 cut, 2 continue, 3 fade);
 *  `relLoop` makes the release sample loop, so it rings on. */
function makeEngine({ short = false, nna = 0, relLoop = false } = {}) {
  const eng = new TaudEngine();
  for (let i = 0; i < 2000; i++) eng.sampleBin[i] = 0x80 + ((i & 8) ? 50 : -50);
  for (let i = 0; i < 4000; i++) eng.sampleBin[4096 + i] = 0x80 + ((i & 2) ? 70 : -70);
  const record = (ptr, len, loop) => {
    const rec = new Uint8Array(256);
    const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
    rec[0] = ptr & 0xff; rec[1] = (ptr >> 8) & 0xff;
    w16(4, len);
    w16(6, 32000);
    w16(10, 0);
    w16(12, len);
    rec[14] = loop ? 1 : 0;
    rec[21] = 0x3f;
    rec[171] = 255;
    rec[172] = 0x40;    // a gentle fadeout, so a released lead lingers
    rec[196] = 255;
    return rec;
  };
  const lead = record(0, short ? 1000 : 2000, !short);
  lead[186] = nna;
  eng.uploadInstrument(LEAD, lead);
  eng.uploadInstrument(REL, record(4096, 4000, relLoop));
  return eng;
}

/** The `IRel` payload giving slot 1 slot 2 as its release. */
function releases({ flags = 0, decay = 0, names = NAMES } = {}) {
  return buildReleaseSection(new Map([[LEAD, { release: REL, flags, decay, guard: releaseGuard(names[LEAD], names[REL]) }]]));
}

/** Rows: a C4 on slot 1 at row 0 (volume `vol`), then `rows` = [[row, note,
 *  effect?, inst?]] on lane 0 (a note's instrument byte is slot 1 unless
 *  `inst` says otherwise; 0 = none). */
function loadRows(eng, rows, vol = 0x30) {
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  pat[0] = 0x00; pat[1] = 0x50; pat[2] = LEAD; pat[3] = vol;
  for (const [row, note, effect, inst = LEAD] of rows) {
    const o = row * 8;
    pat[o] = note & 0xff; pat[o + 1] = note >> 8;
    if (note >= 0x20) pat[o + 2] = inst;
    if (effect) { pat[o + 5] = effect[0]; pat[o + 6] = effect[1] & 0xff; pat[o + 7] = effect[1] >> 8; }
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

function render(eng, samples) {
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  for (let i = 0; i < Math.ceil(samples / TRACKER_CHUNK); i++) eng.renderChunk(0, buf);
}

const ts = (eng) => eng.playheads[0].trackerState;
/** The release voices sounding: background voices of slot 2. */
const releaseVoices = (eng) => ts(eng).backgroundVoices.filter((v) => v.active && v.instrumentId === REL);

/** Play `rows`, render up to `untilRow` rows in, and say how many release
 *  voices sound (and the first one). */
function run(rows, untilRow, { rel = releases(), names = INAM, ...opts } = {}) {
  const eng = makeEngine(opts);
  eng.setReleases(rel, names);
  loadRows(eng, rows, opts.vol);
  render(eng, ROW * untilRow + TICK);
  const v = releaseVoices(eng);
  return { eng, count: v.length, voice: v[0] };
}

const KEY_OFF = 0x0001, CUT = 0x0002, FADE = 0x0003;
const OP_S = 0x1c;   // S (EffectOp) — checked below against the table
const OP_E = 0x0e, OP_F = 0x0f, OP_G = 0x10;

test("a key-off sounds the release once, at the note's pitch and struck volume, on the note's lane", () => {
  const r = run([[2, KEY_OFF]], 2);
  assert.equal(r.count, 1);
  assert.equal(r.voice.noteVal, 0x5000);
  assert.equal(r.voice.sourceChannel, 0);
  assert.equal(r.voice.noteVolume, 0x30);
  // …and never again for the same note.
  render(r.eng, ROW * 4);
  assert.ok(releaseVoices(r.eng).length <= 1);
  assert.equal(ts(r.eng).voices[0].relArmed, false);
});

test("no section, a guard the names do not match, or no names: no release", () => {
  assert.equal(run([[2, KEY_OFF]], 2, { rel: null }).count, 0);
  assert.equal(run([[2, KEY_OFF]], 2, { rel: releases({ names: ["", "Lead", "Other"] }) }).count, 0);
  assert.equal(run([[2, KEY_OFF]], 2, { names: null }).count, 0);
});

test("a cut and a fade let the note go too; so does a new note on the lane", () => {
  assert.equal(run([[2, CUT]], 2).count, 1);
  assert.equal(run([[2, FADE]], 2).count, 1);
  for (const nna of [0, 1, 3]) assert.equal(run([[2, 0x5400]], 2, { nna }).count, 1, `NNA ${nna}`);
});

test("under a New Note Action of continue the release waits for the note — unless KEY", () => {
  assert.equal(run([[2, 0x5400]], 2, { nna: 2 }).count, 0, "the note sounds on: no release yet");
  assert.equal(run([[2, 0x5400]], 2, { nna: 2, rel: releases({ flags: IREL_KEY }) }).count, 1, "KEY: the key left");
  // S $71 (past note off) releases the continued note in the background.
  const r = run([[2, 0x5400], [4, 0, [OP_S, 0x7100]]], 4, { nna: 2 });
  assert.equal(r.count, 1);
  assert.equal(r.voice.noteVal, 0x5000, "the continued note's pitch, not the new one's");
});

test("LIVE: a note already silent has no release; without it, it has", () => {
  // The short lead has ended long before row 8's key-off.
  assert.equal(run([[8, KEY_OFF]], 8, { short: true }).count, 1);
  assert.equal(run([[8, KEY_OFF]], 8, { short: true, rel: releases({ flags: IREL_LIVE }) }).count, 0);
  assert.equal(run([[2, KEY_OFF]], 2, { rel: releases({ flags: IREL_LIVE }) }).count, 1, "sounding: it has");
});

test("the decay: held t seconds, the release starts t × decay ÷ 16 dB down", () => {
  const decay = 16 * 12;   // 12 dB a second
  const tickSec = TICK / 32000;
  for (const rows of [1, 4, 9]) {
    const r = run([[rows, KEY_OFF]], rows, { rel: releases({ decay }) });
    assert.equal(r.count, 1);
    // Held from the trigger to the key-off: rows × 6 ticks, counted per tick.
    const db = rows * 6 * tickSec * decay / 16;
    assert.ok(Math.abs(r.voice.activeAttenGain - 10 ** (-db / 20)) < 1e-9, `${rows} rows: ${r.voice.activeAttenGain}`);
  }
});

test("a stop and a seek disarm the note: no release when play resumes", () => {
  const eng = makeEngine();
  eng.setReleases(releases(), INAM);
  loadRows(eng, [[4, KEY_OFF]]);
  render(eng, ROW * 2);
  eng.stop(0);
  eng.setCuePosition(0, 0);
  eng.setTrackerRow(0, 3);
  eng.play(0);
  render(eng, ROW * 2);
  assert.equal(releaseVoices(eng).length, 0);
});

test("an audition: the key lifted sounds the release; an audition stopped does not", () => {
  const eng = makeEngine();
  eng.setReleases(releases(), INAM);
  const vi = eng.jamVoice(0);
  eng.jamNote(0, vi, 0x5000, LEAD);
  render(eng, ROW);
  eng.jamRelease(0, vi);
  render(eng, TICK);
  assert.equal(releaseVoices(eng).length, 1, "lifted");
  const vj = eng.jamVoice(0);
  eng.jamNote(0, vj, 0x5000, LEAD);
  render(eng, ROW);
  eng.jamStopVoice(0, vj);
  render(eng, TICK);
  assert.equal(releaseVoices(eng).filter((v) => v.sourceChannel === vj && v.rampOutSamples === 0).length, 0, "stopped");
});

test("the effect table's S is what the past-note row writes", async () => {
  const { EffectOp } = await import("../../core/engine/tables.js");
  assert.equal(EffectOp.OP_S, OP_S);
  assert.deepEqual([EffectOp.OP_E, EffectOp.OP_F, EffectOp.OP_G], [OP_E, OP_F, OP_G]);
});

test("a G after the key-off bends the release; its key-off releases nothing", () => {
  const rows = [[2, KEY_OFF], [4, 0x5400, [OP_G, 0x0040], 0], [8, KEY_OFF]];
  const eng = makeEngine({ relLoop: true });
  eng.setReleases(releases(), INAM);
  loadRows(eng, rows);
  render(eng, ROW * 4 + TICK * 2 + 1);
  const mid = releaseVoices(eng)[0].noteVal;
  assert.ok(mid > 0x5000 && mid < 0x5400, `a bend, not a jump (${mid.toString(16)})`);
  render(eng, ROW * 6);
  const after = releaseVoices(eng);
  assert.equal(after.length, 1, "row 8's key-off sounds no second release");
  assert.equal(after[0].noteVal, 0x5400, "the release arrived where the lane went");
});

test("the release follows the lane's E and F, coarse and fine", () => {
  assert.equal(run([[2, KEY_OFF], [3, 0, [OP_F, 0x0020]]], 4, { relLoop: true }).voice.noteVal, 0x5000 + 5 * 0x20);
  assert.equal(run([[2, KEY_OFF], [3, 0, [OP_E, 0xf010]]], 3, { relLoop: true }).voice.noteVal, 0x5000 - 0x10);
});

test("the let-go note sounds on through its release: a G with no instrument on a quiet lane strikes nothing", () => {
  // The lead (a short sample) has ended by row 4; only the release sounds.
  const r = run([[2, KEY_OFF], [4, 0x5400, [OP_G, 0x0040], 0]], 8, { short: true, relLoop: true });
  assert.equal(ts(r.eng).voices[0].active, false, "the lead is not struck again");
  assert.equal(r.count, 1);
  assert.equal(r.voice.noteVal, 0x5400, "the release went where the G aimed");
});

test("a G with an instrument on a quiet lane is a strike: the instrument from its start, armed afresh", () => {
  const r = run([[2, KEY_OFF], [4, 0x5400, [OP_G, 0x0040]]], 4, { short: true, relLoop: true });
  const lane = ts(r.eng).voices[0];
  assert.equal(lane.active, true, "the lead sounds again");
  assert.equal(lane.noteVal, 0x5400);
  assert.ok(lane.samplePos < TICK + TRACKER_CHUNK, `from its start (${lane.samplePos})`);
  assert.equal(lane.relArmed, true, "its own key-off will release it");
  assert.equal(r.count, 1, "no release sounded by the strike");
  assert.equal(r.voice.noteVal, 0x5000, "the old release rings where it was");
  render(r.eng, ROW * 3);
  assert.equal(r.voice.noteVal, 0x5000, "…and follows the lane no more");
});

test("a new note on the lane stops the last release following", () => {
  const r = run([[2, KEY_OFF], [4, 0x5400], [5, 0, [OP_F, 0x0020]]], 6, { relLoop: true });
  const first = releaseVoices(r.eng).find((v) => v.sourceChannel === 0);
  assert.equal(first.noteVal, 0x5000);
});

test("a LAYERED release instrument names its voices: each through its layer's chain, then its own (§12.4 Routing)", () => {
  const RELL = 3;
  const names = te.encode(["", "Lead", "Rel", "RelL"].join("\x1e"));
  const rel = buildReleaseSection(new Map([[LEAD, { release: RELL, flags: 0, decay: 0, guard: releaseGuard("Lead", "RelL") }]]));
  /** Lane 0's C4 let go at row 2; the device output of rows 0…4, and the
   *  release voice. `trims` = slot → dB, a trim-only chain each. */
  const go = (trims = {}) => {
    const eng = makeEngine();
    eng.uploadInstrument(RELL, buildMetaRecord([makeMetaLayer(REL, 159, 0, 0, 0xffff, 0, 0x3f)]));
    eng.setReleases(rel, names);
    const slots = Object.keys(trims);
    eng.setImix(slots.map((slot, i) => {
      const b = IMX.defaultImixBlock(i + 1);
      b.equipment.itrm = { ...IMX.defaultEquipment("itrm"), gainDb: trims[slot] };
      return b;
    }));
    slots.forEach((slot, i) => { eng.instruments[+slot].imixId = i + 1; });
    eng.imixGen++;
    loadRows(eng, [[2, KEY_OFF]]);
    const buf = new Uint8Array(TRACKER_CHUNK * 2);
    const out = [];
    let voice;
    for (let i = 0; i < Math.ceil((ROW * 4) / TRACKER_CHUNK); i++) {
      eng.renderChunk(0, buf);
      out.push(...buf);
      voice ??= releaseVoices(eng)[0];
    }
    return { out, voice: voice && { displayInst: voice.displayInst, layerInst: voice.layerInst } };
  };
  const plain = go();
  assert.ok(plain.voice, "the release sounds");
  assert.equal(plain.voice.displayInst, RELL, "named by the release instrument");
  assert.equal(plain.voice.layerInst, REL, "sounding its layer");
  const differs = (a, b) => a.out.some((x, i) => x !== b.out[i]);
  assert.ok(differs(plain, go({ [RELL]: -20 })), "the release instrument's chain is heard");
  assert.ok(differs(plain, go({ [REL]: -20 })), "so is its layer's");
});
