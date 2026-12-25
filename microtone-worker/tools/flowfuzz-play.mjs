// The notes lanes 1 and 2 sound in each row's time, as Microtone's engine plays a .taud: for flowfuzz.py.
//   node flowfuzz-play.mjs < jobs.json    [{file, slots}, …] → one line of JSON each: {heard: [[a, b], …], ended}
// a and b are semitones from C4 (the lowest note's place is the caller's to know); ended: the song stopped by itself.
//   node flowfuzz-play.mjs export < jobs.json    [{song, to, slots}, …] → {heard, ended, module: base64, said: codes,
//   paces: the [speed, BPM] of each row}
// a Taud song of flowfuzz.py's (generate_taud), heard, and exported as `to`, "mod" or "it".
import { readFileSync } from "node:fs";
import { TaudEngine } from "../core/engine/engine.js";
import { TaudPlayData } from "../core/engine/state.js";
import { parseTaud } from "../core/format/taud-parse.js";
import { SAMPLEINST_SIZE, SAMPLEBIN_SIZE } from "../core/format/taud-const.js";
import { loadIntoEngine } from "../core/audio/offline-render.js";
import { Document } from "../src/doc/document.js";
import { exportModSong } from "../src/convert/modexport.js";
import { exportItSong } from "../src/convert/itexport.js";

const out = new Uint8Array(256);

/** The first `slots` rows from the first note struck, whether the song had them or not (`cues`: past so many it has
 *  ended, halt or none). */
export const heardRows = (bytes, slots) => heardSong(parseTaud(bytes), slots);

export function heardSong(song, slots, cues = Infinity) {
  const engine = new TaudEngine(48000);       // a fresh one: a halted engine keeps its voices
  loadIntoEngine(engine, song, 0);
  engine.play(0);
  const ph = engine.playheads[0], ts = ph.trackerState, heard = [], paces = [];
  let at = 0, begun = -1, row = null;         // where the row began, and its length once its first tick has said it
  const semi = (v) => (v.noteSerial ? Math.round((v.noteVal - 0x5000) * 12 / 4096) : null);
  const serial = ts.voices[0].noteSerial;
  while (heard.length < slots && at < 48000 * 3600) {
    engine.renderFrames(0, 64, out);
    at += 64;
    if (!ph.isPlaying || ts.cuePos >= cues) return { heard, paces, ended: true };
    if (begun < 0) {
      if (ts.voices[0].noteSerial === serial) continue;
      begun = at - 200;
    }
    if (row === null && at - begun >= 200) row = 48000 * 2.5 / ph.bpm * ph.tickRate;
    if (row === null || at - begun < 0.5 * row) continue;
    heard.push([semi(ts.voices[0]), semi(ts.voices[1])]);
    paces.push([ph.tickRate, ph.bpm]);
    begun += row;
    row = null;
  }
  return { heard, paces, ended: false };
}

// The cue instructions flowfuzz.py names, and a kind of its commands as [effect, argument].
const INSTRUCTIONS = { halt: () => 0x0100, back: (n) => 0x8000 | n, skip: (n) => 0x9000 | n, jump: (n) => 0xf000 | n };
const EFFECTS = {
  B: (v) => [0x0b, v], C: (v) => [0x0c, v], L: (v) => [0x1c, 0xb000 | (v << 8)], E: (v) => [0x1c, 0xe000 | (v << 8)],
  D: (v) => [0x1c, 0xd000 | (v << 8)], V: (v) => [0x0d, v << 8], Y: (v) => [0x07, v], A: (v) => [0x0a, v << 8], T: (v) => [0x1d, (v - 25) << 8],
};

/** A Document of a song of flowfuzz.py's: `patterns` of 64 rows, each {"row.lane": {n: a note in semitones from C4,
 *  i: its instrument, fx: [[kind, value], …]}}, `cues` [pattern, rows, instruction or null]; instrument 2 is silent. */
export function documentOf({ patterns, cues, speed, bpm }) {
  const image = new Uint8Array(SAMPLEINST_SIZE), LANES = 4;
  for (let i = 0; i < 64; i++) image[i] = 128 + Math.round(100 * Math.sin((2 * Math.PI * i) / 64));
  for (const [slot, length] of [[1, 64], [2, 0]]) {
    const at = SAMPLEBIN_SIZE + slot * 256, dv = new DataView(image.buffer, at, 256), rec = image.subarray(at, at + 256);
    dv.setUint16(4, length, true); dv.setUint16(6, 8363, true); dv.setUint16(12, length, true);
    rec[14] = 1; dv.setUint16(15, 0x2020, true); rec.fill(63, 21, 22); rec[171] = 0xff; rec[177] = 0x80;
    dv.setUint16(178, 0x5000, true); rec[182] = rec[183] = 0xff; rec[186] = 1; rec[196] = 0xff;
  }
  const pats = patterns.flatMap((cells) => Array.from({ length: LANES }, (_, ch) => {
    const bytes = new Uint8Array(64 * 16);
    for (let r = 0; r < 64; r++) {
      const c = new TaudPlayData(), has = cells[`${r}.${ch}`] ?? {};
      c.volumeEff = c.panEff = 3;
      if (has.n !== undefined) { c.note = Math.round(0x5000 + (has.n * 4096) / 12); c.instrment = has.i; }
      const [one = [0, 0], two = [0, 0]] = (has.fx ?? []).map(([kind, v]) => EFFECTS[kind](v));
      [c.effect, c.effectArg] = one; [c.effect2, c.effectArg2] = two;
      for (let b = 0; b < 16; b++) bytes[r * 16 + b] = c.getByteWide(b);
    }
    return bytes;
  }));
  const cueWords = cues.map(([p, rows, instruction]) => {
    const words = new Uint16Array(64).fill(0x7fff);
    for (let ch = 0; ch < LANES; ch++) words[ch] = p * LANES + ch;
    const say = [rows < 64 ? 0x0200 | (rows - 1) : 0, instruction ? INSTRUCTIONS[instruction[0]](instruction[1]) : 0];
    say.forEach((w, k) => { for (let b = 0; b < 16; b++) if (w & (1 << b)) words[16 * k + b] |= 0x8000; });
    return words;
  });
  return new Document({
    kind: "taud", fmtVer: 3, is64Channel: false, signature: "flow", sampleInstImage: image, projSections: [], ixmp: [],
    songs: [{ numVoices: 32, bpm, tickRate: speed, tuningBaseNote: 0xa000, tuningFreq: 8363, globalFlags: 1, globalVolume: 255,
      mixingVolume: 180, patterns: pats, cues: cueWords }],
    meta: { projectName: "flow", songMeta: {} },
  });
}

/** What Taud plays of such a song, and the module it exports as. */
export function exported({ song, to, slots }) {
  const doc = documentOf(song), r = (to === "mod" ? exportModSong : exportItSong)(doc, 0);
  return { ...heardSong(doc.toRenderable(0), slots, song.cues.length), module: r.bytes && Buffer.from(r.bytes).toString("base64"),
    said: [...r.errors, ...r.warnings].map((f) => f.code) };
}

if (process.argv[1]?.endsWith("flowfuzz-play.mjs")) {
  for (const job of JSON.parse(readFileSync(0, "utf8"))) {
    let said;
    try { said = process.argv[2] === "export" ? exported(job) : heardRows(new Uint8Array(readFileSync(job.file)), job.slots); }
    catch (e) { said = { error: String(e?.stack ?? e).slice(0, 400) }; }
    console.log(JSON.stringify(said));
  }
}
