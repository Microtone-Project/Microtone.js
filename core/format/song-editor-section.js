// `sEdt` — the Project-Data section that carries a song's EDITOR STATE
// (TAUD_FILE_FORMAT.md §9.21, item 388): the marker, what the transport
// readout counts in, and per-cue row highlights. Never playback: a player
// skips it.
//
// Song-scoped like `sMet`, `sMst` and `sLan` (an index, a length, then a
// body), and every part of the body states its own size, so a later version
// can say more without this reader misreading it: a fixed block whose length
// is written first (a field past it reads as 0), then a table of cue records
// whose count and record size are written first (a field past the record size
// reads as 0). Bytes this version does not know are kept through an edit of
// the ones it does.
//
// Body:
//   U16  fixed-block size f (this writer: 8)
//   Byte[f] the fixed block:
//     0  U8   flags — bit 0: a marker is set (offset 4)
//                     bit 1: the transport counts bars and beats
//     1  U8   sub-beat row highlight: rows to a sub-beat, counted from the
//             first row of each beat; 0 = none
//     2  U16  RESERVED, 0
//     4  U32  the marker: an absolute row of the song
//   U16  cue record count n
//   U16  cue record size s (≥ 4; this writer: 4, or 5 once a cue has a
//        sub-beat of its own)
//   Byte[n × s] records, by cue ascending:
//     0  U16  cue index
//     2  U8   primary row highlight (rows to a beat), 0 = the song's
//     3  U8   secondary row highlight (rows to a bar), 0 = the song's
//     4  U8   sub-beat row highlight (s ≥ 5), 0 = the song's; one as long as
//             the beat or longer marks nothing, which is how a cue has none
//             in a song that has one

export const SONG_EDITOR_FOURCC = "sEdt";
/** Fixed-block bytes this writer emits (the reader takes any length). */
export const SONG_EDITOR_FIXED = 8;
/** Cue-record bytes this writer emits (the reader takes any ≥ 4)… */
export const SONG_EDITOR_CUE = 4;
/** …and with a sub-beat in one of them. */
const SONG_EDITOR_CUE_SUB = 5;
/** What gives a cue no sub-beat where the song has one (0 is the song's): no
 *  row of any beat is this far into it. */
export const NO_SUB_BEAT = 255;

/** Fixed block, byte 0, bit 0: the marker at offset 4 is set. */
export const EDITOR_FLAG_MARKER = 0x01;
/** Fixed block, byte 0, bit 1: the transport counts bars and beats. */
export const EDITOR_FLAG_BEATS = 0x02;

/** Does a cue record say anything? */
const cueSays = (r) => !!(r.pri || r.sec || r.sub || r.rest?.some((b) => b !== 0));
const cueCopy = (r) => ({ pri: r.pri, sec: r.sec, sub: r.sub | 0, rest: r.rest ? r.rest.slice() : new Uint8Array(0) });

/** An entry that says nothing. */
export function emptySongEditor() {
  return { fixed: new Uint8Array(SONG_EDITOR_FIXED), cueSize: SONG_EDITOR_CUE, cues: new Map() };
}

/**
 * Decode the section into Map<songIndex, entry>; an entry is
 * `{fixed: Uint8Array, cueSize, cues: Map<cue, {pri, sec, sub, rest}>}` (`rest`:
 * the record's bytes past offset 5, kept for a newer writer). An entry that
 * cannot be read whole ends the walk (what it held is lost, the rest of the
 * file is not).
 */
export function parseSongEditorSection(payload) {
  const out = new Map();
  if (!payload) return out;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let o = 0;
  while (o + 5 <= payload.length) {
    const song = payload[o];
    const size = dv.getUint32(o + 1, true);
    const body = o + 5;
    const end = body + size;
    if (size < 2 || end > payload.length) break;
    o = end;
    const f = dv.getUint16(body, true);
    let p = body + 2;
    if (p + f > end) continue;
    const fixed = new Uint8Array(Math.max(f, SONG_EDITOR_FIXED));
    fixed.set(payload.subarray(p, p + f));
    p += f;
    const cues = new Map();
    let cueSize = SONG_EDITOR_CUE;
    if (p + 4 <= end) {
      const n = dv.getUint16(p, true);
      const s = dv.getUint16(p + 2, true);
      p += 4;
      if (s >= 4 && p + n * s <= end) {
        cueSize = s;
        for (let i = 0; i < n; i++, p += s) {
          const cue = dv.getUint16(p, true);
          if (cues.has(cue)) continue; // a second record for a cue: the first wins
          cues.set(cue, { pri: payload[p + 2], sec: payload[p + 3], sub: s > 4 ? payload[p + 4] : 0, rest: payload.slice(p + 5, p + s) });
        }
      }
    }
    out.set(song, { fixed, cueSize, cues });
  }
  return out;
}

/** Does an entry say nothing at all? */
export function songEditorEmpty(e) {
  if (!e) return true;
  if (e.fixed.some((b) => b !== 0)) return false;
  for (const r of e.cues.values()) if (cueSays(r)) return false;
  return true;
}

/** Encode Map<songIndex, entry>; null when nothing is left to say, so the
 *  section can be dropped. A cue record that says nothing is left out. */
export function buildSongEditorSection(entries) {
  const songs = [...entries.keys()].filter((k) => !songEditorEmpty(entries.get(k))).sort((a, b) => a - b);
  if (songs.length === 0) return null;
  const parts = [];
  for (const s of songs) {
    const e = entries.get(s);
    const recs = [...e.cues.entries()]
      .filter(([, r]) => cueSays(r))
      .sort((a, b) => a[0] - b[0]);
    const rs = Math.max(recs.some(([, r]) => r.sub) ? SONG_EDITOR_CUE_SUB : SONG_EDITOR_CUE, e.cueSize ?? SONG_EDITOR_CUE);
    const bodyLen = 2 + e.fixed.length + 4 + recs.length * rs;
    const out = new Uint8Array(5 + bodyLen);
    const dv = new DataView(out.buffer);
    out[0] = s & 0xff;
    dv.setUint32(1, bodyLen, true);
    dv.setUint16(5, e.fixed.length, true);
    out.set(e.fixed, 7);
    let p = 7 + e.fixed.length;
    dv.setUint16(p, recs.length, true);
    dv.setUint16(p + 2, rs, true);
    p += 4;
    for (const [cue, r] of recs) {
      dv.setUint16(p, cue, true);
      out[p + 2] = r.pri & 0xff;
      out[p + 3] = r.sec & 0xff;
      if (rs > 4) out[p + 4] = r.sub & 0xff;
      if (r.rest && rs > 5) out.set(r.rest.subarray(0, rs - 5), p + 5);
      p += rs;
    }
    parts.push(out);
  }
  const total = parts.reduce((n, a) => n + a.length, 0);
  const all = new Uint8Array(total);
  let o = 0;
  for (const a of parts) { all.set(a, o); o += a.length; }
  return all;
}

/** A copy of an entry (or a fresh one), safe to edit. */
export function songEditorCopy(e) {
  if (!e) return emptySongEditor();
  const cues = new Map();
  for (const [k, r] of e.cues) cues.set(k, cueCopy(r));
  return { fixed: e.fixed.slice(), cueSize: e.cueSize, cues };
}

/** The marker's row, or null. */
export function editorMarker(e) {
  if (!e || !(e.fixed[0] & EDITOR_FLAG_MARKER)) return null;
  const f = e.fixed;
  return (f[4] | (f[5] << 8) | (f[6] << 16) | (f[7] << 24)) >>> 0;
}

/** Set the marker on an entry (edits it in place); null clears it. */
export function setEditorMarker(e, row) {
  const f = e.fixed;
  if (row === null || row === undefined) {
    f[0] &= ~EDITOR_FLAG_MARKER;
    f.fill(0, 4, 8);
    return;
  }
  const v = Math.max(0, Math.floor(row)) >>> 0;
  f[0] |= EDITOR_FLAG_MARKER;
  f[4] = v & 0xff; f[5] = (v >>> 8) & 0xff; f[6] = (v >>> 16) & 0xff; f[7] = (v >>> 24) & 0xff;
}

/** The song's sub-beat row highlight (0: none), and setting it in place. */
export function editorSubBeat(e) { return e?.fixed[1] ?? 0; }
export function setEditorSubBeat(e, rows) { e.fixed[1] = rows & 0xff; }

/**
 * The entry's cue records carried through a structural edit: `cueFrom[k]` is
 * the cue output cue k came from (or −1 / null: a new cue, with no record).
 * A record whose cue no output cue came from goes. Returns a new entry.
 */
export function remapEditorCues(e, cueFrom) {
  const next = songEditorCopy(e);
  next.cues = new Map();
  if (!e) return next;
  cueFrom.forEach((from, k) => {
    const r = from === null || from === undefined || from < 0 ? null : e.cues.get(from);
    if (r) next.cues.set(k, cueCopy(r));
  });
  return next;
}
