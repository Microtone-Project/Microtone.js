// A song played from a rendered file (item 447): the timeline its picture is
// read from, the render that makes it, and the deck that keeps the two
// together through dropouts and a phone's lock screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { songFacts } from "../../src/player/songfacts.js";
import { SongPosition } from "../../src/player/position.js";
import { walkSong } from "../../src/player/walk.js";
import { renderForRadio, scoreOf } from "../../src/player/prerender.js";
import { Timeline, packView, unpackView, lastAtOrBefore } from "../../src/player/timeline.js";
import { StreamDeck, SteadyClock, rankSources, beginStream, CARRY_MS, STALL_MS } from "../../src/player/stream.js";

const demo = (name) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../assets/demo_projects/${name}`, import.meta.url))));

function drain(gen) {
  const blocks = [];
  for (;;) {
    const { value, done } = gen.next();
    if (done) return { blocks, ...value };
    blocks.push(value);
  }
}

// ── the timeline ──

/** A made-up song: `cues` of 16 rows, a row every 12 chunks, two lanes. */
function madeUp(cues = [0, 1, 2, 3, 1, 2]) {
  const rows = cues.length * 16, chunks = rows * 12, samples = Math.floor(chunks / 2);
  const cols = { at: [], cue: [], row: [], bpm: [], speed: [], levels: new Uint8Array(samples * 2), pans: new Uint8Array(samples * 2).fill(128) };
  cues.forEach((c, k) => { for (let r = 0; r < 16; r++) { cols.at.push((k * 16 + r) * 12); cols.cue.push(c); cols.row.push(r); cols.bpm.push(120 + k); cols.speed.push(6); } });
  for (let s = 0; s < samples; s++) { cols.levels[s] = 1 + (s % 255); cols.levels[samples + s] = 255; }
  return new Timeline({ rate: 48000, chunk: 512, step: 2, chunks, ending: "end", loops: false, lanes: [0, 5], rows, samples }, cols);
}

test("a moment is looked up from the time alone, in any order", () => {
  assert.deepEqual([-1, 0, 4, 5, 99].map((v) => lastAtOrBefore([0, 5, 9], v)), [0, 0, 0, 1, 2]);
  const tl = madeUp();
  const row = 12 * tl.chunkSec;
  const all = [];
  for (let i = 0; i < 96; i++) all.push(tl.seek((i + 0.5) * row));
  assert.deepEqual(all.slice(0, 2).map((a) => [a.cue, a.row, a.prevCue]), [[0, 0, -1], [0, 1, -1]]);
  // backwards and at random it says the same as forwards
  for (let i = 95; i >= 0; i--) assert.deepEqual(tl.seek((i + 0.5) * row), all[i]);
  for (let k = 0; k < 200; k++) { const i = (k * 37) % 96; assert.deepEqual(tl.seek((i + 0.5) * row), all[i]); }
  // the cue before is the one heard, across the song's own jump back 3 → 1
  assert.deepEqual([all[64].cue, all[64].prevCue], [1, 3]);
  // before the start and past the end it stays in the song
  assert.deepEqual(tl.seek(-5).row, 0);
  assert.deepEqual([tl.seek(1e6).cue, tl.seek(1e6).row], [2, 15]);
  // the cue before and after, as the song goes
  assert.equal(Math.round(tl.cueTime(70 * row, -1) / row), 48);
  assert.equal(Math.round(tl.cueTime(70 * row, 1) / row), 80);
  assert.equal(tl.levelAt(5, 3), 1);
  assert.equal(tl.levelAt(1, 3), 0, "a lane that never sounds");
});

test("a view file gives back what was put in, and refuses what is not one", () => {
  const tl = madeUp();
  const score = Uint8Array.from([1, 2, 3]);
  const bytes = packView(score, tl);
  const back = unpackView(bytes);
  assert.deepEqual([...back.score], [1, 2, 3]);
  assert.deepEqual(back.timeline.head, tl.head);
  for (const k of ["at", "cue", "row", "bpm", "speed", "levels", "pans"]) assert.deepEqual([...back.timeline.cols[k]], [...tl.cols[k]], k);
  assert.throws(() => unpackView(bytes.slice(0, 40)));
  assert.throws(() => unpackView(new Uint8Array(64)), /not a view/);
  const newer = bytes.slice(); newer[7] = 9;
  assert.throws(() => unpackView(newer), /version 9/);
});

// ── the render ──

test("the render is the walk's song: its length, its rows, its words", () => {
  const parsed = parseTaud(demo("Daisy_bell.taud"));
  const { blocks, walk, view } = drain(renderForRadio(parsed));
  assert.deepEqual(walk, walkSong(parsed));
  const { score, timeline } = unpackView(view);
  const seconds = blocks.length * 512 / 48000;
  assert.equal(seconds, walk.seconds);
  assert.equal(timeline.seconds, walk.seconds);
  assert.ok(blocks.some((b) => b.some((x) => Math.abs(x) > 0.05)), "it sounds");

  // The page is told the same by the score as by the whole file.
  const whole = new Document(parsed), part = new Document(parseTaud(score));
  assert.deepEqual(songFacts(part, 0), songFacts(whole, 0));
  assert.ok(score.length < 20000);
  const a = whole.songs[0], b = part.songs[0];
  assert.deepEqual(b.songMap().entries, a.songMap().entries);
  assert.equal(b.patterns.length, a.patterns.length);
  for (let p = 0; p < a.patterns.length; p += 7) for (let r = 0; r < 64; r += 3) {
    const x = a.patterns[p]?.[r], y = b.patterns[p]?.[r];
    assert.deepEqual([y?.note, y?.instrment, y?.volume], [x?.note, x?.instrment, x?.volume]);
  }
  const pos = (d) => new SongPosition(d, 0, songFacts(d, 0)).read(2, 5, true);
  assert.deepEqual(pos(part), pos(whole));
  // Every row the timeline names is one the cue has.
  const c = timeline.cols;
  for (let i = 0; i < c.at.length; i++) assert.ok(c.row[i] < a.songMap().entries[c.cue[i]].rowLimit);
});

test("a score keeps a song's own notation, metres and 64 lanes, and none of its sounds", () => {
  for (const name of ["Huygens_clock.taud", "Eighth.taud", "Zeta_valley.taud"]) {
    const file = demo(name), parsed = parseTaud(file);
    const score = scoreOf(parsed), back = parseTaud(score);
    assert.equal(back.sampleInstImage, null);
    assert.equal(back.ixmp.length, 0);
    assert.equal(back.is64Channel, parsed.is64Channel);
    const d = new Document(back), w = new Document(parsed);
    assert.deepEqual(songFacts(d, 0), songFacts(w, 0), name);
    assert.equal(d.transportBeats(0), w.transportBeats(0));
    for (let ch = 0; ch < 8; ch++) assert.equal(d.laneNotation(0, ch), w.laneNotation(0, ch));
    assert.ok(score.length < 64 * 1024, `${name}: ${score.length}`);
  }
});

/** The demo with cue `at` jumping back to the top: it goes round for ever. */
function looping(name, at) {
  const parsed = parseTaud(demo(name));
  const words = parsed.songs[0].cues[at];
  for (let ch = 0; ch < 16; ch++) words[ch] = (words[ch] & 0x7fff) | (((0xf000 >> ch) & 1) << 15); // JMP 0 (file format §6)
  return parsed;
}

test("a looping song's render fades to nothing on the bar line that ends it", () => {
  const { blocks, walk, view } = drain(renderForRadio(looping("Daisy_bell.taud", 3)));
  const { timeline } = unpackView(view);
  assert.equal(walk.ending, "seam");
  assert.ok(walk.seconds > 170);
  assert.equal(timeline.ending, "seam");
  assert.equal(timeline.loops, true);
  assert.equal(blocks.length, timeline.head.chunks, "the held bars are all given");
  // The fade begins at the loop's jump: from there the gain only falls, to nothing.
  const { at, cue } = timeline.cols;
  let jump = 0;
  for (let i = 1; i < at.length; i++) if (cue[i] < cue[i - 1]) jump = at[i];
  const plain = [];
  const walkOnly = renderForRadio(looping("Daisy_bell.taud", 3), 0, { limitSec: jump * 512 / 48000 });
  for (let r = walkOnly.next(); !r.done; r = walkOnly.next()) plain.push(r.value);
  for (const k of [0, jump >> 1, jump - 2]) assert.deepEqual(blocks[k], plain[k], "before it the song is as played");
  const loud = (from, to) => { let m = 0; for (let k = from; k < to; k++) for (const x of blocks[k]) m = Math.max(m, Math.abs(x)); return m; };
  const len = blocks.length - jump;
  assert.ok(len > 100, `${len} chunks of fade`);
  assert.ok(loud(jump, jump + (len >> 2)) > 0.05);
  assert.ok(loud(blocks.length - 20, blocks.length) < 0.05);
  assert.equal(Math.abs(blocks.at(-1).at(-1)), 0);
});

test("a song that stops by itself is not faded and does not loop", () => {
  const { walk, view } = drain(renderForRadio(parseTaud(demo("Daisy_bell.taud"))));
  const { timeline } = unpackView(view);
  assert.equal(timeline.ending, walk.ending);
  assert.notEqual(walk.ending, "seam");
});

// ── the sources ──

const OPUS = { src: "/s/x.opus.m4a", type: 'audio/mp4; codecs="opus"' };
const AAC = { src: "/s/x.aac.m4a", type: 'audio/mp4; codecs="mp4a.40.2"' };

test("Opus first, but AAC first in Safari, and never what a browser cannot play", () => {
  const all = { canPlayType: () => "probably" }, noOpus = { canPlayType: (t) => (/opus/.test(t) ? "" : "maybe") };
  assert.deepEqual(rankSources(all, [OPUS, AAC], "Google Inc."), [OPUS, AAC]);
  assert.deepEqual(rankSources(all, [OPUS, AAC], "Apple Computer, Inc."), [AAC, OPUS]);
  assert.deepEqual(rankSources(noOpus, [OPUS, AAC], ""), [AAC]);
  assert.deepEqual(rankSources({ canPlayType: () => "" }, [OPUS, AAC], ""), []);
});

test("a coarse clock is carried on smoothly, and never past its bound", () => {
  const c = new SteadyClock();
  let prev = -1;
  for (let ms = 0; ms < 2000; ms += 16.7) { // the element's clock moves every 43 ms
    const { t } = c.at(Math.floor(ms / 43) * 0.043, ms);
    assert.ok(t >= prev, "never backwards");
    if (ms > 100) assert.ok(Math.abs(t - ms / 1000) < 0.045, `${t} at ${ms}`);
    prev = t;
  }
  const stopped = c.at(1.978, 2000), later = c.at(1.978, 200000);
  assert.ok(later.t <= 1.978 + CARRY_MS / 1000 + 1e-9, "a clock that stopped is not run on");
  assert.ok(later.still > 100000 && stopped.still < 60);
  assert.equal(c.at(0.5, 200016).t, 0.5, "a jump is taken as it is");
});

// ── the deck, on an element of our own ──

/** An <audio> whose network and clock the test moves by hand. */
class FakeAudio extends EventTarget {
  constructor() {
    super();
    this.dataset = {}; this._src = ""; this.error = null; this.paused = true; this.ended = false;
    this.seeking = false; this.readyState = 0; this.duration = NaN; this.volume = 1; this._t = 0; this.loads = [];
    this.offline = false; this.refuse = false; this.bufferedTo = 0;
  }
  canPlayType() { return "probably"; }
  get src() { return this._src; }
  set src(v) { this._src = v; this._reset(); this.loads.push(v); }
  removeAttribute() { this._src = ""; }
  load() { this._reset(); }
  _reset() { this.error = null; this.paused = true; this.ended = false; this.readyState = 0; this._t = 0; this.bufferedTo = 0; }
  get currentTime() { return this._t; }
  set currentTime(v) { this._t = v; this.ended = false; this.fire("seeked"); }
  get buffered() { return { length: this.bufferedTo ? 1 : 0, end: () => this.bufferedTo }; }
  play() {
    if (this.refuse) return Promise.reject(Object.assign(new Error("tap first"), { name: "NotAllowedError" }));
    this.paused = false; this.fire("play");
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.fire("pause"); } }
  fire(t) { this.dispatchEvent(new Event(t)); }
  arrive(seconds) { this.readyState = 4; this.duration = seconds; this.bufferedTo = seconds; this.fire("loadedmetadata"); }
  breakOff(code = 2) { this.error = { code }; this.readyState = 1; this.fire("error"); }
}

/** A deck on a FakeAudio, with a clock and timers the test runs. */
function rig(tl = madeUp()) {
  const audio = new FakeAudio();
  let now = 0;
  const timers = [];
  const said = [];
  const deck = new StreamDeck(audio, {
    now: () => now,
    probe: async () => rig.answer,
    later: (fn, ms) => { const h = { fn, at: now + ms }; timers.push(h); return h; },
    cancel: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  });
  for (const ev of ["onStarted", "onEnded", "onFailed"]) deck[ev] = (x) => said.push([ev, x]);
  /** `sec` go by: the sound plays (or not), checks each second, no frames. */
  const pass = (sec, { sounding = true, checks = true } = {}) => {
    for (let k = 0; k < sec * 4; k++) {
      now += 250;
      if (sounding && !audio.paused && audio.readyState >= 3) { audio._t = Math.min(audio._t + 0.25, audio.duration); if (checks) audio.fire("timeupdate"); }
      if (checks && k % 4 === 3) deck.check();
      for (const h of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(h), 1); h.fn(); }
    }
  };
  const start = (id = "a", opts = {}) => {
    deck.open(id, { sources: [OPUS, AAC] }, { play: true, ...opts });
    deck.timeline = tl;
    audio.arrive(tl.seconds);
  };
  const shows = () => { deck.tick(now); return [deck.cue, deck.row, deck.prevCue]; };
  const expects = (t) => { const w = tl.seek(t); return [w.cue, w.row, w.prevCue]; };
  return { audio, deck, tl, pass, start, shows, expects, said, timers, sleep: (ms) => { now += ms; } };
}
rig.answer = "ok";
const settle = () => new Promise((r) => setImmediate(r));

test("the picture is where the sound is, after any gap between frames", () => {
  const r = rig();
  r.start();
  assert.deepEqual(r.shows(), r.expects(0));
  r.pass(1);
  assert.deepEqual(r.shows(), r.expects(r.audio.currentTime));
  // Locked for most of the song: the sound goes on, no frame is drawn, and a
  // sleepy browser does not even run the checks. Unlocked: the first frame.
  r.pass(8, { checks: false });
  assert.deepEqual(r.shows(), r.expects(r.audio.currentTime));
  assert.ok(r.deck.sounding && r.deck.getVoiceVolume(5) === 1);
  r.deck.wake();
  assert.ok(r.deck.playing);
  assert.equal(r.audio.loads.length, 1, "nothing was loaded again");
  assert.deepEqual(r.said, [["onStarted", "a"]]);
});

test("while the sound is held up the picture stands with it, silent, then goes on", () => {
  const r = rig();
  r.start();
  r.pass(3);
  const t = r.audio.currentTime;
  r.shows();
  r.audio.readyState = 2; // the buffer ran dry
  r.pass(5, { sounding: false });
  assert.deepEqual(r.shows(), r.expects(t));
  assert.equal(r.deck.getVoiceVolume(5), 0, "no level where there is no sound");
  assert.ok(r.deck.waiting && r.deck.playing, "it is waiting, not stopped");
  r.audio.readyState = 4;
  r.pass(2);
  assert.deepEqual(r.shows(), r.expects(t + 2));
  assert.equal(r.deck.getVoiceVolume(5), 1);
  assert.ok(!r.deck.waiting);
  assert.equal(r.audio.loads.length, 1);
});

test("a download that breaks is taken up where the sound stopped", async () => {
  const r = rig();
  r.start();
  r.pass(4);
  const t = r.audio.currentTime;
  r.audio.breakOff(2);
  await settle();
  assert.deepEqual(r.shows(), r.expects(t), "the picture keeps its place");
  assert.ok(r.deck.playing);
  r.pass(1, { sounding: false }); // the first wait is half a second
  assert.equal(r.audio.loads.length, 2);
  assert.deepEqual(r.shows(), r.expects(t), "also while the new download is on its way");
  r.audio.arrive(r.tl.seconds);
  assert.equal(r.audio.currentTime, t);
  assert.equal(r.audio.paused, false);
  r.pass(1);
  assert.deepEqual(r.shows(), r.expects(t + 1));
  assert.deepEqual(r.said, [["onStarted", "a"]], "one play, however often it broke");
});

test("a long time without a network is waited out, and its return is not slept through", async () => {
  rig.answer = "offline";
  const r = rig();
  r.start();
  r.pass(4);
  const t = r.audio.currentTime;
  r.audio.breakOff(2);
  await settle();
  for (let i = 0; i < 12; i++) { r.pass(16, { sounding: false }); if (r.audio.loads.length > i + 1) { r.audio.breakOff(4); await settle(); } }
  const before = r.audio.loads.length;
  assert.ok(before >= 6 && before < 20, `${before} attempts in three minutes`);
  assert.deepEqual(r.said.filter(([e]) => e === "onFailed"), [], "being offline is not the song's fault");
  assert.ok(r.deck.retry !== null);
  r.deck.wake(); // "online", or the phone unlocked
  assert.equal(r.audio.loads.length, before + 1, "at once, not after the wait");
  r.audio.arrive(r.tl.seconds);
  r.pass(1);
  assert.deepEqual(r.shows(), r.expects(t + 1));
  rig.answer = "ok";
});

test("a download that just stops coming is asked for again; one that is slow is not", () => {
  const r = rig();
  r.start();
  r.pass(3);
  r.audio.readyState = 2;
  r.audio.bufferedTo = 3;
  for (let i = 0; i < 20; i++) { r.audio.bufferedTo += 0.01; r.pass(1, { sounding: false }); }
  assert.equal(r.audio.loads.length, 1, "twenty slow seconds are left alone");
  r.pass(STALL_MS / 1000 + 3, { sounding: false });
  assert.equal(r.audio.loads.length, 2);
  assert.ok(r.deck.playing);
});

test("time asleep is not time stalled", () => {
  const r = rig();
  r.start();
  r.pass(2);
  r.audio.readyState = 2;
  r.deck.check();
  r.sleep(600000); // ten minutes with no timer running
  r.deck.check();
  assert.equal(r.deck.retry, null);
  assert.equal(r.audio.loads.length, 1);
});

test("a download that died with the old network is replaced when the page is woken", () => {
  const r = rig();
  r.start();
  r.pass(3);
  r.audio.readyState = 2;
  r.pass(4, { sounding: false }); // four seconds of nothing, and the phone is unlocked
  r.deck.wake();
  assert.equal(r.audio.loads.length, 2, "not after the whole wait");
  assert.deepEqual(r.shows(), r.expects(3));
  r.audio.arrive(r.tl.seconds);
  r.pass(1);
  assert.deepEqual(r.shows(), r.expects(4));
  // Held up only just now: it gets three seconds, and if it comes, it stays.
  r.audio.readyState = 2;
  r.deck.wake();
  assert.equal(r.audio.loads.length, 2);
  r.pass(2, { sounding: false });
  r.audio.bufferedTo += 1;
  r.pass(4, { sounding: false });
  assert.equal(r.audio.loads.length, 2, "it was coming");
  r.deck.wake();
  assert.equal(r.audio.loads.length, 3, "and now it is not");
  // A song that plays is left alone, whatever wakes it.
  r.audio.arrive(r.tl.seconds);
  r.pass(1);
  r.deck.wake();
  assert.equal(r.audio.loads.length, 3);
});

test("an answer about an old download does not disturb the new one", async () => {
  let answer;
  rig.answer = new Promise((res) => { answer = res; }); // the server says nothing
  const r = rig();
  r.start();
  r.pass(4);
  r.audio.breakOff(4);
  await settle();
  assert.equal(r.audio.loads.length, 1);
  r.deck.wake();
  assert.equal(r.audio.loads.length, 2, "woken, it does not wait for the answer");
  r.audio.arrive(r.tl.seconds);
  r.pass(1);
  answer("gone");
  await settle();
  assert.deepEqual(r.said, [["onStarted", "a"]]);
  assert.deepEqual(r.shows(), r.expects(5));
  assert.ok(r.deck.sounding);
  rig.answer = "ok";
});

test("paused by the phone, the song keeps its place and goes on from it", () => {
  const r = rig();
  r.start();
  r.pass(5);
  const t = r.audio.currentTime;
  r.audio.pause(); // a call comes in
  assert.equal(r.deck.playing, false);
  r.sleep(90000);
  r.deck.wake();
  assert.equal(r.audio.paused, true, "looking at the phone does not start it");
  assert.deepEqual(r.shows(), r.expects(t));
  r.deck.play();
  r.pass(1);
  assert.deepEqual(r.shows(), r.expects(t + 1));
  // …or the phone starts it again itself
  r.audio.pause();
  r.audio.play();
  assert.equal(r.deck.playing, true);
});

test("the song ends once: told, untold, and not when a download is cut short", () => {
  const r = rig();
  r.start();
  r.pass(3);
  r.audio.ended = true; r.audio.paused = true; // Firefox, a truncated file
  r.audio.fire("ended");
  assert.deepEqual(r.said, [["onStarted", "a"]]);
  r.pass(1, { sounding: false });
  assert.equal(r.audio.loads.length, 2);
  r.audio.arrive(r.tl.seconds);
  assert.equal(r.audio.currentTime, 3);
  r.pass(r.tl.seconds); // to the end: the clock stands there and nothing is said
  r.pass(3);
  r.audio.ended = true; r.audio.paused = true;
  r.audio.fire("ended"); // …and then it is, late
  assert.deepEqual(r.said, [["onStarted", "a"], ["onEnded", "a"]]);
});

test("the next song is on the same element, within the very event that ends this one", () => {
  const r = rig();
  r.start("a");
  r.pass(2);
  r.deck.onEnded = () => r.deck.open("b", { sources: [OPUS, AAC] }, { play: true, blob: { url: "blob:b", type: OPUS.type } });
  r.audio._t = r.tl.seconds; r.audio.ended = true; r.audio.paused = true;
  r.audio.fire("ended");
  assert.equal(r.audio.src, "blob:b");
  assert.equal(r.audio.paused, false);
  assert.equal(r.deck.id, "b");
  // a blob the browser has thrown away falls back to the address
  r.audio.breakOff(4);
  assert.equal(r.audio.src, OPUS.src);
});

test("a type the browser cannot play after all gives way to the next, then to the engine", async () => {
  const r = rig();
  const kinds = [{ src: "/1", type: "audio/x-one" }, { src: "/2", type: "audio/x-two" }];
  r.deck.open("a", { sources: kinds }, { play: true });
  r.audio.breakOff(4);
  await settle();
  assert.equal(r.audio.src, "/2");
  r.audio.breakOff(4);
  await settle();
  assert.equal(r.said[0][0], "onFailed");
  assert.equal(r.said[0][1].reason, "unsupported");
  assert.equal(r.said[0][1].play, true);
  // …and is not tried again for the next song
  assert.equal(r.deck.open("b", { sources: kinds }, { play: true }), false);
});

test("a file the server does not have goes to the engine", async () => {
  rig.answer = "gone";
  const r = rig();
  r.deck.open("a", { sources: [OPUS, AAC] }, { play: true });
  r.audio.breakOff(4);
  await settle();
  assert.equal(r.said[0][1].reason, "gone");
  rig.answer = "ok";
});

test("a song the page has already started is taken over as it runs", async () => {
  const r = rig();
  await beginStream(r.audio, { sources: [OPUS, AAC] }, "a");
  r.audio.arrive(r.tl.seconds);
  r.audio._t = 6.5;
  assert.ok(r.deck.open("a", { sources: [OPUS, AAC] }, { play: true }));
  r.deck.timeline = r.tl;
  assert.equal(r.audio.loads.length, 1);
  assert.deepEqual(r.shows(), r.expects(6.5));
  assert.ok(r.deck.playing);
  // The page puts another song on the element: until this deck is told, what
  // the element says is not about its song.
  await beginStream(r.audio, { sources: [OPUS, AAC] }, "b");
  r.audio.breakOff(4);
  await settle();
  assert.deepEqual(r.said, []);
});

test("where a tap is needed first, the player says it is stopped", async () => {
  const r = rig();
  r.audio.refuse = true;
  r.deck.open("a", { sources: [OPUS] }, { play: true });
  await settle();
  assert.equal(r.deck.playing, false);
  r.audio.refuse = false;
  r.deck.play();
  assert.equal(r.audio.paused, false);
});

test("the headphone render goes on from the same moment", () => {
  const r = rig();
  const ear = { src: "/s/x.b.opus.m4a", type: OPUS.type };
  r.deck.open("a", { sources: [OPUS], binaural: [ear] }, { play: true, binaural: false });
  r.deck.timeline = r.tl;
  r.audio.arrive(r.tl.seconds);
  r.pass(4);
  r.deck.setBinaural(true);
  assert.equal(r.audio.src, ear.src);
  assert.deepEqual(r.shows(), r.expects(4));
  r.audio.arrive(r.tl.seconds);
  assert.equal(r.audio.currentTime, 4);
  assert.equal(r.audio.paused, false);
});
