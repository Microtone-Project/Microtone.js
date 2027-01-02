// Where the person's keyboard shortcuts are kept (shortcuts.js): on the
// desktop a file of their own, ~/Microtone/shortcuts.toml, beside the settings'
// config.toml, and on the website the same text in the browser's storage.
// Nothing is kept until something is chosen.

import { parseShortcuts, serialiseShortcuts, Shortcuts } from "./shortcuts.js";
import { PRESETS } from "./shortcutpresets.js";
import { nativeText } from "./nativetext.js";

const LS_KEY = "microtone-shortcuts";

/** Microtone's own, which a control surface's stand-in keys always mean. */
export const DEFAULT_SHORTCUTS = new Shortcuts(PRESETS[0]);

/**
 * A store over a backend: `{where, read() → text|null, write(make), flush?()}`.
 * `names()` is {nameOf, groupOf} for the comments in the text. Exported for the
 * tests; the page uses the one below.
 */
export function createShortcutStore(backend, names = () => ({})) {
  let current = DEFAULT_SHORTCUTS;
  // A file that could not be read is not written over.
  let writable = true;
  try {
    const text = backend.read();
    if (text !== null && text.trim()) {
      const { shortcuts, skipped } = parseShortcuts(text, PRESETS);
      current = shortcuts;
      if (skipped.length) console.warn("shortcuts: no key called", skipped.join(", "));
    }
  } catch (err) {
    writable = false;
    console.warn("shortcuts: could not read them; changes last this session", err);
  }
  const listeners = new Set();
  return {
    where: backend.where,
    get current() { return current; },
    set(next) {
      if (next === current) return;
      current = next;
      if (writable) {
        try { backend.write(() => serialiseShortcuts(next, names())); } catch { /* storage refused: they last the session */ }
      }
      for (const fn of listeners) fn(next);
    },
    /** The text, as it is kept: what Export… writes. */
    text: () => serialiseShortcuts(current, names()),
    /** `fn(shortcuts)` after every change; returns the unsubscribe. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    flush() { backend.flush?.(); },
  };
}

export function browserBackend(ls) {
  return {
    where: { kind: "browser" },
    read: () => ls?.getItem(LS_KEY) ?? null,
    write(make) { ls?.setItem(LS_KEY, make()); },
  };
}

export function nativeBackend(files, io = {}) {
  return {
    where: { kind: "file", path: files.shortcuts },
    ...nativeText(`${files.base}/shortcuts`, { ...io, what: "shortcuts", path: files.shortcuts }),
  };
}

function pageBackend() {
  let ls = null;
  try { ls = typeof window !== "undefined" ? globalThis.localStorage ?? null : null; } catch { /* private window */ }
  const files = globalThis.__MICROTONE_NATIVE__?.files;
  return files?.shortcuts && typeof globalThis.XMLHttpRequest === "function" ? nativeBackend(files) : browserBackend(ls);
}

let names = () => ({});
/** How the commands and their groups are called, for the comments in the file. */
export function setShortcutNames(fn) { names = fn; }

export const shortcutStore = createShortcutStore(pageBackend(), () => names());
if (typeof window !== "undefined") window.addEventListener("pagehide", () => shortcutStore.flush());
