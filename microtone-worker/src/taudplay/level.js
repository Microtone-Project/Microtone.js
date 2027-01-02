// The song's WRITTEN level (item 373): how loud the song itself asks to be
// right now — the global volume (V, W) × the loudest sounding lane's note
// volume (the volume column, D, K, L, Q) × its lane volume (M, N), 0…1. It is
// what a composer's fade-out moves, and nothing else: envelopes, instrument
// volumes, the host's faders and the listener's volume are left out on
// purpose, so a note decaying into a rest, or a listener turning the sound
// down, is not a fade. −1 while no lane sounds at all (a rest says nothing
// about how loud the song is).
//
// The Microtone Player's radio reads it off taudplay's snapshot, and the
// Music Hub's catalogue walk off its own engine — the same function, so the
// two agree on which songs fade out (src/player/radio.js).

// Beside it `laneLevel`, how loud one lane sounds: the one reading behind
// `getVoiceVolume`, live and rendered, and the Player's pictures of a song.

import { displayVoice } from "../../core/engine/spatial.js";

/** How loud lane `vi` sounds now, 0…1, its fader included: `ts` an engine's
 *  tracker state. An envelope S $77 has stopped holds its level, and a lane an
 *  articulation plays is as loud as the loudest of its notes (taudplay-c player.c,
 *  taud_get_voice_volume). */
export function laneLevel(ts, vi) {
  const lane = ts.voices[vi];
  const v = lane.active ? displayVoice(ts, vi, lane) : null;
  if (v === null) return 0;
  const level = v.envVolMix * v.fadeoutMix * v.currentMixVolume * ((255 - lane.fader) / 255.0);
  return level < 0 ? 0 : level > 1 ? 1 : level;
}

/** `engine`: a TaudEngine (core/engine/engine.js — the one with views). */
export function writtenLevel(engine) {
  const ph = engine.playheads[0];
  const ts = ph.trackerState, voices = ts.voices;
  const lanes = engine.channelCount();
  let loudest = -1;
  for (let vi = 0; vi < lanes; vi++) {
    const v = voices[vi];
    if (!v.active) continue;
    // An articulation's silent key is never mixed: what the lane writes for it.
    const level = v.fxKey ? (v.rowVolume * v.channelVolume) / (ts.volMax * ts.volMax) : v.currentMixVolume;
    if (level > loudest) loudest = level;
  }
  if (loudest < 0) return -1;
  return (ph.globalVolume / 255) * Math.min(1, loudest);
}
