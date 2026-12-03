// taudplay wire protocol — main thread ⇄ AudioWorklet.
//
// Deliberately tiny next to Microtone's own (core/worklet/protocol.js): that one
// carries everything an EDITOR wants to see — per-lane envelope cursors, sample
// read positions, funk windows, the master analysis field, loudness histograms,
// spectra. A player wants none of it. What is left is the transport, and two
// numbers per lane: how loud it is and where it sits.
//
// Snapshots travel by postMessage on a recycled pair of ArrayBuffers (~16 ms).
// There is no SharedArrayBuffer path and no render-worker tier: 864 bytes every
// 16 ms is 54 kB/s of structured clone, which is not worth a COOP/COEP deploy
// requirement to avoid. Dropping both is most of why this file is short.

/** Commands the main thread sends to the worklet. */
export const CMD = {
  LOAD: "load",            // {doc, songIndex} — parsed .taud, worklet keeps it
  SELECT_SONG: "song",     // {songIndex} — re-upload from the retained doc
  PLAY: "play",            // {}
  STOP: "stop",            // {}
  SEEK_CUE: "seekCue",     // {cue}
  SET_VOLUME: "volume",    // {volume} 0..255 master
  SET_MONITOR: "monitor",  // {mode} 0 = fold, 1 = binaural (surround songs)
  SET_TEMPO: "tempo",      // {scale, glideSec} — the host's tempo scale (item 373)
  SET_FADER: "fader",      // {voice, value, samples} — value 0..255, ramped over `samples`
  STOP_AT_BAR: "stopAtBar", // {rowsPerBar, bars, fade} — halt at the bars-th bar line, faded out (0 = don't)
  SNAPSHOT_RETURN: "snapRet", // {buffer} — hand a snapshot buffer back for reuse
};

/** Messages the worklet sends back. */
export const MSG = {
  READY: "ready",
  SNAPSHOT: "snapshot",
  LOADED: "loaded",  // {songIndex, channelCount} — the upload finished
};

// ── snapshot layout (Float32Array) ──
export const SNAP_PLAYING = 0;       // 0 | 1
export const SNAP_CUE = 1;
export const SNAP_ROW = 2;
export const SNAP_BPM = 3;
export const SNAP_TICK_RATE = 4;
export const SNAP_CHANNELS = 5;      // 32 or 64
export const SNAP_SONG_INDEX = 6;
/** Interrupts (item 181): the drained Int0..IntF latch, then the argument each
 *  one fired with. Edge-triggered — a bit set here is one or more fires since
 *  the previous snapshot, and the player turns it into callbacks. */
export const SNAP_INT_MASK = 7;
export const SNAP_INT_ARGS = 8;      // 16 words, Int0..IntF
export const SNAP_INT_COUNT = 16;
/** Item 373: the tempo scale in force (a glide moves it), and the tick the
 *  row has reached — with BPM, speed and the scale, enough to place the
 *  playhead between rows. */
export const SNAP_TEMPO_SCALE = 24;
export const SNAP_TICK = 25;
/** Item 373: the song's written level now (level.js; −1 = no lane sounds),
 *  and the seconds of song rendered since the previous snapshot — what the
 *  radio's watch counts time and hears fade-outs by. */
export const SNAP_LEVEL = 26;
export const SNAP_SPAN = 27;
export const SNAP_HEADER = 28;       // voice block starts here

/** Per-lane block: the two probes plus the gate that says whether to believe
 *  them. `active` is not a third probe — it is what tells a meter to fall to
 *  zero rather than hold the last note's level. */
export const SNAP_V_ACTIVE = 0;
export const SNAP_V_VOLUME = 1;      // 0..1
export const SNAP_V_PAN = 2;         // 0..1, 0.5 = centre
export const SNAP_V_STRIDE = 3;

/** Voices reported. 64 is the format's maximum lane count; the jam bank
 *  above it does not exist here, because this library cannot jam. */
export const SNAP_VOICES = 64;
export const SNAP_FLOATS = SNAP_HEADER + SNAP_VOICES * SNAP_V_STRIDE;
