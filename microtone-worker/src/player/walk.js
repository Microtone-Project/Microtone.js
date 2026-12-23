// The song walk (item 373): play a song through the real engine, as fast as
// it renders, the way the Microtone Player's radio would play it — until the
// RadioWatch's seam (a looping song: the first time it comes round after
// 170 s, and four bars of fading out from there), its own fade-out, or the
// song's own end — and report what it heard: how long that took, and its
// tempo.
//
// The tempo is BPM ÷ speed (songfacts.js `tempoOf`), and a song whose tempo
// moves is given the TIME-weighted average of it: every chunk counts for the
// time it lasts, so a slow middle section weighs what it is heard for.
//
// Runs in Node (the Music Hub's catalogue) and in a browser. Nothing here is
// on an audio thread; the engine is the same one taudplay plays.

import { TaudEngine } from "../../core/engine/engine.js";
import { SAMPLING_RATE, TRACKER_CHUNK } from "../../core/engine/constants.js";
import { loadIntoEngine } from "../../core/audio/offline-render.js";
import { writtenLevel } from "../taudplay/level.js";
import { RadioWatch } from "./radio.js";
import { tempoOf } from "./songfacts.js";

/** The longest a walk listens before it calls the song over anyway. */
export const WALK_LIMIT_SEC = 20 * 60;

/**
 * The walk itself, a chunk at a time: renders one, says what the radio makes
 * of it, and yields `{ n, eng, ts, ev }` — the chunk's number, the engine
 * just after it (its mix bus still holding the chunk) and the watch's word.
 * It ends after the chunk that ends the song, or at `limitSec`; its return
 * value is walkSong's result. prerender.js records the audio off it, so the
 * file the Hub plays is the song the walk measured.
 */
export function* walkChunks(parsed, songIndex = 0, { limitSec = WALK_LIMIT_SEC, monitor = 0 } = {}) {
  // The engine with views (engine.js), for the lanes' volumes writtenLevel reads.
  const eng = new TaudEngine(SAMPLING_RATE);
  loadIntoEngine(eng, parsed, songIndex);
  if (monitor) eng.setMonitorMode(0, monitor);
  eng.setCuePosition(0, 0);
  eng.setTrackerRow(0, 0);
  eng.play(0);
  const watch = new RadioWatch({ rowsPerBar: parsed.meta?.songMeta?.[songIndex]?.beatSec || 16 });
  const ts = eng.playheads[0].trackerState;
  const out = new Uint8Array(TRACKER_CHUNK * 2);
  const dt = TRACKER_CHUNK / SAMPLING_RATE;
  const limit = Math.ceil(limitSec / dt);
  let weighted = 0, heard = 0, minTempo = Infinity, maxTempo = 0, ending = "limit", n = 0;
  watch.observe({ cue: ts.cuePos, row: ts.rowIndex, playing: true, level: writtenLevel(eng) });
  for (; n < limit; n++) {
    const t = tempoOf(eng.getBPM(0), eng.getTickRate(0));
    eng.renderChunk(0, out);
    if (t > 0) {
      weighted += t * dt;
      heard += dt;
      if (t < minTempo) minTempo = t;
      if (t > maxTempo) maxTempo = t;
    }
    const ev = watch.observe({
      cue: ts.cuePos, row: ts.rowIndex, playing: eng.isPlaying(0), dt, level: writtenLevel(eng),
    });
    yield { n, eng, ts, ev };
    if (ev === "seam" || ev === "fade" || ev === "end") { ending = ev; n++; break; }
  }
  // A sum of thousands of chunk-long products leaves float noise in the last
  // digits (160.00000000003); a millionth of a row per second is plenty.
  const round = (t) => Math.round(t * 1e6) / 1e6;
  const tempo = heard > 0 ? round(weighted / heard) : 0;
  return {
    seconds: n * dt,
    tempo,
    minTempo: minTempo === Infinity ? tempo : round(minTempo),
    maxTempo: maxTempo ? round(maxTempo) : tempo,
    ending,
  };
}

/**
 * Walk song `songIndex` of a parsed file (`parseTaud`'s result).
 * Returns `{ seconds, tempo, minTempo, maxTempo, ending }`, `ending` one of
 * "seam" (looped, then the radio faded it out over 4 bars), "fade" (it faded
 * out, then looped or stopped), "end" (the song stopped itself) or "limit"
 * (none of them, within WALK_LIMIT_SEC).
 */
export function walkSong(parsed, songIndex = 0, { limitSec = WALK_LIMIT_SEC } = {}) {
  const walk = walkChunks(parsed, songIndex, { limitSec });
  for (;;) {
    const { value, done } = walk.next();
    if (done) return value;
  }
}
