// The soundfont library — soundfonts someone has added in the File view's
// Soundfonts tab, converted for the tracker and kept in this browser (OPFS
// soundfonts/, beside the projects). Instruments → New… offers them beside the
// bundled GeneralUser GS.
//
// What is kept is a TAUD SOUND ARCHIVE (.tsar, assets/TAUD_SOUND_ARCHIVE.md):
// every instrument of the soundfont already built as the tracker plays it, so
// New… and Import MIDI… only read the programs they take, where the file lies
// (core/format/tsar.js reads a Blob a slice at a time; the file is stored
// unzipped for that). Adding an .sf2 converts it IN THE BACKGROUND:
// sf2tsar.py under Pyodide (sf2taudify's transform, then every preset a
// program), in a worker of its own (convert.js tsarSoundfont), one soundfont at
// a time. Nothing waits on it; the tab shows how far it has got, and a banner
// says when it is done or why it failed. An archive — one downloaded from
// here, or made on a computer — is stored as it is; a soundfont sf2taudify.py
// already made on a computer (one too large to transform in a browser) goes
// through the build alone.
//
// A folder of SFZ instruments goes in the same way (sfz2tsar.py): every
// .sfz in it a program of ONE archive, round robins and random layers kept as
// alternatives; a folder of Logic's EXS24 instruments too (exs2tsar.py:
// exs24.py reads each .exs as SFZ regions, its samples found by name anywhere
// in the folder). An .sfArk is not opened (its only decoder is GPL'd): the
// banner says how to unpack it into an .sf2 first.
//
// Libraries kept before archives (.taud.sf2.gz) still work: New… builds from
// them as it always did, and Import MIDI… converts against them.
//
// An archive can be MINIFIED (core/format/tsar-minify.js: every sample 8-bit,
// none longer than 65535 frames, a loop synthesized where one is cut — lossy,
// and the stored file is replaced), and a project's instruments can be saved
// here as one (Instruments → Export…, src/doc/tsarexport.js). Every archive
// Microtone writes carries the format's documents (tsarDocs, spec §4.3).
// Settings → Soundfonts can have every soundfont ADDED minified as it comes
// in (item 412: prefs.js "soundfonts.minify_on_import") — a conversion's
// archive before it is stored, a picked archive once it is.
//
// Every File view copy (one per pane) and the Instruments view read the same
// state through this module; `onLibraryChange` tells them when to redraw, and
// `onJobProgress` when only a progress bar moved.

import * as opfs from "../storage/opfs.js";
import { downloadBlob } from "../storage/import-export.js";
import { tsarSoundfont, sfzSoundfonts } from "../convert/convert.js";
import {
  isTsar, openTsar, TSAR_LOSS_TRUNCATED, TSAR_LOSS_LOSSY_SOURCE, TSAR_LOSS_8BIT, TSAR_LOSS_DOWNSAMPLED,
  TSAR_LOSS_CHANNELS, TSAR_LOSS_FILTERED, TSAR_LOSS_CLIPPED, TSAR_LOSS_CUT_AFTER_LOOP,
} from "../../core/format/tsar.js";
import { TSAR_DOCU_NAMES } from "../../core/format/tsar-write.js";
import { minifyTsar } from "../../core/format/tsar-minify.js";
import { readTaud } from "../../core/format/taud-read.js";
import { gunzip } from "../../core/format/native-codec.js";
import { showBanner } from "./components/banner.js";
import { showNotice } from "./components/modal.js";
import { t } from "./i18n.js";
import { loadErrorText } from "./loaderror.js";
import { pref } from "./prefs.js";

const EXT = ".tsar";
const PROGRESS_EVERY_MS = 200;   // a job's label moves at most this often for a count alone
const LEGACY_EXT = ".taud.sf2.gz";   // the library before archives: read, never written

const listeners = new Set();
const progressListeners = new Set();
let jobs = [];          // [{ id, file, title, state: "queued"|"converting", progress, step, abort }]
let nextJob = 1;
let queue = Promise.resolve();
let showLibrary = null; // set by the app: open the File view on this tab

function changed() { for (const fn of listeners) fn(); }

/** Something else changed the stored soundfonts (the desktop's copy from its
 *  earlier app): whoever shows them looks again. */
export function libraryChangedElsewhere() { changed(); }

/** Call `fn` whenever the library or its queue changes. Returns an unsubscribe. */
export function onLibraryChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Call `fn(job)` when only a running job's progress moved: its `progress`
 *  (0…1) and its `step`, what it is doing ({step, …}: a converter's
 *  progress line, convert-core.js progressStepOf, or minifyTsar's; "store"
 *  while the archive goes into the library; null when nothing is said). */
export function onJobProgress(fn) { progressListeners.add(fn); return () => progressListeners.delete(fn); }

/** The app's way to the Soundfonts tab, for a banner's Show button. */
export function setShowLibrary(fn) { showLibrary = fn; }

/** Open the File view on the Soundfonts tab (a banner's Show button). */
export function showSoundfontLibrary() { showLibrary?.(); }

/** The name a soundfont is shown under: its file name without the extensions. */
export function soundfontTitle(name) {
  return name.replace(/(\.taud)?\.sf2(\.gz)?$/i, "").replace(/\.(tsar|tsii)(\.gz)?$/i, "");
}

/** The stored soundfonts, by name: [{ file, title, kind: "tsar"|"sf2", size,
 *  mtime, note, source }]. An archive and an older soundfont of one title are
 *  both listed (the archive first): Replace makes one of them. */
export async function librarySoundfonts() {
  if (!(await opfs.available())) return [];
  const [files, index] = await Promise.all([opfs.listSoundfonts(), opfs.readSoundfontIndex()]);
  return files.filter((f) => f.name.endsWith(EXT) || f.name.endsWith(LEGACY_EXT)).map((f) => ({
    file: f.name, title: soundfontTitle(f.name), kind: f.name.endsWith(EXT) ? "tsar" : "sf2",
    size: f.size, mtime: f.mtime,
    note: String(index[f.name]?.note ?? ""), source: index[f.name]?.source ?? null,
  })).sort((a, b) => a.title.localeCompare(b.title) || (a.kind === "tsar" ? -1 : 1));
}

/** The header's losses (TAUD_SOUND_ARCHIVE.md §3.1), each bit and the key of
 *  the words for it, most serious first; `harmless` marks lose nothing audible. */
export const SF_LOSSES = Object.freeze([
  { bit: TSAR_LOSS_LOSSY_SOURCE, key: "sf.lossLossySource" },
  { bit: TSAR_LOSS_8BIT, key: "sf.loss8Bit" },
  { bit: TSAR_LOSS_DOWNSAMPLED, key: "sf.lossDownsampled" },
  { bit: TSAR_LOSS_FILTERED, key: "sf.lossFiltered" },
  { bit: TSAR_LOSS_CLIPPED, key: "sf.lossClipped" },
  { bit: TSAR_LOSS_CHANNELS, key: "sf.lossChannels" },
  { bit: TSAR_LOSS_TRUNCATED, key: "sf.lossTruncated" },
  { bit: TSAR_LOSS_CUT_AFTER_LOOP, key: "sf.lossCutAfterLoop", harmless: true },
]);

/** A stored archive's provenance (TAUD_SOUND_ARCHIVE.md §4.1) and size:
 *  { source, copyright, notes, name, comment, programs, samples, losses } —
 *  `comment` the INFO comment, where a conversion says what it left out —
 *  or null when the
 *  file is not one (an older soundfont) or cannot be read. */
export async function soundfontDetails(file) {
  if (!file.endsWith(EXT)) return null;
  try {
    const arc = await openTsar(await opfs.soundfontSource(file));
    return { source: arc.source, copyright: arc.copyright, notes: arc.notes,
             name: arc.info?.INAM ?? null, comment: arc.info?.ICMT ?? null, programs: arc.programs.length, samples: arc.samples.length,
             losses: arc.losses };
  } catch {
    return null;
  }
}

/** The conversions waiting or running, oldest first. */
export function libraryJobs() { return jobs.slice(); }

/** Leave a note on a stored soundfont (an empty one removes it). */
export async function setSoundfontNote(file, note) {
  const index = await opfs.readSoundfontIndex();
  const entry = { ...(index[file] ?? {}) };
  const text = note.trim();
  if (text) entry.note = text; else delete entry.note;
  if (Object.keys(entry).length) index[file] = entry; else delete index[file];
  await opfs.writeSoundfontIndex(index);
  changed();
}

export async function removeSoundfont(file) {
  await opfs.removeSoundfont(file);
  const index = await opfs.readSoundfontIndex();
  if (file in index) { delete index[file]; await opfs.writeSoundfontIndex(index); }
  changed();
}

/** Save the stored file (.tsar, or an older .taud.sf2.gz) as it is. */
export async function downloadSoundfont(file) {
  downloadBlob(await opfs.soundfontFile(file), file);
}

/** A stored soundfont as its reader takes it: an archive OPEN (read where it
 *  lies, in parts) — { kind: "tsar", name, blob, arc, fetchBlob } — or an
 *  older soundfont unzipped for the bank build — { kind: "sf2", name, bytes }.
 *  An archive's `blob` (the whole file, for the MIDI converter) is null where
 *  the store reads in parts (the desktop): `fetchBlob()` gets it then, and
 *  `place` names the file to the app's own Python (native-convert.js). */
export async function loadSoundfont(file) {
  if (file.endsWith(EXT)) {
    const src = await opfs.soundfontSource(file);
    return { kind: "tsar", name: file, blob: src instanceof Blob ? src : null, arc: await openTsar(src),
             fetchBlob: () => opfs.soundfontFile(file),
             ...(opfs.soundfontStoreBase() ? { place: { store: "soundfonts", path: file } } : {}) };
  }
  return { kind: "sf2", name: file.replace(/\.gz$/, ""), bytes: await gunzip(await opfs.soundfontFile(file)) };
}

/** The documents every archive Microtone writes carries (TAUD_SOUND_ARCHIVE.md
 *  §4.3): this app's own copies of the format's specifications, [{name, text}]. */
export async function tsarDocs() {
  return Promise.all(TSAR_DOCU_NAMES.map(async (name) => {
    const res = await fetch(new URL(`../../assets/${name}`, import.meta.url));
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return { name, text: new Uint8Array(await res.arrayBuffer()) };
  }));
}

/** Store an archive made here (a project's instruments, Instruments →
 *  Export…) under `title`, replacing what had it; `source` what it was made
 *  from. The caller has asked about replacing. */
export async function saveArchive(title, blob, source) {
  await retireLegacy(title);
  await store(title + EXT, blob, source);
}

/**
 * Minify a stored archive in the background (TAUD_SOUND_ARCHIVE.md §10): the
 * file is replaced by one whose samples are 8-bit and at most 65535 frames
 * each — LOSSY, which the caller has said. Kept as it is when that would not
 * make it smaller. False when it is not an archive or is busy already.
 */
export async function minifySoundfont(file) {
  if (!file.endsWith(EXT) || jobs.some((j) => j.file === file)) return false;
  const title = soundfontTitle(file);
  const source = (await opfs.readSoundfontIndex())[file]?.source ?? null;
  enqueue(file, title, source, async ({ signal, onProgress }) => {
    const src = await opfs.soundfontSource(file);
    const arc = await openTsar(src);
    const { blob, cut } = await minifyTsar(arc, {
      docs: arc.version >= 3 ? [] : await tsarDocs(),
      onProgress: (f, step) => {
        if (signal.aborted) throw new DOMException("minify stopped", "AbortError");
        onProgress(f, step);
      },
    });
    console.info(`soundfont ${title}: minified ${src.size} → ${blob.size} bytes, ${cut} samples cut`);
    if (blob.size >= src.size) return [];
    return [{ name: title, bytes: blob }];
  }, {
    kind: "minify",
    readyText: (made) => made.length ? t("sf.minified", { name: title }) : t("sf.minifyNoGain", { name: title }),
  });
  return true;
}

/** Is every soundfont added to be minified (Settings → Soundfonts)? */
const minifyOnImport = () => pref("soundfonts.minify_on_import");

/** A conversion's part minified before it is kept. One the converter wrote
 *  into the store is read there, and its place given up for the smaller one. */
async function minifyPart(part, signal, onProgress) {
  if (!part.stored) {
    part.bytes = await minified(part.bytes, part.name, signal, onProgress);
    return;
  }
  const whole = await opfs.soundfontSource(part.stored);
  let small;
  try {
    small = await minified(whole, part.name, signal, onProgress);
  } catch (err) {
    await opfs.removeSoundfont(part.stored);
    throw err;
  }
  if (small === whole) return;
  await opfs.removeSoundfont(part.stored);
  part.bytes = small;
  delete part.stored;
}

/** An archive's bytes (or Blob) minified, or as they were when that would not
 *  make them smaller. */
async function minified(bytes, title, signal, onProgress) {
  const arc = await openTsar(bytes);
  const size = bytes.size ?? bytes.length;
  const { blob, cut } = await minifyTsar(arc, {
    docs: arc.version >= 3 ? [] : await tsarDocs(),
    onProgress: (f, step) => {
      if (signal.aborted) throw new DOMException("minify stopped", "AbortError");
      onProgress(f, step);
    },
  });
  console.info(`soundfont ${title}: minified on import ${size} → ${blob.size} bytes, ${cut} samples cut`);
  return blob.size < size ? blob : bytes;
}

/** Cancel a waiting or running conversion. */
export function cancelJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  job.abort.abort();
  jobs = jobs.filter((j) => j !== job);
  changed();
}

/**
 * Add picked files to the library: an archive (.tsar, or one gzipped) is
 * stored as it is, unzipped; a soundfont is converted into one in the
 * background. `confirmReplace` (title) → Promise<boolean> is asked when the
 * name is taken. Resolves once every file is stored or queued, not when the
 * conversions end, with how many were (a declined replace or an unreadable
 * file is not counted). What replaces a title replaces its older soundfont too.
 */
export async function addSoundfontFiles(files, { confirmReplace }) {
  const titles = new Set((await librarySoundfonts()).map((s) => s.title));
  let taken = 0;
  for (const f of files) {
    if (/\.sfark$/i.test(f.name)) { await notice(t("sf.sfArkTitle"), t("sf.sfArk", { name: f.name })); continue; }
    if (/\.sfzh?$/i.test(f.name)) { await notice(t("sf.sfzFileTitle"), t("sf.sfzFile", { name: f.name })); continue; }
    if (/\.exs$/i.test(f.name)) { await notice(t("sf.sfzFileTitle"), t("sf.exsFile", { name: f.name })); continue; }
    const title = soundfontTitle(f.name);
    const file = title + EXT;
    if ((titles.has(title) || jobs.some((j) => j.file === file)) && !(await confirmReplace(title))) continue;
    jobs.filter((j) => j.file === file).forEach((j) => cancelJob(j.id));
    let bytes;
    try {
      // An .sf2 is not read here: whoever converts it reads the File.
      const plain = !/\.gz$/i.test(f.name);
      bytes = plain && isSf2(new Uint8Array(await f.slice(0, 12).arrayBuffer())) ? null
        : plain ? new Uint8Array(await f.arrayBuffer()) : await gunzip(f);
      // An instrument bank (.tsii) is made into an archive here, every
      // instrument a program (tsarexport.js buildBankTsar): what is left out
      // is said in the archive's comment.
      if (bytes && /\.tsii(\.gz)?$/i.test(f.name)) bytes = await bankArchive(bytes, title, f.name);
      if (bytes && isTsar(bytes)) await openTsar(bytes);   // whole enough to read: else it says why
      else if (bytes && !isSf2(bytes)) throw new Error(t("sf.notSf2"));
    } catch (err) {
      failed(title, err);
      continue;
    }
    if (bytes && isTsar(bytes)) {
      await retireLegacy(title);
      await store(file, bytes, f.name);
      titles.add(title);
      if (minifyOnImport()) await minifySoundfont(file);
    } else {
      let data = bytes ?? f;
      enqueue(file, title, f.name, (opts) => {
        const soundfont = data;
        data = null;
        return converted(title, (store) => tsarSoundfont(soundfont, f.name, title, { ...opts, store }));
      });
    }
    taken++;
  }
  return taken;
}

/** An instrument bank's bytes (.tsii) as an archive's (§10), named `title`. */
async function bankArchive(bytes, title, source) {
  let bank;
  try {
    bank = await readTaud(bytes);
  } catch (err) {
    throw new Error(await loadErrorText(err, bytes));
  }
  if (bank.kind !== "tsii") throw new Error(t("sf.notTsii"));
  const { buildBankTsar } = await import("../doc/tsarexport.js");
  try {
    const { blob } = buildBankTsar(bank, { source, name: title, docs: await tsarDocs() });
    return new Uint8Array(await blob.arrayBuffer());
  } catch (err) {
    throw err.noPrograms ? new Error(t("sf.tsiiNone")) : err;
  }
}

/** The older soundfont(s) of `title` (a .taud.sf2.gz, or the parts a folder
 *  once came out as, "title – Sub"), when an archive of it is stored. */
async function retireLegacy(title, parts = false) {
  for (const s of await librarySoundfonts()) {
    if (s.kind === "sf2" && (s.title === title || (parts && s.title.startsWith(`${title} – `)))) {
      if (s.note && !carriedNotes.has(title)) carriedNotes.set(title, s.note);  // the archive keeps it
      await removeSoundfont(s.file);
    }
  }
}

/** The notes of older soundfonts an archive has replaced, by title, until
 *  the archive is stored. */
const carriedNotes = new Map();

/**
 * Convert a soundfont the library kept before archives (.taud.sf2.gz) into
 * one, in the background, as an added .sf2 is: the archive takes its title,
 * its note and the file it was made from, and the older file goes. False when
 * it is not one, or is being converted already.
 */
export async function convertLegacySoundfont(file) {
  if (!file.endsWith(LEGACY_EXT)) return false;
  const title = soundfontTitle(file);
  if (jobs.some((j) => j.file === title + EXT)) return false;
  const index = await opfs.readSoundfontIndex();
  const source = index[file]?.source ?? `${title}.sf2`;
  enqueue(title + EXT, title, source, async (opts) => {
    const bytes = await gunzip(await opfs.soundfontFile(file));
    return converted(title, (store) => tsarSoundfont(bytes, source, title, { ...opts, store }));
  });
  return true;
}

/**
 * Add a folder of SFZ instruments — or with `exs`, of Logic's EXS24 ones — as
 * the folder picker gives it (each File's webkitRelativePath =
 * folder/…/name): converted in the background into ONE archive named after
 * the folder. `confirmReplace` as for addSoundfontFiles, asked when the
 * folder — or a part an older library made of it — is in the library
 * already. Resolves once queued: true, or false if declined or there is
 * nothing to convert.
 */
export async function addSfzFolder(files, { confirmReplace, exs = false }) {
  const rel = (f) => (f.webkitRelativePath || f.name).replace(/\\/g, "/");
  const list = [...files].filter((f) => !rel(f).split("/").some((part) => part.startsWith(".")));
  const root = list.length ? rel(list[0]).split("/")[0] : "";
  const title = root.replace(/[\\/:*?"<>|]/g, "_").trim() || (exs ? "EXS24" : "SFZ");
  if (!list.some((f) => (exs ? /\.exs$/i : /\.sfz$/i).test(f.name))) {
    const name = root || t("sf.noSfzFolder");
    await notice(t(exs ? "sf.noExsTitle" : "sf.noSfzTitle"), t(exs ? "sf.noExs" : "sf.noSfz", { name }));
    return false;
  }
  const ours = (s) => s.title === title || (s.kind === "sf2" && s.title.startsWith(`${title} – `));
  const stored = await librarySoundfonts();
  if ((stored.some(ours) || jobs.some((j) => j.file === title + EXT)) && !(await confirmReplace(title))) return false;
  jobs.filter((j) => j.file === title + EXT).forEach((j) => cancelJob(j.id));
  const parts = list.map((file) => ({ path: rel(file), file }));
  enqueue(title + EXT, title, root, async (opts) => {
    const made = await converted(title, (store) => sfzSoundfonts(parts, root, title, { ...opts, exs, store }));
    // the parts an older library made of the folder go with its archive
    await retireLegacy(title, true);
    return made;
  }, { tooBig: "sf.tooBigFolder" });
  return true;
}

/** `convert(store)`'s parts. On the desktop the converter writes the archive
 *  into the store itself, under converting/ (`store`, else null): an archive
 *  of gigabytes never passes through the page. One that failed, or was
 *  cancelled, leaves its pieces there. */
async function converted(title, convert) {
  const store = opfs.soundfontStoreBase();
  try {
    return await convert(store);
  } catch (err) {
    if (store) for (const f of [`${CONVERTING}/${title}${EXT}`, `${CONVERTING}/${title}${EXT}.wavs`]) await opfs.removeSoundfont(f);
    throw err;
  }
}

/** Queue a conversion: `run({signal, onProgress})` → [{name, bytes}], the
 *  archive(s) it made, stored under `name` + .tsar. `kind` "minify" for a
 *  minification (its label), `readyText(made)` the banner when it is done,
 *  `tooBig` the banner's key when the browser runs out of memory (what to run
 *  on a computer instead). */
function enqueue(file, title, source, run, { kind = "convert", readyText = null, tooBig = "sf.tooBig" } = {}) {
  const job = { id: nextJob++, file, title, kind, state: "queued", progress: 0, step: null, abort: new AbortController() };
  jobs.push(job);
  changed();
  queue = queue.then(async () => {
    if (job.abort.signal.aborted) return;
    job.state = "converting";
    changed();
    const t0 = performance.now();
    try {
      // Told at every sample or zone: the views hear of it when the whole
      // percent or the program moves, or every PROGRESS_EVERY_MS
      let told = { at: 0, pct: -1, key: "" };
      const onProgress = (value, step = null) => {
        job.progress = value;
        job.step = step;
        const pct = Math.floor(value * 100), key = `${step?.step}/${step?.n}`, now = performance.now();
        if (pct === told.pct && key === told.key && now - told.at < PROGRESS_EVERY_MS) return;
        told = { at: now, pct, key };
        for (const fn of progressListeners) fn(job);
      };
      const made = await run({ signal: job.abort.signal, onProgress });
      run = null;
      // Settings → Soundfonts: minified before it is stored, as one job
      if (kind === "convert" && minifyOnImport()) {
        job.kind = "minify";
        job.progress = 0;
        job.step = null;
        changed();
        for (const part of made) await minifyPart(part, job.abort.signal, onProgress);
      }
      // a big archive takes a while to write into the library
      onProgress(1, { step: "store" });
      for (const part of made) {
        await retireLegacy(part.name);
        if (part.stored) await adopt(part.name + EXT, part.stored, source);
        else await store(part.name + EXT, part.bytes, source);
      }
      jobs = jobs.filter((j) => j !== job);
      changed();
      console.info(`soundfont ${title}: converted in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      showBanner({
        text: readyText ? readyText(made)
          : t(job.kind === "minify" ? "sf.readyMinified" : "sf.ready", { name: made[0]?.name ?? title }),
        actions: [
          ...(showLibrary ? [{ label: t("sf.show"), onClick: () => showLibrary(), primary: true }] : []),
          { label: t("sf.dismiss") },
        ],
      });
    } catch (err) {
      run = null;
      jobs = jobs.filter((j) => j !== job);
      changed();
      if (err?.name !== "AbortError") failed(title, err, kind, tooBig);
    }
  });
}

/** Say why a picked file is not taken, at once: it answers the pick. */
function notice(title, body) {
  return showNotice({ title, body, okLabel: t("common.ok") });
}

async function store(file, bytes, source) {
  await opfs.writeSoundfont(file, bytes);
  await indexed(file, source);
}

/** Where a converter writes an archive into the store itself (the desktop:
 *  opfs.soundfontStoreBase), until it is done and moved into place. */
const CONVERTING = "converting";

/** An archive a converter wrote into the store (`from`, under converting/)
 *  moved into place as `file`, and indexed. */
async function adopt(file, from, source) {
  await opfs.adoptSoundfont(from, file);
  await indexed(file, source);
}

async function indexed(file, source) {
  const index = await opfs.readSoundfontIndex();
  const title = soundfontTitle(file);
  const note = carriedNotes.get(title);
  carriedNotes.delete(title);
  index[file] = { ...(index[file] ?? {}), source, ...(note && !index[file]?.note ? { note } : {}) };
  await opfs.writeSoundfontIndex(index);
  changed();
}

/** A banner saying why `title` did not make it in. Running out of memory —
 *  a soundfont of a gigabyte or so does, in a browser's wasm — says what to
 *  do instead. */
function failed(title, err, kind = "convert", tooBigKey = "sf.tooBig") {
  const msg = String(err?.message ?? err);
  console.error(`soundfont ${title}:`, err);
  const tooBig = /MemoryError|out of memory|Out of memory|RangeError|Array buffer allocation|memory access out of bounds/i.test(msg);
  // sfz.py: every sample lies beyond the picked folder (an orchestra
  // keeping its samples in a sibling folder, picked one section at a time)
  const outside = /samples outside the folder: (.+)$/.exec(msg);
  const where = outside ? outside[1].split(", ")[0] : "";
  // exs2tsar.py: no sample an instrument names is anywhere in the folder
  // (the folders they were recorded in, most-used first)
  const absent = /samples not in the folder: (.+)$/.exec(msg);
  showBanner({
    text: tooBig ? t(tooBigKey, { name: title })
      : outside ? t("sf.sfzOutside", { name: title, where, folder: where.split("/").filter((p) => p !== "..")[0] ?? where })
      : absent ? t("sf.exsMissing", { name: title, where: absent[1] })
      : t(kind === "minify" ? "sf.minifyFailed" : "sf.failed", { name: title, err: msg.replace(/^error: /, "") }),
    actions: [{ label: t("sf.dismiss") }],
  });
}

// Leaving while a soundfont converts loses it: ask first.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (jobs.length === 0) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

function isSf2(b) {
  return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x73 && b[9] === 0x66 && b[10] === 0x62 && b[11] === 0x6b;                        // sfbk
}
