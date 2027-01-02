// Pushing a pattern's rows down to make room, and pulling them up over one that
// goes: a tracker's Insert and Delete. They act on whole patterns, all 64 rows,
// as the trackers do: a shorter cue only hides the rows past its end, so what
// Insert pushes out of sight there comes back with Delete. The last row's music
// is lost off the end.

import { cellToBytes, emptyCellBytes } from "./clipboard.js";

/** The writes (setCellsBytesOp) that insert `n` empty rows at `row` of pattern
 *  `pat` (`dir` +1) or take as many out from there (−1). `cells` is the
 *  pattern; only the rows that change are written. */
export function rowShiftWrites(cells, pat, row, dir, wide, n = 1) {
  const bytes = cells.map((c) => cellToBytes(c, wide));
  const empty = emptyCellBytes(wide);
  const writes = [];
  for (let r = row; r < cells.length; r++) {
    const from = dir > 0 ? (r < row + n ? empty : bytes[r - n]) : bytes[r + n] ?? empty;
    if (from.some((v, i) => v !== bytes[r][i])) writes.push({ pat, row: r, bytes: Uint8Array.from(from) });
  }
  return writes;
}
