// Drawing helpers the Effect rack tab (item 217) and the Mastering tab share:
// the ground every spectrum sits on (frequency and dB rules), the per-column
// ballistics, the band-inked fill, and the hairline cursor that reads the AXES
// under the pointer — the frequency and level where it points, not the value
// the graph happens to draw there; then the dynamics' pictures, the threshold
// strips and the gain-reduction bars, and the input trims' level meters.
//
// The frequency axis is logarithmic, 20 Hz … 20 kHz, column x of `cols`.

import { SAMPLING_RATE } from "../../../core/engine/constants.js";
import { canvasMonoFont } from "../fonts.js";
import { localPoint } from "../zoom.js";
import { RAD_BANDS } from "../radiation.js";
import { t } from "../i18n.js";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const LOG_SPAN = Math.log(1000);

/** A horizontal meter's in-bar rules: every 6 dB, the multiples of 12 the
 *  firmer. */
const BAR_RULE_DB = 6;
const BAR_RULE_ALPHA_12 = 0.8;
const BAR_RULE_ALPHA_6 = 0.4;

/**
 * Rule a horizontal level or gain-reduction bar every 6 dB strictly inside
 * `lo` … `hi` dB, at the column `xOf(db)`, across rows y … y + h. Drawn over
 * the bar's fill and under its marks, in the page's own ground, so a rule
 * reads as a cut in the lit bar and in the empty trough alike, in every theme.
 */
export function drawBarRules(ctx, C, lo, hi, xOf, y, h) {
  const a0 = ctx.globalAlpha;
  ctx.fillStyle = C.bg;
  for (let db = Math.floor(lo / BAR_RULE_DB) * BAR_RULE_DB + BAR_RULE_DB; db < hi; db += BAR_RULE_DB) {
    ctx.globalAlpha = a0 * (db % (2 * BAR_RULE_DB) === 0 ? BAR_RULE_ALPHA_12 : BAR_RULE_ALPHA_6);
    ctx.fillRect(Math.round(xOf(db)), y, 1, h);
  }
  ctx.globalAlpha = a0;
}

/** The frequency at column x of `cols`. */
export const freqAt = (x, cols) => 20 * Math.exp((x / (cols - 1)) * LOG_SPAN);
/** …and the (fractional) column of frequency f. */
export const colOfFreq = (f, cols) => (Math.log(f / 20) / LOG_SPAN) * (cols - 1);

/** "120 Hz", "1.25 kHz", "12.5 kHz". */
export function fmtHz(f) {
  if (f < 1000) return `${Math.round(f)} Hz`;
  return `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`;
}
/** A signed dB figure with a real minus sign. */
export function fmtDb(db, digits = 1) {
  const s = Math.abs(db).toFixed(digits);
  return `${db < 0 && +s !== 0 ? "−" : db > 0 && +s !== 0 ? "+" : ""}${s}`;
}

/**
 * Step the columns `cols` toward the spectrum `bins` (dB per FFT bin of a
 * `frames`-long window): snap up by `attack`, fall at `fallDb` per call. A
 * column takes the LOUDEST bin under it, and one that owns no bin at the low
 * end inherits its neighbour's. `bins` null lets every column fall.
 */
export function stepColumns(cols, bins, frames, floorDb, attack, fallDb) {
  const n = cols.length;
  const binHz = SAMPLING_RATE / frames;
  const nBins = frames >> 1;
  let prev = floorDb;
  for (let x = 0; x < n; x++) {
    let tgt = floorDb;
    if (bins) {
      const f0 = freqAt(x - 0.5, n), f1 = freqAt(x + 0.5, n);
      const k0 = Math.max(1, Math.floor(f0 / binHz));
      const k1 = Math.min(nBins - 1, Math.ceil(f1 / binHz));
      if (k1 < k0) tgt = prev;
      else for (let k = k0; k <= k1; k++) if (bins[k] > tgt) tgt = bins[k];
      prev = tgt;
    }
    const cur = cols[x];
    cols[x] = tgt > cur ? cur + (tgt - cur) * attack : Math.max(tgt, cur - fallDb);
  }
}

/**
 * The ground of a spectrum plot: the trough, the frequency rules with their
 * labels along the foot, the level rules (`lo`…`hi` dB) labelled at the left,
 * and — when `curveDb` is given — the ± gain axis of a response curve, ticked
 * and labelled at the right with its 0 dB line across. `ground` overrides the
 * trough's ink (the Mastering tab's graph sits on the canvas ground).
 */
export function drawSpecGround(ctx, w, h, C, { lo, hi, curveDb = 0, ground = null }) {
  ctx.fillStyle = ground ?? C.meterBg;
  ctx.fillRect(0, 0, w, h);
  ctx.font = canvasMonoFont(9);
  ctx.fillStyle = C.border;
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    ctx.fillRect(Math.round(colOfFreq(f, w)), 0, 1, h);
  }
  // Level rules every 12 dB; labelled every 12 where there is room, else 24.
  const px12 = (12 / (hi - lo)) * h;
  const every = px12 >= 22 ? 12 : 24;
  ctx.textAlign = "left";
  for (let db = Math.ceil(lo / 12) * 12; db < hi; db += 12) {
    if (db <= lo) continue;
    const y = Math.round(h - ((db - lo) / (hi - lo)) * h);
    ctx.fillStyle = C.border;
    ctx.fillRect(0, y, w, 1);
    if (db % every === 0 && y > 12 && y < h - 12) {
      ctx.fillStyle = C.dim;
      ctx.fillText(fmtDb(db, 0), 2, y - 2);
    }
  }
  ctx.fillStyle = C.dim;
  for (const [f, s] of [[100, "100"], [1000, "1k"], [10000, "10k"]]) {
    ctx.fillText(s, Math.round(colOfFreq(f, w)) + 2, h - 3);
  }
  if (curveDb > 0) {
    const mid = Math.round(h / 2);
    ctx.fillStyle = C.border;
    ctx.fillRect(0, mid, w, 1);
    ctx.textAlign = "right";
    const half = h / 2 - 4;
    for (const db of [curveDb, curveDb / 2, 0, -curveDb / 2, -curveDb]) {
      const y = h / 2 - (db / curveDb) * half;
      ctx.fillStyle = C.dim;
      ctx.fillRect(w - 4, Math.round(y), 4, 1);
      if (db === curveDb || db === -curveDb) continue;
      ctx.fillText(fmtDb(db, 0), w - 6, y + (db === 0 ? -2 : 3));
    }
    ctx.textAlign = "left";
  }
}

/** The five bands' inks under the line of `cols` (dB → y by `yOf`). */
export function fillBands(ctx, cols, yOf, h, C, alpha = 0.55) {
  const n = cols.length;
  ctx.globalAlpha = alpha;
  let band = 0;
  let x = 0;
  while (x < n) {
    while (band < RAD_BANDS.length - 1 && freqAt(x, n) >= RAD_BANDS[band].hi) band++;
    let end = x;
    while (end + 1 < n && freqAt(end + 1, n) < RAD_BANDS[band].hi) end++;
    ctx.fillStyle = C[RAD_BANDS[band].ink];
    ctx.beginPath();
    ctx.moveTo(x, h);
    for (let i = x; i <= end; i++) ctx.lineTo(i, yOf(cols[i]));
    ctx.lineTo(end, h);
    ctx.closePath();
    ctx.fill();
    x = end + 1;
  }
  ctx.globalAlpha = 1;
}

/** A polyline through `cols` (dB → y by `yOf`). */
export function strokeColumns(ctx, cols, yOf, ink, width = 1) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i < cols.length; i++) {
    const y = yOf(cols[i]);
    if (i === 0) ctx.moveTo(i, y); else ctx.lineTo(i, y);
  }
  ctx.stroke();
}

/**
 * Follow the pointer over `canvas`: the returned object's `x`/`y` are CSS
 * pixels inside it, `on` whether it is there at all. `changed()` runs on every
 * move, entry and exit, so the owner can repaint a plot that is otherwise at
 * rest.
 */
export function trackCursor(canvas, changed) {
  const st = { on: false, x: 0, y: 0 };
  const at = (ev) => {
    // Layout pixels, the space the canvas paints in (the UI zoom divided out).
    const p = localPoint(canvas, ev);
    st.x = p.x;
    st.y = p.y;
    st.on = st.x >= 0 && st.y >= 0 && st.x <= canvas.clientWidth && st.y <= canvas.clientHeight;
    changed();
  };
  canvas.addEventListener("pointermove", at);
  canvas.addEventListener("pointerdown", at);
  canvas.addEventListener("pointerleave", () => { st.on = false; changed(); });
  return st;
}

/**
 * The hairline cursor: a cross through the pointer and a label reading the
 * axes there — the frequency, the level on the spectrum's `lo`…`hi` scale and,
 * with `curveDb`, the gain on the response curve's ± scale.
 */
export function drawCursor(ctx, w, h, C, cur, { lo, hi, curveDb = 0 }) {
  if (!cur?.on) return;
  const x = clamp(Math.round(cur.x), 0, w - 1);
  const y = clamp(Math.round(cur.y), 0, h - 1);
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = C.fg;
  ctx.fillRect(x, 0, 1, h);
  ctx.fillRect(0, y, w, 1);
  ctx.globalAlpha = 1;
  const parts = [fmtHz(freqAt(x, w)), `${fmtDb(lo + (1 - y / h) * (hi - lo))} dB`];
  if (curveDb > 0) {
    const g = ((h / 2 - y) / (h / 2 - 4)) * curveDb;
    parts.push(t("imix.cursorGain", { db: fmtDb(clamp(g, -curveDb, curveDb)) }));
  }
  const text = parts.join(" · ");
  ctx.font = canvasMonoFont(10);
  const tw = ctx.measureText(text).width + 8;
  const bx = x + 8 + tw <= w ? x + 8 : Math.max(0, x - 8 - tw);
  const by = y - 20 >= 0 ? y - 20 : Math.min(h - 16, y + 6);
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = C.panel;
  ctx.fillRect(bx, by, tw, 15);
  ctx.globalAlpha = 1;
  ctx.fillStyle = C.fg;
  ctx.textAlign = "left";
  ctx.fillText(text, bx + 4, by + 11);
}

// ── the input trims' meters ─────────────────────────────────────────────────

const LEVEL_MIN_DB = -60;
const LEVEL_MAX_DB = 6;
const TRIM_BAR_H = 7;
const TRIM_TOP = 14;
/** Two stages of two bars, under their scale. */
export const TRIM_METER_H = TRIM_TOP + 2 * (2 * TRIM_BAR_H + 1) + 6;

/**
 * An input trim's meter: the pair's level on both sides of it, L over R, on one
 * scale. A trim is a plain gain, so what leaves it is what reached it and the
 * gain, in step to the sample: `stages` is [[label, gain in dB]], `ms` the
 * pair's mean square and `peakDb` its held peak, both before the trim. What is
 * over full scale is in the error ink.
 */
export function drawTrimMeter(ctx, C, w, stages, ms, peakDb) {
  const x0 = 34, span = w - x0 - 62;
  const xOf = (db) => x0 + clamp((db - LEVEL_MIN_DB) / (LEVEL_MAX_DB - LEVEL_MIN_DB), 0, 1) * span;
  ctx.font = canvasMonoFont(9);
  ctx.fillStyle = C.dim;
  ctx.textAlign = "center";
  for (let db = LEVEL_MIN_DB; db <= 0; db += 12) {
    ctx.fillRect(Math.round(xOf(db)), TRIM_TOP - 3, 1, 3);
    ctx.fillText(fmtDb(db, 0), clamp(xOf(db), x0 + 8, x0 + span), TRIM_TOP - 4);
  }
  const zero = xOf(0);
  stages.forEach(([label, gain], s) => {
    const top = TRIM_TOP + s * (2 * TRIM_BAR_H + 5);
    ctx.textAlign = "left";
    ctx.font = canvasMonoFont(10);
    ctx.fillStyle = C.dim;
    ctx.fillText(label, 2, top + TRIM_BAR_H + 4);
    let held = -Infinity;
    for (let c = 0; c < 2; c++) {
      const y = top + c * (TRIM_BAR_H + 1);
      const rms = ms[c] > 0 ? 10 * Math.log10(ms[c]) + gain : -Infinity;
      const peak = peakDb[c] + gain;
      held = Math.max(held, peak);
      ctx.fillStyle = C.meterBg;
      ctx.fillRect(x0, y, span, TRIM_BAR_H);
      ctx.fillStyle = C.meter;
      ctx.fillRect(x0, y, Math.min(xOf(rms), zero) - x0, TRIM_BAR_H);
      if (rms > 0) { ctx.fillStyle = C.errFg; ctx.fillRect(zero, y, xOf(rms) - zero, TRIM_BAR_H); }
      drawBarRules(ctx, C, LEVEL_MIN_DB, LEVEL_MAX_DB, xOf, y, TRIM_BAR_H);
      if (peak > LEVEL_MIN_DB) { ctx.fillStyle = peak >= 0 ? C.errFg : C.accent2; ctx.fillRect(xOf(peak) - 1, y, 2, TRIM_BAR_H); }
    }
    ctx.textAlign = "right";
    ctx.fillStyle = held >= 0 ? C.errFg : C.fg;
    ctx.fillText(held > -100 ? `${fmtDb(held)} dB` : "—", w - 2, top + TRIM_BAR_H + 4);
  });
  ctx.fillStyle = C.border;
  ctx.fillRect(Math.round(zero), TRIM_TOP, 1, 4 * TRIM_BAR_H + 7);
  ctx.textAlign = "left";
}

// ── gain reduction ──────────────────────────────────────────────────────────

/** The span of a gain-reduction bar, dB. */
export const GR_MAX_DB = 24;

/** One bar of gain reduction between columns x0 and x0 + span: it grows right to
 *  left, so 6 dB of it is 6 dB in from the right; a `signed` one (a dynamic EQ's,
 *  a transient shaper's) goes either way from the middle. */
export function drawGrBar(ctx, C, x0, span, y, h, gr, signed = false) {
  ctx.fillStyle = C.meterBg;
  ctx.fillRect(x0, y, span, h);
  if (signed) {
    const mid = x0 + span / 2;
    const f = clamp(Math.abs(gr) / GR_MAX_DB, 0, 1) * (span / 2);
    ctx.fillStyle = gr >= 0 ? C.meter : C.accent;
    ctx.fillRect(gr >= 0 ? mid : mid - f, y, f, h);
    drawBarRules(ctx, C, -GR_MAX_DB, GR_MAX_DB, (db) => mid + (db / GR_MAX_DB) * (span / 2), y, h);
    ctx.fillStyle = C.border;
    ctx.fillRect(mid, y, 1, h);
  } else {
    const f = clamp(-gr / GR_MAX_DB, 0, 1);
    ctx.fillStyle = C.accent;
    ctx.fillRect(x0 + span * (1 - f), y, span * f, h);
    drawBarRules(ctx, C, 0, GR_MAX_DB, (db) => x0 + span * (1 - db / GR_MAX_DB), y, h);
  }
}

// ── threshold strips ────────────────────────────────────────────────────────

/** A strip's rows, one per band, under its axis. */
export const THR_ROW_H = 18;
export const THR_TOP = 14;
const THR_LABEL_W = 30;
const THR_VALUE_W = 62;
/** How fast a strip's level falls back, like a peak meter's. */
export const THR_FALL_DB_S = 30;

/** Where a strip `w` wide puts a level of its scale `lo` … `hi` dB. */
export function thresholdGeom(w, [lo, hi]) {
  const x0 = THR_LABEL_W, span = w - THR_LABEL_W - THR_VALUE_W;
  return { w, lo, hi, x0, span, xOf: (db) => x0 + clamp((db - lo) / (hi - lo), 0, 1) * span };
}

/** The row and the level (to a tenth of a dB) under a pointer event. */
export function thresholdAt(canvas, ev, range) {
  const p = localPoint(canvas, ev);
  const { lo, hi, x0, span } = thresholdGeom(canvas.clientWidth, range);
  const db = lo + clamp((p.x - x0) / span, 0, 1) * (hi - lo);
  return { row: Math.floor((p.y - THR_TOP) / THR_ROW_H), db: Math.round(db * 10) / 10 };
}

export function drawThresholdAxis(ctx, C, g) {
  ctx.font = canvasMonoFont(9);
  ctx.fillStyle = C.dim;
  ctx.textAlign = "center";
  for (let db = g.hi; db >= g.lo; db -= 12) {
    const x = g.xOf(db);
    ctx.fillRect(Math.round(x), THR_TOP - 3, 1, 3);
    ctx.fillText(fmtDb(db, 0), clamp(x, g.x0 + 8, g.x0 + g.span - 6), THR_TOP - 4);
  }
  ctx.textAlign = "left";
}

/**
 * One row of a strip: the detector's level as a bar against the threshold, a
 * marker with a tab above it. Above the threshold — below it with `below`, an
 * expander's — the bar is in the accent: that is what the piece acts on. `b`:
 *   threshDb; kneeDb, shaded; fullDb, dotted: where the piece has moved all it
 *   will; floorDb, a second marker with the shut region under it shaded;
 *   level, dB; on, the band is; live, the piece is in circuit.
 */
export function drawThresholdRow(ctx, C, g, row, label, b) {
  const { lo, hi, x0, span, xOf, w } = g;
  const y = THR_TOP + row * THR_ROW_H;
  const yb = y + 3, hb = THR_ROW_H - 6;
  ctx.fillStyle = b.on ? C.fg : C.dim;
  ctx.font = canvasMonoFont(10);
  ctx.textAlign = "left";
  ctx.fillText(label, 2, y + 13);
  ctx.fillStyle = C.meterBg;
  ctx.fillRect(x0, yb, span, hb);
  const xt = xOf(b.threshDb);
  const shade = (from, to) => {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = 0.18;
    ctx.fillRect(from, yb, to - from, hb);
    ctx.globalAlpha = 1;
  };
  // The knee: the band starts to act half a knee below the threshold.
  if (b.kneeDb > 0) shade(xOf(b.threshDb - b.kneeDb / 2), xOf(b.threshDb + b.kneeDb / 2));
  const xl = xOf(b.level);
  if (b.level > lo && b.below) {
    ctx.fillStyle = xl < xt ? C.accent : C.meter;
    ctx.fillRect(x0, yb + 3, xl - x0, hb - 6);
  } else if (b.level > lo && b.on) {
    ctx.fillStyle = C.meter;
    ctx.fillRect(x0, yb + 3, Math.min(xl, xt) - x0, hb - 6);
    if (xl > xt) { ctx.fillStyle = C.accent; ctx.fillRect(xt, yb + 3, xl - xt, hb - 6); }
  }
  drawBarRules(ctx, C, lo, hi, xOf, yb, hb);
  if (b.floorDb > -Infinity) {
    // Shut under the floor: the region shaded, the floor a tab at the foot.
    const xf = xOf(b.floorDb);
    shade(x0, xf);
    ctx.fillStyle = b.live ? C.fg : C.dim;
    ctx.fillRect(Math.round(xf) - 1, y + 1, 2, THR_ROW_H - 2);
    ctx.beginPath();
    ctx.moveTo(xf - 3, y + THR_ROW_H);
    ctx.lineTo(xf + 3, y + THR_ROW_H);
    ctx.lineTo(xf, y + THR_ROW_H - 4);
    ctx.closePath();
    ctx.fill();
  }
  if (b.fullDb != null && b.fullDb < hi && b.fullDb > lo) {
    ctx.strokeStyle = C.dim;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(Math.round(xOf(b.fullDb)) + 0.5, yb);
    ctx.lineTo(Math.round(xOf(b.fullDb)) + 0.5, yb + hb);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = b.live && b.on ? C.fg : C.dim;
  ctx.fillRect(Math.round(xt) - 1, y + 1, 2, THR_ROW_H - 2);
  ctx.beginPath();
  ctx.moveTo(xt - 3, y);
  ctx.lineTo(xt + 3, y);
  ctx.lineTo(xt, y + 4);
  ctx.closePath();
  ctx.fill();
  ctx.font = canvasMonoFont(10);
  ctx.textAlign = "right";
  ctx.fillStyle = b.on ? C.fg : C.dim;
  ctx.fillText(`${fmtDb(b.threshDb)} dB`, w - 2, y + 13);
  ctx.textAlign = "left";
}

/** Shade what the dynamics do to a response — from where it rests (`rest`, a
 *  dashed line too) to where it is this moment (`now`), dB per column. */
export function shadeDynamics(ctx, rest, now, yOf, C) {
  const n = rest.length;
  ctx.fillStyle = C.accent;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.moveTo(0, yOf(rest[0]));
  for (let x = 1; x < n; x++) ctx.lineTo(x, yOf(rest[x]));
  for (let x = n - 1; x >= 0; x--) ctx.lineTo(x, yOf(now[x]));
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.setLineDash([3, 3]);
  strokeColumns(ctx, rest, yOf, C.dim, 1);
  ctx.setLineDash([]);
}
