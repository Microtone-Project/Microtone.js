// Where a row stands in bars and beats: the tracker's top bar, a control
// surface's timecode (surface.js) and the Microtone Player (src/player/
// position.js) count it alike. Pure: no DOM, no store.

/** Where a row stands in bars and beats: `pos` is {row (in its cue), pri,
 *  sec (that cue's row highlights), barsBefore (whole bars of the cues
 *  before)}. A bar is `sec` rows, a beat `pri`, a subdivision one row —
 *  restarting with every cue as the grid's banding does, so a bar is counted
 *  the way the grid draws it. All counted from 1. */
export function barsBeats(pos) {
  const bar = pos.barsBefore + Math.floor(pos.row / pos.sec) + 1;
  const inBar = pos.row % pos.sec;
  return { bar, beat: Math.floor(inBar / pos.pri) + 1, sub: (inBar % pos.pri) + 1 };
}

/** What row `row` of a cue is under its highlights {pri, sec, sub}: 3 a bar's
 *  first row, 2 a beat's, 1 a sub-beat's, 0 none of them (the Timeline's and the
 *  Patterns view's banding). A sub-beat is counted from the first row of its BEAT,
 *  so one that does not divide the beat marks a swung off-beat (8 rows of 12)
 *  instead of drifting; one as long as the beat marks nothing. */
export function beatRank(row, { pri, sec, sub }) {
  if (row % sec === 0) return 3;
  const inBeat = row % pri;
  if (inBeat === 0) return 2;
  return sub > 0 && inBeat % sub === 0 ? 1 : 0;
}

/** The player's beat reading, `beat.sub`: the subdivision zero-padded to as
 *  many digits as its largest (`pri`) has, so 1.01 … 1.09 1.10 sort and read
 *  as the decimals they look like. */
export function beatText({ beat, sub }, pri) {
  return `${beat}.${String(sub).padStart(String(pri).length, "0")}`;
}

/** The top bar's position in bars, `000.00.00`: bar, beat, row of the beat, each
 *  counted from 1 and padded, so nothing beside it moves while it counts. */
export function barsText({ bar, beat, sub }) {
  return `${String(bar).padStart(3, "0")}.${String(beat).padStart(2, "0")}.${String(sub).padStart(2, "0")}`;
}

/** …and in cues and rows, `$0000:00`: hexadecimal, as the grids' gutters and the
 *  arguments of B and C write them. */
export function cueRowText(cue, row) {
  const hex = (v, n) => Math.max(0, v).toString(16).toUpperCase().padStart(n, "0");
  return `$${hex(cue, 4)}:${hex(row, 2)}`;
}

/** Whole bars in the cues before `cue`: each cue's rows over its own bar
 *  (`secOf(cue)`, its row highlights, item 388), a part bar counting whole. */
export function barsBefore(entries, cue, secOf) {
  let n = 0;
  for (let c = 0; c < cue && c < entries.length; c++) n += Math.ceil(entries[c].rowLimit / secOf(entries[c].cue));
  return n;
}
