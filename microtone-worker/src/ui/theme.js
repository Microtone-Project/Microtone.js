// Theme system. ALL colours — DOM and canvas — live in css/microtone.css as
// custom properties under the clearly-marked THEME blocks; edit them there.
// This module reads the variables once per theme switch into a cached object
// the canvas views use every frame (getComputedStyle is too slow for per-frame
// reads).
//
// The names are src/ui/themenames.js's. THEMES is the ordinary cycle order of
// the ◐ button; THEME_CHOICES adds the fancy ones Settings offers (AIRY) and is
// the whitelist for the SAVED value: nothing outside it is ever written down.
// `dim` is the DEFAULT and a light-ink theme like
// `dark`, which is what isDarkTheme() answers for anything that shades against
// the ground.
//
// WARMTH is hidden and lives in neither list: ?theme= reaches it on any day, a
// line written by hand in the desktop's config.toml makes it the theme the app
// starts in, and it is never persisted from here. It also boots on its own and
// joins the roster while src/ui/warmth.js says the edition is in season — so a
// reader who meets it on April 1st still has their own choice waiting on April
// 2nd. themeRoster() is the ◐ button's list; THEME_CHOICES is the saved-value
// whitelist. Keep the two apart.

import { warmthInSeason } from "./warmth.js";
import { pref, setPref } from "./prefs.js";
import { THEMES, THEME_CHOICES, DEFAULT_THEME, WARMTH, AIRY, isThemeName } from "./themenames.js";

export { THEMES, DEFAULT_THEME, WARMTH, AIRY, isThemeName };

/** What the ◐ button cycles through TODAY (see the header). Always a fresh
 *  array: THEMES is a list a caller must not be able to grow. */
export function themeRoster() {
  return warmthInSeason() ? [...THEMES, WARMTH] : [...THEMES];
}

const VAR_KEYS = {
  // DOM palette (also used by canvas for text/accents)
  bg: "--bg", panel: "--panel", panel2: "--panel-2", fg: "--fg", fg2: "--fg2", dim: "--dim",
  accent: "--accent", accent2: "--accent-2", meter: "--meter",
  proceedFg: "--proceed-fg", // ink on an accent fill (the Cues sheet switch)
  meterBg: "--meter-bg", border: "--border",
  gonio: "--cv-gonio", // the Mixing tab's goniometer dots (item 217)
  // Status inks, for canvases that have to shout: the Mastering view's clip
  // lamps and its latched over-scale tip (item 178).
  errFg: "--err-fg", errBg: "--err-bg",
  // canvas: grids
  cvBg: "--cv-bg", rowBeat: "--cv-row-beat", rowBar: "--cv-row-bar",
  playhead: "--cv-playhead", cursor: "--cv-cursor", caret: "--cv-caret",
  caretNav: "--cv-caret-nav", cueLine: "--cv-cue-line", colPan: "--cv-col-pan",
  sel: "--cv-sel", ditto: "--cv-ditto",
  fxOp: "--cv-fx-op", fxA1: "--cv-fx-a1", fxA2: "--cv-fx-a2", fxA3: "--cv-fx-a3",
  fxExt: "--cv-fx-ext", // item 162: a `:` cell and the one it pairs with, painted red
  // canvas: absolute-pitch plot (item 198.5) — the four stops of the register
  // ramp, low to high, then the plot's own two inks. See pitchplot.js for the
  // walk between them.
  octRed: "--cv-oct-red", octYellow: "--cv-oct-yellow",
  octGreen: "--cv-oct-green", octBlue: "--cv-oct-blue",
  pitchPole: "--cv-pitch-pole", pitchAxis: "--cv-pitch-axis",
  // canvas: samples / instruments
  wave: "--cv-wave", waveLoop: "--cv-wave-loop", waveMid: "--cv-wave-mid",
  waveInvert: "--cv-wave-invert", waveFunk: "--cv-wave-funk",
  playCursor: "--cv-play-cursor",
  waveCursor: "--cv-wave-cursor",
  envLine: "--cv-env-line", envNode: "--cv-env-node", envSus: "--cv-env-sus",
  envLoop: "--cv-env-loop", live: "--cv-live",
  // canvas: sample-memory panel (item 166)
  poolUsed: "--cv-pool-used", poolShared: "--cv-pool-shared",
  poolFree: "--cv-pool-free", poolStale: "--cv-pool-stale",
  // canvas: pool regions + the map's per-sample block colours (item 175)
  poolRegion: "--cv-pool-region",
  poolC0: "--cv-pool-c0", poolC1: "--cv-pool-c1", poolC2: "--cv-pool-c2",
  poolC3: "--cv-pool-c3", poolC4: "--cv-pool-c4",
  // canvas: a keymap drawn as a piano (keymapboard.js)
  keyNatural: "--key-natural", keyNaturalInk: "--key-natural-ink", keyNaturalOff: "--key-natural-off",
  keyAccidental: "--key-accidental", keyAccidentalInk: "--key-accidental-ink",
  keyAccidentalOff: "--key-accidental-off", keyEdge: "--key-edge",
};

let _cache = null;

/**
 * Ink that will READ on `fill`: whichever of the theme's ground and foreground
 * is further from it in luminance. Canvas blocks are filled in half a dozen
 * different colours across the themes, so a fixed label colour is wrong
 * somewhere — amber-on-dark and dark-orange-on-light want opposite ink for the
 * same block. Used by the memory panel and the pool map (items 166, 175).
 */
const _lum = new Map();
export function luminance(css) {
  if (_lum.has(css)) return _lum.get(css);
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})/i.exec(String(css).trim());
  let v = 0.5;
  if (m) {
    const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    v = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  _lum.set(css, v);
  return v;
}

export function pickInk(fill, C) {
  const l = luminance(fill);
  return Math.abs(luminance(C.bg) - l) >= Math.abs(luminance(C.fg) - l) ? C.bg : C.fg;
}

/** Cached theme colours for canvas painting. Refreshed on applyTheme. */
export function themeColors() {
  if (_cache === null) {
    const css = getComputedStyle(document.documentElement);
    _cache = {};
    for (const [key, cssVar] of Object.entries(VAR_KEYS)) {
      _cache[key] = css.getPropertyValue(cssVar).trim();
    }
  }
  return _cache;
}

const _listeners = new Set();

/** Register a callback fired after every theme change (views redraw). */
export function onThemeChange(fn) { _listeners.add(fn); }

export function currentTheme() {
  const name = document.documentElement.dataset.theme;
  return isThemeName(name) ? name : "dark";
}

/** True for the light-ink themes (dark and dim) — see the header note. */
const LIGHT_GROUND = new Set(["light", WARMTH, AIRY]);
export function isDarkTheme() {
  return !LIGHT_GROUND.has(currentTheme());
}

/**
 * Switch the theme. Only a THEME_CHOICES name is remembered: a hidden one paints and
 * repaints like any other, but writing it would replace a choice its reader
 * never made (and `warmth` would outlive the day it is on).
 */
export function applyTheme(name) {
  document.documentElement.dataset.theme = name;
  _cache = null;
  themeColors(); // re-read eagerly
  // The address-bar tint follows the ground. The two <meta> tags are keyed to
  // the OS preference, which cannot express three themes — so both carry the
  // active background and whichever one matches is right.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.content = _cache.bg;
  }
  for (const fn of _listeners) fn(name);
  // the setting (Settings → User interface, item 412): the ◐ button
  // chooses the theme the app starts in, as it always has. Last, so whoever
  // hears of it reads the new theme's colours, not the cache's old ones.
  if (THEME_CHOICES.includes(name)) setPref("interface.theme", name);
}

/** Advance one step along today's roster (wraps). A theme that is not ON the
 *  roster — a fancy one, or a hidden one reached by ?theme= or from
 *  config.toml — steps to its head, so the button is always the way back out. */
export function toggleTheme() {
  const roster = themeRoster();
  applyTheme(roster[(roster.indexOf(currentTheme()) + 1) % roster.length]);
}

/**
 * Boot-time theme: the saved choice, else DEFAULT_THEME. The OS preference is
 * deliberately not consulted — dim is the app's look, and every visitor should
 * see the same one until they pick otherwise (2026-08-03).
 *
 * While the Warmth edition is in season it boots INSTEAD, over the saved
 * choice, which stays on disk untouched for the day after. The saved choice is
 * a hidden theme only where someone wrote it in config.toml (prefs.js).
 */
export function initTheme() {
  if (warmthInSeason()) { applyTheme(WARMTH); return; }
  const saved = pref("interface.theme");
  applyTheme(isThemeName(saved) ? saved : DEFAULT_THEME);
}
