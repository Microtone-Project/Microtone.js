// A program of a Taud Sound Archive with its CONTROLLERS in it (item 422;
// TAUD_SOUND_ARCHIVE.md §9.7): before the program is read loose and fitted
// (core/format/tsar.js programBanks, its `prepare`), what the archive keeps of
// its source's controllers is compiled to what a project plays them with — the
// `IMod` section (TAUD_FILE_FORMAT.md §9.25).
//
//   - Its CONTROLLER LAYERS (`ICtl`, §7.10) become layers: the program's own
//     instrument, where it is a plain one, moves to the auxiliary bin and
//     instrument 1 becomes the Layered metainstrument over it and them. Each
//     layer's conditions — and those of the program's own zones, a piano's
//     pedal-up samples (`hicc64=63`), read from the sources' own words — become
//     conditions of the instrument it plays. What sounds as a note is let go
//     goes to the release instrument (`IRel`) the same way, and what a
//     controller's move sounds becomes a layer with a trigger.
//   - Its MODULATIONS — a SoundFont zone's modulators with the two default
//     ones of §8.4 that move the vibrato, an SFZ region's `*_onccN`, an EXS24
//     matrix's LFO by the wheel — become routes, relative to where the
//     controller rests: the archive's instruments are built at rest.
//
// Only the controllers a note command sets take part: the modulation wheel (CC
// 1), the breath controller (CC 2), the foot (CC 4) and the sustain pedal (CC
// 64), and aftertouch. Any other stands at its rest for ever, so a layer it
// holds off is left out, as it was before.
//
// An import's step, and only where it is asked for (tsarBank's `controllers`):
// Motif builds and MIDI conversions read a program as they always did.

import { splitIxmp, joinIxmp, parseControlLayers, parseSourceZones, TSAR_CTL_NOTE, TSAR_CTL_RELEASE, TSAR_CTL_MOVE,
  TSAR_CTL_SRC_CC } from "../../core/format/tsar.js";
import { parseReleaseSection, buildReleaseSection, releaseGuard } from "../../core/format/release-section.js";
import {
  IMOD_FOURCC, CTL_MODULATION, CTL_BREATH, CTL_AFTERTOUCH, CTL_FOOT, CTL_SUSTAIN,
  MOD_CONDITION, MOD_PITCH, MOD_VIBRATO, MOD_VOLUME, MOD_PAN, MOD_CUTOFF, MOD_RESONANCE, MOD_GAIN,
  CURVE_LINEAR, CURVE_CONCAVE, CURVE_REVERSED, CURVE_BIPOLAR,
  makeModItem, buildInstModSection, instModGuard, volumesOf,
} from "../../core/format/inst-mod-section.js";
import {
  META_MAX_LAYERS, TaudInst, PATCH_VOL8, ZONE_VOL_MAX, volLow, volHigh, splitVolRange, parsePitchExtSection,
} from "../../core/engine/inst.js";
import { IPIT_FOURCC, pitchExtEntry, buildPitchExtSection } from "../../core/format/pitch-ext-section.js";

const CC_SOURCE = new Map([[1, CTL_MODULATION], [2, CTL_BREATH], [4, CTL_FOOT], [64, CTL_SUSTAIN]]);
const FIRST_AUX = 256, SLOTS = 1024;
/** The sections whose entries start with an instrument number, and how long
 *  an entry is. */
const SLOT_TABLES = { IFdt: 8, IVbt: 12, IFld: 4, IGeo: 24 };

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const w16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >> 8) & 0xff; };
const isMeta = (r) => (r[3] & 0x80) !== 0;
const isLayered = (r) => isMeta(r) && r[0] >> 4 === 0;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A program (tsar.js readProgram's) with its controllers in it: the same one
 *  where it has none, or is not one this can take them into. */
export function controllerProgram(prog) {
  const sec = (fourcc) => prog.sections.find((s) => s.fourcc === fourcc)?.payload ?? null;
  const top = prog.records.find((r) => r.slot === 1)?.bytes;
  // A layered program with extended pitches would need its table's extensions
  // extended too; nothing writes one beside controller layers.
  if (!top || (isMeta(top) && (!isLayered(top) || sec("IPit")))) return prog;
  const isrc = sec("ISrc");
  const zones = isrc ? parseSourceZones(isrc) : [];
  const src = readSources(zones);

  // ── the layers, by what the lane's controllers can do to them ──
  const layers = [];
  const ictl = sec("ICtl");
  const recordOf = new Map(prog.records.map((r) => [r.slot, r.bytes]));
  const leavesOf = (slot) => (isLayered(recordOf.get(slot)) ? layerSlots(recordOf.get(slot)) : [slot]);
  const ofLayers = new Set();
  for (const l of ictl ? parseControlLayers(ictl) : []) {
    if (l.owner !== 1 || !recordOf.has(l.slot)) continue;
    for (const s of [l.slot, ...leavesOf(l.slot)]) ofLayers.add(s);
    const conds = src.conditions(l.conds);
    if (conds && (l.how !== TSAR_CTL_MOVE || conds.some((c) => c.trigger))) layers.push({ ...l, conds });
  }

  // ── what the program's own instruments, and all of them, hear ──
  const items = new Map();           // slot → [item]
  const add = (slot, list) => { if (list.length) items.set(slot, [...(items.get(slot) ?? []), ...list.map(makeModItem)]); };
  const ixmp = sec("Ixmp");
  const patches = new Map((ixmp ? splitIxmp(ixmp) : []).map((e) => [e.header[0] | ((e.header[3] & 0x03) << 8), e.patches]));
  const bySlot = new Map();
  for (const z of zones) {
    if (z.slot === 0 || !z.zone) continue;
    if (!bySlot.has(z.slot)) bySlot.set(z.slot, []);
    bySlot.get(z.slot).push(z);
  }
  for (const [slot, list] of bySlot) {
    const r = recordOf.get(slot);
    if (!r || isMeta(r)) continue;
    // a controller layer's own conditions are the layer's (ICtl's)
    if (!ofLayers.has(slot)) add(slot, scoped(list, patches.get(slot), (z) => src.conditions(src.gates(z)) ?? []));
    add(slot, scoped(list, patches.get(slot), (z) => src.routes(z)));
  }
  for (const l of layers) {
    // a trigger strikes at the pitch its sample is recorded at, inside its range
    const conds = l.conds.map((c) => (c.trigger ? { ...c, param: strikeNote(bySlot.get(leavesOf(l.slot)[0]), patches.get(leavesOf(l.slot)[0])) } : c));
    for (const s of leavesOf(l.slot)) add(s, conds);
  }

  const notes = layers.filter((l) => l.how === TSAR_CTL_NOTE || l.how === TSAR_CTL_MOVE);
  const lets = layers.filter((l) => l.how === TSAR_CTL_RELEASE);
  // A condition is a layer's or a release instrument's: a plain instrument
  // that has one of its own (silent under the pedal, say) becomes a layer.
  const gated = !isMeta(top) && (items.get(1) ?? []).some((i) => i.kind === MOD_CONDITION);
  const layer = !isMeta(top) && (notes.length > 0 || gated);
  if (items.size === 0 && layers.length === 0) return prog;

  // ── the slots: the program's own instrument first in the auxiliary bin, so
  // its samples keep their place in the pool (§9.4) and in SNam ──
  const last = Math.max(FIRST_AUX - 1, ...recordOf.keys());
  if (last + 3 >= SLOTS) return prog;
  const to = (s) => (!layer ? s : s === 1 ? FIRST_AUX : s >= FIRST_AUX ? s + 1 : s);
  const records = new Map([...recordOf].map(([s, r]) => {
    const b = Uint8Array.from(r);
    if (isMeta(b) && (b[0] >> 4 === 0 || b[0] >> 4 === 4)) for (let n = 0, o = 4; n < b[1]; n++, o += 10) setLayerSlot(b, o, to(layerSlot(b, o)));
    return [to(s), b];
  }));
  const names = new TextDecoder().decode(sec("INam") ?? new Uint8Array(0)).split("\x1e");
  const named = [];
  names.forEach((n, s) => { if (n) named[to(s)] = n; });
  const heard = new Map([...items].map(([s, l]) => [to(s), l]));
  let next = last + (layer ? 2 : 1);

  const own = named[FIRST_AUX] ?? "";
  if (layer) {
    named[1] = own;
    named[FIRST_AUX] = own + label(heard.get(FIRST_AUX));
    records.set(1, metaRecord((top[14] & 0x10) !== 0));
    addLayer(records.get(1), FIRST_AUX, records.get(FIRST_AUX));
  }
  // …and each layer only where its zones are: past them its record's own
  // sample would sound, as a plain instrument's does
  const range = (slot) => layerRange(bySlot.get(slot), patches.get(slot), src);
  for (const l of notes) if (!addLayer(records.get(1), to(l.slot), records.get(to(l.slot)), range(l.slot))) break;

  const rel = parseReleaseSection(sec("IRel"));
  const release = rel.get(1) ? { ...rel.get(1), release: to(rel.get(1).release) } : null;
  let releases = release;
  if (lets.length > 0) {
    // one release instrument to a note: the program's own, and these, its layers
    const at = next++;
    const r = metaRecord(false);
    if (release && isMeta(records.get(release.release))) r.set(records.get(release.release));
    else if (release) addLayer(r, release.release, records.get(release.release));
    for (const l of lets) if (!addLayer(r, to(l.slot), records.get(to(l.slot)), range(l.slot))) break;
    records.set(at, r);
    named[at] = `${named[1] ?? ""} (release)`;
    releases = { release: at, flags: release?.flags ?? lets[0].flags, decay: release?.decay ?? lets[0].decay };
  }
  for (let s = 0; s < named.length; s++) named[s] ??= "";
  const irel = releases ? buildReleaseSection(new Map([[1, { ...releases, guard: releaseGuard(named[1], named[releases.release] ?? "") }]])) : null;
  const imod = buildInstModSection(new Map([...heard].map(([s, l]) => [s, { guard: instModGuard(named[s] ?? ""), items: l }])));

  const sections = [];
  const put = { INam: new TextEncoder().encode(named.join("\x1e")), IRel: irel, [IMOD_FOURCC]: imod };
  for (const s of prog.sections) {
    if (s.fourcc === "ICtl") continue;
    if (s.fourcc in put) { if (put[s.fourcc]) sections.push({ ...s, payload: put[s.fourcc] }); delete put[s.fourcc]; continue; }
    sections.push(layer ? { ...s, payload: moved(s, to) } : s);
  }
  for (const [fourcc, payload] of Object.entries(put)) if (payload) sections.push({ fourcc, payload });
  addLayerVolumes(sections, records);
  return {
    ...prog, sections, lead: layer ? FIRST_AUX : 1, nameRest: layers.length > 0,
    records: [...records].sort((a, b) => a[0] - b[0]).map(([slot, bytes]) => ({ slot, bytes })),
  };
}

// ── records ─────────────────────────────────────────────────────────────────

const layerSlot = (r, o) => r[o] | (((r[o + 8] >> 6) & 3) << 8);
function setLayerSlot(r, o, s) { r[o] = s & 0xff; r[o + 8] = (r[o + 8] & 0x3f) | ((s >> 8) << 6); }
const layerSlots = (r) => Array.from({ length: r[1] }, (_, n) => layerSlot(r, 4 + 10 * n));

/** A Layered metainstrument with no layer yet. */
function metaRecord(percussion) {
  const r = new Uint8Array(256);
  r[0] = percussion ? 0x02 : 0;
  r[2] = r[3] = 0xff;
  return r;
}

/** Every pitch, every volume: a range as [low, high] of each, volumes 0…255. */
const WHOLE = [0, 0xffff, 0, ZONE_VOL_MAX];

/** What the layers this file lays take of `IPit` (§9.18): record → a volume byte
 *  an entry. */
const layerVolumes = new WeakMap();

/** …as entries of the program's `IPit` section, beside those it has. */
function addLayerVolumes(sections, records) {
  const fine = [...records].filter(([, r]) => layerVolumes.get(r)?.some((v) => v !== 0));
  if (fine.length === 0) return;
  const at = sections.findIndex((s) => s.fourcc === IPIT_FOURCC);
  const entries = [...parsePitchExtSection(sections[at]?.payload)].map(([instId, e]) => ({ ...e, instId }));
  for (const [slot, r] of fine) {
    const inst = new TaudInst(slot);
    inst.loadRecord(r);
    entries.push(pitchExtEntry(inst, { volumes: layerVolumes.get(r) }));
  }
  const section = { fourcc: IPIT_FOURCC, payload: buildPitchExtSection(entries) };
  if (at < 0) sections.push(section); else sections[at] = section;
}

/** Instrument `slot` (its record `rec`) as a layer of `meta`, over the pitches
 *  and volumes `rect`, at its own level and pitch — a layered one as its own
 *  layers, which have ranges of theirs. False: no room. */
function addLayer(meta, slot, rec, rect = WHOLE) {
  const n = isLayered(rec) ? rec[1] : 1;
  if (meta[1] + n > META_MAX_LAYERS) return false;
  const o = 4 + 10 * meta[1];
  if (isLayered(rec)) meta.set(rec.subarray(4, 4 + 10 * n), o);
  else {
    const [vs, vLo, ve, vHi] = splitVolRange(rect[2], rect[3]);
    meta.set([0, 159, 0, 0, 0, 0, 0, 0, vs, ve], o);
    if (!layerVolumes.has(meta)) layerVolumes.set(meta, []);
    layerVolumes.get(meta)[meta[1]] = vLo | (vHi << 2);
    w16(meta, o + 4, rect[0]);
    w16(meta, o + 6, rect[1]);
    setLayerSlot(meta, o, slot);
  }
  meta[1] += n;
  const vols = layerVolumes.get(meta);
  if (vols) for (let k = 0; k < meta[1]; k++) vols[k] ??= 0;
  return true;
}

/** A section's payload with every instrument number through `to`. */
function moved({ fourcc, payload }, to) {
  const b = Uint8Array.from(payload);
  const size = SLOT_TABLES[fourcc];
  const at = (o) => w16(b, o, (u16(b, o) & ~0x3ff) | to(u16(b, o) & 0x3ff));
  if (size) for (let p = 0; p + size <= b.length; p += size) at(p);
  else if (fourcc === "Ixmp") {
    const entries = splitIxmp(b);
    for (const e of entries) {
      const s = to(e.header[0] | ((e.header[3] & 0x03) << 8));
      e.header[0] = s & 0xff;
      e.header[3] = (e.header[3] & ~0x03) | (s >> 8);
    }
    return joinIxmp(entries);
  } else if (fourcc === "ILup") for (let p = 0; p + 16 <= b.length; p += 16 + 12 * b[p + 7]) at(p);
  else if (fourcc === "IPit") {
    for (let p = 0; p + 4 <= b.length;) {
      const flags = b[p + 1], s = to(b[p] | ((flags & 3) << 8));
      b[p] = s & 0xff;
      b[p + 1] = (flags & ~3) | (s >> 8);
      p += 4 + (flags & 0x04 ? 3 : 0);
      if (flags & 0x08) p += 1 + 3 * b[p];
      if (flags & 0x10) p += 2 + 3 * u16(b, p);
      if (flags & 0x20) p += 1 + b[p];
    }
  }
  return b;
}

// ── what a source says ──────────────────────────────────────────────────────

const SOURCE_NAME = ["CC 1", "CC 2", "aftertouch", "CC 4", "CC 64"];
/** ` (CC 64 0…63)`: the conditions a whole instrument has, after its name. */
function label(items) {
  const whole = (items ?? []).filter((i) => i.kind === MOD_CONDITION && i.noteLo === 0 && i.noteHi === 0xffff &&
    volLow(i.volLo, i.vLo) === 0 && volHigh(i.volHi, i.vHi) === ZONE_VOL_MAX);
  return whole.length ? ` (${whole.map((i) => `${SOURCE_NAME[i.source]} ${i.lo}\u2026${i.hi}`).join(", ")})` : "";
}

/** The note word of MIDI key `k`. */
const keyNote = (k) => clamp(0x5000 + Math.round(((k - 60) * 4096) / 12), 0x20, 0xffff);

/** The pitch a trigger strikes a layer at: its first sample's own, held to the
 *  range that sample plays in. */
function strikeNote(list, patches) {
  const z = (list ?? []).find((e) => e.patch !== null) ?? list?.[0];
  const key = z?.zone?.key ?? 255;
  const note = key <= 127 ? keyNote(key) : 0x5000;
  const p = z && z.patch !== null ? patches?.[z.patch] : null;
  return p ? clamp(note, Math.max(0x20, u16(p, 1)), u16(p, 3)) : note;
}

/** A patch record's range (§9.11), its volumes 0…255 whichever way it keeps them. */
const rectOf = (p) => [u16(p, 1), u16(p, 3), ...((p[23] & PATCH_VOL8) !== 0 ? [p[5], p[6]] : [volLow(p[5]), volHigh(p[6])])];
/** A patch that sounds only where no other does (§9.10's version byte, bit 6). */
const isFallback = (p) => (p[0] & 0x40) !== 0;

/** The pitches and volumes a layer's zones span. An archive from before its
 *  record's zone was a patch too has that one's keys in its source's words. */
function layerRange(list, patches, src) {
  const own = (patches ?? []).filter((p) => !isFallback(p)).map(rectOf);
  const record = (list ?? []).find((e) => e.patch === null)?.zone;
  if (record && !list.some((e) => e.patch !== null && e.zone === record)) own.push(src.range(record));
  if (own.length === 0) return WHOLE;
  return [0, 1, 2, 3].map((k) => Math[k % 2 ? "max" : "min"](...own.map((r) => r[k])));
}

/** What `read` makes of an instrument's zones, as items: once over the whole
 *  instrument where all of them agree, else each over its zones' ranges.
 *  Zones over ONE range that disagree say nothing (alternatives of a turn:
 *  which one sounds is not known when a condition is asked). */
function scoped(list, patches, read) {
  const said = new Map();            // the zone's own words → its items (a program's zones repeat them)
  const itemsOf = (z) => {
    if (!said.has(z.zone)) said.set(z.zone, read(z.zone));
    return said.get(z.zone);
  };
  const zones = list.filter((e) => e.patch !== null && patches?.[e.patch] && !isFallback(patches[e.patch]));
  const record = list.find((e) => e.patch !== null && patches?.[e.patch] && isFallback(patches[e.patch])) ?? list.find((e) => e.patch === null);
  if (zones.length === 0 && !record) return [];
  const groups = new Map(), rects = new Map();
  const say = (e, rect) => {
    const its = itemsOf(e), key = JSON.stringify(its), rk = rect.join(":"), had = rects.get(rk);
    if (!groups.has(key)) groups.set(key, { items: its, rects: [] });
    if (had === undefined) rects.set(rk, { key, rect });
    else if (had.key !== key) had.key = null;
  };
  for (const e of zones) say(e, rectOf(patches[e.patch]));
  // the record's own sample sounds wherever no patch does
  if (record) for (const rect of uncovered((patches ?? []).filter((p) => !isFallback(p)).map(rectOf))) say(record, rect);
  if (groups.size === 1) return [...groups.values()][0].items;
  for (const { key, rect } of rects.values()) if (key !== null) groups.get(key).rects.push(rect);
  const out = [];
  for (const g of groups.values()) {
    if (g.items.length === 0) continue;
    for (const [noteLo, noteHi, lo, hi] of joined(g.rects)) {
      for (const i of g.items) out.push({ ...i, noteLo, noteHi, ...volumesOf(splitVolRange(lo, hi)) });
    }
  }
  return out;
}

/** What of the whole keyboard and every volume `rects` leave free, as ranges. */
function uncovered(rects) {
  const cuts = [...new Set([0, 0x10000, ...rects.flatMap((r) => [r[0], r[1] + 1])])].sort((a, b) => a - b);
  const out = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const free = new Array(ZONE_VOL_MAX + 1).fill(true);
    for (const r of rects) if (r[0] <= cuts[k] && r[1] >= cuts[k]) free.fill(false, r[2], r[3] + 1);
    for (let v = 0; v <= ZONE_VOL_MAX; v++) {
      if (!free[v]) continue;
      const lo = v;
      while (v < ZONE_VOL_MAX && free[v + 1]) v++;
      out.push([cuts[k], cuts[k + 1] - 1, lo, v]);
    }
  }
  return joined(out);
}

/** Ranges that meet, joined: by volume over one span of pitches, then by
 *  pitch over one span of volumes. */
function joined(rects) {
  const pass = (list, a, b, c, d) => {
    list.sort((x, y) => x[a] - y[a] || x[b] - y[b] || x[c] - y[c]);
    const out = [];
    for (const r of list) {
      const q = out.at(-1);
      if (q && q[a] === r[a] && q[b] === r[b] && r[c] <= q[d] + 1) q[d] = Math.max(q[d], r[d]);
      else out.push([...r]);
    }
    return out;
  };
  return pass(pass(rects, 0, 1, 2, 3), 2, 3, 0, 1);
}

/** The readers of a program's own words (ISrc): what its controllers rest at,
 *  what a zone asks of them (`gates`, in ICtl's words), what it lets them move
 *  (`routes`). */
function readSources(zones) {
  const rest = new Map();            // CC → its initial value (an SFZ's set_ccN)
  const opcodes = new Map();         // region → Map(opcode → value)
  let exs = null;                    // an EXS24's matrix, as routes
  for (const { zone } of zones) {
    if (zone?.kind === "sfz") {
      const ops = new Map();
      let control = false;
      for (const line of zone.text.split("\n")) {
        if (line === "<control>") { control = true; continue; }
        const eq = line.indexOf("=");
        if (eq < 0) continue;
        const k = line.slice(0, eq), v = line.slice(eq + 1);
        if (!control) { ops.set(k, v); continue; }
        const m = /^set_(hd)?cc(\d+)$/.exec(k);
        if (m) rest.set(Number(m[2]), clamp(Math.round(num(v) * (m[1] ? 127 : 1)), 0, 127));
      }
      opcodes.set(zone, ops);
    } else if (zone?.kind === "exsFile") exs = exsRoutes(zone.blocks);
  }
  const restOf = (cc) => rest.get(cc) ?? 0;

  return {
    /** ICtl's conditions as items; null when a controller no command sets
     *  holds them off for ever. */
    conditions(conds) {
      const out = [];
      for (const c of conds) {
        const cc = c.source === TSAR_CTL_SRC_CC;
        const source = cc ? CC_SOURCE.get(c.number) : CTL_AFTERTOUCH;
        const at = cc ? restOf(c.number) : 0;
        if (source === undefined) {
          if (c.trigger || at < c.lo || at > c.hi) return null;
        } else out.push({ kind: MOD_CONDITION, source, trigger: c.trigger, lo: c.lo, hi: c.hi, rest: at });
      }
      return out;
    },
    /** The pitches and volumes a zone is for, as its source has them. */
    range(z) {
      return z.kind === "sfz" ? sfzRange(opcodes.get(z)) : z.kind === "exs" ? exsRange(z.blocks) : WHOLE;
    },
    gates(z) {
      return z.kind === "sfz" ? sfzGates(opcodes.get(z)) : z.kind === "exs" ? exsGates(z.blocks) : [];
    },
    routes(z) {
      return z.kind === "sfz" ? sfzRoutes(opcodes.get(z), restOf) : z.kind === "exs" ? exs ?? [] : z.kind ? [] : sf2Routes(z);
    },
  };
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

/** A route, or none where it moves nothing. */
const route = (kind, source, amount, more = {}) => {
  const a = clamp(Math.round(amount), -32768, 32767);
  return a === 0 ? [] : [{ kind, source, amount: a, ...more }];
};
/** A vibrato's rate as an item holds it. */
const hzParam = (hz) => clamp(Math.round(hz * 256), 1, 0xffff);

// ── SFZ (sfzformat.com; the archive's converter reads the same opcodes at rest) ──

/** locc/hicc, chanaft, polyaft → conditions (sfz.py Gate's, those a value can fail). */
function sfzGates(ops) {
  const range = new Map();
  for (const [k, v] of ops) {
    const m = /^(lo|hi)(?:(hd)?cc(\d+)|(chanaft|polyaft))$/.exec(k);
    if (!m) continue;
    const key = m[3] ?? m[4], lim = num(v) * (m[2] ? 127 : 1);
    if (!range.has(key)) range.set(key, { source: m[4] ? (m[4] === "chanaft" ? 1 : 2) : TSAR_CTL_SRC_CC, number: Number(m[3] ?? 0), lo: 0, hi: 127, trigger: false });
    const r = range.get(key);
    if (m[1] === "lo") r.lo = Math.max(r.lo, Math.ceil(lim - 1e-9)); else r.hi = Math.min(r.hi, Math.floor(lim + 1e-9));
  }
  return [...range.values()].filter((r) => r.lo > 0 || r.hi < 127);
}

/** Keys lo…hi and velocities, as the converters lay them (midi2taud
 *  _rects_of_zone): half a semitone past each key, and a velocity as loud as
 *  SoundFont's and SFZ's default curve, (v ÷ 127)², has it — each up to where
 *  the next begins, so that velocity layers meet. */
function keyRange(lo, hi, vlo, vhi) {
  const edge = (k) => clamp(Math.round(0x5000 + ((k - 60) * 4096) / 12), 0, 0xffff);
  const from = (v) => Math.round(ZONE_VOL_MAX * ((v - 0.5) / 127) ** 2);   // the first volume of velocity v
  return [lo <= 0 ? 0 : edge(lo - 0.5), hi >= 127 ? 0xffff : edge(hi + 0.5) - 1,
    vlo <= 1 ? 0 : from(vlo), vhi >= 127 ? ZONE_VOL_MAX : Math.max(from(vhi + 1) - 1, vlo <= 1 ? 0 : from(vlo))];
}

/** An SFZ key: a number, or a note's name (c4 = 60). */
function sfzKey(v) {
  const m = /^\s*([a-g])([#♯b♭]?)(-?\d+)/i.exec(v);
  return m ? { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === "" ? 0 : "#♯".includes(m[2]) ? 1 : -1) + 12 * (Number(m[3]) + 1)
    : Math.trunc(num(v));
}

function sfzRange(ops) {
  const key = (k, d) => (ops.has(k) ? sfzKey(ops.get(k)) : ops.has("key") ? sfzKey(ops.get("key")) : d);
  return keyRange(key("lokey", 0), key("hikey", 127), num(ops.get("lovel") ?? 0), num(ops.get("hivel") ?? 127));
}

/** The built-in curves of *_curveccN: 0 linear, 1 −1…1, 2 falling, 3 1…−1, 4 the concave square. */
const SFZ_CURVES = [CURVE_LINEAR, CURVE_BIPOLAR, CURVE_REVERSED, CURVE_BIPOLAR | CURVE_REVERSED, CURVE_CONCAVE];

function sfzRoutes(ops, restOf) {
  const out = [];
  for (const [k, v] of ops) {
    const m = /^([a-z][a-z0-9_]*?)_?(?:(?:on)?cc(\d+)|(chanaft|polyaft))$/.exec(k);
    if (!m || /_curve$|_smooth$|_step$|^on_|^(lo|hi|set|start|stop)/.test(m[1])) continue;
    const cc = m[2] === undefined ? null : Number(m[2]);
    const source = cc === null ? CTL_AFTERTOUCH : CC_SOURCE.get(cc);
    if (source === undefined) continue;
    const rest = cc === null ? 0 : restOf(cc);
    const base = m[1], amount = num(v);
    const curve = SFZ_CURVES[num(ops.get(`${base}_curvecc${cc}`) ?? 0)] ?? CURVE_LINEAR;
    const more = { curve, rest };
    const lfo = /^lfo(\d+)_pitch$/.exec(base);
    if (base === "volume" || base === "gain") out.push(...route(MOD_VOLUME, source, amount * 10, more));
    // the level times the controller: relative to what it is at rest
    else if (base === "amplitude") { if (rest > 0) out.push(...route(MOD_GAIN, source, (1000 * 127) / rest, more)); }
    else if (base === "pan") out.push(...route(MOD_PAN, source, amount * 5, more));
    else if (base === "tune" || base === "pitch") out.push(...route(MOD_PITCH, source, amount, more));
    else if (base === "cutoff") out.push(...route(MOD_CUTOFF, source, amount, more));
    else if (base === "resonance") out.push(...route(MOD_RESONANCE, source, amount * 10, more));
    else if (base === "pitchlfo_depth") out.push(...route(MOD_VIBRATO, source, amount, { ...more, param: hzParam(num(ops.get("pitchlfo_freq") ?? 0)) }));
    else if (lfo) out.push(...route(MOD_VIBRATO, source, amount, { ...more, param: hzParam(num(ops.get(`lfo${lfo[1]}_freq`) ?? 0)) }));
  }
  return out;
}

// ── SoundFont 2.04: §8.2's modulators, over §8.4's default ones ──

const GEN = { MODLFO_PITCH: 5, VIBLFO_PITCH: 6, FILTER_FC: 8, FILTER_Q: 9, PAN: 17, FREQ_MODLFO: 22, FREQ_VIBLFO: 24,
  ATTENUATION: 48, COARSE_TUNE: 51, FINE_TUNE: 52 };
/** §8.4.3 and §8.4.4: channel pressure, and the modulation wheel, to the
 *  vibrato LFO's pitch depth, 50 cents. The others move what no command sets. */
const SF2_DEFAULTS = [[0x000d, GEN.VIBLFO_PITCH, 50, 0, 0], [0x0081, GEN.VIBLFO_PITCH, 50, 0, 0]];
const SF2_PRESSURE = [10, 13];       // §8.2.1's poly and channel pressure

function sf2Routes(z) {
  // identical modulators: the instrument's replaces the default (§9.5.1), the
  // preset's adds to what the instrument has
  const set = new Map(SF2_DEFAULTS.map((m) => [keyOf(m), m]));
  function keyOf(m) { return `${m[0]}:${m[1]}:${m[3]}:${m[4]}`; }
  for (const m of z.imod) set.set(keyOf(m), m);
  for (const m of z.pmod) {
    const had = set.get(keyOf(m));
    set.set(keyOf(m), had ? [m[0], m[1], had[2] + m[2], m[3], m[4]] : m);
  }
  const signed = (v) => (v << 16) >> 16;
  const gen = (g) => signed(z.igen.get(g) ?? 0) + signed(z.pgen.get(g) ?? 0);
  const hz = (g) => hzParam(8.176 * 2 ** (gen(g) / 1200));
  const out = [];
  for (const [srcOp, dest, amount, amtSrc] of set.values()) {
    const index = srcOp & 0x7f;
    const source = (srcOp & 0x80) !== 0 ? CC_SOURCE.get(index) : SF2_PRESSURE.includes(index) ? CTL_AFTERTOUCH : undefined;
    // one scaled by a second source follows the note, or two controllers at once
    if (source === undefined || amtSrc !== 0) continue;
    const curve = ((srcOp >> 10) & 3) | ((srcOp & 0x100) !== 0 ? CURVE_REVERSED : 0) | ((srcOp & 0x200) !== 0 ? CURVE_BIPOLAR : 0);
    const more = { curve };
    if (dest === GEN.VIBLFO_PITCH) out.push(...route(MOD_VIBRATO, source, amount, { ...more, param: hz(GEN.FREQ_VIBLFO) }));
    else if (dest === GEN.MODLFO_PITCH) out.push(...route(MOD_VIBRATO, source, amount, { ...more, param: hz(GEN.FREQ_MODLFO) }));
    else if (dest === GEN.COARSE_TUNE) out.push(...route(MOD_PITCH, source, amount * 100, more));
    else if (dest === GEN.FINE_TUNE) out.push(...route(MOD_PITCH, source, amount, more));
    else if (dest === GEN.ATTENUATION) out.push(...route(MOD_VOLUME, source, -amount, more));
    else if (dest === GEN.PAN) out.push(...route(MOD_PAN, source, amount, more));
    else if (dest === GEN.FILTER_FC) out.push(...route(MOD_CUTOFF, source, amount, more));
    else if (dest === GEN.FILTER_Q) out.push(...route(MOD_RESONANCE, source, amount, more));
  }
  return out;
}

// ── EXS24 (exs24.py's layout, and Logic's measured scales) ──

const EXS_HEADER = 84, EXS_ZONE = 1, EXS_GROUP = 2, EXS_PARAMS = 4;

function exsRange(blocks) {
  const z = exsBlocks(blocks).find((x) => x.type === EXS_ZONE)?.dv;
  if (!z || z.byteLength < 11) return WHOLE;
  const byVel = (z.getUint8(0) & 8) !== 0;
  return keyRange(z.getUint8(6), z.getUint8(7), byVel ? z.getUint8(9) : 0, byVel ? z.getUint8(10) : 127);
}

/** An EXS24's blocks: [{type, dv (its content), le}]. */
function exsBlocks(b) {
  const out = [];
  const whole = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 0; p + EXS_HEADER <= b.length;) {
    const le = b[p] !== 0, size = whole.getUint32(p + 4, le) & (b[p + 3] & 0x80 ? 0x7fff : 0xffffffff);
    if (size < 0 || p + EXS_HEADER + size > b.length) break;
    out.push({ type: b[p + 3] & 0x0f, dv: new DataView(b.buffer, b.byteOffset + p + EXS_HEADER, size), le });
    p += EXS_HEADER + size;
  }
  return out;
}

/** A group switched by a controller sounds inside its range. */
function exsGates(blocks) {
  const g = exsBlocks(blocks).find((x) => x.type === EXS_GROUP)?.dv;
  if (!g || g.byteLength < 92 || g.getUint8(84) !== 3) return [];
  return [{ source: TSAR_CTL_SRC_CC, number: g.getUint8(85), lo: g.getUint8(86), hi: g.getUint8(87), trigger: false }]
    .filter((c) => c.lo > 0 || c.hi < 127);
}

function exsParams({ dv, le }) {
  const P = new Map();
  if (dv.byteLength < 4) return P;
  const n = dv.getUint32(0, le);
  if (4 + 3 * n > dv.byteLength) return P;
  for (let i = 0; i < n; i++) if (dv.getUint8(4 + i)) P.set(dv.getUint8(4 + i), dv.getInt16(4 + n + 2 * i, le));
  let p = 4 + 3 * n;
  if (p + 4 <= dv.byteLength) {
    const m = dv.getUint32(p, le);
    if (p + 4 + 4 * m <= dv.byteLength) {
      for (let i = 0; i < m; i++) if (dv.getUint16(p + 4 + 4 * i, le)) P.set(dv.getUint16(p + 4 + 4 * i, le), dv.getInt16(p + 6 + 4 * i, le));
    }
  }
  return P;
}

/** exs24.py's LFO_RATE_POINTS, read off Logic's own panel. */
const EXS_LFO_HZ = [[35, 0.12], [43, 0.2], [50, 0.3], [59, 0.51], [64, 0.68], [71, 0.989], [78, 1.53], [83, 1.999], [90, 3],
  [95, 4], [99, 5.15], [104, 6.8], [110, 9.7], [117, 14.5], [122, 20], [125, 27.5], [127, 35.01]];
function exsLfoHz(raw) {
  let i = 1;
  while (i < EXS_LFO_HZ.length - 1 && raw > EXS_LFO_HZ[i][0]) i++;
  const [[r0, f0], [r1, f1]] = [EXS_LFO_HZ[i - 1], EXS_LFO_HZ[i]];
  return f0 * (f1 / f0) ** ((raw - r0) / (r1 - r0));
}

/** The matrix's rows (exs24.py MOD_ROWS): an LFO on the pitch, its depth from
 *  one amount to another as the row's *via* goes up. The first is in the
 *  instrument's own vibrato already. */
function exsRoutes(blocks) {
  const params = exsBlocks(blocks).find((x) => x.type === EXS_PARAMS);
  if (!params) return [];
  const P = exsParams(params), at = (id, d = 0) => P.get(id) ?? d;
  const rows = [...Array(10).keys()].map((i) => [0xad + 6 * i, 0xf4 + i]).concat([[0x19b, 0x1a2]]);
  const RATE = new Map([[-12, 0x3d], [-2, 0x3d], [-11, 0x3f]]);     // LFO 1, LFO 2
  const out = [];
  for (const [d, bypass] of rows) {
    const dest = at(d), rate = RATE.get(at(d + 1, -1)), via = at(d + 2, -1);
    const source = via === -7 ? CTL_AFTERTOUCH : CC_SOURCE.get(via);
    if (at(bypass) !== 0 || (dest !== 6 && dest !== 42) || rate === undefined || source === undefined) continue;
    out.push(...route(MOD_VIBRATO, source, (1200 * (at(d + 4) - at(d + 3))) / 1000, { param: hzParam(exsLfoHz(at(rate, 98))) }));
  }
  return out;
}
