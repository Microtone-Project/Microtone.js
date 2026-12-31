// Pattern-Ditto (effect 7) display expansion — a STATIC mirror of the engine's
// row-time expansion (core/engine/c/src/row.c arm_ditto and ditto_cell), to paint
// the would-be-repeated cells in a ghost colour and for whatever else has to know
// what such a row plays (dittoCell). Pure: no DOM, no engine state.
//
// The engine copies, per covered row, every sub-column the destination row
// leaves empty from the ditto's source row. This module reports exactly those
// inherited values so the grids can show what will actually sound.
//
// ONE DELIBERATE DIVERGENCE of the ghosts from the engine: on the ARMING row
// (the one carrying the 7$llrr command, in either effect slot) the engine
// suppresses the ditto opcode and inherits the source's effect instead — but
// that slot is real content the user typed, so a ghost is only reported where
// the effect column DISPLAYS empty (effect 0 + arg 0). Everything visible stays truthful; the ghosts only
// ever fill blanks.

import { EffectOp } from "../../core/engine/tables.js";
import { TaudPlayData } from "../../core/engine/state.js";

export const OP_DITTO = EffectOp.OP_7;

/** True for the vol-/pan-column "no-op" sentinel (SEL_FINE with value 0). */
function isNoOp(value, eff) { return eff === 3 && value === 0; }

/** A cell's ditto argument (row.c ditto_arg): the first slot's before the
 *  second's, or 0 where neither holds one. */
export function dittoArg(cell, wide = false) {
  if (cell.effect === OP_DITTO && cell.effectArg !== 0) return cell.effectArg;
  return wide && cell.effect2 === OP_DITTO ? cell.effectArg2 : 0;
}

/** What `arg` on row `r` repeats (row.c arm_ditto): {start: the first row of the
 *  source, len: its rows, end: the last row of the copies}; null where that is
 *  nothing, and a ditto under way goes on. */
export function dittoRegion(arg, r, rowLimit) {
  const len = (arg >>> 8) & 0xff, repeats = arg & 0xff;
  if (len === 0 || repeats === 0 || len > r) return null;
  return { start: r - len, len, end: Math.min(r + len * repeats - 1, rowLimit - 1) };
}

/** The row that row `r` repeats under `region` (dittoRegion's, or null), or -1. */
export function dittoSource(region, r) {
  if (region === null || r < region.start + region.len || r > region.end) return -1;
  return region.start + ((r - region.start) % region.len);
}

/** The two effect slots of a row under a ditto, [[op, arg], [op, arg]] (row.c
 *  ditto_cell): each its own where it is written, a `0 $xxxx` that does nothing
 *  included, else the source's. A `7` is as
 *  good as none, in either. The source's `:` belongs to the command beside it,
 *  so those two come together, and only to a row without an effect of its own. */
function dittoSlots(raw, src, wide) {
  const cells = [[raw.effect, raw.effectArg, src.effect, src.effectArg],
    wide ? [raw.effect2, raw.effectArg2, src.effect2, src.effectArg2] : [0, 0, 0, 0]];
  const own = cells.map(([op, arg]) => (op !== 0 || arg !== 0) && !(op === OP_DITTO && arg !== 0));
  const paired = wide && (src.effect === EffectOp.OP_COLON || src.effect2 === EffectOp.OP_COLON);
  const lends = !(paired && (own[0] || own[1]));
  return cells.map(([op, arg, srcOp, srcArg], k) => (own[k] ? [op, arg] : lends && srcOp !== OP_DITTO ? [srcOp, srcArg] : [0, 0]));
}

/** The cell the engine plays on a row under a ditto (row.c ditto_cell): what
 *  `raw` leaves empty is the source row's. A new cell, its caller's to change. */
export function dittoCell(raw, src, wide = false) {
  const c = new TaudPlayData();
  const noted = raw.note !== 0 ? raw : src;
  c.noteFine = noted.noteFine; c.note = noted.note;
  c.instrment = raw.instrment || src.instrment;
  const vol = isNoOp(raw.volume, raw.volumeEff) ? src : raw;
  c.volume = vol.volume; c.volumeEff = vol.volumeEff;
  const pan = raw.panEff === 3 && (wide ? raw.azimuth === 0 && raw.elevation === 0 : raw.pan === 0) ? src : raw;
  c.pan = pan.pan; c.panEff = pan.panEff; c.azimuth = pan.azimuth; c.elevation = pan.elevation;
  [[c.effect, c.effectArg], [c.effect2, c.effectArg2]] = dittoSlots(raw, src, wide);
  return c;
}

/**
 * Ghost map for one pattern.
 *
 * @param {Array|null} pattern  TaudPlayData rows (null = unmaterialised gap)
 * @param {number} rowLimit     rows the cue actually plays (engine clamp)
 * @returns {Array<null|{srcRow, note, inst, vol, pan, fx, fx2}>} one entry per row;
 *   null when the row is outside every ditto region. Within an entry each
 *   field is null unless that sub-column is inherited from `srcRow`
 *   (vol/pan carry [value, eff] pairs, fx/fx2 [effect, arg]).
 */
export function dittoGhosts(pattern, rowLimit = 64, wide = false) {
  if (!pattern) return [];
  const out = new Array(pattern.length).fill(null);
  const n = Math.min(rowLimit, pattern.length);

  let region = null;
  for (let r = 0; r < n; r++) {
    const raw = pattern[r];
    region = dittoRegion(dittoArg(raw, wide), r, n) ?? region;
    // (The arming row is itself the first repeat.)
    const srcRow = dittoSource(region, r);
    if (srcRow < 0) continue;
    const src = pattern[srcRow];
    const g = { srcRow, note: null, inst: null, vol: null, pan: null, fx: null, fx2: null };
    if (raw.note === 0x0000 && src.note !== 0x0000) g.note = src.note;
    if (raw.instrment === 0 && src.instrment !== 0) g.inst = src.instrment;
    if (isNoOp(raw.volume, raw.volumeEff) && !isNoOp(src.volume, src.volumeEff)) {
      g.vol = [src.volume, src.volumeEff];
    }
    // A wide cell's panning column is the azimuth AND the elevation (§5.5):
    // blank only when both are, and the ghost carries the pair.
    if (wide) {
      const blank = (c) => c.panEff === 3 && c.azimuth === 0 && c.elevation === 0;
      if (blank(raw) && !blank(src)) { g.pan = [src.azimuth, src.panEff]; g.elev = src.elevation; }
    } else if (isNoOp(raw.pan, raw.panEff) && !isNoOp(src.pan, src.panEff)) {
      g.pan = [src.pan, src.panEff];
    }
    const [fx, fx2] = dittoSlots(raw, src, wide);
    if (raw.effect === 0 && raw.effectArg === 0 && fx[0] !== 0) g.fx = fx;
    if (wide && raw.effect2 === 0 && raw.effectArg2 === 0 && fx2[0] !== 0) g.fx2 = fx2;
    out[r] = g;
  }
  return out;
}
