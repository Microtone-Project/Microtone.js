// `IRel` — the Project-Data section that gives an instrument a RELEASE
// INSTRUMENT, sounded when a note is let go (TAUD_FILE_FORMAT.md §9.22).
// RESERVED: the format and this codec exist so that a converter or an archive
// can say what its source says (SFZ's `trigger=release`); no engine plays it
// and no editor operation moves it yet — an editor keeps it verbatim, as it
// keeps a section it does not know, and the guard switches off an entry an
// edit has made wrong.
//
// Instrument-scoped. One 12-byte entry per instrument with a release:
//
//   U16  instrument ID (bits 0…9; bits 10…15 RESERVED, 0)
//   U16  release instrument ID (bits 0…9; bits 10…15 RESERVED, 0)
//   U16  flags — bit 0 KEY: at the key's release, even under a sustain pedal
//        (SFZ `trigger=release_key`); clear, at the note's release
//        (`trigger=release`). bit 1 LIVE: none when the note has already
//        fallen silent (ARIA's `rt_dead`). bits 2…15 RESERVED, 0
//   U16  decay — sixteenths of a dB per second the note was held (SFZ
//        `rt_decay`), 0 for none
//   U16  guard — CRC-16/CCITT-FALSE over the instrument's INam entry, $1E,
//        the release instrument's INam entry (as their bytes stand)
//   U16  RESERVED, 0
//
// A reader stops at an entry with a reserved bit set, keeping the ones before.

export const IREL_FOURCC = "IRel";
export const IREL_ENTRY = 12;
/** Flags bit 0: sound at the key's release, the sustain pedal notwithstanding. */
export const IREL_KEY = 0x0001;
/** Flags bit 1: no release once the note has fallen silent. */
export const IREL_LIVE = 0x0002;
const FLAGS_KNOWN = IREL_KEY | IREL_LIVE;

const te = new TextEncoder();

/** The guard for an instrument named `name` whose release instrument is named
 *  `releaseName` (stored `INam` names, escaped): CRC-16/CCITT-FALSE (poly
 *  $1021, init $FFFF, MSB first, no final XOR) over the one, $1E, the other. */
export function releaseGuard(name, releaseName) {
  const a = te.encode(name ?? ""), b = te.encode(releaseName ?? "");
  const bytes = new Uint8Array(a.length + 1 + b.length);
  bytes.set(a, 0);
  bytes[a.length] = 0x1e;
  bytes.set(b, a.length + 1);
  let crc = 0xffff;
  for (const x of bytes) {
    crc ^= x << 8;
    for (let k = 0; k < 8; k++) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** The payload → Map(instrument id → {release, flags, decay, guard}). An entry
 *  with a reserved bit set ends the walk; a second entry for one instrument is
 *  ignored (the first stands). */
export function parseReleaseSection(payload) {
  const out = new Map();
  if (!payload) return out;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let o = 0; o + IREL_ENTRY <= payload.length; o += IREL_ENTRY) {
    const id = dv.getUint16(o, true);
    const release = dv.getUint16(o + 2, true);
    const flags = dv.getUint16(o + 4, true);
    if ((id & ~0x3ff) || (release & ~0x3ff) || (flags & ~FLAGS_KNOWN) || dv.getUint16(o + 10, true)) break;
    if (out.has(id)) continue;
    out.set(id, { release, flags, decay: dv.getUint16(o + 6, true), guard: dv.getUint16(o + 8, true) });
  }
  return out;
}

/** Map(id → {release, flags, decay, guard}) → payload, ascending by id; null
 *  when the map is empty (the section is then dropped). */
export function buildReleaseSection(map) {
  if (!map || map.size === 0) return null;
  const ids = [...map.keys()].sort((a, b) => a - b);
  const out = new Uint8Array(ids.length * IREL_ENTRY);
  const dv = new DataView(out.buffer);
  ids.forEach((id, i) => {
    const e = map.get(id);
    const o = i * IREL_ENTRY;
    dv.setUint16(o, id & 0x3ff, true);
    dv.setUint16(o + 2, e.release & 0x3ff, true);
    dv.setUint16(o + 4, (e.flags ?? 0) & FLAGS_KNOWN, true);
    dv.setUint16(o + 6, Math.max(0, Math.min(0xffff, e.decay ?? 0)), true);
    dv.setUint16(o + 8, e.guard & 0xffff, true);
  });
  return out;
}

/** An entry as a reader takes it (§9.22): null when its guard does not match
 *  the two names, which the edit that broke it would otherwise have left
 *  sounding the wrong instrument. */
export function releaseEntryValid(entry, name, releaseName) {
  return entry && entry.guard === releaseGuard(name, releaseName) ? entry : null;
}
