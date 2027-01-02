// The keyboard shortcuts: which key runs which command, and the text they are
// kept in. Pure — no DOM, no storage — so Node tests all of it.
//
//   keyboard.js          runs a command; the one place keys arrive
//   shortcutpresets.js   the sets to start from: Microtone's own and those of other programs
//   shortcutstore.js     where the person's choice is kept
//   shortcutpanel.js     Settings → Shortcuts
//
// Not to be confused with a KEYMAP (keymap.js, the Keymap tab), which is what
// the piano keys play. On screen these are always "shortcuts".
//
// A CHORD is written as it is shown: "Shift+Ctrl+V", "Alt+Left", "`", "Num+",
// its modifiers in the order Shift, Ctrl, Alt. Ctrl stands for ⌘ as well. A
// letter under Ctrl or Alt is the PRINTED one, as in every other program; any
// other key is a PLACE on the keyboard, as the piano's keys are, named as a US
// one prints it. "?" is the exception: the character, wherever it is printed.
// "RightCtrl", "RightAlt" and "RightShift" alone are those keys tapped with
// nothing else (FastTracker II's way to play).
//
// A COMMAND is an entry of COMMANDS. `scope` says where it works, and with it
// which commands can share a chord: two whose places overlap clash, unless one
// of them `yields`, passing the key on when it has nothing to do (Delete clears
// the block if there is one, else the cell).
//
// To add one: an entry here, its case in keyboard.js, its name in the language
// tables ("keys.cmd.<id>"). To write a key's name in a string, "{key:<id>}"
// (i18n.js): a key written out is wrong as soon as somebody changes it.

import { keymapHas, keymapClaimsZRow, ROW_CODES } from "./keymap.js";
import { parseToml, tomlString } from "./toml.js";
import { COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX } from "./edit.js";

// ── keys ──

const KEY_OF_CODE = {
  Space: "Space", Enter: "Enter", Escape: "Esc", Tab: "Tab", Backspace: "Backspace",
  Delete: "Delete", Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Backquote: "`", Comma: ",", Period: ".", Slash: "/",
  ContextMenu: "Menu", CapsLock: "CapsLock", ScrollLock: "ScrollLock", Pause: "Pause", PrintScreen: "PrintScreen",
  NumpadAdd: "Num+", NumpadSubtract: "Num-", NumpadMultiply: "Num*", NumpadDivide: "Num/",
  NumpadDecimal: "Num.", NumpadEnter: "NumEnter",
  ControlRight: "RightCtrl", AltRight: "RightAlt", ShiftRight: "RightShift",
};
for (let i = 0; i < 10; i++) { KEY_OF_CODE[`Digit${i}`] = String(i); KEY_OF_CODE[`Numpad${i}`] = `Num${i}`; }
for (let i = 1; i <= 24; i++) KEY_OF_CODE[`F${i}`] = `F${i}`;
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") KEY_OF_CODE[`Key${c}`] = c;

/** Keys a hand may write by another name, lower case → ours. */
const ALIASES = {
  escape: "Esc", del: "Delete", ins: "Insert", return: "Enter", spacebar: "Space",
  pgup: "PageUp", pgdn: "PageDown", pagedn: "PageDown", apps: "Menu",
};
const KEYS = new Map([["?", "?"]]);
for (const [code, key] of Object.entries(KEY_OF_CODE)) { KEYS.set(key.toLowerCase(), key); KEYS.set(code.toLowerCase(), key); }
for (const [alias, key] of Object.entries(ALIASES)) KEYS.set(alias, key);
/** Keys only some keyboards have keep their code for a name (IntlBackslash, beside the left Shift). */
const OTHER_CODE = /^(?:Intl|Lang|Kana|Convert|NonConvert|Launch|Media|Browser|Audio|Numpad)[A-Za-z0-9]*$/;

const MODIFIERS = ["Shift", "Ctrl", "Alt"];
const MODIFIER_ALIASES = {
  shift: "Shift", ctrl: "Ctrl", control: "Ctrl", cmd: "Ctrl", command: "Ctrl", meta: "Ctrl", alt: "Alt", option: "Alt",
};
/** Modifier keys that are a chord by themselves when tapped. */
export const TAP_KEYS = Object.freeze(["RightCtrl", "RightAlt", "RightShift"]);

/** The keys that type: into a cell, or a note on the piano. */
const TYPING = new Set([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-=;',./",
  ...Array.from({ length: 10 }, (_, i) => `Num${i}`), "Num.", "IntlBackslash"]);

const chordText = (shift, ctrl, alt, key) => (shift ? "Shift+" : "") + (ctrl ? "Ctrl+" : "") + (alt ? "Alt+" : "") + key;

/** {shift, ctrl, alt, key} of a chord written in any order or case, or null. */
export function parseChord(text) {
  let rest = String(text).trim();
  const mods = new Set();
  for (;;) {
    const m = /^([A-Za-z]+)\+(?=.)/.exec(rest);
    const mod = m && MODIFIER_ALIASES[m[1].toLowerCase()];
    if (!mod) break;
    mods.add(mod);
    rest = rest.slice(m[0].length);
  }
  const key = KEYS.get(rest.toLowerCase()) ?? (OTHER_CODE.test(rest) ? rest : null);
  if (key === null) return null;
  return { shift: mods.has("Shift"), ctrl: mods.has("Ctrl"), alt: mods.has("Alt"), key };
}

/** A chord as it is kept, or null where the text is not one. */
export function normaliseChord(text) {
  const c = parseChord(text);
  return c && chordText(c.shift, c.ctrl, c.alt, c.key);
}

/** "typing": the chord is a character: a cell or the piano may want it first. */
export function chordTypes(chord) {
  const c = parseChord(chord);
  return !!c && !c.ctrl && !c.alt && TYPING.has(c.key);
}

const SHOWN = { Up: "↑", Down: "↓", Left: "←", Right: "→" };
/** A chord for the screen: the arrows as arrows. */
export function showChord(chord) {
  return chord.replace(/(?<=^|\+)(Up|Down|Left|Right)$/, (k) => SHOWN[k]);
}

/** Chords a browser keeps for itself, whatever a page does: new and closed
 *  tabs and windows, and the walk through the tabs. */
const BROWSERS_OWN = new Set(["Ctrl+N", "Ctrl+T", "Ctrl+W", "Shift+Ctrl+N", "Shift+Ctrl+T", "Shift+Ctrl+W", "Ctrl+Q",
  "Shift+Ctrl+Q", "Ctrl+Tab", "Shift+Ctrl+Tab", "Ctrl+PageUp", "Ctrl+PageDown", "Ctrl+F4", "Alt+F4"]);
export const browserKeeps = (chord) => BROWSERS_OWN.has(chord);

/** The key of an event, or null. `held`: with Ctrl or Alt down, so a letter is the printed one. */
function keyOfEvent(e, held) {
  if (held && /^[a-z]$/i.test(e.key ?? "")) return e.key.toUpperCase();
  const code = e.code ?? "";
  return KEY_OF_CODE[code] ?? (OTHER_CODE.test(code) ? code : null);
}

/** What an event's keys say: {shift, ctrl, alt, key}, or null for a key with
 *  no name — and for a character typed with AltGr, which Windows reports as
 *  Ctrl+Alt: that is writing, not a chord. */
function readEvent(e) {
  if (e.getModifierState?.("AltGraph") && (e.key ?? "").length === 1) return null;
  const ctrl = !!(e.ctrlKey || e.metaKey), alt = !!e.altKey;
  const key = keyOfEvent(e, ctrl || alt);
  return key === null ? null : { shift: !!e.shiftKey, ctrl, alt, key };
}

/** The chord an event is, as the settings write it down ("?" by its character), or null. */
export function chordOfEvent(e) {
  const r = readEvent(e);
  if (!r || TAP_KEYS.includes(r.key)) return null;
  if (e.key === "?" && !r.ctrl && !r.alt) return "?";
  return chordText(r.shift, r.ctrl, r.alt, r.key);
}

/** The tapped modifier a code is ("RightCtrl"), or null. */
export function tapKeyOf(code) {
  const key = KEY_OF_CODE[code];
  return TAP_KEYS.includes(key) ? key : null;
}

// ── commands ──

/** Where a scope works. T Timeline, P Patterns, C Cues, I Instruments, O any other view. */
const PLACES = {
  app: "TPCIO", clip: "TPCI", grid: "TPC", cell: "TPC", notes: "TP", note: "TP", timeline: "T", pattern: "P", cues: "C",
};
/** Which of two commands on one chord is asked first: the narrower. */
const RANK = { note: 0, cell: 1, timeline: 2, pattern: 2, cues: 2, notes: 3, grid: 4, clip: 5, app: 6 };

/** The groups, in the order Settings lists them. `folded` ones start shut. */
export const GROUPS = Object.freeze([
  { id: "play" }, { id: "views" }, { id: "song" }, { id: "move" }, { id: "select" }, { id: "note" }, { id: "edit" },
  { id: "tools" }, { id: "lanes" }, { id: "piano" },
  { id: "octaves", folded: true }, { id: "steps", folded: true }, { id: "golane", folded: true },
]);

const list = [];
const add = (group, scope, entries) => {
  for (const [id, keys = "", flags = {}] of entries) {
    list.push(Object.freeze({ id, group, scope, keys: Object.freeze(keys ? keys.split(" ") : []), ...flags }));
  }
};
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const ONCE = { once: true };    // a held key runs it once, not again and again
const MOVE = { move: true };    // takes the cursor somewhere: extends the block with the selecting key down
const TAB = { once: true, noDoc: true, tab: true };

add("play", "app", [
  ["stop_or_record", "Space", ONCE],
  ["play_row", "Enter", ONCE], ["play_cue", "Ctrl+Enter", ONCE], ["play_start", "Shift+Enter", ONCE],
  ["replay_row", "", ONCE], ["replay_cue", "", ONCE], ["replay_start", "", ONCE], ["begin", "", ONCE],
  ["stop", "", ONCE], ["record", "", ONCE], ["follow", "", ONCE], ["scrub", "Ctrl+`", ONCE],
]);
add("play", "pattern", [["preview_pattern", "", ONCE]]);
add("play", "notes", [["play_line", "Alt+Enter"]]); // (held, it goes on down the rows)

add("views", "app", [
  ["tab_timeline", "F1", TAB], ["tab_cues", "F2", TAB], ["tab_pattern", "F3", TAB], ["tab_samples", "F4", TAB],
  ["tab_instruments", "F5", TAB], ["tab_mastering", "F6", TAB], ["tab_project", "F7", TAB], ["tab_files", "F9", TAB],
  ["tab_articulations", "Shift+F5", TAB], ["tab_calculator", "Shift+F6", TAB], ["tab_motif", "Shift+F7", TAB],
  ["tab_keymap", "Shift+F9", TAB], ["tab_settings", "Ctrl+,", TAB],
  ["split", "F8", ONCE], ["split_next", "Shift+F8", ONCE], ["split_half", "Shift+Ctrl+F8", ONCE],
  ["help", "?", { once: true, noDoc: true }],
]);

add("song", "app", [
  ["save", "Ctrl+S", { once: true, always: true }], ["save_as", "", ONCE], ["open", "", { once: true, noDoc: true }], ["undo", "Ctrl+Z"], ["redo", "Ctrl+Y Shift+Ctrl+Z"],
  ["goto", "Ctrl+G", ONCE], ["set_marker", "Ctrl+B", ONCE], ["goto_marker", "Ctrl+J"],
]);
add("song", "grid", [["find", "Ctrl+F", ONCE]]);

add("move", "grid", [
  ["up", "Up", MOVE], ["down", "Down", MOVE], ["left", "Left", MOVE], ["right", "Right", MOVE],
  ["page_up", "PageUp", MOVE], ["page_down", "PageDown", MOVE],
]);
add("move", "notes", [
  ["prev_lane", "Shift+Tab"], ["next_lane", "Tab"],
]);
add("move", "grid", [
  ["lane_left", "Shift+Ctrl+Left", MOVE], ["lane_right", "Shift+Ctrl+Right", MOVE],
  ["lanes_left", "Shift+Ctrl+Alt+Left", MOVE], ["lanes_right", "Shift+Ctrl+Alt+Right", MOVE],
  ["lane_first", "", MOVE], ["lane_last", "", MOVE],
]);
add("move", "notes", [
  ["beat_up", "Shift+Ctrl+Up", MOVE], ["beat_down", "Shift+Ctrl+Down", MOVE],
  ["cue_up", "Shift+Ctrl+Alt+Up", MOVE], ["cue_down", "Shift+Ctrl+Alt+Down", MOVE],
  ["cue_first", "", MOVE], ["cue_last", "", MOVE],
]);
add("move", "grid", [["song_first", "Home", MOVE], ["song_last", "End", MOVE]]);
add("move", "notes", [
  ["home_steps", "", MOVE], ["end_steps", "", MOVE], ["step_back", "", MOVE],
  ...range(4, (i) => [`quarter_${i + 1}`, "", { ...MOVE, n: i + 1, name: "quarter_n" }]),
]);

add("select", "grid", [
  ["select_mode", "`", ONCE], ["select_begin", "", ONCE], ["select_end", "", ONCE],
  ["select_clear", "Esc", { once: true, yields: true }], ["select_column", "Ctrl+A"],
]);
add("select", "notes", [["select_cue", "", ONCE], ["select_cue_all", "", ONCE]]);
add("select", "cues", [["widen_left", "Ctrl+Left"], ["widen_right", "Ctrl+Right"]]);
add("select", "clip", [["copy", "Ctrl+C"]]);
add("select", "grid", [["cut", "Ctrl+X"]]);
add("select", "clip", [["paste", "Ctrl+V"]]);
add("select", "grid", [
  ["paste_porous", "Shift+Ctrl+V"], ["paste_insert", "Ctrl+P", ONCE], ["paste_mix", "Ctrl+M", ONCE], ["paste_fill"],
  ["duplicate", "Ctrl+D", ONCE],
  ["select_delete", "Delete Backspace", { yields: true }],
  ["menu", "\\ Menu Shift+F10", ONCE],
]);

// Shift as well, because a piano layout with the bottom row in it has the letter alone.
add("note", "note", [
  ["key_off", "Z Shift+Z"], ["note_cut", "X Shift+X"], ["note_fade", "C Shift+C"], ["fast_fade", "V Shift+V"],
  ["interrupt", "B Shift+B"], ["quote_1", "'"], ["quote_2", "Shift+'"],
]);

add("edit", "cell", [["cell_clear", "Delete Backspace ."]]);
add("edit", "notes", [
  ["cell_wipe"],
  ["nudge_right", "Ctrl+Right"], ["nudge_left", "Ctrl+Left"], ["nudge_up", "Ctrl+Up"], ["nudge_down", "Ctrl+Down"],
  ["note_up"], ["note_down"], ["note_up_period"], ["note_down_period"],
  ["row_insert"], ["row_delete"], ["row_delete_prev"], ["rows_insert"], ["rows_delete"], ["rows_delete_prev"],
  ["take_instrument", "", ONCE], ["set_instrument", "", ONCE],
]);
add("edit", "cues", [["cue_command", "Space", { once: true, yields: true }]]);

// (the block tools of the right-click menu: gridmenu.js, blocktools.js. One with
// a `col` works on that column, whichever the block or the cursor is in.)
add("tools", "notes", [
  ["tool_transpose", "", { once: true, tool: "transpose", col: COL_NOTE }], ["tool_instrument", "", { once: true, tool: "instrument", col: COL_INST }],
  ["tool_volume", "", { once: true, tool: "volume", col: COL_VOL }], ["tool_pan", "", { once: true, tool: "pan", col: COL_PAN }],
  ["tool_interpolate", "", { once: true, tool: "interpolate" }],
  ["tool_slide_volume", "", { once: true, tool: "interpolate", col: COL_VOL }],
  ["tool_slide_effect", "", { once: true, tool: "interpolate", col: COL_FX }], ["tool_fill", "", { once: true, tool: "fxFill" }],
  ["tool_arpeggio", "", { once: true, tool: "arpeggio" }], ["tool_find", "", { once: true, tool: "findchange" }],
  ["tool_sample", "", { once: true, tool: "toSample" }],
]);

// `nav`: never while recording, where a bare M or N is a piano key.
add("lanes", "timeline", [
  ["mute", "M Shift+M", { once: true, nav: true }], ["solo", "N Shift+N", { once: true, nav: true }],
]);
add("lanes", "app", [["unmute_all", "", ONCE]]);

add("piano", "app", [
  ["inst_prev", "Alt+Left"], ["inst_next", "Alt+Right"], ["octave_up", "Alt+Up"], ["octave_down", "Alt+Down"],
  ["transpose_up", "Shift+Alt+Right"], ["transpose_down", "Shift+Alt+Left"],
  ["layout_prev", "Shift+Alt+Up"], ["layout_next", "Shift+Alt+Down"], ["step_down", "["], ["step_up", "]"],
]);
add("octaves", "app", range(10, (i) => [`octave_${i}`, "", { once: true, n: i, name: "octave_n" }]));
add("steps", "app", range(10, (i) => [`step_${i}`, "", { once: true, n: i, name: "step_n" }]));
add("golane", "grid", range(16, (i) => [`go_lane_${i + 1}`, "", { once: true, n: i + 1, name: "go_lane_n" }]));

/** Every command: {id, group, scope, keys (Microtone's own), once?, move?, yields?, noDoc?, …}. */
export const COMMANDS = Object.freeze(list);
const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));
/** Commands whose name in a file was another once → what it is now. */
const RENAMED = new Map([["tab_effectors", "tab_articulations"]]);
/** A command by its id, or undefined. */
export const commandOf = (id) => BY_ID.get(id);

/** Would one chord on both of these leave one of them without it? */
export function clash(a, b) {
  if (a.id === b.id || a.yields || b.yields) return false;
  return [...PLACES[a.scope]].some((p) => PLACES[b.scope].includes(p));
}

// ── a set of shortcuts ──

/** What may be held to select with the movement keys. */
export const SELECT_KEYS = Object.freeze(["Shift", "Alt"]);
/** …and which of them a preset was written for. */
const selectOf = (preset) => preset.select ?? "Shift";

/**
 * A chord where the other key selects. Shift or Alt with an arrow is what
 * selecting wants for itself, so the two change places there: Alt+Up, the
 * octave, is Shift+Up once Alt selects. Both together (Shift+Alt+Up), and
 * either with any other key (Shift+Z, Alt+Enter), stay what they are. It is
 * its own way back, and no two chords become one.
 */
const swapSelecting = (chord) => chord.replace(/^(Shift|Alt)(?=\+(?:Up|Down|Left|Right)$)/, (k) => (k === "Alt" ? "Shift" : "Alt"));
const swapAll = (keys) => new Map([...keys].map(([id, chords]) => [id, chords.map(swapSelecting)]));

/**
 * A preset's keys, whole: Microtone's own, with the preset's in place of them.
 * A chord the preset has given a job is taken from the command that had it, so
 * what the tracker has no key for keeps Microtone's, where that is still free.
 */
function resolvePreset(preset) {
  const keys = new Map(COMMANDS.map((c) => [c.id, [...c.keys]]));
  const own = Object.entries(preset.keys ?? {}).map(([id, text]) => [BY_ID.get(id), text ? text.split(" ") : []]);
  for (const [cmd, chords] of own) {
    for (const other of COMMANDS) {
      if ((preset.keys ?? {})[other.id] !== undefined || !clash(cmd, other)) continue;
      keys.set(other.id, keys.get(other.id).filter((c) => !chords.includes(c)));
    }
  }
  for (const [cmd, chords] of own) keys.set(cmd.id, chords);
  return keys;
}
const resolved = new WeakMap();
/** …with `select` held to select. */
const presetKeys = (preset, select) => {
  let by = resolved.get(preset);
  if (!by) resolved.set(preset, by = { [selectOf(preset)]: resolvePreset(preset) });
  return by[select] ??= swapAll(by[selectOf(preset)]);
};

/**
 * The shortcuts in force: a preset and what the person changed of it. Never
 * changed in place: every `with…` answers a new one.
 */
export class Shortcuts {
  /** `preset`: {id, name, select?, keys}. `changes`: Map id → chords, only what
   *  differs, as the keys are with `select`. `select`: the person's own
   *  selecting key, or null for the preset's. `unknown`: entries of a newer
   *  version's file, kept as they were. */
  constructor(preset, changes = new Map(), select = null, unknown = {}) {
    this.preset = preset;
    this.ownSelect = select !== null && select !== selectOf(preset) ? select : null;
    this._base = presetKeys(preset, this.select);
    this.changes = new Map([...changes].filter(([id, chords]) => BY_ID.has(id) && chords.join(" ") !== this._base.get(id).join(" ")));
    this.unknown = unknown;
    this._index = null;
  }

  /** The key that, held, makes the movement keys select. */
  get select() { return this.ownSelect ?? selectOf(this.preset); }
  /** Has the person changed anything of the preset? */
  get changed() { return this.changes.size > 0 || this.ownSelect !== null; }

  /** The chords of a command, as a list. */
  keysOf(id) { return this.changes.get(id) ?? this.presetKeysOf(id); }
  /** …as the preset has them, with this selecting key. */
  presetKeysOf(id) { return this._base.get(id) ?? []; }
  /** …for the screen: the first, or all with `all`; "" where there is none. */
  label(id, all = false) {
    const keys = this.keysOf(id).map(showChord);
    return all ? keys.join(" · ") : keys[0] ?? "";
  }

  _with(changes) { return new Shortcuts(this.preset, changes, this.ownSelect, this.unknown); }

  /** `id` with exactly `chords`. */
  withKeys(id, chords) { return this._with(new Map(this.changes).set(id, [...new Set(chords)])); }
  /** `id` as the preset has it. What others hold is theirs still (see takenBy). */
  withoutChange(id) { const m = new Map(this.changes); m.delete(id); return this._with(m); }
  /** `key` held to select: the arrows' shortcuts make room, the person's own too. */
  withSelect(key) {
    return key === this.select ? this : new Shortcuts(this.preset, swapAll(this.changes), key, this.unknown);
  }

  /** The commands that would lose `chord` if `id` took it. */
  takenBy(chord, id) {
    const cmd = BY_ID.get(id);
    return COMMANDS.filter((c) => clash(cmd, c) && this.keysOf(c.id).includes(chord));
  }

  /** `chord` given to `id`, in place of `old` or beside what it has, and taken
   *  from whatever it clashes with. */
  withChord(id, chord, old = null) {
    let next = this;
    for (const c of this.takenBy(chord, id)) next = next.withKeys(c.id, next.keysOf(c.id).filter((k) => k !== chord));
    const now = next.keysOf(id);
    return next.withKeys(id, old !== null && now.includes(old) ? now.map((k) => (k === old ? chord : k)) : [...now, chord]);
  }
  withoutChord(id, chord) { return this.withKeys(id, this.keysOf(id).filter((k) => k !== chord)); }

  _commandsAt(chord) {
    if (!this._index) {
      this._index = new Map();
      for (const c of COMMANDS) for (const k of this.keysOf(c.id)) {
        if (!this._index.has(k)) this._index.set(k, []);
        this._index.get(k).push(c);
      }
      for (const at of this._index.values()) at.sort((a, b) => (b.yields ? 1 : 0) - (a.yields ? 1 : 0) || RANK[a.scope] - RANK[b.scope]);
    }
    return this._index.get(chord) ?? [];
  }

  /**
   * The commands a key press asks for, first choice first: [{cmd, chord, extend}].
   * The chord itself; else a movement key with the selecting key held
   * (`extend`); else, for a key that types nothing, the same without Shift, so
   * that a Shift still down does not stop Space or F1.
   */
  match(e) {
    const r = readEvent(e);
    if (!r || TAP_KEYS.includes(r.key)) return [];
    const at = (chord, extend = false, only = () => true) =>
      this._commandsAt(chord).filter(only).map((cmd) => ({ cmd, chord, extend }));
    const plain = !r.ctrl && !r.alt;
    const out = e.key === "?" && plain ? at("?") : [];
    out.push(...at(chordText(r.shift, r.ctrl, r.alt, r.key)));
    if (out.length) return out;
    const sel = this.select;
    if (sel === "Shift" ? r.shift : r.alt) {
      out.push(...at(chordText(r.shift && sel !== "Shift", r.ctrl, r.alt && sel !== "Alt", r.key), true, (c) => c.move));
      if (out.length) return out;
    }
    return r.shift && !TYPING.has(r.key) && r.key.length > 1 ? at(chordText(false, r.ctrl, r.alt, r.key)) : [];
  }

  /** …and a tapped modifier's. */
  matchTap(key) { return this._commandsAt(key).map((cmd) => ({ cmd, chord: key, extend: false })); }
}

/** Does the piano layout play this key by itself? Where it has the bottom row
 *  at all it has all of it, the keys with no note included. */
export function pianoTakes(keymap, code) {
  return keymapHas(keymap, code) || (ROW_CODES.Z.includes(code) && keymapClaimsZRow(keymap));
}

/** What the cells' columns of numbers, letters and signs read (edit.js). */
const CELL_READS = /^[0-9a-z:!#$%@^/<>+=-]$/i;

/**
 * Does the key type here, before it can command? A chord without Ctrl or Alt
 * on a key that types is the cell's while recording, and the piano's wherever
 * the layout plays it; Shift with it is free on the note column, which has no
 * use for it. `where`: {view, column, piano, keymap}: `column` is what a typed
 * key goes into ("note", "value", or null where nothing typed lands: not
 * recording), `piano` whether the piano plays in this view.
 */
export function typesFirst({ cmd, chord }, e, { column, piano, keymap }) {
  if (!chordTypes(chord)) return false;
  const c = parseChord(chord);
  const plays = piano && !c.shift && pianoTakes(keymap, e.code);
  if (column === null) return plays;
  if (column === "value") return cmd.scope !== "cell" || CELL_READS.test(e.key ?? "");
  return plays || cmd.nav === true;
}

// ── the file ──
//
// TOML, in the subset toml.js reads: on the desktop ~/Microtone/shortcuts.toml,
// in a browser the same text in its storage, and what Export… writes. It names
// a preset and holds what differs from it. Every other command is there too, as
// a comment, so the file can be edited by hand without a list beside it.

const FORMAT = 1;

/** `s` as the file's text. `nameOf(cmd)` is a command's name for its comment. */
export function serialiseShortcuts(s, { nameOf = null, groupOf = null } = {}) {
  const out = [
    "# Microtone's keyboard shortcuts, as Settings -> Shortcuts has them.",
    "# The app reads this file when it starts and writes it whole when a shortcut",
    "# changes: edit it while Microtone is closed.",
    "#",
    "# A command may have several keys, with a space between them, or none (\"\").",
    "# The lines with a # in front are as the preset has them: take the # away",
    "# and change the keys.",
    "#",
    "# select_with is the key held to select, Shift or Alt. With the one that is not",
    "# the preset's, Shift and Alt change places in the preset's shortcuts of one of",
    "# them and an arrow. Your own lines, without the #, are taken as they stand.",
    "",
    `format = ${FORMAT}`,
    `preset = ${tomlString(s.preset.id)}`,
    `${s.ownSelect === null ? "# " : ""}select_with = ${tomlString(s.select)}`,
    "",
    "[keys]",
  ];
  for (const g of GROUPS) {
    out.push("", `# ${groupOf ? groupOf(g) : g.id}`);
    for (const c of COMMANDS) {
      if (c.group !== g.id) continue;
      const line = `${s.changes.has(c.id) ? "" : "# "}${c.id} = ${tomlString(s.keysOf(c.id).join(" "))}`;
      out.push(nameOf ? `${line.padEnd(44)} # ${nameOf(c)}` : line);
    }
  }
  const extra = Object.entries(s.unknown);
  if (extra.length) {
    out.push("", "# from another version of Microtone");
    for (const [k, v] of extra) out.push(`${/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlString(k)} = ${tomlString(v)}`);
  }
  return out.join("\n") + "\n";
}

/**
 * The text read back: {shortcuts, skipped}, `skipped` listing what in it is no
 * key. Throws where the text is not a shortcuts file at all. `presets` is the
 * list; an unknown preset is the first.
 */
export function parseShortcuts(text, presets) {
  const data = parseToml(text);
  const top = data[""] ?? {};
  if (typeof top.preset !== "string" && !data.keys) throw new Error("no shortcuts in it");
  const preset = presets.find((p) => p.id === top.preset) ?? presets[0];
  const changes = new Map(), unknown = {}, skipped = [];
  for (const [name, value] of Object.entries(data.keys ?? {})) {
    const id = RENAMED.get(name) ?? name;
    if (typeof value !== "string") { skipped.push(id); continue; }
    if (!BY_ID.has(id)) { unknown[id] = value; continue; }
    const chords = [];
    for (const word of value.split(/\s+/).filter(Boolean)) {
      const c = normaliseChord(word);
      if (c) chords.push(c); else skipped.push(`${id}: ${word}`);
    }
    changes.set(id, [...new Set(chords)]);
  }
  const select = SELECT_KEYS.find((k) => k.toLowerCase() === String(top.select_with ?? "").toLowerCase()) ?? null;
  return { shortcuts: new Shortcuts(preset, changes, select, unknown), skipped };
}
