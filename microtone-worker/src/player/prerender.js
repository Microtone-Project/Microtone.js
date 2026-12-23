// A song rendered as the radio plays it (item 447): the audio to encode, and
// the view file the Microtone Player shows beside it (timeline.js). One pass
// of the walk (walk.js) gives the catalogue's length and tempo, the sound and
// the timeline together, so they cannot disagree.
//
// The sound is the engine's float mix, what taudplay's worklet plays. Where
// the radio fades a looping song out over its last four bars, so does this:
// straight down to nothing on the bar line that ends it.
//
// Runs in Node (the Music Hub's walk worker pipes the blocks into ffmpeg).

import { SAMPLING_RATE, TRACKER_CHUNK, MONITOR_BINAURAL } from "../../core/engine/constants.js";
import { displayPanByte } from "../../core/engine/spatial.js";
import { writeTaud } from "../../core/format/taud-write.js";
import { walkChunks, WALK_LIMIT_SEC } from "./walk.js";
import { Timeline, packView } from "./timeline.js";

/** Chunks to a level sample: 21 ms, about 47 a second. */
export const LEVEL_STEP = 2;

/** The Project Data a listener is shown: the song's words, its metadata, its
 *  notations, the metres and the 64-lane flag. Everything else is about how
 *  it sounds, or is the editor's. */
const SCORE_SECTIONS = new Set(["PNam", "PCom", "PCpr", "PMsg", "sMet", "nota", "sLan", "sEdt", "xHDR"]);

/** The parsed song as a .taud of its patterns, cues and words, with no
 *  samples and no instruments: a few kilobytes however large the file is. */
export function scoreOf(parsed) {
  return writeTaud({
    ...parsed,
    sampleInstImage: null,
    projSections: parsed.projSections.filter((s) => SCORE_SECTIONS.has(s.fourcc)),
  });
}

/** How loud lane `v` is, 0…1: the number taudplay's `getVoiceVolume` gives. */
function laneLevel(v) {
  if (!v.active) return 0;
  const e = (v.volEnvOn ? v.envVolMix : 1) * v.fadeoutMix * v.currentMixVolume;
  return e < 0 ? 0 : e > 1 ? 1 : e;
}

/**
 * Render song `songIndex` of a parsed file. A generator of interleaved stereo
 * Float32Array blocks at 48 kHz, each the caller's to keep; its return value is
 * `{ walk, view }` — walkSong's result, and the view file's bytes (null with
 * `binaural`, whose picture is the plain render's: they are the same song in
 * the same time).
 */
export function* renderForRadio(parsed, songIndex = 0, { limitSec = WALK_LIMIT_SEC, binaural = false } = {}) {
  const lanes = parsed.is64Channel ? 64 : 32;
  const rows = { at: [], cue: [], row: [], bpm: [], speed: [] };
  const levels = Array.from({ length: lanes }, () => []);
  const pans = Array.from({ length: lanes }, () => []);
  const peak = new Float64Array(lanes);
  let cue = -1, row = -1, bpm = -1, speed = -1, chunks = 0, playing = true;
  const outro = []; // the blocks from the loop's jump on, held until its end is known
  let fading = false;

  const walk = walkChunks(parsed, songIndex, { limitSec, monitor: binaural ? MONITOR_BINAURAL : 0 });
  let result;
  for (;;) {
    const { value, done } = walk.next();
    if (done) { result = value; break; }
    const { n, eng, ts, ev } = value;
    chunks = n + 1;
    playing = eng.isPlaying(0);

    if (!binaural) {
      // The state just after a chunk is where the song got to IN it: a row is
      // stamped with the chunk it began in, so it is shown as it is heard.
      const b = eng.getBPM(0), s = eng.getTickRate(0);
      if (playing && (ts.cuePos !== cue || ts.rowIndex !== row || b !== bpm || s !== speed)) {
        cue = ts.cuePos; row = ts.rowIndex; bpm = b; speed = s;
        rows.at.push(n); rows.cue.push(cue); rows.row.push(row); rows.bpm.push(bpm); rows.speed.push(speed);
      }
      const last = n % LEVEL_STEP === LEVEL_STEP - 1;
      for (let i = 0; i < lanes; i++) {
        const v = ts.voices[i];
        const l = laneLevel(v);
        if (l > peak[i]) peak[i] = l;
        if (last) {
          levels[i].push(Math.round(peak[i] * 255));
          pans[i].push(v.active ? displayPanByte(ts, i, v) : 128);
          peak[i] = 0;
        }
      }
    }

    const block = new Float32Array(TRACKER_CHUNK * 2);
    const L = ts.mixLeft, R = ts.mixRight;
    for (let i = 0; i < TRACKER_CHUNK; i++) { block[i * 2] = L[i]; block[i * 2 + 1] = R[i]; }
    if (fading) outro.push(block); else yield block;
    if (ev === "out") fading = true;
  }
  const total = outro.length * TRACKER_CHUNK;
  for (let k = 0; k < outro.length; k++) {
    const block = outro[k];
    // Only a fade that got to its bar line comes to nothing (the length limit
    // may cut one short; then the song simply ends there).
    for (let i = 0; i < TRACKER_CHUNK; i++) {
      const g = 1 - (k * TRACKER_CHUNK + i + 1) / total;
      block[i * 2] *= g;
      block[i * 2 + 1] *= g;
    }
    yield block;
  }
  if (binaural) return { walk: result, view: null };

  const used = [];
  for (let i = 0; i < lanes; i++) if (levels[i].some((x) => x > 0)) used.push(i);
  const samples = Math.max(1, levels[0].length);
  const flat = (src) => {
    const out = new Uint8Array(samples * used.length);
    used.forEach((lane, l) => out.set(src[lane], l * samples));
    return out;
  };
  const head = {
    rate: SAMPLING_RATE, chunk: TRACKER_CHUNK, step: LEVEL_STEP, chunks, ending: result.ending,
    loops: playing, // the song goes on past here, round and round, but for the radio
    lanes: used, rows: rows.at.length, samples,
  };
  return { walk: result, view: packView(scoreOf(parsed), new Timeline(head, { ...rows, levels: flat(levels), pans: flat(pans) })) };
}
