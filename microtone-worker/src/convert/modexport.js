// Export a song as a ProTracker module (item 219) — the inverse of
// vendor/converters/mod2taud.py, and written as one: every mapping here undoes
// the one the importer makes (TAUD_NOTE_EFFECTS.md, "ProTracker to Taud
// conversion table"), so a .mod that was imported comes back out as the same
// music. A song written in Microtone gets the same treatment, provided it
// keeps to what a four-channel Amiga module can say.
//
// Two kinds of finding come back with every song:
//
// - ERRORS are the prerequisites. Any one of them stops the export: more than
//   four lanes with music on them, pitch slides not in Amiga periods, an
//   effect ProTracker has no word for, a metainstrument (an OPL or PSG
//   instrument is not one of those: it is bounced into a sample, see
//   modchip.js), speeds or tempi so far apart that no scaling brings them all
//   into ProTracker's range.
// - WARNINGS are what the module will not keep exactly: a microtonal song (its
//   notes become raw Amiga periods, which ProTracker plays but other trackers
//   may not; a song written in the Amiga periods notation writes its periods
//   as they are, and says so only when one is off ProTracker's table), notes
//   beyond ProTracker's three octaves, a speed or tempo past ProTracker's, for
//   which the song is retimed or its rows folded (moduletempo.js), column
//   commands that shared a row with an effect, arguments rounded to fit, a song
//   whose jumps and loops ProTracker would follow another way (playorder.js).
//
// Both are {code, args, count, where} records, so the UI words them (lang/).
//
// Pure: no DOM. The chip bounce runs the engine, which is pure as well, so the
// whole export runs in Node too (tools/taud2mod.js).

import { EffectOp, tuningRatioOf } from "../../core/engine/tables.js";
import { MIDDLE_C } from "../../core/engine/constants.js";
import { envPresent, LFO_WAVE, LFO_COMMAND_WIDE, lfoWaveOfCommand, ZONE_VOL_MAX } from "../../core/engine/inst.js";
import { CUE_EMPTY } from "../../core/format/taud-const.js";
import { PT_PERIODS, isPeriodPreset, pitchTablePresets } from "../../core/tuning/pitchtables.js";
import { unescapeName } from "../../core/format/names.js";
import { cueInfo } from "../doc/document.js";
import { narrowedForExport, narrowCell } from "../doc/upgrade.js";
import { dittoArg, dittoCell, dittoRegion, dittoSource } from "../doc/ditto.js";
import { resample } from "../doc/wavelab.js";
import { laneGlides, glideSpeed, GlideDebt } from "./glides.js";
import { arpeggioDigit, tablePeriod } from "./ptarpeggio.js";
import { inTempo } from "./moduletempo.js";
import { inPlayOrder, rowsProTracker, walkOf } from "./playorder.js";
import { bounceImage, referenceSlot, referenceLevel, bounceChipInstrument } from "./modchip.js";

export const MOD_CHANNELS = 4;
export const MOD_SAMPLES = 31;
export const MOD_ORDERS = 128;
/** A sample's length is a 16-bit count of words. */
export const MOD_SAMPLE_MAX = 0xffff * 2;

const SEMITONE = 4096 / 12;
const FINETUNE_STEP = 4096 / 96;            // one finetune unit is 1/8 semitone
const PT_REFERENCE_PERIOD = 428;            // ≡ Taud C4, as mod2taud anchors it
const PT_RANGE_LOW = 856;                   // ProTracker's own three octaves
const PT_RANGE_HIGH = 113;
const PERIOD_MAX = PT_PERIODS[0];           // the table's de-facto extension
const PERIOD_MIN = PT_PERIODS[PT_PERIODS.length - 1];
const PT_C4_INDEX = PT_PERIODS.indexOf(PT_REFERENCE_PERIOD);
// ProTracker's table strays up to ~6 cents from 12-TET; a note within 7 cents
// of the 12-tone grid is a 12-tone note.
const TWELVE_TONE_TOLERANCE = 24;
// Concert pitch, the other trackers' tunings (tuningpresets.js), C9 @ 8363 and
// C4 @ 262 lie within 2.5 cents of each other; a PAL Amiga, whose clock mod2taud
// imports a module at, is 16 cents under them. A module says neither, so a song
// at either is one.
const TUNING_TOLERANCE_CENTS = 3;
const PAL_CENTS = 1200 * Math.log2(3546895 / PT_REFERENCE_PERIOD / 8363);
const BPM_MIN = 32, BPM_MAX = 255, SPEED_MAX = 31;

// mod2taud's tables, read backwards.
const J_SEMI = [0x00, 0x01, 0x03, 0x04, 0x05, 0x07, 0x08, 0x09,
  0x0b, 0x0c, 0x0d, 0x0f, 0x10, 0x11, 0x13, 0x14];
const FUNK = [0, 5, 6, 7, 8, 0x0a, 0x0b, 0x0d, 0x10, 0x13, 0x16, 0x1a, 0x20, 0x2b, 0x40, 0x80];

const OP = EffectOp;
// Note-word sentinels; the interrupt markers ($10…$1F) play nothing and stay behind.
const NOTE_KEYOFF = 1, NOTE_CUT = 2, NOTE_FADE = 3, NOTE_FAST_FADE = 4;
const SEL_SET = 0, SEL_UP = 1, SEL_DOWN = 2, SEL_FINE = 3;

// ── findings ────────────────────────────────────────────────────────────────

export function findings() {
  const map = new Map();
  return {
    add(code, args = {}, where = null) {
      const key = code + "\u0000" + JSON.stringify(args);
      const f = map.get(key);
      if (f) f.count++;
      else map.set(key, { code, args, count: 1, where });
    },
    list() { return [...map.values()]; },
    get size() { return map.size; },
  };
}

/** The effect's letter as the grid shows it (notenames.js fxOpChar). */
export function opChar(op) {
  return op >= 0xa0 ? String.fromCharCode(op - 0x80) : op.toString(36).toUpperCase();
}

export const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, "0");

// ── song structure ──────────────────────────────────────────────────────────

/** The cues the module plays: cue 0 up to the last one with content, or to the
 *  first that halts. One cue is one order. */
export function playedCues(song) {
  const last = song.lastUsedCue();
  for (let c = 0; c <= last; c++) if (cueInfo(song.cues[c]).isHalt) return c + 1;
  return last + 1;
}

/**
 * One lane's rows as the engine plays them in one cue: Pattern Ditto (effect
 * 7) expanded as the engine's row pass has it (src/doc/ditto.js), rows past the cue's
 * length left out. Null when the lane has no pattern there.
 */
/** A volume SET as a tracker's 0…64: from the wide cell's 0…255 when there is
 *  one (round(v × 64 ÷ 255), the exact inverse of the converters'), else from
 *  the 6-bit value, 63 being full. */
export function vol64(cell) {
  if (cell.vol8 !== null && cell.vol8 !== undefined) return Math.min(64, Math.round((cell.vol8 * 64) / 255));
  return cell.vol >= 63 ? 64 : cell.vol;
}

export function playedRows(doc, songIndex, word, rowLimit) {
  const p = word & 0x7fff;
  if (p === CUE_EMPTY) return null;
  const pat = doc.patternAt(songIndex, p);
  if (!pat) return null;
  const out = [];
  let region = null;
  for (let n = 0; n < rowLimit; n++) {
    const raw = pat[n], wide = raw.written !== undefined;
    region = dittoRegion(dittoArg(raw.written ?? raw, wide), n, rowLimit) ?? region;
    const at = dittoSource(region, n), src = at < 0 ? null : pat[at];
    // (Of a narrowed song the wide cells are put together, and that is narrowed.)
    const c = src === null ? raw : wide ? narrowCell(dittoCell(raw.written, src.written, true), { effect2: 0, position: 0 })
      : dittoCell(raw, src);
    // `from`: the cell its second effect was counted at (narrowCell's `lost`), if any.
    const cell = {
      note: c.note, inst: c.instrment, vol: c.volume, volEff: c.volumeEff, vol8: c.volume8 ?? null,
      pan: c.pan, panEff: c.panEff, panStep: c.panStep, fx: c.effect, arg: c.effectArg,
      lane8: c.lane8 ?? null, lfo2: c.lfo2, arp: c.arp, second: c.second, paused: c.paused === true, waits: c.waits === true,
      from: src === null || raw.second ? raw : src.second ? src : null,
    };
    // A ditto command plays nothing of its own once it has been expanded.
    if (cell.fx === OP.OP_7) { cell.fx = 0; cell.arg = 0; }
    out.push(cell);
  }
  return out;
}

/** The commands that say where a song goes and how fast. Beside another effect
 *  in a cell, one of these goes on another channel of its row. */
const SONG_COMMANDS = new Set([OP.OP_A, OP.OP_B, OP.OP_C, OP.OP_T]);
export const songCommand = (op, arg) => SONG_COMMANDS.has(op) || (op === OP.OP_S && arg >>> 12 === 0xe);

/** The pattern loop commands (`S $Bx`) in the two slots of a cell: [{x, second}]. */
export const loopsIn = (cell) => [[cell.fx, cell.arg], cell.second ?? [0, 0]]
  .flatMap(([op, arg], k) => (op === OP.OP_S && arg >>> 12 === 0xb ? [{ x: (arg >>> 8) & 0xf, second: k === 1 }] : []));

/**
 * The pattern loops of one lane in one cue, where one of its commands stands
 * beside another effect: `list` is [{r, x, second}], in order. They have to stay
 * together, a tracker's channels each looping by themselves, so all go to a
 * channel with room for them and no loop of its own; without one the effect
 * beside gives way. A loop of a single row, two commands in one cell, becomes a
 * row delay, which lasts as long. `on`: {channels, free(ch, r), loops(ch), clear(ch,
 * r), put(ch, r, kind: "loop" or "delay", x)}. Returns those of the list that an
 * effect gave way to.
 */
export function settleLoops(list, own, on) {
  const one = (r) => list.filter((q) => q.r === r);
  for (const { r } of list.filter((q) => q.second)) {
    const here = one(r);
    if (here.length < 2 || here[0].x !== 0 || here[1].x === 0) continue;
    on.put(own, r, "delay", here[1].x);
    list = list.filter((q) => q.r !== r);
  }
  if (!list.some((q) => q.second)) return [];
  const to = on.channels.find((ch) => ch !== own && !on.loops(ch) && list.every((q) => on.free(ch, q.r)));
  for (const q of list) {
    if (to !== undefined && !q.second) on.clear(own, q.r);
    if (to !== undefined || q.second) on.put(to ?? own, q.r, "loop", q.x);
  }
  return to === undefined ? list.filter((q) => q.second) : [];
}

/** True when the cell makes any sound or changes anything a module keeps. The
 *  panning column does not count: the importer writes one on row 0 of every
 *  pattern, and a module's channels sit where Amiga hardware puts them. */
function hasMusic(cell) {
  return cell.note !== 0 || cell.inst !== 0 || cell.fx !== 0 ||
    !(cell.volEff === SEL_FINE && cell.vol === 0);
}

/** ProTracker's effects, from the one a row misses least. (Not among them: Bxx,
 *  Dxx and Fxx, which nothing displaces; nor E6x and EEx, and ECx is a Cxx: see
 *  `place`.) */
const GIVES_WAY = [0x8, 0xe, 0x7, 0x4, 0x6, 0x0, 0x1, 0x2, 0xa, 0x5, 0x3, 0x9, 0xc];

/** ProTracker hard-pans its channels L R R L — the pans mod2taud writes on row 0. */
function amigaPan(ch) {
  return ch % 4 === 0 || ch % 4 === 3 ? 8 : 55;
}

// ── effects ─────────────────────────────────────────────────────────────────

/** A byte nibble-repeated by the importer ($xx = x × $11), read back. */
function nibbleOf(b, rounded) {
  if (b === 0) return 0;
  const x = Math.min(15, Math.max(1, Math.round(b / 17)));
  if (x * 17 !== b) rounded();
  return x;
}

/** 7xy's depth from R's, 16 of its steps to each (mod2taud). */
function tremoloDepthOf(b, rounded) {
  if (b === 0) return 0;
  const y = Math.min(15, Math.max(1, Math.round(b / 16)));
  if (y * 16 !== b) rounded();
  return y;
}

function semitonesOf(b, rounded) {
  const x = Math.min(15, Math.round(b * 0.75));
  if (J_SEMI[x] !== b) rounded();
  return x;
}

/** The exact arpeggio's sixteen-bit offset as whole semitones. The importer
 *  writes 0 as 1, since 0 there recalls the last offset. A note below is
 *  written as the one of its name above, for a tracker's only goes up; one
 *  five octaves down is no note any more (a sample ProTracker has stopped). */
export function arpSemitones(units, rounded) {
  const semis = Math.round((((units << 16) >> 16) * 12) / 4096);
  if (semis <= -60) { rounded(); return 0; }
  if (semis < 0) { rounded(); return ((semis % 12) + 12) % 12 || 12; }
  const x = Math.min(15, semis);
  if (Math.max(1, Math.round((x * 4096) / 12)) !== units) rounded();
  return x;
}

/** The long arpeggio's two offsets, a 0 being the lane's last (`mem.arp`). */
export function arpOffsets(arp, mem) {
  mem.arp = arp.map((v, i) => v || mem.arp?.[i] || 0);
  return mem.arp;
}

/**
 * 0xy for two offsets of a lane, `units` for each of J's bytes or words. From
 * where the channel stands ProTracker's digit is a place in its table
 * (ptarpeggio.js), and near the top that is another note than so many semitones
 * up. `plain` is the digit of an offset where the place is not known.
 */
function arpeggioArg(offsets, st, plain, rounded) {
  const at = st.walk ? st.lane.at : 0;
  const digits = offsets.map((units) => {
    if (at === 0) return plain(units, rounded);
    let coarse = false;
    const nominal = plain(units, () => { coarse = true; });
    const { digit, exact } = arpeggioDigit(units, at, st.finetune);
    if (digit === nominal ? coarse && !exact : !exact) rounded();
    if (digit !== nominal) st.walk.taken = true;
    return digit;
  });
  if (st.inst !== 0 && st.lane.pitch > 0) {
    const tops = st.tops.get(st.inst) ?? st.tops.set(st.inst, []).get(st.inst);
    tops.push(...offsets.filter((units) => units > SEMITONE / 2).map((units) => st.lane.pitch - st.units + units));
  }
  return (digits[0] << 4) | digits[1];
}

// ── a lane's pitch, as the period ProTracker would have there ───────────────
//
// Taud slides a tone portamento in pitch and swings a vibrato in pitch;
// ProTracker does both in periods, so one G or H is another 3xx or 4xy at
// every note. These are mod2taud's own sums (TaudLane.glide, lfo_speed_byte,
// period_depth), solved for the module's argument.

const UNITS_PER_LN = 4096 / Math.LN2;

export class LanePitch {
  constructor() {
    this.pitch = 0;      // note-word units, the instrument's tuning included
    this.goal = null;    // the note a glide is on its way to
    this.finetune = 0;   // its sample's, in the module
    this.at = 0;         // the very period the module's channel is at, 0 unknown
  }

  static period(pitch) { return PT_REFERENCE_PERIOD * 2 ** ((MIDDLE_C - pitch) / 4096); }
  static pitchAt(period) { return MIDDLE_C + 4096 * Math.log2(PT_REFERENCE_PERIOD / period); }

  strike(pitch) {
    this.pitch = pitch; this.goal = null;
    this.at = this.noteAt(pitch);
  }

  /** The period ProTracker has for a note, 0 for a pitch that is none of its. */
  noteAt(pitch) { return tablePeriod(LanePitch.period(pitch), this.finetune); }

  /** Whether the module's channel is at `pitch` already, to the period where that is a note. */
  isAt(pitch) {
    const note = this.noteAt(pitch);
    return this.at > 0 && (note > 0 ? note === this.at : Math.abs(LanePitch.period(pitch) - this.at) <= Math.max(1, this.at / 100));
  }

  /** What the module's own command does to its channel: `by` periods up. */
  wind(by) {
    if (this.at > 0 && by !== 0) this.at = by > 0 ? Math.max(PT_RANGE_HIGH, this.at - by) : Math.min(PT_RANGE_LOW, this.at - by);
  }

  /** E and F: `step` of the module's periods on each of `ticks`. */
  slide(step, ticks) {
    if (this.pitch === 0) return;
    this.pitch = LanePitch.pitchAt(Math.max(1, LanePitch.period(this.pitch) + step * ticks));
  }

  /** The G a 3xx of `s` periods a tick is written as, toward `goal`. */
  unitsOf(s, goal, ticks) {
    const from = LanePitch.period(this.pitch), far = Math.abs(LanePitch.period(goal) - from);
    const k = Math.max(1, Math.ceil(far / s - 1e-9)), at = (t) => LanePitch.pitchAt(from + (goal > this.pitch ? -s : s) * t);
    if (k <= ticks) return glideSpeed(Array.from({ length: k }, (_, t) => Math.abs((t + 1 < k ? at(t + 1) : goal) - this.pitch)));
    const end = at(ticks);
    return Math.max(1, Math.round(Math.abs(end - this.pitch) / ticks));
  }

  /** 3xx's argument for G `a`; `last` is the speed ProTracker remembers, kept
   *  where it says the same. Moves the lane. */
  porta(a, ticks, last, rounded) {
    const per = this.pitch > 0 ? LanePitch.period(this.pitch) : PT_REFERENCE_PERIOD;
    const plain = Math.max(1, Math.min(0xff, Math.round((a * per) / UNITS_PER_LN)));
    if (this.pitch === 0 || this.goal === null || ticks < 1) return plain;
    const dist = Math.abs(this.goal - this.pitch);
    let best = plain;
    if (dist > 0) {
      // Speeds whose G is the same, as all are that get there at once: the
      // middle one, so that no rounding of a period moves it to another tick.
      let miss = Infinity, same = [];
      for (let s = 1; s <= 0xff; s++) {
        // One unit is a third of a cent: a period rounded either way.
        const d = Math.max(1, Math.abs(this.unitsOf(s, this.goal, ticks) - a));
        if (d < miss) { miss = d; same = []; }
        if (d === miss) same.push(s);
      }
      best = same.includes(last) ? last : same[same.length >> 1];
      // (…and a finetune moves what a period is worth by a few per cent.)
      if (miss > Math.max(1, a / 16) && a * ticks < dist) rounded();
    }
    const gone = Math.min(dist, a * ticks);
    const up = this.goal > this.pitch, note = this.noteAt(this.goal);
    if (this.at > 0) {
      const there = this.at + (up ? -best : best) * ticks;
      this.at = note === 0 ? there : up ? Math.max(note, there) : Math.min(note, there);
    }
    this.pitch += up ? gone : -gone;
    if (gone === dist) this.goal = null;
    return best;
  }
}

/** Taud's E and F count periods of the WRITTEN note, where a module's period
 *  is the sample's tuning too, and an octave longer for each one the export
 *  moved the sample down: how many of the module's make one of Taud's. */
const periodScale = (units) => 2 ** (-units / 4096);

/** ProTracker's shortest and longest period, where 1xx and 2xx stop. */
const atLimit = (period) => Math.abs(period - 113) < 0.5 || Math.abs(period - 856) < 0.5;

/**
 * A slide of whole periods a tick and a fine one beside it are one slide: the
 * importers write what the whole periods leave of a row's way so (taud_common's
 * slide_rest). Sets `cell.rest`, the fine one's periods (+ = up), and returns
 * whether that is what the cell is.
 */
export function takeRest(cell) {
  const slides = (op) => op === OP.OP_E || op === OP.OP_F, [op, arg] = cell.second ?? [0, 0];
  if (!slides(cell.fx) || !slides(op) || cell.arg === 0 || (cell.arg & 0xf000) === 0xf000 || (arg & 0xf000) !== 0xf000) return false;
  cell.rest = (arg & 0xfff) * (op === OP.OP_F ? 1 : -1);
  return true;
}

/** …where a tuned sample's lane is a few cents beside them, the table being
 *  rounded: a glide to there, and to no note. */
const nearLimit = (period, lane, goal) => atLimit(period) ||
  lane.at > 0 && lane.noteAt(goal) === 0 && (Math.abs(period / PT_RANGE_HIGH - 1) < 0.01 || Math.abs(period / PT_RANGE_LOW - 1) < 0.01);

/**
 * Takes `^ $ddrr` out of a cell: how many ticks into its row, of `speed`, the
 * key-off beside it comes, or -1 for one put off past the row's end, which never
 * does. A note delay says so instead where there is one, and without a key-off
 * the command is nothing. (Its velocity is a release sound's, which no module
 * has.) The cell's other effect is then its one; `freed` is called where the
 * cell had two, and `cell.wasSecond` says that it was the second.
 */
function takeKeyOffDelay(cell, speed, freed) {
  const slots = [[cell.fx, cell.arg], cell.second ?? [0, 0]];
  if (!slots.some(([op]) => op === OP.OP_CARET)) return 0;
  const other = slots.find(([op]) => op !== 0 && op !== OP.OP_CARET);
  let late = 0;
  if (cell.note === NOTE_KEYOFF && !(other?.[0] === OP.OP_S && other[1] >>> 12 === 0xd && other[1] & 0xf00)) {
    for (const [op, arg] of slots) if (op === OP.OP_CARET && arg <= 0x7fff) late = arg >>> 8;
  }
  if (late >= speed) late = -1;
  [cell.fx, cell.arg] = other ?? [0, 0];
  if (cell.second) freed();
  cell.wasSecond = cell.second !== undefined && other === slots[1];
  cell.second = undefined;
  return late;
}

/**
 * A glide that is at one of ProTracker's limits before its row is over is the
 * 1xx or 2xx that runs into it (mod2taud's stops_at); else null. Moves the lane.
 */
function limitSlide(cell, st, units) {
  const goal = cell.note + units, a = cell.arg || st.mem.g, dist = Math.abs(goal - st.lane.pitch);
  if (!st.limited || cell.second || st.lane.pitch === 0 || a === 0 || dist < 1 || !nearLimit(LanePitch.period(goal), st.lane, goal)) return null;
  const k = Math.ceil(dist / a - 1e-9), far = Math.abs(LanePitch.period(goal) - LanePitch.period(st.lane.pitch));
  const step = Math.ceil(far / k - 0.01);
  if (k > st.speed - 1 || step > 0xff) return null;
  const fx = goal > st.lane.pitch ? 1 : 2;
  st.lane.strike(goal);
  st.lane.at = fx === 1 ? PT_RANGE_HIGH : PT_RANGE_LOW;
  st.mem.g = a;
  return { fx, arg: Math.max(1, step) };
}

/** Past a finetune's half semitone a slide rarely comes to whole periods. */
const SCALED = 2 ** (1 / 24);

/**
 * One row of E or F: `by` module periods (+ = up) on each of `ticks`, or
 * `once`. As 1xx or 2xx, or E1x or E2x where that says it better: a fine slide
 * over 15 goes over the row's ticks, a slow one under a period a tick at once.
 * `st.rest` is what the rounding left for the lane's next slide, `more` the
 * periods of a fine slide beside it (takeRest).
 */
function periodSlide(by, ticks, once, st, rounded, more = 0) {
  const scaled = st.scale > SCALED || st.scale < 1 / SCALED;
  const n = once ? 1 : ticks, want = by * n + more + (scaled ? st.rest : 0);
  st.lane.slide(-by * n - more, 1);
  if (st.limited && n > 0 && !once && atLimit(LanePitch.period(st.lane.pitch))) {
    // It ends where ProTracker stops by itself: the speed that is there in time.
    const step = Math.min(0xff, Math.ceil(Math.abs(want) / n - 0.01));
    if (step > 0 && step * n >= Math.abs(want) - 0.5) {
      st.lane.wind(want > 0 ? step * n : -step * n);
      return { fx: want > 0 ? 1 : 2, arg: step };
    }
  }
  let step = Math.min(0xff, Math.round(Math.abs(want) / Math.max(1, n))), over = n, fine = once;
  if (once && step > 0xf && scaled && ticks > 0) {
    step = Math.min(0xff, Math.round(Math.abs(want) / ticks)); over = ticks; fine = false;
  } else if (once) step = Math.min(0xf, step);
  else if (step === 0 && scaled) { step = Math.min(0xf, Math.round(Math.abs(want))); over = 1; fine = true; }
  const up = want > 0, went = (up ? step : -step) * over;
  st.lane.wind(went);
  if (scaled) st.rest = want - went;
  if (Math.abs(want - went) > (scaled ? 0.05 : 0.5) * over) rounded();
  if (step === 0) return null;
  return fine ? { fx: 0xe, arg: (up ? 0x10 : 0x20) | step } : { fx: up ? 1 : 2, arg: step };
}

/** H's and R's speed byte as a nibble. ProTracker's oscillators rest on a
 *  row's first tick and Taud's do not, so the importer scaled it. */
function lfoSpeedOf(byte, speed, rounded) {
  if (byte === 0) return 0;
  if (speed < 2) return nibbleOf(byte, rounded);
  const x = Math.min(15, Math.max(1, Math.round((byte * speed) / (17 * (speed - 1)))));
  if (Math.min(255, Math.max(1, Math.round((17 * x * (speed - 1)) / speed))) !== byte) rounded();
  return x;
}

/** H's depth byte as a nibble, at the period it swings about. */
function vibratoDepthOf(byte, period, rounded) {
  if (byte === 0) return 0;
  const units = (UNITS_PER_LN * 255 * 64) / (128 * 127);
  const x = Math.min(15, Math.max(1, Math.round((byte * period) / units)));
  if (Math.min(255, Math.max(1, Math.round((units * x) / period))) !== byte) rounded();
  return x;
}

function bcd(row) {
  return (Math.floor(row / 10) << 4) | (row % 10);
}

/** A Taud D/K/L-style $xy volume slide as ProTracker's Axy nibbles. Taud's
 *  "down wins" when both are set; ProTracker's up would, so only the down
 *  nibble goes across. */
function slideNibbles(xy) {
  const up = (xy >>> 4) & 0xf, down = xy & 0xf;
  return down !== 0 ? down : up !== 0 ? up << 4 : 0;
}

/** ProTracker's E4x/E7x nibble for S $3x/$4x's argument. ProTracker's
 *  vibrato bends DOWN first: its sine and square are Taud's half a cycle on,
 *  and its ramp Taud's ramp down from the middle line; its tremolo goes up
 *  first, as Taud's, but for its ramp: up from the middle line for half the
 *  cycle, then down from it, for which the importer writes Taud's two in turn
 *  (TremoloRamp in taud_common.py). It has no random ($3 is a square), no one-sided square
 *  and no ramp up: those, and a phase the other way, are the nearest (a sine
 *  for either random). */
function ptLfoNibble(arg, pitch, rounded) {
  const W = LFO_WAVE;
  const { wave, keep } = lfoWaveOfCommand(arg);
  const shape = wave & 7, half = (wave & W.HALF) !== 0;
  let x;
  if (!pitch && wave === (W.RAMP_UP | W.HALF)) {
    x = 1;
  } else if (shape === W.SINE || shape === W.RAMP_DOWN || shape === W.SQUARE) {
    x = shape;
    if (half !== pitch) rounded();
  } else {
    x = shape === W.RAMP_UP ? 1 : shape === W.RANDOM || shape === W.SMOOTH_RANDOM ? 0 : 2;
    rounded();
  }
  return x | (keep ? 4 : 0);
}

/**
 * The ProTracker effect for a cell's effect column: {fx, arg} (or {fx: 9, off}
 * for a sample offset, which is scaled once the sample is known), null for
 * nothing. `st` is the lane's state — the Taud effect memories are resolved
 * here, since ProTracker either has none for these effects or keeps them
 * differently. `bad(code, args)` reports a prerequisite failure, `rounded()` an
 * argument that does not survive exactly.
 */
function effectColumn(cell, st, bad, rounded) {
  const op = cell.fx, a = cell.arg;
  const hi = (a >>> 8) & 0xff, lo = a & 0xff;
  switch (op) {
    case 0: return null;
    case OP.OP_1:
      // Global behaviour flags: the module is in Amiga periods, so setting
      // them to that again says nothing.
      if ((hi & 3) === 1) return null;
      bad("effect", { fx: "1" });
      return null;
    case OP.OP_A:
      if (hi === 0) return null;
      if (hi > SPEED_MAX) { bad("speedEffect", { n: hi }); return null; }
      return { fx: 0xf, arg: hi };
    case OP.OP_T: {
      let bpm;
      if (hi >= 0xfc && lo !== 0) bpm = Math.min(0x118 + (0xff - hi) * 0xff + lo, 1048);
      else if (hi === 0xfb && lo !== 0) return null;   // reserved: ignored
      else if (hi !== 0) bpm = hi + 0x19;
      else if ((lo & 0xe0) === 0 && (lo & 0x0f) !== 0) { bad("effect", { fx: "T $00xy" }); return null; }
      else return null;
      if (bpm < BPM_MIN || bpm > BPM_MAX) { bad("tempoEffect", { bpm }); return null; }
      return { fx: 0xf, arg: bpm };
    }
    case OP.OP_B:
      if (a > 0x7f) rounded();
      return { fx: 0xb, arg: Math.min(a, 0x7f) };
    case OP.OP_C:
      if (a > 63) rounded();
      return { fx: 0xd, arg: bcd(Math.min(a, 63)) };
    case OP.OP_D: {
      const v = a !== 0 ? a : st.mem.d;
      if (a !== 0) st.mem.d = a;
      const b = (v >>> 8) & 0xff, up = (b >>> 4) & 0xf, down = b & 0xf;
      if (b === 0xff) return { fx: 0xe, arg: 0xaf };
      if (b === 0xf0 || b === 0x0f) { rounded(); return { fx: 0xa, arg: b }; } // Taud's acts on the first tick too
      if (up === 0xf && down !== 0) return { fx: 0xe, arg: 0xb0 | down };
      if (down === 0xf && up !== 0) return { fx: 0xe, arg: 0xa0 | up };
      if (up === 0 && down !== 0) return { fx: 0xa, arg: down };
      if (down === 0 && up !== 0) return { fx: 0xa, arg: up << 4 };
      return null; // both nibbles: the engine slides neither way
    }
    case OP.OP_E:
    case OP.OP_F: {
      const v = a !== 0 ? a : st.mem.ef;
      if (a !== 0) st.mem.ef = a;
      if (v === 0) return null;
      const upward = op === OP.OP_F;
      if ((v & 0xf000) === 0xf000) {
        const mag = v & 0x0fff;
        return mag === 0 ? null
          : periodSlide((upward ? mag : -mag) * st.scale, st.speed - 1, true, st, rounded);
      }
      return periodSlide((upward ? v : -v) * st.scale, st.speed - 1, false, st, rounded, (cell.rest ?? 0) * st.scale);
    }
    case OP.OP_G: {
      const s = st.lane.porta(a !== 0 ? a : st.mem.g, st.speed - 1, st.porta, rounded);
      if (a === 0) return { fx: 3, arg: s === st.porta || st.mem.g === 0 ? 0 : s };
      st.mem.g = a;
      return { fx: 3, arg: s };
    }
    case OP.OP_H:
      return { fx: 4, arg: (lfoSpeedOf(hi, st.speed, rounded) << 4) |
        vibratoDepthOf(lo * (st.wide ? 4 : 1), st.lane.pitch > 0 ? LanePitch.period(st.lane.pitch) : PT_REFERENCE_PERIOD, rounded) };
    case OP.OP_R:
      return { fx: 7, arg: (lfoSpeedOf(hi, st.speed, rounded) << 4) | tremoloDepthOf(lo, rounded) };
    case OP.OP_J: {
      if (cell.arp !== undefined) {
        const arg = arpeggioArg(arpOffsets(cell.arp, st.mem).map((v) => (v << 16) >> 16), st, arpSemitones, rounded);
        return arg === 0 ? null : { fx: 0, arg };
      }
      const v = a !== 0 ? a : st.mem.j;
      if (a !== 0) st.mem.j = a;
      if (v === 0) return null;
      const arg = arpeggioArg([v & 0xff00, (v & 0xff) << 8], st, (units, told) => semitonesOf(units >>> 8, told), rounded);
      return arg === 0 ? null : { fx: 0, arg };
    }
    case OP.OP_K:
    case OP.OP_L: {
      const key = op === OP.OP_K ? "k" : "l";
      const v = hi !== 0 ? hi : st.mem[key];
      if (hi !== 0) st.mem[key] = hi;
      const slide = slideNibbles(v);
      const vibrato = op === OP.OP_K;
      if (!vibrato) st.lane.porta(st.mem.g, st.speed - 1, st.porta, () => {});
      if (slide === 0) return { fx: vibrato ? 4 : 3, arg: 0 };
      return { fx: vibrato ? 6 : 5, arg: slide };
    }
    case OP.OP_O:
      if (lo !== 0) rounded();
      return { fx: 9, off: a };
    case OP.OP_Q: {
      const v = a !== 0 ? a : st.mem.q;
      const y = (v >>> 8) & 0xf;
      if (y === 0) return null; // the engine ignores the whole command, memory too
      st.mem.q = v;
      // Q counts down from row to row and a note loads it; E9x strikes on the
      // ticks x divides, the row's first among them where it has no note. What
      // is asked for is the tick Q strikes on first, after the row's own.
      const noted = cell.note >= 0x20, hits = [];
      for (let t = 0; t < st.speed; t++) {
        if (t === 0 && noted) st.retrig = y;
        else if (--st.retrig <= 0) { st.retrig = y; hits.push(t); }
      }
      const first = hits.find((t) => t > 0) ?? 0;
      const every = Math.min(15, first || y);
      const theirs = [];
      for (let t = noted ? 1 : 0; t < st.speed; t++) if (t % every === 0) theirs.push(t);
      if (theirs.join() !== hits.join()) rounded();
      const x = (v >>> 12) & 0xf;
      if (x !== 0 && x !== 8) rounded(); // ProTracker's retrigger keeps the volume
      return { fx: 0xe, arg: 0x90 | every };
    }
    case OP.OP_S: {
      const sub = (a >>> 12) & 0xf, x = (a >>> 8) & 0xf;
      switch (sub) {
        case 0x0: return { fx: 0xe, arg: x };
        case 0x1: return { fx: 0xe, arg: 0x30 | x };
        case 0x2: {
          // S $2x is added to the sample's finetune and counts from 8; E5x
          // takes its place and counts from 0.
          const ft = x - 8 + st.finetune;
          if (ft < -8 || ft > 7) rounded();
          return { fx: 0xe, arg: 0x50 | (Math.max(-8, Math.min(7, ft)) & 0xf) };
        }
        case 0x3: return { fx: 0xe, arg: 0x40 | ptLfoNibble(a, true, rounded) };
        case 0x4: return { fx: 0xe, arg: 0x70 | ptLfoNibble(a, false, rounded) };
        case 0x8:
          if (x !== 0) { bad("effect", { fx: "S $8xxx" }); return null; }
          return { fx: 8, arg: lo };
        case 0xb: return { fx: 0xe, arg: 0x60 | x };
        case 0xc: return x === 0 ? null : { fx: 0xe, arg: 0xc0 | x }; // S $C000 is a no-op
        case 0xd:
          if ((a & 0xff) !== 0) rounded(); // ProTracker's delay takes no follow-up action
          return x === 0 ? null : { fx: 0xe, arg: 0xd0 | x };
        case 0xe: return x === 0 ? null : { fx: 0xe, arg: 0xe0 | x };
        case 0xf:
          if (x !== 0) { bad("effect", { fx: "S $F" + hex(x, 1) + "xx" }); return null; }
          return funk(lo, rounded);
        default:
          bad("effect", { fx: "S $" + hex(sub, 1) + "x" });
          return null;
      }
    }
    case OP.OP_Z:
      // Z $F0xx is ProTracker 1.0's funk repeat, the meaning EFx began with.
      if (hi === 0xf0) return funk(lo, rounded);
      bad("effect", { fx: hi === 0xd1 ? "Z $D100" : hi === 0xdf ? "Z $DFxx" : "Z" }); // (upgrade.js liftPlumbing took the others)
      return null;
    default:
      bad("effect", { fx: opChar(op) });
      return null;
  }
}

function funk(speed, rounded) {
  let best = 0;
  for (let i = 1; i < FUNK.length; i++) {
    if (Math.abs(FUNK[i] - speed) < Math.abs(FUNK[best] - speed)) best = i;
  }
  if (FUNK[best] !== speed) rounded();
  return { fx: 0xe, arg: 0xf0 | best };
}

/** The volume column as a ProTracker effect; `slide` marks the two forms that
 *  can ride along with a tone portamento (5xy) or a vibrato (6xy). */
function volumeColumn(cell, rounded) {
  const v = cell.vol;
  switch (cell.volEff) {
    case SEL_SET:
      // Taud's 63 is ProTracker's 64: both are the six-bit ceiling.
      return { fx: 0xc, arg: vol64(cell) };
    case SEL_UP:
      if (v === 0) return null;
      if (v > 0xf) rounded();
      return { fx: 0xa, arg: Math.min(v, 0xf) << 4, slide: true };
    case SEL_DOWN:
      if (v === 0) return null;
      if (v > 0xf) rounded();
      return { fx: 0xa, arg: Math.min(v, 0xf), slide: true };
    default: {
      const mag = v & 0x1f;
      if (mag === 0) return null;
      if (mag > 0xf) rounded();
      return { fx: 0xe, arg: ((v & 0x20) ? 0xa0 : 0xb0) | Math.min(mag, 0xf) };
    }
  }
}

// ── instruments ─────────────────────────────────────────────────────────────

function signed16(v) {
  return v >= 0x8000 ? v - 0x10000 : v;
}

function fadeoutOf(inst) {
  return (inst.volumeFadeoutLow & 0xff) | ((inst.fadeoutHigh & 0x0f) << 8);
}

/** Does the volume envelope end the note once its sustain lets go: nodes after
 *  the sustain region, down to a 0? A soundfont's release, midi2taud's way. */
function envelopeReleases(inst) {
  if (!envPresent(inst.volEnvLoop) || ((inst.volEnvLoop >> 5) & 1) || !((inst.volEnvSustainWord >> 5) & 1)) return false;
  let k = inst.volEnvSustainWord & 31;
  while (k < 24 && inst.volEnvelopes[k].offset !== 0) k++;
  return k > (inst.volEnvSustainWord & 31) && inst.volEnvelopes[k].value === 0;
}

/** Does a key-off end this instrument's note? ProTracker has no key-off, so
 *  one that matters becomes a cut. */
function releases(inst) {
  return inst.isOpl || inst.isPsg || fadeoutOf(inst) > 0 || inst.sampleLoopSustain || envelopeReleases(inst);
}

/** A volume envelope that is more than the unit one mod2taud writes. */
function shapedVolumeEnvelope(inst) {
  if (!envPresent(inst.volEnvLoop)) return false;
  const full = inst.volEnv8 ? 255 : 63;
  for (const p of inst.volEnvelopes) {
    if (p.value !== full) return true;
    if (p.offset === 0) break;
  }
  return false;
}

/** What a module cannot carry of an instrument besides its sample. */
function droppedFeatures(inst) {
  return shapedVolumeEnvelope(inst) || fadeoutOf(inst) > 0 || inst.vibratoDepth > 0 ||
    inst.defaultCutoff !== 0xff || inst.imixId !== 0;
}

/** The volume a sample number sets, on a module's 0…64. */
function defaultVolume(inst) {
  const dnv = inst.defaultNoteVolume & 0xff;
  return dnv === 0 ? 64 : Math.round((dnv * 64) / 255);
}

/** A glide's note that is no note of the song's but the place the row's end
 *  finds it at: off the grid, and on the way to the note it was after. */
function stopsShort(cell, lane, units) {
  if (onTwelveToneGrid(cell.note) || onProTrackerTable(cell.note)) return false;
  const pitch = cell.note + units;
  return (pitch - lane.pitch) * (lane.goal - pitch) > 0;
}

export function median(values) {
  const s = [...values].sort((x, y) => x - y);
  return s[s.length >> 1];
}

/**
 * The sample an instrument plays, as the module will hold it before pitch
 * fitting: {pcm (Float32 or the pool's u8), rate, detune, loopStart, loopEnd}.
 * An instrument with a key map (Ixmp) plays the one sample the engine would
 * choose for its middle note, both channels of a stereo one mixed.
 */
function sampledSource(doc, inst, notes, warn) {
  let src = {
    ptr: inst.samplePtr, len: inst.sampleLength, rate: inst.samplingRate,
    // …to the sixteenth of a unit its `IPit` extension holds (§9.18): the
    // pitch plan is continuous, so the fraction is kept, not dropped.
    detune: inst.sampleDetuneSigned + (inst.dSampleDetune || 0), playStart: inst.samplePlayStart,
    loopStart: inst.sampleLoopStart, loopEnd: inst.sampleLoopEnd, loopMode: inst.loopMode,
    chanPtrs: [],
  };
  const patches = inst.extraPatches;
  if (patches !== null && patches.length > 0) {
    const patch = inst.resolvePatch(notes.length > 0 ? median(notes) : MIDDLE_C, ZONE_VOL_MAX) ??
      (src.len > 0 ? null : patches.find((p) => p.sampleLength > 0) ?? null);
    if (patch !== null) {
      src = {
        ptr: patch.samplePtr, len: patch.sampleLength, rate: patch.samplingRate,
        detune: signed16(patch.sampleDetune & 0xffff) + (patch.dDetune || 0), playStart: patch.playStart,
        loopStart: patch.loopStart, loopEnd: patch.loopEnd, loopMode: patch.loopMode,
        chanPtrs: patch.hasChanBlock ? patch.chanPtrs.slice(0, patch.chanCount - 1) : [],
      };
    }
    const sources = new Set([inst.sampleLength > 0 ? inst.samplePtr : -1,
      ...patches.map((p) => p.samplePtr)]);
    sources.delete(-1);
    if (sources.size > 1) warn("keyMap");
  }
  if (src.len <= 0) return null;

  const bin = doc.sampleBin;
  const start = Math.min(src.playStart, src.len);
  const len = src.len - start;
  let mode = src.loopMode & 3;
  let loopStart = Math.max(0, src.loopStart - start);
  let loopEnd = Math.min(src.len, src.loopEnd) - start;
  if (mode === 3 || loopEnd - loopStart < 2) mode = 0;  // a one-shot is no loop to a module
  const channels = [src.ptr + start, ...src.chanPtrs.map((p) => p + start)];

  // A ping-pong loop is unrolled into a forward one: the loop, then its way
  // back (and what lay past it, never played, goes). Anything else keeps its
  // every byte, played or not, as the module it may have come from had them.
  const back = mode === 2 ? Math.max(0, loopEnd - loopStart - 2) : 0;
  const total = mode === 2 ? loopEnd + back : len;
  const igv = inst.instGlobalVolume & 0xff;
  if (channels.length === 1 && back === 0 && igv === 0xff) {
    return {
      pcm: bin.subarray(channels[0], channels[0] + total), u8: true, rate: src.rate,
      detune: src.detune, loopStart: mode === 0 ? -1 : loopStart, loopEnd: mode === 0 ? -1 : loopEnd,
    };
  }
  const pcm = new Float32Array(total);
  const gain = igv / 255 / channels.length / 128;
  for (let i = 0; i < total; i++) {
    const j = i < loopEnd || mode !== 2 ? i : loopEnd - 2 - (i - loopEnd);
    let acc = 0;
    for (const p of channels) acc += bin[p + j] - 128;
    pcm[i] = acc * gain;
  }
  if (back > 0) loopEnd += back;
  return {
    pcm, u8: false, rate: src.rate, detune: src.detune,
    loopStart: mode === 0 ? -1 : loopStart, loopEnd: mode === 0 ? -1 : loopEnd,
  };
}

/**
 * Pitch for one instrument: the finetune nibble, and the shift from a played
 * Taud note to the ProTracker note it sounds as. `u` is how far the sample's
 * C4 sits above an 8363 Hz one; whole semitones of it move the notes, the
 * eighths the finetune carries, and what is left over (under a sixteenth of a
 * semitone) is lost in a 12-tone song and kept in a microtonal one.
 */
function pitchPlan(rate, detune) {
  const u = rate > 0 ? 4096 * Math.log2(rate / 8363) + detune : 0;
  const steps = Math.round(u / FINETUNE_STEP);
  let semis = 0, finetune = steps;
  if (steps < -8 || steps > 7) {
    semis = Math.round(steps / 8);
    finetune = steps - 8 * semis;
  }
  return { finetune, semis, shift: u - finetune * FINETUNE_STEP };
}

/**
 * The octave a sample is resampled by (2^k) so that the notes it plays fall in
 * ProTracker's range and the sample fits a module: the size limit first, then
 * the fewest notes out of range, then the fewest notes of an arpeggio past the
 * top (`tops`), then the smallest change.
 */
function octaveFit(notes, tops, shift, length) {
  const lowest = -4096 * Math.log2(PT_RANGE_LOW / PT_REFERENCE_PERIOD) - 20;
  const highest = 4096 * Math.log2(PT_REFERENCE_PERIOD / PT_RANGE_HIGH) + 20;
  let best = null;
  for (let k = -4; k <= 2; k++) {
    const fits = length * 2 ** k <= MOD_SAMPLE_MAX;
    let out = 0, past = 0;
    for (const n of notes) {
      const m = n + shift + 4096 * k - MIDDLE_C;
      if (m < lowest || m > highest) out++;
    }
    for (const n of tops) if (n + shift + 4096 * k - MIDDLE_C > highest) past++;
    // Lexicographic: fits, then fewest notes out (or, if nothing fits, the
    // smallest sample), then the smallest change, then the smaller sample.
    const score = [fits ? 0 : 1, fits ? out : k, past, Math.abs(k), k];
    if (best === null || lexLess(score, best.score)) best = { k, score };
  }
  return best.k;
}

function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

function toSigned8(x) {
  return Math.max(-128, Math.min(127, Math.round(x * 128)));
}

/** The sample as it goes into the module: signed 8-bit, an even number of
 *  bytes, loop points on words. */
function finishSample(src, k, warn) {
  let pcm, loopStart = src.loopStart, loopEnd = src.loopEnd;
  const ratio = 2 ** k;
  if (k === 0 && src.u8) {
    pcm = new Int8Array(src.pcm.length);
    for (let i = 0; i < src.pcm.length; i++) pcm[i] = src.pcm[i] - 128;
  } else {
    let f32 = src.pcm;
    if (src.u8) {
      f32 = new Float32Array(src.pcm.length);
      for (let i = 0; i < src.pcm.length; i++) f32[i] = (src.pcm[i] - 128) / 128;
    }
    if (k !== 0) {
      f32 = resample(f32, ratio);
      if (loopStart >= 0) {
        loopStart = Math.round(loopStart * ratio);
        loopEnd = Math.min(f32.length, Math.round(loopEnd * ratio));
      }
    }
    pcm = new Int8Array(f32.length);
    for (let i = 0; i < f32.length; i++) pcm[i] = toSigned8(f32[i]);
  }
  if (pcm.length > MOD_SAMPLE_MAX) {
    warn("truncated");
    pcm = pcm.subarray(0, MOD_SAMPLE_MAX);
    if (loopEnd > MOD_SAMPLE_MAX) loopEnd = MOD_SAMPLE_MAX;
  }
  let length = pcm.length + (pcm.length & 1);
  let loop = null;
  if (loopStart >= 0 && loopEnd - loopStart >= 2) {
    const ls = loopStart & ~1;
    const le = Math.min(length, ls + Math.max(2, (loopEnd - ls + 1) & ~1));
    if (le - ls >= 2) loop = { start: ls, length: le - ls };
  }
  const data = new Int8Array(length);
  data.set(pcm);
  return { data, loop };
}

// ── periods ─────────────────────────────────────────────────────────────────

export function onTwelveToneGrid(note) {
  const off = (note - MIDDLE_C) / SEMITONE;
  return Math.abs(off - Math.round(off)) * SEMITONE <= TWELVE_TONE_TOLERANCE;
}

/** A note sitting on ProTracker's own table: the "ProTracker Temperament"
 *  notation writes exactly these pitches, and the table's two extension
 *  octaves stray further from 12-TET (up to 71 units) than the grid test lets by. */
function onProTrackerTable(note) {
  const idx = PT_C4_INDEX + Math.round((note - MIDDLE_C) / SEMITONE);
  if (idx < 0 || idx >= PT_PERIODS.length) return false;
  const pitch = MIDDLE_C + 4096 * Math.log2(PT_REFERENCE_PERIOD / PT_PERIODS[idx]);
  return Math.abs(note - pitch) <= TWELVE_TONE_TOLERANCE;
}

/** A played Taud note as the period that sounds it on this instrument. A
 *  12-tone song — or one written in ProTracker's own temperament — takes
 *  ProTracker's table (its finetune does the rest): the periods its editor can
 *  name, and that the replayer finds in the finetune tables. A microtonal one
 *  writes raw periods, which ProTracker plays snapped to the table but never
 *  names. */
function periodFor(note, plan, twelveTone) {
  if (twelveTone) {
    const semi = Math.round((note - MIDDLE_C) / SEMITONE) + plan.semis + 12 * plan.k;
    return PT_PERIODS[Math.max(0, Math.min(PT_PERIODS.length - 1, PT_C4_INDEX + semi))];
  }
  const m = note + plan.shift + 4096 * plan.k - MIDDLE_C;
  const period = Math.round(PT_REFERENCE_PERIOD * 2 ** (-m / 4096));
  return Math.max(PERIOD_MIN, Math.min(PERIOD_MAX, period));
}

// ── names ───────────────────────────────────────────────────────────────────

/** A stored name as the Amiga's Latin-1, cut to `n` bytes. */
export function latin1(escaped, n) {
  const s = unescapeName(escaped ?? "");
  const out = new Uint8Array(n);
  for (let i = 0; i < Math.min(n, s.length); i++) {
    const c = s.charCodeAt(i);
    out[i] = c < 0x20 || (c >= 0x7f && c < 0xa0) || c > 0xff ? 0x3f : c;
  }
  return out;
}

// ── the export ──────────────────────────────────────────────────────────────

/**
 * The song at a speed and tempo ProTracker has (moduletempo.js), in the four
 * lanes the module's channels are: those with music on them, and for the notes a
 * folded row cannot keep whatever others are left. A lane with nothing but
 * pannings (the importer writes one on every channel) is one of those.
 */
function inModTempo(doc, songIndex) {
  const song = doc.songs[songIndex], orders = playedCues(song);
  const busy = new Set();
  for (let ch = 0; ch < doc.channelCount; ch++) {
    for (let c = 0; c < orders && !busy.has(ch); c++) {
      const rows = song.patterns[song.cues[c][ch] & 0x7fff]?.slice(0, cueInfo(song.cues[c]).rowLimit) ?? [];
      if (rows.some((r) => r.note !== 0 || r.instrment !== 0 || r.effect !== 0 || r.effect2 !== 0 ||
        !(r.volumeEff === SEL_FINE && r.volume === 0))) busy.add(ch);
    }
  }
  // The channels stay where they are while all of them are among the first four.
  const last = Math.max(-1, ...busy), others = Array.from({ length: doc.channelCount }, (_, ch) => ch).filter((ch) => !busy.has(ch));
  const spare = (last < MOD_CHANNELS ? others : [...others.filter((ch) => ch > last), ...others])
    .slice(0, Math.max(0, MOD_CHANNELS - busy.size));
  const view = Object.create(doc);
  view.songs = doc.songs.map((s, i) => (i !== songIndex ? s : Object.assign(Object.create(s), {
    cues: s.cues.map((w) => w.map((word, ch) => (busy.has(ch) ? word : word | CUE_EMPTY))),
  })));
  const { doc: timed, fold } = inTempo(view, songIndex, { bpmMin: BPM_MIN, bpmMax: BPM_MAX, speedMax: SPEED_MAX, orders: MOD_ORDERS,
    laneCount: doc.channelCount, onlyLanes: [...busy, ...spare], oneCommand: true });
  return fold === null ? { doc, fold } : { doc: timed, fold };
}

/**
 * Export one song. Returns {title, errors, warnings, bytes} — `bytes` is the
 * .mod, or null when any error stands (nothing is written then; the errors
 * say why).
 */
export function exportModSong(doc, songIndex) {
  const { doc: timed, fold } = inModTempo(doc, songIndex);
  return inPlayOrder(timed, songIndex, { orders: MOD_ORDERS, skips: true, start: [6, 125] },
    (view, { mend }) => writeSong(view, songIndex, { fold, mend }));
}

/**
 * The song as it stands, at a tempo ProTracker has. `opts`: the `fold` that took
 * and `mend` (playorder.js inPlayOrder, whose `walk` and `forced` the result has
 * too); for the second time over, how each instrument's sample went in and the
 * renders of the first, or that the song is `beyond` ProTracker's notes.
 */
function writeSong(doc, songIndex, opts) {
  const { fold } = opts;
  // A module is a version-2 world (one effect a row, a 6-bit volume, a front-arc
  // panning column): read the format-3 project through its narrow view, and
  // say what it could not carry.
  const narrowed = narrowedForExport(doc, songIndex), whole = doc;
  doc = narrowed.doc;
  const song = doc.songs[songIndex];
  const errors = findings();
  const warnings = findings();
  const storedTitle = doc.meta?.songMeta?.[songIndex]?.name || doc.meta?.projectName || "";
  const title = unescapeName(storedTitle);

  // ── the song's own settings ──
  if (fold !== null) {
    const { n, bpm, to, was, speed } = fold;
    warnings.add(n > 1 ? "tempoFolded" : "tempoScaled", { n, bpm, to, was, speed });
    if (fold.lost > 0) warnings.add("tempoLost", { n: fold.lost });
  }
  if (narrowed.lost.position > 0) warnings.add("position", { n: narrowed.lost.position });
  if ((song.globalFlags & 3) !== 1) errors.add("toneMode");
  if (song.tickRate < 1 || song.tickRate > SPEED_MAX) errors.add("speed", { n: song.tickRate });
  if (song.bpm < BPM_MIN || song.bpm > BPM_MAX) errors.add("tempo", { bpm: song.bpm });
  const cents = 1200 * Math.log2(tuningRatioOf(song.tuningBaseNote, song.tuningFreq));
  if (Math.min(Math.abs(cents), Math.abs(cents - PAL_CENTS)) > TUNING_TOLERANCE_CENTS) errors.add("tuning");

  const orders = playedCues(song);
  if (orders > MOD_ORDERS) errors.add("orders", { n: orders });
  const infos = [];
  for (let c = 0; c < orders; c++) infos.push(cueInfo(song.cues[c]));

  // ── which lanes carry music ──
  const lanes = [];
  for (let ch = 0; ch < doc.channelCount; ch++) {
    for (let c = 0; c < orders; c++) {
      const rows = playedRows(doc, songIndex, song.cues[c][ch], infos[c].rowLimit);
      if (rows && rows.some(hasMusic)) { lanes.push(ch); break; }
    }
  }
  if (lanes.length > MOD_CHANNELS) errors.add("lanes", { n: lanes.length });
  // Lanes 1–4 stay where they are (an imported module's silent channel keeps
  // its place, and with it the hardware pan of the ones after it); music on a
  // later lane closes up, in lane order.
  const keepPlace = lanes.every((ch) => ch < MOD_CHANNELS);
  const channelOf = lanes.map((ch, i) => (keepPlace ? ch : i));
  const emptyChannel = () => Array.from({ length: 64 }, () => ({ note: 0, inst: 0, fx: -1, arg: 0, off: -1 }));

  // ── walk the song in cue order: cells → ProTracker cells ──
  const notesOf = new Map();     // slot → Taud notes it plays
  const tops = new Map();        // …and those its arpeggios go up to
  // Arpeggios by ProTracker's table, unless the song leaves its three octaves
  // (below): what plays that has no such table.
  const walk = lanes.length <= MOD_CHANNELS && !opts.beyond ? { taken: false } : null;
  const referenced = new Set();
  const grid = [];               // [order][channel][row] → abstract cell
  const state = lanes.map(() => ({
    inst: 0, cutPending: false,
    lane: new LanePitch(), finetune: 0, units: 0, scale: 1, tops, rest: 0, speed: song.tickRate, retrig: 0, start: 0,
    limited: lanes.length <= MOD_CHANNELS,      // by ProTracker; with more channels it is FastTracker 2's to play
    walk,
    mem: { d: 0, ef: 0, g: 0, j: 0, k: 0, l: 0, q: 0 },
    porta: 0, vibSpeed: 0, vibDepth: 0, wide: false,
    debt: new GlideDebt(),      // what of a glide had no room
    wave: [0, 0],   // the E4x and E7x nibbles in force (ProTracker starts at 0)
  }));
  // How an instrument is tuned against an 8363 Hz one: ProTracker's periods
  // are the note's and the finetune's together.
  // An instrument that is another one started part-way in (mod2taud makes one
  // where ProTracker starts a sample at its loop) is that one with an offset.
  const wholeOf = new Map();
  {
    const key = (inst) => [inst.samplePtr, inst.sampleLength, inst.samplingRate, inst.sampleLoopStart,
      inst.sampleLoopEnd, inst.loopMode, inst.defaultNoteVolume, inst.instGlobalVolume].join();
    const wholes = new Map();
    const plain = doc.usedInstrumentSlots().filter((n) => n >= 1 && !doc.instruments[n].isMeta &&
      doc.instruments[n].sampleLength > 0);
    for (const n of plain) {
      const inst = doc.instruments[n];
      if (inst.samplePlayStart === 0 && !wholes.has(key(inst))) wholes.set(key(inst), n);
    }
    for (const n of plain) {
      const whole = wholes.get(key(doc.instruments[n]));
      if (doc.instruments[n].samplePlayStart > 0 && whole !== undefined) wholeOf.set(n, whole);
    }
  }
  // …and where this is the second time over (below), as its sample went in.
  const tunings = new Map(opts.tunings);
  const tuning = (slot) => {
    if (!tunings.has(slot)) {
      const inst = doc.instruments[slot];
      const plain = slot > 0 && inst && !inst.isMeta && inst.samplingRate > 0;
      tunings.set(slot, plain ? {
        units: 4096 * Math.log2(inst.samplingRate / 8363) + inst.sampleDetuneSigned + (inst.dSampleDetune || 0),
        finetune: pitchPlan(inst.samplingRate, inst.sampleDetuneSigned + (inst.dSampleDetune || 0)).finetune,
      } : { units: 0, finetune: 0 });
    }
    return tunings.get(slot);
  };
  const glideMap = laneGlides(whole, songIndex, lanes, infos);
  const roundAgain = new Set();
  const strays = [];          // song commands that stand beside another effect: {c, r, fx, arg}
  const loops = new Map();    // `${order}:${channel}` → its pattern loops, for settleLoops
  const elsewhere = new Set(); // cells whose second effect found a place after all
  let roundedCount = 0, droppedCount = 0, keyOffCount = 0, lfoLost = 0;
  let besideEnd = 0;          // effects a note's end took the place of
  const rounded = () => { roundedCount++; };
  let speed = song.tickRate;
  for (let c = 0; c < orders; c++) {
    const rowLimit = infos[c].rowLimit;
    // The speed each row is played at, its own A included, from either slot.
    const laneRows = lanes.map((ch) => playedRows(doc, songIndex, song.cues[c][ch], rowLimit));
    const speeds = Array.from({ length: 64 }, (_, r) => {
      for (const cell of laneRows.map((rows) => rows?.[r])) {
        for (const [op, arg] of cell ? [[cell.fx, cell.arg], cell.second ?? [0, 0]] : []) if (op === OP.OP_A && arg >= 0x100) speed = arg >>> 8;
      }
      return speed;
    });
    const chans = Array.from({ length: Math.max(MOD_CHANNELS, lanes.length) }, emptyChannel);
    for (let li = 0; li < lanes.length; li++) {
      const ch = lanes[li];
      const st = state[li];
      const rows = laneRows[li];
      const out = [];
      for (let r = 0; r < 64; r++) {
        const cell = rows?.[r];
        const pt = { note: 0, inst: 0, pitchInst: 0, curInst: st.inst, fx: -1, arg: 0, off: -1 };
        out.push(pt);
        // A glide under way moves on this row, whatever is on it: Taud's go on
        // by themselves and ProTracker's do not. {fx: 3} for it, or null.
        let moves = glideMap.moves[c][li][r];
        const reach = st.mem.g * glideMap.steps[c][r];
        const goOn = () => {
          if (!(moves > 0 || (st.debt.units > 0 && reach > 0))) return null;
          if (moves === 0) st.lane.at = st.lane.noteAt(st.lane.pitch);
          const s = moves > 0 && st.lane.goal !== null
            ? st.lane.porta(st.mem.g, st.speed - 1, st.porta, () => {}) : st.porta;
          return { fx: 3, arg: s === st.porta ? 0 : s };
        };
        if (!cell) {
          st.speed = speeds[r];
          const on = goOn();
          if (on !== null) {
            pt.fx = on.fx; pt.arg = on.arg;
            if (on.arg !== 0) st.porta = on.arg;
            st.debt.pay(reach, moves);
          }
          continue;
        }
        const where = { cue: c, lane: ch, row: r };
        const late = takeKeyOffDelay(cell, speeds[r], () => elsewhere.add(cell.from));
        for (const l of loopsIn(cell)) {
          const k = `${c}:${channelOf[li]}`;
          (loops.get(k) ?? loops.set(k, []).get(k)).push({ r, ...l, from: cell.from });
        }
        const bad = (code, args) => errors.add(code, args, where);

        if (wholeOf.has(cell.inst)) {
          const from = doc.instruments[cell.inst].samplePlayStart;
          cell.inst = wholeOf.get(cell.inst);
          if (cell.note >= 0x20 && cell.fx === 0) { cell.fx = OP.OP_O; cell.arg = from; }
          else rounded();
        }
        if (cell.inst !== 0) {
          st.inst = cell.inst;
          pt.inst = cell.inst;
          pt.curInst = cell.inst;
          referenced.add(cell.inst);
        }
        st.speed = speeds[r];
        const tuned = tuning(st.inst);
        st.finetune = st.lane.finetune = tuned.finetune;
        st.units = tuned.units;
        st.scale = periodScale(tuned.units);
        let glides = cell.fx === OP.OP_G || cell.fx === OP.OP_L, cut = null;
        const into = cell.fx === OP.OP_G && cell.note >= 0x20 ? limitSlide(cell, st, tuned.units) : null;
        if (into !== null) { cell.note = 0; cell.fx = 0; cell.arg = 0; }
        // The importer puts a lane right that slides of whole periods have left a
        // little off: the module's own channel stands there already.
        if (cell.fx === OP.OP_G && cell.note >= 0x20 && cell.arg === 0xffff && st.lane.goal === null &&
            st.lane.isAt(cell.note + tuned.units)) {
          st.lane.pitch = cell.note + tuned.units;
          st.mem.g = cell.arg;
          moves = 0;
          glides = false;
          cell.note = 0;
          [cell.fx, cell.arg] = cell.second ?? [0, 0];
          cell.second = undefined;
        }
        const rested = st.rested;       // (a glide that was paused gets its next note as a new one)
        if (cell.paused) st.rested = true; else if (glides || cell.note >= 0x20) st.rested = false;
        if (cell.note >= 0x20 && glides && !rested && st.lane.pitch > 0 && st.lane.goal !== null &&
            stopsShort(cell, st.lane, tuned.units)) {
          // Where a row has no room for the pause, the importer ends a glide
          // ProTracker leaves unfinished at the pitch it got to. ProTracker
          // still knows the note it was after.
        } else if (cell.note >= 0x20) {
          const pitch = cell.note + tuned.units;
          const slid = glides && st.lane.pitch > 0;
          // …or, where the row names no other, any note past that place will do.
          if (slid && !onTwelveToneGrid(cell.note) && !onProTrackerTable(cell.note)) {
            pt.past = Math.sign(pitch - st.lane.pitch);
          }
          st.debt.drop(!slid);
          if (slid) st.lane.goal = pitch;
          else {
            st.lane.strike(pitch);
            st.rest = 0;
            // ProTracker keeps the start 9xx moved until a sample number comes,
            // and moves it twice for a note (ptoffset.mod).
            const base = pt.inst !== 0 ? 0 : st.start;
            if (cell.fx === OP.OP_O && cell.arg > 0) {
              if (cell.arg === base) cell.fx = 0;
              else {
                if (cell.arg < base) rounded();
                else cell.arg -= base;
                st.start = base + 2 * cell.arg;
              }
            } else {
              if (base > 0) pt.inst = st.inst;
              st.start = 0;
            }
          }
          pt.note = cell.note;
          pt.pitchInst = st.inst;
          if (st.inst !== 0) {
            referenced.add(st.inst);
            if (!notesOf.has(st.inst)) notesOf.set(st.inst, []);
            if (!pt.past) notesOf.get(st.inst).push(cell.note);
          }
          // ProTracker's cut leaves the channel at volume 0, and only a
          // sample number restores it; after a Taud cut the next note sounds.
          if (st.cutPending && pt.inst === 0) pt.inst = st.inst;
          st.cutPending = false;
        } else if (cell.note === NOTE_CUT) {
          cut = { fx: 0xc, arg: 0 };
          st.lane.goal = null;
          st.debt.drop(false);
        } else if (cell.note === NOTE_KEYOFF || cell.note === NOTE_FADE || cell.note === NOTE_FAST_FADE) {
          // Key-off and the fades: the end of a note that would otherwise ring.
          if (late >= 0 && st.inst !== 0 && releases(doc.instruments[st.inst])) {
            if (late > 0xf) rounded();
            cut = late > 0 ? { fx: 0xe, arg: 0xc0 | Math.min(late, 0xf) } : { fx: 0xc, arg: 0 };
            keyOffCount++;
          }
        }

        // Of a late note's two effects the delay goes: early, it would be out of
        // time; without the other it only sounds plainer. (`G` and `L` strike
        // nothing, and there is nothing late about their note.)
        if (cell.second?.[0] === OP.OP_S && cell.second[1] >>> 12 === 0xd && cell.second[1] & 0xf00 && cell.note >= 0x20 &&
            cell.fx !== 0 && !glides && !songCommand(cell.fx, cell.arg) && !loopsIn(cell).length) {
          const was = [cell.fx, cell.arg];
          [cell.fx, cell.arg] = cell.second;
          cell.second = was;
        }
        // A note's end part-way into the row: a delayed key-off, cut or fade, or
        // the action a note is ended by (`S $D0ny`), from either slot. ProTracker's
        // ECx is that cut. (Without its 3xx a glide's note would be struck instead.)
        const slots = [[cell.fx, cell.arg], cell.second ?? [0, 0]];
        const delay = slots.findIndex(([op, arg]) => op === OP.OP_S && arg >>> 12 === 0xd);
        if (delay === 0 || (delay === 1 && !(glides && cell.note >= 0x20))) {
          const arg = slots[delay][1], x = (arg >>> 8) & 0xf, y = arg & 0xf, action = (arg >>> 4) & 0xf;
          const released = st.inst !== 0 && releases(doc.instruments[st.inst]);
          let at = 0;
          if (cell.note >= NOTE_KEYOFF && cell.note <= NOTE_FAST_FADE) at = cut !== null ? x : 0;
          else if (x === 0 && (action === 1 || ((action === 0 || action === 3) && released))) {
            at = y;
            if (at > 0 && action !== 1) keyOffCount++;
          }
          if (at > 0) {
            cut = { fx: 0xe, arg: 0xc0 | at };
            [cell.fx, cell.arg] = slots[1 - delay];
            if (cell.second) elsewhere.add(cell.from);
            cell.wasSecond = delay === 0 && cell.second !== undefined;
            cell.second = undefined;
            glides = cell.fx === OP.OP_G || cell.fx === OP.OP_L;
          }
        }

        for (const s of [cell.fx === OP.OP_S ? cell.arg : 0, cell.lfo2 ?? 0]) {
          if (s >>> 12 === 3) st.wide = (s & LFO_COMMAND_WIDE) !== 0;
        }
        if (takeRest(cell)) elsewhere.add(cell.from);
        const channelAt = st.lane.at, told = roundedCount;
        // (A second effect ProTracker has no word for never stops the export.)
        const spare = cut !== null && cell.wasSecond && !songCommand(cell.fx, cell.arg);
        let main = into ?? effectColumn(cell, st, spare ? () => { besideEnd++; } : bad, rounded), gaveWay = false;
        if (cell.rest !== undefined) st.mem.ef = cell.second[1];
        // A note's end is the last thing a row has room to lose, for without it the
        // note rings on. What says where the song goes or how fast does so on
        // another channel, and any other effect gives way.
        if (main !== null && cut !== null) {
          if (main.fx === 0xe && main.arg >>> 4 === 0xc) {
            // (`S $Cx` ends it too: after a key-off, the release is heard till then.)
            if (cell.note !== NOTE_CUT && (main.arg & 0xf) < st.speed) cut = main;
          } else if (main.fx === 0xe && main.arg >>> 4 === 0x6) {
            // (settleLoops moves it, as one beside another effect.)
            Object.assign(loops.get(`${c}:${channelOf[li]}`).find((q) => q.r === r), { second: true, from: null });
          } else if (songCommand(cell.fx, cell.arg)) strays.push({ c, r, ...main });
          else {
            gaveWay = true;
            besideEnd++;
            roundedCount = told;
            st.lane.at = channelAt;
          }
          main = null;
        }
        if (cell.lfo2 !== undefined) {
          // A waveform beside the effect (an importer writes one beside every
          // vibrato): nothing to write when ProTracker already plays that
          // shape there, else E4x/E7x if the effect column is free and no
          // note ends there.
          const sub2 = (cell.lfo2 >>> 12) & 0xf;
          let exact = sub2 !== 5;   // ProTracker has no panbrello
          const nib = sub2 === 5 ? 0 : ptLfoNibble(cell.lfo2, sub2 === 3, () => { exact = false; });
          const k = sub2 === 3 ? 0 : 1;
          if (sub2 === 5) lfoLost++;
          else if (exact && nib === st.wave[k]) { /* already in force */ }
          else if (main === null && cut === null) { main = { fx: 0xe, arg: (k === 0 ? 0x40 : 0x70) | nib }; if (!exact) rounded(); }
          else lfoLost++;
        }
        let vol = volumeColumn(cell, rounded);
        if (vol?.fx === 0xc && main && pt.inst !== 0 && vol.arg === defaultVolume(doc.instruments[pt.inst])) {
          vol = null;     // the sample number says it already
        }
        let pan = null;
        if (cell.panEff === SEL_SET) {
          // mod2taud's own row-0 pans are the hardware's, not the song's.
          if (!(r === 0 && cell.pan === amigaPan(channelOf[li]))) {
            pan = { fx: 8, arg: (cell.pan << 2) | (cell.pan >>> 4) };
          }
        } else if (!(cell.panEff === SEL_FINE && cell.pan === 0)) {
          droppedCount++; // a panning slide: the module's channels do not move
        }

        // A volume slide rides along with a tone portamento or a vibrato that
        // only continues (5xy, 6xy) — the shape mod2taud split them from.
        if (main && vol?.slide) {
          const portaGoes = main.fx === 3 && (main.arg === 0 || main.arg === st.porta);
          const vibGoes = main.fx === 4 && (main.arg === 0 ||
            (((main.arg >>> 4) === 0 || (main.arg >>> 4) === st.vibSpeed) &&
             ((main.arg & 0xf) === 0 || (main.arg & 0xf) === st.vibDepth)));
          if (portaGoes || vibGoes) {
            main = { fx: portaGoes ? 5 : 6, arg: vol.arg };
            vol = null;
          }
        }
        const picks = [main, cut, vol, pan].filter(Boolean);
        // The last order's break goes on in the first one by itself.
        if (c === orders - 1 && cell.fx === OP.OP_C && cell.arg > 0 && cell.second?.[0] === OP.OP_B && cell.second[1] === 0) {
          roundAgain.add(cell.from);
        } else if (cell.second && songCommand(...cell.second)) {
          const stray = effectColumn({ ...cell, fx: cell.second[0], arg: cell.second[1] }, st, bad, rounded);
          if (stray !== null) { strays.push({ c, r, ...stray }); elsewhere.add(cell.from); }
        }
        if (cell.second?.[0] === OP.OP_G && cell.second[1] !== 0) st.mem.g = cell.second[1];
        if (glides) {
          if (!gaveWay) st.debt.pay(reach, moves);
        } else {
          const was = st.lane.at, on = goOn();
          if (on !== null && picks.length === 0) picks.push(on);
          else if (on !== null && picks.length === 1 && picks[0].fx === 0xa) picks[0] = { fx: 5, arg: picks[0].arg };
          else if (on !== null) {
            st.debt.owe(moves);
            st.lane.at = was;
          }
          if (on !== null && (picks[0].fx === 3 || picks[0].fx === 5)) st.debt.pay(reach, moves);
        }
        if (picks.length > 0) {
          const pick = picks[0];
          if (pick.off !== undefined) pt.off = pick.off;
          pt.fx = pick.fx;
          pt.arg = pick.arg ?? 0;
          if (pick === cut) st.cutPending = true;
          droppedCount += picks.length - 1;
          if (pt.fx === 3 && pt.arg !== 0) st.porta = pt.arg;
          if (pt.fx === 4) {
            if (pt.arg >>> 4) st.vibSpeed = pt.arg >>> 4;
            if (pt.arg & 0xf) st.vibDepth = pt.arg & 0xf;
          }
          if (pt.fx === 0xe && (pt.arg >>> 4) === 4) st.wave[0] = pt.arg & 0xf;
          if (pt.fx === 0xe && (pt.arg >>> 4) === 7) st.wave[1] = pt.arg & 0xf;
        }
      }
      chans[channelOf[li]] = out;
    }
    grid.push(chans);
  }

  let forced = false;
  for (const [k, list] of loops) {
    const [c, own] = k.split(":").map(Number), at = (ch, r) => grid[c][ch][r];
    // Taud's loop without a start goes back to the top of its cue.
    const start = opts.mend && list[0].x !== 0 ? { r: 0, x: 0, second: at(own, 0).fx >= 0 } : null;
    if (start !== null) {
      list.unshift(start);
      if (!start.second) Object.assign(at(own, 0), { fx: 0xe, arg: 0x60 });
    }
    const displaced = settleLoops(list, own, {
      channels: [0, 1, 2, 3], free: (ch, r) => at(ch, r).fx < 0,
      loops: (ch) => grid[c][ch].some((pt) => pt.fx === 0xe && pt.arg >>> 4 === 6),
      clear: (ch, r) => { at(ch, r).fx = -1; at(ch, r).arg = 0; },
      put: (ch, r, kind, x) => { at(ch, r).fx = 0xe; at(ch, r).arg = (kind === "loop" ? 0x60 : 0xe0) | x; },
    });
    for (const q of list) if (q.from && q.second && !displaced.includes(q)) elsewhere.add(q.from);
    if (displaced.includes(start)) forced = true;
    droppedCount += displaced.filter((q) => !q.from).length;
  }
  elsewhere.delete(null);
  const effect2 = narrowed.lost.effect2 + lfoLost - roundAgain.size - elsewhere.size;
  if (effect2 > 0) warnings.add("effect2", { n: effect2 });
  if (besideEnd > 0) warnings.add("noteEnd", { n: besideEnd });
  const glideCount = state.reduce((n, st) => { st.debt.drop(true); return n + st.debt.unpaid; }, 0);
  if (glideCount > 0) warnings.add("glide", { n: glideCount });

  // ── instruments ──
  // One finding per kind of metainstrument, naming every one the song plays.
  const kindOf = (inst) => inst.isFormant ? "formant" : inst.isFm ? "fm" : "layered";
  const metas = new Map();
  for (const slot of [...referenced].sort((x, y) => x - y)) {
    const inst = doc.instruments[slot];
    if (!inst.isHighMeta) continue;
    const kind = kindOf(inst);
    if (!metas.has(kind)) metas.set(kind, []);
    metas.get(kind).push(`${hex(slot, 2)} “${unescapeName(doc.instrumentName(slot))}”`);
  }
  for (const [kind, list] of metas) errors.add("instrument", { kind, list: list.join(", ") });
  const used = doc.usedInstrumentSlots().filter((s) => s >= 1);
  const identity = [...referenced].every((s) => s <= MOD_SAMPLES) && used.every((s) => s <= MOD_SAMPLES);
  const slotMap = new Map();
  if (identity) {
    for (const s of used) {
      const inst = doc.instruments[s];
      if (referenced.has(s) || (!inst.isMeta && !inst.isLowMeta && !inst.isHighMeta)) slotMap.set(s, s);
    }
    for (const s of referenced) slotMap.set(s, s);
  } else {
    if (referenced.size > MOD_SAMPLES) errors.add("instruments", { n: referenced.size });
    [...referenced].sort((x, y) => x - y).forEach((s, i) => slotMap.set(s, i + 1));
  }

  if (errors.size > 0) {
    return { title, errors: errors.list(), warnings: warnings.list(), bytes: null };
  }

  // ── samples ──
  const samples = new Array(MOD_SAMPLES).fill(null);
  const plans = new Map();
  const laidOut = new Map(), bounces = new Map();
  let projectImage = null, chipImage = null, chipLevel = 0, chipRef = 0;
  let resampledCount = 0;
  const chipNames = [];
  // Instrument-scoped warnings, one finding each with every slot it concerns.
  const bySlot = new Map();
  const slotWarn = (slot) => (code) => {
    if (!bySlot.has(code)) bySlot.set(code, new Set());
    bySlot.get(code).add(slot);
  };
  for (const [slot, modSlot] of slotMap) {
    const inst = doc.instruments[slot];
    const notes = notesOf.get(slot) ?? [];
    const name = latin1(doc.instrumentName(slot), 22);
    const volume = defaultVolume(inst);
    let src = null;
    if (inst.isOpl || inst.isPsg) {
      if (notes.length === 0) { samples[modSlot - 1] = { name, volume, finetune: 0, data: null, loop: null }; continue; }
      if (chipImage === null) {
        // toRenderable folds pending instrument edits into the image first.
        projectImage = doc.toRenderable(songIndex).sampleInstImage;
        chipRef = referenceSlot(slot);
        chipImage = bounceImage(projectImage, chipRef);
        chipLevel = referenceLevel(song, chipImage, chipRef);
      } else if (chipRef === slot) {
        chipRef = referenceSlot(slot);
        chipImage = bounceImage(projectImage, chipRef);
      }
      const b = opts.bounces?.get(slot) ??
        bounceChipInstrument(song, chipImage, slot, Math.round(median(notes)), chipLevel);
      bounces.set(slot, b);
      src = { pcm: b.pcm, u8: false, rate: b.rate, detune: 0, loopStart: b.loopStart, loopEnd: b.loopEnd };
      chipNames.push(unescapeName(doc.instrumentName(slot)) || `#${slot}`);
    } else if (!inst.isMeta) {
      src = sampledSource(doc, inst, notes, slotWarn(slot));
      if (droppedFeatures(inst)) slotWarn(slot)("instrumentFeatures");
    }
    if (src === null) { samples[modSlot - 1] = { name, volume, finetune: 0, data: null, loop: null }; continue; }
    const plan = pitchPlan(src.rate, src.detune);
    plan.k = opts.tunings?.get(slot)?.k ?? octaveFit(notes, tops.get(slot) ?? [], plan.shift, src.pcm.length);
    if (plan.k !== 0) resampledCount++;
    plans.set(slot, plan);
    laidOut.set(slot, { units: plan.shift + plan.finetune * FINETUNE_STEP + 4096 * plan.k, finetune: plan.finetune, k: plan.k });
    const { data, loop } = finishSample(src, plan.k, slotWarn(slot));
    samples[modSlot - 1] = { name, volume, finetune: plan.finetune, data, loop, ratio: 2 ** plan.k };
  }
  for (const [code, slots] of bySlot) {
    warnings.add(code, { slots: [...slots].sort((x, y) => x - y).map((s) => hex(s, 2)).join(", ") });
  }

  // The slides, glides and vibratos were counted in the periods of the sample
  // as the instrument has it. One that went in otherwise — moved by octaves to
  // reach ProTracker's notes, rendered, or a key map's — has them again.
  if (!opts.tunings && [...laidOut].some(([slot, t]) => Math.abs(t.units - tuning(slot).units) > 0.5)) {
    return writeSong(whole, songIndex, { ...opts, tunings: laidOut, bounces });
  }

  // ── notes → periods ──
  let twelveTone = true;
  for (const notes of notesOf.values()) {
    if (!notes.every((n) => onTwelveToneGrid(n) || onProTrackerTable(n))) { twelveTone = false; break; }
  }
  // A song written in Amiga periods (notation 2, item 359) means its periods:
  // they go out as written, never snapped to the table and its finetunes.
  const periods = isPeriodPreset(pitchTablePresets[doc.meta?.songMeta?.[songIndex]?.notation]);
  if (!twelveTone) warnings.add(periods ? "rawPeriods" : "microtonal");
  if (periods) twelveTone = false;
  const zero = { finetune: 0, semis: 0, shift: 0, k: 0 };
  let outOfRange = 0, beyond = false;
  for (const chans of grid) {
    for (const rows of chans) {
      for (const pt of rows) {
        if (pt.note === 0) continue;
        pt.period = periodFor(pt.note, plans.get(pt.pitchInst) ?? zero, twelveTone);
        if (pt.past && twelveTone) {
          const raw = periodFor(pt.note, plans.get(pt.pitchInst) ?? zero, false);
          const at = PT_PERIODS.indexOf(pt.period);
          if ((raw - pt.period) * pt.past < 0) {
            pt.period = PT_PERIODS[Math.max(0, Math.min(PT_PERIODS.length - 1, at + pt.past))];
          }
        }
        if (pt.period > PT_RANGE_LOW || pt.period < PT_RANGE_HIGH) {
          outOfRange++;
          beyond ||= !pt.past;      // (a note only a glide's way leads to is none of the song's)
        }
      }
    }
  }

  if (beyond && walk?.taken) {
    return writeSong(whole, songIndex, { ...opts, tunings: opts.tunings ?? laidOut, bounces, beyond: true });
  }

  // ── sample offsets follow the sample's resampling ──
  for (const chans of grid) {
    for (const rows of chans) {
      for (const pt of rows) {
        if (pt.off < 0) continue;
        const ratio = samples[(slotMap.get(pt.curInst) ?? 0) - 1]?.ratio ?? 1;
        pt.arg = pt.off === 0 ? 0 : Math.min(0xff, Math.max(1, Math.round((pt.off * ratio) / 256)));
      }
    }
  }

  // ── what the cue sheet and the song table say, written into the patterns ──
  // Each of these is worth more than any one note's effect: without its speed or
  // its jump the whole song goes wrong. So where a row has no effect to spare,
  // the least of them gives way.
  let flowLost = 0;
  const place = (chans, row, fx, arg) => {
    let to = -1, least = GIVES_WAY.length;
    for (let ch = 0; ch < MOD_CHANNELS; ch++) {
      const pt = chans[ch][row];
      const sub = pt.fx === 0xe ? pt.arg >>> 4 : -1;
      const rank = pt.fx < 0 ? -1 : sub === 0x6 || sub === 0xe ? -2 : GIVES_WAY.indexOf(sub === 0xc ? 0xc : pt.fx);
      if (rank === -1 ? pt.fx < 0 : rank >= 0 && rank < least) { to = ch; least = rank; }
      if (pt.fx < 0) break;
    }
    if (to < 0) { flowLost++; return; }
    if (chans[to][row].fx >= 0) droppedCount++;
    chans[to][row].fx = fx;
    chans[to][row].arg = arg;
    // ProTracker's Bxx forgets a Dxx on a channel before it.
    const [b, d] = [0xb, 0xd].map((x) => chans.findIndex((rows) => rows[row].fx === x));
    if (d >= 0 && b > d) {
      const [x, y] = [chans[b][row], chans[d][row]];
      [x.fx, x.arg, y.fx, y.arg] = [y.fx, y.arg, x.fx, x.arg];
    }
  };
  const hasFx = (chans, row, test) => chans.some((rows) => rows[row].fx >= 0 && test(rows[row]));
  for (const { c, r, fx, arg } of strays) place(grid[c], r, fx, arg);
  if (grid.length > 0) {
    const first = grid[0];
    if (song.tickRate !== 6 && !hasFx(first, 0, (p) => p.fx === 0xf && p.arg < 0x20)) place(first, 0, 0xf, song.tickRate);
    if (song.bpm !== 125 && !hasFx(first, 0, (p) => p.fx === 0xf && p.arg >= 0x20)) place(first, 0, 0xf, song.bpm);
  }
  for (let c = 0; c < orders; c++) {
    const info = infos[c];
    const last = info.rowLimit - 1;
    const jumps = (p) => p.fx === 0xb || p.fx === 0xd;
    if (hasFx(grid[c], last, jumps)) continue;
    const flow = info.flow;
    if (flow !== null) {
      // GOBACK, SKIP and JUMP: the cue after this one is somewhere else.
      const target = flow.type === 1 ? Math.max(c - flow.arg, 0)
        : flow.type === 2 ? c + flow.arg : flow.arg;
      place(grid[c], last, 0xb, Math.min(target, MOD_ORDERS - 1));
    } else if (info.rowLimit < 64) {
      // A shortened cue (and a cue that halts part-way) ends where it says.
      place(grid[c], last, 0xd, 0);
    }
  }
  // Taud's song is over at its last cue's break; a module's goes on in the first
  // order, at the row the break names.
  if (opts.mend) {
    for (let r = 0; r < 64; r++) {
      if (hasFx(grid[orders - 1], r, (p) => p.fx === 0xb)) continue;
      for (const rows of grid[orders - 1]) if (rows[r].fx === 0xd) rows[r].arg = 0;
    }
  }
  if (flowLost > 0) warnings.add("flowLost", { n: flowLost });
  // What of it ProTracker goes by, and where that takes it.
  const commands = (c, r) => grid[c].slice(0, MOD_CHANNELS).flatMap((rows, ch) => {
    const { fx, arg } = rows[r];
    if (fx === 0xb) return [[ch, "B", arg & 0x7f]];
    if (fx === 0xd) return [[ch, "C", (arg >>> 4) * 10 + (arg & 0xf)]];
    if (fx === 0xe && arg >>> 4 === 0x6) return [[ch, "L", arg & 0xf]];
    if (fx === 0xe && arg >>> 4 === 0xe) return [[ch, "E", arg & 0xf]];
    return [];
  });

  const says = (c, r) => {
    const set = grid[c].slice(0, MOD_CHANNELS).filter((rows) => rows[r].fx === 0xf && rows[r].arg > 0).map((rows) => rows[r].arg);
    return [set.findLast((v) => v < 0x20) ?? null, set.findLast((v) => v >= 0x20) ?? null];
  };

  // ── patterns: one per order, the same ones shared ──
  const patterns = [];
  const patternIndex = new Map();
  const orderList = [];
  for (const chans of grid) {
    const bytes = new Uint8Array(64 * MOD_CHANNELS * 4);
    for (let ch = 0; ch < Math.min(MOD_CHANNELS, chans.length); ch++) {
      for (let r = 0; r < 64; r++) {
        const pt = chans[ch][r];
        const period = pt.period ?? 0;
        const smp = pt.inst !== 0 ? slotMap.get(pt.inst) ?? 0 : 0;
        const fx = pt.fx < 0 ? 0 : pt.fx;
        const arg = pt.fx < 0 ? 0 : pt.arg & 0xff;
        const o = (r * MOD_CHANNELS + ch) * 4;
        bytes[o] = (smp & 0xf0) | ((period >>> 8) & 0x0f);
        bytes[o + 1] = period & 0xff;
        bytes[o + 2] = ((smp & 0x0f) << 4) | fx;
        bytes[o + 3] = arg;
      }
    }
    const key = bytes.join(",");
    let idx = patternIndex.get(key);
    if (idx === undefined) {
      idx = patterns.length;
      patternIndex.set(key, idx);
      patterns.push(bytes);
    }
    orderList.push(idx);
  }
  if (patterns.length > 64) warnings.add("patterns", { n: patterns.length });
  if (outOfRange > 0) warnings.add("range", { n: outOfRange });
  if (droppedCount > 0) warnings.add("dropped", { n: droppedCount });
  if (roundedCount > 0) warnings.add("rounded", { n: roundedCount });
  if (keyOffCount > 0) warnings.add("keyOff", { n: keyOffCount });
  if (resampledCount > 0) warnings.add("resampled", { n: resampledCount });
  if (chipNames.length > 0) warnings.add("bounced", { names: chipNames.join(", ") });

  return {
    title, errors: [], warnings: warnings.list(), forced, says, walk: walkOf(rowsProTracker(commands, orders)),
    bytes: writeMod({ title: latin1(storedTitle, 20), samples, orderList, patterns }),
  };
}

/** Every song of the project, each its own module. */
export function exportModSongs(doc) {
  return doc.songs.map((_, i) => ({ songIndex: i, ...exportModSong(doc, i) }));
}

// ── the file ────────────────────────────────────────────────────────────────

function writeMod({ title, samples, orderList, patterns }) {
  const sampleBytes = samples.reduce((n, s) => n + (s?.data?.length ?? 0), 0);
  const out = new Uint8Array(1084 + patterns.length * 1024 + sampleBytes);
  const dv = new DataView(out.buffer);
  out.set(title, 0);
  for (let i = 0; i < MOD_SAMPLES; i++) {
    const s = samples[i];
    const o = 20 + i * 30;
    // ProTracker writes a one-word "no loop" into an empty slot as well.
    if (!s) { dv.setUint16(o + 28, 1); continue; }
    out.set(s.name, o);
    const len = s.data?.length ?? 0;
    dv.setUint16(o + 22, len >>> 1);
    out[o + 24] = s.finetune & 0x0f;
    out[o + 25] = Math.min(64, s.volume);
    dv.setUint16(o + 26, s.loop ? s.loop.start >>> 1 : 0);
    dv.setUint16(o + 28, s.loop ? s.loop.length >>> 1 : 1);
  }
  out[950] = orderList.length;
  out[951] = 0x7f;
  orderList.forEach((p, i) => { out[952 + i] = p; });
  out.set(patterns.length > 64 ? [0x4d, 0x21, 0x4b, 0x21] : [0x4d, 0x2e, 0x4b, 0x2e], 1080); // M!K! / M.K.
  let o = 1084;
  for (const p of patterns) { out.set(p, o); o += 1024; }
  for (const s of samples) {
    if (!s?.data) continue;
    out.set(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.length), o);
    o += s.data.length;
  }
  return out;
}

/** The file name for song `songIndex` of a project saved as `base`. */
export function modFileName(base, songIndex, songCount) {
  return songCount > 1 ? `${base}-${songIndex + 1}.mod` : `${base}.mod`;
}
