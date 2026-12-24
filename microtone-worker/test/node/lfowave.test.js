// The LFO waveforms S $3x / S $4x / S $5x select (TAUD_NOTE_EFFECTS.md), and
// the ramp up ($8, $C) beside the four tracker shapes: wave 4, the one the
// auto-vibrato already had (FastTracker 2's), read through the engine's parts.
import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { EffectOp } from "../../core/engine/tables.js";
import { LFO_WAVE, lfoWaveOfCommand, lfoCommandBits } from "../../core/engine/inst.js";
import { setRandomSource, makeSeededRandom } from "../../core/engine/rng.js";
import { engineParts } from "../fixtures/engine-parts.js";

const STEPS = 17; // phase steps per table entry (1088 = 64 × 17)

test("the ramp up is the ramp down upside down, entry for entry", () => {
  const P = engineParts();
  for (let i = 0; i < 64; i++) {
    const pos = i * STEPS;
    assert.equal(P.lfoSampleWide(pos, 1), 0x7f - (i << 2), `ramp down, entry ${i}`);
    assert.equal(P.lfoSampleWide(pos, 4), (i << 2) - 0x7f, `ramp up, entry ${i}`);
  }
});

test("S $3x, S $4x and S $5x read one encoding: bit 3 the ramp up, bit 2 no restart", () => {
  const eng = new TaudEngine();
  const P = engineParts(eng);
  const v = eng.playheads[0].trackerState.voices[0];
  const cases = [
    [0x0, 0, true], [0x1, 1, true], [0x2, 2, true], [0x3, 3, true],
    [0x4, 0, false], [0x5, 1, false], [0x6, 2, false], [0x7, 3, false],
    [0x8, 4, true], [0xc, 4, false],
    [0x9, 5, true], [0xd, 5, false], [0xa, 6, true], [0xe, 6, false],
    [0xb, 7, true], [0xf, 7, false],
  ];
  for (const [x, wave, restart] of cases) {
    for (const [sub, w, r] of [[3, "vibratoWave", "vibratoRetrig"], [4, "tremoloWave", "tremoloRetrig"],
      [5, "panbrelloWave", "panbrelloRetrig"]]) {
      P.applyEffectRow(v, 0, EffectOp.OP_S, (sub << 12) | (x << 8), null);
      assert.equal(v[w], wave, `S $${sub.toString(16)}${x.toString(16)}: ${w}`);
      assert.equal(!!v[r], restart, `S $${sub.toString(16)}${x.toString(16)}: ${r}`);
    }
  }
});

test("S $5x starts the panbrello over unless it keeps the phase, as Impulse Tracker's S5x; S $3x and S $4x never do", () => {
  const eng = new TaudEngine();
  const P = engineParts(eng);
  const v = eng.playheads[0].trackerState.voices[0];
  const POS = { 3: "vibratoLfoPos", 4: "tremoloLfoPos", 5: "panbrelloLfoPos" };
  for (const [sub, pos] of Object.entries(POS)) for (let x = 0; x < 16; x++) {
    P.applyEffectRow(v, 0, EffectOp.OP_S, (sub << 12) | (x << 8), null);
    v[pos] = 300;
    P.applyEffectRow(v, 0, EffectOp.OP_S, (sub << 12) | (x << 8), null);
    assert.equal(v[pos], +sub === 5 && !(x & 4) ? 0 : 300, `S $${sub}${x.toString(16)}00`);
  }
  // Its random counts ticks, so to it and from it there is no phase to keep.
  for (const [from, to, kept] of [[4, 7, false], [7, 4, false], [4, 5, true], [7, 7, true]]) {
    P.applyEffectRow(v, 0, EffectOp.OP_S, 0x5000 | (from << 8), null);
    v.panbrelloLfoPos = 300;
    P.applyEffectRow(v, 0, EffectOp.OP_S, 0x5000 | (to << 8), null);
    assert.equal(v.panbrelloLfoPos, kept ? 300 : 0, `S $5${from}00 then S $5${to}00`);
  }
});

test("the page's encoding of a waveform is the engine's, smooth random ($B, $F) included", () => {
  for (let wave = 0; wave < 16; wave++) {
    for (const keep of [false, true]) {
      const bits = lfoCommandBits(wave, keep);
      const back = lfoWaveOfCommand(bits);
      const random = (wave & 7) === LFO_WAVE.RANDOM || (wave & 7) === LFO_WAVE.SMOOTH_RANDOM;
      assert.equal(back.wave, random ? wave & 7 : wave, `wave ${wave}: the randoms drop the half cycle`);
      assert.equal(back.keep, keep);
    }
  }
  assert.equal(lfoCommandBits(LFO_WAVE.SMOOTH_RANDOM), 0xb00);
  assert.equal(lfoCommandBits(LFO_WAVE.SMOOTH_RANDOM, true), 0xf00);
});

/** Smooth random read `ticks` times at `speed`, from a fresh state, and the
 *  phase each read was at. */
function smoothWalk(P, speed, ticks, wave = LFO_WAVE.SMOOTH_RANDOM) {
  P.lfoReset();
  const out = [];
  let pos = 0;
  for (let i = 0; i < ticks; i++) {
    out.push({ pos, v: P.lfoSampleWide(pos, wave) });
    pos = P.advanceLfoPhase(pos, speed);
  }
  return out;
}

test("smooth random sets out from the middle line and eases to a fresh target each half cycle", () => {
  const P = engineParts();
  const walk = smoothWalk(P, STEPS, 64 * 8);       // one table entry a tick, eight cycles
  assert.equal(walk[0].v, 0, "a fresh LFO starts on the middle line");
  const half = (pos) => Math.floor(pos / STEPS) >> 5;
  const targets = [];
  for (let i = 1; i < walk.length; i++) {
    const { pos, v } = walk[i], prev = walk[i - 1];
    assert.ok(v >= -0x80 && v <= 0x7f, `in range at tick ${i}`);
    // the steepest step of a half cosine over 32 entries, across the full range
    assert.ok(Math.abs(v - prev.v) <= Math.ceil(255 * Math.sin(Math.PI / 32)), `no jump at tick ${i}: ${prev.v} → ${v}`);
    if (half(pos) !== half(prev.pos)) {
      assert.equal(v, prev.v, `a new half cycle sets out from where the last one stopped (tick ${i})`);
      targets.push(prev.v);
    }
  }
  assert.ok(new Set(targets).size > 8, `it wanders: ${targets.join(" ")}`);
});

test("smooth random's course is the stream's, at any speed, and the half-cycle bit moves nothing", () => {
  /** Parts on an engine whose stream starts at `seed`. */
  const seeded = (seed) => {
    setRandomSource(makeSeededRandom(seed));
    try { return engineParts(new TaudEngine()); } finally { setRandomSource(Math.random); }
  };
  for (const speed of [5, 17, 100, 255]) {
    const a = smoothWalk(seeded(7), speed, 400);
    const b = smoothWalk(seeded(7), speed, 400, LFO_WAVE.SMOOTH_RANDOM | LFO_WAVE.HALF);
    for (const { v } of a) assert.ok(v >= -0x80 && v <= 0x7f);
    assert.deepEqual(b.map((x) => x.v), a.map((x) => x.v), `speed ${speed}: HALF moves nothing`);
    assert.deepEqual(smoothWalk(seeded(7), speed, 400).map((x) => x.v), a.map((x) => x.v),
      `speed ${speed}: one seed, one course`);
  }
  const still = smoothWalk(seeded(7), 0, 50);
  assert.ok(still.every(({ v }) => v === 0), "at speed 0 it stays where it set out");
});

test("an auto-vibrato of smooth random keeps its course on the voice, and an NNA ghost carries it on", () => {
  const P = engineParts();
  const v = P.voice();
  v.activeVibratoWaveform = LFO_WAVE.SMOOTH_RANDOM;
  v.activeVibratoSpeed = 64;     // a cycle every 16 ticks
  v.activeVibratoDepth = 255;
  const deltas = [];
  for (let i = 0; i < 40; i++) deltas.push(P.advanceAutoVibrato(v));
  // A cycle is 16 ticks here, and the LFO steps before it is read: its first
  // value is one step out from the middle line.
  assert.ok(Math.abs(deltas[0]) < Math.max(...deltas.map(Math.abs)) / 2, "from near the middle line");
  assert.ok(deltas.some((d) => d !== 0), "and away from it");
  assert.ok(v.autoVibSmooth.half !== 0, "the course is the voice's");
  const g = P.ghostVoice(v, 0);
  assert.deepEqual([g.autoVibSmooth.half, g.autoVibSmooth.from, g.autoVibSmooth.to, g.autoVibSmooth.last],
    [v.autoVibSmooth.half, v.autoVibSmooth.from, v.autoVibSmooth.to, v.autoVibSmooth.last]);
});
