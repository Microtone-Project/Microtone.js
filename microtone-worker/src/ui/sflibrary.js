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
// A folder of SFZ instruments goes in the same way (sfz2sf2.py --tsar): every
// .sfz in it a program of ONE archive, round robins and random layers kept as
// alternatives. An .sfArk is not opened (its only decoder is GPL'd): the
// banner says how to unpack it into an .sf2 first.
//
// Libraries kept before archives (.taud.sf2.gz) still work: New… builds from
// them as it always did, and Import MIDI… converts against them.
//
// Every File view copy (one per pane) and the Instruments view read the same
// state through this module; `onLibraryChange` tells them when to redraw, and
// `onJobProgress` when only a progress bar moved.

import * as opfs from "../storage/opfs.js";
import { downloadBlob } from "../storage/import-export.js";
import { tsarSoundfont, sfzSoundfonts } from "../convert/convert.js";
import { isTsar, openTsar } from "../../core/format/tsar.js";
import { gunzipSync } from "../../core/vendor/fflate.esm.js";
import { showBanner } from "./components/banner.js";
import { showNotice } from "./components/modal.js";
import { t } from "./i18n.js";

const EXT = ".tsar";
const LEGACY_EXT = ".taud.sf2.gz";   // the library before archives: read, never written

const listeners = new Set();
const progressListeners = new Set();
let jobs = [];          // [{ id, file, title, state: "queued"|"converting", progress, abort }]
let nextJob = 1;
let queue = Promise.resolve();
let showLibrary = null; // set by the app: open the File view on this tab

function changed() { for (const fn of listeners) fn(); }

/** Something else changed the stored soundfonts (the desktop's copy from its
 *  earlier app): whoever shows them looks again. */
export function libraryChangedElsewhere() { changed(); }

/** Call `fn` whenever the library or its queue changes. Returns an unsubscribe. */
export function onLibraryChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Call `fn(job)` when only a running job's progress moved. */
export function onJobProgress(fn) { progressListeners.add(fn); return () => progressListeners.delete(fn); }

/** The app's way to the Soundfonts tab, for a banner's Show button. */
export function setShowLibrary(fn) { showLibrary = fn; }

/** The name a soundfont is shown under: its file name without the extensions. */
export function soundfontTitle(name) {
  return name.replace(/(\.taud)?\.sf2(\.gz)?$/i, "").replace(/\.tsar(\.gz)?$/i, "");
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

/** A stored archive's provenance (TAUD_SOUND_ARCHIVE.md §4.1) and size:
 *  { source, copyright, notes, name, programs, samples }, or null when the
 *  file is not one (an older soundfont) or cannot be read. */
export async function soundfontDetails(file) {
  if (!file.endsWith(EXT)) return null;
  try {
    const arc = await openTsar(await opfs.soundfontSource(file));
    return { source: arc.source, copyright: arc.copyright, notes: arc.notes,
             name: arc.info?.INAM ?? null, programs: arc.programs.length, samples: arc.samples.length };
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
 *  the store reads in parts (the desktop): `fetchBlob()` gets it then. */
export async function loadSoundfont(file) {
  if (file.endsWith(EXT)) {
    const src = await opfs.soundfontSource(file);
    return { kind: "tsar", name: file, blob: src instanceof Blob ? src : null, arc: await openTsar(src),
             fetchBlob: () => opfs.soundfontFile(file) };
  }
  return { kind: "sf2", name: file.replace(/\.gz$/, ""), bytes: await gunzipBlob(await opfs.soundfontFile(file)) };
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
    const title = soundfontTitle(f.name);
    const file = title + EXT;
    if ((titles.has(title) || jobs.some((j) => j.file === file)) && !(await confirmReplace(title))) continue;
    jobs.filter((j) => j.file === file).forEach((j) => cancelJob(j.id));
    let bytes;
    try {
      bytes = /\.gz$/i.test(f.name) ? await gunzipBlob(f) : new Uint8Array(await f.arrayBuffer());
      if (isTsar(bytes)) await openTsar(bytes);   // whole enough to read: else it says why
      else if (!isSf2(bytes)) throw new Error(t("sf.notSf2"));
    } catch (err) {
      failed(title, err);
      continue;
    }
    if (isTsar(bytes)) {
      await retireLegacy(title);
      await store(file, bytes, f.name);
      titles.add(title);
    } else {
      enqueue(file, title, f.name, async (opts) => {
        const arc = await tsarSoundfont(bytes, f.name, opts);
        bytes = null;
        return [{ name: title, bytes: arc }];
      });
    }
    taken++;
  }
  return taken;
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
    let bytes = await gunzipBlob(await opfs.soundfontFile(file));
    const arc = await tsarSoundfont(bytes, source, opts);
    bytes = null;
    return [{ name: title, bytes: arc }];
  });
  return true;
}

/**
 * Add a folder of SFZ instruments, as the folder picker gives it (each File's
 * webkitRelativePath = folder/…/name): converted in the background into ONE
 * archive named after the folder. `confirmReplace` as for addSoundfontFiles,
 * asked when the folder — or a part an older library made of it — is in the
 * library already. Resolves once queued: true, or false if declined or there
 * is nothing to convert.
 */
export async function addSfzFolder(files, { confirmReplace }) {
  const rel = (f) => (f.webkitRelativePath || f.name).replace(/\\/g, "/");
  const list = [...files].filter((f) => !rel(f).split("/").some((part) => part.startsWith(".")));
  const root = list.length ? rel(list[0]).split("/")[0] : "";
  const title = root.replace(/[\\/:*?"<>|]/g, "_").trim() || "SFZ";
  if (!list.some((f) => /\.sfz$/i.test(f.name))) {
    await notice(t("sf.noSfzTitle"), t("sf.noSfz", { name: root || t("sf.noSfzFolder") }));
    return false;
  }
  const ours = (s) => s.title === title || (s.kind === "sf2" && s.title.startsWith(`${title} – `));
  const stored = await librarySoundfonts();
  if ((stored.some(ours) || jobs.some((j) => j.file === title + EXT)) && !(await confirmReplace(title))) return false;
  jobs.filter((j) => j.file === title + EXT).forEach((j) => cancelJob(j.id));
  const parts = list.map((file) => ({ path: rel(file), file }));
  enqueue(title + EXT, title, root, async (opts) => {
    const made = await sfzSoundfonts(parts, root, title, opts);
    // the parts an older library made of the folder go with its archive
    await retireLegacy(title, true);
    return made;
  });
  return true;
}

/** Queue a conversion: `run({signal, onProgress})` → [{name, bytes}], the
 *  archive(s) it made, stored under `name` + .tsar. */
function enqueue(file, title, source, run) {
  const job = { id: nextJob++, file, title, state: "queued", progress: 0, abort: new AbortController() };
  jobs.push(job);
  changed();
  queue = queue.then(async () => {
    if (job.abort.signal.aborted) return;
    job.state = "converting";
    changed();
    const t0 = performance.now();
    try {
      const made = await run({
        signal: job.abort.signal,
        onProgress: (value) => {
          job.progress = value;
          for (const fn of progressListeners) fn(job);
        },
      });
      run = null;
      for (const part of made) {
        await retireLegacy(part.name);
        await store(part.name + EXT, part.bytes, source);
      }
      jobs = jobs.filter((j) => j !== job);
      changed();
      console.info(`soundfont ${title}: converted in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      showBanner({
        text: t("sf.ready", { name: made[0]?.name ?? title }),
        actions: [
          ...(showLibrary ? [{ label: t("sf.show"), onClick: () => showLibrary(), primary: true }] : []),
          { label: t("sf.dismiss") },
        ],
      });
    } catch (err) {
      run = null;
      jobs = jobs.filter((j) => j !== job);
      changed();
      if (err?.name !== "AbortError") failed(title, err);
    }
  });
}

/** Say why a picked file is not taken, at once: it answers the pick. */
function notice(title, body) {
  return showNotice({ title, body, okLabel: t("common.ok") });
}

async function store(file, bytes, source) {
  await opfs.writeSoundfont(file, bytes);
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
function failed(title, err) {
  const msg = String(err?.message ?? err);
  console.error(`soundfont ${title}:`, err);
  const tooBig = /MemoryError|out of memory|Out of memory|RangeError|Array buffer allocation|memory access out of bounds/i.test(msg);
  // sfz2sf2.py: every sample lies beyond the picked folder (an orchestra
  // keeping its samples in a sibling folder, picked one section at a time)
  const outside = /samples outside the folder: (.+)$/.exec(msg);
  const where = outside ? outside[1].split(", ")[0] : "";
  showBanner({
    text: tooBig ? t("sf.tooBig", { name: title })
      : outside ? t("sf.sfzOutside", { name: title, where, folder: where.split("/").filter((p) => p !== "..")[0] ?? where })
      : t("sf.failed", { name: title, err: msg.replace(/^error: /, "") }),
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

// ── bytes ──

function isSf2(b) {
  return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x73 && b[9] === 0x66 && b[10] === 0x62 && b[11] === 0x6b;                        // sfbk
}

/** Unzip a Blob off the main thread where the browser can (DecompressionStream). */
async function gunzipBlob(blob) {
  if (typeof DecompressionStream === "function") {
    const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return gunzipSync(new Uint8Array(await blob.arrayBuffer()));
}
