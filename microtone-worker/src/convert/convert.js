// Main-thread conversion API. convertToTaud() lazily spawns the module
// worker (which lazily boots Pyodide) and resolves with .taud container
// bytes ready for the normal loadBytes path. The desktop app has a Python of
// its own, which is asked first (native-convert.js); the worker does what
// that does not.

import { converterFor, warningsOf } from "./convert-core.js";
import { runInShell } from "./native-convert.js";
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
 * @param opts.tsar  {name, blob, fetchBlob?, place?}: a Taud Sound Archive
 *                  instead of `sf2`, read where it lies: `blob`, or what
 *                  `fetchBlob()` gets when that is null, or for the desktop
 *                  app's Python the library's file `place` ({store, path}).
 *                  The promise then resolves with {tpif,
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
 * @param opts.onWarnings  (list) => void, once, before the promise resolves:
 *                         what the song lost on the way (warningsOf's list,
 *                         never empty; ui/popups/convwarnings.js has the words)
 */
export async function convertToTaud(fileName, bytes,
                                    { sf2 = null, tsar = null, banks = null, rpb = null, trimPatches = false,
                                      stereoSamples = false, keepDuplicatePatterns = false,
                                      realign = null, quantise = null, quantiseStrength = 100,
                                      onStatus = null, onWarnings = null } = {}) {
  let warnings = [];   // the last report counts: the worker may do again what the shell gave up
  const line = (text) => {
    const said = warningsOf(text);
    if (said) warnings = said;
    else onStatus?.(text);
  };
  const done = (out) => {
    if (warnings.length) onWarnings?.(warnings);
    return out;
  };
  const job = { t: "convert", fileName, bytes, sf2, tsar, banks, rpb, trimPatches, stereoSamples,
                keepDuplicatePatterns, realign, quantise, quantiseStrength };
  const made = await runInShell(job, { onStatus: line });
  if (made) {
    return done(made.programs ? { tpif: new Uint8Array(made.bytes), programs: made.programs } : new Uint8Array(made.bytes));
  }
  const transfer = [];
  const sent = (from) => {        // a copy: the worker takes it over, the caller keeps its own
    const buf = from.slice().buffer;
    transfer.push(buf);
    return buf;
  };
  const msg = { ...job, bytes: sent(bytes), sf2: sf2 && { name: sf2.name, bytes: sent(sf2.bytes) },
                tsar: tsar && { name: tsar.name, blob: tsar.blob ?? await tsar.fetchBlob() },
                banks: banks?.map((b) => ({ name: b.name, bytes: sent(b.bytes) })) ?? null };
  return done(await inWorker(msg, transfer, line));
}

/** A job of the shared worker's: resolves with its "done". */
function inWorker(msg, transfer, onStatus) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onStatus });
    ensureWorker().postMessage({ ...msg, id, zstd: ZSTD_URL }, transfer);
  });
}

async function bankRequest(msg, onStatus) {
  const made = await runInShell(msg, { onStatus });
  if (made) return new Uint8Array(made.bytes);
  const bytes = msg.bytes.slice().buffer;
  return inWorker({ ...msg, bytes }, [bytes], onStatus);
}

/** List an .sf2's presets: [{bank, program, name}] (bank 128 = drum kits). */
export async function listSf2Presets(sf2Bytes, { onStatus = null } = {}) {
  const out = await bankRequest({ t: "sf2", mode: "list", bytes: sf2Bytes }, onStatus);
  return JSON.parse(new TextDecoder().decode(out));
}

/**
 * Build a .tsii instrument bank from selected presets ([[bank, program], …])
 * via the canonical midi2taud machinery. `bpm` should be the destination
 * song's BPM (fadeout steps are tempo-relative).
 */
export function buildSf2Bank(sf2Bytes, selection, { bpm = 125, stereo = false, onStatus = null } = {}) {
  return bankRequest(
    { t: "sf2", mode: "build", bytes: sf2Bytes, selection, bpm, stereo },
    onStatus,
  );
}

/** List an AdLib .BNK's patches: [{index, name}], bank order. `index` is what
 *  buildBnkBank's selection addresses by (BNK names are not unique). */
export async function listBnkPresets(bnkBytes, { onStatus = null } = {}) {
  const out = await bankRequest({ t: "bnk", mode: "list", bytes: bnkBytes }, onStatus);
  return JSON.parse(new TextDecoder().decode(out));
}

/**
 * Build a .tsii instrument bank from selected patch indices (from
 * listBnkPresets) via the canonical opl2taud machinery — each patch becomes
 * a two-operator OPL instrument (Metainstrument type 8), slot n the n-th picked.
 */
export function buildBnkBank(bnkBytes, selection, { onStatus = null } = {}) {
  return bankRequest(
    { t: "bnk", mode: "build", bytes: bnkBytes, selection },
    onStatus,
  );
}

/**
 * Convert an .sf2 with sf2tsar.py into a Taud Sound Archive (the File view's
 * Soundfonts tab), every preset a program, every sample whole → [{name,
 * bytes}], one part as sfzSoundfonts gives it. `data` is the soundfont: its
 * File, read only by whoever converts it, or its bytes, whose buffer is
 * TRANSFERRED when the view spans it whole. `source` is the file name it came
 * as (the archive's provenance), `name` the part's. A worker of its own, as
 * taudifySoundfont below. With `store` (opfs.soundfontStoreBase) the desktop
 * app's own Python writes the archive there, and the part is {name, stored}.
 */
export async function tsarSoundfont(data, source, name, { store = null, onStatus = null, onProgress = null, signal = null } = {}) {
  const made = await runInShell({ t: "tsar", bytes: data, source, name, store: !!store }, { onStatus, onProgress, signal });
  if (made) return made.parts ?? [{ name, bytes: new Uint8Array(made.bytes) }];
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
  const buf = wholeBuffer(bytes);
  const m = await soundfontJob({ t: "tsar", id: 1, bytes: buf, source }, [buf], { onStatus, onProgress, signal });
  return [{ name, bytes: new Uint8Array(m.bytes) }];
}

/** The buffer of a view that spans it whole, else a copy's. */
const wholeBuffer = (b) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer);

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
  const buf = wholeBuffer(bytes);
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
export async function sfzSoundfonts(files, root, name, { exs = false, store = null, onStatus = null, onProgress = null, signal = null } = {}) {
  const job = { t: "sfz", root, name, files, exs };
  const { parts } = await runInShell({ ...job, store: !!store }, { onStatus, onProgress, signal })
    ?? await soundfontJob({ ...job, id: 1, store }, [], { onStatus, onProgress, signal });
  return parts.map((p) => (p.stored ? p : { name: p.name, bytes: new Uint8Array(p.bytes) }));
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
