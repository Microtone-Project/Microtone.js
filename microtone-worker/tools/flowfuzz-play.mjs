// The notes lanes 1 and 2 sound in each row's time, as Microtone's engine plays a .taud: for flowfuzz.py.
//   node flowfuzz-play.mjs < jobs.json    [{file, slots}, …] → one line of JSON each: {heard: [[a, b], …], ended}
// a and b are semitones from C4 (the lowest note's place is the caller's to know); ended: the song stopped by itself.
import { readFileSync } from "node:fs";
import { TaudEngine } from "../core/engine/engine.js";
import { parseTaud } from "../core/format/taud-parse.js";
import { loadIntoEngine } from "../core/audio/offline-render.js";

const out = new Uint8Array(256);

/** The first `slots` rows from the first note struck, whether the song had them or not. */
export function heardRows(bytes, slots) {
  const engine = new TaudEngine(48000);       // a fresh one: a halted engine keeps its voices
  loadIntoEngine(engine, parseTaud(bytes), 0);
  engine.play(0);
  const ph = engine.playheads[0], ts = ph.trackerState, heard = [];
  let at = 0, begun = -1, row = 0;
  const semi = (v) => (v.noteSerial ? Math.round((v.noteVal - 0x5000) * 12 / 4096) : null);
  const serial = ts.voices[0].noteSerial;
  while (heard.length < slots && at < 48000 * 3600) {
    engine.renderFrames(0, 64, out);
    at += 64;
    if (!ph.isPlaying) return { heard, ended: true };
    if (begun < 0) {
      if (ts.voices[0].noteSerial === serial) continue;
      begun = at;
      row = 48000 * 2.5 / ph.bpm * ph.tickRate;
    }
    if (at - begun >= (heard.length + 0.5) * row) heard.push([semi(ts.voices[0]), semi(ts.voices[1])]);
  }
  return { heard, ended: false };
}

if (process.argv[1]?.endsWith("flowfuzz-play.mjs")) {
  for (const { file, slots } of JSON.parse(readFileSync(0, "utf8"))) {
    let said;
    try { said = heardRows(new Uint8Array(readFileSync(file)), slots); } catch (e) { said = { error: String(e?.stack ?? e).slice(0, 400) }; }
    console.log(JSON.stringify(said));
  }
}
