// Row-level song surgery (item 136.2): insert or delete ABSOLUTE song rows —
// the Timeline trough's Excel-style row commands. Pure planners; the invertible
// wrapper is remapPatternsOp (ops.js), which swaps in the whole patterns array +
// cue list + pNam in one undo step.
//
// A row here is a row of the SONG, so deleting one pulls the whole song below it
// UP THROUGH THE CUE GRID: the cue boundaries stay where they are and the music
// slides past them. Cue 4's first rows move into cue 3's tail, cue 5's into
// cue 4's, all the way down, and the song loses its last rows. That is what
// makes this expensive — every pattern from the cut to the end of the song ends
// up holding a different stretch of music, and each one has to be rebuilt.
//
// The rebuild is an OUTLINE, one entry per output cue:
//   { inherit, limit, rows }
//   rows === null → the cue plays exactly what `inherit` played (or nothing at
//                   all, when inherit is null): its cue word is copied and NO
//                   pattern is touched. Every cue above the cut is one of these.
//   rows !== null → the cue's content is rebuilt from those ABSOLUTE rows of the
//                   original song (-1 = a blank row an insert made).
//
// Patterns are then allocated per (output cue, lane) by the SEQUENCE of
// (pattern, row) pairs that slot resolves to. Slots resolving to the same
// sequence were drawing from the same source at the same alignment, so they were
// already sharing before the edit and go on sharing one pattern after it.
// Numbers are RECYCLED: a pattern only the rebuilt cues referenced is dead the
// moment they are rebuilt, so it is written over rather than left behind, and a
// shift costs roughly as many patterns as it frees instead of one per slot.
//
// Two alignments avoid the shift altogether, because they are exactly equivalent
// to plain cue-list surgery — deleting a whole number of cues is splicing them
// out, and inserting rows AT a cue boundary is inserting a blank cue. Those
// leave every pattern and all of their sharing untouched, which is also what the
// menu's "Patterns above/below" does on purpose.
//
// planSplitCue and planCutCue are the odd ones out: they move a cue BOUNDARY
// without moving any music, so the song reads exactly the same top to bottom and
// every row keeps the absolute position it had. They differ in what the grid
// BELOW the new boundary does.
//   SPLIT gives the cut cue's tail a cue of its own, exactly as long as the tail
//     is, and stops. The cue after it is the next one along, untouched: nothing
//     below the split is rebuilt at all.
//   CUT hands the same tail a full-length cue — the cut cue's own original
//     length — and re-lays the whole song below it onto the lengths that were
//     already there. Every cue from the cut down then holds a different stretch
//     of music (its events pulled up, its end topped up from the cue after it)
//     and has to be rebuilt, and the song's LAST cue comes out shorter by
//     exactly what the head kept. Same music, same total rows, new bar lines.
// Both build the head the same way: its outline entry carries one extra flag,
// `noEnd`, which hands the cue's HALT and flow instruction down to the cue below
// — that is where the cue's end now is.
//
// Cue instruction words follow: the row limit tracks the cue's new length,
// absolute jumps (JMP) are remapped through the old→new cue map and the relative
// pair (BAK/FWD) re-measured against it, so flow still points at the same music
// after cues have been added or removed.

import {
  TaudPlayData, INST_HALT, INST_HALTAT, INST_PATLEN,
  INST_GOBACK, INST_SKIP, INST_JUMP,
} from "../../core/engine/state.js";
import { pitchInRange } from "../../core/engine/inst.js";
import { CUE_EMPTY, MAX_VOICES, NUM_CUES, NUM_CUES_64, NUM_VOICES } from "../../core/format/taud-const.js";
import { cueInfo, scaleBeat } from "./document.js";
import { BPM_HI, rowStates, songRows, tempoArg, tempoOfArg, timeOver } from "./songflow.js";
import { laneModeBlocker } from "./ops.js";
import { cueInstructionWords } from "../../core/format/taud-parse.js";
import { emptyPatternBytes, cellStride, foldRowInto, scaleTickArgs, dropNoteColumn, effectScope, keyOffTicksOf } from "./patterntools.js";

const PAT_MASK = 0x7fff;
/** Rows in a pattern — the hard ceiling on any cue's length. */
export const PATTERN_ROWS = 64;

// ── instruction word encoders (the decoders are engine/state.js) ──
export const encLen = (rows) => 0x0200 | ((rows - 1) & 0x3f);
// "halt at x", where x = 0 spells the full 64 rows.
const encHaltAt = (rows) => 0x0140 | (rows & 0x3f);
const FLOW_TOP = { [INST_GOBACK]: 0x8000, [INST_SKIP]: 0x9000, [INST_JUMP]: 0xf000 };
const encFlow = (type, arg) => FLOW_TOP[type] | (arg & 0xfff);

const clampInt = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** One pattern cell, copied through the layout the document is in (§5.5). */
function cloneCell(src, wide) {
  const cell = new TaudPlayData();
  const n = cellStride(wide);
  for (let b = 0; b < n; b++) {
    if (wide) cell.setByteWide(b, src.getByteWide(b));
    else cell.setByte(b, src.getByte(b));
  }
  return cell;
}

/** One cell's bytes, in the document's layout. */
function cellBytes(cell, wide) {
  const n = cellStride(wide);
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = wide ? cell.getByteWide(i) : cell.getByte(i);
  return b;
}

const EFFECT_A = 0x0a; // set speed, `A $xx00`
/** Speed is a byte in `A`; the song's starting speed has seven bits (§4). */
const MAX_ROW_SPEED = 255;
const MAX_SONG_SPEED = 127;

/** Multiply every `A` speed in a cell image by `k`, rounded, clamped to a byte. */
function scaleSpeedBytes(b, wide, k) {
  for (const s of wide ? [5, 10] : [5]) {
    if (b[s] === EFFECT_A && b[s + 2] !== 0) b[s + 2] = clampInt(Math.round(b[s + 2] * k), 1, MAX_ROW_SPEED);
  }
}

const EFFECT_S = 0x1c; // `S $Dx` delay, `S $Cx` cut
const EFFECT_T = 0x1d; // tempo, `T $xx00` and the extended `T $FCxx`…`T $FFxx`
const BPM_LO = 25;
/** Where Shorten's "speed, then BPM" keeps every tempo it writes (item 423):
 *  the range trackers have always had, ST3's 32 up to a byte's 255. */
export const SHORTEN_BPM_MIN = 32;
export const SHORTEN_BPM_MAX = 255;

/** The BPMs the `T`s of this cell set (either slot). */
function tempiSetBy(cell, wide) {
  const out = [];
  for (const s of wide ? [5, 10] : [5]) {
    const op = wide ? cell.getByteWide(s) : cell.getByte(s);
    if (op !== EFFECT_T) continue;
    const v = tempoOfArg(wide ? cell.getByteWide(s + 1) : cell.getByte(s + 1),
      wide ? cell.getByteWide(s + 2) : cell.getByte(s + 2));
    if (v) out.push(v);
  }
  return out;
}

/** The tick offsets inside its row a cell's own effects name: a note delay
 *  `S $Dx` (and its action, `S $Dxny`, y ticks after it), a cut `S $Cx` and a
 *  key-off's delay `^ $ddrr`. */
function tickOffsetsOf(cell, wide) {
  const out = [];
  for (const s of wide ? [5, 10] : [5]) {
    const op = wide ? cell.getByteWide(s) : cell.getByte(s);
    if (op !== EFFECT_S) continue;
    const lo = wide ? cell.getByteWide(s + 1) : cell.getByte(s + 1);
    const hi = wide ? cell.getByteWide(s + 2) : cell.getByte(s + 2);
    const kind = hi >>> 4, x = hi & 0x0f;
    if (kind === 0xc || kind === 0xd) out.push(x);
    if (kind === 0xd && (lo & 0x0f)) out.push(x + (lo & 0x0f));
  }
  const keyOff = cell.note === 1 ? keyOffTicksOf(cellBytes(cell, wide), 0, wide) : 0;
  if (keyOff > 0) out.push(keyOff);
  return out;
}

/** Whether a cell is the blank one (nothing written in it). */
const BLANK_BYTES = { narrow: null, wide: null };
function cellIsBlank(cell, wide) {
  const blank = (BLANK_BYTES[wide ? "wide" : "narrow"] ??= emptyPatternBytes(wide));
  for (let b = 0; b < cellStride(wide); b++) {
    if ((wide ? cell.getByteWide(b) : cell.getByte(b)) !== blank[b]) return false;
  }
  return true;
}

/** Multiply every `T` tempo set in a cell image by `k` (slides are left as
 *  they are: a slide moves the BPM by so much a tick, and the ticks are scaled
 *  by `k` too, so the BPM it reaches is scaled with them). */
function scaleTempoBytes(b, wide, k) {
  for (const s of wide ? [5, 10] : [5]) {
    if (b[s] !== EFFECT_T) continue;
    const v = tempoOfArg(b[s + 1], b[s + 2]);
    if (!v) continue;
    [b[s + 1], b[s + 2]] = tempoArg(Math.round(v * k));
  }
}

/** How far "speed, then BPM" lets a row's length drift from the exact one
 *  (item 423): half a percent, a BPM in 200 — less than anyone hears as tempo,
 *  and what buys keeping every tick where it was instead of halving their
 *  resolution under a song's note delays. */
export const SHORTEN_TEMPO_TOLERANCE = 0.005;
/** How much longer or shorter than the best it can have a tick may come out
 *  for an exact row length instead (see shortenTempoRatio). */
const SHORTEN_TICK_BAND = Math.log(1.1);
/** The last tick of a row a note delay (`S $Dx`) can name. */
const MAX_DELAY = 15;

/**
 * The ratio r Shorten's "speed, then BPM" scales the song's tempo by (item
 * 423): every speed × factor × r, every BPM × r, so a row lasts factor times
 * as long as it did and the song keeps its tempo, and a tick lasts 1/r of
 * what it did. Plain "× factor" is r = 1. Chosen for FIDELITY, in this order:
 *
 *   1. every BPM the song sets inside SHORTEN_BPM_MIN…SHORTEN_BPM_MAX, every
 *      speed inside its field;
 *   2. every row's length within SHORTEN_TEMPO_TOLERANCE of the exact one;
 *   3. the song's own tick offsets — where its delays, cuts and folded rows
 *      fall inside a row, `offsets`, in old ticks — landing as near their
 *      place as the new ticks allow (the worst miss, to a tenth of an old tick),
 *      and no further in than the MAX_DELAY ticks a note delay can count: a row
 *      of 24 ticks could not start its fourth part at 18;
 *   4. a tick within 10 % of the nearest its old length any such r gives
 *      (SHORTEN_TICK_BAND): a tick that keeps its length keeps every per-tick
 *      rate — slides, vibratos, and each note's fadeout, which is how a
 *      converted song carries its releases — and a tenth either way is not
 *      heard in any of them;
 *   5. among those, the rows' lengths nearest exact, and then r nearest 1.
 *
 * So a song at 256 BPM ÷2 comes out at 255 and its own ticks (a row 0.4 %
 * long), not at 128 BPM with every odd-tick delay rounded to an even one.
 * Candidates are the r that make the starting speed a whole number and those
 * that make a BPM inside the range one. `speeds`/`bpms` are the distinct
 * values the song sets, the starting ones included; `maxSpeed` is the highest
 * speed there may be (a module's is lower than Taud's).
 */
export function shortenTempoRatio(factor, startSpeed, startBpm, speeds, bpms, offsets = [], maxSpeed = MAX_ROW_SPEED) {
  const n = factor;
  const cands = new Set([1]);
  for (let p = 1; p <= MAX_SONG_SPEED; p++) cands.add(p / (n * startSpeed));
  for (let q = SHORTEN_BPM_MIN; q <= SHORTEN_BPM_MAX; q++) cands.add(q / startBpm);
  const EPS = 1e-9;
  const songMax = Math.min(MAX_SONG_SPEED, maxSpeed);
  const scored = [];
  for (const r of cands) {
    let outside = 0, err = 0;
    const look = (x, lo, hi, softLo, softHi) => {
      if (x < lo - 0.5 || x > hi + 0.5) outside += 1000; // the field cannot hold it
      else if (x < softLo - EPS || x > softHi + EPS) outside++;
      err = Math.max(err, Math.abs(clampInt(Math.round(x), lo, hi) - x) / x);
    };
    let speedErr = 0;
    look(startSpeed * n * r, 1, songMax, 1, songMax);
    for (const sp of speeds) look(sp * n * r, 1, maxSpeed, 1, maxSpeed);
    speedErr = err;
    err = 0;
    for (const b of bpms) look(b * r, BPM_LO + 1, BPM_HI, SHORTEN_BPM_MIN, SHORTEN_BPM_MAX);
    // A row is a speed over a BPM: the worst it can be off by is both at once.
    const rowErr = (1 + speedErr) * (1 + err) - 1;
    let tickErr = 0;
    for (const t of offsets) tickErr = Math.max(tickErr, Math.abs(Math.min(MAX_DELAY, Math.round(t * r)) - t * r) / r);
    scored.push({ r, rowErr, len: Math.abs(Math.log(r)),
      score: [outside, rowErr > SHORTEN_TEMPO_TOLERANCE + EPS ? 1 + rowErr : 0, Math.round(tickErr * 10)] });
  }
  let top = scored[0].score;
  for (const c of scored) if (better(c.score, top)) top = c.score;
  const tied = scored.filter((c) => !better(top, c.score));
  const nearest = Math.min(...tied.map((c) => c.len));
  let best = null;
  for (const c of tied) {
    if (c.len > nearest + SHORTEN_TICK_BAND + EPS) continue;
    if (!best || better([c.rowErr, c.len], [best.rowErr, best.len])) best = c;
  }
  return best.r;
}

/** Lexicographic "a before b". */
function better(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 1e-12) return a[i] < b[i];
  }
  return false;
}

/**
 * planShortenSong for a song of `doc`, in as many lanes as its notes need: in
 * the project's own, and where those run out in a 32-lane one, in 64 — if that
 * saves notes, and the project can change to them (laneModeBlocker). Returns
 * {plan, to64}: with `to64` the project takes 64 lanes first (setLaneModeOp,
 * in the same undo step), every song of it.
 */
export function planShortenRoom(doc, songIndex, factor, opts = {}) {
  const song = doc.songs[songIndex];
  const plan = planShortenSong(song, factor, {
    ...opts, laneCount: doc.channelCount, maxCues: doc.is64Channel ? NUM_CUES_64 : NUM_CUES });
  if (!plan?.lost || opts.spill === false || doc.is64Channel || laneModeBlocker(doc, true) !== null) return { plan, to64: false };
  const wider = planShortenSong(song, factor, { ...opts, laneCount: MAX_VOICES, maxCues: NUM_CUES_64 });
  return wider && wider.lost < plan.lost ? { plan: wider, to64: true } : { plan, to64: false };
}

/** A blank cell — read off the converter's empty-pattern image so "empty" keeps
 *  meaning the same thing here as it does everywhere else (patterntools.js). */
function blankCell(wide) {
  const bytes = emptyPatternBytes(wide);
  const cell = new TaudPlayData();
  const n = cellStride(wide);
  for (let b = 0; b < n; b++) {
    if (wide) cell.setByteWide(b, bytes[b]);
    else cell.setByte(b, bytes[b]);
  }
  return cell;
}

/** [from, to) as an array. */
function range(from, to) {
  const out = [];
  for (let i = from; i < to; i++) out.push(i);
  return out;
}

/** An unchanged cue. `start` is the absolute row it began at in the ORIGINAL
 *  song, which is what "these are still its own rows" is measured against. */
const keepCue = (e) => ({
  inherit: e.cue, limit: e.rowLimit, srcLimit: e.rowLimit, start: e.startRow, rows: null,
});

/**
 * A blank cue of `limit` rows. It always spells its length out, even at the full
 * 64: a cue whose words are ALL empty is not "used" at all (Song.lastUsedCue),
 * so one appended at the end of a song without an instruction in it would add no
 * rows to the song and simply vanish.
 */
const blankCue = (limit) => ({ inherit: null, limit, srcLimit: 0, start: -1, rows: null });

/** Blank cues totalling `count` rows — one cue can only hold 64. */
function blankCues(count) {
  const out = [];
  for (let left = count; left > 0; left -= PATTERN_ROWS) {
    out.push(blankCue(Math.min(PATTERN_ROWS, left)));
  }
  return out;
}

/**
 * The song's cues split into the part the Timeline addresses (0..lastUsedCue,
 * the rows) and whatever is stored past it. The tail is inert — every word of it
 * is empty — but it is kept so an edit doesn't quietly shorten the cue list, and
 * anything new has to go BEFORE it or it would be off the end of the song.
 */
function baseOutline(song) {
  const map = song.songMap();
  const head = map.entries.map(keepCue);
  const tail = [];
  for (let c = map.entries.length; c < song.cues.length; c++) {
    const lim = cueInfo(song.cues[c]).rowLimit;
    tail.push({ inherit: c, limit: lim, srcLimit: lim, rows: null });
  }
  return { head, tail, map };
}

/**
 * Delete absolute song rows `row0..row1` (inclusive). Everything below them
 * moves UP through the cue grid — cue lengths stay as they are and the music
 * slides past them — so the song ends `n` rows earlier than it did.
 */
export function planDeleteRows(song, row0, row1, opts = {}) {
  const { head, tail, map } = baseOutline(song);
  const r0 = Math.max(0, Math.min(row0, row1));
  const r1 = Math.min(map.totalRows - 1, Math.max(row0, row1));
  if (r1 < r0 || map.totalRows === 0) return null;

  // Whole cues: splicing them out of the order list reads exactly the same and
  // leaves every pattern (and all of its sharing) alone.
  const from = map.entries.findIndex((e) => e.startRow === r0);
  const to = r1 + 1 === map.totalRows
    ? map.entries.length
    : map.entries.findIndex((e) => e.startRow === r1 + 1);
  if (from >= 0 && to > from) {
    const kept = [...head.slice(0, from), ...head.slice(to)];
    if (kept.length === 0) kept.push(blankCue(PATTERN_ROWS));
    return planRowOutline(song, [...kept, ...tail], opts);
  }

  const srcRows = [];
  for (let r = 0; r < map.totalRows; r++) if (r < r0 || r > r1) srcRows.push(r);
  return planRowOutline(song, [...layOntoCues(head, srcRows), ...tail], opts);
}

/**
 * Insert `count` blank rows so they start at absolute row `at`. Everything from
 * there down moves DOWN through the cue grid and the song ends that much later.
 * `at === totalRows` appends to the end.
 */
export function planInsertRows(song, at, count, opts = {}) {
  const n = Math.max(1, count | 0);
  const { head, tail, map } = baseOutline(song);
  const row = clampInt(at, 0, map.totalRows);

  // At a cue boundary the shift is exactly a blank cue in the order list — the
  // music below starts `n` rows later either way — so take the cheap one.
  const boundary = row === map.totalRows
    ? head.length
    : map.entries.findIndex((e) => e.startRow === row);
  if (boundary >= 0) {
    const grown = [...head.slice(0, boundary), ...blankCues(n), ...head.slice(boundary)];
    return planRowOutline(song, [...grown, ...tail], opts);
  }

  const srcRows = [...range(0, row), ...new Array(n).fill(-1), ...range(row, map.totalRows)];
  return planRowOutline(song, [...layOntoCues(head, srcRows), ...tail], opts);
}

/**
 * Insert an empty cue — a whole blank row of patterns — before or after the cue
 * that holds absolute row `atRow`, as long as the cue it is put beside. Pure
 * order-list surgery: it moves nothing through the patterns, which is the point
 * of having it next to the row commands.
 */
export function planInsertCue(song, atRow, before = true, opts = {}) {
  const { head, tail, map } = baseOutline(song);
  if (head.length === 0) return null;
  const row = clampInt(atRow, 0, Math.max(0, map.totalRows - 1));
  let i = map.entries.findIndex((e) => row >= e.startRow && row < e.startRow + e.rowLimit);
  if (i < 0) i = head.length - 1;
  const at = before ? i : i + 1;
  const grown = [...head.slice(0, at), blankCue(head[i].limit), ...head.slice(at)];
  return planRowOutline(song, [...grown, ...tail], opts);
}

/**
 * Where a split at absolute song row `row` would fall: the cue holding it, its
 * index in the song map, and how far into that cue the row lands. Null when
 * there is nothing to split — the row is off the end of the song, or it IS a cue
 * boundary, where the split this would make is the one already there.
 */
export function splitPointAt(song, row) {
  const map = song.songMap();
  const index = map.entries.findIndex(
    (e) => row >= e.startRow && row < e.startRow + e.rowLimit);
  if (index < 0) return null;
  const entry = map.entries[index];
  const local = row - entry.startRow;
  return local > 0 ? { index, entry, local } : null;
}

/**
 * Split the cue holding absolute row `row` in two THERE: it keeps the rows above
 * the split, and a new cue below it holds the rest. The song is not moved — it
 * reads exactly the same top to bottom, every row at the absolute position it
 * was already at — so this is the one command here that changes where the cue
 * boundaries are instead of what plays through them.
 *
 * The head keeps the cue's own patterns, sharing and all: its music is already
 * at the top of them and a shorter cue just stops reading earlier, so nothing
 * another cue still plays whole is touched. Only the TAIL needs patterns of its
 * own — its rows have to start at row 0 of one — and that is the untangling:
 * lanes whose tails read the same rows out of the same pattern go on sharing
 * one copy, and a pattern the head (or anybody else) still plays is never
 * written over.
 *
 * What happens at the END of a cue goes with the tail, which is where that end
 * now is: its HALT and its flow instruction move down, and the head is left
 * carrying nothing but its new length.
 */
export function planSplitCue(song, row, opts = {}) {
  const at = splitPointAt(song, row);
  if (!at) return null;
  const { head, tail } = baseOutline(song);
  const { index, entry, local } = at;
  const first = { ...head[index], limit: local, rows: null, noEnd: true };
  const second = {
    inherit: entry.cue,
    limit: entry.rowLimit - local,
    srcLimit: entry.rowLimit,
    start: entry.startRow + local,
    rows: range(entry.startRow + local, entry.startRow + entry.rowLimit),
  };
  return planRowOutline(song,
    [...head.slice(0, index), first, second, ...head.slice(index + 1), ...tail], opts);
}

/**
 * Cut the cue holding absolute row `row` there, and RE-BAR everything below it:
 * the cue keeps the rows above the cut, the rows below them start a cue of the
 * cut cue's own full length, and the rest of the song is laid back onto the cue
 * lengths that were already there — so a $40-row cue cut at row $20 leaves a cue
 * of $20 followed by a full $40, not the $20 + $20 a split would leave.
 *
 * No music moves and none is lost: the song reads exactly the same top to bottom
 * and is exactly as long as it was. What moves is the GRID, and because it moves
 * under every cue below the cut, every one of them ends up holding a different
 * stretch of music — its events pulled up by the size of the head, its own end
 * topped up out of the cue after it — and each is rebuilt. The song's last cue
 * absorbs the difference and comes out that much shorter.
 *
 * That is the whole difference from planSplitCue, which stops at the tail and
 * touches nothing below it. This one is the expensive half of the pair, and the
 * one to reach for when the music turns out to be written a few rows out of step
 * with the bar lines: it re-bars the song from here on instead of adding a short
 * cue and leaving the step in.
 */
export function planCutCue(song, row, opts = {}) {
  const at = splitPointAt(song, row);
  if (!at) return null;
  const { head, tail, map } = baseOutline(song);
  const { index, entry, local } = at;
  const first = { ...head[index], limit: local, rows: null, noEnd: true };
  // The cue lengths from the cut cue down, re-used in order for the rows that
  // are left. There are exactly `local` fewer rows than slots to hold them, so
  // nothing spills — the shortfall lands in the last cue.
  const below = layOntoCues(head.slice(index), range(entry.startRow + local, map.totalRows));
  return planRowOutline(song, [...head.slice(0, index), first, ...below, ...tail], opts);
}

/**
 * LENGTHEN the whole song ×`factor` — the Patterns view's Lengthen, applied to
 * every cue at once and without dropping anything: song row r moves to row
 * r × factor, with blank rows between. A pattern holds 64 rows, so a cue that
 * no longer fits becomes several: the fewest that divide the factor and hold
 * the cue's rows at an equal length each (a 32-row cue ×2 is one 64-row cue, a
 * 64-row cue ×2 two of them, a 48-row cue ×2 two 48-row ones),
 * cut nearer the top where that would part a pattern loop. A jump aimed at
 * a cue lands on the first of them; its end — HALT, flow — stays with the
 * last. What a row does when it is over (`B`, `C`, the `S $Bx` that ends a loop)
 * it does on the last of its rows, and a pattern delay is on them all, so that
 * every row lasts `factor` times as long. One undo step, like every outline.
 */
export function planLengthenSong(song, factor, opts = {}) {
  const n = clampInt(factor | 0, 1, PATTERN_ROWS);
  const { tail, map } = baseOutline(song);
  if (n < 2 || map.entries.length === 0) return null;
  const out = [];
  const flow = songRows(song);
  for (const e of map.entries) {
    const L = e.rowLimit;
    const rows = [];
    for (let r = 0; r < L; r++) {
      rows.push(e.startRow + r);
      for (let k = 1; k < n; k++) rows.push(-1);
    }
    // k = n always fits (each part is the cue's own length), so this ends.
    let k = 1;
    while (n % k !== 0 || (L * n) / k > PATTERN_ROWS) k++;
    const len = (L * n) / k;
    // A pattern loop goes round within one cue: where a cut would fall inside
    // one that a cue can hold, it is made before the loop, or, the cue beginning
    // with it, after.
    const loops = range(0, L).flatMap((r) => flow[e.startRow + r].loops.map((l) => [(l.from - e.startRow) * n, (r + 1) * n]))
      .filter(([from, to]) => to - from <= PATTERN_ROWS);
    for (let at = 0; at < L * n;) {
      let cut = Math.min(L * n, at + len);
      for (let k = 0, moved = true; moved && k <= 2 * loops.length; k++) { // (loops across each other may leave no good place)
        const parted = loops.find(([from, to]) => from < cut && cut < to && (from > at || to - at <= PATTERN_ROWS));
        moved = parted !== undefined;
        if (moved) cut = parted[0] > at ? parted[0] : parted[1];
      }
      out.push({
        inherit: e.cue, limit: cut - at, srcLimit: L, start: e.startRow,
        rows: rows.slice(at, cut), noEnd: cut < L * n,
      });
      at = cut;
    }
  }
  const plan = planRowOutline(song, [...out, ...tail], { ...opts, stretch: n });
  if (plan) {
    plan.beatScale = { mul: n }; // the row highlights go with the rows
    plan.loopsOff = loopsAstray(song, plan, flow); // loops of more rows than a cue holds now
  }
  return plan;
}

/**
 * SHORTEN the whole song ÷`factor` — the Patterns view's Shorten, applied to
 * every cue at once and closing the gaps it leaves: every factor-th row is
 * kept, the rows between dropped, and the music runs on without the blank
 * tails a per-pattern Shorten would leave. Cues merge back into one the way
 * Lengthen split them: a run of k cues of EQUAL length, k dividing the factor,
 * becomes one cue — the largest such run that divides evenly, else the cue
 * alone — so a song lengthened and then shortened by the same factor reads as
 * it did, on the grid it had. The rows kept are counted from the start of each
 * merged run. A cue a jump lands on always starts a run, as does one with a
 * pattern loop back to its top, and one that ends with a HALT or a flow
 * instruction always ends one, so where the song goes is unchanged.
 *
 * The rows between are not thrown away: each is FOLDED into the row kept above
 * it (patterntools.js foldCellBytes — a note, a volume, a panning, effects,
 * wherever the kept row has room), so a lane volume or a key-off written off
 * the factor's grid still happens (item 390), and a key-off, cut or fade that
 * finds no room goes on to the next kept row rather than being lost.
 *
 * `keepTempo` multiplies the speed by the factor — the song's starting speed
 * and every `A` — so a tick lasts as long as it did and the song plays at the
 * tempo it had, each merged row holding the ticks of the rows it absorbed.
 * Then what a dropped row held happens on its own tick: a note delayed there
 * (`S $Dx`), a key-off meeting a note turned into that note's action
 * (`S $D0ny`). Without it the speed is left alone, and the ticks are the
 * merged row's share of them. The outline entry carries `folds` (per kept row,
 * the dropped rows as {abs, tick}), `rowTicks`, `speedScale` and `tempoScale`;
 * the plan carries the song's new `tickRate` (and `bpm`, when it moved).
 *
 * A merged row then lasts as long as the rows in it, whatever they were (item
 * 449): fewer than the factor at the end of a cue it does not divide or above a
 * jump, or of several speeds, tempi or pattern delays (`lengths` of the outline
 * entry; fitRowLengths writes the speeds that takes). Only a row the song comes
 * to at one speed here and at another there is left at the speed in force.
 *
 * `tempo` says how the tempo is kept: "speed" is `keepTempo` (the speed ×
 * factor, the BPM untouched), "none" leaves both alone, and "bpm" (item 423)
 * moves the speed and then the BPM by one ratio for the whole song
 * (shortenTempoRatio), so that every BPM the song sets stays inside
 * SHORTEN_BPM_MIN…SHORTEN_BPM_MAX: a song at 800 BPM shortened ÷4 comes out
 * at 200 BPM and the same speed, rather than at 800 and four times the speed.
 * Where "speed" would already do that, "bpm" is the same plan. With `retime` a
 * factor of 1 is one too: every row kept, the speeds and tempi alone moved. That
 * and two bounds are for the module exports (src/convert/moduletempo.js):
 * `maxSpeed`, the highest speed, and `onlyLanes`, the lanes there are.
 */
export function planShortenSong(song, factor, opts = {}) {
  const n = clampInt(factor | 0, 1, PATTERN_ROWS);
  const mode = opts.tempo ?? (opts.keepTempo === true ? "speed" : "none");
  const keepTempo = mode === "speed" || mode === "bpm";
  const wide = opts.wide === true;
  const { tail, map } = baseOutline(song);
  const entries = map.entries;
  if (n < (opts.retime ? 1 : 2) || entries.length === 0) return null;
  const infos = new Map(entries.map((e) => [e.cue, cueInfo(song.cues[e.cue])]));
  const targets = new Set();
  for (const e of entries) {
    const f = infos.get(e.cue).flow;
    if (!f) continue;
    if (f.type === INST_JUMP) targets.add(f.arg);
    else if (f.type === INST_GOBACK) targets.add(e.cue - f.arg);
    else if (f.type === INST_SKIP) targets.add(e.cue + f.arg);
  }
  // …and where the rows' own `B` and `C` lead (cue → rows): a run may take a
  // cue in only where those rows fall on its grid, kept rows a jump can land
  // on (planRowOutline points the jumps there).
  const landings = new Map();
  for (const j of rowJumps(song, map, wide)) {
    if (j.cue === null) continue;
    if (!landings.has(j.cue)) landings.set(j.cue, []);
    landings.get(j.cue).push(j.row);
  }
  const ends = (e) => infos.get(e.cue).isHalt || infos.get(e.cue).flow !== null;
  // A pattern loop back to the top of its cue needs that top where it is.
  const flow = songRows(song);
  const loopsToTop = (e) => range(e.startRow, e.startRow + e.rowLimit).some((abs) => flow[abs].loops.some((l) => l.top));
  /** Can entries[i … i+k−1] merge? Equal lengths that divide evenly, no jump
   *  landing inside, nothing ending before the last. */
  const mergeable = (i, k) => {
    if (i + k > entries.length) return false;
    const len = entries[i].rowLimit;
    if ((len * k) % n !== 0) return false;
    for (let j = i + 1; j < i + k; j++) {
      if (entries[j].rowLimit !== len || targets.has(entries[j].cue) || ends(entries[j - 1]) || loopsToTop(entries[j])) return false;
      if ((landings.get(entries[j].cue) ?? []).some((x) => ((j - i) * len + x) % n !== 0)) return false;
    }
    return true;
  };
  // How the rows play: the speed and tempo each is entered at, top to bottom as
  // it reads (`above`), and by every way that leads to it (`states`).
  const rowSpeed = new Array(map.totalRows);
  const rowBusy = new Array(map.totalRows).fill(false); // any lane writes anything
  const rowTicks0 = new Array(map.totalRows);           // tick offsets its cells carry
  const startSpeed = song.tickRate > 0 ? song.tickRate : 6;
  const startBpm = song.bpm > 0 ? song.bpm : 125;
  const above = [];
  flow.reduce((state, row, abs) => {
    above.push(state);
    rowSpeed[abs] = row.speed || state.speed;
    return { speed: rowSpeed[abs], bpm: row.bpm || state.bpm };
  }, { speed: startSpeed, bpm: startBpm });
  const states = keepTempo ? rowStates(flow, { speed: startSpeed, bpm: startBpm }) : null;
  const landed = new Set();          // rows something else than the row above them leads to
  flow.forEach((row, abs) => { for (const to of row.next) if (to !== abs + 1 || row.leaves) landed.add(to); });
  const bpms = new Set([startBpm]);  // every tempo a `T` sets, for the "bpm" mode
  if (mode === "bpm") {
    for (const e of entries) {
      for (let r = 0; r < e.rowLimit; r++) {
        const abs = e.startRow + r;
        for (let ch = 0; ch < MAX_VOICES; ch++) {
          const p = song.cues[e.cue][ch] & PAT_MASK;
          const cell = p === PAT_MASK ? null : song.patterns[p]?.[r];
          if (!cell) continue;
          for (const b of tempiSetBy(cell, wide)) bpms.add(b);
          if (!cellIsBlank(cell, wide)) rowBusy[abs] = true;
          for (const t of tickOffsetsOf(cell, wide)) (rowTicks0[abs] ??= new Set()).add(t);
        }
      }
    }
  }
  /**
   * The merged rows of a run of cues (`all`: its rows, `tops`: where in it each
   * cue began), as {live: the rows it takes in, dead: those that never played,
   * under a jump}. Every factor-th row begins one; and so does, wherever it
   * falls, a row something else than the one above leads to — the start of a
   * pattern loop, where a `B` or `C` lands — and the row after a loop's end. The
   * rows of such a stretch are counted off from the place in it that puts the
   * most notes on kept rows, to the next cue or stretch that is on the grid.
   */
  const mergedRows = (all, tops) => {
    const cells = [];
    for (let x = 0; x < all.length;) {
      let y = x + 1;
      while (y < all.length && !landed.has(all[y]) && !flow[all[y - 1]].leaves && !flow[all[y - 1]].loops.length &&
        !(y % n === 0 && tops.has(y))) y++;
      let first = n;
      if (x % n !== 0) {
        const score = (size) => {
          let folded = 0, rows = 0;
          for (let q = x, end = x + size; q < y; q = end, end += n, rows++) {
            for (let k = q + 1; k < Math.min(end, y); k++) folded += flow[all[k]].notes;
          }
          return [folded, rows, size === n - (x % n) ? 0 : 1];
        };
        for (let size = n - 1; size > 0; size--) if (better(score(size), score(first))) first = size;
      }
      // (A module has one command a cell, and a loop's two want two of them.)
      if (opts.oneCommand && y - x > 1 && y - x <= first && flow[all[y - 1]].loops.some((l) => l.from === all[x])) first = y - x - 1;
      for (let q = x, size = first; q < y; q += size, size = n) cells.push({ live: all.slice(q, Math.min(q + size, y)), dead: [] });
      x = y;
      if (flow[all[y - 1]].leaves) while (x < all.length && x % n !== 0 && !landed.has(all[x])) cells[cells.length - 1].dead.push(all[x++]);
    }
    return cells;
  };
  // The rows kept and the ones folded into each, with how far in (old ticks)
  // each folded row began — none of it depends on the tempo yet.
  const out = [];
  const merged = [];   // every merged row: {live: its rows that play, len, out: the speed after it, bpm}
  const mergedOf = []; // …and which one an old row is in
  for (let i = 0; i < entries.length;) {
    let k = n, cells = null;
    for (; k > 0; k--) {
      if (k > 1 && (n % k !== 0 || !mergeable(i, k))) continue;
      const run = entries.slice(i, i + k);
      cells = mergedRows(run.flatMap((e) => range(e.startRow, e.startRow + e.rowLimit)), new Set(run.map((e) => e.startRow - run[0].startRow)));
      if (cells.length <= PATTERN_ROWS) break;
    }
    const group = entries.slice(i, i + k);
    const o = { rows: [], folds: [], dead: [], spans: [], merged: [] };
    for (const { live, dead } of cells) {
      const m = { live, len: null, out: 0, bpm: 0, again: 0 };
      let at, span;
      if (keepTempo) {
        // Its length: what its rows lasted. Where that depends on the way the
        // song came to it there is no one length, and it is left alone.
        const rows = live.map((abs) => flow[abs]);
        const time = timeOver(rows, above[live[0]]);
        const lens = states[live[0]].map((state) => timeOver(rows, state).len);
        at = time.at; span = time.len;
        m.out = time.speed;
        m.again = time.again;
        if (live.length > 1 && rows.some((row) => row.bpm)) m.bpm = time.bpm;
        if (lens.every((len) => Math.abs(len - lens[0]) < 1e-9)) m.len = lens[0];
      } else {
        at = []; span = 0;
        for (const abs of live) { at.push(span); span += rowSpeed[abs]; }
      }
      o.rows.push(live[0]);
      o.folds.push(live.slice(1).map((abs, j) => ({ abs, since: at[j + 1] })));
      o.dead.push(dead);
      o.spans.push(span);
      o.merged.push(m);
      merged.push(m);
      for (const abs of [...live, ...dead]) mergedOf[abs] = m;
    }
    const last = group[group.length - 1];
    out.push({
      // The LAST cue's place: its end is the group's end, and a jump aimed at
      // any of the others resolves down to it (planRowOutline's newOf).
      inherit: last.cue, limit: o.rows.length, srcLimit: last.rowLimit,
      start: group[0].startRow, ...o,
      absorbs: group.slice(0, -1).map((e) => e.cue),
    });
    i += k;
  }
  // A row left alone plays at the speed it is come to with, so the rows that
  // lead to it must leave that speed behind: they are left alone as well.
  for (let again = true; again;) {
    again = false;
    for (const m of merged) {
      if (m.len === null || m.len === n * m.out) continue;
      const leads = m.live.some((abs) => flow[abs].next.some((to) => {
        const y = mergedOf[to];
        return y !== m && y.len === null && !y.live.some((q) => flow[q].speed);
      }));
      if (leads) { m.len = null; again = true; }
    }
  }
  // The speeds the merged rows want, as multiples of the factor: what the ratio
  // below keeps exact. A row of several speeds (swing) is one of them where a
  // good part of the song is; a few such rows, or one cut short, come out to the
  // nearest tick, and do not choose the ratio for all the others.
  const speeds = new Set();
  const mixed = new Map(); // length → how many rows have it
  for (const m of merged) {
    if (m.len === null || m.len === n * m.out) speeds.add(m.out);
    else mixed.set(m.len, (mixed.get(m.len) ?? 0) + 1);
  }
  for (const [len, count] of mixed) if (count * 20 > merged.length) speeds.add(len / n);
  // One ratio for the whole song: speeds × n·ratio, tempi × ratio. What it
  // has to keep in place: every tick offset a row's cells carry, from where
  // that row begins inside the row it is kept in or folded into.
  let ratio = 1;
  if (mode === "bpm") {
    const offsets = new Set();
    const note = (abs, since) => {
      if (rowBusy[abs] && since > 0) offsets.add(since);
      for (const t of rowTicks0[abs] ?? []) offsets.add(since + t);
    };
    for (const o of out) {
      o.rows.forEach((abs, j) => {
        note(abs, 0);
        for (const f of o.folds[j]) note(f.abs, f.since);
      });
    }
    ratio = shortenTempoRatio(n, startSpeed, startBpm, speeds, bpms, offsets, opts.maxSpeed);
  }
  const scale = keepTempo ? n * ratio : 1;
  const tempoScale = keepTempo ? ratio : 1;
  for (const o of out) {
    // What each merged row needs of the speed and the tempo (fitRowLengths), and
    // the ticks it has: a row left alone, those of the speed in force.
    o.lengths = !keepTempo ? null : o.merged.map((m) => {
      const plain = clampInt(Math.round(m.out * scale), 1, MAX_ROW_SPEED);
      const ticks = m.len === null ? 0 : Math.max(1, Math.round(m.len * ratio));
      return ticks < 1 || ticks > MAX_ROW_SPEED ? null
        : { ticks, plain, bpm: m.bpm && clampInt(Math.round(m.bpm * ratio), BPM_LO, BPM_HI), several: m.live.length > 1, again: m.again };
    });
    o.rowTicks = o.rows.map((abs, j) => o.lengths?.[j]?.ticks ??
      clampInt(Math.round((keepTempo ? o.merged[j].out : rowSpeed[abs]) * scale), 1, MAX_ROW_SPEED));
    o.folds = o.folds.map((list) => list.map((f) => ({
      abs: f.abs,
      // An old tick is `ratio` new ones (the "bpm" mode's may be longer).
      tick: keepTempo ? Math.round(f.since * ratio) : Math.round(f.since / n),
      since: f.since,
    })));
    o.speedScale = scale;
    o.tempoScale = tempoScale;
  }
  // Which note each lane keeps where two meet, and — unless `spill` is false —
  // the ones it cannot keep, moved into lanes the song leaves free.
  planShortenLanes(song, out, map, {
    wide, spill: opts.spill !== false && wide, instruments: opts.instruments ?? null,
    laneCount: opts.laneCount, onlyLanes: opts.onlyLanes, rowSpeed, tickMs: 2500 / (startBpm * ratio),
  });
  const tickRate = clampInt(Math.round(startSpeed * scale), 1, MAX_SONG_SPEED);
  const inTurns = { ...out.inTurns, landed: new Set(merged.flatMap((m, g) => (m.live.some((abs) => landed.has(abs)) ? [g] : []))) };
  const plan = planRowOutline(song, [...out, ...tail], { ...opts, startSpeed: tickRate, inTurns });
  if (plan) {
    plan.beatScale = { div: n }; // the row highlights go with the rows
    plan.spilled = out.spilled ?? 0;
    const live = new Set(merged.flatMap((m) => m.live));
    plan.loopsOff = loopsAstray(song, plan, flow, (abs) => live.has(abs)); // pattern loops no lane had room to say
    plan.lost = out.lost ?? 0;   // struck notes no lane had room for
    plan.early = out.early ?? 0; // …and those a note delay does not reach (past tick 15)
    plan.coarse = out.coarse ?? 0; // …and those 20 ms or more from their time, for any reason
    const top = Math.max(-1, ...(out[0]?.shadowSrc?.keys() ?? []), ...plan.newLanes) + 1;
    if (top > (song.numVoices || 0)) { plan.numVoices = top; plan.changed = true; }
  }
  if (plan && keepTempo) {
    plan.tickRate = tickRate;
    if (plan.tickRate !== song.tickRate) plan.changed = true;
    if (tempoScale !== 1) {
      plan.bpm = clampInt(Math.round(startBpm * tempoScale), BPM_LO, BPM_HI);
      if (plan.bpm !== song.bpm) plan.changed = true;
    }
  }
  return plan;
}

/**
 * The editor state a row plan carries into remapPatternsOp (item 423): the
 * cues' own row highlights follow their cues (`cueFrom`), Lengthen and Shorten
 * scale them and the song's own pair (`beats`, the song's in force — sMet's, or
 * 4/16) with the rows, and the marker follows its row.
 */
export function editorForPlan(doc, song, plan, beats) {
  const marker = doc.songMarker(song);
  const scale = plan.beatScale ?? null;
  return {
    cueFrom: plan.cueFrom,
    scale: scale ?? undefined,
    beats: scale && beats ? { pri: scaleBeat(beats.pri, scale), sec: scaleBeat(beats.sec, scale) } : undefined,
    marker: marker !== null && plan.newRowOf ? plan.newRowOf(marker) ?? undefined : undefined,
  };
}

/**
 * Lay a new row sequence back onto the cue grid: each cue keeps its length and
 * takes the next slice of `srcRows`. A cue whose rows are still exactly its own
 * comes out unchanged (a delete at the very end only shortens the last cue's
 * LEN); a cue the sequence runs out inside is the song's new last cue and the
 * ones after it are gone; anything left over at the bottom lengthens the last
 * cue as far as a pattern allows and then becomes fresh cues.
 */
function layOntoCues(head, srcRows) {
  const out = [];
  let p = 0;
  for (const e of head) {
    if (p >= srcRows.length) break; // the song ended above this cue
    const take = Math.min(e.limit, srcRows.length - p);
    const rows = srcRows.slice(p, p + take);
    p += take;
    // "Unchanged" is about the ROWS, not the length: a cue still playing its own
    // rows from the top needs no pattern work even if it now stops earlier,
    // which is what makes a delete at the end of the song only a LEN edit.
    const own = rows.every((r, j) => r === e.start + j);
    out.push({ ...e, limit: take, rows: own ? null : rows });
  }
  if (p < srcRows.length && out.length > 0) {
    const last = out[out.length - 1];
    if (last.limit < PATTERN_ROWS) {
      const take = Math.min(PATTERN_ROWS - last.limit, srcRows.length - p);
      const base = last.rows ?? range(last.start, last.start + last.limit);
      last.rows = [...base, ...srcRows.slice(p, p + take)];
      last.limit += take;
      p += take;
    }
  }
  while (p < srcRows.length) {
    const take = Math.min(PATTERN_ROWS, srcRows.length - p);
    out.push({ inherit: null, srcLimit: 0, start: -1, limit: take,
      rows: srcRows.slice(p, p + take) });
    p += take;
  }
  if (out.length === 0) out.push(blankCue(PATTERN_ROWS));
  return out;
}

/** Take a kept cell's note part off it — its volume and panning columns and
 *  its note effects — leaving the lane's and the song's (Shorten's spill: they
 *  acted on a note now on a shadow lane). The note column is not touched. */
function stripNotePart(b, wide) {
  const blank = BLANK_BYTES[wide ? "wide" : "narrow"] ??= emptyPatternBytes(wide);
  b[3] = blank[3]; b[4] = blank[4];
  if (wide) { b[8] = blank[8]; b[9] = blank[9]; }
  for (const s of wide ? [5, 10] : [5]) {
    if (b[s] && effectScope(b[s], b[s + 2], b[s + 1]) === "note") { b[s] = 0; b[s + 1] = 0; b[s + 2] = 0; }
  }
}

/** End the note a cell plays at `end.tick` with action `end.n` (`S $Dxny`),
 *  in its delay's slot or a free one; not when it has an action already. */
function endNoteAt(b, wide, end, rowTicks) {
  const slots = wide ? [5, 10] : [5];
  const ds = slots.find((s) => b[s] === EFFECT_S && (b[s + 2] >>> 4) === 0xd);
  const x = ds !== undefined ? b[ds + 2] & 0x0f : 0;
  if (ds !== undefined && (b[ds + 1] & 0x0f)) return;
  const y = Math.min(end.tick - x, Math.min(15, rowTicks - 1) - x, 15);
  if (y < 1) return;
  const at = ds ?? slots.find((s) => !b[s] && !b[s + 1] && !b[s + 2]);
  if (at === undefined) return;
  b[at] = EFFECT_S; b[at + 1] = (end.n << 4) | y; b[at + 2] = 0xd0 | x;
}

/** Whether a cell image glides to its note (`G`, `L`) rather than striking it. */
function glidesIn(b, wide) {
  return (wide ? [5, 10] : [5]).some((s) => b[s] === 0x10 || b[s] === 0x15);
}

/** The note delay `S $Dx` a cell image carries (the first slot that has one), or 0. */
function delayTicksOf(b, wide) {
  for (const s of wide ? [5, 10] : [5]) {
    if (b[s] === EFFECT_S && (b[s + 2] >>> 4) === 0xd) return b[s + 2] & 0x0f;
  }
  return 0;
}

/** The tick of its row that a cell image's note column acts on: the note delay's,
 *  or the one a key-off names with `^ $ddrr`, which holds nothing else back. */
const eventTicksOf = (b, wide) => delayTicksOf(b, wide) || keyOffTicksOf(b, 0, wide);

const EFFECT_D = 0x0d, EFFECT_E = 0x0e, EFFECT_F = 0x0f, EFFECT_G = 0x10, EFFECT_L = 0x15;
/** The slides of a level: the note's volume, and what the lane or the song
 *  keeps — lane volume, lane pan and global volume (`N`, `P`, `W`). */
const LANE_SLIDES = new Set([0x17, 0x19, 0x20]);
const LEVEL_SLIDES = new Set([EFFECT_D, ...LANE_SLIDES]);
/** The glide commands: pitch slides down and up, tone portamento, its
 *  continuation with a volume slide, and the slides of a level. */
const GLIDE_OPS = new Set([EFFECT_E, EFFECT_F, EFFECT_G, EFFECT_L, ...LEVEL_SLIDES]);
/** `Z $D000`, which pauses a tone portamento: written with the glides, since a
 *  row merged of a glide and its pause glides, and rests on the row after. */
const PAUSE = [0x23, 0x00, 0xd0];
const pausesAt = (b, s) => PAUSE.every((v, k) => b[s + k] === v);
const glideAt = (b, s) => GLIDE_OPS.has(b[s]) || pausesAt(b, s);
const hasGlide = (b, wide) => (wide ? [5, 10] : [5]).some((s) => glideAt(b, s));
/** A glide that reads its effect memory: any `L`, or a level slide of $00xx,
 *  or `E`/`F`/`G` $0000. */
const glideUsesMemory = (b, wide) => (wide ? [5, 10] : [5]).some((s) =>
  b[s] === EFFECT_L || (LEVEL_SLIDES.has(b[s]) ? !b[s + 2] : GLIDE_OPS.has(b[s]) && !b[s + 1] && !b[s + 2]));

/** A level slide's argument byte as {fine, by}: steps up (+) or down (−), once
 *  or every tick, or null where it names both ways at once. */
function levelStep(v) {
  const hi = v >>> 4, lo = v & 0x0f;
  if (hi && lo && hi !== 0x0f && lo !== 0x0f) return null;
  if (lo === 0x0f && hi) return { fine: true, by: hi };
  if (hi === 0x0f && lo) return { fine: true, by: -lo };
  return { fine: false, by: hi || -lo };
}

/**
 * The level slides `op` of one merged row as one, going as far as they went
 * (shortenGlides does the same for a pitch): a step every tick where a whole
 * number of them comes within a fifth of it, else — a slide too short for the
 * row's ticks — the whole of it at once, as a fine slide. One that crosses the
 * level's whole range keeps its speed instead: where it ends is the end.
 * `args`: [{v: the argument byte, s: the row's old speed}].
 */
function mergeLevelSlides(op, args, slideTicks, oldPerNew) {
  let net = 0, fastest = 0, anyCoarse = false;
  for (const { v, s } of args) {
    const step = levelStep(v);
    if (!step) return [op, 0, args[0].v]; // up and down at once: as it stands
    // (`D` by $F moves on the row's first tick as well.)
    const ticks = step.fine ? 1 : Math.max(0, s - 1) + (op === EFFECT_D && Math.abs(step.by) === 15 ? 1 : 0);
    net += step.by * ticks;
    if (!step.fine) { anyCoarse = true; if (Math.abs(step.by) > Math.abs(fastest)) fastest = step.by; }
  }
  if (!net) return null;
  const size = Math.abs(net), byte = (n) => (net > 0 ? n << 4 : n);
  if (anyCoarse && slideTicks > 0) {
    const n = clampInt(Math.round(size >= 64 && op !== 0x19 && op !== 0x20 ? Math.abs(fastest) * oldPerNew : size / slideTicks), 1, 15);
    if (size >= 64 || size > 14 || Math.abs(n * slideTicks - size) <= size / 5) return [op, 0, byte(n)];
  }
  const n = Math.min(size, net > 0 ? 15 : 14);
  return [op, 0, net > 0 ? (n << 4) | 0x0f : 0xf0 | n];
}

/**
 * The glides of one merged row on one lane, rescaled (item 423). A coarse
 * slide (`E`/`F` $0001…$EFFF) and a tone portamento (`G`, and `L`'s) move
 * their amount on every tick of their row but the first, a fine slide
 * (`E`/`F` $Fxxx) once on the first: what the rows a merged row took in did
 * over their own ticks is a DISTANCE, and the merged row covers it over its
 * own `rowTicks` — so a glide reaches where it reached, when it did, whatever
 * Factor and Tempo did to the ticks. Copied as written, a slide in a row of
 * twice the ticks went more than twice as far. Memory recalls ($0000, `L`) are
 * resolved with the lane's memories as each row played them (`list[k].ef`,
 * `.g`), and what comes out is always spelled out, since the merged song
 * remembers other values. A portamento stops at its note, so it is not a
 * distance like a slide: one that got there (`port`, from following the
 * lane's pitch) keeps its speed, in the new ticks' length (`oldPerNew`, old
 * ticks to a new one), and arrives when it did; one that did not covers the
 * distance it went. `list`: [{c: {b, s (the row's old speed)}, ef, g, port}];
 * `struck`: the entry whose STRUCK note the merged cell plays, or null — a
 * portamento then becomes a slide (a G beside a struck note would make the
 * note its target and never strike it). A volume slide (`D`, `L`'s too) is
 * merged alike (mergeLevelSlides), and so are the lane's own and the song's
 * (`N`, `P`, `W`), from `rows`: every row of the merged one, whichever lane its
 * note went to. `startOf(x)`: the tick a portamento's
 * target note now sounds on; `held`: the tick the merged cell begins on, its
 * note's delay, which leaves a slide the ticks after it. Returns the
 * effects to write in place of the row's E, F, G and L: a slide (E or F, one
 * for the net distance; fine where the row has no coarse slide and it fits),
 * a portamento (G), and the level slides.
 */
function shortenGlides(list, rowTicks, oldPerNew, wide, struck, startOf, held = 0, rows = list) {
  let coarse = 0, fine = 0, port = 0, portFrom = 0, anyPort = false, anyCoarse = false;
  // What the lane's pitch says the portamentos did: how far, in how many of
  // their ticks, and whether they got to the note (null: not known).
  let moved = 0, used = 0, reached = false, known = true, anyPortSpeed = 0;
  const out = [];
  const levels = new Map(); // level slide → [{v, s}]
  const level = (op, v, x) => { if (v) (levels.get(op) ?? levels.set(op, []).get(op)).push({ v, s: x.c.s }); };
  for (const x of rows) {
    for (const s of wide ? [5, 10] : [5]) if (LANE_SLIDES.has(x.c.b[s])) level(x.c.b[s], x.c.b[s + 2] || (x.lv[x.c.b[s]] ?? 0), x);
  }
  for (const x of list) {
    if (x.laneOnly) continue;
    const b = x.c.b;
    const ticks = Math.max(0, x.c.s - 1);
    for (const s of wide ? [5, 10] : [5]) {
      const op = b[s], arg = b[s + 1] | (b[s + 2] << 8);
      if (op === EFFECT_E || op === EFFECT_F) {
        const raw = arg || x.ef;
        if (!raw) continue;
        const sign = op === EFFECT_E ? -1 : 1;
        if ((raw & 0xf000) === 0xf000) fine += sign * (raw & 0x0fff);
        else { coarse += sign * raw * ticks; anyCoarse = true; }
      } else if (op === EFFECT_G || op === EFFECT_L) {
        const speed = op === EFFECT_G ? (arg || x.g) : x.g;
        if (op === EFFECT_L) level(EFFECT_D, b[s + 2] || (x.lv[EFFECT_L] ?? 0), x);
        if (!speed) continue;
        // The merged cell strikes its note: no portamento may go beside it. A
        // glide that followed the strike becomes a slide over the distance it
        // went (where the lane's pitch says), and is otherwise left out.
        if (struck) {
          // …but not a portamento that jumped (a tick, or none): that was a
          // note change without a strike, and a slide smeared over the whole
          // row is further from it than the note held.
          if (x.port?.moved && x.port.ticks >= 2) { coarse += x.port.dir * x.port.moved; anyCoarse = true; }
          continue;
        }
        // A portamento to ANOTHER note than the merged cell's (its target was
        // a row the cell could not keep) is not this row's to time.
        const word = b[0] | (b[1] << 8);
        if (anyPort && word >= 0x20) continue;
        if (!anyPort) portFrom = startOf(x);
        port += speed * ticks;
        anyPort = true;
        if (!anyPortSpeed) anyPortSpeed = speed;
        if (!x.port) known = false;
        else if (!reached) { moved += x.port.moved; used += x.port.ticks; reached = x.port.reached; }
      } else if (op === EFFECT_D) {
        level(op, b[s + 2] || (x.lv[op] ?? 0), x);
      }
    }
  }
  const slideTicks = rowTicks - 1 - held;
  for (const [op, args] of levels) {
    const fx = mergeLevelSlides(op, args, slideTicks, oldPerNew);
    if (fx) out.push(fx);
  }
  if (anyCoarse && slideTicks > 0) {
    const net = coarse + fine;
    if (net) {
      const a = clampInt(Math.round(Math.abs(net) / slideTicks), 1, 0xefff);
      out.unshift([net < 0 ? EFFECT_E : EFFECT_F, a & 0xff, a >>> 8]);
    }
  } else if (fine || coarse) {
    const net = coarse + fine;
    if (Math.abs(net) <= 0x0fff) {
      out.unshift([net < 0 ? EFFECT_E : EFFECT_F, Math.abs(net) & 0xff, 0xf0 | (Math.abs(net) >>> 8)]);
    } else if (slideTicks > 0) {
      const a = clampInt(Math.round(Math.abs(net) / slideTicks), 1, 0xefff);
      out.unshift([net < 0 ? EFFECT_E : EFFECT_F, a & 0xff, a >>> 8]);
    }
  }
  if (anyPort) {
    // A portamento that got to its note keeps its speed — in the new ticks'
    // length — so it gets there when it did, and its note stops it as before;
    // one that did not goes as far as it went, by the end of the row.
    const span = Math.max(1, rowTicks - 1 - portFrom);
    // (One already at its note moved nothing: it keeps its own speed.)
    const speed = known && reached
      ? (used > 0 ? (moved / used) * oldPerNew : anyPortSpeed * oldPerNew)
      : (known ? moved : port) / span;
    const g = clampInt(Math.round(speed), 1, 0xffff);
    out.unshift([EFFECT_G, g & 0xff, g >>> 8]);
  }
  return out;
}

const EFFECT_B = 0x0b, EFFECT_C = 0x0c, EFFECT_M = 0x16, EFFECT_COLON = 0xba;
/** The song's commands that act on the row they stand on, from its first tick:
 *  the mixer's flags, speed, tempo and global volume (`1`, `A`, `T`, `V`, `W`).
 *  The rest act at the row's end or on the lane alone. */
const ON_THE_ROW = new Set([0x01, EFFECT_A, 0x1d, 0x1f, 0x20]);

/**
 * Every row of the song (top to bottom, as the song map reads it) that jumps
 * with `B` (to a cue) or `C` (to a row of the next cue), the two combined as
 * the engine combines them — on any lanes, the lowest lane's argument winning
 * each (TAUD_NOTE_EFFECTS.md, B and C). [{abs, cue (where it lands), row}]
 * with the lanes and slots that carry them: {b: [ch, slot] | null, c: …}.
 */
function rowJumps(song, map, wide) {
  const out = [];
  for (const e of map.entries) {
    for (let r = 0; r < e.rowLimit; r++) {
      let b = null, c = null;
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = song.cues[e.cue][ch] & PAT_MASK;
        const cell = p === PAT_MASK ? null : song.patterns[p]?.[r];
        if (!cell) continue;
        for (const s of wide ? [5, 10] : [5]) {
          const op = wide ? cell.getByteWide(s) : cell.getByte(s);
          if (op !== EFFECT_B && op !== EFFECT_C) continue;
          const arg = wide ? cell.getByteWide(s + 1) | (cell.getByteWide(s + 2) << 8) : cell.getByte(s + 1) | (cell.getByte(s + 2) << 8);
          if (op === EFFECT_B && !b) b = { ch, slot: s, arg };
          if (op === EFFECT_C && !c) c = { ch, slot: s, arg };
        }
      }
      if (!b && !c) continue;
      const cue = b ? b.arg : e.cue + 1;
      const dest = map.entries[cue];
      // A `C` past the destination's rows starts it at row 0. A jump past the
      // song's last cue (a `C` in it, a `B` beyond) leaves the song: `cue` null.
      const row = !c || !dest || c.arg >= dest.rowLimit ? 0 : c.arg;
      out.push({ abs: e.startRow + r, from: e.cue, cue: dest ? cue : null, row, b, c });
    }
  }
  return out;
}

const SENTINEL_TO_ACTION = { 1: 0, 2: 1, 3: 3, 4: 1 }; // key-off, cut, fade, fast fade (a cut, the nearest) → `S $Dxny`'s n
const NNA_TO_SENTINEL = { 0: 1, 1: 2, 3: 3, 4: 1 };  // a New Note Action as a sentinel (continue: none)

/** Whether a cell image's note column holds anything. */
const noteColumnBusy = (b) => b[0] !== 0 || b[1] !== 0 || b[2] !== 0;

/** The tick of `x` old ticks into a cell of merged row `r` of outline entry
 *  `o` — kept (`fold` null) or folded — exactly as the fold places it. */
function newTickAt(o, r, fold, x) {
  const t = !fold
    ? (o.tempoScale !== 1 ? Math.round(x * o.tempoScale) : x)
    : (o.tempoScale !== 1 ? Math.round((fold.since + x) * o.tempoScale) : fold.tick + x);
  return clampInt(t, 0, Math.min(15, (o.rowTicks?.[r] ?? 16) - 1));
}

/** A shadow cell's effects, with the key-off, cut or fade that ends its note
 *  on tick `endAt`: a delayed word, or — where the cell does something else as
 *  well, which a delay would hold back with it — the note's own action
 *  (`S $D0ny`). `then`: what ends its release a few ticks later, {n: an action,
 *  tick}. Mutates the image `b`. */
function endShadowCell(b, fx, endAt, then = null) {
  if (then) return [[EFFECT_S, (then.n << 4) | (then.tick - endAt), 0xd0 | endAt], ...fx];
  if (!endAt) return fx;
  const action = SENTINEL_TO_ACTION[b[0]];
  const alone = !fx.length && ((b[8] >>> 4) & 7) === 3 && b[3] === 0 && (b[8] & 0x0f) === 3 && b[4] === 0;
  if (alone || action === undefined) return [[EFFECT_S, 0, 0xd0 | endAt], ...fx];
  b[0] = 0;
  return [[EFFECT_S, (action << 4) | endAt, 0xd0], ...fx];
}

/** Whether shadow `st` can take a note in merged row `g` with nothing cut short:
 *  what it played has ended in an earlier row. */
const isFree = (st, g) => st.busy < g;
/** …and where its last note ends in this very row, started in an earlier one,
 *  so that it could make way for one here. */
const endsHere = (st, g) => st.busy === g && st.last !== null && st.last.c.g < g;
/** Shadow `st` plays `e` from now on. */
function takeNote(st, e) {
  st.last = e;
  st.busy = e.next ? e.next.c.g : Infinity;
}
const byNearness = (ch) => (a, b) => Math.abs(a - ch) - Math.abs(b - ch) || a - b;

/**
 * Shorten's spilled notes in shadow lanes that belong to one lane each for the
 * whole song: the `free` lanes go to the `plans` that lose the most notes,
 * nearest first, and what is left to those whose spilled notes get in each
 * other's way. Returns {placed: event → lane, cut: event → the event it makes
 * way for in the row it would end in, centred, lost, turns: lane → [{from, src,
 * ahead: that row is the one before the note}]}.
 */
function dedicate(plans, free, spillable) {
  const pool = free.slice();
  const shadowsOf = new Map();
  const take = (P, count) => {
    const got = shadowsOf.get(P) ?? [];
    for (; count > 0 && pool.length; count--) {
      pool.sort(byNearness(P.ch));
      got.push(pool.shift());
    }
    if (got.length) shadowsOf.set(P, got);
  };
  for (const P of [...plans].sort((a, b) => b.extra.filter(spillable).length - a.extra.filter(spillable).length)) take(P, P.need);
  // With this many shadows each of its notes could end just where it did.
  const wishOf = (P) => {
    const st = [];
    for (const e of P.extra) {
      if (!spillable(e)) continue;
      const at = st.findIndex((x) => x.last.next === e || isFree(x, e.c.g));
      if (at < 0) st.push({});
      takeNote(st[at < 0 ? st.length - 1 : at], e);
    }
    return st.length;
  };
  for (const P of plans) if (shadowsOf.has(P)) take(P, wishOf(P) - shadowsOf.get(P).length);
  const placed = new Map(), cut = new Map(), turns = new Map();
  let lost = 0;
  for (const P of plans) {
    const state = (shadowsOf.get(P) ?? []).sort((a, b) => a - b).map((lane) => ({ lane, last: null, busy: -1 }));
    for (const st of state) turns.set(st.lane, [{ from: 0, src: P.ch }]);
    for (const e of P.extra) {
      if (!spillable(e)) continue;
      const g = e.c.g;
      // The shadow whose last note this one ends takes it (its own trigger is
      // that note's New Note Action, as on the lane); else an idle one; else one
      // whose note came in an earlier row and ends in this one.
      const st = state.find((x) => x.last?.next === e && x.last.c.g < g) ?? state.find((x) => isFree(x, g)) ??
        state.find((x) => x.last && x.last.c.g < g);
      if (!st) { lost++; continue; }
      if (st.last && st.last.next !== e && st.busy === g) cut.set(st.last, e);
      placed.set(e, st.lane);
      takeNote(st, e);
    }
  }
  return { placed, cut, centred: new Set(), lost, turns };
}

/** Whether an instrument places `note` itself, whatever the note before it was
 *  panned to: "yes", "no", or "some" where its patches there do not agree. */
function ownPan(inst, note) {
  if (!inst) return "no";
  if (inst.isMeta) return "some";
  const own = (inst.panEnvLoop >> 7) & 1 ? "yes" : "no";
  const at = (inst.extraPatches ?? []).filter((p) => pitchInRange(note, p.pitchStart, p.dLo, p.pitchEnd, p.dHi));
  const placing = at.filter((p) => p.defaultPan !== 0xff).length;
  return placing === 0 ? own : placing === at.length ? "yes" : "some";
}

/** The effects a note leaves nothing behind of on its lane: it slides, shakes,
 *  repeats or places itself, and the next note starts as if it had not been. */
const LEAVES_NOTHING = new Set([0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x18, 0x1a, 0x1b, 0x1e, 0x22]);
/** …and those of them that, without an argument, repeat the last they had. */
const RECALLS = new Set([0x11, 0x12, 0x13, 0x14, 0x1a, 0x1b, 0x1e, 0x22]);

/**
 * What decides whether a shadow lane may pass from one lane's notes to
 * another's: `live`, the lane settings in play (lane volume `M`, lane pan
 * `S $80xx`), which the shadow then has to say anew; `fixed`, the lanes whose
 * settings slide or lie in space, which no one command says; and of a note,
 * whether it leaves something of its own behind (`marks`), needs what stood
 * there before (`recalls`), or how its instrument places it (`pans`: "no",
 * "yes", or "some" of its patches).
 */
function turnFacts(song, plans, instruments, wide) {
  const slots = wide ? [5, 10] : [5];
  const live = new Set(), fixed = new Set();
  const marks = new Set(), recalls = new Set(), moved = new Set();
  for (const P of plans) {
    let e = null;
    for (const c of P.cells) {
      if (c.ev) e = c.ev;
      if (e && ((c.b[8] & 0x0f) !== 3 || c.b[4] !== 0 || c.b[9] !== 0)) moved.add(e);
      for (const s of slots) {
        const op = c.b[s], sub = c.b[s + 2] >>> 4;
        if (!op) continue;
        const scope = effectScope(op, c.b[s + 2], c.b[s + 1]);
        if (scope === "lane") {
          if (op === EFFECT_M) live.add(EFFECT_M);
          else if (op === EFFECT_S) live.add(EFFECT_S);
          else fixed.add(P);
        } else if (scope === "note" && e) {
          if (op === EFFECT_S ? sub !== 0xc && sub !== 0xd : !LEAVES_NOTHING.has(op)) marks.add(e);
          if (RECALLS.has(op) && !c.b[s + 1] && !c.b[s + 2]) recalls.add(e);
        }
      }
    }
  }
  return { live, fixed, marks, recalls, moved, pans: (e) => ownPan(instruments?.[e.laneInst], e.word) };
}

/**
 * Shorten's spilled notes in shadow lanes that take turns: a lane idle since
 * its last note ended, whosever that was, plays the next one that needs it, so
 * a lane busy only in its chorus keeps none of them for the rest of the song.
 * In time order, the notes over soonest first: its own lane's shadow before any
 * other, one not used yet before one that is, and of those the one idle longest,
 * whose last note has had the longest to ring. A lane that changes hands says its
 * new lane's volume and pan (planRowOutline), in the note's own cell or, two
 * commands beside a delay being one too many, in the row before. `early`: rather
 * end a note a little early than take another lane. Returns what `dedicate` does.
 */
function takeTurns(plans, free, spillable, facts, early) {
  const pool = free.slice();
  const shadows = []; // {lane, P: whose turn, last, busy, marked, panned, fixed}
  const placed = new Map(), cut = new Map(), centred = new Set(), turns = new Map();
  const notes = plans.flatMap((P) => P.extra.filter(spillable).map((e) => ({ P, e })))
    .sort((a, b) => a.e.c.g - b.e.c.g || (a.e.next?.c.g ?? Infinity) - (b.e.next?.c.g ?? Infinity) || a.P.ch - b.P.ch || a.e.c.t - b.e.c.t);
  let lost = 0;
  for (let at = 0; at < notes.length;) {
    const g = notes[at].e.c.g;
    let row = [];
    for (; at < notes.length && notes[at].e.c.g === g; at++) row.push(notes[at]);
    // A lane that goes on with its own notes asks nothing of the others.
    row = row.filter(({ P, e }) => {
      const st = shadows.find((x) => x.P === P && x.last.next === e && x.last.c.g < g) ??
        shadows.find((x) => x.P === P && isFree(x, g));
      if (st) put(st, P, e);
      return !st;
    });
    for (const { P, e } of row) {
      const makesWay = () => shadows.find((x) => x.P === P && endsHere(x, g));
      const unused = () => {
        if (!pool.length) return undefined;
        const st = { lane: pool.sort(byNearness(P.ch)).shift(), P, last: null, busy: -1, marked: false, panned: false, fixed: facts.fixed.has(P) };
        shadows.push(st);
        turns.set(st.lane, [{ from: 0, src: P.ch }]);
        return st;
      };
      const passes = (st, there) => there && canPass(st, P, e, g);
      const idle = () => shadows.filter((x) => passes(x, isFree(x, g))).sort((a, b) => a.busy - b.busy)[0];
      const st = (early ? makesWay() : undefined) ?? unused() ?? idle() ?? makesWay() ??
        shadows.find((x) => passes(x, endsHere(x, g)));
      if (st) put(st, P, e); else lost++;
    }
  }
  /** Whether what `st` holds of its last lane can be said anew for `e` of `P`. */
  function canPass(st, P, e, g) {
    if (st.marked || st.fixed || facts.fixed.has(P) || facts.recalls.has(e)) return false;
    if (st.panned && !e.pan && !hasPan(e) && facts.pans(e) === "some") return false;
    return facts.live.size <= 1 || st.busy < g - 1;
  }
  function hasPan(e) { return (e.c.b[8] & 0x0f) !== 3 || e.c.b[4] !== 0 || e.c.b[9] !== 0; }
  function put(st, P, e) {
    const g = e.c.g;
    if (st.last && st.last.next !== e && st.busy === g) cut.set(st.last, e);
    if (st.P !== P) {
      st.passed = true;
      const ahead = facts.live.size > 1;
      turns.get(st.lane).push({ from: ahead ? g - 1 : g, src: P.ch, ahead });
      st.P = P;
    }
    // The note before may have left the lane's notes panned.
    if (st.passed && st.panned && !e.pan && !hasPan(e) && facts.pans(e) === "no") centred.add(e);
    if (e.pan || facts.moved.has(e) || facts.pans(e) !== "no") st.panned = true;
    if (facts.marks.has(e)) st.marked = true;
    placed.set(e, st.lane);
    takeNote(st, e);
  }
  return { placed, cut, centred, lost, turns, live: facts.live };
}

/**
 * Shorten song, lane by lane (item 423): where a merged row has more notes on
 * a lane than the lane can play — one a row — which stays, and where the rest
 * go. Sets on every outline entry `laneMarks` (lane → {key, rows: row → mark},
 * read by planRowOutline's fold: `win`, `skip`, `out`, `keptOut`, `end`) and
 * `shadows` (shadow lane → {src, rows: row → {bytes, fx}}), and `out.spilled`.
 *
 * SPILLING (on unless `spill` is false; format 3 only, where a cell has two
 * effect slots). A note the lane cannot keep is played on a SHADOW lane — one
 * the song leaves empty from end to end — which copies every lane volume and
 * lane pan command of its lane (planRowOutline), so it sounds where and as loud
 * as its lane does. A shadow belongs to one lane for the whole song, the nearest
 * (`dedicate`), unless that leaves notes without one or cuts some short: then the
 * shadows take turns between the lanes, note by note (`takeTurns`). The note keeps its tick,
 * spells out the instrument and volume it would have inherited, and takes its
 * note effects and those of the rows after it up to the next event on its
 * lane, as the volume and panning columns there — they acted on it. It ends
 * as it did: the lane's note at its tick by that note's New Note Action
 * (`S $Dxny` on the lane), it by the next event on its lane — the next note's
 * New Note Action, or the key-off, cut or fade written there — and a shadow
 * lane plays one note at a time, so a lane that loses two notes in one row has
 * two shadows, and one with a note on every row, where each spilled note ends
 * in the row the next one is in. (Where the lanes do not go round for that, it
 * ends a tick before that row, or as the next one starts.) With spilling the kept row's note always stays: nothing has to
 * give way. A note is not spilled when its row carries a ditto or a symbol
 * command, or the next event on its lane is a glide to it, an interrupt
 * marker or an instrument alone; nor when no lane is free.
 *
 * WITHOUT spilling (or where it could not), the note that SOUNDS longest
 * stays — a grace note gives way to the held note after it, an even run keeps
 * the kept rows' notes. Only a struck note of the kept note's own instrument
 * (or of none named) takes its place; a glide target (`G`, `L`) never does — it
 * is the kept note going on; a kept key-off, cut or fade gives way to any
 * struck note (the note it ended is still ended, a row late, by the next).
 * Measured on a MIDI conversion (Route 203) and a tracker module (town).
 */
function planShortenLanes(song, out, map, { wide, spill, instruments, laneCount, onlyLanes, rowSpeed, tickMs }) {
  const rowOwner = new Array(map.totalRows);
  for (const e of map.entries) for (let r = 0; r < e.rowLimit; r++) rowOwner[e.startRow + r] = e;
  const bytesAt = (abs, ch) => {
    const e = rowOwner[abs];
    if (!e) return null;
    const p = song.cues[e.cue][ch] & PAT_MASK;
    const cell = p === PAT_MASK ? null : song.patterns[p]?.[abs - e.startRow];
    return cell ? cellBytes(cell, wide) : null;
  };
  // Any lane the project has room for, past the song's own count too (a
  // converted song's count is its source's; the plan raises it).
  const lanes = Math.min(MAX_VOICES, laneCount ?? NUM_VOICES);
  // Free lanes: nothing in them anywhere in the song.
  const blank = emptyPatternBytes(wide).subarray(0, cellStride(wide));
  const isBlank = (b) => b.every((v, k) => v === blank[k]);
  const free = [];
  for (let ch = 0; ch < lanes; ch++) {
    let used = false;
    for (const w of song.cues) {
      const p = w[ch] & PAT_MASK;
      if (p === PAT_MASK || !song.patterns[p]) continue;
      if (song.patterns[p].some((c) => !isBlank(cellBytes(c, wide)))) { used = true; break; }
    }
    if (!used && (!onlyLanes || onlyLanes.includes(ch))) free.push(ch);
  }
  const nnaOf = (slot) => instruments?.[slot]?.newNoteAction ?? 1;
  const defVolOf = (slot) => {
    const v = instruments?.[slot]?.defaultNoteVolume;
    return v === undefined ? null : v || 0x3f;
  };

  // Merged row by its number in the song → its entry and row there.
  const rowAt = out.flatMap((o, i) => o.rows.map((_, r) => ({ i, r })));

  // Every lane's cells in play order, and its note-column events.
  const plans = [];
  for (let ch = 0; ch < lanes; ch++) {
    const cells = []; // {i, r, fold (null = kept), since, b, t (old ticks), g (global row)}
    let T = 0, g = 0;
    out.forEach((o, i) => {
      o.rows.forEach((abs, r) => {
        const list = [{ abs, fold: null, since: 0 }, ...o.folds[r].map((f) => ({ abs: f.abs, fold: f, since: f.since }))];
        for (const c of list) {
          const b = bytesAt(c.abs, ch);
          if (b) {
            cells.push({ i, r, fold: c.fold, since: c.since, b, t: T + c.since + eventTicksOf(b, wide), g,
              s: rowSpeed[c.abs] ?? 6 });
          }
        }
        T += o.spans[r] ?? 0;
        g++;
      });
    });
    if (!cells.some((c) => noteColumnBusy(c.b) || hasGlide(c.b, wide))) continue;
    const events = [];
    let inst = 0, vol = null, pan = null;
    for (const c of cells) {
      const b = c.b;
      // What the lane's next note would inherit: instrument, volume, panning.
      const vs = wide ? (b[8] >>> 4) & 7 : 3;
      if (noteColumnBusy(b)) {
        const word = b[0] | (b[1] << 8);
        // An instrument with a panning of its own places its note anew.
        if (b[2] && word >= 0x20 && !glidesIn(b, wide) && ownPan(instruments?.[b[2]], word) === "yes") pan = null;
        c.ev = { c, word, inst: b[2], glide: glidesIn(b, wide), struck: word >= 0x20 && !glidesIn(b, wide),
          sentinel: word >= 1 && word <= 4 ? word : 0, laneInst: b[2] || inst, vol, pan };
        events.push(c.ev);
        if (b[2]) { inst = b[2]; if (c.ev.struck) vol = defVolOf(b[2]); }
      }
      if (wide && vs === 0) vol = b[3];
      if (wide && (b[8] & 0x0f) === 0) pan = [b[4], b[8] & 0x8f, b[9]];
    }
    for (let k = 0; k < events.length; k++) events[k].next = events[k + 1] ?? null;
    // A note sounds until the next thing in its column that is not a glide.
    let end = T;
    for (let k = events.length - 1; k >= 0; k--) {
      events[k].dur = end - events[k].c.t;
      if (!events[k].glide) end = events[k].c.t;
    }
    plans.push({ ch, cells, events });
  }

  // Per lane: each merged row's events; the notes it cannot keep.
  const rowsOf = (events) => {
    const groups = [];
    for (const e of events) {
      const last = groups[groups.length - 1];
      if (last && last[0].c.i === e.c.i && last[0].c.r === e.c.r) last.push(e);
      else groups.push([e]);
    }
    return groups;
  };
  const spillable = (e) => {
    if (!spill || !e.struck) return false;
    for (const s of wide ? [5, 10] : [5]) {
      if (e.c.b[s] && (e.c.b[s] >= 0x24 || e.c.b[s] === 0x07)) return false;
    }
    const n = e.next;
    return !n || n.struck || n.sentinel !== 0;
  };
  // The event of a row that stays on the lane: its first, or — where a later
  // note cannot leave it, the lane's next row gliding from it — that note, if
  // all before it are notes that can.
  const stayer = (grp) => {
    const at = grp.findIndex((e, k) => k > 0 && e.struck && !spillable(e));
    return spill && at > 0 && grp[at].next?.glide && grp.slice(0, at).every(spillable) ? grp[at] : grp[0];
  };
  for (const P of plans) {
    P.groups = rowsOf(P.events);
    P.extra = []; // the notes of a row but the one that stays, in time order
    P.need = 0;
    for (const grp of P.groups) {
      grp.stays = stayer(grp);
      grp.extra = grp.filter((e) => e.struck && e !== grp.stays);
      P.extra.push(...grp.extra);
      P.need = Math.max(P.need, grp.extra.filter(spillable).length);
    }
  }
  // Where each of those goes: a shadow of its own lane's for the whole song, as
  // long as that finds room for every note and cuts none short; else the spare
  // lanes in turns, whichever way loses the fewest, then cuts the fewest.
  const wanting = plans.filter((P) => P.extra.some(spillable));
  let laid = dedicate(wanting, free, spillable);
  if (laid.lost || laid.cut.size) {
    const facts = turnFacts(song, wanting, instruments, wide);
    for (const early of [false, true]) {
      const other = takeTurns(wanting, free, spillable, facts, early);
      if (other.lost < laid.lost || (other.lost === laid.lost && other.cut.size < laid.cut.size)) laid = other;
    }
  }

  // Lay the spilled notes into their shadows, in time order.
  const marks = new Map(); // `${i}:${ch}:${r}` → mark
  const markAt = (i, ch, r) => {
    const k = `${i}:${ch}:${r}`;
    if (!marks.has(k)) marks.set(k, { win: null, skip: [], out: [], keptOut: false, end: null, glides: null });
    return marks.get(k);
  };
  const shadowCells = new Map(); // `${i}:${lane}` → {src, rows: Map r → {bytes, fx}}
  const shadowCell = (i, lane, src, r) => {
    const k = `${i}:${lane}`;
    if (!shadowCells.has(k)) shadowCells.set(k, { src, rows: new Map() });
    const rows = shadowCells.get(k).rows;
    if (!rows.has(r)) rows.set(r, { bytes: blank.slice(), fx: [] });
    return rows.get(r);
  };
  let spilled = 0, lost = 0, early = 0;
  // A note further into its row than a delay can name comes early.
  const tooLate = (e) => {
    const o = out[e.c.i], t = (e.c.since + delayTicksOf(e.c.b, wide)) * o.tempoScale;
    return o.speedScale !== 1 && t - newTickAt(o, e.c.r, e.c.fold, delayTicksOf(e.c.b, wide)) > 1;
  };
  // …and one in reach may be moved as far as is heard by ticks too long for it.
  const COARSE_MS = 20;
  let coarse = 0;
  const offBeat = (e) => {
    const o = out[e.c.i], t = (e.c.since + delayTicksOf(e.c.b, wide)) * o.tempoScale;
    return Math.abs(t - newTickAt(o, e.c.r, e.c.fold, delayTicksOf(e.c.b, wide))) * tickMs > COARSE_MS;
  };
  // The note each spilled one is followed by on its shadow.
  const followers = new Map(), lastOn = new Map();
  for (const [e, lane] of [...laid.placed].sort((a, b) => a[0].c.g - b[0].c.g)) {
    if (lastOn.has(lane)) followers.set(lastOn.get(lane), e);
    lastOn.set(lane, e);
  }
  for (const P of plans) {
    const placed = new Map(); // event → shadow lane
    const failed = new Set();
    for (const e of P.extra) {
      const lane = laid.placed.get(e);
      if (lane === undefined) { failed.add(e); continue; }
      placed.set(e, lane);
      e.before = laid.cut.get(e);
      spilled++;
    }
    lost += failed.size;
    for (const e of P.events) {
      if (!e.struck || failed.has(e)) continue;
      if (tooLate(e)) early++;
      if (offBeat(e)) coarse++;
    }
    // The ends of the spilled notes, now that every shadow is known.
    for (const [e, lane] of placed) {
      const n = e.next;
      const c = e.c, o = out[c.i];
      const x = newTickAt(o, c.r, c.fold, delayTicksOf(c.b, wide));
      const cell = shadowCell(c.i, lane, P.ch, c.r);
      // The note, its instrument and volume spelled out, its panning column.
      cell.bytes[0] = c.b[0]; cell.bytes[1] = c.b[1]; cell.bytes[2] = c.b[2] || e.laneInst;
      cell.bytes[13] = (cell.bytes[13] & 0x0f) | (c.b[13] & 0xf0);
      const vs = (c.b[8] >>> 4) & 7;
      const volSet = vs === 0 ? c.b[3] : (c.b[2] ? defVolOf(c.b[2]) : e.vol);
      if (vs !== 3 || c.b[3] !== 0) { cell.bytes[3] = c.b[3]; cell.bytes[8] = (cell.bytes[8] & 0x8f) | (c.b[8] & 0x70); }
      else if (volSet !== null && volSet !== undefined) { cell.bytes[3] = volSet; cell.bytes[8] &= 0x8f; }
      if ((c.b[8] & 0x0f) !== 3 || c.b[4] !== 0 || c.b[9] !== 0) {
        cell.bytes[4] = c.b[4]; cell.bytes[8] = (cell.bytes[8] & 0x70) | (c.b[8] & 0x8f); cell.bytes[9] = c.b[9];
      } else if (e.pan ?? laid.centred.has(e)) {
        const pan = e.pan ?? [0x80, 0, 0];
        cell.bytes[4] = pan[0]; cell.bytes[8] = (cell.bytes[8] & 0x70) | pan[1]; cell.bytes[9] = pan[2];
      }
      // Its delay — and, ended in this row, its end as the note's action.
      let action = null;
      const own = (wide ? [5, 10] : [5]).find((s) => c.b[s] === EFFECT_S && (c.b[s + 2] >>> 4) === 0xd);
      if (own !== undefined && (c.b[own + 1] & 0x0f)) {
        const y = c.b[own + 1] & 0x0f;
        action = [c.b[own + 1] >>> 4, newTickAt(o, c.r, c.fold, delayTicksOf(c.b, wide) + y) - x];
      }
      const sameLane = n && placed.get(n) === lane;
      if (!action && n && !sameLane && n.c.i === c.i && n.c.r === c.r) {
        const nx = newTickAt(o, n.c.r, n.c.fold, eventTicksOf(n.c.b, wide));
        const act = n.sentinel ? SENTINEL_TO_ACTION[n.sentinel] : (nnaOf(cell.bytes[2]) === 2 ? null : nnaOf(cell.bytes[2]));
        if (act !== null && act !== undefined && nx > x) action = [act, nx - x];
      }
      // The row it would end in begins with, or waits for, the next note its
      // shadow plays (`before`), and a cell has one: it ends on the last tick
      // before that row, or where that note starts and its own New Note Action
      // ends it, whichever is nearer to where it did.
      let endIn = null; // the merged row to end it in, on its last tick
      if (e.before && n) {
        const last = rowAt[n.c.g - 1], lo = out[last.i];
        const len = lo.rowTicks?.[last.r] ?? 16, tick = Math.min(MAX_DELAY, len - 1);
        const nx = newTickAt(out[n.c.i], n.c.r, n.c.fold, eventTicksOf(n.c.b, wide));
        const to = newTickAt(out[e.before.c.i], e.before.c.r, e.before.c.fold, delayTicksOf(e.before.c.b, wide));
        const nna = nnaOf(cell.bytes[2]);
        const inOwn = last.i === c.i && last.r === c.r;
        if ((n.sentinel || nna !== 2) && !(inOwn && tick <= x) && (len - tick + nx <= to - nx || nna === 2)) {
          endIn = { ...last, tick };
          if (inOwn && !action) action = [n.sentinel ? SENTINEL_TO_ACTION[n.sentinel] : nna, tick - x];
          if (inOwn) endIn = null;
        }
      }
      if (x > 0 || action) {
        cell.fx.push([EFFECT_S, action ? ((action[0] << 4) | Math.max(1, Math.min(15, action[1]))) : 0, 0xd0 | x]);
      }
      for (const s of wide ? [5, 10] : [5]) {
        if (!c.b[s] || effectScope(c.b[s], c.b[s + 2], c.b[s + 1]) !== "note") continue;
        if (c.b[s] === EFFECT_S && (c.b[s + 2] >>> 4) === 0xd) continue; // the delay, written above
        if (glideAt(c.b, s)) continue; // the glide pass writes these
        const fx = [c.b[s], c.b[s + 1], c.b[s + 2]];
        if (fx[0] === EFFECT_S && (fx[2] >>> 4) === 0xc) fx[2] = 0xc0 | newTickAt(o, c.r, c.fold, fx[2] & 0x0f);
        cell.fx.push(fx);
      }
      // Its end in a later row: the next event's key-off, cut or fade, or
      // its own New Note Action, on the next event's tick.
      if (n && !sameLane && !(n.c.i === c.i && n.c.r === c.r)) {
        const word = n.sentinel || NNA_TO_SENTINEL[nnaOf(cell.bytes[2])];
        if (word && (!e.before || endIn)) {
          const end = endIn ? shadowCell(endIn.i, lane, P.ch, endIn.r) : shadowCell(n.c.i, lane, P.ch, n.c.r);
          if (!noteColumnBusy(end.bytes)) {
            end.bytes[0] = word; end.bytes[1] = 0; end.bytes[2] = 0;
            const nx = endIn ? endIn.tick : newTickAt(out[n.c.i], n.c.r, n.c.fold, eventTicksOf(n.c.b, wide));
            if (nx > 0) end.endAt = nx; // written with the rest of the cell (endShadowCell)
          }
        }
      }
      c.dest = lane;
      // A key-off, cut or fade that ended it leaves the lane with it.
      if (n && n.sentinel && n.c.fold) markAt(n.c.i, P.ch, n.c.r).out.push(n.c.since);
      // It leaves the lane — and so does what acted on it after: the note
      // effects and the volume and panning columns of the rows up to the next
      // event, which go with it to its shadow.
      if (c.fold) markAt(c.i, P.ch, c.r).out.push(c.since);
      else markAt(c.i, P.ch, c.r).keptOut = true;
      const from = P.cells.indexOf(c);
      for (let q = from + 1; q < P.cells.length && P.cells[q] !== n?.c; q++) {
        const m = P.cells[q];
        if ((wide ? [5, 10] : [5]).some((s) => m.b[s] >= 0x24 || m.b[s] === 0x07)) continue;
        if (e.before && m.g >= e.before.c.g) { // that row of the shadow is the next note's
          if (m.fold) markAt(m.i, P.ch, m.r).out.push(m.since); else markAt(m.i, P.ch, m.r).keptOut = true;
          m.dest = "none";
          continue;
        }
        const into = shadowCell(m.i, lane, P.ch, m.r);
        const mo = out[m.i];
        const vsm = (m.b[8] >>> 4) & 7;
        if ((vsm !== 3 || m.b[3] !== 0) && ((into.bytes[8] >>> 4) & 7) === 3 && into.bytes[3] === 0) {
          into.bytes[3] = m.b[3]; into.bytes[8] = (into.bytes[8] & 0x8f) | (m.b[8] & 0x70);
        }
        if (((m.b[8] & 0x0f) !== 3 || m.b[4] !== 0 || m.b[9] !== 0) && (into.bytes[8] & 0x0f) === 3 && into.bytes[4] === 0) {
          into.bytes[4] = m.b[4]; into.bytes[8] = (into.bytes[8] & 0x70) | (m.b[8] & 0x8f); into.bytes[9] = m.b[9];
        }
        for (const s of wide ? [5, 10] : [5]) {
          if (!m.b[s] || effectScope(m.b[s], m.b[s + 2], m.b[s + 1]) !== "note") continue;
          if (glideAt(m.b, s)) continue; // the glide pass writes these
          const fx = [m.b[s], m.b[s + 1], m.b[s + 2]];
          if (fx[0] === EFFECT_S && (fx[2] >>> 4) === 0xc) fx[2] = 0xc0 | newTickAt(mo, m.r, m.fold, fx[2] & 0x0f);
          into.fx.push(fx);
        }
        if (m.fold) markAt(m.i, P.ch, m.r).out.push(m.since);
        else markAt(m.i, P.ch, m.r).keptOut = true;
        m.dest = lane;
      }
    }
    // What a key-off or a fade let go rang on until the lane's next note, whose
    // trigger ended it (that note's New Note Action), or a cut. On a shadow
    // neither comes by itself.
    for (const [e, lane] of placed) {
      const n = e.next;
      if (n?.sentinel !== 1 && n?.sentinel !== 3) continue;
      let k = n.next;
      while (k && (k.sentinel === 1 || k.sentinel === 3)) k = k.next;
      const nna = nnaOf(e.c.b[2] || e.laneInst);
      const n2 = !k ? 0 : k.sentinel ? 1 : k.struck && (nna === 1 || nna === 3) ? nna : 0; // 1 cuts, 3 fades
      if (!n2 || (n2 === 3 && n.sentinel === 3)) continue;
      const after = followers.get(e); // the next note this shadow plays ends it as well
      let at = { i: k.c.i, r: k.c.r }, g = k.c.g, tick = newTickAt(out[k.c.i], k.c.r, k.c.fold, delayTicksOf(k.c.b, wide));
      const inOne = n.c.g === e.c.g && g === e.c.g; // struck, let go and ended in one row: the end is a tick late
      if (inOne) { at = rowAt[++g]; tick = 0; }
      if (!at || (after && after.c.g <= g)) continue;
      const cell = shadowCell(at.i, lane, P.ch, at.r);
      if (!noteColumnBusy(cell.bytes)) {
        cell.bytes[0] = n2 === 1 ? 2 : 3; cell.bytes[1] = 0; cell.bytes[2] = 0;
        if (tick > 0) cell.endAt = tick;
      } else if (n.c.g === g && !cell.then && tick > (cell.endAt ?? 0)) cell.then = { n: n2, tick };
    }
    // The lane's own note in a row it spilled from ends on the first spilled
    // note's tick, by its New Note Action — as the spilled note's trigger
    // ended it there, and what a key-off had let go.
    for (const grp of P.groups) {
      const first = grp.find((e) => placed.has(e));
      const holder = grp.stays;
      if (!first || first.c.g !== holder.c.g || first.c.t < holder.c.t || !(holder.struck || holder.glide || holder.sentinel === 1 || holder.sentinel === 3)) continue;
      const nna = nnaOf(holder.laneInst);
      if (nna === 2 || (holder.sentinel && nna !== 1 && !(nna === 3 && holder.sentinel === 1))) continue;
      const o = out[first.c.i];
      markAt(first.c.i, P.ch, first.c.r).end = { n: nna, tick: newTickAt(o, first.c.r, first.c.fold, delayTicksOf(first.c.b, wide)) };
    }
    // Rows that kept every note but one without spilling: the note that
    // sounds longest stays (see above).
    for (const grp of P.groups) {
      if (grp.stays !== grp[0]) {
        // The later note stays: those before it are on shadows, or lost.
        const m = markAt(grp.stays.c.i, P.ch, grp.stays.c.r);
        m.win = grp.stays.c.since;
        for (const e of grp) if (e.c.fold && e.c.since < m.win && !m.out.includes(e.c.since)) m.skip.push(e.c.since);
        continue;
      }
      const lost = grp.slice(1).filter((e) => e.struck && !placed.has(e));
      const kept = grp[0].c.fold === null ? grp[0] : null;
      if (!kept || !lost.length || grp.some((e) => placed.has(e))) continue;
      if (!kept.struck && !kept.sentinel && !kept.glide) continue;
      let best = kept.struck || kept.glide ? kept : null;
      for (const e of lost) {
        if (best === kept && !kept.glide && e.inst !== 0 && e.inst !== kept.inst) continue;
        if (!best || e.dur > best.dur) best = e;
      }
      if (best && best !== kept) {
        const m = markAt(best.c.i, P.ch, best.c.r);
        m.win = best.c.since;
        for (const e of grp) if (e.c.fold && e.c.since < best.c.since) m.skip.push(e.c.since);
      }
    }
  }
  // The glides, rescaled to the merged rows (see shortenGlides).
  // Tone mode (the song table's `ff`): in note-word units (linear) the lane's
  // pitch can be followed through its portamentos; in Hz it is not.
  const toneMode = (song.globalFlags ?? 0) & 3;
  for (const P of plans) {
    const mem = { ef: 0, g: 0, lv: {} }; // lv: level slide → its argument byte
    // The lane's pitch and portamento target, followed row by row (note-word
    // units; null where it cannot be known), so that each portamento says how
    // far it went and whether it got there (`port`).
    let pitch = null, target = null;
    const groups = new Map(); // `${i}:${r}:${dest}` → [{c, ef, g, port}] (the memories it plays with)
    for (const c of P.cells) {
      const into = (dest, x) => {
        const k = `${c.i}:${c.r}:${dest}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(x);
      };
      const b = c.b;
      const entry = { c, ef: mem.ef, g: mem.g, lv: mem.lv, port: null };
      into(c.dest ?? "lane", entry);
      // A note that left takes its own slides along, never the lane's.
      const fxs = (wide ? [5, 10] : [5]).map((s) => [b[s], b[s + 2]]);
      if (c.dest !== undefined && fxs.some(([op]) => LANE_SLIDES.has(op))) into("lane", { ...entry, laneOnly: true });
      for (const [op, v] of fxs) {
        if (v && (LEVEL_SLIDES.has(op) || op === EFFECT_L)) mem.lv = { ...mem.lv, [op]: v };
      }
      const word = b[0] | (b[1] << 8);
      const glides = glidesIn(b, wide);
      if (word >= 0x20) {
        const p = word + (wide ? (b[13] >>> 4) / 16 : 0);
        if (glides) target = p; else { pitch = p; target = null; }
      }
      const ticks = Math.max(0, c.s - 1);
      for (const s of wide ? [5, 10] : [5]) {
        const op = b[s], arg = b[s + 1] | (b[s + 2] << 8);
        if (op === EFFECT_E || op === EFFECT_F) {
          const raw = arg || mem.ef;
          if (arg) mem.ef = arg;
          if (pitch === null || !raw) continue;
          if (toneMode !== 0) { pitch = null; continue; } // periods or Hz: not followed
          const sign = op === EFFECT_E ? -1 : 1;
          pitch += sign * ((raw & 0xf000) === 0xf000 ? (raw & 0x0fff) : raw * ticks);
        } else if (op === EFFECT_G || op === EFFECT_L) {
          const speed = op === EFFECT_G ? (arg || mem.g) : mem.g;
          if (op === EFFECT_G && arg) mem.g = arg;
          if (toneMode === 2 || pitch === null || target === null || !speed) continue;
          const dist = Math.abs(target - pitch);
          // Within half a tick's move counts as there: rounding leaves many a
          // portamento a step short of its note, and the next tick ends it.
          const reached = speed * ticks >= dist - speed / 2;
          entry.port = { moved: Math.min(dist, speed * ticks), ticks: reached ? Math.ceil(dist / speed) : ticks, reached,
            dir: Math.sign(target - pitch) };
          pitch = reached ? target : pitch + Math.sign(target - pitch) * speed * ticks;
          if (reached) target = null;
        }
      }
    }
    // What the merged lane will remember, row by row: a recall it leaves as
    // written must recall what the original did.
    const kept = { ef: 0, g: 0, lv: {} };
    const remember = (fxs) => {
      for (const [op, lo, hi] of fxs) {
        const arg = lo | (hi << 8);
        if ((op === EFFECT_E || op === EFFECT_F) && arg) kept.ef = arg;
        if (op === EFFECT_G && arg) kept.g = arg;
        if (hi && (LEVEL_SLIDES.has(op) || op === EFFECT_L)) kept.lv[op] = hi;
      }
    };
    const fxOf = (b) => (wide ? [5, 10] : [5]).map((sl) => [b[sl], b[sl + 1], b[sl + 2]]);
    const rests = []; // merged rows whose glide rests on the next one: {i, r, dest}
    for (const [k, list] of groups) {
      const [i, r, dest] = k.split(":");
      const lane = dest === "lane";
      if (!list.some((x) => hasGlide(x.c.b, wide))) {
        if (lane && !(markAt(+i, P.ch, +r).keptOut)) for (const x of list) remember(fxOf(x.c.b));
        continue;
      }
      const o = out[+i];
      const rowTicks = o.rowTicks?.[+r] ?? list[0].c.s;
      // The note the merged cell plays: a struck one is no portamento's
      // target, and a G written beside it would make it one.
      const m = lane ? marks.get(`${i}:${P.ch}:${r}`) : null;
      const holder = lane
        ? (m?.win !== null && m?.win !== undefined
          ? list.find((x) => x.c.fold?.since === m.win)
          : list.find((x) => !x.laneOnly && noteColumnBusy(x.c.b) && !(x.c.fold && m?.skip.includes(x.c.since))))
        : list.find((x) => x.c === P.cells.find((c) => c.dest === +dest && c.i === +i && c.r === +r && noteColumnBusy(c.b)));
      const struck = !!holder && (holder.c.b[0] | (holder.c.b[1] << 8)) >= 0x20 && !glidesIn(holder.c.b, wide);
      const startOf = (x) => {
        const d = delayTicksOf(x.c.b, wide);
        return noteColumnBusy(x.c.b) ? newTickAt(o, +r, x.c.fold, d) : 0;
      };
      // The merged cell waits for its note where that comes part-way in, its
      // glides with it: what came before the note is not in them, and they
      // have the ticks after it. (A folded key-off, cut or fade is written as
      // the note's action and holds nothing back.)
      const ends = !!holder && holder.c.fold !== null && holder.c.b[1] === 0 && holder.c.b[0] < 0x10;
      const held = holder && !ends ? startOf(holder) : 0;
      const heard = held && holder.c.fold ? list.slice(list.indexOf(holder)) : list;
      const rows = lane ? list : [];
      // A row as it stood, alone, at its own speed, recalling what the
      // original recalled: nothing to rescale.
      const live = list.filter((x) => hasGlide(x.c.b, wide));
      const only = live[0];
      if (lane && !held && live.length === 1 && only.c.fold === null && rowTicks === only.c.s &&
          (!glideUsesMemory(only.c.b, wide) || (only.ef === kept.ef && only.g === kept.g &&
            [EFFECT_L, ...LEVEL_SLIDES].every((op) => only.lv[op] === kept.lv[op])))) {
        remember(fxOf(only.c.b));
        continue;
      }
      const fx = shortenGlides(heard, rowTicks, (o.spans?.[+r] ?? rowTicks) / rowTicks, wide, struck ? holder : null, startOf, held, rows);
      // A pause no glide follows in the row: at its top where that is where it
      // stood, else on the next row, the glide having run before it in this one.
      const at = list.findLastIndex((x) => (wide ? [5, 10] : [5]).some((s) => pausesAt(x.c.b, s)));
      if (at >= 0 && !list.slice(at + 1).some((x) => glidesIn(x.c.b, wide))) {
        if (list[at].c.fold === null) fx.push(PAUSE);
        else rests.push({ i: +i, r: +r, dest });
      }
      if (lane) {
        markAt(+i, P.ch, +r).glides = fx;
        remember(fx);
      } else {
        const cell = shadowCells.get(`${i}:${dest}`)?.rows.get(+r);
        if (cell) cell.fx.push(...fx);
      }
    }
    for (const { i, r, dest } of rests) {
      const last = r + 1 >= (out[i].limit ?? PATTERN_ROWS), to = last ? i + 1 : i, on = last ? 0 : r + 1;
      if (!out[to]) continue;
      const next = groups.get(`${to}:${on}:${dest}`) ?? [];
      if (next.some((x) => glidesIn(x.c.b, wide) || (x.c.fold === null && (x.c.b[0] | (x.c.b[1] << 8)) >= 0x20))) continue;
      if (dest === "lane") {
        const m = markAt(to, P.ch, on);
        m.glides = [...(m.glides ?? next.filter((x) => x.c.fold === null).flatMap((x) => fxOf(x.c.b).filter(([op]) => GLIDE_OPS.has(op)))), PAUSE];
      } else shadowCell(to, +dest, P.ch, on).fx.push(PAUSE);
    }
  }

  // Hand the marks and the shadows to the outline.
  for (const [k, m] of marks) {
    const [i, ch, r] = k.split(":").map(Number);
    const o = out[i];
    o.laneMarks ??= new Map();
    if (!o.laneMarks.has(ch)) o.laneMarks.set(ch, { key: "", rows: new Map() });
    o.laneMarks.get(ch).rows.set(r, m);
  }
  for (const o of out) {
    for (const lm of o.laneMarks?.values() ?? []) {
      lm.key = [...lm.rows].sort((a, b) => a[0] - b[0]).map(([r, m]) =>
        `${r}:${m.win ?? ""}:${m.skip.join(",")}:${m.out.join(",")}:${m.keptOut ? 1 : 0}:${m.end ? `${m.end.n}@${m.end.tick}` : ""}` +
        `:${m.glides ? m.glides.map((f) => f.join(".")).join("/") : ""}`).join(";");
    }
  }
  // Whose lane commands each shadow copies on each row: its lane's all along,
  // or, taking turns, the lane's whose turn it is.
  out.forEach((o) => { o.shadowSrc = new Map(); o.shadows = new Map(); });
  for (const [lane, turns] of laid.turns) {
    let t = 0;
    rowAt.forEach(({ i, r }, g) => {
      while (t + 1 < turns.length && turns[t + 1].from <= g) t++;
      const o = out[i];
      if (!o.shadowSrc.has(lane)) o.shadowSrc.set(lane, new Array(o.rows.length));
      o.shadowSrc.get(lane)[r] = turns[t].src;
    });
  }
  out.forEach((o, i) => {
    for (const lane of laid.turns.keys()) {
      const sc = shadowCells.get(`${i}:${lane}`);
      if (sc) o.shadows.set(lane, sc);
    }
  });
  const taking = [...laid.turns].filter(([, turns]) => turns.length > 1);
  out.inTurns = { live: laid.live, lanes: new Map(taking.map(([lane, turns]) => [lane, new Set(turns.filter((q) => q.ahead).map((q) => q.from))])) };
  out.spilled = spilled;
  out.lost = lost;
  out.early = early;
  out.coarse = coarse;
}

/**
 * Turn an outline into `{patterns, cues, pNam, changed, cueFrom}` for remapPatternsOp,
 * or null when it cannot be done (more cues than the format addresses, or the
 * pattern number space exhausted). Pure — `song` is not touched.
 */
export function planRowOutline(song, outline, {
  wide = false, patternNames = [], maxCues = NUM_CUES, startSpeed = song.tickRate,
  laneCount = song.numVoices || NUM_VOICES, onlyLanes = null, inTurns = null, stretch = 1,
} = {}) {
  if (outline.length === 0 || outline.length > maxCues) return null;
  const oldCount = song.cues.length;
  const map = song.songMap();

  // Which output cue each source cue became. A cue the edit removed maps to
  // whatever now stands in its place, so a jump aimed at it lands on the music
  // that follows rather than on a stale index.
  const firstOf = new Map();
  outline.forEach((o, i) => {
    if (o.inherit !== null && !firstOf.has(o.inherit)) firstOf.set(o.inherit, i);
  });
  const newOf = new Array(oldCount + 1);
  let nextNew = outline.length;
  for (let c = oldCount; c >= 0; c--) {
    if (firstOf.has(c)) nextNew = firstOf.get(c);
    newOf[c] = nextNew;
  }

  // Absolute original row → the cue entry playing it.
  const rowOwner = new Array(map.totalRows);
  for (const e of map.entries) {
    for (let r = 0; r < e.rowLimit; r++) rowOwner[e.startRow + r] = e;
  }
  /** What lane `ch` plays at absolute original row `abs`: the pattern it sits
   *  in and the row within it, or null when nothing is there. */
  const cellRef = (abs, ch) => {
    if (abs < 0) return null;
    const e = rowOwner[abs];
    if (!e) return null;
    const pat = song.cues[e.cue][ch] & PAT_MASK;
    return pat === PAT_MASK ? null : { pat, row: abs - e.startRow };
  };
  const refKey = (r) => (r ? `${r.pat}:${r.row}` : "-");
  const keyOf = (refs, folds, o) => {
    const body = refs.map((r, j) => {
      const f = folds?.[j];
      return f && f.some((x) => x.ref) ? `${refKey(r)}+${f.map((x) => `${refKey(x.ref)}@${x.tick}`).join("+")}` : refKey(r);
    }).join(",");
    return (o.speedScale ?? 1) !== 1 || o.rowTicks
      ? `${body}|x${o.speedScale ?? 1}|t${o.tempoScale ?? 1}|${(o.rowTicks ?? []).join(".")}` : body;
  };

  // ── which patterns are still spoken for, and which are now free ──
  // A pattern an UNCHANGED cue plays has to keep its content. One that only the
  // rebuilt cues referenced is dead as soon as they are rebuilt, so its number
  // can be written over — that is what stops a shift allocating a pattern per
  // slot. Patterns nothing references at all are left alone: they are somebody's
  // scratch space, not ours to take.
  const kept = new Set();
  const recyclable = new Set();
  for (const o of outline) {
    if (o.inherit === null) continue;
    // `absorbs`: cues merged INTO this one (planShortenSong), whose patterns
    // are as rebuilt as its own.
    for (const c of [o.inherit, ...(o.rows !== null ? o.absorbs ?? [] : [])]) {
      const words = song.cues[c];
      if (!words) continue;
      const into = o.rows === null ? kept : recyclable;
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = words[ch] & PAT_MASK;
        if (p !== PAT_MASK && song.patterns[p]) into.add(p);
      }
    }
  }
  for (const p of kept) recyclable.delete(p);

  // ── the distinct sequences the rebuilt cues need, in play order ──
  const seqs = new Map();               // key → refs
  const seqFolds = new Map();           // key → {folds, rowTicks, speedScale, tempoScale} (Shorten)
  const order = [];                     // keys, first-seen order
  const slotKeys = outline.map(() => new Map()); // output cue → ch → key
  outline.forEach((o, i) => {
    if (o.rows === null) return;
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      if (o.shadowSrc?.has(ch)) continue; // a shadow lane is built below
      const refs = o.rows.map((abs) => cellRef(abs, ch));
      const folds = o.folds
        ? o.folds.map((list) => list.map((f) => ({ ref: cellRef(f.abs, ch), tick: f.tick, since: f.since })))
        : null;
      if (refs.every((r) => r === null) && !(folds && folds.some((f) => f.some((x) => x.ref)))) {
        continue; // this lane plays nothing here
      }
      const marks = o.laneMarks?.get(ch) ?? null;
      const key = keyOf(refs, folds, o) + (marks ? `|m${marks.key}` : "");
      if (!seqs.has(key)) {
        seqs.set(key, refs);
        seqFolds.set(key, { folds, rowTicks: o.rowTicks ?? null, speedScale: o.speedScale ?? 1,
          tempoScale: o.tempoScale ?? 1, marks: marks?.rows ?? null });
        order.push(key);
      }
      slotKeys[i].set(ch, key);
    }
  });

  // ── numbers for them ──
  const alloc = new Map();
  const claimed = new Set();
  for (const key of order) {
    // Prefer a free number the sequence itself reads from: the music mostly
    // stays in the pattern it was already in, so the numbering stays readable.
    for (const r of seqs.get(key)) {
      if (r && recyclable.has(r.pat) && !claimed.has(r.pat)) {
        claimed.add(r.pat);
        alloc.set(key, r.pat);
        break;
      }
    }
  }
  const spare = [...recyclable].filter((p) => !claimed.has(p)).sort((a, b) => a - b);
  const unassigned = order.filter((k) => !alloc.has(k));
  const fresh = song.freePatternNumbers(Math.max(0, unassigned.length - spare.length));
  if (spare.length + fresh.length < unassigned.length) return null; // no numbers left
  unassigned.forEach((key, i) => {
    const n = i < spare.length ? spare[i] : fresh[i - spare.length];
    claimed.add(n);
    alloc.set(key, n);
  });

  // ── build them ──
  // Sequences whose second effect slot a fold filled on some row: the page
  // shows that column on their lanes, or what moved there is out of sight.
  const fx2Keys = new Set();
  const heldBack = new Map(); // key → [{r, op}]: song commands beside a delay the fold wrote
  const patterns = song.patterns.slice();
  const names = patternNames.slice();
  const blank = blankCell(wide);
  for (const [key, idx] of alloc) {
    const refs = seqs.get(key);
    const { folds = null, rowTicks = null, speedScale = 1, tempoScale = 1, marks = null } = seqFolds.get(key) ?? {};
    const built = new Array(PATTERN_ROWS);
    let pending = null; // a sentinel the row above could not keep (foldRowInto)
    for (let r = 0; r < PATTERN_ROWS; r++) {
      // Sources come off the ORIGINAL arrays, which nothing here mutates, so a
      // recycled number can be written before another sequence reads from it.
      const ref = r < refs.length ? refs[r] : null;
      const cell = ref ? song.patterns[ref.pat]?.[ref.row] : null;
      built[r] = cloneCell(cell ?? blank, wide);
      if (r >= refs.length || !(folds || speedScale !== 1 || tempoScale !== 1)) continue;
      const fold = (folds?.[r] ?? []).filter((f) => f.ref && song.patterns[f.ref.pat]?.[f.ref.row]);
      const bytes = cellBytes(built[r], wide);
      const was = bytes.slice();
      // A tick of another length (item 423): the kept row's own delays and
      // cuts first, so the rows folded into it meet them in the new ticks.
      if (rowTicks && tempoScale !== 1) scaleTickArgs(bytes, 0, wide, tempoScale, rowTicks[r] - 1);
      // What planShortenLanes decided for this lane's row (item 423): a note
      // from a dropped row that outlasts the kept one takes its place (`win`,
      // and the notes before it go: `skip`); rows whose note part went to a
      // shadow lane (`out`, `keptOut`); the lane's note ended where a spilled
      // one starts (`end`).
      const mark = marks?.get(r) ?? null;
      if (mark?.win !== null && mark?.win !== undefined) dropNoteColumn(bytes, 0, wide);
      if (mark?.keptOut) stripNotePart(bytes, wide);
      pending = foldRowInto(bytes, 0, fold.map((f) => {
        const timing = !rowTicks ? null : tempoScale !== 1 && f.since !== undefined
          ? { since: f.since, scale: tempoScale, rowTicks: rowTicks[r] }
          : { tick: f.tick, rowTicks: rowTicks[r] };
        if (timing && mark?.skip.includes(f.since)) timing.skipNote = true;
        if (timing && mark?.out.includes(f.since)) timing.noteOut = true;
        return { src: cellBytes(song.patterns[f.ref.pat][f.ref.row], wide), off: 0, timing };
      }), wide, pending);
      if (mark?.end && rowTicks) endNoteAt(bytes, wide, mark.end, rowTicks[r]);
      const wait = delayTicksOf(bytes, wide);
      if (wait && !delayTicksOf(was, wide)) {
        const on = (b) => [5, 10].filter((q) => (wide || q === 5) && ON_THE_ROW.has(b[q])).map((q) => b[q]);
        const early = new Set(on(was));
        for (const op of on(bytes)) {
          if (early.has(op) || op === EFFECT_A) (heldBack.get(key) ?? heldBack.set(key, []).get(key)).push({ r, op });
        }
      }
      // Its glides rescaled to the merged row's ticks (shortenGlides).
      if (mark?.glides) {
        const slots = wide ? [5, 10] : [5];
        for (const sl of slots) if (glideAt(bytes, sl)) { bytes[sl] = 0; bytes[sl + 1] = 0; bytes[sl + 2] = 0; }
        for (const fx of mark.glides) {
          const at = slots.find((q) => !bytes[q] && !bytes[q + 1] && !bytes[q + 2]);
          if (at === undefined) break;
          bytes[at] = fx[0]; bytes[at + 1] = fx[1]; bytes[at + 2] = fx[2];
        }
      }
      if (speedScale !== 1) scaleSpeedBytes(bytes, wide, speedScale);
      if (tempoScale !== 1) scaleTempoBytes(bytes, wide, tempoScale);
      if (wide && !(was[10] || was[11] || was[12]) && (bytes[10] || bytes[11] || bytes[12])) fx2Keys.add(key);
      if (bytes.some((v, b) => v !== was[b])) {
        for (let b = 0; b < bytes.length; b++) {
          if (wide) built[r].setByteWide(b, bytes[b]);
          else built[r].setByte(b, bytes[b]);
        }
      }
    }
    for (let i = patterns.length; i < idx; i++) patterns[i] = null; // item 48 gaps
    patterns[idx] = built;
    const from = (refs.find((r) => r !== null) ?? folds?.flat().find((f) => f.ref)?.ref)?.pat;
    if (from !== undefined && from !== idx) {
      // The music mostly came from one pattern; the copy carries its name.
      while (names.length < idx) names.push("");
      names[idx] = patternNames[from] ?? "";
    }
  }
  // Anything recyclable nobody claimed is now unreferenced with stale content:
  // drop it rather than leave it in the file.
  for (const p of recyclable) if (!claimed.has(p)) patterns[p] = null;
  while (patterns.length && !patterns[patterns.length - 1]) patterns.pop();
  while (names.length && names[names.length - 1] === "") names.pop();

  // ── the cue list ──
  const cues = outline.map((o, i) => {
    const words = new Uint16Array(MAX_VOICES).fill(CUE_EMPTY);
    let w0 = 0, w1 = 0;
    if (o.rows === null && o.inherit !== null) {
      const src = song.cues[o.inherit];
      for (let ch = 0; ch < MAX_VOICES; ch++) words[ch] = src[ch] & PAT_MASK;
    } else if (o.rows !== null) {
      for (const [ch, key] of slotKeys[i]) words[ch] = alloc.get(key) & PAT_MASK;
    }
    if (o.inherit !== null && song.cues[o.inherit]) {
      [w0, w1] = rewriteInstructions(song, o, i, newOf);
    } else {
      w0 = encLen(o.limit); // a cue this made: it has to say how long it is
    }
    // The two instruction words live in the sign bits of lanes 0-15 / 16-31.
    for (let ch = 0; ch < 16; ch++) {
      if ((w0 >> ch) & 1) words[ch] |= 0x8000;
      if ((w1 >> ch) & 1) words[16 + ch] |= 0x8000;
    }
    return words;
  });

  // ── shadow lanes (Shorten's spill, item 423) ──
  // Each copies its lane's lane commands — volume, pan — row for row, so it
  // sounds where and as loud as the lane, and plays the notes the lane could
  // not keep (planShortenLanes), in the slots those commands leave.
  const fx2Lanes = new Set();
  const shadowPats = new Map(); // content → number
  let shadowAlloc = 0;
  const inUse = new Set();
  for (const w of cues) for (let ch = 0; ch < MAX_VOICES; ch++) if ((w[ch] & PAT_MASK) !== CUE_EMPTY) inUse.add(w[ch] & PAT_MASK);
  let nextFree = 0;
  const freeNumber = () => {
    while (nextFree <= 0x7ffe && (patterns[nextFree] || inUse.has(nextFree))) nextFree++;
    return nextFree <= 0x7ffe ? nextFree++ : -1;
  };
  // What a lane's volume and pan stand at, row by row: a shadow that takes turns
  // says them where it comes to another lane, or a jump to a row of its own.
  const settings = new Map(); // lane → [{op: arg}] by row of the new song
  const settingOf = (fx) => (fx[0] === EFFECT_M || (fx[0] === EFFECT_S && fx[2] >>> 4 === 8) ? fx[0] : 0);
  const settingsOf = (ch) => {
    if (settings.has(ch)) return settings.get(ch);
    let now = { [EFFECT_M]: 0xff00, [EFFECT_S]: 0x8080 };
    const list = [];
    outline.forEach((o, i) => {
      if (o.rows === null) return;
      const cells = patterns[alloc.get(slotKeys[i].get(ch))];
      for (let r = 0; r < o.limit; r++) {
        const b = cells ? cellBytes(cells[r], wide) : null;
        for (const q of b ? [5, 10] : []) {
          const op = settingOf([b[q], b[q + 1], b[q + 2]]);
          if (op) now = { ...now, [op]: b[q + 1] | (b[q + 2] << 8) };
        }
        list.push(now);
      }
    });
    settings.set(ch, list);
    return list;
  };
  const saidOn = new Map(); // shadow lane → the settings it last said
  let firstRow = 0;         // of the entry, in the new song
  outline.forEach((o, i) => {
    const top = firstRow;
    if (o.rows !== null) firstRow += o.limit;
    if (!o.shadowSrc?.size || o.rows === null) return;
    for (const [lane, srcs] of o.shadowSrc) {
      const aheadOf = inTurns?.lanes.get(lane); // the rows it changes hands in before its note's, if it does
      const content = o.shadows?.get(lane)?.rows ?? new Map();
      const rows = [];
      let any = false;
      for (let r = 0; r < PATTERN_ROWS; r++) {
        const srcKey = r < o.limit ? slotKeys[i].get(srcs[r]) : undefined;
        const srcPat = srcKey !== undefined ? patterns[alloc.get(srcKey)] : null;
        const item = r < o.limit ? content.get(r) : null;
        const b = item ? item.bytes.slice() : cellBytes(blank, wide);
        const slots = [5, 10];
        const put = (to, fx) => {
          const at = slots.find((q) => !to[q] && !to[q + 1] && !to[q + 2]);
          if (at === undefined) return false;
          to[at] = fx[0]; to[at + 1] = fx[1]; to[at + 2] = fx[2];
          return true;
        };
        // When its note starts or ends comes first; then the lane's commands
        // (of two that set the lane volume, the later), one with no room here
        // a row ahead; then what else acts on the note.
        const own = item ? endShadowCell(b, item.fx, item.endAt ?? 0, item.then) : [];
        const timed = (fx) => fx[0] === EFFECT_S && (fx[2] >>> 4) === 0xd;
        for (const fx of own) if (timed(fx)) put(b, fx);
        let cmds = [];
        if (srcPat && !aheadOf) {
          const lb = cellBytes(srcPat[r], wide);
          cmds = slots.map((sl) => [lb[sl], lb[sl + 1], lb[sl + 2]]).filter((fx) => fx[0] && effectScope(fx[0], fx[2], fx[1]) === "lane");
          if (cmds.length === 2 && cmds[0][0] === EFFECT_M && cmds[1][0] === EFFECT_M) cmds = cmds.slice(1);
        }
        if (aheadOf && r < o.limit) {
          const said = saidOn.get(lane) ?? { [EFFECT_M]: 0xff00, [EFFECT_S]: 0x8080 };
          if (inTurns.landed.has(top + r)) for (const op of inTurns.live) said[op] = -1; // as the jump left it
          const now = settingsOf(srcs[r])[top + r + (aheadOf.has(top + r) ? 1 : 0)];
          for (const op of inTurns.live) {
            if (said[op] !== now[op] && put(b, [op, now[op] & 0xff, now[op] >>> 8])) said[op] = now[op];
          }
          saidOn.set(lane, said);
        } else {
          for (const fx of cmds) {
            if (!put(b, fx) && r > 0 && put(rows[r - 1], fx) && (rows[r - 1][10] || rows[r - 1][11] || rows[r - 1][12])) fx2Lanes.add(lane);
          }
        }
        for (const fx of own) if (!timed(fx)) put(b, fx);
        if (b[10] || b[11] || b[12]) fx2Lanes.add(lane);
        if (b.some((v, k) => v !== cellBytes(blank, wide)[k])) any = true;
        rows.push(b);
      }
      if (!any) continue;
      const sig = rows.map((b) => b.join(",")).join(";");
      let num = shadowPats.get(sig);
      if (num === undefined) {
        num = freeNumber();
        if (num < 0) return; // no numbers left: the lane goes without
        shadowPats.set(sig, num);
        const built = rows.map((b) => {
          const c = new TaudPlayData();
          for (let k = 0; k < b.length; k++) c.setByteWide(k, b[k]);
          return c;
        });
        for (let q = patterns.length; q < num; q++) patterns[q] = null;
        patterns[num] = built;
        shadowAlloc++;
      }
      cues[i][lane] = (cues[i][lane] & 0x8000) | (num & PAT_MASK);
    }
  });

  // ── the rows' own jumps (`B` to a cue, `C` to a row of the next) ──
  // They name cues and rows of the song as it WAS; each is pointed at where
  // that music is now, and given the half it needs where the other no longer
  // says it (a `C` whose landing is not the next cue gets a `B`, a `B` that no
  // longer lands on row 0 a `C`). A pattern played by cues that now need
  // different targets is copied for them.
  const cellEdits = new Map(); // `${i}:${ch}` → [{r, op, sub, arg, add}] (arg null: take it out; add: beside another of its kind)
  const editAt = (i, ch, edit) => {
    const k = `${i}:${ch}`;
    if (!cellEdits.has(k)) cellEdits.set(k, []);
    cellEdits.get(k).push(edit);
  };
  const newPos = new Map(); // old absolute row → [output cue, row]
  outline.forEach((o, i) => {
    if (o.rows === null) {
      if (o.inherit !== null && o.start >= 0) for (let r = 0; r < o.limit; r++) if (!newPos.has(o.start + r)) newPos.set(o.start + r, [i, r]);
      return;
    }
    o.rows.forEach((abs, r) => { if (abs >= 0 && !newPos.has(abs)) newPos.set(abs, [i, r]); });
  });
  outline.forEach((o, i) => {
    o.folds?.forEach((list, r) => { for (const f of list) if (!newPos.has(f.abs)) newPos.set(f.abs, [i, r]); });
    o.dead?.forEach((list, r) => { for (const abs of list) if (!newPos.has(abs)) newPos.set(abs, [i, r]); });
  });
  const where = (abs) => {
    for (let a = abs; a < map.totalRows; a++) if (newPos.has(a)) return newPos.get(a);
    return null;
  };
  const starts = []; // the row of the new song each output cue begins at
  outline.reduce((at, o, i) => { starts[i] = at; return at + o.limit; }, 0);
  /** The row whose end is now an old row's end: of a row Lengthen spaced out by
   *  `stretch`, the last. */
  const endOf = (abs) => {
    const p = newPos.get(abs);
    if (!p || stretch === 1) return p;
    let i = p[0], r = p[1] + stretch - 1;
    while (i < outline.length && r >= outline[i].limit) r -= outline[i++].limit;
    return i < outline.length ? [i, r] : p;
  };
  // Past the end of the song: the cue after the last one a row went to.
  let songEnd = 0;
  for (const [i] of newPos.values()) songEnd = Math.max(songEnd, i + 1);
  const slotsOf = wide ? [5, 10] : [5];
  const newLanes = new Set(); // lanes that got a pattern for a command alone
  const given = new Map(); // `${i}:${ch}:${r}` → slots promised to edits not yet written
  const bytesOf = (i, ch, r) => {
    const p = cues[i]?.[ch] & PAT_MASK;
    const cell = p === undefined || p === CUE_EMPTY ? null : patterns[p]?.[r];
    return cell ? cellBytes(cell, wide) : null;
  };
  /**
   * The lane that has room for one more of the song's commands on a row, or
   * undefined: `first` if it has, else the one with the least to say there (a
   * module keeps one command a cell), else one that plays nothing in the cue,
   * which gets a pattern for it (applyEdits). `atOnce`: not beside a note delay,
   * which would hold the command back. Never where a ditto runs: a command
   * written into a row it repeats hides the one it repeats there.
   */
  const laneWithRoom = (i, r, { first = -1, atOnce = false, without = 0 } = {}) => {
    let best;
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const b = bytesOf(i, ch, r);
      if (!b || hasDitto(cues[i][ch] & PAT_MASK) || (atOnce && (delayTicksOf(b, wide) || slotsOf.some((q) => b[q] === EFFECT_COLON)))) continue;
      if (without && slotsOf.some((q) => b[q] === without)) continue;
      const free = slotsOf.filter((q) => !b[q] && !b[q + 1] && !b[q + 2]).length - (given.get(`${i}:${ch}:${r}`) ?? 0);
      if (free > 0 && ch === first) return ch;
      if (free > 0 && (!best || free > best.free)) best = { ch, free };
    }
    if (best) return best.ch;
    const empty = (onlyLanes ?? range(0, Math.min(MAX_VOICES, laneCount))).find((ch) => (cues[i][ch] & PAT_MASK) === CUE_EMPTY);
    return empty !== undefined && !given.get(`${i}:${empty}:${r}`) ? empty : undefined;
  };
  const hasDitto = (p) => patterns[p].some((c) => c && (c.effect === 0x07 || c.effect2 === 0x07));
  const give = (i, ch, r) => given.set(`${i}:${ch}:${r}`, (given.get(`${i}:${ch}:${r}`) ?? 0) + 1);
  if (stretch > 1 || outline.some((o) => o.folds)) {
    const dead = new Set(outline.flatMap((o) => o.dead ?? []).flat());
    placeLoops(songRows(song).map((row, abs) => (dead.has(abs) ? [] : row.loops)), { newPos, endOf, laneCount, onlyLanes, slotsOf, bytesOf, given, give, editAt, busyIn: (i, ch) => (cues[i][ch] & PAT_MASK) !== CUE_EMPTY && !hasDitto(cues[i][ch] & PAT_MASK),
      emptyIn: (i, ch) => (cues[i][ch] & PAT_MASK) === CUE_EMPTY, rowsOf: (i) => outline[i].limit });
  }
  // A row spaced out is delayed, and lasts longer, as many times over.
  if (stretch > 1) {
    newPos.forEach(([i, r], abs) => {
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const b = bytesOf(i, ch, r);
        for (const q of b ? slotsOf : []) {
          const sub = b[q + 2] >>> 4;
          if (b[q] !== EFFECT_S || (sub !== 0x6 && sub !== 0xe)) continue;
          for (let k = 1, at = [i, r]; k < stretch; k++) {
            at = at[1] + 1 < outline[at[0]].limit ? [at[0], at[1] + 1] : [at[0] + 1, 0];
            editAt(at[0], ch, { r: at[1], op: EFFECT_S, arg: b[q + 1] | (b[q + 2] << 8), add: true });
            give(at[0], ch, at[1]);
          }
        }
      }
    });
  }
  for (const j of rowJumps(song, map, wide)) {
    const at = endOf(j.abs);
    const to = j.cue === null ? [songEnd, 0] : where(map.entries[j.cue].startRow + j.row);
    if (!at || !to) continue;
    const [ji, jr] = at, [ti, tr] = to;
    if (stretch > 1) {
      // The jump leaves at the end of its spaced-out row, not after the first of it.
      const [i, r] = newPos.get(j.abs);
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        for (const q of slotsOf) {
          const op = bytesOf(i, ch, r)?.[q];
          if (op === EFFECT_B || op === EFFECT_C) editAt(i, ch, { r, op, arg: null });
        }
      }
    }
    // A lone `B` or `C` is the jump itself and stays; beside the other each
    // says only what the other cannot (a `B` to the next cue is redundant).
    const needB = (j.b && !j.c) || ti !== ji + 1, needC = (j.c && !j.b) || tr !== 0;
    const add = (op, arg, carrier, needed = true) => {
      // Where it is said already (the carrier's lane, unless the fold had no
      // room for it there), else any lane of the row with a slot free: the two
      // combine from any lanes.
      const argIn = (ch) => {
        const b = bytesOf(ji, ch, jr), q = b ? slotsOf.find((x) => b[x] === op) : undefined;
        return q === undefined ? null : b[q + 1] | (b[q + 2] << 8);
      };
      const has = [carrier.ch, ...range(0, MAX_VOICES)].find((ch) => argIn(ch) !== null);
      if (has !== undefined ? argIn(has) === arg : arg === null || !needed) return;
      const ch = has ?? laneWithRoom(ji, jr, { first: carrier.ch });
      if (ch === undefined) return;
      if (has === undefined) give(ji, ch, jr);
      editAt(ji, ch, { r: jr, op, arg });
    };
    const bAt = j.b && { ...j.b, op: EFFECT_B }, cAt = j.c && { ...j.c, op: EFFECT_C };
    // The one that was there before the other, which takes what room is left. (A
    // `C` that is there names its row whatever it is; one is added only where a
    // row other than 0 needs naming.)
    const sayB = () => add(EFFECT_B, needB ? ti : null, bAt ?? cAt), sayC = () => add(EFFECT_C, tr, cAt ?? bAt, needC);
    for (const say of j.c && !j.b ? [sayC, sayB] : [sayB, sayC]) say();
  }
  /** Write the edits into the cells, each pattern copied for the cues that need
   *  something else in it than the others do. */
  const applyEdits = (byCell) => {
    given.clear();
    if (!byCell.size) return;
    for (const k of byCell.keys()) {
      const [i, ch] = k.split(":").map(Number);
      if ((cues[i][ch] & PAT_MASK) !== CUE_EMPTY) continue;
      const num = freeNumber();
      if (num < 0) continue;
      for (let q = patterns.length; q < num; q++) patterns[q] = null;
      patterns[num] = range(0, PATTERN_ROWS).map(() => cloneCell(blank, wide));
      cues[i][ch] = (cues[i][ch] & 0x8000) | (num & PAT_MASK);
      newLanes.add(ch);
    }
    const slots = wide ? [5, 10] : [5];
    const apply = (cells, edits) => {
      for (const { r, op, sub, arg, add } of edits) {
        const c = cells[r];
        if (!c) continue;
        const get = (k) => (wide ? c.getByteWide(k) : c.getByte(k));
        const set = (k, v) => (wide ? c.setByteWide(k, v) : c.setByte(k, v));
        const at = (add ? undefined : slots.find((q) => get(q) === op && (sub === undefined || get(q + 2) >>> 4 === sub))) ??
          (arg === null ? undefined : slots.find((q) => !get(q) && !get(q + 1) && !get(q + 2)));
        if (at === undefined) continue;
        if (arg === null) { set(at, 0); set(at + 1, 0); set(at + 2, 0); continue; }
        set(at, op); set(at + 1, arg & 0xff); set(at + 2, (arg >>> 8) & 0xff);
      }
    };
    // Who plays each pattern, and what each of them needs written in it.
    const users = new Map(); // pattern → [{i, ch, sig}]
    cues.forEach((w, i) => {
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = w[ch] & PAT_MASK;
        if (p === CUE_EMPTY || !patterns[p]) continue;
        const ed = byCell.get(`${i}:${ch}`) ?? [];
        if (!users.has(p)) users.set(p, []);
        users.get(p).push({ i, ch, ed, sig: JSON.stringify(ed) });
      }
    });
    for (const [p, list] of users) {
      const sigs = [...new Set(list.map((u) => u.sig))];
      if (sigs.length === 1 && sigs[0] === "[]") continue;
      const plain = sigs.includes("[]") ? "[]" : sigs[0]; // keeps the number
      const was = patterns[p];
      for (const sig of sigs) {
        const who = list.filter((u) => u.sig === sig);
        if (sig === "[]") continue;
        const cells = was.map((c) => (c ? cloneCell(c, wide) : c));
        apply(cells, who[0].ed);
        let num = p;
        if (sig !== plain) {
          num = freeNumber();
          if (num < 0) continue;
          for (let q = patterns.length; q < num; q++) patterns[q] = null;
        }
        patterns[num] = cells;
        for (const u of who) {
          cues[u.i][u.ch] = (cues[u.i][u.ch] & 0x8000) | (num & PAT_MASK);
          if (wide && cells.some((c) => c && (c.getByteWide(10) || c.getByteWide(11) || c.getByteWide(12)))) fx2Lanes.add(u.ch);
        }
        shadowAlloc++;
      }
    }
  };
  applyEdits(cellEdits);
  cellEdits.clear();

  // ── the song's commands a folded note's delay would hold back ──
  // `S $Dx` delays its whole cell, and a speed or tempo set a few ticks late
  // is another length of row (a speed past the row's old end never comes at
  // all). Each goes to a lane whose cell in that row begins with the row; with
  // no such lane, a speed keeps its row and the note gives up its delay. (After
  // the jumps, which can go nowhere else than their row.)
  if (heldBack.size) {
    outline.forEach((o, i) => {
      if (o.rows === null) return;
      for (const [ch, key] of slotKeys[i]) {
        for (const { r, op } of heldBack.get(key) ?? []) {
          if (r >= o.limit) continue;
          const cell = patterns[cues[i][ch] & PAT_MASK]?.[r];
          if (!cell) continue;
          const b = cellBytes(cell, wide);
          const q = (wide ? [5, 10] : [5]).find((s) => b[s] === op);
          if (q === undefined) continue;
          const to = laneWithRoom(i, r, { atOnce: true, without: op });
          if (to !== undefined) {
            give(i, to, r);
            editAt(i, ch, { r, op, arg: null });
            editAt(i, to, { r, op, arg: b[q + 1] | (b[q + 2] << 8) });
          } else if (op === EFFECT_A) {
            editAt(i, ch, { r, op: EFFECT_S, arg: null });
          }
        }
      }
    });
  }

  applyEdits(cellEdits);

  // ── how long each row lasts ──
  let uneven = 0;
  if (outline.some((o) => o.lengths)) {
    const fit = fitRowLengths(song, patterns, cues, outline, startSpeed, wide, { laneWithRoom, give });
    applyEdits(fit.edits);
    uneven = fit.uneven;
  }

  // Where an old absolute row is now (the marker follows its music).
  const newRowOf = (abs) => {
    const p = where(Math.max(0, abs));
    return p ? starts[p[0]] + p[1] : null;
  };

  const changed = alloc.size > 0 || shadowAlloc > 0 || cues.length !== oldCount ||
    cues.some((w, i) => w.some((v, ch) => v !== song.cues[i][ch]));
  for (const m of slotKeys) for (const [ch, key] of m) if (fx2Keys.has(key)) fx2Lanes.add(ch);
  // Which cue each output cue came from, for what is kept per cue beside the
  // cue list (its own row highlights, sEdt; item 388): −1 for a new one.
  const cueFrom = outline.map((o) => (o.inherit === null || o.inherit === undefined ? -1 : o.inherit));
  return { patterns, cues, pNam: names, changed, uneven, newLanes, cueFrom, newRowOf, endRowOf: (abs) => { const p = endOf(abs); return p ? starts[p[0]] + p[1] : null; }, fx2Lanes: [...fx2Lanes].sort((a, b) => a - b) };
}

/**
 * The pattern loops of a song whose rows were folded together or spaced out:
 * `S $B0` and `S $Bx` belong to one lane, the first on the row the loop goes back
 * to, the other on the one it ends with (planShortenSong begins and ends a merged
 * row there). Where the lane's cells there do not say both, all its loops in the
 * cue go to a lane that has room for them and no loop of its own. What cannot be
 * said is taken out whole: an end without its start would go back to the cue's
 * top. `loops`: by row, songRows' own.
 */
function placeLoops(loops, { newPos, endOf, laneCount, onlyLanes, slotsOf, bytesOf, given, give, editAt, busyIn, emptyIn, rowsOf }) {
  const groups = new Map(); // `output cue:lane` → {need: row → the counts to say there, in order, rows: those to look at}
  const groupAt = (i, ch) => groups.get(`${i}:${ch}`) ?? groups.set(`${i}:${ch}`, { i, ch, need: new Map(), rows: new Set() }).get(`${i}:${ch}`);
  const said = new Set();   // `abs:lane` of the starts written down
  loops.forEach((ending, abs) => {
    for (const { ch, from, times, top } of ending) {
      const [i, start] = newPos.get(from), was = newPos.get(abs), [j, end] = endOf(abs);
      if (!top) groupAt(i, ch).rows.add(start);
      groupAt(was[0], ch).rows.add(was[1]);
      if (i !== j) continue; // its cue is several now, and its ends in two of them: there is no saying it
      const { need, rows } = groupAt(i, ch);
      const say = (r, x) => { rows.add(r); (need.get(r) ?? need.set(r, []).get(r)).push(x); };
      if (!top && !said.has(`${from}:${ch}`)) { said.add(`${from}:${ch}`); say(start, 0); }
      say(end, times);
    }
  });
  const loopsOn = (b) => slotsOf.filter((q) => b?.[q] === EFFECT_S && b[q + 2] >>> 4 === 0xb);
  const taken = new Set(); // `output cue:lane`
  for (const { i, ch, need, rows } of groups.values()) {
    const says = (r) => { const b = bytesOf(i, ch, r); return loopsOn(b).map((q) => b[q + 2] & 0x0f); };
    if ([...rows].every((r) => says(r).join() === (need.get(r) ?? []).join())) continue;
    const fits = (l) => [...need].every(([r, xs]) => {
      const b = bytesOf(i, l, r);
      const free = b ? slotsOf.filter((q) => (!b[q] && !b[q + 1] && !b[q + 2]) || (l === ch && loopsOn(b).includes(q))).length : slotsOf.length;
      return free - (given.get(`${i}:${l}:${r}`) ?? 0) >= xs.length;
    });
    const others = range(0, MAX_VOICES).filter((l) => l !== ch && busyIn(i, l) && !taken.has(`${i}:${l}`) &&
      range(0, rowsOf(i)).every((r) => !loopsOn(bytesOf(i, l, r)).length));
    const lane = [ch, ...others].find(fits) ??
      (onlyLanes ?? range(0, Math.min(MAX_VOICES, laneCount))).find((l) => emptyIn(i, l) && !taken.has(`${i}:${l}`) && fits(l));
    for (const r of rows) for (const _ of says(r)) editAt(i, ch, { r, op: EFFECT_S, sub: 0xb, arg: null });
    if (lane === undefined) continue;
    taken.add(`${i}:${lane}`);
    for (const [r, xs] of need) {
      for (const x of xs) {
        editAt(i, lane, { r, op: EFFECT_S, sub: 0xb, arg: 0xb000 | (x << 8), add: true });
        if (lane !== ch) give(i, lane, r);
      }
    }
  }
}

/** How many of a song's pattern loops a plan does not have going round the same
 *  rows as often: those there was no way to say. `flow`: songRows(song). */
function loopsAstray(song, plan, flow, live = () => true) {
  if (!flow.some((row) => row.loops.length)) return 0;
  const now = songRows(Object.assign(Object.create(song), { patterns: plan.patterns, cues: plan.cues }));
  let astray = 0;
  flow.forEach((row, abs) => {
    if (!live(abs)) return;
    for (const l of row.loops) {
      if (!now[plan.endRowOf(abs)]?.loops.some((q) => q.from === plan.newRowOf(l.from) && q.times === l.times)) astray++;
    }
  });
  return astray;
}

/**
 * The speeds a shortened song needs so that each merged row lasts as long as the
 * rows in it did (`lengths` of its outline entries, by planShortenSong: {ticks,
 * plain: those of the speed in force, bpm: the tempo a folded `T` leaves, or 0,
 * several: whether it took any row in}). At the factor's multiple of the speed
 * most rows do; not the last of a cue the factor does not divide, a row with a
 * change of speed or tempo or a pattern delay inside it, or one a jump leaves
 * part-way. Such a row gets an `A` of its own, and every row the song goes on to
 * from it, by whatever way, one that says the speed again. What the rows'
 * lengths were made of (`S $6x`, `S $Ex`, each other `A` and `T`) goes.
 *
 * Returns {edits: `cue:lane` → [{r, op, sub, arg}], uneven}: the rows no lane had
 * room to say a speed on, which are as long as the speed in force makes them.
 */
function fitRowLengths(song, patterns, cues, outline, startSpeed, wide, { laneWithRoom, give }) {
  const made = Object.assign(Object.create(song), { patterns, cues });
  const { entries } = made.songMap();
  const at = entries.flatMap((e) => range(0, e.rowLimit).map((r) => ({ i: e.cue, r })));
  const want = at.map(({ i, r }) => (outline[i].lengths?.[r] ? { ...outline[i].lengths[r] } : null));
  const slots = wide ? [5, 10] : [5];
  const cellsOf = ({ i, r }) => {
    const list = [];
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const p = cues[i][ch] & PAT_MASK;
      const cell = p === PAT_MASK ? null : patterns[p]?.[r];
      if (cell) list.push({ ch, b: cellBytes(cell, wide) });
    }
    return list;
  };
  const edits = new Map();
  const edit = (i, ch, e) => { const k = `${i}:${ch}`; (edits.get(k) ?? edits.set(k, []).get(k)).push(e); };
  /** Say `arg` with `op` on a row, once, whatever says something else with it
   *  now. */
  const say = (place, cells, op, arg, sets) => {
    const { i, r } = place;
    const has = cells.flatMap(({ ch, b }) => slots.filter((q) => b[q] === op && sets(b[q + 1], b[q + 2]))
      .map((q) => ({ ch, arg: b[q + 1] | (b[q + 2] << 8), waits: delayTicksOf(b, wide) > 0 })));
    if (has.length && has.every((h) => h.arg === arg)) return;
    const to = has.find((h) => !h.waits)?.ch ?? laneWithRoom(i, r, { atOnce: true }) ?? has[0]?.ch;
    if (to === undefined) return;
    for (const h of has) edit(i, h.ch, { r, op, arg: null });
    edit(i, to, { r, op, arg });
    if (!has.some((h) => h.ch === to)) give(i, to, r);
  };
  const speedArg = (lo, hi) => hi !== 0;
  const flow = songRows(made);
  const said = flow.map((row) => row.speed);
  // Where the rows with a length of their own are entered at another speed they
  // must say it. Where one cannot, whatever led to it at another speed gives up
  // its own length, or, that being the odd one, the row itself does.
  let need = [], uneven = 0;
  for (let round = 0; round < 8; round++) {
    flow.forEach((row, k) => { row.speed = want[k]?.ticks ?? said[k]; });
    const states = rowStates(flow, { speed: startSpeed, bpm: 1 });
    need = want.map((w, k) => w !== null && states[k].some((s) => s.speed !== w.ticks));
    let stuck = false;
    need.forEach((yes, k) => {
      if (!yes || said[k] || laneWithRoom(at[k].i, at[k].r, { atOnce: true }) !== undefined) return;
      const give = (w) => { w.ticks = w.plain; stuck = true; uneven++; };
      if (want[k].ticks !== want[k].plain) give(want[k]);
      else flow.forEach((row, p) => { if (want[p] && want[p].ticks !== want[p].plain && row.next.includes(k)) give(want[p]); });
    });
    if (!stuck) break;
  }
  at.forEach((place, k) => {
    const w = want[k];
    if (!w || !(need[k] || said[k] || w.bpm || (w.several && (flow[k].again || flow[k].extra)))) return;
    const cells = cellsOf(place);
    if (w.several) {
      let kept = false;
      for (const { ch, b } of cells) for (const q of slots) {
        const sub = b[q + 2] >>> 4;
        // (One that all the row's rows had goes on repeating it, said once.)
        if (b[q] === EFFECT_S && sub === 0xe && w.again && !kept) { kept = true; continue; }
        if (b[q] === EFFECT_S && (sub === 0x6 || sub === 0xe)) edit(place.i, ch, { r: place.r, op: EFFECT_S, sub, arg: null });
      }
    }
    if (w.bpm) {
      const [lo, hi] = tempoArg(w.bpm);
      say(place, cells, EFFECT_T, lo | (hi << 8), (a, b) => tempoOfArg(a, b) !== 0);
    }
    if (need[k] || said[k]) say(place, cells, EFFECT_A, w.ticks << 8, speedArg);
  });
  return { edits, uneven };
}

/**
 * One output cue's two instruction words. The row limit follows the cue's own
 * new length; HALT and the flow instruction stay with it, since a cue keeps its
 * place in the order list even when the music running through it has moved.
 */
function rewriteInstructions(song, o, newIdx, newOf) {
  // The HEAD of a split cue is not where that cue ends any more, so everything
  // that happens at a cue's end — its HALT, its flow instruction — belongs to
  // the half below it and this one says only how long it is.
  if (o.noEnd) return [encLen(o.limit), 0];
  const info = cueInfo(song.cues[o.inherit]);
  const src = cueInstructionWords(song.cues[o.inherit]);
  // A cue whose length is unchanged keeps its words byte-for-byte — the rebuild
  // below is faithful but not literal (it would spell a plain HALT beside a LEN
  // as one HALT@), and a cue that only changed CONTENT has no business
  // rewriting its instructions. The one thing that can move under it is a jump,
  // when the cue list it counts in changed.
  if (o.limit === o.srcLimit) {
    const flow = info.flow;
    if (!flow || retarget(flow, o.inherit, newIdx, newOf) === flow.arg) return src;
  }
  const out = [0, 0];
  let hasLimit = false;
  for (let k = 0; k < 2; k++) {
    const inst = k === 0 ? info.inst0 : info.inst1;
    switch (inst.type) {
      case INST_PATLEN:
        out[k] = encLen(o.limit);
        hasLimit = true;
        break;
      case INST_HALTAT:
        // "halt at x" IS the row limit, so the two move together.
        out[k] = encHaltAt(o.limit);
        hasLimit = true;
        break;
      case INST_HALT:
        if (o.limit === PATTERN_ROWS) out[k] = src[k];
        else { out[k] = encHaltAt(o.limit); hasLimit = true; }
        break;
      case INST_GOBACK: case INST_SKIP: case INST_JUMP:
        out[k] = encFlow(inst.type, retarget(inst, o.inherit, newIdx, newOf));
        break;
      default: break; // NOP
    }
  }
  if (!hasLimit && o.limit !== PATTERN_ROWS) {
    // Nothing carried the length yet. Prefer a free word; with both taken (two
    // flow instructions — legal, if meaningless) the length wins, because it
    // decides what actually plays.
    out[out[0] === 0 ? 0 : 1] = encLen(o.limit);
  }
  return out;
}

/** A flow instruction's argument after the cue list moved under it: JMP is an
 *  absolute index, BAK/FWD are distances, so all three are re-derived from where
 *  their TARGET ended up. */
function retarget(inst, srcCue, newIdx, newOf) {
  const at = (c) => newOf[clampInt(c, 0, newOf.length - 1)];
  switch (inst.type) {
    case INST_JUMP: return clampInt(at(inst.arg), 0, 0xfff);
    case INST_GOBACK: return clampInt(newIdx - at(srcCue - inst.arg), 0, 0xfff);
    case INST_SKIP: return clampInt(at(srcCue + inst.arg) - newIdx, 0, 0xfff);
    default: return inst.arg;
  }
}
