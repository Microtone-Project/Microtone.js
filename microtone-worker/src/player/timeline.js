// What a rendered song looks like at every moment (item 447): the Music Hub
// plays most songs as an audio file made beforehand, and the Microtone Player
// shows the same rows and levels beside it as when the engine plays. This is
// the record they are read from, made in the same pass as the audio
// (prerender.js).
//
// It is read BY TIME, and only by time: `seek(t)` finds the row being played
// at `t` seconds from nothing but `t`. No reading depends on the one before
// it, so a stalled download, a page that slept for three minutes behind a
// phone's lock screen, or a jump leaves nothing to catch up on: the next
// frame is right because every frame is.
//
// Time is counted in the engine's chunks (TRACKER_CHUNK frames, 10.7 ms).
// Rows are a list of changes; levels and pans are one byte per lane every
// `step` chunks, a level being the loudest the lane was in that stretch.
//
// Pure: no DOM, no audio, no engine.

import { comp, decomp } from "../../core/format/compress.js";

/** The last index of ascending `a` whose value is ≤ `v`; 0 when none is. */
export function lastAtOrBefore(a, v) {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= v) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export class Timeline {
  /**
   * `head`: {rate, chunk, step, chunks, ending, loops, lanes: [lane numbers], rows, samples}
   * `cols`: {at, cue, row, bpm, speed} (a value per row change) and
   *         {levels, pans} (a byte per lane per sample, lane after lane).
   */
  constructor(head, cols) {
    this.head = head;
    this.cols = cols;
    this.chunkSec = head.chunk / head.rate;
    this.seconds = head.chunks * this.chunkSec;
    this.ending = head.ending;
    this.loops = !!head.loops;
    this.slot = new Int16Array(64).fill(-1); // lane → its place in the columns
    head.lanes.forEach((lane, i) => { this.slot[lane] = i; });
    // Where each stretch of one cue begins, as an index into the rows.
    const runs = [0];
    for (let i = 1; i < head.rows; i++) if (cols.cue[i] !== cols.cue[i - 1]) runs.push(i);
    this.runs = Uint32Array.from(runs);
  }

  /** The row change in force at `t` seconds. */
  rowAt(t) { return lastAtOrBefore(this.cols.at, Math.floor(t / this.chunkSec + 1e-6)); }

  /** Everything there is to say about `t` seconds in. */
  seek(t) {
    const i = this.rowAt(t);
    const run = lastAtOrBefore(this.runs, i);
    const c = this.cols;
    return {
      cue: c.cue[i], row: c.row[i], bpm: c.bpm[i], speed: c.speed[i],
      // the cue heard before this one, whichever way the song came to it
      prevCue: run > 0 ? c.cue[this.runs[run - 1]] : -1,
      sample: Math.max(0, Math.min(this.head.samples - 1, Math.floor(t / (this.chunkSec * this.head.step) + 1e-6))),
    };
  }

  /** Lane `lane`'s level (0…1) and pan (0…1) in sample `s`. */
  levelAt(lane, s) {
    const i = this.slot[lane] ?? -1;
    return i < 0 ? 0 : this.cols.levels[i * this.head.samples + s] / 255;
  }
  panAt(lane, s) {
    const i = this.slot[lane] ?? -1;
    return i < 0 ? 0.5 : this.cols.pans[i * this.head.samples + s] / 255;
  }

  /** When the cue `by` stretches on from the one playing at `t` began
   *  (−1 the one before, 1 the next), in seconds; held to the song. */
  cueTime(t, by) {
    const run = lastAtOrBefore(this.runs, this.rowAt(t)) + by;
    const k = Math.max(0, Math.min(this.runs.length - 1, run));
    return this.cols.at[this.runs[k]] * this.chunkSec;
  }
}

// ── the bytes ──
// Column after column, each value as its difference from the one before it
// (16-bit columns: all the low bytes, then all the high ones), gzipped.

const WIDE = ["at", "cue", "bpm"];
const NARROW = ["row", "speed"];

function packColumns(head, cols) {
  const out = new Uint8Array(head.rows * (WIDE.length * 2 + NARROW.length) + head.samples * head.lanes.length * 2);
  let o = 0;
  for (const name of WIDE) {
    let prev = 0;
    for (let i = 0; i < head.rows; i++) {
      const d = (cols[name][i] - prev) & 0xffff;
      prev = cols[name][i];
      out[o + i] = d & 255;
      out[o + head.rows + i] = d >> 8;
    }
    o += head.rows * 2;
  }
  const narrow = (src, from, n) => {
    let prev = 0;
    for (let i = 0; i < n; i++) { out[o++] = src[from + i] - prev; prev = src[from + i]; }
  };
  for (const name of NARROW) narrow(cols[name], 0, head.rows);
  for (const name of ["levels", "pans"]) {
    for (let l = 0; l < head.lanes.length; l++) narrow(cols[name], l * head.samples, head.samples);
  }
  return comp(out);
}

function unpackColumns(head, packed) {
  const b = decomp(packed);
  const n = head.rows, lanes = head.lanes.length;
  if (b.length !== n * (WIDE.length * 2 + NARROW.length) + head.samples * lanes * 2) throw new Error("view: the timeline is not the length its header says");
  const cols = {};
  let o = 0;
  for (const name of WIDE) {
    const v = new Uint32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const d = b[o + i] | (b[o + n + i] << 8);
      // Time only goes on (and may pass 65535 chunks); the rest go both ways.
      prev = name === "at" ? prev + d : (prev + d) & 0xffff;
      v[i] = prev;
    }
    cols[name] = v;
    o += n * 2;
  }
  const narrow = (dst, from, count) => {
    let prev = 0;
    for (let i = 0; i < count; i++) { prev = (prev + b[o++]) & 255; dst[from + i] = prev; }
  };
  for (const name of NARROW) narrow(cols[name] = new Uint8Array(n), 0, n);
  for (const name of ["levels", "pans"]) {
    cols[name] = new Uint8Array(head.samples * lanes);
    for (let l = 0; l < lanes; l++) narrow(cols[name], l * head.samples, head.samples);
  }
  return cols;
}

// ── the view file: the song without its sounds, and the timeline ──
// What the player shows is drawn from the song's own patterns, so they come
// along — as a .taud with no sample bank (prerender.js `scoreOf`), read by the
// same parser. One file, so one request:
//
//   "MTVIEW" · u8 0 · u8 version · u32 header length · u32 score length ·
//   header (JSON) · score (.taud) · the timeline's columns (gzip)

const MAGIC = [0x4d, 0x54, 0x56, 0x49, 0x45, 0x57, 0x00]; // "MTVIEW\0"
export const VIEW_VERSION = 1;

/** A view file's bytes from a .taud `score` and a Timeline. */
export function packView(score, timeline) {
  const head = new TextEncoder().encode(JSON.stringify(timeline.head));
  const cols = packColumns(timeline.head, timeline.cols);
  const out = new Uint8Array(16 + head.length + score.length + cols.length);
  out.set(MAGIC);
  out[7] = VIEW_VERSION;
  const dv = new DataView(out.buffer);
  dv.setUint32(8, head.length, true);
  dv.setUint32(12, score.length, true);
  out.set(head, 16);
  out.set(score, 16 + head.length);
  out.set(cols, 16 + head.length + score.length);
  return out;
}

/** A view file read back: `{score: Uint8Array, timeline: Timeline}`. */
export function unpackView(bytes) {
  if (bytes.length < 16 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error("view: not a view file");
  if (bytes[7] !== VIEW_VERSION) throw new Error(`view: version ${bytes[7]} is not one this player knows`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headLen = dv.getUint32(8, true), scoreLen = dv.getUint32(12, true);
  if (16 + headLen + scoreLen > bytes.length) throw new Error("view: the file is cut short");
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + headLen)));
  const score = bytes.subarray(16 + headLen, 16 + headLen + scoreLen);
  return { score, timeline: new Timeline(head, unpackColumns(head, bytes.subarray(16 + headLen + scoreLen))) };
}
