// Effectors (item 512): the commands a … z and the `PEfc` section
// (TAUD_FILE_FORMAT.md §9.26, engine spec §5.12). The section keeps what it is
// given; the engine strikes what the editor's twin (core/engine/effector.js)
// lists, over random effectors; what is typed stays put whatever the knobs and
// the dice do; and the notes an effector strikes are the lane's: its slides,
// volume, key-off, cut and next note reach them.

import { test } from "node:test";
import assert from "node:assert/strict";

import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import * as S from "../../core/format/effector-section.js";
import * as T from "../../core/engine/effector.js";
import { displayPanByte } from "../../core/engine/spatial.js";
import { fillSnapshotInto } from "../../core/worklet/engine-commands.js";
import { SNAP_FLOATS, SNAP_HEADER_SIZE, SNAP_V_EFF_VOL, SNAP_V_EFF_PAN } from "../../core/worklet/protocol.js";
import { engineParts } from "../fixtures/engine-parts.js";

setSamplingRate(32000);
const TICK = 640; // 125 BPM at 32 kHz
const C4 = 0x5000, KEY_OFF = 1, CUT = 2;
const op = (letter) => letter.charCodeAt(0) + 0x80;

const equal = (n, period = 65536) => ({ period, degrees: Array.from({ length: n }, (_, i) => Math.round((i * period) / n)) });
const SCALES = [equal(12), equal(31), equal(5), equal(13, 103872), { period: 65536, degrees: [0, 7000, 11136, 18000, 27200, 38336, 49000, 60000] }, { period: 65536, degrees: [] }];
const major = [[1, 1], [5, 4], [3, 2]].map(([num, den]) => S.makeFxNote({ on: true, num, den, value: Math.round(65536 * Math.log2(num / den)) }));
const triad = { on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: major }] };

function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** An effector with everything in it anyhow. `fades`: controls that decay too. */
function anyEffector(r, symbol = "a", { fades = false } = {}) {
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
  const fx = S.makeEffector({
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
  const plain = S.makeEffector();
  for (const k of ["chord", "dice", "echo", "args", "scale"]) if (yes(0.15)) fx[k] = plain[k];
  if (yes(0.15)) fx.steps.poly = plain.steps.poly;
  if (yes(0.05)) fx.steps = { ...plain.steps, poly: fx.steps.poly };
  return fx;
}

function record({ nna = 0, fade = 0x40, vol = 0, pan = null } = {}) {
  const rec = new Uint8Array(256), w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, 2000); w16(6, 32000); w16(12, 2000);
  rec[14] = 1; rec[21] = 0x3f; rec[171] = 255; rec[172] = fade; rec[186] = nna; rec[196] = vol || 255;
  if (pan !== null) { rec[17] = 0x80; rec[177] = pan; }
  return rec;
}

/** rows: [[row, {note, inst, vol, pan, fx: [op, arg], fx2}]] on lane 0. */
function song(effectors, rows, { inst = record(), meta = null } = {}) {
  const eng = new TaudEngine();
  for (let i = 0; i < 4096; i++) eng.sampleBin[i] = 0x80 + (i & 32 ? 50 : -50);
  eng.uploadInstrument(1, inst);
  eng.uploadInstrument(3, record());
  if (meta) eng.uploadInstrument(2, meta);
  eng.setEffectors(S.buildEffectorSection(effectors));
  const pat = new Uint8Array(1024);
  for (let r = 0; r < 64; r++) pat[r * 16 + 8] = 0x33;
  for (const [row, c] of rows) {
    const o = row * 16, w16 = (p, v) => { pat[p] = v & 0xff; pat[p + 1] = v >> 8; };
    w16(o, c.note ?? 0); pat[o + 2] = c.inst ?? 0;
    if (c.vol !== undefined) { pat[o + 8] = 0x03; pat[o + 3] = c.vol; }
    if (c.fx) { pat[o + 5] = c.fx[0]; w16(o + 6, c.fx[1]); }
    if (c.fx2) { pat[o + 10] = c.fx2[0]; w16(o + 11, c.fx2[1]); }
  }
  eng.setCellFormat(true);
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = 0; cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6); eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0);
  eng.play(0);
  const P = engineParts(eng), buf = new Uint8Array(TRACKER_CHUNK * 2), log = [];
  let frames = 0;
  return {
    eng, P,
    /** Play on to tick `t`, and give back what was struck. */
    to(t) {
      const from = log.length;
      while (frames < t * TICK) { eng.renderChunk(0, buf); frames += TRACKER_CHUNK; log.push(...P.fxLog()); }
      return log.slice(from);
    },
    get log() { return log; },
    get tick() { return Math.floor(frames / TICK); },
    /** The notes sounding for lane 0's effector: background voices with a number. */
    voices: () => eng.playheads[0].trackerState.backgroundVoices.filter((v) => v.active && v.fxSerial !== 0),
    lane: () => eng.playheads[0].trackerState.voices[0],
  };
}

const cell = (letter, arg = 0, more = {}) => ({ note: C4, inst: 1, fx: [op(letter), arg], ...more });

test("the section keeps what it is given", () => {
  const r = rng(1), list = Array.from({ length: 26 }, (_, i) => anyEffector(r, String.fromCharCode(97 + i), { fades: true }));
  const payload = S.buildEffectorSection(list), back = S.parseEffectorSection(payload);
  assert.equal(back.size, 26);
  assert.deepEqual(S.buildEffectorSection([...back.values()]), payload);
  const f = back.get("c"), g = list[2];
  assert.equal(f.name, g.name);
  assert.deepEqual(f.steps.cells, g.steps.cells);
  assert.deepEqual(f.scale, g.scale);
  assert.deepEqual(f.chord.list, g.chord.list);
  // A second one for a letter is ignored, and a version nobody knows passed over.
  const later = S.buildEffector(list[0]); later[4] = 9;
  const both = new Uint8Array([...later, ...S.buildEffector(list[1]), ...S.buildEffector({ ...list[2], symbol: "b", name: "second" })]);
  const map = S.parseEffectorSection(both);
  assert.deepEqual([...map.keys()], ["b"]);
  assert.notEqual(map.get("b").name, "second");
  assert.equal(S.splitEffectors(both).length, 3);
});

test("a section cut short, or full of anything, is survived", () => {
  const r = rng(5), whole = S.buildEffectorSection([anyEffector(r), anyEffector(r, "b")]), eng = new TaudEngine();
  for (let i = 0; i < 400; i++) {
    const b = whole.slice(0, i % 4 ? whole.length : Math.floor(r() * whole.length));
    for (let k = 0; k < 6; k++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
    eng.setEffectors(b);
    assert.deepEqual(engineParts(eng).fxUsed(), [...S.parseEffectorSection(b).keys()], `the engine and the editor read the same letters, ${i}`);
    eng.jamEffector(0, eng.jamVoice(0), C4, 1, i % 2, 0x1234);
    eng.renderChunk(0, new Uint8Array(TRACKER_CHUNK * 2));
  }
});

/** A block: its name, its version, whether it must be understood, what it holds. */
function block(name, version, must, ...held) {
  const n = 4 + held.length;
  return [...name].map((c) => c.charCodeAt(0)).concat(n & 255, n >> 8, 0, 0, version, must, 0, 0, held);
}
const withBlocks = (fx, ...blocks) => {
  const out = S.joined([S.buildEffector(fx), ...blocks.map((b) => Uint8Array.from(b))]);
  new DataView(out.buffer).setUint32(0, out.length, true);
  return out;
};

test("a block of a later version is kept, or its letter plays plain, as it asks", () => {
  const fx = S.makeEffector({ name: "x", chord: triad }), eng = new TaudEngine(), P = engineParts(eng);
  const reads = (b, how) => {
    const back = S.parseEffector(b);
    eng.setEffectors(b);
    assert.deepEqual(P.fxUsed(), back ? ["a"] : [], how);
    return back;
  };
  const news = block("wild", 0, 0, 1, 2, 3), later = block("echo", 1, 0, 9);
  const back = reads(withBlocks(fx, news, later), "may be passed over");
  assert.deepEqual(back.extra.map((b) => [...b]), [news, later]);
  assert.deepEqual(S.parseEffector(S.buildEffector({ ...back, name: "changed" })).extra, back.extra); // through an edit
  // What is now written here takes the place of the later version's.
  const both = S.parseEffector(S.buildEffector({ ...back, echo: { ...back.echo, on: true } }));
  assert.deepEqual([both.echo.on, both.extra.map((b) => [...b])], [true, [news]]);
  assert.equal(reads(withBlocks(fx, block("wild", 0, 1)), "must be understood"), null);
  assert.equal(reads(withBlocks(fx, block("echo", 1, 1)), "a later version, that must be"), null);
  assert.equal(reads(withBlocks(fx, block("name", 0, 0, 65)), "two of one name"), null);
  assert.equal(reads(withBlocks(fx, [1, 2, 3]), "a tail that is no block"), null);
  for (const at of [4, 6, 7]) { const b = S.buildEffector(fx); b[at] ^= 2; assert.equal(reads(b, `the header's byte ${at}`), null); }
});

test("an effector holds what it uses, and no reserved bit is let by", () => {
  assert.equal(S.buildEffector(S.makeEffector()).length, 8);
  // Every bit of an entry with all of it in turned over: the engine and the editor
  // take the same ones, and what they take says all it is.
  const fx = S.makeEffector({
    name: "all", scale: SCALES[2], chord: { ...triad, strum: 2 }, steps: { on: true, cells: { 1: { vol: 9, throw: 50 } }, poly: { on: true, cells: { "1.1": { pan: 3 } } } },
    dice: { on: true }, echo: { on: true, level: 40 }, args: { alloc: "AABB", list: [{ target: 1, to: 700 }] },
  });
  const whole = S.buildEffector(fx), eng = new TaudEngine(), P = engineParts(eng);
  let taken = 0;
  for (let i = 8; i < whole.length; i++) for (let k = 0; k < 8; k++) {
    const b = whole.slice();
    b[i] ^= 1 << k;
    const back = S.parseEffector(b);
    eng.setEffectors(b);
    assert.deepEqual(P.fxUsed(), back ? ["a"] : [], `byte ${i}, bit ${k}`);
    if (back) taken++;
  }
  assert(taken > whole.length * 4 && taken < whole.length * 7.5, `${taken} of ${whole.length * 8}`);
});

test("the engine plays what the editor lists", () => {
  const r = rng(Number(process.env.FX_SEED) || 77);
  const seen = { note: 0, set: 0, end: 0, echo: 0 };
  for (let n = 0; n < (Number(process.env.FX_RUNS) || 120); n++) {
    const fx = S.parseEffector(S.buildEffector(anyEffector(r))), arg = Math.floor(r() * 65536), key = C4 + Math.floor(r() * 2400) - 1200, ticks = 150;
    const s = song([fx], [[0, cell("a", arg, { note: key })]]);
    s.to(ticks + 4);
    if (!fx.chord.on && !fx.steps.on) { assert.equal(s.log.length, 0); continue; }
    // The first tick is the engine's 1; a strike lands on the frame it falls in.
    const got = s.log.map((e) => ({ ...e, t: e.t - 1 })).filter((e) => e.t < ticks);
    const want = T.fxSchedule(T.fxPlay(fx, key, { arg }), ticks);
    for (const kind of ["note", "set", "echo"]) {
      const of = (a, edge) => a.filter((e) => e.kind === kind && e.t < edge).sort((x, y) => x.t - y.t);
      // What falls on the last tick's edge may be on either side of it.
      const g = of(got, ticks - 1), w = of(want, ticks - 0.9), say = () => `#${n} ${kind}, ${g.length} for ${w.length}`;
      for (const e of g) {
        const at = w.findIndex((x) => Math.abs(e.t - x.t) < 2 / TICK && (kind === "echo" || e.line === x.line) && Math.abs(e.note - (x.note ?? 0)) < 1e-6 &&
          Math.abs(e.vol - (x.vol === null ? -1 : x.vol * 255)) < 1e-6 && Math.abs(e.pan - (x.pan ?? -1)) < 1e-6);
        assert(at >= 0, `${say()}: struck, not listed: ${JSON.stringify(e)}`);
        w.splice(at, 1);
      }
      assert.deepEqual(w.filter((e) => e.t < ticks - 1.01), [], `${say()}: listed, not struck`);
      seen[kind] += g.length;
    }
  }
  for (const k of ["note", "set", "echo"]) assert(seen[k] > 300, `${k}: ${seen[k]}`); // each was reached
});

test("typed cells hold still, whatever the knobs, the dice and the argument do", () => {
  const r = rng(9), typed = { note: 1, oct: 1, deg: 2, cents: 7, vol: 99, pan: 30, gate: 55, late: 10, chance: 100, throw: 3 };
  for (let n = 0; n < 200; n++) {
    const fx = anyEffector(r);
    fx.steps.on = true; fx.steps.poly.on = false; fx.steps.len = 6; fx.steps.cells = { 2: typed }; fx.dice.on = true;
    const P = T.fxPlay(fx, C4, { arg: Math.floor(r() * 65536), nth: n }), row = T.fxPhrase(P, n % 7).rows[2];
    for (const c of S.COLS) assert.equal(row[c], typed[c]);
    assert.equal(row.out, false);
  }
});

test("a polyrhythm falls between the ticks, and on them if it is told to", () => {
  const fx = S.makeEffector({ chord: triad, steps: { on: true, poly: { on: true, num: 4, layers: [S.makeLayer({ beats: 5, plays: 0 }), S.makeLayer({ beats: 4, plays: 1 })] } } });
  const at = (f) => { const s = song([f], [[0, cell("a")]]); s.to(26); return s.log.filter((e) => e.kind === "note" && e.t < 25).map((e) => +(e.t - 1).toFixed(2)).sort((a, b) => a - b); };
  assert.deepEqual(at(fx).map((t) => Math.round(t * 10) / 10), [0, 0, 4.8, 6, 9.6, 12, 14.4, 18, 19.2]);
  fx.steps.toTicks = true;
  assert.deepEqual(at(fx), [0, 0, 5, 6, 10, 12, 14, 18, 19]);
});

test("the notes are the lane's: its slide, its volume and its pan reach them", () => {
  const fx = S.makeEffector({ chord: triad });
  const s = song([fx], [[0, cell("a")], [1, { fx: [0x0f, 0x0040] }], [2, { vol: 0x40 }]]);
  s.to(5);
  const before = s.voices().map((v) => v.noteVal).sort((a, b) => a - b);
  assert.deepEqual(before.map((v) => Math.round(((v - C4) * 1200) / 4096)), [0, 386, 702]);
  assert(s.lane().fxKey && s.voices().every((v) => v.isLayerChild && v.noteVolume === 255));
  s.to(12);
  s.voices().map((v) => v.noteVal).sort((a, b) => a - b).forEach((v, i) => assert.equal(v - before[i], 5 * 0x40));
  s.to(15);
  assert(s.voices().every((v) => v.noteVolume === 0x40));
});

test("a key-off lets them go, a cut cuts them, a plain note takes over from them", () => {
  const fx = S.makeEffector({ chord: triad, steps: { on: true, loop: true } });
  const struck = (rows, from) => { const s = song([fx], rows); s.to(from); const n = s.log.filter((e) => e.kind === "note").length; s.to(from + 40); return [n, s.log.filter((e) => e.kind === "note").length - n, s]; };
  let [n, more, s] = struck([[0, cell("a")], [2, { note: KEY_OFF }]], 13);
  assert(n === 4 && more === 0, `${n} ${more}`);
  assert.equal(s.lane().fxKey, false);
  [n, more, s] = struck([[0, cell("a")], [2, { note: CUT }]], 13);
  assert(more === 0 && s.voices().length === 0);
  [n, more, s] = struck([[0, cell("a")], [2, { note: C4 + 0x1000, inst: 1 }]], 13);
  assert.equal(more, 0);
  assert(s.lane().active && !s.lane().fxKey && s.lane().noteVal === C4 + 0x1000);
  // …and a second key starts the phrase from its beginning.
  s = song([fx], [[0, cell("a")], [3, cell("a", 0, { note: C4 + 0x1000 })]]);
  s.to(30);
  const notes = s.log.filter((e) => e.kind === "note");
  assert.equal(Math.round(notes.find((e) => e.t >= 19).note), C4 + 0x1000);
});

test("a held step writes the volume and the pan and strikes nothing", () => {
  const cells = { 0: { note: S.ALL }, 1: { note: S.TIE, vol: 0x20, pan: 0 }, 2: { note: S.TIE }, 3: { note: S.REST } };
  const fx = S.makeEffector({ chord: triad, steps: { on: true, len: 4, loop: false, cells } });
  const s = song([fx], [[0, cell("a")]]);
  s.to(2); assert.deepEqual(s.voices().map((v) => [v.noteVolume, v.notePan]), Array(3).fill([255, 0]));
  s.to(5); assert.deepEqual(s.voices().map((v) => [v.noteVolume, v.notePan]), Array(3).fill([0x20, -128]));
  s.to(8); assert(s.voices().every((v) => v.noteVolume === 0x20 && !v.keyOff));
  s.to(11); assert(s.voices().every((v) => v.keyOff));
  assert.equal(s.log.filter((e) => e.kind === "note").length, 3);
});

test("an echo rings on after its key, and falls", () => {
  const fx = S.makeEffector({ chord: triad, steps: { on: true, loop: false, len: 1, cells: { 0: { throw: 80 } } }, echo: { on: true, level: 0, repeats: 3, fall: 50, num: 2, pingpong: true } });
  const s = song([fx], [[0, cell("a")], [1, { note: KEY_OFF }]]);
  s.to(60);
  const echo = s.log.filter((e) => e.kind === "echo");
  assert.deepEqual(echo.map((e) => Math.round(e.t - 1)), [12, 24, 36]);
  assert.deepEqual(echo.map((e) => Math.round(e.vol)), [204, 102, 51]);
  assert.deepEqual(echo.map((e) => e.pan), [32, 224, 32]);
  s.eng.stop(0);
  assert.equal(s.voices().length, 0);
});

test("an argument moves the note, along its curve, and fades back", () => {
  const at = (id, to, from, more = {}) => S.makeArg({ target: id, from, to, ...more });
  // No chord, no steps: the note sounds as it always did, and is moved.
  const drop = S.makeEffector({ args: { alloc: "AABB", list: [at(1, 1200, 0, { over: 4 }), at(2, 100, 0)] } });
  const s = song([drop], [[0, cell("a", 0xff80)]]);
  const heard = [];
  for (let t = 0.5; t < 6; t++) { s.to(t); heard.push([s.tick, Math.round(((s.lane().renderPitch - C4) * 1200) / 4096)]); }
  assert.equal(s.lane().fxKey, false);
  assert.deepEqual(heard, heard.map(([t]) => [t, Math.max(0, 1200 - 300 * t)]));
  assert(heard.length > 4 && heard[0][1] === 1200 && heard.at(-1)[1] === 0);
  assert.equal(s.lane().rowVolume, Math.round((255 * 128) / 255));
  assert.equal(s.lane().noteVolume, 255);
  // Four digits, four controls; one turned round; and a curve.
  const fx = S.makeEffector({ args: { alloc: "ABCD", list: [at(1, 100, 0), at(1, 100, 0, { inverse: true }), at(2, 1, 0, { f: 2, g: 2 }), at(0, 0, 0)] } });
  assert.deepEqual(T.fxDigits(fx.args, 0xf05a), [1, 1, 5 / 15, 10 / 15]);
  assert.equal(T.fxMoved(fx, 0x000f, "volume", 100), 0);
  // The digits it runs between, and what it holds before it wears off.
  const some = at(2, 80, 20, { start: 4 / 15, end: 12 / 15, hold: 6, over: 10 }), v = (k) => +T.fxReach(some, k / 15).toFixed(3);
  assert.deepEqual([0, 4, 8, 12, 15].map(v), [20, 20, 50, 80, 80]);
  assert.deepEqual([0, 6, 11, 16, 99].map((age) => T.fxFaded(some, age)), [0, 0, 0.5, 1, 1]);
  assert.equal(T.fxFaded({ ...some, over: 0 }, 1e6), 0);
  assert.deepEqual(["AAAA", "AAAB", "AABB", "AABC"].map((alloc) => T.fxDigits({ ...fx.args, alloc, list: Array(4).fill(S.makeArg()) }, 0x1234)),
    [[0x1234 / 65535], [0x123 / 4095, 4 / 15], [0x12 / 255, 0x34 / 255], [0x12 / 255, 3 / 15, 4 / 15]]);
});

test("one effector plays and another moves it, from the two effect columns", () => {
  const plays = S.makeEffector({ symbol: "a", chord: triad }), bends = S.makeEffector({ symbol: "p", args: { list: [S.makeArg({ target: 1, to: 1200 })] } });
  const s = song([plays, bends], [[0, cell("a", 0, { fx2: [op("p"), 0xffff] })]]);
  s.to(3);
  assert.deepEqual(s.voices().map((v) => Math.round(((v.renderPitch - C4) * 1200) / 4096)).sort((a, b) => a - b), [1200, 1586, 1902]);
});

test("a layered instrument sounds all its layers at every strike", () => {
  const whole = (instIdx, detune) => makeMetaLayer(instIdx, 159, detune, 0, 0xffff, 0, 63);
  const s = song([S.makeEffector({ chord: triad })], [[0, cell("a", 0, { inst: 2 })]], { meta: buildMetaRecord([whole(1, 0), whole(3, 0x1000)]) });
  s.to(3);
  assert.deepEqual(s.voices().map((v) => Math.round(((v.noteVal - C4) * 1200) / 4096)).sort((a, b) => a - b), [0, 386, 702, 1200, 1586, 1902]);
});

test("an effector can be changed under the note it plays, and taken away", () => {
  const fx = S.makeEffector({ chord: triad, steps: { on: true } }), s = song([fx], [[0, cell("a")]]);
  s.to(20);
  const n = s.log.filter((e) => e.kind === "note").length;
  s.eng.setEffectors(S.buildEffectorSection([{ ...fx, steps: { ...fx.steps, order: "down" } }]));
  s.to(40);
  const on = s.log.filter((e) => e.kind === "note");
  assert.equal(on.length, Math.floor(40 / 3) + 1); // not a step lost or doubled
  assert(on.length > n);
  s.eng.setEffectors(null);
  s.to(45);
  assert(s.voices().every((v) => v.keyOff));
  s.to(90);
  assert.equal(s.lane().fxKey, false);
  assert.equal(s.log.filter((e) => e.kind === "note" && e.t > 42).length, 0);
});

test("a chase arrives where the song would, throws and all", () => {
  const fx = S.makeEffector({ chord: triad, steps: { on: true, len: 5 }, dice: { on: true, by: { deg: 5, vol: 90 } } });
  const rows = [[0, cell("a")], [4, cell("a")], [8, cell("a", 0, { note: C4 + 0x1000 })]];
  const through = song([fx], rows); through.to(80);
  const jumped = song([fx], rows);
  jumped.eng.stop(0); jumped.eng.chaseTrackerRow(0, 0, 8); jumped.eng.play(0); jumped.P.fxLog(); jumped.to(30);
  const tail = (s) => s.log.filter((e) => e.kind === "note" && e.note > 0).map((e) => [Math.round(e.note), Math.round(e.vol)]);
  const want = tail({ log: through.log.filter((e) => e.t >= 49) }).slice(0, 8);
  assert.deepEqual(tail(jumped).slice(0, 8), want);
});

test("a strummed note is struck before a step that comes a part of a frame later", () => {
  // Swung so that every second step falls 0.0004 ticks early: its third note is due that
  // much before the next step, in one frame with it.
  const fx = S.parseEffector(S.buildEffector(S.makeEffector({ chord: { ...triad, strum: 1 }, steps: { on: true, order: "all", gate: 71, even: { unit: "ticks", num: 3, den: 1, swing: 0.6666 } } })));
  const s = song([fx], [[0, cell("a")]]), notes = s.to(26).filter((e) => e.kind === "note" && e.t < 25);
  const due = T.fxSchedule(T.fxPlay(fx, C4), 24).filter((e) => e.kind === "note");
  assert.deepEqual([notes.length, due.length], [24, 24]);
});

test("the lane's meters read the notes, not the silent key", () => {
  // Short notes on one side, then nothing till the next: the meter falls between them.
  const fx = S.makeEffector({ chord: triad, steps: { on: true, gate: 30, even: { num: 5, den: 1 }, cells: { 0: { pan: 0 }, 1: { pan: 0 }, 2: { pan: 0 } } } });
  const s = song([fx], [[0, cell("a")]]), snap = new Float32Array(SNAP_FLOATS), heard = [];
  for (let t = 1; t <= 75; t++) {
    s.to(t);
    fillSnapshotInto(s.eng, 0, snap);
    const vol = snap[SNAP_HEADER_SIZE + SNAP_V_EFF_VOL], pan = snap[SNAP_HEADER_SIZE + SNAP_V_EFF_PAN], ts = s.eng.playheads[0].trackerState;
    // The engine's answer and the editor's twin are one (spatial.js).
    assert.equal(vol, Math.fround(s.eng.getVoiceEffectiveVolume(0, 0)));
    assert.equal(pan, Math.fround(displayPanByte(ts, 0, ts.voices[0])));
    heard.push(vol);
    if (vol > 0.5) assert(pan < 1, `pan ${pan}`);
  }
  assert(Math.max(...heard) > 0.9 && Math.min(...heard) < 0.05, heard.join(" "));
});

test("a project without effectors holds nothing for them", () => {
  const s = song([S.makeEffector({ chord: triad })], [[0, cell("b")]]); // a letter that is none
  s.to(3);
  assert(s.lane().active && !s.lane().fxKey);
  s.eng.setEffectors(null);
  const eng = new TaudEngine();
  assert.equal(engineParts(eng).fxLog().length, 0);
});
