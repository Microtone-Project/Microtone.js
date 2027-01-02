// Regular temperaments (item 530): what is left of just intonation once some
// commas are made unisons, or what several equal tunings have in common. Either
// says the same thing: the commas are every monzo the vals take as 0 steps, the
// vals every one that takes the commas as 0.
//
// A temperament is held as its MAPPING, one row for each interval it is built
// from: ⟨1 1 0] ⟨0 1 4] is meantone, in which 5/1 is no octaves and 4 fifths.
// The first row counts the PERIOD, the octave or an equal part of it, the
// others a GENERATOR each. As many rows as that is its RANK: 1 is an equal
// tuning, and just intonation has one for every prime.
//
// The words are the Xenharmonic Wiki's (tsvm reference_materials/xenharmonics:
// Regular temperament, Subgroup temperaments), and so is the tuning, CWE: the
// least error with the octave pure, a prime's counting for less the larger the
// prime is, and what makes all of them sharp or flat together for less than
// what pulls them apart. The wiki's printed numbers are the test's.
//
// Pure.

import { CalcError, exponentsOf, fractionText, frac, mul, pow, sign } from "./number.js";
import { basisText, inBasis, monzoValue, parseExponents } from "./monzo.js";
import { evaluate } from "./expr.js";
import { COMMAS } from "./commas.js";
import { parseVal, patentVal, valName, valQuality, valText } from "./vals.js";
import { dot, hermite, index, isZero, kernel, lll, nearestTo, simplest, solve } from "./lattice.js";

const MOST_ITEMS = 24;
/** Exponents past this leave a double too few figures for a size in cents. */
const MOST_EXPONENT = 10n ** 9n;

/** A list as it is typed, at commas, semicolons, "&" and blanks, but for those
 *  within brackets and around a sign: "81/80, [-4 4 -1>", "12 & 19". */
export function splitList(text) {
  const s = String(text).trim().replace(/\s*([×÷*^:\\])\s*/g, "$1");
  const out = [];
  const open = [];
  let part = "";
  for (const ch of s) {
    // A "|" opens a monzo, |-4 4 -1>, but within a val it is the bar: <12 19|-1 1>.
    if ("[<⟨(".includes(ch) || (ch === "|" && (open.length === 0 || open.at(-1) === "("))) open.push(ch);
    if ("]>⟩)".includes(ch)) open.pop();
    if (open.length === 0 && /[\s,;&]/.test(ch)) { if (part) out.push(part); part = ""; continue; }
    part += ch;
  }
  if (part) out.push(part);
  if (out.length > MOST_ITEMS) throw new CalcError("manyItems", { n: MOST_ITEMS });
  return out;
}

/** An interval as it is typed: {value, monzo: [[n, d], …] over `basis`}. Bare
 *  exponents are over these very numbers, whatever they are. */
export function readInterval(text, basis) {
  const m = /^\s*[[|]?([^[\]<⟨>⟩|]*)[>⟩]\s*$/.exec(text);
  const value = m ? monzoValue(parseExponents(m[1]), basis.map((b) => b.value)) : evaluate(text);
  if (sign(value) <= 0) throw new CalcError("notPositive");
  const monzo = inBasis(value, basis);
  if (!monzo) throw new CalcError("notInBasis", { what: fractionText(value, 40) || text, basis: basisText(basis) });
  return { value, monzo };
}

/** The same in whole numbers: a comma, a row. */
export function readRow(text, basis) {
  const { value, monzo } = readInterval(text, basis);
  if (monzo.some(([, d]) => d !== 1n)) throw new CalcError("notInBasis", { what: fractionText(value, 40) || text, basis: basisText(basis) });
  return { text, value, row: monzo.map(([n]) => n) };
}

export const valueOf = (row, basis) => row.reduce((v, k, i) => (k === 0n ? v : mul(v, pow(basis[i].value, frac(k)))), frac(1n));

/** A row as it is typed again: the fraction, or its exponents where that is
 *  too long to read. */
export const rowText = (row, basis, close = ">") => fractionText(valueOf(row, basis), 16) || `[${row.join(" ")}${close}`;

const logs = (basis) => basis.map((b) => b.log2);
/** How much there is to an interval, in octaves: log2 of n·d for one of whole
 *  numbers (its Tenney height). */
const height = (basis) => { const l = logs(basis); return (row) => row.reduce((s, k, i) => s + Math.abs(Number(k)) * l[i], 0); };
/** …with the interval upward where two are as simple. */
const upward = (row, basis) => (row.reduce((s, k, i) => s + Number(k) * basis[i].log2, 0) < 0 ? row.map((k) => -k) : row);

/** Solve A·x = b for the small full `a` (rows), by elimination. */
function linear(a, b) {
  const n = b.length, m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let at = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[at][c])) at = i;
    [m[c], m[at]] = [m[at], m[c]];
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const f = m[i][c] / m[c][c];
      for (let k = c; k <= n; k++) m[i][k] -= f * m[c][k];
    }
  }
  return m.map((r, i) => r[n] / r[i]);
}

/**
 * What each number of the basis comes to, in octaves, where all of `commas` have
 * to come to nothing and the error is the least there is — the first number
 * kept `pure`, or not. `gram` says what an
 * error counts for: it is as large as it is against the intervals that have it,
 * and those are as long as the root of k·gram·k.
 *
 * Worked out from the commas and not from the mapping: they are short, where a
 * mapping of odd vals can have numbers no double holds.
 */
function leastError(commas, l, gram, pure) {
  const times = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const rows = commas.map((r) => r.map(Number)), change = rows.map((r) => -times(r, l));
  if (pure) { rows.push(l.map((_, i) => (i === 0 ? 1 : 0))); change.push(0); }
  const spread = rows.map((r) => gram.map((g) => times(g, r))), pull = linear(rows.map((r) => spread.map((x) => times(r, x))), change);
  return l.map((x, i) => x + spread.reduce((s, r, k) => s + pull[k] * r[i], 0));
}

/** …with the first number of the basis pure (CWE). An interval is as long as
 *  the root of Σ(k·log2 p)² over its PRIMES, whatever numbers the basis is
 *  written in, with its size² beside them. */
function tuned(commas, basis) {
  const l = logs(basis), primes = basis.map((b) => new Map(exponentsOf(b.value).map(([p, k]) => [p, Number(k) * Math.log2(Number(p))])));
  const gram = primes.map((a, i) => primes.map((b, j) => [...a].reduce((s, [p, x]) => s + x * (b.get(p) ?? 0), l[i] * l[j])));
  return leastError(commas, l, gram, true);
}

/** How far off it is over all its primes: the Tenney–Euclidean error, as
 *  vals.js valQuality gives it for one val, and the octave that makes it least. */
function quality(commas, basis) {
  const l = logs(basis), best = leastError(commas, l, l.map((x, i) => l.map((_, j) => (i === j ? x * x : 0))), false);
  return { error: 1200 * Math.sqrt(best.reduce((s, x, i) => s + (x / l[i] - 1) ** 2, 0) / l.length), equave: 1200 * best[0] };
}

/**
 * A temperament from a mapping in Hermite form that nothing divides:
 * {basis, rank, normal, mapping, periods, generators, primes, error, equave,
 * commas}. `normal` is the mapping as every road to this temperament has it, so
 * two are the same where theirs are; `mapping` says the same with the
 * generators below.
 */
function build(normal, basis) {
  if (normal.length === 0) throw new CalcError("allOut");
  if (normal[0][0] === 0n) throw new CalcError("periodOut", { what: basis[0].text });
  const n = basis.length, l = logs(basis), measure = height(basis);
  const reduced = lll(kernel(normal, n), l), commas = simplest(reduced, measure).map((r) => upward(r, basis));
  if (reduced.some((r) => r.some((k) => k > MOST_EXPONENT || k < -MOST_EXPONENT))) throw new CalcError("tooBig");
  const sizes = tuned(reduced, basis), octaves = (row) => row.reduce((s, k, i) => s + Number(k) * sizes[i], 0);
  /** Some interval that counts as one of row `i` and none of the others. */
  const one = (i) => solve(normal, normal.map((_, k) => (k === i ? 1n : 0n)), n);
  const simple = (row) => nearestTo(row, reduced, l, measure);
  const period = simple(one(0)), wide = sizes[0] / Number(normal[0][0]), within = lll([...reduced, period], l);
  const mapping = normal.map((r) => r.slice()), generators = [{ row: period, size: wide }];
  for (let i = 1; i < normal.length; i++) {
    // Up or down, and brought into the period, it is the same generator: take
    // the one with the simplest name.
    const some = nearestTo(one(i), within, l, measure);
    const ways = [1n, -1n].map((way) => {
      const at = some.map((k) => way * k), down = BigInt(Math.floor(octaves(at) / wide + 1e-9));
      const row = simple(at.map((k, c) => k - down * period[c]));
      return { way, row, height: measure(row) };
    });
    const { way, row } = ways[1].height < ways[0].height - 1e-9 ? ways[1] : ways[0];
    // It is the old one and so many periods: every number made with the old one
    // has that many too few.
    const extra = dot(normal[0], row);
    mapping[i] = normal[i].map((k) => way * k);
    mapping[0] = mapping[0].map((k, c) => k - extra * mapping[i][c]);
    generators.push({ row, size: octaves(row) });
  }
  const primes = basis.map((b, c) => {
    const error = 1200 * (sizes[c] - b.log2);
    return { cents: 1200 * sizes[c], error: Math.abs(error) < 1e-7 ? 0 : error };
  });
  return {
    basis, rank: normal.length, normal, mapping, commas, primes, ...quality(reduced, basis),
    periods: Number(normal[0][0]),
    generators: generators.map((g) => ({ row: g.row, cents: 1200 * g.size })),
  };
}

/** The temperament that makes unisons of `rows`. With none it is just
 *  intonation itself. */
export function fromCommas(rows, basis) {
  const n = basis.length, some = rows.filter((r) => !isZero(r));
  return build(hermite(kernel(some, n)), basis);
}

/** The temperament that all of `vals` are tunings of. */
export function fromVals(vals, basis) {
  const n = basis.length, rows = vals.map((v) => v.map(BigInt));
  // Vals that agree on everything twice over agree on it once: ⟨24 38 56] is
  // ⟨12 19 28], and kernel() gives the lattice whole.
  return build(hermite(kernel(kernel(rows, n), n)), basis);
}

/**
 * Commas that say nothing new, the others being tempered out: [{at, parts}],
 * `at` its place in `commas` ([{value, row}]) and `parts` [[place, n, d], …] of
 * those it is made of.
 */
export function dependent(commas) {
  const kept = [], out = [];
  commas.forEach((c, at) => {
    if (isZero(c.row)) { out.push({ at, parts: [] }); return; }
    const made = kept.length ? inBasis(c.value, kept.map((i) => ({ value: commas[i].value }))) : null;
    if (made) out.push({ at, parts: made.map(([n, d], i) => [kept[i], n, d]).filter(([, n]) => n !== 0n) });
    else kept.push(at);
  });
  return out;
}

/** How many times over the commas have to be stacked at worst before what they
 *  temper out is a sum of them: 1 for a list with nothing missing, 2 for one
 *  that names (81/80)² and not 81/80. */
export function torsion(rows) {
  const h = hermite(rows);
  return Number(index(h));
}

/** What an interval of the basis ([[n, d], …]) is in the temperament: how many
 *  of each generator, [value, …], and cents. Tempered out where all are 0. */
export function tempers(temperament, monzo) {
  const { mapping, generators } = temperament;
  const counts = mapping.map((row) => monzo.reduce(([n, d], [a, b], i) => [n * b + row[i] * a * d, d * b], [0n, 1n])).map(([n, d]) => frac(n, d));
  return { counts, cents: counts.reduce((s, c, i) => s + (Number(c.n) / Number(c.d)) * generators[i].cents, 0), out: counts.every((c) => c.n === 0n) };
}

/** The tempered-out `row` as the commas make it, [k, …] beside `commas`. */
export function madeOf(row, commas) {
  if (commas.length === 0) return isZero(row) ? [] : null;
  const turned = row.map((_, i) => commas.map((c) => c[i]));
  return solve(turned, row, commas.length);
}

/** The commas with names that it tempers out. */
export function namedCommas({ basis, normal }) {
  return COMMAS.filter((c) => {
    const m = inBasis(c.value, basis);
    return m !== null && m.every(([, d]) => d === 1n) && normal.every((r) => dot(r, m.map(([n]) => n)) === 0n);
  });
}

/** The equal tunings up to `most` steps whose patent val is one of its. */
export function tuningsOf({ basis, commas }, most = 311) {
  const rows = commas.map((r) => r.map(Number)), out = [];
  for (let n = 1; n <= most; n++) {
    const val = patentVal(n, basis);
    if (rows.every((r) => r.reduce((s, k, i) => s + k * val[i], 0) === 0)) out.push(n);
  }
  return out;
}

/**
 * Vals that name it, as "12 & 19" does meantone: as many as its rank, each a
 * patent val good for its size, the smallest first. Where it has too few of
 * them, the shortest rows a mapping of it can have. As they are typed.
 */
export function valsOf(temperament, tunings = tuningsOf(temperament)) {
  const { basis, rank, normal } = temperament, d = Math.max(1, basis.length - 1), taken = [];
  // (Fewer than five steps say little about anything, and only stand in.)
  const good = tunings.map((n) => ({ n, val: patentVal(n, basis) }))
    .map((x) => ({ ...x, few: x.n < 5, badness: valQuality(x.val, basis).relative * x.n ** (1 / d) }))
    .sort((a, b) => a.few - b.few || a.badness - b.badness || a.n - b.n);
  for (const x of good) {
    if (hermite([...taken.map((y) => y.val.map(BigInt)), x.val.map(BigInt)]).length > taken.length) taken.push(x);
    if (taken.length === rank) return taken.sort((a, b) => a.n - b.n).map((y) => valName(y.val, basis) ?? valText(y.val, { ascii: true }));
  }
  const rows = lll(normal, logs(basis).map((x) => 1 / x));
  return rows.map((r) => valText(r.find((k) => k !== 0n) < 0n ? r.map((k) => -k) : r, { ascii: true }));
}

/** A val of the list, any whole numbers in brackets among them: a row of a
 *  mapping need not begin with an octave. */
export function readVal(text, basis) {
  const { val } = parseVal(text, basis);
  if (val.every((k) => k === 0)) throw new CalcError("badVal");
  return val;
}

/**
 * How long a chain of its generator has to be to hold every number of the
 * basis over one note, in notes to the first number of it; null for a
 * temperament that is no chain. Five notes of meantone hold 1, 3 and 5.
 */
export function chainFor({ rank, mapping, periods }) {
  if (rank !== 2) return null;
  const at = [0, ...mapping[1].map(Number)];
  return (Math.max(...at) - Math.min(...at) + 1) * periods;
}
