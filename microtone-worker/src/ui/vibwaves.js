// The auto-vibrato's waveforms as the instrument editor offers them: each a
// shape AS IT PLAYS, from where it starts (engine spec §6.2), so the person
// picks what they hear and never sees the half-cycle bit (byte 186 bit 7, a
// patch's byte 30 bit 3) that two of each pair share a waveform through.
// A code is an LFO_WAVE code (core/engine/inst.js); `key` is the i18n key of
// its name, `glyph` its Motif Grid waveform.

import { LFO_WAVE } from "../../core/engine/inst.js";
import { MOTIF } from "../../core/fonts/motifglyphs.js";

const H = LFO_WAVE.HALF;

export const VIB_SHAPES = Object.freeze([
  { code: LFO_WAVE.SINE, key: "inst.vibSine", glyph: MOTIF.WAVE_SINE },
  { code: LFO_WAVE.SINE | H, key: "inst.vibSineDown", glyph: MOTIF.WAVE_SINE_DOWN },
  { code: LFO_WAVE.RAMP_DOWN, key: "inst.vibRampDown", glyph: MOTIF.WAVE_RAMP_DOWN },
  { code: LFO_WAVE.RAMP_DOWN | H, key: "inst.vibRampDownMid", glyph: MOTIF.WAVE_RAMP_DOWN_MID },
  { code: LFO_WAVE.RAMP_UP, key: "inst.vibRampUp", glyph: MOTIF.WAVE_RAMP_UP },
  { code: LFO_WAVE.RAMP_UP | H, key: "inst.vibRampUpMid", glyph: MOTIF.WAVE_RAMP_UP_MID },
  { code: LFO_WAVE.SQUARE, key: "inst.vibSquare", glyph: MOTIF.WAVE_SQUARE },
  { code: LFO_WAVE.SQUARE | H, key: "inst.vibSquareDown", glyph: MOTIF.WAVE_SQUARE_DOWN },
  { code: LFO_WAVE.SQUARE_UP, key: "inst.vibSquareUpOnly", glyph: MOTIF.WAVE_SQUARE_UP_ONLY },
  { code: LFO_WAVE.SQUARE_DOWN, key: "inst.vibSquareDownOnly", glyph: MOTIF.WAVE_SQUARE_DOWN_ONLY },
  { code: LFO_WAVE.RANDOM, key: "inst.vibRandom", glyph: MOTIF.WAVE_RANDOM },
  { code: LFO_WAVE.SMOOTH_RANDOM, key: "inst.vibSmoothRandom", glyph: MOTIF.WAVE_SMOOTH_RANDOM },
]);
