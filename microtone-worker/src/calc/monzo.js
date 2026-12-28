// Monzos and the subgroups they are written in (item 513).
//
// A monzo is an interval as the exponents of a list of numbers, the BASIS:
// [-4 4 -1⟩ in 2.3.5 is 81/80. The basis is the first few primes unless said
// otherwise, and may leave primes out (2.3.7) or hold fractions (2.3.13/5), as
// the Xenharmonic Wiki's subgroups do.
//
// Pure.

import { CalcError, exponentsOf, firstPrimes, frac, log2Of, lowest, mul, pow } from "./number.js";

/** The prime limits offered, by their largest prime. */
export const LIMITS = Object.freeze([3, 5, 7, 11, 13, 17, 19, 23]);
const MOST = 15; // numbers in a basis; up to 47, all the primes in order

/** Text of [prime exponents] in the primes from 2 up, "[-1 1⟩", or null for
 *  exponents nobody would write (a prime past 47, a fraction past /999). */
export function monzoText(v, { ascii = false } = {}) {
  const e = exponentsOf(v);
  if (e === null || e.some(([, , b]) => b > 999n)) return null;
  const close = ascii ? ">" : "⟩", part = ([, a, b]) => `${a}${b === 1n ? "" : `/${b}`}`;
  if (e.length === 0) return `[0${close}`;
  const primes = firstPrimes(MOST), last = e.at(-1)[0];
  if (last > BigInt(primes.at(-1))) return `${e.map(([p]) => p).join(".")} [${e.map(part).join(" ")}${close}`;
  const at = new Map(e.map((x) => [Number(x[0]), x]));
  return `[${primes.filter((p) => p <= last).map((p) => (at.has(p) ? part(at.get(p)) : "0")).join(" ")}${close}`;
}

/** The numbers between a pair of brackets: "-4 4 -1", "-4, 4, -1", "7/12". */
export function parseExponents(text) {
  const parts = text.trim().replace(/−/g, "-").split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) throw new CalcError("badMonzo");
  return parts.map((s) => {
    const m = /^([+-]?\d{1,9})(?:\/(\d{1,9}))?$/.exec(s);
    if (!m) throw new CalcError("badMonzo");
    return lowest(BigInt(m[1]), BigInt(m[2] ?? 1));
  });
}

/** The value of exponents over `basis` (values; the primes when null). */
export function monzoValue(list, basis = null) {
  const over = basis ?? firstPrimes(list.length).map((p) => frac(BigInt(p)));
  if (list.length > over.length) throw new CalcError("monzoLong", { n: over.length });
  return list.reduce((v, [a, b], i) => (a === 0n ? v : mul(v, pow(over[i], frac(a, b)))), frac(1n));
}

/**
 * A basis from what was typed: "2.3.7", "2.3.13/5", or a prime limit as "7" or
 * "7-limit". → [{value, text, log2}, …]
 */
export function parseBasis(text) {
  const s = String(text).trim();
  const limit = /^(\d+)(?:\s*-?\s*limit)?$/i.exec(s);
  if (limit) {
    const p = Number(limit[1]), primes = firstPrimes(MOST).filter((q) => q <= p);
    if (p > 47 || primes.length < 2) throw new CalcError("badBasis");
    return primes.map((q) => basisElement(BigInt(q), 1n));
  }
  const parts = s.split(/[.\s,]+/).filter(Boolean);
  if (parts.length < 2 || parts.length > MOST) throw new CalcError("badBasis");
  const out = parts.map((part) => {
    const m = /^(\d{1,9})(?:\/(\d{1,9}))?$/.exec(part);
    if (!m) throw new CalcError("badBasis");
    const [n, d] = lowest(BigInt(m[1]), BigInt(m[2] ?? 1));
    if (n <= d) throw new CalcError("badBasis");
    return basisElement(n, d);
  });
  // Every element has to say something the others do not.
  if (rank(out.map((b) => exponentsOf(b.value))) < out.length) throw new CalcError("basisRepeats");
  return out;
}

const basisElement = (n, d) => {
  const value = frac(n, d);
  return { value, text: d === 1n ? String(n) : `${n}/${d}`, log2: log2Of(value) };
};

export const basisText = (basis) => basis.map((b) => b.text).join(".");

/** The basis's prime number `i`, or null where that element is not a prime. */
export function primeOf(b) {
  const e = exponentsOf(b.value);
  return e.length === 1 && e[0][1] === 1n ? Number(e[0][0]) : null;
}

// ── fractions as [n, d] pairs, for the elimination below ──
const minus = ([a, b], [c, d]) => lowest(a * d - c * b, b * d);
const times = ([a, b], [c, d]) => lowest(a * c, b * d);
const over = ([a, b], [c, d]) => lowest(a * d, b * c);

/** Reduce rows of [n, d] pairs to echelon form in place; the pivot columns. */
function eliminate(rows, columns) {
  const pivots = [];
  let r = 0;
  for (let c = 0; c < columns && r < rows.length; c++) {
    const at = rows.findIndex((row, i) => i >= r && row[c][0] !== 0n);
    if (at < 0) continue;
    [rows[r], rows[at]] = [rows[at], rows[r]];
    const p = rows[r][c];
    rows[r] = rows[r].map((x) => over(x, p));
    rows.forEach((row, i) => {
      if (i === r || row[c][0] === 0n) return;
      const f = row[c];
      rows[i] = row.map((x, j) => minus(x, times(f, rows[r][j])));
    });
    pivots.push(c);
    r++;
  }
  return pivots;
}

const primesIn = (lists) => [...new Set(lists.flatMap((e) => e.map(([p]) => p)))];
const entry = (e, p) => { const x = e.find(([q]) => q === p); return x ? [x[1], x[2]] : [0n, 1n]; };
const rank = (lists) => eliminate(primesIn(lists).map((p) => lists.map((e) => entry(e, p))), lists.length).length;

/** `v`'s exponents over `basis`, [[n, d], …], or null when it is not in it. */
export function inBasis(v, basis) {
  const target = exponentsOf(v);
  if (target === null) return null;
  const lists = basis.map((b) => exponentsOf(b.value)), n = basis.length;
  const rows = primesIn([...lists, target]).map((p) => [...lists.map((e) => entry(e, p)), entry(target, p)]);
  const pivots = eliminate(rows, n + 1);
  if (pivots.includes(n)) return null;
  const out = basis.map(() => [0n, 1n]);
  pivots.forEach((c, r) => { out[c] = rows[r][n]; });
  return out;
}

