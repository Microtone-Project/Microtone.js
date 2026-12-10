// `ILup` — the Project-Data section that gives a record's or a patch's sample
// a LIST OF LOOPS, each in a phase of the note, and its geometry in 32 bits
// (TAUD_FILE_FORMAT.md §9.23; how the engine plays it, engine spec §8.2 "Loop
// lists" and core/engine/c/src/loops.c). Impulse Tracker's sustain loop and
// loop are the list [sustain, held only], [loop, after release only]
// (it2taud.py writes them).
//
// Instrument-scoped. Entries of 16 + 12·n bytes:
//
//   U16  instrument ID (bits 0…9; bits 10…15 RESERVED, 0)
//   U16  $FFFF = the record's own sample, else the patch's index in its Ixmp list
//   U16  guard — CRC-16/CCITT-FALSE over the pointer, length, play start, loop
//        start, loop end (as the record's or patch's fields stand in the file),
//        then the loop mode byte with bits 3…7 cleared
//   U8   bits 0…3 the entry's version (0); bits 4…7 RESERVED, 0
//   U8   n, the number of loops, 0…8
//   U32  sample length, frames
//   U32  play start, frames
//   n ×  U32 loop start, U32 loop end (exclusive), U8 mode (bits 0…1 direction:
//        1 forward, 2 ping-pong; bits 2…3 phase: 0 always, 1 held only, 2 after
//        release only; bit 4 the crossfade's curve, 0 linear, 1 equal power),
//        U8 count (0 = for as long as the phase lasts), U16 crossfade, frames
//        (a forward loop's; 0 = none — engine spec §8.2 "Loop crossfades")
//
// A reader stops at an entry it cannot know (a later version, a reserved bit,
// n > 8), keeping the ones before.

export const ILUP_FOURCC = "ILup";
export const ILUP_HEADER = 16;
export const ILUP_LOOP = 12;
export const ILUP_MAX_LOOPS = 8;
export const ILUP_RECORD = 0xffff;
export const LOOP_FORWARD = 1;
export const LOOP_PINGPONG = 2;
export const PHASE_ALWAYS = 0;
export const PHASE_HELD = 1;
export const PHASE_RELEASED = 2;

/** The guard over a sample's sixteen-bit fields as they stand in the file:
 *  `{ptr, length, playStart, loopStart, loopEnd, loopMode}` — the loop mode
 *  being byte 14 of a record or byte 23 of a patch (bits 3…7 are not covered). */
export function loopsGuard(f) {
  const b = new Uint8Array(13);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, f.ptr >>> 0, true);
  dv.setUint16(4, f.length & 0xffff, true);
  dv.setUint16(6, f.playStart & 0xffff, true);
  dv.setUint16(8, f.loopStart & 0xffff, true);
  dv.setUint16(10, f.loopEnd & 0xffff, true);
  b[12] = f.loopMode & 0x07;
  let crc = 0xffff;
  for (const x of b) {
    crc ^= x << 8;
    for (let k = 0; k < 8; k++) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Entries → the payload (null for none). An entry is `{inst, patch (ILUP_RECORD
 *  for the record), guard, length, playStart, loops: [{start, end, dir, phase,
 *  count, xfade, power}]}` — `xfade` the crossfade in frames (0 or absent: none),
 *  `power` true for an equal-power one. */
export function buildLoopsSection(entries) {
  const list = [...(entries ?? [])];
  if (list.length === 0) return null;
  const size = list.reduce((n, e) => n + ILUP_HEADER + ILUP_LOOP * e.loops.length, 0);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let o = 0;
  for (const e of list) {
    if (e.loops.length > ILUP_MAX_LOOPS) throw new RangeError(`ILup: ${e.loops.length} loops (at most ${ILUP_MAX_LOOPS})`);
    dv.setUint16(o, e.inst & 0x3ff, true);
    dv.setUint16(o + 2, e.patch ?? ILUP_RECORD, true);
    dv.setUint16(o + 4, e.guard & 0xffff, true);
    out[o + 6] = 0;
    out[o + 7] = e.loops.length;
    dv.setUint32(o + 8, e.length >>> 0, true);
    dv.setUint32(o + 12, e.playStart >>> 0, true);
    o += ILUP_HEADER;
    for (const l of e.loops) {
      dv.setUint32(o, l.start >>> 0, true);
      dv.setUint32(o + 4, l.end >>> 0, true);
      out[o + 8] = (l.dir & 3) | ((l.phase & 3) << 2) | (l.power ? 0x10 : 0);
      out[o + 9] = l.count ?? 0;
      dv.setUint16(o + 10, (l.xfade ?? 0) & 0xffff, true);
      o += ILUP_LOOP;
    }
  }
  return out;
}

/** The payload → its entries, in file order, as buildLoopsSection takes them
 *  (with `version`). The walk stops at an entry a reader cannot know. */
export function parseLoopsSection(payload) {
  const out = [];
  if (!payload) return out;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let o = 0;
  while (o + ILUP_HEADER <= payload.length) {
    const id = dv.getUint16(o, true);
    const version = payload[o + 6], n = payload[o + 7];
    if ((id & ~0x3ff) !== 0 || version !== 0 || n > ILUP_MAX_LOOPS) break;
    if (o + ILUP_HEADER + n * ILUP_LOOP > payload.length) break;
    const e = {
      inst: id, patch: dv.getUint16(o + 2, true), guard: dv.getUint16(o + 4, true), version,
      length: dv.getUint32(o + 8, true), playStart: dv.getUint32(o + 12, true), loops: [],
    };
    let q = o + ILUP_HEADER, stop = false;
    for (let k = 0; k < n; k++, q += ILUP_LOOP) {
      const mode = payload[q + 8], dir = mode & 3, phase = (mode >> 2) & 3;
      if (dir === 0 || dir === 3 || phase === 3 || (mode & 0xe0) !== 0) { stop = true; break; }
      e.loops.push({
        start: dv.getUint32(q, true), end: dv.getUint32(q + 4, true), dir, phase, count: payload[q + 9],
        xfade: dv.getUint16(q + 10, true), power: (mode & 0x10) !== 0,
      });
    }
    if (stop) break;
    out.push(e);
    o = q;
  }
  return out;
}
