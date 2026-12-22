// Compression by the platform (core/format/native-codec.js): the desktop
// shell's Zstandard for saves, loads and the converters, DecompressionStream
// for gzip — and the page's own codecs behind each, which must give the same
// document whenever the native one is absent, declines or fails. The shell is
// played by a fetch() that answers as desktop-qt/src/codec.cpp does; the real
// one is checked by desktop-qt/tools/native-smoke.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync, crc32 } from "node:zlib";

const root = new URL("../../../", import.meta.url);
const read = (path) => new Uint8Array(readFileSync(new URL(path, root)));
const text = (path) => readFileSync(new URL(path, root), "utf8");
const same = (a, b) => Buffer.compare(a, b) === 0;

// ── the shell ──
const { decompress } = await import("../../core/vendor/fzstd.esm.js");
const asked = [];
let failing = null;   // an HTTP status the shell answers everything with
let encoder;          // the WebAssembly one stands in for the library

/** `raw` as the shell packs it: a frame with a checksum (a CRC-32 here, where
 *  libzstd has XXH64; the page skips it). */
function checked(raw, level) {
  const frame = encoder.compress(raw, level);
  const out = new Uint8Array(frame.length + 4);
  out.set(frame);
  out[4] |= 4;
  new DataView(out.buffer).setUint32(frame.length, crc32(raw), true);
  return out;
}

function shellCodec(query, body) {
  if (failing !== null) return { status: failing, bytes: new TextEncoder().encode("could not be done here") };
  try {
    const level = /^pack=(\d+)$/.exec(query);
    if (level) return { status: 200, bytes: checked(body, Number(level[1])) };
    const raw = decompress(body);
    assert.equal(crc32(raw), new DataView(body.buffer, body.length - 4).getUint32(0, true));
    return { status: 200, bytes: raw };
  } catch {
    return { status: 422, bytes: new TextEncoder().encode("could not be done here") };
  }
}
globalThis.fetch = async (url, init) => {
  assert.equal(init.method, "POST");
  assert.ok(init.body instanceof Blob, "sent as a Blob: Chromium takes far longer over an array");
  const [path, query] = url.split("?");
  assert.equal(path, "/api/codec/zstd");
  const { status, bytes } = shellCodec(query, new Uint8Array(await init.body.arrayBuffer()));
  asked.push(`${query} ${init.body.size}`);
  return new Response(bytes, { status });
};

// A page of the desktop app; and, a second copy of the module, a browser's.
globalThis.__MICROTONE_NATIVE__ = { codec: { zstd: "/api/codec/zstd" } };
const native = await import("../../core/format/native-codec.js");
const { zstdCompressAll, loadZstd, ZSTD_LEVEL_SAVE } = await import("../../core/format/zstd.js");
const { readTaud } = await import("../../core/format/taud-read.js");
delete globalThis.__MICROTONE_NATIVE__;
const browser = await import("../../core/format/native-codec.js?browser");
const { parseTaud, parseTaudWith } = await import("../../core/format/taud-parse.js");
const { decomp } = await import("../../core/format/compress.js");
const { Document } = await import("../../src/doc/document.js");
encoder = await loadZstd();

const huygens = read("microtone-worker/assets/demo_projects/Huygens_clock.taud");
const image = parseTaud(huygens).sampleInstImage;
const quietly = async (fn) => {
  const warn = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.join(" "));
  try { return [await fn(), said]; } finally { console.warn = warn; }
};

test("a save's sections are packed by the shell, in order, and the progress ends at the total", async () => {
  const parts = [image, new Uint8Array(0), image.subarray(0, 5000)];
  const total = image.length + 5000;
  asked.length = 0;
  const seen = [];
  const frames = await zstdCompressAll(parts, ZSTD_LEVEL_SAVE, (done, all) => seen.push([done, all]));
  assert.deepEqual(asked.toSorted(), parts.map((p) => `pack=7 ${p.length}`).toSorted());
  frames.forEach((f, i) => assert.ok(same(decomp(f), parts[i]), `part ${i}`));
  assert.ok(seen.every(([d, all], i) => all === total && (i === 0 || d >= seen[i - 1][0])));
  assert.equal(seen.at(-1)[0], total);
});

test("the shell gets the document as it was when the save began", async () => {
  const doc = new Document(parseTaud(huygens));
  const before = doc.toBytes();
  const pending = doc.toSaveBytes(ZSTD_LEVEL_SAVE);
  doc.sampleInstImage[1000] ^= 0xff;
  doc.songs[0].cues[0][0] ^= 1;
  const [saved] = await Promise.all([pending]);
  assert.ok(same(new Document(parseTaud(saved)).toBytes(), before));
});

test("a shell that fails leaves the save to the page, whole", async () => {
  failing = 500;
  const [frames, said] = await quietly(() => zstdCompressAll([image], ZSTD_LEVEL_SAVE));
  failing = null;
  assert.ok(same(frames[0], encoder.compress(image, ZSTD_LEVEL_SAVE)), "the page's own frame");
  assert.match(said.join("\n"), /500.*compressing in the page/);
});

test("readTaud gives what parseTaud gives; the shell unpacks what a shell packed, and only the big sections", async () => {
  for (const name of ["Huygens_clock", "Temjin_speaki", "16uba_baion"]) {
    const file = read(`microtone-worker/assets/demo_projects/${name}.taud`);
    asked.length = 0;
    assert.deepEqual(await readTaud(file), parseTaud(file), name);
    assert.deepEqual(asked, [], `${name}: no checksum in it, so the page's to read`);
    const saved = await new Document(parseTaud(file)).toSaveBytes(ZSTD_LEVEL_SAVE);
    asked.length = 0;
    assert.deepEqual(await readTaud(saved), parseTaud(saved), `${name}, saved here`);
    assert.equal(asked.length, 1, `${name}: the image alone is worth a request`);
  }
  const pack = read("microtone-worker/assets/MicrotoneTouch.tsii");
  assert.deepEqual(await readTaud(pack), parseTaud(pack), "a bank");
});

test("damage the page's decoder would let through is noticed by the shell, and never the other way about", async () => {
  // A bit flipped in the first block's literals: noise in the samples, no error.
  const good = checked(image, ZSTD_LEVEL_SAVE);
  let quiet = null;
  for (let at = 40; at < 4000 && quiet === null; at++) {
    const b = good.slice();
    b[at] ^= 1;
    try { if (!same(decomp(b), image)) quiet = b; } catch { /* this one it notices */ }
  }
  assert.ok(quiet, "fzstd lets some damage through");
  asked.length = 0;
  const [out, said] = await quietly(() => native.unpackNative(quiet));
  assert.equal(out, null);
  assert.equal(asked.length, 1);
  assert.match(said.join(), /422/);
  // without the checksum the shell is not asked: it would be the more trusting
  asked.length = 0;
  assert.equal(await native.unpackNative(encoder.compress(image, ZSTD_LEVEL_SAVE)), null);
  assert.deepEqual(asked, []);
});

test("a damaged file's error is the page's decoder's, with or without the shell", async () => {
  const broken = huygens.slice();
  broken.fill(0xff, 100, 3000);
  let expected;
  try { parseTaud(broken); } catch (err) { expected = err.message; }
  assert.ok(expected, "parseTaud refuses it");
  await quietly(() => assert.rejects(readTaud(broken), { message: expected }));
  await assert.rejects(readTaud(new Uint8Array(64)), /bad magic byte/);
  // …and a shell that fails on a good one costs nothing but the wait
  const saved = await new Document(parseTaud(huygens)).toSaveBytes(ZSTD_LEVEL_SAVE);
  failing = 422;
  const [parsed] = await quietly(() => readTaud(saved));
  failing = null;
  assert.ok(same(parsed.sampleInstImage, image));
});

test("unpackNative: a short section is padded with zeros to what was asked; small ones and foreign bytes are declined", async () => {
  const raw = image.subarray(0, native.NATIVE_MIN);
  const frame = checked(raw, 3);
  const least = raw.length + 1000;
  const padded = new Uint8Array(least);
  padded.set(raw);
  assert.ok(same(await native.unpackNative(frame, least), padded));
  asked.length = 0;
  assert.equal(await native.unpackNative(checked(raw.subarray(1), 3)), null, "under NATIVE_MIN");
  assert.equal(await native.unpackNative(Uint8Array.of(1, 2, 3)), null);
  assert.deepEqual(asked, []);
});

test("gzip is the browser's own to unpack, everywhere; Zstandard is no browser's", async () => {
  const gz = new Uint8Array(gzipSync(image));
  asked.length = 0;
  for (const codec of [native, browser]) assert.ok(same(await codec.unpackNative(gz), image));
  assert.equal(browser.ZSTD_URL, null);
  assert.equal(await browser.unpackNative(checked(image, 3)), null);
  assert.deepEqual(asked, []);
  // DecompressionStream refuses bytes after the end, which fflate reads past
  const trailed = new Uint8Array(gz.length + 8);
  trailed.set(gz);
  const small = new Uint8Array(gzipSync(Uint8Array.of(1, 2, 3)));
  assert.ok(same(await native.gunzip(new Blob([gz])), image));
  assert.deepEqual([...await native.gunzip(small)], [1, 2, 3]);
  await assert.rejects(native.gunzip(Uint8Array.of(1, 2, 3)));
  const [out] = await quietly(() => native.unpackNative(trailed));
  assert.equal(out, null, "declined, for decomp to read");
});

test("parseTaudWith refuses an unpacker that loses a section", async () => {
  await assert.rejects(parseTaudWith(huygens, async (s) => s.slice(1).map((x) => decomp(x.bytes, x.atLeast))),
    /sections went to unpack/);
});

test("the converters' big sections go to the shell, and stay in Python when it fails", async () => {
  const { loadConverterRuntime, CONVERTER_SOURCES, SHELLZSTD_SOURCE } = await import("../../src/convert/convert-core.js");
  const { loadPyodide } = await import("../../vendor/pyodide/pyodide.js");
  const sources = Object.fromEntries(CONVERTER_SOURCES.map((n) => [n, read(`microtone-worker/vendor/converters/${n}`)]));
  sources[SHELLZSTD_SOURCE] = read(`microtone-worker/src/convert/${SHELLZSTD_SOURCE}`);
  const py = await loadConverterRuntime({
    loadPyodide, indexURL: new URL("microtone-worker/vendor/pyodide/", root).pathname, sources });
  const NodeBlob = globalThis.Blob;
  globalThis.Blob = class { constructor(parts) { this.parts = parts; } };   // read at once, as a worker's request is
  globalThis.XMLHttpRequest = class {
    open(method, url, async) { assert.deepEqual([method, async], ["POST", false]); [this.path, this.query] = url.split("?"); }
    send(body) {
      assert.equal(this.path, "/api/codec/zstd");
      assert.equal(this.responseType, "arraybuffer");
      asked.push(`${this.query} ${body.parts[0].length}`);
      const { status, bytes } = shellCodec(this.query, body.parts[0]);
      this.status = status;
      this.response = bytes.slice().buffer;
    }
  };
  try {
    py.FS.writeFile("/raw", image);
    py.runPython(`import shellzstd; shellzstd.install("/api/codec/zstd")`);
    // as a converter calls it: the name it took from taud_common
    const pack = (n) => {
      py.runPython(`
from taud_common import compress_blob
open('/packed', 'wb').write(compress_blob(open('/raw', 'rb').read()[:${n}], 'sample+inst bin'))`);
      return py.FS.readFile("/packed");
    };
    asked.length = 0;
    const packed = pack(image.length);
    assert.deepEqual(asked, [`pack=3 ${image.length}`]);
    assert.ok(packed[0] === 0x28 && same(decomp(packed), image));
    const little = pack(5000);
    assert.equal(asked.length, 1, "a small one is not worth asking");
    assert.ok(little[0] === 0x1f && same(decomp(little), image.subarray(0, 5000)));
    failing = 500;
    const inPython = pack(native.NATIVE_MIN);
    failing = null;
    assert.ok(inPython[0] === 0x1f && same(decomp(inPython), image.subarray(0, native.NATIVE_MIN)));
  } finally {
    failing = null;
    globalThis.Blob = NodeBlob;
    delete globalThis.XMLHttpRequest;
  }
});

test("the shell's library is the page's encoder's version, and as its record says", () => {
  const vendor = text("desktop-qt/vendor/VENDOR-VERSIONS.md");
  const { version } = /^## Zstandard (?<version>\S+)/m.exec(vendor).groups;
  assert.match(text("core/vendor/zstd-compress.wasm.js"), new RegExp(`ZSTD_VERSION = "${version.replaceAll(".", "\\.")}"`));
  const [, major, minor, release] = /ZSTD_VERSION_MAJOR\s+(\d+)[\s\S]*?MINOR\s+(\d+)[\s\S]*?RELEASE\s+(\d+)/.exec(text("desktop-qt/vendor/zstd/zstd.h"));
  assert.equal(`${major}.${minor}.${release}`, version);
  for (const file of ["zstd.c", "zstd.h", "zstd_errors.h"]) {
    assert.ok(existsSync(new URL(`desktop-qt/vendor/zstd/${file}`, root)));
    // as committed: a Windows checkout may have changed the line ends
    const sum = createHash("sha256").update(text(`desktop-qt/vendor/zstd/${file}`).replaceAll("\r\n", "\n")).digest("hex");
    assert.ok(vendor.includes(sum), `${file} is not the file VENDOR-VERSIONS.md records`);
  }
  // …and the address the shell names is the one it answers at
  const codec = text("desktop-qt/src/codec.cpp");
  assert.equal(codec.split('"/api/codec/zstd"').length - 1, 2, "named and answered at one address");
});
