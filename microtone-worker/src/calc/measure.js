// Intervals as places among the primes (item 530): how much there is to one,
// how far two are apart, and which equal tunings suit a set of them.
//
// Two distances, and they have little to do with each other. In PITCH 5/4 and
// 81/64 are neighbours, 21.5 cents apart; as RATIOS they are far from each
// other, for the interval between them is 81/80. Everything about a ratio is
// read off its monzo, each prime p counting for log2 p, so that a 7 is more
// than a 5 and two fives more than one:
//
//   factors  how many primes are multiplied, 81/80 being 3·3·3·3 / 2·2·2·2·5
//   height   Σ|k|·log2 p, which is log2 of n·d (the Tenney height)
//   length   √Σ(k·log2 p)², straight through the lattice where the height goes
//            along its edges (the Tenney–Euclidean norm)
//   cosine   of the angle two make: 1 the same way, 0 no prime in common, −1
//            opposite ways, as an interval and the same downward
//
// Pure.

import { centsOf, div, exponentsOf, gcd } from "./number.js";
import { kernel } from "./lattice.js";

/** The primes of a ratio, [{p, k}], or null: a tempered interval is a power of
 *  something, and has no place among them. */
function weighed(v) {
  const e = exponentsOf(v);
  return e === null || e.some(([, , d]) => d !== 1n) ? null : e.map(([p, n]) => ({ p: Number(p), k: Number(n) }));
}

/** {limit, factors, height, length} of a positive value, or null for one that
 *  is no ratio, or has primes too large to be found. */
export function measure(v) {
  const e = weighed(v);
  if (!e) return null;
  const by = (fn) => e.reduce((s, { p, k }) => s + fn(Math.abs(k), Math.log2(p)), 0);
  return { limit: e.at(-1)?.p ?? 1, factors: by((k) => k), height: by((k, l) => k * l), length: Math.sqrt(by((k, l) => (k * l) ** 2)) };
}

/** The cosine of the angle between two, or null where there is none to speak
 *  of: the unison points no way. */
export function cosine(a, b) {
  const x = weighed(a), y = weighed(b), p = measure(a)?.length, q = measure(b)?.length;
  if (!x || !y || !p || !q) return null;
  const at = new Map(y.map((e) => [e.p, e.k]));
  return Math.max(-1, Math.min(1, x.reduce((s, { p: prime, k }) => s + k * (at.get(prime) ?? 0) * Math.log2(prime) ** 2, 0) / (p * q)));
}

/** From `a` to `b`: the interval between them, its cents and what measure()
 *  makes of it, with the angle of the two. */
export function between(a, b) {
  const value = div(b, a);
  return { value, cents: centsOf(value), cosine: cosine(a, b), ...measure(value) };
}

const largestPrime = (n) => { let most = 1; for (let p = 2; p * p <= n; p++) while (n % p === 0) { most = p; n /= p; } return Math.max(most, n); };

/** The simplest other ratios within `within` cents of the size `cents`, by
 *  height, no prime past `limit`: [{n, d, cents (how far above), height}]. */
export function neighbours(cents, { within = 35, limit = 13, most = 12, product = 20000 } = {}) {
  const x = 2 ** (Math.abs(cents) / 1200), wide = 2 ** (within / 1200), out = [];
  for (let d = 1; d * d * (x / wide) <= product; d++) {
    if (largestPrime(d) > limit) continue;
    for (let n = Math.max(1, Math.ceil((d * x) / wide)); n <= d * x * wide && n * d <= product; n++) {
      if (gcd(BigInt(n), BigInt(d)) !== 1n || largestPrime(n) > limit) continue;
      const off = 1200 * Math.log2(n / d / x);
      if (Math.abs(off) > 1e-6) out.push({ n, d, off, height: Math.log2(n * d) });
    }
  }
  return out.sort((a, b) => a.height - b.height).slice(0, most)
    .map(({ n, d, off, height }) => (cents < 0 ? { n: d, d: n, cents: -off, height } : { n, d, cents: off, height }));
}

/** Every way the values make a unison between them: [[k, …], …], one number to
 *  each value. (One that is no ratio stands apart from the rest.) */
export function relations(values) {
  const lists = values.map((v, i) => weighed(v) ?? [{ p: `x${i}`, k: 1 }]);
  const primes = [...new Set(lists.flatMap((e) => e.map(({ p }) => p)))];
  return kernel(primes.map((p) => lists.map((e) => BigInt(e.find((x) => x.p === p)?.k ?? 0))), values.length);
}

/** Further off than this, in cents, a tuning suits nobody. */
const NO_USE = 50;

/**
 * The equal tunings up to `most` steps to the octave that come nearer to all of
 * `values` than any with fewer steps, from the first of any use: [{n, error, worst, at, steps, adds}].
 * Each value goes to the step nearest to it; `error` is the root mean square in
 * cents, `worst` the largest, that of value `at`, and `adds` says whether the
 * steps add up as the intervals do, 6/5 being what 3/2 is over 5/4.
 */
export function suitable(values, most = 311) {
  const sizes = values.map(centsOf), rules = relations(values).map((r) => r.map(Number)), out = [];
  if (sizes.every((c) => Math.abs(c) < 1e-9)) return out;
  let best = Infinity;
  for (let n = 1; n <= most && best > 1e-6; n++) {
    const steps = sizes.map((c) => Math.round((c * n) / 1200)), off = sizes.map((c, i) => (steps[i] * 1200) / n - c);
    // An interval of no steps is not there at all.
    if (steps.some((k, i) => k === 0 && Math.abs(sizes[i]) > 1e-9)) continue;
    const error = Math.sqrt(off.reduce((s, x) => s + x * x, 0) / off.length);
    if (error >= best - 1e-9) continue;
    best = error;
    if (error > NO_USE) continue;
    const at = off.reduce((w, x, i) => (Math.abs(x) > Math.abs(off[w]) + 1e-9 ? i : w), 0);
    out.push({ n, error, worst: off[at], at, steps, adds: rules.every((r) => r.reduce((s, k, i) => s + k * steps[i], 0) === 0) });
  }
  return out;
}

/** The two of `values` nearest to each other by `far(between)`, or null where
 *  there are not two different ones. */
export function nearestPair(values, far) {
  let best = null;
  values.forEach((a, i) => values.slice(i + 1).forEach((b, j) => {
    const x = between(a, b), size = far(x);
    if (Math.abs(x.cents) > 1e-9 && Number.isFinite(size) && (!best || size < best.size - 1e-9)) best = { a: i, b: i + 1 + j, size, ...x };
  }));
  return best;
}
