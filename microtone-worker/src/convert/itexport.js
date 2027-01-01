// Export a song as an Impulse Tracker module (item 268) — the inverse of
// vendor/converters/it2taud.py. Taud's instrument record began as IT's, so
// most of the way back is the importer read backwards: envelopes, New Note
// Actions, duplicate checks, pitch-pan, swings, filters and the effect column
// all have an IT word. What IT lacks is made up for, best effort:
//
// - MICROTONES. An IT note is a whole semitone, and a sample's C-5 speed is
//   the only pitch IT lets a file choose freely. So every note is split into
//   the nearest semitone (the KEY the pattern shows) and what is left over
//   (the FRACTION), and the fraction goes into a copy of the sample header
//   whose C-5 speed is detuned by it (the copies share one set of sample data).
//   An instrument's keyboard maps each key to its own sample, so one IT
//   instrument holds one fraction per key: a tuning with twelve notes to the
//   octave fits in one, and only a key that is played at two different
//   fractions makes a second instrument (a VARIANT) necessary. A song's tuning
//   off standard pitch detunes every sample the same way.
// - VELOCITY LAYERS. IT has no velocity, so an Ixmp key map whose patches are
//   split by volume becomes one IT instrument per volume band the song plays,
//   the band chosen from the note's volume — while the module has room for
//   them (Impulse Tracker's 99); otherwise every band plays the loudest one.
// - RELEASE, Taud's fifth New Note Action: a key-off that jumps to the
//   envelope's release. IT's plays the rest of the decay first, so a note let
//   go early fades out instead, for as long as its release lasts.
// - ZONES WITH ENVELOPES OF THEIR OWN, and that fade-out: IT keeps one volume
//   envelope and one fade-out per instrument, so an instrument whose notes need
//   several becomes several, where that can be heard (itshapes.js).
// - METAINSTRUMENTS (layered, FM, formant) and the OPL and PSG chips are
//   RENDERED: one held note per octave they are played in, bounced through the
//   engine (modchip.js) into samples on a keyboard map.
// - SOUNDFONT PARAMETERS. A SoundFont filter (cents, centibels) becomes IT's
//   cutoff and resonance by the frequencies they mean; per-zone pan,
//   pitch and filter envelopes and filters, which IT keeps per instrument, come
//   from the zone the song plays most; an initial attenuation becomes the sample's global volume.
//
// Mixing chains (IMix) and the mastering chain are dropped, with a warning.
//
// Only two things stop an export (ERRORS): a version-3 (surround) project and
// a tone-slide mode IT does not have (linear frequency); and, past those, the
// format's own limits — orders, patterns, instrument and sample numbers.
// Everything else is a WARNING: {code, args, count, where}, worded by the UI.
//
// Pure: no DOM. Runs in Node too (tools/taud2it.js).

import { EffectOp, tuningRatioOf, attenGainOf } from "../../core/engine/tables.js";
import { MIDDLE_C } from "../../core/engine/constants.js";
import { minifloatToDouble } from "../../core/engine/minifloat.js";
import {
  patchVibratoInherits, patchIsStereo, envPresent, LFO_WAVE, LFO_COMMAND_WIDE, lfoWaveOfCommand, volLow, volHigh, ZONE_VOL_MAX,
} from "../../core/engine/inst.js";
import { unescapeName } from "../../core/format/names.js";
import { isDefaultMastering } from "../../core/format/mastering-section.js";
import { ILUP_RECORD, LOOP_PINGPONG, PHASE_ALWAYS, PHASE_HELD, PHASE_RELEASED } from "../../core/format/loops-section.js";
import { cueInfo } from "../doc/document.js";
import { narrowedForExport, widenVolume } from "../doc/upgrade.js";
import {
  findings, opChar, hex, playedCues, playedRows, median, latin1, vol64, arpSemitones, arpOffsets,
  onTwelveToneGrid, LanePitch, songCommand, loopsIn, settleLoops, takeRest,
} from "./modexport.js";
import { laneGlides, GlideDebt } from "./glides.js";
import { cutIsNearer, goesRound, hasRelease, planShapes } from "./itshapes.js";
import { inTempo } from "./moduletempo.js";
import { inPlayOrder, rowsImpulseTracker, walkOf } from "./playorder.js";
import { bounceImage, referenceSlot, referenceLevel, bounceChipInstrument } from "./modchip.js";
import { volEnvValue63 } from "../doc/volenv.js";

export const IT_CHANNELS = 64;
/** Orders a module plays; the list carries one more, the end marker. */
export const IT_ORDERS = 255;
/** Schism Tracker's and OpenMPT's limit; Impulse Tracker itself stops at 200. */
export const IT_PATTERNS = 240;
/** Instrument and sample numbers are bytes (a keyboard entry names a sample in one). */
export const IT_SLOTS = 255;
/** What Impulse Tracker's own editor reaches. */
export const IT_CLASSIC = 99;
const IT_CLASSIC_PATTERNS = 200;
/** The fewest rows its editor gives a pattern, and its play screen can take:
 *  that shows the rows played before the current one and after it, up to 5 and 6
 *  as it opens, 22 and 23 at its largest, and of a pattern with fewer it reads on
 *  into other memory and writes over the program (IT_DISPL.ASM GetBeforeRows,
 *  `Sub AX, CX`, GotoRow; IT.EXE 2.14p3 dies of 3 or 4 rows at most timings). */
const IT_CLASSIC_ROWS = 32;
const IT_MESSAGE_MAX = 8000;

const SEMITONE = 4096 / 12;
const IT_C5 = 60;                       // IT C-5 ≡ Taud C4, as it2taud anchors it
const IT_KEYS = 120;
/** Fractions closer than this (in 4096-TET units, ~0.4 cents) are one pitch:
 *  a 12-TET note is rounded to the unit, so it sits up to ⅔ unit off the grid. */
const FRACTION_TOLERANCE = 1.5;
const TUNING_TOLERANCE_CENTS = 3;
const BPM_MIN = 32, BPM_MAX = 255;
const C5_SPEED_MAX = 9999999;
const ENV_TICK_MAX = 9999;
/** Octaves a rendered instrument is bounced at, at most. */
const MAX_BOUNCES = 8;
/** A rendered instrument that sustains and has no fadeout of its own fades
 *  over this many IT units (1024 ÷ 64 = 16 ticks) once released. */
const RENDERED_FADEOUT = 64;
/**
 * When a song needs more samples or instruments than a module has numbers
 * for, the export is run again a step coarser: first the instruments the
 * song never plays stay behind, then every velocity layer plays its loudest, then the fractions are rounded to these many cents —
 * the last step, a semitone, leaves none at all.
 */
const FRACTION_STEPS_CENTS = [2, 5, 10, 25, 100];

/** The next coarser attempt after `opts`, or null when there is none. */
function coarser(opts) {
  if (!opts.dropUnused) return { ...opts, dropUnused: true };
  if (!opts.mergeBands) return { ...opts, mergeBands: true };
  const next = (opts.coarsen ?? 0) + 1;
  return next <= FRACTION_STEPS_CENTS.length ? { ...opts, coarsen: next } : null;
}

const OP = EffectOp;
const NOTE_KEYOFF = 1, NOTE_CUT = 2, NOTE_FADE = 3, NOTE_FAST_FADE = 4;
const SEL_SET = 0, SEL_UP = 1, SEL_DOWN = 2;
const IT_NOTE_OFF = 255, IT_NOTE_CUT = 254, IT_NOTE_FADE = 246;
/** S $Dxny's actions that end a note, by $n: key-off, cut, (none,) fade, lift. */
const NOTE_ENDS = [IT_NOTE_OFF, IT_NOTE_CUT, undefined, IT_NOTE_FADE, IT_NOTE_OFF];
/** An IT effect letter as its command number (A = 1). */
const fx = (letter) => letter.charCodeAt(0) - 64;

// ── effects ─────────────────────────────────────────────────────────────────

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Python's round(): halves to even, as it2taud rounds. */
const roundHalfEven = (x) => {
  const r = Math.round(x);
  return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/**
 * IT's 0…64 for a Taud 0…63 (a pan, an envelope's volume): of the IT values
 * the importer reads as `p` (round-half-even of v × 63/64), the one nearest
 * `p` itself — so the centre (32), both ends and every imported value come
 * back as they went in.
 */
const IT64 = Array.from({ length: 64 }, (_, p) => {
  let best = -1;
  for (let v = 0; v <= 64; v++) {
    if (roundHalfEven((v * 63) / 64) === p && (best < 0 || Math.abs(v - p) < Math.abs(best - p))) best = v;
  }
  return best;
});
const it64 = (p) => IT64[clamp(p, 0, 63)];

/** A byte nibble-repeated by the importer ($xx = x × $11), read back. */
function nibbleOf(b, rounded) {
  if (b === 0) return 0;
  const x = clamp(Math.round(b / 17), 1, 15);
  if (x * 17 !== b) rounded();
  return x;
}

const J_SEMI = [0x00, 0x01, 0x03, 0x04, 0x05, 0x07, 0x08, 0x09,
  0x0b, 0x0c, 0x0d, 0x0f, 0x10, 0x11, 0x13, 0x14];

function semitonesOf(b, rounded) {
  const x = Math.min(15, Math.round(b * 0.75));
  if (J_SEMI[x] !== b) rounded();
  return x;
}

/**
 * Taud's tremor I $xxyy (on $xx + 1 ticks, off $yy + 1) as IT's Ixy. The
 * export does not set Old Effects, so IT plays x ticks on and y off
 * (IT_M_EFF.INC InitCommandI, CommandI): x = $xx + 1, at
 * most 15. I $0000 is the recall, IT's I00.
 */
function tremorOf(a, rounded) {
  if (a === 0) return 0;
  const on = ((a >>> 8) & 0xff) + 1, off = (a & 0xff) + 1;
  if (on > 15 || off > 15) rounded();
  return (Math.min(on, 15) << 4) | Math.min(off, 15);
}

/** A byte that is `unit` for each of an IT nibble, rounded half up, as that
 *  nibble: at least 1 for anything, since a 0 is a recall. */
function nibbleBy(byte, unit, rounded) {
  if (byte === 0) return 0;
  const x = clamp(Math.round(byte / unit), 1, 15);
  if (Math.floor(x * unit + 0.5) !== byte) rounded();
  return x;
}

/** Taud's H/U argument as IT's $xy: the speed is a repeated nibble, and IT's
 *  vibrato swings 1/16 semitone for each of its depth (it2taud). */
const VIBRATO_DEPTH_UNIT = ((4096 / 192) * 64) / 127;
/** `hu` is Taud's H/U memory: a zero byte is written out from it. Both keep
 *  one for H, U and K, but Taud the byte, which each reads in its own scale,
 *  and IT the swing, so that its U00 after an H bends as far as the H. */
function vibratoOf(a, hu, unit, rounded) {
  if (a === 0) rounded = () => {};        // a recall was counted where it was set
  hu.speed = (a >>> 8) & 0xff || hu.speed;
  hu.depth = a & 0xff || hu.depth;
  return (nibbleOf(hu.speed, rounded) << 4) | nibbleBy(hu.depth * (hu.wide ? 4 : 1), unit, rounded);
}

/** Taud's W argument (its high byte) as IT's: a step of its 0…128 is two of
 *  Taud's 0…255. Two nibbles are a fine slide in both, but $FF, up in Taud
 *  and down in IT. */
function globalSlideOf(v, rounded) {
  const up = v >>> 4, down = v & 0xf, half = (n) => nibbleBy(n, 2, rounded);
  if (up === 0 || down === 0) return (half(up) << 4) | half(down);
  if (down === 0xf) return (half(up) << 4) | 0xf;
  return up === 0xf ? 0xf0 | half(down) : v;
}

/** Taud's Y argument as IT's: a quarter of the vibrato's pace, 2 of 64 a depth.
 *  With the `random` shape both speeds are the ticks a value is held. */
function panbrelloOf(a, rounded, random) {
  return (nibbleBy((a >>> 8) & 0xff, random ? 1 : 17 / 4, rounded) << 4) | nibbleBy(a & 0xff, 8, rounded);
}

/** Taud's tremolo as IT's Rxy: the depth is 8 of Taud's for each of IT's
 *  (it2taud), whose tremolo is half as deep as a repeated nibble's. */
function tremoloOf(a, rounded) {
  return (nibbleOf((a >>> 8) & 0xff, rounded) << 4) | nibbleBy(a & 0xff, 8, rounded);
}

/** A pan step of Taud's 0…255 as one of IT's 0…64, at least one. */
function panStepOf(step, rounded) {
  const x = clamp(Math.round(step / 4), 1, 15);
  if (x * 4 !== step) rounded();
  return x;
}

/** Taud's P $xy00, in 255ths, as IT's Pxy, in 64ths: the same forms. */
function panSlideOf(b, rounded) {
  const x = b >>> 4, y = b & 0xf;
  const step = (n) => panStepOf(n, rounded);
  if (b === 0) return 0;
  if (y === 0) return step(x) << 4;
  if (x === 0) return step(y);
  if (y === 0xf) return (step(x) << 4) | 0xf;
  return x === 0xf ? 0xf0 | step(y) : null;
}

/**
 * A coarse E/F slide. Linear songs: Taud units ÷ 64/3 (IT's 1/16 semitone);
 * Amiga songs: period units, as they came. Never 0, which in IT is a recall.
 */
function coarseSlide(letter, a, linear, rounded) {
  let x = linear ? Math.round((a * 3) / 64) : a;
  if (linear && Math.abs((x * 64) / 3 - a) > 0.5) rounded();
  if (x < 1) { x = 1; rounded(); }
  if (x > 0xdf) { x = 0xdf; rounded(); }  // $E0 and up are the fine forms
  return { fx: letter, arg: x };
}

/** A fine (once-per-row) slide of `m` units: IT's fine form is the coarse
 *  unit once (EFx = 4 × EEx), its extra-fine a quarter of it. */
function fineSlide(letter, m, linear, rounded) {
  if (!linear) {
    if (m > 15) rounded();
    return { fx: letter, arg: 0xf0 | clamp(m, 1, 15) };
  }
  const quarters = Math.round((m * 3) / 16);
  if (Math.abs((quarters * 16) / 3 - m) > 0.5) rounded();
  if (quarters % 4 === 0 && quarters / 4 <= 15 && quarters > 0) return { fx: letter, arg: 0xf0 | (quarters / 4) };
  if (quarters >= 1 && quarters <= 15) return { fx: letter, arg: 0xe0 | quarters };
  rounded();
  return { fx: letter, arg: 0xf0 | clamp(Math.round(quarters / 4), 1, 15) };
}

/** Impulse Tracker's LFO waveform (S3x/S4x/S5x, a sample's Vit) for a Taud
 *  LFO_WAVE code: IT's sine (up first), ramp down (from the crest), square (up
 *  only) and random are Taud's exactly; every other shape is the nearest (the
 *  smooth random IT's random), and `exact` false. */
function itLfoWave(wave) {
  const W = LFO_WAVE;
  switch (wave) {
    case W.SINE: return { x: 0, exact: true };
    case W.RAMP_DOWN: return { x: 1, exact: true };
    case W.SQUARE_UP: return { x: 2, exact: true };
    case W.RANDOM: case W.RANDOM | W.HALF: return { x: 3, exact: true };
  }
  const shape = wave & 7;
  if (shape === W.SMOOTH_RANDOM) return { x: 3, exact: false };   // IT's random, unsmoothed
  return { x: shape === W.SINE ? 0 : shape === W.RAMP_DOWN || shape === W.RAMP_UP ? 1 : 2, exact: false };
}

/**
 * What a row's slides, glides and vibratos come to in IT's numbers.
 *
 * With linear slides they are pitch, as Taud's G and H are: 1/16 semitone a
 * tick, 1/16 semitone of swing. With Amiga slides Impulse Tracker counts all of
 * them in periods of the FREQUENCY the sample plays at (PitchSlideUpAmiga), so
 * the sample's C5Speed is in it: `scale`, against 8363. Taud's E and F count
 * periods of the written note, its G and H pitch. `at` is the pitch the row
 * starts at and `ticks` those a slide moves on.
 */
function motionOf(linear, st, at, ticks) {
  if (linear) {
    return { porta: (speed) => clamp(Math.round((speed * 3) / 64), 1, 0xff), vibrato: VIBRATO_DEPTH_UNIT, slide: null };
  }
  const units = 4096 * Math.log2(st.scale), pitch = (at ?? MIDDLE_C) + units;
  return {
    porta: (speed, rounded = () => {}) => {
      const lane = new LanePitch();
      lane.strike(pitch);
      if (st.goal !== null) lane.goal = st.goal + units;
      return lane.porta(speed, ticks, st.slide, rounded);
    },
    // One period of swing, in H's depth (it2taud's period_depth).
    vibrato: ((4096 / Math.LN2) * 64) / 127 / LanePitch.period(pitch),
    slide: (by, once, rounded, more = 0) => periodSlide(by / st.scale, ticks, once, st, rounded, more / st.scale),
  };
}

/**
 * One row of E or F with Amiga slides: `by` periods (+ = up) on each of
 * `ticks`, or `once`. As Exx, or fine where that says it better: EFx a period,
 * EEx a quarter of one. Taud's own are whole numbers of ITS periods, so a whole
 * one of IT's that rounds to the same is meant, not the quarters beside it.
 * `st.rest` is what the rounding left for the next.
 */
function periodSlide(by, ticks, once, st, rounded, more = 0) {
  const n = once ? 1 : ticks, want = by * n + more + st.rest, size = Math.abs(want), quarters = Math.round(size * 4);
  let arg = 0, went = 0;
  const run = (over) => { const x = clamp(Math.round(size / over), 1, 0xdf); arg = x; went = x * over; };
  const whole = Math.round(size);
  if (!once && ticks > 0 && Math.round(size / ticks) >= 1) run(ticks);
  else if (whole >= 1 && whole <= 15 && size >= 0.75 && Math.abs(whole - size) * st.scale <= 0.5) { went = whole; arg = 0xf0 | whole; }
  else if (quarters > 0 && quarters <= 15 && quarters % 4 !== 0) { arg = 0xe0 | quarters; went = quarters / 4; }
  else if (quarters > 0 && Math.round(size) <= 15) { went = Math.round(size); arg = 0xf0 | went; }
  else if (quarters > 0 && ticks > 0) run(ticks);
  else if (quarters > 0) { arg = 0xff; went = 15; }
  st.rest = want - Math.sign(want) * went;
  if (Math.abs(st.rest) > 0.25 * Math.max(1, n)) rounded();
  return arg === 0 ? null : { fx: fx(want > 0 ? "F" : "E"), arg };
}

/** The volume column's g0…g9 (193…202) that glides at Gxx `s`, or −1. Its own
 *  nine speeds, and 0 for the channel's last E, F or G, which are one memory:
 *  the module is written without Compatible Gxx (IT_M_EFF.INC InitCommandG).
 *  An E or F on the row itself is that memory by the time the column's glide
 *  reads it, on each tick (VolumeCommandG), whatever the column says. */
const PORTA_COLUMN = [0, 1, 4, 8, 16, 32, 64, 96, 128, 255];
function portaColumn(s, main, st) {
  if ((main.fx === fx("E") || main.fx === fx("F")) && main.arg !== 0) return main.arg === s ? 193 : -1;
  if (st.slide === s) return 193;
  const i = PORTA_COLUMN.indexOf(s);
  return i < 1 ? -1 : 193 + i;
}

/** The semitone past `note`, up (`way` 1) or down (−1). */
function semitonePast(note, way) {
  const semis = ((note - MIDDLE_C) * 12) / 4096;
  return MIDDLE_C + ((way > 0 ? Math.ceil(semis) : Math.floor(semis)) * 4096) / 12;
}

/**
 * A glide at Gxx `s` beside what a row already has: in the effect column where
 * that is free, as an L over a volume slide, else in the volume column. Returns
 * {main, vc}, or null where there is no room.
 */
function placeGlide(s, main, vc, st) {
  if (main === null) return { main: { fx: fx("G"), arg: s }, vc };
  if (main.fx === fx("D") && st.slide === s) return { main: { fx: fx("L"), arg: main.arg }, vc };
  const column = vc < 0 ? portaColumn(s, main, st) : -1;
  return column < 0 ? null : { main, vc: column };
}

/**
 * The IT effect for a cell's effect column, {fx, arg}, or null for none.
 * `st.mem` resolves the recalls IT keeps differently: Taud's D, K and L each
 * have a private memory, IT's three share one. `ctx.drop(code)` reports an
 * effect IT has no word for, `ctx.rounded()` an argument that does not
 * survive exactly.
 */
function effectColumn(cell, st, ctx) {
  const op = cell.fx, a = cell.arg;
  const hi = (a >>> 8) & 0xff, lo = a & 0xff;
  const { rounded, drop, linear, motion } = ctx;
  switch (op) {
    case 0: return null;
    case OP.OP_1:
      // Global behaviour flags: a module's slide mode is the header's.
      if ((hi & 3) === ctx.toneMode) return null;
      drop("1");
      return null;
    case OP.OP_A:
      return hi === 0 ? null : { fx: fx("A"), arg: hi };
    case OP.OP_B:
      if (a > 0xff) rounded();
      return { fx: fx("B"), arg: Math.min(a, 0xff) };
    case OP.OP_C:
      if (a > 0xff) rounded();
      return { fx: fx("C"), arg: Math.min(a, 0xff) };
    case OP.OP_D:
    case OP.OP_K:
    case OP.OP_L: {
      const key = op === OP.OP_D ? "d" : op === OP.OP_K ? "k" : "l";
      const v = hi !== 0 ? hi : st.mem[key];
      if (hi !== 0) st.mem[key] = hi;
      const letter = op === OP.OP_D ? "D" : op === OP.OP_K ? "K" : "L";
      // After a U, IT's K would bend a quarter as far as Taud's: the vibrato
      // as an H, and the slide for the volume column.
      if (op === OP.OP_K && st.hu.fine) {
        st.hu.fine = false;
        return { fx: fx("H"), arg: vibratoOf(0, st.hu, motion.vibrato, rounded), slide: v };
      }
      if (v === 0) return op === OP.OP_D ? null : op === OP.OP_K ? { fx: fx("H"), arg: 0 }
        : { fx: fx("G"), arg: st.mem.g === 0 ? 0 : motion.porta(st.mem.g) };
      return { fx: fx(letter), arg: v };
    }
    case OP.OP_E:
    case OP.OP_F: {
      const letter = fx(op === OP.OP_E ? "E" : "F");
      // E and F share a memory in both, but IT's G is in it too: written out.
      const v = a !== 0 ? a : st.mem.ef;
      st.mem.ef = v;
      if (v === 0) return { fx: letter, arg: 0 };
      const told = a !== 0 ? rounded : () => {};      // a recall was counted where it was set
      if (motion.slide) {
        const fine = (v & 0xf000) === 0xf000, by = (fine ? v & 0x0fff : v) * (op === OP.OP_F ? 1 : -1);
        return motion.slide(by, fine, told, cell.rest);
      }
      if ((v & 0xf000) === 0xf000) {
        const m = v & 0x0fff;
        return m === 0 ? null : fineSlide(letter, m, linear, told);
      }
      return coarseSlide(letter, v, linear, told);
    }
    case OP.OP_G: {
      if (a !== 0) st.mem.g = a;
      if (st.mem.g === 0) return { fx: fx("G"), arg: 0 };
      const s = motion.porta(st.mem.g, a !== 0 ? rounded : undefined);
      if (linear && a !== 0 && Math.round((s * 64) / 3) !== a) rounded();
      return { fx: fx("G"), arg: s };
    }
    case OP.OP_H: case OP.OP_U:
      st.hu.fine = op === OP.OP_U;
      return { fx: fx(op === OP.OP_U ? "U" : "H"), arg: vibratoOf(a, st.hu, motion.vibrato, rounded) };
    case OP.OP_R: return { fx: fx("R"), arg: tremoloOf(a, rounded) };
    case OP.OP_I: return { fx: fx("I"), arg: tremorOf(a, rounded) };
    case OP.OP_Y: return { fx: fx("Y"), arg: panbrelloOf(a, rounded, st.panRandom) };
    case OP.OP_J: {
      if (cell.arp !== undefined) {
        const [x, y] = arpOffsets(cell.arp, st.mem).map((v) => arpSemitones(v, rounded)), arp = (x << 4) | y;
        return arp === 0 ? null : { fx: fx("J"), arg: arp };
      }
      if (a === 0) return { fx: fx("J"), arg: 0 };
      const arg = (semitonesOf(hi, rounded) << 4) | semitonesOf(lo, rounded);
      if (arg === 0) { rounded(); return null; }
      return { fx: fx("J"), arg };
    }
    case OP.OP_M:
      // A format-3 lane volume is 0…255: IT's 0…64 is round(v × 64 ÷ 255) of
      // it, the exact inverse of it2taud's; a 6-bit one's 63 is IT's 64.
      if (cell.lane8 !== null && cell.lane8 !== undefined) {
        return { fx: fx("M"), arg: Math.min(0x40, Math.round((cell.lane8 * 64) / 255)) };
      }
      return { fx: fx("M"), arg: hi >= 0x3f ? 0x40 : hi };
    case OP.OP_N: return { fx: fx("N"), arg: hi };
    case OP.OP_P: {
      const arg = panSlideOf(hi, rounded);
      return arg === null ? null : { fx: fx("P"), arg };
    }
    case OP.OP_W: return { fx: fx("W"), arg: globalSlideOf(hi, rounded) };
    case OP.OP_O: {
      // The nearest 256 bytes; but never 0 for a real offset, which IT reads as
      // a recall (an importer that resampled a sample leaves offsets under $100).
      // On a row with neither a note nor an instrument number IT's does nothing
      // (IT_M_EFF.INC InitCommandO), so it is left out; a later O $0000 that
      // recalls it says the offset itself.
      if (cell.note < 0x20 && cell.inst === 0) {
        if (a !== 0) st.lostOffset = a;
        ctx.counts.offset++;
        return null;
      }
      const from = a || st.lostOffset;
      st.lostOffset = 0;
      if (from === 0) return { fx: fx("O"), arg: 0 };
      if ((from & 0xff) !== 0) rounded();
      return { fx: fx("O"), arg: clamp(Math.round(from / 256), 1, 0xff) };
    }
    case OP.OP_Q: {
      // A Taud Q whose interval is 0 is ignored, memory and all; IT's strikes
      // on every tick (IT_M_EFF.INC CommandQ).
      if (a !== 0 && ((a >>> 8) & 0xf) === 0) { rounded(); return null; }
      return { fx: fx("Q"), arg: hi };
    }
    case OP.OP_S: {
      const sub = (a >>> 12) & 0xf, x = (a >>> 8) & 0xf;
      const s = (n) => ({ fx: fx("S"), arg: (n << 4) | x });
      switch (sub) {
        case 0x7:
          if (x === 0xf) return null;           // no command of Taud's
          return s(sub);
        case 0x1: case 0xb:
          return s(sub);
        case 0x3: case 0x4: case 0x5: {
          // IT has no keep-the-phase variant (it ignores S34 and up); its
          // tremolo and panbrello always keep it over a note. But S5x starts
          // the panbrello over, so one that keeps the phase and the shape in
          // force has nothing to say.
          const { wave, keep } = lfoWaveOfCommand(a);
          const w = itLfoWave(wave);
          if (keep && sub === 5 && w.x === st.wave[2]) return null;
          if (!w.exact || (keep && sub === 3)) rounded();
          return { fx: fx("S"), arg: (sub << 4) | w.x };
        }
        case 0x6: case 0xc:
          return x === 0 ? null : s(sub); // a zero there does nothing in Taud
        case 0xe:
          return s(sub);        // (…and there it is the row's: no later one counts)
        case 0xd:
          // S $D01y, a cut y ticks in with no delay, is IT's own SCy (the
          // import writes SCx so: IT's SCx cuts, Taud's S $Cx mutes).
          if (x === 0 && (lo >>> 4) === 1 && (lo & 0xf) !== 0) return { fx: fx("S"), arg: 0xc0 | (lo & 0xf) };
          // …and so is a key-off there, where the note is as good as over at it
          // (`instead`: what the next row says if this one has no room).
          if (x === 0 && st.cut) return { fx: fx("S"), arg: 0xc0 | (lo & 0xf), instead: NOTE_ENDS[lo >>> 4] };
          // IT's delay takes no follow-up action ($n, $y ticks after it): one
          // that ends the note is said on the next row, where that has room.
          if (lo !== 0) rounded();
          if ((lo & 0xf) !== 0 && x + (lo & 0xf) <= st.steps) st.ending = NOTE_ENDS[lo >>> 4] ?? -1;
          return x === 0 ? null : s(sub);
        case 0x8:
          if (x !== 0) { drop("S $8xxx"); return null; }
          // A nibble-repeated pan is IT's own S8x, as it came in.
          return lo % 17 === 0 ? { fx: fx("S"), arg: 0x80 | (lo / 17) } : { fx: fx("X"), arg: lo };
        default:
          drop("S $" + hex(sub, 1) + "x");
          return null;
      }
    }
    case OP.OP_CARET:
      // A key-off some ticks into its row: IT's note-off, delayed.
      if (cell.note === NOTE_KEYOFF && hi > 0 && hi <= st.steps) {
        if (hi > 0xf) rounded();
        return { fx: fx("S"), arg: 0xd0 | Math.min(hi, 0xf), putOff: true };
      }
      if (lo !== 0) drop("^");              // (the velocity of a release sound)
      return null;
    case OP.OP_T: {
      let bpm;
      if (hi >= 0xfc && lo !== 0) bpm = Math.min(0x118 + (0xff - hi) * 0xff + lo, 1048);
      else if (hi === 0xfb && lo !== 0) return null;   // reserved: ignored
      else if (hi !== 0) bpm = hi + 0x19;
      // T $000x / $001x: the tempo slides, IT's own T0x / T1x.
      else if ((lo & 0xe0) === 0) return { fx: fx("T"), arg: lo };
      else return null;
      if (bpm < BPM_MIN || bpm > BPM_MAX) rounded();
      return { fx: fx("T"), arg: clamp(bpm, BPM_MIN, BPM_MAX) };
    }
    case OP.OP_V:
      return { fx: fx("V"), arg: Math.min(0x80, Math.round(hi / 2)) };
    case OP.OP_COLON:
      return null; // an interrupt's argument, or an extension IT has no use for
    case OP.OP_Z:
      // (upgrade.js liftPlumbing took the others: a glide stops here with its command, and
      // one beside an instrument number takes the note's sample by itself, the
      // header having no Compatible Gxx.)
      drop(hi === 0xd1 ? "Z $D100" : hi === 0xdf ? "Z $DFxx" : "Z");
      return null;
    default:
      drop(opChar(op));
      return null;
  }
}

/** The volume column: {vc} with an IT volume-column byte, and `alt`, the
 *  effect that says it better when the effect column is free (a slide past
 *  the column's 9). */
function volumeColumn(cell) {
  const v = cell.vol;
  switch (cell.volEff) {
    case SEL_SET:
      return { vc: vol64(cell) };
    case SEL_UP:
      if (v === 0) return null;
      return v <= 9 ? { vc: 85 + v } : { vc: 94, alt: { fx: fx("D"), arg: Math.min(v, 15) << 4 } };
    case SEL_DOWN:
      if (v === 0) return null;
      return v <= 9 ? { vc: 95 + v } : { vc: 104, alt: { fx: fx("D"), arg: Math.min(v, 15) } };
    default: {
      const mag = v & 0x1f;
      if (mag === 0) return null;
      const up = (v & 0x20) !== 0;
      if (mag <= 9) return { vc: (up ? 65 : 75) + mag };
      const m = Math.min(mag, 15);
      return { vc: up ? 74 : 84, alt: { fx: fx("D"), arg: up ? (m << 4) | 0xf : 0xf0 | m } };
    }
  }
}

/** The panning column: a SET is a volume-column pan (or an X), a slide P. */
function panColumn(cell, rounded) {
  const v = cell.pan;
  const step = () => panStepOf(cell.panStep ?? (cell.panEff === SEL_UP || cell.panEff === SEL_DOWN ? v : v & 0x1f), rounded);
  switch (cell.panEff) {
    case SEL_SET:
      return panSet(v);
    case SEL_UP:
      return v === 0 ? null : { fx: fx("P"), arg: step() };
    case SEL_DOWN:
      return v === 0 ? null : { fx: fx("P"), arg: step() << 4 };
    default: {
      if ((v & 0x1f) === 0) return null;
      return { fx: fx("P"), arg: (v & 0x20) !== 0 ? 0xf0 | step() : (step() << 4) | 0xf };
    }
  }
}

/** Where the panning column's slide leaves a pan of 0…63 (a fraction kept):
 *  a coarse one steps on the row's ticks but the first, `steps` of them. */
function panAfter(at, cell, steps) {
  const fine = cell.panEff !== SEL_UP && cell.panEff !== SEL_DOWN;
  const by = cell.panStep ?? (fine ? cell.pan & 0x1f : cell.pan);
  const right = fine ? (cell.pan & 0x20) !== 0 : cell.panEff === SEL_UP;
  return clamp(at + (right ? by : -by) * (fine ? 1 : steps) / 4, 0, 63);
}

/** A pan SET of a 0…63 pan: the volume column's pan, else an X. */
function panSet(v) {
  return { set: true, vc: 128 + it64(v), alt: { fx: fx("X"), arg: Math.round((v * 255) / 63) } };
}

/** The pitch-pan offset the engine gives a note of this instrument, in 8-bit
 *  pan units (trigger.c: (note − centre) octaves × separation × 6, rounded). */
function pitchPanShift(inst, note) {
  if (!inst || inst.pitchPanSeparation === 0) return 0;
  return Math.round((note - (inst.pitchPanCentre + (inst.dPitchPanCentre ?? 0))) / 4096 *
    inst.pitchPanSeparation * 6);
}

/** A 0…63 pan moved by an 8-bit offset. */
const panPlus = (v, shift) => clamp(Math.round(v + shift / 4), 0, 63);

// ── pitch: key + fraction ───────────────────────────────────────────────────

const keyPitch = (k) => MIDDLE_C + (k - IT_C5) * SEMITONE;

/** The IT key a Taud note is written as (clamped to IT's ten octaves; a note
 *  beyond them keeps its pitch in its fraction). */
function keyOf(note) {
  return clamp(IT_C5 + Math.round((note - MIDDLE_C) / SEMITONE), 0, IT_KEYS - 1);
}

/**
 * The fractions one instrument (in one velocity band) is played at, grouped
 * into variants: each key's fractions are counted, the commonest goes to
 * variant 0, the next to variant 1 and so on — so a tuning with one pitch per
 * key needs only variant 0.
 */
function planVariants(notes, quant) {
  const perKey = new Map();
  for (const n of notes) {
    const k = keyOf(n);
    const f = quant(n - keyPitch(k));
    let list = perKey.get(k);
    if (!list) perKey.set(k, (list = []));
    const c = list.find((x) => Math.abs(x.f - f) <= FRACTION_TOLERANCE);
    if (c) { c.sum += f; c.n++; c.f = c.sum / c.n; } else list.push({ f, sum: f, n: 1 });
  }
  let count = 1;
  for (const list of perKey.values()) {
    list.sort((x, y) => y.n - x.n || x.f - y.f);
    count = Math.max(count, list.length);
  }
  const variants = [];
  for (let v = 0; v < count; v++) {
    const used = new Map();
    for (const [k, list] of perKey) if (list[v]) used.set(k, list[v].f);
    variants.push(fillFractions(used));
  }
  return variants;
}

/** A fraction for every key: a played key its own, any other its nearest
 *  played neighbour's (so it shares that key's sample), 0 if none is played. */
function fillFractions(used) {
  const out = new Float64Array(IT_KEYS);
  const keys = [...used.keys()].sort((a, b) => a - b);
  const nearest = new Int16Array(IT_KEYS).fill(-1);
  if (keys.length === 0) return { used, frac: out, nearest };
  for (let k = 0, j = 0; k < IT_KEYS; k++) {
    while (j + 1 < keys.length && Math.abs(keys[j + 1] - k) <= Math.abs(keys[j] - k)) j++;
    nearest[k] = keys[j];
    const f = used.get(keys[j]);
    // A note past IT's ten octaves keeps its distance in its fraction; that
    // is its key's alone, not a neighbour's to borrow.
    out[k] = used.has(k) || Math.abs(f) <= SEMITONE / 2 ? f : 0;
  }
  return { used, frac: out, nearest };
}

// ── instruments ─────────────────────────────────────────────────────────────

function fadeoutOf(inst, zone = null) {
  if (zone?.hasExtra) return zone.fadeoutStep;
  return (inst.volumeFadeoutLow & 0xff) | ((inst.fadeoutHigh & 0x0f) << 8);
}

/** Does a note of this instrument set the pan itself (a default pan, or a
 *  key-map zone's)? */
/** IT's pitch-pan separation for a record's: the engine shifts by
 *  (note − centre) octaves × separation × 6, IT by (note − centre) keys ×
 *  pps ÷ 2 — the same units, IT's range ±32. */
function itPps(inst) {
  return clamp(inst.pitchPanSeparation, -32, 32);
}

function pansItself(inst) {
  if ((inst.panEnvLoop & 0x80) !== 0) return true;
  return inst.extraPatches !== null && inst.extraPatches.some((p) => p.defaultPan !== 0xff);
}

/** The pan (0…255) a note with a number takes from its record, or null: its
 *  zone's, else the record's under the `p` bit (engine spec §5.3.1). */
function pansTo(inst, note, vol) {
  const zone = inst.resolvePatch(note, vol)?.defaultPan ?? 0xff;
  return zone !== 0xff ? zone : (inst.panEnvLoop & 0x80) !== 0 ? inst.defaultPan : null;
}

/** The record's default is the IT instrument's only while no zone brings a pan
 *  of its own. Otherwise each sample carries the pan it plays at — its zone's,
 *  else the record's — and the instrument none, so it makes no difference
 *  that a sample's wins over its instrument's (since IT 2.13; before it, and
 *  in Schism, the instrument's does). */
function instrumentPans(inst) {
  return (inst.panEnvLoop & 0x80) !== 0
    && !(inst.extraPatches !== null && inst.extraPatches.some((p) => p.defaultPan !== 0xff));
}

function samplePan(inst, p) {
  if (p !== null && p.defaultPan !== 0xff) return p.defaultPan;
  return (inst.panEnvLoop & 0x80) !== 0 && !instrumentPans(inst) ? inst.defaultPan : 0xff;
}

function isRendered(inst) {
  return inst.isMeta || inst.isOpl || inst.isPsg || inst.isFormant;
}

/** The note volume an instrument gives a note without one, 0…255: what its
 *  key-map patch is found by (trigger.c)… */
const defaultVolume = (inst) => (inst.defaultNoteVolume & 0xff) || ZONE_VOL_MAX;
/** …and the IT volume that stands for it. */
const default64 = (inst) => vol64({ vol: Math.trunc((defaultVolume(inst) * 63 + 127) / 255) });

/**
 * The volume bands of an instrument's key map: the volume axis cut wherever
 * a patch's range starts or ends, adjacent bands that choose the same patch
 * for every key merged again. One band ({0…255}) when nothing is split.
 */
function volumeBands(inst) {
  const patches = inst.extraPatches;
  if (patches === null || patches.length === 0) return [{ lo: 0, hi: ZONE_VOL_MAX }];
  const end = ZONE_VOL_MAX + 1, cuts = new Set([0, end]);
  for (const p of patches) {
    cuts.add(clamp(volLow(p.volumeStart, p.vLo), 0, end));
    cuts.add(clamp(volHigh(p.volumeEnd, p.vHi) + 1, 0, end));
  }
  const edges = [...cuts].sort((a, b) => a - b);
  const bands = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const band = { lo: edges[i], hi: edges[i + 1] - 1 };
    const sig = [];
    for (let k = 0; k < IT_KEYS; k++) sig.push(patches.indexOf(inst.resolvePatch(clamp(Math.round(keyPitch(k)), 0x20, 0xffff), band.hi)));
    band.sig = sig.join(",");
    const prev = bands[bands.length - 1];
    if (prev && prev.sig === band.sig) prev.hi = band.hi;
    else bands.push(band);
  }
  return bands;
}

/** The zone that speaks for an IT instrument (null: the record) where IT keeps
 *  one of a thing and Taud one per zone — envelopes, fadeout, filter: the one
 *  under most of the keys the song plays on it. */
function speaker({ inst, bands }, band, { frac, used }) {
  const keys = new Map();
  for (const k of [...used.keys()].sort((a, b) => a - b)) {
    const zone = inst.resolvePatch(clamp(Math.round(keyPitch(k) + frac[k]), 0x20, 0xffff), bands[band].hi);
    if ((zone ?? inst).sampleLength > 0) keys.set(zone, (keys.get(zone) ?? 0) + 1);
  }
  let most = null, best = 0;
  for (const [zone, n] of keys) if (n > best) { best = n; most = zone; }
  return most;
}

/** What a zone says of the things IT keeps per instrument, as one string; its
 *  volume envelope and fade-out only when `volume` (itshapes.js sees to those). */
function zoneSettings(inst, zone, volume) {
  const env = (nodes, loop, sus) => (nodes ? [loop, sus, ...nodes.map((n) => `${n.value}@${n.offset}`)].join() : "");
  return [
    volume ? env(zone?.volEnv, zone?.volEnvLoop, zone?.volEnvSustain) + fadeoutOf(inst, zone) : "",
    env(zone?.panEnv, zone?.panEnvLoop, zone?.panEnvSustain), env(zone?.pitchEnv, zone?.pitchEnvLoop, zone?.pitchEnvSustain),
    env(zone?.filterEnv, zone?.filterEnvLoop, zone?.filterEnvSustain),
    zone?.hasExtra ? [zone.filterSfMode, zone.extraCutoff, zone.extraResonance].join() : "",
  ].join("|");
}

/** A one-shot plays on through a key-off (engine spec §8.2). */
const playsOn = (inst, zone) => ((zone ?? inst).loopMode & 3) === 3;

const bandOf = (bands, vol) => {
  const i = bands.findIndex((b) => vol >= b.lo && vol <= b.hi);
  return i < 0 ? bands.length - 1 : i;
};

/** The sound a key-map patch (or the base record, `patch` null) plays, as the
 *  module will hold it — null when there is none. */
function sampledSource(inst, slot, patch, index) {
  const p = patch;
  const len = p ? p.sampleLength : inst.sampleLength;
  if (len <= 0) return null;
  const vib = p === null || patchVibratoInherits(p)
    ? { speed: inst.vibratoSpeed, sweep: inst.vibratoSweep, depth: inst.vibratoDepth, rate: inst.vibratoRate, wave: inst.vibratoWaveform }
    : { speed: p.vibratoSpeed, sweep: p.vibratoSweep, depth: p.vibratoDepth, rate: p.vibratoRate,
        wave: p.vibratoWaveform === 0xff ? inst.vibratoWaveform : p.vibratoWaveform };
  return {
    id: `p${slot}:${index}`, kind: "pool", patch: p,
    ptr: p ? p.samplePtr : inst.samplePtr, len,
    chan2: p && patchIsStereo(p) ? p.chanPtrs[0] : -1,
    rate: p ? p.samplingRate : inst.samplingRate,
    // The detune to the sixteenth of a unit its `IPit` extension holds (§9.18):
    // the C-5 speed is continuous, so the fraction is kept, not dropped.
    detune: p ? p.sampleDetune + (p.dDetune || 0) : inst.sampleDetuneSigned + (inst.dSampleDetune || 0),
    playStart: p ? p.playStart : inst.samplePlayStart,
    loopStart: p ? p.loopStart : inst.sampleLoopStart,
    loopEnd: p ? p.loopEnd : inst.sampleLoopEnd,
    loopMode: p ? p.loopMode : inst.loopMode,
    dnv: p && p.defaultNoteVolume !== 0 ? p.defaultNoteVolume : inst.defaultNoteVolume & 0xff,
    pan: samplePan(inst, p),
    atten: p && p.hasExtra ? p.extraInitialAttenOctet : inst.initialAttenOctet,
    vib,
  };
}

/** The loops an IT sample holds for `src`: `{loop, sus}`, each `{ls, le,
 *  pingpong}` or null — from its loop list (§9.23) when it has one, else
 *  from its loop field (bit 2: the sustain loop). Null when the list is
 *  more than IT can say: IT has a sustain loop while the key is held and a
 *  loop for the rest of the note, each played for ever. */
export function itLoopsOf(src) {
  if ((src.loopMode & 3) === 3) return { loop: null, sus: null };   // a one-shot
  const list = src.loopList;
  if (list) {
    const L = list.loops;
    const one = (l) => ({ ls: l.start, le: l.end, pingpong: l.dir === LOOP_PINGPONG });
    if (L.some((l) => l.count !== 0 || (l.xfade ?? 0) !== 0)) return null;   // IT has no counts, no crossfades
    if (L.length === 0) return { loop: null, sus: null };
    if (L.length === 1 && L[0].phase === PHASE_ALWAYS) return { loop: one(L[0]), sus: null };
    if (L.length === 1 && L[0].phase === PHASE_HELD) return { loop: null, sus: one(L[0]) };
    if (L.length === 2 && L[0].phase === PHASE_HELD && L[1].phase === PHASE_RELEASED) return { loop: one(L[1]), sus: one(L[0]) };
    return null;
  }
  const mode = src.loopMode & 3;
  if (mode !== 1 && mode !== 2) return { loop: null, sus: null };
  const l = { ls: src.loopStart, le: Math.min(src.loopEnd, src.len), pingpong: mode === 2 };
  return (src.loopMode & 4) !== 0 ? { loop: null, sus: l } : { loop: l, sus: null };
}

// ── envelopes ───────────────────────────────────────────────────────────────

const ENV_DEFAULT = { vol: 64, pan: 0, pf: 0 };

/** An IT envelope block (82 bytes) from a Taud one. `kind`: vol, pan, pitch
 *  or filter. Times are seconds in Taud and ticks in IT: converted at the
 *  song's starting tempo. */
function itEnvelope(nodes, loopWord, susWord, kind, tps, counts) {
  const out = new Uint8Array(82);
  const dv = new DataView(out.buffer);
  const present = nodes !== null && envPresent(loopWord);
  const def = kind === "vol" ? ENV_DEFAULT.vol : 0;
  if (!present) {
    out[1] = 2;
    out[6] = def & 0xff; dv.setUint16(7, 0, true);
    out[9] = def & 0xff; dv.setUint16(10, 100, true);
    return { bytes: out, on: false };
  }
  let count = 25;
  for (let i = 0; i < 25; i++) if (nodes[i].offset === 0) { count = i + 1; break; }
  const value = (v) => kind === "vol"
    ? it64(v)
    : clamp(Math.round(kind === "pitch" ? (v - 128) / 4 : (v * 64) / 255 - 32), -32, 32);
  // The importer's stand-in for "no envelope": flat at full volume (it sets
  // the loop bit so the single node is read).
  if (kind === "vol" && nodes.slice(0, count).every((n) => n.value === 63)) {
    return itEnvelope(null, 0, 0, kind, tps, counts);
  }
  // Each segment rounded to whole ticks on its own: an imported envelope's
  // segments were whole ticks, and come back as exactly those.
  const ticks = [];
  let tick = 0;
  let clipped = false;
  for (let i = 0; i < count; i++) {
    if (tick > ENV_TICK_MAX) { tick = ENV_TICK_MAX; clipped = true; }
    ticks.push(tick);
    tick += Math.round(minifloatToDouble(nodes[i].offset) * tps);
  }
  if (clipped) counts.envelopeLength++;
  const node = (w, shift) => Math.min((w >>> shift) & 0x1f, count - 1);
  const points = [node(loopWord, 8), node(loopWord, 0), node(susWord, 8), node(susWord, 0)];
  const pinned = [...(loopWord & 0x20 ? points.slice(0, 2) : []), ...(susWord & 0x20 ? points.slice(2) : [])];
  const { keep, at } = itEnvelopeNodes(ticks, pinned);
  for (let k = 0; k < keep.length; k++) {
    out[6 + k * 3] = value(nodes[keep[k]].value) & 0xff;
    dv.setUint16(7 + k * 3, at[k], true);
  }
  let flags = 1;
  if (loopWord & 0x20) flags |= 2;
  if (susWord & 0x20) flags |= 4;
  if (loopWord & 0x40) flags |= 8;               // carry
  if (kind === "filter") flags |= 0x80;
  // Every old node index → the kept node that stands for it.
  const mapped = (i) => keep.findIndex((k) => k >= i);
  out[0] = flags;
  out[1] = keep.length;
  out[2] = mapped(points[0]); out[3] = mapped(points[1]);
  out[4] = mapped(points[2]); out[5] = mapped(points[3]);
  return { bytes: out, on: true };
}

/** The volume envelope of a zone (null: the record's) as IT's. An 8-bit one
 *  narrows back to 0…63, exactly where it was widened from that. */
function itVolumeEnvelope(inst, zone, tps, counts) {
  const [nodes, loop, sus] = zone?.volEnv ? [zone.volEnv, zone.volEnvLoop, zone.volEnvSustain]
    : [inst.volEnvelopes, inst.volEnvLoop, inst.volEnvSustainWord];
  return itEnvelope(inst.volEnv8 ? nodes.map((n) => ({ value: volEnvValue63(n.value, true), offset: n.offset })) : nodes,
    loop, sus, "vol", tps, counts);
}

/** Impulse Tracker fades a note let go only from its volume envelope's end,
 *  unless the envelope has a regular loop: then from the key-off, as Taud does
 *  where the instrument's fade-out doesn't wait (engine spec §7.6). So such an
 *  envelope is given a loop, on its last node, where it would stand anyway. */
function fadeAtKeyOff(env) {
  if ((env[0] & 3) !== 1) return;                // no envelope, or it loops
  env[0] |= 2;
  env[2] = env[3] = env[1] - 1;
}

/**
 * Which envelope nodes an IT envelope keeps, and their ticks. A segment
 * shorter than half a tick rounds to none, putting several nodes on one tick:
 * Impulse Tracker plays that, but Schism cuts the note and OpenMPT calls it a
 * hack ("two envelope points may not share the same tick"). Of the nodes on
 * one tick, IT keeps the LAST (the value the envelope holds from that tick on)
 * and any node an enabled loop or sustain point names (`pinned`: the value a
 * hold sits at), a tick apart. An envelope left with one node gets a second, the same value
 * a tick later, as the importer's flat envelope has two.
 */
export function itEnvelopeNodes(ticks, pinned) {
  const keep = [];
  for (let i = 0; i < ticks.length; i++) {
    if (i === ticks.length - 1 || ticks[i + 1] !== ticks[i] || pinned.includes(i)) keep.push(i);
  }
  const at = [];
  for (const i of keep) at.push(at.length ? Math.max(ticks[i], at[at.length - 1] + 1) : ticks[i]);
  if (keep.length === 1) { keep.push(keep[0]); at.push(at[0] + 1); }
  return { keep, at };
}

/** IT's cutoff (0…127) for a SoundFont cutoff in absolute cents, by the
 *  frequency each means (core/engine/c/src/filter.c: 110 × 2^(c/24 + 1/4) Hz). */
function itCutoffOfCents(cents) {
  const hz = 8.176 * 2 ** (cents / 1200);
  return Math.round(24 * (Math.log2(hz / 110) - 0.25));
}

/** {ifc, ifr} bytes (bit 7 = enabled) for an instrument's default filter. */
function itFilter(sfMode, cutoff, resonance) {
  if (sfMode) {
    if (cutoff >= 0xffff) return { ifc: 0, ifr: 0 };
    const c = itCutoffOfCents(cutoff);
    const q = resonance >= 0xffff ? 0 : clamp(Math.round(((resonance / 10) * 128) / 24), 0, 127);
    if (c >= 127 && q === 0) return { ifc: 0, ifr: 0 };   // open: no filter
    return { ifc: 0x80 | clamp(c, 0, 127), ifr: q > 0 ? 0x80 | q : 0 };
  }
  const ifc = cutoff >= 0xff ? 0 : 0x80 | clamp(Math.round(cutoff / 2), 0, 127);
  const ifr = resonance >= 0xff || (resonance === 0 && ifc === 0) ? 0 : 0x80 | clamp(Math.round(resonance / 2), 0, 127);
  return { ifc, ifr };
}

// ── names ───────────────────────────────────────────────────────────────────

function nameBytes(text, n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < Math.min(n - 1, text.length); i++) {
    const c = text.charCodeAt(i);
    out[i] = c < 0x20 || (c >= 0x7f && c < 0xa0) || c > 0xff ? 0x3f : c;
  }
  return out;
}

const cents = (units) => {
  const c = Math.round((units * 1200) / 4096);
  return (c >= 0 ? "+" : "") + c + "c";
};

// ── the export ──────────────────────────────────────────────────────────────

/**
 * Export one song. Returns {title, errors, warnings, bytes} — `bytes` is the
 * .it, or null when any error stands (nothing is written then).
 */
export function exportItSong(doc, songIndex) {
  const { doc: timed, fold } = inTempo(doc, songIndex, { bpmMax: BPM_MAX, orders: IT_ORDERS, laneCount: IT_CHANNELS });
  const bounces = new Map();      // one render per instrument and note, whatever the attempt
  return inPlayOrder(timed, songIndex, { orders: IT_ORDERS, skips: false },
    (view, { mend }) => writeSong(view, songIndex, { fold, bounces, mend }));
}

/**
 * The song as it stands, at a tempo Impulse Tracker has. `opts`: the `fold` that
 * took, the `bounces` so far, `mend` (playorder.js inPlayOrder, whose `walk` and
 * `forced` the result has too), and what a second time over goes by (`coarser`,
 * the Amiga slides' `scales`, and `panless`: slots whose own pan is left out).
 */
function writeSong(doc, songIndex, opts) {
  // A module is a version-2 world (one effect a row, a 6-bit volume, a front-arc
  // panning column): read the format-3 project through its narrow view, and
  // say what it could not carry.
  const { fold } = opts, whole = doc;
  const narrowed = narrowedForExport(whole, songIndex);
  doc = narrowed.doc;
  const song = doc.songs[songIndex];
  const stepUnits = opts.coarsen ? (FRACTION_STEPS_CENTS[opts.coarsen - 1] * 4096) / 1200 : 0;
  // A 12-tone note is stored rounded to the unit, so it sits a fraction of
  // one off the grid: that is no microtone.
  const quant = (f) => (Math.abs(f) <= FRACTION_TOLERANCE ? 0
    : stepUnits > 0 ? Math.round(f / stepUnits) * stepUnits : f);
  const errors = findings();
  const warnings = findings();
  const storedTitle = doc.meta?.songMeta?.[songIndex]?.name || doc.meta?.projectName || "";
  const title = unescapeName(storedTitle);

  // ── the song's own settings ──

  if (narrowed.lost.position > 0) warnings.add("position", { n: narrowed.lost.position });
  const toneMode = song.globalFlags & 3;
  if (toneMode > 1) errors.add("toneMode");
  const linear = toneMode === 0;
  const orders = playedCues(song);
  if (orders > IT_ORDERS) errors.add("orders", { n: orders });
  if (errors.size > 0) return { title, errors: errors.list(), warnings: warnings.list(), bytes: null };

  if (fold !== null) {
    warnings.add(fold.n > 1 ? "tempoFolded" : "tempoScaled", { n: fold.n, bpm: fold.bpm, to: fold.to, speed: fold.speed });
    if (fold.lost > 0) warnings.add("tempoLost", { n: fold.lost });
  }
  if (song.bpm < BPM_MIN || song.bpm > BPM_MAX) warnings.add("tempo", { bpm: song.bpm });
  if ((song.surroundModel ?? 0) !== 0) warnings.add("surround");
  if (!isDefaultMastering(doc.mastering(songIndex))) warnings.add("mastering");
  // Standard pitch (the importer's own declaration, A4 @ 440, C4 @ 262 and the
  // C9 @ 8363 of older imports lie within 2.5 cents) is IT's; any other tuning
  // detunes every sample.
  const ratio = tuningRatioOf(song.tuningBaseNote, song.tuningFreq);
  const tuning = Math.abs(1200 * Math.log2(ratio)) <= TUNING_TOLERANCE_CENTS ? 1 : ratio;
  if (tuning !== 1) warnings.add("tuning");
  if (opts.coarsen) warnings.add("coarsened", { cents: FRACTION_STEPS_CENTS[opts.coarsen - 1] });

  const infos = [];
  for (let c = 0; c < orders; c++) infos.push(cueInfo(song.cues[c]));
  const lanes = Math.min(doc.channelCount, IT_CHANNELS);

  // ── walk the song in cue order: Taud cells → IT cells (notes pending) ──
  const counts = { rounded: 0, dropped: 0, fastFade: 0, porta: 0, glide: 0, offset: 0, envelopeLength: 0 };
  const glides = laneGlides(whole, songIndex, Array.from({ length: lanes }, (_, ch) => ch), infos);
  // Second effects that found a place after all, and those that once did not.
  const seconds = { kept: new Set(), lost: new Set() };
  const strays = []; // speeds, tempi, jumps and row delays beside another effect: {c, r, fx, arg}
  // An instrument's own pan has to be answered at each of its notes, in the very
  // slot a note's end may need. One that no note is heard at can stay behind.
  const panless = opts.panless ?? new Set(), panCrowds = new Set(), panHeard = new Set();
  const ownPanOf = (slot, note, vol) => {
    const inst = doc.instruments[slot];
    return inst && !panless.has(slot) && pansItself(inst) ? pansTo(inst, note, vol) : null;
  };
  const loops = new Map(); // `${order}:${channel}` → its pattern loops, for settleLoops
  let lfoLost = 0;   // waveforms beside an effect that IT had no room for
  const rounded = () => { counts.rounded++; };
  const referenced = new Set();
  const triggers = new Map();      // slot → [{note, vol}], vol 0…255
  /** The volume a cell sets, 0…255. */
  const setVolume = (cell) => cell.vol8 ?? widenVolume(cell.vol);
  const chnPan = new Array(IT_CHANNELS).fill(null), CENTRE = 32;      // …the header's where a lane opens with none
  // `pan` is the pan IT's channel holds (6-bit; null = unknown): IT keeps a
  // channel's pan from note to note, so a pan SET restating it says nothing.
  // A note on an instrument with a pan of its own sounds at that, in IT with
  // a number and without, and leaves the channel's alone (IT_MUSIC.ASM
  // InitPlayInstrument; asked of IT.EXE): `apart`, until a pan is said.
  // `axis` is Taud's note axis (6-bit; null = unknown) and `shift` the
  // sounding note's pitch-pan offset (8-bit): Taud offsets a struck note from
  // its axis, IT from its channel pan, and IT's pans replace the sounding
  // voice's, offset and all.
  const state = Array.from({ length: lanes }, () => ({
    slot: 0, vol: ZONE_VOL_MAX, pan: CENTRE, axis: CENTRE, apart: false, shift: 0, note: 0, lostOffset: 0, mem: { d: 0, ef: 0, g: 0, k: 0, l: 0 },
    slide: 0,              // IT's memory for E, F and G
    goal: null, debt: new GlideDebt(),     // a glide's note, and what of it had no room
    scale: 1, rest: 0,     // Amiga slides: the sample's tuning, and what rounding a slide left
    hu: { speed: 0, depth: 0, fine: false, wide: false },
    ending: -1, steps: 0,  // the note a row's S $Dxny leaves to be ended on the next, the row's ticks but one
    struck: null,          // the note that sounds: {it, at (its tick), nna (an S $73…$76's)}
    cut: null,             // …and its key-off within this row, where a cut says it best: {it, wait, held}
    wave: [0, 0, 0],   // the S3x, S4x and S5x waveforms in force (IT starts at 0)
    panRandom: false,  // whether Taud's panbrello is the random one here
  }));
  const tpsOf = Math.max(song.bpm, 1) * 2 / 5;
  const volEnvs = new Map(), sameEnvs = new Map();
  /** The IT volume envelope of a zone (null: the record's); the same one, the same object. */
  const volEnvOf = (inst, zone) => {
    const own = zone?.volEnv ? zone : inst;
    if (!volEnvs.has(own)) {
      const env = itVolumeEnvelope(inst, zone, tpsOf, { envelopeLength: 0 }).bytes, key = env.join();
      if (!sameEnvs.has(key)) sameEnvs.set(key, env);
      volEnvs.set(own, sameEnvs.get(key));
    }
    return volEnvs.get(own);
  };
  /** A struck cell that lasts for `hold` ticks, as itshapes.js takes it. */
  const noteOf = (it, hold, end) => {
    const inst = doc.instruments[it.slot], zone = inst.resolvePatch(it.taudNote, it.vol), env = volEnvOf(inst, zone);
    return {
      it, zone, hold, env, fade: fadeoutOf(inst, zone), waits: inst.fadeWaits,
      lifts: end === "lift" && hasRelease(env) && !playsOn(inst, zone), over: end === "over" || end === "fade", fades: end === "fade",
    };
  };
  // How a lane's note ends, and how long it lasted: "off" or "lift" (a key-off;
  // under the New Note Action Release it jumps to the envelope's release),
  // "fade" (a note fade), "over" (cut, or never let go).
  const endNote = (st, at, end) => {
    if (!st.struck) return;
    const { it, at: from } = st.struck;
    it.held = at - from;
    it.end = end === "off" && doc.instruments[it.slot].nnaKeyLift ? "lift" : end;
    st.struck = null;
  };
  const BY_NNA = ["off", "over", "over", "fade", "lift"];
  /** What a cell does to its lane's note: `from`, the tick its row starts at,
   *  and `lasts`, how many it has. */
  const follow = (st, it, cell, from, lasts) => {
    const commands = [[cell.fx, cell.arg], cell.second ?? [0, 0]].filter(([op]) => op === OP.OP_S).map(([, arg]) => arg);
    const timed = commands.find((arg) => arg >>> 12 === 0xd) ?? 0;
    const at = from + (timed === 0 && cell.fx === OP.OP_CARET && cell.arg <= 0x7fff ? cell.arg >>> 8 : (timed >>> 8) & 0xf);
    if (at >= from + lasts) return;                // a row put off for longer than it lasts
    if (it.taudNote !== 0 && it.slot !== 0 && !it.porta) {
      if (st.struck) endNote(st, at, BY_NNA[st.struck.nna ?? doc.instruments[st.struck.it.slot].newNoteAction]);
      st.struck = { it, at, nna: null };
    } else if (cell.note === NOTE_KEYOFF) endNote(st, at, "off");
    else if (cell.note !== 0 && cell.note < 0x20) endNote(st, at, cell.note === NOTE_FADE ? "fade" : "over");
    if (!st.struck) return;
    const nna = commands.find((arg) => arg >>> 12 === 7 && ((arg >>> 8) & 0xf) >= 3 && ((arg >>> 8) & 0xf) <= 6);
    if (nna !== undefined) st.struck.nna = [1, 2, 0, 3][((nna >>> 8) & 0xf) - 3];
    // S $Dxny's action, which the module has on the next row.
    const wait = timed & 0xf, end = ["off", "over", null, "fade", "lift"][(timed >>> 4) & 0xf];
    if (wait === 0 || !end || at + wait >= from + lasts) return;
    const { it: note, at: struck } = st.struck, inst = doc.instruments[note.slot];
    endNote(st, from + lasts, end);
    if (at !== from || (note.end !== "off" && note.end !== "lift") || isRendered(inst)) return;
    const held = at + wait - struck, as = noteOf(note, held, note.end);
    if (!playsOn(inst, as.zone) && cutIsNearer(as, lasts - wait)) st.cut = { it: note, wait, held };
  };
  const grid = [];
  let now = 0;       // the tick the cue starts at
  for (let c = 0; c < orders; c++) {
    const rowLimit = infos[c].rowLimit;
    const starts = [];
    for (let r = 0; r < rowLimit; r++) { starts.push(now); now += glides.ticks[c][r]; }
    const chans = [];
    for (let ch = 0; ch < lanes; ch++) {
      const rows = playedRows(doc, songIndex, song.cues[c][ch], rowLimit);
      const st = state[ch];
      const out = [];
      for (let r = 0; r < rowLimit; r++) {
        const it = { note: -1, taudNote: 0, slot: 0, inst: 0, vol: 0, porta: false, vc: -1, fx: 0, arg: 0 };
        out.push(it);
        let cell = rows?.[r];
        // (A key-off's delay is what a row has the least room to lose.)
        if (cell?.note === NOTE_KEYOFF && cell.second?.[0] === OP.OP_CARET) {
          cell = { ...cell, fx: cell.second[0], arg: cell.second[1], second: [cell.fx, cell.arg] };
        }
        st.cut = null;
        if (st.ending >= 0 && !(cell?.note || cell?.inst)) it.note = st.ending;
        st.ending = -1;
        st.steps = glides.steps[c][r];
        // A glide under way moves on this row, whatever is on it: Taud's go on
        // by themselves and IT's do not.
        const moves = glides.moves[c][ch][r], reach = st.mem.g * glides.steps[c][r];
        const at = glides.pitches[c][ch][r];
        const scale = opts.scales?.[c][ch][r] ?? 1;
        if (scale !== st.scale) st.rest = 0;
        st.scale = scale;
        const motion = motionOf(linear, st, at, glides.steps[c][r]);
        if (!cell) {
          if (moves > 0 || (st.debt.units > 0 && reach > 0)) {
            it.fx = fx("G"); it.arg = st.slide = motion.porta(st.mem.g);
            st.debt.pay(reach, moves);
          }
          continue;
        }
        const where = { cue: c, lane: ch, row: r };
        const ctx = { linear, motion, toneMode, rounded, counts, drop: (code) => warnings.add("effect", { fx: code }, where) };
        if (cell.waits) ctx.drop("Z $D111");

        if (cell.inst !== 0) {
          st.slot = cell.inst;
          it.inst = cell.inst;
          referenced.add(cell.inst);
        }
        const commanded = cell.fx === OP.OP_G || cell.fx === OP.OP_L;
        // Where a row has no room for the pause, the importer ends a glide
        // Impulse Tracker leaves unfinished at the very pitch its row gets to.
        // IT still knows the note it was after. (One that was paused gets its
        // next note as a new one.)
        const rested = st.rested;
        if (cell.paused) st.rested = true; else if (commanded || cell.note >= 0x20) st.rested = false;
        const gets = ((cell.fx === OP.OP_G && cell.arg) || st.mem.g) * glides.steps[c][r];
        const upTo = commanded && at !== null && cell.note >= 0x20 && !onTwelveToneGrid(cell.note) &&
          Math.abs(Math.abs(cell.note - at) - gets) < 1 ? Math.sign(cell.note - at) : 0;
        const stopsShort = upTo !== 0 && !rested && st.goal !== null && (st.goal - cell.note) * upTo > 0;
        // …or, where no row has named one, any note past that place will do, as
        // long as the glide ends here.
        const next = rows[r + 1];
        const past = upTo !== 0 && !stopsShort && !(next && next.note < 0x20 &&
          (next.fx === OP.OP_G || next.fx === OP.OP_L));
        const named = past ? semitonePast(cell.note, upTo) : cell.note;
        if (cell.note >= 0x20 && !stopsShort) {
          st.goal = commanded && at !== null ? named : null;
          if (st.goal === null) st.rest = 0;
          st.debt.drop(st.goal === null);
        } else if (cell.note === NOTE_CUT) { st.goal = null; st.debt.drop(false); }
        if (cell.note >= 0x20 && !stopsShort) {
          const inst = doc.instruments[st.slot];
          const vol = cell.volEff === SEL_SET ? setVolume(cell)
            : cell.inst !== 0 ? defaultVolume(inst) : st.vol;
          // The IT volume it stands for, kept from the wide SET where there is one.
          const v64 = cell.volEff === SEL_SET ? vol64(cell)
            : cell.inst !== 0 ? default64(inst) : st.v64;
          it.taudNote = named;
          it.slot = st.slot;
          it.vol = vol;
          it.v64 = v64;
          // A tone portamento slides to the note; it plays nothing new.
          it.porta = commanded;
          st.vol = vol;
          st.v64 = v64;
          // …and moves Taud's axis, beside a number.
          it.own = it.porta ? null : ownPanOf(st.slot, cell.note, vol);
          if (!it.porta) st.note = cell.note;
          if (!it.porta) st.apart = it.own !== null;
          if (it.own !== null) {
            it.own >>= 2;
            if (cell.inst !== 0) st.axis = it.own;
          }
          if (!it.porta) st.shift = pitchPanShift(inst, cell.note);
          if (st.slot !== 0) {
            referenced.add(st.slot);
            if (!it.porta) {
              if (!triggers.has(st.slot)) triggers.set(st.slot, []);
              triggers.get(st.slot).push({ note: cell.note, vol });
            }
          }
        } else if (cell.note === NOTE_KEYOFF) {
          // (One put off past the row's end never comes.)
          const late = cell.fx === OP.OP_CARET && cell.arg <= 0x7fff ? cell.arg >>> 8 : 0;
          if (late < glides.ticks[c][r] || late === 0) it.note = IT_NOTE_OFF;
        } else if (cell.note === NOTE_CUT) it.note = IT_NOTE_CUT;
        else if (cell.note === NOTE_FADE) it.note = IT_NOTE_FADE;
        else if (cell.note === NOTE_FAST_FADE) { it.note = IT_NOTE_CUT; counts.fastFade++; }
        if (cell.inst !== 0 && cell.note < 0x20) {
          st.vol = defaultVolume(doc.instruments[cell.inst]);
          st.v64 = default64(doc.instruments[cell.inst]);
        }
        if (cell.volEff === SEL_SET && cell.note < 0x20) { st.vol = setVolume(cell); st.v64 = vol64(cell); }
        if (glides.ticks[c][r] > 0) follow(st, it, cell, starts[r], glides.ticks[c][r]);

        for (const s of [cell.fx === OP.OP_S ? cell.arg : 0, cell.lfo2 ?? 0]) {
          if (s >>> 12 === 3) st.hu.wide = (s & LFO_COMMAND_WIDE) !== 0;
          if (s >>> 12 === 5) st.panRandom = (lfoWaveOfCommand(s).wave & 7) === LFO_WAVE.RANDOM;
        }
        if (!linear && takeRest(cell)) seconds.kept.add(cell.from);
        // What sets the channel's own pan or volume holds until the note, so
        // where this row has no room it is said on the one before, unless a note
        // is struck there.
        const rowBefore = () => {
          const b = r > 0 ? out[r - 1] : c > 0 && infos[c - 1].flow === null ? grid[c - 1].chans[ch].at(-1) : null;
          return b && b.taudNote === 0 ? b : null;
        };
        // …in its effect slot, which a key-off's delay gives up: better that a
        // note ends a little early than that the next one starts so.
        const slotBefore = () => {
          const b = rowBefore();
          return b && (b.fx === 0 || b.putOff) ? b : null;
        };
        let main = effectColumn(cell, st, ctx);
        const second = cell.second ?? [0, 0];
        if (cell.rest !== undefined) st.mem.ef = second[1];
        if (cell.fx === OP.OP_M && second[0] === OP.OP_M) {
          // Two lane volumes in a row (Shorten writes them): the second stands.
          main = effectColumn({ ...cell, arg: second[1], lane8: (second[1] >>> 8) & 0xff }, st, ctx);
          seconds.kept.add(cell.from);
        } else if (second[0] === OP.OP_S && second[1] >>> 8 === 0xd0) {
          // An S $D0ny delays nothing: a note's end, for the next row (or for this
          // one's own SCy, where the slot is free).
          const beside = effectColumn({ ...cell, fx: second[0], arg: second[1] }, st, ctx);
          if (beside === null || main === null) { main ??= beside; seconds.kept.add(cell.from); }
          else if (st.cut && main.fx === fx("M") && rowBefore()?.fx === 0) {
            Object.assign(rowBefore(), { fx: main.fx, arg: main.arg });
            main = beside;
            seconds.kept.add(cell.from);
          } else if (st.cut) { st.ending = beside.instead; rounded(); seconds.kept.add(cell.from); }
          else if (st.steps >= (second[1] & 0xf)) { st.ending = IT_NOTE_CUT; rounded(); seconds.kept.add(cell.from); }
        }
        if (cell.lfo2 !== undefined) {
          // A waveform beside the effect (an importer writes one beside a
          // vibrato): nothing to write when IT already plays that shape there,
          // else S3x/S4x/S5x if the effect column is free.
          const sub2 = (cell.lfo2 >>> 12) & 0xf;
          const { wave, keep } = lfoWaveOfCommand(cell.lfo2);
          const w = itLfoWave(wave);
          const exact = w.exact && (!keep || sub2 !== 3);
          if (exact && w.x === st.wave[sub2 - 3] && (keep || sub2 !== 5)) { /* already in force */ }
          else if (main === null) { main = { fx: fx("S"), arg: (sub2 << 4) | w.x }; if (!exact) rounded(); }
          else lfoLost++;
        }
        let vol = volumeColumn(cell);
        if (main?.slide) {
          const up = main.slide >>> 4, down = main.slide & 0xf;   // K's, down first
          if (vol) rounded();
          else vol = volumeColumn({ vol: down || up, volEff: down ? SEL_DOWN : SEL_UP });
        }
        let pan = panColumn(cell, rounded);
        // The lane's opening pan is the channel's (the header), and the
        // row-0 pan the importer writes into every pattern only restates it.
        const strike = cell.note >= 0x20 && !it.porta;
        const ownPan = strike && it.own !== null;
        if (pan?.set && r === 0) {
          if (c === 0 && chnPan[ch] === null) chnPan[ch] = cell.pan;
          if (chnPan[ch] === cell.pan && !st.apart) { pan = null; st.pan = st.axis = cell.pan; }
        }
        if (pan?.set) {
          // A SET moves Taud's axis and the note sounds the offset beside
          // it; IT's pan IS where the voice sounds. A struck note offsets
          // from IT's channel pan itself, so one that restates it says
          // nothing; any other is written with the offset.
          st.axis = cell.pan;
          if (st.pan === cell.pan && (strike ? !ownPan : st.shift === 0 && !st.apart)) pan = null;
          else { st.pan = panPlus(cell.pan, st.shift); pan = panSet(st.pan); }
        } else {
          // Where IT puts a struck voice, its own pan or the channel's, against
          // where Taud's lane has it: a note without a number stays there. IT
          // strikes at a lone number too. With a slide beside it the column has
          // room for one of the two: where the slide ends.
          const lone = cell.note === 0 && cell.inst !== 0 && st.note !== 0;
          const own = lone ? ownPanOf(cell.inst, st.note, st.vol) : null;
          if (own !== null || ownPan) panHeard.add(st.slot);
          const from = strike ? it.own ?? st.pan : lone ? (own === null ? st.pan : own >> 2) : null;
          const astray = from !== null && st.axis !== null && Math.round(st.axis) !== from;
          if (lone) st.apart = own !== null;
          if (pan) {
            st.pan = null;
            if (st.axis !== null) st.axis = panAfter(st.axis, cell, st.steps);
          }
          if (astray) {
            if (pan) rounded();
            st.pan = panPlus(Math.round(st.axis), st.shift);
            pan = panSet(st.pan);
          }
        }
        if (pan) st.apart = false;
        let vc = -1;
        if (vol) {
          if (vol.alt && main === null) main = vol.alt;
          else { vc = vol.vc; if (vol.alt) rounded(); }
        }
        if (pan) {
          if (pan.set && vc < 0) vc = pan.vc;
          else if (main === null) main = pan.set ? pan.alt : pan;
          else if (pan.set && rowBefore()?.vc < 0) rowBefore().vc = pan.vc;
          else if (pan.set && slotBefore()) Object.assign(slotBefore(), { fx: pan.alt.fx, arg: pan.alt.arg, putOff: false });
          else if (main.instead !== undefined) {
            st.ending = main.instead; main = pan.set ? pan.alt : pan; rounded();
            if (ownPan) panCrowds.add(st.slot);
          }
          else counts.dropped++;
        }
        // A G and another command in the two effect slots, or a glide under way
        // beside anything: IT's volume column glides too.
        // An M beside a note delay goes a row ahead as well, and the delay stays.
        if (main?.fx === fx("M") && second[0] === OP.OP_S && second[1] >>> 12 === 0xd && second[1] >>> 8 !== 0xd0 && slotBefore()) {
          Object.assign(slotBefore(), { fx: main.fx, arg: main.arg, putOff: false });
          main = effectColumn({ ...cell, fx: second[0], arg: second[1] }, st, ctx);
          seconds.kept.add(cell.from);
        }
        let stray = songCommand(...second) || (second[0] === OP.OP_S && second[1] >>> 12 === 6);
        for (const l of loopsIn(cell)) {
          const k = `${c}:${ch}`;
          (loops.get(k) ?? loops.set(k, []).get(k)).push({ r, ...l });
          if (l.second) { seconds.kept.add(cell.from); seconds.lost.delete(cell.from); }
        }
        // (The last order's break goes on in the first one by itself.)
        if (c === orders - 1 && cell.fx === OP.OP_C && cell.arg > 0 && second[0] === OP.OP_B && second[1] === 0) {
          seconds.kept.add(cell.from);
          stray = false;
        }
        if (cell.fx === OP.OP_G && main.arg !== 0 && second[0] !== 0 && second[0] !== OP.OP_G) {
          const beside = effectColumn({ ...cell, fx: second[0], arg: second[1] }, st, ctx);
          const placed = beside === null ? { main, vc } : beside.slide ? null : placeGlide(main.arg, beside, vc, st);
          // (A key-off has the next row to fall back on.)
          (placed === null && !st.cut ? seconds.lost : seconds.kept).add(cell.from);
          if (placed !== null) { ({ main, vc } = placed); stray = false; if (st.cut) st.ending = -1; }
        } else if (cell.fx === OP.OP_L && main.fx === fx("L") && st.mem.g > 0 && st.slide !== motion.porta(st.mem.g)) {
          // IT's L would glide at the E or F since: the G itself, and the slide
          // in the volume column.
          const up = main.arg >>> 4, down = main.arg & 0xf;
          const slide = vc < 0 ? volumeColumn({ vol: down || up, volEff: down ? SEL_DOWN : SEL_UP }) : null;
          if (slide === null || slide.alt) rounded();
          else { main = { fx: fx("G"), arg: motion.porta(st.mem.g) }; vc = slide.vc; }
        }
        if (stray) {
          // Where the song goes, and how fast, any channel can say.
          const beside = effectColumn({ ...cell, fx: second[0], arg: second[1] }, st, ctx);
          if (beside !== null) strays.push({ c, r, ...beside });
          seconds.kept.add(cell.from);
          seconds.lost.delete(cell.from);
        }
        if (second[0] === OP.OP_G && second[1] !== 0) st.mem.g = second[1];
        if (commanded) st.debt.pay(reach, moves);
        else if (moves > 0 || (st.debt.units > 0 && reach > 0)) {
          const placed = placeGlide(motion.porta(st.mem.g), main, vc, st);
          if (placed !== null) { ({ main, vc } = placed); st.debt.pay(reach, moves); } else st.debt.owe(moves);
          if (second[0] === OP.OP_G) (placed === null ? seconds.lost : seconds.kept).add(cell.from);
        }
        if (vc > 193 && vc <= 202) st.slide = PORTA_COLUMN[vc - 193];
        if (main !== null && main.arg !== 0 && [fx("E"), fx("F"), fx("G")].includes(main.fx)) st.slide = main.arg;
        it.vc = vc;
        if (main) { it.fx = main.fx; it.arg = main.arg; it.putOff = main.putOff === true; }
        if (st.cut && it.fx === fx("S") && it.arg === (0xc0 | st.cut.wait)) Object.assign(st.cut.it, { held: st.cut.held, end: "over" });
        if (main && main.fx === fx("S") && (main.arg >>> 4) >= 3 && (main.arg >>> 4) <= 5) {
          st.wave[(main.arg >>> 4) - 3] = main.arg & 0xf;
        }
        // An effect that moves the channel's pan leaves it unknown.
        if (main && (main.fx === fx("X") || main.fx === fx("P") || main.fx === fx("Y") ||
            (main.fx === fx("S") && (main.arg >>> 4) === 8))) st.pan = null;
      }
      chans.push(out);
    }
    grid.push({ rows: rowLimit, chans });
  }
  for (const st of state) endNote(st, now, "over");

  const spare = [...panCrowds].filter((slot) => !panHeard.has(slot));
  if (spare.length > 0) return writeSong(whole, songIndex, { ...opts, panless: new Set([...panless, ...spare]) });

  const effect2 = narrowed.lost.effect2 + lfoLost - [...seconds.kept].filter((cell) => cell !== null && !seconds.lost.has(cell)).length;
  if (effect2 > 0) warnings.add("effect2", { n: effect2 });
  counts.glide = state.reduce((n, st) => { st.debt.drop(true); return n + st.debt.unpaid; }, 0);
  if (counts.glide > 0) warnings.add("glide", { n: counts.glide });
  if (counts.offset > 0) warnings.add("offset", { n: counts.offset });

  // ── instrument plans: velocity bands × variants per Taud slot ──
  const slots = [...referenced].filter((s) => s >= 1).sort((a, b) => a - b);
  const plans = new Map();
  for (const slot of slots) {
    const inst = doc.instruments[slot];
    const rendered = isRendered(inst);
    const bands = rendered ? [{ lo: 0, hi: ZONE_VOL_MAX }] : volumeBands(inst);
    const evs = triggers.get(slot) ?? [];
    const byBand = bands.map(() => []);
    for (const e of evs) byBand[bandOf(bands, e.vol)].push(e.note);
    plans.set(slot, { slot, inst, rendered, bands, byBand });
  }
  const variantsOf = (plan) => {
    const used = plan.bands.map((_, b) => b).filter((b) => plan.byBand[b].length > 0);
    if (used.length === 0) used.push(plan.bands.length - 1);
    return used.map((b) => ({ band: b, variants: planVariants(plan.byBand[b], quant) }));
  };
  for (const plan of plans.values()) plan.layout = variantsOf(plan);
  const total = () => [...plans.values()].reduce((n, p) => n + p.layout.reduce((m, l) => m + l.variants.length, 0), 0);
  // No room for every volume band: each instrument plays its loudest.
  if (opts.mergeBands || total() > IT_CLASSIC) {
    const merged = [];
    for (const plan of plans.values()) {
      if (plan.layout.length < 2) continue;
      const top = plan.bands.length - 1;
      plan.byBand = plan.bands.map((_, b) => (b === top ? plan.byBand.flat() : []));
      plan.layout = variantsOf(plan);
      merged.push(hex(plan.slot, 2));
    }
    if (merged.length > 0) warnings.add("velocityMerged", { slots: merged.join(", ") });
  }
  const bandSplit = [...plans.values()].filter((p) => p.layout.length > 1).map((p) => hex(p.slot, 2));
  if (bandSplit.length > 0) warnings.add("velocitySplit", { slots: bandSplit.join(", ") });

  /** Where a trigger of `slot` at (note, vol) lands: its band, variant and key. */
  const placeOf = (slot, note, vol) => {
    const plan = plans.get(slot);
    const key = keyOf(note);
    const f = quant(note - keyPitch(key));
    const top = plan.layout[plan.layout.length - 1].band;
    let band = bandOf(plan.bands, vol);
    if (!plan.layout.some((l) => l.band === band)) band = top;
    const layout = plan.layout.find((l) => l.band === band);
    const vi = layout.variants.findIndex((v) => v.used.has(key) && Math.abs(v.used.get(key) - f) <= FRACTION_TOLERANCE);
    return { plan, band, variant: Math.max(vi, 0), key };
  };

  // IT instruments, numbered as the slots were when each is one instrument
  // and they fit Impulse Tracker's 99 (an imported module comes back as it
  // went in), else packed in slot order.
  const itInsts = [];
  for (const plan of plans.values()) {
    plan.it = new Map();
    for (const { band, variants } of plan.layout) {
      variants.forEach((v, vi) => {
        const entry = { plan, band, variant: vi, frac: v.frac, used: v.used, nearest: v.nearest };
        itInsts.push(entry);
        plan.it.set(`${band}:${vi}`, entry);
      });
    }
  }
  const identity = itInsts.length === plans.size && slots.every((s) => s <= IT_CLASSIC);
  // Numbered as they are, the instruments the song does not play come along
  // too (sampled ones: a rendered instrument needs notes to bounce), so an
  // imported module keeps them — unless that is what runs out of numbers.
  if (identity && !opts.dropUnused) {
    for (const slot of doc.usedInstrumentSlots()) {
      if (slot < 1 || slot > IT_CLASSIC || plans.has(slot)) continue;
      const inst = doc.instruments[slot];
      if (isRendered(inst)) continue;
      const bands = volumeBands(inst);
      const plan = { slot, inst, rendered: false, bands, byBand: bands.map(() => []), spare: true };
      plan.layout = variantsOf(plan);
      const v = plan.layout[0].variants[0];
      const entry = { plan, band: plan.layout[0].band, variant: 0, frac: v.frac, used: v.used, nearest: v.nearest };
      plan.it = new Map([[`${entry.band}:0`, entry]]);
      plans.set(slot, plan);
      itInsts.push(entry);
    }
  }
  itInsts.forEach((e, i) => { e.number = identity ? e.plan.slot : i + 1; });

  // ── the volume envelope and the fade-out each note needs (itshapes.js) ──
  const played = new Map();       // IT instrument → its notes, as planShapes takes them
  for (const { chans } of grid) {
    for (const it of chans.flat()) {
      if (it.held === undefined || plans.get(it.slot).rendered) continue;
      const { plan, band, variant } = placeOf(it.slot, it.taudNote, it.vol);
      const entry = plan.it.get(`${band}:${variant}`);
      if (!played.has(entry)) played.set(entry, []);
      played.get(entry).push(noteOf(it, it.held, it.end));
    }
  }
  const shaped = [];
  for (const [entry, notes] of played) {
    const { inst } = entry.plan, zone = speaker(entry.plan, entry.band, entry), env = volEnvOf(inst, zone);
    entry.zones = new Set(notes.map((n) => n.zone));
    entry.oneEnvelope = goesRound(env) || notes.some((n) => goesRound(n.env));
    const found = planShapes({ env, fade: fadeoutOf(inst, zone), waits: inst.fadeWaits }, notes, IT_CLASSIC);
    if (found !== null) shaped.push({ entry, notes, zone, found, n: 1 });
  }
  // Those that gain most from another instrument get one, while Impulse
  // Tracker's own numbers last. They go after the others, which keep theirs.
  let last = itInsts.reduce((n, e) => Math.max(n, e.number), 0);
  for (let free = IT_CLASSIC - last; free > 0; free--) {
    const next = shaped.filter((e) => e.n < e.found.length).sort((a, b) => b.found[b.n].gain - a.found[a.n].gain)[0];
    if (!next) break;
    next.n++;
  }
  const several = new Set(), faded = new Set();
  for (const { entry, notes, zone, found, n } of shaped.sort((a, b) => a.entry.number - b.entry.number)) {
    const { shapes, of, off } = found[n - 1];
    const parts = shapes.map((shape, i) => {
      const its = notes.filter((_, k) => of[k] === i), zones = new Map();
      // Its zone speaks for the rest of what IT keeps per instrument, too.
      for (const note of its) if (note.env === shape.env) zones.set(note.zone, (zones.get(note.zone) ?? 0) + 1);
      const most = [...zones].sort((a, b) => b[1] - a[1])[0]?.[0];
      const speaks = volEnvOf(entry.plan.inst, zone) === shape.env && !zones.has(zone) ? zone
        : most !== undefined ? most : notes.find((note) => note.env === shape.env)?.zone ?? zone;
      return { its, shape: { zone: speaks, out: shape.out, env: shape.env } };
    }).filter((part) => part.its.length > 0).sort((a, b) => b.its.length - a.its.length);
    const tags = new Set([""]);
    parts.forEach(({ its, shape }, i) => {
      let tag = i === 0 ? "" : shape.env !== parts[0].shape.env ? ` e${i + 1}` : shape.out !== null ? " short" : " long";
      if (i > 0 && tags.has(tag)) tag = ` e${i + 1}`;
      tags.add(tag);
      const part = i === 0 ? entry : { ...entry, number: ++last };
      Object.assign(part, { shape, tag, zones: new Set(its.map((note) => note.zone)) });
      for (const { it } of its) it.part = part;
      if (i > 0) itInsts.push(part);
    });
    if (parts.length > 1) several.add(entry.plan.slot);
    if (off && shapes.some((shape) => shape.out !== null)) faded.add(entry.plan.slot);
  }
  const slotList = (set) => [...set].sort((a, b) => a - b).map((s) => hex(s, 2)).join(", ");
  if (several.size > 0) warnings.add("shapes", { slots: slotList(several) });
  if (faded.size > 0) warnings.add("release", { slots: slotList(faded) });
  const instCount = itInsts.reduce((n, e) => Math.max(n, e.number), 0);
  // Past the format's numbers with velocity layers split: unify them and try again.
  if (instCount > IT_SLOTS && coarser(opts) !== null) return writeSong(whole, songIndex, coarser(opts));
  if (instCount > IT_SLOTS) errors.add("instruments", { n: instCount });
  const variantSlots = [...plans.values()].filter((p) => p.layout.some((l) => l.variants.length > 1));
  if (variantSlots.length > 0) warnings.add("variants", { slots: variantSlots.map((p) => hex(p.slot, 2)).join(", ") });
  if (errors.size > 0) return { title, errors: errors.list(), warnings: warnings.list(), bytes: null };

  // ── notes: the key the pattern shows, the IT instrument that plays it ──
  /** The IT instrument a struck cell plays, and its key. */
  const resolveTrigger = (it) => {
    const { plan, band, variant, key } = placeOf(it.slot, it.taudNote, it.vol);
    return { entry: it.part ?? plan.it.get(`${band}:${variant}`), key };
  };
  for (let ch = 0; ch < lanes; ch++) {
    let held = null;          // the IT instrument the channel holds
    for (const { chans } of grid) {
      for (const it of chans[ch]) {
        if (it.taudNote !== 0 && it.slot !== 0) {
          const heldOk = held !== null && held.plan.slot === it.slot;
          if (it.porta && heldOk) {
            // Sliding to a note keeps the sample: the key is whichever lands
            // nearest the pitch with the held instrument's fractions.
            let k = keyOf(it.taudNote);
            k = keyOf(it.taudNote - held.frac[k]);
            if (Math.abs(it.taudNote - keyPitch(k) - held.frac[k]) > FRACTION_TOLERANCE) counts.porta++;
            it.note = k;
            if (it.inst !== 0) it.inst = held.number;
          } else {
            const { entry, key } = resolveTrigger(it);
            it.note = key;
            it.entry = entry;
            if (it.inst !== 0 || entry !== held) {
              // A new instrument number sets the sample's default volume; a
              // bare note in Taud kept the lane's, so the volume column says so.
              if (it.inst === 0 && it.vc < 0) it.vc = it.v64 ?? vol64({ vol: it.vol >> 2 });
              it.inst = entry.number;
            }
            held = entry;
          }
        } else if (it.taudNote !== 0) {
          it.note = keyOf(it.taudNote);     // a note with no instrument yet: silent in both
        } else if (it.inst !== 0) {
          // An instrument number alone: the slot's first IT instrument, or the
          // one already held when it belongs to the same slot.
          const plan = plans.get(it.inst);
          const entry = held !== null && held.plan === plan ? held : plan.it.values().next().value;
          it.inst = entry.number;
          held = entry;
        }
      }
    }
  }
  if (counts.porta > 0) warnings.add("porta", { n: counts.porta });

  // ── rendered instruments: one bounce per octave played ──
  let renderable = null, projectImage = null, chipImage = null, chipLevel = 0, chipRef = 0;
  const bounces = new Map();     // slot → [{note, src}]
  const renderedNames = [];
  const silentNames = [];
  for (const plan of plans.values()) {
    if (!plan.rendered) continue;
    if (plan.byBand.flat().length === 0) continue;
    if (chipImage === null) {
      renderable = doc.toRenderable(songIndex);
      projectImage = renderable.sampleInstImage;
      chipRef = referenceSlot(plan.slot);
      chipImage = bounceImage(projectImage, chipRef);
      chipLevel = referenceLevel(song, chipImage, chipRef);
    } else if (chipRef === plan.slot) {
      chipRef = referenceSlot(plan.slot);
      chipImage = bounceImage(projectImage, chipRef);
    }
    // A melodic instrument is bounced once an octave; a percussion one (a drum
    // kit: every key its own drum) once a key.
    const perc = plan.inst.isPercussion;
    const events = triggers.get(plan.slot) ?? [];
    const octaves = new Map();
    for (const e of events) {
      const o = perc ? keyOf(e.note) : Math.floor(keyOf(e.note) / 12);
      if (!octaves.has(o)) octaves.set(o, []);
      octaves.get(o).push(e);
    }
    let groups = [...octaves.entries()].sort((a, b) => a[0] - b[0]).map(([, es]) => es);
    const mid = (es) => median(es.map((e) => e.note));
    while (!perc && groups.length > MAX_BOUNCES) {
      // Too many octaves: the two neighbouring groups closest together merge.
      let best = 0;
      for (let i = 1; i + 1 < groups.length; i++) {
        if (mid(groups[i + 1]) - mid(groups[i]) < mid(groups[best + 1]) - mid(groups[best])) best = i;
      }
      groups.splice(best, 2, groups[best].concat(groups[best + 1]));
    }
    // Each group is bounced at a note AND volume the song plays, the one
    // nearest the group's middle: a SoundFont preset trimmed to the song may
    // answer at nothing else (its key maps hold only the zones played, at the
    // volumes played). One that still sounds nothing gives way to the next.
    const bounceOf = (note, vol) => {
      const bKey = `${plan.slot}:${note}:${vol}`;
      if (!opts.bounces.has(bKey)) {
        opts.bounces.set(bKey, bounceChipInstrument(song, chipImage, plan.slot, note, chipLevel, renderable.ixmp, chipRef, vol));
      }
      return opts.bounces.get(bKey);
    };
    const list = groups.map((es, i) => {
      const m = mid(es);
      const seen = new Set();
      const tries = [...es]
        .filter((e) => e.vol > 0)
        .sort((a, b) => Math.abs(a.note - m) - Math.abs(b.note - m) || b.vol - a.vol)
        .filter((e) => !seen.has(`${e.note}:${e.vol}`) && seen.add(`${e.note}:${e.vol}`))
        .slice(0, 4);
      if (tries.length === 0) tries.push({ note: Math.round(m), vol: ZONE_VOL_MAX });
      let pick = tries[0], b = null;
      for (const t of tries) {
        pick = t;
        b = bounceOf(t.note, t.vol);
        if (!b.silent) break;
      }
      return {
        note: pick.note,
        src: {
          id: `r${plan.slot}:${i}`, kind: "f32", pcm: b.pcm, rate: b.rate, detune: 0,
          playStart: 0, len: b.pcm.length, chan2: -1,
          loopStart: b.loopStart, loopEnd: b.loopEnd, loopMode: b.loopStart >= 0 ? 1 : 0,
          dnv: plan.inst.defaultNoteVolume & 0xff, pan: 0xff, atten: 0, vib: null, patch: null,
          looped: b.loopStart >= 0, silent: b.silent === true,
        },
      };
    });
    bounces.set(plan.slot, list);
    const shown = unescapeName(doc.instrumentName(plan.slot)) || `#${plan.slot}`;
    renderedNames.push(shown);
    if (list.some((b) => b.src.silent)) silentNames.push(shown);
  }
  if (renderedNames.length > 0) warnings.add("rendered", { names: renderedNames.join(", ") });
  if (silentNames.length > 0) warnings.add("silent", { names: silentNames.join(", ") });

  // ── samples and instruments ──
  const sources = new Map();      // `${slot}:${patchIndex}` → source
  const loopLists = new Map((typeof doc.loopEntries === "function" ? doc.loopEntries() : [])
    .map((e) => [`${e.inst}:${e.patch === ILUP_RECORD ? -1 : e.patch}`, e]));
  const sourceOf = (plan, patch) => {
    const patches = plan.inst.extraPatches;
    const index = patch === null ? -1 : patches.indexOf(patch);
    const key = `${plan.slot}:${index}`;
    if (!sources.has(key)) {
      const src = sampledSource(plan.inst, plan.slot, patch, index);
      if (src !== null && panless.has(plan.slot)) src.pan = 0xff;
      // The sample's loop list (§9.23), which also says its length and
      // where it starts.
      const list = loopLists.get(key);
      if (src !== null && list) Object.assign(src, { loopList: list, len: list.length, playStart: list.playStart });
      sources.set(key, src);
    }
    return sources.get(key);
  };
  const samples = [];             // IT samples, in number order
  const sampleIndex = new Map();
  const bySlot = new Map();
  const slotWarn = (slot, code) => {
    if (!bySlot.has(code)) bySlot.set(code, new Set());
    bySlot.get(code).add(slot);
  };
  const instruments = new Array(instCount).fill(null);
  const sampleKey = (src, f) => {
    let c5 = src.rate * 2 ** ((src.detune + f) / 4096) * tuning;
    const off = c5 > C5_SPEED_MAX || c5 < 1;
    c5 = Math.round(clamp(c5, 1, C5_SPEED_MAX));
    return { key: `${src.id}|${c5}`, c5, off };
  };
  /** The IT sample number that plays `src` detuned by `f`, made on first use. */
  const sampleFor = (src, f, slot, baseName) => {
    const { key, c5, off } = sampleKey(src, f);
    if (off) slotWarn(slot, "c5Speed");
    let n = sampleIndex.get(key);
    if (n === undefined) {
      n = samples.length + 1;
      const fracName = Math.abs(f) > FRACTION_TOLERANCE ? " " + cents(f) : "";
      samples.push({ src, c5, name: baseName.slice(0, 25 - fracName.length) + fracName });
      sampleIndex.set(key, n);
    }
    return n <= IT_SLOTS ? n : 0;
  };
  const unplayed = [];
  for (const entry of itInsts) {
    const { plan } = entry;
    const { inst, slot } = plan;
    const keyboard = entry.keyboard = new Uint8Array(IT_KEYS * 2);
    const notesHere = entry.used;
    const bandVol = plan.bands[entry.band].hi;
    const baseName = unescapeName(doc.instrumentName(slot));
    // A key the song plays sounds its own zone. Any other is filled in once
    // every instrument's played keys are (below): with its own zone too when
    // that costs no new sample or there is room, else its nearest played
    // neighbour's, transposed — a module has 255 sample numbers.
    const keySource = new Array(IT_KEYS).fill(null);
    const zoneOf = (k) => {
      const pitch = keyPitch(k) + entry.frac[k];
      if (plan.rendered) {
        const list = bounces.get(slot);
        return list ? list.reduce((a, b) => (Math.abs(b.note - pitch) < Math.abs(a.note - pitch) ? b : a)).src : null;
      }
      return sourceOf(plan, inst.resolvePatch(clamp(Math.round(pitch), 0x20, 0xffff), bandVol));
    };
    for (let k = 0; k < IT_KEYS; k++) {
      keyboard[k * 2] = k;
      if (notesHere.size > 0 && !notesHere.has(k)) continue;
      const src = keySource[k] = zoneOf(k);
      if (src === null) continue;
      keyboard[k * 2 + 1] = sampleFor(src, entry.frac[k], slot, baseName);
    }
    if (notesHere.size > 0) unplayed.push({ entry, keyboard, keySource, zoneOf, slot, baseName });
    const zone = plan.rendered ? null : entry.shape ? entry.shape.zone : speaker(plan, entry.band, entry);
    const patchesDiffer = !plan.rendered && new Set([...entry.zones ?? []].map((z) => zoneSettings(inst, z, entry.oneEnvelope))).size > 1;
    if (patchesDiffer) slotWarn(slot, "zoneUnified");

    let volEnv, panEnv, pfEnv;
    let fadeout, filter;
    if (plan.rendered) {
      // The bounce already carries the envelopes, filter and vibrato.
      volEnv = itEnvelope(null, 0, 0, "vol", tpsOf, counts);
      panEnv = itEnvelope(null, 0, 0, "pan", tpsOf, counts);
      pfEnv = itEnvelope(null, 0, 0, "pitch", tpsOf, counts);
      const sustains = (bounces.get(slot) ?? []).some((b) => b.src.looped);
      fadeout = fadeoutOf(inst) > 0 ? fadeoutOf(inst) : sustains ? RENDERED_FADEOUT : 0;
      filter = { ifc: 0, ifr: 0 };
    } else {
      volEnv = itVolumeEnvelope(inst, zone, tpsOf, counts);
      panEnv = zone?.panEnv
        ? itEnvelope(zone.panEnv, zone.panEnvLoop, zone.panEnvSustain, "pan", tpsOf, counts)
        : itEnvelope(inst.panEnvelopes, inst.panEnvLoop, inst.panEnvSustainWord, "pan", tpsOf, counts);
      // IT has ONE pitch-or-filter envelope; a SoundFont zone drives both.
      const roles = { pitch: null, filter: null };
      for (const [nodes, loop, sus] of [
        [inst.pfEnvelopes, inst.pfEnvLoop, inst.pfEnvSustainWord],
        [inst.pf2Envelopes, inst.pf2EnvLoop, inst.pf2EnvSustainWord],
      ]) {
        if (envPresent(loop)) roles[(loop & 0x80) !== 0 ? "filter" : "pitch"] = [nodes, loop, sus];
      }
      if (zone?.pitchEnv) roles.pitch = envPresent(zone.pitchEnvLoop) ? [zone.pitchEnv, zone.pitchEnvLoop, zone.pitchEnvSustain] : null;
      if (zone?.filterEnv) roles.filter = envPresent(zone.filterEnvLoop) ? [zone.filterEnv, zone.filterEnvLoop, zone.filterEnvSustain] : null;
      if (roles.pitch && roles.filter) slotWarn(slot, "pitchAndFilter");
      pfEnv = roles.filter ? itEnvelope(...roles.filter, "filter", tpsOf, counts)
        : roles.pitch ? itEnvelope(...roles.pitch, "pitch", tpsOf, counts)
        : itEnvelope(null, 0, 0, "pitch", tpsOf, counts);
      const out = entry.shape?.out ?? null;          // …as long as a release
      fadeout = out ?? fadeoutOf(inst, zone);
      if (out !== null || (!inst.fadeWaits && fadeout > 0)) fadeAtKeyOff(volEnv.bytes);
      filter = zone?.hasExtra
        ? itFilter(zone.filterSfMode, zone.extraCutoff, zone.extraResonance)
        : itFilter(inst.filterSfMode, inst.defaultCutoff16, inst.defaultResonance16);
      if (inst.filterSfMode || zone?.filterSfMode) slotWarn(slot, "soundfont");
    }
    if (inst.imixId !== 0) slotWarn(slot, "imix");
    const nna = [2, 0, 1, 3, 2][inst.newNoteAction];       // Taud's order → IT's; release = note off
    let dct = inst.duplicateCheckType, dca = inst.duplicateCheckAction;
    if (dct > 3) { dct = 3; slotWarn(slot, "laneCheck"); } // "lane": the instrument is the nearest IT has
    if (dca > 2) dca = 0;
    const panP = instrumentPans(inst) && !panless.has(slot);
    const suffix = (entry.variant > 0 ? ` v${entry.variant + 1}` : "") + (entry.tag ?? "");
    const bandSuffix = plan.layout.length > 1 ? ` ${plan.bands[entry.band].lo}-${plan.bands[entry.band].hi}` : "";
    const tag = bandSuffix + suffix;
    instruments[entry.number - 1] = {
      name: baseName.slice(0, 25 - tag.length) + tag,
      nna, dct, dca,
      fadeout: Math.min(fadeout, 1024),
      pps: itPps(inst),
      ppc: keyOf(inst.pitchPanCentre),
      gbv: clamp(Math.round(((inst.instGlobalVolume & 0xff) * 128) / 255), 0, 128),
      dfp: panP ? clamp(Math.round((inst.defaultPan * 64) / 255), 0, 64) : 32 | 0x80,
      rv: clamp(Math.round((inst.volumeSwing * 100) / 255), 0, 100),
      rp: clamp(Math.round((inst.panSwing * 64) / 255), 0, 64),
      ifc: filter.ifc, ifr: filter.ifr,
      keyboard, volEnv: volEnv.bytes, panEnv: panEnv.bytes, pfEnv: pfEnv.bytes,
      filterEnv: pfEnv.bytes[0] & 0x80,
    };
  }
  for (const { entry, keyboard, keySource, zoneOf, slot, baseName } of unplayed) {
    for (let k = 0; k < IT_KEYS; k++) {
      if (entry.used.has(k)) continue;
      const f = entry.frac[k];
      const own = zoneOf(k);
      const src = own !== null && (sampleIndex.has(sampleKey(own, f).key) || samples.length < IT_CLASSIC)
        ? own : keySource[entry.nearest[k]];
      if (src !== null) keyboard[k * 2 + 1] = sampleFor(src, f, slot, baseName);
    }
  }
  // An instrument with no sample on any key plays nothing, and its pan with
  // it: left unused, as it2taud reads such an instrument (it makes no record).
  for (const ins of instruments) {
    if (ins && !ins.keyboard.some((v, i) => (i & 1) === 1 && v !== 0)) ins.dfp = 32 | 0x80;
  }
  if (samples.length > IT_SLOTS && coarser(opts) !== null) return writeSong(whole, songIndex, coarser(opts));
  if (samples.length > IT_SLOTS) errors.add("samples", { n: samples.length });
  if (errors.size > 0) return { title, errors: errors.list(), warnings: warnings.list(), bytes: null };

  // ── sample data: written once, every header that plays it pointing there ──
  const data = new Map();
  const itSamples = samples.map(({ src, c5, name }) => {
    let start = 0, playLost = false;
    const slotOf = () => src.id.slice(1).split(":")[0] | 0;
    let pair = itLoopsOf(src);
    if (pair === null) {
      // A list the module cannot hold: its own loop field, as a player
      // without the list plays it.
      slotWarn(slotOf(), "loopList");
      pair = itLoopsOf({ ...src, loopList: undefined });
    }
    let { loop, sus } = pair;
    if (src.playStart > 0 && src.playStart < src.len) {
      if (![loop, sus].some((l) => l !== null && l.ls < src.playStart)) start = src.playStart;
      else playLost = true;
    }
    if (playLost) slotWarn(slotOf(), "playStart");
    const shift = (l) => (l === null ? null : { ...l, ls: l.ls - start, le: l.le - start });
    const fits = (l) => l !== null && l.le - l.ls >= 1 && l.ls >= 0;
    loop = shift(loop); sus = shift(sus);
    if (!fits(loop)) loop = null;
    if (!fits(sus)) sus = null;
    const len = src.len - start;
    const dKey = src.kind === "pool" ? `${src.ptr + start}:${len}:${src.chan2 < 0 ? -1 : src.chan2 + start}` : src.id;
    if (!data.has(dKey)) data.set(dKey, { src, start, len, offset: 0 });
    const vib = src.vib;
    let vis = 0, vid = 0, vir = 0, vit = 0;
    if (vib && vib.depth > 0) {
      vis = clamp(Math.round((vib.speed * 64) / 255), 0, 64);
      vid = clamp(Math.round((vib.depth * 64) / 255), 1, 64);
      // IT ramps the depth in by ViR/256 a tick; FT2's sweep is the ticks to
      // full depth, and none at all (0) is full depth at once.
      vir = vib.rate > 0 ? vib.rate : vib.sweep > 0 ? clamp(Math.round((vid * 256) / vib.sweep), 1, 255) : 255;
      vit = itLfoWave(vib.wave & 0x0f).x;
    }
    const gain = attenGainOf(src.atten);
    const gvl = clamp(Math.round(64 * gain), 0, 64);
    return {
      name, c5, dKey, len, stereo: src.chan2 >= 0, bits16: src.kind === "f32",
      loop, sus,
      gvl, vol: src.dnv === 0 ? 64 : clamp(Math.round((src.dnv * 64) / 255), 0, 64),
      dfp: src.pan === 0xff ? 32 : 0x80 | clamp(Math.round((src.pan * 64) / 255), 0, 64),
      vis, vid, vir, vit,
    };
  });
  for (const [code, set] of bySlot) {
    warnings.add(code, { slots: [...set].sort((a, b) => a - b).map((s) => hex(s, 2)).join(", ") });
  }

  // Amiga slides were counted for samples at 8363 Hz: over the song again with
  // the C5Speeds its notes did get.
  if (!linear && !opts.scales) {
    const scales = grid.map(({ chans }) => chans.map((rows) => new Float64Array(rows.length).fill(1)));
    let any = false;
    for (let ch = 0; ch < lanes; ch++) {
      let scale = 1;
      grid.forEach(({ chans }, c) => chans[ch].forEach((it, r) => {
        const n = it.entry?.keyboard[it.note * 2 + 1] ?? 0;
        if (n > 0) scale = (samples[n - 1].c5 / 8363) * 2 ** ((it.entry.keyboard[it.note * 2] - it.note) / 12);
        scales[c][ch][r] = scale;
        any ||= Math.abs(scale - 1) > 0.003;
      }));
    }
    if (any) return writeSong(whole, songIndex, { ...opts, scales });
  }

  // ── what the cue sheet says, written into the patterns ──
  // Impulse Tracker skips a cell whose instrument has no sample for its note,
  // command and all; no command of the whole song's may stand in one.
  const silent = (note, inst) => inst > 0 && note <= 119 && !instruments[inst - 1]?.keyboard[note * 2 + 1];
  const skipped = new Set();
  for (let ch = 0; ch < lanes; ch++) {
    let note = 0, inst = 0;
    grid.forEach(({ chans }, c) => chans[ch].forEach((it, r) => {
      if (it.note < 0 && it.inst === 0) return;
      if (it.note >= 0) note = it.note;
      if (it.inst !== 0) inst = it.inst;
      if (!silent(note, inst)) return;
      skipped.add(it);
      const loop = it.fx === fx("S") && it.arg >>> 4 === 0xb;
      if (loop) for (const q of loops.get(`${c}:${ch}`) ?? []) if (q.r === r) q.second = true;
      if (![fx("A"), fx("B"), fx("C"), fx("T"), fx("V"), fx("W")].includes(it.fx) && !loop &&
          !(it.fx === fx("S") && it.arg >>> 4 === 0xe)) return;
      if (!loop) strays.push({ c, r, fx: it.fx, arg: it.arg });
      it.fx = it.arg = 0;
    }));
  }
  const takes = (p) => !p || (p.fx === 0 && p.arg === 0 && !skipped.has(p));

  let flowLost = 0, forced = false;
  const place = (chans, row, fxn, arg) => {
    // The first free effect slot on the row, lanes first, then the channels
    // past them. Whether there was one.
    for (let ch = 0; ch < IT_CHANNELS; ch++) {
      chans[ch] ??= [];
      const c = chans[ch][row];
      if (!takes(c)) continue;
      if (!c) chans[ch][row] = { note: -1, inst: 0, vc: -1, fx: fxn, arg };
      else { c.fx = fxn; c.arg = arg; }
      return true;
    }
    return false;
  };
  for (const [k, list] of loops) {
    const [c, own] = k.split(":").map(Number), chans = grid[c].chans, S = fx("S");
    const at = (ch, r) => (chans[ch] ??= [])[r] ??= { note: -1, inst: 0, vc: -1, fx: 0, arg: 0 };
    // Taud's loop without a start goes back to the top of its cue.
    const start = opts.mend && list[0].x !== 0 ? { r: 0, x: 0, second: !takes(at(own, 0)) } : null;
    if (start !== null) {
      list.unshift(start);
      if (!start.second) Object.assign(at(own, 0), { fx: S, arg: 0xb0 });
    }
    const displaced = settleLoops(list, own, {
      channels: Array.from({ length: IT_CHANNELS }, (_, ch) => ch),
      free: (ch, r) => takes(chans[ch]?.[r]),
      loops: (ch) => (chans[ch] ?? []).some((p) => p && p.fx === S && p.arg >>> 4 === 0xb),
      clear: (ch, r) => { at(ch, r).fx = 0; at(ch, r).arg = 0; },
      put: (ch, r, kind, x) => { at(ch, r).fx = S; at(ch, r).arg = (kind === "loop" ? 0xb0 : 0xe0) | x; },
    });
    counts.dropped += displaced.length;
    forced ||= displaced.includes(start);
  }
  for (const { c, r, fx: fxn, arg } of strays) if (!place(grid[c].chans, r, fxn, arg)) flowLost++;
  for (let c = 0; c < orders; c++) {
    const flow = infos[c].flow;
    if (flow === null) continue;
    const { chans, rows } = grid[c];
    const last = rows - 1;
    if (chans.some((rs) => rs[last] && (rs[last].fx === fx("B") || rs[last].fx === fx("C")))) continue;
    // GOBACK, SKIP and JUMP: the order after this one is somewhere else.
    const target = flow.type === 1 ? Math.max(c - flow.arg, 0) : flow.type === 2 ? c + flow.arg : flow.arg;
    if (target > 0xff) { rounded(); continue; }
    if (!place(chans, last, fx("B"), target)) flowLost++;
  }
  // A shorter cue ends with a break, in a pattern of 32 rows.
  for (const g of grid) {
    const last = g.rows - 1, leaves = g.chans.some((rs) => rs?.[last]?.fx === fx("B") || rs?.[last]?.fx === fx("C"));
    if (g.rows < IT_CLASSIC_ROWS && (leaves || place(g.chans, last, fx("C"), 0))) g.rows = IT_CLASSIC_ROWS;
  }
  // Taud's song is over at its last cue's break; a module's goes on in the first
  // order, at the row the break names.
  if (opts.mend) {
    const { chans, rows } = grid[orders - 1], B = fx("B"), C = fx("C");
    for (let r = 0; r < rows; r++) {
      if (chans.some((rs) => rs?.[r]?.fx === B)) continue;
      for (const rs of chans) if (rs?.[r]?.fx === C) rs[r].arg = 0;
    }
  }
  if (flowLost > 0) warnings.add("flowLost", { n: flowLost });
  // What of it Impulse Tracker goes by, and where that takes it.
  const commands = (c, r) => grid[c].chans.flatMap((rows, ch) => {
    const it = rows?.[r];
    if (!it) return [];
    const kind = it.fx === fx("B") ? "B" : it.fx === fx("C") ? "C" : it.fx !== fx("S") ? "" :
      it.arg >>> 4 === 0xb ? "L" : it.arg >>> 4 === 0xe ? "E" : "";
    const names = skipped.size > 0 && (it.note >= 0 || it.inst > 0) ? [[ch, "N", [it.note >= 0 ? it.note : null, it.inst || null]]] : [];
    return kind === "" ? names : [...names, [ch, kind, it.fx === fx("S") ? it.arg & 0xf : it.arg]];
  });

  // ── patterns: one per order, the same ones shared ──
  const patterns = [];
  const patternIndex = new Map();
  const orderList = [];
  for (const { rows, chans } of grid) {
    const bytes = packPattern(chans, rows);
    const key = bytes.join(",");
    let idx = patternIndex.get(key);
    if (idx === undefined) {
      idx = patterns.length;
      patternIndex.set(key, idx);
      patterns.push(bytes);
    }
    orderList.push(idx);
  }
  if (patterns.length > IT_PATTERNS) {
    errors.add("patterns", { n: patterns.length });
    return { title, errors: errors.list(), warnings: warnings.list(), bytes: null };
  }
  if (patterns.length > IT_CLASSIC_PATTERNS) warnings.add("manyPatterns", { n: patterns.length });
  if (instCount > IT_CLASSIC || samples.length > IT_CLASSIC) {
    warnings.add("manySlots", { n: Math.max(instCount, samples.length) });
  }
  if (counts.dropped > 0) warnings.add("dropped", { n: counts.dropped });
  if (counts.rounded > 0) warnings.add("rounded", { n: counts.rounded });
  if (counts.fastFade > 0) warnings.add("fastFade", { n: counts.fastFade });
  if (counts.envelopeLength > 0) warnings.add("envelopeLength", { n: counts.envelopeLength });
  if (data.size > 0 && [...data.values()].some((d) => d.src.chan2 >= 0)) warnings.add("stereo");

  // ── the message ──
  let message = (doc.projectString?.("PMsg") ?? "").replace(/\r\n?/g, "\n");
  if (message.length > IT_MESSAGE_MAX) { message = message.slice(0, IT_MESSAGE_MAX); warnings.add("message"); }

  // A speed or tempo set on the first row is the song's starting one: the
  // header says so too (as it2taud reads a module), the row keeping it.
  let speed = song.tickRate, tempo = clamp(song.bpm, BPM_MIN, BPM_MAX);
  for (const rs of grid[0]?.chans ?? []) {
    const c = rs[0];
    if (c?.fx === fx("A") && c.arg > 0) speed = c.arg;
    if (c?.fx === fx("T") && c.arg >= 0x20) tempo = c.arg;
  }
  // A channel past the last one the song writes into is not a lane to an
  // importer (it2taud keeps a gap, never a tail), so its pan stays the
  // default rather than one nothing plays (a subsong of a project whose other
  // songs use more lanes).
  let lastUsed = -1;
  for (const { chans } of grid) {
    chans.forEach((rs, ch) => {
      if (ch > lastUsed && rs.some((it) => it.note >= 0 || it.inst > 0 || it.vc >= 0 || it.fx !== 0)) lastUsed = ch;
    });
  }
  chnPan.fill(null, lastUsed + 1);
  const meta = doc.meta?.songMeta?.[songIndex];
  return {
    title, errors: [], warnings: warnings.list(), forced,
    walk: walkOf(rowsImpulseTracker(commands, grid.map(({ rows }) => rows), silent)),
    bytes: writeIt({
      title: latin1(storedTitle, 26),
      highlight: [meta?.beatPri || 4, meta?.beatSec || 16].map((b) => Math.max(1, Math.round(b / (fold?.n ?? 1)))),
      linear, speed, tempo,
      globalVolume: clamp(Math.round((song.globalVolume * 128) / 255), 0, 128),
      mixVolume: clamp(Math.round((song.mixingVolume * 128) / 255), 0, 128),
      chnPan: chnPan.map((p) => (p === null ? 32 : it64(p))),
      orderList, instruments, samples: itSamples, data, patterns,
      message: [...message].map((ch) => (ch === "\n" ? "\r" : ch)).join(""),
      doc,
    }),
  };
}

/** Every song of the project, each its own module. */
export function exportItSongs(doc) {
  return doc.songs.map((_, i) => ({ songIndex: i, ...exportItSong(doc, i) }));
}

/** The file name for song `songIndex` of a project saved as `base`. */
export function itFileName(base, songIndex, songCount) {
  return songCount > 1 ? `${base}-${songIndex + 1}.it` : `${base}.it`;
}

// ── the file ────────────────────────────────────────────────────────────────

/**
 * One pattern, packed as IT packs it (ITTECH.TXT): per
 * channel, a mask that names the fields present, and the last value of each
 * field recalled instead of repeated.
 */
function packPattern(chans, rows) {
  const out = [];
  const last = Array.from({ length: IT_CHANNELS }, () => ({ note: -1, inst: -1, vc: -1, fx: -1, arg: -1, mask: -1 }));
  for (let r = 0; r < rows; r++) {
    for (let ch = 0; ch < IT_CHANNELS; ch++) {
      const c = chans[ch]?.[r];
      if (!c) continue;
      let m = 0;
      if (c.note >= 0) m |= 1;
      if (c.inst > 0) m |= 2;
      if (c.vc >= 0) m |= 4;
      if (c.fx > 0 || c.arg > 0) m |= 8;
      if (m === 0) continue;
      const l = last[ch];
      if ((m & 1) && c.note === l.note) { m = (m & ~1) | 0x10; } else if (m & 1) l.note = c.note;
      if ((m & 2) && c.inst === l.inst) { m = (m & ~2) | 0x20; } else if (m & 2) l.inst = c.inst;
      if ((m & 4) && c.vc === l.vc) { m = (m & ~4) | 0x40; } else if (m & 4) l.vc = c.vc;
      if ((m & 8) && c.fx === l.fx && c.arg === l.arg) { m = (m & ~8) | 0x80; } else if (m & 8) { l.fx = c.fx; l.arg = c.arg; }
      if (m === l.mask) out.push(ch + 1);
      else { l.mask = m; out.push((ch + 1) | 0x80, m); }
      if (m & 1) out.push(c.note);
      if (m & 2) out.push(c.inst);
      if (m & 4) out.push(c.vc);
      if (m & 8) out.push(c.fx, c.arg);
    }
    out.push(0);
  }
  const bytes = new Uint8Array(8 + out.length);
  const dv = new DataView(bytes.buffer);
  dv.setUint16(0, out.length, true);
  dv.setUint16(2, rows, true);
  bytes.set(out, 8);
  return bytes;
}

const HEADER = 0xc0;
const INSTRUMENT_SIZE = 554;
const SAMPLE_SIZE = 80;

function writeIt(m) {
  const insCount = m.instruments.length;
  const smpCount = m.samples.length;
  const ordCount = m.orderList.length + 1;
  const msgBytes = m.message.length > 0 ? m.message.length + 1 : 0;
  const paraEnd = HEADER + ordCount + 4 * (insCount + smpCount + m.patterns.length);
  const msgOffset = paraEnd;
  let pos = msgOffset + msgBytes;
  const insAt = [], smpAt = [], patAt = [];
  for (let i = 0; i < insCount; i++) { insAt.push(pos); pos += INSTRUMENT_SIZE; }
  for (let i = 0; i < smpCount; i++) { smpAt.push(pos); pos += SAMPLE_SIZE; }
  for (const p of m.patterns) { patAt.push(pos); pos += p.length; }
  for (const d of m.data.values()) {
    d.offset = pos;
    const frames = d.len * (d.src.chan2 >= 0 ? 2 : 1);
    pos += d.src.kind === "f32" ? frames * 2 : frames;
  }

  const out = new Uint8Array(pos);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x4d, 0x50, 0x4d], 0);               // IMPM
  out.set(m.title.subarray(0, 25), 4);
  out[0x1e] = m.highlight[0] & 0xff;
  out[0x1f] = m.highlight[1] & 0xff;
  dv.setUint16(0x20, ordCount, true);
  dv.setUint16(0x22, insCount, true);
  dv.setUint16(0x24, smpCount, true);
  dv.setUint16(0x26, m.patterns.length, true);
  const filters = m.instruments.some((i) => i && (i.ifc || i.ifr || i.filterEnv));
  dv.setUint16(0x28, 0x0214, true);                    // Cwt/v: IT 2.14, for IT-compatible playback
  dv.setUint16(0x2a, filters ? 0x0217 : 0x0214, true); // Cmwt: filters arrived in 2.17
  dv.setUint16(0x2c, 0x01 | 0x04 | (m.linear ? 0x08 : 0), true); // stereo, instruments, slides
  dv.setUint16(0x2e, (msgBytes > 0 ? 1 : 0) | 4, true);           // message, row highlight
  out[0x30] = m.globalVolume;
  out[0x31] = m.mixVolume;
  out[0x32] = m.speed & 0xff;
  out[0x33] = m.tempo & 0xff;
  out[0x34] = 128;                                     // panning separation
  dv.setUint16(0x36, msgBytes, true);
  dv.setUint32(0x38, msgBytes > 0 ? msgOffset : 0, true);
  for (let ch = 0; ch < IT_CHANNELS; ch++) {
    out[0x40 + ch] = m.chnPan[ch];
    out[0x80 + ch] = 64;
  }
  m.orderList.forEach((p, i) => { out[HEADER + i] = p; });
  out[HEADER + m.orderList.length] = 0xff;
  let o = HEADER + ordCount;
  for (const a of insAt) { dv.setUint32(o, a, true); o += 4; }
  for (const a of smpAt) { dv.setUint32(o, a, true); o += 4; }
  for (const a of patAt) { dv.setUint32(o, a, true); o += 4; }
  for (let i = 0; i < m.message.length; i++) {
    const c = m.message.charCodeAt(i);
    out[msgOffset + i] = c === 0x0d ? 0x0d : c < 0x20 || (c >= 0x7f && c < 0xa0) || c > 0xff ? 0x3f : c;
  }

  m.instruments.forEach((ins, i) => writeInstrument(out, insAt[i], ins));
  m.samples.forEach((s, i) => writeSample(out, smpAt[i], s, m.data.get(s.dKey).offset));
  m.patterns.forEach((p, i) => out.set(p, patAt[i]));
  const bin = m.doc.sampleBin;
  for (const d of m.data.values()) {
    const { src, start, len, offset } = d;
    if (src.kind === "f32") {
      for (let i = 0; i < len; i++) {
        dv.setInt16(offset + i * 2, clamp(Math.round(src.pcm[i] * 32767), -32768, 32767), true);
      }
      continue;
    }
    // The pool is unsigned; IT samples are signed (Cvt bit 0). A stereo pair
    // goes channel after channel, as IT stores it.
    const spans = src.chan2 >= 0 ? [src.ptr + start, src.chan2 + start] : [src.ptr + start];
    spans.forEach((p, c) => {
      for (let j = 0; j < len; j++) out[offset + c * len + j] = bin[p + j] ^ 0x80;
    });
  }
  return out;
}

function writeInstrument(out, at, ins) {
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x4d, 0x50, 0x49], at);              // IMPI
  if (ins === null) {
    // A slot no IT instrument lands in (identity numbering): empty, but valid.
    out[at + 0x19] = 32 | 0x80;
    out[at + 0x18] = 128;
    out[at + 0x17] = IT_C5;
    out[at + 0x3d] = 0xff;
    dv.setUint16(at + 0x3e, 0xffff, true);
    for (let k = 0; k < IT_KEYS; k++) out[at + 0x40 + k * 2] = k;
    const blank = itEnvelope(null, 0, 0, "vol", 1, null).bytes;
    out.set(blank, at + 0x130);
    out.set(itEnvelope(null, 0, 0, "pan", 1, null).bytes, at + 0x182);
    out.set(itEnvelope(null, 0, 0, "pitch", 1, null).bytes, at + 0x1d4);
    return;
  }
  out[at + 0x11] = ins.nna;
  out[at + 0x12] = ins.dct;
  out[at + 0x13] = ins.dca;
  dv.setUint16(at + 0x14, ins.fadeout, true);
  dv.setInt8(at + 0x16, ins.pps);
  out[at + 0x17] = ins.ppc;
  out[at + 0x18] = ins.gbv;
  out[at + 0x19] = ins.dfp;
  out[at + 0x1a] = ins.rv;
  out[at + 0x1b] = ins.rp;
  out.set(nameBytes(ins.name, 26), at + 0x20);
  out[at + 0x3a] = ins.ifc;
  out[at + 0x3b] = ins.ifr;
  out[at + 0x3c] = 0;                                  // MIDI channel: off
  out[at + 0x3d] = 0xff;                               // MIDI program: off
  dv.setUint16(at + 0x3e, 0xffff, true);               // MIDI bank: off
  out.set(ins.keyboard, at + 0x40);
  out.set(ins.volEnv, at + 0x130);
  out.set(ins.panEnv, at + 0x182);
  out.set(ins.pfEnv, at + 0x1d4);
}

function writeSample(out, at, s, dataOffset) {
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x4d, 0x50, 0x53], at);              // IMPS
  out[at + 0x11] = s.gvl;
  let flags = 0x01;
  if (s.bits16) flags |= 0x02;
  if (s.stereo) flags |= 0x04;
  if (s.loop) flags |= 0x10 | (s.loop.pingpong ? 0x40 : 0);
  if (s.sus) flags |= 0x20 | (s.sus.pingpong ? 0x80 : 0);
  out[at + 0x12] = flags;
  out[at + 0x13] = s.vol;
  out.set(nameBytes(s.name, 26), at + 0x14);
  out[at + 0x2e] = 0x01;                               // signed samples
  out[at + 0x2f] = s.dfp;
  dv.setUint32(at + 0x30, s.len, true);
  dv.setUint32(at + 0x34, s.loop ? s.loop.ls : 0, true);
  dv.setUint32(at + 0x38, s.loop ? s.loop.le : 0, true);
  dv.setUint32(at + 0x40, s.sus ? s.sus.ls : 0, true);
  dv.setUint32(at + 0x44, s.sus ? s.sus.le : 0, true);
  dv.setUint32(at + 0x3c, s.c5, true);
  dv.setUint32(at + 0x48, dataOffset, true);
  out[at + 0x4c] = s.vis;
  out[at + 0x4d] = s.vid;
  out[at + 0x4e] = s.vir;
  out[at + 0x4f] = s.vit;
}
