#!/usr/bin/env node
// The native engine against the WebAssembly one, with no sound device: for the
// CI machines that have none (both Windows ones), where the smoke test's own
// comparison is left out.
//
//   node desktop-qt/tools/engine-check.js <the engine-check program>
//        [--songs Eighth.taud,Daisy_bell.taud] [--seconds 20]
//
// Each demo project is sent through the page's own loader (AudioSystem
// loadDocument) and its lowering for the native host, rendered by the program
// (tools/engine-check.c: the app's engine and the host's C side, as this build
// compiled them), and compared with the WebAssembly engine's render, sample by
// sample. Both start from one seed.
//
// Exit 0: every song is the same to the bit. 1: one is not, or would not render.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioSystem } from "../../core/audio/audio-system.js";
import { encodeFrames, lowerCommand } from "../../core/audio/native-engine.js";
import { loadIntoEngine, renderSong } from "../../core/audio/offline-render.js";
import { setSamplingRate } from "../../core/engine/constants.js";
import { TaudEngine } from "../../core/engine/engine.js";
import { makeSeededRandom, setRandomSource } from "../../core/engine/rng.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { CMD } from "../../core/worklet/protocol.js";

const DEMOS = new URL("../../microtone-worker/assets/demo_projects/", import.meta.url);
const RATE = 48000;

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const program = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!program) {
  console.error("usage: node engine-check.js <the engine-check program> [--songs A.taud,B.taud] [--seconds N]");
  process.exit(2);
}
const seconds = Number(opt("seconds", "20"));
const songs = opt("songs", null)?.split(",") ?? readdirSync(DEMOS).filter((f) => f.endsWith(".taud")).sort();

/** What the page sends the host to load `doc` and play it, as one message. */
function commandsFor(doc) {
  const list = [];
  const audio = new AudioSystem();
  audio.engineTarget = { postMessage: (m) => { const low = lowerCommand(m); if (low) list.push(low); } };
  audio.engineTarget.postMessage({ t: CMD.INIT, snapshotIntervalMs: 16 });
  audio.loadDocument(doc, 0);
  audio.setCuePosition(0, 0);
  audio.play(0);
  return encodeFrames(list);
}

setSamplingRate(RATE);
const work = mkdtempSync(join(tmpdir(), "microtone-engine-"));
let failed = 0;
for (const song of songs) {
  // A plain Uint8Array, as the page has: a Buffer's slice() is a view, and the
  // loader sends `.slice().buffer`.
  const doc = parseTaud(new Uint8Array(readFileSync(new URL(song, DEMOS))));
  setRandomSource(makeSeededRandom(1));
  writeFileSync(join(work, "commands"), commandsFor(doc));
  const run = spawnSync(program, [join(work, "commands"), String(seconds * RATE), join(work, "out.f32")], { encoding: "utf8" });
  if (run.status !== 0) {
    failed++;
    console.log(`${song}: ${run.error?.message ?? (run.stderr.trim() || `exit ${run.status ?? run.signal}`)}`);
    continue;
  }
  setRandomSource(makeSeededRandom(1));
  const engine = new TaudEngine(RATE);
  loadIntoEngine(engine, doc, 0);
  const wasm = renderSong(engine, seconds).f32;
  const native = new Float32Array(readFileSync(join(work, "out.f32")).buffer.slice(0));
  const n = Math.min(wasm.length, native.length);
  let differ = 0, first = -1, most = 0, heard = 0;
  for (let i = 0; i < n; i++) {
    if (wasm[i] !== 0) heard++;
    if (wasm[i] === native[i]) continue;
    if (differ++ === 0) first = i >> 1;
    most = Math.max(most, Math.abs(wasm[i] - native[i]));
  }
  const ok = differ === 0 && heard > 0;
  if (!ok) failed++;
  console.log(`${song}: ${ok ? "the same to the bit" : heard === 0 ? "silent, so nothing was compared"
    : `${differ} of ${n} samples differ, the first at frame ${first}, by up to ${most.toExponential(2)}`} (${run.stdout.trim()})`);
}
rmSync(work, { recursive: true, force: true });
console.log(`${songs.length - failed} of ${songs.length} songs the same (${process.platform} ${process.arch}, ${seconds} s each)`);
process.exit(failed ? 1 : 0);
