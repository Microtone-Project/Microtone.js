// The row trough's right-click menu (item 136) — the Timeline's left-hand
// gutter, where the numbers are.
//
// A cell in the grid belongs to one lane; a row in the trough belongs to the
// whole SONG, so the actions here are the ones that move every lane at once:
// Excel's insert-rows-above/below and delete-rows, plus the row highlighting
// those numbers are read against. Only the Timeline has a trough — the Cues
// view's gutter counts cues, not rows — so unlike gridmenu.js this vocabulary
// has one caller; it lives here rather than in the view for the same reason
// blocktools.js does, to keep the item specs and their dialogs out of the
// canvas code.
//
// The document work is doc/songrows.js, applied through remapPatternsOp: one
// undo step for an edit that can rewrite the whole order list.

import { ICON } from "./icons.js";
import { t } from "./i18n.js";
import { showModal, showAlert, showConfirm, showNotice } from "./components/modal.js";
import {
  planInsertRows, planDeleteRows, planInsertCue, planSplitCue, planCutCue,
  planLengthenSong, planShortenRoom, splitPointAt, SHORTEN_BPM_MIN, SHORTEN_BPM_MAX, editorForPlan,
} from "../doc/songrows.js";
import { compositeOp, remapPatternsOp, setLaneModeOp } from "../doc/ops.js";
import { encodeNameTable } from "../doc/cleanup.js";
import { NUM_CUES, NUM_CUES_64 } from "../../core/format/taud-const.js";
import { NO_SUB_BEAT } from "../../core/format/song-editor-section.js";

/**
 * The trough menu's first row: what can be done to the rows themselves.
 * `rows` is how many the click covers — the selected band, or the one row under
 * the pointer — and every label says so, because "Delete 16 rows" and "Delete
 * row" are very different offers to accept blind.
 */
export function rowBandItems(rows) {
  return [
    { id: "rowsAbove", label: t("ctx.rowsAbove"), icon: ICON.rowsAbove,
      title: t("ctx.rowsAboveTitle", { n: rows }) },
    { id: "rowsBelow", label: t("ctx.rowsBelow"), icon: ICON.rowsBelow,
      title: t("ctx.rowsBelowTitle", { n: rows }) },
    { id: "rowsDelete", label: t("ctx.rowsDelete"), icon: ICON.rowsDelete,
      title: t("ctx.rowsDeleteTitle", { n: rows }) },
  ];
}

/**
 * The second row: the CUE GRID itself. Two of them put a whole empty pattern row
 * — a blank cue — above or below the cue the click landed in; the other two put
 * a new cue boundary INSIDE it, at the clicked row.
 *
 * The row commands above shift the music through a fixed cue grid, which rewrites
 * every pattern below the edit. These four move the GRID instead and leave the
 * music exactly where it is: the song plays the same afterwards, whichever you
 * pick. Split and Cut differ only in what the grid below the new boundary does —
 * Split leaves it alone and costs a pattern or two, Cut re-bars the whole song
 * from there and rebuilds every pattern below it.
 *
 * `canSplit` is false on a row that already IS a cue boundary — there the
 * boundary they would add is the one that is there — so both cells are offered
 * greyed rather than silently doing nothing.
 */
export function cueItems(canSplit = true) {
  return [
    { id: "patsAbove", label: t("ctx.patsAbove"), icon: ICON.patsAbove,
      title: t("ctx.patsAboveTitle") },
    { id: "patsBelow", label: t("ctx.patsBelow"), icon: ICON.patsBelow,
      title: t("ctx.patsBelowTitle") },
    { id: "patsSplit", label: t("ctx.patsSplit"), icon: ICON.patsSplit,
      title: t("ctx.patsSplitTitle"), disabled: !canSplit },
    { id: "patsCut", label: t("ctx.patsCut"), icon: ICON.patsCut,
      title: t("ctx.patsCutTitle"), disabled: !canSplit },
  ];
}

/** Whether "Split here" / "Cut here" have anything to do at absolute song row
 *  `row` — the view asks before it builds the menu. */
export function canSplitAt(song, row) {
  return !!song && splitPointAt(song, row) !== null;
}

/** …and its third: the beat, bar and sub-beat (item 136.1) — the Project tab has
 *  the same numbers; this is the one that is where you are looking when you
 *  notice the banding is wrong — beside songItems() below. */
export function beatItems() {
  return [
    { id: "beats", label: t("ctx.beats"), icon: ICON.beats, title: t("ctx.beatsTitle") },
    { id: "cueBeats", label: t("ctx.cueBeats"), icon: ICON.cueBeats, title: t("ctx.cueBeatsTitle") },
  ];
}

/** The whole song at once — the Patterns view's Lengthen and Shorten, run on
 *  every cue and re-laid through the cue grid so nothing is dropped off a
 *  pattern's end and no blank tails are left behind. In the trough menu's third
 *  row, and under Project → Global Operations (resizeSongDialog). */
export function songItems() {
  return [
    { id: "songLengthen", label: t("ctx.songLengthen"), icon: ICON.songLengthen,
      title: t("ctx.songLengthenTitle") },
    { id: "songShorten", label: t("ctx.songShorten"), icon: ICON.songShorten,
      title: t("ctx.songShortenTitle") },
  ];
}

const ROW_TOOLS = ["rowsAbove", "rowsBelow", "rowsDelete",
  "patsAbove", "patsBelow", "patsSplit", "patsCut", "beats", "cueBeats", "songLengthen", "songShorten"];

/** True when `id` came from one of the rows above. */
export function isRowTool(id) { return ROW_TOOLS.includes(id); }

/**
 * Run one of them. `ctx` is `{ store, row0, row1 }` — the absolute song rows the
 * click covers, inclusive. Resolves true when the document changed.
 */
export async function runRowTool(id, ctx) {
  switch (id) {
    case "rowsAbove": return insertRows(ctx, ctx.row0);
    case "rowsBelow": return insertRows(ctx, ctx.row1 + 1);
    case "rowsDelete": return deleteRows(ctx);
    case "patsAbove": return insertCue(ctx, ctx.row0, true);
    case "patsBelow": return insertCue(ctx, ctx.row1, false);
    case "patsSplit": return splitCue(ctx);
    case "patsCut": return cutCue(ctx);
    case "beats": return beatsDialog(ctx.store);
    case "cueBeats": return cueBeatsDialog(ctx.store, cuesOfRows(ctx.store, ctx.row0, ctx.row1));
    case "songLengthen": return resizeSong(ctx, "lengthen");
    case "songShorten": return resizeSong(ctx, "shorten");
  }
  return false;
}

/** How many cues this document can address — the ceiling a big insert hits. */
function cueCeiling(store) {
  return store.doc.is64Channel ? NUM_CUES_64 : NUM_CUES;
}

const planOpts = (store) => ({
  wide: store.doc.wideCells === true,
  patternNames: store.doc._nameTable("pNam"),
  maxCues: cueCeiling(store),
});

/** Apply a plan as one undo step, `before` (an op) in it ahead of the plan.
 *  `null` means the planner refused; `changed: false` means it would have been
 *  a no-op. */
function applyPlan(store, plan, failKey, before = null) {
  if (!plan) { showAlert(t(failKey)); return false; }
  if (!plan.changed) return false;
  const editor = editorForPlan(store.doc, store.songIndex, plan, store.beats());
  const op = remapPatternsOp(
    store.songIndex, plan.patterns, plan.cues, encodeNameTable(plan.pNam), null, plan.tickRate,
    editor, plan.bpm, plan.numVoices);
  store.undo.apply(before ? compositeOp([before, op]) : op);
  // Shorten folds rows into the second effect column (a key-off turned into
  // `S $D0ny` beside the note's own effect): show it on those lanes, as the
  // song's own setting, or the key-offs are there but out of sight.
  for (const ch of plan.fx2Lanes ?? []) if (!store.fx2Chan(ch)) store.toggleFx2Chan(ch);
  return true;
}

/**
 * Insert blank rows starting at absolute row `at`. The count defaults to the
 * size of the band that was clicked, which is Excel's rule: select four rows,
 * ask for an insert, get four.
 */
async function insertRows(ctx, at) {
  const { store, row0, row1 } = ctx;
  const suggested = row1 - row0 + 1;
  const result = await showModal({
    title: t("rows.insertTitle"),
    body: t("rows.insertBody"),
    fields: [{ name: "count", label: t("rows.count"), type: "number",
      value: suggested, min: 1, max: 1024 }],
    okLabel: t("rows.insertOk"),
  });
  if (!result) return false;
  const n = Math.min(1024, Math.max(1, parseInt(result.count || "0", 10) | 0));
  return applyPlan(store, planInsertRows(store.song, at, n, planOpts(store)), "rows.noRoom");
}

/**
 * Delete the clicked rows, everything below shifting up. Confirmed first when
 * it is more than a handful: it is undoable, but it can rewrite the order list
 * out from under a song, and "I meant to delete one row" is a click away from
 * "I had a hundred selected".
 */
async function deleteRows(ctx) {
  const { store, row0, row1 } = ctx;
  const n = row1 - row0 + 1;
  if (n > 4 && !(await showConfirm(t("rows.deleteConfirm", { n })))) return false;
  return applyPlan(store, planDeleteRows(store.song, row0, row1, planOpts(store)), "rows.noRoom");
}

/**
 * Add an empty pattern row — a blank cue, as long as the cue it goes beside —
 * above or below the cue holding `row`. No dialog: there is one obvious answer
 * and it is instant and undoable, which is the whole appeal next to the row
 * commands.
 */
function insertCue(ctx, row, before) {
  const { store } = ctx;
  return applyPlan(store, planInsertCue(store.song, row, before, planOpts(store)), "rows.noRoom");
}

/**
 * Cut the cue at the top of the band in two: it keeps the rows above the split,
 * and the rest move to the top of a new cue below it. No dialog and no confirm —
 * nothing about the song moves, the boundary is all that changes, and a wrong
 * click is one Ctrl+Z away.
 */
function splitCue(ctx) {
  const { store, row0 } = ctx;
  if (!canSplitAt(store.song, row0)) return false; // the split is already there
  return applyPlan(store, planSplitCue(store.song, row0, planOpts(store)), "rows.noRoom");
}

/**
 * The same cut, then the song below re-barred through it: the new cue takes the
 * cut cue's own full length and every cue under it keeps the length it had, so
 * the music slides up through the grid and every pattern from here down is
 * rebuilt. Nothing is moved and nothing is lost — it is the expensive half of
 * the pair, and it is what you want when the music turns out to be written a few
 * rows out of step with the bar lines.
 */
function cutCue(ctx) {
  const { store, row0 } = ctx;
  if (!canSplitAt(store.song, row0)) return false; // the boundary is already there
  return applyPlan(store, planCutCue(store.song, row0, planOpts(store)), "rows.noRoom");
}

/**
 * Lengthen or shorten the whole song by a factor (the Patterns view's pair,
 * song-wide): doc/songrows.js planLengthenSong / planShortenSong, one undo step.
 */
/** Lengthen (`kind` "lengthen") or shorten the current song, asking for the
 *  factor; resolves true when the document changed. */
export function resizeSongDialog(store, kind) { return resizeSong({ store }, kind); }

async function resizeSong(ctx, kind) {
  const { store } = ctx;
  const result = await showModal({
    title: t(`rows.${kind}Title`),
    body: t(`rows.${kind}Body`, { lo: SHORTEN_BPM_MIN, hi: SHORTEN_BPM_MAX }),
    fields: [
      { name: "factor", label: t("pat.factor"), type: "number", value: 2, min: 2, max: 16 },
      // Shorten only: how the song keeps its tempo — speed × Factor, so what
      // lay between the kept rows happens on its own tick; or the speed, then
      // the BPM, so the BPM stays within 32…255 (item 423) and no note lies
      // past the ticks a delay can name — the default, being the first where
      // that does already; or not at all (songrows.js planShortenSong).
      ...(kind === "shorten"
        ? [{ name: "tempo", label: t("rows.tempo"), type: "select", value: "bpm",
          options: [
            { value: "bpm", label: t("rows.tempoBpm", { lo: SHORTEN_BPM_MIN, hi: SHORTEN_BPM_MAX }) },
            { value: "speed", label: t("rows.tempoSpeed") },
            { value: "none", label: t("rows.tempoNone") },
          ] },
          // …and where the notes a lane cannot keep go (item 423): into lanes
          // the song leaves free, unless this is unticked.
          { name: "spill", label: t("rows.spill"), type: "checkbox", value: true }]
        : []),
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return false;
  const n = Math.min(16, Math.max(2, parseInt(result.factor || "2", 10) | 0));
  const { plan, to64 } = kind === "lengthen"
    ? { plan: planLengthenSong(store.song, n, planOpts(store)), to64: false }
    : planShortenRoom(store.doc, store.songIndex, n, {
      ...planOpts(store), tempo: result.tempo ?? "bpm", spill: result.spill !== false,
      instruments: store.doc.instruments,
    });
  const done = applyPlan(store, plan, "rows.noRoom", to64 ? setLaneModeOp(true) : null);
  if (done && to64) store.emit("format");
  // What did not fit is said, not left to be heard (asked for, where the notes
  // were not to be moved).
  const notes = [];
  if (done && to64) notes.push(t("rows.shortenTo64"));
  if (done && plan.lost > 0 && result.spill !== false) notes.push(t("rows.shortenLost", { n: plan.lost }));
  if (done && plan.loopsOff > 0) notes.push(t(`rows.${kind}Loops`, { n: plan.loopsOff }));
  if (done && plan.early > 0) notes.push(t(result.tempo === "speed" ? "rows.shortenEarlySpeed" : "rows.shortenEarly", { n: plan.early }));
  if (notes.length) showNotice({ title: t(`rows.${kind}Title`), body: notes.join(" ") });
  return done;
}

/** The cues absolute song rows `row0`…`row1` lie in, each once, in order. */
export function cuesOfRows(store, row0, row1) {
  const map = store.song?.songMap();
  if (!map) return [];
  const out = [];
  for (const e of map.entries) {
    if (e.startRow + e.rowLimit <= row0 || e.startRow > row1) continue;
    if (!out.includes(e.cue)) out.push(e.cue);
  }
  return out;
}

/**
 * A cue's own row highlights (item 388): a part in another metre — a bar of
 * 3/4 in a song in 4/4, a cue written in triplets — banded as it is written.
 * Kept with the song (sEdt), applied to every cue given; unticked, the cues
 * follow the song's numbers again. Display only, as the song's are.
 */
export async function cueBeatsDialog(store, cues) {
  if (!store.doc || cues.length === 0) return false;
  const own = store.doc.cueBeats(store.songIndex, cues[0]);
  const cur = store.beatsAt(cues[0]);
  const hex = (c) => c.toString(16).toUpperCase().padStart(4, "0");
  const which = cues.length === 1 ? hex(cues[0]) : `${hex(cues[0])}–${hex(cues[cues.length - 1])}`;
  const result = await showModal({
    title: t("rows.cueBeatsTitle", { cues: which }),
    body: t("rows.cueBeatsBody"),
    fields: [
      { name: "own", label: t("rows.cueBeatsOwn"), type: "checkbox", value: own !== null },
      { name: "pri", label: t("rows.beatPri"), type: "number", value: cur.pri, min: 1, max: 255,
        enabledWhen: { field: "own", is: true } },
      { name: "sec", label: t("rows.beatSec"), type: "number", value: cur.sec, min: 1, max: 255,
        enabledWhen: { field: "own", is: true } },
      // one no shorter than the beat marks nothing: it reads as none
      { name: "sub", label: t("rows.beatSub"), type: "number", value: cur.sub < cur.pri ? cur.sub : 0, min: 0, max: 255,
        hint: t("rows.beatSubTitle"), enabledWhen: { field: "own", is: true } },
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return false;
  if (!result.own) return store.setCueBeats(cues, 0, 0);
  const clamp = (v, min) => Math.min(255, Math.max(min, parseInt(v || "0", 10) || min));
  // a cue's 0 is the song's: none has to be said where the song has one
  const sub = clamp(result.sub, 0) || (store.beats().sub ? NO_SUB_BEAT : 0);
  return store.setCueBeats(cues, clamp(result.pri, 1), clamp(result.sec, 1), sub);
}

/**
 * The row-highlight divisions (item 136.1): how many rows to a beat, to a bar
 * and to a sub-beat (none unless asked for). They are the song's own — 4 and 16
 * when the file says nothing — and they only change how the grids are BANDED;
 * nothing about playback reads them.
 */
export async function beatsDialog(store) {
  const cur = store.beats();
  const result = await showModal({
    title: t("rows.beatsTitle"),
    body: t("rows.beatsBody"),
    fields: [
      { name: "pri", label: t("rows.beatPri"), type: "number", value: cur.pri, min: 1, max: 255 },
      { name: "sec", label: t("rows.beatSec"), type: "number", value: cur.sec, min: 1, max: 255 },
      { name: "sub", label: t("rows.beatSub"), type: "number", value: cur.sub, min: 0, max: 255,
        hint: t("rows.beatSubTitle") },
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return false;
  const n = (v) => parseInt(v || "0", 10);
  return store.setBeats(n(result.pri), n(result.sec), n(result.sub));
}
