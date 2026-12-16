// `sEdt` — a song's editor state (item 388, TAUD_FILE_FORMAT.md §9.21): the
// marker, what the transport counts in, and per-cue row highlights. What is
// pinned: the codec reads what it writes and keeps what it does not know (a
// longer fixed block, longer cue records); the document reads and writes it
// without an undo step, it survives a save, follows the cues through a
// structural edit and back through the undo, and goes with a removed song;
// the store reads a cue's highlights over the song's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  SONG_EDITOR_FOURCC, parseSongEditorSection, buildSongEditorSection, emptySongEditor,
  editorMarker, setEditorMarker, remapEditorCues, EDITOR_FLAG_BEATS,
} from "../../core/format/song-editor-section.js";
import { remapPatternsOp } from "../../src/doc/ops.js";
import { planInsertCue, planLengthenSong, planShortenSong, editorForPlan } from "../../src/doc/songrows.js";
import { UndoStack } from "../../src/doc/undo.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { encodeNameTable } from "../../src/doc/cleanup.js";
import { Store } from "../../src/ui/store.js";

const demo = fileURLToPath(new URL("../../assets/demo_projects/Daisy_bell.taud", import.meta.url));
const load = () => new Document(parseTaud(readFileSync(demo)));

test("the codec reads what it writes, and says nothing for an empty entry", () => {
  const e = emptySongEditor();
  setEditorMarker(e, 0x12345);
  e.fixed[0] |= EDITOR_FLAG_BEATS;
  e.cues.set(3, { pri: 3, sec: 12, rest: new Uint8Array(0) });
  e.cues.set(1, { pri: 0, sec: 0, rest: new Uint8Array(0) }); // says nothing: dropped
  const payload = buildSongEditorSection(new Map([[0, e], [2, emptySongEditor()]]));
  const back = parseSongEditorSection(payload);
  assert.deepEqual([...back.keys()], [0], "song 2 said nothing, so it is not written");
  const b = back.get(0);
  assert.equal(editorMarker(b), 0x12345);
  assert.ok(b.fixed[0] & EDITOR_FLAG_BEATS);
  assert.deepEqual([...b.cues.keys()], [3]);
  assert.equal(b.cues.get(3).pri, 3);
  assert.equal(b.cues.get(3).sec, 12);
  setEditorMarker(b, null);
  assert.equal(editorMarker(b), null);
  assert.equal(buildSongEditorSection(new Map()), null);
});

test("a newer writer's longer fixed block and cue records are kept", () => {
  // song 1: a 10-byte fixed block, 6-byte cue records
  const body = [10, 0, 1, 0, 0, 0, 7, 0, 0, 0, 0xaa, 0xbb, 1, 0, 6, 0, 4, 0, 2, 8, 0xcc, 0xdd];
  const payload = Uint8Array.from([1, body.length, 0, 0, 0, ...body]);
  const e = parseSongEditorSection(payload).get(1);
  assert.equal(editorMarker(e), 7);
  assert.equal(e.cueSize, 6);
  assert.deepEqual([...e.cues.get(4).rest], [0xcc, 0xdd]);
  assert.deepEqual([...buildSongEditorSection(new Map([[1, e]]))], [...payload], "rewritten byte for byte");
  // an entry that runs past the payload ends the walk, keeping what came before
  const cut = Uint8Array.from([...payload, 0, 99, 0, 0, 0, 1]);
  assert.deepEqual([...parseSongEditorSection(cut).keys()], [1]);
});

test("cue records follow a structural edit's cue map", () => {
  const e = emptySongEditor();
  e.cues.set(0, { pri: 3, sec: 12, rest: new Uint8Array(0) });
  e.cues.set(2, { pri: 6, sec: 24, rest: new Uint8Array(0) });
  setEditorMarker(e, 40);
  // a blank cue inserted at 1: 0 stays, 2 becomes 3
  const next = remapEditorCues(e, [0, -1, 1, 2]);
  assert.deepEqual([...next.cues.keys()].sort(), [0, 3]);
  assert.equal(next.cues.get(3).sec, 24);
  assert.equal(editorMarker(next), 40, "the marker stays where it was");
});

test("the document keeps it through a save, a cue insert and its undo, and a removed song", async () => {
  const doc = load();
  assert.equal(doc.songMarker(0), null);
  assert.equal(doc.setSongMarker(0, 17), true);
  assert.equal(doc.setSongMarker(0, 17), false, "nothing changed");
  doc.setTransportBeats(0, true);
  doc.setCueBeats(0, [1, 2], 3, 12);
  assert.deepEqual(doc.cueBeats(0, 2), { pri: 3, sec: 12 });
  assert.equal(doc.cueBeats(0, 0), null);

  const again = new Document(parseTaud(await doc.toBytes()));
  assert.ok(again.projSections.some((s) => s.fourcc === SONG_EDITOR_FOURCC));
  assert.equal(again.songMarker(0), 17);
  assert.equal(again.transportBeats(0), true);
  assert.deepEqual([...again.cueBeatsMap(0).keys()], [1, 2]);

  // a blank cue above cue 1: its highlights and cue 2's move down by one
  const undo = new UndoStack(again, () => {});
  const song = again.songs[0];
  const plan = planInsertCue(song, song.songMap().entries[1].startRow, true, {});
  undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, encodeNameTable(plan.pNam), null, undefined,
    { cueFrom: plan.cueFrom }));
  assert.deepEqual([...again.cueBeatsMap(0).keys()], [2, 3]);
  undo.undo();
  assert.deepEqual([...again.cueBeatsMap(0).keys()], [1, 2]);
  undo.redo();
  assert.deepEqual([...again.cueBeatsMap(0).keys()], [2, 3]);

  // the cue's own highlights clear back to the song's
  again.setCueBeats(0, [2, 3], 0, 0);
  assert.equal(again.cueBeatsMap(0).size, 0);
  assert.equal(again.songMarker(0), 17);

  again.removeSongEditor(0);
  assert.equal(again.songMarker(0), null);
});

test("the store: a cue's own highlights over the song's, each division on its own; the marker is the song's", () => {
  const store = new Store();
  store.doc = load();
  store.songIndex = 0;
  const song = store.beats();
  store.setCueBeats([1], 3, 0);
  assert.deepEqual(store.beatsAt(1), { pri: 3, sec: song.sec });
  assert.deepEqual(store.beatsAt(0), song);
  assert.deepEqual(store.beatsAt(-1), song);
  let heard = 0;
  store.on("marker", () => heard++);
  store.marker = 5;
  assert.equal(store.marker, 5);
  assert.equal(store.doc.songMarker(0), 5);
  store.marker = 5;
  assert.equal(heard, 1, "said once");
  store.transportBeats = true;
  assert.equal(store.doc.transportBeats(0), true);
});

test("Lengthen and Shorten song scale the row highlights and move the marker with the rows (item 423)", () => {
  const doc = load();
  const song = doc.songs[0];
  doc.meta.songMeta[0] = { ...(doc.meta.songMeta[0] ?? { notation: 120, name: "", composer: "", copyright: "" }), beatPri: 4, beatSec: 16 };
  doc.setCueBeats(0, [1], 3, 12);
  const at = song.songMap().entries[1].startRow + 5;
  doc.setSongMarker(0, at);
  const undo = new UndoStack(doc, () => {});
  const wide = doc.wideCells;
  const beats = () => ({ pri: doc.meta.songMeta[0].beatPri, sec: doc.meta.songMeta[0].beatSec });
  const run = (plan) => undo.apply(remapPatternsOp(0, plan.patterns, plan.cues, encodeNameTable(plan.pNam), null,
    plan.tickRate, editorForPlan(doc, 0, plan, beats()), plan.bpm, plan.numVoices));

  run(planLengthenSong(doc.songs[0], 2, { wide }));
  assert.deepEqual(beats(), { pri: 8, sec: 32 }, "the song's own, ×2");
  const own = [...doc.cueBeatsMap(0).values()];
  assert.ok(own.length >= 1 && own.every((b) => b.pri === 6 && b.sec === 24), "cue 1's own (and its parts'), ×2");
  assert.equal(doc.songMarker(0), at * 2, "the marker stays on its row's music");

  run(planShortenSong(doc.songs[0], 2, { wide, spill: false }));
  assert.deepEqual(beats(), { pri: 4, sec: 16 });
  assert.deepEqual([...doc.cueBeatsMap(0).values()].map((b) => [b.pri, b.sec]), [[3, 12]]);
  assert.equal(doc.songMarker(0), at);

  undo.undo();
  undo.undo();
  assert.deepEqual(beats(), { pri: 4, sec: 16 });
  assert.deepEqual(doc.cueBeats(0, 1), { pri: 3, sec: 12 });
  assert.equal(doc.songMarker(0), at);
});
