// The Calculator view (item 513): numbers and tunings worked out beside the
// song. As many panels stand side by side as the pane is wide enough for, as
// the Patterns view's columns do, and each is any one of six tools:
//
//   Calculate  a scientific calculator whose answers are also intervals
//   Chain      one interval stacked, or two by turns: where the circle closes
//   Chords     naming a chord, and hearing the library's
//   Vals       vals against monzos: what an equal tuning tempers out
//   Temper     a temperament, from its commas or from its tunings (item 530)
//   Compare    intervals held against each other, and the tunings they suit
//
// Every panel is its own: what is typed in it stays with it, a panel that no
// longer fits comes back as it was when there is room, and all of it is kept
// for the next visit. The arithmetic is src/calc/, which knows no DOM.
//
// Nothing here is the document's. What it hears a chord with is either one of
// the plain tones (tonepreview.js) or the instrument the keys play.

import { t } from "../i18n.js";
import { noteGlyph } from "../components/noteglyph.js";
import { setIconLabel } from "../icons.js";
import { TonePreview, TONES } from "../tonepreview.js";
import { ANCHOR_NOTE, finePreset, presetForNotation, quantiseNote, stepNoteInTable } from "../../../core/tuning/pitchtables.js";
import { noteHz } from "../../../core/tuning/consonance.js";
import { el, button, segmented } from "./calcparts.js";
import { CalculateTool } from "./calcsci.js";
import { ChainTool } from "./calcchain.js";
import { ChordsTool } from "./calcchords.js";
import { ValsTool } from "./calcvals.js";
import { TemperTool } from "./calctemper.js";
import { CompareTool } from "./calccompare.js";

const TOOLS = { calculate: CalculateTool, chain: ChainTool, chords: ChordsTool, vals: ValsTool, temper: TemperTool, compare: CompareTool };
const NAMES = Object.keys(TOOLS);
/** The narrowest a panel is useful, and how many are ever shown. */
const PANEL_REM = 23, MOST_PANELS = 6;
const STORE = "microtone-calculator";
const LOW = 0x1000, HIGH = 0xb000; // where 1/1 may stand
const SOUNDS = [...TONES, "instrument"];
/** What `Listen` is heard with, and where 1/1 stands: every panel's alike. */
const shared = { sound: "tone", root: ANCHOR_NOTE };

/** What was kept: {sound, copies: [[{tool, states}, …], …]}. */
let kept = null;
function load() {
  if (kept) return kept;
  kept = { copies: [] };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? "null");
    if (v && Array.isArray(v.copies)) kept = v;
  } catch { /* private mode, or junk: start empty */ }
  if (SOUNDS.includes(kept.sound)) shared.sound = kept.sound;
  return kept;
}

/** Sounds what a panel asks for, one thing at a time. */
class Listener {
  constructor(view) {
    this.view = view;
    this.tone = new TonePreview(() => view.store.audio?.context ?? null);
    this.tone.onEnd = () => { if (!this.held) this._show(null); };
    this.from = null;  // the button whose sound it is
    this.held = null;  // jam ids sounding, and the timers of those to come
  }

  /** `cents` above 1/1: together, or `apart` one after another (and then, with
   *  `chord`, together). */
  play(cents, { apart = false, chord = false, from = null } = {}) {
    this.stop();
    if (cents.length === 0) return;
    const step = 0.42, notes = [];
    if (apart) cents.forEach((c, i) => notes.push({ c, at: i * step, length: step * 0.95 }));
    if (!apart || chord) for (const c of cents) notes.push({ c, at: apart ? cents.length * step + 0.1 : 0, length: 2.2 });
    const store = this.view.store;
    if (shared.sound === "instrument" && store.audio && store.doc) this._instrument(notes);
    else this.tone.play(notes.map(({ c, at, length }) => ({ hz: noteHz(shared.root) * 2 ** (c / 1200), at, length })), TONES.includes(shared.sound) ? shared.sound : undefined);
    this._show(from);
  }

  _instrument(notes) {
    const { jam } = this.view, held = this.held = { ids: new Set(), timers: [] };
    const later = (s, fn) => held.timers.push(setTimeout(fn, s * 1000));
    let end = 0;
    notes.forEach(({ c, at, length }, i) => {
      const word = quantiseNote(shared.root + (c * 4096) / 1200);
      if (word < 0x20 || word >= 0x10000) return;
      const id = `calc:${i}`;
      later(at, () => { held.ids.add(id); jam.midiDown(id, word); });
      later(at + length, () => { held.ids.delete(id); jam.midiUp(id); });
      end = Math.max(end, at + length);
    });
    later(end + 0.05, () => this.stop());
  }

  stop() {
    if (this.held) {
      this.held.timers.forEach(clearTimeout);
      for (const id of this.held.ids) this.view.jam.midiUp(id);
      this.held = null;
    }
    this.tone.stop();
    this._show(null);
  }

  _show(from) {
    if (this.from === from) return;
    if (this.from) setIconLabel(this.from, "play", this.from.listenLabel);
    this.from = from;
    if (from) setIconLabel(from, "stop", from.listenLabel);
  }
}

/** One panel: a row of buttons that says which tool it is, over the tool. */
class Panel {
  constructor(view, index, state) {
    this.view = view;
    this.state = state;
    this.tools = {};
    this.el = el("section", "calc-panel");
    this.seg = segmented(NAMES.map((n) => [n, t(`calc.tool.${n}`), t(`calc.toolTitle.${n}`)]), (n) => { this.show(n); this.tool.focus?.(); }, t("calc.tool"));
    this.body = el("div", "calc-body");
    this.el.append(el("div", "calc-head", this.seg.box), this.body);
    this.el.addEventListener("pointerdown", () => { view.active = this; }, true);
    this.el.addEventListener("focusin", () => { view.active = this; });
    this.show(NAMES.includes(state.tool) ? state.tool : NAMES[index % NAMES.length]);
  }

  get tool() { return this.tools[this.state.tool]; }

  /** Turn to a tool, with `values` to put into it. */
  show(name, values = null) {
    const { view, state } = this;
    state.tool = name;
    state.states ??= {};
    const tool = this.tools[name] ??= new TOOLS[name](view, state.states[name] ??= {});
    if (values) tool.take(values);
    this.seg.set(name);
    this.body.replaceChildren(tool.el);
    if (view.visible) tool.refresh();
    view.save();
  }
}

export class CalculatorView {
  /** @param opts.cursorNotes () → the notes sounding at the song's cursor
   *  @param opts.copy which copy of the view it is: each keeps its own panels
   *  @param opts.makeNotation (def) → the Notation Maker, on a new notation */
  constructor(store, host, jam, { cursorNotes = () => [], copy = 0, makeNotation = null } = {}) {
    this.store = store;
    this.host = host;
    this.jam = jam;
    this.cursorNotes = cursorNotes;
    this.makeNotation = makeNotation;
    this.visible = false;
    this.active = null;
    const copies = load().copies;
    this.states = copies[copy] ??= [];
    this.listener = new Listener(this);
    this.panels = [];
    this.shown = 0;
    this.root = el("div", "calc-view");
    host.append(this.root);
    this._build();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.root);
    store.on("doc", () => this.refresh());
    // Keys held on any keyboard are a chord to be named (jam.js).
    jam.ears.add({
      strike: (id, note) => this._heard(id, note),
      lift: (id) => this._keys.delete(id),
    });
    this._keys = new Map();
    this._saving = 0;
  }

  // ── the shell's view protocol ──

  show() { this.visible = true; this.host.hidden = false; this.resize(); this.refresh(); }
  hide() { this.visible = false; this.listener.stop(); }
  rehost() { this.resize(); }

  /** The song's notation moved, or the language: everything is said again. */
  refresh() {
    if (!this.visible) return;
    if (this._built !== t("calc.tool.calculate")) this._build();
    this._bar();
    for (const p of this.panels.slice(0, this.shown)) p.tool.refresh();
  }

  /** As many panels as fit. */
  resize() {
    if (!this.visible) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const n = Math.min(MOST_PANELS, Math.max(1, Math.floor(this.row.clientWidth / (PANEL_REM * rem))));
    if (n === this.shown) { for (const p of this.panels.slice(0, n)) p.tool.resize?.(); return; }
    this.shown = n;
    while (this.panels.length < n) this.panels.push(this._panel(this.panels.length));
    this.row.replaceChildren(...this.panels.slice(0, n).map((p) => p.el));
    if (!this.panels.slice(0, n).includes(this.active)) this.active = this.panels[0];
    for (const p of this.panels.slice(0, n)) p.tool.refresh();
  }

  _panel(i) {
    try { return new Panel(this, i, this.states[i] ??= {}); } catch (e) {
      console.error(e); // what was kept makes no sense: the panel starts anew
      return new Panel(this, i, this.states[i] = {});
    }
  }

  _build() {
    this._built = t("calc.tool.calculate");
    this.listener.stop();
    const at = this.panels.indexOf(this.active);
    this.sound = segmented([
      ["tone", t("calc.sound.tone"), t("calc.sound.toneTitle")],
      ["sine", t("wave.sine"), t("calc.sound.sineTitle")],
      ["triangle", t("wave.triangle"), t("calc.sound.triangleTitle")],
      ["instrument", t("calc.sound.instrument"), t("calc.sound.instrumentTitle")],
    ], (v) => { shared.sound = v; load().sound = v; this._bar(); this.save(); }, t("calc.sound"));
    this.rootEl = el("span", "calc-root");
    const step = (dir) => () => this.setRoot(stepNoteInTable(shared.root, this.preset, dir));
    const period = (dir) => () => this.setRoot(shared.root + dir * (this.preset.interval || 0x1000));
    const seg = el("span", "mst-seg",
      button("−8", period(-1), { title: t("calc.rootDownPeriod") }), button("−", step(-1), { title: t("calc.rootDown") }),
      button("+", step(1), { title: t("calc.rootUp") }), button("+8", period(1), { title: t("calc.rootUpPeriod") }));
    this.bar = el("div", "calc-bar", el("span", "dim", t("calc.sound")), this.sound.box,
      el("span", "dim", t("calc.root")), this.rootEl, seg);
    this.row = el("div", "calc-panels");
    this.root.replaceChildren(this.bar, this.row);
    const n = this.shown;
    this.panels = this.panels.map((_, i) => this._panel(i));
    this.row.append(...this.panels.slice(0, n).map((p) => p.el));
    this.active = this.panels[at] ?? this.panels[0] ?? null;
  }

  _bar() {
    this.sound.set(shared.sound);
    this.rootEl.replaceChildren(noteGlyph(shared.root, this.preset));
  }

  // ── what the tools ask of it ──

  get preset() { return finePreset(this.store.pitchPreset ?? presetForNotation(120)); }
  /** The note 1/1 stands on, a note word in 4096-TET units. */
  get rootNote() { return shared.root; }
  setRoot(note) {
    if (!(note >= LOW && note <= HIGH) || note === shared.root) return;
    shared.root = note;
    this.refresh();
  }
  /** The note so many cents above 1/1, spelled in `preset`, or null past the
   *  notes there are. */
  glyph(units, preset = this.preset) {
    const word = quantiseNote(shared.root + units);
    return word >= 0x20 && word < 0x10000 ? noteGlyph(word, preset) : null;
  }

  /** Take something over to another tool: a panel that shows it already, or
   *  the one beside this. */
  open(tool, values) {
    const on = this.panels.slice(0, this.shown), from = on.indexOf(this.active);
    const panel = on.find((p, i) => i !== from && p.state.tool === tool) ?? on[(from + 1) % on.length];
    panel.show(tool, values);
    this.active = panel;
  }

  save() {
    clearTimeout(this._saving);
    this._saving = setTimeout(() => {
      try { globalThis.localStorage?.setItem(STORE, JSON.stringify(load())); } catch { /* private mode */ }
    }, 300);
  }

  // ── keys ──

  /** A key of the app's while no field has the focus: digits go to a
   *  calculator, the piano's keys to the instrument (and a chord). */
  processKey(e) { return this.active?.tool.key?.(e) === true; }
  /** Do the piano keys play here? */
  get playsKeys() { return this.active?.state.tool === "chords"; }

  _heard(id, note) {
    // (Not what is played in another pane: that is no word to this one.)
    if (!this.visible || this.store.view !== "calculator" || String(id).startsWith("calc:") || !this.playsKeys) return;
    if (this._keys.size === 0) this._chord = new Map();
    this._keys.set(id, note);
    this._chord.set(id, note);
    this.active.tool.heard([...this._chord.values()]);
  }
}
