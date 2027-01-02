// Project cleanup / renumber operations (items 60, 73, 74). Pure planners
// compute a new song or bank layout; the invertible ops that apply them live in
// ops.js (snapshot swaps, like importBankOp). Families:
//   patterns    — remove unreferenced / renumber, rewriting cue references + pNam
//   bank        — remove unused instruments and their now-orphaned samples
//   instrument  — renumber one instrument, following every reference to it (73)
//   ixmp        — drop unreachable instrument patches (74)
//   export      — a .tsii of chosen instruments, slot numbers kept (229)
//
// Cue words: `cues[cue][ch]` low 15 bits = the lane's pattern index (0x7FFF =
// empty); bit 15 is one bit of the cue's packed instruction word, so a pattern
// remap must preserve it.

import { CUE_EMPTY, PATTERN_SIZE, TAUD_VERSION, instBinOffset, trimImage } from "../../core/format/taud-const.js";
import {
  TaudInst, writePatchesBlob, buildMetaRecord, layerNote, volLow, volHigh, ZONE_VOL_MAX,
} from "../../core/engine/inst.js";
import { EffectOp } from "../../core/engine/tables.js";
import { rowVolumeFromDefault, zoneVolAxis } from "./columns.js";
import { dittoArg } from "./ditto.js";
import { INST_GOBACK, INST_SKIP, INST_JUMP } from "../../core/engine/state.js";
import { sampleSpans, BANK_SECTIONS, cueInfo } from "./document.js";
import { buildPitchExtSection, pitchPatchesOf, tableGroupsOf } from "../../core/format/pitch-ext-section.js";
import { patchLow, patchHigh, layerLow, layerHigh } from "./pitchedit.js";
import { buildIxmpSection } from "./bankmerge.js";
import { regionSpans } from "./sampleregions.js";
import { formantRecordSpans, remapFormantSource } from "./formantedit.js";
import { lyricsWithSlots, lyricsWithRecipes } from "./lyricedit.js";
import { emptyPatternBytes } from "./patterntools.js";
import { cellToBytes, emptyCellBytes } from "./clipboard.js";
import { bankLoopsPayload } from "./loops.js";
import { MOD_CONDITION } from "../../core/format/inst-mod-section.js";
import { opOfLetter, strikeReach } from "./articulations.js";

const PAT_MASK = 0x7fff;

/** Pattern indices referenced by any cue, in order of FIRST appearance
 *  (cue 0 ch 0, ch 1, …, cue 1, …). Excludes empty slots. */
export function referencedPatterns(song) {
  const seen = new Set();
  const order = [];
  for (const words of song.cues) {
    for (const w of words) {
      const pat = w & PAT_MASK;
      if (pat !== PAT_MASK && !seen.has(pat)) { seen.add(pat); order.push(pat); }
    }
  }
  return order;
}

/** New keep-order for "cleanup unused": only cue-referenced patterns, ascending
 *  by old index (stable, predictable numbering). */
export function planCleanupPatterns(song) {
  return [...new Set(referencedPatterns(song))].sort((a, b) => a - b);
}

/** Binary content key of a pattern (its 512 raw bytes as a string). A null/absent
 *  slot uses the empty-pattern content, so it keys the same as a materialised-blank
 *  pattern — the two merge. */
function patternContentKey(pattern) {
  if (!pattern) {
    const bytes = emptyPatternBytes();
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  let s = "";
  for (let r = 0; r < pattern.length; r++) {
    const cell = pattern[r];
    for (let b = 0; b < 8; b++) s += String.fromCharCode(cell.getByte(b));
  }
  return s;
}

/**
 * De-dupe a keep-order: collapse byte-identical patterns onto their FIRST copy
 * in `order` (so with an ascending `order` the survivor is the lowest index).
 * Returns { order, canon }: `order` is the deduped keep-order (survivors only, in
 * their original relative order); `canon` maps every input old index to the old
 * index it merges onto (== itself for a survivor). Feed `canon` to
 * applyPatternOrder so cue words pointing at a duplicate re-target the survivor.
 */
export function planMergeDuplicatePatterns(song, order) {
  const firstByKey = new Map();
  const canon = new Map();
  const merged = [];
  for (const idx of order) {
    const key = patternContentKey(song.patterns[idx]);
    if (firstByKey.has(key)) {
      canon.set(idx, firstByKey.get(key));
    } else {
      firstByKey.set(key, idx);
      canon.set(idx, idx);
      merged.push(idx);
    }
  }
  return { order: merged, canon };
}

// ── renumber (item 253) ──
//
// LANE-MAJOR: lane 1's patterns in cue order take 0000, 0001, …, then lane 2's
// continue from a round number, and so on — so a pattern's number says which
// lane it belongs to. A lane that numbered at most $10 new patterns leaves the
// next lane to start at the next multiple of $10, a longer one at the next
// multiple of $100 (ending at $000F → $0010, at $009F → $0100, at $0103 →
// $0200). When that would run past the last pattern number every lane rounds
// to $10 instead, and when even that does not fit, nothing is rounded.
//
// A BLANK pattern (every cell empty; a name does not count, and goes with it)
// is not given a number at all: a cue slot that played one is emptied to
// $7FFF — but only where that cannot change the sound. The two are not the same thing to the engine. A blank row
// is still a row: it ends whatever the lane's previous row left running (a
// vibrato, a slide, a pending note delay), where an empty slot skips the lane
// and lets it run on. So a slot is emptied only when every row that can be
// the lane's last one before that cue — following the cue flow, `B` jumps and
// `C` breaks, through any empty slots in between — leaves nothing running
// (lingeringRow below). Everywhere else the blank pattern stays, numbered like
// any other.

const RENUMBER_ROUNDING = [[0x10, 0x100], [0x10, 0x10], [1, 1]];
const PAT_LAST = 0x7ffe;

/** Does this row leave something running into the next one — an effect in
 *  either slot (vibrato, a slide, a note delay, anything with memory) or a
 *  volume/panning column slide? A row without any of those leaves the lane in
 *  the state a blank row would. */
function lingeringRow(cell) {
  return cell.effect !== 0 || cell.effect2 !== 0 ||
    cell.volumeEff === 1 || cell.volumeEff === 2 ||
    cell.panEff === 1 || cell.panEff === 2;
}

/** Whether the row's note is where a glide goes: a `G` or `L` in either slot. */
const glides = (c) => [c.effect, c.effect2].some((op) => op === EffectOp.OP_G || op === EffectOp.OP_L);

/** A pattern with a ditto (`7`) in it can replay an effect onto a row whose own
 *  cell says nothing, so none of its rows can be trusted to end quietly. */
function hasDitto(pattern) {
  return pattern.some((cell) => dittoArg(cell, true) !== 0);
}

/**
 * Plan the lane-major renumber. Returns { patterns, cues, pNam, emptied,
 * rounding } — the new pattern array (null in the gaps the rounding leaves,
 * which save as blank patterns), the cue words (sign bits kept), the name list
 * aligned to the new numbers, how many cue slots were emptied, and the
 * rounding that fitted ([size after a short lane, size after a long one]).
 * Materialised patterns no cue plays keep their content: they follow the last
 * lane as a group of their own. Pure — `song` is not touched.
 */
export function planRenumberPatterns(song, patternNames = [], wide = false) {
  const nCues = song.cues.length;
  const nLanes = song.cues.reduce((n, w) => Math.max(n, w.length), 0);
  const blankBytes = emptyCellBytes(wide);
  const blankCache = new Map();
  const isBlank = (idx) => {
    if (blankCache.has(idx)) return blankCache.get(idx);
    const pat = song.patterns[idx];
    let blank = true;
    if (pat) {
      outer: for (const cell of pat) {
        const b = cellToBytes(cell, wide);
        for (let i = 0; i < b.length; i++) if (b[i] !== blankBytes[i]) { blank = false; break outer; }
      }
    }
    blankCache.set(idx, blank);
    return blank;
  };
  const slot = (c, ch) => (song.cues[c][ch] ?? PAT_MASK) & PAT_MASK;

  // Per cue: the rows that can be its last, and the cues that can follow it.
  const finals = [], succ = [];
  for (let c = 0; c < nCues; c++) {
    const info = cueInfo(song.cues[c]);
    const limit = info.rowLimit;
    const rows = new Set([limit - 1]);
    const next = new Set();
    let natural = !info.isHalt;
    for (let ch = 0; ch < nLanes; ch++) {
      const pat = song.patterns[slot(c, ch)];
      if (slot(c, ch) === PAT_MASK || !pat) continue;
      for (let r = 0; r < limit; r++) {
        const cell = pat[r];
        for (const [op, arg] of [[cell.effect, cell.effectArg], [cell.effect2, cell.effectArg2]]) {
          if (op === EffectOp.OP_B) { rows.add(r); next.add(arg); }
          else if (op === EffectOp.OP_C) rows.add(r);
        }
      }
    }
    if (natural) {
      const f = info.flow;
      next.add(f?.type === INST_GOBACK ? Math.max(c - f.arg, 0)
        : f?.type === INST_SKIP ? c + f.arg
        : f?.type === INST_JUMP ? f.arg
        : c + 1);
    }
    finals.push([...rows]);
    succ.push([...next].filter((n) => n < nCues));
  }

  // Lane by lane: which cues can be ENTERED with something still running?
  // Dirt starts at a real pattern whose possible last rows linger, and passes
  // straight through an empty slot (the lane plays nothing there to stop it).
  const cues = song.cues.map((w) => w.slice());
  let emptied = 0;
  for (let ch = 0; ch < nLanes; ch++) {
    const dirty = new Uint8Array(nCues);
    const queue = [];
    const mark = (c) => { if (!dirty[c]) { dirty[c] = 1; queue.push(c); } };
    for (let c = 0; c < nCues; c++) {
      const s = slot(c, ch);
      if (s === PAT_MASK || isBlank(s)) continue;
      const pat = song.patterns[s];
      if (!pat) continue;
      if (hasDitto(pat) || finals[c].some((r) => lingeringRow(pat[r]))) succ[c].forEach(mark);
    }
    while (queue.length) {
      const c = queue.pop();
      if (slot(c, ch) === PAT_MASK) succ[c].forEach(mark);
    }
    for (let c = 0; c < nCues; c++) {
      const s = slot(c, ch);
      if (s !== PAT_MASK && isBlank(s) && !dirty[c]) {
        cues[c][ch] = (cues[c][ch] & 0x8000) | PAT_MASK;
        emptied++;
      }
    }
  }

  // The groups to number: each lane's patterns in cue order, first appearance
  // only, then whatever has content but plays nowhere.
  const seen = new Set();
  const groups = [];
  for (let ch = 0; ch < nLanes; ch++) {
    const g = [];
    for (let c = 0; c < nCues; c++) {
      const s = (cues[c][ch] ?? PAT_MASK) & PAT_MASK;
      if (s !== PAT_MASK && !seen.has(s)) { seen.add(s); g.push(s); }
    }
    if (g.length) groups.push(g);
  }
  const extra = [];
  for (let i = 0; i < song.patterns.length; i++) {
    if (!seen.has(i) && song.patterns[i] && !isBlank(i)) extra.push(i);
  }
  if (extra.length) groups.push(extra);

  let starts = null, rounding = null;
  for (const sizes of RENUMBER_ROUNDING) {
    const at = [];
    let next = 0;
    for (const g of groups) {
      at.push(next);
      next += g.length;
      const size = g.length > 0x10 ? sizes[1] : sizes[0];
      next = Math.ceil(next / size) * size;
    }
    const last = groups.length ? at[at.length - 1] + groups[groups.length - 1].length - 1 : -1;
    if (last <= PAT_LAST) { starts = at; rounding = sizes; break; }
  }
  if (!starts) throw new Error("renumber: more patterns than the format holds");

  const oldToNew = new Map();
  groups.forEach((g, k) => g.forEach((old, i) => oldToNew.set(old, starts[k] + i)));
  const size = groups.length ? starts[starts.length - 1] + groups[groups.length - 1].length : 0;
  const patterns = new Array(size).fill(null);
  const names = new Array(size).fill("");
  for (const [old, nn] of oldToNew) {
    patterns[nn] = song.patterns[old] ?? null;
    names[nn] = patternNames[old] ?? "";
  }
  for (const words of cues) {
    for (let ch = 0; ch < words.length; ch++) {
      const s = words[ch] & PAT_MASK;
      if (s !== PAT_MASK) words[ch] = (words[ch] & 0x8000) | oldToNew.get(s);
    }
  }
  while (names.length && names[names.length - 1] === "") names.pop();
  return { patterns, cues, pNam: names, emptied, rounding };
}

/**
 * Numbers for brand-new patterns in the empty cue slots `slots` (`[{cue, ch}]`),
 * chosen the way the lane-major renumber above numbers patterns — but without
 * moving a single pattern the song already has, so nothing else changes:
 *
 *   * A lane carries on its own run: the first free number after the highest
 *     one it plays. A pattern played on several lanes belongs to the first.
 *   * A lane that plays nothing yet starts where the renumber would start it:
 *     the next multiple of $10 after the nearest lane to its left that plays
 *     something (of $100 when that lane holds more than $10 patterns), or
 *     $0000 when no lane to its left does.
 *   * Either way the search stops at the first number another lane owns, so a
 *     new pattern never lands inside another lane's run. When the lane has no
 *     room left, the pattern starts a run of its own at the next multiple of
 *     $10 after every number in use; when even that is past the last pattern
 *     number, it takes the lowest free one.
 *
 * Over a block the slots are numbered lane by lane, each lane in cue order —
 * the order the renumber visits them — so a block fills each lane's run in
 * sequence. Returns the numbers aligned to `slots`, -1 where none is left.
 * Pure — `song` is not touched.
 */
export function planNewPatternNumbers(song, slots) {
  const used = new Uint8Array(PAT_LAST + 1);
  const owner = new Int16Array(PAT_LAST + 1).fill(-1);
  const nLanes = song.cues.reduce((n, w) => Math.max(n, w.length), 0);
  const top = new Array(Math.max(nLanes, 1 + slots.reduce((m, s) => Math.max(m, s.ch), -1))).fill(-1);
  const count = new Array(top.length).fill(0);
  let maxUsed = -1;
  const claim = (n, lane) => {
    used[n] = 1;
    if (n > maxUsed) maxUsed = n;
    if (lane < 0 || owner[n] >= 0) return;
    owner[n] = lane;
    count[lane]++;
    if (n > top[lane]) top[lane] = n;
  };
  for (let ch = 0; ch < nLanes; ch++) {
    for (let c = 0; c < song.cues.length; c++) {
      const s = (song.cues[c][ch] ?? PAT_MASK) & PAT_MASK;
      if (s !== PAT_MASK) claim(s, ch);
    }
  }
  for (let p = 0; p < song.patterns.length && p <= PAT_LAST; p++) if (song.patterns[p]) claim(p, -1);

  const freeFrom = (n) => { while (n <= PAT_LAST && used[n]) n++; return n <= PAT_LAST ? n : -1; };
  const pick = (lane) => {
    let base = 0;
    if (top[lane] >= 0) base = top[lane] + 1;
    else {
      for (let l = lane - 1; l >= 0; l--) {
        if (top[l] < 0) continue;
        const size = count[l] > 0x10 ? 0x100 : 0x10;
        base = Math.ceil((top[l] + 1) / size) * size;
        break;
      }
    }
    for (let n = base; n <= PAT_LAST; n++) {
      if (owner[n] >= 0 && owner[n] !== lane) break; // another lane's run
      if (!used[n]) return n;
    }
    const after = Math.ceil((maxUsed + 1) / 0x10) * 0x10;
    return after <= PAT_LAST ? freeFrom(after) : freeFrom(0);
  };

  const out = new Array(slots.length).fill(-1);
  const order = slots.map((s, i) => i).sort((a, b) =>
    slots[a].ch - slots[b].ch || slots[a].cue - slots[b].cue);
  for (const i of order) {
    const n = pick(slots[i].ch);
    if (n < 0) break;
    out[i] = n;
    claim(n, slots[i].ch);
  }
  return out;
}

/** True when a renumber plan leaves the song exactly as it is. */
export function renumberIsIdentity(song, plan) {
  if (plan.patterns.length !== song.patterns.length) return false;
  for (let i = 0; i < plan.patterns.length; i++) {
    if ((plan.patterns[i] ?? null) !== (song.patterns[i] ?? null)) return false;
  }
  return plan.cues.every((w, c) => w.every((v, ch) => v === song.cues[c][ch]));
}

/**
 * Apply a keep-order (`order` = old indices in their new position) to a song:
 * returns { patterns, cues, pNam } — a fresh patterns array, cue words rewritten
 * to the new indices (empty slots and the instruction sign bit preserved; a
 * reference to a dropped pattern becomes empty), and a reordered pNam name list
 * (array of strings, aligned to the new indices). Pure — does not mutate `song`.
 * `canon` (optional, from planMergeDuplicatePatterns) re-targets each old index to
 * its merge survivor before the new-index lookup, so cues that played a duplicate
 * follow it onto the survivor.
 */
export function applyPatternOrder(song, order, patternNames, canon = null) {
  const oldToNew = new Map();
  order.forEach((oldIdx, newIdx) => oldToNew.set(oldIdx, newIdx));

  const patterns = order.map((oldIdx) => song.patterns[oldIdx] ?? null);

  const cues = song.cues.map((words) => {
    const out = words.slice();
    for (let ch = 0; ch < out.length; ch++) {
      const w = out[ch];
      const pat = w & PAT_MASK;
      if (pat === PAT_MASK) continue; // empty slot — leave as-is
      const canonPat = canon && canon.has(pat) ? canon.get(pat) : pat; // duplicate → survivor
      const nn = oldToNew.has(canonPat) ? oldToNew.get(canonPat) : PAT_MASK; // dropped → empty
      out[ch] = (w & 0x8000) | (nn & PAT_MASK);
    }
    return out;
  });

  const names = order.map((oldIdx) => patternNames[oldIdx] ?? "");
  // Trim trailing empty names (keep the table compact).
  while (names.length && names[names.length - 1] === "") names.pop();

  return { patterns, cues, pNam: names };
}

/** Encode a name-table string array to its 0x1E-separated payload, or null when
 *  empty (matches Document._nameTable's decode). */
export function encodeNameTable(names) {
  if (!names || names.length === 0) return null;
  const enc = new TextEncoder();
  const segs = names.map((n) => enc.encode(n ?? ""));
  const total = segs.reduce((n, s) => n + s.length, 0) + (segs.length - 1);
  const out = new Uint8Array(Math.max(0, total));
  let off = 0;
  segs.forEach((s, i) => { if (i > 0) out[off++] = 0x1e; out.set(s, off); off += s.length; });
  return out;
}

// ── bank cleanup (instruments + samples) ──

/** Instrument slots actually used: referenced by a pattern cell OR pulled in as
 *  a metainstrument layer child of a used top-level instrument. `instAt(slot)`
 *  returns the decoded TaudInst (for meta-layer closure). */
export function usedInstrumentSlots(song, allUsedSlots, instAt) {
  const used = new Set();
  for (const p of song.patterns) {
    if (!p) continue;
    for (const cell of p) if (cell.instrment !== 0) used.add(cell.instrment & 0xff);
  }
  // Source dependency closure (a used meta pulls in its children — layers,
  // operators, a formant instrument's OPL source).
  const queue = [...used];
  while (queue.length) {
    const inst = instAt(queue.pop());
    if (inst) for (const c of inst.linkedSlots) {
      if (allUsedSlots.has(c) && !used.has(c)) { used.add(c); queue.push(c); }
    }
  }
  return used;
}

/** Sample spans referenced by `slots` (deduped by ptr:len, ptr-sorted).
 *  instAt(slot) → decoded TaudInst. Returns [{ptr, len, key, chan}], where
 *  chan > 0 marks the EXTRA channels of a stereo/multi-channel patch (item 90):
 *  those bytes are live and must survive the pool sweep, but they are not
 *  separate samples — only chan 0 spans carry an SNam name. */
function censusForSlots(instAt, slots, patchOverrides = null) {
  const byKey = new Map();
  const add = (ptr, len, chan = 0) => {
    if (len <= 0) return;
    const key = ptr + ":" + len;
    if (!byKey.has(key)) byKey.set(key, { ptr, len, key, chan });
  };
  for (const s of slots) {
    const inst = instAt(s);
    if (!inst) continue;
    if (!inst.isMeta) add(inst.samplePtr, inst.sampleLength);
    if (inst.isFormant) for (const sl of inst.formant.slots) add(sl.ptr, sl.len);
    // …and a lyric instrument's recipes (item 280).
    if (inst.isFormant) for (const r of inst.lyricEntry?.recipes ?? []) add(r.ptr, r.len);
    const patches = patchOverrides?.has(s) ? patchOverrides.get(s) : inst.extraPatches;
    if (patches) {
      for (const p of patches) {
        add(p.samplePtr, p.sampleLength);
        if (p.hasChanBlock) {
          for (let k = 0; k < Math.min(p.chanPtrs.length, p.chanCount - 1); k++) {
            add(p.chanPtrs[k], p.sampleLength, k + 1);
          }
        }
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.ptr - b.ptr);
}

/**
 * Plan a bank cleanup (items 60 + 147): drop instruments no pattern cell
 * references (keeping meta-layer children of used metas), prune the SURVIVORS'
 * Ixmp patches down to the ones the document can still trigger, and free every
 * sample byte nothing points at any more.
 *
 * Item 147 is the second of those: a used instrument drags its whole patch set
 * in, and a General MIDI drum kit's patch set is most of a project's sample
 * budget. Pruning it here means one Housekeeping button reclaims the space
 * whether it was a whole instrument or one kit note that went unused. The pool
 * sweep already zeroes everything outside the surviving census, so freeing the
 * dropped patches' samples needs nothing beyond censusing the survivors with
 * their pruned patch lists.
 *
 * Returns the NEW bank state for cleanupBankOp:
 *   { image, inam, snam, ixmp, removedInstruments, removedPatches,
 *     removedBlobs, freedSampleBytes, report }
 * `inam`/`snam` are name-table payloads (or null). Pure w.r.t. the doc except a
 * _rebuildInstRegion() to make the image current first.
 */
export function planBankCleanup(doc) {
  if (!doc.sampleInstImage) return { noop: true, removedInstruments: 0, freedSampleBytes: 0 };
  doc._rebuildInstRegion(); // flush pending inst edits into the image
  const instAt = (s) => doc.instruments[s];
  const allUsed = new Set(doc.usedInstrumentSlots());

  // Slots referenced by a pattern cell (any song) + meta-layer dependency
  // closure, release instruments (§9.22) included.
  const used = new Set();
  for (const song of doc.songs) for (const p of song.patterns) {
    if (!p) continue;
    for (const cell of p) if (cell.instrment !== 0) used.add(cell.instrment & 0xff);
  }
  const queue = [...used];
  while (queue.length) {
    const inst = instAt(queue.pop());
    if (inst) for (const c of inst.linkedSlots) {
      if (allUsed.has(c) && !used.has(c)) { used.add(c); queue.push(c); }
    }
  }
  const survivors = [...allUsed].filter((s) => used.has(s));
  const unused = [...allUsed].filter((s) => !used.has(s));

  // Cleaned image: zero the removed instrument records.
  const image = doc.sampleInstImage.slice();
  for (const s of unused) image.fill(0, instBinOffset(image) + s * 256, instBinOffset(image) + (s + 1) * 256);

  // Item 147: the survivors' unreachable patches go too, and their samples with
  // them. `used` is the keep-set, so the removed instruments' blobs drop here
  // rather than in a second filter.
  const prune = planPatchPrune(doc, used);

  // Free sample bytes nothing points at any more: zero the pool outside the
  // surviving census spans (shared samples are kept).
  // Pool REGIONS (item 175) are kept whole: their bytes are claimed by nothing
  // by definition, so a sweep that only spared the census would wipe every long
  // recording loaded into memory. They are the user's source material, not
  // garbage, and Housekeeping never drops one.
  const censusKeep = censusForSlots(instAt, survivors, prune.overrides);
  const keep = [
    ...censusKeep,
    ...doc.sampleRegions().flatMap(regionSpans)
      .map((sp) => ({ ptr: sp.ptr, len: sp.len, chan: sp.chan, key: sp.ptr + ":" + sp.len })),
  ].sort((a, b) => a.ptr - b.ptr);
  const pool = image.subarray(0, instBinOffset(image));
  let freedSampleBytes = 0;
  const zeroRange = (from, to) => {
    for (let i = from; i < to; i++) if (pool[i] !== 0) { pool[i] = 0; freedSampleBytes++; }
  };
  let cursor = 0;
  for (const sp of keep) {
    if (sp.ptr > cursor) zeroRange(cursor, sp.ptr);
    cursor = Math.max(cursor, sp.ptr + sp.len);
  }
  zeroRange(cursor, pool.length);

  // INam: blank removed slots' names.
  const inamArr = doc._nameTable("INam").slice();
  for (const s of unused) if (s < inamArr.length) inamArr[s] = "";
  while (inamArr.length && inamArr[inamArr.length - 1] === "") inamArr.pop();

  // SNam: realign to the surviving census (names keyed by ptr:len identity).
  // Extra stereo channels are live pool spans but not named samples.
  const oldNameByKey = new Map();
  for (const e of doc.sampleList()) oldNameByKey.set(e.ptr + ":" + e.len, e.name);
  // Regions are not named SAMPLES, so they contribute no SNam entry — the table
  // still lines up with sampleList(), which never sees them, so the CENSUS half
  // of the keep-set above is what the names realign to.
  const snamArr = censusKeep.filter((sp) => sp.chan === 0).map((sp) => oldNameByKey.get(sp.key) ?? "");
  while (snamArr.length && snamArr[snamArr.length - 1] === "") snamArr.pop();

  return {
    // A cleanup that empties the pool's top gives the pool back (item 427).
    image: trimImage(image, cursor), inam: encodeNameTable(inamArr), snam: encodeNameTable(snamArr),
    ixmp: prune.ixmp, report: prune.report,
    // A removed instrument's lyrics go with it (item 280).
    ilyr: lyricsWithSlots(doc, (s) => (used.has(s) ? s : null)),
    // …and its release triggers (§9.22);
    irel: doc.releasesWithSlots((s) => (used.has(s) ? s : null)),
    // …and what it made of the lanes' controllers (§9.25);
    imod: doc.instModsWithSlots((s) => (used.has(s) ? s : null)),
    // …and its pitch extensions (§9.18); a pruned patch list keeps its
    // survivors' (the patch objects carry them).
    ipit: doc.pitchExtPayloadAfter(prune.report.map((r) => (r.reason === "orphan" ? { slot: r.slot, drop: true }
      : { slot: r.slot, patches: r.keep, groups: { patches: pitchPatchesOf(r.keep) } })), (s) => used.has(s)),
    removedInstruments: unused.length, freedSampleBytes,
    removedPatches: prune.removedPatches, removedBlobs: prune.removedBlobs,
  };
}

// ── bank export (item 229) ──

/** The slots an export of `slots` carries: those, plus every instrument they
 *  are built from (layers, operators, a formant instrument's source),
 *  transitively — a metainstrument without its sources plays nothing. */
export function bankExportClosure(doc, slots) {
  const all = new Set(doc.usedInstrumentSlots());
  const keep = new Set();
  const queue = [];
  for (const s of slots) if (all.has(s) && !keep.has(s)) { keep.add(s); queue.push(s); }
  while (queue.length) {
    for (const c of doc.instruments[queue.pop()].linkedSlots) {
      if (all.has(c) && !keep.has(c)) { keep.add(c); queue.push(c); }
    }
  }
  return keep;
}

/** What an export of `slots` holds — {instruments, sampleBytes} — without
 *  building it: the export dialog's tally, recounted on every tick. */
export function bankExportSize(doc, slots) {
  const keep = bankExportClosure(doc, slots);
  const census = censusForSlots((s) => doc.instruments[s], keep);
  return { instruments: keep.size, sampleBytes: census.reduce((n, sp) => n + sp.len, 0) };
}

/**
 * Plan a `.tsii` of the instruments `slots` (and what they are built from):
 * the project's own bank with every other instrument taken out, in the shape
 * parseTaud returns, so `new Document(plan).toSaveBytes(…)` writes the file.
 *
 * Slot numbers are KEPT — a bank stands beside songs that name its
 * instruments by number (a .tpif loads over it), so an export of $03 and $11
 * is $03 and $11, not $01 and $02. Kept records go out verbatim with their
 * whole Ixmp patch sets (no pruning: the bank has no patterns to say which
 * patches are reachable); pool bytes no kept instrument points at are zeroed,
 * as a cleanup does, and the names realign to what is left. Pool regions
 * travel with the bank unless `regions` is false. IMix blocks no kept
 * instrument names are retired by the Document's own save.
 *
 * Returns null when the project has no bank. Pure w.r.t. the doc except a
 * _rebuildInstRegion() to make the image current first.
 */
export function planBankExport(doc, slots, { regions = true, pack = [] } = {}) {
  if (!doc.sampleInstImage) return null;
  doc._rebuildInstRegion(); // flush pending inst edits into the image
  const instAt = (s) => doc.instruments[s];
  const keep = bankExportClosure(doc, slots);
  const dropped = doc.usedInstrumentSlots().filter((s) => !keep.has(s));

  const image = doc.sampleInstImage.slice();
  for (const s of dropped) image.fill(0, instBinOffset(image) + s * 256, instBinOffset(image) + (s + 1) * 256);

  const census = censusForSlots(instAt, keep);
  const keptRegions = regions ? doc.sampleRegions() : [];
  const keepSpans = [
    ...census,
    ...keptRegions.flatMap(regionSpans).map((sp) => ({ ptr: sp.ptr, len: sp.len })),
  ].sort((a, b) => a.ptr - b.ptr);
  const pool = image.subarray(0, instBinOffset(image));
  let cursor = 0;
  for (const sp of keepSpans) {
    if (sp.ptr > cursor) pool.fill(0, cursor, sp.ptr);
    cursor = Math.max(cursor, sp.ptr + sp.len);
  }
  pool.fill(0, Math.min(cursor, pool.length), pool.length);
  const sampleBytes = census.reduce((n, sp) => n + sp.len, 0);

  const inamArr = doc._nameTable("INam").slice();
  for (const s of dropped) if (s < inamArr.length) inamArr[s] = "";
  while (inamArr.length && inamArr[inamArr.length - 1] === "") inamArr.pop();

  // SNam lines up with the census, as in planBankCleanup.
  const oldNameByKey = new Map();
  for (const e of doc.sampleList()) oldNameByKey.set(e.ptr + ":" + e.len, e.name);
  const snamArr = census.filter((sp) => sp.chan === 0).map((sp) => oldNameByKey.get(sp.key) ?? "");
  while (snamArr.length && snamArr[snamArr.length - 1] === "") snamArr.pop();

  const ixmp = doc.ixmp
    .filter((e) => keep.has(e.instId & 0x3ff))
    .map((e) => ({ instId: e.instId, count: e.count, blob: Uint8Array.from(e.blob), mode: e.mode ?? 0 }));

  // Only the bank's own sections (§8: a .tsii carries I- and S-scoped data).
  const rebuilt = {
    INam: encodeNameTable(inamArr),
    SNam: encodeNameTable(snamArr),
    Ixmp: ixmp.length > 0 ? buildIxmpSection(ixmp) : null,
    SRgn: keptRegions.length > 0 ? undefined : null, // undefined = verbatim
    // The pitch extensions of the instruments it keeps (§9.18).
    IPit: buildPitchExtSection([...doc.pitchExtMap().entries()]
      .filter(([id]) => keep.has(id)).map(([id, e]) => ({ ...e, instId: id }))),
    // …and the release triggers of the instruments it keeps (§9.22).
    IRel: doc.releasesWithSlots((s) => (keep.has(s) ? s : null)),
    // …and what they make of the lanes' controllers (§9.25).
    IMod: doc.instModsWithSlots((s) => (keep.has(s) ? s : null)),
    // …and its samples' loop lists (§9.23), anchored afresh over the bank's
    // own pool and patches.
    ILup: bankLoopsPayload(doc.loopAnchorsNow(), image, ixmp, (slot) => {
      const inst = new TaudInst(slot);
      inst.loadRecord(image.subarray(instBinOffset(image) + slot * 256, instBinOffset(image) + (slot + 1) * 256));
      return inst;
    }, [...keep]),
  };
  const projSections = [];
  for (const s of doc.projSections) {
    if (!BANK_SECTIONS.includes(s.fourcc)) continue;
    const payload = rebuilt[s.fourcc] === undefined ? s.payload : rebuilt[s.fourcc];
    if (payload !== null) projSections.push({ fourcc: s.fourcc, payload: Uint8Array.from(payload) });
  }
  // The pack's own name, copyright and message (§8), never the project's:
  // `pack` is the sections the export dialog made (instlibrary.js packSections).
  for (const s of pack) {
    if (["PNam", "PCpr", "PMsg"].includes(s.fourcc)) projSections.push({ fourcc: s.fourcc, payload: Uint8Array.from(s.payload) });
  }

  return {
    kind: "tsii",
    fmtVer: TAUD_VERSION, // a bank is the same in a v2 and a v3 file (§5.5)
    is64Channel: false,
    signature: doc.signature,
    // The smallest pool that holds what the bank keeps (item 427).
    sampleInstImage: trimImage(image, cursor),
    songs: [],
    projSections,
    ixmp,
    meta: { projectName: null, songMeta: {} },
    instruments: keep.size,
    regions: keptRegions.length,
    sampleBytes,
  };
}

// ── instrument renumber (item 73) ──

/** Pattern cells (any song) whose instrument byte is `slot`: [{song, pat, row}].
 *  The cell's instrument byte is 8-bit, so a sub-instrument ($100+, reachable
 *  through its metainstrument since item 71) can never be named by one — it must
 *  NOT be masked down to its low byte and match an unrelated $01–$FF slot. */
export function instrumentCellRefs(doc, slot) {
  const refs = [];
  if (slot > 0xff) return refs;
  doc.songs.forEach((song, si) => {
    song.patterns.forEach((p, pi) => {
      if (!p) return;
      p.forEach((cell, row) => {
        if ((cell.instrment & 0xff) === slot) refs.push({ song: si, pat: pi, row });
      });
    });
  });
  return refs;
}

/**
 * Plan an instrument renumber `from` → `to` (item 73). The target must be a FREE
 * note-addressable slot ($01–$FF): occupied targets are refused rather than
 * silently swapped, and $100+ targets aren't offered because a metainstrument's
 * layer copies (item 72) are the way to reach that range.
 *
 * References that are pure wiring always follow the move — the Ixmp blob's slot
 * id, the INam entry, and every metainstrument layer that points at `from`.
 * Pattern cells are a musical choice: they only follow when `remapPatterns` is
 * set, otherwise cells keep referencing the (now empty) old number.
 *
 * Returns {error} or a renumberInstrumentOp plan: {image, inam, ixmp, cells}.
 */
export function planRenumberInstrument(doc, from, to, { remapPatterns = false } = {}) {
  if (!doc.sampleInstImage) return { error: "This project has no sample+instrument image." };
  if (to < 1 || to > 255) return { error: "An instrument number must be $01–$FF." };
  if (from === to) return { error: "The instrument already has that number." };
  const used = new Set(doc.usedInstrumentSlots());
  if (!used.has(from)) return { error: "That instrument slot is empty." };
  if (used.has(to)) {
    return { error: `$${to.toString(16).toUpperCase().padStart(2, "0")} is already taken.` };
  }
  const plan = planRenumberInstruments(doc, [[from, to]], { remapPatterns });
  return plan.error ? plan : { ...plan, from, to };
}

/**
 * Renumber SEVERAL instruments at once — the list's multiple selection, moved
 * by a constant. `moves` is [[from, to], …]; a move onto its own number is
 * dropped. Because every record is lifted out before any is written, a target
 * may be the source of another move (shifting $01–$05 up by one), and the moves
 * may even swap; a target held by an instrument that is NOT moving is refused,
 * as are two moves onto one number. Everything else is the single renumber's
 * rule: wiring always follows, pattern cells only with `remapPatterns`.
 *
 * Returns {error} or a renumberInstrumentOp plan with `moves` (the non-identity
 * [from, to] pairs, in the order given).
 */
export function planRenumberInstruments(doc, moves, { remapPatterns = false } = {}) {
  if (!doc.sampleInstImage) return { error: "This project has no sample+instrument image." };
  const hex = (x) => "$" + x.toString(16).toUpperCase().padStart(2, "0");
  const used = new Set(doc.usedInstrumentSlots());
  const map = new Map();
  for (const [from, to] of moves) {
    if (!used.has(from)) return { error: `${hex(from)} is empty.` };
    if (to < 1 || to > 255) {
      return { error: `${hex(from)} would become ${to < 1 ? "$00 or below" : hex(to)}: an instrument number must be $01–$FF.` };
    }
    if (map.has(from)) return { error: `${hex(from)} is named twice.` };
    if (from !== to) map.set(from, to);
  }
  if (map.size === 0) return { error: "The instruments already have those numbers." };
  const landed = new Set();
  for (const to of map.values()) {
    if (landed.has(to)) return { error: `Two instruments would both become ${hex(to)}.` };
    landed.add(to);
    // A target is free once its own instrument moves away; one that STAYS blocks it.
    if (used.has(to) && !map.has(to)) return { error: `${hex(to)} is already taken.` };
  }
  doc._rebuildInstRegion(); // flush pending inst edits into the image

  const newSlot = (k) => map.get(k) ?? k;
  const image = doc.sampleInstImage.slice();
  const binAt = instBinOffset(image);
  const recOff = (slot) => binAt + slot * 256;
  const lifted = new Map();
  for (const from of map.keys()) lifted.set(from, image.slice(recOff(from), recOff(from) + 256));
  for (const from of map.keys()) image.fill(0, recOff(from), recOff(from) + 256);
  for (const [from, to] of map) image.set(lifted.get(from), recOff(to));

  // Metainstrument layers are raw record bytes, so patch them in the image: the
  // layer's low 8 index bits live at its byte 0, bits 8..9 in the top two bits
  // of its vol-start byte (+8). A meta that moved is patched at its NEW record.
  for (const s of used) {
    const base = recOff(newSlot(s));
    // A formant instrument names its OPL source in its header (§7.6).
    remapFormantSource(image.subarray(base, base + 256), newSlot);
    const layers = doc.instruments[s].metaLayers;
    if (!layers) continue;
    for (const l of layers) {
      const to = map.get(l.instIdx & 0x3ff);
      if (to === undefined) continue;
      image[base + l.rawOffset] = to & 0xff;
      image[base + l.rawOffset + 8] = (l.volStart & 0x3f) | (((to >>> 8) & 0x3) << 6);
    }
  }

  const inamArr = doc._nameTable("INam").slice();
  const top = Math.max(...map.keys(), ...map.values());
  while (inamArr.length <= top) inamArr.push("");
  const names = new Map([...map.keys()].map((from) => [from, inamArr[from]]));
  for (const from of map.keys()) inamArr[from] = "";
  for (const [from, to] of map) inamArr[to] = names.get(from);
  while (inamArr.length && inamArr[inamArr.length - 1] === "") inamArr.pop();

  const ixmp = doc.ixmp.map((e) =>
    map.has(e.instId & 0x3ff) ? { instId: map.get(e.instId & 0x3ff), count: e.count, blob: e.blob, mode: e.mode ?? 0 } : e);

  // Every cell is read from the document as it is NOW, so a note moved onto a
  // number another move vacates is never moved twice.
  const cells = [];
  if (remapPatterns) {
    const low = new Map([...map].filter(([from]) => from <= 0xff));
    if (low.size > 0) {
      doc.songs.forEach((song, si) => {
        song.patterns.forEach((p, pi) => {
          if (!p) return;
          p.forEach((cell, row) => {
            const to = low.get(cell.instrment & 0xff);
            if (to !== undefined) cells.push({ song: si, pat: pi, row, inst: to });
          });
        });
      });
    }
  }

  // Their lyrics follow them (item 280).
  const ilyr = lyricsWithSlots(doc, newSlot);
  // …and so do their pitch extensions (§9.18).
  const ipit = doc.pitchExtWithSlots(newSlot);
  // …and their own notations (§9.20, item 374).
  const intn = doc.instNotationWithSlots(newSlot);
  // …and their release triggers, both ends (§9.22, item 404).
  const irel = doc.releasesWithSlots(newSlot);
  // …and what they make of the lanes' controllers (§9.25, item 422).
  const imod = doc.instModsWithSlots(newSlot);
  return { image, inam: encodeNameTable(inamArr), ixmp, cells, moves: [...map], ilyr, ipit, intn, irel, imod };
}

// ── Ixmp patch cleanup (item 74) ──

/** A patch that can never sound: an empty pitch/velocity range, or no sample. */
// A patch's pitch range in VALUES (doc/pitchedit.js): its first and last
// pitch, field and `IPit` extension together (§9.18), on the sixteenth grid —
// so two zones meeting inside a 4096-TET unit are judged where they meet.
const lowOf = (p) => patchLow(p);
const highOf = (p) => patchHigh(p);
const SIXTEENTH = 1 / 16;
// …and its volume range in volumes, 0…255 (inst.js volInRange).
const softOf = (p) => volLow(p.volumeStart, p.vLo);
const loudOf = (p) => volHigh(p.volumeEnd, p.vHi);

function patchIsDegenerate(p) {
  return p.sampleLength <= 0 || highOf(p) < lowOf(p) || loudOf(p) < softOf(p);
}

/**
 * Is `p`'s rectangle fully covered by the union of `earlier`'s rectangles? Patch
 * order IS trigger-match priority (engine resolvePatch returns the first hit), so
 * a fully-covered patch is unreachable. Exact test: compress the coordinates of
 * every boundary inside p into a grid and check each cell has a coverer — pairwise
 * containment would miss rectangles that only cover p when combined.
 */
function patchIsShadowed(p, earlier) {
  const covers = earlier.filter((q) =>
    !patchIsDegenerate(q) &&
    lowOf(q) <= highOf(p) && highOf(q) >= lowOf(p) &&
    softOf(q) <= loudOf(p) && loudOf(q) >= softOf(p));
  if (covers.length === 0) return false;
  // `step` is the axis's grain: a sixteenth of a unit for pitch, 1 for volume.
  const axis = (lo, hi, starts, ends, step) => {
    const cuts = new Set([lo]);
    for (const v of starts) if (v > lo && v <= hi) cuts.add(v);
    for (const v of ends) if (v >= lo && v < hi) cuts.add(v + step);
    return [...cuts].sort((a, b) => a - b);
  };
  const xs = axis(lowOf(p), highOf(p), covers.map(lowOf), covers.map(highOf), SIXTEENTH);
  const ys = axis(softOf(p), loudOf(p), covers.map(softOf), covers.map(loudOf), 1);
  for (const x of xs) {
    for (const y of ys) {
      // (x, y) is the lowest corner of a compressed cell: if it is covered, the
      // whole cell is (no rectangle boundary runs through a cell's interior).
      const hit = covers.some((q) =>
        x >= lowOf(q) && x <= highOf(q) && y >= softOf(q) && y <= loudOf(q));
      if (!hit) return false;
    }
  }
  return true;
}

/**
 * Usage reachability (item 74, widened by item 147).
 *
 * A patch is reachable when SOME trigger the document can perform resolves to
 * it. The engine truth is trigger.c (triggerMetaOrNote / triggerNote) and
 * inst.js TaudInst.resolvePatch — see TAUD_ENGINE_SPEC.md. Every trigger boils
 * down to a pair `(noteVal, seedVol)` handed to resolvePatch, so the analysis
 * collects the pairs the patterns can produce and resolves them.
 *
 * Some rows do not fix both coordinates: an instrument-byte-only row and a
 * tone-portamento continuation take the pitch (and sometimes the volume) from
 * the LANE'S prior state, and a note with no instrument byte sounds whatever
 * the lane had latched. Those coordinates become WILDCARDS rather than
 * making the whole slot unanalysable, which is what item 147 turns on: the
 * wildcard axis is swept over every value that can change the answer, so the
 * result is still a guaranteed SUPERSET of what can sound — a drum kit played
 * on one note keeps its patches for that note and loses the rest, even though
 * some other lane's porta row leaves a volume unknown.
 *
 * The sweep is exact rather than sampled: resolvePatch returns the FIRST patch
 * whose rectangle contains the pair, so the answer is constant inside every
 * cell of the grid the patch boundaries cut, and one probe per cell sees
 * everything. The volume axis is only 8 bits, so what a layered instrument
 * hands its layers is swept whole: their own zones cut it elsewhere.
 */

/** Wildcard coordinate: "the lane decides, and we do not know what it had". */
const WILD = -2;
/** Every seed volume a wildcard volume can stand for: -1 is "no volume column",
 *  which resolves to the instrument's own Default Note Volume. */
const VOL_SWEEP = Array.from({ length: 257 }, (_, i) => i - 1);

// A note is packed in SIXTEENTHS of a 4096-TET unit: a format-3 cell's pitch
// has four bits below the word (file format §5.1), and packing the bare number
// let a 31-TET note's fraction spill into the volume, so a trimmed key map kept
// the zones for the wrong volumes.
const packPair = (note, vol) => Math.round(note * 16) * 257 + (vol + 1);
const pairNote = (k) => Math.trunc(k / 257) / 16;
const pairVol = (k) => (k % 257) - 1;
const clampNote = (n) => Math.min(Math.max(n, 0x20), 0xffff);

/** `ranges`: spans of pitch, any of it and at any volume, as "low high" → [low, high]
 *  (what an articulation may strike round a note). */
function newDemand() {
  return { pairs: new Set(), wildVolNotes: new Set(), wildNoteVols: new Set(), wildBoth: false, ranges: new Map(), anyRelease: false };
}

/** A demand with sets of its own (expandMetaDemands adds to what it is given). */
export function copyDemand(d) {
  return { pairs: new Set(d.pairs), wildVolNotes: new Set(d.wildVolNotes),
           wildNoteVols: new Set(d.wildNoteVols), wildBoth: d.wildBoth, ranges: new Map(d.ranges), anyRelease: d.anyRelease };
}

const demandOf = (demands, slot) => {
  let d = demands.get(slot);
  if (d === undefined) { d = newDemand(); demands.set(slot, d); }
  return d;
};

/** Record that `slot` can be triggered anywhere from `lo` to `hi`, at any volume. */
function addRange(demands, slot, lo, hi) {
  lo = clampNote(lo); hi = clampNote(hi);
  demandOf(demands, slot).ranges.set(`${lo} ${hi}`, [lo, hi]);
}

/** Record that `slot` can be triggered at (note, vol); either may be WILD. */
function addDemand(demands, slot, note, vol) {
  const d = demandOf(demands, slot);
  if (note === WILD && vol === WILD) d.wildBoth = true;
  else if (note === WILD) d.wildNoteVols.add(vol);
  else if (vol === WILD) d.wildVolNotes.add(note);
  else d.pairs.add(packPair(note, vol));
}

/**
 * Every (slot, note, seedVol) trigger the document's pattern cells can produce.
 * Mirrors row.c's note branches one for one; anything the row leaves to the
 * lane becomes WILD.
 */
export function collectCellDemands(doc) {
  const ts = { wideCells: doc.wideCells };
  const demands = new Map();
  // Which instrument a note-with-no-instrument-byte row sounds depends on what
  // the lane had latched, so every instrument the document names is a
  // candidate. (Scanning by lane would narrow it, but a cue can put any
  // pattern on any lane, so the narrowing would be worth little.)
  const latchable = new Set();
  for (const song of doc.songs) {
    for (const rows of song.patterns) {
      if (!rows) continue;
      for (const cell of rows) if (cell.instrment !== 0) latchable.add(cell.instrment & 0xff);
    }
  }

  // A key-off may name how fast its key comes up (`^`), and that is then the
  // volume its note's release instrument sounds at, whatever the note's was.
  let anyRelease = false;
  for (const song of doc.songs) {
    for (const rows of song.patterns) {
      if (!rows) continue;
      anyRelease ||= rows.some((c) => (c.effect === EffectOp.OP_CARET && (c.effectArg & 0xff) <= 0x7f)
        || (c.effect2 === EffectOp.OP_CARET && (c.effectArg2 & 0xff) <= 0x7f));
      // A pattern ditto (effect 7) replays earlier rows of the same pattern with
      // the destination row's explicit columns patched over them, so the triples
      // it can produce are not the ones written in any single cell. They are
      // still built from THIS pattern's notes and instruments, so pair those up
      // with an unknown volume and let the sweep cover the rest.
      if (hasDitto(rows)) {
        const notes = [...new Set(rows.map((c) => c.note).filter((n) => n >= 0x20))];
        const slots = [...new Set(rows.map((c) => c.instrment).filter((i) => i !== 0))];
        for (const s of slots) for (const n of notes) addDemand(demands, s, n, WILD);
      }
      for (const cell of rows) {
        const note = cell.note;
        const slot = cell.instrment & 0xff;
        const vol = cell.volumeEff === 0 ? zoneVolAxis(ts, cell.volume) : -1;
        if (note === 0x0000) {
          // No note. An instrument byte either TRIGGERS at the lane's current
          // pitch (row.c's E/F/G branch) or swaps the instrument under the
          // sounding note, resolving at that pitch AND the lane's running
          // volume. Both read lane state; the second reads both axes.
          if (slot !== 0) {
            addDemand(demands, slot, WILD, vol);
            addDemand(demands, slot, WILD, WILD);
          }
          continue;
        }
        if (note < 0x0020) continue; // key-off / cut / fade / interrupt: no lookup
        if (slot === 0) {
          // The lane's latched instrument sounds it, seeded from the
          // lane's running volume unless the row SETS one (triggerNote's
          // `instId === 0` branch).
          for (const s of latchable) addDemand(demands, s, note, vol >= 0 ? vol : WILD);
          continue;
        }
        addDemand(demands, slot, note, vol);
        // applyDuplicateCheck runs on every fresh trigger and resolves its own
        // patch at full velocity to compare sample pointers.
        addDemand(demands, slot, note, ZONE_VOL_MAX);
        if (glides(cell)) {
          // Tone porta: on an ALREADY SOUNDING voice the row re-resolves the
          // lane's note and volume under the new instrument instead of
          // triggering (row.c); on a silent one it falls through to the plain
          // trigger recorded above, so both are kept.
          addDemand(demands, slot, WILD, WILD);
        }
      }
    }
  }
  addArticulationDemands(doc, demands, latchable);
  if (anyRelease) for (const d of demands.values()) d.anyRelease = true;
  return demands;
}

/**
 * What the project's articulations strike (§9.26, engine spec §5.12): a note an
 * articulation plays is a key, and the notes sound round it, as far as the articulation
 * reaches. A command on a row of its own takes over the note that sounds, if
 * the articulation is not playing it already: whichever the lane has.
 */
function addArticulationDemands(doc, demands, latchable) {
  const reach = new Map();
  for (const [letter, fx] of doc.articulations()) if (fx.chord.on || fx.steps.on) reach.set(opOfLetter(letter), strikeReach(fx));
  if (reach.size === 0) return;
  /** Can this row leave the lane at a pitch no cell says? */
  const moves = (c) => [[c.effect, c.effectArg], [c.effect2, c.effectArg2]].some(([op, arg]) => op === EffectOp.OP_E || op === EffectOp.OP_F
    || op === EffectOp.OP_G || op === EffectOp.OP_L || (op === EffectOp.OP_S && arg >> 12 === 2) || (op === EffectOp.OP_Z && arg >> 12 === 0xd));
  for (const song of doc.songs) {
    // The patterns lane by lane, and each that no cue plays by itself.
    const lanes = new Map(song.patterns.map((_, p) => [`p${p}`, new Set([p])]));
    for (const words of song.cues) words.forEach((w, ch) => {
      const p = w & PAT_MASK;
      if (p === PAT_MASK) return;
      if (!lanes.has(ch)) lanes.set(ch, new Set());
      lanes.get(ch).add(p);
      lanes.delete(`p${p}`);
    });
    for (const patterns of lanes.values()) {
      const cells = [...patterns].flatMap((p) => song.patterns[p] ?? []);
      const ops = new Set(cells.flatMap((c) => [c.effect, c.effect2]).filter((op) => reach.has(op)));
      if (ops.size === 0) continue;
      const own = [...new Set(cells.map((c) => c.instrment & 0xff))].filter(Boolean);
      const slots = (c) => ((c.instrment & 0xff) !== 0 ? [c.instrment & 0xff] : own.length > 0 ? own : [...latchable]);
      const strike = (c, r) => { for (const s of slots(c)) addRange(demands, s, c.note + r.lo - SIXTEENTH / 4, c.note + r.hi + SIXTEENTH / 4); };
      const notes = cells.filter((c) => c.note >= 0x20), slid = cells.some(moves), ditto = hasDitto(cells);
      for (const op of ops) {
        const has = (c) => c.effect === op || c.effect2 === op, plays = (c) => has(c) && !glides(c);
        for (const c of notes) if (plays(c)) strike(c, reach.get(op));
        const others = notes.filter((c) => !plays(c));
        if (others.length === 0 || !(ditto || cells.some((c) => has(c) && (c.note === 0 || glides(c))))) continue;
        for (const c of others) {
          if (slid) for (const s of slots(c)) addDemand(demands, s, WILD, WILD);
          else strike(c, reach.get(op));
        }
      }
    }
  }
}

/**
 * Fan a metainstrument's demands out onto its layer children, exactly as
 * triggerMetaOrNote does: the gate is the meta's own rectangle at the row's
 * volume (0x3F when the row sets none), each surviving layer is triggered at
 * `note + detune`, and the child's own resolvePatch is seeded from the row
 * volume or — with no volume column — from the CHILD's Default Note Volume.
 *
 * A wildcard note propagates as a wildcard: the child's pitch tracks the
 * meta's, so pinning the layer set at sampled notes would not pin the child's.
 */
function expandMetaDemands(doc, demands) {
  // A release instrument (IRel, §9.22) sounds at its owner's note and struck
  // volume: whatever is demanded of the owner is demanded of it — before the
  // layers, so a layered release passes it on to its own.
  for (const slot of [...demands.keys()]) {
    const rel = doc.instruments[slot]?.releaseSlot ?? 0;
    if (rel === 0 || rel === slot) continue;
    const d = demands.get(slot);
    for (const k of d.pairs) addDemand(demands, rel, pairNote(k), pairVol(k));
    for (const note of d.wildVolNotes) addDemand(demands, rel, note, WILD);
    for (const v of d.wildNoteVols) addDemand(demands, rel, WILD, v);
    if (d.wildBoth) addDemand(demands, rel, WILD, WILD);
    for (const [lo, hi] of d.ranges.values()) addRange(demands, rel, lo, hi);
    if (!d.anyRelease) continue;
    for (const k of d.pairs) addDemand(demands, rel, pairNote(k), WILD);
    if (d.wildNoteVols.size > 0) addDemand(demands, rel, WILD, WILD);
  }
  for (const slot of [...demands.keys()]) {
    const inst = doc.instruments[slot];
    if (!inst?.isMeta || !inst.metaLayers) continue;
    const d = demands.get(slot);
    const emit = (note, vol) => {
      const seedVol = vol >= 0 ? vol : ZONE_VOL_MAX;
      let layers = inst.resolveMetaLayers(note, seedVol);
      if (inst.metaStrict) {
        layers = layers.filter((l) => doc.instruments[l.instIdx & 0x3ff]
          ?.resolvePatch(clampNote(layerNote(l, note)), seedVol) != null);
      }
      // What the layer SOUNDS — a fixed-pitch layer (item 179) demands its own
      // note whatever key reached it, so pruning must keep the zone THAT lands
      // in rather than the one under the trigger.
      for (const l of layers) addDemand(demands, l.instIdx & 0x3ff, clampNote(layerNote(l, note)), vol);
    };
    for (const k of d.pairs) emit(pairNote(k), pairVol(k));
    for (const note of d.wildVolNotes) for (const v of VOL_SWEEP) emit(note, v);
    for (const [lo, hi] of d.ranges.values()) {
      for (const l of inst.metaLayers) {
        const a = Math.max(lo, layerLow(l)), b = Math.min(hi, layerHigh(l) + SIXTEENTH);
        if (a <= b) addRange(demands, l.instIdx & 0x3ff, layerNote(l, a), layerNote(l, b));
      }
    }
    // A layer a controller strikes (IMod, §9.25) sounds at the trigger's own
    // pitch — or the lane's, any — and as loud as the controller's value.
    for (const l of inst.metaLayers) {
      for (const it of doc.instModItems(l.instIdx)) {
        if (it.kind === MOD_CONDITION && it.trigger) addDemand(demands, l.instIdx & 0x3ff, it.param || WILD, WILD);
      }
    }
    if (d.wildBoth || d.wildNoteVols.size > 0) {
      const vols = d.wildBoth ? [WILD] : [...d.wildNoteVols];
      for (const l of inst.metaLayers) {
        for (const v of vols) addDemand(demands, l.instIdx & 0x3ff, WILD, v);
      }
    }
  }
}

/** Everything the document can demand of `slot` — its own notes, and what
 *  reaches it as a metainstrument's layer or another instrument's release
 *  (expandMetaDemands) — as a demand of its own; null when nothing plays it.
 *  A replacement (replaceinst.js) trims the incoming program to it. */
export function slotDemand(doc, slot) {
  const demands = collectCellDemands(doc);
  expandMetaDemands(doc, demands);
  const d = demands.get(slot & 0x3ff);
  if (!d || (d.pairs.size === 0 && d.wildVolNotes.size === 0 && d.wildNoteVols.size === 0 && d.ranges.size === 0 && !d.wildBoth)) return null;
  return copyDemand(d);
}

/** Note probes that see every distinct answer resolvePatch can give `patches`:
 *  one inside each band the patch pitch boundaries cut. */
function noteProbes(patches) {
  // Cut where each range really starts and ends — its values, extension and
  // all (§9.18) — so a zone that begins inside a unit gets its own probe.
  const cuts = new Set([0x20]);
  for (const p of patches) {
    if (lowOf(p) > 0x20) cuts.add(lowOf(p));
    if (highOf(p) < 0xffff + 15 / 16) cuts.add(highOf(p) + SIXTEENTH);
  }
  return [...cuts];
}

/** …and the volumes that do: the instrument's own default (-1), and where each
 *  patch's range begins and ends. */
function volProbes(patches) {
  const cuts = new Set([-1, 0]);
  for (const p of patches) for (const v of [softOf(p), loudOf(p) + 1]) if (v >= 0 && v <= ZONE_VOL_MAX) cuts.add(v);
  return [...cuts];
}

/** The patches `slot` can be triggered on, given everything demanded of it. */
function resolveDemand(doc, slot, demand) {
  const inst = doc.instruments[slot];
  const patches = inst?.extraPatches ?? [];
  const reachable = new Set();
  if (patches.length === 0 || demand === undefined) return reachable;
  const dnv = zoneVolAxis(doc, rowVolumeFromDefault(inst, null, doc.wideCells ? 0xff : 0x3f));
  const volumes = volProbes(patches);
  // Every alternative a trigger may sound is in use (§9.11): one patch in
  // first-match mode, all that contain it in round robin and random.
  const hit = (note, vol) => {
    for (const p of inst.resolvePatches(note, vol >= 0 ? vol : dnv)) reachable.add(p);
  };
  for (const k of demand.pairs) hit(pairNote(k), pairVol(k));
  if (demand.wildVolNotes.size > 0) {
    for (const note of demand.wildVolNotes) for (const v of volumes) hit(note, v);
  }
  if (demand.ranges.size > 0) {
    const spans = [...demand.ranges.values()].sort((a, b) => a[0] - b[0]);
    const within = (n) => spans.some(([lo, hi]) => n >= lo && n <= hi);
    // Where each stretch of them begins, and every band the patches cut in it.
    let end = -1;
    const starts = spans.filter(([lo, hi]) => { const first = lo > end; end = Math.max(end, hi); return first; }).map(([lo]) => lo);
    for (const note of [...starts, ...noteProbes(patches).filter(within)]) for (const v of volumes) hit(note, v);
  }
  if (demand.wildNoteVols.size > 0 || demand.wildBoth) {
    const probes = noteProbes(patches);
    const vols = demand.wildBoth ? volumes : [...demand.wildNoteVols];
    for (const note of probes) for (const v of vols) hit(note, v);
  }
  return reachable;
}

/**
 * Map slot → the Set of its Ixmp patches the document can actually trigger.
 * Every slot carrying patches gets an entry (an empty Set means nothing in the
 * document reaches it). See the block comment above for what makes this sound.
 */
export function reachablePatchSets(doc, demands = collectCellDemands(doc)) {
  expandMetaDemands(doc, demands);
  const out = new Map();
  for (const e of doc.ixmp) {
    const slot = e.instId & 0x3ff;
    if (!out.has(slot)) out.set(slot, resolveDemand(doc, slot, demands.get(slot)));
  }
  return out;
}

/**
 * Prune every Ixmp entry down to the patches that can still be triggered —
 * shared by the Ixmp cleanup (item 74) and the bank cleanup (item 147, which
 * runs it over the instruments it is keeping). `keepSlots` null means every
 * slot; otherwise entries for slots outside it are dropped whole (the caller is
 * deleting those instruments).
 *
 * Reasons a patch goes: `degenerate` (empty rectangle or no sample),
 * `shadowed` (fully covered by higher-priority patches) and `unused` (no
 * trigger in the document resolves to it). An entry whose slot holds no
 * instrument record at all is an `orphan` and goes whole.
 *
 * Returns {ixmp, report, overrides, removedPatches, removedBlobs}; `overrides`
 * maps each touched slot to its surviving patch list, which is what
 * doc.sampleList()/censusForSlots need to see the post-prune census.
 */
function planPatchPrune(doc, keepSlots = null, demands = undefined) {
  const instRegion = doc.sampleInstImage.subarray(doc.poolSize);
  const hasRecord = (slot) =>
    !instRegion.subarray(slot * 256, (slot + 1) * 256).every((b) => b === 0);
  const reachableBySlot = reachablePatchSets(doc, demands);

  const ixmp = [];
  const report = [];
  const overrides = new Map();
  let removedPatches = 0;
  let removedBlobs = 0;
  for (const e of doc.ixmp) {
    const slot = e.instId & 0x3ff;
    const patches = doc.instruments[slot].extraPatches ?? [];
    if (keepSlots !== null && !keepSlots.has(slot)) continue; // the caller drops the slot
    if (!hasRecord(slot)) { // orphan blob: nothing to trigger it
      removedBlobs++;
      removedPatches += patches.length;
      overrides.set(slot, []);
      report.push({ slot, reason: "orphan", dropped: patches.length, kept: 0, keep: [] });
      continue;
    }
    const geomKeep = [];
    let geomDropped = 0;
    // What can hide a patch (§9.11): in first-match mode the ordinary patches
    // before it; in round robin and random nothing hides an ordinary patch —
    // the patches around it are its alternatives. A fallback patch is hidden
    // by ordinary patches anywhere in the list, and by fallbacks before it.
    const ordinary = patches.filter((p) => !p.fallback && !patchIsDegenerate(p));
    const firstMatch = (doc.instruments[slot].patchMode ?? 0) === 0;
    for (const p of patches) {
      const hiders = p.fallback
        ? [...ordinary, ...geomKeep.filter((q) => q.fallback)]
        : firstMatch ? geomKeep.filter((q) => !q.fallback) : [];
      if (patchIsDegenerate(p) || patchIsShadowed(p, hiders)) { geomDropped++; continue; }
      geomKeep.push(p);
    }
    // Usage pass: among the geometrically-reachable survivors, drop any patch no
    // trigger the document can perform actually resolves to.
    const reachable = reachableBySlot.get(slot);
    const keep = reachable ? geomKeep.filter((p) => reachable.has(p)) : geomKeep;
    const dropped = geomDropped + (geomKeep.length - keep.length);
    if (dropped === 0) { ixmp.push(e); continue; }
    removedPatches += dropped;
    overrides.set(slot, keep);
    report.push({ slot, reason: "unreachable", dropped, kept: keep.length, keep });
    if (keep.length === 0) { removedBlobs++; continue; }
    ixmp.push({ instId: e.instId, count: keep.length, blob: writePatchesBlob(keep), mode: e.mode ?? 0 });
  }
  return { ixmp, report, overrides, removedPatches, removedBlobs };
}

/**
 * Plan an Ixmp cleanup (item 74): drop patch entries that can never be triggered.
 *   * orphan    — the blob's instrument slot holds no record at all
 *   * degenerate— empty pitch/velocity range, or a zero-length sample
 *   * shadowed  — fully covered by higher-priority (earlier) patches
 *   * unused    — geometrically reachable, but no trigger the document can
 *                 perform resolves to it (reachablePatchSets)
 * A slot whose patches all drop loses its Ixmp entry. Removing patches can change
 * the sample census, so SNam is realigned by (ptr:len) identity like planBankCleanup,
 * and any pool span that drops out of the census as a result (no surviving patch or
 * base sample anywhere in the document still uses it) is freed the same way a
 * deleted instrument's unique samples are — comparing the whole-document census
 * before vs. after, not just the touched slots, so a span shared with an
 * untouched instrument is correctly kept.
 * Returns {noop:true, …} when nothing is unreachable, else a cleanupBankOp plan
 * (INam passes through unchanged) with a per-slot report.
 *
 * `demands` (collectCellDemands' shape, slot → triggers) stands in for the
 * document's own cells: a bank about to receive a song is trimmed to what
 * that song plays before it is imported (tsarbank.js).
 */
export function planIxmpCleanup(doc, { demands = undefined } = {}) {
  if (!doc.sampleInstImage) return { noop: true, removedPatches: 0, removedBlobs: 0 };
  doc._rebuildInstRegion();
  const { ixmp, report, overrides, removedPatches, removedBlobs } = planPatchPrune(doc, null, demands);
  if (removedPatches === 0) {
    return { noop: true, removedPatches: 0, removedBlobs: 0, report: [] };
  }

  // Preview the post-cleanup census: each touched slot re-evaluated with its
  // SURVIVING patches only. SNam realigns by (ptr:len) identity; any span present
  // before but absent after had every one of its users among the dropped patches,
  // so its pool bytes are freed too (a span still used by an untouched instrument,
  // or by another touched slot's surviving patch, stays in both censuses and is
  // therefore kept).
  const oldCensus = doc.sampleList();
  const oldNameByKey = new Map();
  for (const e of oldCensus) oldNameByKey.set(e.ptr + ":" + e.len, e.name);
  const newCensus = doc.sampleList(overrides);
  const newKeys = new Set(newCensus.map((e) => e.ptr + ":" + e.len));

  const image = doc.sampleInstImage.slice();
  const pool = image.subarray(0, instBinOffset(image));
  let freedSampleBytes = 0;
  for (const e of oldCensus) {
    if (newKeys.has(e.ptr + ":" + e.len)) continue;
    for (const sp of sampleSpans(e)) {
      for (let i = sp.ptr; i < sp.ptr + sp.len; i++) if (pool[i] !== 0) { pool[i] = 0; freedSampleBytes++; }
    }
  }

  const snamArr = newCensus.map((s) => oldNameByKey.get(s.ptr + ":" + s.len) ?? "");
  while (snamArr.length && snamArr[snamArr.length - 1] === "") snamArr.pop();

  return {
    image,
    inam: doc.projSections.find((s) => s.fourcc === "INam")?.payload ?? null,
    snam: encodeNameTable(snamArr),
    ixmp,
    // The surviving patches keep their pitch extensions (§9.18).
    ipit: doc.pitchExtPayloadAfter(report.map((r) => (r.reason === "orphan" ? { slot: r.slot, drop: true }
      : { slot: r.slot, patches: r.keep, groups: { patches: pitchPatchesOf(r.keep) } }))),
    report,
    removedPatches,
    removedBlobs,
    freedSampleBytes,
  };
}

// ── sample delete (item 151) ──

/** Merge [{ptr, len}] spans into sorted, non-overlapping [from, to) intervals. */
function mergedIntervals(spans) {
  const iv = spans.map((s) => [s.ptr, s.ptr + s.len]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** [ptr, ptr+len) minus a sorted list of [a, b) intervals, as {ptr, len}. */
function rangeMinusIntervals(ptr, len, holes) {
  let parts = [{ ptr, len }];
  for (const [ha, hb] of holes) {
    const next = [];
    for (const p of parts) {
      const a = p.ptr, b = p.ptr + p.len;
      if (hb <= a || ha >= b) { next.push(p); continue; }
      if (ha > a) next.push({ ptr: a, len: ha - a });
      if (hb < b) next.push({ ptr: hb, len: b - hb });
    }
    parts = next;
  }
  return parts;
}

/**
 * Delete a pooled sample (item 151): free its bytes and cut every reference to
 * it loose. The census is derived from instruments, so a sample only stops
 * existing once nothing points at it any more:
 *   * a base record bound to it keeps its slot but loses its sample — bytes
 *     0..5 (pointer + length) and the loop markers go, which is the "dangling
 *     pointer" the confirm dialog warns about: the instrument survives, its
 *     notes survive, and it plays nothing until it is given a sample again;
 *   * an Ixmp patch bound to it is dropped, and a slot left with no patches
 *     loses its blob (the base record then answers for the whole range again).
 * Pool bytes are zeroed only where no SURVIVING census span covers them, so a
 * sample overlapping another one can never eat its neighbour's audio.
 *
 * Returns {error} or a cleanupBankOp plan (INam passes through unchanged) with
 * the report the dialog needs: `clearedInsts` (base records left dangling),
 * `patchedInsts` (slots that lost patches), `removedPatches`, `removedBlobs`,
 * `freedSampleBytes`.
 */
export function planDeleteSample(doc, sample) {
  if (!doc.sampleInstImage) return { error: "This project has no sample+instrument image." };
  if (!sample || !(sample.len > 0)) return { error: "The selected sample is empty." };
  doc._rebuildInstRegion(); // flush pending inst edits into the image

  const key = sample.ptr + ":" + sample.len;
  const image = doc.sampleInstImage.slice();
  const binAt = instBinOffset(image);
  const recOff = (s) => binAt + s * 256;

  // Ixmp: drop every patch bound to this sample. A patch that carries it as an
  // EXTRA channel carries it as its first one too (a census entry is keyed by
  // channel 0), so matching ptr:len is the whole test.
  const ixmp = [];
  const patchedInsts = [];
  let removedPatches = 0;
  let removedBlobs = 0;
  for (const e of doc.ixmp) {
    const slot = e.instId & 0x3ff;
    const patches = doc.instruments[slot].extraPatches ?? [];
    const keep = patches.filter((p) => !(p.samplePtr === sample.ptr && p.sampleLength === sample.len));
    if (keep.length === patches.length) { ixmp.push(e); continue; }
    removedPatches += patches.length - keep.length;
    patchedInsts.push({ slot, dropped: patches.length - keep.length, kept: keep.length, keep });
    if (keep.length === 0) { removedBlobs++; continue; }
    ixmp.push({ instId: e.instId, count: keep.length, blob: writePatchesBlob(keep), mode: e.mode ?? 0 });
  }

  // Base records: null the pointer, the length and the loop markers. The rest of
  // the record (envelopes, filter, pan, NNA) is left alone — the instrument is
  // still the instrument, it just has nothing to play.
  const clearedInsts = [];
  for (const s of doc.usedInstrumentSlots()) {
    const inst = doc.instruments[s];
    if (inst.isMeta) continue;
    const o = recOff(s);
    // A formant instrument (item 212): its header is where an ordinary record's
    // pointer is, so its source is cleared at the block, and a consonant slot
    // sounding the sample loses its noise (the consonant itself stays).
    if (inst.isFormant) {
      let hit = false;
      for (const sp of formantRecordSpans(image.subarray(o, o + 256))) {
        if (sp.ptr !== sample.ptr || sp.len !== sample.len) continue;
        hit = true;
        if (sp.role === "source") {
          image.fill(0, o + sp.at, o + sp.at + 3);
          image.fill(0, o + 4, o + 6);
          image.fill(0, o + 10, o + 14);
          image[o + 14] &= ~0x07;
        } else {
          image.fill(0, o + sp.at, o + sp.at + 11); // pointer…gain; the id stays
        }
      }
      if (hit) clearedInsts.push(s);
      continue;
    }
    if (inst.samplePtr !== sample.ptr || inst.sampleLength !== sample.len) continue;
    image.fill(0, o, o + 6);       // 0..3 samplePtr, 4..5 sampleLength
    image.fill(0, o + 10, o + 14); // 10..11 loop start, 12..13 loop end
    image[o + 14] &= ~0x07;        // loop mode + sustain
    clearedInsts.push(s);
  }
  if (clearedInsts.length === 0 && removedPatches === 0) {
    return { error: "Nothing in this project points at that sample." };
  }

  // Only this entry leaves the census: every other one keeps its own users,
  // and nothing else was repointed.
  const oldCensus = doc.sampleList();
  const oldNameByKey = new Map(oldCensus.map((e) => [e.ptr + ":" + e.len, e.name]));
  const newCensus = oldCensus.filter((e) => e.ptr + ":" + e.len !== key);

  const pool = image.subarray(0, instBinOffset(image));
  // Region bytes are kept alongside the surviving census (item 175): a window
  // cut out of a long recording can be deleted without taking the recording
  // with it.
  const keepIv = mergedIntervals([
    ...newCensus.flatMap(sampleSpans),
    ...doc.sampleRegions().flatMap(regionSpans),
  ]);
  let freedSampleBytes = 0;
  const zeroRange = (from, to) => {
    for (let i = from; i < to; i++) if (pool[i] !== 0) { pool[i] = 0; freedSampleBytes++; }
  };
  for (const sp of sampleSpans(sample)) {
    let cur = sp.ptr;
    const end = sp.ptr + sp.len;
    for (const [a, b] of keepIv) {
      if (b <= cur) continue;
      if (a >= end) break;
      if (a > cur) zeroRange(cur, Math.min(a, end));
      cur = Math.max(cur, b);
      if (cur >= end) break;
    }
    if (cur < end) zeroRange(cur, end);
  }

  const snamArr = newCensus.map((e) => oldNameByKey.get(e.ptr + ":" + e.len) ?? "");
  while (snamArr.length && snamArr[snamArr.length - 1] === "") snamArr.pop();

  return {
    image,
    inam: doc.projSections.find((s) => s.fourcc === "INam")?.payload ?? null,
    snam: encodeNameTable(snamArr),
    ixmp,
    // A lyric recipe sounding the sample loses its noise to the generator (item 280).
    ilyr: lyricsWithRecipes(doc, (p, l) => (p === sample.ptr && l === sample.len ? null : undefined)),
    // The patches left keep their pitch extensions (§9.18).
    ipit: doc.pitchExtPayloadAfter(patchedInsts.map((x) => ({
      slot: x.slot, patches: x.keep, groups: { patches: pitchPatchesOf(x.keep) },
    }))),
    clearedInsts, patchedInsts, removedPatches, removedBlobs, freedSampleBytes,
  };
}

// ── instrument delete ──

/** Metainstruments (used slots) that carry `slot` as one of their sources — a
 *  layer, an operator, a formant instrument's OPL source — the "parents" a
 *  delete has to rewire. Returns [{slot, layers}] (layers = how many of that
 *  meta's sources reference this sub-instrument). */
export function metainstrumentParents(doc, slot) {
  const s = slot & 0x3ff;
  const parents = [];
  for (const m of doc.usedInstrumentSlots()) {
    if (m === s) continue;
    const n = doc.instruments[m].sourceSlots.filter((k) => k === s).length;
    if (n > 0) parents.push({ slot: m, layers: n });
  }
  return parents;
}

/** Sample spans (ptr:len) whose EVERY census user is in `slots` — the bytes a
 *  delete of that whole set can free without stealing a survivor's sample. Uses
 *  the deduped census (base insts + Ixmp patches); a shared span (a user outside
 *  the set) is never listed. A stereo sample frees BOTH of its channels.
 *  Returns [{ptr, len}]. */
export function uniqueSampleSpansForSet(doc, slots) {
  const set = slots instanceof Set ? slots : new Set(slots);
  return doc.sampleList()
    .filter((e) => e.users.every((u) => set.has(u)))
    .flatMap((e) => sampleSpans(e).map((sp) => ({ ptr: sp.ptr, len: sp.len })));
}

/** Sample spans only `slot` uses (the single-slot case of the above). */
export function uniqueSampleSpans(doc, slot) {
  return uniqueSampleSpansForSet(doc, [slot & 0x3ff]);
}

/**
 * Classify a metainstrument's layer children for a cascade delete. A child still
 * layered by some OTHER used metainstrument is kept (it is in use elsewhere). The
 * rest split by addressability:
 *   * $100+ children — outside the 8-bit note-addressable range, so nothing but a
 *     meta layer can reach them; once their meta goes they are orphans and are
 *     auto-deleted (no pattern probe needed).
 *   * $01–$FF children — can still be played by pattern cells, so they are only
 *     OFFERED (with their pattern-reference count) — the caller decides.
 * Returns {autoChildren:[slot…], lowChildren:[{slot, patternRefs}…]}; both empty
 * for a non-meta.
 */
export function classifyMetaChildren(doc, metaSlot) {
  return classifySetChildren(doc, [metaSlot]);
}

/**
 * The same for a SET of instruments deleted together: the children of every
 * metainstrument in `slots` that are not in the set themselves and that no
 * metainstrument OUTSIDE the set still uses. One slot gives exactly
 * classifyMetaChildren's answer.
 */
export function classifySetChildren(doc, slots) {
  const set = new Set([...slots].map((x) => x & 0x3ff));
  const used = doc.usedInstrumentSlots();
  const autoChildren = [];
  const lowChildren = [];
  const seen = new Set();
  for (const m of set) {
    const inst = doc.instruments[m];
    // A release instrument (§9.22) is a child as a layer is.
    if (!inst || inst.linkedSlots.length === 0) continue;
    for (const kid of inst.linkedSlots) {
      if (set.has(kid) || seen.has(kid)) continue;
      seen.add(kid);
      const referencedElsewhere = used.some((o) => {
        if (set.has(o) || o === kid) return false;
        return doc.instruments[o].linkedSlots.includes(kid);
      });
      if (referencedElsewhere) continue; // still a layer of another meta — keep it
      if (kid >= 0x100) autoChildren.push(kid);
      else lowChildren.push({ slot: kid, patternRefs: instrumentCellRefs(doc, kid).length });
    }
  }
  return { autoChildren, lowChildren };
}

/**
 * Plan deleting instrument `slot` (this feature). Zeroes its record, blanks its
 * INam entry, drops its Ixmp patches, rewires every SURVIVING metainstrument that
 * layered a deleted slot (that layer is repacked out; a meta reduced to zero
 * layers is removed too, since a 0-layer record decodes as neither meta nor
 * sample), and — when `freeSamples` — frees the sample bytes only the deleted
 * instruments used.
 *
 * When `slot` is a metainstrument the delete CASCADES to its now-orphaned sub-
 * instruments (classifyMetaChildren): $100+ orphans always, and — only when
 * `deleteLowChildren` — its $01–$FF children too (those can be played by
 * patterns, hence the opt-in).
 *
 * Pattern cells are the note references. The PRIMARY slot's notes are LEFT
 * pointing at the now-empty number (a "dangling instrument") unless `reassignTo`
 * ($01–$FF) moves them onto another number first (the global Change-instrument
 * op, folded into the same undo step); any deleted $01–$FF sub-instrument's notes
 * are left to dangle. $100+ slots can't be note-referenced.
 *
 * Returns {error} or a deleteInstrumentOp plan {image, inam, snam, ixmp, cells,
 * …} plus a report the confirm dialog can show. SNam is realigned to the
 * surviving census (ptr:len identity), same as planBankCleanup — a removed
 * slot's samples drop out of the census whether or not `freeSamples` also
 * zeroed their pool bytes, and every later census entry shifts position. The op
 * rebuilds the Ixmp SECTION from `ixmp` (like the renumber/cleanup ops), so the
 * delete survives a save.
 */
export function planDeleteInstrument(doc, slot, opts = {}) {
  const plan = planDeleteInstruments(doc, [slot], opts);
  return plan.error ? plan : { ...plan, from: slot & 0x3ff };
}

/**
 * Delete SEVERAL instruments in one step — the list's multiple selection. The
 * single delete's rules over a set: the cascade takes the children only the
 * set's metainstruments use (classifySetChildren), `reassignTo` moves the
 * notes of every slot in `slots` (and none of a sub-instrument's), and samples
 * are freed when nothing outside the deleted set plays them. `reassignTo` must
 * not be one of the instruments going. Same plan shape as planDeleteInstrument,
 * with `slots` for `from`.
 */
export function planDeleteInstruments(doc, slots, { freeSamples = false, reassignTo = null, deleteLowChildren = false,
                                                     keepReferences = false } = {}) {
  if (!doc.sampleInstImage) return { error: "This project has no sample+instrument image." };
  const primary = [...new Set([...slots].map((x) => x & 0x3ff))];
  if (primary.length === 0) return { error: "No instruments selected." };
  const usedNow = new Set(doc.usedInstrumentSlots());
  if (primary.some((x) => !usedNow.has(x))) return { error: "That instrument slot is empty." };
  doc._rebuildInstRegion(); // flush pending inst edits into the image

  const { autoChildren, lowChildren } = classifySetChildren(doc, primary);
  const deleteSet = new Set([...primary, ...autoChildren]);
  if (deleteLowChildren) for (const c of lowChildren) deleteSet.add(c.slot);

  const image = doc.sampleInstImage.slice();
  const binAt = instBinOffset(image);
  const recOff = (x) => binAt + x * 256;
  for (const x of deleteSet) image.fill(0, recOff(x), recOff(x) + 256);

  // Rewire surviving metainstruments: repack any layer that pointed at a deleted
  // slot out of the table (a meta left with zero layers is removed too). Deleted
  // metas are skipped — their whole record is already zeroed.
  const rewiredMetas = [];
  const emptiedMetas = [];
  const pitchChanges = []; // a repacked table keeps its survivors' pitch extensions (§9.18)
  // With `keepReferences` (a replacement, replaceinst.js) the PRIMARY slots
  // are about to be filled again: a metainstrument layering one, or a formant
  // instrument singing through one, keeps pointing at it.
  const rewireSet = keepReferences ? new Set([...deleteSet].filter((x) => !primary.includes(x))) : deleteSet;
  for (const o of doc.usedInstrumentSlots()) {
    if (deleteSet.has(o)) continue;
    const oi = doc.instruments[o];
    // A formant instrument whose OPL source goes sings its own sample again.
    if (oi.isFormant && rewireSet.has(oi.formant.srcInst)) {
      remapFormantSource(image.subarray(recOff(o), recOff(o) + 256), () => undefined);
      rewiredMetas.push(o);
      continue;
    }
    if (!oi.metaLayers || !oi.metaLayers.some((l) => rewireSet.has(l.instIdx & 0x3ff))) continue;
    // A type-4 rack is addressed BY POSITION, so a doomed operator is MUTED in
    // place rather than repacked out — compacting the table would slide every
    // operator after it under a word of the algorithm that meant another one.
    const fm = oi.isFm;
    const kept = fm
      ? oi.metaLayers.map((l) => (rewireSet.has(l.instIdx & 0x3ff) ? { ...l, instIdx: 0 } : l))
      : oi.metaLayers.filter((l) => !rewireSet.has(l.instIdx & 0x3ff));
    // A rack whose PRINCIPAL operator is gone sounds nothing at all (§5.5.1), so
    // it is emptied like a layer table with nothing left in it.
    const dead = fm ? kept[0].instIdx === 0 : kept.length === 0;
    if (dead) {
      image.fill(0, recOff(o), recOff(o) + 256);
      emptiedMetas.push(o);
    } else {
      const record = buildMetaRecord(kept, {
        strict: oi.metaStrict,
        easy: fm && (oi.metaRaw[0] & 0x01) !== 0,
        percussion: (oi.metaRaw[0] & 0x02) !== 0,
        randomPhase: fm && (oi.metaRaw[0] & 0x04) !== 0,
        type: oi.metaType,
        program: oi.fmProgram,
        imixId: oi.imixId,
      });
      image.set(record, recOff(o));
      pitchChanges.push({ slot: o, record, groups: tableGroupsOf(kept) });
      rewiredMetas.push(o);
    }
  }

  const removedSet = new Set([...deleteSet, ...emptiedMetas]);

  // SNam: realign to the surviving census (names keyed by ptr:len identity), same
  // as planBankCleanup. A removed slot's census entries drop out regardless of
  // `freeSamples` — that flag only controls whether the pool bytes are ALSO
  // zeroed, not whether the sample stops being counted.
  const instAt = (x) => doc.instruments[x];
  const survivors = doc.usedInstrumentSlots().filter((x) => !removedSet.has(x));
  const keep = censusForSlots(instAt, survivors);
  const oldNameByKey = new Map();
  for (const e of doc.sampleList()) oldNameByKey.set(e.ptr + ":" + e.len, e.name);
  const snamArr = keep.filter((sp) => sp.chan === 0).map((sp) => oldNameByKey.get(sp.key) ?? "");
  while (snamArr.length && snamArr[snamArr.length - 1] === "") snamArr.pop();

  // Free sample bytes only the removed instruments used.
  let freedSampleBytes = 0, freedSamples = 0;
  if (freeSamples) {
    const pool = image.subarray(0, instBinOffset(image));
    // A window cut out of a pool region (item 175) is the RECORDING's audio,
    // not the instrument's: deleting the instrument must not take it with them.
    const reserved = mergedIntervals(doc.sampleRegions().flatMap(regionSpans));
    for (const sp of uniqueSampleSpansForSet(doc, removedSet)) {
      // Walk the span minus whatever a region reserves — with no regions (the
      // usual case) that is the span itself and nothing is tested per byte.
      for (const part of rangeMinusIntervals(sp.ptr, sp.len, reserved)) {
        for (let i = part.ptr; i < part.ptr + part.len; i++) {
          if (pool[i] !== 0) { pool[i] = 0; freedSampleBytes++; }
        }
      }
      freedSamples++;
    }
  }

  // INam: blank every removed slot.
  const inamArr = doc._nameTable("INam").slice();
  for (const x of removedSet) if (x < inamArr.length) inamArr[x] = "";
  while (inamArr.length && inamArr[inamArr.length - 1] === "") inamArr.pop();

  // Ixmp: drop every removed slot's patch entries.
  const ixmp = doc.ixmp.filter((e) => !removedSet.has(e.instId & 0x3ff));

  // Note references: reassign only the PRIMARY slots (a deleted low sub-
  // instrument dangles). $100+ can't be note-referenced.
  const lowPrimary = primary.filter((x) => x <= 0xff);
  if (reassignTo !== null && primary.length > 1 && removedSet.has(reassignTo & 0x3ff)) {
    return { error: "The notes cannot move onto an instrument that is being deleted." };
  }
  const refs = lowPrimary.flatMap((x) => instrumentCellRefs(doc, x));
  const doReassign = reassignTo !== null && lowPrimary.length > 0;
  const cells = doReassign ? refs.map((r) => ({ ...r, inst: reassignTo & 0xff })) : [];

  return {
    image, inam: encodeNameTable(inamArr), snam: encodeNameTable(snamArr), ixmp, cells, slots: primary,
    ilyr: lyricsWithSlots(doc, (k) => (deleteSet.has(k) ? null : k)), // its lyrics go with it (item 280)
    ipit: doc.pitchExtPayloadAfter(pitchChanges, (k) => !removedSet.has(k)), // …and its pitch extensions (§9.18)
    irel: doc.releasesWithSlots((k) => (removedSet.has(k) ? null : k)), // …and every release trigger at either end (§9.22)
    imod: doc.instModsWithSlots((k) => (removedSet.has(k) ? null : k)), // …and what it made of the controllers (§9.25)
    freedSamples, freedSampleBytes, rewiredMetas, emptiedMetas,
    autoChildren, deletedLowChildren: deleteLowChildren ? lowChildren.map((c) => c.slot) : [],
    danglingRefs: doReassign ? 0 : refs.length,
  };
}
