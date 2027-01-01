// The `IPit` section (file format §9.18): the instruments' pitch extensions,
// and the last two bits of the volume ranges in a metainstrument's table.
// Reading it is the engine's (core/engine/inst.js parsePitchExtSection,
// applyPitchExt); this is the WRITING half, for whatever authors one — and the
// arithmetic between a pitch and the two places it is stored.
//
// A pitch field of an instrument is sixteen bits: 4096 steps to the octave,
// sixteen octaves. The section gives a field one more byte, `oooo ffff` — four
// more bits of fraction below it, four more bits of octave above it (a two's-
// complement nibble) — so a pitch is a signed 8.16 number: 65536 steps to the
// octave, 256 octaves.

import {
  IPIT_BASE, IPIT_TABLE, IPIT_PATCHES, IPIT_VOLUMES, pitchExtGuard, pitchExtDelta, pitchExtDeltaHigh,
} from "../engine/inst.js";

export const IPIT_FOURCC = "IPit";

/**
 * A pitch, in the engine's 4096-TET units (on the sixteenth-of-a-unit grid:
 * anything finer is rounded to it), as the sixteen-bit field and the extension
 * byte that together hold it.
 *
 *   signed  the field is a signed offset (a detune, an operator's ratio);
 *           otherwise it is a note word (a range's low bound, a fixed pitch,
 *           the pitch-pan centre).
 *   high    the field is a range's HIGH bound and `value` is the last pitch
 *           inside it: its fraction is stored complemented, so that a zero
 *           byte leaves the bound covering the whole of its last unit.
 *
 * Throws when the pitch is outside what 24 bits hold.
 */
export function splitPitch(value, { signed = false, high = false } = {}) {
  const v = Math.round(value * 16); // 65536-TET units
  const half = signed ? 0x80000 : 0;
  const o = Math.floor((v + half) / 0x100000);
  if (o < -8 || o > 7) throw new RangeError(`pitch ${value} is outside the extension's 256 octaves`);
  const rem = v - o * 0x100000;      // unsigned: 0 … 2^20 − 1; signed: −2^19 … 2^19 − 1
  const field = Math.floor(rem / 16);
  const fine = rem - field * 16;
  return { field: field & 0xffff, ext: ((o & 15) << 4) | (high ? 15 - fine : fine) };
}

/** The pitch a field and its extension byte hold, in 4096-TET units — the
 *  inverse of splitPitch (for a high bound: the last pitch inside it). */
export function joinPitch(field, ext, { signed = false, high = false } = {}) {
  const f = signed && field >= 0x8000 ? field - 0x10000 : field;
  return high ? f + 1 + pitchExtDeltaHigh(ext) - 1 / 16 : f + pitchExtDelta(ext);
}

/**
 * One instrument's entry, from the instrument as it stands (a TaudInst with
 * its record and patches loaded) and the extension bytes to give it:
 *
 *   base     [sampleDetune, pitchPanCentre, kind's own field]   (3 bytes)
 *   table    3 bytes per entry of the record: detune, range low, range high
 *   patches  3 bytes per Ixmp patch, in list order: range start, range end, detune
 *   volumes  1 byte per entry of the record: its volume range's last bits
 *            (volumeTableOf)
 *
 * A group left out (or all zeroes) is not written; with nothing to write the
 * result is null. The guard is computed here, over the instrument's fields as
 * they are NOW — so build the entry after the last edit.
 */
export function pitchExtEntry(inst, { base = null, table = null, patches = null, volumes = null } = {}) {
  const any = (a) => a !== null && a !== undefined && Array.prototype.some.call(a, (b) => b !== 0);
  const has = { base: any(base), table: any(table), patches: any(patches), volumes: any(volumes) };
  if (!has.base && !has.table && !has.patches && !has.volumes) return null;
  if (has.base && base.length !== 3) throw new RangeError("IPit: a base group is three bytes");
  if (has.table && table.length !== inst.metaEntryCount * 3) throw new RangeError("IPit: the table group has three bytes per entry of the record");
  if (has.patches && patches.length !== (inst.extraPatches?.length ?? 0) * 3) throw new RangeError("IPit: the patch group has three bytes per patch");
  if (has.volumes && volumes.length !== inst.metaEntryCount) throw new RangeError("IPit: the volume group has a byte per entry of the record");
  const guard = pitchExtGuard(inst, has);
  if (guard === null) throw new RangeError("IPit: a group that is not about this kind of instrument");
  return {
    instId: inst.index & 0x3ff,
    flags: (has.base ? IPIT_BASE : 0) | (has.table ? IPIT_TABLE : 0) | (has.patches ? IPIT_PATCHES : 0) |
      (has.volumes ? IPIT_VOLUMES : 0),
    guard,
    base: has.base ? Uint8Array.from(base) : null,
    table: has.table ? Uint8Array.from(table) : null,
    patches: has.patches ? Uint8Array.from(patches) : null,
    volumes: has.volumes ? Uint8Array.from(volumes) : null,
  };
}

/** The section payload for these entries (pitchExtEntry's, or a parsed
 *  section's with `instId` added), or null when there are none to write. Those
 *  with a volume group go last: a player from before it stops at the first. */
export function buildPitchExtSection(entries) {
  const given = (entries ?? []).filter((e) => e !== null && e !== undefined);
  if (given.length === 0) return null;
  const late = (e) => (e.flags & IPIT_VOLUMES) !== 0;
  const list = [...given.filter((e) => !late(e)), ...given.filter(late)];
  const out = [];
  for (const e of list) {
    out.push(e.instId & 0xff, ((e.instId >>> 8) & 0x03) | (e.flags & 0x3c), e.guard & 0xff, (e.guard >>> 8) & 0xff);
    if ((e.flags & IPIT_BASE) !== 0) out.push(...e.base);
    if ((e.flags & IPIT_TABLE) !== 0) out.push(e.table.length / 3, ...e.table);
    if ((e.flags & IPIT_PATCHES) !== 0) {
      const n = e.patches.length / 3;
      out.push(n & 0xff, (n >>> 8) & 0xff, ...e.patches);
    }
    if (late(e)) out.push(e.volumes.length, ...e.volumes);
  }
  return Uint8Array.from(out);
}

// ── Deltas: the extension as the instrument model holds it ──────────────────
// A decoded instrument keeps each field's sixteen bits where the record has
// them and the extension beside them as a DELTA in 4096-TET units (dDetune,
// dLo, dHi, dSampleDetune…: inst.js applyPitchExt). These are the way back.

/** The extension byte whose delta (pitchExtDelta; for a range's high bound,
 *  pitchExtDeltaHigh) is `delta`. Throws on a delta no byte holds. */
export function extOfDelta(delta, high = false) {
  const v = Math.round((delta || 0) * 16); // sixteenths of a unit
  const o = high ? Math.ceil(v / 0x100000) : Math.floor(v / 0x100000);
  const f = high ? o * 0x100000 - v : v - o * 0x100000;
  if (o < -8 || o > 7 || f < 0 || f > 15) throw new RangeError(`no extension byte holds a delta of ${delta}`);
  return ((o & 15) << 4) | f;
}

/**
 * A pitch as the sixteen-bit field and the delta beside it (splitPitch, with
 * the byte turned into what the reader makes of it). A signed field comes back
 * signed (−32768 … 32767), a note word unsigned.
 */
export function splitPitchDelta(value, { signed = false, high = false } = {}) {
  const { field, ext } = splitPitch(value, { signed, high });
  return {
    field: signed && field >= 0x8000 ? field - 0x10000 : field,
    delta: high ? pitchExtDeltaHigh(ext) : pitchExtDelta(ext),
  };
}

/** Does `entry` (a parsed section's, or pitchExtEntry's) apply to `inst` as it
 *  stands — its groups the kind's, its counts the instrument's, its guard
 *  matching? The reader's own test (applyPitchExt). */
export function pitchExtApplies(inst, entry) {
  if (!entry) return false;
  const has = {
    base: (entry.flags & IPIT_BASE) !== 0,
    table: (entry.flags & IPIT_TABLE) !== 0,
    patches: (entry.flags & IPIT_PATCHES) !== 0,
    volumes: (entry.flags & IPIT_VOLUMES) !== 0,
  };
  const guard = pitchExtGuard(inst, has);
  if (guard === null || guard !== entry.guard) return false;
  if (has.table && entry.table.length !== inst.metaEntryCount * 3) return false;
  if (has.patches && entry.patches.length !== (inst.extraPatches?.length ?? 0) * 3) return false;
  if (has.volumes && entry.volumes.length !== inst.metaEntryCount) return false;
  return true;
}

/** Is `inst` a record with a table (a Layered record or an FM rack) — the
 *  kinds that take a table group and no base group? */
export function hasPitchTable(inst) {
  return inst.metaLayers !== null && (inst.metaType === 0 || inst.metaType === 4);
}

/**
 * The extension bytes `inst` carries now, read back from its deltas, as the
 * groups pitchExtEntry takes: {base, table, patches, volumes}, each a byte array or
 * null (null for a group the kind cannot have, or one that is all zeroes).
 * A table entry the record holds but the decode dropped (an unusable layer)
 * keeps zero bytes.
 */
export function pitchExtGroupsOf(inst) {
  const nz = (a) => (a.some((b) => b !== 0) ? Uint8Array.from(a) : null);
  let base = null, table = null, patches = null, volumes = null;
  if (hasPitchTable(inst)) {
    const t = new Array(inst.metaEntryCount * 3).fill(0), v = new Array(inst.metaEntryCount).fill(0);
    for (const l of inst.metaLayers) {
      const b = (l.srcIndex ?? 0) * 3;
      if (b + 2 >= t.length) continue;
      t[b] = extOfDelta(l.dDetune);
      t[b + 1] = extOfDelta(l.dLo);
      t[b + 2] = extOfDelta(l.dHi, true);
      v[l.srcIndex ?? 0] = volumeExt(l);
    }
    table = nz(t);
    volumes = nz(v);
  } else if (inst.metaLayers === null) {
    base = nz([
      extOfDelta(inst.dSampleDetune),
      extOfDelta(inst.dPitchPanCentre),
      extOfDelta(inst.opl !== null ? inst.opl.dPartnerDetune : inst.formant !== null ? inst.formant.dRefNote : 0),
    ]);
  }
  const ps = inst.extraPatches ?? [];
  if (ps.length > 0) {
    patches = nz(ps.flatMap((p) => [extOfDelta(p.dLo), extOfDelta(p.dHi, true), extOfDelta(p.dDetune)]));
  }
  return { base, table, patches, volumes };
}

/** The table group for `layers` (editable layer objects carrying dDetune /
 *  dLo / dHi) laid out as buildMetaRecord lays out their entries: one entry
 *  per layer, in order — or null when every byte is zero. */
export function pitchTableOf(layers) {
  const t = layers.flatMap((l) => [extOfDelta(l.dDetune), extOfDelta(l.dLo), extOfDelta(l.dHi, true)]);
  return t.some((b) => b !== 0) ? Uint8Array.from(t) : null;
}

/** A table entry's volume byte: the last two bits of its range's two bounds
 *  (inst.js volInRange). */
const volumeExt = (l) => ((l.vLo || 0) & 3) | (((l.vHi || 0) & 3) << 2);

/** The volume group for `layers`, laid out as the table group is — or null when
 *  every range is whole steps of four, which the record holds by itself. */
export function volumeTableOf(layers) {
  const t = layers.map(volumeExt);
  return t.some((b) => b !== 0) ? Uint8Array.from(t) : null;
}

/** Both groups of a table record with these layers: what an op hands
 *  Document.pitchExtPayloadWith after it has written them (withPitchExtOp). */
export const tableGroupsOf = (layers) => ({ table: pitchTableOf(layers), volumes: volumeTableOf(layers) });

/** The patch group for `patches` (objects carrying dLo / dHi / dDetune), in
 *  list order — or null when every byte is zero. */
export function pitchPatchesOf(patches) {
  const t = patches.flatMap((p) => [extOfDelta(p.dLo), extOfDelta(p.dHi, true), extOfDelta(p.dDetune)]);
  return t.some((b) => b !== 0) ? Uint8Array.from(t) : null;
}
