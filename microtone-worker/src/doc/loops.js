// The editor's model of sample loop lists — the `ILup` section (file format
// §9.23; core/format/loops-section.js is its codec, the engine's loops.c what
// plays it).
//
// A loop list belongs to a SAMPLE, not to a slot: an entry names the record or
// patch it was written for, and its guard pins that sample's sixteen-bit
// fields. The editor moves instruments and samples about — a renumber, a
// duplicate, a cleanup that prunes patches, a defrag that moves the pool — and
// none of those plans says what became of a list. So the list is ANCHORED to
// the sample it was valid for when the section was first seen: the sample's
// geometry (length, play start, loop start and end, loop mode bits 0…2) and
// its PCM bytes, copied. Whatever record or patch plays that same sample later
// — the same bytes, the same geometry, wherever they now lie — has the list,
// with its guard computed afresh. An edit that changes the sample or its loop
// fields leaves it without one: never misapplied, at worst lost.
//
// The stored section is never rewritten by an edit; `Document.loops()` is the
// re-anchored payload, and that is what the engine is sent and a save writes.
// An undo puts back the bytes and the anchors find their places again.

import {
  ILUP_RECORD, buildLoopsSection, parseLoopsSection, loopsGuard,
} from "../../core/format/loops-section.js";
import { instBinOffset } from "../../core/format/taud-const.js";
import { parsePatchesBlob } from "../../core/engine/inst.js";

/** A record whose own sample a list may belong to: not a metainstrument
 *  (OPL, PSG, formant, layered, rack) — the engine's rule (loops.c). */
const plainRecord = (inst) => !inst.isMeta && !inst.isOpl && !inst.isPsg && !inst.isFormant;

/** Every sample a list may belong to: `{inst, patch, f}` — `f` the
 *  sixteen-bit fields the guard covers — for each plain record with a sample
 *  and each Ixmp patch, of `instruments` (TaudInst, patches attached) at
 *  `slots`. */
export function loopSamplesOf(instruments, slots) {
  const out = [];
  for (const slot of slots) {
    const inst = instruments[slot];
    if (!inst) continue;
    if (plainRecord(inst) && inst.sampleLength > 0) {
      out.push({ inst: slot, patch: ILUP_RECORD, f: {
        ptr: inst.samplePtr >>> 0, length: inst.sampleLength, playStart: inst.samplePlayStart,
        loopStart: inst.sampleLoopStart, loopEnd: inst.sampleLoopEnd, loopMode: inst.loopMode & 7,
      } });
    }
    (inst.extraPatches ?? []).forEach((p, j) => {
      if (p.sampleLength > 0) {
        out.push({ inst: slot, patch: j, f: {
          ptr: p.samplePtr >>> 0, length: p.sampleLength, playStart: p.playStart,
          loopStart: p.loopStart, loopEnd: p.loopEnd, loopMode: p.loopMode & 7,
        } });
      }
    });
  }
  return out;
}

const placeKey = (s) => `${s.inst}:${s.patch}`;
const geomKey = (f) => `${f.length}:${f.playStart}:${f.loopStart}:${f.loopEnd}:${f.loopMode & 7}`;
/** The PCM an entry plays: its 32-bit length from the pointer. */
const pcmOf = (bin, ptr, length) => bin.subarray(Math.min(ptr, bin.length), Math.min(ptr + length, bin.length));
const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** The anchors of `payload`: each entry whose guard matches the sample it
 *  names in `samples`, with that sample's geometry and a COPY of its bytes
 *  from `bin`. An entry that does not match is no anchor (a player would not
 *  play it either). */
export function loopAnchors(payload, samples, bin) {
  if (payload === null || bin === null) return [];
  const at = new Map(samples.map((s) => [placeKey(s), s]));
  const out = [], done = new Set(), copies = new Map();
  for (const e of parseLoopsSection(payload)) {
    const place = placeKey(e), s = at.get(place);
    if (!s || loopsGuard(s.f) !== e.guard) continue;
    if (done.has(place)) continue;                                             // the first stands
    done.add(place);
    // one copy for all who play it: an instrument may have a patch a key (midi2taud _key_patches)
    const span = `${s.f.ptr}:${e.length}`;
    if (!copies.has(span)) copies.set(span, pcmOf(bin, s.f.ptr, e.length).slice());
    out.push({ inst: e.inst, patch: e.patch, key: geomKey(s.f), length: e.length, playStart: e.playStart,
      loops: e.loops, pcm: copies.get(span) });
  }
  return out;
}

/** The entries `anchors` give `samples` in `bin`: every sample with an
 *  anchor's geometry and bytes takes its list, guarded by its own fields. A
 *  sample two anchors could claim takes the one written for its own place,
 *  else the first. In instrument, then patch order (the record first). */
export function anchoredEntries(anchors, samples, bin) {
  if (anchors.length === 0 || bin === null) return [];
  // geometry → the copies its anchors hold (loopAnchors shares them), each with those anchors by
  // their places, in the anchors' order; a copy is held against an address once
  const byKey = new Map();
  for (const a of anchors) {
    if (!byKey.has(a.key)) byKey.set(a.key, new Map());
    const copies = byKey.get(a.key);
    if (!copies.has(a.pcm)) copies.set(a.pcm, { places: new Map(), first: a, at: new Map() });
    copies.get(a.pcm).places.set(placeKey(a), a);
  }
  const holds = (pcm, copy, ptr) => {
    if (!copy.at.has(ptr)) copy.at.set(ptr, sameBytes(pcm, pcmOf(bin, ptr, pcm.length)));
    return copy.at.get(ptr);
  };
  const out = [];
  for (const s of samples) {
    const place = placeKey(s);
    let a = null;
    for (const [pcm, copy] of byKey.get(geomKey(s.f)) ?? []) {
      const own = copy.places.get(place);
      if ((a !== null && !own) || !holds(pcm, copy, s.f.ptr)) continue;
      a = own ?? copy.first;
      if (own) break;
    }
    if (a === null) continue;
    out.push({ inst: s.inst, patch: s.patch, guard: loopsGuard(s.f), length: a.length, playStart: a.playStart, loops: a.loops });
  }
  return out.sort((x, y) => x.inst - y.inst || (x.patch === ILUP_RECORD ? -1 : x.patch) - (y.patch === ILUP_RECORD ? -1 : y.patch));
}

/** One instrument's lists as a plan carries them to another project:
 *  `{record, patches}` — the record's `{length, playStart, loops}` or null,
 *  and the patches' by index (a Map) — or undefined when it has none. */
export function loopListsOfSlot(entries, slot) {
  let record = null;
  const patches = new Map();
  for (const e of entries) {
    if (e.inst !== slot) continue;
    const l = { length: e.length, playStart: e.playStart, loops: e.loops };
    if (e.patch === ILUP_RECORD) record = l;
    else patches.set(e.patch, l);
  }
  return record === null && patches.size === 0 ? undefined : { record, patches };
}

/** `lists` (loopListsOfSlot's shape) as entries for slot `slot` as it now
 *  stands in `instruments`: each guarded by the landed record's or patch's
 *  fields, and only where that sample can still hold it. */
export function entriesForSlot(instruments, slot, lists) {
  if (!lists) return [];
  const out = [];
  for (const s of loopSamplesOf(instruments, [slot])) {
    const l = s.patch === ILUP_RECORD ? lists.record : lists.patches.get(s.patch);
    if (!l || l.loops.some((x) => x.end > l.length)) continue;
    out.push({ inst: slot, patch: s.patch, guard: loopsGuard(s.f), length: l.length, playStart: l.playStart, loops: l.loops });
  }
  return out;
}

/** The `ILup` payload a BANK taken out of a project carries: the project's
 *  anchors re-anchored over the bank's own image and Ixmp (its pool may be
 *  packed afresh). `bank` is the parsed shape (sampleInstImage, ixmp);
 *  `instruments` decodes its records. */
export function bankLoopsPayload(anchors, image, ixmp, decode, slots) {
  if (anchors.length === 0 || image === null) return null;
  const blobs = new Map(ixmp.map((e) => [e.instId & 0x3ff, e.blob]));
  const instruments = [];
  for (const slot of slots) {
    const inst = decode(slot);
    inst.extraPatches = blobs.has(slot) ? parsePatchesBlob(blobs.get(slot)) : null;
    instruments[slot] = inst;
  }
  const samples = loopSamplesOf(instruments, slots);
  return buildLoopsSection(anchoredEntries(anchors, samples, image.subarray(0, instBinOffset(image))));
}
