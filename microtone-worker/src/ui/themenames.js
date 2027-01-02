// The themes' names, and which of them are offered. DOM-free and
// dependency-free: theme.js, prefs.js, the documentation viewer, the
// translation workbench and the Node tests all read it.
//
// THEMES are the ordinary ones, ordered by ground lightness, and FANCY_THEMES
// the others. Settings offers the fancy ones behind its fourth button, which
// chooses the first of them: the default, so that it is the way back to it. The
// ◐ button of the documentation pages and the translation workbench drops a list
// of them all (thememenu.js).
//
// THEME_CHOICES are both of them: what a person can choose, and the whitelist
// for the SAVED value — nothing outside it is ever written down by the app.
// index.html, docs.html and translation/index.html paint before any module and
// repeat it (warmth.test.js holds them to it).
//
// HIDDEN_THEMES exist but are never offered: not by a ◐ button (`warmth` joins
// them while src/ui/warmth.js says it is in season), not in Settings, not
// in the manual or the patch notes. There are two ways to one:
//   ?theme=<name>                       any page, for as long as it is open
//   theme = "<name>" in config.toml     the desktop app, at every start: the
//                                       person writes it there by hand
//                                       (prefs.js `fileOnly`)
// A theme pressed in Settings is the way back out, and so is a ◐ button.

export const THEMES = Object.freeze(["dark", "dim", "light"]);

/** The mid-2000s, all of them at once: blue glass, lit yellow along its edges. */
export const AIRY = "airy";
/** Black stage gear with neon lamps in it: `warmth`'s case, moulded dark. */
export const EMBER = "ember";
export const FANCY_THEMES = Object.freeze([EMBER, AIRY]);
/** What Microtone starts in until its reader has chosen (`dim` up to 6.1.0). The
 *  app writes the theme down at its first start, so a change of this one reaches
 *  newcomers alone. */
export const DEFAULT_THEME = EMBER;
export const THEME_CHOICES = Object.freeze([...THEMES, ...FANCY_THEMES]);

/** "Microtone: Analogue Warmth Edition" (src/ui/warmth.js). */
export const WARMTH = "warmth";
export const HIDDEN_THEMES = Object.freeze([WARMTH]);

/** Every theme name the DOM may carry (the ?theme= whitelist). */
export function isThemeName(name) {
  return THEME_CHOICES.includes(name) || HIDDEN_THEMES.includes(name);
}
