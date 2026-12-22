// The piano — stacked keyboards of white and black keys, whatever the tuning.
// Pure geometry, Node-testable, as lattice.js is for the hexagonal boards.
//
// The white keys are the tuning's NATURALS, the degrees its notation writes as
// plain letters (core/tuning/mos.js whiteDegrees): C D E F G A B in the tunings
// built on fifths, the nine of Bohlen–Pierce, and in a moment-of-symmetry's own
// notation the notes of the scale (12L 7s included, though standard notation
// names those with sharps). The black keys are everything between: one
// in 12-TET's whole tone, and where a step holds more degrees than two the
// black key is SPLIT across, as the split sharps of the old enharmonic
// harpsichords were, its front half the lower note and its back half the
// higher — so every degree of the tuning has a key, and higher on the screen is
// higher in pitch.
//
// The keyboards stand in a stack, one above the other, each a PERIOD (an
// octave; Bohlen–Pierce's tritave) above the one below it. So a column of keys
// is one note in every octave, and a hand moves up a keyboard to play the same
// thing an octave higher. A scale with more notes than the screen has white
// keys goes on where it left off: it starts at the left end of one keyboard and
// carries on from the left end of the next, and it is each such GROUP of
// keyboards that is a period above the last.
//
// A finger needs a key it can hit, so the split has a limit: a step of more
// than MAX_BLACK + 1 degrees (36 tones to the octave and up) has more black
// notes than one key's length can hold, and such a tuning has no piano — nor
// has one whose notation names too few notes plainly to make a keyboard of.

import { whiteDegrees, whiteGaps } from "../core/tuning/mos.js";
import { LAYOUTS, fitLayout } from "./lattice.js";

export const PIANO = "piano";

/** Every keyboard on offer, in the order the picker lists them: lattice.js's
 *  hexagonal boards, then the piano. */
export const BOARDS = Object.freeze([...LAYOUTS, { id: PIANO }]);

/** The most black notes one split key holds. */
export const MAX_BLACK = 4;
/** The fewest white keys that make a keyboard. */
const MIN_WHITE = 4;

const BLACK_W = 0.62; // of a white key's width
const WHITE_W = 1.6;  // a white key's width, in the key size the +/− buttons set
const SQUEEZE = 0.8;  // how far a white key may narrow to fit a whole period in one keyboard
const NARROWEST = 24; // px: a white key is never made narrower than this to fit a period in the stack
const PIECE_H = 0.55; // the least a split black key's piece is tall, in white-key widths

const scaleCache = new WeakMap();

/** The keyboard's scale in `preset`: `{ whites, gaps, n }` — the white keys'
 *  degrees, the degrees from each to the next, and how many a period has — or
 *  null where there is no piano. */
export function pianoScale(preset) {
  if (!preset) return null;
  if (!scaleCache.has(preset)) {
    const whites = whiteDegrees(preset);
    const n = preset.table.length;
    const gaps = whites && whiteGaps(whites, n);
    const ok = whites && whites.length >= MIN_WHITE && gaps.every((g) => g <= MAX_BLACK + 1);
    scaleCache.set(preset, ok ? { whites, gaps, n } : null);
  }
  return scaleCache.get(preset);
}

/** The board to show for `preferred` in this tuning: itself where it works,
 *  else the degree run, which always does. */
export function fitBoard(preferred, preset) {
  if (preferred === PIANO) return pianoScale(preset) ? PIANO : "step";
  return fitLayout(preferred, preset.table.length, preset.interval);
}

/**
 * The stack for a `width` × `height` board with keys of `size` (the hexagons'
 * circumradius): how many white keys across (`cols`, as wide as `w`), how many
 * keyboards (`decks`, each `h` tall), how many of them one period takes
 * (`group`), and how far down a keyboard its black keys reach (`bh`, `bw`
 * wide). Whole keys and whole keyboards always: they stretch to fill the board.
 *
 * A whole period is on the board whenever its keys can be: the octave buttons
 * move by whole periods, so a note past the top of the stack would be out of
 * reach wherever they stood. The keys narrow until the last of them fits.
 */
export function pianoBoard(scale, width, height, size) {
  const k = scale.whites.length;
  const want = size * WHITE_W;
  let cols = Math.max(MIN_WHITE, Math.round(width / want));
  if (cols < k && width / k >= want * SQUEEZE) cols = k;
  for (; ; cols++) {
    const board = stack(scale, cols, width, height);
    if (board.group <= board.decks || width / (cols + 1) < NARROWEST) return board;
  }
}

function stack({ whites, gaps }, cols, width, height) {
  const k = whites.length;
  const group = Math.ceil(k / cols);
  // The black key past a keyboard's last white one stands on its right edge.
  // Mostly the keyboard above has it too, inside; where none does, the board
  // keeps half a black key's room for it.
  const inside = new Set();
  for (let g = 0; g < group; g++) for (let i = 0; i < cols - 1; i++) inside.add((g * cols + i) % k);
  const over = gaps.some((gap, j) => gap > 1 && !inside.has(j)) ? BLACK_W / 2 : 0;
  const w = width / (cols + over);
  // How tall, in white-key widths: the black keys' part, and the white keys'
  // own below it. A keyboard with no black keys is all the latter.
  const pieces = Math.max(0, ...gaps.map((g) => g - 1));
  const black = pieces ? Math.max(1.5, pieces * PIECE_H) : 0;
  const front = pieces ? 1.05 : 1.6;
  const share = black / (black + front);
  let decks = Math.max(1, Math.round(height / ((black + front) * w)));
  while (decks > 1 && pieces && (height / decks) * share < pieces * PIECE_H * w * 0.98) decks--;
  const h = height / decks;
  return { cols, w, decks, h, group, over: over > 0, bw: w * BLACK_W, bh: h * share };
}

/** The first white key of keyboard `deck` (0 at the bottom), counted along the
 *  scale from the board's origin. */
const firstWhite = (deck, { cols, group }, k) => Math.floor(deck / group) * k + (deck % group) * cols;

/** The degree of white key `j` of the scale, counted from the origin. */
const whiteAt = (j, { whites, n }) => {
  const k = whites.length, p = Math.floor(j / k);
  return p * n + whites[j - p * k];
};
const gapAt = (j, { gaps }) => gaps[((j % gaps.length) + gaps.length) % gaps.length];

/**
 * Every key of the board, white ones before black, each `{ degree, x, y, w, h,
 * black }` in screen space (y down): the degree counts from the origin, the
 * bottom-left key.
 */
export function pianoKeys(scale, board, height) {
  const k = scale.whites.length;
  const white = [], black = [];
  for (let d = 0; d < board.decks; d++) {
    const top = height - (d + 1) * board.h;
    const j0 = firstWhite(d, board, k);
    for (let i = 0; i < board.cols; i++) {
      const degree = whiteAt(j0 + i, scale);
      white.push({ degree, x: i * board.w, y: top, w: board.w, h: board.h, black: false });
      const pieces = gapAt(j0 + i, scale) - 1;
      if (i === board.cols - 1 && !board.over) continue;
      for (let p = 0; p < pieces; p++) {
        const ph = board.bh / pieces;
        black.push({
          degree: degree + 1 + p, black: true,
          x: (i + 1) * board.w - board.bw / 2, y: top + board.bh - (p + 1) * ph, w: board.bw, h: ph,
        });
      }
    }
  }
  return [...white, ...black];
}

/** The degree of the key under (x, y), or null off the board: a black key's
 *  over the white ones it stands on. */
export function pianoHit(scale, board, height, x, y) {
  if (x < 0 || y < 0 || y >= height) return null;
  const d = Math.min(board.decks - 1, Math.floor((height - y) / board.h));
  const ly = y - (height - (d + 1) * board.h);
  const j0 = firstWhite(d, board, scale.whites.length);
  const edge = Math.round(x / board.w); // the line between two white keys nearest x
  if (ly < board.bh && edge >= 1 && (edge < board.cols || (edge === board.cols && board.over))
    && Math.abs(x - edge * board.w) <= board.bw / 2) {
    const pieces = gapAt(j0 + edge - 1, scale) - 1;
    if (pieces > 0) {
      const p = Math.min(pieces - 1, Math.floor(((board.bh - ly) / board.bh) * pieces));
      return whiteAt(j0 + edge - 1, scale) + 1 + Math.max(0, p);
    }
  }
  return whiteAt(j0 + Math.min(board.cols - 1, Math.floor(x / board.w)), scale);
}
