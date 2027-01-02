// The sets of keyboard shortcuts to start from: Microtone's own, and those of
// five trackers and three audio workstations. One of theirs lists only what the
// program has a key for AND Microtone can do; every other command keeps
// Microtone's key, where the program has not given that key a job here
// (shortcuts.js resolvePreset). So a key that did something this app has no
// command for is simply left out.
//
// Where each was taken from, all of it under tsvm reference_materials/:
//
//   Impulse Tracker   its source: IT_OBJ1.ASM GlobalKeyList (every screen) and
//                     IT_PE.ASM PEFunctions (the pattern editor); SUMMARY.TXT
//                     says what each does.
//   FastTracker II    Triton's manual, FT2.DOC chapter 5, and FT2.EXE 2.09 run:
//                     the manual has Shift+Left and Shift+Right the wrong way
//                     round (Right goes forward), and F1 is octave 0 (F4, Z: C-3).
//   OpenMPT           mptrack/DefaultKeyBindings.h, DefaultKeybindings
//   MilkyTracker      TrackerKeyboard.cpp, TrackerShortCuts.cpp and
//                     PatternEditorControlKeyboard.cpp, its own edit mode (the
//                     other one is FastTracker II's); docs/MilkyTracker.html
//   Renoise           its User Manual (3.5), "List of Important Shortcuts",
//                     "Navigating & Selecting", "Sequencer Shortcuts in the
//                     Pattern Editor"; and its forum, where one of its team
//                     says that Space starts the pattern over and Return plays
//                     the line alone (t/75459), and its users that Shift+Space
//                     plays from the cursor (t/42203, t/43150). The full list is
//                     in the program alone, which has not been run.
//   Cubase            Cubase Pro 13.0.30 Operation Manual, pp. 1363-1376, and
//                     for what they do pp. 244-262 and its MIDI editors chapter
//   Logic Pro         Apple's Logic Pro User Guide for Mac (13.0): Key commands
//                     for Global Commands, Various Windows, Main Window Tracks
//                     and Various Editors, the U.S. preset
//   Studio One        PreSonus's Studio One 6 Key Command Sheet (2022; the one
//                     for version 5 is no longer served, and 7's is the same in
//                     everything used here), and its manual for Alt+D
//
// THE WORKSTATIONS. Time runs to the right there and down here, so what moves
// the cursor is Microtone's own. Their single letters are notes and digits of a
// cell here: M, S, R and F are also on Shift and the letter, where the program
// has nothing else Microtone could do. A Mac's Control and Command are one key
// here (Ctrl), so what Logic Pro has on Control is left out where Command has
// that letter. Duplicate (Cubase, Ctrl+D) and Repeat (Logic Pro, ⌘R) put a
// copy of what is selected straight after it, and leave what was there under
// it; a cell holds one thing, so here that is pushed down, as Studio One's
// Alt+D does. Its plain D is left out.
//
// A key is not taken at its label: what it DOES is read there, and one that does
// something else here is left out, above all where it would write over music.
// (Impulse Tracker's Alt+P pushes the rows down before it pastes; its Alt+M
// fills what is empty and keeps the rest, where a porous paste does the reverse.)
//
// Left out on purpose besides: Alt+F4, FastTracker II's and Renoise's Copy, and
// Ctrl+W, Impulse Tracker's Save, which close the window or the browser's tab
// before the app hears of them; OpenMPT's Ctrl+Alt+F10, which leaves the desktop on Linux.
//
// A tab or split key a tracker needs for something else is on the same F key
// with Shift and Ctrl. The piano keys are the Keymap tab's, whatever is chosen
// here: its default layout is the one all five have.

/** Microtone's tabs by their F keys, where the plain F keys are taken. */
const TABS = {
  tab_timeline: "Shift+Ctrl+F1", tab_cues: "Shift+Ctrl+F2", tab_pattern: "Shift+Ctrl+F3", tab_samples: "Shift+Ctrl+F4",
  tab_instruments: "Shift+Ctrl+F5", tab_mastering: "Shift+Ctrl+F6", tab_project: "Shift+Ctrl+F7", tab_files: "Shift+Ctrl+F9",
};
const SPLIT = { split: "Shift+Ctrl+F8", split_half: "" };

const fKeys = (n, id, from = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${id}_${i + from}`, `F${i + 1}`]));
const quarters = { quarter_1: "F9", quarter_2: "F10", quarter_3: "F11", quarter_4: "F12" };

/** {id, name, select?, cells?, daw?, keys}: `keys` is command → its chords, a space
 *  between them; `select` the key held to select, Shift where it is not said;
 *  `cells` that the keys select whole cells, not the column the cursor is in;
 *  `daw` a workstation's. */
export const PRESETS = Object.freeze([
  { id: "microtone", name: "Microtone Default", keys: {} },
  {
    id: "impulse_tracker",
    name: "Impulse Tracker",
    cells: true, // its blocks are lanes by rows (BlockLeft … BlockBottom), never a column of them
    keys: {
      // every screen
      help: "F1 ?",
      tab_timeline: "F2", tab_samples: "F3", tab_instruments: "F4",
      begin: "F5", replay_start: "Ctrl+F5", replay_cue: "F6", replay_row: "F7 Ctrl+F6", stop: "F8",
      // F10 is the save SCREEN: a name is typed there. Ctrl+S writes (D_SaveSong).
      tab_files: "F9 Ctrl+L Ctrl+R", save_as: "F10", tab_cues: "F11", tab_project: "F12",
      tab_pattern: TABS.tab_pattern, tab_mastering: TABS.tab_mastering, ...SPLIT,
      octave_up: "Num* Alt+Up", octave_down: "Num/ Alt+Down",
      // the pattern editor
      home_steps: "Home", end_steps: "End", cue_first: "Ctrl+PageUp", cue_last: "Ctrl+PageDown",
      lane_left: "Alt+Left Shift+Ctrl+Left", lane_right: "Alt+Right Shift+Ctrl+Right",
      cue_up: "Num- Ctrl+Num- Shift+Ctrl+Alt+Up", cue_down: "Num+ Ctrl+Num+ Shift+Ctrl+Alt+Down",
      step_back: "Backspace", cell_clear: ".",
      row_insert: "Insert", row_delete: "Delete", rows_insert: "Alt+Insert", rows_delete: "Alt+Delete",
      inst_prev: "Ctrl+Up Shift+,", inst_next: "Ctrl+Down Shift+.",
      take_instrument: "Enter",
      ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`step_${i}`, `Alt+${i}`])),
      key_off: "` Shift+`", note_cut: "1",
      follow: "ScrollLock",
      mute: "Alt+F9 \\ M Shift+M", solo: "Alt+F10 N Shift+N", unmute_all: "Alt+\\",
      // blocks
      undo: "Ctrl+Backspace Ctrl+Z",
      select_begin: "Alt+B", select_end: "Alt+E", select_clear: "Alt+U Esc", select_cue: "Alt+L",
      copy: "Alt+C Ctrl+C", cut: "Alt+Z Ctrl+X", paste: "Alt+O Ctrl+V",
      paste_insert: "Alt+P Ctrl+P", paste_mix: "Alt+M Ctrl+M", play_line: "8",
      note_up: "Alt+Q", note_down: "Alt+A", set_instrument: "Alt+S",
      tool_volume: "Alt+J", tool_slide_volume: "Alt+K", tool_slide_effect: "Alt+X",
    },
  },
  {
    id: "fasttracker_2",
    name: "FastTracker II",
    select: "Alt", // "Alt+Cursor  Mark block."
    keys: {
      ...fKeys(7, "octave"), ...quarters,
      octave_up: "Num*", octave_down: "Num/",
      replay_cue: "RightCtrl RightAlt", preview_pattern: "RightAlt",
      tab_timeline: "Ctrl+X", tab_pattern: "Ctrl+P", tab_samples: "Ctrl+S", tab_instruments: "Ctrl+I",
      tab_files: "Ctrl+D", tab_settings: "Ctrl+C Ctrl+,", help: "Ctrl+H ?", tool_transpose: "Ctrl+T",
      tab_cues: TABS.tab_cues, tab_mastering: TABS.tab_mastering, tab_project: TABS.tab_project,
      save: "Shift+Ctrl+S",
      cue_first: "Home", cue_last: "End", song_first: "Ctrl+Home", song_last: "Ctrl+End",
      cue_up: "Shift+Left Shift+Ctrl+Alt+Up", cue_down: "Shift+Right Shift+Ctrl+Alt+Down",
      inst_prev: "Shift+Up", inst_next: "Shift+Down",
      ...Object.fromEntries([..."QWERTYUIASDFGHJK"].map((k, i) => [`go_lane_${i + 1}`, `Alt+${k}`])),
      step_up: "` ]", step_down: "Shift+` [",
      key_off: "CapsLock",
      cell_clear: "Delete .", cell_wipe: "Shift+Delete",
      row_insert: "Insert", rows_insert: "Shift+Insert", row_delete_prev: "Backspace", rows_delete_prev: "Shift+Backspace",
      cut: "Alt+F3 Shift+Ctrl+X", copy: "Shift+Ctrl+C", paste: "Alt+F5 Ctrl+V",
      note_down: "Alt+F1", note_up: "Alt+F2",
    },
  },
  {
    id: "openmpt",
    name: "OpenMPT",
    keys: {
      help: "F1 ?", play_line: "Ctrl+Enter",
      play_row: "F5", replay_start: "F6", replay_row: "Ctrl+F6 Ctrl+F7", replay_cue: "F7", preview_pattern: "F7",
      stop: "Esc F8", record: "Ctrl+Space",
      tab_project: "Alt+G", tab_timeline: "Alt+P", tab_samples: "Alt+S F4", tab_instruments: "Alt+N",
      tab_settings: "Ctrl+F1 Ctrl+,", open: "Ctrl+O", save_as: "Shift+Ctrl+S", tab_mastering: TABS.tab_mastering, ...SPLIT,
      paste: "Ctrl+V Shift+Insert", paste_fill: "Shift+Ctrl+V", paste_insert: "Ctrl+Alt+V Ctrl+P", goto_marker: "Shift+Ctrl+B",
      duplicate: "", // Ctrl+D is Duplicate Pattern there
      select_cue: "Ctrl+L", take_instrument: "Enter", set_instrument: "Ctrl+I",
      note_up: "Ctrl+Q", note_down: "Ctrl+A", note_up_period: "Shift+Ctrl+Q", note_down_period: "Shift+Ctrl+A",
      nudge_right: "Ctrl+= Ctrl+Num+", nudge_left: "Ctrl+- Ctrl+Num-",
      nudge_up: "Shift+Ctrl+= Shift+Ctrl+Num+", nudge_down: "Shift+Ctrl+- Shift+Ctrl+Num-",
      tool_transpose: "Ctrl+T", tool_volume: "Ctrl+M", tool_slide_volume: "Ctrl+J", tool_slide_effect: "Ctrl+K",
      inst_prev: "Ctrl+Up Ctrl+Num/", inst_next: "Ctrl+Down Ctrl+Num*", octave_up: "Num* Alt+Up", octave_down: "Num/ Alt+Down",
      cue_up: "Ctrl+Left Num- Shift+Ctrl+Alt+Up", cue_down: "Ctrl+Right Num+ Shift+Ctrl+Alt+Down",
      beat_up: "Alt+PageUp Shift+Ctrl+Up", beat_down: "Alt+PageDown Shift+Ctrl+Down",
      lane_first: "Home", lane_last: "End", cue_first: "Ctrl+Home", cue_last: "Ctrl+End",
      cell_clear: "Delete Shift+.", cell_wipe: "Ctrl+Delete",
      row_delete: "Backspace", rows_delete: "Ctrl+Backspace", row_insert: "Insert", rows_insert: "Ctrl+Insert",
      key_off: "=", note_fade: "Shift+= C Shift+C", note_cut: "`",
      ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`octave_${i}`, `Num${i}`])),
      mute: "F10 M Shift+M", solo: "Ctrl+F10 N Shift+N",
      follow: "F11 ScrollLock",
    },
  },
  {
    id: "milkytracker",
    name: "MilkyTracker",
    keys: {
      ...fKeys(8, "octave"), ...quarters,
      octave_up: "Num*", octave_down: "Num/",
      record: "Space", replay_cue: "Enter Ctrl+Enter", replay_row: "Shift+Enter", stop: "Esc", play_line: "Shift+Space",
      follow: "Ctrl+F", find: "Shift+Ctrl+F",
      tab_timeline: "Ctrl+Alt+X", tab_samples: "Ctrl+Alt+S", tab_instruments: "Ctrl+Alt+I",
      tab_files: "Ctrl+Alt+D", open: "Ctrl+O", save_as: "Shift+Ctrl+S", select_cue_all: "Ctrl+A", tab_settings: "Ctrl+Alt+C Ctrl+,", tool_transpose: "Ctrl+Alt+T",
      tab_cues: TABS.tab_cues, tab_pattern: TABS.tab_pattern, tab_mastering: TABS.tab_mastering, tab_project: TABS.tab_project,
      ...SPLIT,
      prev_lane: "Ctrl+Tab Shift+Tab", lane_left: "Ctrl+Left", lane_right: "Ctrl+Right",
      cue_first: "Home", cue_last: "End", song_first: "Ctrl+Home", song_last: "Ctrl+End",
      cue_up: "Alt+Up", cue_down: "Alt+Down", inst_prev: "Ctrl+Up", inst_next: "Ctrl+Down",
      cell_clear: "Delete .", cell_wipe: "Shift+Delete",
      row_insert: "Insert Alt+Backspace", rows_insert: "Shift+Insert Shift+Alt+Backspace",
      row_delete_prev: "Backspace", rows_delete_prev: "Shift+Backspace",
      key_off: "1 ` IntlBackslash",
      step_up: "Ctrl+= Ctrl+Num+ Shift+J ]", step_down: "Ctrl+- Ctrl+Num- Shift+H [",
      tool_interpolate: "Ctrl+I",
      note_down: "Alt+F1", note_up: "Alt+F2",
      mute: "Shift+M Ctrl+M M", unmute_all: "Shift+U",
    },
  },
  {
    id: "renoise",
    name: "Renoise",
    cells: true, // (Alt as well takes a single sub-column there)
    keys: {
      // Space and the right Ctrl play the pattern from its top; Shift+Space from the cursor
      play_cue: "Space", replay_cue: "RightCtrl RightAlt Shift+Ctrl+Space", preview_pattern: "RightAlt", replay_row: "Shift+Space",
      play_line: "Enter", cue_command: "Enter", record: "Esc", follow: "ScrollLock", ...quarters, tab_files: TABS.tab_files,
      cue_first: "Home", cue_last: "End", song_first: "Ctrl+Home", song_last: "Ctrl+End",
      cue_up: "Ctrl+Up Shift+Ctrl+Alt+Up", cue_down: "Ctrl+Down Shift+Ctrl+Alt+Down",
      nudge_left: "", nudge_right: "", // Ctrl+Left and Ctrl+Right change the pattern's number
      inst_prev: "Num- Alt+Up", inst_next: "Num+ Alt+Down", octave_down: "Num/ Ctrl+[", octave_up: "Num* Ctrl+]",
      step_down: "Ctrl+- [", step_up: "Ctrl+= ]", ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`step_${i}`, `Ctrl+${i}`])),
      select_begin: "Ctrl+B", select_end: "Ctrl+E", cut: "Ctrl+X Alt+F3", paste: "Ctrl+V Alt+F5",
      duplicate: "", // Ctrl+D is Duplicate Track there
      key_off: "CapsLock A", cell_clear: "Delete .",
      // with Shift and Ctrl the note column alone, which a lane is
      row_insert: "Insert Shift+Ctrl+Insert", row_delete: "Backspace Shift+Ctrl+Delete",
      note_down: "Alt+F1", note_up: "Alt+F2", note_down_period: "Alt+F11", note_up_period: "Alt+F12",
      tool_interpolate: "Ctrl+I",
    },
  },
  {
    id: "cubase",
    name: "Cubase",
    daw: true,
    keys: {
      play_row: "Space", replay_row: "NumEnter", stop: "Num0", record: "Num* R Shift+R", follow: "F Shift+F",
      cue_command: "Enter", // Open/Close Editor
      song_first: "Home Num.", beat_up: "Num- Shift+Ctrl+Up", beat_down: "Num+ Shift+Ctrl+Down",
      set_marker: "Insert Ctrl+1 Ctrl+B", goto_marker: "Shift+N Shift+1 Ctrl+J", goto: "Shift+P Ctrl+G",
      // MixConsole F3, Audio Connections F4, MediaBay F5, VST Instruments F11, the Pool Ctrl+P
      tab_mastering: "F3 F6", tab_settings: "F4 Ctrl+,", tab_files: "F5 F9", tab_instruments: "F11", tab_samples: "Ctrl+P",
      tab_pattern: TABS.tab_pattern,
      open: "Ctrl+O", save_as: "Shift+Ctrl+S", redo: "Shift+Ctrl+Z Ctrl+Y", select_clear: "Shift+Ctrl+A Esc",
      duplicate: "Ctrl+D", paste_insert: "Shift+Ctrl+V", // Duplicate, Paste Time
      rows_insert: "Shift+Ctrl+E", rows_delete: "Shift+Backspace", // Insert Silence, Delete Time
      mute: "M Shift+M", solo: "S Shift+S",
    },
  },
  {
    id: "logic_pro",
    name: "Logic Pro",
    daw: true,
    keys: {
      play_row: "Space", replay_row: "NumEnter", stop: "Num0", record: "R Shift+R Num*", follow: "`",
      cue_command: "",
      song_first: "Enter Home", song_last: "Alt+Enter End", cue_up: "Shift+, Shift+Ctrl+Alt+Up", cue_down: "Shift+. Shift+Ctrl+Alt+Down",
      set_marker: "Alt+' Ctrl+B", goto_marker: "Num1 Ctrl+J", goto: "/ Ctrl+G",
      // the main window, the Mixer, the Piano Roll, Project Audio, Project Settings
      tab_timeline: "Ctrl+1 F1", tab_mastering: "Ctrl+2 F6", tab_pattern: "Ctrl+4 F3", tab_samples: "Ctrl+8 F4",
      tab_project: "Alt+P F7", tool_find: "Ctrl+9", help: "Alt+K ?", // Transform; Key Command Assignments
      open: "Ctrl+O", save_as: "Shift+Ctrl+S", redo: "Shift+Ctrl+Z Ctrl+Y", select_clear: "Shift+D Esc",
      paste: "Ctrl+V Shift+Ctrl+V", // the second is Paste Replace, which erases what lies there, as a paste here does
      duplicate: "Ctrl+R", // Repeat Regions/Cells/Events
      note_up: "Alt+Up", note_down: "Alt+Down", note_up_period: "Shift+Alt+Up", note_down_period: "Shift+Alt+Down",
      octave_up: "Num+ Ctrl+Alt+Up", octave_down: "Num- Ctrl+Alt+Down",
      inst_prev: "[ Alt+Left", inst_next: "] Alt+Right", step_down: "Shift+[", step_up: "Shift+]",
      mute: "M Shift+M", solo: "S Shift+S", unmute_all: "Shift+Ctrl+M",
    },
  },
  {
    id: "studio_one",
    name: "Studio One",
    daw: true,
    keys: {
      play_row: "Space", replay_row: "Enter NumEnter", stop: "Num0", record: "Num* R Shift+R", follow: "F Shift+F",
      cue_command: "",
      song_first: "Num. Home", beat_up: "Num- Shift+Ctrl+Up", beat_down: "Num+ Shift+Ctrl+Down",
      set_marker: "Insert Ctrl+B", goto_marker: "Shift+N Num3 Ctrl+J", goto: "Ctrl+G Ctrl+T",
      // the Editor F2, the Console F3, the Browser F5, its Instruments F6, Files F9 and Pool F10
      help: "F1 ?", tab_pattern: "F2", tab_mastering: "F3", tab_files: "F5 F9", tab_instruments: "F6", tab_samples: "F10 F4",
      tab_timeline: TABS.tab_timeline, tab_cues: TABS.tab_cues,
      open: "Ctrl+O", save_as: "Ctrl+Alt+S", select_clear: "Ctrl+D Esc",
      duplicate: "Alt+D", // Duplicate and Insert
      rows_insert: "Ctrl+Alt+I", rows_delete: "Ctrl+Alt+D", // Insert Silence, Delete Time
      lane_left: "[ Shift+Ctrl+Left", lane_right: "] Shift+Ctrl+Right", lanes_left: "Shift+[ Shift+Ctrl+Alt+Left",
      lanes_right: "Shift+] Shift+Ctrl+Alt+Right", step_down: "Ctrl+[", step_up: "Ctrl+]", // Next and Previous Channel, Bank
      mute: "M Shift+M", solo: "S Shift+S", unmute_all: "Shift+Ctrl+M",
    },
  },
]);
