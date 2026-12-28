// Pattern-cell edit interpreter — pure functions (Node-testable), glued to the
// canvas views by timeline.js. Column model per cell:
//   sub 0 = note, 1 = instrument (2 nibbles), 2 = volume, 3 = panning,
//   sub 4 = effect opcode (base-36), 5 = effect arg (4 nibbles),
//   sub 6 = SECOND effect opcode, 7 = its arg — format version 3 only, and only
//           while that column is exposed (§5.5; see the `fx2` flag below).
// The vol and pan columns are three positions wide: the SYMBOL cell (which
// operation the column carries) followed by the two argument digits — item 87.
// Which key plays which note is the active keymap's business (keymap.js);
// keys are physical positions (e.code), so it holds on any keyboard layout.
//
// Every geometry table below is a FUNCTION of two document/view properties —
// `wide` (the v3 cell) and `fx2` (its second effect column exposed) — so one
// pair of booleans drives the painter, hit-testing, the cursor walk and the
// selection highlight alike. `fx2` is meaningless without `wide`: the 8-byte
// cell has no second effect to show.

import { wideNotePitch } from "../../core/engine/state.js";
import {
  stepNoteInTable, semiToNote, semiToNoteInTable, isPeriodPreset, amigaPeriodOf, noteOfAmigaPeriod, AMIGA_PERIOD_MAX,
} from "../../core/tuning/pitchtables.js";
import {
  DEFAULT_KEYMAP, keymapHas, keymapNote, keymapClaimsZRow,
  quoteKeyFields, QUOTE_DEFAULT, SHIFT_QUOTE_DEFAULT,
} from "./keymap.js";

export const SUB_NOTE = 0;
export const SUB_INST = 1;
export const SUB_VOL = 2;
export const SUB_PAN = 3;
export const SUB_FX_OP = 4;
export const SUB_FX_ARG = 5;
export const SUB_FX2_OP = 6;
export const SUB_FX2_ARG = 7;
export const NUM_SUBS = 8;
// ── the cell's geometry ──────────────────────────────────────────────────
// "♯C-4 01 v3F p20 A0F00": note glyphs 0-3, inst 5-6, vol 8-10, pan 12-14,
// fx 16-20 → 21 characters: the 8-byte cell of format versions 1–2.
//
// Format 3's wide cell (file format §5.1) — every project the editor holds —
// changes three things:
//   · the note column opens with a PITCH PREFIX three quarters of a character
//     wide, which holds the octave digit of the 65536-TET pitch when the column
//     shows raw hex ($50000 = octave 5, then 0000) and nothing otherwise;
//   · the panning column is as wide as the song's surround model needs —
//     stereo [symbol][FF], planar [symbol][1FF] (a nine-bit azimuth), spatial
//     [symbol][elevation FF][azimuth 1FF];
//   · exposing the second effect appends a sixth group after a space.
// Everything after the note column moves with the prefix and the panning
// width, so every offset below is read off cellGeom() and nothing else.

/** Panning-column characters in a wide cell, per surround model. */
export const PAN_CHARS_WIDE = Object.freeze([3, 4, 6]);
/** The wide cell's pitch prefix, in characters. */
export const NOTE_PREFIX_CHARS = 0.75;
/** The model a caller that does not say gets: the widest panning column. */
const MODEL_DEFAULT = 2;

const geomCache = new Map();

/** A character's width in NARROW ARGUMENTS (Settings → User interface, item
 *  412), as a fraction of a grid character: the instrument's two digits, the
 *  volume's and panning's columns whole (their symbol — slide tick, + or − —
 *  and digits) and the effects' four digits are drawn at their fonts' own
 *  proportions, this far apart (cellpaint.js paintArgs and paintVolPanCell
 *  centre each glyph on its slot, so only the gaps between them shrink); the
 *  digits in Motif Transport, the symbols in Motif Grid. Impulse
 *  Tracker's narrow track views had half a character, which was DOS's grid.
 *  Change this one number to try another spacing: every grid, the caret, the
 *  clicks and the Settings preview follow it. The effects' command letters,
 *  the note and the gaps between columns keep a whole character, as Impulse
 *  Tracker's kept theirs. */
export const ARG_NARROW = 0.72;
let argWidth = 1;

/** Switch narrow arguments on or off for every grid: a preference of the
 *  person's, never the song's. The callers lay their grids out again. */
export function setNarrowArguments(on) { argWidth = on ? ARG_NARROW : 1; }
/** Are they on? */
export function narrowArguments() { return argWidth !== 1; }

/**
 * The cell geometry for a format, column set and surround model, in
 * characters: `{wide, fx2, surround, prefix, panChars, noteChars, inst, vol,
 * pan, fx, fx2At, chars}` — every column's ORIGIN, the note column's whole
 * width (prefix + four glyph cells) and the cell's — plus `arg`, the width of
 * one digit (1, or ARG_NARROW in narrow arguments), and the instrument,
 * volume, panning and effect columns' widths `instW`, `volW`, `panW`, `fxW`. Frozen
 * and shared. `narrow` defaults to the person's setting.
 */
export function cellGeom(wide, fx2 = false, surround = MODEL_DEFAULT, narrow = argWidth !== 1) {
  const w = wide === true;
  const f = w && fx2 === true;
  const m = w ? (PAN_CHARS_WIDE[surround] !== undefined ? surround : MODEL_DEFAULT) : 0;
  const a = narrow ? ARG_NARROW : 1;
  const key = (w ? 1 : 0) | (f ? 2 : 0) | (m << 2) | (narrow ? 16 : 0);
  let g = geomCache.get(key);
  if (g) return g;
  const prefix = w ? NOTE_PREFIX_CHARS : 0;
  const panChars = w ? PAN_CHARS_WIDE[m] : 3;
  // vol/pan: a symbol, then the digits, all narrow; an effect: a whole
  // command letter, then its digits
  const instW = 2 * a, volW = 3 * a, panW = panChars * a, fxW = 1 + 4 * a;
  const inst = prefix + 5, vol = inst + instW + 1, pan = vol + volW + 1;
  const fx = pan + panW + 1;
  const fx2At = fx + fxW + 1;
  g = Object.freeze({
    wide: w, fx2: f, surround: m, prefix, panChars, noteChars: prefix + 4,
    arg: a, instW, volW, panW, fxW,
    inst, vol, pan, fx, fx2At, chars: f ? fx2At + fxW : fx + fxW,
  });
  geomCache.set(key, g);
  return g;
}

/** Sub-column widths (cursor positions per column) for the cell in play. */
export function subNibbles(wide, fx2 = false, surround = MODEL_DEFAULT) {
  const g = cellGeom(wide, fx2, surround);
  return g.fx2 ? [1, 2, 3, g.panChars, 1, 4, 1, 4] : [1, 2, 3, g.panChars, 1, 4];
}
// The 8-byte cell's, and the wide spatial cell's (the widest), for callers
// that name a layout outright.
export const SUB_NIBBLES = subNibbles(false);
export const SUB_NIBBLES_WIDE = subNibbles(true);
export const SUB_NIBBLES_WIDE_FX2 = subNibbles(true, true);

/** Characters per cell for the format, column set and surround model in play.
 *  A wide cell's is not a whole number: the pitch prefix is ¾ of one. */
export function cellChars(wide, fx2 = false, surround = MODEL_DEFAULT) {
  return cellGeom(wide, fx2, surround).chars;
}
export const CELL_CHARS = cellChars(false);
export const CELL_CHARS_WIDE = cellChars(true);
export const CELL_CHARS_WIDE_FX2 = cellChars(true, true);

/**
 * Where typing in a wide cell's panning column lands, as the SPATIAL column's
 * nibble: [symbol][elevation hi, lo][azimuth A, hi, lo] = 0, 1–2, 3–5. A
 * planar column has no elevation (its 1–3 are 3–5), a stereo one shows the
 * azimuth's low byte alone (its 1–2 are 4–5). The editing rules below are all
 * written against the spatial nibbles.
 */
export function spatialPanNib(nib, surround = MODEL_DEFAULT) {
  if (nib === 0) return 0;
  if (surround === 0) return nib + 3;
  if (surround === 1) return nib + 2;
  return nib;
}

/**
 * Lookahead-scroll (item 42): given a cursor position, the current scroll
 * offset, the number of visible cells and the max scroll, return the new scroll
 * so the cursor stays inside the central 64% of the viewport — the view scrolls
 * only when the cursor enters the 18% edge band, and just enough to return it to
 * that band's boundary. Within the band the scroll is unchanged (keeps any
 * fractional wheel offset). Used by every grid view's cursor-follow.
 */
export function lookahead(pos, scroll, vis, maxScroll) {
  const clamp = (v) => Math.min(Math.max(v, 0), Math.max(0, maxScroll));
  if (vis <= 0) return clamp(scroll);
  const edge = Math.max(1, Math.floor(vis * 0.18));
  const top = Math.floor(scroll);
  if (pos < top + edge) return clamp(pos - edge);
  if (pos > top + vis - 1 - edge) return clamp(pos - (vis - 1 - edge));
  return clamp(scroll); // cursor already inside the central 64%
}

/** Wheel-scroll step quantized to a multiple of `quantum`, carrying the remainder forward so no distance is lost. */
export function wheelStep(remainder, rawDelta, quantum = 4) {
  const total = remainder + rawDelta;
  const step = Math.trunc(total / quantum) * quantum;
  return { step, remainder: total - step };
}

/** Cursor sub-position walk order within one lane: [sub, nib] pairs. */
function buildPositions(nibbles) {
  const out = [];
  for (let sub = 0; sub < nibbles.length; sub++) {
    for (let nib = 0; nib < nibbles[sub]; nib++) out.push([sub, nib]);
  }
  return out;
}
const posCache = new Map();

/** Walk order for the format, column set and surround model in play. */
export function subPositions(wide, fx2 = false, surround = MODEL_DEFAULT) {
  const g = cellGeom(wide, fx2, surround);
  let p = posCache.get(g);
  if (!p) { p = buildPositions(subNibbles(wide, fx2, surround)); posCache.set(g, p); }
  return p;
}
export const SUB_POSITIONS = subPositions(false);
export const SUB_POSITIONS_WIDE = subPositions(true);
export const SUB_POSITIONS_WIDE_FX2 = subPositions(true, true);

/** The LAST sub-column of a cell — what a "whole cell" selection reaches to.
 *  A hidden second effect is outside the selection, and stays untouched by the
 *  block operations, which is the whole point of hiding it. */
export function lastSub(fx2 = false) { return fx2 ? SUB_FX2_ARG : SUB_FX_ARG; }

/**
 * Is the given sub-column of `cell` empty — i.e. rendered as dots? Wheel-edit
 * skips empty sub-columns, so a wheel tick over a dot only scrolls the view and
 * never conjures a value out of nothing. The dot conditions mirror the painters
 * (timeline.js / pattern.js) and the *ToStr helpers in notenames.js.
 *   note: a pitched note (>= 0x20) is wheel-steppable, and so is an interrupt
 *         marker ($0010..$001F), whose number is a value like any other (item
 *         181). 0, the key-off/cut/fade sentinels and the reserved words are
 *         "nothing to step": they are commands, not quantities, and nudging
 *         one into a pitch would be a silent, surprising edit.
 *   fx  : the opcode + arg share one visual column, empty only when both are 0.
 */
export function subIsEmpty(sub, cell) {
  switch (sub) {
    case SUB_NOTE: return cell.note < 0x0010; // below the Int markers: 0 and the command sentinels
    case SUB_INST: return cell.instrment === 0;
    case SUB_VOL: return cell.volumeEff === 3 && cell.volume === 0;
    case SUB_PAN:
      // A wide cell's panning column is the azimuth AND the elevation; either
      // one carrying something makes the column non-empty (§5.5).
      return cell.panEff === 3 && cell.pan === 0 &&
             (cell.azimuth ?? 0) === 0 && (cell.elevation ?? 0) === 0;
    case SUB_FX_OP:
    case SUB_FX_ARG: return cell.effect === 0 && cell.effectArg === 0;
    case SUB_FX2_OP:
    case SUB_FX2_ARG: return (cell.effect2 ?? 0) === 0 && (cell.effectArg2 ?? 0) === 0;
    default: return true;
  }
}

/** Character offset + width of a sub-position inside the cell. The note
 *  column's caret covers the prefix and the four glyph cells alike. */
export function subCharPos(sub, nib, wide = false, surround = MODEL_DEFAULT) {
  const g = cellGeom(wide, true, surround);
  switch (sub) {
    case SUB_NOTE: return [0, g.noteChars];
    case SUB_INST: return [g.inst + nib * g.arg, g.arg];
    // the column's first char is the symbol cell, then its digits — each
    // one slot wide
    case SUB_VOL: return [g.vol + nib * g.arg, g.arg];
    case SUB_PAN: return [g.pan + nib * g.arg, g.arg];
    case SUB_FX_OP: return [g.fx, 1];
    case SUB_FX_ARG: return [g.fx + 1 + nib * g.arg, g.arg];
    case SUB_FX2_OP: return [g.fx2At, 1];
    case SUB_FX2_ARG: return [g.fx2At + 1 + nib * g.arg, g.arg];
    default: return [0, 1];
  }
}

// ── logical clipboard columns ──
// Coarser than the sub-cursor positions: note / inst / vol / pan / fx / fx2 (an
// effect's opcode + arg are ONE column). Block copy/paste records which of these
// a selection covers, so a partial-column paste overwrites only those bytes.
export const COL_NOTE = 0, COL_INST = 1, COL_VOL = 2, COL_PAN = 3, COL_FX = 4, COL_FX2 = 5;
export const ALL_COLS = [COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX, COL_FX2];
/** Raw cell byte offsets each logical column occupies. The 8-byte cell has no
 *  second effect, so COL_FX2 claims nothing there and is a harmless no-op. */
export const COL_BYTES = [[0, 1], [2], [3], [4], [5, 6, 7], []];
/**
 * The same thing for either format, as [offset, mask] pairs — the wide cell's
 * byte 8 carries BOTH column selectors (and the azimuth's ninth bit), so a
 * per-column copy has to work in bits there, not whole bytes.
 */
export function colByteMasks(wide) {
  if (!wide) return COL_BYTES.map((bs) => bs.map((b) => [b, 0xff]));
  return [
    [[0, 0xff], [1, 0xff], [13, 0xf0]],           // note: the word + its 65536-TET nibble
    [[2, 0xff]],                                  // instrument
    [[3, 0xff], [8, 0x70]],                       // volume value + its selector
    [[4, 0xff], [9, 0xff], [8, 0x8f]],            // azimuth low + elevation + A/selector
    [[5, 0xff], [6, 0xff], [7, 0xff]],            // effect 1
    [[10, 0xff], [11, 0xff], [12, 0xff]],         // effect 2 (§5.5)
  ];
}
/** [startChar, endChar] span of each column within the cell (for the
 *  selection highlight); contiguous, covering the whole cell. The last entry is
 *  degenerate wherever the second effect has no characters of its own, so
 *  `range[colHi][1]` is safe to read whatever the layout. */
export function colCharRange(wide, fx2 = false, surround = MODEL_DEFAULT) {
  const g = cellGeom(wide, fx2, surround);
  const fxEnd = g.fx + g.fxW;
  return [[0, g.inst], [g.inst, g.vol], [g.vol, g.pan], [g.pan, g.fx], [g.fx, fxEnd],
    [fxEnd, g.fx2 ? g.chars : fxEnd]];
}
export const COL_CHAR_RANGE = colCharRange(false);
export const COL_CHAR_RANGE_WIDE = colCharRange(true);
export const COL_CHAR_RANGE_WIDE_FX2 = colCharRange(true, true);

/** Logical column of a sub-cursor position (each effect's op and arg collapse
 *  onto that effect's column). */
export function subToCol(sub) {
  if (sub <= COL_PAN) return sub;
  return sub <= SUB_FX_ARG ? COL_FX : COL_FX2;
}

/** Logical column ids spanned by an inclusive sub-cursor range [subA..subB]. */
export function colsForSubs(subA, subB) {
  const lo = subToCol(Math.min(subA, subB)), hi = subToCol(Math.max(subA, subB));
  const cols = [];
  for (let c = lo; c <= hi; c++) cols.push(c);
  return cols;
}

/** Map a character offset within a cell to [sub, nib]. */
export function charToSub(charX, wide = false, fx2 = false, surround = MODEL_DEFAULT) {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const g = cellGeom(wide, fx2, surround);
  // which digit of a column whose digits start at `at` (each g.arg wide)
  const digit = (at, n) => clamp(Math.floor((charX - at) / g.arg), 0, n - 1);
  if (g.fx2) {
    // The space between the two effect groups belongs to the first one, so a
    // click that lands just past effect 1's last digit stays on it.
    if (charX >= g.fx2At + 1) return [SUB_FX2_ARG, digit(g.fx2At + 1, 4)];
    if (charX >= g.fx2At) return [SUB_FX2_OP, 0];
  }
  if (charX >= g.fx + 1) return [SUB_FX_ARG, digit(g.fx + 1, 4)];
  if (charX >= g.fx) return [SUB_FX_OP, 0];
  if (charX >= g.pan) return [SUB_PAN, digit(g.pan, g.panChars)];
  if (charX >= g.vol) return [SUB_VOL, digit(g.vol, 3)];
  if (charX >= g.inst) return [SUB_INST, digit(g.inst, 2)];
  return [SUB_NOTE, 0];
}

// ── the volume / panning column (item 87) ──
// One byte: 2-bit selector + 6-bit value (engine applyVolColumn /
// applyPanColumn). The five operations a column can carry:
//   "set"       SEL_SET  — set the volume / panning outright (00..3F)
//   "up"/"down" SEL_UP / SEL_DOWN — per-tick slide (louder/quieter, R/L)
//   "fineUp"/"fineDown"  SEL_FINE — one-shot delta, magnitude in the low 5
//                        bits and DIRECTION in bit 5 (set = louder / rightward,
//                        AudioAdapter.kt:2980 + 3001)
//   "none"      the SEL_FINE-with-0 no-op sentinel ($C0) — an empty cell
// So a fine slide's argument is always the magnitude 00..1F, and the symbol
// carries its sign; the engine's 20..3F halves never surface in the UI.
const SEL_FINE = 3, FINE_DIR = 0x20, FINE_MAG = 0x1f;

/**
 * What one column can hold, per format (file format §5.1). The narrow cell's
 * six bits become a whole byte for volume and a NINE-bit azimuth for panning,
 * and FINE's direction flag rides the top bit of whichever field it is — so
 * every rule below is the same rule, read off this spec.
 */
export function colSpec(isPan, wide) {
  if (!wide) return { max: 0x3f, dir: FINE_DIR, mag: FINE_MAG, digits: 2 };
  if (!isPan) return { max: 0xff, dir: 0x80, mag: 0x7f, digits: 2 };
  return { max: 0x1ff, dir: 0x100, mag: 0xff, digits: 3 };
}

/** The operation a vol/pan byte encodes. */
export function volPanOp(value, sel, isPan = false, wide = false) {
  if (sel !== SEL_FINE) return ["set", "up", "down"][sel] ?? "set";
  if (value === 0) return "none";
  return (value & colSpec(isPan, wide).dir) !== 0 ? "fineUp" : "fineDown";
}

/** The argument as DISPLAYED and TYPED: a fine slide's magnitude, the plain
 *  value for everything else. */
export function volPanArg(value, sel, isPan = false, wide = false) {
  const sp = colSpec(isPan, wide);
  return sel === SEL_FINE ? (value & sp.mag) : (value & sp.max);
}

/** Signed one-shot delta a fine byte encodes (0 for any other selector). */
export function fineSigned(value, sel, isPan = false, wide = false) {
  if (sel !== SEL_FINE) return 0;
  const sp = colSpec(isPan, wide);
  const mag = value & sp.mag;
  return (value & sp.dir) !== 0 ? mag : -mag;
}

/** Byte value for a signed fine delta; 0 (the no-op sentinel) at zero. */
export function fineValue(signed, isPan = false, wide = false) {
  const sp = colSpec(isPan, wide);
  const mag = Math.min(Math.abs(signed), sp.mag);
  return mag === 0 ? 0 : (signed > 0 ? sp.dir | mag : mag);
}

/** setCellOp fields naming whichever column `isPan` selects. In a wide cell the
 *  panning column's value IS the azimuth — `pan` is the narrow cell's field. */
function vpFields(isPan, value, sel, wide = false) {
  if (!isPan) return { volume: value, volumeEff: sel };
  return wide ? { azimuth: value, panEff: sel } : { pan: value, panEff: sel };
}

/** Read a cell's vol or pan column as {value, sel, arg, op, empty}. */
export function volPanState(isPan, cell, wide = false) {
  const sp = colSpec(isPan, wide);
  const raw = isPan ? (wide ? cell.azimuth : cell.pan) : cell.volume;
  const value = raw & sp.max;
  const sel = (isPan ? cell.panEff : cell.volumeEff) & 3;
  return {
    value, sel, wide,
    arg: volPanArg(value, sel, isPan, wide),
    op: volPanOp(value, sel, isPan, wide),
    // "Empty" here is strictly the FINE-0 sentinel — what decides how the next
    // typed digit is READ. Whether the COLUMN looks blank on screen is a wider
    // question (a wide cell's elevation counts): that is subIsEmpty's job.
    empty: sel === SEL_FINE && value === 0,
  };
}

/**
 * Switch the column to operation `op`, keeping the argument the user can see:
 * an existing value is re-interpreted under the new operation rather than
 * cleared. A fine slide can't carry a zero argument (that byte IS the no-op
 * sentinel), so selecting one on a blank argument seeds a magnitude of 1.
 * Selecting "set" on an already-empty cell is a no-op — there is nothing to
 * re-interpret, and conjuring "set volume 00" out of an empty cell (from the
 * Delete key, no less) would silence the note.
 * Returns setCellOp fields, or null when nothing changes.
 */
export function volPanSelect(isPan, op, cell, wide = false) {
  const st = volPanState(isPan, cell, wide);
  const sp = colSpec(isPan, wide);
  let value, sel;
  switch (op) {
    case "set": if (st.empty) return null; value = st.arg; sel = 0; break;
    case "up": value = st.arg; sel = 1; break;
    case "down": value = st.arg; sel = 2; break;
    case "fineUp": value = sp.dir | Math.max(1, st.arg & sp.mag); sel = SEL_FINE; break;
    case "fineDown": value = Math.max(1, st.arg & sp.mag); sel = SEL_FINE; break;
    case "none": value = 0; sel = SEL_FINE; break;
    default: return null;
  }
  if (value === st.value && sel === st.sel) return null;
  return vpFields(isPan, value, sel, wide);
}

/**
 * Type hex digit `d` into argument nibble `nib` (1 = most significant) of the
 * vol/pan column. A fine slide's magnitude is one bit narrower than the field
 * it lives in, so its top digit is masked accordingly, and typing it down to
 * zero clears the cell exactly as the no-op sentinel would. An empty cell
 * promotes to SET.
 */
export function volPanDigit(isPan, cell, nib, d, wide = false) {
  const st = volPanState(isPan, cell, wide);
  const sp = colSpec(isPan, wide);
  const shift = (sp.digits - nib) * 4;       // nib 1 = the most significant digit
  const place = (base, digit) => (base & ~(0xf << shift)) | ((digit & 0xf) << shift);
  if (st.sel === SEL_FINE && !st.empty) {
    const mag = place(st.arg, d) & sp.mag;
    return vpFields(isPan, mag === 0 ? 0 : ((st.value & sp.dir) | mag), SEL_FINE, wide);
  }
  const sel = st.empty ? 0 : st.sel;
  return vpFields(isPan, place(st.arg, d) & sp.max, sel, wide);
}

/** Wheel/step the column by `dir`: the signed delta for a fine slide (it never
 *  steps through zero — that direction is the symbol cell's business), the
 *  plain value otherwise. Null when nothing moves. */
export function volPanStep(isPan, cell, dir, wide = false, surround = 2) {
  const st = volPanState(isPan, cell, wide);
  const sp = stereoSpec(colSpec(isPan, wide), isPan && wide && surround === 0);
  if (st.sel === SEL_FINE) {
    const signed = fineSigned(st.value, st.sel, isPan, wide) + dir;
    if (signed === 0 || Math.abs(signed) > sp.mag) return null;
    return vpFields(isPan, fineValue(signed, isPan, wide), SEL_FINE, wide);
  }
  const value = Math.min(Math.max(st.value + dir, 0), sp.max);
  return value === st.value ? null : vpFields(isPan, value, st.sel, wide);
}

/** A stereo panning column's value stops at FF, the most it shows. */
function stereoSpec(sp, stereo) {
  return stereo ? { ...sp, max: 0xff } : sp;
}

/** A stereo song's panning column shows the azimuth's low byte alone, 00 (left)
 *  … FF: a digit typed there writes that byte and leaves the ninth bit clear,
 *  so the column never holds a position it cannot show. */
function stereoAzimuth(fields, stereo) {
  if (stereo && fields?.azimuth !== undefined && fields.panEff !== 3) fields.azimuth &= 0xff;
  return fields;
}

// ── the wide cell's elevation field (§5.5) ───────────────────────────────
// Two digits of a SIGNED byte, sitting between the panning column's symbol and
// its azimuth. It is a position, not an operation, so it has no selector of its
// own: it is meaningful under SET and reserved under the slides.

/** Type hex digit `d` into elevation nibble `nib` (0 = high, 1 = low). A height
 *  typed into an untouched column promotes it to SET — otherwise the column
 *  would carry a position under the FINE-0 sentinel, which the engine ignores. */
export function elevationDigit(cell, nib, d) {
  const cur = cell.elevation & 0xff;
  const shift = nib === 0 ? 4 : 0;
  const raw = ((cur & ~(0xf << shift)) | ((d & 0xf) << shift)) & 0xff;
  const fields = { elevation: raw >= 0x80 ? raw - 0x100 : raw };
  if (cell.panEff === 3 && (cell.azimuth & 0x1ff) === 0) fields.panEff = 0;
  return fields;
}

/** Step the elevation by `dir`, clamped to the signed byte it lives in. */
export function elevationStep(cell, dir) {
  const v = Math.min(Math.max(cell.elevation + dir, -128), 127);
  return v === cell.elevation ? null : { elevation: v };
}

/**
 * Symbol-cell keys (item 87). Returns the chosen operation, or null.
 *   vol: '^'/'u' slide up · 'v'/'d' slide down · '+'/'=' fine up · '-' fine down
 *   pan: '>'/'r' slide right · '<'/'l' slide left · '+'/'=' fine right (up) ·
 *        '-' fine left (down)
 *   both: '.' / Delete / Backspace → plain set
 * Checked on e.key, so the printed key is the one that acts (Shift+6 = '^',
 * Shift+, = '<'), and BEFORE the Delete/Period codes — Shift+Period is '>'.
 */
export function volPanSymbolKey(isPan, code, key) {
  const k = key.length === 1 ? key.toLowerCase() : key;
  if (k === "+" || k === "=") return "fineUp";
  if (k === "-") return "fineDown";
  if (isPan) {
    if (k === ">" || k === "r") return "up";      // rightward = the positive selector
    if (k === "<" || k === "l") return "down";
  } else {
    if (k === "^" || k === "u") return "up";
    if (k === "v" || k === "d") return "down";
  }
  if (code === "Delete" || code === "Backspace" || code === "Period") return "set";
  return null;
}

/** The note column's hex entry while it shows Amiga periods (item 359). */
export const PERIOD_ENTRY = "periods";

/** Whether the note column is showing raw hex words (the Raw toggle is on, or
 *  the notation preset is Raw — no degree table): true, or PERIOD_ENTRY where
 *  the notation shows Amiga periods (and the Raw toggle is off). Either way
 *  the note column takes hex digits instead of the piano jam / sentinels. */
export function rawNoteView(rawToggle, preset) {
  if (rawToggle) return true;
  if (isPeriodPreset(preset)) return PERIOD_ENTRY;
  return !preset || preset.table.length === 0;
}

// semiToNote / semiToNoteInTable live in pitchtables.js, beside noteForDegree
// and the rest of the note-word arithmetic — keymap.js needs them and must not
// import this module (edit.js imports keymap.js). Re-exported here because the
// jam map has always been reachable from the edit interpreter.
export { semiToNote, semiToNoteInTable };

/**
 * One step of the note column, for the two controls that nudge a cell in place
 * — the mouse wheel and Ctrl+←/→.
 *
 * Three kinds of note word behave differently, and only one of them is a pitch:
 * an interrupt marker (item 181) walks Int0…IntF and clamps at both ends, so a
 * stray step cannot tip it into the reserved space below or a pitch above; a
 * real note steps by one degree of the active pitch table; every other
 * sentinel holds still, since stepping "key-off" by a degree means nothing.
 * Both callers already refuse the third case (subIsEmpty gates the wheel, and
 * nudgeColumn returns early), so that branch is belt and braces — but it is
 * what keeps this function safe to call on any cell.
 */
export function stepNoteCell(note, preset, dir) {
  if (note >= 0x0010 && note <= 0x001f) {
    return Math.min(Math.max(note + dir, 0x0010), 0x001f);
  }
  if (note < 0x20) return note;
  return stepNoteInTable(note, preset, dir);
}

/** How far one COARSE nudge moves a number column: a whole hex digit. */
export const NUDGE_COARSE = 16;

/**
 * Nudge a vol/pan column by `delta` (already scaled for coarse/fine). A fine
 * slide moves its SIGNED delta and stops at ±1 rather than crossing zero —
 * zero is the no-op sentinel, and a slide turning round is the symbol cell's
 * business — and at the field's magnitude at the other end. Everything else
 * steps the plain value, clamped. Null when nothing moves.
 */
function volPanNudge(isPan, cell, delta, wide, surround = 2) {
  const st = volPanState(isPan, cell, wide);
  if (st.empty) return null;
  const sp = stereoSpec(colSpec(isPan, wide), isPan && wide && surround === 0);
  if (st.sel === SEL_FINE) {
    const signed = fineSigned(st.value, st.sel, isPan, wide);
    const sign = Math.sign(signed);
    const next = Math.min(Math.max((signed + delta) * sign, 1), sp.mag) * sign;
    return next === signed ? null : vpFields(isPan, fineValue(next, isPan, wide), SEL_FINE, wide);
  }
  const value = Math.min(Math.max(st.value + delta, 0), sp.max);
  return value === st.value ? null : vpFields(isPan, value, st.sel, wide);
}

/**
 * Ctrl+arrows on one logical column of `cell`: `coarse` is Ctrl+↑/↓ (a note
 * moves by one period of the tuning — an octave, a tritave — and a number by
 * 16), otherwise Ctrl+←/→ (a note moves one degree of the table, or one
 * interrupt number, and a number by 1). `dir` is +1 up/right, −1 down/left.
 *
 * Only what is already written moves: an empty column stays empty, exactly as
 * under the wheel, so nudging a block does not conjure an instrument or a
 * volume into every blank cell in it. The effect columns nudge their ARGUMENT;
 * the opcode is a choice, not a quantity. `ctx` = { preset, wide, elevation }
 * — `elevation` points a wide cell's panning nudge at its height instead.
 * Returns setCellOp fields, or null when nothing changes.
 */
export function nudgeColumn(col, cell, dir, coarse, ctx = {}) {
  const wide = ctx.wide === true;
  const amount = dir * (coarse ? NUDGE_COARSE : 1);
  switch (col) {
    case COL_NOTE: {
      const note = cell.note;
      if (note >= 0x0010 && note <= 0x001f) {
        // An interrupt number has no period to jump by.
        if (coarse) return null;
        const next = stepNoteCell(note, ctx.preset, dir);
        return next === note ? null : { note: next };
      }
      if (note < 0x20) return null; // empty, key-off and the other sentinels
      const next = coarse
        ? Math.min(Math.max(note + dir * (ctx.preset?.interval || 0x1000), 0x20), 0xffff)
        : stepNoteInTable(note, ctx.preset, dir);
      return next === note ? null : { note: next };
    }
    case COL_INST: {
      if (cell.instrment === 0) return null;
      const instrment = Math.min(Math.max(cell.instrment + amount, 1), 255);
      return instrment === cell.instrment ? null : { instrment };
    }
    case COL_VOL: return volPanNudge(false, cell, amount, wide);
    case COL_PAN:
      if (wide && ctx.elevation) {
        return subIsEmpty(SUB_PAN, cell) ? null : elevationStep(cell, amount);
      }
      return volPanNudge(true, cell, amount, wide, ctx.surround ?? 2);
    case COL_FX: {
      if (cell.effect === 0 && cell.effectArg === 0) return null;
      const effectArg = Math.min(Math.max(cell.effectArg + amount, 0), 0xffff);
      return effectArg === cell.effectArg ? null : { effectArg };
    }
    case COL_FX2: {
      if ((cell.effect2 ?? 0) === 0 && (cell.effectArg2 ?? 0) === 0) return null;
      const effectArg2 = Math.min(Math.max(cell.effectArg2 + amount, 0), 0xffff);
      return effectArg2 === cell.effectArg2 ? null : { effectArg2 };
    }
    default: return null;
  }
}

/** nudgeColumn over several logical columns of one cell — a block selection's
 *  column band — merged into one set of fields, or null when none moved. */
export function nudgeColumns(cols, cell, dir, coarse, ctx = {}) {
  let fields = null;
  for (const col of cols) {
    const f = nudgeColumn(col, cell, dir, coarse, { ...ctx, elevation: false });
    if (f) fields = { ...(fields ?? {}), ...f };
  }
  return fields;
}

/** nudgeColumn for the cursor: the column its sub-position belongs to, and in
 *  a wide cell's panning column the elevation digits (nibbles 1–2) nudge the
 *  height rather than the azimuth — the same split the wheel makes. */
export function nudgeCursor(sub, nib, cell, dir, coarse, ctx = {}) {
  const elevation = ctx.wide === true && sub === SUB_PAN && (ctx.surround ?? 2) === 2 && nib >= 1 && nib <= 2;
  return nudgeColumn(subToCol(sub), cell, dir, coarse, { ...ctx, elevation });
}

/**
 * Where Shift+Ctrl+↑/↓ (the next beat) and Shift+Ctrl+Alt+↑/↓ (the next cue)
 * land. `entries` are the song map's [{startRow, rowLimit}] in order; the
 * grid restarts at every one of them, so a beat is a row whose place in ITS
 * cue is a multiple of `every` — which is what the row highlighting draws,
 * and why this walks to the next such row rather than adding `every` blindly:
 * a cue of 48 rows, or a cursor sitting between two beats, would otherwise
 * drift off the grid. `every` = Infinity asks for cue starts only.
 *
 * Down (+1) goes to the first grid row after `row`; up (−1) to the last one
 * before it — so from the middle of a beat, up lands on that beat's own start.
 * Past either end it stops on the first or the last row.
 */
export function gridStepRow(entries, row, dir, every) {
  if (!entries.length) return row;
  const last = entries[entries.length - 1];
  const total = last.startRow + last.rowLimit;
  // `every` may be a function of the cue (each cue's own beat, item 388)
  const stepOf = (e) => {
    const v = typeof every === "function" ? every(e.cue) : every;
    return Number.isFinite(v) && v > 0 ? v : total + 1;
  };
  let i = entries.findIndex((e) => row >= e.startRow && row < e.startRow + e.rowLimit);
  if (i < 0) return row < 0 ? 0 : total - 1;
  const e = entries[i];
  const step = stepOf(e);
  const at = row - e.startRow;
  if (dir > 0) {
    const next = (Math.floor(at / step) + 1) * step;
    if (next < e.rowLimit) return e.startRow + next;
    return i + 1 < entries.length ? entries[i + 1].startRow : total - 1;
  }
  if (at > 0) return e.startRow + Math.floor((at - 1) / step) * step;
  if (i === 0) return 0;
  const p = entries[i - 1];
  return p.startRow + Math.floor((p.rowLimit - 1) / stepOf(p)) * stepOf(p);
}

function hexDigit(key) {
  if (key.length !== 1) return -1;
  const c = key.toLowerCase().charCodeAt(0);
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

/** Keys that blank a cell column: Delete, '.', and (item 86) Backspace — one
 *  key for "erase" on the grids, whichever one the hand reaches for. The Cues
 *  grid asks the same question, so the three keys mean the same thing there. */
export function isClearKey(code) {
  return code === "Delete" || code === "Backspace" || code === "Period";
}

/**
 * The note-column sentinels that live on the Z row — taut's z/x/c/v plus the
 * interrupt marker — as an edit action, or null for any other key.
 *
 * They are reached two ways: on their own keys while no keymap claims the Z
 * row, and on Shift+<same letter> once one does (interpretEditKey). The
 * interrupt is the odd one out and does NOT advance the row (item 181): it
 * usually shares a row with the note above it, and stepping its number with
 * Ctrl+←/→ is the next thing the hand wants to do.
 */
function zRowSentinel(code) {
  switch (code) {
    case "KeyZ": return { fields: { note: 0x0001 }, advanceRow: true }; // key-off
    case "KeyX": return { fields: { note: 0x0002 }, advanceRow: true }; // note cut
    case "KeyC": return { fields: { note: 0x0003 }, advanceRow: true }; // note fade
    case "KeyV": return { fields: { note: 0x0004 }, advanceRow: true }; // fast fade
    case "KeyB": return { fields: { note: 0x0010 } };                   // interrupt Int0
    default: return null;
  }
}

function base36Digit(key) {
  if (key.length !== 1) return -1;
  const c = key.toLowerCase().charCodeAt(0);
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 122) return c - 87;
  return -1;
}

/**
 * The keydown a click on a keymap strip cap stands for (item 207). Never an
 * autorepeat and never Shift, so interpretEditKey's piano branch answers it
 * whatever the Z row is doing. Only a cap the keymap claims may be sent: an
 * unclaimed one would reach the note column's sentinel keys instead.
 */
export function capKey(code) {
  return { code, key: "", repeat: false, shiftKey: false };
}

/**
 * Interpret an edit-mode keydown against a cell column.
 * @param ev   {code, key, repeat} from the KeyboardEvent (repeat = autorepeat,
 *             which the piano keys ignore); or a MIDI key's {code: its id,
 *             noteFor(preset), volume?} (item 379), read on the note column
 * @param sub  cursor sub-column, nib nibble index within it
 * @param cell current TaudPlayData (read-only here)
 * @param ctx  {octave, transpose, currentInst, preset, wideCells, lyricContinues,
 *             quoteKey, shiftQuoteKey} — preset =
 *             active pitch table; wideCells marks a format-v3 project; lyricContinues
 *             says a note here goes on with a lyric instrument's lyrics (no number)
 * @returns null (unhandled) or an action:
 *   {fields, jamNote?, advanceRow?, advanceNib?} — fields go through setCellOp;
 *   advanceRow steps the cursor down (note entry / field completion),
 *   advanceNib moves within the field.
 */
export function interpretEditKey(ev, sub, nib, cell, ctx) {
  const { code, key } = ev;

  const wide = ctx.wideCells === true;

  if (sub === SUB_NOTE) {
    // A MIDI keyboard's key (item 379, masterkeyboard.js): always a note, in
    // the notation the cell's note goes in (`noteFor(preset)`), entered as a
    // piano key's is; `volume` is its velocity, when that is written.
    if (ev.noteFor) {
      const note = ev.noteFor(ctx.preset);
      if (note === null || note === undefined) return { consumed: true };
      const fields = { note };
      if (ctx.currentInst > 0 && !ctx.lyricContinues) fields.instrment = ctx.currentInst;
      if (ev.volume !== undefined) { fields.volume = ev.volume; fields.volumeEff = 0; } // SET
      return { fields, jamNote: note, advanceRow: true };
    }
    // Raw hex note entry — active whenever the note column shows raw hex words
    // (Raw toggle on, or a Raw notation preset). Hex digits shift into the
    // 16-bit note word (left-to-right), OVERRIDING the piano jam, the sentinels
    // and any other note-column key; non-hex keys are swallowed so nothing jams.
    if (ctx.rawHex) {
      if (isClearKey(code)) {
        return { fields: { note: 0, instrment: 0 }, advanceRow: true };
      }
      const d = hexDigit(key);
      if (d < 0) return { consumed: true }; // swallow (no jam / no sentinel), no edit
      // Amiga periods (item 359): the digit shifts into the cell's three-digit
      // period (none yet = 0), and the note becomes the pitch of the period
      // that makes. A period of 0 sounds nothing, so it writes nothing: the
      // leading zero of %0D6 leaves an empty cell empty.
      if (ctx.rawHex === PERIOD_ENTRY) {
        const p = (((amigaPeriodOf(cell.note) ?? 0) << 4) | d) & AMIGA_PERIOD_MAX;
        return p === 0 ? { consumed: true } : { fields: { note: noteOfAmigaPeriod(p) } };
      }
      // A wide cell's pitch is five digits, 65536-TET ($50000 = C4): the digit
      // shifts into all twenty bits, and the note is that pitch in 4096-TET
      // units, sixteenths and all.
      if (wide) return { fields: { note: (((wideNotePitch(cell.note) << 4) | d) & 0xfffff) / 16 } };
      return { fields: { note: ((cell.note << 4) | d) & 0xffff } };
    }
    const keymap = ctx.keymap ?? DEFAULT_KEYMAP;
    const zRow = keymapClaimsZRow(keymap);

    // While a keymap holds the Z row, z/x/c/v/b are piano keys and the
    // sentinels that live there answer to Shift instead. This has to be tested
    // BEFORE the piano branch, or the keymap would swallow Shift+X as a note.
    if (zRow && ev.shiftKey) {
      const relocated = zRowSentinel(code);
      if (relocated) return relocated;
    }

    if (keymapHas(keymap, code)) {
      // Hardware autorepeat is not a new keypress: a held piano key is ONE
      // note, like a piano. Swallowed (no retrigger, no cell write, no row
      // advance) — the keyup still ends it.
      if (ev.repeat) return { consumed: true };
      const note = keymapNote(keymap, code, ctx.octave, ctx.preset, null, ctx.transpose ?? 0);
      const fields = { note };
      // Current-instrument auto-adopt (taut behaviour): note entry stamps the
      // active instrument unless the cell already carries one — except a note
      // that goes on with a lyric instrument's lyrics (item 280), whose
      // instrument number would start them over.
      if (ctx.currentInst > 0 && !ctx.lyricContinues) fields.instrment = ctx.currentInst;
      return { fields, jamNote: note, advanceRow: true };
    }

    // The Quote key: one user-definable sentinel, app configuration rather than
    // part of the keymap. It sits one key past where the A row ends, so no map
    // can claim it — which is the point, since a map that claims the Z row
    // takes the sentinels below with it.
    // Shift+Quote is a second slot of its own (item 425).
    if (code === "Quote") {
      const fields = quoteKeyFields(ev.shiftKey
        ? ctx.shiftQuoteKey ?? SHIFT_QUOTE_DEFAULT : ctx.quoteKey ?? QUOTE_DEFAULT);
      return fields ? { fields, advanceRow: true } : null;
    }

    // The sentinels on their own keys, while the Z row is nobody's. (Under a
    // Z-row keymap the keys above already answered as notes, and the sentinels
    // were reached through Shift at the top of this branch.)
    if (!zRow) {
      const plain = zRowSentinel(code);
      if (plain) return plain;
    }
    switch (code) {
      case "Delete": case "Backspace": case "Period":
        return { fields: { note: 0, instrment: 0 }, advanceRow: true };
    }
    return null;
  }

  if (sub === SUB_INST) {
    if (isClearKey(code)) {
      return { fields: { instrment: 0 }, advanceRow: true };
    }
    const d = hexDigit(key);
    if (d < 0) return null;
    const cur = cell.instrment & 0xff;
    const val = nib === 0 ? ((d << 4) | (cur & 0x0f)) : ((cur & 0xf0) | d);
    return nib === 0
      ? { fields: { instrment: val }, advanceNib: true }
      : { fields: { instrment: val }, advanceRow: true };
  }

  if (sub === SUB_VOL || sub === SUB_PAN) {
    const isPan = sub === SUB_PAN;
    // The wide cell's panning column is as wide as the surround model needs
    // (cellGeom): read the caret as the spatial column's nibble —
    // [symbol][elevation ×2][azimuth ×3] — and the rules are one set. The
    // narrow cell's (and the volume column in both) is [symbol][value ×2].
    const model = ctx.surround ?? 2;
    if (wide && isPan) nib = spatialPanNib(nib, model);
    const elevationNib = wide && isPan && nib >= 1 && nib <= 2;
    const lastSpatial = wide && isPan ? 5 : 2;

    // nib 0 — the symbol cell: pick the operation, then step onto its argument.
    if (nib === 0) {
      const op = volPanSymbolKey(isPan, code, key);
      if (op === null) {
        // Hex digits fall through to the argument's first digit, so landing on
        // the symbol and typing a value just works. ('d' on the vol column is
        // the down-slide key above, and never a hex digit here.)
        const d = hexDigit(key);
        if (d < 0) return null;
        const first = wide && isPan ? spatialPanNib(1, model) : 1;
        const fields = first === 1 && wide && isPan
          ? elevationDigit(cell, 0, d)
          : stereoAzimuth(volPanDigit(isPan, cell, wide && isPan ? first - 2 : 1, d, wide), isPan && wide && model === 0);
        return { fields, advanceNib: true };
      }
      const fields = volPanSelect(isPan, op, cell, wide);
      // A no-change selection still consumes the key (never jams a note).
      return fields ? { fields, advanceNib: true } : { consumed: true };
    }

    // Clear anywhere in the argument: the FINE-0 no-op sentinel, plus the
    // elevation in a wide cell — the whole column goes back to saying nothing.
    if (isClearKey(code)) {
      const fields = isPan
        ? (wide ? { azimuth: 0, elevation: 0, panEff: 3 } : { pan: 0, panEff: 3 })
        : { volume: 0, volumeEff: 3 };
      return { fields, advanceRow: true };
    }
    const d = hexDigit(key);
    if (d < 0) return null;
    const fields = elevationNib
      ? elevationDigit(cell, nib - 1, d)
      : stereoAzimuth(volPanDigit(isPan, cell, wide && isPan ? nib - 2 : nib, d, wide), isPan && wide && model === 0);
    return nib === lastSpatial ? { fields, advanceRow: true } : { fields, advanceNib: true };
  }

  // Both effect columns are the same column twice over — same base-36 opcode,
  // same 16-bit argument, same keys — so they differ only in which pair of
  // fields the action names (§5.5).
  if (sub === SUB_FX_OP || sub === SUB_FX2_OP) {
    const second = sub === SUB_FX2_OP;
    const opKey = second ? "effect2" : "effect";
    const argKey = second ? "effectArg2" : "effectArg";
    if (isClearKey(code)) {
      return { fields: { [opKey]: 0, [argKey]: 0 }, advanceRow: true };
    }
    // Argument extension (item 162): ':' is outside the base-36 opcode space
    // (the ASCII-symbol range, $A0..$FE — see tables.js EffectOp), so it
    // bypasses base36Digit entirely rather than trying to fit it in.
    // The controller commands ! # $ % @ ^ (item 422) and the envelope position
    // / (item 458) sit there with it.
    if (key.length === 1 && ":!#$%@^/".includes(key)) {
      return { fields: { [opKey]: 0x80 + key.charCodeAt(0) }, advanceNib: true };
    }
    // Shift and a letter: the project's own effector of that letter (item 512),
    // written in lower case. A plain letter is the effect of that name.
    if (ev.shiftKey && /^[a-z]$/i.test(key)) {
      return { fields: { [opKey]: 0x80 + key.toLowerCase().charCodeAt(0) }, advanceNib: true };
    }
    const d = base36Digit(key);
    if (d < 0) return null;
    return { fields: { [opKey]: d }, advanceNib: true }; // move into the arg nibbles
  }

  if (sub === SUB_FX_ARG || sub === SUB_FX2_ARG) {
    const second = sub === SUB_FX2_ARG;
    const argKey = second ? "effectArg2" : "effectArg";
    if (isClearKey(code)) {
      return { fields: { [argKey]: 0 }, advanceRow: true };
    }
    const d = hexDigit(key);
    if (d < 0) return null;
    const shift = (3 - nib) * 4;
    const cur = (second ? cell.effectArg2 : cell.effectArg) ?? 0;
    const val = (cur & ~(0xf << shift)) | (d << shift);
    return nib === 3
      ? { fields: { [argKey]: val & 0xffff }, advanceRow: true }
      : { fields: { [argKey]: val & 0xffff }, advanceNib: true };
  }

  return null;
}
