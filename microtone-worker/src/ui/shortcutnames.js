// What the shortcuts' commands are called on screen (shortcuts.js has the
// commands, the language tables their names), and the keys a string shows.

import { t } from "./i18n.js";
import { chordTypes, parseChord, pianoTakes, showChord } from "./shortcuts.js";

/** A command's name. */
export function commandName(cmd) {
  if (cmd.tab) return t("keys.tab", { tab: t(`tab.${cmd.id.slice(4)}`) });
  return t(`keys.cmd.${cmd.name ?? cmd.id}`, cmd.n === undefined ? null : { n: cmd.n });
}

/** …and a group's. */
export const groupName = (group) => t(`keys.group.${group.id}`);

const LETTER = /^[A-Z]$/, DIGIT = /^[0-9]$/;
const SIGNS = { ",": "Comma", ".": "Period", "/": "Slash", ";": "Semicolon" };
const codeOf = (key) => (LETTER.test(key) ? `Key${key}` : DIGIT.test(key) ? `Digit${key}` : SIGNS[key]);

/** Is the chord a note of the piano layout, where the piano has it first? */
function isNote(chord, keymap) {
  if (!chordTypes(chord)) return false;
  const c = parseChord(chord), code = codeOf(c.key);
  return !c.shift && !!code && pianoTakes(keymap, code);
}

/** A command's chords, without those the piano layout plays a note with
 *  (Shift+M alone, where M is a note), unless it has no others. */
export function keysToName(shortcuts, id, keymap) {
  const keys = shortcuts.keysOf(id), free = keymap ? keys.filter((k) => !isNote(k, keymap)) : keys;
  return free.length ? free : keys;
}

/** The key to name for a command on screen, or "". */
export function keyText(shortcuts, id, keymap) {
  const [key] = keysToName(shortcuts, id, keymap);
  return key ? showChord(key) : "";
}
