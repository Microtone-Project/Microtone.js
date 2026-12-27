// The order a song's rows play in, for the module exports (modexport.js,
// itexport.js). Taud's B, C, S $Bx and S $Ex have the letters of a tracker's
// jumps, breaks, pattern loops and row delays, and not its rules: in ProTracker
// and Impulse Tracker a loop's start and count outlive the pattern, in Impulse
// Tracker a loop that is over starts the next on the row after it, in
// ProTracker a break beside a row delay skips a row. So the same commands can
// lead somewhere else there.
//
// `inPlayOrder` exports a song, walks the module by its own tracker's rules
// beside Taud's walk through the song, and where the two part does the least
// that brings them together: it MENDS the song (a start of its own for every
// loop that has none, a break to row 0 where it is the song's end), or LAYS IT
// OUT, the rows written out in the order they play with no jump, break or loop
// left but the one back to where the song goes on from. (And for a .mod it sees
// to the speed and tempo the song comes back to its start with.)
//
// The machines are twins of those in vendor/converters/taud_common.py ("Row
// flow"), which say where each rule was read in the trackers: `rowsProTracker`
// of rows_protracker, `rowsImpulseTracker` of rows_impulsetracker. A change to
// one is a change to both; test/node/rowflow.test.js holds these against the
// same recorded answers of the originals. tools/flowfuzz.py asks the originals
// about exported songs.
//
// Pure: no DOM.

import { EffectOp } from "../../core/engine/tables.js";
import { TaudPlayData, INST_GOBACK, INST_SKIP, INST_JUMP } from "../../core/engine/state.js";
import { CUE_EMPTY, MAX_VOICES, NUM_CUES } from "../../core/format/taud-const.js";
import { cueInfo } from "../doc/document.js";
import { tempoOfArg } from "../doc/songflow.js";
import { encLen } from "../doc/songrows.js";

const OP = EffectOp;
const ROWS = 64;
/** A longer walk is cut there (taud_common.py FLOW_LIMIT). */
const WALK_LIMIT = 64 * 1024;
/** …and one for a song's length there: loops inside loops can go on for longer
 *  than anyone will listen. */
const LENGTH_LIMIT = 256 * 1024;

// ── the machines ────────────────────────────────────────────────────────────
//
// Each yields {state, pos, row, fresh, over} for every row's time: `fresh` false
// for a delayed row's repeats, `over` where the song's end has just been gone
// past. `cmds(pos, row)` lists a row's commands in channel order as [channel,
// kind, value]: "B" a jump, "C" a break, "L" a pattern loop (0 its start), "E" a
// row delay.

const held = (of) => Object.keys(of).filter((ch) => of[ch]).map((ch) => `${ch}=${of[ch]}`).join();

/** ProTracker 1.1A to 2.3D. (`over` is stricter than the twin's: a song whose last
 *  row has a break and a delay does not start again at its first row, but the second.) */
export function* rowsProTracker(cmds, orders, rows = ROWS) {
  const start = {}, count = {};
  let pos = 0, row = 0, brk = 0, left = 0, over = false, cells = [];
  for (;;) {
    const fresh = left === 0;
    if (fresh) cells = cmds(pos, row);
    yield { state: `${pos}.${row}/${held(start)}/${held(count)}`, pos, row, fresh, over };
    let loop = false, jump = false, to = null, armed = 0;
    for (const [ch, kind, val] of cells) {
      if (kind === "L") {
        if (val === 0) { start[ch] = row % rows; continue; }
        count[ch] = count[ch] ? count[ch] - 1 : val;
        if (count[ch]) { brk = start[ch] ?? 0; loop = true; }
      } else if (!fresh) continue;
      else if (kind === "B") { to = val; brk = 0; jump = true; }
      else if (kind === "C") { brk = val; jump = true; }
      else if (kind === "E") armed = val + 1;
    }
    row++;
    left = Math.max(0, (armed || left) - 1);
    if (left) row--;
    if (loop) { row = brk; brk = 0; }
    over = false;
    if (row >= rows || jump) {
      row = brk; brk = 0;
      pos = to === null ? pos + 1 : to;
      if (pos >= orders) { pos = 0; over = to === null && row === 0 && left === 0; }
    }
  }
}

/** Impulse Tracker, of an order list without `+++`s and missing patterns:
 *  `lengths` are the rows of its orders. A command "N", before its cell's others,
 *  is the cell's [note, instrument], either null, and `silent(note, instrument)`
 *  whether they come to no sample: the cell is skipped then, commands and all. */
export function* rowsImpulseTracker(cmds, lengths, silent = () => false) {
  const start = {}, count = {}, last = {};
  let pos = 0, order = 0, row = 0, brk = 0, over = false;
  for (;;) {
    const state = `${pos}.${order}.${row}.${brk}/${held(start)}/${held(count)}/${held(last)}`;
    let skipped = -1;
    const cells = cmds(pos, row).filter(([ch, kind, val]) => {
      if (kind !== "N") return ch !== skipped;
      last[ch] = [val[0] ?? last[ch]?.[0] ?? 0, val[1] ?? last[ch]?.[1] ?? 0];
      if (silent(...last[ch])) skipped = ch;
      return false;
    });
    let to = row + 1, looping = false, jump = false;        // `to` null: leave the pattern
    const times = cells.find(([, kind]) => kind === "E")?.[2] ?? 0;
    for (let rep = 0; rep <= times; rep++) {
      yield { state, pos, row, fresh: rep === 0, over: over && rep === 0 };
      for (const [ch, kind, val] of cells) {
        if (kind === "B") { order = val - 1; to = null; jump = true; }
        else if (kind === "C") { if (!looping) { brk = val; to = null; } }
        else if (kind === "L" && val === 0) start[ch] = row;
        else if (kind === "L") {
          count[ch] = count[ch] ? count[ch] - 1 : val;
          if (count[ch]) { to = start[ch] ?? 0; looping = true; }
          else start[ch] = row + 1;
        }
      }
    }
    over = false;
    if (to !== null && to < lengths[pos]) { row = to; continue; }
    pos = order + 1;
    const wrapped = pos >= lengths.length;
    if (wrapped) pos = 0;
    over = wrapped && !jump && !brk;
    order = pos;
    row = brk < lengths[pos] ? brk : 0;
    brk = 0;
  }
}

/** Taud's own (row.c te_advance_row_position, effects.c B, C, S $Bx, S $Ex),
 *  of the song as it stands: Pattern Dittos, `S $Dx` before a command and what
 *  the cue sheet says included. Ends where the song does; past its last used cue
 *  is an end too. Yields `src` besides: the row each lane's ditto takes its cell
 *  from (-1: none), or null; and `pace`: the [speed, tempo] the row sets, null for
 *  neither, once the next has been asked for. `paced`: a row played at another
 *  speed or tempo is another. `after`, likewise filled in by then: how many
 *  `seconds` the row lasts, its repeats included, and whether the song `halts` at
 *  its end. */
function* rowsTaud(doc, songIndex, paced = false) {
  const song = doc.songs[songIndex], wide = doc.wideCells, lanes = doc.channelCount;
  const cues = song.lastUsedCue() + 1;
  const slotsOf = (c) => (wide ? [[c.effect, c.effectArg], [c.effect2, c.effectArg2]] : [[c.effect, c.effectArg]]);
  // The commands of a cell, [kind, value, the tick they run on].
  const read = (c) => {
    const slots = slotsOf(c), out = [];
    const waits = slots.find(([op, arg]) => op === OP.OP_S && arg >>> 12 === 0xd);
    const at = waits ? (waits[1] >>> 8) & 0xf : 0;
    for (const [op, arg] of slots) {
      const x = (arg >>> 8) & 0xf;
      if (op === OP.OP_B) out.push(["B", arg, at]);
      else if (op === OP.OP_C) out.push(["C", Math.min(arg, 63), at]);
      else if (op === OP.OP_A) { if (arg >>> 8) out.push(["A", arg >>> 8, at]); }
      else if (op === OP.OP_T) {
        const bpm = tempoOfArg(arg & 0xff, arg >>> 8);
        if (bpm) out.push(["T", bpm, at]);
        else if (arg < 0x20) out.push(["U", arg < 0x10 ? -arg : arg & 0xf, at]);
      }
      else if (op === OP.OP_S && arg >>> 12 === 0xb) out.push(["L", x, at]);
      else if (op === OP.OP_S && arg >>> 12 === 0xe) out.push(["E", x, at]);
      else if (op === OP.OP_S && arg >>> 12 === 0x6) out.push(["X", x, at]);
    }
    return out;
  };
  const patterns = new Map();         // pattern → {cells: its commands by row, dittos: whether it has any}
  let timed = false, dittos = false;  // whether the song has commands that wait, or dittos
  const patternOf = (p) => {
    if (!patterns.has(p)) {
      const rows = song.patterns[p] ?? null;
      const cells = rows && rows.map(read), ditto = rows !== null && rows.some((c) => c.effect === OP.OP_7 && c.effectArg !== 0);
      timed ||= cells !== null && cells.some((list) => list.some(([kind, , at]) => at > 0 && !"AXTU".includes(kind)));
      dittos ||= ditto;
      patterns.set(p, rows && { rows, cells, ditto });
    }
    return patterns.get(p);
  };
  const infos = song.cues.slice(0, cues).map(cueInfo);
  const played = infos.map((_, c) => Array.from({ length: lanes }, (_, ch) => {
    const p = song.cues[c][ch] & CUE_EMPTY;
    return p === CUE_EMPTY ? null : patternOf(p);
  }));
  const start = {}, count = {};
  const ditto = {};                   // lane → [first row of the source, its rows, the last row of the copies]
  let pos = 0, row = 0, speed = song.tickRate > 0 ? song.tickRate : 6, tempo = song.bpm;
  // The clock: `bpm` is the tempo with its slides, and `slides` theirs, lane →
  // [a tick's, the tick its cell is read at]. A row takes a lane's slide away,
  // but only where the lane has a pattern: it goes on through a cue without one.
  let bpm = song.bpm;
  const slides = {};
  while (pos < cues) {
    const { rowLimit, isHalt, flow } = infos[pos];
    const cells = [];
    let src = null;
    played[pos].forEach((p, ch) => {
      if (p === null) return;
      let list = p.cells[row];
      if (p.ditto) {
        const raw = p.rows[row], len = raw.effectArg >>> 8, times = raw.effectArg & 0xff;
        if (raw.effect === OP.OP_7 && raw.effectArg !== 0 && len > 0 && times > 0 && len <= row) {
          ditto[ch] = [row - len, len, Math.min(row + len * times - 1, rowLimit - 1)];
        }
        const [from, n, end] = ditto[ch] ?? [0, 0, -1];
        if (n > 0 && row >= from + n && row <= end) {
          (src ??= new Array(lanes).fill(-1))[ch] = from + ((row - from) % n);
          list = read(dittoCell(raw, p.rows[src[ch]], wide));
        }
      }
      for (const [kind, val, at] of list) cells.push([ch, kind, val, at]);
    });
    const state = `${pos}.${row}/${held(start)}/${held(count)}${timed || paced ? `/${speed}` : ""}${paced ? `/${tempo}` : ""}${dittos ? `/${held(ditto)}` : ""}`;
    cells.sort((a, b) => a[3] - b[3]);
    let b = null, c = null, local = false, times = null;
    const pace = [null, null], after = { seconds: 0, halts: false };
    for (let rep = 0; rep <= (times ?? 0); rep++) {
      yield { state, pos, row, fresh: rep === 0, over: false, src, pace, after };
      played[pos].forEach((p, ch) => { if (p !== null) delete slides[ch]; });
      let extra = 0, tick = 0;
      const ticksTo = (end) => {
        for (; tick < end; tick++) {
          for (const [by, from] of Object.values(slides)) {
            if (tick > from) bpm = Math.min(Math.max(bpm + by, 25), 280);
          }
          after.seconds += 2.5 / bpm;
        }
      };
      for (const [ch, kind, val, at] of cells) {
        if (at > 0 && at >= speed + extra) break;           // the row is over before its tick
        ticksTo(at);
        if (kind === "A") speed = pace[0] = val;
        else if (kind === "T") tempo = bpm = pace[1] = val;
        else if (kind === "U") slides[ch] = [val, at];
        else if (kind === "X") extra += val;
        else if (kind === "E") times ??= val;
        else if (kind === "B") b ??= Math.min(val, NUM_CUES - 1);
        else if (kind === "C") c ??= val;
        else if (val === 0) start[ch] = row;
        else if (rep === 0) {                               // (a delayed row is one visit)
          count[ch] = count[ch] ? count[ch] - 1 : val;
          if (count[ch]) { c = start[ch] ?? 0; local = true; }
        }
      }
      ticksTo(Math.max(speed + extra, tick + 1));           // (the tick a lower speed is set on plays out)
    }
    if (b === null && c !== null && local) { row = c; continue; }
    if (b === null && c === null && row + 1 < rowLimit) { row++; continue; }
    if (b === null) {
      if (isHalt) { after.halts = true; return; }
      pos = flow === null ? pos + 1 : flow.type === INST_GOBACK ? Math.max(pos - flow.arg, 0)
        : flow.type === INST_SKIP ? pos + flow.arg : flow.arg;
    } else pos = b;
    row = c ?? 0;
    for (const of of [start, count, ditto]) for (const ch in of) delete of[ch];
  }
}

/** A cell a Pattern Ditto covers, as the engine plays it (row.c
 *  te_apply_tracker_row): what it leaves empty is the source row's. */
function dittoCell(raw, src, wide) {
  const c = new TaudPlayData();
  const noted = raw.note !== 0 ? raw : src;
  c.noteFine = noted.noteFine; c.note = noted.note;
  c.instrment = raw.instrment || src.instrment;
  const vol = raw.volumeEff === 3 && raw.volume === 0 ? src : raw;
  c.volume = vol.volume; c.volumeEff = vol.volumeEff;
  const pan = raw.panEff === 3 && (wide ? raw.azimuth === 0 && raw.elevation === 0 : raw.pan === 0) ? src : raw;
  c.pan = pan.pan; c.panEff = pan.panEff; c.azimuth = pan.azimuth; c.elevation = pan.elevation;
  const own = raw.effect !== 0 && !(raw.effect === OP.OP_7 && raw.effectArg !== 0);
  const from = own ? raw : src.effect !== OP.OP_7 && src.effect !== 0 ? src : null;
  if (from !== null) { c.effect = from.effect; c.effectArg = from.effectArg; }
  const beside = from === src ? src : raw;
  c.effect2 = beside.effect2; c.effectArg2 = beside.effectArg2;
  return c;
}

// ── walks ───────────────────────────────────────────────────────────────────

/** A machine followed to the song's end, or once round: {steps: [{pos, row,
 *  again: its repeats, src, pace}], back: the step the song goes back to, or null
 *  where it ends, cut: whether it was too long to follow}. */
export function walkOf(rows) {
  const steps = [], seen = new Map();
  let ended = false;
  for (const { state, pos, row, fresh, over, src = null, pace = null } of rows) {
    ended ||= over;
    if (ended && fresh) break;
    if (!fresh) { steps[steps.length - 1].again++; continue; }
    if (seen.has(state)) return { steps, back: seen.get(state), cut: false };
    if (steps.length >= WALK_LIMIT) return { steps, back: null, cut: true };
    seen.set(state, steps.length);
    steps.push({ pos, row, again: 0, src, pace });
  }
  return { steps, back: null, cut: false };
}

/** What sounds in each row's time of a walk, as numbers, with its shortest
 *  lead-in and its shortest round: two that play the same for ever are equal.
 *  `rowOf(pos, row)` is the [cue, row, held] of the song a row of the walk is;
 *  `quiet(cue, row)`: whether a repeat of that row is the same as the row. */
function timesOf({ steps, back, cut }, rowOf, quiet) {
  let list = [], end = null;
  steps.forEach(({ pos, row, again }, i) => {
    if (i === back) end = list.length;
    const [cue, at, repeats = false] = rowOf(pos, row), n = (cue * ROWS + at) * 2;
    const more = quiet(cue, at) ? 0 : 1;
    list.push(n + (repeats ? more : 0));
    for (let k = 0; k < again; k++) list.push(n + more);
  });
  if (end !== null) {
    let n = list.length - end;
    for (let d = 1; d <= n / 2; d++) {
      if (n % d !== 0) continue;
      let i = end + d;
      while (i < list.length && list[i] === list[i - d]) i++;
      if (i === list.length) { n = d; break; }
    }
    while (end > 0 && list[end - 1] === list[end - 1 + n]) end--;
    list = list.slice(0, end + n);
  }
  return { list, end, cut };
}

const sameTimes = (a, b) => a.end === b.end && a.cut === b.cut && a.list.length === b.list.length &&
  a.list.every((v, i) => v === b.list[i]);

// ── the song laid out ───────────────────────────────────────────────────────

/**
 * `doc` with song `songIndex`'s rows in the order `walk` plays them, a cue for
 * every run of consecutive rows (`packed`: every cue filled up instead, for a
 * song in too many pieces), with no jump, break or loop left and no Pattern
 * Ditto. `orders`: the cues a module holds. `written`: which delayed rows are
 * written out, as the row and as many more that strike nothing: "all", or, where
 * the tracker skips a row beside a break and a delay, those a cue would "end" on.
 *
 * Returns {doc, rows: the [cue, row, held] of the song by new cue and row}, or
 * null where it is too long.
 */
function laidOut(doc, songIndex, walk, { orders, written = null, packed = false }) {
  const song = doc.songs[songIndex], wide = doc.wideCells, lanes = doc.channelCount;
  if (walk.cut) return null;
  // ── the pieces ──
  let list = [];                      // {pos, row, src, again, held, turn: the song goes back to here}
  walk.steps.forEach((s, i) => list.push({ ...s, held: false, turn: i === walk.back }));
  const writeOut = (s) => [{ ...s, again: 0 }, ...Array.from({ length: s.again }, () => ({ ...s, again: 0, held: true, turn: false }))];
  if (written === "all") list = list.flatMap(writeOut);
  const pieces = [];
  for (const s of list) {
    const piece = pieces[pieces.length - 1], last = piece?.[piece.length - 1];
    const goesOn = last && piece.length < ROWS && !s.turn &&
      (packed || (last.pos === s.pos && (s.held ? last.row === s.row : last.row + 1 === s.row)));
    if (goesOn) piece.push(s); else pieces.push([s]);
  }
  if (written === "end") {
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i], last = piece[piece.length - 1];
      const leaves = piece.length < ROWS || (i === pieces.length - 1 && walk.back !== null);
      if (last.again === 0 || !leaves) continue;
      const tail = writeOut(piece.pop());
      if (piece.length > 0 && piece.length + tail.length > ROWS) pieces.splice(++i, 0, tail);
      else piece.push(...tail);
    }
  }
  if (pieces.length > orders || pieces.length > 0xfff) return null;
  const back = pieces.findIndex((piece) => piece[0].turn);

  // ── their patterns ──
  const infos = song.cues.map((words) => words.map((w) => w & CUE_EMPTY));
  const blank = new TaudPlayData();
  blank.volumeEff = blank.panEff = 3;
  const cells = new Map(), patterns = [], numbers = new Map(), cues = [];
  const winners = new Map();          // `cue.row` → the lane and slot whose S $Ex counts
  const cellOf = (s, ch) => {
    const p = infos[s.pos][ch], rows = p === CUE_EMPTY ? null : song.patterns[p];
    if (!rows) return null;
    const from = s.src?.[ch] ?? -1;
    const key = `${p}.${s.row}.${from}.${s.again}.${s.held}.${s.again > 0 && firstDelay(s) === ch}`;
    if (!cells.has(key)) {
      const c = from >= 0 ? dittoCell(rows[s.row], rows[from], wide) : copyCell(rows[s.row]);
      cells.set(key, { key, cell: withoutFlow(c, { again: s.again, wins: s.again > 0 && firstDelay(s) === ch, held: s.held, wide }) });
    }
    return cells.get(key);
  };
  // The lane whose row delay is the row's: the first to run (of two in a cell, the first slot's).
  const firstDelay = (s) => {
    const key = `${s.pos}.${s.row}`;
    if (!winners.has(key)) {
      let best = null;
      for (let ch = 0; ch < lanes; ch++) {
        const p = infos[s.pos][ch], rows = p === CUE_EMPTY ? null : song.patterns[p];
        if (!rows) continue;
        const from = s.src?.[ch] ?? -1, c = from >= 0 ? dittoCell(rows[s.row], rows[from], wide) : rows[s.row];
        const slots = [[c.effect, c.effectArg], ...(wide ? [[c.effect2, c.effectArg2]] : [])].filter(([op]) => op === OP.OP_S);
        if (!slots.some(([, arg]) => arg >>> 12 === 0xe)) continue;
        const at = ((slots.find(([, arg]) => arg >>> 12 === 0xd)?.[1] ?? 0) >>> 8) & 0xf;
        if (best === null || at < best.at) best = { ch, at };
      }
      winners.set(key, best?.ch ?? -1);
    }
    return winners.get(key);
  };
  pieces.forEach((piece, i) => {
    const words = new Array(MAX_VOICES).fill(CUE_EMPTY);
    for (let ch = 0; ch < lanes; ch++) {
      const list = piece.map((s) => cellOf(s, ch));
      if (list.every((c) => c === null)) continue;
      const key = list.map((c) => c?.key ?? "").join();
      if (!numbers.has(key)) {
        numbers.set(key, patterns.length);
        patterns.push(Array.from({ length: ROWS }, (_, r) => list[r]?.cell ?? copyCell(blank)));
      }
      words[ch] = numbers.get(key);
    }
    cues.push(cueWords(words, piece.length, i < pieces.length - 1 ? 0 : back >= 0 ? 0xf000 | back : 0x0100));
  });
  return { doc: withSong(doc, songIndex, { patterns, cues }), rows: pieces.map((piece) => piece.map((s) => [s.pos, s.row, s.held])) };
}

/** A cue of `patterns` (a word a lane) and `rows`, with one more instruction. */
function cueWords(patterns, rows, instruction) {
  const words = Uint16Array.from(patterns);
  [rows < ROWS ? encLen(rows) : 0, instruction].forEach((word, k) => { for (let b = 0; b < 16; b++) if (word & (1 << b)) words[16 * k + b] |= 0x8000; });
  return words;
}

/** `doc` as it is, but for some fields of one song. */
function withSong(doc, songIndex, fields) {
  const view = Object.create(doc);
  view.songs = doc.songs.map((s, i) => (i === songIndex ? Object.assign(Object.create(s), fields) : s));
  return view;
}

function copyCell(c) {
  return Object.assign(new TaudPlayData(), c);
}

/** In-place: a cell without its jumps, breaks and pattern loops, and without
 *  its row delays but the one that counts (`wins`), which is `again`. `held`: as
 *  a delayed row's repeat plays it, which strikes nothing unless a note delay
 *  does it again (row.c begin_cell). */
function withoutFlow(c, { again, wins, held, wide }) {
  const slots = wide ? [["effect", "effectArg"], ["effect2", "effectArg2"]] : [["effect", "effectArg"]];
  const says = (sub) => slots.find(([op, arg]) => c[op] === OP.OP_S && c[arg] >>> 12 === sub);
  const delay = wins ? says(0xe) : undefined;
  if (held && !((c[says(0xd)?.[1]] ?? 0) & 0xf00)) { c.note = 0; c.noteFine = 0; c.instrment = 0; }
  for (const [op, arg] of slots) {
    const sub = c[op] === OP.OP_S ? c[arg] >>> 12 : -1;
    if (c[op] === OP.OP_B || c[op] === OP.OP_C || c[op] === OP.OP_7 || sub === 0xb || (sub === 0xe && delay?.[0] !== op)) c[op] = c[arg] = 0;
    else if (sub === 0xe) c[arg] = 0xe000 | (again << 8);
  }
  return c;
}

/** Whether a row strikes nothing and sets nothing, so that its repeats and the
 *  row itself are the same. */
function quietRows(doc, songIndex) {
  const song = doc.songs[songIndex], known = new Map();
  return (cue, row) => {
    const key = cue * ROWS + row;
    if (!known.has(key)) {
      known.set(key, Array.from(song.cues[cue] ?? []).every((w) => {
        const c = (w & CUE_EMPTY) === CUE_EMPTY ? null : song.patterns[w & CUE_EMPTY]?.[row];
        return !c || (c.note === 0 && c.instrment === 0);
      }));
    }
    return known.get(key);
  };
}

// ── speed and tempo ─────────────────────────────────────────────────────────
//
// A ProTracker module says its starting speed and tempo in the first row of its
// first order, so it takes them again whenever it comes back there, where a Taud
// song goes on at those it has come to.

/** The [speed, tempo] of each row's time in a walk, for ever if it comes round,
 *  with the step: `says(step)` is what the step's row sets, null for neither. */
function* pacesOf({ steps, back }, [speed, tempo], says) {
  for (let i = 0; i < steps.length || back !== null; i++) {
    if (i === steps.length) i = back;
    const now = says(steps[i]);
    speed = now[0] ?? speed; tempo = now[1] ?? tempo;
    for (let k = 0; k <= steps[i].again; k++) yield { speed, tempo, step: steps[i] };
  }
}

/** How many rows' times a walk has until all its paces have been seen: to its
 *  end, or twice round. */
const paceSpan = ({ steps, back }) => steps.reduce((n, s, i) => n + (1 + s.again) * (back !== null && i >= back ? 2 : 1), 0);

/** Whether two walks that play the same rows play them at the same pace. */
function samePace(a, b) {
  const list = [a, b].map(({ walk, start, says }) => pacesOf(walk, start, says));
  for (let n = Math.max(paceSpan(a.walk), paceSpan(b.walk)); n > 0; n--) {
    const [x, y] = list.map((l) => l.next().value);
    if (!x || !y) break;
    if (x.speed !== y.speed || x.tempo !== y.tempo) return false;
  }
  return true;
}

/** Whether a song comes to its first row at more than one pace. */
function changesPace({ walk, start, says }) {
  let first = null, left = paceSpan(walk);
  for (const { speed, tempo, step } of pacesOf(walk, start, says)) {
    if (left-- === 0) break;
    if (step.pos !== 0 || step.row !== 0) continue;
    first ??= [speed, tempo];
    if (first[0] !== speed || first[1] !== tempo) return true;
  }
  return false;
}

/**
 * `doc` with the first cue of a song that never ends once more after its last,
 * and all that goes back to the first going there: so the module's first order,
 * with the starting speed in it, is played once. Null where there is no room.
 * `walk` is the song's; the new cue's number is that of `cues` less one.
 */
function withSecondStart(doc, songIndex, walk, orders) {
  const song = doc.songs[songIndex], slots = doc.wideCells ? [["effect", "effectArg"], ["effect2", "effectArg2"]] : [["effect", "effectArg"]];
  const infos = song.cues.map(cueInfo), halt = infos.findIndex((i) => i.isHalt);
  const n = walk.steps.reduce((most, s) => Math.max(most, s.pos + 1), halt >= 0 ? halt + 1 : song.lastUsedCue() + 1);
  if (n >= orders || n > 0xfff) return null;
  const goesTo = (c) => { const f = infos[c].flow; return f && (f.type === INST_GOBACK ? Math.max(c - f.arg, 0) : f.type === INST_SKIP ? c + f.arg : f.arg); };
  // (Its halts are never come to, and the exporter would end the module at one.)
  const cueOf = (c, flow) => cueWords(song.cues[c].map((w) => w & CUE_EMPTY), infos[c].rowLimit, flow === null ? 0 : 0xf000 | (flow === 0 ? n : flow));
  const cues = Array.from({ length: n }, (_, c) => cueOf(c, goesTo(c)));
  cues.push(cueOf(0, goesTo(0) ?? (n > 1 ? 1 : null)));
  const back = (c) => slots.some(([op, arg]) => c[op] === OP.OP_B && c[arg] === 0);
  const patterns = song.patterns.map((rows) => (!rows?.some(back) ? rows : rows.map((cell) => {
    if (!back(cell)) return cell;
    const c = copyCell(cell);
    for (const [op, arg] of slots) if (c[op] === OP.OP_B && c[arg] === 0) c[arg] = n;
    return c;
  })));
  return withSong(doc, songIndex, { patterns, cues });
}

// ── the export ──────────────────────────────────────────────────────────────

/**
 * Song `songIndex` of `doc` as `make(doc, {mend})` exports it, playing its rows
 * in Taud's order. `make` returns {title, errors, warnings, bytes, walk: the
 * module's walkOf, forced: whether a loop's start took another effect's place,
 * says(pos, row): the [speed, tempo] a row of the module sets}; `mend` asks for a
 * start of their own for the pattern loops that have none, and row 0 for a break
 * the song ends on. `orders`: how many the module holds; `skips`: whether its
 * tracker skips a row beside a break and a delay; `start`: the speed and tempo it
 * begins at without a word, where its first row has to say the song's own, else
 * null.
 *
 * A song that has to be laid out says so in a warning (`laidOut`), one that
 * cannot be, being too long, that it plays in another order (`playOrder`), and
 * one with no room for a second start that it goes back to its first speed there
 * (`paceBack`).
 */
export function inPlayOrder(doc, songIndex, { orders, skips, start = null }, make) {
  const plain = make(doc, {}), song = doc.songs[songIndex];
  const nowhere = [NUM_CUES, 0], limits = song.cues.map((words) => cueInfo(words).rowLimit);
  // (Taud plays what lies past a short cue's end where a break leads there; a module has nothing there.)
  const asItStands = (pos, row) => (row < limits[pos] ? [pos, row] : nowhere);
  const done = ({ walk, forced, says, ...result }, rowOf = asItStands, warning = null) => {
    for (const w of [...result.warnings, ...result.errors]) {        // a finding names the song's own place
      const at = w.where ? rowOf(w.where.cue, w.where.row) : nowhere;
      if (at !== nowhere) w.where = { ...w.where, cue: at[0], row: at[1] };
    }
    if (warning !== null) result.warnings.unshift({ code: warning[0], args: warning[1], count: 1, where: null });
    return result;
  };
  if (plain.bytes === null) return done(plain);
  const walk = walkOf(rowsTaud(doc, songIndex)), quiet = quietRows(doc, songIndex);
  if (walk.steps.length === 0) return done(plain);
  const want = timesOf(walk, (cue, row) => [cue, row], quiet);
  const plays = (r, rowOf = asItStands) => r.bytes !== null && sameTimes(timesOf(r.walk, rowOf, quiet), want);
  const ours = { walk, start: [song.tickRate, song.bpm], says: (s) => s.pace };
  const turns = start !== null && !walk.cut && changesPace(ours);
  const keeps = (r) => !turns || samePace(ours, { walk: r.walk, start, says: (s) => r.says(s.pos, s.row) });
  if (plays(plain) && keeps(plain)) return done(plain);

  const views = [[doc, asItStands]];
  if (turns) {
    const again = withSecondStart(doc, songIndex, walk, orders);
    const last = again && again.songs[songIndex].cues.length - 1;
    if (again) views.unshift([again, (pos, row) => asItStands(pos === last ? 0 : pos, row)]);
  }
  let forced = null, astray = null;
  for (const [view, rowOf] of views) {
    for (const mend of [false, true]) {
      const r = view === doc && !mend ? plain : make(view, { mend });
      if (!plays(r, rowOf)) continue;
      if (!keeps(r)) astray ??= [r, rowOf, ["paceBack", {}]];
      else if (r.forced) forced ??= [r, rowOf];
      else return done(r, rowOf);
    }
  }
  let best = null;
  for (const by of [...(turns ? [walkOf(rowsTaud(doc, songIndex, true))] : []), ...(astray === null ? [walk] : [])]) {
    for (const how of [{}, { packed: true }, { written: "all" }, { written: "all", packed: true }]) {
      const laid = laidOut(doc, songIndex, by, { orders, written: skips ? "end" : null, ...how });
      if (laid === null) continue;
      const r = make(laid.doc, {}), rowOf = (pos, row) => laid.rows[pos]?.[row] ?? nowhere;
      if (!plays(r, rowOf) || (by !== walk && !keeps(r))) continue;
      const crowded = r.warnings.find((w) => w.code === "patterns" || w.code === "manyPatterns")?.args.n ?? 0;
      if (best === null || crowded < best.crowded) best = { r, rowOf, crowded, n: laid.rows.length };
      if (crowded === 0) break;
    }
    if (best !== null) return done(best.r, best.rowOf, ["laidOut", { n: best.n }]);
  }
  return done(...(forced ?? astray ?? [plain, asItStands, ["playOrder", {}]]));
}

/** Taud's own walk through a song, for the tests and tools/flowfuzz.py. */
export const walkSong = (doc, songIndex) => walkOf(rowsTaud(doc, songIndex));

/**
 * Whether song `songIndex` ever `halts`, and the `seconds` until it does — or, of
 * one that does not, until everything it plays has played once: it comes round to
 * a row as it has already played it, or goes past its last used cue. `openAt` is
 * the cue it does that from, having neither a halt nor a way back (the engine goes
 * on through the empty cues), else null. Infinity past `limit` seconds, or where
 * nested loops go on past LENGTH_LIMIT rows: `halts` is false then, for want of an
 * answer.
 */
export function songLength(doc, songIndex, { limit = Infinity } = {}) {
  const seen = new Set();
  let seconds = 0, last = null, cue = null;
  for (const { state, pos, fresh, after } of rowsTaud(doc, songIndex)) {
    if (!fresh) continue;
    seconds += last?.seconds ?? 0;
    if (seen.has(state)) return { halts: false, seconds, openAt: null };
    if (seconds > limit || seen.size >= LENGTH_LIMIT) return { halts: false, seconds: Infinity, openAt: null };
    seen.add(state);
    last = after;
    cue = pos;
  }
  const halts = last?.halts ?? false;
  return { halts, seconds: seconds + (last?.seconds ?? 0), openAt: halts ? null : cue };
}
