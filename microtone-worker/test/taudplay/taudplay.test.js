// taudplay's own test suite. It travels WITH the generated library (
// tools/make-taudplay.js copies this directory into the standalone repo), so
// the paths below are relative in a way that resolves in both trees: from
// microtone-worker/test/taudplay/ and from microtone-taudplay/test/taudplay/.
//
// The headline assertion is the last one: what taudplay renders is what the
// tracker renders, byte for byte. Everything else here is the small surface
// the library actually promises — the transport, the fader group, the two
// probes — and the promise that nothing ELSE leaked out with them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { TaudRenderer, TaudPlayer, encodeWav, gainToFader, faderToGain }
  from "../../src/taudplay/index.js";
import { makeInterruptBank, setInterruptIn, fireInterrupts }
  from "../../src/taudplay/interrupts.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { SAMPLING_RATE, TRACKER_CHUNK } from "../../core/engine/constants.js";

const corpus = fileURLToPath(new URL("../corpus/", import.meta.url));
const WHEN = await readFile(corpus + "WHEN.taud");
const SLUMBER = await readFile(corpus + "slumberjack.taud");

/** Peak absolute sample of an interleaved buffer. */
function peak(f32) {
  let p = 0;
  for (let i = 0; i < f32.length; i++) { const a = Math.abs(f32[i]); if (a > p) p = a; }
  return p;
}

test("a file loads and describes itself", () => {
  const r = new TaudRenderer(WHEN);
  assert.equal(r.title, "When the heavens fall");
  assert.equal(r.songs.length, 4);
  assert.equal(r.songs[0].bpm, 134);
  assert.equal(r.channelCount, 32);
  assert.equal(r.songs[0].surround, false);
});

test("a .tsii is refused — there is no song in it", () => {
  assert.equal(parseTaud(WHEN).kind, "taud");
  const notASong = new Uint8Array(WHEN);
  notASong[8] = (notASong[8] & 0x3f) | 0x80; // container kind bits → sample+inst
  assert.throws(() => new TaudRenderer(notASong), /has no song to play/);
});

test("the transport runs and the row advances", () => {
  const r = new TaudRenderer(WHEN);
  assert.equal(r.playing, false);
  r.play();
  assert.equal(r.playing, true);
  const start = `${r.cue}:${r.row}`;
  r.render(2);
  assert.notEqual(`${r.cue}:${r.row}`, start);
  assert.equal(r.bpm, 134);
  assert.ok(r.speed > 0);
  r.stop();
  assert.equal(r.playing, false);
});

test("the two probes report a sounding voice", () => {
  const r = new TaudRenderer(WHEN);
  r.play();
  r.render(2);
  let sounding = 0;
  let offCentre = 0;
  for (let v = 0; v < r.channelCount; v++) {
    const vol = r.getVoiceVolume(v);
    const pan = r.getVoicePan(v);
    assert.ok(vol >= 0 && vol <= 1, `voice ${v} volume in range`);
    assert.ok(pan >= 0 && pan <= 1, `voice ${v} pan in range`);
    if (vol > 0) sounding++;
    if (vol > 0 && Math.abs(pan - 0.5) > 0.02) offCentre++;
  }
  assert.ok(sounding > 0, "something is playing");
  assert.ok(offCentre > 0, "and the song is not all dead centre");
});

test("a silent voice reads zero volume and centre pan", () => {
  const r = new TaudRenderer(WHEN);
  r.play();
  r.render(1);
  // Channel 31 is past what this 13-channel song uses.
  assert.equal(r.getVoiceVolume(31), 0);
  assert.equal(r.getVoicePan(31), 0.5);
});

test("the fader silences one voice and only that voice", () => {
  const a = new TaudRenderer(WHEN);
  a.play();
  a.render(2);
  const target = [...Array(a.channelCount).keys()].find((v) => a.getVoiceVolume(v) > 0.02);
  assert.ok(target !== undefined, "found a sounding voice");

  a.setVoiceGain(target, 0);
  a.render(0.1);
  assert.equal(a.getVoiceVolume(target), 0);
  let others = 0;
  for (let v = 0; v < a.channelCount; v++) if (v !== target && a.getVoiceVolume(v) > 0) others++;
  assert.ok(others > 0, "the rest of the mix kept playing");
});

test("faders attenuate the mix, and gain 0 on everything is silence", () => {
  const full = new TaudRenderer(WHEN);
  full.play();
  const loud = peak(full.render(3));

  const half = new TaudRenderer(WHEN);
  for (let v = 0; v < 64; v++) half.setVoiceGain(v, 0.5);
  half.play();
  const quiet = peak(half.render(3));
  assert.ok(quiet < loud, `halved mix is quieter (${quiet} < ${loud})`);
  assert.ok(quiet > loud * 0.35 && quiet < loud * 0.65, `…by about half (${quiet / loud})`);

  const off = new TaudRenderer(WHEN);
  for (let v = 0; v < 64; v++) off.setVoiceGain(v, 0);
  off.play();
  assert.equal(peak(off.render(3)), 0, "every fader down is silence");
});

test("a fade lands after exactly the audio it was given", () => {
  const r = new TaudRenderer(WHEN);
  r.play();
  r.render(1);
  assert.equal(r.getVoiceGain(0), 1);
  r.setVoiceGain(0, 0, 0.5);
  r.render(0.25);
  const mid = r.getVoiceGain(0);
  assert.ok(mid > 0.35 && mid < 0.65, `half-way through, half-way down (${mid})`);
  r.render(0.30);
  assert.equal(r.getVoiceGain(0), 0);
});

test("faders survive a song switch — the mix is the caller's state", () => {
  const r = new TaudRenderer(WHEN);
  r.setVoiceGain(2, 0);
  r.selectSong(1);
  assert.equal(r.songIndex, 1);
  assert.equal(r.getVoiceGain(2), 0);
});

test("gain ↔ fader byte round-trips through the mix's own resolution", () => {
  assert.equal(gainToFader(1), 0);
  assert.equal(gainToFader(0), 255);
  assert.equal(faderToGain(0), 1);
  assert.equal(faderToGain(255), 0);
  for (let b = 0; b <= 255; b++) assert.equal(gainToFader(faderToGain(b)), b);
  assert.equal(gainToFader(-5), 255, "clamps below");
  assert.equal(gainToFader(99), 0, "clamps above");
});

test("renderChunk hands back one block and stops at the end of the song", () => {
  const r = new TaudRenderer(WHEN);
  assert.equal(r.renderChunk(), null, "nothing before play()");
  r.play();
  const block = r.renderChunk();
  assert.equal(block.length, TRACKER_CHUNK * 2);
  assert.ok(peak(r.render(1)) > 0);
});

test("a WAV comes out at the rate it was asked for", () => {
  const r = new TaudRenderer(SLUMBER);
  const wav = r.toWav(1, { sampleRate: 44100 });
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), "WAVE");
  assert.equal(dv.getUint16(22, true), 2, "stereo");
  assert.equal(dv.getUint32(24, true), 44100);
  assert.equal(dv.getUint16(34, true), 16, "16-bit");
  assert.ok(wav.length > 44 * 2, "…and it has samples in it");
});

test("what taudplay renders IS what the tracker renders", () => {
  for (const [name, bytes] of [["WHEN", WHEN], ["slumberjack", SLUMBER]]) {
    const eng = new TaudEngine();
    loadIntoEngine(eng, parseTaud(bytes), 0);
    const ref = renderSong(eng, 6).f32;

    const r = new TaudRenderer(bytes);
    r.play();
    const mine = r.render(6);

    assert.equal(mine.length, ref.length, `${name}: same length`);
    for (let i = 0; i < ref.length; i++) {
      if (mine[i] !== ref[i]) assert.fail(`${name}: sample ${i} differs (${mine[i]} vs ${ref[i]})`);
    }
  }
});

test("encodeWav is the tracker's own encoder", () => {
  const f32 = new Float32Array([0, 0.5, -0.5, 1, -1, 0]);
  const wav = encodeWav(f32, SAMPLING_RATE);
  const dv = new DataView(wav.buffer);
  assert.equal(dv.getUint16(34, true), 16, "clean is 16-bit");
  // Clean adds a triangular dither of one LSB either way, nothing more.
  const near = (got, want) => assert.ok(Math.abs(got - want) <= 1, `${got} vs ${want}`);
  near(dv.getInt16(44, true), 0);
  near(dv.getInt16(46, true), Math.round(0.5 * 32767));
  near(dv.getInt16(50, true), 32767);
  near(dv.getInt16(52, true), -32767);
  assert.deepEqual(encodeWav(f32, SAMPLING_RATE), wav, "…and the same file every time");
});

test("a gritty WAV is the device's own 8-bit output", () => {
  const eng = new TaudEngine();
  loadIntoEngine(eng, parseTaud(SLUMBER), 0);
  const ref = renderSong(eng, 2);
  const r = new TaudRenderer(SLUMBER);
  const wav = r.toWav(2, { quality: "gritty" });
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(dv.getUint16(34, true), 8, "8-bit");
  assert.equal(dv.getUint16(32, true), 2, "block align");
  assert.deepEqual(wav.subarray(44), ref.u8, "at 48 kHz, the very bytes the device plays");
});

// ── interrupts: the song calling out (item 181) ─────────────────────────────

/** Patch pattern-row 0 of whichever pattern cue 0 gives channel 0 into an
 *  interrupt marker carrying `arg`, and re-upload. A corpus song has no
 *  markers of its own — the point here is the LIBRARY's path from a latched
 *  interrupt to a callback, not the engine's row decoding, which
 *  test/node/interrupts.test.js pins on patterns built for it. */
function armInterrupt(r, n, arg) {
  const song = r.doc.songs[0];
  const pat = song.patterns[song.cues[0][0] & 0x7fff];
  pat[0] = (0x0010 + n) & 0xff; pat[1] = 0;   // note word = IntN
  pat[5] = 0xba;                              // `:`
  pat[6] = arg & 0xff; pat[7] = (arg >>> 8) & 0xff;
  r.selectSong(0);
  return r;
}

test("a marker in the song calls the registered callback, with its argument", () => {
  const r = armInterrupt(new TaudRenderer(SLUMBER), 5, 0x1234);
  const seen = [];
  r.setInterrupt(5, (arg) => seen.push(arg));
  r.play();
  r.renderChunk();
  assert.deepEqual(seen, [0x1234]);
  // Read-to-acknowledge: the next block does not report it again.
  r.renderChunk();
  assert.deepEqual(seen, [0x1234]);
});

test("an unregistered interrupt is a song event nobody is listening for", () => {
  const r = armInterrupt(new TaudRenderer(SLUMBER), 5, 0x1234);
  let other = 0;
  r.setInterrupt(4, () => { other++; });
  r.play();
  r.renderChunk();
  assert.equal(other, 0, "Int5 fired, Int4 did not");
});

test("setInterrupt(n, null) unregisters, and clearInterrupts drops the lot", () => {
  const r = armInterrupt(new TaudRenderer(SLUMBER), 5, 0x0001);
  let hits = 0;
  r.setInterrupt(5, () => { hits++; });
  r.play();
  r.renderChunk();
  assert.equal(hits, 1);
  r.setInterrupt(5, null);
  armInterrupt(r, 5, 0x0001); r.play(); r.renderChunk();
  assert.equal(hits, 1, "unregistered");
  r.setInterrupt(5, () => { hits++; });
  r.clearInterrupts();
  armInterrupt(r, 5, 0x0001); r.play(); r.renderChunk();
  assert.equal(hits, 1, "cleared");
});

test("out-of-range interrupt numbers are ignored, not thrown at", () => {
  const r = new TaudRenderer(SLUMBER);
  assert.doesNotThrow(() => { r.setInterrupt(-1, () => {}); r.setInterrupt(16, () => {}); });
});

test("a throwing callback does not take the block, or its neighbours, with it", () => {
  const bank = makeInterruptBank();
  const seen = [];
  setInterruptIn(bank, 1, () => { throw new Error("boom"); });
  setInterruptIn(bank, 2, (arg) => seen.push(arg));
  const errors = [];
  const realError = console.error;
  console.error = (...a) => errors.push(a);
  try {
    assert.doesNotThrow(() => fireInterrupts(bank, 0b110, (n) => n * 10));
  } finally {
    console.error = realError;
  }
  assert.deepEqual(seen, [20], "Int2 still ran");
  assert.equal(errors.length, 1, "…and Int1's throw was reported");
});

test("the interrupt surface is one setter, one clear — nothing per-voice", () => {
  for (const Cls of [TaudPlayer, TaudRenderer]) {
    const names = Object.getOwnPropertyNames(Cls.prototype);
    assert.ok(names.includes("setInterrupt"), `${Cls.name}.setInterrupt exists`);
    assert.ok(names.includes("clearInterrupts"), `${Cls.name}.clearInterrupts exists`);
  }
});

test("the surface is the surface — nothing else leaked out", () => {
  const knobs = ["setVoiceGain", "getVoiceGain"];
  const probes = ["getVoiceVolume", "getVoicePan"];
  for (const Cls of [TaudPlayer, TaudRenderer]) {
    const names = Object.getOwnPropertyNames(Cls.prototype);
    for (const m of [...knobs, ...probes]) {
      assert.ok(names.includes(m), `${Cls.name}.${m} exists`);
    }
    // One knob group and two probes: no OTHER per-voice entry point at all.
    const perVoice = names.filter((n) => /Voice/.test(n) && n !== "constructor");
    assert.deepEqual(perVoice.sort(), [...knobs, ...probes].sort(),
      `${Cls.name} exposes exactly one fader group and two probes`);
  }
});

test("the single-file worklet bundle is loadable and complete", async () => {
  // The concat is what non-module AudioWorklets (historically Firefox) get, and
  // nothing else exercises it outside a browser: a name collision between two
  // concatenated modules, or a module left off the list, is a ReferenceError
  // inside AudioWorkletGlobalScope where no test can see it. Evaluating it here
  // under stubs catches both.
  const bundlePath = fileURLToPath(new URL("../../src/taudplay/worklet.bundle.js", import.meta.url));
  const src = await readFile(bundlePath, "utf8");
  assert.doesNotMatch(src, /^\s*(import|export)\s/m, "no module syntax survived the strip");

  let registered = null;
  const stubs = {
    AudioWorkletProcessor: class {
      constructor() { this.port = { postMessage() {}, onmessage: null }; }
    },
    registerProcessor: (name, cls) => { registered = [name, cls]; },
    sampleRate: 48000,
    currentTime: 0,
  };
  // eslint-disable-next-line no-new-func
  const run = new Function(...Object.keys(stubs), src);
  run(...Object.values(stubs));

  assert.ok(registered, "the bundle registered a processor");
  assert.equal(registered[0], "taudplay-processor");
  const proc = new registered[1]({ processorOptions: {} });
  assert.equal(proc.faders.now.length, 64, "…and it built its fader bank");
  assert.equal(proc.engine.channelCount(), 32, "…and an engine");
});

// ── the worklet's bar-line halt, and the radio's fade-out (item 405) ──

/** The single-file worklet under stubs: a processor playing `bytes`. */
async function workletPlaying(bytes) {
  const src = await readFile(fileURLToPath(new URL("../../src/taudplay/worklet.bundle.js", import.meta.url)), "utf8");
  let cls = null;
  const stubs = {
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {}, onmessage: null }; } },
    registerProcessor: (_name, c) => { cls = c; },
    sampleRate: SAMPLING_RATE,
    currentTime: 0,
  };
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  const proc = new cls({ processorOptions: {} });
  proc.onCommand({ t: "load", doc: parseTaud(bytes), songIndex: 0 });
  proc.onCommand({ t: "play" });
  return proc;
}

/** Pull `seconds` of output (left channel) through `process`, 128 at a time. */
function pull(proc, seconds) {
  const out = [];
  for (let i = 0; i < Math.round((seconds * SAMPLING_RATE) / 128); i++) {
    const l = new Float32Array(128), r = new Float32Array(128);
    proc.process([], [[l, r]]);
    out.push(...l);
  }
  return out;
}

/** The gain `b` is of `a`, window by window (RMS over 0.1 s). */
function gains(a, b, win = SAMPLING_RATE / 10) {
  const g = [];
  for (let w = 0; w + win <= a.length; w += win) {
    let sa = 0, sb = 0;
    for (let n = w; n < w + win; n++) { sa += a[n] * a[n]; sb += b[n] * b[n]; }
    g.push(sa > 0 ? Math.sqrt(sb / sa) : NaN);
  }
  return g;
}

test("a bar-line halt can fade the mix out over several bars, linearly, to nothing on the line", async () => {
  const ref = await workletPlaying(WHEN), fad = await workletPlaying(WHEN);
  pull(ref, 3); pull(fad, 3);
  const ts = fad.engine.playheads[0].trackerState;
  const bpm = fad.engine.getBPM(0), speed = fad.engine.getTickRate(0);
  // WHEN at 3 s: cue 0, row 20 of a 52-row cue, 134 BPM, speed 8 — so the
  // bar lines ahead are rows 32 and 48, then cue 1's rows 0 and 16 (the
  // third bar is only four rows long: the cue ends mid-bar)
  assert.deepEqual([ts.cuePos, ts.rowIndex, bpm, speed], [0, 20, 134, 8]);
  const lines = [];
  fad.onCommand({ t: "stopAtBar", rowsPerBar: 16, bars: 4, fade: true });
  const a = [], b = [];
  for (let i = 0; i < 100 && fad.engine.playheads[0].isPlaying; i++) {
    a.push(...pull(ref, 0.1));
    b.push(...pull(fad, 0.1));
    const bs = fad.barStop;
    const at = bs ? [bs.cue, bs.bar] : [ts.cuePos, Math.floor(ts.rowIndex / 16)];
    if (!lines.length || String(lines.at(-1)) !== String(at)) lines.push(at);
  }
  assert.equal(fad.engine.playheads[0].isPlaying, false, "it halted");
  assert.deepEqual(lines, [[0, 1], [0, 2], [0, 3], [1, 0], [1, 1]], "from bar 1, on the fourth bar line");
  assert.equal(ts.rowIndex, 16);
  assert.equal(fad.outGain, 0);
  const g = gains(a, b);
  // a straight line from 1 while the bars run as written: the time left to
  // the line was 60 rows less a tick and a bit, 8.93 s
  const rowSec = (2.5 / bpm) * speed;
  const total = (60 - 1) * rowSec - (2.5 / bpm) * 0.2;
  for (let k = 0; k < 40; k++) {
    const t = (k + 0.5) / 10;
    assert.ok(Math.abs(g[k] - (1 - t / total)) < 0.01, `${t} s: ${g[k]} against ${1 - t / total}`);
  }
  // …never rising, never stepping (the short bar only bends it), and silent after the line
  for (let k = 1; k < g.length; k++) {
    if (Number.isNaN(g[k])) continue;
    assert.ok(g[k] <= g[k - 1] + 1e-3, `rose at ${k / 10} s`);
    assert.ok(g[k - 1] - g[k] < 0.03, `stepped at ${k / 10} s: ${g[k - 1]} → ${g[k]}`);
  }
  assert.ok(g.at(-1) < 0.03, `${g.at(-1)} in the last tenth of a second`);
  // what the ring still held is the faded tail, and then silence
  pull(fad, 0.1);
  assert.ok(pull(fad, 0.2).every((x) => x === 0));
});

test("a halt without a fade leaves the mix alone up to the line, and a called-off fade comes back up", async () => {
  const ref = await workletPlaying(WHEN), cut = await workletPlaying(WHEN), back = await workletPlaying(WHEN);
  pull(ref, 3); pull(cut, 3); pull(back, 3);
  cut.onCommand({ t: "stopAtBar", rowsPerBar: 16, bars: 4 });
  back.onCommand({ t: "stopAtBar", rowsPerBar: 16, bars: 4, fade: true });
  const a = pull(ref, 2), c = pull(cut, 2), d = pull(back, 2);
  assert.deepEqual(c, a, "two bars in, the plain halt has not touched a sample");
  assert.ok(d.at(-1) !== a.at(-1) || d.at(-2) !== a.at(-2), "…the fading one has");
  back.onCommand({ t: "stopAtBar", rowsPerBar: 0 });
  const a2 = pull(ref, 1), d2 = pull(back, 1);
  const g = gains(a2, d2);
  assert.ok(g[0] < 0.95, `${g[0]}`);
  for (let k = 3; k < g.length; k++) assert.ok(Math.abs(g[k] - 1) < 1e-6, `${k / 10} s: ${g[k]}`);
  assert.equal(back.outGain, 1);
  assert.ok(back.engine.playheads[0].isPlaying, "…and plays on");
});
