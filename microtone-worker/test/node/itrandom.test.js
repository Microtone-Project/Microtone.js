// What an instrument and a lane draw at random, by Impulse Tracker's rules
// (engine spec §4.3, §6.2): a volume swing goes no louder than the instrument
// at its full volume (IT_MUSIC.ASM ApplyRandomValues; swing1.it), and the
// panbrello's random shape holds each value for as many ticks as Y's speed
// says (IT_M_EFF.INC CommandY; RandomWaveform.it).

import { test } from "node:test";
import assert from "node:assert/strict";
import { TaudEngine } from "../../core/engine/engine.js";
import { TRACKER_CHUNK, setSamplingRate } from "../../core/engine/constants.js";
import { EffectOp } from "../../core/engine/tables.js";
import { setRandomSource, makeSeededRandom } from "../../core/engine/rng.js";

setSamplingRate(32000);

/** One looped square on lane 0: `cells` [row, {note, inst, op, arg}], six ticks a row. */
function engine(cells, { volume = 255, swing = 0 } = {}) {
  setRandomSource(makeSeededRandom(1234));
  const eng = new TaudEngine();
  for (let i = 0; i < 256; i++) eng.sampleBin[i] = i < 128 ? 0x40 : 0xc0;
  const rec = new Uint8Array(256), w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, 256); w16(6, 32000); w16(12, 256); rec[14] = 1;
  rec[171] = volume; rec[174] = swing; rec[182] = 255; rec[186] = 1; rec[196] = 255;
  eng.uploadInstrument(1, rec);
  const pat = new Uint8Array(512);
  for (let r = 0; r < 64; r++) { pat[r * 8 + 3] = 0xc0; pat[r * 8 + 4] = 0xc0; }
  for (const [row, c] of cells) {
    pat.set([(c.note ?? 0) & 255, (c.note ?? 0) >> 8, c.inst ?? 0], row * 8);
    pat.set([c.op ?? 0, (c.arg ?? 0) & 255, (c.arg ?? 0) >> 8], row * 8 + 5);
  }
  eng.uploadPattern(0, pat);
  const cue = new Uint8Array(64).fill(0xff);
  for (let i = 1; i < 64; i += 2) cue[i] = 0x7f;
  cue[0] = cue[1] = 0;
  eng.uploadCue(0, cue);
  eng.setBPM(0, 125); eng.setTickRate(0, 6); eng.setMasterVolume(0, 255);
  eng.setCuePosition(0, 0); eng.play(0);
  return eng;
}
/** What `read(voice)` gives in each tick of the first `rows` rows. */
function perTick(eng, rows, read) {
  const out = new Uint8Array(TRACKER_CHUNK * 2), ts = eng.playheads[0].trackerState, got = [];
  let seen = -1;
  while (got.length < rows * 6) {
    eng.renderChunk(0, out);
    const now = ts.rowIndex * 6 + ts.tickInRow;
    if (now !== seen && ts.rowIndex < rows) { seen = now; got[now] = read(ts.voices[0]); }
    if (ts.rowIndex >= rows) break;
  }
  return got;
}
const NOTE = { note: 0x5000, inst: 1 };
const runs = (v) => v.reduce((o, x, i) => { if (i && x === v[i - 1]) o[o.length - 1]++; else o.push(1); return o; }, []);

test("a volume swing goes down as far as it says, and up to the instrument's full volume", () => {
  const every = Array.from({ length: 63 }, (_, r) => [r, NOTE]);
  const bias = (volume, swing) => perTick(engine(every, { volume, swing }), 63, (v) => v.randomVolBias);
  const full = bias(255, 153);
  assert.equal(Math.max(...full), 0, "at full volume nothing is louder");
  assert.ok(Math.min(...full) < -100);
  // 200 of 255: 1 + 70/255 of it is full.
  const some = bias(200, 153);
  assert.equal(Math.max(...some), Math.floor(65025 / 200) - 255);
  const free = bias(100, 153);
  assert.ok(Math.max(...free) > 100, "with the room for it the swing is whole");
});

test("the random panbrello holds a value for the ticks of its speed, across rows and notes that keep it", () => {
  const { OP_Y, OP_S } = EffectOp;
  const hold = (speed, shape = 0x5700) => {
    const eng = engine([[0, { ...NOTE, op: OP_S, arg: shape }],
      ...Array.from({ length: 20 }, (_, i) => [i + 1, { ...(i === 5 ? NOTE : {}), op: OP_Y, arg: (speed << 8) | 0xff }])]);
    return runs(perTick(eng, 21, (v) => v.panbrelloOffset).slice(6));
  };
  // (Two values in a row may be the same number: a multiple.)
  for (const speed of [1, 4, 15]) {
    const r = hold(speed);
    assert.ok(r.slice(0, -1).every((n) => n % speed === 0), `speed ${speed}: ${r}`);
    assert.ok(r.length > 0.8 * (120 / speed), `speed ${speed}: ${r.length} values`);
  }
  // S $53, which a note starts over: a fresh value at row 6, 30 ticks after row 1.
  const over = hold(15, 0x5300);
  let at = 0;
  assert.ok(over.some((n) => (at += n) === 30), `${over}`);
});
