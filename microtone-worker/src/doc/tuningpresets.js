// The song tunings the Project tab names: "this note sounds at this many Hz".
//
// A TRACKER's is the pitch a module made in it plays at, and what its converter
// writes (vendor/converters/taud_common.py TUNING_*; convert.test.js pins the
// two). A converted sample's rate is written against 8363 Hz, so a tracker that
// reads such a sample at `rate` Hz on its C-4 is tuned to concert C9 × rate ÷ 8363.

import { TUNING_REF_C4_HZ, TUNING_DEFAULT_BASE_NOTE, TUNING_DEFAULT_FREQ_HZ } from "../../core/engine/constants.js";

const C4 = 0x5000, A4 = 0x5c00, C9 = 0xa000;
const tracker = (key, rate) => ({ key, note: C9, freq: TUNING_REF_C4_HZ * 32 * rate / 8363 });

export const TUNING_PRESETS = Object.freeze([
  tracker("proj.tuneFt2It", 8363),              // both play a sample at its own rate
  tracker("proj.tuneSt3", 14317056 / 1712),     // TECH.DOC: 14317056 over the period
  tracker("proj.tunePtPal", 3546895 / 428),     // Paula's clock over period 428
  tracker("proj.tunePtNtsc", 3579545 / 428),
  { key: "proj.tuneIso440", note: A4, freq: 440 },
  { key: "proj.tuneFrench435", note: A4, freq: 435 },
  { key: "proj.tunePhil452", note: A4, freq: 452 },
  { key: "proj.tunePow2C256", note: C4, freq: 256 },
  { key: "proj.tuneAak262", note: C4, freq: 262 },
  { key: "proj.tuneHyangak311", note: C4, freq: 311 },
  // What a song that states no tuning plays at, and what every module was
  // imported at before 5.5.0.
  { key: "proj.tuneTaud", note: TUNING_DEFAULT_BASE_NOTE, freq: TUNING_DEFAULT_FREQ_HZ },
]);

/** The preset that says note `base` sounds at `freq`, or -1. A song keeps its
 *  frequency as a Float32, so that is how the two are compared. */
export const tuningPresetOf = (base, freq) => TUNING_PRESETS.findIndex(
  (p) => p.note === base && Math.fround(p.freq) === Math.fround(freq));
