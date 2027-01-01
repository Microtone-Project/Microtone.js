// A chain of one interval, stacked and brought back into its period (item 513):
// the tuning a single generator makes. Twelve fifths and the comma they end
// on, the equal tuning that closes the circle, the scales with two sizes of
// step on the way.
//
// Or a chain of several intervals taken by turns (item 538): a third less, a
// third more, the way the twelve lü are made. Wherever a function takes `gen`,
// a list stands for that: [3/2, 3/4] goes up 3/2, down 4/3, up 3/2 …
//
// Pure.

import { centsOf, div, frac, mul, pow, reduce } from "./number.js";

/** Two sizes in cents are the same size. */
const SAME = 1e-6;
const mod = (a, n) => ((a % n) + n) % n;
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return Math.abs(a); };
/** Cents within the period; a hair under it is the unison again. */
const within = (cents, period) => { const c = mod(cents, period); return period - c < SAME || c < SAME ? 0 : c; };

const turnsOf = (gen) => (Array.isArray(gen) ? gen : [gen]);
/** How often interval `k` of the `n` that take turns is among the first `i`
 *  links; before 1/1 (i < 0) they are taken away, the last one first. */
const times = (i, k, n) => Math.floor((i - k + n - 1) / n);

/** Do these intervals differ by whole periods alone? Taken by turns they then
 *  make the chain of any one of them, in another octave here and there. */
export function oneChain(gens, period) {
  const p = centsOf(period), [first, ...rest] = gens.map(centsOf);
  return rest.every((c) => within(c - first, p) === 0);
}

/**
 * The one interval, from 1/1 up to the period, that makes the same notes when
 * it is stacked upwards alone: 4/3 for 3/2 taken downwards, 3/2 for 3/2 up and
 * 4/3 down by turns. Null where there is none: two that are no one chain, or a
 * chain that never leaves 1/1.
 */
export function stackedUp(gen, period) {
  const all = turnsOf(gen);
  if (!oneChain(all, period) || within(centsOf(all[0]), centsOf(period)) === 0) return null;
  return reduce(all[0], period);
}

/** The exact interval of link `i`: generator^i less so many periods. */
export function linkValue(gen, period, i, periods) {
  const all = turnsOf(gen);
  return div(all.map((g, k) => pow(g, frac(BigInt(times(i, k, all.length))))).reduce(mul), pow(period, frac(BigInt(periods))));
}

/**
 * Links `from` … `from + count − 1` of the chain, in order: [{i, cents,
 * periods}], `cents` brought into the period, `periods` how many it took.
 */
export function chainNotes(gen, period, count, from = 0) {
  const all = turnsOf(gen).map(centsOf), p = centsOf(period), out = [];
  for (let i = from; i < from + count; i++) {
    const at = climb(all, i), cents = within(at, p);
    out.push({ i, cents, periods: Math.round((at - cents) / p) });
  }
  return out;
}

/** How far `i` links go, in cents, before any period is taken off. */
const climb = (all, i) => all.reduce((sum, g, k) => sum + times(i, k, all.length) * g, 0);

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
 *
 * Of intervals that take turns only `turns`, `gap` and `value` are told, for
 * the links from `from` on: which of them comes first may matter then.
 */
export function circle(gen, period, count, from = 0) {
  if (Array.isArray(gen)) {
    const all = gen.map(centsOf), p = centsOf(period), sum = climb(all, from + count) - climb(all, from), turns = Math.round(sum / p);
    const gap = sum - turns * p, last = linkValue(gen, period, from + count, turns), first = linkValue(gen, period, from, 0);
    return { count, turns, gap: Math.abs(gap) < SAME ? 0 : gap, value: div(last, first) };
  }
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
 *
 * Intervals that take turns and are not one chain have a size of step more
 * allowed them, and end at the first note that comes again. They close only
 * after a whole round, so that only such lengths can be `nearest`.
 */
export function chainScales(gen, period, most = 100) {
  if (Array.isArray(gen)) return oneChain(gen, period) ? chainScales(gen[0], period, most) : turnScales(gen, period, most);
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

function turnScales(gens, period, most) {
  const out = [], p = centsOf(period), round = gens.length, notes = chainNotes(gens, period, most + 1).map((x) => x.cents);
  let best = Math.abs(circle(gens, period, round).gap);
  for (let n = 1; n <= most; n++) {
    const again = notes.slice(0, n).some((c) => Math.abs(c - notes[n]) < SAME);
    if (n > 1) {
      const c = circle(gens, period, n), off = Math.abs(c.gap), nearest = n % round === 0 && off < best - SAME;
      if (nearest) best = off;
      const { sizes } = stepSizes(notes.slice(0, n), p);
      if (sizes.length <= round + 1) out.push({ ...c, sizes, nearest });
    }
    if (again) break;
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

/**
 * Intervals that take turns, as an equal tuning of `n` steps to `equave` cents
 * has them: `moves` [{k, error}] as above, and how many of its notes the chain
 * `reaches` before it goes round again.
 */
export function turnsInEqualTuning(gensCents, n, equave) {
  const moves = gensCents.map((c) => { const { k, error } = inEqualTuning(c, n, equave); return { k, error }; });
  const total = moves.reduce((sum, m) => sum + m.k, 0), ring = gcd(mod(total, n), n) || n;
  // Each round begins `total` further on: a ring of its own from every note of the first.
  const starts = new Set();
  let at = 0;
  for (const m of moves) { starts.add(mod(at, ring)); at += m.k; }
  return { moves, reaches: (n / ring) * starts.size };
}
