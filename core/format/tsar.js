// The Taud Sound Archive (.tsar) — reader (TAUD_SOUND_ARCHIVE.md).
//
// An archive is a library of ready-made Taud instruments ("programs") and the
// 8-bit WAV samples they play, unbounded by the 8 MiB pool. A program is a
// .tsii bank with its pool left out: records at local slots (its own
// instrument in slot 1), its I/S sections verbatim, and a SAMPLE MAP saying
// where each archive sample lies in the program's VIRTUAL pool. Laying the
// samples out as the map says rebuilds the pool, so a program becomes the
// bank it describes (programBank) and is imported as any bank is.
//
// The reader works on a Uint8Array or a Blob (a File from storage): the
// indexes come from the first chunks, a program and its samples by offset,
// and nothing else is read — a library of several hundred megabytes is never
// loaded whole. The writer is Python (vendor/converters/tsar.py), where the
// converters that make archives live.

import {
  SAMPLEBIN_SIZE, SAMPLEINST_SIZE, TAUD_VERSION_WIDE, CAPTURE_SIGNATURE,
  ixmpPatchLen, ixmpChanByteOffset,
} from "./taud-const.js";
import { parseIxmpSection } from "./taud-parse.js";

export const TSAR_VERSION = 1;
export const TSAR_NO_BANK = 0xffff;
export const TSAR_NO_PROGRAM = 0xff;
export const TSAR_NO_FOLD = 0xffffffff;
export const TSAR_FLAG_MULTICHANNEL = 0x01;
export const TSAR_FLAG_DRUM_KIT = 0x02;
/** The archive-only sections (§7.4, §7.5): an import reads them and does not
 *  carry them into a project. */
export const TSAR_ONLY_SECTIONS = Object.freeze(["IFdt", "IMid", "IFld", "IVbt"]);

const RECORD_SIZE = 256;
const FADE_RECORD = 0xffff;
const utf8 = new TextDecoder("utf-8");

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** True when `bytes` (at least 12 of them) begin a TSAR. */
export function isTsar(bytes) {
  return bytes.length >= 12 && fourcc(bytes, 0) === "RIFF" && fourcc(bytes, 8) === "TSAR";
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
 * @returns {{ version, refBpm, source, copyright, notes, info: {INAM?, ICMT?, ISFT?},
 *             programs: [{index, offset, poolSize, bank, program, flags, records, name,
 *                         drum, multichannel}],
 *             samples: [{index, offset, frames, channels, fold, name}] }}
 */
export async function openTsar(src) {
  const io = byteSource(src);
  const head = await io.read(0, 12);
  if (!isTsar(head)) throw new Error("not a Taud Sound Archive");
  const end = Math.min(io.size, 8 + u32(head, 4));
  const arc = {
    io, version: null, refBpm: 125, source: "", copyright: "", notes: "", info: {},
    programs: [], samples: [],
  };
  let pos = 12;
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
  if (arc.version !== TSAR_VERSION) throw new Error(`tsar: version ${arc.version} is not one this reader knows`);
  if (!seenPv || arc.source === "") throw new Error("tsar: the archive does not say what it was made from");
  return arc;
}

function readHeader(arc, b) {
  arc.version = u16(b, 0);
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

function readPrograms(arc, b) {
  for (let p = 0; p + 16 <= b.length;) {
    const n = u16(b, p + 14);
    const flags = b[p + 11];
    arc.programs.push({
      index: arc.programs.length,
      offset: u32(b, p), poolSize: u32(b, p + 4), bank: u16(b, p + 8), program: b[p + 10],
      flags, records: u16(b, p + 12), name: utf8.decode(b.subarray(p + 16, p + 16 + n)),
      drum: (flags & TSAR_FLAG_DRUM_KIT) !== 0, multichannel: (flags & TSAR_FLAG_MULTICHANNEL) !== 0,
    });
    p += 16 + n;
  }
}

function readSamples(arc, b) {
  for (let p = 0; p + 16 <= b.length;) {
    const n = u16(b, p + 14);
    arc.samples.push({
      index: arc.samples.length,
      offset: u32(b, p), frames: u32(b, p + 4), channels: b[p + 8], fold: u32(b, p + 10),
      name: utf8.decode(b.subarray(p + 16, p + 16 + n)),
    });
    p += 16 + n;
  }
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

/** A sample's PCM: { channels, frames, rate, data } — `data` interleaved, as
 *  the WAV keeps it (unsigned, $80 = zero). */
export async function readSample(arc, n) {
  const e = arc.samples[n];
  if (!e) throw new Error(`tsar: no sample ${n}`);
  const ch = await arc.io.read(e.offset, 8);
  if (fourcc(ch, 0) !== "wav ") throw new Error(`tsar: sample ${n} is not where its index says`);
  return wavPcm(await arc.io.read(e.offset + 8, u32(ch, 4)), e.name);
}

/** An 8-bit PCM WAV's { channels, frames, rate, data }. */
export function wavPcm(w, name = "") {
  if (fourcc(w, 0) !== "RIFF" || fourcc(w, 8) !== "WAVE") throw new Error(`tsar: sample ${name} is not a WAV file`);
  const end = Math.min(w.length, 8 + u32(w, 4));
  let channels = 0, rate = 0;
  for (let p = 12; p + 8 <= end;) {
    const id = fourcc(w, p);
    const n = u32(w, p + 4);
    if (id === "fmt ") {
      let tag = u16(w, p + 8);
      channels = u16(w, p + 10);
      rate = u32(w, p + 12);
      const bits = u16(w, p + 22);
      if (tag === 0xfffe && n >= 40) tag = u16(w, p + 8 + 24);
      if (tag !== 1 || bits !== 8) throw new Error(`tsar: sample ${name} is not 8-bit PCM`);
    } else if (id === "data") {
      if (!channels) throw new Error(`tsar: sample ${name} has its data before its format`);
      const data = w.subarray(p + 8, Math.min(w.length, p + 8 + n));
      return { channels, frames: Math.floor(data.length / channels), rate, data };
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

/** To the nearest whole number, ties to even (Python's round). */
function roundEven(x) {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1);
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
function splitIxmp(payload) {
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

function joinIxmp(entries) {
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
 * The bank a program describes (§9): its pool laid out from the map, its
 * fades and vibratos fitted to `bpm` from its IFdt and IVbt sections, and — with `fold` — its
 * multi-channel samples played as mono (§9.3: the index's fold sample where
 * there is one, else the mean of the channels; every patch's `s` block
 * dropped, and the patches IFld names with it). The result is the shape parseTaud gives a .tsii, ready for
 * `new Document()` and a bank import. The archive-only sections are left out.
 * @param {{bpm?: number, fold?: boolean}} opts  bpm defaults to the archive's reference tempo
 */
export async function programBank(arc, i, { bpm = null, fold = false } = {}) {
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

  const tempo = bpm ?? arc.refBpm;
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
