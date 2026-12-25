// A note WITHOUT an instrument number (engine spec §5.2, item 482): it plays
// the lane's instrument, the last number on the lane, and what a number would
// bring — the default volume and pan — stays as it is. A number beside a
// key-off, a cut or a fade counts too (item 483): it is the next note's, and
// sets the volume of the one let go.
//
// A metainstrument used to be forgotten after its own note: the foreground
// voice plays layer 0's (or operator 0's) instrument, and a bare note asked
// the voice. So it sounded that one alone, at the written pitch.

import { test } from "node:test";
import assert from "node:assert/strict";

import { setSamplingRate } from "../../core/engine/constants.js";
import { buildMetaRecord, makeMetaLayer, META_TYPE_FM, FM_WORD_OSC, FM_WORD_MOD, FmOp } from "../../core/engine/inst.js";
import { buildReleaseSection, releaseGuard } from "../../core/format/release-section.js";
import { bendGhosts } from "../../src/doc/bendghosts.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { EffectOp } from "../../core/engine/tables.js";
import { play, lane0, perTick, SET, C4 } from "../fixtures/lane.js";

setSamplingRate(48000);

const E4 = 0x5555, META = 9, ROW = 6;

/** Slot `slot`: slot 1's loop at `rate`, with a default pan (0…255) if it is given one. */
function plain(eng, slot, { rate = 48000, pan = null, vol = 255 } = {}) {
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, 1000); w16(6, rate); w16(12, 1000);
  rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = vol;
  if (pan !== null) { rec[17] = 0x80; rec[177] = pan; }
  eng.uploadInstrument(slot, rec);
}

/** Every voice of lane 0's own note (a rack let go rings on with its operators): [instrument, pitch, note volume, note pan]. */
function sounding(eng) {
  const ts = eng.playheads[0].trackerState, v = lane0(eng);
  const kids = [...ts.backgroundVoices].filter((b) => b.active && b.partOfNote === v.noteSerial);
  return [v, ...kids].filter((x) => x.active).map((x) => [x.instrumentId, x.noteVal, x.noteVolume, x.notePan]);
}

/** What sounds on tick 3 of each row; `more(eng)` uploads instruments. */
function rows(cells, n, more) {
  const eng = play(cells);
  more(eng);
  return perTick(eng, n * ROW, () => sounding(eng)).filter((_, t) => t % ROW === 3);
}

const layered = (eng) => {
  plain(eng, 2); plain(eng, 3);
  eng.uploadInstrument(META, buildMetaRecord([
    makeMetaLayer(2, 159, -0x1000, 0, 0xffff, 0, 63), makeMetaLayer(3, 159, 0x0700, 0, 0xffff, 0, 63)]));
};

test("a bare note plays the whole layered metainstrument, each layer at its own pitch", () => {
  const [, bare, , numbered] = rows({ 0: { note: C4, inst: META }, 1: { note: E4, inst: 0 }, 3: { note: E4, inst: META } }, 4, layered);
  assert.deepEqual(bare.map((v) => v.slice(0, 2)), [[2, E4 - 0x1000], [3, E4 + 0x0700]]);
  assert.deepEqual(bare, numbered);
});

test("…and keeps the lane's note volume, where a number brings the default back", () => {
  const [first, slid, bare, numbered] = rows({
    0: { note: C4, inst: META }, 1: { inst: 0, vol: [SET, 100] }, 2: { note: E4, inst: 0 }, 3: { note: E4, inst: META },
  }, 4, layered);
  const volumes = (r) => r.map((v) => v[2]);
  assert.deepEqual([first, slid, bare, numbered].map(volumes), [[255, 255], [100, 100], [100, 100], [255, 255]]);
});

test("…and its note pan: the layers keep their places round it, and a number sends them home", () => {
  const spread = (eng) => {
    plain(eng, 2, { pan: 64 }); plain(eng, 3, { pan: 192 });
    eng.uploadInstrument(META, buildMetaRecord([
      makeMetaLayer(2, 159, 0, 0, 0xffff, 0, 63), makeMetaLayer(3, 159, 0, 0, 0xffff, 0, 63)]));
  };
  const eng = play({ 0: { note: C4, inst: META }, 2: { note: E4, inst: 0 }, 3: { note: E4, inst: META } });
  spread(eng);
  const pans = perTick(eng, 4 * ROW, (v) => {
    const got = sounding(eng).map((x) => x[3]);
    if (eng.playheads[0].trackerState.rowIndex === 1) v.notePan = -30;     // as a pan slide leaves it
    return got;
  }).filter((_, t) => t % ROW === 3);
  assert.deepEqual([pans[0], pans[2], pans[3]], [[-64, 64], [-30, 98], [-64, 64]]);
});

test("the volume the lane has picks the layers, as one written beside the note would", () => {
  const split = (eng) => {
    plain(eng, 2); plain(eng, 3);
    eng.uploadInstrument(META, buildMetaRecord([
      makeMetaLayer(2, 159, 0, 0, 0xffff, 32, 63), makeMetaLayer(3, 159, 0, 0, 0xffff, 0, 31)]));
  };
  const got = rows({
    0: { note: C4, inst: META }, 1: { inst: 0, vol: [SET, 40] }, 2: { note: E4, inst: 0 }, 3: { note: E4, inst: META, vol: [SET, 40] },
  }, 4, split).map((r) => r.map((v) => v[0]));
  assert.deepEqual(got, [[2], [2], [3], [3]]);
});

test("a bare note on an FM rack sounds the rack, not operator 0 alone", () => {
  const rack = (eng) => {
    plain(eng, 2); plain(eng, 3);
    eng.uploadInstrument(META, buildMetaRecord([
      makeMetaLayer(2, 159, 0x0400, 0, 0xffff, 0, 63), makeMetaLayer(3, 159, 0x1000, 0, 0xffff, 0, 63)],
    { type: META_TYPE_FM, program: [FM_WORD_OSC | 1, FM_WORD_MOD | 0, FmOp.END] }));
  };
  const eng = play({ 0: { note: C4, inst: META }, 1: { note: E4, inst: 0 } });
  rack(eng);
  const got = perTick(eng, 2 * ROW, (v) => [v.fmRig !== null, sounding(eng).map((x) => x.slice(0, 2))]).filter((_, t) => t % ROW === 3);
  assert.deepEqual(got, [
    [true, [[2, C4 + 0x0400], [3, C4 + 0x1000]]],
    [true, [[2, E4 + 0x0400], [3, E4 + 0x1000]]]]);
});

test("a metainstrument's number alone changes nothing of the note that sounds, and the next bare note plays it", () => {
  const got = rows({ 0: { note: C4, inst: 1 }, 1: { inst: META }, 2: { note: E4, inst: 0 } }, 3, layered).map((r) => r.map((v) => v.slice(0, 2)));
  assert.deepEqual(got, [[[1, C4]], [[1, C4]], [[2, E4 - 0x1000], [3, E4 + 0x0700]]]);
});

test("a bare note after a plain instrument's number alone belongs to that instrument: its chain, its meter, its release", () => {
  const names = ["", "One", "Two", "Rel"];
  const eng = play({ 0: { note: C4, inst: 1 }, 1: { inst: 2 }, 2: { note: E4, inst: 0 }, 3: { note: C4, inst: META }, 4: { inst: 2 }, 5: { note: E4, inst: 0 } });
  layered(eng);
  eng.setReleases(buildReleaseSection(new Map([[2, { release: 3, flags: 0, decay: 0, guard: releaseGuard("Two", "Rel") }]])),
    new TextEncoder().encode(names.join("\x1e")));
  const got = perTick(eng, 6 * ROW, (v) => [v.instrumentId, v.displayInst, v.relArmed ? v.relInst : 0]).filter((_, t) => t % ROW === 3);
  assert.deepEqual(got[0], [1, 1, 0]);
  assert.deepEqual(got[2], [2, 2, 3]);
  assert.deepEqual(got[5], [2, 2, 3]);
});

test("the bend trail goes by the same instrument", () => {
  const Z = EffectOp.OP_Z;
  const eng = play({ 0: { note: C4, inst: 1 }, 1: { inst: 2 }, 2: { note: E4, inst: 0 }, 3: { inst: 3, fx: [[Z, 0xd100]] } });
  plain(eng, 2, { rate: 24000 }); plain(eng, 3);
  const pitch = perTick(eng, 5 * ROW, (v) => v.noteVal)[4 * ROW + 3];
  assert.equal(pitch, E4 - 0x1000, "twice the rate, an octave down");
  const cells = Array.from({ length: 64 }, () => Object.assign(new TaudPlayData(), { volumeEff: 3, volume: 0, panEff: 3, pan: 0 }));
  Object.assign(cells[0], { note: C4, instrment: 1 });
  cells[1].instrment = 2;
  cells[2].note = E4;
  Object.assign(cells[3], { instrment: 3, effect: Z, effectArg: 0xd100 });
  const pitches = [];
  bendGhosts(cells, { rowLimit: 64, speed: 6, wide: true, instruments: eng.instruments, pitches });
  assert.equal(pitches[4], pitch);
});

for (const [word, name] of [[1, "key-off"], [2, "cut"], [3, "fade"], [4, "fast fade"]]) {
  test(`a number beside a ${name} is the next bare note's, and sets the volume`, () => {
    const eng = play({ 0: { note: C4, inst: 1, vol: [SET, 100] }, 1: { note: word, inst: 2 }, 2: { note: E4, inst: 0 } });
    plain(eng, 2, { vol: 200 });
    const got = perTick(eng, 3 * ROW, (v) => [v.instrumentId, v.noteVolume, v.keyOff, v.noteFading, v.active]).filter((_, t) => t % ROW === 3);
    assert.deepEqual(got[0], [1, 100, false, false, true]);
    // The note that was let go is let go all the same, on its own instrument.
    assert.deepEqual(got[1].slice(0, 2), [1, 200]);
    assert.deepEqual([got[1][2], got[1][3], got[1][4]], [word === 1, word > 2, word !== 2]);
    assert.deepEqual(got[2], [2, 200, false, false, true]);
  });
}

test("…but a volume beside it has the last word, and a metainstrument's number leaves the volume alone", () => {
  const eng = play({ 0: { note: C4, inst: 1, vol: [SET, 100] }, 1: { note: 1, inst: 2, vol: [SET, 60] }, 2: { note: 1, inst: META }, 3: { note: E4, inst: 0 } });
  layered(eng);
  const got = perTick(eng, 4 * ROW, (v) => [v.noteVolume, sounding(eng).length]).filter((_, t) => t % ROW === 3);
  assert.deepEqual(got, [[100, 1], [60, 1], [60, 1], [60, 2]]);
});

test("a pattern delay's repeats do not read the number again", () => {
  const eng = play({ 0: { note: C4, inst: 1 }, 1: { note: 1, inst: 2, fx: [[EffectOp.OP_S, 0xe100], [EffectOp.OP_D, 0x0800]] } });
  plain(eng, 2, { vol: 200 });
  const got = perTick(eng, 3 * ROW, (v) => v.noteVolume);
  assert.ok(got[2 * ROW] < got[2 * ROW - 1] + 1 && got[2 * ROW] < 200, `the slide goes on: ${got.slice(ROW)}`);
});

test("the volume trail knows a number beside a key-off", () => {
  const D = EffectOp.OP_D, song = { 0: { note: C4, inst: 1, vol: [SET, 100] }, 1: { note: 1, inst: 2 }, 2: { fx: [[D, 0x0200]] }, 3: {} };
  const eng = play(song);
  plain(eng, 2, { vol: 200 });
  const vols = perTick(eng, 4 * ROW, (v) => v.noteVolume).filter((_, t) => t % ROW === 0);
  const cells = Array.from({ length: 64 }, () => Object.assign(new TaudPlayData(), { volumeEff: 3, volume: 0, panEff: 3, pan: 0 }));
  Object.assign(cells[0], { note: C4, instrment: 1, volumeEff: 0, volume: 100 });
  Object.assign(cells[1], { note: 1, instrment: 2 });
  Object.assign(cells[2], { effect: D, effectArg: 0x0200 });
  const g = bendGhosts(cells, { rowLimit: 64, speed: 6, wide: true, instruments: eng.instruments });
  assert.deepEqual(vols.slice(0, 2), [100, 200]);
  assert.equal(g[3]?.vol, vols[3], "slid down from 200");
});

test("Z $DF00 beside a key-off holds the note again on the same tick, and the number is the next note's still", () => {
  const eng = play({ 0: { note: C4, inst: 1 }, 1: { note: 1, inst: 2, fx: [[EffectOp.OP_Z, 0xdf00]] }, 2: { note: E4, inst: 0 } });
  plain(eng, 2, { vol: 200 });
  const got = perTick(eng, 3 * ROW, (v) => [v.instrumentId, v.keyOff, v.noteVolume]);
  assert.ok(got.slice(0, 2 * ROW).every(([inst, off]) => inst === 1 && !off));
  assert.deepEqual([got[ROW][2], got[2 * ROW]], [200, [2, false, 200]]);
});
