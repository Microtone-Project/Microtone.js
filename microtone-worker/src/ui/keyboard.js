// Every key the app takes outside a text field or a dialog arrives here: the
// person's shortcuts (shortcuts.js) name the command, and RUN does it. What no
// command wants goes on to the view, to be typed into a cell or played on the
// piano (jam.js). A control surface's keys come the same way, always by
// Microtone's own shortcuts: its arrows are arrows whatever the person chose.
//
// No other module may look at a key to decide on a command. The keys that
// belong to one view or widget, and cannot be changed, are theirs: the
// Calculator's line, the Keymap tab's editor, dialogs, lists, the Motif editor.

import { typesFirst, tapKeyOf, commandOf } from "./shortcuts.js";
import { DEFAULT_SHORTCUTS } from "./shortcutstore.js";

const GRIDS = ["timeline", "pattern", "cues"];
/** The views whose keys are piano keys, while nothing is being recorded in them. */
const PIANO_VIEWS = ["timeline", "pattern", "samples", "instruments", "articulations", "calculator", "keymap"];

/** Where each scope works, as views (shortcuts.js PLACES). */
const SCOPE_VIEWS = {
  grid: GRIDS, cell: GRIDS, clip: [...GRIDS, "instruments"], notes: ["timeline", "pattern"], note: ["timeline", "pattern"],
  timeline: ["timeline"], pattern: ["pattern"], cues: ["cues"],
};

/**
 * `app` is what the commands act on, all of it app.js's: {store, jam, mac,
 * view(name) → the focused pane's copy, shortcuts() → the set in force,
 * typing(el), inDialog(e), viewEnabled(name), showTab, split, playFrom(cue,
 * row), playRow({cue, row, scratch}), playCursor(), setRecord, setSelMode, setScrub, scrubRow, save, saveAs,
 * open, goto, find, toggleMarker, gotoMarker, help, updateStatus, stepInst, stepLayout,
 * stepEditStep, setEditStep, instChosen}.
 */
export function createKeyboard(app) {
  const { store, jam, split } = app;
  const view = () => app.view(store.view);
  const grid = () => (GRIDS.includes(store.view) ? view() : null);
  /** One row by itself playing or ringing on is not the song playing. */
  const rowAlone = () => !!store.audio?.isRowAlone();
  const playing = () => !!store.audio?.isPlaying() && !rowAlone();
  const stop = () => store.audio?.stop(0);

  const fromStart = () => app.playFrom(0, 0);
  const fromCue = () => app.playFrom(app.playCursor().cue, 0);
  const fromRow = () => { const p = app.playCursor(); app.playFrom(p.cue, p.row); };
  const orStop = (play) => () => { if (playing()) stop(); else play(); };
  const octave = (fn) => () => { fn(); store.emit("octave"); };
  /** …on the grids, whose status line says what came of it. */
  const onGrid = (fn) => () => { fn(grid()); app.updateStatus(); };

  /** command → what it does; `false` passes the key on, as though it had none. */
  const RUN = {
    stop_or_record: () => { if (playing() || rowAlone()) stop(); else app.setRecord(!store.record); },
    play_row: orStop(fromRow), play_cue: orStop(fromCue), play_start: orStop(fromStart),
    replay_row: fromRow, replay_cue: fromCue, replay_start: fromStart, begin: () => { if (!playing()) fromStart(); },
    stop, record: () => app.setRecord(!store.record),
    follow: () => { store.follow = !store.follow; },
    scrub: () => app.setScrub(!store.scrub),
    preview_pattern: () => { view().togglePreview(); },
    play_line: () => {
      app.playRow(store.view === "pattern" ? view().rowAlone() : app.playCursor());
      view().move("down", store.selMode);
      app.updateStatus();
    },

    split: () => { if (split.isSplit) split.close(split.focus); else split.split(); },
    split_next: () => split.focusNext(),
    split_half: () => split.split(split.focus),
    help: () => app.help(),

    save: () => { if (store.doc) app.save(); }, save_as: () => { app.saveAs(); }, open: () => { app.open(); },
    undo: () => { store.undo.undo(); }, redo: () => { store.undo.redo(); },
    goto: () => { app.goto(); }, find: () => { app.find(); },
    // before the grids' own keys, like Goto (item 388)
    set_marker: () => { app.toggleMarker(); app.updateStatus(); },
    goto_marker: () => { app.gotoMarker(); app.updateStatus(); },

    select_mode: () => app.setSelMode(!store.selMode),
    // (the first movement in selection mode starts the block where the cursor is)
    select_begin: () => { grid().clearSelection(); app.setSelMode(true); },
    select_end: () => app.setSelMode(false),
    select_clear: () => {
      const v = grid(), was = store.selMode;
      app.setSelMode(false);
      if (!v.hasSelection()) return was;
      v.clearSelection();
      return true;
    },
    select_column: onGrid((v) => v.selectColumn()),
    select_cue: onGrid((v) => v.selectCue()), select_cue_all: onGrid((v) => v.selectCue(true)),
    widen_left: onGrid((v) => v.extendColumn(-1)), widen_right: onGrid((v) => v.extendColumn(1)),
    // On the Instruments view, the envelope on screen (item 300). Text selected
    // on the page is still the browser's to copy.
    copy: () => {
      const v = grid();
      if (!v) return (window.getSelection()?.isCollapsed ?? true) && view().envClipboardKey("copy");
      v.copySelection();
      app.updateStatus();
      return true;
    },
    paste: () => {
      const v = grid();
      if (!v) return view().envClipboardKey("paste");
      v.paste();
      app.updateStatus();
      return true;
    },
    cut: onGrid((v) => v.cutSelection()),
    paste_porous: onGrid((v) => v.paste("porous")), paste_insert: onGrid((v) => v.paste("insert")),
    // Pressed again with nothing in between it goes on to the empty columns of
    // the cells it left alone (Impulse Tracker's Alt+M).
    paste_mix: onGrid((v) => v.paste(previous === "paste_mix" ? "fill" : "mix")), paste_fill: onGrid((v) => v.paste("fill")),
    duplicate: onGrid((v) => v.duplicateBlock()),
    select_delete: () => {
      const v = grid();
      if (!v.hasSelection()) return false;
      v.deleteSelection();
      app.updateStatus();
      return true;
    },
    menu: () => grid().openMenuAtCursor(),

    cell_clear: () => (store.view === "cues" ? view().clearCell() : typed({ command: "cell_clear" })),
    cell_wipe: () => view().wipeCell(),
    nudge_right: onGrid((v) => v.nudge(1, false)), nudge_left: onGrid((v) => v.nudge(-1, false)),
    nudge_up: onGrid((v) => v.nudge(1, true)), nudge_down: onGrid((v) => v.nudge(-1, true)),
    note_up: onGrid((v) => v.nudge(1, false, true)), note_down: onGrid((v) => v.nudge(-1, false, true)),
    note_up_period: onGrid((v) => v.nudge(1, true, true)), note_down_period: onGrid((v) => v.nudge(-1, true, true)),
    row_insert: () => view().shiftRows(1), row_delete: () => view().shiftRows(-1),
    row_delete_prev: () => view().shiftRows(-1, false, true),
    rows_insert: () => view().shiftRows(1, true), rows_delete: () => view().shiftRows(-1, true),
    rows_delete_prev: () => view().shiftRows(-1, true, true),
    take_instrument: () => { app.instChosen(app.cursorCell()?.instrment); },
    set_instrument: () => view().setInstrument(jam.currentInst),
    // Over a command block it fills every word in it. Record mode is
    // meaningless on the command words, which hold no digits to type.
    cue_command: () => {
      if (playing() || !view().cmdEditable()) return false;
      view().openCmdEditor();
      return true;
    },

    mute: () => store.toggleMute(store.cursor.ch), solo: () => store.toggleSolo(store.cursor.ch),
    unmute_all: () => store.clearMutes(),

    inst_prev: () => app.stepInst(-1), inst_next: () => app.stepInst(1),
    octave_up: octave(() => jam.octaveDelta(1)), octave_down: octave(() => jam.octaveDelta(-1)),
    transpose_up: octave(() => jam.transposeDelta(1)), transpose_down: octave(() => jam.transposeDelta(-1)),
    layout_prev: () => app.stepLayout(-1), layout_next: () => app.stepLayout(1),
    step_up: () => app.stepEditStep(1), step_down: () => app.stepEditStep(-1),
    octave_n: (cmd) => { jam.octave = cmd.n; store.emit("octave"); },
    step_n: (cmd) => app.setEditStep(cmd.n),
  };
  /** The command the last key ran, and the one before it: for what means more
   *  the second time. Another key or a click in between, and it is forgotten. */
  let last = null, previous = null;

  /** The commands whose effect the status line shows. */
  const SHOWS = new Set(["octave_up", "octave_down", "transpose_up", "transpose_down", "octave_n", "layout_prev", "layout_next",
    "row_insert", "row_delete", "row_delete_prev", "rows_insert", "rows_delete", "rows_delete_prev", "cell_wipe", "set_instrument"]);

  /** A key, or a {command}, into the focused grid's cell. True when it took it. */
  function typed(e) {
    const v = view();
    const took = store.view === "timeline" ? v.processEditKey(e, jam) : v.processKey(e);
    if (took && store.view !== "cues") app.updateStatus();
    return took;
  }

  /** Run a command; false when it had nothing to do here. */
  function run(cmd, extend = false) {
    if (cmd.tab) {
      const name = cmd.id.slice(4);
      if (!app.viewEnabled(name)) return false;
      app.showTab(name);
      return true;
    }
    if (cmd.group === "move" || cmd.group === "golane") {
      // In selection mode every movement extends, as with the selecting key
      // held, but for the two that go to the next lane to type a note there.
      const grow = extend || (store.selMode && cmd.move === true);
      if (!view().move(cmd.id, grow)) return false;
      // in scrub mode (item 389) a row the cursor moves onto is heard
      if (!grow && store.view === "timeline" && (cmd.id === "up" || cmd.id === "down")) app.scrubRow(store.cursor.row);
      app.updateStatus();
      return true;
    }
    if (cmd.group === "note") return typed({ command: cmd.id });
    if (cmd.tool) return view().runTool(cmd.tool, cmd.col);
    const id = cmd.name ?? cmd.id;
    const done = RUN[id](cmd) !== false;
    if (done && SHOWS.has(id)) app.updateStatus();
    return done;
  }

  /** Is this a place the command works in? */
  function works(cmd, column) {
    if (!store.doc) return cmd.noDoc === true;
    if (cmd.scope !== "app" && !SCOPE_VIEWS[cmd.scope].includes(store.view)) return false;
    return cmd.scope !== "note" || column === "note";
  }

  /** What a typed key goes into here, for typesFirst. */
  function column() {
    if (!store.doc || !store.record || !GRIDS.includes(store.view)) return null;
    return store.view === "cues" ? "value" : view().entryColumn();
  }

  /** The first of `hits` that will have the key. True when one did. */
  function command(hits, e) {
    if (!hits.length) return false;
    const where = { column: column(), piano: PIANO_VIEWS.includes(store.view), keymap: store.keymap };
    for (const hit of hits) {
      if (!works(hit.cmd, where.column) || typesFirst(hit, e, where)) continue;
      if (e.repeat && hit.cmd.once) return true; // held: done already, and not the next one's either
      if (run(hit.cmd, hit.extend)) { last = hit.cmd.id; return true; }
    }
    return false;
  }

  /** The Calculator's line and the Keymap tab's editor take their own keys first. */
  function viewsOwn(e) {
    if (store.view === "calculator") return app.view("calculator").processKey(e);
    return store.view === "keymap" && !!store.doc && app.view("keymap").processKey(e);
  }

  function onKeyDown(e, shortcuts = app.shortcuts()) {
    if (!e.repeat && !/^(?:Control|Shift|Alt|Meta)(?:Left|Right)$/.test(e.code ?? "")) { previous = last; last = null; }
    const chord = e.ctrlKey || e.metaKey || e.altKey;
    // Alt+←/→ are the browser's Back and Forward, which would throw the whole
    // session away mid-edit. Refused up front, before any guard below can
    // return early, so not even an open dialog or an empty workspace lets one
    // through. The exception is a text field on a Mac, where Option+←/→ is
    // the word jump (and not navigation).
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "ArrowLeft" || e.code === "ArrowRight") &&
        !(app.mac && app.typing(e.target))) {
      e.preventDefault();
    }
    // Nor is the browser's own Save Page ever wanted, whatever Ctrl+S is here.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === "s") e.preventDefault();
    const hits = shortcuts.match(e);
    const busy = app.typing(e.target) || app.inDialog(e);
    // Save works anywhere, any time (item 47.4): a focused field or an open
    // dialog cannot swallow it, unless the key writes something there.
    const save = hits.find((h) => h.cmd.always);
    if (save && (!busy || chord || /^F\d/.test(e.code ?? ""))) {
      e.preventDefault();
      if (!e.repeat) run(save.cmd);
      return;
    }
    if (busy) return;
    // Firefox binds "/" to Quick Find and "'" to Quick Find (links only), and
    // both fire the moment the key is pressed: a stray "/" while editing puts a
    // search box over the tracker and swallows everything typed after it. Both
    // type here. Tested on e.key (what the browser acts on) as well as e.code
    // (what a keymap binds), and left alone under a modifier so the browser's
    // own Ctrl chords still work. NOT returning: the key still has its job.
    if (!chord && (e.key === "/" || e.key === "'" || e.code === "Slash" || e.code === "Quote")) e.preventDefault();

    if (!chord && viewsOwn(e)) { e.preventDefault(); return; }
    if (command(hits, e)) { e.preventDefault(); return; }
    if (!store.doc) return;
    // (Windows reports AltGr as Ctrl+Alt, and many layouts keep the effect
    // symbols @ # $ ^ under it: that is typing, not a chord.)
    const symbol = e.getModifierState?.("AltGraph") && "!#$%@^:".includes(e.key);
    if (chord && !symbol) return;
    if (typeOrPlay(e)) e.preventDefault();
  }

  /** What no command wanted: typed into the cell, or played. */
  function typeOrPlay(e) {
    const play = () => jam.down(e.code, e.repeat);
    switch (store.view) {
      case "cues": return view().processKey(e);
      case "timeline": case "pattern": {
        if (store.record && typed(e)) return true;
        // the piano auditions on the note column, and everywhere while not recording
        const sub = store.view === "timeline" ? store.cursor.sub : view().cursor.sub;
        return (!store.record || sub === 0) && play(); // (0: edit.js SUB_NOTE)
      }
      case "calculator": return !!view().playsKeys && play(); // its Chords tool names the keys held
      case "samples": case "instruments": case "articulations": return play();
      // The Keymap tab MUST take the piano keys: pressing one has to sound it
      // and light its cap.
      case "keymap":
        if (!play()) return false;
        view().onJamKey(e.code);
        return true;
      // Mastering / Project / File never play: piano keys are inert there (item 24).
      default: return false;
    }
  }

  // ── a modifier tapped by itself ──
  // It acts as it is let go, if nothing was pressed, clicked or turned with
  // it: until then it may be half of a chord.
  let tap = null;
  function tapDown(e) {
    const key = tapKeyOf(e.code);
    // (Windows sends a left Ctrl ahead of AltGr's own key)
    if (key === null) { if (!(e.code === "ControlLeft" && !e.repeat)) tap = null; return; }
    if (!e.repeat) tap = tap === null && !otherHeld(e, key) ? key : null;
  }
  const otherHeld = (e, key) => (key !== "RightShift" && e.shiftKey) || (key !== "RightAlt" && e.altKey) ||
    (key === "RightShift" && (e.ctrlKey || e.metaKey));
  function tapUp(e) {
    const key = tapKeyOf(e.code);
    if (key === null || key !== tap) return;
    tap = null;
    if (app.typing(e.target) || app.inDialog(e)) return;
    if (command(app.shortcuts().matchTap(key), e)) e.preventDefault();
  }

  return {
    onKeyDown,
    /** A control surface's stand-in for one of the keyboard's own keys. */
    standIn: (e) => onKeyDown(e, DEFAULT_SHORTCUTS),
    /** Run a command by its id, as its key would. */
    run: (id) => run(commandOf(id)),
    /** Listen on `target` (the window). */
    listen(target) {
      target.addEventListener("keydown", (e) => { tapDown(e); onKeyDown(e); });
      target.addEventListener("keyup", tapUp);
      for (const ev of ["pointerdown", "wheel", "blur"]) target.addEventListener(ev, () => { tap = last = null; }, { capture: true, passive: true });
    },
  };
}
