// The right-click menu's SECOND row: the Patterns-view edit tools, aimed at
// whatever the pointer is on.
//
// Which tools appear is decided by the COLUMNS in play — the block selection's
// column band, or the single column under the pointer — so right-clicking a
// volume column offers the volume tool and nothing else. A band spanning
// several columns offers each of their tools EXCEPT the effect palette: picking
// an effect is a write, not a transform, and stamping one across a band that
// only happens to include the effect column is never what was meant. Arpeggio is
// the exception: it is about the notes as much as the effects, it can need both
// effect columns, and its dialog says what it would write over before it does.
//
// Every tool acts on a CELL LIST the view supplies — the selection when there
// is one, else the single cell that was clicked — so the same code serves the
// Timeline (rows × lanes, crossing patterns) and a Patterns column (a row
// range in one pattern). The maths is patterntools.js's per-cell core, the same
// one the Patterns toolbar runs, so the two can't drift.

import { ICON, fxGlyph } from "./icons.js";
import { t } from "./i18n.js";
import { runningInst, transposeNotations } from "./notationat.js";
import { showModal, showAlert, showConfirm } from "./components/modal.js";
import { stepsMap, stepsCentsText, centsText, centsOfUnits, CENTS_DIGITS } from "./spinmaps.js";
import { parsePitchText } from "./components/spinner.js";
import { arpOffsets } from "./pitchplot.js";
import { COL_NOTE, COL_INST, COL_VOL, COL_PAN, COL_FX, COL_FX2, SUB_PAN } from "./edit.js";
import { scaleVolumeAt, transformPanAt, changeInstrumentAt } from "../doc/patterntools.js";
import { setCellsBytesOp, setCellsFieldsOp, bulkNotesOp } from "../doc/ops.js";
import { cellToBytes } from "../doc/clipboard.js";
import {
  intervalUnits, planArpeggio, stepsOfOffset,
} from "../doc/arpeggio.js";
import {
  transposePatternNotes, transposeUnitKeys, pitchTablePresets, gridDelta,
} from "../../core/tuning/pitchtables.js";
import { FX_INFO, fxChoices, fxName, fxArg } from "./palette.js";
import { BPM_HI, BPM_SET_LO, tempoArg, tempoOfArg } from "../doc/songflow.js";
import { letterOfOp } from "../doc/articulations.js";
import { planInterpolate, INTERP_SHAPES, PITCH_MODES } from "../doc/interpolate.js";
import { soundControlKind, agreedKind } from "../doc/instcontext.js";
import { harmoniseSongNotes } from "../doc/harmonise.js";
import { CHROMATIC_POLICIES, HARMONISE_DEFAULTS } from "../../core/tuning/harmonise.js";
import { showBanner } from "./components/banner.js";

/**
 * The quick effect palette (item 100.5).
 *
 * Surveyed over the 64 `.taud` files in the TSVM music library
 * (`assets/disk0/home/music/`, top level only): 371 808 non-empty cells, of
 * which 160 206 carry an effect. The shortlist is the smallest set covering
 * ≥ 90% of those effect cells — S (36.8%), D (22.4%), G (16.3%), H (6.8%),
 * O (3.5%), E (3.0%) — plus A, which is in more than half the songs (38/64)
 * though only 1.2% of cells, and F, the other half of E's pitch slide: a quick
 * palette with "slide down" and no "slide up" is a papercut on every use. That
 * is 91.5% of every effect written in the corpus, in eight cells. Everything
 * else stays one keystroke away in the command palette at the foot of the
 * screen.
 */
export const QUICK_FX = [0x10, 0x11, 0x0d, 0x0e, 0x0f];

const OP_J = 0x13; // arpeggio
const OP_T = 0x1d; // tempo
const OP_COLON = 0xba; // `:`, the other half of a long arpeggio

/** Which tool a logical column offers, if any. */
const TOOL_FOR_COL = {
  [COL_NOTE]: "transpose",
  [COL_INST]: "instrument",
  [COL_VOL]: "volume",
  [COL_PAN]: "pan",
};

const TOOL_ITEM = {
  transpose: () => ({ id: "transpose", label: t("ctx.transpose"), icon: ICON.transpose,
    title: t("ctx.transposeTitle") }),
  instrument: () => ({ id: "instrument", label: t("ctx.instrument"), icon: ICON.instrument,
    title: t("ctx.instrumentTitle") }),
  volume: () => ({ id: "volume", label: t("ctx.volume"), icon: ICON.volume,
    title: t("ctx.volumeTitle") }),
  pan: () => ({ id: "pan", label: t("ctx.pan"), icon: ICON.pan, title: t("ctx.panTitle") }),
  panner: () => ({ id: "panner", label: t("toolbox.panner").replace(/…$/, ""),
    icon: ICON.panner, title: t("toolbox.pannerTitle") }),
  findchange: () => ({ id: "findchange", label: t("ctx.findchange"),
    icon: ICON.findchange, title: t("ctx.findchangeTitle") }),
  interpolate: () => ({ id: "interpolate", label: t("ctx.interpolate"),
    icon: ICON.interpolate, title: t("ctx.interpolateTitle") }),
  fxFill: () => ({ id: "fxFill", label: t("ctx.fxFill"), icon: ICON.cmdFill,
    title: t("ctx.fxFillTitle") }),
  arpeggio: () => ({ id: "arpeggio", label: t("ctx.arpeggio"), icon: ICON.arpeggio,
    title: t("ctx.arpeggioTitle") }),
  setBpm: () => ({ id: "setBpm", label: t("ctx.setBpm"), icon: ICON.setBpm,
    title: t("ctx.setBpmTitle") }),
  toSample: () => ({ id: "toSample", label: t("ctx.toSample"), icon: ICON.toSample,
    title: t("ctx.toSampleTitle") }),
};

/**
 * Which columns an Interpolate would act on, or null when the selection is not
 * one of the two shapes that offer it (item 181.8).
 *
 * ONE column is the ordinary case: a block of notes, of volumes, of panning, or
 * of one effect's argument, interpolated on its own. The one pair that is also
 * offered is VOLUME AND PANNING together — they sit side by side in the cell,
 * and "this gets quieter as it moves across" is one gesture, not two.
 * Everything else is refused rather than guessed at: a band that merely happens
 * to include the note column is not a request to rewrite the tune.
 */
const INTERP_KIND = {
  [COL_NOTE]: "note", [COL_VOL]: "vol", [COL_PAN]: "pan",
  [COL_FX]: "fx", [COL_FX2]: "fx2",
};

export function interpKinds(cols, wide = false) {
  if (cols.length === 1) {
    const kind = INTERP_KIND[cols[0]];
    if (!kind || (kind === "fx2" && !wide)) return null;
    return [kind];
  }
  if (cols.length === 2 && cols[0] === COL_VOL && cols[1] === COL_PAN) return ["vol", "pan"];
  return null;
}

/**
 * The second row for a set of logical columns (edit.js COL_*). One column gets
 * that column's tool — the effect column gets the quick palette instead. Several
 * columns get one tool each, effects excluded but for a block's Arpeggio, which
 * is there whenever the band reaches an effect column (a narrow cell's block
 * holds the note and both effects at once, and has no smaller band to offer).
 *
 * The panning column always gets the Panner beside its own tool — the same
 * popup the toolbox button opens, which every song has now: a surround song's
 * circle or sphere, a stereo song's front half-circle.
 *
 * Find & Change (item 132) closes every row, including the effect palette's:
 * it is the only tool here that is not about a column, so which column you
 * happened to open the menu on has no bearing on whether it is offered.
 *
 * `block` says a selection exists, which is the one thing Interpolate needs on
 * top of the right columns (item 181).
 *
 * `render` offers To sample (item 242) beside Find & Change: like it, it is
 * about the block and not about a column. The view decides — a Timeline needs
 * a block selection, a pattern is a whole pattern without one.
 */
export function blockToolItems(cols, { wide = false, block = false, render = false } = {}) {
  // Interpolate needs a BLOCK, not the one cell under the pointer: two control
  // points is its floor, and a single row can never hold two. Offering it there
  // would be offering a cell that could only ever answer "no".
  const interp = block && interpKinds(cols, wide) ? [TOOL_ITEM.interpolate()] : [];
  const toSample = render ? [TOOL_ITEM.toSample()] : [];
  // Either effect column alone gets the quick palette, writing to that column's
  // own slot — `fx:` is effect 1, `fx2:` the second effect (§5.5). A block of
  // one also gets Fill (item 259): the palette changes only the opcode, Fill
  // writes an effect AND its argument into every cell. Arpeggio (item 484) and
  // Set BPM (item 478) are there for one cell too, being arguments nobody can
  // work out in their head: a third in sixteen bits, a tempo past 280 BPM. An
  // arpeggio takes both effect slots, so it needs a cell that has two.
  if (cols.length === 1 && (cols[0] === COL_FX || cols[0] === COL_FX2)) {
    const prefix = cols[0] === COL_FX2 ? "fx2" : "fx";
    // The name and the argument format are i18n lookups, not fields on FX_INFO
    // — reading them off the record gave every cell an `undefined` label.
    const quick = QUICK_FX.map((op) => {
      const info = FX_INFO[op];
      return { id: `${prefix}:${op}`, label: fxName(info), icon: fxGlyph(info.l),
        title: `${info.l} ${fxName(info)} — ${fxArg(info)}` };
    });
    const fill = block ? [TOOL_ITEM.fxFill()] : [];
    const arpeggio = wide ? [TOOL_ITEM.arpeggio()] : [];
    return [...quick, ...arpeggio, TOOL_ITEM.setBpm(), ...fill, ...interp, ...toSample, TOOL_ITEM.findchange()];
  }
  const items = [];
  for (const col of cols) {
    const tool = TOOL_FOR_COL[col];
    if (tool) items.push(TOOL_ITEM[tool]());
    if (col === COL_PAN) items.push(TOOL_ITEM.panner());
  }
  if (block && wide && arpeggioSlot(cols)) items.push(TOOL_ITEM.arpeggio());
  items.push(...interp, ...toSample, TOOL_ITEM.findchange());
  return items;
}

/** The columns a tool asked for by key works on: `col` whatever `cols` are in
 *  hand (null: those), and of the two effects the second where only it is. */
export function toolColumn(cols, col) {
  if (col === null) return cols;
  return [col === COL_FX && cols.includes(COL_FX2) && !cols.includes(COL_FX) ? COL_FX2 : col];
}

/** True when `id` is one of the second row's actions. */
export function isBlockTool(id) {
  return typeof id === "string" &&
    (id.startsWith("fx:") || id.startsWith("fx2:") || id in TOOL_ITEM);
}

/** Percussion slots skip a transpose — a kit piece's pitch selects the drum,
 *  it isn't melodic (the same rule the retune uses). */
function percussionSlots(doc) {
  const perc = new Uint8Array(1024);
  for (const s of doc.usedInstrumentSlots()) {
    if (doc.instruments[s].isPercussion) perc[s] = 1;
  }
  return perc;
}

/** Apply a per-cell byte transform to the whole cell list as ONE undo step.
 *  `fn(bytes, wide)` mutates a cell's bytes and returns whether it changed it. */
function applyCellBytes(ctx, fn) {
  const { store, cells } = ctx;
  const wide = store.doc.wideCells === true;
  const writes = [];
  for (const { pat, row } of cells) {
    const cell = store.doc.patternAt(store.songIndex, pat)?.[row];
    if (!cell) continue;
    const bytes = cellToBytes(cell, wide);
    if (fn(bytes, wide)) writes.push({ pat, row, bytes });
  }
  if (!writes.length) return false;
  store.undo.apply(setCellsBytesOp(store.songIndex, writes));
  return true;
}

/**
 * Run one second-row action.
 *
 * `ctx` is `{ store, cells, cols, lanes, scope, anchor, column }` — `cells` a
 * DEDUPED `[{pat, row}]` list (the view builds it from its selection, or from
 * the one clicked cell), `cols` the logical columns in play, `lanes` the same
 * cells kept in READING ORDER and split per lane (which is what an
 * interpolation runs down, and what a deduped set cannot say), `scope` the
 * human label the modals put in their body text, `anchor` the `{pat, row,
 * channel, rowLabel}` the panner reads its starting position off, and `column`
 * the lane the block sits in when the view HAS lanes — a Taud pattern is one
 * lane, so the Patterns view leaves it out and Find & Change works the
 * column out from the cue list instead. `render` is the view's renderSpec() —
 * what To sample renders. `leadInsts` (optional, aligned with `lanes`) lists
 * per lane the instrument slots that can be in force just above its first
 * row — what Interpolate needs to read `S $Axxx` the way that instrument does.
 * `laneChs` and `leadNotes` (likewise aligned) are each lane's number and the
 * note it was sounding there, which Arpeggio counts steps from, and
 * `showFx2(chs)` brings out the second effect column of those lanes.
 * Resolves true when the document changed.
 */
export async function runBlockTool(id, ctx) {
  if (id.startsWith("fx2:")) return applyQuickFx(ctx, parseInt(id.slice(4), 10), true);
  if (id.startsWith("fx:")) return applyQuickFx(ctx, parseInt(id.slice(3), 10), false);
  switch (id) {
    case "transpose": return transposeTool(ctx);
    case "instrument": return instrumentTool(ctx);
    case "volume": return volumeTool(ctx);
    case "pan": return panTool(ctx);
    case "panner": return pannerTool(ctx);
    case "interpolate": return interpolateTool(ctx);
    case "fxFill": return fxFillTool(ctx);
    case "arpeggio": return arpeggioTool(ctx);
    case "setBpm": return setBpmTool(ctx);
    case "findchange": return findChangeTool(ctx);
    case "toSample": {
      if (!ctx.render) return false;
      const { patternToSample } = await import("./pattosample.js");
      return patternToSample(ctx.store, ctx.render);
    }
  }
  return false;
}

/** Find & Change (item 132) on the block. The dialog owns its own commit —
 *  it has to run the query to count the matches anyway, so handing back a
 *  cell transform and letting applyCellBytes redo the work would mean running
 *  it twice and hoping the two agreed. */
async function findChangeTool(ctx) {
  const { showFindChange } = await import("./popups/findchange.js");
  // No pattern number in the title: a block on the Timeline crosses patterns,
  // and naming one of them would be a lie about what Apply is going to touch.
  // The column, though, IS known here — that is what the block was drawn in.
  return showFindChange(ctx.store,
    { cells: ctx.cells, scope: ctx.scope, channel: ctx.column ?? null });
}

/**
 * Interpolation (item 181): fill the gaps between the numbers a block already
 * holds.
 *
 * The maths is doc/interpolate.js, which is pure and knows nothing about a
 * document; this is the three questions that surround it —
 *
 *   1. is there anything to interpolate? Two control points is the floor, and
 *      below it the tool says so rather than opening a dialog that could only
 *      end in nothing happening;
 *   2. is the block a STAIRCASE — a hand-stepped fade with no gaps left in it?
 *      Then the honest answer is to smooth the steps, which means rewriting
 *      cells that already have values, so it is asked out loud first;
 *   3. which curve, and dithered or not.
 *
 * One setCellsBytesOp for the lot, so a block spanning several patterns and
 * both of its columns is still one Ctrl+Z.
 */
async function interpolateTool(ctx) {
  const { store, lanes, cols } = ctx;
  const wide = store.doc.wideCells === true;
  const kinds = interpKinds(cols ?? [], wide);
  if (!kinds || !lanes?.length) return false;
  // An arbitrary-number pattern that a cue names but nobody has edited yet
  // (item 48) shows as an editable empty grid, so a ramp has to be able to run
  // THROUGH it — hence the emptyPattern fallback the two views already use for
  // display, rather than applyCellBytes's "skip it, transforming a blank cell
  // is a no-op anyway". Filling it in is not a no-op, and setCellsBytesOp
  // materialises the pattern on the way past.
  const readCell = (pat, row) => {
    const cell = (store.doc.patternAt(store.songIndex, pat) ?? store.doc.emptyPattern())[row];
    return cell ? cellToBytes(cell, wide) : null;
  };
  // `S $Axxx` means what the instrument sounding it says, so the plan is told
  // which instrument each row is under: the views hand over the ones in force
  // above each lane (`leadInsts`, a list of candidates per lane), and the
  // notes inside the block take it from there.
  const instruments = store.doc.instruments;
  const base = {
    lanes, readCell, kinds, wide,
    instKind: (slot) => soundControlKind(instruments, slot),
    leadKinds: lanes.map((_, k) => agreedKind(instruments, ctx.leadInsts?.[k] ?? [])),
    // …and a letter's digits are what its articulation shares out.
    allocOf: (op) => store.doc.articulations().get(letterOfOp(op))?.args.alloc ?? null,
  };
  const probe = planInterpolate(base);
  if (probe.usable === 0) { showAlert(t("interp.needTwo")); return false; }
  if (probe.stairs && !(await showConfirm(t("interp.stairsWarn")))) return false;
  const v = await interpolateDialog(kinds, ctx.scope);
  if (!v) return false;
  // Glissando quantises onto the song's OWN notation, so the notes a glide
  // passes through are the ones the grid can spell — in a 19-TET song it steps
  // in 19-TET, and in Raw (no table at all) there is no grid and it falls back
  // to the continuous curve.
  const preset = store.pitchPreset;
  const plan = planInterpolate({
    ...base, shape: v.shape, dither: v.dither, pitchMode: v.pitchMode,
    collapse: probe.stairs,
    snapNote: (note) => Math.min(Math.max(note - gridDelta(note, preset), 0x20), 0xffff),
  });
  if (!plan.writes.length) { showAlert(t("interp.nothing")); return false; }
  store.undo.apply(setCellsBytesOp(store.songIndex, plan.writes));
  return true;
}

/** The interpolation dialog. The pitch-mode row appears only for the note
 *  column, and it is what can grey the dither out: glissando lands on the
 *  notation's degrees, and there is nothing between two of those to round
 *  towards. Resolves {shape, pitchMode, dither} or null. */
export async function interpolateDialog(kinds, scope) {
  const isNote = kinds.includes("note");
  const fields = [
    // The curve names are the OPTION text and their descriptions are the
    // value-keyed hint underneath: a closed <select> is as wide as its longest
    // option, so a sentence in there sets the width of the whole dialog.
    { name: "shape", label: t("interp.shape"), type: "select", value: "linear",
      options: INTERP_SHAPES.map((k) => ({ value: k, label: t(`interp.shape.${k}`) })),
      hints: Object.fromEntries(INTERP_SHAPES.map((k) => [k, t(`interp.shapeDesc.${k}`)])) },
  ];
  if (isNote) {
    fields.push({ name: "pitchMode", label: t("interp.pitchMode"), type: "select",
      value: "continuous",
      options: PITCH_MODES.map((k) => ({ value: k, label: t(`interp.pitch.${k}`) })),
      hint: t("interp.pitchHint") });
  }
  fields.push({ name: "dither", label: t("interp.dither"), type: "checkbox", value: false,
    hint: t("interp.ditherHint"),
    ...(isNote ? { enabledWhen: { field: "pitchMode", not: "glissando" } } : {}) });
  const result = await showModal({
    title: t("interp.title"),
    body: t(kinds.length > 1 ? "interp.bodyPair" : `interp.body.${kinds[0]}`, { scope }),
    fields,
    okLabel: t("common.apply"),
  });
  if (!result) return null;
  const pitchMode = result.pitchMode ?? "continuous";
  return {
    shape: result.shape ?? "linear",
    pitchMode,
    dither: pitchMode === "glissando" ? false : !!result.dither,
  };
}

/**
 * Open the same Panner the toolbox opens, reading its starting position off the
 * anchor cell — but writing to the whole block. Its four buttons each produce
 * ONE answer (a placement, a target, a slide speed, a column position), so
 * every cell in the block gets that same answer in one undo step, which is what
 * a `Z` slide wants anyway: it has to be re-issued on every row it moves over.
 */
async function pannerTool(ctx) {
  const { store, cells, anchor } = ctx;
  const cell = store.doc.patternAt(store.songIndex, anchor.pat)?.[anchor.row];
  if (!cell) return false;
  const { showPanner } = await import("./popups/panner.js");
  let changed = false;
  await showPanner(store, {
    sub: SUB_PAN,
    channel: anchor.channel,
    rowLabel: anchor.rowLabel,
    wide: store.doc.wideCells === true,
    cell,
    apply: (fields) => {
      store.undo.apply(setCellsFieldsOp(store.songIndex, cells, fields));
      changed = true;
    },
  });
  return changed;
}

/** The byte the effect column in play starts at in a cell — 5, or 10 for the
 *  second effect (§5.5) — or 0 where the cell has no such column. */
function fxSlot(ctx) {
  if (ctx.cols?.[0] !== COL_FX2) return 5;
  return ctx.store.doc.wideCells === true ? 10 : 0;
}

/** One cell's bytes. A pattern a cue names but nobody has edited yet reads as
 *  the empty one it shows as. */
function cellBytesAt(store, pat, row) {
  const cell = (store.doc.patternAt(store.songIndex, pat) ?? store.doc.emptyPattern())[row];
  return cell ? cellToBytes(cell, store.doc.wideCells === true) : null;
}

/** The effect the block's first cell holds in `slot`, as {op, lo, hi}. */
function anchorFx({ store, anchor }, slot) {
  const b = anchor && anchor.pat >= 0 ? cellBytesAt(store, anchor.pat, anchor.row) : null;
  return b ? { op: b[slot], lo: b[slot + 1], hi: b[slot + 2] } : { op: 0, lo: 0, hi: 0 };
}

/** Write one effect, opcode and argument, into `slot` of every cell, as one
 *  undo step. True when a cell changed. */
function writeFx({ store, cells }, slot, op, lo, hi) {
  const writes = [];
  for (const { pat, row } of cells) {
    const bytes = cellBytesAt(store, pat, row);
    if (!bytes) continue;
    if (bytes[slot] === op && bytes[slot + 1] === lo && bytes[slot + 2] === hi) continue;
    bytes[slot] = op; bytes[slot + 1] = lo; bytes[slot + 2] = hi;
    writes.push({ pat, row, bytes });
  }
  if (!writes.length) return false;
  store.undo.apply(setCellsBytesOp(store.songIndex, writes));
  return true;
}

/** An effect as the documents write it: `J $0555`, the space unbreakable. */
const effectText = (op, arg) =>
  `${FX_INFO[op].l}\u00a0$${arg.toString(16).toUpperCase().padStart(4, "0")}`;

/** What a typed tempo means: whole BPM within what `T` can set, or null for
 *  text that is no number. */
function typedBpm(text) {
  const n = parseFloat(text);
  return Number.isFinite(n) ? Math.max(BPM_SET_LO, Math.min(BPM_HI, Math.round(n))) : null;
}

/**
 * Set BPM (item 478): type the tempo, get the `T` that sets it. Past 280 BPM
 * the argument is a prefix and a remainder (TAUD_NOTE_EFFECTS.md §T), so the
 * dialog does the sum and shows the command beside the number. It starts from
 * the tempo the first cell sets already, else from the song's own.
 */
async function setBpmTool(ctx) {
  const slot = fxSlot(ctx);
  if (!slot) return false;
  const now = anchorFx(ctx, slot);
  const seed = (now.op === OP_T && tempoOfArg(now.lo, now.hi)) || ctx.store.song.bpm;
  const command = (text) => {
    const bpm = typedBpm(text);
    if (bpm === null) return "";
    const [lo, hi] = tempoArg(bpm);
    return effectText(OP_T, (hi << 8) | lo);
  };
  const result = await showModal({
    title: t("setbpm.title"),
    body: t("setbpm.body", { scope: ctx.scope }),
    fields: [
      { name: "bpm", label: t("proj.bpm"), type: "number", value: Math.max(BPM_SET_LO, seed),
        min: BPM_SET_LO, max: BPM_HI, select: true, ann: command,
        hint: t("setbpm.hint", { lo: BPM_SET_LO, hi: BPM_HI }) },
    ],
    okLabel: t("common.apply"),
  });
  const bpm = result ? typedBpm(result.bpm) : null;
  return bpm === null ? false : writeFx(ctx, slot, OP_T, ...tempoArg(bpm));
}

/** A typed interval: a whole number is steps of the tuning, and `386c`, `5/4`,
 *  `[-2 0 1>` and `$155` (65536-TET steps) are what they are in every pitch field. Null for
 *  anything else — `1.5` is no number of steps. */
export function typedInterval(text) {
  const s = String(text ?? "").trim();
  if (/^[+-]?\d+$/.test(s)) return { steps: Number(s) };
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = parsePitchText(s, "units", 65536);
  return Number.isFinite(n) ? { units: n / 16 } : null;
}

/** …and back: an offset a `J` holds as the text that writes it again — steps
 *  where it is a whole number of them, else cents. The long form's 1 is how it
 *  says nothing. */
function intervalText(offset, note, preset) {
  if (offset === 0 || offset === 1) return "0";
  const steps = stepsOfOffset(offset, note, preset);
  return steps !== null ? String(steps) : `${centsOfUnits(offset).toFixed(CENTS_DIGITS)}c`;
}

/** The block's cells as planArpeggio reads them: each with the note sounding
 *  there — its own, or the last one above it on its lane — and that note's
 *  notation, found by walking every lane down from what it came in with. */
function arpeggioCells(ctx) {
  const { store, cells, lanes, laneChs, leadInsts, leadNotes } = ctx;
  const found = new Map();
  (lanes ?? []).forEach((lane, k) => {
    let note = leadNotes?.[k] ?? 0, inst = leadInsts?.[k]?.[0] ?? 0;
    for (const at of lane) {
      if (!at) continue;
      const rows = store.doc.patternAt(store.songIndex, at.pat);
      const own = rows?.[at.row]?.note ?? 0;
      if (own >= 0x20) note = own;
      inst = runningInst(store, rows, at.row) || inst;
      const key = `${at.pat}:${at.row}`;
      if (found.has(key)) continue; // one pattern on two lanes: one cell to write
      const bytes = cellBytesAt(store, at.pat, at.row);
      if (bytes) {
        found.set(key, { pat: at.pat, row: at.row, bytes, note, ch: laneChs?.[k] ?? -1,
          preset: store.notationFor(laneChs?.[k] ?? -1, inst), interrupt: own >= 0x10 && own < 0x20 });
      }
    }
  });
  return cells.map((c) => found.get(`${c.pat}:${c.row}`)).filter(Boolean);
}

/** The effect column an arpeggio over `cols` belongs to: the first the band
 *  covers, as a cell's byte offset, or 0 when it covers neither. */
const arpeggioSlot = (cols) => (cols?.includes(COL_FX) ? 5 : cols?.includes(COL_FX2) ? 10 : 0);

/**
 * Arpeggio (items 484, 490): type two intervals up or down from the note, get the `J` that
 * plays them — `J $xxyy` for steps up in a tuning whose steps are whole bytes,
 * else `J $xxxx : $yyyy` across both effect columns (doc/arpeggio.js has the
 * rule). Steps are counted from the note each cell sounds, in that note's own
 * notation. Opened on an arpeggio it starts from the intervals that one holds.
 */
async function arpeggioTool(ctx) {
  const { store } = ctx;
  const slot = arpeggioSlot(ctx.cols);
  if (!slot || store.doc.wideCells !== true) return false;
  const cells = arpeggioCells(ctx);
  if (!cells.length) return false;
  const { pat, row, note, preset } = cells[0];
  const firstCell = store.doc.patternAt(store.songIndex, pat)?.[row];
  const now = firstCell ? arpOffsets(firstCell, true, { j: 0, jExt1: 0, jExt2: 0 }) : null;
  const seed = (i) => (now && (now[0] || now[1]) ? intervalText(now[i], note, preset) : "");
  const plan = (v) => {
    const intervals = [typedInterval(v.second), typedInterval(v.third)];
    return intervals.includes(null) ? { error: "read" } : planArpeggio(cells, intervals, slot);
  };
  const cents = (text) => {
    const iv = typedInterval(text);
    const units = iv ? Math.round(intervalUnits(iv, note, preset)) : NaN;
    return Math.abs(units) <= 0xffff ? centsText(units || 0) : "";
  };
  const result = await showModal({
    title: t("arp.title"),
    body: t("arp.body", { scope: ctx.scope }),
    fields: [
      { name: "second", label: t("arp.second"), value: seed(0), ann: cents, select: true },
      { name: "third", label: t("arp.third"), value: seed(1), ann: cents,
        hint: t("arp.hint", { notation: preset.name }) },
    ],
    preview: (v) => {
      const p = plan(v);
      if (p.error) return { text: t(`arp.${p.error}`), ok: false };
      const texts = p.commands.map((c) => effectText(OP_J, c.arg) +
        (c.ext === null ? "" : ` ${effectText(OP_COLON, c.ext)}`));
      const lines = [texts.every((x) => x === texts[0]) ? texts[0] : t("arp.each", { command: texts[0] })];
      if (p.lost > 0) lines.push(t("arp.lost", { n: p.lost }));
      return { text: lines.join("\n"), warn: p.interrupts > 0 ? t("arp.interrupts", { n: p.interrupts }) : "" };
    },
    okLabel: t("common.apply"),
  });
  if (!result) return false;
  const { commands, writes, error } = plan(result);
  if (error || !writes.length) return false;
  store.undo.apply(setCellsBytesOp(store.songIndex, writes));
  // The `:` goes into the second effect column: bring it out where it is hidden.
  if (commands.some((c) => c.ext !== null)) ctx.showFx2?.([...new Set(cells.map((c) => c.ch))]);
  return true;
}

/**
 * Fill (item 259): one effect, opcode AND argument, into every cell of the
 * block's effect column — the Cues view's "Fill with command…" for notes. The
 * dialog starts from the block's first cell, and "(none)" clears the column.
 * Like Interpolate it writes through patterns a cue names but nobody has
 * edited yet (setCellsBytesOp materialises them), since filling one in is not
 * a no-op.
 */
async function fxFillTool(ctx) {
  const slot = fxSlot(ctx);
  if (!slot) return false;
  const seed = anchorFx(ctx, slot);
  const ops = fxChoices(ctx.store.doc.articulations(), seed.op);
  const seedOp = ops.some((o) => o.op === seed.op) ? seed.op : 0;
  const seedArg = seedOp ? seed.lo | (seed.hi << 8) : 0;
  const result = await showModal({
    title: t("fxfill.title"),
    body: t("fxfill.body", { scope: ctx.scope }),
    fields: [
      { name: "op", label: t("fxfill.effect"), type: "select", value: String(seedOp),
        options: [{ value: "0", label: t("fxfill.none") },
          ...ops.map((o) => ({ value: String(o.op), label: o.label }))],
        hints: Object.fromEntries([["0", t("fxfill.noneHint")],
          ...ops.map((o) => [String(o.op), o.hint])]) },
      { name: "arg", label: t("fxfill.arg"),
        value: seedArg.toString(16).toUpperCase().padStart(4, "0"),
        enabledWhen: { field: "op", not: "0" } },
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return false;
  const op = parseInt(result.op ?? "0", 10) & 0xff;
  const argStr = String(result.arg ?? "").replace(/^\$/, "").trim();
  const arg = op === 0 ? 0 : (parseInt(argStr || "0", 16) || 0) & 0xffff;
  return writeFx(ctx, slot, op, arg & 0xff, arg >>> 8);
}

/** Write an effect opcode across the cells, keeping each one's argument — the
 *  same thing the command palette's opcode chooser does, generalised to a
 *  block. `second` aims it at the wide cell's effect 2 (byte 10, §5.5), which
 *  only exists there. */
function applyQuickFx(ctx, op, second = false) {
  const wide = ctx.store.doc.wideCells === true;
  if (second && !wide) return false;
  const slot = second ? 10 : 5;
  return applyCellBytes(ctx, (bytes) => {
    if (bytes[slot] === op) return false;
    bytes[slot] = op;
    return true;
  });
}

/** The volume tool's dialog. Shared with the Patterns toolbar so the two
 *  routes to it ask the same question. Resolves {mult, add} or null. */
export async function volumeDialog(store, scope, titleArg) {
  const wide = store.doc?.wideCells === true;
  const result = await showModal({
    title: t("pat.volModalTitle", { pat: titleArg }),
    body: t("pat.volBody", { scope }),
    fields: [
      { name: "mult", label: t("pat.multiply"), type: "number", value: 1, min: -8, max: 8 },
      // The volume column is 6-bit in v2 and a whole byte in v3 (§5.5), so the
      // offset's range has to follow the format or the same number means a
      // quarter of the move.
      { name: "add", label: t("pat.add"), type: "number", value: 0,
        min: wide ? -255 : -63, max: wide ? 255 : 63 },
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return null;
  const mult = parseFloat(result.mult ?? "1");
  const add = parseInt(result.add || "0", 10) | 0;
  return mult === 1 && add === 0 ? null : { mult, add };
}

/** The panning tool's dialog. Resolves {mult, add} or null. */
export async function panDialog(store, scope, titleArg) {
  const wide = store.doc?.wideCells === true;
  const result = await showModal({
    title: t("pat.panModalTitle", { pat: titleArg }),
    body: t("pat.panBody", { scope }),
    fields: [
      { name: "mult", label: t("pat.widen"), type: "number", value: 1, min: -4, max: 4 },
      // v3's panning column is a 9-bit angle, so a shift can be up to a whole
      // turn rather than the width of the front arc.
      { name: "shift", label: t("pat.shift"), type: "number", value: 0,
        min: wide ? -511 : -63, max: wide ? 511 : 63 },
    ],
    okLabel: t("common.apply"),
  });
  if (!result) return null;
  const mult = parseFloat(result.mult ?? "1");
  const add = parseInt(result.shift || "0", 10) | 0;
  return mult === 1 && add === 0 ? null : { mult, add };
}

/** The transpose dialog's fields — shared with the Project tab's song-wide
 *  transpose so the two can never offer different things. The fine unit
 *  follows the song's tuning; the mode picks a plain chromatic shift or a
 *  HARMONIC one (core/tuning/harmonise.js), where the fine amount is how far
 *  the base note — the first of the passage — moves, and every other note
 *  moves the same number of steps along the scale it is in. */
export function transposeFields(store) {
  const units = transposeUnitKeys(store.pitchPreset);
  const harmonicOnly = { field: "mode", is: "harmonic" };
  // Raw ignores the tuning system, so the notation's two units give way to ONE
  // field: the shift in 65536-TET steps, with the cents it makes beside it. A
  // song whose notation has no table at all starts there.
  const notRaw = { field: "raw", is: false };
  const rawNotation = !store.pitchPreset || store.pitchPreset.table.length === 0;
  return [
    { name: "fine", label: t(units.fine), type: "number", value: 0, min: -4096, max: 4096, shownWhen: notRaw },
    { name: "coarse", label: t(units.coarse), type: "number", value: 0, min: -10, max: 10, shownWhen: notRaw },
    { name: "steps", label: t("pat.rawSteps"), value: 0, map: stepsMap(), ann: stepsCentsText,
      hint: t("pat.rawStepsHint"), shownWhen: { field: "raw", is: true } },
    { name: "mode", label: t("pat.trMode"), type: "select", value: "chromatic", enabledWhen: notRaw,
      options: [
        { value: "chromatic", label: t("pat.trModeChromatic") },
        { value: "harmonic", label: t("pat.trModeHarmonic") },
      ],
      hints: { chromatic: t("pat.trModeChromaticHint"), harmonic: t("pat.trModeHarmonicHint") } },
    { name: "policy", label: t("pat.trPolicy"), type: "select", value: HARMONISE_DEFAULTS.policy,
      options: CHROMATIC_POLICIES.map((p) => ({ value: p, label: t(`pat.trPolicy.${p}`) })),
      hints: Object.fromEntries(CHROMATIC_POLICIES.map((p) => [p, t(`pat.trPolicyHint.${p}`)])),
      enabledWhen: harmonicOnly },
    { name: "avoidClashes", label: t("pat.trAvoidClashes"), type: "checkbox",
      value: HARMONISE_DEFAULTS.avoidClashes, hint: t("pat.trAvoidClashesHint"), enabledWhen: harmonicOnly },
    { name: "raw", label: t("pat.unitRaw"), type: "checkbox", value: rawNotation },
  ];
}

/** Read the transpose fields back: {fine, coarse, raw, harmonic, policy,
 *  avoidClashes}, or null when nothing would move. A Raw shift comes back as
 *  `fine` in 4096-TET units carrying sixteenths (the 65536-TET steps ÷ 16),
 *  `coarse` 0 — the arithmetic transposePatternNotes does without a table. */
export function parseTransposeFields(result) {
  if (!result) return null;
  const policy = CHROMATIC_POLICIES.includes(result.policy) ? result.policy : HARMONISE_DEFAULTS.policy;
  if (result.raw) {
    const steps = Math.round(Number(result.steps) || 0);
    if (steps === 0) return null;
    return { fine: steps / 16, coarse: 0, raw: true, harmonic: false, policy, avoidClashes: result.avoidClashes !== false };
  }
  const fine = parseInt(result.fine || "0", 10) | 0;
  const coarse = parseInt(result.coarse || "0", 10) | 0;
  if (fine === 0 && coarse === 0) return null;
  return {
    fine, coarse,
    raw: !!result.raw,
    harmonic: result.mode === "harmonic" && fine !== 0,
    policy: CHROMATIC_POLICIES.includes(result.policy) ? result.policy : HARMONISE_DEFAULTS.policy,
    avoidClashes: result.avoidClashes !== false,
  };
}

/** The transpose dialog — its unit labels follow the song's tuning, and the
 *  raw checkbox bypasses notation entirely for a straight shift in 65536-TET
 *  steps (one field in place of fine and coarse), the same arithmetic the
 *  "Raw format" preset already does, on demand rather than by switching notation.
 *  Resolves the parseTransposeFields shape or null. */
export async function transposeDialog(store, scope, titleArg) {
  const result = await showModal({
    title: t("pat.transposeModalTitle", { pat: titleArg }),
    body: t("pat.transposeBody", { scope }),
    fields: transposeFields(store),
    okLabel: t("common.apply"),
  });
  return parseTransposeFields(result);
}

/** A scale root as text, in the song's own notation: "E♭", "C𝄲", a Shi'er lü
 *  character, or the degree number where the notation has no symbols. */
function rootName(preset, root) {
  const sym = (preset?.interval === 0 ? pitchTablePresets[120] : preset)?.sym;
  const tok = sym?.[root];
  if (!tok) return String(root);
  if (tok.length === 1) return tok;
  const acc = { "-": "", "#": "\u266f", b: "\u266d", t: "\ud834\udd32", p: "\ud834\udd33", x: "\ud834\udd2a", B: "\ud834\udd2b" }[tok[2]] ?? tok[2];
  const tick = { u: "\u2191", d: "\u2193", U: "\u21c8", D: "\u21ca" }[tok[0]] ?? "";
  return tick + tok[1] + acc;
}

/**
 * Run a harmonic transpose over the cells `select(pat, row)` picks, as ONE
 * undo step, then say what it found: the scale the base note was read in and
 * how many steps that made — or, when no scale could hold the request, that
 * it fell back to a plain chromatic shift.
 */
export function applyHarmonicTranspose(store, preset, percSlots, select, v) {
  const beats = store.beats?.() ?? { pri: 4, sec: 16 };
  let report = null;
  store.undo.apply(bulkNotesOp(store.songIndex, (song) => {
    const out = harmoniseSongNotes(song, preset, percSlots, select, {
      fine: v.fine, coarse: v.coarse, policy: v.policy, avoidClashes: v.avoidClashes,
      rowsPerBeat: beats.pri, barRows: beats.sec,
    });
    report = out.report;
    return out.changes;
  }));
  const text = report ? harmonicReportText(report, preset) : null;
  if (!text) return;
  const b = showBanner({ text, actions: [{ label: t("common.ok") }] });
  setTimeout(() => b.close(), 10000);
}

/** One scale, as the banner names it: "diatonic (major) on G". */
function scaleText(s, preset) {
  if (s.family === "observed") return t("pat.trScale.observed");
  return t("pat.trScaleOn", {
    scale: t(`pat.trScale.${s.family.startsWith("mos") ? "mos" : s.family}`, { n: s.size }),
    root: rootName(preset, s.root),
  });
}

/** What the banner says after a harmonic transpose: the key(s) the passage was
 *  read in — "G major → A♭ major", the brief chord-scale detours counted rather
 *  than listed — the scale steps the request made, and how many notes moved off
 *  a clash; or, when it fell back to a plain shift, why. */
export function harmonicReportText(report, preset) {
  const keys = (report.keys?.length ? report.keys : report.baseScale ? [report.baseScale] : [])
    .map((k) => scaleText(k, preset));
  const path = keys.length > 4 ? [...keys.slice(0, 4), "\u2026"].join(" \u2192 ") : keys.join(" \u2192 ");
  if (report.fallback === "noPitchSet") return null;
  if (report.fallback) return t(`pat.trFallback.${report.fallback}`, { key: path });
  if (!keys.length) return null;
  return t("pat.trReport", {
    keys: path, k: report.k, detours: report.detours ?? 0, adjusted: report.adjusted,
  });
}

/** The preset a transpose should actually compute against: the raw checkbox
 *  swaps in the "Raw format" preset (an empty table), which makes
 *  transposePatternNotes take its no-table branch — a straight shift by the
 *  65536-TET steps typed, regardless of the song's real notation. */
export function transposePresetFor(store, v) {
  return v.raw ? pitchTablePresets[0] : store.pitchPreset;
}

/** The change-instrument dialog. `withSongScope` adds the Patterns toolbar's
 *  "every pattern in the song" option, which a block tool has no business
 *  offering. Resolves {from, to, target} or null. */
export async function instrumentDialog(scope, titleArg, withSongScope = false) {
  const fields = [
    { name: "from", label: t("pat.instFrom"), type: "text", value: "",
      placeholder: t("pat.instAll") },
    { name: "to", label: t("pat.instTo"), type: "text", value: "" },
  ];
  if (withSongScope) {
    fields.push({ name: "target", label: t("pat.instScope"), type: "select", value: "here",
      options: [
        { value: "here", label: t("pat.instScopeHere", { scope }) },
        { value: "song", label: t("pat.instScopeSong") },
      ] });
  }
  const result = await showModal({
    title: t("pat.instModalTitle", { pat: titleArg }),
    body: t("pat.instBody", { scope }),
    fields,
    okLabel: t("common.apply"),
  });
  if (!result) return null;
  const fromStr = (result.from ?? "").trim();
  return {
    from: fromStr === "" ? null : (parseInt(fromStr, 16) & 0xff),
    to: parseInt((result.to ?? "").trim() || "0", 16) & 0xff,
    target: result.target ?? "here",
  };
}

async function volumeTool(ctx) {
  const v = await volumeDialog(ctx.store, ctx.scope, ctx.scope);
  if (!v) return false;
  return applyCellBytes(ctx, (bytes, wide) => scaleVolumeAt(bytes, 0, wide, v.mult, v.add));
}

async function panTool(ctx) {
  const v = await panDialog(ctx.store, ctx.scope, ctx.scope);
  if (!v) return false;
  return applyCellBytes(ctx, (bytes, wide) => transformPanAt(bytes, 0, wide, v.mult, v.add));
}

async function instrumentTool(ctx) {
  const v = await instrumentDialog(ctx.scope, ctx.scope);
  if (!v) return false;
  return applyCellBytes(ctx, (bytes, wide) => changeInstrumentAt(bytes, 0, wide, v.from, v.to));
}

/**
 * Transpose the listed cells. Grouped by pattern because the note maths needs
 * the RUNNING instrument to know what is percussion, and that is only knowable
 * by walking a pattern from row 0 — the block's own rows are not enough. One
 * bulkNotesOp, so it is one undo step however many patterns it touched.
 */
async function transposeTool(ctx) {
  const { store, cells } = ctx;
  const v = await transposeDialog(store, ctx.scope, ctx.scope);
  if (!v) return false;
  const preset = transposePresetFor(store, v);
  const perc = percussionSlots(store.doc);
  const byPattern = new Map();
  for (const { pat, row } of cells) {
    if (!byPattern.has(pat)) byPattern.set(pat, new Set());
    byPattern.get(pat).add(row);
  }
  for (const pat of byPattern.keys()) store.doc.ensurePattern(store.songIndex, pat);
  if (v.harmonic) {
    applyHarmonicTranspose(store, preset, perc, (pat, row) => byPattern.get(pat)?.has(row) === true, v);
    return true;
  }
  store.undo.apply(bulkNotesOp(store.songIndex, (song) => {
    const changes = [];
    for (const [pat, rows] of byPattern) {
      // Each lane and instrument moves by its own notation's degrees (item 374).
      const own = transposeNotations(store, pat, v.raw ? preset : null);
      changes.push(...transposePatternNotes(song, pat, own.preset, perc,
        v.fine, v.coarse, 0, Infinity, (row) => rows.has(row), own.presetFor));
    }
    return changes;
  }));
  return true;
}
