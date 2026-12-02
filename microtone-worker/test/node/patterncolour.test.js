// The visual cue sheet's block colours (item 397, src/ui/patterncolour.js):
// the same content is the same colour, alike is near, different is far.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  patternTraits, registerRange, patternLab, instrumentPoint,
  JITTER_STEP, L_CENTRE,
} from "../../src/ui/patterncolour.js";
import { TaudPlayData } from "../../core/engine/state.js";

function blank() {
  const c = new TaudPlayData();
  c.volumeEff = 3; c.volume = 0;
  c.panEff = 3; c.pan = 0;
  return c;
}
const pattern = () => Array.from({ length: 64 }, blank);
/** A melody on `inst`: a note every four rows, rising from `base`. */
function melody(inst, base = 0x5000) {
  const p = pattern();
  for (let r = 0; r < 64; r += 4) { p[r].note = base + (r % 16) * 0x40; p[r].instrment = inst; }
  return p;
}
const DARK = { baseL: 0.3, away: 1, chroma: 0.07 };
const dist = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
const labOf = (pats, scheme = DARK) => {
  const tr = pats.map((p) => patternTraits(p));
  const range = registerRange(tr);
  return tr.map((t) => patternLab(t, range, scheme));
};

test("the same content is the same colour, whatever its number", () => {
  const [a, b] = labOf([melody(3), melody(3)]);
  assert.deepEqual(a, b);
});

test("a one-note variation is near; another instrument is far", () => {
  const varied = melody(3);
  varied[8].note += 0x100;
  const [base, near, other] = labOf([melody(3), varied, melody(7)]);
  const dNear = dist(base, near), dFar = dist(base, other);
  assert.ok(dNear < 4 * JITTER_STEP, `variation ${dNear.toFixed(4)}`);
  assert.ok(dFar > dNear, `another instrument ${dFar.toFixed(4)} vs ${dNear.toFixed(4)}`);
});

test("content offsets are a cube's corners: two different ones are a noticeable step apart", () => {
  // Many one-note variations of one melody: register and instruments barely
  // move, so their colours differ by the offset alone — either none or at
  // least 2 × JITTER_STEP.
  const tr = [];
  for (let k = 0; k < 40; k++) {
    const p = melody(3);
    p[1].effect = 10; p[1].effectArg = k + 1; // content only: no pitch, no instrument
    tr.push(patternTraits(p));
  }
  const range = registerRange(tr);
  const labs = tr.map((t) => patternLab(t, range, DARK));
  const corners = new Set(labs.map((l) => l.map((v) => v.toFixed(6)).join()));
  assert.ok(corners.size >= 6, `the hash reaches the corners (${corners.size} of 8)`);
  for (let i = 1; i < labs.length; i++) {
    const d = dist(labs[0], labs[i]);
    assert.ok(d === 0 || d >= 2 * JITTER_STEP - 1e-12, `pair ${i}: ${d}`);
  }
});

test("instrument slots are spread: neighbours differ in lightness or hue, not just a little", () => {
  for (let s = 1; s < 64; s++) {
    const p = instrumentPoint(s), q = instrumentPoint(s + 1);
    const d = Math.hypot(p.l - q.l, p.a - q.a, p.b - q.b);
    assert.ok(d > 0.5, `slots ${s} and ${s + 1}: ${d.toFixed(3)}`);
  }
  const ls = Array.from({ length: 32 }, (_, s) => instrumentPoint(s + 1).l);
  assert.ok(Math.min(...ls) < -0.8 && Math.max(...ls) > 0.8, "lightness is used, end to end");
});

test("a higher register stands further from the page, either way round", () => {
  const low = melody(3, 0x3000), high = melody(3, 0x7000);
  const [dl, dh] = labOf([low, high]);
  assert.ok(dh[0] > dl[0], "dark ground: higher is lighter");
  const LIGHT = { baseL: 0.93, away: -1, chroma: 0.06 };
  const [ll, lh] = labOf([low, high], LIGHT);
  assert.ok(lh[0] < ll[0], "light ground: higher is darker");
  assert.ok(lh[0] < 0.93 + JITTER_STEP && ll[0] < 0.93 + JITTER_STEP);
});

test("a pattern with no notes is grey round the centre; mixtures blend", () => {
  const fx = pattern();
  fx[0].effect = 10; fx[0].effectArg = 0x0100;
  const [g] = labOf([fx]);
  assert.ok(Math.abs(g[0] - (DARK.baseL + L_CENTRE)) <= JITTER_STEP + 1e-12);
  assert.ok(Math.hypot(g[1], g[2]) <= Math.SQRT2 * JITTER_STEP + 1e-12);

  const mix = melody(3);
  for (let r = 2; r < 64; r += 4) { mix[r].note = 0x5000; mix[r].instrment = 7; }
  const tr = patternTraits(mix);
  assert.deepEqual([...tr.insts.entries()].sort(), [[3, 16], [7, 16]]);
});

test("a note without an instrument byte takes the one above it", () => {
  const p = pattern();
  p[0].note = 0x5000; p[0].instrment = 4;
  p[4].note = 0x5100;
  assert.deepEqual([...patternTraits(p).insts.entries()], [[4, 2]]);
  const q = pattern();
  q[0].note = 0x5000;
  assert.deepEqual([...patternTraits(q).insts.entries()], [[0, 1]], "none known: slot 0");
});
