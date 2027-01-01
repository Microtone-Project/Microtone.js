// The zone maps and Advanced Edit's patch list (src/ui/zonemap.js): the window
// on the pitch axis, the notes marked along it, the zones' heights, what lights
// up while notes sound, the height the grip asks for, and the orders the list can be read in.
// The gestures themselves are driven in test/browser/advanced-smoke.html, the
// Zones tab with real sound in test/browser/zonelive-smoke.html.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PitchWindow, MIN_PITCH_SPAN, noteTicks, mapHeight, MAP_H, MAP_H_MIN, MAP_H_MAX, patchOrder, PATCH_SORTS,
  ZoneLive, paintZoneDots, volumeY, zoneSpan,
} from "../../src/ui/zonemap.js";

const EXT = { lo: 0x1000, hi: 0x9000 };
const span = (w) => w.hi - w.lo;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} is not ${b}`);

test("a zoom keeps the pitch under the pointer where it is", () => {
  const win = new PitchWindow();
  for (const at of [0.5, 0.3, 0.9]) {
    win.fit();
    const pitch = EXT.lo + at * span(EXT);
    for (let i = 0; i < 4; i++) win.zoom(1.5, at, EXT);
    const w = win.window(EXT);
    near(w.lo + at * span(w), pitch, `at ${at}`);
    near(span(w), span(EXT) / 1.5 ** 4, "span");
  }
});

test("zooming out lands on the fit, which follows the zones again", () => {
  const win = new PitchWindow();
  win.zoom(2, 0.2, EXT);
  assert.equal(win.zoomed, true);
  win.zoom(0.5, 0.8, EXT);
  assert.equal(win.zoomed, false);
  assert.deepEqual(win.window({ lo: 0, hi: 0x3000 }), { lo: 0, hi: 0x3000 });
  win.zoom(0.1, 0.5, EXT);
  assert.equal(win.zoomed, false, "there is nothing beyond the fit");
});

test("the window neither leaves the zones nor closes", () => {
  const win = new PitchWindow();
  win.zoom(4, 0.5, EXT);
  win.pan(win.window(EXT), 100, EXT);
  near(win.window(EXT).lo, EXT.lo, "scrolled to the low end");
  win.pan(win.window(EXT), -100, EXT);
  near(win.window(EXT).hi, EXT.hi, "scrolled to the high end");
  near(span(win.window(EXT)), span(EXT) / 4, "a scroll keeps the span");
  for (let i = 0; i < 100; i++) win.zoom(2, 0.5, EXT);
  near(span(win.window(EXT)), MIN_PITCH_SPAN, "narrowest");
  // zones narrower than that have a map all the same
  const tiny = { lo: 0x5000, hi: 0x5010 };
  win.fit();
  win.zoom(2, 0.5, tiny);
  assert.deepEqual(win.window(tiny), tiny);
});

test("a zoomed window stays among zones that an edit has made fewer", () => {
  const win = new PitchWindow();
  win.zoom(4, 1, EXT);
  const less = { lo: 0x1000, hi: 0x5000 };
  assert.deepEqual(win.window(less), { lo: 0x3000, hi: 0x5000 });
  assert.deepEqual(win.window({ lo: 0x4000, hi: 0x4800 }), { lo: 0x4000, hi: 0x4800 });
  assert.deepEqual(win.window(EXT), { lo: 0x7000, hi: 0x9000 }, "and is back when they are");
});

test("a pinch brings what was under the fingers along", () => {
  const win = new PitchWindow();
  win.pinch({ ...EXT }, 4, 0.5, 0.25, EXT);
  const w = win.window(EXT);
  near(w.lo + 0.25 * span(w), 0x5000, "the pitch between the fingers");
  near(span(w), span(EXT) / 4, "span");
});

test("a zone picked from the list is scrolled to only when it is out of sight", () => {
  const win = new PitchWindow();
  win.reveal(0x8000, 0x8100, EXT);
  assert.equal(win.zoomed, false, "the fit shows them all");
  win.zoom(8, 0, EXT); // $1000…$2000
  win.reveal(0x1f00, 0x2800, EXT);
  near(win.window(EXT).lo, 0x1000, "partly in sight: left alone");
  win.reveal(0x8000, 0x8100, EXT);
  let w = win.window(EXT);
  near((w.lo + w.hi) / 2, 0x8080, "in the middle");
  win.reveal(0x2000, 0x6000, EXT);
  w = win.window(EXT);
  near(w.lo, 0x2000, "a wider one from its low end");
  near(span(w), 0x1000, "at the zoom there was");
});

test("another instrument starts fitted, the same one keeps its window", () => {
  const win = new PitchWindow(), doc = {}, other = {};
  win.bind(doc, 3);
  win.zoom(2, 0.5, EXT);
  win.bind(doc, 3);
  assert.equal(win.zoomed, true);
  win.bind(doc, 4);
  assert.equal(win.zoomed, false);
  win.zoom(2, 0.5, EXT);
  win.bind(other, 4);
  assert.equal(win.zoomed, false);
});

test("the notes marked are octaves far out and semitones close in", () => {
  const labels = (win, w) => noteTicks(win, w).map((k) => k.label);
  assert.deepEqual(labels({ lo: 0x3000, hi: 0x6000 }, 100), ["C-2", "C-3", "C-4", "C-5"]);
  assert.deepEqual(labels({ lo: 0x5000, hi: 0x5400 }, 400), ["C-4", "C#4", "D-4", "D#4"]);
  // a zone open at both ends: no line where the notes have no names
  assert.ok(noteTicks({ lo: 0x20, hi: 0x10000 }, 800).every((k) => k.label !== "???"));
  for (const [win, w] of [[EXT, 900], [{ lo: 0x20, hi: 0x10000 }, 240], [{ lo: 0x5000, hi: 0x5100 }, 700]]) {
    const xs = noteTicks(win, w).map((k) => ((k.note - win.lo) / span(win)) * w);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 30 - 1e-6, "room for the names");
  }
});

const HEIGHTS = [MAP_H_MIN - 14, MAP_H - 14, 260, 333, MAP_H_MAX];
const zone = (volumeStart, volumeEnd) => ({ volumeStart, volumeEnd });

test("zones that follow each other in velocity touch, and the last ones reach the edges", () => {
  for (const h of HEIGHTS) {
    const Y = volumeY(h);
    const all = zoneSpan(zone(0, 63), Y);
    assert.deepEqual(all, { y: 0, h }, "every volume is the whole map");
    for (let k = 1; k < 64; k++) {
      const above = zoneSpan(zone(k, 63), Y), below = zoneSpan(zone(0, k - 1), Y);
      assert.equal(above.y, 0);
      // a zone of one step keeps its two pixels where the map is that low
      if (above.h > 2 && below.h > 2) assert.equal(above.y + above.h, below.y, `${h} px, split at ${k * 4}`);
      assert.ok(above.y + above.h >= below.y, "no gap");
    }
  }
  // 176‥183 under 184‥255
  const Y = volumeY(256);
  assert.deepEqual(zoneSpan(zone(46, 63), Y), { y: 0, h: 72 });
  assert.deepEqual(zoneSpan(zone(44, 45), Y), { y: 72, h: 8 });
});

test("a dot lies in the zone its volume plays", () => {
  const at = [];
  const ctx = { beginPath() {}, fill() {}, arc: (x, y) => at.push(y) };
  for (const h of HEIGHTS) {
    const Y = volumeY(h);
    for (let v = 0; v < 256; v++) {
      const audio = { getSoundingVoices: () => [{ struckNote: 0x5000, struckVol: v, samplePtr: 0, sampleLength: 1 }] };
      at.length = 0;
      paintZoneDots(ctx, "", new ZoneLive().read(audio, 1).dots, () => 50, Y, 100, h);
      if (at[0] === 3 || at[0] === h - 3) continue; // held whole at the edge
      const r = zoneSpan(zone(v >> 2, v >> 2), Y);
      assert.ok(at[0] >= r.y - 0.5 && at[0] <= r.y + r.h + 0.5, `${h} px, volume ${v}: ${at[0]} in ${r.y}+${r.h}`);
    }
  }
});

test("a dot stands where its note was struck", () => {
  let voices = [];
  const asked = [];
  const audio = { getSoundingVoices: (slot) => { asked.push(slot); return voices; } };
  const voice = (struckNote, struckVol) => ({ struckNote, struckVol, samplePtr: 64, sampleLength: 100 });
  const live = new ZoneLive();
  const dots = () => live.read(audio, 7).dots.map((d) => [d.note, d.vol]);
  voices = [voice(0x5000, 184), voice(0x6000, 20)];
  assert.deepEqual(dots(), [[0x5000, 184], [0x6000, 20]]);
  assert.deepEqual([...live.keys], ["64:100"]);
  const sig = live.sig;
  dots();
  assert.equal(live.sig, sig, "nothing struck, nothing painted");
  voices = [voice(0x6000, 20)]; // the other ended: the one left stays where it is
  assert.deepEqual(dots(), [[0x6000, 20]]);
  assert.notEqual(live.sig, sig);
  voices = [voice(0x6000, 90)];
  assert.deepEqual(dots(), [[0x6000, 90]], "struck again at another volume");
  voices = [];
  assert.deepEqual(dots(), []);
  assert.equal(live.sig, "");
  assert.ok(asked.every((s) => s === 7), "asked by the instrument that plays");
  assert.equal(live.read(null, 8).sig, "", "no sound yet");
});

test("the map is as tall as asked, with the grip in reach", () => {
  assert.equal(mapHeight(MAP_H, 600), MAP_H);
  assert.equal(mapHeight(5, 600), MAP_H_MIN);
  assert.equal(mapHeight(900, 600), 540);
  assert.equal(mapHeight(900, 40), MAP_H_MIN);
  assert.equal(mapHeight(900, 0), 900, "not laid out: nothing to fit");
  assert.equal(mapHeight(1e9, 0), MAP_H_MAX);
});

test("the list sorts without touching the patches", () => {
  const patch = (pitchStart, pitchEnd, volumeStart, volumeEnd, name) =>
    ({ pitchStart, pitchEnd, volumeStart, volumeEnd, dLo: 0, dHi: 0, name });
  const patches = [
    patch(0x6000, 0x6fff, 32, 63, "Snare 10"),
    patch(0x5000, 0x5fff, 32, 63, "snare 2"),
    patch(0x5000, 0x5fff, 0, 31, "Kick"),
    patch(0x6000, 0x6fff, 0, 31, "Snare 2"),
    patch(0x5000, 0x5fff, 0, 31, "Kick"),
  ];
  Object.freeze(patches);
  const by = (key) => patchOrder(patches, key, (p) => p.name);
  assert.deepEqual(by("number"), [0, 1, 2, 3, 4]);
  assert.deepEqual(by("pitch"), [2, 4, 1, 3, 0]);
  assert.deepEqual(by("velocity"), [2, 4, 3, 1, 0]);
  assert.deepEqual(by("sample"), [2, 4, 1, 3, 0], "10 after 2, capitals or none, then by pitch");
  // The sixteenths of §9.18 count.
  assert.deepEqual(patchOrder([{ ...patches[1], dLo: 0.5 }, patches[1]], "pitch", () => ""), [1, 0]);
  for (const key of PATCH_SORTS) assert.deepEqual([...by(key)].sort(), [0, 1, 2, 3, 4]);
});
