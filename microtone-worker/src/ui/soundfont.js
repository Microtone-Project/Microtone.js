// Session soundfont sources — the bundled GeneralUser bank next to
// index.html and/or a user-picked .sf2, each fetched/picked once per session.
// MIDI import (topbar button, drag-drop, ?load=) and the Instruments Add…
// shortcut share these caches.
//
// The bundle is GeneralUser-GS.tsar.gz — GeneralUser GS as a Taud Sound
// Archive (TAUD_SOUND_ARCHIVE.md; `node tools/make-bundled-archive.js`),
// gzipped for the download (a committed plain git object, no LFS) and opened
// in memory: New…, MIDI import and Motif read its programs as they are. The
// plain GeneralUser-GS.sf2 stays as a fallback for trees without the build.

import { pickFile } from "../storage/import-export.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { t } from "./i18n.js";
import { openTsar, isTsar } from "../../core/format/tsar.js";
import { gunzipSync } from "../../core/vendor/fflate.esm.js";

let bundled;        // undefined = not tried, null = unavailable, else {kind: "tsar", name, blob, arc} or {name, bytes}
let userSf2 = null; // last user-picked {name, bytes}

const BUNDLE_CANDIDATES = ["GeneralUser-GS.tsar.gz", "GeneralUser-GS.sf2"];

/** The bundled soundfont, or null when not deployed alongside the app.
 *  Gunzips a .gz candidate (sniffed, so a host that transparently decodes it
 *  also works) and guards the RIFF magic: a host that checked out Git LFS
 *  without pulling objects serves the ~130-byte POINTER FILE with a 200. */
export async function getBundledSoundfont() {
  if (bundled !== undefined) return bundled;
  bundled = null;
  for (const candidate of BUNDLE_CANDIDATES) {
    try {
      const res = await fetch(new URL("assets/"+candidate, document.baseURI));
      if (!res.ok) continue;
      let bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        try { bytes = gunzipSync(bytes); } catch { continue; }
      }
      const name = candidate.replace(/\.gz$/, "");
      if (isTsar(bytes)) {
        const blob = new Blob([bytes]);
        bundled = { kind: "tsar", name, blob, arc: await openTsar(blob) };  // one copy, read in slices
        break;
      }
      if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 &&
          bytes[2] === 0x46 && bytes[3] === 0x46) { // "RIFF"
        bundled = { name, bytes };
        break;
      }
      console.warn(`bundled ${candidate} is not a RIFF file (Git LFS pointer?) — ignoring`);
    } catch { /* try the next candidate */ }
  }
  return bundled;
}

let touch;          // undefined = not tried, null = unavailable, else {kind: "tsar", name, blob, arc}

/** Microtone Touch's instrument pack as a sound archive, offered beside the
 *  bundled soundfont (Instruments → New…): the committed .tsii every new
 *  project starts with (app.js loadStarterBank), made into an archive here
 *  in memory — fifteen small programs, so there is no file of it to keep in
 *  step with the pack. Null when the pack cannot be had. */
export async function getTouchSoundfont() {
  if (touch !== undefined) return touch;
  touch = null;
  try {
    const res = await fetch(new URL("../../assets/MicrotoneTouch.tsii", import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const pack = parseTaud(new Uint8Array(await res.arrayBuffer()));
    const { buildBankTsar } = await import("../doc/tsarexport.js");
    const { blob } = buildBankTsar(pack, { source: "MicrotoneTouch.tsii", name: TOUCH_SOUNDFONT });
    touch = { kind: "tsar", name: TOUCH_SOUNDFONT, blob, arc: await openTsar(blob) };
  } catch (err) {
    console.warn("Microtone Touch's instruments could not be offered:", err);
  }
  return touch;
}

/** The name Microtone Touch's pack goes by as a soundfont. */
export const TOUCH_SOUNDFONT = "Microtone Touch";

/** Ask the user for an .sf2; null on cancel. The pick is cached for reuse. */
export async function pickUserSoundfont({ archives = false } = {}) {
  const file = await pickFile(archives ? ".sf2,.tsar" : ".sf2", t("dialog.soundfont"));
  if (!file) return null;
  // With `archives` (Import MIDI…, Motif) a Taud Sound Archive may be picked
  // too: it comes back open, read where it lies, and is not remembered as the
  // session's soundfont (what New… takes it for is an .sf2).
  if (archives && /\.tsar$/i.test(file.name)) {
    return { kind: "tsar", name: file.name, blob: file, arc: await openTsar(file) };
  }
  userSf2 = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  return userSf2;
}

/** Automatic resolution: bundled → last user pick → file picker. Null when
 *  the user cancels. Used by the paths without an explicit choice UI
 *  (drag-drop / ?load= MIDI, Instruments Add…). */
export async function getSoundfont() {
  return (await getBundledSoundfont()) ?? userSf2 ?? pickUserSoundfont();
}

/** The soundfont the person picked last this session, or null — what a song
 *  that names its soundfont is matched against before asking again. */
export function lastUserSoundfont() {
  return userSf2;
}
