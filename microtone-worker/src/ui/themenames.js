// The themes' names, and which of them are offered. DOM-free and
// dependency-free: theme.js, prefs.js, the documentation viewer, the
// translation workbench and the Node tests all read it.
//
// THEMES are the ordinary ones: the cycle order of the ◐ button, ordered by
// ground lightness (dark → dim → light → dark), and the whitelist for the
// SAVED value — nothing outside it is ever written down by the app.
//
// HIDDEN_THEMES exist but are never offered: not by the ◐ button (`warmth`
// joins it while src/ui/warmth.js says it is in season), not in Settings, not
// in the manual or the patch notes. There are two ways to one:
//   ?theme=<name>                       any page, for as long as it is open
//   theme = "<name>" in config.toml     the desktop app, at every start: the
//                                       person writes it there by hand
//                                       (prefs.js `fileOnly`)
// The ◐ button is always the way back out.

export const THEMES = Object.freeze(["dark", "dim", "light"]);
export const DEFAULT_THEME = "dim";

/** "Microtone: Analogue Warmth Edition" (src/ui/warmth.js). */
export const WARMTH = "warmth";
/** The mid-2000s, all of them at once: blue glass, lit yellow along its edges. */
export const AIRY = "airy";
export const HIDDEN_THEMES = Object.freeze([WARMTH, AIRY]);

/** Every theme name the DOM may carry (the ?theme= whitelist). */
export function isThemeName(name) {
  return THEMES.includes(name) || HIDDEN_THEMES.includes(name);
}
