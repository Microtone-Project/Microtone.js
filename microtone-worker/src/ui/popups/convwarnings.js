// What a module or a MIDI file lost on its way into Taud, said once the song is open: a
// notice with a line for each kind of loss. The compilers keep the tally
// (warn in vendor/converters/taud_common.py) and convertToTaud hands it over
// (onWarnings), with what the page itself had to do to fit a MIDI's instruments
// (app.js convertImport); the words are here and in the language tables, one
// "convwarn.f.<kind>" for each kind.

import { t } from "../i18n.js";
import { showNotice } from "../components/modal.js";

/** Every kind that may be reported, in the order they are listed: what is
 *  missing altogether first, what only sounds a little otherwise last.
 *  convwarnings.test.js reads the compilers and app.js and keeps them in step. */
export const WARNING_KINDS = [
  "empty", "noSound", "header", "tracks", "merged", "cut", "lanes", "patterns",
  "presets", "noRoom", "instruments", "silent", "polyphony", "layers", "zones",
  "poolFull", "poolShrunk", "bank", "tempos", "bends", "jumps", "loop",
  "command", "noSlot", "grid", "beat",
];

/** What "noSlot" may be about: "convwarn.slot.<what>". */
export const WARNING_SLOTS = [
  "waveform", "vibrato", "glide", "volume", "start", "envelope", "mute", "filter", "tempo", "jump",
  "bend", "level", "effect", "loopRow",
];

/** Names in one line; the rest are counted. */
const NAMES_MAX = 8;

/** The kinds whose list says how often each thing was lost. */
const COUNTED = new Set(["command", "noSlot"]);

/** The compiler's tally as sentences, in the current language. */
export function warningLines(list) {
  const rank = (w) => WARNING_KINDS.indexOf(w.kind);
  return [...list].sort((a, b) => rank(a) - rank(b)).map(({ kind, count = 1, of = [], ...facts }) => {
    const all = of.map(([what, times]) => (kind === "noSlot" ? t(`convwarn.slot.${what}`) : what)
      + (COUNTED.has(kind) && times > 1 ? t("modexport.times", { n: times }) : ""));
    const some = all.slice(0, NAMES_MAX).join(", ");
    const names = all.length > NAMES_MAX ? t("convwarn.more", { list: some, n: all.length - NAMES_MAX }) : some;
    return t(`convwarn.f.${kind}`, { n: count, ...facts, list: names });
  });
}

/** `file`: the song's file as it was picked; `list`: convertToTaud's onWarnings. */
export function showConversionWarnings(file, list) {
  const body = document.createElement("div");
  const p = document.createElement("p");
  p.className = "dim";
  p.textContent = t("convwarn.body", { name: file });
  const ul = document.createElement("ul");
  ul.className = "convwarn-list";
  for (const line of warningLines(list)) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.append(li);
  }
  body.append(p, ul);
  return showNotice({ title: t("convwarn.title"), body, okLabel: t("common.ok"), clickAnywhere: true });
}
