// An articulation written in TML (item 515): an `articulation NAME { … }` declaration,
// read into the plain object the Articulations tab edits and the `PEfc` section
// keeps (core/format/articulation-section.js; TAUD_FILE_FORMAT.md §9.26, engine
// spec §5.12). Every option takes the tab's own words, snake_case, and starts
// where the tab starts. A part written is switched on; one left out is off.
//
// A value outside its range is an error, not clamped as a file's is.

import {
  makeArticulation, makeFxNote, makeLayer, makeArg, targetByKey, ALL, TIE, REST, ORDER, OWN,
  MAX_NOTES, MAX_LAYERS, MAX_BEATS, MAX_STEPS, CURVES,
} from "../../core/format/articulation-section.js";
import { finePreset } from "../../core/tuning/pitchtables.js";
import { CHORD_PRESETS, maxInversion } from "../doc/chord.js";
import { scaleOf, chordNotes, parseInterval, parseRhythm, bendTo } from "../doc/articulations.js";
import { Rec, Pitch, asInt, asList, asNumber, fail } from "./values.js";
import { str, bool, int, num, oneOf, any, suggest, readOptions } from "./options.js";

const PERCENT = int(0, 100);

/** How long something lasts: a number of rows, ticks or milliseconds, kept as
 *  the nearest fraction of whole numbers up to 65535. */
const TIME = { rows: any, ticks: any, ms: any };

const ARTICULATION = {
  name: str,
  letter: (v, what) => {
    if (typeof v === "string" && /^[a-z]$/.test(v)) return v;
    throw fail(`${what} is one small letter, "a"…"z"`);
  },
  notation: any, chord: any, steps: any, dice: any, echo: any, argument: any,
};
const CHORD = {
  on: bool, notes: any, inversion: int(0, MAX_NOTES - 1), keep_to_tuning: bool, strum: int(0, 255), degrees: any, keys: any,
};
const VOICING = { notes: any, inversion: CHORD.inversion };
const NOTE = { interval: any, octave: int(-8, 8), vol: int(0, 255) };

const ORDERS = {
  up: "up", down: "down", up_and_down: "updown", as_written: "listed", shuffled: "random", all_at_once: "all", held: "held",
};
const STEPS = {
  on: bool, order: oneOf(ORDERS), octaves: int(1, 4), gate: int(1, 100), bend: int(-100, 100), loop: bool, whole_ticks: bool,
  volume_shape: oneOf({ level: "flat", rise: "rise", fall: "fall", alternate: "alt" }), volume_depth: PERCENT,
  pan_shape: oneOf({ still: "flat", left_right: "alt", across: "rise", there_and_back: "sweep" }), pan_width: PERCENT,
  ...TIME, swing: num(0, 0.99), length: int(0, MAX_STEPS), table: any, polyrhythm: any,
};
/** The even clock's own options, which a polyrhythm has in its place. */
const EVEN_ONLY = ["rows", "ticks", "ms", "swing", "length", "table"];
const POLYRHYTHM = { ...TIME, layers: any };
const LAYER = {
  on: bool, beats: int(1, MAX_BEATS), hits: any, turn: int(0, MAX_BEATS - 1), plays: any, octave: int(-8, 8), vol: int(0, 255),
  pan: int(0, 255), swing: num(0, 0.99), late: int(-90, 95), drift: int(-100, 100), table: any,
};
/** A row of the table, by the names its columns have in the tab. */
const ROW = {
  note: any, octave: int(-8, 8), degrees: int(-128, 127), cents: int(-1200, 1200), vol: int(0, 255), pan: int(0, 255),
  gate: int(1, 100), late: int(-90, 95), chance: PERCENT, throw: PERCENT,
};
const DICE = {
  on: bool, wander: bool, new_each_time: bool, seed: int(0, 0xffffffff), chance: PERCENT,
  note: int(0, 24), octave: int(0, 4), degrees: int(0, 127), cents: int(0, 1200), vol: int(0, 255), pan: int(0, 128),
  gate: PERCENT, late: int(0, 95),
};
/** The columns' names, a program's → the articulation's. */
const COLUMN = { octave: "oct", degrees: "deg" };
const ECHO = { on: bool, ...TIME, throw: PERCENT, repeats: int(0, 32), fall: PERCENT, pitch: int(-1200, 1200), ping_pong: bool };

const DIGITS = { AAAA: 4, AAAB: 1, AABB: 2, AABC: 1, ABCD: 1 };
const ARGUMENT = {
  digits: (v, what) => {
    const s = typeof v === "string" ? v.replace(/^\$/, "") : "";
    if (Object.hasOwn(DIGITS, s)) return s;
    throw fail(`${what} is how the four digits are shared out: ${Object.keys(DIGITS).map((x) => `"$${x}"`).join(", ")}`);
  },
  a: any, b: any, c: any, d: any,
};
/** What a control can move, by the name a program gives it → the articulation's
 *  target (articulation-section.js TARGETS). */
const MOVES = {
  pitch: "pitch", volume: "volume", pan: "pan", cutoff: "cutoff", resonance: "resonance", degrees: "degrees", octave: "octave",
  inversion: "inversion", strum: "strum", order: "order", octaves: "octaves", speed: "speed", gate: "gate", swing: "swing",
  bend: "bend", volume_depth: "volDepth", pan_width: "panWidth", dice: "dice", chance: "chance", throw: "throw",
  repeats: "repeats", fall: "fall", echo_pitch: "echoPitch",
};
const CURVE = { curve: oneOf(Object.fromEntries(CURVES.map((c, i) => [c, i]))), halfway: num(1, 99) };
const CONTROL = { moves: oneOf(MOVES), from: any, to: any, turned_round: bool, between: any, ...CURVE, fade: any };
const FADE = { hold: num(0, 65535), over: num(0, 65535), ...CURVE };

/* ── the pieces ── */

/** A number above 0 as the nearest fraction of whole numbers up to 65535: 1/3 is
 *  one over three, not the binary number nearest it. */
export function fractionOf(v, what) {
  asNumber(v, what);
  let h = 1, k = 0, h0 = 0, k0 = 1;
  for (let x = v; v > 0;) {
    const a = Math.floor(x), h1 = a * h + h0, k1 = a * k + k0;
    if (h1 > 65535 || k1 > 65535) break;
    [h0, k0, h, k] = [h, k, h1, k1];
    if (x - a < 1e-9 || Math.abs(h / k - v) <= v * 1e-12) break;
    x = 1 / (x - a);
  }
  if (h === 0 || k === 0) throw fail(`${what} must be above 0 and at most 65535, not ${v}`);
  return { num: h, den: k };
}

/** The one of rows, ticks and ms that `o` gives, as {unit, num, den}; {} for none. */
function timeOf(o, what) {
  const given = Object.keys(TIME).filter((k) => o[k] !== undefined);
  if (given.length > 1) throw fail(`${what}: give its time once, in ${given.join(" or in ")}`);
  return given.length === 0 ? {} : { unit: given[0], ...fractionOf(o[given[0]], `${what}'s ${given[0]}`) };
}

/** The library's chords that belong to no one tuning: the names a program can say. */
const LIBRARY = CHORD_PRESETS.filter((p) => p.edo === undefined && p.notation === undefined).map((p) => p.id);
const cents = (s) => { const m = /^([+-]?\d+(?:\.\d+)?)\s*c$/.exec(s); return m ? (Number(m[1]) * 65536) / 1200 : NaN; };

/** `7` (degrees), `"3/2"` or `"702c"` → a chord's note, on. */
function noteOf(v, what, more = {}) {
  const got = typeof v === "number" && Number.isInteger(v) ? parseInterval(String(v), cents) : typeof v === "string" ? parseInterval(v, cents) : null;
  if (!got) {
    throw fail(`${what} is how far it is from the key: a whole number of degrees, a ratio in quotes ("3/2") or cents ("702c")${typeof v === "number" ? `, not ${v}` : ""}`);
  }
  return makeFxNote({ on: true, ...got, ...more });
}

/** A chord: a library chord's name, or a list of notes. */
function voicing(v, inversion, preset, what) {
  if (typeof v === "string") {
    if (!LIBRARY.includes(v)) throw fail(`${what}: there is no chord "${v}"${suggest(v, LIBRARY)}; the library's are ${LIBRARY.join(", ")}, and any other is a list of notes`);
    if (inversion > maxInversion(v)) throw fail(`${what}: "${v}" has inversions 0…${maxInversion(v)}, not ${inversion}`);
    return chordNotes(v, inversion, preset);
  }
  if (inversion) throw fail(`${what}: an inversion is a library chord's; give the notes of a list their octaves`);
  const list = asList(v, `${what}'s notes`);
  if (list.length === 0 || list.length > MAX_NOTES) throw fail(`${what} has 1…${MAX_NOTES} notes, not ${list.length}`);
  const notes = list.map((n, i) => {
    const w = `${what}'s note ${i + 1}`;
    if (!(n instanceof Rec)) return noteOf(n, w);
    const o = readOptions(n, NOTE, w);
    if (o.interval === undefined) throw fail(`${w} needs interval: how far it is from the key`);
    return noteOf(o.interval, w, { oct: o.octave ?? 0, vol: o.vol ?? 255 });
  });
  while (notes.length < MAX_NOTES) notes.push(makeFxNote());
  return notes;
}
const chordAt = (v, preset, what) => {
  const o = v instanceof Rec ? readOptions(v, VOICING, what) : { notes: v };
  if (o.notes === undefined) throw fail(`${what} needs notes: a library chord's name or a list of notes`);
  return voicing(o.notes, o.inversion ?? 0, preset, what);
};

/** [key, chord] of a record of chords or a list of pairs. */
const pairs = (v, what) => (v instanceof Rec ? [...v.m] : asList(v, what).map((p, i) => {
  const xy = asList(p, `${what} ${i + 1}`);
  if (xy.length !== 2) throw fail(`${what} is a record, or a list of [which, chord] pairs`);
  return xy;
}));

/** Whose degrees and keys the chords are given for: the articulation's notation. */
function chordOf(v, { tuning, preset, score }, what) {
  const o = v instanceof Rec ? readOptions(v, CHORD, what) : { notes: v };
  // Without notes of its own, every other key plays itself.
  const every = o.notes === undefined ? [makeFxNote({ on: true }), ...Array.from({ length: MAX_NOTES - 1 }, () => makeFxNote())] : voicing(o.notes, o.inversion ?? 0, preset, what);
  if (o.notes === undefined && o.inversion !== undefined) throw fail(`${what}: an inversion needs notes to turn over`);
  const list = [{ scope: "every", degree: 0, pitch: 0, notes: every }], seen = new Set();
  const add = (entry, at, chord, w) => {
    if (seen.has(at)) throw fail(`${what} gives ${w} two chords`);
    seen.add(at);
    list.push({ ...entry, notes: chordAt(chord, preset, `${what} for ${w}`) });
  };
  if (o.degrees !== undefined) {
    for (const [which, chord] of pairs(o.degrees, `${what}'s degrees`)) {
      const degree = typeof which === "string" ? tuning.degree(which) : asInt(which, `a degree of ${what}'s degrees`);
      if (degree < 0 || degree >= tuning.n) throw fail(`${what}: ${tuning.name} has degrees 0…${tuning.n - 1}, not ${degree}`);
      add({ scope: "degree", degree, pitch: 0 }, `d${degree}`, chord, `the degree ${typeof which === "string" ? which : degree}`);
    }
  }
  if (o.keys !== undefined) {
    for (const [which, chord] of pairs(o.keys, `${what}'s keys`)) {
      const pitch = typeof which === "string" ? score.parsePitch(which, tuning) : which;
      if (!(pitch instanceof Pitch)) asInt(pitch, `a key of ${what}'s keys`);
      const at = Math.round(score.word(pitch) * 16);
      add({ scope: "note", degree: 0, pitch: at }, at, chord, `the key ${pitch instanceof Pitch ? pitch.tuning.nameOf(pitch.step) : score.tuning.nameOf(pitch)}`);
    }
  }
  return { on: o.on ?? true, keep: o.keep_to_tuning ?? true, strum: o.strum ?? 0, list };
}

/* ── the table ── */

const MARKS = { all: ALL, A: ALL, rest: REST, "-": REST, "−": REST, hold: TIE, "=": TIE };
/** What a Note column holds: a note of the chord, 1 the lowest, or a mark. */
function noteCell(v, what) {
  if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 240) return v - 1;
  if (typeof v === "string" && Object.hasOwn(MARKS, v)) return MARKS[v];
  throw fail(`${what} is a note of the chord, 1 (the lowest) to 240, or "all", "rest" or "hold"`);
}

/** A table: the Note column written out as a string (`"1 = 3 A - ."`), or a list
 *  of rows, each `none` (the knobs'), a Note, or a record of columns → [cell|null]. */
function tableOf(v, max, what) {
  const rows = typeof v === "string"
    ? v.trim().split(/\s+/).filter(Boolean).map((s) => (s === "." ? null : /^\d+$/.test(s) ? Number(s) : s))
    : asList(v, what);
  if (rows.length > max) throw fail(`${what} has at most ${max} rows here, not ${rows.length}`);
  return rows.map((r, i) => {
    const w = `${what}'s row ${i + 1}`;
    if (r === null) return null;
    if (!(r instanceof Rec)) return { note: noteCell(r, w) };
    const cell = {};
    for (const [k, x] of Object.entries(readOptions(r, ROW, w))) cell[COLUMN[k] ?? k] = k === "note" ? noteCell(x, `${w}'s note`) : x;
    return Object.keys(cell).length > 0 ? cell : null;
  });
}
const typed = (rows, keyOf) => Object.fromEntries(rows.flatMap((c, i) => (c ? [[keyOf(i), c]] : [])));

const PLAYS = { all: ALL, next_in_order: ORDER, own_order: OWN };
function layerOf(v, i, what) {
  const o = readOptions(v, LAYER, what), beats = o.beats;
  if (beats === undefined) throw fail(`${what} needs beats: how many equal beats it divides the cycle into`);
  let plays = i;
  if (typeof o.plays === "string") {
    if (!Object.hasOwn(PLAYS, o.plays)) throw fail(`${what}'s plays is a note of the chord (1 the lowest) or one of ${Object.keys(PLAYS).map((k) => `"${k}"`).join(", ")}`);
    plays = PLAYS[o.plays];
  } else if (o.plays !== undefined) plays = noteCell(o.plays, `${what}'s plays`);
  const layer = makeLayer({
    on: o.on ?? true, beats, plays, turn: o.turn ?? 0, oct: o.octave ?? 0, vol: o.vol ?? 255, pan: o.pan ?? 128,
    swing: o.swing ?? 0.5, late: o.late ?? 0, drift: o.drift ?? 0,
  });
  if (typeof o.hits === "number") layer.hits = int(0, beats)(o.hits, `${what}'s hits`);
  else if (o.hits !== undefined) {
    // The very beats, from 1: each marked as struck or not.
    if (o.turn !== undefined) throw fail(`${what}: hits that name their beats are not turned; turn is for a number of hits, spread evenly`);
    const at = asList(o.hits, `${what}'s hits`).map((b) => int(1, beats)(b, `a beat of ${what}'s hits`) - 1);
    layer.hits = new Set(at).size;
    layer.marks = Object.fromEntries(Array.from({ length: beats }, (_, b) => [b, at.includes(b)]));
  }
  return { layer, table: o.table === undefined ? [] : tableOf(o.table, beats, `${what}'s table`) };
}

function stepsOf(v, what) {
  const o = readOptions(v, STEPS, what), base = makeArticulation().steps;
  const steps = {
    on: o.on ?? true, loop: o.loop ?? true, toTicks: o.whole_ticks ?? false, order: o.order ?? "up", octaves: o.octaves ?? 1,
    gate: o.gate ?? base.gate, bend: o.bend ?? 0, volShape: o.volume_shape ?? "flat", volDepth: o.volume_depth ?? base.volDepth,
    panShape: o.pan_shape ?? "flat", panWidth: o.pan_width ?? base.panWidth,
  };
  if (o.polyrhythm !== undefined) {
    const mine = EVEN_ONLY.find((k) => o[k] !== undefined);
    if (mine) throw fail(`${what}: ${mine} is for even steps; a polyrhythm says its own (its cycle's length, and each layer's swing and table)`);
    const w = `${what}'s polyrhythm`, p = o.polyrhythm instanceof Rec ? readOptions(o.polyrhythm, POLYRHYTHM, w) : { layers: o.polyrhythm };
    if (p.layers === undefined) throw fail(`${w} needs layers: a ratio such as "3:2", or a list of them`);
    let layers, cells = {};
    if (typeof p.layers === "string") {
      layers = parseRhythm(p.layers);
      if (!layers) throw fail(`${w}: "${p.layers}" is not a ratio of up to ${MAX_LAYERS} layers, such as "3:2" or "3/8:4" (three hits spread over eight beats, against four)`);
    } else {
      const list = asList(p.layers, `${w}'s layers`);
      if (list.length === 0 || list.length > MAX_LAYERS) throw fail(`${w} has 1…${MAX_LAYERS} layers, not ${list.length}`);
      const read = list.map((l, i) => layerOf(l, i, `${w}'s layer ${i + 1}`));
      layers = read.map((r) => r.layer);
      cells = Object.assign({}, ...read.map((r, i) => typed(r.table, (b) => `${i}.${b}`)));
    }
    steps.poly = { on: true, ...timeOf(p, w), layers, cells };
    return steps;
  }
  const table = o.table === undefined ? [] : tableOf(o.table, MAX_STEPS, `${what}'s table`);
  if (o.length && table.length > o.length) throw fail(`${what}: the table has ${table.length} rows, more than its length of ${o.length}`);
  steps.even = { ...timeOf(o, what), ...(o.swing === undefined ? {} : { swing: o.swing }) };
  steps.len = o.length ?? table.length;
  steps.cells = typed(table, String);
  return steps;
}

function diceOf(v, what) {
  const { on, wander, new_each_time: again, seed, chance, ...by } = readOptions(v, DICE, what);
  return {
    on: on ?? true, wander: wander ?? false, again: again ?? true, seed: seed ?? 1, chance: chance ?? 100,
    by: Object.fromEntries(Object.entries(by).map(([k, x]) => [COLUMN[k] ?? k, x])),
  };
}

/** `throwsItself`: a row of the table throws, so the rest are not to. */
function echoOf(v, throwsItself, what) {
  const o = readOptions(v, ECHO, what);
  return {
    on: o.on ?? true, level: o.throw ?? (throwsItself ? 0 : 100), pingpong: o.ping_pong ?? false, ...timeOf(o, what),
    ...Object.fromEntries(["repeats", "fall", "pitch"].flatMap((k) => (o[k] === undefined ? [] : [[k, o[k]]]))),
  };
}

/* ── the argument ── */

/** A curve bent so that it is `half` of the way at its middle. */
const bent = (o, half) => {
  const f = o.curve ?? 0;
  if (o.halfway === undefined && f === 0) return { f: 0, g: 1 };
  return bendTo(f, o.halfway === undefined ? (CURVES[f] === "s" ? 0.5 : 0.25) : half(o.halfway / 100));
};

/** Where a control stands with its digits at the one end. */
const FROM = { pan: -128, bend: -100, swing: 50 };

function controlOf(v, digits, what) {
  const o = readOptions(v, CONTROL, what);
  if (o.moves === undefined) throw fail(`${what} needs moves: what it moves, one of ${Object.keys(MOVES).map((k) => `"${k}"`).join(", ")}`);
  const x = targetByKey(o.moves), scale = x.key === "swing" ? 100 : 1; // (a swing is written as a part of the pair, everywhere)
  const reach = (y, w) => {
    if (x.key === "order") return Object.values(ORDERS).indexOf(oneOf(ORDERS)(y, w));
    asNumber(y, w);
    if (y * scale < x.lo || y * scale > x.hi) throw fail(`${w} must be ${x.lo / scale}…${x.hi / scale}${x.unit && scale === 1 ? ` (${x.unit})` : ""}, not ${y}`);
    return y * scale;
  };
  if (o.to === undefined) throw fail(`${what} needs to: where it stands with its digits at F`);
  const m = {
    target: x.id, inverse: o.turned_round ?? false, to: reach(o.to, `${what}'s to`),
    from: o.from === undefined ? FROM[x.key] ?? (x.lo === 1 ? 1 : 0) : reach(o.from, `${what}'s from`),
    ...bent(o, (h) => h),
  };
  if (o.between !== undefined) {
    const top = 16 ** digits - 1, ends = asList(o.between, `${what}'s between`);
    if (ends.length !== 2) throw fail(`${what}'s between is two values of its digits, [$0, $${top.toString(16).toUpperCase()}] being all of them`);
    [m.start, m.end] = ends.map((d) => int(0, top)(d, `a value of ${what}'s between`) / top);
  }
  if (o.fade !== undefined) {
    const w = `${what}'s fade`, f = readOptions(o.fade, FADE, w);
    if (!(f.over > 0)) throw fail(`${w} needs over: how many ticks it takes to wear off`);
    const { f: df, g: dg } = bent(f, (left) => 1 - left);
    Object.assign(m, { hold: f.hold ?? 0, over: f.over, df, dg });
  }
  return { control: makeArg(m), target: x, name: Object.keys(MOVES).find((k) => MOVES[k] === x.key) };
}

function argumentOf(v, { plays, echoes }, what) {
  const o = readOptions(v, ARGUMENT, what), given = ["a", "b", "c", "d"].filter((k) => o[k] !== undefined);
  if (given.length === 0) throw fail(`${what} moves nothing: give it a, b, c or d, such as a: { moves: "gate", to: 100 }`);
  const alloc = o.digits ?? ["AAAA", "AABB", "AABC", "ABCD"]["abcd".indexOf(given.at(-1))], list = [];
  for (const k of given) {
    const letter = k.toUpperCase(), w = `${what}'s ${k}`, digits = alloc.split(letter).length - 1;
    if (digits === 0) throw fail(`${w} has no digit in "$${alloc}"`);
    const { control, target, name } = controlOf(o[k], digits, w);
    if (target.id >= 28 && !echoes) throw fail(`${w} moves ${name}, which is an echo's, and the articulation has no echo`);
    if (target.player && !plays) throw fail(`${w} moves ${name}, which needs a chord or steps to move`);
    list["abcd".indexOf(k)] = control;
  }
  return { alloc, list: Array.from({ length: 4 }, (_, i) => list[i] ?? makeArg()) };
}

/**
 * An articulation's record → {letter (null: the build gives it one), fx: the
 * articulation, its symbol still to be set}. `fallbackName` is what it is called
 * when the record does not say.
 */
export function articulationOf(value, what, score, fallbackName) {
  const o = readOptions(value, ARTICULATION, what);
  const tuning = score.notationOf(o.notation ?? null, `${what}'s notation`);
  if (tuning.drums) throw fail(`${what}: ${tuning.name} has drums, not degrees, so an articulation's degrees cannot be counted in it`);
  const preset = tuning.def ? { name: tuning.name, table: tuning.table, interval: tuning.interval } : finePreset(tuning.preset);
  if (["chord", "steps", "echo", "argument"].every((k) => o[k] === undefined)) {
    throw fail(`${what} does nothing: give it a chord, steps, an echo or an argument that moves something`);
  }
  if (o.dice !== undefined && o.steps === undefined) throw fail(`${what}: the dice move its steps, and it has none`);
  const chord = o.chord === undefined ? undefined : chordOf(o.chord, { tuning, preset, score }, `${what}'s chord`);
  const steps = o.steps === undefined ? undefined : stepsOf(o.steps, `${what}'s steps`);
  const throwsItself = Object.values({ ...steps?.cells, ...steps?.poly?.cells }).some((c) => c.throw !== undefined);
  const echo = o.echo === undefined ? undefined : echoOf(o.echo, throwsItself, `${what}'s echo`);
  const fx = makeArticulation({
    name: o.name ?? fallbackName, scale: scaleOf(preset),
    // An echo is of something struck: with neither chord nor steps, the note itself.
    chord: chord ?? { on: echo !== undefined && steps === undefined },
    steps, echo, dice: o.dice === undefined ? undefined : diceOf(o.dice, `${what}'s dice`),
    args: o.argument === undefined ? undefined
      : argumentOf(o.argument, { plays: chord !== undefined || steps !== undefined || echo !== undefined, echoes: echo !== undefined }, `${what}'s argument`),
  });
  return { letter: o.letter ?? null, fx };
}

/** Does it play notes, or only bend the one it stands beside? */
export const playsNotes = (fx) => fx.chord.on || fx.steps.on;
