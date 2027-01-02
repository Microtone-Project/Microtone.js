// Item 545 — playing one row by itself (TAUD_ENGINE_SPEC.md §15.2): the row in
// the state the song has there, its notes ringing on after it with the
// transport stopped, and the next row going on from where this one ended.
//
// The reference is the engine itself: a row stepped has to sound, to the bit,
// as the song does when every row but that one has been blanked.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { EffectOp } from "../../core/engine/tables.js";
import { setRandomSource, makeSeededRandom } from "../../core/engine/rng.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { CMD, SNAP_FLOATS, SNAP_FLAGS } from "../../core/worklet/protocol.js";
import { applyAudioCommand, fillSnapshotInto, isTransportReset } from "../../core/worklet/engine-commands.js";
import { emptyCellBytes } from "../../src/doc/clipboard.js";
import * as IMX from "../../core/engine/imix.js";

setSamplingRate(48000);

const { OP_S, OP_M, OP_A, OP_B, OP_C, OP_D } = EffectOp;
const START = { bpm: 125, tickRate: 6, globalVolume: 0x80, mixingVolume: 0x80 };
const NOTE = 0x5000, LOOPED = 1, SHORT = 2;

/** Instrument 1 is a looped square that sounds until something ends it, 2 a
 *  one-shot of 2048 samples. `patterns`: {index: [[row, note, inst, effect,
 *  arg], …]}; `cues`: [[pattern per lane…], …], the last one halting. */
function songEngine(patterns, cues) {
  const eng = new TaudEngine();
  for (let i = 0; i < 2304; i++) eng.sampleBin[i] = i & 128 ? 0xff : 0x00;
  for (const [slot, ptr, len, mode] of [[LOOPED, 0, 256, 1], [SHORT, 256, 2048, 0]]) {
    const rec = new Uint8Array(256);
    const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
    w16(0, ptr); w16(4, len); w16(6, 32000); w16(12, len);
    rec[14] = mode; rec[21] = 0x3f; rec[171] = 255; rec[182] = 0xff; rec[186] = 1; rec[196] = 255; // (a new note cuts)
    eng.uploadInstrument(slot, rec);
  }
  for (const [idx, cells] of Object.entries(patterns)) {
    const pat = new Uint8Array(512);
    for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
    for (const [r, note, inst, effect = 0, arg = 0] of cells) {
      pat.set([note & 0xff, note >>> 8, inst], r * 8);
      pat.set([effect, arg & 0xff, arg >>> 8], r * 8 + 5);
    }
    eng.uploadPattern(Number(idx), pat);
  }
  cues.forEach((lanes, i) => eng.uploadCue(i, cueBytes(lanes, i === cues.length - 1)));
  eng.setMasterVolume(0, 255);
  return eng;
}
function cueBytes(lanes, halt) {
  const bytes = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { bytes[ch * 2] = 0xff; bytes[ch * 2 + 1] = 0x7f; }
  lanes.forEach((p, ch) => { bytes[ch * 2] = p & 0xff; bytes[ch * 2 + 1] = p >>> 8; });
  if (halt) bytes[17] |= 0x80; // word 0, bit 8
  return bytes;
}

const out = new Uint8Array(TRACKER_CHUNK * 2);
/** Render until the row is over; the chunks it took. */
function toRowEnd(eng) {
  for (let n = 1; n < 2000; n++) {
    eng.renderChunk(0, out);
    if (!eng.isPlaying(0)) return n;
  }
  throw new Error("the row never ended");
}
const jamming = (eng) => eng.playheads[0].jamActive;
const voice = (eng, lane) => eng.playheads[0].trackerState.voices[lane];
const peak = (eng) => { eng.renderChunk(0, out); return Math.max(...out.map((b) => Math.abs(b - 128))); };

test("one row plays, and its notes ring on with the transport stopped", () => {
  const eng = songEngine({ 0: [[0, NOTE, LOOPED], [1, NOTE, SHORT], [2, 0x5800, LOOPED]] }, [[0]]);
  assert.equal(eng.playRow(0, 0, 0, START), false, "nothing to go on from");
  assert.equal(eng.isPlaying(0), true);
  // 6 ticks of 20 ms
  const chunks = toRowEnd(eng);
  assert.equal(chunks, Math.ceil((6 * 960) / TRACKER_CHUNK));
  assert.equal(eng.getTrackerRow(0), 0, "the position stays on the row");
  for (let i = 0; i < 400; i++) eng.renderChunk(0, out);
  assert.ok(peak(eng) > 10, "a looped note rings as long as it is let");
  assert.equal(eng.isPlaying(0), false);
  const snap = new Float32Array(SNAP_FLOATS);
  fillSnapshotInto(eng, 0, snap);
  assert.equal(snap[SNAP_FLAGS], 2 | 4, "to the page it is an audition, and a row's");

  // the next row takes the lane from it, and a note that ends ends the ringing
  assert.equal(eng.playRow(0, 0, 1, START), true);
  toRowEnd(eng);
  for (let i = 0; i < 40; i++) eng.renderChunk(0, out);
  assert.equal(jamming(eng), false, "silence: nothing is left to render");
  // …and the row after still goes on from there
  assert.equal(eng.playRow(0, 0, 2, START), true);
  toRowEnd(eng);
  assert.ok(peak(eng) > 10);
  eng.stop(0);
  for (let i = 0; i < 4; i++) eng.renderChunk(0, out); // (through the ramp of a cut, as the mix is running)
  assert.equal(voice(eng, 0).active || jamming(eng), false, "Stop ends it");
  assert.equal(eng.playRow(0, 0, 3, START), false, "and what comes after Stop starts afresh");
});

test("stepping through a song leaves the lanes as playing it does", () => {
  const BUSY = {
    0: [[0, NOTE, 1, OP_S, 0x80ff], [1, 0, 0, OP_M, 0x2000], [2, 0, 0, OP_D, 0x0400], [3, 0, 0, OP_D, 0], [6, 0x5400, 0]],
    1: [[0, 0x4000, 1], [1, 0, 0, OP_A, 0x0300], [4, 0, 0, OP_S, 0xe200], [5, 0, 0, OP_S, 0x8020]],
  };
  const FIELDS = ["channelVolume", "channelPan", "noteVolume", "noteVal", "instrumentId", "active", "samplePos"];
  const state = (eng) => JSON.stringify([eng.getBPM(0), eng.getTickRate(0),
    ...[0, 1].map((l) => [...FIELDS.slice(0, 6).map((k) => voice(eng, l)[k]), voice(eng, l).mem])]);
  const played = songEngine(BUSY, [[0, 1]]), want = new Map();
  played.chaseTrackerRow(0, 0, 0);
  played.play(0);
  for (let i = 0; i < 400; i++) {
    played.renderChunk(0, out);
    const row = played.getTrackerRow(0);
    if (!want.has(row)) want.set(row, state(played));
  }
  const eng = songEngine(BUSY, [[0, 1]]);
  for (let row = 0; row < 8; row++) {
    assert.equal(eng.playRow(0, 0, row, START), row > 0, `row ${row}`);
    eng.renderChunk(0, out);
    assert.equal(state(eng), want.get(row), `row ${row}`);
    toRowEnd(eng);
    for (let i = 0; i < 7; i++) eng.renderChunk(0, out); // ringing changes nothing
  }
});

test("the next row is the one the song plays next; any other is chased", () => {
  const eng = songEngine({ 0: [[0, NOTE, 1], [1, 0, 0, OP_C, 4], [2, 0x5100, 1]], 1: [[4, 0x5200, 1]] }, [[0], [1], [1]]);
  eng.playRow(0, 0, 1, START);
  toRowEnd(eng);
  assert.equal(eng.playRow(0, 0, 2, START), false, "the song breaks out of the pattern on row 1");
  eng.playRow(0, 0, 1, START);
  toRowEnd(eng);
  assert.equal(eng.playRow(0, 1, 4, START), true, "to row 4 of the next");
  // back to a row before, with the song's state there and its own tempo
  toRowEnd(eng);
  eng.setBPM(0, 200);
  assert.equal(eng.playRow(0, 0, 0, START), false);
  assert.equal(eng.getBPM(0), 125);
  // the last row before a halt is a row like the others
  assert.equal(eng.playRow(0, 2, 63, START), false);
  toRowEnd(eng);
  assert.equal(jamming(eng), false, "(nothing sounded there)");
  assert.equal(eng.playRow(0, 3, 0, START), false, "and the song goes nowhere from it");
});

test("a pattern delay is the row's own; a step before the row is over cuts it short", () => {
  const eng = songEngine({ 0: [[0, NOTE, 1, OP_S, 0xe200], [1, 0x5100, 0]] }, [[0]]);
  eng.playRow(0, 0, 0, START);
  assert.equal(toRowEnd(eng), Math.ceil((3 * 6 * 960) / TRACKER_CHUNK), "the row and its two repetitions");
  eng.playRow(0, 0, 0, START);
  eng.renderChunk(0, out);
  assert.equal(eng.playRow(0, 0, 1, START), true);
  eng.renderChunk(0, out);
  assert.equal(voice(eng, 0).noteVal, 0x5100);
});

test("Play after a step plays on, and an audition sounds beside the ringing notes", () => {
  const eng = songEngine({ 0: [[0, NOTE, 1], [1, 0x5100, 1]] }, [[0]]);
  eng.playRow(0, 0, 0, START);
  toRowEnd(eng);
  eng.jamNote(0, eng.jamVoice(0), 0x6000, 1);
  eng.renderChunk(0, out);
  assert.equal(voice(eng, 0).active, true);
  eng.jamStopVoice(0, -1);
  for (let i = 0; i < 20; i++) eng.renderChunk(0, out);
  assert.equal(voice(eng, 0).active, true, "letting the piano key go leaves the row's notes");
  eng.chaseTrackerRow(0, 0, 0);
  eng.play(0);
  for (let i = 0; i < 40; i++) eng.renderChunk(0, out);
  assert.ok(eng.isPlaying(0) && eng.getTrackerRow(0) > 1, "a play is a play");
});

test("an audition out of silence is none of the row that has rung out", () => {
  const eng = songEngine({ 0: [[0, NOTE, SHORT]] }, [[0]]);
  eng.playRow(0, 0, 0, START);
  while (eng.isPlaying(0) || jamming(eng)) eng.renderChunk(0, out);
  eng.jamNote(0, eng.jamVoice(0), 0x6000, LOOPED);
  const snap = new Float32Array(SNAP_FLOATS);
  fillSnapshotInto(eng, 0, snap);
  assert.equal(snap[SNAP_FLAGS], 2);
});

test("a cue that is no part of the song is walked from its own first row", () => {
  // the instrument is the one the lane last used, which only its rows say
  const eng = songEngine({ 0: [[0, NOTE, 2]], 1: [[3, NOTE, 1], [5, 0x5100, 0]] }, [[0]]);
  eng.uploadCue(8191, cueBytes([1], true));
  eng.playRow(0, 8191, 5, START, true);
  eng.renderChunk(0, out);
  assert.equal(voice(eng, 0).instrumentId, 1);
  assert.equal(voice(eng, 0).noteVal, 0x5100);
  toRowEnd(eng);
  assert.equal(eng.playRow(0, 8191, 6, START, true), true);
});

test("the command carries the song's own settings, and drops no look-ahead", () => {
  const eng = songEngine({ 0: [[2, NOTE, 1]] }, [[0]]);
  const m = { t: CMD.PLAY_ROW, ph: 0, cue: 0, row: 2, bpm: 150, tickRate: 4, globalVolume: 90, mixingVolume: 80, alone: false };
  assert.equal(applyAudioCommand(eng, m), true);
  assert.deepEqual([eng.getBPM(0), eng.getTickRate(0), eng.getSongGlobalVolume(0), eng.getSongMixingVolume(0), eng.getTrackerRow(0)],
    [150, 4, 90, 80, 2]);
  assert.equal(isTransportReset(CMD.PLAY_ROW), false, "the notes of the row before ring on into it");
});

// ── the instruments' chains ──

/** The song of one short note with an echo on its instrument (feedback 0.35). */
function echoing() {
  const eng = songEngine({ 0: [[0, NOTE, SHORT]] }, [[0]]);
  const block = IMX.defaultImixBlock(1);
  block.equipment[IMX.IMX_DLAY] = { ...IMX.defaultEquipment(IMX.IMX_DLAY), on: true, bypass: false };
  eng.setImix([block]);
  eng.setInstrumentImixId(SHORT, 1);
  return eng;
}
/** Peaks of the spans until nothing is left to render, or `max` of them. */
function peaks(eng, max = 1500) {
  const all = [], ts = eng.playheads[0].trackerState;
  while (all.length < max && (eng.isPlaying(0) || jamming(eng))) {
    eng.renderChunk(0, out);
    all.push(ts.mixLeft.reduce((m, x) => Math.max(m, Math.abs(x)), 0));
  }
  return all;
}
/** How often the sound comes up again: the note, and each echo of it. */
const strikes = (p) => p.filter((x, i) => x > 1e-3 && !(p[i - 1] > 1e-3)).length;

test("the echoes of a row, and of an audition, sound after their note has ended", () => {
  const row = echoing();
  row.playRow(0, 0, 0, START);
  const played = peaks(row);
  assert.ok(strikes(played) >= 4, `a row's (${strikes(played)})`);
  assert.ok(played.length < 1500 && played.at(-1) < 1e-6, `until they have died away (${played.length}, ${played.at(-1)})`);
  const jam = echoing();
  jam.jamNote(0, jam.jamVoice(0), NOTE, SHORT);
  const jammed = peaks(jam);
  assert.ok(strikes(jammed) >= 4, `a piano key's (${strikes(jammed)})`);
  assert.equal(jamming(jam), false);
});

test("Stop ends the echoes too, and the next audition does not bring them back", () => {
  const eng = echoing();
  eng.playRow(0, 0, 0, START);
  for (let i = 0; i < 14; i++) eng.renderChunk(0, out); // the note is over, its echo to come
  assert.equal(voice(eng, 0).active, false, "premise");
  assert.equal(jamming(eng), true, "premise");
  eng.stop(0);
  assert.equal(strikes(peaks(eng)), 0);
  eng.jamNote(0, eng.jamVoice(0), 0x5000, LOOPED); // on no chain
  eng.jamStopVoice(0, -1);
  assert.equal(strikes(peaks(eng).slice(4)), 0, "what the chain held when it was stopped is gone");
});

// ── to the bit, on real songs ──

const DEMO = (name) => new URL(`../../assets/demo_projects/${name}.taud`, import.meta.url);

for (const [name, places] of [
  ["Huygens_clock", [[1, 0], [3, 16], [6, 32], [9, 8]]],
  ["Zeta_valley", [[2, 8], [11, 40], [30, 0], [43, 12]]],
  ["Temjin_speaki", [[4, 0], [20, 32], [60, 12]]],
  ["Eighth", [[1, 0], [5, 24], [12, 16]]],
]) {
  test(`${name}: a row stepped is that row of the song, with nothing after it`, async () => {
    const doc = parseTaud(await readFile(DEMO(name)));
    const song = doc.songs[0];
    const load = () => {
      setRandomSource(makeSeededRandom(7));
      const eng = new TaudEngine();
      loadIntoEngine(eng, doc, 0);
      return eng;
    };
    const start = { bpm: song.bpm, tickRate: song.tickRate, globalVolume: song.globalVolume, mixingVolume: song.mixingVolume };
    let heard = 0;
    for (const [cue, row] of places) {
      const ref = load(), eng = load();
      ref.chaseTrackerRow(0, cue, row);
      const size = song.patterns[0].length / 64, empty = emptyCellBytes(size === 16);
      song.patterns.forEach((was, p) => {
        const bytes = new Uint8Array(was.length);
        for (let r = 0; r < 64; r++) bytes.set(r === row ? was.subarray(r * size, (r + 1) * size) : empty, r * size);
        ref.uploadPattern(p, bytes);
      });
      // (a quick song comes to the cues after this one, which have that row too)
      const none = new Uint8Array(song.cues[0].length * 2).map((_, i) => (i & 1 ? 0x7f : 0xff));
      song.cues.forEach((_, c) => { if (c !== cue) ref.uploadCue(c, none); });
      ref.play(0);
      eng.playRow(0, cue, row, start);
      const A = ref.playheads[0].trackerState, B = eng.playheads[0].trackerState;
      // spans of every length: nothing may depend on where the row ends in one
      const spans = [512, 64, 333, 1, 480, 127];
      for (let i = 0; i < 260; i++) {
        const n = spans[i % spans.length];
        ref.renderFrames(0, n);
        eng.renderFrames(0, n);
        assert.ok(ref.isPlaying(0), "premise: the reference has not come to the song's end");
        assert.deepEqual(B.mixLeft.slice(0, n), A.mixLeft.slice(0, n), `cue ${cue} row ${row}, span ${i}`);
        assert.deepEqual(B.mixRight.slice(0, n), A.mixRight.slice(0, n), `cue ${cue} row ${row}, span ${i}`);
        if (B.mixLeft.slice(0, n).some((x) => x !== 0)) heard++;
      }
      assert.equal(eng.isPlaying(0), false, "the row was over in that time");
    }
    assert.ok(heard > 60, `premise: it sounded (${heard})`);
  });
}
