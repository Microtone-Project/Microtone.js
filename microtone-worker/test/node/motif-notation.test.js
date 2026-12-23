// Motif: a lane's and an instrument's own notation, and General MIDI drums by
// name (item 406). A plain number is always a step of the song's tuning; a
// pitch of any other notation keeps the notation it is of, so neither can be
// taken for the other, and a drum is exactly its key's pitch in every tuning.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildProject, interpret, captureCall } from "../../src/motif/build.js";
import { MotifError } from "../../src/motif/lexer.js";
import { pitchTablePresets, finePreset, quantiseNote, GM_DRUM_NOTATION } from "../../core/tuning/pitchtables.js";
import { parseNotaPayload } from "../../src/doc/notation.js";
import { pitchInRange } from "../../core/engine/inst.js";

const DEMO = new Uint8Array(readFileSync(new URL("../../assets/demo_projects/Huygens_clock.taud", import.meta.url)));
const host = { sf2Bank: async () => DEMO }; // its slot 1 is a drum kit

const program = (body, { tuning = "\"12-TET\"", decls = "", lanes = "" } = {}) => `tml 2
song { title: "t", bars: 4, tuning: ${tuning} }
instrument A { wave: "sine" }
instrument G { wave: "triangle", notation: "19-TET" }
${decls}
lane a { inst: A }
lane g { inst: G }
lane d { inst: A }
${lanes}
${body}
`;
const run = (body, o) => {
  const lines = [];
  const score = interpret(program(body, o), { log: (l) => lines.push(l) });
  return { score, lines, cells: (name) => score.lanes.find((l) => l.id === name).ev };
};
const said = (expr, o) => run(`print(${expr})`, o).lines[0];
const failure = (body, o) => {
  try { run(body, o); } catch (err) { assert.ok(err instanceof MotifError, String(err)); return err.message; }
  return assert.fail(`no error from: ${body}`);
};
/** Degree `d` of period `p` of a built-in notation, as a format-3 note. */
const fine = (index, p, d) => {
  const t = finePreset(pitchTablePresets[index]);
  return 0x5000 + (p - 4) * t.interval + t.table[d];
};
const drumNote = (key) => quantiseNote(0x5000 + ((key - 60) * 4096) / 12);

// ── drums ──

test("a drum is exactly its key's pitch in any tuning", () => {
  for (const tuning of ["\"12-TET\"", "\"8-TET\"", "\"31-TET\"", "\"Bohlen-Pierce\"", "{ name: \"P\", cents: [0, 140, 700] }"]) {
    const { cells } = run("hit(a, 0, 'Kick1', 200)\nhit(a, 4, drum(38))\nhit(a, 8, drum(\"HHCls\"))\nhit(a, 12, drum(20))", { tuning });
    assert.deepEqual([0, 4, 8, 12].map((r) => cells("a").get(r).note), [36, 38, 42, 20].map(drumNote), tuning);
  }
});

test("a drum has the name the grids spell it with", () => {
  assert.equal(said("'Snar1', drum(38), note_name(drum(20)), type('Clap')"), "Snar1 Snar1 key20 drum");
  assert.equal(said("'Snar1' == drum(38), 'Snar1' == 'Snar2', note(\"Clap\") == 'Clap', 'key20' == drum(20)"), "true false true true");
  assert.equal(said("word('Kick1')"), String(Math.round(drumNote(36) * 16)));
  assert.equal(said("midi(38, \"General MIDI drums\") == 'Snar1'"), "true");
});

test("a melody reads drums among notes, and on any lane", () => {
  const { cells } = run("melody(a, 0, \"Kick1:4 HHCls:2@90 C4:2 r:4 Snar1:4\", vol: 200, transpose: 12)", { tuning: "\"31-TET\"" });
  assert.equal(cells("a").get(0).note, drumNote(36), "nothing transposes a drum");
  assert.equal(cells("a").get(4).note, drumNote(42));
  assert.equal(cells("a").get(4).vol, 90);
  assert.equal(cells("a").get(6).note, fine(310, 4, 12), "…but the note beside it moves");
  assert.equal(cells("a").get(12).note, drumNote(38));
});

test("no transformation moves a drum, and each keeps it a drum", () => {
  const { cells, lines } = run(`
    let BEAT = stack(hit(a, 0, 'Kick1', 200), hit(a, 4, 'C4', 200), hit(d, 2, 'Snar1', 180))
    let X = shift(invert(transpose(map_notes(BEAT, fn(p) => p + 1), 6), 'C4'), 16)
    X
    print([c.note for c in cells(X)])
    print([c.note for c in cells(stretch(BEAT, 2))])
    print([c.note for c in cells(reverse(melody(a, 0, "Kick1:4 HHCls:4 E4:4"))) if type(c.note) != "string"])
    print(transpose(['Kick1', 'C4'], 2), invert(['Kick1', 'D4'], 'C4'), mirror('Clap', 'C4'))
  `);
  assert.equal(cells("a").get(16).note, drumNote(36));
  assert.equal(cells("d").get(18).note, drumNote(38));
  assert.equal(cells("a").get(20).note, fine(120, 3, 5));
  assert.deepEqual(lines, ["[Kick1, 41, Snar1]", "[Kick1, 48, Snar1]", "[52, HHCls, Kick1]", "[Kick1, 50] [Kick1, 46] Clap"]);
});

test("what a drum cannot do is said", () => {
  assert.match(failure("hit(a, 0, 'Kick1' + 1)"), /Kick1 is a drum, so there are no steps to move it by: drum\(key\)/);
  assert.match(failure("hit(a, 0, drum(5))"), /MIDI key from 12 to 127/);
  assert.match(failure("hit(a, 0, 'Kikc1')"), /not a note of 12-TET.*did you mean "Kick1"/);
  assert.match(failure("hit(a, 0, drum(\"Snare\"))"), /not a General MIDI drum \(did you mean "Snar1"\?\)/);
  assert.match(failure("print(period(\"General MIDI drums\"))"), /drums, not degrees/);
  assert.match(failure("print('Kick1' < 40)"), /cannot compare drum with number/);
  assert.match(failure("print(list('Kick1'..'Clap'))"), /is a list, \[low, high\]/);
  assert.match(failure("print(nearest_chord(['Kick1'], { root: 0, ivs: [0] }, 'Kick2', 'Clap'))"), /not of drums/);
  assert.match(failure("", { tuning: "\"General MIDI drums\"" }), /names drums rather than a scale/);
});

test("two notes on one row are told apart by name, a drum and a note alike", () => {
  assert.match(failure("hit(a, 0, 'Kick1')\nhit(a, 0, 'D4')"), /two different notes on one row \((Kick1 and D4|D4 and Kick1)\)/);
  assert.match(failure("hit(a, 0, 'C4')\nhit(a, 0, note(\"D4\", G))"), /two different notes on one row/);
  // a drum over an ending wins, whichever is written first
  for (const body of ["keyoff(a, 0)\nhit(a, 0, 'Kick1')", "hit(a, 0, 'Kick1')\nkeyoff(a, 0)"]) {
    assert.equal(run(body).cells("a").get(0).note, drumNote(36));
  }
});

// ── a lane's and an instrument's own notation ──

test("a melody is read in its instrument's notation, else its lane's, else the song's", () => {
  const { cells } = run("melody(g, 0, \"E4:4 E#4:4\")\nmelody(l, 0, \"E4:4\")\nmelody(both, 0, \"E#4:4\")\nmelody(a, 0, \"E4:4\")", {
    lanes: "lane l { inst: A, notation: \"31-TET\" }\nlane both { inst: G, notation: \"31-TET\" }",
  });
  assert.equal(cells("g").get(0).note, fine(190, 4, 6));
  assert.equal(cells("g").get(4).note, fine(190, 4, 7));
  assert.equal(cells("l").get(0).note, fine(310, 4, 10));
  assert.equal(cells("both").get(0).note, fine(190, 4, 7), "the instrument's comes before the lane's");
  assert.equal(cells("a").get(0).note, fine(120, 4, 4));
});

test("a number, and so 'C4', is the song's pitch on every lane", () => {
  const { cells } = run("hit(g, 0, 'E4')\nhit(g, 4, 52)\nhit(g, 8, note(\"E4\", G))");
  assert.equal(cells("g").get(0).note, fine(120, 4, 4));
  assert.equal(cells("g").get(4).note, fine(120, 4, 4));
  assert.equal(cells("g").get(8).note, fine(190, 4, 6));
});

test("a pitch of another notation counts in its own steps", () => {
  assert.equal(said("note(\"E4\", G) + 1, 1 + note(\"E4\", G), note(\"E4\", G) - 6, note(\"E4\", G) - note(\"C4\", G)"), "E#4 E#4 C4 6");
  assert.equal(said("note(\"E4\", G) < note(\"F4\", g), note(76, G), note(\"C4\", G) == note(76, \"19-TET\"), note(\"C4\", G) == 'C4'"), "true C4 true false");
  assert.equal(said("max(note(\"E4\", G), note(\"F4\", G)), clamp(note(\"C6\", G), note(\"C4\", G), note(\"C5\", G)), sort([note(\"G4\", G), note(\"D4\", G)])"), "F4 C5 [D4, G4]");
  assert.equal(said("period(), period(G), degree(\"E#\", G), notes(\"C4 E#4\", G), midi(64, G)"), "12 19 7 [C4, E#4] E4");
  assert.match(failure("print('C4' - note(\"C4\", G))"), /the right of - must be a number, not pitch/);
  assert.match(failure("print(note(\"C4\", G) < note(\"C4\", \"31-TET\"))"), /19-TET and .* 31-TET: their steps cannot be reckoned together/);
  // the song's own notation, however it is named, is the song's: plain numbers
  assert.equal(said("type(note(\"C4\", \"12-TET\")), type(note(\"C4\", 120)), type(note(\"C4\", G))"), "number number pitch");
});

test("phrases transpose each note in its own notation, and give it back", () => {
  const { cells, lines } = run(`
    let P = stack(hit(a, 0, 'C4'), melody(g, 0, "C4:4 E4:4", ring: true))
    transpose(P, 5)
    print([c.note for c in cells(P, g)], cell(P, g, 4).note + 1)
    print([c.note for c in cells(invert(on(g, melody(g, 0, "E4:4", ring: true)), note("C4", G)))])
  `);
  assert.equal(cells("a").get(0).note, fine(120, 4, 5));
  assert.equal(cells("g").get(0).note, fine(190, 4, 5));
  assert.equal(cells("g").get(4).note, fine(190, 4, 11));
  assert.deepEqual(lines, ["[C4, E4] E#4", "[Ab3]"]);
  assert.match(failure("invert(melody(g, 0, \"E4:4\"), 'C4')"), /cannot be reckoned together/);
});

test("chords and lines are made in the notation their pitches are of", () => {
  assert.equal(said("nearest_chord(notes(\"C4 E4 G4\", G), { root: degree(\"F\", G), ivs: [0, 6, 11] }, note(\"G3\", G), note(\"C5\", G))"), "[C4, F4, A4]");
  const { lines } = run(`
    let L = chord_line([{ root: 0, ivs: [0, 6, 11] }], note("C4", G), note("C5", G), key: 1, per: 4)
    print(all(L, fn(p) => type(p) == "pitch" and p >= note("C4", G) and p <= note("C5", G)))
  `);
  assert.deepEqual(lines, ["true"]);
});

test("a layer takes a drum's key, so a kit can be made of any instruments", async () => {
  const src = `tml 2
song { title: "kit", bars: 1, tuning: "8-TET" }
instrument BD  { wave: "sine" }
instrument SN  { wave: "noise" }
instrument KIT { percussion: true, layers: [
  { inst: BD, notes: 'Kick1', fixed: 'E2' },
  { inst: SN, notes: ['Snar1', 'Snar2'] },
] }
lane k { inst: KIT }
melody(k, 0, "Kick1:4 Snar1:4 Clap:4 HHCls:4")
`;
  const { doc, report } = await buildProject(src, host);
  const kit = doc.instruments[report.slots.KIT];
  const sounding = (key) => kit.metaLayers.filter((l) => pitchInRange(drumNote(key), l.pitchStart, l.dLo, l.pitchEnd, l.dHi)).map((l) => l.instIdx & 0x3ff);
  const { BD, SN } = report.slots;
  assert.deepEqual([35, 36, 37, 38, 39, 40, 41].map(sounding), [[], [BD], [], [SN], [SN], [SN], []]);
  assert.equal(doc.instNotation(report.slots.KIT), GM_DRUM_NOTATION, "it plays only drums, so it is shown in them");
  assert.equal(doc.instNotation(BD), null);
});

// ── the project ──

test("the project says how each lane and instrument is spelled", async () => {
  const src = program("melody(g, 0, \"C4:4\")\nmelody(p, 0, \"C4:4\")\nhit(k, 0, 'Kick1')\nhit(k2, 0, 'C4')\nhit(k3, 0, 'Kick1')", {
    tuning: "{ name: \"Song\", edo: 29 }",
    decls: `
instrument K  { bank: 128, program: 0 }
instrument K2 { bank: 128, program: 0, name: "Tuned kit" }
instrument K3 { bank: 128, program: 0, name: "Quiet kit", notation: "follow" }
instrument P  { wave: "saw", notation: PELOG }
let PELOG = { name: "Pelog", cents: [0, 120, 270, 540, 670, 785, 950] }`,
    lanes: `
lane p { inst: P }
lane k { inst: K }
lane k2 { inst: K2 }
lane k3 { inst: K3 }
lane s { inst: A, notation: { name: "Slendro", cents: [0, 240, 480, 720, 960] } }
lane e { inst: A, notation: { name: "Pelog", cents: [0, 120, 270, 540, 670, 785, 950] } }`,
  });
  // (the demo's slots 1–3 stand in for the three kits)
  const { doc, report, score } = await buildProject(src, host);
  const at = (id) => score.lanes.find((l) => l.id === id).index;
  assert.equal(doc.instNotation(report.slots.G), 190);
  assert.equal(doc.instNotation(report.slots.K), GM_DRUM_NOTATION);
  assert.equal(doc.instNotation(report.slots.K2), null, "it plays a note, so it says nothing");
  assert.equal(doc.instNotation(report.slots.K3), "follow");
  assert.equal(doc.laneNotation(0, at("a")), null);
  // each custom notation once, in a slot of its own, the song's first
  const defs = parseNotaPayload(doc.projSections.find((s) => s.fourcc === "nota").payload);
  assert.deepEqual(defs.map((d) => [d.slot, d.name]), [[0, "Song"], [1, "Pelog"], [2, "Slendro"]]);
  assert.equal(doc.instNotation(report.slots.P), 0xfffe);
  assert.equal(doc.laneNotation(0, at("s")), 0xfffd);
  assert.equal(doc.laneNotation(0, at("e")), 0xfffe, "the same scale written out twice is one notation");
});

test("a program without any of it builds the sections it always did", async () => {
  const { doc } = await buildProject("tml 2\nsong { title: \"t\", bars: 1 }\ninstrument A { wave: \"sine\" }\nlane a { inst: A }\nhit(a, 0, 'C4')\n", host);
  assert.equal(doc.projSections.some((s) => ["INtn", "sLan", "nota"].includes(s.fourcc)), false);
});

test("a preview names each note in the notation it was written in", () => {
  const src = program("melody(g, 0, \"E#4:4\", ring: true)");
  const cap = captureCall(src, src.indexOf("melody("));
  const [, cell] = cap.lanes[0].cells[0];
  assert.equal(cell.noteName, "E#4");
  assert.equal(cell.of, undefined, "it crosses from the worker as plain data");
});

test("bad notations are refused by name; TML 1 has none of this", () => {
  assert.match(failure("", { lanes: "lane z { inst: A, notation: \"no such\" }" }), /"no such" is not a tuning Microtone knows/);
  assert.match(failure("", { lanes: "lane z { inst: A, notation: true }" }), /lane z's notation is a notation/);
  const v1 = (extra, body = "") => () => interpret(`tml 1\nsong { bars: 1 }\ninstrument A { wave: "sine"${extra} }\nlane a { inst: A }\n${body}\n`);
  assert.throws(v1(", notation: \"19-TET\""), /for tml 2/);
  assert.throws(v1("", "hit(a, 0, 'Kick1')"), /not a note of 12-TET/);
});
