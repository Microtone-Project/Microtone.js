// The Impulse Tracker filter at the top of its range (TAUD_ENGINE_SPEC.md §9.1):
// cutoff 254, all an envelope can reach, with no resonance sets no filter. A
// struck note plays open there and a sounding one keeps the filter it had
// (SoundDrivers/MMXMSAM.INC MixChannelFilters; recorded in IT 2.14).

import { test } from "node:test";
import assert from "node:assert/strict";

import { engineParts } from "../fixtures/engine-parts.js";
import { play, perTick, C4 } from "../fixtures/lane.js";

const CUT = 5, RES = 6; // notefx 5 / 6

test("cutoff 254 without resonance sets no filter: off on a fresh voice, kept on a filtered one", () => {
  const P = engineParts(), v = P.voice();
  v.filterSfMode = false;
  const refresh = (cut, res) => { v.currentCutoff = cut; v.currentResonance = res; P.refreshVoiceFilter(v); return [v.filterActive, v.filterA0]; };
  for (const none of [0, 255]) {
    assert.equal(refresh(254, none)[0], false, "nothing was set");
    const [on, a0] = refresh(200, none);
    assert.equal(on, true);
    assert.deepEqual(refresh(254, none), [true, a0], "the coefficients it had");
    assert.notEqual(refresh(253, none)[1], a0, "a step lower is a filter");
    assert.notDeepEqual(refresh(254, 100), [true, a0], "and so is the top with resonance");
    assert.equal(refresh(255, none)[0], false, "255 is no filter at all");
  }
});

test("a note whose filter envelope stands at the top plays open, after a filtered note too", () => {
  const flat = (at) => ({ 19: 0x80, 20: 0x20, 121: at, 122: 0x60, 123: at, 182: 255, 183: 255 }); // a filter envelope that stays at `at`
  const env = flat(255);
  const on = (cells, rec) => perTick(play(cells, { rec }), 12, (v) => v.filterActive);
  assert.deepEqual(on({ 0: { note: C4 } }, env), Array(12).fill(false));
  assert.deepEqual(on({ 0: { note: C4 } }, flat(128)), Array(12).fill(true), "half way it filters");
  assert.deepEqual(on({ 0: { note: C4 } }, { ...env, 183: 100 }), Array(12).fill(true), "with resonance it filters at the top");
  // Without an envelope, by the cutoff command: held while the note sounds, gone at the next note.
  const cells = { 0: { note: C4, fx: [[CUT, 0x9600]] }, 1: { fx: [[CUT, 0xfe00]] } };
  assert.deepEqual(on(cells, {}), Array(12).fill(true));
  assert.deepEqual(on({ ...cells, 1: { note: C4, fx: [[CUT, 0xfe00], [RES, 0]] } }, {}), [...Array(6).fill(true), ...Array(6).fill(false)]);
});
