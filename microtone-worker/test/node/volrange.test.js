// Volume ranges finer than a step of four (file format §9.11, §9.18, §9.25): a
// zone's, a layer's, an operator's and a condition's, each where its record
// has room for it — and the C engine and its JavaScript twin asked the same
// question at every one of the 256 volumes. A range of whole steps is written
// as it always was, byte for byte.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { TaudEngine } from "../../core/engine/engine.js";
import { setSamplingRate, PATTERN_BYTES_WIDE, CELL_BYTES_WIDE } from "../../core/engine/constants.js";
import {
  TaudInst, makeInstPatch, writePatchesBlob, parsePatchesBlob, buildMetaRecord, makeMetaLayer, META_TYPE_FM, FM_WORD_OSC,
  PATCH_VOL8, IPIT_VOLUMES, volInRange, volLow, volHigh, splitVolRange, parsePitchExtSection, applyPitchExt,
} from "../../core/engine/inst.js";
import { buildPitchExtSection, pitchExtEntry, tableGroupsOf } from "../../core/format/pitch-ext-section.js";
import {
  makeModItem, buildInstModSection, parseInstModSection, instModGuard, volumesOf, IMOD_HEADER,
} from "../../core/format/inst-mod-section.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { planCreateMeta } from "../../src/doc/bankmerge.js";
import { setMetaLayersOp, setInstPatchesOp, importBankOp } from "../../src/doc/ops.js";
import { metaLayers, metaRecordOf, patchLayer, duplicateLayer } from "../../src/doc/metaedit.js";
import { layerVel, layerVelFields, patchVel, patchVelFields } from "../../src/doc/velaxis.js";
import { planIxmpCleanup } from "../../src/doc/cleanup.js";
import { SPAN } from "../fixtures/span.js";

setSamplingRate(32000);

const zone = (lo, hi, extra = {}) => makeInstPatch({
  pitchStart: 0x20, pitchEnd: 0xffff, samplePtr: 0, sampleLength: 256, loopEnd: 256, samplingRate: 32000, loopMode: 1,
  ...patchVelFields(lo, hi), ...extra,
});
const layer = (slot, lo, hi) => ({ ...makeMetaLayer(slot, 159, 0, 0x20, 0xffff, 0, 63), ...layerVelFields(lo, hi) });
function plain() {
  const rec = new Uint8Array(256);
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = (v >> 8) & 0xff; };
  w16(4, 256); w16(6, 32000); w16(12, 256);
  rec[14] = 1; rec[21] = 63; rec[171] = 255; rec[182] = 0xff; rec[196] = 255;
  return rec;
}

/** An engine with plain instruments 1…4 and a wide-cell (or legacy) song of
 *  one note: `strike(slot, vol)` plays it and answers what sounds. */
function rig(wide = true) {
  const eng = new TaudEngine();
  eng.setCellFormat(wide);
  for (let i = 0; i < 256; i++) eng.sampleBin[i] = 128 + (i % 64) - 32;
  for (const s of [1, 2, 3, 4]) eng.uploadInstrument(s, plain());
  const cue = new Uint8Array(64);
  for (let ch = 0; ch < 32; ch++) { cue[ch * 2] = 0xff; cue[ch * 2 + 1] = 0x7f; }
  cue[0] = cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6);
  const out = new Uint8Array(SPAN * 2);
  return {
    eng,
    strike(slot, vol, note = 0x5000) {
      const pat = new Uint8Array(wide ? PATTERN_BYTES_WIDE : 512);
      for (let r = 0; r < 64; r++) { if (wide) pat[r * CELL_BYTES_WIDE + 8] = 0x33; else pat[r * 8 + 3] = pat[r * 8 + 4] = 0xc0; }
      pat[0] = note & 0xff; pat[1] = note >> 8; pat[2] = slot; pat[3] = vol;
      if (wide) pat[8] = 0x03;
      eng.stop(0);
      eng.uploadPattern(0, pat);
      eng.setCuePosition(0, 0);
      eng.setTrackerRow(0, 0);
      eng.play(0);
      eng.renderFrames(0, SPAN, out);
      const ts = eng.playheads[0].trackerState, lane = ts.voices[0];
      return {
        patch: lane.active ? lane.activePatchIndex : -2,
        slots: [lane, ...ts.backgroundVoices.filter((v) => v.isLayerChild)].filter((v) => v.active).map((v) => v.instrumentId).sort(),
      };
    },
  };
}

const RANGES = [[0, 255], [184, 255], [176, 183], [0, 0], [1, 1], [255, 255], [3, 4], [101, 102], [7, 250], [128, 130]];

test("a range is its two volumes, whichever bytes hold it", () => {
  for (let lo = 0; lo < 256; lo++) {
    const [s, vLo, e, vHi] = splitVolRange(lo, 255 - lo);
    assert.equal(volLow(s, vLo), lo);
    assert.equal(volHigh(e, vHi), 255 - lo);
    assert.ok(s < 64 && e < 64 && vLo < 4 && vHi < 4);
  }
  assert.equal(volInRange(183, ...splitVolRange(184, 255)), false);
  assert.equal(volInRange(184, ...splitVolRange(184, 255)), true);
});

test("a zone's record: flagged and whole where it must be, as it always was where not", () => {
  for (const [lo, hi] of RANGES) {
    const blob = writePatchesBlob([zone(lo, hi)]);
    const fine = (lo & 3) !== 0 || (hi & 3) !== 3;
    assert.equal((blob[23] & PATCH_VOL8) !== 0, fine, `${lo}…${hi}`);
    assert.deepEqual([blob[5], blob[6]], fine ? [lo, hi] : [lo >> 2, hi >> 2]);
    assert.equal(blob[23] & 0x07, 1, "the loop mode is beside it");
    const [p] = parsePatchesBlob(blob);
    assert.deepEqual(patchVel(p), [lo, hi]);
    assert.equal(p.loopMode, 1, "…and the flag is no part of it");
    assert.deepEqual(writePatchesBlob([p]), blob);
  }
});

test("zones answer to the volume, in the engine and in its twin", () => {
  const { eng, strike } = rig();
  const list = [zone(184, 255), zone(101, 183), zone(7, 99)];     // 100, and 0…6, are nobody's
  eng.uploadInstrumentPatches(1, writePatchesBlob(list));
  const twin = new TaudInst(1);
  twin.loadRecord(plain());
  twin.extraPatches = parsePatchesBlob(writePatchesBlob(list));
  for (let v = 0; v < 256; v++) {
    const want = v >= 184 ? 0 : v >= 101 && v <= 183 ? 1 : v >= 7 && v <= 99 ? 2 : -1;
    assert.equal(strike(1, v).patch, want, `volume ${v}`);
    const p = twin.resolvePatch(0x5000, v);
    assert.equal(p === null ? -1 : twin.extraPatches.indexOf(p), want, `the twin at ${v}`);
  }
});

test("a legacy song's 64 volumes reach the same zones, spread over the 255", () => {
  const { eng, strike } = rig(false);
  eng.uploadInstrumentPatches(1, writePatchesBlob([zone(130, 255), zone(0, 129)]));
  for (let v = 0; v < 64; v++) assert.equal(strike(1, v).patch, Math.round((v * 255) / 63) >= 130 ? 0 : 1, `volume ${v}`);
});

test("an instrument's default volume finds the zone that volume written out finds", () => {
  for (let dnv = 1; dnv < 256; dnv++) {
    const { eng, strike } = rig();
    const rec = plain();
    rec[196] = dnv;
    eng.uploadInstrument(1, rec);
    eng.uploadInstrumentPatches(1, writePatchesBlob([zone(184, 255), zone(0, 183)]));
    const ts = eng.playheads[0].trackerState;
    const pat = new Uint8Array(PATTERN_BYTES_WIDE);
    for (let r = 0; r < 64; r++) pat[r * CELL_BYTES_WIDE + 8] = 0x33;
    pat[1] = 0x50; pat[2] = 1;
    eng.uploadPattern(0, pat);
    eng.setCuePosition(0, 0);
    eng.play(0);
    eng.renderFrames(0, SPAN, new Uint8Array(SPAN * 2));
    const bare = ts.voices[0].activePatchIndex;
    assert.equal(bare, dnv >= 184 ? 0 : 1, `default ${dnv}`);
    assert.equal(strike(1, dnv).patch, bare);
  }
});

/** An `IPit` payload for table record `rec` in `slot`, from its layers. */
function ipitOf(slot, rec, layers) {
  const inst = new TaudInst(slot);
  inst.loadRecord(rec);
  return buildPitchExtSection([pitchExtEntry(inst, tableGroupsOf(layers))]);
}

test("layers and operators: the record's steps, and the last two bits beside it", () => {
  const { eng, strike } = rig();
  const layers = [layer(1, 184, 255), layer(2, 101, 183), layer(3, 0, 255)];
  const rec = buildMetaRecord(layers);
  eng.uploadInstrument(5, rec);
  eng.setPitchExt(ipitOf(5, rec, layers));
  for (let v = 0; v < 256; v++) {
    assert.deepEqual(strike(5, v).slots, [...(v >= 184 ? [1] : v >= 101 ? [2] : []), 3], `volume ${v}`);
  }
  // Without the section, its steps of four: one too soft by up to three volumes.
  eng.setPitchExt(null);
  assert.deepEqual(strike(5, 100).slots, [2, 3], "101 is in the step that begins at 100");

  const ops = [layer(1, 130, 255), layer(2, 0, 255)];
  const rack = buildMetaRecord(ops, { type: META_TYPE_FM, program: Uint16Array.from([FM_WORD_OSC]) });
  eng.uploadInstrument(6, rack);
  eng.setPitchExt(ipitOf(6, rack, ops));
  for (const [v, sounds] of [[128, false], [129, false], [130, true], [255, true]]) {
    assert.equal(strike(6, v).patch !== -2, sounds, `operator 0 at ${v}`);
  }
});

test("the section: an entry with volumes goes last, where an older player stops; a guard holds them to their record", () => {
  const layers = [layer(1, 101, 255), layer(2, 0, 100)];
  const rec = buildMetaRecord(layers);
  const fine = (slot, ls) => { const i = new TaudInst(slot); const r = buildMetaRecord(ls); i.loadRecord(r); return pitchExtEntry(i, tableGroupsOf(ls)); };
  const pitched = [{ ...layer(1, 0, 255), dDetune: 5 / 16 }];
  const s = buildPitchExtSection([fine(3, layers), fine(7, pitched)]);
  const ids = [...parsePitchExtSection(s).keys()];
  assert.deepEqual(ids, [7, 3]);
  // What came before the group stands alone, as a reader that stops there has it.
  const older = buildPitchExtSection([fine(7, pitched)]);
  assert.deepEqual(s.subarray(0, older.length), older);
  assert.equal(s[older.length + 1] & IPIT_VOLUMES, IPIT_VOLUMES);

  const entry = parsePitchExtSection(s).get(3);
  const inst = new TaudInst(3);
  inst.loadRecord(rec);
  assert.equal(applyPitchExt(inst, entry), true);
  assert.deepEqual(inst.metaLayers.map(layerVel), [[101, 255], [0, 100]]);
  // A volume edited by an editor that does not know of it: the entry is off.
  const edited = Uint8Array.from(rec);
  edited[4 + 9] = 50;
  inst.loadRecord(edited);
  assert.equal(applyPitchExt(inst, entry), false);
  assert.deepEqual(inst.metaLayers.map(layerVel), [[100, 203], [0, 103]], "steps of four again");
  // A slot's number moving is no edit of its volumes.
  const moved = Uint8Array.from(rec);
  moved[4 + 8] |= 0x40;
  inst.loadRecord(moved);
  assert.equal(applyPitchExt(inst, entry), true);
});

test("a condition's volumes", () => {
  const item = (lo, hi) => makeModItem({ kind: 0, source: 4, lo: 0, hi: 127, ...volumesOf(splitVolRange(lo, hi)) });
  for (const [lo, hi] of RANGES) {
    const s = buildInstModSection(new Map([[1, { guard: 0, items: [item(lo, hi)] }]]));
    const at = s.subarray(IMOD_HEADER), fine = (lo & 3) !== 0 || (hi & 3) !== 3;
    assert.deepEqual([at[5], at[14], at[15]], fine ? [1, lo, hi] : [0, lo >> 2, hi >> 2], `${lo}…${hi}`);
    const [it] = parseInstModSection(s).get(1).items;
    assert.deepEqual([volLow(it.volLo, it.vLo), volHigh(it.volHi, it.vHi)], [lo, hi]);
  }
  const { eng, strike } = rig();
  eng.uploadInstrument(5, buildMetaRecord([layer(1, 0, 255), layer(2, 0, 255)]));
  const name = "soft";
  const inam = new TextEncoder().encode(["", name].join("\x1e"));
  eng.setInstMods(buildInstModSection(new Map([[1, { guard: instModGuard(name), items: [item(3, 129)] }]])), inam);
  for (let v = 0; v < 256; v++) {
    // one condition over part of the volumes: outside its range it says nothing
    assert.deepEqual(strike(5, v).slots, [1, 2], `met at ${v}`);
  }
  eng.setInstMods(buildInstModSection(new Map([[1, { guard: instModGuard(name), items: [{ ...item(3, 129), lo: 64 }] }]])), inam);
  for (let v = 0; v < 256; v++) assert.deepEqual(strike(5, v).slots, v >= 3 && v <= 129 ? [2] : [1, 2], `the pedal is up, at ${v}`);
});

test("random zone lists: C and JavaScript pick the same one", () => {
  let seed = 12345;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const { eng, strike } = rig();
  let fine = 0;
  for (let round = 0; round < 60; round++) {
    const list = Array.from({ length: 1 + rnd(6) }, () => {
      const a = rnd(256), b = rnd(256), lo = Math.min(a, b), hi = Math.max(a, b);
      if ((lo & 3) !== 0 || (hi & 3) !== 3) fine++;
      return zone(lo, hi, { pitchStart: 0x4000 + rnd(0x1000), pitchEnd: 0x5000 + rnd(0x1000) });
    });
    const blob = writePatchesBlob(list);
    eng.uploadInstrumentPatches(1, blob);
    const twin = new TaudInst(1);
    twin.loadRecord(plain());
    twin.extraPatches = parsePatchesBlob(blob);
    for (let k = 0; k < 24; k++) {
      const note = 0x4000 + rnd(0x2000), v = rnd(256), p = twin.resolvePatch(note, v);
      assert.equal(strike(1, v, note).patch, p === null ? -1 : twin.extraPatches.indexOf(p), `round ${round}: $${note.toString(16)} at ${v}`);
    }
  }
  assert.ok(fine > 100, `${fine} ranges needed the last two bits`);
});

// ── in the editor ───────────────────────────────────────────────────────────

/** A demo project, and a Layered metainstrument of two layers put into it. */
function project() {
  const doc = new Document(parseTaud(readFileSync(new URL("../../assets/demo_projects/Daisy_bell.taud", import.meta.url))));
  doc.upgradeToWideCells?.();
  const [own] = doc.selectableInstrumentSlots().filter((k) => !doc.instruments[k].isMeta && !doc.instruments[k].isHighMeta && doc.instruments[k].sampleLength > 0);
  const plan = planCreateMeta(doc, [own, own]);
  importBankOp(plan).apply(doc);
  return { doc, meta: plan.metaSlot, own };
}

test("a layer's volume edited, taken back, copied and saved", () => {
  const { doc, meta } = project();
  const before = doc.pitchExt();
  const set = (layers) => setMetaLayersOp(meta, metaRecordOf(doc.instruments[meta], layers), layers).apply(doc);
  const undo = set(patchLayer(metaLayers(doc.instruments[meta]), 0, layerVelFields(101, 183)));
  assert.deepEqual(metaLayers(doc.instruments[meta]).map(layerVel), [[101, 183], [0, 255]]);
  undo.apply(doc);
  assert.deepEqual(metaLayers(doc.instruments[meta]).map(layerVel), [[0, 255], [0, 255]], "undone");
  assert.deepEqual(doc.pitchExt(), before);
  set(patchLayer(metaLayers(doc.instruments[meta]), 0, layerVelFields(101, 183)));
  set(duplicateLayer(metaLayers(doc.instruments[meta]), 0));
  assert.deepEqual(metaLayers(doc.instruments[meta]).map(layerVel), [[101, 183], [101, 183], [0, 255]], "a copy has them too");
  // back to whole steps: nothing is left to say, and the section goes
  set(metaLayers(doc.instruments[meta]).slice(1).map((l) => ({ ...l, ...layerVelFields(100, 255) })));
  assert.deepEqual(doc.pitchExt(), before);
  set(patchLayer(metaLayers(doc.instruments[meta]), 1, layerVelFields(2, 9)));
  const saved = new Document(parseTaud(doc.toBytes()));
  assert.deepEqual(metaLayers(saved.instruments[meta]).map(layerVel), [[100, 255], [2, 9]]);
});

test("a zone of volumes no note has is cleaned up, its neighbour a volume away is kept", () => {
  const { doc, own } = project();
  const at = { samplePtr: doc.instruments[own].samplePtr };
  setInstPatchesOp(own, writePatchesBlob([zone(0, 100, at), zone(101, 102, at), zone(103, 255, at)])).apply(doc);
  const reach = (vols) => {
    const demand = { pairs: new Set(vols.map((v) => 0x5000 * 16 * 257 + v + 1)), wildVolNotes: new Set(), wildNoteVols: new Set(),
      wildBoth: false, ranges: new Map(), anyRelease: false };
    const plan = planIxmpCleanup(doc, { demands: new Map([[own, demand]]) });
    return plan.noop ? 3 : 3 - plan.report.find((x) => x.slot === own).dropped;
  };
  assert.equal(reach([100, 101, 103]), 3);
  assert.equal(reach([100, 103]), 2, "101…102 is not played");
  assert.equal(reach([102]), 1);
});
