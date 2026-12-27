// What midi2taud.py makes of a note's end, its zone, its place and its lane's volume where the
// grid of rows is coarser than the MIDI: heard, on a kit whose three zones are three pitches
// at three places (fixtures/sf2.js { kit }). Rows of 125 ms, ticks of 21 ms.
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
const sf2 = makeStereoSf2({ kit: true, level: 12000 });

const BEAT = 480;
const LEFT = 47, MIDDLE = 48, RIGHT = 60;                   // each zone's key at its own pitch
/** Events [[beat, bytes]…] as a MIDI at 120 BPM, on program 4, the kit. */
function midi(events, beats) {
  const vl = (n) => { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; };
  const t = [];
  let at = 0;
  [[0, [0xc0, 4]], ...events, [beats, [0xff, 0x2f, 0]]]
    .map((e, i) => [Math.round(e[0] * BEAT), i, e[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .forEach(([tick, , bytes]) => { t.push(...vl(tick - at), ...bytes); at = tick; });
  const s = (x) => [...x].map((c) => c.charCodeAt(0));
  return Uint8Array.from([...s("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, BEAT >> 8, BEAT & 255, ...s("MTrk"), 0, 0, t.length >> 8, t.length & 255, ...t]);
}
const note = (key, from, to, vel = 100) => [[to, [0x80, key, 0]], [from, [0x90, key, vel]]];
const cc = (beat, num, val) => [beat, [0xb0, num, val]];
const bend = (beat, semitones) => { const v = 8192 + semitones * 4096; return [beat, [0xe0, v & 127, v >> 7]]; };

/** The song's ears: level (dB), side (dB right over left) and tone (dB at a pitch) over [from, to) s. */
function listen(events, beats, seconds = beats / 2 + 0.5, argv = []) {
  const doc = parseTaud(runConverter(py, {
    script: "midi2taud.py", argv: ["/in.mid", "/sf.sf2", "/out.taud", "--rpb", "4", "--speed", "6", ...argv],
    inputs: [{ path: "/in.mid", bytes: midi(events, beats) }, { path: "/sf.sf2", bytes: sf2 }], output: "/out.taud", onLog: () => {},
  }));
  const engine = new TaudEngine();
  loadIntoEngine(engine, doc, 0);
  const { f32 } = renderSong(engine, seconds);
  const span = (a, b) => [Math.round(a * 48000), Math.round(b * 48000)];
  const power = (a, b, ch) => { let e = 0; const [i0, i1] = span(a, b); for (let i = i0; i < i1; i++) e += (f32[2 * i + ch] ?? 0) ** 2; return e / (i1 - i0) + 1e-12; };
  return {
    level: (a, b) => 10 * Math.log10(power(a, b, 0) + power(a, b, 1)),
    side: (a, b) => 10 * Math.log10(power(a, b, 1) / power(a, b, 0)),
    tone(hz, a, b) {
      const [i0, i1] = span(a, b);
      let re = 0, im = 0;
      for (let i = i0; i < i1; i++) {
        const x = (f32[2 * i] + f32[2 * i + 1]) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i - i0)) / (i1 - i0))), w = (2 * Math.PI * hz * i) / 48000;
        re += x * Math.cos(w); im += x * Math.sin(w);
      }
      return 10 * Math.log10((re * re + im * im) / (i1 - i0) ** 2 + 1e-12);
    },
  };
}
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got.toFixed(1)}, not ${want}`);

test("a note shorter than its row is let go inside it", () => {
  const h = listen([...note(MIDDLE, 0, 0.1), ...note(MIDDLE, 1, 2)], 3);      // 50 ms, in a row of 125
  assert.ok(h.level(0.01, 0.03) > -30, "it is struck");
  assert.ok(h.level(0.1, 0.125) < h.level(0.01, 0.03) - 40, `and gone before the row is (${h.level(0.1, 0.125).toFixed(1)} dB)`);
  assert.ok(h.level(0.9, 0.98) > -30, "a long one is held");
});

test("a delayed one too", () => {
  const h = listen([...note(MIDDLE, 0.0834, 0.17), ...note(MIDDLE, 1, 2)], 3);  // from 42 to 85 ms: two ticks in, for two
  assert.ok(h.level(0.05, 0.07) > -30, "it is struck");
  // (an envelope is heard a tick late, and glides over one: a key-off on the next row lasts to 167 ms)
  assert.ok(h.level(0.127, 0.145) < h.level(0.05, 0.07) - 30, "and let go in the same row");
});

test("a bent note sounds the zone of its key, at the bent pitch", () => {
  for (const [key, by, hz, not] of [[MIDDLE, -1, 500, 300], [59, 1, 500 * 2 ** (11 / 12), 700], [MIDDLE, -2, 500, 300]]) {
    const h = listen([bend(0, by), ...note(key, 0, 2)], 3);
    const bent = hz * 2 ** (by / 12);
    const got = h.tone(bent, 0.3, 0.8);
    assert.ok(got > h.tone(not * 2 ** ((by + (by > 0 ? -1 : 1)) / 12), 0.3, 0.8) + 30, `key ${key} bent ${by}: its own zone's pitch, ${got.toFixed(1)} dB`);
    assert.ok(got > h.tone(hz, 0.3, 0.8) + 20, "and not its unbent one");
    near(h.side(0.3, 0.8), 0, 1, "in its zone's place");
  }
});

test("a zone keeps its place, with the channel's pan or without", () => {
  const notes = [...note(RIGHT, 0, 0.9), ...note(MIDDLE, 1, 1.9), ...note(LEFT, 2, 2.9), ...note(MIDDLE, 3, 3.9), ...note(RIGHT, 4, 4.9)];
  for (const [what, set] of [["no pan set", []], ["the pan in the middle", [cc(0, 10, 64)]]]) {
    const h = listen([...set, ...notes], 5);
    const at = [0, 1, 2, 3, 4].map((b) => h.side(b / 2 + 0.1, b / 2 + 0.4));
    assert.ok(at[0] > 25 && at[4] > 25, `${what}: hard right (${at[0].toFixed(1)}, ${at[4].toFixed(1)} dB)`);
    assert.ok(at[2] < -25, `${what}: hard left (${at[2].toFixed(1)} dB)`);
    near(at[1], 0, 1, `${what}: the middle after the right`);
    near(at[3], 0, 1, `${what}: the middle after the left`);
  }
});

test("a pan moved under a held note moves it, and a swing quicker than the rows is its mean", () => {
  const h = listen([cc(0, 10, 20), ...note(MIDDLE, 0, 4), cc(2, 10, 108)], 5);
  assert.ok(h.side(0.2, 0.9) < -6, "left");
  assert.ok(h.side(1.2, 1.9) > 6, `then right (${h.side(1.2, 1.9).toFixed(1)} dB)`);
  // and a bend is not put out by a pan that moves on every row
  const pans = Array.from({ length: 12 }, (_, i) => cc(1 + i / 4, 10, 40 + 7 * i));
  const b = listen([cc(0, 10, 20), bend(0, 0), ...pans, bend(1.5, -2), ...note(MIDDLE, 0, 4)], 5);
  assert.ok(b.tone(500 * 2 ** (-2 / 12), 0.9, 1.7) > b.tone(500, 0.9, 1.7) + 20, "bent two semitones down");
  assert.ok(b.side(1.8, 1.95) > 3, "and moved right");
  const swing = Array.from({ length: 64 }, (_, i) => cc(i / 16, 10, i % 4 < 2 ? 127 : 0));   // 8 Hz, four moves a row
  const s = listen([...swing, ...note(MIDDLE, 0, 4)], 5);
  near(s.side(0.2, 1.9), 0, 2, "neither side");
});

test("a note struck inside a row has the volume set for it", () => {
  // the channel is turned down as the second note is struck, a third of a row in
  const h = listen([cc(0, 7, 127), ...note(MIDDLE, 0, 0.9), cc(1.0834, 7, 20), ...note(MIDDLE, 1.0834, 2)], 3);
  const later = h.level(0.75, 0.95);
  near(h.level(0.55, 0.61), later, 1.5, "as soft at once as later on");
  assert.ok(h.level(0.1, 0.4) > later + 25, "after a loud one");
});

test("a loop that comes back to a rest keeps the rest", () => {
  const marker = (text) => [0xff, 0x01, text.length, ...[...text].map((c) => c.charCodeAt(0))];
  // a pass of four beats, 2 s, the first of them silent
  const h = listen([[0, marker("loops")], [4, marker("loope")], ...note(MIDDLE, 1, 1.5), ...note(MIDDLE, 3, 3.5)], 4, 6);
  for (const pass of [0, 1, 2]) {
    for (const [t, sounds] of [[0.1, 0], [0.55, 1], [1.1, 0], [1.55, 1]]) {
      const got = h.level(2 * pass + t, 2 * pass + t + 0.1);
      assert.ok(sounds ? got > -30 : got < -60, `pass ${pass + 1}, ${t} s: ${got.toFixed(1)} dB`);
    }
  }
});

test("--quantise leaves a short note its length", () => {
  const h = listen([...note(MIDDLE, 0.04, 0.2), ...note(MIDDLE, 1, 2)], 3, 2, ["--quantise", "2"]);   // 80 ms, both ends nearest beat 0
  assert.ok(h.level(0.01, 0.06) > -30, "on the grid");
  assert.ok(h.level(0.055, 0.075) > h.level(0.01, 0.04) - 6, "as long as it was played");
  assert.ok(h.level(0.127, 0.145) < h.level(0.01, 0.04) - 30, "and no longer");
});
