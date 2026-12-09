// `IRel` — release triggers (TAUD_FILE_FORMAT.md §9.22): the codec
// round-trips, the guard is the spec's CRC over both names, a reader stops at
// a reserved bit, and the editor carries an entry with its instruments — a
// rename, a renumber, a delete, a cleanup, a duplicate, an import — and
// retires at save one an edit elsewhere broke. (The engine's side:
// release.test.js; the SFZ converter's: tsar.test.js.)

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  IREL_FOURCC, IREL_ENTRY, IREL_KEY, IREL_LIVE,
  releaseGuard, parseReleaseSection, buildReleaseSection, releaseEntryValid,
} from "../../core/format/release-section.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Document } from "../../src/doc/document.js";
import { UndoStack } from "../../src/doc/undo.js";
import { renumberInstrumentOp, deleteInstrumentOp, cleanupBankOp, importBankOp } from "../../src/doc/ops.js";
import { planRenumberInstrument, planDeleteInstruments, planBankCleanup } from "../../src/doc/cleanup.js";
import { planImport, planDuplicateInstruments, applyPlan } from "../../src/doc/bankmerge.js";
import { bankParsed } from "../../core/format/tsar.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEINST_SIZE } from "../../core/format/taud-const.js";

test("IRel: build and parse round-trip, ascending, twelve bytes an entry", () => {
  const map = new Map([
    [5, { release: 0x101, flags: IREL_KEY, decay: 16 * 3, guard: releaseGuard("Piano", "Piano rel") }],
    [1, { release: 0x3ff, flags: IREL_LIVE, decay: 0, guard: releaseGuard("Guitar", "Fret") }],
  ]);
  const payload = buildReleaseSection(map);
  assert.equal(payload.length, 2 * IREL_ENTRY);
  assert.equal(payload[0], 1, "ascending by instrument");
  const back = parseReleaseSection(payload);
  assert.deepEqual([...back.keys()], [1, 5]);
  assert.deepEqual(back.get(5), map.get(5));
  assert.deepEqual(back.get(1), map.get(1));
  assert.equal(buildReleaseSection(new Map()), null, "no entries, no section");
});

test("IRel: the guard is CRC-16/CCITT-FALSE over name, $1E, release name", () => {
  // CRC-16/CCITT-FALSE's check value: "123456789" → $29B1; split at the $1E
  // it is a different string, and the order of the two names matters
  const crc = (s) => {
    let c = 0xffff;
    for (const b of new TextEncoder().encode(s)) {
      c ^= b << 8;
      for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
    }
    return c;
  };
  assert.equal(crc("123456789"), 0x29b1);
  assert.equal(releaseGuard("1234", "56789"), crc("1234" + String.fromCharCode(0x1e) + "56789"));
  assert.notEqual(releaseGuard("A", "B"), releaseGuard("B", "A"));
  const e = { release: 0x100, flags: 0, decay: 0, guard: releaseGuard("A", "B") };
  assert.equal(releaseEntryValid(e, "A", "B"), e);
  assert.equal(releaseEntryValid(e, "A", "C"), null, "a renamed or replaced release instrument switches it off");
  assert.equal(releaseEntryValid(e, "Z", "B"), null);
});

test("IRel: a reader stops at a reserved bit, keeping what came before; the first entry for an instrument stands", () => {
  const good = buildReleaseSection(new Map([[1, { release: 0x100, flags: 0, decay: 0, guard: 7 }]]));
  const entry = (id, rel, flags, last = 0) => {
    const b = new Uint8Array(IREL_ENTRY);
    const dv = new DataView(b.buffer);
    dv.setUint16(0, id, true); dv.setUint16(2, rel, true); dv.setUint16(4, flags, true); dv.setUint16(10, last, true);
    return b;
  };
  const join = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  for (const bad of [entry(2, 0x100, 0x0004), entry(0x0402, 0x100, 0), entry(2, 0x0500, 0), entry(2, 0x100, 0, 1)]) {
    const m = parseReleaseSection(join(good, bad, entry(3, 0x101, 0)));
    assert.deepEqual([...m.keys()], [1], "stopped at the reserved bit");
  }
  const twice = parseReleaseSection(join(good, entry(1, 0x200, IREL_KEY)));
  assert.equal(twice.get(1).release, 0x100);
});

// ── The editor's model (item 404): the section moves with its instruments ──

const demo = (name) => fileURLToPath(new URL(`../../assets/demo_projects/${name}.taud`, import.meta.url));
const load = () => new Document(parseTaud(readFileSync(demo("Huygens_clock"))));

/** Huygens' Clock with its first plain instrument given the next as its
 *  release: {doc, a (the owner), b (its release)}. */
function withRelease(value = { flags: IREL_KEY, decay: 40 }) {
  const doc = load();
  const plain = doc.selectableInstrumentSlots().filter((s) => s < 0x100 && !doc.instruments[s].isMeta && doc.instruments[s].sampleLength > 0);
  const [a, b] = plain;
  doc.setSection(IREL_FOURCC, doc.releasePayloadWith(a, { release: b, ...value }));
  return { doc, a, b };
}

test("IRel in the editor: an instrument's release is its child, checked against both names", async () => {
  const { doc, a, b } = withRelease();
  assert.deepEqual(doc.releaseEntry(a), { release: b, flags: IREL_KEY, decay: 40, guard: releaseGuard(doc.instrumentName(a), doc.instrumentName(b)) });
  assert.equal(doc.instruments[a].releaseSlot, b);
  assert.ok(doc.instruments[a].linkedSlots.includes(b));
  assert.deepEqual(doc.releaseOwners(b), [a]);
  assert.equal(doc.selectableInstrumentSlots().includes(b), false, "the list leaves it out");
  assert.equal(doc.instruments[a].sourceSlots.includes(b), false, "never a layer");
  // What the engine is given: the section and the names it checks.
  const eng = doc.releasesForEngine();
  assert.equal(parseReleaseSection(eng.bytes).get(a).release, b);
  assert.ok(eng.names.length > 0);
  // Taken away.
  doc.setSection(IREL_FOURCC, doc.releasePayloadWith(a, null));
  assert.equal(doc.releaseEntry(a), null);
  assert.equal(doc.releasesForEngine(), null);
});

test("IRel in the editor: a rename here re-guards it; one elsewhere switches it off, and a save retires it", async () => {
  for (const end of ["owner", "release"]) {
    const { doc, a, b } = withRelease();
    const slot = end === "owner" ? a : b;
    doc.setSection(IREL_FOURCC, doc.releasesRenamed(slot, "Renamed here"));
    doc.setSection("INam", doc.buildInstrumentNames(slot, "Renamed here"));
    assert.equal(doc.releaseEntry(a)?.release, b, `${end} renamed here`);
    const back = new Document(parseTaud(await doc.toBytes()));
    assert.equal(back.releaseEntry(a)?.release, b, "and it survives a save");
    // Another editor renames it without knowing the section.
    doc.setSection("INam", doc.buildInstrumentNames(slot, "Renamed elsewhere"));
    assert.equal(doc.releaseEntry(a), null, `${end} renamed elsewhere`);
    assert.equal(doc.instruments[a].releaseSlot, 0);
    const saved = new Document(parseTaud(await doc.toBytes()));
    assert.equal(saved.projSections.some((x) => x.fourcc === IREL_FOURCC), false, "retired at save");
  }
});

test("IRel in the editor: a renumber moves either end, and the undo moves it back", () => {
  for (const end of ["owner", "release"]) {
    const { doc, a, b } = withRelease();
    const used = new Set(doc.usedInstrumentSlots());
    let to = 0x40;
    while (used.has(to)) to++;
    const plan = planRenumberInstrument(doc, end === "owner" ? a : b, to);
    assert.ok(!plan.error, plan.error);
    const undo = new UndoStack(doc);
    undo.apply(renumberInstrumentOp(plan));
    if (end === "owner") assert.equal(doc.releaseEntry(to)?.release, b);
    else assert.equal(doc.releaseEntry(a)?.release, to);
    undo.undo();
    assert.equal(doc.releaseEntry(a)?.release, b);
  }
});

test("IRel in the editor: deleting the owner takes its release with it; a cleanup keeps a used owner's", () => {
  const { doc, a, b } = withRelease();
  const undo = new UndoStack(doc);
  // A release in $01–$FF is a child a note may also strike: kept unless asked.
  const keep = planDeleteInstruments(doc, [a]);
  assert.ok(!keep.error, keep.error);
  undo.apply(deleteInstrumentOp(keep));
  assert.ok(doc.usedInstrumentSlots().includes(b), "a low child stays");
  assert.equal(doc.releasesPayload(), null, "the entry goes with its owner");
  undo.undo();
  const plan = planDeleteInstruments(doc, [a], { deleteLowChildren: true });
  assert.ok(!plan.error, plan.error);
  undo.apply(deleteInstrumentOp(plan));
  assert.equal(doc.usedInstrumentSlots().includes(b), false, "asked, its only owner gone, the release goes");
  assert.equal(doc.releasesPayload(), null);
  undo.undo();
  assert.equal(doc.releaseEntry(a)?.release, b);
  // A release nothing plays but its owner: a copy of b no note names.
  const dup = planDuplicateInstruments(doc, [b]);
  undo.apply(importBankOp(dup));
  const only = dup.slotMap.get(b);
  doc.setSection(IREL_FOURCC, doc.releasePayloadWith(a, { release: only, flags: 0, decay: 0 }));
  const onlyName = doc.instrumentName(only);
  const clean = planBankCleanup(doc);
  if (!clean.noop) undo.apply(cleanupBankOp(clean));
  const owner = doc.usedInstrumentSlots().find((s) => doc.releaseEntry(s));
  assert.ok(owner, "the entry survives the cleanup");
  assert.equal(doc.instrumentName(doc.releaseEntry(owner).release), onlyName,
    "its release kept, reached through its owner alone");
  // …and without the entry, the cleanup takes the copy.
  const { doc: d2, a: a2, b: b2 } = withRelease();
  const dup2 = planDuplicateInstruments(d2, [b2]);
  new UndoStack(d2).apply(importBankOp(dup2));
  const c2 = dup2.slotMap.get(b2);
  const clean2 = planBankCleanup(d2);
  assert.ok(!clean2.noop && clean2.removedInstruments >= 1, "an unreached copy is cleaned away");
  assert.ok(c2 > 0 && a2 > 0);
});

test("IRel in the editor: a duplicate and an import carry it, re-guarded, both ends remapped", () => {
  const { doc, a, b } = withRelease({ flags: IREL_LIVE, decay: 7 });
  const dup = planDuplicateInstruments(doc, [a]);
  assert.ok(!dup.error, dup.error);
  new UndoStack(doc).apply(importBankOp(dup));
  const copy = dup.slotMap.get(a);
  const e = doc.releaseEntry(copy);
  assert.ok(e, "the copy has a release");
  assert.equal(e.flags, IREL_LIVE);
  assert.equal(e.decay, 7);
  assert.equal(doc.releaseEntry(a)?.release, b, "the original keeps its own");

  const dest = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE)));
  const plan = planImport(dest, doc, [a]);
  assert.ok(!plan.error, plan.error);
  applyPlan(dest, plan);
  const to = plan.slotMap.get(a);
  const got = dest.releaseEntry(to);
  assert.ok(got, "imported with its release");
  assert.equal(got.release, plan.slotMap.get(b));
  assert.equal(dest.instrumentName(got.release), doc.instrumentName(b));
});
