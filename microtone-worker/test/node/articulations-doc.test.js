// Articulations as the editor works on them (item 512, src/doc/articulations.js): a
// letter's articulation goes into the section and comes out without touching the
// others', one this build cannot read included; what a person types — an
// interval, a fraction, a rhythm — is read and written back alike; a library
// chord is known again; and a project keeps its articulations through a save.

import { test } from "node:test";
import assert from "node:assert/strict";

import * as D from "../../src/doc/articulations.js";
import { buildArticulation, parseArticulationSection, splitArticulations, makeArticulation, TARGETS, ALLOCATIONS } from "../../../core/format/articulation-section.js";
import { fxPlay, fxPhrase, fxSchedule, fxCurve } from "../../../core/engine/articulation.js";
import { presetForNotation, finePreset, pitchTablePresets } from "../../../core/tuning/pitchtables.js";
import { interpretEditKey, SUB_FX_OP } from "../../src/ui/edit.js";
import { fxArgHint } from "../../src/ui/palette.js";
import { fxOpChar } from "../../src/ui/notenames.js";
import { parsePitchText } from "../../src/ui/components/spinner.js";
import en from "../../src/ui/lang/en.js";

const fine = (n) => finePreset(presetForNotation(n));

test("one letter's articulation is written, and the others are left as they are", () => {
  const strange = buildArticulation(makeArticulation({ symbol: "m", name: "from later" }));
  strange[4] = 7; // a version nobody knows
  let p = D.articulationsWith(strange, "c", makeArticulation({ name: "third" }));
  p = D.articulationsWith(p, "a", makeArticulation({ name: "first" }));
  assert.deepEqual([...parseArticulationSection(p)].map(([l, f]) => l + f.name), ["afirst", "cthird"]);
  assert.deepEqual(Buffer.from(splitArticulations(p).find((e) => e.symbol === "m").bytes), Buffer.from(strange));
  p = D.articulationsWith(p, "c", null);
  assert.deepEqual([...parseArticulationSection(p).keys()], ["a"]);
  assert.equal(D.articulationsWith(D.articulationsWith(null, "a", makeArticulation()), "a", null), null);
});

test("what is typed reads back as it was meant", () => {
  const read = (s) => D.parseInterval(s, parsePitchText);
  for (const s of ["3/2", "7", "−5", "702c", "1/1"]) assert.equal(D.intervalText(read(s)), s);
  assert.equal(read("3:2").value, Math.round(65536 * Math.log2(1.5)));
  assert.equal(read("[-1 1>").value, read("3/2").value);
  for (const s of ["", "x", "1/0", "0/3"]) assert.equal(read(s), null, s);
  assert.deepEqual(["3", "6/8", "0.25", "1 / 3"].map((s) => D.fractionText(D.parseFraction(s))), ["3", "3/4", "1/4", "1/3"]);
  for (const s of ["", "0", "1/0", "-1", "a"]) assert.equal(D.parseFraction(s), null, s);
  assert.equal(D.rhythmText(D.parseRhythm("5 : 4:3/8")), "5:4:3/8");
  for (const s of ["", "3:", "0:2", "9/8", "33", "1:1:1:1:1:1:1"]) assert.equal(D.parseRhythm(s), null, s);
  // A layer keeps what it plays when its numbers change.
  assert.equal(D.parseRhythm("7:2", D.parseRhythm("3:2").map((l) => ({ ...l, pan: 9 })))[0].pan, 9);
});

test("a library chord is known again, in every inversion and tuning", () => {
  for (const n of [120, 310, 530, 35130]) for (const [id, inv] of [["major", 0], ["min7", 2], ["maj7", 3]]) {
    assert.deepEqual(D.chordOf(D.chordNotes(id, inv, fine(n)), fine(n)), { id, inversion: inv });
  }
  const own = D.chordNotes("major", 0, fine(120));
  own[1].oct = 1;
  assert.equal(D.chordOf(own, fine(120)), null);
});

test("a curve is bent by its middle, and a control keeps what was typed", () => {
  for (const f of [1, 2, 3]) for (const h of [0.02, 0.25, 0.5, 0.9]) {
    const b = D.bendTo(f, h);
    assert.equal(b.f, f);
    assert(Math.abs(D.halfOf(b.f, b.g) - h) < 1e-9 && Math.abs(fxCurve(b.f, 0.5, b.g) - h) < 1e-9, `${f} ${h}`);
  }
  assert.equal(D.halfOf(0, 7), 0.5);
  assert.equal(D.bendTo(0, 0.25).f, 1); // a straight one becomes an exponential
  // …and is still bent so far once it has been through the file, at either end.
  for (const h of [0.01, 0.3, 0.5, 0.99]) {
    const m = parseArticulationSection(D.articulationsWith(null, "a", makeArticulation({ args: { list: [{ target: 1, ...D.bendTo(0, h) }] } }))).get("a").args.list[0];
    assert(Math.abs(D.halfOf(m.f, m.g) - h) < 0.0005, `${h}: ${D.halfOf(m.f, m.g)}`);
  }
  // Whole ticks and digits come back whole, however long or fine.
  for (const over of [1, 7, 48, 300, 1000, 9999]) for (const digit of [0, 0x20, 0xc7, 0xffff]) {
    const fx = makeArticulation({ args: { list: [{ target: 1, start: digit / 0xffff, hold: over + 1, over }] } });
    const m = parseArticulationSection(D.articulationsWith(null, "a", fx)).get("a").args.list[0];
    assert.deepEqual([m.over, m.hold, Math.round(m.start * 0xffff)], [over, over + 1, digit]);
  }
});

test("every starting point plays, in every tuning", () => {
  for (const p of Object.values(pitchTablePresets)) for (const kind of D.TEMPLATES) {
    const fx = D.template(kind, finePreset(p)), arg = D.TEMPLATE_ARG[kind] ?? 0;
    const ev = fxSchedule(fxPlay(fx, 0x5000, { arg }), 96).filter((e) => e.kind === "note");
    assert(ev.length > 0 && ev.every((e) => Number.isFinite(e.note) && e.vol >= 0 && e.vol <= 1), `${p.name} ${kind}`);
    assert.deepEqual(fxPhrase(fxPlay(D.parseArticulationFile(D.buildArticulationFile(fx)), 0x5000, { arg })).rows, fxPhrase(fxPlay(fx, 0x5000, { arg })).rows);
    assert(en[`fx.template.${kind}`]);
  }
  assert.equal(D.parseArticulationFile(new Uint8Array(400)), null);
  assert(TARGETS.every((x) => en[`fx.target.${x.key}`] && (x.unit === "" || en[`fx.unitname.${x.unit}`])));
  assert.equal(ALLOCATIONS.length, 5);
});

test("Shift and a letter types an articulation; the letter alone its effect", () => {
  const at = (key, shiftKey) => interpretEditKey({ code: `Key${key.toUpperCase()}`, key, shiftKey }, SUB_FX_OP, 0, {}, {})?.fields.effect;
  assert.equal(at("D", true), 0xe4);
  assert.equal(at("d", false), 0x0d);
  assert.equal(at("D", false), 0x0d); // Caps Lock
  assert.equal(fxOpChar(0xe4), "d");
  assert.deepEqual([D.opOfLetter("a"), D.letterOfOp(0xe1), D.letterOfOp(0xfa), D.letterOfOp(0xba), D.letterOfOp(0x0a)], [0xe1, "a", "z", null, null]);
  const map = new Map([["d", D.template("thrown", fine(120))]]);
  assert.match(fxArgHint(0xe4, 0, 0, map), /AABB.*Dice.*Chance/);
  assert.match(fxArgHint(0xe5, 0, 0, map), /plain/);
});
