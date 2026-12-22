// A cell's two effect slots as text, "! $3040 | D $0400", for tests.

import { EffectOp } from "../../core/engine/tables.js";

const symbol = (c) => (/[0-9A-Z]/.test(c) ? parseInt(c, 36) : c.charCodeAt(0) + 0x80);
const letter = (op) => (op < 36 ? op.toString(36).toUpperCase() : String.fromCharCode(op - 0x80));

/** "" is an empty slot; "| D $0400" a command in the second alone. */
export function parseEffect(text, note = 0) {
  const [a, b] = text.split("|").map((s) => s.trim());
  const slot = (s) => (s ? [symbol(s[0]), parseInt(s.slice(s.indexOf("$", 1) + 1), 16)] : [EffectOp.OP_NONE, 0]);
  const [effect, effectArg] = slot(a), [effect2, effectArg2] = slot(b);
  return { note, effect, effectArg, effect2, effectArg2 };
}

export function showCell({ effect, effectArg, effect2, effectArg2 }) {
  const one = (op, arg) => (op === 0 && arg === 0 ? "" : `${letter(op)} $${arg.toString(16).toUpperCase().padStart(4, "0")}`);
  const a = one(effect, effectArg), b = one(effect2, effectArg2);
  return b ? `${a} | ${b}` : a;
}
