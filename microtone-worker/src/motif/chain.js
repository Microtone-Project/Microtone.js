// An effect rack written in TML (item 260), where it is called a `chain`: a
// `chain NAME { … }` declaration, or a record given straight to an instrument's
// `chain`, read into the block the Instruments view's Effect rack tab edits (TAUD_FILE_FORMAT.md §9.15; the
// engine's imix.js). Every piece takes the tab's own words, snake_case; a
// piece named is inserted, one left out is not in the chain at all.
//
// Every value is checked against the range the tab offers (imix.js IMX_RANGE)
// and refused outside it, rather than clamped as the codec clamps a file: a
// program that asks for a 30 dB trim has made a mistake worth hearing about.

import {
  IMX_ITRM, IMX_EXPD, IMX_EQU1, IMX_EQU2, IMX_COMP, IMX_DEQ1, IMX_DEQ2, IMX_TSH1, IMX_SATU, IMX_UNIS, IMX_VERB, IMX_DLAY,
  IMX_LIMI, IMX_MXTL, IMX_HARM, IMX_HARM_MAX, IMX_RANGE, IMX_EQ_MAX_BANDS, IMX_COMP_MAX_BANDS, IMX_TSH_MAX_BANDS, IMX_UNIS_MIN_VOICES,
  IMX_UNIS_MAX_VOICES, IMX_WET_APPLICABLE, FX16, defaultEquipment, defaultCompBand, defaultTshBand,
  defaultCrossovers, normaliseEquipment, isCutShape, insertedEquipment, IMX_VERB_MAX_BANDS,
} from "../../core/engine/imix.js";
import { asList, fail } from "./values.js";
import { str, bool, int, num, oneOf, any, oversampling, compMode, readOptions } from "./options.js";
import { evaluateRecipe, joinRecipe, HARM_DEFAULT_COUNT } from "../doc/harmrecipe.js";

/** The pieces by the name a program gives them, in the chain's own order. */
export const CHAIN_PIECES = Object.freeze({
  harmonic_filter: IMX_HARM, input_trim: IMX_ITRM, expander: IMX_EXPD, equaliser_1: IMX_EQU1, dynamic_eq_1: IMX_DEQ1, transient_shaper_1: IMX_TSH1, compressor: IMX_COMP,
  equaliser_2: IMX_EQU2, dynamic_eq_2: IMX_DEQ2, unison: IMX_UNIS, saturator: IMX_SATU,
  tape_delay: IMX_DLAY, reverb: IMX_VERB, limiter: IMX_LIMI, mix_tool: IMX_MXTL,
});

const CHAIN = {
  name: str, on: bool,
  mode: oneOf({ separate: false, bus: true }),
  order: oneOf({ delay_reverb: 0, reverb_delay: 1 }),
  ...Object.fromEntries(Object.keys(CHAIN_PIECES).map((k) => [k, any])),
};

/** A number in one of IMX_RANGE's ranges, `scale` converting what the
 *  program writes into what the range counts (ms → 16.16 s, say). */
const ranged = (key, scale = 1, unit = "") => (v, what) => {
  const [lo, hi] = IMX_RANGE[key];
  const fmt = (x) => `${Number((x / scale).toPrecision(3))}`;
  if (typeof v !== "number" || !Number.isFinite(v)) throw fail(`${what} must be a number`);
  const x = v * scale;
  if (x < lo - 1e-9 || x > hi + 1e-9) throw fail(`${what} must be ${fmt(lo)}…${fmt(hi)}${unit}, not ${v}${unit}`);
  return x;
};
/** The tape delay's ping-pong: true (= "left") or "left", the echoes going
 *  L-R-L-R; "right", R-L-R-L; false, none. Read as [pingPong, pingRight]. */
const pingSide = (v, what) => {
  if (v === true || v === "left") return [true, false];
  if (v === "right") return [true, true];
  if (v === false) return [false, false];
  throw fail(`${what} must be true, false, "left" or "right"`);
};
const MS_FX = FX16 / 1000;          // milliseconds → 16.16 seconds
const TICK_QT = 4 * FX16;           // ticks → 16.16 quarter ticks
/** The titlebar's Mix: how much of the processed sound replaces the dry one. */
const mix = num(0, 1);

const EQ_SHAPES = { high_pass: 0, low_shelf: 1, bell: 2, high_shelf: 3, low_pass: 4, notch: 5 };
const EQ_BAND = {
  on: bool, shape: oneOf(EQ_SHAPES), freq: ranged("eqFreq"), gain: ranged("eqGainDb"), q: ranged("eqQ"),
  slope: (v, what) => {
    if (v === 12 || v === 24 || v === 36 || v === 48) return v / 12 - 1;
    throw fail(`${what} is 12, 24, 36 or 48 (dB per octave)`);
  },
};
const COMP_BAND = {
  on: bool, threshold: ranged("compThreshDb"), ratio: ranged("compRatio"), attack: ranged("compAttackMs"),
  release: ranged("compReleaseMs"), knee: ranged("compKneeDb"), make_up: ranged("compMakeupDb"),
};
const TSH_BAND = {
  on: bool, attack: ranged("tshGainDb"), sustain: ranged("tshGainDb"), attack_time: ranged("tshAttackMs"),
  sustain_time: ranged("tshReleaseMs"), output: ranged("tshOutDb"),
};
const DEQ_BAND = {
  on: bool, freq: ranged("eqFreq"), q: ranged("eqQ"), gain: ranged("eqGainDb"),
  threshold: ranged("compThreshDb"), ratio: ranged("compRatio"), attack: ranged("compAttackMs"),
  release: ranged("compReleaseMs"), range: ranged("deqRangeDb"), actor_gain: ranged("deqActorDb"),
  above: oneOf({ cut: false, boost: true }), sidechain_freq: ranged("eqFreq"), sidechain_q: ranged("eqQ"),
  // What a sidechain was called until 6.1.1: programs that say so still build.
  sensor_freq: ranged("eqFreq"), sensor_q: ranged("eqQ"),
};
/** A dynamic EQ's six bands, by the names its band buttons carry (LS B1…B4
 *  HS), and where each sits in the piece's fixed band list. */
const DEQ_BANDS = { low_shelf: 0, bell_1: 2, bell_2: 3, bell_3: 4, bell_4: 5, high_shelf: 1 };
const LFO = {
  waveform: oneOf({ sine: 0, triangle: 1, square: 2, saw_up: 3, saw_down: 4, random: 5, smooth_random: 6 }),
  rate: ranged("lfoHz", FX16, " Hz"), period_ticks: ranged("lfoQt", TICK_QT, " ticks"),
  depth: ranged("lfoDepth"), restart: bool,
};
const PIECE = {
  [IMX_ITRM]: { on: bool, gain: ranged("trimDb") },
  [IMX_EXPD]: {
    on: bool, mix, detector: oneOf({ peak: 0, rms: 1 }),
    threshold: ranged("expdThreshDb"), floor: ranged("expdThreshDb"), ratio: ranged("compRatio"), range: ranged("expdRangeDb"),
    attack: ranged("compAttackMs"), hold: ranged("expdHoldMs"), release: ranged("compReleaseMs"),
    hysteresis: ranged("expdHysteresisDb"), key_low_cut: ranged("keyLowCut"), key_high_cut: ranged("keyHighCut"),
  },
  [IMX_EQU1]: { on: bool, oversampling, bands: any },
  [IMX_COMP]: { ...COMP_BAND, on: bool, mix, detector: oneOf({ peak: 0, rms: 1 }), mode: compMode, crossovers: any, bands: any },
  [IMX_TSH1]: { ...TSH_BAND, on: bool, mix, crossovers: any, bands: any },
  [IMX_DEQ1]: { on: bool, oversampling, ...Object.fromEntries(Object.keys(DEQ_BANDS).map((k) => [k, any])) },
  [IMX_UNIS]: {
    on: bool, mix, voices: int(IMX_UNIS_MIN_VOICES, IMX_UNIS_MAX_VOICES), detune: ranged("unisDetune"),
    width: ranged("unisWidth"), spacing: ranged("unisSpacing"), detune_lfo: any, width_lfo: any,
    detune_centre_lfo: any, width_centre_lfo: any,
  },
  [IMX_SATU]: {
    on: bool, mix, curve: oneOf({ tape: 0, soft_clip: 1, hard_clip: 2, tube: 3, wavefolder: 4 }),
    drive: ranged("satDriveDb"), input: ranged("satTrimDb"), output: ranged("satTrimDb"), bias: ranged("satBias"),
  },
  [IMX_DLAY]: {
    on: bool, mix, time: ranged("dlaySec", MS_FX, " ms"), time_ticks: ranged("dlayQt", TICK_QT, " ticks"),
    feedback: ranged("dlayFeedback"), high_cut: ranged("dlayHighCut"), low_cut: ranged("dlayLowCut"),
    wow: ranged("dlayWow"), drive: ranged("dlayDriveDb"), ping_pong: pingSide,
  },
  [IMX_VERB]: {
    on: bool, mix, size: ranged("verbSize"), decay: ranged("verbDecay"), damping: ranged("verbDamping"),
    low_damping: ranged("verbLowDamping"), pre_delay: ranged("verbPreDelay", MS_FX, " ms"), crossovers: any, band_times: any,
  },
  [IMX_LIMI]: { on: bool, ceiling: ranged("limCeilingDb"), release: ranged("limReleaseMs"), gain: ranged("limGainDb"), true_peak: bool },
  [IMX_MXTL]: {
    on: bool, gain: ranged("mxGainDb"), width: ranged("mxWidth"), swap: bool, invert_left: bool,
    invert_right: bool, remove_dc: bool,
  },
  [IMX_HARM]: {
    on: bool, mix, harmonics: any, level: any, up_to: int(1, IMX_HARM_MAX), gains: any,
    width: ranged("harmWidth"), stretch: ranged("harmStretch"), root_offset: ranged("harmCents"),
  },
};
PIECE[IMX_EQU2] = PIECE[IMX_EQU1];
PIECE[IMX_DEQ2] = PIECE[IMX_DEQ1];

const COMP_FIELDS = { threshold: "threshDb", ratio: "ratio", attack: "attackMs", release: "releaseMs", knee: "kneeDb", make_up: "makeupDb" };
const TSH_FIELDS = { attack: "attackDb", sustain: "sustainDb", attack_time: "attackMs", sustain_time: "releaseMs", output: "outDb" };

function lfoOf(v, what) {
  const o = readOptions(v, LFO, what);
  if (o.rate !== undefined && o.period_ticks !== undefined) throw fail(`${what}: give its rate (Hz) or its period in ticks, not both`);
  const sync = o.period_ticks !== undefined;
  return {
    wave: o.waveform ?? 0, retrigger: o.restart ?? false, sync,
    rate: Math.round(sync ? o.period_ticks : o.rate ?? FX16 / 2), depth: o.depth ?? 0,
  };
}

/** One piece's record → its parameters, starting from what the tab inserts. */
function pieceOf(id, v, what) {
  const o = readOptions(v, PIECE[id], what);
  const e = defaultEquipment(id);
  e.bypass = o.on === false;
  if (o.mix !== undefined) e.dry = Math.round(255 * (1 - o.mix));
  switch (id) {
    case IMX_ITRM: if (o.gain !== undefined) e.gainDb = o.gain; break;
    case IMX_EXPD:
      for (const [k, to] of [["detector", "detector"], ["threshold", "threshDb"], ["floor", "floorDb"], ["ratio", "ratio"], ["range", "rangeDb"],
        ["attack", "attackMs"], ["hold", "holdMs"], ["release", "releaseMs"], ["hysteresis", "hysteresisDb"],
        ["key_low_cut", "keyLowCut"], ["key_high_cut", "keyHighCut"]]) if (o[k] !== undefined) e[to] = o[k];
      // A key filter written is a key filter switched on.
      e.keyFilter = o.key_low_cut !== undefined || o.key_high_cut !== undefined;
      // No floor is −∞, a pure expander; a floor at the threshold is a pure gate.
      if (e.floorDb > e.threshDb) throw fail(`${what}: the floor (${e.floorDb} dB) must not be above the threshold (${e.threshDb} dB)`);
      if (o.floor === undefined && o.hysteresis !== undefined) throw fail(`${what}: a hysteresis is the floor's — give it a floor`);
      break;
    case IMX_EQU1: case IMX_EQU2:
      e.over = o.oversampling ?? 0;
      if (o.bands !== undefined) {
        const list = asList(o.bands, `${what}'s bands`);
        if (list.length > IMX_EQ_MAX_BANDS) throw fail(`${what} has at most ${IMX_EQ_MAX_BANDS} bands, not ${list.length}`);
        e.bands = list.map((b, i) => {
          const w = `${what}'s band ${i + 1}`;
          const f = readOptions(b, EQ_BAND, w);
          if (f.shape === undefined) throw fail(`${w} needs a shape: ${Object.keys(EQ_SHAPES).map((x) => `"${x}"`).join(", ")}`);
          if (f.slope !== undefined && !isCutShape(f.shape)) throw fail(`${w}: only a high_pass or a low_pass has a slope`);
          const bell = f.shape === 2 || f.shape === 5;
          return {
            on: f.on ?? true, shape: f.shape, slope: f.slope ?? 0, freq: f.freq ?? 1000, gainDb: f.gain ?? 0,
            q: f.q ?? (bell ? 1 : Math.SQRT1_2),
          };
        });
      }
      break;
    case IMX_COMP:
      if (o.detector !== undefined) e.detector = o.detector;
      if (o.mode !== undefined) e.feedback = o.mode;
      multiband(e, o, what, COMP_BAND, COMP_FIELDS, IMX_COMP_MAX_BANDS, defaultCompBand);
      break;
    case IMX_TSH1:
      multiband(e, o, what, TSH_BAND, TSH_FIELDS, IMX_TSH_MAX_BANDS, defaultTshBand);
      break;
    case IMX_DEQ1: case IMX_DEQ2:
      e.over = o.oversampling ?? 0;
      for (const [name, at] of Object.entries(DEQ_BANDS)) {
        if (o[name] === undefined) continue;
        const w = `${what}'s ${name}`;
        const f = readOptions(o[name], DEQ_BAND, w);
        const b = e.bands[at];
        b.on = f.on ?? true;
        if (f.freq !== undefined) b.freq = f.freq;
        if (f.q !== undefined) b.q = f.q;
        if (f.gain !== undefined) b.gainDb = f.gain;
        for (const [k, to] of [["threshold", "threshDb"], ["ratio", "ratio"], ["attack", "attackMs"],
          ["release", "releaseMs"], ["range", "rangeDb"], ["actor_gain", "actorDb"]]) if (f[k] !== undefined) b[to] = f[k];
        if (f.above !== undefined) b.boost = f.above;
        const senseFreq = f.sidechain_freq ?? f.sensor_freq, senseQ = f.sidechain_q ?? f.sensor_q;
        b.unlinked = senseFreq !== undefined || senseQ !== undefined;
        b.senseFreq = senseFreq ?? b.freq;
        b.senseQ = senseQ ?? b.q;
      }
      break;
    case IMX_UNIS:
      for (const [k, to] of [["voices", "voices"], ["detune", "detune"], ["width", "width"], ["spacing", "spacing"]]) {
        if (o[k] !== undefined) e[to] = o[k];
      }
      for (const [k, to] of [["detune_lfo", "detuneLfo"], ["width_lfo", "widthLfo"], ["detune_centre_lfo", "detuneOriginLfo"],
        ["width_centre_lfo", "widthOriginLfo"]]) if (o[k] !== undefined) e[to] = lfoOf(o[k], `${what}'s ${k}`);
      break;
    case IMX_SATU:
      for (const [k, to] of [["curve", "curve"], ["drive", "driveDb"], ["input", "inDb"], ["output", "outDb"], ["bias", "bias"]]) {
        if (o[k] !== undefined) e[to] = o[k];
      }
      break;
    case IMX_DLAY:
      if (o.time !== undefined && o.time_ticks !== undefined) throw fail(`${what}: give its time in ms or in ticks, not both`);
      if (o.time !== undefined) { e.sync = false; e.time = Math.round(o.time); }
      if (o.time_ticks !== undefined) { e.sync = true; e.time = Math.round(o.time_ticks); }
      for (const [k, to] of [["feedback", "feedback"], ["high_cut", "highCut"], ["low_cut", "lowCut"], ["wow", "wow"],
        ["drive", "driveDb"]]) if (o[k] !== undefined) e[to] = o[k];
      if (o.ping_pong !== undefined) [e.pingPong, e.pingRight] = o.ping_pong;
      break;
    case IMX_VERB:
      for (const [k, to] of [["size", "size"], ["decay", "decay"], ["damping", "damping"]]) if (o[k] !== undefined) e[to] = o[k];
      if (o.pre_delay !== undefined) e.preDelay = Math.round(o.pre_delay);
      if (o.low_damping !== undefined) { e.lowDampOn = true; e.lowDamping = o.low_damping; }
      verbBands(e, o, what);
      break;
    case IMX_LIMI:
      for (const [k, to] of [["ceiling", "ceilingDb"], ["release", "releaseMs"], ["gain", "gainDb"], ["true_peak", "truePeak"]]) {
        if (o[k] !== undefined) e[to] = o[k];
      }
      break;
    case IMX_MXTL:
      for (const [k, to] of [["gain", "gainDb"], ["width", "width"], ["swap", "swap"], ["invert_left", "invL"],
        ["invert_right", "invR"], ["remove_dc", "removeDc"]]) if (o[k] !== undefined) e[to] = o[k];
      break;
    case IMX_HARM:
      harmOf(e, o, what);
      break;
    default: throw fail(`internal error: no piece ${id}`);
  }
  if (!IMX_WET_APPLICABLE.has(id)) e.dry = 0;
  return normaliseEquipment(id, e);
}

/** A reverb's bands: a multiplier of the decay for each, low to high, and where
 *  they part. A reverb given bands is damped only where the program says so;
 *  one without them is the one with the damping it always was. */
function verbBands(e, o, what) {
  if (o.band_times === undefined) {
    if (o.crossovers !== undefined) throw fail(`${what}: crossovers part its bands — give it band_times`);
    return;
  }
  const times = asList(o.band_times, `${what}'s band_times`).map((x, i) => ranged("verbTime", 1, "×")(x, `${what}'s band time ${i + 1}`));
  const n = times.length;
  if (n < 2 || n > IMX_VERB_MAX_BANDS) throw fail(`${what} has 2…${IMX_VERB_MAX_BANDS} band_times, not ${n}`);
  e.bands = times.map((time) => ({ time }));
  e.dampOn = o.damping !== undefined;
  const as = insertedEquipment(IMX_VERB).crossovers;
  e.crossovers = o.crossovers !== undefined ? crossoverList(o.crossovers, n, what) : as.length === n - 1 ? as : defaultCrossovers(n);
}

/** `n` bands' crossovers, as a program lists them. */
function crossoverList(list, n, what) {
  const xs = asList(list, `${what}'s crossovers`).map((x, i) => ranged("xover")(x, `${what}'s crossover ${i + 1}`));
  if (xs.length !== n - 1) throw fail(`${what}: ${n} band${n === 1 ? "" : "s"} take${n === 1 ? "s" : ""} ${n - 1} crossover${n === 2 ? "" : "s"}, not ${xs.length}`);
  for (let i = 1; i < xs.length; i++) if (!(xs[i] > xs[i - 1])) throw fail(`${what}'s crossovers must rise`);
  return xs;
}

/** A harmonic's level written in a list of gains: dB, or none (removed). */
const harmLevel = (v, what) => {
  if (v === null) return -Infinity;
  const [lo, hi] = IMX_RANGE.harmGainDb;
  if (typeof v !== "number" || !Number.isFinite(v)) throw fail(`${what} must be a number of dB, or none to remove the harmonic`);
  if (v < lo || v > hi) throw fail(`${what} must be ${lo}…${hi} dB (or none to remove it), not ${v}`);
  return v;
};

/**
 * The harmonic filter, in the tab's words: `harmonics` and `level` — each the
 * function writer's expression in n (a string), or `harmonics` a list of
 * harmonic numbers and `level` a number of dB — worked out up to `up_to`, as
 * the tab works them out (so the tab shows the same recipe); or `gains`, the
 * levels drawn by hand (none removes a harmonic).
 */
function harmOf(e, o, what) {
  for (const [k, to] of [["width", "width"], ["stretch", "stretch"], ["root_offset", "cents"]]) if (o[k] !== undefined) e[to] = o[k];
  if (o.gains !== undefined) {
    if (o.harmonics !== undefined || o.level !== undefined || o.up_to !== undefined) {
      throw fail(`${what}: give its gains, or harmonics and a level, not both`);
    }
    const list = asList(o.gains, `${what}'s gains`);
    if (list.length > IMX_HARM_MAX) throw fail(`${what} has at most ${IMX_HARM_MAX} gains, not ${list.length}`);
    e.gains = list.map((g, i) => harmLevel(g, `${what}'s gain ${i + 1}`));
    e.recipe = "";
    return;
  }
  if (o.harmonics === undefined && o.level === undefined) return;
  let which = "true", count = o.up_to;
  if (typeof o.harmonics === "string") which = o.harmonics;
  else if (o.harmonics !== undefined) {
    const ns = asList(o.harmonics, `${what}'s harmonics`).map((n, i) => {
      if (!Number.isInteger(n) || n < 1 || n > IMX_HARM_MAX) throw fail(`${what}'s harmonic ${i + 1} must be a whole number 1…${IMX_HARM_MAX}, not ${n}`);
      return n;
    });
    which = `contains([${ns.join(", ")}], n)`;
    count ??= Math.max(...ns);
  }
  let level = "-inf";
  if (typeof o.level === "string") level = o.level;
  else if (o.level !== undefined) level = String(harmLevel(o.level, `${what}'s level`)).replace("-Infinity", "-inf");
  count ??= HARM_DEFAULT_COUNT;
  const r = evaluateRecipe(which, level, count);
  if (r.error) throw fail(`${what}'s ${r.which ? "harmonics" : "level"}: ${r.error}${r.n ? ` (at n = ${r.n})` : ""}`);
  e.gains = r.gains;
  e.recipe = joinRecipe(which, level, count);
}

/**
 * The compressor's and the transient shaper's bands: either one band's fields
 * at the top of the piece's record, or `bands`, a list of such records (each
 * with `on`), split at `crossovers`.
 */
function multiband(e, o, what, bandSpec, fields, max, defaultBand) {
  const band = (f) => {
    const b = defaultBand();
    if (f.on !== undefined) b.on = f.on;
    for (const [k, to] of Object.entries(fields)) if (f[k] !== undefined) b[to] = f[k];
    return b;
  };
  const top = Object.keys(fields).filter((k) => o[k] !== undefined);
  if (o.bands !== undefined) {
    if (top.length) throw fail(`${what}: with bands, give ${top[0]} to each band`);
    const list = asList(o.bands, `${what}'s bands`);
    if (!list.length || list.length > max) throw fail(`${what} has 1…${max} bands, not ${list.length}`);
    e.bands = list.map((b, i) => band(readOptions(b, bandSpec, `${what}'s band ${i + 1}`)));
  } else e.bands = [band({ ...o, on: undefined })]; // one band: its `on` is the piece's
  const n = e.bands.length;
  e.crossovers = o.crossovers !== undefined ? crossoverList(o.crossovers, n, what) : defaultCrossovers(n);
}

/**
 * A chain's record → {name, enabled, bus, order, equipment} — an IMix block
 * still without its id, which the build gives it. `name` is the chain's name
 * in the project (IMcn); `fallbackName` is used when the record names none.
 */
export function chainOf(value, what, fallbackName = null) {
  const o = readOptions(value, CHAIN, what);
  const equipment = {};
  for (const [k, id] of Object.entries(CHAIN_PIECES)) {
    if (o[k] !== undefined) equipment[id] = pieceOf(id, o[k], `${what}'s ${k}`);
  }
  return {
    name: o.name ?? fallbackName, enabled: o.on ?? true, bus: o.mode ?? false, order: o.order ?? 0,
    equipment, unknown: [],
  };
}
