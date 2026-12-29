// OpenMPT's player tests against the ORIGINAL trackers (TODO 415): what
// tools/originals.py recorded of Impulse Tracker, FastTracker 2 and Scream
// Tracker 3 in DOSBox and of ProTracker 2.3D in FS-UAE, compared with our
// render by openmpt-suite.js's own measure.
//
//   python3 -B tools/originals.py                          record what is not recorded yet
//   node tools/openmpt-originals.js [names…] [--format f]  compare, print
//        --write                                           and record: test/openmpt/originals.json
//        --trace                                           and say where the two part, window by window
//        --program st3gus                                  by that recording alone (not to be recorded)
//
// JUDGE in openmpt-suite.js says for which formats its verdict is the gate's.
//
// - A program recorded in two set-ups (IT's two drivers, ST3's two cards) is
//   the same program twice: the nearer counts. But IT filters only in its MMX
//   driver, mixing "MMX, Filtered" (FILTERS.TXT; originals.py sets it), so a
//   song with a filter in it is judged by that one alone.
// - LEVEL is what the program plays a lone voice above (below, here) ours by,
//   in dB, the same at every pan once ours is panned by its `law` (panGains).
//   Measured 2026-12-24 on one sine at five pans; IT's is libopenmpt's to 0.02.
// - The originals do not end: they go round. Ours is looped where it ends, so
//   that a song which ends too soon is heard to.
// - A test may be SILENT when it is right (two lanes that cancel each other).
//
// WHAT IT CANNOT SAY. The programs mix as they did in their day: IT's MMX
// driver ramps a 3 ms click to a tenth of its level, ST3 on a Sound Blaster
// puts every lane hard left or right whatever its pan (compared in mono here)
// and plays 20 cents flat, and two lanes that cancel in software do not on a
// Gravis. A miss here is a question first.

import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { join, basename } from "node:path";
import { SUITE_DIR, WORK_DIR, HOP, RANK, RESULTS, ORIGINALS_AT, NOTES, analyse, apartOf, audible, hush, compare, verdictOf, panGains, renderOurs, renderTaud, listTests, treeState } from "./openmpt-suite.js";
import { parseTaud } from "../core/format/taud-parse.js";
import { Document } from "../src/doc/document.js";

const DIR = join(SUITE_DIR, "originals");
const RATE = 48000;

// `start`: where the song begins in a recording, seconds; it moves by up to
// 0.1 (a block of sound, and the keyboard's timing). FT2 loads the samples first,
// and its first 40 ms are lost while the card starts (`skip`).
const PROGRAMS = {
  mod: { pt23d: { level: -6.05, law: "linear", start: 0.49 } },
  s3m: { st3gus: { level: -9.40, law: "power", start: 0.52, wholeHertz: true }, st3sb: { level: -9.00, law: "power", start: 0.6, mono: true } },
  xm: { ft2: { level: -20.16, law: "power", start: 0.535, perMB: 0.23, skip: 0.05 } },
  it: { it214: { level: -3.07, law: "linear", start: 0.52, filters: true }, it214sb: { level: -3.07, law: "linear", start: 0.53 } },
};
const SLIDE = 0.12;
// Both sides come down to about where libopenmpt plays, so that a window counts
// as sounding from the same loudness in both comparisons.
const LEVEL = -5;

const command = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 1 << 30 },
  (e, out) => (e ? no(e) : ok(out))));

async function decode(path) {
  const b = await command("ffmpeg", ["-v", "error", "-i", path, "-f", "f32le", "-"]);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~7)));
}

/** In place: both sides the sum, at the level a lane at ST3's own pans (3 and 12) keeps. */
function mono(p, k) {
  for (let i = 0; i < p.length; i += 2) p[i] = p[i + 1] = (p[i] + p[i + 1]) * k;
  return p;
}

function curve(p, windows, from = 0) {
  const db = [new Float32Array(windows), new Float32Array(windows)];
  for (let w = 0; w < windows; w++) for (let c = 0; c < 2; c++) {
    let ss = 0;
    for (let i = 0; i < HOP; i++) { const v = p[2 * (from + w * HOP + i) + c] ?? 0; ss += v * v; }
    db[c][w] = Math.max(-60, 10 * Math.log10(ss / HOP + 1e-30));
  }
  return db;
}

/** Where the song starts in the recording, in frames: the place about `due`
 *  that fits our render best in level and spectrum, the nearest to `due` of
 *  equals; to a window first, then by level alone to a millisecond (half a
 *  window off, a drum's hit or a sweep is spread over two of them). A song
 *  that is as loud all along is placed by its spectrum. */
function startOf(rec, ours, windows, due) {
  const at = Math.round(due * RATE / HOP), slide = Math.round(SLIDE * RATE / HOP), first = Math.max(0, at - slide);
  const b = curve(ours, windows), B = analyse(ours, windows * HOP);
  const n0 = windows + at + slide - first, A = analyse(rec.subarray(first * HOP * 2, (first + n0) * HOP * 2), n0 * HOP);
  const bands = A.sides[0].spec.length / A.nWin;
  let best = at, least = Infinity;
  for (let o = 0; o <= at + slide - first; o++) {
    let err = 0, n = 0, like = 0, weight = 0;
    for (let s = 0; s < 2; s++) for (let w = 0; w < windows; w++) {
      const x = A.sides[s].db[w + o], y = B.sides[s].db[w];
      if (!(x > -50 || y > -50)) continue;
      err += Math.min(40, Math.abs(x - y)); n++;
      let dot = 0, na = 0, nb = 0;
      for (let k = 0; k < bands; k++) {
        const p = A.sides[s].spec[(w + o) * bands + k], q = B.sides[s].spec[w * bands + k];
        dot += p * q; na += p * p; nb += q * q;
      }
      const g = 10 ** (Math.max(x, y) / 20);
      if (na > 0 && nb > 0) like += g * dot / Math.sqrt(na * nb);
      weight += g;
    }
    const e = (n ? err / n : 0) + 10 * (weight ? 1 - like / weight : 0) + Math.abs(o + first - at) * 0.02;
    if (e < least) { least = e; best = o + first; }
  }
  let at0 = best * HOP;
  least = Infinity;
  for (let ms = -HOP / 2; ms <= HOP / 2; ms += RATE / 1000) {
    if (best * HOP + ms < 0) continue;
    const c = curve(rec, windows, best * HOP + ms);
    let err = 0, n = 0;
    for (let s = 0; s < 2; s++) for (let w = 0; w < windows; w++) {
      const x = c[s][w], y = b[s][w];
      if (x > -50 || y > -50) { err += Math.min(40, Math.abs(x - y)); n++; }
    }
    const e = (n ? err / n : 0) + Math.abs(ms) * 0.0004;
    if (e < least) { least = e; at0 = best * HOP + ms; }
  }
  return at0;
}

/** Whether a converted song filters anything: an instrument's own cutoff, a
 *  filter envelope, a cutoff or resonance command. */
async function filters(taud) {
  const doc = new Document(parseTaud(await readFile(taud))), image = doc.sampleInstImage, at = image.length - 1024 * 256;
  for (let i = 1; i < 256; i++) {
    const o = at + i * 256, loop = image[o + 19] | image[o + 20] << 8;
    if (image[o + 6] | image[o + 7] && (image[o + 182] < 255 || (loop & 0x2080) === 0x2080)) return true;
  }
  return doc.songs[0].patterns.some((p) => (p.rows ?? p).some((c) => c && (c.effect === 5 || c.effect === 6 || c.effect2 === 5 || c.effect2 === 6)));
}

/** How much faster than written ST3 plays a song on a Gravis: its timer ticks
 *  at tempo × 2 ÷ 5 WHOLE hertz, 19 at least (ST3.EXE cs:29C9; st3trace.py
 *  measures 25 Hz at tempo 64). The converter keeps the tempo as written, which
 *  is a Sound Blaster's, so ours is played at the card's rate to be compared
 *  with it. 1 for a song that changes its tempo. */
async function gravisRate(taud) {
  const song = new Document(parseTaud(await readFile(taud))).songs[0], hz = song.bpm * 2 / 5;
  const changes = song.patterns.some((p) => (p?.rows ?? p)?.some((c) => c && (c.effect === 0x1d || c.effect2 === 0x1d)));
  return changes ? 1 : Math.max(19, Math.floor(hz + 1e-9)) / hz;
}

/** Where two analyses part, as lines: the stretches of windows whose level is
 *  4 dB out or whose spectrum is under 0.85 alike, each side by itself. */
function partings(a, b) {
  const bands = a.sides[0].spec.length / a.nWin, out = [];
  for (let s = 0; s < 2; s++) {
    let span = null;
    const close = () => { if (span) out.push(span); span = null; };
    for (let w = 0; w < a.nWin; w++) {
      const x = a.sides[s].db[w], y = b.sides[s].db[w];
      if (!(x > -50 || y > -50)) { close(); continue; }
      let dot = 0, na = 0, nb = 0, pa = 0, pb = 0;
      for (let k = 0; k < bands; k++) {
        const p = a.sides[s].spec[w * bands + k], q = b.sides[s].spec[w * bands + k];
        dot += p * q; na += p * p; nb += q * q;
        if (p > a.sides[s].spec[w * bands + pa]) pa = k;
        if (q > b.sides[s].spec[w * bands + pb]) pb = k;
      }
      const like = na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
      if (Math.abs(Math.max(x, -50) - Math.max(y, -50)) < 4 && like > 0.85) { close(); continue; }
      span ??= { side: "LR"[s], from: w, n: 0, x: 0, y: 0, like: 0, pa, pb };
      span.n++; span.x += x; span.y += y; span.like += like;
    }
    close();
  }
  return out.sort((p, q) => p.from - q.from).map((p) =>
    `  ${p.side} ${(p.from * HOP / RATE).toFixed(2).padStart(6)} s, ${String(p.n * 10).padStart(4)} ms:  theirs ${(p.x / p.n).toFixed(0).padStart(4)} dB (band ${p.pa})  ours ${(p.y / p.n).toFixed(0).padStart(4)} dB (band ${p.pb})  alike ${(p.like / p.n).toFixed(2)}`);
}

/** One test: {program, verdict, level, spectral, lagMs} of the nearest set-up. */
async function judge({ format, name, trace, by }, work) {
  const src = join(SUITE_DIR, format, name);
  const info = (await command("openmpt123", ["--info", src])).toString("latin1");
  const [, h, min, s] = /^Duration[. ]*:\s*(?:(\d+):)?(\d+):([\d.]+)/m.exec(info) ?? [0, 0, 0, 10];
  const theirs = Math.min(60, (+h || 0) * 3600 + +min * 60 + +s);
  // A format's recordings are all of one pan law.
  const { law } = Object.values(PROGRAMS[format])[0], plain = await renderOurs(src, format, work, 60, law), { taud } = plain;
  const filtered = format === "it" && await filters(taud);
  const down = 10 ** (LEVEL / 20);
  let best = null;
  for (const [program, p] of Object.entries(PROGRAMS[format])) {
    const path = join(DIR, format, `${name}.${program}.flac`);
    if (!existsSync(path) || (filtered && !p.filters) || (by && by !== program)) continue;
    const rate = p.wholeHertz ? await gravisRate(taud) : 1;
    const { pcm, apart, ended } = rate === 1 ? plain : await renderTaud(taud, 60, { tempoScale: rate, gains: panGains(format, law) });
    const rec = await decode(path), up = 10 ** ((LEVEL - p.level) / 20), start = p.start + (p.perMB ?? 0) * statSync(src).size / 1e6;
    for (let i = 0; i < rec.length; i++) rec[i] *= up;
    // A song so short that the lost start is a good part of it is heard for as
    // many rounds as the recording has. (Not others: what one round leaves in
    // a tracker's memories changes the next.)
    const room = rec.length / 2 / RATE - start - SLIDE - 0.05;
    let seconds = Math.max(ended ? pcm.length / 2 / RATE : 0, theirs / rate), round = pcm.length;
    if (seconds < 10 * (p.skip ?? 0) && ended) {
      if (Math.abs(pcm.length / 2 / RATE - theirs) < 0.02) round = Math.round(theirs * RATE) * 2;     // ours ends with a chunk
      seconds *= Math.max(1, Math.floor(Math.min(room, 3) / seconds));
    }
    seconds = Math.min(seconds, room);
    const windows = Math.floor(seconds * RATE / HOP), frames = windows * HOP;
    const ours = Float32Array.from({ length: frames * 2 }, (_, i) => (pcm[i % round] ?? 0) * down);
    audible(rec); audible(ours);
    if (p.mono) { mono(rec, 1); mono(ours, 10 ** (-2 / 20)); }
    const from = Math.round((p.skip ?? 0) * RATE / HOP) * HOP * 2, at = startOf(rec, ours, windows, start) * 2;
    const heard = frames - from / 2;
    const a = analyse(rec.subarray(at + from, at + frames * 2), heard), b = analyse(ours.subarray(from), heard);
    b.apart = apartOf(Float32Array.from({ length: frames * 2 - from }, (_, i) => (apart[(i + from) % round] ?? 0) * down * down), heard);
    const cmp = compare(a, b, 0);
    const r = { program, verdict: hush(a, b) ? "pass" : verdictOf(cmp), level: cmp.sides.map((x) => +x.levelErr.toFixed(2)),
      spectral: cmp.sides.map((x) => +x.spectral.toFixed(3)), lagMs: cmp.lagMs };
    if (trace) r.trace = [`  (${program}, the song from ${(at / 2 / RATE).toFixed(3)} s of the recording, ${(from / 2 / RATE).toFixed(2)} s left out)`, ...partings(a, b)];
    const better = !best || RANK[r.verdict] > RANK[best.verdict] ||
      (r.verdict === best.verdict && Math.max(...r.level) < Math.max(...best.level));
    if (better) best = r;
  }
  return best;
}

/** Every test (or those named) that has a recording: {"it/x.it": {…}}. Not
 *  those that turn on what the recorded program does not have (notes.json
 *  `beyond`), unless one program is asked for. */
export async function runOriginals({ only = null, format = null, trace = false, by = null } = {}) {
  let tests = await listTests(SUITE_DIR);
  if (!by) {
    const beyond = new Set((JSON.parse(await readFile(NOTES, "utf8")).beyond ?? []).flatMap((b) => b.tests));
    tests = tests.filter((t) => !beyond.has(`${t.format}/${t.name}`));
  }
  if (format) tests = tests.filter((t) => t.format === format);
  if (only?.length) tests = tests.filter((t) => only.includes(t.name) || only.includes(`${t.format}/${t.name}`));
  const work = await mkdtemp(join(WORK_DIR, "originals-"));
  const out = {};
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(tests.length, 12, Math.max(1, cpus().length - 2)) }, () => new Promise((ok, no) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { work } });
      const give = () => (next < tests.length ? w.postMessage({ ...tests[next++], trace, by }) : w.terminate().then(ok));
      w.on("message", ({ key, r }) => { if (r) out[key] = r; give(); });
      w.on("error", no);
      give();
    })));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (!isMainThread && workerData?.work) {
  parentPort.on("message", async (t) => {
    const key = `${t.format}/${t.name}`;
    let r;
    try { r = await judge(t, workerData.work); } catch (e) { r = { verdict: "error", error: String(e.message ?? e).slice(0, 200) }; }
    parentPort.postMessage({ key, r });
  });
} else if (isMainThread && process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const argv = process.argv.slice(2);
  const f = argv.indexOf("--format"), format = f < 0 ? null : argv.splice(f, 2)[1];
  const tr = argv.indexOf("--trace"), trace = tr >= 0 && argv.splice(tr, 1).length > 0;
  const g = argv.indexOf("--program"), by = g < 0 ? null : argv.splice(g, 2)[1];
  const w = argv.indexOf("--write"), write = w >= 0 && argv.splice(w, 1).length > 0 && !by;
  const read = async (path) => (existsSync(path) ? JSON.parse(await readFile(path, "utf8")) : { tests: {} });
  const theirs = (await read(RESULTS)).tests, before = (await read(ORIGINALS_AT)).tests, t0 = performance.now();
  const tests = await runOriginals({ only: argv, format, trace, by });
  const tally = {};
  for (const [key, r] of Object.entries(tests)) {
    const was = theirs[key]?.verdict, then = before[key]?.verdict;
    const mark = then && then !== r.verdict ? (RANK[r.verdict] > RANK[then] ? `  ↑ was ${then}` : `  ↓ WAS ${then}`) : "";
    tally[r.verdict] = (tally[r.verdict] ?? 0) + 1;
    console.log(`${r.verdict.padEnd(11)} ${key.padEnd(40)} ${r.error ?? `${r.program.padEnd(7)} lvl ${r.level.join("/")} spec ${r.spectral.join("/")} lag ${r.lagMs}`}${was && was !== r.verdict ? `   (libopenmpt: ${was})` : ""}${mark}`);
    if (r.trace) { console.log(r.trace.join("\n")); delete r.trace; }
  }
  console.log(`\n${Object.keys(tests).length} tests in ${((performance.now() - t0) / 1000).toFixed(0)} s:`, tally);
  if (write) {
    const old = (await read(ORIGINALS_AT)).tests, { head, dirty } = await treeState();
    for (const [key, r] of Object.entries(tests)) {          // `since`: as in results.json
      const was = old[key];
      r.since = was?.verdict === r.verdict && was.since && (dirty || !was.since.endsWith("-dirty")) ? was.since : head;
    }
    const all = argv.length || format ? { ...old, ...tests } : tests;
    for (const b of JSON.parse(await readFile(NOTES, "utf8")).beyond ?? []) for (const key of b.tests) delete all[key];
    const index = await read(join(DIR, "index.json"));
    const record = { commit: head, date: new Date().toISOString().slice(0, 10),
      programs: Object.fromEntries(Object.entries(index).filter(([k]) => k !== "tests").map(([k, v]) => [k.slice(k.lastIndexOf(".") + 1), v.program])),
      tests: Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1))) };
    await writeFile(ORIGINALS_AT, JSON.stringify(record, null, 1) + "\n");
    console.log("wrote", ORIGINALS_AT);
  }
}
