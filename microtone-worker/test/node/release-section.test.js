// `IRel` — release triggers (TAUD_FILE_FORMAT.md §9.22), reserved: the codec
// round-trips, the guard is the spec's CRC over both names, a reader stops at
// a reserved bit, and an editor that does not know the section keeps it
// through a save.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  IREL_FOURCC, IREL_ENTRY, IREL_KEY, IREL_LIVE,
  releaseGuard, parseReleaseSection, buildReleaseSection, releaseEntryValid,
} from "../../core/format/release-section.js";
import { Document } from "../../src/doc/document.js";
import { bankParsed } from "../../core/format/tsar.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { SAMPLEINST_SIZE } from "../../core/format/taud-const.js";

test("IRel: build and parse round-trip, ascending, twelve bytes an entry", () => {
  const map = new Map([
    [5, { release: 0x101, flags: IREL_KEY, decay: 16 * 3, guard: releaseGuard("Piano", "Piano rel") }],
    [1, { release: 0x3ff, flags: IREL_LIVE, decay: 0, guard: releaseGuard("Guitar", "Fret") }],
  ]);
  const payload = buildReleaseSection(map);
  assert.equal(payload.length, 2 * IREL_ENTRY);
  assert.equal(payload[0], 1, "ascending by instrument");
  const back = parseReleaseSection(payload);
  assert.deepEqual([...back.keys()], [1, 5]);
  assert.deepEqual(back.get(5), map.get(5));
  assert.deepEqual(back.get(1), map.get(1));
  assert.equal(buildReleaseSection(new Map()), null, "no entries, no section");
});

test("IRel: the guard is CRC-16/CCITT-FALSE over name, $1E, release name", () => {
  // CRC-16/CCITT-FALSE's check value: "123456789" → $29B1; split at the $1E
  // it is a different string, and the order of the two names matters
  const crc = (s) => {
    let c = 0xffff;
    for (const b of new TextEncoder().encode(s)) {
      c ^= b << 8;
      for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
    }
    return c;
  };
  assert.equal(crc("123456789"), 0x29b1);
  assert.equal(releaseGuard("1234", "56789"), crc("1234" + String.fromCharCode(0x1e) + "56789"));
  assert.notEqual(releaseGuard("A", "B"), releaseGuard("B", "A"));
  const e = { release: 0x100, flags: 0, decay: 0, guard: releaseGuard("A", "B") };
  assert.equal(releaseEntryValid(e, "A", "B"), e);
  assert.equal(releaseEntryValid(e, "A", "C"), null, "a renamed or replaced release instrument switches it off");
  assert.equal(releaseEntryValid(e, "Z", "B"), null);
});

test("IRel: a reader stops at a reserved bit, keeping what came before; the first entry for an instrument stands", () => {
  const good = buildReleaseSection(new Map([[1, { release: 0x100, flags: 0, decay: 0, guard: 7 }]]));
  const entry = (id, rel, flags, last = 0) => {
    const b = new Uint8Array(IREL_ENTRY);
    const dv = new DataView(b.buffer);
    dv.setUint16(0, id, true); dv.setUint16(2, rel, true); dv.setUint16(4, flags, true); dv.setUint16(10, last, true);
    return b;
  };
  const join = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  for (const bad of [entry(2, 0x100, 0x0004), entry(0x0402, 0x100, 0), entry(2, 0x0500, 0), entry(2, 0x100, 0, 1)]) {
    const m = parseReleaseSection(join(good, bad, entry(3, 0x101, 0)));
    assert.deepEqual([...m.keys()], [1], "stopped at the reserved bit");
  }
  const twice = parseReleaseSection(join(good, entry(1, 0x200, IREL_KEY)));
  assert.equal(twice.get(1).release, 0x100);
});

test("IRel: an editor that does not act on it yet keeps it through a save", () => {
  const payload = buildReleaseSection(new Map([[1, { release: 0x100, flags: IREL_KEY, decay: 40, guard: releaseGuard("", "") }]]));
  const doc = new Document(bankParsed(new Uint8Array(SAMPLEINST_SIZE), [{ fourcc: IREL_FOURCC, payload }]));
  const again = parseTaud(doc.toBytes());
  const kept = again.projSections.find((s) => s.fourcc === IREL_FOURCC);
  assert.ok(kept, "the section survives");
  assert.deepEqual(Uint8Array.from(kept.payload), payload);
});
