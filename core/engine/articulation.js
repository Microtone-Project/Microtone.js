// What an articulation plays, listed — the editor's TWIN of core/engine/c/src/articulation.c
// (item 512, engine spec §5.12): the table's rows, and every strike a held key
// makes. The engine plays from its own; test/node/articulation.test.js holds the two
// together, so a change to one is a change to both.
//
// Pure: an articulation (core/format/articulation-section.js) and a key in, plain lists
// out. A pitch here is what a voice's is: a note word carrying its sixteenths.

import { COLS, DICE_COLS, REST, TIE, ALL, ORDER, OWN, MAX_BEATS, MAX_STEPS, ORDERS, targetByKey } from "../format/articulation-section.js";

const ANCHOR = 0x5000, EPS = 1e-9;
const mod = (a, n) => a - Math.floor(a / n) * n; // the engine's js_mod, to the last bit
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** The song's clock as a player reads it. */
export const DEFAULT_CLOCK = { bpm: 125, speed: 6 };

/** A throw, 0…1: a function of its place. */
export function fxRandom(seed, turn, row, col) {
  let h = 0x9e3779b9;
  for (const x of [seed, turn, row, col]) {
    h = Math.imul(h ^ x, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 2 ** 32;
}

function wander(seed, n, col) {
  const a = fxRandom(seed, n >>> 2, 0xffff, col) * 2 - 1, b = fxRandom(seed, (n >>> 2) + 1, 0xffff, col) * 2 - 1;
  return a + (b - a) * ((n & 3) / 4);
}

export function fxCurve(f, x, g) {
  x = clamp(x, 0, 1);
  switch (f) {
    case 1: return g === 1 || g <= 0 ? x : (g ** x - 1) / (g - 1);
    case 2: return x ** g;
    case 3: { const s = Math.sin(0.5 * Math.PI * x); return (s * s) ** g; }
    default: return x;
  }
}

export const fxBend = (bend, x) => (Math.abs(bend) < 1 ? x : (Math.exp((bend / 40) * x) - 1) / (Math.exp(bend / 40) - 1));

/* ── the scale it was written in ── */

export function degreeOf(scale, note) {
  const period = scale.period / 16, t = scale.degrees, rel = note - ANCHOR;
  let k = Math.floor(rel / period), index = 0, best = Infinity;
  const at = rel - k * period;
  for (let i = 0; i < t.length; i++) { const x = Math.abs(t[i] / 16 - at); if (x < best) { best = x; index = i; } }
  if (period - at < best) { index = 0; k++; }
  return k * t.length + index;
}
export function degreeNote(scale, n) {
  const len = scale.degrees.length, k = Math.floor(n / len);
  return ANCHOR + (k * scale.period) / 16 + scale.degrees[n - k * len] / 16;
}
/** `n` degrees on, the note's own detune staying with it. */
export function shiftNote(scale, note, n) {
  if (n === 0) return note;
  if (scale.degrees.length === 0) return note + n / 16;
  const at = degreeOf(scale, note);
  return note + degreeNote(scale, at + n) - degreeNote(scale, at);
}
const snap = (scale, note) => (scale.degrees.length === 0 ? note : degreeNote(scale, degreeOf(scale, note)));

/** The chord a key plays: its own, else its degree's, else everybody's. */
export function chordFor(fx, key) {
  const { list } = fx.chord, n = fx.scale.degrees.length, at = n > 0 ? mod(degreeOf(fx.scale, key), n) : -1;
  return list.find((c) => c.scope === "note" && Math.abs(c.pitch / 16 - key) < 0.5)
    ?? list.find((c) => c.scope === "degree" && c.degree === at) ?? list.find((c) => c.scope === "every") ?? null;
}

/* ── the argument ── */

const WIDTHS = { AAAA: [4], AAAB: [3, 1], AABB: [2, 2], AABC: [2, 1, 1], ABCD: [1, 1, 1, 1] };

/** An argument's digits as its controls' values, 0…1. */
export function fxDigits(args, arg) {
  let left = 16;
  return WIDTHS[args.alloc].map((w, i) => {
    left -= 4 * w;
    const max = 2 ** (4 * w) - 1, v = ((arg >> left) & max) / max;
    return args.list[i].inverse ? 1 - v : v;
  });
}

/** Where control `m` stands for the value `v` of its digits, 0…1 (turned round
 *  already where it is). */
export function fxReach(m, v) {
  const x = m.end !== m.start ? (v - m.start) / (m.end - m.start) : v >= m.start ? 1 : 0;
  return m.from + (m.to - m.from) * fxCurve(m.f, x, m.g);
}
/** How much of it has worn off, 0…1, `age` ticks after the command. */
export const fxFaded = (m, age) => (m.over > 0 ? fxCurve(m.df, (Math.max(0, age) - m.hold) / m.over, m.dg) : 0);

/** `base` as the argument leaves it, `age` ticks after the command. */
export function fxMoved(fx, arg, key, base, age = 0) {
  if (arg === null || arg === undefined) return base;
  const { id } = targetByKey(key), v = fxDigits(fx.args, arg);
  let out = base;
  v.forEach((x, i) => {
    const m = fx.args.list[i];
    if (m.target !== id) return;
    out = base + (fxReach(m, x) - base) * (1 - fxFaded(m, age));
  });
  return out;
}

/* ── the phrase ── */

const VOL = { flat: () => 0, rise: (x) => 1 - x, fall: (x) => x, alt: (x, i) => i % 2 };
const PAN = {
  flat: () => 0, alt: (x, i) => (i % 2 ? 1 : -1), rise: (x) => 2 * x - 1, sweep: (x) => 1 - Math.abs(4 * mod(x + 0.25, 1) - 2),
};
const LIMITS = { vol: [0, 255], pan: [0, 255], gate: [1, 100], late: [-90, 95] };

/** Is beat `i` of a layer struck: as it was marked, else an even spread. */
export const struck = (l, i) => l.marks[i] ?? mod((i - l.turn) * l.hits, l.beats) < l.hits;

/** A place to ask from: an articulation, the key it is held on, an argument, which
 *  key of its lane this is, and the song's clock. */
export function fxPlay(fx, key, { arg = null, nth = 0, clock = DEFAULT_CLOCK } = {}) {
  const k = (name, base) => fxMoved(fx, arg, name, base), whole = (name, base, lo, hi) => clamp(Math.round(k(name, base)), lo, hi);
  const { scale } = fx, period = scale.period / 16;
  const from = shiftNote(scale, key, whole("degrees", 0, -999, 999)) + whole("octave", 0, -8, 8) * period;
  // The chord, low to high, and the order it was written in.
  const notes = (fx.chord.on ? chordFor(fx, from)?.notes ?? [] : []).filter((n) => n.on).map((n) => {
    let u = (n.mode === "key" ? shiftNote(scale, from, n.value) - from : n.value / 16) + n.oct * 4096;
    if (fx.chord.keep) u = snap(scale, from + u) - snap(scale, from);
    return { u, vol: n.vol };
  });
  if (notes.length === 0) notes.push({ u: 0, vol: 255 });
  const low = notes.slice().sort((a, b) => a.u - b.u);
  for (let i = whole("inversion", 0, 0, 6); i > 0; i--) {
    const n = low.shift();
    n.u += 4096;
    const at = low.findIndex((x) => x.u > n.u);
    low.splice(at < 0 ? low.length : at, 0, n);
  }
  return { fx, key, from, period, arg, nth, clock, k, whole, notes: low, listed: notes.map((n) => low.indexOf(n)) };
}

const orderOf = (P) => ORDERS[P.whole("order", ORDERS.indexOf(P.fx.steps.order), 0, ORDERS.length - 1)];

function orderList(P, turn) {
  const n = P.notes.length, octaves = P.whole("octaves", P.fx.steps.octaves, 1, 4), order = orderOf(P);
  if (order === "all") return Array.from({ length: octaves }, (_, o) => [ALL, o]);
  if (order === "held") return Array.from({ length: 8 }, () => [ALL, 0]);
  const up = Array.from({ length: n * octaves }, (_, i) => [order === "listed" ? P.listed[i % n] : i % n, Math.floor(i / n)]);
  if (order === "down") return up.reverse();
  if (order === "updown") return [...up, ...up.slice(1, -1).reverse()];
  if (order === "random") {
    for (let i = up.length - 1; i > 0; i--) {
      const j = Math.floor(fxRandom(P.fx.dice.seed, turn, i, 16) * (i + 1));
      [up[i], up[j]] = [up[j], up[i]];
    }
  }
  return up;
}

/** The rows of the cycle, in time: {line, i, own, shared, n}. */
function layout(P) {
  const s = P.fx.steps, q = s.poly, hits = [];
  if (!q.on) {
    let last = 0;
    for (const [i, c] of Object.entries(s.cells)) if (c && COLS.some((k) => c[k] !== undefined)) last = Math.max(last, +i + 1);
    const len = Math.min(s.len || Math.max(orderList(P, 0).length, last), MAX_STEPS);
    for (let i = 0; i < len; i++) hits.push({ line: 0, i });
  } else {
    q.layers.forEach((l, line) => { if (l.on) for (let i = 0; i < Math.min(l.beats, MAX_BEATS); i++) if (struck(l, i)) hits.push({ line, i }); });
    hits.sort((a, b) => a.i * q.layers[b.line].beats - b.i * q.layers[a.line].beats || a.line - b.line);
  }
  const own = {};
  let shared = 0;
  hits.forEach((h, n) => {
    h.n = n;
    h.own = own[h.line] = (own[h.line] ?? -1) + 1;
    h.shared = q.on && q.layers[h.line].plays === ORDER ? shared++ : 0;
  });
  return hits;
}

const ticksOf = (unit, t, clock) => (unit === "rows" ? t * clock.speed : unit === "ticks" ? t : (t / 1000) * (clock.bpm / 2.5));

/** How long a cycle lasts, in ticks. */
function cycleTicks(P, rows) {
  const s = P.fx.steps, c = s.poly.on ? s.poly : s.even;
  const t = ticksOf(c.unit, (c.num / c.den) * (s.poly.on ? 1 : rows), P.clock);
  return Math.max(t / clamp(P.k("speed", 100) / 100, 0.01, 100), 0.25 * Math.max(rows, 1));
}

/**
 * The table on its `loop`th time round: what the knobs say, moved by the dice,
 * under what is typed. A typed cell is exact: no knob and no throw moves it, and
 * a note typed in is not thrown out unless its chance is typed too.
 *
 * Rows of {id, line, beat, ms, drift, knob, typed, out, …the columns}: `id` is
 * what a typed cell is kept under, `beat` where the row stands and `ms` how long
 * its own step is, as parts of the cycle. A held step's vol and pan are null
 * where they leave the note as it is. `ticks`: how long the cycle lasts.
 */
export function fxPhrase(P, loop = 0) {
  const { fx, notes } = P, s = fx.steps, D = fx.dice, q = s.poly, hits = P.hits ??= layout(P), count = hits.length;
  const turn = D.on && D.again ? (Math.imul(P.nth, 65536) + loop) >>> 0 : 0;
  const list = orderList(P, turn), held = orderOf(P) === "held", bend = clamp(P.k("bend", s.bend), -100, 100);
  const amount = D.on ? Math.max(0, P.k("dice", 100)) / 100 : 0;
  const depth = clamp(P.k("volDepth", s.volDepth), 0, 100) / 100, width = clamp(P.k("panWidth", s.panWidth), 0, 100) * 1.27;
  const rows = hits.map((h) => {
    const l = q.on ? q.layers[h.line] : null, beats = l ? l.beats : count, x = h.i / beats;
    const id = l ? `${h.line}.${h.i}` : String(h.i), rid = l ? h.line * 32 + h.i : h.i, typed = (l ? q.cells : s.cells)[id] ?? {};
    const beat = fxBend(bend, x), knob = {};
    if (!l || l.plays === ORDER || l.plays === OWN) {
      const at = !l ? h.i : l.plays === ORDER ? h.shared : h.own;
      knob.note = held && (loop > 0 || at > 0) ? TIE : list[at % list.length][0];
      knob.oct = (l ? l.oct : 0) + list[at % list.length][1];
    } else { knob.note = l.plays; knob.oct = l.oct; }
    const note = typed.note ?? knob.note, tie = note === TIE;
    // A chord note typed in is at its own octave unless that is typed too.
    if (typed.note !== undefined) knob.oct = 0;
    knob.deg = 0; knob.cents = 0;
    knob.gate = clamp(P.k("gate", s.gate), 1, 100);
    knob.chance = D.on && typed.note === undefined ? clamp(P.k("chance", D.chance), 0, 100) : 100;
    knob.throw = fx.echo.on ? clamp(P.k("throw", fx.echo.level), 0, 100) : 0;
    knob.vol = (l ? l.vol : 255) * (1 - depth * VOL[s.volShape](x, h.i));
    knob.pan = (l ? l.pan : 128) + width * PAN[s.panShape](x, h.i);
    const swing = clamp(P.k("swing", (l ? l.swing : s.even.swing) * 100), 0, 99) / 50 - 1;
    // Swing belongs to the beat: an odd phrase swings the other way next time.
    knob.late = l ? (h.i % 2 ? swing * 100 : 0) + l.late : (loop * count + h.i) % 2 ? swing * 100 : 0;
    if (amount > 0) DICE_COLS.forEach((c, i) => {
      const by = D.by[c] * amount;
      if (by === 0) return;
      const v = D.wander ? wander(D.seed, (Math.imul(turn, count) + h.n) >>> 0, i) : fxRandom(D.seed, turn, rid, i) * 2 - 1;
      if (i < 3) { if (c !== "note" || note >= 0) knob[c] += c === "note" && typed.note !== undefined ? 0 : Math.round(v * (by + 0.499)); return; }
      knob[c] += v * by;
      // Off the end of its scale it comes back in.
      const lim = LIMITS[c];
      if (lim && knob[c] > lim[1]) knob[c] = 2 * lim[1] - knob[c]; else if (lim && knob[c] < lim[0]) knob[c] = 2 * lim[0] - knob[c];
    });
    if (amount > 0 && D.by.note !== 0 && typed.note === undefined && note >= 0) { // off the chord's end: the same notes an octave on
      const k = Math.floor(knob.note / notes.length);
      knob.oct += k; knob.note -= k * notes.length;
    }
    knob.vol = clamp(Math.round(knob.vol), 0, 255); knob.pan = clamp(Math.round(knob.pan), 0, 255);
    knob.gate = clamp(knob.gate, 1, 100); knob.late = clamp(knob.late, -90, 95);
    if (tie && s.volShape === "flat" && !(amount > 0 && D.by.vol)) knob.vol = null;
    if (tie && s.panShape === "flat" && !(amount > 0 && D.by.pan)) knob.pan = null;
    const r = { id, line: h.line, i: h.i, beat, ms: fxBend(bend, (h.i + 1) / beats) - beat, drift: l ? l.drift / 100 / l.beats : 0, knob, typed, ...knob, ...typed };
    r.out = D.on && r.chance < 100 && fxRandom(D.seed, turn, rid, 40) * 100 >= r.chance;
    return r;
  });
  return { rows, ticks: s.on ? cycleTicks(P, count) : 0 };
}

/** The notes a row strikes, low to high: [{note, vol 0…1, i}], `i` its place in
 *  a strum. One beyond the range of pitches is not struck. */
export function fxStepNotes(P, r) {
  if (r.out || r.note === REST || r.note === TIE) return [];
  const n = P.notes.length, ks = r.note === ALL ? P.notes.map((_, i) => i) : [r.note];
  return ks.map((k, i) => {
    const o = Math.floor(k / n), m = P.notes[k - o * n];
    const v = shiftNote(P.fx.scale, P.from + m.u + (o + r.oct) * P.period, r.deg) + (r.cents * 4096) / 1200;
    return { note: v, vol: ((r.vol / 255) * m.vol) / 255, i };
  }).filter((x) => x.note >= 0x20 && x.note <= 0xffff);
}

/**
 * What a held key does from tick `from` up to tick `until`, both from its strike:
 *   {kind: "row", t, row, loop}                   a row of the table begins
 *   {kind: "note", t, dur, note, vol, pan, line}  a strike; dur Infinity: until told
 *   {kind: "set", t, vol, pan, line}              a held step's volume and pan (null: left)
 *   {kind: "end", t, line}                        what the line still holds stops
 *   {kind: "echo", t, dur, note, vol, pan}        a note thrown ahead
 * Times and lengths are in ticks, volumes 0…1, pans 0…255.
 */
export function fxSchedule(P, until, from = 0) {
  const { fx } = P, s = fx.steps, out = [], strum = fx.chord.on ? P.whole("strum", fx.chord.strum, 0, 255) : 0;
  const emit = (e) => { if (e.t >= from && e.t < until) out.push(e); };
  const E = fx.echo, repeats = P.whole("repeats", E.repeats, 0, 32), fall = clamp(P.k("fall", E.fall), 0, 100) / 100;
  const step = (P.k("echoPitch", E.pitch) * 4096) / 1200, delay = Math.max(ticksOf(E.unit, E.num / E.den, P.clock), 0.25);
  // `over`: when the line's next row takes it over, a strum still under way with it.
  const strike = (t, dur, notes, r, line, row, over = Infinity) => notes.forEach(({ note, vol, i }) => {
    const at = t + i * strum;
    // A strummed note is struck with a sixteenth of a tick to sound in, or not at all.
    if (i * strum === 0 || (dur - i * strum > 0.0625 && at < over - EPS)) emit({ kind: "note", t: at, dur: dur - i * strum, note, vol, pan: r.pan, line, row });
    if (!E.on) return;
    for (let k = 1, level = r.throw / 100; k <= repeats && level * vol >= 1 / 512; k++, level *= fall) {
      const to = note + step * k;
      if (to >= 0x20 && to <= 0xffff) emit({ kind: "echo", t: at + delay * k, dur: Math.min(dur, delay), note: to, vol: vol * level, pan: E.pingpong ? (k % 2 ? 32 : 224) : r.pan });
    }
  });
  if (!s.on) {
    const r = { note: ALL, oct: 0, deg: 0, cents: 0, vol: 255, pan: 128, throw: E.on ? clamp(P.k("throw", E.level), 0, 100) : 0, out: false };
    strike(0, Infinity, fxStepNotes(P, r), r, 0, 0);
    return out.sort((a, b) => a.t - b.t);
  }
  const first = fxPhrase(P), whole = first.ticks;
  if (first.rows.length === 0) return out;
  // An echo reaches as far back as its last repeat.
  const back = E.on ? repeats * delay + 256 * strum : 256 * strum;
  const slow = Math.max(0, ...first.rows.map((r) => r.drift)), quick = Math.min(0, ...first.rows.map((r) => r.drift));
  const lo = s.loop ? Math.max(0, Math.floor((from - back) / (whole * (1 + slow))) - 3) : 0;
  const hi = s.loop ? Math.ceil(until / (whole * (1 + quick))) + 2 : 0;
  const lines = new Map(), toTick = (t) => (s.toTicks ? Math.floor(t + 0.5 + EPS * whole) : t); // (half-way: the later)
  for (let loop = lo; loop <= hi; loop++) {
    fxPhrase(P, loop).rows.forEach((r, row) => {
      const at = Math.max(0, (loop * (1 + r.drift) + r.beat + (r.ms * r.late) / 100) * whole);
      if (!lines.has(r.line)) lines.set(r.line, []);
      lines.get(r.line).push({ ...r, at, t: toTick(at), row, loop });
    });
  }
  for (const [n, line] of lines) {
    line.sort((a, b) => a.at - b.at); // an early step may come before the one before it
    let holding = lo > 0; // (a hold older than what was laid out here is taken as sounding)
    line.forEach((r, i) => {
      emit({ kind: "row", t: r.t, row: r.row, loop: r.loop, line: n });
      const tied = i > 0 && line[i - 1].note === TIE && !line[i - 1].out;
      if (r.note === TIE && !r.out) { if (holding && (r.vol !== null || r.pan !== null)) emit({ kind: "set", t: r.t, vol: r.vol === null ? null : r.vol / 255, pan: r.pan, line: n }); return; }
      holding = r.note !== REST && !r.out;
      if (tied) emit({ kind: "end", t: r.t, line: n });
      const notes = fxStepNotes(P, r);
      if (r.note === REST || r.out) return;
      let j = i;
      while (j + 1 < line.length && line[j + 1].note === TIE && !line[j + 1].out) j++;
      const open = s.loop && j > i && j + 1 >= line.length; // held past all that can be seen
      let end = open ? Infinity : toTick(line[j].at + (line[j].ms * whole * r.gate) / 100);
      if (s.toTicks && end <= r.t) end = r.t + 1;
      const over = strum === 0 ? Infinity : Math.min(...line.slice(i + 1).filter((x) => x.note !== TIE || x.out).map((x) => x.t));
      if (end > r.t) strike(r.t, end - r.t, notes, r, n, r.row, over);
    });
  }
  const rank = { row: 0, end: 1, note: 2, set: 3, echo: 4 };
  return out.sort((a, b) => a.t - b.t || rank[a.kind] - rank[b.kind]);
}
