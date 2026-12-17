// Custom notation definitions — the "nota" Project-Data section
// (terranmon.txt §"nota. Custom notation definition (version 'a')").
//
// A project carries up to 16 custom notations in slots 0..15; songs reference
// them through the sMet notation field with the INTERNAL values 65535 down to
// 65520 (slot 0 = 65535, slot 15 = 65520). A definition is display-only — the
// engine plays raw 4096-TET note words regardless — so edits ride the generic
// setSectionOp ({kind:"section"} dirty tag, no device upload).
//
// A definition (all integers little-endian, like every Taud table):
//   Uint8   slot (notation index 0..15)
//   Uint32  size of the record following this field
//   Uint16  flags (reserved, 0)
//   Uint16  interval in 4096-TET units (octave 0x1000, tritave 0x195C);
//           0 = "no interval system": the table then lists every note the
//           notation can express, absolutely, rather than one period's worth
//   Uint16  reserved (float32 interval, undecided upstream — write 0)
//   Uint16  note count MINUS ONE (12-TET stores 11)
//   Uint16  base note the frequency table is offset against (C4 = 0x5000);
//           0 = default C4. Offsets are unsigned, so an interval-0 notation
//           that reaches below C4 declares its lowest note here. Must be 0
//           for an interval system (the base note IS the root interval's root)
//   Byte[6] reserved
//   Byte[*] name, NUL-terminated UTF-8
//   Byte[*] notation table: one display string per degree in the TAUD CHARSET
//           (the tautfont code page), 0xFF-separated, NUL-terminated
//   Uint16[count] frequency table: 4096-TET offsets from the base note (the
//           period root for an interval system); index 0 must be 0
//
// The suggested standalone serialisation (".taudnot", for sharing definitions
// between projects) is the same repetition behind an 9-byte header:
//   Byte[8] magic \x1E T a u d n o t · Uint8 version 'a'
//
// Symbols use the same 3-char token DSL as core/tuning/pitchtables.js presets
// ([tick][letter][accidental], single-char = CJK), converted to/from the Taud
// charset here. The byte values are transcribed from taut.js `sym` (taut.js:45).

import { ANCHOR_NOTE, SPELL_CHARS } from "../../core/tuning/pitchtables.js";

// ── notation-value ↔ slot mapping ──

export const NOTA_SLOTS = 16;
export const CUSTOM_NOTATION_MIN = 0xfff0; // slot 15
export const CUSTOM_NOTATION_MAX = 0xffff; // slot 0

export function isCustomNotation(value) {
  return value >= CUSTOM_NOTATION_MIN && value <= CUSTOM_NOTATION_MAX;
}
export function notationValueForSlot(slot) { return 0xffff - slot; }
export function slotForNotationValue(value) {
  return isCustomNotation(value) ? 0xffff - value : -1;
}

// ── Taud charset ↔ sym-token DSL ──

const TICK_TO_TAUD = { ".": 0xf9, u: 0x9a, d: 0x9b, U: 0x9c, D: 0x9d };
const TAUD_TO_TICK = Object.fromEntries(
  Object.entries(TICK_TO_TAUD).map(([k, v]) => [v, k]));

// Two-cell accidentals (normal presets): taut sym.accnull/demisharp/… pairs.
// The sesquisharp's left half sits at $84, the byte TSVM's string reader takes
// for its arbitrary-unicode escape, so taut writes it AS that escape — $84,
// "132" (its own code point in decimal), "u" — before its right half.
const ACC2_TO_TAUD = {
  "-": [0xa2, 0xa3], t: [0x80, 0x81], "#": [0x82, 0x83], x: [0x86, 0x87],
  3: [0x88, 0x89], 4: [0x8a, 0x8b], p: [0x8c, 0x8d], b: [0x8e, 0x8f],
  B: [0x92, 0x93], T: [0x94, 0x95],
  s: [0x84, 0x31, 0x33, 0x32, 0x75, 0x85], f: [0x90, 0x91],
};
const TAUD_TO_ACC2 = Object.fromEntries(
  Object.entries(ACC2_TO_TAUD).map(([k, bytes]) => [bytes.join(","), k]));

// Compact one-cell accidentals (Kite-style tokens): taut sym.csharp/….
const ACC1_TO_TAUD = { "-": 0x2d, "#": 0x98, t: 0xa7, p: 0xa8 };
const TAUD_TO_ACC1 = Object.fromEntries(
  Object.entries(ACC1_TO_TAUD).map(([k, v]) => [v, k]));

// Shi'er lü glyph pairs 0xC0C1.. in file order (matches preset 10123's sym).
const CJK_LU = "黃大太夾姑仲蕤林夷南無應";

export const FALLBACK_SYM = " ?-";

/**
 * One sym token → Taud-charset bytes, mirroring taut.js exactly:
 * normal = [letter][acc ×2], Kite = [tick][letter][compact acc], Shi'er lü =
 * [space][pair]. A CJK char outside the known pairs uses the TSVM arbitrary-
 * unicode escape 0x84 + decimal codepoint + 'u'.
 */
export function symTokenToTaud(token) {
  const out = [];
  if (token.length === 1) {
    out.push(0x20);
    const i = CJK_LU.indexOf(token);
    if (i >= 0) out.push(0xc0 + i * 2, 0xc1 + i * 2);
    else {
      out.push(0x84);
      for (const ch of String(token.codePointAt(0))) out.push(ch.charCodeAt(0));
      out.push(0x75); // 'u'
    }
    return out;
  }
  const [tick, letter, acc] = token;
  if (tick !== " ") {
    out.push(TICK_TO_TAUD[tick] ?? 0x20);
    out.push(letter.charCodeAt(0));
    if (acc in ACC1_TO_TAUD) out.push(ACC1_TO_TAUD[acc]);
    else out.push(...(ACC2_TO_TAUD[acc] ?? ACC2_TO_TAUD["-"]));
  } else {
    out.push(letter.charCodeAt(0));
    out.push(...(ACC2_TO_TAUD[acc] ?? ACC2_TO_TAUD["-"]));
  }
  return out;
}

/** Taud-charset bytes → sym token; null when the bytes aren't recognised. */
export function taudToSymToken(bytes) {
  if (bytes.length === 0) return null;
  const b0 = bytes[0];
  // Shi'er lü pair / escaped unicode, taut writes them behind a leading space.
  if (b0 === 0x20 && bytes.length >= 3 && bytes[1] >= 0xc0 && bytes[1] <= 0xd6) {
    const i = (bytes[1] - 0xc0) >> 1;
    return CJK_LU[i] ?? null;
  }
  if ((b0 === 0x20 && bytes[1] === 0x84) || b0 === 0x84) {
    const esc = b0 === 0x84 ? bytes.slice(1) : bytes.slice(2);
    let dec = "";
    for (const b of esc) {
      if (b === 0x75) return dec ? String.fromCodePoint(parseInt(dec, 10)) : null;
      dec += String.fromCharCode(b);
    }
    return null;
  }
  const readAcc = (accBytes) => {
    if (accBytes.length === 0) return "-";
    if (accBytes.length === 1) return TAUD_TO_ACC1[accBytes[0]] ?? null;
    return TAUD_TO_ACC2[accBytes.join(",")] ?? null;
  };
  const isLetter = (b) => b >= 0x41 && b <= 0x5a;
  if (b0 in TAUD_TO_TICK) {
    if (bytes.length < 2 || !isLetter(bytes[1])) return null;
    const acc = readAcc(bytes.slice(2));
    return acc === null ? null : TAUD_TO_TICK[b0] + String.fromCharCode(bytes[1]) + acc;
  }
  if (isLetter(b0)) {
    const acc = readAcc(bytes.slice(1));
    return acc === null ? null : " " + String.fromCharCode(b0) + acc;
  }
  return null;
}

// ── nota payload codec ──

const te = new TextEncoder();
const td = new TextDecoder();

/** Pitch resolution of a definition (flags bits 0–4, the field that was
 *  RESERVED in version 'a'): 0 = version 'a', the 16-bit layout in 4096-TET
 *  units; n = 16…31 = version 'b', every pitch field a U32 in 2^(n−4)-TET
 *  units — sixteen octaves of n bits. Microtone writes 20 (65536-TET, the
 *  format-3 cell's own resolution) whenever a definition needs it. */
export const NOTA_BITS_MASK = 0x1f;
export const NOTA_FINE_BITS = 20;
/** Flags bit 5 (item 374): a SPELLED definition — interval-less only — whose
 *  notation table holds each degree's spelling as up to five printable ASCII
 *  characters ($20…$7E), shown as written across the note column with no
 *  octave digit; an empty one leaves its degree to the nearest 12-TET name. */
export const NOTA_SPELLED = 0x20;

/** A spelling as a definition may hold it: printable ASCII, at most five. */
export function cleanSpelling(text) {
  return [...String(text ?? "")].map((c) => (c >= " " && c <= "~" ? c : "?")).join("").slice(0, SPELL_CHARS);
}

/** Is `def` spelled? Only an interval-less definition can be. */
export function isSpelledDef(def) {
  return def.interval === 0 && (def.flags & NOTA_SPELLED) !== 0;
}

/** True when any pitch of `def` (4096-TET units) has a fractional part. */
function needsFine(def) {
  const frac = (v) => v !== Math.floor(v);
  return frac(def.interval) || frac(def.base ?? 0) || def.table.some(frac);
}

function encodeDef(def) {
  const name = te.encode(def.name ?? "");
  const symBytes = [];
  const syms = def.syms ?? [];
  const spelled = isSpelledDef(def);
  for (let i = 0; i < def.table.length; i++) {
    if (i > 0) symBytes.push(0xff);
    if (spelled) for (const c of cleanSpelling(def.spells?.[i])) symBytes.push(c.charCodeAt(0));
    else symBytes.push(...symTokenToTaud(syms[i] ?? FALLBACK_SYM));
  }
  symBytes.push(0x00);
  // Version 'a' whenever the definition fits it, so a whole-unit notation
  // stays readable by everything that only knows 'a'.
  const bits = needsFine(def) ? NOTA_FINE_BITS : 0;
  const scale = bits ? 2 ** (bits - 16) : 1;
  const w = bits ? 4 : 2; // bytes per pitch field and per table entry
  const size = 2 + 2 + 2 + 2 + 8 + name.length + 1 + symBytes.length + def.table.length * w;
  const out = new Uint8Array(1 + 4 + size);
  const dv = new DataView(out.buffer);
  let o = 0;
  out[o++] = def.slot & 0xff;
  dv.setUint32(o, size, true); o += 4;
  // The spelled bit is written only where it means something.
  const flags = ((def.flags ?? 0) & ~NOTA_BITS_MASK & ~NOTA_SPELLED) | bits | (spelled ? NOTA_SPELLED : 0);
  dv.setUint16(o, flags, true); o += 2;
  const unit = (v) => Math.round(v * scale);
  const nm1 = def.table.length - 1;
  // Base note: 0 means "the default C4", so an unset base stays byte-for-byte
  // what this field held while it was reserved.
  if (bits) {
    dv.setUint32(o, unit(def.interval), true); o += 4; // over the old float32 slot
    dv.setUint16(o, nm1, true); o += 2;
    dv.setUint32(o, unit(def.base ?? 0), true); o += 4;
    o += 4; // reserved
  } else {
    dv.setUint16(o, def.interval & 0xffff, true); o += 2;
    o += 2; // reserved float32-interval field
    dv.setUint16(o, nm1, true); o += 2;
    dv.setUint16(o, (def.base ?? 0) & 0xffff, true); o += 2;
    o += 6; // reserved
  }
  out.set(name, o); o += name.length;
  out[o++] = 0;
  out.set(Uint8Array.from(symBytes), o); o += symBytes.length;
  for (const v of def.table) {
    if (bits) { dv.setUint32(o, unit(v), true); o += 4; }
    else { dv.setUint16(o, v & 0xffff, true); o += 2; }
  }
  return out;
}

/** Serialise definitions (ascending slot order) into a nota section payload. */
export function buildNotaPayload(defs) {
  const parts = [...defs].sort((a, b) => a.slot - b.slot).map(encodeDef);
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * Parse a nota section payload → [{slot, flags, interval, base, name, table, syms,
 * spells?}] — `spells` for a spelled definition (NOTA_SPELLED), whose `syms`
 * are then the nearest names its empty spellings show.
 * Unknown/undecodable symbol strings become null entries in `syms` (the preset
 * builder substitutes FALLBACK_SYM); malformed trailing records are dropped.
 */
export function parseNotaPayload(u8) {
  const defs = [];
  let o = 0;
  while (o + 5 <= u8.length) {
    const slot = u8[o];
    const size = (u8[o + 1] | (u8[o + 2] << 8) | (u8[o + 3] << 16) | (u8[o + 4] << 24)) >>> 0;
    const body = u8.subarray(o + 5, o + 5 + size);
    o += 5 + size;
    if (body.length < 16) break;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const flags = dv.getUint16(0, true);
    const bits = flags & NOTA_BITS_MASK;
    // Pitches come back in 4096-TET units: whole in 'a', with the fraction a
    // finer 'b' definition states (65536-TET: sixteenths).
    const scale = bits ? 2 ** (16 - bits) : 1;
    const interval = bits ? dv.getUint32(2, true) * scale : dv.getUint16(2, true);
    const count = dv.getUint16(6, true) + 1;
    const base = bits ? dv.getUint32(8, true) * scale : dv.getUint16(8, true); // 0 = default C4
    let p = 16;
    const nameEnd = body.indexOf(0, p);
    if (nameEnd < 0) break;
    const name = td.decode(body.subarray(p, nameEnd));
    p = nameEnd + 1;
    // notation table: count strings, 0xFF-separated, the whole table NUL-terminated
    const strings = [];
    let start = p;
    while (p < body.length && strings.length < count) {
      if (body[p] === 0xff || body[p] === 0x00) {
        strings.push(Array.from(body.subarray(start, p)));
        if (body[p] === 0x00) { p++; break; }
        start = ++p;
      } else p++;
    }
    while (strings.length < count) strings.push([]);
    const table = [];
    const w = bits ? 4 : 2;
    for (let i = 0; i < count && p + w <= body.length; i++, p += w) {
      table.push(bits ? dv.getUint32(p, true) * scale : dv.getUint16(p, true));
    }
    while (table.length < count) table.push(0);
    const def = { slot, flags: flags & ~NOTA_BITS_MASK, interval, base, name, table, syms: [] };
    if (isSpelledDef(def)) {
      def.spells = strings.map((b) => cleanSpelling(String.fromCharCode(...b)));
      def.syms = autoAssignSyms(def, "nearest"); // what an empty spelling shows
    } else {
      def.syms = strings.map((b) => taudToSymToken(b));
    }
    defs.push(def);
  }
  return defs;
}

// ── .taudnot standalone file ──

const TAUDNOT_MAGIC = [0x1e, 0x54, 0x61, 0x75, 0x64, 0x6e, 0x6f, 0x74]; // \x1ETaudnot
const TAUDNOT_VERSION_A = 0x61; // 'a' — every definition in 4096-TET
const TAUDNOT_VERSION_B = 0x62; // 'b' — a definition may state its resolution

/** A .taudnot: version 'b' only when some definition needs it, so a file of
 *  whole-unit notations stays readable by an 'a' reader. */
export function buildTaudnot(defs) {
  const payload = buildNotaPayload(defs);
  const out = new Uint8Array(9 + payload.length);
  out.set(TAUDNOT_MAGIC, 0);
  out[8] = defs.some(needsFine) ? TAUDNOT_VERSION_B : TAUDNOT_VERSION_A;
  out.set(payload, 9);
  return out;
}

/** Parse a .taudnot file; returns defs or null when the magic doesn't match. */
export function parseTaudnot(bytes) {
  if (bytes.length < 9) return null;
  for (let i = 0; i < 8; i++) if (bytes[i] !== TAUDNOT_MAGIC[i]) return null;
  if (bytes[8] !== TAUDNOT_VERSION_A && bytes[8] !== TAUDNOT_VERSION_B) return null;
  return parseNotaPayload(bytes.subarray(9));
}

// ── Scala .scl import ──

/**
 * Parse Scala .scl text (https://www.huygens-fokker.org/scala/scl_format.html):
 * '!' lines are comments; first non-comment line = description, second = note
 * count, then one pitch per line — cents when the value contains '.', else a
 * ratio ("3/2" or a bare integer). 1/1 is implicit; the LAST pitch is the
 * formal period (octave/tritave/…). Returns {name, cents:[...]} (cents EXCLUDE
 * the implicit 1/1, INCLUDE the period as the last entry). Throws on malformed
 * input with a human-readable message.
 */
export function parseScl(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => !l.trimStart().startsWith("!"));
  if (lines.length < 2) throw new Error("not a Scala file (missing header lines)");
  const name = lines[0].trim();
  const count = parseInt(lines[1].trim(), 10);
  if (!Number.isFinite(count) || count < 0) throw new Error("bad note count line");
  if (count === 0) throw new Error("empty scale (0 notes)");
  const cents = [];
  for (let i = 0; i < count; i++) {
    const line = lines[2 + i];
    if (line === undefined) throw new Error(`missing pitch line ${i + 1} of ${count}`);
    const tok = line.trim().split(/\s+/)[0];
    if (!tok) throw new Error(`blank pitch line ${i + 1}`);
    let c;
    if (tok.includes(".")) {
      c = parseFloat(tok);
      if (!Number.isFinite(c)) throw new Error(`bad cents value "${tok}"`);
    } else {
      const m = tok.match(/^(\d+)(?:\/(\d+))?$/);
      if (!m) throw new Error(`bad ratio "${tok}"`);
      const num = parseInt(m[1], 10);
      const den = m[2] !== undefined ? parseInt(m[2], 10) : 1;
      if (num <= 0 || den <= 0) throw new Error(`bad ratio "${tok}"`);
      c = 1200 * Math.log2(num / den);
    }
    cents.push(c);
  }
  return { name, cents };
}

/** Cents → 4096-TET units (0x1000 per octave), to the nearest sixteenth: the
 *  65536-TET resolution a format-3 note and a version-'b' definition hold. */
export function centsToUnits(cents) { return Math.round((cents * 65536) / 1200) / 16; }
export function unitsToCents(units) { return (units * 1200) / 4096; }

/**
 * Parsed .scl → a notation definition for `slot`. Degree 0 (the implicit 1/1)
 * becomes table[0] = 0; the last listed pitch becomes the interval. Symbols
 * are auto-assigned by nearest-24-TET (editable afterwards).
 */
export function sclToDef(parsed, slot) {
  const units = parsed.cents.map(centsToUnits);
  const interval = units[units.length - 1];
  const table = [0, ...units.slice(0, -1)];
  const def = { slot, flags: 0, interval, name: parsed.name, table, syms: [] };
  def.syms = autoAssignSyms(def, "nearest");
  return def;
}

// ── symbol auto-assignment ──

// SYM_24 from pitchtables.js — the quarter-tone naming grid used for the
// "nearest" mode (kept local: doc/ must not import from ui/).
const NEAREST_24 = [" C-", " Ct", " C#", " Dp", " D-", " Dt", " D#", " Ep", " E-", " Et", " F-", " Ft",
                    " F#", " Gp", " G-", " Gt", " G#", " Ap", " A-", " At", " A#", " Bp", " B-", " Bt"];
const SEQ_LETTERS = 26; // A..Z

// Sequence-mode variant ladders (item 72.1), as [tick, accidental] pairs of the
// 3-char DSL. A scale with more than 26 degrees can't get a letter each, so the
// letters are spread evenly and the degrees sharing one are told apart by a
// variant from the ladder that fits — ladders ascend, and are the sets the
// notation spec fixes: 2 → [♮ ♯], 3 → [v · ^], 4 → [v · ^ ^^], 5 → [vv v · ^ ^^].
// (The old scheme instead ran A..Z then restarted at A with a tick, so degree 27
// read ·A — a step DOWN from Z, which is why this exists.)
//
// In a TICK-BEARING ladder the middle (·) is the Kite big-dot '.', NOT ' ':
// ' ' means the preset has no tick column at all (12-TET " C-"), while every
// shipped Kite table spells its unmarked degree with the dot (41-TET (Kite)
// ".C-", SYM_96 "." + name). Dropping the dot would render those degrees with a
// blank tick slot — inconsistent with the presets the user already reads.
const SEQ_LADDERS = [
  null,
  [" -"],                               // 1: plain letters, no tick column
  [" -", " #"],                         // 2: ♮ ♯ — still no ticks
  ["d-", ".-", "u-"],                   // 3: v · ^
  ["d-", ".-", "u-", "U-"],             // 4: v · ^ ^^
  ["D-", "d-", ".-", "u-", "U-"],       // 5: vv v · ^ ^^
];
// Past 5 per letter the spec stops naming ladders, so we build them (item 88).
// The whole accidental palette the glyph painter can draw, in ascending pitch
// order — ♭♭♭ ♭♭ ♭ demiflat ♮ demisharp ♯ 𝄪 ♯𝄪 𝄪𝄪:
const ACC_ASC = ["T", "B", "b", "p", "-", "t", "#", "x", "3", "4"];
const ACC_NEUTRAL = 4;                              // index of '-' (♮)
// …and the tick ladder, ascending: vv v · ^ ^^.
const TICK_ASC = ["D", "d", ".", "u", "U"];
const TICK_NEUTRAL = 2;                             // index of '.' (the Kite dot)

/** `k` consecutive entries of `list` centred on `neutral` (the whole list when
 *  it is too short — the caller then cycles). */
function centredWindow(list, neutral, k) {
  if (k >= list.length) return list.slice();
  const start = Math.min(Math.max(neutral - ((k - 1) >> 1), 0), list.length - k);
  return list.slice(start, start + k);
}

/**
 * Variant ladder for `per` degrees sharing one letter. Up to 5 the spec's fixed
 * tick ladders; past that accidentals carry the distinction — a bare A..Z run
 * with only ticks runs out at 5 and used to cycle, which is what made a
 * 1200-EDO table repeat the same symbol every 10 degrees (item 88).
 *   6..10   accidentals alone, ♮ in the middle, no tick column
 *   11..50  accidental (coarse) × tick (fine) — 50 distinct variants, so every
 *           scale up to 26 × 50 = 1300 degrees still names each degree once
 * Beyond that the caller cycles; such a scale is past readable naming anyway.
 */
function ladderFor(per) {
  if (per <= 5) return SEQ_LADDERS[per];
  if (per <= ACC_ASC.length) {
    return centredWindow(ACC_ASC, ACC_NEUTRAL, per).map((a) => " " + a);
  }
  const cross = [];
  for (const acc of ACC_ASC) for (const tick of TICK_ASC) cross.push(tick + acc);
  return centredWindow(cross, ACC_NEUTRAL * TICK_ASC.length + TICK_NEUTRAL, per);
}

/** Sequence mode: plain ascending letters, extended by variant when a scale has
 *  more degrees than letters. Degrees spread evenly over all 26 letters. */
function sequenceSyms(n) {
  const out = [];
  if (n <= SEQ_LETTERS) { // a letter each: A, B, C…
    for (let i = 0; i < n; i++) out.push(" " + String.fromCharCode(0x41 + i) + "-");
    return out;
  }
  const per = Math.ceil(n / SEQ_LETTERS);
  const ladder = ladderFor(per);
  // Even spread → each letter's run is `per` or `per - 1` long, so a run never
  // outgrows its ladder; a degree's variant is its position within that run.
  let runStart = 0, runLetter = 0;
  for (let i = 0; i < n; i++) {
    const letter = Math.floor((i * SEQ_LETTERS) / n);
    if (letter !== runLetter) { runStart = i; runLetter = letter; }
    const v = ladder[(i - runStart) % ladder.length];
    out.push(v[0] + String.fromCharCode(0x41 + letter) + v[1]);
  }
  return out;
}

// Kite fallback for "nearest" (item 223). A scale with two degrees nearer one
// quarter-tone name than any other — 31, 41 or 53 divisions, say — would be
// spelled twice over, and a notation that spells two notes alike cannot be read.
// So such a scale is named the way the shipped Kite tables are, over the twelve
// sharp names of 41-TET (Kite), else the twenty-four quarter-tone names of
// 96-TET (Kite): each name goes to the degree nearest it, spelled with the big
// dot, and the degrees between two of those anchors are counted off from them:
// up from the anchor below for those nearer it, down from the one above for the
// rest (a degree midway goes down), at most two ticks each way. The ticks count
// the scale's own degrees, so this names any scale, not only an equal one; it
// is not Kite's chain-of-fifths spelling of an EDO, whose sharps come from the
// EDO's fifth — those tables ship as presets.
const KITE_GRIDS = [
  ["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"],
  NEAREST_24.map((s) => s.slice(1)),
];

/** The degrees that share a cell's octave digit, so may not share a name: the
 *  whole period of an interval system, and each 12-TET octave of an absolute
 *  table, whose cells take the digit from the pitch (pitchtables.js absOctave). */
function nameGroups(def) {
  const groups = new Map();
  const base = def.base || ANCHOR_NOTE;
  def.table.forEach((units, i) => {
    const key = def.interval === 0 ? Math.floor((base + units - ANCHOR_NOTE) / 0x1000) : 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  return [...groups.values()];
}

function spellsTwice(def, syms) {
  return nameGroups(def).some((g) => new Set(g.map((i) => syms[i])).size < g.length);
}

/** Kite names over `names` (one octave's grid, ascending from C), or null when
 *  a run between two anchors needs more than two ticks either way. */
function kiteSyms(def, names) {
  const n = names.length;
  const out = new Array(def.table.length);
  const pc = (i) => ((def.table[i] % 0x1000) + 0x1000) % 0x1000;
  // A degree's nearest name, circularly, so the top of the octave reads as the
  // next C from below.
  const near = (i) => Math.round((pc(i) * n) / 0x1000) % n;
  const off = (i) => {
    const d = Math.abs(pc(i) - (near(i) * 0x1000) / n);
    return Math.min(d, 0x1000 - d);
  };
  for (const group of nameGroups(def)) {
    const anchor = new Map(); // name → the degree nearest it
    for (const i of group) {
      const a = anchor.get(near(i));
      if (a === undefined || off(i) < off(a)) anchor.set(near(i), i);
    }
    const isAnchor = new Set(anchor.values());
    // Round the octave from an anchor, so every run of unnamed degrees has an
    // anchor before it and one after (past the end, the first again).
    const order = group.slice().sort((a, b) => pc(a) - pc(b) || a - b);
    const first = order.findIndex((i) => isAnchor.has(i));
    const ring = [...order.slice(first), ...order.slice(0, first)];
    // Pitch along the ring, the degrees past the wrap an octave up.
    const at = ring.map((i, k) => pc(i) + (k >= order.length - first ? 0x1000 : 0));
    for (let k = 0; k < ring.length;) {
      const below = ring[k];
      let j = k + 1;
      while (j < ring.length && !isAnchor.has(ring[j])) j++;
      const above = ring[j % ring.length];
      const top = j < ring.length ? at[j] : at[0] + 0x1000;
      const run = ring.slice(k + 1, j);
      const ups = at.slice(k + 1, j).filter((u) => u - at[k] < top - u).length;
      if (ups > 2 || run.length - ups > 2) return null;
      out[below] = TICK_ASC[TICK_NEUTRAL] + names[near(below)];
      run.forEach((i, m) => {
        out[i] = m < ups
          ? TICK_ASC[TICK_NEUTRAL + m + 1] + names[near(below)]
          : TICK_ASC[TICK_NEUTRAL - (run.length - m)] + names[near(above)];
      });
      k = j;
    }
  }
  return out;
}

/**
 * Generate a full sym list for a definition:
 *   'nearest'  nearest quarter-tone name (12-TET letters + demi accidentals),
 *              wrapped into the octave — a musical starting point; when that
 *              would spell two degrees alike, Kite's ups and downs over the
 *              nearest 12-TET names, or quarter-tone names for a scale too
 *              dense for those (kiteSyms above);
 *   'sequence' ascending letters A, B, C…, sharing letters by variant once a
 *              scale outruns the alphabet — a neutral scheme for scales that
 *              fight diatonic names.
 */
export function autoAssignSyms(def, mode = "nearest") {
  const n = def.table.length;
  if (mode === "sequence") return sequenceSyms(n);
  const out = [];
  for (let i = 0; i < n; i++) {
    const deg = ((Math.round((def.table[i] * 24) / 0x1000) % 24) + 24) % 24;
    out.push(NEAREST_24[deg]);
  }
  if (!spellsTwice(def, out)) return out;
  for (const names of KITE_GRIDS) {
    const kite = kiteSyms(def, names);
    if (kite !== null) return kite;
  }
  return out;
}

// ── preset bridge + validation ──

/**
 * Definition → a pitch-table preset consumable by everything in
 * core/tuning/pitchtables.js / cellpaint.js (index = the internal notation value).
 * An interval-less definition (interval 0) becomes an ABSOLUTE preset: the
 * table is every note the notation can express, offset from the definition's
 * base note — or C4 when it declares none, which `presetBase` supplies.
 * ProTracker pitch is the built-in example of the same mode.
 */
export function defToPreset(def) {
  const index = notationValueForSlot(def.slot);
  const name = def.name || `Custom ${def.slot}`;
  const absolute = def.interval === 0;
  // Degrees per OCTAVE drives the type badge. For an interval preset that is
  // the table length (when the interval is the octave); an absolute table has
  // no interval, so measure across the span it actually covers.
  const last = def.table[def.table.length - 1] || 0;
  const density = absolute && def.table.length > 1 && last > 0
    ? Math.round((def.table.length - 1) / (last / 0x1000))
    : def.table.length;
  // A definition may be stated at 65536-TET (version 'b'): the preset is its
  // whole-unit form, as every 4096-TET writer needs it, and finePreset()
  // reads the fraction back out of `exact`.
  const fine = needsFine(def);
  const p = {
    index, name,
    table: fine ? def.table.map(Math.round) : def.table.slice(),
    interval: Math.round(def.interval),
    t: density === 12 && (absolute || def.interval === 0x1000) ? "d"
      : density <= 10 ? "M" : "m",
    sym: def.syms.map((s) => s ?? FALLBACK_SYM),
    custom: true, slot: def.slot,
  };
  // A spelled definition (item 374): its names, the rest by `sym`.
  if (isSpelledDef(def)) p.spell = def.table.map((_, i) => cleanSpelling(def.spells?.[i]) || null);
  // Only carry a base when the definition declares one — 0 means "default C4",
  // which presetBase already supplies, and interval presets never use it.
  if (absolute && def.base) p.base = def.base;
  if (fine) {
    p.exact = def.table.slice();
    if (def.interval !== Math.round(def.interval)) p.exactInterval = def.interval;
    if (absolute && def.base) p.base = Math.round(def.base); // the fine view keeps it whole
  }
  return p;
}

/**
 * Sanity-check a definition; returns issue codes (empty = good):
 *   'count'     no degrees / more than 4096
 *   'zeroFirst' table[0] is not 0 (spec requirement)
 *   'ascending' offsets not strictly ascending
 *   'range'     an offset or the interval exceeds Uint16
 *   'interval'  interval is negative, or not above the last degree
 *   'base'      base note exceeds Uint16, or is declared on an interval system
 *               (there the base note IS the root interval's root, so the field
 *               must stay 0 — move the tuning with the song table instead)
 *
 * interval 0 is legal: it is the spec's "not using an interval system (which
 * means you are responsible for defining every note expressible)" mode, where
 * the degrees are absolute notes rather than one period's worth, so there is
 * no period for them to fit inside.
 */
/** The first custom-notation slot `defs` leaves free, or -1. */
export function freeNotationSlot(defs) {
  for (let slot = 0; slot < NOTA_SLOTS; slot++) if (!defs.some((d) => d.slot === slot)) return slot;
  return -1;
}

export function validateDef(def) {
  const issues = [];
  const t = def.table;
  if (t.length < 1 || t.length > 4096) issues.push("count");
  if (t.length >= 1 && t[0] !== 0) issues.push("zeroFirst");
  for (let i = 1; i < t.length; i++) {
    if (t[i] <= t[i - 1]) { issues.push("ascending"); break; }
  }
  if (t.some((v) => v < 0 || v > 0xffff) || def.interval > 0xffff || def.interval < 0) {
    issues.push("range");
  }
  if (def.interval !== 0
      && (def.interval < 0 || (t.length > 0 && def.interval <= t[t.length - 1]))) {
    issues.push("interval");
  }
  const base = def.base ?? 0;
  if (base < 0 || base > 0xffff || (base !== 0 && def.interval !== 0)) {
    issues.push("base");
  }
  return issues;
}
