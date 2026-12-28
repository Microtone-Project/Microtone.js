// The Microtone Player's reading of where a song is (item 447): cues and
// rows, or bars and beats, counted as the tracker's top bar counts them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { songFacts } from "../../src/player/songfacts.js";
import { SongPosition } from "../../src/player/position.js";
import * as shared from "../../src/ui/barsbeats.js";
import * as surface from "../../src/ui/surface.js";

const demo = (name) => fileURLToPath(new URL(`../../assets/demo_projects/${name}`, import.meta.url));
const open = (name) => new Document(parseTaud(new Uint8Array(readFileSync(demo(name)))));
const positionOf = (doc) => new SongPosition(doc, 0, songFacts(doc, 0));

test("cues and rows are read in hex, as the grids write them", () => {
  const pos = positionOf(open("Huygens_clock.taud"));
  assert.deepEqual(pos.read(0x1a, 5, false), ["Cue", "$1A", "Row", "$05"]);
});

test("bars and beats run on across the cues, a part bar counting whole", () => {
  const doc = open("Huygens_clock.taud");
  const pos = positionOf(doc);
  const { pri, sec } = pos.beatsAt(0);
  const rows = doc.songs[0].songMap().entries[0].rowLimit;
  assert.deepEqual(pos.read(0, 0, true).slice(0, 3), ["Bar", "1", "Beat"]);
  assert.equal(pos.read(0, 0, true)[3], shared.beatText({ beat: 1, sub: 1 }, pri));
  assert.equal(pos.read(0, pri, true)[3], shared.beatText({ beat: 2, sub: 1 }, pri));
  assert.equal(pos.read(1, 0, true)[1], String(Math.ceil(rows / sec) + 1));
});

test("a cue in a metre of its own is counted in it, and moves the bars after it", () => {
  const doc = open("Huygens_clock.taud");
  const plain = positionOf(doc);
  const rows = doc.songs[0].songMap().entries[0].rowLimit;
  doc.setCueBeats(0, [0], 3, 6);
  const own = positionOf(doc);
  assert.deepEqual(own.beatsAt(0), { pri: 3, sec: 6 });
  assert.deepEqual(own.beatsAt(1), plain.beatsAt(1));
  assert.equal(own.read(0, 7, true)[1], "2");
  assert.equal(own.read(0, 7, true)[3], "1.2");
  assert.equal(own.read(1, 0, true)[1], String(Math.ceil(rows / 6) + 1));
});

test("the song says how it is counted, as the tracker saved it", () => {
  const doc = open("Huygens_clock.taud");
  doc.setTransportBeats(0, false);
  assert.equal(positionOf(doc).countsBeats, false);
  doc.setTransportBeats(0, true);
  assert.equal(positionOf(doc).countsBeats, true);
});

test("the surface and the player count with one function", () => {
  for (const name of ["barsBeats", "barsBefore"]) assert.equal(surface[name], shared[name]);
});

test("the player's beat pads the subdivision to its largest's digits", () => {
  assert.equal(shared.beatText({ beat: 1, sub: 1 }, 4), "1.1");
  assert.equal(shared.beatText({ beat: 1, sub: 1 }, 12), "1.01");
  assert.equal(shared.beatText({ beat: 3, sub: 9 }, 10), "3.09");
  assert.equal(shared.beatText({ beat: 3, sub: 10 }, 10), "3.10");
  assert.equal(shared.beatText({ beat: 2, sub: 7 }, 128), "2.007");
});
