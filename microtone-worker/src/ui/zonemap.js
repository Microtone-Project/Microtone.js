// The zone maps. What Advanced Edit's (views/instadvanced.js) and the Zones
// tab's (views/instruments.js) share: the volume axis, the live overlay — which
// zones sound, and a dot where every note was struck (ZoneLive) — and the grip
// that makes a map taller. What is Advanced Edit's alone: which stretch of the pitch
// axis it shows, the pointer handling that moves it, the notes marked along it,
// and the orders the patch list beside it can be read in.
//
// THE PITCH AXIS IS A WINDOW, as the envelope graph's time axis is
// (envgraph.js), and the gestures are the same ones: the wheel zooms about the
// pointer, Shift+wheel, a sideways wheel or a drag scrolls, two fingers pinch,
// a double-click fits. Two things differ. The fit is the whole of it — every
// zone from edge to edge — so the window never leaves it, and zooming out to it
// lands on it. And the map is full of things to click, so a press picks a zone
// only when it comes up where it went down.
//
// A wheel that could move nothing (zooming out of the fit, scrolling at it) is
// left to the panel: the map stands at the top of it, in the way down.

import { patchLow, patchHigh } from "../doc/pitchedit.js";
import { patchVel } from "../doc/velaxis.js";
import { ZONE_VOL_MAX } from "../../core/engine/inst.js";
import { noteToStr } from "./notenames.js";
import { picturePoint, envGraphSize } from "./envgraph.js";
import { toLayout } from "./zoom.js";

/** The narrowest window, 4096-TET units: three quarters of a semitone. */
export const MIN_PITCH_SPAN = 0x100;
/** Zoom per pixel of wheel travel, the envelope graph's. */
const WHEEL_ZOOM = 0.002;
/** A press that has moved this far, px, is a drag and picks nothing: a mouse,
 *  and a finger, which is never still. */
const DRAG_START_PX = 4, TOUCH_START_PX = 8;

/** A map's height, CSS px: as Advanced Edit's and the Zones tab's start, and
 *  the ends of the grip's reach. */
export const MAP_H = 170, ZONES_H = 260, MAP_H_MIN = 90, MAP_H_MAX = 1200;

// ── what the viewer chose ───────────────────────────────────────────────────

const PREF_KEY = "microtone-zonemap";
let _prefs = null;

/** `{ sort, mapHeight, zonesHeight }`, each only where it was chosen. */
export function zonePrefs() {
  if (_prefs === null) {
    try { _prefs = JSON.parse(localStorage.getItem(PREF_KEY)); } catch { /* private mode / corrupt */ }
    if (typeof _prefs !== "object" || _prefs === null) _prefs = {};
  }
  return _prefs;
}

/** Remember some of them. The two panes of a split view share them. */
export function saveZonePrefs(some) {
  Object.assign(zonePrefs(), some);
  try { localStorage.setItem(PREF_KEY, JSON.stringify(_prefs)); } catch { /* private mode */ }
}

// ── the volume axis ─────────────────────────────────────────────────────────

/** The volume axis of a map `h` px high: where the note volume `vol`, 0…255,
 *  begins. Each has a 256th of the height, so 256 is the top edge. */
export const volumeY = (h) => (vol) => h - (vol / (ZONE_VOL_MAX + 1)) * h;

/** The height patch `p` takes on axis `Y`, as `{ y, h }`: from where its first
 *  volume begins to where its last one ENDS, so that two zones that follow each
 *  other (…183, 184…) touch. In whole pixels, or the edge they share is a seam. */
export function zoneSpan(p, Y) {
  const [lo, hi] = patchVel(p), y = Math.round(Y(hi + 1));
  return { y, h: Math.max(Math.round(Y(lo)) - y, 2) };
}

// ── the live overlay ────────────────────────────────────────────────────────

/**
 * What an instrument's sounding voices show on its map: `keys`, the samples
 * they play as "ptr:length" (a patch is known by its sample), `dots`, a
 * { note, vol } each — where the note was STRUCK, its pitch and its volume
 * 0…255, whatever a slide, an envelope or a fade has made of it since — and
 * `sig`, which changes when any of it does.
 *
 * By the instrument a voice PLAYS (getSoundingVoices): the lanes report the
 * pattern's, a metainstrument's slot, which no layer of it would ever match.
 */
export class ZoneLive {
  constructor() {
    this.keys = new Set();
    this.dots = [];
    this.sig = "";
  }

  read(audio, slot) {
    this.keys = new Set();
    this.dots = [];
    this.sig = "";
    for (const v of audio?.getSoundingVoices(slot) ?? []) {
      const key = `${v.samplePtr}:${v.sampleLength}`;
      this.keys.add(key);
      this.dots.push({ note: v.struckNote, vol: v.struckVol });
      this.sig += `${key}:${v.struckNote}:${v.struckVol};`;
    }
    return this;
  }
}

/** Paint the dots on a map `w` × `h`, X and Y its axes, each in the middle of
 *  its volume. A note off the map stands at the edge it lies beyond, and every
 *  dot is drawn whole. */
export function paintZoneDots(ctx, colour, dots, X, Y, w, h) {
  const r = 3;
  ctx.fillStyle = colour;
  for (const d of dots) {
    ctx.beginPath();
    ctx.arc(clamp(X(d.note), r, w - r), clamp(Y(d.vol + 0.5), r, h - r), r, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ── Advanced Edit's pitch axis ──────────────────────────────────────────────

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** The stretch of pitch on screen. `ext` is always the fit, { lo, hi }: the
 *  zones change under the window, so it is asked for each time. A place along
 *  the axis is a share of the map's width, 0…1. */
export class PitchWindow {
  constructor() {
    this.pin = null; // a zoomed window { lo, hi }; null = the fit
    this.of = [];
  }

  /** Show the zones of `slot` in `doc`: another instrument starts fitted. */
  bind(doc, slot) {
    if (this.of[0] === doc && this.of[1] === slot) return;
    this.of = [doc, slot];
    this.pin = null;
  }

  get zoomed() { return this.pin !== null; }
  fit() { this.pin = null; }

  /** The window on screen, kept inside zones that have shrunk since. */
  window(ext) {
    return this.pin === null ? { ...ext } : inside(this.pin.lo, this.pin.hi - this.pin.lo, ext);
  }

  _set(lo, span, ext) {
    const full = ext.hi - ext.lo;
    this.pin = span >= full * (1 - 1e-9) ? null : inside(lo, span, ext);
  }

  /** Zoom by `factor` (above 1 = in) about the place `at`. */
  zoom(factor, at, ext) { this.pinch(this.window(ext), factor, at, at, ext); }

  /** A pinch: the window as the fingers found it (`from`), the pitch that was
   *  at `at0` now at `at1`, `factor` times as close. */
  pinch(from, factor, at0, at1, ext) {
    const was = from.hi - from.lo;
    const span = Math.max(was / factor, Math.min(MIN_PITCH_SPAN, was));
    this._set(from.lo + at0 * was - at1 * span, span, ext);
  }

  /** Window `from` scrolled by `by` (the zones following the pointer). */
  pan(from, by, ext) {
    const span = from.hi - from.lo;
    this._set(from.lo - by * span, span, ext);
  }

  /** Scroll just far enough to show the zone lo…hi, where none of it is on
   *  screen: in the middle, or from its low end where it is the wider. */
  reveal(lo, hi, ext) {
    if (this.pin === null) return;
    const w = this.window(ext), span = w.hi - w.lo;
    if (lo < w.hi && hi > w.lo) return;
    this._set(hi - lo >= span ? lo : (lo + hi - span) / 2, span, ext);
  }
}

/** A window of `span` from `lo` on, moved inside `ext`. */
function inside(lo, span, ext) {
  const s = Math.min(span, ext.hi - ext.lo);
  const from = clamp(lo, ext.lo, ext.hi - s);
  return { lo: from, hi: from + s };
}

const MIDDLE_C = 0x5000, SEMITONE = 0x1000 / 12;
/** Semitones between the notes marked, the first that leaves them room. */
const NOTE_STEPS = [1, 3, 6, 12, 24, 48];

/** The notes to mark along a window drawn `w` px wide, `room` px apart or more:
 *  `{ note, label }`, counted from C4. */
export function noteTicks({ lo, hi }, w, room = 30) {
  const px = (w / (hi - lo)) * SEMITONE;
  const step = NOTE_STEPS.find((s) => s * px >= room) ?? NOTE_STEPS[NOTE_STEPS.length - 1];
  const out = [];
  for (let k = Math.ceil((lo - MIDDLE_C) / SEMITONE / step - 1e-9) * step; ; k += step) {
    const note = MIDDLE_C + k * SEMITONE;
    if (note > hi) return out;
    const label = noteToStr(note);
    if (label !== "???") out.push({ note, label }); // past the octaves that have names
  }
}

/**
 * Wire the map's canvas. `h`: `ext()` the fit, `pick(x, y)` a press that was no
 * drag, in the picture's own pixels, and `paint()`.
 *
 * `touch-action: pan-y` on the canvas leaves a finger's up and down to the
 * panel's scrolling, which cancels the press.
 */
export function attachZoneMap(canvas, win, h) {
  let drag = null;
  const pts = new Map(); // the fingers that count: pointerId → picture point
  const width = () => envGraphSize(canvas).w;

  canvas.addEventListener("pointerdown", (e) => {
    if ((e.button ?? 0) > 1) return;
    const touch = e.pointerType === "touch";
    if (drag && !(touch && drag.touch && !drag.ids && pts.size === 1)) return;
    const p = picturePoint(canvas, e);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    if (touch) pts.set(e.pointerId, p);
    const from = win.window(h.ext());
    if (drag) {
      const ids = [...pts.keys()];
      drag = { touch, ids, start: ids.map((id) => pts.get(id)), from };
      return;
    }
    drag = { id: e.pointerId, touch, at: p, from, button: e.button ?? 0, moving: false };
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = picturePoint(canvas, e);
    if (drag.ids) {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, p);
      const [a0, b0] = drag.start;
      const [a, b] = drag.ids.map((id) => pts.get(id));
      // Only sideways: the map has one axis to zoom. Fingers that landed one
      // above the other have no distance along it to scale by.
      const d0 = Math.abs(b0.x - a0.x);
      if (d0 < TOUCH_START_PX) return;
      const w = width();
      win.pinch(drag.from, Math.max(Math.abs(b.x - a.x), 1) / d0,
        (a0.x + b0.x) / 2 / w, (a.x + b.x) / 2 / w, h.ext());
      h.paint();
      return;
    }
    if (e.pointerId !== drag.id) return;
    const dx = p.x - drag.at.x;
    if (!drag.moving) {
      if (Math.hypot(dx, p.y - drag.at.y) < (drag.touch ? TOUCH_START_PX : DRAG_START_PX)) return;
      drag.moving = true;
      if (win.zoomed) canvas.style.cursor = "grabbing";
    }
    if (!win.zoomed) return;
    win.pan(drag.from, dx / width(), h.ext());
    h.paint();
  });

  const finish = (e) => {
    pts.delete(e.pointerId);
    if (!drag) return;
    if (drag.ids) {
      // The finger left behind starts nothing: it is no press of its own.
      if (drag.ids.includes(e.pointerId)) { drag = null; pts.clear(); }
      return;
    }
    if (e.pointerId !== drag.id) return;
    const { moving, button, at } = drag;
    drag = null;
    canvas.style.cursor = "";
    if (e.type === "pointerup" && !moving && button === 0) h.pick(at.x, at.y);
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);

  canvas.addEventListener("wheel", (e) => {
    const px = (d) => (e.deltaMode === 1 ? d * 33 : e.deltaMode === 2 ? d * width() : d);
    const dx = px(e.deltaX), dy = px(e.deltaY);
    const sideways = Math.abs(dx) > Math.abs(dy);
    const scroll = e.shiftKey || sideways;
    // Ctrl+wheel and a trackpad's pinch are the browser's zoom otherwise.
    if (!win.zoomed && !e.ctrlKey && (scroll || dy >= 0)) return;
    e.preventDefault();
    if (drag) return;
    if (scroll) win.pan(win.window(h.ext()), -(sideways ? dx : dy) / width(), h.ext());
    else win.zoom(Math.exp(-dy * WHEEL_ZOOM), clamp(picturePoint(canvas, e).x / width(), 0, 1), h.ext());
    h.paint();
  }, { passive: false });

  canvas.addEventListener("dblclick", () => {
    if (!win.zoomed) return;
    win.fit();
    h.paint();
  });
}

/**
 * The grip under a map: a drag gives `set(height)`, the height as it was
 * (`height()`) plus the pointer's travel, `done()` when it comes up, and a
 * double-click `usual`, the height the map starts with.
 */
export function mapGrip(title, h) {
  const grip = document.createElement("div");
  grip.className = "map-grip";
  grip.title = title;
  let drag = null;
  grip.addEventListener("pointerdown", (e) => {
    if ((e.button ?? 0) !== 0) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    drag = { id: e.pointerId, y: e.clientY, from: h.height() };
  });
  grip.addEventListener("pointermove", (e) => {
    if (drag?.id === e.pointerId) h.set(drag.from + toLayout(e.clientY - drag.y));
  });
  const finish = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    h.done();
  };
  grip.addEventListener("pointerup", finish);
  grip.addEventListener("pointercancel", finish);
  grip.addEventListener("dblclick", () => { h.set(h.usual); h.done(); });
  return grip;
}

/** The height to draw for the one asked for, in a pane `pane` px tall (0 = not
 *  laid out): the grip and the start of the form below stay in reach. */
export function mapHeight(want, pane) {
  const top = pane > 0 ? Math.max(pane - 60, MAP_H_MIN) : MAP_H_MAX;
  return Math.round(clamp(want, MAP_H_MIN, Math.min(top, MAP_H_MAX)));
}

// ── the patch list's orders ─────────────────────────────────────────────────

/** What the list can be sorted by. The number is the match order (§9.10), the
 *  one the file keeps; the others only show the same patches differently. */
export const PATCH_SORTS = Object.freeze(["number", "pitch", "velocity", "sample"]);

/**
 * The indices of `patches` in the order to list them. Equals go by the other
 * axis of their rectangles, then by number. `label(p)` is a patch's sample name.
 */
export function patchOrder(patches, by, label) {
  const order = patches.map((_, i) => i);
  const pitch = (a, b) => patchLow(a) - patchLow(b) || patchHigh(a) - patchHigh(b);
  const velocity = (a, b) => patchVel(a)[0] - patchVel(b)[0] || patchVel(a)[1] - patchVel(b)[1];
  let cmp;
  if (by === "pitch") cmp = (a, b) => pitch(a, b) || velocity(a, b);
  else if (by === "velocity") cmp = (a, b) => velocity(a, b) || pitch(a, b);
  else if (by === "sample") {
    const names = new Map(patches.map((p) => [p, label(p)]));
    const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    cmp = (a, b) => compare(names.get(a), names.get(b)) || pitch(a, b) || velocity(a, b);
  } else return order;
  return order.sort((i, j) => cmp(patches[i], patches[j]) || i - j);
}
