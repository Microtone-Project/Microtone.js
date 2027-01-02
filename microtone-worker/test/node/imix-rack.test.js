// What a musician-engineer asked of the chains: equalisers that can be
// oversampled and whose curve is the one drawn, a compressor that can listen
// to its own output, a unison whose centre moves, and a reverb whose decay is
// split into bands. Each is measured on the engine's output; and a chain that
// uses none of it is, in the file and in the sound, the chain it always was.

import test from "node:test";
import assert from "node:assert/strict";

import * as M from "../../core/engine/imix.js";
import {
  defaultMastering, normaliseMastering, masteringEqual, MasterCurve, COMP_RMS, EQ_PEAKING, EQ_HIGH_SHELF,
} from "../../core/engine/mastering.js";
import { encodeEquipment, buildImixSection, parseImixSection } from "../../core/format/imix-section.js";
import { buildMasteringBlock, parseMasteringBlock, isDefaultMastering } from "../../core/format/mastering-section.js";
import { engineParts } from "../fixtures/engine-parts.js";

const FS = 48000;
const P = engineParts();

const block = (id, over = {}) => ({
  ...M.defaultImixBlock(1),
  equipment: { [id]: M.normaliseEquipment(id, { ...M.defaultEquipment(id), ...over }) },
});
const roundTrip = (b) => {
  const { blocks, problems } = parseImixSection(buildImixSection([b]));
  assert.deepEqual(problems, []);
  return blocks.get(1);
};
/** Chain `b` over `n` frames of sig(k) → [l, r]; returns the two channels. */
function run(b, n, sig, chunk = n) {
  const c = P.imixChain(b, FS, 2, true);
  const d = new Float64Array(2 * n);
  for (let k = 0; k < n; k++) { const [l, r] = sig(k); d[k] = l; d[n + k] = r; }
  for (let s = 0; s < n; s += chunk) c.process(d, n, s, Math.min(n, s + chunk), 125, true);
  return { l: d.subarray(0, n), r: d.subarray(n), chain: c };
}
const impulse = (k) => (k === 0 ? [1, 1] : [0, 0]);
const tone = (hz, a) => (k) => { const v = a * Math.sin((2 * Math.PI * hz * k) / FS); return [v, v]; };
/** |H| of impulse response `h` at `f`, dB. */
function measured(h, f) {
  let re = 0, im = 0;
  const w = (2 * Math.PI * f) / FS;
  for (let k = 0; k < h.length; k++) { re += h[k] * Math.cos(w * k); im -= h[k] * Math.sin(w * k); }
  return 20 * Math.log10(Math.hypot(re, im));
}
const sweep = (lo, hi, step) => { const out = []; for (let f = lo; f <= hi; f *= step) out.push(f); return out; };
/** The analogue bell the digital one stands for, dB. */
const analogueBell = (f, f0, gainDb, q) => {
  const A = 10 ** (gainDb / 40), w = f / f0, re = 1 - w * w;
  return 10 * Math.log10((re * re + ((w * A) / q) ** 2) / (re * re + (w / (A * q)) ** 2));
};

// ── what was there stays as it was ──────────────────────────────────────────

test("a chain that uses nothing new is written as it always was", () => {
  // The payload version is 0, every byte that was reserved is 0, the sizes are the old ones.
  const sizes = { equ1: 8 + 4 * 16, deq1: 296, comp: 36, unis: 44, verb: 24 };
  for (const [id, size] of Object.entries(sizes)) {
    const b = encodeEquipment(id, M.defaultEquipment(id));
    assert.equal(b.length, size, id);
    assert.equal(b[0] & 0x0f, 0, `${id}: version`);
  }
  assert.deepEqual([...encodeEquipment("equ1", M.defaultEquipment("equ1")).subarray(5, 8)], [0, 0, 0]);
  assert.deepEqual([...encodeEquipment("deq2", M.defaultEquipment("deq2")).subarray(4, 8)], [0, 0, 0, 0]);
  assert.deepEqual([...encodeEquipment("comp", M.defaultEquipment("comp")).subarray(6, 8)], [0, 0]);
  const mst = buildMasteringBlock(defaultMastering());
  assert.equal(mst[17], 0);
  assert.equal(mst[84], 0);
});

test("a record from before reads as the sound it had", () => {
  // Only what a version-0 file holds: no bands, no origins, no oversampling.
  const verb = M.normaliseEquipment("verb", { size: 0.5, decay: 1.8, damping: 8000, preDelay: 0 });
  assert.equal(verb.dampOn, true);
  assert.equal(verb.lowDampOn, false);
  assert.deepEqual(verb.bands, [{ time: 1 }]);
  assert.equal(M.normaliseEquipment("equ1", { bands: [] }).over, 0);
  assert.equal(M.normaliseEquipment("comp", {}).feedback, false);
  assert.equal(M.normaliseEquipment("unis", {}).detuneOriginLfo.depth, 0);
  assert.ok(isDefaultMastering({}));
});

test("everything new round-trips, and a unison or a reverb says so in its version", () => {
  const b = {
    ...M.defaultImixBlock(1),
    equipment: {
      equ1: { ...M.defaultEquipment("equ1"), over: 2 },
      deq2: { ...M.defaultEquipment("deq2"), over: 3 },
      comp: { ...M.defaultEquipment("comp"), feedback: true, detector: COMP_RMS },
      unis: {
        ...M.defaultEquipment("unis"),
        detuneOriginLfo: { wave: M.IMX_LFO_SMOOTH_RANDOM, retrigger: true, sync: false, rate: 3 * M.FX16, depth: 0.5 },
        widthOriginLfo: { wave: M.IMX_LFO_TRIANGLE, retrigger: false, sync: true, rate: 24 * M.FX16, depth: 1 },
      },
      verb: {
        ...M.defaultEquipment("verb"), dampOn: false, lowDampOn: true, lowDamping: 150,
        crossovers: [300, 2500], bands: [{ time: 0.5 }, { time: 1 }, { time: 2.5 }],
      },
    },
  };
  const back = roundTrip(b);
  assert.ok(M.imixBlockEqual(back, b));
  assert.equal(back.equipment.comp.feedback, true);
  assert.equal(back.equipment.comp.detector, COMP_RMS);
  const unis = encodeEquipment("unis", b.equipment.unis), verb = encodeEquipment("verb", b.equipment.verb);
  assert.deepEqual([unis[0] & 0x0f, unis.length], [1, 68]);
  assert.deepEqual([verb[0] & 0x0f, verb.length], [1, 48]);

  const m = normaliseMastering({ ...defaultMastering(), on: true, eqOver: 3, compFeedback: true });
  assert.ok(masteringEqual(parseMasteringBlock(buildMasteringBlock(m)), m));
  assert.ok(!masteringEqual(m, { ...m, eqOver: 1 }));
  assert.ok(!masteringEqual(m, { ...m, compFeedback: false }));
});

test("a payload that contradicts its version or its bands is refused; the engine refuses it too", () => {
  const good = { ...M.defaultEquipment("verb"), dampOn: false, crossovers: [500, 2000], bands: [{ time: 1 }, { time: 1 }, { time: 2 }] };
  const section = (id, patch) => {
    const s = buildImixSection([block(id, id === "verb" ? good : { detuneOriginLfo: { ...M.defaultImixLfo(), depth: 1 } })]);
    // One record: header 4, list 4, FourCC 4, size 4, then the payload.
    patch(s.subarray(16), s);
    return s;
  };
  const bad = {
    "no bands": section("verb", (p) => { p[5] = 0; }),
    "five bands": section("verb", (p) => { p[5] = 5; }),
    "a size that is not its bands'": section("verb", (p) => { p[5] = 2; }),
    "crossovers that fall": section("verb", (p) => { new DataView(p.buffer, p.byteOffset).setFloat32(28, 9000, true); }),
    "an old version at the new size": section("verb", (p) => { p[0] = 0; }),
    "an undefined waveform of an origin": section("unis", (p) => { p[44] = 99; }),
    "a unison of the new version at the old size": section("unis", (p) => { p[0] = 0; }),
  };
  for (const [why, s] of Object.entries(bad)) {
    const { blocks, problems } = parseImixSection(s);
    assert.equal(blocks.size, 0, why);
    assert.equal(problems[0].kind, "invalid", why);
    assert.throws(() => P.imixChain(s, FS, 2, true), why);
  }
  // A version nobody knows yet is kept and skipped, not refused.
  const later = section("verb", (p) => { p[0] = 2; });
  const { blocks, problems } = parseImixSection(later);
  assert.equal(problems[0].kind, "unknown");
  assert.deepEqual(buildImixSection([...blocks.values()]), later);
});

// ── equalisers ──────────────────────────────────────────────────────────────

test("the curve an equaliser draws is the one it has, at every rate and for every shape", () => {
  for (const over of [0, 1, 2, 3]) {
    const bands = [
      { on: true, shape: M.IMX_EQ_HIGH_PASS, slope: 2, freq: 60, gainDb: 0, q: 0.7 },
      { on: true, shape: M.IMX_EQ_LOW_SHELF, slope: 0, freq: 200, gainDb: 5, q: 0.7 },
      { on: true, shape: M.IMX_EQ_BELL, slope: 0, freq: 15000, gainDb: 14, q: 1.2 },
      { on: true, shape: M.IMX_EQ_HIGH_SHELF, slope: 0, freq: 9000, gainDb: -8, q: 0.9 },
      { on: true, shape: M.IMX_EQ_NOTCH, slope: 0, freq: 3000, gainDb: 0, q: 3 },
      { on: true, shape: M.IMX_EQ_LOW_PASS, slope: 1, freq: 18500, gainDb: 0, q: 0.7 },
    ];
    const b = block("equ1", { over, bands });
    const h = run(b, 16384, impulse).l;
    const shown = new M.InstrumentChain(b);
    for (const f of sweep(25, 20000, 1.07)) {
      if (shown.responseDb(f) < -100) continue; // the notch's own bottom
      assert.ok(Math.abs(measured(h, f) - shown.stageResponseDb("equ1", f)) < 0.001, `${1 << over}×, ${f.toFixed(0)} Hz`);
    }
  }
});

test("oversampling brings a high bell to the analogue shape: within 0.1 dB at 8×", () => {
  const worst = [0, 1, 2, 3].map((over) => {
    const h = run(block("equ2", { over, bands: [{ on: true, shape: M.IMX_EQ_BELL, slope: 0, freq: 14000, gainDb: 12, q: 1 }] }), 8192, impulse).l;
    return Math.max(...sweep(50, 20000, 1.06).map((f) => Math.abs(measured(h, f) - analogueBell(f, 14000, 12, 1))));
  });
  assert.ok(worst[0] > 4, `squeezed at the song's rate: ${worst[0]}`);
  assert.ok(worst[1] < 1.2 && worst[2] < 0.3 && worst[3] < 0.1, worst.join(" "));
});

test("the resampling itself is not heard: flat to 20 kHz, and under a tenth of a millisecond late", () => {
  for (const over of [1, 2, 3]) {
    const h = run(block("equ1", { over, bands: [{ on: true, shape: M.IMX_EQ_BELL, slope: 0, freq: 1000, gainDb: 0, q: 1 }] }), 4096, impulse).l;
    for (const f of sweep(20, 20000, 1.1)) assert.ok(Math.abs(measured(h, f)) < 1e-6, `${1 << over}×, ${f} Hz`);
    let sum = 0, centre = 0;
    for (let k = 0; k < h.length; k++) { sum += h[k]; centre += k * h[k]; }
    assert.ok(centre / sum / 48 < 0.1, `${1 << over}×: ${centre / sum} samples`);
  }
});

test("an oversampled dynamic EQ draws what it does, and reduces as much as one that is not", () => {
  const band = (i, o) => M.defaultEquipment("deq1").bands.map((b, k) => (k === i ? { ...b, on: true, ...o } : b));
  const at = [0, 1, 2, 3].map((over) => {
    const b = block("deq1", { over, bands: band(3, { freq: 2000, q: 1, threshDb: -30, ratio: 4, rangeDb: 24, attackMs: 5, releaseMs: 200 }) });
    const { l, chain } = run(b, FS, tone(2000, 0.5), 512);
    let peak = 0;
    for (let k = FS - 4800; k < FS; k++) peak = Math.max(peak, Math.abs(l[k]));
    return { out: 20 * Math.log10(peak / 0.5), gr: chain.readGr().deq1[3] };
  });
  for (const a of at.slice(1)) {
    assert.ok(Math.abs(a.out - at[0].out) < 0.25, `${a.out} against ${at[0].out}`);
    assert.ok(Math.abs(a.gr - at[0].gr) < 0.25);
  }
  // At rest it is its static gains: their curve is what the display has.
  const still = block("deq1", { over: 3, bands: band(1, { freq: 12000, q: 0.7, gainDb: 9, threshDb: 0 }) });
  const h = run(still, 8192, (k) => (k === 0 ? [0.001, 0.001] : [0, 0])).l.map((v) => v * 1000);
  const shown = new M.InstrumentChain(still);
  for (const f of sweep(30, 20000, 1.15)) assert.ok(Math.abs(measured(h, f) - shown.stageResponseDb("deq1", f)) < 0.001, `${f}`);
});

test("the mastering equaliser too: what it draws is what it does, on the pair and on a bus", () => {
  for (const eqOver of [0, 1, 2, 3]) {
    const p = normaliseMastering({ ...defaultMastering(), on: true, eqOn: true, eqOver });
    p.eq[2] = { on: true, type: EQ_PEAKING, freq: 13000, gainDb: 10, q: 0.8 };
    p.eq[3] = { on: true, type: EQ_HIGH_SHELF, freq: 16000, gainDb: -7, q: 0.7 };
    const n = 8192, c = P.masterChain(p), l = new Float32Array(n), r = new Float32Array(n);
    l[0] = 1;
    c.process(l, r, n);
    const curve = new MasterCurve(p);
    for (const f of sweep(25, 20000, 1.1)) assert.ok(Math.abs(measured(l, f) - curve.responseDb(f)) < 0.002, `${1 << eqOver}×, ${f}`);
    const bus = P.masterChain(p, FS, 3), d = new Float64Array(3 * n);
    d[2 * n] = 1;
    bus.processPlanar(d, n, n);
    for (const f of [100, 5000, 13000, 19000]) assert.ok(Math.abs(measured(d.subarray(2 * n), f) - curve.responseDb(f)) < 0.001);
    c.free(); bus.free();
  }
});

test("an oversampled chain does not depend on how its bus is cut, nor carries its past through a change of rate", () => {
  const b = {
    ...M.defaultImixBlock(1),
    equipment: {
      equ1: { ...M.defaultEquipment("equ1"), over: 3, bands: [{ on: true, shape: 2, slope: 0, freq: 9000, gainDb: 9, q: 2 }] },
      deq1: { ...M.defaultEquipment("deq1"), over: 2, bands: M.defaultEquipment("deq1").bands.map((x, i) => ({ ...x, on: i < 3, threshDb: -40 })) },
      comp: { ...M.defaultEquipment("comp"), feedback: true, bands: [{ ...M.defaultCompBand(), threshDb: -35, attackMs: 0.1, ratio: 20 }] },
    },
  };
  let s = 7;
  const noise = Float64Array.from({ length: 6000 }, () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; });
  const sig = (k) => [noise[k], noise[(k * 7) % 6000]];
  const whole = run(b, 6000, sig, 512), ragged = run(b, 6000, sig, 37);
  assert.deepEqual([...whole.l], [...ragged.l]);
  assert.deepEqual([...whole.r], [...ragged.r]);
  // Silence after a change of rate is silence: nothing of the old clock is left.
  const { chain } = run(block("equ1", { over: 1 }), 512, sig);
  chain.setBlock(block("equ1", { over: 3 }));
  const d = new Float64Array(1024);
  chain.process(d, 512, 0, 512, 125, true);
  assert.ok(d.every((v) => v === 0));
});

// ── feedback compression ────────────────────────────────────────────────────

const comp = (o) => normaliseMastering({ ...defaultMastering(), on: true, compOn: true, compThreshDb: -18, compReleaseMs: 50, ...o });
/** A steady level `db` into the compressor for `sec`; its output, dB. */
function held(p, db, sec) {
  const n = Math.round(sec * FS), c = P.masterChain(p);
  const l = new Float32Array(n).fill(10 ** (db / 20)), r = l.slice();
  c.process(l, r, n);
  const out = { db: l.map((v) => 20 * Math.log10(v)), lvl: c.compLvlDb, gr: c.compGrDb };
  c.free();
  return out;
}

test("feedback settles on the feed-forward curve: every ratio, knee and detector, the shortest attack too", () => {
  for (const compKneeDb of [0, 6, 24]) for (const compRatio of [1, 2, 20]) for (const compAttackMs of [0.1, 20]) for (const compDetector of [0, 1]) {
    for (const db of [-40, -20, -17, -6, 0]) {
      const [fwd, back] = [false, true].map((compFeedback) => held(comp({ compKneeDb, compRatio, compAttackMs, compDetector, compFeedback }), db, 1.2));
      assert.ok(Math.abs(fwd.db.at(-1) - back.db.at(-1)) < 1e-3, `knee ${compKneeDb}, 1:${compRatio}, ${compAttackMs} ms, ${db} dB: ${fwd.db.at(-1)} / ${back.db.at(-1)}`);
      // …and never goes past it on the way: the loop cannot oscillate.
      assert.ok(Math.min(...back.db.subarray(0)) > back.db.at(-1) - 1e-3);
    }
  }
});

test("feedback answers ratio times faster above the threshold, and reads its own output", () => {
  const reach = (compFeedback, compRatio) => {
    const { db } = held(comp({ compFeedback, compRatio, compKneeDb: 0, compThreshDb: -30, compAttackMs: 20 }), -6, 1);
    const total = db.at(-1) + 6;
    return db.findIndex((v) => (v + 6) / total >= 0.9);
  };
  for (const ratio of [2, 4, 10]) {
    const r = reach(false, ratio) / reach(true, ratio);
    assert.ok(Math.abs(r / ratio - 1) < 0.03, `1:${ratio} → ${r}`);
  }
  // −6 dB in, 1:4 over −18 dB: 9 dB off. Forward the detector hears −6; back, −15.
  assert.ok(Math.abs(held(comp({ compRatio: 4, compKneeDb: 0 }), -6, 1).lvl - -6) < 1e-4);
  const back = P.masterChain(comp({ compRatio: 4, compKneeDb: 0, compFeedback: true }));
  const buf = () => new Float32Array(FS).fill(10 ** (-6 / 20));
  back.process(buf(), buf(), FS);
  back.process(buf(), buf(), FS);
  assert.ok(Math.abs(back.compLvlDb - -15) < 1e-3, `${back.compLvlDb}`);
  back.free();
});

test("the chains' compressor has it in every band", () => {
  const bands = [1, 2, 3].map(() => ({ ...M.defaultCompBand(), threshDb: -40, ratio: 6, kneeDb: 0 }));
  const level = (feedback) => {
    const { l, chain } = run(block("comp", { feedback, bands, crossovers: [300, 3000] }), FS, tone(1000, 0.5), 512);
    let peak = 0;
    for (let k = FS - 480; k < FS; k++) peak = Math.max(peak, Math.abs(l[k]));
    return { db: 20 * Math.log10(peak), gr: chain.readGr() };
  };
  const fwd = level(false), back = level(true);
  assert.ok(Math.abs(fwd.db - back.db) < 1.5, `${fwd.db} / ${back.db}`);
  // The detector of the band the tone is in reads what comes out of it.
  assert.ok(fwd.gr.compLvl[1] > -8);
  assert.ok(Math.abs(back.gr.compLvl[1] - (fwd.gr.compLvl[1] + back.gr.comp[1])) < 1);
});

// ── the unison's centre ─────────────────────────────────────────────────────

const square = (depth, hz = 1) => ({ wave: M.IMX_LFO_SQUARE, retrigger: false, sync: false, rate: hz * M.FX16, depth });

test("an origin LFO at depth 0 is the unison there was, to the bit", () => {
  const sig = tone(440, 0.3);
  const plain = run(block("unis", { width: 1 }), 9600, sig, 128);
  const still = run(block("unis", { width: 1, detuneOriginLfo: square(0, 7), widthOriginLfo: square(0, 3) }), 9600, sig, 128);
  assert.deepEqual([...still.l], [...plain.l]);
  assert.deepEqual([...still.r], [...plain.r]);
});

test("the detune's origin moves every copy alike; the width's moves them across the stereo field", () => {
  // A square LFO holds the origin still. Two copies 50 cents either side of a
  // tone: with the centre at the whole spread they stand at 0 and +100. (At
  // 960 Hz a shifter's two taps, 12.5 ms apart, read it in step.)
  const at = (origin) => {
    const { l, chain } = run(block("unis", { voices: 2, detune: 50, width: 0, detuneOriginLfo: square(origin, 0.05) }), FS, tone(960, 0.5), 256);
    const line = (cents) => {
      const w = (2 * Math.PI * 960 * 2 ** (cents / 1200)) / FS;
      let re = 0, im = 0;
      for (let k = 0; k < FS; k++) { const v = l[k] * (1 - Math.cos((2 * Math.PI * k) / FS)); re += v * Math.cos(w * k); im += v * Math.sin(w * k); }
      return Math.hypot(re, im) / FS;
    };
    return { lines: [-50, 0, 50, 100].map((c) => line(c) > 0.1), now: chain.unisonNow() };
  };
  assert.deepEqual(at(0).lines, [true, false, true, false]);
  const up = at(1);
  assert.deepEqual(up.lines, [false, true, false, true]);
  assert.deepEqual([up.now.detuneOrigin, up.now.widthOrigin], [1, 0]);

  const sides = (origin) => {
    const sig = (k) => { const v = 0.5 * Math.sin((2 * Math.PI * 500 * k) / FS); return [v, v]; };
    const { l, r } = run(block("unis", { voices: 5, detune: 0, width: 0.5, widthOriginLfo: square(origin, 0.05) }), 9600, sig, 256);
    const e = (x) => x.reduce((a, v, k) => a + (k > 2400 ? v * v : 0), 0);
    return e(r) / e(l);
  };
  assert.ok(Math.abs(sides(0) - 1) < 0.02, `${sides(0)}`);
  assert.ok(sides(1) > 2, `to the right: ${sides(1)}`);
  // Past the side there is nowhere to go: the sound stays finite and whole.
  const wide = run(block("unis", { voices: 8, width: 1, widthOriginLfo: square(1, 0.05) }), 4800, tone(300, 0.5), 64);
  assert.ok(wide.l.every(Number.isFinite) && wide.r.every((v) => Math.abs(v) < 4));
});

test("an origin's random values are its own, not the detune's over again", () => {
  const rnd = { wave: M.IMX_LFO_RANDOM, retrigger: false, sync: false, rate: 40 * M.FX16, depth: 1 };
  const c = P.imixChain(block("unis", { detune: 50, width: 0.5, detuneLfo: { ...rnd, depth: 0.5 }, widthLfo: { ...rnd, depth: 0.5 }, detuneOriginLfo: rnd, widthOriginLfo: rnd }), FS, 2, true);
  const d = new Float64Array(2400).fill(0.1);
  const seen = [];
  for (let k = 0; k < 20; k++) { c.process(d.fill(0.1), 1200, 0, 1200, 125, true); seen.push(c.unisonNow()); }
  const dl = seen.map((u) => (u.curCents / 50 - 1) / 0.5), od = seen.map((u) => u.detuneOrigin), ow = seen.map((u) => u.widthOrigin);
  const differ = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 0.01).length;
  assert.ok(differ(dl, od) > 14 && differ(od, ow) > 14 && differ(dl, ow) > 14);
});

// ── the reverb's bands ──────────────────────────────────────────────────────

/** How long the reverb rings about `f` (seconds to fall 60 dB), from both
 *  channels over a third of an octave. */
function ring(h, f) {
  const from = Math.round(0.15 * FS), e = new Float64Array(h[0].length);
  for (const x0 of h) {
    for (const g of [0.84, 0.92, 1, 1.09, 1.19]) {
      let x = x0;
      for (let pass = 0; pass < 2; pass++) {
        const w = (2 * Math.PI * f * g) / FS, al = Math.sin(w) / 8.6, a0 = 1 + al;
        const b0 = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
        const y = new Float64Array(x.length);
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (let n = 0; n < x.length; n++) { const v = b0 * (x[n] - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x[n]; y2 = y1; y1 = v; y[n] = v; }
        x = y;
      }
      let sum = 0;
      for (let n = x.length - 1; n >= from; n--) { sum += x[n] * x[n]; e[n] += sum; }
    }
  }
  const at = (db) => { const g = e[from] * 10 ** (db / 10); let n = from; while (n < e.length && e[n] > g) n++; return n; };
  return ((at(-35) - at(-5)) / FS) * 2;
}
function tail(e, sec) {
  let s = 1;
  const noise = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  const { l, r } = run(block("verb", { dry: 0, ...e }), Math.round(sec * FS), (k) => (k < 4800 ? [noise(), noise()] : [0, 0]));
  return [l, r];
}
const bands = (...times) => times.map((time) => ({ time }));

test("the reverb rings as long as its picture says: low fast, high fast, the middle, or as it was", () => {
  const cases = {
    "one damping, as it was": {},
    "as it is inserted": M.insertedEquipment("verb"),
    "the lows go first": { dampOn: false, crossovers: [500, 2000, 8000], bands: bands(0.3, 1, 1, 1) },
    "the highs go first": { dampOn: false, crossovers: [500, 2000, 8000], bands: bands(1, 1, 0.5, 0.25) },
    "only the middle goes": { dampOn: false, crossovers: [400, 5000], bands: bands(1, 0.3, 1) },
    "both dampings": { dampOn: true, damping: 5000, lowDampOn: true, lowDamping: 60 },
  };
  for (const [name, e] of Object.entries(cases)) {
    const model = new M.ReverbDecay(block("verb", e).equipment.verb);
    const h = tail(e, 3.5);
    // Away from the crossovers, where the decay is one number over the third of an octave.
    for (const f of [100, 1000, 3500, 13000]) {
      const got = ring(h, f), want = model.rt60(f);
      assert.ok(Math.abs(got / want - 1) < 0.12, `${name}, ${f} Hz: ${got.toFixed(2)} s, drawn ${want.toFixed(2)} s`);
    }
  }
});

test("a band's multiplier is what it does to the decay there", () => {
  const e = (...t) => block("verb", { decay: 2, dampOn: false, crossovers: [200, 4000], bands: bands(...t) }).equipment.verb;
  const rt = (p, f) => new M.ReverbDecay(p).rt60(f);
  assert.ok(Math.abs(rt(e(1, 1, 1), 900) - 2) < 1e-3);
  assert.ok(Math.abs(rt(e(0.5, 1, 2), 25) - 1) < 0.02);
  assert.ok(Math.abs(rt(e(0.5, 1, 2), 900) - 2) < 0.1);
  assert.ok(Math.abs(rt(e(0.5, 1, 2), 19000) - 4) < 0.1);
});

test("no setting of the bands makes the reverb grow: the worst of them all die away", () => {
  const worst = [
    { decay: 0.1, crossovers: [2000, 2020, 2040.2], bands: bands(4.08, 0.2, 0.34, 5), size: 0.52 },
    { decay: 0.1, crossovers: [20, 20.2, 20.4], bands: bands(5, 0.56, 0.2, 3.2), size: 0.78 },
    { decay: 0.1, crossovers: [19000, 19500, 20000], bands: bands(5, 0.2, 5, 0.2), size: 1 },
    { decay: 0.3, crossovers: [700, 710, 720], bands: bands(0.2, 5, 0.2, 5), size: 1 },
  ];
  for (const e of worst) {
    const [l] = tail({ ...e, dampOn: false }, 3);
    let early = 0, late = 0;
    for (let k = 4800; k < 24000; k++) early = Math.max(early, Math.abs(l[k]));
    for (let k = l.length - 24000; k < l.length; k++) late = Math.max(late, Math.abs(l[k]));
    assert.ok(Number.isFinite(early) && late <= early * 0.1, `${JSON.stringify(e)}: ${early} then ${late}`);
  }
  // A line of the model never gains either, whatever it is asked for.
  let s = 31;
  const rnd = () => { s = (s * 48271) % 2147483647; return s / 2147483647; };
  for (let t = 0; t < 400; t++) {
    const n = 2 + Math.floor(rnd() * 3), xs = [];
    for (let x = 20 * 100 ** rnd(), k = 0; k < n - 1; k++, x *= 1.01 + (rnd() < 0.5 ? 0 : rnd() * 5)) xs.push(Math.min(x, 19990 + k));
    const p = M.normaliseEquipment("verb", { ...M.defaultEquipment("verb"), dampOn: false, size: rnd(), decay: 0.1 * 300 ** rnd(), crossovers: xs, bands: xs.concat(0).map(() => ({ time: 0.2 * 25 ** rnd() })) });
    const m = new M.ReverbDecay(p);
    for (const f of sweep(0.1, 23900, 1.2)) assert.ok(m.rt60(f) > 0, JSON.stringify(p));
  }
});

test("what the editor inserts rings as the reverb it used to insert did", () => {
  const was = new M.ReverbDecay(M.normaliseEquipment("verb", M.defaultEquipment("verb")));
  const now = new M.ReverbDecay(M.normaliseEquipment("verb", M.insertedEquipment("verb")));
  for (const f of sweep(30, 15000, 1.3)) assert.ok(Math.abs(now.rt60(f) / was.rt60(f) - 1) < 0.2, `${f.toFixed(0)} Hz: ${now.rt60(f)} / ${was.rt60(f)}`);
  for (const id of M.IMX_EQUIPMENT) if (id !== "verb") assert.deepEqual(M.insertedEquipment(id), M.defaultEquipment(id));
});
