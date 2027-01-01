// Taud instrument data model — port of AudioAdapter.kt TaudInstEnvPoint (5246),
// TaudInstPatch (5261), MetaLayer (5312), TaudInst (5378-5766).
// Envelope point `offset` is the ThreeFiveMiniUfloat LUT index (0..255);
// use minifloatToDouble(pt.offset) for seconds.

import {
  OplPatch, decodeOplPatch, OPL_BLOCK_START, OPL_BLOCK_LEN,
} from "./opl.js";
import {
  PsgPatch, decodePsgPatch, PSG_BLOCK_START, PSG_BLOCK_LEN,
} from "./psg.js";
import {
  FormantPatch, decodeFormantBlock, lyricSyllable, FORMANT_BLOCK_START, FORMANT_BLOCK_LEN,
  FORMANT_RECORD_HEADER, META_TYPE_FORMANT, formantSourceInstOf,
} from "./formant.js";

export function envPoint(value, offset = 0) {
  return { value, offset };
}

/** Envelope-present test — the P bit at LOOP word bit 13. */
export function envPresent(loopWord) {
  return ((loopWord >>> 13) & 1) !== 0;
}

/** Envelope-carry test — the `c` bit at LOOP word bit 6 (engine spec: a
 *  carried envelope keeps its playhead across a retrigger instead of rewinding
 *  to node 0; whether the trigger is ALLOWED to carry depends on the voice,
 *  not on the envelope — the engine's te_trigger_note decides that). */
export function envCarry(loopWord) {
  return ((loopWord >>> 6) & 1) !== 0;
}

function makeEnv(defaultValue) {
  const a = new Array(25);
  for (let i = 0; i < 25; i++) a[i] = envPoint(defaultValue, 0);
  return a;
}

/** LFO waveforms — S $3x/$4x/$5x and an instrument's auto-vibrato (engine
 *  spec §6.2; the C engine's LFO_WAVE_*). HALF starts the shape half a cycle
 *  on: sine down first, a ramp from the middle line, a square from the trough.
 *  The two randoms have no phase, and ignore it. */
export const LFO_WAVE = Object.freeze({
  SINE: 0, RAMP_DOWN: 1, SQUARE: 2, RANDOM: 3, RAMP_UP: 4, SQUARE_UP: 5, SQUARE_DOWN: 6, SMOOTH_RANDOM: 7,
  HALF: 8,
});

/** Is `wave` (an LFO_WAVE code) one of the randoms, which HALF does not move? */
export const lfoWaveIsRandom = (wave) => (wave & 7) === LFO_WAVE.RANDOM || (wave & 7) === LFO_WAVE.SMOOTH_RANDOM;

/** Byte 186's auto-vibrato waveform: bits 2…4 the shape, bit 7 HALF. */
export function vibWaveOfFlag(flag) {
  return ((flag >>> 2) & 7) | ((flag >>> 4) & LFO_WAVE.HALF);
}

/** `flag` with its auto-vibrato waveform replaced by `wave` (LFO_WAVE code). */
export function flagWithVibWave(flag, wave) {
  return (flag & ~0x9c) | ((wave & 7) << 2) | ((wave & LFO_WAVE.HALF) << 4);
}

const LFO_SECOND_SET = [LFO_WAVE.RAMP_UP, LFO_WAVE.SQUARE_UP, LFO_WAVE.SQUARE_DOWN, LFO_WAVE.SMOOTH_RANDOM];

/** S $3xyy's bit 6: the lane's vibrato swings four times as far. */
export const LFO_COMMAND_WIDE = 0x40;

/** The waveform an S $3x/$4x/$5x command selects, from its 16-bit argument:
 *  `{ wave, keep }`, keep = bit 2 (the phase carries over a new note). */
export function lfoWaveOfCommand(arg) {
  const x = (arg >>> 8) & 0xf;
  const shape = (x & 8) ? LFO_SECOND_SET[x & 3] : (x & 3);
  return { wave: shape | ((arg & 0x80) ? LFO_WAVE.HALF : 0), keep: (x & 4) !== 0 };
}

/** The argument's low twelve bits (`$xyy`) that select `wave`, for S $3/$4/$5:
 *  OR in `sub << 12`. */
export function lfoCommandBits(wave, keep = false) {
  const shape = wave & 7;
  const x = shape <= 3 ? shape : 4 + shape;   // the second set: ramp up $8 … smooth random $B
  return ((x | (keep ? 4 : 0)) << 8) | ((wave & LFO_WAVE.HALF) && !lfoWaveIsRandom(wave) ? 0x80 : 0);
}

/**
 * One Ixmp "extra sample" patch — overlays sample-scope state on a base
 * instrument for a (noteVal, rowVolume) rectangle. Optional v/p/f/P/x blocks
 * additionally override envelopes and fadeout/cutoff/resonance; anything left
 * absent (null env / hasExtra=false) defers to the base TaudInst.
 * Sentinels: defaultPan 0xFF, defaultNoteVolume 0, vibratoWaveform 0xFF all
 * mean "inherit the base instrument's value".
 *
 * The 's' block (hasChanBlock) makes the patch MULTI-CHANNEL: every channel is
 * a separate pool span sharing this record's length / loop / rate geometry,
 * with `chanPtrs` holding the pointers for channels 2..chanCount (channel 1 is
 * samplePtr). Only stereo (chanCount 2) is played today; the format's
 * quadraphonic/ambisonic cases are TODO #998.
 */
export function makeInstPatch(fields) {
  return {
    pitchStart: 0, pitchEnd: 0, volumeStart: 0, volumeEnd: 0,
    vLo: 0, vHi: 0, // the volume range below its six bits (volInRange)
    // The pitch extension (§9.18, applyPitchExt): what the instrument's `IPit`
    // entry adds to the three 16-bit pitch fields, in 4096-TET units; 0
    // without one. dHi is added to the EXCLUSIVE end of the range, pitchEnd + 1.
    dLo: 0, dHi: 0, dDetune: 0,
    samplePtr: 0, sampleLength: 0, playStart: 0, loopStart: 0, loopEnd: 0,
    samplingRate: 0, sampleDetune: 0, loopMode: 0,
    defaultPan: 0xff, defaultNoteVolume: 0,
    vibratoSpeed: 0, vibratoSweep: 0, vibratoDepth: 0, vibratoRate: 0,
    vibratoWaveform: 0xff,
    volEnv: null, volEnvLoop: 0, volEnvSustain: 0,
    panEnv: null, panEnvLoop: 0, panEnvSustain: 0,
    filterEnv: null, filterEnvLoop: 0, filterEnvSustain: 0,
    pitchEnv: null, pitchEnvLoop: 0, pitchEnvSustain: 0,
    hasExtra: false, fadeoutStep: 0, filterSfMode: false,
    extraCutoff: 0xff, extraResonance: 0xff, extraInitialAttenOctet: 0,
    hasChanBlock: false, chanCount: 1, chanMode: CHAN_MODE_DISCRETE,
    chanFlags: 0, chanPtrs: [],
    // Version byte bit 6 (§9.11): reached only when no ordinary patch is.
    fallback: false,
    ...fields,
  };
}

/** The Ixmp entry header's mode (§9.10, byte 3 bits 2…3): what a trigger
 *  does when several patches contain it. 3 is reserved and plays as 0. */
export const PATCH_MODE_FIRST = 0;
export const PATCH_MODE_ROUND_ROBIN = 1;
export const PATCH_MODE_RANDOM = 2;

/** 's' block channel modes (low nibble of the count/mode byte). */
/** Byte 14 bit 6: the volume envelopes (the record's and its Ixmp patches')
 *  are 8-bit, a node's full volume 255 instead of 63 (file format §7.2). */
export const INST_VOLENV8 = 0x40;

export const CHAN_MODE_DISCRETE = 0; // XY stereo, 4-track quad — one channel per speaker feed
export const CHAN_MODE_MATRIX = 1;   // M/S stereo, ambisonic B-format — decoded before panning

/** Every pool span the patch plays, channel order: [samplePtr, ...chanPtrs]. */
export function patchChannelPtrs(patch) {
  return patch.hasChanBlock && patch.chanCount > 1
    ? [patch.samplePtr, ...patch.chanPtrs.slice(0, patch.chanCount - 1)]
    : [patch.samplePtr];
}

/** True when the patch plays exactly two channels (the only multi-channel case
 *  the mixer renders today). */
export function patchIsStereo(patch) {
  return patch.hasChanBlock && patch.chanCount === 2 && patch.chanPtrs.length >= 1;
}

/** Base-record field name → the Ixmp patch field it is duplicated into, for
 *  the sample geometry every patch record carries independently (spec §9.11:
 *  "Loop mode ... identical to base record byte 14"). Used to keep a base
 *  stereo patch (below) in sync when the instrument's own sample fields are
 *  edited (item 180). */
export const BASE_TO_PATCH_FIELD = {
  samplePtr: "samplePtr", sampleLength: "sampleLength", samplingRate: "samplingRate",
  samplePlayStart: "playStart", sampleLoopStart: "loopStart", sampleLoopEnd: "loopEnd",
  sampleDetune: "sampleDetune", loopMode: "loopMode",
};

/**
 * Index of the Ixmp patch that exists ONLY to add channels to this
 * instrument's OWN base sample (item 90/180): a base record cannot itself
 * carry the 's' block, so a stereo canonical sample gets one extra,
 * full-range patch that duplicates the base record's sample geometry and adds
 * the 's' block. Matched by sample identity (same samplePtr/sampleLength as
 * the base record) plus `hasChanBlock`, not by rectangle bounds — that is the
 * same condition `Document.sampleList()` uses to decide a base record and a
 * patch describe "the same sample" (its `chanPtrs` merge rule), so an
 * ordinary same-sample zone that carries no 's' block is never matched here.
 * Because its rectangle is the whole keyboard, this patch always wins patch
 * selection, so the base record's own copy of these fields is otherwise dead
 * for playback — it must be kept in sync, not edited independently. -1 when
 * the instrument has none.
 */
export function baseStereoPatchIndex(inst) {
  const patches = inst.extraPatches;
  if (!patches) return -1;
  return patches.findIndex((p) => p.hasChanBlock && p.chanCount > 1 &&
    p.samplePtr === inst.samplePtr && p.sampleLength === inst.sampleLength);
}

/**
 * True when the patch says nothing about auto-vibrato and the base record's
 * block should be used whole (item 170). The wire has one sentinel for five
 * fields — the $FF waveform — and a patch that carries it while leaving all
 * four numbers at zero is stating "inherit", not "no vibrato": reading its
 * zeroes switched the instrument's own vibrato off on every note a keyboard
 * map covered. Any non-zero number means the patch IS stating its own vibrato
 * and only borrows the waveform.
 */
export function patchVibratoInherits(patch) {
  return patch.vibratoWaveform === 0xff && patch.vibratoSpeed === 0 &&
    patch.vibratoSweep === 0 && patch.vibratoDepth === 0 && patch.vibratoRate === 0;
}

/**
 * Parse a flat variable-length Ixmp patch blob (wire format) into patch
 * objects — the codec from AudioJSR223Delegate.kt:357-430, shared by the
 * engine upload path and the document layer. Returns [] for a short blob.
 */
export function parsePatchesBlob(bytes) {
  if (bytes.length < 31) return [];
  const u8 = (o) => bytes[o] & 0xff;
  const u16 = (o) => (bytes[o] & 0xff) | ((bytes[o + 1] & 0xff) << 8);
  const s16 = (o) => { const v = u16(o); return v >= 0x8000 ? v - 0x10000 : v; };
  const u32 = (o) =>
    ((bytes[o] & 0xff) | ((bytes[o + 1] & 0xff) << 8) | ((bytes[o + 2] & 0xff) << 16)) +
    (bytes[o + 3] & 0xff) * 0x1000000;

  const patches = [];
  let o = 0;
  outer: while (o + 31 <= bytes.length) {
    const ver = u8(o);
    let p = o + 31;
    let hasExtra = false, fadeoutStep = 0, extraCutoff = 0xff, extraResonance = 0xff;
    let extraAttenOctet = 0, filterSfMode = false;
    if ((ver & 0x80) !== 0) { // 'x' block (15 bytes)
      if (p + 15 > bytes.length) break;
      filterSfMode = (u8(p) & 0x01) !== 0;
      fadeoutStep = u16(p + 8);
      extraCutoff = u16(p + 10);
      extraResonance = u16(p + 12);
      extraAttenOctet = u8(p + 14);
      hasExtra = true;
      p += 15;
    }
    const readEnv = () => {
      if (p + 54 > bytes.length) return null;
      const loop = u16(p);
      const sus = u16(p + 2);
      const arr = new Array(25);
      for (let k = 0; k < 25; k++) arr[k] = envPoint(u8(p + 4 + 2 * k), u8(p + 5 + 2 * k));
      p += 54;
      return { arr, loop, sus };
    };
    let volEnv = null, volLoop = 0, volSus = 0;
    let panEnv = null, panLoop = 0, panSus = 0;
    let filEnv = null, filLoop = 0, filSus = 0;
    let pitEnv = null, pitLoop = 0, pitSus = 0;
    if ((ver & 0x02) !== 0) { const e = readEnv(); if (e === null) break outer; volEnv = e.arr; volLoop = e.loop; volSus = e.sus; }
    if ((ver & 0x04) !== 0) { const e = readEnv(); if (e === null) break outer; panEnv = e.arr; panLoop = e.loop; panSus = e.sus; }
    if ((ver & 0x08) !== 0) { const e = readEnv(); if (e === null) break outer; filEnv = e.arr; filLoop = e.loop; filSus = e.sus; }
    if ((ver & 0x10) !== 0) { const e = readEnv(); if (e === null) break outer; pitEnv = e.arr; pitLoop = e.loop; pitSus = e.sus; }
    // 's' block LAST (terranmon.txt Ixmp Note 6): u8 count/mode + u24 flags +
    // one u32 sample pointer per EXTRA channel.
    let hasChanBlock = false, chanCount = 1, chanMode = CHAN_MODE_DISCRETE;
    let chanFlags = 0, chanPtrs = [];
    if ((ver & 0x20) !== 0) {
      if (p + 4 > bytes.length) break;
      const cb = u8(p);
      chanCount = (cb >>> 4) + 1;
      chanMode = cb & 0x0f;
      chanFlags = u8(p + 1) | (u8(p + 2) << 8) | (u8(p + 3) << 16);
      if (p + 4 + 4 * (chanCount - 1) > bytes.length) break;
      for (let k = 0; k < chanCount - 1; k++) chanPtrs.push(u32(p + 4 + 4 * k));
      hasChanBlock = true;
      p += 4 + 4 * (chanCount - 1);
    }
    patches.push(makeInstPatch({
      pitchStart: u16(o + 1),
      pitchEnd: u16(o + 3),
      ...volFields(u8(o + 5), u8(o + 6), (u8(o + 23) & PATCH_VOL8) !== 0),
      samplePtr: u32(o + 7),
      sampleLength: u16(o + 11),
      playStart: u16(o + 13),
      loopStart: u16(o + 15),
      loopEnd: u16(o + 17),
      samplingRate: u16(o + 19),
      sampleDetune: s16(o + 21),
      loopMode: u8(o + 23) & ~PATCH_VOL8,
      defaultPan: u8(o + 24),
      defaultNoteVolume: u8(o + 25),
      vibratoSpeed: u8(o + 26),
      vibratoSweep: u8(o + 27),
      vibratoDepth: u8(o + 28),
      vibratoRate: u8(o + 29),
      vibratoWaveform: u8(o + 30),
      volEnv, volEnvLoop: volLoop, volEnvSustain: volSus,
      panEnv, panEnvLoop: panLoop, panEnvSustain: panSus,
      filterEnv: filEnv, filterEnvLoop: filLoop, filterEnvSustain: filSus,
      pitchEnv: pitEnv, pitchEnvLoop: pitLoop, pitchEnvSustain: pitSus,
      hasExtra, fadeoutStep, filterSfMode,
      extraCutoff, extraResonance, extraInitialAttenOctet: extraAttenOctet,
      hasChanBlock, chanCount, chanMode, chanFlags, chanPtrs,
      fallback: (ver & 0x40) !== 0,
    }));
    o = p;
  }
  return patches;
}

/**
 * Serialise patch objects back to the flat wire blob — the exact byte-inverse
 * of parsePatchesBlob (blocks emitted in on-wire order x, v, p, f, P, s).
 * Shared by the engine capture path (getInstrumentPatches) and the document
 * layer's Ixmp patch editor.
 */
export function writePatchesBlob(patches) {
  const out = [];
  const w8 = (v) => out.push(v & 0xff);
  const w16 = (v) => { out.push(v & 0xff, (v >>> 8) & 0xff); };
  const w32 = (v) => { w16(v); w16(v >>> 16); };
  const wEnv = (env, loop, sus) => {
    w16(loop); w16(sus);
    for (let k = 0; k < 25; k++) { w8(env[k].value); w8(env[k].offset); }
  };
  for (const p of patches) {
    let ver = 0x01;
    if (p.hasExtra) ver |= 0x80;
    if (p.volEnv !== null) ver |= 0x02;
    if (p.panEnv !== null) ver |= 0x04;
    if (p.filterEnv !== null) ver |= 0x08;
    if (p.pitchEnv !== null) ver |= 0x10;
    if (p.hasChanBlock) ver |= 0x20;
    if (p.fallback) ver |= 0x40;
    w8(ver);
    w16(p.pitchStart); w16(p.pitchEnd);
    const vol8 = (p.vLo | p.vHi) !== 0; // six bits where they say it all, as every record once did
    if (vol8) { w8(volLow(p.volumeStart, p.vLo)); w8(volHigh(p.volumeEnd, p.vHi)); } else { w8(p.volumeStart); w8(p.volumeEnd); }
    w32(p.samplePtr);
    w16(p.sampleLength); w16(p.playStart); w16(p.loopStart); w16(p.loopEnd);
    w16(p.samplingRate); w16(p.sampleDetune); // two's complement round-trips
    w8((p.loopMode & ~PATCH_VOL8) | (vol8 ? PATCH_VOL8 : 0)); w8(p.defaultPan); w8(p.defaultNoteVolume);
    w8(p.vibratoSpeed); w8(p.vibratoSweep); w8(p.vibratoDepth);
    w8(p.vibratoRate); w8(p.vibratoWaveform);
    if (p.hasExtra) {
      w32(p.filterSfMode ? 1 : 0); w32(0);
      w16(p.fadeoutStep); w16(p.extraCutoff); w16(p.extraResonance);
      w8(p.extraInitialAttenOctet);
    }
    if (p.volEnv !== null) wEnv(p.volEnv, p.volEnvLoop, p.volEnvSustain);
    if (p.panEnv !== null) wEnv(p.panEnv, p.panEnvLoop, p.panEnvSustain);
    if (p.filterEnv !== null) wEnv(p.filterEnv, p.filterEnvLoop, p.filterEnvSustain);
    if (p.pitchEnv !== null) wEnv(p.pitchEnv, p.pitchEnvLoop, p.pitchEnvSustain);
    if (p.hasChanBlock) {
      const extra = Math.max(0, Math.min(15, p.chanCount - 1));
      w8(((extra & 0x0f) << 4) | (p.chanMode & 0x0f));
      w8(p.chanFlags); w8(p.chanFlags >>> 8); w8(p.chanFlags >>> 16);
      for (let k = 0; k < extra; k++) w32(p.chanPtrs[k] ?? 0);
    }
  }
  return Uint8Array.from(out);
}

/**
 * One layer of a Metainstrument. mixOctet is the raw PSO-dB octet (159 = unity).
 *
 * `fixedPitch` is the NON-MELODIC flag (§7.4 byte +9 bit 6): a type-0 layer
 * (item 179) or a type-4 operator (item 278, the DX7's FIXED frequency mode)
 * sounds one pitch whatever key was struck, and `detune` stops being a signed
 * offset (a rack's frequency ratio) and becomes that pitch — an UNSIGNED
 * 4096-TET note word, the same units a pattern cell writes. Everything else
 * about the entry is unchanged, the gating rectangle included: which keys reach
 * it is still a question the rectangle answers, and only what it then sounds is
 * fixed.
 */
export function makeMetaLayer(instIdx, mixOctet, detune, pitchStart, pitchEnd, volStart, volEnd,
                              fixedPitch = false) {
  return {
    instIdx, mixOctet, detune, pitchStart, pitchEnd, volStart, volEnd, fixedPitch,
    dLo: 0, dHi: 0, dDetune: 0, // the pitch extension, as a patch's (§9.18)
    vLo: 0, vHi: 0, // …and the volume range's below its six bits
  };
}

/** Entry byte +9, bit 6 — the fixed-pitch flag: a Layered record's layer and
 *  an FM rack's operator both carry it, the kinds with a table. */
export const META_LAYER_FIXED_PITCH = 0x40;

/**
 * The note word a layer sounds for a trigger at `noteVal`, before clamping — a
 * fixed-pitch layer's own absolute pitch, or the trigger displaced by the
 * layer's detune. The one place the flag changes an arithmetic, so every reader
 * (trigger, audition probe, editor preview) goes through it.
 */
export function layerNote(layer, noteVal) {
  const d = layer.dDetune || 0;
  return layer.fixedPitch ? (layer.detune & 0xffff) + d : noteVal + layer.detune + d;
}

/** A pitch range's test: from `start` through the whole of the last unit `end`
 *  names, each moved by its extension (§9.11, §9.18). */
export function pitchInRange(noteVal, start, dLo, end, dHi) {
  return noteVal >= start + (dLo || 0) && noteVal < end + 1 + (dHi || 0);
}

// ── Volume ranges: a zone's, a layer's, an operator's, a condition's ───────
// A range is read on the note volume 0…255, in a song of either cell. A record
// keeps its bounds in six bits, steps of four volumes; `vLo` and `vHi`, 0…3,
// move them inward by single volumes: the low bound up from its step's first,
// the high one down from its step's last. So 0 is the whole of each step, which
// is what a record without them says, and has always said. Where they are kept:
// a patch's own two bytes, its `W` flag set (§9.11); a layer's or an operator's
// in the `IPit` entry (§9.18), as the record is full; a condition's in its item,
// flagged as a patch's is (§9.25).

/** The loudest note volume: what is asked where no volume is known. */
export const ZONE_VOL_MAX = 0xff;
/** A patch's byte 23, bit 7: its volume range is 0…255, not 0…63. */
export const PATCH_VOL8 = 0x80;

/** A range's first volume, and its last, 0…255. */
export const volLow = (start, vLo) => start * 4 + (vLo || 0);
export const volHigh = (end, vHi) => end * 4 + 3 - (vHi || 0);

/** The test: is note volume `vol`, 0…255, inside? */
export function volInRange(vol, start, vLo, end, vHi) {
  return vol >= volLow(start, vLo) && vol <= volHigh(end, vHi);
}

/** The way back: the fields that hold the range from volume `lo` to `hi`, both
 *  0…255 and inside it, as [start, vLo, end, vHi]. */
export const splitVolRange = (lo, hi) => [lo >> 2, lo & 3, hi >> 2, 3 - (hi & 3)];

/** Two stored bytes as a patch's four fields: whole volumes when `vol8`, steps
 *  of four otherwise. */
function volFields(lo, hi, vol8) {
  const [volumeStart, vLo, volumeEnd, vHi] = vol8 ? splitVolRange(lo, hi) : [lo, 0, hi, 0];
  return { volumeStart, vLo, volumeEnd, vHi };
}

// ── The pitch extension — the `IPit` section (file format §9.18) ───────────
// One more byte for a 16-bit pitch field, `oooo ffff`: four more bits of
// fraction below it (65536 steps to the octave) and four more bits of octave
// above it, a two's-complement nibble. An extended field's value, in 65536-TET
// units, is field × 16 + ffff + oooo × 2^20, the field read as it always was;
// the records keep the sixteen bits where they were and the extension beside
// them as a delta in 4096-TET units (dLo, dHi, dDetune, dSampleDetune…), 0
// wherever there is none. A range's HIGH bound keeps its fraction complemented,
// so that unextended it covers the whole of the unit it names.

export const IPIT_BASE = 0x04;
export const IPIT_TABLE = 0x08;
export const IPIT_PATCHES = 0x10;
/** …and the last two bits of a layer's or an operator's VOLUME range: a byte an
 *  entry, bits 0…1 the low bound's (vLo), 2…3 the high one's (vHi). */
export const IPIT_VOLUMES = 0x20;
const IPIT_RESERVED = 0xc0;

/** What an extension byte adds to its field, in 4096-TET units… */
export function pitchExtDelta(x) {
  const o = x >>> 4;
  return (o >= 8 ? o - 16 : o) * 65536 + (x & 15) / 16;
}
/** …and to the exclusive end of a range. */
export function pitchExtDeltaHigh(x) {
  const o = x >>> 4;
  return (o >= 8 ? o - 16 : o) * 65536 - (x & 15) / 16;
}

/** CRC-16/CCITT-FALSE over `bytes`, continued from `crc` ($FFFF to start). */
export function pitchExtCrc(crc, bytes) {
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
const crcWord = (crc, w) => pitchExtCrc(crc, [w & 0xff, (w >>> 8) & 0xff]);

/**
 * The `IPit` payload → Map(instrument id → entry): { flags, guard, base
 * (3 bytes: sample detune, pitch-pan centre, the kind's own field) | null,
 * table (3 per entry: detune, low, high) | null, patches (3 per patch: start,
 * end, detune) | null }. An entry the section cannot finish — a reserved
 * flag, a group that runs off the end — ends the read: what came before it
 * stands. Of two entries for one instrument the later wins.
 */
export function parsePitchExtSection(s) {
  const out = new Map();
  if (!s) return out;
  let o = 0;
  while (o + 4 <= s.length) {
    const flags = s[o + 1];
    const id = s[o] | ((flags & 0x03) << 8);
    const guard = s[o + 2] | (s[o + 3] << 8);
    let p = o + 4;
    let base = null, table = null, patches = null, volumes = null;
    if ((flags & IPIT_RESERVED) !== 0) break;
    if ((flags & IPIT_BASE) !== 0) {
      if (p + 3 > s.length) break;
      base = Uint8Array.from(s.subarray(p, p + 3));
      p += 3;
    }
    if ((flags & IPIT_TABLE) !== 0) {
      if (p + 1 > s.length) break;
      const n = s[p];
      if (p + 1 + n * 3 > s.length) break;
      table = Uint8Array.from(s.subarray(p + 1, p + 1 + n * 3));
      p += 1 + n * 3;
    }
    if ((flags & IPIT_PATCHES) !== 0) {
      if (p + 2 > s.length) break;
      const n = s[p] | (s[p + 1] << 8);
      if (p + 2 + n * 3 > s.length) break;
      patches = Uint8Array.from(s.subarray(p + 2, p + 2 + n * 3));
      p += 2 + n * 3;
    }
    if ((flags & IPIT_VOLUMES) !== 0) {
      if (p + 1 > s.length || p + 1 + s[p] > s.length) break;
      volumes = Uint8Array.from(s.subarray(p + 1, p + 1 + s[p]));
      p += 1 + volumes.length;
    }
    out.set(id, { flags, guard, base, table, patches, volumes });
    o = p;
  }
  return out;
}

/** The 16-bit word of the pitch field an instrument's KIND keeps in its own
 *  block: a formant instrument's reference word, an OPL instrument's
 *  rhythm-partner pitch; 0 for a kind with none. */
function kindPitchWord(inst) {
  if (inst.formant !== null) return (inst.formant.refNote & 0x7fff) | (inst.formant.nasal ? 0x8000 : 0);
  if (inst.opl !== null) return inst.opl.partnerDetune & 0xffff;
  return 0;
}

/**
 * The guard an entry with these groups would carry for `inst` as it is now:
 * the CRC of the fields the entry extends, in the section's order. null when a
 * group cannot be about this instrument (a base group on a table record, a
 * table or volume group on a record without one).
 */
export function pitchExtGuard(inst, { base = false, table = false, patches = false, volumes = false }) {
  const tabled = inst.metaLayers !== null && (inst.metaType === META_TYPE_LAYERED || inst.metaType === META_TYPE_FM);
  if ((base && tabled) || ((table || volumes) && !tabled)) return null;
  let crc = 0xffff;
  if (base) {
    crc = crcWord(crc, inst.sampleDetune);
    crc = crcWord(crc, inst.pitchPanCentre);
    crc = crcWord(crc, kindPitchWord(inst));
  }
  if (table) {
    const raw = inst.metaRaw;
    for (let n = 0; n < inst.metaEntryCount; n++) crc = pitchExtCrc(crc, raw.subarray(4 + n * 10 + 2, 4 + n * 10 + 8));
  }
  if (patches) {
    for (const p of inst.extraPatches ?? []) {
      crc = crcWord(crc, p.pitchStart);
      crc = crcWord(crc, p.pitchEnd);
      crc = crcWord(crc, p.sampleDetune);
    }
  }
  if (volumes) {
    const raw = inst.metaRaw;
    for (let n = 0; n < inst.metaEntryCount; n++) crc = pitchExtCrc(crc, [raw[4 + n * 10 + 8] & 0x3f, raw[4 + n * 10 + 9] & 0x3f]);
  }
  return crc;
}

/**
 * Bring an instrument's deltas in line with its `IPit` entry: cleared, then —
 * when there is an entry, its groups fit the instrument as it is now and its
 * guard matches — set. Called whenever the record, the patch list or the
 * section is (re)loaded, in whatever order a host does those. Returns true
 * when the entry was applied.
 */
export function applyPitchExt(inst, entry = inst.pitchExtEntry) {
  inst.dSampleDetune = 0;
  inst.dPitchPanCentre = 0;
  if (inst.opl !== null) inst.opl.dPartnerDetune = 0;
  const hadRef = inst.formant !== null && (inst.formant.dRefNote || 0) !== 0;
  if (inst.formant !== null) inst.formant.dRefNote = 0;
  if (hadRef && inst.lyric) inst._refreshLyric(); // the syllables carry the record's reference note
  if (inst.metaLayers !== null) for (const l of inst.metaLayers) { l.dLo = 0; l.dHi = 0; l.dDetune = 0; l.vLo = 0; l.vHi = 0; }
  if (inst.extraPatches !== null) for (const p of inst.extraPatches) { p.dLo = 0; p.dHi = 0; p.dDetune = 0; }
  if (!entry) return false;

  const hasBase = (entry.flags & IPIT_BASE) !== 0;
  const hasTable = (entry.flags & IPIT_TABLE) !== 0;
  const hasPatches = (entry.flags & IPIT_PATCHES) !== 0;
  const hasVolumes = (entry.flags & IPIT_VOLUMES) !== 0;
  const guard = pitchExtGuard(inst, { base: hasBase, table: hasTable, patches: hasPatches, volumes: hasVolumes });
  if (guard === null) return false;
  if (hasVolumes && entry.volumes.length !== inst.metaEntryCount) return false;
  if (hasTable && entry.table.length !== inst.metaEntryCount * 3) return false;
  if (hasPatches && entry.patches.length !== (inst.extraPatches?.length ?? 0) * 3) return false;
  if (guard !== entry.guard) return false;

  if (hasBase) {
    inst.dSampleDetune = pitchExtDelta(entry.base[0]);
    inst.dPitchPanCentre = pitchExtDelta(entry.base[1]);
    if (inst.opl !== null) inst.opl.dPartnerDetune = pitchExtDelta(entry.base[2]);
    if (inst.formant !== null) {
      inst.formant.dRefNote = pitchExtDelta(entry.base[2]);
      if (inst.lyric) inst._refreshLyric();
    }
  }
  if (hasTable) {
    for (const l of inst.metaLayers) {
      const b = l.srcIndex * 3;
      l.dDetune = pitchExtDelta(entry.table[b]);
      l.dLo = pitchExtDelta(entry.table[b + 1]);
      l.dHi = pitchExtDeltaHigh(entry.table[b + 2]);
    }
  }
  if (hasPatches) {
    inst.extraPatches.forEach((p, i) => {
      p.dLo = pitchExtDelta(entry.patches[i * 3]);
      p.dHi = pitchExtDeltaHigh(entry.patches[i * 3 + 1]);
      p.dDetune = pitchExtDelta(entry.patches[i * 3 + 2]);
    });
  }
  if (hasVolumes) {
    for (const l of inst.metaLayers) {
      l.vLo = entry.volumes[l.srcIndex] & 3;
      l.vHi = (entry.volumes[l.srcIndex] >> 2) & 3;
    }
  }
  return true;
}

/** Layers a 256-byte metainstrument record can hold: byte 0 flags + byte 1
 *  count + bytes 2..3 sentinel, then 10 bytes per layer. */
export const META_MAX_LAYERS = 25;

// ── Metainstrument tiers ──────────────────────────────────────────────────
// The type nibble is split into two tiers, and the split is the whole of the
// recursion rule (§7.4):
//
//   0…7    HIGH META — a kind assembled out of something else: Layered (0),
//          Formant (1), FM (4). Its table, or its glottal source, names
//          SOURCES it sounds through.
//   8…13   LOW META — a kind that is a sound generator of its own, standing
//          where an ordinary instrument's sample stands: OPL (8), PSG (9).
//          It holds no table and names nothing, so it cannot recurse.
//   14, 15 RESERVED.
//
// A high meta MUST be able to take a low meta as a source — as a layer, as an
// operator, as a formant's glottal source — exactly as it takes an ordinary
// instrument. A high meta never takes a high meta, with the one exception the
// format has always had: a layer may name a formant instrument, which has no
// table and so cannot recurse either.
//
// The two words are the code's own. The format and the manual speak of the
// kinds by name.
export const META_TIER_NONE = -1;     // an ordinary instrument
export const META_TIER_HIGH = 0;
export const META_TIER_LOW = 1;
export const META_TIER_RESERVED = 2;
export const META_HIGH_FIRST = 0;
export const META_HIGH_LAST = 7;
export const META_LOW_FIRST = 8;
export const META_LOW_LAST = 13;

/** The tier a type nibble belongs to. */
export function metaTierOf(type) {
  const t = type & 0x0f;
  if (t <= META_HIGH_LAST) return META_TIER_HIGH;
  if (t <= META_LOW_LAST) return META_TIER_LOW;
  return META_TIER_RESERVED;
}

// ── Metainstrument types (record byte 0, high nibble) ─────────────────────
/** Type 0 — LAYERED: every layer whose rectangle covers the trigger sounds on
 *  its own voice, mixed in parallel (§7.5). */
export const META_TYPE_LAYERED = 0;
/**
 * Type 1 — FORMANT (item 212): an ordinary instrument record whose sample is a
 * glottal source played through a vocal tract (formant.js, §7.6). Like the OPL
 * kind it has no table: bytes 0…3 are the header, the second pitch/filter slot
 * carries the tract, and the source's pool pointer — which the header took —
 * lives at the start of that block. `samplePtr` mirrors it, so everything that
 * reads or moves an instrument's sample sees the source as the sample it is.
 * `META_TYPE_FORMANT` itself is defined in formant.js.
 *
 * Type 4 — FM (item 159): the layer table becomes an OPERATOR RACK and the
 * bytes after it carry an RPN program saying how the operators feed each other.
 * The rack is one voice, not `n` of them: operator 0 sounds on the lane and
 * the rest are read by the program.
 */
export const META_TYPE_FM = 4;
/** Byte 0, bit 2 of a type-4 record: random phase (TAUD_FILE_FORMAT §7.7). */
export const META_FM_RANDOM_PHASE = 0x04;
/**
 * Type 8 — OPL (item 209): an ordinary instrument record with a YM3812 /
 * YMF262 channel in place of its sample (§7.8). No table: bytes 0…3 are the
 * Metainstrument header, every ordinary field after them keeps its meaning,
 * and the second pitch/filter envelope slot (bytes 197…250) carries the
 * patch. Not a layer table, so `isMeta` stays false and everything that asks
 * "is this an ordinary instrument?" — the trigger, the porta re-attack, the
 * envelope walkers — treats it as one; `isOpl` is what the renderer asks.
 * The first low-meta kind: a layer, an FM operator and a formant
 * instrument's glottal source may all be one.
 */
export const META_TYPE_OPL = 8;
/** A type-8 record's first four bytes: the type nibble, a reserved count
 *  byte, and the two `$FF` sentinels that make it a Metainstrument at all. */
export const OPL_RECORD_HEADER = Object.freeze([0x80, 0x00, 0xff, 0xff]);
/**
 * Type 9 — PSG: an ordinary instrument record with two programmable-sound-
 * generator oscillators in place of its sample (psg.js, §7.9). Laid out as
 * the OPL kind is: bytes 0…3 the header, every ordinary field after them
 * keeping its meaning, and the second pitch/filter slot (bytes 197…250)
 * carrying the patch. The second low-meta kind; `isPsg` is what the renderer
 * asks.
 */
export const META_TYPE_PSG = 9;
export const PSG_RECORD_HEADER = Object.freeze([0x90, 0x00, 0xff, 0xff]);

/**
 * Operators an FM rack can hold. The whole rack — 10 bytes an operator plus the
 * program — has to fit the 250 bytes a record has left between the header and
 * its last two bytes, so this is a floor on the room the program gets: 16
 * operators leave 90 bytes = 45 words, which is more than any 16-operator
 * algorithm needs (n pushes + n−1 combining operators + END = 32 words at the
 * very worst).
 */
export const FM_MAX_OPERATORS = 16;

/** Bytes of a 256-byte record the operator rack and its program share: 4…253.
 *  Byte 255 is every record's IMix id (item 217, §7.1) and byte 254 stays
 *  clear so a program word never straddles it. */
export const FM_BUDGET_BYTES = 250;

/** One past the last byte an FM program may occupy. */
export const FM_PROGRAM_END = 4 + FM_BUDGET_BYTES;

// ── RPN word classes (§7.7) ──────────────────────────────────────────────
// A word is read as (class, operand): the top nibble pair picks the class and
// the low 10 bits the operator it addresses. $FFxx is the operator space, which
// no operand word can collide with because an operand's index is 10-bit.
export const FM_WORD_OSC = 0x0000;  // $0000-$03FF — push operator n, free-running
export const FM_WORD_MOD = 0x0400;  // $0400-$07FF — push operator n, phase-modulated by TOS
export const FM_WORD_FB  = 0x0800;  // $0800-$0BFF — push operator n's PREVIOUS output (z-1)
export const FM_WORD_OP  = 0xff00;  // $FF00-$FFFE — a stack operator
export const FM_INDEX_MASK = 0x03ff;

/** Stack operators. Opcode = the word's low byte. */
export const FmOp = {
  ADD: 0xff00,   // pop b, a -> push a + b            (parallel carriers)
  MUL: 0xff01,   // pop b, a -> push a * b            (ring modulation)
  NEG: 0xff02,   // pop a    -> push -a               (inverted modulator)
  DUP: 0xff03,   // pop a    -> push a, a
  SWAP: 0xff04,  // pop b, a -> push b, a
  END: 0xffff,   // stop; the stack top is the patch's output
};

/**
 * True when operator 0 is a DSP-ONLY principal: the program ends by
 * multiplying everything above it by operator 0 (`$0000 $FF01`) and names it
 * nowhere else, so it shapes the finished patch and is not one of the
 * oscillators. That is the layout an editor's Easy Mode writes (a constant
 * whose envelope, filter and pan are the whole instrument's), and it is what
 * `S $Apsd` counts its operators past (§5.5.1; the engine's twin is fm.c
 * te_fm_principal_is_dsp).
 */
export function fmPrincipalIsDsp(program) {
  const n = program === null ? 0 : program.length;
  if (n < 3 || program[n - 1] !== FmOp.MUL || program[n - 2] !== FM_WORD_OSC) return false;
  for (let i = 0; i < n - 2; i++) {
    const w = program[i];
    if (w < FM_WORD_OP && (w & FM_INDEX_MASK) === 0) return false;
  }
  return true;
}

/** Deepest the evaluation stack may go. A program that pushes past it is
 *  invalid (buildFmProgram refuses it; the engine treats the overflow as END). */
export const FM_STACK_MAX = 16;

/**
 * The default algorithm for an `n`-operator rack: a straight modulation CHAIN,
 * operator n−1 into n−2 into … into 0, with 0 as the carrier. One push and
 * n−1 modulated pushes — the shape every FM patch starts life as.
 */
export function defaultFmProgram(n) {
  const count = Math.max(1, Math.min(n | 0, FM_MAX_OPERATORS));
  const out = [count - 1];
  for (let k = count - 2; k >= 0; k--) out.push(FM_WORD_MOD | k);
  return Uint16Array.from(out);
}

/**
 * How many stack cells a word pops and pushes — the whole of what validation
 * needs to know about it, and the reason an unknown word can be rejected rather
 * than guessed at. Returns null for a word that is not a legal operand or
 * operator against a rack of `opCount` operators.
 */
export function fmWordArity(word, opCount) {
  const w = word & 0xffff;
  if (w >= FM_WORD_OP) {
    switch (w) {
      case FmOp.ADD: case FmOp.MUL: return { pop: 2, push: 1 };
      case FmOp.NEG: return { pop: 1, push: 1 };
      case FmOp.DUP: return { pop: 1, push: 2 };
      case FmOp.SWAP: return { pop: 2, push: 2 };
      default: return null; // END is handled by the caller; the rest is reserved
    }
  }
  const idx = w & FM_INDEX_MASK;
  if (idx >= opCount) return null;
  switch (w & ~FM_INDEX_MASK) {
    case FM_WORD_OSC: case FM_WORD_FB: return { pop: 0, push: 1 };
    case FM_WORD_MOD: return { pop: 1, push: 1 };
    default: return null;
  }
}

/**
 * Read the RPN program packed at byte `off` of a type-4 record and hand back
 * its words WITHOUT the END terminator, or null when it does not parse.
 *
 * Rejecting outright is deliberate. An FM rack whose algorithm is half-read is
 * not a patch that sounds a bit wrong — it is a stack machine running on
 * whatever the record's tail happened to hold, so the engine treats a program
 * it cannot verify as no program at all and the instrument stays silent.
 */
export function decodeFmProgram(b, off, opCount) {
  const words = [];
  let depth = 0;
  let ended = false;
  for (let o = off; o + 2 <= FM_PROGRAM_END; o += 2) {
    const w = (b[o] & 0xff) | ((b[o + 1] & 0xff) << 8);
    if (w === FmOp.END) { ended = true; break; }
    const arity = fmWordArity(w, opCount);
    if (arity === null) return null;
    if (depth < arity.pop) return null;                    // stack underflow
    depth += arity.push - arity.pop;
    if (depth > FM_STACK_MAX) return null;                 // stack overflow
    words.push(w);
  }
  // A program that fills its area to the last byte ends there; one that stops
  // early must say so, or the words after it are being ignored by accident.
  if (!ended && off + words.length * 2 + 2 <= FM_PROGRAM_END) return null;
  return depth >= 1 ? Uint16Array.from(words) : null;
}

/** Bytes an `n`-operator rack with a `words`-word program occupies of the 250 —
 *  the END terminator counted, because the record has to carry it too. */
export function fmRecordBytes(n, words) {
  return n * 10 + (words + 1) * 2;
}

/**
 * Pack a 256-byte metainstrument record — the byte-inverse of loadRecord's meta
 * branch. `layers` are makeMetaLayer shapes; layer 0 is the FOREGROUND layer and
 * the rest spawn as background children (trigger.c triggerMetaOrNote). Layers
 * beyond the type's capacity are dropped.
 *
 * A layer child must NOT itself be a metainstrument: triggerMetaOrNote resolves
 * layers through triggerNote, which never re-enters the meta branch, so a nested
 * meta's record would be read as sample fields.
 *
 * `type` picks the metainstrument kind (§7.4). META_TYPE_FM makes `layers` an
 * OPERATOR RACK and appends `program` — the RPN algorithm — after it, terminated
 * by END. Program words past the 250-byte budget are dropped, which is why the
 * editor keeps a memory meter: the rack and the algorithm share one record.
 */
export function buildMetaRecord(layers, {
  strict = false, percussion = false, type = META_TYPE_LAYERED, program = null, imixId = 0,
  easy = false, randomPhase = false,
} = {}) {
  const fm = type === META_TYPE_FM;
  const use = layers.slice(0, fm ? FM_MAX_OPERATORS : META_MAX_LAYERS);
  const b = new Uint8Array(256);
  // samplePtr bit 31 is the Metainstrument sentinel (§7), and a writer puts
  // $FFFF in the high 16 bits, as every record before item 427 has; the low
  // bytes carry the flags (byte 0) and the layer count (byte 1) instead.
  // Bit 0: strict layering (type 0) or Easy Mode (type 4) — one bit, two kinds.
  // Bit 2, in a rack only: random phase (§7.7) — every trigger starts the
  // patch a random fraction of a period into its sound.
  b[0] = ((type & 0x0f) << 4) | ((fm ? easy : strict) ? 0x01 : 0) | (percussion ? 0x02 : 0) |
    (fm && randomPhase ? META_FM_RANDOM_PHASE : 0);
  b[1] = use.length & 0xff;
  b[2] = 0xff;
  b[3] = 0xff;
  let o = 4;
  for (const l of use) {
    const idx = l.instIdx & 0x3ff;
    const det = l.detune & 0xffff; // two's complement round-trips
    b[o] = idx & 0xff;
    b[o + 1] = l.mixOctet & 0xff;
    b[o + 2] = det & 0xff;
    b[o + 3] = (det >>> 8) & 0xff;
    b[o + 4] = l.pitchStart & 0xff;
    b[o + 5] = (l.pitchStart >>> 8) & 0xff;
    b[o + 6] = l.pitchEnd & 0xff;
    b[o + 7] = (l.pitchEnd >>> 8) & 0xff;
    // Layer inst index bits 8..9 ride in the vol-start byte's top two bits.
    b[o + 8] = (l.volStart & 0x3f) | (((idx >>> 8) & 0x3) << 6);
    // …and the fixed-pitch flag in the vol-end byte's bit 6, which is where a
    // layer (item 179) or an operator (item 278) says its pitch is its own.
    b[o + 9] = (l.volEnd & 0x3f) | (l.fixedPitch ? META_LAYER_FIXED_PITCH : 0);
    o += 10;
  }
  if (fm) {
    const prog = program === null ? defaultFmProgram(use.length) : program;
    // The END word is the packer's, not the caller's: a program is a word LIST
    // everywhere above this line, and the terminator only exists because the
    // record's tail has to say where the algorithm stops.
    for (const w of prog) {
      if ((w & 0xffff) === FmOp.END || o + 4 > FM_PROGRAM_END) break;
      b[o] = w & 0xff;
      b[o + 1] = (w >>> 8) & 0xff;
      o += 2;
    }
    if (o + 2 <= FM_PROGRAM_END) { b[o] = 0xff; b[o + 1] = 0xff; }
  }
  // Byte 255 is the instrument's IMix block (item 217): a repack of an
  // existing metainstrument hands it back, or the edit would drop the chain.
  b[255] = imixId & 0xff;
  return b;
}

/**
 * A whole type-8 record around a 54-byte OPL patch block (§7.8): the header,
 * the patch where the second pitch/filter envelope would be, and an ordinary
 * instrument's neutral defaults everywhere else — no envelopes, full global
 * volume, centre pan, the filter open, full default note volume, the tracker
 * C2SPD. `fields` overrides any of them by name: {rate, detune, nna, fadeout,
 * pan, percussion, globalVolume, noteVolume}.
 */
export function buildOplRecord(block, fields = {}) {
  return buildChipRecord(OPL_RECORD_HEADER, block, OPL_BLOCK_START, OPL_BLOCK_LEN, fields);
}

/** A whole type-9 record around a 54-byte PSG patch block (§7.9), with
 *  buildOplRecord's defaults and overrides. */
export function buildPsgRecord(block, fields = {}) {
  return buildChipRecord(PSG_RECORD_HEADER, block, PSG_BLOCK_START, PSG_BLOCK_LEN, fields);
}

function buildChipRecord(header, block, blockStart, blockLen, {
  rate = 8363, detune = 0, nna = 1, fadeout = 0, pan = 0x80, percussion = false,
  globalVolume = 0xff, noteVolume = 0xff,
} = {}) {
  const r = new Uint8Array(256);
  for (let i = 0; i < 4; i++) r[i] = header[i];
  r[6] = rate & 0xff; r[7] = (rate >>> 8) & 0xff;
  r[14] = percussion ? 0x10 : 0;
  for (let i = 0; i < 25; i++) r[21 + 2 * i] = 0x3f;   // vol env nodes (absent)
  for (let i = 0; i < 25; i++) r[71 + 2 * i] = 0x80;   // pan env nodes (absent)
  for (let i = 0; i < 25; i++) r[121 + 2 * i] = 0x80;  // pitch/filter nodes (absent)
  r[171] = globalVolume & 0xff;
  r[172] = fadeout & 0xff;
  r[173] = (fadeout >>> 8) & 0x0f;
  r[177] = pan & 0xff;
  r[178] = 0x00; r[179] = 0x50;                         // pitch-pan centre C4
  r[182] = 0xff;                                        // filter open
  const d = detune & 0xffff;
  r[184] = d & 0xff; r[185] = (d >>> 8) & 0xff;
  r[186] = (nna & 3) | (((nna >>> 2) & 1) << 5);
  r[196] = noteVolume & 0xff;
  r.set(block.subarray(0, blockLen), blockStart);
  return r;
}

/**
 * A whole type-1 record around a 54-byte tract block (§7.6): the header, the
 * source sample's fields where an ordinary sample's are, the block where the
 * second pitch/filter envelope would be, and an ordinary instrument's neutral
 * defaults elsewhere. `src` = {ptr, len, rate, playStart, loopStart, loopEnd,
 * loopMode}; the block's own pointer bytes are overwritten with `src.ptr`.
 * `fields` overrides the rest by name, as buildOplRecord's do; `sourceInst`
 * names an OPL instrument to sing with in place of the sample.
 */
export function buildFormantRecord(block, src, {
  detune = 0, nna = 0, fadeout = 0, pan = 0x80, percussion = false,
  globalVolume = 0xff, noteVolume = 0xff, dct = 0, dca = 0, sourceInst = 0,
} = {}) {
  const r = new Uint8Array(256);
  for (let i = 0; i < 4; i++) r[i] = FORMANT_RECORD_HEADER[i];
  // The source instrument (§7.6), 0 for the sample: bits 8…9 in byte 0's two
  // low bits, bits 0…7 in byte 1.
  r[0] |= (sourceInst >>> 8) & 0x03;
  r[1] = sourceInst & 0xff;
  const w16 = (o, v) => { r[o] = v & 0xff; r[o + 1] = (v >>> 8) & 0xff; };
  w16(4, src.len ?? 0);
  w16(6, src.rate ?? 0);
  w16(8, src.playStart ?? 0);
  w16(10, src.loopStart ?? 0);
  w16(12, src.loopEnd ?? 0);
  r[14] = ((src.loopMode ?? 1) & 0x07) | (percussion ? 0x10 : 0);
  for (let i = 0; i < 25; i++) r[21 + 2 * i] = 0x3f;   // vol env nodes (absent)
  for (let i = 0; i < 25; i++) r[71 + 2 * i] = 0x80;   // pan env nodes (absent)
  for (let i = 0; i < 25; i++) r[121 + 2 * i] = 0x80;  // pitch/filter nodes (absent)
  r[171] = globalVolume & 0xff;
  r[172] = fadeout & 0xff;
  r[173] = (fadeout >>> 8) & 0x0f;
  r[177] = pan & 0xff;
  r[178] = 0x00; r[179] = 0x50;                         // pitch-pan centre C4
  r[182] = 0xff;                                        // filter open
  const d = detune & 0xffff;
  r[184] = d & 0xff; r[185] = (d >>> 8) & 0xff;
  r[186] = (nna & 3) | (((nna >>> 2) & 1) << 5);
  r[195] = packDupCheck(dct, dca);
  r[196] = noteVolume & 0xff;
  r.set(block.subarray(0, FORMANT_BLOCK_LEN), FORMANT_BLOCK_START);
  const p = src.ptr ?? 0;
  r[FORMANT_BLOCK_START] = p & 0xff;
  r[FORMANT_BLOCK_START + 1] = (p >>> 8) & 0xff;
  r[FORMANT_BLOCK_START + 2] = (p >>> 16) & 0xff;
  return r;
}

/** Duplicate Check Type 4 (item 216): every note arriving on the lane. */
export const DCT_LANE = 4;

/**
 * Byte 195, the Duplicate Check (§7.1): `0b AATT aatt`. The Type nibble is
 * TTtt and the Action nibble AAaa, each split so that its LOW two bits sit
 * where the two-bit field always sat (bits 0-1 and 2-3) — a record written
 * before the nibbles existed reads exactly as it did.
 */
export function packDupCheck(type, action) {
  return (type & 0x03) | ((action & 0x03) << 2) | ((type & 0x0c) << 2) | ((action & 0x0c) << 4);
}

/**
 * 256-byte instrument record (terranmon.txt:2001+). See AudioAdapter.kt:5322-5376
 * for the full byte layout. Envelopes have LOOP (always-active wrap) and SUSTAIN
 * (key-on-only wrap) words; playback priority is Impulse Tracker's (IT_MUSIC.ASM UpdateEnvelope).
 */
export class TaudInst {
  constructor(index) {
    this.index = index;

    this.samplePtr = 0;
    this.sampleLength = 0;
    this.samplingRate = 0;
    this.samplePlayStart = 0;
    this.sampleLoopStart = 0;
    this.sampleLoopEnd = 0;
    this.loopMode = 0;            // byte 14: bits 0-1 mode, bit 2 sustain, bit 4 percussion,
                                  //          bit 5 spatial azimuth MSB (#998),
                                  //          bit 6 8-bit volume envelopes (INST_VOLENV8)
    this.volEnvLoop = 0;          // bytes 15-16 (LOOP word)
    this.panEnvLoop = 0;          // bytes 17-18
    this.pfEnvLoop = 0;           // bytes 19-20
    this.instGlobalVolume = 0xff;
    this.volEnvelopes = makeEnv(0x3f);
    this.panEnvelopes = makeEnv(0x80);
    this.pfEnvelopes = makeEnv(0x80);
    this.volumeFadeoutLow = 0;
    this.fadeoutHigh = 0;
    this.volumeSwing = 0;
    this.vibratoSpeed = 0;
    this.vibratoSweep = 0;
    this.defaultPan = 0x80;
    this.pitchPanCentre = 0x5000;
    // The pitch extension of sampleDetune and pitchPanCentre (§9.18), and the
    // `IPit` entry they came from (applyPitchExt); 0 and null without one.
    this.dSampleDetune = 0;
    this.dPitchPanCentre = 0;
    this.pitchExtEntry = null;
    this.metaEntryCount = 0;
    this.pitchPanSeparation = 0;
    this.panSwing = 0;
    this.defaultCutoff = 0xff;
    this.defaultResonance = 0;    // matches Kotlin secondary-ctor default order
    this.sampleDetune = 0;
    this.instrumentFlag = 0;
    this.vibratoDepth = 0;
    this.vibratoRate = 0;
    this.volEnvSustainWord = 0;
    this.panEnvSustainWord = 0;
    this.pfEnvSustainWord = 0;
    this.dupCheckFlag = 0;
    this.defaultNoteVolume = 0;   // byte 196; 0 = legacy fall back to 0x3F
    this.pf2EnvLoop = 0;          // bytes 197-198
    this.pf2EnvSustainWord = 0;   // bytes 199-200
    this.pf2Envelopes = makeEnv(0x80); // bytes 201-250

    // Reserved padding at offsets 251..255; note the Kotlin indexing quirk:
    // getByte(252..255) reads reserved[offset-251] (reserved[0] unused), and
    // defaultCutoff16/defaultResonance16 read reserved[1]/reserved[2].
    this.reserved = new Uint8Array(5);
    this.initialAttenOctet = 0;   // byte 251; 0 = unity sentinel

    // Runtime notefx 5/6 overrides (-1 = none).
    this.cutoffOverride = -1;
    this.resonanceOverride = -1;

    // Ixmp patches (null when none uploaded), and their entry's mode (§9.10).
    this.extraPatches = null;
    this.patchMode = PATCH_MODE_FIRST;

    // Metainstrument state.
    this.metaLayers = null;
    this.metaRaw = null;          // verbatim 256-byte record for lossless capture
    this.metaStrict = false;
    this.metaType = META_TYPE_LAYERED; // record byte 0's high nibble (§7.4)
    // FM rack (type 4, item 159): the RPN algorithm packed after the operator
    // table, END-terminated and already validated by decodeFmProgram — null for
    // every other type AND for an FM record whose program does not parse, which
    // is what makes the instrument silent rather than unpredictable.
    this.fmProgram = null;
    // OPL (type 8, item 209): the patch block's raw 54 bytes and its decoded
    // form, or null for every other instrument. The decoded patch is updated
    // IN PLACE on every write, so a sounding voice hears an edit at once.
    this.oplRaw = null;
    this.opl = null;
    // PSG (type 9): the patch block's raw 54 bytes and its decoded form, or
    // null for every other instrument. Decoded in place, as OPL's is; the
    // decoded patch also carries the run-time overlay S $Axxx writes.
    this.psgRaw = null;
    this.psg = null;
    // Formant instrument (type 1, item 212): the tract block's raw 54 bytes and its
    // decoded form, or null for every other instrument. Updated in place, as
    // OPL's is. Bytes 0…2 of the raw block are NOT authoritative — the source
    // pointer is `samplePtr`, and the block reads it from there.
    this.formantRaw = null;
    this.formant = null;
    // Lyric instrument (item 280): the instrument's `ILyr` entry as the host
    // installed it (Engine.setLyrics), kept across record loads, and — while
    // the record is a formant instrument — one FormantPatch per syllable
    // (formant.js lyricSyllable), refreshed in place whenever the record
    // changes. Null for every instrument without lyrics.
    this.lyricEntry = null;
    // The release instrument the `IRel` section gives this one (§9.22), 0 for
    // none — attached by the editor's Document, which checks the guard.
    this.releaseSlot = 0;
    this.lyric = null;
    this._lyricRecipes = null;

    // Invert loop (S $F0xx) XOR bit-mask over the loop region.
    this.invertMask = null;

    // Sample modification (items 130, 152, 153, notefx 2 / 3) — ONE per
    // instrument: the opcodes are the same command, `2` inverting which side of
    // the region is touched. The extent is a FRACTION of the sounding voice's
    // loop region (item 153), so it means the same thing whatever is loaded and
    // wherever an Ixmp patch moves the loop; combBits -1 = solid. Only the
    // ACTIVE operation's accumulator is ever non-zero.
    this.modOp = 0;               // MOD_OFF
    this.modInvert = false;       // notefx 2: the region is what is NOT touched
    this.modFrom = 0;             // extent, as a fraction of the domain
    this.modTo = 1;
    this.modCombBits = -1;        // comb: the extent cut into 2^(n+1) chunks
    this.modCombOdd = false;      // ...keeping the odd ones ($Ex) or the even ($Fx)
    this.modMask = null;          // MOD_INVERT: one bit per sample byte
    this.modRot = 0;              // MOD_ROL*/MOD_JUMP*: byte displacement
    this.modSub = 0;              // MOD_SUB*: running subtrahend, 0..255
    this.modScatter = 0;          // MOD_RND*: per-byte throw, in bytes (0 = off)
    this.modSeed = 0;             // MOD_RND*: this step's scramble
    this.modOn = false;           // hot-path guard: does it change any byte yet?
    this.modEpoch = 0;            // bumped whenever the GEOMETRY moves, so a
                                  // voice's resolved view knows to rebuild
    // The state the last step replaced, for the anti-click crossfade (item
    // 153.5): for MOD_XFADE_SAMPLES output samples a voice reads both mappings.
    this.modPrevRot = 0;
    this.modPrevSub = 0;
    this.modPrevScatter = 0;
    this.modPrevSeed = 0;

    // Argument extension (item 162): notefx 2/3 paired with `:`. Mutually
    // exclusive with modOp above — writing either clears the other (see
    // setModOp/setModOpExt) — so every field below is only ever live while
    // modOpExt is non-zero. $se's own extent/comb (modFrom/modTo/modCombBits)
    // is shared with the classic path; everything here is the extended-only
    // remainder: $f's sub-range, the step counter it alternates on, and the
    // wider operation table's own accumulators. modRot/modSub/modScatter/
    // modSeed above are reused as-is for the extended rotate/jump/scatter/
    // sub/add kinds (see samplemod.c te_decode_ext_op) rather than duplicated.
    this.modOpExt = 0;            // 0x000..0xFFF, 0 = off ($xuu)
    this.modF = 0;                 // $f sub-range modifier
    this.modStepIndex = 0;        // counts steps, for $f's A-D alternation
    this.modXor = 0;               // xor / "simply invert" (103) / NOT (920) accumulator
    this.modPrevXor = 0;
    this.modBitRot = 0;            // 90x/91x: net bit-rotation, mod 8 (no crossfade)
    this.modBitPermIdx = 0;        // 921-927: which permutation (920 folds into modXor)
    this.modBitPermOn = false;     // toggled each step (an involution applied twice is identity)
    this.modExtSwapA = -1;         // 160: swapped byte-pair addresses (no crossfade)
    this.modExtSwapB = -1;
    this.modExtMirror = false;     // 104: reverse, toggled each step (no crossfade)
    // 102/12x: this instrument's own funk-repeat walk — an ABSOLUTE SAMPLE
    // BYTE POSITION (like Z $Ffxx's voice.funkWalk/funkPos, -1 = never
    // walked), NOT bounded to the resolved region: the formal Funk Repeat
    // spec moves the loop itself through the whole physical sample, replen
    // (the region's own length) at a time. modFunkWalk is the deterministic
    // grid position; modFunkPos is this step's pointer WITH $12x's jitter
    // added — latched into a sounding voice's own modFunkWindow only when
    // that voice's loop actually wraps (sampler.c advanceSamplePos), same
    // as Z's funkPos -> funkWindow latch.
    this.modFunkWalk = -1;
    this.modFunkPos = -1;
    this.modFunkLen = 0;          // this step's window width (= dl, the resolved
                                   // region's own length) — stashed here because
                                   // sampler.c's advanceSamplePos runs on the
                                   // per-sample clock and must not re-resolve
                                   // modGeom itself to find it
  }

  get sampleLoopSustain() { return (this.loopMode & 0x04) !== 0; }
  /** Byte 14 bit 6: this instrument's volume envelopes — its own and its Ixmp
   *  patches' — hold 0…255 rather than 0…63 (file format §7.2). */
  get volEnv8() { return (this.loopMode & INST_VOLENV8) !== 0; }
  get isPercussion() {
    return this.metaRaw !== null
      ? (this.metaRaw[0] & 0x02) !== 0
      : (this.loopMode & 0x10) !== 0;
  }
  /**
   * The instrument's default position as a 9-bit azimuth (#998): record byte
   * 177 is its LOW byte and byte 14's bit 5 (`A`) the ninth — exactly the
   * relationship `S $8xxx` has with the legacy pan byte, which is what makes
   * this backwards compatible. An old file has bit 5 clear, so its pan lands on
   * the front arc it always meant, and a stereo song reads byte 177 alone.
   */
  get defaultAzimuth() {
    return ((this.loopMode & 0x20) !== 0 ? 256 : 0) | (this.defaultPan & 0xff);
  }
  /** Default elevation (#998), record byte 254, signed. Spatial songs only. */
  get defaultElevation() {
    const b = this.reserved[3] & 0xff; // byte 254 → reserved[254 − 251]
    return b >= 0x80 ? b - 256 : b;
  }
  /**
   * New Note Action — the FIVE-value `Nnn` field of byte 186, bits 0-1 with
   * bit 5 as its high bit (TAUD_FILE_FORMAT §byte 186):
   *
   *   0 = note off · 1 = note cut · 2 = continue · 3 = note fade · 4 = KEY LIFT
   *
   * Key lift is Taud's own fifth action beside ImpulseTracker's four — a note
   * off that releases the envelope the way a MIDI key release does — and it is
   * **NOT a flag on the other four**. Reading bit 5 separately mints
   * combinations the format does not define ("note cut with key lift"), which
   * an editor cannot show and a writer has no way to mean. Values 5…7 are
   * undefined and read as note off, the same answer the field's zero gives.
   */
  get newNoteAction() {
    const n = (this.instrumentFlag & 0x03) | (((this.instrumentFlag >>> 5) & 1) << 2);
    return n <= 4 ? n : 0;
  }
  /** Key lift is New Note Action 4, and this is the question every key-off
   *  asks — the pattern's key-off word, an NNA ghost's release, a Duplicate
   *  Check note-off, past-note off (spec §7.3). */
  get nnaKeyLift() { return this.newNoteAction === 4; }
  /** Byte 186 bit 6 — what Q's retrigger does to the sound it restarts:
   *  clear = cut it in place (the restart itself, ImpulseTracker's Q), set =
   *  hand it to the background pool as the New Note Action says, the way the
   *  next note would (spec §5.3 step 13). */
  get retrigFollowsNna() { return (this.instrumentFlag & 0x40) !== 0; }
  /** The auto-vibrato waveform, an LFO_WAVE code (HALF included). */
  get vibratoWaveform() { return vibWaveOfFlag(this.instrumentFlag); }
  get sampleDetuneSigned() {
    const v = this.sampleDetune & 0xffff;
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  /** Byte 195's two nibbles, `0b AATT aatt` (packDupCheck). */
  get duplicateCheckType() { return (this.dupCheckFlag & 0x03) | ((this.dupCheckFlag >>> 2) & 0x0c); }
  get duplicateCheckAction() { return ((this.dupCheckFlag >>> 2) & 0x03) | ((this.dupCheckFlag >>> 4) & 0x0c); }
  /** byte 173 bit 4: false = ImpulseTracker filter units, true = SoundFont. */
  get filterSfMode() { return ((this.fadeoutHigh >>> 4) & 1) !== 0; }
  /** The fade-out waits for the volume envelope's end (engine spec §7.6). */
  get fadeWaits() { return ((this.fadeoutHigh >>> 5) & 1) !== 0; }
  get isMeta() { return this.metaLayers !== null; }
  /** True for a type-4 rack: the layer table is an OPERATOR rack read by
   *  `fmProgram`, not a set of parallel layers (§7.7). */
  get isFm() { return this.metaLayers !== null && this.metaType === META_TYPE_FM; }
  /** True for a type-8 OPL instrument: the chip in place of the sample (§7.8). */
  get isOpl() { return this.opl !== null; }
  /** True for a type-9 PSG instrument: two oscillators in place of the sample (§7.9). */
  get isPsg() { return this.psg !== null; }
  /** The chip patch a high meta sounds this instrument through when it takes
   *  it as a source — the OPL or the PSG patch — or null for anything else. */
  get chipPatch() { return this.opl ?? this.psg; }
  /** True for a type-1 formant instrument: the sample through a vocal tract (§7.6). */
  get isFormant() { return this.formant !== null; }
  /** The instrument's tier (the block at META_TIER_*): NONE for an ordinary
   *  instrument, else the tier of its type nibble. */
  get metaTier() {
    if (this.opl !== null || this.psg !== null) return META_TIER_LOW;
    if (this.formant !== null) return META_TIER_HIGH;
    if (this.metaLayers !== null) return metaTierOf(this.metaType);
    return META_TIER_NONE;
  }
  get isHighMeta() { return this.metaTier === META_TIER_HIGH; }
  get isLowMeta() { return this.metaTier === META_TIER_LOW; }
  /**
   * Every instrument this one names as a source, as 10-bit slots in record
   * order: a table's layers or operators (a muted operator, index 0, left out),
   * and a formant instrument's chip source. What everything that follows
   * instrument references — renumbering, deleting, cleanup, an import's closure
   * — walks, so a new kind of source is followed everywhere at once.
   */
  get sourceSlots() {
    const out = [];
    if (this.metaLayers !== null) {
      for (const l of this.metaLayers) if (l.instIdx >= 1) out.push(l.instIdx & 0x3ff);
    }
    if (this.formant !== null && this.formant.srcInst >= 1) out.push(this.formant.srcInst);
    return out;
  }
  /**
   * Every instrument this one needs in order to sound as it does: its sources
   * (sourceSlots) and its release instrument (§9.22). What reachability walks —
   * cleanup, an export's or an import's closure, a delete's orphans, the
   * instrument list's children — where sourceSlots is what the RECORD names.
   */
  get linkedSlots() {
    const out = this.sourceSlots;
    if (this.releaseSlot >= 1) out.push(this.releaseSlot & 0x3ff);
    return out;
  }

  get defaultCutoff16() {
    if (this.cutoffOverride >= 0) return this.cutoffOverride;
    return this.filterSfMode
      ? ((this.defaultCutoff & 0xff) << 8) | (this.reserved[1] & 0xff)
      : this.defaultCutoff;
  }
  get defaultResonance16() {
    if (this.resonanceOverride >= 0) return this.resonanceOverride;
    return this.filterSfMode
      ? ((this.defaultResonance & 0xff) << 8) | (this.reserved[2] & 0xff)
      : this.defaultResonance;
  }

  /** The patch a trigger sounds on its FIRST turn (§9.11): the first ordinary
   *  patch whose pitch+volume rectangle contains it, else the first fallback
   *  patch that does, else null. In first-match mode it is the only one; in
   *  round robin or random it is one of `resolvePatches`. */
  resolvePatch(noteVal, rowVolume) {
    return this.resolvePatches(noteVal, rowVolume)[0] ?? null;
  }

  /** Every patch a trigger may sound (§9.11): its alternatives — the ordinary
   *  patches that contain it, in list order; only the first in first-match
   *  mode — or, with none, the first fallback patch that contains it. The C
   *  engine's rule (inst.c `alternatives`). */
  resolvePatches(noteVal, rowVolume) {
    const patches = this.extraPatches;
    // An OPL instrument and a formant instrument have no keyboard map (§7.8, §7.6):
    // a list a project carries for either is ignored on every path.
    if (patches === null || this.opl !== null || this.psg !== null || this.formant !== null) return [];
    const out = [];
    let fallback = null;
    for (const p of patches) {
      if (!(pitchInRange(noteVal, p.pitchStart, p.dLo, p.pitchEnd, p.dHi) &&
          volInRange(rowVolume, p.volumeStart, p.vLo, p.volumeEnd, p.vHi))) continue;
      if (p.fallback) { fallback ??= p; continue; }
      out.push(p);
      if (this.patchMode === PATCH_MODE_FIRST) break;
    }
    return out.length > 0 ? out : fallback !== null ? [fallback] : [];
  }

  /** All meta layers whose rectangle contains the trigger, in record order. */
  resolveMetaLayers(noteVal, rowVolume) {
    const layers = this.metaLayers;
    if (layers === null) return [];
    return layers.filter(
      (l) => pitchInRange(noteVal, l.pitchStart, l.dLo, l.pitchEnd, l.dHi) &&
             volInRange(rowVolume, l.volStart, l.vLo, l.volEnd, l.vHi)
    );
  }

  /**
   * The IMix block this instrument's voices mix through (item 217, byte 255;
   * 0 = none). Every kind of record keeps the byte: a metainstrument in its
   * verbatim record, every other kind in the reserved tail.
   */
  get imixId() { return this.metaRaw !== null ? this.metaRaw[255] : this.reserved[4]; }
  set imixId(v) {
    if (this.metaRaw !== null) this.metaRaw[255] = v & 0xff;
    else this.reserved[4] = v & 0xff;
  }

  /** Load a full 256-byte record; detects the Metainstrument sentinel
   *  (samplePtr bit 31, file format §7; writers put $FFFF in the high half) and parses its layer table — which for
   *  a type-4 record is an operator rack followed by an RPN program (§7.7). */
  loadRecord(b) {
    this.cutoffOverride = -1;
    this.resonanceOverride = -1;
    const sp = ((b[0] & 0xff) | ((b[1] & 0xff) << 8) | ((b[2] & 0xff) << 16)) + (b[3] & 0xff) * 0x1000000;
    if ((b[3] & 0x80) !== 0 && ((b[0] >>> 4) & 0x0f) === META_TYPE_OPL) {
      this.loadOplRecord(b);
    } else if ((b[3] & 0x80) !== 0 && ((b[0] >>> 4) & 0x0f) === META_TYPE_PSG) {
      this.loadPsgRecord(b);
    } else if ((b[3] & 0x80) !== 0 && ((b[0] >>> 4) & 0x0f) === META_TYPE_FORMANT) {
      this.loadFormantRecord(b);
    } else if ((b[3] & 0x80) !== 0) {
      this.oplRaw = null;
      this.opl = null;
      this.psgRaw = null;
      this.psg = null;
      this.formantRaw = null;
      this.formant = null;
      const type = (b[0] >>> 4) & 0x0f;
      const fm = type === META_TYPE_FM;
      const rawCount = (sp >>> 8) & 0xff; // byte 1 = layer / operator count
      const count = fm ? Math.min(rawCount, FM_MAX_OPERATORS) : rawCount;
      const layers = [];
      let o = 4;
      for (let n = 0; n < count; n++) {
        if (o + 10 > b.length) break;
        // 10-bit layer inst index: low 8 in byte 0, bits 8..9 in bits 6..7 of vol-start (+8).
        const instIdx = (b[o] & 0xff) | (((b[o + 8] >>> 6) & 0x3) << 8);
        const mixOctet = b[o + 1] & 0xff;
        const detRaw = (b[o + 2] & 0xff) | ((b[o + 3] & 0xff) << 8);
        // A fixed-pitch entry's detune field is an unsigned NOTE WORD, not a
        // signed offset — a layer's detune (item 179) or an operator's
        // frequency ratio (item 278) — so the sign conversion has to know
        // which it is looking at.
        const fixedPitch = (b[o + 9] & META_LAYER_FIXED_PITCH) !== 0;
        const detune = fixedPitch ? detRaw : (detRaw >= 0x8000 ? detRaw - 0x10000 : detRaw);
        const pStart = (b[o + 4] & 0xff) | ((b[o + 5] & 0xff) << 8);
        const pEnd = (b[o + 6] & 0xff) | ((b[o + 7] & 0xff) << 8);
        const vStart = b[o + 8] & 0x3f;
        const vEnd = b[o + 9] & 0x3f;
        const usable = instIdx >= 1 && instIdx <= 1023 && instIdx !== this.index;
        // A layered record DROPS an unusable layer; an FM rack MUTES it in
        // place, because the program addresses operators by POSITION and
        // compacting the rack would rewire the algorithm under it.
        if (usable || fm) {
          const layer = makeMetaLayer(usable ? instIdx : 0, mixOctet, detune,
            pStart, pEnd, vStart, vEnd, fixedPitch);
          layer.rawOffset = o; // metaRaw byte offset of this layer (editors target it)
          layer.srcIndex = n;  // which entry of the record it is (a Layered record drops some)
          layers.push(layer);
        }
        o += 10;
      }
      this.metaEntryCount = (o - 4) / 10; // every entry read, usable or not: what an `IPit` guard covers
      this.metaLayers = layers.length === 0 ? null : layers;
      this.metaRaw = this.metaLayers !== null ? Uint8Array.from(b.slice(0, 256)) : null;
      // Bit 0 is strict layering in a Layered record only; in a rack it is the
      // editor's Easy Mode mark (§7.7), which the engine does not read.
      this.metaStrict = this.metaLayers !== null && !fm && (b[0] & 0x01) !== 0;
      this.metaType = this.metaLayers !== null ? type : META_TYPE_LAYERED;
      this.fmProgram = this.metaLayers !== null && fm
        ? decodeFmProgram(b, o, layers.length) : null;
      this.extraPatches = null;
    } else {
      this.metaLayers = null;
      this.metaRaw = null;
      this.metaStrict = false;
      this.metaType = META_TYPE_LAYERED;
      this.fmProgram = null;
      this.oplRaw = null;
      this.opl = null;
      this.psgRaw = null;
      this.psg = null;
      this.formantRaw = null;
      this.formant = null;
      const n = Math.min(256, b.length);
      for (let i = 0; i < n; i++) this.setByte(i, b[i] & 0xff);
    }
    applyPitchExt(this);
    this._refreshLyric();
  }

  /** Install (or, with null, drop) this instrument's `ILyr` entry (item 280). */
  setLyric(entry) {
    this.lyricEntry = entry !== null && entry !== undefined && entry.syllables.length > 0 ? entry : null;
    this._lyricRecipes = null;
    if (this.lyricEntry !== null) {
      const m = new Map();
      for (const r of this.lyricEntry.recipes) if (r.cons !== 0 && !m.has(r.cons)) m.set(r.cons, r);
      this._lyricRecipes = m;
    }
    // Rebuilt in place where the count allows, so a note singing a syllable
    // hears an edit of it, as a note singing a record hears that record's.
    this._refreshLyric();
  }

  /** True for a LYRIC INSTRUMENT: a formant instrument with lyrics (§5.5.3). */
  get isLyric() { return this.lyric !== null; }

  /** Re-derive the syllables from the record as it now stands, in place. */
  _refreshLyric() {
    if (this.formant === null || this.lyricEntry === null) { this.lyric = null; return; }
    const syl = this.lyricEntry.syllables;
    if (this.lyric === null || this.lyric.length !== syl.length) this.lyric = syl.map(() => new FormantPatch());
    for (let i = 0; i < syl.length; i++) lyricSyllable(this.formant, syl[i], this._lyricRecipes, this.lyric[i]);
  }

  /**
   * The type-8 branch of loadRecord: an ordinary record read as one, except
   * that bytes 0…3 are the header (there is no sample to point at) and bytes
   * 197…250 are the OPL patch rather than a second pitch/filter envelope. The
   * second slot is therefore always absent on an OPL instrument.
   */
  loadOplRecord(b) {
    this.metaLayers = null;
    this.metaRaw = null;
    this.metaStrict = false;
    this.metaType = META_TYPE_OPL;
    this.fmProgram = null;
    this.extraPatches = null;
    this.formantRaw = null;
    this.formant = null;
    this.psgRaw = null;
    this.psg = null;
    const raw = new Uint8Array(OPL_BLOCK_LEN);
    for (let i = 0; i < OPL_BLOCK_LEN; i++) raw[i] = b[OPL_BLOCK_START + i] & 0xff;
    this.oplRaw = raw;
    this.opl = decodeOplPatch(raw, 0, this.opl ?? new OplPatch());
    this.samplePtr = 0;
    const n = Math.min(256, b.length);
    for (let i = 4; i < n; i++) {
      if (i >= OPL_BLOCK_START && i < OPL_BLOCK_START + OPL_BLOCK_LEN) continue;
      this.setByte(i, b[i] & 0xff);
    }
    this.pf2EnvLoop = 0;
    this.pf2EnvSustainWord = 0;
    this.pf2Envelopes = makeEnv(0x80);
  }

  /**
   * The type-9 branch of loadRecord, laid out exactly as the type-8 one: the
   * header where the sample pointer was, the PSG patch where the second
   * pitch/filter envelope was. The decoded patch object is reused across
   * reloads, so the S $Axxx overlay it carries survives an edit, as invert
   * loop's mask survives one.
   */
  loadPsgRecord(b) {
    this.metaLayers = null;
    this.metaRaw = null;
    this.metaStrict = false;
    this.metaType = META_TYPE_PSG;
    this.fmProgram = null;
    this.extraPatches = null;
    this.formantRaw = null;
    this.formant = null;
    this.oplRaw = null;
    this.opl = null;
    const raw = new Uint8Array(PSG_BLOCK_LEN);
    for (let i = 0; i < PSG_BLOCK_LEN; i++) raw[i] = b[PSG_BLOCK_START + i] & 0xff;
    this.psgRaw = raw;
    this.psg = decodePsgPatch(raw, 0, this.psg ?? new PsgPatch());
    this.samplePtr = 0;
    const n = Math.min(256, b.length);
    for (let i = 4; i < n; i++) {
      if (i >= PSG_BLOCK_START && i < PSG_BLOCK_START + PSG_BLOCK_LEN) continue;
      this.setByte(i, b[i] & 0xff);
    }
    this.pf2EnvLoop = 0;
    this.pf2EnvSustainWord = 0;
    this.pf2Envelopes = makeEnv(0x80);
  }

  /**
   * The type-1 branch of loadRecord: an ordinary record, except that bytes
   * 0…3 are the header and bytes 197…250 are the tract block (§7.6), whose
   * first three bytes are the source's pool pointer. An Ixmp list, if the
   * project carries one for this slot, is uploaded afterwards as for any
   * instrument: a patch replaces the source within its rectangle.
   */
  loadFormantRecord(b) {
    this.metaLayers = null;
    this.metaRaw = null;
    this.metaStrict = false;
    this.metaType = META_TYPE_FORMANT;
    this.fmProgram = null;
    this.extraPatches = null;
    this.oplRaw = null;
    this.opl = null;
    this.psgRaw = null;
    this.psg = null;
    const raw = new Uint8Array(FORMANT_BLOCK_LEN);
    for (let i = 0; i < FORMANT_BLOCK_LEN; i++) raw[i] = b[FORMANT_BLOCK_START + i] & 0xff;
    this.formantRaw = raw;
    this.formant = decodeFormantBlock(raw, 0, this.formant ?? new FormantPatch());
    this.formant.srcInst = formantSourceInstOf(b[0], b[1]);
    this.samplePtr = this.formant.srcPtr;
    const n = Math.min(256, b.length);
    for (let i = 4; i < n; i++) {
      if (i >= FORMANT_BLOCK_START && i < FORMANT_BLOCK_START + FORMANT_BLOCK_LEN) continue;
      this.setByte(i, b[i] & 0xff);
    }
    this.pf2EnvLoop = 0;
    this.pf2EnvSustainWord = 0;
    this.pf2Envelopes = makeEnv(0x80);
  }

  // Invert-loop mask — sized for the loop length; stale masks are discarded.
  // `loopLen` is the SOUNDING voice's active loop length — an Ixmp patch brings
  // its own loop points, so sizing the mask off the base record would index a
  // patched voice's inversion into the wrong bytes (item 116). Defaults to the
  // base record's loop for a voice with no patch.
  toggleInvertBit(loopOffset, loopLen = this.sampleLoopEnd - this.sampleLoopStart) {
    const len = Math.max(loopLen, 1);
    const expectedSize = (len + 7) >> 3;
    let mask = this.invertMask;
    if (mask === null || mask.length !== expectedSize) {
      mask = new Uint8Array(expectedSize);
      this.invertMask = mask;
    }
    const idx = Math.min(Math.max(loopOffset, 0), len - 1);
    mask[idx >> 3] ^= 1 << (idx & 7);
  }

  // A READ never changes the mask: one sized for another loop (a voice on a
  // different Ixmp patch of this instrument) simply does not apply to this
  // one. It used to be discarded here, which made what a voice heard depend on
  // the order the mixer visits voices in — span by span here, sample by sample
  // in the C and Kotlin ports — and an NNA ghost on another patch could wipe
  // the inversion out from under the lane that was writing it (item 262).
  invertBit(loopOffset, loopLen = this.sampleLoopEnd - this.sampleLoopStart) {
    const mask = this.invertMask;
    if (mask === null) return false;
    const len = Math.max(loopLen, 1);
    if (mask.length !== (len + 7) >> 3) return false;
    const idx = Math.min(Math.max(loopOffset, 0), len - 1);
    return ((mask[idx >> 3] >>> (idx & 7)) & 1) !== 0;
  }

  /**
   * Point the modification at a new extent (item 130), as a fraction of the
   * sounding voice's domain. Its accumulated state is indexed against that
   * region, so a move invalidates it, and a fresh extent is always solid — the
   * comb is the other half of the same argument and is written after it.
   * Returns whether anything MOVED, which is what tells the caller to restart
   * the walk: writing the same region every row must not keep resetting it.
   */
  setModRegion(from, to) {
    if (this.modFrom === from && this.modTo === to && this.modCombBits === -1) return false;
    this.modFrom = from;
    this.modTo = to;
    this.modCombBits = -1;
    this.modCombOdd = false;
    this.modEpoch++;
    this.clearModState();
    return true;
  }

  /** Comb the extent without moving its ends ($Fn even bristles, $En odd). */
  setModComb(bits, odd) {
    if (this.modCombBits === bits && this.modCombOdd === odd) return false;
    this.modCombBits = bits;
    this.modCombOdd = odd;
    this.modEpoch++;
    this.clearModState();
    return true;
  }

  /** Select the operation and which side of the region it works on. Changing
   *  either starts the new operation from scratch — a rotation offset means
   *  nothing to a subtract. Classic and extended ($xuu, item 162) are mutually
   *  exclusive, so writing the classic op also turns any extended one off. */
  setModOp(op, invert) {
    if (this.modOp === op && this.modInvert === invert && this.modOpExt === 0) return false;
    this.modOp = op;
    this.modInvert = invert;
    this.modOpExt = 0;
    this.modF = 0;
    this.modEpoch++;   // the inversion decides the wrap domain, so it is geometry
    this.clearModState();
    return true;
  }

  /** Extended counterpart of setModOp (item 162): a 12-bit $xuu code plus the
   *  $f sub-range modifier, mutually exclusive with the classic modOp. */
  setModOpExt(code, invert, f) {
    if (this.modOpExt === code && this.modInvert === invert && this.modF === f && this.modOp === 0) return false;
    this.modOp = 0;
    this.modOpExt = code;
    this.modInvert = invert;
    this.modF = f;
    this.modEpoch++;
    this.clearModState();
    return true;
  }

  /** Drop what the operation has accumulated, keeping its region. */
  clearModState() {
    this.modMask = null;
    this.modRot = 0;
    this.modSub = 0;
    this.modScatter = 0;
    this.modSeed = 0;
    this.modOn = false;
    this.modPrevRot = 0;
    this.modPrevSub = 0;
    this.modPrevScatter = 0;
    this.modPrevSeed = 0;
    this.modStepIndex = 0;
    this.modXor = 0;
    this.modPrevXor = 0;
    this.modBitRot = 0;
    this.modBitPermIdx = 0;
    this.modBitPermOn = false;
    this.modExtSwapA = -1;
    this.modExtSwapB = -1;
    this.modExtMirror = false;
    this.modFunkWalk = -1;
    this.modFunkPos = -1;
    this.modFunkLen = 0;
  }

  /** Remember what the next step is replacing, for the crossfade that covers
   *  it (item 153.5). Called immediately BEFORE the step lands. */
  snapshotModState() {
    this.modPrevRot = this.modRot;
    this.modPrevSub = this.modSub;
    this.modPrevScatter = this.modScatter;
    this.modPrevSeed = this.modSeed;
    this.modPrevXor = this.modXor;
  }

  /** $x = 0 — the modification, region and all. */
  resetMod() {
    this.modOp = 0;
    this.modOpExt = 0;
    this.modF = 0;
    this.modInvert = false;
    this.modFrom = 0;
    this.modTo = 1;
    this.modCombBits = -1;
    this.modCombOdd = false;
    this.modEpoch++;
    this.clearModState();
  }

  /** Flip the modification's inversion bit for sample byte `i` (MOD_INVERT). The
   *  mask spans the whole SAMPLE — an inverted region's touched set is not a
   *  contiguous span, so there is no smaller origin to index from. */
  toggleModBit(i, sampleLen) {
    const len = Math.max(sampleLen, 1);
    const expectedSize = (len + 7) >> 3;
    let mask = this.modMask;
    if (mask === null || mask.length !== expectedSize) {
      mask = new Uint8Array(expectedSize);
      this.modMask = mask;
    }
    const idx = Math.min(Math.max(i, 0), len - 1);
    mask[idx >> 3] ^= 1 << (idx & 7);
    this.modOn = true;
  }

  modBit(i) {
    const mask = this.modMask;
    if (mask === null) return false;
    const byte = i >> 3;
    if (byte < 0 || byte >= mask.length) return false;
    return ((mask[byte] >>> (i & 7)) & 1) !== 0;
  }

  _envPointGet(env, base, offset) {
    const rel = offset - base;
    const pt = env[rel >> 1];
    return (rel & 1) === 0 ? pt.value & 0xff : pt.offset & 0xff;
  }

  _envPointSet(env, base, offset, byte) {
    const rel = offset - base;
    const pt = env[rel >> 1];
    if ((rel & 1) === 0) pt.value = byte;
    else pt.offset = byte & 0xff;
  }

  /** Read one record byte (0..255). Metainstruments serve verbatim metaRaw. */
  getByte(offset) {
    if (this.metaRaw !== null) return this.metaRaw[offset] & 0xff;
    return this.getByteNormal(offset);
  }

  getByteNormal(o) {
    if (this.formant !== null) {
      // A type-1 record (§7.6): the header, then the tract block with the
      // source pointer — `samplePtr`, wherever an editor has moved it — first.
      // The header's first two bytes also carry the source instrument.
      if (o === 0) return FORMANT_RECORD_HEADER[0] | ((this.formant.srcInst >>> 8) & 0x03);
      if (o === 1) return this.formant.srcInst & 0xff;
      if (o <= 3) return FORMANT_RECORD_HEADER[o];
      if (o >= FORMANT_BLOCK_START && o < FORMANT_BLOCK_START + FORMANT_BLOCK_LEN) {
        const r = o - FORMANT_BLOCK_START;
        if (r < 3) return (this.samplePtr >>> (8 * r)) & 0xff;
        return this.formantRaw[r];
      }
    }
    if (this.opl !== null) {
      // A type-8 record (§7.8): the header where the sample pointer was, the
      // patch where the second pitch/filter envelope was.
      if (o <= 3) return OPL_RECORD_HEADER[o];
      if (o >= OPL_BLOCK_START && o < OPL_BLOCK_START + OPL_BLOCK_LEN) {
        return this.oplRaw[o - OPL_BLOCK_START];
      }
    }
    if (this.psg !== null) {
      // A type-9 record (§7.9), laid out as a type-8 one.
      if (o <= 3) return PSG_RECORD_HEADER[o];
      if (o >= PSG_BLOCK_START && o < PSG_BLOCK_START + PSG_BLOCK_LEN) {
        return this.psgRaw[o - PSG_BLOCK_START];
      }
    }
    if (o >= 21 && o <= 70) return this._envPointGet(this.volEnvelopes, 21, o);
    if (o >= 71 && o <= 120) return this._envPointGet(this.panEnvelopes, 71, o);
    if (o >= 121 && o <= 170) return this._envPointGet(this.pfEnvelopes, 121, o);
    if (o >= 201 && o <= 250) return this._envPointGet(this.pf2Envelopes, 201, o);
    if (o >= 252 && o <= 255) return this.reserved[o - 251];
    switch (o) {
      case 0: return this.samplePtr & 0xff;
      case 1: return (this.samplePtr >>> 8) & 0xff;
      case 2: return (this.samplePtr >>> 16) & 0xff;
      case 3: return (this.samplePtr >>> 24) & 0xff;
      case 4: return this.sampleLength & 0xff;
      case 5: return (this.sampleLength >>> 8) & 0xff;
      case 6: return this.samplingRate & 0xff;
      case 7: return (this.samplingRate >>> 8) & 0xff;
      case 8: return this.samplePlayStart & 0xff;
      case 9: return (this.samplePlayStart >>> 8) & 0xff;
      case 10: return this.sampleLoopStart & 0xff;
      case 11: return (this.sampleLoopStart >>> 8) & 0xff;
      case 12: return this.sampleLoopEnd & 0xff;
      case 13: return (this.sampleLoopEnd >>> 8) & 0xff;
      case 14: return this.loopMode & 0x77;
      case 15: return this.volEnvLoop & 0xff;
      case 16: return (this.volEnvLoop >>> 8) & 0xff;
      case 17: return this.panEnvLoop & 0xff;
      case 18: return (this.panEnvLoop >>> 8) & 0xff;
      case 19: return this.pfEnvLoop & 0xff;
      case 20: return (this.pfEnvLoop >>> 8) & 0xff;
      case 171: return this.instGlobalVolume & 0xff;
      case 172: return this.volumeFadeoutLow & 0xff;
      case 173: return this.fadeoutHigh & 0xff;
      case 174: return this.volumeSwing & 0xff;
      case 175: return this.vibratoSpeed & 0xff;
      case 176: return this.vibratoSweep & 0xff;
      case 177: return this.defaultPan & 0xff;
      case 178: return this.pitchPanCentre & 0xff;
      case 179: return (this.pitchPanCentre >>> 8) & 0xff;
      case 180: return this.pitchPanSeparation & 0xff;
      case 181: return this.panSwing & 0xff;
      case 182: return this.defaultCutoff & 0xff;
      case 183: return this.defaultResonance & 0xff;
      case 184: return this.sampleDetune & 0xff;
      case 185: return (this.sampleDetune >>> 8) & 0xff;
      case 186: return this.instrumentFlag & 0xff;
      case 187: return this.vibratoDepth & 0xff;
      case 188: return this.vibratoRate & 0xff;
      case 189: return this.volEnvSustainWord & 0xff;
      case 190: return (this.volEnvSustainWord >>> 8) & 0xff;
      case 191: return this.panEnvSustainWord & 0xff;
      case 192: return (this.panEnvSustainWord >>> 8) & 0xff;
      case 193: return this.pfEnvSustainWord & 0xff;
      case 194: return (this.pfEnvSustainWord >>> 8) & 0xff;
      case 195: return this.dupCheckFlag & 0xff;
      case 196: return this.defaultNoteVolume & 0xff;
      case 197: return this.pf2EnvLoop & 0xff;
      case 198: return (this.pf2EnvLoop >>> 8) & 0xff;
      case 199: return this.pf2EnvSustainWord & 0xff;
      case 200: return (this.pf2EnvSustainWord >>> 8) & 0xff;
      case 251: return this.initialAttenOctet & 0xff;
      default: throw new Error(`Bad offset ${o}`);
    }
  }

  setByte(o, byte) {
    if (this.formant !== null) {
      // The header is the record's kind — but for the source instrument it
      // carries in byte 1 and byte 0's two low bits (§7.6).
      if (o === 0) {
        this.formant.srcInst = formantSourceInstOf(byte, this.formant.srcInst & 0xff);
        this._refreshLyric();
        return;
      }
      if (o === 1) {
        this.formant.srcInst = formantSourceInstOf(this.formant.srcInst >>> 8, byte);
        this._refreshLyric();
        return;
      }
      if (o <= 3) return;
      if (o >= FORMANT_BLOCK_START && o < FORMANT_BLOCK_START + FORMANT_BLOCK_LEN) {
        const r = o - FORMANT_BLOCK_START;
        if (r < 3) {
          const sh = 8 * r;
          this.samplePtr = ((this.samplePtr & ~(0xff << sh)) | ((byte & 0xff) << sh)) >>> 0;
          this.formantRaw[r] = byte & 0xff;
        } else {
          this.formantRaw[r] = byte & 0xff;
        }
        decodeFormantBlock(this.formantRaw, 0, this.formant);
        this.formant.srcPtr = this.samplePtr;
        this._refreshLyric();
        return;
      }
    }
    if (this.opl !== null) {
      if (o <= 3) return; // the header is the record's kind, not a field
      if (o >= OPL_BLOCK_START && o < OPL_BLOCK_START + OPL_BLOCK_LEN) {
        this.oplRaw[o - OPL_BLOCK_START] = byte & 0xff;
        decodeOplPatch(this.oplRaw, 0, this.opl);
        return;
      }
    }
    if (this.psg !== null) {
      if (o <= 3) return;
      if (o >= PSG_BLOCK_START && o < PSG_BLOCK_START + PSG_BLOCK_LEN) {
        this.psgRaw[o - PSG_BLOCK_START] = byte & 0xff;
        decodePsgPatch(this.psgRaw, 0, this.psg);
        return;
      }
    }
    if (o >= 21 && o <= 70) return this._envPointSet(this.volEnvelopes, 21, o, byte);
    if (o >= 71 && o <= 120) return this._envPointSet(this.panEnvelopes, 71, o, byte);
    if (o >= 121 && o <= 170) return this._envPointSet(this.pfEnvelopes, 121, o, byte);
    if (o >= 201 && o <= 250) return this._envPointSet(this.pf2Envelopes, 201, o, byte);
    if (o >= 252 && o <= 255) { this.reserved[o - 251] = byte & 0xff; return; }
    switch (o) {
      case 0: this.samplePtr = (this.samplePtr & 0xffffff00) | byte; break;
      case 1: this.samplePtr = (this.samplePtr & 0xffff00ff) | (byte << 8); break;
      case 2: this.samplePtr = (this.samplePtr & 0xff00ffff) | (byte << 16); break;
      case 3: this.samplePtr = ((this.samplePtr & 0x00ffffff) | (byte << 24)) >>> 0; break;
      case 4: this.sampleLength = (this.sampleLength & 0xff00) | byte; break;
      case 5: this.sampleLength = (this.sampleLength & 0x00ff) | (byte << 8); break;
      case 6: this.samplingRate = (this.samplingRate & 0xff00) | byte; break;
      case 7: this.samplingRate = (this.samplingRate & 0x00ff) | (byte << 8); break;
      case 8: this.samplePlayStart = (this.samplePlayStart & 0xff00) | byte; break;
      case 9: this.samplePlayStart = (this.samplePlayStart & 0x00ff) | (byte << 8); break;
      case 10: this.sampleLoopStart = (this.sampleLoopStart & 0xff00) | byte; break;
      case 11: this.sampleLoopStart = (this.sampleLoopStart & 0x00ff) | (byte << 8); break;
      case 12: this.sampleLoopEnd = (this.sampleLoopEnd & 0xff00) | byte; break;
      case 13: this.sampleLoopEnd = (this.sampleLoopEnd & 0x00ff) | (byte << 8); break;
      case 14: this.loopMode = byte & 0x77; break;
      case 15: this.volEnvLoop = (this.volEnvLoop & 0xff00) | byte; break;
      case 16: this.volEnvLoop = (this.volEnvLoop & 0x00ff) | (byte << 8); break;
      case 17: this.panEnvLoop = (this.panEnvLoop & 0xff00) | byte; break;
      case 18: this.panEnvLoop = (this.panEnvLoop & 0x00ff) | (byte << 8); break;
      case 19: this.pfEnvLoop = (this.pfEnvLoop & 0xff00) | byte; break;
      case 20: this.pfEnvLoop = (this.pfEnvLoop & 0x00ff) | (byte << 8); break;
      case 171: this.instGlobalVolume = byte & 0xff; break;
      case 172: this.volumeFadeoutLow = byte & 0xff; break;
      case 173: this.fadeoutHigh = byte & 0x3f; break; // bits 0-3 fadeout high, bit 4 SF filter mode, bit 5 the fade-out waits
      case 174: this.volumeSwing = byte & 0xff; break;
      case 175: this.vibratoSpeed = byte & 0xff; break;
      case 176: this.vibratoSweep = byte & 0xff; break;
      case 177: this.defaultPan = byte & 0xff; break;
      case 178: this.pitchPanCentre = (this.pitchPanCentre & 0xff00) | byte; break;
      case 179: this.pitchPanCentre = (this.pitchPanCentre & 0x00ff) | (byte << 8); break;
      case 180: this.pitchPanSeparation = byte >= 0x80 ? byte - 0x100 : byte; break;
      case 181: this.panSwing = byte & 0xff; break;
      case 182: this.defaultCutoff = byte & 0xff; break;
      case 183: this.defaultResonance = byte & 0xff; break;
      case 184: this.sampleDetune = (this.sampleDetune & 0xff00) | byte; break;
      case 185: this.sampleDetune = (this.sampleDetune & 0x00ff) | (byte << 8); break;
      case 186: this.instrumentFlag = byte & 0xff; break;
      case 187: this.vibratoDepth = byte & 0xff; break;
      case 188: this.vibratoRate = byte & 0xff; break;
      case 189: this.volEnvSustainWord = (this.volEnvSustainWord & 0xff00) | byte; break;
      case 190: this.volEnvSustainWord = (this.volEnvSustainWord & 0x00ff) | (byte << 8); break;
      case 191: this.panEnvSustainWord = (this.panEnvSustainWord & 0xff00) | byte; break;
      case 192: this.panEnvSustainWord = (this.panEnvSustainWord & 0x00ff) | (byte << 8); break;
      case 193: this.pfEnvSustainWord = (this.pfEnvSustainWord & 0xff00) | byte; break;
      case 194: this.pfEnvSustainWord = (this.pfEnvSustainWord & 0x00ff) | (byte << 8); break;
      case 195: this.dupCheckFlag = byte & 0xff; break;
      case 196: this.defaultNoteVolume = byte & 0xff; break;
      case 197: this.pf2EnvLoop = (this.pf2EnvLoop & 0xff00) | byte; break;
      case 198: this.pf2EnvLoop = (this.pf2EnvLoop & 0x00ff) | (byte << 8); break;
      case 199: this.pf2EnvSustainWord = (this.pf2EnvSustainWord & 0xff00) | byte; break;
      case 200: this.pf2EnvSustainWord = (this.pf2EnvSustainWord & 0x00ff) | (byte << 8); break;
      case 251: this.initialAttenOctet = byte & 0xff; break;
      default: throw new Error(`Bad offset ${o}`);
    }
  }
}
