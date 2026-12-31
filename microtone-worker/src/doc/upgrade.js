// Format version 2 → 3: widening a project's pattern cells (file format §5.1).
//
// The wide cell exists to serve surround songs, so this runs when a project
// first declares one. It is a ONE-WAY door — the wide cell can say things the
// 8-byte cell cannot (a source behind the listener, a volume between two of the
// old steps, a second effect), so there is no defined way back and the editor
// asks before doing it.
//
// Everything here is pure byte-shuffling over pattern images, deliberately
// separate from the Document so it can be tested on its own and so the mapping
// table in the spec has exactly one implementation.

import { PATTERN_SIZE, PATTERN_SIZE_WIDE } from "../../core/format/taud-const.js";
import { EffectOp } from "../../core/engine/tables.js";
import { TaudPlayData } from "../../core/engine/state.js";

/** A 6-bit column value in the wide cell's 8-bit units: 0x3F ↦ 255, exactly. */
export function widenVolume(v6) {
  return Math.round((Math.min(v6, 63) * 255) / 63);
}

/**
 * One 512-byte pattern image → its 1024-byte equivalent. Field by field:
 *
 *   volume    value scaled ×255/63, FINE's direction bit 5 → bit 7
 *   panning   SET becomes the azimuth the v2 engine would have derived
 *             ((v << 2) | (v >> 4), i.e. the front arc); slides and FINE keep
 *             their magnitude verbatim, because a pan-byte step and an azimuth
 *             step are the same unit — only FINE's direction bit moves, to `A`
 *   effects   copied into slot 1; slot 2 empty. `M` (lane volume) is the one
 *             effect whose ARGUMENT is an absolute volume level, so it scales
 *   elevation 0 — a v2 song has no height to carry
 */
export function widenPattern(src) {
  const out = new Uint8Array(PATTERN_SIZE_WIDE);
  for (let r = 0; r < 64; r++) {
    const s = r * 8;
    const d = r * 16;
    out[d] = src[s];          // note lo
    out[d + 1] = src[s + 1];  // note hi
    out[d + 2] = src[s + 2];  // instrument

    const volByte = src[s + 3];
    const volSel = (volByte >>> 6) & 3;
    const volVal = volByte & 0x3f;
    if (volSel === 3) {
      // FINE: direction rides the top of the value field, which just got wider.
      const mag = widenVolume(volVal & 0x1f);
      out[d + 3] = ((volVal & 0x20) !== 0 ? 0x80 : 0) | Math.min(mag, 0x7f);
    } else {
      out[d + 3] = widenVolume(volVal);
    }

    const panByte = src[s + 4];
    const panSel = (panByte >>> 6) & 3;
    const panVal = panByte & 0x3f;
    let azimuth;
    if (panSel === 0) {
      azimuth = (panVal << 2) | (panVal >>> 4); // the front-arc byte, as before
    } else if (panSel === 3) {
      azimuth = ((panVal & 0x20) !== 0 ? 0x100 : 0) | (panVal & 0x1f);
    } else {
      azimuth = panVal;
    }
    out[d + 4] = azimuth & 0xff;
    out[d + 9] = 0; // elevation

    let effect = src[s + 5];
    let arg = src[s + 6] | (src[s + 7] << 8);
    if (effect === EffectOp.OP_M) {
      // M $xx00 sets an absolute lane volume; the wide cell's is 8-bit.
      arg = (widenVolume((arg >>> 8) & 0x3f) << 8) | (arg & 0xff);
    }
    out[d + 5] = effect;
    out[d + 6] = arg & 0xff;
    out[d + 7] = (arg >>> 8) & 0xff;

    out[d + 8] = (((azimuth >>> 8) & 1) << 7) | (volSel << 4) | panSel;
    // bytes 10..12 (effect 2) and 13..15 (reserved) stay zero
  }
  return out;
}

/** True if `bytes` is a v2 pattern image (the only thing widenPattern accepts). */
export function isNarrowPattern(bytes) {
  return bytes.length === PATTERN_SIZE;
}

/**
 * Widen a whole parsed-shape document in place: every pattern of every song,
 * plus the version stamp. Returns the number of patterns converted.
 */
export function upgradeParsedToWide(parsed) {
  let n = 0;
  for (const song of parsed.songs) {
    song.patterns = song.patterns.map((p) => {
      if (!isNarrowPattern(p)) return p;
      n++;
      return widenPattern(p);
    });
  }
  parsed.fmtVer = 3;
  return n;
}

// ── Format 3 → a version-2 READING, for the module exporters ──
//
// Format 3 is the only format the editor holds, but a .mod or an .it is a
// version-2 world: a 6-bit volume column, a front-arc panning column, one
// effect a row. There is no downgrade of the FILE (§5.5), and this is not one:
// it is a view an exporter reads — exactly the inverse of widenPattern, so a
// song that came from version 2 reads back as the cells it was — and it counts
// what the wide cell said that a narrow one cannot, for the export to report.
// Notes keep their 65536-TET fraction; the exporters take pitch as a number.


const SEL_FINE = 3;

/**
 * An 8-bit column value back in 6-bit units: `v8 >> 2`, the engine's own
 * reading of a wide volume against 6-bit data (columns.js narrowVolAxis), so an
 * exporter that picks a key-map zone or a layer by the narrowed volume picks
 * the one Microtone plays. It is also the exact inverse of widenVolume:
 * round(v × 255 ÷ 63) lies in 4v…4v+3 for every v of 0…63.
 */
export function narrowVolume(v8) {
  return Math.min(63, Math.max(0, v8 | 0) >> 2);
}

/** The song command a cell with nothing but a place in it makes wait (`S $Dx00` beside
 *  an A, B, C, T, V or W: mod2taud's way to say that ProTracker's tempo counts
 *  from the next tick), as [op, arg], or null. A module has one effect a row,
 *  and there the command matters, not its few ticks. */
function waitingSongCommand(w) {
  if (w.note !== 0 || w.instrment !== 0 || w.volumeEff !== SEL_FINE || w.volume !== 0) return null;
  const slots = [[w.effect, w.effectArg], [w.effect2, w.effectArg2]];
  const i = slots.findIndex(([op, arg]) => op === EffectOp.OP_S && (arg & 0xf00f) === 0xd000);
  if (i < 0) return null;
  const O = EffectOp;
  return [O.OP_A, O.OP_B, O.OP_C, O.OP_T, O.OP_V, O.OP_W].includes(slots[1 - i][0]) ? slots[1 - i] : null;
}

/** A cell without the plumbing commands a module needs no word for: `Z $D000`,
 *  since a module's glide rests where its command ends; `Z $D100` beside a glide,
 *  which takes its instrument number's sample by itself; `Z $D110` and `Z $D111`,
 *  a MOD's instrument numbers waiting always and an IT's never (`waits`); and any
 *  that is not defined. Nor for a `7`: modexport.js playedRows writes the rows it
 *  repeats out. The other effect is then the cell's one. */
function liftPlumbing(w) {
  const slots = [[w.effect, w.effectArg], [w.effect2, w.effectArg2]];
  const glides = slots.some(([op]) => op === EffectOp.OP_G || op === EffectOp.OP_L);
  const kept = slots.filter(([op, a]) => op !== EffectOp.OP_7 && (op !== EffectOp.OP_Z || a >>> 12 !== 0xd || a >>> 8 === 0xdf || (a === 0xd100 && !glides)));
  if (kept.length === 2) return w;
  return withSlots(w, ...kept);
}

/** `w` with these [op, arg]s in its effect slots. */
function withSlots(w, [op, a] = [0, 0], [op2, a2] = [0, 0]) {
  return Object.create(w, { effect: { value: op }, effectArg: { value: a }, effect2: { value: op2 }, effectArg2: { value: a2 } });
}

/** One wide cell → its version-2 reading; `lost` counts what did not fit.
 *  `written` is the wide cell itself. */
export function narrowCell(w, lost) {
  const c = new TaudPlayData();
  c.written = w;
  // (A glide that rests here: what an exporter makes of the note after it.)
  const says = (arg) => [[w.effect, w.effectArg], [w.effect2, w.effectArg2]].some(([op, a]) => op === EffectOp.OP_Z && a === arg);
  c.paused = says(0xd000);
  c.waits = says(0xd111);     // …and what an .it has no word for
  w = liftPlumbing(w);
  // A note a glide heads for, from either slot: the glide is the cell's effect,
  // and what stands before it goes along.
  const glides = (op) => op === EffectOp.OP_G || op === EffectOp.OP_L;
  if (w.note >= 0x20 && glides(w.effect2) && !glides(w.effect)) w = withSlots(w, [w.effect2, w.effectArg2], [w.effect, w.effectArg]);
  const waits = waitingSongCommand(w);
  if (waits) w = withSlots(w, waits);
  c.note = w.note;
  c.instrment = w.instrment;

  if (w.volumeEff > SEL_FINE) { c.volumeEff = SEL_FINE; c.volume = 0; } // RESERVED: the no-op
  else if (w.volumeEff === SEL_FINE) {
    const mag = Math.min(31, narrowVolume(w.volume & 0x7f));
    c.volumeEff = SEL_FINE;
    c.volume = mag === 0 ? 0 : ((w.volume & 0x80) !== 0 ? 0x20 : 0) | mag;
  } else {
    c.volumeEff = w.volumeEff;
    c.volume = narrowVolume(w.volume);
  }
  // The wide SET as it stands, for a format whose own volume is finer than
  // 0…63 (an IT or MOD volume of 0…64 is round(v × 64 ÷ 255) of it, exactly
  // the inverse of a converter's round(v × 255 ÷ 64)).
  c.volume8 = c.volumeEff === 0 ? w.volume : null;

  const az = w.azimuth & 0x1ff;
  if (w.panEff > SEL_FINE) { c.panEff = SEL_FINE; c.pan = 0; }
  else if (w.panEff === SEL_FINE) {
    const mag = Math.min(31, az & 0xff);
    c.panEff = SEL_FINE;
    c.pan = mag === 0 ? 0 : ((az & 0x100) !== 0 ? 0x20 : 0) | mag;
    c.panStep = az & 0xff;                  // the whole step, past the narrow column's 31
  } else if (w.panEff === 0) {
    // The front arc is 0 (left) … 256 (right); behind folds onto it the way a
    // stereo song hears it (the left–right component), above is dropped.
    let front = az;
    if (az > 256) front = 512 - az;
    if (az > 256 || w.elevation !== 0) lost.position++;
    c.panEff = 0;
    c.pan = Math.min(63, front >>> 2);
  } else {
    c.panEff = w.panEff;
    c.pan = Math.min(63, az & 0xff);
    c.panStep = az & 0xff;                  // …and past its 63
  }

  // The row's one effect: a second effect by itself is that as much as a first
  // (an importer keeps its note delays in the second slot, say). A `:` alone is
  // nothing, and an LFO's waveform goes the way below in either case.
  const sub2 = (w.effectArg2 >>> 12) & 0xf;
  const wave2 = w.effect2 === EffectOp.OP_S && (sub2 === 3 || sub2 === 4 || sub2 === 5);
  const alone2 = w.effect === 0 && w.effectArg === 0 && w.effect2 !== 0 && w.effect2 !== EffectOp.OP_COLON && !wave2;
  const op = alone2 ? w.effect2 : w.effect, arg = alone2 ? w.effectArg2 : w.effectArg;
  c.effect = op;
  c.effectArg = arg;
  if (op === EffectOp.OP_M) {
    c.effectArg = (narrowVolume((arg >>> 8) & 0xff) << 8) | (arg & 0xff);
    c.lane8 = (arg >>> 8) & 0xff;   // the wide lane volume, as volume8 is the note's
  }
  // A second effect that only names an LFO's waveform (S $3/$4/$5: the
  // shape an importer writes beside every vibrato) rides along as `lfo2`, for
  // the exporter to judge against what its own format already plays.
  if (wave2) c.lfo2 = w.effectArg2;
  // J with its `:` is one arpeggio of two sixteen-bit offsets (an importer's
  // way to say whole semitones exactly), so the pair goes across together.
  else if (w.effect === EffectOp.OP_J && w.effect2 === EffectOp.OP_COLON) c.arp = [w.effectArg, w.effectArg2];
  else if (!alone2 && (w.effect2 !== 0 || w.effectArg2 !== 0)) {
    lost.effect2++;
    // …unless the exporter finds it another place (Impulse Tracker's volume
    // column glides), so it goes along to be asked about.
    c.second = [w.effect2, w.effectArg2];
  }
  return c;
}

/**
 * A read-only version-2 view of a format-3 document for an exporter: the same
 * document (instruments, names, cues, every method) with each song's patterns
 * narrowed. Returns {doc, lost: {effect2, position}} — counted over song
 * `countSong` alone when given (the one being exported); a narrow document
 * comes back as itself with nothing lost.
 */
export function narrowedForExport(doc, countSong = -1) {
  const lost = { effect2: 0, position: 0 };
  if (!doc.wideCells) return { doc, lost };
  const view = Object.create(doc);
  view.wideCells = false;
  view.fmtVer = 2;
  const scratch = { effect2: 0, position: 0 };
  view.songs = doc.songs.map((song, i) => {
    const s = Object.create(song);
    const tally = countSong < 0 || i === countSong ? lost : scratch;
    s.patterns = song.patterns.map((rows) => rows && rows.map((cell) => narrowCell(cell, tally)));
    return s;
  });
  return { doc: view, lost };
}
