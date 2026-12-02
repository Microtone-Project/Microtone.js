// Programs of a Taud Sound Archive as ONE instrument bank (TAUD_SOUND_ARCHIVE.md
// §9, §9.1): each program becomes the bank it describes (core/format/tsar.js
// programBank) and is imported into a bank of its own by the same planImport
// every bank import uses — so a sample several programs play lands once (the
// import dedupes by content), the programs' own instruments take the
// note-addressable slots $01, $02, … in the order given, and what they are
// built from goes to the auxiliary bin. Instruments → New… imports that bank
// into the project as one undo step; a MIDI conversion through an archive
// lays its song over it (document.js combineTpif).

import { Document } from "./document.js";
import { planImport, applyPlan } from "./bankmerge.js";
import { programBank, bankParsed } from "../../core/format/tsar.js";
import { SAMPLEINST_SIZE } from "../../core/format/taud-const.js";

/**
 * @param arc       an open archive (openTsar)
 * @param programs  program numbers, in the order their instruments take slots
 * @param opts.bpm  the destination's tempo, for the fades (§7.4)
 * @param opts.fold play multi-channel samples as mono (§9.3)
 * @param opts.onProgress  (fraction) => void
 * @returns {Promise<{doc: Document, roots: number[]}>} the bank, and the slot
 *          each program's instrument landed in
 */
export async function tsarBank(arc, programs, { bpm = null, fold = false, onProgress = null } = {}) {
  const bank = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const roots = [];
  for (const [k, i] of programs.entries()) {
    onProgress?.(k / programs.length);
    const src = new Document(await programBank(arc, i, { bpm, fold }));
    const plan = planImport(bank, src, [1]);
    if (plan.error) throw new Error(`${arc.programs[i].name}: ${plan.error}`);
    applyPlan(bank, plan);
    roots.push(plan.slotMap.get(1));
  }
  bank._rebuildInstRegion();
  onProgress?.(1);
  return { doc: bank, roots };
}

/** The pool bytes `programs` need at most, imported alone each (§9.2): the
 *  sum of the index's pool sizes — a shared sample is counted once per
 *  program, so the real cost can only be lower. */
export function tsarPoolNeed(arc, programs) {
  return programs.reduce((n, i) => n + (arc.programs[i]?.poolSize ?? 0), 0);
}
