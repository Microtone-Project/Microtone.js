#!/usr/bin/env node
// OpenMPT's player test suite, run through Microtone (item 414).
//
// OpenMPT keeps a suite of small modules, each written to expose one playback
// rule of the tracker the format came from (wiki.openmpt.org, "Development:
// Test Cases/{MOD,S3M,XM,IT}"; the modules and the pages are CC BY-SA 3.0).
// This tool converts every one with OUR converter (vendor/converters/*2taud.py),
// renders the result with OUR engine, renders the original with openmpt123
// (libopenmpt — which passes nearly all of them), and compares the two by
// what a listener hears: the level envelope and the spectrum, window by
// window, per side. Bit-exact output is not the suite's goal and not ours.
//
//   node tools/openmpt-suite.js fetch            download the modules + wiki pages
//   node tools/openmpt-suite.js run [names…]     run (all, or the named tests),
//                                                print verdicts and the changes
//                                                against test/openmpt/results.json
//        --write                                 record the run as results.json
//        --refit                                 fit the per-format level offsets
//                                                again (else results.json's)
//        --keep <dir>                            keep the .taud and both renders
//        --format xm|it|s3m|mod                  one format only
//   node tools/openmpt-suite.js doc              write OPENMPT_TEST_SUITE.md
//
// The modules are NOT in this repository: they live where OPENMPT_TESTS
// points, by default tsvm's reference_materials/openmpt-tests/
// (<dir>/<format>/<name>, <dir>/wiki/<FORMAT>.wiki).
//
// A run works in a folder of its own (the conversions and both renders, some
// hundreds of MB) under OPENMPT_WORK, by default WORK_DIR below — the system
// temp folder only where that drive is missing — and removes it when done,
// unless --keep names a folder to keep them in.
//
// Verdicts (`verdictOf`): pass / approximate / fail / error (the converter or
// the render threw). `test/openmpt/notes.json` says WHY a test is not a pass
// and whether the difference is accepted (approximate on purpose), left
// unimplemented on purpose, or a deviation: the formats disagree and Taud
// keeps Impulse Tracker's rule — the doc page is written from the two files.

import { readFile, writeFile, mkdir, readdir, mkdtemp, copyFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { tmpdir, cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { parseTaud } from "../core/format/taud-parse.js";
import { TaudEngine } from "../core/engine/engine.js";
import { SAMPLING_RATE } from "../core/engine/constants.js";
import { loadIntoEngine, renderSong } from "../core/audio/offline-render.js";
import { setRandomSource, makeSeededRandom } from "../core/engine/rng.js";
import { Fft, hannWindow } from "../src/audio/fft.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WORKER = join(HERE, "..");
export const REPO = join(WORKER, "..");
export const DEFAULT_DIR = "/home/torvald/Documents/tsvm/reference_materials/openmpt-tests";
export const SUITE_DIR = process.env.OPENMPT_TESTS || DEFAULT_DIR;
// Where runs work: a big drive, since the system temp folder is small.
export const DEFAULT_WORK = "/media/torvald/Warehouse/_tmp_microtone-openmpt-suite";
export const WORK_DIR = process.env.OPENMPT_WORK ||
  (existsSync(dirname(DEFAULT_WORK)) ? DEFAULT_WORK : join(tmpdir(), "microtone-openmpt-suite"));
export const RESULTS = join(WORKER, "test/openmpt/results.json");
export const NOTES = join(WORKER, "test/openmpt/notes.json");
export const DOC = join(REPO, "OPENMPT_TEST_SUITE.md");
export const FORMATS = ["mod", "s3m", "xm", "it"];
// libopenmpt's pan law per format. It pans MOD, S3M and IT linearly (left
// + right constant: measured, an IT voice at X40 is ¾ : ¼ of one at X00),
// Taud at constant power (left² + right² constant) — and the engine keeps
// its law (TODO 415, decided 2026-12-09). XM is FT2's square-root law, a
// constant-power law of its own, which xm2taud maps through the pan's angle.
export const PAN_LAW = { mod: "linear", s3m: "linear", it: "linear", xm: "power" };
// openmpt123's stereo separation, per cent. libopenmpt draws an Amiga's hard
// left and right in to ¼ : ¾; mod2taud's own choice is 32/255 : 223/255, and
// at 150 % libopenmpt's channels stand exactly there (measured: a lone
// channel's far side is 0.250 of the whole at 100 %, 0.125 at 150 %). How wide
// an Amiga is played is a listener's setting, not a test's. The other formats
// say where their channels are.
export const SEPARATION = { mod: 150, s3m: 100, xm: 100, it: 100 };
// Where a channel panned hard to one side stands, 0 the side itself and ½ the
// centre: an Amiga's at that separation is ⅛ of the way across.
const HARD_SIDE = { mod: 1 / 8, s3m: 0, xm: 0, it: 0 };
// What libopenmpt plays a lone voice above (below, here) ours by, dB, read at
// constant power: measured on a square wave of each format, the same at every
// pan. Not fitted over the tests: half of them play one thing on two channels,
// which reads as a voice of another level. XM, whose law is Taud's, is fitted.
const LONE_VOICE = { mod: -5.99, s3m: -8.55, it: -3.09 };
// The comparison's version: recorded level offsets measured under another
// are fitted again for the formats it changed (results.json `metric`).
export const METRIC = 4;
const METRIC_FORMATS = { 2: ["mod", "s3m", "it"], 3: ["mod"], 4: ["mod", "s3m", "it"] };
const CONVERTER = { mod: "mod2taud.py", s3m: "s3m2taud.py", xm: "xm2taud.py", it: "it2taud.py" };
const WIKI = (F) => `https://wiki.openmpt.org/Development:_Test_Cases/${F}`;
const FILE_URL = (f, name) => `https://resources.openmpt.org/player_tests/${f}/${encodeURIComponent(name)}`;

// ---------------------------------------------------------------- the suite

/** Every test the wiki lists: {format, name, pass (OpenMPT revision or null), anchor}. */
export async function listTests(dir = SUITE_DIR) {
  const out = [];
  for (const f of FORMATS) {
    const wiki = await readFile(join(dir, "wiki", f.toUpperCase() + ".wiki"), "utf8");
    const seen = new Set();
    for (const m of wiki.matchAll(/\{\{Testcase\|format=([^|}]*)\|name=([^|}]*)(?:\|pass=([^|}]*))?\}\}/g)) {
      const name = m[2].trim();
      if (seen.has(name)) continue;
      seen.add(name);
      const pass = (m[3] ?? "").trim();
      out.push({ format: f, name, pass: pass || null });
    }
  }
  return out;
}

async function fetchSuite(dir) {
  for (const f of FORMATS) {
    const F = f.toUpperCase();
    await mkdir(join(dir, "wiki"), { recursive: true });
    await mkdir(join(dir, f), { recursive: true });
    const res = await fetch(`https://wiki.openmpt.org/index.php?title=Development:_Test_Cases/${F}&action=raw`);
    if (!res.ok) throw new Error(`${F}: HTTP ${res.status}`);
    await writeFile(join(dir, "wiki", F + ".wiki"), await res.text());
  }
  for (const t of await listTests(dir)) {
    const path = join(dir, t.format, t.name);
    if (existsSync(path)) continue;
    const res = await fetch(FILE_URL(t.format, t.name));
    if (!res.ok) { console.error(`${t.format}/${t.name}: HTTP ${res.status}`); continue; }
    await writeFile(path, new Uint8Array(await res.arrayBuffer()));
    console.log(`${t.format}/${t.name}`);
  }
}

// ---------------------------------------------------------------- rendering

function run(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => resolve({ code, out, err }));
    p.on("error", (e) => resolve({ code: -1, out, err: String(e) }));
  });
}

/** Interleaved stereo float32 from a WAVE file (format 3 float or 1 PCM16). */
export function readWav(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 12, fmt = 0, ch = 2, bits = 32, data = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString("latin1", p, p + 4);
    const len = dv.getUint32(p + 4, true);
    if (id === "fmt ") { fmt = dv.getUint16(p + 8, true); ch = dv.getUint16(p + 10, true); bits = dv.getUint16(p + 22, true); }
    if (id === "data") data = [p + 8, Math.min(len, buf.length - p - 8)];
    p += 8 + len + (len & 1);
  }
  if (fmt === 0xfffe) fmt = 3;
  const [off, len] = data;
  const n = Math.floor(len / (bits / 8) / ch);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) {
    const k = i * ch + Math.min(c, ch - 1);
    out[i * 2 + c] = fmt === 3 ? dv.getFloat32(off + k * 4, true) : dv.getInt16(off + k * 2, true) / 32768;
  }
  return out;
}

async function renderReference(src, format, work, tag = "") {
  const tmp = join(work, tag + basename(src));
  await copyFile(src, tmp);
  const r = await run("openmpt123", ["--quiet", "--render", "--output-type", "wav", "--samplerate",
    String(SAMPLING_RATE), "--channels", "2", "--float", "--force",
    "--stereo", String(SEPARATION[format]),
    // libopenmpt fades the song out over 100 ms past its end by default;
    // a Taud song stops at its end, so stop there too.
    "--ctl", "play.at_end=stop", tmp]);
  if (r.code !== 0) throw new Error("openmpt123: " + r.err.trim());
  return readWav(await readFile(tmp + ".wav"));
}

async function renderOurs(src, format, work, seconds) {
  const taud = join(work, basename(src) + ".taud");
  const r = await run("python3", [join(WORKER, "vendor/converters", CONVERTER[format]), src, taud]);
  if (r.code !== 0) throw new Error("converter: " + (r.err.trim().split("\n").pop() || `exit ${r.code}`));
  const doc = parseTaud(await readFile(taud));
  // Swing and the random waveforms draw from the engine's generator: seed it
  // per test so a verdict does not depend on the run. (libopenmpt randomises
  // the same things; tests built on them are noted as such.)
  setRandomSource(makeSeededRandom(414));
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  const out = renderSong(eng, seconds);
  return { pcm: out.f32, taud, convLog: r.out + r.err };
}

// ---------------------------------------------------------------- comparing

export const HOP = 480;          // 10 ms at 48 kHz
const WIN = 2048;
const FLOOR_DB = -80;
const ACTIVE_DB = -50;           // a window either render reaches counts
const LAG_MAX = 10;              // ±100 ms of global alignment
const BANDS = (() => {           // semitone bands, 40 Hz … 16 kHz
  const b = [];
  for (let f = 40; f < 16000; f *= 2 ** (1 / 12)) b.push(f);
  return b;
})();

/**
 * Per side and window: RMS level in dB and the semitone-band magnitudes.
 * `panLaw` "linear" reads a render panned by a linear law as the same voices
 * panned at constant power, Taud's law: band by band, a band's left and
 * right are one voice of loudness l + r at pan x = r / (l + r), which
 * constant power places at (l + r)·cos(π/2 · x) and (l + r)·sin(π/2 · x),
 * scaled by √½ so a centred voice keeps its level (most of the suite is
 * centred, so the level offsets and the activity threshold stay where they
 * were) and a hard-panned one comes out 3 dB down. Exact for one voice, and
 * close for several, which mostly sound in different bands. The window's
 * level moves by its band energy's ratio.
 */
export function analyse(pcm, frames, panLaw = "power", hardSide = 0) {
  const fft = new Fft(WIN);
  const { win } = hannWindow(WIN);
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  const nWin = Math.max(1, Math.ceil(frames / HOP));
  const binHz = SAMPLING_RATE / WIN;
  const bandOf = new Int16Array(WIN / 2).fill(-1);
  for (let k = 1; k < WIN / 2; k++) {
    const hz = k * binHz;
    for (let b = 0; b < BANDS.length; b++) {
      const lo = BANDS[b] * 2 ** (-1 / 24), hi = BANDS[b] * 2 ** (1 / 24);
      if (hz >= lo && hz < hi) { bandOf[k] = b; break; }
    }
  }
  // Bins below a band's width fall in no band; give them their nearest.
  for (let k = 1; k < WIN / 2; k++) if (bandOf[k] < 0 && k * binHz < 16000 && k * binHz > 30) {
    const hz = k * binHz;
    let best = 0;
    for (let b = 1; b < BANDS.length; b++) if (Math.abs(Math.log(BANDS[b] / hz)) < Math.abs(Math.log(BANDS[best] / hz))) best = b;
    bandOf[k] = best;
  }
  const sides = [];
  for (let c = 0; c < 2; c++) {
    const db = new Float32Array(nWin);
    const spec = new Float32Array(nWin * BANDS.length);
    for (let w = 0; w < nWin; w++) {
      const start = w * HOP - WIN / 2 + HOP / 2;
      let ss = 0;
      for (let i = 0; i < HOP; i++) {
        const n = w * HOP + i;
        const v = n < frames ? pcm[n * 2 + c] : 0;
        ss += v * v;
      }
      db[w] = Math.max(FLOOR_DB, 10 * Math.log10(ss / HOP + 1e-30));
      for (let i = 0; i < WIN; i++) {
        const n = start + i;
        re[i] = (n >= 0 && n < frames ? pcm[n * 2 + c] : 0) * win[i];
        im[i] = 0;
      }
      fft.run(re, im);
      for (let k = 1; k < WIN / 2; k++) {
        const b = bandOf[k];
        if (b >= 0) spec[w * BANDS.length + b] += re[k] * re[k] + im[k] * im[k];
      }
      for (let b = 0; b < BANDS.length; b++) spec[w * BANDS.length + b] = Math.sqrt(spec[w * BANDS.length + b]);
    }
    sides.push({ db, spec });
  }
  const twins = panLaw === "linear" ? toConstantPower(sides, nWin, BANDS.length) : null;
  return { nWin, sides, twins, hardSide };
}

// Two channels playing the same thing hard left and hard right cannot be told
// from one in the centre, and at constant power the two are not as loud as it
// (3 dB, where they are fully apart). Many tests are built that way: "left =
// right". Up to this difference between the sides (of their sum) the one
// reading is out by the same 3 dB for either, to within half a decibel;
// toConstantPower marks the window, having read it as one voice.
const ALIKE = 0.3;

/** The same analysis with its alike windows read as two voices, or null where
 *  they are not most of what sounds. */
function readApart(ref) {
  if (!ref.twins) return null;
  let on = 0, alike = 0;
  for (let w = 0; w < ref.nWin; w++) if (Math.max(ref.sides[0].db[w], ref.sides[1].db[w]) > ACTIVE_DB) { on++; alike += ref.twins[w]; }
  if (alike * 2 <= on) return null;
  const at = Math.PI / 2 * ref.hardSide;
  const apartDb = 20 * Math.log10((Math.cos(at) + Math.sin(at)) * Math.SQRT1_2);
  return { ...ref, twins: null, sides: ref.sides.map((s) => ({ ...s, db: s.db.map((d, w) => (ref.twins[w] && d > FLOOR_DB ? Math.max(FLOOR_DB, d + apartDb) : d)) })) };
}

function toConstantPower(sides, nWin, B) {
  const [L, R] = sides;
  const twins = new Uint8Array(nWin);
  for (let w = 0; w < nWin; w++) {
    let el = 0, er = 0, el2 = 0, er2 = 0, sum = 0, diff = 0;
    for (let b = 0; b < B; b++) {
      const i = w * B + b;
      const l = L.spec[i], r = R.spec[i], a = l + r;
      el += l * l; er += r * r;
      sum += a; diff += Math.abs(l - r);
      if (a > 0) {
        const x = r / a;
        L.spec[i] = a * Math.SQRT1_2 * Math.cos(Math.PI / 2 * x);
        R.spec[i] = a * Math.SQRT1_2 * Math.sin(Math.PI / 2 * x);
      }
      el2 += L.spec[i] * L.spec[i]; er2 += R.spec[i] * R.spec[i];
    }
    if (el > 0 && el2 > 0 && L.db[w] > FLOOR_DB) L.db[w] = Math.max(FLOOR_DB, L.db[w] + 10 * Math.log10(el2 / el));
    if (er > 0 && er2 > 0 && R.db[w] > FLOOR_DB) R.db[w] = Math.max(FLOOR_DB, R.db[w] + 10 * Math.log10(er2 / er));
    twins[w] = sum > 0 && diff < ALIKE * sum ? 1 : 0;
  }
  return twins;
}

/**
 * Compare two analyses. `gainDb` is added to ours first (the two players mix
 * at different overall levels; see `calibrate`). Returns per side the mean
 * level error over active windows, the energy-weighted spectral similarity
 * (cosine of the band magnitudes), the active share, and the global lag.
 */
export function compare(ref, ours, gainDb) {
  const cmp = compareAs(ref, ours, gainDb), apart = readApart(ref);
  if (!apart) return cmp;
  const other = compareAs(apart, ours, gainDb);
  const worst = (c) => Math.max(c.sides[0].levelErr, c.sides[1].levelErr);
  return worst(other) < worst(cmp) ? other : cmp;
}

function compareAs(ref, ours, gainDb) {
  const n = ref.nWin;
  const ourDb = (s, w) => (w >= 0 && w < ours.nWin ? Math.max(FLOOR_DB, ours.sides[s].db[w] + gainDb) : FLOOR_DB);
  // Global lag: the shift of our level curve that best matches theirs.
  let lag = 0, bestErr = Infinity;
  for (let l = -LAG_MAX; l <= LAG_MAX; l++) {
    let err = 0, cnt = 0;
    for (let s = 0; s < 2; s++) for (let w = 0; w < n; w++) {
      const a = ref.sides[s].db[w], b = ourDb(s, w + l);
      if (a > ACTIVE_DB || b > ACTIVE_DB) { err += Math.abs(a - b); cnt++; }
    }
    const e = cnt ? err / cnt : 0;
    if (e < bestErr - 1e-9 || (Math.abs(e - bestErr) < 1e-9 && Math.abs(l) < Math.abs(lag))) { bestErr = e; lag = l; }
  }
  const sides = [];
  const B = BANDS.length;
  const G = 10 ** (gainDb / 20);
  for (let s = 0; s < 2; s++) {
    let err = 0, cnt = 0, simW = 0, sim = 0, loud = 0, quiet = 0;
    for (let w = 0; w < n; w++) {
      const a = ref.sides[s].db[w], b = ourDb(s, w + lag);
      if (!(a > ACTIVE_DB || b > ACTIVE_DB)) continue;
      cnt++;
      err += Math.min(40, Math.abs(a - b));
      if (b > a + 6) loud++;
      if (a > b + 6) quiet++;
      const wo = w + lag;
      if (wo < 0 || wo >= ours.nWin) continue;
      let dot = 0, na = 0, nb = 0;
      for (let k = 0; k < B; k++) {
        const x = ref.sides[s].spec[w * B + k], y = ours.sides[s].spec[wo * B + k] * G;
        dot += x * y; na += x * x; nb += y * y;
      }
      const weight = 10 ** (Math.max(a, b) / 20);
      if (na > 0 && nb > 0) sim += weight * dot / Math.sqrt(na * nb);
      simW += weight;
    }
    sides.push({
      levelErr: cnt ? err / cnt : 0,
      spectral: simW ? sim / simW : 1,
      active: cnt / n,
      tooLoud: cnt ? loud / cnt : 0,
      tooQuiet: cnt ? quiet / cnt : 0,
    });
  }
  return { lagMs: lag * HOP * 1000 / SAMPLING_RATE, sides };
}

/** A fitted level offset (median of per-window differences where both sound). */
export function fitGain(ref, ours) {
  const d = [];
  for (let s = 0; s < 2; s++) for (let w = 0; w < Math.min(ref.nWin, ours.nWin); w++) {
    const a = ref.sides[s].db[w], b = ours.sides[s].db[w];
    if (a > -40 && b > -40) d.push(a - b);
  }
  if (!d.length) return null;
  d.sort((x, y) => x - y);
  return d[d.length >> 1];
}

// The thresholds. A PASS sounds the same: level within ~2 dB on average and
// the same spectrum window for window. APPROXIMATE is recognisably the same
// music with a difference a careful listener hears. Everything else FAILS.
export const PASS = { levelErr: 2.5, spectral: 0.94, lagMs: 30 };
export const APPROX = { levelErr: 6, spectral: 0.8, lagMs: 100 };

export function verdictOf(cmp) {
  if (!cmp) return "error";
  const worst = (k, f) => f(cmp.sides[0][k], cmp.sides[1][k]);
  const lvl = worst("levelErr", Math.max), spec = worst("spectral", Math.min);
  const lag = Math.abs(cmp.lagMs);
  if (lvl <= PASS.levelErr && spec >= PASS.spectral && lag <= PASS.lagMs) return "pass";
  if (lvl <= APPROX.levelErr && spec >= APPROX.spectral && lag <= APPROX.lagMs) return "approximate";
  return "fail";
}

// ---------------------------------------------------------------- the run

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/** Run tests; returns [{format, name, verdict, gainDb, cmp, error}] (gain fitted later). */
export async function runSuite({ dir = SUITE_DIR, only = null, format = null, keep = null, gains = null } = {}) {
  let tests = await listTests(dir);
  if (format) tests = tests.filter((t) => t.format === format);
  if (only?.length) tests = tests.filter((t) => only.includes(t.name) || only.includes(`${t.format}/${t.name}`));
  let work = keep;
  if (work) await mkdir(work, { recursive: true });
  else { await mkdir(WORK_DIR, { recursive: true }); work = await mkdtemp(join(WORK_DIR, "run-")); }
  try {
    return await runIn(dir, tests, work, keep, gains);
  } finally {
    if (!keep) await rm(work, { recursive: true, force: true });
  }
}

async function runIn(dir, tests, work, keep, gains) {
  const rows = await pool(tests, Math.max(1, Math.min(8, cpus().length)), async (t) => {
    const src = join(dir, t.format, t.name);
    const row = { format: t.format, name: t.name, openmpt: t.pass };
    try {
      const ref = await renderReference(src, t.format, work);
      const refFrames = ref.length / 2;
      const seconds = Math.min(180, Math.ceil(refFrames / SAMPLING_RATE) + 2);
      const ours = await renderOurs(src, t.format, work, seconds);
      row.refA = analyse(ref, refFrames, PAN_LAW[t.format], HARD_SIDE[t.format]);
      // A test whose reference is not the same twice (volume / pan swing,
      // random waveforms: libopenmpt draws them afresh each run) cannot be
      // matched sample by sample; it is marked and the gate leaves it out.
      const ref2 = await renderReference(src, t.format, work, "again-");
      row.refB = analyse(ref2, ref2.length / 2, PAN_LAW[t.format], HARD_SIDE[t.format]);
      const self = compare(row.refA, row.refB, 0);
      row.random = self.sides.some((x) => x.levelErr > 0.5 || x.spectral < 0.99);
      row.ourA = analyse(ours.pcm, ours.pcm.length / 2);
      row.seconds = +(refFrames / SAMPLING_RATE).toFixed(2);
      if (keep) await writeWavF32(join(work, t.name + ".ours.wav"), ours.pcm);
    } catch (e) {
      row.error = String(e.message ?? e).slice(0, 300);
    }
    return row;
  });
  // One level offset per format: the median of every test's fitted offset —
  // the players' mix levels differ by a constant, which is not a test failure.
  const g = { ...(gains ?? {}), ...LONE_VOICE };
  for (const f of FORMATS) {
    if (g[f] != null) continue;
    const fits = rows.filter((r) => r.format === f && r.refA).map((r) => fitGain(r.refA, r.ourA)).filter((x) => x != null).sort((a, b) => a - b);
    if (fits.length) g[f] = +fits[fits.length >> 1].toFixed(2);
  }
  for (const r of rows) {
    if (r.refA) {
      r.gainDb = g[r.format] ?? 0;
      r.cmp = compare(r.refA, r.ourA, r.gainDb);
      // Even a test that is not random differs by a hair from one reference
      // render to the next: one that stands on a threshold gets the worse of
      // the two verdicts, or the gate would turn on the draw.
      const other = compare(r.refB, r.ourA, r.gainDb);
      if (RANK[verdictOf(other)] < RANK[verdictOf(r.cmp)]) r.cmp = other;
    }
    r.verdict = r.error ? "error" : verdictOf(r.cmp);
    delete r.refA; delete r.refB; delete r.ourA;
  }
  return { rows, gains: g };
}

async function writeWavF32(path, pcm) {
  const n = pcm.length;
  const b = Buffer.alloc(44 + n * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SAMPLING_RATE, 24); b.writeUInt32LE(SAMPLING_RATE * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34);
  b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) b.writeFloatLE(pcm[i], 44 + i * 4);
  await writeFile(path, b);
}

/** The compact record results.json keeps per test. */
export function recordOf(r) {
  const o = { verdict: r.verdict };
  if (r.random) o.random = true;
  if (r.error) o.error = r.error;
  if (r.cmp) {
    o.level = r.cmp.sides.map((s) => +s.levelErr.toFixed(2));
    o.spectral = r.cmp.sides.map((s) => +s.spectral.toFixed(3));
    o.lagMs = r.cmp.lagMs;
  }
  return o;
}

export const RANK = { pass: 3, approximate: 2, fail: 1, error: 0 };

// ---------------------------------------------------------------- the doc

async function gitHead() {
  const r = await run("git", ["-C", REPO, "rev-parse", "--short=10", "HEAD"]);
  return r.out.trim();
}

const VERDICT_WORD = { pass: "Passes", approximate: "Approximate", fail: "Fails", error: "Does not convert" };
/** Off the reference because Taud keeps another tracker's rule on purpose. */
const byDesign = (r, n) => n?.status === "deviation" && (r.verdict === "fail" || r.verdict === "approximate");

export function renderDoc(results, notes) {
  const L = [];
  const at = results.commit;
  L.push("# OpenMPT's player test suite in Microtone", "");
  L.push("A developer's record, not a feature list: how Microtone's converters and its Taud engine play [OpenMPT's player test suite](https://wiki.openmpt.org/Development:_Test_Cases) — the small modules OpenMPT's developers wrote, each exposing one playback rule of ProTracker, Scream Tracker 3, FastTracker 2 or Impulse Tracker. Each test is converted by Microtone's converter for its format, played by the Taud engine, and compared with libopenmpt's rendering of the original, which passes nearly all of them. Both renders stop where the song ends (libopenmpt's 100 ms fade-out past the end is switched off).", "");
  L.push(`Results as of commit \`${at}\`${at.endsWith("-dirty") ? " (plus uncommitted converter or engine changes)" : ""} (${results.date}), libopenmpt ${results.libopenmpt}. Regenerate with \`node tools/openmpt-suite.js run --write\` and \`node tools/openmpt-suite.js doc\` (from \`microtone-worker/\`; the modules are fetched with \`node tools/openmpt-suite.js fetch\`).`, "");
  L.push("## How a test is judged", "");
  L.push("Both renders are cut into 10 ms windows. Per side (left, right) and per window the harness measures the level and the magnitude of every semitone band from 40 Hz to 16 kHz, after one level offset per format (the two players mix at different overall levels) and one global shift of up to ±100 ms.", "");
  L.push("libopenmpt pans MOD, S3M and IT linearly (left and right add up to the same level at every pan), where the Taud engine pans at constant power (their powers do), so a centred voice sits up to 3 dB louder against a hard-panned one in Taud. That is the engine's law and stays so; the harness reads libopenmpt's render of those formats as the same voices panned at constant power, semitone band by semitone band, before comparing. Two channels that play the same thing hard left and hard right read as one centred voice there, up to 3 dB louder than they are; where a test's two sides are alike, it is compared both ways and the nearer counts. XM's square-root law is constant power already.",
    "libopenmpt also draws ProTracker's hard left and right halfway in; mod2taud keeps them wider (32 and 223 of 255), so MODs are rendered with openmpt123's stereo separation at 150 %, where the two agree.", "");
  L.push(`- **Passes**: on average within ${PASS.levelErr} dB of libopenmpt's level, spectra alike (cosine similarity ≥ ${PASS.spectral}), within ${PASS.lagMs} ms.`);
  L.push(`- **Approximate**: within ${APPROX.levelErr} dB and ≥ ${APPROX.spectral}: the same music with a difference a careful listener hears. Where the difference is understood and accepted, the notes below say so.`);
  L.push("- **Fails**: anything further off. **Does not convert**: the converter or the render stopped.");
  L.push("- **… by design**: an intentional deviation. The trackers disagree about the rule the test pins, and Taud keeps Impulse Tracker's (below). It is counted with the others and will not be \"fixed\".", "");
  L.push("The thresholds judge sound, not bits: the Taud engine resamples, ramps and dithers in its own way, and the suite itself asks for correct playback, not identical output.", "");
  L.push("## Rules for fixing what fails", "");
  L.push("1. The engine stays consistent and simple, without conditional hacks. Inconsistency and hacks stay inside the converters.");
  L.push("2. A correct engine behaviour is never changed to accommodate one format's regression test.");
  L.push("3. Every compatibility exception has a named format, a documented rationale, and a regression test (this suite's recorded verdict is one).", "");
  const counts = {};
  for (const f of FORMATS) counts[f] = { pass: 0, approximate: 0, fail: 0, error: 0, design: 0 };
  for (const [key, r] of Object.entries(results.tests)) {
    const c = counts[key.split("/")[0]];
    c[r.verdict]++;
    if (byDesign(r, notes.tests?.[key])) c.design++;
  }
  L.push("## Summary", "");
  L.push("| Format | Tests | Passes | Approximate | Fails | Does not convert | Of these, by design |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const f of FORMATS) {
    const c = counts[f];
    L.push(`| ${f.toUpperCase()} | ${c.pass + c.approximate + c.fail + c.error} | ${c.pass} | ${c.approximate} | ${c.fail} | ${c.error} | ${c.design} |`);
  }
  L.push("");
  const unimpl = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "unimplemented");
  const approxOk = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "approximate");
  const deviations = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "deviation");
  if (deviations.length) {
    L.push("## Off by design: Taud keeps Impulse Tracker's rule", "");
    L.push(notes.deviation, "");
    for (const [k, n] of deviations) L.push(`- \`${k}\`${results.tests[k] && !byDesign(results.tests[k], n) ? " (passes all the same)" : ""}: ${n.why}`);
    L.push("");
  }
  if (notes.unimplemented?.length || unimpl.length) {
    L.push("## Left unimplemented, and why", "");
    for (const u of notes.unimplemented ?? []) L.push(`- **${u.what}** (${u.formats}): ${u.why}`);
    for (const [k, n] of unimpl) L.push(`- \`${k}\`: ${n.why}`);
    L.push("");
  }
  if (approxOk.length) {
    L.push("## Approximate on purpose", "");
    for (const [k, n] of approxOk) L.push(`- \`${k}\`: ${n.why}`);
    L.push("");
  }
  for (const f of FORMATS) {
    L.push(`## ${f.toUpperCase()}`, "");
    L.push(`Descriptions: [OpenMPT wiki, ${f.toUpperCase()} test cases](${WIKI(f.toUpperCase())}).`, "");
    L.push("| Test | Result | Since | Level error L / R (dB) | Spectral L / R | Notes |", "|---|---|---|---|---|---|");
    const keys = Object.keys(results.tests).filter((k) => k.startsWith(f + "/")).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    for (const k of keys) {
      const r = results.tests[k];
      const n = notes.tests?.[k];
      const name = k.slice(f.length + 1);
      const lvl = r.level ? r.level.map((x) => x.toFixed(1)).join(" / ") : "–";
      const sp = r.spectral ? r.spectral.map((x) => x.toFixed(2)).join(" / ") : "–";
      let note = n ? n.why : (r.error ?? "");
      if (n?.status === "unimplemented") note = "Unimplemented: " + note;
      if (n?.status === "approximate") note = "Accepted: " + note;
      if (n?.status === "fixed") note = "Fixed: " + note;
      if (n?.status === "deviation") note = "By design: " + note;
      if (r.random) note = "Random by design: libopenmpt's own renders differ from run to run, so this one is not gated. " + note;
      note = note.replace(/\|/g, "\\|");
      L.push(`| [${name}](${FILE_URL(f, name)}) | ${VERDICT_WORD[r.verdict]}${byDesign(r, n) ? " by design" : ""} | ${r.since ? "`" + r.since + "`" : ""} | ${lvl} | ${sp} | ${note} |`);
    }
    L.push("");
  }
  L.push("## Licence", "");
  L.push("The test modules and their descriptions are OpenMPT's, from the OpenMPT wiki, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); neither is copied into this repository. This page links to them and records only Microtone's own results.", "");
  return L.join("\n");
}

// ---------------------------------------------------------------- CLI

const isMain = process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]));
if (isMain) {
  const argv = process.argv.slice(2);
  const cmd = argv.shift();
  const opt = (name) => { const i = argv.indexOf(name); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
  const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
  if (cmd === "fetch") {
    await fetchSuite(SUITE_DIR);
  } else if (cmd === "run") {
    const write = flag("--write");
    const refit = flag("--refit");
    const keep = opt("--keep");
    const format = opt("--format");
    const old = existsSync(RESULTS) ? JSON.parse(await readFile(RESULTS, "utf8")) : null;
    const t0 = performance.now();
    // The level offsets are fitted once and kept: refitting on every run
    // would let a change somewhere move every verdict a little.
    // …unless they were measured by another comparison than this one.
    const kept = refit ? null : { ...(old?.gains ?? {}) };
    for (let m = (old?.metric ?? 1) + 1; kept && m <= METRIC; m++) {
      for (const f of METRIC_FORMATS[m] ?? []) delete kept[f];
    }
    const { rows, gains } = await runSuite({ only: argv, format, keep, gains: kept });
    let changed = 0;
    for (const r of rows) {
      const key = `${r.format}/${r.name}`;
      const was = old?.tests?.[key]?.verdict;
      const mark = was && was !== r.verdict ? (RANK[r.verdict] > RANK[was] ? `  ↑ was ${was}` : `  ↓ WAS ${was}`) : "";
      if (mark) changed++;
      const c = r.cmp ? `lvl ${r.cmp.sides.map((s) => s.levelErr.toFixed(1)).join("/")} spec ${r.cmp.sides.map((s) => s.spectral.toFixed(2)).join("/")} lag ${r.cmp.lagMs}` : r.error;
      console.log(`${r.verdict.padEnd(11)} ${key.padEnd(36)} ${c}${r.random ? "  (random)" : ""}${mark}`);
    }
    const tally = {};
    for (const r of rows) tally[r.verdict] = (tally[r.verdict] ?? 0) + 1;
    console.log(`\n${rows.length} tests in ${((performance.now() - t0) / 1000).toFixed(0)} s:`, tally, "gains", gains, changed ? `${changed} changed` : "");
    if (write) {
      const ver = (await run("openmpt123", ["--short-version"])).out.trim();
      // Record AFTER committing the change: `commit` is the tree the verdicts
      // were measured on, and a test's `since` the commit at which it first
      // reached its present verdict.
      // A tree whose converters or engine differ from HEAD is recorded as
      // `<HEAD>-dirty`; the next --write on a clean tree replaces the mark
      // with the commit that holds the change.
      const clean = await gitHead();
      const dirty = (await run("git", ["-C", REPO, "status", "--porcelain", "--", "core", "microtone-worker/vendor/converters"])).out.trim();
      if (dirty) console.warn("warning: converters or engine have uncommitted changes — recorded as " + clean + "-dirty; --write again after committing");
      const head = dirty ? clean + "-dirty" : clean;
      const tests = { ...(argv.length || format ? old?.tests ?? {} : {}) };
      for (const r of rows) {
        const key = `${r.format}/${r.name}`;
        const rec = recordOf(r);
        const was = old?.tests?.[key];
        rec.since = was && was.verdict === rec.verdict && was.since ? was.since : head;
        if (!dirty && rec.since.endsWith("-dirty")) rec.since = head;
        tests[key] = rec;
      }
      const sorted = Object.fromEntries(Object.keys(tests).sort().map((k) => [k, tests[k]]));
      const res = { commit: head, date: new Date().toISOString().slice(0, 10), libopenmpt: ver, metric: METRIC, gains, tests: sorted };
      await writeFile(RESULTS, JSON.stringify(res, null, 1) + "\n");
      console.log("wrote", RESULTS);
    }
  } else if (cmd === "doc") {
    const results = JSON.parse(await readFile(RESULTS, "utf8"));
    const notes = existsSync(NOTES) ? JSON.parse(await readFile(NOTES, "utf8")) : {};
    await writeFile(DOC, renderDoc(results, notes));
    console.log("wrote", DOC);
  } else {
    console.error("usage: openmpt-suite.js fetch | run [names…] [--write] [--keep dir] [--format f] | doc");
    process.exit(2);
  }
}
