// Timeline view (F1) — the multi-voice pattern grid across the whole song,
// canvas-rendered and row-virtualised. M5 scope: read-only navigation, follow
// mode, per-lane VU/pan header meters, cue-boundary gutter. Feature
// reference: taut.js VIEW_TIMELINE.

import { PATTERN_EMPTY, VOLUME_MAX, VOLUME_MAX_WIDE } from "../../../core/engine/constants.js";
import {
  AZIMUTH_TURN, ELEVATION_QUARTER, SURROUND_SPATIAL, lateralProjection,
} from "../../../core/engine/spatial.js";
import { hex2, hex4, fxColonWarns } from "../notenames.js";
import { paintNoteCell, paintVolPanCell, paintFxCell, paintArgs, monoPalette, beginArgs, endArgs } from "../cellpaint.js";
import { paintLaneScope, makeScopeState } from "../lanescope.js";
import {
  interpretEditKey, capKey, rawNoteView, SUB_NOTE, SUB_INST, SUB_VOL, SUB_PAN, SUB_FX_OP, SUB_FX_ARG,
  SUB_FX2_OP, SUB_FX2_ARG, COL_NOTE, COL_FX, COL_FX2, lastSub,
  subPositions, subCharPos, charToSub, cellChars, cellGeom, PAN_CHARS_WIDE, NOTE_PREFIX_CHARS,
  lookahead, wheelStep, stepNoteCell,
  colsForSubs, subToCol, ALL_COLS, colCharRange, subIsEmpty,
  volPanStep, volPanState, elevationStep, nudgeColumns, nudgeCursor, gridStepRow,
} from "../edit.js";
import { setCellOp, setCellsBytesOp, setCellsEachOp, setCuesOp } from "../../doc/ops.js";
import { dittoGhosts } from "../../doc/ditto.js";
import { rowShiftWrites } from "../../doc/rowshift.js";
import { planNewPatternNumbers } from "../../doc/cleanup.js";
import { instrumentBefore, noteBefore } from "../../doc/instcontext.js";
import { createBendSim, createRowClock, bendContext } from "../../doc/bendghosts.js";
import {
  makeBlock, blockCell, cellToBytes, emptyCellBytes, overlayCols, pasteColumns, insertPasteRows,
  fxPasteRemap, remapFxBytes, EVERY_COL,
} from "../../doc/clipboard.js";
import { themeColors } from "../theme.js";
import { canvasFont, canvasCodeFont } from "../fonts.js";
import { unescapeName } from "../../../core/format/names.js";
import { paintSpatialDot } from "../spatialdot.js";
import { showContextMenu } from "../components/contextmenu.js";
import { LongPress, longPressable, paintPerimeterGauge } from "../longpress.js";
import {
  clipboardItems, channelItems, newPatternItem, insertChannelAt,
  patternSlotItems, isPatternSlotItem, moveSlots, duplicateSlots, deleteSlots,
  openMenuAtCursor, lastLaneFrom,
  muteItems, runMuteItem, fx2Items, runFx2Item,
} from "../gridmenu.js";
import { blockToolItems, runBlockTool, isBlockTool, toolColumn } from "../blocktools.js";
import { rowBandItems, cueItems, beatItems, songItems, runRowTool, isRowTool, canSplitAt } from "../rowtools.js";
import { laneVolumeCell, lanePanCell } from "../lanestate.js";
import {
  plotSeries, plotGeometry, paintPitchPlot, paintPitchTab, arpOffsets, plotNote,
} from "../pitchplot.js";
import {
  CELLS_FULL, CELLS_ONE, CELLS_MINI, EL_NOTE, EL_FX, EL_FX2, EL_VOL, EL_PAN, EL_INST, SLOT_A_CHARS,
  narrowCellChars, cellPresence, narrowShown, narrowOrigins, narrowWalk, narrowResolve,
  narrowCaret, narrowCharToSub, narrowParts, narrowPartOf, narrowPartCols, narrowPartChars,
} from "../narrowcell.js";
import { t } from "../i18n.js";
import { lyricContinues } from "../../doc/lyrics.js";
import { laneNotationItems, pickLaneNotation } from "../notationpick.js";
import { cellNotation, entryNotation } from "../notationat.js";
import { beatRank } from "../barsbeats.js";
import { uiDpr, localPoint, clientPoint } from "../zoom.js";

/** Below this a source is silent (a muted lane's): no mark (master strip, Panner: 0.002). */
const MIN_AUDIBLE = 0.002;
const FONT_PX = 13; // family comes from --cv-font via fonts.js
const CHAR_W = 7.9;
const ROW_H = 16;
// header: [voxnum·note+inst·patNum] / VU / pan / lane state / patName
const HEADER_H = 72;
const RADAR_H = 44;    // extra height when the surround radar is expanded (#998.6)
const SCOPE_H = 40;    // …and when the lane wavescopes are on (item 358)
/** Where the band below the lane state starts (the radar, then the scope). */
const BAND_Y = 57;
const GUTTER_W = 76;   // "cue:row | absrow"
/** The "no ghosts here" map: shared, frozen, and indexing it gives undefined
 *  exactly as a real map's uncovered rows do. */
const EMPTY_GHOSTS = Object.freeze([]);
// A lane column's width follows the cell (edit.js cellGeom): the format, the
// song's surround model (the wide panning column is 3, 4 or 6 characters) and
// whether the lane shows its SECOND effect — which is why the strips are not
// all the same width.
const colWFull = (wide, fx2, surround) => Math.ceil(cellChars(wide, fx2, surround) * CHAR_W) + 10;
// The narrow cells (item 254): two slots, or one. Every lane is the same
// width again in them — the second effect, where shown, takes its turn in
// slot A rather than a group of its own.
const colWNarrow = (mode, wide) => (mode === CELLS_MINI ? MINI_COL_W : Math.ceil(narrowCellChars(mode, wide) * CHAR_W) + 10);
/** The header row the lane state sits on, which a one-slot lane has no room
 *  for — its header is that much shorter. */
const LANE_ROW_H = 16;
// Mini Mode (item 357): a row's height and a lane's width, in pixels.
const MINI_ROW_H = 3;
const MINI_COL_W = 52;
/** Mini Mode's column marks, right of the pitch plot: [sentinel][vol][pan][fx]. */
const MINI_MARK_W = 2;
const MINI_MARKS_W = 4 * (MINI_MARK_W + 1);
const CHAN_STEP_PX = 120; // ≈ one mouse-wheel notch; horizontal scroll's "one lane" reference

export class TimelineView {
  constructor(store, canvas) {
    this.store = store;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.scrollRow = 0;   // top visible absolute row (fractional while wheeling or follow-scrolling)
    this._wheelRem = 0;   // leftover row-units between wheel notches (see wheel listener below)
    this.scrollCh = 0;    // leftmost visible lane
    this._wheelChRem = 0; // leftover lane-units between horizontal wheel events
    // Whether Follow moves THIS copy (item 381): its pane's own Follow, which
    // the shell (app.js) hands every shown view before its frame.
    this.followsPlayback = true;
    // The cell width this copy shows (item 254, per copy since item 381): two
    // Timelines can be one in full cells, one in mini. A new copy starts on
    // the width chosen last (store.timelineCells, which the browser keeps);
    // the Cells button reads and steps the active copy's.
    this.cells = store.timelineCells | 0;
    this.map = null;      // songMap cache
    this.needsRedraw = true;
    this.lastPlayRow = -1; // remembered so resize() can repaint synchronously
    this.sel = null;       // block selection {aRow, aCh, aSub, row, ch, sub, whole?} (absolute rows/lanes)
    this._drag = null;     // active pointer-drag anchor {aRow, aCh}
    this._troughDrag = null; // active row-band drag down the trough {aRow}
    this._ghosts = new Map(); // per-frame memos, replaced at the top of draw()
    this._hasFx2 = new Map();
    // Bend-ghost chains, one per lane, and NOT per-frame: a bend crosses a
    // pattern boundary, so each chain is a running simulation of that
    // lane's whole cue sequence and the maps it has produced so far. It is
    // extended as far down the song as the view needs and thrown away when
    // anything the simulation reads changes (dropBends).
    this._bends = new Map();
    // …and the ROW CLOCK they all run on (clockFor): how long each row is,
    // which the engine decides from every lane's A / S $6x / S $Ex at once.
    // One for the song, built down the cue list the same way.
    this._clock = null;
    // Absolute-pitch plots (item 198.5), one per lane, indexed by ABSOLUTE
    // song row. Unlike the bend chains these need no incremental machinery —
    // a plot reads notes and nothing else, so a lane's whole series is one
    // cheap walk of the cue list, built the first time it is drawn and thrown
    // away by the same events that drop the bends.
    this._plots = new Map();
    this._plotPreset = null;

    store.on("doc", () => {
      this.map = null; this.scrollRow = 0; this.scrollCh = 0; this.sel = null;
      this.dropBends(); this.resetScopes(); this.invalidate();
    });
    store.on("edit", () => { this.map = null; this.dropBends(); this.invalidate(); });
    store.on("cursor", () => this.invalidate());
    store.on("mutes", () => this.invalidate());
    store.on("notation", () => this.invalidate()); // a lane's own notation (item 374)
    // Showing/hiding a second effect changes a strip's WIDTH and its cursor
    // walk, so the cursor may be standing on a sub-column that just vanished.
    store.on("fx2", () => { this.clampCursorSub(); this.invalidate(); });

    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      // Horizontal = Shift+wheel (which reports its delta in deltaX on most
      // platforms) OR a genuinely horizontal gesture (touchpad swipe / tilt
      // wheel: deltaX dominant). Read the delta off the axis that applies.
      const horiz = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const d = horiz ? (e.deltaX !== 0 ? e.deltaX : e.deltaY) : e.deltaY;
      // Over a lane's wavescope (item 358) the wheel moves its trigger mark:
      // up/right moves it right, a twentieth of the scope a notch.
      const band = this.scopeBand();
      if (band) {
        const p = localPoint(canvas, e);
        const ch = p.y >= band.y0 && p.y < band.y1 ? this.channelAt(p.x) : -1;
        if (ch >= 0) {
          const { step, remainder } = wheelStep(this._wheelScopeRem ?? 0, -d / CHAN_STEP_PX, 1);
          this._wheelScopeRem = remainder;
          if (step !== 0) this.moveScopeTrig(ch, this.scopeTrig(ch) + step / 20);
          return;
        }
      }
      // Record mode: wheel over the CURSOR cell increments/decrements the
      // hovered column (wheel up = +1); elsewhere the wheel scrolls. Horizontal
      // always means "scroll lanes" — never a cell edit.
      // Never wheel-edit mid drag-selection — then the wheel only scrolls (item 57).
      if (!horiz && this.store.record && this._drag === null &&
          this.wheelEdit(e, d < 0 ? 1 : -1)) return;
      if (horiz) {
        const { step, remainder } = wheelStep(this._wheelChRem, d / CHAN_STEP_PX, 1);
        this._wheelChRem = remainder;
        if (step !== 0) {
          this.scrollCh = clampInt(this.scrollCh + step, 0, this.maxScrollCh());
          this.invalidate();
        }
      } else {
        const { step, remainder } = wheelStep(this._wheelRem, d / this.rowH());
        this._wheelRem = remainder;
        if (step !== 0) this.scrollBy(step);
      }
    }, { passive: false });

    canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
    canvas.addEventListener("pointerup", (e) => this.onPointerUp(e));
    canvas.addEventListener("pointercancel", () => this.hold.cancel());
    canvas.addEventListener("contextmenu", (e) => this.onContextMenu(e));

    // Press-and-hold opens the same menu on a touch screen (item 190.1).
    this.hold = new LongPress({
      onPaint: () => this.invalidate(),
      onFire: (press) => this.onContextMenu({
        clientX: press.clientX, clientY: press.clientY,
        preventDefault() {}, fromKeyboard: true,
      }),
    });

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas.parentElement);
    this.resize();
  }

  /** The canvas can be moved between split panes (item 148) — point the size
   *  observer at the stage it landed in and measure that one. */
  rehost() {
    this._ro.disconnect();
    this._ro.observe(this.canvas.parentElement);
    this.resize();
  }

  resize() {
    const host = this.canvas.parentElement;
    const dpr = uiDpr();
    const w = Math.max(100, Math.round(host.clientWidth * dpr));
    const h = Math.max(100, Math.round(host.clientHeight * dpr));
    // Skip no-op resizes (ResizeObserver fires on unrelated reflows too).
    if (this.canvas.width === w && this.canvas.height === h && this.dpr === dpr) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = host.clientWidth + "px";
    this.canvas.style.height = host.clientHeight + "px";
    this.dpr = dpr;
    // Setting canvas.width blanks the backing store; repaint synchronously
    // (ResizeObserver runs before paint) so the empty frame never shows — this
    // is the "moving the cursor in/out of the note column flickers" fix, since
    // that resizes the command palette and reflows the view host.
    this.needsRedraw = false;
    this.draw(this.lastPlayRow);
  }

  invalidate() { this.needsRedraw = true; }

  visibleRows() { return Math.floor((this.canvas.height / this.dpr - this.headerH()) / this.rowH()); }

  /** A row's height: Mini Mode's few pixels, or a line of text. */
  rowH() { return this.mini() ? MINI_ROW_H : ROW_H; }
  /** Is the Timeline in Mini Mode (item 357)? */
  mini() { return this.cellMode() === CELLS_MINI; }
  /** Does the header lose its lane-state row (one slot, or Mini Mode)? */
  noLaneRow() { const m = this.cellMode(); return m === CELLS_ONE || m === CELLS_MINI; }

  /** Header height — the surround radar (#998.6) expands it for every lane,
   *  and a one-slot cell (item 254) drops the lane-state row. */
  headerH() {
    return HEADER_H + (this.radarOn() ? RADAR_H : 0) + (this.scopeOn() ? SCOPE_H : 0) -
      (this.noLaneRow() ? LANE_ROW_H : 0);
  }

  /** Are the lane wavescopes showing (item 358)? */
  scopeOn() { return this.store.laneScope === true; }

  /** The wavescope band's top and bottom in canvas y, or null when off. */
  scopeBand() {
    if (!this.scopeOn()) return null;
    const y0 = BAND_Y - (this.noLaneRow() ? LANE_ROW_H : 0) + (this.radarOn() ? RADAR_H : 0);
    return { y0, y1: y0 + SCOPE_H - 4 };
  }

  /** Lane `ch`'s trigger position across its scope, 0…1 (centre unless moved). */
  scopeTrig(ch) { return this._scopeTrig?.[ch] ?? 0.5; }

  /** Lane `ch`'s scope memory (lanescope.js makeScopeState). */
  scopeState(ch) {
    this._scopeState ??= [];
    return (this._scopeState[ch] ??= makeScopeState());
  }

  /** A file loaded (item 376): every scope back to the centre, its memory
   *  and the last song's traces gone. */
  resetScopes() {
    this._scopeTrig = null;
    this._scopeState = null;
    this.store.audio?.clearLaneScope();
  }

  /** Move lane `ch`'s trigger to `pos` (0…1): the old trace is no guide to
   *  where the new mark should sit, so its memory goes. */
  moveScopeTrig(ch, pos) {
    (this._scopeTrig ??= new Array(64).fill(0.5))[ch] = Math.min(Math.max(pos, 0), 1);
    if (this._scopeState?.[ch]) this._scopeState[ch].prev = null;
    this.invalidate();
  }

  /** Set lane `ch`'s trigger position from canvas x over its scope. */
  setScopeTrigAt(ch, x) {
    const strip = this.chanLayout().find((s) => s.ch === ch);
    if (!strip) return;
    const sx = strip.x - 2 + 4, sw = strip.w - 12;
    this.moveScopeTrig(ch, (x - sx) / sw);
  }

  /** The cell width in force (item 254): CELLS_FULL, CELLS_TWO, CELLS_ONE or CELLS_MINI. */
  cellMode() { return this.cells | 0; }
  /** Is the grid showing narrow cells? */
  narrow() { return this.cellMode() !== CELLS_FULL; }

  /** True when the song is planar/spatial AND the radar toggle is on. */
  radarOn() {
    return this.store.surroundMeters === true &&
      (this.store.doc?.songs[this.store.songIndex]?.surroundModel ?? 0) !== 0;
  }
  /** The document's cell format — v3's wide cell changes the column layout. */
  wide() { return this.store.doc?.wideCells === true; }
  /** The song's surround model, which sets the wide panning column's width. */
  surround() { return this.store.doc?.songs[this.store.songIndex]?.surroundModel ?? 0; }
  /** The narrow cells' `wide`: the panning column's width (narrowcell.js). */
  panW() { return this.wide() ? PAN_CHARS_WIDE[this.surround()] : false; }
  /** Lane `ch`'s full-cell geometry. */
  geom(ch) { return cellGeom(this.wide(), this.fx2On(ch), this.surround()); }
  /** Is lane `ch` showing its second effect column (§5.5)? */
  fx2On(ch) { return this.store.fx2Chan(ch); }
  /** Width of lane `ch`'s strip — per lane, because the second effect is
   *  exposed per lane. */
  colWFor(ch) {
    if (this.narrow()) return colWNarrow(this.cellMode(), this.panW());
    return colWFull(this.wide(), this.fx2On(ch), this.surround());
  }
  /** Cursor walk order within lane `ch` — six sub-columns, or eight; in a
   *  narrow cell, whatever row `row` shows (item 254). */
  subPosFor(ch, row = this.store.cursor.row) {
    if (this.narrow()) return narrowWalk(this.shownAt(row, ch), this.panW());
    return subPositions(this.wide(), this.fx2On(ch), this.surround());
  }

  /**
   * What a narrow cell's slots show at (row, ch) — narrowcell.js. Ghosts
   * count: the grid paints them where writing would go, so a slot holding
   * one is showing that column. An empty cue slot shows its first columns.
   */
  shownAt(row, ch) {
    const mode = this.cellMode();
    const loc = this.locate(row);
    const patNum = loc?.entry.info ? (this.store.song.cues[loc.entry.cue][ch] & 0x7fff) : PATTERN_EMPTY;
    if (patNum === PATTERN_EMPTY) return narrowShown(mode, NOTHING_PRESENT);
    const { entry, rowInCue } = loc;
    const ghost = this.ghostsFor(patNum, entry.rowLimit)[rowInCue] ?? null;
    const bend = this.bendsFor(ch, entry.cue)[rowInCue] ?? null;
    return narrowShown(mode, cellPresence(this.patternFor(patNum)[rowInCue],
      ghostShows(ghost, bend), this.fx2On(ch)));
  }

  /**
   * Seat the cursor on the column its row's narrow cell is showing (item
   * 254). The column it was PUT on is kept in `store.cellSeat.want`: a
   * cursor whose sub-column is no longer the one last seated was moved by
   * someone else (a click, Tab, another pane), and that is the new want.
   * Writes the cursor in place and announces nothing — every caller is
   * about to.
   */
  seatCursor() {
    const store = this.store;
    if (!this.narrow()) { store.cellSeat = null; return; }
    const c = store.cursor;
    let seat = store.cellSeat;
    if (!seat || seat.sub !== c.sub || seat.nib !== c.nib) {
      seat = { want: { sub: c.sub ?? 0, nib: c.nib ?? 0 } };
    }
    [c.sub, c.nib] = narrowResolve(this.shownAt(c.row, c.ch), this.panW(), seat.want.sub, seat.want.nib);
    store.cellSeat = { want: seat.want, sub: c.sub, nib: c.nib };
  }

  /** The cursor was put on this column ON PURPOSE (an arrow, a click): it is
   *  what a narrow cell's seat comes back to. */
  wantCursor() {
    if (!this.narrow()) return;
    const c = this.store.cursor;
    this.store.cellSeat = { want: { sub: c.sub, nib: c.nib }, sub: c.sub, nib: c.nib };
  }

  /** The cell width changed (the toolbox button): every column has moved, so
   *  a block selection's sub-column band means nothing any more. */
  cellsChanged() {
    this.sel = null;
    this.store.cellSeat = null;
    this.seatCursor();
    this.keepCursorVisible();
    this.invalidate();
  }
  /** The last logical column lane `ch` shows (what "the whole cell" means). */
  lastColFor(ch) { return this.fx2On(ch) ? COL_FX2 : COL_FX; }

  /** Canvas width available to the lane strips. */
  gridW() { return this.canvas.width / this.dpr - GUTTER_W; }

  /**
   * The visible lane strips, left to right: `[{ch, x, w}]` from `scrollCh`
   * until the canvas runs out (the last one may be clipped). Strips differ in
   * width, so every x in this view is a running sum rather than `i * COL_W` —
   * this is the one place that sum is computed.
   */
  chanLayout() {
    const chans = this.store.doc?.channelCount ?? 0;
    const W = this.canvas.width / this.dpr;
    const out = [];
    let x = GUTTER_W;
    for (let ch = this.scrollCh; ch < chans && x < W; ch++) {
      const w = this.colWFor(ch);
      out.push({ ch, x, w });
      x += w;
    }
    return out;
  }

  /**
   * The strip under canvas `x`, or null (in the gutter, or past the last
   * lane — empty space to the right belongs to no lane).
   *
   * `clamp` makes the last strip swallow everything to its right, which is what
   * a drag wants: pulling the pointer off the end of the grid should keep
   * extending the block through the last lane rather than stopping dead.
   * The context menu deliberately does NOT clamp — right-clicking blank space
   * is not right-clicking lane 32.
   */
  stripAt(x, clamp = false) {
    if (x < GUTTER_W) return null;
    const chans = this.store.doc?.channelCount ?? 0;
    let sx = GUTTER_W;
    let last = null;
    for (let ch = this.scrollCh; ch < chans; ch++) {
      const w = this.colWFor(ch);
      last = { ch, x: sx, w };
      if (x < sx + w) return last;
      sx += w;
    }
    return clamp ? last : null;
  }

  /** How many strips fit WHOLE from the current scroll — the count the
   *  cursor-follow lookahead reasons in. */
  visibleChans() {
    const chans = this.store.doc?.channelCount ?? 32;
    const avail = this.gridW();
    let acc = 0, n = 0;
    for (let ch = this.scrollCh; ch < chans; ch++) {
      const w = this.colWFor(ch);
      if (acc + w > avail) break;
      acc += w;
      n++;
    }
    return Math.max(1, n);
  }

  /** Leftmost lane that still leaves the grid full — walked from the RIGHT,
   *  since the strips are no longer a fixed width to divide by. */
  maxScrollCh() {
    const chans = this.store.doc?.channelCount ?? 32;
    const avail = this.gridW();
    let acc = 0, first = chans;
    while (first > 0) {
      const w = this.colWFor(first - 1);
      if (acc + w > avail) break;
      acc += w;
      first--;
    }
    return Math.max(0, Math.min(first, chans - 1));
  }

  /** Put the cursor back on a sub-column its lane actually shows — called
   *  when a second effect column is hidden out from under it. */
  clampCursorSub() {
    const c = this.store.cursor;
    if (c.sub > SUB_FX_ARG && !this.fx2On(c.ch)) { c.sub = SUB_FX_ARG; c.nib = 3; }
  }

  getMap() {
    if (this.map === null && this.store.song) this.map = this.store.song.songMap();
    return this.map;
  }

  scrollBy(rows) {
    const map = this.getMap();
    if (!map) return;
    this.scrollRow = Math.max(0, Math.min(this.scrollRow + rows, map.totalRows - 4));
    this.invalidate();
  }

  /** Centre an absolute row (follow mode / cursor jumps). */
  centreRow(row) {
    const map = this.getMap();
    if (!map) return;
    const want = row - this.visibleRows() / 2;
    this.scrollRow = Math.max(0, Math.min(want, Math.max(0, map.totalRows - 4)));
    this.invalidate();
  }

  /**
   * One lane's surround radar (#998.6): the horizon circle seen from above,
   * front at the top, with the sounding lane as a dot. Elevation shrinks the
   * radius (overhead = dead centre), which is what makes the pan strip above it
   * the dot's own horizontal shadow. A spatial song also gets a height tick on
   * the right edge.
   */
  paintChannelRadar(ctx, C, x, y, ch, colW, audio, spatialSong) {
    const r = (RADAR_H - 10) / 2;
    const cx = x + (colW - 2) / 2;
    const cy = y + RADAR_H / 2 - 3;
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    // front tick + centre (the listener)
    ctx.beginPath();
    ctx.moveTo(cx, cy - r - 2);
    ctx.lineTo(cx, cy - r + 3);
    ctx.stroke();
    ctx.fillStyle = C.dim;
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
    if (!audio || !audio.getVoiceActive(ch)) return;

    // One dot per SOURCE (item 353): the lane's voice and each layer of a
    // layered note, where each one is, sized by how loud each one is. Never
    // their average, which slides while layers attack at different speeds
    // although none of them moves.
    // A silent source — a muted lane's, its fader closing it — has no place
    // to show (MIN_AUDIBLE, as the master strip and the Panner).
    const srcs = audio.getLaneSources(ch, this._srcScratch ??= []).filter((src) => src.loud > MIN_AUDIBLE);
    for (const src of srcs) {
      const k = Math.cos((src.el * Math.PI) / (2 * ELEVATION_QUARTER));
      const rad = ((src.az - 128) * 2 * Math.PI) / AZIMUTH_TURN;
      const dx = Math.sin(rad) * k * r;
      const dy = -Math.cos(rad) * k * r;
      ctx.strokeStyle = C.meterBg;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + dx, cy + dy);
      ctx.stroke();
    }
    for (const src of srcs) {
      const k = Math.cos((src.el * Math.PI) / (2 * ELEVATION_QUARTER));
      const rad = ((src.az - 128) * 2 * Math.PI) / AZIMUTH_TURN;
      const dx = Math.sin(rad) * k * r;
      const dy = -Math.cos(rad) * k * r;
      const dotR = 2 + 2.5 * Math.min(src.loud * 2, 1);
      if (spatialSong) {
        // Height cue (#998.6): the dot grows as it rises and casts a shadow that
        // slides away from the light — the dial alone cannot tell up from down.
        paintSpatialDot(ctx, cx + dx, cy + dy, src.el, r, dotR, C.accent2);
      } else {
        ctx.fillStyle = C.accent2;
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      // The dot's shadow on the left/right line — the same number the pan strip
      // above is showing, so the two readings visibly belong together.
      ctx.fillStyle = C.dim;
      ctx.fillRect(cx + dx - 0.5, cy - 2, 1, 4);
    }

    if (spatialSong) {
      // Height bar: centre line = ear level, up = above. A tick per source.
      const bx = x + colW - 10;
      const half = r;
      ctx.strokeStyle = C.border;
      ctx.beginPath();
      ctx.moveTo(bx, cy - half);
      ctx.lineTo(bx, cy + half);
      ctx.moveTo(bx - 2, cy);
      ctx.lineTo(bx + 2, cy);
      ctx.stroke();
      ctx.fillStyle = C.accent2;
      for (const src of srcs) {
        const ey = cy - (src.el / ELEVATION_QUARTER) * half;
        ctx.fillRect(bx - 3, ey - 1, 6, 2);
      }
    }
  }

  /** Map absolute song row → {entry, rowInCue} via the song map. */
  locate(absRow) {
    const map = this.getMap();
    if (!map || map.entries.length === 0) return null;
    // linear scan is fine (≤ a few thousand cues); binary-search later if needed
    for (let i = map.entries.length - 1; i >= 0; i--) {
      const e = map.entries[i];
      if (absRow >= e.startRow) {
        const rowInCue = absRow - e.startRow;
        if (rowInCue >= e.rowLimit) return null; // past end
        return { entry: e, rowInCue };
      }
    }
    return null;
  }

  onPointerDown(e) {
    // Primary button only — the secondary one belongs to the context menu, and
    // without this it would also move the cursor / toggle the header's mute
    // underneath the menu it just opened.
    if (e.button !== 0) return;
    const { x, y } = localPoint(this.canvas, e);
    if (longPressable(e)) this.hold.start(e, x, y, this.holdRect(x, y));
    if (y < this.headerH()) {
      // a lane's wavescope (item 358): press or drag to place its trigger mark
      const band = this.scopeBand();
      if (band && y >= band.y0 && y < band.y1) {
        const ch = this.channelAt(x);
        if (ch >= 0) {
          this.hold.cancel();
          this._scopeDrag = { ch };
          this.setScopeTrigAt(ch, x);
          this.canvas.setPointerCapture?.(e.pointerId);
        }
        return;
      }
      // lane header: click = mute toggle, Ctrl/⌘+click = solo toggle
      const ch = this.channelAt(x);
      if (ch >= 0) {
        if (e.ctrlKey || e.metaKey) this.store.toggleSolo(ch);
        else this.store.toggleMute(ch);
      }
      return;
    }
    if (this.inTrough(x)) { this.troughPointerDown(e, y); return; }
    const hit = this.hitTest(x, y);
    if (!hit) return;
    if (e.shiftKey) {
      // Shift+click extends a FULL-column block from the current cursor.
      const c = this.store.cursor;
      const end = lastSub(this.fx2On(hit.ch));
      if (!this.sel) this.sel = { aRow: c.row, aCh: c.ch, aSub: 0, row: hit.row, ch: hit.ch, sub: end, whole: true };
      else Object.assign(this.sel, { row: hit.row, ch: hit.ch, aSub: 0, sub: end, whole: true });
    } else {
      // Mouse-drag carries sub-column granularity (the hit's sub-position).
      this.sel = null;
      this._drag = { aRow: hit.row, aCh: hit.ch, aSub: hit.sub };
      this.canvas.setPointerCapture?.(e.pointerId);
    }
    this.store.cursor = hit;
    this.wantCursor();
    this.store.emit("cursor");
    this.invalidate();
  }

  // ── the row trough (item 136) ──
  // The numbered gutter down the left addresses SONG ROWS rather than cells, so
  // it selects and acts on whole rows: a drag there is a row band across every
  // lane, which is what the insert/delete row commands take as their span.

  /** Is canvas `x` in the trough (rather than over a lane strip)? */
  inTrough(x) { return x < GUTTER_W; }

  /** Absolute row at canvas `y`, clamped into the song (a drag that runs off
   *  the top or bottom keeps extending to the end, it does not stop dead). */
  rowAt(y) {
    const map = this.getMap();
    if (!map || map.totalRows === 0) return -1;
    const r = Math.floor(this.scrollRow) + Math.floor((y - this.headerH()) / this.rowH());
    return clampInt(r, 0, map.totalRows - 1);
  }

  /** True when the selection is a full-width band — what a trough drag makes,
   *  and what the row commands describe themselves against. */
  isRowBand() {
    const b = this.selBounds();
    return !!b && b.c0 === 0 && b.c1 >= (this.store.doc?.channelCount ?? 1) - 1;
  }

  /** Select a row band from `a` to `b`, every lane, every sub-column. */
  selectRowBand(a, b) {
    const last = (this.store.doc?.channelCount ?? 1) - 1;
    this.sel = { aRow: a, aCh: 0, aSub: 0, row: b, ch: last, sub: lastSub(this.fx2On(last)), whole: true };
  }

  troughPointerDown(e, y) {
    const row = this.rowAt(y);
    if (row < 0) return;
    // Shift extends the band that is already there (or from the cursor row),
    // exactly as it does in a spreadsheet's row headers.
    const anchor = e.shiftKey ? (this.sel?.aRow ?? this.store.cursor.row) : row;
    this.selectRowBand(anchor, row);
    this._troughDrag = { aRow: anchor };
    this.canvas.setPointerCapture?.(e.pointerId);
    this.store.cursor.row = row;
    this.seatCursor();
    this.store.emit("cursor");
    this.invalidate();
  }

  onPointerMove(e) {
    // A press that has travelled was a drag all along — checked before the
    // drag guards, because a press over the header or the grid's empty space
    // starts no drag at all and would otherwise never be cancelled.
    if (this.hold.active) {
      const p = localPoint(this.canvas, e);
      this.hold.moved(e, p.x, p.y);
    }
    if (this._scopeDrag) {
      this.setScopeTrigAt(this._scopeDrag.ch, localPoint(this.canvas, e).x);
      return;
    }
    if (!this._drag && !this._troughDrag) return;
    const pt = localPoint(this.canvas, e);
    if (this._troughDrag) {
      const row = this.rowAt(pt.y);
      if (row < 0) return;
      this.selectRowBand(this._troughDrag.aRow, row);
      this.store.cursor.row = row;
      this.seatCursor();
      this.store.emit("cursor");
      this.invalidate();
      return;
    }
    const hit = this.hitTest(pt.x, pt.y);
    if (!hit) return;
    // ANY drag makes a block — including one that never leaves the cell, or
    // never leaves a single column. "Just the pan column of this row" is a
    // selection worth copying, and a degenerate one is still a real answer to
    // "what did I drag over". A plain click fires no pointermove at all, so
    // that remains the way to have no selection.
    this.sel = {
      aRow: this._drag.aRow, aCh: this._drag.aCh, aSub: this._drag.aSub,
      row: hit.row, ch: hit.ch, sub: hit.sub,
    };
    const c = this.store.cursor;
    c.row = hit.row; c.ch = hit.ch; c.sub = hit.sub; c.nib = hit.nib;
    this.wantCursor();
    this.store.emit("cursor");
    this.invalidate();
  }

  onPointerUp(e) {
    this.hold.cancel();
    if (this._drag || this._troughDrag || this._scopeDrag) {
      this.canvas.releasePointerCapture?.(e.pointerId);
      this._drag = null;
      this._troughDrag = null;
      this._scopeDrag = null;
    }
  }

  // ── press-and-hold + the \ key (item 190) ──

  /**
   * What the hold gauge is drawn around: the block the press landed INSIDE,
   * else the one thing under it — a row band in the trough, a lane header,
   * or a single cell. Canvas coordinates, or null where there is nothing to
   * point at.
   */
  holdRect(x, y) {
    const headerH = this.headerH();
    if (this.inTrough(x)) {
      if (y < headerH) return null;
      const row = this.rowAt(y);
      if (row < 0) return null;
      const b = this.isRowBand() ? this.selBounds() : null;
      const band = b && row >= b.r0 && row <= b.r1 ? [b.r0, b.r1] : [row, row];
      return this.rowsRect(band[0], band[1], 0, GUTTER_W - 4);
    }
    const strip = this.stripAt(x);
    if (!strip) return null;
    if (y < headerH) return { x: strip.x - 2, y: 0, w: strip.w - 2, h: headerH };
    const hit = this.hitTest(x, y);
    if (!hit) return null;
    const b = this.selBounds();
    const inside = b && hit.row >= b.r0 && hit.row <= b.r1 && hit.ch >= b.c0 && hit.ch <= b.c1;
    if (!inside) return this.rowsRect(hit.row, hit.row, strip.x - 2, strip.w - 2);
    const strips = this.chanLayout();
    const first = strips.find((sp) => sp.ch >= b.c0);
    const last = [...strips].reverse().find((sp) => sp.ch <= b.c1);
    if (!first || !last) return null;
    return this.rowsRect(b.r0, b.r1, first.x - 2, last.x + last.w - first.x - 2);
  }

  /** The canvas rectangle rows r0…r1 occupy over [x, x+w), clipped to the part
   *  of the grid that is actually on screen. */
  rowsRect(r0, r1, x, w) {
    const headerH = this.headerH();
    const top = Math.floor(this.scrollRow);
    const y0 = headerH + Math.max(0, r0 - top) * this.rowH();
    const y1 = headerH + Math.min(this.visibleRows(), r1 - top + 1) * this.rowH();
    return y1 <= y0 ? null : { x, y: y0, w, h: y1 - y0 };
  }

  /** The \ key opens the right-click menu where the cursor is (item 190). */
  openMenuAtCursor() { return openMenuAtCursor(this); }

  /** The cursor lane's HEADER menu — mute, solo, the second effect, the
   *  lane's notation — opened as a right-click on that header would open it
   *  (a control surface's Select, item 379). False when there is no song. */
  openLaneMenu() {
    if (!this.store.doc || !this.store.song) return false;
    this.keepCursorVisible();
    this.invalidate();
    const strip = this.chanLayout().find((sp) => sp.ch === this.store.cursor.ch);
    if (!strip) return false;
    const at = clientPoint(this.canvas, strip.x + strip.w / 2, this.headerH() / 2);
    this.onContextMenu({ clientX: at.clientX, clientY: at.clientY, preventDefault() {}, fromKeyboard: true });
    return true;
  }

  /**
   * Where the \ key's menu opens: the middle of the cursor cell's own column,
   * scrolled into view first so the point it names is one the grid can hit-test.
   * Canvas coordinates, or null when there is no song under the cursor.
   */
  cursorPoint() {
    const map = this.getMap();
    if (!map || map.totalRows === 0) return null;
    this.keepCursorVisible();
    this.invalidate();
    const c = this.store.cursor;
    const strip = this.chanLayout().find((sp) => sp.ch === c.ch);
    if (!strip) return null;
    let mid;
    if (this.narrow()) {
      this.seatCursor();
      const [cs, cw] = narrowCaret(this.shownAt(c.row, c.ch), this.panW(), c.sub ?? 0, c.nib ?? 0);
      mid = cs + cw / 2;
    } else {
      const [cs, ce] = colCharRange(this.wide(), this.fx2On(c.ch), this.surround())[subToCol(c.sub ?? 0)];
      mid = (cs + ce) / 2;
    }
    return {
      x: strip.x + 2 + mid * CHAR_W,
      y: this.headerH() + (c.row - Math.floor(this.scrollRow)) * this.rowH() + this.rowH() / 2,
    };
  }

  // ── right-click context menu ──

  /** Lane under a canvas x — the whole strip, header and grid alike — or -1
   *  when x is in the gutter or past the last lane. */
  channelAt(x) { return this.stripAt(x)?.ch ?? -1; }

  /**
   * Context menu (icon-cell palette). Anywhere on a lane — its header or any
   * row down its strip — offers the two lane inserts. On the grid it also
   * offers the clipboard: copy/cut while a block is selected, paste onto a cell
   * that has a pattern to paste into; a cell whose cue slot is EMPTY offers a
   * fresh pattern instead (the two are mutually exclusive by construction), and
   * one that is FILLED offers to move or duplicate what is in it (item 103.1).
   *
   * The second row depends on where the pointer is: over the grid it is the
   * column tools, over the HEADER — where there are no cells for them to act on
   * — it is that lane's mute/solo (item 103.2).
   */
  async onContextMenu(e) {
    e.preventDefault();
    const store = this.store;
    if (!store.doc || !store.song) return;
    const { x, y } = localPoint(this.canvas, e);
    if (this.inTrough(x)) {
      if (y >= this.headerH()) await this.troughMenu(e, y);
      return;
    }
    const ch = this.channelAt(x);
    if (ch < 0) return;
    const chans = store.doc.channelCount;

    // The "no pattern here" target: a grid row (not the header) inside the song
    // whose cue leaves this lane empty.
    const hit = this.hitTest(x, y);
    const loc = hit ? this.locate(hit.row) : null;
    // Two different questions, and conflating them once cost Paste its cell:
    // whether the CLICKED cell has a pattern (Paste needs somewhere to write
    // cells into), and whether ANY slot the block covers is free (what "New
    // pattern" would fill).
    const clickedEmpty = loc !== null &&
      (store.song.cues[loc.entry.cue][ch] & 0x7fff) === PATTERN_EMPTY;
    const slots = this.slotsInBlock(hit, ch);
    const emptySlots = slots.filter((s) =>
      (store.song.cues[s.cue][s.ch] & 0x7fff) === PATTERN_EMPTY);

    const items = [
      ...clipboardItems({
        hasSelection: this.hasSelection(),
        canPaste: !!store.clipboard && hit !== null && !clickedEmpty &&
          this.cellAt(hit.row, ch) !== null,
        selAnchored: this.hasSelection(),
      }),
      ...channelItems(ch, chans),
    ];
    if (loc !== null && emptySlots.length > 0) items.push(newPatternItem());
    items.push(...patternSlotItems(store, slots));

    // Second row: over the grid, the column tools aimed at the selection's
    // column band or at the single column under the pointer; over the HEADER,
    // that lane's mutes (item 103.2). The header is about the lane, not
    // about a block someone left selected elsewhere, so it wins outright rather
    // than only when there happens to be nothing for the tools to act on.
    const onHeader = y < this.headerH();
    const cells = onHeader ? [] : this.toolCells(hit, ch);
    const cols = onHeader ? [] : this.toolCols(hit);
    const second = onHeader
      ? [...muteItems(store, ch), ...fx2Items(store, ch), ...laneNotationItems(store, ch)]
      : (cells.length > 0
          ? blockToolItems(cols, { wide: store.doc.wideCells === true,
              block: this.hasSelection(), render: this.hasSelection() })
          : []);

    const pick = await showContextMenu(e.clientX, e.clientY, [items, second],
      { keyboard: e.fromKeyboard === true });
    if (isBlockTool(pick)) { await this._runTool(pick, hit, ch); return; }
    if (isPatternSlotItem(pick)) { this.runSlotItem(pick, slots); return; }
    if (runMuteItem(store, pick, ch)) return;
    if (runFx2Item(store, pick, ch)) return;
    if (pick === "laneNotation") { await pickLaneNotation(store, ch); return; }
    switch (pick) {
      case "copy": this.copySelection(); break;
      case "cut": this.cutSelection(); break;
      case "paste":
      case "pastePorous":
        // With no block selected, paste goes to the cursor — so put the cursor
        // where the menu was opened, or the paste would land somewhere the user
        // is not even looking. With a selection, its top-left already wins.
        if (!this.hasSelection()) {
          store.cursor.row = hit.row;
          store.cursor.ch = ch;
          store.emit("cursor");
        }
        this.paste(pick === "pastePorous" ? "porous" : "");
        break;
      case "insLeft": this.insertChannel(ch); break;
      case "insRight": this.insertChannel(ch + 1); break;
      case "newPat": this.createPattern(loc.entry.cue, ch, hit.row, emptySlots); break;
    }
  }

  /** Run one of the second row's tools on the block, or the cell at `hit`. */
  async _runTool(id, hit, ch, cols = this.toolCols(hit)) {
    const store = this.store;
    const cells = this.toolCells(hit, ch);
    if (await runBlockTool(id, { store, cells, cols, lanes: this.toolLanes(hit, ch),
      ...this.toolLeads(hit, ch), anchor: this.toolAnchor(hit, ch), column: ch, scope: this.toolScope(cells), render: this.renderSpec(),
      showFx2: (chs) => { for (const c of chs) if (!this.fx2On(c)) store.toggleFx2Chan(c); } })) {
      this.invalidate();
    }
  }

  /** The same from the keyboard, on the block or the cursor's cell, and with
   *  `col` on that column of it. True when the menu there would offer the tool. */
  runTool(id, col = null) {
    const c = this.store.cursor;
    this.seatCursor();
    const hit = { row: c.row, ch: c.ch, sub: c.sub, nib: c.nib };
    const block = this.hasSelection(), cols = toolColumn(this.toolCols(hit), col);
    if (!this.toolCells(hit, c.ch).length ||
        !blockToolItems(cols, { wide: this.wide(), block, render: block }).some((i) => i.id === id)) return false;
    this._runTool(id, hit, c.ch, cols);
    return true;
  }

  /**
   * The trough's own menu (item 136): the row commands over the band that was
   * right-clicked, and the row highlighting underneath them.
   *
   * The band is the trough's own row selection when the click landed inside it,
   * and otherwise the single row under the pointer — which is also what a
   * right-click OUTSIDE the selection means: you are pointing at this row, not
   * at the one you selected earlier.
   */
  async troughMenu(e, y) {
    const store = this.store;
    if (!store.doc || !store.song) return;
    const row = this.rowAt(y);
    if (row < 0) return;
    const b = this.isRowBand() ? this.selBounds() : null;
    const band = b && row >= b.r0 && row <= b.r1
      ? { row0: b.r0, row1: b.r1 }
      : { row0: row, row1: row };
    if (band.row0 === row && band.row1 === row) {
      // Acting on one row: put the cursor on it, so what happens next is
      // visibly about the row that was clicked.
      this.selectRowBand(row, row);
      store.cursor.row = row;
      store.emit("cursor");
      this.invalidate();
    }
    const n = band.row1 - band.row0 + 1;
    const pick = await showContextMenu(e.clientX, e.clientY,
      [rowBandItems(n), cueItems(canSplitAt(store.song, band.row0)), [...beatItems(), ...songItems()]],
      { keyboard: e.fromKeyboard === true });
    if (!isRowTool(pick)) return;
    if (await runRowTool(pick, { store, ...band })) {
      // The order list may be a different shape now: drop the selection, put
      // the cursor back inside the song and rebuild the map (and with it the
      // bend chains, which are that map read in order).
      this.sel = null;
      this.map = null;
      this.dropBends();
      const total = this.getMap()?.totalRows ?? 0;
      store.cursor.row = clampInt(store.cursor.row, 0, Math.max(0, total - 1));
      store.emit("cursor");
      this.invalidate();
    }
  }

  /** Logical columns the second row's tools should cover: the selection's
   *  column band, else the single column under the pointer. */
  toolCols(hit) {
    if (this.hasSelection()) return this.selCols();
    return hit ? [subToCol(hit.sub)] : [];
  }

  /** Deduped [{pat, row}] the tools act on: every cell of the block selection,
   *  else the one cell under the pointer. Lanes sharing a pattern would
   *  otherwise yield the same (pat,row) twice and corrupt the undo capture. */
  toolCells(hit, ch) {
    const seen = new Map();
    const push = (t) => { if (t) seen.set(`${t.pat}:${t.rowInCue}`, { pat: t.pat, row: t.rowInCue }); };
    const b = this.selBounds();
    if (b) {
      for (let r = b.r0; r <= b.r1; r++) {
        for (let c = b.c0; c <= b.c1; c++) push(this.cellAt(r, c));
      }
    } else if (hit) {
      push(this.cellAt(hit.row, ch));
    }
    return [...seen.values()];
  }

  /** Per lane of toolLanes(): its number, and the instrument and the note in
   *  force just above the block's first row — walking back through the song as
   *  it is laid out here. */
  toolLeads(hit, ch) {
    const b = this.selBounds();
    const r0 = b ? b.r0 : hit?.row;
    const loc = r0 === undefined ? null : this.locate(r0);
    const laneChs = b ? Array.from({ length: b.c1 - b.c0 + 1 }, (_, k) => b.c0 + k) : [ch];
    if (!loc) return { laneChs, leadInsts: [], leadNotes: [] };
    const song = this.store.song, { cue } = loc.entry;
    return {
      laneChs,
      leadInsts: laneChs.map((c) => [instrumentBefore(song, c, cue, loc.rowInCue)]),
      leadNotes: laneChs.map((c) => noteBefore(song, c, cue, loc.rowInCue)),
    };
  }

  /**
   * The same cells as toolCells, but kept as ONE SERIES PER LANE in song-row
   * order — what an interpolation runs down.
   *
   * A song row this lane has no pattern on becomes a `null` rather than
   * being left out, because the series' SPACING is the curve's x axis: drop the
   * holes and a ramp written across a gap in the song arrives at the wrong
   * slope on the far side of it.
   */
  toolLanes(hit, ch) {
    const b = this.selBounds();
    const lanes = [];
    if (b) {
      for (let c = b.c0; c <= b.c1; c++) {
        const lane = [];
        for (let r = b.r0; r <= b.r1; r++) {
          const t0 = this.cellAt(r, c);
          lane.push(t0 ? { pat: t0.pat, row: t0.rowInCue } : null);
        }
        lanes.push(lane);
      }
    } else if (hit) {
      const t0 = this.cellAt(hit.row, ch);
      if (t0) lanes.push([{ pat: t0.pat, row: t0.rowInCue }]);
    }
    return lanes;
  }

  /** The cell a tool reads its STARTING state from (the panner's dial): the
   *  block's top-left when there is a selection, else the clicked cell. */
  toolAnchor(hit, ch) {
    const b = this.selBounds();
    const row = b ? b.r0 : hit.row;
    const channel = b ? b.c0 : ch;
    const t0 = this.cellAt(row, channel);
    return t0
      ? { pat: t0.pat, row: t0.rowInCue, channel, rowLabel: String(row) }
      : { pat: -1, row: 0, channel, rowLabel: String(row) };
  }

  /** What To sample renders (item 242): the block selection — Ctrl+A makes it
   *  a whole lane, Ctrl+→ more of them — or null with nothing selected. */
  renderSpec() {
    const b = this.selBounds();
    return b ? { kind: "timeline", r0: b.r0, r1: b.r1, c0: b.c0, c1: b.c1 } : null;
  }

  /** Human label for the modals' "this applies to …" line. */
  toolScope(cells) {
    const b = this.selBounds();
    return b
      ? t("ctx.scopeBlock", { rows: b.r1 - b.r0 + 1, chans: b.c1 - b.c0 + 1 })
      : t("ctx.scopeCell", { n: cells.length });
  }

  async insertChannel(at) {
    if (await insertChannelAt(this.store, at)) this.invalidate();
  }

  /** Move / duplicate / delete the patterns in `slots` (item 103.1). A move takes the
   *  block selection with it, so the same block can be walked across several
   *  lanes without re-selecting it after every step — clamped, because only
   *  the block's FILLED slots had to have somewhere to go, and a selection can
   *  reach past them into empty lanes. */
  runSlotItem(id, slots) {
    const dir = id === "movLeft" ? -1 : 1;
    const moving = id === "movLeft" || id === "movRight";
    const ok = id === "dupPat" ? duplicateSlots(this.store, slots)
      : id === "delPat" ? deleteSlots(this.store, slots)
      : moveSlots(this.store, slots, dir);
    if (!ok) return;
    if (moving && this.sel) {
      const last = this.store.doc.channelCount - 1;
      this.sel = {
        ...this.sel,
        aCh: clampInt(this.sel.aCh + dir, 0, last),
        ch: clampInt(this.sel.ch + dir, 0, last),
      };
    }
    this.invalidate();
  }

  /** The (cue, ch) slots the tools' block covers — a Timeline selection is
   *  rows × lanes, and many rows map onto the same cue, so this collapses
   *  them. Deduped, in reading order. */
  slotsInBlock(hit, ch) {
    const b = this.selBounds();
    const seen = new Map();
    const add = (row, c) => {
      const loc = this.locate(row);
      if (loc) seen.set(`${loc.entry.cue}:${c}`, { cue: loc.entry.cue, ch: c });
    };
    if (b) {
      for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) add(r, c);
    } else if (hit) {
      add(hit.row, ch);
    }
    return [...seen.values()];
  }

  /** Point every EMPTY cue slot the block covers at a brand-new pattern number,
   *  one each, numbered the way Renumber would number them
   *  (planNewPatternNumbers: each lane carries on its own run). The patterns
   *  themselves materialise on their first edit — item 48 — so this is just
   *  cue words, in one undo step. */
  createPattern(cue, ch, row, slots = null) {
    const store = this.store;
    const song = store.song;
    const targets = (slots ?? [{ cue, ch }])
      .filter((s) => (song.cues[s.cue][s.ch] & 0x7fff) === PATTERN_EMPTY);
    if (targets.length === 0) return;
    const nums = planNewPatternNumbers(song, targets);
    const writes = targets.flatMap((s, i) => (nums[i] < 0 ? [] : [{
      cue: s.cue, ch: s.ch,
      value: (song.cues[s.cue][s.ch] & 0x8000) | (nums[i] & 0x7fff),
    }]));
    if (!writes.length) return;
    store.undo.apply(setCuesOp(store.songIndex, writes));
    // Land the cursor on what was just created — the point of making it is to
    // start typing into it.
    store.cursor.row = row;
    store.cursor.ch = ch;
    store.emit("cursor");
    this.invalidate();
  }

  // ── block selection + clipboard ──
  hasSelection() { return this.sel !== null; }
  clearSelection() { if (this.sel) { this.sel = null; this.invalidate(); } }

  /** Ctrl+A — select the whole column of the cursor's lane (a single lane):
   *  every row, all sub-columns. */
  selectColumn() {
    const map = this.getMap();
    if (!map) return;
    const ch = this.store.cursor.ch;
    this.sel = { aRow: 0, aCh: ch, aSub: 0, row: map.totalRows - 1, ch,
      sub: lastSub(this.fx2On(ch)), whole: true };
    this.invalidate();
    this.store.emit("cursor");
  }

  /** The cursor's lane, in its cue alone; asked for again, or with `all`, every
   *  lane there (Impulse Tracker's Alt+L, OpenMPT's Ctrl+L). */
  selectCue(all = false) {
    const c = this.store.cursor, loc = this.locate(c.row), s = this.sel;
    if (!loc) return;
    const aRow = loc.entry.startRow, row = aRow + loc.entry.rowLimit - 1;
    const again = s?.whole === true && s.aRow === aRow && s.row === row && s.aCh === c.ch && s.ch === c.ch;
    const [aCh, ch] = all || again ? [0, this.store.doc.channelCount - 1] : [c.ch, c.ch];
    this.sel = { aRow, aCh, aSub: 0, row, ch, sub: lastSub(this.fx2On(ch)), whole: true };
    this.invalidate();
    this.store.emit("cursor");
  }

  /**
   * Ctrl+←/→ — the move Ctrl+A asks for next: widen (or narrow) the block by
   * one whole LANE column.
   *
   * The lane the block was anchored on stays put and the far edge walks, so
   * ← after a → takes the last column back off again rather than jumping the
   * anchor about — the same anchor-and-edge rule Shift+arrows follow. What it
   * selects is always WHOLE columns: every row of the song and every
   * sub-column the edge lane shows, whatever the block looked like before.
   * With nothing selected it starts from Ctrl+A's block, so Ctrl+→ on its own
   * takes this column and the one beside it.
   */
  extendColumn(dir) {
    const map = this.getMap();
    if (!map) return;
    if (!this.sel) this.selectColumn();
    const s = this.sel;
    if (!s) return;
    const ch = clampInt(s.ch + dir, 0, this.store.doc.channelCount - 1);
    s.ch = ch;
    s.aRow = 0; s.row = map.totalRows - 1;
    // The edge lane's own last sub-column: a hidden second effect stays
    // outside the block here exactly as it does everywhere else.
    s.aSub = 0; s.sub = lastSub(this.fx2On(ch)); s.whole = true;
    // The cursor rides the moving edge — that is what scrolls the new column
    // into view, and what the status line reads.
    const c = this.store.cursor;
    c.ch = ch;
    this.clampCursorSub();
    this.keepCursorVisible();
    this.invalidate();
    this.store.emit("cursor");
  }

  /** Normalised inclusive bounds {r0,r1,c0,c1,colLo,colHi}, or null. colLo/colHi
   *  are the logical-column band (all columns when the selection has no sub
   *  span, e.g. keyboard selections). In a narrow cell (item 337) the band is
   *  of PARTS instead — partLo/partHi, narrowcell.js — and colLo/colHi are
   *  the lowest and highest column those stand for. */
  selBounds() {
    const s = this.sel;
    if (!s) return null;
    const aSub = s.aSub ?? 0, sub = s.sub ?? SUB_FX_ARG;
    const b = {
      r0: Math.min(s.aRow, s.row), r1: Math.max(s.aRow, s.row),
      c0: Math.min(s.aCh, s.ch), c1: Math.max(s.aCh, s.ch),
      colLo: subToCol(Math.min(aSub, sub)), colHi: subToCol(Math.max(aSub, sub)),
    };
    if (this.narrow()) {
      [b.partLo, b.partHi] = this.selParts();
      const cols = this.selCols();
      b.colLo = cols[0]; b.colHi = cols[cols.length - 1];
    }
    return b;
  }

  /** A narrow cell's block as [lo, hi] parts (item 337). A selection made to
   *  mean whole cells (`whole`: Ctrl+A, Shift+click, the row trough, a paste)
   *  is every part; any other runs between the parts its two ends stand in. */
  selParts() {
    const s = this.sel, mode = this.cellMode();
    if (s.whole) return [0, narrowParts(mode) - 1];
    const a = narrowPartOf(mode, s.aSub ?? 0), b = narrowPartOf(mode, s.sub ?? SUB_FX_ARG);
    return [Math.min(a, b), Math.max(a, b)];
  }

  /** Logical columns the selection covers (for partial copy/paste/clear). */
  selCols() {
    const s = this.sel;
    if (s && this.narrow()) {
      const [lo, hi] = this.selParts();
      return narrowPartCols(this.cellMode(), lo, hi, this.fx2On(s.ch));
    }
    return s ? colsForSubs(s.aSub ?? 0, s.sub ?? SUB_FX_ARG) : ALL_COLS;
  }

  /** Anchor a keyboard selection at the current cursor cell/column if none is
   *  active. Keyboard selection carries the SAME sub-column granularity as a
   *  mouse drag: it anchors on the cursor's sub and tracks it as the cursor
   *  moves, so Shift+↑/↓ grow the row span and Shift+←/→ the column band. */
  _ensureSel() {
    const c = this.store.cursor;
    if (this.sel) return;
    const cells = this.cellBlocks();
    this.sel = { aRow: c.row, aCh: c.ch, aSub: cells ? 0 : c.sub, row: c.row, ch: c.ch, sub: c.sub, cells };
    this._trackSel();
  }

  /** Do the keys select whole cells? Impulse Tracker's do (shortcutpresets.js). */
  cellBlocks() { return this.store.shortcuts?.preset.cells === true; }

  /** The block's far edge goes where the cursor is. */
  _trackSel() {
    const c = this.store.cursor, s = this.sel, cells = s.cells === true || (s.whole === true && this.cellBlocks());
    s.row = c.row; s.ch = c.ch; s.sub = cells ? lastSub(this.fx2On(c.ch)) : c.sub; s.whole = cells;
  }

  /** Keyboard block-extend (Shift+↑/↓, Page, Home/End): grow the row span,
   *  tracking the cursor's sub-column band. */
  extendSelection(dRow, dCh) {
    const map = this.getMap();
    if (!map) return;
    this._ensureSel();
    const c = this.store.cursor;
    const chans = this.store.doc.channelCount;
    c.row = clampInt(c.row + dRow, 0, map.totalRows - 1);
    c.ch = clampInt(c.ch + dCh, 0, chans - 1);
    this.clampCursorSub(); // the lane we landed on may show fewer columns
    this.seatCursor();
    this._trackSel();
    this.keepCursorVisible();
    this.store.emit("cursor");
  }

  /** Shift+←/→: extend the selection by walking the sub-cursor (crossing
   *  lanes at the edges, like moveSubCursor), so the block carries
   *  sub-column granularity just like a mouse drag. */
  extendSelectionSub(dir) {
    const map = this.getMap();
    if (!map) return;
    this._ensureSel();
    const c = this.store.cursor;
    this.stepSubCursor(dir);
    this._trackSel();
    this.keepCursorVisible();
    this.store.emit("cursor");
  }

  /**
   * Walk the cursor one sub-position, crossing into the neighbouring lane at
   * either end. The walk order is that LANE's — a lane showing its second
   * effect has eight sub-columns and its neighbour may have six — so the index
   * is re-seated against the destination lane's list after every crossing.
   */
  stepSubCursor(dir) {
    const c = this.store.cursor;
    const chans = this.store.doc.channelCount;
    this.seatCursor(); // a narrow walk is the row's: start from where it shows the cursor
    let idx = this.subPosFor(c.ch).findIndex(([s, n]) => s === c.sub && n === c.nib);
    if (idx < 0) idx = 0;
    idx += dir;
    if (idx < 0) {
      if (c.ch > 0) { c.ch--; idx = this.subPosFor(c.ch).length - 1; } else idx = 0;
    } else if (idx >= this.subPosFor(c.ch).length) {
      if (c.ch < chans - 1) { c.ch++; idx = 0; } else idx = this.subPosFor(c.ch).length - 1;
    }
    [c.sub, c.nib] = this.subPosFor(c.ch)[idx];
    this.wantCursor();
  }

  /** Dedupe writes by (pat,row) — lanes sharing a pattern would otherwise
   *  produce two writes to the same cell and corrupt the undo capture. */
  dedupeWrites(fn) {
    const map = new Map();
    fn((pat, row, bytes) => map.set(`${pat}:${row}`, { pat, row, bytes: Uint8Array.from(bytes) }));
    return [...map.values()];
  }

  copySelection() {
    const b = this.selBounds();
    if (!b) return false;
    this.store.clipboard = this._blockAt(b, this.selCols());
    return true;
  }

  /** The cells of `b` (selBounds), of which a paste will carry the columns `cols`. */
  _blockAt(b, cols) {
    const rows = b.r1 - b.r0 + 1, chans = b.c1 - b.c0 + 1;
    const block = makeBlock(rows, chans, this.wide());
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < chans; c++) {
        const t = this.cellAt(b.r0 + r, b.c0 + c);
        if (t) blockCell(block, r, c).set(cellToBytes(t.cell, this.wide()));
      }
    }
    block.cols = cols;
    return block;
  }

  /** Put `block` in at `a`, in its own lanes, and push what is there down. It
   *  stays inside the cue `a` is in, as Insert does: that cue's patterns are
   *  what moves, and the block ends where the cue does. Returns the rows that
   *  went in, 0 for none. */
  _insertBlock(block, a, cols, remap = null) {
    const loc = this.locate(a.row);
    if (!loc) return 0;
    const wide = this.wide();
    const writes = this.dedupeWrites((push) => {
      for (let ch = 0; ch < block.chans; ch++) {
        const t = this.cellAt(a.row, a.ch + ch);
        if (!t) continue;
        const lane = Array.from({ length: block.rows }, (_, r) => remapFxBytes(blockCell(block, r, ch), remap, wide));
        for (const w of insertPasteRows(this.patternFor(t.pat), t.pat, t.rowInCue, lane, cols, wide)) push(w.pat, w.row, w.bytes);
      }
    });
    if (!writes.length) return 0;
    this.store.undo.apply(setCellsBytesOp(this.store.songIndex, writes));
    return Math.min(block.rows, loc.entry.rowLimit - loc.rowInCue);
  }

  /** A copy of the block straight after it, pushing down what is there. The
   *  copy is selected then, by the same columns, so the next one goes after it.
   *  With no block it is the cursor's cell, and the cursor goes to the copy. A
   *  block that ends with its cue has no room after it: into the next cue it
   *  would push that one's music off its end. The clipboard is left alone. */
  duplicateBlock() {
    const c = this.store.cursor, sel = this.selBounds();
    if (!sel && !this._loneCell()) return false;
    const b = sel ?? { r0: c.row, r1: c.row, c0: c.ch, c1: c.ch };
    const end = this.locate(b.r1), at = b.r1 + 1;
    if (!end || end.rowInCue + 1 >= end.entry.rowLimit) return false;
    const cols = sel ? this.selCols() : EVERY_COL;
    const rows = this._insertBlock(this._blockAt(b, cols), { row: at, ch: b.c0 }, cols);
    if (!rows) return false;
    if (sel) {
      const up = this.sel.row < this.sel.aRow, last = at + rows - 1;
      this.sel = { ...this.sel, aRow: up ? last : at, row: up ? at : last };
      c.row = this.sel.row;
      this.keepCursorVisible();
      this.store.emit("cursor");
    } else this.moveCursor(1, 0);
    this.invalidate();
    return true;
  }

  cutSelection() {
    if (!this.copySelection()) return false;
    this.clearRegion(this.selBounds(), this.selCols());
    return true;
  }

  deleteSelection() {
    const b = this.selBounds();
    if (!b) return false;
    this.clearRegion(b, this.selCols());
    return true;
  }

  clearRegion(b, cols = ALL_COLS) {
    const empty = emptyCellBytes(this.wide());
    const writes = this.dedupeWrites((push) => {
      for (let r = b.r0; r <= b.r1; r++) {
        for (let ch = b.c0; ch <= b.c1; ch++) {
          const t = this.cellAt(r, ch);
          // overlay only the selected columns' empty bytes onto the cell
          if (t) push(t.pat, t.rowInCue, overlayCols(cellToBytes(t.cell, this.wide()), empty, cols, this.wide()));
        }
      }
    });
    if (writes.length) {
      this.store.undo.apply(setCellsBytesOp(this.store.songIndex, writes));
      this.invalidate();
    }
  }

  /** Where a paste lands: the TOP-LEFT of the block selection when there is
   *  one — the corner you started the drag from, not the cursor, which sits
   *  wherever the drag happened to end — otherwise the cursor. */
  pasteAnchor() {
    const b = this.selBounds();
    const c = this.store.cursor;
    return b ? { row: b.r0, ch: b.c0 } : { row: c.row, ch: c.ch };
  }

  /** `mode`: how it meets what is there already (doc/clipboard.js): "" writes
   *  over it, "porous", "mix", "fill" and "insert" do not. */
  paste(mode = "") {
    const block = this.store.clipboard;
    if (!block) return false;
    const wide = this.wide();
    // An effect-column block pastes into whichever effect column the caret is
    // on, first slot or second (item 127); everything else lands where it came
    // from. `cols` follows the remap so the OTHER slot is left alone.
    const remap = fxPasteRemap(block.cols, subToCol(this.store.cursor.sub ?? 0), wide);
    const cols = remap ? [remap.to] : (block.cols ?? ALL_COLS);
    const a = this.pasteAnchor();
    const inserted = mode === "insert" ? this._insertBlock(block, a, cols, remap) : 0;
    const writes = mode === "insert" ? [] : this.dedupeWrites((push) => {
      for (let r = 0; r < block.rows; r++) {
        for (let ch = 0; ch < block.chans; ch++) {
          const t = this.cellAt(a.row + r, a.ch + ch);
          if (!t) continue;
          // merge only the block's columns onto the destination cell
          const src = remapFxBytes(blockCell(block, r, ch), remap, wide), dest = cellToBytes(t.cell, wide);
          const use = pasteColumns(mode, src, dest, cols);
          if (use.length) push(t.pat, t.rowInCue, overlayCols(dest, src, use, wide));
        }
      }
    });
    if (!writes.length && !inserted) return false;
    if (writes.length) this.store.undo.apply(setCellsBytesOp(this.store.songIndex, writes));
    const map = this.getMap();
    const chans = this.store.doc.channelCount;
    this.sel = {
      aRow: a.row, aCh: a.ch, aSub: 0, sub: lastSub(this.fx2On(a.ch)), whole: true,
      row: Math.min(a.row + (inserted || block.rows) - 1, map.totalRows - 1),
      ch: Math.min(a.ch + block.chans - 1, chans - 1),
    };
    this.invalidate();
    return true;
  }

  /** Canvas-relative coords → {row, ch, sub, nib}, or null off-grid. */
  hitTest(x, y) {
    if (y < this.headerH()) return null;
    const row = Math.floor(this.scrollRow) + Math.floor((y - this.headerH()) / this.rowH());
    const map = this.getMap();
    if (!map || row < 0 || row >= map.totalRows) return null;
    const strip = this.stripAt(x, true);
    if (!strip) return null;
    // Mini Mode shows no columns to land on: the lane and the row.
    if (this.mini()) return { row, ch: strip.ch, sub: SUB_NOTE, nib: 0 };
    const charX = (x - strip.x - 2) / CHAR_W;
    const [sub, nib] = this.narrow()
      ? narrowCharToSub(charX, this.shownAt(row, strip.ch), this.panW())
      : charToSub(charX, this.wide(), this.fx2On(strip.ch), this.surround());
    return { row, ch: strip.ch, sub, nib };
  }

  /**
   * Wheel-over-the-cursor-cell editing (record mode): the hovered column steps
   * by one unit — notes by one degree of the ACTIVE pitch table (a quarter-tone
   * in 24-TET, a semitone in 12-TET…), inst/vol/pan/fx by ±1. Consecutive
   * ticks coalesce into one undo entry.
   */
  wheelEdit(e, dir) {
    if (this.mini()) return false; // a view (item 357): the wheel scrolls
    const store = this.store;
    const p = localPoint(this.canvas, e);
    const hit = this.hitTest(p.x, p.y);
    if (!hit) return false;
    const c = store.cursor;
    if (hit.row !== c.row || hit.ch !== c.ch) return false;
    const target = this.cursorCell();
    if (!target) return false;
    const cell = target.cell;
    // An empty sub-column (shown as dots) is not wheel-editable — the wheel just
    // scrolls the view instead of conjuring a value out of nothing.
    if (subIsEmpty(hit.sub, cell)) return false;

    let fields = null;
    switch (hit.sub) {
      case SUB_NOTE: fields = { note: stepNoteCell(cell.note, this.notationAt(target, c.ch), dir) }; break;
      case SUB_INST: fields = { instrment: clampInt(cell.instrment + dir, 0, 255) }; break;
      // vol/pan: a fine slide steps its SIGNED delta (item 87), everything else
      // the plain value; neither ever steps into the no-op sentinel.
      case SUB_VOL: fields = volPanStep(false, cell, dir, this.wide()); break;
      case SUB_PAN:
        // In a wide cell the panning column's first two digits are the
        // elevation, which steps on its own signed axis.
        fields = this.wide() && this.surround() === 2 && c.nib >= 1 && c.nib <= 2
          ? elevationStep(cell, dir)
          : volPanStep(true, cell, dir, this.wide(), this.surround());
        break;
      case SUB_FX_OP: fields = { effect: clampInt(cell.effect + dir, 0, 35) }; break;
      case SUB_FX_ARG: fields = { effectArg: clampInt(cell.effectArg + dir, 0, 0xffff) }; break;
      case SUB_FX2_OP: fields = { effect2: clampInt(cell.effect2 + dir, 0, 35) }; break;
      case SUB_FX2_ARG: fields = { effectArg2: clampInt(cell.effectArg2 + dir, 0, 0xffff) }; break;
    }
    if (fields === null) return false;
    store.undo.apply(setCellOp(store.songIndex, target.pat, target.rowInCue, fields,
      `wheel:${target.pat}:${target.rowInCue}:${c.ch}:${hit.sub}`));
    this.invalidate();
    return true;
  }

  moveCursor(dRow, dCh) {
    const map = this.getMap();
    if (!map) return;
    this.sel = null; // plain navigation drops any block selection
    const c = this.store.cursor;
    const chans = this.store.doc.channelCount;
    c.row = clampInt(c.row + dRow, 0, map.totalRows - 1);
    c.ch = clampInt(c.ch + dCh, 0, chans - 1);
    this.clampCursorSub(); // the lane we landed on may show fewer columns
    this.seatCursor();     // …or, narrow, a different one
    this.keepCursorVisible();
    this.store.emit("cursor");
  }

  /** Move through sub-positions (nibble-level), wrapping across lanes. */
  moveSubCursor(dir) {
    this.sel = null; // plain navigation drops any block selection
    this.stepSubCursor(dir);
    this.keepCursorVisible();
    this.store.emit("cursor");
  }

  // Lookahead-scrolling (item 42): the cursor moves freely inside the central
  // 64% of the viewport; the view only scrolls once the cursor enters the 18%
  // edge band, and then just enough to bring it back to that band's boundary.
  // (Playback follow still centres — it uses centreRow, not this.)
  keepCursorVisible() {
    const map = this.getMap();
    if (!map) return;
    const c = this.store.cursor;
    this.scrollRow = lookahead(c.row, this.scrollRow, this.visibleRows(),
      Math.max(0, map.totalRows - this.visibleRows()));
    this.scrollCh = lookahead(c.ch, this.scrollCh, this.visibleChans(), this.maxScrollCh());
  }

  /** Read view of pattern `patNum`: the materialised one, else the shared empty
   *  pattern — a cue may address any number (item 48), and an unmaterialised one
   *  displays and edits as empty (the first edit materialises it via the op).
   *  Same contract as PatternPane.pattern(). */
  patternFor(patNum) {
    const { store } = this;
    return store.doc.patternAt(store.songIndex, patNum) ?? store.doc.emptyPattern();
  }

  /**
   * Ditto ghost map for a pattern played under a cue of `rowLimit` rows
   * (the endRow clamp is cue-dependent, so that's part of the cache key).
   * Rebuilt per draw — patterns repeat across lanes, hence the memo.
   */
  ghostsFor(patNum, rowLimit) {
    if (this.store.ghosts === false) return EMPTY_GHOSTS;
    const key = `${patNum}:${rowLimit}`;
    let g = this._ghosts.get(key);
    if (g === undefined) {
      g = dittoGhosts(this.patternFor(patNum), rowLimit, this.wide());
      this._ghosts.set(key, g);
    }
    return g;
  }

  /** Forget every bend chain — anything that changes a pattern, the cue list
   *  or the song invalidates the lot, since a chain is the song read in
   *  order. Cheap: they rebuild lazily, and only as far as the view looks. */
  dropBends() { this._bends.clear(); this._plots.clear(); this._clock = null; }

  /**
   * The row clock for cue `cue` (bendghosts.js createRowClock): ticks per row
   * and pattern-delay passes as the WHOLE song makes them, so a lane whose
   * speed is set on another lane slides at the speed it plays at. Extended
   * down the cue list as far as asked, like a bend chain. Not gated on the
   * Ghosts switch: the pitch plot runs on it too.
   */
  clockFor(cue) {
    const entries = this.getMap()?.entries;
    if (!entries || cue < 0 || cue >= entries.length) return null;
    const { store } = this;
    let c = this._clock;
    if (c === null) {
      const { speed, wide } = bendContext(store.doc, store.song);
      c = this._clock = { clock: createRowClock({ speed, wide }), maps: [], next: 0, ditto: new Map(), wide };
    }
    const chans = store.doc?.channelCount ?? 0;
    for (; c.next <= cue; c.next++) {
      const e = entries[c.next];
      const lanes = [];
      if (e.info) {
        for (let ch = 0; ch < chans; ch++) {
          const patNum = store.song.cues[e.cue][ch] & 0x7fff;
          if (patNum === PATTERN_EMPTY) continue; // row.c skips the lane whole
          const pattern = this.patternFor(patNum);
          const key = patNum * 0x10000 + e.rowLimit;
          let ditto = c.ditto.get(key);
          if (ditto === undefined) {
            ditto = pattern ? dittoGhosts(pattern, e.rowLimit, c.wide) : null;
            c.ditto.set(key, ditto);
          }
          lanes.push({ pattern, ditto });
        }
      }
      c.maps[c.next] = c.clock.run(lanes, e.rowLimit);
    }
    return c.maps[cue];
  }

  /**
   * One lane's absolute-pitch plot for the WHOLE song, indexed by absolute
   * row (item 198.5). Built lazily per lane, so a 64-lane song only ever pays
   * for the handful of lanes on screen, and dropped whole by dropBends.
   */
  plotFor(ch) {
    const { store } = this;
    // The band's width is the TUNING's period, so a retune invalidates every
    // plot — and does not always arrive as an edit.
    if (this._plotPreset !== store.pitchPreset) {
      this._plotPreset = store.pitchPreset;
      this._plots.clear();
    }
    let geo = this._plots.get(ch);
    if (geo !== undefined) return geo;
    const map = this.getMap();
    const wide = this.wide();
    const rows = new Array(map?.totalRows ?? 0).fill(0);
    // The plot draws what SOUNDS, so it runs its own ditto expansion and its
    // own bend simulation rather than reading the view's — those two are
    // gated on the Ghosts switch, and a contour that straightened itself out
    // when the grey was turned off would be lying about the song. One sim per
    // lane, down the cue list in order, exactly as bendsFor does it.
    const sim = createBendSim(bendContext(store.doc, store.song));
    const mem = { j: 0, jExt1: 0, jExt2: 0 }; // J's recall, carried down the lane
    for (const e of map?.entries ?? []) {
      if (!e.info) continue; // an empty cue slot plays nothing on any lane
      const patNum = store.song.cues[e.cue][ch] & 0x7fff;
      // …and says nothing: the voice rings on, a bend under way moving on.
      if (patNum === PATTERN_EMPTY) { sim.run(null, { rowLimit: e.rowLimit, clock: this.clockFor(e.cue) }); continue; }
      const pat = this.patternFor(patNum);
      const ditto = dittoGhosts(pat, e.rowLimit, this.wide());
      const pitches = [];
      const bend = sim.run(pat, { rowLimit: e.rowLimit, ditto, pitches, clock: this.clockFor(e.cue) });
      for (let r = 0; r < e.rowLimit; r++) {
        const cell = pat[r];
        const g = ditto[r] ?? null;
        // A ditto repeat is a row that IS written down somewhere, so it
        // speaks first; a bend trail only ever reports a pitch nothing wrote
        // — and either way the tick is the pitch that row SOUNDS (item 250).
        const note = plotNote(g?.note ?? bend[r]?.note ?? cell.note, pitches[r]);
        // …and a ditto repeats the source row's EFFECT too, arpeggio included.
        const fx = g?.fx
          ? { effect: g.fx[0], effectArg: g.fx[1], effect2: 0, effectArg2: 0 }
          : cell;
        rows[e.startRow + r] = { note, arp: arpOffsets(fx, wide, mem) };
      }
    }
    geo = plotGeometry(plotSeries(rows, store.pitchPreset));
    this._plots.set(ch, geo);
    return geo;
  }

  /**
   * Bend ghost map for whatever lane `ch` plays in song-map entry `ei` —
   * what a slide or a portamento is holding at each row's tick 0.
   *
   * Unlike the ditto map this CANNOT be memoised per pattern: a bend crosses
   * the boundary between one cue and the next, so the same pattern reached
   * from two different places in the song is holding two different things on
   * its first rows. What is cached instead is one running simulation per
   * LANE, plus the maps it has already produced — extended to whichever
   * entry is asked for, which is how the cost stays proportional to what the
   * view is actually looking at rather than to the length of the song.
   */
  bendsFor(ch, cue) {
    if (this.store.ghosts === false) return EMPTY_GHOSTS;
    // songMap() emits one entry per cue from 0 up, so a cue number IS its
    // index in the chain — which is the right way round to think about it
    // anyway: the chain is the cue list, read in order, exactly as played.
    const entries = this.getMap()?.entries;
    if (!entries || cue < 0 || cue >= entries.length) return EMPTY_GHOSTS;
    let chain = this._bends.get(ch);
    if (chain === undefined) {
      chain = { sim: createBendSim(bendContext(this.store.doc, this.store.song)), maps: [], next: 0 };
      this._bends.set(ch, chain);
    }
    for (; chain.next <= cue; chain.next++) {
      const e = entries[chain.next];
      const patNum = e.info ? (this.store.song.cues[e.cue][ch] & 0x7fff) : PATTERN_EMPTY;
      // An empty cue slot is not silence with a fresh start after it: row.c
      // skips the lane before it resets anything, so the note rings on
      // holding everything it had, and a bend under way moves on.
      if (patNum === PATTERN_EMPTY) {
        if (e.info) chain.sim.run(null, { rowLimit: e.rowLimit, clock: this.clockFor(chain.next) });
        chain.maps[chain.next] = EMPTY_GHOSTS;
      } else {
        chain.maps[chain.next] = chain.sim.run(this.patternFor(patNum), {
          rowLimit: e.rowLimit,
          ditto: this.ghostsFor(patNum, e.rowLimit),
          clock: this.clockFor(chain.next),
        });
      }
    }
    return chain.maps[cue] ?? EMPTY_GHOSTS;
  }

  /** The pattern cell at (row, ch), or null (empty cue slot / off-map). */
  cellAt(row, ch) {
    const { store } = this;
    if (ch < 0 || ch >= store.doc.channelCount) return null;
    const loc = this.locate(row);
    if (!loc) return null;
    const patNum = store.song.cues[loc.entry.cue][ch] & 0x7fff;
    if (patNum === PATTERN_EMPTY) return null;
    return { pat: patNum, rowInCue: loc.rowInCue, cell: this.patternFor(patNum)[loc.rowInCue] };
  }

  /** Which pattern the cursor is sitting on, and in which cue slot — what a
   *  Cues view in the other pane highlights while this one has the keyboard.
   *  Null on an empty slot or past the end of the song. */
  linkPattern() {
    const { store } = this;
    const ch = store.cursor.ch;
    if (!store.song || ch < 0 || ch >= store.doc.channelCount) return null;
    const loc = this.locate(store.cursor.row);
    if (!loc) return null;
    const pat = store.song.cues[loc.entry.cue][ch] & 0x7fff;
    return pat === PATTERN_EMPTY ? null : { pat, cue: loc.entry.cue, ch };
  }

  /** The pattern cell under the cursor, or null (empty cue slot / off-map). */
  cursorCell() { return this.cellAt(this.store.cursor.row, this.store.cursor.ch); }

  /** The instrument lane `ch` comes into cue `cue` with (instcontext.js),
   *  kept until the next announcement — the grid asks for every lane it
   *  paints, and only where a note has no instrument above it in its pattern. */
  leadInst(ch, cue) {
    const store = this.store;
    // Kept while the song is unedited — a cursor move announces too, and the
    // walk back through the cues is not worth redoing for one.
    const stamp = `${store.songIndex}:${store.doc.editSerial}`;
    if (this._leadInsts?.stamp !== stamp || this._leadInsts.doc !== store.doc) {
      this._leadInsts = { stamp, doc: store.doc, map: new Map() };
    }
    const key = cue * 256 + ch;
    let v = this._leadInsts.map.get(key);
    if (v === undefined) { v = instrumentBefore(store.song, ch, cue, 0); this._leadInsts.map.set(key, v); }
    return v;
  }

  /** The preset the note of `target` (a cellAt answer) on lane `ch` is
   *  spelled in — its instrument's, else the lane's, else the song's (item 374). */
  notationAt(target, ch) {
    return target ? cellNotation(this.store, ch, this.patternFor(target.pat), target.rowInCue) : this.store.pitchPreset;
  }

  /** Is the note column showing numbers at the cursor, and taking digits? */
  rawHere() {
    return rawNoteView(this.store.rawNoteView, this.notationAt(this.cursorCell(), this.store.cursor.ch));
  }

  /** What a typed key goes into: "note", "value" (any other column, and a note
   *  column of raw numbers), or null where nothing typed lands. */
  entryColumn() {
    // Mini Mode (item 357) is a view: nothing typed lands in a cell nobody can read.
    if (!this.store.record || this.mini()) return null;
    this.seatCursor();
    return this.store.cursor.sub === SUB_NOTE && !this.rawHere() ? "note" : "value";
  }

  /**
   * Record-mode key dispatch. Returns true when consumed. `jam` provides
   * octave/currentInst context and auditions entered notes. `e` is a key, or
   * {command} (edit.js interpretEditKey).
   */
  processEditKey(e, jam) {
    if (this.mini()) return false;
    const c = this.store.cursor;
    this.seatCursor(); // narrow: the key goes to the column the slot shows
    return this.editKey(e, jam, c.sub, c.nib, this.rawHere());
  }

  /**
   * A cap clicked on the keymap strip (item 207). In record mode it is note
   * entry exactly as its key is — the note, the current instrument, the
   * audition and the step — except that it always writes the NOTE column,
   * whichever column the cursor is on and over a raw-hex note column too: a cap
   * can only mean a note, never a hex digit. True when it entered one.
   */
  enterCapNote(code, jam) {
    if (this.mini()) return false;
    return this.editKey(capKey(code), jam, SUB_NOTE, 0, false);
  }

  /** A MIDI keyboard's key in record mode (item 379): note entry exactly as
   *  a cap's — the note column, the current instrument, the audition and the
   *  step. `noteFor(preset)` is its note in a notation, `volume` its velocity
   *  as a volume SET (or undefined). True when it entered one. */
  enterMidiNote(id, noteFor, volume, jam) {
    if (this.mini()) return false;
    return this.editKey({ code: id, key: "", repeat: false, shiftKey: false, noteFor, volume }, jam, SUB_NOTE, 0, false);
  }

  /** Record-mode entry of one key into the cursor's cell, read as column
   *  `sub`/`nib` — the shared body of processEditKey, enterCapNote and
   *  enterMidiNote. */
  editKey(e, jam, sub, nib, rawHex) {
    const store = this.store;
    if (!store.record) return false;
    const target = this.cursorCell();
    if (!target) return false;
    const c = store.cursor;
    const continues = jam.currentInst > 0 && !!store.doc?.isLyricSlot(jam.currentInst) &&
      lyricContinues(store.doc.songs[store.songIndex].patterns[target.pat] ?? [], target.rowInCue, jam.currentInst);
    const action = interpretEditKey(
      { code: e.code, key: e.key, repeat: e.repeat, shiftKey: e.shiftKey, command: e.command, noteFor: e.noteFor, volume: e.volume },
      sub, nib, target.cell,
      { octave: jam.octave, transpose: jam.transpose, currentInst: jam.currentInst,
        // The note goes in, in its instrument's or its lane's notation (item 374).
        preset: entryNotation(store, c.ch, this.patternFor(target.pat), target.rowInCue, jam.currentInst, !continues),
        rawHex,
        lyricContinues: continues,
        keymap: store.keymap, quoteKey: store.quoteKey, shiftQuoteKey: store.shiftQuoteKey,
        wideCells: store.doc?.wideCells === true, surround: this.surround() });
    if (!action) return false;

    if (action.fields) {
      store.undo.apply(setCellOp(store.songIndex, target.pat, target.rowInCue, action.fields));
    }
    if (action.jamNote !== undefined) {
      // A MIDI key is the jam's to track whatever the layout claims.
      jam.hold(e.code, action.jamNote, e.noteFor ? true : undefined);
    }
    if (action.advanceNib) {
      this.moveSubCursor(1);
    } else if (action.advanceRow) {
      c.nib = 0; // field complete: back to its first nibble
      this.moveCursor(store.editStep, 0);
    }
    this.invalidate();
    return true;
  }

  /** What the edits below act on with no block: the cursor's cell, in record
   *  mode. With one they work in any mode, as Delete and paste do. */
  _loneCell() { return this.store.record && !this.mini() ? this.cursorCell() : null; }

  /** Insert an empty row at the cursor (`dir` +1) or take one out (−1), in the
   *  lane's pattern, or with `all` in every pattern of the cue. With a block
   *  it is as many rows as the block has, from its first, in the block's lanes,
   *  as far as the cue its first row is in goes. `prev` takes out the row above
   *  the cursor and goes up to it. True when there was a cell to act on. */
  shiftRows(dir, all = false, prev = false) {
    const store = this.store;
    const b = prev ? null : this.selBounds();
    if (!b && !this._loneCell()) return false;
    const c = store.cursor, absRow = b ? b.r0 : c.row, loc = this.locate(absRow);
    if (!loc) return false;
    const row = loc.rowInCue - (prev ? 1 : 0);
    if (row < 0) return true;
    const n = b ? Math.min(b.r1 - b.r0 + 1, loc.entry.rowLimit - loc.rowInCue) : 1;
    const [c0, c1] = all ? [0, store.doc.channelCount - 1] : b ? [b.c0, b.c1] : [c.ch, c.ch];
    const pats = new Set();
    for (let ch = c0; ch <= c1; ch++) { const at = this.cellAt(absRow, ch); if (at) pats.add(at.pat); }
    const writes = [...pats].flatMap((pat) => {
      const cells = store.doc.patternAt(store.songIndex, pat);
      return cells ? rowShiftWrites(cells, pat, row, dir, this.wide(), n) : [];
    });
    if (writes.length) store.undo.apply(setCellsBytesOp(store.songIndex, writes));
    if (prev) this.moveCursor(-1, 0);
    this.invalidate();
    return true;
  }

  /** Blank the cursor's whole cell, and step down. */
  wipeCell() {
    const at = this._loneCell();
    if (!at) return false;
    this.store.undo.apply(setCellsBytesOp(this.store.songIndex, [{ pat: at.pat, row: at.rowInCue, bytes: emptyCellBytes(this.wide()) }]));
    this.moveCursor(this.store.editStep, 0);
    return true;
  }

  /** Every instrument number in the block, or the cursor's, becomes `inst`. */
  setInstrument(inst) {
    const c = this.store.cursor;
    const cells = this.hasSelection() ? this.toolCells(null, c.ch)
      : this._loneCell() ? [{ pat: this.cursorCell().pat, row: this.cursorCell().rowInCue }] : [];
    const writes = cells.filter(({ pat, row }) => this.store.doc.patternAt(this.store.songIndex, pat)?.[row]?.instrment)
      .map(({ pat, row }) => ({ pat, row, fields: { instrment: inst } }));
    if (writes.length) this.store.undo.apply(setCellsEachOp(this.store.songIndex, writes));
    this.invalidate();
    return cells.length > 0;
  }

  /**
   * Ctrl+arrows: nudge the block selection, or — with none — the cursor's
   * column. `coarse` is Ctrl+↑/↓ (a note by a period, a number by 16), else
   * Ctrl+←/→ (a degree, or 1). `notes`: the note column alone, wherever the
   * cursor or the block is. A selection moves in any mode, as Delete and
   * paste do; the lone cursor cell is an edit like typing, so record only.
   * Returns true when consumed.
   */
  nudge(dir, coarse, notes = false) {
    const store = this.store;
    // Each note steps in its own notation (item 374).
    const ctx = (t, ch) => ({ preset: this.notationAt(t, ch), wide: this.wide(), surround: this.surround() });
    const b = this.selBounds();
    let writes;
    if (b) {
      const cols = notes ? [COL_NOTE] : this.selCols();
      const byCell = new Map(); // lanes sharing a pattern name one cell twice
      for (let r = b.r0; r <= b.r1; r++) {
        for (let ch = b.c0; ch <= b.c1; ch++) {
          const t = this.cellAt(r, ch);
          if (!t) continue;
          const key = `${t.pat}:${t.rowInCue}`;
          if (byCell.has(key)) continue;
          // A hidden second effect stays out of it, as it does of the block.
          const laneCols = this.fx2On(ch) ? cols : cols.filter((c) => c !== COL_FX2);
          const fields = nudgeColumns(laneCols, t.cell, dir, coarse, ctx(t, ch));
          if (fields) byCell.set(key, { pat: t.pat, row: t.rowInCue, fields });
        }
      }
      writes = [...byCell.values()];
    } else {
      if (!store.record) return false;
      const target = this.cursorCell();
      if (!target) return false;
      this.seatCursor();
      const c = store.cursor;
      const fields = notes ? nudgeColumns([COL_NOTE], target.cell, dir, coarse, ctx(target, c.ch))
        : nudgeCursor(c.sub, c.nib, target.cell, dir, coarse, ctx(target, c.ch));
      writes = fields ? [{ pat: target.pat, row: target.rowInCue, fields }] : [];
    }
    if (writes.length) {
      store.undo.apply(setCellsEachOp(store.songIndex, writes));
      this.invalidate();
    }
    return true;
  }

  /**
   * One of the keyboard's movements (shortcuts.js, group "move"); `extend`
   * grows the block there instead. True when it is one this view has.
   */
  move(id, extend = false) {
    const c = this.store.cursor;
    const by = (dRow, dCh = 0) => {
      if (extend) this.extendSelection(dRow, dCh); else this.moveCursor(dRow, dCh);
      return true;
    };
    /** To row `at(entry)` of the cursor's cue. */
    const inCue = (at) => { const loc = this.locate(c.row); return loc ? by(at(loc.entry) - loc.rowInCue) : true; };
    const toSub = ([sub, nib]) => { if (extend) this._ensureSel(); c.sub = sub; c.nib = nib; return by(0); };
    const walk = this.subPosFor(c.ch);
    switch (id) {
      case "up": return by(-1);
      case "down": return by(1);
      case "left": case "right": {
        const dir = id === "left" ? -1 : 1;
        if (extend && this.cellBlocks()) return by(0, dir); // whole cells grow by whole lanes
        if (extend) this.extendSelectionSub(dir); else this.moveSubCursor(dir);
        return true;
      }
      case "page_up": return by(-16);
      case "page_down": return by(16);
      case "prev_lane": case "next_lane":
        c.sub = SUB_NOTE; c.nib = 0;
        this.moveCursor(0, id === "prev_lane" ? -1 : 1);
        return true;
      case "lane_left": return by(0, -1);
      case "lane_right": return by(0, 1);
      case "lanes_left": return by(0, -4);
      case "lanes_right": return by(0, 4);
      case "lane_first": return by(0, -c.ch);
      case "lane_last": return by(0, lastLaneFrom(this.store, c.ch) - c.ch);
      case "beat_up": this.jumpGrid(-1, false, extend); return true;
      case "beat_down": this.jumpGrid(1, false, extend); return true;
      case "cue_up": this.jumpGrid(-1, true, extend); return true;
      case "cue_down": this.jumpGrid(1, true, extend); return true;
      case "cue_first": return inCue(() => 0);
      case "cue_last": return inCue((e) => e.rowLimit - 1);
      case "song_first": return by(-1e9);
      case "song_last": return by(1e9);
      case "step_back": return by(-Math.max(1, this.store.editStep));
      // Impulse Tracker's Home and End: the cell's edge, then the song's side, then the cue's
      case "home_steps":
        if (c.sub !== walk[0][0] || c.nib !== walk[0][1]) return toSub(walk[0]);
        return c.ch > 0 ? by(0, -c.ch) : inCue(() => 0);
      case "end_steps": {
        const [sub, nib] = walk[walk.length - 1];
        if (c.sub !== sub || c.nib !== nib) return toSub([sub, nib]);
        const lane = lastLaneFrom(this.store, c.ch);
        return c.ch < lane ? by(0, lane - c.ch) : inCue((e) => e.rowLimit - 1);
      }
      default: {
        const quarter = /^quarter_(\d)$/.exec(id), lane = /^go_lane_(\d+)$/.exec(id);
        if (quarter) return inCue((e) => Math.floor((e.rowLimit * (quarter[1] - 1)) / 4));
        if (lane) return by(0, lane[1] - 1 - c.ch);
        return false;
      }
    }
  }

  /** Shift+Ctrl(+Alt)+↑/↓: to the next (dir +1) or previous beat — or, with
   *  `cue`, the start of the next or previous cue. `extend` (selection mode)
   *  grows the block there instead of moving. */
  jumpGrid(dir, cue, extend = false) {
    const map = this.getMap();
    if (!map) return;
    const every = cue ? Infinity : (c) => this.store.beatsAt(c).pri; // each cue's own (item 388)
    const d = gridStepRow(map.entries, this.store.cursor.row, dir, every) - this.store.cursor.row;
    if (extend) this.extendSelection(d, 0);
    else this.moveCursor(d, 0);
  }

  /** Per-frame: follow playback + repaint when needed. */
  frame() {
    const store = this.store;
    if (!store.doc) return;
    const audio = store.audio;
    let playRow = -1;
    const playing = audio ? audio.isPlaying() : false;
    if (playing) {
      const map = this.getMap();
      const cue = audio.getCuePosition();
      const entry = map?.entries[cue];
      if (entry) {
        playRow = entry.startRow + Math.min(audio.getTrackerRow(), entry.rowLimit - 1);
        if (this.followsPlayback) {
          const centred = playRow - this.visibleRows() / 2;
          const target = Math.max(0, Math.min(centred, map.totalRows - 4));
          if (Math.abs(target - this.scrollRow) > 0.01) {
            this.scrollRow = target;
            this.needsRedraw = true;
          }
        }
      }
    }
    if (this.hold.active) this.needsRedraw = true; // the gauge travels every frame
    // The wavescopes (item 358) move under a jam on a stopped transport too,
    // and once more after it, to show the lanes gone quiet.
    const scoping = this.scopeOn() && !!audio && (playing || audio.isJamming());
    const header = playing || scoping || this._scopeWasLive === true;
    this._scopeWasLive = scoping;
    if (this.needsRedraw || header) {
      // While a song plays, the header's meters and live notes move every
      // frame — but the rows under them move once a ROW at most, and a full
      // repaint is thousands of glyphs. So a frame that nothing but playback
      // has touched repaints the header band alone and leaves the rows' pixels
      // where they are, keyed on everything those rows are painted from.
      const headerOnly = header && !this.needsRedraw && !this.hold.active &&
        this._gridKey === this.gridKey(playRow) && this._gridTheme === themeColors();
      this.needsRedraw = false;
      this.draw(playRow, headerOnly);
    }
  }

  /**
   * What the rows below the header are painted from, as one comparable key:
   * where they scroll to, how big they are, the play and cursor rows, the
   * selection, record mode, the notation settings — and `store.gen`, which
   * every announced change (an edit, a cursor move, a mute, a view setting)
   * bumps. Two frames with the same key paint the same rows.
   */
  gridKey(playRow) {
    const s = this.store;
    const c = s.cursor;
    const sel = this.sel;
    return `${s.gen}|${Math.floor(this.scrollRow)}|${this.scrollCh}|${this.canvas.width}x${this.canvas.height}@${this.dpr}` +
      `|${this.headerH()}|${playRow}|${c.row},${c.ch},${c.sub},${c.nib}|${s.record}` +
      `|${sel ? `${sel.aRow},${sel.aCh},${sel.row},${sel.ch}` : "-"}` +
      `|${s.pitchPreset}|${s.rawNoteView}|${s.pitchPlot}|${s.ghosts}|${this.followsPlayback}|${this.cells}`;
  }

  /** Pattern number assigned to lane `ch` at the current play/cursor cue. */
  currentPatternFor(ch) {
    const song = this.store.song;
    if (!song) return null;
    const map = this.getMap();
    const audio = this.store.audio;
    let entry = null;
    if (audio && audio.isPlaying() && map) entry = map.entries[audio.getCuePosition()];
    else { const loc = this.locate(this.store.cursor.row); entry = loc?.entry ?? null; }
    if (!entry) return null;
    const words = song.cues[entry.cue];
    if (!words) return null;
    return words[ch] & 0x7fff;
  }

  /** Paint the view. `headerOnly` repaints the header band and nothing else
   *  (frame() decides when the rows below are known to be unchanged). */
  draw(playRow, headerOnly = false) {
    if (playRow === undefined) playRow = -1;
    if (!headerOnly) {
      this._gridKey = this.gridKey(playRow);
      this._gridTheme = themeColors();
      this._paint(playRow, false);
      return;
    }
    const ctx = this.ctx;
    const dpr = this.dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.rect(0, 0, this.canvas.width / dpr, this.headerH());
    ctx.clip();
    try {
      this._paint(playRow, true);
    } finally {
      ctx.restore();
    }
  }

  _paint(playRow, headerOnly) {
    this.lastPlayRow = playRow;
    this._ghosts = new Map(); // ditto ghost maps, memoised for this frame only
    this._hasFx2 = new Map(); // "does this pattern use effect 2", same lifetime
    const C = themeColors();
    const { ctx, store } = this;
    const dpr = this.dpr;
    const W = this.canvas.width / dpr;
    const H = this.canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    const doc = store.doc;
    const song = store.song;
    if (!doc || !song) return;
    const map = this.getMap();
    const strips = this.chanLayout(); // [{ch, x, w}] — widths differ per lane
    const visRows = this.visibleRows() + 1;
    const top = Math.floor(this.scrollRow);
    const audio = store.audio;

    ctx.font = canvasFont(FONT_PX);
    ctx.textBaseline = "middle";

    // ── lane headers: two text rows split by the VU/pan meters ─────
    //   upper: voxnum (L) · live note+inst (C) · pattern number (R, amber)
    //   lower: pattern name (C) — the rename display, alongside the number above
    const headPal = { note: C.fg, sentinel: C.fg2, dim: C.dim, offGrid: C.accent };
    const NOTE_H = 15, UP_Y = 4, UP_MID = UP_Y + NOTE_H / 2; // upper row
    const VU_Y = 23, PAN_Y = 32;                             // meters
    const LANE_MID = 48;                                     // lane-state cells (item 198.3)
    // The radar (#998.6) slots in between the lane state and the name row.
    const radar = this.radarOn();
    const headerH = this.headerH();
    // Narrow cells (item 254) are for watching many lanes, so the header
    // keeps what a watcher reads — the lane, the pattern, the meters and the
    // note sounding, which moves down onto the name row (the name is the
    // Cues tab's to show then). A one-slot lane is too narrow for the two
    // lane-state cells, so their row goes, and everything below moves up.
    const narrow = this.narrow();
    const laneRow = !this.noLaneRow();
    const mini = this.mini(); // item 357: the lane number, the meters, no text beside them
    const lift = laneRow ? 0 : LANE_ROW_H;
    const RADAR_Y = BAND_Y - lift;
    const scope = this.scopeBand(); // item 358: below the radar, above the name
    const NAME_Y = 62 + (radar ? RADAR_H : 0) + (scope ? SCOPE_H : 0) - lift;
    const scopeInk = { bg: C.meterBg, line: C.dim, trace: C.meter, mark: C.accent };
    const surroundModel = store.doc?.songs[store.songIndex]?.surroundModel ?? 0;
    const surroundSong = surroundModel !== 0;
    const spatialSong = surroundModel === SURROUND_SPATIAL;
    // The lane-volume axis is 6-bit in a v2 song and 8-bit in a v3 one, and
    // `M`'s reading has to be scaled by the one this document uses.
    const volMax = store.doc?.wideCells === true ? VOLUME_MAX_WIDE : VOLUME_MAX;
    // One effect palette for the whole frame: the header's lane-state cells
    // and the grid's own effect column are the same notation, so they read
    // from the same inks.
    const fxPal = { op: C.fxOp, a1: C.fxA1, a2: C.fxA2, a3: C.fxA3, dim: C.dim, ext: C.fxExt };
    const restPal = monoPalette(C.dim); // a lane axis the song has never stated
    const pitchPlot = this.store.pitchPlot === true; // item 198.5, off by default
    for (const { ch, x: stripX, w: colW } of strips) {
      // A header panel is the CELL's rectangle, not the strip's: every grid
      // cell is painted from `x - 2` and the lane boundary rule sits on its
      // right edge, so a header drawn from `x` overhangs that rule by 2 px and
      // its text sits 2 px right of the notes underneath it (item 137). The
      // whole header block therefore shares the cell origin.
      const x = stripX - 2;
      ctx.fillStyle = ch % 2 ? C.panel : C.panel2;
      ctx.fillRect(x, 0, colW - 2, headerH - 2);
      const patNum = this.currentPatternFor(ch);

      // upper row: lane number (left) + current pattern number (right, amber)
      ctx.fillStyle = C.dim;
      ctx.textAlign = "left";
      ctx.fillText(String(ch + 1).padStart(2, "0"), x + 4, UP_MID);
      // …and, between them, the hint that this lane is HIDING second effects
      // it actually carries — the column is off by default, so without this the
      // only way to find out is to turn it on lane by lane.
      if (!this.fx2On(ch) && this.patternHasFx2(patNum) && laneRow) {
        ctx.fillStyle = C.fxOp;
        ctx.globalAlpha = 0.75;
        ctx.fillText("ƒx2", x + 4 + 2.4 * CHAR_W, UP_MID);
        ctx.globalAlpha = 1;
      }
      if (patNum !== null && patNum !== PATTERN_EMPTY && !mini) {
        ctx.fillStyle = C.accent;
        ctx.textAlign = "right";
        ctx.fillText(hex4(patNum), x + colW - 6, UP_MID);
        ctx.textAlign = "left";
      }
      // upper row centre: live note + instrument (only while sounding) — or,
      // narrow, the name row's centre
      if (audio && audio.getVoiceActive(ch) && !mini) {
        const groupX = x + Math.round((colW - 7 * CHAR_W) / 2);
        const noteY = narrow ? NAME_Y - NOTE_H / 2 : UP_Y;
        // The same cell as the grid's: a wide one has its pitch prefix before
        // the four cells, for the first of a raw pitch's five digits.
        const wide = this.wide();
        paintNoteCell(ctx, audio.getVoiceNote(ch), store.notationFor(ch, audio.getVoiceInstrument(ch)),
          groupX - (wide ? NOTE_PREFIX_CHARS * CHAR_W : 0), noteY, CHAR_W, NOTE_H, headPal, store.rawNoteView, wide);
        ctx.fillStyle = C.dim;
        ctx.fillText(hex2(audio.getVoiceInstrument(ch)), groupX + 5 * CHAR_W, noteY + NOTE_H / 2);
      }

      // VU
      const barX = x + 4;
      const barW = colW - 12;
      ctx.fillStyle = C.meterBg;
      ctx.fillRect(barX, VU_Y, barW, 7);
      if (audio && audio.getVoiceActive(ch)) {
        const vol = audio.getVoiceEffectiveVolume(ch);
        ctx.fillStyle = C.meter;
        ctx.fillRect(barX, VU_Y, Math.round(barW * vol), 7);
      }
      // pan — in a surround song the strip is the ORTHOGONAL PROJECTION of the
      // source onto the left/right line, i.e. the shadow of the radar dot
      // below: height and depth both collapse onto it, so a hard-left source
      // 60° up reads half-left and one directly behind reads centre.
      ctx.fillStyle = C.meterBg;
      ctx.fillRect(barX, PAN_Y + 2, barW, 3);
      // A mark per source (the lane's voice and each layer of the note), as
      // the radar below has a dot per source; nothing sounding, no mark.
      ctx.fillStyle = C.accent2;
      if (audio && audio.getVoiceActive(ch)) {
        for (const src of audio.getLaneSources(ch, this._srcScratch ??= [])) {
          if (src.loud <= MIN_AUDIBLE) continue; // a muted lane's sources are silent
          const pan = surroundSong ? 0.5 + 0.5 * lateralProjection(src.az, src.el) : src.pan / 255;
          ctx.fillRect(barX + pan * (barW - 3), PAN_Y, 3, 7);
        }
      } else {
        ctx.fillRect(barX + 0.5 * (barW - 3), PAN_Y, 3, 7);
      }

      // ── the LANE axis (item 198.3) ──
      // Everything above is where the sounding NOTE ended up; these two are
      // what the pattern left on the LANE, which no amount of staring at the
      // meters recovers — an `M $2000` twenty rows back is still in force, and
      // a silent lane shows no meter at all. Read as the cells that would put
      // the lane where it already is, in the grid's own field colours.
      const chanVol = audio ? audio.getVoiceChannelVolume(ch) : volMax;
      const chanAz = audio ? audio.getVoiceChannelAzimuth(ch) : 128;
      const chanEl = audio ? audio.getVoiceChannelElevation(ch) : 0;
      // …and whether the SONG put them there. Not "are they at their default":
      // `M $3F00` and `S $8080` write the very values a reset leaves behind,
      // and a lane the song deliberately set to full and centre has been set.
      const volSet = audio ? audio.getVoiceChannelVolumeSet(ch) : false;
      const panSet = audio ? audio.getVoiceChannelPanSet(ch) : false;
      // …and their marks on the two strips, so the number and the picture are
      // the same reading: the volume's is a CEILING (the VU can never pass it,
      // since the lane axis multiplies into the mixer gain), the pan's is where
      // the lane sits before the note axis offsets it.
      ctx.fillStyle = C.fg2;
      ctx.fillRect(barX + Math.round((barW - 1) * Math.min(chanVol / volMax, 1)), VU_Y, 1, 7);
      const lanePan = surroundSong
        ? 0.5 + 0.5 * lateralProjection(chanAz, chanEl)
        : chanAz / 255;
      ctx.fillStyle = C.dim;
      ctx.fillRect(barX + lanePan * (barW - 1), PAN_Y, 1, 7);

      // An axis the song has never stated is painted flat grey rather than in
      // the effect inks — with 32 lanes on screen the colour has to mean "this
      // one was set", not "this column exists". (A dimmed palette, not a
      // globalAlpha: paintFxCell resets the alpha after every digit.)
      const volCell = laneVolumeCell(chanVol);
      const panCell = lanePanCell(surroundModel, chanAz, chanEl);
      const LANE_Y = LANE_MID - ROW_H / 2;
      if (laneRow) {
        paintFxCell(ctx, volCell.effect, volCell.arg, x + 4, LANE_Y, CHAR_W, ROW_H,
          volSet ? fxPal : restPal);
        paintFxCell(ctx, panCell.effect, panCell.arg, x + colW - 8 - 5 * CHAR_W, LANE_Y,
          CHAR_W, ROW_H, panSet ? fxPal : restPal);
      }

      // expanded radar: the source as it really sits, seen from above
      if (radar) {
        this.paintChannelRadar(ctx, C, x, RADAR_Y, ch, colW, audio, spatialSong);
      }

      // the lane's wavescope (item 358)
      if (scope) {
        paintLaneScope(ctx, scopeInk, x + 4, scope.y0, colW - 12, scope.y1 - scope.y0,
          audio ? audio.getLaneScope(ch) : null, this.scopeTrig(ch), this.scopeState(ch));
      }

      // lower row: pattern name, centred + clipped to the column width
      if (!narrow && patNum !== null && patNum !== PATTERN_EMPTY) {
        const nm = unescapeName(this.store.doc.patternName(patNum));
        if (nm) {
          ctx.save();
          ctx.font = canvasCodeFont(FONT_PX);
          ctx.beginPath();
          ctx.rect(x + 2, NAME_Y - 8, colW - 6, 16);
          ctx.clip();
          ctx.fillStyle = C.fg2;
          ctx.textAlign = "center";
          ctx.fillText(nm, x + (colW - 2) / 2, NAME_Y);
          ctx.restore();
          ctx.textAlign = "left";
        }
      }

      // muted lane: dim the header, MUTE tag over the meters
      if (store.voiceMutes[ch]) {
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = C.bg;
        ctx.fillRect(x, 0, colW - 2, headerH - 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = C.fg2;
        ctx.textAlign = "center";
        ctx.fillText(mini ? "M" : "M U T E", x + (colW - 2) / 2, (VU_Y + PAN_Y) / 2 + 3);
        ctx.textAlign = "left";
      }
    }

    // ── rows ──  (a header-only frame stops at the rules below)
    if (!headerOnly) this.seatCursor(); // narrow: the cursor stands on what its row shows
    const cursor = store.cursor;
    const cellMode = this.cellMode();
    const RH = this.rowH();
    // Mini Mode (item 357) draws the pitch plot whatever its switch says: it is
    // the one thing a row a few pixels high has room to show.
    const plotOn = pitchPlot || mini;
    const dittoPal = monoPalette(C.ditto); // ghost cells (pattern ditto)
    const sb = this.selBounds(); // block selection bounds (or null)
    const rowBand = this.isRowBand(); // …and whether it spans every lane
    // the row highlights: the cue's own (sEdt, item 388), else the song's
    const songBeats = store.beats();
    const ownBeats = store.doc.cueBeatsMap(store.songIndex);
    const beatsOf = (cue) => {
      const o = ownBeats.get(cue);
      return o ? { pri: o.pri || songBeats.pri, sec: o.sec || songBeats.sec, sub: o.sub || songBeats.sub } : songBeats;
    };
    const miniCues = []; // Mini Mode's cue labels, painted once the rows are down
    // Which visible rows exist at all, for the register-tab pass at the foot
    // of the frame: it must cover exactly the rows this loop drew, and asking
    // locate() a second time for each of them would scan the cue list twice.
    const shownRows = plotOn ? [] : null;
    for (let r = 0; r < (headerOnly ? 0 : visRows); r++) {
      const absRow = top + r;
      const y = headerH + r * RH;
      const loc = this.locate(absRow);
      if (!loc) continue;
      shownRows?.push(r);
      const { entry, rowInCue } = loc;
      const rank = beatRank(rowInCue, beatsOf(entry.cue));

      // row background banding from the cue's beat divisions
      if (absRow === playRow) {
        ctx.fillStyle = C.playhead;
        ctx.fillRect(0, y, W, RH);
      } else if (rank) {
        ctx.fillStyle = rank === 3 ? C.rowBar : rank === 2 ? C.rowBeat : C.rowSub;
        ctx.fillRect(GUTTER_W, y, W - GUTTER_W, RH);
      }

      // cue boundary line
      if (rowInCue === 0) {
        ctx.strokeStyle = C.cueLine;
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(W, y + 0.5);
        ctx.stroke();
      }

      // gutter: "cue:row" (cue is 4-digit hex); beat rows highlighted; the
      // cursor row gets its own background so it's findable at a glance.
      // A row BAND (a trough drag) is marked in the trough too — the grid
      // highlight alone leaves it invisible wherever the lanes are empty,
      // which is exactly where a row edit is easiest to get wrong.
      if (absRow === cursor.row) {
        ctx.fillStyle = C.cursor;
        ctx.fillRect(0, y, GUTTER_W - 4, RH);
      }
      if (rowBand && absRow >= sb.r0 && absRow <= sb.r1) {
        ctx.fillStyle = C.sel;
        ctx.fillRect(0, y, GUTTER_W - 4, RH);
      }
      // The session's marker (item 379: a control surface's Marker / Nudge),
      // a notch at the trough's edge pointing into the row.
      if (absRow === store.marker) {
        const h = Math.min(RH - 2, 10);
        ctx.fillStyle = C.accent2;
        ctx.beginPath();
        ctx.moveTo(GUTTER_W - 5 - h * 0.6, y + (RH - h) / 2);
        ctx.lineTo(GUTTER_W - 5, y + RH / 2);
        ctx.lineTo(GUTTER_W - 5 - h * 0.6, y + (RH + h) / 2);
        ctx.closePath();
        ctx.fill();
      }
      // (Mini Mode labels its cues after the loop, over the rows below them.)
      if (!mini) {
        ctx.textAlign = "left";
        ctx.fillStyle = absRow === cursor.row ? C.fg
          : rowInCue === 0 ? C.accent
          : rank >= 2 ? C.fg : rank ? C.fg2 : C.dim;
        ctx.fillText(
          `${entry.cue.toString(16).toUpperCase().padStart(4, "0")}:${rowInCue.toString(16).toUpperCase().padStart(2, "0")}`,
          6, y + RH / 2);
      } else if (rowInCue === 0) {
        miniCues.push({ y, cue: entry.cue });
      }

      if (mini) {
        this.paintMiniRow(ctx, C, strips, { absRow, y, RH, entry, rowInCue, cursor, sb });
        continue;
      }

      // cells (narrow arguments: the row's digits are drawn in one font switch)
      beginArgs();
      for (const { ch, x, w: colW } of strips) {
        const fx2 = this.fx2On(ch);
        // Layers: cursor cell, then the block selection, then the caret — a
        // one-row block through the cursor's cell would otherwise vanish there.
        const onCursor = absRow === cursor.row && ch === cursor.ch;
        if (onCursor) {
          ctx.fillStyle = C.cursor;
          ctx.fillRect(x - 2, y, colW - 2, RH);
        }
        if (sb && absRow >= sb.r0 && absRow <= sb.r1 && ch >= sb.c0 && ch <= sb.c1) {
          ctx.fillStyle = C.sel;
          if (narrow ? sb.partLo === 0 && sb.partHi === narrowParts(cellMode) - 1
            : sb.colLo === 0 && sb.colHi >= this.lastColFor(ch)) {
            ctx.fillRect(x - 2, y, colW - 2, RH); // whole cell
          } else if (narrow) { // a band of slots (item 337)
            const [cs, ce] = narrowPartChars(cellMode, this.panW(), sb.partLo, sb.partHi);
            ctx.fillRect(x + 2 + cs * CHAR_W - 1, y, (ce - cs) * CHAR_W + 2, RH);
          } else { // partial column band
            const ccr = colCharRange(this.wide(), fx2, this.surround());
            const cs = ccr[sb.colLo][0], ce = ccr[Math.min(sb.colHi, this.lastColFor(ch))][1];
            ctx.fillRect(x + 2 + cs * CHAR_W - 1, y, (ce - cs) * CHAR_W + 2, RH);
          }
        }
        if (onCursor) {
          // sub-column caret: amber in record mode, blue otherwise
          const [cpos, cw] = narrow
            ? narrowCaret(this.shownAt(absRow, ch), this.panW(), cursor.sub ?? 0, cursor.nib ?? 0)
            : subCharPos(cursor.sub ?? 0, cursor.nib ?? 0, this.wide(), this.surround());
          ctx.fillStyle = store.record ? C.caret : C.caretNav;
          ctx.fillRect(x + 2 + cpos * CHAR_W - 1, y, cw * CHAR_W + 2, RH);
        }
        // Absolute-pitch plot (item 198.5), behind everything this cell is
        // about to draw and in front of the row's own background — which is
        // why it sits here rather than in a pass of its own.
        if (pitchPlot) {
          const geo = this.plotFor(ch);
          paintPitchPlot(ctx, geo[absRow], geo[absRow + 1] ?? null,
            { x: x + 2, y, w: (cellMode === CELLS_FULL ? this.geom(ch).inst + this.geom(ch).instW : SLOT_A_CHARS) * CHAR_W, rowH: RH }, C);
        }
        const patNum = entry.info ? (this.store.song.cues[entry.cue][ch] & 0x7fff) : PATTERN_EMPTY;
        if (patNum === PATTERN_EMPTY) {
          continue;
        }
        const cell = this.patternFor(patNum)[rowInCue];
        // Pattern-ditto (effect 7): the rows the engine repeats show the
        // would-be-played source values in grey wherever the cell is blank.
        const ghost = this.ghostsFor(patNum, entry.rowLimit)[rowInCue] ?? null;
        // …and the bend ghosts (same grey): where a slide or a portamento has
        // moved the pitch, the note volume or the panning, what that row's
        // tick 0 is actually holding.
        const bend = this.bendsFor(ch, entry.cue)[rowInCue] ?? null;
        const wide = this.wide();
        // Where each column is drawn, in characters from the cell's origin —
        // the full cell's fixed groups, or in a narrow one (item 254) only the
        // columns its slots are showing on this row; the rest are not drawn.
        const g = this.geom(ch);
        const at = cellMode === CELLS_FULL ? fullOrigins(g)
          : slotOrigins(narrowShown(cellMode, cellPresence(cell, ghostShows(ghost, bend), fx2)));
        // narrow arguments (item 412) are the full cell's: a narrow cell's
        // slots keep whole characters
        const argW = cellMode === CELLS_FULL ? g.arg : 1;
        // Note glyphs: taut-style vector accidentals/ticks/sentinels, CJK
        // Shi'er lü via a conventional font, hex4 for raw/off-grid notes.
        // A ditto ghost repeats a row that IS written down, so it speaks
        // first; a bend ghost reports a value nothing wrote at all.
        if (at.note !== null) {
          // A narrow slot's field always opens with the pitch prefix
          // (narrowcell.js); an 8-byte cell's note has no octave digit to put
          // there, so its four cells start after it.
          const nx = x + 2 + (at.note + (narrow && !g.wide ? NOTE_PREFIX_CHARS : 0)) * CHAR_W;
          const ghostNote = ghost?.note ?? bend?.note ?? null;
          // Spelled in its instrument's notation, else its lane's (item 374);
          // above the pattern's first instrument, the one the lane came in with.
          const shown = ghostNote ?? cell.note;
          const notation = shown >= 0x20
            ? cellNotation(store, ch, this.patternFor(patNum), rowInCue, () => this.leadInst(ch, entry.cue))
            : store.pitchPreset; // a sentinel or nothing: no notation to choose
          if (ghostNote !== null) {
            paintNoteCell(ctx, ghostNote, notation, nx, y, CHAR_W, RH,
              dittoPal, store.rawNoteView, g.wide);
          } else {
            paintNoteCell(ctx, cell.note, notation, nx, y, CHAR_W, RH,
              { note: C.fg, sentinel: C.fg2, dim: C.dim, offGrid: C.accent },
              store.rawNoteView, g.wide);
          }
        }
        // The instrument: in its group in the full cell, and on every row of a
        // narrow one, beside whatever the field shows.
        if (at.inst !== null) {
          const instS = ghost?.inst != null ? hex2(ghost.inst)
            : cell.instrment !== 0 ? hex2(cell.instrment) : "··";
          ctx.fillStyle = ghost?.inst != null ? C.ditto
            : cell.instrment !== 0 ? C.accent2 : C.dim;
          if (cell.instrment === 0 && !(ghost?.inst != null)) ctx.globalAlpha = 0.4;
          paintArgs(ctx, instS, x + 2 + at.inst * CHAR_W, y + RH / 2, CHAR_W, argW);
          ctx.globalAlpha = 1;
        }
        // vol/pan: symbol cell (vector ticks) + argument digits — item 87
        // A bend ghost reports the value itself, so it paints as a plain SET —
        // which is what typing that number into the cell would mean.
        if (at.vol !== null) {
          const ghostVol = ghost?.vol ?? (bend?.vol != null ? [bend.vol, 0] : null);
          const vol = ghostVol ?? [cell.volume, cell.volumeEff];
          paintVolPanCell(ctx, vol[0], vol[1], false, x + 2 + at.vol * CHAR_W, y, CHAR_W, RH,
            { ink: ghostVol ? C.ditto : C.meter, dim: C.dim, wide, arg: argW });
        }
        // A wide cell's panning column IS the azimuth, with the elevation in
        // front of it in its own ink (§5.5).
        if (at.pan !== null) {
          const ghostPan = ghost?.pan ?? (bend?.pan != null ? [bend.pan, 0] : null);
          const pan = ghostPan ?? [wide ? cell.azimuth : cell.pan, cell.panEff];
          paintVolPanCell(ctx, pan[0], pan[1], true, x + 2 + at.pan * CHAR_W, y, CHAR_W, RH,
            { ink: ghostPan ? C.ditto : C.colPan, dim: C.dim, wide, panChars: g.panChars, arg: argW,
              elevation: ghost?.pan != null ? (ghost.elev ?? 0) : bend?.pan != null ? bend.elev : (wide ? cell.elevation : 0),
              elevationInk: ghost?.pan != null || bend?.pan != null ? C.ditto : C.accent2,
            // On the sphere, ear level is a stated position, not an absent one.
            spatial: (store.doc?.songs[store.songIndex]?.surroundModel ?? 0) === SURROUND_SPATIAL });
        }
        // Effect column: one shade of amber per argument field (item 120), or
        // — when this row's `:` needs a second look (fxColonWarns: `:` on the
        // first slot, paired with a command that ignores it, or a second `:`
        // behind the one an interrupt row is reading) — that cell in red. The
        // flag is per SLOT, so an interrupt row can redden the losing `:` and
        // leave the winning one painting normally.
        const warn = wide ? fxColonWarns(cell.effect, cell.effect2, ghost?.note ?? cell.note) : 0;
        const fx = ghost?.fx ?? [cell.effect, cell.effectArg], second = ghost?.fx2 ?? [cell.effect2, cell.effectArg2];
        if (at.fx !== null) {
          paintFxCell(ctx, fx[0], fx[1], x + 2 + at.fx * CHAR_W, y, CHAR_W, RH,
            ghost?.fx ? dittoPal : fxPal, (warn & 1) !== 0, second[0], narrow, argW);
        }
        // …and the second effect in the same inks, since it is the same column
        // twice (§5.5).
        if (fx2 && at.fx2 !== null) {
          paintFxCell(ctx, second[0], second[1], x + 2 + at.fx2 * CHAR_W, y, CHAR_W, RH,
            ghost?.fx2 ? dittoPal : fxPal, (warn & 2) !== 0, fx[0], narrow, argW);
        }
      }
      endArgs(ctx);
    }

    // Mini Mode's cue labels: a row is too short for text, so each cue's
    // number is written at its first row, running down over the rows after it.
    if (mini) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, headerH, GUTTER_W - 4, H - headerH);
      ctx.clip();
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = C.accent;
      for (const { y, cue } of miniCues) ctx.fillText(cue.toString(16).toUpperCase().padStart(4, "0"), 6, y + 1);
      ctx.restore();
    }

    // gutter/header separators
    ctx.strokeStyle = C.border;
    ctx.beginPath();
    ctx.moveTo(GUTTER_W - 4.5, 0);
    ctx.lineTo(GUTTER_W - 4.5, H);
    ctx.moveTo(0, this.headerH() - 1.5);
    ctx.lineTo(W, this.headerH() - 1.5);
    // A rule down each lane BOUNDARY. The headers are already separated by
    // their alternating panels, but the grid rows are not, and the strips are
    // no longer a uniform width to count by — so where one lane ends and the
    // next begins is the division worth drawing. The space between the two
    // effect groups is separation enough for them.
    // Sits in the middle of the 10 px every column carries past its last
    // character, so it never crowds a cell; the last lane gets none, or the
    // grid would end on a rule with nothing beyond it.
    const lastCh = (doc.channelCount ?? 0) - 1;
    for (const { ch, x, w } of strips) {
      if (ch >= lastCh) continue;
      const sx = Math.round(x + w - 4) + 0.5;
      ctx.moveTo(sx, headerH);
      ctx.lineTo(sx, H);
    }
    ctx.stroke();

    // The register tabs (item 198.5) go on TOP of those rules: each one is
    // aligned onto the boundary between its lane and the one before it, so
    // drawn any earlier the rule above would be ruled straight back through
    // it. Nothing else in the cell reaches this far left, so being last costs
    // the plot nothing.
    if (plotOn && !headerOnly) {
      for (const r of shownRows) {
        const y = headerH + r * RH;
        for (const { ch, x } of strips) {
          paintPitchTab(ctx, this.plotFor(ch)[top + r], { tabX: x, y, rowH: RH }, C);
        }
      }
    }

    // The press-and-hold gauge, last of all, so nothing is drawn over it.
    paintPerimeterGauge(ctx, this.hold.press?.rect ?? null, this.hold.progress(),
      C.accent, C.dim);
  }

  /**
   * One row of Mini Mode (item 357) across every lane on screen: the cursor
   * and the selection, the pitch plot (the contour of what sounds, joined
   * row to row), and to its right one mark per column the row writes — a
   * sentinel (key-off, cut, fade, interrupt), the volume, the panning, an
   * effect — each in the ink the full cell writes it in. A ditto repeat or a
   * bend is grey there as in the full cell.
   */
  paintMiniRow(ctx, C, strips, { absRow, y, RH, entry, rowInCue, cursor, sb }) {
    const song = this.store.song;
    for (const { ch, x, w: colW } of strips) {
      const cx = x - 2, cw = colW - 2;
      if (absRow === cursor.row && ch === cursor.ch) {
        ctx.fillStyle = C.cursor;
        ctx.fillRect(cx, y, cw, RH);
        ctx.fillStyle = this.store.record ? C.caret : C.caretNav;
        ctx.fillRect(cx, y, 3, RH);
      }
      if (sb && absRow >= sb.r0 && absRow <= sb.r1 && ch >= sb.c0 && ch <= sb.c1) {
        ctx.fillStyle = C.sel;
        ctx.fillRect(cx, y, cw, RH);
      }
      const plotW = cw - 6 - MINI_MARKS_W;
      const geo = this.plotFor(ch);
      paintPitchPlot(ctx, geo[absRow], geo[absRow + 1] ?? null, { x: x + 2, y, w: plotW, rowH: RH }, C);
      const patNum = entry.info ? (song.cues[entry.cue][ch] & 0x7fff) : PATTERN_EMPTY;
      if (patNum === PATTERN_EMPTY) continue;
      const cell = this.patternFor(patNum)[rowInCue];
      const ghost = this.ghostsFor(patNum, entry.rowLimit)[rowInCue] ?? null;
      const bend = this.bendsFor(ch, entry.cue)[rowInCue] ?? null;
      const wide = this.wide();
      let mx = x + 2 + plotW + 2;
      const mark = (ink) => {
        if (ink) { ctx.fillStyle = ink; ctx.fillRect(mx, y, MINI_MARK_W, RH); }
        mx += MINI_MARK_W + 1;
      };
      const note = cell.note;
      mark(note >= 0x01 && note < 0x20 ? C.fg2 : ghost?.note != null && ghost.note < 0x20 && ghost.note > 0 ? C.ditto : null);
      // Written, not ghosted: the second effect counts even where it is hidden.
      const has = cellPresence(cell, null, wide);
      mark(has.vol ? C.meter : ghost?.vol || bend?.vol != null ? C.ditto : null);
      mark(has.pan ? C.colPan : ghost?.pan || bend?.pan != null ? C.ditto : null);
      mark(has.fx || has.fx2 ? C.fxOp : ghost?.fx || ghost?.fx2 ? C.ditto : null);
    }
  }

  /** Does pattern `patNum` carry any second effect? Memoised for the frame —
   *  one pattern is usually on several lanes. Only asked of a v3 document. */
  patternHasFx2(patNum) {
    if (!this.wide() || patNum === null || patNum === PATTERN_EMPTY) return false;
    let has = this._hasFx2.get(patNum);
    if (has === undefined) {
      has = this.patternFor(patNum).some((c) => c.effect2 !== 0 || c.effectArg2 !== 0);
      this._hasFx2.set(patNum, has);
    }
    return has;
  }
}

function clampInt(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/** The full cell's column origins, in characters (edit.js cellGeom). */
function fullOrigins(g) {
  return { note: 0, inst: g.inst, vol: g.vol, pan: g.pan, fx: g.fx, fx2: g.fx2At };
}

/** A narrow cell's: only the columns its slots show, the rest null. */
function slotOrigins(shown) {
  const o = narrowOrigins(shown);
  return {
    note: o[EL_NOTE] ?? null, inst: o[EL_INST] ?? null, vol: o[EL_VOL] ?? null,
    pan: o[EL_PAN] ?? null, fx: o[EL_FX] ?? null, fx2: o[EL_FX2] ?? null,
  };
}

/** A row with nothing in any column — what an empty cue slot shows. */
const NOTHING_PRESENT = Object.freeze({ note: false, fx: false, fx2: false, vol: false, pan: false });

/** What a ditto ghost and a bend ghost fill on a row, as cellPresence reads it. */
function ghostShows(ghost, bend) {
  if (!ghost && !bend) return null;
  return {
    note: ghost?.note != null || bend?.note != null,
    fx: !!ghost?.fx,
    fx2: !!ghost?.fx2,
    vol: ghost?.vol != null || bend?.vol != null,
    pan: ghost?.pan != null || bend?.pan != null,
  };
}
