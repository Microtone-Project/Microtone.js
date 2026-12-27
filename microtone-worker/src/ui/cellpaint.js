// Tracker-cell painter: the note, volume, panning and effect cells of the
// Timeline, the Patterns view, the chord and notation makers and the keymap.
// Every mark is a character of the Motif Grid font (--cv-font; built by
// design-system/fonts): the letters and digits, and the accidentals, Kite
// ticks, slide marks, sentinels and the twelve lü drawn to sit with them. A
// note's NAME is in Motif Notes (--note-font), the same signs drawn wider:
// it is three characters on four cells, so it has the room. The caller sets
// ctx.font to the grid's through fonts.js canvasFont() and textBaseline
// "middle"; this module only chooses characters and the cells they go in.
//
// The 4-cell note cell (a name's own widths: motifglyphs.js noteNameCells):
//
//   [ letter ][ accidental ][ octave ]        normal presets, Motif Notes
//   [  lü, twice the octave's  ][ octave ]    Shi'er lü, Motif Notes
//   [tick][letter][accidental][octave]        Kite notation (one-cell accidental)
//   [ sentinel, all 4 cells    ]              key-off / cut / fade / fast fade
//   [ IntH ] / [ hex4 ]                       interrupts / raw mode & no-preset
//   [%][ period, 3 hex digits ]               Amiga periods (notation 2)
//   [ name, up to 5 chars ]                   a spelled degree (a drum kit's
//                                             "Kick1"), in Motif Transport and
//                                             over the prefix too when wide
//
// A format-3 (wide) cell opens with a PITCH PREFIX ¾ of a cell wide: blank,
// except where the column shows raw hex — then it holds the octave digit of the
// 65536-TET pitch in Motif Transport, and the four cells the pitch within the
// octave: $50000 reads [5][0000] — or the note is Kite's, whose tick moves
// into the prefix so its accidental gets the two cells every other notation's
// has:
//
//   (tick)[ letter ][ accidental ][ octave ]   Kite notation, wide cell

import { resolveNoteSymbol, isPeriodPreset, amigaPeriodOf, onAmigaPeriod, SPELL_CHARS } from "../../core/tuning/pitchtables.js";
import { hex2, hex4, fxArgFields, fxOpChar } from "./notenames.js";
import { volPanOp, volPanArg, NOTE_PREFIX_CHARS } from "./edit.js";
import { canvasNoteFont, canvasNoteMarkFont, canvasTransportFont, noteWeight } from "./fonts.js";
import { wideNotePitch } from "../../core/engine/state.js";
import { MOTIF, MUSIC, motifCells, noteNameCells } from "../../core/fonts/motifglyphs.js";

export const NOTE_CELL_CHARS = 4;

const SENTINEL = [null, MOTIF.KEY_OFF, MOTIF.NOTE_CUT, MOTIF.FADE, MOTIF.FAST_FADE];

// pitchtables.js's accidental codes. A two-cell slot takes the two-cell
// glyph (Motif Grid has one for the triple and quadruple sharps too, which
// Unicode lacks, and for the tracker's natural dash).
const ACC_WIDE = {
  "#": MOTIF.SHARP2, b: MOTIF.FLAT2, x: MOTIF.DOUBLE_SHARP2, B: MOTIF.DOUBLE_FLAT2,
  T: MOTIF.TRIPLE_FLAT2, t: MOTIF.HALF_SHARP2, p: MOTIF.REVERSED_FLAT2,
  3: MOTIF.TRIPLE_SHARP2, 4: MOTIF.QUADRUPLE_SHARP2, "-": MOTIF.NATURAL2,
  s: MOTIF.SESQUI_SHARP2, f: MOTIF.SESQUI_FLAT2,
};
const ACC_ONE = {
  "#": MUSIC.SHARP, b: MUSIC.FLAT, x: MUSIC.DOUBLE_SHARP, B: MUSIC.DOUBLE_FLAT,
  T: MUSIC.TRIPLE_FLAT, t: MUSIC.HALF_SHARP, p: MUSIC.REVERSED_FLAT, "-": "-",
  s: MUSIC.SESQUI_SHARP, f: MUSIC.SESQUI_FLAT,
};
const TICK = {
  u: MOTIF.KITE_UP, d: MOTIF.KITE_DOWN, U: MOTIF.KITE_UP2, D: MOTIF.KITE_DOWN2, ".": MOTIF.KITE_DOT,
};

// The font's own cell at each ctx.font (0.6 em), so a glyph can be centred
// in a caller's cell when that is a pixel or so wider (CHAR_W 7.9 against
// 7.8 at 13 px; the chord maker's 9).
const fontCell = new Map();

function cellOf(ctx) {
  let w = fontCell.get(ctx.font);
  if (w === undefined) {
    w = ctx.measureText("0").width;
    fontCell.set(ctx.font, w);
  }
  return w;
}

/** Draw `s` (which is `cells` cells wide) centred in `cells` caller cells at x. */
function put(ctx, s, x, midY, charW, cells = 1) {
  ctx.fillText(s, x + (cells * (charW - cellOf(ctx))) / 2, midY);
}

/**
 * Flat single-ink palette — every glyph part in one colour. Used for the
 * pattern-ditto ghost cells, which must read as "not really here". Covers the
 * note cell and the effect cell, so one object serves both painters.
 */
export function monoPalette(colour) {
  return {
    note: colour, sentinel: colour, dim: colour, offGrid: colour,
    op: colour, a1: colour, a2: colour, a3: colour, ext: colour,
  };
}

/**
 * The note cell as text — the one spelling both the canvas grids and the DOM
 * readouts use (components/noteglyph.js): in Motif Notes where `name` is set,
 * a note's name of letter (or lü), accidental and octave; in Motif Transport
 * where `spelled` is; else in Motif Grid. `ink` names the palette entry it
 * is drawn in: "note", "offGrid" (taut's yellow for a pitch off the
 * preset's grid), "sentinel" or "dim"; `faint` is the empty cell's 40%.
 * rawMode forces hex4 for playable notes (the taut rawNoteView toggle).
 */
export function noteCellText(note, preset, rawMode = false, wide = false) {
  // Five raw digits typed into a wide cell pass through pitches below $20 on
  // their way (5, 50, 500, 5000, 50000): mid-entry, that is a number being
  // written, not a sentinel.
  if (wide && note < 0x20 && note !== Math.floor(note)) {
    const p = wideNotePitch(note);
    return { text: hex4(p & 0xffff), octave: (p >>> 16).toString(16).toUpperCase(), ink: "note" };
  }
  if (note === 0x0000) return { text: "····", ink: "dim", faint: true };
  if (note >= 0x0001 && note <= 0x0004) return { text: SENTINEL[note], ink: "sentinel" };
  if (note >= 0x0005 && note <= 0x000f) return { text: "rsvd", ink: "dim" };
  // taut notation: IntH, H = hex 0..F
  if (note >= 0x0010 && note <= 0x001f) {
    return { text: "Int" + (note - 0x0010).toString(16).toUpperCase(), ink: "sentinel" };
  }
  // Amiga periods (item 359): the period that sounds the note, %HHH — in the
  // off-grid ink when the note falls between two whole periods (a vibrato's
  // pitch, an octave step from an odd one), and as its plain word, dimmed,
  // where no three-digit period reaches.
  if (!rawMode && isPeriodPreset(preset)) {
    const p = amigaPeriodOf(note);
    if (p !== null) {
      return { text: "%" + p.toString(16).toUpperCase().padStart(3, "0"), ink: onAmigaPeriod(note) ? "note" : "offGrid" };
    }
  }
  const symb = rawMode ? null : resolveNoteSymbol(note, preset);
  if (symb === null) {
    const ink = rawMode ? "note" : "dim";
    if (!wide) return { text: hex4(Math.round(note) & 0xffff), ink };
    // 65536-TET: the octave digit goes in the prefix, the rest in the cells.
    const p = wideNotePitch(note);
    return { text: hex4(p & 0xffff), octave: (p >>> 16).toString(16).toUpperCase(), ink };
  }
  const ink = symb.offGrid ? "offGrid" : "note";
  // A spelled degree (item 374: a drum kit's "Kick1") is plain text across the
  // whole note column, in Motif Transport — five of its cells fit the wide
  // column's prefix and four cells.
  if (symb.spelled !== undefined) return { text: symb.spelled.slice(0, SPELL_CHARS), ink, spelled: true };
  if (symb.cjk) return { text: symb.cjk + symb.octave, ink, name: true };
  // A wide cell has the prefix to spare: the tick goes there (item 341) and
  // the accidental takes two cells, as it does in every other notation.
  if (wide && symb.tick !== " ") {
    return {
      text: symb.letter + (ACC_WIDE[symb.acc] ?? MOTIF.NATURAL2) + symb.octave,
      tick: TICK[symb.tick] ?? null, ink, name: true,
    };
  }
  // Four characters on the four cells: the grid's own.
  if (symb.tick !== " ") {
    return { text: (TICK[symb.tick] ?? " ") + symb.letter + (ACC_ONE[symb.acc] ?? symb.acc) + symb.octave, ink, glyphs: true };
  }
  return { text: symb.letter + (ACC_WIDE[symb.acc] ?? MOTIF.NATURAL2) + symb.octave, ink, name: true };
}

/**
 * Paint the 4-char note cell at (x, y).
 * palette: {note, sentinel, dim, offGrid} — off-grid ("out of tune") notes
 * paint in palette.offGrid (taut's yellow).
 */
export function paintNoteCell(ctx, note, preset, x, y, charW, rowH, palette, rawMode = false, wide = false) {
  const midY = y + rowH / 2;
  const { text, ink, faint, glyphs, name, octave, tick, spelled } = noteCellText(note, preset, rawMode, wide);
  ctx.fillStyle = palette[ink];
  if (spelled) {
    paintSpelled(ctx, text, x, midY, charW, wide ? NOTE_PREFIX_CHARS + NOTE_CELL_CHARS : NOTE_CELL_CHARS);
    return;
  }
  if (wide) {
    // The prefix: the octave digit of a raw pitch, or a Kite note's tick
    // (a Motif Grid glyph, centred in the ¾ cell), else nothing at all — not
    // even the empty cell's dots, which belong to the four cells after it.
    if (octave !== undefined) paintPrefix(ctx, octave, x, midY, charW);
    else if (tick) paintSymbol(ctx, tick, x - ((1 - NOTE_PREFIX_CHARS) * charW) / 2, midY, charW, true);
    x += NOTE_PREFIX_CHARS * charW;
  }
  if (name || glyphs) {
    paintSymbol(ctx, text, x, midY, charW, !name);
    return;
  }
  if (faint) ctx.globalAlpha = 0.4;
  if (ink === "sentinel" && text.length === 1) {
    put(ctx, text, x, midY, charW, motifCells(text));
  } else {
    ctx.fillText(text, x, midY);
  }
  if (faint) ctx.globalAlpha = 1;
}

/** The font of a note's symbol at the size of a ctx.font: Motif Notes, or
 *  Motif Grid for the `marks` that are its own; at --weight-note, unless the
 *  ctx.font states a weight. */
function symbolFontOf(font, marks) {
  const [, style, px] = /^(.*?)([\d.]+)px/.exec(font) ?? ["", "", "13"];
  const weight = style.trim() || noteWeight();
  if (!marks) return canvasNoteFont(px, weight);
  return style || weight === "400" ? font : canvasNoteMarkFont(px, weight);
}

/** A note's symbol from x, or the part of it that is in one face: its name, in
 *  Motif Notes, or a Kite note's `marks`, in Motif Grid (the tick, or all four
 *  characters of a legacy cell). Glyph by glyph, each centred in its own cells,
 *  so a caller's cell a pixel wider than the font's keeps every glyph in its
 *  slot. Inside beginArgs()…endArgs() it is queued, as the narrow digits are
 *  and for their reason: one change of ctx.font a row, not one a note. */
function paintSymbol(ctx, text, x, midY, charW, marks) {
  const slack = (charW - cellOf(ctx)) / 2; // a caller's cell against the font's
  const cells = marks ? motifCells : noteNameCells;
  const font = argBatching ? "" : ctx.font;
  if (!argBatching) ctx.font = symbolFontOf(font, marks);
  let cx = x;
  for (const ch of text) {
    const n = cells(ch);
    const at = cx + n * slack;
    if (argBatching) {
      nText[nn] = ch; nX[nn] = at; nY[nn] = midY; nInk[nn] = ctx.fillStyle; nAlpha[nn] = ctx.globalAlpha;
      nMark[nn] = marks;
      if (marks) marksQueued++;
      nn++;
    } else ctx.fillText(ch, at, midY);
    cx += n * charW;
  }
  if (!argBatching) ctx.font = font;
}

/** A spelled note in Motif Transport from x, left-aligned in `cells` caller
 *  cells, squeezed only when it would not fit (a narrow cell's four). */
function paintSpelled(ctx, text, x, midY, charW, cells) {
  const font = ctx.font;
  ctx.font = canvasTransportFont(parseFloat(font) || 13);
  const room = cells * charW;
  if (ctx.measureText(text).width <= room) ctx.fillText(text, x, midY);
  else ctx.fillText(text, x, midY, room);
  ctx.font = font;
}

/** One character in Motif Transport, centred in the ¾-cell pitch prefix at x:
 *  a raw pitch's octave digit, or an effect's command letter in the narrow
 *  Timeline cell (item 330). */
function paintPrefix(ctx, s, x, midY, charW) {
  const font = ctx.font;
  ctx.font = canvasTransportFont(parseFloat(font) || 13);
  const w = ctx.measureText(s).width;
  ctx.fillText(s, x + (NOTE_PREFIX_CHARS * charW - w) / 2, midY);
  ctx.font = font;
}

// Narrow arguments' digits are Motif Transport against a Motif Grid cell, and a
// canvas pays for every change of ctx.font (the string is parsed, the face
// looked up) — eight switches a cell, with a measureText after each, made a
// narrow-arguments grid several times dearer to paint than a plain one. So a
// caller that paints a whole ROW brackets it with beginArgs() / endArgs(ctx):
// paintArgs only QUEUES its digits (their slot, ink and alpha) and endArgs
// draws them all in ONE switch to the transport face. The digits and the grid's
// glyphs never share a pixel, so the order they reach the canvas in is
// immaterial; a caller that does not bracket gets each call drawn on the spot,
// as before. The notes' symbols (Motif Notes, and Motif Grid for Kite's marks)
// are queued the same way.
let argBatching = false;
let qn = 0;
const qText = [], qX = [], qSlot = [], qY = [], qInk = [], qAlpha = [];
let nn = 0, marksQueued = 0;
const nText = [], nX = [], nY = [], nInk = [], nAlpha = [], nMark = [];
// Where the canvas has letterSpacing, a run of digits of one ink is ONE
// fillText, spaced out to its slots (a digit's own advance + the gap).
const hasLetterSpacing = typeof CanvasRenderingContext2D !== "undefined"
  && "letterSpacing" in CanvasRenderingContext2D.prototype;

/** Start queueing narrow digits and notes' symbols (drops anything left
 *  unflushed). */
export function beginArgs() { argBatching = true; qn = 0; nn = 0; marksQueued = 0; }

/** Draw what was queued, each face in one go, and go back to painting at once.
 *  The context's font, fill and alpha are left as they were. */
export function endArgs(ctx) {
  argBatching = false;
  if (nn !== 0) flushSymbols(ctx);
  if (qn === 0) return;
  const font = ctx.font, fill = ctx.fillStyle, alpha = ctx.globalAlpha;
  ctx.font = canvasTransportFont(parseFloat(font) || 13);
  // Transport is monospaced: every glyph's cell is this wide, centred on its slot
  const cell = ctx.measureText("0").width;
  let ink = null, a = alpha, spacing = 0;
  for (let i = 0; i < qn; i++) {
    const k = qInk[i];
    if (k !== ink) { ctx.fillStyle = k; ink = k; }
    const al = qAlpha[i];
    if (al !== a) { ctx.globalAlpha = al; a = al; }
    const text = qText[i], slot = qSlot[i], at = qX[i] + (slot - cell) / 2;
    if (text.length === 1 || !hasLetterSpacing) {
      for (let j = 0; j < text.length; j++) ctx.fillText(text[j], at + j * slot, qY[i]);
    } else {
      const gap = slot - cell;
      if (gap !== spacing) { ctx.letterSpacing = gap + "px"; spacing = gap; }
      ctx.fillText(text, at, qY[i]);
    }
  }
  if (spacing !== 0) ctx.letterSpacing = "0px";
  ctx.font = font;
  ctx.fillStyle = fill;
  ctx.globalAlpha = alpha;
  qn = 0;
}

function flushSymbols(ctx) {
  const font = ctx.font, fill = ctx.fillStyle, alpha = ctx.globalAlpha;
  let now = font, ink = null, a = alpha;
  for (const marks of [true, false]) {
    if ((marks ? marksQueued : nn - marksQueued) === 0) continue;
    const face = symbolFontOf(font, marks);
    if (face !== now) { now = face; ctx.font = face; }
    for (let i = 0; i < nn; i++) {
      if (nMark[i] !== marks) continue;
      if (nInk[i] !== ink) { ink = nInk[i]; ctx.fillStyle = ink; }
      if (nAlpha[i] !== a) { a = nAlpha[i]; ctx.globalAlpha = a; }
      ctx.fillText(nText[i], nX[i], nY[i]);
    }
  }
  if (now !== font) ctx.font = font;
  ctx.fillStyle = fill;
  ctx.globalAlpha = alpha;
  nn = 0;
  marksQueued = 0;
}

/** Digits `s` from x, one to a slot `arg` characters wide: in the grid's own
 *  face at a whole character (the plain cell, as it always was), else in
 *  Motif Transport at the grid's size and its own proportions, each glyph
 *  centred on a slot narrower than its cell (edit.js ARG_NARROW, item 412) —
 *  only the gaps between the digits shrink. `inks` (optional) colours each
 *  digit; `alphas` its alpha. Used for the instrument as well as the
 *  arguments. Inside beginArgs()…endArgs() the narrow digits are queued. */
export function paintArgs(ctx, s, x, midY, charW, arg, inks = null, alphas = null) {
  if (arg === 1 && !inks) { ctx.fillText(s, x, midY); return; }
  if (arg === 1) {
    for (let i = 0; i < s.length; i++) {
      ctx.fillStyle = inks[i];
      if (alphas) ctx.globalAlpha = alphas[i];
      ctx.fillText(s[i], x + i * charW, midY);
    }
    if (alphas) ctx.globalAlpha = 1;
    return;
  }
  const slot = arg * charW;
  if (argBatching) {
    const ink0 = ctx.fillStyle, alpha0 = ctx.globalAlpha;
    // digits that share an ink and an alpha are one run
    let from = 0;
    for (let i = 1; i <= s.length; i++) {
      if (i < s.length && (inks ? inks[i] === inks[from] : true) && (alphas ? alphas[i] === alphas[from] : true)) continue;
      qText[qn] = s.slice(from, i); qX[qn] = x + from * slot; qSlot[qn] = slot; qY[qn] = midY;
      qInk[qn] = inks ? inks[from] : ink0;
      qAlpha[qn] = alphas ? alphas[from] : alpha0;
      qn++;
      from = i;
    }
    return;
  }
  const font = ctx.font;
  ctx.font = canvasTransportFont(parseFloat(font) || 13);
  const lead = (slot - ctx.measureText("0").width) / 2;
  for (let i = 0; i < s.length; i++) {
    if (inks) ctx.fillStyle = inks[i];
    if (alphas) ctx.globalAlpha = alphas[i];
    ctx.fillText(s[i], x + i * slot + lead, midY);
  }
  if (alphas) ctx.globalAlpha = 1;
  ctx.font = font;
}

/**
 * Paint a volume or panning column (item 87) at (x, y): the SYMBOL cell then
 * two argument digits, 3 chars in all.
 *   set          blank symbol — nothing is happening to the value, the digits
 *                simply are the volume / panning
 *   slide        a tick: up/down for volume, left/right for panning
 *   fine slide   '+' / '−' — a one-shot delta, sign in the symbol and
 *                magnitude (00..1F) in the digits
 *   no-op ($C0)  "···", dimmed like every other empty column
 * palette: {ink, dim} — ink covers symbol + digits (the callers colour the
 * volume, panning and ditto-ghost variants differently); `arg`, a digit's
 * width in characters (edit.js cellGeom: 1, or narrow arguments' ARG_NARROW).
 */
export function paintVolPanCell(ctx, value, sel, isPan, x, y, charW, rowH, palette) {
  const wide = palette.wide === true;
  // A wide panning column is as wide as the surround model needs (edit.js
  // cellGeom): stereo [symbol][FF], planar [symbol][1FF], spatial
  // [symbol][elevation][1FF].
  const panChars = wide && isPan ? (palette.panChars ?? 6) : 3;
  const showsElevation = panChars === 6;
  const digits = panChars === 3 ? 2 : 3;
  const op = volPanOp(value, sel, isPan, wide);
  const midY = y + rowH / 2;
  // narrow arguments: the symbol takes a slot `a` wide like the digits, its
  // glyph (Motif Grid, whole) centred on it
  const a = palette.arg ?? 1;
  const symW = a * charW;
  // (whole: a tick centred in the grid's cell, + and − where they always were)
  const sym = (s, tick) => (a !== 1 ? ctx.fillText(s, x + (symW - cellOf(ctx)) / 2, midY)
    : tick ? put(ctx, s, x, midY, charW) : ctx.fillText(s, x, midY));
  if (op === "none" && !(showsElevation && palette.elevation)) {
    ctx.fillStyle = palette.dim;
    ctx.globalAlpha = 0.4;
    if (a === 1) ctx.fillText("·".repeat(panChars), x, midY);
    else { sym("·"); paintArgs(ctx, "·".repeat(panChars - 1), x + symW, midY, charW, a); }
    ctx.globalAlpha = 1;
    return;
  }
  ctx.fillStyle = palette.ink;
  switch (op) {
    case "up": sym(isPan ? MOTIF.PAN_RIGHT : MOTIF.VOL_UP, true); break;
    case "down": sym(isPan ? MOTIF.PAN_LEFT : MOTIF.VOL_DOWN, true); break;
    case "fineUp": sym("+"); break;
    case "fineDown": sym("−"); break;
    default: break; // "set" — a deliberate blank
  }
  // The spatial panning column carries the ELEVATION between the symbol and
  // the azimuth, in its own ink: the two numbers are different quantities and
  // must not read as one five-digit field.
  let argX = x + symW;
  if (showsElevation) {
    const el = palette.elevation | 0;
    const txt = elevationCellText(el, op, palette.spatial === true);
    const stated = txt !== "··";
    ctx.fillStyle = stated ? (palette.elevationInk ?? palette.ink) : palette.dim;
    if (!stated) ctx.globalAlpha = 0.4;
    paintArgs(ctx, txt, argX, midY, charW, a);
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.ink;
    argX += 2 * a * charW;
  }
  const arg = volPanArg(value, sel, isPan, wide);
  // A stereo column shows the azimuth's byte: 00 left … FF right (a slide's or a
  // fine step's magnitude is that byte too).
  paintArgs(ctx, digits === 3 ? hex3(arg) : hex2(Math.min(arg, 0xff)), argX, midY, charW, a);
}

/**
 * Paint the 5-char effect cell (opcode + 4 hex nibbles) at (x, y), colouring
 * each of the command's ARGUMENT FIELDS separately — item 120.
 *
 * A Taud argument is rarely one number: `H $2277` is a speed and a depth,
 * `D $4000` is one slide nibble over a reserved byte, `S $8040` is a
 * two-character command carrying a pan. The field map (notenames.fxArgFields)
 * says which nibble belongs to what; this paints field 1/2/3 in three shades of
 * amber, the S / Z multiplexer nibble in the opcode's own ink so the command
 * reads as one token, reserved nibbles dim because the engine ignores them, and
 * a value it refuses (a controller byte of $80…$FE) in `palette.ext`.
 *
 * palette: {op, a1, a2, a3, dim, ext} — monoPalette() collapses all six for
 * the pattern-ditto ghosts. `paired` (item 162, widened by item 181; the
 * caller decides via notenames.fxColonWarns, which returns one flag per SLOT):
 * true only for the `:` arrangements worth a second look — `:` sitting on the
 * FIRST effect slot (functionally fine, but not where a reader expects it),
 * `:` paired with a command that does not read it at all (a silent no-op), or
 * the SECOND `:` on an interrupt row, whose argument the first one has already
 * won. A `:` correctly on the second slot, paired with something that reads
 * it, is the unremarkable common case and paints through the ordinary
 * per-field colours below like any other row. When `paired` IS true, the whole
 * 5-character cell paints in `palette.ext` instead — the argument-field ramp
 * doesn't describe this cell meaningfully once it's flagged.
 *
 * `pairedOp` (item 162): the OTHER effect slot on this row — passed through
 * to notenames.fxArgFields so an UNflagged (`paired` false) correctly-paired
 * `:`/J/O/2/3 cell colours by what the COMBINED argument means rather than
 * each cell's own isolated layout (see fxArgFields' own doc for exactly
 * which pairings this changes). Ignored when `paired` is true, and harmless
 * to pass for an ordinary unpaired row — fxLayout only branches on it for
 * the specific opcode combinations that define one.
 *
 * `inPrefix` (item 330): the cell is a NOTE field instead — 4¾ characters,
 * the command letter in the ¾-cell pitch prefix in Motif Transport, as a raw
 * pitch's octave digit is, and the four digits in the note's four cells. The
 * narrow Timeline cell shows a note or an effect in one place, so an effect
 * and a raw pitch read as one column of five. Empty, the prefix stays blank,
 * as an empty note's does.
 *
 * `argW` (item 412): a digit's width in characters — 1, or narrow
 * arguments' ARG_NARROW (edit.js cellGeom), which paints the digits in Motif
 * Transport. The narrow Timeline cell keeps whole characters.
 */
export function paintFxCell(ctx, effect, arg, x, y, charW, rowH, palette, paired = false, pairedOp = 0,
  inPrefix = false, argW = 1) {
  const midY = y + rowH / 2;
  const argX = x + (inPrefix ? NOTE_PREFIX_CHARS : 1) * charW;
  const op = (s) => { if (inPrefix) paintPrefix(ctx, s, x, midY, charW); else ctx.fillText(s, x, midY); };
  if (effect === 0 && arg === 0) {
    ctx.fillStyle = palette.dim;
    ctx.globalAlpha = 0.4;
    if (inPrefix) ctx.fillText("····", argX, midY);
    else if (argW === 1) ctx.fillText("·····", x, midY);
    else { ctx.fillText("·", x, midY); paintArgs(ctx, "····", argX, midY, charW, argW); }
    ctx.globalAlpha = 1;
    return;
  }
  if (paired) {
    ctx.fillStyle = palette.ext;
    if (inPrefix) {
      op(fxOpChar(effect));
      ctx.fillText(hex4(arg), argX, midY);
    } else if (argW === 1) {
      ctx.fillText(fxOpChar(effect) + hex4(arg), x, midY);
    } else {
      ctx.fillText(fxOpChar(effect), x, midY);
      paintArgs(ctx, hex4(arg), argX, midY, charW, argW);
    }
    return;
  }
  ctx.fillStyle = palette.op;
  op(fxOpChar(effect));
  const fields = fxArgFields(effect, arg, pairedOp);
  const inks = [palette.a1, palette.a2, palette.a3, palette.ext];
  const ink = (f) => (f === 0 ? palette.op : f < 0 ? palette.dim : inks[f - 1]);
  // reserved: present, but not a value
  paintArgs(ctx, hex4(arg), argX, midY, charW, argW, fields.map(ink), fields.map((f) => (f < 0 ? 0.55 : 1)));
}

/**
 * What the wide panning column's elevation digits read as.
 *
 * On the sphere, ear level is a POSITION — as much a decision as any other
 * height — so a spatial song states it: a placing column shows `00` rather than
 * hiding it under the dots that mean "this field says nothing". A planar song
 * has no height to state, and under a SLIDE selector the field is reserved, so
 * both keep the dots.
 */
export function elevationCellText(el, op, spatial) {
  if (el !== 0) return hex2(el & 0xff);
  return spatial && op === "set" ? "00" : "··";
}

/** Three-digit hex, for the wide panning column's 9-bit azimuth. */
function hex3(v) {
  return (v & 0x1ff).toString(16).toUpperCase().padStart(3, "0");
}
