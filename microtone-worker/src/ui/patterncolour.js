// The visual cue sheet's block colours (item 397): a pattern's colour comes
// from what is IN it, so the same pattern is the same colour wherever it is
// placed (and so is a byte-identical copy under another number), and patterns
// alike in sound are alike in colour.
//
// Hue alone cannot carry this — the eye tells few hues apart at the low
// chroma a block behind pitch ticks and a label can afford — so the colour is
// a point in all three OKLab axes:
//
// - the INSTRUMENTS played decide the family: every instrument slot has a point
//   of its own (a lightness offset, a hue and a chroma), spread by
//   low-discrepancy sequences so neighbouring slots land far apart, and a
//   pattern takes the average of its notes' instruments' points;
// - the REGISTER — the pattern's mean pitch, against the song's lowest and
//   highest (two octaves at least, so a song in one octave does not blow a
//   changed note up into a new colour) — moves the lightness further: a
//   higher part stands further from the page;
// - the CONTENT itself (a hash of every row) adds one of eight small offsets,
//   the corners of a cube JITTER_STEP apart, so two patterns that differ in a
//   note are not quite the same colour (seven times in eight).
//
// Pure: the view hands it a scheme (the ground's lightness and which way is
// away from the page) and turns the OKLab it gets back into a fill.

import { dittoGhosts } from "../doc/ditto.js";

const FIRST_PITCH = 0x0020; // note words below this are sentinels (pitchplot.js)

/** How far, in OKLab lightness, the blocks sit from the scheme's base on
 *  average, and how much each axis may move them. */
export const L_CENTRE = 0.05;
export const L_INSTRUMENT = 0.05;
export const L_REGISTER = 0.025;
/** The content offset, per axis (L, a, b): a cube's corners, so two corners
 *  differ by at least twice this — above OKLab's noticeable difference. */
export const JITTER_STEP = 0.014;

/**
 * What a pattern's colour is made from. Rows 0…63 whatever a cue plays (a
 * pattern is one colour everywhere), ditto repeats as they play.
 *
 * @returns {{ notes: number, meanNote: number|null,
 *             insts: Map<number, number>, hash: number }}
 *          `insts` counts notes per instrument slot — a note with no
 *          instrument byte takes the last one above it, and before any it
 *          counts under 0, no instrument known.
 */
export function patternTraits(pattern, wide = false) {
  const insts = new Map();
  let notes = 0, sum = 0, inst = 0;
  let h = 0x811c9dc5; // FNV-1a over the row bytes
  const mix = (v) => {
    v = Math.round(v * 16) | 0; // a wide note carries sixteenths
    for (let k = 0; k < 4; k++) { h ^= (v >>> (8 * k)) & 0xff; h = Math.imul(h, 0x01000193); }
  };
  if (!pattern) return { notes: 0, meanNote: null, insts, hash: avalanche(h) };
  const ditto = dittoGhosts(pattern, pattern.length, wide);
  for (let r = 0; r < pattern.length; r++) {
    const cell = pattern[r];
    const g = ditto[r] ?? null;
    const note = cell.note !== 0 ? cell.note : (g?.note ?? 0);
    const ins = cell.instrment !== 0 ? cell.instrment : (g?.inst ?? 0);
    if (ins !== 0) inst = ins;
    if (note >= FIRST_PITCH) {
      notes++; sum += note;
      insts.set(inst, (insts.get(inst) ?? 0) + 1);
    }
    mix(note); mix(ins);
    mix(cell.volume); mix(cell.volumeEff); mix(cell.pan); mix(cell.panEff);
    mix(cell.effect); mix(cell.effectArg); mix(cell.effect2 ?? 0); mix(cell.effectArg2 ?? 0);
  }
  return { notes, meanNote: notes ? sum / notes : null, insts, hash: avalanche(h) };
}

/** MurmurHash3's finaliser: every output bit depends on every input bit, so
 *  the three bits the offset reads are as good as any. */
function avalanche(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// The steps of the three sequences. Lightness, the axis the eye resolves
// best, takes the golden ratio — the best spread any one-dimensional sequence
// has; hue and chroma take the first and third of Roberts' R3. (R3's own
// second step, 0.671, is near 2/3: alone it repeats every third slot.) Of the
// pairings tried, this one kept the closest two of the first 8, 16 and 32
// slots furthest apart.
const STEP_L = 0.6180339887498949;
const STEP_HUE = 0.8191725133961645;
const STEP_CHROMA = 0.5497004779019703;
const frac = (x) => x - Math.floor(x);

/** Instrument slot `slot`'s point: `l` in −1…1 (lightness offset), `a`/`b`
 *  a direction in the hue plane scaled by a chroma share in 0.45…1. */
export function instrumentPoint(slot) {
  const hue = 2 * Math.PI * frac(0.5 + slot * STEP_HUE);
  const c = 0.45 + 0.55 * frac(0.5 + slot * STEP_CHROMA);
  return { l: 2 * frac(0.5 + slot * STEP_L) - 1, a: c * Math.cos(hue), b: c * Math.sin(hue) };
}

/** The narrowest register range a song is measured against, in note-word
 *  units: two octaves. */
export const MIN_REGISTER_SPAN = 0x2000;

/** The song's register range: the lowest and highest mean pitch among the
 *  patterns' traits, widened about its middle to MIN_REGISTER_SPAN, or null
 *  when no pattern has a note. */
export function registerRange(traitsList) {
  let lo = Infinity, hi = -Infinity;
  for (const t of traitsList) {
    if (t.meanNote === null) continue;
    lo = Math.min(lo, t.meanNote); hi = Math.max(hi, t.meanNote);
  }
  if (lo > hi) return null;
  const widen = Math.max(0, MIN_REGISTER_SPAN - (hi - lo)) / 2;
  return { lo: lo - widen, hi: hi + widen };
}

/**
 * The block colour for `traits`, in OKLab.
 *
 * @param range  registerRange over the song's patterns (null: none)
 * @param scheme `{ baseL, away, chroma }`: the lightness the blocks are built
 *               around, +1 or −1 for the direction that leads away from the
 *               page (lighter on a dark ground), and the largest chroma.
 */
export function patternLab(traits, range, { baseL, away, chroma }) {
  let l = 0, a = 0, b = 0, n = 0;
  for (const [slot, count] of traits.insts) {
    if (slot === 0) { n += count; continue; } // unknown: pulls toward grey
    const p = instrumentPoint(slot);
    l += p.l * count; a += p.a * count; b += p.b * count; n += count;
  }
  if (n > 0) { l /= n; a /= n; b /= n; }
  const reg = traits.meanNote === null || !range || range.hi === range.lo
    ? 0 : (traits.meanNote - range.lo) / (range.hi - range.lo) - 0.5;
  const j = traits.hash;
  const corner = (bit) => ((j >>> bit) & 1 ? 1 : -1) * JITTER_STEP;
  return [
    baseL + away * (L_CENTRE + L_INSTRUMENT * l + 2 * L_REGISTER * reg + corner(0)),
    chroma * a + corner(1),
    chroma * b + corner(2),
  ];
}
