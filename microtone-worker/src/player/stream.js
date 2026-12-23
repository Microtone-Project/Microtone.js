// A song played from an audio file made beforehand (item 447), with the
// read-outs of a TaudPlayer (cue, row, tempo, each lane's level and pan), so
// the Microtone Player's visualisers draw it exactly as they draw the engine.
//
// Two things here are the point of it:
//
// THE PICTURE FOLLOWS THE SOUND, NEVER A COUNT OF ITS OWN. Every frame asks
// the <audio> element where it is and looks that moment up in the song's
// timeline (timeline.js). Nothing is added up from frame to frame, so there is
// nothing a dropout, a skipped frame or a phone's lock screen can put out of
// step: while the download stalls the picture stands still with it, and the
// first frame after an unlock shows the row being heard. (Between two readings
// of a coarse clock the time is carried on by at most CARRY_MS: Firefox's
// moves in steps of 43 ms, and rows would stutter on it.)
//
// THE SONG COMES BACK. A download that breaks, stalls or never starts is
// taken up again where the sound stopped, for as long as the listener wants
// the song playing: at once when the network says it is back or the page is
// looked at again, and at growing intervals otherwise.
//
// No imports, so the Hub's page can start a song's sound (beginStream) before
// the player's own modules have arrived.

/** The most the clock is carried past the last reading. */
export const CARRY_MS = 60;
/** The clock has stood this long: the lanes are shown silent. */
export const STILL_MS = 350;
/** …and this long, with nothing arriving either: the download is taken up anew. */
export const STALL_MS = 8000;
/** Waits between attempts, ms; the last one repeats. */
const BACKOFF = [500, 1000, 2000, 4000, 8000, 15000];

/** Types a browser said it could play and could not, for the page's life. */
const refused = new Set();

/**
 * The sources worth trying, best first. Safari is offered AAC before Opus:
 * how well it plays Opus depends on its version and the container, and it has
 * always played AAC.
 */
export function rankSources(audio, sources, vendor = globalThis.navigator?.vendor ?? "") {
  const can = sources.filter((s) => !refused.has(s.type) && audio.canPlayType(s.type) !== "");
  if (!/apple/i.test(vendor)) return can;
  const opus = (s) => /opus/i.test(s.type);
  return [...can.filter((s) => !opus(s)), ...can.filter(opus)];
}

/** Which of a stream's renders to play: a surround song has one for headphones. */
export const variantOf = (stream, binaural) => (binaural && stream.binaural?.length ? stream.binaural : stream.sources);

/**
 * Put a song on `audio` and start it. Called inside the listener's own tap
 * where it can be: a phone lets a page make its first sound only there.
 * Returns play()'s promise, or null when nothing in the stream can play here.
 */
export function beginStream(audio, stream, id, { binaural = true } = {}) {
  const [source] = rankSources(audio, variantOf(stream, binaural));
  if (!source) return null;
  audio.dataset.song = id;
  audio.src = source.src;
  return audio.play();
}

/** A clock read once a frame that may only change every few frames. */
export class SteadyClock {
  constructor() { this.reset(); }
  reset() { this.read = NaN; this.since = 0; this.out = 0; }
  /** `seconds` as the element says now, `now` in ms: `{t, still}` — the time
   *  to show, and how long (ms) the reading has not moved. */
  at(seconds, now) {
    if (seconds !== this.read) {
      const jumped = Math.abs(seconds - this.out) * 1000 > CARRY_MS * 2;
      this.read = seconds;
      this.since = now;
      // A fresh reading a hair behind what was carried on is not a step back.
      this.out = jumped ? seconds : Math.max(seconds, this.out);
      return { t: this.out, still: 0 };
    }
    const still = now - this.since;
    return { t: Math.max(this.out, seconds + Math.min(Math.max(0, still), CARRY_MS) / 1000), still };
  }
}

/** Is the file there? "ok", "gone" (the server says no) or "offline" — which
 *  a network that merely says nothing is too, after a while. */
async function probeUrl(src) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), STALL_MS);
  try {
    const r = await fetch(src, { method: "HEAD", cache: "no-store", signal: stop.signal });
    return r.ok ? "ok" : r.status === 404 || r.status === 410 || r.status === 403 ? "gone" : "offline";
  } catch { return "offline"; } finally { clearTimeout(timer); }
}

export class StreamDeck {
  /** `audio` an HTMLAudioElement. The rest is for the tests: a clock, timers
   *  and a prober of their own. */
  constructor(audio, { now = () => performance.now(), probe = probeUrl, later = (fn, ms) => setTimeout(fn, ms), cancel = (h) => clearTimeout(h) } = {}) {
    this.audio = audio;
    this._now = now;
    this._probe = probe;
    this._later = later;
    this._cancel = cancel;
    /** The song's first sound; the song's end; nothing here can play it (the
     *  host has the engine); playing, stopped or waiting changed. */
    this.onStarted = null;
    this.onEnded = null;
    this.onFailed = null;
    this.onChange = null;

    this.clock = new SteadyClock();
    this._loads = 0;          // which load a late answer is about
    this._clear();
    audio.addEventListener("error", () => this._error());
    audio.addEventListener("ended", () => {
      // Firefox calls a download that was cut off the end of the file.
      if (this._mine && this.wanted && this.timeline && audio.currentTime < this.timeline.seconds - 2) this._again(audio.currentTime);
      else this._end();
    });
    audio.addEventListener("loadedmetadata", () => this._arrive());
    audio.addEventListener("seeked", () => { if (this.audio.readyState >= 1) this.holdAt = null; });
    audio.addEventListener("timeupdate", () => this.check());
    audio.addEventListener("play", () => { if (this._mine && !this.wanted) { this.wanted = true; this.onChange?.(); } });
    audio.addEventListener("pause", () => {
      // Paused by somebody else: a phone call, the lock screen, headphones
      // pulled out. The place is kept, and Play goes on from it. (The end of
      // the song and a new source pause the element too.)
      if (!this._mine || !audio.paused || audio.ended || audio.error || this.retry !== null || this._playOnArrival) return;
      this.wanted = false;
      this.onChange?.();
    });
  }

  _clear() {
    this.active = false;      // this deck has the song
    this.id = null;
    this.stream = null;
    this.timeline = null;     // until the view file is here, sound only
    this.sources = [];
    this.source = null;
    this.wanted = false;      // the listener wants it playing
    this.started = false;
    this.holdAt = null;       // where a reload is to go on from
    this._playOnArrival = false;
    this.tries = 0;
    if (this.retry != null) this._cancel(this.retry);
    this.retry = null;
    this.decodeRetried = false;
    this.blob = null;
    this.stalled = 0;         // ms seen without the clock or the download moving
    this._seen = { at: this._now(), time: -1, end: -1 };
    this.where = { cue: 0, row: 0, bpm: 0, speed: 0, prevCue: -1, sample: 0 };
    this.sounding = false;
    this.waiting = false;     // wanted, and the sound has not come for a while
    this.clock.reset();
  }

  /**
   * Take a song: `stream` is `{sources: [{src, type}], binaural?}`, `blob` its
   * file when it was fetched ahead. A song the element is already playing
   * (the Hub's page started it) is taken over as it runs.
   * Returns false when nothing in it can play here.
   */
  open(id, stream, { play = false, binaural = true, blob = null } = {}) {
    const audio = this.audio;
    const taken = audio.dataset.song === id && !audio.error && !audio.ended && audio.src !== "";
    this._clear();
    this.active = true;
    this.id = id;
    this.stream = stream;
    this.variant = !!binaural;
    this.sources = rankSources(audio, variantOf(stream, binaural));
    if (!this.sources.length) { this.active = false; return false; }
    const same = taken ? this.sources.find((s) => audio.src.endsWith(s.src)) : null;
    if (same) {
      this.source = same;
      this.wanted = !audio.paused;
      if (play && audio.paused) this.play();
    } else {
      this.source = this.sources[0];
      this.blob = blob?.type === this.source.type ? blob : null;
      this._load(0, play);
    }
    this.onChange?.();
    return true;
  }

  /** Leave the element silent and empty (the engine has the song). */
  close() {
    if (!this.active) return;
    this._clear();
    delete this.audio.dataset.song;
    this.audio.pause();
    this.audio.removeAttribute("src"); // or the rest would go on downloading
    this.audio.load();
  }

  /** The element still has this deck's song on it. (The Hub's page puts the
   *  next one there itself, a moment before it says so.) */
  get _mine() { return this.active && this.audio.dataset.song === this.id; }

  _load(at, play) {
    if (this.retry !== null) { this._cancel(this.retry); this.retry = null; }
    const audio = this.audio;
    this.holdAt = at > 0 ? at : null;
    this.wanted = play;
    this.stalled = 0;
    this._loads++;
    this._playOnArrival = false;
    audio.dataset.song = this.id;
    audio.src = this.blob ? this.blob.url : this.source.src;
    if (!play) return;
    // From the top: play at once, inside whatever tap or event this is. From
    // further on: seek first, or the song's opening blurts out.
    if (this.holdAt === null) this._start(); else { this._playOnArrival = true; audio.load?.(); }
  }

  /** The new source knows its length: go to where the song was. */
  _arrive() {
    if (!this._mine) return;
    if (this.holdAt !== null) this.audio.currentTime = this.holdAt;
    if (this._playOnArrival) { this._playOnArrival = false; if (this.wanted) this._start(); }
  }

  _start() {
    const p = this.audio.play();
    p?.catch?.((e) => {
      // A tap is needed first: say so by being stopped. Anything else (a new
      // source, a broken download) has its own event.
      if (e?.name === "NotAllowedError") { this.wanted = false; this.onChange?.(); }
    });
  }

  // ── transport ──

  get playing() { return this.active && this.wanted; }

  /** Go on from where the song is; from the top when it had ended. */
  play() {
    if (!this.active) return;
    this.wanted = true;
    this.stalled = 0;
    if (this.audio.error || this.retry !== null) this._load(this.time, true);
    else { if (this.audio.ended) this.seek(0); this._start(); }
    this.onChange?.();
  }

  /** Stop, and back to the top. */
  stop() {
    if (!this.active) return;
    this.wanted = false;
    this.audio.pause();
    this.seek(0);
    this.onChange?.();
  }

  /** Seconds into the song: where a reload is headed, else where the sound is. */
  get time() { return this.holdAt ?? this.audio.currentTime; }

  seek(t) {
    if (!this.active) return;
    const to = Math.max(0, this.timeline ? Math.min(t, this.timeline.seconds - 0.05) : t);
    if (this.audio.readyState >= 1 && !this.audio.error) this.audio.currentTime = to;
    else this.holdAt = to;
    this.clock.reset();
  }

  /** The cue before (−1) or after (1) the one playing, as the song goes. */
  stepCue(by) { if (this.timeline) this.seek(this.timeline.cueTime(this.time, by)); }

  setVolume(gain) { this.audio.volume = Math.max(0, Math.min(1, gain)); }

  /** The headphone render of a surround song, or the plain one: the same song
   *  in the same time, so it goes on from where it is. */
  setBinaural(on) {
    if (!this.active || !!on === this.variant) return;
    this.variant = !!on;
    if (!this.stream.binaural?.length) return;
    const next = rankSources(this.audio, variantOf(this.stream, on));
    if (!next.length) return;
    const at = this.time, play = this.wanted;
    this.sources = next;
    this.source = next[0];
    this.blob = null;
    this._load(at, play);
  }

  // ── keeping it going ──

  async _error() {
    if (!this._mine || !this.audio.error) return;
    const at = this.time, code = this.audio.error.code, id = this.id, source = this.source, load = this._loads;
    if (this.blob) { this.blob = null; this._load(at, this.wanted); return; }
    // 2: the download broke. Anything else may also be a server out of reach
    // (browsers call a file they never got "not supported"): ask.
    const there = code === 2 ? "offline" : await this._probe(source.src);
    if (!this.active || this.id !== id || this._loads !== load) return;
    if (there === "offline") { this._again(at); return; }
    if (there === "ok" && code === 3 && !this.decodeRetried) {
      this.decodeRetried = true; // a damaged stretch of the download, perhaps
      this._load(at, this.wanted);
      return;
    }
    if (there === "ok") {
      refused.add(source.type);
      this.sources = this.sources.filter((s) => s !== source);
      if (this.sources.length) { this.source = this.sources[0]; this._load(at, this.wanted); return; }
    }
    this.active = false;
    this.onFailed?.({ id, time: at, play: this.wanted, reason: there === "gone" ? "gone" : "unsupported" });
  }

  /** Try again in a while, from `at`; wake() and the network cut the wait short. */
  _again(at) {
    this.holdAt = at;
    if (this.retry !== null) return;
    const ms = BACKOFF[Math.min(this.tries++, BACKOFF.length - 1)];
    this.retry = this._later(() => { this.retry = null; this._load(at, this.wanted); }, ms);
    this.onChange?.();
  }

  /** The page is looked at again, or the network is back. A download that is
   *  not coming most likely belongs to a connection that died meanwhile: it is
   *  replaced at once, or when it has had three more seconds. */
  wake() {
    if (!this.active) return;
    const held = this._mine && this.wanted && this.audio.readyState < 3;
    if (this.retry !== null || (this._mine && this.audio.error) || (held && this.stalled >= 2000)) { this._load(this.time, this.wanted); return; }
    if (held) this.stalled = STALL_MS - 3000;
    // Asleep, a browser may have paused the element and told nobody.
    if (this.wanted && this.audio.paused && !this.audio.ended && !this.audio.error && !this._playOnArrival) this._start();
    this.check();
  }

  /**
   * Once a second or so (a timer, and the element's own timeupdate, which goes
   * on behind a lock screen): has the song started, ended without saying so,
   * or stopped coming? Time asleep is not time stalled, so no single gap
   * between two checks counts for more than 1.5 s.
   */
  check() {
    if (!this._mine) return;
    const a = this.audio, now = this._now(), seen = this._seen;
    const dt = Math.min(1500, Math.max(0, now - seen.at));
    const time = a.currentTime;
    const end = a.buffered?.length ? a.buffered.end(a.buffered.length - 1) : 0;
    const moved = time !== seen.time, coming = end !== seen.end;
    this._seen = { at: now, time, end };
    if (!this.wanted) { this.stalled = 0; return; }
    if (moved && time > 0 && this.holdAt === null) {
      this.tries = 0;
      if (!this.started) { this.started = true; this.onStarted?.(this.id); }
    }
    if (moved || coming) { this.stalled = 0; return; }
    this.stalled += dt;
    if (this.timeline && this.holdAt === null && time >= this.timeline.seconds - 0.3 && this.stalled >= 1500) { this._end(); return; }
    if (this.stalled >= STALL_MS && this.retry === null && !a.error) {
      const at = this.time;
      this.stalled = 0;
      this._again(at);
    }
  }

  _end() {
    if (!this._mine || !this.wanted) return;
    this.wanted = false;
    this.onEnded?.(this.id);
  }

  /** Is the rest of the song already here (so the next one may be fetched)? */
  get complete() {
    const a = this.audio, b = a.buffered;
    if (this.blob) return true;
    return !!b?.length && Number.isFinite(a.duration) && b.end(b.length - 1) >= a.duration - 0.5;
  }

  // ── the read-outs, once a frame ──

  /** Read the clock: every getter below answers for this moment. */
  tick(now = this._now()) {
    const { t, still } = this.clock.at(this.time, now);
    const a = this.audio;
    this.sounding = this.active && this.wanted && !a.paused && !a.ended && !a.seeking && a.readyState >= 3 && still < STILL_MS;
    this.waiting = this.active && this.wanted && !this.sounding && still >= 1200;
    if (this.timeline) this.where = this.timeline.seek(t);
  }

  get cue() { return this.where.cue; }
  get row() { return this.where.row; }
  get bpm() { return this.where.bpm; }
  get speed() { return this.where.speed; }
  get prevCue() { return this.where.prevCue; }
  get tempoScale() { return 1; }
  getVoiceVolume(v) { return this.sounding && this.timeline ? this.timeline.levelAt(v, this.where.sample) : 0; }
  getVoicePan(v) { return this.timeline ? this.timeline.panAt(v, this.where.sample) : 0.5; }
}
