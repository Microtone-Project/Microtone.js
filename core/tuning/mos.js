// Moment-of-symmetry scales: their patterns, their modes, the equal tuning a
// step ratio makes of one, and that tuning's own notation.
//
// A MOS scale is a large and b small steps spread as evenly as they go — 5L 2s
// is the diatonic, five whole tones and two semitones — repeating at an
// EQUAVE: the octave, the tritave (the Xenharmonic Wiki's "⟨3/1⟩" pages) or the
// fifth. The ratio of the two step sizes makes it an equal tuning: 5L 2s at 2:1
// is 12-EDO, at 3:1 17-EDO, at 3:2 19-EDO.
//
// Shared by the tracker's Keymap Maker and Notation Maker (src/ui/
// keymapscale.js) and by Microtone Touch's MOS builder, so the two apps offer
// the same scales, number their modes alike and spell their notes the same —
// a sketch made on a phone opens in the tracker in the notation it was made in.
//
// Pure: numbers and strings, no DOM.

import { quantiseNote } from "./pitchtables.js";

/** The largest pattern of the enumerated ones: a row of the computer keyboard
 *  is ten keys, and past twelve notes a scale is no longer short of any. */
export const MOS_MAX_NOTES = 12;
/** Patterns past MOS_MAX_NOTES that are offered by name, as [a, b]. 12L 7s is
 *  the nineteen notes of a chain of eighteen meantone fifths, enough for every
 *  natural, sharp and flat: 31-EDO's at 2:1. */
export const MOS_LARGE_PATTERNS = Object.freeze([[12, 7]].map(Object.freeze));

/** The equaves a MOS can repeat at, as their ratios. */
export const EQUAVES = Object.freeze(["octave", "tritave", "fifth"]);
export const EQUAVE_RATIO = Object.freeze({ octave: 2, tritave: 3, fifth: 3 / 2 });
/** …and in 4096-TET units, to the sixteenth. */
export const EQUAVE_UNITS = Object.freeze({
  octave: 0x1000, tritave: quantiseNote(4096 * Math.log2(3)), fifth: quantiseNote(4096 * Math.log2(3 / 2)),
});

/** The step-size ratios offered for a MOS that is its own equal tuning,
 *  softest first. Coprime, since only the RATIO of L to s matters (6:2 is 3:1
 *  twice over). */
export const MOS_RATIOS = Object.freeze([
  [5, 4], [4, 3], [3, 2], [5, 3], [2, 1], [5, 2], [3, 1], [4, 1], [5, 1],
].map(Object.freeze));

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Every MOS pattern offered: a large and b small steps, four to twelve
 *  notes, ordered by size, then by how many steps are large — and
 *  MOS_LARGE_PATTERNS after them. `periods` is gcd(a, b): a pattern whose
 *  counts share a factor is a MULTI-PERIOD MOS — still a scale of the whole
 *  octave (the equave), its step pattern repeating every 1/periods of it: 4L 2s
 *  and 6L 2s every half octave, 3L 3s (12-TET's augmented scale at 3:1) every
 *  third, 4L 4s (the octatonic at 2:1) every quarter. Not the smaller scale
 *  "twice": 4L 2s is not 2L 1s. */
export function mosPatterns() {
  const out = [];
  const add = (a, b) => out.push({ a, b, size: a + b, periods: gcd(a, b) });
  for (let size = 4; size <= MOS_MAX_NOTES; size++) {
    for (let a = size - 1; a >= 1; a--) add(a, size - a);
  }
  for (const [a, b] of MOS_LARGE_PATTERNS) add(a, b);
  return out;
}

/**
 * The pattern's modes, BRIGHTEST first, as words of "L" and "s".
 *
 * The brightest mode is the upper Christoffel word of ONE PERIOD — step i is
 * large exactly when ⌈(i+1)·a'/N'⌉ steps past ⌈i·a'/N'⌉, a' = a/periods and
 * N' = (a+b)/periods — repeated once per period: LLLsLLs (Lydian) for 5L 2s,
 * LLLsLLLs for 6L 2s. The others are its rotations, so a multi-period MOS has
 * only N' modes (rotating by a whole period gives the same word back);
 * brighter means every note sits at least as high, which for a MOS is the same
 * order as the sum of how many large steps lie below each note.
 */
export function mosModes(a, b) {
  const d = gcd(a, b), pa = a / d, pn = (a + b) / d;
  let period = "";
  for (let i = 0; i < pn; i++) {
    period += Math.ceil(((i + 1) * pa) / pn) - Math.ceil((i * pa) / pn) === 1 ? "L" : "s";
  }
  const word = period.repeat(d), N = a + b;
  const brightness = (w) => {
    let sum = 0, run = 0;
    for (const c of w) { if (c === "L") run++; sum += run; }
    return sum;
  };
  const seen = new Set();
  const modes = [];
  for (let k = 0; k < N; k++) {
    const w = word.slice(k) + word.slice(0, k);
    if (seen.has(w)) continue;
    seen.add(w);
    modes.push(w);
  }
  return modes.sort((x, y) => brightness(y) - brightness(x));
}

/** The pair to start on when the user has not picked one: the one nearest the
 *  "basic" 2:1, which is the diatonic's own proportion in 12-TET. */
export function defaultMosSize(sizes) {
  let best = null, bestD = Infinity;
  for (const p of sizes) {
    const d = Math.abs(Math.log2(p[0] / p[1]) - 1);
    if (d < bestD - 1e-9) { bestD = d; best = p; }
  }
  return best;
}

/** Is this the diatonic in the octave, whose modes have names? */
export const mosIsDiatonic = (a, b, equave) => a === 5 && b === 2 && equave === "octave";

/**
 * The scales of the octave that keep STANDARD notation, C D E F G A B with
 * sharps and flats, and in it how many steps its whole tone and its diatonic
 * semitone take: the diatonic itself, and 12L 7s, the same chain of fifths
 * carried on to nineteen notes (a whole tone is L L s, a semitone L s, so a
 * sharp is one L).
 */
const STANDARD = Object.freeze([
  { a: 5, b: 2, tone: (L) => L, semitone: (L, s) => s },
  { a: 12, b: 7, tone: (L, s) => 2 * L + s, semitone: (L, s) => L + s },
]);
const standardOf = (a, b, equave) =>
  (equave === "octave" && STANDARD.find((p) => p.a === a && p.b === b)) || null;

/** The mode to start a pattern on: the first, but in standard notation the
 *  second — the diatonic's Ionian, and 12L 7s's equal of it, the brightest
 *  mode with all seven naturals in it (the first has F♯ for its F). */
export const mosHomeMode = (a, b, equave) => (standardOf(a, b, equave) ? IONIAN : 0);

/** The diatonic's modes in mosModes' order, by the names they have. */
export const DIATONIC_MODES = Object.freeze([
  "lydian", "ionian", "mixolydian", "dorian", "aeolian", "phrygian", "locrian",
]);
const IONIAN = 1;

/**
 * MOS settings from anywhere — a stored sketch, a parsed name — as
 * `{ a, b, L, s, mode, equave }`, or null when they are not a scale on offer:
 * the pattern one of mosPatterns(), the ratio one of MOS_RATIOS, the equave one
 * of EQUAVES, the mode one the pattern has. Two settings that name one
 * notation come back equal: the diatonic's is the same whatever its mode, and
 * is given as the Ionian.
 */
export function normaliseMos(m) {
  if (!m || typeof m !== "object") return null;
  const { a, b, L, s } = m;
  if (!mosPatterns().some((p) => p.a === a && p.b === b)) return null;
  if (!MOS_RATIOS.some(([x, y]) => x === L && y === s)) return null;
  if (!EQUAVES.includes(m.equave)) return null;
  if (mosIsDiatonic(a, b, m.equave)) return { a, b, L, s, mode: IONIAN, equave: m.equave };
  if (!Number.isInteger(m.mode) || m.mode < 0 || m.mode >= mosModes(a, b).length) return null;
  return { a, b, L, s, mode: m.mode, equave: m.equave };
}

// ── a MOS tuning's own notation ──
//
// The equal division of the equave a MOS makes, written out as a custom
// notation, its degrees named FROM THE SCALE.
//
// The scale's notes are the naturals. 5L 2s in the octave is the diatonic, and
// keeps standard notation whatever mode was picked: C D E F G A B on its
// Ionian, the way the Xenharmonic Wiki's 5L 2s page notates it (tsvm
// reference_materials/xenharmonics/). So does 12L 7s, the diatonic's own chain
// of fifths carried on: 31-EDO's notation names its nineteen notes already
// (the user's choice, 2026-12-23), and its mode says only which nineteen — the
// white keys, see whiteDegrees. Every other pattern is named by letters
// from A, spelling the MODE picked from the notation's degree 0 upward (the
// user's choice, 2026-12-18, over diamond-mos notation — which the wiki will
// not serve to a fetch, and whose & and @ Motif Grid does not draw anyway).
//
// The degrees between two naturals are spelled by the CHROMA, L − s: a sharp
// raises a natural by one chroma, a flat lowers one (double, triple: 17-TET's
// Db sits one step above C, its C♯ two, exactly as the built-in 17-TET has
// them), and where no number of chromas lands on a degree, Kite's ups and
// downs add single steps — at most two, which reaches every degree: c ≤ 4 in
// every ratio on offer. Of the spellings a degree has, the fewest ticks win,
// then the fewest chromas, then a sharp over a flat; a spelling that steps
// past a neighbouring natural (E♯, F♭) only where nothing else reaches.
// Names never cross the period (the cell's digit counts periods), so the
// degrees above the top natural are spelled up from it — but for the demiflat
// of the next C, where 31-TET's own notation does.

/** Chromas → the symbol DSL's accidental: ♭♭♭ … ♯♯♯♯ (Motif Grid has no
 *  quadruple flat). */
const CHROMA_ACC = Object.freeze({ "-3": "T", "-2": "B", "-1": "b", 0: "-", 1: "#", 2: "x", 3: "3", 4: "4" });
/** Steps → the symbol DSL's Kite tick, down two … up two. */
const STEP_TICK = Object.freeze({ "-2": "D", "-1": "d", 0: "", 1: "u", 2: "U" });

/** Half a chroma, up and down: the demisharp and the demiflat. */
const HALF_ACC = Object.freeze({ "-0.5": "p", 0.5: "t" });

/** The step word of the mode `mos` is in, from degree 0 up. */
function modeWord({ a, b, mode }) {
  const modes = mosModes(a, b);
  return modes[Math.min(Math.max(mode | 0, 0), modes.length - 1)];
}

/** What a MOS's degrees are spelled from: the naturals' letters, the degree of
 *  each and of the next period's first (`at`), the chroma, and whether half of
 *  it has a sign (`halves`): the demisharp and the demiflat, in standard
 *  notation, where the chroma is even and C♯ lies below D♭, so that nothing
 *  else stands halfway to it. Both ways to 31-EDO, 12L 7s at 2:1 and 5L 2s at
 *  5:3, are the built-in 31-TET to the letter by that; in 17-EDO D♭ is the note
 *  halfway to C♯, and the built-in 17-TET calls it so. */
function mosSpelling({ a, b, L, s, mode, equave }) {
  const std = standardOf(a, b, equave);
  const word = std ? "LLsLLLs" : modeWord({ a, b, mode });
  const big = std ? std.tone(L, s) : L, small = std ? std.semitone(L, s) : s;
  const at = [0];
  for (const ch of word) at.push(at[at.length - 1] + (ch === "L" ? big : small));
  const chroma = big - small;
  return {
    letters: std ? "CDEFGAB" : "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    at, chroma, halves: !!std && chroma % 2 === 0 && big < 2 * small,
  };
}

/**
 * The notation a MOS defines — a custom notation definition (the shape
 * core/format/notation-section.js reads and writes, without its slot), or null
 * when the settings make no scale.
 *
 *   mos  { a, b, L, s, mode, equave }, equave one of EQUAVES (the octave when
 *        it is none)
 */
export function mosNotation(mos) {
  const { a, b, L, s } = mos ?? {};
  const equave = EQUAVES.includes(mos?.equave) ? mos.equave : "octave";
  if (!(a >= 1 && b >= 1 && L > s && s >= 1)) return null;
  const { letters, at, chroma, halves } = mosSpelling({ a, b, L, s, mode: mos.mode, equave });
  const n = a * L + b * s, k = at.length - 1;
  const best = new Array(n).fill(null);
  const offer = (d, cost, letter, acc, tick) => {
    if (d >= 0 && d < n && (best[d] === null || cost < best[d].cost)) best[d] = { cost, letter, acc, tick };
  };
  for (let j = 0; j < k; j++) {
    for (let tick = -2; tick <= 2; tick++) {
      const name = (m, acc, price) => {
        const d = at[j] + m * chroma + tick;
        // Inside the natural's own gaps: above it up to the next natural,
        // below it down to the one before (none below the first). at[k] = n,
        // the next period's first natural, bounds the top one.
        const inside = d === at[j] || (d > at[j] ? d < at[j + 1] : j > 0 && d > at[j - 1]);
        offer(d, (inside ? 0 : 1000) + Math.abs(tick) * 10 + price, letters[j], acc, tick);
      };
      for (let m = -3; m <= 4; m++) name(m, CHROMA_ACC[m], Math.abs(m) + (m < 0 ? 0.5 : 0));
      if (halves) for (const m of [0.5, -0.5]) name(m, HALF_ACC[m], m < 0 ? 0.75 : 0.5);
    }
  }
  // The one name that crosses the period: 31-TET writes the step below C as C
  // demiflat, not as a B, and its F likewise.
  if (halves) offer(n - chroma / 2, 0.75, letters[0], HALF_ACC[-0.5], 0);
  if (best.some((x) => x === null)) return null;
  const ticked = best.some((x) => x.tick !== 0);
  const syms = best.map(({ letter, acc, tick }) => (ticked ? STEP_TICK[tick] || "." : " ") + letter + acc);
  const interval = EQUAVE_UNITS[equave];
  const table = [];
  for (let i = 0; i < n; i++) table.push(quantiseNote((i * interval) / n));
  return { flags: 0, interval, base: 0, name: mosName({ a, b, L, s, mode: mos.mode | 0, equave }),
    table, syms };
}

const EQUAVE_SUFFIX = Object.freeze({ octave: "", tritave: "<3/1>", fifth: "<3/2>" });
/** What each equave's equal division is called: 17-EDO, 15-EDT, 9-EDF. */
export const EQUAVE_DIVISION = Object.freeze({ octave: "EDO", tritave: "EDT", fifth: "EDF" });

/** "5L 2s 3:1, 17-EDO" — the pattern, the ratio, the mode where the names
 *  follow it, and the equal division it makes. ASCII, like a layout's name:
 *  a notation's name is drawn in fonts that may not carry ⟨ ⟩. */
export function mosName({ a, b, L, s, mode, equave }) {
  const m = mosIsDiatonic(a, b, equave) ? "" : ` mode ${mode + 1}`;
  return `${a}L ${b}s${EQUAVE_SUFFIX[equave]} ${L}:${s}${m}, ${a * L + b * s}-${EQUAVE_DIVISION[equave]}`;
}

/** The settings mosName() wrote, or null for any other name. A name is only a
 *  name — a person can type this one over another table — so whoever reads a
 *  notation back checks that mosNotation() still makes it. */
export function mosFromName(name) {
  const m = /^(\d+)L (\d+)s(<3\/[12]>)? (\d+):(\d+)(?: mode (\d+))?, \d+-ED[OTF]$/.exec(String(name));
  if (!m) return null;
  const equave = EQUAVES.find((e) => EQUAVE_SUFFIX[e] === (m[3] ?? ""));
  const mos = normaliseMos({
    a: +m[1], b: +m[2], L: +m[4], s: +m[5], mode: m[6] ? +m[6] - 1 : IONIAN, equave,
  });
  return mos && mosName(mos) === name ? mos : null;
}

// ── a notation as a piano ──
//
// A piano's white keys are the notes a notation writes as plain letters, its
// black keys everything between them. That holds for 12-TET and for every MOS
// notation above whose naturals ARE the scale, and as well for any tuning
// whose names come from seven letters and their inflections. 12L 7s is the one
// scale with more notes than its notation has letters: its white keys are the
// nineteen notes of the mode its name states.

/** Shi'er lü has no accidentals: its white keys are the five notes of the
 *  pentatonic and the two that fill it to seven — 黃 太 姑 仲 林 南 無. */
const LU_WHITE = new Set(["\u9EC3", "\u592A", "\u59D1", "\u4EF2", "\u6797", "\u5357", "\u7121"]);

/** The scale of a MOS notation that has fewer letters than the scale has
 *  notes, from its name (and its size: a name alone is only a name), or null. */
function scaleBeyondLetters(preset) {
  const mos = preset.custom ? mosFromName(preset.name) : null;
  if (!mos || !standardOf(mos.a, mos.b, mos.equave) || mosIsDiatonic(mos.a, mos.b, mos.equave)) return null;
  if (preset.table.length !== mos.a * mos.L + mos.b * mos.s || preset.interval !== EQUAVE_UNITS.octave) return null;
  const at = [0];
  for (const ch of modeWord(mos)) at.push(at[at.length - 1] + (ch === "L" ? mos.L : mos.s));
  return at.slice(0, -1);
}

/**
 * The degrees of `preset` that are a piano's white keys: the naturals its
 * symbols spell, ascending from degree 0 (12L 7s: its scale's notes) — or null
 * where they make no
 * keyboard: a notation with no period or no symbols, one whose degree 0 is not
 * a natural, or fewer than two of them.
 */
export function whiteDegrees(preset) {
  if (!preset?.sym || !(preset.interval > 0) || preset.table.length === 0) return null;
  const scale = scaleBeyondLetters(preset);
  if (scale) return scale;
  const out = [];
  for (let i = 0; i < preset.table.length; i++) {
    const s = preset.sym[i];
    if (preset.spell?.[i] || !s) continue;
    if (s.length === 1 ? LU_WHITE.has(s) : s[2] === "-" && (s[0] === " " || s[0] === ".")) out.push(i);
  }
  return out.length >= 2 && out[0] === 0 ? out : null;
}

/** How many degrees from each white key to the next, the last to the next
 *  period's first — a gap of g has g − 1 black keys in it. */
export function whiteGaps(whites, n) {
  return whites.map((d, i) => (whites[i + 1] ?? n) - d);
}
