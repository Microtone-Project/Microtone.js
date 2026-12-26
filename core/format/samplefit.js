// Fitting SoundFont samples into a Taud sample pool — the JavaScript twin of
// microtone-worker/vendor/converters/samplefit.py (TAUD_SOUND_ARCHIVE.md §9.4).
//
// A Taud sample is at most 65535 frames and a bank's samples share one pool
// of at most 256 MiB (item 427); a Taud Sound Archive keeps its samples as the SoundFont had them, and
// an import fits a program with the rules a .sf2 conversion fits a bank with
// (midi2taud build_sample_inst_bin calls the Python file). The two files are
// ONE set of rules: same branches, same arithmetic in the same order, Python's
// round() as roundEven, and test/node/samplefit.test.js runs both on the same
// samples and wants the same bytes. Change them together.
//
// fitSamples(samples, loopsOf, opts) works in place on objects of the shape
// samplefit.py describes: { data: Uint8Array (8-bit, $80 = zero), dataR:
// Uint8Array|null, rate, loopNative: [b, e]|null, oneShot?, name } gaining ratio,
// synthLoop ([b, e]|null) and synthDecay (seconds|null).
//
// `synthesize` (an option, absent in the Python twin) is the import's own way
// to make a sustain loop (minify-loop.js, recipe K): handed a window that would
// take the synthesized-loop path, it returns { chans, loop, curve, count,
// report } — the window's new samples, its loop, the volume/cutoff curves and
// the loop's count (ILup) — or null where it finds none, and the seam-matched
// loop and the ten-second decay below stay as the fallback. Without it the
// two files fit alike, to the byte (samplefit.test.js).

import { MINIFLOAT_LUT as MINUFLOAT_LUT } from "../engine/minifloat.js";

export const SAMPLE_LEN_LIMIT = 65535;
/** The largest pool (file format §3): a fit's budget unless told less. */
export const SAMPLEBIN_BYTES = 256 * 1024 * 1024;
export const SF2_RESAMPLE_FLOOR_HZ = 32000;
export const LOOP_KEEP_MIN = 0.5;
export const SF2_SYNTH_DECAY_SEC = 10.0;
export const SF2_LOOP_HINT = 8192;
export const SF2_LOOP_MIN_PERIOD = 512;
export const SF2_LOOP_MATCH_WIN = 256;
export const SF2_LOOP_MATCH_STEP = 2;
export const SF2_LOOP_COARSE_STEP = 32;
const ENV_FULL = 255;
const ENV_PRESENT_BIT = 0x2000;

const KAISER_BETA = 8.0;
const PHASES = 512;

/** To the nearest whole number, ties to even (Python's round). */
export function roundEven(x) {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1);
}

function besselI0(x) {
  let s = 1.0, t = 1.0, k = 1;
  for (;;) {
    t *= (x * x) / (4.0 * k * k);
    s += t;
    if (t < 1e-12 * s) return s;
    k++;
  }
}

// taud_common._windowed_sinc_table, keyed by the exact cutoff (as the Python
// one is), so a table is a function of its arguments and nothing else.
const sincTables = new Map();
function sincTable(cutoff, halfWidth) {
  const key = `${cutoff}:${halfWidth}`;
  let table = sincTables.get(key);
  if (table) return table;
  const nTaps = 2 * halfWidth;
  const invI0 = 1.0 / besselI0(KAISER_BETA);
  table = [];
  for (let p = 0; p < PHASES; p++) {
    const frac = p / PHASES;
    const row = new Float64Array(nTaps);
    let s = 0.0;
    for (let k = 0; k < nTaps; k++) {
      const x = (k - (halfWidth - 1)) - frac;
      const a = 2.0 * cutoff * x;
      const sinc = a === 0.0 ? 1.0 : Math.sin(Math.PI * a) / (Math.PI * a);
      const r = x / halfWidth;
      const win = besselI0(KAISER_BETA * Math.sqrt(Math.max(0.0, 1.0 - r * r))) * invI0;
      const c = sinc * win;
      row[k] = c;
      s += c;
    }
    const inv = s ? 1.0 / s : 1.0;
    for (let k = 0; k < nTaps; k++) row[k] = row[k] * inv;
    table.push(row);
  }
  if (sincTables.size > 64) sincTables.clear();
  sincTables.set(key, table);
  return table;
}

/** taud_common.resample_bandlimited: 8-bit samples by `ratio` (< 1 = down),
 *  a Kaiser-windowed sinc, clamped to 0…255. */
export function resampleU8(data, ratio) {
  if (data.length === 0 || ratio === 1.0) return data;
  const nIn = data.length;
  const nOut = Math.max(1, Math.trunc(nIn * ratio));
  const cutoff = 0.5 * Math.min(1.0, ratio);
  const halfWidth = Math.max(8, Math.min(24, roundEven(12.0 / Math.min(1.0, ratio))));
  const table = sincTable(cutoff, halfWidth);
  const out = new Uint8Array(nOut);
  const invRatio = 1.0 / ratio;
  const last = nIn - 1;
  const nTaps = 2 * halfWidth;
  for (let i = 0; i < nOut; i++) {
    const src = i * invRatio;
    const i0 = Math.trunc(src);
    const frac = src - i0;
    const row = table[Math.trunc(frac * PHASES) & (PHASES - 1)];
    const base = i0 - (halfWidth - 1);
    let acc = 0.0;
    for (let k = 0; k < nTaps; k++) {
      let idx = base + k;
      if (idx < 0) idx = 0;
      else if (idx > last) idx = last;
      acc += data[idx] * row[k];
    }
    const v = Math.trunc(acc + 0.5);
    out[i] = v < 0 ? 0 : (v > 255 ? 255 : v);
  }
  return out;
}

/** taud_common.loop_resample_ratio: `ratio` lowered so the shortest loop of
 *  `loops` stays a whole number of frames. */
export function loopResampleRatio(ratio, loops) {
  if (ratio === 1.0) return ratio;
  let shortest = Infinity;
  for (const lp of loops) {
    if (lp && lp[1] - lp[0] >= 2) shortest = Math.min(shortest, lp[1] - lp[0]);
  }
  if (shortest === Infinity) return ratio;
  const frames = Math.floor(shortest * ratio);
  return frames >= 2 ? frames / shortest : ratio;
}

/** taud_common.scale_loop: a loop once its sample was resampled by `ratio`
 *  into `length` frames — the start rounded, the length rounded once. */
export function scaleLoop(begin, end, ratio, length) {
  if (ratio === 1.0) return [begin, end];
  let n = Math.max(0, roundEven((end - begin) * ratio));
  let b = Math.max(0, roundEven(begin * ratio));
  if (b + n > length) {
    b = Math.max(0, length - n);
    n = Math.min(n, length - b);
  }
  return [b, b + n];
}

/** samplefit.synth_sustain_loop → [body, loopStart, loopEnd]. */
export function synthSustainLoop(data, cap, hint) {
  const keep = Math.min(data.length, cap);
  const W = SF2_LOOP_MATCH_WIN;
  const loopEnd = keep - W;
  const pMax = Math.min(hint, loopEnd);
  const pMin = Math.min(SF2_LOOP_MIN_PERIOD, pMax);
  if (loopEnd <= pMin) return [data.subarray(0, keep), Math.max(0, keep - 2), keep];
  const seamErr = (ls) => {
    let s = 0;
    for (let k = 0; k < W; k += SF2_LOOP_MATCH_STEP) {
      const d = data[ls + k] - data[loopEnd + k];
      s += d * d;
    }
    return s;
  };
  let bestP = pMin;
  let bestE = seamErr(loopEnd - bestP);
  for (let p = pMin + SF2_LOOP_COARSE_STEP; p <= pMax; p += SF2_LOOP_COARSE_STEP) {
    const e = seamErr(loopEnd - p);
    if (e < bestE) { bestE = e; bestP = p; }
  }
  const lo = Math.max(pMin, bestP - SF2_LOOP_COARSE_STEP);
  const hi = Math.min(pMax, bestP + SF2_LOOP_COARSE_STEP);
  for (let p = lo; p <= hi; p++) {
    const e = seamErr(loopEnd - p);
    if (e < bestE) { bestE = e; bestP = p; }
  }
  const loopStart = Math.max(0, Math.min(loopEnd - 2, loopEnd - bestP));
  return [data.subarray(0, keep), loopStart, loopEnd];
}

/** taud_common.nearest_minifloat: the minifloat index nearest `sec`. */
export function nearestMinifloat(sec) {
  if (sec <= 0.0) return 0;
  if (sec >= MINUFLOAT_LUT[255]) return 255;
  let lo = 0, hi = 255;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (MINUFLOAT_LUT[mid] < sec) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(MINUFLOAT_LUT[lo - 1] - sec) < Math.abs(MINUFLOAT_LUT[lo] - sec)) return lo - 1;
  return lo;
}

/** samplefit.synth_decay_vol_env: the peak → 0 envelope a synthesized loop
 *  plays under. → { loop, sustain, nodes: 25 × [value, minifloat] } */
export function synthDecayVolEnv(decaySec) {
  const DROP_CB = 360.0;
  const n = Math.max(3, Math.min(8, 2 + roundEven(decaySec / 2.0)));
  const seg = decaySec / n;
  const pts = [[ENV_FULL, seg]];
  for (let i = 1; i < n; i++) {
    const v = roundEven(ENV_FULL * 10.0 ** (-(DROP_CB * (i / n)) / 200.0));
    pts.push([Math.max(1, Math.min(ENV_FULL, v)), seg]);
  }
  pts.push([0, 0.0]);
  const nodes = pts.slice(0, 25).map(([v, d]) => [v, nearestMinifloat(d)]);
  while (nodes.length < 25) nodes.push([0, 0]);
  return { loop: ENV_PRESENT_BIT, sustain: 0, nodes };
}

function rescaleRight(ms, transform) {
  if (!ms.dataR || ms.dataR.length === 0) return;
  const r = transform(ms.dataR);
  const n = ms.data.length;
  if (r.length >= n) ms.dataR = r.subarray(0, n);
  else {
    const out = new Uint8Array(n).fill(0x80);
    out.set(r);
    ms.dataR = out;
  }
}

/**
 * samplefit.fit_samples: every sample to the 65535-frame cap, then all of them
 * together into `budget` bytes. In place. Returns what the last step resampled
 * them all by, 1 where they fitted without it.
 * @param samples  [{data, dataR, rate, loopNative, oneShot?, name}] (ratio, synthLoop,
 *                 synthDecay set here)
 * @param loopsOf  (sample) → iterable of [begin, end], every loop an
 *                 instrument plays out of it, in its native frames
 */
export function fitSamples(samples, loopsOf, { budget = SAMPLEBIN_BYTES, forceSynthLoop = false, log = null, synthesize = null } = {}) {
  for (const ms of samples) {
    ms.ratio ??= 1.0;
    ms.synthLoop ??= null;
    ms.synthDecay ??= null;
    if (synthesize) { ms.synthCurve ??= null; ms.synthCount ??= null; }
  }
  const loops = (ms) => (ms.synthLoop !== null ? [ms.synthLoop]
    : [...loopsOf(ms)].map(([b, e]) => [b * ms.ratio, e * ms.ratio]));

  for (const ms of samples) {
    const nativeLen = ms.data.length;
    if (nativeLen <= SAMPLE_LEN_LIMIT) continue;
    const rFit = SAMPLE_LEN_LIMIT / nativeLen;
    const rateFit = ms.rate * rFit;
    const r32 = SF2_RESAMPLE_FLOOR_HZ / ms.rate;
    const ls32 = ms.loopNative ? roundEven(ms.loopNative[0] * r32) : 0;
    const le32 = ms.loopNative ? roundEven(ms.loopNative[1] * r32) : 0;

    const fitWhole = () => {
      const r = loopResampleRatio(rFit, loops(ms));
      ms.data = resampleU8(ms.data, r);
      rescaleRight(ms, (d) => resampleU8(d, r));
      ms.ratio *= r;
    };
    // → the report of the loop `synthesize` made, or null: the old way
    const synthPath = (decay = true) => {
      const k = synthesize ? synthesize(ms) : null;
      if (k) {
        ms.data = k.chans[0];
        if (ms.dataR) ms.dataR = k.chans[1] ?? null;
        ms.synthLoop = k.loop;
        ms.synthDecay = null;
        ms.synthCurve = k.curve;
        ms.synthCount = k.count;
        return k.report;
      }
      ms.data = resampleU8(ms.data, r32);
      ms.ratio *= r32;
      const [body, ls, le] = synthSustainLoop(ms.data, SAMPLE_LEN_LIMIT, SF2_LOOP_HINT);
      ms.data = body;
      rescaleRight(ms, (d) => resampleU8(d, r32));
      ms.synthLoop = [ls, le];
      ms.synthDecay = decay ? SF2_SYNTH_DECAY_SEC : null;
      return null;
    };

    if (ms.oneShot) {
      // it plays to its end: nothing of it may be cut, at any rate
      fitWhole();
      log?.(`'${ms.name}' ${nativeLen} frames, a one-shot: resampled whole to fit`);
    } else if (rateFit >= SF2_RESAMPLE_FLOOR_HZ) {
      fitWhole();
      log?.(`'${ms.name}' ${nativeLen} frames: resampled whole to fit`);
    } else if (!ms.loopNative) {
      const k = synthPath();
      log?.(`'${ms.name}' ${nativeLen} frames, unlooped: ${k ?? "32 kHz, synthesized loop and decay"}`);
    } else if (le32 <= SAMPLE_LEN_LIMIT - 2) {
      const r = loopResampleRatio(r32, loops(ms));
      const resampled = resampleU8(ms.data, r);
      ms.ratio *= r;
      ms.data = resampled.subarray(0, SAMPLE_LEN_LIMIT);
      rescaleRight(ms, (d) => resampleU8(d, r).subarray(0, SAMPLE_LEN_LIMIT));
      log?.(`'${ms.name}' ${nativeLen} frames, looped: 32 kHz, first ${ms.data.length} frames`);
    } else if (forceSynthLoop) {
      const k = synthPath();
      log?.(`'${ms.name}' ${nativeLen} frames, far loop: ${k ?? "32 kHz, synthesized loop and decay"}`);
    } else if (le32 - ls32 > 0 && (SAMPLE_LEN_LIMIT - ls32) >= LOOP_KEEP_MIN * (le32 - ls32)) {
      const k = synthPath(false);
      log?.(`'${ms.name}' ${nativeLen} frames, loop just past the cap: ${k ?? "32 kHz, synthesized loop"}`);
    } else {
      fitWhole();
      log?.(`'${ms.name}' ${nativeLen} frames, far loop: resampled whole to fit`);
    }
  }

  let total = 0;
  for (const ms of samples) total += ms.data.length + (ms.dataR ? ms.dataR.length : 0);
  if (total > budget) {
    const g = budget / total;
    log?.(`the samples take ${total} bytes: all resampled by ${g.toFixed(4)}`);
    for (const ms of samples) {
      const r = loopResampleRatio(g, loops(ms));
      ms.data = resampleU8(ms.data, r);
      rescaleRight(ms, (d) => resampleU8(d, r));
      ms.ratio *= r;
      if (ms.synthLoop !== null) ms.synthLoop = scaleLoop(ms.synthLoop[0], ms.synthLoop[1], r, ms.data.length - 1);
    }
    return g;
  }
  return 1;
}
