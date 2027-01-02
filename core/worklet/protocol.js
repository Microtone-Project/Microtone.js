// Message protocol shared by the AudioWorklet processor and the main thread.
// The master-strip block's geometry comes from the analysis tap itself, so the
// wire layout cannot drift from what fills it.
//
// Commands (main → worklet) are plain {t, ...} messages, deliberately
// isomorphic to the TSVM `audio.*` calls taut.js makes; bulk payloads ride as
// transferred ArrayBuffers. Snapshots (worklet → main) are recycled
// Float32Array buffers with the fixed layout below.

import { ANALYSIS_MAX_METERS, SCOPE_FRAMES, SCOPE_CHANNELS } from "../engine/analysis.js";
import { SPEC_FRAMES, TAP_STAGES, HIST_BUCKETS } from "../engine/loudness.js";
import { TOTAL_VOICES, MAX_VOICES, NUM_INTERRUPTS, POLYPHONY_DESKTOP } from "../engine/constants.js";
import { IMX_RING_FRAMES, IMX_COMP_MAX_BANDS, IMX_DEQ_BANDS, IMX_TSH_MAX_BANDS, IMX_TAP_STAGES, IMX_METER_SEATS } from "../engine/imix.js";

export const CMD = Object.freeze({
  INIT: "init",
  UPLOAD_SAMPLE_INST_BLOB: "uploadSampleInstBlob", // {image: ArrayBuffer} (decompressed)
  UPLOAD_INSTRUMENT: "uploadInstrument",           // {slot, bytes: ArrayBuffer}
  UPLOAD_INSTRUMENT_PATCHES: "uploadInstrumentPatches", // {slot, bytes: ArrayBuffer, mode} (mode: Ixmp header bits 2…3)
  CLEAR_INSTRUMENT_PATCHES: "clearInstrumentPatches",   // {slot}
  UPLOAD_PATTERN: "uploadPattern",                 // {slot, bytes: ArrayBuffer}
  UPLOAD_PATTERNS: "uploadPatterns",               // {slots: int[], blob: ArrayBuffer} (bulk, 512 B each)
  CLEAR_PATTERN: "clearPattern",                   // {slot} — blank a stale pattern slot (item 174)
  UPLOAD_CUE: "uploadCue",                         // {idx, bytes: ArrayBuffer}
  SET_64CH: "set64ChannelMode",                    // {on}
  SET_CELL_FORMAT: "setCellFormat",                // {wide} — format v3's 16-byte cell
  SET_BPM: "setBPM",                               // {ph, bpm}
  SET_TICK_RATE: "setTickRate",                    // {ph, rate}
  SET_TUNING: "setTuning",                         // {ph, baseNote, freq} — song tuning (item 77)
  SET_SONG_GLOBAL_VOLUME: "setSongGlobalVolume",   // {ph, volume}
  SET_SONG_MIXING_VOLUME: "setSongMixingVolume",   // {ph, volume}
  SET_MASTER_VOLUME: "setMasterVolume",            // {ph, volume}
  SET_MASTER_PAN: "setMasterPan",                  // {ph, pan}
  SET_TRACKER_MIXER_FLAGS: "setTrackerMixerFlags", // {ph, flags}
  SET_SURROUND_MODEL: "setSurroundModel",          // {ph, model} — #998 song flag
  SET_MONITOR_MODE: "setMonitorMode",              // {ph, mode} — #998.3 fold / binaural
  SET_ANALYSIS: "setAnalysis",                     // {ph, target} — item 98 master-strip tap
  SET_MASTERING: "setMastering",                   // {ph, params} — item 178, the song's sMst chain
  SET_MASTER_METER: "setMasterMeter",              // {ph, on, scramble, bitDepth, histSpan} — item 178 Mastering-view tap
  SET_IMIX: "setImix",                             // {blocks} — item 217, the instruments' IMix chains
  SET_IMIX_METER: "setImixMeter",                  // {ph, slot, seat} — item 217 Mixing-tab tap (slot < 0 = off), one per split pane
  SET_PITCH_EXT: "setPitchExt",                    // {bytes} — the instruments' IPit payload (§9.18), or null
  SET_LOOPS: "setLoops",                           // {bytes} — the samples' ILup payload (§9.23), or null
  SET_RELEASES: "setReleases",                     // {bytes, names} — the IRel payload (§9.22) + the INam it is guarded by, or null
  SET_INST_MODS: "setInstMods",                    // {bytes, names} — the IMod payload (§9.25) + the INam it is guarded by, or null
  SET_ARTICULATIONS: "setArticulations",           // {bytes} — the project's articulations, the PEfc payload (§9.26), or null
  SET_LYRICS: "setLyrics",                         // {entries} — item 280, the lyric instruments' ILyr entries
  PLAY: "play",                                    // {ph}
  STOP: "stop",                                    // {ph}
  SET_CUE_POSITION: "setCuePosition",              // {ph, pos}
  SET_TRACKER_ROW: "setTrackerRow",                // {ph, row}
  CHASE_TRACKER_ROW: "chaseTrackerRow",            // {ph, cue, row} — play-from-row with the song's state (item 215)
  PLAY_ROW: "playRow",                             // {ph, cue, row, bpm, tickRate, globalVolume, mixingVolume, alone} — one row by itself (§15.2)
  RESET_PARAMS: "resetParams",                     // {ph}
  RESET_SAMPLE_FX_STATE: "resetSampleFxState",     // {ph} — invert masks, funk windows, notefx 2/3
  JAM_NOTE: "jamNote",                             // {ph, voice, note, inst}
  JAM_ARTICULATION: "jamArticulation",             // {ph, voice, note, inst, vol, letter, arg} — an audition through articulation `letter` (0…25)
  JAM_SAMPLE: "jamSample",                         // {ph, voice, note, spec} — raw pooled-sample preview
  JAM_STOP: "jamStop",                             // {ph} — every voice (panic)
  JAM_STOP_VOICE: "jamStopVoice",                  // {ph, voice} — one audition voice; voice < 0 = the whole jam bank
  JAM_KEY_OFF: "jamKeyOff",                        // {ph, voice} — RELEASE one audition voice (a key-off, not a cut)
  JAM_RELEASE: "jamRelease",                       // {ph, voice} — a lifted piano key: key-off for a formant coda, else cut
  SET_VOICE_MUTE: "setVoiceMute",                  // {ph, voice, muted}
  SET_VOICE_FADER: "setVoiceFader",                // {ph, voice, fader}
  QUERY_INVERT_MASK: "queryInvertMask",            // {slot} → MSG.INVERT_MASK
  SNAPSHOT_RETURN: "snapshotReturn",               // {buffer: ArrayBuffer} (recycle)
  USE_SAB: "useSab",                               // {sab: SharedArrayBuffer} — switch to shared-memory snapshots
  USE_AUDIO_SAB: "useAudioSab",                    // {sab: SharedArrayBuffer} — Tier 2 audio ring (worklet consumes; worker produces)
  USE_AUDIO_PORT: "useAudioPort",                  // {port: MessagePort} — Tier 2 WITHOUT shared memory: one end of a
                                                   //   MessageChannel each to the worklet and the worker (AP below)
  SET_PROFILE: "setProfile",                       // {on} — the audio profiler; sent to the worklet AND the render Worker
  SET_POLYPHONY: "setPolyphony",                   // {limit} — item 355, background voices that may sound at once
  SET_LANE_SCOPE: "setLaneScope",                  // {on} — item 358, the lane headers' wavescopes (SNAP_LS_*)
  SET_LANE_PEAK: "setLanePeak",                    // {on} — item 379, each lane's peak per snapshot (SNAP_LP_*)
});

// The audio port (CMD.USE_AUDIO_PORT, AUDIO_PORT_MSG): a non-isolated page has no
// SharedArrayBuffer, so the render Worker posts its audio to the worklet in
// blocks instead of writing a shared ring, and the worklet says how far it has
// read. One port carries both directions, and a port keeps its order, so a
// FLUSH drops exactly the blocks posted before it.
// (A long name: the worklet bundles are one scope.)
export const AUDIO_PORT_MSG = Object.freeze({
  // worker → worklet
  BLOCK: "block", // {buffer: ArrayBuffer, frames} — Float32 L then R, AP_BLOCK_FRAMES each (audio-ring.js),
                  //   the first `frames` of each filled; engine-rate audio
  FLUSH: "flush", // {} — a transport reset: drop every frame received before this message
  IDLE: "idle",   // {} — the producer stopped (nothing plays), so running dry now is not a dropout
  // worklet → worker
  READ: "read",   // {read, buffers: ArrayBuffer[]} — frames consumed (Int32-wrapping, counted in the
                  //   frames the worker sent, the flushed ones included) + emptied blocks for reuse
});

export const MSG = Object.freeze({
  SNAPSHOT: "snapshot", // {buffer: ArrayBuffer} — Float32Array, layout below
  // {slot, mask: ArrayBuffer, mod} — S $F0xx / notefx 2 invert-loop bit mask, plus
  // the instrument's notefx 2/3 region geometry (engine getInstrumentSampleMod).
  INVERT_MASK: "invertMask",
  READY: "ready",
  PROFILE: "profile",   // {cpuFrac, renderFrac, ...} — the audio thread's profile, ~1/s while it is on
  WORKER_PROFILE: "workerProfile", // {engineFrac, renderMeanMs, ringLowMs, ...} — the render Worker's, ~1/s
});

// ── Snapshot layout (Float32Array; integers are exact in f32 up to 2^24) ──
export const SNAP_CUE_POS = 0;
export const SNAP_ROW_INDEX = 1;
export const SNAP_TICK_IN_ROW = 2;
export const SNAP_BPM = 3;
export const SNAP_TICK_RATE = 4;
export const SNAP_FLAGS = 5;          // bit0 isPlaying, bit1 jamActive, bit2 one row by itself (spec §15.2)
export const SNAP_INTERRUPT_MASK = 6; // drained latch (edge-triggered)
export const SNAP_CHANNEL_COUNT = 7;
// Song global volume (0..255). Effects V and W move it DURING playback, which
// is what the master fader follows (item 98).
export const SNAP_GLOBAL_VOLUME = 8;
// ── Master-strip analysis (item 98) ──
// All of these are zero while the tap is off. The meter/correlation figures are
// sums over SNAP_AN_FRAMES samples — one snapshot interval — and the UI owns
// the ballistics.
export const SNAP_AN_METERS = 9;      // metered channel count (0 = tap off)
export const SNAP_AN_FRAMES = 10;     // samples integrated since the last snapshot
export const SNAP_AN_FIELD = 11;      // Σ (W²+X²+Y²+Z²)/2 — acoustic energy density
export const SNAP_AN_CORR_LL = 12;    // Σ L², Σ R², Σ L·R of the stereo (decode)
export const SNAP_AN_CORR_RR = 13;
export const SNAP_AN_CORR_LR = 14;
export const SNAP_AN_RING_WRITE = 15; // next frame index in the scope ring
// ── Mastering meter (item 178) ──
// Zero while the Mastering view's own tap is off. Gain reduction is the peak
// over the interval, in dB and never positive; the histogram total is what the
// normalised bins below are fractions of.
export const SNAP_MM_FRAMES = 16;     // samples integrated since the last snapshot (0 = tap off)
export const SNAP_MM_COMP_GR = 17;    // compressor gain reduction, dB (≤ 0)
export const SNAP_MM_LIM_GR = 18;     // limiter gain reduction, dB (≤ 0)
export const SNAP_MM_HIST_TOTAL = 19; // samples binned into the histogram so far
export const SNAP_MM_SPEC_WRITE = 20; // next frame index in the spectrum rings
// Bit usage, computed by the engine over the FULL code census (65536 entries at
// 16 bits) — an exact `used` and `span` cannot be recovered from the 256
// buckets the wire carries, so the figures travel beside the picture.
export const SNAP_MM_HIST_DEPTH = 21;   // bits per sample the census was taken at
export const SNAP_MM_HIST_USED = 22;    // codes that occur at all
export const SNAP_MM_HIST_MIN = 23;     // lowest and highest code seen
export const SNAP_MM_HIST_MAX = 24;
export const SNAP_MM_HIST_ENTROPY = 25; // Shannon entropy of the distribution, bits
export const SNAP_MM_COMP_LVL = 26;     // the compressor's loudest detector level, dB (−120 = none)
// ── Interrupt arguments (item 181) ──
// 16 words, one per Int0..IntF, carrying the `:` argument the marker row named.
// Only the entries whose SNAP_INTERRUPT_MASK bit is set mean anything. Written
// on the postMessage path only; the SAB path carries them in its Int32 tail.
export const SNAP_INTERRUPT_ARGS = 27;
export const SNAP_HEADER_SIZE = SNAP_INTERRUPT_ARGS + NUM_INTERRUPTS;

// Per-voice block, stride SNAP_VOICE_STRIDE, SNAP_MAX_VOICES blocks.
export const SNAP_V_ACTIVE = 0;
export const SNAP_V_EFF_VOL = 1;      // 0..1 (getVoiceEffectiveVolume)
export const SNAP_V_EFF_PAN = 2;      // 0..255 (getVoiceEffectivePan)
export const SNAP_V_NOTE = 3;      // per-tick sounding pitch, note word + sixteenths (renderPitch; follows slides/arp/vibrato)
export const SNAP_V_INST = 4;
export const SNAP_V_SAMPLE_POS = 5;
export const SNAP_V_SAMPLE_PTR = 6;
export const SNAP_V_SAMPLE_LEN = 7;
export const SNAP_V_ENV_VOL_IDX = 8;
export const SNAP_V_ENV_VOL_TIME = 9;
export const SNAP_V_ENV_PAN_IDX = 10;
export const SNAP_V_ENV_PAN_TIME = 11;
export const SNAP_V_ENV_PITCH_IDX = 12;
export const SNAP_V_ENV_PITCH_TIME = 13;
export const SNAP_V_ENV_FILTER_IDX = 14;
export const SNAP_V_ENV_FILTER_TIME = 15;
export const SNAP_V_AZIMUTH = 16;     // #998: 512-unit angle (0 left, 128 front, CLOCKWISE)
export const SNAP_V_ELEVATION = 17;   // #998: signed, 128 units = 90° (always 0 in a stereo song)
// Funk repeat (item 161), for the Samples view's window overlay: where the
// voice's loop actually IS (-1 = the sample's own), where the walk will put it
// at the next restart (-1 = it has not stepped), and how wide the window is —
// the voice's ACTIVE loop length, which an Ixmp patch can change under it, so
// the overlay cannot get the width from the document and be right (item 116).
export const SNAP_V_FUNK_WINDOW = 18;
export const SNAP_V_FUNK_POS = 19;
export const SNAP_V_FUNK_LEN = 20;
// …and which walk is hopping it (item 163's `$f`): the overlay names the
// command it is drawing, and the hop's SIZE is the loop length shifted right by
// the low two bits, so a half- or eighth-block walk is stepped through at the
// spacing it really uses instead of the loop length.
export const SNAP_V_FUNK_MODE = 21;
// Extended `2`/`3 $sexy : $fuuk`'s own funk repeat (`$xuu` 102/12x, item 173
// follow-up): a SEPARATE window from Z's above — the two "do not share state"
// (TAUD_NOTE_EFFECTS.md) and can be live on one voice at once. Only the
// voice's own latched restart point needs a snapshot slot; the walk's
// pending target and window WIDTH are the instrument's (inst.modFunkPos/
// modFunkLen), already carried by the invert-mask query reply
// (engine.js getInstrumentSampleMod) the Samples view already polls.
export const SNAP_V_MOD_FUNK_WINDOW = 22;
// ── the LANE axis (item 198.3), for the Timeline's lane headers ──
// What `M`/`N` and `S $8aaa` / `X $eeaa` left on the lane, as opposed to the
// EFF_/AZIMUTH/ELEVATION readings above, which are where the sounding note
// ended up once the note axis, the envelopes and the panbrello had their say.
// Written whether or not the voice is active: a lane keeps its volume and its
// position between notes, and that persistence is the whole reason a header
// has to show them.
export const SNAP_V_CHAN_VOL = 23;    // channelVolume, 0..volMax (M's `$xx`)
export const SNAP_V_CHAN_AZ = 24;     // S $8aaa's `aaa`: the pan byte in a stereo song, the 512-unit azimuth otherwise
export const SNAP_V_CHAN_EL = 25;     // X $eeaa's `ee`: signed lane elevation, 0 unless the song is spatial
// Whether the song has STATED either axis — bit0 volume, bit1 position. Not
// the same as "is it at its default": `M $3F00` and `S $8080` write the very
// values a reset leaves behind, so a header comparing against those would
// paint a deliberate statement as an absence.
export const SNAP_V_CHAN_SET = 26;
export const SNAP_V_CHAN_SET_VOL = 1;
export const SNAP_V_CHAN_SET_PAN = 2;
export const SNAP_VOICE_STRIDE = 27;

// Every PHYSICAL voice, so the jam bank (item 140) is visible to the views that
// follow a sounding audition — the Instruments/Samples editors scan the block
// looking for the voice their preview landed on, and it no longer lands on a
// song lane.
export const SNAP_MAX_VOICES = TOTAL_VOICES;

// ── Master-strip blocks (item 98), after the voice array ──
// Per metered channel: peak, true peak (4× oversampled), mean square over the
// interval, and the number of samples that hit full scale.
export const SNAP_METER_BASE = SNAP_HEADER_SIZE + SNAP_MAX_VOICES * SNAP_VOICE_STRIDE;
export const SNAP_M_PEAK = 0;
export const SNAP_M_TRUE_PEAK = 1;
export const SNAP_M_MEAN_SQUARE = 2;
export const SNAP_M_CLIP = 3;
export const SNAP_METER_STRIDE = 4;

// The vectorscope ring: SCOPE_FRAMES frames of first-order B-format, frame
// interleaved (W, Y, Z, X), written continuously and read backwards from
// SNAP_AN_RING_WRITE. See core/engine/analysis.js for why the scopes are always
// B-format whatever the metering target is.
export const SNAP_SCOPE_BASE = SNAP_METER_BASE + ANALYSIS_MAX_METERS * SNAP_METER_STRIDE;

// ── Mastering meter blocks (item 178), after the scope ring ──
// Two stages — pre-chain then post-chain — each carrying the K-weighted energy
// the loudness figures are built from, the allpassed crest's peak and energy,
// and, per channel, the same four numbers the strip's meters use. Measuring
// BOTH sides every chunk is what makes the view's pre/post toggle instant and
// its two readings describe one moment.
export const SNAP_MM_BASE = SNAP_SCOPE_BASE + SCOPE_FRAMES * SCOPE_CHANNELS;
export const SNAP_MM_SUM_Z = 0;        // Σ (K-weighted L² + K-weighted R²)
export const SNAP_MM_CH = 1;           // …then 2 channels of:
export const SNAP_MM_C_PEAK = 0;
export const SNAP_MM_C_TRUE_PEAK = 1;
export const SNAP_MM_C_MEAN_SQUARE = 2;
export const SNAP_MM_C_CLIP = 3;
export const SNAP_MM_C_STRIDE = 4;
// …and the allpassed crest's two halves (MasVis), channel-SUMMED rather than
// per-channel: the reading is the pair's, exactly as the plain crest beside it
// takes the louder channel's peak against the pair's mean square. Σ x² rather
// than a mean square because that is what the tap accumulates and the view
// packs into its own 100 ms frames, which the snapshot interval does not divide.
export const SNAP_MM_AP_PEAK = SNAP_MM_CH + 2 * SNAP_MM_C_STRIDE;
export const SNAP_MM_AP_SUM_SQ = SNAP_MM_AP_PEAK + 1;
export const SNAP_MM_STAGE_STRIDE = SNAP_MM_AP_SUM_SQ + 1;
export const SNAP_MM_STAGES = 2;

// Delivered 8-bit code histogram (item 178.4's "bit usage"). Shipped NORMALISED
// — each bin is its share of SNAP_MM_HIST_TOTAL — because a raw count passes
// 2^24 after about six minutes on one bin and stops being exact in a float32.
export const SNAP_HIST_BASE = SNAP_MM_BASE + SNAP_MM_STAGES * SNAP_MM_STAGE_STRIDE;
export const SNAP_HIST_BINS = HIST_BUCKETS;

// Two mono rings — the mix going into the chain and the master coming out —
// for the Mastering view's live spectrometer. Written continuously and read
// backwards from SNAP_MM_SPEC_WRITE, exactly like the scope ring above. 16 KiB
// on the wire, and only while that view is on screen.
export const SNAP_SPEC_BASE = SNAP_HIST_BASE + SNAP_HIST_BINS;
export const SNAP_SPEC_FRAMES = SPEC_FRAMES;
export const SNAP_SPEC_STAGES = TAP_STAGES;
// …and the pair on each side of the chain, frame-interleaved L, R, on the same
// cursor: the Mastering view's goniometer (item 257). 32 KiB more, while the
// view is up.
export const SNAP_PAIR_BASE = SNAP_SPEC_BASE + SNAP_SPEC_STAGES * SNAP_SPEC_FRAMES;

// ── Mixing-tab meter (item 217), after the spectrum rings ──
// One instrument's bus: zero frames while the tap is off or the bus did not
// run. Gain reductions are the extreme over the interval (comp and limiter
// ≤ 0; a dynamic EQ's band is signed — a boost is positive). Then, per stage
// (0 = into the chain, 1 = out of it) and channel, the four level figures the
// Mastering tab's meters use; then a stereo ring after the chain (frame
// interleaved L, R) and a mono one before it, read backwards from RING_WRITE.
// One such block per tap seat (one per split pane), SNAP_IM_STRIDE apart:
// seat k's block starts at SNAP_IM_BASE + k * SNAP_IM_STRIDE.
export const SNAP_IM_BASE = SNAP_PAIR_BASE + SNAP_SPEC_STAGES * 2 * SNAP_SPEC_FRAMES;
export const SNAP_IM_FRAMES = 0;
export const SNAP_IM_SLOT = 1;
export const SNAP_IM_RING_WRITE = 2;
export const SNAP_IM_LIM_GR = 3;
export const SNAP_IM_COMP_GR = 4;
export const SNAP_IM_DEQ1 = SNAP_IM_COMP_GR + IMX_COMP_MAX_BANDS;
export const SNAP_IM_DEQ2 = SNAP_IM_DEQ1 + IMX_DEQ_BANDS;
export const SNAP_IM_LEVELS = SNAP_IM_DEQ2 + IMX_DEQ_BANDS;   // 2 stages × 2 ch × SNAP_MM_C_STRIDE
// (every SNAP_IM_* offset is RELATIVE to SNAP_IM_BASE)
export const SNAP_IM_RING = SNAP_IM_LEVELS + 2 * 2 * SNAP_MM_C_STRIDE;
export const SNAP_IM_RING_FRAMES = IMX_RING_FRAMES;
export const SNAP_IM_RING_PRE = SNAP_IM_RING + 2 * IMX_RING_FRAMES;
// The unison's live detune (cents; −1 = it did not run) and width, then a
// mono ring at the input of each IMX_TAP_STAGES piece, each with its own
// write index — 48 KiB more on the wire, and only while the tab is up.
export const SNAP_IM_UNIS_CENTS = SNAP_IM_RING_PRE + IMX_RING_FRAMES;
export const SNAP_IM_UNIS_WIDTH = SNAP_IM_UNIS_CENTS + 1;
// …then each comp and dynamic-EQ band's loudest detector reading (dB).
export const SNAP_IM_COMP_LVL = SNAP_IM_UNIS_WIDTH + 1;
export const SNAP_IM_DEQ1_LVL = SNAP_IM_COMP_LVL + IMX_COMP_MAX_BANDS;
export const SNAP_IM_DEQ2_LVL = SNAP_IM_DEQ1_LVL + IMX_DEQ_BANDS;
export const SNAP_IM_STAGE_WRITE = SNAP_IM_DEQ2_LVL + IMX_DEQ_BANDS;
export const SNAP_IM_STAGE_RINGS = SNAP_IM_STAGE_WRITE + IMX_TAP_STAGES.length;
// …then the transient shaper's bands' dynamic gains (dB, signed; item 261).
export const SNAP_IM_TSH1 = SNAP_IM_STAGE_RINGS + IMX_TAP_STAGES.length * IMX_RING_FRAMES;
// …then the expander's deepest gain (dB, ≤ 0) and its loudest detector level.
export const SNAP_IM_EXPD_GR = SNAP_IM_TSH1 + IMX_TSH_MAX_BANDS;
export const SNAP_IM_EXPD_LVL = SNAP_IM_EXPD_GR + 1;
// The harmonic filter (item 411): the root of the newest note on the bus, Hz
// (0 = none). Its input — the voices, dry — is the IMX_HARM stage ring.
export const SNAP_IM_HARM_ROOT = SNAP_IM_EXPD_LVL + 1;
// Where the unison's two origin LFOs have the centres of its detune and its
// width, against the copies' positions (1 = where the outermost copy rests).
export const SNAP_IM_UNIS_ORIGINS = SNAP_IM_HARM_ROOT + 1;
export const SNAP_IM_STRIDE = SNAP_IM_UNIS_ORIGINS + 2;
export const SNAP_IM_SEATS = IMX_METER_SEATS;

// ── Envelope playheads (and what each voice sounds), after the Mixing-tab blocks ──
// Every SOUNDING voice's four envelope positions, tagged with the instrument
// whose envelopes they are — the operator or layer the voice actually plays,
// not the pattern-level slot SNAP_V_INST reports. The voice array above holds
// only the lanes' own voices, so an FM rack's other operators, a layered
// instrument's other layers and an NNA ghost appear nowhere else; the
// Instruments view's envelope graph draws a hairline per entry whose
// instrument is the one it shows. Lane voices first, then background voices;
// SNAP_EP_COUNT says how many entries are filled.
export const SNAP_EP_BASE = SNAP_IM_BASE + SNAP_IM_SEATS * SNAP_IM_STRIDE;
export const SNAP_EP_COUNT = SNAP_EP_BASE;
export const SNAP_EP_ENTRIES = SNAP_EP_BASE + 1;
export const SNAP_EP_INST = 0;
export const SNAP_EP_VOL_IDX = 1;
export const SNAP_EP_VOL_TIME = 2;
export const SNAP_EP_PAN_IDX = 3;
export const SNAP_EP_PAN_TIME = 4;
export const SNAP_EP_PITCH_IDX = 5;
export const SNAP_EP_PITCH_TIME = 6;
export const SNAP_EP_FILTER_IDX = 7;
export const SNAP_EP_FILTER_TIME = 8;
// …where in the map of its patches the note was STRUCK, which stands still while
// slides, envelopes and fades move what sounds: the pitch its patch was found by
// and the note volume, 0…255 in a song of either cell. They change when the note
// is struck again (Q), or an instrument number binds it to a patch anew. And the
// sample it plays: the zone maps, the Advanced tab's envelope cursor and its
// play-position hairlines find a layer's or an operator's zone by it (item 353).
export const SNAP_EP_STRUCK_NOTE = 9;
export const SNAP_EP_STRUCK_VOL = 10;
export const SNAP_EP_SAMPLE_PTR = 11;
export const SNAP_EP_SAMPLE_LEN = 12;
export const SNAP_EP_SAMPLE_POS = 13;
// …and where it sounds, one source at a time: the lane it sounds for (a lane's
// own voice and that lane's layer children; -1 for an NNA ghost or an FM
// operator, which carries no place of its own), its pan byte, azimuth and
// elevation, and how loud the mixer makes it (envelope × fadeout × note volume
// × fader × the layer's mix gain × its zone's attenuation; the fader is the one
// the mixer hears it through, so a muted lane's layers and ghosts read 0). The lane block's
// SNAP_V_EFF_PAN / AZIMUTH are a loudness-weighted MEAN of a layered note's
// sources; these are the sources themselves, so a view can draw each layer
// where it is (getLaneSources).
export const SNAP_EP_LANE = 14;
export const SNAP_EP_PAN = 15;
export const SNAP_EP_AZIMUTH = 16;
export const SNAP_EP_ELEVATION = 17;
export const SNAP_EP_LOUD = 18;
export const SNAP_EP_STRIDE = 19;
// Room for the desktop's default polyphony limit (item 355): past it, the
// voices beyond are left out of the snapshot (they still sound).
export const SNAP_EP_MAX = TOTAL_VOICES + POLYPHONY_DESKTOP;

// ── Lane wavescopes (item 358) ──
// Each lane's own signal, mono — its voice, its layers and the ghosts it left,
// as the mixer adds them (the stem exporter's value) — the latest
// SNAP_LS_FRAMES frames of each, oldest first. SNAP_LS_LANES says how many
// lanes are filled: 0 while the tap is off (CMD.SET_LANE_SCOPE), and then
// nothing after it is current.
export const SNAP_LS_BASE = SNAP_EP_ENTRIES + SNAP_EP_MAX * SNAP_EP_STRIDE;
export const SNAP_LS_LANES = SNAP_LS_BASE;
export const SNAP_LS_DATA = SNAP_LS_BASE + 1;
export const SNAP_LS_FRAMES = 1024;

// ── Lane peak meters (item 379: a control surface's meter) ──
// Each lane's largest |signal| (the same per-lane signal as the wavescopes)
// since the last snapshot, which takes it: linear, 1.0 = full scale.
// SNAP_LP_LANES says how many lanes are filled — 0 while the tap is off
// (CMD.SET_LANE_PEAK), and then the values after it are not current.
export const SNAP_LP_BASE = SNAP_LS_DATA + MAX_VOICES * SNAP_LS_FRAMES;
export const SNAP_LP_LANES = SNAP_LP_BASE;
export const SNAP_LP_DATA = SNAP_LP_BASE + 1;

export const SNAP_FLOATS = SNAP_LP_DATA + MAX_VOICES;

// SAB fast path (crossOriginIsolated deploys): one shared buffer holding the
// float snapshot region plus a trailing Int32 block — cell 0 is the interrupt
// latch the worklet ORs into (Atomics.or) and the main thread drains
// (Atomics.exchange 0), cells 1..16 the argument each Int carried (item 181).
// The float SNAP_INTERRUPT_MASK / SNAP_INTERRUPT_ARGS slots are only used by
// the postMessage fallback.
export const SNAP_SAB_I32_MASK = 0;
export const SNAP_SAB_I32_ARGS = 1;
export const SNAP_SAB_I32_CELLS = SNAP_SAB_I32_ARGS + NUM_INTERRUPTS;
export const SNAP_SAB_BYTES = SNAP_FLOATS * 4 + SNAP_SAB_I32_CELLS * 4;
