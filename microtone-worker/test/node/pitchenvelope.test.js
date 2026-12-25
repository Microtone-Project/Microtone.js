// The pitch envelope's scale (engine spec §7.4): node $80 changes nothing, and a
// step is an eighth of a semitone. It used to be centred on 127½, so that an
// envelope at rest played 6 cents sharp.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { EffectOp as OP } from "../../core/engine/tables.js";
import { minifloatFromDouble, minifloatToDouble } from "../../core/engine/minifloat.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { Document } from "../../src/doc/document.js";
import { exportItSong } from "../../src/convert/itexport.js";
import { play, perTick, C4 } from "../fixtures/lane.js";
import { makeIt } from "../fixtures/it.js";

const CONVERTERS = fileURLToPath(new URL("../../vendor/converters/", import.meta.url));
const tenth = minifloatFromDouble(0.1);

/** Slot 1 as a pitch envelope of these nodes, a tenth of a second apart, the
 *  last one held to node 24: the walker passes over nodes without a length. */
function pitchEnv(...values) {
  const out = { 19: 0, 20: 0x20 };
  for (let i = 0; i < 25; i++) { out[121 + 2 * i] = values[i] ?? values.at(-1); out[122 + 2 * i] = i < values.length - 1 ? tenth : 0; }
  return out;
}
/** Semitones over the same note without an envelope, by tick. */
function heard(rec, fx = [], ticks = 1) {
  const rates = (more) => perTick(play({ 0: { note: C4, fx } }, { rec: more }), ticks, (v) => v.playbackRate);
  const plain = rates({});
  return rates(rec).map((r, i) => 12 * Math.log2(r / plain[i]));
}
const near = (got, want, what, by = 0.003) => assert.ok(Math.abs(got - want) < by, `${what}: ${got.toFixed(4)} semitones, not ${want}`);

test("a pitch envelope at $80 changes nothing, and a step is an eighth of a semitone", () => {
  assert.equal(heard(pitchEnv(0x80))[0], 0, "to the bit");
  for (const [v, semis] of [[127, -1 / 8], [129, 1 / 8], [132, 0.5], [124, -0.5], [224, 12], [32, -12], [0, -16], [255, 127 / 8]]) near(heard(pitchEnv(v))[0], semis, `node ${v}`);
  // Between two nodes it is on the line.
  const line = heard(pitchEnv(0x80, 0x80 + 40), [], 6);
  line.forEach((x, t) => near(x, 5 * Math.min(1, t * 0.02 / minifloatToDouble(tenth)), `tick ${t}`));
});

test("an envelope stopped beside its note rests where $80 is", () => {
  // S $7B holds the value of the tick before, which a new note takes from rest.
  assert.equal(heard(pitchEnv(200), [[OP.OP_S, 0x7b00]])[0], 0);
});

/** A module of one note an instrument, each with these nodes as its pitch envelope, a tick apart. */
function moduleOf(envelopes) {
  const sine = Array.from({ length: 64 }, (_, i) => 128 + Math.round(100 * Math.sin(2 * Math.PI * i / 32)));
  const bytes = makeIt({ speed: 5, channels: 1, samples: [{ data: sine, loop: true }], instruments: envelopes.map(() => ({ keyboard: (k) => [k, 1] })),
    patterns: [envelopes.map((_, i) => ({ row: i, ch: 0, note: 60, smp: i + 1 }))] });
  const dv = new DataView(bytes.buffer, bytes.byteOffset), orders = dv.getUint16(0x20, true);
  envelopes.forEach((nodes, i) => {
    const at = dv.getUint32(0xc0 + orders + 4 * i, true) + 0x1d4;
    bytes[at] = 1; bytes[at + 1] = nodes.length;
    nodes.forEach((v, k) => { dv.setInt8(at + 6 + 3 * k, v); dv.setUint16(at + 7 + 3 * k, k, true); });
  });
  return bytes;
}
function imported(bytes) {
  const dir = mkdtempSync(join(tmpdir(), "pitchenv-"));
  try {
    writeFileSync(join(dir, "a.it"), bytes);
    const r = spawnSync("python3", ["-B", join(CONVERTERS, "it2taud.py"), join(dir, "a.it"), join(dir, "a.taud")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return parseTaud(readFileSync(join(dir, "a.taud")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const nodesOf = (doc, inst, n) => { const i = doc.sampleInstImage, o = i.length - 262144 + 256 * inst + 121; return Array.from({ length: n }, (_, k) => i[o + 2 * k]); };

test("Impulse Tracker's pitch envelope counts half semitones, and all but its top come over exactly", () => {
  // IT.EXE 2.14p3, recorded 2026-12-25, an envelope held at each: cents over the note.
  const recorded = { 0: -0.1, 1: 50, 7: 349.8, 12: 600, 24: 1199.9, 31: 1549.9, [-1]: -50.2, [-7]: -350.1, [-12]: -600.2, [-24]: -1200.3, [-32]: -1600.8 };
  const all = Array.from({ length: 65 }, (_, i) => i - 32), parts = [all.slice(0, 25), all.slice(25, 50), all.slice(50)];
  const doc = imported(moduleOf(parts));
  parts.forEach((values, i) => {
    const got = nodesOf(doc, i + 1, values.length);
    assert.deepEqual(got, values.map((v) => Math.min(255, 128 + 4 * v)));
    values.forEach((v, k) => { if (recorded[v] !== undefined) near(heard(pitchEnv(got[k]))[0], recorded[v] / 100, `IT's ${v}`, 0.01); });
  });
  // …and back.
  const it = exportItSong(new Document(doc), 0).bytes, dv = new DataView(it.buffer, it.byteOffset), orders = dv.getUint16(0x20, true);
  parts.forEach((values, i) => {
    const at = dv.getUint32(0xc0 + orders + 4 * i, true) + 0x1d4;
    assert.deepEqual(values.map((_, k) => dv.getInt8(at + 6 + 3 * k)), values);
  });
});

test("a SoundFont's modulation envelope moves the pitch by its cents", () => {
  const code = `import json, sys
sys.path.insert(0, sys.argv[1])
import midi2taud as m
z = m.SFZone()
z.m_delay = z.m_hold = 0.0; z.m_attack = 0.1; z.m_decay = 0.2; z.m_release = 0.3; z.m_sustain_pc = 500.0
out = []
for cents in (1200, -1200, 100, -50, 5000):
    z.me2pitch = cents
    out.append([v for v, _ in m._pitch_env_block(z)['nodes'][:4]])
print(json.dumps(out))`;
  const r = spawnSync("python3", ["-B", "-c", code, CONVERTERS], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [[128, 224, 176, 128], [128, 32, 80, 128], [128, 136, 132, 128], [128, 124, 126, 128], [128, 255, 255, 128]]);
});
