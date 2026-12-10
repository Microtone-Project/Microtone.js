// One long loop for a window a minified archive cuts (TAUD_SOUND_ARCHIVE.md
// §10, "Minifying an archive"; chosen by ear against the alternatives on
// 2026-12-10). The window is stored as
//
//   [the onset, untouched][a crossfade bridge, or none][ONE long loop]
//
// - The ONSET is the recording's own first part, as long as the budget
//   allows, never levelled.
// - The LOOP is the author's where the window has one at least LOOP_MIN_AUTHOR
//   long and it fits beside an onset; otherwise one of our own, about half a
//   second, chosen on a grid for a strong match where its crossfade joins its
//   end to the frames before its start, for being EARLY (a late stretch of a
//   decaying sound is quiet, and raising it to be heard early raises its noise
//   with it), for decaying little inside itself, and for being long. Its last
//   half fades into the frames before its start, baked into the samples.
// - The BRIDGE, where the loop lies beyond what follows the onset, is one
//   crossfade from the onset's continuation into the frames that lead to the
//   loop; the onset's end is moved (by up to 20 ms) so the two sides line up
//   mid-fade.
// - Everything after the onset is levelled to the onset's last level; the
//   caller's VOLUME curve gives the recording's level back by the clock, and a
//   FILTER curve (a low-pass cutoff in absolute cents, never opening again)
//   gives the darkening a frozen loop would lose, fitted so the loop's
//   spectrum is the recording's at each time.
// - A sound that does not sustain (no loop of its own) plays its loop a
//   COUNTED number of times, as long as the recording lasted, then TAIL frames
//   that fade out: counted in passes, so it ends with the sample's own clock
//   at any pitch (an ILup loop list says so; an older player loops forever,
//   and the volume curve ends the note at twice the recording's length).
//
// Computed in floating point from the samples at their own depth and rounded
// to 8 bits once, at the end. Pure: no I/O, no engine.

export const LOOP_MIN_AUTHOR = 0.15;      // seconds: an author loop shorter than this is no loop
const ONSET_MIN = 0.35;                   // seconds
const LOOP_TARGET = 0.5;                  // seconds: a loop of our own, at most
const BRIDGE = 0.25;                      // seconds
const GRID = 0.04;                        // seconds between candidate places
const CUT_OPEN = 14400;                   // cents: the filter's base, open (≈ 33 kHz, past every rate's limit)
const CUT_MIN = 9000;                     // cents: the lowest cutoff the fit may choose (≈ 1.5 kHz)
const CURVE_POINTS = 20;
const TAIL = 2048;                        // frames: an unlooped sound's last, faded out after the counted loop

/** Smoothed RMS level of the channels `xs` (±1; their mean power): a function of frame. */
function levelOf(xs, rate) {
  const N = xs[0].length;
  const hop = Math.max(1, Math.round(rate * 0.01)), win = 2 * Math.round(rate * 0.025);
  const n = Math.max(1, Math.ceil(N / hop));
  const e = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k * hop - win / 2), b = Math.min(N, k * hop + win / 2);
    let s = 0;
    for (const x of xs) for (let i = a; i < b; i++) s += x[i] * x[i];
    e[k] = Math.log(Math.sqrt(s / xs.length / Math.max(1, b - a)) + 1e-6);
  }
  const sm = new Float64Array(n), r = 7;          // smoothed over ~150 ms, in the log domain
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, k - r); j <= Math.min(n - 1, k + r); j++) { s += e[j]; c++; }
    sm[k] = s / c;
  }
  return (f) => {
    const p = f / hop, k = Math.max(0, Math.min(n - 1, Math.floor(p))), k1 = Math.min(n - 1, k + 1), t = Math.max(0, Math.min(1, p - k));
    return Math.exp(sm[k] * (1 - t) + sm[k1] * t);
  };
}

/** A signal (already levelled: a level the same for every frame cancels in a
 *  normalised correlation) with running sums of its squares, every frame and
 *  every other one, so a correlation costs one product a frame. */
function levelled(x) {
  const q1 = new Float64Array(x.length + 1), q2 = new Float64Array(x.length + 2);
  for (let i = 0; i < x.length; i++) { q1[i + 1] = q1[i] + x[i] * x[i]; q2[i + 2] = q2[i] + x[i] * x[i]; }
  return { x, q1, q2 };
}
/** Σ x[a + k]² for k = 0, step, 2·step … < w (step 1 or 2). */
const energy = (s, a, w, step) => (step === 1 ? s.q1[a + w] - s.q1[a] : s.q2[a + 2 * Math.ceil(w / 2)] - s.q2[a]);

/** Normalised correlation of x[a…a+w) and x[b…b+w), every `step`-th frame,
 *  over every channel of `ss` (levelled()s) at once: the channels' products
 *  and energies summed, never a mix, in which a stereo pair's highs cancel. */
function corr(ss, a, b, w, step = 1) {
  let sab = 0, saa = 0, sbb = 0;
  for (const s of ss) {
    const x = s.x;
    for (let k = 0; k < w; k += step) sab += x[a + k] * x[b + k];
    saa += energy(s, a, w, step); sbb += energy(s, b, w, step);
  }
  return sab / Math.sqrt(saa * sbb + 1e-30);
}

/** The best loop length at `t` in [lo, hi] with a crossfade of X: what follows
 *  t + L − X looks like what follows t − X. Of the lengths that repeat nearly
 *  as well as the best, the longest (a longer loop freezes the sound less). */
function bestLength(x, t, lo, hi, X) {
  const coarse = 8, scored = [];
  for (let L = lo; L <= hi; L += coarse) scored.push([L, corr(x, t - X, t + L - X, X, 2)]);
  const top = Math.max(...scored.map(([, c]) => c));
  const near = scored.filter(([, c]) => c >= top - 0.01).pop()[0];
  let best = near, bv = -2;
  for (let L = Math.max(lo, near - coarse); L <= Math.min(hi, near + coarse); L++) {
    const c = corr(x, t - X, t + L - X, X);
    if (c > bv) { bv = c; best = L; }
  }
  return [best, bv];
}

/** Power spectrum of a real frame (length a power of two). */
function power(re) {
  const n = re.length, im = new Float64Array(n), r = Float64Array.from(re);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = r[i]; r[i] = r[j]; r[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = r[i + k], ai = im[i + k], br = r[i + k + len / 2], bi = im[i + k + len / 2];
        const tr = br * cr - bi * ci, ti = br * ci + bi * cr;
        r[i + k] = ar + tr; im[i + k] = ai + ti; r[i + k + len / 2] = ar - tr; im[i + k + len / 2] = ai - ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const out = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) out[k] = r[k] * r[k] + im[k] * im[k];
  return out;
}

/** Sixth-octave band powers of frames of the channels `xs` (summed) every `hop` → { frames, centres }. */
function bands(xs, rate, hop, FR = 4096) {
  const win = new Float64Array(FR);
  for (let k = 0; k < FR; k++) win[k] = 0.5 - 0.5 * Math.cos(2 * Math.PI * k / FR);
  const edges = [], centres = [];
  for (let f = 40; f < Math.min(12000, rate / 2); f *= 2 ** (1 / 6)) { edges.push(Math.round(f * FR / rate)); centres.push(f * 2 ** (1 / 12)); }
  const nb = edges.length - 1, frames = [], buf = new Float64Array(FR);
  for (let s = 0; s + FR <= xs[0].length; s += hop) {
    const b = new Float64Array(nb);
    for (const x of xs) {
      for (let k = 0; k < FR; k++) buf[k] = x[s + k] * win[k];
      const p = power(buf);
      for (let i = 0; i < nb; i++) for (let k = edges[i]; k < edges[i + 1]; k++) b[i] += p[k];
    }
    frames.push(b);
  }
  return { frames, centres: centres.slice(0, nb), FR, hop };
}

/** The engine's SoundFont low-pass (a 2-pole Butterworth) as a power response
 *  at f Hz, its cutoff in absolute cents — at 48 kHz, the engine's rate. */
export function lowpassPower(f, cents) {
  const fc = Math.min(8.176 * 2 ** (cents / 1200), 0.45 * 48000);
  return 1 / (1 + (f / fc) ** 4);
}

/**
 * The window `chans` (one or two Float32Array channels, ±1, at `rate`) as at
 * most `limit` frames with one long loop.
 * @param opts.authorLoop [ls, le] the window's own loop (forward or ping-pong), or null
 * @param opts.filter  fit the filter curve (default true)
 * @returns null where no loop fits, else { chans: [Uint8Array…] (8-bit, offset
 *          binary), loopStart, loopEnd, count (the loop's jumps, 1…255; null:
 *          it sustains, forever), onset, bridge, loopAt, author: bool,
 *          held: bool (the recording sustains: the curves hold their last value),
 *          volume: [[seconds, level]…] (level 1 = the onset's; from 0),
 *          cutoff: [[seconds, cents]…] | null, report: string }
 */
export function longLoop(chans, rate, { authorLoop = null, limit = 65535, filter = true } = {}) {
  const N = chans[0].length;
  const lvl = levelOf(chans, rate);
  const gl = new Float64Array(N);
  for (let f = 0; f < N; f++) gl[f] = 1 / lvl(f);
  const xl = chans.map((x) => levelled(Float64Array.from(x, (v, f) => v * gl[f])));   // what every correlation reads
  const held = !!authorLoop;
  const TOTAL = limit - 8 - (held ? 0 : TAIL);
  const authorLen = authorLoop ? authorLoop[1] - authorLoop[0] : 0;
  const HMIN = Math.round(ONSET_MIN * rate);
  const author = held && authorLen >= Math.round(LOOP_MIN_AUTHOR * rate) && authorLen + HMIN + 4096 <= TOTAL && authorLoop[0] >= HMIN + 4096;
  const region = held && !author && authorLen >= Math.round(0.6 * rate);   // a held sound with a long loop: search inside it
  const Lt = Math.min(Math.round(LOOP_TARGET * rate), Math.round(0.45 * TOTAL));
  const BtDef = Math.round(BRIDGE * rate);
  if (N <= limit || Lt < 256) return null;

  let peak = 0;
  for (let f = 0; f < N; f += 256) peak = Math.max(peak, lvl(f));
  let h45 = N - 4096;
  for (let f = Math.round(0.5 * rate); f < N - 4096; f += 256) if (lvl(f) < peak * 10 ** (-45 / 20)) { h45 = f; break; }

  // where the onset ends, for a loop at T0 of length L: running into it, or bridged
  const layout = (T0, L) => {
    if (T0 + L <= TOTAL && T0 >= HMIN) return { H: T0, Bt: 0 };
    const H = Math.min(TOTAL - L - BtDef, T0 - BtDef - Math.round(0.1 * rate));
    return H < HMIN ? null : { H, Bt: BtDef };
  };

  let T0, L, rho = null, X = 0, lay;
  if (author) {
    [T0, L] = [authorLoop[0], authorLen];
    lay = layout(T0, L);
  } else {
    const Xr = Lt >> 1;
    let lo, hi;
    if (region) { lo = authorLoop[0] + Xr; hi = Math.min(authorLoop[1], N) - Lt - 16; }
    else { lo = Math.max(Math.round(0.45 * rate), HMIN, Xr + 1024); hi = Math.min(held ? authorLoop[0] : h45, Math.round(4 * rate), N - Lt - TAIL - 4096); }
    let best = null;
    for (let t = lo; t <= hi; t += Math.max(512, Math.round(GRID * rate))) {
      const [Lc, c] = bestLength(xl, t, Math.round(0.6 * Lt), Lt, Lt >> 1);
      const la = layout(t, Lc);
      if (!la) continue;
      const raised = 20 * Math.log10(lvl(la.H + la.Bt) / lvl(t));       // how far a quiet stretch is raised
      const fall = 20 * Math.log10(lvl(t) / lvl(t + Lc));                // how much is levelled inside it
      const score = (1 - c) + Math.max(0, raised) / 20 + Math.max(0, fall) / 10 + (Lt - Lc) / Lt * 0.3;
      if (!best || score < best.score) best = { t, L: Lc, c, la, score };
    }
    if (!best) return null;
    ({ t: T0, L, c: rho, la: lay } = best);
    X = L >> 1;
  }
  if (!lay) return null;
  let { H, Bt } = lay;
  if (Bt) {
    const w = Math.min(Bt, 4096);
    let bestH = H, bc = -2;
    for (let d = -Math.round(rate / 50); d <= 0; d++) {
      const c = corr(xl, H + d + (Bt >> 1) - (w >> 1), T0 - (Bt >> 1) - (w >> 1), w, 2);
      if (c > bc) { bc = c; bestH = H + d; }
    }
    H = bestH;
  }

  // gains: the onset as it is; after it levelled to the onset's last level (a held loop keeps its own swell)
  const eH = lvl(H);
  const g = (f) => Math.min(100, eH / lvl(f));
  const loopGain = author || region ? g(T0) : null;
  const gainAt = (f) => (f < H ? 1 : loopGain !== null && f >= T0 - X ? loopGain : g(f));
  const w = Math.min(Math.max(Bt, 1), 4096);
  const cB = Bt ? corr(xl, H + (Bt >> 1) - (w >> 1), T0 - (Bt >> 1) - (w >> 1), w, 2) : 1;
  const power = rho !== null && rho < 0.5;
  const fade = (u, eq) => (eq ? [Math.cos(u * Math.PI / 2), Math.sin(u * Math.PI / 2)] : [1 - u, u]);
  const frames = H + Bt + L;
  // passes of the loop, for a sound that ends: as long as the recording, tail and all
  const count = held ? null : Math.max(1, Math.min(255, Math.round((N - TAIL - frames) / L)));
  const total = frames + (held ? 0 : TAIL);
  let clipped = 0;
  const out = chans.map((y) => {
    const body = new Float64Array(frames);
    for (let k = 0; k < H; k++) body[k] = y[k];
    for (let k = 0; k < Bt; k++) {
      const [a, b] = fade((k + 0.5) / Bt, cB < 0.5);
      body[H + k] = a * y[H + k] * gainAt(H + k) + b * y[T0 - Bt + k] * gainAt(T0 - Bt + k);
    }
    for (let k = 0; k < L; k++) {
      let v = y[T0 + k] * gainAt(T0 + k);
      if (!author && k >= L - X) {     // the loop's last half fades into the frames before its start
        const [a, b] = fade((k - (L - X) + 0.5) / X, power);
        v = a * v + b * y[T0 + k - L] * gainAt(T0 + k - L);
      }
      body[H + Bt + k] = v;
    }
    const b8 = new Uint8Array(total);
    // what follows the last pass is what follows the loop's end: its start again (the crossfade ends there)
    const tail = (k) => body[H + Bt + k] * (1 - (k + 0.5) / TAIL);
    for (let k = 0; k < total; k++) {
      // as a 16-bit sample's top byte reads (tsar.js spanFrames): the onset as the import would have it
      const v = Math.floor((k < frames ? body[k] : tail(k - frames)) * 128) + 128;
      if (v < 0 || v > 255) clipped++;
      b8[k] = Math.max(0, Math.min(255, v));
    }
    return b8;
  });

  // the curves: the recording's level from the onset's end, by the clock
  const tEnd = held ? Math.max(authorLoop[0], H + Bt + rate) : N;
  const times = [];
  for (let k = 1; k <= CURVE_POINTS; k++) times.push(Math.round(H * (tEnd / H) ** (k / CURVE_POINTS)));
  const level = times.map((f) => lvl(Math.min(f, N - 1)) / eH);
  let cutoff = null;
  if (filter) {
    const reach = H + Bt;
    const { frames: bf, centres, FR, hop } = bands(chans, rate, 1024);
    const fr = (f) => Math.max(0, Math.min(bf.length - 1, Math.round((f - FR / 2) / hop)));
    const nb = centres.length;
    const avg = (a, b) => {
      const m = new Float64Array(nb);
      let n = 0;
      for (let k = fr(a); k <= fr(b); k++) { for (let j = 0; j < nb; j++) m[j] += bf[k][j]; n++; }
      for (let j = 0; j < nb; j++) m[j] /= n;
      return m;
    };
    const loopSp = avg(T0, T0 + L);
    const db = (v) => 10 * Math.log10(v + 1e-20);
    const fit = (orig) => {
      const od = [...orig].map(db), top = Math.max(...od);
      // the level matched on the strongest bands; the cutoff fitted on what lies above 500 Hz
      let so = 0, sn = 0;
      for (let j = 0; j < nb; j++) if (od[j] > top - 12) { so += db(loopSp[j]) - od[j]; sn++; }
      const off = so / sn;
      let best = CUT_OPEN, be = Infinity;
      for (let cents = CUT_MIN; cents <= CUT_OPEN; cents += 25) {
        let e = 0;
        for (let j = 0; j < nb; j++) {
          if (centres[j] < 500 || od[j] < top - 45) continue;
          e += (db(loopSp[j] * lowpassPower(centres[j], cents)) - od[j] - off) ** 2;
        }
        if (e < be - 1e-9) { be = e; best = cents; }
      }
      return best;
    };
    const span = Math.round(0.05 * rate);
    const cut = times.map((f) => (f < reach ? CUT_OPEN : fit(avg(Math.max(0, f - span), Math.min(N - FR, f + span)))));
    for (let k = 1; k < cut.length; k++) cut[k] = Math.min(cut[k], cut[k - 1]);      // a decay only darkens
    // the level the filter takes from the loop, given back
    for (let k = 0; k < times.length; k++) {
      let a = 0, b = 0;
      for (let j = 0; j < nb; j++) { a += loopSp[j]; b += loopSp[j] * lowpassPower(centres[j], cut[k]); }
      level[k] *= Math.sqrt(a / b);
    }
    if (cut.some((c) => c < CUT_OPEN)) cutoff = [[0, CUT_OPEN], [H / rate, CUT_OPEN], ...times.map((f, k) => [f / rate, cut[k]])];
  }
  const volume = [[0, 1], [H / rate, 1], ...times.map((f, k) => [f / rate, level[k]])];
  if (!held) volume.push([2 * N / rate, level[level.length - 1]], [2 * N / rate + 0.01, 0]);   // for a player that loops forever

  const s = (f) => (f / rate).toFixed(2);
  return {
    chans: out, loopStart: H + Bt, loopEnd: frames, count, onset: H, bridge: Bt, loopAt: T0, author, held, volume, cutoff,
    report: `onset ${s(H)} s${Bt ? `, bridge ${s(Bt)} s` : ""}, ${author ? "the author's loop" : "a loop"} of ${s(L)} s from ${s(T0)} s` +
      `${rho !== null ? ` (match ${rho.toFixed(2)})` : ""}${count ? `, ${count + 1} passes` : ""}${cutoff ? `, filter to ${Math.round(8.176 * 2 ** (cutoff[cutoff.length - 1][1] / 1200))} Hz` : ""}${clipped ? `, ${clipped} clipped` : ""}`,
  };
}
