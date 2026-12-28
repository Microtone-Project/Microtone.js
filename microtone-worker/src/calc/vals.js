// Vals: how an equal tuning counts just intervals (item 513).
//
// A val ⟨12 19 28] says how many steps each number of the basis is taken as:
// an octave of 12, a 3/1 of 19, a 5/1 of 28. Against a monzo it gives the
// steps of that interval, and an interval of no steps is TEMPERED OUT. The
// words, the notations and the rules are the Xenharmonic Wiki's, from the
// pages kept in tsvm reference_materials/xenharmonics/ (Val, Patent val, Patent
// val/Properties, Uniform map):
//
//   12        the PATENT VAL of 12 equal steps: every number to its nearest
//   17c       warts: the letter's prime (a = 2, b = 3, c = 5 …) one place
//             further from just than the patent val has it, 17cc two places
//   b13       13 equal steps of the prime a letter in front names
//   17[^5]    sparse offset: prime 5 a step up, 17[v5] a step down
//   16.9      a GENERALISED patent val: the nearest steps of 16.9 of them
//   <12 19 28]  written out
//
// Pure.

import { CalcError, frac, pow } from "./number.js";
import { basisText, inBasis, primeOf } from "./monzo.js";
import { COMMAS } from "./commas.js";

const letterOf = (prime) => {
  const i = PRIMES.indexOf(prime);
  return i < 0 ? null : String.fromCharCode(97 + i);
};
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47];
/** Steps nobody would count: a val past this is a slip of the finger. */
const MOST_STEPS = 100000;


/** The nearest whole steps to every number of `basis` with `n` steps (a real
 *  number, too) to basis element `eq`. */
export const patentVal = (n, basis, eq = 0) => basis.map((b) => Math.round((n * b.log2) / basis[eq].log2));

/**
 * What was typed as a val: {val: [steps, …], n, eq, exact}. `n` is the number
 * of steps to basis element `eq`, as typed (16.9) or as the val has it.
 */
export function parseVal(text, basis) {
  const s = String(text).trim().replace(/−/g, "-");
  const bra = /^[<⟨[]\s*([^\]|<⟨]*?)\s*[\]|]?$/.exec(s);
  if (bra && /^[<⟨]/.test(s)) {
    const parts = bra[1].split(/[\s,]+/).filter(Boolean);
    if (parts.length === 0 || parts.some((p) => !/^-?\d{1,6}$/.test(p))) throw new CalcError("badVal");
    if (parts.length > basis.length) throw new CalcError("valLong", { n: basis.length, basis: basisText(basis) });
    const val = parts.map(Number);
    if (val.length < basis.length) { // ⟨12 19 28] in the 7-limit: the rest to the nearest
      if (!(val[0] > 0)) throw new CalcError("valShort", { n: basis.length, basis: basisText(basis) });
      val.push(...patentVal(val[0], basis).slice(val.length));
    }
    return { val, n: val[0], eq: 0 };
  }
  // [3]13[^5, v7]: the equave and the offsets of the sparse notation.
  const sov = /^(?:\[([\d/]+)\])?(\d+(?:\.\d+)?)\[([^\]]*)\]$/.exec(s);
  if (sov) {
    const at = (name) => {
      const i = basis.findIndex((b) => b.text === name);
      if (i < 0) throw new CalcError("notInBasis", { what: name, basis: basisText(basis) });
      return i;
    };
    const eq = sov[1] ? at(sov[1]) : 0, n = count(sov[2]), val = patentVal(n, basis, eq);
    for (const part of sov[3].split(",").map((x) => x.trim()).filter(Boolean)) {
      const m = /^(\^+|v+)([\d/]+)$/.exec(part);
      if (!m) throw new CalcError("badVal");
      val[at(m[2])] += (m[1][0] === "^" ? 1 : -1) * m[1].length;
    }
    return { val, n, eq };
  }
  const wart = /^([a-o])?(\d+(?:\.\d+)?)([a-op]*)$/.exec(s);
  if (!wart) throw new CalcError("badVal");
  const place = (letter) => {
    const prime = PRIMES[letter.charCodeAt(0) - 97], i = basis.findIndex((b) => primeOf(b) === prime);
    if (i < 0) throw new CalcError("notInBasis", { what: String(prime), basis: basisText(basis) });
    return i;
  };
  const eq = wart[1] ? place(wart[1]) : 0, n = count(wart[2]), val = patentVal(n, basis, eq);
  const letters = wart[3] === "p" ? "" : wart[3]; // 17p says the patent val aloud
  if (letters.includes("p")) throw new CalcError("badVal");
  const counts = new Map();
  for (const l of letters) counts.set(l, (counts.get(l) ?? 0) + 1);
  for (const [l, k] of counts) { const i = place(l); val[i] = nthNearest((n * basis[i].log2) / basis[eq].log2, k); }
  return { val, n, eq };
}

function count(text) {
  const n = Number(text);
  if (!(n >= 0.5) || n > MOST_STEPS) throw new CalcError("badSteps");
  return n;
}

/** The whole number `k` places further from `x` than the nearest one. */
function nthNearest(x, k) {
  const near = Math.round(x), side = x >= near ? 1 : -1; // the second nearest lies on the side x is on
  return near + side * (k % 2 ? (k + 1) / 2 : -k / 2);
}

/** A val as it is written: ⟨12 19 28]. */
export const valText = (val, { ascii = false } = {}) => `${ascii ? "<" : "⟨"}${val.join(" ")}]`;

/**
 * The short name of a val in warts — "12", "17c" — or null where it has none
 * worth the name (a number further off than the fourth nearest, or one that is
 * no prime moved).
 */
export function valName(val, basis) {
  const n = val[0], first = primeOf(basis[0]);
  if (!(n > 0)) return null;
  let warts = "";
  for (let i = 1; i < basis.length; i++) {
    const x = (n * basis[i].log2) / basis[0].log2;
    let k = 0;
    while (k < 4 && nthNearest(x, k) !== val[i]) k++;
    if (k === 0) continue;
    const letter = letterOf(primeOf(basis[i]));
    if (k === 4 || !letter) return null;
    warts += letter.repeat(k);
  }
  // A basis without the octave divides its own first number: b13 is 13 of 3/1.
  const front = first === 2 ? "" : letterOf(first);
  return front === null ? null : `${front}${n}${warts}`;
}

/** The numbers of steps to the first basis element that round to `val`,
 *  [from, to), or null where none do: a val with some is a generalised patent
 *  val. */
export function patentRange(val, basis) {
  let from = 0, to = Infinity;
  val.forEach((v, i) => {
    const l = basis[i].log2 / basis[0].log2;
    from = Math.max(from, (v - 0.5) / l);
    to = Math.min(to, (v + 0.5) / l);
  });
  return from < to ? [from, to] : null;
}

/** Every generalised patent val with `n` steps to the first basis element, in
 *  order: each has one number a step up on the one before. */
export function patentVals(n, basis) {
  const out = [];
  let val = patentVal(n - 0.5 + 1e-9, basis);
  while (val[0] === n && out.length < 200) {
    const [from, to] = patentRange(val, basis);
    out.push({ val, from: Math.max(from, n - 0.5), to: Math.min(to, n + 0.5) });
    val = nextVal(val, basis, 1);
  }
  return out;
}

/** The generalised patent val after (`dir` 1) or before (−1) `val`; from one
 *  that is none, the patent val beside it. */
export function nextVal(val, basis, dir = 1) {
  const range = patentRange(val, basis);
  if (!range) return patentVal(Math.max(1, val[0]), basis);
  const edge = dir > 0 ? range[1] : range[0], next = val.slice();
  // The number whose half step stands at that edge is the one that moves. (Of
  // two at one edge, a 9 beside a 3, both do.)
  val.forEach((v, i) => {
    if (Math.abs((v + dir * 0.5) / (basis[i].log2 / basis[0].log2) - edge) < 1e-9 * edge) next[i] = v + dir;
  });
  return next.some((v) => v < 1) ? val : next;
}

/** Steps of the interval whose exponents over the basis are `monzo` ([[n, d],
 *  …]): the inner product ⟨val|monzo⟩, a value. */
export function steps(val, monzo) {
  let n = 0n, d = 1n;
  monzo.forEach(([a, b], i) => { n = n * b + BigInt(val[i]) * a * d; d *= b; });
  return frac(n, d);
}

/** Cents of one step, the first basis element being just. */
export const stepCents = (val, basis) => (1200 * basis[0].log2) / val[0];

/** What the val makes of each number of the basis: [{cents, error, relative}],
 *  the error in cents and in hundredths of a step. */
export function valErrors(val, basis) {
  const step = stepCents(val, basis);
  return basis.map((b, i) => {
    const cents = val[i] * step, error = cents - 1200 * b.log2;
    return { cents, error: Math.abs(error) < 1e-9 ? 0 : error, relative: Math.abs(error) < 1e-9 ? 0 : (100 * error) / step };
  });
}

/**
 * How far off the val is as a whole: the Tenney–Euclidean error, the root mean
 * square of every number's error over its size in octaves, with the step that
 * makes it least — and what the first basis element comes to on that step, in
 * cents (12 steps of 5-limit 12-TET suit an octave of 1198.4).
 */
export function valQuality(val, basis) {
  const x = val.map((v, i) => v / basis[i].log2);
  const sum = x.reduce((a, v) => a + v, 0), squares = x.reduce((a, v) => a + v * v, 0);
  if (!(sum > 0)) return null;
  const step = sum / squares; // octaves
  const rms = Math.sqrt(x.reduce((a, v) => a + (step * v - 1) ** 2, 0) / x.length);
  return { error: 1200 * rms, equave: 1200 * step * val[0], relative: (100 * rms) / step };
}

/**
 * The odd limit `n` equal steps of the octave are CONSISTENT to: the largest
 * odd number q for which every ratio of odd numbers up to q is as many steps
 * straight to its nearest as through those of its two numbers. That is, no two
 * of their errors half a step or more apart.
 */
export function consistency(n, most = 99) {
  let low = 0, high = 0;
  for (let q = 3; q <= most; q += 2) {
    const x = n * Math.log2(q), e = x - Math.round(x);
    low = Math.min(low, e);
    high = Math.max(high, e);
    if (high - low >= 0.5) return q - 2;
  }
  return most;
}

/** The named commas the val tempers out, those of its basis. */
export function temperedCommas(val, basis) {
  return COMMAS.filter((c) => {
    const m = inBasis(c.value, basis);
    return m !== null && steps(val, m).n === 0n;
  });
}

/** The equal tunings up to `most` steps whose patent val tempers `monzo` out. */
export function temperingTunings(monzo, basis, most = 99) {
  const out = [];
  if (monzo.every(([a]) => a === 0n)) return out;
  for (let n = 1; n <= most; n++) if (steps(patentVal(n, basis), monzo).n === 0n) out.push(n);
  return out;
}

/** An interval of the basis as the val plays it: `k` steps of the just first
 *  number, a value. */
export const tempered = (k, val, basis) => pow(basis[0].value, frac(k.n, k.d * BigInt(val[0])));

