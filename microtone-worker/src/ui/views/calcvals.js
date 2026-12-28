// The Vals tool (item 513): how an equal tuning counts just intervals. A val
// over a monzo, number for number, and the steps they come to: ⟨12 19 28|-4 4
// -1⟩ is 0, so 12 equal steps temper the syntonic comma out. Under them, what
// else the val tempers out, and which other tunings temper the same interval.
//
// Vals and monzos are typed in any of the spellings src/calc/vals.js and
// src/calc/expr.js read, taken from the lists — the vals of a number of steps
// are worked out for the primes in use, not kept — or set number by number.

import { t } from "../i18n.js";
import { evaluate } from "../../calc/expr.js";
import { CalcError, centsOf, frac, fractionText, sign } from "../../calc/number.js";
import { basisText, inBasis, LIMITS, monzoValue, parseBasis, parseExponents } from "../../calc/monzo.js";
import { COMMAS, commaOf } from "../../calc/commas.js";
import {
  consistency, nextVal, parseVal, patentRange, patentVal, patentVals, stepCents, steps, temperedCommas, temperingTunings, valErrors,
  valName, valQuality, valText,
} from "../../calc/vals.js";
import { equalDivisions } from "../../doc/chord.js";
import { el, button, segmented, field, errorText, cents, signedCents, chips, chooser, labelled, listenButton, put } from "./calcparts.js";

/** Equal tunings worth a look, beside the song's. */
const TUNINGS = [5, 7, 10, 12, 15, 17, 19, 22, 24, 26, 27, 29, 31, 34, 36, 41, 43, 46, 50, 53, 58, 72, 80, 94, 99, 118, 130, 152, 171, 224, 270, 311];
const LIMIT_BUTTONS = [5, 7, 11, 13];
const MOST_TUNINGS = 311;
const minus = (n) => String(n).replace("-", "−");

export class ValsTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.basis ??= "2.3.5.7";
    state.val ??= "12";
    state.monzo ??= "81/80";
    this.el = el("div", "calc-vals");
    this._build();
  }

  take(values) { Object.assign(this.state, values); }

  _build() {
    const { state } = this, set = (key) => (text) => { state[key] = text; this._changed(); };
    this.limit = segmented(LIMIT_BUTTONS.map((p) => [String(p), String(p), t("calc.vals.limitTitle", { p })]), (p) => { state.basis = basisText(parseBasis(p)); this._keepVal(); this.refresh(); this.view.save(); }, t("calc.vals.primes"));
    this.basisEl = field((text) => { state.basis = text; this._keepVal(); this._changed(); }, { title: t("calc.vals.primesTitle"), name: t("calc.vals.primes") });
    this.valEl = field(set("val"), { title: t("calc.vals.valTitle"), name: t("calc.vals.val"), bump: (d) => this._step(d) });
    this.monzoEl = field(set("monzo"), { title: t("calc.vals.monzoTitle"), name: t("calc.vals.monzo") });
    this.valPick = chooser((v) => this._take("val", v), { name: t("calc.vals.valPresets") });
    this.commaPick = chooser((v) => this._take("monzo", v), { name: t("calc.vals.commas") });
    this.prev = button("−", () => this._step(-1), { title: t("calc.vals.prev") });
    this.next = button("+", () => this._step(1), { title: t("calc.vals.next") });
    this.errEl = el("div", "calc-said wrong");
    this.tableEl = el("table", "files-table calc-table calc-braket");
    this.resultEl = el("output", "calc-result");
    this.saysEl = el("div", "calc-says");
    this.just = listenButton(this.view.listener, t("calc.vals.just"), () => [0, centsOf(this.interval)], {}, t("calc.vals.justTitle"));
    this.tempered = listenButton(this.view.listener, t("calc.vals.tempered"), () => [0, this.sounding], {}, t("calc.vals.temperedTitle"));
    this.commasEl = el("div", "calc-chips");
    this.tuningsEl = el("div", "calc-chips");
    this.commasHead = el("p", "dim");
    this.tuningsHead = el("p", "dim");
    this.answer = el("div", "calc-answer",
      el("div", "calc-scroll-x", this.tableEl), this.resultEl, this.saysEl,
      el("div", "calc-line-row", this.just, this.tempered),
      this.commasHead, this.commasEl, this.tuningsHead, this.tuningsEl);
    this.el.append(
      el("div", "calc-line-row", labelled(t("calc.vals.primes"), this.basisEl), this.limit.box),
      el("div", "calc-line-row", labelled(t("calc.vals.val"), this.valEl), el("span", "mst-seg", this.prev, this.next), this.valPick.select),
      el("div", "calc-line-row", labelled(t("calc.vals.monzo"), this.monzoEl), this.commaPick.select),
      this.errEl, this.answer);
  }

  refresh() {
    for (const [i, key] of [[this.basisEl, "basis"], [this.valEl, "val"], [this.monzoEl, "monzo"]]) {
      if (document.activeElement !== i) i.value = this.state[key];
    }
    this._listsFor = "";
    this._work();
  }

  _changed() { this.view.save(); this._work(); }
  _take(key, text) {
    this.state[key] = text;
    this[`${key}El`].value = text;
    this._changed();
  }

  /** The primes changed: a val written for others keeps its number of steps. */
  _keepVal() {
    try { parseVal(this.state.val, parseBasis(this.state.basis)); } catch (e) {
      const n = /\d+/.exec(this.state.val)?.[0];
      if (!["notInBasis", "valLong"].includes(e.code) || !n) return;
      this.state.val = this.valEl.value = n;
    }
  }

  /** The generalised patent val before or after this one. */
  _step(dir) {
    if (!this.val) return;
    this._takeVal(nextVal(this.val, this.basis, dir));
  }
  _takeVal(val) { this._take("val", valName(val, this.basis) ?? valText(val, { ascii: true })); }

  _work() {
    const { state } = this;
    this.val = null;
    let wrong = null;
    const read = (box, fn) => { try { box.classList.remove("wrong"); return fn(); } catch (e) { box.classList.add("wrong"); wrong ??= e; return null; } };
    this.basis = read(this.basisEl, () => parseBasis(state.basis));
    if (this.basis) {
      this.val = read(this.valEl, () => {
        const v = parseVal(state.val, this.basis).val;
        if (!(v[0] > 0)) throw new CalcError("badSteps");
        return v;
      });
      this.monzo = read(this.monzoEl, () => {
        // Bare exponents are over these very numbers, whatever they are.
        const m = /^\s*\[?([^[\]<⟨>⟩|]*)[>⟩]\s*$/.exec(state.monzo);
        const v = m ? monzoValue(parseExponents(m[1]), this.basis.map((b) => b.value)) : evaluate(state.monzo);
        if (sign(v) <= 0) throw new CalcError("notPositive");
        const list = inBasis(v, this.basis);
        if (!list) throw new CalcError("notInBasis", { what: fractionText(v, 40) || state.monzo, basis: basisText(this.basis) });
        this.interval = v;
        return list;
      });
    }
    put(this.errEl, wrong ? errorText(wrong) : "");
    this.limit.set(this.basis ? String(LIMITS.find((p) => basisText(parseBasis(String(p))) === basisText(this.basis)) ?? "") : "");
    this.answer.hidden = !this.val || !this.monzo;
    if (this.basis && this.val) this._lists();
    if (this.answer.hidden) return;
    this._table();
    this._says();
    this._related();
  }

  /** The vals and commas on offer, for these primes and this many steps. */
  _lists() {
    const { basis, val } = this, n = val[0], key = `${basisText(basis)}|${n}`;
    const own = patentVals(n, basis), here = own.find((x) => String(x.val) === String(val));
    if (this._listsFor !== key) {
      this._listsFor = key;
      const song = equalDivisions(this.view.preset), octave = basis[0].text === "2";
      this.valPick.fill(t("calc.vals.valPresets"), [
        ...(song && octave ? [["", [[String(song), t("calc.vals.songTuning", { n: song })]]]] : []),
        [t("calc.vals.valsOf", { n }), own.map(({ val: v }) => { const name = valName(v, basis); return [name ?? valText(v, { ascii: true }), [name, valText(v), `±${valQuality(v, basis).error.toFixed(2)} ¢`].filter(Boolean).join(" · ")]; })],
        [t("calc.vals.patent"), TUNINGS.map((k) => { const v = patentVal(k, basis); return [valName(v, basis) ?? String(k), `${octave ? k : valName(v, basis) ?? k} · ±${valQuality(v, basis).error.toFixed(2)} ¢`]; })],
      ]);
      const mine = COMMAS.filter((c) => inBasis(c.value, basis));
      this.commaPick.fill(t("calc.vals.commas"), [...new Set(mine.map((c) => c.limit))].map((p) => [t("calc.vals.limit", { p }), mine.filter((c) => c.limit === p).map((c) => [c.text, `${c.text} · ${c.name}`])]));
    }
    this.valPick.set(here ? valName(val, basis) ?? valText(val, { ascii: true }) : "");
    const at = this.interval ? commaOf(this.interval) : null;
    this.commaPick.set(at?.text ?? "");
  }

  /** The two rows of numbers, their products, and how well the val does. */
  _table() {
    const { basis, val, monzo } = this, errors = valErrors(val, basis);
    const row = (name, cells, cls = "", title = "") => { const th = el("th", "", name); th.title = title; return el("tr", cls, th, ...cells.map((c) => el("td", "", c))); };
    const cell = (value, change, label) => {
      const bump = (d) => { change(Number(i.value.replace("−", "-")) + d); };
      const i = field((text) => { const v = /^[+−-]?\d{1,5}$/.test(text.trim()) ? Number(text.replace("−", "-")) : NaN; if (Number.isInteger(v)) change(v, true); }, { bump, name: label, cls: "calc-cell" });
      i.value = minus(value);
      return i;
    };
    const products = monzo.map(([a, b], i) => frac(a * BigInt(val[i]), b));
    const vals = val.map((v, i) => cell(v, (x) => { const w = val.slice(); w[i] = x; if (w[0] > 0) this._takeVal(w); }, `${t("calc.vals.val")} ${basis[i].text}`));
    const monzos = monzo.map(([a, b], i) => (b === 1n ? cell(a, (x) => { const w = monzo.map(([n]) => n); w[i] = BigInt(x); this._take("monzo", `[${w.join(" ")}>`); }, `${t("calc.vals.monzo")} ${basis[i].text}`) : `${minus(a)}/${b}`));
    // A row being typed in stays the row it is: only the others are said again.
    const typing = this.tableEl.contains(document.activeElement) ? document.activeElement.dataset.cell : null;
    [...vals, ...monzos].forEach((c, i) => { if (c.dataset) c.dataset.cell = String(i); });
    this.tableEl.replaceChildren(el("tbody", "",
      row("", basis.map((b) => b.text), "head"),
      row(t("calc.vals.val"), vals), row(t("calc.vals.monzo"), monzos),
      row(t("calc.vals.product"), products.map((p) => minus(fractionText(p))), "sum"),
      row(t("calc.vals.error"), errors.map((e) => signedCents(e.error)), "", t("calc.vals.errorTitle")),
      row(t("calc.vals.relative"), errors.map((e) => `${e.relative < 0 ? "−" : ""}${Math.abs(e.relative).toFixed(1)}%`), "", t("calc.vals.relativeTitle"))));
    if (typing !== null) {
      const back = this.tableEl.querySelector(`[data-cell="${typing}"]`);
      back?.focus({ preventScroll: true });
      back?.setSelectionRange(back.value.length, back.value.length);
    }
  }

  _says() {
    const { basis, val, monzo, interval } = this, k = steps(val, monzo), step = stepCents(val, basis), size = centsOf(interval);
    const octave = basis[0].text === "2", name = valName(val, basis) ?? valText(val), n = minus(fractionText(k));
    this.sounding = (Number(k.n) / Number(k.d)) * step;
    put(this.resultEl, `⟨${val.map(minus).join(" ")}|${monzo.map(([a, b]) => minus(a) + (b === 1n ? "" : `/${b}`)).join(" ")}⟩ = ${n}`);
    const what = fractionText(interval, 24) || t("calc.vals.it"), known = commaOf(interval)?.name;
    const says = [];
    if (k.n === 0n) says.push(size === 0 ? t("calc.vals.unison") : t("calc.vals.out", { what: known ? `${what} (${known})` : what, size: signedCents(size), val: name }));
    else {
      says.push(t("calc.vals.kept", { k: n, val: name, tempered: cents(this.sounding), just: cents(size), error: signedCents(this.sounding - size) }));
      const direct = Math.round(size / step);
      if (k.d === 1n && direct !== Number(k.n)) says.push(t("calc.vals.nearer", { k: minus(direct), error: signedCents(direct * step - size) }));
    }
    const q = valQuality(val, basis), range = patentRange(val, basis), patent = String(patentVal(val[0], basis)) === String(val);
    if (q) says.push(t("calc.vals.quality", { error: cents(q.error), relative: q.relative.toFixed(1), what: basis[0].text === "2" ? t("calc.vals.octaves") : basis[0].text, equave: cents(q.equave) }));
    says.push([
      patent ? t("calc.vals.isPatent", { n: val[0] }) : range ? t("calc.vals.isGpv", { from: range[0].toFixed(3), to: range[1].toFixed(3) }) : t("calc.vals.notGpv"),
      octave && patent ? t("calc.vals.consistent", { n: val[0], q: consistency(val[0]) }) : "",
    ].filter(Boolean).join(" "));
    this.saysEl.replaceChildren(...says.map((s) => el("p", "", s)));
    for (const b of [this.just, this.tempered]) b.disabled = Math.abs(size) > 6000;
  }

  _related() {
    const { basis, val, monzo } = this, list = temperedCommas(val, basis), at = commaOf(this.interval);
    put(this.commasHead, list.length ? t("calc.vals.tempersOut", { val: valName(val, basis) ?? valText(val) }) : t("calc.vals.tempersNone"));
    this.commasEl.replaceChildren(...chips(list.map((c) => ({ label: c.text.replace(">", "⟩"), title: `${c.name} · ${cents(c.cents)}`, value: c.text, on: c === at })), (x) => this._take("monzo", x)));
    const one = monzo.every(([a]) => a === 0n), tunings = one ? [] : temperingTunings(monzo, basis, MOST_TUNINGS), what = fractionText(this.interval, 24) || t("calc.vals.it");
    this.tuningsHead.hidden = this.tuningsEl.hidden = one;
    put(this.tuningsHead, tunings.length ? t("calc.vals.alsoOut", { what, most: MOST_TUNINGS }) : t("calc.vals.noneOut", { what, most: MOST_TUNINGS }));
    const shown = tunings.slice(0, 40);
    this.tuningsEl.replaceChildren(...chips(shown.map((n) => ({ label: String(n), value: valName(patentVal(n, basis), basis) ?? String(n), on: n === val[0] })), (x) => this._take("val", x)),
      ...(tunings.length > shown.length ? [el("span", "dim", t("calc.vals.more", { n: tunings.length - shown.length }))] : []));
  }
}
