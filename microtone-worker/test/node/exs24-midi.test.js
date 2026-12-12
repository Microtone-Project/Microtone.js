// The measurement job's MIDI files (tools/make-exs24-midi.js): read back, every
// note sits where the checklist says, and the track ends where the bounce does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MIDI, midiFiles } from "../../tools/make-exs24-midi.js";

function read(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "MThd");
  assert.equal(dv.getUint16(12), 480, "480 ticks a quarter");
  let p = 22, t = 0, tempo = 0, end = 0;
  const on = new Map(), notes = [];
  const track = dv.getUint32(18) + 22;
  while (p < track) {
    let d = 0, b;
    do { b = bytes[p++]; d = (d << 7) | (b & 127); } while (b & 128);
    t += d;
    const s = bytes[p++];
    if (s === 0xff) {
      const type = bytes[p++], len = bytes[p++];
      if (type === 0x51) tempo = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
      if (type === 0x2f) end = t;
      p += len;
    } else if (s === 0x90) { on.set(bytes[p], { at: t, vel: bytes[p + 1] }); p += 2; }
    else if (s === 0x80) { const o = on.get(bytes[p]); notes.push({ at: o.at / 960, len: (t - o.at) / 960, key: bytes[p], vel: o.vel }); p += 2; }
    else assert.fail("unexpected status " + s);
  }
  return { tempo, end: end / 960, notes };
}

test("the measurement job's MIDI files: 120 BPM, each note where the checklist puts it", () => {
  const files = midiFiles();
  for (const [name, spec] of Object.entries(MIDI)) {
    const got = read(files[name + ".mid"]);
    assert.equal(got.tempo, 500000);
    assert.deepEqual(got.notes.sort((a, b) => a.at - b.at), spec.notes);
    assert.ok(Math.abs(got.end - spec.bounce) < 1e-9, `${name}: ends at ${got.end}, bounce ${spec.bounce}`);
  }
});
