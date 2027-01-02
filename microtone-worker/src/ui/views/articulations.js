// Articulations view (item 512) — what the commands a … z do: a chord, a phrase of
// steps, echoes, chance, and what the command's argument moves.
//
// One table of steps is the whole of it. The knobs write every cell, dim; a cell
// that is typed is bright and exact, and no knob and no throw of the dice moves
// it; Delete gives it back. So with nothing typed it is an arpeggiator, with all
// of it typed a tracker inside the tracker, and there is no line between them.
//
// The articulation on screen is the document's own: every change is one undoable
// step that writes the `PEfc` section (doc/articulations.js), and the engine takes it
// under the note it is playing. What the table and the pictures show comes from
// the engine's twin (core/engine/articulation.js), so they cannot promise what is
// not played.

import { t } from "../i18n.js";
import { themeColors, onThemeChange } from "../theme.js";
import { uiDpr, toLayout, localPoint } from "../zoom.js";
import { setIconLabel } from "../icons.js";
import { noteGlyph } from "../components/noteglyph.js";
import { flipSwitch } from "../components/flipswitch.js";
import { lampButton } from "../components/lampbutton.js";
import { makeFoldable } from "../components/fold.js";
import { showModal, showConfirm, showAlert } from "../components/modal.js";
import { parsePitchText, syncControls } from "../components/spinner.js";
import { pickFile, download } from "../../storage/import-export.js";
import { setSectionOp } from "../../doc/ops.js";
import { CHORD_GROUPS, chordLimitLabel, chordPresetById, chordPresetLabel, chordPresetTitle, chordPresetsFor, maxInversion } from "../../doc/chord.js";
import {
  LETTERS, TEMPLATES, TEMPLATE_ARG, SWINGS, ARTICULATION_EXT, template, articulationsWith, scaleOf, sameScale, chordNotes, chordOf,
  halfOf, bendTo, intervalText, parseInterval, parseFraction, fractionText, parseRhythm, rhythmText, buildArticulationFile, parseArticulationFile,
  ALL, TIE, REST, ORDER, OWN,
} from "../../doc/articulations.js";
import {
  PEFC_FOURCC, COLS, DICE_COLS, ORDERS, UNITS, VOL_SHAPES, PAN_SHAPES, ALLOCATIONS, CURVES, TARGETS, MAX_LAYERS, targetById, targetByKey, makeLayer,
} from "../../../core/format/articulation-section.js";
import {
  fxPlay, fxPhrase, fxStepNotes, fxSchedule, fxDigits, fxReach, fxBend, struck, chordFor, degreeOf, degreeNote,
} from "../../../core/engine/articulation.js";
import { articulationFileName } from "../articulationlib.js";
import { curveGraph, fadeGraph } from "../articulationgraph.js";

const C4 = 0x5000;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const mod = (a, n) => ((a % n) + n) % n;
const hex2 = (v) => Math.round(v).toString(16).toUpperCase().padStart(2, "0");
const hex4 = (v) => v.toString(16).toUpperCase().padStart(4, "0");
const signed = (v, d = 0) => (v < 0 ? "−" : "+") + Math.abs(v).toFixed(d);
const ROLL_X = 46; // where the pictures' first step stands, right of the rungs' names

function el(tag, cls = "", text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label, onClick, title = "", cls = "") {
  const b = el("button", cls, label);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/** What the columns' pictures run over: lowest, highest, and where a bar starts. */
const STRIPS = { vol: [0, 255, 0], pan: [0, 255, 128], gate: [0, 100, 0], late: [-90, 90, 0], cents: [-100, 100, 0], chance: [0, 100, 0], throw: [0, 100, 0] };

export class ArticulationsView {
  /** @param lib ArticulationLibrary, the ones kept outside the project */
  constructor(store, host, jam, lib) {
    this.store = store;
    this.host = host;
    this.jam = jam;
    this.lib = lib;
    this.visible = false;
    this.letter = null;
    this.key = C4;          // the key the panels show
    this.octave = 4;
    this.arg = 0;           // the argument the piano plays it with
    this.cursor = { row: 0, col: 0 };
    this.strip = "vol";
    this.shown = 0;         // which time round the table shows
    this.playing = null;    // {at, id, rows, row} while a key is held
    this.gestures = 0;
    this._marks = [];       // what each refresh has to bring up to date
    this.root = el("div", "fx-view");
    host.appendChild(this.root);
    this._build();
    onThemeChange(() => this.paint());
    store.on("doc", () => { this.shown = 0; if (this.visible) this.refresh(); });
    store.on("edit", (dirty) => {
      if (this.visible && Array.isArray(dirty) && dirty.some((x) => x?.kind === "section" && x.fourcc === PEFC_FOURCC)) this.refresh();
    });
    lib.load().then(() => { if (this.visible) this._renderRail(); });
  }

  // ── the shell's view protocol ──

  show() {
    this.visible = true;
    this.host.hidden = false;
    this.jam.articulation = () => (this.fx ? { letter: this.letter.charCodeAt(0) - 97, arg: this.arg } : null);
    this.jam.onStrike = (id, note) => this._struck(id, note);
    this.jam.onLift = (id) => { if (this.playing?.id === id) this._stopped(); };
    this.refresh();
  }

  hide() {
    this.visible = false;
    this.jam.articulation = this.jam.onStrike = this.jam.onLift = null;
    this.playing = null;
  }

  resize() { if (this.visible) this.paint(); }
  /** Moved to another split pane: measure it there. */
  rehost() { this._ro.disconnect(); this._watch(); this.resize(); }
  _watch() { this._ro.observe(this.roll); for (const { curve } of this.argRows) this._ro.observe(curve.canvas); }

  get doc() { return this.store.doc; }
  get preset() { return this.store.pitchPreset; }
  get clock() {
    const s = this.doc?.songs[this.store.songIndex];
    return { bpm: s?.bpm || 125, speed: s?.tickRate || 6 };
  }
  _play(over = {}) { return fxPlay(this.fx, this.key, { arg: this.arg, nth: this.playing?.nth ?? 0, clock: this.clock, ...over }); }
  get cells() { return this.fx.steps.poly.on ? this.fx.steps.poly.cells : this.fx.steps.cells; }

  // ── editing ──

  /** Change the articulation: `fn` is given a copy to change. Edits of one gesture
   *  (a field being typed in, a drag) are one step of undo. */
  edit(fn, gesture = null) {
    const fx = structuredClone(this.fx);
    fn(fx);
    this._write(this.letter, fx, gesture ? `fx:${this.letter}:${gesture}` : null);
  }

  _write(letter, fx, gesture = null) {
    this.store.undo.apply(setSectionOp(PEFC_FOURCC, articulationsWith(this.doc.articulationsPayload(), letter, fx), gesture));
  }

  // ── the skeleton ──

  _build() {
    this._marks = [];
    this._fadeWords = null;
    const root = this.root;
    root.replaceChildren();
    this.rail = el("aside", "keymap-library fx-rail");
    this.main = el("div", "fx-main");
    this.empty = el("div", "fx-empty");
    root.append(this.rail, this.main, this.empty);

    // The name, the letter, the argument to try it with, and the tuning.
    const bar = el("div", "fx-bar");
    this.nameEl = el("input", "imx-name");
    this.nameEl.maxLength = 80;
    this.nameEl.setAttribute("aria-label", t("fx.name"));
    this.nameEl.addEventListener("input", () => this.edit((f) => { f.name = this.nameEl.value; }, "name"));
    this.holdBtn = button("", () => (this.playing?.id === "hold" ? this._lift("hold") : this._strike("hold", this.key)), t("fx.holdTitle"));
    this.cmdEl = el("span", "fx-cmd");
    this.argEl = this._text(() => hex4(this.arg), (s) => {
      const v = parseInt(s, 16);
      if (v >= 0) { this.arg = v & 0xffff; this.jam.articulationMoved?.(); this.refresh(); }
    }, { width: 3.4, title: t("fx.argTitle"), bump: (d) => { this.arg = clamp(this.arg + d * 0x0100, 0, 0xffff); this.refresh(); } });
    this.tuneEl = el("span", "fx-tune");
    bar.append(this.nameEl, this.holdBtn, el("span", "dim", t("fx.command")), this.cmdEl, this.argEl, this.tuneEl);
    this.main.append(bar);

    this._buildChord();
    this._buildSteps();
    this._buildEcho();
    this._buildDice();
    this._buildArgs();
    this._ro?.disconnect();
    this._ro = new ResizeObserver(() => this.resize());
    this._watch();
    this._built = t("fx.steps"); // the language it was built in
  }

  /** A panel with a switch: its body is folded while it is off and untouched. */
  _unit(key, on, set, open = true) {
    const box = el("div", "mst-unit imx-unit fx-unit"), head = el("div", "mst-unit-head"), name = el("span", "mst-unit-name", t(`fx.${key}`)), body = el("div", "mst-unit-body");
    head.append(name, el("span", "fx-about", t(`fx.${key}About`)));
    box.append(head, body);
    let flip = null;
    const fold = makeFoldable(box, { head, body, name, key: `fx-${key}`, open });
    if (set) {
      flip = flipSwitch({ label: t(`fx.${key}`), onChange: (v) => { if (v) fold.setOpen(true); this.edit((f) => set(f, v)); } });
      head.append(flip.button);
    }
    // (One without a switch is never out of circuit, so it never looks it.)
    if (flip) this._marks.push(() => { const v = on(); flip.setOn(v); box.classList.toggle("mst-off", !v); });
    this.main.append(box);
    return body;
  }

  /** A row of pushbuttons, one of which is lit. */
  _seg(items, get, set) {
    const box = el("span", "mst-seg");
    const list = items.map(([v, label, title]) => { const b = button(label, () => set(v), title); box.append(b); return [v, b]; });
    this._marks.push(() => { const now = get(); for (const [v, b] of list) b.classList.toggle("active", v === now); });
    return box;
  }

  _lamp(label, get, set, title = "") {
    const l = lampButton({ label, title, onChange: (v) => this.edit((f) => set(f, v)) });
    this._marks.push(() => l.setOn(get()));
    return l.button;
  }

  /** Beside a knob: which digits of the argument set it, when any do. */
  _moved(key) {
    const s = el("span", "fx-moved"), { id } = targetByKey(key);
    this._marks.push(() => {
      const by = [...new Set(this.fx.args.alloc)].filter((_, i) => this.fx.args.list[i].target === id).join("");
      s.hidden = by === "";
      s.textContent = by;
      s.title = by ? t("fx.movedBy", { by }) : "";
    });
    return s;
  }

  /** A number with its step buttons; one visit to the field is one undo step.
   *  `moves`: the target the argument would set it by. */
  _num(label, get, set, { min, max, step = 1, unit = "", title = "", moves = null }) {
    const lab = el("label", "fx-num"), i = el("input");
    i.type = "number"; i.min = min; i.max = max; i.step = step;
    if (title) lab.title = title;
    if (label) lab.append(el("span", "", label));
    lab.append(i);
    if (unit) lab.append(el("span", "", unit));
    if (moves) lab.append(this._moved(moves));
    const id = ++this.gestures;
    i.addEventListener("input", () => {
      const v = Number(i.value);
      if (i.value !== "" && Number.isFinite(v)) this.edit((f) => set(f, clamp(v, min, max)), `n${id}`);
    });
    this._marks.push(() => { if (document.activeElement !== i) i.value = get(); });
    return lab;
  }

  /** A box for text that means something (a fraction, a ratio, an interval). */
  _text(get, set, { width = 3, title = "", bump = null } = {}) {
    const i = el("input", "fx-text");
    i.type = "text"; i.spellcheck = false; i.style.width = `${width}rem`;
    if (title) i.title = title;
    i.addEventListener("change", () => { set(i.value); i.value = get(); });
    i.addEventListener("keydown", (e) => {
      if (e.key === "Enter") i.blur();
      const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (d && bump) { e.preventDefault(); bump(d); i.value = get(); }
    });
    this._marks.push(() => { if (document.activeElement !== i) i.value = get(); });
    return i;
  }

  _line(label, ...parts) {
    const row = el("div", "fx-line");
    row.append(el("span", "fx-lab", label), ...parts);
    return row;
  }

  /** How long something lasts: a number or a fraction, of rows, ticks or ms. */
  _time(of, title) {
    const text = this._text(() => fractionText(of(this.fx)), (s) => { const q = parseFraction(s); if (q) this.edit((f) => Object.assign(of(f), q)); }, { width: 3.2, title });
    const unit = this._seg(UNITS.map((u) => [u, t(`fx.unit.${u}`)]), () => of(this.fx).unit, (v) => this.edit((f) => {
      // As long as it was, said another way.
      const c = of(f), { bpm, speed } = this.clock, row = (speed * 2500) / bpm, ms = (c.num / c.den) * { rows: row, ticks: 2500 / bpm, ms: 1 }[c.unit];
      const n = ms / { rows: row, ticks: 2500 / bpm, ms: 1 }[v];
      c.unit = v;
      Object.assign(c, n >= 1 ? { num: Math.max(1, Math.round(n)), den: 1 } : { num: 1, den: Math.max(1, Math.round(1 / n)) });
    }));
    return [text, unit];
  }

  // ── the chord ──

  _buildChord() {
    const body = this._unit("chord", () => this.fx.chord.on, (f, v) => { f.chord.on = v; });
    this.keyName = el("span");
    this.octEl = button("", () => {});
    this.octEl.disabled = true;
    const octs = el("span", "mst-seg");
    octs.append(button("−", () => this._setKey(this.key - this.fx.scale.period / 16), t("fx.octDown")), this.octEl, button("+", () => this._setKey(this.key + this.fx.scale.period / 16), t("fx.octUp")));
    const scope = this._seg([["every", t("fx.scope.every")], ["degree", t("fx.scope.degree"), t("fx.scope.degreeTitle")], ["note", t("fx.scope.note"), t("fx.scope.noteTitle")]],
      () => this.chord.scope, (v) => this._setScope(v));
    body.append(this._line(t("fx.key"), this.keyName, octs, el("span", "", t("fx.scopeFor")), scope));
    this.keysEl = el("div", "fx-keys");
    body.append(this.keysEl);

    const pick = (cls) => { const s = el("select"); s.className = cls; return s; };
    this.familySel = pick("fx-family"); this.chordSel = pick("fx-chord"); this.invSel = pick("fx-inv");
    const bar = el("div", "chord-bar");
    for (const [k, s] of [["chord.family", this.familySel], ["chord.preset", this.chordSel], ["chord.inversion", this.invSel]]) {
      const f = el("div", "chord-bar-field");
      f.append(el("span", "", t(k)), s);
      bar.append(f);
    }
    this.familySel.addEventListener("change", () => {
      if (this.familySel.value === "own") return;
      this._setChord(chordPresetsFor(this.preset).find((p) => p.group === this.familySel.value).id, Number(this.invSel.value) || 0);
    });
    this.chordSel.addEventListener("change", () => this._setChord(this.chordSel.value, Number(this.invSel.value) || 0));
    this.invSel.addEventListener("change", () => this._setChord(this.chordSel.value, Number(this.invSel.value) || 0));
    body.append(bar);

    const list = el("div", "fx-notes");
    this.noteRows = Array.from({ length: 6 }, (_, i) => {
      const row = el("div", "fx-note"), note = (f) => { const c = this._own(f); while (c.notes.length <= i) c.notes.push(structuredClone(chordNotes("major", 0, this.preset)[5])); return c.notes[i]; };
      const here = () => this.chord.notes[i];
      const on = lampButton({ label: String(i + 1), title: t("chord.onTitle"), onChange: (v) => this.edit((f) => { note(f).on = v; }) });
      const text = this._text(() => (here() ? intervalText(here()) : "1/1"), (s) => {
        const v = parseInterval(s, parsePitchText);
        if (v) this.edit((f) => Object.assign(note(f), v, { on: true }));
      }, { width: 6.5, title: t("fx.intervalTitle") });
      const oct = this._num(t("chord.oct"), () => here()?.oct ?? 0, (f, v) => { note(f).oct = Math.round(v); }, { min: -4, max: 4 });
      const vol = this._text(() => hex2(here()?.vol ?? 255), (s) => { const v = parseInt(s, 16); if (v >= 0) this.edit((f) => { note(f).vol = Math.min(v, 255); }); },
        { width: 2.2, title: t("fx.noteVol"), bump: (d) => this.edit((f) => { note(f).vol = clamp(note(f).vol + d * 8, 0, 255); }, `nv${i}`) });
      const glyph = el("span", "cv-glyph"), cents = el("span", "fx-cents");
      row.append(on.button, text, oct, vol, glyph, cents);
      list.append(row);
      return { row, on, glyph, cents };
    });
    body.append(list);
    body.append(this._line("", this._lamp(t("fx.keep"), () => this.fx.chord.keep, (f, v) => { f.chord.keep = v; }, t("fx.keepTitle")),
      this._num(t("fx.strum"), () => this.fx.chord.strum, (f, v) => { f.chord.strum = Math.round(v); }, { min: 0, max: 48, unit: t("fx.strumUnit"), title: t("fx.strumTitle"), moves: "strum" })));
  }

  /** The chord the key on show plays. */
  get chord() { return chordFor(this.fx, this.key) ?? { scope: "every", degree: 0, pitch: 0, notes: [] }; }
  /** …in the copy being edited (made, where there is none). */
  _own(f) {
    const c = chordFor(f, this.key);
    if (c) return c;
    f.chord.list.push({ scope: "every", degree: 0, pitch: 0, notes: [] });
    return f.chord.list.at(-1);
  }
  _setChord(id, inversion) {
    this.edit((f) => { this._own(f).notes = chordNotes(id, Math.min(inversion, maxInversion(id)), this.preset); });
  }
  _setScope(v) {
    const n = this.fx.scale.degrees.length, degree = n > 0 ? mod(degreeOf(this.fx.scale, this.key), n) : 0, pitch = Math.round(this.key * 16);
    this.edit((f) => {
      const was = structuredClone(chordFor(f, this.key) ?? { notes: [] });
      const mine = (c, s) => (s === "note" ? c.scope === "note" && Math.abs(c.pitch - pitch) < 8 : c.scope === "degree" && c.degree === degree);
      if (v !== "note") f.chord.list = f.chord.list.filter((c) => !mine(c, "note"));
      if (v === "every") f.chord.list = f.chord.list.filter((c) => !mine(c, "degree"));
      if (v !== "every" && !f.chord.list.some((c) => mine(c, v))) f.chord.list.push({ ...was, scope: v, degree: v === "degree" ? degree : 0, pitch: v === "note" ? pitch : 0 });
    });
  }

  _setKey(note) {
    this.key = clamp(note, 0x20, 0xffff);
    const n = this.fx?.scale.degrees.length ?? 0;
    if (n > 0) this.octave = 4 + Math.floor(degreeOf(this.fx.scale, this.key) / n);
    this.refresh();
  }

  _renderChord() {
    const { scale } = this.fx, n = scale.degrees.length, here = n > 0 ? degreeOf(scale, this.key) : 0;
    this.keyName.replaceChildren(noteGlyph(this.key, this.preset));
    this.octEl.textContent = String(this.octave);
    this.keysEl.hidden = n === 0;
    this.keysEl.style.setProperty("--n", n > 24 ? Math.ceil(n / 2) : Math.max(n, 1));
    this.keysEl.replaceChildren(...Array.from({ length: n }, (_, i) => {
      const d = (this.octave - 4) * n + i, note = degreeNote(scale, d), from = chordFor(this.fx, note)?.scope ?? "every";
      const b = button("", () => {}, t(`fx.has.${from}`), "fx-key" + (d === here ? " active" : ""));
      b.append(noteGlyph(note, this.preset), el("span", `fx-mark ${from}`));
      b.addEventListener("pointerdown", (e) => { e.preventDefault(); this._setKey(note); this._strike("mouse", note); });
      b.addEventListener("click", (e) => { if (e.detail === 0) this._setKey(note); });
      return b;
    }));

    const menu = chordPresetsFor(this.preset), c = this.chord, found = chordOf(c.notes, this.preset), group = found ? chordPresetById(found.id).group : "own";
    const opt = (v, text, title = "") => { const o = el("option", "", text); o.value = v; if (title) o.title = title; return o; };
    this.familySel.replaceChildren(...CHORD_GROUPS.filter((g) => menu.some((p) => p.group === g)).map((g) => opt(g, t(`chord.group.${g}`))), ...(found ? [] : [opt("own", t("fx.ownChord"))]));
    this.familySel.value = group;
    this.chordSel.replaceChildren();
    let parent = this.chordSel, limit;
    for (const p of menu.filter((q) => q.group === group)) {
      if (p.limit !== undefined && p.limit !== limit) { limit = p.limit; parent = el("optgroup"); parent.label = chordLimitLabel(p, t); this.chordSel.append(parent); }
      parent.append(opt(p.id, chordPresetLabel(p, t), chordPresetTitle(p, t)));
    }
    if (!found) this.chordSel.append(opt("", t("fx.ownChordTyped")));
    this.chordSel.value = found?.id ?? "";
    const top = found ? maxInversion(found.id) : 0;
    this.invSel.replaceChildren(...Array.from({ length: top + 1 }, (_, i) => opt(i, t(`chord.inv${i}`))));
    this.invSel.value = String(found?.inversion ?? 0);
    this.chordSel.disabled = !found; this.invSel.disabled = top === 0;

    this.noteRows.forEach(({ row, on, glyph, cents }, i) => {
      const v = c.notes[i], lit = v?.on === true;
      row.classList.toggle("off", !lit);
      on.setOn(lit);
      if (!lit) { glyph.replaceChildren(); cents.textContent = ""; return; }
      // The note as this key sounds it: asked of the engine's twin, alone.
      const P = fxPlay({ ...this.fx, chord: { ...this.fx.chord, on: true, list: [{ scope: "every", degree: 0, pitch: 0, notes: [v] }] } }, this.key), note = P.from + P.notes[0].u;
      glyph.replaceChildren(noteGlyph(clamp(note, 0x20, 0xffff), this.preset));
      cents.textContent = t("chord.cents", { v: signed(((note - this.key) * 1200) / 4096, 3) });
    });
  }

  // ── the steps ──

  _buildSteps() {
    const body = this._unit("steps", () => this.fx.steps.on, (f, v) => { f.steps.on = v; }), S = () => this.fx.steps;
    body.append(this._line(t("fx.order"), this._seg(ORDERS.map((o) => [o, t(`fx.order.${o}`), o === "random" || o === "held" ? t(`fx.order.${o}Title`) : ""]), () => S().order, (v) => this.edit((f) => { f.steps.order = v; })), this._moved("order"),
      el("span", "", t("fx.octaves")), this._seg([1, 2, 3, 4].map((n) => [n, String(n)]), () => S().octaves, (v) => this.edit((f) => { f.steps.octaves = v; })), this._moved("octaves")));
    const swing = el("select");
    swing.replaceChildren(...SWINGS.map(([v, name], i) => { const o = el("option", "", name ?? t("fx.straight")); o.value = i; return o; }));
    swing.addEventListener("change", () => this.edit((f) => { f.steps.even.swing = SWINGS[swing.value][0]; }));
    this._marks.push(() => { swing.value = String(this._swingAt(S().even.swing)); });
    const swingLab = el("label", "fx-num");
    swingLab.append(el("span", "", t("fx.swing")), swing, this._moved("swing"));
    const clock = this._seg([["even", t("fx.clock.even")], ["poly", t("fx.clock.poly"), t("fx.clock.polyTitle")]], () => (S().poly.on ? "poly" : "even"), (v) => { this.cursor.row = 0; this.edit((f) => { f.steps.poly.on = v === "poly"; }); });
    body.append(this._line(t("fx.clock"), clock, this._lamp(t("fx.loop"), () => S().loop, (f, v) => { f.steps.loop = v; }),
      this._lamp(t("fx.toTicks"), () => S().toTicks, (f, v) => { f.steps.toTicks = v; }, t("fx.toTicksTitle"))));

    this.evenEl = el("div", "fx-group");
    this.fit = lampButton({ label: t("fx.fit"), title: t("fx.fitTitle"), onChange: (v) => { const rows = this._rows().length; this.edit((f) => { f.steps.len = v ? 0 : rows; }); } });
    this._marks.push(() => this.fit.setOn(S().len === 0));
    this.evenEl.append(this._line(t("fx.step"), ...this._time((f) => f.steps.even, t("fx.stepTitle")), this._moved("speed"), swingLab),
      this._line(t("fx.length"), this._num("", () => S().len || this._rows().length, (f, v) => { f.steps.len = Math.round(v); }, { min: 1, max: 64, unit: t("fx.stepsUnit") }), this.fit.button));
    this.polyEl = el("div", "fx-group");
    this._buildPoly();
    body.append(this.evenEl, this.polyEl);

    body.append(this._line(t("fx.gate"), this._num("", () => S().gate, (f, v) => { f.steps.gate = Math.round(v); }, { min: 1, max: 100, step: 5, unit: "%", title: t("fx.gateTitle"), moves: "gate" })));
    // Seldom needed, so put away: the shapes and the bend.
    const more = el("div", "fx-more"), head = el("div", "fx-more-head"), name = el("span", "", t("fx.shapes")), inner = el("div", "fx-group");
    head.append(name); more.append(head, inner);
    inner.append(
      this._line(t("fx.col.vol"), this._seg(VOL_SHAPES.map((s) => [s, t(`fx.vol.${s}`)]), () => S().volShape, (v) => this.edit((f) => { f.steps.volShape = v; })),
        this._num(t("fx.by"), () => S().volDepth, (f, v) => { f.steps.volDepth = Math.round(v); }, { min: 0, max: 100, step: 5, unit: "%", moves: "volDepth" })),
      this._line(t("fx.col.pan"), this._seg(PAN_SHAPES.map((s) => [s, t(`fx.pan.${s}`)]), () => S().panShape, (v) => this.edit((f) => { f.steps.panShape = v; })),
        this._num(t("fx.width"), () => S().panWidth, (f, v) => { f.steps.panWidth = Math.round(v); }, { min: 0, max: 100, step: 5, unit: "%", moves: "panWidth" })),
      this._line(t("fx.bend"), this._num("", () => S().bend, (f, v) => { f.steps.bend = Math.round(v); }, { min: -100, max: 100, step: 5, title: t("fx.bendTitle"), moves: "bend" }), el("span", "dim", t("fx.bendTitle"))));
    makeFoldable(more, { head, body: inner, name, key: "fx-shapes", open: false });
    body.append(more);

    this.roll = el("canvas", "fx-roll"); this.stripEl = el("canvas", "fx-strip");
    this._drawn(this.roll, (e) => this._drawNote(e));
    this._drawn(this.stripEl, (e) => this._drawStrip(e));
    this.table = el("div", "fx-table");
    this.table.tabIndex = 0;
    this.table.setAttribute("aria-label", t("fx.steps"));
    this.table.addEventListener("keydown", (e) => this._tableKey(e));
    this.rowsEl = el("div");
    const thead = el("div", "fx-row head");
    thead.append(el("span"), el("span", "", t("fx.col.row")), ...COLS.map((c) => el("span", `c-${c}`, t(`fx.col.${c}`))), el("span", "fx-l", t("fx.col.sounds")));
    this.table.append(thead, this.rowsEl);
    this.typedEl = el("span", "fx-typed");
    this.clearBtn = button(t("fx.clear"), () => this.edit((f) => { if (f.steps.poly.on) f.steps.poly.cells = {}; else f.steps.cells = {}; }), t("fx.clearTitle"));
    const foot = el("div", "fx-foot");
    foot.append(this.typedEl, this.clearBtn, button(t("fx.writeAll"), () => this._writeAll(), t("fx.writeAllTitle")));
    body.append(this.roll, this.stripEl, this._line(t("fx.draw"), this._seg(Object.keys(STRIPS).map((c) => [c, t(`fx.col.${c}`)]), () => this.strip, (v) => { this.strip = v; this.refresh(); })),
      this.table, foot, el("p", "mst-hint", t("fx.hint")));
  }

  _swingAt(v) { let best = 0; SWINGS.forEach(([s], i) => { if (Math.abs(s - v) < Math.abs(SWINGS[best][0] - v)) best = i; }); return best; }

  _buildPoly() {
    const q = () => this.fx.steps.poly;
    const set = (s) => { const l = parseRhythm(s, q().layers); if (l) this.edit((f) => { f.steps.poly.layers = l; }); };
    const some = el("span", "mst-seg");
    for (const r of ["3:2", "4:3", "5:4", "7:4", "4:3:2", "5:4:3", "3/8:4", "5/8:3/8:2"]) some.append(button(r, () => set(r)));
    this.layersEl = el("div");
    const head = el("div", "fx-layer head");
    head.append(...["", "beats", "hits", "turn", "plays", "oct", "vol", "pan", "swing", "late", "drift", ""].map((k) => el("span", "", k ? t(`fx.layer.${k}`) : "")));
    this.beatsEl = el("div", "fx-beats");
    this.nowEl = el("div", "fx-now");
    this.addLayer = button(t("fx.addLayer"), () => this.edit((f) => { const { layers } = f.steps.poly; layers.push(makeLayer({ beats: Math.min((layers.at(-1)?.beats ?? 1) + 1, 32), plays: layers.length })); }));
    this.polyEl.append(
      this._line(t("fx.ratio"), this._text(() => rhythmText(q().layers), set, { width: 7, title: t("fx.ratioTitle") }), some),
      this._line(t("fx.cycle"), ...this._time((f) => f.steps.poly, t("fx.cycleTitle")), this._moved("speed")), head, this.layersEl, this.beatsEl, this.addLayer);
  }

  _renderPoly() {
    const q = this.fx.steps.poly;
    this.evenEl.hidden = q.on; this.polyEl.hidden = !q.on;
    if (!q.on) return;
    this.addLayer.disabled = q.layers.length >= MAX_LAYERS;
    const plays = [[ORDER, t("fx.plays.order")], [OWN, t("fx.plays.own")], [ALL, t("fx.plays.all")], ...[1, 2, 3, 4, 5, 6].map((n) => [n - 1, t("fx.plays.note", { n })])];
    const typing = this.layersEl.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
    if (!typing || this.layersEl.children.length !== q.layers.length) this.layersEl.replaceChildren(...q.layers.map((l, li) => this._layerRow(l, li, plays, q.layers.length)));
    const { rows } = fxPhrase(this._play(), this.shown);
    this.beatsEl.replaceChildren(...q.layers.map((l, li) => {
      const line = el("div", "fx-beatline" + (l.on ? "" : " off"));
      for (let i = 0; i < l.beats; i++) {
        const hit = struck(l, i), r = rows.find((x) => x.id === `${li}.${i}`), at = r ? mod(r.beat + (r.ms * r.late) / 100 + r.drift * this.shown, 1) : fxBend(this.fx.steps.bend, i / l.beats);
        const b = button("", () => this.edit((f) => { f.steps.poly.layers[li].marks[i] = !hit; }), t(hit ? "fx.beatDrop" : "fx.beatStrike", { n: i + 1, of: l.beats }), "fx-beat" + (hit ? " hit" : "") + (r?.out ? " out" : ""));
        b.style.left = `${at * 100}%`;
        line.append(b);
      }
      return line;
    }), this.nowEl);
    const { bpm, speed } = this.clock, whole = q.num / q.den;
    this.beatsEl.style.setProperty("--rows", Math.max(1, q.unit === "rows" ? whole : q.unit === "ticks" ? whole / speed : (whole * bpm) / 2500 / speed));
  }

  _layerRow(l, li, plays, count) {
    const row = el("div", "fx-layer" + (l.on ? "" : " off")), of = (f) => f.steps.poly.layers[li];
    const on = lampButton({ label: String(li + 1), on: l.on, onChange: (v) => this.edit((f) => { of(f).on = v; }) });
    const box = (k, show, read, bump, width = 2.6) => {
      const i = el("input", "fx-text");
      i.type = "text"; i.value = show(l[k]); i.style.width = `${width}rem`; i.title = t(`fx.layer.${k}Title`);
      const put = (v) => this.edit((f) => { const x = of(f); if (k === "beats" && x.hits === x.beats) x.hits = v; x[k] = v; x.hits = Math.min(x.hits, x.beats); if (k === "beats" || k === "hits" || k === "turn") x.marks = {}; }, `l${li}${k}`);
      i.addEventListener("change", () => { const v = read(i.value.replace("−", "-")); if (Number.isFinite(v)) put(v); });
      i.addEventListener("keydown", (e) => {
        const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (e.key === "Enter") i.blur();
        if (d) { e.preventDefault(); const now = of(this.fx)[k]; put(bump(now, d)); i.value = show(of(this.fx)[k]); }
      });
      i.addEventListener("blur", () => { if (this.visible) this.refresh(); });
      return i;
    };
    const int = (k, lo, hi) => box(k, (v) => String(v).replace("-", "−"), (s) => { const v = parseInt(s, 10); return Number.isFinite(v) ? clamp(v, lo, hi) : NaN; }, (v, d) => clamp(v + d, lo, hi));
    const hex = (k) => box(k, hex2, (s) => { const v = parseInt(s, 16); return v >= 0 ? Math.min(v, 255) : NaN; }, (v, d) => clamp(v + 8 * d, 0, 255), 2.2);
    const pick = (opts, v, set) => {
      const s = el("select");
      s.dataset.mt = "off"; s.className = "fx-pick";
      s.replaceChildren(...opts.map(([a, b]) => { const o = el("option", "", b); o.value = a; return o; }));
      s.value = String(v);
      s.addEventListener("change", () => { this.edit((f) => set(of(f), Number(s.value))); });
      return s;
    };
    const del = button("×", () => this.edit((f) => {
      f.steps.poly.layers.splice(li, 1);
      // A typed cell goes with its layer; the later layers' move up with them.
      f.steps.poly.cells = Object.fromEntries(Object.entries(f.steps.poly.cells).map(([k, c]) => [k.split(".").map(Number), c]).filter(([[a]]) => a !== li).map(([[a, b], c]) => [`${a > li ? a - 1 : a}.${b}`, c]));
    }), t("fx.removeLayer"), "fx-del");
    del.disabled = count < 2;
    row.append(on.button, int("beats", 1, 32), int("hits", 0, 32), int("turn", 0, 31), pick(plays, l.plays, (x, v) => { x.plays = v; }), int("oct", -4, 4), hex("vol"), hex("pan"),
      pick(SWINGS.map(([, name], i) => [i, name ?? t("fx.straight")]), this._swingAt(l.swing), (x, v) => { x.swing = SWINGS[v][0]; }), int("late", -90, 95), int("drift", -100, 100), del);
    return row;
  }

  // ── the table ──

  _rows() { return fxPhrase(this._play(), this.shown).rows; }

  _cellText(r, c) {
    const v = r[c];
    if (c === "note") return v === REST ? "—" : v === TIE ? "=" : v === ALL ? t("fx.all") : String(v + 1);
    if (r.note === REST || v === null || v === undefined) return "·";
    if (r.note === TIE && !["vol", "pan", "late", "chance"].includes(c)) return "·";
    if (c === "oct" || c === "deg" || c === "cents" || c === "late") return Math.round(v) === 0 ? "·" : signed(v);
    if (c === "throw") return Math.round(v) === 0 ? "·" : String(Math.round(v));
    return c === "vol" || c === "pan" ? hex2(v) : String(Math.round(v));
  }

  /** The columns in use: chance and throw stay out of the way until theirs is on. */
  _columns() { return COLS.filter((c) => (c !== "chance" || this.fx.dice.on) && (c !== "throw" || this.fx.echo.on)); }

  _renderTable() {
    const P = this._play(), { rows, ticks } = fxPhrase(P, this.shown), cols = this._columns(), { poly } = this.fx.steps, layered = poly.on && poly.layers.filter((l) => l.on).length > 1;
    this.phrase = { P, rows, ticks };
    this.cursor.row = clamp(this.cursor.row, 0, Math.max(rows.length - 1, 0));
    this.cursor.col = clamp(this.cursor.col, 0, cols.length - 1);
    const { speed } = this.clock;
    for (const c of ["chance", "throw"]) this.table.classList.toggle(`no-${c}`, !cols.includes(c));
    this.rowEls = rows.map((r, i) => {
      const at = (r.beat * ticks) / speed, whole = Math.abs(at - Math.round(at)) < 1e-6;
      const tr = el("div", "fx-row" + ((poly.on ? whole && Math.round(at) % 4 === 0 : i % 4 === 0) ? " beat" : "") + (r.out ? " out" : ""));
      tr.append(el("span", "fx-idx", layered ? String(r.line + 1) : hex2(i)), el("span", "fx-at", at.toFixed(2).replace(/\.00$/, "")));
      for (const c of COLS) {
        const j = cols.indexOf(c), td = el("span", `fx-cell c-${c}` + (r.typed[c] !== undefined ? " typed" : "") + (i === this.cursor.row && j === this.cursor.col ? " cur" : ""), this._cellText(r, c));
        if (j >= 0) td.addEventListener("pointerdown", () => { this.cursor = { row: i, col: j }; if (STRIPS[c]) this.strip = c; this.refresh(); });
        tr.append(td);
      }
      const out = el("span", "fx-sounds");
      if (r.out) out.append(el("span", "dim", t("fx.thrownOut")));
      for (const n of fxStepNotes(P, r)) out.append(noteGlyph(n.note, this.preset));
      tr.append(out);
      return tr;
    });
    this.rowsEl.replaceChildren(...this.rowEls);
    this._litRow = -1;
    const n = Object.values(this.cells).reduce((k, c) => k + Object.keys(c).length, 0);
    this.typedEl.textContent = n === 0 ? t("fx.typedNone") : t("fx.typed", { n });
    this.clearBtn.disabled = n === 0;
  }

  _setCell(f, id, col, v) {
    const box = f.steps.poly.on ? f.steps.poly.cells : f.steps.cells, c = (box[id] ??= {});
    if (v === undefined) delete c[col]; else c[col] = v;
    if (Object.keys(c).length === 0) delete box[id];
  }

  _tableKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key.startsWith("Arrow"))) return; // (a shortcut's)
    const rows = this._rows(), cols = this._columns(), r = rows[this.cursor.row], col = cols[this.cursor.col], k = e.key;
    if (!r) return;
    const go = (dr, dc) => { this.cursor = { row: mod(this.cursor.row + dr, rows.length), col: clamp(this.cursor.col + dc, 0, cols.length - 1) }; const c = cols[this.cursor.col]; if (STRIPS[c]) this.strip = c; this.refresh(); };
    const put = (v, down = 0) => { this.edit((f) => this._setCell(f, r.id, col, v), down ? null : `c${r.id}${col}`); if (down) go(down, 0); };
    // Digits run in from the right, as in any of the app's number cells.
    const run = (max, neg = false) => { const v = Math.abs(Math.round(r[col] ?? 0)) * 10 + Number(k), n = v > max ? Number(k) : v; put(neg && r[col] < 0 ? -n : n); };
    const digit = /^\d$/.test(k);
    if (k === "ArrowUp") go(-1, 0);
    else if (k === "ArrowDown") go(1, 0);
    else if (k === "ArrowLeft") go(0, -1);
    else if (k === "ArrowRight") go(0, 1);
    else if (k === "Home") go(-this.cursor.row, 0);
    else if (k === "End") go(rows.length - 1 - this.cursor.row, 0);
    else if (k === "Delete" || k === ".") put(undefined, 1);
    else if (k === "Backspace") put(undefined, -1);
    else if (col === "note" && /^[1-9]$/.test(k)) put(Number(k) - 1, 1);
    else if (col === "note" && (k === "0" || k === "*" || k.toLowerCase() === "a")) put(ALL, 1);
    else if (col === "note" && k === "-") put(REST, 1);
    else if (col === "note" && k === "=") put(TIE, 1);
    else if (["oct", "deg", "cents", "late"].includes(col) && k === "-") put(-Math.round(r[col]));
    else if (col === "oct" && /^[0-4]$/.test(k)) put(r.oct < 0 ? -Number(k) : Number(k));
    else if (col === "deg" && digit) run(99, true);
    else if (col === "cents" && digit) run(1200, true);
    else if (col === "late" && digit) run(90, true);
    else if ((col === "vol" || col === "pan") && /^[0-9a-f]$/i.test(k)) put((((r[col] ?? 0) << 4) | parseInt(k, 16)) & 0xff);
    else if (col === "gate" && digit) { const v = Math.round(r.gate) * 10 + Number(k); put(clamp(v > 100 ? Number(k) : v, 1, 100)); }
    else if ((col === "chance" || col === "throw") && digit) run(100);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** Type in what is on show, the last throw heard included. */
  _writeAll() {
    const rows = this._rows();
    this.edit((f) => {
      if (!f.steps.poly.on) f.steps.len = rows.length;
      for (const r of rows) for (const c of COLS) {
        const v = c === "note" && r.out ? REST : c === "chance" ? 100 : r[c];
        this._setCell(f, r.id, c, v === null || v === undefined ? undefined : c === "note" ? v : Math.round(v));
      }
    });
  }

  // ── the pictures ──

  _drawn(canvas, fn) {
    canvas.addEventListener("pointerdown", (e) => { try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ } this._stroke = ++this.gestures; fn(e); });
    canvas.addEventListener("pointermove", (e) => { if (e.buttons) fn(e); });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  _canvas(canvas) {
    const dpr = uiDpr(), W = Math.round(toLayout(canvas.getBoundingClientRect().width)), H = Math.round(toLayout(canvas.getBoundingClientRect().height));
    if (W < 40 || H < 10) return null;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const ctx = canvas.getContext("2d"), C = themeColors(), { rows, ticks } = this.phrase, px = W - ROLL_X - 4;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.cvBg; ctx.fillRect(0, 0, W, H);
    ctx.font = `10px ${getComputedStyle(document.documentElement).getPropertyValue("--mono-font")}`;
    ctx.textBaseline = "middle";
    // The song's rows behind it, every other one, so a rhythm reads against them.
    const songRows = ticks / this.clock.speed;
    if (songRows <= 64) for (let i = 0; i < songRows; i += 2) { ctx.fillStyle = C.rowBeat; ctx.fillRect(ROLL_X + (i / songRows) * px, 0, (Math.min(1, songRows - i) / songRows) * px, H); }
    const poly = this.fx.steps.poly.on, x = (r) => ROLL_X + (r.drift ? mod(r.beat + (r.ms * r.late) / 100 + r.drift * this.shown, 1) : Math.max(0, r.beat + (r.ms * r.late) / 100)) * px; // (none before the strike)
    const lit = this.playing ? rows[this.playing.row] : null;
    if (lit) { ctx.fillStyle = C.playhead; ctx.fillRect(x(lit), 0, poly ? 8 : lit.ms * px, H); }
    return { ctx, C, W, H, rows, px, x, poly };
  }

  paint() {
    if (!this.fx || !this.phrase) return;
    this._paintRoll();
    this._paintStrip();
    this._paintGraphs();
  }

  _paintRoll() {
    const g = this._canvas(this.roll);
    if (!g) return;
    const { ctx, C, W, H, rows, px, x } = g, { P } = this.phrase, n = P.notes.length, sounding = rows.map((r) => fxStepNotes(P, r));
    // The rungs that can be drawn on: the chord's notes, and some way either side of what is there.
    const all = sounding.flat().map((s) => s.note), one = n === 1, lo = Math.min(P.from + P.notes[0].u, ...all), hi = Math.max(P.from + P.notes[n - 1].u, ...all), rungs = [];
    for (let o = -4; o <= 6; o++) for (let i = 0; i < n; i++) {
      const v = P.from + P.notes[i].u + o * P.period;
      if (v >= lo - (one ? P.period : 0) - 8 && v <= hi + P.period * (one ? 1 : 0.5) + 8) rungs.push({ v, i, o });
    }
    const top = Math.max(hi, ...rungs.map((r) => r.v)), bottom = Math.min(lo, ...rungs.map((r) => r.v)), y = (v) => (top === bottom ? H / 2 : 12 + ((top - v) / (top - bottom)) * (H - 24));
    this._rollAt = { ...g, rungs, y, sounding };
    let last = 1e9;
    for (const r of rungs) {
      const yy = Math.round(y(r.v)) + 0.5;
      ctx.strokeStyle = C.border; ctx.globalAlpha = r.o === 0 ? 1 : 0.5;
      ctx.beginPath(); ctx.moveTo(ROLL_X, yy); ctx.lineTo(W, yy); ctx.stroke();
      if (last - yy > 11) { ctx.fillStyle = C.dim; ctx.fillText(`${r.i + 1}${r.o ? signed(r.o) : ""}`, 6, yy); last = yy; }
      ctx.globalAlpha = 1;
    }
    rows.forEach((r, i) => {
      let end = r;
      for (let j = i + 1; j < rows.length; j++) { if (rows[j].line !== r.line) continue; if (rows[j].note !== TIE) break; end = rows[j]; }
      const from = x(r), to = Math.min(W - 2, x(end) + (end.ms * px * r.gate) / 100);
      for (const { note, vol } of sounding[i]) {
        ctx.fillStyle = ["note", "oct", "deg", "cents"].some((c) => r.typed[c] !== undefined) ? C.accent2 : C.dim;
        ctx.globalAlpha = 0.35 + 0.65 * vol;
        ctx.fillRect(from + 1, y(note) - 4, Math.max(3, to - from - 2), 8);
      }
      ctx.globalAlpha = 1;
    });
  }

  _paintStrip() {
    const g = this._canvas(this.stripEl);
    if (!g) return;
    const { ctx, C, W, H, rows, px, x, poly } = g, [a, b, mid] = STRIPS[this.strip], y = (v) => 4 + ((b - v) / (b - a)) * (H - 8);
    const w = (r) => (poly ? 6 : Math.max(3, r.ms * px - 3)), at = (r) => x(r) + 1 + (poly ? r.line * 7 : 0); // hits together stand side by side
    this._stripAt = { ...g, w, at, a, b };
    ctx.strokeStyle = C.border; ctx.beginPath(); ctx.moveTo(ROLL_X, Math.round(y(mid)) + 0.5); ctx.lineTo(W, Math.round(y(mid)) + 0.5); ctx.stroke();
    ctx.fillStyle = C.dim; ctx.fillText(t(`fx.col.${this.strip}`), 6, H / 2);
    for (const r of rows) {
      const v = r[this.strip];
      if (r.note === REST || v === null || v === undefined) continue;
      const y0 = y(mid), y1 = y(clamp(v, a, b));
      ctx.fillStyle = r.typed[this.strip] !== undefined ? C.accent2 : C.dim;
      ctx.globalAlpha = r.out ? 0.25 : 1;
      ctx.fillRect(at(r), Math.min(y0, y1) - (Math.abs(y0 - y1) < 2 ? 1 : 0), w(r), Math.max(2, Math.abs(y0 - y1)));
      ctx.globalAlpha = 1;
    }
  }

  _nearest(rows, far) { let best = -1, d = Infinity; rows.forEach((r, i) => { const v = far(r, i); if (v < d) { d = v; best = i; } }); return best; }

  _drawNote(e) {
    const g = this._rollAt, p = localPoint(this.roll, e);
    if (!g || p.x < ROLL_X || g.rows.length === 0) return;
    // The step under the pointer; of hits that fall together, the one whose note is nearest.
    const i = this._nearest(g.rows, (r, j) => Math.abs(g.x(r) + (g.poly ? 6 : (r.ms * g.px) / 2) - p.x) + Math.min(...g.sounding[j].map((s) => Math.abs(g.y(s.note) - p.y)), 999) / 1000);
    const rung = g.rungs[this._nearest(g.rungs, (r) => Math.abs(g.y(r.v) - p.y))], id = g.rows[i].id, off = (e.buttons & 2) !== 0;
    this.cursor = { row: i, col: 0 };
    this.edit((f) => {
      this._setCell(f, id, "note", off ? undefined : rung.i);
      this._setCell(f, id, "oct", off || rung.o === 0 ? undefined : rung.o);
      this._setCell(f, id, "deg"); this._setCell(f, id, "cents");
    }, `d${this._stroke}`);
  }

  _drawStrip(e) {
    const g = this._stripAt, p = localPoint(this.stripEl, e);
    if (!g || p.x < ROLL_X || g.rows.length === 0) return;
    const i = this._nearest(g.rows, (r) => Math.abs(g.at(r) + g.w(r) / 2 - p.x)), v = Math.round(clamp(g.b - ((p.y - 4) / (g.H - 8)) * (g.b - g.a), this.strip === "gate" ? 1 : g.a, g.b));
    this.cursor = { row: i, col: Math.max(0, this._columns().indexOf(this.strip)) };
    this.edit((f) => this._setCell(f, g.rows[i].id, this.strip, e.buttons & 2 ? undefined : v), `d${this._stroke}`);
  }

  // ── echoes, dice, the argument ──

  _buildEcho() {
    const E = () => this.fx.echo, body = this._unit("echo", () => E().on, (f, v) => { f.echo.on = v; }, false);
    body.append(
      this._line(t("fx.throw"), this._num("", () => E().level, (f, v) => { f.echo.level = Math.round(v); }, { min: 0, max: 100, step: 5, unit: "%", title: t("fx.throwTitle"), moves: "throw" }), el("span", "dim", t("fx.throwTitle"))),
      this._line(t("fx.delay"), ...this._time((f) => f.echo, t("fx.delayTitle"))),
      this._line(t("fx.repeats"), this._num("", () => E().repeats, (f, v) => { f.echo.repeats = Math.round(v); }, { min: 0, max: 32, moves: "repeats" }),
        this._num(t("fx.fall"), () => E().fall, (f, v) => { f.echo.fall = Math.round(v); }, { min: 0, max: 100, step: 5, unit: "%", title: t("fx.fallTitle"), moves: "fall" }),
        this._num(t("fx.echoPitch"), () => E().pitch, (f, v) => { f.echo.pitch = Math.round(v); }, { min: -1200, max: 1200, step: 100, unit: t("fx.cents"), moves: "echoPitch" }),
        this._lamp(t("fx.pingpong"), () => E().pingpong, (f, v) => { f.echo.pingpong = v; })));
  }

  _buildDice() {
    const D = () => this.fx.dice, body = this._unit("dice", () => D().on, (f, v) => { f.dice.on = v; }, false);
    this.seedEl = el("span", "dim");
    this._marks.push(() => { this.seedEl.textContent = t("fx.seed", { n: D().seed }); });
    body.append(this._line("", button(t("fx.throwDice"), () => { this.shown = 0; this.edit((f) => { f.dice.seed = (f.dice.seed + 1) >>> 0; f.dice.on = true; }); }, t("fx.throwDiceTitle")), this.seedEl,
      this._lamp(t("fx.again"), () => D().again, (f, v) => { f.dice.again = v; }, t("fx.againTitle")),
      this._seg([[false, t("fx.scatter"), t("fx.scatterTitle")], [true, t("fx.wander"), t("fx.wanderTitle")]], () => D().wander, (v) => this.edit((f) => { f.dice.wander = v; }))),
      this._line("", this._num(t("fx.chance"), () => D().chance, (f, v) => { f.dice.chance = Math.round(v); }, { min: 0, max: 100, step: 5, unit: t("fx.chanceUnit"), moves: "chance" })));
    body.lastChild.append(this._moved("dice"));
    const grid = el("div", "fx-by"), max = { note: 12, oct: 3, deg: 60, cents: 1200, vol: 255, pan: 128, gate: 99, late: 90 };
    for (const c of DICE_COLS) grid.append(this._num(`${t(`fx.col.${c}`)} ±`, () => D().by[c], (f, v) => { f.dice.by[c] = Math.round(v); }, { min: 0, max: max[c], title: t(`fx.by.${c}`) }));
    body.append(grid);
  }

  _buildArgs() {
    const body = this._unit("args", null, null, false);
    body.append(this._line(t("fx.digits"), this._seg(ALLOCATIONS.map((a) => [a, `$${a}`]), () => this.fx.args.alloc, (v) => this.edit((f) => { f.args.alloc = v; })), el("span", "dim", t("fx.digitsTitle"))));
    this.argRows = [0, 1, 2, 3].map((i) => {
      const box = el("div", "fx-arg"), A = () => this.fx.args.list[i], letter = "ABCD"[i], target = el("select");
      target.replaceChildren(...TARGETS.map((x) => { const o = el("option", "", t(`fx.target.${x.key}`)); o.value = x.id; return o; }));
      target.addEventListener("change", () => this.edit((f) => {
        const m = f.args.list[i], x = targetById(Number(target.value));
        m.target = x.id;
        // A sensible reach to begin with: the knob's whole travel, or an octave.
        const reach = { pitch: 1200, cutoff: 7200, resonance: 240, degrees: 12, octave: 2, speed: 400, volume: 100, pan: 256, echoPitch: 1200, swing: 25, bend: 200, strum: 12, repeats: 8 }[x.key] ?? x.hi - x.lo;
        m.from = { pan: -128, bend: -100, swing: 50 }[x.key] ?? (x.lo === 1 ? 1 : 0);
        m.to = x.id === 0 ? 0 : Math.min(m.from + reach, x.hi);
      }));
      this._marks.push(() => { target.value = String(A().target); });
      const unit = el("span", "fx-unitname"), says = el("span", "fx-says dim");
      const set = (k) => (f, v) => { f.args.list[i][k] = v; };
      const lo = this._num(t("fx.from"), () => +A().from.toFixed(3), set("from"), { min: -20000, max: 20000 });
      const hi = this._num(t("fx.to"), () => +A().to.toFixed(3), set("to"), { min: -20000, max: 20000 });
      // What there is to say of a control that moves something.
      const line = this._line(letter, target, lo, hi, unit, this._lamp(t("fx.inverse"), () => A().inverse, (f, v) => { f.args.list[i].inverse = v; }, t("fx.inverseTitle")), says);
      const only = [...line.children].slice(2);

      // Its curve and its fade: each a graph to draw on, over the same in numbers.
      const more = el("div", "fx-more"), head = el("div", "fx-more-head"), name = el("span", "", t("fx.curveAndFade")), inner = el("div", "fx-graphs");
      head.append(name); more.append(head, inner); only.push(more);
      const digits = () => this._digitsOf(i), top = () => 16 ** digits() - 1;
      // The two ends are kept a digit apart: on one, there would be no way between.
      const end = (f, k, v) => { const m = f.args.list[i], other = m[k === "start" ? "end" : "start"], one = 1 / top(); m[k] = Math.abs(v - other) < one / 2 ? (other + one <= 1 && v >= other ? other + one : other - one) : v; };
      const onGrid = (v) => Math.round(clamp(v, 0, 1) * top()) / top(), turned = (v) => (A().inverse ? 1 - v : v);
      const curve = curveGraph(t("fx.curveTitle"), (k, v, n) => this.edit((f) => (k === "half" ? Object.assign(f.args.list[i], bendTo(A().f, v)) : end(f, k, onGrid(v))), `a${i}c${n}`));
      const fade = fadeGraph(t("fx.fadeTitle"), (k, v, n) => this.edit((f) => { const m = f.args.list[i]; if (k === "half") { const q = bendTo(m.df, v); m.df = q.f; m.dg = q.g; } else m[k] = v; }, `a${i}f${n}`));
      const digit = (k, title) => this._text(() => Math.round(clamp(turned(A()[k]), 0, 1) * top()).toString(16).toUpperCase().padStart(digits(), "0"), (s) => { const v = parseInt(s.replace(/^\$/, ""), 16); if (v >= 0) this.edit((f) => end(f, k, onGrid(turned(v / top())))); },
        { width: 3.2, title, bump: (d) => this.edit((f) => end(f, k, onGrid(A()[k] + (A().inverse ? -d : d) / top())), `a${i}${k}`) });
      const kinds = (k, g) => this._seg(CURVES.map((c, n) => [n, t(`fx.curve.${c}`)]), () => A()[k], (v) => this.edit((f) => { const m = f.args.list[i]; m[g] = v === 0 ? 1 : bendTo(v, m[k] === 0 ? (v === 3 ? 0.5 : 0.25) : halfOf(m[k], m[g])).g; m[k] = v; }));
      const half = (k, g, label, title, left) => this._num(label, () => +((left ? 1 - halfOf(A()[k], A()[g]) : halfOf(A()[k], A()[g])) * 100).toFixed(1), (f, v) => { const m = f.args.list[i], q = bendTo(m[k], left ? 1 - v / 100 : v / 100); m[k] = q.f; m[g] = q.g; }, { min: 1, max: 99, unit: "%", title });
      const side = (label, canvas, ...lines) => { const c = el("div", "fx-graphside"); c.append(el("span", "fx-graphname", label), canvas, ...lines); inner.append(c); };
      const row = (...parts) => { const r = el("div", "fx-line"); r.append(...parts); return r; };
      side(t("fx.curve"), curve.canvas, row(kinds("f", "g"), half("f", "g", t("fx.halfway"), t("fx.halfwayTitle"), false)),
        row(el("span", "", t("fx.between")), digit("start", t("fx.startTitle")), el("span", "", t("fx.and")), digit("end", t("fx.endTitle"))));
      side(t("fx.fade"), fade.canvas, row(kinds("df", "dg"), half("df", "dg", t("fx.halfway"), t("fx.halfLeftTitle"), true)),
        row(this._num(t("fx.fadeHold"), () => +A().hold.toFixed(2), set("hold"), { min: 0, max: 9999, unit: t("fx.ticks"), title: t("fx.fadeHoldTitle") }),
          this._num(t("fx.fadeOver"), () => +A().over.toFixed(2), set("over"), { min: 0, max: 9999, unit: t("fx.ticks"), title: t("fx.fadeOverTitle") })));
      makeFoldable(more, { head, body: inner, name, key: `fx-arg-${letter}`, open: false, onToggle: () => this._paintGraphs() });
      box.append(line, more);
      body.append(box);
      return { box, unit, says, only, curve, fade };
    });
    body.append(el("p", "mst-hint", t("fx.argsHint")));
  }

  /** How many of the four digits control `i` has. */
  _digitsOf(i) { return [...this.fx.args.alloc].filter((c) => c === "ABCD"[i]).length; }

  _renderArgs() {
    const { args } = this.fx, v = fxDigits(args, this.arg);
    this.argRows.forEach(({ box, unit, says, only }, i) => {
      box.hidden = i >= v.length;
      const m = args.list[i], x = targetById(m.target), moves = !!x && x.id !== 0;
      for (const e of only) e.hidden = !moves;
      if (!moves || box.hidden) return;
      unit.textContent = x.unit ? t(`fx.unitname.${x.unit}`) : "";
      says.textContent = t("fx.says", { arg: hex4(this.arg), v: +fxReach(m, v[i]).toFixed(2) });
    });
    this._paintGraphs();
  }

  /** The controls' graphs, those that are open; `age`: ticks since the key held
   *  was struck, which only the fades show. */
  _paintGraphs(age = null) {
    if (!this.fx) return;
    const { args } = this.fx, v = fxDigits(args, this.arg), words = this._fadeWords ??= { never: t("fx.fadeNever"), ticks: (n) => t("fx.nTicks", { n: +n.toFixed(1) }) };
    this.argRows.forEach(({ curve, fade }, i) => {
      if (i >= v.length || args.list[i].target === 0) return;
      if (age === null) curve.paint(args.list[i], v[i], this._digitsOf(i));
      if (age === null || args.list[i].over > 0) fade.paint(args.list[i], this.clock.speed, age, words);
    });
  }

  // ── the rail: the project's, then the library's ──

  _renderRail() {
    const have = this.doc?.articulations() ?? new Map();
    const item = (name, tag, active, onClick) => {
      const li = el("li", "keymap-item" + (active ? " active" : ""));
      li.tabIndex = 0;
      li.append(el("span", "fx-letter", tag), el("span", "keymap-item-name", name));
      li.addEventListener("click", onClick);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onClick(); } });
      return li;
    };
    const mine = el("ul", "keymap-list"), kept = el("ul", "keymap-list"), acts = el("div", "keymap-libactions"), libActs = el("div", "keymap-libactions");
    for (const [letter, fx] of have) mine.append(item(fx.name || t("fx.unnamed"), letter, letter === this.letter, () => { this.letter = letter; this.shown = 0; this.refresh(); }));
    const act = (key, fn, off = false, wide = false) => { const b = button(t(`fx.${key}`), fn, "", "keymap-btn" + (wide ? " keymap-btn-wide" : "")); b.disabled = off; return b; };
    acts.append(act("new", () => this._new(), !this.doc || have.size >= 26, true), act("duplicate", () => this._add(this.fx), !this.fx || have.size >= 26), act("letter", () => this._reletter(), !this.fx), act("delete", () => this._delete(), !this.fx));
    for (const [file, fx] of this.lib.entries()) kept.append(item(fx.name || file, "", file === this.libFile, () => { this.libFile = file === this.libFile ? null : file; this._renderRail(); }));
    libActs.append(act("keepIt", () => this._keep(), !this.fx), act("use", () => this._add(this.lib.items.get(this.libFile)), !this.doc || !this.lib.items.has(this.libFile ?? "")), act("forget", () => this._forget(), !this.lib.items.has(this.libFile ?? "")),
      act("import", () => this._import(), !this.doc), act("export", () => download(buildArticulationFile(this.fx), articulationFileName(this.fx.name || this.letter)), !this.fx));
    this.rail.replaceChildren(el("div", "keymap-head", t("fx.inProject")), mine, acts, el("div", "keymap-head fx-libhead", t("fx.library")), ...(this.lib.items.size ? [kept] : [el("p", "mst-hint", t("fx.libraryEmpty"))]), libActs);
  }

  _free() { const have = this.doc.articulations(); return LETTERS.find((l) => !have.has(l)) ?? null; }

  /** Put an articulation into the project under the first free letter. */
  _add(fx) {
    const letter = fx && this._free();
    if (!letter) return;
    this.letter = letter;
    this.shown = 0;
    this._write(letter, { ...structuredClone(fx), symbol: letter });
  }

  async _new() {
    const have = this.doc.articulations(), v = await showModal({
      title: t("fx.newTitle"), okLabel: t("fx.create"),
      fields: [
        { name: "kind", label: t("fx.startFrom"), type: "select", value: TEMPLATES[0], options: TEMPLATES.map((k) => ({ value: k, label: t(`fx.template.${k}`) })) },
        { name: "letter", label: t("fx.letterLabel"), type: "select", value: this._free(), options: LETTERS.filter((l) => !have.has(l)).map((l) => ({ value: l, label: l })) },
      ],
    });
    if (!v) return;
    this.letter = v.letter;
    this.shown = 0;
    this.arg = TEMPLATE_ARG[v.kind] ?? 0;
    this._write(v.letter, { ...template(v.kind, this.preset), name: t(`fx.template.${v.kind}`) });
  }

  /** Give the articulation another letter; the one that had it takes this one's. */
  async _reletter() {
    const have = this.doc.articulations(), from = this.letter, v = await showModal({
      title: t("fx.letterTitle"), body: t("fx.letterBody"), okLabel: t("fx.change"),
      fields: [{ name: "letter", label: t("fx.letterLabel"), type: "select", value: from, options: LETTERS.map((l) => ({ value: l, label: have.has(l) && l !== from ? `${l} — ${have.get(l).name}` : l })) }],
    });
    if (!v || v.letter === from) return;
    const other = have.get(v.letter) ?? null;
    let payload = articulationsWith(this.doc.articulationsPayload(), from, null);
    payload = articulationsWith(payload, v.letter, this.fx);
    if (other) payload = articulationsWith(payload, from, other);
    this.letter = v.letter;
    this.store.undo.apply(setSectionOp(PEFC_FOURCC, payload));
  }

  async _delete() {
    if (!(await showConfirm(t("fx.deleteBody", { letter: this.letter, name: this.fx.name || t("fx.unnamed") })))) return;
    const gone = this.letter;
    this.letter = null;
    this._write(gone, null);
  }

  async _keep() {
    const fx = this.fx;
    if (this.lib.has(fx.name) && !(await showConfirm(t("fx.keepOver", { name: fx.name })))) return;
    this.libFile = await this.lib.save(fx);
    this._renderRail();
  }
  async _forget() {
    const fx = this.lib.items.get(this.libFile);
    if (!fx || !(await showConfirm(t("fx.forgetBody", { name: fx.name })))) return;
    await this.lib.remove(this.libFile);
    this.libFile = null;
    this._renderRail();
  }
  async _import() {
    const file = await pickFile(ARTICULATION_EXT);
    if (!file) return;
    const fx = parseArticulationFile(new Uint8Array(await file.arrayBuffer()));
    if (!fx) { await showAlert(t("fx.importFailed")); return; }
    this._add(fx);
  }

  // ── what is on show ──

  refresh() {
    if (this._built !== t("fx.steps")) this._build(); // another language
    const have = this.doc?.articulations() ?? new Map();
    if (!have.has(this.letter)) this.letter = have.keys().next().value ?? null;
    this.fx = this.letter === null ? null : have.get(this.letter);
    this._renderRail();
    this.main.hidden = !this.fx;
    this.empty.hidden = !!this.fx;
    if (!this.fx) {
      const b = button(t("fx.new"), () => this._new());
      b.disabled = !this.doc;
      this.empty.replaceChildren(el("h3", "", t("fx.emptyTitle")), el("p", "dim", t("fx.emptyBody")), b);
      return;
    }
    if (document.activeElement !== this.nameEl) this.nameEl.value = this.fx.name;
    this.nameEl.placeholder = t("fx.unnamed");
    this.cmdEl.textContent = `${this.letter}\u00a0$`;
    // The tuning it was written in, and the way to the song's when they differ.
    const mine = scaleOf(this.preset);
    this.tuneEl.replaceChildren(...(sameScale(mine, this.fx.scale) ? [] : [el("span", "dim", t("fx.otherTuning", { n: this.fx.scale.degrees.length })), button(t("fx.takeTuning"), () => this.edit((f) => { f.scale = mine; }), t("fx.takeTuningTitle"))]));
    this._renderChord();
    this._renderTable();
    this._renderPoly();
    this._renderArgs();
    for (const mark of this._marks) mark();
    setIconLabel(this.holdBtn, this.playing?.id === "hold" ? "stop" : "play", t("fx.hold"));
    this.holdBtn.classList.toggle("on", this.playing?.id === "hold");
    syncControls(this.root);
    this._paintRoll();
    this._paintStrip();
  }

  // ── playing it ──

  _strike(id, note) {
    this.jam.midiDown(`fx:${id}`, note);
    if (id === "mouse") window.addEventListener("pointerup", () => this._lift("mouse"), { once: true });
  }
  _lift(id) { this.jam.midiUp(`fx:${id}`); }

  /** The piano struck a key (jam.js): the panels follow it, and the rows light. */
  _struck(id, note) {
    this.shown = 0;
    this.playing = { id: id.replace(/^fx:/, ""), at: performance.now() + (this.store.audio?.latencyMs?.() ?? 0), until: 0, rows: [], row: -1, nth: 0 };
    this._setKey(note);
  }
  _stopped() { // the table stays on what was last heard, so that it can be typed in
    this.playing = null;
    this.refresh();
  }

  frame() {
    const p = this.playing;
    if (!p || !this.visible || !this.fx) return;
    const tick = 2500 / this.clock.bpm, now = (performance.now() - p.at) / tick;
    if (now < 0) return;
    if (Math.floor(now) !== p.tick) { p.tick = Math.floor(now); this._paintGraphs(p.tick); } // a fade moves by the tick
    if (!this.fx.steps.on) return;
    if (now + 4 > p.until) {
      for (const e of fxSchedule(this._play(), now + 8, p.until)) if (e.kind === "row") p.rows.push(e);
      p.until = now + 8;
    }
    let row = null;
    while (p.rows.length > 0 && p.rows[0].t <= now) row = p.rows.shift();
    if (row && row.loop !== this.shown && row.loop > this.shown) { this.shown = row.loop; this._renderTable(); this._renderPoly(); }
    if (row && p.row !== row.row) p.row = row.row;
    if (this._litRow !== p.row) {
      this.rowEls[this._litRow]?.classList.remove("play");
      this.rowEls[p.row]?.classList.add("play");
      this._litRow = p.row;
      this.paint();
    }
    if (this.fx.steps.poly.on) this.nowEl.style.left = `${((now / this.phrase.ticks) % 1) * 100}%`;
    this.nowEl.classList.toggle("on", this.fx.steps.poly.on);
  }
}

