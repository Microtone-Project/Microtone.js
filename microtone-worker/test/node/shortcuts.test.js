// The keyboard shortcuts (src/ui/shortcuts.js): chords, which command a key
// runs, the presets, the text they are kept in, where it is kept — and
// keyboard.js, which every key goes through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  COMMANDS, GROUPS, Shortcuts, browserKeeps, chordOfEvent, chordTypes, clash, commandOf, normaliseChord, parseShortcuts,
  serialiseShortcuts, showChord, typesFirst,
} from "../../src/ui/shortcuts.js";
import { PRESETS } from "../../src/ui/shortcutpresets.js";
import { DEFAULT_SHORTCUTS, createShortcutStore, browserBackend, nativeBackend } from "../../src/ui/shortcutstore.js";
import { commandName, groupName, keyText } from "../../src/ui/shortcutnames.js";
import { createKeyboard } from "../../src/ui/keyboard.js";
import { DEFAULT_KEYMAP } from "../../src/ui/keymap.js";
import { rowShiftWrites } from "../../src/doc/rowshift.js";
import { shortcutTable } from "../fixtures/shortcut-table.js";
import { setKeyNamer, t } from "../../src/ui/i18n.js";
import en from "../../src/ui/lang/en.js";
import ko from "../../src/ui/lang/ko.js";
import es from "../../src/ui/lang/es.js";

const press = (code, key = code, mods = "") => ({
  code, key, repeat: false, shiftKey: /S/.test(mods), ctrlKey: /C/.test(mods), altKey: /A/.test(mods), metaKey: /M/.test(mods),
});
const preset = (id) => new Shortcuts(PRESETS.find((p) => p.id === id));
const asked = (s, e) => s.match(e).map((h) => h.cmd.id + (h.extend ? "+" : "")).join(" ");

// ── chords ──

test("a chord is written one way, however it was typed", () => {
  for (const [typed, kept] of [["ctrl+shift+v", "Shift+Ctrl+V"], ["Alt+Shift+ArrowLeft", "Shift+Alt+Left"], ["Cmd+z", "Ctrl+Z"],
    ["Ctrl++", null], ["Num+", "Num+"], ["Ctrl+Num+", "Ctrl+Num+"], ["Escape", "Esc"], ["pgup", "PageUp"], ["backslash", "\\"],
    ["?", "?"], ["IntlBackslash", "IntlBackslash"], ["Entre", null], ["Ctrl+", null], ["", null], ["f13", "F13"], ["Ctrl+-", "Ctrl+-"]]) {
    assert.equal(normaliseChord(typed), kept, typed);
  }
  assert.equal(showChord("Shift+Ctrl+Left"), "Shift+Ctrl+←");
  assert.equal(showChord("Up"), "↑");
});

test("a letter under Ctrl or Alt is the printed one, any other key its place", () => {
  assert.equal(chordOfEvent(press("KeyW", "z", "C")), "Ctrl+Z", "AZERTY: the key that prints Z");
  assert.equal(chordOfEvent(press("KeyW", "w")), "W", "…but bare, the key's place, as the piano's");
  assert.equal(chordOfEvent(press("KeyZ", "я", "C")), "Ctrl+Z", "a layout without Latin letters: the place again");
  assert.equal(chordOfEvent(press("KeyV", "V", "CS")), "Shift+Ctrl+V");
  assert.equal(chordOfEvent(press("KeyZ", "z", "M")), "Ctrl+Z", "⌘ is Ctrl");
  assert.equal(chordOfEvent(press("Minus", "?", "S")), "?", "? is the character, wherever it is printed");
  assert.equal(chordOfEvent(press("ControlLeft", "Control", "C")), null, "a modifier alone is no chord");
  const altGr = { ...press("KeyQ", "@", "CA"), getModifierState: (m) => m === "AltGraph" };
  assert.equal(chordOfEvent(altGr), null, "AltGr writes: Windows says Ctrl+Alt");
  assert.deepEqual(DEFAULT_SHORTCUTS.match({ ...press("KeyS", "ś", "CA"), getModifierState: (m) => m === "AltGraph" }), []);
});

// ── commands ──

test("every command and group has a name in English and Korean, and a case to run", () => {
  assert.equal(new Set(COMMANDS.map((c) => c.id)).size, COMMANDS.length);
  const groups = new Set(GROUPS.map((g) => g.id));
  for (const c of COMMANDS) {
    assert.ok(groups.has(c.group), c.id);
    assert.doesNotMatch(commandName(c), /keys\.|\{/, c.id);
    for (const k of c.keys) assert.equal(normaliseChord(k), k, `${c.id}: ${k}`);
  }
  for (const key of Object.keys(en).filter((k) => k.startsWith("keys."))) assert.ok(ko[key], `${key} in Korean`);
  for (const g of GROUPS) assert.doesNotMatch(groupName(g), /keys\./);
});

// ── the presets ──

/** One key for two commands on purpose: the narrower is asked first. */
const SHARED = new Set(["RightAlt preview_pattern replay_cue", "F7 preview_pattern replay_cue"]);

test("the presets: known commands, real chords, and no key with two jobs", () => {
  assert.deepEqual(PRESETS.map((p) => p.name), ["Microtone Default", "Impulse Tracker", "FastTracker II", "OpenMPT", "MilkyTracker", "Renoise", "Cubase", "Logic Pro", "Studio One"]);
  for (const p of PRESETS) {
    for (const [id, text] of Object.entries(p.keys)) {
      assert.ok(commandOf(id), `${p.id}: no command ${id}`);
      for (const k of text ? text.split(" ") : []) assert.equal(normaliseChord(k), k, `${p.id} ${id}: ${k}`);
    }
    const s = new Shortcuts(p);
    for (const [i, a] of COMMANDS.entries()) for (const b of COMMANDS.slice(i + 1)) {
      if (!clash(a, b)) continue;
      for (const k of s.keysOf(a.id)) {
        if (s.keysOf(b.id).includes(k)) assert.ok(SHARED.has([k, ...[a.id, b.id].sort()].join(" ")), `${p.id}: ${k} is ${a.id} and ${b.id}`);
      }
    }
    assert.ok(!COMMANDS.some((c) => s.keysOf(c.id).some((k) => k === "Alt+F4" || k === "Ctrl+W")), `${p.id}: a key that closes the window`);
  }
});

test("what has a key in Microtone's own and none in a tracker's, all of it meant", () => {
  const without = (id) => COMMANDS.filter((c) => c.keys.length && !preset(id).keysOf(c.id).length).map((c) => c.id);
  assert.deepEqual(without("impulse_tracker"), ["play_row", "split_half", "song_first", "song_last", "select_mode", "nudge_up", "nudge_down"]);
  assert.deepEqual(without("fasttracker_2"), ["select_mode", "paste_insert", "duplicate"]);
  assert.deepEqual(without("openmpt"), ["play_cue", "split_half", "song_first", "song_last", "select_mode", "select_column", "paste_porous", "paste_mix", "duplicate"]);
  assert.deepEqual(without("milkytracker"), ["stop_or_record", "play_row", "play_cue", "play_start", "split_half", "select_mode",
    "select_column", "widen_left", "widen_right", "paste_mix", "nudge_right", "nudge_left", "nudge_up", "nudge_down"]);
  assert.deepEqual(without("renoise"), ["stop_or_record", "play_row", "set_marker", "duplicate", "nudge_right", "nudge_left", "nudge_up", "nudge_down"]);
  assert.deepEqual(without("cubase"), ["stop_or_record", "paste_porous"]);
  assert.deepEqual(without("logic_pro"), ["stop_or_record", "play_line", "select_mode", "paste_porous", "cue_command", "layout_prev", "layout_next"]);
  assert.deepEqual(without("studio_one"), ["stop_or_record", "cue_command"]);
  // and every tab can still be reached by a key
  for (const p of PRESETS) for (const c of COMMANDS) if (c.tab) assert.ok(new Shortcuts(p).keysOf(c.id).length, `${p.id}: ${c.id}`);
});

test("the trackers' best-known keys", () => {
  const it = preset("impulse_tracker");
  assert.equal(asked(it, press("F5")), "begin", "Glbl_F5 starts the song only where nothing plays");
  assert.equal(asked(it, press("F10")), "save_as", "Glbl_F10 is the save screen: nothing is written until a name is given");
  assert.equal(asked(it, press("KeyS", "s", "C")), "save", "D_SaveSong writes");
  assert.equal(asked(it, press("KeyL", "l", "A")), "select_cue", "the lane in the pattern, not in the song");
  assert.equal(asked(it, press("KeyK", "k", "A")), "tool_slide_volume", "the volumes, whatever column the block is in");
  assert.equal(asked(it, press("KeyP", "p", "A")), "paste_insert", "…pushing the rows down, where Alt+O writes over them");
  assert.equal(asked(it, press("KeyO", "o", "A")), "paste");
  assert.equal(asked(it, press("KeyM", "m", "A")), "paste_mix");
  assert.equal(asked(it, press("F8")), "stop");
  assert.equal(asked(it, press("KeyZ", "z", "A")), "cut");
  assert.equal(asked(it, press("Backquote", "~", "S")), "key_off", "IT_PE.ASM: '~' is the key-off too, and not a fade");
  assert.equal(asked(it, press("Digit1", "1")), "note_cut");
  const ft = preset("fasttracker_2");
  assert.equal(asked(ft, press("ArrowRight", "ArrowRight", "S")), "cue_down", "FT2.EXE goes forward; its manual has the two the wrong way round");
  assert.equal(asked(ft, press("F4")), "octave_3", "F4, Z: C-3 in FT2.EXE");
  assert.equal(asked(ft, press("ArrowDown", "ArrowDown", "A")), "down+", "Alt marks a block");
  assert.equal(asked(ft, press("PageDown", "PageDown", "A")), "page_down+");
  assert.equal(ft.matchTap("RightCtrl").map((h) => h.cmd.id).join(), "replay_cue");
  assert.equal(ft.matchTap("RightAlt").map((h) => h.cmd.id).join(), "preview_pattern,replay_cue", "the Patterns view's own first");
  const mpt = preset("openmpt");
  assert.equal(asked(mpt, press("Equal", "=")), "key_off");
  assert.equal(asked(mpt, press("KeyV", "V", "CS")), "paste_fill", "its mix paste keeps what is there; a porous paste writes over it");
  assert.equal(asked(mpt, press("KeyV", "v", "CA")), "paste_insert");
  assert.equal(asked(mpt, press("KeyO", "o", "C")), "open");
  assert.equal(asked(mpt, press("KeyS", "S", "CS")), "save_as");
  assert.equal(asked(mpt, press("Escape")), "select_clear stop");
  assert.equal(asked(mpt, press("Numpad4", "4")), "octave_4");
  const milky = preset("milkytracker");
  assert.equal(asked(milky, press("Space", " ")), "cue_command record");
  assert.equal(asked(milky, press("KeyU", "U", "S")), "unmute_all");
});

test("the key that plays one row, where each tracker has it", () => {
  const key = (id) => preset(id).keysOf("play_line").join(" ");
  assert.deepEqual(["impulse_tracker", "openmpt", "milkytracker", "renoise", "logic_pro"].map(key), ["8", "Ctrl+Enter", "Shift+Space", "Enter", ""]);
  const it = preset("impulse_tracker");
  const plays = (sub, column) => { const a = desk({ record: true, sub, column, shortcuts: it }); a.down("Digit8", "8"); return a.log[0]; };
  assert.equal(plays(0, "note"), "playRow", "in the note column");
  assert.equal(plays(2, "value"), "type 8", "a column of numbers takes the digit");
});

test("keyboard: one row plays and the cursor goes down; a ringing row is no song playing", () => {
  const a = desk();
  a.down("Enter", "Enter", "A");
  a.send("keydown", { ...press("Enter", "Enter", "A"), repeat: true });
  assert.deepEqual(a.log, ["playRow", "move down", "playRow", "move down"], "held, it goes on");
  // Space: Microtone's own silences it, Renoise's plays the cue
  const b = desk({ rowAlone: true });
  b.down("Space", " ");
  assert.deepEqual(b.log, ["stop 0"]);
  const c = desk({ rowAlone: true, playing: true, shortcuts: preset("renoise") });
  c.down("Space", " ");
  assert.deepEqual(c.log, ["playFrom 1 0"]);
});

test("Renoise's best-known keys", () => {
  const s = preset("renoise");
  assert.equal(asked(s, press("Space", " ")), "play_cue", "Space starts the pattern over, and stops");
  assert.equal(asked(s, press("Space", " ", "S")), "replay_row");
  assert.equal(s.preset.cells, true, "a selection takes whole cells");
  const is = { "F9": "quarter_1", "F12": "quarter_4", "F1": "tab_timeline", "ScrollLock": "follow", "Insert": "row_insert", "NumpadDivide": "octave_down" };
  for (const [code, id] of Object.entries(is)) assert.equal(asked(s, press(code)), id, code);
  assert.equal(asked(s, press("F12", "F12", "A")), "note_up_period");
  assert.equal(asked(s, press("F1", "F1", "A")), "note_down");
  assert.equal(asked(s, press("ArrowDown", "ArrowDown", "A")), "inst_next");
  assert.equal(asked(s, press("ArrowDown", "ArrowDown", "C")), "cue_down", "the next pattern of the sequence");
  assert.equal(asked(s, press("Digit4", "4", "C")), "step_4");
  assert.equal(asked(s, press("KeyB", "b", "C")), "select_begin");
  // what does something else there, and would change the music here
  assert.equal(asked(s, press("KeyD", "d", "C")), "", "Duplicate Track");
  assert.ok(!/nudge/.test(asked(s, press("ArrowLeft", "ArrowLeft", "C"))), "the pattern's number");
  assert.equal(asked(s, press("Enter")), "cue_command play_line", "Enter plays the one line");
});

test("the workstations' best-known keys", () => {
  for (const id of ["cubase", "logic_pro", "studio_one"]) {
    const s = preset(id);
    assert.equal(asked(s, press("Space", " ")).split(" ").filter((c) => c !== "cue_command").join(), "play_row", `${id}: Space plays and stops`);
    assert.equal(asked(s, press("Numpad0", "0")), "stop");
    assert.equal(asked(s, press("NumpadMultiply", "*")), "record");
    assert.equal(asked(s, press("KeyS", "S", "S")), "solo");
    assert.equal(asked(s, press("KeyO", "o", "C")), "open");
    assert.equal(asked(s, press("ArrowUp", "ArrowUp", "S")), "up+", `${id}: the arrows are Microtone's own`);
  }
  const cubase = preset("cubase");
  assert.equal(asked(cubase, press("KeyD", "d", "C")), "duplicate");
  assert.equal(asked(cubase, press("KeyV", "V", "CS")), "paste_insert", "Paste Time makes room too");
  assert.equal(asked(cubase, press("KeyP", "p", "C")), "tab_samples", "the Pool");
  assert.equal(asked(cubase, press("F11")), "tab_instruments");
  const logic = preset("logic_pro");
  assert.equal(asked(logic, press("ArrowUp", "ArrowUp", "A")), "note_up");
  assert.equal(asked(logic, press("ArrowDown", "ArrowDown", "AS")), "note_down_period");
  assert.equal(asked(logic, press("Enter")), "song_first");
  assert.equal(asked(logic, press("KeyV", "V", "CS")), "paste", "Paste Replace erases what lies there");
  assert.equal(asked(logic, press("KeyR", "r", "M")), "duplicate", "Repeat Regions/Cells/Events");
  assert.equal(asked(logic, press("Digit4", "4", "M")), "tab_pattern", "⌘4, the Piano Roll");
  const s1 = preset("studio_one");
  assert.equal(asked(s1, press("KeyD", "d", "A")), "duplicate", "Duplicate and Insert");
  assert.equal(asked(s1, press("KeyD", "d", "C")), "select_clear", "Deselect All, not the Ctrl+D of the others");
  assert.equal(asked(s1, press("KeyS", "s", "CA")), "save_as");
  assert.equal(asked(s1, press("F2")), "tab_pattern");
});

test("the manual's tables of the presets are the presets", () => {
  const manual = readFileSync(new URL("../../assets/USER_MANUAL.md", import.meta.url), "utf8");
  for (const daw of [false, true]) assert.ok(manual.includes(shortcutTable(daw)), "write them again: node test/fixtures/shortcut-table.js");
});

// ── matching ──

test("the chord itself, else a movement with the selecting key, else without a stray Shift", () => {
  const s = DEFAULT_SHORTCUTS;
  assert.equal(asked(s, press("ArrowUp", "ArrowUp", "S")), "up+");
  assert.equal(asked(s, press("ArrowUp", "ArrowUp", "SC")), "beat_up", "a chord of its own comes before selecting");
  assert.equal(asked(s, press("Space", " ", "S")), "cue_command stop_or_record", "Shift still down does not stop Space");
  assert.equal(asked(s, press("F1", "F1", "S")), "tab_timeline");
  assert.equal(asked(s, press("KeyQ", "Q", "S")), "", "…but a character with Shift is another character");
  assert.equal(asked(s, press("KeyZ", "Z", "CS")), "redo");
  assert.equal(asked(s, press("KeyZ", "z", "CA")), "");
  assert.equal(asked(s, press("Delete")), "select_delete cell_clear", "the block first, if there is one");
  assert.equal(asked(s.withSelect("Alt"), press("PageUp", "PageUp", "A")), "page_up+");
  assert.equal(asked(s.withSelect("Alt"), press("PageUp", "PageUp", "S")), "page_up", "Shift no longer selects");
  assert.deepEqual(s.match(press("ShiftRight", "Shift", "S")), [], "a modifier going down runs nothing");
});

test("the other selecting key: Shift and Alt change places with an arrow, and with nothing else", () => {
  const s = DEFAULT_SHORTCUTS.withSelect("Alt");
  const keys = (x, ...ids) => ids.map((id) => x.keysOf(id).join(" ")).join(", ");
  assert.equal(keys(s, "octave_up", "octave_down", "inst_prev", "inst_next"), "Shift+Up, Shift+Down, Shift+Left, Shift+Right");
  assert.equal(s.label("octave_up"), "Shift+↑", "as the list shows it");
  assert.equal(asked(s, press("ArrowUp", "ArrowUp", "A")), "up+");
  assert.equal(asked(s, press("ArrowLeft", "ArrowLeft", "S")), "inst_prev");
  const moved = COMMANDS.filter((c) => keys(s, c.id) !== keys(DEFAULT_SHORTCUTS, c.id)).map((c) => c.id);
  assert.deepEqual(moved, ["inst_prev", "inst_next", "octave_up", "octave_down"], "Shift+Alt+arrows, Shift+Z and Alt+Enter stay");
  assert.equal(s.changes.size, 0, "they are the preset's still: nothing of them to restore");
  const ft = preset("fasttracker_2").withSelect("Shift");
  assert.equal(keys(ft, "inst_prev", "cue_down", "cell_wipe", "note_up"), "Alt+Up, Alt+Right Shift+Ctrl+Alt+Down, Shift+Delete, Alt+F2", "the other way round");
  for (const p of PRESETS) for (const select of ["Shift", "Alt"]) {
    const t = new Shortcuts(p).withSelect(select), mod = select === "Alt" ? "A" : "S";
    for (const d of ["Up", "Down", "Left", "Right"]) assert.equal(asked(t, press(`Arrow${d}`, `Arrow${d}`, mod)), `${d.toLowerCase()}+`, `${p.id} ${select}+${d}`);
    const back = t.withSelect(p.select ?? "Shift");
    assert.equal(back.changed, false);
    for (const c of COMMANDS) {
      assert.equal(keys(back, c.id), keys(new Shortcuts(p), c.id), `${p.id} ${c.id}: and back`);
      for (const k of t.keysOf(c.id)) assert.equal(normaliseChord(k), k);
      // what is free of clashes stays so
      for (const k of t.keysOf(c.id)) assert.equal(t.takenBy(k, c.id).length, new Shortcuts(p).takenBy(new Shortcuts(p).keysOf(c.id)[t.keysOf(c.id).indexOf(k)], c.id).length);
    }
  }
});

test("…the person's own shortcuts with them, and the text that is kept", () => {
  const own = DEFAULT_SHORTCUTS.withChord("goto", "Alt+Up").withChord("find", "Shift+Alt+F").withChord("menu", "Alt+PageUp");
  assert.deepEqual(own.keysOf("octave_up"), [], "taken");
  const s = own.withSelect("Alt");
  assert.deepEqual(s.keysOf("goto"), ["Ctrl+G", "Shift+Up"]);
  assert.deepEqual([s.keysOf("octave_up"), s.keysOf("find"), s.keysOf("menu").at(-1)], [[], ["Ctrl+F", "Shift+Alt+F"], "Alt+PageUp"]);
  assert.deepEqual(s.presetKeysOf("octave_up"), ["Shift+Up"], "what Restore gives back");
  assert.equal(s.withSelect("Alt"), s, "chosen again, nothing happens");
  assert.deepEqual([...s.withSelect("Shift").changes], [...own.changes]);
  // given afterwards, a key is what was pressed
  assert.deepEqual(s.withChord("redo", "Alt+Down").keysOf("redo").at(-1), "Alt+Down");
  const text = serialiseShortcuts(s);
  assert.match(text, /^# inst_prev = "Shift\+Left"$/m);
  assert.match(text, /^goto = "Ctrl\+G Shift\+Up"$/m);
  const read = parseShortcuts(text, PRESETS).shortcuts;
  assert.deepEqual([...read.changes].sort(), [...s.changes].sort());
  for (const c of COMMANDS) assert.deepEqual(read.keysOf(c.id), s.keysOf(c.id), c.id);
  // a file of 6.1.0: Alt chosen, and the preset's keys in it as they were then, comments all
  const old = parseShortcuts('format = 1\npreset = "microtone"\nselect_with = "Alt"\n[keys]\n# inst_prev = "Alt+Left"\n', PRESETS).shortcuts;
  assert.deepEqual(old.keysOf("inst_prev"), ["Shift+Left"]);
});

test("a key that types is the cell's or the piano's before it commands", () => {
  const first = (id, chord, e, where) => typesFirst({ cmd: commandOf(id), chord }, e, { piano: true, keymap: DEFAULT_KEYMAP, ...where });
  const m = press("KeyM", "m"), M = press("KeyM", "M", "S");
  assert.equal(first("mute", "M", m, { column: null }), true, "M is a note of the default layout");
  assert.equal(first("mute", "Shift+M", M, { column: null }), false);
  assert.equal(first("mute", "Shift+M", M, { column: "note" }), true, "never while recording");
  assert.equal(first("mute", "Alt+F9", press("F9", "F9", "A"), { column: "note" }), false, "…but by a key that types nothing");
  assert.equal(first("note_cut", "1", press("Digit1", "1"), { column: "note" }), false);
  assert.equal(first("cell_clear", "1", press("Digit1", "1"), { column: "value" }), true, "a digit in a column of numbers");
  assert.equal(first("cell_clear", ".", press("Period", "."), { column: "value" }), false);
  assert.equal(first("unmute_all", "Shift+U", press("KeyU", "U", "S"), { column: "value" }), true);
  assert.equal(chordTypes("?"), false);
  assert.equal(chordTypes("Ctrl+1"), false);
});

// ── changing them ──

test("a chord given to a command is taken from what it clashes with, and Restore-able", () => {
  const s = DEFAULT_SHORTCUTS.withChord("mute", "Ctrl+B");
  assert.deepEqual(s.keysOf("mute"), ["M", "Shift+M", "Ctrl+B"]);
  assert.deepEqual(s.keysOf("set_marker"), []);
  assert.deepEqual([...s.changes.keys()].sort(), ["mute", "set_marker"]);
  assert.deepEqual(DEFAULT_SHORTCUTS.takenBy("Ctrl+Left", "widen_left").map((c) => c.id), [], "nudge is the other grids'");
  assert.deepEqual(DEFAULT_SHORTCUTS.takenBy("Delete", "row_delete").map((c) => c.id), ["cell_clear"], "what yields keeps its key");
  assert.deepEqual(s.withChord("goto", "F13", "Ctrl+G").keysOf("goto"), ["F13"], "in place of the old one");
  const back = s.withoutChange("mute").withoutChange("set_marker");
  assert.equal(back.changed, false);
  assert.equal(DEFAULT_SHORTCUTS.changed, false, "nothing is changed in place");
  assert.equal(preset("fasttracker_2").withSelect("Alt").changed, false, "the preset's own selecting key is no change");
});

test("the key a string names is one that works: not a note of the piano", () => {
  assert.equal(keyText(DEFAULT_SHORTCUTS, "mute", DEFAULT_KEYMAP), "Shift+M");
  assert.equal(keyText(DEFAULT_SHORTCUTS, "mute", { ...DEFAULT_KEYMAP, name: "x", rows: ["A", "Q"], overrides: {} }), "M");
  assert.equal(keyText(DEFAULT_SHORTCUTS, "quote_1", DEFAULT_KEYMAP), "'");
  assert.equal(keyText(DEFAULT_SHORTCUTS, "stop", DEFAULT_KEYMAP), "");
  assert.ok(browserKeeps("Ctrl+T") && !browserKeeps("Ctrl+G"));
});

// ── the text ──

test("the text holds the preset and the changes, the rest as comments, and reads back", () => {
  const s = new Shortcuts(PRESETS[1]).withChord("goto", "Ctrl+K").withKeys("menu", ["\\"]).withKeys("find", []).withSelect("Alt");
  const text = serialiseShortcuts(s, { nameOf: commandName, groupOf: groupName });
  assert.match(text, /^preset = "impulse_tracker"$/m);
  assert.match(text, /^select_with = "Alt"$/m);
  assert.match(text, /^goto = "Ctrl\+G Ctrl\+K" +# Go to a cue and row$/m);
  assert.match(text, /^# undo = "Ctrl\+Backspace Ctrl\+Z"/m, "what was not changed is there to be edited");
  for (const c of COMMANDS) assert.match(text, new RegExp(`^(?:# )?${c.id} = "`, "m"), c.id);
  const { shortcuts, skipped } = parseShortcuts(text, PRESETS);
  assert.deepEqual(skipped, []);
  assert.deepEqual([...shortcuts.changes].sort(), [...s.changes].sort());
  assert.equal(shortcuts.select, "Alt");
  assert.equal(shortcuts.preset.id, "impulse_tracker");
  assert.equal(serialiseShortcuts(shortcuts, { nameOf: commandName, groupOf: groupName }), text);
});

test("a hand-edited text: other spellings, what is no key, and a newer version's entries", () => {
  const { shortcuts: s, skipped } = parseShortcuts(`
    preset = 'nobody knows'
    [keys]
    undo = "ctrl+alt+z  Ctrl+Nonsense"   # a comment
    help = ""
    from_the_future = "F3"
    goto = 7
  `, PRESETS);
  assert.equal(s.preset.id, "microtone");
  assert.deepEqual(s.keysOf("undo"), ["Ctrl+Alt+Z"]);
  assert.deepEqual(s.keysOf("help"), []);
  assert.deepEqual(skipped, ["undo: Ctrl+Nonsense", "goto"]);
  assert.deepEqual(s.unknown, { from_the_future: "F3" });
  assert.match(serialiseShortcuts(s.withChord("redo", "F14")), /^from_the_future = "F3"$/m, "kept as it was");
  assert.throws(() => parseShortcuts("taudkey 1\nname Piano\n", PRESETS));
  assert.throws(() => parseShortcuts("", PRESETS));
});

test("a key given to a command that has another name now stays with it", () => {
  const { shortcuts: s, skipped } = parseShortcuts('format = 1\npreset = "microtone"\n[keys]\ntab_effectors = "F14"\n', PRESETS);
  assert.deepEqual([s.keysOf("tab_articulations"), skipped, s.unknown], [["F14"], [], {}]);
  const text = serialiseShortcuts(s);
  assert.match(text, /^tab_articulations = "F14"/m);
  assert.doesNotMatch(text, /effector/);
});

// ── where it is kept ──

test("the website keeps the text in its storage, and nothing until something is chosen", () => {
  const kept = new Map();
  const ls = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const store = createShortcutStore(browserBackend(ls));
  assert.equal(store.current, DEFAULT_SHORTCUTS);
  assert.equal(kept.size, 0);
  let heard = 0;
  store.onChange(() => heard++);
  store.set(store.current.withChord("goto", "Ctrl+K"));
  assert.equal(heard, 1);
  assert.deepEqual(createShortcutStore(browserBackend(ls)).current.keysOf("goto"), ["Ctrl+G", "Ctrl+K"]);
});

test("the desktop keeps it in a file of its own, and never writes over one it could not read", () => {
  const files = { base: "/api/files", config: "~/Microtone/config.toml", shortcuts: "~/Microtone/shortcuts.toml" };
  const puts = [];
  const io = (status, body) => ({
    XHR: class { open(m, url, sync) { assert.deepEqual([m, url, sync], ["GET", "/api/files/shortcuts", false]); } send() { this.status = status; this.responseText = body; } },
    fetchFn: async (url, o) => { puts.push([url, o.method, o.body]); return { ok: true }; },
  });
  const store = createShortcutStore(nativeBackend(files, io(404, "")));
  assert.deepEqual(store.where, { kind: "file", path: "~/Microtone/shortcuts.toml" });
  store.set(new Shortcuts(PRESETS[3]));
  store.set(store.current.withChord("goto", "Ctrl+K"));
  store.flush();
  assert.equal(puts.length, 1, "a run of changes is one write");
  assert.deepEqual(puts[0].slice(0, 2), ["/api/files/shortcuts", "PUT"]);
  assert.match(puts[0][2], /^preset = "openmpt"$/m);
  const again = createShortcutStore(nativeBackend(files, io(200, puts[0][2])));
  assert.deepEqual(again.current.keysOf("goto"), ["Ctrl+G", "Ctrl+K"]);
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const [status, body] of [[500, ""], [200, "this is not it"]]) {
      const s = createShortcutStore(nativeBackend(files, io(status, body)));
      assert.equal(s.current, DEFAULT_SHORTCUTS);
      s.set(s.current.withChord("goto", "Ctrl+K"));
      s.flush();
    }
  } finally { console.warn = warn; }
  assert.equal(puts.length, 1);
});

// ── strings that name a key ──

test("{key:…} is the key in force, the first command's that has one, and an aside goes when there is none", () => {
  const keys = { undo: "Ctrl+Z", stop_or_record: "Space" };
  setKeyNamer((id) => keys[id] ?? "");
  try {
    assert.equal(t("topbar.undoTitle"), "Undo (Ctrl+Z)");
    assert.equal(t("topbar.stopTitle"), "Stop (Space)");
    assert.equal(t("topbar.recTitle"), "Record mode (Space, while nothing plays)");
    assert.equal(t("topbar.redoTitle"), "Redo", "no key: no brackets either");
    assert.match(t("status.hint.files"), /\(no key\) saves$/);
  } finally { setKeyNamer(null); }
});

test("every key a string asks for is a command's, and no string writes out a key that can be changed", () => {
  const ids = new Set(COMMANDS.map((c) => c.id));
  for (const [lang, table] of Object.entries({ en, ko, es })) for (const [key, text] of Object.entries(table)) {
    for (const m of text.matchAll(/\{key:([^}]*)\}/g)) for (const id of m[1].split("|")) assert.ok(ids.has(id), `${lang} ${key}: ${id}`);
  }
  // Keys of a text box, a dialog or an editor of its own, which are nobody's shortcuts.
  const FIXED = /^(?:motif|calc|fb|lyr|lab|np|keys)\.|^status\.hint\.motif$/;
  const chords = new Set(COMMANDS.flatMap((c) => c.keys).filter((k) => /Ctrl|Alt|^F\d|Shift\+F/.test(k)).map(showChord));
  for (const [lang, table] of Object.entries({ en, ko, es })) for (const [key, text] of Object.entries(table)) {
    if (FIXED.test(key)) continue;
    for (const m of text.matchAll(/(?:(?:Shift|Ctrl|Alt)\+)+(?:F\d+|[A-Z`,←→↑↓](?![a-z]))|\bF\d\b(?! \{)/g)) {
      assert.ok(!chords.has(m[0]), `${lang} ${key} says ${m[0]}: write {key:…}`);
    }
  }
});

// ── keyboard.js ──

function desk({ view = "timeline", doc = {}, record = false, sub = 0, column = "note", typing = false, shortcuts = DEFAULT_SHORTCUTS, playing = false, rowAlone = false } = {}) {
  const log = [];
  const rec = (name, ret) => (...a) => { log.push([name, ...a.filter((x) => typeof x !== "object")].join(" ")); return ret; };
  const grid = {
    move: (id, ext) => { log.push(`move ${id}${ext ? " +" : ""}`); return true; }, entryColumn: () => (record ? column : null), hasSelection: () => false,
    processEditKey: (e) => { log.push(e.command ? `cell ${e.command}` : `type ${e.key}`); return true; }, processKey: (e) => { log.push(`type ${e.command ?? e.key}`); return true; },
    shiftRows: rec("shiftRows", true), paste: rec("paste", true), runTool: rec("tool", true), togglePreview: rec("preview"), cmdEditable: () => true, openCmdEditor: rec("cmd"), cursor: { sub },
  };
  const store = { view, doc, record, selMode: false, scrub: false, keymap: DEFAULT_KEYMAP, cursor: { row: 0, ch: 2, sub }, emit: rec("emit"),
    audio: { isPlaying: () => playing, isRowAlone: () => rowAlone, stop: rec("stop") }, undo: { undo: rec("undo"), redo: rec("redo") }, toggleMute: rec("mute") };
  const jam = { octave: 4, down: (code) => { log.push(`jam ${code}`); return true; } };
  const fns = Object.fromEntries(["showTab", "playFrom", "playRow", "setRecord", "setSelMode", "setScrub", "scrubRow", "save", "goto", "find", "help", "stepInst",
    "toggleMarker", "gotoMarker", "stepEditStep", "setEditStep"].map((n) => [n, rec(n)]));
  const kb = createKeyboard({ store, jam, split: {}, mac: false, view: () => grid, shortcuts: () => shortcuts, typing: () => typing, inDialog: () => false,
    viewEnabled: () => true, playCursor: () => ({ cue: 1, row: 2 }), updateStatus() {}, cursorCell: () => null, instChosen() {}, ...fns });
  const on = {};
  kb.listen({ addEventListener: (ev, fn) => { (on[ev] ??= []).push(fn); } });
  const send = (ev, e) => { let pd = false; for (const fn of on[ev] ?? []) fn({ target: {}, preventDefault() { pd = true; }, ...e }); return pd; };
  return { log, send, down: (...a) => send("keydown", press(...a)), store };
}

test("keyboard: Save works in a field, and a plain key does not", () => {
  const a = desk({ typing: true });
  assert.equal(a.down("KeyS", "s", "C"), true);
  a.down("KeyZ", "z", "C");
  assert.deepEqual(a.log, ["save"]);
  const b = desk({ typing: true, shortcuts: DEFAULT_SHORTCUTS.withKeys("save", ["Q", "F12"]) });
  b.down("KeyQ", "q");
  b.down("F12");
  assert.deepEqual(b.log, ["save"], "Q writes a q there");
});

test("keyboard: a held key toggles once and moves again and again", () => {
  const a = desk();
  a.send("keydown", press("Enter"));
  assert.equal(a.send("keydown", { ...press("Enter"), repeat: true }), true);
  a.send("keydown", press("ArrowDown"));
  a.send("keydown", { ...press("ArrowDown"), repeat: true });
  assert.deepEqual(a.log, ["playFrom 1 2", "move down", "scrubRow 0", "move down", "scrubRow 0"]);
});

test("keyboard: on the cue sheet Space chooses the command, and stops first if something plays", () => {
  const a = desk({ view: "cues" });
  a.down("Space", " ");
  assert.deepEqual(a.log, ["cmd"]);
  const b = desk({ view: "cues", playing: true });
  b.down("Space", " ");
  assert.deepEqual(b.log, ["stop 0"]);
});

test("keyboard: in the note column a tracker's key-off, in a column of numbers the digit", () => {
  const it = preset("impulse_tracker");
  const a = desk({ record: true, shortcuts: it });
  a.down("Digit1", "1");
  a.down("Backquote", "`");
  a.down("KeyQ", "q");
  assert.deepEqual(a.log, ["cell note_cut", "cell key_off", "type q"]);
  const b = desk({ record: true, sub: 2, column: "value", shortcuts: it });
  b.down("Digit1", "1");
  b.down("Period", ".");
  assert.deepEqual(b.log, ["type 1", "cell cell_clear"]);
});

test("keyboard: the mix paste goes on to the columns when it is pressed again, and only straight away", () => {
  const a = desk();
  const mix = () => { a.send("keydown", press("ControlLeft", "Control", "C")); a.down("KeyM", "m", "C"); };
  mix();
  a.send("keydown", { ...press("KeyM", "m", "C"), repeat: true }); // held: still the first press
  mix();
  a.down("ArrowDown");
  mix();
  a.send("pointerdown", {});
  mix();
  a.down("KeyP", "p", "C");
  assert.deepEqual(a.log.filter((l) => l.startsWith("paste")), ["paste mix", "paste fill", "paste mix", "paste mix", "paste insert"]);
});

test("keyboard: a right modifier acts as it is let go, and only alone", () => {
  const ft = preset("fasttracker_2");
  const a = desk({ shortcuts: ft });
  a.send("keydown", press("ControlRight", "Control", "C"));
  assert.deepEqual(a.log, [], "not as it goes down");
  a.send("keyup", press("ControlRight", "Control"));
  assert.deepEqual(a.log, ["playFrom 1 0"]);
  for (const between of [["keydown", press("KeyB", "b", "C")], ["pointerdown", {}], ["wheel", {}], ["blur", {}]]) {
    const b = desk({ shortcuts: ft });
    b.send("keydown", press("ControlRight", "Control", "C"));
    b.send(...between);
    b.send("keyup", press("ControlRight", "Control"));
    assert.ok(!b.log.includes("playFrom 1 0"), between[0]);
  }
  // AltGr on Windows: a left Ctrl goes down first
  const c = desk({ shortcuts: ft, view: "pattern" });
  c.send("keydown", press("ControlLeft", "Control", "C"));
  c.send("keydown", press("AltRight", "AltGraph", "CA"));
  c.send("keyup", press("AltRight", "AltGraph"));
  assert.deepEqual(c.log, ["preview"]);
});

test("keyboard: before a song is open only what needs none works", () => {
  const a = desk({ doc: null });
  for (const [code, key, mods] of [["F9"], ["Enter"], ["KeyZ", "z", "C"], ["Comma", ",", "C"], ["Slash", "?", "S"], ["KeyQ", "q"]]) a.down(code, key, mods);
  assert.deepEqual(a.log, ["showTab files", "showTab settings", "help"]);
});

// ── rows pushed and pulled ──

test("a row in and out of a pattern: only what changes is written, and the last row is lost off the end", () => {
  const cells = Array.from({ length: 64 }, (_, r) => {
    const bytes = new Uint8Array(8);
    bytes[2] = r < 4 || r === 63 ? r + 1 : 0;
    return { getByte: (b) => bytes[b] };
  });
  const inst = (writes) => Object.fromEntries(writes.map((w) => [w.row, w.bytes[2]]));
  const down = rowShiftWrites(cells, 7, 1, 1, false);
  assert.ok(down.every((w) => w.pat === 7));
  assert.deepEqual(inst(down), { 1: 0, 2: 2, 3: 3, 4: 4, 63: 0 });
  assert.deepEqual(inst(rowShiftWrites(cells, 7, 1, -1, false)), { 1: 3, 2: 4, 3: 0, 62: 64, 63: 0 });
  assert.deepEqual(inst(rowShiftWrites(cells, 7, 1, 1, false, 2)), { 1: 0, 2: 0, 3: 2, 4: 3, 5: 4, 63: 0 }, "two at once");
  assert.deepEqual(inst(rowShiftWrites(cells, 7, 1, -1, false, 2)), { 1: 4, 2: 0, 3: 0, 61: 64, 62: 0, 63: 0 });
});
