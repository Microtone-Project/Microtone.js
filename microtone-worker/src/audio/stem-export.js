// Stem export (item 93) — offline-render the song once and drop each source's
// contribution into its own mono track, then pack the tracks into a ZIP.
//
// Signal definition: a stem holds the voice's PRE-PAN mono signal with every
// gain applied — note/lane volume, volume envelope + fadeout, instrument
// global volume, metainstrument mix gain, swing, fader, sample-end ramp and the
// song's global × mixing × master volume. The equal-energy pan law is the one
// thing left out (a mono file cannot carry it), so stems do NOT sum back to the
// stereo mix: you re-pan them in the DAW. The post-mix Amiga LPF/LED chain is
// likewise a MIX-stage filter and is not applied per stem.
//
// Output is 24-bit 48 kHz mono, taken from the float bus with NO dithering
// (24 bits covers 6-bit volume + 8-bit sample + 8-bit global volume = 22 bits,
// so quantisation lands below the engine's own noise floor). Export WAV keeps
// its 16-bit stereo format (item 93.1).
//
// Arrangement:
//   "instrument" — one track per pattern-visible instrument. A PERCUSSION
//                  instrument is split further: one track per sub-instrument
//                  (metainstrument layer) and per Ixmp patch PITCH RECT, so
//                  kick / snare / hats land on separate tracks while a drum's
//                  velocity layers stay together.
//   "voice"      — one track per lane; NNA ghosts and metainstrument layer
//                  children follow the lane that spawned them.

import { ZipPassThrough } from "../../core/vendor/fflate.esm.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { SAMPLING_RATE, TRACKER_CHUNK } from "../../core/engine/constants.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { unescapeName } from "../../core/format/names.js";
import { WavWriter, WAV_MAX_DATA } from "./wavwrite.js";

/** The longest a track can be, in whole seconds: 4 GB is all a WAV holds. */
export const STEM_LIMIT = Math.floor(WAV_MAX_DATA / (SAMPLING_RATE * 3));

/** Chunks a render gathers of every track before it writes them (1.4 s). */
const WINDOW_CHUNKS = 128;
/** A track's bytes before they are packed: there may be a hundred tracks. */
const TRACK_PACK_BYTES = 4 << 20;

/**
 * The engine tap. Attaches itself as `eng.stemBus`; the mixer then hands every
 * voice's pre-pan mono sample to `add()` and does nothing else differently —
 * the main output stays bit-identical (pinned by test/node/stems.test.js).
 */
export class StemBus {
  /** @param frames how many frames each track's `buf` holds (whole chunks): the
   *    render, or a window of it that the caller writes out and clears. */
  constructor(eng, perVoice, frames) {
    this.eng = eng;
    this.perVoice = perVoice;
    this.frames = frames;
    this.base = 0;          // where in the buffers the chunk being rendered goes
    this.stems = [];
    this.byId = new Map();

    // Per-render lookups — instruments are uploaded before playback starts and
    // never change mid-render, so these are constant for the whole export.
    const n = eng.instruments.length;
    this.isPerc = new Uint8Array(n);
    this.patchPitch = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const inst = eng.instruments[i];
      this.isPerc[i] = inst.isPercussion ? 1 : 0;
      const ps = inst.extraPatches;
      if (ps !== null) {
        const arr = new Int32Array(ps.length * 2); // [pitchStart, pitchEnd] pairs
        for (let k = 0; k < ps.length; k++) {
          arr[k * 2] = ps[k].pitchStart;
          arr[k * 2 + 1] = ps[k].pitchEnd;
        }
        this.patchPitch[i] = arr;
      }
    }
  }

  attach() {
    for (const ph of this.eng.playheads) {
      const ts = ph.trackerState;
      if (ts === null) continue;
      for (const v of ts.voices) { v.stemKey = -1; v.stemIndex = -1; }
    }
    this.eng.stemBus = this;
  }

  detach() { this.eng.stemBus = null; }

  /**
   * Routing key for a voice, in three disjoint numeric ranges:
   *   melodic          → the pattern-visible slot; the whole instrument is one track.
   *   percussion       → the Ixmp patch's PITCH RECT: one track per drum. Keying on
   *     (with a patch)   the rect and not on the sounding sub-instrument is what keeps
   *                      a layered kick (two metainstrument layers, one hit) together
   *                      while kick / snare / hats stay apart.
   *   percussion       → the sub-instrument, the best "which drum" answer available.
   *     (no patch)
   * Recomputed per sample but memoised on the voice, so the Map lookup in
   * resolve() only runs when a voice changes what it is playing.
   */
  keyOf(voice) {
    const top = voice.displayInst !== 0 ? voice.displayInst : voice.instrumentId;
    if (this.isPerc[top] === 0) return top;
    const sub = voice.instrumentId;
    const pp = this.patchPitch[sub];
    const p = voice.activePatchIndex;
    if (pp === null || p < 0 || p * 2 >= pp.length) return 1024 + top * 1024 + sub;
    return 2e6 + (top * 65536 + pp[p * 2]) * 65536 + pp[p * 2 + 1];
  }

  resolve(key, voice, vi) {
    const id = this.perVoice ? "v" + vi : "k" + key;
    let stem = this.byId.get(id);
    if (stem === undefined) {
      stem = {
        index: this.stems.length,
        channel: vi,
        top: 0, sub: 0, patchIdx: -1, split: false,
        insts: new Set(),
        peak: 0,
        buf: new Float32Array(this.frames),
      };
      this.byId.set(id, stem);
      this.stems.push(stem);
      // Naming comes from the FIRST voice to reach a track, so a drum layered
      // from two sub-instruments is labelled deterministically.
      if (!this.perVoice) {
        const top = voice.displayInst !== 0 ? voice.displayInst : voice.instrumentId;
        stem.top = top;
        stem.split = this.isPerc[top] !== 0; // percussion → this track is one drum
        stem.sub = voice.instrumentId;
        stem.patchIdx = stem.split ? voice.activePatchIndex : -1;
      }
    }
    stem.insts.add(voice.displayInst !== 0 ? voice.displayInst : voice.instrumentId);
    return stem.index;
  }

  /** Mixer callback: `s` is the voice's pre-pan mono sample for frame `n`. */
  add(voice, vi, n, s) {
    if (vi < 0) return; // a background voice with no source lane (never happens)
    const key = this.keyOf(voice);
    if (voice.stemKey !== key) {
      voice.stemKey = key;
      voice.stemIndex = this.resolve(key, voice, vi);
    }
    const stem = this.stems[voice.stemIndex];
    const i = this.base + n;
    stem.buf[i] += s;
    const a = s < 0 ? -s : s;
    if (a > stem.peak) stem.peak = a;
  }

  /** The tracks that sounded, in a stable order. */
  finish() {
    const out = this.stems.filter((s) => s.peak > 0);
    const pitchOf = (s) => {
      const pp = this.patchPitch[s.sub];
      return pp !== null && s.patchIdx >= 0 && s.patchIdx * 2 < pp.length ? pp[s.patchIdx * 2] : -1;
    };
    if (this.perVoice) out.sort((a, b) => a.channel - b.channel);
    else out.sort((a, b) => a.top - b.top || pitchOf(a) - pitchOf(b) || a.sub - b.sub);
    return out;
  }
}

/**
 * Render `docLike` (a Document.toRenderable() shape) capturing per-stem mono
 * buses, `maxSeconds` long or as long as the song. Yields to the event loop like
 * renderExportAsync so a progress UI paints.
 *
 * Every track is a WAV of its own, written as it is rendered: `blocks`, the whole
 * file, some of them packed where there is a `pack` (WavWriter). They all start
 * and end together, as a DAW needs them, silence filled in.
 *
 * Returns {stems, frames, seconds, halted, aborted}.
 */
export async function renderStemsAsync(docLike, songIndex, maxSeconds, {
  mode = "instrument", onProgress = null, signal = null, yieldMs = 60, pack = null,
} = {}) {
  const eng = new TaudEngine();
  loadIntoEngine(eng, docLike, songIndex);

  const maxFrames = Math.floor(maxSeconds * SAMPLING_RATE);
  const window = WINDOW_CHUNKS * TRACKER_CHUNK;
  const bus = new StemBus(eng, mode === "voice", window);
  bus.attach();

  const chunk = new Uint8Array(TRACKER_CHUNK * 2);
  const silence = new Float32Array(window);
  eng.setCuePosition(0, 0);
  eng.play(0);

  let frames = 0;
  let written = 0; // …of `frames`, by every track's writer: whole windows
  const write = () => {
    for (const s of bus.stems) {
      if (!s.track) {
        s.track = new WavWriter({ channels: 1, sampleRate: SAMPLING_RATE, bits: 24, pack, packBytes: TRACK_PACK_BYTES });
        for (let at = 0; at < written; at += window) s.track.push(silence, window); // it comes in late
      }
      s.track.push(s.buf, frames - written);
      s.buf.fill(0);
    }
    written = frames;
  };
  let halted = false;
  let aborted = false;
  let lastYield = (typeof performance !== "undefined" ? performance.now() : Date.now());
  try {
    while (frames < maxFrames) {
      if (signal?.aborted) { aborted = true; break; }
      if (!eng.isPlaying(0)) { halted = true; break; }
      bus.base = frames - written;
      if (eng.renderChunk(0, chunk) === null) { halted = true; break; }
      frames = Math.min(frames + TRACKER_CHUNK, maxFrames);
      if (frames - written === window) write();

      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      if (now - lastYield >= yieldMs) {
        lastYield = now;
        onProgress?.(Math.min(frames / maxFrames, 1));
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    bus.detach();
  }
  onProgress?.(1);
  const stems = aborted ? [] : bus.finish();
  if (!aborted && frames > written) write();
  for (const s of stems) {
    s.blocks = s.track.finish();
    s.track = s.buf = null;
  }
  return { stems, frames, seconds: frames / SAMPLING_RATE, halted, aborted };
}

const U32 = 0xffffffff, U16 = 0xffff;

/** A record of a ZIP: [size in bytes, value] fields in order, then `tail`. */
function zipRecord(fields, ...tail) {
  const head = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const dv = new DataView(head.buffer);
  let o = 0;
  for (const [size, v] of fields) {
    if (size === 2) dv.setUint16(o, v, true);
    else if (size === 4) dv.setUint32(o, v, true);
    else dv.setBigUint64(o, BigInt(v), true);
    o += size;
  }
  const out = new Uint8Array(o + tail.reduce((n, t) => n + t.length, 0));
  out.set(head);
  for (const t of tail) { out.set(t, o); o += t.length; }
  return out;
}

/** The CRC-32 and size of what `push` is given (fflate's sum). */
class ZipSum {
  constructor() { this.sum = new ZipPassThrough(""); this.sum.ondata = () => {}; }
  push(bytes) { this.sum.push(bytes); }
  end() { this.sum.push(new Uint8Array(0), true); return { crc: this.sum.crc >>> 0, size: this.sum.size }; }
}

/**
 * ZIP builder (STORE, no deflate: PCM barely compresses, so storing keeps a
 * multi-gigabyte export fast). It holds what it is given and copies none of it.
 * An archive past 4 GB, or of more than 65534 files, is a ZIP64 one, which
 * fflate's own writer is not: that wraps its offsets round, and says nothing.
 */
export class StemZip {
  constructor() {
    this.chunks = [];
    this.entries = [];
    this.size = 0;
    const d = new Date();
    this.time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    this.date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  }

  addFile(name, bytes) {
    const sum = new ZipSum();
    sum.push(bytes);
    this._add(name, [bytes], sum.end());
  }

  /** A file in `parts`, byte arrays and Blobs. The Blobs are read for the sum:
   *  a browser that had no room for one says so there. */
  async addParts(name, parts) {
    const sum = new ZipSum();
    for (const p of parts) sum.push(p instanceof Uint8Array ? p : new Uint8Array(await p.arrayBuffer()));
    this._add(name, parts, sum.end());
  }

  _add(name, parts, { crc, size }) {
    if (size >= U32) throw new Error(`${name}: 4 GB is too large for one file`);
    const utf8 = new TextEncoder().encode(name);
    const shared = [[2, 0x0800], [2, 0], [2, this.time], [2, this.date], [4, crc], [4, size], [4, size], [2, utf8.length]];
    const head = zipRecord([[4, 0x04034b50], [2, 20], ...shared, [2, 0]], utf8);
    this.entries.push({ utf8, shared, at: this.size });
    this.chunks.push(head);
    for (const p of parts) this.chunks.push(p);
    this.size += head.length + size;
  }

  /** @returns the archive, in order: byte arrays, and the Blobs it was given. */
  finish() {
    const dirAt = this.size;
    for (const { utf8, shared, at } of this.entries) {
      const far = at >= U32;                                   // its place goes into a ZIP64 field
      const extra = far ? zipRecord([[2, 1], [2, 8], [8, at]]) : new Uint8Array(0);
      const entry = zipRecord([[4, 0x02014b50], [2, far ? 45 : 20], [2, far ? 45 : 20], ...shared,
        [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? U32 : at]], utf8, extra);
      this.chunks.push(entry);
      this.size += entry.length;
    }
    const n = this.entries.length, dirSize = this.size - dirAt;
    if (dirAt >= U32 || dirSize >= U32 || n >= U16) {
      this.chunks.push(zipRecord([[4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, n], [8, n], [8, dirSize], [8, dirAt]]));
      this.chunks.push(zipRecord([[4, 0x07064b50], [4, 0], [8, this.size], [4, 1]]));
    }
    const count = Math.min(n, U16);
    this.chunks.push(zipRecord([[4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count],
      [4, Math.min(dirSize, U32)], [4, Math.min(dirAt, U32)], [2, 0]]));
    return this.chunks;
  }
}

/** One-shot convenience wrapper: [{name, bytes}] → Uint8Array[]. */
export function zipStems(files) {
  const z = new StemZip();
  for (const f of files) z.addFile(f.name, f.bytes);
  return z.finish();
}

/** Filename-safe (path/shell metacharacters and control codes out), length-capped.
 *  Non-ASCII survives — ZIP entry names carry a UTF-8 flag. Never empty. */
export function sanitiseName(s, fallback = "track") {
  const clean = unescapeName(String(s ?? ""))
    .replace(/\p{Cc}+/gu, " ")       // control characters
    .replace(/[\/\\:*?"<>|]+/g, " ") // path- and shell-unsafe
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "")          // never a leading dot (hidden file)
    .trim()
    .slice(0, 48)
    .trim();
  return clean || fallback;
}

/**
 * Human label for each stem, using the document's INam / SNam tables.
 * `doc` needs instrumentName(slot), sampleName-by-pointer (via sampleList())
 * and instruments[] — i.e. a Document. Returns the stems with `.label` set.
 */
export function labelStems(stems, doc, mode) {
  const byPtr = new Map();
  for (const e of doc.sampleList()) if (!byPtr.has(e.ptr)) byPtr.set(e.ptr, e.name);
  const instName = (slot) => sanitiseName(doc.instrumentName(slot), "");
  const sampleName = (ptr) => sanitiseName(byPtr.get(ptr) ?? "", "");

  for (const s of stems) {
    if (mode === "voice") {
      const ch = String(s.channel + 1).padStart(2, "0");
      // A lane that only ever played one instrument gets named after it.
      const only = s.insts.size === 1 ? instName([...s.insts][0]) : "";
      s.label = only ? `Lane${ch} ${only}` : `Lane${ch}`;
      continue;
    }
    const inst = doc.instruments[s.sub];
    const patch = s.patchIdx >= 0 ? inst?.extraPatches?.[s.patchIdx] ?? null : null;
    const slotTag = s.top.toString(16).toUpperCase().padStart(2, "0");
    let name;
    if (s.split) {
      // Percussion split: prefer the sample's own name (kick / snare / …).
      name = (patch !== null ? sampleName(patch.samplePtr) : "") ||
             instName(s.sub) ||
             (inst ? sampleName(inst.samplePtr) : "") ||
             `Sub${s.sub.toString(16).toUpperCase().padStart(2, "0")}`;
    } else {
      name = instName(s.top) || (inst ? sampleName(inst.samplePtr) : "") || "Inst";
    }
    s.label = `I${slotTag} ${name}`;
  }
  // Two drums can legitimately share a sample name; keep the labels distinct so
  // the DAW's track list stays readable.
  const seen = new Map();
  for (const s of stems) {
    const n = (seen.get(s.label) ?? 0) + 1;
    seen.set(s.label, n);
    if (n > 1) s.label = `${s.label} (${n})`;
  }
  return stems;
}

/** `<prefix>_<NN>_<label>.wav`, both parts already sanitised. */
export function stemFileName(prefix, ordinal, label) {
  return `${prefix}_${String(ordinal).padStart(2, "0")}_${sanitiseName(label)}.wav`;
}
