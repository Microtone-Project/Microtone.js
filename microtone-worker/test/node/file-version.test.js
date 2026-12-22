// The `xVer` section (TAUD_FILE_FORMAT.md §9.24): which version saved a file,
// written by every save and read off a file that will not load.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parseTaud } from "../../core/format/taud-parse.js";
import {
  XVER_FOURCC, encodeFileVersion, decodeFileVersion, compareVersions, readFileVersion, stampFileVersion,
} from "../../core/format/version-section.js";
import { ZSTD_LEVEL_AUTOSAVE } from "../../core/format/zstd.js";
import { Document, setSavedBy } from "../../src/doc/document.js";
import { planBankExport } from "../../src/doc/cleanup.js";

const demo = new Uint8Array(await readFile(
  fileURLToPath(new URL("../../assets/demo_projects/Temjin_speaki.taud", import.meta.url))));
const save = (doc) => doc.toSaveBytes(ZSTD_LEVEL_AUTOSAVE);
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

afterEach(() => setSavedBy(null, null));

test("the payload is the application and its version, in plain text", () => {
  const p = encodeFileVersion({ app: "Microtone", version: "5.4.3" });
  assert.equal(Buffer.from(p).toString("latin1"), "Microtone 5.4.3");
  assert.deepEqual(decodeFileVersion(p), { app: "Microtone", version: "5.4.3" });
  const bytes = (s) => Uint8Array.from(Buffer.from(s));
  assert.deepEqual(decodeFileVersion(bytes("Some Tool 2\0junk")), { app: "Some Tool", version: "2" });
  assert.deepEqual(decodeFileVersion(bytes("Microtone 6.0.0-beta.1")), { app: "Microtone", version: "6.0.0-beta.1" });
  for (const s of ["", "Microtone", "5.4.3", "Microtone next"]) assert.equal(decodeFileVersion(bytes(s)), null, s);
  assert.equal(decodeFileVersion(undefined), null);
});

test("versions compare number by number", () => {
  const order = ["4.13.5", "5.4", "5.4.3", "5.4.10", "5.10.0", "10.0.0"];
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) {
      assert.equal(Math.sign(compareVersions(order[i], order[j])), Math.sign(i - j), `${order[i]} / ${order[j]}`);
    }
  }
  assert.equal(compareVersions("5.4", "5.4.0"), 0);
});

test("a stamp goes first, replaces an older one, and leaves a newer one of its own", () => {
  const other = { fourcc: "INam", payload: new Uint8Array(3) };
  const at = (app, version) => ({ fourcc: XVER_FOURCC, payload: encodeFileVersion({ app, version }) });
  const own = { app: "Microtone", version: "5.5.0" };
  const stamped = (sections) => {
    const out = stampFileVersion(sections, own);
    assert.equal(out[0].fourcc, XVER_FOURCC);
    assert.deepEqual(out.slice(1), [other], "the other sections stay, and there is one stamp");
    return decodeFileVersion(out[0].payload);
  };
  assert.deepEqual(stamped([other]), own);
  assert.deepEqual(stamped([other, at("Microtone", "5.4.3")]), own);
  assert.deepEqual(stamped([at("Another Tracker", "9.0"), other]), own);
  assert.deepEqual(stamped([at("Microtone", "5.6.0"), other]), { app: "Microtone", version: "5.6.0" });
});

test("a project and a bank say who saved them; nothing does until the app has said who it is", async () => {
  const doc = new Document(parseTaud(demo));
  const bank = () => new Document(planBankExport(doc, doc.usedInstrumentSlots()));
  assert.equal(readFileVersion(await save(doc)), null);
  assert.equal(readFileVersion(await save(bank())), null);
  const plain = doc.toBytes();

  setSavedBy("Microtone", "5.4.3");
  for (const [kind, d] of [["taud", doc], ["tsii", bank()]]) {
    const file = await save(d);
    assert.equal(parseTaud(file).kind, kind);
    assert.deepEqual(readFileVersion(file), { app: "Microtone", version: "5.4.3" }, kind);
  }
  assert.ok(same(doc.toBytes(), plain), "the in-memory byte view is not a save");

  // Saved by a later version, then by this one again: the later one stays named.
  setSavedBy("Microtone", "5.6.0");
  const later = await save(doc);
  setSavedBy("Microtone", "5.4.3");
  assert.equal(readFileVersion(await save(new Document(parseTaud(later)))).version, "5.6.0");
});

test("the version is read off a file that will not load", async () => {
  setSavedBy("Microtone", "9.1.0");
  const good = await save(new Document(parseTaud(demo)));
  const by = { app: "Microtone", version: "9.1.0" };

  const badImage = good.slice();
  badImage.fill(0xff, 36, 60);         // a sample image nothing can decompress
  assert.throws(() => parseTaud(badImage));
  assert.deepEqual(readFileVersion(badImage), by);

  const nextFormat = good.slice();
  nextFormat[8] = (nextFormat[8] & 0xe0) | 4;
  assert.throws(() => parseTaud(nextFormat), /format version 4 is newer/);
  assert.deepEqual(readFileVersion(nextFormat), by);

  // cut inside the sections after it
  assert.deepEqual(readFileVersion(good.subarray(0, good.length - 1)), by);
});

test("a file that does not say, or is no Taud file, is null, never an error", () => {
  assert.equal(readFileVersion(demo), null);
  assert.equal(readFileVersion(demo.subarray(0, 12)), null);
  assert.equal(readFileVersion(new Uint8Array(64)), null);
  assert.equal(readFileVersion(new Uint8Array(0)), null);
  assert.equal(readFileVersion(undefined), null);
});
