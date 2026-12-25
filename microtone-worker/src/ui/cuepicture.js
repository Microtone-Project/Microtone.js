// The visual cue sheet's pattern pictures (item 397).
//
// In the Cues view's visual mode a cue is a block one pixel tall per row it
// plays, and each lane's slot shows a picture of its pattern at that scale:
// a small piano roll (the pitch across the slot, a bright tick where a note
// starts and a thin line while it holds) and, at the right edge, one mark per
// column a row writes besides the note — the volume, the panning, an effect —
// in the inks the full cell writes them in. A very short cue's block is taller
// than its rows, and they are drawn as tall as it takes to fill it (item 485).
//
// A picture belongs to a pattern NUMBER and the rows its cue plays, never to a
// placement, so the view draws it once and stamps it wherever that pattern
// sits. The model is pure (Node-testable); the painter only draws it.

import { dittoGhosts } from "../doc/ditto.js";
import { cellPresence } from "./narrowcell.js";

/** Note words below this are not pitches: 0 is empty, 1-4 the key-off / cut /
 *  fade sentinels, 5-F reserved, 10-1F interrupt markers (pitchplot.js). */
const FIRST_PITCH = 0x0020;
/** The key-off, note cut and fade sentinels: where a held line stops. */
const isStop = (note) => note >= 0x01 && note <= 0x04;
/** The narrowest range a picture spreads across its slot, in note-word units:
 *  an octave. A pattern of two notes a tone apart is a pair of close ticks,
 *  not a leap from one edge to the other. */
export const MIN_SPAN = 4096;

/**
 * One pattern as the picture shows it, rows 0…rowLimit-1.
 *
 * @param pattern   TaudPlayData rows (null for an unmaterialised pattern)
 * @param rowLimit  rows the cue plays (cueInfo().rowLimit)
 * @param wide      a format-3 document (the panning column's shape)
 * @returns {{ rows: Array<{x: number|null, onset: boolean, vol: boolean,
 *            pan: boolean, fx: boolean}> }} — `x` ∈ 0…1 the pitch across the
 *          slot while a note sounds on the row (null when none does), `onset`
 *          true on the row it starts. A ditto repeat counts as written: the
 *          picture shows what plays.
 */
export function patternPicture(pattern, rowLimit, wide = false) {
  const n = Math.max(0, Math.min(rowLimit, pattern?.length ?? 0));
  const ditto = pattern ? dittoGhosts(pattern, n, wide) : [];
  const notes = new Array(n);
  let lo = Infinity, hi = -Infinity;
  for (let r = 0; r < n; r++) {
    const cell = pattern[r];
    const g = ditto[r] ?? null;
    const note = cell.note !== 0 ? cell.note : (g?.note ?? 0);
    notes[r] = note;
    if (note >= FIRST_PITCH) { lo = Math.min(lo, note); hi = Math.max(hi, note); }
  }
  const span = Math.max(hi - lo, MIN_SPAN);
  const base = (lo + hi) / 2 - span / 2;
  const rows = new Array(n);
  let held = null;
  for (let r = 0; r < n; r++) {
    const note = notes[r];
    let onset = false;
    if (note >= FIRST_PITCH) { held = (note - base) / span; onset = true; }
    else if (isStop(note)) held = null;
    const has = cellPresence(pattern[r], ditto[r] ?? null, wide);
    rows[r] = { x: held, onset, vol: has.vol, pan: has.pan, fx: has.fx || has.fx2 };
  }
  return { rows };
}

/** Marks at the right edge, in CSS pixels: three of MARK_W with a pixel apart. */
const MARK_W = 1;
const MARKS_W = 3 * (MARK_W + 1);
/** A note's onset tick and its held line, CSS pixels wide. */
const ONSET_W = 3;
const HOLD_W = 1;
const HOLD_ALPHA = 0.45;

/**
 * Paint `pic` into a w × h box at the origin of `ctx`, which is in DEVICE
 * pixels (`dpr` per CSS pixel): every row starts and ends on a whole device
 * pixel, so the rows stay crisp at any zoom. `h` is a pixel a row unless the
 * box is taller than that, and then the rows share it out.
 */
export function paintPatternPicture(ctx, pic, w, dpr, C, h = pic.rows.length) {
  const rows = pic.rows;
  const px = (v) => Math.round(v * dpr);
  const plotX = 2, plotW = Math.max(4, w - 4 - MARKS_W);
  const markX = plotX + plotW + 1;
  const tick = (f, cssW) => {
    const cx = plotX + f * plotW;
    const x0 = Math.min(Math.max(cx - cssW / 2, plotX), plotX + plotW - cssW);
    return [px(x0), Math.max(1, px(x0 + cssW) - px(x0))];
  };
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const y0 = px(r * h / rows.length);
    const rh = Math.max(1, px((r + 1) * h / rows.length) - y0);
    if (row.x !== null) {
      ctx.fillStyle = C.pitchPole;
      ctx.globalAlpha = row.onset ? 1 : HOLD_ALPHA;
      const [x0, tw] = tick(row.x, row.onset ? ONSET_W : HOLD_W);
      ctx.fillRect(x0, y0, tw, rh);
      ctx.globalAlpha = 1;
    }
    const marks = [row.vol && C.meter, row.pan && C.colPan, row.fx && C.fxOp];
    for (let m = 0; m < 3; m++) {
      if (!marks[m]) continue;
      ctx.fillStyle = marks[m];
      const mx = px(markX + m * (MARK_W + 1));
      ctx.fillRect(mx, y0, Math.max(1, px(markX + m * (MARK_W + 1) + MARK_W) - mx), rh);
    }
  }
}
