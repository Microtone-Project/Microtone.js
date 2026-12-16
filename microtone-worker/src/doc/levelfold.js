// A soundfont's instruments made as loud as their samples allow, their level
// carried by the knob a person turns (TAUD_SOUND_ARCHIVE.md §9.6): every
// instrument's loudest player — its record, if it plays its own sample or a
// patch inherits its attenuation, and every patch with an `x` block — is
// brought to unity, and what that took is moved into
//   - its Global Volume (byte 171), for an instrument played on its own, or
//   - the Mix Volume of the layers that play it, for an instrument only ever
//     reached as a layer of a Layered metainstrument (a layer's voice reads
//     its own record's Global Volume, never the metainstrument's).
// The instrument sounds as it did: each attenuation octet takes back what the
// knob's step did not (to the sixteenth of a decibel near unity, the octet
// table's own step further down). The knob is rounded UP, so no player is
// ever raised past unity: at Global Volume 255 nothing is boosted. A quiet
// library (Ivy Audio's piano: every patch 22–45 dB down) comes in at a low
// Global Volume with its patches near unity, rather than at 255 with every
// one of seven thousand patches 30 dB down.
//
// An import's step, not an archive's: archives and conversions keep their
// attenuations where the source put them (tsar.test.js pins a program against
// sf2bank.py's build of it). Every path that makes a soundfont's presets into
// a project's instruments runs it once: tsarbank.js (New…, Import MIDI…
// through an archive) and New… from an .sf2 (importinst.js). Motif does not
// (tsarBank's `keepLevels`): a program builds the bytes it always did, and
// its `layer_gain` sets a layer's mix outright. Folding a folded bank again
// changes nothing.

import { octetEighths, nearestOctet } from "../../core/format/sample-gain.js";
import { imagePoolSize, INST_RECORD_SIZE, NUM_INSTRUMENTS } from "../../core/format/taud-const.js";
import { parseIxmpSection } from "../../core/format/taud-parse.js";
import { splitIxmp, joinIxmp } from "../../core/format/tsar.js";
import { parseReleaseSection } from "../../core/format/release-section.js";

const META_SENTINEL = 0x80;          // record byte 3 bit 7: not a plain sampled record
const TYPE_LAYERED = 0;              // byte 0 high nibble of a Metainstrument
const GV = 171, ATT = 251;           // record bytes
const X_ATT = 31 + 14;               // a patch's x block: its attenuation octet

/** An octet's level in eighths, 0 (the unset sentinel) as unity. */
const eighths = (o) => octetEighths(o);

/** The quietest octet (1…255) at least as loud as `e` eighths. */
function octetAtLeast(e) {
  for (let o = 1; o <= 255; o++) if (octetEighths(o) >= e) return o;
  return 255;
}

/** A player's octet once its knob took `a` eighths (a ≤ 0): `a` given back. */
const raised = (o, a) => nearestOctet(eighths(o) - a);

/**
 * Fold the attenuation of `parsed`'s instruments into their knobs (above).
 * `parsed` is a bank as parseTaud / bankParsed give it; its image and its
 * Ixmp section are rewritten in place, and `parsed` returned.
 */
export function foldLevels(parsed) {
  const img = parsed.sampleInstImage;
  if (!img) return parsed;
  const base = imagePoolSize(img.length);
  const rec = (s) => img.subarray(base + s * INST_RECORD_SIZE, base + (s + 1) * INST_RECORD_SIZE);
  const plain = (r) => (r[3] & META_SENTINEL) === 0;

  const ixSec = parsed.projSections.find((x) => x.fourcc === "Ixmp");
  const entries = ixSec ? splitIxmp(ixSec.payload) : [];
  const patchesOf = new Map();       // slot → its last entry's patches (the one that plays)
  for (const e of entries) patchesOf.set(e.header[0] | ((e.header[3] & 0x03) << 8), e.patches);

  // who reaches whom: layers of Layered metainstruments, and anything else
  const layerRefs = new Map();       // child slot → [{record, at}] (at = the layer's mix byte)
  const otherRefs = new Set();       // FM operators, release instruments
  for (let s = 1; s < NUM_INSTRUMENTS; s++) {
    const r = rec(s);
    if (plain(r)) continue;
    const type = r[0] >>> 4, count = r[1];
    for (let n = 0, o = 4; n < count && o + 10 <= INST_RECORD_SIZE; n++, o += 10) {
      const child = r[o] | ((r[o + 8] >>> 6) << 8);
      if (child < 1 || child === s) continue;
      if (type === TYPE_LAYERED) {
        if (!layerRefs.has(child)) layerRefs.set(child, []);
        layerRefs.get(child).push({ record: r, at: o + 1 });
      } else otherRefs.add(child);
    }
  }
  const rel = parsed.projSections.find((x) => x.fourcc === "IRel");
  if (rel) for (const { release } of parseReleaseSection(rel.payload).values()) otherRefs.add(release);

  let touched = false;
  for (let s = 1; s < NUM_INSTRUMENTS; s++) {
    const r = rec(s);
    if (!plain(r)) continue;
    const patches = (patchesOf.get(s) ?? []).filter((p) => (p[11] | (p[12] << 8)) > 0);
    const own = (r[4] | (r[5] << 8)) > 0;
    const inherits = own || patches.some((p) => !(p[0] & 0x80));
    const players = patches.filter((p) => p[0] & 0x80).map((p) => p[X_ATT]);
    if (inherits) players.push(r[ATT]);
    if (players.length === 0) continue;
    const loud = Math.max(...players.map(eighths));
    if (loud >= 0) continue;                       // already at unity, or a boost: as it is

    // the knob, and how much of `loud` it took (a, eighths, loud ≤ a ≤ 0)
    let a;
    const layers = layerRefs.get(s)?.filter((l) => l.record[l.at] !== 0);
    if (s > 255 && layers?.length && !otherRefs.has(s)) {
      const first = layers[0];
      const was = eighths(first.record[first.at]);
      first.record[first.at] = octetAtLeast(was + loud);
      a = eighths(first.record[first.at]) - was;
      for (const l of layers.slice(1)) l.record[l.at] = nearestOctet(eighths(l.record[l.at]) + a);
    } else {
      const gv = r[GV];
      if (gv === 0) continue;                      // silent: nothing to carry
      const want = Math.min(gv, Math.max(1, Math.ceil(gv * 10 ** (loud / 160) - 1e-9)));
      if (want === gv) continue;
      r[GV] = want;
      a = 160 * Math.log10(want / gv);
    }
    if (a === 0) continue;
    touched = true;
    if (inherits) r[ATT] = raised(r[ATT], a);
    for (const p of patchesOf.get(s) ?? []) if (p[0] & 0x80) p[X_ATT] = raised(p[X_ATT], a);
  }
  if (touched && ixSec) {
    ixSec.payload = joinIxmp(entries);
    parsed.ixmp = parseIxmpSection(ixSec.payload);
  }
  return parsed;
}
