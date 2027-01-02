// Tiny i18n runtime. Each language is a flat key→string module in
// src/ui/lang/ (en.js is the reference list — copy it to <code>.js and
// translate the values to add a language, then register it in LANGS, langs.js).
// The chosen language is the setting "interface.language" (prefs.js), which
// localStorage always has a copy of: this module, and index.html before any
// module, read it there. en is statically imported as the always-available
// fallback.
//
// Usage: t("files.save")            → looked up in the active language
//        t("files.deleteAsk", {n})  → "{n}" placeholders substituted
// A set of forms, "{name}{을/를}", keeps the one that fits the word beside it
// (core/lang/forms.js). "{key:undo}" is the key of a command (shortcuts.js), as
// the person has it: never write a key a shortcut can change into a string.
// "{key:stop|stop_or_record}" is that of the first which has one; an aside in
// brackets whose commands have none, "Stop ({key:stop})", goes with them.
// Static DOM (index.html) is translated by applyDom(): data-i18n sets
// textContent, data-i18n-title sets the title attribute.
//
// Language debug mode — `?lang=debug` on the address: every string shows as
// its key in full, then the start of its English ("[topbar.new] New…",
// "[files.saveTitle] Save the proj…"), so a translator can see which key is
// which on screen. Not a language: never saved, offered by the picker only
// while it is on (so it can be left and re-entered without a reload).

import en from "./lang/en.js";
import { applyIcons } from "./icons.js";
import { LANGS } from "./langs.js";
import { chooseForms } from "../../core/lang/forms.js";

export { LANGS };

let active = en;
let activeCode = "en";

/** The debug pseudo-language's code (see the header). */
export const DEBUG_LANG = "debug";
/** How much of the English a debug label keeps, in characters. */
export const DEBUG_ENGLISH_CHARS = 140;
let debugOffered = false;

export function currentLang() { return activeCode; }

/** The languages the picker offers: LANGS, plus the debug mode while it is on. */
export function pickerLangs() {
  return debugOffered ? { ...LANGS, [DEBUG_LANG]: "Language keys (debug)" } : { ...LANGS };
}

/** A debug label: the key whole, the English cut to DEBUG_ENGLISH_CHARS with an ellipsis. */
export function debugLabel(key, english) {
  if (english === undefined) return `[${key}] (no English)`;
  const chars = [...english.replace(/\s+/g, " ").trim()];
  const shown = chars.length > DEBUG_ENGLISH_CHARS
    ? chars.slice(0, DEBUG_ENGLISH_CHARS - 1).join("").trimEnd() + "…"
    : chars.join("");
  return shown ? `[${key}] ${shown}` : `[${key}]`;
}

/** Load the saved language (default en). Call once before building UI. */
export async function initI18n() {
  if (typeof location !== "undefined" && new URLSearchParams(location.search).get("lang") === DEBUG_LANG) {
    active = en;
    activeCode = DEBUG_LANG;
    debugOffered = true;
    applyLangChrome();
    return;
  }
  let saved = null;
  try { saved = localStorage.getItem("microtone-lang"); } catch { /* private mode */ }
  if (saved && saved !== "en" && LANGS[saved]) {
    try {
      active = (await import(`./lang/${saved}.js`)).default;
      activeCode = saved;
    } catch (err) {
      console.warn(`i18n: can't load "${saved}" (${err.message}) — falling back to en`);
    }
  }
  applyLangChrome();
}

/** Apply the per-language page chrome (item 52): set <html lang="…"> and inject
 *  the language's `css.font` CSS (rules for a script the stylesheet's own
 *  faces do not cover, set in a font of ours, never one from another server)
 *  into a dedicated <style> after the main stylesheet, so it overrides the
 *  default UI font. Safe before or after the UI is built; a no-op in non-DOM
 *  contexts (Node tests). */
export function applyLangChrome() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = activeCode === DEBUG_LANG ? "en" : activeCode;
  const css = active["css.font"] ?? "";
  let style = document.getElementById("lang-font-css");
  if (css) {
    if (!style) {
      style = document.createElement("style");
      style.id = "lang-font-css";
      document.head.appendChild(style); // last in <head> → wins the cascade
    }
    if (style.textContent !== css) style.textContent = css;
  } else if (style) {
    style.remove();
  }
}

const langListeners = new Set();

/** Register a callback fired after a runtime language change (views re-render).
 *  Returns an unsubscribe function. */
export function onLangChange(fn) {
  langListeners.add(fn);
  return () => langListeners.delete(fn);
}

/** Swap the active language at runtime — no page reload (item 29). Re-applies
 *  the static DOM (data-i18n) and notifies listeners so dynamic views re-render.
 *  Remembering it is the setting's part (prefs.js "interface.language").
 *  Resolves true on a real change. */
export async function changeLang(code) {
  if (code === activeCode) return false;
  if (code === DEBUG_LANG) {
    if (!debugOffered) return false;
    active = en;
    activeCode = DEBUG_LANG;
    applyLangChrome();
    if (typeof document !== "undefined") applyDom();
    for (const fn of langListeners) fn(code);
    return true; // not saved: the debug mode lasts as long as the address says so
  }
  if (!LANGS[code]) return false;
  if (code === "en") { active = en; activeCode = "en"; }
  else {
    try {
      active = (await import(`./lang/${code}.js`)).default;
      activeCode = code;
    } catch (err) {
      console.warn(`i18n: can't load "${code}" (${err.message})`);
      return false;
    }
  }
  applyLangChrome();
  if (typeof document !== "undefined") applyDom();
  for (const fn of langListeners) fn(code);
  return true;
}

let keyNamer = null;
/** `fn(id)` answers the key of a command as the screen shows it, or "". */
export function setKeyNamer(fn) { keyNamer = fn; }

const KEY = /\{key:([\w|]+)\}/g;
const ASIDE = /\s*\(([^()]*\{key:[^()]*)\)/g;
function fillKeys(s) {
  if (!s.includes("{key:")) return s;
  const of = (ids) => ids.split("|").reduce((got, id) => got || (keyNamer?.(id) ?? ""), "");
  const asides = s.replace(ASIDE, (whole, inside) => ([...inside.matchAll(KEY)].some((m) => of(m[1])) ? whole : ""));
  return asides.replace(KEY, (_, ids) => of(ids) || active["keys.none"] || en["keys.none"]);
}

/** Translate a key; "{name}" placeholders are substituted from params, and a set of forms by the one that fits. */
export function t(key, params = null) {
  let s = chooseForms(fillKeys(active[key] ?? en[key] ?? key), params, activeCode);
  if (params) {
    for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return activeCode === DEBUG_LANG ? debugLabel(key, en[key] === undefined ? undefined : s) : s;
}

/** Apply data-i18n / data-i18n-title attributes below root, then re-mount the
 *  data-icon vector labels (item 107) — setting textContent above wipes them. */
export function applyDom(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll("[data-i18n-title]")) {
    el.title = t(el.dataset.i18nTitle);
  }
  applyIcons(root);
}
