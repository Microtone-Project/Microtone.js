// Plain tones at exact frequencies (item 513) — Web Audio, not the tracker
// engine: the calculator compares a just interval with a tempered one a
// thousandth of a cent away, needs no project, and must not disturb a song that
// is playing.
//
// The tone is a harmonic one, twelve partials falling off, unless a wave is
// asked for: pure sines hardly beat, and beats are how a mistuned chord is told
// from a tuned one. A triangle has the odd harmonics alone. All three peak
// alike, which keeps them within some 4 dB of each other to the ear (A-weighted,
// from C4 up).
//
// As samplepreview.js does, it borrows the AudioSystem's context where there is
// one and makes its own on the first play otherwise, which is always inside a
// click.

const PARTIALS = 12;
/** What a note can be played with. */
export const TONES = ["tone", "sine", "triangle"];
const ATTACK = 0.012, RELEASE = 0.15;

export class TonePreview {
  /** @param getSharedContext () => AudioContext | null | undefined */
  constructor(getSharedContext = () => null) {
    this.getSharedContext = getSharedContext;
    this.ctx = null;
    this.waves = new WeakMap(); // context → the tone
    this.live = null;           // {gain, oscillators, timer}
    this.onEnd = null;
  }

  get active() { return this.live !== null; }

  context() {
    const shared = this.getSharedContext();
    if (shared) return shared;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    return this.ctx;
  }

  _wave(ctx) {
    if (!this.waves.has(ctx)) {
      const sine = new Float32Array(PARTIALS + 1), cosine = new Float32Array(PARTIALS + 1);
      for (let h = 1; h <= PARTIALS; h++) sine[h] = h ** -1.3;
      this.waves.set(ctx, ctx.createPeriodicWave(cosine, sine));
    }
    return this.waves.get(ctx);
  }

  /** Sound notes `[{hz, at, length}]`, seconds from now, with one of TONES.
   *  False without audio. */
  play(notes, tone = "tone") {
    this.stop();
    const ctx = this.context();
    if (!ctx || notes.length === 0) return false;
    if (ctx.state === "suspended") ctx.resume();
    const together = Math.max(...notes.map((n) => notes.filter((m) => m.at < n.at + n.length && n.at < m.at + m.length).length));
    const out = ctx.createGain(), t0 = ctx.currentTime + 0.03;
    out.gain.value = 0.3 / Math.sqrt(together);
    out.connect(ctx.destination);
    let end = 0;
    const oscillators = [];
    for (const { hz, at, length } of notes) {
      if (!(hz > 8) || hz > ctx.sampleRate / 2) continue;
      const osc = ctx.createOscillator(), env = ctx.createGain();
      if (tone === "tone") osc.setPeriodicWave(this._wave(ctx)); else osc.type = tone;
      osc.frequency.value = hz;
      env.gain.setValueAtTime(0, t0 + at);
      env.gain.linearRampToValueAtTime(1, t0 + at + ATTACK);
      env.gain.setTargetAtTime(0.35, t0 + at + ATTACK, 0.8);
      env.gain.setTargetAtTime(0, t0 + at + length, RELEASE / 4);
      osc.connect(env).connect(out);
      osc.start(t0 + at);
      osc.stop(t0 + at + length + RELEASE);
      oscillators.push(osc);
      end = Math.max(end, at + length + RELEASE);
    }
    this.live = { ctx, out, oscillators, timer: setTimeout(() => this.stop(), (end + 0.05) * 1000) };
    return true;
  }

  stop() {
    const live = this.live;
    if (!live) return;
    this.live = null;
    clearTimeout(live.timer);
    const now = live.ctx.currentTime;
    live.out.gain.setTargetAtTime(0, now, 0.01); // no click
    for (const osc of live.oscillators) { try { osc.stop(now + 0.08); } catch { /* ended */ } }
    setTimeout(() => live.out.disconnect(), 150);
    this.onEnd?.();
  }
}
