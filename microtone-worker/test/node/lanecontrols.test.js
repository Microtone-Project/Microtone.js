// The sustain pedal written into a cell (src/doc/lanecontrols.js): what the
// cell set of its lane's controllers before, it sets after, wherever two effect
// slots can say it. The page's reading of a cell is held to the engine's.

import { test } from "node:test";
import assert from "node:assert/strict";

import { laneControls, sustainFields } from "../../src/doc/lanecontrols.js";
import { EffectOp } from "../../core/engine/tables.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";
import { parseEffect, showCell } from "../fixtures/fxcell.js";

/** "! $3040 | D $0400" with the pedal at `value`, as text. */
const pedal = (text, value = 0x7f, { fx2 = true, note = 0 } = {}) => {
  const cell = parseEffect(text, note);
  const fields = sustainFields(cell, value, fx2);
  return fields === null ? null : showCell({ ...cell, ...fields });
};

test("the pedal in a cell with room for it", () => {
  assert.equal(pedal(""), "# $FF7F");
  assert.equal(pedal("", 0), "# $FF00");
  assert.equal(pedal("D $0400"), "D $0400 | # $FF7F");
  assert.equal(pedal("$ $4020"), "$ $4020 | # $FF7F");
  assert.equal(pedal("! $3040"), "! $3040 | # $FF7F");
  assert.equal(pedal("^ $0320"), "^ $0320 | # $FF7F");
  assert.equal(pedal("$ $4020 | : $1234"), "$ $4020 | # $FF7F"); // a `:` that extends nothing
  assert.equal(pedal("J $0102 | : $1234"), "# $FF7F | : $1234"); // one that does is not free
});

test("a command that can carry the pedal does: nothing it set is lost", () => {
  assert.equal(pedal("! $30FF"), "# $307F");
  assert.equal(pedal("! $30FF", 0), "# $3000");
  assert.equal(pedal("@ $30FF"), "# $307F");
  assert.equal(pedal("! $30FF", 0x7f, { fx2: false }), "# $307F");
  assert.equal(pedal("D $0400 | ! $30FF"), "D $0400 | # $307F");
  assert.equal(pedal("# $3000"), "# $307F");
  assert.equal(pedal("# $30FF | D $0400"), "# $307F | D $0400");
  assert.equal(pedal("! $3040 | : $20FF"), "! $3040 | : $207F");
  assert.equal(pedal(": $2000 | @ $3040"), ": $207F | @ $3040");
  // aftertouch is the second slot's to set anyway
  assert.equal(pedal("! $3040 | $ $5020"), "# $307F | $ $5020");
});

test("two full controller commands are said again as two that hold the pedal too", () => {
  assert.equal(pedal("! $3040 | $ $FF20"), "# $307F | $ $4020");
  assert.equal(pedal("% $4020 | ! $30FF"), "% $4020 | # $307F");
  assert.equal(pedal("@ $3040 | % $FF20"), "# $307F | % $4020");
});

test("a cell that says so already is left alone", () => {
  assert.equal(pedal("# $307F"), null);
  assert.equal(pedal("! $3040 | : $FF7F"), null);
  assert.equal(pedal("! $3040 | : $FF7F", 0), "! $3040 | : $FF00");
});

test("where nothing fits, the wheel is kept and other commands are; else the first slot goes", () => {
  assert.equal(pedal("D $0400 | ! $3040"), "D $0400 | # $307F");
  assert.equal(pedal("! $3040", 0x7f, { fx2: false }), "# $307F");
  assert.equal(pedal("D $0400 | H $4400"), "# $FF7F | H $4400");
  assert.equal(pedal("D $0400", 0x7f, { fx2: false }), "# $FF7F");
});

test("on an interrupt's row `:` is the interrupt's argument, and stays", () => {
  assert.equal(pedal("! $30FF | : $1234", 0x7f, { note: 0x13 }), "# $307F | : $1234");
  assert.equal(pedal(": $1234", 0x7f, { note: 0x13 }), ": $1234 | # $FF7F");
});

test("over every pair of controller commands: nothing lost that two slots can say", () => {
  const { OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT, OP_COLON } = EffectOp;
  const ops = [0, OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT, OP_COLON];
  const bytes = [0x00, 0x30, 0x90, 0xff];
  const args = bytes.flatMap((h) => bytes.map((l) => (h << 8) | l));
  let lost = 0;
  for (const effect of ops) for (const effect2 of ops) for (const effectArg of effect ? args : [0]) for (const effectArg2 of effect2 ? args : [0]) {
    const cell = { note: 0, effect, effectArg, effect2, effectArg2 };
    const before = laneControls(cell);
    const after = laneControls({ ...cell, ...sustainFields(cell, 0x7f, true) });
    assert.equal(after.sustain, 0x7f, showCell(cell));
    const others = ["modulation", "breath", "aftertouch", "foot"].filter((k) => before[k] !== after[k]);
    if (others.length === 0) continue;
    lost++;
    // no two commands set breath, aftertouch and the pedal
    assert.ok("breath" in before && "aftertouch" in before, `${showCell(cell)} lost ${others}`);
    // …and the wheel is not what goes
    assert.ok(!others.includes("modulation"), `${showCell(cell)} lost the wheel`);
  }
  assert.ok(lost > 0);
});

test("laneControls reads a cell as the engine does", () => {
  const { OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT, OP_COLON, OP_D } = EffectOp;
  const ops = [OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT, OP_COLON, OP_D];
  const args = [0x3040, 0x51ff, 0xff22, 0x9013];
  const cells = ops.flatMap((effect) => ops.flatMap((effect2) => args.flatMap((effectArg) =>
    args.map((effectArg2) => ({ effect, effectArg, effect2, effectArg2: effectArg2 ^ 0x0404 })))));
  const NAMES = ["modulation", "breath", "aftertouch", "foot", "sustain"];
  for (let from = 0; from < cells.length; from += 32) {
    const batch = cells.slice(from, from + 32); // a cell a lane, on row 0
    const eng = new TaudEngine();
    eng.setCellFormat(true);
    const cue = new Uint8Array(64);
    for (let ch = 0; ch < 32; ch++) {
      const pat = new Uint8Array(64 * 16);
      const c = batch[ch];
      if (c) pat.set([c.effect, c.effectArg & 0xff, c.effectArg >> 8], 5);
      if (c) pat.set([c.effect2, c.effectArg2 & 0xff, c.effectArg2 >> 8], 10);
      eng.uploadPattern(ch, pat);
      cue[ch * 2] = ch;
    }
    eng.uploadCue(0, cue);
    eng.setBPM(0, 125);
    eng.setTickRate(0, 6);
    eng.setCuePosition(0, 0);
    eng.play(0);
    eng.renderChunk(0, new Uint8Array(TRACKER_CHUNK * 2));
    batch.forEach((c, ch) => {
      const ctl = eng.playheads[0].trackerState.voices[ch].laneCtl;
      const engine = Object.fromEntries(NAMES.map((n, i) => [n, ctl[i]]).filter(([, v]) => v !== 0xff));
      assert.deepEqual(engine, Object.fromEntries(NAMES.filter((n) => n in laneControls(c)).map((n) => [n, laneControls(c)[n]])), showCell(c));
    });
  }
});
