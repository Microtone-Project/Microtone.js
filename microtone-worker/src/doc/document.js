// Document — the canonical, fully-decoded project model owned by the main
// thread. The worklet holds a playback copy fed by upload commands (sync.js);
// the .taud container is (de)serialised by core/format/. Pattern cells reuse
// the engine's TaudPlayData codec so byte round-trips are exact.

import { TaudPlayData } from "../../core/engine/state.js";
import { decodeInstWord, INST_PATLEN, INST_HALTAT, INST_HALT, INST_GOBACK, INST_SKIP, INST_JUMP } from "../../core/engine/state.js";
import { TaudInst, parsePatchesBlob, parsePitchExtSection, applyPitchExt } from "../../core/engine/inst.js";
import { ILUP_FOURCC, buildLoopsSection } from "../../core/format/loops-section.js";
import { loopSamplesOf, loopAnchors, anchoredEntries } from "./loops.js";
import {
  IPIT_FOURCC, pitchExtEntry, buildPitchExtSection, pitchExtApplies, pitchExtGroupsOf,
} from "../../core/format/pitch-ext-section.js";
import {
  CUE_EMPTY, KEYMAP_FOURCC, MAX_VOICES, NUM_VOICES, PATTERN_SIZE, PATTERN_SIZE_WIDE,
  SAMPLEBIN_SIZE, TAUD_VERSION_WIDE, imagePoolSize, growImage, poolSizeFor, POOL_MAX, INSTBIN_SIZE,
} from "../../core/format/taud-const.js";
import { emptyPatternBytes } from "./patterntools.js";
import { presetForNotation, legacyToFine } from "../../core/tuning/pitchtables.js";
import { widenPattern } from "./upgrade.js";
import { widenInstrumentVolEnv } from "./volenv.js";
import { oneVibFadeRecord, oneVibFadeBlob } from "./autovib.js";
import { buildIxmpSection } from "./ixmpsection.js";
import { parseNotaPayload, defToPreset, slotForNotationValue } from "./notation.js";
import {
  MASTERING_FOURCC, parseMasteringSection, buildMasteringSection,
} from "../../core/format/mastering-section.js";
import { defaultMastering } from "../../core/engine/mastering.js";
import {
  IMIX_FOURCC, IMCN_FOURCC, parseImixSection, buildImixSection, freeImixId, imixWithFolded,
} from "../../core/format/imix-section.js";
import { parseRegionPayload, regionSpans } from "./sampleregions.js";
import {
  ILYR_FOURCC, parseLyricSection, buildLyricSection, lyricRecipeSpans,
} from "../../core/format/lyric-section.js";
import { cueInstructionWords } from "../../core/format/taud-parse.js";
import {
  LANE_FOURCC, LANE_FLAG_NOTATION, LANE_NOTATION, parseLaneSection, buildLaneSection, laneByte, laneWord,
  laneEntryFor,
} from "../../core/format/lane-section.js";
import {
  SONG_EDITOR_FOURCC, parseSongEditorSection, buildSongEditorSection, songEditorCopy,
  editorMarker, setEditorMarker, editorSubBeat, setEditorSubBeat, remapEditorCues, EDITOR_FLAG_BEATS,
} from "../../core/format/song-editor-section.js";
import {
  INTN_FOURCC, INTN_FOLLOW, parseInstNotationSection, buildInstNotationSection, instNotationGuard,
} from "../../core/format/inst-notation-section.js";
import {
  IREL_FOURCC, parseReleaseSection, buildReleaseSection, releaseGuard,
} from "../../core/format/release-section.js";
import { PEFC_FOURCC, parseArticulationSection } from "../../core/format/articulation-section.js";
import { IMOD_FOURCC, parseInstModSection, buildInstModSection, instModGuard } from "../../core/format/inst-mod-section.js";
import { writeTaud, writeTaudWith } from "../../core/format/taud-write.js";
import { stampFileVersion } from "../../core/format/version-section.js";
import { comp } from "../../core/format/compress.js";
import { zstdCompressAll } from "../../core/format/zstd.js";

// Cells are decoded with the ENGINE's codec, in whichever of its two layouts
// the file declares (format version 3 = the 16-byte wide cell, §5.5), so a
// round-trip through the document is byte-exact in both.
function decodePattern(bytes, wide = false) {
  const rows = new Array(64);
  const size = wide ? 16 : 8;
  for (let r = 0; r < 64; r++) {
    const cell = new TaudPlayData();
    for (let b = 0; b < size; b++) {
      if (wide) cell.setByteWide(b, bytes[r * size + b]);
      else cell.setByte(b, bytes[r * size + b]);
    }
    rows[r] = cell;
  }
  return rows;
}

function encodePattern(rows, wide = false) {
  const size = wide ? 16 : 8;
  const bytes = new Uint8Array(wide ? PATTERN_SIZE_WIDE : PATTERN_SIZE);
  for (let r = 0; r < 64; r++) {
    for (let b = 0; b < size; b++) {
      bytes[r * size + b] = wide ? rows[r].getByteWide(b) : rows[r].getByte(b);
    }
  }
  return bytes;
}

/**
 * Every pool span a sampleList() census entry occupies: [{ptr, len, chan}],
 * channel 0 first. A mono sample yields one span; a stereo pair (Ixmp 's')
 * yields two. Anything that frees, moves, copies or edits pool bytes for a
 * census entry must go through this — freeing only channel 0 would leave the
 * right channel as unreachable garbage, and moving only channel 0 would break
 * the pairing.
 */
export function sampleSpans(e) {
  const extra = e.chanPtrs ?? [];
  return [
    { ptr: e.ptr, len: e.len, chan: 0 },
    ...extra.map((p, i) => ({ ptr: p, len: e.len, chan: i + 1 })),
  ];
}

/** True when a census entry is a stereo pair. */
export function isStereoSample(e) {
  return (e?.chanPtrs?.length ?? 0) === 1;
}

/** Decode a cue's instruction words into {rowLimit, isHalt, flow:{type,arg}|null}. */
export function cueInfo(words) {
  const [w0, w1] = cueInstructionWords(words);
  const i0 = decodeInstWord(w0);
  const i1 = decodeInstWord(w1);
  const rowsOf = (i) => (i.type === INST_PATLEN || i.type === INST_HALTAT ? i.rows : 64);
  const isFlow = (i) => i.type === INST_GOBACK || i.type === INST_SKIP || i.type === INST_JUMP;
  return {
    inst0: i0,
    inst1: i1,
    rowLimit: Math.min(rowsOf(i0), rowsOf(i1)),
    isHalt: i0.type === INST_HALT || i0.type === INST_HALTAT ||
            i1.type === INST_HALT || i1.type === INST_HALTAT,
    flow: isFlow(i0) ? i0 : isFlow(i1) ? i1 : null,
  };
}

export class Song {
  /** @param wide the file's cell layout (format version 3). */
  constructor(parsedSong, wide = false) {
    this.numVoices = parsedSong.numVoices;
    this.bpm = parsedSong.bpm;
    this.tickRate = parsedSong.tickRate;
    this.tuningBaseNote = parsedSong.tuningBaseNote;
    this.tuningFreq = parsedSong.tuningFreq;
    this.globalFlags = parsedSong.globalFlags;
    /** Surround model (#998): 0 stereo, 1 planar (360°), 2 spatial. */
    this.surroundModel = parsedSong.surroundModel ?? 0;
    this.globalVolume = parsedSong.globalVolume;
    this.mixingVolume = parsedSong.mixingVolume;
    /** @type {TaudPlayData[][]} 64 cells per pattern */
    this.patterns = parsedSong.patterns.map((p) => decodePattern(p, wide));
    /** @type {Uint16Array[]} raw u16 lane words per cue (64-wide) */
    this.cues = parsedSong.cues.map((w) => Uint16Array.from(w));
  }

  /** Index of the last cue with any content (pattern refs or instruction bits). */
  lastUsedCue() {
    for (let c = this.cues.length - 1; c >= 0; c--) {
      const words = this.cues[c];
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        if (words[ch] !== CUE_EMPTY) return c;
      }
    }
    return 0;
  }

  /**
   * Every pattern number the song claims — referenced by a cue, or materialised
   * in the pattern list. Item 48 makes those two independent: an index can be
   * referenced without ever having been materialised, and a materialised one can
   * sit unreferenced, so "free" has to mean neither.
   */
  usedPatternNumbers() {
    const used = new Set();
    for (const w of this.cues) {
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = w[ch] & 0x7fff;
        if (p !== CUE_EMPTY) used.add(p);
      }
    }
    for (let p = 0; p < this.patterns.length; p++) if (this.patterns[p]) used.add(p);
    return used;
  }

  /** Lowest pattern number nothing claims, or -1 when exhausted. */
  firstFreePattern() {
    return this.freePatternNumbers(1)[0] ?? -1;
  }

  /** The `count` lowest unclaimed pattern numbers, ascending — what "New
   *  pattern" hands out when it is filling a whole block of empty slots and
   *  each one wants its own. Short when the address space runs out. */
  freePatternNumbers(count) {
    const used = this.usedPatternNumbers();
    const out = [];
    for (let n = 0; n <= 0x7ffe && out.length < count; n++) {
      if (!used.has(n)) out.push(n);
    }
    return out;
  }

  /**
   * Linear song map for the Timeline: sequential cues 0..lastUsedCue with each
   * cue's effective row count (flow instructions are shown, not followed).
   * Returns { entries: [{cue, startRow, rowLimit, info}], totalRows }.
   */
  songMap() {
    const entries = [];
    let startRow = 0;
    const last = this.lastUsedCue();
    for (let c = 0; c <= last; c++) {
      const info = cueInfo(this.cues[c]);
      entries.push({ cue: c, startRow, rowLimit: info.rowLimit, info });
      startRow += info.rowLimit;
    }
    return { entries, totalRows: startRow };
  }
}

/** A name table without its trailing empty entries; null when none is left. */
function trimNameTable(payload) {
  let n = payload.length;
  while (n > 0 && payload[n - 1] === 0x1e) n--;
  if (n === 0) return null;
  return n === payload.length ? payload : payload.slice(0, n);
}

/**
 * Combine a .tpif (patterns/cues/sMet only — the song domain) with an
 * instrument bank into a full parsed shape for `new Document()`. Mirrors the
 * device flow where a .tpif loads over the RESIDENT sample+inst state
 * (taud.mjs:173): the bank contributes the image, Ixmp and INam/SNam names;
 * everything else (songs, sMet, xHDR lane mode, …) comes from the .tpif.
 * `bank` is either a parsed .tsii/.taud or a live Document (whose image must
 * be up to date — call _rebuildInstRegion() first). The image is copied so
 * the combined document never aliases the bank's.
 */
export function combineTpif(bank, tpif) {
  const isBankSec = (s) => BANK_SECTIONS.includes(s.fourcc);
  return {
    kind: "taud",
    fmtVer: tpif.fmtVer,
    is64Channel: tpif.is64Channel,
    signature: tpif.signature,
    sampleInstImage: bank.sampleInstImage ? bank.sampleInstImage.slice() : null,
    songs: tpif.songs,
    projSections: [
      ...tpif.projSections.filter((s) => !isBankSec(s)),
      ...(bank.projSections ?? []).filter(isBankSec),
    ],
    ixmp: bank.ixmp ?? [],
    meta: tpif.meta,
  };
}

/**
 * The Project-Data sections that belong to the instrument BANK rather than to
 * the songs: a .tpif loaded over a bank takes these from the bank, and a bank
 * taken out of a project takes these with it. `IMix` is one (item 217): an
 * instrument's byte 255 means nothing without the block it names; `IPit` is
 * another (§9.18): the extensions are the instruments' pitches.
 */
export const BANK_SECTIONS = Object.freeze([
  "INam", "SNam", "Ixmp", "SRgn", IMIX_FOURCC, IMCN_FOURCC, ILYR_FOURCC, "IPit", INTN_FOURCC, IREL_FOURCC,
  "ILup", IMOD_FOURCC,
]);

/** Each stored `ILup` payload's anchors (Document.loopAnchorsNow), by the
 *  payload object. */
const LOOP_ANCHORS = new WeakMap();

/** Key zones from which a percussion instrument counts as a drum KIT (item
 *  374): every kit a soundfont or a MIDI file brings has dozens, a single drum
 *  none. */
export const DRUM_KIT_ZONES = 8;

/** A row highlight (rows to a beat or a bar) with the rows ×`mul` or ÷`div`:
 *  a byte, and at least one row. */
export function scaleBeat(v, { mul = 0, div = 0 } = {}) {
  if (mul) return Math.min(255, v * mul);
  if (div) return Math.max(1, Math.round(v / div));
  return v;
}

/** A row highlight as its byte: 0 (unset, none) to 255. */
const beatByte = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));

/** Who saves: {app, version}, which toSaveBytes writes into every file (§9.24)
 *  — null, and files say nothing, until the app has told it (app.js; the
 *  command-line tools never do, so their builds stay the same bytes). */
let savedBy = null;
export function setSavedBy(app, version) {
  savedBy = version ? { app, version } : null;
}

export class Document {
  /** Build from the structure parseTaud returns. */
  constructor(parsed) {
    this.kind = parsed.kind;
    this.fmtVer = parsed.fmtVer;
    /** Format version 3's 16-byte cell (§5.5) — a whole-FILE property, so the
     *  document holds one flag and every song in it is read the same way. */
    this.wideCells = (parsed.fmtVer ?? 2) >= TAUD_VERSION_WIDE;
    this.is64Channel = parsed.is64Channel;
    this.signature = parsed.signature;
    this.sampleInstImage = parsed.sampleInstImage; // Uint8Array(pool 8…256 MiB + 256 KiB) | null
    this.songs = parsed.songs.map((s) => new Song(s, this.wideCells));
    this.projSections = parsed.projSections.map((s) => ({
      fourcc: s.fourcc,
      payload: Uint8Array.from(s.payload),
    }));
    this.ixmp = parsed.ixmp.map((e) => ({
      instId: e.instId,
      count: e.count,
      blob: Uint8Array.from(e.blob),
      mode: e.mode ?? 0,    // §9.10: what overlapping patches do
    }));
    this.meta = {
      projectName: parsed.meta.projectName,
      songMeta: structuredClone(parsed.meta.songMeta),
    };
    this.editSerial = 0; // counts every `dirty = true` (see the accessor)
    this.dirty = false;

    this._instruments = null;     // lazily-decoded TaudInst[1024]
    this._instrumentsEdited = false; // when true, toBytes rebuilds the inst region
    this._editedSlots = new Set();   // ONLY these slots rebuild — the decode
                                     // masks quirk bits (e.g. byte 173 & 0x1f),
                                     // so untouched records must stay verbatim
    this.smetEdited = false;      // when true, toBytes regenerates the sMet section
    // Loop lists are anchored to their samples as the file has them, before
    // any edit can move one (src/doc/loops.js).
    if (this.projSections?.some((x) => x.fourcc === ILUP_FOURCC)) this.loopAnchorsNow();
  }

  get channelCount() { return this.is64Channel ? MAX_VOICES : NUM_VOICES; }

  /** The sample pool region of the image (view, not a copy): 8…256 MiB. */
  get sampleBin() {
    return this.sampleInstImage?.subarray(0, this.poolSize) ?? null;
  }

  /** The pool's size, 8…256 MiB (item 427; file format §3) — also where the
   *  instrument bin starts in the image. 8 MiB with no image. */
  get poolSize() {
    return this.sampleInstImage ? imagePoolSize(this.sampleInstImage.length) : SAMPLEBIN_SIZE;
  }

  /** Grow the pool (8 → 16 → … → 256 MiB, by reallocation) until it holds
   *  `bytes`: the image is replaced, the instrument bin moving to the new
   *  pool's end. Nothing when it already does. Throws past 256 MiB. */
  growPool(bytes) {
    if (this.sampleInstImage === null || bytes <= this.poolSize) return;
    this._rebuildInstRegion();
    this.sampleInstImage = growImage(this.sampleInstImage, bytes);
  }

  /** Cut the pool to the smallest of 8…256 MiB that holds every sample and
   *  region, when nothing above that is left but zeros (applyPlan, after a
   *  deletion or a defrag). A claim past the pool's end (a junk record) does
   *  not count. */
  fitPool() {
    const have = this.poolSize;
    if (this.sampleInstImage === null || have === SAMPLEBIN_SIZE) return;
    let need = 0;
    const spans = [...this.sampleList().flatMap(sampleSpans), ...this.sampleRegions().flatMap(regionSpans)];
    for (const sp of spans) if (sp.len > 0 && sp.ptr + sp.len <= have) need = Math.max(need, sp.ptr + sp.len);
    const want = poolSizeFor(need);
    if (want >= have) return;
    const top = this.sampleInstImage.subarray(want, have);
    for (let i = 0; i < top.length; i++) if (top[i] !== 0) return;
    this.resizePool(want);
  }

  /** The pool at exactly `size` bytes (one of 8…256 MiB): grown, or cut —
   *  what an undo of a growing step, or a compacting cleanup, does. */
  resizePool(size) {
    if (this.sampleInstImage === null) return;
    const want = poolSizeFor(size) ?? POOL_MAX;
    const have = this.poolSize;
    if (want === have) return;
    if (want > have) { this.growPool(want); return; }
    this._rebuildInstRegion();
    const out = new Uint8Array(want + INSTBIN_SIZE);
    out.set(this.sampleInstImage.subarray(0, want));
    out.set(this.sampleInstImage.subarray(have, have + INSTBIN_SIZE), want);
    this.sampleInstImage = out;
  }

  /**
   * Decoded instruments (TaudInst[1024], engine class) with Ixmp patches
   * attached — decoded lazily from the image. Instrument-scope ops mutate
   * these; toBytes()/instRecordBytes() regenerate the byte view.
   */
  get instruments() {
    if (this._instruments === null) {
      const insts = new Array(1024);
      const usedSlots = new Set();
      const instRegion = this.sampleInstImage?.subarray(this.poolSize) ?? null;
      const rec = new Uint8Array(256);
      for (let s = 0; s < 1024; s++) {
        const inst = new TaudInst(s);
        if (instRegion !== null) {
          const raw = instRegion.subarray(s * 256, (s + 1) * 256);
          rec.set(raw);
          inst.loadRecord(rec);
          if (!raw.every((b) => b === 0)) usedSlots.add(s);
        }
        insts[s] = inst;
      }
      for (const e of this.ixmp) {
        const patches = parsePatchesBlob(e.blob);
        if (patches.length > 0) {
          insts[e.instId & 0x3ff].extraPatches = patches;
          insts[e.instId & 0x3ff].patchMode = e.mode ?? 0;
          usedSlots.add(e.instId & 0x3ff);
        }
      }
      this._instruments = insts;
      this._usedSlots = usedSlots;
      this._lyricsAttached = undefined;
      this._pitchAttached = undefined;
      this._releasesAttached = undefined;
    }
    // The lyric instruments' entries ride on the decoded instruments (item
    // 280), as the Ixmp patches do, so that everything that walks an
    // instrument's pool spans (formantInstSpans) walks its recipes too. The
    // section is replaced, never mutated, so its identity says when to redo it.
    const sec = this.projSections.find((x) => x.fourcc === ILYR_FOURCC);
    const payload = sec ? sec.payload : null;
    if (this._lyricsAttached !== payload) {
      this._lyricsAttached = payload;
      const entries = this.lyricMap().entries;
      for (const inst of this._instruments) {
        const e = entries.get(inst.index) ?? null;
        if (e !== inst.lyricEntry) inst.setLyric(e);
      }
    }
    // …and so do the pitch extensions (§9.18): each instrument holds its
    // `IPit` entry and the deltas it gives (applyPitchExt), which is what the
    // editor reads a field's 65536-TET value from. Same identity rule.
    const pit = this.projSections.find((x) => x.fourcc === IPIT_FOURCC);
    const pitPayload = pit ? pit.payload : null;
    if (this._pitchAttached !== pitPayload) {
      this._pitchAttached = pitPayload;
      const entries = this.pitchExtMap();
      for (const inst of this._instruments) {
        const e = entries.get(inst.index) ?? null;
        if (e !== inst.pitchExtEntry || e !== null) {
          inst.pitchExtEntry = e;
          applyPitchExt(inst);
        }
      }
    }
    // …and so do the release instruments (§9.22, item 404): `releaseSlot`,
    // which `linkedSlots` follows — cleanup, export, an import's closure, a
    // delete — as it follows a layer. Valid entries only, so the guard
    // (names) is part of the identity.
    const rel = this.projSections.find((x) => x.fourcc === IREL_FOURCC)?.payload ?? null;
    const relNames = rel === null ? null : this._namesOf("INam");
    if (this._releasesAttached?.payload !== rel || this._releasesAttached.names !== relNames) {
      this._releasesAttached = { payload: rel, names: relNames };
      for (const inst of this._instruments) {
        const e = rel === null ? null : this.releaseEntry(inst.index);
        inst.releaseSlot = e ? e.release : 0;
      }
    }
    return this._instruments;
  }

  /** Slots (0..1023) with content, ascending. Ops add edited slots via markInstUsed. */
  usedInstrumentSlots() {
    this.instruments; // ensure decoded
    return [...this._usedSlots].sort((a, b) => a - b);
  }

  /** Slots referenced as a source of some metainstrument — a layer, an
   *  operator, a formant instrument's OPL source (its sub-instruments). The
   *  editor never lets you select these directly (item 59) — they are
   *  components of a metainstrument, not standalone playable instruments. */
  metaChildSlots() {
    const kids = new Set();
    for (const s of this.usedInstrumentSlots()) {
      // A muted FM operator (index 0) is a hole in a rack, not a child — the
      // rack keeps the row so the algorithm's numbering survives (§7.7) —
      // and sourceSlots leaves it out. A release instrument (§9.22) is a
      // child too: reached through the instrument that names it.
      const inst = this.instruments[s];
      if (inst) for (const k of inst.linkedSlots) kids.add(k);
    }
    return kids;
  }

  /** Selectable (top-level) instrument slots: used slots minus meta children. */
  selectableInstrumentSlots() {
    const kids = this.metaChildSlots();
    return this.usedInstrumentSlots().filter((s) => !kids.has(s));
  }

  markInstUsed(slot) {
    const inst = this.instruments[slot & 0x3ff];
    this._usedSlots.add(slot & 0x3ff);
    this._editedSlots.add(slot & 0x3ff);
    this._instrumentsEdited = true;
    // An edit may have moved a field the instrument's `IPit` entry guards: the
    // entry is checked again, as a player checks it, so an edit that did not
    // say what became of the extension switches it off rather than leaving it
    // on a field it was not written for.
    applyPitchExt(inst);
  }

  /** The instruments' pitch extensions: the `IPit` payload (file format
   *  §9.18), or null. An engine checks each entry against the instrument it
   *  names (its guard), so an entry an edit has outdated is simply not
   *  applied — and a save retires it (_pitchExtForSave). */
  pitchExt() {
    return this.projSections.find((s) => s.fourcc === IPIT_FOURCC)?.payload ?? null;
  }

  /** The samples' loop lists (file format §9.23) as they stand now: the
   *  stored `ILup` section RE-ANCHORED (src/doc/loops.js) — each list on
   *  whatever record or patch plays the sample it was written for, guarded by
   *  that one's fields — or null. What the engine is sent and a save writes. */
  loops() {
    return buildLoopsSection(this.loopEntries());
  }

  /** loops() as entries `{inst, patch, guard, length, playStart, loops}`. */
  loopEntries() {
    const anchors = this.loopAnchorsNow();
    if (anchors.length === 0) return [];
    return anchoredEntries(anchors, loopSamplesOf(this.instruments, this.usedInstrumentSlots()), this.sampleBin);
  }

  /** The stored `ILup` section's anchors, taken when the payload was FIRST
   *  SEEN — at load, or as a plan set it — and kept per payload object, so an
   *  undo that puts an old payload back finds its anchors again. */
  loopAnchorsNow() {
    const payload = this.projSections.find((s) => s.fourcc === ILUP_FOURCC)?.payload ?? null;
    if (payload === null) return [];
    let anchors = LOOP_ANCHORS.get(payload);
    if (anchors === undefined) {
      anchors = loopAnchors(payload, loopSamplesOf(this.instruments, this.usedInstrumentSlots()), this.sampleBin);
      LOOP_ANCHORS.set(payload, anchors);
    }
    return anchors;
  }

  /** Store `entries` as the `ILup` section (none = no section), anchored at
   *  once, against the instruments as they now stand. */
  setLoopEntries(entries) {
    this.setSection(ILUP_FOURCC, buildLoopsSection(entries));
    this.loopAnchorsNow();
  }

  /** The `ILup` section as a save writes it: the re-anchored lists, or
   *  undefined when that is the stored payload byte for byte. */
  _loopsForSave() {
    const stored = this.projSections.find((s) => s.fourcc === ILUP_FOURCC)?.payload ?? null;
    if (stored === null) return undefined;
    const now = this.loops();
    if (now !== null && now.length === stored.length && now.every((b, i) => b === stored[i])) return undefined;
    return now;
  }

  /** The `IPit` section decoded: Map(slot → entry), cached by payload identity. */
  pitchExtMap() {
    const payload = this.pitchExt();
    if (!this._pitchCache || this._pitchCache.payload !== payload) {
      this._pitchCache = { payload, entries: parsePitchExtSection(payload) };
    }
    return this._pitchCache.entries;
  }

  /** Replace the whole `IPit` payload (null = no section); the instruments
   *  take their entries from it on their next read. */
  setPitchExtPayload(payload) {
    this.setSection(IPIT_FOURCC, payload);
  }

  /**
   * The `IPit` payload with some slots' entries replaced: `edits` is
   * [[slot, groups | null, before?], …], `groups` = {base, table, patches,
   * volumes} byte arrays as pitchExtEntry takes them (a group left undefined keeps
   * `before`'s, by default what the instrument carries now; null clears it),
   * computed against the instruments
   * AS THEY STAND — so call this after the records are what they will be.
   * Every other entry is kept as it is. null when no entry is left.
   */
  pitchExtPayloadWith(edits) {
    const insts = this.instruments;
    const map = new Map(this.pitchExtMap());
    for (const [slot, groups, before = null] of edits) {
      const s = slot & 0x3ff;
      const inst = insts[s];
      const now = before ?? this.pitchExtGroupsNow(s);
      const g = groups === null ? { base: null, table: null, patches: null, volumes: null } : {
        base: groups.base === undefined ? now.base : groups.base,
        table: groups.table === undefined ? now.table : groups.table,
        patches: groups.patches === undefined ? now.patches : groups.patches,
        volumes: groups.volumes === undefined ? now.volumes : groups.volumes,
      };
      const entry = pitchExtEntry(inst, g);
      if (entry === null) map.delete(s);
      else map.set(s, entry);
    }
    return buildPitchExtSection([...map.entries()].sort((a, b) => a[0] - b[0])
      .map(([id, e]) => ({ ...e, instId: id })));
  }

  /** The extension groups slot `slot` carries now ({base, table, patches,
   *  volumes}, pitch-ext-section.js pitchExtGroupsOf) — all null when its entry does
   *  not apply. Taken BEFORE an edit, it is what the edit carries over. */
  pitchExtGroupsNow(slot) {
    const inst = this.instruments[slot & 0x3ff];
    return pitchExtApplies(inst, inst.pitchExtEntry) ? pitchExtGroupsOf(inst)
      : { base: null, table: null, patches: null, volumes: null };
  }

  /**
   * The `IPit` payload with its entries moved to other slots, as a renumber,
   * a delete or a cleanup moves the instruments: `fn(slot)` answers the new
   * slot, the same one, or null to drop the entry. undefined when nothing
   * changes (the plan then leaves the section alone), null when nothing is
   * left. An entry keeps its guard: it moves with its record, unchanged.
   */
  pitchExtWithSlots(fn) {
    const out = [];
    let changed = false;
    for (const [id, e] of this.pitchExtMap()) {
      const to = fn(id);
      if (to === null || to === undefined) { changed = true; continue; }
      if (to !== id) changed = true;
      out.push({ ...e, instId: to & 0x3ff });
    }
    if (!changed) return undefined;
    return buildPitchExtSection(out.sort((a, b) => a.instId - b.instId));
  }

  /**
   * The `IPit` payload once a plan has given some slots a new record or patch
   * list — a cleanup that prunes patches, a delete that repacks the tables
   * that named what it deleted. `changes` = [{slot, record?, patches?,
   * groups?, drop?}]: the slot's record as the plan leaves it (default: as it
   * is), its patch list (patch objects; default: as it is), the groups to give
   * it (a group left out keeps the slot's current one), or `drop` to retire
   * its entry. `keep(slot)`, when given, also retires every entry it answers
   * false for. Guards are computed against the instruments as the plan leaves
   * them; an entry whose groups no longer fit is retired. undefined when
   * nothing changes.
   */
  pitchExtPayloadAfter(changes, keep = null) {
    const map = new Map(this.pitchExtMap());
    let changed = false;
    if (keep) for (const id of [...map.keys()]) if (!keep(id)) { map.delete(id); changed = true; }
    for (const c of changes) {
      const s = c.slot & 0x3ff;
      if (c.drop) { if (map.delete(s)) changed = true; continue; }
      const now = this.pitchExtGroupsNow(s);
      const g = {};
      for (const k of ["base", "table", "patches", "volumes"]) g[k] = c.groups && c.groups[k] !== undefined ? c.groups[k] : now[k];
      const inst = new TaudInst(s);
      inst.loadRecord(c.record ?? this.instRecordBytes(s));
      const ps = c.patches === undefined ? this.instruments[s].extraPatches : c.patches;
      inst.extraPatches = ps && ps.length > 0 ? ps : null;
      let entry = null;
      try { entry = pitchExtEntry(inst, g); } catch { entry = null; }
      if (entry === null) { if (map.delete(s)) changed = true; } else { map.set(s, entry); changed = true; }
    }
    if (!changed) return undefined;
    return buildPitchExtSection([...map.entries()].sort((x, y) => x[0] - y[0]).map(([id, e]) => ({ ...e, instId: id })));
  }

  /** Give slot `slot` the extension groups `groups` (pitchExtPayloadWith;
   *  `before` = the groups an undefined one keeps, default the slot's now):
   *  the section is rebuilt and the instrument takes its entry at once. */
  setPitchExtGroups(slot, groups, before = null) {
    this.setPitchExtPayload(this.pitchExtPayloadWith([[slot, groups, before]]));
    this.instruments; // attach now, so the deltas are there for the caller
  }

  /**
   * The `IPit` section as a save writes it: an entry that no longer applies —
   * its instrument edited under it, emptied, or made another kind — is
   * RETIRED, as an IMix block no instrument names is. A section with nothing
   * to drop is written back byte for byte. undefined = as it is; null = drop.
   */
  _pitchExtForSave() {
    const payload = this.pitchExt();
    if (payload === null) return undefined;
    const insts = this.instruments;
    const map = this.pitchExtMap();
    const keep = [...map.entries()].filter(([id, e]) => this._usedSlots.has(id) && pitchExtApplies(insts[id], e));
    // The reader stops at an entry it cannot finish; a payload that parses to
    // what it holds and drops nothing is the one to keep.
    if (keep.length === map.size && buildPitchExtSection([...map.entries()]
      .map(([id, e]) => ({ ...e, instId: id })))?.length === payload.length) return undefined;
    return buildPitchExtSection(keep.sort((a, b) => a[0] - b[0]).map(([id, e]) => ({ ...e, instId: id })));
  }

  /** Set/replace a Project-Data section payload; null removes the section. */
  setSection(fourcc, payload) {
    const i = this.projSections.findIndex((s) => s.fourcc === fourcc);
    if (payload === null) {
      if (i >= 0) this.projSections.splice(i, 1);
    } else if (i >= 0) {
      this.projSections[i] = { fourcc, payload };
    } else {
      this.projSections.push({ fourcc, payload });
    }
  }

  // ── per-lane settings: `sLan` (file format §9.19) ──
  // Read through a cache keyed by the payload's identity, since the grids ask
  // for every visible lane on every paint; any write goes through setSection,
  // which replaces the payload and so retires the cache by itself.

  /** Map<songIndex, {count, stride, bytes}> of the section as it stands. */
  _laneMap() {
    const payload = this.projSections.find((s) => s.fourcc === LANE_FOURCC)?.payload ?? null;
    if (this._laneCache?.payload !== payload) {
      this._laneCache = { payload, map: parseLaneSection(payload) };
    }
    return this._laneCache.map;
  }

  _setLaneMap(map) {
    this.setSection(LANE_FOURCC, buildLaneSection(map));
    this.dirty = true;
  }

  /** Byte 0 (the flags) of lane `lane` in song `song`; 0 when nothing is said. */
  laneFlags(song, lane) {
    return laneByte(this._laneMap().get(song), lane, 0);
  }

  /** Set or clear flag `bit` of a lane. True when the document changed. */
  setLaneFlag(song, lane, bit, on) {
    const was = this.laneFlags(song, lane);
    const now = on ? was | bit : was & ~bit;
    if (now === was) return false;
    const map = new Map(this._laneMap());
    const e = laneEntryFor(map.get(song), lane, this.channelCount);
    e.bytes[lane * e.stride] = now;
    map.set(song, e);
    this._setLaneMap(map);
    return true;
  }

  /**
   * Shift song `song`'s lane records with its lanes (insertChannelOp /
   * removeChannelOp): `dir` +1 opens an empty record at `at` and pushes the
   * last lane's off the end, −1 closes `at` and fills the last lane with
   * `fill`. Returns the record that left (bytes, or null when it was empty),
   * for the inverse to put back.
   */
  shiftLaneRecords(song, at, dir, fill = null) {
    const map = this._laneMap();
    const old = map.get(song);
    if (!old && !fill) return null;
    const chans = this.channelCount;
    const e = laneEntryFor(old, chans - 1, chans);
    const s = e.stride;
    const rec = (l) => e.bytes.slice(l * s, (l + 1) * s);
    let left;
    if (dir > 0) {
      left = rec(chans - 1);
      e.bytes.copyWithin((at + 1) * s, at * s, (chans - 1) * s);
      e.bytes.fill(0, at * s, (at + 1) * s);
      if (fill) e.bytes.set(fill.subarray(0, s), at * s);
    } else {
      left = rec(at);
      e.bytes.copyWithin(at * s, (at + 1) * s, chans * s);
      e.bytes.fill(0, (chans - 1) * s, chans * s);
      if (fill) e.bytes.set(fill.subarray(0, s), (chans - 1) * s);
    }
    const next = new Map(map);
    next.set(song, e);
    this._setLaneMap(next);
    return left.some((b) => b !== 0) ? left : null;
  }

  /** Lane `lane`'s own notation in song `song` (sLan bit 1 + bytes 2…3,
   *  item 374), or null when it follows the song's. */
  laneNotation(song, lane) {
    const e = this._laneMap().get(song);
    return (laneByte(e, lane, 0) & LANE_FLAG_NOTATION) !== 0 ? laneWord(e, lane, LANE_NOTATION) : null;
  }

  /** Give lane `lane` notation `value`, or null to follow the song's. A view
   *  setting saved with the song, like the second effect column's: no undo
   *  step. True when the document changed. */
  setLaneNotation(song, lane, value) {
    if (this.laneNotation(song, lane) === value) return false;
    const map = new Map(this._laneMap());
    const e = laneEntryFor(map.get(song), lane, this.channelCount);
    const o = lane * e.stride;
    if (value === null) {
      e.bytes[o] &= ~LANE_FLAG_NOTATION;
      e.bytes[o + LANE_NOTATION] = 0;
      e.bytes[o + LANE_NOTATION + 1] = 0;
    } else {
      e.bytes[o] |= LANE_FLAG_NOTATION;
      e.bytes[o + LANE_NOTATION] = value & 0xff;
      e.bytes[o + LANE_NOTATION + 1] = (value >>> 8) & 0xff;
    }
    map.set(song, e);
    this._setLaneMap(map);
    return true;
  }

  // ── per-instrument notations: `INtn` (file format §9.20, item 374) ──
  // An entry is read only while its guard matches the name at its slot, so an
  // instrument deleted, imported over or renamed by anything that did not
  // carry the entry along sheds it; a rename here carries it
  // (instNotationRenamed), a renumber moves it (instNotationWithSlots).

  /** The `INtn` section decoded: Map(slot → {flags, notation, guard}), cached
   *  by payload identity. Guards are NOT checked here. */
  instNotationMap() {
    const payload = this.projSections.find((s) => s.fourcc === INTN_FOURCC)?.payload ?? null;
    if (this._intnCache?.payload !== payload) {
      this._intnCache = { payload, map: parseInstNotationSection(payload) };
    }
    return this._intnCache.map;
  }

  /** Slot `slot`'s entry when it still belongs to the instrument there, else
   *  null. The answers are cached against both the section and the name
   *  table, as the grids ask for every note they paint. */
  instNotationEntry(slot) {
    const map = this.instNotationMap();
    if (map.size === 0) return null;
    const names = this._namesOf("INam");
    if (this._intnValid?.map !== map || this._intnValid.names !== names) {
      this._intnValid = { map, names, slots: new Map() };
    }
    const s = slot & 0x3ff;
    let e = this._intnValid.slots.get(s);
    if (e === undefined) {
      const raw = map.get(s);
      e = raw && raw.guard === instNotationGuard(names[s] ?? "") ? raw : null;
      this._intnValid.slots.set(s, e);
    }
    return e;
  }

  /**
   * What instrument `slot` says about its notation: a notation index, "follow"
   * (it has none of its own, and wants no default either), or null (it says
   * nothing — Microtone gives a drum kit the drum names, others follow).
   */
  instNotation(slot) {
    const e = this.instNotationEntry(slot);
    if (!e) return null;
    return (e.flags & INTN_FOLLOW) !== 0 ? "follow" : e.notation;
  }

  /** The `INtn` payload with slot `slot` set to `value` (as instNotation
   *  returns it; null removes the entry), guarded against its current name. */
  instNotationPayloadWith(slot, value) {
    const map = new Map(this.instNotationMap());
    const s = slot & 0x3ff;
    if (value === null || value === undefined) map.delete(s);
    else {
      map.set(s, {
        flags: value === "follow" ? INTN_FOLLOW : 0,
        notation: value === "follow" ? 0 : value,
        guard: instNotationGuard(this.instrumentName(s)),
      });
    }
    return buildInstNotationSection(map);
  }

  /** The `INtn` payload once slot `slot` is renamed to the stored (escaped)
   *  name `name`: its entry re-guarded, so it stays. undefined = no change. */
  instNotationRenamed(slot, name) {
    const s = slot & 0x3ff;
    const e = this.instNotationEntry(s);
    if (!e) return undefined;
    const map = new Map(this.instNotationMap());
    map.set(s, { ...e, guard: instNotationGuard(name) });
    return buildInstNotationSection(map);
  }

  /** The `INtn` payload with every entry moved to `fn(slot)` (null drops it):
   *  a renumber's or a compaction's. undefined when nothing moves. */
  instNotationWithSlots(fn) {
    const map = this.instNotationMap();
    if (map.size === 0) return undefined;
    const out = new Map();
    let changed = false;
    for (const [id, e] of map) {
      const to = fn(id);
      if (to === null || to === undefined) { changed = true; continue; }
      if (to !== id) changed = true;
      out.set(to & 0x3ff, e);
    }
    return changed ? buildInstNotationSection(out) : undefined;
  }

  /** The `INtn` section as a save writes it: an entry that no longer belongs
   *  to its instrument (renamed or replaced under it, or its slot emptied) is
   *  retired. undefined = as it is; null = drop. */
  _instNotationsForSave() {
    const map = this.instNotationMap();
    if (map.size === 0) return undefined;
    const keep = new Map();
    for (const [id, e] of map) {
      if (this._usedSlots.has(id) && this.instNotationEntry(id) === e) keep.set(id, e);
    }
    return keep.size === map.size ? undefined : buildInstNotationSection(keep);
  }

  // ── release triggers: `IRel` (file format §9.22, item 404) ──
  // An instrument may name a release instrument, sounded as its note is let
  // go. An entry is read only while its guard matches the names of both
  // instruments, so a rename or an import by anything that did not carry it
  // sheds it; a rename here re-guards it (releasesRenamed), a renumber moves it
  // (releasesWithSlots), an import remaps it (bankmerge.js).

  /** The `IRel` payload, or null. */
  releasesPayload() {
    return this.projSections.find((s) => s.fourcc === IREL_FOURCC)?.payload ?? null;
  }

  /** The `IRel` section decoded: Map(slot → {release, flags, decay, guard}),
   *  cached by payload identity. Guards are NOT checked here. */
  releaseMap() {
    const payload = this.releasesPayload();
    if (this._irelCache?.payload !== payload) this._irelCache = { payload, map: parseReleaseSection(payload) };
    return this._irelCache.map;
  }

  /** Slot `slot`'s release entry while it still belongs to the two instruments
   *  it names (guard), else null. */
  releaseEntry(slot) {
    const raw = this.releaseMap().get(slot & 0x3ff);
    if (!raw || raw.release === 0) return null;
    const names = this._namesOf("INam");
    return raw.guard === releaseGuard(names[slot & 0x3ff] ?? "", names[raw.release] ?? "") ? raw : null;
  }

  /** The instruments whose release instrument is `slot`. */
  releaseOwners(slot) {
    const out = [];
    for (const id of this.releaseMap().keys()) if (this.releaseEntry(id)?.release === (slot & 0x3ff)) out.push(id);
    return out;
  }

  /** The `IRel` payload with slot `slot`'s entry set to `value` —
   *  {release, flags, decay}, guarded against the names as they stand (or as
   *  `names`, a Map slot → stored name, says they will) — or removed (null). */
  releasePayloadWith(slot, value, names = null) {
    const map = new Map(this.releaseMap());
    const s = slot & 0x3ff;
    const nameOf = (k) => names?.get(k) ?? this.instrumentName(k);
    if (!value || !value.release) map.delete(s);
    else {
      map.set(s, {
        release: value.release & 0x3ff, flags: value.flags ?? 0, decay: value.decay ?? 0,
        guard: releaseGuard(nameOf(s), nameOf(value.release & 0x3ff)),
      });
    }
    return buildReleaseSection(map);
  }

  /** The `IRel` payload once slot `slot` is renamed to the stored (escaped)
   *  `name`: every entry it is either end of, re-guarded. undefined = none. */
  releasesRenamed(slot, name) {
    const s = slot & 0x3ff;
    const nameOf = (k) => (k === s ? name : this.instrumentName(k));
    const map = new Map(this.releaseMap());
    let changed = false;
    for (const [id, raw] of map) {
      if (id !== s && raw.release !== s) continue;
      if (this.releaseEntry(id) !== raw) continue; // already outdated: left to the save
      map.set(id, { ...raw, guard: releaseGuard(nameOf(id), nameOf(raw.release)) });
      changed = true;
    }
    return changed ? buildReleaseSection(map) : undefined;
  }

  /** The `IRel` payload with both ends of every entry moved by `fn(slot)` (null
   *  drops the entry): a renumber's or a compaction's. The names move with the
   *  instruments, so the guards stand. undefined when nothing moves. */
  releasesWithSlots(fn) {
    const map = this.releaseMap();
    if (map.size === 0) return undefined;
    const out = new Map();
    let changed = false;
    for (const [id, e] of map) {
      const to = fn(id), rel = fn(e.release);
      if (to === null || to === undefined || rel === null || rel === undefined) { changed = true; continue; }
      if (to !== id || rel !== e.release) changed = true;
      out.set(to & 0x3ff, { ...e, release: rel & 0x3ff });
    }
    return changed ? buildReleaseSection(out) : undefined;
  }

  /** The `IRel` section as a save writes it: an entry whose guard no longer
   *  matches, or whose either end is empty, is retired. undefined = as it is;
   *  null = drop. */
  _releasesForSave() {
    const map = this.releaseMap();
    if (map.size === 0) return undefined;
    this.instruments; // ensure _usedSlots
    const keep = new Map();
    for (const [id, e] of map) {
      if (this._usedSlots.has(id) && this._usedSlots.has(e.release) && this.releaseEntry(id) === e) keep.set(id, e);
    }
    return keep.size === map.size ? undefined : buildReleaseSection(keep);
  }

  /** What the engine is handed (AudioSystem.setReleases, loadIntoEngine): the
   *  `IRel` payload and the `INam` payload it checks the guards against, or
   *  null for none. */
  releasesForEngine() {
    const bytes = this.releasesPayload();
    if (bytes === null) return null;
    return { bytes, names: this.projSections.find((s) => s.fourcc === "INam")?.payload ?? null };
  }

  // ── what an instrument makes of its lane's controllers: `IMod` (file format
  // §9.25, item 422) ──
  // Conditions (a layer that sounds only under the pedal) and routes (the
  // wheel moves the vibrato), per instrument and guarded by its name, as an
  // `INtn` entry is — and carried by the same hands: a rename re-guards it
  // (instModsRenamed), a renumber moves it (instModsWithSlots), an import or a
  // copy brings it (bankmerge.js).

  /** The `IMod` payload, or null. */
  instModsPayload() {
    return this.projSections.find((s) => s.fourcc === IMOD_FOURCC)?.payload ?? null;
  }

  /** The `IMod` section decoded: Map(slot → {guard, items}), cached by payload
   *  identity. Guards are NOT checked here. */
  instModMap() {
    const payload = this.instModsPayload();
    if (this._imodCache?.payload !== payload) this._imodCache = { payload, map: parseInstModSection(payload) };
    return this._imodCache.map;
  }

  /** Slot `slot`'s items while its entry still belongs to the instrument there
   *  (guard); [] otherwise. */
  instModItems(slot) {
    const raw = this.instModMap().get(slot & 0x3ff);
    return raw && raw.guard === instModGuard(this._namesOf("INam")[slot & 0x3ff] ?? "") ? raw.items : [];
  }

  /** The `IMod` payload once slot `slot` is renamed to the stored (escaped)
   *  `name`: its entry re-guarded. undefined = no change. */
  instModsRenamed(slot, name) {
    const s = slot & 0x3ff, items = this.instModItems(s);
    if (items.length === 0) return undefined;
    return buildInstModSection(new Map(this.instModMap()).set(s, { guard: instModGuard(name), items }));
  }

  /** The `IMod` payload with every entry moved to `fn(slot)` (null drops it):
   *  a renumber's or a compaction's. undefined when nothing moves. */
  instModsWithSlots(fn) {
    const out = new Map();
    let changed = false;
    for (const [id, e] of this.instModMap()) {
      const to = fn(id);
      if (to !== id) changed = true;
      if (to !== null && to !== undefined) out.set(to & 0x3ff, e);
    }
    return changed ? buildInstModSection(out) : undefined;
  }

  /** The `IMod` section as a save writes it: an entry that no longer belongs to
   *  its instrument is retired. undefined = as it is; null = drop. */
  _instModsForSave() {
    this.instruments; // ensure _usedSlots
    return this.instModsWithSlots((id) => (this._usedSlots.has(id) && this.instModItems(id).length > 0 ? id : null));
  }

  // ── the project's articulations: `PEfc` (item 512, file format §9.26) — what the
  // commands a … z do. The song's side, not the bank's: its patterns name them.

  /** The `PEfc` payload, or null. */
  articulationsPayload() { return this.projSections.find((s) => s.fourcc === PEFC_FOURCC)?.payload ?? null; }

  /** The section decoded: Map(letter → articulation), cached by payload identity.
   *  Read-only: an edit writes the section (doc/articulations.js articulationsWith). */
  articulations() {
    const payload = this.articulationsPayload();
    if (this._pefcCache?.payload !== payload) this._pefcCache = { payload, map: parseArticulationSection(payload) };
    return this._pefcCache.map;
  }

  /** What the engine is handed (AudioSystem.setInstMods, loadIntoEngine): the
   *  `IMod` payload and the `INam` payload it checks the guards against, or
   *  null for none. */
  instModsForEngine() {
    const bytes = this.instModsPayload();
    if (bytes === null) return null;
    return { bytes, names: this.projSections.find((s) => s.fourcc === "INam")?.payload ?? null };
  }

  /**
   * Is instrument `slot` a drum KIT — a percussion instrument whose sound is
   * split over the keyboard (at least DRUM_KIT_ZONES Ixmp zones, its own and
   * its layers')? What a soundfont's or a MIDI file's drum kit always is, and a
   * single drum (an OPL rhythm voice, an FM kick, a tracker's snare) never.
   */
  isDrumKit(slot) {
    const insts = this.instruments;
    const inst = insts[slot & 0x3ff];
    if (!inst || !inst.isPercussion) return false;
    let zones = inst.extraPatches?.length ?? 0;
    for (const k of inst.sourceSlots ?? []) zones += insts[k]?.extraPatches?.length ?? 0;
    return zones >= DRUM_KIT_ZONES;
  }

  /** Song `idx` was removed: its lane records go, and later songs' move down. */
  removeSongLanes(idx) {
    const map = this._laneMap();
    if (map.size === 0) return;
    const next = new Map();
    for (const [k, e] of map) if (k !== idx) next.set(k > idx ? k - 1 : k, e);
    this._setLaneMap(next);
  }

  // ── per-song editor state: `sEdt` (file format §9.21, item 388) ──
  // The marker, what the transport counts in, and per-cue row highlights.
  // Saved with the song and written straight, without an undo step, as the
  // song's own row highlights are; read through a cache keyed by the
  // payload's identity, as sLan is (the grids ask on every paint).

  /** Map<songIndex, entry> of the section as it stands (song-editor-section.js). */
  _editorMap() {
    const payload = this.projSections.find((s) => s.fourcc === SONG_EDITOR_FOURCC)?.payload ?? null;
    if (this._editorCache?.payload !== payload) {
      this._editorCache = { payload, map: parseSongEditorSection(payload) };
    }
    return this._editorCache.map;
  }

  /** Rewrite song `song`'s entry with `edit(entry)` (a copy). True when the
   *  section's bytes changed. */
  _editSongEditor(song, edit) {
    const map = this._editorMap();
    const e = songEditorCopy(map.get(song));
    edit(e);
    const next = new Map(map);
    next.set(song, e);
    const payload = buildSongEditorSection(next);
    const old = this.projSections.find((s) => s.fourcc === SONG_EDITOR_FOURCC)?.payload ?? null;
    if (bytesEqual(old, payload)) return false;
    this.setSection(SONG_EDITOR_FOURCC, payload);
    this.dirty = true;
    return true;
  }

  /** Song `song`'s marker (an absolute song row), or null. */
  songMarker(song) {
    return editorMarker(this._editorMap().get(song));
  }
  setSongMarker(song, row) {
    return this._editSongEditor(song, (e) => setEditorMarker(e, row));
  }

  /** Does song `song`'s transport count bars and beats (else cues and rows)? */
  transportBeats(song) {
    return ((this._editorMap().get(song)?.fixed[0] ?? 0) & EDITOR_FLAG_BEATS) !== 0;
  }
  setTransportBeats(song, on) {
    return this._editSongEditor(song, (e) => {
      if (on) e.fixed[0] |= EDITOR_FLAG_BEATS;
      else e.fixed[0] &= ~EDITOR_FLAG_BEATS;
    });
  }

  /** Song `song`'s sub-beat row highlight: rows to a sub-beat, counted from
   *  each beat's first row (0: none). Its beat and bar are sMet's, which has no
   *  room for a third. */
  songSubBeat(song) {
    return editorSubBeat(this._editorMap().get(song));
  }
  setSongSubBeat(song, rows) {
    return this._editSongEditor(song, (e) => setEditorSubBeat(e, beatByte(rows)));
  }

  /** Cue `cue`'s own row highlights {pri, sec, sub} (0 = the song's), or null. */
  cueBeats(song, cue) {
    const r = this._editorMap().get(song)?.cues.get(cue);
    return r && (r.pri || r.sec || r.sub) ? { pri: r.pri, sec: r.sec, sub: r.sub } : null;
  }
  /** Every cue of song `song` with highlights of its own: Map<cue, {pri, sec, sub}>. */
  cueBeatsMap(song) {
    const out = new Map();
    for (const [cue, r] of this._editorMap().get(song)?.cues ?? []) {
      if (r.pri || r.sec || r.sub) out.set(cue, { pri: r.pri, sec: r.sec, sub: r.sub });
    }
    return out;
  }
  /** Give cues `cues` highlights of their own (0 or null: the song's). */
  setCueBeats(song, cues, pri, sec, sub = 0) {
    const p = beatByte(pri), q = beatByte(sec), u = beatByte(sub);
    return this._editSongEditor(song, (e) => {
      for (const cue of cues) {
        const r = e.cues.get(cue);
        if (p === 0 && q === 0 && u === 0 && !r?.rest?.some((b) => b !== 0)) e.cues.delete(cue);
        else e.cues.set(cue, { pri: p, sec: q, sub: u, rest: r?.rest ?? new Uint8Array(0) });
      }
    });
  }

  /** The section's payload as it stands (an op captures it for its inverse). */
  songEditorPayload() {
    return this.projSections.find((s) => s.fourcc === SONG_EDITOR_FOURCC)?.payload ?? null;
  }
  restoreSongEditorPayload(payload) {
    this.setSection(SONG_EDITOR_FOURCC, payload);
  }

  /** Song `song`'s cue records carried through a structural edit
   *  (remapPatternsOp): `cueFrom[k]` the cue output cue k came from. */
  remapSongEditorCues(song, cueFrom) {
    const map = this._editorMap();
    if (!map.has(song)) return;
    const next = new Map(map);
    next.set(song, remapEditorCues(map.get(song), cueFrom));
    this.setSection(SONG_EDITOR_FOURCC, buildSongEditorSection(next));
  }

  /** Lengthen/Shorten song (item 423): every cue's own row highlights, and the
   *  song's sub-beat, scaled ({mul} or {div}, scaleBeat) and the marker moved
   *  to `marker` (an absolute row; undefined leaves it, null clears it). */
  reshapeSongEditor(song, scale, marker) {
    return this._editSongEditor(song, (e) => {
      if (scale) {
        for (const r of e.cues.values()) for (const k of ["pri", "sec", "sub"]) if (r[k]) r[k] = scaleBeat(r[k], scale);
        if (editorSubBeat(e)) setEditorSubBeat(e, scaleBeat(editorSubBeat(e), scale));
      }
      if (marker !== undefined && editorMarker(e) !== null) setEditorMarker(e, marker);
    });
  }

  /** Song `idx` was removed: its editor state goes, and later songs' move down. */
  removeSongEditor(idx) {
    const map = this._editorMap();
    if (map.size === 0) return;
    const next = new Map();
    for (const [k, e] of map) if (k !== idx) next.set(k > idx ? k - 1 : k, e);
    this.setSection(SONG_EDITOR_FOURCC, buildSongEditorSection(next));
  }

  /** 0x1E-separated name-table lookup (INam / SNam / pNam / IMcn). */
  _nameTable(fourcc) {
    const sec = this.projSections.find((s) => s.fourcc === fourcc);
    if (!sec) return [];
    const dec = new TextDecoder();
    const parts = [];
    let start = 0;
    for (let i = 0; i <= sec.payload.length; i++) {
      if (i === sec.payload.length || sec.payload[i] === 0x1e) {
        parts.push(dec.decode(sec.payload.subarray(start, i)));
        start = i + 1;
      }
    }
    return parts;
  }

  /**
   * _nameTable, decoded once per payload. The single-name getters below are
   * asked every frame (the Timeline's lane headers name their pattern), and
   * decoding the whole table per lookup was a tenth of that view's paint.
   * Keyed on the payload's identity: a name table is only ever replaced
   * (setSection), never edited in place. The array is shared, so it is for
   * reading — _nameTable still hands out a fresh one to anyone who edits.
   */
  _namesOf(fourcc) {
    const sec = this.projSections.find((s) => s.fourcc === fourcc);
    const payload = sec ? sec.payload : null;
    this._nameCache ??= new Map();
    let c = this._nameCache.get(fourcc);
    if (c === undefined || c.payload !== payload) {
      c = { payload, names: payload === null ? [] : this._nameTable(fourcc) };
      this._nameCache.set(fourcc, c);
    }
    return c.names;
  }

  instrumentName(slot) { return this._namesOf("INam")[slot] ?? ""; }
  sampleName(index) { return this._namesOf("SNam")[index] ?? ""; }
  patternName(idx) { return this._namesOf("pNam")[idx] ?? ""; }
  /** Mixing chain `id`'s name (IMcn, item 247), escaped; "" = unnamed. */
  imixName(id) { return id > 0 ? this._namesOf(IMCN_FOURCC)[id] ?? "" : ""; }

  /**
   * One of the four project strings (§9.2): "PNam" / "PCom" / "PCpr" / "PMsg",
   * decoded as UTF-8 up to the first NUL (the terminator is optional, so a
   * payload without one is taken whole). Returns null when the section is
   * absent, which callers distinguish from a section holding "".
   */
  projectString(fourcc) {
    const sec = this.projSections.find((s) => s.fourcc === fourcc);
    if (!sec) return null;
    const nul = sec.payload.indexOf(0);
    const end = nul < 0 ? sec.payload.length : nul;
    return new TextDecoder().decode(sec.payload.subarray(0, end));
  }

  /**
   * Sample-pool regions from the "SRgn" section (item 175, §9.11): the long
   * recordings loaded into memory that no instrument claims, ascending by
   * pointer. Cached by payload identity like customNotations() — undo/redo
   * swaps the payload ref, which invalidates naturally.
   *
   * A region is editor state: it reserves and names pool bytes, and playback
   * never reads it. Everything that ALLOCATES or FREES pool bytes must consult
   * it, though, or the first byte of a 4 MB recording is where the next
   * imported drum hit lands.
   */
  sampleRegions() {
    const sec = this.projSections.find((s) => s.fourcc === "SRgn");
    const payload = sec ? sec.payload : null;
    // A region past the end of the pool is dropped (§9.9): the pool's size is
    // part of the key, since a plan may grow it (item 427).
    const poolSize = this.poolSize;
    if (!this._srgnCache || this._srgnCache.payload !== payload || this._srgnCache.poolSize !== poolSize) {
      this._srgnCache = { payload, poolSize, regions: payload ? parseRegionPayload(payload, poolSize) : [] };
    }
    return this._srgnCache.regions;
  }

  /**
   * Every song's mastering chain (item 178, §9.12), as `{songIndex: params}`.
   * Cached by payload identity like customNotations() — undo/redo swaps the
   * payload ref, which invalidates naturally.
   */
  masteringMap() {
    const sec = this.projSections.find((s) => s.fourcc === MASTERING_FOURCC);
    const payload = sec ? sec.payload : null;
    if (!this._smstCache || this._smstCache.payload !== payload) {
      this._smstCache = { payload, map: payload ? parseMasteringSection(payload) : {} };
    }
    return this._smstCache.map;
  }

  /**
   * One song's mastering chain, never null: a song that declares none gets the
   * neutral chain, which is defined to change nothing. Callers therefore never
   * have to ask whether the section exists.
   */
  mastering(songIndex = 0) {
    return this.masteringMap()[songIndex] ?? defaultMastering();
  }

  /** The `sMst` payload this document WOULD carry with `params` installed on
   *  `songIndex` — null when that would leave every song neutral, which is how
   *  the section disappears again when a chain is reset. */
  masteringPayloadWith(songIndex, params) {
    return buildMasteringSection({ ...this.masteringMap(), [songIndex]: params });
  }

  /**
   * The instruments' mixing chains (item 217, §9.15) as {blocks: Map<id,
   * block>, problems}. Cached by payload identity like masteringMap(). A block
   * the section declares INVALID is not in the map — and so is not on any
   * instrument and is not written back — and `problems` says why.
   */
  imixMap() {
    const sec = this.projSections.find((s) => s.fourcc === IMIX_FOURCC);
    const payload = sec ? sec.payload : null;
    if (!this._imixCache || this._imixCache.payload !== payload) {
      this._imixCache = {
        payload,
        ...(payload ? parseImixSection(payload) : { blocks: new Map(), problems: [] }),
      };
    }
    return this._imixCache;
  }

  /**
   * The `ILyr` section (item 280, §9.17) decoded: {entries: Map slot → entry,
   * problems}, cached against the payload's identity like imixMap. An entry
   * is the section's (lyric-section.js) — treat it as read-only; an edit
   * builds a new one and goes through setLyricOp.
   */
  lyricMap() {
    const sec = this.projSections.find((s) => s.fourcc === ILYR_FOURCC);
    const payload = sec ? sec.payload : null;
    if (!this._lyricCache || this._lyricCache.payload !== payload) {
      this._lyricCache = {
        payload,
        ...(payload ? parseLyricSection(payload) : { entries: new Map(), problems: [] }),
      };
    }
    return this._lyricCache;
  }

  /** Slot `slot`'s lyrics, or null — a slot whose record is not a formant
   *  instrument has none, whatever the section says (it is inert there). */
  lyricEntry(slot) {
    const e = this.lyricMap().entries.get(slot & 0x3ff) ?? null;
    return e !== null && this.instruments[slot & 0x3ff].isFormant ? e : null;
  }

  /** Is slot `slot` a LYRIC instrument (a formant instrument with lyrics)? */
  isLyricSlot(slot) { return this.lyricEntry(slot) !== null; }

  /** Every entry whose instrument is a formant instrument, ascending by slot —
   *  what a player is given. */
  lyricEntries() {
    return [...this.lyricMap().entries.values()]
      .filter((e) => this.instruments[e.instId & 0x3ff].isFormant)
      .sort((a, b) => a.instId - b.instId);
  }

  /** The `ILyr` payload with slot `slot`'s entry replaced by `entry` (null =
   *  removed), every other entry kept; null when none is left. */
  lyricPayloadWith(slot, entry) {
    const map = new Map(this.lyricMap().entries);
    if (entry === null) map.delete(slot & 0x3ff);
    else map.set(slot & 0x3ff, { ...entry, instId: slot & 0x3ff });
    return map.size === 0 ? null : buildLyricSection(map.values());
  }

  /**
   * The `ILyr` section as a save writes it: an entry whose instrument is no
   * longer a formant instrument (deleted, or made something else) is RETIRED,
   * as an IMix block no instrument names is; so are the entries the reader
   * found invalid. A section with nothing to drop is written back byte for
   * byte. undefined = as it is; null = drop the section.
   */
  _lyricsForSave() {
    const sec = this.projSections.find((s) => s.fourcc === ILYR_FOURCC);
    if (!sec) return undefined;
    const { entries, problems } = this.lyricMap();
    const keep = this.lyricEntries();
    if (problems.length === 0 && keep.length === entries.size) return undefined;
    return keep.length === 0 ? null : buildLyricSection(keep);
  }

  /** Every block, ascending by id. */
  imixBlocks() {
    return [...this.imixMap().blocks.values()].sort((a, b) => a.id - b.id);
  }

  /** One block, or null. */
  imixBlock(id) { return this.imixMap().blocks.get(id) ?? null; }

  /** The `IMix` payload this document would carry with `block` installed under
   *  its id (null = remove that id). Every other block is kept — retiring the
   *  ones no instrument names is the SAVE's job, never an edit's. */
  imixPayloadWith(id, block) {
    const map = new Map(this.imixMap().blocks);
    if (block === null) map.delete(id); else map.set(id, block);
    return buildImixSection(map.values());
  }

  /**
   * Fold or unfold piece `fourcc` of block `id` in the editor (§9.15's `f`).
   * Not an op: folding is how the chain is shown, so it never enters the undo
   * history — like the beat grid, it only marks the file unsaved. Returns
   * whether anything changed (false for a piece the block does not hold).
   */
  setImixFolded(id, fourcc, folded) {
    const sec = this.projSections.find((s) => s.fourcc === IMIX_FOURCC);
    if (!sec) return false;
    const next = imixWithFolded(sec.payload, id, fourcc, folded);
    if (next === sec.payload) return false;
    this.setSection(IMIX_FOURCC, next);
    this.dirty = true;
    return true;
  }

  /** The lowest IMix id no block holds, or 0 when all 255 are taken. */
  freeImixId() { return freeImixId(new Set(this.imixMap().blocks.keys())); }

  /** Slots (ascending) whose record names block `id`. */
  imixUsers(id) {
    const out = [];
    for (const s of this.usedInstrumentSlots()) if (this.instruments[s].imixId === id) out.push(s);
    return out;
  }

  /** Every block id some instrument names. */
  referencedImixIds() {
    const ids = new Set();
    for (const s of this.usedInstrumentSlots()) {
      const id = this.instruments[s].imixId;
      if (id !== 0) ids.add(id);
    }
    return ids;
  }

  /**
   * The `IMix` section as a save writes it: blocks no instrument names are
   * RETIRED (item 217 — at save time and never sooner, so taking an
   * instrument off a chain and putting it back within a session finds the
   * chain intact), and so are blocks the reader found invalid. A section
   * with nothing to drop is written back byte for byte.
   */
  _imixForSave() {
    const sec = this.projSections.find((s) => s.fourcc === IMIX_FOURCC);
    if (!sec) return undefined;
    const { blocks, problems } = this.imixMap();
    const keep = this.referencedImixIds();
    const retire = problems.some((p) => p.kind === "invalid") ||
      [...blocks.keys()].some((id) => !keep.has(id));
    return retire ? buildImixSection(blocks.values(), keep) : sec.payload;
  }

  /**
   * The `IMcn` section as a save writes it: a name goes with its chain, so the
   * names of the blocks the save retires (and of ids that hold no block) are
   * blanked. undefined = write the section as it is; null = drop it.
   */
  _imixNamesForSave() {
    const sec = this.projSections.find((s) => s.fourcc === IMCN_FOURCC);
    if (!sec) return undefined;
    const { blocks } = this.imixMap();
    const keep = this.referencedImixIds();
    const names = this._nameTable(IMCN_FOURCC);
    let changed = false;
    for (let id = 0; id < names.length; id++) {
      if (names[id] !== "" && (id === 0 || !blocks.has(id) || !keep.has(id))) { names[id] = ""; changed = true; }
    }
    if (!changed) return undefined;
    return trimNameTable(new TextEncoder().encode(names.join("\x1e")));
  }

  /**
   * The keyboard layout the project carries (item 189.1, §9.13) as `.taudkey`
   * TEXT, or null when it carries none.
   *
   * Text, not a parsed spec: what a keymap MEANS is the UI's business
   * (src/ui/keymap.js), and the document's job is only to hold the bytes and
   * hand them back verbatim — which is also what lets a layout written by a
   * later version ride through a save untouched.
   */
  embeddedKeymap() { return this.projectString(KEYMAP_FOURCC); }

  /** Custom notation definitions from the "nota" section, cached by payload
   *  identity — undo/redo swaps the payload ref, invalidating naturally. */
  customNotations() {
    const sec = this.projSections.find((s) => s.fourcc === "nota");
    const payload = sec ? sec.payload : null;
    if (!this._notaCache || this._notaCache.payload !== payload) {
      this._notaCache = { payload, defs: payload ? parseNotaPayload(payload) : [] };
    }
    return this._notaCache.defs;
  }

  /** Preset for an sMet notation value in the custom range (65520..65535);
   *  null when the value is out of range or the slot is undefined here. */
  customPreset(value) {
    const slot = slotForNotationValue(value);
    if (slot < 0) return null;
    const def = this.customNotations().find((d) => d.slot === slot);
    return def ? defToPreset(def) : null;
  }

  /** Build a new name-table payload (`fourcc`) with `escaped` (ASCII,
   *  \uHHHH-escaped) at `index`. Untouched entries keep their exact bytes — the
   *  section is split on 0x1E at the byte level (not re-encoded) so imported
   *  names round-trip verbatim. Missing leading entries are padded empty. */
  _buildNameTable(fourcc, index, escaped) {
    const sec = this.projSections.find((s) => s.fourcc === fourcc);
    const src = sec ? sec.payload : new Uint8Array(0);
    const segs = [];
    let start = 0;
    for (let i = 0; i <= src.length; i++) {
      if (i === src.length || src[i] === 0x1e) { segs.push(src.slice(start, i)); start = i + 1; }
    }
    while (segs.length <= index) segs.push(new Uint8Array(0));
    segs[index] = new TextEncoder().encode(escaped);
    const total = segs.reduce((n, s) => n + s.length, 0) + (segs.length - 1);
    const out = new Uint8Array(Math.max(0, total));
    let off = 0;
    segs.forEach((s, i) => { if (i > 0) out[off++] = 0x1e; out.set(s, off); off += s.length; });
    return out;
  }

  buildSampleNames(index, escaped) { return this._buildNameTable("SNam", index, escaped); }
  buildInstrumentNames(slot, escaped) { return this._buildNameTable("INam", slot, escaped); }
  buildPatternNames(idx, escaped) { return this._buildNameTable("pNam", idx, escaped); }
  /** The IMcn payload with chain `id` named `escaped` ("" = unnamed), or null
   *  when no chain would be left with a name. */
  buildImixNames(id, escaped) { return trimNameTable(this._buildNameTable(IMCN_FOURCC, id, escaped)); }

  /**
   * Deduped sample census across base instruments + Ixmp patches, sorted by
   * pool pointer: [{ptr, len, rate, loopStart, loopEnd, loopMode, chanPtrs,
   * chanMode, users}]. SNam names map by pool order (converter emission order).
   * `patchOverrides` (Map slot → patches[]|null) substitutes a slot's Ixmp
   * patches WITHOUT applying them — the patch editor uses it to compute the
   * prospective census (and the SNam realignment it implies) before an edit.
   *
   * A MULTI-CHANNEL sample (Ixmp 's', item 90) is ONE census entry, keyed by
   * its first channel's span, with `chanPtrs` holding the extra channels'
   * pointers (same length/loop/rate). One sample = one name = one row in the
   * Samples view; every consumer that frees or moves pool bytes has to walk
   * `chanPtrs` too — allSpans() is the shorthand for that.
   */
  sampleList(patchOverrides = null) {
    const byKey = new Map();
    const add = (ptr, len, rate, loopStart, loopEnd, loopMode, user,
                 chanPtrs = [], chanMode = 0) => {
      if (len <= 0) return;
      const key = `${ptr}:${len}`;
      let e = byKey.get(key);
      if (!e) {
        e = { ptr, len, rate, loopStart, loopEnd, loopMode, chanPtrs, chanMode,
              users: new Set() };
        byKey.set(key, e);
      } else if (chanPtrs.length > e.chanPtrs.length) {
        // A span used both as a mono base sample and as a stereo patch's first
        // channel is stereo — the extra channels exist either way.
        e.chanPtrs = chanPtrs;
        e.chanMode = chanMode;
      }
      e.users.add(user);
    };
    for (const s of this.usedInstrumentSlots()) {
      const inst = this.instruments[s];
      if (!inst.isMeta) {
        add(inst.samplePtr, inst.sampleLength, inst.samplingRate,
            inst.sampleLoopStart, inst.sampleLoopEnd, inst.loopMode, s);
      }
      // A formant instrument (item 212) claims a noise sample per consonant slot
      // besides its source; each is a sample of the census like any other.
      if (inst.isFormant) {
        for (const sl of inst.formant.slots) {
          if (sl.len > 0) add(sl.ptr, sl.len, sl.rate, 0, 0, 0, s);
        }
      }
      // A lyric instrument (item 280) claims the noise its lyrics' consonants
      // read, as its record's slots do.
      const lyric = inst.isFormant ? this.lyricMap().entries.get(s) : undefined;
      if (lyric) for (const sp of lyricRecipeSpans(lyric)) add(sp.ptr, sp.len, sp.rate, 0, 0, 0, s);
      const patches = patchOverrides?.has(s) ? patchOverrides.get(s) : inst.extraPatches;
      if (patches !== null) {
        for (const p of patches) {
          add(p.samplePtr, p.sampleLength, p.samplingRate,
              p.loopStart, p.loopEnd, p.loopMode, s,
              p.hasChanBlock ? p.chanPtrs.slice(0, Math.max(0, p.chanCount - 1)) : [],
              p.chanMode ?? 0);
        }
      }
    }
    const list = [...byKey.values()].sort((a, b) => a.ptr - b.ptr);
    list.forEach((e, i) => { e.index = i; e.name = this.sampleName(i); e.users = [...e.users]; });
    return list;
  }

  /** 256-byte record for slot, regenerated from the decoded TaudInst. */
  instRecordBytes(slot) {
    const inst = this.instruments[slot & 0x3ff];
    const rec = new Uint8Array(256);
    for (let i = 0; i < 256; i++) rec[i] = inst.getByte(i);
    return rec;
  }

  /** Fold decoded-instrument edits back into the image's inst region —
   *  edited slots only, so unedited records round-trip byte-exact. */
  /** Drop the decoded-instrument cache so the next access re-decodes from the
   *  (possibly replaced) image; also clears pending-edit state. Used by bank-level
   *  ops that swap the whole image + Ixmp (import / cleanup). */
  _resetInstrumentCache() {
    this._instruments = null;
    this._instrumentsEdited = false;
    this._editedSlots.clear();
  }

  _rebuildInstRegion() {
    if (!this._instrumentsEdited || this.sampleInstImage === null) return;
    const instRegion = this.sampleInstImage.subarray(this.poolSize);
    for (const s of this._editedSlots) {
      instRegion.set(this.instRecordBytes(s), s * 256);
    }
    this._editedSlots.clear();
    this._instrumentsEdited = false;
  }

  /** Regenerate the sMet section from meta.songMeta (writer format of
   *  taud.mjs:555-570). Only called when metadata was edited, so unedited
   *  documents keep their original section bytes (byte-exact round trips). */
  _rebuildSMet() {
    if (!this.smetEdited) return;
    const enc = new TextEncoder();
    const out = [];
    const idxs = Object.keys(this.meta.songMeta).map(Number).sort((a, b) => a - b);
    for (const idx of idxs) {
      const m = this.meta.songMeta[idx];
      const sub = [
        m.notation & 0xff, (m.notation >>> 8) & 0xff,
        (m.beatPri | 0) & 0xff, (m.beatSec | 0) & 0xff,
        ...enc.encode(m.name ?? ""), 0,
        ...enc.encode(m.composer ?? ""), 0,
        ...enc.encode(m.copyright ?? ""), 0,
      ];
      out.push(idx & 0xff,
        sub.length & 0xff, (sub.length >>> 8) & 0xff,
        (sub.length >>> 16) & 0xff, (sub.length >>> 24) & 0xff,
        ...sub);
    }
    const payload = Uint8Array.from(out);
    const existing = this.projSections.findIndex((s) => s.fourcc === "sMet");
    if (existing >= 0) this.projSections[existing] = { fourcc: "sMet", payload };
    else this.projSections.push({ fourcc: "sMet", payload });
    this.smetEdited = false;
  }

  /**
   * Widen every pattern in the project to the version-3 cell (§5.5) — what
   * opening a format-1/2 project does, since format 3 is the only one the
   * editor writes (app.js loadBytes; upgradeCellFormatOp wraps it for a
   * document already open).
   *
   * Each song's notes are moved onto its notation's 65536-TET grid as they
   * widen: a word sitting exactly on a degree of the 4096-TET table becomes
   * that degree's precise pitch (at most half a 4096-TET unit, 0.15 cent, away),
   * so the old notes and the ones typed from now on are one grid, not two that
   * differ by a rounding. Anything off the grid keeps its word.
   */
  upgradeToWideCells() {
    if (this.wideCells) return 0;
    let n = 0;
    this.songs.forEach((song, si) => {
      // Still narrow here, so this is the notation's 4096-TET form.
      const preset = presetForNotation(this.meta.songMeta[si]?.notation ?? 120, this);
      song.patterns = song.patterns.map((rows) => {
        if (!rows) return rows;
        n++;
        const wide = decodePattern(widenPattern(encodePattern(rows, false)), true);
        for (const cell of wide) cell.note = legacyToFine(cell.note, preset);
        return wide;
      });
    });
    this.fmtVer = TAUD_VERSION_WIDE;
    this.wideCells = true;
    this._emptyPattern = null; // its width just changed
    return n;
  }

  /**
   * Bring every instrument's volume envelopes to 8 bits (file format §7.2,
   * byte 14 bit 6) — what opening a project does, after upgradeToWideCells: a
   * format-3 project's volumes are 0…255 everywhere, its envelopes included.
   * A record already 8-bit, a table metainstrument and an empty slot are left
   * as they are; an Ixmp patch's envelope follows its instrument. Works on the
   * image and the patch blobs, before anything is decoded or edited, and does
   * not mark the project changed: the file is untouched until it is saved.
   * Returns how many instruments it converted.
   */
  upgradeVolEnvelopes() {
    if (!this.wideCells || this.sampleInstImage === null) return 0;
    this._rebuildInstRegion();
    const region = this.sampleInstImage.subarray(this.poolSize);
    const blobs = new Map(this.ixmp.map((e, i) => [e.instId & 0x3ff, i]));
    let n = 0;
    for (let s = 0; s < 1024; s++) {
      const rec = region.subarray(s * 256, (s + 1) * 256);
      if (rec.every((b) => b === 0)) continue;
      const at = blobs.get(s);
      const out = widenInstrumentVolEnv(rec, at === undefined ? null : this.ixmp[at].blob);
      if (out.record === rec) continue;
      rec.set(out.record);
      if (at !== undefined) this.ixmp[at] = { ...this.ixmp[at], blob: out.blob };
      n++;
    }
    if (n > 0) {
      if (this.ixmp.length > 0 && this.projSections.some((x) => x.fourcc === "Ixmp")) {
        this.setSection("Ixmp", buildIxmpSection(this.ixmp));
      }
      this._resetInstrumentCache();
    }
    return n;
  }

  /**
   * Leave each auto-vibrato with ONE fade-in (src/doc/autovib.js): an
   * instrument or Ixmp patch with both a sweep (FastTracker 2's) and a rate
   * (ImpulseTracker's) keeps the sweep and loses the rate — the rate the engine
   * was ignoring, so nothing plays differently. What opening a project does,
   * beside upgradeVolEnvelopes, and like it the project is not marked changed.
   * Returns how many instruments it touched.
   */
  settleVibratoFades() {
    if (this.sampleInstImage === null) return 0;
    this._rebuildInstRegion();
    const region = this.sampleInstImage.subarray(this.poolSize);
    const blobs = new Map(this.ixmp.map((e, i) => [e.instId & 0x3ff, i]));
    let n = 0, patchesMoved = false;
    for (let s = 0; s < 1024; s++) {
      const rec = region.subarray(s * 256, (s + 1) * 256);
      if (rec.every((b) => b === 0)) continue;
      const out = oneVibFadeRecord(rec);
      if (out !== rec) rec.set(out);
      const at = blobs.get(s);
      const blob = at === undefined ? null : oneVibFadeBlob(this.ixmp[at].blob);
      if (blob !== null && blob !== this.ixmp[at].blob) {
        this.ixmp[at] = { ...this.ixmp[at], blob };
        patchesMoved = true;
      } else if (out === rec) continue;
      n++;
    }
    if (n > 0) {
      if (patchesMoved && this.projSections.some((x) => x.fourcc === "Ixmp")) {
        this.setSection("Ixmp", buildIxmpSection(this.ixmp));
      }
      this._resetInstrumentCache();
    }
    return n;
  }

  /** Re-serialise to .taud bytes (via the format layer), gzip sections: the
   *  synchronous byte view in-memory comparisons are made of. A save to disk
   *  uses toSaveBytes. */
  toBytes() {
    return writeTaud(this._writerInput());
  }

  /**
   * The bytes a SAVE writes: Zstandard sections at `level` (ZSTD_LEVEL_SAVE or
   * ZSTD_LEVEL_AUTOSAVE), compressed off the main thread. Everything is read
   * from the document before this returns its promise, so the bytes are the
   * document as it was when the save began; an edit made while they compress is
   * not in them, and editSerial tells the caller whether there was one. Saves
   * gzip — still a valid file — if the encoder cannot run here at all.
   *
   * `onProgress(done, total)`, for a save that shows its progress, follows the
   * compression in bytes of input (zstdCompressAll).
   *
   * The file says which version saved it (setSavedBy), for the error an older
   * one may meet on it.
   */
  toSaveBytes(level, onProgress = null) {
    const input = this._writerInput();
    if (savedBy) input.projSections = stampFileVersion(input.projSections, savedBy);
    return writeTaudWith(input, (raw) =>
      zstdCompressAll(raw, level, onProgress).catch((err) => {
        console.warn(`Save: Zstandard unavailable (${err.message}); writing gzip`);
        return raw.map((bytes) => comp(bytes));
      }));
  }

  /** Unsaved-changes flag: ops set it, a save clears it. Every setting of it
   *  also counts in editSerial — the only way a save that took a while can
   *  tell that an edit landed while it ran. */
  get dirty() { return this._dirty; }
  set dirty(value) {
    if (value) this.editSerial++;
    this._dirty = value;
  }

  /** What writeTaud takes, with the sections the document keeps decoded
   *  (instrument records, sMet) rebuilt first. */
  _writerInput() {
    this._rebuildInstRegion();
    this._rebuildSMet();
    // The IMix retirement happens on the WRITTEN copy of the section list: the
    // document keeps every block until it is closed.
    const imix = this._imixForSave();
    const imcn = this._imixNamesForSave();
    const ilyr = this._lyricsForSave();
    const ipit = this._pitchExtForSave();
    const intn = this._instNotationsForSave();
    const irel = this._releasesForSave();
    const imod = this._instModsForSave();
    const ilup = this._loopsForSave();
    const swap = (s, fourcc, payload) => (payload === undefined || s.fourcc !== fourcc ? null
      : payload === null ? [] : [{ fourcc, payload }]);
    const projSections = imix === undefined && imcn === undefined && ilyr === undefined && ipit === undefined
      && intn === undefined && irel === undefined && ilup === undefined && imod === undefined
      ? this.projSections
      : this.projSections.flatMap((s) => swap(s, IMIX_FOURCC, imix) ?? swap(s, IMCN_FOURCC, imcn)
        ?? swap(s, ILYR_FOURCC, ilyr) ?? swap(s, IPIT_FOURCC, ipit) ?? swap(s, INTN_FOURCC, intn)
        ?? swap(s, IREL_FOURCC, irel) ?? swap(s, ILUP_FOURCC, ilup) ?? swap(s, IMOD_FOURCC, imod) ?? [s]);
    return {
      kind: this.kind,
      // The cell layout the patterns below are encoded in — without it the
      // writer would stride the bin as if they were 8-byte cells (§5.5).
      fmtVer: this.fmtVer,
      is64Channel: this.is64Channel,
      signature: this.signature,
      sampleInstImage: this.sampleInstImage,
      songs: this.songs.map((s) => ({
        numVoices: s.numVoices,
        bpm: s.bpm,
        tickRate: s.tickRate,
        tuningBaseNote: s.tuningBaseNote,
        tuningFreq: s.tuningFreq,
        globalFlags: s.globalFlags,
        globalVolume: s.globalVolume,
        mixingVolume: s.mixingVolume,
        surroundModel: s.surroundModel,
        // Null gaps (unmaterialised arbitrary-number patterns, item 48) serialise
        // as empty patterns — the compressor absorbs the sparsity.
        patterns: s.patterns.map((p) => (p ? encodePattern(p, this.wideCells) : emptyPatternBytes(this.wideCells))),
        cues: s.cues,
      })),
      projSections,
    };
  }

  /** Encode one pattern back to its 512-byte image (worklet sync). An index
   *  past the end (a just-undone append) or a null gap (item 48) serves the
   *  empty-cell image so the sync flush blanks the worklet's stale copy. */
  patternBytes(songIdx, patIdx) {
    const rows = this.songs[songIdx].patterns[patIdx];
    return rows ? encodePattern(rows, this.wideCells) : emptyPatternBytes(this.wideCells);
  }

  // ── item 48: arbitrary pattern numbers ──
  // Every pattern 0x0000..0x7FFE is conceptually available. The in-memory array
  // is grown (with `null` gaps — cheap) only when a pattern is actually EDITED;
  // gaps and the whole 0..length-1 range serialise as empty patterns (the
  // compressor absorbs the sparsity), so a song can reference/create any
  // pattern number without pre-creating the ones below it.

  /** Highest addressable pattern index (cue words are 15-bit, 0x7FFF = empty). */
  static get MAX_PATTERN() { return 0x7ffe; }

  /** The materialised pattern object at (songIdx, patIdx), or null (a gap /
   *  never-edited index). Read paths that want an editable-but-empty view use
   *  emptyPattern() instead. */
  patternAt(songIdx, patIdx) {
    return this.songs[songIdx].patterns[patIdx] ?? null;
  }

  /** Shared read-only empty pattern for displaying an unmaterialised index. */
  emptyPattern() {
    return (this._emptyPattern ??= decodePattern(emptyPatternBytes(this.wideCells), this.wideCells));
  }

  /** Materialise (songIdx, patIdx) so it can be edited: pad the array with null
   *  gaps up to patIdx, then fill patIdx with a fresh empty pattern (gaps stay
   *  null until they too are edited). Returns the pattern object. Idempotent —
   *  a no-op when the pattern already exists (so undo of an ordinary edit stays
   *  byte-exact). */
  ensurePattern(songIdx, patIdx) {
    const pats = this.songs[songIdx].patterns;
    for (let i = pats.length; i < patIdx; i++) pats[i] = null;
    if (!pats[patIdx]) pats[patIdx] = decodePattern(emptyPatternBytes(this.wideCells), this.wideCells);
    return pats[patIdx];
  }

  /** Parsed-shape view for offline rendering (offline-render.js) — includes
   *  any instrument edits (rebuilds the image inst region first). */
  toRenderable(songIndex) {
    this._rebuildInstRegion();
    const s = this.songs[songIndex];
    return {
      is64Channel: this.is64Channel,
      // The renderer has to read the cells in the layout they were written in.
      fmtVer: this.fmtVer,
      wideCells: this.wideCells,
      sampleInstImage: this.sampleInstImage,
      ixmp: this.ixmp,
      // The instruments' chains (item 217) are part of what a player renders.
      imix: this.imixBlocks(),
      // …and so are the lyric instruments' lyrics (item 280).
      lyrics: this.lyricEntries(),
      // …and the instruments' pitch extensions (§9.18).
      pitchExt: this.pitchExt(),
      // …and the samples' loop lists (§9.23).
      loops: this.loops(),
      // …and the release triggers (§9.22).
      releases: this.releasesForEngine(),
      // …and what the instruments make of the lanes' controllers (§9.25).
      instMods: this.instModsForEngine(),
      // …and the project's articulations (§9.26).
      articulations: this.articulationsPayload(),
      songs: this.songs.map((song, i) => i === songIndex ? {
        bpm: s.bpm, tickRate: s.tickRate, globalFlags: s.globalFlags,
        globalVolume: s.globalVolume, mixingVolume: s.mixingVolume,
        surroundModel: s.surroundModel,
        // The declared tuning (item 77) belongs here too: without it an offline
        // render falls back to the tracker default and every exported note is
        // off against what playback just sounded.
        tuningBaseNote: s.tuningBaseNote, tuningFreq: s.tuningFreq,
        // …and so does the mastering chain (item 178): an exported file is what
        // a conforming player would produce, and the chain is part of that.
        mastering: this.mastering(songIndex),
        patterns: s.patterns.map((_, p) => this.patternBytes(songIndex, p)),
        cues: s.cues,
      } : null),
    };
  }

  /** Encode one cue to its upload byte payload (worklet sync). An index past
   *  the end (a just-undone cue append) serves the all-empty image so the sync
   *  blanks the worklet's stale copy — mirrors patternBytes' empty fallback. */
  cueBytes(songIdx, cueIdx) {
    const words = this.songs[songIdx].cues[cueIdx];
    const chans = this.channelCount;
    const bytes = new Uint8Array(chans * 2);
    for (let ch = 0; ch < chans; ch++) {
      const w = words ? words[ch] : CUE_EMPTY;
      bytes[ch * 2] = w & 0xff;
      bytes[ch * 2 + 1] = (w >>> 8) & 0xff;
    }
    return bytes;
  }
}

/** Two payloads (Uint8Array or null) hold the same bytes. */
function bytesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
