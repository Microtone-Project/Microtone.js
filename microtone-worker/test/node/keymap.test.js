import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ROW_CODES, ROW_INDEX, rowOfCode, resolveKeymap, keymapNote, keymapStats,
  normaliseKeymap, BUILTIN_KEYMAPS, builtinKeymap, DEFAULT_KEYMAP, fitKeymapToPreset,
  parseTaudkey, buildTaudkey, quoteKeyFields, QUOTE_ACTIONS, QUOTE_DEFAULT, SHIFT_QUOTE_DEFAULT,
  nearestRatio, unitsToCents, keymapHas, keymapClaimsZRow, upperRows,
} from "../../src/ui/keymap.js";
import {
  boardExtent, defaultLegend, BOARD_SIZES, PIANO_SIZES, pianoGeometry, capAt, shiftCaps,
} from "../../src/ui/keymapboard.js";
import { mosNotation } from "../../core/tuning/mos.js";
import { defToPreset } from "../../src/doc/notation.js";
import { semiToNoteInTable } from "../../src/ui/edit.js";
import { TWO_ROW_PIANO } from "../fixtures/tworowpiano.js";
import { pitchTablePresets, noteForDegree, finePreset } from "../../core/tuning/pitchtables.js";
import { MIDDLE_C } from "../../core/engine/constants.js";

const P12 = pitchTablePresets[120];
const P41 = pitchTablePresets[410];
const P5 = pitchTablePresets[50];
const PT = pitchTablePresets[1];   // ProTracker — absolute, interval 0
const RAW = pitchTablePresets[0];  // no table at all

// ── the default ──
// Double-Deck Piano 12, since the two-row Piano was retired (4.8.4). Its keys
// are pinned here: if this fails, every fresh install's keyboard has changed.

test("keymap: the default is Double-Deck Piano 12, and Piano is gone", () => {
  const dd12 = builtinKeymap("Double-Deck Piano 12");
  assert.equal(DEFAULT_KEYMAP, dd12, "it is what a fresh install jams with");
  assert.equal(builtinKeymap("Piano"), null, "the two-row Piano no longer ships");
  assert.ok(keymapClaimsZRow(DEFAULT_KEYMAP), "it takes the bottom row");
  const map = resolveKeymap(dd12);
  const lower = { KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8,
    KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16 };
  const upper = { KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19,
    Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28 };
  const want = { ...lower, ...upper };
  assert.deepEqual([...map.keys()].sort(), Object.keys(want).sort(), "claims these keys, no more, no fewer");
  for (const [code, semi] of Object.entries(want)) assert.equal(map.get(code), semi, code);
  for (const preset of [undefined, RAW, P12, P41, P5, PT]) {
    for (const octave of [0, 4, 9]) {
      for (const [code, semi] of Object.entries(want)) {
        assert.equal(keymapNote(dd12, code, octave, preset), semiToNoteInTable(octave, semi, preset),
          `${code} at octave ${octave} on ${preset?.name ?? "no preset"}`);
      }
    }
  }
});

test("keymap: an unclaimed key resolves to null, never to a note", () => {
  const dd12 = builtinKeymap("Double-Deck Piano 12");
  for (const code of ["Quote", "KeyA", "KeyF", "KeyK", "Digit1", "Digit4", "Digit8", "Backquote", "Minus", "Equal"]) {
    assert.equal(keymapNote(dd12, code, 4, P12), null, code);
  }
});

// ── the lattice ──

test("keymap: the generator walks x per key and y per row", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["N", "Q", "A"], origin: { code: "KeyA", value: 0 }, x: 3, y: 4,
  });
  const map = resolveKeymap(spec);
  assert.equal(map.get("KeyA"), 0);
  assert.equal(map.get("KeyS"), 3, "one key right");
  assert.equal(map.get("Semicolon"), 27, "nine keys right");
  assert.equal(map.get("KeyQ"), 4, "one row up");
  assert.equal(map.get("Digit1"), 8, "two rows up");
  assert.equal(map.get("KeyW"), 7, "up and right is x + y");
  assert.equal(map.size, 30, "three rows of ten");
});

test("keymap: the origin can sit anywhere, and everything is relative to it", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyG", value: 100 }, x: 1, y: 1,
  });
  const map = resolveKeymap(spec);
  assert.equal(map.get("KeyG"), 100);
  assert.equal(map.get("KeyA"), 96, "four keys to the left of G");
  assert.equal(map.get("Semicolon"), 105);
});

test("keymap: an origin outside the active rows falls back to the bottom row", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["Q"], origin: { code: "KeyZ", value: 7 }, x: 1, y: 1,
  });
  assert.equal(spec.origin.code, "KeyQ");
  assert.equal(spec.origin.value, 0);
});

test("keymap: overrides replace the generator outright", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
    overrides: { KeyD: -99 },
  });
  const map = resolveKeymap(spec);
  assert.equal(map.get("KeyD"), -99, "not the 2 the generator would give");
  assert.equal(map.get("KeyF"), 3, "its neighbours are untouched");
});

test("keymap: the Z row is opt-in", () => {
  const three = resolveKeymap(normaliseKeymap({ rows: ["N", "Q", "A"] }));
  const four = resolveKeymap(normaliseKeymap({ rows: ["N", "Q", "A", "Z"] }));
  assert.equal(three.has("KeyX"), false, "sentinels keep the bottom row by default");
  assert.equal(four.has("KeyX"), true);
  assert.equal(four.size, 40, "four rows of ten — a full 41-TET period nearly fits");
  assert.equal(rowOfCode("Quote"), null, "and Quote is claimable by nobody");
});

// ── degrees, and how they wrap ──

test("keymap: degrees wrap through periods in both directions", () => {
  const n = P41.table.length;
  assert.equal(n, 41);
  // Degree n is the period root an octave up; degree -1 is the top of the
  // period below. This is the whole reason one integer per key is enough.
  assert.equal(noteForDegree(4, n, P41), MIDDLE_C + 0x1000);
  assert.equal(noteForDegree(4, 0, P41), MIDDLE_C);
  assert.equal(noteForDegree(4, -1, P41), MIDDLE_C - 0x1000 + P41.table[n - 1]);
  assert.equal(noteForDegree(4, 2 * n + 3, P41), MIDDLE_C + 2 * 0x1000 + P41.table[3]);
  // …and the octave argument stacks on top of that.
  assert.equal(noteForDegree(5, 0, P41), MIDDLE_C + 0x1000);
});

test("keymap: one spec plays 5-TET and 41-TET alike, no special-casing", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
  });
  // Ten keys of 5-TET is a whole second octave over; ten of 41-TET is a
  // quarter of one. Same spec, no branch anywhere.
  assert.equal(keymapNote(spec, "Semicolon", 4, P5), MIDDLE_C + 0x1000 + P5.table[4]);
  assert.equal(keymapNote(spec, "Semicolon", 4, P41), MIDDLE_C + P41.table[9]);
});

test("keymap: a Raw preset steps one 4096-TET unit per degree", () => {
  const spec = normaliseKeymap({ unit: "deg", rows: ["A"], x: 1, y: 1 });
  assert.equal(keymapNote(spec, "KeyS", 4, RAW), MIDDLE_C + 1);
});

test("keymap: an absolute table indexes directly and clamps at both ends", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
  });
  const first = keymapNote(spec, "KeyA", 4, PT);
  const low = normaliseKeymap({ ...spec, origin: { code: "KeyA", value: -50 } });
  assert.equal(keymapNote(low, "KeyA", 4, PT), first, "below the table clamps to its floor");
  const high = normaliseKeymap({ ...spec, origin: { code: "KeyA", value: 999 } });
  const top = keymapNote(high, "KeyA", 4, PT);
  assert.ok(top >= keymapNote(spec, "Semicolon", 4, PT), "above it clamps to its ceiling");
  assert.ok(Number.isFinite(top), "and never spins or overflows");
});

// ── coverage: the number that decides whether a layout is usable ──

test("keymap: the Harmonic Table's axes are swapped for long rows", () => {
  // Sheet 2's own orientation on five short Lumatone rows; on three long QWERTY
  // rows it strands three pitch classes (F, A and C#). The built-in takes four
  // rows now, where either way round reaches all twelve, but a copy with the
  // bottom row unticked must still be a whole keyboard.
  const asPrinted = normaliseKeymap({
    unit: "deg", rows: ["N", "Q", "A"], origin: { code: "KeyA", value: 0 }, x: 4, y: 3,
  });
  assert.equal(keymapStats(asPrinted, P12).reachable, 9);

  // The same lattice reflected — still minor thirds, major thirds and fifths —
  // reaches all twelve. This is why the built-in is x 3 / y 4.
  const shipped = builtinKeymap("Harmonic Table");
  assert.equal(shipped.x, 3);
  assert.equal(shipped.y, 4);
  const stats = keymapStats(shipped, P12);
  assert.equal(stats.reachable, 12);
  assert.equal(stats.total, 12);
});

test("keymap: the isomorphic layouts cover 12-TET completely", () => {
  // Everything except Octave rows, which trades coverage for octave alignment:
  // a physical row is ten keys, so in 12-TET it can only reach ten degrees. It
  // is the layout for LOW tunings, and there it covers them outright (below).
  for (const spec of BUILTIN_KEYMAPS) {
    if (spec.unit !== "deg" || spec.name === "Octave rows") continue;
    assert.equal(keymapStats(spec, P12).reachable, 12, `${spec.name} reaches every pitch class`);
  }
});

test("keymap: Octave rows is the layout for low tunings", () => {
  const oct = builtinKeymap("Octave rows");
  for (const preset of [P5, pitchTablePresets[70], pitchTablePresets[100]]) {
    const fitted = fitKeymapToPreset(oct, preset);
    const stats = keymapStats(fitted, preset);
    assert.equal(stats.reachable, stats.total, `${preset.name} is covered outright`);
  }
  // …and in 12-TET it reaches ten of twelve, which is the trade it makes.
  assert.equal(keymapStats(fitKeymapToPreset(oct, P12), P12).reachable, 10);
});

test("keymap: stats report duplicates and span", () => {
  // Octave rows in 12-TET: each row is the row below an octave up, so the three
  // rows triple up on ten pitches — deliberate doublings, not waste.
  const oct = fitKeymapToPreset(builtinKeymap("Octave rows"), P12);
  const stats = keymapStats(oct, P12);
  assert.equal(stats.keys, 30);
  assert.equal(stats.duplicates, 0, "an octave apart is a different note");
  assert.equal(stats.highest - stats.lowest, 2 * 0x1000 + P12.table[9]);
  assert.equal(stats.reachable, 10, "ten degrees, three times over");
});

test("keymap: Octave rows only means something once a tuning is known", () => {
  assert.equal(fitKeymapToPreset(builtinKeymap("Octave rows"), P41).y, 41);
  assert.equal(fitKeymapToPreset(builtinKeymap("Octave rows"), P5).y, 5);
  assert.equal(fitKeymapToPreset(builtinKeymap("Chromatic run"), P41).y, 10, "others untouched");
});

// ── the generalised keyboards follow the tuning (item 210) ──

const GENERALISED = ["Bosanquet–Wilson", "Wicki–Hayden", "Harmonic Table"];
const P24 = pitchTablePresets[240];
const P31 = pitchTablePresets[310];

/** The two steps and the split a built-in plays with in `preset`. */
const fittedSteps = (name, preset) => {
  const { x, y, upper } = fitKeymapToPreset(builtinKeymap(name), preset);
  return { x, y, upper };
};

test("keymap: the generalised keyboards take all four rows", () => {
  for (const name of GENERALISED) {
    const spec = builtinKeymap(name);
    assert.deepEqual(spec.rows, ["Z", "A", "Q", "N"], name);
    assert.equal(keymapClaimsZRow(spec), true, `${name} moves the sentinels onto Shift`);
    assert.equal(resolveKeymap(spec).size, 40, name);
    assert.equal(keymapStats(spec, P12).reachable, 12, `${name} still reaches all of 12-TET`);
  }
});

test("keymap: on 12-note tunings a generalised keyboard is its written numbers", () => {
  // The regression lock for everyone already playing these in 12-TET: the fit
  // hands back the built-in ITSELF, not a lookalike. Shi'er lü and ProTracker's
  // absolute table count twelve to the octave as well; a Raw preset counts none.
  for (const preset of [P12, pitchTablePresets[10123], PT, RAW, undefined]) {
    for (const name of GENERALISED) {
      assert.equal(fitKeymapToPreset(builtinKeymap(name), preset), builtinKeymap(name),
        `${name} on ${preset?.name ?? "no preset"}`);
    }
  }
});

test("keymap: a generalised keyboard is the same intervals in every tuning", () => {
  // 31-TET: whole tone 5, chromatic semitone 2, fourth 13, thirds 8 and 10.
  assert.deepEqual(fittedSteps("Bosanquet–Wilson", P31), { x: 5, y: 2, upper: 0 });
  assert.deepEqual(fittedSteps("Wicki–Hayden", P31), { x: 5, y: 13, upper: 0 });
  assert.deepEqual(fittedSteps("Harmonic Table", P31), { x: 8, y: 10, upper: 0 });
  // 41-TET: whole tone 7, chromatic semitone 4, fourth 17, thirds 10 and 14 —
  // the chain's own major third, a degree wider than the nearest 5/4.
  assert.deepEqual(fittedSteps("Bosanquet–Wilson", P41), { x: 7, y: 4, upper: 0 });
  assert.deepEqual(fittedSteps("Wicki–Hayden", P41), { x: 7, y: 17, upper: 0 });
  assert.deepEqual(fittedSteps("Harmonic Table", P41), { x: 10, y: 14, upper: 0 });

  // Measured rather than counted: up-and-right is the tuning's own fifth on
  // every one of them, and a row of Wicki–Hayden is its whole tone.
  for (const index of [120, 170, 190, 220, 310, 410, 530]) {
    const preset = pitchTablePresets[index];
    const slack = 600 / preset.table.length + 1; // half a degree, plus the table's rounding
    for (const name of GENERALISED) {
      const { axisCents } = keymapStats(fitKeymapToPreset(builtinKeymap(name), preset), preset);
      if (name === "Bosanquet–Wilson") continue; // a tone and a semitone make no fifth
      const fifth = axisCents.x + axisCents.y;
      assert.ok(Math.abs(fifth - 701.955) <= slack,
        `${name} on ${preset.name}: up-and-right is ${fifth.toFixed(1)}¢`);
    }
    const wicki = keymapStats(fitKeymapToPreset(builtinKeymap("Wicki–Hayden"), preset), preset);
    const fifth = wicki.axisCents.x + wicki.axisCents.y;
    assert.ok(Math.abs(wicki.axisCents.x - (2 * fifth - 1200)) < 1,
      `${preset.name}: a row step is two fifths less an octave`);
  }
});

test("keymap: where the fifth skips degrees, the upper hand plays the others", () => {
  // 24-TET's fifth is 12-TET's, so every step it makes is even: unsplit, all
  // three keyboards play 12-TET and nothing else.
  for (const name of GENERALISED) {
    const fitted = fitKeymapToPreset(builtinKeymap(name), P24);
    assert.equal(fitted.upper, 1, `${name}: the upper hand a quarter tone up`);
    const unsplit = keymapStats({ ...fitted, upper: 0 }, P24).reachable;
    assert.equal(unsplit, 12, `${name}: the lattice alone is 12-TET`);
    assert.ok(keymapStats(fitted, P24).reachable > unsplit, `${name}: the split adds the rest`);
  }
  for (const name of ["Bosanquet–Wilson", "Wicki–Hayden"]) {
    assert.equal(keymapStats(fitKeymapToPreset(builtinKeymap(name), P24), P24).reachable, 24,
      `${name} reaches every degree of 24-TET`);
  }
  // The split is a fixed-up layout like any other, so a copy of it says so.
  const copy = buildTaudkey(fitKeymapToPreset(builtinKeymap("Wicki–Hayden"), P24));
  assert.match(copy, /^TAUDKEY 2$/m);
});

test("keymap: where the fifth collapses, the board falls back on octave rows", () => {
  // 2- and 4-TET have no whole tone: a row of all three keyboards would be one
  // note ten times over.
  for (const index of [20, 40]) {
    const preset = pitchTablePresets[index];
    const n = preset.table.length;
    for (const name of GENERALISED) {
      assert.deepEqual(fittedSteps(name, preset), { x: 1, y: n, upper: 0 }, `${name} on ${preset.name}`);
      assert.equal(keymapStats(fitKeymapToPreset(builtinKeymap(name), preset), preset).reachable, n);
    }
  }
});

test("keymap: no shipped tuning leaves a generalised keyboard with unison neighbours", () => {
  // A key's six neighbours are ±x, ±y and ±(x + y): none of them may be zero,
  // and a row has to climb.
  for (const preset of Object.values(pitchTablePresets)) {
    for (const name of GENERALISED) {
      const { x, y } = fitKeymapToPreset(builtinKeymap(name), preset);
      assert.ok(x > 0 && y !== 0 && x + y !== 0, `${name} on ${preset.name}: ${x}/${y}`);
    }
  }
});

test("keymap: only the built-in itself is fitted, never a layout sharing its name", () => {
  // A saved layout may take a built-in's name and then shadows it; the project
  // carries its own copy as text. Both are numbers somebody chose, and a new
  // tuning must not rewrite them.
  for (const name of [...GENERALISED, "Octave rows"]) {
    const saved = normaliseKeymap({ ...builtinKeymap(name) });
    assert.equal(fitKeymapToPreset(saved, P31), saved, `a saved "${name}" keeps its numbers`);
    assert.notEqual(fitKeymapToPreset(builtinKeymap(name), P31), builtinKeymap(name),
      `the built-in "${name}" is refitted`);
  }
  const embedded = parseTaudkey(buildTaudkey(builtinKeymap("Wicki–Hayden")));
  assert.equal(fitKeymapToPreset(embedded, P31), embedded, "and so does a project's copy");
});

test("keymap: a chromatic run reaches degrees 12-EDO snapping cannot", () => {
  const run = builtinKeymap("Chromatic run");
  const reached = new Set();
  for (const code of resolveKeymap(run).keys()) {
    reached.add(keymapNote(run, code, 4, P41));
  }
  const piano = TWO_ROW_PIANO;
  const pianoReach = new Set();
  for (const code of resolveKeymap(piano).keys()) {
    pianoReach.add(keymapNote(piano, code, 4, P41));
  }
  const extra = [...reached].filter((n) => !pianoReach.has(n));
  assert.ok(extra.length >= 10, `the point of the exercise (${extra.length} new notes)`);
  assert.equal(keymapStats(run, P41).reachable, 30, "30 consecutive degrees of 41");
  assert.ok(keymapStats(piano, P41).reachable < 20, "where the piano map repeats itself");
});

test("keymap: axis read-outs are measured, not idealised", () => {
  const wicki = builtinKeymap("Wicki–Hayden");
  const { axisCents } = keymapStats(wicki, P12);
  assert.ok(Math.abs(axisCents.x - 200) < 1, "a row step is a whole tone");
  assert.ok(Math.abs(axisCents.y - 500) < 1, "a rank step is a fourth");
  const r = nearestRatio(axisCents.y);
  assert.deepEqual([r.n, r.d], [4, 3]);
  assert.equal(Math.round(unitsToCents(4096)), 1200);
});

// ── .taudkey ──

test("taudkey: round-trips a spec unchanged", () => {
  const spec = normaliseKeymap({
    name: "Bosanquet 41", unit: "deg", rows: ["N", "Q", "A"],
    origin: { code: "KeyA", value: 3 }, x: 1, y: 6, notation: 410,
    overrides: { KeyQ: -1, Semicolon: 99 },
  });
  assert.deepEqual(parseTaudkey(buildTaudkey(spec)), spec);
});

test("taudkey: fractional values survive (Double-Deck Piano 24's quarter tones)", () => {
  const back = parseTaudkey(buildTaudkey(builtinKeymap("Double-Deck Piano 24")));
  assert.deepEqual(back, builtinKeymap("Double-Deck Piano 24"));
  assert.equal(back.overrides.KeyQ, 0.5);
  assert.equal(parseTaudkey(buildTaudkey(TWO_ROW_PIANO)).overrides.KeyQ, -0.5, "and negative ones");
});

test("taudkey: comments, blank lines and unknown directives are tolerated", () => {
  const spec = parseTaudkey([
    "! a keymap someone wrote by hand",
    "",
    "TAUDKEY 1",
    "name      Hand written",
    "   ",
    "unit      deg",
    "rows      Q A",
    "origin    KeyA 0",
    "x         1",
    "y         6",
    "colour    puce",          // from some later version
    "@KeyQ     -1",
  ].join("\n"));
  assert.equal(spec.name, "Hand written");
  assert.deepEqual(spec.rows, ["A", "Q"]);
  assert.equal(spec.overrides.KeyQ, -1);
});

test("taudkey: malformed input fails with something a human can read", () => {
  const bad = (text, re) => assert.throws(() => parseTaudkey(text), re);
  bad("", /empty/);
  bad("hello\n", /not a keymap file/);
  bad("TAUDKEY\n", /no version/);
  bad("TAUDKEY 99\nname x\n", /newer than this build/);
  bad("TAUDKEY 1\nunit cents\n", /unknown unit/);
  bad("TAUDKEY 1\nrows Q X\n", /unknown row/);
  bad("TAUDKEY 1\norigin KeyNope 0\n", /unknown key/);
  bad("TAUDKEY 1\nx wide\n", /bad number/);
  bad("TAUDKEY 1\n@Nope 1\n", /unknown key/);
});

// ── the Quote key ──

test("quote key: each setting writes its own sentinel", () => {
  assert.equal(QUOTE_DEFAULT, "cut", "the one sentinel a Z-row map leaves homeless");
  assert.equal(SHIFT_QUOTE_DEFAULT, "off", "Shift+Quote: key-off beside it");
  assert.ok(QUOTE_ACTIONS.includes(SHIFT_QUOTE_DEFAULT));
  assert.deepEqual(quoteKeyFields("off"), { note: 0x0001 });
  assert.deepEqual(quoteKeyFields("cut"), { note: 0x0002 });
  assert.deepEqual(quoteKeyFields("fade"), { note: 0x0003 });
  assert.deepEqual(quoteKeyFields("fastfade"), { note: 0x0004 });
  assert.deepEqual(quoteKeyFields("clear"), { note: 0, instrment: 0 });
  assert.equal(quoteKeyFields("none"), null);
  assert.equal(quoteKeyFields("nonsense"), null, "an unreadable preference is inert");
  for (const a of QUOTE_ACTIONS) {
    assert.ok(a === "none" || quoteKeyFields(a) !== null, a);
  }
});

// ── the physical rows ──

test("keymap: the rows are ten physical keys each, in reading order", () => {
  for (const [name, codes] of Object.entries(ROW_CODES)) {
    assert.equal(codes.length, 10, name);
    assert.equal(new Set(codes).size, 10, `${name} has no repeats`);
    for (const code of codes) assert.equal(rowOfCode(code), name, code);
  }
  const all = Object.values(ROW_CODES).flat();
  assert.equal(new Set(all).size, 40, "and no key is in two rows");
  // The editor's own keys must never be claimable.
  for (const code of ["Minus", "Equal", "Quote", "Backquote", "BracketLeft", "BracketRight"]) {
    assert.equal(rowOfCode(code), null, code);
  }
  assert.deepEqual(
    Object.entries(ROW_INDEX).sort((a, b) => a[1] - b[1]).map((e) => e[0]),
    ["Z", "A", "Q", "N"],
    "bottom-up",
  );
});

// ── the board's geometry (shared by the tab and the strip) ──

test("board: ortholinear drops the stagger and the interlock", () => {
  const three = normaliseKeymap({ rows: ["N", "Q", "A"] });
  const stag = boardExtent(three, "full", false);
  const ortho = boardExtent(three, "full", true);
  const S = BOARD_SIZES.full;

  // Staggered rows need an extra cap of width for the offset ones to lean into.
  assert.equal(stag.w - ortho.w, S.w, "a column board is exactly ten caps wide");
  // Hexagons interlock, so their rows sit closer than a cap is tall; rectangles
  // would overlap at that pitch, so a column board gives each row its height.
  assert.ok(ortho.h > stag.h, "and each row gets its full height");
  assert.equal(ortho.h, S.pad * 2 + S.h * 3);
  assert.equal(stag.h, S.pad * 2 + S.step * 2 + S.h);

  // Row count still drives the height, ortholinear or not.
  const four = normaliseKeymap({ rows: ["N", "Q", "A", "Z"] });
  assert.equal(boardExtent(four, "full", true).h - ortho.h, S.h);
  assert.equal(boardExtent(three, "compact", true).h < ortho.h, true, "compact is shorter");
});

test("board: the legend falls back to the printed key, symbols included", () => {
  assert.equal(defaultLegend("KeyQ"), "Q");
  assert.equal(defaultLegend("Digit0"), "0");
  assert.equal(defaultLegend("Semicolon"), ";");
  assert.equal(defaultLegend("Slash"), "/");
  assert.equal(defaultLegend("Quote"), "'");
});

// ── manual layouts: the shape "set every key" produces ──

test("keymap: a fully-overridden layout has no generator left to fight it", () => {
  // What the Set-every-key dialog writes: every key an override, x and y zero.
  const rows = ["N", "Q", "A"];
  const overrides = {};
  let v = 0;
  for (const r of rows) for (const code of ROW_CODES[r]) overrides[code] = (v += 3);
  const manual = normaliseKeymap({
    name: "hand placed", unit: "deg", rows, origin: { code: "KeyA", value: 0 },
    x: 0, y: 0, overrides,
  });
  const map = resolveKeymap(manual);
  assert.equal(map.size, 30);
  for (const [code, value] of Object.entries(overrides)) {
    assert.equal(map.get(code), value, code);
  }
  // An inert generator cannot move anything: the origin's own value is the one
  // its override says, not the origin field's.
  assert.equal(map.get("KeyA"), overrides.KeyA);
  // …and it survives the round trip, which is what makes such a layout shareable.
  assert.deepEqual(parseTaudkey(buildTaudkey(manual)), manual);
});

test("keymap: hand-placed keys work on an unequal tuning", () => {
  // The case the dialog exists for: degrees of different sizes, so no pair of
  // steps describes a useful board. Shi'er lü is the shipped unequal example.
  const lu = pitchTablePresets[10123];
  const steps = lu.table.map((v, i, a) => (i === 0 ? v : v - a[i - 1]));
  assert.ok(new Set(steps).size > 1, "the tuning really is unequal");

  const overrides = { KeyA: 0, KeyS: 2, KeyD: 4, KeyF: 7, KeyG: 9, KeyH: 12 };
  const manual = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 },
    x: 0, y: 0, overrides,
  });
  // Degree 12 is the period root an octave up — the wrap still applies to a
  // hand-placed value, so a manual layout is not limited to one period.
  assert.equal(keymapNote(manual, "KeyH", 4, lu), MIDDLE_C + 0x1000);
  assert.equal(keymapNote(manual, "KeyF", 4, lu), MIDDLE_C + lu.table[7]);
  // Keys nobody placed sit at the inert generator's origin value, not at random.
  assert.equal(resolveKeymap(manual).get("KeyL"), 0);
});

// ── silencing a key ──

test("keymap: a null override takes the key off the board", () => {
  const spec = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
    overrides: { KeyD: null, KeyF: 3 },
  });
  const map = resolveKeymap(spec);
  assert.equal(map.has("KeyD"), false, "silenced keys leave the map entirely");
  assert.equal(map.get("KeyF"), 3, "its neighbours are untouched");
  assert.equal(map.size, 9, "nine of the row's ten keys still play");
  // Everything downstream reads "not in the map" as "not a piano key", which is
  // what makes silence need no special case beyond the resolver.
  assert.equal(keymapNote(spec, "KeyD", 4, P12), null, "it sounds nothing");
  assert.equal(keymapHas(spec, "KeyD"), false, "and the jam never claims it");
});

test("keymap: silencing is counted out of the readout, not counted as a note", () => {
  const full = normaliseKeymap({
    unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
  });
  const holed = normaliseKeymap({ ...full, overrides: { KeyD: null, KeyG: null } });
  assert.equal(keymapStats(full, P12).keys - keymapStats(holed, P12).keys, 2);
  assert.ok(keymapStats(holed, P12).reachable < keymapStats(full, P12).reachable,
    "a degree only that key reached is no longer reachable");
});

test("keymap: silencing z does NOT hand the sentinels back", () => {
  // The trap: the Z row is still the layout's, so x/c/v/b are still notes. If
  // "does this map claim the bottom row" were asked of the z KEY rather than of
  // the ROW, silencing z alone would restore the sentinels onto keys that are
  // busy playing pitches.
  const four = normaliseKeymap({
    unit: "deg", rows: ["N", "Q", "A", "Z"], origin: { code: "KeyA", value: 0 }, x: 1, y: 10,
  });
  assert.equal(keymapClaimsZRow(four), true);
  const zSilent = normaliseKeymap({ ...four, overrides: { KeyZ: null } });
  assert.equal(keymapHas(zSilent, "KeyZ"), false, "z itself plays nothing");
  assert.equal(keymapHas(zSilent, "KeyX"), true, "but x is still a note");
  assert.equal(keymapClaimsZRow(zSilent), true, "so the row is still claimed");
  // A three-row layout is still the one that gives them back.
  assert.equal(keymapClaimsZRow(normaliseKeymap({ rows: ["N", "Q", "A"] })), false);
});

test("taudkey: a silenced key round-trips as \"off\"", () => {
  const spec = normaliseKeymap({
    name: "holed", unit: "deg", rows: ["A"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1,
    overrides: { KeyD: null, KeyF: 3 },
  });
  const text = buildTaudkey(spec);
  assert.match(text, /@KeyD off/, "written as a word, not as a blank");
  assert.deepEqual(parseTaudkey(text), spec);
  // …and it is readable the other way round, typed by hand in either case.
  const typed = parseTaudkey("TAUDKEY 1\nrows A\norigin KeyA 0\nx 1\ny 1\n@KeyD OFF\n");
  assert.equal(typed.overrides.KeyD, null);
});

// ── the shipped Shi'er lü layout ──

test("keymap: Shi'er lü ships as a hand-placed layout bound to its tuning", () => {
  const lu = pitchTablePresets[10123];
  const steps = lu.table.map((v, i, a) => (i === 0 ? v : v - a[i - 1]));
  assert.ok(new Set(steps).size > 1, "the tuning it is for really is unequal");

  const spec = BUILTIN_KEYMAPS.find((k) => k.notation === 10123);
  assert.ok(spec, "it is in the shipped library");
  assert.equal(spec.x, 0);
  assert.equal(spec.y, 0, "no generator — an unequal tuning has no useful lattice");
  assert.equal(Object.keys(spec.overrides).length, 40, "every key of four rows is placed");
  assert.deepEqual(spec.rows, ["Z", "A", "Q", "N"], "it takes the bottom row");

  const stats = keymapStats(spec, lu);
  assert.equal(stats.reachable, 12);
  assert.equal(stats.total, 12, "and reaches the whole tuning");
  assert.ok(stats.keys < 40, `some keys are deliberately silent (${stats.keys} sound)`);
  assert.ok(Object.values(spec.overrides).some((v) => v === null), "…recorded as silence");

  // The binding is what brings it up on its own, so it has to survive the
  // round trip a shared file makes.
  assert.deepEqual(parseTaudkey(buildTaudkey(spec)), spec);
});

test("keymap: the default leads the list, whatever else ships", () => {
  assert.equal(BUILTIN_KEYMAPS[0], DEFAULT_KEYMAP);
  assert.equal(new Set(BUILTIN_KEYMAPS.map((k) => k.name)).size, BUILTIN_KEYMAPS.length,
    "and every shipped layout has its own name — the library keys on it");
});

// ── the two-hand split (item 189) ──
//
// A four-row board is two keyboards, one per hand. `upper` moves the top pair
// so the two hands play different registers, which is what turns thirty-odd
// keys of the same half-octave over and over into a board that runs.

test("keymap: the split moves the TOP TWO rows and nothing else", () => {
  const spec = normaliseKeymap({
    rows: ["Z", "A", "Q", "N"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1, upper: 100,
  });
  const map = resolveKeymap(spec);
  assert.deepEqual(upperRows(spec.rows), ["Q", "N"], "Q and N are the upper block");
  assert.equal(map.get("KeyZ"), -1, "Z row: the lattice alone");
  assert.equal(map.get("KeyA"), 0, "A row: the origin");
  assert.equal(map.get("KeyQ"), 101, "Q row: one row up, plus the split");
  assert.equal(map.get("Digit1"), 102, "N row: two rows up, plus the same split");
  // …and the split is one offset for the block, not a per-row one: the interval
  // BETWEEN the two upper rows is still y.
  assert.equal(map.get("Digit1") - map.get("KeyQ"), spec.y);
});

test("keymap: the split is measured from the origin's own block", () => {
  // Anchor the origin in the UPPER block and the origin key is still worth
  // exactly origin.value — the lower block drops away below it instead. The
  // panel shows that one number, and it has to mean what it says either way.
  const spec = normaliseKeymap({
    rows: ["Z", "A", "Q", "N"], origin: { code: "KeyQ", value: 7 }, x: 1, y: 1, upper: 50,
  });
  const map = resolveKeymap(spec);
  assert.equal(map.get("KeyQ"), 7, "the origin key is the origin value");
  assert.equal(map.get("KeyA"), 7 - 1 - 50, "the lower block sits a split below");
  assert.equal(map.get("Digit1"), 8, "the other upper row keeps the plain lattice step");
});

test("keymap: a board with fewer than three rows has no split to make", () => {
  // Two rows ARE the top two, so "move the top two" would move the whole board
  // — which is what origin.value already does. The control is off there, and
  // upperRows is what the panel asks.
  for (const rows of [["A"], ["A", "Q"], ["Z", "A"]]) {
    assert.deepEqual(upperRows(normaliseKeymap({ rows }).rows), [], rows.join(""));
  }
  const two = normaliseKeymap({ rows: ["A", "Q"], origin: { code: "KeyA", value: 0 }, x: 1, y: 10, upper: 100 });
  assert.equal(resolveKeymap(two).get("KeyQ"), 10, "the stored value is simply not applied");
  assert.equal(two.upper, 100, "…and not destroyed either — ticking a third row brings it back");
});

test("keymap: the split reproduces a hand-placed four-row layout exactly", () => {
  // The layout item 189 exists for: Bosanquet–Wilson over nine unequal degrees,
  // the upper hand twenty degrees above the lower. Hand-placed it needed twenty
  // overrides; generated it needs one number, and the two must be the SAME
  // keyboard or the feature has not replaced anything.
  const byHand = normaliseKeymap({
    rows: ["Z", "A", "Q", "N"], origin: { code: "KeyA", value: -1 }, x: 2, y: -1,
    overrides: {
      Digit1: 17, Digit2: 19, Digit3: 21, Digit4: 23, Digit5: 25,
      Digit6: 27, Digit7: 29, Digit8: 31, Digit9: 33, Digit0: 35,
      KeyQ: 18, KeyW: 20, KeyE: 22, KeyR: 24, KeyT: 26,
      KeyY: 28, KeyU: 30, KeyI: 32, KeyO: 34, KeyP: 36,
    },
  });
  const generated = normaliseKeymap({
    rows: ["Z", "A", "Q", "N"], origin: { code: "KeyA", value: -1 }, x: 2, y: -1, upper: 20,
  });
  assert.deepEqual(
    [...resolveKeymap(generated).entries()].sort(),
    [...resolveKeymap(byHand).entries()].sort(),
    "every one of the forty keys",
  );
  assert.equal(Object.keys(generated.overrides).length, 0, "and with no overrides left");
});

test("keymap: the split is read out in cents, like the two axes", () => {
  const P12 = pitchTablePresets[120];
  const split = normaliseKeymap({
    rows: ["Z", "A", "Q", "N"], origin: { code: "KeyA", value: 0 }, x: 1, y: 3, upper: 12,
  });
  assert.equal(Math.round(keymapStats(split, P12).axisCents.upper), 1200,
    "twelve degrees of 12-TET is the octave");
  // No split, no read-out: the panel hides the row rather than showing a dash
  // on every layout that does not use one.
  const plain = normaliseKeymap({ rows: ["N", "Q", "A"], origin: { code: "KeyA", value: 0 }, x: 2, y: 1 });
  assert.equal(keymapStats(plain, P12).axisCents.upper, 0);
  // …and neither does a board too short to split, whatever it stores.
  const two = normaliseKeymap({ rows: ["A", "Q"], origin: { code: "KeyA", value: 0 }, x: 1, y: 1, upper: 12 });
  assert.equal(keymapStats(two, P12).axisCents.upper, 0);
});

test("taudkey: a split file says version 2, and only a split file does", () => {
  const split = normaliseKeymap({
    name: "Split", rows: ["Z", "A", "Q", "N"], origin: { code: "KeyA", value: -1 },
    x: 2, y: -1, upper: 20,
  });
  const text = buildTaudkey(split);
  assert.match(text, /^TAUDKEY 2$/m, "a layout version 1 cannot read declares 2");
  assert.match(text, /^upper\s+20$/m);
  assert.deepEqual(parseTaudkey(text), split, "and it round-trips");

  // Everything else still writes version 1 — a new field must not make every
  // exported file unreadable to a build that would have understood it.
  for (const spec of BUILTIN_KEYMAPS) {
    assert.match(buildTaudkey(spec), /^TAUDKEY 1$/m, spec.name);
    assert.doesNotMatch(buildTaudkey(spec), /^upper\b/m, spec.name);
  }
  // An older file has no split, and reads as one without.
  assert.equal(parseTaudkey(buildTaudkey(BUILTIN_KEYMAPS[1])).upper, 0);
});

// ── the Double-Deck pianos ──
// A piano four rows tall, notation-aware: semitones, so a key plays the tuning's degree nearest to where a piano puts it. On their own
// tunings that is exactly one degree per semitone (per quarter tone on 24).

test("keymap: the Double-Deck pianos are pianos in every tuning", () => {
  const P24 = pitchTablePresets[240];
  const P31 = pitchTablePresets[310];
  const piano = TWO_ROW_PIANO;   // the retired two-row piano, as a fixture
  for (const [name, home, perSemi] of [["Double-Deck Piano 12", P12, 1], ["Double-Deck Piano 24", P24, 2]]) {
    const dd = builtinKeymap(name);
    assert.equal(dd.unit, "semi", name);
    // At home: the same degree each key has always played.
    for (const [code, v] of resolveKeymap(dd)) {
      for (const oct of [0, 3, 4, 7]) {
        assert.equal(keymapNote(dd, code, oct, home), noteForDegree(oct, v * perSemi, home), `${name} ${code} ${oct}`);
      }
    }
    // Elsewhere: the lower deck is the two-row piano's white and black keys, a row down.
    const lower = { KeyZ: "KeyA", KeyX: "KeyS", KeyC: "KeyD", KeyV: "KeyF", KeyB: "KeyG", KeyN: "KeyH",
      KeyM: "KeyJ", Comma: "KeyK", Period: "KeyL", Slash: "Semicolon",
      KeyS: "KeyW", KeyD: "KeyE", KeyG: "KeyT", KeyH: "KeyY", KeyJ: "KeyU", KeyL: "KeyO", Semicolon: "KeyP" };
    for (const P of [P31, P41, P5]) {
      for (const [code, pianoCode] of Object.entries(lower)) {
        assert.equal(keymapNote(dd, code, 4, P), keymapNote(piano, pianoCode, 4, P), `${name} ${code} in ${P.index}`);
      }
    }
  }
  // Double-Deck 12's upper deck is its lower one an octave up, whatever the tuning.
  const dd12 = builtinKeymap("Double-Deck Piano 12");
  assert.equal(keymapNote(dd12, "KeyQ", 4, P31), keymapNote(dd12, "KeyZ", 5, P31));
  assert.equal(keymapNote(dd12, "KeyP", 4, P31), keymapNote(dd12, "Slash", 5, P31));
});

// ── Moment of Symmetry: a piano of the tuning's own naturals ──

const MOSP = builtinKeymap("Moment of Symmetry");
/** The preset a MOS's own notation makes, as an open song would have it. */
const mosPreset = (mos) => finePreset(defToPreset({ ...mosNotation({ equave: "octave", mode: 0, ...mos }), slot: 0 }));
const played = (spec, preset, row) => ROW_CODES[row].map((c) => {
  const v = resolveKeymap(spec).get(c);
  return v === undefined ? null : v;
});

test("keymap: Moment of Symmetry is the Double-Deck piano in 12-TET", () => {
  const fitted = fitKeymapToPreset(MOSP, P12);
  const dd12 = builtinKeymap("Double-Deck Piano 12");
  assert.deepEqual([...resolveKeymap(fitted).keys()].sort(), [...resolveKeymap(dd12).keys()].sort());
  for (const code of resolveKeymap(dd12).keys()) {
    assert.equal(keymapNote(fitted, code, 4, P12), keymapNote(dd12, code, 4, P12), code);
    assert.equal(keymapNote(MOSP, code, 4, P12), keymapNote(dd12, code, 4, P12), `${code}, unfitted`);
  }
  assert.deepEqual(fitted.piano, { base: "Z", cycle: 7, deck: 7 });
  assert.deepEqual(BUILTIN_KEYMAPS.filter((k) => k.piano).map((k) => k.name),
    ["Double-Deck Piano 12", "Double-Deck Piano 24", "Moment of Symmetry"], "the built-ins drawn as pianos");
});

test("keymap: its white keys are the tuning's naturals, its black keys the sharps", () => {
  // The names on the keys, read back through the tuning's own symbols.
  const names = (preset, row) => {
    const fitted = fitKeymapToPreset(MOSP, preset);
    return played(fitted, preset, row).map((d) =>
      (d === null ? "." : preset.sym[((d % preset.table.length) + preset.table.length) % preset.table.length].trim().replace(/^\./, "")));
  };
  for (const idx of [120, 170, 190, 220, 310, 410, 530]) {
    const p = pitchTablePresets[idx];
    assert.equal(names(p, "Z").join(" "), "C- D- E- F- G- A- B- C- D- E-", p.name);
    assert.equal(names(p, "A").join(" "), ". C# D# . F# G# A# . C# D#", p.name);
  }
  // Bohlen–Pierce: nine naturals to the tritave (4L 5s), and four black keys.
  const bp = pitchTablePresets[35130];
  assert.equal(names(bp, "Z").join(" "), "C- D- E- F- G- H- J- A- B- C-");
  assert.equal(played(fitKeymapToPreset(MOSP, bp), bp, "A").filter((v) => v !== null).length, 4);
  // A MOS's own notation: its scale on the white keys, whatever its size.
  const m53 = mosPreset({ a: 5, b: 3, L: 3, s: 1 });
  assert.equal(names(m53, "Z").join(" "), "A- B- C- D- E- F- G- H- A- B-");
  // …and in 12L 7s's, which is 31-TET's, the scale's nineteen, not the seven
  // naturals: 31-TET itself has those.
  const m127 = mosPreset({ a: 12, b: 7, L: 2, s: 1, mode: 1 });
  assert.equal([...names(m127, "Z"), ...names(m127, "Q")].join(" "),
    "C- C# Dp D- D# Ep E- Fp F- F# Gp G- G# Ap A- A# Bp B- Cp C-");
  assert.deepEqual(fitKeymapToPreset(MOSP, m127).piano, { base: "Z", cycle: 19, deck: 10 });
  // Every one of them reaches the whole tuning, where one black key a step does.
  for (const [p, n] of [[m53, 18], [m127, 31]]) {
    const st = keymapStats(fitKeymapToPreset(MOSP, p), p);
    assert.equal(st.total, n);
    assert.ok(st.reachable >= (n === 31 ? 31 : 13), `${p.name}: ${st.reachable}`);
  }
});

test("keymap: naturals of one size leave no large step; no such scale keeps the 12-EDO piano", () => {
  const five = fitKeymapToPreset(MOSP, P5);
  assert.deepEqual(played(five, P5, "Z"), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "5-TET is all white keys");
  assert.ok(played(five, P5, "A").every((v) => v === null));
  const P10 = pitchTablePresets[100];
  assert.deepEqual(played(fitKeymapToPreset(MOSP, P10), P10, "A").slice(0, 4), [-1, 1, 3, 5], "10-TET's lie between");
  const P14 = pitchTablePresets[140], on14 = fitKeymapToPreset(MOSP, P14);
  assert.deepEqual(played(on14, P14, "Z").slice(0, 8), [0, 2, 4, 6, 8, 10, 12, 14], "14-TET: 7-TET on the white keys");
  assert.deepEqual(played(on14, P14, "A").slice(0, 8), [-1, 1, 3, 5, 7, 9, 11, 13], "…and a black one by each");
  // 16-TET's naturals step by 3, 2 and 1; 13-TET names only three; neither is
  // a scale of two sizes. ProTracker's table and a Raw song have no period.
  for (const p of [pitchTablePresets[160], pitchTablePresets[130], PT, RAW, undefined]) {
    assert.equal(fitKeymapToPreset(MOSP, p), MOSP, p?.name ?? "no preset");
  }
});

test("taudkey: the piano look travels, raises no version, and a bad one is no piano", () => {
  const text = buildTaudkey(MOSP);
  assert.match(text, /^TAUDKEY 1$/m);
  assert.match(text, /^piano\s+Z 7 7$/m);
  assert.deepEqual(parseTaudkey(text), MOSP);
  assert.doesNotMatch(buildTaudkey(builtinKeymap("Wicki–Hayden")), /^piano/m);
  // Deck 0 — two keyboards on the same white keys — is a piano, not a bad one.
  assert.match(buildTaudkey(builtinKeymap("Double-Deck Piano 24")), /^piano\s+Z 7 0$/m);
  for (const bad of ["piano Z", "piano Z 7", "piano Y 7 7", "piano Z 0 7", "piano Z x 7", "piano Z 7 -1"]) {
    assert.equal(parseTaudkey(text.replace(/^piano.*$/m, bad)).piano, null, bad);
  }
});

test("board: a piano is one keyboard on two rows and two on four", () => {
  const S = PIANO_SIZES.full;
  const four = fitKeymapToPreset(MOSP, P12);
  const two = normaliseKeymap({ ...four, rows: ["A", "Z"] });
  const three = normaliseKeymap({ ...four, rows: ["Q", "A", "Z"] });
  assert.equal(boardExtent(two).h, S.pad * 2 + S.h);
  assert.equal(boardExtent(four).h, S.pad * 2 + S.h * 2 + S.gap);
  assert.equal(boardExtent(three).h, boardExtent(four).h, "a third row is a second keyboard's white keys");
  const g = pianoGeometry(four);
  const key = (code) => g.keys.find((k) => k.code === code);
  assert.ok(key("KeyQ").b < key("KeyZ").t, "the number and Q rows' keyboard stands above the other");
  assert.equal((key("KeyS").l + key("KeyS").r) / 2, key("KeyX").l, "S stands on the line between Z and X");
  assert.ok(key("KeyA").silent && key("KeyF").silent, "nothing below C, nothing between E and F");
  assert.deepEqual(g.keys.filter((k) => k.tonic).map((k) => k.code).sort(), ["Comma", "KeyI", "KeyQ", "KeyZ"], "the four C's");
  assert.deepEqual(g.wraps, [], "an octave fits in a row");
  // The letter is the larger print, on every key of either size.
  for (const Z of Object.values(PIANO_SIZES)) assert.ok(Z.key > Z.note && Z.bkey > Z.bnote);
});

test("board: the Double-Deck pianos are two keyboards, their black keys where a piano has them", () => {
  for (const [name, tonics] of [
    ["Double-Deck Piano 12", { KeyZ: 0, Comma: 12, KeyQ: 12, KeyI: 24 }],
    ["Double-Deck Piano 24", { KeyZ: 0, Comma: 12, KeyQ: 0.5, KeyI: 12.5 }],
  ]) {
    const dd = builtinKeymap(name);
    const values = resolveKeymap(dd);
    const g = pianoGeometry(dd);
    const key = (code) => g.keys.find((k) => k.code === code);
    assert.ok(key("KeyQ").b < key("KeyZ").t, `${name}: Q's keyboard stands above Z's`);
    assert.deepEqual(g.wraps, [], name);
    // The bars mark the C's, a quarter tone up on 24's upper keyboard.
    assert.deepEqual(Object.fromEntries(g.keys.filter((k) => k.tonic).map((k) => [k.code, values.get(k.code)])), tonics, name);
    // What was a dead cap is a gap between two white keys a semitone apart…
    assert.deepEqual(g.keys.filter((k) => k.silent).map((k) => k.code).sort(),
      ["Digit1", "Digit4", "Digit8", "KeyA", "KeyF", "KeyK"], name);
    assert.ok(g.keys.every((k) => k.black || !k.silent), `${name}: every white key plays`);
    // …and every black key is a semitone above the white key to its left.
    for (const k of g.keys.filter((k) => k.black && !k.silent)) {
      const left = g.keys.find((w) => !w.black && w.t === k.t && w.r === (k.l + k.r) / 2);
      assert.equal(values.get(k.code), values.get(left.code) + 1, `${name} ${k.code}`);
    }
  }
});

test("board: a cycle longer than ten white keys is marked where it wraps", () => {
  const m127 = mosPreset({ a: 12, b: 7, L: 2, s: 1 });
  const four = fitKeymapToPreset(MOSP, m127);
  const g = pianoGeometry(four);
  const key = (code) => g.keys.find((k) => k.code === code);
  assert.equal(g.wraps.length, 1);
  const [{ from, to }] = g.wraps;
  assert.equal(from.x, key("Slash").r, "off the end of the lower keyboard");
  assert.equal(to.x, key("KeyQ").l, "into the start of the upper one");
  assert.ok(from.y > key("Slash").t && to.y < key("KeyQ").b);
  assert.deepEqual(g.keys.filter((k) => k.tonic).map((k) => k.code).sort(), ["KeyP", "KeyZ"], "bottom left and top right");
  // One keyboard has nowhere to wrap to, and a deck step of its own is no wrap.
  assert.equal(pianoGeometry(normaliseKeymap({ ...four, rows: ["A", "Z"] })).wraps.length, 0);
  assert.equal(pianoGeometry(normaliseKeymap({ ...four, piano: { ...four.piano, deck: 12 } })).wraps.length, 0);
});

test("board: a click finds the key it is on — a black one over the white below it", () => {
  const box = (l, t, r, b) => ({ l, t, r, b });
  const layout = new Map([
    ["KeyZ", { x: 10, y: 30, box: box(0, 0, 20, 40), black: false }],
    ["KeyX", { x: 30, y: 30, box: box(20, 0, 40, 40), black: false }],
    ["KeyS", { x: 20, y: 10, box: box(14, 0, 26, 20), black: true }],
  ]);
  assert.equal(capAt(layout, 18, 5), "KeyS");
  assert.equal(capAt(layout, 18, 30), "KeyZ");
  assert.equal(capAt(layout, 22, 30), "KeyX");
  assert.equal(capAt(layout, 50, 30), null);
  assert.equal(capAt(shiftCaps(layout, 100), 18, 105), "KeyS", "painted lower, found lower");
  // Hex caps: the nearest centre, within six tenths of a cap.
  const hex = new Map([["KeyA", { x: 0, y: 0 }], ["KeyS", { x: 40, y: 0 }]]);
  assert.equal(capAt(hex, 15, 0), "KeyA");
  assert.equal(capAt(hex, 90, 0), null);
  assert.equal(capAt(new Map(), 0, 0), null);
});
