// What is typed into the calculator, read and worked out (item 513).
//
//   3/2 × 5/4         fractions stay fractions; 1.5 answers in decimals
//   15/8 ÷ 5/4        the stroke is a fraction's bar and binds tighter than ÷
//   3:2^12            a ratio binds tighter than a power: (3/2)^12
//   702¢   702c       the interval of so many cents
//   7\12   7\13<3>    steps of an equal tuning, of the octave or of <…>
//   [-4 4 -1>         a monzo; |-4 4 -1> is the same
//   <12 19 28|-4 4 -1>  a val against a monzo: a number of steps
//   $1F.8             hexadecimal
//
// Every value is a number, an interval being its ratio: intervals are stacked
// by multiplying. The keypad writes ×, −, √ and π; *, - and the names do as
// well.
//
// Pure.

import {
  CalcError, add, centsOf, compare, div, factorInt, floor, frac, fromCents, fromSteps, gcd, invert, isInteger,
  log2Of, logBase, mod, mul, neg, pow, real, reduce, root, round, sign, sub, toDecimal, toFactors, toFraction, toNumber, TWO,
} from "./number.js";
import { monzoValue, parseExponents } from "./monzo.js";

// ── tokens ──

const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;
const HEX = /^(?:\$|0[xX])([0-9a-fA-F]+)(?:\.([0-9a-fA-F]+))?/;
const NAME = /^(?:[a-zA-Z]+\d*|[πτφ√])/;
const BRACKET = /^[[|<⟨]([^\]<⟨>⟩|]*)(\]|>|⟩|\|)/;

function decimal(text, at) {
  const [, whole, part = "", exp = "0"] = /^(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(text);
  const e = Number(exp) - part.length;
  if (Math.abs(e) > 2000) throw at(new CalcError("tooBig"));
  const n = BigInt(whole + part || "0");
  return frac(e > 0 ? n * 10n ** BigInt(e) : n, e < 0 ? 10n ** BigInt(-e) : 1n, /[.eE]/.test(text) ? "dec" : "frac");
}

function tokenise(text) {
  const out = [];
  let i = 0;
  const at = (e) => { e.at = i; return e; };
  const push = (type, length, value) => { out.push({ type, value, at: i, end: i + length }); i += length; };
  while (i < text.length) {
    const rest = text.slice(i), ch = rest[0];
    let m;
    if (/\s/.test(ch)) { i++; continue; }
    if ((m = HEX.exec(rest))) {
      const part = m[2] ?? "";
      push("number", m[0].length, frac(BigInt(`0x${m[1]}${part}`), 16n ** BigInt(part.length)));
    } else if ((m = NUMBER.exec(rest)) && m[0]) {
      // "2e" is twice e; "2e5" a power of ten.
      push("number", m[0].length, decimal(m[0], at));
    } else if ((m = BRACKET.exec(rest))) {
      const list = () => { try { return parseExponents(m[1]); } catch (e) { throw at(e); } };
      const ket = ch === "[" || ch === "|";
      if (ket && (m[2] === ">" || m[2] === "⟩")) push("number", m[0].length, monzoValue(list()));
      else if (!ket && (m[2] === "|" || m[2] === "]")) {
        // A val wants its monzo: |a b c> or [a b c> after it.
        const val = list(), start = m[0].length;
        const over = /^\s*[[|]?([^[\]<⟨>⟩|]*)[>⟩]/.exec(rest.slice(start));
        if (!over) throw at(new CalcError("valAlone"));
        const monzo = parseExponents(over[1]);
        if (monzo.length > val.length) throw at(new CalcError("monzoLong", { n: val.length }));
        const steps = monzo.reduce((s, [a, b], k) => add(s, mul(frac(a, b), frac(val[k][0], val[k][1]))), frac(0n));
        push("number", start + over[0].length, steps);
      } else if (!ket) push("equave", m[0].length, m[1]); // the <3> of 1\13<3>
      else throw at(new CalcError("badMonzo"));
    } else if ((m = NAME.exec(rest))) {
      // A name nobody knows with figures behind it is a name and a number.
      let name = m[0].toLowerCase();
      if (!known(name) && known(name.replace(/\d+$/, ""))) name = name.replace(/\d+$/, "");
      push("name", name.length, name);
    } else if ("+-*/^()!:\\¢,×÷−·".includes(ch)) {
      push({ "×": "*", "·": "*", "−": "-" }[ch] ?? ch, 1);
    } else throw at(new CalcError("badChar", { ch: String.fromCodePoint(rest.codePointAt(0)) }));
  }
  return out;
}

// ── functions ──

const needWhole = (...vs) => { for (const v of vs) if (!isInteger(v)) throw new CalcError("notWhole"); };
const snap = (x) => (Math.abs(x) < 1e-15 ? 0 : x);

/** The angle in radians; whole quarter turns are found exactly in degrees. */
function trig(fn) {
  return (v, ctx) => {
    if (!ctx.degrees) return real(snap(fn(toNumber(v))));
    const turn = mod(v, frac(360n)), q = div(turn, frac(90n)), x = (toNumber(turn) * Math.PI) / 180;
    if (isInteger(q)) {
      const k = Number(q.n);
      if (fn === Math.tan) { if (k % 2) throw new CalcError("undefined"); return frac(0n); }
      return frac(BigInt([0, 1, 0, -1][(k + (fn === Math.cos ? 1 : 0)) % 4]));
    }
    return real(snap(fn(x)));
  };
}
const arc = (fn) => (v, ctx) => real(fn(toNumber(v)) * (ctx.degrees ? 180 / Math.PI : 1));

function factorial(v) {
  if (!isInteger(v) || v.n < 0n) throw new CalcError("notWhole");
  if (v.n > 1000n) throw new CalcError("tooBig");
  let n = 1n;
  for (let k = 2n; k <= v.n; k++) n *= k;
  return frac(n, 1n, v.form);
}
const least = (vs, dir) => vs.reduce((a, b) => (compare(b, a) * dir > 0 ? b : a));

/** name → [fewest arguments, most, (…args, ctx)]. */
export const FUNCTIONS = {
  sqrt: [1, 1, (v) => root(v, TWO)],
  cbrt: [1, 1, (v) => root(v, frac(3n))],
  root: [2, 2, (v, n) => root(v, n)],
  exp: [1, 1, (v) => real(Math.exp(toNumber(v)))],
  ln: [1, 1, (v) => { const l = log2Of(v) * Math.LN2; return l === 0 ? frac(0n) : real(l); }],
  log: [1, 2, (v, b) => logBase(v, b ?? frac(10n))],
  log2: [1, 1, (v) => logBase(v, TWO)],
  sin: [1, 1, trig(Math.sin)],
  cos: [1, 1, trig(Math.cos)],
  tan: [1, 1, trig(Math.tan)],
  asin: [1, 1, arc(Math.asin)],
  acos: [1, 1, arc(Math.acos)],
  atan: [1, 1, arc(Math.atan)],
  abs: [1, 1, (v) => (sign(v) < 0 ? neg(v) : v)],
  floor: [1, 1, floor],
  ceil: [1, 1, (v) => neg(floor(neg(v)))],
  round: [1, 1, round],
  gcd: [2, 9, (...vs) => { needWhole(...vs); return frac(vs.reduce((g, v) => gcd(g, v.n), 0n)); }],
  lcm: [2, 9, (...vs) => {
    needWhole(...vs);
    return frac(vs.reduce((l, v) => { const g = gcd(l, v.n); return g === 0n ? 0n : (l * v.n) / g; }, 1n));
  }],
  mod: [2, 2, mod],
  fact: [1, 1, factorial],
  max: [1, 9, (...vs) => least(vs, 1)],
  min: [1, 9, (...vs) => least(vs, -1)],
  // intervals
  cents: [1, 1, (v) => { const l = logBase(v, TWO); return l.k === "q" ? mul(l, frac(1200n)) : real(centsOf(v)); }],
  steps: [1, 2, (v, n) => mul(logBase(v, TWO), n ?? frac(65536n))],
  reduce: [1, 2, (v, p) => reduce(v, p ?? TWO)],
  invert: [1, 2, (v, p) => reduce(div(p ?? TWO, v), p ?? TWO)],
  // how the answer is written
  dec: [1, 1, toDecimal],
  frac: [1, 1, toFraction],
  factor: [1, 1, (v) => { if (v.k === "q" && v.n !== 0n && !factorInt(v.n < 0n ? -v.n : v.n)) throw new CalcError("noFactors"); return toFactors(v); }],
};
FUNCTIONS.todecimal = FUNCTIONS.dec;
FUNCTIONS.tofraction = FUNCTIONS.frac;
FUNCTIONS["√"] = FUNCTIONS.sqrt;

const CONSTANTS = {
  pi: () => real(Math.PI), "π": () => real(Math.PI),
  tau: () => real(2 * Math.PI), "τ": () => real(2 * Math.PI),
  phi: () => real((1 + Math.sqrt(5)) / 2), "φ": () => real((1 + Math.sqrt(5)) / 2),
  e: () => real(Math.E),
};
const known = (name) => Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(CONSTANTS, name) || name === "ans" || name === "c";

// ── the grammar ──

/**
 * Work `text` out. `ctx`: {ans: a value or null, degrees: whether angles are}.
 * Throws a CalcError, with `at` where in the text it went wrong.
 */
export function evaluate(text, ctx = {}) {
  const list = tokenise(String(text));
  let i = 0;
  const peek = (type, ahead = 0) => list[i + ahead]?.type === type;
  const take = (type) => (peek(type) ? list[i++] : null);
  const fail = (code, params, token = list[i]) => {
    const e = new CalcError(code, params);
    e.at = token ? token.at : text.length;
    throw e;
  };
  /** Run `fn`, blaming `token` for what it throws. */
  const at = (token, fn) => {
    try { return fn(); } catch (e) {
      if (e instanceof CalcError && e.at === undefined) e.at = token.at;
      throw e;
    }
  };

  const expression = () => {
    let v = term();
    for (;;) {
      const op = take("+") ?? take("-");
      if (!op) return v;
      const w = term();
      v = at(op, () => (op.type === "+" ? add(v, w) : sub(v, w)));
    }
  };
  const term = () => {
    let v = fraction();
    for (;;) {
      const op = take("*") ?? take("÷") ?? (peek("name") && list[i].value === "mod" && !peek("(", 1) ? list[i++] : null);
      if (op) {
        const w = fraction();
        v = at(op, () => (op.type === "*" ? mul(v, w) : op.type === "÷" ? div(v, w) : mod(v, w)));
      } else if (peek("(") || (peek("name") && list[i].value !== "c" && list[i].value !== "mod")) {
        const from = list[i], w = power(); // 2π, 3(4 + 1), 2√2
        v = at(from, () => mul(v, w));
      } else return v;
    }
  };
  const fraction = () => {
    let v = unary();
    for (let bar; (bar = take("/"));) { const w = unary(); v = at(bar, () => div(v, w)); }
    return v;
  };
  const unary = () => {
    const minus = take("-");
    if (minus) {
      // −50¢ and −7\12 are intervals downward, not negative numbers.
      if (peek("number") && (isCents(1) || peek("\\", 1))) {
        const down = power();
        return at(minus, () => invert(down));
      }
      const v = unary();
      return neg(v);
    }
    if (take("+")) return unary();
    return power();
  };
  const isCents = (ahead) => peek("¢", ahead) || (peek("name", ahead) && list[i + ahead].value === "c");
  const power = () => {
    const base = postfix();
    const op = take("^");
    if (!op) return base;
    const e = unary();
    return at(op, () => pow(base, e));
  };
  const postfix = () => {
    let v = primary();
    for (;;) {
      if (isCents(0)) { const op = list[i++], c = v; v = at(op, () => fromCents(c)); } else if (peek("!")) {
        const op = list[i++], n = v;
        v = at(op, () => factorial(n));
      } else return v;
    }
  };
  const primary = () => {
    const token = list[i];
    if (!token) return fail("unfinished");
    if (take("number")) {
      const colon = take(":");
      if (colon) {
        const w = take("number") ?? fail("unfinished");
        return at(colon, () => div(token.value, w.value));
      }
      const step = take("\\");
      if (step) {
        const n = take("number") ?? fail("unfinished"), equave = take("equave");
        return at(step, () => fromSteps(token.value, n.value, equave ? evaluate(equave.value, ctx) : TWO));
      }
      return token.value;
    }
    if (take("(")) {
      const v = expression();
      if (!take(")") && list[i]) fail("badPlace"); // an unclosed one is closed at the end
      return v;
    }
    if (take("name")) {
      const name = token.value;
      if (name === "ans") return ctx.ans ?? fail("noAns", {}, token);
      if (Object.hasOwn(CONSTANTS, name)) return CONSTANTS[name]();
      if (!Object.hasOwn(FUNCTIONS, name)) return fail("noName", { name }, token);
      const [fewest, most, fn] = FUNCTIONS[name];
      const args = [];
      if (take("(")) {
        do args.push(expression()); while (take(","));
        if (!take(")") && list[i]) fail("badPlace");
      } else args.push(power()); // sin 30, √2
      if (args.length < fewest || args.length > most) return fail("arguments", { name, n: fewest }, token);
      return at(token, () => (most === 1 ? fn(args[0], ctx) : fn(...args)));
    }
    return fail("badPlace");
  };

  if (list.length === 0) throw new CalcError("empty");
  const v = expression();
  if (i < list.length) fail("badPlace");
  return v;
}
