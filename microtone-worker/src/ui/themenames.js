// The themes' names, and which of them are offered. DOM-free and
// dependency-free: theme.js, prefs.js, the documentation viewer, the
// translation workbench and the Node tests all read it.
//
// THEMES are the ordinary ones, ordered by ground lightness: the cycle of the ◐
// button of the documentation pages and the translation workbench (dark → dim →
// light → dark). The app itself has none: its Settings tab offers them.
//
// FANCY_THEMES are offered in Settings alone, behind its fourth button; the ◐
// button never comes to one.
//
// THEME_CHOICES are both of them: what a person can choose, and the whitelist
// for the SAVED value — nothing outside it is ever written down by the app.
// index.html, docs.html and translation/index.html paint before any module and
// repeat it (warmth.test.js holds them to it).
//
// HIDDEN_THEMES exist but are never offered: not by the ◐ button (`warmth`
// joins it while src/ui/warmth.js says it is in season), not in Settings, not
// in the manual or the patch notes. There are two ways to one:
//   ?theme=<name>                       any page, for as long as it is open
//   theme = "<name>" in config.toml     the desktop app, at every start: the
//                                       person writes it there by hand
//                                       (prefs.js `fileOnly`)
// A theme pressed in Settings is the way back out, and so is the ◐ button.

export const THEMES = Object.freeze(["dark", "dim", "light"]);
export const DEFAULT_THEME = "dim";

/** The mid-2000s, all of them at once: blue glass, lit yellow along its edges. */
export const AIRY = "airy";
export const FANCY_THEMES = Object.freeze([AIRY]);
export const THEME_CHOICES = Object.freeze([...THEMES, ...FANCY_THEMES]);

/** "Microtone: Analogue Warmth Edition" (src/ui/warmth.js). */
export const WARMTH = "warmth";
export const HIDDEN_THEMES = Object.freeze([WARMTH]);

/** Every theme name the DOM may carry (the ?theme= whitelist). */
export function isThemeName(name) {
  return THEME_CHOICES.includes(name) || HIDDEN_THEMES.includes(name);
}
