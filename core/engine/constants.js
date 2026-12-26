// Taud engine constants — port of AudioAdapter.kt companion object (scalar part).
// Source: tsvm_core/src/net/torvald/tsvm/peripheral/AudioAdapter.kt:149-250
// Lookup tables (SNES gauss, Amiga filter coefficients) live in the C engine's tables.c.

// ── Output sampling rate (web item 108) ───────────────────────────────────
// DELIBERATE web divergence from Kotlin's fixed 32000. Browsers run their
// AudioContext at 48 kHz, so a 32 kHz engine had to be resampled on the way
// out — for playback AND for the default 48 kHz WAV export. Rendering at
// 48 kHz deletes that stage from both default paths: at a 48 kHz context the
// worklet's read cursor steps by exactly 1.0 and one TRACKER_CHUNK is exactly
// one render quantum.
//
// Everything rate-derived (tick length, the IT/SF2 filter coefficients, the
// Amiga LPF/LED coefficients, the anti-click ramps) is computed FROM this
// value, so the audible parameters stay where they are in Hz and in
// milliseconds — what changes is that they are now realised on a 48 kHz grid.
//
// It is a `let`, not a const: setSamplingRate() below puts the engine on
// 32 kHz — the TSVM device's rate — for the scenario tests written against it
// and for dumps a 32 kHz port compares itself with. Set it ONCE
// before rendering — like rng.js's seed, it is start-up configuration, not a
// per-render parameter.
export let SAMPLING_RATE = 48000;
// Batch length of the mixer's per-sample loop. Tick/row timing is per-SAMPLE
// (mixer.c `samplesIntoTick`), so this is pure batching granularity and does
// NOT affect output — verified bit-exact vs the 512 baseline on the whole
// deterministic corpus. DELIBERATE web divergence from Kotlin's 512: the
// AudioWorklet must finish each render inside one ~2.67 ms quantum, and a 512-
// frame (16 ms) block renders in one burst that overruns the callback on slower
// devices (iPad: 5–14 ms/block → xruns); 128 spreads it evenly under budget.
export const TRACKER_CHUNK = 512; // change the TAUD_CHUNK in taudplay.h as well

// Per-voice soundscope ring-buffer length. Power of two so wrap-around is a single AND.
export const SCOPE_BUFFER_SIZE = 2048;

// Mixer-private background-voice pool size per playhead, by default. NNA "Continue/Note
// Off/Note Fade" ghosts displaced foreground voices into this pool; oldest is evicted on
// overflow.
export const MAX_BG_VOICES = 64;
// The polyphony limit (item 355): how many background voices may sound at
// once. MAX_BG_VOICES is every engine's default (and the website's, always);
// a host may set any count in POLYPHONY_MIN…POLYPHONY_MAX (setPolyphony), and
// the desktop's Settings offers POLYPHONY_CHOICES, POLYPHONY_DESKTOP first.
export const POLYPHONY_MIN = 1;
export const POLYPHONY_MAX = 2048;
export const POLYPHONY_CHOICES = Object.freeze([64, 128, 256, 512, 1024, 2048]);
export const POLYPHONY_DESKTOP = 256;

export const MIDDLE_C = 0x5000; // reference C for instrument samplingRate (terranmon.txt:2000)

// Amiga period at MIDDLE_C for a standard 8363 Hz instrument (NTSC clock 3579545 Hz).
export const AMIGA_BASE_PERIOD = 428.0;

// Reference frequency for linear-freq tone mode (toneMode == 2): 12-TET A4 = 440 Hz.
export const LINEAR_FREQ_C4_HZ = 261.6255653005986;

// ── Song tuning (terranmon.txt:3297-3324, §"Note Tuning"; web item 77) ──
// The song table declares "note TUNING base note sounds at TUNING freq Hz";
// tuningRatioOf() (tables.js) folds that pair into the playback-rate multiplier.
//
// Zero point: 12-TET concert C4, i.e. the same A4 = 440 the linear-freq mode
// references — numerically LINEAR_FREQ_C4_HZ, kept as its own name because it
// answers a different question (that one is the toneMode==2 slide reference,
// this one is where "no retune" sits).
export const TUNING_REF_C4_HZ = LINEAR_FREQ_C4_HZ;

// Field defaults for a zero/blank song table — spec: "If zero, assume the
// tracker default value". C9 @ 8363 Hz is the format's convention, which
// is NOT concert pitch: it puts A4 at 439.53 Hz, ~1.87 cents flat of 440. The
// spec quotes 439.548 Hz for the reference tuning from the exact NTSC clock
// ratio (3579545/428 = 8363.42 Hz); the format stores the rounded 8363.0, so
// the honest reading of a default song table lands 0.09 cents below that quote.
export const TUNING_DEFAULT_BASE_NOTE = 0xa000; // C9
export const TUNING_DEFAULT_FREQ_HZ = 8363.0;

// The tempo register: ten bits biased by −25 (song table byte 7, byte 8 bit 7,
// byte 28 bit 7), so 25…1048 BPM. Every path that sets the tempo clamps to it.
export const BPM_MIN = 25;
export const BPM_MAX = 25 + 0x3ff;

// Anti-click ramp-out on sample end/cut: 8 ms (256 samples at Kotlin's 32 kHz).
export let RAMP_OUT_SAMPLES = 384;
const RAMP_OUT_SEC = 0.008;

// Fast note-fade (note word 0x0004): the SF2 exclusiveClass choke, which SF2
// §8.1.2 #57 asks to be "rapidly terminated" without saying how fast; 0.3 s is
// about the release FluidSynth gives it (−2000 timecents).
export const FAST_FADE_SEC = 0.3;

/** The longest crossfade over a funk-repeat seam (S $Fx, the walking loop),
 *  in output samples; a grain shorter than this is its own cap. */
export const FUNK_XFADE_SAMPLES = 64;

// Volume-change anti-click ramp: 2 ms (64 samples at Kotlin's 32 kHz).
// Bypassed on fresh note triggers.
export let VOL_RAMP_SAMPLES = 96;
const VOL_RAMP_SEC = 0.002;

// Volume ramp for Attack (item 139): every fresh note trigger fades IN over this
// many samples on a half-cosine curve, 0 -> unity, instead of stepping straight to
// full gain. 32 samples at 48 kHz (~0.67 ms) is the reference figure the constant
// is named for; ATTACK_RAMP_SEC carries it to other rates the same way RAMP_OUT_SEC
// and VOL_RAMP_SEC do.
export let ATTACK_RAMP_SAMPLES = 32;
const ATTACK_RAMP_SEC = 32 / 48000;

// SoundFont-mode filter glide (item 297): FluidSynth moves a voice filter's
// cutoff to a new value over FLUID_BUFSIZE (64) samples times its Q clipped to
// 1…5, and its Q over 64 (reference_materials/fluidsynth/src/rvoice/
// fluid_iir_filter_impl.cpp fluid_iir_filter_calc, fluid_iir_filter.c
// fluid_iir_filter_set_q). Its 64 are samples at its default 44.1 kHz; carried
// as a time so the glide is the same length at any rate, as the ramps above are.
export let SF_FILTER_GLIDE_SAMPLES = 70;
const SF_FILTER_GLIDE_SEC = 64 / 44100;

// Pitch-glide budget (item 144). The per-sample pitch glide spreads a tick's
// pitch change across the tick, which is what a CONTROL move wants — a vibrato
// or an ordinary slide moves a cent or two per tick and the spreading is what
// removes the staircase. A wide move does not: a tick-long bend across it is
// heard as a bend. So the glide's budget is (interval × time), not time: a move
// this wide is given the whole tick, and anything wider gets proportionally
// less of one (sampler.c pitch_glide_samples), never below the attack ramp's
// ~⅔ ms; a change of note (an arpeggio's step, a quick portamento's) gets that
// share of its share, and a slide's step the whole tick (§8.8). The figure is 25 cents — an eighth of a 12-TET semitone,
// wider than any vibrato or slide moves between ticks, narrower than the
// smallest interval a listener would call a note change.
//
// It is stated as the frequency RATIO's excess over unity, 2^(25/1200) − 1,
// written out rather than computed: the glide's length has to agree bit-for-bit
// across implementations, and the spec's rule against logarithm round trips
// (TAUD_ENGINE_SPEC.md §3.3) applies here too. Comparing ratios keeps the whole
// decision on IEEE divides, which do agree everywhere.
export const PITCH_GLIDE_FULL_RATIO = 0.014545334937523746;

// Modules whose load-time tables are rate-derived (tables.js's Amiga filter
// coefficients) register here so setSamplingRate can rebuild them. Coefficients
// computed per call — the IT/SF2 voice filters — need no registration.
const rateListeners = new Set();

/** Register a rebuild callback; it fires on every later setSamplingRate. */
export function onSamplingRateChange(fn) {
  rateListeners.add(fn);
  return fn;
}

/**
 * Move the engine's output rate. Call BEFORE constructing an engine: voices
 * already carrying ramp counters or filter state keep the old rate's numbers.
 * Rebuilds every rate-derived table, so the Amiga low-pass stays at 4421 Hz
 * and the anti-click ramps stay at 8 ms / 2 ms whatever the rate.
 */
export function setSamplingRate(rate) {
  SAMPLING_RATE = rate;
  RAMP_OUT_SAMPLES = Math.round(RAMP_OUT_SEC * rate);
  VOL_RAMP_SAMPLES = Math.round(VOL_RAMP_SEC * rate);
  ATTACK_RAMP_SAMPLES = Math.round(ATTACK_RAMP_SEC * rate);
  SF_FILTER_GLIDE_SAMPLES = Math.round(SF_FILTER_GLIDE_SEC * rate);
  for (const fn of rateListeners) fn(rate);
}

// The sample pool (item 427; file format §3): 8, 16, 32, 64, 128 or 256 MiB,
// the instrument bin right after it. SAMPLE_POOL_MIN is the pool every file
// before item 427 has; SAMPLE_BIN_TOTAL the largest any may have (2 Gbit).
export const SAMPLE_POOL_MIN = 8388608;
export const SAMPLE_BIN_TOTAL = 268435456;
export const SAMPLE_POOL_SIZES = Object.freeze([8, 16, 32, 64, 128, 256].map((m) => m * 1048576));
/** The pool size of a decompressed image `len` bytes long: the largest of
 *  8…256 MiB SMALLER than the image — 8 MiB for a short one (§3). The C
 *  engine's te_image_pool_size and taud_common.py's image_pool_size are its
 *  twins. */
export function imagePoolSize(len) {
  let n = SAMPLE_BIN_TOTAL;
  while (n > SAMPLE_POOL_MIN && n >= len) n /= 2;
  return n;
}

// Lanes / voices. Physical voice & cue storage is always sized MAX_VOICES;
// 32-lane playback leaves the upper half inactive.
export const NUM_VOICES = 32;
export const MAX_VOICES = 64;

// Dedicated audition ("jam") voices, above every addressable song lane.
// JS-only — the Kotlin device jams on a song lane, which is exactly what
// item 140 is about: an audition on a lane is silenced by that lane's
// mute, it hijacks whatever the song is playing there, and one lane can only
// hold one note, so a held chord collapses to its last key. These slots belong
// to no lane, so the desk never mutes them and the song never writes to
// them; the row loop stops at channelCount() while the tick and mix loops walk
// the whole array, so they play but are never played TO.
export const JAM_VOICES = 16;
export const JAM_VOICE_BASE = MAX_VOICES;
export const TOTAL_VOICES = MAX_VOICES + JAM_VOICES;
export const NUM_CUES = 8192;
export const CUE_BYTES = NUM_VOICES * 2;    // 64 bytes / cue (32-ch)
export const CUE_BYTES_64 = MAX_VOICES * 2; // 128 bytes / cue (64-ch)

// Pattern store: 15-bit pattern numbers; 0x7FFF = "no pattern on this lane".
export const NUM_PATTERNS = 0x7fff;
export const PATTERN_EMPTY = 0x7fff;

// ── Cell layouts (file format version) ──
// Versions 1-2 carry an 8-byte pattern cell; version 3 — the surround format —
// carries 16, which is what buys the 8-bit volume column, the spherical panning
// column and a second effect. It is a whole-FILE property, so the engine holds
// one flag and every pattern in it is the same width.
export const ROWS_PER_PATTERN = 64;
export const CELL_BYTES = 8;
export const CELL_BYTES_WIDE = 16;
export const PATTERN_BYTES = ROWS_PER_PATTERN * CELL_BYTES;          // 512
export const PATTERN_BYTES_WIDE = ROWS_PER_PATTERN * CELL_BYTES_WIDE; // 1024

/** Volume ceiling per cell format: 6-bit columns, or v3's 8-bit ones. */
export const VOLUME_MAX = 0x3f;
export const VOLUME_MAX_WIDE = 0xff;
/** What a 6-bit-derived delta (a nibble slide, a tremolo depth) is worth. */
export const VOLUME_STEP_WIDE = 4;

// Interpolation modes (TAUD_NOTE_EFFECTS.md §1, bits 2-4 of global behaviour flags).
export const INTERP_DEFAULT = 0;
export const INTERP_NONE = 1;
export const INTERP_A500 = 2;
export const INTERP_A1200 = 3;
export const INTERP_SNES = 4;
export const INTERP_NES_DPCM = 5;

// Note-word sentinels (terranmon.txt:3040-3049).
export const NOTE_NOP = 0x0000;
export const NOTE_KEY_OFF = 0x0001;
export const NOTE_CUT = 0x0002;
export const NOTE_FADE = 0x0003;
export const NOTE_FAST_FADE = 0x0004;
export const NOTE_INT_FIRST = 0x0010; // Int0..IntF interrupt notes
export const NOTE_INT_LAST = 0x001f;
export const NUM_INTERRUPTS = 16;

// Monitor modes (a device setting on the playhead, not a song property): the
// fold onto the stereo pan law, the default, or the binaural head — the
// surround song decoded to two ears through the SADIE HRIR set
// (core/engine/c/src/binaural.c; engine spec "Binaural monitoring").
export const MONITOR_FOLD = 0;
export const MONITOR_BINAURAL = 1;
