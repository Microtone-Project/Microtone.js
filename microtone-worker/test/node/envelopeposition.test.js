// `/ $vvpp`, and `: $ccff` beside it: the envelopes of the note that sounds put
// on a node each, counted from 0 (TAUD_NOTE_EFFECTS.md "/ $vvpp", engine spec §7.7).

import { test } from "node:test";
import assert from "node:assert/strict";

import { EffectOp as OP, EXT_CAPABLE_OPS } from "../../core/engine/tables.js";
import { minifloatFromDouble } from "../../core/engine/minifloat.js";
import { buildMetaRecord, makeMetaLayer } from "../../core/engine/inst.js";
import { play, perTick, lane0, C4, TICK } from "../fixtures/lane.js";
import { TRACKER_CHUNK } from "../../core/engine/constants.js";

const at = (arg) => [OP.OP_SLASH, arg], ext = (arg) => [OP.OP_COLON, arg], S = (arg) => [OP.OP_S, arg], Z = (arg) => [OP.OP_Z, arg];
const tenth = minifloatFromDouble(0.1);         // five ticks at 125 BPM, near enough

/** An envelope's bytes: its values, a tenth of a second apart, the last held. */
function env(node, loop, values, { role = 0, spans = values.map((_, i) => (i < values.length - 1 ? tenth : 0)) } = {}) {
  const out = { [loop]: role, [loop + 1]: 0x20 };
  values.forEach((v, i) => { out[node + 2 * i] = v; out[node + 2 * i + 1] = spans[i]; });
  return out;
}
const VOL = { 14: 1 | 0x40, 172: 16, ...env(21, 15, [255, 204, 153, 102, 51]) };    // 1, .8, .6, .4, .2
const PAN = env(71, 17, [0, 51, 102, 153]);
const PITCH = env(121, 19, [128, 153, 178, 204]), FILTER = env(201, 197, [255, 204, 153], { role: 0x80 });
const FILTER_1 = env(121, 19, [255, 204, 153], { role: 0x80 });
const ALL = { ...VOL, ...PAN, ...PITCH, ...FILTER, 182: 100 };

const nodes = (v) => [v.envIndex, v.envPanIndex, v.envPitchIndex, v.envFilterIndex];
const note = (...fx) => ({ 0: { note: C4, fx } });
const first = (fx, rec = ALL, read = nodes) => perTick(play(note(...fx), { rec }), 1, read)[0];
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 0.006, `${what}: ${got}, not ${want}`);

test("/ $vvpp puts the volume and the panning envelope on a node, and : $ccff the pitch and the filter", () => {
  assert.deepEqual(first([]), [0, 0, 0, 0]);
  assert.deepEqual(first([at(0x0201)]), [2, 1, 0, 0]);
  assert.deepEqual(first([at(0x0201), ext(0x0302)]), [2, 1, 3, 2]);
  assert.deepEqual(first([ext(0x0302), at(0x0201)]), [2, 1, 3, 2], "in either slot");
  assert.ok(EXT_CAPABLE_OPS.has(OP.OP_SLASH));
  const values = first([at(0x0201), ext(0x0302)], ALL, (v) => [v.envVolume, v.envPan, v.envPitchValue, v.envFilterValue].map((x) => Math.round(x * 255)));
  assert.deepEqual(values, [153, 51, 204, 153]);
  assert.deepEqual(first([ext(0x0302)]), [0, 0, 0, 0], ": alone is nothing");
});

test("$FF leaves an envelope where it is, each byte on its own", () => {
  for (const [fx, want] of [
    [[at(0x02ff)], [2, 0, 0, 0]], [[at(0xff01)], [0, 1, 0, 0]], [[at(0xffff)], [0, 0, 0, 0]],
    [[at(0xffff), ext(0x03ff)], [0, 0, 3, 0]], [[at(0xffff), ext(0xff02)], [0, 0, 0, 2]], [[at(0x02ff), ext(0xffff)], [2, 0, 0, 0]],
  ]) assert.deepEqual(first(fx), want, JSON.stringify(fx));
  // …under way too: the time into its segment stays.
  const read = (v) => [v.envIndex, +v.envTimeSec.toFixed(4), v.envPanIndex];
  const plain = perTick(play({ 0: { note: C4 } }, { rec: ALL }), 10, read), pan = perTick(play({ 0: { note: C4 }, 1: { fx: [at(0xff00)] } }, { rec: ALL }), 10, read);
  assert.deepEqual(pan.map((r) => r.slice(0, 2)), plain.map((r) => r.slice(0, 2)));
  assert.deepEqual([plain[6][2], pan[6][2]], [1, 0]);
});

test("a number past an envelope's last node is that node", () => {
  assert.deepEqual(first([at(0x0909), ext(0x0909)]), [4, 3, 3, 2]);
  assert.deepEqual(first([at(0xfefe), ext(0xfefe)]), [4, 3, 3, 2], "$FE is a number, not a sentinel");
  assert.deepEqual(first([at(0x1818)], { ...ALL, ...env(21, 15, Array(25).fill(200), { spans: Array(25).fill(tenth) }) }), [24, 3, 0, 0], "all 25");
  // Nodes without a duration end a volume envelope and not a pitch one, whose walker skips them.
  const gap = [tenth, 0, tenth, 0];
  const holes = { ...ALL, ...env(21, 15, [255, 204, 153, 102], { spans: gap }), ...env(121, 19, [128, 153, 178, 204], { spans: gap }) };
  assert.deepEqual(first([at(0x09ff), ext(0x09ff)], holes), [1, 0, 3, 0]);
});

test("an instrument with one of pitch and filter takes the pitch's number, or else the filter's", () => {
  for (const [name, rec, k] of [["pitch", { ...VOL, ...PITCH }, 2], ["filter", { ...VOL, ...FILTER_1, 182: 100 }, 3]]) {
    const go = (arg) => first([at(0xffff), ext(arg)], rec)[k];
    assert.equal(go(0x01ff), 1, `${name}: $01FF`);
    assert.equal(go(0xff02), 2, `${name}: $FF02`);
    assert.equal(go(0x0102), 1, `${name}: $0102`);
    assert.equal(go(0x0002), 0, `${name}: node 0 is a number too`);
    assert.equal(go(0xffff), 0, `${name}: $FFFF`);
  }
});

test("an envelope the instrument has not is left out", () => {
  assert.deepEqual(first([at(0x0202), ext(0x0202)], VOL), [2, 0, 0, 0]);
  assert.deepEqual(first([at(0x0202)], { ...ALL, 16: 0 }, (v) => [v.envPanIndex, v.envVolMix]), [2, 1], "the volume plays at full");
});

test("the envelope runs on from the node by its own rules, and the key stays as it is", () => {
  const vol = (cells, n, more = {}) => perTick(play(cells, { rec: { ...VOL, ...more } }), n, (v) => +v.envVolume.toFixed(3));
  const plain = vol({ 0: { note: C4 } }, 30), back = vol({ 0: { note: C4 }, 3: { fx: [at(0x00ff)] } }, 30);
  assert.deepEqual(back.slice(0, 18), plain.slice(0, 18));
  assert.deepEqual(back.slice(18), plain.slice(0, 12), "from the first node again");
  // A loop from node 1 to node 2 takes back a playhead behind it on the tick after.
  const looped = perTick(play(note(at(0x03ff)), { rec: { ...VOL, 15: 0x20 | 2, 16: 0x20 | 1 } }), 3, (v) => v.envIndex);
  assert.deepEqual(looped, [3, 1, 1]);
  const off = perTick(play({ 0: { note: C4 }, 1: { note: 1 }, 2: { fx: [at(0x01ff)] } }, { rec: VOL }), 14, (v) => [v.keyOff, v.fadeoutVolume, v.envIndex]);
  assert.equal(off[12][0], true, "still let go");
  assert.ok(off[13][1] < off[11][1], "and fading");
  assert.equal(off[12][2], 1);
  // A last node of 0 ends the note, as it does when the envelope gets there.
  const ends = perTick(play({ 0: { note: C4 }, 1: { fx: [at(0x09ff)] } }, { rec: { ...VOL, ...env(21, 15, [255, 0]) } }), 9, (v) => v.active);
  assert.deepEqual([ends[5], ends[8]], [true, false]);
});

test("a sounding note's level glides to the node's over the tick, and a struck note begins there", () => {
  const mix = (cells, from, frames) => {
    const eng = play(cells, { rec: VOL }), out = new Uint8Array(TRACKER_CHUNK * 2), got = [];
    for (let left = from; left > 0; left -= TRACKER_CHUNK) eng.renderFrames(0, Math.min(left, TRACKER_CHUNK), out);
    for (let i = 0; i < frames; i++) { eng.renderFrames(0, 1, out); got.push(lane0(eng).envVolMix); }
    return got;
  };
  const glide = mix({ 0: { note: C4 }, 1: { fx: [at(0x04ff)] } }, 6 * TICK - 1, TICK + 1);
  for (let i = 1; i < glide.length; i++) assert.ok(Math.abs(glide[i] - glide[i - 1]) < 0.001, `frame ${i}`);
  near(glide.at(-1), 0.2, "there as the tick ends");
  near(mix(note(at(0x04ff)), 0, 1)[0], 0.2, "struck on the row");
});

test("beside S $7700 it stops the envelope at the node, in either slot, and moves a stopped one", () => {
  const run = (cells) => perTick(play(cells, { rec: VOL }), 24, (v) => +v.envVolume.toFixed(3));
  for (const fx of [[at(0x03ff), S(0x7700)], [S(0x7700), at(0x03ff)]]) {
    assert.deepEqual(run({ 0: { note: C4 }, 1: { fx } }).slice(6), Array(18).fill(0.4), fx[0][0] === OP.OP_S ? "S first" : "/ first");
  }
  const held = run({ 0: { note: C4, fx: [S(0x7700)] }, 1: { fx: [at(0x02ff)] }, 2: { fx: [S(0x7800)] } });
  assert.deepEqual(held.slice(6, 13), Array(7).fill(0.6), "stopped, on node 2");
  assert.ok(held[13] < 0.6, "and on from there");
});

test("it acts with a delayed cell, and a pattern delay's repetition does not do it again", () => {
  const idx = (cells, n) => perTick(play(cells, { rec: VOL }), n, (v) => [v.envIndex, v.envTimeSec]);
  const late = idx({ 0: { note: C4, fx: [S(0xd300), at(0x02ff)] } }, 5);
  assert.deepEqual(late[3], [2, 0]);
  const twice = idx({ 0: { note: C4, fx: [at(0x02ff), S(0xe100)] } }, 12);
  assert.notDeepEqual(twice[6], [2, 0], "it runs on");
  const both = play({}, { rec: VOL, lanes: [{ 0: { note: C4, fx: [S(0xd300), at(0x02ff)] } }, { 0: { fx: [S(0xe100)] } }] });
  assert.deepEqual(perTick(both, 10, (v) => [v.envIndex, v.envTimeSec])[9], [2, 0], "a cell S $Dx strikes again");
});

test("every layer of a note is moved, each by its own envelopes", () => {
  const eng = play({ 0: { note: C4, inst: 3, fx: [at(0x03ff), ext(0xff02)] } }, { rec: ALL });
  const rec = new Uint8Array(256), one = { ...VOL, ...env(21, 15, [255, 204]), ...PITCH };
  const w16 = (o, v) => { rec[o] = v & 0xff; rec[o + 1] = v >> 8; };
  w16(4, 1000); w16(6, 48000); w16(12, 1000);
  rec[171] = 255; rec[182] = rec[183] = 0xff; rec[196] = 255;
  for (const [k, v] of Object.entries(one)) rec[k] = v;
  eng.uploadInstrument(2, rec);
  eng.uploadInstrument(3, buildMetaRecord([1, 2].map((i) => makeMetaLayer(i, 159, 0, 0, 0xffff, 0, 63))));
  const [[lead, layers]] = perTick(eng, 1, (v) => [nodes(v),
    eng.playheads[0].trackerState.backgroundVoices.filter((b) => b.isLayerChild).map(nodes)]);
  assert.deepEqual(lead, [3, 0, 0, 2]);
  assert.deepEqual(layers, [[1, 0, 2, 0]], "its own last node, and its one envelope of the two");
});

test("Z $DFFF and a second / in the other slot follow it", () => {
  const twice = first([at(0x01ff), at(0xff02)]);
  assert.deepEqual(twice.slice(0, 2), [1, 2]);
  const kept = perTick(play({ 0: { note: C4, fx: [at(0x02ff)] }, 1: { note: C4, inst: 0, fx: [Z(0xdfff)] } }, { rec: VOL }), 7, (v) => v.envIndex);
  assert.ok(kept[6] >= 3, "a kept strike goes on from where it has got to");
});
