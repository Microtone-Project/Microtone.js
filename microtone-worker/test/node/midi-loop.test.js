// What a looping MIDI comes back to its loop with (midi2taud.py _carry_over_loop): the
// rows of a loop are written for the first time through, and after the jump they follow
// the loop's own end — its held notes, its lane volumes, its tempo. Heard over two passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import { loadConverterRuntime, runConverter, CONVERTER_SOURCES } from "../../src/convert/convert-core.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
const sf2 = makeStereoSf2({ releases: true, level: 30000 });

const BEAT = 480;
const marker = (text) => [0xff, 0x01, text.length, ...[...text].map((c) => c.charCodeAt(0))];
const tempo = (bpm) => { const us = Math.round(6e7 / bpm); return [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255]; };
/** Events [[beat, bytes]…] as a MIDI, everything on program 4 ("letgo": keys under 60 hold). */
function midi(events, beats) {
  const vl = (n) => { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; };
  const t = [];
  let at = 0;
  const all = [[0, [0xc0, 4]], [0, [0xc1, 4]], ...events, [beats, [0xff, 0x2f, 0]]];
  all.map((e, i) => [Math.round(e[0] * BEAT), i, e[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .forEach(([tick, , bytes]) => { t.push(...vl(tick - at), ...bytes); at = tick; });
  const s = (x) => [...x].map((c) => c.charCodeAt(0));
  return Uint8Array.from([...s("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, BEAT >> 8, BEAT & 255, ...s("MTrk"), 0, 0, t.length >> 8, t.length & 255, ...t]);
}
const note = (ch, key, from, to, vel = 100) => [[to, [0x80 | ch, key, 0]], [from, [0x90 | ch, key, vel]]];
const convert = (events, beats, argv = []) => parseTaud(runConverter(py, {
  script: "midi2taud.py", argv: ["/in.mid", "/sf.sf2", "/out.taud", ...argv],
  inputs: [{ path: "/in.mid", bytes: midi(events, beats) }, { path: "/sf.sf2", bytes: sf2 }], output: "/out.taud", onLog: () => {},
}));
/** dB over the 60 ms from `t` seconds on. */
function listen(doc, seconds) {
  const engine = new TaudEngine();
  loadIntoEngine(engine, doc, 0);
  const { f32 } = renderSong(engine, seconds);
  return (t) => {
    const a = 2 * Math.round(t * 48000), n = 2 * 2880;
    let e = 0;
    for (let i = a; i < a + n; i++) e += (f32[i] ?? 0) ** 2;
    return 10 * Math.log10(e / n + 1e-12);
  };
}
/** A second lane, all but silent: a note on the first beat, so that nothing is trimmed. */
const TICK = note(1, 40, 0, 0.25, 1);
const LOOP = [[2, marker("loops")], [6, marker("loope")]];       // beats 2–6; 120 BPM, so 1–3 s and again from 3 s

test("a note that ends on the jump ends there, and the loop's own silence is silent", () => {
  const at = listen(convert([...LOOP, ...note(0, 40, 0, 1), ...note(0, 48, 5, 6)], 6), 8);
  assert.ok(at(2.8) > -40, "it sounds up to the jump");
  assert.ok(at(3.8) < at(2.8) - 50, `gone by the next beat (${at(3.8).toFixed(1)} dB)`);
  assert.ok(Math.abs(at(4.8) - at(2.8)) < 1, "and struck again in the next pass");
});

test("a note held over the jump goes on for the rest of its length", () => {
  const at = listen(convert([...LOOP, ...note(0, 40, 0, 1), ...note(0, 48, 5, 7), ...note(0, 40, 9, 10)], 10), 8);
  assert.ok(Math.abs(at(3.3) - at(2.8)) < 1, "half a second into the loop it still sounds");
  assert.ok(at(4.2) < at(2.8) - 50, "a beat in it was let go");
});

test("where the first time through a note is held over the loop's start, the loop's last note does not cut it", () => {
  const at = listen(convert([...LOOP, ...note(0, 48, 0, 4), ...note(0, 48, 5, 6), ...TICK], 6), 8);
  assert.ok(at(1.8) > at(0.5) - 1, "the first time: held through the start");
  assert.ok(at(3.9) < at(0.5) - 50, "the second: not there");
});

test("a song of one lane finds room for both halves of its jump", () => {
  const doc = convert([...LOOP, ...note(0, 40, 0, 1), ...note(0, 48, 3, 4), ...note(0, 48, 5, 5.5)], 6);
  const at = listen(doc, 8);
  for (const t of [1.2, 1.7, 2.2, 2.7]) assert.ok(Math.abs(Math.max(-60, at(t + 2)) - Math.max(-60, at(t))) < 3, `${t} s and a pass on: ${at(t).toFixed(1)}, ${at(t + 2).toFixed(1)} dB`);
});

test("--loop, the whole song: a last note that ends with it is let go", () => {
  const doc = convert([...note(0, 40, 0, 1), ...note(0, 48, 3, 4)], 4, ["--loop"]);
  const heard = listen(doc, 6);
  assert.ok(Math.abs(heard(2.2) - heard(0.2)) < 1, "its first note again");
  assert.ok(heard(3.2) < heard(0.2) - 45, "and then the rest, silent");
});

test("a lane volume and a tempo the loop changes are back at its start", () => {
  const cc7 = (v) => [0xb0, 7, v];
  const events = [...LOOP, ...TICK, [0, cc7(100)], ...note(0, 48, 2, 3), [4, cc7(30)], ...note(0, 48, 4, 5)];
  const at = listen(convert(events, 6), 8);
  assert.ok(at(1.2) - at(2.2) > 15, "loud, then soft");
  assert.ok(Math.abs(at(3.2) - at(1.2)) < 1, `as loud the second time (${(at(3.2) - at(1.2)).toFixed(1)} dB)`);
  // beats 2–4 at 120 BPM and 4–6 at 60: a pass is 1 + 2 s
  const t = listen(convert([...LOOP, ...TICK, [0, tempo(120)], [4, tempo(60)], ...note(0, 48, 2, 2.5), ...note(0, 48, 3, 3.5)], 6), 8);
  for (const s of [1.1, 1.6]) assert.ok(Math.abs(t(s + 3) - t(s)) < 1, `${s} s, a pass later: ${(t(s + 3) - t(s)).toFixed(1)} dB`);
});
