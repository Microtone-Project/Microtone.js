// What a lane is said to be: how loud and where, as taudplay's two probes, the Player's
// pictures (laneLevel, displayPanByte) and its radio (writtenLevel) read it off the engine.
// The engine's own snapshot (snapshot.c) is the judge: these are its twins.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { displayPanByte, displayAngles } from "../../core/engine/spatial.js";
import { EffectOp } from "../../core/engine/tables.js";
import { fillSnapshotInto } from "../../core/worklet/engine-commands.js";
import { SNAP_FLOATS, SNAP_HEADER_SIZE, SNAP_V_EFF_VOL, SNAP_V_EFF_PAN, SNAP_V_AZIMUTH } from "../../core/worklet/protocol.js";
import * as S from "../../core/format/articulation-section.js";
import * as M from "../../core/format/inst-mod-section.js";
import { laneLevel, writtenLevel } from "../../src/taudplay/level.js";

setSamplingRate(32000);
const TICK = 640, C4 = 0x5000; // 125 BPM at 32 kHz
const { OP_D, OP_S, OP_PERCENT } = EffectOp;
const op = (letter) => letter.charCodeAt(0) + 0x80;

/** Lane 0 plays `rows`, [[row, {note, inst, fx: [op, arg]}]], for `ticks`, `each(engine, snapshot, tick)` after every one. */
function play(rows, { ticks = 24, articulations = [], imod = null, falling = false, surround = 0 }, each) {
  const eng = new TaudEngine(), rec = new Uint8Array(256), w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = v >> 8; };
  for (let i = 0; i < 4096; i++) eng.sampleBin[i] = 0x80 + (i & 32 ? 50 : -50);
  w16(rec, 4, 2000); w16(rec, 6, 32000); w16(rec, 12, 2000);
  rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[172] = 0x40; rec[196] = 255;
  if (falling) { w16(rec, 15, 0x2000); rec[22] = 60; } // from full to nothing at its second node
  eng.uploadInstrument(1, rec);
  if (imod) eng.setInstMods(M.buildInstModSection(new Map([[1, { guard: M.instModGuard("i"), items: [M.makeModItem(imod)] }]])), new TextEncoder().encode("\x1ei"));
  if (articulations.length) eng.setArticulations(S.buildArticulationSection(articulations));
  const pat = new Uint8Array(1024), cue = new Uint8Array(64).fill(0xff);
  for (let r = 0; r < 64; r++) pat[r * 16 + 8] = 0x33;
  for (const [row, c] of rows) {
    const o = row * 16;
    w16(pat, o, c.note ?? 0); pat[o + 2] = c.inst ?? 0;
    if (c.fx) { pat[o + 5] = c.fx[0]; w16(pat, o + 6, c.fx[1]); }
  }
  for (let ch = 0; ch < 32; ch++) w16(cue, ch * 2, ch ? 0x7fff : 0);
  eng.setCellFormat(true);
  eng.uploadPattern(0, pat);
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6); eng.setMasterVolume(0, 255); eng.setSongGlobalVolume(0, 255);
  eng.setSurroundModel(0, surround);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const buf = new Uint8Array(TRACKER_CHUNK * 2), snap = new Float32Array(SNAP_FLOATS);
  for (let t = 1, frames = 0; t <= ticks; t++) {
    for (; frames < t * TICK; frames += TRACKER_CHUNK) eng.renderChunk(0, buf);
    fillSnapshotInto(eng, 0, snap);
    each(eng, (field) => snap[SNAP_HEADER_SIZE + field], t);
  }
}
const stateOf = (eng) => eng.playheads[0].trackerState;
const note = (fx) => ({ note: C4, inst: 1, ...(fx ? { fx } : {}) });
/** Lane 0's level and pan as the pages read them, held to the engine's. */
function agrees(eng, snap, how) {
  const ts = stateOf(eng), level = laneLevel(ts, 0), pan = displayPanByte(ts, 0, ts.voices[0]);
  assert.equal(Math.fround(level), snap(SNAP_V_EFF_VOL), `level, ${how}`);
  assert.equal(Math.fround(pan), snap(SNAP_V_EFF_PAN), `pan, ${how}`);
  return { level, pan };
}

test("a pan that a controller's route moves is the pan that is shown", () => {
  const imod = { kind: M.MOD_PAN, source: M.CTL_BREATH, amount: 500 }, rows = [[0, note()], [1, { fx: [OP_PERCENT, 0x40ff] }]];
  const pans = [];
  play(rows, { ticks: 10, imod }, (eng, snap, t) => pans.push(agrees(eng, snap, `tick ${t}`).pan));
  assert.equal(pans[0], 128);
  assert.ok(pans.at(-1) > 190 && pans.at(-1) < 195, `${pans.at(-1)}`);
  // …and round the listener, in a surround song.
  play(rows, { ticks: 10, imod, surround: 1 }, (eng, snap, t) => {
    const ts = stateOf(eng), out = [0, 0];
    displayAngles(ts, 0, ts.voices[0], out);
    assert.ok(Math.abs(out[0] - snap(SNAP_V_AZIMUTH)) < 1e-3, `tick ${t}: ${out[0]} for ${snap(SNAP_V_AZIMUTH)}`);
  });
});

test("so is one that an articulation's control moves, on a note it plays and on one it does not", () => {
  const control = { alloc: "AAAA", list: [0, 1, 2, 3].map((i) => S.makeArg(i ? {} : { target: 3, start: 0, end: 1, from: 0, to: -90 })) };
  const chord = { on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: [S.makeFxNote({ on: true, value: 0 })] }] };
  for (const fx of [S.makeArticulation({ args: control }), S.makeArticulation({ args: control, chord })]) {
    let last;
    play([[0, note([op("a"), 0])], [1, { fx: [op("a"), 0xffff] }]], { ticks: 12, articulations: [fx] }, (eng, snap, t) => { last = agrees(eng, snap, `tick ${t}`); });
    assert.equal(last.pan, 38);
    assert.ok(last.level > 0.9);
  }
});

test("a lane an articulation plays is as loud as its notes, and quiet between them", () => {
  const steps = { on: true, gate: 30, even: { num: 5, den: 1 } }, chord = { on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: [S.makeFxNote({ on: true, value: 0 })] }] };
  const levels = [];
  play([[0, note([op("a"), 0])]], { ticks: 60, articulations: [S.makeArticulation({ chord, steps })] }, (eng, snap, t) => levels.push(agrees(eng, snap, `tick ${t}`).level));
  assert.ok(Math.max(...levels) > 0.9 && Math.min(...levels) < 0.05, levels.map((x) => x.toFixed(2)).join(" "));
});

test("an envelope S $77 stops holds its level, and that is the level shown", () => {
  const levels = [];
  play([[0, note()], [1, { fx: [OP_S, 0x7700] }]], { ticks: 14, falling: true }, (eng, snap, t) => levels.push(agrees(eng, snap, `tick ${t}`).level));
  const held = levels.at(-1);
  assert.ok(held > 0.02 && held < 0.95 && levels.slice(-5).every((x) => x === held), levels.map((x) => x.toFixed(3)).join(" "));
});
test("a fade the lane writes is written for the notes an articulation plays, too", () => {
  const chord = { on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: [S.makeFxNote({ on: true, value: 0 })] }] };
  const fade = (letter) => {
    const out = [];
    play([[0, note([op(letter), 0])], ...[1, 2, 3, 4, 5, 6].map((r) => [r, { fx: [OP_D, 0x0200] }])], { ticks: 46, articulations: [S.makeArticulation({ chord })] },
      (eng) => out.push(writtenLevel(eng)));
    return out;
  };
  const played = fade("a"), plain = fade("b"); // b is no articulation: the note alone
  assert.ok(plain[0] > 0.99 && plain.at(-1) < 0.4, plain.map((x) => x.toFixed(2)).join(" "));
  // (A step of the slide apart at the most: the plain note glides to each over two milliseconds.)
  played.forEach((x, i) => assert.ok(Math.abs(x - plain[i]) < 9 / 255, `tick ${i + 1}: ${x} for ${plain[i]}`));
  assert.ok(Math.abs(played.at(-1) - plain.at(-1)) < 1e-12);
});
