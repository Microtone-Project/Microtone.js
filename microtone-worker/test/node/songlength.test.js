// Whether a song halts, and how long it plays until it does or has played
// everything once (src/convert/playorder.js songLength): read off its cells, and
// held here against the engine playing it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { songLength, walkSong } from "../../src/convert/playorder.js";
import { clockSeconds, clockText, noHaltWarning, offeredSeconds, renderSeconds } from "../../src/ui/songlength.js";
import { documentOf } from "../../tools/flowfuzz-play.mjs";

const demos = fileURLToPath(new URL("../../assets/demo_projects/", import.meta.url));
const RATE = 4000;                // the tick clock is the same at any rate, and a low one is quick

/** Where the engine stands around the end songLength gives: that it is still on
 *  the walk's last row just before, and just after has halted, or gone where the
 *  walk goes. */
function assertPlays(doc, name) {
  const { halts, seconds } = songLength(doc, 0), walk = walkSong(doc, 0), last = walk.steps.at(-1);
  const eng = new TaudEngine(RATE), out = new Uint8Array(1024);
  // Without its instruments: nothing sounds, and no tick is any longer.
  const silent = { sampleInstImage: null, ixmp: [], imix: [], lyrics: [], pitchExt: null, loops: null, releases: null, instMods: null };
  loadIntoEngine(eng, { ...doc.toRenderable(0), ...silent }, 0);
  eng.play(0);
  const ts = eng.playheads[0].trackerState;
  const play = (frames) => { for (; frames > 0 && eng.isPlaying(0); frames -= 512) eng.renderFrames(0, Math.min(frames, 512), out); };
  play(Math.floor(seconds * RATE) - 3);
  assert.deepEqual([eng.isPlaying(0), ts.cuePos, ts.rowIndex], [true, last.pos, last.row], `${name}: just before ${seconds} s`);
  play(6);
  if (halts) assert.equal(eng.isPlaying(0), false, `${name}: halted after ${seconds} s`);
  else if (walk.back !== null) {
    const to = walk.steps[walk.back];
    assert.deepEqual([eng.isPlaying(0), ts.cuePos, ts.rowIndex], [true, to.pos, to.row], `${name}: round again after ${seconds} s`);
  } else assert.ok(eng.isPlaying(0) && ts.cuePos > last.pos, `${name}: past its last cue after ${seconds} s`);
  return { halts, seconds };
}

const NOP = ["S", 0];
const OPS = { A: 0x0a, B: 0x0b, C: 0x0c, S: 0x1c, T: 0x1d };
/** A song of four lanes at speed 6 and 125 BPM: `patterns` {"row.lane": [[effect, argument], …]}, `cues`
 *  documentOf's, `absent` [cue, lane] pairs that have no pattern. */
function song(patterns, cues, absent = []) {
  const doc = documentOf({ speed: 6, bpm: 125, patterns: patterns.map(() => ({})), cues });
  patterns.forEach((cells, p) => {
    for (const [at, [one, two = NOP]] of Object.entries(cells)) {
      const [row, lane] = at.split(".").map(Number), c = doc.songs[0].patterns[p * 4 + lane][row];
      [c.effect, c.effectArg] = [OPS[one[0]], one[1]];
      if (two !== NOP) [c.effect2, c.effectArg2] = [OPS[two[0]], two[1]];
    }
  });
  for (const [cue, lane] of absent) doc.songs[0].cues[cue][lane] |= 0x7fff;
  return doc;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} s, not ${b}`);
const ROW = 6 * 0.02;

test("the demo songs last as long as they are said to", () => {
  for (const name of readdirSync(demos).filter((f) => f.endsWith(".taud"))) {
    const { halts } = assertPlays(new Document(parseTaud(readFileSync(demos + name))), name);
    assert.equal(halts, name !== "Temjin_speaki.taud", name);
  }
});

test("a song that halts lasts until it does; one that loops, once through", () => {
  const halting = assertPlays(song([{}, {}], [[0, 8, null], [1, 4, ["halt"]]]), "halt");
  assert.equal(halting.halts, true);
  near(halting.seconds, 12 * ROW);
  // An intro of 8 rows, then 4 for ever: both once.
  const loop = assertPlays(song([{}, {}], [[0, 8, null], [1, 4, ["jump", 1]]]), "loop");
  assert.equal(loop.halts, false);
  near(loop.seconds, 12 * ROW);
  // Without a word at the end the engine plays on, through cues with nothing in them.
  const open = assertPlays(song([{}], [[0, 8, null]]), "no halt");
  assert.equal(open.halts, false);
  near(open.seconds, 8 * ROW);
});

test("only a song with neither a halt nor a way back is warned of, by the cue it runs out of", () => {
  const openAt = (patterns, cues) => songLength(song(patterns, cues), 0).openAt;
  assert.equal(openAt([{}, {}], [[0, 8, null], [1, 4, ["halt"]]]), null, "a halt");
  assert.equal(openAt([{}, {}], [[0, 8, null], [1, 4, ["jump", 0]]]), null, "a loop");
  assert.equal(openAt([{ "3.0": [["B", 0]] }], [[0, 8, null]]), null, "a loop by a jump on a row");
  assert.equal(openAt([{}, {}, {}], [[0, 8, null], [1, 4, null], [2, 4, null]]), 2);
  assert.equal(openAt([{}, {}, {}], [[0, 8, null], [1, 4, ["skip", 6]], [2, 4, ["halt"]]]), 1, "past a halt it never comes to");
  assert.equal(noHaltWarning({ halts: true, seconds: 9, openAt: null }), "");
  assert.match(noHaltWarning({ halts: false, seconds: 9, openAt: 26 }), /no HALT.*cue \$1A/);
});

test("what a dialog offers and renders", () => {
  const halts = { halts: true, seconds: 90.5 }, loops = { halts: false, seconds: 90.5 }, endless = { halts: false, seconds: Infinity };
  assert.deepEqual([offeredSeconds(halts, 600), renderSeconds(halts, 600)], [90.5, 91.5], "a halt ends the render itself");
  assert.deepEqual([offeredSeconds(halts, 60), renderSeconds(halts, 60)], [60, 60]);
  assert.deepEqual([offeredSeconds(loops, 600), renderSeconds(loops, 600)], [90.5, 90.5]);
  assert.deepEqual([offeredSeconds(loops, 600, 200), offeredSeconds(loops, 60, 200), offeredSeconds(endless, 600)], [200, 60, 600]);
});

test("a song that comes to a cue again at another speed has not come round", () => {
  // The B waits for tick 4: there at speed 6, over before it at speed 3.
  const doc = song([{ "0.0": [["S", 0xd400], ["B", 2]] }, {}, { "0.0": [["A", 0x0300]], "1.0": [["B", 0]] }],
    [[0, 4, null], [1, 4, ["halt"]], [2, 4, null]]);
  assert.equal(assertPlays(doc, "twice").halts, true);
});

test("the clock follows tempo slides, delays and the speed", () => {
  const cases = {
    "a slide of the tempo": [{ "1.0": [["T", 0x0013]], "3.1": [["T", 0x000f]] }],
    "two on one row": [{ "1.0": [["T", 0x001f]], "1.1": [["T", 0x0004]] }],
    "a slide from tick 3 on": [{ "1.0": [["S", 0xd300], ["T", 0x0015]] }],
    "a slide down to the slowest": [{ "0.0": [["T", 0x0400]], "1.0": [["T", 0x000f]] }],
    "a slide of nothing at 500 BPM": [{ "0.0": [["T", 0xffdc]], "2.0": [["T", 0x0000]] }],
    "a slide and a row delay": [{ "1.0": [["T", 0x0012]], "1.1": [["S", 0xe300]] }],
    "a fine delay": [{ "1.0": [["S", 0x6300]], "1.2": [["S", 0x6200]], "2.0": [["T", 0x0011]] }],
    "a lower speed on tick 4": [{ "1.0": [["S", 0xd400], ["A", 0x0200]] }],
    "a higher speed on tick 4": [{ "1.0": [["S", 0xd400], ["A", 0x0900]], "1.1": [["T", 0x0012]] }],
    "a tempo on tick 2": [{ "1.0": [["S", 0xd200], ["T", 0x6400]] }],
  };
  for (const [name, patterns] of Object.entries(cases)) assertPlays(song(patterns, [[0, 6, ["halt"]]]), name);
});

test("a lane's tempo slide goes on through a cue where the lane has no pattern, as the engine has it", () => {
  const slide = [{ "3.3": [["T", 0x0011]] }, {}], cues = [[0, 4, null], [1, 8, ["halt"]]];
  const cut = assertPlays(song(slide, cues), "a pattern"), on = assertPlays(song(slide, cues, [[1, 3]]), "none");
  assert.ok(on.seconds < cut.seconds - 0.01);
});

test("random tangles of jumps, loops, delays, speeds and tempi last as long as the engine plays them", () => {
  let seed = 20261227;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const some = [
    () => ["A", (1 + rnd(9)) << 8], () => ["T", rnd(32)], () => ["T", (40 + rnd(200)) << 8], () => ["B", rnd(3)],
    () => ["C", rnd(8)], () => ["S", 0xb000 | (rnd(4) << 8)], () => ["S", 0xe000 | (rnd(4) << 8)], () => ["S", 0x6000 | (rnd(6) << 8)],
  ];
  const seen = { halts: 0, not: 0 };
  for (let n = 0; n < 300; n++) {
    const patterns = [0, 1, 2].map(() => Object.fromEntries(Array.from({ length: rnd(6) }, () => {
      const cell = [some[rnd(some.length)]()];
      if (rnd(3) === 0) cell.unshift(["S", 0xd000 | ((1 + rnd(7)) << 8)]);
      return [`${rnd(8)}.${rnd(3)}`, cell];
    })));
    const doc = song(patterns, [[0, 8, null], [1, 8, rnd(2) ? null : ["back", 1]], [2, 8, ["halt"]]]);
    if (songLength(doc, 0).seconds > 120) continue;
    seen[assertPlays(doc, `${n}: ${JSON.stringify(patterns)}`).halts ? "halts" : "not"]++;
  }
  assert.ok(seen.halts > 50 && seen.not > 50, JSON.stringify(seen));
});

test("a song nobody could hear the end of is given up", () => {
  // Four loops inside each other, each sixteen times round.
  const loops = Object.fromEntries(Array.from({ length: 4 }, (_, k) => [`${k}.${k}`, [["S", 0xbf00]]]));
  const doc = song([loops], [[0, 8, ["halt"]]]);
  assert.equal(songLength(doc, 0).halts, true, "70,000 rows are not too many");
  assert.deepEqual(songLength(doc, 0, { limit: 600 }), { halts: false, seconds: Infinity, openAt: null });
});

test("a length is written as a clock has it, and read back", () => {
  for (const [s, text] of [[0, "0:00"], [7, "0:07"], [187, "3:07"], [3723, "1:02:03"], [59.96, "1:00"]]) assert.equal(clockText(s), text);
  assert.equal(clockText(187.24, true), "3:07.2");
  assert.equal(clockText(59.96, true), "1:00");
  for (const [text, s] of [["3:07", 187], [" 3:07.5 ", 187.5], ["1:02:03", 3723], ["90", 90], ["0:90", 90]]) assert.equal(clockSeconds(text), s);
  for (const text of ["", "abc", "3:", ":30", "-5", "1:2:3:4"]) assert.ok(Number.isNaN(clockSeconds(text)), text);
});
