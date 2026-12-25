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
//        --keep <dir>                            keep the .taud and both renders
//        --format xm|it|s3m|mod                  one format only
//                                                then the same against the ORIGINAL trackers,
//                                                as tools/originals.py recorded them; alone:
//                                                node tools/openmpt-originals.js [names…]
//                                                (JUDGE below says whose verdict counts)
//   node tools/openmpt-suite.js doc              write OPENMPT_TEST_SUITE.md
//
// The modules are NOT in this repository: they live where OPENMPT_TESTS
// points, by default tsvm's reference_materials/openmpt-tests/
// (<dir>/<format>/<name>, <dir>/wiki/<FORMAT>.wiki).
//
// A run works in a folder of its own (the conversions and both renders, some
// hundreds of MB) under OPENMPT_WORK, by default WORK_DIR below — the system
// temp folder only where that drive is missing — and removes it when done,
// unless --keep names a folder to keep them in. OPENMPT_CONVERTERS names a
// folder with another version of the converters.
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
import { isMainThread } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { parseTaud } from "../core/format/taud-parse.js";
import { TaudEngine } from "../core/engine/engine.js";
import { SAMPLING_RATE, TRACKER_CHUNK, INTERP_A500, INTERP_A1200 } from "../core/engine/constants.js";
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
export const ORIGINALS_AT = join(WORKER, "test/openmpt/originals.json");
export const FORMATS = ["mod", "s3m", "xm", "it"];
// Who decides a format's verdicts, for the gate and the page: the ORIGINAL
// tracker's recordings (openmpt-originals.js) or libopenmpt. One format at a
// time (the user, 2026-12-24): Scream Tracker 3's cannot judge the tests that
// cancel two lanes yet, nor pt2-clone's the lags of 10 to 60 ms.
export const JUDGE = { mod: "original", s3m: "original", xm: "original", it: "original" };
/** A test's record by the judge of its format ("original" wants a recording).
 *  notes.json `beyond` names the tests that turn on something the program we
 *  recorded does not have: openmpt-originals.js leaves them out, and
 *  libopenmpt decides. */
export function judged(key, results, originals) {
  const theirs = results.tests[key], own = originals?.tests?.[key];
  return JUDGE[key.split("/")[0]] === "original" && own ? { ...own, ...(theirs?.random && { random: true }) } : theirs;
}
// libopenmpt's pan law per format. It pans MOD, S3M and IT linearly (left
// + right constant: measured, an IT voice at X40 is ¾ : ¼ of one at X00),
// Taud at constant power (left² + right² constant) — and the engine keeps
// its law (TODO 415, decided 2026-12-09): panGains. An XM goes by who wrote it: FT2's
// own law is the square root, a constant-power law, which xm2taud maps through
// the pan's angle; but OpenMPT before 1.22.07.19 panned XMs linearly, and
// libopenmpt still does with the files it wrote (Load_xm.cpp m_nMixLevels),
// two thirds of this suite's. A mix level stored in the file ("PMM.", backwards
// there) is read last: 5 is FT2's.
export const PAN_LAW = { mod: "linear", s3m: "linear", it: "linear", xm: "power" };
export function panLawOf(format, bytes) {
  if (format !== "xm") return PAN_LAW[format];
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stored = b.lastIndexOf(".MMP");
  if (stored >= 0) return b[stored + 6] === 5 ? "power" : "linear";
  const v = /^OpenMPT (\d+)\.(\d+)\.(\d+)\.(\d+)/.exec(b.toString("latin1", 38, 58));
  if (!v) return "power";
  const since = [0x1, 0x22, 0x07, 0x19], at = since.findIndex((x, i) => x !== parseInt(v[i + 1], 16));
  return at >= 0 && parseInt(v[at + 1], 16) < since[at] ? "linear" : "power";
}
// openmpt123's stereo separation, per cent. libopenmpt draws an Amiga's hard
// left and right in to ¼ : ¾; mod2taud's own choice is 32/255 : 223/255, and
// at 150 % libopenmpt's channels stand exactly there (measured: a lone
// channel's far side is 0.250 of the whole at 100 %, 0.125 at 150 %). How wide
// an Amiga is played is a listener's setting, not a test's. The other formats
// say where their channels are.
export const SEPARATION = { mod: 150, s3m: 100, xm: 100, it: 100 };
// What libopenmpt plays a lone voice above (below, here) ours by, dB, ours at
// its pan law (panGains): measured on a square wave of each format, the same at
// every pan, and never fitted over the tests. An XM's goes with its law.
const LONE_VOICE = { mod: -6.02, s3m: -8.54, it: -3.09, xm: -2.57, "xm, linear": -5.58 };
const levelOf = (format, law) => LONE_VOICE[law === PAN_LAW[format] ? format : `${format}, ${law}`];
// The comparison's version, recorded with the results (results.json `metric`).
// 5: an XM's pan law and level by the tracker that wrote it.
// 6: our voices are played at the reference's pan law (panGains), where the
//    reference used to be read as one at ours, band by band: two channels hard
//    left and right that play nearly the same thing were taken for one voice
//    near the centre. MODs without the Amiga 500's filter; everything over 30 Hz.
// 7: lanes that cancel are judged by whether they cancel, not by the sound of
//    what is left of them (CANCELLED); nothing is told apart under ACTIVE_DB;
//    a few clicks are not averaged over themselves alone (LEAST).
export const METRIC = 7;

/**
 * What a voice our engine mixed at `pan` (0…255; cos and sin of π·pan ÷ 512)
 * has left and right in a player that pans by `law`: `(pan) => [l, r]`, or null
 * where that is our own law. Scaled so that a voice in the centre keeps its
 * level. An XM's pan came through FT2's square root (xm2taud), so an XM a
 * linear player reads stands at the square of our gains.
 */
export function panGains(format, law) {
  if (law === "power") return null;
  if (format === "xm") return (pan) => { const t = Math.PI * pan / 512; return [Math.SQRT2 * Math.cos(t) ** 2, Math.SQRT2 * Math.sin(t) ** 2]; };
  return (pan) => [Math.SQRT2 * (1 - pan / 256), Math.SQRT2 * pan / 256];
}
// The converters to try: ours, or another version of them, to compare.
const CONVERTERS = process.env.OPENMPT_CONVERTERS || join(WORKER, "vendor/converters");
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

export async function renderOurs(src, format, work, seconds, law = "power") {
  const taud = join(work, basename(src) + ".taud");
  const r = await run("python3", [join(CONVERTERS, CONVERTER[format]), src, taud]);
  if (r.code !== 0) throw new Error("converter: " + (r.err.trim().split("\n").pop() || `exit ${r.code}`));
  return { ...await renderTaud(taud, seconds, { gains: panGains(format, law) }), taud, convLog: r.out + r.err };
}

/**
 * Tap `eng`'s voices one by one. Two things are made of them:
 *
 * - with `gains`, its float bus holds them panned by those instead of the
 *   engine's law. The stem tap hands over, once a chunk is mixed, every voice's
 *   share of every frame ahead of its pan, and the pan it was mixed at; the bus
 *   gets the difference the other law makes. Exact but for a stereo sample away
 *   from the centre, whose two sides the tap adds up, and a peak the bus clipped.
 * - `apart`, per frame and side the sum of the voices' SQUARES: what they would
 *   measure if none cancelled another (`compare`), over 30 Hz as `audible` has it.
 */
function tapVoices(eng, gains, apart) {
  const ts = eng.playheads[0].trackerState, known = new Map(), [b0, b1, a1, a2] = OVER_30;
  let L = ts.mixLeft, R = ts.mixRight, chunk = 0;
  eng.stemBus = {
    add(v, _lane, n, value, pan) {
      let d = known.get(pan);
      if (d === undefined) {
        const t = Math.PI * pan / 512, own = [Math.cos(t), Math.sin(t)], [l, r] = gains ? gains(pan) : own;
        known.set(pan, d = [l - own[0], r - own[1], l * l, r * r]);
      }
      if (gains) {
        if (L.length === 0) { L = ts.mixLeft; R = ts.mixRight; }       // the module's memory grew
        L[n] += value * d[0];
        R[n] += value * d[1];
      }
      // Voices alike (a note and its ghost) share one `v`, each a run of frames.
      if (v.chunk !== chunk) { v.chunk = chunk; v.run = 0; v.last = -1; v.runs ??= []; }
      if (n <= v.last) v.run++;
      v.last = n;
      const at = chunk * TRACKER_CHUNK + n;
      let s = v.runs[v.run];
      if (s === undefined || at !== s.at + 1) s = v.runs[v.run] = { at: 0, x1: 0, x2: 0, y1: 0, y2: 0 };
      const y = b0 * value + b1 * s.x1 + b0 * s.x2 - a1 * s.y1 - a2 * s.y2;
      s.x2 = s.x1; s.x1 = value; s.y2 = s.y1; s.y1 = y; s.at = at;
      if (2 * at + 1 < apart.length) { apart[2 * at] += y * y * d[2]; apart[2 * at + 1] += y * y * d[3]; }
    },
  };
  const next = eng.renderChunk.bind(eng);
  eng.renderChunk = (...args) => { const out = next(...args); chunk++; return out; };
}

/** A converted song as our engine plays it, its clock run `tempoScale` times as
 *  fast, and its voices panned by `gains` (panGains) where the player it is
 *  compared with has another law. */
export async function renderTaud(taud, seconds, { tempoScale = 1, gains = null } = {}) {
  const doc = parseTaud(await readFile(taud));
  // Swing and the random waveforms draw from the engine's generator: seed it
  // per test so a verdict does not depend on the run. (libopenmpt randomises
  // the same things; tests built on them are noted as such.)
  setRandomSource(makeSeededRandom(414));
  const eng = new TaudEngine();
  loadIntoEngine(eng, doc, 0);
  // A MOD is converted for an Amiga 500, whose output is dull. Neither what we
  // recorded nor libopenmpt has that filter, and which Amiga is a listener's
  // setting, as its stereo width is.
  const ts = eng.playheads[0].trackerState;
  if (ts.interpolationMode === INTERP_A500) ts.interpolationMode = INTERP_A1200;
  if (tempoScale !== 1) eng.setTempoScale(tempoScale);
  const apart = new Float32Array((Math.ceil(seconds * SAMPLING_RATE / TRACKER_CHUNK) + 1) * TRACKER_CHUNK * 2);
  tapVoices(eng, gains, apart);
  const out = renderSong(eng, seconds);
  return { pcm: out.f32, apart: apart.subarray(0, out.f32.length), ended: out.halted };
}

// ---------------------------------------------------------------- comparing

export const HOP = 480;          // 10 ms at 48 kHz
const WIN = 2048;
const FLOOR_DB = -80;
const ACTIVE_DB = -50;           // a window either render reaches counts
const LEAST = 30;                // a level error is averaged over 0.3 s of sound at least: in a
                                 // test of a few clicks the two mixers' ramps are all there is
const LAG_MAX = 10;              // ±100 ms of global alignment
// Many tests play a thing twice, one side upside down, and are right when
// nothing is heard. No two mixers cancel to the same speck, so what lies this
// far under the voices that made it (dB; `apart`) counts as cancelled, whatever
// it sounds like. 20 dB is what two voices 0.9 dB or 6 degrees apart leave: a
// closer match than PASS asks of voices that are heard. In the suite's
// cancelling tests both sides are past it nearly throughout (91 % of windows
// and more), in most others in hardly any.
const CANCELLED = 20;
const BANDS = (() => {           // semitone bands, 40 Hz … 16 kHz
  const b = [];
  for (let f = 40; f < 16000; f *= 2 ** (1 / 12)) b.push(f);
  return b;
})();

const OVER_30 = (() => {
  const w = 2 * Math.PI * 30 / SAMPLING_RATE, c = Math.cos(w), al = Math.sin(w) * Math.SQRT1_2, a0 = 1 + al;
  return [(1 + c) / 2 / a0, -(1 + c) / a0, -2 * c / a0, (1 - al) / a0];
})();

/** In place: a second-order high-pass at 30 Hz, both sides. What nobody hears
 *  goes from every render first: an unsigned 8-bit silence is half a step off
 *  zero, and an Amiga's coupling capacitor leaves a 5 Hz tail behind a click. */
export function audible(p) {
  const [b0, b1, a1, a2] = OVER_30;
  for (let ch = 0; ch < 2; ch++) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = ch; i < p.length; i += 2) {
      const x = p[i], y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; p[i] = y;
    }
  }
  return p;
}

/** Per side and window: RMS level in dB and the semitone-band magnitudes. */
export function analyse(pcm, frames) {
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
  return { nWin, sides };
}

/** The level the voices would have if none cancelled another (tapVoices), per
 *  side and window in dB, for `compare` to find beside our analysis. */
export function apartOf(squares, frames) {
  return [0, 1].map((c) => Float32Array.from({ length: Math.max(1, Math.ceil(frames / HOP)) }, (_, w) => {
    let ss = 0;
    for (let n = w * HOP, end = Math.min(frames, n + HOP); n < end; n++) ss += squares[2 * n + c];
    return Math.max(FLOOR_DB, 10 * Math.log10(ss / HOP + 1e-30));
  }));
}

/**
 * Compare two analyses. `gainDb` is added to ours first (the two players mix
 * at different overall levels; see `calibrate`). Returns per side the mean
 * level error over active windows, the energy-weighted spectral similarity
 * (cosine of the band magnitudes), the active share, and the global lag.
 */
export function compare(ref, ours, gainDb) {
  const n = ref.nWin;
  const ourDb = (s, w) => (w >= 0 && w < ours.nWin ? Math.max(FLOOR_DB, ours.sides[s].db[w] + gainDb) : FLOOR_DB);
  // Where our voices cancel, the level down to which theirs need not (ours.apart:
  // apartOf). Elsewhere there is none: a silence against a voice counts in full.
  // Nothing is told apart under ACTIVE_DB, on either side.
  const floorDb = (s, w) => {
    if (!ours.apart || w < 0 || w >= ours.nWin) return ACTIVE_DB;
    const f = ours.apart[s][w] - CANCELLED;
    return ours.sides[s].db[w] <= f ? Math.max(ACTIVE_DB, f + gainDb) : ACTIVE_DB;
  };
  // Whether a window counts: something is heard in it, or voices that cancel
  // sound in it and are rightly not heard.
  const counts = (s, w, l) => ref.sides[s].db[w] > ACTIVE_DB || ourDb(s, w + l) > ACTIVE_DB ||
    Boolean(ours.apart && w + l >= 0 && w + l < ours.nWin && ours.apart[s][w + l] + gainDb > ACTIVE_DB);
  // Global lag: the shift of our level curve that best matches theirs.
  let lag = 0, bestErr = Infinity;
  for (let l = -LAG_MAX; l <= LAG_MAX; l++) {
    let err = 0, cnt = 0;
    for (let s = 0; s < 2; s++) for (let w = 0; w < n; w++) {
      const a = ref.sides[s].db[w], b = ourDb(s, w + l), f = floorDb(s, w + l);
      if (counts(s, w, l)) { err += Math.abs(Math.max(a, f) - Math.max(b, f)); cnt++; }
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
      const f = floorDb(s, w + lag), a = Math.max(ref.sides[s].db[w], f), b = Math.max(ourDb(s, w + lag), f);
      if (!counts(s, w, lag)) continue;
      cnt++;
      if (a === f && b === f) { sim += 10 ** (f / 20); simW += 10 ** (f / 20); continue; }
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
      levelErr: err / Math.max(cnt, LEAST),
      spectral: simW ? sim / simW : 1,
      active: cnt / n,
      tooLoud: cnt ? loud / cnt : 0,
      tooQuiet: cnt ? quiet / cnt : 0,
    });
  }
  return { lagMs: lag * HOP * 1000 / SAMPLING_RATE, sides };
}

// The thresholds. A PASS sounds the same: level within ~2 dB on average and
// the same spectrum window for window. APPROXIMATE is recognisably the same
// music with a difference a careful listener hears. Everything else FAILS.
export const PASS = { levelErr: 2.5, spectral: 0.94, lagMs: 30 };
export const APPROX = { levelErr: 6, spectral: 0.8, lagMs: 100 };

/** Whether two analyses are both silent, but for a click where two lanes that
 *  cancel change together: one render never sounds, the other in one window of
 *  thirty at most. (Averaged over the sounding windows alone, a click is all.) */
export function hush(a, b) {
  const loud = (x) => { let n = 0; for (let w = 0; w < x.nWin; w++) n += Math.max(x.sides[0].db[w], x.sides[1].db[w]) > -50; return n; };
  const [m, n] = [loud(a), loud(b)];
  return Math.min(m, n) === 0 && Math.max(m, n) * 30 <= a.nWin;
}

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

/** Run tests; returns {rows: [{format, name, verdict, gainDb, cmp, error}]}. */
export async function runSuite({ dir = SUITE_DIR, only = null, format = null, keep = null } = {}) {
  let tests = await listTests(dir);
  if (format) tests = tests.filter((t) => t.format === format);
  if (only?.length) tests = tests.filter((t) => only.includes(t.name) || only.includes(`${t.format}/${t.name}`));
  let work = keep;
  if (work) await mkdir(work, { recursive: true });
  else { await mkdir(WORK_DIR, { recursive: true }); work = await mkdtemp(join(WORK_DIR, "run-")); }
  try {
    return await runIn(dir, tests, work, keep);
  } finally {
    if (!keep) await rm(work, { recursive: true, force: true });
  }
}

async function runIn(dir, tests, work, keep) {
  const rows = await pool(tests, Math.max(1, Math.min(8, cpus().length)), async (t) => {
    const src = join(dir, t.format, t.name);
    const row = { format: t.format, name: t.name, openmpt: t.pass };
    try {
      const ref = await renderReference(src, t.format, work);
      const refFrames = ref.length / 2;
      const seconds = Math.min(180, Math.ceil(refFrames / SAMPLING_RATE) + 2);
      const law = panLawOf(t.format, await readFile(src));
      const ours = await renderOurs(src, t.format, work, seconds, law);
      row.gainDb = levelOf(t.format, law);
      for (const pcm of [ref, ours.pcm]) audible(pcm);
      row.refA = analyse(ref, refFrames);
      // A test whose reference is not the same twice (volume / pan swing,
      // random waveforms: libopenmpt draws them afresh each run) cannot be
      // matched sample by sample; it is marked and the gate leaves it out.
      const ref2 = audible(await renderReference(src, t.format, work, "again-"));
      row.refB = analyse(ref2, ref2.length / 2);
      const self = compare(row.refA, row.refB, 0);
      row.random = self.sides.some((x) => x.levelErr > 0.5 || x.spectral < 0.99);
      row.ourA = analyse(ours.pcm, ours.pcm.length / 2);
      row.ourA.apart = apartOf(ours.apart, ours.pcm.length / 2);
      row.seconds = +(refFrames / SAMPLING_RATE).toFixed(2);
      if (keep) await writeWavF32(join(work, t.name + ".ours.wav"), ours.pcm);
    } catch (e) {
      row.error = String(e.message ?? e).slice(0, 300);
    }
    return row;
  });
  for (const r of rows) {
    if (r.refA) {
      r.cmp = compare(r.refA, r.ourA, r.gainDb);
      // Even a test that is not random differs by a hair from one reference
      // render to the next: one that stands on a threshold gets the worse of
      // the two verdicts, or the gate would turn on the draw.
      const other = compare(r.refB, r.ourA, r.gainDb);
      if (RANK[verdictOf(other)] < RANK[verdictOf(r.cmp)]) r.cmp = other;
    }
    r.verdict = r.error ? "error" : hush(r.refA, r.ourA) ? "pass" : verdictOf(r.cmp);
    delete r.refA; delete r.refB; delete r.ourA;
  }
  return { rows };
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

/** What a record's verdicts were measured on: HEAD, "-dirty" where converters or engine differ from it. */
export async function treeState() {
  const dirty = Boolean((await run("git", ["-C", REPO, "status", "--porcelain", "--", "core", "microtone-worker/vendor/converters"])).out.trim());
  return { head: (await gitHead()) + (dirty ? "-dirty" : ""), dirty };
}

async function gitHead() {
  const r = await run("git", ["-C", REPO, "rev-parse", "--short=10", "HEAD"]);
  return r.out.trim();
}

const VERDICT_WORD = { pass: "Passes", approximate: "Approximate", fail: "Fails", error: "Does not convert" };
/** Off the reference because Taud keeps another tracker's rule on purpose. */
const byDesign = (r, n) => n?.status === "deviation" && (r.verdict === "fail" || r.verdict === "approximate");
/** Off the reference only because the test draws random numbers. One that has
 *  another cause besides (its note says which) is a plain fail. */
const byChance = (r, n) => Boolean(r.random) && r.verdict === "fail" && n?.status === "approximate";
/** Off the reference because what it tests is left out for good. */
const byOmission = (r, n) => r.verdict === "fail" && n?.status === "unimplemented";

export function renderDoc(results, notes, originals = null) {
  const L = [];
  const at = results.commit;
  L.push("# OpenMPT's player test suite in Microtone", "");
  L.push("A developer's record, not a feature list: how Microtone's compilers and its Taud engine play [OpenMPT's player test suite](https://wiki.openmpt.org/Development:_Test_Cases) — the small modules OpenMPT's developers wrote, each exposing one playback rule of ProTracker, Scream Tracker 3, FastTracker 2 or Impulse Tracker. Each test is converted by Microtone's compiler for its format, played by the Taud engine, and compared with the original tracker playing it, or with libopenmpt's rendering, which passes nearly all of them. Both of the latter's renders stop where the song ends (libopenmpt's 100 ms fade-out past the end is switched off).", "");
  L.push(`Results as of commit \`${at}\`${at.endsWith("-dirty") ? " (plus uncommitted compiler or engine changes)" : ""} (${results.date}), libopenmpt ${results.libopenmpt}. Regenerate with \`node tools/openmpt-suite.js run --write\` and \`node tools/openmpt-suite.js doc\` (from \`microtone-worker/\`; the modules are fetched with \`node tools/openmpt-suite.js fetch\`).`, "");
  L.push("## How a test is judged", "");
  L.push("Both renders are cut into 10 ms windows. Per side (left, right) and per window the harness measures the level and the magnitude of every semitone band from 40 Hz to 16 kHz, after one level offset per format (the two players mix at different overall levels; it is measured on a lone voice) and one global shift of up to ±100 ms.", "");
  L.push("libopenmpt pans MOD, S3M, IT and the XMs that OpenMPT wrote before 1.22.07.19 linearly (left and right add up to the same level at every pan), where the Taud engine pans at constant power (their powers do), so a centred voice sits up to 3 dB louder against a hard-panned one in Taud. That is the engine's law and stays so; to be compared, our render of those files has its voices panned linearly, each from the signal and the pan the engine mixes it with. FastTracker 2's own square-root law, with which libopenmpt pans every other XM, is constant power already.",
    "libopenmpt also draws ProTracker's hard left and right halfway in; mod2taud keeps them wider (32 and 223 of 255), so MODs are rendered with openmpt123's stereo separation at 150 %, where the two agree. mod2taud also plays a MOD through an Amiga 500's output filter, which neither player it is compared with has; it is left out here.", "");
  L.push(`- **Passes**: on average within ${PASS.levelErr} dB of the judge's level, spectra alike (cosine similarity ≥ ${PASS.spectral}), within ${PASS.lagMs} ms.`);
  L.push(`- **Approximate**: within ${APPROX.levelErr} dB and ≥ ${APPROX.spectral}: the same music with a difference a careful listener hears. Where the difference is understood and accepted, the notes below say so.`);
  L.push("- **Fails**: anything further off. **Does not convert**: the compiler or the render stopped.");
  L.push("- **… by design**: an intentional deviation. The trackers disagree about the rule the test pins, and Taud keeps Impulse Tracker's (below) or, where a note says so, that of the program the file was made with; or the test asks for what Taud does otherwise on purpose or its format cannot hold. It will not be \"fixed\", so the summary counts such a fail in a column of its own.");
  L.push("- **Fails by randomness**: the test plays random numbers (volume and pan swing, a random panning), so no two renderings are alike, the original tracker's own included, and there is no right answer to compare with.");
  L.push("- **Fails, left unimplemented**: the test turns on something Microtone does not do and is not going to (below, with the reasons), so it is not a fault waiting to be fixed.", "");
  L.push(`Many tests play a thing twice, one side upside down, and are right when nothing is heard. No two mixers cancel to the same speck, so where our voices leave a sum ${CANCELLED} dB or more below what they would measure one by one, the window counts as cancelled, and is right if the judge's is as far down, whatever the two leftovers sound like. ${CANCELLED} dB is what two voices less than 1 dB apart leave, closer than a pass asks of voices that are heard.`, "");
  L.push("The thresholds judge sound, not bits: the Taud engine resamples, ramps and dithers in its own way, and the suite itself asks for correct playback, not identical output.", "");
  if (originals) {
    L.push("### Against the original trackers", "");
    L.push(`libopenmpt is not always right, so each test is also compared with the program it is about, recorded without a display: ${Object.values(originals.programs).filter((x, i, a) => a.indexOf(x) === i).sort().join("; ")}. The DOS programs run in DOSBox; there is no Amiga here, so ProTracker is 8bitbubsy's clone of it. The recordings are not published. Where a program was recorded in two set-ups the nearer counts; both sides are looped, since the originals never stop, and high-passed at 30 Hz.`, "");
    L.push("The programs mix as they did in their day (ramps that swallow a 3 ms click, a Sound Blaster that knows only left and right, no interpolation), so a miss may be the mixer's and not the song's; the notes say where that is known.", "");
    const by = (j) => FORMATS.filter((f) => JUDGE[f] === j).map((f) => f.toUpperCase());
    const listed = (f) => f.join(", ").replace(/, ([^,]*)$/, " and $1");
    const whom = by("libopenmpt").length ? `for ${listed(by("original"))}, libopenmpt for ${listed(by("libopenmpt"))}` : "for every format";
    L.push(`**The original decides ${whom}**: that is the Result below, and the other's verdict stands beside it.`, "");
    if (notes.beyond?.length) {
      L.push("Some tests turn on something the recorded program does not have, so its recording cannot judge them, and libopenmpt does:", "");
      for (const b of notes.beyond) L.push(`- ${b.why} (${b.tests.map((k) => `\`${k}\``).join(", ")})`);
      L.push("");
    }
    const agree = Object.entries(originals.tests).filter(([k, r]) => results.tests[k]?.verdict === r.verdict).length;
    L.push(`Recorded ${originals.date}: the two judges agree on ${agree} of ${Object.keys(originals.tests).length} tests.`, "");
  }
  L.push("## Rules for fixing what fails", "");
  L.push("1. The engine stays consistent and simple, without conditional hacks. Inconsistency and hacks stay inside the compilers.");
  L.push("2. A correct engine behaviour is never changed to accommodate one format's regression test.");
  L.push("3. Every compatibility exception has a named format, a documented rationale, and a regression test (this suite's recorded verdict is one).", "");
  const counts = {};
  for (const f of FORMATS) counts[f] = { pass: 0, approximate: 0, fail: 0, error: 0, design: 0, random: 0, omitted: 0 };
  for (const key of Object.keys(results.tests)) {
    const r = judged(key, results, originals), c = counts[key.split("/")[0]];
    const n = notes.tests?.[key];
    c[r.verdict !== "fail" ? r.verdict : byDesign(r, n) ? "design" : byChance(r, n) ? "random" : byOmission(r, n) ? "omitted" : "fail"]++;
  }
  L.push("## Summary", "");
  // Every test stands in one column; the last only where something did not convert.
  const errors = FORMATS.some((f) => counts[f].error);
  L.push(`| Format | Tests | Passes | Approximate | Fails by design | Fails by randomness | Left unimplemented | **Fails** |${errors ? " Does not convert |" : ""}`, `|---|---:|---:|---:|---:|---:|---:|---:|${errors ? "---:|" : ""}`);
  for (const f of FORMATS) {
    const c = counts[f], all = Object.values(c).reduce((x, y) => x + y, 0);
    L.push(`| ${f.toUpperCase()} | ${all} | ${c.pass} | ${c.approximate} | ${c.design} | ${c.random} | ${c.omitted} | **${c.fail}** |${errors ? ` ${c.error} |` : ""}`);
  }
  L.push("");
  const unimpl = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "unimplemented");
  const approxOk = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "approximate");
  const deviations = Object.entries(notes.tests ?? {}).filter(([, n]) => n.status === "deviation");
  if (deviations.length) {
    L.push("## Off by design", "");
    L.push(notes.deviation, "");
    // Tests of one cause stand together, the commonest cause first. The
    // label is bold capitals: GitHub strips both styles and <small>.
    const byTopic = Object.values(Object.groupBy(deviations, ([, n]) => n.topic ?? "")).sort((a, b) => b.length - a.length).flat();
    for (const [k, n] of byTopic) {
      const label = n.topic ? `**${n.topic.toUpperCase()}.** ` : "";
      L.push(`- \`${k}\`${results.tests[k] && !byDesign(judged(k, results, originals), n) ? " (passes all the same)" : ""}: ${label}${n.why}`);
    }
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
    L.push(`| Test | Result | ${originals ? `${JUDGE[f] === "original" ? "Against libopenmpt" : "Against the original"} | ` : ""}Since | Level error L / R (dB) | Spectral L / R | Notes |`, `|---|---|${originals ? "---|" : ""}---|---|---|---|`);
    const keys = Object.keys(results.tests).filter((k) => k.startsWith(f + "/")).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    for (const k of keys) {
      const r = judged(k, results, originals), other = r.program ? results.tests[k] : originals?.tests[k];
      const n = notes.tests?.[k];
      const name = k.slice(f.length + 1);
      const lvl = r.level ? r.level.map((x) => x.toFixed(1)).join(" / ") : "–";
      const sp = r.spectral ? r.spectral.map((x) => x.toFixed(2)).join(" / ") : "–";
      let note = n ? n.why : (r.error ?? "");
      if (n?.status === "unimplemented") note = "Unimplemented: " + note;
      if (n?.status === "approximate") note = "Accepted: " + note;
      if (n?.status === "fixed") note = "Fixed: " + note;
      if (n?.status === "deviation") note = "By design: " + note;
      if (r.random) note = "Random: libopenmpt's own renders differ from run to run, so this one is not gated. " + note;
      note = note.replace(/\|/g, "\\|");
      L.push(`| [${name}](${FILE_URL(f, name)}) | ${VERDICT_WORD[r.verdict]}${byDesign(r, n) ? " by design" : byChance(r, n) ? " by randomness" : byOmission(r, n) ? ", left unimplemented" : ""} | ${originals ? `${VERDICT_WORD[other?.verdict] ?? "–"} | ` : ""}${r.since ? "`" + r.since + "`" : ""} | ${lvl} | ${sp} | ${note} |`);
    }
    L.push("");
  }
  L.push("## Licence", "");
  L.push("The test modules and their descriptions are OpenMPT's, from the OpenMPT wiki, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); neither is copied into this repository. This page links to them and records only Microtone's own results.", "");
  return L.join("\n");
}

// ---------------------------------------------------------------- CLI

const isMain = isMainThread && process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]));
if (isMain) {
  const argv = process.argv.slice(2);
  const cmd = argv.shift();
  const opt = (name) => { const i = argv.indexOf(name); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
  const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
  if (cmd === "fetch") {
    await fetchSuite(SUITE_DIR);
  } else if (cmd === "run") {
    const write = flag("--write");
    const keep = opt("--keep");
    const format = opt("--format");
    const old = existsSync(RESULTS) ? JSON.parse(await readFile(RESULTS, "utf8")) : null;
    const t0 = performance.now();
    const { rows } = await runSuite({ only: argv, format, keep });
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
    console.log(`\n${rows.length} tests in ${((performance.now() - t0) / 1000).toFixed(0)} s:`, tally, changed ? `${changed} changed` : "");
    if (write) {
      const ver = (await run("openmpt123", ["--short-version"])).out.trim();
      // Record AFTER committing the change: `commit` is the tree the verdicts
      // were measured on, and a test's `since` the commit at which it first
      // reached its present verdict.
      // A tree whose converters or engine differ from HEAD is recorded as
      // `<HEAD>-dirty`; the next --write on a clean tree replaces the mark
      // with the commit that holds the change.
      const { head, dirty } = await treeState();
      if (dirty) console.warn("warning: converters or engine have uncommitted changes — recorded as " + head + "; --write again after committing");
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
      const res = { commit: head, date: new Date().toISOString().slice(0, 10), libopenmpt: ver, metric: METRIC, gains: LONE_VOICE, tests: sorted };
      await writeFile(RESULTS, JSON.stringify(res, null, 1) + "\n");
      console.log("wrote", RESULTS);
    }
    // …and the other judge, in a process of its own (it imports this module).
    const own = await new Promise((ok) => spawn(process.execPath, [join(HERE, "openmpt-originals.js"), ...argv,
      ...(format ? ["--format", format] : []), ...(write ? ["--write"] : [])], { stdio: "inherit" }).on("close", ok));
    if (own) process.exitCode = own;
  } else if (cmd === "doc") {
    const results = JSON.parse(await readFile(RESULTS, "utf8"));
    const notes = existsSync(NOTES) ? JSON.parse(await readFile(NOTES, "utf8")) : {};
    const originals = existsSync(ORIGINALS_AT) ? JSON.parse(await readFile(ORIGINALS_AT, "utf8")) : null;
    await writeFile(DOC, renderDoc(results, notes, originals));
    console.log("wrote", DOC);
  } else {
    console.error("usage: openmpt-suite.js fetch | run [names…] [--write] [--keep dir] [--format f] | doc");
    process.exit(2);
  }
}
