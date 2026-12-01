// Item 386: Find and Find & Change on the cue sheet (src/doc/cuefind.js).

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parsePatternNumber, compileCueQuery, cueMatches, cueCursorCmp, planCueChange, CUE_PATTERN_MAX,
} from "../../src/doc/cuefind.js";
import { CUE_EMPTY } from "../../core/format/taud-const.js";

/** A song of `rows` cues, each cue's lanes given as pattern numbers (null =
 *  empty); `inst` puts instruction words in [Cmd1, Cmd2] by the sign bits. */
function song(rows, chans = 32) {
  return {
    cues: rows.map(({ lanes, inst = [0, 0] }) => {
      const w = new Uint16Array(64).fill(CUE_EMPTY);
      lanes.forEach((p, ch) => { w[ch] = p === null ? CUE_EMPTY : p; });
      for (let i = 0; i < 16; i++) {
        w[i] = (w[i] & 0x7fff) | (((inst[0] >> i) & 1) << 15);
        w[16 + i] = (w[16 + i] & 0x7fff) | (((inst[1] >> i) & 1) << 15);
      }
      return w;
    }),
    chans,
  };
}

test("a pattern number reads as the grid writes it", () => {
  assert.equal(parsePatternNumber("12"), 0x12);
  assert.equal(parsePatternNumber("$0012"), 0x12);
  assert.equal(parsePatternNumber("#18"), 18);
  assert.equal(parsePatternNumber(" 7ffe "), CUE_PATTERN_MAX);
  assert.equal(parsePatternNumber("7fff"), null); // "no pattern" is not one
  assert.equal(parsePatternNumber("g"), null);
  assert.equal(parsePatternNumber(""), null);
  assert.equal(parsePatternNumber("-$10"), null);
  assert.equal(parsePatternNumber("-$10", true), -16);
  assert.equal(parsePatternNumber("−#3", true), -3);
  assert.equal(parsePatternNumber("+4", true), 4);
});

test("a query is compiled only once it can be", () => {
  assert.equal(compileCueQuery({ field: "pattern", op: "eq", a: "" }), null);
  assert.equal(compileCueQuery({ field: "pattern", op: "range", a: "1", b: "" }), null);
  assert.ok(compileCueQuery({ field: "pattern", op: "empty" }));
  assert.ok(compileCueQuery({ field: "command", kind: "len" }));
  assert.equal(compileCueQuery({ field: "command", kind: "nope" }), null);
});

test("pattern matches walk cue by cue, left to right, in the view's columns", () => {
  const s = song([
    { lanes: [1, 2, 1] },
    { lanes: [null, 1, 3] },
    { lanes: [4, 4, null] },
  ]);
  assert.deepEqual(cueMatches(s, 3, { field: "pattern", op: "eq", a: "1" }),
    [{ cue: 0, col: 2 }, { cue: 0, col: 4 }, { cue: 1, col: 3 }]);
  assert.deepEqual(cueMatches(s, 3, { field: "pattern", op: "range", a: "3", b: "2" }).map((m) => [m.cue, m.col]),
    [[0, 3], [1, 4]], "3‥2 reads as 2‥3");
  assert.deepEqual(cueMatches(s, 3, { field: "pattern", op: "empty" }), [{ cue: 1, col: 2 }, { cue: 2, col: 4 }]);
  assert.equal(cueMatches(s, 3, { field: "pattern", op: "filled" }).length, 7);
  // a scope: cues 1…2, lanes 1…2
  assert.deepEqual(cueMatches(s, 3, { field: "pattern", op: "filled" }, { cue0: 1, cue1: 2, lane0: 1, lane1: 2 }),
    [{ cue: 1, col: 3 }, { cue: 1, col: 4 }, { cue: 2, col: 3 }]);
});

test("a pattern slot keeps matching under its lane's instruction bit", () => {
  // LEN $10 in Cmd1: 0x020F, its bits spread over lanes 0…15's sign bits
  const s = song([{ lanes: [5, 5, 6, 7], inst: [0x020f, 0] }]);
  assert.ok(s.cues[0][0] & 0x8000, "the lane carries an instruction bit");
  assert.deepEqual(cueMatches(s, 4, { field: "pattern", op: "eq", a: "5" }), [{ cue: 0, col: 2 }, { cue: 0, col: 3 }]);
});

test("command matches name the Cmd word they are in", () => {
  const s = song([
    { lanes: [1], inst: [0x020f, 0] },          // LEN in Cmd1
    { lanes: [1], inst: [0, 0xf003] },          // JMP 3 in Cmd2
    { lanes: [1], inst: [0x0100, 0x9001] },     // HALT, FWD
    { lanes: [1] },
  ]);
  assert.deepEqual(cueMatches(s, 1, { field: "command", kind: "any" }),
    [{ cue: 0, col: 0 }, { cue: 1, col: 1 }, { cue: 2, col: 0 }, { cue: 2, col: 1 }]);
  assert.deepEqual(cueMatches(s, 1, { field: "command", kind: "jmp" }), [{ cue: 1, col: 1 }]);
  assert.deepEqual(cueMatches(s, 1, { field: "command", kind: "halt" }), [{ cue: 2, col: 0 }]);
  assert.deepEqual(cueMatches(s, 1, { field: "command", kind: "fwd" }), [{ cue: 2, col: 1 }]);
});

test("the cursor orders against matches cue first", () => {
  const cmp = cueCursorCmp(1, 3);
  assert.ok(cmp({ cue: 0, col: 9 }) < 0);
  assert.ok(cmp({ cue: 1, col: 4 }) > 0);
  assert.equal(cmp({ cue: 1, col: 3 }), 0);
});

test("Find & Change: set, move by, clear — keeping the instruction bit, skipping what leaves the range", () => {
  const s = song([
    { lanes: [0x10, 0x11, null], inst: [0x0001, 0] }, // lane 0's sign bit set
    { lanes: [0x11, 0x7ffe, 2] },
  ]);
  const q = { field: "pattern", op: "range", a: "10", b: "7ffe" };
  const set = planCueChange(s, 3, q, {}, { op: "set", value: 0x40 });
  assert.equal(set.found, 4);
  assert.deepEqual(set.writes, [
    { cue: 0, ch: 0, value: 0x8000 | 0x40 }, { cue: 0, ch: 1, value: 0x40 },
    { cue: 1, ch: 0, value: 0x40 }, { cue: 1, ch: 1, value: 0x40 },
  ]);
  const add = planCueChange(s, 3, q, {}, { op: "add", value: 2 });
  assert.equal(add.skipped, 1, "$7FFE + 2 is past the last pattern");
  assert.deepEqual(add.writes.map((w) => w.value & 0x7fff), [0x12, 0x13, 0x13]);
  const clear = planCueChange(s, 3, { field: "pattern", op: "eq", a: "11" }, { cue0: 1 }, { op: "clear" });
  assert.deepEqual(clear.writes, [{ cue: 1, ch: 0, value: CUE_EMPTY }]);
  // a slot that already holds the answer is not written
  assert.equal(planCueChange(s, 3, { field: "pattern", op: "eq", a: "2" }, {}, { op: "set", value: 2 }).writes.length, 0);
  // commands are not changed here
  assert.equal(planCueChange(s, 3, { field: "command", kind: "any" }, {}, { op: "clear" }).writes.length, 0);
});
