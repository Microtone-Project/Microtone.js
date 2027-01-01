// Where a note was STRUCK, as the snapshot's list of sounding voices reports it
// (protocol.js SNAP_EP_STRUCK_NOTE / _VOL): the point of an instrument's zones
// that the zone maps put a dot at. It stands still while envelopes, slides and
// fades move what sounds, and always lies in the patch the note plays.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { setSamplingRate, PATTERN_BYTES_WIDE, CELL_BYTES_WIDE } from "../../core/engine/constants.js";
import { makeInstPatch, writePatchesBlob, buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { fillSnapshotInto } from "../../core/worklet/engine-commands.js";
import {
  SNAP_FLOATS, SNAP_EP_COUNT, SNAP_EP_ENTRIES, SNAP_EP_STRIDE, SNAP_EP_INST,
  SNAP_EP_STRUCK_NOTE, SNAP_EP_STRUCK_VOL, SNAP_HEADER_SIZE, SNAP_V_EFF_VOL, SNAP_V_NOTE,
} from "../../core/worklet/protocol.js";
import { SPAN } from "../fixtures/span.js";
import { parseEffect } from "../fixtures/fxcell.js";

setSamplingRate(32000);
const CHUNKS_PER_TICK = 640 / SPAN; // 125 BPM at 32 kHz

/** Instrument 1: two zones in velocity, 0‥183 and 184‥255, and a volume
 *  envelope that falls. `dnv` its default note volume, `nna` its byte 186. */
function engineWith({ dnv = 255, nna = 0 } = {}) {
  const eng = new TaudEngine();
  eng.setCellFormat(true);
  for (let i = 0; i < 1000; i++) eng.sampleBin[i] = 128 + ((i % 100) - 50);
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(4, 1000); w16(6, 32000); w16(12, 1000);
  rec[14] = 1;
  rec[16] = 0x20;                                   // the volume envelope is present
  rec[21] = 63; rec[22] = 0x40; rec[23] = 20;       // 63 falling to 20
  rec[171] = 255; rec[182] = 0xff; rec[186] = nna; rec[196] = dnv;
  const zone = (volumeStart, volumeEnd) => makeInstPatch({
    pitchStart: 0x20, pitchEnd: 0xffff, volumeStart, volumeEnd,
    samplePtr: 0, sampleLength: 1000, loopEnd: 1000, samplingRate: 32000, loopMode: 1,
  });
  for (const slot of [1, 2]) {
    eng.uploadInstrument(slot, rec);
    eng.uploadInstrumentPatches(slot, writePatchesBlob([zone(0, 45), zone(46, 63)]));
  }
  return eng;
}

/** Rows of `{ row, note, inst, vol, fx }`, `fx` as fxcell.js reads it. */
function play(eng, rows) {
  const pat = new Uint8Array(PATTERN_BYTES_WIDE);
  for (let r = 0; r < 64; r++) pat[r * CELL_BYTES_WIDE + 8] = 0x33;
  for (const c of rows) {
    const o = c.row * CELL_BYTES_WIDE;
    if (c.note) { pat[o] = c.note & 0xff; pat[o + 1] = c.note >>> 8; }
    pat[o + 2] = c.inst ?? 0;
    if (c.vol !== undefined) { pat[o + 3] = c.vol; pat[o + 8] = 0x03; }
    if (c.fx) {
      const { effect, effectArg } = parseEffect(c.fx);
      pat[o + 5] = effect; pat[o + 6] = effectArg & 0xff; pat[o + 7] = effectArg >>> 8;
    }
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0; cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  eng.setCuePosition(0, 0);
  eng.play(0);
}
const out = new Uint8Array(SPAN * 2);
const ticks = (eng, n) => { for (let i = 0; i < n * CHUNKS_PER_TICK; i++) eng.renderFrames(0, SPAN, out); };

/** Every sounding voice as `[instrument, struck note, struck volume]`. */
function struck(eng) {
  const f = new Float32Array(SNAP_FLOATS);
  fillSnapshotInto(eng, 0, f);
  const list = [];
  for (let k = 0; k < f[SNAP_EP_COUNT]; k++) {
    const o = SNAP_EP_ENTRIES + k * SNAP_EP_STRIDE;
    list.push([f[o + SNAP_EP_INST], f[o + SNAP_EP_STRUCK_NOTE], f[o + SNAP_EP_STRUCK_VOL]]);
  }
  list.sounds = [f[SNAP_HEADER_SIZE + SNAP_V_NOTE], f[SNAP_HEADER_SIZE + SNAP_V_EFF_VOL]];
  return list;
}
const patchOf = (eng) => eng.playheads[0].trackerState.voices[0].activePatchIndex;

test("it stands still while the note decays, slides and fades", () => {
  const eng = engineWith();
  play(eng, [
    { row: 0, note: 0x5000, inst: 1, vol: 184 },
    { row: 1, fx: "D $0400" }, { row: 2, fx: "F $0040" }, { row: 3, fx: "H $4488" },
    { row: 4, note: 0x5800, fx: "G $0100" }, { row: 5, note: 0x0003 },
  ]);
  ticks(eng, 1);
  const first = struck(eng);
  assert.deepEqual([...first], [[1, 0x5000, 184]]);
  const notes = new Set(), vols = new Set();
  for (let t = 1; t < 40; t++) {
    ticks(eng, 1);
    const now = struck(eng);
    assert.deepEqual([...now], [[1, 0x5000, 184]], `tick ${t}`);
    notes.add(now.sounds[0]); vols.add(now.sounds[1]);
  }
  assert.ok(notes.size > 4 && vols.size > 10, `it did bend and fade (${notes.size}, ${vols.size})`);
});

test("it lies in the patch the note plays, whatever gives the volume", () => {
  for (let v = 0; v < 256; v++) {
    const eng = engineWith();
    play(eng, [{ row: 0, note: 0x5000, inst: 1, vol: v }]);
    ticks(eng, 1);
    assert.deepEqual([...struck(eng)], [[1, 0x5000, v]]);
    assert.equal(patchOf(eng), v >= 184 ? 1 : 0, `volume ${v}`);
  }
  for (let dnv = 1; dnv < 256; dnv++) {     // no volume on the row: the instrument's own
    const eng = engineWith({ dnv });
    play(eng, [{ row: 0, note: 0x5000, inst: 1 }]);
    ticks(eng, 1);
    const [[, , vol]] = struck(eng);
    assert.ok(Math.abs(vol - dnv) <= 3, `${dnv} → ${vol}`);
    assert.equal(patchOf(eng), vol >= 184 ? 1 : 0, `default volume ${dnv} → ${vol}`);
  }
});

test("another strike moves it: a note, and Q at its new volume", () => {
  const eng = engineWith();
  play(eng, [
    { row: 0, note: 0x5000, inst: 1, vol: 200 },
    { row: 1, note: 0x5400, vol: 40 },
    { row: 2, note: 0x5400, inst: 1, vol: 200, fx: "Q $7300" },   // ×1/2 at every third tick
  ]);
  ticks(eng, 1);
  assert.deepEqual([...struck(eng)], [[1, 0x5000, 200]]);
  ticks(eng, 6);
  assert.deepEqual(struck(eng)[0], [1, 0x5400, 40]);   // (the other still rings in its cut's ramp)
  const seen = [];
  for (let t = 0; t < 10; t++) {
    ticks(eng, 1);
    const [[, note, vol]] = struck(eng);
    assert.equal(note, 0x5400);
    if (seen.at(-1) !== vol) seen.push(vol);
  }
  assert.deepEqual(seen, [40, 200, 100], "the row before, the note, the strike after it");
});

test("every layer has its own, and the notes left behind keep theirs", () => {
  const eng = engineWith({ nna: 2 });               // Continue
  eng.uploadInstrument(3, buildMetaRecord([
    makeMetaLayer(1, 159, 0, 0x20, 0xffff, 0, 63), makeMetaLayer(2, 159, 0x400, 0x20, 0xffff, 0, 63),
  ]));
  play(eng, [
    { row: 0, note: 0x5000, inst: 3, vol: 190 }, { row: 1, fx: "E $0040" },
    { row: 2, note: 0x6000, inst: 3, vol: 90 },
  ]);
  ticks(eng, 1);
  assert.deepEqual([...struck(eng)], [[1, 0x5000, 190], [2, 0x5400, 190]]);
  ticks(eng, 10);
  assert.deepEqual([...struck(eng)], [[1, 0x5000, 190], [2, 0x5400, 190]], "slid");
  ticks(eng, 3);
  const by = (a, b) => a[1] - b[1];
  assert.deepEqual([...struck(eng)].sort(by),
    [[1, 0x5000, 190], [2, 0x5400, 190], [1, 0x6000, 90], [2, 0x6400, 90]], "two struck, two ringing on");
});

test("an instrument number binds the note again, at the volume it has come to", () => {
  const eng = engineWith();
  play(eng, [{ row: 0, note: 0x5000, inst: 1, vol: 200 }, { row: 1, vol: 60 }, { row: 2, inst: 1 }]);
  ticks(eng, 7);
  assert.deepEqual([...struck(eng)], [[1, 0x5000, 200]], "a volume alone strikes nothing");
  assert.equal(patchOf(eng), 1);
  ticks(eng, 6);
  assert.equal(patchOf(eng), 0, "the soft zone's sample now");
  assert.deepEqual([...struck(eng)], [[1, 0x5000, 60]]);
});

test("a song of the legacy cell reports the same axis", () => {
  const eng = engineWith();
  eng.setCellFormat(false);
  const vi = eng.jamVoice(0);
  eng.jamNote(0, vi, 0x5000, 1);
  eng.renderFrames(0, SPAN, out);
  const [[, note, vol]] = struck(eng);
  assert.equal(note, 0x5000);
  assert.ok(vol >= 252, `full volume is the top: ${vol}`);
});
