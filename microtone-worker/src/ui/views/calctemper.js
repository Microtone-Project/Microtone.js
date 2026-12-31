// The Temper tool (item 530): a temperament, from the commas it makes unisons
// or from the equal tunings it holds for. The two boxes say the same thing, so
// whichever was typed in last is read and the other is written from it: 81/80
// gives 12 & 19, and 12 & 19 gives 81/80 back.
//
// Under them, what it is built of: its period and generators, how many of each
// every prime is, and their sizes at the least error; and the same as a picture
// (calclattice.js), whose cells are intervals to take. Then any one interval in
// it, the commas it comes down to, and the equal tunings it holds for. The
// arithmetic is src/calc/temper.js.

import { t } from "../i18n.js";
import { centsOf, fractionText } from "../../calc/number.js";
import { basisText, inBasis, LIMITS, parseBasis } from "../../calc/monzo.js";
import { COMMAS, commaOf } from "../../calc/commas.js";
import { patentVal, valName } from "../../calc/vals.js";
import {
  chainFor, dependent, fromCommas, fromVals, madeOf, namedCommas, readInterval, readRow, readVal, rowText, splitList, tempers, torsion,
  tuningsOf, valsOf, valueOf,
} from "../../calc/temper.js";
import { LIMIT_BUTTONS } from "./calcvals.js";
import { LatticePicture } from "./calclattice.js";
import { el, button, segmented, field, errorText, cents, signedCents, chips, chooser, labelled, listenButton, minus, put } from "./calcparts.js";

const MOST_TUNINGS = 311, SHOWN_TUNINGS = 40, SHOWN_GENERATORS = 3;

export class TemperTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.basis ??= "2.3.5.7";
    state.commas ??= "81/80, 126/125";
    state.vals ??= "";
    state.from = state.from === "vals" ? "vals" : "commas"; // which of the two was typed
    state.interval ??= "5/4";
    this.el = el("div", "calc-temper");
    this._build();
  }

  take(values) { Object.assign(this.state, values); }

  _build() {
    const { state } = this;
    const basis = (text) => { state.basis = text; this._changed(); };
    const source = (key) => (text) => { state[key] = text; state.from = key; this._changed(); };
    this.limit = segmented(LIMIT_BUTTONS.map((p) => [String(p), String(p), t("calc.vals.limitTitle", { p })]), (p) => { this.basisEl.value = basisText(parseBasis(p)); basis(this.basisEl.value); }, t("calc.vals.primes"));
    this.basisEl = field(basis, { title: t("calc.vals.primesTitle"), name: t("calc.vals.primes") });
    this.commasEl = field(source("commas"), { title: t("calc.temper.commasTitle"), name: t("calc.temper.commas"), cls: "list" });
    this.valsEl = field(source("vals"), { title: t("calc.temper.valsTitle"), name: t("calc.temper.vals"), cls: "list" });
    this.intervalEl = field((text) => { state.interval = text; this._changed(); }, { title: t("calc.temper.intervalTitle"), name: t("calc.temper.interval") });
    this.add = chooser((v) => { this._commas([...splitList(state.commas), v].join(", ")); }, { name: t("calc.temper.add") });
    this.errEl = el("div", "calc-said wrong");
    this.resultEl = el("output", "calc-result");
    this.tableEl = el("table", "files-table calc-table calc-braket");
    this.saysEl = el("div", "calc-says");
    this.picture = new LatticePicture((row) => this._heard(row));
    this.upBox = el("span");
    this.pictureRow = el("div", "calc-line-row", labelled(t("calc.temper.up"), this.upBox));
    this.pictureSays = el("p", "dim");
    this.toChain = button(t("calc.toChain"), () => this.view.open("chain", this._chain()), { title: t("calc.temper.toChainTitle") });
    this.chainRow = el("div", "calc-line-row", this.toChain);
    this.just = listenButton(this.view.listener, t("calc.vals.just"), () => [0, centsOf(this.interval.value)], {}, t("calc.vals.justTitle"));
    this.tempered = listenButton(this.view.listener, t("calc.vals.tempered"), () => [0, this.sounding], {}, t("calc.temper.temperedTitle"));
    this.wrongEl = el("div", "calc-said wrong");
    this.intervalSays = el("div", "calc-says");
    this.commaChips = el("div", "calc-chips");
    this.namedHead = el("p", "dim", t("calc.temper.named"));
    this.namedChips = el("div", "calc-chips");
    this.simplestHead = el("p", "dim");
    this.tuningsHead = el("p", "dim");
    this.tuningChips = el("div", "calc-chips");
    this.answer = el("div", "calc-answer",
      this.resultEl, el("div", "calc-scroll-x", this.tableEl),
      this.pictureRow, this.picture.el,
      el("div", "calc-line-row", labelled(t("calc.temper.interval"), this.intervalEl), this.just, this.tempered),
      this.wrongEl, this.intervalSays, this.pictureSays,
      this.saysEl, this.chainRow,
      this.simplestHead, this.commaChips, this.namedHead, this.namedChips, this.tuningsHead, this.tuningChips);
    this.el.append(
      el("div", "calc-line-row", labelled(t("calc.vals.primes"), this.basisEl), this.limit.box),
      el("div", "calc-line-row", labelled(t("calc.temper.commas"), this.commasEl), this.add.select),
      el("div", "calc-line-row", labelled(t("calc.temper.vals"), this.valsEl)),
      this.errEl, this.answer);
  }

  refresh() {
    for (const [i, key] of [[this.basisEl, "basis"], [this.commasEl, "commas"], [this.valsEl, "vals"], [this.intervalEl, "interval"]]) {
      if (document.activeElement !== i) i.value = this.state[key];
    }
    this._menuFor = "";
    this._work();
  }

  _changed() { this.view.save(); this._work(); }
  _commas(text) {
    Object.assign(this.state, { commas: text, from: "commas" });
    this.commasEl.value = text;
    this._changed();
  }
  _interval(text) {
    this.state.interval = this.intervalEl.value = text;
    this._changed();
  }

  _work() {
    const { state } = this;
    this.temperament = null;
    let wrong = null;
    for (const box of [this.commasEl, this.valsEl]) box.classList.remove("wrong");
    const read = (box, fn) => { try { box.classList.remove("wrong"); return fn(); } catch (e) { box.classList.add("wrong"); wrong ??= e; return null; } };
    this.basis = read(this.basisEl, () => parseBasis(state.basis));
    this.typed = null; // the commas as they were typed
    this.outside = [];
    if (this.basis) {
      this._menu();
      this.temperament = state.from === "vals"
        ? read(this.valsEl, () => fromVals(splitList(state.vals).map((x) => readVal(x, this.basis)), this.basis))
        : read(this.commasEl, () => { this.typed = this._readCommas(); return fromCommas(this.typed.map((c) => c.row), this.basis); });
    }
    put(this.errEl, wrong ? errorText(wrong) : "");
    this.limit.set(this.basis ? String(LIMITS.find((p) => basisText(parseBasis(String(p))) === basisText(this.basis)) ?? "") : "");
    this.answer.hidden = !this.temperament;
    if (!this.temperament) return;
    this.tunings = tuningsOf(this.temperament, MOST_TUNINGS);
    this._other();
    this._table();
    this._picture();
    this._says();
    this._lists();
    this._one();
  }

  /** The commas typed. One that needs other primes waits for them. */
  _readCommas() {
    return splitList(this.state.commas).flatMap((text) => {
      try { return [readRow(text, this.basis)]; } catch (e) {
        if (e.code !== "notInBasis") throw e;
        this.outside.push(text);
        return [];
      }
    });
  }

  /** The box that was not typed in, from the one that was. */
  _other() {
    const { state, basis, temperament } = this;
    const [key, box, text] = state.from === "vals"
      ? ["commas", this.commasEl, temperament.commas.map((r) => rowText(r, basis)).join(", ")]
      : ["vals", this.valsEl, valsOf(temperament, this.tunings).join(" & ")];
    if (state[key] === text && box.value === text) return;
    state[key] = text;
    if (document.activeElement !== box) box.value = text;
    this.view.save();
  }

  _menu() {
    const key = basisText(this.basis);
    if (this._menuFor === key) return;
    this._menuFor = key;
    const mine = COMMAS.filter((c) => inBasis(c.value, this.basis)?.every(([, d]) => d === 1n));
    this.add.fill(t("calc.temper.add"), [...new Set(mine.map((c) => c.limit))].map((p) => [t("calc.vals.limit", { p }), mine.filter((c) => c.limit === p).map((c) => [c.text, `${c.text} · ${c.name}`])]));
  }

  // ── what it is ──

  /** A generator's name: the simplest ratio it stands for, with the sign for
   *  "tempered". */
  _name(i) { return `~${rowText(this.temperament.generators[i].row, this.basis, "⟩")}`; }
  get _octave() { return this.basis[0].text === "2" ? t("calc.vals.octaves") : this.basis[0].text; }

  _table() {
    const { basis, temperament } = this, { mapping, generators, primes } = temperament;
    const row = (name, list, cls = "", title = "") => { const th = el("th", "", name); th.title = title; return el("tr", cls, th, ...list.map((c) => el("td", "", c))); };
    this.tableEl.replaceChildren(el("tbody", "",
      row("", basis.map((b) => b.text), "head"),
      ...mapping.map((r, i) => row(this._name(i), r.map(minus), "", t(i === 0 ? "calc.temper.periodRow" : "calc.temper.generatorRow", { size: cents(generators[i].cents) }))),
      row(t("calc.temper.size"), primes.map((p) => p.cents.toFixed(2)), "sum", t("calc.temper.sizeTitle")),
      row(t("calc.vals.error"), primes.map((p) => signedCents(p.error, 2)), "", t("calc.vals.errorTitle"))));
  }

  /** Two of its numbers as a plane: the second goes across, and any one after it
   *  up. */
  _picture() {
    const { basis, temperament, state } = this, others = basis.slice(2), octave = this._octave;
    const up = others.length === 0 ? null : 2 + Math.max(0, others.findIndex((b) => b.text === state.up));
    this.pictureRow.hidden = others.length < 2;
    const key = basisText(basis);
    if (this._upFor !== key) {
      this._upFor = key;
      this.ups = segmented(others.map((b) => [b.text, b.text, t("calc.temper.upTitle", { across: basis[1].text, up: b.text })]), (v) => { state.up = v; this._changed(); }, t("calc.temper.up"));
      this.upBox.replaceChildren(this.ups.box);
    }
    this.ups.set(up === null ? "" : basis[up].text);
    this.picture.show(temperament, 1, up);
    const { cells, commas, closes } = this.picture.plane, past = commas.filter((c) => !c.inside).map((c) => c.text);
    put(this.pictureSays, [
      up === null ? t("calc.temper.axis", { octave, across: basis[1].text }) : t("calc.temper.axes", { octave, across: basis[1].text, up: basis[up].text }),
      commas.length === 0 ? t("calc.temper.allSolid") : cells.some((c) => !c.own) ? t("calc.temper.solid") : "",
      past.length < commas.length ? t("calc.temper.arrows") : "",
      past.length ? t("calc.temper.past", { list: past.join(", ") }) : "",
      closes ? t("calc.temper.closes", { n: closes }) : "",
    ].filter(Boolean).join(" "));
  }

  /** A cell of the picture: look at the interval, and hear it as it is here. */
  _heard(row) {
    this._interval(rowText(row, this.basis));
    if (!this.tempered.disabled) this.view.listener.play([0, this.sounding], { from: this.tempered });
  }

  _says() {
    const { basis, temperament, typed, outside } = this, { rank, periods, generators, error, equave } = temperament, octave = this._octave;
    const sizes = generators.slice(1, 1 + SHOWN_GENERATORS).map((g, i) => `${this._name(i + 1)} = ${cents(g.cents)}`);
    put(this.resultEl, rank === 1 ? `${periods}\u2009×\u2009${cents(generators[0].cents)}` : sizes.join(", ") + (rank - 1 > SHOWN_GENERATORS ? " …" : ""));
    const says = [];
    if (rank === basis.length) says.push(t("calc.temper.justIntonation", { rank }));
    else if (rank === 1) says.push(t("calc.temper.rank1", { n: periods, octave }));
    else says.push(t(rank === 2 ? "calc.temper.rank2" : "calc.temper.rankMore", { rank, n: rank - 1, period: periods === 1 ? octave : t("calc.temper.part", { octave, n: periods }), size: cents(generators[0].cents), gen: this._name(1) }));
    if (rank < basis.length) says.push(t("calc.temper.quality", { error: cents(error), what: octave, equave: cents(equave) }));
    const chain = chainFor(temperament);
    if (chain) says.push(t(periods === 1 ? "calc.temper.chain" : "calc.temper.chains", { n: chain, k: chain / periods, chains: periods, basis: basis.slice(1).map((b) => b.text).join(", ") }));
    if (typed) {
      const name = (i) => typed[i].text;
      for (const { at, parts } of dependent(typed)) says.push(parts.length ? t("calc.temper.dependent", { what: name(at), made: this._product(parts.map(([i, n, d]) => [name(i), n, d])) }) : t("calc.temper.noComma", { what: name(at) }));
      if (torsion(typed.map((c) => c.row)) > 1) says.push(t("calc.temper.torsion"));
    }
    if (outside.length) says.push(t("calc.temper.outside", { list: outside.join(", "), basis: basisText(basis) }));
    this.saysEl.replaceChildren(...says.map((s) => el("p", "", s)));
    this.chainRow.hidden = rank !== 2;
  }

  /** "81/80 × (126/125)^−2" */
  _product(parts) {
    return parts.map(([text, n, d = 1n]) => (n === 1n && d === 1n ? text : `(${text.replace(">", "⟩")})^${d === 1n ? minus(n) : `(${minus(n)}/${d})`}`)).join(" × ") || "1/1";
  }

  /** The generator and its period as the Chain tool takes them. */
  _chain() {
    const { generators, periods } = this.temperament, first = this.basis[0].text;
    return { gen: `${generators[1].cents.toFixed(6)}c`, period: periods === 1 ? first : `${/^\d+$/.test(first) ? first : `(${first})`}^(1/${periods})` };
  }

  // ── one interval in it ──

  _one() {
    const { basis, temperament, state } = this;
    let one = null, wrong = "";
    try { one = readInterval(state.interval, basis); } catch (e) { wrong = errorText(e); }
    this.interval = one;
    this.intervalEl.classList.toggle("wrong", !one);
    put(this.wrongEl, wrong);
    this.intervalSays.hidden = !one;
    this.picture.light(one?.monzo.every(([, d]) => d === 1n) ? one.monzo.map(([n]) => n) : null);
    for (const b of [this.just, this.tempered]) b.disabled = !one || Math.abs(centsOf(one.value)) > 6000;
    if (!one) return;
    const { counts, cents: sounding, out } = tempers(temperament, one.monzo), size = centsOf(one.value), what = fractionText(one.value, 24) || state.interval;
    this.sounding = sounding;
    const says = [];
    if (size === 0) says.push(t("calc.temper.unison"));
    else if (out) {
      const whole = one.monzo.every(([, d]) => d === 1n), made = whole ? madeOf(one.monzo.map(([n]) => n), temperament.commas) : null;
      const names = temperament.commas.map((r) => rowText(r, basis, "⟩")), parts = made?.map((n, i) => [names[i], n]).filter(([, n]) => n !== 0n) ?? [];
      const known = commaOf(one.value)?.name, itself = parts.length === 1 && (parts[0][1] === 1n || parts[0][1] === -1n);
      says.push(t("calc.temper.out", { what: known ? `${what} (${known})` : what, size: signedCents(size) }));
      if (parts.length && !itself) says.push(t("calc.temper.made", { made: this._product(parts) }));
    } else {
      const sum = temperament.rank === 1 ? t("calc.temper.steps", { n: minus(fractionText(counts[0])) }) : this._sum(counts);
      says.push(t("calc.temper.kept", { what, sum, tempered: cents(sounding), just: cents(size), error: signedCents(sounding - size) }));
    }
    this.intervalSays.replaceChildren(...says.map((s) => el("p", "", s)));
  }

  /** "4 × ~3/2 − 2 × ~2": so many of each generator, the period last. */
  _sum(counts) {
    return [...counts.keys()].reverse().filter((i) => counts[i].n !== 0n).map((i, k) => {
      const down = counts[i].n < 0n, n = fractionText(counts[i]).replace(/^[-−]/, "");
      return `${down ? "−" : k ? "+" : ""}${k ? " " : ""}${n} × ${this._name(i)}`;
    }).join(" ");
  }

  // ── its commas and tunings ──

  _lists() {
    const { basis, temperament, tunings } = this, { commas } = temperament;
    const values = commas.map((r) => valueOf(r, basis)), known = values.map((v) => commaOf(v));
    put(this.simplestHead, t(commas.length ? "calc.temper.simplest" : "calc.temper.none"));
    this.commaChips.replaceChildren(...chips(commas.map((r, i) => ({ label: rowText(r, basis, "⟩"), title: [known[i]?.name, cents(centsOf(values[i]))].filter(Boolean).join(" · "), value: rowText(r, basis) })), (x) => this._interval(x)));
    const others = namedCommas(temperament).filter((c) => !known.includes(c));
    this.namedHead.hidden = this.namedChips.hidden = others.length === 0;
    this.namedChips.replaceChildren(...chips(others.map((c) => ({ label: c.text.replace(">", "⟩"), title: `${c.name} · ${cents(c.cents)}`, value: c.text })), (x) => this._interval(x)));
    const all = commas.length === 0; // every tuning is one of just intonation's
    this.tuningsHead.hidden = this.tuningChips.hidden = all;
    if (all) return;
    put(this.tuningsHead, t(tunings.length ? "calc.temper.tunings" : "calc.temper.noTunings", { most: MOST_TUNINGS }));
    const name = (n) => valName(patentVal(n, basis), basis) ?? String(n), shown = tunings.slice(0, SHOWN_TUNINGS);
    this.tuningChips.replaceChildren(...chips(shown.map((n) => ({ label: name(n), value: name(n), title: t("calc.temper.toVals") })), (val) => this.view.open("vals", { basis: this.state.basis, val })),
      ...(tunings.length > shown.length ? [el("span", "dim", t("calc.vals.more", { n: tunings.length - shown.length }))] : []));
  }
}
