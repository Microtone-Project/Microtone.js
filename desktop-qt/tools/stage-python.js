#!/usr/bin/env node
// stage-python.js — the Python the desktop app runs its converters with
// (src/converter.h): CPython from python-build-standalone (relocatable, no
// installer, builds for all three systems) and numpy's wheel from PyPI, each
// pinned to a version and its checksum, unpacked into <out> without what a
// converter never touches (the tests, Tk, pip, SQLite, curses …), and their
// licences.
//
//   node desktop-qt/tools/stage-python.js [<out>] [--target <t>] [--cache <dir>] [--flac <library>]
//
// <t>: linux-x64, linux-arm64, windows-x64, windows-arm64, macos-arm64 or
// macos-x64 (default: this machine's). <out> (default desktop-qt/build/python, where a build run from
// its build tree looks) is replaced, if it is an earlier one of these or
// empty. The downloads are kept in --cache (default ~/.cache/microtone-python).
// --flac: the build's microtone-flac library (src/flacread.c), laid beside the
// interpreter; a build run from its build tree finds its own.
//
// <out>/microtone-python.json names the interpreter and the versions: the app
// looks for it, and reads the versions for its log. Run on the target's own
// system, the tree is started once and made to use everything the converters
// import.
//
// A new version: change VERSIONS and TARGETS together (the checksums:
// SHA256SUMS of the release, and PyPI's for the wheels), the texts in
// licences/texts/python (the release's *-full archives, python/licenses/),
// and the notices' section (licences/THIRD-PARTY-NOTICES.txt).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "../../core/vendor/fflate.esm.js";

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const VERSIONS = Object.freeze({ python: "3.14.11", release: "20261215", numpy: "2.5.5" });

const PYPI = "https://files.pythonhosted.org/packages";
export const TARGETS = Object.freeze({
  "linux-x64": {
    triple: "x86_64-unknown-linux-gnu", program: "bin/python3.14", lib: "lib/python3.14",
    sha256: "af8720bd1e0d71d84f3da6cbf0d8ac93fc1bc381e868f173c880a3f134bd0b19",
    // glibc 2.28 and later: older than the oldest system the app runs on
    wheel: `${PYPI}/a4/1f/fcdce1061fba2bfb2e9bfda01fbd8132d5f7522a4f7c8e2b2f629d54ee38/numpy-2.5.5-cp314-cp314-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl`,
    wheelSha256: "c48960d420e90cf305cb1fde0d4e6082cc90512cda87a9acf0b6e04e91cf4abe",
  },
  "linux-arm64": {
    triple: "aarch64-unknown-linux-gnu", program: "bin/python3.14", lib: "lib/python3.14",
    sha256: "0d5e1d3b73331d78d11d2d8653f20fb6efb1ac2fac62845cd7fdd87dc2da2758",
    wheel: `${PYPI}/26/5b/5cd4b88a64bb57ca6d3bd6a9e057db445544a2179a2ebf985660e0454648/numpy-2.5.5-cp314-cp314-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl`,
    wheelSha256: "cc6eb7502facce90349b4097a26821af224aaa0ab36e78304711cdb544352882",
  },
  "windows-x64": {
    triple: "x86_64-pc-windows-msvc", program: "python.exe", lib: "Lib",
    sha256: "2f672c11688b2da2978d8cdad544ae6b8260e015a913f0890b57855da0d7a69d",
    wheel: `${PYPI}/74/e2/494516771374b43060c1b778b371cba53d576abd3aee1275eecd73896e3b/numpy-2.5.5-cp314-cp314-win_amd64.whl`,
    wheelSha256: "20145b11776d2f7570cd61351b156a51d3a341822282095baa819d87272bc710",
  },
  "windows-arm64": {
    triple: "aarch64-pc-windows-msvc", program: "python.exe", lib: "Lib",
    sha256: "4293429d2be4d04c44dfa43310d4e58a96a4c15e57209285837b92fdf5bc04a6",
    wheel: `${PYPI}/1b/e7/abe56b23f4dddf8277429d0efa442abac4c1940ec776c1b707c1e58435e8/numpy-2.5.5-cp314-cp314-win_arm64.whl`,
    wheelSha256: "2abd39cfbb3d2af11e9bc8cc92b08cd089b0975fe9b1a30c8b7c740c67d397ce",
  },
  // The app runs on macOS 13: numpy's smaller wheels, on Apple's Accelerate,
  // want 14.
  "macos-arm64": {
    triple: "aarch64-apple-darwin", program: "bin/python3.14", lib: "lib/python3.14",
    sha256: "31560ea435133f1f81691492e56a84471e618ce242a835eb87e24c79c57c993c",
    wheel: `${PYPI}/18/46/5d1c70b54257a56b3137d6fcc90c6db306f6177c02951eac7ebb42e7e1c7/numpy-2.5.5-cp314-cp314-macosx_11_0_arm64.whl`,
    wheelSha256: "7ca51125c76817de53473dae31ddc17213776472761bea9cca68a1a0037a4827",
  },
  "macos-x64": {
    triple: "x86_64-apple-darwin", program: "bin/python3.14", lib: "lib/python3.14",
    sha256: "9e108fdb39f20ebcd1e618c3ece8d34e9b98731429e5f81729c867e94604b191",
    wheel: `${PYPI}/6a/9a/f1493d897f51947644c45516ba63a67e66a7b06692f930fe37c58346cfbd/numpy-2.5.5-cp314-cp314-macosx_10_15_x86_64.whl`,
    wheelSha256: "ab3ff087826c49d07953d0219eb00663ce5b1a0ef0a6b757e1ac041b09387428",
  },
});

/** Of the standard library: what no converter reaches, or what brings a
 *  library of its own that would have to be credited and kept up to date. */
export const NO_PACKAGES = new Set(["test", "idlelib", "tkinter", "turtledemo", "ensurepip", "venv", "sqlite3", "curses", "dbm",
  "pydoc_data", "_pyrepl", "wsgiref", "xmlrpc", "site-packages", "__pycache__"]);
export const NO_MODULES = /^(_sqlite3|sqlite3|_dbm|_gdbm|_curses|_curses_panel|readline|_tkinter|_uuid|_ssl|libssl|_hashlib|libcrypto|_test\w*|_ctypes_test|_xxtestfuzz|xxsubtype|xxlimited\w*|_remote_debugging|tcl\w*|tk\w*|libtommath|zlib1|winsound|_wmi)[.-]/i;
export const NO_FILES = /^(turtle|pydoc|antigravity|this)\.py$/;

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The file at `url`, from the cache when it is there and whole. */
async function fetched(url, sha256, cache) {
  const at = join(cache, decodeURIComponent(url.split("/").pop()));
  if (existsSync(at) && hash(readFileSync(at)) === sha256) return at;
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const got = hash(bytes);
      if (got !== sha256) throw new Error(`its checksum is ${got}, not ${sha256}`);
      mkdirSync(cache, { recursive: true });
      writeFileSync(at + ".part", bytes);
      renameSync(at + ".part", at);
      return at;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(`${url}: ${last.message}`);
}

/** `from` copied into `to`, the entries `keep(name, isDir, relative)` says. */
function copyTree(from, to, keep, rel = "") {
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (!keep(e.name, e.isDirectory(), r)) continue;
    if (e.isDirectory()) copyTree(join(from, e.name), join(to, e.name), keep, r);
    else {
      mkdirSync(to, { recursive: true });
      copyFileSync(join(from, e.name), join(to, e.name));   // a link becomes what it names
      // A script marked to be run would have rpm ask the system for a Python.
      chmodSync(join(to, e.name), /\.(so|dylib)(\.|$)/.test(e.name) ? 0o755 : 0o644);
    }
  }
}

function layStandardLibrary(from, to, target) {
  const { lib } = target;
  if (target.program === "python.exe") {
    for (const name of readdirSync(from)) {
      if (/^(python(3|314)?|vcruntime\w*)\.(exe|dll)$/i.test(name) && name.toLowerCase() !== "pythonw.exe") {
        mkdirSync(to, { recursive: true });
        copyFileSync(join(from, name), join(to, name));
      }
    }
    copyTree(join(from, "DLLs"), join(to, "DLLs"), (name) => !NO_MODULES.test(name));
  } else {
    mkdirSync(join(to, "bin"), { recursive: true });
    copyFileSync(join(from, target.program), join(to, target.program));   // libpython is inside it
    chmodSync(join(to, target.program), 0o755);
  }
  copyTree(join(from, lib), join(to, lib), (name, isDir, rel) => {
    if (isDir) return !NO_PACKAGES.has(name) && !/^config-3/.test(name) && !name.endsWith(".dist-info");
    if (rel.startsWith("lib-dynload/")) return !NO_MODULES.test(name);
    return !NO_FILES.test(name) && !name.endsWith(".pyc");
  });
}

/** numpy without its tests, its type stubs, Fortran and C developers' parts. */
function layNumpy(wheel, site, licences) {
  const files = unzipSync(readFileSync(wheel));
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith("/")) continue;
    let to = null;
    const licence = /^numpy-[^/]+\.dist-info\/licenses\/(.+)$/.exec(name);
    if (licence) to = join(licences, "numpy", licence[1].replaceAll("/", "-"));
    else if (/^numpy(\.libs)?\//.test(name) && !/\/(tests|f2py|_pyinstaller|include)\//.test(name)
             && !/\.(pyi|pxd|h|a|lib|ini|pc)$/.test(name)) to = join(site, name);
    if (!to) continue;
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes);
    if (/\.(so|dylib)(\.|$)/.test(name)) chmodSync(to, 0o755);
  }
}

const mebibytes = (dir) => {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) n += statSync(join(e.parentPath, e.name)).size;
  }
  return (n / 1048576).toFixed(1);
};

/** What the converters import, and the parts of it that are libraries. */
const TRY = `
import sys, argparse, array, base64, bisect, bz2, collections, compression.zstd, copy, ctypes, functools, gzip, hashlib
import io, itertools, json, lzma, math, os, re, runpy, struct, tempfile, traceback, types, zlib
import numpy as np
assert sys.flags.isolated
assert hashlib.md5(b"abc").hexdigest() == "900150983cd24fb0d6963f7d28e17f72"
assert compression.zstd.decompress(compression.zstd.compress(b"abc" * 999)) == b"abc" * 999
assert gzip.decompress(gzip.compress(b"abc", 9, mtime=0)) == b"abc"
assert (np.arange(6, dtype=np.float64).reshape(2, 3) @ np.ones(3)).tolist() == [3.0, 12.0]
if sys.argv[1:]:
    assert ctypes.CDLL(sys.argv[1]).microtone_flac_decode
print(sys.version.split()[0], np.__version__)
`;

export function thisTarget() {
  const system = { linux: "linux", win32: "windows", darwin: "macos" }[process.platform];
  return `${system}-${process.arch}`;
}

export async function stagePython({ out, target: name, cache, flac = null }) {
  const target = TARGETS[name];
  if (!target) throw new Error(`no Python for ${name}: ${Object.keys(TARGETS).join(", ")}`);
  if (existsSync(out)) {
    if (!existsSync(join(out, "microtone-python.json")) && readdirSync(out).length) {
      throw new Error(`${out} holds something else: not replaced`);
    }
    rmSync(out, { recursive: true });
  }
  const archive = await fetched(
    `https://github.com/astral-sh/python-build-standalone/releases/download/${VERSIONS.release}/cpython-${VERSIONS.python}%2B${VERSIONS.release}-${target.triple}-install_only_stripped.tar.gz`,
    target.sha256, cache);
  const wheel = await fetched(target.wheel, target.wheelSha256, cache);

  const work = mkdtempSync(join(cache, "unpack-"));
  try {
    // tar is on all three systems; by names relative to where it runs, or GNU
    // tar reads the colon of a Windows path as a host's.
    copyFileSync(archive, join(work, "python.tgz"));
    const tar = spawnSync("tar", ["-xzf", "python.tgz"], { cwd: work, encoding: "utf8" });
    if (tar.status !== 0) throw new Error(`tar: ${tar.error?.message ?? tar.stderr}`);
    layStandardLibrary(join(work, "python"), out, target);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const licences = join(out, "licences");
  layNumpy(wheel, join(out, target.lib, "site-packages"), licences);
  cpSync(join(HERE, "licences", "texts", "python"), join(licences, "python"), { recursive: true });
  const library = flac && join(out, `microtone-flac${extname(flac)}`);
  if (flac) copyFileSync(flac, library);
  const about = { program: target.program, python: VERSIONS.python, numpy: VERSIONS.numpy, target: name };
  writeFileSync(join(out, "microtone-python.json"), JSON.stringify(about, null, 1) + "\n");

  let tried = "not tried: another system's";
  if (name === thisTarget()) {
    const run = spawnSync(join(out, target.program), ["-I", "-B", "-c", TRY, ...(flac ? [library] : [])], { encoding: "utf8" });
    if (run.status !== 0 || run.stdout.trim() !== `${VERSIONS.python} ${VERSIONS.numpy}`) {
      throw new Error(`the Python in ${out} does not work: ${run.error?.message ?? run.stderr + run.stdout}`);
    }
    tried = "tried";
  }
  return { out, size: mebibytes(out), tried };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback);
  const out = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const target = opt("--target", thisTarget());
  try {
    const made = await stagePython({
      out: resolve(out ?? join(HERE, "build", "python")), target,
      cache: resolve(opt("--cache", join(homedir(), ".cache", "microtone-python"))),
      flac: opt("--flac", null),
    });
    console.log(`stage-python: Python ${VERSIONS.python}, numpy ${VERSIONS.numpy} for ${target}, ${made.size} MiB (${made.tried}) → ${made.out}`);
  } catch (e) {
    console.error(`stage-python: ${e.message}`);
    process.exit(1);
  }
}
