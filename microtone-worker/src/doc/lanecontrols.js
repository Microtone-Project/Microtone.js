// What a cell's effect columns set of its lane's controllers (engine spec
// §5.11; core/engine/c/src/control.c te_ctl_row, whose reading of a row this
// is), and how the sustain pedal is written into a cell that may already set
// some of them.

import { EffectOp, EXT_CAPABLE_OPS, LANE_CONTROL_FIELDS } from "../../core/engine/tables.js";

const { OP_NONE, OP_COLON, OP_BANG, OP_AT, OP_HASH, OP_DOLLAR, OP_PERCENT } = EffectOp;
const LEAVE = 0xff; // a byte that leaves its controller as it is
const isWheel = (op) => op === OP_BANG || op === OP_AT;
const isControl = (op) => op === OP_HASH || op === OP_DOLLAR || op === OP_PERCENT || isWheel(op);

/** The controllers a cell sets → {modulation, breath, aftertouch, foot,
 *  sustain}, only those it does set. The second slot is read after the first,
 *  so its value stands; a byte above $7F sets nothing; `:` beside ! or @ sets
 *  the foot and the sustain pedal. */
export function laneControls(cell) {
  const out = {};
  const slots = [[cell.effect, cell.effectArg], [cell.effect2 ?? 0, cell.effectArg2 ?? 0]];
  const put = (names, arg) => {
    if (arg >> 8 <= 0x7f) out[names[0]] = arg >> 8;
    if ((arg & 0xff) <= 0x7f) out[names[1]] = arg & 0xff;
  };
  slots.forEach(([op, arg], i) => {
    if (!isControl(op)) return;
    put(LANE_CONTROL_FIELDS[op], arg);
    const [op2, arg2] = slots[1 - i];
    if (isWheel(op) && op2 === OP_COLON) put(["foot", "sustain"], arg2);
  });
  return out;
}

const same = (a, b) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/**
 * The fields that make a cell set the sustain pedal to `value` ($00…$7F), or
 * null when it does already. The first of these that keeps every other
 * controller the cell sets, and every other command:
 *
 *   1. the sustain byte the cell has: `#`'s, or that of the `:` beside a ! or @
 *      (not on an interrupt's row, where `:` is the interrupt's argument too);
 *   2. `#` in place of a command that loses nothing by it: `! $30FF` → `# $307F`;
 *   3. `# $FFss` in a free slot, or over a `:` that extends nothing;
 *   4. two controller commands said again as `#` and `$` or `%`:
 *      `! $3040` `$ $FF20` → `# $30ss` `$ $4020`.
 *
 * Where nothing fits, `#` takes the place of a ! or an @, keeping the wheel,
 * else of the first slot. The second slot is written only where it is shown.
 */
export function sustainFields(cell, value, slot2Shown) {
  const now = laneControls(cell);
  if (now.sustain === value) return null;
  const slots = [[cell.effect, cell.effectArg], [cell.effect2 ?? 0, cell.effectArg2 ?? 0]];
  const shown = slot2Shown ? [0, 1] : [0];
  const interrupt = cell.note >= 0x10 && cell.note < 0x20;
  const at = (i, effect, arg) => (i === 0 ? { effect, effectArg: arg } : { effect2: effect, effectArg2: arg });
  const hash = (i, keep) => at(i, OP_HASH, (keep & 0xff00) | value);

  const tries = [];
  for (const i of [...shown].reverse()) {
    const [op, arg] = slots[i];
    if (op === OP_HASH) tries.push(hash(i, arg));
    else if (op === OP_COLON && isWheel(slots[1 - i][0]) && !interrupt) tries.push(at(i, OP_COLON, (arg & 0xff00) | value));
  }
  for (const i of shown) if (isControl(slots[i][0])) tries.push(hash(i, isWheel(slots[i][0]) ? slots[i][1] : LEAVE << 8));
  for (const i of shown) if (slots[i][0] === OP_NONE && slots[i][1] === 0) tries.push(hash(i, LEAVE << 8));
  for (const i of shown) {
    if (slots[i][0] === OP_COLON && !EXT_CAPABLE_OPS.has(slots[1 - i][0]) && !interrupt) tries.push(hash(i, LEAVE << 8));
  }
  if (slot2Shown && slots.every(([op]) => isControl(op))) {
    const byte = (name) => now[name] ?? LEAVE;
    for (const [op, first] of [[OP_DOLLAR, "aftertouch"], [OP_PERCENT, "breath"]]) {
      tries.push({ ...hash(0, byte("modulation") << 8), ...at(1, op, (byte(first) << 8) | byte("foot")) });
    }
  }
  const want = { ...now, sustain: value };
  const kept = tries.find((fields) => same(laneControls({ ...plain(cell), ...fields }), want));
  if (kept) return kept;
  const wheel = shown.find((i) => isWheel(slots[i][0]));
  return wheel === undefined ? hash(0, LEAVE << 8) : hash(wheel, slots[wheel][1]);
}

/** A cell's effect fields as a plain object (a cell's own may be getters). */
const plain = (cell) => ({
  effect: cell.effect, effectArg: cell.effectArg, effect2: cell.effect2 ?? 0, effectArg2: cell.effectArg2 ?? 0,
});
