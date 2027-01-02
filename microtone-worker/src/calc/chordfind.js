// Naming a chord, and writing one down (item 513), over the chord library the
// chord maker and the chord stack use (src/doc/chord.js).
//
// Notes are offsets in 4096-TET units from the chord's own first note, as the
// library has them. A chord is looked for from each of its notes in turn, its
// octaves folded away, and holds where every note is the library's own to
// within a tolerance — or lands on the same degree of the tuning, which is what
// a chord of the library sounds as in it.
//
// Pure.

import { chordPresetsFor, defaultVoice, degreeUnits as tableUnits, equalDivisions, voiceUnits, UNITS_PER_OCTAVE } from "../doc/chord.js";
import { CalcError, centsOf, sign } from "./number.js";
import { evaluate } from "./expr.js";

export const centsOfUnits = (u) => (u * 1200) / UNITS_PER_OCTAVE;
export const unitsOfCents = (c) => (c * UNITS_PER_OCTAVE) / 1200;

/** The most notes a chord typed here may have. */
export const MOST_NOTES = 12;

const stepsOf = new WeakMap();
/** How many equal steps `preset` divides its period into, whatever the period,
 *  or null. (Each degree of a table may lie a unit off: see equalDivisions.) */
export function equalSteps(preset) {
  if (!preset?.interval || preset.table.length === 0) return null;
  if (!stepsOf.has(preset)) {
    const n = preset.table.length;
    stepsOf.set(preset, preset.table.every((u, i) => Math.abs(u - (i * preset.interval) / n) <= 1) ? n : null);
  }
  return stepsOf.get(preset);
}

/** Units of `d` degrees of `preset` above its degree 0: of an equal tuning the
 *  very step, not the table's rounding of it, so that what is said of it holds
 *  to the last digit shown. */
export function degreeUnits(preset, d) {
  const n = equalSteps(preset);
  return n === null ? tableUnits(preset, d) : (d * preset.interval) / n;
}

/** The degree of `preset` nearest `units` above degree 0, counted on through
 *  the periods; null without a notation. */
export function degreeAt(units, preset) {
  const table = preset?.table ?? [];
  if (table.length === 0) return null;
  const n = table.length, k = preset.interval ? Math.floor(units / preset.interval) : 0;
  let best = null, off = Infinity;
  for (let d = k * n - 1; d <= k * n + n; d++) {
    const x = Math.abs(degreeUnits(preset, d) - units);
    if (x < off - 1e-9) { off = x; best = d; }
  }
  return best;
}

/** `k` steps of the tuning up from the note `at` units above degree 0: in an
 *  unequal tuning the size of a step is its place's. */
export function stepsUp(k, preset, at = 0) {
  const from = degreeAt(at, preset);
  return from === null ? k : degreeUnits(preset, from + k) - degreeUnits(preset, from);
}

/** The same notes on the nearest degrees of the tuning, 1/1 being `at` units
 *  above degree 0. */
export function snapped(notes, preset, at = 0) {
  const from = degreeAt(at, preset);
  if (from === null) return notes;
  return notes.map((n) => {
    const k = degreeAt(degreeUnits(preset, from) + n.units, preset) - from;
    return { units: stepsUp(k, preset, at), text: String(k) };
  });
}

/**
 * Notes as they are typed: `1/1 5/4 3/2`, `0 4 7` (a whole number is a step of
 * the tuning), `0c 386.3c 702c`, `[0 1>`, `7\12`, or harmonics as `4:5:6`.
 * 1/1 stands `at` units above degree 0. → [{units, text}, …]. Throws a
 * CalcError.
 */
export function parseNotes(text, preset, at = 0) {
  // Brackets hold spaces of their own.
  const parts = String(text).trim().match(/[[|<⟨][^\]>⟩]*[\]>⟩]|(?:[^\s,;[<⟨]|[<⟨][^\]>⟩]*[>⟩])+/g) ?? [];
  const out = [];
  for (const part of parts) {
    if (/^\d+(?:\.\d+)?(?::\d+(?:\.\d+)?)+$/.test(part)) {
      const h = part.split(":").map(Number);
      if (h.some((x) => !(x > 0))) throw new CalcError("notPositive");
      for (const x of h) out.push({ units: UNITS_PER_OCTAVE * Math.log2(x / h[0]), text: `${x}/${h[0]}` });
    } else if (/^[+−-]?\d+$/.test(part)) {
      out.push({ units: stepsUp(Number(part.replace("−", "-")), preset, at), text: part });
    } else {
      const v = evaluate(part, {});
      if (sign(v) <= 0) throw new CalcError("notPositive");
      out.push({ units: unitsOfCents(centsOf(v)), text: part });
    }
  }
  if (out.length > MOST_NOTES) throw new CalcError("manyNotes", { n: MOST_NOTES });
  if (out.some((n) => Math.abs(n.units) > 8 * UNITS_PER_OCTAVE)) throw new CalcError("tooBig");
  return out;
}

const octave = (u) => { const m = ((u % UNITS_PER_OCTAVE) + UNITS_PER_OCTAVE) % UNITS_PER_OCTAVE; return UNITS_PER_OCTAVE - m < 0.01 ? 0 : m; };
/** Notes an octave apart are one, and so are two within a cent. */
function folded(units) {
  const out = [];
  for (const u of units.map(octave).sort((a, b) => a - b)) {
    if (!out.some((v) => Math.abs(v - u) < 3.5 || UNITS_PER_OCTAVE - Math.abs(v - u) < 3.5)) out.push(u);
  }
  return out;
}

/** The library's chords of `preset`'s tuning as sets of pitches in an octave,
 *  each the first of its kind. (The octaves and the detuned unison are no
 *  chord to be recognised.) */
function vocabulary(preset) {
  const out = [];
  for (const p of chordPresetsFor(preset)) {
    if (p.id === "octaves" || p.id === "detune") continue;
    const units = p.voices.map((v) => voiceUnits({ ...defaultVoice(), ...v }, preset));
    const set = folded(units.map((u) => u - units[0]));
    if (set.length >= 2) out.push({ id: p.id, preset: p, set });
  }
  return out;
}

const known = new WeakMap();
function vocabularyOf(preset) {
  if (!preset) return vocabulary(preset);
  if (!known.has(preset)) known.set(preset, vocabulary(preset));
  return known.get(preset);
}

/** How far each note of `a` is from its fellow in `b`, both ascending from 0
 *  and as long: the largest distance, in cents. */
const apart = (a, b) => a.reduce((m, u, i) => Math.max(m, Math.abs(centsOfUnits(u - b[i]))), 0);

/**
 * The library's names for a set of notes (units), the likeliest first:
 *
 *   {id, preset, root, off, onTuning, missing}
 *
 * `root` is the index of the note it is built on; `off` the furthest any note
 * is from the library's, in cents; `onTuning` true where the chord as this
 * tuning plays it is these very notes; `missing` the units (above the root) of
 * the one note a larger chord has and these do not, else null. Chords short of
 * a note are only offered where no chord of every tuning is the notes as they
 * are: C E B♭ is a seventh without its fifth to anybody, and only then the
 * 17-limit triad 12-TET happens to have there.
 */
export function findChords(units, preset, { tolerance = 25, most = 12 } = {}) {
  const pcs = folded(units);
  if (pcs.length < 2) return [];
  // From each note that is a pitch of its own, the lowest of those an octave apart.
  const roots = pcs.map((pc) => {
    const same = units.map((u, i) => [u, i]).filter(([u]) => { const d = Math.abs(octave(u) - pc); return d < 3.5 || UNITS_PER_OCTAVE - d < 3.5; });
    return same.sort((a, b) => a[0] - b[0])[0][1];
  });
  const bass = units.indexOf(Math.min(...units));
  const wraps = equalDivisions(preset) !== null; // (elsewhere a step's size depends on where it is)
  const degrees = (set) => [...new Set(set.map((u) => degreeAt(u, preset) % preset.table.length))].sort((a, b) => a - b).join();
  const chords = vocabularyOf(preset), out = [];
  // What was typed as ratios is on no degree, and only near a chord.
  const inTune = wraps && units.every((u) => Math.abs(centsOfUnits(degreeUnits(preset, degreeAt(u, preset)) - u)) < 1);

  const from = (root, extra) => {
    const set = folded(units.map((u) => u - units[root])), mine = inTune ? degrees(set) : null;
    for (const [rank, c] of chords.entries()) {
      if (c.set.length !== set.length + extra) continue;
      for (let skip = extra ? 1 : 0; skip < (extra ? c.set.length : 1); skip++) {
        const want = extra ? c.set.filter((_, i) => i !== skip) : c.set, off = apart(set, want);
        const onTuning = mine !== null && off <= 60 && mine === degrees(want);
        if (off > tolerance && !onTuning) continue;
        if (extra && ((inTune && !onTuning) || c.preset.edo !== undefined || c.preset.notation !== undefined)) continue;
        out.push({ id: c.id, preset: c.preset, root, off, onTuning, missing: extra ? c.set[skip] : null, rank });
      }
    }
  };
  for (const root of roots) from(root, 0);
  const own = (x) => x.preset.edo !== undefined || x.preset.notation !== undefined; // a chord of this tuning alone
  if (out.every(own)) for (const root of roots) from(root, 1);
  // One the tuning plays with these very notes, before one that is only near;
  // the chords of every tuning, whose names people know, before those of this
  // one; then the one with its root in the bass, then the nearest, and of two
  // as near the simpler, which the library lists first.
  const near = (x) => Math.round(x.off * 2);
  out.sort((a, b) => b.onTuning - a.onTuning || own(a) - own(b) || (b.root === bass) - (a.root === bass) || near(a) - near(b) || a.rank - b.rank);
  // Beside the notes' own name, one that is much further off is no name for them.
  const best = Math.min(...out.map((x) => x.off));
  return out.filter((x) => x.off <= best + 14 || (x.onTuning && !own(x))).slice(0, most);
}

/**
 * The chord as harmonics of one note, 4:5:6: the smallest whole numbers whose
 * every note is within `within` cents, for each of `steps` in turn where a
 * closer one is worth its larger numbers. → [{text, off}, …]
 */
export function asHarmonics(units, { steps = [16, 5], most = 24 } = {}) {
  const low = Math.min(...units), r = [...units].sort((a, b) => a - b).map((u) => 2 ** ((u - low) / UNITS_PER_OCTAVE)), out = [];
  if (r.length < 2) return out;
  for (const within of steps) {
    if (out.length && out.at(-1).off <= within) continue;
    for (let m = 1; m <= most; m++) {
      const h = r.map((x) => Math.round(m * x));
      const off = Math.max(...r.map((x, i) => Math.abs(1200 * Math.log2(h[i] / m / x))));
      if (off > within || new Set(h).size < h.length) continue;
      out.push({ text: h.join(":"), off });
      break;
    }
  }
  return out;
}

