// `IMod` — the Project-Data section that says what an instrument makes of its
// lane's CONTROLLERS (item 422, TAUD_FILE_FORMAT.md §9.25, engine spec §5.11):
// the modulation wheel, the breath controller, aftertouch, the foot and the
// sustain pedal, and a note's release velocity, as the commands ! @ # $ % ^ set
// them.
//
// Instrument-scoped, so a `.tsii` bank carries it with its instruments. One
// entry per instrument that answers a controller, an 8-byte header and n items
// of 16 bytes:
//
//   U16  instrument ID (bits 0…9; bits 10…15 RESERVED, 0)
//   U16  guard — CRC-16/CCITT-FALSE over the instrument's `INam` entry, as
//        INtn's (§9.20)
//   U8   version, 0      U8  RESERVED, 0      U16  n
//
//   U8   kind: 0 a condition, 1… a route's destination (MOD_*)
//   U8   source (CTL_*); bit 7, for a condition: a TRIGGER
//   U8   a condition's lowest value; a route's curve (CURVE_*)
//   U8   a condition's highest value; for a route RESERVED, 0
//   U8   the value the source rests at until a command sets it
//   U8   bit 0: the volumes below are whole ones, 0…255; bits 1…7 RESERVED, 0
//   S16  a route's amount, in its destination's unit
//   U16  a vibrato route's rate, 1/256 Hz; a trigger's note word (0: the lane's)
//   U16  lowest and U16 highest note word the item is for
//   U8   lowest and U8 highest volume, in steps of four (0…63) without that bit
//
// A reader stops at an entry of a version it does not know or with a reserved
// bit set, keeping the ones before it; an item of a kind it does not know is
// passed over.

import { instNotationGuard } from "./inst-notation-section.js";
import { volLow, volHigh, splitVolRange } from "../engine/inst.js";

export const IMOD_FOURCC = "IMod";
export const IMOD_HEADER = 8;
export const IMOD_ITEM = 16;
/** An item's byte 5: its volume range is 0…255, not 0…63. */
const ITEM_VOL8 = 0x01;

/** Sources: a lane's controllers, then the release velocity (a let-go note's). */
export const CTL_MODULATION = 0, CTL_BREATH = 1, CTL_AFTERTOUCH = 2, CTL_FOOT = 3, CTL_SUSTAIN = 4, CTL_RELEASE = 5;

/** Kinds of item: a condition, or where a route goes and what its amount counts. */
export const MOD_CONDITION = 0;
export const MOD_PITCH = 1;       // cents
export const MOD_VIBRATO = 2;     // cents of depth
export const MOD_VOLUME = 3;      // centibels
export const MOD_PAN = 4;         // thousandths of the whole width, right positive
export const MOD_CUTOFF = 5;      // cents
export const MOD_RESONANCE = 6;   // centibels
export const MOD_GAIN = 7;        // thousandths of the instrument's level

/** A route's curve: the type in bits 0…1, then these. */
export const CURVE_LINEAR = 0, CURVE_CONCAVE = 1, CURVE_CONVEX = 2, CURVE_SWITCH = 3;
export const CURVE_REVERSED = 4, CURVE_BIPOLAR = 8;

/** The guard for an instrument whose stored (`INam`, escaped) name is `name`. */
export const instModGuard = instNotationGuard;

/** An item's volume range, from splitVolRange's four. */
export const volumesOf = ([volLo, vLo, volHi, vHi]) => ({ volLo, vLo, volHi, vHi });

/** An item with every field said: what the parser gives and the builder takes.
 *  Its volume range is `volLo`…`volHi` in six bits, `vLo` and `vHi` below them
 *  (engine/inst.js volInRange), as a patch's. */
export function makeModItem(o) {
  return {
    kind: MOD_CONDITION, source: CTL_MODULATION, trigger: false, lo: 0, hi: 127, curve: CURVE_LINEAR, rest: 0,
    amount: 0, param: 0, noteLo: 0, noteHi: 0xffff, volLo: 0, volHi: 63, vLo: 0, vHi: 0, ...o,
  };
}

/** The payload → Map(instrument id → {guard, items}). A second entry for one
 *  instrument is ignored (the first stands). */
export function parseInstModSection(payload) {
  const out = new Map();
  if (!payload) return out;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let o = 0; o + IMOD_HEADER <= payload.length;) {
    const id = dv.getUint16(o, true), n = dv.getUint16(o + 6, true);
    const end = o + IMOD_HEADER + n * IMOD_ITEM;
    if ((id & ~0x3ff) !== 0 || payload[o + 4] !== 0 || payload[o + 5] !== 0 || end > payload.length) break;
    if (!out.has(id)) {
      const items = [];
      for (let p = o + IMOD_HEADER; p < end; p += IMOD_ITEM) {
        const kind = payload[p], cond = kind === MOD_CONDITION, lo = payload[p + 14], hi = payload[p + 15];
        items.push(makeModItem({
          kind, source: payload[p + 1] & 0x7f, trigger: (payload[p + 1] & 0x80) !== 0,
          lo: cond ? payload[p + 2] : 0, hi: cond ? payload[p + 3] : 127, curve: cond ? 0 : payload[p + 2],
          rest: payload[p + 4], amount: dv.getInt16(p + 6, true), param: dv.getUint16(p + 8, true),
          noteLo: dv.getUint16(p + 10, true), noteHi: dv.getUint16(p + 12, true),
          ...volumesOf((payload[p + 5] & ITEM_VOL8) !== 0 ? splitVolRange(lo, hi) : [lo, 0, hi, 0]),
        }));
      }
      out.set(id, { guard: dv.getUint16(o + 2, true), items });
    }
    o = end;
  }
  return out;
}

/** Map(id → {guard, items}) → payload, ascending by id; null when nothing is
 *  left to say (the section is then dropped). */
export function buildInstModSection(map) {
  const ids = [...(map?.keys() ?? [])].filter((id) => map.get(id).items.length > 0).sort((a, b) => a - b);
  if (ids.length === 0) return null;
  const out = new Uint8Array(ids.reduce((n, id) => n + IMOD_HEADER + map.get(id).items.length * IMOD_ITEM, 0));
  const dv = new DataView(out.buffer);
  let p = 0;
  for (const id of ids) {
    const { guard, items } = map.get(id);
    dv.setUint16(p, id & 0x3ff, true);
    dv.setUint16(p + 2, guard & 0xffff, true);
    dv.setUint16(p + 6, items.length, true);
    p += IMOD_HEADER;
    for (const it of items) {
      const cond = it.kind === MOD_CONDITION;
      out[p] = it.kind;
      out[p + 1] = (it.source & 0x7f) | (it.trigger ? 0x80 : 0);
      out[p + 2] = cond ? it.lo : it.curve;
      out[p + 3] = cond ? it.hi : 0;
      out[p + 4] = it.rest;
      dv.setInt16(p + 6, Math.max(-32768, Math.min(32767, Math.round(it.amount))), true);
      dv.setUint16(p + 8, it.param, true);
      dv.setUint16(p + 10, it.noteLo, true);
      dv.setUint16(p + 12, it.noteHi, true);
      const vol8 = ((it.vLo | it.vHi) & 3) !== 0;
      if (vol8) out[p + 5] = ITEM_VOL8;
      out[p + 14] = vol8 ? volLow(it.volLo, it.vLo) : it.volLo;
      out[p + 15] = vol8 ? volHigh(it.volHi, it.vHi) : it.volHi;
      p += IMOD_ITEM;
    }
  }
  return out;
}
