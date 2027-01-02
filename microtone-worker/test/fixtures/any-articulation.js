// Random articulations (item 512): everything one can hold, anyhow, for the tests
// that hold two readings of them to each other — the engine and the editor's
// twin (articulation.test.js), a Motif program and the articulation it was written from
// (motif-articulations.test.js).

import * as S from "../../core/format/articulation-section.js";

export const equal = (n, period = 65536) => ({ period, degrees: Array.from({ length: n }, (_, i) => Math.round((i * period) / n)) });
export const SCALES = [equal(12), equal(31), equal(5), equal(13, 103872), { period: 65536, degrees: [0, 7000, 11136, 18000, 27200, 38336, 49000, 60000] }, { period: 65536, degrees: [] }];

export function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** An articulation with everything in it anyhow. `fades`: controls that decay too. */
export function anyArticulation(r, symbol = "a", { fades = false } = {}) {
  const n = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)), one = (a) => a[n(0, a.length - 1)], yes = (p = 0.5) => r() < p;
  const note = () => {
    const mode = one(S.NOTE_MODES);
    return S.makeFxNote({ on: yes(0.8), mode, value: mode === "key" ? n(-12, 20) : n(-40000, 90000), oct: n(-1, 1), vol: n(40, 255), num: n(1, 16), den: n(1, 16) });
  };
  const chord = (scope) => ({ scope, degree: n(0, 12), pitch: scope === "note" ? 0x50000 : 0, notes: Array.from({ length: n(1, 6) }, note) });
  const cell = () => {
    const c = {}, put = (k, v) => { if (yes(0.4)) c[k] = v; };
    put("note", one([0, 1, 2, 3, 7, S.REST, S.TIE, S.TIE, S.ALL])); put("oct", n(-2, 2)); put("deg", n(-9, 9)); put("cents", n(-99, 99));
    put("vol", n(0, 255)); put("pan", n(0, 255)); put("gate", n(1, 100)); put("late", n(-60, 90)); put("chance", n(0, 100)); put("throw", n(0, 100));
    return c;
  };
  const len = n(0, 12), cells = {}, layers = Array.from({ length: n(1, 4) }, () => {
    const beats = n(1, 9), marks = {};
    if (yes(0.3)) marks[n(0, beats - 1)] = yes();
    return S.makeLayer({
      on: yes(0.9), beats, hits: n(0, beats), turn: n(0, 9), plays: one([0, 1, 2, 5, S.ALL, S.ORDER, S.ORDER, S.OWN]), oct: n(-1, 1),
      vol: n(100, 255), pan: n(0, 255), swing: one([0.5, 0.6, Math.fround(0.75)]), late: n(-40, 60), drift: one([0, 0, 6, -11, 33]), marks,
    });
  });
  for (let i = 0; i < n(0, 5); i++) cells[n(0, 11)] = cell();
  const typed = {};
  layers.forEach((l, i) => { if (yes(0.4)) typed[`${i}.${n(0, l.beats - 1)}`] = cell(); });
  const alloc = one(S.ALLOCATIONS), player = S.TARGETS.filter((x) => x.player);
  const clock = () => ({ unit: one(S.UNITS), num: 1, den: 1 });
  const even = { ...clock(), swing: one([0.5, 0.6, 0.6666]) }, whole = clock(), throws = clock();
  even.num = even.unit === "ms" ? n(20, 300) : n(1, 5); even.den = n(1, 4);
  whole.num = whole.unit === "ms" ? n(300, 2000) : whole.unit === "ticks" ? n(8, 90) : n(2, 12); whole.den = n(1, 2);
  throws.num = throws.unit === "ms" ? n(60, 500) : n(1, 9); throws.den = n(1, 3);
  const fx = S.makeArticulation({
    symbol, name: `Nº ${n(0, 99)} — é`, scale: one(SCALES),
    chord: { on: yes(0.75), keep: yes(), strum: yes(0.3) ? n(1, 4) : 0, list: [chord("every"), ...(yes() ? [chord("degree")] : []), ...(yes(0.3) ? [chord("note")] : [])] },
    steps: {
      on: yes(0.9), loop: yes(0.85), toTicks: yes(0.25), order: one(S.ORDERS), octaves: n(1, 3), len, gate: n(10, 100), bend: one([0, 0, -45, 70]),
      volShape: one(S.VOL_SHAPES), volDepth: n(0, 100), panShape: one(S.PAN_SHAPES), panWidth: n(0, 100), cells, even,
      poly: { on: yes(), ...whole, layers, cells: typed },
    },
    dice: { on: yes(), wander: yes(), again: yes(0.7), seed: n(0, 1e9), chance: yes() ? n(30, 100) : 100, by: { note: n(0, 3), oct: n(0, 1), deg: n(0, 3), cents: n(0, 60), vol: n(0, 200), pan: n(0, 90), gate: n(0, 60), late: n(0, 40) } },
    echo: { on: yes(0.3), level: n(0, 100), repeats: n(0, 5), fall: n(20, 90), pitch: one([0, 0, 700, -100]), pingpong: yes(), ...throws },
    args: {
      alloc, list: Array.from({ length: 4 }, () => {
        const t = yes(0.6) ? one(player) : S.TARGETS[0], a = n(t.lo, Math.min(t.hi, 200)), b = n(t.lo, Math.min(t.hi, 200));
        return S.makeArg({ target: t.id, inverse: yes(), f: n(0, 3), g: one([1, 0.5, 2, 3]), start: one([0, 0, 0.25]), end: one([1, 1, 0.6]), from: a, to: b, ...(fades ? { hold: n(0, 9), over: n(1, 40), df: n(0, 3), dg: 2 } : {}) });
      }),
    },
  });
  // Some parts never touched, so not in the file: the engine and the editor must
  // then take them for the same thing.
  const plain = S.makeArticulation();
  for (const k of ["chord", "dice", "echo", "args", "scale"]) if (yes(0.15)) fx[k] = plain[k];
  if (yes(0.15)) fx.steps.poly = plain.steps.poly;
  if (yes(0.05)) fx.steps = { ...plain.steps, poly: fx.steps.poly };
  return fx;
}
