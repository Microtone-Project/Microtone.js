// The Chain tool (item 513): one interval stacked on itself, brought back into
// its period each time, and what comes of it — where the circle nearly closes
// and the comma left over, the equal tuning that closes it, the one that would
// keep the interval exact, the scales on the way, and how the song's tuning (or
// any other) runs the same chain. The arithmetic is src/calc/chain.js.

import { t } from "../i18n.js";
import { evaluate } from "../../calc/expr.js";
import { CalcError, centsOf, compare, fractionText, frac, invert, ratioText, sign } from "../../calc/number.js";
import { monzoText } from "../../calc/monzo.js";
import { commaOf } from "../../calc/commas.js";
import { chainNotes, chainScales, circle, inEqualTuning, linkValue } from "../../calc/chain.js";
import { degreeAt, degreeUnits, equalSteps, unitsOfCents } from "../../calc/chordfind.js";
import { equalDivisions } from "../../doc/chord.js";
import { notationOptions } from "../notationpick.js";
import { finePreset, presetForNotation, quantiseNote } from "../../../core/tuning/pitchtables.js";
import { el, button, segmented, field, errorText, cents, signedCents, chooser, labelled, listenButton, put } from "./calcparts.js";

/** Chains worth starting from: [name, generator, period]. */
const PRESETS = [
  ["pythagorean", "3/2", "2"],
  ["quarterComma", "5^(1/4)", "2"],
  ["thirdComma", "3/2 × 80:81^(1/3)", "2"],
  ["twelve", "7\\12", "2"],
  ["thirds", "5/4", "2"],
  ["minorThirds", "6/5", "2"],
  ["sevenths", "7/4", "2"],
  ["secor", "7\\72", "2"],
  ["bohlenPierce", "9/7", "3"],
];
const MOST_LINKS = 128, MOST_LENGTHS = 200;

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

export class ChainTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.gen ??= "3/2";
    state.period ??= "2";
    state.count = Math.min(MOST_LINKS, Math.max(2, Math.round(state.count) || 12));
    state.below = Math.max(0, Math.round(state.below) || 0);
    state.order ??= "pitch";
    state.tuning ??= "song";
    this.el = el("div", "calc-chain");
    this._build();
  }

  take(values) { Object.assign(this.state, values); }

  _build() {
    const { state } = this, set = (key) => (text) => { state[key] = text; this._changed(); };
    this.genEl = field(set("gen"), { title: t("calc.chain.genTitle"), cls: "wide" });
    this.periodEl = field(set("period"), { title: t("calc.chain.periodTitle") });
    this.preset = chooser((v) => {
      const [, gen, period] = PRESETS.find(([k]) => k === v) ?? ["", this._songFifth(), "2"];
      Object.assign(state, { gen, period });
      this.refresh();
    }, { name: t("calc.chain.presets") });
    const number = (key, min, max, title) => {
      const i = el("input");
      i.type = "number"; i.min = min; i.max = max; i.step = 1;
      i.title = title;
      i.addEventListener("input", () => {
        const v = Math.round(Number(i.value));
        if (i.value !== "" && v >= min && v <= max) { state[key] = v; this._changed(i); }
      });
      return i;
    };
    this.countEl = number("count", 2, MOST_LINKS, t("calc.chain.countTitle"));
    this.belowEl = number("below", 0, MOST_LINKS - 1, t("calc.chain.belowTitle"));
    this.errEl = el("div", "calc-said wrong");
    this.saysEl = el("div", "calc-says");
    this.ring = svg("svg", { viewBox: "-110 -110 220 220", class: "calc-ring", role: "img" });
    this.scalesEl = el("table", "files-table calc-table");
    this.order = segmented([["pitch", t("calc.chain.byPitch")], ["chain", t("calc.chain.byLink")]], (v) => { state.order = v; this._changed(); }, t("calc.chain.order"));
    this.tuning = chooser((v) => { state.tuning = v; this._changed(); }, { name: t("calc.chain.tuning"), title: t("calc.chain.tuningTitle") });
    this.tuningEl = el("div", "calc-says");
    this.notesEl = el("table", "files-table calc-table");
    this.listen = listenButton(this.view.listener, t("calc.chain.listen"), () => this._heard(), { apart: true }, t("calc.chain.listenTitle"));
    this.make = button(t("calc.chain.make"), () => this.view.makeNotation(this._notation()), { title: t("calc.chain.makeTitle") });
    this.answer = el("div", "calc-answer",
      this.saysEl,
      el("div", "calc-beside", this.ring, el("div", "calc-scroll", this.scalesEl)),
      el("div", "calc-line-row", this.listen, this.make),
      el("div", "calc-line-row", labelled(t("calc.chain.tuning"), this.tuning.select)),
      this.tuningEl,
      el("div", "calc-line-row", el("span", "dim", t("calc.chain.notes")), this.order.box),
      this.notesEl);
    this.el.append(
      el("div", "calc-line-row", labelled(t("calc.chain.gen"), this.genEl), labelled(t("calc.chain.presets"), this.preset.select)),
      el("div", "calc-line-row", labelled(t("calc.chain.period"), this.periodEl), labelled(t("calc.chain.count"), this.countEl), labelled(t("calc.chain.below"), this.belowEl)),
      this.errEl, this.answer);
  }

  /** The song tuning's own fifth, as it is typed. */
  _songFifth() {
    const n = equalDivisions(this.view.preset);
    return n === null ? "3/2" : `${Math.round(n * Math.log2(1.5))}\\${n}`;
  }

  refresh() {
    const { state, view } = this;
    for (const [i, key] of [[this.genEl, "gen"], [this.periodEl, "period"], [this.countEl, "count"], [this.belowEl, "below"]]) {
      if (document.activeElement !== i) i.value = state[key];
      i.mtSync?.();
    }
    const at = PRESETS.find(([, gen, period]) => gen === state.gen && period === state.period)?.[0] ?? "";
    this.preset.fill(t("calc.chain.own"), [["", PRESETS.map(([k]) => [k, t(`calc.chain.preset.${k}`)])],
      ...(equalDivisions(view.preset) === null ? [] : [["", [["song", t("calc.chain.preset.song", { tuning: view.preset.name })]]]])], at);
    this.tuning.fill(null, [["", [["song", t("calc.chain.songTuning", { tuning: view.preset.name })], ...notationOptions(view.store.doc).map((o) => [o.value, o.label])]]], state.tuning);
    if (!this.tuning.select.value) { state.tuning = "song"; this.tuning.set("song"); }
    this._work();
  }

  _changed() { this.view.save(); this._work(); }

  /** The tuning the chain is held against. */
  get other() {
    return this.state.tuning === "song" ? this.view.preset : finePreset(presetForNotation(Number(this.state.tuning), this.view.store.doc));
  }

  _work() {
    const { state } = this;
    let gen, period;
    try {
      gen = evaluate(state.gen);
      period = evaluate(state.period);
      if (sign(gen) <= 0 || sign(period) <= 0) throw new CalcError("notPositive");
      if (compare(period, frac(1n)) <= 0 || centsOf(period) < 50) throw new CalcError("badPeriod");
      if (Math.abs(centsOf(gen)) > 48000 || centsOf(period) > 48000) throw new CalcError("tooBig");
    } catch (e) {
      put(this.errEl, errorText(e));
      this.answer.hidden = true;
      return;
    }
    put(this.errEl, "");
    this.answer.hidden = false;
    this.gen = gen;
    this.period = period;
    this.size = centsOf(period);
    const below = Math.min(state.below, state.count - 1);
    this.notes = chainNotes(gen, period, state.count, -below);
    this.circle = circle(gen, period, state.count);
    this.order.set(state.order);
    this._says();
    this._drawRing();
    this._scales();
    this._tuning();
    this._list();
    this.make.disabled = !this.view.store.doc || new Set(this.notes.map((n) => Math.round(n.cents * 1000))).size < this.notes.length || this.notes.length > 128;
  }

  /** What an equal tuning of `n` steps to the period is called. */
  _named(n) {
    const word = { "2/1": "EDO", "3/1": "EDT", "3/2": "EDF" }[this.period.k === "q" ? `${this.period.n}/${this.period.d}` : ""];
    return word ? `${n}-${word}` : t("calc.chain.equal", { n });
  }

  _says() {
    const c = this.circle, { count } = c, says = [];
    if (c.gap === 0) says.push(t("calc.chain.closes", { n: count, turns: c.turns }));
    else {
      const gap = c.gap > 0 ? c.value : invert(c.value), comma = commaOf(gap), ratio = fractionText(gap, 24), monzo = monzoText(gap);
      says.push(t(c.gap > 0 ? "calc.chain.over" : "calc.chain.short", { n: count, turns: c.turns, gap: cents(Math.abs(c.gap)) })
        + (ratio || monzo || comma ? ` ${t("calc.chain.gapIs", { gap: [ratio || monzo, comma?.name].filter(Boolean).join(", ") })}` : ""));
    }
    if (c.turns !== 0) {
      says.push(t("calc.chain.closed", { tuning: this._named(count), k: c.turns, size: cents(c.tempered), error: signedCents(c.error) })
        + (c.rings > 1 ? ` ${t("calc.chain.rings", { rings: c.rings, n: count / c.rings })}` : ""));
      if (c.gap !== 0) says.push(t("calc.chain.exact", { tuning: this._named(c.exact.toFixed(5)), n: count, size: cents(c.stretched), k: c.turns }));
    }
    this.saysEl.replaceChildren(...says.map((s) => el("p", "", s)));
  }

  /** The period as a clock face, 1/1 at the top: the links as dots, the arc
   *  the chain falls short by or runs over, the other tuning's degrees outside. */
  _drawRing() {
    const at = (c, r) => { const a = (c / this.size) * 2 * Math.PI; return [r * Math.sin(a), -r * Math.cos(a)]; };
    const parts = [svg("circle", { r: 84, class: "ring" })];
    const other = this.other, table = other?.table ?? [];
    if (other?.interval && Math.abs((other.interval * 1200) / 4096 - this.size) < 0.1 && table.length <= 128) {
      for (const u of table) {
        const [x1, y1] = at((u * 1200) / 4096, 90), [x2, y2] = at((u * 1200) / 4096, 98);
        parts.push(svg("line", { x1, y1, x2, y2, class: "degree" }));
      }
    }
    const { gap } = this.circle;
    if (gap !== 0) { // from the first link to where the next would fall
      const from = this.notes[0].cents, [x1, y1] = at(from, 84), [x2, y2] = at(from + gap, 84);
      parts.push(svg("path", { d: `M ${x1} ${y1} A 84 84 0 0 ${gap > 0 ? 1 : 0} ${x2} ${y2}`, class: "gap" }));
    }
    if (this.notes.length <= 48) {
      const d = this.notes.map((n, i) => `${i ? "L" : "M"} ${at(n.cents, 84).map((v) => v.toFixed(2)).join(" ")}`).join(" ");
      parts.push(svg("path", { d, class: "links" }));
    }
    const r = this.notes.length > 60 ? 2 : 3.4;
    for (const n of this.notes) {
      const [cx, cy] = at(n.cents, 84), dot = svg("circle", { cx, cy, r: n.i === 0 ? r + 1.6 : r, class: n.i === 0 ? "note first" : "note" });
      const title = svg("title", {});
      title.textContent = `${n.i}: ${cents(n.cents)}`;
      dot.append(title);
      parts.push(dot);
    }
    const mid = svg("text", { y: 0, class: "mid" }), sub = svg("text", { y: 18, class: "sub" });
    mid.textContent = String(this.circle.count);
    sub.textContent = gap === 0 ? "" : signedCents(gap, 1);
    parts.push(mid, sub);
    this.ring.setAttribute("aria-label", t("calc.chain.ring"));
    this.ring.replaceChildren(...parts);
  }

  /** The lengths with one or two sizes of step; a press takes one. */
  _scales() {
    const key = `${this.state.gen}|${this.state.period}|${t("calc.chain.count")}`;
    if (this._scalesFor !== key) { this._scalesFor = key; this.lengths = chainScales(this.gen, this.period, MOST_LENGTHS); }
    const head = el("tr", "", ...["count", "sizes", "gap", "closedError"].map((k) => { const th = el("th", "", t(`calc.chain.col.${k}`)); th.title = t(`calc.chain.colTitle.${k}`); return th; }));
    const rows = this.lengths.filter((s) => s.count <= MOST_LINKS).map((s) => {
      const steps = s.sizes.map((x, i) => `${x.count}${s.sizes.length === 1 ? "" : i === 0 ? "L" : "s"}`).join(" ");
      const row = el("tr", s.count === this.state.count ? "on" : "",
        el("td", "", button(`${s.count}${s.nearest || s.gap === 0 ? " ★" : ""}`, () => { this.state.count = s.count; this.refresh(); this.view.save(); }, { cls: "calc-chip", title: t("calc.chain.takeLength", { n: s.count }) })),
        el("td", "", steps), el("td", "", signedCents(s.gap)), el("td", "", s.turns ? signedCents(s.error) : "—"));
      row.children[1].title = s.sizes.map((x) => cents(x.cents)).join(", ");
      return row;
    });
    this.scalesEl.replaceChildren(el("thead", "", head), el("tbody", "", ...rows));
  }

  _tuning() {
    const other = this.other, n = equalSteps(other), g = centsOf(this.gen);
    if (n === null) { this.tuningEl.replaceChildren(el("p", "", t("calc.chain.uneven", { tuning: other?.name ?? "" }))); return; }
    const x = inEqualTuning(g, n, (other.interval * 1200) / 4096);
    this.tuningEl.replaceChildren(el("p", "", t("calc.chain.inTuning", { tuning: other.name, k: x.k, error: signedCents(x.error) })
      + ` ${t(x.rings === 1 ? "calc.chain.oneRing" : "calc.chain.manyRings", { n: x.length, rings: x.rings })}`));
  }

  _list() {
    const { view, state } = this, other = this.other;
    const list = state.order === "pitch" ? [...this.notes].sort((a, b) => a.cents - b.cents) : this.notes;
    const head = el("tr", "", ...["link", "cents", "interval", "degree"].map((k) => el("th", "", t(`calc.chain.col.${k}`))));
    const rows = list.map((n) => {
      const v = linkValue(this.gen, this.period, n.i, n.periods), units = unitsOfCents(n.cents);
      const d = degreeAt(units, other), glyph = d === null ? null : view.glyph(degreeUnits(other, d), other);
      return el("tr", n.i === 0 ? "on" : "",
        el("td", "", String(n.i).replace("-", "−")), el("td", "", cents(n.cents)),
        el("td", "calc-exact", ratioText(v, 14) || monzoText(v) || "—"),
        el("td", "", glyph ?? "—", glyph ? ` ${signedCents(((units - degreeUnits(other, d)) * 1200) / 4096, 1)}` : ""));
    });
    this.notesEl.replaceChildren(el("thead", "", head), el("tbody", "", ...rows));
  }

  /** The scale from 1/1 up and its period, or the links as they come. */
  _heard() {
    const list = this.notes.slice(0, 64).map((n) => n.cents);
    return this.state.order === "chain" ? list : [...list.sort((a, b) => a - b), this.size];
  }

  /** The chain as a notation of the project's: its notes, the nearest names. */
  _notation() {
    const period = quantiseNote(unitsOfCents(this.size)), table = [...new Set(this.notes.map((n) => quantiseNote(unitsOfCents(n.cents))))].filter((u) => u < period);
    return { interval: period, table: table.sort((a, b) => a - b), name: t("calc.chain.notationName", { n: this.state.count, gen: this.state.gen }) };
  }
}
