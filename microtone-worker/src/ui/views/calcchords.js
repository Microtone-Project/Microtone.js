// The Chords tool (item 513): what a handful of notes is called, and what a
// chord of the library sounds like. One list of notes serves both ways: typed,
// picked off the tuning's degrees, held on a keyboard, taken from the song's
// row under the cursor, or put there by the library's menus — and whatever it
// holds is named, spelled in the song's tuning, and heard.
//
// The library and its names are the chord maker's (src/doc/chord.js); the
// naming is src/calc/chordfind.js.

import { t } from "../i18n.js";
import {
  CHORD_GROUPS, chordLimitLabel, chordPresetById, chordPresetLabel, chordPresetTitle, chordPresetsFor, applyChordPreset,
  maxInversion,
} from "../../doc/chord.js";
import { asHarmonics, centsOfUnits, degreeAt, degreeUnits, findChords, parseNotes, snapped, stepsUp } from "../../calc/chordfind.js";
import { decimalText, frac, mul, pow, ratioText, real, TWO } from "../../calc/number.js";
import { ANCHOR_NOTE } from "../../../core/tuning/pitchtables.js";
import { el, button, field, errorText, cents, signedCents, chooser, labelled, listenButton, put, relabel } from "./calcparts.js";

/** Degrees offered as keys: two periods while that is not a wall of them. */
const TWO_PERIODS_UP_TO = 24, MOST_KEYS = 128;
const same = (a, b) => Math.abs(a - b) < 0.6; // units: a sixth of a cent

export class ChordsTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.text ??= "4:5:6";
    state.inversion = Math.max(0, Math.round(state.inversion) || 0);
    this.notes = [];
    this.el = el("div", "calc-chords");
    this._build();
  }

  take(values) { Object.assign(this.state, values); }

  _build() {
    const listener = this.view.listener, all = () => this.notes.map((n) => centsOfUnits(n.units));
    this.input = field((text) => { this.state.text = text; this.state.chord = ""; this._changed(); }, { title: t("calc.chords.notesTitle"), cls: "wide", name: t("calc.chords.notes") });
    this.input.placeholder = "0 4 7 · 5/4 · 386c · 4:5:6";
    this.errEl = el("div", "calc-said wrong");
    this.keysEl = el("div", "calc-degrees");
    this.together = listenButton(listener, t("calc.chords.together"), all);
    this.apart = listenButton(listener, t("calc.chords.apart"), all, { apart: true });
    this.tuned = listenButton(listener, "", () => snapped(this.notes, this.view.preset, this._at()).map((n) => centsOfUnits(n.units)), {}, t("calc.chords.tunedTitle"));
    this.snap = button(t("calc.chords.snap"), () => this._set(snapped(this.notes, this.view.preset, this._at()).map((n) => n.text)), { title: t("calc.chords.snapTitle") });
    this.fromSong = button(t("calc.chords.fromSong"), () => this.heard(this.view.cursorNotes()), { title: t("calc.chords.fromSongTitle") });
    this.clear = button(t("calc.chords.clear"), () => this._set([]));

    this.namesEl = el("div", "calc-names");
    this.harmonicsEl = el("p", "calc-harmonics");
    this.tableEl = el("table", "files-table calc-table");

    const pick = (id, inversion) => this._library(id, inversion);
    this.family = chooser((g) => pick(chordPresetsFor(this.view.preset).find((p) => p.group === g).id, this.state.inversion), { name: t("chord.family") });
    this.chord = chooser((id) => pick(id, this.state.inversion), { name: t("chord.preset") });
    this.inversion = chooser((n) => pick(this.chord.select.value, Number(n)), { name: t("chord.inversion") });
    this.el.append(
      el("div", "calc-line-row", labelled(t("calc.chords.notes"), this.input), this.clear, this.fromSong),
      this.errEl, this.keysEl,
      el("div", "calc-line-row", this.together, this.apart, this.tuned, this.snap),
      this.namesEl, this.harmonicsEl, this.tableEl,
      el("div", "calc-library", el("span", "dim", t("calc.chords.library")),
        labelled(t("chord.family"), this.family.select), labelled(t("chord.preset"), this.chord.select), labelled(t("chord.inversion"), this.inversion.select)));
  }

  /** Where 1/1 stands over degree 0, in units: a step's size may depend on it. */
  _at() { return this.view.rootNote - ANCHOR_NOTE; }

  refresh() {
    const { preset } = this.view;
    if (document.activeElement !== this.input) this.input.value = this.state.text;
    relabel(this.tuned, t("calc.chords.tuned", { tuning: preset.name }));
    this.fromSong.disabled = !this.view.store.doc;
    this._menus();
    this._keyboard();
    this._work();
  }

  _changed() { this.view.save(); this._menus(); this._work(); }

  /** The notes, as text: `list` of what each is typed as. */
  _set(list, chord = "") {
    this.state.text = list.join(" ");
    this.state.chord = chord;
    this.input.value = this.state.text;
    this._changed();
  }

  _work() {
    try { this.notes = parseNotes(this.state.text, this.view.preset, this._at()); put(this.errEl, ""); } catch (e) {
      this.notes = [];
      put(this.errEl, errorText(e));
    }
    const none = this.notes.length === 0;
    for (const b of [this.together, this.apart, this.tuned, this.snap]) b.disabled = none;
    this._lights();
    this._names();
    this._table();
  }

  // ── the tuning's degrees, as keys ──

  _keyboard() {
    const { view } = this, n = view.preset.table.length, from = degreeAt(this._at(), view.preset);
    const count = n === 0 || from === null ? 0 : Math.min(MOST_KEYS, n <= TWO_PERIODS_UP_TO ? 2 * n + 1 : n + 1);
    this.keys = Array.from({ length: count }, (_, k) => {
      const units = stepsUp(k, view.preset, this._at()), glyph = view.glyph(units);
      const b = button("", () => this._toggle(k, units), { title: `${k} · ${cents(centsOfUnits(units))}`, cls: "calc-degree" });
      b.append(glyph ?? String(k));
      return { b, units };
    });
    // Each period begins a line of its own.
    this.keysEl.replaceChildren(...Array.from({ length: Math.ceil(count / (n || 1)) }, (_, p) =>
      el("div", "calc-period", ...this.keys.slice(p * n, p * n + n).map((k) => k.b))));
    this.keysEl.hidden = count === 0;
    this.resize();
  }

  /** As many keys to a line as divide the period evenly and are a finger wide. */
  resize() {
    const n = this.view.preset.table.length, width = this.el.clientWidth;
    if (n === 0 || width === 0) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, room = Math.max(1, Math.floor(width / (2.7 * rem)));
    let lines = 1;
    while (Math.ceil(n / lines) > room) lines++;
    this.keysEl.style.setProperty("--n", Math.ceil(n / lines));
  }

  _lights() {
    const near = snapped(this.notes, this.view.preset, this._at());
    for (const { b, units } of this.keys ?? []) {
      const on = this.notes.some((n) => same(n.units, units));
      b.classList.toggle("on", on);
      b.classList.toggle("near", !on && near.some((n) => same(n.units, units))); // a note between two degrees
      b.setAttribute("aria-pressed", String(on));
    }
  }

  _toggle(k, units) {
    const left = this.notes.filter((n) => !same(n.units, units));
    if (left.length === this.notes.length) {
      left.push({ units, text: String(k) });
      this.view.listener.play([centsOfUnits(units)]);
    }
    this._set(left.sort((a, b) => a.units - b.units).map((n) => this._word(n)));
  }

  /** A note in words of its own (a harmonic typed as 4:5:6 is 5/4 alone). */
  _word(note) { return /^[\d.]+\/[\d.]+$/.test(note.text) ? note.text.replace(/^([\d.]+)\/\1$/, "1/1") : note.text; }

  /** Notes from outside, as note words: the lowest is 1/1, the others steps of
   *  the tuning, or cents where they stand between two. */
  heard(words) {
    const list = [...new Set(words)].sort((a, b) => a - b);
    if (list.length === 0) { put(this.errEl, t("calc.chords.nothing")); return; }
    const { view } = this;
    view.setRoot(list[0]);
    const at = this._at(), from = degreeAt(at, view.preset);
    this._set(list.map((w) => {
      const d = degreeAt(w - ANCHOR_NOTE, view.preset);
      const on = from !== null && Math.abs(degreeUnits(view.preset, d) - (w - ANCHOR_NOTE)) < 1 && Math.abs(degreeUnits(view.preset, from) - at) < 1;
      return on ? String(d - from) : `${centsOfUnits(w - list[0]).toFixed(3)}c`;
    }));
  }

  // ── what it is ──

  _names() {
    const { view } = this, units = this.notes.map((n) => n.units), found = findChords(units, view.preset);
    const bass = Math.min(...units);
    this.namesEl.replaceChildren(...found.map((f) => {
      const root = this.notes[f.root], glyph = view.glyph(root.units);
      const name = button(chordPresetLabel(f.preset, t), () => this._library(f.id, 0), { title: t("calc.chords.takeTitle"), cls: "calc-name" });
      const bits = [];
      if (f.missing !== null) bits.push(t("calc.chords.without", { size: cents(centsOfUnits(f.missing), 0) }));
      if (root.units !== bass) bits.push(t("calc.chords.inverted"));
      if (f.off >= 0.05) bits.push(t("calc.chords.off", { off: cents(f.off, 1) }));
      return el("div", "calc-name-row", el("span", "calc-name-root", glyph ?? root.text), name, el("span", "dim", bits.join(" · ")));
    }), ...(found.length === 0 && this.notes.length > 1 ? [el("p", "dim", t("calc.chords.noName"))] : []));
    const h = asHarmonics(units);
    put(this.harmonicsEl, h.length ? t("calc.chords.harmonics", { list: h.map((x) => (x.off < 0.05 ? x.text : `${x.text} (${cents(x.off, 1)})`)).join(", ") }) : "");
  }

  _table() {
    const { view } = this, sorted = [...this.notes].sort((a, b) => a.units - b.units);
    const head = el("tr", "", ...["note", "cents", "gap", "degree"].map((k) => el("th", "", t(`calc.chords.col.${k}`))));
    const spelled = view.preset.table.length > 0;
    const rows = sorted.map((n, i) => {
      const [s] = snapped([n], view.preset, this._at()), glyph = spelled ? view.glyph(s.units) : null;
      return el("tr", "", el("td", "calc-exact", this._word(n)), el("td", "", cents(centsOfUnits(n.units))),
        el("td", "", i === 0 ? "" : cents(centsOfUnits(n.units - sorted[i - 1].units))),
        el("td", "", glyph ?? "—", glyph ? ` ${signedCents(centsOfUnits(n.units - s.units), 1)}` : ""));
    });
    this.tableEl.replaceChildren(el("thead", "", head), el("tbody", "", ...rows));
    this.tableEl.hidden = rows.length === 0;
  }

  // ── the library ──

  _menus() {
    const { state, view } = this, menu = chordPresetsFor(view.preset), now = menu.find((p) => p.id === state.chord) ?? null;
    const group = now?.group ?? "";
    this.family.fill(t("calc.chords.choose"), [["", CHORD_GROUPS.filter((g) => menu.some((p) => p.group === g)).map((g) => [g, t(`chord.group.${g}`)])]], group);
    const list = menu.filter((p) => p.group === (group || "triad")), limits = [...new Set(list.map((p) => p.limit))];
    this.chord.fill(t("calc.chords.choose"), limits.map((l) => {
      const mine = list.filter((p) => p.limit === l);
      return [l === undefined ? "" : chordLimitLabel(mine[0], t), mine.map((p) => [p.id, chordPresetLabel(p, t)])];
    }), now?.id ?? "");
    this.chord.select.title = now ? chordPresetTitle(now, t) : "";
    const top = now ? maxInversion(now.id) : 0;
    this.inversion.fill(null, [["", Array.from({ length: top + 1 }, (_, i) => [String(i), t(`chord.inv${i}`)])]], String(Math.min(state.inversion, top)));
    this.inversion.select.disabled = top === 0;
  }

  /** Put a chord of the library in, each note as the library writes it. */
  _library(id, inversion) {
    const { view, state } = this;
    if (!chordPresetById(id)) return;
    state.inversion = Math.min(inversion, maxInversion(id));
    const voices = applyChordPreset(id, state.inversion, view.preset).filter((v) => v.on);
    this._set(voices.map((v) => {
      if (v.mode === "key") return String(v.step + v.oct * (view.preset.table.length || 0));
      if (v.mode === "ratio") return decimalText(mul(real(v.ratio), pow(TWO, frac(BigInt(v.oct)))));
      const [n, d] = v.ji.split("/").map(BigInt);
      return ratioText(mul(frac(n, d), pow(TWO, frac(BigInt(v.oct)))));
    }), id);
    view.listener.play(this.notes.map((n) => centsOfUnits(n.units)));
  }
}

