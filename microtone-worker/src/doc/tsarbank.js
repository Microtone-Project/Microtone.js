// Programs of a Taud Sound Archive as ONE instrument bank (TAUD_SOUND_ARCHIVE.md
// §9, §9.1): the programs are fitted together — every sample to 65535 frames,
// then all of them into the pool they are going to (core/format/tsar.js
// programBanks, samplefit.js: a .sf2 conversion's rules) — each becomes the
// bank it describes, and is imported into a bank of its own by the same
// planImport every bank import uses — so a sample several programs play lands
// once (the import dedupes by content), the programs' own instruments take the
// note-addressable slots $01, $02, … in the order given, and what they are
// built from goes to the auxiliary bin. Instruments → New… imports that bank
// into the project as one undo step; a MIDI conversion through an archive
// lays its song over it (document.js combineTpif). With `trim`, each program
// first loses the Ixmp patches that song never strikes — Housekeeping's patch
// cleanup, run on the program alone with the song's triggers for its slot —
// before anything is fitted, so the fit shrinks no sample the song does not
// need room for. Each program's attenuation is then folded into the knobs a
// person turns — Global Volume, or a layer's Mix Volume — its players brought
// to unity (levelfold.js) — except for Motif, whose songs keep their bytes.

import { Document } from "./document.js";
import { planImport, applyPlan } from "./bankmerge.js";
import { programBank, programBanks, bankParsed, programAt, looseBank } from "../../core/format/tsar.js";
import { SAMPLEINST_SIZE, POOL_MAX } from "../../core/format/taud-const.js";
import { collectCellDemands, copyDemand, planIxmpCleanup } from "./cleanup.js";
import { cleanupBankOp } from "./ops.js";
import { foldLevels } from "./levelfold.js";
import { controllerProgram } from "./tsarcontrol.js";

/**
 * @param arc       an open archive (openTsar)
 * @param programs  program numbers, in the order their instruments take slots
 * @param opts.bpm  the destination's tempo, for the fades (§7.4)
 * @param opts.fold play multi-channel samples as mono (§9.3)
 * @param opts.onProgress  (fraction) => void
 * @param opts.trim a Document whose song plays program k on slot k + 1 (the
 *          tpif over an empty bank): keep only the patches it can strike
 * @param opts.demands in place of `trim`: per program, in the order given, the
 *          triggers it must answer (cleanup.js slotDemand: what a project
 *          plays on the instrument the program replaces), or null to keep
 *          the program whole
 * @param opts.budget the pool bytes the programs may take together (§9.4):
 *          the free space of the project they go to; a whole pool by default
 * @param opts.keepLevels leave the attenuation where the archive has it
 *          (Motif: a program builds the bytes it always did) rather than
 *          folding it into Global Volume / Mix Volume (levelfold.js)
 * @param opts.controllers take the archive's controllers in (tsarcontrol.js,
 *          item 422): the sounds a pedal or the wheel brings in become layers,
 *          and what the wheel, the breath, aftertouch and the pedals move,
 *          routes (`IMod`). Without it a program is what it is with every
 *          controller at rest. A version 1 archive has none to take.
 * @param opts.onShrunk (ratio) => void: they did not fit the budget, and every
 *          sample was resampled by `ratio` (a version 2 archive)
 * @returns {Promise<{doc: Document, roots: number[]}>} the bank, and the slot
 *          each program's instrument landed in. A pool that cannot take a
 *          program throws an Error with `pool: true` (a version 1 archive,
 *          whose programs are imported as they are, or a budget too small
 *          for the programs' own instruments).
 */
export async function tsarBank(arc, programs, { bpm = null, fold = false, onProgress = null, trim = null, demands = null,
                                                budget = POOL_MAX, keepLevels = false, controllers = false, onShrunk = null } = {}) {
  const bank = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const roots = [];
  const levels = keepLevels ? (b) => b : foldLevels;
  const song = trim ? collectCellDemands(trim) : null;
  // program k's triggers, as its own slot 1's; null = keep it whole
  const demandOf = (k) => {
    const d = song ? song.get(k + 1) : demands?.[k];
    if (!song && !d) return null;
    return new Map(d ? [[1, copyDemand(d)]] : []);
  };
  const trims = song !== null || (demands ?? []).some(Boolean);
  let sources;
  if (arc.version === 1) {
    // already fitted: each as it is, then trimmed as a bank
    sources = [];
    for (const [k, i] of programs.entries()) {
      onProgress?.(0.5 * k / programs.length);
      const src = new Document(levels(await programBank(arc, i, { bpm, fold })));
      const d = demandOf(k);
      if (d) {
        const cut = planIxmpCleanup(src, { demands: d });
        if (!cut.noop) cleanupBankOp(cut).apply(src);
      }
      sources.push(src);
    }
  } else {
    const banks = await programBanks(arc, programs, {
      bpm, fold, budget, onShrunk, onProgress: (f) => onProgress?.(0.9 * f), prepare: controllers ? controllerProgram : null,
      trim: trims ? (k, lp) => { const d = demandOf(k); if (d) trimLoose(lp, d); } : null,
    });
    sources = banks.map((b) => new Document(levels(b)));
  }
  for (const [k, src] of sources.entries()) {
    const plan = planImport(bank, src, [1]);
    if (plan.error) {
      throw Object.assign(new Error(`${arc.programs[programs[k]]?.name ?? `#${programs[k]}`}: ${plan.error}`),
        { pool: plan.error.startsWith("Sample pool full") });
    }
    applyPlan(bank, plan);
    roots.push(plan.slotMap.get(1));
  }
  bank._rebuildInstRegion();
  onProgress?.(1);
  return { doc: bank, roots };
}

/** Drop from a loose program (tsar.js programBanks' `trim`) the patches no
 *  trigger of `demands` reaches — Housekeeping's patch cleanup, run on the
 *  program's records and patches before any sample is read. */
function trimLoose(lp, demands) {
  const doc = new Document(looseBank(lp));
  const cut = planIxmpCleanup(doc, { demands });
  if (cut.noop) return;
  for (const r of cut.report) {
    const all = doc.instruments[r.slot].extraPatches ?? [];
    const keep = new Set(r.keep.map((p) => all.indexOf(p)));
    for (const e of lp.entries) {
      if (e.slot === r.slot) e.patches = e.patches.filter((_, idx) => keep.has(idx));
    }
  }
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

/** The pool bytes `programs` need at most once fitted, imported alone each
 *  (§4.1, §9.2): the sum of the index's pool sizes — a shared sample is
 *  counted once per program, so the real cost can only be lower. More than
 *  the pool, and an import shrinks them to fit (§9.4; a version 1 archive
 *  cannot). */
export function tsarPoolNeed(arc, programs) {
  return programs.reduce((n, i) => n + (arc.programs[i]?.poolSize ?? 0), 0);
}
