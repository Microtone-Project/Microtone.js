// Two intervals from a note → the `J` that cycles through them (item 484),
// and a `J` read back into the intervals it holds.
//
// `J` has two forms (TAUD_NOTE_EFFECTS.md, "J $xxyy"):
//
//   J $xxxx : $yyyy   two sixteen-bit offsets in note-word units, one in each
//                     effect slot. Holds any interval to a sixth of a cent.
//                     Signed: $8000…$FFFF go down.
//   J $xxyy           two bytes of $0100 units, one slot. A unit is a step of
//                     16-TET, so it is exact there and in the tunings 16-TET
//                     contains (1, 2, 4, 8), and nowhere else by design.
//                     Unsigned: it only goes up.
//
// The short form is written only where the tuning's every step is a whole byte
// AND both intervals were given as steps of it, none of them down; a ratio or a figure in cents
// that happens to land on a byte still gets the long one, so what a person
// typed decides the form, not a coincidence of its size.
//
// 0 means "the one before" (effects.c OP_J), so an interval of nothing is
// written as 1 in the long form.
//
// Pure: notes, presets and cell bytes in, cell bytes out. Pitches are in
// 4096-TET units carrying sixteenths, as a note is.

import { EffectOp } from "../../core/engine/tables.js";
import {
  ANCHOR_NOTE, AMIGA_PERIOD_MAX, amigaPeriodOf, isAbsolute, isPeriodPreset,
  nearestDegreeIndex, noteOfAmigaPeriod,
} from "../../core/tuning/pitchtables.js";

const { OP_J, OP_COLON } = EffectOp;
const FX1 = 5, FX2 = 10; // the two effect slots of a cell's sixteen bytes
const LONG_MIN = -0x8000, LONG_MAX = 0x7fff, SHORT_MAX = 0xffff;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const startOf = (note) => (note >= 0x20 ? note : ANCHOR_NOTE);

/**
 * How far `n` steps of `preset` go from `note`, in units. Measured between two
 * degrees — the one the note is nearest and the one `n` further — so a detuned
 * note keeps its detune through the chord, and in an unequal scale the answer
 * depends on where the note sits. No table (Raw): a step is a 65536-TET step.
 * No note (below $20): from middle C.
 */
export function stepUnits(n, note, preset) {
  const from = startOf(note);
  if (isPeriodPreset(preset)) {
    const p = amigaPeriodOf(from) ?? AMIGA_PERIOD_MAX;
    // Up in pitch is a shorter period.
    return noteOfAmigaPeriod(clamp(p - n, 1, AMIGA_PERIOD_MAX)) - noteOfAmigaPeriod(p);
  }
  if (!preset || preset.table.length === 0) return n / 16;
  const { table, interval } = preset;
  const at = nearestDegreeIndex(from, preset);
  // An absolute table ends where the notation does.
  if (isAbsolute(preset)) return table[clamp(at.index + n, 0, table.length - 1)] - table[at.index];
  const to = at.index + n, len = table.length;
  return Math.floor(to / len) * interval + table[((to % len) + len) % len] - table[at.index];
}

/** The whole number of steps an offset is from `note`, or null when no count
 *  of them is written that way: stepUnits, backwards. */
export function stepsOfOffset(offset, note, preset) {
  const from = startOf(note);
  let n;
  if (isPeriodPreset(preset)) {
    const p = amigaPeriodOf(from), q = amigaPeriodOf(from + offset);
    if (p === null || q === null) return null;
    n = p - q;
  } else if (!preset || preset.table.length === 0) {
    n = offset * 16;
  } else {
    const a = nearestDegreeIndex(from, preset), b = nearestDegreeIndex(from + offset, preset);
    n = (b.period - a.period) * preset.table.length + b.index - a.index;
  }
  return Math.round(stepUnits(n, note, preset)) === offset ? n : null;
}

/** Is every step of `preset` a whole `$0100`? 1-, 2-, 4-, 8- and 16-TET among
 *  the built-in tunings, and a custom notation drawn on the same grid. */
export function stepsFitBytes(preset) {
  return !!preset && preset.table.length > 0 && preset.interval % 0x100 === 0 &&
    preset.table.every((v) => v % 0x100 === 0);
}

/** An interval — `{steps}` or `{units}` — in units above `note`, or below it (−). */
export const intervalUnits = (iv, note, preset) =>
  (iv.steps !== undefined ? stepUnits(iv.steps, note, preset) : iv.units);

/**
 * The command for two intervals from `note`: `{arg, ext}`, `ext` null in the
 * one-slot form — or `{error}`: "range" for one past what its form holds,
 * "still" when neither leaves the note.
 */
export function arpeggioCommand(intervals, note, preset) {
  const off = intervals.map((iv) => Math.round(intervalUnits(iv, note, preset)));
  const within = (lo, hi) => off.every((o) => o >= lo && o <= hi);
  if (off.every((o) => o === 0)) return { error: "still" };
  if (stepsFitBytes(preset) && intervals.every((iv) => iv.steps !== undefined) && within(0, SHORT_MAX)) {
    return { arg: off[0] | (off[1] >>> 8), ext: null };
  }
  if (!within(LONG_MIN, LONG_MAX)) return { error: "range" };
  return { arg: (off[0] || 1) & 0xffff, ext: (off[1] || 1) & 0xffff };
}

/** What an interrupt marker on a cell with these effects hands the program that
 *  plays the song: its first `:`, else 0 (row.c interrupt_arg_of). */
function interruptArg(bytes) {
  const at = [FX1, FX2].find((slot) => bytes[slot] === OP_COLON);
  return at === undefined ? 0 : bytes[at + 1] | (bytes[at + 2] << 8);
}

/**
 * Write the arpeggio into cells. Each cell is `{pat, row, bytes, note, preset,
 * interrupt}`: its sixteen bytes, the note its effect is heard over, the
 * notation that note is counted in, and whether its note column holds an
 * interrupt marker. `slot` is the effect column in play (5 or 10).
 *
 * The long form goes `J` first, `:` second whichever column that is, as the
 * effects document asks. The short one goes into the column in play, and takes
 * away a `J` or a `:` from the other: a second `J` would win or lose by its
 * place, and a `:` left there would turn the bytes into sixteen-bit offsets.
 *
 * → `{commands, writes, lost, interrupts}`, a command per cell and the cells
 * that change, or `{error}`. `lost` counts the commands written over, in either
 * column, that were no part of an arpeggio; `interrupts` the markers whose
 * argument is another one now, since a `:` is that as well: the long form
 * brings one, and the short form takes one away.
 */
export function planArpeggio(cells, intervals, slot) {
  const other = slot === FX1 ? FX2 : FX1;
  const commands = [], writes = [];
  let lost = 0, interrupts = 0;
  for (const { pat, row, bytes: old, note, preset, interrupt } of cells) {
    const cmd = arpeggioCommand(intervals, note, preset);
    if (cmd.error) return cmd;
    commands.push(cmd);
    const bytes = Uint8Array.from(old);
    const put = (at, op, arg) => { bytes[at] = op; bytes[at + 1] = arg & 0xff; bytes[at + 2] = arg >>> 8; };
    if (cmd.ext !== null) {
      put(FX1, OP_J, cmd.arg);
      put(FX2, OP_COLON, cmd.ext);
    } else {
      put(slot, OP_J, cmd.arg);
      if (old[other] === OP_J || old[other] === OP_COLON) put(other, 0, 0);
    }
    if (bytes.every((b, i) => b === old[i])) continue;
    for (const at of [FX1, FX2]) {
      const was = old[at];
      const ours = was === OP_J || (was === OP_COLON && (interrupt || old[FX1 + FX2 - at] === OP_J));
      const kept = [0, 1, 2].every((i) => bytes[at + i] === old[at + i]);
      if (was !== 0 && !ours && !kept) lost++;
    }
    if (interrupt && interruptArg(bytes) !== interruptArg(old)) interrupts++;
    writes.push({ pat, row, bytes });
  }
  return { commands, writes, lost, interrupts };
}
