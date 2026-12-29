// The top bar (item 510, src/ui/topbar.js): the form it takes, and what its
// position and its two badges say. How it looks is topbar-smoke.html's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { startTopbar, writeText, kiloHertz, audioBadge, midiBadge } from "../../src/ui/topbar.js";
import { barsText, cueRowText } from "../../src/ui/barsbeats.js";
import en from "../../src/ui/lang/en.js";

const t = (key, params = {}) => {
  assert.ok(key in en, key);
  return Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), en[key]);
};

/** A bar whose one-line form needs `need` pixels of the `room` it has. */
function fakeBar(size) {
  const bar = { dataset: {}, measured: 0, lamp: { dataset: {}, textContent: "select" } };
  bar.querySelectorAll = (sel) => (assert.equal(sel, ".tb-lamp"), [bar.lamp]);
  bar.querySelector = (sel) => {
    assert.equal(sel, ".tb-spring");
    return { get offsetWidth() {
      bar.measured++;
      assert.equal(bar.dataset.rows, "1", "measured as one line, whatever it is now");
      return Math.max(0, (size.room - size.need) / 3);
    } };
  };
  return bar;
}

test("one line where it fits, two where it does not, and back", () => {
  const on = {};
  globalThis.window = { addEventListener: (name, fn) => { on[name] = fn; } };
  globalThis.document = {};
  try {
    const size = { room: 1500, need: 1370 };
    const bar = fakeBar(size);
    const refit = startTopbar(bar);
    assert.equal(bar.dataset.rows, "1");
    size.room = 1024; on.resize();
    assert.equal(bar.dataset.rows, "2");
    size.room = 1400; on.resize();
    assert.equal(bar.dataset.rows, "1");
    assert.equal(bar.lamp.dataset.text, "select");
    bar.lamp.textContent = "선택";
    size.need = 1390; refit(); // longer words: ten pixels left are not three springs
    assert.equal(bar.dataset.rows, "2");
    assert.equal(bar.lamp.dataset.text, "선택", "the lamp keeps room for the word it says now");
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test("the position: cues and rows in hexadecimal, bars padded so nothing moves", () => {
  assert.equal(cueRowText(0, 0), "$0000:00");
  assert.equal(cueRowText(0x1a, 0x3f), "$001A:3F");
  assert.equal(barsText({ bar: 1, beat: 1, sub: 1 }), "001.01.01");
  assert.equal(barsText({ bar: 128, beat: 12, sub: 4 }), "128.12.04");
});

test("the audio badge: the rate over the buffer, or over the browser", () => {
  assert.equal(kiloHertz(48000), "48 kHz");
  assert.equal(kiloHertz(44100), "44.1 kHz");
  assert.equal(kiloHertz(88200), "88.2 kHz");
  for (const none of [null, undefined, { running: false }]) {
    const b = audioBadge(none, t);
    assert.deepEqual([b.on, b.lines], [false, ["no audio", ""]]);
  }
  const web = audioBadge({ running: true, usingNative: false, outputRate: 48000, outputApi: null }, t);
  assert.deepEqual([web.on, web.lines], [true, ["48 kHz", "Web audio"]]);
  const native = audioBadge({ running: true, usingNative: true, outputRate: 44100, outputApi: "PulseAudio",
    native: { hello: { bufferFrames: 256 } } }, t);
  assert.deepEqual([native.on, native.lines], [true, ["44.1 kHz", "256 Smp"]]);
  assert.match(native.title, /\n44100 Hz · 256 Smp · PulseAudio$/, "the tooltip has the audio system too");
});

test("the MIDI badge: which kinds of device are open", () => {
  const say = (keyboards, surface) => { const b = midiBadge({ keyboards, surface }, t); return [b.on, b.text]; };
  assert.deepEqual(say(true, true), [true, "Kbd/Ctr"]);
  assert.deepEqual(say(false, true), [true, "Ctr"]);
  assert.deepEqual(say(true, false), [true, "Kbd"]);
  assert.deepEqual(say(false, false), [false, "–"]);
});

test("writeText keeps the text node a press landed on", () => {
  const node = { nodeType: 3, nextSibling: null, data: "no audio" };
  let replaced = 0;
  const el = {
    firstChild: node,
    get textContent() { return this.firstChild.data; },
    set textContent(s) { replaced++; this.firstChild = { ...node, data: s }; },
  };
  writeText(el, "48 kHz");
  assert.equal(el.firstChild, node);
  assert.equal(el.textContent, "48 kHz");
  assert.equal(replaced, 0);
});

test("the bar's keys, in the order they stand", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const bar = html.slice(html.indexOf('<header class="topbar"'), html.indexOf("</header>"));
  const ids = [...bar.matchAll(/\bid="(\w+)"/g)].map((m) => m[1]);
  const order = ["brandBtn", "follow", "octCtl", "firstBtn", "stopBtn", "cueBtn", "playBtn", "recBtn", "posWhere", "bpmCtl", "posBpm", "spdCtl",
    "selModeLamp", "scrubLamp", "undoBtn", "redoBtn", "newBtn", "openBtn", "importMidiBtn", "audioBadge", "midiBadge", "reloadBtn", "helpBtn"];
  assert.deepEqual(ids.filter((id) => order.includes(id)), order);
  for (const id of ["songSel", "langBtn", "themeBtn", "zoomCtl"]) assert.equal(ids.includes(id), false, id);
  // An icon alone is named by its title, so each has one.
  for (const [tag] of bar.matchAll(/<button[^>]*data-icon[^>]*>(?=<\/button>)/g)) assert.match(tag, /data-i18n-title="/, tag);
});
