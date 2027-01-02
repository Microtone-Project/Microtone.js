// `PEfc` — the project's ARTICULATIONS (item 512, TAUD_FILE_FORMAT.md §9.26, engine
// spec §5.12): what the commands a … z do. An articulation plays the note it stands
// beside — as a chord, as steps, as both — and its argument's digits move what
// it names.
//
// Entries stand one after another, each opening with its whole size, and an
// entry is a header and named blocks (BLOCKS below, laid out in §9.26), each with
// its size and a bit that says whether a reader may pass over it unknown. So a
// new kind of effect is a new block. What this build cannot read is null, and
// its bytes are kept (doc/articulations.js articulationsWith); a block it may pass over
// is kept in the articulation itself, as `extra`.
//
// An articulation here is a plain object, everything said:
//
//   symbol "a"…"z", name
//   chord  {on, keep, strum, list: [{scope: "every"|"degree"|"note", degree, pitch,
//          notes: [{on, mode, step, num, den, value, oct, vol}]}]}
//   steps  {on, loop, toTicks, order, octaves, len, gate, bend, volShape, volDepth,
//          panShape, panWidth, even: {unit, num, den, swing}, cells: {step: {col: value}},
//          poly: {on, unit, num, den, layers: [...], cells: {"layer.beat": {…}}}}
//   dice   {on, wander, again, seed, chance, by: {note, oct, deg, cents, vol, pan, gate, late}}
//   echo   {on, level, repeats, fall, pitch, pingpong, unit, num, den}
//   args   {alloc, list: [{target, inverse, start, end, from, to, f, g, hold, over, df, dg}] × 4}
//          `start`…`end`: the digits, 0…1, between which it goes `from`…`to` along the
//          curve f, g; then it holds, and wears off over so many ticks (0: never)
//          along df, dg
//          `target` is a number of TARGETS, plus 65536 × which one of its kind
//   scale  {period, degrees}   in 65536-TET steps: the notation it was written in
//   extra  [bytes]   whole blocks of a later version, written back as they came
//
// Pitches are 65536-TET steps throughout. A cell's columns are COLS; one that is
// not there is the knobs' to write.

export const PEFC_FOURCC = "PEfc";
export const FX_VERSION = 1;
const HEAD = 8; // an entry's header, and a block's: its name and its size
export const MAX_ARTICULATIONS = 26, MAX_LAYERS = 6, MAX_NOTES = 6, MAX_BEATS = 32, MAX_STEPS = 64;

/** A table's columns, in the order of a cell's bits and of the dice. */
export const COLS = ["note", "oct", "deg", "cents", "vol", "pan", "gate", "late", "chance", "throw"];
/** The columns the dice can move: the first eight. */
export const DICE_COLS = COLS.slice(0, 8);

/** A Note that is no note of the chord. ORDER and OWN are a layer's alone. */
export const REST = -1, TIE = -2, ALL = -3, ORDER = -4, OWN = -5;
const noteByte = (n) => (n >= 0 ? Math.min(n, 0xef) : { [ALL]: 0xff, [TIE]: 0xfe, [REST]: 0xfd, [ORDER]: 0xfc, [OWN]: 0xfb }[n]);
const byteNote = (b) => ({ 0xff: ALL, 0xfe: TIE, 0xfd: REST, 0xfc: ORDER, 0xfb: OWN }[b] ?? b);

export const ORDERS = ["up", "down", "updown", "listed", "random", "all", "held"];
export const UNITS = ["rows", "ticks", "ms"];
export const VOL_SHAPES = ["flat", "rise", "fall", "alt"];
export const PAN_SHAPES = ["flat", "alt", "rise", "sweep"];
export const SCOPES = ["every", "degree", "note"];
/** How a chord's note was said; what counts is its value. */
export const NOTE_MODES = ["ji", "key", "ratio", "units"];
/** How an argument's four digits are shared out among A B C D. */
export const ALLOCATIONS = ["AAAA", "AAAB", "AABB", "AABC", "ABCD"];
export const CURVES = ["straight", "exponential", "power", "s"];

/** What a control can move: its number in the file, what its value counts, and
 *  the least and the most that make sense of it. The first five move the whole
 *  note as it sounds; the others are knobs of the player. */
export const TARGETS = [
  { id: 0, key: "none", unit: "", lo: 0, hi: 0 },
  { id: 1, key: "pitch", unit: "cents", lo: -9600, hi: 9600 },
  { id: 2, key: "volume", unit: "%", lo: 0, hi: 400 },
  { id: 3, key: "pan", unit: "", lo: -128, hi: 128 },
  { id: 4, key: "cutoff", unit: "cents", lo: -13500, hi: 13500 },
  { id: 5, key: "resonance", unit: "cB", lo: -960, hi: 960 },
  { id: 8, key: "degrees", unit: "degrees", lo: -999, hi: 999, player: true },
  { id: 9, key: "octave", unit: "periods", lo: -8, hi: 8, player: true },
  { id: 10, key: "inversion", unit: "", lo: 0, hi: 6, player: true },
  { id: 11, key: "strum", unit: "ticks", lo: 0, hi: 255, player: true },
  { id: 16, key: "order", unit: "", lo: 0, hi: 6, player: true },
  { id: 17, key: "octaves", unit: "", lo: 1, hi: 4, player: true },
  { id: 18, key: "speed", unit: "%", lo: 1, hi: 1600, player: true },
  { id: 19, key: "gate", unit: "%", lo: 1, hi: 100, player: true },
  { id: 20, key: "swing", unit: "%", lo: 0, hi: 99, player: true },
  { id: 21, key: "bend", unit: "", lo: -100, hi: 100, player: true },
  { id: 22, key: "volDepth", unit: "%", lo: 0, hi: 100, player: true },
  { id: 23, key: "panWidth", unit: "%", lo: 0, hi: 100, player: true },
  { id: 24, key: "dice", unit: "%", lo: 0, hi: 400, player: true },
  { id: 25, key: "chance", unit: "%", lo: 0, hi: 100, player: true },
  { id: 28, key: "throw", unit: "%", lo: 0, hi: 100, player: true },
  { id: 29, key: "repeats", unit: "", lo: 0, hi: 32, player: true },
  { id: 30, key: "fall", unit: "%", lo: 0, hi: 100, player: true },
  { id: 31, key: "echoPitch", unit: "cents", lo: -1200, hi: 1200, player: true },
];
export const targetById = (id) => TARGETS.find((x) => x.id === id) ?? null;
export const targetByKey = (key) => TARGETS.find((x) => x.key === key) ?? null;

const SWING_ONE = 65536;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const int = (v, lo, hi) => clamp(Math.round(Number(v) || 0), lo, hi);
const fix = (v) => int(v * 65536, -0x80000000, 0x7fffffff);

/** A chord's note, everything said. `value`: 65536-TET steps from the key, or in
 *  the mode "key" degrees. */
export const makeFxNote = (o = {}) => ({ on: false, mode: "ji", num: 1, den: 1, value: 0, oct: 0, vol: 255, ...o });
export const makeLayer = (o = {}) => ({
  on: true, beats: 4, hits: o.beats ?? 4, turn: 0, plays: 0, oct: 0, vol: 255, pan: 128, swing: 0.5, late: 0, drift: 0, marks: {}, ...o,
});
export const makeArg = (o = {}) => ({ target: 0, inverse: false, start: 0, end: 1, from: 0, to: 0, f: 0, g: 1, hold: 0, over: 0, df: 0, dg: 1, ...o });

/** An articulation that does nothing yet: a chord of the key alone, no steps. */
export function makeArticulation(o = {}) {
  const steps = o.steps ?? {};
  return {
    symbol: "a", name: "", ...o,
    chord: { on: false, keep: true, strum: 0, list: [{ scope: "every", degree: 0, pitch: 0, notes: [makeFxNote({ on: true })] }], ...o.chord },
    steps: {
      on: false, loop: true, toTicks: false, order: "up", octaves: 1, len: 0, gate: 80, bend: 0,
      volShape: "flat", volDepth: 60, panShape: "flat", panWidth: 80, cells: {}, ...steps,
      even: { unit: "rows", num: 1, den: 2, swing: 0.5, ...steps.even },
      poly: { on: false, unit: "rows", num: 8, den: 1, layers: [makeLayer({ beats: 3, plays: 1 }), makeLayer({ beats: 2, plays: 0 })], cells: {}, ...steps.poly },
    },
    dice: {
      on: false, wander: false, again: true, seed: 1, chance: 100, ...o.dice,
      by: { note: 0, oct: 0, deg: 0, cents: 0, vol: 0, pan: 0, gate: 0, late: 0, ...o.dice?.by },
    },
    echo: { on: false, level: 0, repeats: 3, fall: 60, pitch: 0, pingpong: false, unit: "rows", num: 3, den: 1, ...o.echo },
    args: { alloc: "AAAA", ...o.args, list: Array.from({ length: 4 }, (_, i) => makeArg(o.args?.list?.[i])) },
    scale: { period: 65536, degrees: [], ...o.scale },
    extra: o.extra ?? [],
  };
}

/* ── the blocks ──
 *
 * Each is written from an articulation and read into one, by its payload: the four
 * common bytes (a version, 0; bit 0 of the next, "must be understood"; and its
 * own sixteen flags), then what §9.26 lays out. A reader throws where something
 * is not known to it, and a DataView where the bytes run out: either way the
 * entry cannot be read. The engine's own are articulation.c read_…. */

const need = (ok) => { if (!ok) throw new RangeError("an articulation of a later version, or damaged"); };
const pick = (list, i) => { need(i < list.length); return list[i]; };
const index = (list, x) => Math.max(0, list.indexOf(x));
const bits = (...on) => on.reduce((b, x, i) => b | (x ? 1 << i : 0), 0);
const bit = (dv, i) => ((dv.getUint16(2, true) >> i) & 1) !== 0;
const room = (n) => new DataView(new ArrayBuffer(n));

const ROW = 16, LAYER = 20, CONTROL = 40;
const typedRows = (box) => Object.entries(box ?? {}).filter(([, c]) => c && COLS.some((k) => c[k] !== undefined));

function writeRow(dv, o, layer, step, c) {
  let mask = 0;
  COLS.forEach((k, i) => { if (c[k] !== undefined) mask |= 1 << i; });
  dv.setUint8(o, layer); dv.setUint8(o + 1, step); dv.setUint16(o + 2, mask, true);
  dv.setUint8(o + 4, noteByte(c.note ?? 0));
  dv.setInt8(o + 5, int(c.oct, -128, 127)); dv.setInt8(o + 6, int(c.deg, -128, 127));
  dv.setUint8(o + 7, int(c.vol, 0, 255)); dv.setUint8(o + 8, int(c.pan, 0, 255));
  dv.setUint8(o + 9, int(c.gate, 0, 100)); dv.setInt8(o + 10, int(c.late, -90, 95));
  dv.setUint8(o + 11, int(c.chance, 0, 100)); dv.setInt16(o + 12, int(c.cents, -32768, 32767), true);
  dv.setUint8(o + 14, int(c.throw, 0, 100));
}

/** `n` typed rows from `o` → {key: cell}; the first of a place stands. */
function readRows(dv, o, n, layers, beats, keyOf) {
  const box = {};
  for (let i = 0; i < n; i++, o += ROW) {
    const layer = dv.getUint8(o), beat = dv.getUint8(o + 1), mask = dv.getUint16(o + 2, true), note = dv.getUint8(o + 4), c = {};
    need(layer < layers && beat < beats && mask >> COLS.length === 0 && dv.getUint8(o + 15) === 0);
    need((mask & 1) === 0 || note < 0xf0 || note >= 0xfd);
    const at = {
      note: byteNote(note), oct: dv.getInt8(o + 5), deg: dv.getInt8(o + 6), vol: dv.getUint8(o + 7), pan: dv.getUint8(o + 8), gate: clamp(dv.getUint8(o + 9), 1, 100),
      late: dv.getInt8(o + 10), chance: Math.min(dv.getUint8(o + 11), 100), cents: dv.getInt16(o + 12, true), throw: Math.min(dv.getUint8(o + 14), 100),
    };
    COLS.forEach((k, j) => { if ((mask >> j) & 1) c[k] = at[k]; });
    const key = keyOf(layer, beat);
    if (mask !== 0 && !(key in box)) box[key] = c;
  }
  return box;
}

const BLOCKS = {
  name: {
    flags: 0, spare: true, // it sounds the same without
    write({ name }) {
      const text = new TextEncoder().encode(name ?? "").slice(0, 0xffff), dv = room(4 + text.length);
      new Uint8Array(dv.buffer).set(text, 4);
      return dv;
    },
    read(dv, fx) { fx.name = new TextDecoder().decode(new Uint8Array(dv.buffer, dv.byteOffset + 4, dv.byteLength - 4)); },
  },
  scal: {
    flags: 0,
    write({ scale }) {
      const degrees = scale.degrees.slice(0, 0xffff), dv = room(12 + 4 * degrees.length);
      dv.setUint32(4, int(scale.period, 1, 0xffffffff), true); dv.setUint16(8, degrees.length, true);
      degrees.forEach((d, i) => dv.setUint32(12 + 4 * i, d >>> 0, true));
      return dv;
    },
    read(dv, fx) {
      const n = dv.getUint16(8, true);
      need(dv.getUint16(10, true) === 0 && dv.byteLength === 12 + 4 * n);
      fx.scale = { period: dv.getUint32(4, true) || 65536, degrees: Array.from({ length: n }, (_, i) => dv.getUint32(12 + 4 * i, true)) };
    },
  },
  args: {
    flags: 0,
    write({ args }) {
      const said = (m) => { const none = makeArg(); return Object.keys(none).some((k) => m[k] !== none[k]); };
      const list = args.list.slice(0, args.list.findLastIndex(said) + 1), dv = room(8 + CONTROL * list.length);
      dv.setUint8(4, index(ALLOCATIONS, args.alloc)); dv.setUint8(5, list.length);
      list.forEach((m, i) => {
        const o = 8 + CONTROL * i;
        dv.setUint32(o, m.target >>> 0, true); dv.setUint8(o + 4, m.inverse ? 1 : 0); dv.setUint8(o + 5, m.f); dv.setUint8(o + 6, m.df);
        dv.setUint32(o + 8, int(m.g * 65536, 0, 0xffffffff), true);
        [m.start, m.end, m.from, m.to].forEach((v, k) => dv.setInt32(o + 12 + 4 * k, fix(v), true));
        [m.dg, m.hold, m.over].forEach((v, k) => dv.setUint32(o + 28 + 4 * k, int(v * 65536, 0, 0xffffffff), true));
      });
      return dv;
    },
    read(dv, fx) {
      const alloc = pick(ALLOCATIONS, dv.getUint8(4)), n = dv.getUint8(5);
      need(n <= 4 && dv.getUint16(6, true) === 0 && dv.byteLength === 8 + CONTROL * n);
      fx.args = { alloc, list: Array.from({ length: 4 }, (_, i) => {
        if (i >= n) return makeArg();
        const o = 8 + CONTROL * i, turned = dv.getUint8(o + 4), f = dv.getUint8(o + 5), df = dv.getUint8(o + 6);
        need(turned <= 1 && f < CURVES.length && df < CURVES.length && dv.getUint8(o + 7) === 0);
        const signed = (p) => dv.getInt32(o + p, true) / 65536, whole = (p) => dv.getUint32(o + p, true) / 65536;
        return { target: dv.getUint32(o, true), inverse: turned === 1, start: signed(12), end: signed(16), from: signed(20), to: signed(24),
          f, g: whole(8), hold: whole(32), over: whole(36), df, dg: whole(28) };
      }) };
    },
  },
  chrd: {
    flags: 2,
    write({ chord }) {
      const list = chord.list.slice(0, 255), dv = room(8 + list.reduce((n, c) => n + 8 + 12 * Math.min(c.notes.length, MAX_NOTES), 0));
      dv.setUint16(2, bits(chord.on, chord.keep), true);
      dv.setUint8(4, int(chord.strum, 0, 255)); dv.setUint8(5, list.length);
      let o = 8;
      for (const c of list) {
        const notes = c.notes.slice(0, MAX_NOTES);
        dv.setUint8(o, index(SCOPES, c.scope)); dv.setUint8(o + 1, notes.length);
        dv.setUint16(o + 2, int(c.degree, 0, 65535), true); dv.setUint32(o + 4, int(c.pitch, 0, 0xffffffff), true);
        o += 8;
        for (const n of notes) {
          dv.setUint8(o, bits(n.on, n.mode === "key")); dv.setUint8(o + 1, index(NOTE_MODES, n.mode));
          dv.setInt8(o + 2, int(n.oct, -128, 127)); dv.setUint8(o + 3, int(n.vol, 0, 255)); dv.setInt32(o + 4, int(n.value, -0x80000000, 0x7fffffff), true);
          dv.setUint16(o + 8, int(n.num, 0, 65535), true); dv.setUint16(o + 10, int(n.den, 0, 65535), true);
          o += 12;
        }
      }
      return dv;
    },
    read(dv, fx) {
      need(dv.getUint16(6, true) === 0);
      const list = [];
      let o = 8;
      for (let i = dv.getUint8(5); i > 0; i--) {
        const c = { scope: pick(SCOPES, dv.getUint8(o)), degree: dv.getUint16(o + 2, true), pitch: dv.getUint32(o + 4, true), notes: [] }, n = dv.getUint8(o + 1);
        need(n <= MAX_NOTES);
        o += 8;
        for (let k = 0; k < n; k++, o += 12) {
          const how = dv.getUint8(o), mode = pick(NOTE_MODES, dv.getUint8(o + 1));
          need(how <= 3);
          c.notes.push({
            on: (how & 1) !== 0, mode: (how & 2) !== 0 ? "key" : mode === "key" ? "units" : mode, oct: dv.getInt8(o + 2), vol: dv.getUint8(o + 3),
            value: dv.getInt32(o + 4, true), num: dv.getUint16(o + 8, true), den: dv.getUint16(o + 10, true),
          });
        }
        list.push(c);
      }
      need(o === dv.byteLength);
      fx.chord = { on: bit(dv, 0), keep: bit(dv, 1), strum: dv.getUint8(4), list };
    },
  },
  step: {
    flags: 3,
    write({ steps: s }) {
      const rows = typedRows(s.cells).filter(([i]) => +i < MAX_STEPS), dv = room(24 + ROW * rows.length);
      dv.setUint16(2, bits(s.on, s.loop, s.toTicks), true);
      dv.setUint8(4, index(ORDERS, s.order)); dv.setUint8(5, int(s.octaves, 1, 4)); dv.setUint8(6, int(s.len, 0, MAX_STEPS)); dv.setUint8(7, int(s.gate, 1, 100));
      dv.setUint16(8, int(s.even.swing * SWING_ONE, 0, 65535), true);
      dv.setUint16(10, int(s.even.num, 1, 65535), true); dv.setUint16(12, int(s.even.den, 1, 65535), true); dv.setUint8(14, index(UNITS, s.even.unit));
      dv.setInt8(15, int(s.bend, -100, 100));
      dv.setUint8(16, index(VOL_SHAPES, s.volShape)); dv.setUint8(17, int(s.volDepth, 0, 100));
      dv.setUint8(18, index(PAN_SHAPES, s.panShape)); dv.setUint8(19, int(s.panWidth, 0, 100));
      dv.setUint16(20, rows.length, true);
      rows.forEach(([i, c], k) => writeRow(dv, 24 + ROW * k, 0, +i, c));
      return dv;
    },
    read(dv, fx) {
      const n = dv.getUint16(20, true);
      need(dv.getUint16(22, true) === 0 && dv.byteLength === 24 + ROW * n);
      fx.steps = {
        ...fx.steps,
        on: bit(dv, 0), loop: bit(dv, 1), toTicks: bit(dv, 2), order: pick(ORDERS, dv.getUint8(4)), octaves: clamp(dv.getUint8(5), 1, 4),
        len: Math.min(dv.getUint8(6), MAX_STEPS), gate: clamp(dv.getUint8(7), 1, 100), bend: clamp(dv.getInt8(15), -100, 100),
        volShape: pick(VOL_SHAPES, dv.getUint8(16)), volDepth: Math.min(dv.getUint8(17), 100),
        panShape: pick(PAN_SHAPES, dv.getUint8(18)), panWidth: Math.min(dv.getUint8(19), 100),
        even: { unit: pick(UNITS, dv.getUint8(14)), num: dv.getUint16(10, true) || 1, den: dv.getUint16(12, true) || 1, swing: dv.getUint16(8, true) / SWING_ONE },
        cells: readRows(dv, 24, n, 1, MAX_STEPS, (_, i) => String(i)),
      };
    },
  },
  poly: {
    flags: 1,
    write({ steps: { poly: q } }) {
      const layers = q.layers.slice(0, MAX_LAYERS);
      const rows = typedRows(q.cells).map(([k, c]) => [...k.split(".").map(Number), c]).filter(([l, i]) => l < MAX_LAYERS && i < MAX_BEATS);
      const dv = room(12 + LAYER * layers.length + ROW * rows.length);
      dv.setUint16(2, bits(q.on), true);
      dv.setUint8(4, index(UNITS, q.unit)); dv.setUint8(5, layers.length);
      dv.setUint16(6, int(q.num, 1, 65535), true); dv.setUint16(8, int(q.den, 1, 65535), true); dv.setUint16(10, rows.length, true);
      layers.forEach((l, k) => {
        const o = 12 + LAYER * k;
        let marked = 0, marks = 0;
        for (const [i, v] of Object.entries(l.marks ?? {})) if (+i < MAX_BEATS) { marked |= 1 << i; if (v) marks |= 1 << i; }
        dv.setUint8(o, l.on ? 1 : 0); dv.setUint8(o + 1, int(l.beats, 1, MAX_BEATS)); dv.setUint8(o + 2, int(l.hits, 0, MAX_BEATS)); dv.setUint8(o + 3, int(l.turn, 0, 255));
        dv.setUint8(o + 4, noteByte(l.plays)); dv.setInt8(o + 5, int(l.oct, -128, 127)); dv.setUint8(o + 6, int(l.vol, 0, 255)); dv.setUint8(o + 7, int(l.pan, 0, 255));
        dv.setUint16(o + 8, int(l.swing * SWING_ONE, 0, 65535), true); dv.setInt8(o + 10, int(l.late, -90, 95)); dv.setInt8(o + 11, int(l.drift, -100, 100));
        dv.setUint32(o + 12, marked >>> 0, true); dv.setUint32(o + 16, marks >>> 0, true);
      });
      rows.forEach(([l, i, c], k) => writeRow(dv, 12 + LAYER * layers.length + ROW * k, l, i, c));
      return dv;
    },
    read(dv, fx) {
      const n = dv.getUint8(5), t = dv.getUint16(10, true);
      need(n <= MAX_LAYERS && dv.byteLength === 12 + LAYER * n + ROW * t);
      const layers = Array.from({ length: n }, (_, k) => {
        const o = 12 + LAYER * k, on = dv.getUint8(o), plays = dv.getUint8(o + 4), beats = clamp(dv.getUint8(o + 1), 1, MAX_BEATS);
        need(on <= 1 && (plays < 0xf0 || plays >= 0xfb));
        const marked = dv.getUint32(o + 12, true), marks = dv.getUint32(o + 16, true), m = {};
        for (let i = 0; i < MAX_BEATS; i++) if ((marked >>> i) & 1) m[i] = ((marks >>> i) & 1) !== 0;
        return {
          on: on === 1, beats, hits: Math.min(dv.getUint8(o + 2), beats), turn: dv.getUint8(o + 3), plays: byteNote(plays), oct: dv.getInt8(o + 5),
          vol: dv.getUint8(o + 6), pan: dv.getUint8(o + 7), swing: dv.getUint16(o + 8, true) / SWING_ONE, late: dv.getInt8(o + 10), drift: dv.getInt8(o + 11), marks: m,
        };
      });
      fx.steps.poly = {
        on: bit(dv, 0), unit: pick(UNITS, dv.getUint8(4)), num: dv.getUint16(6, true) || 1, den: dv.getUint16(8, true) || 1, layers,
        cells: readRows(dv, 12 + LAYER * n, t, MAX_LAYERS, MAX_BEATS, (l, i) => `${l}.${i}`),
      };
    },
  },
  dice: {
    flags: 3,
    write({ dice }) {
      const dv = room(28);
      dv.setUint16(2, bits(dice.on, dice.wander, dice.again), true);
      dv.setUint8(4, int(dice.chance, 0, 100)); dv.setUint32(8, dice.seed >>> 0, true);
      DICE_COLS.forEach((k, i) => dv.setUint16(12 + 2 * i, int(dice.by[k], 0, 65535), true));
      return dv;
    },
    read(dv, fx) {
      need(dv.byteLength === 28 && dv.getUint8(5) === 0 && dv.getUint16(6, true) === 0);
      fx.dice = {
        on: bit(dv, 0), wander: bit(dv, 1), again: bit(dv, 2), seed: dv.getUint32(8, true), chance: Math.min(dv.getUint8(4), 100),
        by: Object.fromEntries(DICE_COLS.map((k, i) => [k, dv.getUint16(12 + 2 * i, true)])),
      };
    },
  },
  echo: {
    flags: 2,
    write({ echo }) {
      const dv = room(16);
      dv.setUint16(2, bits(echo.on, echo.pingpong), true);
      dv.setUint8(4, int(echo.level, 0, 100)); dv.setUint8(5, int(echo.repeats, 0, 32)); dv.setUint8(6, int(echo.fall, 0, 100)); dv.setUint8(7, index(UNITS, echo.unit));
      dv.setUint16(8, int(echo.num, 1, 65535), true); dv.setUint16(10, int(echo.den, 1, 65535), true); dv.setInt16(12, int(echo.pitch, -32768, 32767), true);
      return dv;
    },
    read(dv, fx) {
      need(dv.byteLength === 16 && dv.getUint16(14, true) === 0);
      fx.echo = {
        on: bit(dv, 0), level: Math.min(dv.getUint8(4), 100), repeats: Math.min(dv.getUint8(5), 32), fall: Math.min(dv.getUint8(6), 100), pitch: dv.getInt16(12, true),
        pingpong: bit(dv, 1), unit: pick(UNITS, dv.getUint8(7)), num: dv.getUint16(8, true) || 1, den: dv.getUint16(10, true) || 1,
      };
    },
  },
};

/** Bytes laid end to end. */
export function joined(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** A block whole: its name, its size, its payload. */
function blockBytes(name, fx) {
  const dv = BLOCKS[name].write(fx), head = room(HEAD);
  [...name].forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
  head.setUint32(4, dv.byteLength, true);
  dv.setUint8(1, BLOCKS[name].spare ? 0 : 1);
  return joined([new Uint8Array(head.buffer), new Uint8Array(dv.buffer)]);
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const nameOf = (b) => String.fromCharCode(...b.subarray(0, 4));

/** One articulation → its entry. A block that says what a new articulation would is left
 *  out: everything a new one has is switched off. */
let untouched = null;
export function buildArticulation(fx) {
  untouched ??= Object.fromEntries(Object.keys(BLOCKS).map((k) => [k, blockBytes(k, makeArticulation())]));
  const own = Object.keys(BLOCKS).map((k) => [k, blockBytes(k, fx)]).filter(([k, b]) => !same(b, untouched[k]));
  const extra = (fx.extra ?? []).filter((b) => !own.some(([k]) => k === nameOf(b)));
  const out = joined([new Uint8Array(HEAD), ...own.map(([, b]) => b), ...extra]), dv = new DataView(out.buffer);
  dv.setUint32(0, out.length, true);
  dv.setUint8(4, FX_VERSION); dv.setUint8(5, fx.symbol.charCodeAt(0));
  return out;
}

/** An entry's bytes → the articulation, or null for what cannot be read. */
export function parseArticulation(b) {
  if (!b || b.length < HEAD || b[4] !== FX_VERSION || b[6] !== 0 || b[7] !== 0) return null;
  const all = new DataView(b.buffer, b.byteOffset, b.byteLength), fx = makeArticulation({ symbol: String.fromCharCode(b[5]) }), seen = new Set();
  try {
    for (let o = HEAD, n; o < b.length; o += HEAD + n) {
      n = all.getUint32(o + 4, true);
      need(n >= 4 && n <= b.length - o - HEAD);
      const name = nameOf(b.subarray(o, o + 4)), at = Object.hasOwn(BLOCKS, name) ? BLOCKS[name] : null;
      const dv = new DataView(b.buffer, b.byteOffset + o + HEAD, n), common = dv.getUint8(1);
      need(!at || !seen.has(name));
      seen.add(name);
      if (!at || dv.getUint8(0) !== 0) { // not known: may it be passed over?
        need((common & 1) === 0);
        fx.extra.push(b.slice(o, o + HEAD + n));
        continue;
      }
      need(common <= 1 && dv.getUint16(2, true) >> at.flags === 0);
      at.read(dv, fx);
    }
  } catch (err) {
    if (err instanceof RangeError) return null;
    throw err;
  }
  return fx;
}

/** The payload cut at its entries: [{symbol, bytes}], every one of them, one this
 *  build cannot read included (it is written back as it came). */
export function splitArticulations(payload) {
  const out = [];
  if (!payload) return out;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let o = 0; o + HEAD <= payload.length;) {
    const size = dv.getUint32(o, true);
    if (size < HEAD || size > payload.length - o) break;
    out.push({ symbol: String.fromCharCode(payload[o + 5]), bytes: payload.subarray(o, o + size) });
    o += size;
  }
  return out;
}

/** The payload → Map(symbol → articulation), by letter; the first of a letter stands. */
export function parseArticulationSection(payload) {
  const map = new Map();
  for (const { symbol, bytes } of splitArticulations(payload)) {
    if (symbol < "a" || symbol > "z" || map.has(symbol)) continue;
    const fx = parseArticulation(bytes);
    if (fx) map.set(symbol, fx);
  }
  return new Map([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Articulations → the payload, or null for none. */
export function buildArticulationSection(articulations) {
  const parts = [...articulations].map(buildArticulation);
  return parts.length === 0 ? null : joined(parts);
}
