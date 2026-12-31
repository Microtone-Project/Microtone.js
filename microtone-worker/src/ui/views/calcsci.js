// The calculator proper (item 513): a line to type on, what it comes to in
// every way a tuning is written, and a keypad large enough for a finger.
//
// What is typed is worked out as it is typed; Enter (=) writes it on the tape
// and makes it Ans. The keypad and the keyboard write the same text, so there
// is nothing the one can do that the other cannot (src/calc/expr.js has the
// language).

import { t } from "../i18n.js";
import { setIconLabel } from "../icons.js";
import { evaluate } from "../../calc/expr.js";
import {
  centsOf, decimalText, factorText, fractionText, hexText, log2Of, namedNear, packValue, ratioText, sign, toDecimal,
  toFactors, toFraction, toNumber, unpackValue, valueText,
} from "../../calc/number.js";
import { monzoText } from "../../calc/monzo.js";
import { commaOf } from "../../calc/commas.js";
import { degreeAt, degreeUnits } from "../../calc/chordfind.js";
import { el, button, segmented, field, errorText, cents, signedCents, readout, chips, listenButton, put } from "./calcparts.js";

/** The keypad's three left-hand pages, five rows of three: [label, what it
 *  types]. The right-hand four columns stay. */
const PAGES = {
  science: [
    ["sin", "sin("], ["cos", "cos("], ["tan", "tan("],
    ["sin⁻¹", "asin("], ["cos⁻¹", "acos("], ["tan⁻¹", "atan("],
    ["ln", "ln("], ["log", "log("], ["log₂", "log2("],
    ["xʸ", "^"], ["√", "√("], ["ʸ√x", "root("],
    ["π", "π"], ["e", "e"], ["EXP", "E"],
  ],
  tuning: [
    ["a:b", ":", "ratio"], ["n\\m", "\\", "step"], ["¢", "¢", "cents"],
    ["→ ¢", "cents(", "toCents"], ["reduce", "reduce(", "reduce"], ["invert", "invert(", "invert"],
    ["[", "[", "monzo"], ["space", " "], ["⟩", "⟩", "monzo"],
    ["⟨", "⟨", "braket"], ["|", "|", "braket"], [",", ","],
    ["xʸ", "^"], ["√", "√("], ["ʸ√x", "root("],
  ],
  whole: [
    ["A", "A"], ["B", "B"], ["C", "C"],
    ["D", "D"], ["E", "E"], ["F", "F"],
    ["$", "$", "hex"], ["mod", " mod "], ["n!", "!"],
    ["gcd", "gcd("], ["lcm", "lcm("], [",", ","],
    ["round", "round("], ["floor", "floor("], ["|x|", "abs("],
  ],
};
/** The right-hand four. The clearing key is "AC" here whatever it shows: "C" is
 *  a hex digit. */
const PAD = ["AC", "(", ")", "DEL", "7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", "0", ".", "=", "+"];
const MOST_TAPE = 40;
/** Typed first after an answer, these carry it on; anything else starts anew. */
const CARRIES = /^[+*/^×÷−\-!¢:\\]/;

export class CalculateTool {
  constructor(view, state) {
    this.view = view;
    this.state = state;
    state.text ??= "3:2^12 ÷ 2^7";
    state.tape = Array.isArray(state.tape) ? state.tape.slice(-MOST_TAPE) : [];
    state.page = PAGES[state.page] ? state.page : "science";
    state.radians ??= false;
    try { this.ans = state.ans ? unpackValue(state.ans) : null; } catch { this.ans = null; }
    this.value = null;   // what the line comes to
    this.done = false;   // it is on the tape: the next key starts another
    this.el = el("div", "calc-sci");
    this._build();
  }

  take({ text }) { this.state.text = text; this.done = false; this.input.value = text; }
  focus() { this.input.focus({ preventScroll: true }); }

  _build() {
    const { state } = this;
    this.tapeEl = el("div", "calc-tape");
    this.input = field(() => { this.done = false; this._typed(); }, { cls: "calc-line", name: t("calc.expression") });
    // On a touch screen the keypad is the keyboard.
    if (matchMedia("(pointer: coarse)").matches) this.input.inputMode = "none";
    this.input.value = state.text;
    this.input.addEventListener("beforeinput", (e) => {
      if (!this.done || e.inputType !== "insertText" || !e.data) return;
      e.preventDefault();
      this._insert(e.data);
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); this._equals(); }
      if (e.key === "Escape") { e.preventDefault(); if (!e.repeat) this._clear(); }
    });
    this.resultEl = el("output", "calc-result");
    this.noteEl = el("div", "calc-said");
    this.form = segmented([
      ["frac", t("calc.form.frac"), t("calc.form.fracTitle")],
      ["dec", t("calc.form.dec"), t("calc.form.decTitle")],
      ["factor", t("calc.form.factor"), t("calc.form.factorTitle")],
    ], (f) => this._convert(f), t("calc.form"));
    this.listen = listenButton(this.view.listener, t("calc.listen"), () => [0, centsOf(this.value)], { apart: true, chord: true }, t("calc.listenTitle"));
    this.toChain = button(t("calc.toChain"), () => this.view.open("chain", { gen: this._plain() }), { title: t("calc.toChainTitle") });
    this.toVals = button(t("calc.toVals"), () => this.view.open("vals", { monzo: this._plain() }), { title: t("calc.toValsTitle") });

    this.reads = Object.fromEntries(["decimal", "hex", "cents", "ratio", "monzo", "steps", "note"].map((k) => [k, readout(t(`calc.read.${k}`), t(`calc.readTitle.${k}`))]));
    this.nearEl = el("div", "calc-near");

    this.angle = button("", () => { state.radians = !state.radians; this._angle(); this._typed(); }, { title: t("calc.angleTitle"), cls: "calc-angle" });
    this.pages = segmented(Object.keys(PAGES).map((p) => [p, t(`calc.page.${p}`)]), (p) => { state.page = p; this._keys(); this.view.save(); }, t("calc.page"));
    this.keysEl = el("div", "calc-keys");
    this.el.append(
      this.tapeEl,
      el("div", "calc-display", this.input, this.resultEl, this.noteEl),
      el("div", "calc-line-row", this.form.box, this.listen, this.toChain, this.toVals),
      el("div", "calc-reads", ...Object.values(this.reads).map((r) => r.row), this.nearEl),
      el("div", "calc-line-row calc-pagerow", this.pages.box, this.angle, this._key("a/b", "/", t("calc.key.fraction")), this._key("Ans", "Ans", t("calc.ansTitle"))),
      this.keysEl);
    this._angle();
    this._keys();
    this._tape();
  }

  _angle() { put(this.angle, t(this.state.radians ? "calc.radians" : "calc.degrees")); }

  /** One key. The finger must not take the caret out of the line. */
  _key(label, text, title = "", cls = "") {
    const b = button(label, () => this._press(text), { title, cls: `calc-key ${cls}`.trim() });
    b.addEventListener("pointerdown", (e) => e.preventDefault());
    return b;
  }

  _keys() {
    this.pages.set(this.state.page);
    const left = PAGES[this.state.page], out = [];
    for (let row = 0; row < 5; row++) {
      for (const [label, text, title] of left.slice(row * 3, row * 3 + 3)) {
        out.push(this._key(label === "space" ? "␣" : label, text, title ? t(`calc.key.${title}`) : label === "space" ? t("calc.key.space") : "", "calc-fn"));
      }
      for (const k of PAD.slice(row * 4, row * 4 + 4)) {
        const b = this._key(k === "DEL" ? "" : k, k, k === "DEL" ? t("calc.key.delete") : "", /\d|\./.test(k) ? "calc-digit" : k === "=" ? "calc-equals" : k === "AC" ? "calc-op calc-clear" : "calc-op");
        if (k === "DEL") setIconLabel(b, "backspace");
        if (k === "AC") this.clearKey = b;
        out.push(b);
      }
    }
    this._clearKey();
    this.keysEl.replaceChildren(...out);
  }

  /** The clearing key says what it would do now: C while there is a line to
   *  clear, AC once there is none. */
  _clearKey() {
    const line = this.input.value !== "", title = t(line ? "calc.key.clear" : "calc.key.allClear");
    put(this.clearKey, line ? "C" : "AC");
    if (this.clearKey.title !== title) this.clearKey.title = title;
  }

  _press(text) {
    if (text === "AC") this._clear();
    else if (text === "=") this._equals();
    else if (text === "DEL") this._delete();
    else this._insert(text);
  }

  /** Put `text` where the caret is; after an answer, after Ans or alone. */
  _insert(text) {
    const i = this.input;
    if (this.done) { i.value = CARRIES.test(text.trim()) ? "Ans" : ""; i.setSelectionRange(i.value.length, i.value.length); this.done = false; }
    const a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
    i.setRangeText(text, a, b, "end");
    this._typed();
    i.scrollLeft = i.scrollWidth;
  }

  /** Take out what is selected, or the last thing whole: `sin(` is one key. */
  _delete() {
    const i = this.input;
    this.done = false;
    let a = i.selectionStart ?? i.value.length;
    const b = i.selectionEnd ?? a;
    if (a === b) a -= (/(?:[a-z]+\d*\(|√\(|ans| mod |[\s\S])$/i.exec(i.value.slice(0, a)) ?? [""])[0].length;
    i.setRangeText("", a, b, "end");
    this._typed();
  }

  /** C, and with the line empty already AC: the last answer goes too. The tape
   *  is a record, with a button of its own. */
  _clear() {
    if (this.input.value === "") this.ans = this.state.ans = null;
    this.input.value = "";
    this.done = false;
    this._typed();
  }

  _work() { return evaluate(this.input.value, { ans: this.ans, degrees: !this.state.radians }); }

  /** The line changed: what it comes to, without complaint while it is not
   *  finished. */
  _typed() {
    this.state.text = this.input.value;
    this.view.save();
    let v = null;
    try { v = this._work(); } catch { /* not finished */ }
    this._show(v, v === null ? "" : null);
  }

  _equals() {
    if (this.done || !this.input.value.trim()) return;
    let v;
    try { v = this._work(); } catch (e) {
      this._show(null, errorText(e));
      if (Number.isInteger(e.at)) this.input.setSelectionRange(e.at, e.at);
      return;
    }
    this.state.tape.push({ in: this.input.value.trim(), out: valueText(v) });
    this.state.tape = this.state.tape.slice(-MOST_TAPE);
    this._answer(v);
  }

  _answer(v) {
    this.ans = v;
    this.state.ans = packValue(v);
    const line = this.state.tape.at(-1);
    if (line) line.out = `${v.approx ? "≈ " : ""}${valueText(v)}`;
    this.done = true;
    this._show(v);
    this._tape();
    this.view.save();
  }

  /** The three buttons under the answer: the same number, written another way. */
  _convert(form) {
    if (!this.value) return;
    let v;
    try {
      v = { frac: toFraction, dec: toDecimal, factor: toFactors }[form](this.value);
      if (form === "factor" && !factorText(v)) throw Object.assign(new Error(), { said: t("calc.err.noFactors") });
    } catch (e) { put(this.noteEl, e.said ?? errorText(e)); return; }
    if (!this.done) this._equals();
    this._answer(v);
  }

  _tape() {
    const rows = this.state.tape.map((line) => el("div", "calc-tape-row",
      button(line.in, () => { this.input.value = line.in; this.done = false; this._typed(); this.focus(); }, { title: t("calc.tapeIn"), cls: "calc-tape-in calc-bare" }),
      button(line.out, () => { this._insert(line.out.replace(/^≈ /, "").replace(/ × 10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/, (_, e) => `E${plainDigits(e)}`)); this.focus(); }, { title: t("calc.tapeOut"), cls: "calc-tape-out calc-bare" })));
    if (rows.length) rows.push(el("div", "calc-tape-foot", button(t("calc.tapeClear"), () => { this.state.tape = []; this._tape(); this.view.save(); })));
    this.tapeEl.replaceChildren(...rows);
    this.tapeEl.scrollTop = this.tapeEl.scrollHeight;
  }

  /** The value as another tool, or this line, takes it. */
  _plain() {
    const v = this.value;
    return fractionText(v, 40) || monzoText(v, { ascii: true }) || `${centsOf(v).toFixed(6)}c`;
  }

  // ── the answer, in every way ──

  _show(v, said = null) {
    this.value = v;
    this._clearKey();
    this.form.set(v?.form ?? null);
    const up = v !== null && sign(v) > 0;
    put(this.resultEl, v === null ? "" : `${v.approx ? "≈ " : "= "}${valueText(v)}`);
    const comma = up ? commaOf(v) : null;
    put(this.noteEl, said ?? (comma ? comma.name : ""));
    this.noteEl.classList.toggle("wrong", Boolean(said));
    for (const b of [this.listen, this.toChain, this.toVals]) b.disabled = !up;
    const r = this.reads;
    if (v === null) { for (const x of Object.values(r)) x.set(""); this.nearEl.replaceChildren(); return; }
    r.decimal.set(decimalText(v));
    r.hex.set(hexText(v));
    // As an interval, only a positive number is one.
    const c = up ? centsOf(v) : 0, octaves = up ? log2Of(v) : 0;
    r.cents.set(up ? cents(c) : "", `${c.toFixed(6)}c`);
    const exact = v.k === "q" ? v : null;
    let near = exact;
    if (!near && up) { try { near = toFraction(v); } catch { /* none simple enough */ } }
    const about = exact ? "" : "≈ ", ratio = near ? ratioText(near, 200) : "";
    r.ratio.set(ratio && about + ratio, ratio);
    const own = up ? monzoText(v) : null, monzo = own ?? (up && near ? monzoText(near) : null);
    r.monzo.set(monzo ? (own ? "" : "≈ ") + monzo : "", (monzo ?? "").replace("⟩", ">"));
    const steps = Math.round(octaves * 65536), hex = Math.abs(steps).toString(16).toUpperCase().padStart(5, "0");
    r.steps.set(up && Math.abs(steps) < 2 ** 32 ? `${steps < 0 ? "−" : ""}$${hex}` : "");
    this._note(up ? octaves * 4096 : null);
    const list = up && (v.k !== "q" || v.d > 999n || v.n > 9999n) ? namedNear(toNumber(v)) : [];
    this.nearEl.replaceChildren(...(list.length ? [el("span", "calc-read-name", t("calc.read.near")),
      ...chips(list.map((f) => ({ label: `${f.n}/${f.d}`, title: signedCents(f.cents), value: `${f.n}/${f.d}` })), (x) => { this.done = false; this.input.value = x; this._typed(); })] : []));
  }

  /** The nearest note of the song's tuning, and how far off it is. */
  _note(units) {
    const { view } = this, d = units !== null && Math.abs(units) < 0x8000 ? degreeAt(units, view.preset) : null;
    const glyph = d === null ? null : view.glyph(degreeUnits(view.preset, d));
    if (!glyph) { this.reads.note.set(""); return; }
    const off = ((units - degreeUnits(view.preset, d)) * 1200) / 4096;
    this.reads.note.set(el("span", "", glyph, ` ${t("calc.degreeOf", { d, tuning: view.preset.name })} ${signedCents(off)}`), String(d));
  }

  refresh() { this._typedQuiet(); }
  _typedQuiet() {
    if (this.done) { this._show(this.value); return; }
    let v = null;
    try { v = this._work(); } catch { /* not finished */ }
    this._show(v, v === null ? "" : null);
  }

  /** A key pressed while nothing has the focus. */
  key(e) {
    if (e.key === "Enter" || e.key === "=") { this._equals(); return true; }
    if (e.key === "Backspace") { this._delete(); return true; }
    if (e.key === "Escape") { if (!e.repeat) this._clear(); return true; } // held, C must not run on into AC
    if (e.key.length !== 1 || e.key === " " || e.key === "?") return false;
    this.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
    this._insert({ "*": "×", "-": "−" }[e.key] ?? e.key);
    return true;
  }
}

const plainDigits = (s) => [...s].map((c) => ("⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c) >= 0 ? "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c) : "-")).join("");
