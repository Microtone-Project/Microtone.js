// The `IMod` section in the editor (TAUD_FILE_FORMAT.md §9.25, item 422): what
// an instrument makes of its lane's controllers follows it through the edits
// that rename, move, copy or delete instruments, comes back on undo, and an
// entry an edit elsewhere broke is retired at save. (The engine's side:
// lane-controllers.test.js; the sound archive's: tsar-controllers.test.js.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Document } from "../../src/doc/document.js";
import { UndoStack } from "../../src/doc/undo.js";
import { renumberInstrumentOp, deleteInstrumentOp, cleanupBankOp, importBankOp } from "../../src/doc/ops.js";
import { planRenumberInstrument, planDeleteInstruments, planBankCleanup, planBankExport } from "../../src/doc/cleanup.js";
import { planImport, planDuplicateInstruments, applyPlan } from "../../src/doc/bankmerge.js";
import { bankParsed } from "../../core/format/tsar.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEINST_SIZE } from "../../core/format/taud-const.js";
import {
  IMOD_FOURCC, buildInstModSection, parseInstModSection, instModGuard, makeModItem,
  MOD_CONDITION, MOD_VIBRATO, CTL_MODULATION, CTL_SUSTAIN,
} from "../../core/format/inst-mod-section.js";

const demo = fileURLToPath(new URL("../../assets/demo_projects/Huygens_clock.taud", import.meta.url));
const ITEMS = [
  makeModItem({ kind: MOD_CONDITION, source: CTL_SUSTAIN, lo: 64, hi: 127 }),
  makeModItem({ kind: MOD_VIBRATO, source: CTL_MODULATION, amount: 50, param: 1300, noteLo: 0x4000, noteHi: 0x5fff }),
];

/** Huygens' Clock with items on its first plain instrument, and a second one
 *  that has none: {doc, a, b}. */
function withMods() {
  const doc = new Document(parseTaud(readFileSync(demo)));
  const [a, b] = doc.selectableInstrumentSlots().filter((s) => s < 0x100 && !doc.instruments[s].isMeta && doc.instruments[s].sampleLength > 0);
  doc.setSection(IMOD_FOURCC, buildInstModSection(new Map([[a, { guard: instModGuard(doc.instrumentName(a)), items: ITEMS }]])));
  return { doc, a, b };
}

test("IMod in the editor: read back, handed to the engine, saved", async () => {
  const { doc, a, b } = withMods();
  assert.deepEqual(doc.instModItems(a), ITEMS);
  assert.deepEqual(doc.instModItems(b), []);
  const eng = doc.instModsForEngine();
  assert.deepEqual(parseInstModSection(eng.bytes).get(a).items, ITEMS);
  assert.ok(eng.names.length > 0);
  assert.deepEqual(new Document(parseTaud(await doc.toBytes())).instModItems(a), ITEMS);
});

test("IMod in the editor: a rename here re-guards it; one elsewhere switches it off, and a save retires it", async () => {
  const { doc, a, b } = withMods();
  doc.setSection(IMOD_FOURCC, doc.instModsRenamed(a, "Renamed here"));
  doc.setSection("INam", doc.buildInstrumentNames(a, "Renamed here"));
  assert.deepEqual(doc.instModItems(a), ITEMS);
  assert.equal(doc.instModsRenamed(b, "Whatever"), undefined, "an instrument with none has nothing to re-guard");
  assert.deepEqual(new Document(parseTaud(await doc.toBytes())).instModItems(a), ITEMS);
  doc.setSection("INam", doc.buildInstrumentNames(a, "Renamed elsewhere"));
  assert.deepEqual(doc.instModItems(a), []);
  const saved = new Document(parseTaud(await doc.toBytes()));
  assert.equal(saved.projSections.some((x) => x.fourcc === IMOD_FOURCC), false, "retired at save");
});

test("IMod in the editor: a renumber and a delete take it along, and the undo brings it back", () => {
  const { doc, a } = withMods();
  const used = new Set(doc.usedInstrumentSlots());
  let to = 0x40;
  while (used.has(to)) to++;
  const undo = new UndoStack(doc);
  const move = planRenumberInstrument(doc, a, to);
  assert.ok(!move.error, move.error);
  undo.apply(renumberInstrumentOp(move));
  assert.deepEqual(doc.instModItems(to), ITEMS);
  assert.deepEqual(doc.instModItems(a), []);
  undo.undo();
  assert.deepEqual(doc.instModItems(a), ITEMS);
  const del = planDeleteInstruments(doc, [a]);
  assert.ok(!del.error, del.error);
  undo.apply(deleteInstrumentOp(del));
  assert.equal(doc.instModsPayload(), null);
  undo.undo();
  assert.deepEqual(doc.instModItems(a), ITEMS);
});

test("IMod in the editor: a cleanup keeps it, whichever slot its instrument ends in", () => {
  const { doc, a, b } = withMods();
  const undo = new UndoStack(doc);
  undo.apply(importBankOp(planDuplicateInstruments(doc, [b])));   // something to clean away
  const name = doc.instrumentName(a);
  const plan = planBankCleanup(doc);
  assert.ok(!plan.noop);
  undo.apply(cleanupBankOp(plan));
  const now = doc.usedInstrumentSlots().find((s) => doc.instModItems(s).length > 0);
  assert.equal(doc.instrumentName(now), name);
  assert.deepEqual(doc.instModItems(now), ITEMS);
});

test("IMod in the editor: a duplicate, an import and a bank export carry it, re-guarded", async () => {
  const { doc, a } = withMods();
  const undo = new UndoStack(doc);
  const dup = planDuplicateInstruments(doc, [a]);
  undo.apply(importBankOp(dup));
  assert.deepEqual(doc.instModItems(dup.slotMap.get(a)), ITEMS);
  assert.deepEqual(doc.instModItems(a), ITEMS, "the original keeps its own");
  undo.undo();
  assert.equal(doc.instModMap().size, 1);

  const dest = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const plan = planImport(dest, doc, [a]);
  assert.ok(!plan.error, plan.error);
  applyPlan(dest, plan);
  assert.deepEqual(dest.instModItems(plan.slotMap.get(a)), ITEMS);

  const bank = planBankExport(doc, [a]);
  const section = bank.projSections.find((s) => s.fourcc === IMOD_FOURCC);
  assert.equal([...parseInstModSection(section.payload).values()].filter((e) => e.items.length === 2).length, 1);
});
