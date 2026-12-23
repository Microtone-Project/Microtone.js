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

/** The top bar's beat reading, `beat.sub`: the subdivision zero-padded to as
 *  many digits as its largest (`pri`) has, so 1.01 … 1.09 1.10 sort and read
 *  as the decimals they look like. */
export function beatText({ beat, sub }, pri) {
  return `${beat}.${String(sub).padStart(String(pri).length, "0")}`;
}

/** Whole bars in the cues before `cue`: each cue's rows over its own bar
 *  (`secOf(cue)`, its row highlights, item 388), a part bar counting whole. */
export function barsBefore(entries, cue, secOf) {
  let n = 0;
  for (let c = 0; c < cue && c < entries.length; c++) n += Math.ceil(entries[c].rowLimit / secOf(entries[c].cue));
  return n;
}
