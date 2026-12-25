// The visual cue sheet's pattern pictures (item 397, src/ui/cuepicture.js):
// what each row of a pattern shows when a row is one pixel high.

import { test } from "node:test";
import assert from "node:assert/strict";

import { paintPatternPicture, patternPicture, MIN_SPAN } from "../../src/ui/cuepicture.js";
import { TaudPlayData } from "../../core/engine/state.js";
import { OP_DITTO } from "../../src/doc/ditto.js";

/** A blank cell (vol/pan carry the SEL_FINE-0 no-op, the blank convention). */
function blank() {
  const c = new TaudPlayData();
  c.volumeEff = 3; c.volume = 0;
  c.panEff = 3; c.pan = 0;
  return c;
}
const pattern = (n = 64) => Array.from({ length: n }, blank);

test("a note holds until a key-off, a cut or a fade, and only its first row is an onset", () => {
  const p = pattern();
  p[0].note = 0x5000;
  p[4].note = 0x0001; // key-off
  p[8].note = 0x5000;
  p[10].note = 0x0002; // cut
  p[12].note = 0x5000;
  p[14].note = 0x0003; // fade
  const { rows } = patternPicture(p, 64);
  assert.equal(rows.length, 64);
  assert.ok(rows[0].onset && rows[0].x !== null);
  for (const r of [1, 2, 3]) assert.ok(!rows[r].onset && rows[r].x === rows[0].x, `row ${r} holds`);
  for (const r of [4, 5, 6, 7, 10, 11, 14, 63]) assert.equal(rows[r].x, null, `row ${r} is silent`);
  assert.ok(rows[8].onset && rows[9].x !== null && rows[12].onset && rows[13].x !== null);
});

test("an interrupt marker or an empty note row neither starts nor ends a note", () => {
  const p = pattern();
  p[0].note = 0x5000;
  p[2].note = 0x0010; // interrupt marker
  const { rows } = patternPicture(p, 64);
  assert.ok(!rows[2].onset && rows[2].x === rows[0].x);
});

test("pitches spread across the pattern's own range, never narrower than an octave", () => {
  const p = pattern();
  p[0].note = 0x4000; p[1].note = 0x6000; p[2].note = 0x5000;
  let { rows } = patternPicture(p, 64);
  assert.equal(rows[0].x, 0);
  assert.equal(rows[1].x, 1);
  assert.equal(rows[2].x, 0.5);

  const q = pattern();
  q[0].note = 0x5000; q[1].note = 0x5000 + MIN_SPAN / 6; // a tone apart
  ({ rows } = patternPicture(q, 64));
  assert.ok(Math.abs(rows[1].x - rows[0].x - 1 / 6) < 1e-12, "a tone is a sixth of the slot");
  assert.ok(rows[0].x > 0.4 && rows[1].x < 0.6, "and the pair sits in the middle");

  const one = pattern();
  one[5].note = 0x3800;
  ({ rows } = patternPicture(one, 64));
  assert.equal(rows[5].x, 0.5, "a single pitch is centred");
});

test("the right-edge marks: volume, panning, an effect (either column)", () => {
  const p = pattern();
  p[1].volumeEff = 0; p[1].volume = 0x80;
  p[2].panEff = 0; p[2].pan = 0x40;
  p[3].effect = 10; p[3].effectArg = 0x0f00;
  p[4].effect2 = 10; p[4].effectArg2 = 0x0100;
  const { rows } = patternPicture(p, 64, true);
  assert.deepEqual([rows[0].vol, rows[0].pan, rows[0].fx], [false, false, false]);
  assert.equal(rows[1].vol, true);
  assert.equal(rows[2].pan, true);
  assert.equal(rows[3].fx, true);
  assert.equal(rows[4].fx, true);
});

test("a cue's row limit cuts the picture, and a ditto repeat draws what it plays", () => {
  const p = pattern();
  p[0].note = 0x5000;
  p[1].note = 0x0001;
  p[2].effect = OP_DITTO; p[2].effectArg = 0x0203; // repeat rows 0-1, three times
  const { rows } = patternPicture(p, 16);
  assert.equal(rows.length, 16);
  assert.ok(rows[2].onset && rows[4].onset && rows[6].onset, "every repeat strikes again");
  assert.equal(rows[3].x, null, "…and lets go where the source does");
  assert.equal(rows[8].x, null, "past the repeats, nothing");
});

test("an unmaterialised pattern draws nothing", () => {
  assert.deepEqual(patternPicture(null, 64).rows, []);
});

/** The boxes the painter fills down the pitch plot, in device pixels. */
function paintedRows(pic, dpr, h) {
  const boxes = [];
  const ctx = { set fillStyle(_) {}, set globalAlpha(_) {}, fillRect: (x, y, w, bh) => boxes.push([y, y + bh]) };
  paintPatternPicture(ctx, pic, 38, dpr, {}, h);
  return boxes;
}

test("the picture is a pixel a row, and a very short cue's rows fill the box it is given", () => {
  const p = pattern();
  p[0].note = 0x5000; // held to the end: one box a row
  assert.deepEqual(paintedRows(patternPicture(p, 16), 1), Array.from({ length: 16 }, (_, r) => [r, r + 1]));
  for (const dpr of [1, 1.1, 1.25, 1.5, 2]) {
    for (let n = 1; n <= 14; n++) {
      const boxes = paintedRows(patternPicture(p, n), dpr, 14);
      assert.equal(boxes.length, n);
      assert.equal(boxes[0][0], 0);
      assert.equal(boxes[n - 1][1], Math.round(14 * dpr), `${n} rows at ${dpr} reach the foot`);
      for (let r = 1; r < n; r++) assert.equal(boxes[r][0], boxes[r - 1][1], "no gap and no overlap");
    }
  }
});
