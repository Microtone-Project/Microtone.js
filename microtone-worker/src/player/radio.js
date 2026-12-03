// The radio (items 373, 405): when a song is over, the next one — and "over"
// for a tracker song is a decision, because most of them never end: their
// last cue jumps back and they play forever.
//
// RadioWatch decides it from what a playhead passes through. A jump BACK
// across a stretch of the song it has already played (at least `minSpan`
// cues, or back to the song's first cue) is the loop, and every time the
// song comes round the watch looks at the clock (`minSeconds`, T = 170 s):
//
//   - under T, the song plays its loop again ("loop");
//   - at or past T, it plays its loop for `mixBars` (4) bars, faded out
//     linearly over them ("out"), and the bar line that ends them is the SEAM
//     where the next song begins, at full volume.
//
// Bars are counted as they are played (a bar is `rowsPerBar` rows, sMet's
// secondary beat, and a new cue starts a new one), so the fade begins on the
// loop's own jump and the seam is the 4th bar line after it. The host does
// the fade and the halt (taudplay `stopAtBarLine(rpb, {bars, fade})`), and
// the watch reads the halt as the seam.
//
// A song that FADES OUT by itself is over where it fades: if it has faded
// when it loops or stops, the watch says "fade", and the next song starts
// from its beginning at its own tempo, not matched to a silence. The fade is
// read off the song's written level (taudplay level.js — global volume × the
// loudest lane's note and lane volume, i.e. V/W, the volume column and D, M
// and N), as it was just BEFORE the loop or the stop: under FADE_RATIO of the
// loudest the song has been. Envelopes are not in that level, so a note
// decaying into a rest is not a fade; neither is the radio's own fade, which
// the host applies after the engine. A song that stops by itself without
// fading is an "end".
//
// The same watch drives the Microtone Player's radio and the Music Hub's
// catalogue walk (how long a song plays before the radio moves on), so the
// length the Hub lists is the length the player plays.
//
// The next song plays at its own tempo. The tempo match below (matchScale,
// glideSeconds: start at the outgoing song's tempo, folded by octaves, and
// glide to its own by taudplay `setTempoScale`) is kept, but the player's
// use of it is commented out for now (item 405). Pure: no DOM, no audio.

export const LOOP_MIN_SPAN = 4;
/** A looping song plays at least this long before the radio moves on: the
 *  first time it comes round after this, it fades out. */
export const RADIO_MIN_SECONDS = 170;
/** How many bars the radio's fade-out lasts, from the loop's jump. */
export const MIX_BARS = 4;
/** Faded: the written level just before the end is under this share of the
 *  loudest it has been (1/8, −18 dB). */
export const FADE_RATIO = 1 / 8;

export class RadioWatch {
  constructor({ minSpan = LOOP_MIN_SPAN, minSeconds = RADIO_MIN_SECONDS, mixBars = MIX_BARS, rowsPerBar = 16 } = {}) {
    this.minSpan = minSpan;
    this.minSeconds = minSeconds;
    this.mixBars = mixBars;
    this.rowsPerBar = rowsPerBar;
    this.reset();
  }

  /** Forget everything: a new song starts at `firstCue`. */
  reset(firstCue = 0, rowsPerBar = this.rowsPerBar) {
    this.firstCue = firstCue;
    this.rowsPerBar = Math.max(1, rowsPerBar | 0 || 16);
    this.visited = new Set();
    this.lastCue = -1;
    this.lastRow = 0;
    this.started = false;
    this.looped = false; // it has come round at least once
    this.loops = 0;      // how many times
    this.loopFrom = -1;
    this.loopTo = -1;
    this.seconds = 0;    // song time played since the start
    this.bar = 0;        // bars begun since the start, the first one is 0
    this.outro = 0;      // bar lines left until the seam, while fading out
    this.level = -1;     // the written level last seen while a lane sounded
    this.peak = 0;       // the loudest it has been
  }

  /** The radio's fade-out is on: the next song begins at its end. */
  get armed() { return this.outro > 0; }

  /** The song has faded out, by what it was last heard at. */
  get faded() {
    return this.peak > 0 && this.level >= 0 && this.level < this.peak * FADE_RATIO;
  }

  /**
   * Feed one observation of the playhead: where it is (`cue`, `row`),
   * whether it plays, the song time `dt` (seconds) since the previous
   * observation, and the written `level` now (−1 while no lane sounds).
   * Returns null while the song goes on; "loop" each time it comes round
   * before `minSeconds`; "out" when it comes round after them — the host
   * fades it out over the `mixBars` bars from here; "seam" at the bar line
   * that ends them, where the next song begins; "fade" when a song that has
   * faded out by itself loops or stops (the next one starts as written); and
   * "end" when it stopped by itself unfaded.
   *
   * A host that halts its engine at the seam's bar line (taudplay
   * `stopAtBarLine`) cuts exactly on it, and the halt is read as the seam.
   */
  observe({ cue, row = 0, playing, dt = 0, level = -1 }) {
    if (!playing) {
      if (!this.started) return null;
      return this.armed ? "seam" : this.faded ? "fade" : "end";
    }
    if (!this.started) {
      this.started = true;
      this.lastCue = cue;
      this.lastRow = row;
      this.visited.add(cue);
      this._hear(level);
      return null;
    }
    this.seconds += dt;
    const rpb = this.rowsPerBar;
    const crossed = cue !== this.lastCue || Math.floor(row / rpb) !== Math.floor(this.lastRow / rpb);
    if (crossed) {
      this.bar++;
      if (this.armed && --this.outro === 0) {
        this.lastCue = cue;
        this.lastRow = row;
        return "seam";
      }
    }
    let ev = null;
    if (cue !== this.lastCue && !this.armed) {
      const from = this.lastCue;
      if (cue < from && this.visited.has(cue) &&
          (from - cue + 1 >= this.minSpan || cue <= this.firstCue)) {
        this.looped = true;
        this.loops++;
        this.loopFrom = from;
        this.loopTo = cue;
        // Judged on the level BEFORE this observation: the jump has already
        // struck the song's first notes again.
        if (this.faded) ev = "fade";
        else if (this.seconds >= this.minSeconds) {
          ev = "out";
          this.outro = this.mixBars; // this jump begins the first of them
        } else ev = "loop";
      } else {
        this.visited.add(cue);
      }
    }
    this.lastCue = cue;
    this.lastRow = row;
    this._hear(level);
    return ev;
  }

  _hear(level) {
    if (!(level >= 0)) return; // nothing sounds: keep what was last heard
    this.level = level;
    if (level > this.peak) this.peak = level;
  }
}

/**
 * The tempo scale the INCOMING song starts at so that its rows land on the
 * outgoing song's: the ratio of the two tempos (BPM ÷ speed, the outgoing
 * one as it sounds — its own scale included), folded by octaves into
 * [1/√2, √2), then held to the engine's 0.25…4.
 */
export function matchScale(outTempo, inTempo) {
  if (!(outTempo > 0) || !(inTempo > 0)) return 1;
  let r = outTempo / inTempo;
  while (r >= Math.SQRT2) r /= 2;
  while (r < Math.SQRT1_2) r *= 2;
  return Math.min(4, Math.max(0.25, r));
}

/** Bars the incoming song glides over, back to its own tempo. */
export const GLIDE_BARS = 4;

/**
 * Seconds of the incoming song's own time that `GLIDE_BARS` bars last:
 * rows per bar (sMet's secondary beat, 16 by default) × the row's length,
 * `speed` ticks of 2.5 ÷ BPM seconds. Held to 4…20 s so neither a frantic
 * song nor a dirge makes the glide a lurch or a crawl.
 */
export function glideSeconds(bpm, speed, rowsPerBar = 16) {
  if (!(bpm > 0) || !(speed > 0)) return 8;
  const s = GLIDE_BARS * (rowsPerBar || 16) * speed * 2.5 / bpm;
  return Math.min(20, Math.max(4, s));
}

/**
 * Pick the next song from `pool` (anything with an `id`), at random, never
 * the one playing unless it is all there is, and not one of the `recent` ids
 * while any other is left. `rand` is a function returning [0, 1).
 */
export function pickNext(pool, currentId, recent = [], rand = Math.random) {
  if (!pool.length) return null;
  let choices = pool.filter((s) => s.id !== currentId && !recent.includes(s.id));
  if (!choices.length) choices = pool.filter((s) => s.id !== currentId);
  if (!choices.length) choices = pool;
  return choices[Math.floor(rand() * choices.length) % choices.length];
}
