// The Taud Sound Archive (.tsar) — reader (TAUD_SOUND_ARCHIVE.md).
//
// An archive is a library of ready-made Taud instruments ("programs") and the
// WAV samples they play — 8- or 16-bit, as long and as fast as their source
// had them, unbounded by the 8 MiB pool. A program is a .tsii bank with its
// pool left out: records at local slots (its own instrument in slot 1), its
// I/S sections verbatim, a SAMPLE MAP saying where each archive sample lies in
// the program's VIRTUAL pool (counted in frames), and an IGeo section for any
// sample its records' 16-bit fields cannot describe. An import FITS the
// program (samplefit.js — midi2taud's rules for a .sf2, the same arithmetic)
// and lays its samples out in a Taud pool, so it becomes the bank it describes
// at that tempo (programBanks) and is imported as any bank is.
//
// The reader works on a Uint8Array or a Blob (a File from storage): the
// indexes come from the first chunks, a program and its samples by offset,
// and nothing else is read — a library of several hundred megabytes is never
// loaded whole. Version 3 is an RF64 form (ds64 first, U64 offsets, so an
// archive may pass 4 GiB) and carries the format's documents (DOCU, readDocs);
// versions 1 and 2 are RIFF forms. The writers: Python's
// (vendor/converters/tsar.py), where the converters that make archives live,
// and tsar-write.js (a project's instruments, a minified archive).

import {
  SAMPLEBIN_SIZE, SAMPLEINST_SIZE, INSTBIN_SIZE, POOL_MAX, poolSizeFor, TAUD_VERSION_WIDE, CAPTURE_SIGNATURE,
  ixmpPatchLen, ixmpChanByteOffset,
} from "./taud-const.js";
import { parseIxmpSection } from "./taud-parse.js";
import { parseReleaseSection } from "./release-section.js";
import { fitSamples, synthDecayVolEnv, scaleLoop, roundEven, SAMPLE_LEN_LIMIT } from "./samplefit.js";
import { ILUP_FOURCC, ILUP_RECORD, LOOP_FORWARD, PHASE_ALWAYS, loopsGuard, parseLoopsSection, buildLoopsSection } from "./loops-section.js";
import { longLoop } from "./minify-loop.js";
import { layCurves } from "./minify-envelopes.js";

export const TSAR_VERSION = 3;
/** The versions this reader takes: a version 1 program is already fitted (§12);
 *  versions 1 and 2 are RIFF forms with U32 offsets, 3 an RF64 form. */
export const TSAR_VERSIONS = Object.freeze([1, 2, 3]);
export const TSAR_NO_BANK = 0xffff;
export const TSAR_NO_PROGRAM = 0xff;
export const TSAR_NO_FOLD = 0xffffffff;
export const TSAR_FLAG_MULTICHANNEL = 0x01;
export const TSAR_FLAG_DRUM_KIT = 0x02;
/** The header's LOSSES (§3.1): what the samples lost on the way from their
 *  recordings. They only accumulate — a writer from another archive keeps
 *  them; a clear bit is no promise. */
export const TSAR_LOSS_TRUNCATED = 0x80;
export const TSAR_LOSS_LOSSY_SOURCE = 0x40;
export const TSAR_LOSS_8BIT = 0x20;
export const TSAR_LOSS_DOWNSAMPLED = 0x10;
export const TSAR_LOSS_CHANNELS = 0x08;
export const TSAR_LOSS_FILTERED = 0x04;
export const TSAR_LOSS_CLIPPED = 0x02;
export const TSAR_LOSS_MORE = 0x01;
/** The high byte (announced by TSAR_LOSS_MORE): marks that lose nothing audible. */
export const TSAR_LOSS_CUT_AFTER_LOOP = 0x0100;
/** The bits this version defines. */
export const TSAR_LOSS_KNOWN = 0x01ff;

/** `losses` as written (§3.1): the defined bits, bit 0 set exactly when one
 *  of the high byte is. */
export function tsarLossesWord(losses) {
  const v = losses & TSAR_LOSS_KNOWN & ~TSAR_LOSS_MORE;
  return v > 0xff ? v | TSAR_LOSS_MORE : v;
}
/** The archive-only sections (§7.4, §7.5): an import reads them and does not
 *  carry them into a project. */
export const TSAR_ONLY_SECTIONS = Object.freeze(["IFdt", "IMid", "IFld", "IVbt", "IGeo", "ISrc", "ICtl"]);

const RECORD_SIZE = 256;
const FADE_RECORD = 0xffff;
const utf8 = new TextDecoder("utf-8");

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const u64 = (b, o) => {
  const hi = u32(b, o + 4);
  if (hi >= 0x200000) throw new Error("tsar: an offset beyond 2^53");
  return u32(b, o) + hi * 0x100000000;
};
const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** True when `bytes` (at least 12 of them) begin a TSAR (a RIFF form of
 *  version 1 or 2, an RF64 form of version 3). */
export function isTsar(bytes) {
  return bytes.length >= 12 && (fourcc(bytes, 0) === "RIFF" || fourcc(bytes, 0) === "RF64")
    && fourcc(bytes, 8) === "TSAR";
}

function byteSource(src) {
  if (src instanceof Uint8Array) {
    return { size: src.length, read: async (off, len) => src.subarray(off, Math.min(src.length, off + len)) };
  }
  if (typeof Blob !== "undefined" && src instanceof Blob) {
    return {
      size: src.size,
      read: async (off, len) => new Uint8Array(await src.slice(off, Math.min(src.size, off + len)).arrayBuffer()),
    };
  }
  // a range source of the host's own: { size, read(offset, length) → Uint8Array }
  if (src && typeof src.size === "number" && typeof src.read === "function") return src;
  throw new Error("tsar: a Uint8Array, a Blob or a range source is needed");
}

/**
 * Open an archive: its header, provenance, strings and both indexes.
 * @param src Uint8Array | Blob | {size, read(offset, length) → Promise<Uint8Array>}
 *        (a file read in parts by its host — the desktop's file store)
 * @returns {{ version, refBpm, losses, source, copyright, notes, info: {INAM?, ICMT?, ISFT?},
 *             programs: [{index, offset, poolSize, bank, program, flags, records, name,
 *                         drum, multichannel}],
 *             samples: [{index, offset, frames, channels, fold, name}] }}
 */
export async function openTsar(src) {
  const io = byteSource(src);
  const head = await io.read(0, 12);
  if (!isTsar(head)) throw new Error("not a Taud Sound Archive");
  const rf64 = fourcc(head, 0) === "RF64";
  let end = Math.min(io.size, 8 + u32(head, 4));
  const arc = {
    io, version: null, refBpm: 125, losses: 0, source: "", copyright: "", notes: "", info: {},
    programs: [], samples: [], rf64, end, table: [],
  };
  let pos = 12;
  if (rf64) {
    // ds64 first (§2.1): the file's size, and the lengths too long for their field
    const ch = await io.read(12, 8);
    if (ch.length < 8 || fourcc(ch, 0) !== "ds64") throw new Error("tsar: an RF64 archive without its ds64 first");
    const ds = await io.read(20, u32(ch, 4));
    if (ds.length < 28) throw new Error("tsar: a short ds64");
    arc.end = end = Math.min(io.size, 8 + u64(ds, 0));
    const t = u32(ds, 24);
    for (let k = 0; k < t && 28 + 12 * k + 12 <= ds.length; k++) {
      arc.table.push({ id: fourcc(ds, 28 + 12 * k), size: u64(ds, 32 + 12 * k) });
    }
    pos = 20 + u32(ch, 4) + (u32(ch, 4) & 1);
  }
  let seenPv = false;
  while (pos + 8 <= end) {
    const ch = await io.read(pos, 8);
    if (ch.length < 8) break;
    const id = fourcc(ch, 0);
    const n = u32(ch, 4);
    if (id === "tsHD" || id === "tsPV" || id === "tsPI" || id === "tsSI" || id === "LIST") {
      const listType = id === "LIST" ? fourcc(await io.read(pos + 8, 4), 0) : null;
      if (listType === "prgs" || listType === "wavs") break; // the rest is read by offset
      const body = await io.read(pos + 8, n);
      if (id === "tsHD") readHeader(arc, body);
      else if (id === "tsPV") { readProvenance(arc, body); seenPv = true; }
      else if (id === "tsPI") readPrograms(arc, body);
      else if (id === "tsSI") { readSamples(arc, body); break; }
      else if (listType === "INFO") readInfo(arc, body);
    }
    pos += 8 + n + (n & 1);
  }
  if (arc.version === null) throw new Error("tsar: no header");
  if (!TSAR_VERSIONS.includes(arc.version)) throw new Error(`tsar: version ${arc.version} is not one this reader knows`);
  if ((arc.version >= 3) !== rf64) throw new Error(`tsar: version ${arc.version} in ${rf64 ? "an RF64" : "a RIFF"} form`);
  if (!seenPv || arc.source === "") throw new Error("tsar: the archive does not say what it was made from");
  return arc;
}

function readHeader(arc, b) {
  arc.version = u16(b, 0);
  // the high byte only where bit 0 announces it (§3.1)
  const losses = u16(b, 2);
  arc.losses = losses & TSAR_LOSS_MORE ? losses : losses & 0xff;
  arc.refBpm = u16(b, 12) || 125;
}

function readProvenance(arc, b) {
  const a = u16(b, 0);
  arc.source = utf8.decode(b.subarray(2, 2 + a));
  let p = 2 + a;
  const c = u16(b, p);
  arc.copyright = utf8.decode(b.subarray(p + 2, p + 2 + c));
  p += 2 + c;
  const n = u32(b, p);
  arc.notes = utf8.decode(b.subarray(p + 4, p + 4 + n));
}

function readInfo(arc, b) {
  for (let p = 4; p + 8 <= b.length;) {
    const id = fourcc(b, p);
    const n = u32(b, p + 4);
    let s = b.subarray(p + 8, Math.min(b.length, p + 8 + n));
    const nul = s.indexOf(0);
    if (nul >= 0) s = s.subarray(0, nul);
    if (id === "INAM" || id === "ICMT" || id === "ISFT") arc.info[id] = utf8.decode(s);
    p += 8 + n + (n & 1);
  }
}

// An index entry's offset is a U64 from version 3 on, a U32 before (§5, §6);
// the header precedes both indexes, so the version is known.
function readPrograms(arc, b) {
  const w = arc.version >= 3 ? 4 : 0;
  const off = w ? u64 : u32;
  for (let p = 0; p + 16 + w <= b.length;) {
    const q = p + w;
    const n = u16(b, q + 14);
    const flags = b[q + 11];
    arc.programs.push({
      index: arc.programs.length,
      offset: off(b, p), poolSize: u32(b, q + 4), bank: u16(b, q + 8), program: b[q + 10],
      flags, records: u16(b, q + 12), name: utf8.decode(b.subarray(q + 16, q + 16 + n)),
      drum: (flags & TSAR_FLAG_DRUM_KIT) !== 0, multichannel: (flags & TSAR_FLAG_MULTICHANNEL) !== 0,
    });
    p = q + 16 + n;
  }
}

function readSamples(arc, b) {
  const w = arc.version >= 3 ? 4 : 0;
  const off = w ? u64 : u32;
  for (let p = 0; p + 16 + w <= b.length;) {
    const q = p + w;
    const n = u16(b, q + 14);
    arc.samples.push({
      index: arc.samples.length,
      offset: off(b, p), frames: u32(b, q + 4), channels: b[q + 8], fold: u32(b, q + 10),
      name: utf8.decode(b.subarray(q + 16, q + 16 + n)),
    });
    p = q + 16 + n;
  }
}

/** The archive's format documents (§4.3): [{name, gz}] — each DOCU chunk's
 *  name and its gzipped text, the first of each name, found by walking the
 *  top-level chunks (a few, the lists stepped over by their lengths). */
export async function readDocs(arc) {
  const out = [];
  const seen = new Set();
  const big = arc.table.slice();
  for (let pos = 12; pos + 8 <= arc.end;) {
    const ch = await arc.io.read(pos, 8);
    if (ch.length < 8) break;
    const id = fourcc(ch, 0);
    let n = u32(ch, 4);
    if (arc.rf64 && n === 0xffffffff) n = big.shift()?.size ?? 0;
    if (id === "DOCU") {
      const b = await arc.io.read(pos + 8, n);
      const k = u16(b, 0);
      const name = utf8.decode(b.subarray(2, 2 + k));
      if (!seen.has(name)) { seen.add(name); out.push({ name, gz: b.slice(2 + k) }); }
    }
    pos += 8 + n + (n & 1);
  }
  return out;
}

/** The program's records, sample map and sections:
 *  { records: [{slot, bytes}], map: [{addr, sample}], sections: [{fourcc, payload}] }. */
export async function readProgram(arc, i) {
  const e = arc.programs[i];
  if (!e) throw new Error(`tsar: no program ${i}`);
  const ch = await arc.io.read(e.offset, 8);
  if (fourcc(ch, 0) !== "tsPR") throw new Error(`tsar: program ${i} is not where its index says`);
  const b = await arc.io.read(e.offset + 8, u32(ch, 4));
  const n = u16(b, 0);
  let p = 2;
  const records = [];
  for (let k = 0; k < n; k++) {
    records.push({ slot: u16(b, p) & 0x3ff, bytes: b.subarray(p + 2, p + 2 + RECORD_SIZE) });
    p += 2 + RECORD_SIZE;
  }
  const m = u32(b, p);
  p += 4;
  const map = [];
  for (let k = 0; k < m; k++) map.push({ addr: u32(b, p + 8 * k), sample: u32(b, p + 8 * k + 4) });
  p += 8 * m;
  const sections = [];
  while (p + 8 <= b.length) {
    const len = u32(b, p + 4);
    sections.push({ fourcc: fourcc(b, p), payload: b.subarray(p + 8, Math.min(b.length, p + 8 + len)) });
    p += 8 + len;
  }
  return { records, map, sections };
}

/** A sample's PCM: { channels, frames, rate, bits, data } — `data`
 *  interleaved, as the WAV keeps it: 8-bit unsigned ($80 = zero) in a
 *  Uint8Array, or 16-bit signed in an Int16Array. */
export async function readSample(arc, n) {
  const e = arc.samples[n];
  if (!e) throw new Error(`tsar: no sample ${n}`);
  const ch = await arc.io.read(e.offset, 8);
  if (fourcc(ch, 0) !== "wav ") throw new Error(`tsar: sample ${n} is not where its index says`);
  return wavPcm(await arc.io.read(e.offset + 8, u32(ch, 4)), e.name);
}

/** A sample's WAV file as the archive stores it (the chunk's payload). */
export async function readWav(arc, n) {
  const e = arc.samples[n];
  if (!e) throw new Error(`tsar: no sample ${n}`);
  const ch = await arc.io.read(e.offset, 8);
  if (fourcc(ch, 0) !== "wav ") throw new Error(`tsar: sample ${n} is not where its index says`);
  return arc.io.read(e.offset + 8, u32(ch, 4));
}

/** An 8- or 16-bit PCM WAV's { channels, frames, rate, bits, data }. */
export function wavPcm(w, name = "") {
  if (fourcc(w, 0) !== "RIFF" || fourcc(w, 8) !== "WAVE") throw new Error(`tsar: sample ${name} is not a WAV file`);
  const end = Math.min(w.length, 8 + u32(w, 4));
  let channels = 0, rate = 0, bits = 0;
  for (let p = 12; p + 8 <= end;) {
    const id = fourcc(w, p);
    const n = u32(w, p + 4);
    if (id === "fmt ") {
      let tag = u16(w, p + 8);
      channels = u16(w, p + 10);
      rate = u32(w, p + 12);
      bits = u16(w, p + 22);
      if (tag === 0xfffe && n >= 40) tag = u16(w, p + 8 + 24);
      if (tag !== 1 || (bits !== 8 && bits !== 16)) throw new Error(`tsar: sample ${name} is not 8- or 16-bit PCM`);
    } else if (id === "data") {
      if (!channels) throw new Error(`tsar: sample ${name} has its data before its format`);
      const raw = w.subarray(p + 8, Math.min(w.length, p + 8 + n));
      if (bits === 8) return { channels, frames: Math.floor(raw.length / channels), rate, bits, data: raw };
      const frames = Math.floor(raw.length / (2 * channels));
      const data = new Int16Array(frames * channels);
      const dv = new DataView(raw.buffer, raw.byteOffset, frames * channels * 2);
      for (let k = 0; k < data.length; k++) data[k] = dv.getInt16(2 * k, true);
      return { channels, frames, rate, bits, data };
    }
    p += 8 + n + (n & 1);
  }
  throw new Error(`tsar: sample ${name} has no data`);
}

/** §9.3: the mono rendition of an interleaved multi-channel sample — each
 *  frame the mean of its channels' signed values, rounded toward negative
 *  infinity, plus 128. */
export function foldFrames(data, channels) {
  const frames = Math.floor(data.length / channels);
  const out = new Uint8Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data[f * channels + c] - 128;
    out[f] = Math.floor(sum / channels) + 128;
  }
  return out;
}

/** The fadeout that completes in `seconds` at `bpm` (§7.4): round to the
 *  nearest, ties to even, held to 1…4095. */
export function fadeStored(seconds, bpm) {
  return Math.min(4095, Math.max(1, roundEven(2560 / (seconds * bpm))));
}


/** The auto-vibrato speed byte whose cycle lasts 1/`hz` s at `bpm` (§7.7):
 *  a cycle every 1024/speed ticks, a tick 2.5/bpm s. */
export function vibSpeedStored(hz, bpm) {
  return Math.min(255, Math.max(1, roundEven((hz * 2560) / bpm)));
}

/** The auto-vibrato sweep byte (ticks to full depth) lasting `seconds` at `bpm` (§7.7). */
export function vibSweepStored(seconds, bpm) {
  return Math.min(255, Math.max(0, roundEven((seconds * bpm) / 2.5)));
}

/** IVbt payload → [{slot, patch (null = the record's own), hz, delay}]. */
export function parseVibratoTimes(payload) {
  const out = [];
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let p = 0; p + 12 <= payload.length; p += 12) {
    const patch = dv.getUint16(p + 2, true);
    out.push({ slot: dv.getUint16(p, true) & 0x3ff, patch: patch === FADE_RECORD ? null : patch,
               hz: dv.getFloat32(p + 4, true), delay: dv.getFloat32(p + 8, true) });
  }
  return out;
}

/** IFdt payload → [{slot, patch (null = the record's own), seconds}]. */
export function parseFadeTimes(payload) {
  const out = [];
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let p = 0; p + 8 <= payload.length; p += 8) {
    const patch = dv.getUint16(p + 2, true);
    out.push({ slot: dv.getUint16(p, true) & 0x3ff, patch: patch === FADE_RECORD ? null : patch, seconds: dv.getFloat32(p + 4, true) });
  }
  return out;
}

/** IFld payload (§7.6) → Set of "slot:patch" — the patches a fold drops. */
export function parseFoldDrops(payload) {
  const out = new Set();
  for (let p = 0; p + 4 <= payload.length; p += 4) {
    out.add(`${(payload[p] | (payload[p + 1] << 8)) & 0x3ff}:${payload[p + 2] | (payload[p + 3] << 8)}`);
  }
  return out;
}

/** An Ixmp payload as editable entries: [{header: 4 bytes, patches: [Uint8Array]}]. */
export function splitIxmp(payload) {
  const out = [];
  for (let q = 0; q + 4 <= payload.length;) {
    const count = payload[q + 1] | (payload[q + 2] << 8);
    const entry = { header: Uint8Array.from(payload.subarray(q, q + 4)), patches: [] };
    q += 4;
    for (let k = 0; k < count && q + 31 <= payload.length; k++) {
      const len = ixmpPatchLen(payload, q);
      entry.patches.push(Uint8Array.from(payload.subarray(q, Math.min(payload.length, q + len))));
      q += len;
    }
    out.push(entry);
  }
  return out;
}

export function joinIxmp(entries) {
  let n = 0;
  for (const e of entries) n += 4 + e.patches.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const e of entries) {
    e.header[1] = e.patches.length & 0xff;
    e.header[2] = (e.patches.length >> 8) & 0xff;
    out.set(e.header, o); o += 4;
    for (const p of e.patches) { out.set(p, o); o += p.length; }
  }
  return out;
}

/**
 * The bank a program describes (§9), as programBanks makes it for one
 * program alone.
 * @param {{bpm?: number, fold?: boolean, budget?: number}} opts
 */
export async function programBank(arc, i, opts = {}) {
  return (await programBanks(arc, [i], opts))[0];
}

/**
 * The banks `programs` describe, imported together (§9): each program's
 * fades and vibratos fitted to `bpm` from its IFdt and IVbt sections; with
 * `fold` its multi-channel samples played as mono (§9.3) and every patch's
 * `s` block dropped, with the patches IFld names; then — a version 2 archive —
 * every sample its records and patches play FITTED (§9.4: samplefit.js, the
 * rules a .sf2 conversion fits a bank with): each to 65535 frames, then all
 * of them, every program's, together into `budget` bytes. Each result is the
 * shape parseTaud gives a .tsii, ready for `new Document()` and a bank
 * import; the archive-only sections are left out.
 * @param {{bpm?: number, fold?: boolean, budget?: number, onProgress?: (f: number) => void,
 *          trim?: (k: number, program: object) => void, log?: (msg: string) => void,
 *          prepare?: (program: object) => object, onShrunk?: (ratio: number) => void}} opts
 *   `bpm` defaults to the archive's reference tempo; `budget` to a whole pool.
 *   `trim(k, program)` may drop patches from the k-th program before it is
 *   fitted (`program.entries[…].patches`, a version 2 archive only; looseBank
 *   gives it as a bank without samples to decide with).
 *   `prepare(program)` may answer with another program — readProgram's shape,
 *   and `lead`, the slot whose record's samples go first where that is not 1,
 *   and `nameRest`, to name the samples `SNam` does not — before it is read
 *   loose: what an import does with its controllers (src/doc/tsarcontrol.js).
 *   `onShrunk(ratio)` is told when they did not fit `budget`, and every sample
 *   was resampled by `ratio`.
 */
export async function programBanks(arc, programs, { bpm = null, fold = false, budget = POOL_MAX, trim = null, log = null, onProgress = null, prepare = null, onShrunk = null } = {}) {
  const tempo = bpm ?? arc.refBpm;
  if (arc.version === 1) {
    const out = [];
    for (const [k, i] of programs.entries()) {
      onProgress?.(k / programs.length);
      out.push(await programBankV1(arc, i, tempo, fold));
    }
    onProgress?.(1);
    return out;
  }
  const loose = [];
  for (const [k, i] of programs.entries()) {
    onProgress?.(0.1 * k / programs.length);
    const lp = await looseProgram(arc, i, tempo, fold, prepare);
    trim?.(k, lp);
    loose.push(lp);
  }
  const out = await fitPrograms(arc, loose, { budget, log, onShrunk, onProgress: (f) => onProgress?.(0.1 + 0.9 * f) });
  onProgress?.(1);
  return out;
}

/** A loose program (programBanks' `trim`) as a bank with its records and
 *  patches but no samples: enough to decide which patches a song reaches. */
export function looseBank(lp) {
  const image = new Uint8Array(SAMPLEINST_SIZE);
  for (const [slot, r] of lp.records) image.set(r, SAMPLEBIN_SIZE + slot * RECORD_SIZE);
  const kept = lp.entries.filter((e) => e.patches.length > 0)
    .map((e) => ({ header: Uint8Array.from(e.header), patches: e.patches.map((p) => p.bytes) }));
  const sections = [];
  for (const s of lp.other) {
    if (s.payload !== null) sections.push(s);
    else if (kept.length > 0) sections.push({ fourcc: "Ixmp", payload: joinIxmp(kept) });
  }
  return bankParsed(image, sections);
}

/** A version 1 program (§11): its pool laid out from the map as it is. */
async function programBankV1(arc, i, tempo, fold) {
  const prog = await readProgram(arc, i);
  const image = new Uint8Array(SAMPLEINST_SIZE);
  for (const { addr, sample } of prog.map) {
    const info = arc.samples[sample];
    if (!info) throw new Error(`tsar: program ${arc.programs[i].name} plays a sample the archive does not have`);
    if (fold && info.channels > 1) {
      let mono;
      if (info.fold !== TSAR_NO_FOLD && arc.samples[info.fold]?.channels === 1) {
        mono = (await readSample(arc, info.fold)).data;
      } else {
        const pcm = await readSample(arc, sample);
        mono = foldFrames(pcm.data, pcm.channels);
      }
      image.set(mono.subarray(0, Math.min(mono.length, SAMPLEBIN_SIZE - addr)), addr);
      continue;
    }
    const pcm = await readSample(arc, sample);
    const { channels, frames, data } = pcm;
    if (addr + channels * frames > SAMPLEBIN_SIZE) throw new Error(`tsar: program ${arc.programs[i].name} maps a sample past the pool`);
    if (channels === 1) image.set(data.subarray(0, frames), addr);
    else {
      for (let c = 0; c < channels; c++) {
        const base = addr + c * frames;
        for (let f = 0; f < frames; f++) image[base + f] = data[f * channels + c];
      }
    }
  }
  for (const { slot, bytes } of prog.records) image.set(bytes, SAMPLEBIN_SIZE + slot * RECORD_SIZE);

  const fades = [];
  for (const s of prog.sections) if (s.fourcc === "IFdt") fades.push(...parseFadeTimes(s.payload));
  const drops = new Set();
  if (fold) for (const s of prog.sections) if (s.fourcc === "IFld") for (const k of parseFoldDrops(s.payload)) drops.add(k);
  // Fades into the records…
  const fitted = new Set();
  const patchFades = new Map(); // slot → Map(patch → seconds)
  for (const f of fades) {
    const key = `${f.slot}:${f.patch}`;
    if (fitted.has(key) || !(f.seconds > 0)) continue; // the first entry for a fadeout wins
    fitted.add(key);
    if (f.patch === null) {
      const at = SAMPLEBIN_SIZE + f.slot * RECORD_SIZE;
      const stored = fadeStored(f.seconds, tempo);
      image[at + 172] = stored & 0xff;
      image[at + 173] = (image[at + 173] & 0xf0) | ((stored >> 8) & 0x0f);
    } else {
      if (!patchFades.has(f.slot)) patchFades.set(f.slot, new Map());
      patchFades.get(f.slot).set(f.patch, f.seconds);
    }
  }
  // Vibratos the same way: speed and sweep count ticks (§7.7).
  const vibs = [];
  for (const s of prog.sections) if (s.fourcc === "IVbt") vibs.push(...parseVibratoTimes(s.payload));
  const vibFitted = new Set();
  const patchVibs = new Map(); // slot → Map(patch → {hz, delay})
  for (const v of vibs) {
    const key = `${v.slot}:${v.patch}`;
    if (vibFitted.has(key) || !(v.hz > 0) || !(v.delay >= 0)) continue; // the first entry wins
    vibFitted.add(key);
    if (v.patch === null) {
      const at = SAMPLEBIN_SIZE + v.slot * RECORD_SIZE;
      image[at + 175] = vibSpeedStored(v.hz, tempo);
      image[at + 176] = vibSweepStored(v.delay, tempo);
    } else {
      if (!patchVibs.has(v.slot)) patchVibs.set(v.slot, new Map());
      patchVibs.get(v.slot).set(v.patch, v);
    }
  }
  // …and into the patches, which a fold also rewrites.
  const projSections = [];
  for (const s of prog.sections) {
    if (TSAR_ONLY_SECTIONS.includes(s.fourcc)) continue;
    let payload = Uint8Array.from(s.payload);
    if (s.fourcc === "Ixmp" && (patchFades.size > 0 || patchVibs.size > 0 || fold)) {
      const entries = splitIxmp(payload);
      for (const e of entries) {
        const slot = e.header[0] | ((e.header[3] & 0x03) << 8);
        const times = patchFades.get(slot);
        const vibTimes = patchVibs.get(slot);
        e.patches = e.patches.map((p, k) => {
          if (drops.has(`${slot}:${k}`)) return null;   // only ever there for channel 2
          const sec = times?.get(k);
          if (sec !== undefined && (p[0] & 0x80)) {
            const stored = fadeStored(sec, tempo);
            p[31 + 8] = stored & 0xff;
            p[31 + 9] = (stored >> 8) & 0xff;
          }
          const vib = vibTimes?.get(k);
          if (vib !== undefined && p[30] !== 0xff) {   // only a patch that overrides the record's
            p[26] = vibSpeedStored(vib.hz, tempo);
            p[27] = vibSweepStored(vib.delay, tempo);
          }
          const so = fold ? ixmpChanByteOffset(p[0]) : -1;
          if (so >= 0) {
            const mono = p.slice(0, so);
            mono[0] &= ~0x20;
            return mono;
          }
          return p;
        }).filter((p) => p !== null);
      }
      // an instrument left with no patch has no entry, and a bank with none no section
      const kept = entries.filter((e) => e.patches.length > 0);
      if (kept.length === 0) continue;
      payload = joinIxmp(kept);
    }
    projSections.push({ fourcc: s.fourcc, payload });
  }
  return bankParsed(image, projSections);
}

/** IGeo payload (§7.8) → Map("slot:patch" → {length, playStart, loopStart,
 *  loopEnd, rate}), patch "r" for the record's own. The first entry wins. */
export function parseGeometry(payload) {
  const out = new Map();
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let p = 0; p + 24 <= payload.length; p += 24) {
    const slot = dv.getUint16(p, true) & 0x3ff;
    const patch = dv.getUint16(p + 2, true);
    const key = `${slot}:${patch === FADE_RECORD ? "r" : patch}`;
    if (out.has(key)) continue;
    out.set(key, {
      length: dv.getUint32(p + 4, true), playStart: dv.getUint32(p + 8, true),
      loopStart: dv.getUint32(p + 12, true), loopEnd: dv.getUint32(p + 16, true), rate: dv.getUint32(p + 20, true),
    });
  }
  return out;
}

/** ISrc payload (§7.9) → [{slot, patch (null = the record's own), zone}]: a
 *  SoundFont zone as { igen: Map(oper → word), pgen, imod: [[src, dest,
 *  amount, amtSrc, trans]], pmod, key, correction }; an SFZ region as
 *  { kind: "sfz", key, text } (its opcodes, a line each); an EXS24 zone as
 *  { kind: "exs", key, blocks } (its block and its group's, as the file has
 *  them); an EXS24 file's own blocks as { kind: "exsFile", blocks }, an SFZ
 *  file's curves as { kind: "sfzFile", text } — those two on slot 0, the
 *  program's own; null for a kind this reader does not know. Nothing imports
 *  these: they are kept for a later engine. */
export function parseSourceZones(payload) {
  if (payload.length < 2) return [];
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const nz = dv.getUint16(0, true);
  let p = 2;
  const zones = [];
  for (let z = 0; z < nz; z++) {
    if (p + 12 > payload.length) return [];
    const kind = payload[p], key = payload[p + 1], correction = dv.getInt8(p + 2);
    const gi = dv.getUint16(p + 4, true), gp = dv.getUint16(p + 6, true);
    const mi = dv.getUint16(p + 8, true), mp = dv.getUint16(p + 10, true);
    p += 12;
    const gens = [];
    for (let k = 0; k < gi + gp; k++, p += 4) gens.push([dv.getUint16(p, true), dv.getUint16(p + 2, true)]);
    const mods = [];
    for (let k = 0; k < mi + mp; k++, p += 10) {
      mods.push([dv.getUint16(p, true), dv.getUint16(p + 2, true), dv.getInt16(p + 4, true),
                 dv.getUint16(p + 6, true), dv.getUint16(p + 8, true)]);
    }
    if (kind === 1) {
      zones.push({ igen: new Map(gens.slice(0, gi)), pgen: new Map(gens.slice(gi)),
                   imod: mods.slice(0, mi), pmod: mods.slice(mi), key, correction });
    } else if (kind >= 2 && kind <= 5 && gi) {
      // a source's own words: a byte string in the generator words (U32 length, its bytes)
      const at = p - 4 * (gi + gp) - 10 * (mi + mp);
      const n = dv.getUint32(at, true);
      const data = payload.slice(at + 4, at + 4 + Math.min(n, 4 * gi - 4));
      const words = { 2: "sfz", 3: "exs", 4: "exsFile", 5: "sfzFile" }[kind];
      zones.push(kind === 2 || kind === 5
        ? { kind: words, key, text: new TextDecoder().decode(data) }
        : { kind: words, key, blocks: data });
    } else {
      zones.push(null);
    }
  }
  const out = [];
  for (; p + 6 <= payload.length; p += 6) {
    const patch = dv.getUint16(p + 2, true);
    out.push({ slot: dv.getUint16(p, true) & 0x3ff, patch: patch === FADE_RECORD ? null : patch,
               zone: zones[dv.getUint16(p + 4, true)] ?? null });
  }
  return out;
}

// ── controller layers (§7.10) ───────────────────────────────────────────────

export const TSAR_CTL_NOTE = 0;        // sounds on a note-on while every condition holds
export const TSAR_CTL_RELEASE = 1;     // sounds as a note is let go while every condition holds
export const TSAR_CTL_MOVE = 2;        // sounds when a controller moves into a trigger condition
export const TSAR_CTL_SRC_CC = 0;
export const TSAR_CTL_SRC_CHANNEL_AT = 1;
export const TSAR_CTL_SRC_POLY_AT = 2;
export const TSAR_CTL_TRIGGER = 0x80;

/** ICtl payload (§7.10) → [{owner, slot, how, flags, decay, conds: [{source,
 *  number, lo, hi, trigger}]}]. Nothing imports these yet: they are kept for
 *  an engine that plays controllers. */
export function parseControlLayers(payload) {
  const out = [];
  let p = 0;
  while (p + 9 <= payload.length) {
    const n = payload[p + 8];
    if (p + 9 + 4 * n > payload.length) break;
    const conds = [];
    for (let k = 0; k < n; k++) {
      const q = p + 9 + 4 * k;
      conds.push({ source: payload[q] & 0x7f, trigger: (payload[q] & TSAR_CTL_TRIGGER) !== 0,
                   number: payload[q + 1], lo: payload[q + 2], hi: payload[q + 3] });
    }
    out.push({ owner: u16(payload, p) & 0x3ff, slot: u16(payload, p + 2) & 0x3ff, how: payload[p + 4],
               flags: payload[p + 5], decay: u16(payload, p + 6), conds });
    p += 9 + 4 * n;
  }
  return out;
}

/** The instruments a layered record or an FM rack names (its table's slots). */
function recordSources(r) {
  if ((r[3] & 0x80) === 0) return [];
  const type = r[0] >> 4;
  if (type !== 0 && type !== 4) return [];
  const out = [];
  for (let n = 0, o = 4; n < r[1] && o + 10 <= 256; n++, o += 10) {
    const s = r[o] | (((r[o + 8] >> 6) & 3) << 8);
    if (s >= 1) out.push(s);
  }
  return out;
}

/** The slots of a program only its controller layers reach (§7.10): what an
 *  import leaves out. `records` Map(slot → bytes), `sections` the program's. */
export function controlLayerSlots(records, sections) {
  const ctl = sections.find((s) => s.fourcc === "ICtl");
  if (!ctl) return new Set();
  const reach = (roots) => {
    const seen = new Set();
    const todo = [...roots];
    while (todo.length) {
      const s = todo.pop();
      if (seen.has(s) || !records.has(s)) continue;
      seen.add(s);
      todo.push(...recordSources(records.get(s)));
    }
    return seen;
  };
  const roots = [1];
  const rel = sections.find((s) => s.fourcc === "IRel");
  if (rel) for (const e of parseReleaseSection(rel.payload).values()) roots.push(e.release);
  const own = reach(roots);
  const out = new Set();
  for (const s of reach(parseControlLayers(ctl.payload).map((e) => e.slot))) if (!own.has(s)) out.add(s);
  return out;
}

/** INam with the names of `slots` blanked and the table cut after its last name. */
function namesWithout(payload, slots) {
  const names = new TextDecoder().decode(payload).split("\x1e");
  for (const s of slots) if (s < names.length) names[s] = "";
  while (names.length > 1 && names.at(-1) === "") names.pop();
  return new TextEncoder().encode(names.join("\x1e"));
}

// ── version 2: a program read loose, fitted, laid out (§9.4) ─────────────────

const VOL_ENV_BLOCK = 54;

/** The fades and vibratos of a program's IFdt and IVbt at `tempo`: the
 *  first entry for each record or patch wins (§7.4, §7.7). */
function archiveTimes(sections, tempo) {
  const t = { recFade: new Map(), patchFade: new Map(), recVib: new Map(), patchVib: new Map() };
  for (const s of sections) {
    if (s.fourcc === "IFdt") {
      for (const f of parseFadeTimes(s.payload)) {
        if (!(f.seconds > 0)) continue;
        const key = `${f.slot}:${f.patch}`;
        if (f.patch === null) { if (!t.recFade.has(f.slot)) t.recFade.set(f.slot, fadeStored(f.seconds, tempo)); }
        else if (!t.patchFade.has(key)) t.patchFade.set(key, fadeStored(f.seconds, tempo));
      }
    } else if (s.fourcc === "IVbt") {
      for (const v of parseVibratoTimes(s.payload)) {
        if (!(v.hz > 0) || !(v.delay >= 0)) continue;
        const key = `${v.slot}:${v.patch}`;
        const val = [vibSpeedStored(v.hz, tempo), vibSweepStored(v.delay, tempo)];
        if (v.patch === null) { if (!t.recVib.has(v.slot)) t.recVib.set(v.slot, val); }
        else if (!t.patchVib.has(key)) t.patchVib.set(key, val);
      }
    }
  }
  return t;
}

/** A program as its parts, its fades and vibratos already at `tempo`:
 *  { name, map, records: Map(slot → 256 bytes), geo (parseGeometry),
 *    entries: [{header, slot, patches: [{k, bytes, sptr}]}], other: sections
 *    to carry, stereoOf: Map("ptr:length" → its second channel's pointer) }.
 *  `k` is a patch's place in the archive (what IFdt, IVbt, IFld and IGeo name),
 *  `sptr` its second channel (null: none, or folded away). */
async function looseProgram(arc, i, tempo, fold, prepare = null) {
  const read = await readProgram(arc, i);
  const prog = prepare ? prepare(read) : read;
  const t = archiveTimes(prog.sections, tempo);
  // A controller layer (§7.10) nothing took into the program is not imported:
  // its slots are left out before anything is fitted, and the program is what
  // it was without them.
  const ctl = controlLayerSlots(new Map(prog.records.map((r) => [r.slot, r.bytes])), prog.sections);
  const records = new Map();
  for (const { slot, bytes } of prog.records) {
    if (ctl.has(slot)) continue;
    const r = Uint8Array.from(bytes);
    const fo = t.recFade.get(slot);
    if (fo !== undefined) { r[172] = fo & 0xff; r[173] = (r[173] & 0xf0) | ((fo >> 8) & 0x0f); }
    const vib = t.recVib.get(slot);
    if (vib) { r[175] = vib[0]; r[176] = vib[1]; }
    records.set(slot, r);
  }
  // The import fits what a record's and a patch's pointers name (§9.4); a
  // program whose samples are also reached some other way — a formant
  // instrument's slots, a lyric recipe, a pool region — is not imported yet,
  // rather than imported with pointers into nothing.
  const formant = [...records.values()].some((r) => (r[3] & 0x80) !== 0 && (r[0] >> 4) === 1);
  const other24 = prog.sections.find((s) => s.fourcc === "ILyr" || s.fourcc === "SRgn");
  if (formant || other24) {
    throw new Error(`tsar: program ${arc.programs[i].name} plays samples through ${formant ? "a formant instrument" : other24.fourcc}, which this version cannot import from an archive yet`);
  }
  let geo = new Map();
  const drops = new Set();
  for (const s of prog.sections) {
    if (s.fourcc === "IGeo") geo = parseGeometry(s.payload);
    else if (s.fourcc === "IFld" && fold) for (const k of parseFoldDrops(s.payload)) drops.add(k);
  }
  const entries = [], other = [], stereoOf = new Map();
  for (const s of prog.sections) {
    if (s.fourcc !== "Ixmp") {
      if (TSAR_ONLY_SECTIONS.includes(s.fourcc)) continue;
      const payload = s.fourcc === "INam" && ctl.size ? namesWithout(s.payload, ctl) : Uint8Array.from(s.payload);
      other.push({ fourcc: s.fourcc, payload });
      continue;
    }
    if (!other.some((o) => o.fourcc === "Ixmp")) other.push({ fourcc: "Ixmp", payload: null });   // its place
    for (const e of splitIxmp(s.payload)) {
      const slot = e.header[0] | ((e.header[3] & 0x03) << 8);
      if (ctl.has(slot)) continue;
      const patches = [];
      e.patches.forEach((p, k) => {
        const fo = t.patchFade.get(`${slot}:${k}`);
        if (fo !== undefined && (p[0] & 0x80)) { p[31 + 8] = fo & 0xff; p[31 + 9] = (fo >> 8) & 0xff; }
        const vib = t.patchVib.get(`${slot}:${k}`);
        if (vib && p[30] !== 0xff) { p[26] = vib[0]; p[27] = vib[1]; }
        const so = ixmpChanByteOffset(p[0]);
        let sptr = null;
        if (so >= 0) {
          const nch = (p[so] >>> 4) + 1;
          if (nch > 2) throw new Error(`tsar: program ${arc.programs[i].name} plays a sample of ${nch} channels, which an import cannot fit yet`);
          if (nch === 2) {
            sptr = u32(p, so + 4);
            const g = geo.get(`${slot}:${k}`);
            stereoOf.set(`${u32(p, 7)}:${g ? g.length : u16(p, 11)}`, sptr);
          }
        }
        if (fold && drops.has(`${slot}:${k}`)) return;   // only ever there for channel 2
        let bytes = p;
        if (fold && so >= 0) {
          bytes = p.slice(0, so);
          bytes[0] &= ~0x20;
          sptr = null;
        }
        patches.push({ k, bytes, sptr });
      });
      entries.push({ header: e.header, slot, patches });
    }
  }
  return { name: arc.programs[i].name, map: prog.map, records, geo, entries, other, stereoOf, fold,
           lead: prog.lead ?? 1, nameRest: prog.nameRest ?? false };
}

/** Every sample a loose program's records and patches play, in the order
 *  that lays them out (§9.4): slot by slot; slot 1 its record, then its
 *  patches in their order; any other slot its patches, then its record —
 *  where a conversion's zone order put the zone the record plays. */
function programUsers(lp) {
  const users = [];
  const bySlot = new Map();
  for (const e of lp.entries) {
    if (!bySlot.has(e.slot)) bySlot.set(e.slot, []);
    bySlot.get(e.slot).push(e);
  }
  const slots = [...new Set([...lp.records.keys(), ...bySlot.keys()])].sort((a, b) => a - b);
  for (const slot of slots) {
    const own = [];
    const r = lp.records.get(slot);
    const g = r && (r[3] & 0x80) === 0 ? lp.geo.get(`${slot}:r`) : null;   // not a metainstrument
    const len = !r || (r[3] & 0x80) !== 0 ? 0 : g ? g.length : u16(r, 4);
    if (len > 0) own.push({
      slot, patch: null, ptr: u32(r, 0), len, ps: g ? g.playStart : u16(r, 8),
      ls: g ? g.loopStart : u16(r, 10), le: g ? g.loopEnd : u16(r, 12),
      rate: g ? g.rate : u16(r, 6), mode: r[14] & 0x03, sptr: null,
    });
    const players = [];
    for (const e of bySlot.get(slot) ?? []) {
      for (const p of e.patches) {
        const b = p.bytes;
        const g = lp.geo.get(`${slot}:${p.k}`);
        players.push({
          slot, patch: p, ptr: u32(b, 7),
          len: g ? g.length : u16(b, 11), ps: g ? g.playStart : u16(b, 13),
          ls: g ? g.loopStart : u16(b, 15), le: g ? g.loopEnd : u16(b, 17),
          rate: g ? g.rate : u16(b, 19), mode: b[23] & 0x03, sptr: p.sptr,
        });
      }
    }
    // the program's own instrument plays its canonical zone first; a layer
    // or an operator plays it among its patches, where its Ixmp list has it
    users.push(...(slot === (lp.lead ?? 1) ? [...own, ...players] : [...players, ...own]));
  }
  return users.filter((u) => u.len > 0);
}

/** Where a span of the virtual pool lies: { n (sample), c (channel), off }.
 *  `lp` a program's { map, name }. */
export function locate(arc, lp, ptr, len) {
  const map = lp.map;
  let lo = 0, hi = map.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid].addr <= ptr) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const e = at >= 0 ? map[at] : null;
  const info = e ? arc.samples[e.sample] : null;
  if (info && info.frames > 0) {
    const rel = ptr - e.addr;
    const c = Math.floor(rel / info.frames);
    const off = rel - c * info.frames;
    if (c < info.channels && off + len <= info.frames) return { n: e.sample, c, off };
  }
  throw new Error(`tsar: program ${lp.name} plays a span (${ptr}, ${len} frames) that no sample of its map holds`);
}

/** The 8-bit frames of a located span (the top byte of a 16-bit one, as a
 *  conversion takes it), or with `r` the mono mix of it and `r` (§9.3). */
export function spanFrames(pcm, at, len, r = null, pcmR = null) {
  const out = new Uint8Array(len);
  const ch = pcm.channels, d = pcm.data;
  if (!r) {
    for (let f = 0; f < len; f++) {
      const v = d[(at.off + f) * ch + at.c];
      out[f] = pcm.bits === 16 ? ((v >> 8) + 128) & 0xff : v;
    }
    return out;
  }
  const chR = pcmR.channels, dR = pcmR.data;
  for (let f = 0; f < len; f++) {
    const a = d[(at.off + f) * ch + at.c], b = dR[(r.off + f) * chR + r.c];
    out[f] = pcm.bits === 16 ? ((((a + b) >> 1) >> 8) + 128) & 0xff
      : (((a - 128) + (b - 128)) >> 1) + 128;
  }
  return out;
}

/** One channel of a located span at the sample's own depth, as ±1 floats (a
 *  16-bit sample's every bit: spanFrames takes its top byte only). With `r`,
 *  the mean of it and `r`'s span, as a fold plays it (§9.3). */
export function floatSpan(pcm, at, len, r = null, pcmR = null) {
  const out = new Float32Array(len);
  const scale = (p) => (p.bits === 16 ? 1 / 32768 : 1 / 128), zero = (p) => (p.bits === 16 ? 0 : 128);
  const [k, z] = [scale(pcm), zero(pcm)], ch = pcm.channels, d = pcm.data;
  if (!r) {
    for (let f = 0; f < len; f++) out[f] = (d[(at.off + f) * ch + at.c] - z) * k;
    return out;
  }
  const [kR, zR] = [scale(pcmR), zero(pcmR)], chR = pcmR.channels, dR = pcmR.data;
  for (let f = 0; f < len; f++) {
    out[f] = 0.5 * ((d[(at.off + f) * ch + at.c] - z) * k + (dR[(r.off + f) * chR + r.c] - zR) * kR);
  }
  return out;
}

/** A patch's bytes with its volume-envelope block set to `block` (54 bytes)
 *  or taken out (null). */
function withPatchVolEnv(p, block) {
  const at = 31 + ((p[0] & 0x80) ? 15 : 0);
  const has = (p[0] & 0x02) !== 0;
  const tail = p.subarray(at + (has ? VOL_ENV_BLOCK : 0));
  const out = new Uint8Array(at + (block ? VOL_ENV_BLOCK : 0) + tail.length);
  out.set(p.subarray(0, at), 0);
  if (block) out.set(block, at);
  out.set(tail, at + (block ? VOL_ENV_BLOCK : 0));
  out[0] = block ? (out[0] | 0x02) : (out[0] & ~0x02);
  return out;
}

function patchVolEnv(p) {
  if (!(p[0] & 0x02)) return null;
  const at = 31 + ((p[0] & 0x80) ? 15 : 0);
  return p.slice(at, at + VOL_ENV_BLOCK);
}

/** A record's volume envelope as a patch's block: LOOP, SUSTAIN, the nodes. */
function recordVolEnv(r) {
  const b = new Uint8Array(VOL_ENV_BLOCK);
  b[0] = r[15]; b[1] = r[16]; b[2] = r[189]; b[3] = r[190];
  b.set(r.subarray(21, 71), 4);
  return b;
}

function setRecordVolEnv(r, b) {
  r[15] = b[0]; r[16] = b[1]; r[189] = b[2]; r[190] = b[3];
  r.set(b.subarray(4, 54), 21);
}

let decayBlockCache = null;
/** The synthesized loop's decay envelope (samplefit synthDecayVolEnv) as a block. */
function decayBlock() {
  if (decayBlockCache) return decayBlockCache;
  const env = synthDecayVolEnv(10.0);
  const b = new Uint8Array(VOL_ENV_BLOCK);
  b[0] = env.loop & 0xff; b[1] = env.loop >> 8; b[2] = env.sustain & 0xff; b[3] = env.sustain >> 8;
  env.nodes.forEach(([v, o], k) => { b[4 + 2 * k] = v; b[5 + 2 * k] = o; });
  return (decayBlockCache = b);
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const w32 = (b, o, v) => { w16(b, o, v & 0xffff); w16(b, o + 2, Math.floor(v / 0x10000) & 0xffff); };

/** Loose programs → their banks: every sample they play fitted together
 *  (§9.4), then each program's laid out in a pool of its own and its
 *  records and patches pointed at it. */
async function fitPrograms(arc, loose, { budget, log, onShrunk, onProgress }) {
  const pcmCache = new Map();
  const pcmOf = async (n) => {
    let p = pcmCache.get(n);
    if (!p) pcmCache.set(n, (p = await readSample(arc, n)));
    return p;
  };
  // The windows: one per span of the archive's samples (and second channel,
  // or fold), however many records, patches and programs play it.
  const windows = new Map();
  const perProgram = [];
  for (const [k, lp] of loose.entries()) {
    onProgress?.(0.8 * k / loose.length);
    const users = programUsers(lp);
    const own = new Map();                // window key → [users]
    for (const u of users) {
      const at = locate(arc, lp, u.ptr, u.len);
      u.base = u.ptr - at.c * arc.samples[at.n].frames - at.off;   // its sample's place
      const info = arc.samples[at.n];
      let r = null, mix = null;
      if (!lp.fold) {
        // a record plays the left channel of the stereo sample a patch of the
        // same span plays, as a conversion points it there
        const second = u.patch ? u.sptr : lp.stereoOf.get(`${u.ptr}:${u.len}`) ?? null;
        if (second !== null) r = locate(arc, lp, second, u.len);
      } else {
        // a fold plays a span mixed with its second channel (§9.3): the one a
        // patch of the same span names, else the next channel at the same place
        const second = lp.stereoOf.get(`${u.ptr}:${u.len}`) ?? null;
        if (second !== null) mix = locate(arc, lp, second, u.len);
        else if (info.channels > 1 && at.c === 0) mix = { n: at.n, c: 1, off: at.off };
      }
      const key = `${at.n}/${at.c}/${at.off}/${u.len}` + (r ? `|${r.n}/${r.c}/${r.off}` : "") + (mix ? `+${mix.n}/${mix.c}/${mix.off}` : "");
      let w = windows.get(key);
      if (!w) {
        const pcm = await pcmOf(at.n);
        const pcmMix = mix ? await pcmOf(mix.n) : null, pcmR = r ? await pcmOf(r.n) : null;
        const data = mix ? spanFrames(pcm, at, u.len, mix, pcmMix) : spanFrames(pcm, at, u.len);
        const dataR = r ? spanFrames(pcmR, r, u.len) : null;
        w = {
          name: info.name, data, dataR, rate: u.rate,
          loopNative: looping(u) ? [u.ls, u.le] : null,
          loops: new Map(), oneShot: false,
          // the same span at its own depth, for the loop a long window is given (synthesize)
          floats: () => (mix ? [floatSpan(pcm, at, u.len, mix, pcmMix)]
            : r ? [floatSpan(pcm, at, u.len), floatSpan(pcmR, r, u.len)] : [floatSpan(pcm, at, u.len)]),
        };
        windows.set(key, w);
      }
      if (looping(u)) w.loops.set(`${u.ls}:${u.le}`, [u.ls, u.le]);
      // a one-shot (mode 3) plays to its end: its window is never cut (§9.4)
      if (u.mode === 3) w.oneShot = true;
      if (!own.has(key)) own.set(key, []);
      own.get(key).push(u);
    }
    perProgram.push(own);
  }
  onProgress?.(0.8);
  // A window too long to be resampled whole gets recipe K's loop (minify-loop.js:
  // its onset, ONE long loop, the level and the darkening as curves), made from
  // the samples at their own depth; where none fits, the seam-matched loop
  // under the ten-second decay (samplefit.js).
  const synthesize = (w) => {
    const ll = longLoop(w.floats(), w.rate, { authorLoop: w.loopNative, limit: SAMPLE_LEN_LIMIT });
    return ll && { chans: ll.chans, loop: [ll.loopStart, ll.loopEnd], curve: { volume: ll.volume, cutoff: ll.cutoff }, count: ll.count, report: ll.report };
  };
  const fitted = fitSamples([...windows.values()], (w) => w.loops.values(), { budget, forceSynthLoop: true, log, synthesize });
  if (fitted < 1) onShrunk?.(fitted);
  return loose.map((lp, k) => layOut(lp, perProgram[k], windows, log));
}

/** A player that loops: forward or ping-pong, two frames or more. A one-shot's
 *  loop points are no loop — it plays to its end. */
const looping = (u) => (u.mode === 1 || u.mode === 2) && u.le - u.ls >= 2;

/** One program's bank: its windows laid out from 0 in the order of their
 *  first place in the virtual pool, its records and patches rewritten. */
function layOut(lp, own, windows, log) {
  // The smallest pool (8…256 MiB, item 427) that holds the program's windows.
  let need = 0;
  for (const key of own.keys()) {
    const w = windows.get(key);
    need += w.data.length * (w.dataR ? 2 : 1);
  }
  const POOL = poolSizeFor(Math.min(need, POOL_MAX));
  const image = new Uint8Array(POOL + INSTBIN_SIZE);
  // First met, in programUsers' order; a window only a record plays goes
  // where its sample lies in the virtual pool, which keeps a conversion's
  // order (§9.4) — before the first window of a sample that lies after it.
  const order = [];
  const base = (key) => own.get(key)[0].base;
  for (const key of own.keys()) {
    if (own.get(key).some((u) => u.patch)) { order.push(key); continue; }
    const at = order.findIndex((k) => base(k) > base(key));
    if (at < 0) order.push(key); else order.splice(at, 0, key);
  }
  let pos = 0;
  const placed = new Map();
  for (const key of order) {
    const w = windows.get(key);
    let dataR = w.dataR;
    if (dataR && pos + 2 * w.data.length > POOL) dataR = null;   // falls back to mono
    const n = Math.min(w.data.length, POOL - pos);
    let synth = w.synthLoop;
    if (synth && n < w.data.length) {
      const le = Math.min(n - 1, synth[1]);
      synth = [Math.max(0, Math.min(le - 2, synth[0])), le];
    }
    image.set(w.data.subarray(0, n), pos);
    const at = { offset: pos, offsetR: null, length: n, synth, w };
    pos += n;
    if (dataR) {
      image.set(dataR.subarray(0, n), pos);
      at.offsetR = pos;
      pos += n;
    }
    placed.set(key, at);
  }

  // ILup's entries (a minified archive's counted loops), each matched to its
  // player by the guard over its fields as they stood
  const fieldGuard = (u) => {
    const b = u.patch ? u.patch.bytes : lp.records.get(u.slot);
    return u.patch
      ? loopsGuard({ ptr: u32(b, 7), length: u16(b, 11), playStart: u16(b, 13), loopStart: u16(b, 15), loopEnd: u16(b, 17), loopMode: b[23] })
      : loopsGuard({ ptr: u32(b, 0), length: u16(b, 4), playStart: u16(b, 8), loopStart: u16(b, 10), loopEnd: u16(b, 12), loopMode: b[14] });
  };
  const oldLoops = [];
  for (const s of lp.other) if (s.fourcc === ILUP_FOURCC && s.payload) oldLoops.push(...parseLoopsSection(s.payload));
  const loopOf = new Map();                // user → its ILup entry
  if (oldLoops.length) {
    for (const us of own.values()) for (const u of us) {
      const g = fieldGuard(u);
      const e = oldLoops.find((l) => l.inst === u.slot && l.patch === (u.patch ? u.patch.k : ILUP_RECORD) && l.guard === g);
      if (e) loopOf.set(u, e);
    }
  }

  // Each slot's volume envelope before anything changes, and the records'
  // own windows (a synthesized loop's decay replaces the envelope).
  const origEnv = recordEnvelopes(lp.records);
  const decayed = new Map();               // slot → the record's window decays
  const patchDecay = new Map();            // patch object → its window decays
  const recCurve = new Map(), patchCurve = new Map();   // a window given a long loop: its curves (minify-envelopes.js)
  for (const [key, us] of own) {
    const at = placed.get(key);
    for (const u of us) {
      const ratio = at.w.ratio;
      // A rate past the field's 65535 Hz goes down by octaves, which the detune
      // takes back (taud_common.fit_rate; the two stay one rule).
      let hz = u.rate * ratio, octaves = 0;
      while (roundEven(hz) > 0xffff) { hz /= 2; octaves++; }
      const rate = Math.max(1, roundEven(hz));
      const retune = (b, o) => {
        const d = ((b[o] | (b[o + 1] << 8)) << 16) >> 16;
        w16(b, o, Math.min(0x7fff, d + 4096 * octaves));
      };
      let ls, le, mode;
      if (at.synth) [ls, le, mode] = [at.synth[0], at.synth[1], 1];
      else { [ls, le] = scaleLoop(u.ls, u.le, ratio, at.length); mode = null; }
      const ps = u.ps === 0 ? 0 : Math.min(0xffff, Math.max(0, Math.min(at.length - 1, roundEven(u.ps * ratio))));
      const len = Math.min(at.length, 0xffff);
      if (u.patch) {
        let b = u.patch.bytes;
        w32(b, 7, at.offset); w16(b, 11, len); w16(b, 13, ps);
        w16(b, 15, Math.min(0xffff, ls)); w16(b, 17, Math.min(0xffff, le)); w16(b, 19, rate);
        if (octaves) retune(b, 21);
        if (mode !== null) b[23] = (b[23] & ~0x07) | mode;
        const so = ixmpChanByteOffset(b[0]);
        if (so >= 0) {
          if (at.offsetR !== null) w32(b, so + 4, at.offsetR);
          else { b = b.slice(0, so); b[0] &= ~0x20; }       // no room for its second channel
        }
        u.patch.bytes = b;
        patchDecay.set(u.patch, at.w.synthDecay !== null);
        if (at.synth && at.w.synthCurve) patchCurve.set(u.patch, at.w.synthCurve);
      } else {
        const r = lp.records.get(u.slot);
        w32(r, 0, at.offset); w16(r, 4, len); w16(r, 6, rate); w16(r, 8, ps);
        w16(r, 10, Math.min(0xffff, ls)); w16(r, 12, Math.min(0xffff, le));
        if (octaves) retune(r, 184);
        if (mode !== null) r[14] = (r[14] & ~0x07) | mode;
        decayed.set(u.slot, at.w.synthDecay !== null);
        if (at.synth && at.w.synthCurve) recCurve.set(u.slot, at.w.synthCurve);
      }
    }
  }
  decayEnvelopes(lp, origEnv, decayed, patchDecay);
  // a long loop's curves multiply the instrument's own envelope and darken under its own filter;
  // the fades are already in the records (looseProgram), so none are left to add
  if (recCurve.size || patchCurve.size) {
    for (const m of layCurves(lp.records, lp.entries, recCurve, patchCurve, []).notes) log?.(`'${lp.name}': ${m}`);
  }

  // the entries follow their windows — scaled with a resample, gone with a
  // loop the fit had to synthesize — under the patches' places in the bank
  const loopsOut = [];
  const counted = [...placed.values()].some((at) => at.synth && at.w.synthCount);
  if (loopOf.size || counted) {
    const place = new Map();
    for (const e of lp.entries) e.patches.forEach((p, k) => place.set(p, k));
    for (const [key, us] of own) {
      const at = placed.get(key);
      for (const u of us) {
        if (at.synth) {
          // a sound that ends plays its long loop a counted number of times (ILup), as long as the recording
          if (!at.w.synthCount || (u.patch && !place.has(u.patch))) continue;
          const ps = u.ps === 0 ? 0 : Math.min(0xffff, Math.max(0, Math.min(at.length - 1, roundEven(u.ps * at.w.ratio))));
          loopsOut.push({ inst: u.slot, patch: u.patch ? place.get(u.patch) : ILUP_RECORD, guard: fieldGuard(u), length: at.length, playStart: ps,
                          loops: [{ start: at.synth[0], end: at.synth[1], dir: LOOP_FORWARD, phase: PHASE_ALWAYS, count: at.w.synthCount, xfade: 0 }] });
          continue;
        }
        const l = loopOf.get(u);
        if (!l || (u.patch && !place.has(u.patch))) continue;
        const ratio = at.w.ratio, len = at.length;
        const sc = (v) => Math.max(0, Math.min(len, ratio === 1 ? v : roundEven(v * ratio)));
        const loops = l.loops.map((q) => {
          const [start, end] = scaleLoop(q.start, q.end, ratio, len);
          return { ...q, start, end, xfade: Math.min(0xffff, sc(q.xfade)) };
        }).filter((q) => q.end > q.start);
        if (!loops.length) continue;
        loopsOut.push({ inst: u.slot, patch: u.patch ? place.get(u.patch) : ILUP_RECORD, guard: fieldGuard(u),
                        length: Math.min(len, sc(l.length)), playStart: Math.min(len - 1, sc(l.playStart)), loops });
      }
    }
  }
  const loopsPayload = buildLoopsSection(loopsOut);

  for (const [slot, r] of lp.records) image.set(r, POOL + slot * RECORD_SIZE);
  // an instrument left with no patch has no entry, and a bank with none no section
  const kept = lp.entries.filter((e) => e.patches.length > 0)
    .map((e) => ({ header: e.header, patches: e.patches.map((p) => p.bytes) }));
  const projSections = [];
  let loopsDone = false;
  for (const s of lp.other) {
    if (s.fourcc === ILUP_FOURCC) {
      if (loopsPayload && !loopsDone) projSections.push({ fourcc: ILUP_FOURCC, payload: loopsPayload });
      loopsDone = true;
    }
    else if (s.payload !== null) projSections.push(s);
    else if (kept.length > 0) projSections.push({ fourcc: "Ixmp", payload: joinIxmp(kept) });
  }
  if (loopsPayload && !loopsDone) projSections.push({ fourcc: ILUP_FOURCC, payload: loopsPayload });   // the archive had no list; the import made one
  // SNam names the program's own samples; the ones its controller layers
  // brought follow them in the pool, under their names in the archive
  if (lp.nameRest) {
    const at = projSections.findIndex((s) => s.fourcc === "SNam");
    const names = at < 0 ? [] : new TextDecoder().decode(projSections[at].payload).split("\x1e");
    order.forEach((key, k) => { if (!names[k]) names[k] = windows.get(key).name ?? ""; });
    const snam = { fourcc: "SNam", payload: new TextEncoder().encode(names.join("\x1e")) };
    if (at < 0) projSections.push(snam); else projSections[at] = snam;
  }
  return bankParsed(image, projSections);
}

/** The records' volume envelopes before anything is rewritten: slot → block. */
export function recordEnvelopes(records) {
  const out = new Map();
  for (const [slot, r] of records) out.set(slot, recordVolEnv(r));
  return out;
}

/** A synthesized loop fades under the decay envelope (samplefit): the
 *  records `decayed` (slot → true) names take it, and a patch carries an
 *  envelope of its own exactly where it differs from its record's, as a
 *  conversion writes it. `lp` { records: Map(slot → bytes), entries: [{slot,
 *  patches: [{bytes}]}] }, `patchDecay` Map(patch object → true); `origEnv`
 *  recordEnvelopes() of the records as they were. In place. */
export function decayEnvelopes(lp, origEnv, decayed, patchDecay) {
  for (const e of lp.entries) {
    const recDecays = decayed.get(e.slot) === true;
    if (!recDecays && !e.patches.some((p) => patchDecay.get(p))) continue;
    const orig = origEnv.get(e.slot) ?? new Uint8Array(VOL_ENV_BLOCK);
    const effRec = recDecays ? decayBlock() : orig;
    for (const p of e.patches) {
      const effPatch = patchDecay.get(p) ? decayBlock() : (patchVolEnv(p.bytes) ?? orig);
      p.bytes = withPatchVolEnv(p.bytes, sameBytes(effPatch, effRec) ? null : effPatch);
    }
  }
  for (const [slot, d] of decayed) if (d) setRecordVolEnv(lp.records.get(slot), decayBlock());
}

/** A sample+instrument image and its sections in the shape parseTaud gives a
 *  .tsii — what `new Document()` takes. */
export function bankParsed(image, projSections = []) {
  const ix = projSections.find((s) => s.fourcc === "Ixmp");
  return {
    kind: "tsii", fmtVer: TAUD_VERSION_WIDE, is64Channel: false, signature: CAPTURE_SIGNATURE,
    sampleInstImage: image, songs: [], projSections,
    ixmp: ix ? parseIxmpSection(ix.payload) : [],
    meta: { projectName: null, songMeta: {}, mastering: {} },
  };
}

/** The program a MIDI bank and program find (§5): the first with that
 *  address, or undefined. */
export function programAt(arc, bank, program) {
  return arc.programs.find((p) => p.bank === bank && p.program === program);
}
