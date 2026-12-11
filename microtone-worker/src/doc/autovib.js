// Auto-vibrato's fade-in: ONE value, read as a time or as a depth step.
//
// A record (bytes 176 and 188) and an Ixmp patch (head bytes 27 and 29) carry
// two ways of fading the auto-vibrato in: FastTracker 2's SWEEP (full depth
// after that many ticks) and ImpulseTracker's RATE (the depth climbs by
// rate ÷ 256 a tick). The engine plays one of them: a non-zero sweep wins and
// the rate is then ignored (envelope.c te_advance_auto_vibrato). The editor
// therefore lets only one of them be non-zero — a "Time" or a "Depth" fade —
// so nothing it shows is silently refused: a project that arrives with both
// keeps its sweep and loses its rate, which changes nothing it plays.

import { TaudInst } from "../../core/engine/inst.js";
import { eachPatchIn } from "./volenv.js";

export const VIB_FADE_TIME = "time";
export const VIB_FADE_DEPTH = "depth";

/** Which fade a sweep/rate pair is. Both zero is "time" unless the person has
 *  just chosen "depth" and not moved the value yet (`heldDepth`): the editor
 *  remembers that choice only while the value is 0. */
export function vibFadeMode(sweep, rate, heldDepth = false) {
  if (sweep !== 0) return VIB_FADE_TIME;
  if (rate !== 0) return VIB_FADE_DEPTH;
  return heldDepth ? VIB_FADE_DEPTH : VIB_FADE_TIME;
}

/** The pair a slider value writes in `mode`: the other field is always 0. */
export function vibFadePair(mode, value) {
  return mode === VIB_FADE_DEPTH ? { sweep: 0, rate: value } : { sweep: value, rate: 0 };
}

/**
 * The pair after switching to `mode`, keeping how long the vibrato takes to
 * reach `depth` — the sweep's ticks are depth × 256 ÷ rate ticks of rate —
 * within 1…255 so the fade stays in the chosen mode. With no depth to reach,
 * the number moves across as it is. A value of 0 stays 0.
 */
export function switchVibFade(sweep, rate, depth, mode) {
  const from = vibFadeMode(sweep, rate);
  if (from === mode) return { sweep, rate };
  const value = from === VIB_FADE_DEPTH ? rate : sweep;
  if (value === 0) return { sweep: 0, rate: 0 };
  const moved = depth === 0 ? value : Math.min(255, Math.max(1, Math.round(depth * 256 / value)));
  return vibFadePair(mode, moved);
}

/** Record offsets of the sweep and the rate; their places in a patch's head. */
const REC_SWEEP = 176, REC_RATE = 188;
const PATCH_SWEEP = 27, PATCH_RATE = 29;

/** `record` with its rate cleared where its sweep is also set, or the SAME
 *  array (nothing to do, or a table metainstrument, whose bytes there are not
 *  the vibrato's). */
export function oneVibFadeRecord(record) {
  if (record[REC_SWEEP] === 0 || record[REC_RATE] === 0) return record;
  const inst = new TaudInst(0);
  inst.loadRecord(record);
  if (inst.isMeta) return record;
  const out = Uint8Array.from(record);
  out[REC_RATE] = 0;
  return out;
}

/** An Ixmp patch blob with every patch's rate cleared where its sweep is set;
 *  the SAME array when no patch has both. */
export function oneVibFadeBlob(blob) {
  if (blob === null) return blob;
  let out = blob;
  eachPatchIn(blob, (o) => {
    if (blob[o + PATCH_SWEEP] === 0 || blob[o + PATCH_RATE] === 0) return;
    if (out === blob) out = Uint8Array.from(blob);
    out[o + PATCH_RATE] = 0;
  });
  return out;
}
