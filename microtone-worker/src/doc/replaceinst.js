// Replace an instrument with another bank's (Instruments → New…'s Replace):
// the instrument in slot N goes — its record, patches, name, the sub-
// instruments and samples only it used, as a delete takes them — and the new
// one lands in N, so every note that played the old instrument plays the new.
// Metainstruments layering N, and a formant instrument singing through it, keep
// pointing at N. The old instrument's mixing chain stays on N unless the new one
// brings its own. One undo step.
//
// What comes in should be only what the song can reach: the caller trims the
// incoming program to `slotDemand(doc, N)` BEFORE it is built (tsarbank.js
// `demands`: the archive's program loses the patches nothing strikes before a
// single sample is read), and the fit is given the room the old instrument
// leaves (`replaceBudget`).

import { planImport, poolFreeBytes } from "./bankmerge.js";
import { planDeleteInstrument, classifySetChildren, uniqueSampleSpansForSet, planIxmpCleanup, copyDemand }
  from "./cleanup.js";
import { compositeOp, deleteInstrumentOp, importBankOp, cleanupBankOp } from "./ops.js";

/** The slots a replacement of `slot` deletes: it and the sub-instruments only
 *  it uses ($100+; the delete's cascade). */
function goingSlots(doc, slot) {
  return [slot, ...classifySetChildren(doc, [slot]).autoChildren];
}

/** The pool bytes an import replacing `slot` may take: what is free now, plus
 *  the samples only the instruments going play. */
export function replaceBudget(doc, slot) {
  return poolFreeBytes(doc, uniqueSampleSpansForSet(doc, goingSlots(doc, slot & 0x3ff)));
}

/** Trim a BUILT bank (`src`, a Document: an .sf2 preset through sf2bank) to
 *  the triggers `demand` asks of its instrument `root` — the archive path trims
 *  before it builds (tsarbank.js); this one can only trim after. */
export function trimBankTo(src, root, demand) {
  if (!demand) return;
  const cut = planIxmpCleanup(src, { demands: new Map([[root, copyDemand(demand)]]) });
  if (!cut.noop) cleanupBankOp(cut).apply(src);
}

/**
 * Plan replacing instrument `slot` ($01–$FF) of `doc` with instrument `root`
 * of the bank `src` (and whatever `root` is built from). Returns {error} or
 * {del, imp, slot}: the delete's plan and the import's, the import planned
 * against the document as the delete leaves it (the delete is applied and
 * taken back to plan it: nothing of it shows).
 */
export function planReplaceInstrument(doc, slot, src, root) {
  slot &= 0x3ff;
  if (slot < 1 || slot > 0xff) return { error: "Only an instrument in $01–$FF can be replaced." };
  if (!doc.usedInstrumentSlots().includes(slot)) return { error: "That instrument slot is empty." };
  const imixId = doc.instruments[slot]?.imixId ?? 0;
  const del = planDeleteInstrument(doc, slot, { freeSamples: true, keepReferences: true });
  if (del.error) return del;
  const dirty = doc.dirty;
  const undoDel = deleteInstrumentOp(del).apply(doc);
  let imp;
  try {
    imp = planImport(doc, src, [root], { at: new Map([[root, slot]]) });
  } finally {
    undoDel.apply(doc);
    doc.dirty = dirty;
  }
  if (imp.error) return imp;
  // The person's mixing chain on that instrument stays with what replaces it,
  // when that brings none (byte 255, §9.15; the block lives on until a save
  // finds no record naming it — this one does again).
  const top = imp.insts.find((it) => it.destSlot === slot);
  if (top && top.record[255] === 0 && imixId !== 0) top.record[255] = imixId;
  return { del, imp, slot };
}

/** The replacement as one undo step. */
export function replaceInstrumentOp(plan, gestureId = null) {
  return compositeOp([deleteInstrumentOp(plan.del), importBankOp(plan.imp)], gestureId);
}
