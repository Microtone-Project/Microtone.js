// Which volume envelope and fade-out each note of an Impulse Tracker instrument
// gets. IT keeps one of each per instrument; Taud has more to say:
//
// - ZONES. Every zone of a key map may have an envelope and a fade-out of its
//   own. Under another zone's, a note that should die away is held for ever.
// - RELEASE (New Note Action 4, engine spec §7.5). A note let go jumps to its
//   envelope's sustain node and plays what follows, wherever the envelope stood.
//   Impulse Tracker's goes on from where it stands (IT_MUSIC.ASM UpdateEnvelope),
//   so a note let go before the sustain node first plays out all the decay it
//   was still in: seconds of it, where Taud is silent at once. No command of
//   IT's moves the envelope of a note that a New Note Action lets go. What IT
//   does have is the fade-out, which starts at the key-off where the envelope
//   has a regular loop (itexport.js fadeAtKeyOff): one that lasts as long as the
//   release would.
//
// A SHAPE is an envelope with a fade-out: {env, fade, waits, out}, `out` the
// fade-out that stands in for a release, or null for the instrument's own. This
// finds the shapes a set of notes is best played with, one of them, two and so
// on, as long as another can be heard; each is an IT instrument, and they share
// their samples.
//
// Everything here is in Impulse Tracker's units: ticks, levels of 0…1, and a
// fade-out of `fade` ÷ 1024 a tick. An envelope is its 82-byte block, and the
// same envelope is the same object.

/** Ticks a note, and its release, are followed for: the longest fade-out there is. */
const HORIZON = 1024;
/** Fade-outs tried: eight to each doubling of their length. */
const FADES = [...new Set(Array.from({ length: 81 }, (_, k) => Math.round(1024 / 2 ** (k / 8))))];
/** …and the root of each one's level by the tick (`apart`), for as long as it lasts. */
const CURVES = FADES.map((fade) =>
  Float64Array.from({ length: Math.min(HORIZON, Math.ceil(1024 / fade) - 1) }, (_, n) => Math.sqrt(1 - ((n + 1) * fade) / 1024)));
/** Envelopes tried for one instrument, the most played first. */
const MOST_ENVELOPES = 16;
/** Another shape has to take away this part of what is off about the notes it
 *  brings nearer, and this much for each of them (`apart`'s units: a note at
 *  full level that ends a tenth of a tick late is 0.1 off). */
const WORTH_PART = 0.1, WORTH = 0.1;

const isOn = (env) => (env[0] & 1) !== 0;
const tickOf = (env, node) => env[7 + 3 * node] | (env[8 + 3 * node] << 8);

/** The tick a held note stands at: the sustain region's end. */
const sustainTick = (env) => tickOf(env, env[5]);

/** Has this envelope a sustain region, and so a release to jump to? */
export const hasRelease = (env) => (env[0] & 5) === 5;

/** Has it a regular loop? Let go, it goes round for ever: no length to go by. */
export const goesRound = (env) => (env[0] & 3) === 3;

/** Where a note held for `hold` ticks stands in its envelope. */
const standsAt = (env, hold) => (hasRelease(env) ? Math.min(hold, sustainTick(env)) : hold);

/** An envelope's level at each of `count` ticks from `from` on, with nothing holding it. */
function levels(env, from, count = HORIZON) {
  const out = new Float64Array(count);
  if (!isOn(env)) return out.fill(1);
  const last = env[1] - 1;
  for (let n = 0, k = 0; n < count; n++) {
    const t = from + n;
    while (k < last && tickOf(env, k + 1) <= t) k++;
    const a = env[6 + 3 * k];
    const span = k < last ? tickOf(env, k + 1) - tickOf(env, k) : 0;
    out[n] = (span === 0 ? a : a + ((env[9 + 3 * k] - a) * (t - tickOf(env, k))) / span) / 64;
  }
  return out;
}

/** …with the key held from the note's start: it stays at the sustain node. */
function heldLevels(env) {
  const out = levels(env, 0);
  if (hasRelease(env)) for (let n = sustainTick(env) + 1; n < HORIZON; n++) out[n] = out[n - 1];
  return out;
}

/** …under a shape's own fade-out, from the key-off or, where that `waits`, from
 *  the envelope's end. */
function faded({ env, fade, waits }, from) {
  const out = levels(env, from);
  if (fade === 0) return out;
  const start = waits && isOn(env) ? Math.max(0, tickOf(env, env[1] - 1) - from) : 0;
  for (let n = start; n < HORIZON; n++) out[n] *= Math.max(0, 1 - ((n - start + 1) * fade) / 1024);
  return out;
}

const roots = (list) => list.map(Math.sqrt);

/** How far apart two notes sound: the squares of the differences, tick by tick,
 *  between the ROOTS of their levels. That is near to loudness. Levels
 *  themselves would let a long quiet tail count for nothing, and that is what
 *  is heard of a note that goes on for too long. */
function apart(a, b) {
  let sum = 0;
  for (let n = 0; n < a.length; n++) sum += (a[n] - b[n]) ** 2;
  return sum;
}

/** Where a note's release starts in its envelope. */
const releaseTick = (note) => (note.lifts ? sustainTick(note.env) : standsAt(note.env, note.hold));

/**
 * A key-off in the middle of a row, which a module can say only on the next one,
 * `late` ticks after: is a cut on the tick itself nearer to it? `note` is as
 * planShapes takes it.
 */
export function cutIsNearer(note, late) {
  if (goesRound(note.env)) return false;
  const wanted = roots(faded(note, releaseTick(note)));
  const has = wanted.map((_, n) => (n >= late ? wanted[n - late]
    : Math.sqrt(levels(note.env, standsAt(note.env, note.hold + n), 1)[0])));
  return apart(wanted, new Float64Array(HORIZON)) < apart(wanted, has);
}

/** Holds this near to each other are one: a 32nd of their length. */
const nearHold = (hold) => {
  const step = hold < 64 ? 1 : 2 ** (Math.floor(Math.log2(hold)) - 5);
  return Math.round(hold / step) * step;
};

/**
 * The shapes for one instrument's notes. `base` is the shape it has anyway.
 * `notes`: {hold (the ticks until it was let go, or over), env, fade, waits (its
 * own zone's), lifts (its key-off jumps to the release), over (it was cut, or
 * nothing let it go: there is no release to hear), fades (a note fade ended it,
 * so its instrument's fade-out has to be its own)}.
 *
 * Null where `base` will do for all. Else a list whose nth is the best to be had
 * with n + 1 shapes: {shapes, of (which one each note gets), gain (on the one
 * before it), off (whether what is left can be heard)}. The first may be `base`
 * alone; every other is worth its number.
 */
export function planShapes(base, notes, most) {
  if (goesRound(base.env) || notes.some((n) => goesRound(n.env))) return null;
  const same = (a, b) => a.env === b.env && a.fade === b.fade && a.waits === b.waits;
  const own = [{ ...base, count: Infinity }];
  for (const n of notes) {
    const shape = own.find((s) => same(s, n));
    if (shape) shape.count++; else own.push({ env: n.env, fade: n.fade, waits: n.waits, count: 1 });
  }
  if (own.length === 1 && !notes.some((n) => n.lifts && !n.over && n.hold < sustainTick(n.env))) return null;
  own.sort((a, b) => b.count - a.count);
  const outer = own.slice(0, MOST_ENVELOPES);

  // Notes alike are weighed once.
  const kinds = new Map();
  for (const n of notes) {
    // (With one envelope for all, only the release can be off.)
    const hold = own.length === 1 ? standsAt(n.env, n.hold) : nearHold(n.hold);
    const key = [hold, own.findIndex((s) => same(s, n)), n.lifts, n.over].join(":");
    const kind = kinds.get(key);
    if (kind) kind.count++; else kinds.set(key, { ...n, hold, count: 1 });
    n.kind = key;
  }
  const list = [...kinds.values()];

  // Every shape there is to choose from: each envelope with its own fade-out,
  // and with each of FADES.
  const outs = notes.some((n) => n.fades) ? [null] : [null, ...FADES];
  const tries = outer.flatMap(({ count: _, ...shape }) => outs.map((out) => ({ ...shape, out })));
  const kept = new Map();
  const once = (key, make) => { if (!kept.has(key)) kept.set(key, make()); return kept.get(key); };
  const idOf = (env) => own.findIndex((s) => s.env === env);
  // How far off a note is by its key-off, `hold` ticks in.
  const heldApart = (a, b, hold) => {
    if (a === b) return 0;
    const sums = once(`held ${idOf(a)} ${idOf(b)}`, () => {
      const [x, y] = [a, b].map((e) => once(`root ${idOf(e)}`, () => roots(heldLevels(e))));
      const out = new Float64Array(HORIZON + 1);
      for (let n = 0; n < HORIZON; n++) out[n + 1] = out[n] + (x[n] - y[n]) ** 2;
      return out;
    });
    return sums[Math.min(hold, HORIZON)];
  };
  // …and after it, with each of `outs`.
  const releaseApart = (kind, shape) => {
    const start = releaseTick(kind), from = standsAt(shape.env, kind.hold);
    const wantedKey = `${own.findIndex((s) => same(s, kind))} ${start}`;
    return once(`${outer.indexOf(shape)} ${from} | ${wantedKey}`, () => {
      const { wanted, rest } = once(`wanted ${wantedKey}`, () => {
        const w = roots(faded(kind, start)), after = new Float64Array(HORIZON + 1);
        for (let n = HORIZON - 1; n >= 0; n--) after[n] = after[n + 1] + w[n] ** 2;
        return { wanted: w, rest: after };
      });
      const level = roots(levels(shape.env, from));
      let end = HORIZON;
      while (end > 0 && level[end - 1] === 0 && wanted[end - 1] === 0) end--;
      return outs.map((out, k) => {
        if (out === null) return apart(wanted, roots(faded(shape, from)));
        const curve = CURVES[k - 1], n = Math.min(curve.length, end);
        let sum = rest[n];
        for (let i = 0; i < n; i++) sum += (wanted[i] - level[i] * curve[i]) ** 2;
        return sum;
      });
    });
  };
  for (const kind of list) {
    kind.off = Float64Array.from(outer.flatMap((shape) => {
      const held = heldApart(kind.env, shape.env, kind.hold);
      return kind.over ? outs.map(() => held) : releaseApart(kind, shape).map((after) => held + after);
    }));
  }

  const near = (chosen) => list.map((kind) => Math.min(...chosen.map((t) => kind.off[t])));
  const total = (offs) => offs.reduce((sum, off, i) => sum + off * list[i].count, 0);
  /** The try that brings notes `offs` off the nearest. */
  const bestBeside = (offs) => {
    let best = 0, least = Infinity;
    for (let t = 0; t < tries.length; t++) {
      let sum = 0;
      for (let i = 0; i < list.length; i++) sum += list[i].count * Math.min(offs[i], list[i].off[t]);
      if (sum < least) { least = sum; best = t; }
    }
    return best;
  };
  const isWorth = (was, is) => {
    let had = 0, has = 0, count = 0;
    was.forEach((off, i) => {
      if (is[i] >= off) return;
      had += off * list[i].count; has += is[i] * list[i].count; count += list[i].count;
    });
    return total(was) - total(is) > WORTH * count && had - has > WORTH_PART * had;
  };

  const none = list.map(() => Infinity), first = bestBeside(none);
  let chosen = [isWorth(near([0]), near([first])) ? first : 0];
  const plans = [chosen];
  while (plans.length < Math.min(most, tries.length)) {
    const was = near(chosen);
    let next = [...chosen, bestBeside(was)];
    // Each is chosen again beside the others, until none changes.
    for (let round = 0; round < 4; round++) {
      const before = next.join();
      for (let i = 0; i < next.length; i++) {
        const others = next.filter((_, j) => j !== i), t = bestBeside(near(others));
        if (total(near([...others, t])) < total(near(next))) next = next.map((v, j) => (j === i ? t : v));
      }
      if (next.join() === before) break;
    }
    if (!isWorth(was, near(next))) break;
    plans.push(chosen = next);
  }
  if (plans.length === 1 && chosen[0] === 0) return null;
  return plans.map((picks, i) => {
    const offs = near(picks);
    const which = new Map([...kinds].map(([key, kind]) => [key, picks.reduce((b, t, j) => (kind.off[t] < kind.off[picks[b]] ? j : b), 0)]));
    return {
      shapes: picks.map((t) => tries[t]), of: notes.map((n) => which.get(n.kind)),
      gain: i === 0 ? 0 : total(near(plans[i - 1])) - total(offs), off: total(offs) > WORTH * notes.length,
    };
  });
}
