// The Compare tool (item 530): a handful of intervals held against each other.
// How much there is to each as a ratio, how far each lies from one of them —
// in pitch, and among the primes, which are two different things — what other
// ratios stand close by, and which equal tunings suit the whole set. The
// arithmetic is src/calc/measure.js.

import { t } from "../i18n.js";
import { evaluate } from "../../calc/expr.js";
import { CalcError, centsOf, fractionText, sign } from "../../calc/number.js";
import { commaOf } from "../../calc/commas.js";
import { splitList } from "../../calc/temper.js";
import { between, measure, nearestPair, neighbours, suitable } from "../../calc/measure.js";
import { el, button, field, errorText, cents, signedCents, chips, labelled, listenButton, minus, put } from "./calcparts.js";

const MOST_TUNINGS = 311, WITHIN = 35;
const number = (x, digits = 2) => (x === null || x === undefined ? "—" : minus(x.toFixed(digits).replace(/^-(0\.?0*)$/, "$1")));

export class CompareTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.text ??= "5/4, 81/64, 6/5, 3/2";
    state.at = Math.max(0, Math.round(state.at) || 0); // the one the others are held against
    this.el = el("div", "calc-compare");
    this._build();
  }

  take(values) { Object.assign(this.state, values); }

  _build() {
    this.input = field((text) => { this.state.text = text; this._changed(); }, { title: t("calc.compare.intervalsTitle"), name: t("calc.compare.intervals"), cls: "list" });
    this.errEl = el("div", "calc-said wrong");
    this.eachEl = el("table", "files-table calc-table");
    this.fromHead = el("p", "dim");
    this.fromEl = el("table", "files-table calc-table");
    this.saysEl = el("div", "calc-says");
    this.nearHead = el("p", "dim");
    this.nearEl = el("div", "calc-chips");
    this.tuningsHead = el("p", "dim", t("calc.compare.tunings"));
    this.tuningsEl = el("table", "files-table calc-table");
    this.listen = listenButton(this.view.listener, t("calc.listen"), () => this.items.map((x) => x.cents), { apart: true }, t("calc.compare.listenTitle"));
    this.answer = el("div", "calc-answer",
      el("div", "calc-scroll-x", this.eachEl),
      el("div", "calc-line-row", this.listen),
      this.fromHead, el("div", "calc-scroll-x", this.fromEl), this.saysEl,
      this.nearHead, this.nearEl,
      this.tuningsHead, el("div", "calc-scroll-x", this.tuningsEl));
    this.el.append(el("div", "calc-line-row", labelled(t("calc.compare.intervals"), this.input)), this.errEl, this.answer);
  }

  refresh() {
    if (document.activeElement !== this.input) this.input.value = this.state.text;
    this._work();
  }
  _changed() { this.view.save(); this._work(); }

  _work() {
    try {
      this.items = splitList(this.state.text).map((text) => {
        const value = evaluate(text);
        if (sign(value) <= 0) throw new CalcError("notPositive");
        return { text, value, cents: centsOf(value), name: fractionText(value, 24) || text };
      });
      if (this.items.length === 0) throw new CalcError("empty");
      put(this.errEl, "");
    } catch (e) {
      put(this.errEl, errorText(e));
      this.input.classList.add("wrong");
      this.answer.hidden = true;
      return;
    }
    this.input.classList.remove("wrong");
    this.answer.hidden = false;
    this.listen.disabled = this.items.some((x) => Math.abs(x.cents) > 6000);
    this._each();
    this._from();
    this._near();
    this._tunings();
  }

  get at() { return Math.min(this.state.at, this.items.length - 1); }

  /** A table: [[heading, what it is], …] over rows of cells. */
  _fill(table, heads, rows) {
    table.replaceChildren(
      el("thead", "", el("tr", "", ...heads.map(([key]) => { const th = el("th", "", t(`calc.compare.col.${key}`)); th.title = t(`calc.compare.colTitle.${key}`); return th; }))),
      el("tbody", "", ...rows.map(({ cells, on }) => el("tr", on ? "on" : "", ...cells.map((c) => el("td", "", c))))));
  }

  _each() {
    this._fill(this.eachEl, [["interval"], ["cents"], ["limit"], ["factors"], ["height"], ["length"]], this.items.map((x, i) => {
      const m = measure(x.value);
      return { on: i === this.at, cells: [
        button(x.name, () => { this.state.at = i; this._changed(); }, { title: t("calc.compare.take"), cls: "calc-chip" }),
        minus(x.cents.toFixed(3)), number(m?.limit, 0), number(m?.factors, 0), number(m?.height), number(m?.length)] };
    }));
  }

  _from() {
    const { items, at } = this, from = items[at], others = items.filter((_, i) => i !== at);
    this.fromHead.hidden = this.fromEl.hidden = others.length === 0;
    put(this.fromHead, t("calc.compare.from", { what: from.name }));
    this._fill(this.fromEl, [["to"], ["between"], ["apart"], ["far"], ["straight"], ["cosine"]], others.map((x) => {
      const b = between(from.value, x.value), ratio = el("span", "", fractionText(b.value, 14) || "—"), known = commaOf(b.value);
      if (known) ratio.title = known.name;
      return { cells: [x.name, ratio, signedCents(b.cents), number(b.height), number(b.length), number(b.cosine, 3)] };
    }));
    // The two distances seldom agree: say which pair is nearest by each.
    const values = items.map((x) => x.value), says = [];
    const pair = (key, p) => {
      const what = [fractionText(p.value, 14), commaOf(p.value)?.name].filter(Boolean).join(", ");
      says.push(t(`calc.compare.${key}`, { a: items[p.a].name, b: items[p.b].name, what: what && ` (${what})`, cents: cents(Math.abs(p.cents)), height: number(p.height) }));
    };
    const pitch = items.length > 2 ? nearestPair(values, (x) => Math.abs(x.cents)) : null, primes = items.length > 2 ? nearestPair(values, (x) => x.height ?? Infinity) : null;
    if (pitch) pair("nearPitch", pitch);
    if (primes) pair("nearPrimes", primes);
    this.saysEl.hidden = says.length === 0;
    this.saysEl.replaceChildren(...says.map((s) => el("p", "", s)));
  }

  /** Other ratios close to the one the rest are held against. */
  _near() {
    const from = this.items[this.at], limit = Math.max(7, Math.min(23, measure(from.value)?.limit ?? 7)), here = new Set(this.items.map((x) => x.name));
    const list = Math.abs(from.cents) > 3600 ? [] : neighbours(from.cents, { within: WITHIN, limit }).filter((f) => !here.has(`${f.n}/${f.d}`));
    this.nearHead.hidden = this.nearEl.hidden = list.length === 0;
    put(this.nearHead, t("calc.compare.near", { what: from.name, within: WITHIN, limit }));
    this.nearEl.replaceChildren(...chips(list.map((f) => ({ label: `${f.n}/${f.d}`, title: signedCents(f.cents), value: `${f.n}/${f.d}` })), (x) => {
      this.state.text = this.input.value = [...this.items.map((i) => i.text), x].join(", ");
      this._changed();
    }));
  }

  _tunings() {
    const { items } = this, list = suitable(items.map((x) => x.value), MOST_TUNINGS), several = items.length > 1;
    this.tuningsHead.hidden = this.tuningsEl.hidden = list.length === 0;
    this._fill(this.tuningsEl, [["steps"], ["error"], ...(several ? [["worst"], ["adds"]] : [])], list.map((x) => ({ cells: [
      button(String(x.n), () => this.view.open("vals", { val: String(x.n) }), { title: t("calc.temper.toVals"), cls: "calc-chip" }),
      cents(x.error), ...(several ? [`${items[x.at].name} ${signedCents(x.worst)}`, x.adds ? "✓" : "—"] : [])] })));
  }
}
