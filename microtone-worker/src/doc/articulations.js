// Articulations (item 512) as the editor works on them: which letters a project has,
// the tuning one is written in, a chord from the library or typed in, the
// starting points New… offers, and the file one is kept in.
//
// The articulation itself — its fields and its bytes — is
// core/format/articulation-section.js; what it plays is core/engine/articulation.js.
// Pure: no DOM, no store.

import {
  splitArticulations, joined, buildArticulation, parseArticulation, makeArticulation, makeFxNote, makeLayer, makeArg, targetByKey, MAX_NOTES,
  ALL, TIE, REST, ORDER, OWN,
} from "../../core/format/articulation-section.js";
import { degreeNote } from "../../core/engine/articulation.js";
import { isAbsolute, isPeriodPreset, pitchTablePresets, finePreset } from "../../core/tuning/pitchtables.js";
import { applyChordPreset, chordPresetsFor, jiById, maxInversion } from "./chord.js";

export const LETTERS = Object.freeze([..."abcdefghijklmnopqrstuvwxyz"]);
/** A letter's opcode in a cell, and back (null: no articulation's). */
export const opOfLetter = (letter) => letter.charCodeAt(0) + 0x80;
export const letterOfOp = (op) => (op >= 0xe1 && op <= 0xfa ? String.fromCharCode(op - 0x80) : null);

/** The `PEfc` payload with `letter`'s articulation replaced (null: taken out). What
 *  this build cannot read is written back as it came. */
export function articulationsWith(payload, letter, fx) {
  const parts = splitArticulations(payload).filter((e) => e.symbol !== letter || parseArticulation(e.bytes) === null);
  if (fx) parts.push({ symbol: letter, bytes: buildArticulation({ ...fx, symbol: letter }) });
  parts.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
  return parts.length > 0 ? joined(parts.map((p) => p.bytes)) : null;
}

/** A notation as an articulation's scale. One with no lattice of degrees (Raw, the
 *  Amiga periods) has none: a degree is then a 65536-TET step; and a finite
 *  table of notes is taken for the twelve it is made of. */
export function scaleOf(preset) {
  const p = preset && isAbsolute(preset) ? finePreset(pitchTablePresets[120]) : preset;
  if (!p || p.table.length === 0 || isPeriodPreset(p)) return { period: 65536, degrees: [] };
  return { period: Math.round(p.interval * 16), degrees: p.table.map((d) => Math.round(d * 16)) };
}
export const sameScale = (a, b) => a.period === b.period && a.degrees.length === b.degrees.length && a.degrees.every((d, i) => d === b.degrees[i]);

/* ── a chord ── */

const octaves = (r) => Math.round(65536 * Math.log2(r));

/** A library chord as an articulation's notes. */
export function chordNotes(id, inversion, preset) {
  const notes = applyChordPreset(id, inversion, preset).map((v) => {
    if (v.mode === "key") return makeFxNote({ on: v.on, mode: "key", value: v.step, oct: v.oct });
    if (v.mode === "ji") { const { num, den } = jiById(v.ji); return makeFxNote({ on: v.on, num, den, value: octaves(num / den), oct: v.oct }); }
    return makeFxNote({ on: v.on, mode: "units", value: v.mode === "ratio" ? octaves(v.ratio) : Math.round(v.units * 16), oct: v.oct });
  });
  while (notes.length < MAX_NOTES) notes.push(makeFxNote());
  return notes;
}

const chordKey = (notes) => notes.filter((n) => n.on).map((n) => `${n.mode === "key" ? "k" : ""}${n.value}/${n.oct}/${n.vol}`).join(" ");

/** Which library chord these notes are, `{id, inversion}`, or null: your own. */
export function chordOf(notes, preset) {
  let map = chordOf.cache?.get(preset);
  if (!map) {
    map = new Map();
    for (const { id } of chordPresetsFor(preset)) {
      for (let inversion = 0; inversion <= maxInversion(id); inversion++) {
        const k = chordKey(chordNotes(id, inversion, preset));
        if (!map.has(k)) map.set(k, { id, inversion });
      }
    }
    (chordOf.cache ??= new WeakMap()).set(preset, map);
  }
  return map.get(chordKey(notes)) ?? null;
}

/** A note's interval as text: `3/2`, `7` (degrees), `702c`. */
export function intervalText(n) {
  if (n.mode === "key") return String(n.value).replace("-", "−");
  if (n.mode !== "units" && n.num > 0 && n.den > 0) return `${n.num}/${n.den}`;
  // In as few digits as mean the same step: 702c typed is 702c read.
  const cents = (n.value * 1200) / 65536;
  let d = 0;
  while (d < 3 && Math.round((+cents.toFixed(d) * 65536) / 1200) !== n.value) d++;
  return `${+cents.toFixed(d)}c`.replace("-", "−");
}
/** …and back, or null. A plain number counts degrees, as in Arpeggio…; the rest
 *  is every pitch field's (`pitch`: components/spinner.js parsePitchText). */
export function parseInterval(text, pitch) {
  const s = String(text).trim().replace(/−/g, "-");
  if (/^[+-]?\d{1,4}$/.test(s)) return { mode: "key", value: parseInt(s, 10), num: 1, den: 1 };
  const m = /^(\d{1,5})\s*[/:]\s*(\d{1,5})$/.exec(s);
  if (m && +m[1] > 0 && +m[2] > 0 && +m[1] < 65536 && +m[2] < 65536) return { mode: "ji", num: +m[1], den: +m[2], value: octaves(m[1] / m[2]) };
  const v = pitch(s, "units", 65536);
  return Number.isFinite(v) ? { mode: "units", value: Math.round(v), num: 1, den: 1 } : null;
}

/* ── numbers written as people write them ── */

/** `3`, `1/2` or `0.25` as a fraction, or null. */
export function parseFraction(text) {
  const s = String(text).trim(), m = /^(\d{1,5})(?:\s*\/\s*(\d{1,5}))?$/.exec(s);
  let num = m ? +m[1] : NaN, den = m ? +(m[2] ?? 1) : 1;
  if (!m && /^\d*\.\d+$/.test(s)) { den = 1000; num = Math.round(+s * 1000); }
  if (!(num > 0) || !(den > 0) || num > 65535 || den > 65535) return null;
  let a = num, b = den;
  while (b) [a, b] = [b, a % b];
  return { num: num / a, den: den / a };
}
export const fractionText = ({ num, den }) => (den === 1 ? String(num) : `${num}/${den}`);

/** `4:3:2` or `3/8:2` (three hits spread over eight) → layers, keeping what the
 *  ones already there play; null for anything else. */
export function parseRhythm(text, old = []) {
  const parts = String(text).trim().split(/\s*:\s*/);
  if (parts.length > 6) return null;
  const out = [];
  for (const [i, q] of parts.entries()) {
    const m = /^(\d{1,2})(?:\/(\d{1,2}))?$/.exec(q), hits = m ? +m[1] : 0, beats = m ? +(m[2] ?? m[1]) : 0;
    if (hits < 1 || beats > 32 || hits > beats) return null;
    out.push(makeLayer({ plays: i, ...(old[i] ?? {}), beats, hits, marks: {}, on: true }));
  }
  return out;
}
export const rhythmText = (layers) => layers.filter((l) => l.on).map((l) => (l.hits === l.beats ? l.beats : `${l.hits}/${l.beats}`)).join(":");

/** Where a pair's second note falls: the names a person knows them by. */
export const SWINGS = Object.freeze([
  [0.5, null], [0.54, "54 %"], [4 / 7, "57 % · 4:3"], [0.6, "60 % · 3:2"], [0.62, "62 %"], [2 / 3, "67 % · 2:1"], [0.71, "71 %"], [0.75, "75 % · 3:1"],
]);

/* ── a control's bend, as a point on its curve ── */

/** How far along a curve is at its middle, 0…1: a straight one 0.5. */
export const halfOf = (f, g) => (f === 0 ? 0.5 : f === 1 ? (g > 0 ? 1 / (Math.sqrt(g) + 1) : 0.5) : 0.5 ** g);
/** The curve through that point: the same kind bent so far, or, of a straight
 *  one, an exponential (the user's choice). `{f, g}`. */
export function bendTo(f, half) {
  const h = Math.min(Math.max(half, 0.01), 0.99);
  return f <= 1 ? { f: 1, g: (1 / h - 1) ** 2 } : { f, g: Math.log(h) / Math.log(0.5) };
}

/* ── how far it strikes ── */

/**
 * How far below and above its key an articulation may strike a note, in note-word
 * units: every argument, every fade and every throw of the dice taken in. A
 * bound and no list, so that the zones an instrument needs for it can be told
 * (cleanup.js); the engine strikes from the key as it was written, whatever
 * slides have done to it since. {lo, hi}.
 */
export function strikeReach(fx) {
  const { chord, steps, dice, echo, args } = fx, { degrees: scale, period: whole } = fx.scale, period = whole / 16;
  const controls = args.list.slice(0, new Set(args.alloc).size);
  const hull = (xs) => [Math.min(...xs), Math.max(...xs)];
  /** A knob, wherever the argument may stand; it wears off to what it was. */
  const knob = (key, base) => hull([base, ...controls.filter((m) => m.target === targetByKey(key).id).flatMap((m) => [m.from, m.to])]);
  /** `n` degrees, from whichever degree they are counted. */
  const spanOf = (n) => (scale.length === 0 ? [n / 16, n / 16] : hull(scale.map((_, i) => degreeNote(fx.scale, i + n) - degreeNote(fx.scale, i))));
  const span = ([a, b]) => [spanOf(Math.floor(a))[0], spanOf(Math.ceil(b))[1]];
  let lo = 0, hi = 0;
  const add = ([a, b], by = 1) => { lo += a * by; hi += b * by; };

  add(span(knob("degrees", 0)));
  add(knob("octave", 0), period);

  // The chord, whichever a key has; its notes may each be put on a degree.
  const slack = chord.keep && scale.length > 0 ? spanOf(1)[1] : 0;
  const chords = chord.on ? chord.list.map((c) => c.notes.filter((n) => n.on)) : [];
  const alone = !chord.on || !chord.list.some((c) => c.scope === "every") || chords.some((c) => c.length === 0);
  const fewest = Math.min(...chords.map((c) => Math.max(c.length, 1)), alone ? 1 : Infinity);
  add(hull([...(alone ? [0] : []), ...chords.flat().flatMap((n) => {
    const [a, b] = n.mode === "key" ? spanOf(n.value) : [n.value / 16, n.value / 16];
    return [a + n.oct * 4096 - slack, b + n.oct * 4096 + slack];
  })]));
  hi += Math.ceil(Math.min(Math.max(knob("inversion", 0)[1], 0), 6) / fewest) * 4096; // the lowest note goes up an octave a time

  if (steps.on) {
    const amount = dice.on ? Math.max(0, knob("dice", 100)[1]) / 100 : 0;
    const thrown = (c) => (dice.by[c] * amount > 0 ? dice.by[c] * amount + 1 : 0);
    const layers = steps.poly.on ? steps.poly.layers.filter((l) => l.on) : [{ plays: ORDER, oct: 0 }];
    const typed = Object.values(steps.poly.on ? steps.poly.cells : steps.cells).filter(Boolean);
    const col = (k) => typed.map((c) => c[k]).filter((v) => v !== undefined);
    // A note past the chord's last is the same notes a period on.
    const past = (k) => Math.floor(Math.max(k, 0) / fewest), off = Math.ceil(thrown("note") / fewest), oct = thrown("oct");
    const order = Math.min(Math.max(knob("octaves", steps.octaves)[1], 1), 4) - 1;
    const knobs = hull([0, ...layers.flatMap((l) => (l.plays === ORDER || l.plays === OWN ? [l.oct, l.oct + order] : [l.oct]))]);
    add(hull([knobs[0] - off - oct, knobs[1] + off + oct, ...col("oct")]), period);
    add([0, Math.max(0, ...layers.map((l) => past(l.plays)), ...col("note").map(past))], period);
    add(span(hull([-thrown("deg"), thrown("deg"), ...col("deg")])));
    add(hull([-thrown("cents"), thrown("cents"), ...col("cents")]), 4096 / 1200);
  }
  if (echo.on) {
    const most = Math.min(Math.max(knob("repeats", echo.repeats)[1], 0), 32);
    add(hull([0, ...knob("echoPitch", echo.pitch).map((c) => c * most)]), 4096 / 1200);
  }
  return { lo, hi };
}

/* ── starting points ── */

/** What New… offers, by key: a name comes from the language table. */
export const TEMPLATES = Object.freeze(["arpeggio", "chord", "stabs", "poly", "phasing", "gate", "delay", "thrown", "drop"]);

export function template(kind, preset) {
  const chord = (id, inversion = 0) => ({ on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: chordNotes(id, inversion, preset) }] });
  const scale = scaleOf(preset), target = (key, o) => makeArg({ target: targetByKey(key).id, ...o });
  const poly = (num, layers) => ({ on: true, poly: { on: true, num, den: 1, layers: layers.map(makeLayer) } });
  switch (kind) {
    case "chord": return makeArticulation({
      scale, chord: { ...chord("maj7"), strum: 1 }, args: { alloc: "AABB", list: [target("inversion", { to: 5 }), target("strum", { to: 8 })] },
    });
    case "stabs": return makeArticulation({
      scale, chord: chord("min7"),
      steps: { on: true, len: 8, gate: 60, cells: { 0: { note: 0, oct: -1, gate: 100 }, 3: { note: ALL }, 4: { note: REST }, 6: { note: ALL, vol: 0xa0 } } },
    });
    case "poly": return makeArticulation({ scale, chord: chord("major"), steps: { ...poly(8, [{ beats: 3, plays: 1 }, { beats: 2, plays: 0, oct: -1 }]), gate: 70 } });
    case "phasing": return makeArticulation({
      scale, chord: chord("min7"), steps: { ...poly(8, [{ beats: 8, plays: OWN, pan: 0x30 }, { beats: 8, plays: OWN, pan: 0xd0, drift: 6 }]), octaves: 2, gate: 60 },
    });
    case "gate": return makeArticulation({
      scale, chord: chord("maj7", 1), steps: { on: true, order: "held", len: 16, volShape: "alt", volDepth: 85, panShape: "sweep" },
      args: { alloc: "AABB", list: [target("volDepth", { to: 100 }), target("panWidth", { to: 100 })] },
    });
    case "delay": return makeArticulation({
      scale, chord: chord("major"), steps: { on: true, len: 8, gate: 60, cells: { 7: { throw: 70 } } },
      echo: { on: true, level: 0, repeats: 5, fall: 65, pingpong: true, num: 3 }, args: { list: [target("fall", { from: 30, to: 90 })] },
    });
    case "thrown": return makeArticulation({
      scale, chord: chord("min7"), steps: { on: true, len: 8, octaves: 2, gate: 70, cells: { 0: { note: 0, oct: -1, vol: 255 } } },
      dice: { on: true, chance: 80, by: { note: 2, vol: 70, pan: 70, gate: 25, late: 12 } },
      args: { alloc: "AABB", list: [target("dice", { to: 200 }), target("chance", { to: 100 })] },
    });
    // No chord and no steps: the note as it is, bent from high to its own pitch.
    case "drop": return makeArticulation({ scale, args: { alloc: "AABB", list: [target("pitch", { to: 4800, over: 12, df: 1, dg: 0.02 }), target("volume", { to: 100 })] } });
    default: return makeArticulation({
      scale, chord: chord("major"), steps: { on: true, octaves: 2 },
    });
  }
}

/** The argument a starting point is meant to be tried with. */
export const TEMPLATE_ARG = Object.freeze({ chord: 0x0020, gate: 0xd8cc, delay: 0x8000, thrown: 0x80cc, drop: 0xffff });

/* ── the file ── */

const MAGIC = Uint8Array.from([0x1f, 0x54, 0x61, 0x75, 0x64, 0x46, 0x58, 0x31]); // \x1F "TaudFX1"
export const ARTICULATION_EXT = ".taudfx";

/** An articulation as a file: the signature, then its entry. */
export function buildArticulationFile(fx) {
  return joined([MAGIC, buildArticulation(fx)]);
}
/** …and back, or null for a file that is not one. */
export function parseArticulationFile(bytes) {
  if (!bytes || bytes.length < MAGIC.length || MAGIC.some((b, i) => bytes[i] !== b)) return null;
  const [entry] = splitArticulations(bytes.subarray(MAGIC.length));
  return entry ? parseArticulation(entry.bytes) : null;
}

export { ALL, TIE, REST, ORDER, OWN };
