// Programs of a Taud Sound Archive as ONE instrument bank (TAUD_SOUND_ARCHIVE.md
// §9, §9.1): each program becomes the bank it describes (core/format/tsar.js
// programBank) and is imported into a bank of its own by the same planImport
// every bank import uses — so a sample several programs play lands once (the
// import dedupes by content), the programs' own instruments take the
// note-addressable slots $01, $02, … in the order given, and what they are
// built from goes to the auxiliary bin. Instruments → New… imports that bank
// into the project as one undo step; a MIDI conversion through an archive
// lays its song over it (document.js combineTpif). With `trim`, each program
// first loses the Ixmp patches that song never strikes — Housekeeping's patch
// cleanup, run on the program alone with the song's triggers for its slot —
// so a song of many programs fits the pool.

import { Document } from "./document.js";
import { planImport, applyPlan } from "./bankmerge.js";
import { programBank, bankParsed, programAt } from "../../core/format/tsar.js";
import { SAMPLEINST_SIZE } from "../../core/format/taud-const.js";
import { collectCellDemands, copyDemand, planIxmpCleanup } from "./cleanup.js";
import { cleanupBankOp } from "./ops.js";

/**
 * @param arc       an open archive (openTsar)
 * @param programs  program numbers, in the order their instruments take slots
 * @param opts.bpm  the destination's tempo, for the fades (§7.4)
 * @param opts.fold play multi-channel samples as mono (§9.3)
 * @param opts.onProgress  (fraction) => void
 * @param opts.trim a Document whose song plays program k on slot k + 1 (the
 *          tpif over an empty bank): keep only the patches it can strike
 * @returns {Promise<{doc: Document, roots: number[]}>} the bank, and the slot
 *          each program's instrument landed in. A pool that cannot take a
 *          program throws an Error with `pool: true`.
 */
export async function tsarBank(arc, programs, { bpm = null, fold = false, onProgress = null, trim = null } = {}) {
  const bank = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const roots = [];
  const demands = trim ? collectCellDemands(trim) : null;
  for (const [k, i] of programs.entries()) {
    onProgress?.(k / programs.length);
    const src = new Document(await programBank(arc, i, { bpm, fold }));
    if (demands) {
      const d = demands.get(k + 1);
      const cut = planIxmpCleanup(src, { demands: new Map(d ? [[1, copyDemand(d)]] : []) });
      if (!cut.noop) cleanupBankOp(cut).apply(src);
    }
    const plan = planImport(bank, src, [1]);
    if (plan.error) {
      throw Object.assign(new Error(`${arc.programs[i].name}: ${plan.error}`),
        { pool: plan.error.startsWith("Sample pool full") });
    }
    applyPlan(bank, plan);
    roots.push(plan.slotMap.get(1));
  }
  bank._rebuildInstRegion();
  onProgress?.(1);
  return { doc: bank, roots };
}

/** [[bank, program], …] (MIDI addresses, as sf2bank.py takes them) → the
 *  archive's program numbers, in the same order, each found as sf2bank finds
 *  a preset (midi2taud resolve_preset): the address, then bank 0 (bank 128:
 *  kit 0), then the lowest bank with that program; none of them throws. */
export function tsarSelection(arc, selection) {
  const byBank = [...arc.programs].sort((a, b) => a.bank - b.bank || a.program - b.program);
  return selection.map(([bank, program]) => {
    const tries = bank === 128 ? [[128, program], [128, 0]] : [[bank, program], [0, program]];
    let p = null;
    for (const [b, n] of tries) if ((p = programAt(arc, b, n))) break;
    p ??= byBank.find((q) => q.program === program);
    if (!p) throw new Error(`${arc.info?.INAM ?? "the archive"} has no preset ${bank}:${program}`);
    return p.index;
  });
}

/** The pool bytes `programs` need at most, imported alone each (§9.2): the
 *  sum of the index's pool sizes — a shared sample is counted once per
 *  program, so the real cost can only be lower. */
export function tsarPoolNeed(arc, programs) {
  return programs.reduce((n, i) => n + (arc.programs[i]?.poolSize ?? 0), 0);
}
