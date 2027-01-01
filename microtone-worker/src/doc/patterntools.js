// Pure byte-level pattern transforms. Every one of them works on a whole
// pattern IMAGE and therefore has to know which cell layout that image is in
// (file format §5.1): 64 rows × 8-byte cells (512 bytes) in format version 2,
// 64 rows × 16-byte cells (1024 bytes) in version 3. Callers pass `wide` — the
// document's own `wideCells` flag — and a v2 image transforms exactly as it
// always did.
//
// "Empty" cells follow the converter convention: the volume and panning columns
// carry the FINE-with-0 no-op sentinel, which is vol/pan bytes 0xC0 in the
// narrow cell and 0x33 in the wide cell's shared selector byte — all-zero
// columns would be real "set volume 0" commands, not blanks.

import { EffectOp } from "../../core/engine/tables.js";
import { PATTERN_SIZE, PATTERN_SIZE_WIDE } from "../../core/format/taud-const.js";

/** Cell stride in bytes for a format. */
export function cellStride(wide) { return wide ? 16 : 8; }

// The selector value that means "one-shot fine delta"; with a zero argument it
// is the no-op sentinel every transform below skips.
const SEL_FINE = 3;

// ── column accessors (file format §5.1) ──
// The 8-byte cell packs a 2-bit selector above a 6-bit value in one byte. The
// 16-byte cell gives volume a whole byte and the panning column a NINE-bit
// azimuth (low byte at +4, bit 8 in the top bit of the shared selector byte
// +8), with both selectors in that byte 8 — so reading a column is not a mask
// on one byte there, and writing one must leave the rest of byte 8 alone.
//
// Exported because Find & Change (doc/patternquery.js) addresses the same
// columns by name: two files working out where the volume lives is how the two
// end up disagreeing about it, so this is the one place that knows.

export function readVol(b, o, wide) {
  return wide
    ? { value: b[o + 3], sel: (b[o + 8] >>> 4) & 3 }
    : { value: b[o + 3] & 0x3f, sel: (b[o + 3] >>> 6) & 3 };
}

export function writeVol(b, o, wide, value) {
  if (wide) b[o + 3] = value & 0xff;
  else b[o + 3] = (b[o + 3] & 0xc0) | (value & 0x3f);
}

/** Volume SELECTOR only, leaving the value (and the rest of byte 8) alone. */
export function writeVolSel(b, o, wide, sel) {
  if (wide) b[o + 8] = ((b[o + 8] & ~0x70) & 0xff) | ((sel & 7) << 4);
  else b[o + 3] = (b[o + 3] & 0x3f) | ((sel & 3) << 6);
}

export function readPan(b, o, wide) {
  return wide
    ? { value: b[o + 4] | ((b[o + 8] & 0x80) << 1), sel: b[o + 8] & 3 }
    : { value: b[o + 4] & 0x3f, sel: (b[o + 4] >>> 6) & 3 };
}

export function writePan(b, o, wide, value) {
  if (wide) {
    b[o + 4] = value & 0xff;
    b[o + 8] = (b[o + 8] & 0x7f) | (((value >>> 8) & 1) << 7);
  } else {
    b[o + 4] = (b[o + 4] & 0xc0) | (value & 0x3f);
  }
}

/** Panning SELECTOR only — the wide cell's low nibble of byte 8, the narrow
 *  cell's top two bits of byte 4. */
export function writePanSel(b, o, wide, sel) {
  if (wide) b[o + 8] = ((b[o + 8] & ~0x0f) & 0xff) | (sel & 0xf);
  else b[o + 4] = (b[o + 4] & 0x3f) | ((sel & 3) << 6);
}

/** Elevation (wide cell only, byte 9): a SIGNED byte, −128…127. */
export function readElev(b, o, wide) {
  if (!wide) return 0;
  const v = b[o + 9];
  return v >= 0x80 ? v - 0x100 : v;
}

export function writeElev(b, o, wide, value) {
  if (wide) b[o + 9] = value & 0xff;
}

/** A fully empty pattern image (the newProject/converter blank-cell shape). */
export function emptyPatternBytes(wide = false) {
  // "Empty" is FINE-by-zero in both columns, whatever the cell's width — in the
  // 8-byte cell that is 0xC0 in each column byte, in the wide cell it is 0x33
  // in the shared selector byte (file format §5.1).
  if (wide) {
    const bytes = new Uint8Array(PATTERN_SIZE_WIDE);
    for (let r = 0; r < 64; r++) bytes[r * 16 + 8] = 0x33;
    return bytes;
  }
  const bytes = new Uint8Array(PATTERN_SIZE);
  for (let r = 0; r < 64; r++) {
    bytes[r * 8 + 3] = 0xc0;
    bytes[r * 8 + 4] = 0xc0;
  }
  return bytes;
}

/** Lengthen ×n: row r → row n·r with blanks between, rows past 63 pushed out
 *  (the Impulse Tracker Alt-F "expand pattern" behaviour, generalised from the
 *  fixed ×2 to any integer factor ≥ 1). */
export function expandPatternBytes(src, factor = 2, wide = false) {
  const n = Math.max(1, factor | 0);
  const w = cellStride(wide);
  const out = emptyPatternBytes(wide);
  for (let r = 0; r * n <= 63; r++) out.set(src.subarray(r * w, r * w + w), r * n * w);
  return out;
}

/** Shorten ÷n: row n·r → row r, the tail left blank — the Impulse Tracker
 *  Alt-G "shrink pattern", generalised from the fixed ÷2 to any integer factor
 *  ≥ 1, except that the rows between are FOLDED into the row kept above them
 *  (foldCellBytes) rather than thrown away: a lane volume, a key-off or a note
 *  written off the factor's grid survives wherever the kept row has room, and
 *  a key-off, cut or fade with no room there goes on to the next kept row
 *  (foldRowInto). One pattern alone cannot change the song's speed, so nothing
 *  here is timed within the row; Shorten song is (songrows.js). */
export function shrinkPatternBytes(src, factor = 2, wide = false) {
  const n = Math.max(1, factor | 0);
  const w = cellStride(wide);
  const out = emptyPatternBytes(wide);
  let pending = null;
  for (let r = 0; r * n <= 63; r++) {
    out.set(src.subarray(r * n * w, r * n * w + w), r * w);
    const folds = [];
    for (let k = 1; k < n && r * n + k <= 63; k++) folds.push({ src, off: (r * n + k) * w });
    pending = foldRowInto(out, r * w, folds, wide, pending);
  }
  return out;
}

// ── folding a dropped row into the row kept above it (Shorten) ──
// Shortening keeps every nth row. A row in between used to vanish whole, and
// with it whatever STATE it set: a converted song writes lane volumes, key-offs
// and notes on any row it likes, and a song that lost them came out louder,
// longer or silent (item 390). So a dropped row hands its contents to the kept
// row above it — but only into room that row has, so the kept row itself is
// never changed, and a song with nothing between its kept rows (Lengthen's
// output, a song written on the grid) shortens exactly as it always did.
//
//   note event  (note word, fine nibble, instrument) moves when the kept row has
//               none; otherwise a NOTE is lost, and its volume and panning
//               columns with it — they were that note's.
//   sentinel    a key-off, cut or fade that finds the kept row's note column
//               taken becomes that row's action, `S $D0ny` (when the fold is timed, and
//               the row has a slot for it); failing that the row passes it on
//               to the NEXT kept row, if that one's note column is still free
//               — a note held longer than written, rather than never let go.
//   vol / pan   each moves into a column the kept row leaves empty, unless it
//               belonged to a note that was lost.
//   effects     a dropped row's effects move together or not at all (a `:`
//               argument extension stays with the effect it extends), into
//               the kept row's free slots, first slot first. What belongs to
//               the row's note stays with it — a note delay (`S $Dx`), a tone
//               portamento towards it (`G`, `L`), a sample offset into it
//               (`O`): if the note was lost, so are they.
//
// TIMED folds (Shorten song, which multiplies the speed so that a tick lasts as
// long as it did): `tick` is when the dropped row began, in ticks from the
// start of the kept row, and `rowTicks` the merged row's length. A note that
// moves is delayed to its own tick (`S $Dx`, its own delay added), an
// `S $Cx` cut on that row likewise, and a sentinel's action fires on its tick —
// to the tick wherever the four bits of `S $Dxny` reach.

const EFFECT_S = 0x1c; // base-36 'S'
/** `S $Dxny`'s action nibble for each sentinel it can express. */
const SENTINEL_ACTION = { 1: 0, 2: 1, 3: 3 }; // key-off, note cut, note fade

function noteEventAt(b, o) { return b[o] !== 0 || b[o + 1] !== 0 || b[o + 2] !== 0; }
/** The sentinel word in this cell's note column, or 0 when it holds none. */
function sentinelAt(b, o) {
  const word = b[o] | (b[o + 1] << 8);
  return word >= 1 && word < 0x20 ? word : 0;
}

function volEmpty(b, o, wide) {
  const { value, sel } = readVol(b, o, wide);
  return sel === SEL_FINE && value === 0;
}

/** Leave the volume column as an empty cell has it. */
function clearVol(b, o, wide) {
  const blank = emptyPatternBytes(wide);
  b[o + 3] = blank[3];
  if (wide) b[o + 8] = (b[o + 8] & 0x8f) | (blank[8] & 0x70);
}

function panEmpty(b, o, wide) {
  const { value, sel } = readPan(b, o, wide);
  return sel === SEL_FINE && value === 0 && (!wide || b[o + 9] === 0);
}

/** Offsets of the cell's effect slots (opcode byte; the U16 argument follows). */
const effectSlots = (wide) => (wide ? [5, 10] : [5]);
const effectEmpty = (b, o) => b[o] === 0 && b[o + 1] === 0 && b[o + 2] === 0;
const isNoteDelay = (b, o) => b[o] === EFFECT_S && (b[o + 2] >>> 4) === 0xd;
const isNoteCut = (b, o) => b[o] === EFFECT_S && (b[o + 2] >>> 4) === 0xc;
const isKeyOffDelay = (b, o) => b[o] === EffectOp.OP_CARET;
/** How many ticks into its row a cell's key-off comes by its own command,
 *  `^ $ddrr` (a `$dd` over $7F says nothing): 0 without one, or without a
 *  key-off. A note delay on the row goes before it. */
export function keyOffTicksOf(b, o, wide) {
  let ticks = 0;
  if (b[o] !== 1 || b[o + 1] !== 0) return ticks;
  for (const s of effectSlots(wide)) if (isKeyOffDelay(b, o + s) && b[o + s + 2] <= 0x7f) ticks = b[o + s + 2];
  return ticks;
}
/** `G` and `L` glide to the row's note, `O` starts it part-way in: meaningless
 *  without that note (base-36 opcodes). */
const NOTE_BOUND = new Set([0x10, 0x15, 0x18]);
/** The slot holding the row's note delay — the first, as the engine reads it — or -1. */
const delaySlot = (b, o, wide) => effectSlots(wide).find((s) => isNoteDelay(b, o + s)) ?? -1;
/** The commands that set a level the lane or the song then keeps: `M`, `V`. */
const SETS_LEVEL = new Set([0x16, 0x1f]);
/** The effects that run on the note a row sounds and stop with the row
 *  (D E F G H I J K L Q R U Y, and the cut `S $Cx`). */
const RUNS_ON_NOTE = new Set([0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x1a, 0x1b, 0x1e, 0x22]);

/**
 * Fold the cell at `src[sOff]` (a row Shorten drops) into the cell at
 * `dst[dOff]` (the row kept above it), filling only what the kept cell leaves
 * empty — the rules above. A `^ $ddrr` goes with its key-off, on the tick it named,
 * and nowhere without it. `timing` ({tick, rowTicks}) times what moves; without
 * it nothing is. A timing may instead give `since` and `scale` (Shorten's
 * "speed, then BPM", item 423): the dropped row began `since` OLD ticks into
 * the kept row, and an old tick is `scale` new ones — every tick offset the row
 * carries (its delay, its cut) is mapped as a whole, round((since + t) × scale),
 * so the kept row's own ticks (scaled by scaleTickArgs) and these agree. A
 * timing with `skipNote` set takes nothing from the row's note column: a note
 * the merged row is not keeping, or a key-off before the note it keeps
 * (Shorten keeps the merged row's longest note — songrows.js). Mutates `dst`;
 * returns `{moved, left}`: whether anything moved, and whether the row's
 * key-off, cut or fade found no place (its caller may carry it to the next kept
 * row).
 */
export function foldCellBytes(dst, dOff, src, sOff, wide, timing = null) {
  let moved = false;
  let left = false;
  const slots = effectSlots(wide);
  const scaled = timing && timing.scale !== undefined && timing.since !== undefined;
  /** The new tick of what sat `t` old ticks into this dropped row. */
  const at = (t) => (scaled ? Math.round((timing.since + t) * timing.scale) : tick + t);
  const tick = !timing ? 0 : scaled ? Math.max(0, at(0)) : Math.max(0, timing.tick | 0);
  const maxTick = timing ? Math.min(15, (timing.rowTicks | 0) - 1) : 0;
  // `noteOut`: the row's note part went to another lane (Shorten's spill,
  // item 423) — its note, its volume and panning columns and its note effects.
  // Only what belongs to the lane or the song is folded here.
  const noteOut = timing?.noteOut === true;
  const skipNote = timing?.skipNote === true || noteOut;
  const srcNote = noteEventAt(src, sOff);
  const dstNote = noteEventAt(dst, dOff);
  const srcSentinel = skipNote ? 0 : sentinelAt(src, sOff);
  // A sentinel for a row that has something else to do is that something's
  // note's action (`S $D0ny`): under `S $Dx` the rest of the row would wait too.
  const restOfDst = !volEmpty(dst, dOff, wide) || !panEmpty(dst, dOff, wide) ||
    slots.some((s) => !effectEmpty(dst, dOff + s));
  const asAction = !!srcSentinel && !dstNote && !!timing && restOfDst && delaySlot(dst, dOff, wide) < 0 &&
    SENTINEL_ACTION[srcSentinel] !== undefined && slots.some((s) => effectEmpty(dst, dOff + s));
  const noteMoves = srcNote && !dstNote && !skipNote && !asAction;
  // The src row's own delay: where in it its note sounded.
  const srcDelay = delaySlot(src, sOff, wide);
  const keyOffX = keyOffTicksOf(src, sOff, wide);
  const srcX = (srcDelay >= 0 ? src[sOff + srcDelay + 2] & 0x0f : 0) || keyOffX;

  if (noteMoves) {
    if (timing && !srcSentinel && at(srcX) > 0 && delaySlot(dst, dOff, wide) < 0) {
      // The merged row now begins with this note, part-way in. What the kept
      // row did to the note before it can no longer reach that one, and is
      // not this one's.
      for (const s of slots) {
        if (RUNS_ON_NOTE.has(dst[dOff + s]) || isNoteCut(dst, dOff + s)) dst.fill(0, dOff + s, dOff + s + 3);
      }
      if (src[sOff + 2] !== 0) clearVol(dst, dOff, wide);   // it brings its own volume
    }
    dst[dOff] = src[sOff];
    dst[dOff + 1] = src[sOff + 1];
    dst[dOff + 2] = src[sOff + 2];
    if (wide) dst[dOff + 13] = (dst[dOff + 13] & 0x0f) | (src[sOff + 13] & 0xf0);
    moved = true;
  }

  // A sentinel meeting a note: that note's own action, on the sentinel's tick.
  let actionPlaced = false;
  const freeSlots = () => slots.filter((s) => effectEmpty(dst, dOff + s));
  if (srcSentinel && (dstNote || asAction) && timing) {
    const action = SENTINEL_ACTION[srcSentinel];
    // The engine schedules the action on any row — a note, an instrument
    // alone, a key-off — but not on an interrupt marker's (engine spec §5.2).
    const word = dst[dOff] | (dst[dOff + 1] << 8);
    const dstIsNote = word < 0x05 || word >= 0x20;
    const ds = delaySlot(dst, dOff, wide);
    const x = ds >= 0 ? dst[dOff + ds + 2] & 0x0f : 0;
    const busy = ds >= 0 && (dst[dOff + ds + 1] & 0x0f) !== 0; // already has an action
    const y = Math.min(at(srcX) - x, maxTick - x, 15);
    if (action !== undefined && dstIsNote && !busy && y >= 1) {
      const slot = ds >= 0 ? ds : freeSlots()[0];
      if (slot !== undefined) {
        dst[dOff + slot] = EFFECT_S;
        dst[dOff + slot + 1] = (action << 4) | y;
        dst[dOff + slot + 2] = 0xd0 | x;
        actionPlaced = true;
        moved = true;
      }
    }
  }
  if (srcSentinel && !noteMoves && !actionPlaced) left = true;

  const columnsMove = (!srcNote || noteMoves) && !noteOut;
  if (columnsMove && !volEmpty(src, sOff, wide) && volEmpty(dst, dOff, wide)) {
    if (wide) {
      dst[dOff + 3] = src[sOff + 3];
      dst[dOff + 8] = (dst[dOff + 8] & 0x8f) | (src[sOff + 8] & 0x70);
    } else {
      dst[dOff + 3] = src[sOff + 3];
    }
    moved = true;
  }
  if (columnsMove && !panEmpty(src, sOff, wide) && panEmpty(dst, dOff, wide)) {
    if (wide) {
      dst[dOff + 4] = src[sOff + 4];
      dst[dOff + 8] = (dst[dOff + 8] & 0x70) | (src[sOff + 8] & 0x8f);
      dst[dOff + 9] = src[sOff + 9];
    } else {
      dst[dOff + 4] = src[sOff + 4];
    }
    moved = true;
  }

  // The effects that go with the row, as 3-byte images, retimed. A note delay
  // stays with its note — and goes with a sentinel turned into an action.
  const noteLost = srcNote && !noteMoves;
  const repeats = (b, o) => b[o] === EFFECT_S && (b[o + 2] >>> 4) === 0xe; // a pattern delay: of two, the first counts
  const repeated = slots.some((s) => repeats(dst, dOff + s));
  const carried = slots
    .filter((s) => !effectEmpty(src, sOff + s) && !(repeated && repeats(src, sOff + s)) &&
      !(isKeyOffDelay(src, sOff + s) && !(noteMoves && srcSentinel === 1)) &&
      !(noteOut && effectScope(src[sOff + s], src[sOff + s + 2], src[sOff + s + 1]) === "note") &&
      !(noteLost && (isNoteDelay(src, sOff + s) ||
        (!srcSentinel && NOTE_BOUND.has(src[sOff + s])))))
    .map((s) => {
      const e = [src[sOff + s], src[sOff + s + 1], src[sOff + s + 2]];
      if (timing && noteMoves && isNoteDelay(src, sOff + s)) {
        e[2] = 0xd0 | Math.min(at(srcX), maxTick);          // delayed to its tick
      } else if (timing && isNoteCut(src, sOff + s)) {
        e[2] = 0xc0 | Math.min(at(e[2] & 0x0f), maxTick);   // cut on its tick
      } else if (timing && isKeyOffDelay(src, sOff + s) && keyOffX > 0 && e[2] <= 0x7f) {
        e[2] = Math.min(at(e[2]), timing.rowTicks - 1, 0x7f); // let go on its tick
      }
      return e;
    });
  // A moved note without a delay of its own needs one to sound on its tick.
  // (A key-off with a `^` has said its own.)
  const delay = timing && noteMoves && srcDelay < 0 && keyOffX === 0 && tick > 0
    ? [EFFECT_S, 0x00, 0xd0 | Math.min(tick, maxTick)] : null;
  // A delay slot the kept row already has (with nothing to delay) takes the time.
  const dstDelay = noteMoves ? delaySlot(dst, dOff, wide) : -1;
  const place = (list) => {
    const free = freeSlots();
    if (list.length > free.length) return false;
    list.forEach((e, i) => { for (let k = 0; k < 3; k++) dst[dOff + free[i] + k] = e[k]; });
    if (list.length) moved = true;
    return true;
  };
  if (dstDelay >= 0 && (delay || srcDelay >= 0 || keyOffX > 0)) {
    const x = delay ? delay[2] & 0x0f : Math.min(at(srcX), maxTick);
    dst[dOff + dstDelay + 2] = 0xd0 | (timing ? x : srcX);
    place(carried.filter((e) => !(e[0] === EFFECT_S && (e[2] >>> 4) === 0xd) && !isKeyOffDelay(e, 0)));
  } else if (!place(delay ? [...carried, delay] : carried)) {
    // No room for all. A lane volume the kept row sets is over when this row
    // sets another; then what the lane or the song keeps (a volume left out
    // would be wrong until the next one), the note's delay, and the rest.
    const all = delay ? [...carried, delay] : carried;
    for (const e of all) {
      const s = SETS_LEVEL.has(e[0]) ? slots.find((q) => dst[dOff + q] === e[0]) : undefined;
      if (s === undefined) continue;
      for (let k = 0; k < 3; k++) dst[dOff + s + k] = e[k];
      e.done = moved = true;
    }
    const isDelay = (e) => (e[0] === EFFECT_S && (e[2] >>> 4) === 0xd) || isKeyOffDelay(e, 0);
    const rest = all.filter((e) => !e.done);
    if (rest.some((e) => e[0] === EffectOp.OP_COLON)) { place(rest); return { moved, left }; } // an argument and its extension: both or neither
    const rank = (e) => (isDelay(e) ? 1 : effectScope(e[0], e[2], e[1]) === "note" ? 2 : 0);
    for (const e of rest.sort((a, b) => rank(a) - rank(b))) place([e]);
  }
  return { moved, left };
}

/**
 * Whose an effect is (Shorten's spill, item 423): the SONG's (speed, tempo,
 * flow, global volume, the mixer flags, pattern delays and loops, the Amiga
 * filter, a ditto, and anything in the symbol range — `:` reads its
 * neighbour), the LANE's (lane volume `M` `N`, lane pan `P` `S $80xx` `X` `4`
 * `Z $0xxx`, and the setting `Z $D110` / `Z $D111`), or else the NOTE's — what
 * acts on the note sounding on the lane. `hi` is the argument's high byte (an
 * `S`'s or `Z`'s sub-command nibble), `lo` the low one.
 */
export function effectScope(op, hi, lo) {
  if (op >= 0x24 || op === 0x01 || op === 0x07) return "song";
  if ([0x0a, 0x0b, 0x0c, 0x1d, 0x1f, 0x20].includes(op)) return "song"; // A B C T V W
  if ([0x16, 0x17, 0x19, 0x21, 0x04].includes(op)) return "lane";        // M N P X 4
  if (op === EFFECT_S) {
    const sub = hi >>> 4;
    if (sub === 0x0 || sub === 0x6 || sub === 0xb || sub === 0xe) return "song";
    if (sub === 0x8) return "lane";
  }
  if (op === 0x23 && ((hi >>> 4) === 0 || (hi === 0xd1 && lo >>> 4 === 1))) return "lane";
  return "note";
}

/**
 * Empty a kept cell's note column and what belonged to its note — the volume
 * and panning columns, the note delay and anything bound to the note (`G`,
 * `L`, `O`) — so that a note folded in from a dropped row takes its place
 * (Shorten keeping the merged row's longest note, item 423). Mutates `b`.
 */
export function dropNoteColumn(b, o, wide) {
  const blank = emptyPatternBytes(wide);
  for (const k of [0, 1, 2, 3, 4]) b[o + k] = blank[k];
  if (wide) {
    b[o + 8] = blank[8];
    b[o + 9] = blank[9];
    b[o + 13] = (b[o + 13] & 0x0f) | (blank[13] & 0xf0);
  }
  for (const s of effectSlots(wide)) {
    if (isNoteDelay(b, o + s) || isKeyOffDelay(b, o + s) || NOTE_BOUND.has(b[o + s])) {
      b[o + s] = 0; b[o + s + 1] = 0; b[o + s + 2] = 0;
    }
  }
}

/**
 * Rescale the tick counts of a KEPT row's own effects when a tick changes
 * length (Shorten's "speed, then BPM", item 423: an old tick is `scale` new
 * ones): a note delay `S $Dx`, its action `S $Dxny` (y counts from the
 * delay, so the action keeps its own place: round((x + y) × scale) − x'), a
 * cut `S $Cx`, and a key-off's delay `^ $ddrr`. Clamped to `maxTick`, the row's
 * last tick, but for a key-off put off past the row's end, which never came and
 * still does not. Mutates `b`.
 */
export function scaleTickArgs(b, o, wide, scale, maxTick = 15) {
  if (scale === 1) return;
  const top = Math.max(0, Math.min(15, maxTick));
  for (const s of effectSlots(wide)) {
    if (isKeyOffDelay(b, o + s) && b[o + s + 2] <= 0x7f) {
      const t = b[o + s + 2] * scale;
      b[o + s + 2] = t > maxTick + 1 - 1e-6 ? Math.min(Math.ceil(t - 1e-6), 0x7f) : Math.min(Math.round(t), maxTick);
    }
    if (b[o + s] !== EFFECT_S) continue;
    const kind = b[o + s + 2] >>> 4;
    if (kind !== 0xd && kind !== 0xc) continue;
    const x = b[o + s + 2] & 0x0f;
    const nx = Math.min(Math.round(x * scale), top);
    b[o + s + 2] = (kind << 4) | nx;
    if (kind === 0xd && (b[o + s + 1] & 0x0f) !== 0) {
      const y = b[o + s + 1] & 0x0f;
      const ny = clampInt(Math.round((x + y) * scale) - nx, 1, Math.max(1, top - nx));
      b[o + s + 1] = (b[o + s + 1] & 0xf0) | ny;
    }
  }
}

/**
 * Fold the dropped rows `folds` ([{src, off, timing?}], in time order) into the
 * kept cell at `dst[dOff]`, after placing `pending` — a key-off, cut or fade the
 * row above could not keep — when this row's note column stays free. Returns
 * the sentinel cell (a copy) this row could not keep, for the next, or null.
 */
export function foldRowInto(dst, dOff, folds, wide, pending = null) {
  let left = null;
  for (const f of folds) {
    if (foldCellBytes(dst, dOff, f.src, f.off, wide, f.timing ?? null).left) {
      left = f.src.slice(f.off, f.off + cellStride(wide));
    }
  }
  // Only after this row's own: its own notes come first. The sentinel was
  // earlier than any of them, so a note there makes it moot or unplaceable.
  if (pending && !noteEventAt(dst, dOff)) {
    dst[dOff] = pending[0];
    dst[dOff + 1] = pending[1];
    dst[dOff + 2] = pending[2];
  }
  return left;
}

const clampInt = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ── the three column operations, on ONE cell ──
// These are the whole of the maths; the whole-pattern functions below are loops
// over them, and the editor's block tools (ui/blocktools.js) call them on a
// list of cells that may span several patterns. Keeping one core is what stops
// "Volume… from the toolbar" and "Volume… from the right-click menu" drifting
// apart. Each mutates `buf` in place at cell offset `off`.

/** Volume column: v → clamp(round(v·mult + add)) over the column's own range.
 *  Skips the FINE-with-0 no-op sentinel, so an empty cell is left empty — this
 *  amplifies existing volumes, it does not stamp volume onto cells that carry
 *  none. Returns true when it changed anything. */
export function scaleVolumeAt(buf, off, wide, mult, add) {
  const { value, sel } = readVol(buf, off, wide);
  if (sel === SEL_FINE && value === 0) return false;
  writeVol(buf, off, wide, clampInt(Math.round(value * mult + add), 0, wide ? 0xff : 0x3f));
  return true;
}

/**
 * Panning column: widen/narrow by signed `mult` about centre, then shift by
 * `add`. mult>1 widens, 0<mult<1 narrows, mult<0 swaps L/R. Skips the pan
 * no-op sentinel.
 *
 * The two formats differ in what the column IS, so they differ at the ends.
 * The narrow column is a front ARC (0 left … 3F right, centre 20) and CLAMPS —
 * there is nothing past hard left there. The wide column is an ANGLE on the
 * full circle (512 units per turn, 0 left, 128 front, 256 right) and WRAPS:
 * hard left is not a boundary on a circle, just a direction, and clamping
 * would pile widened sources up on it instead of carrying them round behind
 * the listener, which is where widening past hard left actually points.
 */
export function transformPanAt(buf, off, wide, mult, add) {
  const { value, sel } = readPan(buf, off, wide);
  if (sel === SEL_FINE && value === 0) return false;
  const centre = wide ? 128 : 32;
  const moved = Math.round(centre + (value - centre) * mult + add);
  writePan(buf, off, wide, wide ? ((moved % 512) + 512) % 512 : clampInt(moved, 0, 0x3f));
  return true;
}

/** Instrument byte: from===null → every non-empty instrument becomes `to`;
 *  otherwise only cells whose instrument === from. */
export function changeInstrumentAt(buf, off, wide, from, to) {
  const o = off + 2, cur = buf[o];
  if (from === null ? cur === 0 : cur !== (from & 0xff)) return false;
  buf[o] = to & 0xff;
  return true;
}

/** Scale/offset every SET volume value: v → clamp(round(v·mult + add)), over
 *  the column's own range — 0..63 in the narrow cell, 0..255 in the wide one,
 *  where the volume column is a whole byte. The effect selector is kept, and
 *  the no-op sentinel (FINE with 0) and thus every empty cell are skipped —
 *  this amplifies existing volumes, it does not stamp volume onto cells that
 *  carry none. `rows` limits the span (a [r0,r1] inclusive pair) — omit for the
 *  whole pattern. */
export function scaleVolumeBytes(src, mult, add, rows = null, wide = false) {
  const out = Uint8Array.from(src);
  const w = cellStride(wide);
  const [r0, r1] = rows ?? [0, 63];
  for (let r = r0; r <= r1; r++) scaleVolumeAt(out, r * w, wide, mult, add);
  return out;
}

/**
 * Pan transform: widen/narrow by signed `mult` about centre, then shift by
 * `add`. mult>1 widens, 0<mult<1 narrows, mult<0 swaps L/R. Skips the pan
 * no-op sentinel (FINE with 0).
 *
 * The two formats differ in what the column IS, so they differ at the ends.
 * The narrow column is a front ARC (0 left … 3F right, centre 20) and CLAMPS —
 * there is nothing past hard left there. The wide column is an ANGLE on the
 * full circle (512 units per turn, 0 left, 128 front, 256 right) and WRAPS:
 * hard left is not a boundary on a circle, just a direction, and clamping
 * would pile widened sources up on it instead of carrying them round behind
 * the listener, which is where widening past hard left actually points.
 */
export function transformPanBytes(src, mult, add, rows = null, wide = false) {
  const out = Uint8Array.from(src);
  const w = cellStride(wide);
  const [r0, r1] = rows ?? [0, 63];
  for (let r = r0; r <= r1; r++) transformPanAt(out, r * w, wide, mult, add);
  return out;
}

/** Remap the instrument byte: from===null → change every non-empty inst to
 *  `to`; otherwise only cells whose inst === from. */
export function changeInstrumentBytes(src, from, to, rows = null, wide = false) {
  const out = Uint8Array.from(src);
  const w = cellStride(wide);
  const [r0, r1] = rows ?? [0, 63];
  for (let r = r0; r <= r1; r++) changeInstrumentAt(out, r * w, wide, from, to);
  return out;
}
