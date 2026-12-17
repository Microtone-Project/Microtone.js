// Item 411 — the mixing chains' HARMONIC FILTER (`harm`, TAUD_FILE_FORMAT.md
// §9.15, TAUD_ENGINE_SPEC.md §12.4): its record, its rules measured on the
// engine's own filter (P.harmFilter, one voice's state run by hand), and the
// engine's routing — every voice filtered by its own root on its way into the
// bus.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import * as M from "../../core/engine/imix.js";
import { engineParts } from "../fixtures/engine-parts.js";
import { parseImixSection, buildImixSection, buildImixBlock } from "../../core/format/imix-section.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { setRandomSource, makeSeededRandom } from "../../core/engine/rng.js";

const FS = 48000;
const P = engineParts();
const DEMO = new URL("../../assets/demo_projects/Huygens_clock.taud", import.meta.url).pathname;
const C4 = 261.6255653005986;

/** A block holding only a harmonic filter. */
function harmBlock(over = {}, id = 1) {
  const b = M.defaultImixBlock(id);
  b.equipment.harm = { ...M.defaultEquipment(M.IMX_HARM), ...over };
  return b;
}
const gainsOf = (k, fn) => Array.from({ length: k }, (_, i) => fn(i + 1));

/** A band-limited saw at a root following f(i) — `top` harmonics at most. */
function saw(frames, f, onlyOdd = false, top = Infinity) {
  const x = new Float64Array(frames);
  let ph = 0;
  for (let i = 0; i < frames; i++) {
    const f0 = f(i);
    let v = 0;
    for (let k = 1; k * f0 < 0.4 * FS && k <= top; k++) if (!onlyOdd || k % 2 === 1) v += Math.sin(2 * Math.PI * k * ph) / k;
    x[i] = 0.4 * v;
    ph += f0 / FS;
  }
  return x;
}

/** The level of `hz` in sig[from…to), Hann-windowed, dB. */
function level(sig, hz, from, to) {
  let re = 0, im = 0;
  const n = to - from;
  for (let i = from; i < to; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / n);
    re += sig[i] * w * Math.cos((2 * Math.PI * hz * i) / FS);
    im += sig[i] * w * Math.sin((2 * Math.PI * hz * i) / FS);
  }
  return 20 * Math.log10(Math.hypot(re, im) + 1e-300);
}
const rmsDb = (a, from = 0, to = a.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return 10 * Math.log10(s / (to - from) + 1e-300);
};

function filtered(block, x, f0, nch = 1) {
  const h = P.harmFilter(block);
  try {
    const y = Float64Array.from(x);
    h.process(y, nch, x.length / nch, f0);
    return y;
  } finally { h.free(); }
}

// ── the record ──────────────────────────────────────────────────────────────

test("harm round-trips: gains (−∞ among them), width, stretch, root offset, dry and the recipe", () => {
  const b = harmBlock({
    gains: [0, -Infinity, -6, 3.5, -200, NaN, 99], width: 2.5, stretch: 0.001, cents: -702, dry: 77,
    recipe: "n % 2 == 0\n-inf — 한국어 😀",
  }, 4);
  const r = parseImixSection(buildImixSection([b]));
  assert.deepEqual(r.problems, []);
  const h = r.blocks.get(4).equipment.harm;
  assert.deepEqual(h.gains, [0, -Infinity, -6, 3.5, -96, 0, 24], "−∞ kept, NaN as 0, the rest clamped to −96…+24");
  assert.equal(h.width, 2.5);
  assert.equal(h.stretch, Math.fround(0.001));
  assert.equal(h.cents, -702);
  assert.equal(h.dry, 77);
  assert.equal(h.recipe, "n % 2 == 0\n-inf — 한국어 😀");
  assert.ok(M.IMX_WET_APPLICABLE.has(M.IMX_HARM));
  assert.equal(M.IMX_EQUIPMENT[0], M.IMX_HARM, "listed ahead of the pipeline");
  for (const p of M.IMX_PIPELINES) assert.ok(!p.includes(M.IMX_HARM), "and in neither order");
});

test("a wrong size, or more than 128 harmonics, is a contradiction; ranges are clamped", () => {
  const b = harmBlock({ gains: [0, -6], recipe: "x" });
  const bytes = buildImixBlock(b);
  // The record starts after the 4-byte header, the list (4) and its FourCC + size (8).
  const at = 4 + 4 + 8;
  const short = Uint8Array.from(bytes);
  short[at + 4] = 3;                                // claims three harmonics
  assert.equal(parseImixSection(short).problems[0]?.kind, "invalid");
  const many = harmBlock({ gains: gainsOf(128, () => -6) });
  const mb = buildImixBlock(many);
  assert.deepEqual(parseImixSection(mb).problems, []);
  mb[at + 4] = 129;
  assert.equal(parseImixSection(mb).problems[0]?.kind, "invalid");
  const wide = buildImixBlock(b);
  new DataView(wide.buffer).setFloat32(at + 8, 50, true);
  new DataView(wide.buffer).setFloat32(at + 12, -1, true);
  const r = parseImixSection(wide);
  assert.deepEqual(r.problems, []);
  assert.equal(r.blocks.get(1).equipment.harm.width, 10);
  assert.equal(r.blocks.get(1).equipment.harm.stretch, 0);
});

test("a recipe longer than its length field can say is cut at a character", () => {
  const long = "한".repeat(30000);       // 90 000 bytes of UTF-8
  const r = parseImixSection(buildImixSection([harmBlock({ recipe: long })]));
  const got = r.blocks.get(1).equipment.harm.recipe;
  assert.ok(got.length > 0 && long.startsWith(got));
  assert.ok(new TextEncoder().encode(got).length <= 0xffff);
});

// ── the filter ──────────────────────────────────────────────────────────────

test("no harmonics, every gain at 0 dB, or all dry: the voice passes to the bit", () => {
  const x = saw(4800, () => 220);
  const f0 = 220;
  for (const over of [{}, { gains: gainsOf(40, () => 0) }, { gains: gainsOf(40, () => -Infinity), dry: 255 }]) {
    const y = filtered(harmBlock(over), x, f0);
    assert.ok(y.every((v, i) => v === x[i]), JSON.stringify(over));
  }
});

test("a removed harmonic comes out more than 60 dB down; the rest within 0.1 dB", () => {
  const N = FS, f0 = 220;
  const x = saw(N, () => f0);
  const y = filtered(harmBlock({ gains: gainsOf(32, (n) => (n % 2 === 0 ? -Infinity : 0)) }), x, f0);
  for (let k = 1; k <= 12; k++) {
    const d = level(y, k * f0, N / 2, N) - level(x, k * f0, N / 2, N);
    if (k % 2 === 0) assert.ok(d < -60, `harmonic ${k}: ${d.toFixed(1)} dB`);
    else assert.ok(Math.abs(d) < 0.1, `harmonic ${k}: ${d.toFixed(2)} dB`);
  }
});

test("a recording out of tune with its note: each harmonic's loop finds its partial, within half its width", () => {
  const N = 2 * FS, f0 = 220;
  const gains = gainsOf(16, (n) => (n % 2 === 0 ? -Infinity : 0));
  for (const cents of [3, -5]) {
    const fr = f0 * 2 ** (cents / 1200);
    const x = saw(N, () => fr, false, 16);
    const y = filtered(harmBlock({ gains }), x, f0);
    for (const k of [2, 4, 6]) {
      const d = level(y, k * fr, N / 2, N) - level(x, k * fr, N / 2, N);
      assert.ok(d < -55, `${cents} cents, harmonic ${k}: ${d.toFixed(1)} dB`);
    }
  }
  // Far out of tune, a partial beyond the loop's reach (half the width, a
  // fortieth of the root) is not chased; a wider filter reaches it.
  const fr = f0 * 2 ** (20 / 1200);            // 15 Hz off at the sixth
  const x = saw(N, () => fr, false, 16);
  const off = level(x, 6 * fr, N / 2, N);
  const narrow = level(filtered(harmBlock({ gains }), x, f0), 6 * fr, N / 2, N) - off;
  const wide = level(filtered(harmBlock({ gains, width: 4 }), x, f0), 6 * fr, N / 2, N) - off;
  assert.ok(narrow > -10, `20 cents, harmonic 6 at width 1: ${narrow.toFixed(1)} dB`);
  assert.ok(wide < -30, `…at width 4 (reach 22 Hz): ${wide.toFixed(1)} dB`);
});

test("a gain lifts or lowers its harmonic by that much", () => {
  const N = FS, f0 = 330;
  const x = saw(N, () => f0);
  const y = filtered(harmBlock({ gains: [0, 0, 6, -12] }), x, f0);
  const d3 = level(y, 3 * f0, N / 2, N) - level(x, 3 * f0, N / 2, N);
  const d4 = level(y, 4 * f0, N / 2, N) - level(x, 4 * f0, N / 2, N);
  assert.ok(Math.abs(d3 - 6) < 0.15, `+6 dB: ${d3.toFixed(2)}`);
  assert.ok(Math.abs(d4 + 12) < 0.15, `−12 dB: ${d4.toFixed(2)}`);
});

test("the dry amount mixes the voice back in: half dry is the removed harmonic at half its level", () => {
  const N = FS, f0 = 220;
  const x = saw(N, () => f0);
  const y = filtered(harmBlock({ gains: [0, -Infinity], dry: 128 }), x, f0);
  const d = level(y, 2 * f0, N / 2, N) - level(x, 2 * f0, N / 2, N);
  assert.ok(Math.abs(d - 20 * Math.log10(128 / 255)) < 0.2, `${d.toFixed(2)} dB`);
});

test("the notch follows the root through a glide and a vibrato", () => {
  const N = FS;
  // An octave's slide up, then a wide vibrato around its top.
  const f = (i) => (i < N / 2 ? 150 * 2 ** (i / (N / 2)) : 300 * 2 ** ((60 / 1200) * Math.sin((2 * Math.PI * 6 * i) / FS)));
  const x = saw(N, f, false, 40);
  const odd = saw(N, f, true, 40);
  const y = filtered(harmBlock({ gains: gainsOf(40, (n) => (n % 2 === 0 ? -Infinity : 0)) }), x, f);
  // What is left of the even harmonics: the filtered voice against the saw
  // that never had them, once the notches have closed.
  const err = new Float64Array(N);
  for (let i = 0; i < N; i++) err[i] = y[i] - odd[i];
  const evens = new Float64Array(N);
  for (let i = 0; i < N; i++) evens[i] = x[i] - odd[i];
  const glide = rmsDb(err, 4800, N / 2) - rmsDb(evens, 4800, N / 2);
  const vib = rmsDb(err, N / 2 + 4800, N) - rmsDb(evens, N / 2 + 4800, N);
  assert.ok(glide < -35, `through the glide: ${glide.toFixed(1)} dB`);
  assert.ok(vib < -35, `through the vibrato: ${vib.toFixed(1)} dB`);
});

test("stretch moves the notches onto a stiff string's partials", () => {
  const N = FS, f0 = 110, B = 0.002, n = 7;
  const fs = n * Math.sqrt(1 + B * n * n) * f0;
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * fs * i) / FS) + 0.3 * Math.sin((2 * Math.PI * n * f0 * i) / FS);
  const gains = gainsOf(n, (k) => (k === n ? -Infinity : 0));
  const stretched = filtered(harmBlock({ gains, stretch: B }), x, f0);
  const exact = filtered(harmBlock({ gains }), x, f0);
  const at = (sig, hz) => level(sig, hz, N / 2, N) - level(x, hz, N / 2, N);
  assert.ok(at(stretched, fs) < -40, "the stretched partial is removed");
  assert.ok(Math.abs(at(stretched, n * f0)) < 0.5, "the exact multiple is not");
  assert.ok(at(exact, n * f0) < -40 && Math.abs(at(exact, fs)) < 0.5, "and without stretch, the other way round");
});

test("a harmonic at the top of the band fades out of the filter, and past 0.45 fs is left alone", () => {
  const N = 9600;
  const f0 = 0.46 * FS / 3;                        // the third harmonic above 0.45 fs
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 3 * f0 * i) / FS);
  const y = filtered(harmBlock({ gains: [0, 0, -Infinity] }), x, f0);
  assert.ok(y.every((v, i) => v === x[i]), "out of the band: untouched");
  const g = 0.425 * FS / 3;                        // half way down the fade
  for (let i = 0; i < N; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 3 * g * i) / FS);
  const z = filtered(harmBlock({ gains: [0, 0, -Infinity] }), x, g);
  const d = level(z, 3 * g, N / 2, N) - level(x, 3 * g, N / 2, N);
  assert.ok(Math.abs(d - 20 * Math.log10(0.5)) < 0.3, `half faded: ${d.toFixed(2)} dB`);
});

test("stereo: each channel through its own filter, alike", () => {
  const N = 24000, f0 = 247;
  const a = saw(N, () => f0);
  const data = new Float64Array(2 * N);
  for (let i = 0; i < N; i++) { data[i] = a[i]; data[N + i] = -0.5 * a[i]; }
  const blk = harmBlock({ gains: [0, -Infinity, -Infinity] });
  const y = filtered(blk, data, f0, 2);
  const mono = filtered(blk, a, f0);
  for (let i = 0; i < N; i++) {
    assert.equal(y[i], mono[i]);
    assert.ok(Math.abs(y[N + i] + 0.5 * mono[i]) < 1e-12);
  }
});

test("the root is the pitch the voice plays: rate, sample rate, detune and the offset", () => {
  const h = P.harmFilter(harmBlock({ gains: [-6] }));
  // A sample at 44.1 kHz read at its own pitch with no detune is C4.
  assert.ok(Math.abs(h.root(44100 / FS, 44100, 0) - C4) < 1e-9);
  // A detune of +4096 (an octave) is how the sample is tuned, not the note:
  // read twice as fast, the voice plays C4 still.
  assert.ok(Math.abs(h.root((2 * 44100) / FS, 44100, 4096) - C4) < 1e-9);
  assert.equal(h.root(-1 * 44100 / FS, 44100, 0), h.root(44100 / FS, 44100, 0), "backwards is the same pitch");
  assert.equal(h.root(1, 0, 0), 0, "no sample rate, no root");
  h.free();
  const o = P.harmFilter(harmBlock({ gains: [-6], cents: -1200 }));
  assert.ok(Math.abs(o.root(44100 / FS, 44100, 0) - C4 / 2) < 1e-9, "an octave's offset down");
  o.free();
});

test("a new note starts from a cleared filter; an edit while it sounds keeps the state", () => {
  const N = 4800, f0 = 220;
  const x = saw(N, () => f0);
  const blk = harmBlock({ gains: [0, -Infinity] });
  const h = P.harmFilter(blk);
  const first = Float64Array.from(x);
  h.process(first, 1, N, f0);
  const again = Float64Array.from(x);
  h.process(again, 1, N, f0);
  assert.ok(!again.every((v, i) => v === first[i]), "carried on: the notch is already closed");
  h.clear();
  const fresh = Float64Array.from(x);
  h.process(fresh, 1, N, f0);
  assert.ok(fresh.every((v, i) => v === first[i]), "a new note: the same as the first");
  h.set(harmBlock({ gains: [0, -Infinity], width: 1 }));
  const kept = Float64Array.from(x);
  h.process(kept, 1, N, f0);
  assert.ok(kept.every((v, i) => v === again[i]), "an edit that changes nothing changes nothing");
  h.free();
});

// ── in the engine ───────────────────────────────────────────────────────────

async function render(prep, seconds = 4) {
  setRandomSource(makeSeededRandom(1));
  try {
    const doc = parseTaud(await readFile(DEMO));
    const eng = new TaudEngine();
    loadIntoEngine(eng, doc, 0);
    prep?.(eng);
    return renderSong(eng, seconds);
  } finally { setRandomSource(null); }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const putAll = (block) => (eng) => {
  eng.setImix([block]);
  for (let s = 1; s < 64; s++) eng.instruments[s].imixId = block.id;
  eng.imixGen++;
};

test("in the engine: 0 dB everywhere is the same mix as no harmonics; a cut changes it, deterministically", async () => {
  const none = await render(putAll(harmBlock({})));
  const zeros = await render(putAll(harmBlock({ gains: gainsOf(64, () => 0) })));
  assert.ok(same(none.f32, zeros.f32), "a harmonic at 0 dB is not processed");
  const cut = harmBlock({ gains: gainsOf(16, (n) => (n % 2 === 0 ? -Infinity : 0)) });
  const a = await render(putAll(cut)), b = await render(putAll(cut));
  assert.ok(!same(none.f32, a.f32));
  assert.ok(same(a.f32, b.f32));
});

test("in the engine: a bypassed harmonic filter is no chain at all, and bypassing it changes nothing in the rest", async () => {
  const plain = await render(null);
  const byp = harmBlock({ gains: [0, -Infinity], bypass: true });
  const r = await render(putAll(byp));
  assert.ok(same(plain.f32, r.f32), "nothing else in the block: the plain path");
  const trim = harmBlock({ gains: [0, -Infinity], bypass: true });
  trim.equipment.itrm = M.defaultEquipment(M.IMX_ITRM);
  const t0 = M.defaultImixBlock(1);
  t0.equipment.itrm = M.defaultEquipment(M.IMX_ITRM);
  assert.ok(same((await render(putAll(trim))).f32, (await render(putAll(t0))).f32));
});

test("the Mixing tab's tap: the filter's input (the voices dry) as a ring, and the newest note's root", async () => {
  const { fillSnapshotInto } = await import("../../core/worklet/engine-commands.js");
  const SP = await import("../../core/worklet/protocol.js");
  const { TRACKER_CHUNK } = await import("../../core/engine/constants.js");
  const eng = new TaudEngine();
  loadIntoEngine(eng, parseTaud(await readFile(DEMO)), 0);
  const b = harmBlock({ gains: gainsOf(16, (n) => (n === 1 ? 0 : -Infinity)) });   // the root alone
  eng.setImix([b]);
  for (let s = 1; s < 64; s++) eng.instruments[s].imixId = 1;
  eng.imixGen++;
  eng.setCuePosition(0, 0);
  eng.play(0);
  const dev = new Uint8Array(TRACKER_CHUNK * 2);
  const ts = eng.playheads[0].trackerState;
  let slot = 0;
  for (let i = 0; i < 2000 && slot === 0; i++) {
    eng.renderChunk(0, dev);
    const v = ts.voices.find((x) => x.active);
    if (v) slot = (v.displayInst || v.instrumentId) & 0x3ff;
  }
  eng.setImixMeter(0, slot);
  const f = new Float32Array(SP.SNAP_FLOATS);
  let root = 0, dry = 0, diff = 0;
  // Into the note far enough for its notches to have closed.
  for (let i = 0; i < 12; i++) eng.renderChunk(0, dev);
  for (let i = 0; i < 200 && !(root > 0 && dry > 0); i++) {
    eng.renderChunk(0, dev);
    fillSnapshotInto(eng, 0, f);
    root = f[SP.SNAP_IM_BASE + SP.SNAP_IM_HARM_ROOT];
    const k = M.IMX_TAP_STAGES.indexOf(M.IMX_HARM);
    const o = SP.SNAP_IM_BASE + SP.SNAP_IM_STAGE_RINGS + k * SP.SNAP_IM_RING_FRAMES;
    dry = 0; diff = 0;
    for (let j = 0; j < SP.SNAP_IM_RING_FRAMES; j++) {
      dry += f[o + j] ** 2;
      diff += (f[o + j] - f[SP.SNAP_IM_BASE + SP.SNAP_IM_RING_PRE + j]) ** 2;
    }
  }
  assert.ok(root > 20 && root < 8000, `a root in Hz (${root})`);
  assert.ok(dry > 0, "the voices, dry, are rung");
  assert.ok(diff > 1e-6 * dry, "and the bus after the filter (its root alone) is not that");
  assert.equal(M.IMX_TAP_STAGES.at(-1), M.IMX_HARM);
});

// ── the recipe (the Mixing tab's function writer) and Motif ────────────────

test("a recipe: two Motif expressions in n and a count, worked out into the gains", async () => {
  const H = await import("../../src/doc/harmrecipe.js");
  assert.deepEqual(H.evaluateRecipe("n % 2 == 0", "-inf", 8).gains, [0, -Infinity, 0, -Infinity, 0, -Infinity, 0, -Infinity]);
  assert.deepEqual(H.evaluateRecipe("contains([3, 5], n)", "-12", 32).gains, [0, 0, -12, 0, -12], "trailing harmonics left alone take no room");
  assert.deepEqual(H.evaluateRecipe("power_of_two(n)", "99", 5).gains, [24, 24, 0, 24], "a level past +24 is clamped");
  const slope = H.evaluateRecipe("n > 1", "-6 * log2(n)", 4).gains;
  assert.deepEqual(slope.map((g) => Math.round(g * 100) / 100), [0, -6, -9.51, -12]);
  assert.deepEqual(H.evaluateRecipe("prime(n)", "-inf", 12).gains.map((g) => g === -Infinity), [false, true, true, false, true, false, true, false, false, false, true]);
  // Errors name the expression and, where it happened, the harmonic.
  const e1 = H.evaluateRecipe("n %", "-inf", 4);
  assert.equal(e1.which, true);
  const e2 = H.evaluateRecipe("true", "x", 4);
  assert.equal(e2.which, false);
  assert.match(e2.error, /"x" is not defined/);
  const e3 = H.evaluateRecipe("true", "\"loud\"", 4);
  assert.match(e3.error, /not a number of decibels/);
  // The text the file keeps: three lines, and back.
  const text = H.joinRecipe("n % 2 == 0", "-inf", 24);
  assert.equal(text, "n % 2 == 0\n-inf\n24");
  assert.deepEqual(H.splitRecipe(text), { which: "n % 2 == 0", level: "-inf", count: 24 });
  assert.equal(H.splitRecipe(""), null, "drawn by hand");
  assert.equal(H.presetOf(H.HARM_WHICH_PRESETS, "n  %  2 == 1"), "odd");
  assert.equal(H.presetOf(H.HARM_LEVEL_PRESETS, "-7"), null);
  // A program cannot run for ever.
  const loop = H.evaluateRecipe("reduce(range(0, 1000000), fn(a, x) => a + x, 0) > 0", "-inf", 2);
  assert.ok(loop.error);
});

test("TML: harmonic_filter, in the tab's words — expressions, a list, or drawn gains", async () => {
  const { interpret } = await import("../../src/motif/build.js");
  const { MotifError } = await import("../../src/motif/lexer.js");
  const chainOfInst = (src) => interpret(`tml 2\nsong { bars: 1 }\n${src}`).instruments[0].chain;
  const a = chainOfInst(`instrument S { wave: "saw", chain: { harmonic_filter: { harmonics: "n % 2 == 0", up_to: 6, width: 2, mix: 0.75 } } }`).equipment.harm;
  assert.deepEqual(a.gains, [0, -Infinity, 0, -Infinity, 0, -Infinity]);
  assert.equal(a.recipe, "n % 2 == 0\n-inf\n6", "the recipe the tab shows");
  assert.equal(a.width, 2);
  assert.equal(a.dry, Math.round(255 * 0.25));
  const b = chainOfInst(`instrument S { wave: "saw", chain: { harmonic_filter: { harmonics: [3, 5], level: -12, stretch: 0.001, root_offset: -1200 } } }`).equipment.harm;
  assert.deepEqual(b.gains, [0, 0, -12, 0, -12]);
  assert.equal(b.recipe, "contains([3, 5], n)\n-12\n5");
  assert.deepEqual([b.stretch, b.cents], [Math.fround(0.001), -1200]);
  const c = chainOfInst(`instrument S { wave: "saw", chain: { harmonic_filter: { gains: [0, none, -6] } } }`).equipment.harm;
  assert.deepEqual(c.gains, [0, -Infinity, -6]);
  assert.equal(c.recipe, "");
  const err = (body) => {
    try { chainOfInst(`instrument S { wave: "saw", chain: { harmonic_filter: { ${body} } } }`); } catch (e) { if (e instanceof MotifError) return e.message; throw e; }
    assert.fail("expected a MotifError");
  };
  assert.match(err(`gains: [0], harmonics: [2]`), /not both/);
  assert.match(err(`harmonics: "n %"`), /harmonics: /);
  assert.match(err(`level: 30`), /-96…24 dB/);
  assert.match(err(`up_to: 200`), /1…128/);
  assert.match(err(`harmonics: [0]`), /whole number 1…128/);
});
