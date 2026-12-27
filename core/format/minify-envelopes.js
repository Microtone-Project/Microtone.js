// A minified archive's cut windows play under the curves their one long loop
// came with (minify-loop.js): a volume curve that gives the recording's level
// back by the clock and, where the loop needs one, a low-pass cutoff that
// darkens as the recording did. Here those curves are laid onto the program:
// each record or patch that plays such a window keeps its OWN envelope —
// attack, decay, sustain level, its own filter — multiplied by the curve
// (volume) or under it (cutoff: the lower of the two), so the program sounds
// as it did, but for what the cut took. A record and its patches stay
// independent: a patch carries a block of its own exactly where it differs
// from its record's.
//
// The engine's walkers (TAUD_ENGINE_SPEC.md §7): a volume envelope freezes at
// its first node of zero duration; a pitch/filter envelope skips such nodes,
// so it is written out to node 24. An envelope this cannot follow — a LOOP
// wrap, a sustain region of more than one node — is replaced by the curve
// alone, as the ten-second decay replaced every envelope before.
//
// A curve runs by the clock and has no sustain, so an envelope laid under one
// loses its release (the nodes after the sustain node: midi2taud's release
// leg). The record or patch takes a volume fadeout in its place, as long as
// that release takes to fall 20 dB (releaseFadeSeconds).

import { MINIFLOAT_LUT } from "../engine/minifloat.js";
import { nearestMinifloat, roundEven, synthDecayVolEnv } from "./samplefit.js";
import { lowered } from "./sample-gain.js";

const BLOCK = 54;                      // LOOP word, SUSTAIN word, 25 nodes
const PRESENT = 0x2000, WRAP = 0x20, CARRY = 0x40, ROLE_FILTER = 0x80;
const FILTER_LIFT = 10 ** (-1.5 / 20); // the SoundFont filter's passband stands 1.5 dB above unity (engine spec §9.2)
const MF_MAX = MINIFLOAT_LUT[255];
const SLOTS = [{ loop: 19, sus: 193, nodes: 121 }, { loop: 197, sus: 199, nodes: 201 }];

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const same = (a, b) => (a === null || b === null ? a === b : a.length === b.length && a.every((x, k) => x === b[k]));

// ---------------------------------------------------------------- blocks

function recordVol(r) {
  const b = new Uint8Array(BLOCK);
  b[0] = r[15]; b[1] = r[16]; b[2] = r[189]; b[3] = r[190];
  b.set(r.subarray(21, 71), 4);
  return b;
}
function setRecordVol(r, b) { r[15] = b[0]; r[16] = b[1]; r[189] = b[2]; r[190] = b[3]; r.set(b.subarray(4, BLOCK), 21); }
function slotBlock(r, s) {
  const b = new Uint8Array(BLOCK);
  w16(b, 0, u16(r, s.loop)); w16(b, 2, u16(r, s.sus));
  b.set(r.subarray(s.nodes, s.nodes + 50), 4);
  return b;
}
function setSlotBlock(r, s, b) { w16(r, s.loop, u16(b, 0)); w16(r, s.sus, u16(b, 2)); r.set(b.subarray(4, BLOCK), s.nodes); }
/** The record's slot playing the filter role, or null. */
const filterSlot = (r) => SLOTS.find((s) => (u16(r, s.loop) & (PRESENT | ROLE_FILTER)) === (PRESENT | ROLE_FILTER)) ?? null;

/** A patch as its common bytes and blocks (TAUD_FILE_FORMAT.md §9.11: on the wire x, v, p, f, P, s). */
function patchParts(p) {
  const out = { head: p.slice(0, 31) };
  let at = 31;
  for (const [bit, name, size] of [[0x80, "x", 15], [0x02, "v", BLOCK], [0x04, "p", BLOCK], [0x08, "f", BLOCK], [0x10, "P", BLOCK]]) {
    if (p[0] & bit) { out[name] = p.slice(at, at + size); at += size; } else out[name] = null;
  }
  out.s = p.slice(at);
  return out;
}
function joinPatch(q) {
  const blocks = [q.x, q.v, q.p, q.f, q.P].filter(Boolean);
  const out = new Uint8Array(31 + blocks.reduce((n, b) => n + b.length, 0) + q.s.length);
  out.set(q.head, 0);
  out[0] = (q.head[0] & ~(0x80 | 0x02 | 0x04 | 0x08 | 0x10)) | (q.x ? 0x80 : 0) | (q.v ? 0x02 : 0) | (q.p ? 0x04 : 0) | (q.f ? 0x08 : 0) | (q.P ? 0x10 : 0);
  let at = 31;
  for (const b of blocks) { out.set(b, at); at += b.length; }
  out.set(q.s, at);
  return out;
}

// ---------------------------------------------------------------- envelopes as functions of time (key held)

/** A volume envelope as [[seconds, 0…1]…], held after the last; null where it wraps. */
function volumePoints(b, unit) {
  const loop = u16(b, 0), sus = u16(b, 2);
  if (!(loop & PRESENT)) return [[0, 1]];
  if (loop & WRAP) return null;
  const hold = sus & WRAP ? [(sus >> 8) & 31, sus & 31] : null;
  if (hold && hold[0] !== hold[1]) return null;
  const pts = [];
  let t = 0;
  for (let k = 0; k < 25; k++) {
    pts.push([t, Math.min(1, b[4 + 2 * k] / unit)]);
    const d = MINIFLOAT_LUT[b[5 + 2 * k]];
    if ((hold && k === hold[0]) || d === 0 || k === 24) break;
    t += d;
  }
  return pts;
}

const LEG_LAG_SEC = 0.01;              // samplefit.py's

/** samplefit.py release_fade_seconds: the fade that stands for the release a
 *  volume envelope has of its own, the nodes after the one its sustain holds —
 *  the time it takes to fall 20 dB — or null where it has none. */
export function releaseFadeSeconds(b) {
  const sus = u16(b, 2), v = (n) => b[4 + 2 * n], d = (n) => MINIFLOAT_LUT[b[5 + 2 * n]];
  let k = sus & 31;
  if (!(u16(b, 0) & PRESENT) || !(sus & WRAP) || ((sus >> 8) & 31) !== k || v(k) === 0 || d(k) === 0) return null;
  const goal = v(k) / 10;
  let t = 0;
  while (k < 24 && d(k) !== 0) {
    if (v(k + 1) <= goal) return LEG_LAG_SEC + t + d(k) * (v(k) - goal) / (v(k) - v(k + 1));
    t += d(k);
    k++;
  }
  return v(k) ? null : LEG_LAG_SEC + t;
}

/** A record and its patches (inst.js parsePatchesBlob's) with every release
 *  their envelopes have of their own made a volume fadeout, written for `bpm`:
 *  for whoever is about to set the fadeouts. The envelopes then hold at their
 *  sustain nodes. In place; a patch that inherited a fadeout it now differs
 *  from gets an extra block. */
export function releasesToFades(rec, zones, bpm) {
  const recBlock = recordVol(rec), recStored = () => rec[172] | ((rec[173] & 0x0f) << 8);
  const zoneBlock = (z) => {
    const b = new Uint8Array(BLOCK);
    w16(b, 0, z.volEnvLoop); w16(b, 2, z.volEnvSustain);
    z.volEnv.forEach((n, k) => { b[4 + 2 * k] = n.value; b[5 + 2 * k] = n.offset; });
    return b;
  };
  const stepOf = (b) => { const s = releaseFadeSeconds(b); return s === null ? null : fadeStored(Math.max(0.02, s), bpm); };
  const recStep = stepOf(recBlock);
  const steps = zones.map((z) => (z.volEnv ? stepOf(zoneBlock(z)) : recStep) ?? (z.hasExtra ? z.fadeoutStep : recStored()));
  if (recStep !== null) {
    rec[22 + 2 * (recBlock[2] & 31)] = 0;
    rec[172] = recStep & 0xff; rec[173] = (rec[173] & 0xf0) | (recStep >> 8);
  }
  zones.forEach((z, k) => {
    if (z.volEnv && stepOf(zoneBlock(z)) !== null) z.volEnv[z.volEnvSustain & 31].offset = 0;
    if (z.hasExtra) z.fadeoutStep = steps[k];
    else if (steps[k] !== recStored()) {
      const f = recordFilter(rec);
      Object.assign(z, { hasExtra: true, fadeoutStep: steps[k], filterSfMode: f.sf, extraCutoff: f.cutoff, extraResonance: f.res, extraInitialAttenOctet: rec[251] });
    }
  });
}

/** The fadeout that completes in `seconds` at `bpm` (tsar.js fadeStored). */
const fadeStored = (seconds, bpm) => Math.min(4095, Math.max(1, roundEven(2560 / (seconds * bpm))));

/** A pitch/filter envelope's value (0…1, node ÷ 255) as [[seconds, value]…]; null where it wraps. */
function filterPoints(b) {
  const loop = u16(b, 0), sus = u16(b, 2);
  if (loop & WRAP) return null;
  const hold = sus & WRAP ? [(sus >> 8) & 31, sus & 31] : null;
  if (hold && hold[0] !== hold[1]) return null;
  const v = (k) => b[4 + 2 * k] / 255, d = (k) => MINIFLOAT_LUT[b[5 + 2 * k]];
  const stop = (k) => k === 24 || (hold && k === hold[0]);
  let k = 0;
  while (d(k) === 0 && !stop(k)) k++;
  const pts = [[0, v(k)]];
  let t = 0;
  while (!stop(k)) {
    t += d(k); k++;
    pts.push([t, v(k)]);
    while (d(k) === 0 && !stop(k)) { k++; pts.push([t, v(k)]); }
  }
  return pts;
}

/** Piecewise-linear [[t, v]…] at t, held beyond either end. */
function at(pts, t) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [t1, v1] = pts[i];
    if (t <= t1) {
      const [t0, v0] = pts[i - 1];
      return t1 > t0 ? v0 + (v1 - v0) * (t - t0) / (t1 - t0) : v1;
    }
  }
  return pts[pts.length - 1][1];
}

/** f sampled at every breakpoint of the curves and between them (a product of lines is no line). */
function sample(curves, f) {
  const ts = [...new Set(curves.flatMap((c) => c.map(([t]) => t)))].sort((a, b) => a - b);
  const dense = [];
  for (let i = 0; i < ts.length; i++) {
    dense.push(ts[i]);
    if (i + 1 < ts.length) for (let q = 1; q < 4; q++) dense.push(ts[i] + (ts[i + 1] - ts[i]) * q / 4);
  }
  return dense.map((t) => [t, f(t)]);
}

/** Errors nearer than this are one error. Points on a straight line miss by
 *  nothing but rounding, and the last digit of Math.exp or Math.log10 is each
 *  browser's own: left to choose, it gives every host other nodes. */
const SAME_ERROR = 1e-9;

/** At most `max` points of `pts`, dropping the one that matters least each
 *  time (by `err`; the first of equals) — never one that would leave a step
 *  longer than a node can last. */
function simplify(pts, max, err) {
  const p = [];
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
      const n = Math.ceil((t1 - t0) / (0.98 * MF_MAX));
      for (let q = 1; q < n; q++) p.push([t0 + (t1 - t0) * q / n, v0 + (v1 - v0) * q / n]);
    }
    p.push(pts[i]);
  }
  // runs of equal value collapse first
  for (let i = p.length - 2; i > 0; i--) if (p[i][1] === p[i - 1][1] && p[i][1] === p[i + 1][1]) p.splice(i, 1);
  while (p.length > max) {
    let bi = -1, be = Infinity;
    for (let i = 1; i < p.length - 1; i++) {
      const [t0, v0] = p[i - 1], [t1, v1] = p[i], [t2, v2] = p[i + 1];
      if (t2 - t0 > 0.98 * MF_MAX) continue;
      const e = err(v1, t2 > t0 ? v0 + (v2 - v0) * (t1 - t0) / (t2 - t0) : v2);
      if (e < be - SAME_ERROR) { be = e; bi = i; }
    }
    if (bi < 0) break;
    p.splice(bi, 1);
  }
  return p;
}

/** Points (simplify's) → at most 25 nodes [value byte, minifloat], the
 *  durations chosen so the times stay where they were (each rounding carried
 *  into the next). */
function nodesOf(pts, toByte, padTo25) {
  const p = pts.slice(0, 25);
  const nodes = [];
  let clock = 0;
  for (let i = 0; i < p.length; i++) {
    let mf = 0;
    if (i + 1 < p.length) {
      mf = Math.max(1, nearestMinifloat(p[i + 1][0] - clock));
      clock += MINIFLOAT_LUT[mf];
    }
    nodes.push([toByte(p[i][1]), mf]);
  }
  while (padTo25 && nodes.length < 25) nodes.push([nodes[nodes.length - 1][0], 0]);
  return nodes.slice(0, 25);
}

function block(loopWord, nodes) {
  const b = new Uint8Array(BLOCK);
  w16(b, 0, loopWord);
  nodes.forEach(([v, mf], k) => { b[4 + 2 * k] = v; b[5 + 2 * k] = mf; });
  return b;
}

const dB = (a, b) => Math.abs(20 * Math.log10((a + 0.004) / (b + 0.004)));

/** The volume envelope `b` (in `unit`s) times the curve [[s, level]…]; null
 *  `b` = none of its own. */
function mergeVolume(b, unit, curve, lift) {
  const own = b ? volumePoints(b, unit) : [[0, 1]];
  const mine = curve.map(([t, v]) => [t, v * lift]);
  const pts = own ? sample([own, mine], (t) => Math.min(1, at(own, t) * at(mine, t))) : mine.map(([t, v]) => [t, Math.min(1, v)]);
  const kept = simplify(pts, 25, dB);
  return { block: block(PRESENT | (b ? u16(b, 0) & CARRY : 0), nodesOf(kept, (v) => Math.max(0, Math.min(unit, Math.round(v * unit))), false)), replaced: !own };
}

/** A filter as { sf, cutoff, res, env } — cutoff and resonance in the mode's
 *  units, `env` the filter-role block or null — under the cutoff curve
 *  [[s, cents]…]. → { filter, lift } where `lift` says the voice had no
 *  filter before (its level then owes the filter's passband), or null where
 *  an ImpulseTracker-units filter is already on (the two do not compose). */
function mergeFilter(f, curve) {
  const on = f.sf ? f.cutoff < 0xffff : f.cutoff < 255;
  if (on && !f.sf) return null;
  let own = null;                                   // the voice's cutoff in cents over time
  if (on) {
    const env = f.env ? filterPoints(f.env) : null;
    own = env ? env.map(([t, v]) => [t, f.cutoff * v]) : [[0, f.cutoff]];
  }
  const pts = own ? sample([own, curve], (t) => Math.min(at(own, t), at(curve, t))) : curve.slice();
  const base = Math.min(0xfffe, Math.max(...pts.map(([, c]) => c)));
  const kept = simplify(pts, 25, (a, b) => Math.abs(a - b) / 100);
  const env = block(PRESENT | ROLE_FILTER, nodesOf(kept, (c) => Math.max(1, Math.min(255, Math.round(255 * c / base))), true));
  return { filter: { sf: true, cutoff: base, res: on ? f.res : 0, env }, lift: !on };
}

let decayCache = null;
function decayBlock() {
  if (decayCache) return decayCache;
  const env = synthDecayVolEnv(10.0);
  const b = new Uint8Array(BLOCK);
  w16(b, 0, env.loop); w16(b, 2, env.sustain);
  env.nodes.forEach(([v, o], k) => { b[4 + 2 * k] = v; b[5 + 2 * k] = o; });
  return (decayCache = b);
}

// ---------------------------------------------------------------- a program

const recordFilter = (r) => {
  const sf = (r[173] & 0x10) !== 0, s = filterSlot(r);
  return { sf, cutoff: sf ? (r[182] << 8) | r[252] : r[182], res: sf ? (r[183] << 8) | r[253] : r[183], env: s ? slotBlock(r, s) : null };
};
function setRecordFilter(r, f) {
  r[173] = (r[173] & 0x0f) | 0x10;
  r[182] = f.cutoff >> 8; r[252] = f.cutoff & 0xff; r[183] = f.res >> 8; r[253] = f.res & 0xff;
  // the filter role's slot: its own, else an absent one (a record whose two slots both play pitch is no record)
  const s = filterSlot(r) ?? SLOTS.find((q) => !(u16(r, q.loop) & PRESENT));
  if (s) setSlotBlock(r, s, f.env);
}
const sameFilter = (a, b) => a.sf === b.sf && a.cutoff === b.cutoff && a.res === b.res && same(a.env, b.env);

/**
 * Lays the curves onto a program's records and patches, in place.
 * @param records Map(slot → 256-byte record)
 * @param entries [{slot, patches: [{k, bytes}]}] (Ixmp), bytes replaced
 * @param recCurve Map(slot → curve), patchCurve Map(patch object → curve):
 *        a curve is { volume, cutoff } (minify-loop.js), or { decay: true }
 *        for a window cut the old way (the ten-second decay replaces the
 *        envelope)
 * @param fades the program's IFdt entries (parseFadeTimes)
 * @param tempo the BPM the records' fadeouts are written for
 * @returns { fades: entries to add (a patch that takes a fadeout of its own
 *          from its record takes its time with it; one whose release was in
 *          its envelope gets one), notes: [string] }
 */
export function layCurves(records, entries, recCurve, patchCurve, fades, tempo) {
  const notes = [], addFades = [];
  const recFadeSec = new Map(), patchHasFade = new Set();
  for (const f of fades) {
    if (f.patch === null) { if (!recFadeSec.has(f.slot)) recFadeSec.set(f.slot, f.seconds); }
    else patchHasFade.add(`${f.slot}:${f.patch}`);
  }
  /** The fade of a voice laid under a curve: its own, or its lost release's. */
  const fadeOf = (volBlock, own) => {
    const s = volBlock ? releaseFadeSeconds(volBlock) : null;
    if (s === null) return own;
    const seconds = Math.fround(Math.max(0.02, s));     // as an archive keeps it (IFdt)
    return { stored: fadeStored(seconds, tempo), seconds };
  };
  const unitOf = (r) => (r && (r[14] & 0x40) ? 255 : 63);
  const vol = (b, unit, c) => {
    if (c.decay) return decayBlock();
    const m = mergeVolume(b, unit, c.volume, c.lift);
    if (m.replaced) notes.push("an envelope that wraps: replaced by the loop's curve");
    return m.block;
  };
  const filt = (f, c) => {
    if (c.decay || !c.cutoff) return { f, lift: 1 };
    const m = mergeFilter(f, c.cutoff);
    if (!m) { notes.push("an ImpulseTracker filter already on: the loop's filter left out"); return { f, lift: 1 }; }
    return { f: m.filter, lift: m.lift ? FILTER_LIFT : 1 };
  };

  // the records first: what their patches inherit, before and after
  const before = new Map(), after = new Map();
  for (const [slot, r] of records) {
    if ((r[3] & 0x80) !== 0) continue;             // a metainstrument plays no sample of its own
    const b = { vol: recordVol(r), filter: recordFilter(r), fade: { stored: r[172] | ((r[173] & 0x0f) << 8), seconds: recFadeSec.get(slot) } };
    before.set(slot, b);
    const c = recCurve.get(slot);
    if (!c) { after.set(slot, b); continue; }
    const { f, lift } = filt(b.filter, c);
    const a = { vol: vol(b.vol, unitOf(r), { ...c, lift }), filter: f, fade: fadeOf(b.vol, b.fade) };
    setRecordVol(r, a.vol);
    if (a.fade !== b.fade) {
      r[172] = a.fade.stored & 0xff; r[173] = (r[173] & 0xf0) | (a.fade.stored >> 8);
      addFades.push({ slot, patch: null, seconds: a.fade.seconds });
    }
    if (f !== b.filter) setRecordFilter(r, f);
    after.set(slot, a);
  }
  const none = { vol: null, filter: { sf: false, cutoff: 255, res: 255, env: null }, fade: { stored: 0 } };
  for (const e of entries) {
    const r = records.get(e.slot);
    const rb = before.get(e.slot) ?? none, ra = after.get(e.slot) ?? none;
    for (const p of e.patches) {
      const c = patchCurve.get(p);
      if (!c && rb === ra) continue;
      const q = patchParts(p.bytes);
      const own = {
        vol: q.v ?? rb.vol,
        filter: q.x ? { sf: (q.x[0] & 1) !== 0, cutoff: u16(q.x, 10), res: u16(q.x, 12), env: q.f ?? rb.filter.env } : { ...rb.filter, env: q.f ?? rb.filter.env },
        fade: q.x ? { stored: u16(q.x, 8) } : rb.fade,
      };
      let next = own;
      if (c) {
        const { f, lift } = filt(own.filter, c);
        next = { vol: vol(own.vol, unitOf(r), { ...c, lift }), filter: f, fade: fadeOf(own.vol, own.fade) };
      }
      q.v = same(next.vol, ra.vol) ? null : next.vol;
      if (!sameFilter(next.filter, ra.filter) || q.x || next.fade.stored !== ra.fade.stored) {
        const fresh = !q.x;
        if (fresh) {
          // a block of its own: the fadeout and attenuation it inherited go with it
          q.x = new Uint8Array(15);
          if (r) q.x[14] = r[251];
        }
        if (fresh || next.fade !== own.fade) {
          w16(q.x, 8, next.fade.stored);
          if (next.fade.seconds !== undefined && !patchHasFade.has(`${e.slot}:${p.k}`)) addFades.push({ slot: e.slot, patch: p.k, seconds: next.fade.seconds });
        }
        q.x[0] = (q.x[0] & ~1) | (next.filter.sf ? 1 : 0);
        w16(q.x, 10, next.filter.cutoff); w16(q.x, 12, next.filter.res);
      }
      // the filter role: its own block where it differs from the record's (an absent one says "none")
      q.f = same(next.filter.env, ra.filter.env) ? null : (next.filter.env ?? new Uint8Array(BLOCK));
      p.bytes = joinPatch(q);
    }
  }
  return { fades: addFades, notes: [...new Set(notes)] };
}

/**
 * Takes back the gains a program's samples were raised by (sample-gain.js,
 * TAUD_SOUND_ARCHIVE.md §8.1): each record's and patch's initial attenuation
 * lowered by its sample's. A patch that played its record's attenuation and
 * now differs from it gets an `x` block of its own: the record's fadeout,
 * filter and the lowered attenuation, its fadeout time with it (as layCurves
 * gives one). In place.
 * @param records Map(slot → 256-byte record)
 * @param entries [{slot, patches: [{k, bytes}]}] (Ixmp), bytes replaced
 * @param recGain Map(slot → eighths), patchGain Map(patch object → eighths):
 *        the gain of what each plays; a player not named (or null: its
 *        sample is silent) is left as it is
 * @param fades the program's IFdt entries (parseFadeTimes), and any added
 * @returns the IFdt entries to add: [{slot, patch, seconds}]
 */
export function lowerAttenuation(records, entries, recGain, patchGain, fades) {
  const recFadeSec = new Map(), patchHasFade = new Set();
  for (const f of fades) {
    if (f.patch === null) { if (!recFadeSec.has(f.slot)) recFadeSec.set(f.slot, f.seconds); }
    else patchHasFade.add(`${f.slot}:${f.patch}`);
  }
  const old = new Map();
  for (const [slot, r] of records) {
    old.set(slot, r[251]);
    const g = recGain.get(slot);
    if (g) r[251] = lowered(r[251], g);
  }
  const add = [];
  for (const e of entries) {
    const r = records.get(e.slot);
    const recOld = old.get(e.slot) ?? 0, recNew = r ? r[251] : 0;
    for (const p of e.patches) {
      const g = patchGain.get(p);
      if (g === undefined || g === null) continue;
      const q = patchParts(p.bytes);
      if (q.x) {
        if (g) { q.x[14] = lowered(q.x[14], g); p.bytes = joinPatch(q); }
        continue;
      }
      const octet = lowered(recOld, g);
      if (octet === recNew || !r) continue;
      const f = recordFilter(r);
      q.x = new Uint8Array(15);
      q.x[0] = f.sf ? 1 : 0;
      w16(q.x, 8, r[172] | ((r[173] & 0x0f) << 8)); w16(q.x, 10, f.cutoff); w16(q.x, 12, f.res);
      q.x[14] = octet;
      p.bytes = joinPatch(q);
      const sec = recFadeSec.get(e.slot);
      if (sec !== undefined && !patchHasFade.has(`${e.slot}:${p.k}`)) add.push({ slot: e.slot, patch: p.k, seconds: sec });
    }
  }
  return add;
}
