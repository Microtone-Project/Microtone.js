// Find and Find & Change on the CUE SHEET (item 386): the Cues view's own
// Ctrl+F and its editor operation, over the two kinds of thing a cue holds —
// a pattern number per lane, and two instruction words (Cmd1, Cmd2: LEN,
// HALT, BAK, FWD, JMP).
//
// Pure: a query in, matches or cue-word writes out. The view puts the cursor
// on a match and hands the writes to setCuesOp, one undo step. A match is
// {cue, col} in the Cues view's own coordinates: col 0/1 the Cmd words, 2+ a
// lane (2 + lane), ordered cue by cue, left to right — the order Next walks.
//
// A query:
//   { field: "pattern", op: "eq" | "range" | "empty" | "filled", a, b }
//   { field: "command", kind: "any" | "len" | "halt" | "bak" | "fwd" | "jmp" }
// with `a`/`b` pattern numbers (parsePatternNumber). A scope narrows it:
//   { cue0, cue1, lane0, lane1 } — inclusive, any of them left out = all.
// Find & Change changes PATTERN numbers only (an instruction is set with the
// command editor, which already fills a block): set them to a number, move
// them by an offset, or clear them; a lane's instruction bit is kept.

import { CUE_EMPTY } from "../../core/format/taud-const.js";
import { cueInstructionWords } from "../../core/format/taud-parse.js";
import {
  decodeInstWord, INST_NOP, INST_GOBACK, INST_SKIP, INST_JUMP, INST_PATLEN, INST_HALTAT, INST_HALT,
} from "../../core/engine/state.js";

/** The highest pattern number a cue can name ($7FFF is "no pattern"). */
export const CUE_PATTERN_MAX = 0x7ffe;

export const CUE_FIND_FIELDS = ["pattern", "command"];
export const CUE_PATTERN_OPS = ["eq", "range", "empty", "filled"];
export const CUE_COMMAND_KINDS = ["any", "len", "halt", "bak", "fwd", "jmp"];
export const CUE_CHANGE_OPS = ["set", "add", "clear"];

const KIND_TYPES = {
  any: null,
  len: [INST_PATLEN],
  halt: [INST_HALT, INST_HALTAT],
  bak: [INST_GOBACK],
  fwd: [INST_SKIP],
  jmp: [INST_JUMP],
};

/** How many pattern numbers an operator takes. */
export function cueOpArgs(op) {
  return op === "eq" ? 1 : op === "range" ? 2 : 0;
}

/**
 * A pattern number as the grid writes it: hex, with or without `$`
 * (`12`, `$0012`), or decimal after `#` (`#18`). Null for anything else or
 * anything past $7FFE. `signed` lets a `-` through (an offset).
 */
export function parsePatternNumber(text, signed = false) {
  let s = String(text ?? "").trim();
  if (s === "") return null;
  let neg = false;
  // (− the minus sign as well as the hyphen: the hints write it)
  if (signed && (s[0] === "-" || s[0] === "−" || s[0] === "+")) { neg = s[0] !== "+"; s = s.slice(1).trim(); }
  let v;
  if (s[0] === "#") {
    if (!/^#\d+$/.test(s)) return null;
    v = parseInt(s.slice(1), 10);
  } else {
    if (s[0] === "$") s = s.slice(1);
    if (!/^[0-9a-f]+$/i.test(s)) return null;
    v = parseInt(s, 16);
  }
  if (!(v <= CUE_PATTERN_MAX)) return null;
  return neg ? -v : v;
}

/**
 * The query compiled: {test(word) for a lane slot} or {kinds} for the
 * command words, or null while it is not a query yet (an operand missing or
 * unreadable).
 */
export function compileCueQuery(q) {
  if (!q) return null;
  if (q.field === "command") {
    if (!(q.kind in KIND_TYPES)) return null;
    return { field: "command", types: KIND_TYPES[q.kind] };
  }
  if (q.field !== "pattern") return null;
  switch (q.op) {
    case "empty": return { field: "pattern", test: (p) => p === CUE_EMPTY };
    case "filled": return { field: "pattern", test: (p) => p !== CUE_EMPTY };
    case "eq": {
      const a = parsePatternNumber(q.a);
      return a === null ? null : { field: "pattern", test: (p) => p === a };
    }
    case "range": {
      const a = parsePatternNumber(q.a), b = parsePatternNumber(q.b);
      if (a === null || b === null) return null;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      return { field: "pattern", test: (p) => p !== CUE_EMPTY && p >= lo && p <= hi };
    }
  }
  return null;
}

function bounds(song, chans, scope = {}) {
  const lastCue = song.cues.length - 1;
  const clamp = (v, lo, hi, d) => (Number.isInteger(v) ? Math.min(Math.max(v, lo), hi) : d);
  const cue0 = clamp(scope.cue0, 0, lastCue, 0), cue1 = clamp(scope.cue1, 0, lastCue, lastCue);
  const lane0 = clamp(scope.lane0, 0, chans - 1, 0), lane1 = clamp(scope.lane1, 0, chans - 1, chans - 1);
  return { cue0: Math.min(cue0, cue1), cue1: Math.max(cue0, cue1), lane0: Math.min(lane0, lane1), lane1: Math.max(lane0, lane1) };
}

/** Every match of `q` in `song` (`chans` lanes), within `scope`, in order. */
export function cueMatches(song, chans, q, scope = {}) {
  const c = compileCueQuery(q);
  if (!c || !song || song.cues.length === 0) return [];
  const b = bounds(song, chans, scope);
  const out = [];
  for (let cue = b.cue0; cue <= b.cue1; cue++) {
    const words = song.cues[cue];
    if (!words) continue;
    if (c.field === "command") {
      const iw = cueInstructionWords(words);
      for (let slot = 0; slot < 2; slot++) {
        const type = decodeInstWord(iw[slot]).type;
        if (type === INST_NOP) continue;
        if (c.types === null || c.types.includes(type)) out.push({ cue, col: slot });
      }
      continue;
    }
    for (let ch = b.lane0; ch <= b.lane1; ch++) {
      if (c.test(words[ch] & 0x7fff)) out.push({ cue, col: ch + 2 });
    }
  }
  return out;
}

/** Order a match against the Cues cursor (cue, col). */
export function cueCursorCmp(cue, col) {
  return (m) => (m.cue - cue) || (m.col - col);
}

/**
 * Find & Change: the writes (for setCuesOp) that apply `action` to every
 * pattern slot `q` finds in `scope` — `{op: "set", value}`, `{op: "add",
 * value}` (signed) or `{op: "clear"}`. A slot the change would take past
 * $0000…$7FFE is left alone and counted in `skipped`; a slot already holding
 * the result is not written. Returns {writes, found, skipped}.
 */
export function planCueChange(song, chans, q, scope, action) {
  const c = compileCueQuery(q);
  if (!c || c.field !== "pattern") return { writes: [], found: 0, skipped: 0 };
  const matches = cueMatches(song, chans, q, scope);
  const writes = [];
  let skipped = 0;
  for (const m of matches) {
    const ch = m.col - 2;
    const word = song.cues[m.cue][ch];
    const pat = word & 0x7fff;
    let next;
    if (action.op === "clear") next = CUE_EMPTY;
    else if (action.op === "set") next = action.value;
    else if (action.op === "add") next = pat === CUE_EMPTY ? null : pat + action.value;
    else next = null;
    if (next === null || !(next >= 0 && (next <= CUE_PATTERN_MAX || next === CUE_EMPTY))) { skipped++; continue; }
    if (next === pat) continue;
    writes.push({ cue: m.cue, ch, value: (word & 0x8000) | next });
  }
  return { writes, found: matches.length, skipped };
}
