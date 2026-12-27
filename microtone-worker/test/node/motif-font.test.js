// The Motif fonts (item 220) as the site ships them: fonts/*.woff2, built by
// design-system/fonts/build.py from Chivo Mono and committed. These tests read
// the WOFF2 files themselves (WOFF2 is brotli, which node:zlib speaks) and pin
// what the app relies on: that Motif Grid has every character the cell painter
// writes and nothing else, at the cell widths the painter assumes; that Motif
// Notes fills a note's four cells with its three characters; that the
// transport and code faces carry the widths motif.toml asks for — so a config
// edit that was never rebuilt fails here; that every face is variable on
// weight; and that the stylesheet declares each file.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { MOTIF, MUSIC, motifCells, noteNameCells } from "../../core/fonts/motifglyphs.js";
import { pitchTablePresets, finePreset, ANCHOR_NOTE } from "../../core/tuning/pitchtables.js";
import { refreshCanvasFont } from "../../src/ui/fonts.js";
import { noteCellText, paintNoteCell, beginArgs, endArgs, NOTE_CELL_CHARS } from "../../src/ui/cellpaint.js";
import { readWoff2 as readWoff2At, cmapOf, advancesOf, weightAxis } from "../fixtures/woff2.js";

const FONTS = new URL("../../core/fonts/", import.meta.url);
const CONFIG = readFileSync(new URL("../../../design-system/fonts/motif.toml", import.meta.url), "utf8");
const LU = "黃大太夾姑仲蕤林夷南無應";
const CELL = 600;

const readWoff2 = (name) => readWoff2At(new URL(name, FONTS));

function face(name) {
  const t = readWoff2(name);
  const cmap = cmapOf(t);
  const adv = advancesOf(t);
  return { t, cmap, width: (ch) => adv[cmap.get(ch.codePointAt(0))] };
}

/** A number from motif.toml: `key = N` inside `[section]`. */
function config(section, key) {
  const body = CONFIG.split(/^\[/m).find((s) => s.startsWith(section + "]"));
  const m = body.match(new RegExp(`^${key}\\s*=\\s*([^#\\n]+)`, "m"));
  return JSON.parse(m[1].trim());
}

const ascii = [...Array(0x7f - 0x20)].map((_, i) => String.fromCharCode(0x20 + i));

// ── the tests ──

test("Motif Grid carries every character the cell painter writes, at the widths it lays out", () => {
  const g = face("motif-grid.woff2");
  for (const ch of ascii) assert.equal(g.width(ch), CELL, `U+${ch.codePointAt(0).toString(16)} is one cell`);
  for (const ch of ["·", "−"]) assert.equal(g.width(ch), CELL, `${ch} is one cell`);
  for (const [name, ch] of Object.entries(MOTIF)) {
    assert.equal(g.width(ch), motifCells(ch) * CELL, `${name} is ${motifCells(ch)} cell(s)`);
  }
  for (const [name, ch] of Object.entries(MUSIC)) assert.equal(g.width(ch), CELL, `${name} is one cell`);
  for (const ch of LU) assert.equal(g.width(ch), 2 * CELL, `${ch} is two cells`);
});

test("Motif Grid has no character it was not asked for (ASCII + · − + its symbols + the lü)", () => {
  const g = face("motif-grid.woff2");
  const wanted = new Set([...ascii, "·", "−", ...Object.values(MOTIF), ...Object.values(MUSIC), ...LU]
    .map((ch) => ch.codePointAt(0)));
  const extra = [...g.cmap.keys()].filter((cp) => !wanted.has(cp));
  assert.deepEqual(extra.map((cp) => cp.toString(16)), []);
});

// ── Motif Notes: a note's name on the grid's four cells (item 505) ──

const NAME_ACCIDENTALS = Object.values(MOTIF).filter((ch) => ch >= "\uF010" && ch <= "\uF01F");

test("Motif Notes: the letters, the digits, the two-cell accidentals and the lü, wider by motif.toml's percentage", () => {
  const f = face("motif-notes.woff2");
  const wide = 1 + config("notes", "widen") / 100;
  const letters = [..." 0123456789?ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  assert.equal(NAME_ACCIDENTALS.length, 12);
  assert.deepEqual([...f.cmap.keys()].sort((a, b) => a - b),
    [...letters, ...NAME_ACCIDENTALS, ...LU].map((ch) => ch.codePointAt(0)).sort((a, b) => a - b));
  for (const ch of letters) assert.equal(f.width(ch), Math.round(CELL * wide), `"${ch}"`);
  for (const ch of LU) assert.equal(f.width(ch), 2 * Math.round(CELL * wide), ch);
  // …which are the slots the painter lays them out in,
  for (const ch of [...letters, ...NAME_ACCIDENTALS, ...LU]) {
    assert.equal(f.width(ch), Math.round(noteNameCells(ch) * CELL), `U+${ch.codePointAt(0).toString(16)}`);
  }
  // …and a name is exactly as wide as the four cells it stands on.
  for (const acc of NAME_ACCIDENTALS) {
    assert.equal(f.width("C") + f.width(acc) + f.width("4"), NOTE_CELL_CHARS * CELL, `U+${acc.codePointAt(0).toString(16)}`);
  }
});

test("every note of every built-in notation has its name in Motif Notes, within the note cell", () => {
  const f = face("motif-notes.woff2");
  let names = 0;
  for (const p of Object.values(pitchTablePresets)) {
    const fine = finePreset(p);
    for (const off of fine?.table ?? []) {
      const { text, name } = noteCellText((fine.base ?? ANCHOR_NOTE) + off, fine, false, true);
      if (!name) continue;
      let cells = 0;
      for (const ch of text) {
        assert.ok(f.cmap.has(ch.codePointAt(0)), `${p.name}: "${text}" has U+${ch.codePointAt(0).toString(16)}`);
        cells += noteNameCells(ch);
      }
      assert.ok(cells <= NOTE_CELL_CHARS + 1e-9, `${p.name}: "${text}" is ${cells} cells`);
      names++;
    }
  }
  assert.ok(names > 300, `${names} names looked at`);
});

/** A 2D context that keeps what is written on it, and how often its font is
 *  set. A character measures 0.6 em. */
function recorder(font) {
  const drawn = [];
  let sets = 0, now = font;
  return {
    drawn, get sets() { return sets; },
    get font() { return now; }, set font(v) { now = v; sets++; },
    fillStyle: "#000000", globalAlpha: 1,
    measureText() { return { width: 0.6 * Number(/([\d.]+)px/.exec(now)[1]) }; },
    fillText(ch, x, y) { drawn.push({ ch, x, y, font: now, ink: this.fillStyle, alpha: this.globalAlpha }); },
  };
}

test("the painter puts a note's name in Motif Notes and the rest of the cell in Motif Grid, one switch a row", (t) => {
  const had = globalThis.getComputedStyle, doc = globalThis.document;
  globalThis.document = { documentElement: null };
  let weight = "400";
  globalThis.getComputedStyle = () => ({ getPropertyValue: (token) => (token === "--weight-note" ? weight : `"${token}"`) });
  refreshCanvasFont();
  t.after(() => { globalThis.getComputedStyle = had; globalThis.document = doc; refreshCanvasFont(); });
  const GRID = '700 20px "--cv-font"', NOTES = '700 20px "--note-font"';
  const pal = { note: "#111111", sentinel: "#222222", dim: "#333333", offGrid: "#444444" };
  const p12 = pitchTablePresets[120], kite = pitchTablePresets[410];
  const cell = 13; // a caller's cell, a pixel wider than the font's 12

  // On the spot: the weight and the size are the caller's, and its font is back after.
  const one = recorder(GRID);
  paintNoteCell(one, 0x5000, p12, 100, 0, cell, 20, pal);
  assert.equal(one.drawn.map((d) => d.ch).join(""), `C${MOTIF.NATURAL2}4`);
  assert.ok(one.drawn.every((d) => d.font === NOTES), "the name is Motif Notes");
  assert.equal(one.font, GRID);
  // Each character is centred in its own share of the four cells.
  let at = 100;
  for (const d of one.drawn) {
    const n = noteNameCells(d.ch);
    assert.ok(Math.abs(d.x - (at + n * (cell - 12) / 2)) < 1e-9, d.ch);
    at += n * cell;
  }
  assert.ok(Math.abs(at - (100 + 4 * cell)) < 1e-9);

  // A sentinel and an empty cell never leave the grid's face.
  const grid = recorder(GRID);
  for (const n of [0x0000, 0x0001]) paintNoteCell(grid, n, p12, 0, 0, cell, 20, pal, false, true);
  assert.equal(grid.sets, 0);

  // A row: the names wait for endArgs, which switches once and keeps their
  // inks and alphas; Kite's ticks, which are Motif Grid's, wait with them.
  const row = recorder(GRID);
  beginArgs();
  for (let i = 0; i < 8; i++) {
    row.globalAlpha = i < 4 ? 1 : 0.5;
    paintNoteCell(row, 0x5000, i % 2 ? p12 : kite, i * 100, 0, cell, 20, i ? pal : { ...pal, note: "#555555" }, false, true);
  }
  row.globalAlpha = 1;
  row.fillStyle = "#666666";
  assert.deepEqual([row.sets, row.drawn.length], [0, 0], "nothing yet");
  endArgs(row);
  const ticks = row.drawn.splice(0, 4);
  assert.deepEqual(ticks.map((d) => [d.ch, d.font, d.x]), [0, 200, 400, 600].map((x) => [MOTIF.KITE_DOT, GRID, x + (0.75 * cell - 12) / 2]));
  assert.equal(row.sets, 2, "there and back");
  assert.equal(row.drawn.length, 8 * 3);
  assert.ok(row.drawn.every((d) => d.font === NOTES));
  assert.deepEqual(row.drawn.map((d) => d.alpha), [...Array(12).fill(1), ...Array(12).fill(0.5)]);
  assert.deepEqual(row.drawn.map((d) => d.ink), [...Array(3).fill("#555555"), ...Array(21).fill("#111111")]);
  assert.deepEqual([row.font, row.fillStyle, row.globalAlpha], [GRID, "#666666", 1]);

  // --weight-note is the weight of the symbol, ticks and a legacy cell's Kite
  // note included, and of nothing else.
  weight = "550";
  refreshCanvasFont();
  const PLAIN = '20px "--cv-font"';
  for (const batched of [false, true]) {
    const w = recorder(PLAIN);
    if (batched) beginArgs();
    for (const [n, p, wide] of [[0x5000, p12, true], [0x5000, kite, true], [0x5000, kite, false], [0x0001, p12, true], [0x0000, p12, true]]) {
      paintNoteCell(w, n, p, 0, 0, cell, 20, pal, false, wide);
    }
    paintNoteCell(w, 0x5000, { ...p12, spell: ["Kick1"] }, 0, 0, cell, 20, pal, false, true);
    if (batched) endArgs(w);
    const fonts = (font) => w.drawn.filter((d) => d.font === font).map((d) => d.ch).join("");
    assert.equal(fonts('550 20px "--note-font"'), `C${MOTIF.NATURAL2}4`.repeat(2), "the names");
    assert.equal(fonts('550 20px "--cv-font"'), `${MOTIF.KITE_DOT}${MOTIF.KITE_DOT}C-4`, "Kite's marks");
    assert.equal(fonts(PLAIN), `${MOTIF.KEY_OFF}····`, "a sentinel and an empty cell as they were");
    assert.equal(fonts('20px "--transport-font"'), "Kick1", "a drum name as it was");
    assert.equal(w.font, PLAIN);
  }
});

test("Motif Transport is ASCII, every glyph and its cell as narrow as motif.toml says", () => {
  const tr = face("motif-transport.woff2");
  const cell = Math.round(CELL * (1 - config("transport", "narrow") / 100));
  assert.deepEqual([...tr.cmap.keys()].sort((a, b) => a - b), ascii.map((c) => c.charCodeAt(0)));
  for (const ch of ascii) assert.equal(tr.width(ch), cell, `"${ch}"`);
});

// Narrow arguments (Settings → User interface, item 412) draw Motif Transport
// at its own proportions, a glyph centred on each slot ARG_NARROW of a grid
// cell wide (cellpaint.js paintArgs): the slots may be narrower than
// Transport's cell — the gaps between digits shrink, the glyphs do not.
test("narrow arguments: a slot narrower than a grid character (edit.js ARG_NARROW)", async () => {
  const { ARG_NARROW } = await import("../../src/ui/edit.js");
  assert.equal(face("motif-transport.woff2").width("0"), Math.round(CELL * (1 - config("transport", "narrow") / 100)));
  assert.ok(ARG_NARROW > 0 && ARG_NARROW < 1, String(ARG_NARROW));
});

test("Motif Code: i I l narrow, M m W w wide, digits and punctuation on the cell — the italic too", () => {
  const narrow = Math.round(CELL * config("code", "narrow_factor"));
  const wide = Math.round(CELL * config("code", "wide_factor"));
  const roman = face("motif-code.woff2");
  const italic = face("motif-code-italic.woff2");
  for (const f of [roman, italic]) {
    for (const ch of "iIlíĺı") assert.equal(f.width(ch), narrow, `${ch} narrow`);
    for (const ch of "MmWwŵŴ") assert.equal(f.width(ch), wide, `${ch} wide`);
    for (const ch of "0123456789 .,;:()[]{}<>+-*/=_#$%&!?'\"`|\\~^@aeoxzAEOXZ") {
      assert.equal(f.width(ch), CELL, `"${ch}" on the cell`);
    }
    assert.equal(f.width(MUSIC.SHARP), CELL);
    assert.equal(f.width(LU[0]), 2 * CELL);
    assert.equal(f.width("—"), config("code", "emdash_advance"), "the em dash's wider cell");
  }
  // The editor lays its textarea over a highlighted <pre> whose tokens may be
  // italic: a character must measure the same in both.
  for (const [cp, gid] of roman.cmap) {
    if (!italic.cmap.has(cp) || cp < 0x20) continue;
    const ch = String.fromCodePoint(cp);
    assert.equal(italic.width(ch), roman.width(ch), `U+${cp.toString(16)} (gid ${gid}) roman = italic`);
  }
});

test("Motif Mono is Motif Code with every letter on the cell: the same characters, strictly monospaced", () => {
  const mono = face("motif-mono.woff2");
  const code = face("motif-code.woff2");
  assert.deepEqual([...mono.cmap.keys()].sort((a, b) => a - b), [...code.cmap.keys()].sort((a, b) => a - b));
  for (const cp of mono.cmap.keys()) {
    const ch = String.fromCodePoint(cp);
    const w = mono.width(ch);
    // Zero-width controls and marks, one cell, or two for an ideograph.
    assert.ok(w === 0 || w === CELL || (w === 2 * CELL && LU.includes(ch)), `U+${cp.toString(16)} is ${w}`);
  }
  for (const ch of "iIlMmWw0O") assert.equal(mono.width(ch), CELL, `${ch} on the cell`);
});

test("every Motif face is variable on weight, Thin to Black", () => {
  for (const name of ["motif-grid.woff2", "motif-notes.woff2", "motif-transport.woff2", "motif-code.woff2", "motif-code-italic.woff2",
    "motif-mono.woff2"]) {
    assert.deepEqual(weightAxis(readWoff2(name)), [100, 500, 900], name);
  }
});

test("the stylesheet declares each face, and the licence travels with them", () => {
  const css = readFileSync(new URL("../../css/microtone.css", import.meta.url), "utf8");
  for (const [family, file, style] of [["Motif Grid", "motif-grid", "normal"],
    ["Motif Notes", "motif-notes", "normal"], ["Motif Transport", "motif-transport", "normal"],
    ["Motif Code", "motif-code", "normal"], ["Motif Code", "motif-code-italic", "italic"],
    ["Motif Mono", "motif-mono", "normal"]]) {
    const rule = css.match(new RegExp(`@font-face\\s*{[^}]*font-family:\\s*"${family}";[^}]*${file}\\.woff2[^}]*}`));
    assert.ok(rule, `${file}.woff2 declared as "${family}"`);
    assert.match(rule[0], new RegExp(`font-style:\\s*${style}`));
    assert.match(rule[0], /font-weight:\s*100 900/);
  }
  assert.match(css, /--cv-font:\s*"Motif Grid"/, "the grids draw in Motif Grid");
  assert.match(css, /--note-font:\s*"Motif Notes", "Motif Grid"/, "a note's name is Motif Notes, the odd character Grid's");
  assert.match(css, /--mono-font:\s*"Motif Mono"/, "values and readouts are Motif Mono");
  const ofl = readFileSync(new URL("OFL.txt", FONTS), "utf8");
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(ofl, /Chivo Project Authors/);
  assert.match(ofl, /Tamcy/);
});

test("Chivo Mono and Roboto Mono are retired: no page of either app asks for them", () => {
  const files = [
    "../../css/microtone.css", "../../docs.html", "../../index.html", "../../player.html",
    "../../../microtone-touch-worker/css/touch.css", "../../../microtone-touch-worker/index.html",
  ];
  for (const f of files) {
    const text = readFileSync(new URL(f, import.meta.url), "utf8");
    // A family named in a stack, or fetched from Google Fonts (the comments
    // may still say what Motif was made from).
    assert.doesNotMatch(text, /["'](Chivo|Roboto) Mono["']|family=(Chivo|Roboto)\+Mono/, f);
  }
});

test("Microtone Touch spells its notes in Motif Grid, from the shared fonts", () => {
  const css = readFileSync(new URL("../../../microtone-touch-worker/css/touch.css", import.meta.url), "utf8");
  assert.match(css, /@font-face\s*{[^}]*font-family:\s*"Motif Grid";[^}]*url\("\.\.\/core\/fonts\/motif-grid\.woff2"\)/);
  assert.match(css, /--note-font:\s*"Motif Grid"/);
});
