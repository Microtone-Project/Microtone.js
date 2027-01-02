// A key typed into a pattern cell, as the app hears it: the shortcuts first
// (src/ui/shortcuts.js), then the cell (edit.js interpretEditKey) — what
// keyboard.js does, without a view around it.
import { interpretEditKey, SUB_NOTE } from "../../src/ui/edit.js";
import { DEFAULT_KEYMAP } from "../../src/ui/keymap.js";
import { typesFirst } from "../../src/ui/shortcuts.js";
import { DEFAULT_SHORTCUTS } from "../../src/ui/shortcutstore.js";

/** The edit action of key `ev` in column `sub`, by `shortcuts` (Microtone's own). */
export function typeKey(ev, sub, nib, cell, ctx, shortcuts = DEFAULT_SHORTCUTS) {
  const column = sub === SUB_NOTE && !ctx.rawHex ? "note" : "value";
  const where = { column, piano: true, keymap: ctx.keymap ?? DEFAULT_KEYMAP };
  const hit = shortcuts.match(ev).find((h) => (h.cmd.scope === "cell" || (h.cmd.scope === "note" && column === "note")) &&
    !typesFirst(h, ev, where));
  const done = hit && interpretEditKey({ command: hit.cmd.id }, sub, nib, cell, ctx);
  return done || interpretEditKey(ev, sub, nib, cell, ctx);
}
