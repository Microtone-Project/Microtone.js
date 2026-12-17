// The harmonic filter's RECIPE (item 411): how the Mixing tab writes the gains
// of an IMix `harm` piece (TAUD_FILE_FORMAT.md §9.15). A recipe is two
// expressions of the Taud Motif Language in `n`, the harmonic's number — WHICH
// harmonics are filtered (true or false) and by how many decibels (a number,
// `-inf` to remove) — evaluated for n = 1…count into the gains the engine
// plays. The file keeps the gains AND the recipe's text (three lines: the two
// expressions and the count), so the tab shows them again as they were
// written; a player reads only the gains. Gains drawn by hand have no recipe
// (the empty text).
//
// The expressions run in Motif's interpreter, so they are as sandboxed as a
// TML program: nothing but the TML 2 builtins and the few below, on a step
// budget. They are pure, so the same recipe always makes the same gains.

import { Parser } from "../motif/parser.js";
import { Interp, Scope } from "../motif/interp.js";
import { MotifError } from "../motif/lexer.js";
import { stdlib2 } from "../motif/stdlib.js";
import { Builtin, truthy, asNumber, typeName } from "../motif/values.js";
import { IMX_HARM_MAX, harmGain } from "../../core/engine/imix.js";

/** The harmonics a new filter offers and its "up to" when it has none. */
export const HARM_DEFAULT_COUNT = 32;

/** WHICH presets: [id, expression]. The ids name the menu's words (i18n). */
export const HARM_WHICH_PRESETS = Object.freeze([
  ["all", "true"],
  ["odd", "n % 2 == 1"],
  ["even", "n % 2 == 0"],
  ["third", "n % 3 == 0"],
  ["prime", "prime(n)"],
  ["power2", "power_of_two(n)"],
  ["overtones", "n > 1"],
]);

/** LEVEL presets: [id, expression]. */
export const HARM_LEVEL_PRESETS = Object.freeze([
  ["remove", "-inf"],
  ["cut6", "-6"],
  ["cut12", "-12"],
  ["cut24", "-24"],
  ["slope6", "-6 * log2(n)"],
  ["boost6", "6"],
]);

const STEP_BUDGET = 200000;

const isPrime = (n) => {
  if (!Number.isInteger(n) || n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
};

/** What an expression sees besides TML 2's builtins. */
function harmBuiltins() {
  const out = new Map(stdlib2({ seed: () => 0, log: () => {} }));
  out.set("inf", Infinity);
  out.set("prime", new Builtin("prime", "n", (_, n) => isPrime(asNumber(n, "prime()'s number"))));
  out.set("power_of_two", new Builtin("power_of_two", "n", (_, n) => {
    const x = asNumber(n, "power_of_two()'s number");
    return Number.isInteger(x) && x > 0 && (x & (x - 1)) === 0;
  }));
  return out;
}

/** One expression, parsed (a MotifError when it is not one expression). */
export function parseHarmExpression(text) {
  const src = String(text ?? "").trim();
  if (src === "") throw new MotifError("write an expression in n", { line: 1, col: 1 });
  const p = new Parser(src);
  p.version = 2;
  p.skipNl();
  const ast = p.expression();
  p.skipNl();
  const t = p.peek();
  if (t.t !== "eof") throw new MotifError("one expression only: the rest is not part of it", t.pos);
  return ast;
}

/** A recipe's text → {which, level, count}, or null for none (drawn gains). */
export function splitRecipe(recipe) {
  const text = String(recipe ?? "");
  if (text.trim() === "") return null;
  const [which = "", level = "-inf", count = ""] = text.split("\n");
  const k = Math.round(+count);
  return { which, level, count: k >= 1 && k <= IMX_HARM_MAX ? k : HARM_DEFAULT_COUNT };
}

/** The two expressions and the count → a recipe's text (a line each). */
export function joinRecipe(which, level, count) {
  const one = (s) => String(s).replace(/\s*\n\s*/g, " ").trim();
  return `${one(which)}\n${one(level)}\n${Math.max(1, Math.min(IMX_HARM_MAX, Math.round(+count) || HARM_DEFAULT_COUNT))}`;
}

/**
 * Evaluate a recipe for harmonics 1…count. Returns {gains} — dB, −∞ to
 * remove, 0 for a harmonic left alone — or {error, which: true|false} naming
 * the expression at fault (`which` true: the first).
 */
export function evaluateRecipe(which, level, count) {
  const k = Math.max(0, Math.min(IMX_HARM_MAX, Math.round(+count) || 0));
  let whichAst, levelAst;
  try { whichAst = parseHarmExpression(which); } catch (err) { return failure(err, true); }
  try { levelAst = parseHarmExpression(level); } catch (err) { return failure(err, false); }
  const interp = new Interp({ builtins: harmBuiltins(), steps: STEP_BUDGET });
  interp.v2 = true;
  const gains = [];
  for (let n = 1; n <= k; n++) {
    const scope = new Scope(interp.global);
    scope.vars.set("n", n);
    let on, db;
    try { on = truthy(interp.eval(whichAst, scope)); } catch (err) { return failure(interp.wrap(err, whichAst.pos), true, n); }
    if (!on) { gains.push(0); continue; }
    try { db = interp.eval(levelAst, scope); } catch (err) { return failure(interp.wrap(err, levelAst.pos), false, n); }
    if (typeof db !== "number" || Number.isNaN(db)) {
      return { error: `the level is ${typeName(db)}, not a number of decibels`, which: false, n };
    }
    gains.push(db === -Infinity ? -Infinity : harmGain(db));
  }
  // Trailing harmonics left alone need no room in the file.
  while (gains.length > 0 && gains[gains.length - 1] === 0) gains.pop();
  return { gains };
}

function failure(err, which, n = 0) {
  if (!(err instanceof MotifError)) throw err;
  return { error: err.message, which, n };
}

/** Which preset an expression is, or null (written by hand). */
export function presetOf(list, expr) {
  const norm = (s) => String(s).replace(/\s+/g, " ").trim();
  const hit = list.find(([, e]) => norm(e) === norm(expr));
  return hit ? hit[0] : null;
}

/** How many of the gains the voice filters (not 0 dB): the cost per note. */
export function harmFilterCount(gains) {
  let c = 0;
  for (const g of gains ?? []) if (g !== 0) c++;
  return c;
}
