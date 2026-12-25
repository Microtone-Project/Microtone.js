// How a song's rows follow each other and how long each lasts, read off its
// cells and its cue instructions: the way the engine takes through them
// (core/engine/c/src/row.c te_advance_row_position), without playing anything.
// Shorten song… (songrows.js) asks it twice: of the song as it stands, for how
// long the rows a merged row takes in lasted, and of the song it made, for
// which rows are reached at a speed that is not theirs.
//
// A row is named by its number in the song, top to bottom (Song.songMap).

import { INST_GOBACK, INST_SKIP, INST_JUMP } from "../../core/engine/state.js";
import { MAX_VOICES } from "../../core/format/taud-const.js";

const PAT_MASK = 0x7fff;
const OP_A = 0x0a, OP_B = 0x0b, OP_C = 0x0c, OP_S = 0x1c, OP_T = 0x1d;

const BPM_LO = 25;
export const BPM_HI = 1048;

/** The BPM a `T` argument sets (effects.c OP_T), or 0 for a slide, a reserved
 *  form or an empty one. The plain set ignores its low byte: `T $6405` is 125. */
export function tempoOfArg(lo, hi) {
  if (hi === 0) return 0;
  if (hi >= 0xfc && lo !== 0) return Math.min(0x118 + (0xff - hi) * 0xff + lo, BPM_HI);
  if (hi === 0xfb && lo !== 0) return 0; // reserved
  return hi + BPM_LO;
}

/** The slowest tempo a `T` can set: 25 has no set form, `T $0000` being a slide. */
export const BPM_SET_LO = BPM_LO + 1;

/** …and back: the `T` argument [lo, hi] that sets `bpm`, rounded and held to
 *  BPM_SET_LO…BPM_HI. */
export function tempoArg(bpm) {
  const v = Math.max(BPM_SET_LO, Math.min(BPM_HI, Math.round(bpm)));
  if (v <= 280) return [0, v - BPM_LO];
  const k = Math.floor((v - 281) / 255);
  return [v - 280 - 255 * k, 0xff - k];
}

/**
 * Every row of `song`: what it does to the time — `speed` (its `A`, or 0), `bpm`
 * (its `T`, or 0), `again` (how often `S $Ex` repeats it) and `extra` (the ticks
 * `S $6x` adds) — and the rows that can play after it, `next`. `leaves`: a `B`
 * or `C` on it always leads away. `loops`: the pattern loops that end on it, as
 * {ch: the lane, from: the row it goes back to, times, top: whether that is the
 * cue's top for want of an `S $B0`}. `notes`: how many it strikes; `quiet`:
 * nothing on it but what says how often or where to go on. Of several commands of a kind the engine takes
 * the last `A` and `T`, the first `B`, `C` and `S $Ex`, and every `S $6x`. A
 * pattern loop (`S $Bx`) names both ways on: back to its start, and out of it.
 */
export function songRows(song) {
  const { entries } = song.songMap();
  const rows = [];
  const after = (e) => {                      // the cue that plays when `e` is over, or null
    if (e.info.isHalt) return null;
    const f = e.info.flow;
    const cue = !f ? e.cue + 1 : f.type === INST_GOBACK ? Math.max(0, e.cue - f.arg)
      : f.type === INST_SKIP ? e.cue + f.arg : f.type === INST_JUMP ? f.arg : e.cue + 1;
    return entries[cue] ?? null;
  };
  // A `C` past the rows of the cue it leads to starts it at row 0.
  const landing = (e, row) => (e ? [e.startRow + (row < e.rowLimit ? Math.max(0, row) : 0)] : []);
  for (const e of entries) {
    const loopFrom = new Array(MAX_VOICES).fill(-1);
    for (let r = 0; r < e.rowLimit; r++) {
      const row = { speed: 0, bpm: 0, again: 0, extra: 0, leaves: false, loops: [], notes: 0, quiet: true, next: [] };
      let b = -1, c = -1, repeats = false;
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = song.cues[e.cue][ch] & PAT_MASK;
        const cell = p === PAT_MASK ? null : song.patterns[p]?.[r];
        if (!cell) continue;
        if (cell.note >= 0x20) row.notes++;
        if (cell.note || cell.instrment || !(cell.volumeEff === 3 && !cell.volume) || !(cell.panEff === 3 && !cell.pan && !cell.azimuth && !cell.elevation)) row.quiet = false;
        for (const [op, arg] of [[cell.effect, cell.effectArg], [cell.effect2, cell.effectArg2]]) {
          const hi = arg >>> 8, lo = arg & 0xff, x = hi & 0x0f;
          if (op && op !== OP_B && op !== OP_C && !(op === OP_S && [0xb, 0xe].includes(hi >>> 4))) row.quiet = false;
          if (op === OP_A) row.speed = hi || row.speed;
          else if (op === OP_T) row.bpm = tempoOfArg(lo, hi) || row.bpm;
          else if (op === OP_B) { if (b < 0) b = arg; }
          else if (op === OP_C) { if (c < 0) c = arg; }
          else if (op === OP_S && hi >>> 4 === 0x6) row.extra += x;
          else if (op === OP_S && hi >>> 4 === 0xe) { if (!repeats) row.again = x; repeats = true; }
          else if (op === OP_S && hi >>> 4 === 0xb) {
            if (x === 0) loopFrom[ch] = r;
            else row.loops.push({ ch, from: e.startRow + Math.max(0, loopFrom[ch]), times: x, top: loopFrom[ch] < 0 });
          }
        }
      }
      row.leaves = b >= 0 || c >= 0;
      if (b >= 0) row.next = landing(entries[b], c);
      else if (c >= 0) row.next = landing(after(e), c);
      else if (r + 1 < e.rowLimit) row.next = [e.startRow + r + 1];
      else row.next = landing(after(e), 0);
      if (b < 0) row.next.push(...row.loops.map((l) => l.from));
      rows.push(row);
    }
  }
  return rows;
}

/**
 * The time `list` (rows of songRows, one after the other) takes when it is come
 * to at `speed` and `bpm`: `len`, in ticks of the tempo it ends at, and where in
 * it each row begins, `at`. Of a row by itself the length is its speed alone:
 * what `S $6x` and `S $Ex` do to it they go on doing. So does, `again`, an `S $Ex`
 * all of the rows have, where only the first has anything to repeat: one row,
 * spaced out by Lengthen song….
 */
export function timeOver(list, { speed, bpm }) {
  const last = list.reduce((b, row) => row.bpm || b, bpm);
  const again = list.every((row, k) => row.again === list[0].again && (k === 0 || row.quiet)) ? list[0].again : 0;
  const at = [];
  let len = 0;
  for (const row of list) {
    speed = row.speed || speed;
    bpm = row.bpm || bpm;
    at.push(len);
    len += ((list.length > 1 ? speed + row.extra : speed) * (again ? 1 : list.length > 1 ? 1 + row.again : 1) * last) / bpm;
  }
  return { at, len, speed, bpm, again };
}

/**
 * The speeds and tempi every row can be reached with — [{speed, bpm}] per row,
 * one wherever the song always comes to it alike — following every way from the
 * top. What no way leads to (a section a host starts by itself, the cues below
 * a halt) is entered with what stands above it on the page.
 */
export function rowStates(rows, start) {
  const states = rows.map(() => []);
  const from = (seed, state, open) => {
    const work = [[seed, state]];
    while (work.length) {
      const [at, s] = work.pop();
      if (!open(at) || states[at].some((k) => k.speed === s.speed && k.bpm === s.bpm)) continue;
      states[at].push(s);
      const on = { speed: rows[at].speed || s.speed, bpm: rows[at].bpm || s.bpm };
      for (const n of rows[at].next) work.push([n, on]);
    }
  };
  if (rows.length) from(0, start, () => true);
  const played = states.map((s) => s.length > 0);
  let above = start;
  rows.forEach((row, at) => {
    if (!states[at].length) from(at, above, (n) => !played[n]);
    above = { speed: row.speed || above.speed, bpm: row.bpm || above.bpm };
  });
  return states;
}

/** How long the song's rows last, each played once from top to bottom, in
 *  seconds (a tick is 2.5 s ÷ BPM). */
export function songTime(song) {
  let speed = song.tickRate, bpm = song.bpm, t = 0;
  for (const row of songRows(song)) {
    speed = row.speed || speed;
    bpm = row.bpm || bpm;
    t += ((speed + row.extra) * (1 + row.again) * 2.5) / bpm;
  }
  return t;
}
