// The LFO waveforms S $3x / S $4x / S $5x select (TAUD_NOTE_EFFECTS.md), and
// the ramp up ($8, $C) beside the four tracker shapes: wave 4, the one the
// auto-vibrato already had (FastTracker 2's), read through the engine's parts.
import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { EffectOp } from "../../core/engine/tables.js";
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
