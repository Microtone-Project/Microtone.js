// Row-level song surgery (item 136.2) — the Timeline trough's insert/delete
// rows, the empty-cue insert beside them, and the cue split (item 185).
//
// Two properties carry the insert/delete half. The first is LINEAR: the song read top
// to bottom must come out as the original with those rows spliced out (or blanks
// spliced in), whatever the cue lengths were and however the patterns underneath
// were shared. The second is that the CUE GRID stays put: a row is a row of the
// song, so the music slides up or down THROUGH the cues rather than the cue
// boundaries moving with it — which is what forces every pattern below the edit
// to be rebuilt, and what most of these tests are about.
//
// The split and the cut invert the first property: they move a cue BOUNDARY and
// no music at all, so what they must prove is that the linear reading comes out
// IDENTICAL — same rows, same order, same length — with the cue grid the only
// thing that changed underneath it. They differ in how far that change reaches:
// the split stops at the cue it cut, the cut re-bars everything below it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  planDeleteRows, planInsertRows, planInsertCue, planSplitCue, planCutCue,
  planLengthenSong, planShortenSong, planShortenRoom, splitPointAt, PATTERN_ROWS, encLen,
  shortenTempoRatio, SHORTEN_BPM_MIN, SHORTEN_BPM_MAX, SHORTEN_TEMPO_TOLERANCE,
} from "../../src/doc/songrows.js";
import { songRows } from "../../src/doc/songflow.js";
import { compositeOp, remapPatternsOp, setLaneModeOp } from "../../src/doc/ops.js";
import { Document, cueInfo } from "../../src/doc/document.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { UndoStack } from "../../src/doc/undo.js";
import { CUE_EMPTY, MAX_VOICES } from "../../core/format/taud-const.js";
import { emptyPatternBytes, foldCellBytes, scaleTickArgs } from "../../src/doc/patterntools.js";
import { INST_JUMP, INST_GOBACK, TaudPlayData } from "../../core/engine/state.js";

const corpusDir = fileURLToPath(new URL("../corpus/", import.meta.url));
const load = (name) => new Document(parseTaud(readFileSync(corpusDir + name)));

/** One cell as a comparable string. */
function cellKey(cell, wide) {
  if (!cell) return "";
  let s = "";
  for (let b = 0; b < (wide ? 16 : 8); b++) {
    s += (wide ? cell.getByteWide(b) : cell.getByte(b)).toString(16).padStart(2, "0");
  }
  return s;
}

/** The key an EMPTY cell has — the FINE-with-0 sentinel in both columns, not
 *  all-zero bytes (patterntools.js). */
function emptyKey(wide) {
  const bytes = emptyPatternBytes(wide);
  let s = "";
  for (let b = 0; b < (wide ? 16 : 8); b++) s += bytes[b].toString(16).padStart(2, "0");
  return s;
}

/**
 * The song as it SOUNDS, read top to bottom: one string per absolute row holding
 * every lane's cell, with silence written as ".". A lane with no pattern
 * and a lane whose pattern is blank on that row are both silence, and an
 * insert makes one kind or the other depending on where it landed — so
 * distinguishing them here would compare the structure instead of the music,
 * which is the thing these edits are allowed to change.
 */
function linear(song, wide = false) {
  const empty = emptyKey(wide);
  const out = [];
  for (const e of song.songMap().entries) {
    for (let r = 0; r < e.rowLimit; r++) {
      const row = [];
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = song.cues[e.cue][ch] & 0x7fff;
        const key = p === CUE_EMPTY ? empty : (cellKey(song.patterns[p]?.[r], wide) || empty);
        row.push(key === empty ? "." : key);
      }
      out.push(row.join("|"));
    }
  }
  return out;
}

/** Every cue's playable length, in order — the grid the music slides through. */
const limits = (song) => song.songMap().entries.map((e) => e.rowLimit);
/** Materialised pattern count, the thing a naive rebuild would explode. */
const patCount = (song) => song.patterns.filter(Boolean).length;

/** Apply a plan to `doc` (no undo stack — the op is enough for the maths). */
function applyPlan(doc, plan) {
  assert.ok(plan, "the planner refused");
  remapPatternsOp(0, plan.patterns, plan.cues, null).apply(doc);
  return doc.songs[0];
}

/** A row of silence, however it is spelled underneath. */
const blankRow = () => new Array(MAX_VOICES).fill(".").join("|");

// ── delete: the linear result ──

test("delete inside one cue: everything below moves up", () => {
  const doc = load("town.taud");
  const before = linear(doc.songs[0]);
  const song = applyPlan(doc, planDeleteRows(doc.songs[0], 10, 13,
    { patternNames: doc._nameTable("pNam") }));
  const want = before.slice();
  want.splice(10, 4);
  assert.deepEqual(linear(song), want);
});

test("delete spanning a cue boundary", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const cut = song0.songMap().entries[1].startRow; // last 3 of cue 0 + first 3 of cue 1
  const before = linear(song0);
  const song = applyPlan(doc, planDeleteRows(song0, cut - 3, cut + 2, {}));
  const want = before.slice();
  want.splice(cut - 3, 6);
  assert.deepEqual(linear(song), want);
});

test("delete every row leaves one empty cue rather than no song", () => {
  const doc = load("town.taud");
  const song = applyPlan(doc, planDeleteRows(doc.songs[0], 0, 1e6, {}));
  assert.equal(song.cues.length, 1);
  assert.equal(song.songMap().totalRows, PATTERN_ROWS);
  assert.deepEqual(linear(song), new Array(PATTERN_ROWS).fill(blankRow()));
});

// ── delete: the music moves through the cue grid ──

test("the cue grid stays put — only the song's LAST cue loses the rows", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const was = limits(song0);
  const song = applyPlan(doc, planDeleteRows(song0, 100, 103, {}));
  const now = limits(song);
  assert.deepEqual(now.slice(0, -1), was.slice(0, -1), "every cue keeps its length");
  assert.equal(now[now.length - 1], was[was.length - 1] - 4, "the song ends four rows earlier");
});

test("music from the cue BELOW moves up into the edited one", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[1];
  const before = linear(song0);
  // The four rows at the top of cue 2 are what cue 1 should end with afterwards.
  const pulled = before.slice(e.startRow + e.rowLimit, e.startRow + e.rowLimit + 4);
  const song = applyPlan(doc, planDeleteRows(song0, e.startRow, e.startRow + 3, {}));
  const after = linear(song);
  assert.deepEqual(after.slice(e.startRow + e.rowLimit - 4, e.startRow + e.rowLimit), pulled,
    "cue 1 now ends with what cue 2 began with");
  assert.equal(limits(song)[1], e.rowLimit, "…and cue 1 is still the same length");
});

test("a delete at the very end is a length edit and nothing else", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const total = song0.songMap().totalRows;
  const pats = patCount(song0);
  const cues = song0.cues.map((w) => Uint16Array.from(w));
  const song = applyPlan(doc, planDeleteRows(song0, total - 4, total - 1, {}));
  assert.equal(song.songMap().totalRows, total - 4);
  assert.equal(patCount(song), pats, "no pattern was rebuilt");
  // Only the last cue's words differ, and only in its instruction bits.
  song.cues.forEach((w, c) => {
    const same = c !== limits(song).length - 1;
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      assert.equal(w[ch] & 0x7fff, cues[c][ch] & 0x7fff, `cue ${c} ch ${ch} pattern`);
      if (same) assert.equal(w[ch], cues[c][ch], `cue ${c} ch ${ch} word`);
    }
  });
});

// ── the cheap alignments ──

test("deleting whole cues splices them out, touching no pattern", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const map = song0.songMap();
  const a = map.entries[2], b = map.entries[3];
  const before = linear(song0);
  const pats = song0.patterns.map((p) => (p ? p.map((c) => cellKey(c)).join() : null));
  const song = applyPlan(doc, planDeleteRows(song0, a.startRow, b.startRow + b.rowLimit - 1, {}));
  const want = before.slice();
  want.splice(a.startRow, a.rowLimit + b.rowLimit);
  assert.deepEqual(linear(song), want);
  assert.equal(song.cues.length, before.length && song0.cues.length, "cue list is two shorter");
  assert.deepEqual(song.patterns.map((p) => (p ? p.map((c) => cellKey(c)).join() : null)),
    pats.slice(0, song.patterns.length), "every pattern is byte-identical");
  assert.deepEqual(limits(song), [...limits(song).slice(0, 2), ...limits(song).slice(2)]);
});

test("inserting AT a cue boundary is a blank cue, touching no pattern", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const at = song0.songMap().entries[2].startRow;
  const before = linear(song0);
  const pats = patCount(song0);
  const song = applyPlan(doc, planInsertRows(song0, at, 8, {}));
  const want = before.slice();
  want.splice(at, 0, ...new Array(8).fill(blankRow()));
  assert.deepEqual(linear(song), want);
  assert.equal(patCount(song), pats, "no pattern was rebuilt");
  assert.equal(limits(song)[2], 8, "the blank cue holds the eight rows");
});

test("insert past the last row appends blank cues", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const total = song0.songMap().totalRows;
  const before = linear(song0);
  const song = applyPlan(doc, planInsertRows(song0, total, 100, {}));
  assert.deepEqual(linear(song), [...before, ...new Array(100).fill(blankRow())]);
  assert.deepEqual(limits(song).slice(-2), [64, 36], "spilled into two cues");
});

// ── insert inside a cue: the shift ──

test("insert inside a cue pushes the whole song down through the grid", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const was = limits(song0);
  const before = linear(song0);
  const at = song0.songMap().entries[1].startRow + 10;
  const song = applyPlan(doc, planInsertRows(song0, at, 6, {}));
  const want = before.slice();
  want.splice(at, 0, ...new Array(6).fill(blankRow()));
  assert.deepEqual(linear(song), want);
  const now = limits(song);
  assert.deepEqual(now.slice(0, -1), was.slice(0, -1), "every cue above it keeps its length");
  // The six rows pushed off the bottom land in the last cue, which had room for
  // them (32 of its 64); a full one would have spilled into a new cue instead.
  assert.equal(now.length, was.length);
  assert.equal(now[now.length - 1], was[was.length - 1] + 6);
});

/** WHEN's last cue breaks out of the song with `C $0000` (lane 0, row 38):
 *  once rows after it move into a cue of their own, the break needs a `B` to
 *  the song's new end to go on leaving the song — on lane 1, its free slot. */
function leavesSong(want, cueCount) {
  const at = want.findLastIndex((row) => row.split("|")[0].slice(10, 12) === "0c");
  const lanes = want[at].split("|");
  lanes[1] = `000000c0c00b${(cueCount & 0xff).toString(16).padStart(2, "0")}${(cueCount >> 8).toString(16).padStart(2, "0")}`;
  want[at] = lanes.join("|");
}

test("…and spills into a new cue when the last one is already full", () => {
  const doc = load("WHEN.taud"); // every cue is a full 64 rows
  const song0 = doc.songs[0];
  const was = limits(song0);
  assert.equal(was[was.length - 1], PATTERN_ROWS, "fixture: the last cue is full");
  const before = linear(song0);
  const song = applyPlan(doc, planInsertRows(song0, 70, 5, {}));
  const want = before.slice();
  want.splice(70, 0, ...new Array(5).fill(blankRow()));
  leavesSong(want, was.length + 1);
  assert.deepEqual(linear(song), want);
  assert.deepEqual(limits(song), [...was, 5]);
});

test("insert then delete the same rows returns the song to where it started", () => {
  const doc = load("town.taud");
  const before = linear(doc.songs[0]);
  const grown = applyPlan(doc, planInsertRows(doc.songs[0], 100, 6, {}));
  const shrunk = applyPlan(doc, planDeleteRows(grown, 100, 105, {}));
  assert.deepEqual(linear(shrunk), before);
});

// ── what happens to the patterns ──

test("patterns ABOVE the cut are untouched, sharing and all", () => {
  const doc = load("flourish.taud");
  const song0 = doc.songs[0];
  const map = song0.songMap();
  const cut = map.entries[10].startRow + 3;
  // Every pattern only cues 0..9 play must come out byte-identical.
  const above = new Set();
  const below = new Set();
  song0.cues.forEach((w, c) => {
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const p = w[ch] & 0x7fff;
      if (p !== CUE_EMPTY) (c < 10 ? above : below).add(p);
    }
  });
  const kept = [...above].filter((p) => !below.has(p) && song0.patterns[p]);
  assert.ok(kept.length > 0, "fixture: some patterns are played only above the cut");
  const was = new Map(kept.map((p) => [p, song0.patterns[p].map((c) => cellKey(c)).join()]));
  const cues = song0.cues.slice(0, 10).map((w) => Uint16Array.from(w));

  const song = applyPlan(doc, planDeleteRows(song0, cut, cut + 1, {}));
  for (const [p, key] of was) {
    assert.equal(song.patterns[p].map((c) => cellKey(c)).join(), key, `pattern ${p}`);
  }
  song.cues.slice(0, 10).forEach((w, c) => assert.deepEqual(w, cues[c], `cue ${c}`));
});

test("a pattern an untouched cue still plays is never written over", () => {
  const doc = load("flourish.taud");
  const song0 = doc.songs[0];
  // Pattern 14 is played all over this song, above the cut as well as below.
  const users = [];
  song0.cues.forEach((w, c) => {
    for (let ch = 0; ch < MAX_VOICES; ch++) if ((w[ch] & 0x7fff) === 14) users.push([c, ch]);
  });
  assert.ok(users.some(([c]) => c < 5) && users.some(([c]) => c > 15),
    "fixture: pattern 14 plays both sides of the cut");
  const was = song0.patterns[14].map((c) => cellKey(c));
  const cut = song0.songMap().entries[12].startRow + 5;
  const song = applyPlan(doc, planDeleteRows(song0, cut, cut, {}));
  assert.deepEqual(song.patterns[14].map((c) => cellKey(c)), was,
    "the cues above the cut still play it exactly as it was");
});

test("the rebuild recycles numbers instead of one pattern per slot", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const map = song0.songMap();
  const before = patCount(song0);
  // A cut near the TOP is the worst case: every cue below it is rebuilt.
  const song = applyPlan(doc, planDeleteRows(song0, map.entries[1].startRow + 4,
    map.entries[1].startRow + 7, {}));
  const slots = song0.cues.reduce((n, w) => n +
    [...w].filter((x) => (x & 0x7fff) !== CUE_EMPTY).length, 0);
  // The naive rebuild is one fresh pattern per rebuilt slot. Recycling the
  // numbers the rebuilt cues just freed keeps the real cost a fraction of that:
  // what is left over is the slots that had nothing to recycle, i.e. a lane
  // silent in one cue and playing in the next one it now borrows rows from.
  assert.ok(patCount(song) < before + slots / 4,
    `pattern count stayed close (${before} → ${patCount(song)}, ${slots} slots rebuilt)`);
});

test("channels drawing the same rows out of the same patterns share one copy", () => {
  const doc = load("Onestop.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[3];
  // A rebuilt cue borrows rows from the cue BELOW it, so what decides whether
  // two lanes can go on sharing is whether they match in BOTH — matching in
  // the edited cue alone is not enough, and two lanes that diverge below it
  // have to diverge here too, because their music now differs.
  const pairs = [];
  let matched = 0;
  for (let a = 0; a < MAX_VOICES; a++) {
    for (let b = a + 1; b < MAX_VOICES; b++) {
      const here = (song0.cues[e.cue][a] & 0x7fff) === (song0.cues[e.cue][b] & 0x7fff);
      const next = (song0.cues[e.cue + 1][a] & 0x7fff) === (song0.cues[e.cue + 1][b] & 0x7fff);
      if (here && next) { pairs.push([a, b]); matched++; }
    }
  }
  assert.ok(matched > 0, "fixture: some channels match across both cues");
  const song = applyPlan(doc, planDeleteRows(song0, e.startRow + 2, e.startRow + 3, {}));
  for (const [a, b] of pairs) {
    assert.equal(song.cues[e.cue][a] & 0x7fff, song.cues[e.cue][b] & 0x7fff,
      `channels ${a}/${b} kept their sharing`);
  }
});

test("a channel with nothing anywhere in the rebuilt span stays empty", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const empty = [];
  for (let ch = 0; ch < MAX_VOICES; ch++) {
    if (song0.cues.every((w) => (w[ch] & 0x7fff) === CUE_EMPTY)) empty.push(ch);
  }
  assert.ok(empty.length > 0, "fixture: the song does not use every channel");
  const song = applyPlan(doc, planDeleteRows(song0, 80, 83, {}));
  for (const ch of empty) {
    for (const w of song.cues) {
      assert.equal(w[ch] & 0x7fff, CUE_EMPTY, `channel ${ch} was given a pattern`);
    }
  }
});

// ── empty cue insert (the structural alternative) ──

test("planInsertCue adds a blank cue as long as the one it sits beside", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[3];
  const before = linear(song0);
  const pats = patCount(song0);
  const song = applyPlan(doc, planInsertCue(song0, e.startRow + 5, true, {}));
  const want = before.slice();
  want.splice(e.startRow, 0, ...new Array(e.rowLimit).fill(blankRow()));
  assert.deepEqual(linear(song), want);
  assert.equal(limits(song)[3], e.rowLimit, "…the same length as the cue it went above");
  assert.equal(patCount(song), pats, "no pattern was touched");
});

test("planInsertCue below puts it after that cue", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[0]; // the 16-row cue
  const before = linear(song0);
  const song = applyPlan(doc, planInsertCue(song0, e.startRow, false, {}));
  const want = before.slice();
  want.splice(e.startRow + e.rowLimit, 0, ...new Array(e.rowLimit).fill(blankRow()));
  assert.deepEqual(linear(song), want);
  assert.deepEqual(limits(song).slice(0, 3), [16, 16, 64]);
});

// ── split a cue in two (item 185) ──
// The split is the one edit here that moves a cue BOUNDARY instead of the music,
// so its first property is the opposite of every test above: the linear reading
// must come out IDENTICAL, and the song must be exactly as long as it was.

test("a split reads back as exactly the same song", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const before = linear(song0);
  const e = song0.songMap().entries[1];
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 20, {}));
  assert.deepEqual(linear(song), before, "every row is where it was");
  assert.equal(song.songMap().totalRows, before.length, "the song is the same length");
});

test("…and splits the cue into the two halves the click asked for", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const was = limits(song0);
  const e = song0.songMap().entries[1];
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 20, {}));
  assert.deepEqual(limits(song),
    [...was.slice(0, 1), 20, e.rowLimit - 20, ...was.slice(2)]);
});

test("the head keeps the cue's own patterns, word for word", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[3];
  const words = Uint16Array.from(song0.cues[e.cue]);
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 8, {}));
  for (let ch = 0; ch < MAX_VOICES; ch++) {
    assert.equal(song.cues[e.cue][ch] & 0x7fff, words[ch] & 0x7fff, `ch ${ch}`);
  }
});

test("the tail's music starts at the top of its new patterns", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[2];
  const at = 12;
  const src = [];
  for (let ch = 0; ch < MAX_VOICES; ch++) {
    const p = song0.cues[e.cue][ch] & 0x7fff;
    src.push(p === CUE_EMPTY ? null : song0.patterns[p]?.[at] ?? null);
  }
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + at, {}));
  for (let ch = 0; ch < MAX_VOICES; ch++) {
    const p = song.cues[e.cue + 1][ch] & 0x7fff;
    // A lane the cue had nothing on gets nothing — the tail is not padded out.
    if (p === CUE_EMPTY) { assert.equal(src[ch], null, `ch ${ch} had nothing to carry`); continue; }
    assert.equal(cellKey(song.patterns[p][0]), cellKey(src[ch]),
      `ch ${ch}: row ${at} of the cue is now row 0 of its pattern`);
  }
});

test("a pattern another cue still plays whole is never written over", () => {
  const doc = load("flourish.taud");
  const song0 = doc.songs[0];
  // Pattern 14 plays all over this song — the cue being split is only one user.
  const e = song0.songMap().entries.find(
    (x) => [...song0.cues[x.cue]].some((w) => (w & 0x7fff) === 14));
  assert.ok(e, "fixture: some cue plays pattern 14");
  const was = song0.patterns[14].map((c) => cellKey(c));
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 16, {}));
  assert.deepEqual(song.patterns[14].map((c) => cellKey(c)), was);
});

test("channels sharing a pattern go on sharing one copy in the tail", () => {
  const doc = load("Onestop.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[3];
  const pairs = [];
  for (let a = 0; a < MAX_VOICES; a++) {
    for (let b = a + 1; b < MAX_VOICES; b++) {
      const p = song0.cues[e.cue][a] & 0x7fff;
      if (p !== CUE_EMPTY && p === (song0.cues[e.cue][b] & 0x7fff)) pairs.push([a, b]);
    }
  }
  assert.ok(pairs.length > 0, "fixture: two channels of this cue share a pattern");
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 9, {}));
  for (const [a, b] of pairs) {
    assert.equal(song.cues[e.cue + 1][a] & 0x7fff, song.cues[e.cue + 1][b] & 0x7fff,
      `channels ${a}/${b} kept their sharing`);
  }
});

test("splitting AT a cue boundary is nothing to do", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const map = song0.songMap();
  for (const e of map.entries) {
    assert.equal(splitPointAt(song0, e.startRow), null, `cue ${e.cue} starts here`);
    assert.equal(planSplitCue(song0, e.startRow, {}), null);
  }
  assert.equal(planSplitCue(song0, map.totalRows, {}), null, "past the end: nothing");
  assert.equal(splitPointAt(song0, map.entries[1].startRow + 1).local, 1, "…but one row in, it is");
});

test("the head is left with its length and nothing else", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[4];
  // A cue that HALTS and jumps: both belong to the half that now ends it.
  for (let ch = 0; ch < 16; ch++) {
    const w0 = 0x0100; // plain HALT
    song0.cues[e.cue][ch] = (song0.cues[e.cue][ch] & 0x7fff) | (((w0 >> ch) & 1) << 15);
    const w1 = 0xf000 | 2; // JMP 2
    song0.cues[e.cue][16 + ch] = (song0.cues[e.cue][16 + ch] & 0x7fff) | (((w1 >> ch) & 1) << 15);
  }
  assert.equal(cueInfo(song0.cues[e.cue]).isHalt, true);
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 24, {}));
  const head = cueInfo(song.cues[e.cue]);
  const taild = cueInfo(song.cues[e.cue + 1]);
  assert.equal(head.rowLimit, 24, "the head says how long it is");
  assert.equal(head.isHalt, false, "…and does not halt part-way through the music");
  assert.equal(head.flow, null, "…nor jump away from it");
  assert.equal(taild.rowLimit, e.rowLimit - 24, "the tail holds the rest");
  assert.equal(taild.isHalt, true, "the halt moved to where the cue now ends");
  assert.equal(taild.flow.type, INST_JUMP, "…and so did the jump");
  assert.equal(taild.flow.arg, 2, "which still aims at the same music");
});

test("a jump aimed at the split cue still lands on its top", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const jmp = 0xf000 | 6; // JMP 6, on cue 9
  for (let ch = 0; ch < 16; ch++) {
    song0.cues[9][16 + ch] = (song0.cues[9][16 + ch] & 0x7fff) | (((jmp >> ch) & 1) << 15);
  }
  const e = song0.songMap().entries[6];
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 30, {}));
  const flow = cueInfo(song.cues[10]).flow; // cue 9 moved one along
  assert.equal(flow.type, INST_JUMP);
  assert.equal(flow.arg, 6, "cue 6 is still the head of the cue it was aimed at");
});

test("a relative jump is re-measured across the new boundary", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const back = 0x8000 | 4; // BAK 4 on cue 9 → cue 5
  for (let ch = 0; ch < 16; ch++) {
    song0.cues[9][ch] = (song0.cues[9][ch] & 0x7fff) | (((back >> ch) & 1) << 15);
  }
  const e = song0.songMap().entries[7];
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 5, {}));
  const flow = cueInfo(song.cues[10]).flow;
  assert.equal(flow.type, INST_GOBACK);
  assert.equal(flow.arg, 5, "one more cue now sits between it and its target");
});

test("a split costs one pattern per lane the tail actually plays", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[2];
  const voices = new Set();
  for (let ch = 0; ch < MAX_VOICES; ch++) {
    const p = song0.cues[e.cue][ch] & 0x7fff;
    if (p !== CUE_EMPTY) voices.add(p);
  }
  const before = patCount(song0);
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 6, {}));
  assert.equal(patCount(song), before + voices.size,
    "the head keeps its own, the tail gets one per distinct pattern under it");
});

test("splitting twice in the same cue reads the same song three cues long", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const before = linear(song0);
  const was = limits(song0);
  const e = song0.songMap().entries[5];
  let song = applyPlan(doc, planSplitCue(song0, e.startRow + 48, {}));
  song = applyPlan(doc, planSplitCue(song, e.startRow + 16, {}));
  assert.deepEqual(linear(song), before);
  assert.deepEqual(limits(song).slice(5, 8), [16, 32, e.rowLimit - 48]);
  assert.equal(limits(song).length, was.length + 2);
});

test("the wide cell (format v3) survives a split", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const before = linear(song0, true);
  const e = song0.songMap().entries[2];
  const song = applyPlan(doc, planSplitCue(song0, e.startRow + 7, { wide: true }));
  assert.deepEqual(linear(song, true), before);
});

test("split then undo restores the document byte-for-byte", () => {
  const doc = load("town.taud");
  const bytes = doc.toBytes();
  const undo = new UndoStack(doc);
  const e = doc.songs[0].songMap().entries[2];
  const plan = planSplitCue(doc.songs[0], e.startRow + 11,
    { patternNames: doc._nameTable("pNam") });
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null));
  assert.notDeepEqual(doc.toBytes(), bytes);
  undo.undo();
  assert.deepEqual(doc.toBytes(), bytes);
});

// ── cut a cue and re-bar the song below it (item 185.1) ──
// Same boundary as the split, same untouched music — but the cue below takes the
// cut cue's FULL length and the grid under it keeps its own, so the song slides
// up through it and every pattern from the cut down is rebuilt.

test("a cut reads back as exactly the same song", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const before = linear(song0);
  const e = song0.songMap().entries[1];
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 20, {}));
  assert.deepEqual(linear(song), before, "every row is where it was");
  assert.equal(song.songMap().totalRows, before.length, "nothing was lost");
});

test("…and the cue below the cut gets the cut cue's FULL length", () => {
  const doc = load("WHEN.taud"); // every cue is a full 64
  const song0 = doc.songs[0];
  const was = limits(song0);
  const song = applyPlan(doc, planCutCue(song0, 32, {}));
  // The user's own example: cue $0 cut at row $20 leaves $20 then a full $40.
  assert.deepEqual(limits(song).slice(0, 3), [32, PATTERN_ROWS, PATTERN_ROWS]);
  assert.deepEqual(limits(song).slice(1, -1), was.slice(1),
    "…and every cue under it keeps the length it had");
  assert.equal(limits(song).pop(), PATTERN_ROWS - 32,
    "the song's last cue absorbs what the head kept");
  assert.equal(limits(song).length, was.length + 1);
});

test("a split leaves the grid below alone where a cut re-bars it", () => {
  const doc = load("WHEN.taud");
  const e = doc.songs[0].songMap().entries[0];
  const split = applyPlan(load("WHEN.taud"), planSplitCue(
    load("WHEN.taud").songs[0], e.startRow + 32, {}));
  const cut = applyPlan(doc, planCutCue(doc.songs[0], e.startRow + 32, {}));
  assert.deepEqual(limits(split).slice(0, 3), [32, 32, PATTERN_ROWS]);
  assert.deepEqual(limits(cut).slice(0, 3), [32, PATTERN_ROWS, PATTERN_ROWS]);
  assert.equal(limits(split).length, limits(cut).length,
    "both add exactly one cue — they differ in where the short one ends up");
});

test("the music below the cut moves up through the grid", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[2];
  const local = 12;
  const before = linear(song0);
  const song = applyPlan(doc, planCutCue(song0, e.startRow + local, {}));
  // The cue after the cut now BEGINS with what was `local` rows into the cut one
  // and RUNS ON past the old boundary into the next cue's opening rows.
  const map = song.songMap();
  const made = map.entries[3];
  assert.equal(made.startRow, e.startRow + local, "it starts at the cut");
  assert.equal(made.rowLimit, e.rowLimit, "…and is as long as the cue it came out of");
  assert.deepEqual(linear(song).slice(made.startRow, made.startRow + made.rowLimit),
    before.slice(e.startRow + local, e.startRow + local + e.rowLimit));
});

test("the cut cue and everything above it keep their own patterns", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[3];
  const words = song0.cues.map((w) => Uint16Array.from(w));
  const pats = patCount(song0);
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 8, {}));
  for (let c = 0; c <= e.cue; c++) {
    assert.deepEqual([...song.cues[c]].map((w) => w & 0x7fff),
      [...words[c]].map((w) => w & 0x7fff), `cue ${c} still plays its own patterns`);
  }
  // …which is exactly why the cues below have to be given copies: the music they
  // now hold starts part-way into patterns somebody above still plays whole.
  assert.ok(patCount(song) > pats, `the re-bar materialised copies (${pats} → ${patCount(song)})`);
});

test("a pattern only the cues ABOVE the cut play is left alone", () => {
  const doc = load("flourish.taud");
  const song0 = doc.songs[0];
  const cut = song0.songMap().entries[10];
  const above = new Set(), below = new Set();
  song0.cues.forEach((w, c) => {
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const p = w[ch] & 0x7fff;
      if (p !== CUE_EMPTY) (c < 10 ? above : below).add(p);
    }
  });
  const kept = [...above].filter((p) => !below.has(p) && song0.patterns[p]);
  assert.ok(kept.length > 0, "fixture: some patterns play only above the cut");
  const was = new Map(kept.map((p) => [p, song0.patterns[p].map((c) => cellKey(c)).join()]));
  const song = applyPlan(doc, planCutCue(song0, cut.startRow + 3, {}));
  for (const [p, key] of was) {
    assert.equal(song.patterns[p].map((c) => cellKey(c)).join(), key, `pattern ${p}`);
  }
});

test("the rebuild recycles numbers rather than one pattern per slot", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[1];
  const before = patCount(song0);
  const slots = song0.cues.reduce((n, w) => n +
    [...w].filter((x) => (x & 0x7fff) !== CUE_EMPTY).length, 0);
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 20, {}));
  assert.ok(patCount(song) < before + slots / 2,
    `pattern count stayed bounded (${before} → ${patCount(song)}, ${slots} slots)`);
});

test("a cut inside the LAST cue is exactly a split", () => {
  const doc = load("town.taud");
  const map = doc.songs[0].songMap();
  const last = map.entries[map.entries.length - 1];
  const at = last.startRow + 9;
  const cut = applyPlan(doc, planCutCue(doc.songs[0], at, {}));
  const cutLimits = limits(cut), cutLinear = linear(cut);
  const doc2 = load("town.taud");
  const split = applyPlan(doc2, planSplitCue(doc2.songs[0], at, {}));
  assert.deepEqual(cutLimits, limits(split), "there is nothing below to re-bar");
  assert.deepEqual(cutLinear, linear(split));
});

test("a cut hands the cue's halt and jump to the cue below it", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[4];
  for (let ch = 0; ch < 16; ch++) {
    const w0 = 0x0100; // plain HALT
    song0.cues[e.cue][ch] = (song0.cues[e.cue][ch] & 0x7fff) | (((w0 >> ch) & 1) << 15);
    const w1 = 0xf000 | 2; // JMP 2
    song0.cues[e.cue][16 + ch] = (song0.cues[e.cue][16 + ch] & 0x7fff) | (((w1 >> ch) & 1) << 15);
  }
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 24, {}));
  const head = cueInfo(song.cues[e.cue]);
  const next = cueInfo(song.cues[e.cue + 1]);
  assert.equal(head.rowLimit, 24);
  assert.equal(head.isHalt, false, "the head does not halt part-way through the music");
  assert.equal(head.flow, null);
  assert.equal(next.isHalt, true, "the halt went to the cue that now ends there");
  assert.equal(next.flow.type, INST_JUMP);
  assert.equal(next.flow.arg, 2);
});

test("a jump aimed at the cut cue still lands on its top", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const jmp = 0xf000 | 6;
  for (let ch = 0; ch < 16; ch++) {
    song0.cues[9][16 + ch] = (song0.cues[9][16 + ch] & 0x7fff) | (((jmp >> ch) & 1) << 15);
  }
  const e = song0.songMap().entries[6];
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 30, {}));
  const flow = cueInfo(song.cues[10]).flow; // cue 9 moved one along
  assert.equal(flow.type, INST_JUMP);
  assert.equal(flow.arg, 6, "cue 6 is still the head of the music it aimed at");
});

test("cutting at a cue boundary is nothing to do", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  for (const e of song0.songMap().entries) {
    assert.equal(planCutCue(song0, e.startRow, {}), null, `cue ${e.cue} starts here`);
  }
  assert.equal(planCutCue(song0, song0.songMap().totalRows, {}), null);
});

test("the wide cell (format v3) survives a cut", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const before = linear(song0, true);
  const e = song0.songMap().entries[2];
  const song = applyPlan(doc, planCutCue(song0, e.startRow + 7, { wide: true }));
  assert.deepEqual(linear(song, true), before);
});

test("cut then undo restores the document byte-for-byte", () => {
  const doc = load("town.taud");
  const bytes = doc.toBytes();
  const undo = new UndoStack(doc);
  const e = doc.songs[0].songMap().entries[2];
  const plan = planCutCue(doc.songs[0], e.startRow + 11,
    { patternNames: doc._nameTable("pNam") });
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null));
  assert.notDeepEqual(doc.toBytes(), bytes);
  undo.undo();
  assert.deepEqual(doc.toBytes(), bytes);
});

// ── cue instructions ──

test("a shortened cue gets a LEN saying so", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const total = song0.songMap().totalRows;
  const song = applyPlan(doc, planDeleteRows(song0, total - 10, total - 1, {}));
  const last = song.songMap().entries.length - 1;
  assert.equal(cueInfo(song.cues[last]).rowLimit, 22, "the 32-row last cue lost ten");
});

test("a cue keeps its HALT when the music through it changes", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const e = song0.songMap().entries[5];
  song0.cues[e.cue][8] |= 0x8000; // word 0 = 0x0100 → plain HALT
  assert.equal(cueInfo(song0.cues[e.cue]).isHalt, true);
  const song = applyPlan(doc, planDeleteRows(song0, e.startRow - 2, e.startRow + 1, {}));
  assert.equal(cueInfo(song.cues[e.cue]).isHalt, true, "the halt stayed on its cue");
});

test("an absolute jump follows the cue it aimed at", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const jmp = 0xf000 | 6; // JMP 6 on cue 9, in instruction word 1 (lanes 16-31)
  for (let ch = 0; ch < 16; ch++) {
    song0.cues[9][16 + ch] = (song0.cues[9][16 + ch] & 0x7fff) | (((jmp >> ch) & 1) << 15);
  }
  assert.equal(cueInfo(song0.cues[9]).flow.type, INST_JUMP);
  const e = song0.songMap().entries[2];
  const song = applyPlan(doc, planDeleteRows(song0, e.startRow, e.startRow + e.rowLimit - 1, {}));
  const flow = cueInfo(song.cues[8]).flow; // cue 9 shifted down to 8
  assert.equal(flow.type, INST_JUMP);
  assert.equal(flow.arg, 5, "cue 6 became cue 5, so the jump did too");
});

test("relative jumps are re-measured across an inserted cue", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const back = 0x8000 | 4; // BAK 4 on cue 9 → cue 5
  for (let ch = 0; ch < 16; ch++) {
    song0.cues[9][ch] = (song0.cues[9][ch] & 0x7fff) | (((back >> ch) & 1) << 15);
  }
  assert.equal(cueInfo(song0.cues[9]).flow.type, INST_GOBACK);
  const song = applyPlan(doc, planInsertCue(song0, song0.songMap().entries[7].startRow, true, {}));
  const flow = cueInfo(song.cues[10]).flow; // cue 9 moved one along
  assert.equal(flow.type, INST_GOBACK);
  assert.equal(flow.arg, 5, "one more cue now sits between it and its target");
});

// ── document integration ──

test("nothing to do reports it", () => {
  const song = load("town.taud").songs[0];
  const total = song.songMap().totalRows;
  assert.equal(planDeleteRows(song, total + 10, total + 20, {}), null, "past the end: nothing");
  assert.equal(planInsertRows(song, 0, 0, {}).changed, true, "a 0 becomes one row");
});

test("pattern names follow a copy the rebuild had to make", () => {
  const doc = load("flourish.taud");
  const song0 = doc.songs[0];
  const names = doc._nameTable("pNam");
  names[14] = "chorus";
  const e = song0.songMap().entries.find(
    (x) => [...song0.cues[x.cue]].some((w) => (w & 0x7fff) === 14));
  const ch = [...song0.cues[e.cue]].findIndex((w) => (w & 0x7fff) === 14);
  const plan = planDeleteRows(song0, e.startRow, e.startRow, { patternNames: names });
  const song = applyPlan(doc, plan);
  const now = song.cues[e.cue][ch] & 0x7fff;
  assert.equal(plan.pNam[now], "chorus", "whatever it plays now carries the name");
});

test("delete then undo restores the document byte-for-byte", () => {
  const doc = load("town.taud");
  const bytes = doc.toBytes();
  const undo = new UndoStack(doc);
  const plan = planDeleteRows(doc.songs[0], 20, 40, { patternNames: doc._nameTable("pNam") });
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null));
  assert.notDeepEqual(doc.toBytes(), bytes);
  undo.undo();
  assert.deepEqual(doc.toBytes(), bytes);
  undo.redo();
  undo.undo();
  assert.deepEqual(doc.toBytes(), bytes, "redo then undo returns to the original");
});

test("the wide cell (format v3) survives a row delete", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const before = linear(song0, true);
  const song = applyPlan(doc, planDeleteRows(song0, 12, 15, { wide: true }));
  const want = before.slice();
  want.splice(12, 4);
  assert.deepEqual(linear(song, true), want);
});

test("a song whose cues all differ in length still reads straight through", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  assert.ok(new Set(limits(song0)).size >= 3, "fixture: cues of several lengths");
  const before = linear(song0);
  // Three cuts in a row, each landing inside a different cue.
  let song = song0;
  const want = before.slice();
  for (const at of [1000, 300, 20]) {
    song = applyPlan(doc, planDeleteRows(song, at, at + 2, {}));
    want.splice(at, 3);
  }
  assert.deepEqual(linear(song), want);
});

// ── the whole song lengthened / shortened (item 340) ──

for (const name of ["town.taud", "WHEN.taud", "flourish.taud"]) {
  for (const n of [2, 3]) {
    test(`${name}: Lengthen song ×${n} spaces every row out and drops nothing`, () => {
      const doc = load(name);
      const wide = doc.wideCells;
      const before = linear(doc.songs[0], wide);
      const song = applyPlan(doc, planLengthenSong(doc.songs[0], n,
        { wide, patternNames: doc._nameTable("pNam") }));
      const want = [];
      for (const row of before) { want.push(row); for (let k = 1; k < n; k++) want.push(blankRow()); }
      // What a row does when it is over it does after the blank rows too: a
      // break (`C`) goes to the last of them.
      const blank = emptyKey(wide);
      for (let r = 0; r < want.length; r += n) {
        const cells = want[r].split("|"), late = want[r + n - 1].split("|");
        cells.forEach((c, ch) => {
          if (c.slice(10, 12) !== "0c") return;
          late[ch] = blank.slice(0, 10) + c.slice(10, 16) + blank.slice(16);
          cells[ch] = c.slice(0, 10) + "000000" + c.slice(16);
          if (cells[ch] === blank) cells[ch] = ".";
        });
        want[r] = cells.join("|"); want[r + n - 1] = late.join("|");
      }
      // A break out of the song that is no longer in its last cue says so:
      // ×3 splits WHEN's last cue in three and its row 38 (114) is in the
      // second; ×2 leaves it (76) in the last.
      if (name === "WHEN.taud" && n === 3) leavesSong(want, limits(song).length);
      assert.deepEqual(linear(song, wide), want);
      assert.ok(limits(song).every((l) => l <= PATTERN_ROWS));
    });

    test(`${name}: Shorten song ÷${n} after Lengthen ×${n} gives the song back`, () => {
      const doc = load(name);
      const wide = doc.wideCells;
      const before = linear(doc.songs[0], wide);
      const was = limits(doc.songs[0]);
      applyPlan(doc, planLengthenSong(doc.songs[0], n, { wide }));
      const song = applyPlan(doc, planShortenSong(doc.songs[0], n, { wide }));
      assert.deepEqual(linear(song, wide), before);
      assert.deepEqual(limits(song), was, "…on the cue grid it had");
    });
  }
}

/** Every lane's cell bytes at every absolute row (a blank cell where a lane
 *  has no pattern) — the song read top to bottom, as bytes to fold. */
function rowBytes(song, wide = false) {
  const n = wide ? 16 : 8;
  const blank = emptyPatternBytes(wide).subarray(0, n);
  const out = [];
  for (const e of song.songMap().entries) {
    for (let r = 0; r < e.rowLimit; r++) {
      const row = [];
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = song.cues[e.cue][ch] & 0x7fff;
        const cell = p === CUE_EMPTY ? null : song.patterns[p]?.[r];
        const b = new Uint8Array(n);
        for (let i = 0; i < n; i++) b[i] = cell ? (wide ? cell.getByteWide(i) : cell.getByte(i)) : blank[i];
        row.push(b);
      }
      out.push(row);
    }
  }
  return out;
}
const rowKey = (row, wide) => {
  const empty = emptyKey(wide);
  return row.map((b) => {
    const k = [...b].map((v) => v.toString(16).padStart(2, "0")).join("");
    return k === empty ? "." : k;
  }).join("|");
};

test("Shorten song keeps every nth row's own content, and folds the rows between into it", () => {
  const doc = load("town.taud");
  const rows = rowBytes(doc.songs[0]);
  const song = applyPlan(doc, planShortenSong(doc.songs[0], 2, {}));
  const out = rowBytes(song);
  // town's cues are all even-length, so the phase never shifts across a merge:
  // output row r is kept row 2r. What the kept row held is never changed —
  // but for its note, which gives way to the dropped row's when that one
  // sounds longer, or when the kept row only ends a note (item 423).
  assert.equal(out.length, rows.length / 2);
  let folded = 0, gaveWay = 0;
  out.forEach((row, r) => row.forEach((b, ch) => {
    const k = rows[2 * r][ch];
    const d = rows[2 * r + 1][ch];
    const swapped = (k[0] || k[1] || k[2]) && (d[0] | (d[1] << 8)) >= 0x20 &&
      [0, 1, 2].every((i) => b[i] === d[i]) && [0, 1, 2].some((i) => b[i] !== k[i]);
    if (swapped) gaveWay++;
    else if (k[0] || k[1] || k[2]) {
      for (const i of [0, 1, 2]) assert.equal(b[i], k[i], `row ${r} lane ${ch}: the kept note`);
    }
    if (k[3] !== 0xc0 && !swapped) assert.equal(b[3], k[3], `row ${r} lane ${ch}: the kept volume`);
    // A note that gave way takes what was its own: its delay, a glide or an
    // offset into it (G, L, O).
    const ownEffect = (k[5] === 0x1c && (k[7] >> 4) === 0xd) || [0x10, 0x15, 0x18].includes(k[5]);
    // A glide (E, F, G, L) is the merged row's now, rescaled to it.
    const glide = [0x0d, 0x0e, 0x0f, 0x10, 0x15, 0x17, 0x19, 0x20].includes(k[5]);
    // Of two lane volumes with one slot between them, the later one stands.
    if (k[5] === 0x16 && d[5] === 0x16) { assert.deepEqual([b[5], b[6], b[7]], [d[5], d[6], d[7]], "the later M"); return; }
    if ((k[5] || k[6] || k[7]) && !(swapped && ownEffect) && !glide) {
      assert.deepEqual([b[5], b[6], b[7]], [k[5], k[6], k[7]], "the kept effect");
    }
    if (b.some((v, i) => v !== k[i])) folded++;
  }));
  assert.ok(folded > 0, "…and something really was folded, or this proves nothing");
  assert.ok(gaveWay > 0, "…and a kept note gave way somewhere");
});

/** Key-offs, cuts and fades in the song — in the note column, or as an
 *  `S $D` action (`$n` 0, 1 or 3 with `$y` set) — counted over every lane. */
function sentinelCount(song, wide) {
  let n = 0;
  for (const e of song.songMap().entries) {
    for (let r = 0; r < e.rowLimit; r++) {
      for (let ch = 0; ch < MAX_VOICES; ch++) {
        const p = song.cues[e.cue][ch] & 0x7fff;
        const c = p === CUE_EMPTY ? null : song.patterns[p]?.[r];
        if (!c) continue;
        const get = (b) => (wide ? c.getByteWide(b) : c.getByte(b));
        const word = get(0) | (get(1) << 8);
        if (word >= 1 && word <= 3) n++;
        for (const o of wide ? [5, 10] : [5]) {
          if (get(o) === 0x1c && (get(o + 2) >> 4) === 0xd && (get(o + 1) & 15) && [0, 1, 3].includes(get(o + 1) >> 4)) n++;
        }
      }
    }
  }
  return n;
}

test("Shorten song keeps every key-off, cut and fade (town ÷2, either way)", () => {
  // …unless it was on a kept row and a note from the dropped row below took
  // its place (item 423): that note ends the one the key-off ended, a row late,
  // where keeping the key-off would have lost the note.
  for (const keepTempo of [false, true]) {
    const doc = load("town.taud");
    doc.upgradeToWideCells();
    const rows = rowBytes(doc.songs[0], true);
    const before = sentinelCount(doc.songs[0], true);
    const song = applyPlan(doc, planShortenSong(doc.songs[0], 2, { wide: true, keepTempo, spill: false }));
    const out = rowBytes(song, true);
    let gaveWay = 0;
    out.forEach((row, r) => row.forEach((b, ch) => {
      const kw = rows[2 * r][ch][0] | (rows[2 * r][ch][1] << 8);
      if (kw >= 1 && kw <= 3 && (b[0] | (b[1] << 8)) >= 0x20) gaveWay++;
    }));
    assert.ok(before > 1000);
    assert.equal(sentinelCount(song, true) + gaveWay, before, `keepTempo ${keepTempo}`);
  }
});

test("Shorten song names the lanes whose second effect column it wrote into", () => {
  // A key-off meeting a note whose first slot is taken becomes S $D0ny in the
  // SECOND: the page shows that column there, or the key-off is out of sight.
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const e0 = song0.songMap().entries[0];
  const pat = song0.cues[e0.cue][2] & 0x7fff;
  const rows = song0.patterns[pat];
  const blank = emptyPatternBytes(true);
  for (const r of [0, 1]) for (let b = 0; b < 16; b++) rows[r].setByteWide(b, blank[b]);
  rows[0].setByteWide(1, 0x50); rows[0].setByteWide(2, 1);            // C-4, instrument 1…
  rows[0].setByteWide(5, 0x16); rows[0].setByteWide(7, 0x20);         // …with an M in slot 1
  rows[1].setByteWide(0, 0x01);                                       // row 1: its key-off
  const plan = planShortenSong(song0, 2, { wide: true, keepTempo: true });
  const lanes = Array.from(song0.cues[e0.cue]).map((w, ch) => ((w & 0x7fff) === pat ? ch : -1)).filter((ch) => ch >= 0);
  assert.ok(lanes.every((ch) => plan.fx2Lanes.includes(ch)), `lanes ${lanes} in ${plan.fx2Lanes}`);
  const s = applyPlan(doc, plan);
  const out = s.patterns[s.cues[s.songMap().entries[0].cue][2] & 0x7fff][0];
  assert.deepEqual([out.getByteWide(10), out.getByteWide(11), out.getByteWide(12)], [0x1c, 0x03, 0xd0], "S $D003 in slot 2");
});

test("Shorten song with Keep the tempo multiplies the speed, in one undo step", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const speed = song0.tickRate;
  // An A $0400 on the first row of lane 3, to see it scaled.
  const pat = song0.cues[song0.songMap().entries[0].cue][3] & 0x7fff;
  const c = song0.patterns[pat][0];
  c.setByteWide(10, 0x0a); c.setByteWide(11, 0x00); c.setByteWide(12, 0x04);
  const plan = planShortenSong(song0, 3, { wide: true, keepTempo: true });
  assert.equal(plan.tickRate, speed * 3);
  const undo = new UndoStack(doc);
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate));
  const s = doc.songs[0];
  assert.equal(s.tickRate, speed * 3);
  const out = s.patterns[s.cues[s.songMap().entries[0].cue][3] & 0x7fff][0];
  assert.deepEqual([out.getByteWide(10), out.getByteWide(12)], [0x0a, 12], "A $0400 → A $0C00");
  undo.undo();
  assert.equal(doc.songs[0].tickRate, speed, "undo gives the speed back");
  assert.equal(planShortenSong(doc.songs[0], 2, { wide: true }).tickRate, undefined, "…and without it, the speed is left alone");
});

test("Shorten song with Keep the tempo plays what lay between the kept rows on its own tick", async () => {
  // One lane of town, rewritten with the note events Shorten has to keep off
  // the grid: notes on odd rows, a delayed one, key-offs and cuts after notes
  // (some delayed), a fade. ÷2 with the speed doubled must RENDER the same,
  // sample for sample — every tick of the original is a tick of the result.
  // (Only note events can be delayed: an effect from a dropped row, an M say,
  // happens at the merged row's tick 0, so this one sits on a kept row.)
  const { TaudEngine } = await import("../../core/engine/engine.js");
  const { loadIntoEngine, renderSong } = await import("../../core/audio/offline-render.js");
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song = doc.songs[0];
  const first = song.songMap().entries[0];
  let inst = 0;
  for (const p of song.patterns) for (const cell of p ?? []) if (!inst && cell.note >= 0x20) inst = cell.instrment;
  const pat = song.cues[first.cue][0] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const rows = song.patterns[pat];
  rows.forEach((cell) => { for (let b = 0; b < 16; b++) cell.setByteWide(b, blank[b]); });
  const put = (r, note, fx = null, fx2 = null) => {
    rows[r].setByteWide(0, note & 0xff); rows[r].setByteWide(1, note >> 8);
    if (note >= 0x20) rows[r].setByteWide(2, inst);
    if (fx) { rows[r].setByteWide(5, fx[0]); rows[r].setByteWide(6, fx[1] & 0xff); rows[r].setByteWide(7, fx[1] >> 8); }
    if (fx2) { rows[r].setByteWide(10, fx2[0]); rows[r].setByteWide(11, fx2[1] & 0xff); rows[r].setByteWide(12, fx2[1] >> 8); }
  };
  put(0, 0x5000);
  put(1, 0x0001);                          // key-off right after: an action
  put(3, 0x5400);                          // a note on an odd row
  put(4, 0, [0x16, 0x2000]);               // a lane volume, on a kept row
  put(6, 0x5700);
  put(7, 0x0002, [0x1c, 0xd100]);          // a delayed cut: an action a tick later
  put(9, 0x5000, null, [0x1c, 0xd200]);    // a delayed note on an odd row
  put(12, 0x5400);
  put(15, 0x0003);                         // a fade onto a free row
  put(16, 0x5700);
  put(17, 0x0001);
  song.cues = [song.cues[first.cue].map((w, ch) => (ch === 0 ? w : (w & 0x8000) | CUE_EMPTY))];
  const render = (d) => {
    const eng = new TaudEngine();
    loadIntoEngine(eng, d.toRenderable(0), 0);
    return renderSong(eng, 3).f32;
  };
  const before = render(doc);
  const plan = planShortenSong(song, 2, { wide: true, keepTempo: true });
  remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate).apply(doc);
  const after = render(doc);
  let diff = 0;
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) diff++;
  assert.ok(before.some((v) => v !== 0), "the lane sounds");
  assert.equal(diff, 0, "bit for bit");
});

test("Shorten's speed-then-BPM ratio keeps every BPM within 32…255 (item 423)", () => {
  // In range already: the same as speed × factor.
  assert.equal(shortenTempoRatio(2, 6, 125, new Set(), new Set([125])), 1);
  // An import at 800 BPM: the speed stays, the BPM comes down.
  assert.equal(shortenTempoRatio(4, 3, 800, new Set(), new Set([800])), 0.25);
  // A speed × factor past the song's seven bits: the nearest exact pair that fits.
  const r = shortenTempoRatio(2, 100, 125, new Set(), new Set([125]));
  assert.equal(Math.round(100 * 2 * r), 120);
  assert.equal(125 * r, 75);
  // A tempo change too: both land inside, exactly.
  const r2 = shortenTempoRatio(2, 4, 600, new Set([8]), new Set([600, 400]));
  for (const b of [600, 400]) {
    const v = b * r2;
    assert.ok(v >= SHORTEN_BPM_MIN && v <= SHORTEN_BPM_MAX && Number.isInteger(v), `${b} → ${v}`);
  }
  assert.ok(Number.isInteger(8 * 2 * r2) && Number.isInteger(4 * 2 * r2));
});

test("Shorten's speed-then-BPM ratio keeps the song's own ticks first (item 423)", () => {
  // 256 BPM ÷2 with delays of one and two ticks (a MIDI conversion): 255 BPM
  // and the speed × 2 — a row 0.4 % long, every tick where it was — rather than
  // 128 BPM, where a tick is two and an odd delay has nowhere to go.
  const r = shortenTempoRatio(2, 3, 256, new Set(), new Set([256]), new Set([1, 2, 3, 4, 5]));
  assert.equal(Math.round(3 * 2 * r), 6);
  assert.equal(256 * r, 255);
  // …but never further than SHORTEN_TEMPO_TOLERANCE from the exact length: at
  // 300 BPM the near pair is 10/250, exact, not 12/255 two percent off.
  const r2 = shortenTempoRatio(2, 6, 300, new Set(), new Set([300]), new Set([6]));
  assert.deepEqual([6 * 2 * r2, 300 * r2], [10, 250]);
  assert.ok(SHORTEN_TEMPO_TOLERANCE <= 0.005);
  // A row at old tick 4 decides between ¼ (it lands on tick 1) and ⅜ (1½).
  assert.equal(shortenTempoRatio(2, 4, 600, new Set([8]), new Set([600, 400]), new Set([4])), 0.25);
});

test("Shorten's speed, then BPM moves the song's delays and cuts onto the new ticks (item 423)", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  song0.tickRate = 4;
  song0.bpm = 400;
  const e0 = song0.songMap().entries[0];
  const pat = song0.cues[e0.cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 8; r++) put(r, []);
  // Row 0: a note delayed 2 ticks, cut 2 ticks later (S $D012 = action 1 after 2).
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33, 5: 0x1c, 6: 0x12, 7: 0xd2 });
  // Row 2: a cut on tick 2 of a note already sounding.
  put(2, { 8: 0x33, 5: 0x1c, 6: 0x00, 7: 0xc2 });
  // Row 3 (dropped, 4 old ticks in at speed 4): a note delayed 2 → old tick 6.
  put(3, { 0: 0x00, 1: 0x54, 2: 1, 8: 0x33, 5: 0x1c, 6: 0x00, 7: 0xd2 });
  const plan = planShortenSong(song0, 2, { wide: true, tempo: "bpm" });
  // 400 BPM ÷2 has to come down: an old tick is `k` new ones (town's own odd
  // delays decide which k), and every tick count goes with it.
  const k = plan.bpm / 400;
  assert.ok(k < 1 && plan.bpm <= SHORTEN_BPM_MAX);
  const song = applyPlan(doc, plan);
  const out = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff];
  const fx = (r) => [out[r].getByteWide(5), out[r].getByteWide(6), out[r].getByteWide(7)];
  const x0 = Math.round(2 * k);
  assert.deepEqual(fx(0), [0x1c, 0x10 | (Math.round(4 * k) - x0), 0xd0 | x0], "the delay and its cut 2 later");
  // Rows 2 and 3 merge into new row 1: the dropped note at old tick 6, delayed
  // there. The cut of the note before it goes: S $Dx holds its whole cell back,
  // and the cut would never come (or cut the wrong note).
  const r1 = [fx(1), [out[1].getByteWide(10), out[1].getByteWide(11), out[1].getByteWide(12)]];
  assert.equal(out[1].getByteWide(1), 0x54, "the dropped note moved");
  assert.ok(!r1.some((e) => e[0] === 0x1c && (e[2] >>> 4) === 0xc), `no cut: ${JSON.stringify(r1)}`);
  assert.ok(r1.some((e) => e[0] === 0x1c && e[2] === (0xd0 | Math.round(6 * k))), `the note: ${JSON.stringify(r1)}`);
});

test("a key-off's own delay `^ $ddrr` goes with it, on the tick it named", () => {
  const cell = (bytes) => { const b = emptyPatternBytes(true).slice(0, 16); for (const [k, v] of Object.entries(bytes)) b[k] = v; return b; };
  const parts = (b) => [b[0] | (b[1] << 8), [...b.slice(5, 8)], [...b.slice(10, 13)]];
  const NONE = [0, 0, 0], caret = (dd) => ({ 0: 1, 5: 0xde, 6: 0x20, 7: dd });
  // A kept row, at half as many ticks.
  const scaled = (dd, scale, last) => { const b = cell(caret(dd)); scaleTickArgs(b, 0, true, scale, last); return parts(b)[1]; };
  assert.deepEqual(scaled(4, 0.5, 2), [0xde, 0x20, 2]);
  assert.deepEqual(scaled(5, 0.5, 2), [0xde, 0x20, 2], "in the row still");
  assert.equal(scaled(6, 0.5, 2)[2], 3, "past its end still");
  assert.deepEqual(scaled(0xff, 0.5, 2), [0xde, 0x20, 0xff], "a velocity alone has no ticks");
  // A row folded into the one above, six old ticks in and at half as many.
  const timing = { since: 6, scale: 0.5, rowTicks: 6 };
  const fold = (kept, dropped) => { const b = cell(kept); return [foldCellBytes(b, 0, cell(dropped), 0, true, timing).left, ...parts(b)]; };
  assert.deepEqual(fold({}, caret(4)), [false, 1, [0xde, 0x20, 5], NONE], "no note delay, which would go before it");
  assert.deepEqual(fold({ 1: 0x50, 2: 1 }, caret(4)), [false, 0x5000, [0x1c, 0x05, 0xd0], NONE], "the note's action, and nothing beside it");
  assert.deepEqual(fold({ 0: 1 }, { 5: 0xde, 7: 4 }), [false, 1, NONE, NONE], "without its key-off it is nothing, to another one neither");
});

test("Shorten song hands a speed or tempo to another lane where a late note's delay would hold it back", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0]; // speed 3
  const e0 = song0.songMap().entries[0];
  const blank = emptyPatternBytes(true);
  const pats = [...Array(14).keys()].map((ch) => song0.cues[e0.cue][ch] & 0x7fff);
  const put = (ch, r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pats[ch]][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 4; r++) for (let ch = 0; ch < 14; ch++) if (pats[ch] !== CUE_EMPTY) put(ch, r, []);
  put(3, 0, { 8: 0x33, 5: 0x0a, 7: 0x08 });               // A $0800 on a kept row…
  put(3, 1, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33 });         // …and a note on the one dropped after it
  put(4, 2, { 8: 0x33, 5: 0x1d, 7: 0x50 });               // T $5000, the same
  put(4, 3, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33 });
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed" }));
  const cue = song.cues[song.songMap().entries[0].cue];
  const at = (ch, r) => { const c = song.patterns[cue[ch] & 0x7fff]?.[r]; return c ? [5, 10].map((o) => [c.getByteWide(o), c.getByteWide(o + 2)]) : []; };
  const delayed = (fx) => fx.some(([op, hi]) => op === 0x1c && hi >>> 4 === 0xd && (hi & 15));
  for (const [r, op, ch] of [[0, 0x0a, 3], [1, 0x1d, 4]]) {
    assert.ok(delayed(at(ch, r)), `lane ${ch}'s note waits for its tick`);
    const who = [...Array(32).keys()].filter((l) => at(l, r).some(([o]) => o === op));
    assert.equal(who.length, 1, `one lane has it: ${who}`);
    assert.ok(who[0] !== ch && !delayed(at(who[0], r)), "…whose cell does not wait");
  }
});

test("Shorten song without spilling keeps the note that sounds longest where two meet (item 423)", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  song0.tickRate = 3;
  const e0 = song0.songMap().entries[0];
  const pat = song0.cues[e0.cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 16; r++) put(r, []);
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 3: 0x40, 8: 0x03 });           // a grace note…
  put(1, { 0: 0x00, 1: 0x54, 2: 1, 3: 0x80, 8: 0x03 });           // …before a held one
  put(4, { 0: 0x01, 1: 0x00, 8: 0x33 });                          // a key-off…
  put(5, { 0: 0x00, 1: 0x58, 2: 1, 8: 0x33 });                    // …and the next note
  put(6, { 0: 0x01, 1: 0x00, 8: 0x33 });                          // a key-off, then a glide:
  put(7, { 0: 0x00, 1: 0x54, 2: 0, 8: 0x33, 5: 0x10, 7: 0x01 });  // G $0100 strikes nothing
  put(8, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33 });                    // a hit of one instrument…
  put(9, { 0: 0x00, 1: 0x50, 2: 2, 8: 0x33 });                    // …then another's, then rest
  put(12, { 0: 0x00, 1: 0x5c, 2: 1, 8: 0x33 });                   // an even run:
  put(13, { 0: 0x00, 1: 0x60, 2: 1, 8: 0x33 });                   // the kept rows keep theirs
  put(14, { 0: 0x00, 1: 0x64, 2: 1, 8: 0x33 });
  put(15, { 0: 0x00, 1: 0x68, 2: 1, 8: 0x33 });
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed", spill: false }));
  const out = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff];
  const note = (r) => out[r].getByteWide(1);
  const delay = (r) => [5, 10].map((s) => out[r].getByteWide(s) === 0x1c ? out[r].getByteWide(s + 2) : 0).find((v) => v >> 4 === 0xd);
  assert.equal(note(0), 0x54, "the held note, not the grace note");
  assert.equal(out[0].getByteWide(3), 0x80, "…with its own volume");
  assert.equal(delay(0), 0xd3, "…on its own tick");
  assert.equal(note(2), 0x58, "a note, not the key-off before it");
  assert.equal(delay(2), 0xd3);
  assert.deepEqual([out[3].getByteWide(0), note(3)], [0x01, 0x00], "a glide is no note to give a key-off way to");
  assert.deepEqual([note(4), out[4].getByteWide(2)], [0x50, 1], "another instrument's hit never takes the place");
  assert.equal(note(6), 0x5c, "an even run keeps the kept row's");
});

test("Shorten song plays the notes a lane cannot keep on a free lane (item 423)", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0]; // speed 3, 14 lanes: 14…31 are free
  const e0 = song0.songMap().entries[0];
  const pat = song0.cues[e0.cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 16; r++) put(r, []);
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33, 5: 0x16, 7: 0x20 }); // a note, lane volume M $2000
  put(1, { 0: 0x00, 1: 0x54, 2: 0, 3: 0x80, 8: 0x03 });          // a note the row cannot keep
  put(2, { 3: 0x30, 8: 0x03 });                                   // its volume, a row later
  put(4, { 0: 0x00, 1: 0x58, 2: 1, 8: 0x33 });                    // the lane's next note
  const nna = doc.instruments[1].newNoteAction;
  assert.equal(nna, 3, "town's instrument 1 fades out under a new note");
  const plan = planShortenSong(song0, 2, { wide: true, tempo: "speed", instruments: doc.instruments });
  assert.ok(plan.spilled > 0);
  assert.ok(plan.numVoices > 14, "the song's lane count takes the shadow lanes in");
  const undo = new UndoStack(doc);
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate, undefined, plan.bpm, plan.numVoices));
  const s = doc.songs[0];
  const cue = s.cues[s.songMap().entries[0].cue];
  const at = (ch, r) => { const c = s.patterns[cue[ch] & 0x7fff][r]; return [...Array(16)].map((_, k) => c.getByteWide(k)); };
  // The lane keeps its own note, and ends it by its New Note Action (S $D03y:
  // a fade) on the tick the other note starts — 3, at speed 6.
  const lane = at(3, 0);
  assert.equal(lane[1], 0x50);
  assert.ok([[5, 6, 7], [10, 11, 12]].some(([o, l, h]) => lane[o] === 0x1c && lane[l] === 0x33 && lane[h] === 0xd0),
    `the lane's note fades at tick 3: ${lane}`);
  assert.equal(at(3, 1)[3], blank[3], "the volume that acted on the spilled note left the lane");
  // The shadow: a free lane playing that note on its tick, the instrument and
  // volume spelled out, the lane's volume copied, then the volume after it,
  // and the fade the lane's next note gave it.
  const shadow = [...Array(32).keys()].find((ch) => ch >= 14 && (cue[ch] & 0x7fff) !== CUE_EMPTY && at(ch, 0)[1] === 0x54);
  assert.ok(shadow !== undefined, "a shadow lane plays the note");
  const sh = at(shadow, 0);
  assert.deepEqual([sh[0], sh[1], sh[2], sh[3]], [0x00, 0x54, 1, 0x80]);
  const fx = [[sh[5], sh[6], sh[7]], [sh[10], sh[11], sh[12]]];
  assert.ok(fx.some((f) => f[0] === 0x16 && f[2] === 0x20), `M $2000 copied: ${fx}`);
  assert.ok(fx.some((f) => f[0] === 0x1c && f[2] === 0xd3), `delayed to tick 3: ${fx}`);
  assert.equal(at(shadow, 1)[3], 0x30, "the row after it: its volume");
  assert.deepEqual(at(shadow, 2).slice(0, 2), [0x03, 0x00], "faded where the lane's next note was");
  undo.undo();
  assert.equal(doc.songs[0].numVoices, 14, "undo gives the lane count back");
  // Unticked: the note is not anywhere.
  const off = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed", spill: false, instruments: doc.instruments });
  assert.equal(off.spilled, 0);
  assert.equal(off.numVoices, undefined);
});

/** town at speed `tick`, its lane 3 cleared and written with `cells` (row →
 *  {byte: value}), every other lane empty but `busy` of them. */
function laneOf(cells, { tick = 6, busy = 0 } = {}) {
  const doc = load("town.taud"); // 14 lanes: 14…31 are free
  doc.upgradeToWideCells();
  const song = doc.songs[0], cue = song.cues[song.songMap().entries[0].cue], blank = emptyPatternBytes(true);
  song.tickRate = tick;
  for (const p of song.patterns) for (const c of p ?? []) for (let b = 0; b < 16; b++) c.setByteWide(b, blank[b]);
  const pat = song.patterns[cue[3] & 0x7fff];
  for (const [r, bytes] of Object.entries(cells)) for (const [b, v] of Object.entries(bytes)) pat[r].setByteWide(+b, v);
  // `busy` more lanes with something in them, so that a shadow cannot go there.
  let left = busy;
  for (let ch = 0; ch < 32 && left > 0; ch++) {
    if (ch === 3) continue;
    const n = song.patterns.length;
    song.patterns.push(pat.map(() => { const c = new TaudPlayData(); for (let b = 0; b < 16; b++) c.setByteWide(b, blank[b]); return c; }));
    song.patterns[n][60].setByteWide(3, 0x20); song.patterns[n][60].setByteWide(8, 0x03);
    cue[ch] = (cue[ch] & 0x8000) | n;
    left--;
  }
  return doc;
}
/** Where a plan puts the struck notes: [tick of the song, note's high byte], in order; and every ending. */
function struck(song, { tickRate }, cueLimit = 1) {
  const notes = [], ends = [];
  for (const e of song.songMap().entries.slice(0, cueLimit)) for (let r = 0; r < e.rowLimit; r++) for (let ch = 0; ch < 32; ch++) {
    const c = song.patterns[song.cues[e.cue][ch] & 0x7fff]?.[r];
    if (!c) continue;
    const sd = [[c.effect, c.effectArg], [c.effect2, c.effectArg2]].find(([o, a]) => o === 0x1c && a >>> 12 === 0xd)?.[1] ?? 0;
    const at = r * tickRate + (sd >>> 8 & 15);
    if (c.note >= 0x20) notes.push([at, c.note >> 8]);
    if (c.note >= 1 && c.note <= 4) ends.push(at);
    if (sd & 15) ends.push(at + (sd & 15));
  }
  return { notes: notes.sort((a, b) => a[0] - b[0]), ends: ends.sort((a, b) => a - b) };
}
const noteAt = (hi, inst = 1) => ({ 0: 0, 1: hi, 2: inst });

test("Shorten song keeps every note of a lane that has one on every row", () => {
  const run = Object.fromEntries([...Array(8).keys()].map((r) => [r, noteAt(0x50 + r)]));
  const want = [...Array(8).keys()].map((r) => [r * 6, 0x50 + r]);
  for (const [busy, shadows] of [[0, 2], [30, 1]]) {
    const doc = laneOf(run, { busy });
    const plan = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "bpm", instruments: doc.instruments });
    assert.deepEqual([plan.lost, plan.early, plan.spilled], [0, 0, 4]);
    const song = applyPlan(doc, plan);
    assert.deepEqual(struck(song, plan).notes, want, `${shadows} free: every note on its tick`);
    // With two lanes to take turns each spilled note ends as the next one of
    // its lane starts; with one, a tick before the row that has the next.
    const { ends } = struck(song, plan);
    for (const t of [12, 24, 36]) assert.ok(ends.includes(shadows === 2 ? t : t - 1), `${shadows} free: an end at ${t}: ${ends}`);
  }
  // No lane at all: the notes left out are counted.
  const full = laneOf(run, { busy: 31 });
  assert.equal(planShortenSong(full.songs[0], 2, { wide: true, tempo: "bpm", instruments: full.instruments }).lost, 4);
});

test("Shorten song takes 64 lanes where 32 have no room for the notes, in one undo step", () => {
  const run = Object.fromEntries([...Array(8).keys()].map((r) => [r, noteAt(0x50 + r)]));
  const opts = { wide: true, tempo: "bpm" };
  const of = (doc, more = {}) => planShortenRoom(doc, 0, 2, { ...opts, instruments: doc.instruments, ...more });
  // Room enough, or notes not to be moved: the project stays as it is.
  assert.equal(of(laneOf(run)).to64, false);
  assert.equal(of(laneOf(run, { busy: 31 }), { spill: false }).to64, false);
  const doc = laneOf(run, { busy: 31 });
  const was = doc.toBytes();
  const { plan, to64 } = of(doc);
  assert.deepEqual([to64, plan.lost, plan.spilled], [true, 0, 4]);
  const undo = new UndoStack(doc);
  undo.apply(compositeOp([setLaneModeOp(true),
    remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate, undefined, plan.bpm, plan.numVoices)]));
  assert.equal(doc.is64Channel, true);
  // Read back from the file: the notes on lanes 33 and up are there, on their ticks.
  const again = new Document(parseTaud(doc.toBytes())), song = again.songs[0], heard = [];
  for (let r = 0; r < 4; r++) for (let ch = 0; ch < MAX_VOICES; ch++) {
    const c = song.patterns[song.cues[song.songMap().entries[0].cue][ch] & 0x7fff]?.[r];
    if (c?.note >= 0x20) heard.push([c.note >> 8, ch < 32 ? "old" : "new"]);
  }
  assert.deepEqual(heard.sort((a, b) => a[0] - b[0]), [...Array(8).keys()].map((r) => [0x50 + r, r % 2 ? "new" : "old"]));
  undo.undo();
  assert.equal(doc.is64Channel, false);
  assert.deepEqual(doc.toBytes(), was, "one undo gives the 32-lane project back");
  // A cue sheet too long for 64 lanes: it stays at 32, and says what is lost.
  const long = laneOf(run, { busy: 31 });
  const cues = long.songs[0].cues;
  while (cues.length <= 4096) cues.push(new Uint16Array(MAX_VOICES).fill(CUE_EMPTY));
  cues[4096] = cues[0].slice();
  const stuck = of(long);
  assert.deepEqual([stuck.to64, stuck.plan.lost > 0], [false, true]);
});

test("Shorten's speed, then BPM keeps every note within reach of a note delay", () => {
  // Four rows of six ticks: the last would start on tick 18, and `S $Dx` ends at 15.
  const cells = { 0: noteAt(0x50), 1: noteAt(0x51), 2: noteAt(0x52), 3: noteAt(0x53) };
  const doc = laneOf(cells);
  const plan = planShortenSong(doc.songs[0], 4, { wide: true, tempo: "bpm", instruments: doc.instruments });
  assert.equal(plan.early, 0);
  const row = (plan.tickRate * 2.5) / plan.bpm, was = (4 * 6 * 2.5) / doc.songs[0].bpm;
  assert.ok(Math.abs(row / was - 1) <= SHORTEN_TEMPO_TOLERANCE, "the row lasts as long");
  const song = applyPlan(doc, plan);
  struck(song, plan).notes.forEach(([t], i) => assert.ok(Math.abs(t / plan.tickRate - i / 4) < 0.03, `note ${i} at ${t} of ${plan.tickRate}`));
  // Speed × Factor leaves the BPM alone, and says what that costs.
  const by = laneOf(cells);
  assert.equal(planShortenSong(by.songs[0], 4, { wide: true, tempo: "speed", instruments: by.instruments }).early, 1);
});

/** A song of `cues`: [{rows, lanes: lane → {row: cell fields}, words: instruction
 *  words, the length if none}], in town's instruments. */
function songOf(cues, { tick = 6, bpm = 125 } = {}) {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song = doc.songs[0], blank = emptyPatternBytes(true);
  Object.assign(song, { tickRate: tick, bpm, patterns: [] });
  song.cues = cues.map(({ rows = 64, lanes = {}, words = [encLen(rows)] }) => {
    const w = new Uint16Array(MAX_VOICES).fill(CUE_EMPTY);
    for (const [ch, cells] of Object.entries(lanes)) {
      w[ch] = song.patterns.length;
      song.patterns.push([...Array(64).keys()].map((r) => {
        const c = new TaudPlayData();
        for (let b = 0; b < 16; b++) c.setByteWide(b, blank[b]);
        return Object.assign(c, cells[r]);
      }));
    }
    words.forEach((word, k) => { for (let b = 0; b < 16; b++) if ((word >> b) & 1) w[k * 16 + b] |= 0x8000; });
    return w;
  });
  return doc;
}
const HALT = 0x0100, JMP = (cue) => 0xf000 | cue;
const fx = (op, arg) => ({ effect: op, effectArg: arg });
const fx2 = (op, arg) => ({ effect2: op, effectArg2: arg });
const [A, B, C, D, M, N, S, T] = [0x0a, 0x0b, 0x0c, 0x0d, 0x16, 0x17, 0x1c, 0x1d];

/** The song played: every row visited, with its cue, its row, the ticks it
 *  lasts and when it starts (ms), to its halt or `max` rows. */
function played(song, max = 400) {
  const out = [];
  let cue = 0, row = 0, speed = song.tickRate, bpm = song.bpm, t = 0;
  while (out.length < max && cue < song.cues.length) {
    const info = cueInfo(song.cues[cue]);
    let b = -1, c = -1, again = 0;
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const cell = song.patterns[song.cues[cue][ch] & 0x7fff]?.[row];
      for (const [op, arg] of cell ? [[cell.effect, cell.effectArg], [cell.effect2, cell.effectArg2]] : []) {
        if (op === A) speed = arg >> 8;
        if (op === T) bpm = (arg >> 8) + 25;
        if (op === B && b < 0) b = arg;
        if (op === C && c < 0) c = arg;
        if (op === S && arg >> 12 === 0xe) again = (arg >> 8) & 15;
      }
    }
    const ticks = speed * (1 + again);
    out.push({ cue, row, ticks, t: Math.round(t) });
    t += (ticks * 2500) / bpm;
    if (b < 0 && c < 0 && ++row < info.rowLimit) continue;
    if (b < 0 && info.isHalt) break;
    row = Math.max(0, c);
    cue = b >= 0 ? b : info.flow?.type === INST_JUMP ? info.flow.arg : cue + 1;
  }
  return out;
}
/** When each cue is come to: [cue, ms]. */
const entered = (visits) => visits.filter((v, k) => k === 0 || visits[k - 1].cue !== v.cue).map((v) => [v.cue, v.t]);
const speedsIn = (song) => song.songMap().entries.map((e) => [...Array(e.rowLimit).keys()].flatMap((r) =>
  [...song.cues[e.cue]].flatMap((w) => { const c = song.patterns[w & 0x7fff]?.[r]; return c ? [[c.effect, c.effectArg], [c.effect2, c.effectArg2]] : []; })
    .filter(([op]) => op === A).map(([, arg]) => [r, arg >> 8])));

test("Shorten song: the last row of a cue the factor does not divide is as short as it should be (item 449)", () => {
  const beat = { 0: { 0: { note: 0x5000, instrment: 1 } }, 1: {} };
  const spec = [{ rows: 64, lanes: beat }, { rows: 40, lanes: beat }, { rows: 64, lanes: beat, words: [encLen(64), JMP(1)] }];
  for (const tempo of ["speed", "bpm"]) {
    const doc = songOf(spec);
    const was = entered(played(doc.songs[0], 1000));
    const plan = planShortenSong(doc.songs[0], 3, { wide: true, tempo });
    const song = applyPlan(doc, plan);
    Object.assign(song, { tickRate: plan.tickRate, bpm: plan.bpm ?? song.bpm });
    const now = entered(played(song, 330));
    assert.ok(now.length > 5, "round the loop more than once");
    assert.deepEqual(now, was.slice(0, now.length), `${tempo}: every cue starts when it did, by the jump as well`);
    assert.deepEqual(limits(song), [22, 14, 22]);
    // 21 rows of 18 ticks and one of 6; the 14th of the second is one of 6 too.
    // The rows that need no speed of their own have none.
    assert.deepEqual(speedsIn(song), [[[21, 6]], [[0, 18], [13, 6]], [[0, 18], [21, 6]]]);
    assert.equal(plan.uneven, 0);
  }
  // Where the factor divides them all, not one speed is written.
  const even = songOf(spec);
  assert.deepEqual(speedsIn(applyPlan(even, planShortenSong(even.songs[0], 2, { wide: true, tempo: "speed" }))), [[], [], []]);
  // …nor where the tempo is to be left alone.
  const off = songOf(spec);
  assert.deepEqual(speedsIn(applyPlan(off, planShortenSong(off.songs[0], 3, { wide: true, tempo: "none" }))), [[], [], []]);
});

test("Shorten song leaves alone the rows the song comes to at different speeds, and those that lead to them", () => {
  // Cue 1 is played at speed 6 and, after the jump, at 4.
  const doc = songOf([{ rows: 64, lanes: { 0: {} } }, { rows: 40, lanes: { 0: {} } },
    { rows: 64, lanes: { 0: { 0: fx(A, 0x0400) } }, words: [encLen(64), JMP(1)] }]);
  const plan = planShortenSong(doc.songs[0], 3, { wide: true, tempo: "speed" });
  const song = applyPlan(doc, plan);
  song.tickRate = plan.tickRate;
  const ticks = (from) => { const v = played(song, 200).slice(from, from + 14); assert.ok(v.every((x) => x.cue === 1)); return [...new Set(v.map((x) => x.ticks))]; };
  assert.deepEqual(ticks(22), [18], "at three times 6 the first time");
  assert.deepEqual(ticks(22 + 14 + 22), [12], "at three times 4 the second: nothing in the cue says otherwise");
  assert.deepEqual(speedsIn(song), [[], [], [[0, 12]]]);
});

test("Shorten song: a row lasts as long as its rows did, whatever changes inside it", () => {
  const swing = Object.fromEntries([...Array(16).keys()].map((r) => [r, fx(A, r % 2 ? 0x0500 : 0x0700)]));
  const doc = songOf([{ rows: 16, lanes: { 0: swing } }, { rows: 16, lanes: { 0: { 0: fx(A, 0x0600), 5: fx(T, (250 - 25) << 8), 8: fx(S, 0xe200), 13: fx(A, 0x0300) } }, words: [encLen(16), HALT] }]);
  const was = played(doc.songs[0]);
  const plan = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed" });
  const song = applyPlan(doc, plan);
  song.tickRate = plan.tickRate;
  const now = played(song);
  assert.deepEqual(now.map((v) => v.t), was.filter((v) => v.row % 2 === 0).map((v) => v.t), "every kept row starts when it did");
  assert.deepEqual(now.map((v) => v.ticks), [
    12, 12, 12, 12, 12, 12, 12, 12,             // swing: 7 + 5
    12, 12, 18, 12, 24, 12, 9, 6,               // 6 at 125 and 6 at 250 BPM; a row played three times and one; 6 + 3
  ]);
  for (const e of song.songMap().entries) for (let r = 0; r < e.rowLimit; r++) {
    const c = song.patterns[song.cues[e.cue][0] & 0x7fff][r];
    assert.ok([c.effect, c.effect2].filter((op) => op === A).length <= 1, "one speed a row");
    assert.ok(![[c.effect, c.effectArg], [c.effect2, c.effectArg2]].some(([op, a]) => op === S && a >> 12 === 0xe), "no pattern delay left");
  }
});

test("Shorten song: every jump of a crowded song still leads where it led", () => {
  for (const n of [2, 3, 4]) {
    const doc = load("changing_waves.taud"); // four busy lanes; its C stand on odd rows, beside late notes and speeds
    doc.upgradeToWideCells();
    const old = songRows(doc.songs[0]);
    const plan = planShortenSong(doc.songs[0], n, { wide: true, tempo: "bpm", instruments: doc.instruments });
    const now = songRows(applyPlan(doc, plan));
    let jumps = 0;
    old.forEach((row, abs) => {
      if (!row.leaves) return;
      jumps++;
      assert.equal(now[plan.newRowOf(abs)].next[0], plan.newRowOf(row.next[0]), `÷${n}: the jump on row ${abs}`);
    });
    assert.ok(jumps > 8);
  }
});

test("Shorten song does not play what stood below a jump, nor merge a cue that loops to its top", () => {
  // Row 5 leaves for the next cue: rows 6 and 7 never played.
  const late = songOf([{ rows: 16, lanes: { 0: { 4: { note: 0x5000, instrment: 1 }, 5: fx(C, 0), 6: { note: 0x5400, instrment: 1 } } } }, { rows: 16, lanes: { 0: {} } }]);
  const plan = planShortenSong(late.songs[0], 4, { wide: true, tempo: "speed" });
  const cut = applyPlan(late, plan);
  cut.tickRate = plan.tickRate;
  assert.equal(cut.patterns.flat().filter((c) => c?.note === 0x5400).length, 0);
  // (The two cues are one now, the second from row 4.)
  assert.deepEqual(played(cut).slice(0, 3).map((v) => [v.row, v.ticks]), [[0, 24], [1, 12], [4, 24]], "and the row that leaves lasts for two");

  const cue = (cells) => ({ rows: 32, lanes: { 0: cells } });
  const top = songOf([cue({}), cue({ 31: fx(S, 0xb100) })]);
  const loops = planShortenSong(top.songs[0], 2, { wide: true, tempo: "speed" });
  assert.equal(loops.loopsOff, 0);
  assert.deepEqual(limits(applyPlan(top, loops)), [16, 16], "its top is where it was");
  const named = songOf([cue({}), cue({ 0: fx(S, 0xb000), 31: fx(S, 0xb100) })]);
  assert.deepEqual(limits(applyPlan(named, planShortenSong(named.songs[0], 2, { wide: true, tempo: "speed" }))), [32], "a loop that names its start may move");
});

/** The rows a song plays, pattern loops and all, as [time in ms, the notes struck]. */
function heard(song) {
  const out = [];
  let cue = 0, row = 0, speed = song.tickRate, t = 0, lanes = new Map();
  while (cue < song.cues.length && out.length < 2000) {
    const info = cueInfo(song.cues[cue]);
    let b = -1, c = -1, back = -1, again = 0;
    const notes = [];
    for (let ch = 0; ch < MAX_VOICES; ch++) {
      const cell = song.patterns[song.cues[cue][ch] & 0x7fff]?.[row];
      let late = 0;
      for (const [op, arg] of cell ? [[cell.effect, cell.effectArg], [cell.effect2, cell.effectArg2]] : []) {
        if (op === A) speed = arg >> 8;
        if (op === B && b < 0) b = arg;
        if (op === C && c < 0) c = arg;
        if (op === S && arg >> 12 === 0xe) again = (arg >> 8) & 15;
        if (op === S && arg >> 12 === 0xd) late = (arg >> 8) & 15;
        if (op !== S || arg >> 12 !== 0xb) continue;
        const l = lanes.get(ch) ?? lanes.set(ch, { from: 0, left: 0 }).get(ch), x = (arg >> 8) & 15;
        if (x === 0) l.from = row;
        else if (l.left === 0) { l.left = x; back = l.from; } else if (--l.left > 0) back = l.from;
      }
      if (cell?.note >= 0x20) notes.push([late, cell.note >> 8]);
    }
    for (const [late, hi] of notes) out.push([Math.round(((t + late) * 2500) / song.bpm), hi]);
    t += speed * (1 + again);
    if (back >= 0 && b < 0) { row = back; continue; }
    if (b < 0 && c < 0 && ++row < info.rowLimit) continue;
    if (b < 0 && info.isHalt) break;
    row = Math.max(0, c); cue = b >= 0 ? b : cue + 1; lanes = new Map();
  }
  return { notes: out.sort((a, b) => a[0] - b[0] || a[1] - b[1]), ms: Math.round((t * 2500) / song.bpm) };
}
/** `doc`'s song after a plan, its speed and tempo with it. */
function after(doc, plan) {
  const song = applyPlan(doc, plan);
  return Object.assign(song, { tickRate: plan.tickRate ?? song.tickRate, bpm: plan.bpm ?? song.bpm });
}

test("Shorten song: a pattern loop goes round the rows it went round, however many (item 451)", () => {
  // A note on every row, its pitch the row's number; row 0 alone, then rows 1…15
  // three times, 17…19 twice and 22 four times.
  const cells = Object.fromEntries([...Array(32).keys()].map((r) => [r, { note: (0x40 + r) << 8, instrment: 1 }]));
  const loops = { 1: fx(S, 0xb000), 15: fx(S, 0xb200), 17: fx(S, 0xb000), 19: fx(S, 0xb100), 22: { ...fx(S, 0xb000), ...fx2(S, 0xb300) } };
  const spec = [{ rows: 32, lanes: { 0: cells, 1: loops }, words: [encLen(32), HALT] }];
  const was = heard(songOf(spec).songs[0]);
  assert.equal(was.notes.length, 32 + 15 * 2 + 3 + 3);
  for (const n of [2, 3, 4, 5, 8]) for (const tempo of ["speed", "bpm"]) {
    const doc = songOf(spec);
    const plan = planShortenSong(doc.songs[0], n, { wide: true, tempo, instruments: doc.instruments });
    assert.deepEqual([plan.loopsOff, plan.lost, plan.uneven], [0, 0, 0], `÷${n}`);
    const now = heard(after(doc, plan));
    // To the tick, and to half a percent of tempo where the BPM is a rounded one.
    assert.deepEqual(now.notes.map(([, hi]) => hi), was.notes.map(([, hi]) => hi), `÷${n} ${tempo}: the same notes in the same order`);
    const stretch = was.ms / now.ms, tick = 2500 / doc.songs[0].bpm;
    assert.ok(Math.abs(stretch - 1) < 0.012, `÷${n} ${tempo}: ${now.ms} ms of ${was.ms}`);
    if (plan.early === 0) now.notes.forEach(([t], k) => assert.ok(Math.abs(t * stretch - was.notes[k][0]) <= 1.5 * tick, `÷${n} ${tempo}: note ${k} at ${t} for ${was.notes[k][0]}`));
  }
  // The rows of a loop are counted off from where it puts the most notes on
  // kept rows: this one's beat is on the odd rows, and so are its merged ones.
  const beat = songOf([{ rows: 32, lanes: { 0: Object.fromEntries([1, 3, 5, 7, 9, 11, 13, 15].map((r) => [r, { note: 0x5000, instrment: 1 }])), 1: { 1: fx(S, 0xb000), 16: fx(S, 0xb200) } } }]);
  const plan = planShortenSong(beat.songs[0], 2, { wide: true, tempo: "speed", instruments: beat.instruments });
  assert.equal(plan.spilled, 0);
  const song = applyPlan(beat, plan);
  assert.deepEqual(limits(song), [17], "one row more, and no more");
  assert.ok(song.patterns.flat().every((c) => !c || ![c.effect, c.effect2].includes(S) || (c.effectArg >> 12 === 0xb)), "not one note delayed");
});

test("Shorten song: what a key-off lets ring on a free lane ends with its lane's next note, as it did", () => {
  const of = (cells, nna) => {
    const doc = songOf([{ rows: 16, lanes: { 0: cells }, words: [encLen(16), HALT] }]);
    const instruments = { 1: Object.create(doc.instruments[1], { newNoteAction: { value: nna } }) };
    const plan = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed", instruments });
    const song = applyPlan(doc, plan);
    // The free lane's notes and their ends: [row, note word, its S $Dxxx].
    return [...song.cues[0]].slice(1).flatMap((w) => (song.patterns[w & 0x7fff] ?? []).slice(0, 8).flatMap((c, r) =>
      (c.note ? [[r, c.note, [[c.effect, c.effectArg], [c.effect2, c.effectArg2]].find(([op]) => op === S)?.[1] ?? 0]] : [])));
  };
  const n = (hi) => ({ note: hi << 8, instrment: 1 }), off = { note: 1 };
  // Struck on row 1, let go on row 3, and ended by the note on row 4.
  const cells = { 0: n(0x50), 1: n(0x51), 3: off, 4: n(0x52) };
  assert.deepEqual(of(cells, 1), [[0, 0x5100, 0xd600], [1, 1, 0xd600], [2, 2, 0]], "cut there");
  assert.deepEqual(of(cells, 3), [[0, 0x5100, 0xd600], [1, 1, 0xd600], [2, 3, 0]], "or faded");
  for (const nna of [0, 2]) assert.deepEqual(of(cells, nna), [[0, 0x5100, 0xd600], [1, 1, 0xd600]], "or left to ring, by its New Note Action");
  // Let go and ended in one merged row: the key-off's own cell says both.
  assert.deepEqual(of({ 0: n(0x50), 1: n(0x51), 2: off, 3: n(0x52), 6: off }, 1).filter(([r]) => r === 1), [[1, 1, 0xd016], [1, 0x5200, 0xd600]]);
});

test("Shorten song: a loop whose cell has no room goes to another lane, both ends of it", () => {
  // Lane 1's cells are full where the loop ends: a volume slide kept, and a panbrello.
  const cells = { 2: { note: 0x5000, instrment: 1, ...fx(S, 0xb000) }, 4: { ...fx(0x12, 0x4400), ...fx2(0x22, 0x4400) }, 5: fx(S, 0xb300) };
  const doc = songOf([{ rows: 16, lanes: { 0: cells, 1: { 0: { note: 0x4800, instrment: 1 } } }, words: [encLen(16), HALT] }]);
  const was = heard(doc.songs[0]);
  const plan = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed", instruments: doc.instruments });
  assert.equal(plan.loopsOff, 0);
  const song = after(doc, plan);
  const says = (ch) => song.patterns[song.cues[0][ch] & 0x7fff].slice(0, 8).flatMap((c, r) =>
    [[c.effect, c.effectArg], [c.effect2, c.effectArg2]].filter(([op, a]) => op === S && a >> 12 === 0xb).map(([, a]) => [r, (a >> 8) & 15]));
  assert.deepEqual([says(0), says(1)], [[], [[1, 0], [2, 3]]]);
  assert.deepEqual(heard(song), was);
});

test("Lengthen song: loops and jumps wait for the blank rows, and Shorten gives the song back", () => {
  const cells = { 0: { note: 0x4000, instrment: 1 }, 20: { note: 0x4400, instrment: 1, ...fx(S, 0xb000) }, 40: { note: 0x4800, instrment: 1, ...fx(S, 0xb200) }, 50: fx(S, 0xe100), 60: fx(C, 0) };
  const spec = [{ rows: 64, lanes: { 0: cells } }, { rows: 64, lanes: { 0: { 0: { note: 0x5000, instrment: 1 } } }, words: [encLen(64), HALT] }];
  const doc = songOf(spec), was = heard(doc.songs[0]), rows = linear(doc.songs[0], true);
  const plan = planLengthenSong(doc.songs[0], 3, { wide: true });
  assert.equal(plan.loopsOff, 0);
  const song = applyPlan(doc, plan);
  assert.deepEqual(heard(song).notes, was.notes.map(([t, hi]) => [3 * t, hi]), "every note three times as late");
  // Its 63 rows are in one cue: that cue begins with them.
  assert.ok(limits(song).slice(0, 4).every((l) => l <= 64) && limits(song)[0] === 60, `${limits(song)}`);
  assert.equal(song.patterns.flat().filter((c) => c && [c.effect, c.effect2].includes(S) && (c.effectArg | c.effectArg2) >> 12 === 0xe).length, 3, "a pattern delay on each of its rows");
  // A loop of more rows than a cue holds cannot be said, and is not half said;
  // the one after it, in the second of the cues, is no worse for it.
  const long = songOf([{ rows: 64, lanes: { 0: { 0: fx(S, 0xb000), 40: fx(S, 0xb200), 50: fx(S, 0xb000), 52: fx(S, 0xb300) } } }]);
  const cut = planLengthenSong(long.songs[0], 2, { wide: true });
  assert.equal(cut.loopsOff, 1);
  assert.deepEqual(applyPlan(long, cut).patterns.map((p) => p?.flatMap((c, r) => (c.effect === S ? [[r, c.effectArg]] : [])) ?? []).filter((l) => l.length),
    [[[36, 0xb000], [41, 0xb300]]]);
  // There and back again.
  const again = songOf(spec);
  applyPlan(again, planLengthenSong(again.songs[0], 2, { wide: true }));
  assert.deepEqual(linear(applyPlan(again, planShortenSong(again.songs[0], 2, { wide: true })), true), rows);
});

test("Shorten song: one free lane plays for two busy ones in turn, at each one's volume and place (item 449)", () => {
  // Eight notes, one a row, and the key-off that ends the last (until then its lane is not free).
  const run = (from, hi, first, each = {}) => ({ ...Object.fromEntries([...Array(8).keys()].map((k) =>
    [from + k, { note: (hi + k) << 8, instrment: 1, ...each, ...(k === 0 ? first : {}) }])), [from + 10]: { note: 1 } });
  const of = (second) => {
    const doc = songOf([{ rows: 64, lanes: {
      3: run(0, 0x50, { ...fx(M, 0x4000), ...fx2(S, 0x8020) }, { panEff: 0, azimuth: 32 }),
      5: run(40, 0x60, second),
      ...Object.fromEntries([...Array(32).keys()].filter((ch) => ![3, 5, 9].includes(ch)).map((ch) => [ch, { 60: { volumeEff: 0, volume: 32 } }])),
    }, words: [encLen(64), HALT] }]);
    doc.instruments[1].extraPatches = null; // its patches place their notes themselves
    const plan = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed", instruments: doc.instruments });
    return { plan, song: applyPlan(doc, plan) };
  };
  const { plan, song } = of({ ...fx(M, 0xc000), ...fx2(S, 0x80e0) });
  assert.deepEqual([plan.spilled, plan.lost], [8, 0]);
  // What lane 10 plays, with the lane volume, the lane pan and the note's own pan in force.
  const heard = [], now = { [M]: 0xff00, [S]: 0x8080, pan: 128 };
  for (const c of song.patterns[song.cues[0][9] & 0x7fff].slice(0, 32)) {
    for (const [op, arg] of [[c.effect, c.effectArg], [c.effect2, c.effectArg2]]) if (op === M || (op === S && arg >> 12 === 8)) now[op] = arg;
    if (c.panEff === 0) now.pan = c.azimuth;
    if (c.note >= 0x20) heard.push([c.note >> 8, now[M], now[S], now.pan]);
  }
  // (The very first says its delay and its volume: there is no row before it for the pan.)
  assert.deepEqual(heard, [0x51, 0x53, 0x55, 0x57].map((hi) => [hi, 0x4000, hi === 0x51 ? 0x8080 : 0x8020, 32])
    .concat([0x61, 0x63, 0x65, 0x67].map((hi) => [hi, 0xc000, 0x80e0, 128])));
  // A lane whose volume slides has no one volume to say: it shares with nobody.
  assert.equal(of({ ...fx(M, 0xc000), ...fx2(N, 0x0100) }).plan.lost, 4);
});

test("Shorten song: a delay finds room beside lane volumes, and a note a glide leaves from stays on its lane", () => {
  const M = (hi) => ({ 5: 0x16, 6: 0, 7: hi });
  // Lane volumes in both rows and the note's own delay: three for two slots.
  const doc = laneOf({ 0: M(0x20), 1: { ...noteAt(0x50), ...M(0x30), 10: 0x1c, 11: 0, 12: 0xd1 } });
  const p = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed", instruments: doc.instruments });
  const s = applyPlan(doc, p);
  assert.deepEqual(struck(s, p).notes, [[7, 0x50]]);
  const c = s.patterns[s.cues[s.songMap().entries[0].cue][3] & 0x7fff][0];
  assert.deepEqual([[c.effect, c.effectArg], [c.effect2, c.effectArg2]].find(([o]) => o === 0x16), [0x16, 0x3000], "the later lane volume");
  // Row 1's note is glided from on row 2: the one of row 0 moves instead.
  const g = laneOf({ 0: noteAt(0x50), 1: noteAt(0x51), 2: { ...noteAt(0x52), 5: 0x10, 6: 0x40 } });
  const plan = planShortenSong(g.songs[0], 2, { wide: true, tempo: "speed", instruments: g.instruments });
  assert.equal(plan.lost, 0);
  const t = applyPlan(g, plan), at = (r) => t.patterns[t.cues[t.songMap().entries[0].cue][3] & 0x7fff][r];
  assert.deepEqual(struck(t, plan).notes, [[0, 0x50], [6, 0x51], [12, 0x52]]);
  assert.deepEqual([at(0).note >> 8, at(1).note >> 8], [0x51, 0x52]);
});

test("Shorten song: volume and panning slides go as far as they went", () => {
  const fx = (cells, n = 2, tick = 6) => { const doc = laneOf({ 0: { ...noteAt(0x50), ...cells[0] }, ...Object.fromEntries(cells.slice(1).map((c, i) => [i + 1, c])) }, { tick });
    const s = applyPlan(doc, planShortenSong(doc.songs[0], n, { wide: true, tempo: "speed", instruments: doc.instruments })), c = s.patterns[s.cues[s.songMap().entries[0].cue][3] & 0x7fff][0];
    return [[c.effect, c.effectArg], [c.effect2, c.effectArg2]].filter(([o]) => o); };
  const slide = (op, hi) => ({ 5: op, 6: 0, 7: hi });
  for (const op of [0x0d, 0x17, 0x19, 0x20]) {
    // 5 ticks × 2 = 10, over 11: one a tick, not two.
    assert.deepEqual(fx([slide(op, 0x02)]), [[op, 0x0100]], `${op}: one row of two`);
    assert.deepEqual(fx([{}, slide(op, 0x20)]), [[op, 0x1000]], `${op}: the other row, up`);
    assert.deepEqual(fx([slide(op, 0x02), slide(op, 0x02)]), [[op, 0x0200]], `${op}: both`);
    assert.deepEqual(fx([slide(op, 0x02), slide(op, 0x00)]), [[op, 0x0200]], `${op}: and from its memory`);
    assert.deepEqual(fx([slide(op, 0x01)]), [[op, 0xf500]], `${op}: too little for a step a tick`);
    assert.deepEqual(fx([slide(op, 0xf3), slide(op, 0xf4)]), [[op, 0xf700]], `${op}: two fine slides`);
  }
});

test("Shorten song rescales the glides to the merged rows' ticks (item 423)", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0]; // speed 3: two ticks of each row slide; ÷2 at speed 6, five
  assert.equal(song0.globalFlags & 3, 0, "linear slides");
  const e0 = song0.songMap().entries[0];
  const pat = song0.cues[e0.cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 16; r++) put(r, []);
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33, 5: 0x0f, 6: 0x00, 7: 0x01 }); // C-4, F $0100
  put(2, { 8: 0x33, 5: 0x0f, 6: 0x00, 7: 0x01 });                         // F $0100…
  put(3, { 8: 0x33, 5: 0x0f });                                           // …F $0000 (its memory)
  put(4, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33 });                            // a struck note…
  put(5, { 0: 0x00, 1: 0x51, 2: 0, 8: 0x33, 5: 0x10, 6: 0x80 });          // …then a glide G $0080 to $5100
  put(6, { 0: 0x00, 1: 0x58, 2: 0, 8: 0x33, 5: 0x10, 6: 0x00, 7: 0x01 }); // G $0100 to $5800: falls short
  put(8, { 0: 0x00, 1: 0x55, 2: 0, 8: 0x33, 5: 0x10, 6: 0x00, 7: 0x01 }); // G $0100 to $5500: gets there
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed", spill: false }));
  const out = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff];
  const fx = (r) => [5, 10].map((o) => [out[r].getByteWide(o), out[r].getByteWide(o + 1) | (out[r].getByteWide(o + 2) << 8)])
    .filter(([op]) => op);
  // 2 ticks × $100, now over 5 ticks.
  assert.deepEqual(fx(0), [[0x0f, Math.round(0x200 / 5)]], "a slide alone in its merged row");
  // 4 ticks × $100 (the recall resolved), over 5.
  assert.deepEqual(fx(1), [[0x0f, Math.round(0x400 / 5)]], "two rows of slide, one row's ticks");
  // The note stays struck; the glide after it (its $100 in 2 ticks) a slide.
  assert.equal(out[2].getByteWide(1), 0x50);
  assert.deepEqual(fx(2), [[0x0f, Math.round(0x100 / 5)]], "a glide after a strike is a slide, never a G");
  // $5100 → $5800 at $100 a tick goes $200 and stops short: $200 over 5 ticks.
  assert.deepEqual(fx(3), [[0x10, Math.round(0x200 / 5)]], "a portamento that fell short covers its distance");
  // $5300 → $5500 gets there in its 2 ticks: it keeps its speed and arrives as it did.
  assert.deepEqual(fx(4), [[0x10, 0x100]], "a portamento that got there keeps its speed");
});

test("Shorten song: a glide's pause goes to the row after the one the glide is merged into", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0]; // speed 3 → 6
  const pat = song0.cues[song0.songMap().entries[0].cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 20; r++) put(r, []);
  const G = (lo, hi) => ({ 8: 0x33, 5: 0x10, 6: lo, 7: hi }), PAUSE = { 8: 0x33, 5: 0x23, 6: 0x00, 7: 0xd0 };
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33 });
  put(2, { ...G(0x00, 0x01), 0: 0x00, 1: 0x60, 2: 0 });   // G $0100 to $6000: two of its ticks…
  put(3, PAUSE);                                          // …and a rest, in one merged row
  put(6, G(0x00, 0x00));                                  // on again, a row to itself…
  put(8, PAUSE);                                          // …and a rest at the top of the next
  put(10, G(0x00, 0x00));
  put(11, PAUSE);
  put(12, { ...G(0x80, 0x00), 0: 0x00, 1: 0x50, 2: 0 });  // the row after glides already: no pause
  put(14, { 8: 0x33, 5: 0x23, 6: 0x00, 7: 0xd0 });
  put(15, G(0x00, 0x00));                                 // a rest and then a glide: the glide
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed", spill: false }));
  const out = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff];
  const fx = (r) => [5, 10].map((o) => [out[r].getByteWide(o), out[r].getByteWide(o + 1) | (out[r].getByteWide(o + 2) << 8)]).filter(([op]) => op);
  const Z = [0x23, 0xd000], ops = (r) => fx(r).map(([op]) => op);
  assert.deepEqual(fx(1), [[0x10, Math.round(0x200 / 5)]], "as far as it went");
  assert.deepEqual(fx(2), [Z]);
  assert.deepEqual([ops(3), fx(4)], [[0x10], [Z]]);
  assert.deepEqual([ops(5), ops(6), ops(7)], [[0x10], [0x10], [0x10]]);
});

test("Shorten song keeps the setting that makes instrument numbers wait", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  const pat = song0.cues[song0.songMap().entries[0].cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 8; r++) put(r, []);
  put(0, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33, 5: 0x11, 6: 0x42, 7: 0x42 });                       // a vibrato in the kept row…
  put(1, { 8: 0x33, 5: 0x18, 6: 0x02, 7: 0x00, 10: 0x23, 11: 0x11, 12: 0xd1 });                 // …and one slot for two commands: the lane's
  put(4, { 2: 2, 8: 0x33 });
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed", spill: false }));
  const out = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff];
  const fx = (r) => [5, 10].map((o) => [out[r].getByteWide(o), out[r].getByteWide(o + 1) | (out[r].getByteWide(o + 2) << 8)]);
  assert.deepEqual(fx(0)[1], [0x23, 0xd111]);
  assert.equal(out[2].getByteWide(2), 2, "and the number under it");
});

test("Shorten song gives a late note's slide the ticks after the note, and none of the slide before it", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0]; // speed 3 → 6
  const pat = song0.cues[song0.songMap().entries[0].cue][3] & 0x7fff;
  const blank = emptyPatternBytes(true);
  const put = (r, bytes) => { for (let b = 0; b < 16; b++) song0.patterns[pat][r].setByteWide(b, bytes[b] ?? blank[b]); };
  for (let r = 0; r < 8; r++) put(r, []);
  put(0, { 8: 0x33, 5: 0x0f, 7: 0x02 });                                  // F $0200 on the note before…
  put(1, { 0: 0x00, 1: 0x50, 2: 1, 8: 0x33, 5: 0x0f, 7: 0x01 });          // …a note with F $0100: ticks 4 and 5
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide: true, tempo: "speed", spill: false }));
  const c = song.patterns[song.cues[song.songMap().entries[0].cue][3] & 0x7fff][0];
  const fx = [5, 10].map((o) => [c.getByteWide(o), c.getByteWide(o + 1) | c.getByteWide(o + 2) << 8]);
  assert.deepEqual(fx.find(([op]) => op === 0x0f), [0x0f, 0x100], "as it was: two ticks of $0100 after the note on tick 3");
  assert.ok(fx.some(([op, a]) => op === 0x1c && a === 0xd300), JSON.stringify(fx));
});

test("Shorten and Lengthen song point the rows' own jumps (B, C) at the music they led to (item 423)", () => {
  for (const [kind, n] of [["shorten", 2], ["lengthen", 2], ["lengthen", 3]]) {
    const doc = load("town.taud");
    doc.upgradeToWideCells();
    const song0 = doc.songs[0];
    const map0 = song0.songMap();
    const last = map0.entries[map0.entries.length - 1];
    // Route 203's loop, here: from the last cue's row 31, B to cue 1 on lane 1
    // and C to its row 32 on lane 2 — the two combine from any lanes.
    const cell = (cue, ch, r) => song0.patterns[song0.cues[cue][ch] & 0x7fff][r];
    // Patterns of their own on those lanes, or every cue playing them would jump.
    for (const ch of [1, 2]) {
      const p = song0.patterns.length;
      song0.patterns[p] = song0.patterns[song0.cues[last.cue][ch] & 0x7fff].map((x) => {
        const c = new TaudPlayData();
        for (let k = 0; k < 16; k++) c.setByteWide(k, x.getByteWide(k));
        return c;
      });
      song0.cues[last.cue][ch] = (song0.cues[last.cue][ch] & 0x8000) | p;
    }
    cell(last.cue, 1, 31).setByteWide(10, 0x0b); cell(last.cue, 1, 31).setByteWide(11, 1);
    cell(last.cue, 2, 31).setByteWide(10, 0x0c); cell(last.cue, 2, 31).setByteWide(11, 32);
    const rows0 = rowBytes(song0, true);
    const target = rows0[map0.entries[1].startRow + 32];
    const plan = kind === "shorten"
      ? planShortenSong(song0, n, { wide: true, tempo: "speed", spill: false })
      : planLengthenSong(song0, n, { wide: true });
    const song = applyPlan(doc, plan);
    let b = null, c = null;
    for (const e of song.songMap().entries) for (let r = 0; r < e.rowLimit; r++) for (let ch = 0; ch < MAX_VOICES; ch++) {
      const p = song.cues[e.cue][ch] & 0x7fff;
      const x = p === CUE_EMPTY ? null : song.patterns[p]?.[r];
      for (const o of [5, 10]) {
        if (x?.getByteWide(o) === 0x0b) b = x.getByteWide(o + 1) | (x.getByteWide(o + 2) << 8);
        if (x?.getByteWide(o) === 0x0c) c = x.getByteWide(o + 1) | (x.getByteWide(o + 2) << 8);
      }
    }
    assert.ok(b !== null, `${kind} ×${n}: the jump is still there`);
    const landed = rowBytes(song, true)[song.songMap().entries[b].startRow + (c ?? 0)];
    // Where it lands, every lane strikes what it struck.
    for (let ch = 0; ch < 14; ch++) {
      assert.deepEqual([...landed[ch].slice(0, 3)], [...target[ch].slice(0, 3)], `${kind} ×${n}: lane ${ch} where it lands`);
    }
  }
});

test("Shorten song with speed, then BPM scales A, T and the song's own pair (item 423)", () => {
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song0 = doc.songs[0];
  song0.tickRate = 3;
  song0.bpm = 800;
  const pat = song0.cues[song0.songMap().entries[0].cue][3] & 0x7fff;
  const c = song0.patterns[pat][0];
  c.setByteWide(5, 0x0a); c.setByteWide(6, 0x00); c.setByteWide(7, 0x04);   // A $0400
  c.setByteWide(10, 0x1d); c.setByteWide(11, 0x3f); c.setByteWide(12, 0xfe); // T $FE3F = 598 BPM
  const t0 = 0x118 + 0xff + 0x3f;
  const plan = planShortenSong(song0, 4, { wide: true, tempo: "bpm" });
  assert.equal(plan.tickRate, 3, "the speed stays");
  assert.equal(plan.bpm, 200, "the BPM comes down");
  const undo = new UndoStack(doc);
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate, undefined, plan.bpm));
  const s = doc.songs[0];
  assert.deepEqual([s.tickRate, s.bpm], [3, 200]);
  const out = s.patterns[s.cues[s.songMap().entries[0].cue][3] & 0x7fff][0];
  assert.deepEqual([out.getByteWide(5), out.getByteWide(7)], [0x0a, 4], "A $0400 × 4 × ¼");
  assert.deepEqual([out.getByteWide(10), out.getByteWide(11), out.getByteWide(12)],
    [0x1d, 0, Math.round(t0 / 4) - 25], "the T a quarter, a plain set");
  undo.undo();
  assert.deepEqual([doc.songs[0].tickRate, doc.songs[0].bpm], [3, 800], "undo gives both back");
  // speed × factor on the same song would have left 800 BPM and speed 12.
  const plain = planShortenSong(doc.songs[0], 4, { wide: true, tempo: "speed" });
  assert.deepEqual([plain.tickRate, plain.bpm], [12, undefined]);
  // …and where that is in range, the two modes are one plan.
  doc.songs[0].bpm = 125;
  for (const k of [10, 11, 12]) c.setByteWide(k, 0); // no T at 599 BPM either
  const a = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "speed" });
  const b = planShortenSong(doc.songs[0], 2, { wide: true, tempo: "bpm" });
  assert.equal(b.bpm, undefined);
  assert.equal(a.tickRate, b.tickRate);
  assert.equal(a.patterns.length, b.patterns.length);
  a.patterns.forEach((p, i) => p && p.forEach((cell, r) => {
    for (let k = 0; k < 16; k++) assert.equal(cell.getByteWide(k), b.patterns[i][r].getByteWide(k));
  }));
});

test("Shorten song scales a T whose low byte says nothing, too", () => {
  // `T $FA10` is 275 BPM, as `T $FA00` is: a plain set ignores its low byte.
  const doc = load("town.taud");
  doc.upgradeToWideCells();
  const song = doc.songs[0];
  song.tickRate = 3;
  song.bpm = 800;
  const cellOf = (patterns, cues) => patterns[cues[song.songMap().entries[0].cue][3] & 0x7fff][0];
  const c = cellOf(song.patterns, song.cues);
  c.setByteWide(10, 0x1d); c.setByteWide(11, 0x10); c.setByteWide(12, 0xfa);
  const plan = planShortenSong(song, 4, { wide: true, tempo: "bpm" });
  assert.equal(plan.bpm, 200);
  new UndoStack(doc).apply(remapPatternsOp(0, plan.patterns, plan.cues, null, null, plan.tickRate, undefined, plan.bpm));
  const out = cellOf(doc.songs[0].patterns, doc.songs[0].cues);
  assert.deepEqual([10, 11, 12].map((k) => out.getByteWide(k)), [0x1d, 0, Math.round(275 / 4) - 25]);
});

test("Shorten song keeps state written between the kept rows (item 390)", () => {
  // A converted song sets a lane volume and plays its first note on row 1:
  // dropping row 1 left the lane at full volume and silent until its next note.
  const doc = load("town.taud");
  const wide = doc.wideCells;
  const song0 = doc.songs[0];
  const pat = song0.cues[song0.songMap().entries[0].cue][0] & 0x7fff;
  const p = song0.patterns[pat];
  const blank = emptyPatternBytes(wide);
  for (const r of [0, 1]) for (let b = 0; b < 8; b++) p[r].setByte(b, blank[b]);
  p[1].setByte(0, 0x00); p[1].setByte(1, 0x50); p[1].setByte(2, 3); // C-4, instrument 3
  p[1].setByte(5, 0x16); p[1].setByte(6, 0x00); p[1].setByte(7, 0x20); // M $2000
  const song = applyPlan(doc, planShortenSong(song0, 2, { wide }));
  const outPat = song.cues[song.songMap().entries[0].cue][0] & 0x7fff;
  const c = song.patterns[outPat][0];
  assert.deepEqual([0, 1, 2, 5, 6, 7].map((b) => c.getByte(b)), [0x00, 0x50, 3, 0x16, 0x00, 0x20]);
});

test("Lengthen and Shorten song keep a jump pointing at the same music", () => {
  const doc = load("town.taud");
  const song0 = doc.songs[0];
  const map = song0.songMap();
  // A JMP to cue 1 ($F001) on cue 3's end, in instruction word 1 — the sign
  // bits of lanes 16…31.
  const last = map.entries[3].cue;
  for (let b = 0; b < 16; b++) {
    const bit = (0xf001 >> b) & 1;
    song0.cues[last][16 + b] = (song0.cues[last][16 + b] & 0x7fff) | (bit << 15);
  }
  const target = map.entries[1].startRow;
  const lin = linear(song0);
  const len = applyPlan(doc, planLengthenSong(song0, 2, {}));
  const jl = len.songMap().entries.map((e) => cueInfo(len.cues[e.cue]).flow).find(Boolean);
  assert.equal(jl.type, INST_JUMP);
  assert.equal(linear(len)[len.songMap().entries[jl.arg].startRow], lin[target]);
  const sh = applyPlan(doc, planShortenSong(len, 2, {}));
  const js = sh.songMap().entries.map((e) => cueInfo(sh.cues[e.cue]).flow).find(Boolean);
  assert.equal(js.arg, 1, "back on cue 1, where it began");
});
