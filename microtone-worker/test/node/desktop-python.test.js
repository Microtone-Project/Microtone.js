// The Python the desktop app carries (desktop-qt/tools/stage-python.js, src/
// converter.cpp): what is pinned, what is left out of it, that each package
// gets one with the FLAC library, and — where one has been staged for this
// machine — that it does the converters' work with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../../src/convert/convert-core.js";
import { NO_FILES, NO_MODULES, NO_PACKAGES, TARGETS, VERSIONS, stagePython, thisTarget } from "../../../desktop-qt/tools/stage-python.js";

const qt = (path) => fileURLToPath(new URL(`../../../desktop-qt/${path}`, import.meta.url));
const read = (path) => readFileSync(qt(path), "utf8");
const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = readFileSync(new URL("../../../.github/workflows/desktop-qt.yml", import.meta.url), "utf8");

test("every target is pinned: one Python, one numpy, each by its checksum", () => {
  assert.deepEqual(Object.keys(TARGETS), ["linux-x64", "linux-arm64", "windows-x64", "windows-arm64", "macos-arm64", "macos-x64"]);
  const minor = VERSIONS.python.split(".").slice(0, 2).join("");
  for (const [name, t] of Object.entries(TARGETS)) {
    assert.match(t.sha256, /^[0-9a-f]{64}$/, name);
    assert.match(t.wheelSha256, /^[0-9a-f]{64}$/, name);
    assert.ok(t.wheel.startsWith("https://files.pythonhosted.org/") && t.wheel.includes(`/numpy-${VERSIONS.numpy}-cp${minor}-cp${minor}-`), name);
    assert.ok(t.program === "python.exe" || t.program === `bin/python${VERSIONS.python.split(".").slice(0, 2).join(".")}`, name);
  }
  assert.ok(/macosx_1[0-3]_/.test(TARGETS["macos-arm64"].wheel) && /macosx_1[0-3]_/.test(TARGETS["macos-x64"].wheel),
    "the app runs on macOS 13, so numpy must");
  assert.equal(new Set(Object.values(TARGETS).flatMap((t) => [t.sha256, t.wheelSha256])).size, 12);
  // Each target's two downloads are its own processor's.
  for (const [name, t] of Object.entries(TARGETS)) {
    const cpu = name.endsWith("arm64") ? /aarch64|arm64/ : /x86_64|amd64/;
    assert.ok(cpu.test(t.triple) && cpu.test(t.wheel), name);
  }
});

test("no converter imports what is left out of it", () => {
  const { CONVERTER_SOURCES, SOUNDFONT_SOURCES, SF2BANK_SOURCE, BNKBANK_SOURCE } = core;
  const files = [...CONVERTER_SOURCES.map((n) => `vendor/converters/${n}`), ...SOUNDFONT_SOURCES.map(([, p]) => p),
                 `src/convert/${SF2BANK_SOURCE}`, `src/convert/${BNKBANK_SOURCE}`, "src/convert/shellrun.py"];
  const seen = new Set();
  for (const f of files) {
    for (const [, names] of readFileSync(root + f, "utf8").matchAll(/^\s*(?:import|from)\s+([\w., ]+?)(?:\s+import\b.*|\s+as\b.*|\s*#.*)?$/gm)) {
      for (const name of names.split(",").map((n) => n.trim().split(/[. ]/)[0])) {
        seen.add(name);
        // (hashlib does without _hashlib, which is OpenSSL's: it has its own MD5 and SHA)
        const compiled = name === "hashlib" ? false : NO_MODULES.test(`${name}.so`) || NO_MODULES.test(`_${name}.so`);
        assert.ok(!NO_PACKAGES.has(name) && !compiled && !NO_FILES.test(`${name}.py`),
          `${f} imports ${name}, which stage-python.js leaves out: the desktop app alone would fail`);
      }
    }
  }
  for (const name of ["struct", "numpy", "argparse", "taud_common", "compression", "tempfile"]) assert.ok(seen.has(name), name);
});

test("each package gets a Python with libFLAC, before what seals it", () => {
  assert.match(workflow, /stage-python\.js "\$out\/python" --target "windows-\$env:WIN_ARCH" --flac build\/microtone-flac\.dll/);
  const mac = workflow.indexOf('stage-python.js "$app/Contents/Resources/python-$arch"');
  assert.ok(mac > workflow.indexOf('macdeployqt "$app"') && mac < workflow.indexOf('codesign --force --deep --sign - "$app"'));
  const script = read("tools/linux-package.sh");
  const at = script.indexOf('stage-python.js" "$appdir/usr/lib/python"');
  assert.ok(at > script.indexOf("--plugin qt") && at < script.indexOf('node "$here/tools/collect-notices.js"'));
  // …where the app looks for it
  const shell = read("src/converter.cpp");
  for (const place of ["/../Resources/", "python-arm64", "python-x86_64", "/../lib/python", '"/python"', "microtone-flac.dll", "microtone-flac.dylib", "microtone-flac.so"]) {
    assert.ok(shell.includes(place), place);
  }
});

test("the FLAC sources are the release's", () => {
  const record = /^## FLAC [\s\S]*?(?=^## |$(?![\s\S]))/m.exec(read("vendor/VENDOR-VERSIONS.md"))[0];
  const rows = [...record.matchAll(/^\| `([^`]+)` \| `([0-9a-f]{64})` \|$/gm)].map((m) => [m[1], m[2]]);
  const files = readdirSync(qt("vendor/flac"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(qt("vendor/flac").length + 1).replaceAll("\\", "/"));
  assert.deepEqual(rows.map(([f]) => f).sort(), files.sort());
  for (const [f, sum] of rows) {
    assert.equal(createHash("sha256").update(readFileSync(qt(`vendor/flac/${f}`))).digest("hex"), sum, f);
  }
  assert.ok(record.includes(`FLAC ${/PACKAGE_VERSION="([\d.]+)"/.exec(read("CMakeLists.txt"))[1]} `), "CMakeLists names the same version");
});

test("a folder that holds something else is not replaced", async () => {
  await assert.rejects(stagePython({ out: root, target: "linux-x64", cache: tmpdir() }), /holds something else/);
  await assert.rejects(stagePython({ out: join(tmpdir(), "nowhere"), target: "beos-ppc", cache: tmpdir() }), /no Python for beos-ppc/);
});

// A build tree's own: `node desktop-qt/tools/stage-python.js`, and the build.
const staged = qt("build/python");
const program = join(staged, TARGETS[thisTarget()]?.program ?? "none");
const flac = qt("build/microtone-flac.so");
test("the staged Python runs a converter, packs with Zstandard and decodes FLAC as samplefiles.py does", {
  skip: !(existsSync(program) && existsSync(flac)) && "no Python staged in desktop-qt/build",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "microtone-python-"));
  try {
    const run = (args, env = {}) => spawnSync(program, ["-I", "-B", "-X", "utf8", ...args], { encoding: "utf8", env: { ...process.env, ...env } });
    const made = run([`${root}src/convert/shellrun.py`, "it2taud.py", `${root}test/corpus/import/TUTE.IT`, join(dir, "a.taud")]);
    assert.equal(made.status, 0, made.stdout + made.stderr);
    assert.ok(made.stdout.startsWith(`\x01{"ready": "${VERSIONS.python}"}\n`));
    const bytes = readFileSync(join(dir, "a.taud"));
    const zstd = bytes.indexOf(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd));
    assert.ok(zstd >= 0 && bytes[zstd + 4] & 4, "the sample image is a Zstandard frame with a checksum");

    const compared = run(["-c", `
import sys
sys.path.insert(0, ${JSON.stringify(root)})
import numpy as np, samplefiles as s
assert s.LIBFLAC
for name in ("mono16-loop.flac", "stereo24.flac"):
    path = ${JSON.stringify(`${root}test/fixtures/samples/`)} + name
    i = s.flac_info(path)
    data = open(path, "rb").read()
    fast = s.libflac_decode(data, i)
    slow = s.flac_decode(data, i.aux[0], i)
    assert fast.dtype == slow.dtype == np.int64 and np.array_equal(fast, slow[:i.frames]), name
    cut = data[:len(data) - 900]
    assert s.libflac_decode(cut, i) is None, "a file cut short is the Python decoder's to judge"
    for at in range(i.aux[0], len(data), 97):
        broken = bytearray(data); broken[at] ^= 0x10
        assert s.libflac_decode(bytes(broken), i) is None, f"and a damaged one ({at})"
    tagged = b"ID3" + bytes(97) + data
    i.aux = (i.aux[0] + 100, *i.aux[1:4], 100)
    assert np.array_equal(s.libflac_decode(tagged, i), fast), "a tag before the stream"
print("same")
`], { MICROTONE_LIBFLAC: flac });
    assert.equal(compared.stdout.trim(), "same", compared.stderr);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
