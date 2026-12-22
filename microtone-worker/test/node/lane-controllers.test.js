// The lane controllers — the commands ! @ # $ % ^ (TAUD_NOTE_EFFECTS.md §8) —
// and the `IMod` section that says what an instrument makes of them
// (TAUD_FILE_FORMAT.md §9.25, engine spec §5.11, item 422): each command sets
// its two controllers and leaves one written $FF, or an invalid one, alone;
// they stand before the row's note; the sustain pedal holds key-offs until it
// comes up; a layer sounds by its conditions, or as a controller moves into a
// trigger; a route moves a voice's pitch, vibrato, volume, pan and filter by
// the difference from where its controller rests; `^` delays a key-off and
// gives its release a velocity.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { EffectOp, EXT_CAPABLE_OPS, LANE_CONTROL_FIELDS } from "../../core/engine/tables.js";
import { buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { buildReleaseSection, releaseGuard, IREL_KEY } from "../../core/format/release-section.js";
import * as M from "../../core/format/inst-mod-section.js";

setSamplingRate(32000);

const TICK = 640;          // 125 BPM at 32 kHz
const ROW = 6 * TICK;
const { OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT, OP_CARET, OP_COLON, OP_S } = EffectOp;
const KEY_OFF = 0x0001;
const UNSET = 0xff;
// Slot 1 the layered instrument over 2 (pedal up), 3 (pedal down), 4 (a
// pedal's own noise); 5 a release instrument.
const NAMES = ["", "Piano", "Up", "Down", "Thump", "Damper"];
const te = new TextEncoder();
/** A layer over the whole keyboard and every volume, at unity. */
const whole = (instIdx) => makeMetaLayer(instIdx, 159, 0, 0, 0xffff, 0, 63);
const INAM = te.encode(NAMES.join("\x1e"));

function record(ptr, { nna = 0, fade = 0x40 } = {}) {
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(0, ptr); w16(4, 2000); w16(6, 32000); w16(12, 2000);
  rec[14] = 1;
  rec[21] = 0x3f;
  rec[171] = 255;
  rec[172] = fade;
  rec[186] = nna;
  rec[196] = 255;
  return rec;
}

/** The `IMod` payload of {slot: [items]}. */
const mods = (bySlot, names = NAMES) => M.buildInstModSection(new Map(Object.entries(bySlot).map(([s, items]) =>
  [Number(s), { guard: M.instModGuard(names[s]), items: items.map(M.makeModItem) }])));

const UP = { source: M.CTL_SUSTAIN, lo: 0, hi: 63 };
const DOWN = { source: M.CTL_SUSTAIN, lo: 64, hi: 127 };

function makeEngine({ imod = null, names = INAM, layers = [2, 3], nna = 0, wide = false, releases = null } = {}) {
  const eng = new TaudEngine();
  for (let i = 0; i < 8192; i++) eng.sampleBin[i] = 0x80 + ((i & (8 << (i >> 11))) ? 50 : -50);
  eng.uploadInstrument(1, buildMetaRecord(layers.map(whole)));
  for (const s of [2, 3, 4, 5]) eng.uploadInstrument(s, record((s - 2) * 2048, { nna }));
  eng.setInstMods(imod, names);
  if (releases) eng.setReleases(releases, names);
  return eng;
}

/** rows: [[row, note, inst, [op, arg], [op2, arg2]]] on lane 0, played. */
function play(eng, rows, { wide = false } = {}) {
  const S = wide ? 16 : 8;
  const pat = new Uint8Array(64 * S);
  for (let r = 0; r < 64; r++) { if (wide) { pat[r * 16 + 4] = 0xf0; } else { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; } }
  for (const [row, note, inst, fx, fx2] of rows) {
    const o = row * S;
    pat[o] = note & 0xff; pat[o + 1] = note >> 8; pat[o + 2] = inst;
    if (fx) { pat[o + 5] = fx[0]; pat[o + 6] = fx[1] & 0xff; pat[o + 7] = fx[1] >> 8; }
    if (fx2) { pat[o + 10] = fx2[0]; pat[o + 11] = fx2[1] & 0xff; pat[o + 12] = fx2[1] >> 8; }
  }
  eng.setCellFormat(wide);
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0; cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125);
  eng.setTickRate(0, 6);
  eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
  return eng;
}

function render(eng, samples) {
  const buf = new Uint8Array(TRACKER_CHUNK * 2);
  for (let i = 0; i < Math.ceil(samples / TRACKER_CHUNK); i++) eng.renderChunk(0, buf);
  return eng;
}

const ts = (eng) => eng.playheads[0].trackerState;
const lane = (eng) => ts(eng).voices[0];
const bg = (eng) => ts(eng).backgroundVoices.filter((v) => v.active);
/** The instruments sounding on lane 0, the lane's own first. */
const sounding = (eng) => [lane(eng), ...bg(eng)].filter((v) => v.active).map((v) => v.instrumentId);

test("the section: what is built is what is read, and an entry a reader cannot know ends it", () => {
  const items = [
    M.makeModItem({ ...DOWN, rest: 0 }),
    M.makeModItem({ source: M.CTL_FOOT, trigger: true, lo: 1, hi: 127, param: 0x5000 }),
    M.makeModItem({ kind: M.MOD_VIBRATO, source: M.CTL_MODULATION, curve: M.CURVE_CONCAVE | M.CURVE_BIPOLAR, amount: -50,
      param: 1433, noteLo: 0x4000, noteHi: 0x5fff, volLo: 5, volHi: 20 }),
  ];
  const payload = M.buildInstModSection(new Map([[7, { guard: 0x1234, items }], [3, { guard: 1, items: items.slice(0, 1) }]]));
  assert.equal(payload.length, 2 * M.IMOD_HEADER + 4 * M.IMOD_ITEM);
  const back = M.parseInstModSection(payload);
  assert.deepEqual([...back.keys()], [3, 7]);
  assert.deepEqual(back.get(7), { guard: 0x1234, items });
  assert.equal(M.buildInstModSection(new Map([[1, { guard: 0, items: [] }]])), null);
  const later = payload.slice();
  later[M.IMOD_HEADER + M.IMOD_ITEM + 4] = 1;           // the second entry's version
  assert.deepEqual([...M.parseInstModSection(later).keys()], [3]);
});

test("each command sets its two controllers; $FF and an invalid value leave one alone", () => {
  const C = { modulation: 0, breath: 1, aftertouch: 2, foot: 3, sustain: 4 };
  for (const op of [OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT]) {
    const [hi, lo] = LANE_CONTROL_FIELDS[op].map((f) => C[f]);
    const at = (rows) => [...lane(render(play(makeEngine(), rows), ROW * rows.length - TICK)).laneCtl];
    const none = at([[0, 0x5000, 1]]);
    assert.deepEqual(none, [UNSET, UNSET, UNSET, UNSET, UNSET]);
    const set = at([[0, 0x5000, 1, [op, 0x1234]]]);
    assert.equal(set[hi], 0x12); assert.equal(set[lo], 0x34);
    assert.equal(set.filter((v) => v !== UNSET).length, 2);
    // $FF in one byte, then in the other; then two invalid ones.
    const kept = at([[0, 0x5000, 1, [op, 0x1234]], [1, 0, 0, [op, 0xff40]], [2, 0, 0, [op, 0x7fff]], [3, 0, 0, [op, 0x80fe]]]);
    assert.equal(kept[hi], 0x7f); assert.equal(kept[lo], 0x40);
  }
});

test("the pedal picks the layer a note strikes — from its own row on, the first layer that sounds the lane's own", () => {
  const imod = mods({ 2: [UP], 3: [DOWN] });
  assert.deepEqual(sounding(render(play(makeEngine({ imod }), [[0, 0x5000, 1]]), TICK)), [2], "never set: up");
  assert.deepEqual(sounding(render(play(makeEngine({ imod }), [[0, 0x5000, 1, [OP_HASH, 0xff7f]]]), TICK)), [3], "down on the note's own row");
  assert.deepEqual(sounding(render(play(makeEngine({ imod }), [[0, 0x5000, 1, [OP_HASH, 0xff3f]]]), TICK)), [2], "$3F is up");
  const later = [[0, 0x5000, 1], [1, 0, 0, [OP_HASH, 0xff40]], [2, 0x5400, 1]];
  assert.deepEqual(sounding(render(play(makeEngine({ imod }), later), ROW * 2 - TICK)), [2], "a sounding note keeps its layer");
  assert.equal(lane(render(play(makeEngine({ imod }), later), ROW * 2 + TICK)).instrumentId, 3, "the next note takes the other");
  // Without the section, or with one the names do not match, both sound.
  assert.deepEqual(sounding(render(play(makeEngine(), [[0, 0x5000, 1]]), TICK)), [2, 3]);
  assert.deepEqual(sounding(render(play(makeEngine({ imod: mods({ 2: [UP], 3: [DOWN] }, ["", "", "x", "y"]) }), [[0, 0x5000, 1]]), TICK)), [2, 3]);
  // No layer left: silence.
  assert.deepEqual(sounding(render(play(makeEngine({ imod: mods({ 2: [DOWN], 3: [DOWN] }) }), [[0, 0x5000, 1]]), TICK)), []);
});

test("a condition holds over its own range of pitches and volumes, and rests where it says", () => {
  const strikes = (item, note = 0x5000) =>
    sounding(render(play(makeEngine({ imod: mods({ 3: [item] }) }), [[0, note, 1]]), TICK)).includes(3);
  assert.equal(strikes({ ...DOWN, noteLo: 0x5000, noteHi: 0x5fff }), false);
  assert.equal(strikes({ ...DOWN, noteLo: 0x5000, noteHi: 0x5fff }, 0x4fff), true, "out of its range: no condition");
  assert.equal(strikes({ ...DOWN, volHi: 62 }), true);
  assert.equal(strikes({ ...DOWN, rest: 100 }), true, "rests inside");
});

test("the sustain pedal holds a key-off, the note under a new note, and a past-note off, until it comes up", () => {
  const imod = mods({ 2: [UP], 3: [DOWN] });
  const down = [0, 0x5000, 1, [OP_HASH, 0xff7f]];
  const held = play(makeEngine({ imod }), [down, [1, KEY_OFF, 0], [3, 0, 0, [OP_HASH, 0xff00]]]);
  render(held, ROW * 3 - TICK);
  assert.equal(lane(held).keyOff, false);
  assert.equal(lane(held).pedalHeld, true);
  render(held, TICK * 2);
  assert.equal(lane(held).keyOff, true, "the pedal is up");
  // …and without the pedal the same key-off releases at once.
  assert.equal(lane(render(play(makeEngine({ imod }), [[0, 0x5000, 1], [1, KEY_OFF, 0]]), ROW + TICK)).keyOff, true);

  const next = play(makeEngine({ imod }), [down, [1, 0x5400, 1], [2, 0, 0, [OP_S, 0x7100]], [3, 0, 0, [OP_HASH, 0xff00]]]);
  render(next, ROW * 3 - TICK);
  const ghost = bg(next).find((v) => v.noteVal === 0x5000);
  assert.ok(ghost && !ghost.keyOff && ghost.pedalHeld, "the first note rings on");
  render(next, TICK * 2);
  assert.equal(ghost.keyOff, true);
  assert.equal(lane(next).keyOff, false, "the note whose key is still down is not let go");

  // A New Note Action of cut is a cut, pedal or no pedal.
  const cut = render(play(makeEngine({ imod, nna: 1 }), [down, [1, 0x5400, 1]]), ROW + TICK * 3);
  assert.equal(bg(cut).length, 0);
});

test("under the pedal a KEY release sounds as the key goes, any other as the pedal comes up", () => {
  const rows = [[0, 0x5000, 1, [OP_HASH, 0xff7f]], [1, KEY_OFF, 0], [3, 0, 0, [OP_HASH, 0xff00]]];
  for (const [flags, early] of [[IREL_KEY, 1], [0, 0]]) {
    const releases = buildReleaseSection(new Map([[1, { release: 5, flags, decay: 0, guard: releaseGuard("Piano", "Damper") }]]));
    const eng = play(makeEngine({ layers: [2], releases }), rows);
    const count = () => bg(eng).filter((v) => v.instrumentId === 5).length;
    render(eng, ROW + TICK * 2);
    assert.equal(count(), early, `flags ${flags}`);
    render(eng, ROW * 2);
    assert.equal(count(), 1, `flags ${flags}: once`);
  }
});

test("^ delays its row's key-off and gives the release its velocity; without a key-off it does nothing", () => {
  const releases = buildReleaseSection(new Map([[1, { release: 5, flags: 0, decay: 0, guard: releaseGuard("Piano", "Damper") }]]));
  const at = (arg, samples, note = KEY_OFF) => {
    const eng = render(play(makeEngine({ layers: [2], releases }), [[0, 0x5000, 1], [1, note, 0, [OP_CARET, arg]]]), ROW + samples);
    return { off: lane(eng).keyOff, rel: bg(eng).find((v) => v.instrumentId === 5) };
  };
  assert.equal(at(0x03ff, TICK * 2).off, false);
  const late = at(0x03ff, TICK * 4);
  assert.equal(late.off, true);
  assert.equal(late.rel.noteVolume, 0x3f, "$FF: the note's own volume");
  assert.equal(at(0xff20, TICK).rel.noteVolume, Math.round(0x20 * 63 / 127));
  assert.equal(at(0x0040, TICK).rel.noteVolume, 32);
  assert.equal(at(0x0040, TICK, 0).off, false);
  // A release layer may ask for a range of it.
  const imod = mods({ 5: [{ source: M.CTL_RELEASE, lo: 65, hi: 127, rest: 64 }] });
  const hard = (arg) => bg(render(play(makeEngine({ layers: [2], releases, imod }), [[0, 0x5000, 1], [1, KEY_OFF, 0, [OP_CARET, arg]]]), ROW + TICK)).length;
  assert.deepEqual([hard(0x00ff), hard(0x0041), hard(0x0040)], [0, 1, 0]);
});

test("a trigger sounds its layer as the controller moves into its range, never with a note", () => {
  const imod = mods({ 4: [{ ...DOWN, trigger: true, param: 0x4800 }] });
  const eng = play(makeEngine({ imod, layers: [2, 4] }), [
    [0, 0x5000, 1], [1, 0, 0, [OP_HASH, 0xff50]], [2, 0, 0, [OP_HASH, 0xff7f]], [3, 0, 0, [OP_HASH, 0xff00]], [4, 0, 0, [OP_HASH, 0xff7f]]]);
  const thumps = () => bg(eng).filter((v) => v.instrumentId === 4);
  render(eng, TICK);
  assert.equal(thumps().length, 0, "not with the note");
  render(eng, ROW);
  assert.equal(thumps().length, 1);
  assert.equal(thumps()[0].noteVal, 0x4800, "at its own pitch");
  assert.equal(thumps()[0].noteVolume, Math.round(0x50 * 63 / 127), "as loud as the controller");
  render(eng, ROW * 2);
  assert.equal(thumps().length, 1, "a move inside the range, or out of it, sounds nothing");
  render(eng, ROW);
  assert.equal(thumps().length, 2);
});

test("routes: the difference from the rest, on every voice of the lane, and nothing while nothing is set", () => {
  const route = (o) => ({ kind: M.MOD_PITCH, amount: 1200, ...o });
  const imod = mods({ 2: [
    route({ kind: M.MOD_VOLUME, amount: -200 }), route({ kind: M.MOD_PAN, source: M.CTL_BREATH, amount: 500 }),
    route({ kind: M.MOD_CUTOFF, source: M.CTL_FOOT, amount: -4800 }), route({ source: M.CTL_AFTERTOUCH, rest: 127 }),
  ] });
  const v = (rows, samples = TICK * 2) => lane(render(play(makeEngine({ imod, layers: [2] }), rows), samples));
  const plain = lane(render(play(makeEngine({ layers: [2] }), [[0, 0x5000, 1]]), TICK * 2));
  const still = v([[0, 0x5000, 1]]);
  for (const f of ["renderPitch", "currentMixVolume", "currentPan", "filterActive"]) assert.equal(still[f], plain[f], f);
  const wheel = v([[0, 0x5000, 1, [OP_HASH, 0x7fff]]]);
  assert.ok(Math.abs(wheel.currentMixVolume / plain.currentMixVolume - 0.1) < 1e-9, "−20 dB at the top of the wheel");
  const half = v([[0, 0x5000, 1, [OP_HASH, 0x40ff]]]);
  assert.ok(Math.abs(20 * Math.log10(half.currentMixVolume / plain.currentMixVolume) + 20 * 64 / 127) < 1e-9);
  assert.equal(v([[0, 0x5000, 1, [OP_PERCENT, 0x7fff]]]).currentPan, 255);
  const cut = v([[0, 0x5000, 1, [OP_DOLLAR, 0xff7f]]]);
  assert.equal(cut.filterActive, true, "a filter that was off closes from the top");
  assert.equal(v([[0, 0x5000, 1, [OP_DOLLAR, 0x00ff]]]).renderPitch, 0x4000, "from its rest at 127 down an octave");
  // A move reaches a note already sounding, and the ghosts behind it.
  const eng = render(play(makeEngine({ imod, layers: [2], nna: 2 }), [[0, 0x5000, 1], [1, 0x5400, 1], [2, 0, 0, [OP_DOLLAR, 0x00ff]]]), ROW * 2 + TICK * 2);
  assert.equal(lane(eng).renderPitch, 0x4400);
  assert.equal(bg(eng)[0].renderPitch, 0x4000);
});

test("a vibrato route turns an instrument with no vibrato at the route's rate, as deep as the wheel says", () => {
  const imod = mods({ 2: [{ kind: M.MOD_VIBRATO, amount: 100, param: 5 * 256 }] });
  const swing = (arg) => {
    const eng = play(makeEngine({ imod, layers: [2] }), [[0, 0x5000, 1, [OP_HASH, arg]]]);
    const p = [];
    for (let i = 0; i < 32000 / TRACKER_CHUNK; i++) { render(eng, 1); p.push(lane(eng).renderPitch - 0x5000); } // a second
    return p;
  };
  const deep = swing(0x7fff), top = Math.max(...deep) * 1200 / 4096;
  assert.ok(top > 95 && top < 101, `${top} cents`);
  assert.ok(Math.min(...deep) < 0);
  const shallow = Math.max(...swing(0x20ff)) * 1200 / 4096;
  assert.ok(Math.abs(shallow - top * 32 / 127) < 1.5, `${shallow}`);
  assert.deepEqual(new Set(swing(0x00ff)), new Set([0]));
  // 5 Hz.
  const ups = deep.filter((d, i) => i > 0 && deep[i - 1] < 0 && d >= 0).length;
  assert.ok(ups >= 4 && ups <= 5, `${ups} turns in a second`);
});

test("only sampled voices answer: an FM rack hears neither the pedal nor a route", () => {
  const eng = new TaudEngine();
  for (let i = 0; i < 2048; i++) eng.sampleBin[i] = 0x80 + ((i & 8) ? 50 : -50);
  eng.uploadInstrument(1, buildMetaRecord([whole(2), whole(2)], { type: 4 }));
  eng.uploadInstrument(2, record(0));
  eng.setInstMods(mods({ 2: [{ kind: M.MOD_PITCH, amount: 1200 }] }), INAM);
  play(eng, [[0, 0x5000, 1, [OP_HASH, 0x7f7f]], [1, KEY_OFF, 0]]);
  render(eng, TICK * 2);
  assert.equal(lane(eng).active, true);
  assert.equal(lane(eng).renderPitch, 0x5000);
  render(eng, ROW);
  assert.equal(lane(eng).keyOff, true);
});

test("a chase arrives with the controllers the song set", () => {
  const eng = play(makeEngine({ imod: mods({ 2: [UP], 3: [DOWN] }) }), [[0, 0x5000, 1, [OP_HASH, 0x207f]], [8, 0x5000, 1]]);
  eng.stop(0);
  eng.chaseTrackerRow(0, 0, 8);
  assert.deepEqual([...lane(eng).laneCtl], [0x20, UNSET, UNSET, UNSET, 0x7f]);
  eng.play(0);
  assert.equal(lane(render(eng, TICK)).instrumentId, 3);
  eng.resetParams(0);
  assert.deepEqual([...lane(eng).laneCtl], [UNSET, UNSET, UNSET, UNSET, UNSET]);
});

test("the : after ! or @ sets the two pedals, and no other command's", () => {
  assert.ok(EXT_CAPABLE_OPS.has(OP_BANG) && EXT_CAPABLE_OPS.has(OP_AT));
  const at = (a, b) => [...lane(render(play(makeEngine({ wide: true }), [[0, 0x5000, 1, a, b]], { wide: true }), TICK)).laneCtl];
  assert.deepEqual(at([OP_BANG, 0x0102], [OP_COLON, 0x0304]), [1, UNSET, 2, 3, 4]);
  assert.deepEqual(at([OP_COLON, 0x0304], [OP_AT, 0x0102]), [1, 2, UNSET, 3, 4]);
  assert.deepEqual(at([OP_BANG, 0xff02], [OP_COLON, 0xff04]), [UNSET, UNSET, 2, UNSET, 4]);
  assert.deepEqual(at([OP_HASH, 0x0102], [OP_COLON, 0x0304]), [1, UNSET, UNSET, UNSET, 2]);
  assert.deepEqual(at([OP_HASH, 0x0102], [OP_PERCENT, 0x0304]), [1, 3, UNSET, 4, 2]);
});
