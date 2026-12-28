// A chain of one interval, stacked and brought back into its period (item 513):
// the tuning a single generator makes. Twelve fifths and the comma they end
// on, the equal tuning that closes the circle, the scales with two sizes of
// step on the way.
//
// Pure.

import { centsOf, div, frac, pow } from "./number.js";

/** Two sizes in cents are the same size. */
const SAME = 1e-6;
const mod = (a, n) => ((a % n) + n) % n;
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return Math.abs(a); };
/** Cents within the period; a hair under it is the unison again. */
const within = (cents, period) => { const c = mod(cents, period); return period - c < SAME || c < SAME ? 0 : c; };

/** The exact interval of link `i`: generator^i less so many periods. */
export function linkValue(gen, period, i, periods) {
  return div(pow(gen, frac(BigInt(i))), pow(period, frac(BigInt(periods))));
}

/**
 * Links `from` … `from + count − 1` of the chain, in order: [{i, cents,
 * periods}], `cents` brought into the period, `periods` how many it took.
 */
export function chainNotes(gen, period, count, from = 0) {
  const g = centsOf(gen), p = centsOf(period), out = [];
  for (let i = from; i < from + count; i++) {
    const cents = within(i * g, p);
    out.push({ i, cents, periods: Math.round((i * g - cents) / p) });
  }
  return out;
}

/** The different sizes of step between neighbours of a set of notes within the
 *  period, the largest first: [{cents, count}]. `order` is the word they make
 *  from the lowest note up, by index into them. */
export function stepSizes(cents, period) {
  const at = [...cents].sort((a, b) => a - b), sizes = [];
  const word = at.map((c, k) => (k + 1 < at.length ? at[k + 1] : at[0] + period) - c);
  for (const s of word) {
    const same = sizes.find((x) => Math.abs(x.cents - s) < SAME);
    if (same) same.count++; else sizes.push({ cents: s, count: 1 });
  }
  sizes.sort((a, b) => b.cents - a.cents);
  return { sizes, order: word.map((s) => sizes.findIndex((x) => Math.abs(x.cents - s) < SAME)) };
}

/**
 * Where a chain of `count` links comes round. It passes `turns` periods, and
 * `gap` cents are left over: up (+) or short (−). Closing it makes an equal
 * tuning of `count` steps, in which the generator is `turns` of them, `error`
 * cents from just; kept just, the same `turns` steps make `exact` steps to the
 * period, no whole number, and `stretched` is what `count` of them come to.
 */
export function circle(gen, period, count) {
  const g = centsOf(gen), p = centsOf(period), turns = Math.round((count * g) / p);
  let gap = count * g - turns * p;
  if (Math.abs(gap) < SAME) gap = 0;
  return {
    count, turns, gap, value: linkValue(gen, period, count, turns),
    tempered: (turns * p) / count, error: -gap / count + 0,
    exact: turns === 0 ? null : (turns * p) / g,
    stretched: turns === 0 ? null : (count * g) / turns,
    rings: gcd(count, turns),
  };
}

/**
 * The lengths worth stopping at, up to `most` links: those whose notes stand in
 * two sizes of step (a moment of symmetry) or one. Each is a circle() with
 * `sizes`, and `nearest` where no shorter chain came so close to closing. Ends
 * where the chain closes, for after that it repeats.
 */
export function chainScales(gen, period, most = 100) {
  const out = [], p = centsOf(period);
  let best = Math.min(mod(centsOf(gen), p), p - mod(centsOf(gen), p));
  if (best < SAME) return out; // the generator is the period
  for (let n = 2; n <= most; n++) {
    const c = circle(gen, period, n), off = Math.abs(c.gap);
    const nearest = off < best - SAME;
    if (nearest) best = off;
    const { sizes } = stepSizes(chainNotes(gen, period, n).map((x) => x.cents), p);
    if (sizes.length <= 2) out.push({ ...c, sizes, nearest });
    if (off === 0) break;
  }
  return out;
}

/**
 * The generator as an equal tuning of `n` steps to `equave` cents has it: `k`
 * steps, `error` cents off, and how the chain runs through the tuning — back
 * at its start after `length` links, so that there are `rings` separate ones.
 */
export function inEqualTuning(genCents, n, equave) {
  const step = equave / n, k = Math.round(genCents / step), rings = gcd(mod(k, n), n) || n;
  return { k, error: k * step - genCents + 0, length: n / rings, rings };
}
