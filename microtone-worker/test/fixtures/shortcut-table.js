// The manual's two tables of the presets, the trackers and the workstations
// (assets/USER_MANUAL.md, "Keyboard shortcuts"), made from the presets
// themselves: shortcuts.test.js holds the manual to them. To write them again
// after a preset has changed:
//
//   node test/fixtures/shortcut-table.js
import { Shortcuts, showChord } from "../../src/ui/shortcuts.js";
import { keysToName } from "../../src/ui/shortcutnames.js";
import { DEFAULT_KEYMAP } from "../../src/ui/keymap.js";
import { PRESETS } from "../../src/ui/shortcutpresets.js";

const ROWS = [
  ["Play from the cursor", "play_row", "replay_row"], ["Play from the start of the cue", "play_cue", "replay_cue"],
  ["Play from the start of the song", "begin", "replay_start", "play_start"], ["Stop", "stop", "stop_or_record"],
  ["Record mode", "record", "stop_or_record"], ["Play one row", "play_line"],
  ["Timeline tab", "tab_timeline"], ["Patterns tab", "tab_pattern"], ["Cues tab", "tab_cues"], ["Samples tab", "tab_samples"],
  ["Instruments tab", "tab_instruments"], ["File tab", "tab_files"], ["Open a file", "open"], ["Save", "save"], ["Save under another name", "save_as"], ["Undo", "undo"],
  ["First / last row of the cue", "cue_first/cue_last"], ["Next cue or pattern", "cue_down"], ["Next lane", "lane_right"],
  ["Select", "select"], ["Select the lane in this cue", "select_cue"], ["Copy", "copy"], ["Cut", "cut"], ["Paste", "paste"], ["Porous paste", "paste_porous"],
  ["Paste, pushing the rows down", "paste_insert"], ["Paste into what is empty", "paste_mix", "paste_fill"],
  ["Duplicate the selection", "duplicate"],
  ["Key-off", "key_off"], ["Note cut", "note_cut"], ["Clear the column", "cell_clear"],
  ["Insert a row / take one out", "row_insert/row_delete|row_delete_prev"],
  ["Notes one degree up / down", "note_up/note_down"],
  ["Previous / next instrument", "inst_prev/inst_next"], ["Octave up / down", "octave_up/octave_down"],
  ["Octave by number", "octaves"], ["Input step up / down", "step_up/step_down"], ["Mute / solo the lane", "mute/solo"],
  ["Insert rows in every lane / take them out", "rows_insert/rows_delete"],
  ["Set the marker / go to it", "set_marker/goto_marker"], ["Go to a cue and row", "goto"], ["Follow", "follow"], ["Unmute all", "unmute_all"],
  ["Mastering tab", "tab_mastering"], ["Project tab", "tab_project"], ["Settings tab", "tab_settings"],
];
// A backtick and a backslash mean something to Markdown.
const WORDS = { "`": "Backtick", "\\": "Backslash" };
const word = (chord) => showChord(chord).replace(/[`\\]$/, (k) => WORDS[k]);

function cell(s, row) {
  if (row[1] === "select") return `${s.select}+movement`;
  if (row[1] === "octaves") {
    const at = Array.from({ length: 10 }, (_, i) => [i, s.keysOf(`octave_${i}`)[0]]).filter(([, k]) => k);
    return at.length ? `${word(at[0][1])}…${word(at.at(-1)[1])} (${at[0][0]}…${at.at(-1)[0]})` : "—";
  }
  const keys = (ids) => ids.split("|").flatMap((id) => keysToName(s, id, DEFAULT_KEYMAP));
  if (row[1].includes("/")) { // a pair: the first key of each
    const pair = row[1].split("/").map((ids) => keys(ids)[0]);
    return pair.some(Boolean) ? pair.map((k) => (k ? word(k) : "—")).join(" / ") : "—";
  }
  // the preset's own keys before those left of Microtone's
  const own = (id) => (Object.hasOwn(s.preset.keys, id) ? 0 : 1);
  const ids = row.slice(1).sort((a, b) => own(a) - own(b));
  const found = [...new Set(ids.flatMap(keys))];
  // (a key that plays and stops is how it is stopped where nothing else does)
  if (!found.length && row[1] === "stop") found.push(...keys("play_cue"));
  return found.slice(0, 2).map(word).join(", ") || "—";
}

/** One of the tables: the lines in which a preset differs from Microtone's own. */
export function shortcutTable(daw = false) {
  const presets = [PRESETS[0], ...PRESETS.slice(1).filter((p) => !!p.daw === daw)];
  const sets = presets.map((p) => new Shortcuts(p));
  const rows = ROWS.map((row) => [row[0], ...sets.map((s) => cell(s, row))]).filter(([, own, ...rest]) => rest.some((c) => c !== own));
  return [`| | ${presets.map((p) => p.name).join(" | ")} |`, `|${"---|".repeat(presets.length + 1)}`,
    ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

if (process.argv[1] === import.meta.filename) console.log(`${shortcutTable()}\n\n${shortcutTable(true)}`);
