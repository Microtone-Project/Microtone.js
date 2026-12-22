// The stacked piano and the moment-of-symmetry tunings: every key of the board
// sounds what is written on it, every note of a tuning has a key, and a sketch
// in a MOS comes back from its file — and opens in the tracker — in that MOS.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  BOARDS, PIANO, MAX_BLACK, pianoScale, fitBoard, pianoBoard, pianoKeys, pianoHit,
} from "../../src/piano.js";
import { LAYOUTS, fitLayout, layoutSteps, layoutWorks, keyDegree } from "../../src/lattice.js";
import {
  newSketch, normaliseSketch, setSketchTuning, tuningOf, mosTuning, sketchToFile, sketchFromFile, sketchToTaud,
  sketchDigest, MOS_TUNING, TUNINGS,
} from "../../src/sketch.js";
import { mosPatterns, mosModes, mosName, normaliseMos, MOS_RATIOS, EQUAVES } from "../../core/tuning/mos.js";
import { pitchTablePresets, noteForDegree, nearestDegreeIndex } from "../../core/tuning/pitchtables.js";
import { parseSketch, writeSketch, sketchFileToTaud } from "../../core/sketch/mtsk.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { buildBank } from "../../core/sketch/pack.js";
import { noteClass, noteLabel } from "../../src/notes.js";

const bank = buildBank();
const presetOf = (id) => tuningOf({ tuning: id }).preset;
const octaveMos = (a, b, L, s, mode = 0) => ({ a, b, L, s, mode, equave: "octave" });
/** A phone upright, a small one, one on its side, a tablet, a fold's half. */
const SCREENS = [[390, 330], [360, 240], [420, 300], [1000, 420], [820, 372]];

/** Every MOS the builder can make, one mode each (the modes only respell). */
function* everyMos() {
  for (const { a, b } of mosPatterns()) {
    for (const [L, s] of MOS_RATIOS) {
      for (const equave of EQUAVES) yield normaliseMos({ a, b, L, s, mode: (a * L + b) % mosModes(a, b).length, equave });
    }
  }
}

// ── the scale on the keys ────────────────────────────────────────────────────

test("piano: it is offered beside the hexagonal boards, and falls back like them", () => {
  assert.deepEqual(BOARDS.map((b) => b.id), [...LAYOUTS.map((l) => l.id), PIANO]);
  for (const l of LAYOUTS) {
    const p = presetOf("19");
    assert.equal(fitBoard(l.id, p), fitLayout(l.id, p.table.length, p.interval), l.id);
  }
  // Where a tuning names too few notes plainly, or crowds too many between two.
  const without = TUNINGS.filter((t) => fitBoard(PIANO, presetOf(t.id)) !== PIANO).map((t) => t.id);
  assert.deepEqual(without, ["4", "6", "13", "18", "36", "41", "43", "53"]);
  for (const id of without) assert.equal(fitBoard(PIANO, presetOf(id)), "step", id);
  assert.equal(pianoScale(null), null);
});

test("piano: 12-TET is the piano everyone knows", () => {
  const p = presetOf("12"), scale = pianoScale(p);
  assert.deepEqual(scale, { whites: [0, 2, 4, 5, 7, 9, 11], gaps: [2, 2, 1, 2, 2, 2, 1], n: 12 });
  const board = pianoBoard(scale, 390, 330, 30);
  assert.equal(board.cols, 8, "an octave across a phone, C to C");
  assert.equal(board.decks, 3);
  assert.equal(board.group, 1);
  const name = (k) => noteLabel(noteForDegree(3, k.degree, p), p);
  const keys = pianoKeys(scale, board, 330);
  const deck = (d, black) => keys.filter((k) => k.black === black && Math.abs(k.y - (330 - (d + 1) * board.h)) < 0.01)
    .sort((a, b) => a.x - b.x).map(name).join(" ");
  assert.equal(deck(0, false), "C3 D3 E3 F3 G3 A3 B3 C4");
  assert.equal(deck(1, false), "C4 D4 E4 F4 G4 A4 B4 C5", "the next keyboard up, an octave higher");
  const sharp = noteClass(noteForDegree(4, 1, p), p).slice(1);
  assert.equal(deck(0, true), ["C", "D", "F", "G", "A"].map((l) => `${l}${sharp}3`).join(" "));
});

test("piano: every MOS the builder makes has one, its scale on the white keys", () => {
  for (const mos of everyMos()) {
    const { preset, name } = mosTuning(mos);
    const scale = pianoScale(preset);
    assert.ok(scale, name);
    assert.equal(scale.whites.length, mos.a + mos.b, name);
    assert.ok(scale.gaps.every((g) => g === mos.L || g === mos.s), `${name}: ${scale.gaps}`);
    assert.ok(Math.max(...scale.gaps) - 1 <= MAX_BLACK, name);
    assert.equal(fitBoard(PIANO, preset), PIANO, name);
  }
});

// ── the board ────────────────────────────────────────────────────────────────

test("piano: a touch in the middle of a key plays that key, on every board", () => {
  const presets = [...TUNINGS.map((t) => presetOf(t.id)), ...[...everyMos()].map((m) => mosTuning(m).preset)];
  for (const preset of presets) {
    const scale = pianoScale(preset);
    if (!scale) continue;
    for (const [w, h] of SCREENS) {
      const board = pianoBoard(scale, w, h, 30);
      for (const k of pianoKeys(scale, board, h)) {
        const x = Math.min(k.x + k.w / 2, w - 0.5); // the last black key shows by half
        const y = k.black ? k.y + k.h / 2 : k.y + (board.bh + board.h) / 2;
        const got = pianoHit(scale, board, h, x, y);
        assert.equal(got, k.degree, `${preset.name} ${w}×${h} (${x}, ${y})`);
      }
    }
  }
});

test("piano: every note of a tuning is on the board, wherever the octave buttons stand", () => {
  const presets = [...TUNINGS.map((t) => presetOf(t.id)), ...[...everyMos()].map((m) => mosTuning(m).preset)];
  for (const preset of presets) {
    const scale = pianoScale(preset);
    if (!scale) continue;
    for (const [w, h] of SCREENS) {
      const board = pianoBoard(scale, w, h, 30);
      assert.ok(board.group <= board.decks, `${preset.name} ${w}×${h}: a period of ${board.group} in ${board.decks}`);
      const have = new Set(pianoKeys(scale, board, h).map((k) => k.degree));
      const missing = [];
      for (let d = 0; d < scale.n; d++) if (!have.has(d)) missing.push(d);
      assert.deepEqual(missing, [], `${preset.name} ${w}×${h}`);
    }
  }
});

test("piano: whole keys fill the board, and a split key's pieces rise with the pitch", () => {
  for (const id of ["5", "12", "19", "31", "bp"]) {
    const scale = pianoScale(presetOf(id));
    const board = pianoBoard(scale, 390, 330, 30);
    const keys = pianoKeys(scale, board, 330);
    const white = keys.filter((k) => !k.black);
    assert.equal(Math.min(...white.map((k) => k.x)), 0);
    assert.ok(Math.abs(Math.max(...white.map((k) => k.x + k.w)) - (board.over ? 390 - board.bw / 2 : 390)) < 1e-6, id);
    assert.ok(Math.abs(Math.min(...white.map((k) => k.y))) < 1e-6 && Math.abs(Math.max(...white.map((k) => k.y + k.h)) - 330) < 1e-6, id);
    const blacks = keys.filter((k) => k.black);
    for (const k of blacks) {
      assert.ok(k.h >= 0.5 * board.w, `${id}: ${k.h} px of a ${board.w} px key`);
      const over = blacks.find((o) => o.x === k.x && Math.abs(o.y + o.h - k.y) < 1e-6 && Math.abs(k.y + k.h - (o.y + 2 * o.h)) < 1e-6
        && o.degree - k.degree === 1);
      const top = keys.some((o) => !o.black && Math.abs(o.y - k.y) < 1e-6);
      assert.ok(over || top, `${id}: above ${k.degree} is ${k.degree + 1}, or the keyboard's back`);
    }
  }
});

test("piano: each keyboard is a period above the one below, or carries it on", () => {
  const starts = (preset, w, h) => {
    const scale = pianoScale(preset), board = pianoBoard(scale, w, h, 30);
    return { board, at: Array.from({ length: board.decks }, (_, d) => pianoHit(scale, board, h, 1, h - d * board.h - 2)) };
  };
  assert.deepEqual(starts(presetOf("31"), 390, 330).at, [0, 31]);
  assert.deepEqual(starts(presetOf("bp"), 390, 330).at, [0, 13, 26], "a tritave");
  // Nineteen white keys: a phone shows them on three keyboards, a tablet on one.
  const m = mosTuning(octaveMos(12, 7, 2, 1, 1)).preset;
  const phone = starts(m, 390, 330);
  assert.equal(phone.board.group, 3);
  assert.deepEqual(phone.at, [0, 13, 27], "C, F and B demiflat: the scale's first, ninth and seventeenth notes");
  assert.deepEqual(phone.at.map((d) => m.sym[d]), [" C-", " F-", " Bp"]);
  const tablet = starts(m, 1000, 420);
  assert.equal(tablet.board.group, 1);
  assert.deepEqual(tablet.at, tablet.at.map((_, d) => d * 31));
});

test("lattice: the hexagonal boards take a MOS too, or fall back to the degree run", () => {
  for (const mos of [octaveMos(5, 3, 2, 1), octaveMos(12, 7, 2, 1), octaveMos(4, 3, 3, 1), { ...octaveMos(4, 5, 2, 1), equave: "tritave" },
    { ...octaveMos(1, 3, 5, 1), equave: "fifth" }]) {
    const { preset: p, name } = mosTuning(mos);
    for (const { id } of LAYOUTS) {
      const steps = layoutSteps(fitBoard(id, p), p.table.length, p.interval);
      if (fitBoard(id, p) !== "step") assert.ok(layoutWorks(steps), `${name} ${id}`);
      const n = p.table.length, seen = new Set();
      for (let q = -n; q <= n; q++) for (let r = -n; r <= n; r++) seen.add(((keyDegree(q, r, steps) % n) + n) % n);
      assert.equal(seen.size, n, `${name} ${id}`);
    }
  }
});

test("piano: 12L 7s is 31-TET by name, with its own nineteen notes on the white keys", () => {
  const m = mosTuning(octaveMos(12, 7, 2, 1, 1)).preset, p31 = presetOf("31");
  assert.deepEqual(m.sym, p31.sym);
  assert.equal(pianoScale(m).whites.length, 19);
  assert.equal(pianoScale(p31).whites.length, 7);
  assert.ok(pianoScale(m).gaps.every((g) => g <= 2), "so no black key is split");
});

// ── a sketch in a MOS ────────────────────────────────────────────────────────

/** A sketch in `mos` with every degree of its middle period written down. */
function mosSketch(mos) {
  const s = newSketch();
  setSketchTuning(s, mos);
  const { preset } = tuningOf(s);
  preset.table.slice(0, 64).forEach((_, d) => { s.sections[0].cells[0][d] = { n: noteForDegree(4, d, preset) }; });
  return s;
}

test("sketch: a MOS is its tuning only while it is, and junk is no MOS", () => {
  const plain = newSketch(), digest = sketchDigest(plain);
  setSketchTuning(plain, octaveMos(5, 3, 2, 1));
  assert.equal(plain.tuning, MOS_TUNING);
  assert.equal(tuningOf(plain).name, "5L 3s 2:1 mode 1, 13-EDO");
  assert.deepEqual([tuningOf(plain).baseNote, tuningOf(plain).freq], [0x5c00, 440], "at concert pitch");
  assert.equal(JSON.stringify(normaliseSketch(JSON.parse(JSON.stringify(plain)))), JSON.stringify(plain), "as stored, so as saved");
  setSketchTuning(plain, "12");
  assert.equal(sketchDigest(plain), digest, "and leaves nothing behind");
  for (const mos of [undefined, null, "5L 3s", { a: 99, b: 3, L: 2, s: 1, mode: 0, equave: "octave" }, { a: 5, b: 3 }]) {
    const s = normaliseSketch({ ...newSketch(), tuning: "mos", mos });
    assert.equal(s.tuning, "12", JSON.stringify(mos));
    assert.ok(!("mos" in s));
  }
  assert.ok(!("mos" in normaliseSketch({ ...newSketch(), tuning: "19", mos: octaveMos(5, 3, 2, 1) })));
});

test("sketch: a MOS travels in the .mtsk as its notation, and comes back as itself", () => {
  for (const mos of [octaveMos(5, 3, 2, 1, 3), octaveMos(12, 7, 5, 3), octaveMos(5, 2, 3, 1, 1),
    { ...octaveMos(6, 3, 2, 1), equave: "tritave" }, { ...octaveMos(2, 3, 3, 1), equave: "fifth" }]) {
    const s = mosSketch(mos);
    const file = parseSketch(sketchToFile(s, bank));
    assert.equal(file.notation, 65535, "custom notation, slot 0");
    assert.deepEqual(sketchFromFile(sketchToFile(s, bank), bank), s, mosName(mos));
    // A notation that only CALLS itself one is not: its degrees decide.
    const other = parseSketch(sketchToFile(mosSketch(octaveMos(5, 3, 4, 1)), bank)).nota;
    const forged = Uint8Array.from(file.nota);
    forged[forged.length - 4] ^= 0x10;
    assert.equal(sketchFromFile(writeSketch({ ...file, nota: forged }), bank).tuning, "12");
    assert.notDeepEqual(sketchFromFile(writeSketch({ ...file, nota: other }), bank).mos, s.mos);
    assert.equal(sketchFromFile(writeSketch({ ...file, nota: null }), bank).tuning, "12", "nor one whose notation is gone");
  }
});

test("tracker: a sketch in a MOS opens in that notation, every note on its grid", async () => {
  const { Document } = await import("../../../microtone-worker/src/doc/document.js");
  const { presetForNotation, finePreset } = await import("../../core/tuning/pitchtables.js");
  for (const mos of [octaveMos(5, 3, 2, 1), octaveMos(12, 7, 5, 3), { ...octaveMos(4, 5, 3, 2), equave: "tritave" },
    { ...octaveMos(1, 3, 5, 1), equave: "fifth" }]) {
    const s = mosSketch(mos);
    const sent = sketchFileToTaud(sketchToFile(s, bank));
    assert.deepEqual(sent, sketchToTaud(s, bank), "the tracker opens exactly what the phone played");
    const doc = new Document(parseTaud(sent));
    doc.upgradeToWideCells();
    const notation = doc.meta.songMeta[0].notation;
    assert.equal(notation, 65535);
    const preset = presetForNotation(notation, doc);
    assert.equal(preset.name, mosName(mos));
    const fine = finePreset(preset);
    const song = doc.songs[0];
    const n = Math.min(64, fine.table.length);
    for (let d = 0; d < n; d++) {
      const note = song.patterns[0][d].note;
      assert.equal(nearestDegreeIndex(note, fine).index, d, `${preset.name} degree ${d}`);
      assert.equal(note, noteForDegree(4, d, fine), `${preset.name} degree ${d}: on the 65536-TET grid`);
    }
  }
});

test("sketch: notes move to the nearest step of the new tuning, a MOS or not", () => {
  // What app.js's setTuning does to a cell, both ways.
  const to = mosTuning(octaveMos(5, 3, 2, 1)).preset;
  const move = (n, p) => { const { index, period } = nearestDegreeIndex(n, p); return noteForDegree(4 + period, index, p); };
  const g = noteForDegree(4, 7, pitchTablePresets[120]);
  assert.equal(move(g, to), noteForDegree(4, 8, to), "12-TET's fifth is thirteen's eighth step");
  assert.equal(move(move(g, to), pitchTablePresets[120]), g);
});
