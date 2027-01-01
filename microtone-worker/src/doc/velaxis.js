// The volume axis of an instrument's gating rectangles — a metainstrument
// layer's or FM operator's range, and an Ixmp patch's — in the units a note's
// volume is written in, 0…255.
//
// A record keeps a bound in six bits, a step of four volumes, and two bits
// beside it (core/engine/inst.js volInRange says where each kind has room for
// them). These are the two ways between those fields and the volumes a person
// reads and types, as pitchedit.js has them for the pitches.

import { ZONE_VOL_MAX, volLow, volHigh, splitVolRange } from "../../core/engine/inst.js";

const clamp = (v) => Math.max(0, Math.min(ZONE_VOL_MAX, v));

/** A patch's first and last volume, 0…255, and a layer's or an operator's. */
export const patchVel = (p) => [clamp(volLow(p.volumeStart, p.vLo)), clamp(volHigh(p.volumeEnd, p.vHi))];
export const layerVel = (l) => [clamp(volLow(l.volStart, l.vLo)), clamp(volHigh(l.volEnd, l.vHi))];

/** The fields that give one the volumes `lo`…`hi`. */
export function patchVelFields(lo, hi) {
  const [volumeStart, vLo, volumeEnd, vHi] = splitVolRange(clamp(lo), clamp(hi));
  return { volumeStart, vLo, volumeEnd, vHi };
}
export function layerVelFields(lo, hi) {
  const [volStart, vLo, volEnd, vHi] = splitVolRange(clamp(lo), clamp(hi));
  return { volStart, vLo, volEnd, vHi };
}

/** What was typed in a bound's field → a volume, 0…255; `was` where it is none. */
export function velTyped(text, was) {
  const v = Math.round(Number(text));
  return String(text).trim() !== "" && Number.isFinite(v) ? clamp(v) : was;
}

/** A range as text, `lo‥hi`. */
export const velRangeText = ([lo, hi]) => `${lo}‥${hi}`;
