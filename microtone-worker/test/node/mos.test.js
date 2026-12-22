// Moment-of-symmetry scales (core/tuning/mos.js), shared by the Keymap Maker
// and Microtone Touch's builder. The patterns, modes and notations themselves
// are covered where the tracker uses them (keymapscale.test.js).

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  mosPatterns, mosModes, mosNotation, mosName, mosFromName, normaliseMos, whiteDegrees, whiteGaps,
  mosHomeMode, MOS_RATIOS, EQUAVES, DIATONIC_MODES,
} from "../../core/tuning/mos.js";
import { pitchTablePresets as P, finePreset } from "../../core/tuning/pitchtables.js";
import { defToPreset, buildNotaPayload, parseNotaPayload } from "../../core/format/notation-section.js";
import * as tracker from "../../src/doc/notation.js";

/** Every MOS on offer: pattern × ratio × equave, first and last mode. */
function* everyMos() {
  for (const { a, b } of mosPatterns()) {
    const modes = mosModes(a, b).length;
    for (const [L, s] of MOS_RATIOS) {
      for (const equave of EQUAVES) {
        for (const mode of [...new Set([0, modes - 1])]) yield { a, b, L, s, mode, equave };
      }
    }
  }
}

test("mos: settings from anywhere are checked, and one notation has one spelling", () => {
  const good = { a: 5, b: 3, L: 3, s: 1, mode: 2, equave: "octave" };
  assert.deepEqual(normaliseMos({ ...good, extra: 1 }), good);
  for (const bad of [null, 5, {}, { ...good, a: 99 }, { ...good, a: "5" }, { ...good, L: 7 }, { ...good, equave: "sixth" },
    { ...good, mode: 8 }, { ...good, mode: -1 }, { ...good, mode: 1.5 }]) {
    assert.equal(normaliseMos(bad), null, JSON.stringify(bad));
  }
  // The octave's diatonic keeps standard notation in every mode: all are one.
  const dia = { a: 5, b: 2, L: 3, s: 1, equave: "octave" };
  for (let mode = 0; mode < 7; mode++) assert.equal(normaliseMos({ ...dia, mode }).mode, 1);
  assert.equal(DIATONIC_MODES[1], "ionian");
  assert.equal(normaliseMos({ ...dia, equave: "tritave", mode: 4 }).mode, 4, "only in the octave");
});

test("mos: the name says which MOS it is, and reads back", () => {
  for (const mos of everyMos()) {
    const want = normaliseMos(mos);
    assert.deepEqual(mosFromName(mosName(want)), want, mosName(want));
    assert.equal(mosNotation(want).name, mosName(want));
  }
  for (const other of ["", "12-TET", "5L 2s 3:1, 18-EDO", "5L 2s 7:1, 37-EDO", "9L 9s 2:1 mode 99, 27-EDO", null]) {
    assert.equal(mosFromName(other), null, String(other));
  }
});

test("mos: the white keys of every MOS notation are its scale", () => {
  for (const mos of everyMos()) {
    const m = normaliseMos(mos);
    const def = mosNotation(m);
    const preset = defToPreset({ ...def, slot: 0 });
    const whites = whiteDegrees(preset);
    const word = whiteGaps(whites, preset.table.length).map((g) => (g === m.L ? "L" : g === m.s ? "s" : "?")).join("");
    const diatonic = m.a === 5 && m.b === 2 && m.equave === "octave";
    const want = diatonic ? "LLsLLLs" : mosModes(m.a, m.b)[m.mode];
    assert.equal(word, want, def.name);
  }
});

test("mos: 12L 7s keeps standard notation, and at 2:1 it is 31-TET to the letter", () => {
  const at = (L, s, mode = 1) => mosNotation({ a: 12, b: 7, L, s, mode, equave: "octave" });
  const x = at(2, 1);
  assert.equal(x.name, "12L 7s 2:1 mode 2, 31-EDO");
  assert.deepEqual(x.syms, P[310].sym);
  assert.deepEqual(finePreset(defToPreset({ ...x, slot: 0 })).table, finePreset(P[310]).table);
  // The mode says which nineteen notes are the scale, not what they are called…
  for (let mode = 0; mode < 19; mode++) assert.deepEqual(at(2, 1, mode).syms, x.syms);
  const whites = (def) => whiteDegrees(defToPreset({ ...def, slot: 0 }));
  const names = (def) => whites(def).map((d) => def.syms[d].slice(1)).join(" ");
  // …and the second is its Ionian, the brightest with all seven naturals in it.
  assert.equal(names(x), "C- C# Dp D- D# Ep E- Fp F- F# Gp G- G# Ap A- A# Bp B- Cp");
  assert.ok(!names(at(2, 1, 0)).includes("F-"), "the first has no F, as Lydian has none");
  assert.equal(mosHomeMode(12, 7, "octave"), 1);
  assert.equal(mosHomeMode(5, 2, "octave"), 1);
  assert.equal(mosHomeMode(5, 3, "octave"), 0);
  assert.equal(mosHomeMode(12, 7, "tritave"), 0, "a tritave has no C major");
  // Any ratio: a sharp is one large step, so the scale is naturals and sharps.
  for (const [L, s] of MOS_RATIOS) {
    if (L === 2) continue;
    assert.equal(names(at(L, s)), "C- C# Cx D- D# Dx E- E# F- F# Fx G- G# Gx A- A# Ax B- B#", `${L}:${s}`);
  }
  // Its name alone makes no scale of another table: that has its naturals.
  assert.deepEqual(whiteDegrees({ ...P[120], custom: true, name: x.name }), [0, 2, 4, 5, 7, 9, 11]);
  assert.equal(mosNotation({ a: 12, b: 7, L: 2, s: 1, mode: 0, equave: "tritave" }).syms[0], " A-", "in the octave alone");
});

test("mos: 5L 2s at 5:3 is 31-TET to the letter too, and 17-EDO keeps its D flat", () => {
  const at = (L, s) => mosNotation({ a: 5, b: 2, L, s, mode: 1, equave: "octave" });
  assert.equal(at(5, 3).name, "5L 2s 5:3, 31-EDO");
  assert.deepEqual(at(5, 3).syms, P[310].sym);
  assert.deepEqual(at(5, 3).syms, mosNotation({ a: 12, b: 7, L: 2, s: 1, mode: 1, equave: "octave" }).syms);
  assert.deepEqual(whiteDegrees(defToPreset({ ...at(5, 3), slot: 0 })), whiteDegrees(P[310]), "the seven naturals");
  // An even sharp with D♭ below it (3:1, 5:1) is not halved by a sign.
  assert.deepEqual(at(3, 1).syms, P[170].sym);
  for (const [L, s] of MOS_RATIOS) {
    const halved = at(L, s).syms.some((x) => x[2] === "t" || x[2] === "p");
    assert.equal(halved, L === 5 && s === 3, `${L}:${s}`);
  }
});

test("mos: a notation with no letters to build on has no white keys", () => {
  assert.deepEqual(whiteDegrees(P[120]), [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual(whiteDegrees(P[10123]), [0, 2, 4, 5, 7, 9, 10], "黃 太 姑 仲 林 南 無");
  for (const p of [P[0], P[1], P[10128], undefined, null]) assert.equal(whiteDegrees(p), null);
});

test("the notation codec is one module, whichever app asks for it", () => {
  assert.equal(tracker.buildNotaPayload, buildNotaPayload);
  assert.equal(tracker.parseNotaPayload, parseNotaPayload);
  const def = { ...mosNotation({ a: 12, b: 7, L: 2, s: 1, mode: 0, equave: "octave" }), slot: 0 };
  const [back] = parseNotaPayload(buildNotaPayload([def]));
  assert.equal(back.name, "12L 7s 2:1 mode 1, 31-EDO");
  assert.deepEqual(back.table, def.table);
  assert.deepEqual(back.syms, def.syms);
});
