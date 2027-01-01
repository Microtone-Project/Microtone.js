// The Chain tool (item 513): one interval stacked on itself, brought back into
// its period each time, and what comes of it — where the circle nearly closes
// and the comma left over, the equal tuning that closes it, the one that would
// keep the interval exact, the scales on the way, and how the song's tuning (or
// any other) runs the same chain. The arithmetic is src/calc/chain.js.
//
// Or two intervals stacked by turns, one up and one down as the twelve lü are
// made (item 538). The list then shows each step as it was really taken, which
// the octave may have turned round, and the string that sounds each note: the
// old method is told in lengths, a third taken away and a third added.
//
// Each interval goes up or down (item 539), so nobody has to write a step down
// as a ratio below 1/1. To the arithmetic that is the spiral run the other way,
// and the tool says which single interval, stacked upwards, is the same chain.

import { t } from "../i18n.js";
import { evaluate } from "../../calc/expr.js";
import { CalcError, centsOf, compare, div, fractionText, frac, invert, mul, ratioText, reduce, sign, sub, toNumber } from "../../calc/number.js";
import { monzoText } from "../../calc/monzo.js";
import { commaOf } from "../../calc/commas.js";
import { chainNotes, chainScales, circle, inEqualTuning, linkValue, stackedUp, turnsInEqualTuning } from "../../calc/chain.js";
import { degreeAt, degreeUnits, equalSteps, unitsOfCents } from "../../calc/chordfind.js";
import { equalDivisions } from "../../doc/chord.js";
import { notationOptions } from "../notationpick.js";
import { finePreset, presetForNotation, quantiseNote } from "../../../core/tuning/pitchtables.js";
import { el, button, segmented, field, errorText, cents, signedCents, chooser, labelled, listenButton, minus, put, svg } from "./calcparts.js";

/** Chains worth starting from: [name, generator, period], and for two intervals
 *  by turns what else there is to set. The lü are held against the notation
 *  that has their names, in the order they are made in. */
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
  ["lu", "3/2", "2", { next: "4/3", nextWay: "down", count: 12, below: 0, order: "chain", tuning: "10123" }],
  ["thirdsByTurns", "5/4", "2", { next: "6/5", nextWay: "up" }],
];
const MOST_LINKS = 128, MOST_LENGTHS = 200;
/** An interval as it would be typed. */
const typed = (v) => ratioText(v, 14) || monzoText(v, { ascii: true }) || `${centsOf(v).toFixed(6)}c`;
/** A long ratio for a narrow column: it may break after its stroke alone. */
const broken = (text) => text.split(/(?<=\/)/).flatMap((part, i) => (i ? [el("wbr"), part] : [part]));

export class ChainTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.gen ??= "3/2";
    state.period ??= "2";
    state.stack = state.stack === "two" ? "two" : "one";
    state.next ??= "";
    for (const way of ["genWay", "nextWay"]) state[way] = state[way] === "down" ? "down" : "up";
    state.string ??= "81";
    state.count = Math.min(MOST_LINKS, Math.max(2, Math.round(state.count) || 12));
    state.below = Math.max(0, Math.round(state.below) || 0);
    state.order ??= "pitch";
    state.tuning ??= "song";
    this.el = el("div", "calc-chain");
    this._build();
  }

  /** (What another tool hands over is one interval, and goes up.) */
  take(values) { Object.assign(this.state, { stack: "one", genWay: "up" }, values); }

  get two() { return this.state.stack === "two"; }
  /** The preset the fields stand at, if any. */
  get _at() {
    const { gen, genWay, period, next, nextWay } = this.state;
    return PRESETS.find(([, g, p, more]) => g === gen && genWay === "up" && p === period && !!more === this.two && (!more || (more.next === next && more.nextWay === nextWay))) ?? null;
  }

  _build() {
    const { state } = this, set = (key) => (text) => { state[key] = text; this._changed(); };
    const ways = (key) => segmented([["up", t("calc.chain.up"), t("calc.chain.upTitle")], ["down", t("calc.chain.down"), t("calc.chain.downTitle")]], (v) => this._turn(key, v), t("calc.chain.way"));
    this.genEl = field(set("gen"), { title: t("calc.chain.genTitle"), cls: "wide", name: t("calc.chain.gen") });
    this.genWay = ways("gen");
    this.nextEl = field(set("next"), { title: t("calc.chain.nextTitle"), name: t("calc.chain.next") });
    this.nextWay = ways("next");
    this.periodEl = field(set("period"), { title: t("calc.chain.periodTitle") });
    this.stack = segmented([["one", t("calc.chain.stackOne"), t("calc.chain.stackOneTitle")], ["two", t("calc.chain.stackTwo"), t("calc.chain.stackTwoTitle")]], (v) => {
      state.stack = v;
      if (this.two && !state.next.trim()) Object.assign(state, this._wayBack());
      this.refresh();
      this.view.save();
    }, t("calc.chain.stack"));
    this.preset = chooser((v) => {
      const [, gen, period, more] = PRESETS.find(([k]) => k === v) ?? ["", this._songFifth(), "2"];
      // A tuning that came with the preset before goes with it.
      if (this._at?.[3]?.tuning === state.tuning) state.tuning = "song";
      Object.assign(state, { gen, genWay: "up", period, stack: more ? "two" : "one" }, more);
      this.refresh();
      this.view.save();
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
    this.stringEl = field(set("string"), { title: t("calc.chain.stringTitle") });
    this.stringBox = labelled(t("calc.chain.string"), this.stringEl);
    this.notesEl = el("table", "files-table calc-table");
    this.listen = listenButton(this.view.listener, t("calc.chain.listen"), () => this._heard(), { apart: true }, t("calc.chain.listenTitle"));
    this.make = button(t("calc.chain.make"), () => this.view.makeNotation(this._notation()), { title: t("calc.chain.makeTitle") });
    this.answer = el("div", "calc-answer",
      this.saysEl,
      el("div", "calc-beside", this.ring, el("div", "calc-scroll", this.scalesEl)),
      el("div", "calc-line-row", this.listen, this.make),
      el("div", "calc-line-row", labelled(t("calc.chain.tuning"), this.tuning.select)),
      this.tuningEl,
      el("div", "calc-line-row", el("span", "dim", t("calc.chain.notes")), this.order.box, this.stringBox),
      el("div", "calc-scroll-x", this.notesEl));
    this.nextBox = labelled(t("calc.chain.next"), this.nextWay.box, this.nextEl);
    this.el.append(
      el("div", "calc-line-row", labelled(t("calc.chain.stack"), this.stack.box), labelled(t("calc.chain.presets"), this.preset.select)),
      el("div", "calc-line-row", labelled(t("calc.chain.gen"), this.genWay.box, this.genEl), this.nextBox),
      el("div", "calc-line-row", labelled(t("calc.chain.period"), this.periodEl), labelled(t("calc.chain.count"), this.countEl), labelled(t("calc.chain.below"), this.belowEl)),
      this.errEl, this.answer);
  }

  /** The song tuning's own fifth, as it is typed. */
  _songFifth() {
    const n = equalDivisions(this.view.preset);
    return n === null ? "3/2" : `${Math.round(n * Math.log2(1.5))}\\${n}`;
  }

  /** The interval in a field: its `size`, the way it goes, and the `value` that
   *  is stacked. One typed below 1/1 goes down, whatever the switch was left at. */
  _read(key) {
    const v = evaluate(this.state[key]);
    if (sign(v) <= 0) throw new CalcError("notPositive");
    const under = centsOf(v) < 0, down = under || this.state[`${key}Way`] === "down", size = under ? invert(v) : v;
    return { size, down, value: down ? invert(size) : size };
  }

  /** Up or Down pressed. An interval typed below 1/1 is turned over to go up. */
  _turn(key, way) {
    const { state } = this;
    try { if (way === "up" && centsOf(evaluate(state[key])) < 0) state[key] = typed(this._read(key).size); } catch { /* the field says so */ }
    state[`${key}Way`] = way;
    this.refresh();
    this.view.save();
  }

  /** The same note reached from the other side: 4/3 down for 3/2 up, so that
   *  the two go up and down inside the octave. */
  _wayBack() {
    try {
      const { size, down } = this._read("gen"), period = evaluate(this.state.period);
      return { next: typed(div(period, reduce(size, period))), nextWay: down ? "up" : "down" };
    } catch { return { next: "4/3", nextWay: "down" }; } // the fields say what is wrong with them
  }

  refresh() {
    const { state, view } = this;
    for (const [i, key] of [[this.genEl, "gen"], [this.nextEl, "next"], [this.periodEl, "period"], [this.countEl, "count"], [this.belowEl, "below"], [this.stringEl, "string"]]) {
      if (document.activeElement !== i) i.value = state[key];
      i.mtSync?.();
    }
    const at = this._at?.[0] ?? "";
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
    const { state, two } = this;
    this.stack.set(state.stack);
    this.nextBox.hidden = this.stringBox.hidden = !two;
    this.genEl.classList.toggle("wide", !two); // the two stand one above the other, as wide as each other
    this.notesEl.classList.toggle("tight", two);
    this.genWay.set(state.genWay);
    this.nextWay.set(state.nextWay);
    let gen, next, period;
    try {
      gen = this._read("gen");
      this.genWay.set(gen.down ? "down" : "up");
      next = two ? this._read("next") : gen;
      if (two) this.nextWay.set(next.down ? "down" : "up");
      period = evaluate(state.period);
      if (sign(period) <= 0) throw new CalcError("notPositive");
      if (compare(period, frac(1n)) <= 0 || centsOf(period) < 50) throw new CalcError("badPeriod");
      if ([gen.size, next.size, period].some((v) => centsOf(v) > 48000)) throw new CalcError("tooBig");
    } catch (e) {
      put(this.errEl, errorText(e));
      this.answer.hidden = true;
      return;
    }
    put(this.errEl, "");
    this.answer.hidden = false;
    /** The intervals as they are set, and what is stacked: one, or the two that take turns. */
    this.parts = two ? [gen, next] : [gen];
    this.chain = two ? [gen.value, next.value] : gen.value;
    /** The one interval that makes these notes when it is stacked upwards. */
    this.same = stackedUp(this.chain, period);
    /** What the closing circle is told of: the interval as typed, or for two by
     *  turns the one above. Null where those two have none. */
    this.unit = two ? this.same : gen.size;
    this.period = period;
    this.size = centsOf(period);
    const below = Math.min(state.below, state.count - 1);
    this.notes = chainNotes(this.chain, period, state.count, -below);
    this.circle = circle(this.chain, period, state.count, -below);
    this.round = this.unit && circle(this.unit, period, state.count);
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

  /** A step as it is taken: ↑ 3/2, ↓ 4/3. */
  _step(v) {
    const down = centsOf(v) < 0, size = down ? invert(v) : v;
    return `${down ? "↓" : "↑"} ${ratioText(size, 14) || cents(centsOf(size))}`;
  }

  /** The step in lengths of string: a third taken away, a third added; null
   *  where it is no fraction that anybody would say. */
  _cut(v) {
    const part = sub(invert(v), frac(1n)), text = fractionText(sign(part) < 0 ? sub(frac(0n), part) : part, 8);
    return text && text !== "0" ? t(sign(part) < 0 ? "calc.chain.cutAway" : "calc.chain.cutOn", { part: text }) : null;
  }

  /** An interval by its name: a ratio, a monzo, or cents for want of either. */
  _name(v) { return ratioText(v, 14) || monzoText(v) || cents(centsOf(v)); }

  _says() {
    const c = this.circle, { count } = c, says = [], { same } = this;
    if (this.two) {
      const [a, b] = this.chain, cut = [this._cut(a), this._cut(b)];
      says.push(t("calc.chain.byTurns", { a: this._step(a), b: this._step(b) })
        + (cut.every(Boolean) ? ` ${t("calc.chain.onString", { a: cut[0], b: cut[1] })}` : ""));
    }
    if (same && (this.two || this.parts[0].down || Math.abs(centsOf(same) - centsOf(this.unit)) > 1e-6)) {
      const name = this._name(same), size = cents(centsOf(same));
      says.push(t("calc.chain.same", { gen: name === size ? size : `${name} (${size})` }));
    }
    // Over and short are told the way the chain goes, so a chain down runs over downwards.
    const down = c.turns < 0 || (c.turns === 0 && c.gap < 0), turns = Math.abs(c.turns);
    if (c.gap === 0) says.push(t(down ? "calc.chain.closesDown" : "calc.chain.closes", { n: count, turns }));
    else {
      const gap = c.gap > 0 ? c.value : invert(c.value), comma = commaOf(gap), ratio = fractionText(gap, 24), monzo = monzoText(gap);
      says.push(t(`calc.chain.${c.gap > 0 === down ? "short" : "over"}${down ? "Down" : ""}`, { n: count, turns, gap: cents(Math.abs(c.gap)) })
        + (ratio || monzo || comma ? ` ${t("calc.chain.gapIs", { gap: [ratio || monzo, comma?.name].filter(Boolean).join(", ") })}` : ""));
    }
    const r = this.round;
    if (r === null) { // two intervals that close no one equal tuning between them
      const both = mul(...this.chain);
      says.push(stackedUp(both, this.period) === null ? t("calc.chain.back")
        : t("calc.chain.pair", { both: centsOf(both) < 0 ? this._step(both) : this._name(both), size: cents(Math.abs(centsOf(both))) }));
    } else if (r.turns !== 0) {
      says.push(t(this.two ? "calc.chain.closedTwo" : "calc.chain.closed", { tuning: this._named(count), gen: this._name(this.unit), k: r.turns, size: cents(r.tempered), error: signedCents(r.error) })
        + (r.rings > 1 ? ` ${t("calc.chain.rings", { rings: r.rings, n: count / r.rings })}` : ""));
      if (r.gap !== 0) says.push(t("calc.chain.exact", { tuning: this._named(r.exact.toFixed(5)), n: count, size: cents(r.stretched), k: r.turns }));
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
    const { gen, next, period } = this.state, ways = this.parts.map((p) => p.down), closes = this.round !== null;
    const key = `${gen}|${this.two ? next : ""}|${ways}|${period}`;
    if (this._scalesFor !== key) { this._scalesFor = key; this.lengths = chainScales(this.unit ?? this.chain, this.period, MOST_LENGTHS); }
    const side = !this.two && ways[0] ? -1 : 1; // one interval down ends on the other side of its start
    const head = el("tr", "", ...["count", "sizes", "gap", ...(closes ? ["closedError"] : [])].map((k) => {
      const th = el("th", "", t(`calc.chain.col.${k}`));
      th.title = t(`calc.chain.colTitle.${k === "count" && !closes ? "countThree" : k}`);
      return th;
    }));
    const rows = this.lengths.filter((s) => s.count <= MOST_LINKS).map((s) => {
      const names = [[""], ["L", "s"], ["L", "m", "s"]][s.sizes.length - 1], steps = s.sizes.map((x, i) => `${x.count}${names[i]}`).join(" ");
      const row = el("tr", s.count === this.state.count ? "on" : "",
        el("td", "", button(`${s.count}${s.nearest || s.gap === 0 ? " ★" : ""}`, () => { this.state.count = s.count; this.refresh(); this.view.save(); }, { cls: "calc-chip", title: t("calc.chain.takeLength", { n: s.count }) })),
        el("td", "", steps), el("td", "", signedCents(side * s.gap)), closes ? el("td", "", s.turns ? signedCents(s.error) : "—") : null);
      row.children[1].title = s.sizes.map((x) => cents(x.cents)).join(", ");
      return row;
    });
    this.scalesEl.replaceChildren(el("thead", "", head), el("tbody", "", ...rows));
  }

  _tuning() {
    const other = this.other, n = equalSteps(other);
    if (n === null) { this.tuningEl.replaceChildren(el("p", "", t("calc.chain.uneven", { tuning: other?.name ?? "" }))); return; }
    const equave = (other.interval * 1200) / 4096;
    if (this.two) {
      const { moves, reaches } = turnsInEqualTuning(this.chain.map(centsOf), n, equave);
      const [a, b] = moves.map(({ k, error }, i) => (this.parts[i].down ? { k: `↓ ${Math.abs(k)}`, error: signedCents(-error) } : { k: `↑ ${k}`, error: signedCents(error) }));
      this.tuningEl.replaceChildren(el("p", "", `${t("calc.chain.inTuningTwo", { tuning: other.name, k: a.k, error: a.error, k2: b.k, error2: b.error })} ${t("calc.chain.reaches", { n: reaches, all: n })}`));
      return;
    }
    const x = inEqualTuning(centsOf(this.unit), n, equave);
    this.tuningEl.replaceChildren(el("p", "", t("calc.chain.inTuning", { tuning: other.name, k: x.k, error: signedCents(x.error) })
      + ` ${t(x.rings === 1 ? "calc.chain.oneRing" : "calc.chain.manyRings", { n: x.length, rings: x.rings })}`));
  }

  /** The string 1/1 sounds on, or null (the field says so). */
  _string() {
    try {
      const v = evaluate(this.state.string);
      if (sign(v) <= 0) throw new CalcError("notPositive");
      this.stringEl.classList.remove("wrong");
      this.stringEl.title = t("calc.chain.stringTitle");
      return v;
    } catch (e) {
      this.stringEl.classList.add("wrong");
      this.stringEl.title = errorText(e);
      return null;
    }
  }

  _list() {
    const { view, state, two } = this, other = this.other, string = two ? this._string() : null;
    const value = (n) => linkValue(this.chain, this.period, n.i, n.periods);
    const length = (v) => { const l = div(string, v), whole = fractionText(l, 14); return whole && !whole.includes("/") ? whole : toNumber(l).toFixed(3); };
    const list = state.order === "pitch" ? [...this.notes].sort((a, b) => a.cents - b.cents) : this.notes;
    const head = el("tr", "", ...["link", ...(two ? ["step", "string"] : []), "cents", "interval", "degree"].map((k) => el("th", "", t(`calc.chain.col.${k}`))));
    const rows = list.map((n) => {
      const v = value(n), units = unitsOfCents(n.cents), before = this.notes[this.notes.indexOf(n) - 1];
      const d = degreeAt(units, other), glyph = d === null ? null : view.glyph(degreeUnits(other, d), other);
      return el("tr", n.i === 0 ? "on" : "",
        el("td", "", minus(n.i)),
        ...(two ? [el("td", "", before ? this._step(div(v, value(before))) : "—"), el("td", "", string ? length(v) : "—")] : []),
        el("td", "", two ? n.cents.toFixed(3) : cents(n.cents)),
        el("td", "calc-exact", ...broken(ratioText(v, 14) || monzoText(v) || "—")),
        el("td", "", glyph ?? "—", glyph ? ` ${signedCents(((units - degreeUnits(other, d)) * 1200) / 4096, 1)}` : ""));
    });
    this.notesEl.replaceChildren(el("thead", "", head), el("tbody", "", ...rows));
  }

  /** The scale from 1/1 up and its period, whichever way the list stands: the
   *  chain's order shows how the notes are made, and is none to hear them in. */
  _heard() { return [...this.notes.slice(0, 64).map((n) => n.cents).sort((a, b) => a - b), this.size]; }

  /** The chain as a notation of the project's: its notes, the nearest names. */
  _notation() {
    const period = quantiseNote(unitsOfCents(this.size)), table = [...new Set(this.notes.map((n) => quantiseNote(unitsOfCents(n.cents))))].filter((u) => u < period);
    const { count: n, next } = this.state, gen = !this.two && this.parts[0].down && this.same ? typed(this.same) : this.state.gen;
    return { interval: period, table: table.sort((a, b) => a - b), name: this.two ? t("calc.chain.notationNameTwo", { n, gen, next }) : t("calc.chain.notationName", { n, gen }) };
  }
}
