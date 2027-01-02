// Motif's music model: the song a TML program declares and the events it
// places, plus the builtins that place them. Everything here is pure data and
// computation; turning it into patterns is compile.js, into a project build.js.
//
// A lane holds its events as a map from absolute row to a cell of fields
// (note, inst, vol, fx, arg…). Two writes to one row MERGE; two different
// values for one field on one row are a composing mistake and stop the build —
// except that a note replaces a key-off, cut or fade written there earlier,
// and a key-off never replaces a note. (The rules the Huygens' Clock generator
// composed by, before Motif existed.)
//
// TML 1 programs write into the Score as they run. In TML 2 the same builtins
// write into a PhraseWriter instead and hand back the music as a value (a
// Phrase, phrase.js); the song is every phrase the program's statements make,
// resolved and then filled into the Score in time order (Score.fill).

import { MotifError } from "./lexer.js";
import {
  Builtin, Handle, Rec, Range, asNumber, asInt, asString, asList, asRecord, asFunction, fail, typeName,
  Pitch, asPitch, movePitch, exceptDrums, oneNotation,
} from "./values.js";
import { tuningFrom, notationFrom, Drums } from "./tuning.js";
import { NOTA_SLOTS, buildNotaPayload } from "../doc/notation.js";
import { mulberry32, keyedRandom } from "./stdlib.js";
import { chordLine } from "./chordline.js";
import { FM_MAX_OPERATORS, META_MAX_LAYERS, FM_WORD_OSC, FM_WORD_MOD, FM_WORD_FB, FmOp, volLow, volHigh, ZONE_VOL_MAX } from "../../core/engine/inst.js";
import { minifloatFromDouble } from "../../core/engine/minifloat.js";
import { encodeOplPatch, OPL_KIND_OPERATORS } from "../../core/engine/opl.js";
import { encodePsgPatch } from "../../core/engine/psg.js";
import { fmValidate } from "../doc/fmedit.js";
import { Phrase, Closure, truthy } from "./values.js";
import {
  FX_G, Music, union, emptyPhrase, shiftPhrase, mapCells, slicePhrase, onLane, underPhrase, COLUMNS, cellRecord,
  cellList, stepOf, mergeCells, fittedPart, vibratoRows, volRampRows,
} from "./phrase.js";
import { reversePhrase, stretchPhrase } from "./retime.js";
import { str, bool, int, num, oneOf, any, suggest, readOptions, oversampling, compMode } from "./options.js";
import { chainOf } from "./chain.js";
import { articulationOf } from "./articulation.js";
import { LETTERS, opOfLetter } from "../doc/articulations.js";
import { readIpaSyllable, xsampaToIpa, consonantId, vowelOf } from "./syllable.js";
import { FormantPatch, SEMIVOWELS, CONSONANTS, FORMANT_DEFAULT_REF } from "../../core/engine/formant.js";
import { readLyrics, timingByteOf } from "../doc/lyrics.js";
import { JIVA_SEED_MAX } from "../doc/jiva.js";
import { fitOffset, splitOffset, splitNote, OFFSET_EXT_MIN, OFFSET_EXT_MAX } from "../doc/pitchedit.js";
import { LYRIC_MAX_SYLLABLES, LYRIC_CONVERGE_MAX } from "../../core/format/lyric-section.js";

export const KEY_OFF = 0x0001;
export const NOTE_CUT = 0x0002;
export const NOTE_FADE = 0x0003;
const isSentinel = (w) => w === KEY_OFF || w === NOTE_CUT || w === NOTE_FADE;

const B36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** An effect letter → its opcode byte: a base-36 digit (0–9, A–Z) or a symbol
 *  (":" is $BA — the byte minus $80 is the character). */
export function opByte(op) {
  const s = asString(op, "an effect");
  if (s.length !== 1) throw fail(`"${s}" is not an effect: an effect is one character, like "S" or "G"`);
  const i = B36.indexOf(s.toUpperCase());
  if (i >= 0) return i;
  const c = s.charCodeAt(0);
  if (c >= 0x20 && c < 0x7f && 0x80 + c >= 0xa0) return 0x80 + c;
  throw fail(`"${s}" is not an effect`);
}
export function opName(b) {
  return b < 36 ? B36[b] : String.fromCharCode(b - 0x80);
}
/** The opcode byte of a cell's effect: an articulation of the program's is kept as
 *  itself until every one has its letter (Score.letterArticulations). */
export const opOfCell = (x) => (typeof x === "number" ? x : x.op);

// ── option schemas ──

const SONG = {
  title: str, composer: str, copyright: str, message: str,
  tuning: any, a4: num(1, 100000), tempo: int(25, 1048), speed: int(1, 127),
  bars: int(1, 100000), bar_rows: int(1, 64), beat_rows: int(1, 255), cue_bars: int(1, 64),
  format: int(2, 3), surround: oneOf({ stereo: 0, planar: 1, spatial: 2 }),
  global_volume: int(0, 255), mixing_volume: int(0, 255), seed: int(-2147483648, 4294967295),
  soundfont: str, retune: bool,
};
/** The single-cycle waveforms a `wave` instrument can be: the Sample Lab's
 *  paint presets, OPL's eight among them. */
export const WAVES = ["sine", "triangle", "saw", "square", "noise",
  "opl0", "opl1", "opl2", "opl3", "opl4", "opl5", "opl6", "opl7"];
const INSTRUMENT = {
  // the source — exactly one of these
  bank: int(0, 128), program: int(0, 127),         // a soundfont preset
  pack: str, slot: any,                            // an instrument of a .tsii pack
  wave: oneOf(Object.fromEntries(WAVES.map((w) => [w, w]))), length: int(2, 65535), // a waveform
  layers: any, fm: any,                            // a metainstrument
  opl: any, psg: any,                              // a chip of its own
  formant: any,                                    // a sung syllable
  lyrics: any,                                     // …or sung lyrics, one syllable a note
  // what it is called and how it plays
  name: str, retune: bool, layer_gain: num(-86, 24), min_fadeout: int(0, 4095), fadeout: int(0, 4095),
  nna: oneOf({ off: 0, cut: 1, continue: 2, fade: 3 }), keep_layers: any,
  envelope: any, sustain: any, strict: bool, percussion: bool, random_phase: bool,
  chain: any,                                      // its mixing chain
  notation: any,                                   // how its notes are written and shown
};
const LAYER = { inst: any, gain: num(-86, 24), detune: num(-9600, 9600), notes: any, vols: any, fixed: any };
const OPERATOR = { inst: any, level: num(-86, 24), ratio: num(1 / 256, 256), detune: num(-9600, 9600), notes: any, vols: any, fixed: any };
const FM = { operators: any, algorithm: str };

// The chip instruments, in the Instruments view's own words (its OPL and PSG
// tabs), snake_case: every field is the register value the tab edits.
const OPL_KINDS = { "2op": 0, "4op": 1, bass_drum: 2, snare: 3, tom: 4, cymbal: 5, hi_hat: 6 };
const OPL = {
  kind: oneOf(OPL_KINDS), connection: any, feedback: int(0, 7),
  deep_tremolo: bool, deep_vibrato: bool, note_select: bool, low_fnum: bool,
  partner_multiple: int(0, 15), partner_pitch: num(-9600, 9600), operators: any,
};
const OPL_OPERATOR = {
  multiple: int(0, 15), level: int(0, 63), attack: int(0, 15), decay: int(0, 15), sustain_level: int(0, 15),
  release: int(0, 15), sustain: bool, waveform: int(0, 7), tremolo: bool, vibrato: bool,
  key_scale_level: int(0, 3), key_scale_rate: bool,
};
/** A four-operator patch's connections, as the OPL tab lists them: an arrow is
 *  one operator modulating the next, a plus two heard side by side. */
const OPL_CHAINS = ["1>2>3>4", "1>2+3>4", "1+2>3>4", "1+2>3+4"];
/** The PSG's sixteen waveforms by name (or by number, 0…15). */
export const PSG_WAVES = ["dc", "pulse1", "pulse2", "pulse3", "pulse4", "pulse5", "pulse6", "pulse7",
  "saw", "triangle", "noise32767", "noise2047", "noise127", "saw4", "triangle4", "silence"];
const PSG = { mix: oneOf({ additive: false, multiplicative: true }), mute_a: bool, mute_b: bool, a: any, b: any };
const PSG_OSCILLATOR = {
  waveform: (v, what) => {
    if (typeof v === "string") {
      const w = PSG_WAVES.indexOf(v);
      if (w < 0) throw fail(`${what} is 0…15 or one of ${PSG_WAVES.map((x) => `"${x}"`).join(", ")}${suggest(v, PSG_WAVES)}`);
      return w;
    }
    return int(0, 15)(v, what);
  },
  multiple: int(0, 15), level: int(0, 63), attack: int(0, 15), decay: int(0, 15), sustain_level: int(0, 15),
  release: int(0, 15), sustain: bool, key_scale_level: int(0, 3), key_scale_rate: bool,
  reset: bool, invert: bool, tremolo: int(0, 2), vibrato: int(0, 2), advance: int(0, 255), pattern: int(0, 3),
};
/** An operator's or an oscillator's envelope when the program says nothing: a
 *  held tone at full level that speaks at once and lets go in about 0.6 s. */
const CHIP_ENVELOPE = { attack: 15, decay: 0, sustain_level: 0, release: 7, sustain: true };
// The formant instrument, in the Formant tab's words: the syllable as text
// (IPA or X-SAMPA), and every field of the tract block it sets, which a
// program may also give one by one — each overriding what the syllable says.
const FORMANT = {
  syl_ipa: str, syl_sampa: str, source: any,
  onset: any, coda: any, vowel: any, glide: any,
  front: int(0, 255), open: int(0, 255), round: int(0, 255), nasalised: bool, r_coloured: bool,
  secondary: oneOf({ none: 0, palatalised: 1, velarised: 2, pharyngealised: 2, glottalised: 3 }),
  coda_release: oneOf({ released: 0, unreleased: 1, velarised: 2, pharyngealised: 2, glottalised: 3 }),
  size_follows_pitch: num(0, 255 / 256), reference: any, consonant_length: num(0.25, 2 ** (127 / 64)),
  vowel_glide: num(0, 510),
};
/** The fields of `formant` that say the syllable: a lyric instrument's
 *  syllables are its lyrics', so it takes none of them. */
const FORMANT_SYLLABLE = ["syl_ipa", "syl_sampa", "onset", "coda", "vowel", "front", "open", "round",
  "nasalised", "r_coloured", "glide", "secondary", "coda_release"];
// A lyric instrument's lyrics, in the Lyrics tab's words.
const LYRICS = {
  ipa: any, sampa: any, towards_median: num(0, 1), consonant_lengths: any, syllable_lengths: any,
  seed: int(0, JIVA_SEED_MAX),
};
/** A consonant's or a syllable's length, as a scale of the base: what a
 *  timing byte holds (2^((b − 128) ÷ 64), b 0…255). */
const LYRIC_LENGTH = num(0.25, 2 ** (127 / 64));
const FORMANT_CONSONANT = { consonant: any, tilt: int(-128, 127), gain: num(-86, 24) };
/** The waveform a formant instrument is sung with when the program names none:
 *  the textbook glottal source. */
const FORMANT_SOURCE_WAVE = "saw";
const LANE = { inst: any, pan: int(0, 511), label: str, trim: num(0, 1000), jitter: int(0, 255), notation: any };

// The master block: snake_case spellings of the engine's mastering record.
const MASTER = {
  on: bool, trim_db: num(-48, 48), hp_on: bool, hp_freq: num(5, 1000),
  hp_slope: (v, what) => { if (v === 12) return 0; if (v === 24) return 1; throw fail(`${what} is 12 or 24 (dB per octave)`); },
  eq_on: bool, eq_oversampling: oversampling, eq: any, comp_on: bool, comp_mode: compMode,
  comp_detector: oneOf({ peak: 0, rms: 1 }), comp_thresh_db: num(-80, 0), comp_ratio: num(1, 100),
  comp_attack_ms: num(0, 1000), comp_release_ms: num(1, 5000), comp_knee_db: num(0, 48), comp_makeup_db: num(-48, 48),
  width_on: bool, width: num(0, 4), lim_on: bool, lim_true_peak: bool, lim_ceiling_db: num(-48, 0),
  lim_release_ms: num(1, 5000), out_gain_db: num(-48, 48),
};
const EQ_BAND = {
  on: bool, type: oneOf({ low_shelf: 0, peak: 1, high_shelf: 2 }), freq: num(10, 24000),
  gain_db: num(-48, 48), q: num(0.05, 30),
};
/** …and the two whose names in the record say it another way. */
const MASTER_FIELD = { eq_oversampling: "eqOver", comp_mode: "compFeedback" };
const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** dB → the decibel octet (TAUD_FILE_FORMAT.md §7.10): $9F is unity. */
export function dbOctet(db) {
  let best = 0, bd = Infinity;
  for (let o = 1; o < 256; o++) {
    const d = Math.abs(octetDb(o) - db);
    if (d < bd - 1e-9) { bd = d; best = o; }
  }
  return best;
}
function octetDb(o) {
  if (o >= 232) return 12.5 + (o - 232) * 0.5;
  if (o >= 208) return 6.25 + (o - 208) * 0.25;
  if (o >= 112) return -5.875 + (o - 112) * 0.125;
  if (o >= 88) return -11.75 + (o - 88) * 0.25;
  if (o >= 64) return -23.5 + (o - 64) * 0.5;
  if (o >= 2) return -85 + (o - 2);
  return -86;
}

// ── the score ──

export class Score {
  constructor({ log = () => {}, version = 1 } = {}) {
    this.version = version;
    this.song = null;
    this.tuning = null;
    this.instruments = [];
    this.lanes = [];
    this.articulations = [];
    this.sections = [];
    this.master = null;
    /** General MIDI's drums, whose names are pitches in any tuning. */
    this.drums = new Drums();
    /** Every notation the program has named, by what makes it one (Tuning.key). */
    this.notations = new Map();
    this.seed = 1;
    this.random = mulberry32(1);
    this.log = log;
    /** A preview's tap: {test() → is the write part of the call being
     *  previewed, lanes: Map lane → Map row → the fields it wrote}. */
    this.capture = null;
  }

  get rows() { return this.song.bars * this.song.barRows; }
  get wide() { return this.song.format === 3; }
  get volMax() { return this.wide ? 255 : 63; }

  reseed(n) { this.seed = n; this.random = mulberry32(n); }

  needSong(what) {
    if (!this.song) throw fail(`${what} needs the song first: start the file with song { … }`);
  }

  // ── notations ──
  // A note is written in its instrument's notation, else its lane's, else the
  // song's — the order the grids spell it in (TAUD_FILE_FORMAT.md §9.20). A
  // plain number is a step of the song's; a pitch of any other is a Pitch.

  /** The notation `v` says: an instrument's, a lane's (a note's there, on its
   *  own instrument), or one as a song's `tuning` gives it, the drums' too. */
  notationOf(v, what) {
    this.needSong(what);
    if (v === null) return this.tuning;
    if (v instanceof Handle && v.kind === "instrument") return v.instrument.notation ?? this.tuning;
    if (v instanceof Handle && v.kind === "lane") return this.notationAt(v.lane);
    const byValue = v instanceof Rec ? (this.notationRecs ??= new WeakMap()) : (this.notationNames ??= new Map());
    let t = byValue.get(v);
    if (t) return t;
    if (!(v instanceof Rec) && typeof v !== "string" && typeof v !== "number") {
      throw fail(`${what} is a notation: its name, its number, a record as the song's tuning takes, or an instrument or lane that has one — not ${typeName(v)}`);
    }
    t = notationFrom(v, v instanceof Rec ? v.m : null, this.drums);
    t.setFine(this.wide);
    if (this.notations.size === 0) this.notations.set(this.tuning.key, this.tuning);
    // one notation is one Tuning, however often it is written out
    t = this.notations.get(t.key) ?? t;
    this.notations.set(t.key, t);
    byValue.set(v, t);
    return t;
  }

  /** The notation notes on `lane` are written in, `inst` playing them. */
  notationAt(lane, inst = lane.instrument) {
    return inst.notation ?? lane.notation ?? this.tuning;
  }

  /** Step `s` of notation `t` as a program holds it. */
  pitchOf(t, s) { return t === this.tuning ? s : t.at(s); }

  /** A note name in notation `t` → the pitch. A drum's name is a drum in every
   *  notation: no notation has a degree called anything like it. (TML 1 knows
   *  no pitch but the song's.) */
  parsePitch(text, t = this.tuning) {
    if (this.version < 2) return t.parse(text);
    const name = String(text).trim();
    const key = this.drums.byName.get(name);
    if (key !== undefined) return this.drums.at(key);
    try {
      return this.pitchOf(t, t.parse(name));
    } catch (err) {
      const drum = t.drums ? "" : this.drums.suggest(name);
      if (drum) err.message += drum;
      throw err;
    }
  }

  /** The project's `nota` section: the custom notations it shows — the song's,
   *  then the instruments' and the lanes' as they are declared — each given
   *  its slot. Null when it needs none. */
  customNotations() {
    const shown = [this.tuning, ...this.instruments.map((i) => i.notation), ...this.lanes.map((l) => l.notation)];
    const custom = [...new Set(shown.filter((t) => t?.def))];
    if (custom.length > NOTA_SLOTS) throw fail(`a project holds ${NOTA_SLOTS} custom notations, and this song's lanes and instruments have ${custom.length}`);
    custom.forEach((t, k) => t.setSlot(k));
    return custom.length ? buildNotaPayload(custom.map((t) => t.rounded)) : null;
  }

  /** A lane's or an instrument's `notation` option (TML 2). */
  ownNotation(v, what) {
    if (this.version < 2) throw fail(`${what} is for tml 2`);
    return v === null ? null : this.notationOf(v, what);
  }

  // ── declarations ──

  declareSong(value) {
    if (this.song) throw fail("the song is declared once");
    const o = readOptions(value, SONG, "song");
    if (o.bars === undefined) throw fail("song needs bars: how many bars long it is");
    const barRows = o.bar_rows ?? 16;
    const cueBars = o.cue_bars ?? Math.max(1, Math.floor(64 / barRows));
    if (barRows * cueBars > 64) {
      throw fail(`a cue holds at most 64 rows: ${cueBars} bars of ${barRows} rows is ${barRows * cueBars} (lower cue_bars)`);
    }
    const surround = o.surround ?? 0;
    // TML 2 builds format 3, the only format the editor writes (its pitches
    // 65536-TET, its volumes a byte); TML 1 keeps the format 2 its programs
    // always built, unless the song is surround.
    const format = o.format ?? (this.version >= 2 || surround ? 3 : 2);
    const rec = value.m.get("tuning");
    this.tuning = tuningFrom(rec instanceof Rec ? null : (o.tuning ?? "12-TET"), rec instanceof Rec ? rec.m : null);
    this.tuning.setFine(format === 3);
    this.drums.setFine(format === 3);
    this.song = {
      title: o.title ?? "", composer: o.composer ?? "", copyright: o.copyright ?? "", message: o.message ?? "",
      a4: o.a4 ?? 440, tempo: o.tempo ?? 125, speed: o.speed ?? 6,
      bars: o.bars, barRows, beatRows: o.beat_rows ?? 4, cueBars,
      format, surround,
      globalVolume: o.global_volume ?? 128, mixingVolume: o.mixing_volume ?? 128,
      soundfont: o.soundfont ?? null, retune: o.retune ?? false,
    };
    this.reseed(o.seed ?? 1);
  }

  /** `index`: its place among the instruments (TML 2, where declarations are
   *  read in any order); TML 1 declares them in order, before the lanes. */
  declareInstrument(name, value, index = null) {
    this.needSong("an instrument");
    if (index === null && this.lanes.length) throw fail("declare every instrument before the first lane");
    if ((index ?? this.instruments.length) >= 255) throw fail("a song has at most 255 instruments");
    const what = `instrument ${name}`;
    const o = readOptions(value, INSTRUMENT, what);
    const has = (k) => o[k] !== undefined;
    const kinds = [
      (has("bank") || has("program")) && "sf2", has("pack") && "pack", has("wave") && "wave",
      has("layers") && "layers", has("fm") && "fm", has("opl") && "opl", has("psg") && "psg",
      (has("formant") || has("lyrics")) && "formant",
    ].filter(Boolean);
    if (has("lyrics") && kinds.length > 1) {
      throw fail(`${what}: lyrics are sung by a formant instrument, so its source is formant: { … } (or nothing: a saw), not ${kinds.filter((k) => k !== "formant").join(" or ")}`);
    }
    if (!kinds.length) {
      throw fail(`${what} needs a source: a soundfont preset (bank and program), an instrument from a pack (pack and slot), a waveform (wave), layers of other instruments (layers), an FM rack (fm), an OPL or PSG chip (opl, psg), a sung syllable (formant) or sung lyrics (lyrics)`);
    }
    if (kinds.length > 1) throw fail(`${what} has more than one source (${kinds.join(" and ")}); give it one`);
    const kind = kinds[0];
    const only = (key, kindsOk, says) => {
      if (has(key) && !kindsOk.includes(kind)) throw fail(`${what}: ${key} is for ${says}`);
    };
    only("slot", ["pack"], "an instrument from a pack");
    only("length", ["wave"], "a wave instrument");
    only("envelope", ["wave", "opl", "psg", "formant"], "a wave, OPL, PSG or formant instrument (a soundfont's or a pack's instruments carry their own)");
    only("sustain", ["wave", "opl", "psg", "formant"], "a wave, OPL, PSG or formant instrument with an envelope");
    only("keep_layers", ["sf2", "pack"], "a layered preset from a soundfont or a pack");
    only("layer_gain", ["sf2", "pack"], "a layered preset from a soundfont or a pack (a layers instrument gives each layer its own gain)");
    only("strict", ["layers"], "a layers instrument");
    only("percussion", ["layers", "fm", "opl", "psg", "formant"], "a layers, fm, OPL, PSG or formant instrument");
    only("random_phase", ["fm"], "an fm instrument");
    if (kind === "formant" && o.retune === true) throw fail(`${what}: a formant instrument sings at the note's own pitch, so there is nothing to retune`);
    const inst = {
      // provisional — the build gives each instrument its real slot (the same
      // one, for a song of soundfont presets alone)
      id: name, kind, slot: (index ?? this.instruments.length) + 1, name: o.name ?? null,
      retune: o.retune ?? (kind === "sf2" || kind === "layers"),
      layerGain: o.layer_gain ?? null, minFadeout: o.min_fadeout ?? null,
      fadeout: o.fadeout ?? null, nna: o.nna ?? null, keepLayers: null,
      strict: o.strict ?? false, percussion: o.percussion ?? false, randomPhase: o.random_phase ?? false,
      chain: has("chain") ? this.chainFor(o.chain, `${what}'s chain`) : null,
      // how its notes are written and shown: null follows the lane or the
      // song (a drum kit is then shown in drums); "follow" says so for good
      notation: null, follow: o.notation === "follow",
    };
    if (has("notation") && !(inst.follow && this.version >= 2)) inst.notation = this.ownNotation(o.notation, `${what}'s notation`);
    if (kind === "sf2") {
      if (!has("bank") || !has("program")) throw fail(`${what} needs bank and program: the soundfont preset it plays`);
      inst.bank = o.bank;
      inst.program = o.program;
    } else if (kind === "pack") {
      if (!has("slot")) throw fail(`${what} needs slot: the instrument's slot number in the pack, or its name there`);
      inst.pack = o.pack;
      if (typeof o.slot === "number") {
        asInt(o.slot, `${what}'s slot`);
        if (o.slot < 1 || o.slot > 1023) throw fail(`${what}'s slot is 1…1023 (or the instrument's name)`);
      } else asString(o.slot, `${what}'s slot`);
      inst.packSlot = o.slot;
    } else if (kind === "wave" || kind === "opl" || kind === "psg" || kind === "formant") {
      if (kind === "formant") {
        Object.assign(inst, this.formantOf(o.formant ?? new Rec(), `${what}'s formant`));
        if (has("lyrics")) {
          const said = has("formant") ? FORMANT_SYLLABLE.filter((k) => asRecord(o.formant, `${what}'s formant`).m.has(k)) : [];
          if (said.length) throw fail(`${what} sings its lyrics, a syllable a note, so its formant says no syllable of its own (${said.join(", ")})`);
          inst.lyrics = this.lyricsOf(o.lyrics, `${what}'s lyrics`);
        }
      } else if (kind === "wave") {
        inst.wave = o.wave;
        inst.length = o.length ?? 256;
      } else {
        if (kind === "opl") {
          // The partner's pitch beyond the unit rides in the `IPit` base group.
          const { block, partnerExt } = this.oplOf(o.opl, `${what}'s opl`);
          inst.block = block;
          inst.pitchBase = partnerExt ? [0, 0, partnerExt] : null;
        } else inst.block = this.psgOf(o.psg, `${what}'s psg`);
      }
      if (has("envelope")) inst.envelope = this.envelopeOf(o.envelope, o.sustain ?? null, what);
      else if (has("sustain")) throw fail(`${what}: sustain needs an envelope`);
    } else if (kind === "layers") {
      const list = asList(o.layers, `${what}'s layers`);
      if (!list.length) throw fail(`${what} has no layers`);
      inst.layers = list.map((l, i) => this.layerOf(l, `${what}'s layer ${i}`));
    } else {
      const fm = readOptions(o.fm, FM, `${what}'s fm`);
      if (fm.operators === undefined) throw fail(`${what}'s fm needs operators`);
      const ops = asList(fm.operators, `${what}'s operators`);
      if (!ops.length || ops.length > FM_MAX_OPERATORS) throw fail(`an FM rack has 1…${FM_MAX_OPERATORS} operators, not ${ops.length}`);
      inst.operators = ops.map((op, i) => this.operatorOf(op, `${what}'s operator ${i}`));
      inst.program = fm.algorithm === undefined ? null : fmAlgorithm(fm.algorithm, ops.length, what);
    }
    if (has("keep_layers")) {
      inst.keepLayers = asList(o.keep_layers, `${what}'s keep_layers`).map((x) => asInt(x, "a layer number"));
      if (!inst.keepLayers.length) throw fail(`${what} keeps no layers`);
    }
    inst.handle = new Handle("instrument", { name });
    inst.handle.instrument = inst;
    if (index === null) this.instruments.push(inst);
    else this.instruments[index] = inst;
    return inst.handle;
  }

  /** A pitch range → [low word, high word]: `'C3'..'C5'`, [low, high], or one
   *  pitch of a notation that is not the song's (a drum), alone. */
  noteRange(v, what) {
    if (v === undefined) return [0x0000, 0xffff];
    let lo, hi;
    if (v instanceof Range) { lo = v.from; hi = v.inclusive ? v.to : v.to - 1; }
    else if (v instanceof Pitch) { lo = v; hi = v; }
    else {
      const xs = asList(v, what);
      if (xs.length !== 2) throw fail(`${what} is a range of pitches, like 'C3'..'C5'`);
      lo = asPitch(xs[0], what); hi = asPitch(xs[1], what);
    }
    const words = [this.word(lo), this.word(hi)];
    if (words[1] < words[0]) throw fail(`${what} runs backwards`);
    return words;
  }

  /**
   * A volume range → its first and last volume, 0…255, as a layer or an
   * operator answers them in a song of either cell (inst.js volInRange). It is
   * written in the song's volume units: 0…255 in a format-3 song, and there
   * taken as it stands; 0…63 in a format-2 one, each a step of four. TML 1
   * settles each end on the step it falls in, as it always has — its bytes are
   * a promise.
   */
  volRange(v, what) {
    if (v === undefined) return [0, ZONE_VOL_MAX];
    let lo, hi;
    if (v instanceof Range) { lo = v.from; hi = v.inclusive ? v.to : v.to - 1; }
    else {
      const xs = asList(v, what);
      if (xs.length !== 2) throw fail(`${what} is a range of volumes, like 0..40`);
      lo = asInt(xs[0], what); hi = asInt(xs[1], what);
    }
    const max = this.volMax;
    if (lo < 0 || hi > max || hi < lo) throw fail(`${what} is a range within 0…${max}`);
    if (!this.wide) return [volLow(lo), volHigh(hi)];
    return this.version >= 2 ? [lo, hi] : [volLow(lo >> 2), volHigh(hi >> 2)];
  }

  layerOf(v, what) {
    const o = readOptions(v, LAYER, what);
    if (o.inst === undefined) throw fail(`${what} needs inst: the instrument it sounds`);
    const ref = instrumentOf(o.inst, `${what}'s inst`);
    const [pitchStart, pitchEnd] = this.noteRange(o.notes, `${what}'s notes`);
    const [volStart, volEnd] = this.volRange(o.vols, `${what}'s vols`);
    let fixed = null;
    if (o.fixed !== undefined) {
      if (o.detune !== undefined) throw fail(`${what}: a fixed-pitch layer has no detune`);
      fixed = this.word(asPitch(o.fixed, `${what}'s fixed pitch`));
    }
    // TML 2 keeps an instrument's pitches at 65536-TET (file format §9.18):
    // a value in 4096-TET units carrying sixteenths, which the build splits
    // into the record's field and its `IPit` extension. TML 1 rounds to the
    // unit, as it always has — its bytes are a promise.
    const cents = ((o.detune ?? 0) * 4096) / 1200;
    return {
      ref, gain: o.gain ?? 0, detune: this.version >= 2 ? fitOffset(cents) : Math.round(cents), fixed,
      pitchStart, pitchEnd, volStart, volEnd,
    };
  }

  operatorOf(v, what) {
    const o = readOptions(v, OPERATOR, what);
    if (o.inst === undefined) throw fail(`${what} needs inst: the instrument it reads (a wave, usually)`);
    const ref = instrumentOf(o.inst, `${what}'s inst`);
    const [pitchStart, pitchEnd] = this.noteRange(o.notes, `${what}'s notes`);
    const [volStart, volEnd] = this.volRange(o.vols, `${what}'s vols`);
    // a FIXED-frequency operator (the DX7's FIXED mode) plays one pitch
    // whatever the key, and the detune field holds that note
    if (o.fixed !== undefined) {
      if (o.ratio !== undefined || o.detune !== undefined) {
        throw fail(`${what}: a fixed-frequency operator has no ratio or detune`);
      }
      const fixed = this.word(asPitch(o.fixed, `${what}'s fixed pitch`));
      return { ref, level: o.level ?? 0, detune: fixed, fixed: true, pitchStart, pitchEnd, volStart, volEnd };
    }
    // the operator's frequency ratio is its detune field: +4096 is an octave.
    // TML 2 writes it to the sixteenth of a unit — ×3 within 0.002 cent — and
    // past ±8 octaves with the extension's octaves (§9.18); TML 1 rounds.
    if (this.version >= 2) {
      const value = 4096 * Math.log2(o.ratio ?? 1) + ((o.detune ?? 0) * 4096) / 1200;
      if (value < OFFSET_EXT_MIN || value > OFFSET_EXT_MAX) throw fail(`${what}'s ratio is out of range`);
      return { ref, level: o.level ?? 0, detune: fitOffset(value), fixed: false, pitchStart, pitchEnd, volStart, volEnd };
    }
    const units = Math.round(4096 * Math.log2(o.ratio ?? 1)) + Math.round(((o.detune ?? 0) * 4096) / 1200);
    if (units < -0x8000 || units > 0x7fff) throw fail(`${what}'s ratio is out of range`);
    return { ref, level: o.level ?? 0, detune: units, fixed: false, pitchStart, pitchEnd, volStart, volEnd };
  }

  /** An `opl` record → the 54-byte patch block (TAUD_FILE_FORMAT.md §7.8). */
  oplOf(v, what) {
    const o = readOptions(v, OPL, what);
    const kind = o.kind ?? 0;
    const name = Object.keys(OPL_KINDS)[kind];
    const drum = kind >= 3;                     // the one-operator rhythm voices
    const partnered = kind === 3 || kind === 5 || kind === 6;
    if (drum && o.connection !== undefined) throw fail(`${what}: a ${name} has one operator, so no connection`);
    if (drum && o.feedback !== undefined) throw fail(`${what}: a ${name} has no feedback (only a 2op, 4op or bass_drum does)`);
    if (!partnered && (o.partner_multiple !== undefined || o.partner_pitch !== undefined)) {
      throw fail(`${what}: only a snare, cymbal or hi_hat has a partner`);
    }
    if (kind === 3 && o.partner_pitch !== undefined) throw fail(`${what}: a snare reads its partner on its own channel, so it has no partner_pitch`);
    let cntA = 0, cntB = 0;
    if (o.connection !== undefined) {
      if (kind === 1) {
        const c = typeof o.connection === "number" ? asInt(o.connection, `${what}'s connection`)
          : OPL_CHAINS.indexOf(asString(o.connection, `${what}'s connection`).replace(/\s+/g, "").replace(/→|->/g, ">"));
        if (c < 0 || c > 3) throw fail(`${what}'s connection is one of ${OPL_CHAINS.map((x) => `"${x}"`).join(", ")} (or 0…3)`);
        cntA = c >> 1; cntB = c & 1;
      } else {
        cntA = oneOf({ fm: 0, additive: 1 })(o.connection, `${what}'s connection`);
      }
    }
    if (o.operators === undefined) throw fail(`${what} needs operators: a list of ${OPL_KIND_OPERATORS[kind]}`);
    const list = asList(o.operators, `${what}'s operators`);
    if (list.length !== OPL_KIND_OPERATORS[kind]) {
      throw fail(`a ${name} has ${OPL_KIND_OPERATORS[kind]} operator${OPL_KIND_OPERATORS[kind] === 1 ? "" : "s"}, not ${list.length}`);
    }
    const ops = list.map((op, i) => {
      const f = { ...CHIP_ENVELOPE, multiple: 1, ...readOptions(op, OPL_OPERATOR, `${what}'s operator ${i + 1}`) };
      return {
        am: f.tremolo ? 1 : 0, vib: f.vibrato ? 1 : 0, eg: f.sustain ? 1 : 0, ksr: f.key_scale_rate ? 1 : 0,
        mult: f.multiple, ksl: f.key_scale_level ?? 0, tl: f.level ?? 0,
        ar: f.attack, dr: f.decay, sl: f.sustain_level, rr: f.release, ws: f.waveform ?? 0,
      };
    });
    // the AdLib driver keeps the hi-hat's channel seven semitones above the cymbal's
    const pitch = o.partner_pitch ?? (kind === 5 ? 700 : kind === 6 ? -700 : 0);
    const partner = kind === 5 || kind === 6 ? (pitch * 4096) / 1200 : 0;
    // TML 2: to the sixteenth, the field and its extension byte (§9.18).
    const { field: partnerField, ext: partnerExt } = this.version >= 2 ? splitOffset(partner)
      : { field: Math.round(partner), ext: 0 };
    return { partnerExt, block: encodeOplPatch({
      kind, deepTremolo: o.deep_tremolo ?? false, deepVibrato: o.deep_vibrato ?? false,
      nts: o.note_select ?? false, lowFnum: o.low_fnum ?? false, feedback: o.feedback ?? 0, cntA, cntB,
      partnerMult: partnered ? (o.partner_multiple ?? 1) : 0,
      partnerDetune: partnerField,
      ops,
    }) };
  }

  /** A `psg` record → the 54-byte patch block (TAUD_FILE_FORMAT.md §7.9). An
   *  oscillator the program leaves out is muted (it still runs, silent). */
  psgOf(v, what) {
    const o = readOptions(v, PSG, what);
    if (o.a === undefined && o.b === undefined) throw fail(`${what} needs an oscillator: a, b or both`);
    const osc = ["a", "b"].map((k) => {
      const f = { ...CHIP_ENVELOPE, waveform: 4, multiple: 1, ...(o[k] === undefined ? {} : readOptions(o[k], PSG_OSCILLATOR, `${what}'s ${k}`)) };
      return {
        wave: f.waveform, ar: f.attack, dr: f.decay, sl: f.sustain_level, rr: f.release, mult: f.multiple,
        ksl: f.key_scale_level ?? 0, tl: f.level ?? 0, ksr: f.key_scale_rate ?? false, eg: f.sustain,
        reset: f.reset ?? false, invert: f.invert ?? false, tremolo: f.tremolo ?? 0, vibrato: f.vibrato ?? 0,
        advance: f.advance ?? 0, pattern: f.pattern ?? 0,
      };
    });
    return encodePsgPatch({
      multiply: o.mix ?? false, osc,
      muteA: o.mute_a ?? o.a === undefined, muteB: o.mute_b ?? o.b === undefined,
    });
  }

  /**
   * A `formant` record → {patch: the tract block's fields (a FormantPatch with
   * no pool pointers yet), formantSource: {wave} or {ref: an OPL or PSG
   * instrument}}. The syllable is read first, then every field given by name
   * over it.
   */
  formantOf(v, what) {
    const o = readOptions(v, FORMANT, what);
    if (o.syl_ipa !== undefined && o.syl_sampa !== undefined) throw fail(`${what}: give the syllable once, as syl_ipa or as syl_sampa`);
    const p = new FormantPatch();
    if (o.syl_ipa !== undefined || o.syl_sampa !== undefined) {
      const ipa = o.syl_ipa ?? xsampaToIpa(o.syl_sampa, `${what}'s syl_sampa`);
      const syl = readIpaSyllable(ipa, o.syl_ipa !== undefined ? `${what}'s syl_ipa` : `${what}'s syl_sampa ([${ipa}])`);
      syl.onset.forEach((id, k) => { p.slots[k].cons = id; });
      p.slots[2].cons = syl.coda;
      p.secondary = syl.secondary;
      p.codaArt = syl.release;
      p.semivowel = syl.glide;
      if (syl.vowel) Object.assign(p, syl.vowel);
      else p.refNote = 0;
      p.nasal = syl.nasal;
      p.rhotic = syl.rhotic;
    }
    const consonant = (c, w) => {
      if (c === null) return { cons: 0 };
      if (typeof c === "string") return { cons: consonantId(c, w) };
      if (typeof c === "number") {
        asInt(c, w);
        if (!CONSONANTS[c]) throw fail(`${w}: there is no consonant ${c} (the ids are TAUD_FILE_FORMAT.md §7.6's)`);
        return { cons: c };
      }
      const f = readOptions(c, FORMANT_CONSONANT, w);
      if (f.consonant === undefined) throw fail(`${w} needs consonant: the consonant it is`);
      const out = consonant(f.consonant, `${w}'s consonant`);
      if (f.tilt !== undefined) out.tilt = f.tilt;
      if (f.gain !== undefined) out.gain = f.gain === 0 ? 0 : dbOctet(f.gain); // 0 is unity here
      return out;
    };
    const setSlot = (k, c) => { p.slots[k].cons = c.cons; p.slots[k].tilt = c.tilt ?? 0; p.slots[k].gain = c.gain ?? 0; };
    if (o.onset !== undefined) {
      const list = o.onset === null ? [] : asList(o.onset, `${what}'s onset`);
      if (list.length > 2) throw fail(`${what}'s onset is at most two consonants, not ${list.length}`);
      for (let k = 0; k < 2; k++) setSlot(k, k < list.length ? consonant(list[k], `${what}'s onset ${k + 1}`) : { cons: 0 });
    }
    if (o.coda !== undefined) setSlot(2, consonant(o.coda, `${what}'s coda`));
    if (o.vowel !== undefined) {
      if (o.vowel === null) p.refNote = 0;
      else {
        if (p.refNote === 0) p.refNote = FORMANT_DEFAULT_REF;
        if (typeof o.vowel === "string") {
          const vw = vowelOf(o.vowel, `${what}'s vowel`);
          Object.assign(p, { front: vw.front, open: vw.open, round: vw.round });
          if (vw.nasal) p.nasal = true;
          if (vw.rhotic) p.rhotic = true;
        } else {
          const xs = asList(o.vowel, `${what}'s vowel`);
          if (xs.length !== 3) throw fail(`${what}'s vowel is a chart mark ("a"), [front, open, round] or none`);
          [p.front, p.open, p.round] = xs.map((x, k) => int(0, 255)(x, `${what}'s vowel ${["front", "open", "round"][k]}`));
        }
      }
    }
    for (const k of ["front", "open", "round"]) if (o[k] !== undefined) p[k] = o[k];
    if (o.nasalised !== undefined) p.nasal = o.nasalised;
    if (o.r_coloured !== undefined) p.rhotic = o.r_coloured;
    if (o.glide !== undefined) {
      const g = o.glide === null || o.glide === "none" ? 0 : SEMIVOWELS.findIndex((x) => x && x.ipa === o.glide);
      if (g < 0) throw fail(`${what}'s glide is "j", "ɥ", "ɰ", "w" or none`);
      p.semivowel = g;
    }
    if (o.secondary !== undefined) p.secondary = o.secondary;
    if (o.coda_release !== undefined) p.codaArt = o.coda_release;
    if (o.size_follows_pitch !== undefined) p.track = Math.round(o.size_follows_pitch * 256);
    if (o.consonant_length !== undefined) p.timing = Math.max(0, Math.min(255, Math.round(128 + 64 * Math.log2(o.consonant_length))));
    if (o.vowel_glide !== undefined) p.glide = Math.round(o.vowel_glide / 2);
    if (o.reference !== undefined) {
      if (p.refNote === 0) throw fail(`${what}: a syllable with no vowel has no reference note (its consonants are sized as at C3)`);
      const w = this.word(asPitch(o.reference, `${what}'s reference`));
      if (w < 0x20 || w > 0x7fff) throw fail(`${what}'s reference is a pitch up to the note word $7FFF`);
      p.refNote = w;
      // TML 2: a reference between two units keeps its sixteenths in the
      // `IPit` base group (§9.18); the block holds the unit.
      if (this.version >= 2 && !Number.isInteger(w)) {
        const { field, ext } = splitNote(w);
        p.refNote = field;
        p.refExt = ext;
      }
    }
    if (p.refNote === 0 && !p.slots.some((s) => s.cons !== 0)) throw fail(`${what} says nothing: it has no vowel and no consonant`);
    let formantSource;
    const src = o.source ?? FORMANT_SOURCE_WAVE;
    if (typeof src === "string") {
      if (!WAVES.includes(src)) throw fail(`${what}'s source is a waveform (${WAVES.map((x) => `"${x}"`).join(", ")}) or an OPL or PSG instrument${suggest(src, WAVES)}`);
      formantSource = { wave: src };
    } else {
      const ref = instrumentOf(src, `${what}'s source`);
      if (ref.kind !== "opl" && ref.kind !== "psg") throw fail(`${what}'s source is a waveform or an OPL or PSG instrument; ${ref.id} is not a chip`);
      formantSource = { ref };
    }
    return { patch: p, formantSource };
  }

  /**
   * `lyrics` → the Lyrics tab's editor state ({text, xsampa, converge,
   * overrides, sylOverrides}, lyric-section.js), which the build derives the
   * instrument's ILyr entry from as the tab does. A string is IPA, a list of
   * strings the syllables (or words, or lines) in order; a record says which
   * alphabet (`ipa` or `sampa`, either form) and how the consonants are timed.
   * Every syllable is read here, so a bad one stops the build by name.
   */
  lyricsOf(v, what) {
    const textOf = (x, w) => {
      if (typeof x === "string") return x;
      const xs = asList(x, w);
      return xs.map((s, k) => asString(s, `${w} ${k}`)).join(" ");
    };
    let text, xsampa = false, o = {};
    if (v instanceof Rec) {
      o = readOptions(v, LYRICS, what);
      if ((o.ipa === undefined) === (o.sampa === undefined)) throw fail(`${what} needs its text once: as ipa or as sampa`);
      xsampa = o.sampa !== undefined;
      text = textOf(xsampa ? o.sampa : o.ipa, `${what}'s ${xsampa ? "sampa" : "ipa"}`);
    } else {
      if (typeof v !== "string" && !Array.isArray(v)) throw fail(`${what} is the lyrics: a string of syllables in the IPA, a list of them, or a record ({ ipa: …, sampa: …, … })`);
      text = textOf(v, what);
    }
    const seed = o.seed ?? 0;
    const { syllables, errors } = readLyrics(text, xsampa, seed);
    if (errors.length) {
      const e = errors[0];
      throw fail(`${what}: syllable ${e.index} ("${e.text}") — ${e.message}`);
    }
    if (!syllables.length) throw fail(`${what} has no syllables`);
    if (syllables.length > LYRIC_MAX_SYLLABLES) throw fail(`${what}: at most ${LYRIC_MAX_SYLLABLES} syllables, not ${syllables.length}`);
    const overrides = [];
    if (o.consonant_lengths !== undefined) {
      const w = `${what}'s consonant_lengths`;
      const used = new Set(syllables.flatMap(({ syl }) => [...syl.onset, syl.coda]).filter((c) => c !== 0));
      const seen = new Map();
      for (const [k, x] of asRecord(o.consonant_lengths, w).m) {
        const ipa = xsampa ? xsampaToIpa(k, `${w}'s "${k}"`) : k;
        const cons = consonantId(ipa, `${w}'s "${k}"`);
        if (seen.has(cons)) throw fail(`${w}: "${seen.get(cons)}" and "${k}" are one consonant`);
        seen.set(cons, k);
        if (!used.has(cons)) throw fail(`${w}: no syllable of the lyrics says [${ipa}]`);
        overrides.push({ cons, timing: timingByteOf(LYRIC_LENGTH(x, `${w}'s "${k}"`)) });
      }
      overrides.sort((a, b) => a.cons - b.cons);
    }
    const sylOverrides = [];
    if (o.syllable_lengths !== undefined) {
      const w = `${what}'s syllable_lengths`;
      const seen = new Set();
      asList(o.syllable_lengths, w).forEach((pair, k) => {
        const xs = asList(pair, `${w} ${k}`);
        if (xs.length !== 2) throw fail(`${w} is a list of [syllable, length] pairs`);
        const index = asInt(xs[0], `${w} ${k}'s syllable`);
        if (index < 0 || index >= syllables.length) throw fail(`${w}: there is no syllable ${index} (the lyrics have ${syllables.length}, from 0)`);
        if (seen.has(index)) throw fail(`${w} gives syllable ${index} twice`);
        seen.add(index);
        sylOverrides.push({ index, timing: timingByteOf(LYRIC_LENGTH(xs[1], `${w} ${k}'s length`)) });
      });
      sylOverrides.sort((a, b) => a.index - b.index);
    }
    return {
      text, xsampa, converge: Math.round((o.towards_median ?? 0) * LYRIC_CONVERGE_MAX),
      overrides, sylOverrides, seed,
    };
  }

  /** `chain NAME { … }`: a mixing chain instruments can name. */
  declareChain(name, value) {
    this.needSong("a chain");
    const c = chainOf(value, `chain ${name}`, name);
    c.id = name;
    c.handle = new Handle("chain", { name, label: c.name });
    c.handle.chain = c;
    return c.handle;
  }

  /** An instrument's `chain`: a declared chain, or a record of its own. */
  chainFor(v, what) {
    if (v instanceof Handle && v.kind === "chain") return v.chain;
    if (v instanceof Rec) return { ...chainOf(v, what, null), id: null };
    throw fail(`${what} is a chain (declared with chain NAME { … }) or a record of the pieces it holds, not ${typeName(v)}`);
  }

  /** `articulation NAME { … }`: an effect command of the program's own (TML 2).
   *  Notes name it as they name an effect; its letter is the grid's. */
  declareArticulation(name, value, index) {
    const what = `articulation ${name}`;
    this.needSong("an articulation");
    if (this.version < 2) throw fail(`${what}: articulations are for tml 2`);
    if (index >= LETTERS.length) throw fail(`a project has at most ${LETTERS.length} articulations, a to z`);
    const e = { id: name, index, op: null, ...articulationOf(value, what, this, name) };
    const rival = e.letter !== null && this.articulations.find((x) => x?.letter === e.letter);
    if (rival) throw fail(`${what}: the letter "${e.letter}" is articulation ${rival.id}'s`);
    e.handle = new Handle("articulation", { name, label: e.fx.name });
    e.handle.articulation = e;
    this.articulations[index] = e;
    return e.handle;
  }

  /** Give every articulation its letter: the one it asks for, else the first that
   *  is free, in the order they are written. */
  letterArticulations() {
    const all = this.articulations.filter(Boolean), by = new Map(all.filter((e) => e.letter !== null).map((e) => [e.letter, e]));
    for (const e of all) if (e.letter === null) by.set(LETTERS.find((l) => !by.has(l)), e);
    for (const [letter, e] of by) {
      e.op = opOfLetter(letter);
      e.fx.symbol = letter;
    }
    return by;
  }

  /** An effect as a program names one → what a cell keeps: an opcode byte, or an
   *  articulation. A small letter is the note effect's, as it always was — so one
   *  that an articulation has here is asked about, not guessed at. */
  effect(op) {
    if (op instanceof Handle && op.kind === "articulation") return op.articulation;
    if (typeof op === "string" && /^[a-z]$/.test(op) && this.articulations.length > 0) {
      const e = this.letterArticulations().get(op);
      if (e) throw fail(`"${op}" could be the note effect "${op.toUpperCase()}" or articulation ${e.id}, whose letter it is: write "${op.toUpperCase()}" for the one, ${e.id} (no quotes) for the other`);
    }
    return opByte(op);
  }

  /** [[seconds, volume], …] → envelope nodes (each node's offset is the
   *  time to the next; the last holds), plus the sustain word. The volumes are
   *  the song's: 0…63 in a format-2 song, 0…255 in a format-3 one, whose
   *  envelopes are 8-bit (file format §7.2, byte 14 bit 6). */
  envelopeOf(v, sustain, what) {
    const max = this.volMax;
    const pts = asList(v, `${what}'s envelope`).map((p, i) => {
      const xy = asList(p, `point ${i} of ${what}'s envelope`);
      if (xy.length !== 2) throw fail(`point ${i} of ${what}'s envelope is [seconds, volume]`);
      return [asNumber(xy[0], "a point's time"), asNumber(xy[1], "a point's volume")];
    });
    if (!pts.length || pts.length > 25) throw fail(`${what}'s envelope has 1…25 points, not ${pts.length}`);
    const nodes = pts.map(([t, val], i) => {
      if (val < 0 || val > max) throw fail(`${what}'s envelope volumes are 0…${max}`);
      const dt = i + 1 < pts.length ? pts[i + 1][0] - t : 0;
      if (dt < 0) throw fail(`${what}'s envelope goes back in time at point ${i + 1}`);
      if (dt > 15.75) throw fail(`${what}'s envelope: the points are at most 15.75 s apart`);
      return { value: Math.round(val), offset: dt > 0 ? Math.max(1, minifloatFromDouble(dt)) : 0 };
    });
    let susWord = 0;
    if (sustain !== null) {
      let a, b;
      if (sustain instanceof Range) { a = sustain.from; b = sustain.inclusive ? sustain.to : sustain.to - 1; }
      else { a = b = asInt(sustain, `${what}'s sustain`); }
      if (a < 0 || b >= nodes.length || b < a) throw fail(`${what}'s sustain names points 0…${nodes.length - 1}`);
      susWord = (a << 8) | 0x20 | b;
    }
    return { nodes, susWord, eightBit: max === 255 };
  }

  declareLane(name, value, index = null) {
    this.needSong("a lane");
    const at = index ?? this.lanes.length;
    if (at >= 64) throw fail("a song has at most 64 lanes");
    const o = readOptions(value, LANE, `lane ${name}`);
    const inst = instrumentOf(o.inst, `lane ${name}'s inst`);
    const lane = {
      id: name, index: at, instrument: inst,
      pan: o.pan ?? null, label: o.label ?? name, trim: o.trim ?? 1, jitter: o.jitter ?? 0,
      notation: o.notation === undefined ? null : this.ownNotation(o.notation, `lane ${name}'s notation`),
      ev: new Map(),
    };
    lane.handle = new Handle("lane", { name, label: lane.label, index: lane.index, inst: inst.handle, trim: lane.trim });
    lane.handle.lane = lane;
    this.lanes[at] = lane;
    return lane.handle;
  }

  declareMaster(value) {
    if (this.master) throw fail("the master is declared once");
    const o = readOptions(value, MASTER, "master");
    const m = { on: true };
    for (const [k, v] of Object.entries(o)) {
      if (k === "eq") continue;
      m[MASTER_FIELD[k] ?? camel(k)] = v;
    }
    if (o.eq !== undefined) {
      const bands = asList(o.eq, "master's eq");
      if (bands.length > 4) throw fail("the master's eq has four bands");
      m.eq = bands.map((b, i) => {
        const bo = readOptions(b, EQ_BAND, `eq band ${i + 1}`);
        const out = {};
        for (const [k, v] of Object.entries(bo)) out[camel(k)] = v;
        return out;
      });
    }
    this.master = m;
  }

  declareSection(name, range) {
    this.needSong("a section");
    const label = asString(name, "a section's name");
    if (!(range instanceof Range) || range.step !== 1) throw fail(`section "${label}" spans a range of bars, like 9..16`);
    const from = range.from, to = range.inclusive ? range.to : range.to - 1;
    if (from < 1 || to > this.song.bars || to < from) {
      throw fail(`section "${label}" covers bars ${from}–${to}; the song has bars 1–${this.song.bars}`);
    }
    this.sections.push({ name: label, from, to });
  }

  sectionOfCue(c) {
    const bar = c * this.song.cueBars + 1;
    return this.sections.find((s) => bar >= s.from && bar <= s.to)?.name ?? null;
  }

  // ── cells ──

  put(lane, row, f) {
    if (row < 0 || row >= this.rows || !Number.isInteger(row)) {
      throw fail(`row ${row} is outside the song (rows 0–${this.rows - 1}: ${this.song.bars} bars of ${this.song.barRows})`);
    }
    const c = lane.ev.get(row) ?? {};
    for (const [k, v] of Object.entries(f)) {
      if (v === undefined || v === null) continue;
      if (k === "note" && isSentinel(c.note) && v >= 0x20) continue;
      if (c[k] !== undefined && c[k] !== v) throw this.clash(lane, row, k, c[k], v);
    }
    for (const [k, v] of Object.entries(f)) {
      if (v === undefined || v === null) continue;
      if (k === "note" && isSentinel(c.note) && v >= 0x20) { c.note = v; continue; }
      c[k] = v;
    }
    lane.ev.set(row, c);
    if (this.capture?.test()) {
      let rows = this.capture.lanes.get(lane);
      if (!rows) this.capture.lanes.set(lane, (rows = new Map()));
      const cc = rows.get(row) ?? {};
      for (const [k, v] of Object.entries(f)) {
        if (v === undefined || v === null) continue;
        if (k === "note" && cc.note !== undefined && isSentinel(v)) continue;
        cc[k] = v;
      }
      rows.set(row, cc);
    }
  }

  clash(lane, row, k, a, b) {
    const where = `lane ${lane.id}, bar ${Math.floor(row / this.song.barRows) + 1} row ${row % this.song.barRows}`;
    if (k === "volume") {
      return fail(`lane ${lane.id}, bar ${Math.floor(row / this.song.barRows) + 1} row ${row % this.song.barRows}: a volume (${a}) and a volume-column command on one row — the volume column holds one or the other`);
    }
    const word = {
      note: "notes", inst: "instruments", vol: "volumes", volRaw: "volume-column commands", volSel: "volume-column commands",
      fx: "effects", arg: "effect arguments", fx2: "second effects", arg2: "second-effect arguments",
      panRaw: "panning-column commands", az: "positions", el: "positions",
    }[k] ?? k;
    const fmt = (x) => {
      if (k === "inst") return x.id;
      if (k === "note") {
        if (x instanceof Pitch) return x.tuning.nameOf(x.step);
        if (x === KEY_OFF) return "key-off";
        if (x === NOTE_CUT) return "note cut";
        if (x === NOTE_FADE) return "note fade";
        return this.tuning.nameOfWord(x) ?? `$${x.toString(16).toUpperCase()}`;
      }
      if (k === "fx" || k === "fx2") return typeof x === "number" ? opName(x) : x.id;
      if (k === "arg" || k === "arg2") return `$${x.toString(16).toUpperCase().padStart(4, "0")}`;
      return String(x);
    };
    return fail(`${where}: two different ${word} on one row (${fmt(a)} and ${fmt(b)})`);
  }

  has(lane, row) { return lane.ev.has(row); }
  cellAt(lane, row) { return lane.ev.get(row); }

  /** A pitch → its note, exactly on its notation's grid. */
  word(p) { return p instanceof Pitch ? p.tuning.word(p.step) : this.tuning.word(p); }

  /** A pitch as the cell fields that hold it: the note, and — for a pitch of
   *  another notation than the song's — the pitch it was written as (`of`). */
  noteFields(p) { return { note: this.word(p), of: p instanceof Pitch ? p : undefined }; }

  hit(lane, row, step, vol, fx = null, arg = 0, inst = null, pos = null) {
    this.put(lane, row, {
      ...this.noteFields(step), inst: inst ?? lane.instrument, vol: vol ?? undefined,
      fx: fx === null ? undefined : fx, arg: fx === null ? undefined : arg,
    });
    if (pos) this.put(lane, row, { az: pos.az, el: pos.el });
  }

  keyOff(lane, row, word = KEY_OFF) {
    const c = this.cellAt(lane, row);
    if (c?.note !== undefined) return; // never over a note something else put there
    this.put(lane, row, { note: word });
  }

  glide(lane, row, step, speed) {
    this.put(lane, row, { ...this.noteFields(step), fx: opByte("G"), arg: speed });
  }

  glideSpeed(from, to, rows) {
    const units = Math.abs(this.word(to) - this.word(from));
    return Math.max(1, Math.ceil(units / (rows * (this.song.speed - 1))));
  }

  /** Vibrato on rows [from, to): the first row states speed and depth, the rest
   *  recall it; rows that already carry an effect are stepped round (and the
   *  next free one restates), and a key-off ends it. */
  vibrato(lane, from, to, speed, depth) {
    vibratoRows((r) => this.cellAt(lane, r), from, to, speed, depth, (r, f) => this.put(lane, r, f));
  }

  /** vol_ramp over rows [r0, r1), from volume `from` to `to` (both in the
   *  lane's own units already). */
  volRamp(lane, r0, r1, from, to) {
    volRampRows((r) => this.cellAt(lane, r), r0, Math.min(r1, this.rows), r1, from, to, this.wide, (r, f) => this.put(lane, r, f));
  }

  /** A TML 2 song (resolve(): Map lane → Map row → cell) into the lanes, row
   *  by row in time order — the order the build reads them in — keeping what
   *  a preview captured. */
  fill(cells) {
    for (const lane of this.lanes) {
      const rows = cells.get(lane);
      if (!rows) continue;
      for (const r of [...rows.keys()].sort((a, b) => a - b)) {
        const { cap, ...fields } = rows.get(r);
        lane.ev.set(r, fields);
        if (cap && this.capture) {
          let got = this.capture.lanes.get(lane);
          if (!got) this.capture.lanes.set(lane, (got = new Map()));
          const cc = {};
          for (const k in cap) if (fields[k] !== undefined) cc[k] = fields[k];
          if (cc.note === undefined && cap.$note !== undefined) cc.note = cap.$note;
          if (Object.keys(cc).length) got.set(r, cc);
        }
      }
    }
  }
}

/**
 * What a TML 2 builtin writes into, in place of the score: the same calls
 * (put, hit, keyOff, glide…), collected into a new Phrase. Its vibratos and
 * ramps are fitted parts, placed once the whole song is known.
 */
export class PhraseWriter {
  constructor(score, interp) {
    this.score = score;
    this.interp = interp;
    this.cells = new Map();
    this.soft = [];
    this.cap = score.capture?.test() ?? false;
  }

  get song() { return this.score.song; }
  get tuning() { return this.score.tuning; }
  get rows() { return this.score.rows; }
  get wide() { return this.score.wide; }
  get volMax() { return this.score.volMax; }

  put(lane, row, f) {
    if (row < 0 || row >= this.rows || !Number.isInteger(row)) {
      throw fail(`row ${row} is outside the song (rows 0–${this.rows - 1}: ${this.song.bars} bars of ${this.song.barRows})`);
    }
    let rows = this.cells.get(lane);
    if (!rows) this.cells.set(lane, (rows = new Map()));
    const cell = {};
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== null) cell[k] = v;
    if (this.cap) {
      cell.cap = {};
      for (const k in cell) if (k !== "cap") cell.cap[k] = true;
    }
    const old = rows.get(row);
    rows.set(row, old ? mergeCells(this.score, lane, row, old, cell) : cell);
  }

  has(lane, row) { return this.cells.get(lane)?.has(row) ?? false; }
  cellAt(lane, row) { return this.cells.get(lane)?.get(row); }

  /** Where a fitted part came from, for its errors. */
  where() {
    return { pos: this.interp?.stack.at(-1)?.pos ?? null, trace: this.interp?.trace() ?? null };
  }

  vibrato(lane, from, to, speed, depth) {
    this.soft.push(fittedPart({ type: "vibrato", lane, from, to, speed, depth }, { cap: this.cap, ...this.where() }));
  }

  volRamp(lane, r0, r1, from, to) {
    const end = Math.min(r1, this.rows);
    this.soft.push(fittedPart({ type: "ramp", lane, r0, r1, end, v0: from, v1: to, wide: this.wide }, { cap: this.cap, ...this.where() }));
  }

  phrase(from, to) { return new Phrase(this.cells, this.soft, from, to); }
}
for (const m of ["hit", "keyOff", "glide", "glideSpeed", "word", "noteFields", "clash"]) PhraseWriter.prototype[m] = Score.prototype[m];

/**
 * An FM algorithm in the FM editor's own notation → its RPN words (§7.7).
 * `0` is operator 0 free-running; `0[1]` is operator 0 phase-modulated by 1
 * (so `0[1[2]]` is a chain); `1'` is what operator 1 put out one sample ago (a
 * feedback tap, so `0[0']` is self-feedback); `a + b` mixes, `a * b`
 * ring-modulates, `-a` inverts, and parentheses group.
 */
export function fmAlgorithm(text, opCount, what = "the algorithm") {
  const src = String(text);
  let i = 0;
  const words = [];
  const err = (msg) => fail(`${what}: ${msg} at character ${i + 1} of "${src}"`);
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const peek = () => { ws(); return src[i]; };
  const sum = () => {
    prod();
    for (;;) {
      const c = peek();
      if (c === "+") { i++; prod(); words.push(FmOp.ADD); }
      else if (c === "-" || c === "\u2212") { i++; prod(); words.push(FmOp.NEG, FmOp.ADD); }
      else return;
    }
  };
  const prod = () => {
    unary();
    for (;;) {
      const c = peek();
      if (c === "*" || c === "\u00d7") { i++; unary(); words.push(FmOp.MUL); }
      else return;
    }
  };
  const unary = () => {
    const c = peek();
    if (c === "-" || c === "\u2212") { i++; unary(); words.push(FmOp.NEG); return; }
    atom();
  };
  const atom = () => {
    const c = peek();
    if (c === "(") {
      i++;
      sum();
      if (peek() !== ")") throw err("expected )");
      i++;
      return;
    }
    const m = /^\d+/.exec(src.slice(i));
    if (!m) throw err(c === undefined ? "the algorithm ends too soon" : `expected an operator number, found "${c}"`);
    i += m[0].length;
    const k = Number(m[0]);
    if (k >= opCount) throw err(`there is no operator ${k} (the rack has ${opCount})`);
    if (src[i] === "'" || src[i] === "\u2032") {
      i++;
      if (peek() === "[") throw err("a feedback tap cannot be modulated");
      words.push(FM_WORD_FB | k);
      return;
    }
    if (peek() === "[") {
      i++;
      sum();
      if (peek() !== "]") throw err("expected ]");
      i++;
      words.push(FM_WORD_MOD | k);
      return;
    }
    words.push(FM_WORD_OSC | k);
  };
  sum();
  if (peek() !== undefined) throw err(`unexpected "${src[i]}"`);
  const v = fmValidate(words, opCount);
  if (!v.ok) {
    throw fail(`${what} does not make a playable rack (${v.error === "budget" ? "too long for the record: fewer operators or a shorter algorithm" : v.error})`);
  }
  return words;
}

function instrumentOf(v, what) {
  if (v instanceof Handle && v.kind === "instrument") return v.instrument;
  throw fail(`${what} must be an instrument, not ${typeName(v)}`);
}
function laneOf(v, what = "the lane") {
  if (v instanceof Handle && v.kind === "lane") return v.lane;
  throw fail(`${what} must be a lane, not ${typeName(v)}`);
}
const MELODY_TOKEN = /^(~?)([^:@~]+):(\d+)(?:@(\d+))?([v>]*)$/;

// ── the music builtins ──

/**
 * The music builtins of a TML version. In TML 1 they write into `score` as
 * they run; in TML 2 each writes into a PhraseWriter of its own and returns
 * the music it made (and the phrase builtins combine and transform music).
 * `base` is the general library (stdlib.js), which TML 2's filter and slice
 * extend to phrases.
 */
export function musicBuiltins(score, { version = 1, base = null } = {}) {
  const v2 = version >= 2;
  const begin = (interp) => (v2 ? new PhraseWriter(score, interp) : score);
  /** A writer builtin's result: in TML 2 the music it made, spanning [from, to). */
  const end = (w, from, to, ret = null) => (v2 ? w.phrase(from, to) : ret);
  const T = () => { score.needSong("a pitch"); return score.tuning; };
  const S = () => { score.needSong("this"); return score.song; };
  const row = (v, what = "the row") => {
    asInt(v, what);
    if (v < 0 || v >= score.rows) throw fail(`${what} ${v} is outside the song (rows 0–${score.rows - 1})`);
    return v;
  };
  const pitch = (v, what = "the pitch") => asPitch(v, what);
  /** The notation a builtin's `notation` argument asks for (none: the song's). */
  const notation = (v) => score.notationOf(v, "notation");
  /** …for something only a scale has. */
  const scaleOf = (v, what) => {
    const t = notation(v);
    if (t.drums) throw fail(`${what}: ${t.name} has drums, not degrees`);
    return t;
  };
  const vol = (v, what = "the volume") => {
    if (v === null) return null;
    asNumber(v, what);
    if (v < 0 || v > score.volMax) throw fail(`${what} is 0…${score.volMax} in a format-${S().format} song, not ${v}`);
    return v;
  };
  const arg16 = (v, what = "the effect argument") => {
    asInt(v, what);
    if (v < 0 || v > 0xffff) throw fail(`${what} is $0000…$FFFF, not ${v}`);
    return v;
  };
  const wideOnly = (what) => { if (!score.wide) throw fail(`${what} needs a format-3 song`); };
  const callTml = (interp, f, args) => interp.call(f, args, null, null);

  const melody = (interp, laneV, start, text, v, vib, glideRows, transpose, ring, map) => {
    const lane = laneOf(laneV);
    let r = row(start, "the melody's start");
    const src = asString(text, "the melody");
    const t = score.notationAt(lane);
    const vibs = vib === null ? [0x7d, 0x14] : asList(vib, "vib").map((x) => asInt(x, "a vibrato value"));
    if (vibs.length !== 2) throw fail("vib is [speed, depth]");
    if (vibs.some((x) => x < 0 || x > 255)) throw fail("vib's speed and depth are 0…255, as vibrato's are");
    const gRows = asInt(glideRows, "glide_rows");
    if (gRows < 1) throw fail("glide_rows is at least 1");
    asInt(transpose, "transpose");
    if (map !== null) asFunction(map, "map");
    vol(v, "the melody's volume");
    const w = begin(interp);
    let prev = null;
    const ends = [];
    const startRow = r;
    for (const tok of src.trim().split(/\s+/)) {
      if (!tok) continue;
      if (tok === "|") {
        if ((r - startRow) % score.song.barRows !== 0) {
          throw fail(`the bar line "|" falls ${r - startRow} rows into a melody that started on bar ${Math.floor(startRow / score.song.barRows) + 1} row ${startRow % score.song.barRows}: the notes before it do not fill whole bars`);
        }
        continue;
      }
      const m = MELODY_TOKEN.exec(tok);
      if (!m) throw fail(`"${tok}" is not a melody token: write NAME:ROWS (D5:2), ~NAME:ROWS to glide, r:ROWS to rest, and @VOL, v (vibrato) or > (tie) after it`);
      const [, tilde, name, lenS, volS, flags] = m;
      const len = Number(lenS);
      if (len < 1) throw fail(`"${tok}" lasts no rows`);
      if (name === "r") {
        if (prev && !prev.tie && !ring) w.keyOff(lane, r);
        prev = null;
        r += len;
        continue;
      }
      const step = exceptDrums(score.parsePitch(name, t), (p) => {
        const q = movePitch(p, transpose);
        return map === null ? q : pitch(callTml(interp, map, [q]), "what map returns");
      });
      const nv = volS ? vol(Number(volS), `the volume in "${tok}"`) : v;
      if (tilde && prev) {
        w.glide(lane, r, step, w.glideSpeed(prev.step, step, gRows));
        if (volS) w.put(lane, r, { vol: nv });
      } else {
        w.hit(lane, r, step, nv);
      }
      if (flags.includes("v") && len >= 4) ends.push([r + 2, r + len]);
      prev = { step, tie: flags.includes(">") };
      r += len;
    }
    // the last note is let go where the line ends — unless the song does
    if (prev && !prev.tie && !ring && r < score.rows) w.keyOff(lane, r);
    for (const [a, b] of ends) w.vibrato(lane, a, Math.min(b, score.rows), vibs[0], vibs[1]);
    return end(w, startRow, r, r);
  };

  /**
   * The notes of `chord` that move least from `prev` (one pitch per lane):
   * every pitch inside lo…hi, ascending, covering as many of the chord's pitch
   * classes as there are notes, the root among them when need_root. Ties go to
   * the lower spelling. A brute-force search — the spaces are tiny.
   */
  /** A chord record → its root degree, its intervals and what to call it. */
  const chordOf = (v, what) => {
    const chord = asRecord(v, what);
    if (!chord.m.has("root") || !chord.m.has("ivs")) throw fail(`${what} must be a chord: a record with root (a degree) and ivs (its intervals in steps)`);
    const root = asInt(chord.m.get("root"), `${what}'s root`);
    const ivs = asList(chord.m.get("ivs"), `${what}'s ivs`).map((x) => asInt(x, "an interval"));
    if (!ivs.length) throw fail(`${what} has no intervals`);
    return { root, ivs, label: chord.m.has("name") ? String(chord.m.get("name")) : what };
  };

  const nearestChord = (interp, prevV, chordV, loV, hiV, nV, needRoot) => {
    // in the notation its pitches are of
    const { tuning, steps: [lo, hi, ...prev], give } = oneNotation([
      [loV, "the lowest pitch"], [hiV, "the highest pitch"],
      ...asList(prevV, "the chord to move from").map((x) => [pitch(x, "a pitch of the chord to move from"), "a pitch of the chord to move from"]),
    ]);
    const t = tuning ?? T();
    if (t.drums) throw fail("nearest_chord() makes chords of pitches, not of drums");
    const { root, ivs, label } = chordOf(chordV, "the chord");
    const n = nV === null ? prev.length : asInt(nV, "n");
    if (n < 1 || n > prev.length) throw fail(`n is 1…${prev.length} (how many notes the chord to move from has)`);
    const P = t.n;
    const pc = (s) => ((s % P) + P) % P;
    const classes = ivs.map((iv) => pc(root + iv));
    const cand = [];
    for (let s = lo; s <= hi; s++) if (classes.includes(pc(s))) cand.push(s);
    let best = null;
    const pick = [];
    const rec = (i, minS) => {
      if (--interp.steps < 0) interp.tick(null);
      if (i === n) {
        const got = new Set(pick.map(pc));
        if (got.size < Math.min(n, classes.length)) return;
        if (truthyFlag(needRoot) && !got.has(pc(root))) return;
        let cost = 0;
        for (let k = 0; k < n; k++) cost += Math.abs(pick[k] - prev[k]);
        if (best === null || cost < best.cost) best = { cost, v: pick.slice() };
        return;
      }
      for (const s of cand) {
        if (s <= minS) continue;
        pick.push(s); rec(i + 1, s); pick.pop();
      }
    };
    rec(0, -Infinity);
    if (!best) throw fail(`no spelling of ${label} with ${n} notes fits ${t.nameOf(lo)}…${t.nameOf(hi)}`);
    return best.v.map(give);
  };

  /** `p` moved `n` steps, and `p` mirrored about `axis`, each in its own
   *  notation. A drum stays as it is. */
  const moved = (p, n) => exceptDrums(p, (q) => movePitch(q, n));
  const mirrored = (p, axis) => exceptDrums(p, (q) => {
    const { steps, give } = oneNotation([[q, "the pitch"], [axis, "the axis"]]);
    return give(2 * steps[1] - steps[0]);
  });

  /** What a TML 1 program asks of the song so far, and TML 2 of a phrase. */
  const cellOf = (c) => (c ? cellRecord(score, c) : null);

  const fns = [
    // ── pitch ──
    new Builtin("note", "name, notation=none", (_, nm, of) => {
      const t = notation(of);
      if (typeof nm === "number") return score.pitchOf(t, asInt(nm, "the note's step"));
      return score.parsePitch(asString(nm, "the note name"), t);
    }),
    new Builtin("notes", "names, notation=none", (_, s, of) => {
      const t = notation(of);
      return asString(s, "the note names").trim().split(/\s+/).filter(Boolean).map((x) => score.parsePitch(x, t));
    }),
    new Builtin("note_name", "pitch", (_, p) => {
      const t = T();
      const q = pitch(p);
      return q instanceof Pitch ? q.tuning.nameOf(q.step) : t.nameOf(q);
    }),
    new Builtin("degree", "name, notation=none", (_, nm, of) => scaleOf(of, "degree()").degree(asString(nm, "the degree name"))),
    new Builtin("period", "notation=none", (_, of) => scaleOf(of, "period()").n),
    // As the pattern grid stores the pitch: TML 2 in a format-3 song gives
    // the whole 65536-TET pitch ($50000 is C4); TML 1 keeps the 4096-TET
    // units it always returned, sixteenths and all.
    new Builtin("word", "pitch", (_, p) => {
      T();
      const w = score.word(pitch(p));
      return v2 && score.wide ? Math.round(w * 16) : w;
    }),
    new Builtin("midi", "key, notation=none", (_, k, of) => {
      asInt(k, "the MIDI key");
      if (k < 0 || k > 127) throw fail(`a MIDI key is 0…127, not ${k}`);
      const t = notation(of);
      return score.pitchOf(t, t.midi(k));
    }),
    new Builtin("mirror", "pitch, axis", (_, p, a) => mirrored(pitch(p), pitch(a, "the axis"))),
    new Builtin("transpose", "pitches, steps", (_, ps, n) => {
      asInt(n, "the steps");
      return asList(ps, "the pitches").map((p) => moved(pitch(p, "a pitch"), n));
    }),
    new Builtin("invert", "pitches, axis", (_, ps, a) => {
      const ax = pitch(a, "the axis");
      return asList(ps, "the pitches").map((p) => mirrored(pitch(p, "a pitch"), ax));
    }),

    // ── time ──
    new Builtin("at", "bar, row=0", (_, b, r) => {
      S();
      return (asInt(b, "the bar") - 1) * score.song.barRows + asInt(r, "the row");
    }),
    new Builtin("bar_of", "row", (_, r) => Math.floor(asInt(r, "the row") / S().barRows) + 1),
    new Builtin("row_in_bar", "row", (_, r) => { const br = S().barRows; return ((asInt(r, "the row") % br) + br) % br; }),
    new Builtin("lanes", "", () => score.lanes.map((l) => l.handle)),

    // ── events ──
    new Builtin("hit", "lane, row, pitch, vol=none, fx=none, arg=0, inst=none, pos=none, delay=0",
      (ip, l, r, p, v, fx, arg, inst, pos, delay) => {
        const lane = laneOf(l);
        const at = row(r);
        const instObj = inst === null ? null : instrumentOf(inst, "inst");
        let where = null;
        if (pos !== null) {
          wideOnly("pos");
          const pr = asRecord(pos, "pos");
          where = { az: asInt(pr.m.get("az"), "pos.az"), el: asInt(pr.m.get("el"), "pos.el") };
        }
        const w = begin(ip);
        w.hit(lane, at, pitch(p), vol(v), fx === null ? null : score.effect(fx), fx === null ? 0 : arg16(arg), instObj, where);
        const d = asInt(delay, "delay");
        if (d < 0 || d > 15) throw fail("delay is 0…15 ticks");
        if (d > 0) w.put(lane, at, { fx: opByte("S"), arg: 0xd000 | (d << 8) });
        return end(w, at, at + 1);
      }),
    // an ending lasts no rows: it marks the moment a note ends
    new Builtin("keyoff", "lane, row", (ip, l, r) => { const w = begin(ip); const lane = laneOf(l), at = row(r); w.keyOff(lane, at, KEY_OFF); return end(w, at, at); }),
    new Builtin("cut", "lane, row", (ip, l, r) => { const w = begin(ip); const lane = laneOf(l), at = row(r); w.keyOff(lane, at, NOTE_CUT); return end(w, at, at); }),
    new Builtin("fade", "lane, row", (ip, l, r) => { const w = begin(ip); const lane = laneOf(l), at = row(r); w.keyOff(lane, at, NOTE_FADE); return end(w, at, at); }),
    new Builtin("fx", "lane, row, op, arg=0", (ip, l, r, op, arg) => {
      const w = begin(ip);
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { fx: score.effect(op), arg: arg16(arg) });
      return end(w, at, at + 1);
    }),
    new Builtin("fx2", "lane, row, op, arg=0", (ip, l, r, op, arg) => {
      wideOnly("fx2");
      const w = begin(ip);
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { fx2: score.effect(op), arg2: arg16(arg) });
      return end(w, at, at + 1);
    }),
    new Builtin("set_vol", "lane, row, vol", (ip, l, r, v) => {
      if (v === null) throw fail("set_vol needs a volume");
      const w = begin(ip);
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { vol: vol(v) });
      return end(w, at, at + 1);
    }),
    new Builtin("set_pan", "lane, row, pan", (ip, l, r, p) => {
      const w = begin(ip);
      if (score.wide) {
        const pr = asRecord(p, "the position (a format-3 song places a note with dir(az, el))");
        const lane = laneOf(l), at = row(r);
        w.put(lane, at, { az: asInt(pr.m.get("az"), "az"), el: asInt(pr.m.get("el"), "el") });
        return end(w, at, at + 1);
      }
      asInt(p, "the pan");
      if (p < 0 || p > 63) throw fail("the panning column's pan is 0…63 in a format-2 song");
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { panRaw: p });
      return end(w, at, at + 1);
    }),
    new Builtin("vol_fine", "lane, row, delta", (ip, l, r, d) => {
      asInt(d, "the delta");
      const w = begin(ip);
      if (d === 0) {
        if (!v2) return null;
        const at = row(r);
        laneOf(l);
        return end(w, at, at + 1);
      }
      const m = Math.abs(d);
      if (score.wide) {
        if (m > 127) throw fail("a fine volume slide moves at most 127 in a format-3 song");
        const lane = laneOf(l), at = row(r);
        w.put(lane, at, { volSel: 3, volRaw: (d > 0 ? 0x80 : 0) | m });
        return end(w, at, at + 1);
      }
      if (m > 31) throw fail("a fine volume slide moves at most 31 in a format-2 song");
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { volRaw: 0xc0 | (d > 0 ? 0x20 : 0) | m });
      return end(w, at, at + 1);
    }),
    new Builtin("vol_slide", "lane, row, per_tick", (ip, l, r, x) => {
      asInt(x, "the slide");
      const w = begin(ip);
      if (x === 0) {
        if (!v2) return null;
        const at = row(r);
        laneOf(l);
        return end(w, at, at + 1);
      }
      const m = Math.abs(x);
      if (score.wide) {
        if (m > 255) throw fail("a volume slide moves at most 255 a tick in a format-3 song");
        const lane = laneOf(l), at = row(r);
        w.put(lane, at, { volSel: x > 0 ? 1 : 2, volRaw: m });
        return end(w, at, at + 1);
      }
      if (m > 63) throw fail("a volume slide moves at most 63 a tick in a format-2 song");
      const lane = laneOf(l), at = row(r);
      w.put(lane, at, { volRaw: (x > 0 ? 0x40 : 0x80) | m });
      return end(w, at, at + 1);
    }),
    new Builtin("glide", "lane, row, pitch, speed", (ip, l, r, p, sp) => {
      const s = asInt(sp, "the glide speed");
      if (s < 1 || s > 0xffff) throw fail("a glide's speed is 1…$FFFF");
      const w = begin(ip);
      const lane = laneOf(l), at = row(r);
      w.glide(lane, at, pitch(p), s);
      return end(w, at, at + 1);
    }),
    new Builtin("glide_speed", "from, to, rows", (_, a, b, n) => {
      S();
      const rows = asInt(n, "the rows");
      if (rows < 1) throw fail("a glide takes at least one row");
      if (score.song.speed < 2) throw fail("a glide needs a speed of at least 2 ticks a row");
      return score.glideSpeed(pitch(a), pitch(b), rows);
    }),
    new Builtin("vibrato", "lane, from, to, speed, depth", (ip, l, a, b, sp, dp) => {
      const speed = asInt(sp, "the vibrato speed"), depth = asInt(dp, "the vibrato depth");
      if (speed < 0 || speed > 255 || depth < 0 || depth > 255) throw fail("vibrato's speed and depth are 0…255");
      const lane = laneOf(l);
      const from = row(a, "the first row"), to = asInt(b, "the end row");
      const w = begin(ip);
      w.vibrato(lane, from, Math.min(to, score.rows), speed, depth);
      return end(w, from, Math.max(from, Math.min(to, score.rows)));
    }),
    new Builtin("melody", "lane, row, text, vol=none, vib=none, glide_rows=1, transpose=0, ring=false, map=none", melody),
    new Builtin("vol_ramp", "lane, from, to, from_vol, to_vol", (ip, l, a, b, v0, v1) => {
      // A smooth change of the sounding note's volume over rows [from, to), as
      // one fine slide per row, each the rounded share of what is left. The
      // volumes are in the lane's own units (its trim applies, as it does to a
      // volume it sets), and a row whose volume column is taken is stepped round.
      const lane = laneOf(l);
      const r0 = row(a, "the first row");
      const r1 = asInt(b, "the end row");
      if (r1 < r0) throw fail("vol_ramp runs backwards");
      const tr = lane.trim;
      const from = Math.round(vol(v0, "the starting volume") * tr), to = Math.round(vol(v1, "the ending volume") * tr);
      const w = begin(ip);
      w.volRamp(lane, r0, r1, from, to);
      return end(w, r0, Math.max(r0, Math.min(r1, score.rows)));
    }),

    // ── harmony and space ──
    new Builtin("nearest_chord", "prev, chord, lo, hi, n=none, need_root=false", nearestChord),
    new Builtin("dir_arg", "az, el=0", (_, a, e) => {
      // a direction as the argument of X and 4 ($eeaa): elevation, then the
      // 9-bit azimuth halved
      const az = ((Math.round(128 + (asNumber(a, "the azimuth") * 512) / 360) % 512) + 512) % 512;
      const el = Math.max(-128, Math.min(127, Math.round((asNumber(e, "the elevation") * 128) / 90)));
      return ((el & 0xff) << 8) | ((az >> 1) & 0xff);
    }),
    new Builtin("dir", "az, el=0", (_, a, e) => {
      // degrees as a listener names them (0 ahead, +90 right, 180 behind; +90
      // up) → the engine's 9-bit azimuth and signed elevation (128 = 90°)
      const az = ((Math.round(128 + (asNumber(a, "the azimuth") * 512) / 360) % 512) + 512) % 512;
      const el = Math.max(-128, Math.min(127, Math.round((asNumber(e, "the elevation") * 128) / 90)));
      return new Rec([["az", az], ["el", el]]);
    }),
  ];

  if (!v2) {
    fns.push(
      new Builtin("occupied", "lane, row", (_, l, r) => score.has(laneOf(l), row(r))),
      // what a row holds so far, as a record of the fields written (none for an
      // empty row): note (a pitch, or "off" / "cut" / "fade"), inst, vol,
      // vol_cmd (a slide or fine slide is there), fx/arg, fx2/arg2, pos
      new Builtin("cell", "lane, row", (_, l, r) => cellOf(score.cellAt(laneOf(l), row(r)))),
    );
    return new Map(fns.map((f) => [f.name, f]));
  }

  // ── TML 2: music as values ──

  /** Music given as a phrase, or as a list of them (put together). */
  const music = (v, what) => {
    if (v instanceof Phrase) return v;
    if (Array.isArray(v)) return union(score, v) ?? emptyPhrase(0, 0);
    throw fail(`${what} must be music (a phrase, or a list of them), not ${typeName(v)}`);
  };
  const where = (ip) => ({ pos: ip.stack.at(-1)?.pos ?? null, trace: ip.trace() });
  /** Every note through a pitch function (endings and drums pass untouched). */
  const notesThrough = (p, f) => mapCells(score, p, (c) => {
    if (!(c.note >= 0x20) || c.of?.tuning.drums) return c;
    const q = f(c.of ?? stepOf(score, c.note));
    const { of: _was, ...rest } = c;
    return q instanceof Pitch ? { ...rest, note: score.word(q), of: q } : { ...rest, note: score.word(q) };
  }, null, true);
  const askedOfSong = (name, args) =>
    fail(`in TML 2, ${name}() reads music you name — ${name}(${args}) — since the song is only known once the program has finished; to fit music round what the rest of the song writes, use under() or follow()`);
  const sFilter = base?.get("filter"), sSlice = base?.get("slice"), sReverse = base?.get("reverse");
  const v1 = new Map(fns.map((f) => [f.name, f]));
  const v1Transpose = v1.get("transpose"), v1Invert = v1.get("invert");

  fns.push(
    new Builtin("transpose", "x, steps", (ip, x, n) => {
      if (!(x instanceof Phrase)) return v1Transpose.fn(ip, x, n);
      const k = asInt(n, "the steps");
      return notesThrough(x, (s) => moved(s, k));
    }),
    new Builtin("invert", "x, axis", (ip, x, a) => {
      if (!(x instanceof Phrase)) return v1Invert.fn(ip, x, a);
      const ax = pitch(a, "the axis");
      return notesThrough(x, (s) => mirrored(s, ax));
    }),
    new Builtin("map_notes", "music, f", (ip, x, f) => {
      const p = music(x, "map_notes()'s music");
      asFunction(f, "map_notes()'s function");
      return notesThrough(p, (s) => asPitch(ip.call(f, [s], null, null), "what map_notes()'s function returns"));
    }),
    new Builtin("map_vols", "music, f", (ip, x, f) => {
      const p = music(x, "map_vols()'s music");
      asFunction(f, "map_vols()'s function");
      return mapCells(score, p, (c) => (c.vol === undefined ? c
        : { ...c, vol: vol(ip.call(f, [c.vol], null, null), "what map_vols()'s function returns") }), null, true);
    }),
    // every note played through an articulation: its command in the effect column
    // that is free (a glide strikes nothing, and keeps its G)
    new Builtin("through", "articulation|effector, music, arg=0", (ip, e, x, a) => {
      if (!(e instanceof Handle && e.kind === "articulation")) throw fail(`through()'s articulation is one declared with articulation NAME { … }, not ${typeName(e)}`);
      const p = music(x, "through()'s music"), fx = e.articulation;
      const asked = a instanceof Closure || a instanceof Builtin, every = asked ? 0 : arg16(a, "through()'s arg");
      return mapCells(score, p, (c, lane, r) => {
        if (!(c.note >= 0x20) || c.fx === FX_G) return c;
        const got = asked ? ip.call(a, [cellRecord(score, c, lane, r)], null, null) : every;
        if (got === null) return c;
        const arg = arg16(got, "what through()'s arg returns");
        if (c.fx === undefined) return { ...c, fx, arg };
        if (score.wide && c.fx2 === undefined) return { ...c, fx2: fx, arg2: arg };
        throw fail(`through(): lane ${lane.id} has no effect column free for ${fx.id} on row ${r}`);
      }, null, true);
    }),
    new Builtin("filter", "xs, f", (ip, x, f) => {
      if (!(x instanceof Phrase)) return sFilter.fn(ip, x, f);
      asFunction(f, "filter()'s function");
      return mapCells(score, x, (c, lane, r) => (truthy(ip.call(f, [cellRecord(score, c, lane, r)], null, null)) ? c : null));
    }),
    new Builtin("slice", "xs, from, to=none", (ip, x, a, b) => {
      if (!(x instanceof Phrase)) return sSlice.fn(ip, x, a, b);
      return slicePhrase(score, x, asInt(a, "the first row"), b === null ? x.to : asInt(b, "the end row"));
    }),
    new Builtin("shift", "music, rows", (_, x, n) => shiftPhrase(score, music(x, "shift()'s music"), asInt(n, "the rows"))),
    // retrograde and augmentation (retime.js)
    new Builtin("reverse", "xs", (ip, x) => (x instanceof Phrase ? reversePhrase(score, x) : sReverse.fn(ip, x))),
    new Builtin("stretch", "music, factor", (_, x, k) => {
      const p = music(x, "stretch()'s music");
      const f = asNumber(k, "the factor");
      if (!(f > 0) || !Number.isFinite(f)) throw fail("stretch() takes a factor above 0: 2 plays the music twice as slowly, 0.5 twice as fast");
      return stretchPhrase(score, p, f);
    }),
    new Builtin("on", "lane, music", (_, l, x) => onLane(score, music(x, "on()'s music"), laneOf(l))),
    new Builtin("stack", "...music", (_, ...xs) => union(score, xs)),
    new Builtin("seq", "...music", (_, ...xs) => {
      const parts = [];
      let at = null;
      const add = (x) => {
        if (x === null) return;
        if (Array.isArray(x)) { x.forEach(add); return; }
        const p = music(x, "an item of seq()");
        if (at === null) at = p.from;
        parts.push(shiftPhrase(score, p, at - p.from));
        at += p.to - p.from;
      };
      xs.forEach(add);
      return union(score, parts);
    }),
    new Builtin("loop", "music, times, every=none", (_, x, n, e) => {
      const p = music(x, "loop()'s music");
      const times = asInt(n, "the times");
      if (times < 1) throw fail("loop() plays its music at least once");
      const step = e === null ? p.to - p.from : asInt(e, "every");
      if (step < 1) throw fail("loop() needs music that lasts at least a row (or every: rows)");
      return union(score, Array.from({ length: times }, (_v, k) => shiftPhrase(score, p, k * step)));
    }),
    new Builtin("rest", "rows", (_, n) => {
      const k = asInt(n, "the rows");
      if (k < 0) throw fail("a rest lasts 0 rows or more");
      return emptyPhrase(0, k);
    }),
    new Builtin("under", "music, ...columns", (ip, x, ...cols) => {
      const p = music(x, "under()'s music");
      for (const c of cols) {
        if (typeof c !== "string" || !Object.prototype.hasOwnProperty.call(COLUMNS, c)) {
          throw fail(`under() steps round columns: ${Object.keys(COLUMNS).map((k) => `"${k}"`).join(", ")}`);
        }
      }
      return underPhrase(p, cols, where(ip));
    }),
    new Builtin("follow", "lane, from, to, f", (ip, l, a, b, f) => {
      const lane = laneOf(l);
      const from = row(a, "the first row");
      const to = asInt(b, "the end row");
      if (to < from) throw fail("follow() runs backwards");
      asFunction(f, "follow()'s function");
      const stop = Math.min(to, score.rows);
      const w = where(ip);
      const part = {
        lane, self: false, cap: score.capture?.test() ?? false, ...w,
        gen: (view, interp) => {
          const heard = [];
          for (let r = from; r < stop; r++) heard.push(cellOf(view(r)));
          const v = interp.call(f, [heard], null, w.pos);
          if (v === null || v instanceof Phrase) return v;
          if (Array.isArray(v)) return union(score, v);
          throw fail(`follow()'s function returns music (a phrase, or a list of them) or none, not ${typeName(v)}`);
        },
      };
      return new Phrase(new Map(), [part], from, stop);
    }),
    new Builtin("cells", "music, lane=none", (_, x, l) => cellList(score, music(x, "cells()'s music"), l === null ? null : laneOf(l))),
    // (lane and row are checked after the music, so that TML 1's cell(lane,
    // row) is told what TML 2 asks for rather than that a row is missing)
    new Builtin("cell", "music, lane=none, row=none", (_, x, l, r) => {
      if (!(x instanceof Phrase)) throw askedOfSong("cell", "music, lane, row");
      if (l === null || r === null) throw fail("cell() needs the music, a lane and a row");
      return cellOf(x.cells.get(laneOf(l))?.get(asInt(r, "the row")));
    }),
    new Builtin("occupied", "music, lane=none, row=none", (_, x, l, r) => {
      if (!(x instanceof Phrase)) throw askedOfSong("occupied", "music, lane, row");
      if (l === null || r === null) throw fail("occupied() needs the music, a lane and a row");
      return x.cells.get(laneOf(l))?.has(asInt(r, "the row")) ?? false;
    }),
    new Builtin("chord_line", "chords, lo, hi, key=none, per=1, role=\"melody\", scale=none, start=none, end=none, variety=1, against=none",
      (ip, chs, loV, hiV, key, perV, roleV, scaleV, startV, endV, varV, againstV) => {
        const chords = asList(chs, "chord_line()'s chords");
        if (!chords.length) throw fail("chord_line() needs at least one chord");
        // in the notation its pitches are of
        const { tuning, steps: [lo, hi, startS, endS, ...againstS], give } = oneNotation([
          [loV, "the lowest pitch"], [hiV, "the highest pitch"], [startV, "start"], [endV, "end"],
          ...(againstV === null ? [] : asList(againstV, "against").map((x) => [x, "a pitch of against"])),
        ]);
        const t = tuning ?? T();
        if (t.drums) throw fail("chord_line() makes a line of pitches, not of drums");
        const P = t.n;
        const pc = (s) => ((s % P) + P) % P;
        if (hi < lo) throw fail(`chord_line()'s range runs backwards: ${t.nameOf(lo)}…${t.nameOf(hi)}`);
        const role = asString(roleV, "role");
        if (role !== "melody" && role !== "bass") throw fail(`role is "melody" or "bass", not "${role}"`);
        const variety = asNumber(varV, "variety");
        if (!(variety >= 0)) throw fail("variety is 0 or more");
        const keys = key === null ? [] : Array.isArray(key) ? key : [key];
        if (!keys.length && variety > 0) {
          throw fail("chord_line() needs a key: what the line is for, as a number, a string or a list of them — chord_line(CHORDS, 'C4', 'C6', \"tune\") — the same key always gives the same line (variety: 0 needs none)");
        }
        const pers = typeof perV === "number" ? chords.map(() => perV) : asList(perV, "per");
        if (pers.length !== chords.length) throw fail(`per gives ${pers.length} counts for ${chords.length} chords`);
        const slots = [];
        chords.forEach((cv, k) => {
          const what = `chord ${k + 1}`;
          const { root, ivs, label } = chordOf(cv, what);
          const n = asInt(pers[k], `the notes of ${what}`);
          if (n < 1) throw fail(`${label} gets ${n} notes: per is at least 1`);
          const classes = new Set(ivs.map((iv) => pc(root + iv)));
          for (let j = 0; j < n; j++) slots.push({ classes, root: pc(root), strong: j === 0, label });
        });
        const scale = scaleV === null ? [] : asList(scaleV, "scale").map((x) => pc(asInt(x, "a degree of the scale")));
        const inRange = (p, what) => {
          if (p === null) return null;
          if (p < lo || p > hi) throw fail(`${what} ${t.nameOf(p)} is outside the range ${t.nameOf(lo)}…${t.nameOf(hi)}`);
          return p;
        };
        const start = inRange(startS, "start"), endP = inRange(endS, "end");
        let against = null;
        if (againstV !== null) {
          against = againstS;
          if (against.length !== slots.length) throw fail(`against has ${against.length} notes, and the line ${slots.length}`);
        }
        const toCents = 1200 / 4096;
        return chordLine({
          slots, scale, lo, hi, P, role, start, end: endP, against, variety,
          cents: (s) => t.word(s) * toCents,
          periodCents: t.interval * toCents,
          noise: (i, s) => keyedRandom(score.seed, [...keys, i, s]),
          charge: (n) => {
            if (n > ip.steps) throw fail(`chord_line() would weigh ${n.toLocaleString("en")} ways through its notes, more than the ${Math.max(0, ip.steps).toLocaleString("en")} steps the program has left: narrow its range or its scale`);
            ip.steps -= n;
          },
          name: (s) => t.nameOf(s),
        }).map(give);
      }),
    // a General MIDI drum: exactly its key's pitch, whatever the tuning
    new Builtin("drum", "which", (_, x) => {
      S();
      const D = score.drums;
      if (typeof x === "string") return D.at(D.parse(x));
      asInt(x, "the drum");
      if (x < D.firstKey || x > D.lastKey) throw fail(`a drum is a MIDI key from ${D.firstKey} to ${D.lastKey}, or a drum's name like "Kick1", not ${x}`);
      return D.at(x);
    }),
  );
  return new Map(fns.map((f) => [f.name, f]));
}

function truthyFlag(v) { return v === true; }

/** The interpreter hooks that route declarations and pitches to `score`. */
export function musicHooks(score) {
  return {
    /** A declaration. `index` is its place among its kind (TML 2, which binds
     *  the name itself and so takes the handle back). */
    declare(st, scope, interp, index = null) {
      if (st.k === "section") {
        score.declareSection(interp.eval(st.name, scope), interp.eval(st.range, scope));
        return null;
      }
      const value = interp.eval(st.value, scope);
      switch (st.kind) {
        case "song": score.declareSong(value); return null;
        case "master": score.declareMaster(value); return null;
        case "instrument": {
          const h = score.declareInstrument(st.name, value, index);
          if (index === null) interp.declare(scope, st.name, h, st.namePos);
          return h;
        }
        case "lane": {
          const h = score.declareLane(st.name, value, index);
          if (index === null) interp.declare(scope, st.name, h, st.namePos);
          return h;
        }
        case "chain": {
          const h = score.declareChain(st.name, value);
          if (index === null) interp.declare(scope, st.name, h, st.namePos);
          return h;
        }
        case "articulation": return score.declareArticulation(st.name, value, index);
        default: throw new MotifError(`internal error: declaration ${st.kind}`, st.pos);
      }
    },
    pitch(text) {
      if (!score.tuning) throw fail(`the pitch '${text}' needs the song's tuning: declare song { … } first`);
      return score.parsePitch(text);
    },
    /** A TML 2 block's music, put together as its statements make it. */
    music() { return new Music(score); },
  };
}
