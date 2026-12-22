// Main-thread conversion API. convertToTaud() lazily spawns the module
// worker (which lazily boots Pyodide) and resolves with .taud container
// bytes ready for the normal loadBytes path.

import { converterFor } from "./convert-core.js";
import { ZSTD_URL } from "../../core/format/native-codec.js";

export { converterFor };

/** Extensions the import pipeline accepts, for file-picker accept lists.
 *  `.imac` has no converter of its own: it is The IMS Archive's container, and
 *  the .ims or .sop chosen from inside it is what gets converted (imac.js). */
export const CONVERT_ACCEPT = ".mod,.s3m,.it,.xm,.mon,.ims,.sop,.imac,.mid,.midi";

let worker = null;
let nextId = 1;
const pending = new Map(); // id → {resolve, reject, onStatus}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./convert.worker.js", import.meta.url), { type: "module" });
  worker.onmessage = (e) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if (m.t === "status") p.onStatus?.(m.line);
    else if (m.t === "done") {
      pending.delete(m.id);
      // a MIDI through an archive: the song alone, and the programs it plays
      p.resolve(m.programs ? { tpif: new Uint8Array(m.bytes), programs: m.programs } : new Uint8Array(m.bytes));
    }
    else if (m.t === "error") { pending.delete(m.id); p.reject(new Error(m.message)); }
  };
  worker.onerror = (e) => {
    // a worker-level failure (e.g. module load) kills every pending job
    for (const p of pending.values()) p.reject(new Error(e.message || "conversion worker failed"));
    pending.clear();
    worker.terminate();
    worker = null;
  };
  return worker;
}

/**
 * Convert a tracker/MIDI file to .taud bytes.
 * @param fileName  original name (extension selects the converter)
 * @param bytes     Uint8Array of the file
 * @param opts.sf2  {name, bytes} soundfont (.mid/.midi need it or `tsar`)
 * @param opts.tsar  {name, blob}: a Taud Sound Archive instead of `sf2`, read
 *                  where it lies. The promise then resolves with {tpif,
 *                  programs}: the song alone and the archive's programs it
 *                  plays, slot by slot — src/doc/tsarbank.js lays the song
 *                  over them (songOverArchive).
 * @param opts.banks  [{name, bytes}] AdLib .BNK banks, most specific first
 *                    (required for .ims — the song only names its patches;
 *                    a .sop needs none, it carries its own instruments)
 * @param opts.rpb  MIDI rows-per-beat (2/4/8/16/32/64, or null/"auto")
 * @param opts.trimPatches  MIDI: drop the Ixmp patches the song never triggers
 *                          (item 75; off = keep each preset's full zone map)
 * @param opts.keepDuplicatePatterns  MIDI: give every cue×lane cell its own
 *                          pattern instead of pooling identical ones
 * @param opts.realign  MIDI (item 183): null/"off" trusts the file's tempo;
 *                      "auto" infers the tempo the events are really written
 *                      in, a number IS that tempo in BPM. Rescales the whole
 *                      timeline onto that grid without moving anything in time.
 * @param opts.quantise  MIDI (item 168): null/"off" keeps the performance's own
 *                          timing; "auto" / "row" / a beat subdivision snaps
 *                          note onsets onto that grid
 * @param opts.quantiseStrength  MIDI: 0..100, how far each onset moves
 * @param opts.onStatus  (line) => void progress stream
 */
export function convertToTaud(fileName, bytes,
                              { sf2 = null, tsar = null, banks = null, rpb = null, trimPatches = false,
                                stereoSamples = false, keepDuplicatePatterns = false,
                                realign = null, quantise = null, quantiseStrength = 100,
                                onStatus = null } = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onStatus });
    const buf = bytes.slice().buffer;
    const msg = { t: "convert", id, fileName, bytes: buf, rpb, trimPatches,
                  stereoSamples, keepDuplicatePatterns, realign,
                  quantise, quantiseStrength, zstd: ZSTD_URL };
    const transfer = [buf];
    if (sf2) {
      const sfBuf = sf2.bytes.slice().buffer;
      msg.sf2 = { name: sf2.name, bytes: sfBuf };
      transfer.push(sfBuf);
    }
    if (tsar) msg.tsar = { name: tsar.name, blob: tsar.blob };
    if (banks?.length) {
      msg.banks = banks.map((b) => {
        const buf = b.bytes.slice().buffer;
        transfer.push(buf);
        return { name: b.name, bytes: buf };
      });
    }
    ensureWorker().postMessage(msg, transfer);
  });
}

function bankRequest(msg, onStatus) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onStatus });
    ensureWorker().postMessage({ ...msg, id, zstd: ZSTD_URL }, [msg.bytes]);
  });
}

/** List an .sf2's presets: [{bank, program, name}] (bank 128 = drum kits). */
export async function listSf2Presets(sf2Bytes, { onStatus = null } = {}) {
  const out = await bankRequest({ t: "sf2", mode: "list", bytes: sf2Bytes.slice().buffer }, onStatus);
  return JSON.parse(new TextDecoder().decode(out));
}

/**
 * Build a .tsii instrument bank from selected presets ([[bank, program], …])
 * via the canonical midi2taud machinery. `bpm` should be the destination
 * song's BPM (fadeout steps are tempo-relative).
 */
export function buildSf2Bank(sf2Bytes, selection, { bpm = 125, stereo = false, onStatus = null } = {}) {
  return bankRequest(
    { t: "sf2", mode: "build", bytes: sf2Bytes.slice().buffer, selection, bpm, stereo },
    onStatus,
  );
}

/** List an AdLib .BNK's patches: [{index, name}], bank order. `index` is what
 *  buildBnkBank's selection addresses by (BNK names are not unique). */
export async function listBnkPresets(bnkBytes, { onStatus = null } = {}) {
  const out = await bankRequest({ t: "bnk", mode: "list", bytes: bnkBytes.slice().buffer }, onStatus);
  return JSON.parse(new TextDecoder().decode(out));
}

/**
 * Build a .tsii instrument bank from selected patch indices (from
 * listBnkPresets) via the canonical opl2taud machinery — each patch becomes
 * a two-operator OPL instrument (Metainstrument type 8), slot n the n-th picked.
 */
export function buildBnkBank(bnkBytes, selection, { onStatus = null } = {}) {
  return bankRequest(
    { t: "bnk", mode: "build", bytes: bnkBytes.slice().buffer, selection },
    onStatus,
  );
}

/**
 * Convert an .sf2 with sf2tsar.py → the bytes of its Taud Sound Archive (the
 * File view's Soundfonts tab): every preset a program, every sample whole. `source` is the file name the soundfont came as (the archive's
 * provenance). A worker of its own, as taudifySoundfont below; `bytes`' buffer
 * is TRANSFERRED when the view spans it whole.
 */
export function tsarSoundfont(bytes, source, { onStatus = null, onProgress = null, signal = null } = {}) {
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  const buf = whole ? bytes.buffer : bytes.slice().buffer;
  return soundfontJob({ t: "tsar", id: 1, bytes: buf, source }, [buf], { onStatus, onProgress, signal })
    .then((m) => new Uint8Array(m.bytes));
}

/**
 * Convert an .sf2 with sf2taudify.py → the bytes of its .taud.sf2.gz (the File
 * view's Soundfonts tab). Each job gets a worker of its OWN, ended when the job
 * is: a big soundfont takes the best part of a minute, and the shared worker
 * would make every import wait behind it; and a wasm heap never shrinks, so
 * ending the worker is what gives the gigabyte back. Aborting `signal` ends it
 * at once (rejects with an AbortError). `bytes`' buffer is TRANSFERRED when the
 * view spans it whole — the caller gives it up.
 */
export function taudifySoundfont(bytes, { onStatus = null, onProgress = null, signal = null } = {}) {
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  const buf = whole ? bytes.buffer : bytes.slice().buffer;
  return soundfontJob({ t: "taudify", id: 1, bytes: buf }, [buf], { onStatus, onProgress, signal })
    .then((m) => new Uint8Array(m.bytes));
}

/**
 * Convert a folder of SFZ instruments with sfz2tsar.py → [{name, bytes}]:
 * ONE Taud Sound Archive, named `name`, holding every instrument of the folder
 * with its round robins and random layers (`exs`: its EXS24 instruments,
 * exs2tsar.py, their samples anywhere in the folder). `files`
 * are [{path, file}]: every file of the folder, `path` under `root` as the
 * folder picker gives it (root/sub/x.sfz). The Files are not read here: the
 * worker reads each sample from its File as it gets to it. A worker of its
 * own, as taudifySoundfont. With `store` (the desktop's soundfont store,
 * opfs.soundfontStoreBase) the worker writes the archive there itself and a
 * part is {name, stored}: its path in the store, under converting/.
 */
export function sfzSoundfonts(files, root, name, { exs = false, store = null, onStatus = null, onProgress = null, signal = null } = {}) {
  return soundfontJob({ t: "sfz", id: 1, root, name, files, exs, store }, [], { onStatus, onProgress, signal })
    .then((m) => m.parts.map((p) => (p.stored ? p : { name: p.name, bytes: new Uint8Array(p.bytes) })));
}

function soundfontJob(message, transfer, { onStatus, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("cancelled", "AbortError")); return; }
    const w = new Worker(new URL("./convert.worker.js", import.meta.url), { type: "module" });
    const end = () => { w.terminate(); signal?.removeEventListener("abort", abort); };
    const abort = () => { end(); reject(new DOMException("cancelled", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.t === "status") onStatus?.(m.line);
      else if (m.t === "progress") onProgress?.(m.value, m.step ?? null);
      else if (m.t === "done") { end(); resolve(m); }
      else if (m.t === "error") { end(); reject(new Error(m.message)); }
    };
    w.onerror = (e) => { end(); reject(new Error(e.message || "conversion worker failed")); };
    w.postMessage(message, transfer);
  });
}
