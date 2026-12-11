// The EXS24 measurement kit (item 416): tools/make-exs24-kit.js writes the same
// bytes every time, and its tones loop in whole periods at the key's pitch.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { kitFiles, periodsFor } from "../../tools/make-exs24-kit.js";

const DIGESTS = {
  "noise.wav": "c5c61699b4b82b9fe9f3b3cf19ab6cdfa33462feb39ccdfdfceb216241a64753",
  "saw-c3.wav": "1010e832db93f77de6ab168698e4c31f5327049b710bc07e9704c4d038730f06",
  "sine-c3.wav": "8734c514823dedf0a115aa42784480595810b3d7c2b12d4812ae64f28b656813",
  "step.wav": "7718c04646f7f0eeff53b03bdf7a706898f89cda318ca487e3f213a21eea9dd1",
  "zones-a.wav": "a3bd8cfdbabf4de500a9ae88aaee923573e81e73e83531eff5446397949b8a76",
  "zones-b.wav": "1010e832db93f77de6ab168698e4c31f5327049b710bc07e9704c4d038730f06",
};

test("the kit's files are the pinned bytes", () => {
  const files = kitFiles();
  assert.deepEqual(Object.keys(files).sort(), Object.keys(DIGESTS));
  for (const [name, bytes] of Object.entries(files)) {
    assert.equal(createHash("sha256").update(bytes).digest("hex"), DIGESTS[name], name);
  }
});

test("a tone's loop holds whole periods within 0.01 cent of the key", () => {
  for (const midi of [48, 60]) {
    const hz = 440 * 2 ** ((midi - 69) / 12), p = periodsFor(hz);
    assert.ok(Number.isInteger(p.L) && Number.isInteger(p.K));
    assert.ok(Math.abs(1200 * Math.log2(p.hz / hz)) < 0.01);
  }
});

test("step.wav falls from +0.5 to −0.5 and loops over the whole file", () => {
  const b = kitFiles()["step.wav"];
  const data = b.indexOf("data") + 8, n = (b.length - data) / 3;
  assert.equal(n, 96000);
  assert.equal(b.readIntLE(data, 3), 4194304);                    // +0.5 (rounds half up)
  assert.equal(b.readIntLE(data + (n - 1) * 3, 3), -4194303);     // −0.5
  const s = b.indexOf("smpl") + 8;
  assert.equal(b.readUInt32LE(s + 12), 60);
  assert.equal(b.readUInt32LE(s + 36 + 8), 0);
  assert.equal(b.readUInt32LE(s + 36 + 12), n - 1);
});
