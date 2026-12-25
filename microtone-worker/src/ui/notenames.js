// Note-word display helpers. Taud notes are 4096-TET with 0x5000 = Middle C
// (labelled C4 outside tracker contexts — AudioAdapter.kt:164-168). One 12-EDO
// semitone = 4096/12 ≈ 341.33 units; notes off the 12-EDO grid get a cents
// marker (microtonal pitch-table content).

import { MIDDLE_C } from "../../core/engine/constants.js";
import { EffectOp, EXT_CAPABLE_OPS, LANE_CONTROL_FIELDS } from "../../core/engine/tables.js";
import { volPanOp, volPanArg } from "./edit.js";
import { t } from "./i18n.js";

const NAMES = ["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"];
const SEMI = 4096 / 12;

/** 3-char note-cell text for a pattern note word (+ optional detune marker). */
export function noteToStr(note) {
  if (note === 0x0000) return "···";
  if (note === 0x0001) return "==="; // key-off
  if (note === 0x0002) return "^^^"; // note cut
  if (note === 0x0003) return "~~~"; // note fade
  if (note === 0x0004) return "~^~"; // fast fade
  if (note >= 0x0005 && note <= 0x000f) return "res";
  if (note >= 0x0010 && note <= 0x001f) return "I·" + (note - 0x0010).toString(16).toUpperCase();
  const rel = note - MIDDLE_C;
  const semis = Math.round(rel / SEMI);
  const octave = 4 + Math.floor(semis / 12);
  const idx = ((semis % 12) + 12) % 12;
  if (octave < 0 || octave > 9) return "???";
  return NAMES[idx] + octave;
}

/** Cents deviation from the nearest 12-EDO degree (rounded; 0 when on-grid). */
export function noteCentsOff(note) {
  const rel = note - MIDDLE_C;
  const semis = Math.round(rel / SEMI);
  return Math.round(((rel - semis * SEMI) / SEMI) * 100);
}

// terranmon.txt:3041 — 0x0000..0x001F are reserved sentinels, so the lowest
// PLAYABLE note is 0x0020; a zone/layer authored against either boundary
// means "no lower bound". 0xFFFF is the note-range upper sentinel.
const RANGE_LO_SENTINELS = new Set([0x0000, 0x0020]);
const RANGE_HI_SENTINEL = 0xffff;

/** Which ends of a zone/layer range are OPEN — shared so the text form below
 *  and the glyph form (components/noteglyph.js rangeGlyph) collapse them alike. */
export function rangeBoundsOpen(lo, hi) {
  return { openLo: RANGE_LO_SENTINELS.has(lo), openHi: hi === RANGE_HI_SENTINEL };
}

/** Note-range text for Ixmp zones / meta layers / Advanced Edit: collapses an
 *  open lower/upper bound into "~note" / "note~", both bounds into a
 *  translated "whole range", otherwise the plain "lo‥hi" pair. */
export function rangeToStr(lo, hi) {
  const { openLo, openHi } = rangeBoundsOpen(lo, hi);
  if (openLo && openHi) return t("range.whole");
  if (openLo) return "~" + noteToStr(hi);
  if (openHi) return noteToStr(lo) + "~";
  return noteToStr(lo) + "‥" + noteToStr(hi);
}

export function hex2(v) { return v.toString(16).toUpperCase().padStart(2, "0"); }
export function hex4(v) { return v.toString(16).toUpperCase().padStart(4, "0"); }

// ── Effect-argument field map (item 120) ─────────────────────────────────────
// A Taud argument is four nibbles, but almost no command reads it as one
// number: H is speed+depth, D is two slide nibbles over a reserved byte, S
// multiplexes on its first nibble. The grids paint each FIELD in its own shade
// of amber so the split is visible without consulting the manual, which is what
// these layouts describe — one character per nibble, most significant first:
//
//   '1' '2' '3'  argument field 1 / 2 / 3 (the three argument inks)
//   'o'          part of the COMMAND, not of its argument: the S / Z
//                multiplexer nibble, which takes the opcode's own ink so
//                "S8" and "Z0" read as the two-character commands they are
//   '.'          reserved / ignored by the engine — drawn dim
//
// Sources: TAUD_NOTE_EFFECTS.md, one entry per command heading.
const FX_LAYOUT = {
  0: "....", // no effect — an explicit "nothing happens here", used to overwrite
             // a ditto ghost (item 163.1). Every nibble is ignored, so the whole
             // cell is dim: there is no argument to read.
  1: "11..", // 1 $xx00  global behaviour flags
  2: "1123", // 2 $sexy  sample modification, region INVERTED: region, op, speed
  3: "1123", // 3 $sexy  sample modification: region, operation, step period
  4: "1122", // 4 $eeaa  spherical slide target: elevation, azimuth
  5: "1111", // 5 $xxyy  filter cutoff (one value: 16-bit in SF2 mode, high byte in IT)
  6: "1111", // 6 $xxyy  filter resonance, as 5
  7: "1122", // 7 $xxyy  pattern ditto: rows, repeats
  8: "1233", // 8 $xyzz  bitcrusher: clip mode, bit depth, sample skip
  9: "1.22", // 9 $x0zz  overdrive: clip mode, (reserved), amplification
  10: "11..", // A $xx00  set speed
  11: "1111", // B $xxxx  jump to cue
  12: "1111", // C $xxxx  break to row
  13: "12..", // D $xy00  volume slide
  14: null, //  E $xxxx  pitch slide down — contextual, see fxArgFields
  15: null, //  F $xxxx  pitch slide up — contextual
  16: "1111", // G $xxxx  tone portamento
  17: "1122", // H $xxyy  vibrato: speed, depth
  18: "1122", // I $xxyy  tremor: on-time, off-time
  19: "1122", // J $xxyy  arpeggio: offset 1, offset 2
  20: "12..", // K $xy00  vibrato + volume slide
  21: "12..", // L $xy00  portamento + volume slide
  22: "11..", // M $xx00  set lane volume
  23: "12..", // N $xy00  lane volume slide
  24: "1111", // O $xxyy  sample offset
  25: "12..", // P $xy00  lane panning slide
  26: "12..", // Q $xy00  retrigger: volume modifier, interval
  27: "1122", // R $xxyy  tremolo: speed, depth
  28: null, //  S        multiplexed — see fxArgFields
  29: null, //  T $xxyy  tempo set / extended / slide — contextual
  30: "1122", // U $xxyy  fine vibrato: speed, depth
  31: "11..", // V $xx00  set global volume
  32: "12..", // W $xy00  global volume slide
  33: "1122", // X $eeaa  spherical pan: elevation, azimuth
  34: "1122", // Y $xxyy  panbrello: speed, depth
  35: null, //  Z        multiplexed — see fxArgFields
  186: "1111", // : $xxxx  argument extension (item 162, opcode $BA) — one 16-bit value
};

// S's sub-commands, keyed by the high nibble. The nibble itself is always 'o'.
const S_LAYOUT = {
  0x0: "o1..", // S $0x00  Amiga LED filter
  0x1: "o1..", // S $1x00  glissando
  0x2: "o1..", // S $2x00  fine-tune
  0x3: "o122", // S $3xyy  vibrato waveform; yy bit 7 half a cycle on
  0x4: "o122", // S $4xyy  tremolo waveform
  0x5: "o122", // S $5xyy  panbrello waveform
  0x6: "o1..", // S $6x00  fine pattern delay
  0x7: "o1..", // S $7x00  note/instrument action
  0x8: "o111", // S $80xx  set lane pan (9-bit angle in surround)
  // 0x9: S $9xxx  formant control — contextual, see fxArgFields
  0xa: "o123", // S $Axxx  instrument sound control: formant $Afgr, FM rack $Apsd
  0xb: "o1..", // S $Bx00  pattern loop
  0xc: "o1..", // S $Cx00  note cut
  0xd: "o123", // S $Dxny  note delay, action, action delay
  0xe: "o1..", // S $Ex00  pattern delay
  0xf: "o.11", // S $F0xx  invert loop: the middle nibble is reserved
};

/**
 * Which argument field each of the four nibbles of `arg` belongs to, for the
 * effect-column colouring. Returns Int8Array-like array of 4 numbers:
 * 0 = opcode (the S / Z multiplexer nibble), 1..3 = argument field, -1 =
 * reserved, 4 = a value the engine refuses (a controller byte past $7F, item
 * 422). A $FF that means "leave this one as it is" — a controller's, or a node
 * number's in `/` (item 458) — counts as reserved. Pure — the grids map the numbers onto inks themselves.
 *
 * `pairedOp` (item 162): the OTHER effect slot on this row, if any — reused
 * by fxLayout to colour a correctly-paired `:` (and the command it extends)
 * by what the COMBINED argument means, rather than each cell's own isolated
 * layout. Callers only need to pass this when the pairing isn't flagged by
 * fxColonWarns; a flagged cell paints flat (cellpaint.js paintFxCell), so an
 * unflagged caller passing 0 just gets the ordinary per-effect layout back.
 */
export function fxArgFields(effect, arg, pairedOp = 0) {
  const control = isLaneControl(effect, pairedOp);
  if (control || isEnvelopePosition(effect, pairedOp)) {
    return [arg >>> 8, arg >>> 8, arg, arg].map((v, i) => {
      const b = v & 0xff;
      return b === 0xff ? -1 : control && b > 0x7f ? 4 : i < 2 ? 1 : 2;
    });
  }
  const layout = fxLayout(effect, arg, pairedOp);
  const out = new Array(4);
  for (let i = 0; i < 4; i++) {
    const c = layout[i];
    out[i] = c === "o" ? 0 : c === "." ? -1 : c.charCodeAt(0) - 48;
  }
  return out;
}

/** Is this argument two controller bytes (! @ # $ % ^, and the `:` of a ! or an
 *  @) — $00…$7F, or $FF for "leave it"? */
function isLaneControl(effect, pairedOp) {
  return effect in LANE_CONTROL_FIELDS ||
    (effect === EffectOp.OP_COLON && pairedOp in LANE_CONTROL_FIELDS && EXT_CAPABLE_OPS.has(pairedOp));
}

/** Is this argument two node numbers (`/`, and the `:` beside it) — any number,
 *  one past the envelope's last node meaning the last, or $FF for "leave it"? */
function isEnvelopePosition(effect, pairedOp) {
  return effect === EffectOp.OP_SLASH || (effect === EffectOp.OP_COLON && pairedOp === EffectOp.OP_SLASH);
}

/**
 * The effect cell's own opcode letter (item 120's "icon" — see icons.js).
 * Base-36 digits ($00..$23) read as `0-9A-Z`; item 162's ASCII-symbol space
 * ($A0..$FE) reads as `opcode - $80` — ':' at $BA reads back out as ':'.
 */
export function fxOpChar(effect) {
  return effect >= 0xa0 ? String.fromCharCode(effect - 0x80) : effect.toString(36).toUpperCase();
}

/**
 * Which effect slots of this row should be flagged red (item 162.1, widened by
 * item 181)? Returns a bitmask — bit 0 for the first slot, bit 1 for the
 * second — so a row can flag ONE cell and leave the other painting normally.
 *
 * The single rule underneath is *this `:` argument reaches nobody*, plus one
 * house-style warning about where a reader expects to find it:
 *
 *   1. `:` sits in the FIRST effect slot while extending a command in the
 *      second. Functionally identical to the second-slot spelling, but the
 *      TODO's own worry was a human reader expecting `:` second and reading
 *      the row wrong when it isn't. Both cells flag.
 *   2. `:` is paired with a command that does not read its argument at all
 *      (EXT_CAPABLE_OPS) — the pairing is a no-op, which is worth a flag
 *      exactly because it LOOKS like it should do something. Both cells flag.
 *   3. `:` in BOTH slots: neither extends anything, so both flag.
 *
 * An **interrupt row** (an `Int0`…`IntF` marker in the note column) changes
 * all three, because there the `:` is not an extension at all — it is the
 * interrupt's argument, and the format says the FIRST one wins whichever slot
 * it sits in ([Note Effects](../../assets/TAUD_NOTE_EFFECTS.md), engine side
 * `core/engine/c/src/row.c` interrupt_arg_of). So on such a row the winning `:` is
 * doing its job and never flags, whatever shares the row with it; only a
 * SECOND `:` behind it does, since that one is read by nobody.
 *
 * Zero whenever the row has no `:` at all: that is not a warning, just an
 * ordinary command, and paints through fxArgFields like any other row.
 */
export function fxColonWarns(effect, effect2, note = 0) {
  const colon1 = effect === EffectOp.OP_COLON;
  const colon2 = effect2 === EffectOp.OP_COLON;
  if (!colon1 && !colon2) return 0;
  if (note >= 0x0010 && note <= 0x001f) {
    // Interrupt row: the leftmost `:` is the argument, so only a loser flags.
    return colon1 && colon2 ? 2 : 0;
  }
  if (colon1) return 3;             // rules 1 and 3 — both flag the whole row
  return EXT_CAPABLE_OPS.has(effect) ? 0 : 3; // rule 2
}

/**
 * Extended-pairing layouts (item 162): what each combined argument's nibbles
 * mean when a `:` is correctly paired (second slot, with J/O/2/3) — the base
 * layouts above describe each effect in ISOLATION and stay exactly as they
 * were, but a correctly-paired cell reads differently in context:
 *
 *   - J/O: the base command's own argument becomes ONE full-resolution
 *     value (J's base "1122" byte-split stops applying — off1 is now the
 *     WHOLE 16 bits), field 1; `:`'s argument is the other half of the same
 *     pair (off2, or O's low word), field 2 — a different shade from field 1
 *     so the two full-width cells read as "first half / second half" rather
 *     than two unrelated numbers.
 *   - 2/3: the base layout ("1123": region, region, op, speed) is UNCHANGED
 *     — `$s`/`$e` still name the region, `$x` is still "the operation
 *     nibble", `$y` still "the speed nibble", just each now the TOP of a
 *     wider field. `:`'s own `$fuuk` inherits the field of whichever base
 *     nibble it combines with: `$f` narrows the same region `$se` names
 *     (field 1), `uu` extends `$x` into a 12-bit op (field 2), `k` extends
 *     `$y` into a two-digit speed (field 3).
 */
const EXT_PAIR_LAYOUT = Object.freeze({
  colonWithHalf: "2222",   // `:` paired with J or O
  colonWith23: "1223",     // `:` paired with 2 or 3
  halfBase: "1111",        // J or O's own cell, paired with `:`
});

function fxLayout(effect, arg, pairedOp = 0) {
  if (pairedOp !== 0) {
    if (effect === EffectOp.OP_COLON) {
      if (pairedOp === EffectOp.OP_J || pairedOp === EffectOp.OP_O) return EXT_PAIR_LAYOUT.colonWithHalf;
      if (pairedOp === EffectOp.OP_2 || pairedOp === EffectOp.OP_3) return EXT_PAIR_LAYOUT.colonWith23;
    } else if (pairedOp === EffectOp.OP_COLON) {
      if (effect === EffectOp.OP_J || effect === EffectOp.OP_O) return EXT_PAIR_LAYOUT.halfBase;
      // 2/3's own layout is already correct unextended — falls through below.
    }
  }
  switch (effect) {
    case 14: case 15:
      // E / F: $F000..$FFFF is the FINE form — the marker nibble is a field of
      // its own and the magnitude is the low 12 bits.
      return (arg & 0xf000) === 0xf000 ? "1222" : "1111";
    case 28: { // S: high nibble multiplexes; unknown sub-commands stay one field
      const sub = (arg >> 12) & 0xf;
      if (sub === 0x9) {
        // S $9xxx formant control: the next nibble picks the command too —
        // $90kx the coda bit k and the nasal/r bits x, $91xx the glide time;
        // any other is RESERVED and does nothing.
        const sel = (arg >> 8) & 0xf;
        return sel === 0 ? "oo12" : sel === 1 ? "oo11" : "o...";
      }
      return S_LAYOUT[sub] ?? "o111";
    }
    case 35:
      // Z: $F multiplexes to funk repeat, whose argument is TWO fields — item
      // 163's walk selector and the ladder speed it drives. $D is the plumbing
      // commands, whose next nibble picks the command too: $D000 and $D100 are
      // all command, $D110 and $D111 end in a switch's off and on, $DFxx has a
      // tick, any other is RESERVED and does nothing.
      // Every other selector is one 12-bit field: $E's the note's fadeout
      // (item 345), the rest the spatial slide's speed.
      if ((arg & 0xf000) === 0xd000) {
        if (arg === 0xd000 || arg === 0xd100) return "oooo";
        if ((arg & 0xfffe) === 0xd110) return "ooo1";
        return (arg & 0xf00) === 0xf00 ? "oo11" : "o...";
      }
      return (arg & 0xf000) === 0xf000 ? "o122" : "o111";
    case 29: {
      // T: a zero high byte means "tempo slide" and moves everything into the
      // low byte; $FB…$FF over a non-zero low byte means "extended set" and
      // makes the low byte the value ($FB's is RESERVED but the same shape).
      const hi = (arg >> 8) & 0xff;
      if (hi === 0x00) return "..12"; // $00 marker, direction nibble, amount
      if (hi >= 0xfb && (arg & 0xff) !== 0) return "1122"; // prefix byte, tempo byte
      return "11..";
    }
    default:
      return FX_LAYOUT[effect] ?? "1111";
  }
}

// Volume / panning columns (item 87): a SYMBOL cell naming the operation plus
// two argument digits. The symbol is blank for a plain set (nothing is
// happening to the value), a tick for a per-tick slide, and +/− for the
// one-shot fine slides — whose argument is the magnitude 00..1F, the direction
// having moved into the symbol. "···" is the $C0 no-op sentinel (empty cell).
// The grids paint the ticks in the Motif Grid font's own slide marks
// (cellpaint.paintVolPanCell); these strings are the text fallback and what
// the tests read.
const VOL_SYM = { set: " ", up: "˄", down: "˅", fineUp: "+", fineDown: "−", none: "·" };
const PAN_SYM = { set: " ", up: "˃", down: "˂", fineUp: "+", fineDown: "−", none: "·" };

/** Volume column text: symbol + two hex digits ("···" for the no-op). */
export function volToStr(volume, volumeEff) {
  return volPanToStr(false, volume, volumeEff);
}

/** Pan column text (00 = left, 20 = centre, 3F = right). */
export function panToStr(pan, panEff) {
  return volPanToStr(true, pan, panEff);
}

function volPanToStr(isPan, value, sel) {
  const op = volPanOp(value, sel);
  if (op === "none") return "···";
  return (isPan ? PAN_SYM : VOL_SYM)[op] + hex2(volPanArg(value, sel));
}
