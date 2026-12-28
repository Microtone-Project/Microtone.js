// The languages the interface speaks, and the one it starts in. DOM-free and
// dependency-free, as themenames.js is: i18n.js loads the tables, prefs.js
// checks a saved choice against the list, and neither may need the other.

/** Code → the language's own name for itself: what Settings offers. */
export const LANGS = Object.freeze({
  en: "English",
  es: "Español",
  ko: "한국어",
});
export const DEFAULT_LANG = "en";
