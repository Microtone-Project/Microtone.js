// The person's settings (item 412): what the Settings tab chooses, kept
// per computer and never in a song.
//
//   website   the browser's own storage (localStorage "microtone-settings",
//             one JSON object), as every other remembered choice of the page
//   desktop   ~/Microtone/config.toml (%USERPROFILE%\Microtone on Windows),
//             beside the projects and soundfonts: the shell's file store
//             serves it at /api/files/config (desktop-qt/src/filestore.cpp)
//
// Both are read ONCE, synchronously, when this module loads — the theme and
// the grids' geometry are wanted before the first paint, and the file is on
// the app's own loopback server — and written whole on every change (the
// file a moment later, so a run of changes is one write). A key the file
// holds that this version does not know is kept as it was, so an older and a
// newer copy of the app can share one file.
//
// PREFS is the list: each entry's `id` is "section.key" (the TOML table and
// key), its `def` the default, and `choices` what it may be, or `fits(value)`
// where that is a range.
// A value that is not one of them, or not of the default's type, reads as
// the default. `local` names a choice the page remembered in a key of its
// own before there was a Settings tab: in a browser that key stays where it
// is kept (so nothing is lost, and what read it still does); on the desktop
// it is read until the file has the setting, and a `mirror` is written there
// too (the theme, which pages read before any script of theirs runs) — when it
// is chosen, and again at each start, since a hand may have edited the file.
// (The desktop's file also holds, at its top and in no table, what the app
// noted for itself — `note()`: the licence agreement a person accepted,
// core/docs/agreement.js. That is not a setting, and the website has a cookie for it.)
// `fileOnly` names further values that count in the desktop's file and nowhere
// else: a person writes one there; the app never offers it and set() refuses it.

import { POLYPHONY_CHOICES, POLYPHONY_DESKTOP } from "../../core/engine/constants.js";
import { THEME_CHOICES, DEFAULT_THEME, HIDDEN_THEMES } from "./themenames.js";
import { LANGS, DEFAULT_LANG } from "./langs.js";
import { ZOOM_MIN, ZOOM_MAX } from "./zoom.js";

export const PREFS = Object.freeze([
  // ── User interface ──
  // (shared with the documentation pages, whose ◐ button chooses it too, and
  // read before the first paint by index.html, docs.html and player.html)
  { id: "interface.theme", def: DEFAULT_THEME, choices: THEME_CHOICES, fileOnly: HIDDEN_THEMES,
    local: { key: "microtone-theme", mirror: true } },
  // (both read from their own keys before anything is drawn: the language by
  // i18n.js and by index.html's splash, the scale by zoom.js; 1 is 100%, and
  // stores nothing)
  { id: "interface.language", def: DEFAULT_LANG, choices: Object.keys(LANGS),
    local: { key: "microtone-lang", mirror: true } },
  { id: "interface.scale", def: 1, fits: (v) => v >= ZOOM_MIN && v <= ZOOM_MAX,
    local: { key: "microtone-zoom", mirror: true, read: (s) => (s === null ? null : Number(s)),
             write: (v) => (v === 1 ? null : String(v)) } },
  { id: "interface.narrow_arguments", def: false },
  { id: "interface.second_effect", def: false },
  { id: "interface.wavescopes", def: false },
  // (what the Cues view starts with; its own switch writes nothing, item 506.
  // The key is from when it did, item 397: only "text" was ever stored)
  { id: "interface.cue_sheet", def: "visual", choices: ["visual", "hex"],
    local: { key: "microtone-cuesheet", read: (s) => (s === "text" ? "hex" : s === null ? null : "visual"),
             write: (v) => (v === "hex" ? "text" : null) } },
  { id: "interface.sample_lab", def: false },
  { id: "interface.flat_layers", def: false },
  // ── Soundfonts ──
  { id: "soundfonts.minify_on_import", def: false },
  // ── Performance: the desktop's (polyphony.js; the website plays 64) ──
  { id: "performance.polyphony", def: POLYPHONY_DESKTOP, choices: POLYPHONY_CHOICES,
    local: { key: "microtone-polyphony", read: (s) => (s === null ? null : Number(s)), write: String } },
]);

const BY_ID = new Map(PREFS.map((p) => [p.id, p]));
const LS_KEY = "microtone-settings";
const SAVE_DELAY_MS = 150;

// ── TOML: the subset the file needs ──
// Tables of one level ([interface]), and in them `key = value` with a string
// (basic, or literal in single quotes), a boolean, an integer or a float;
// comments. Anything else in a hand-edited file is skipped, not an error: a
// setting this cannot read is a setting at its default.

const BARE = /^[A-Za-z0-9_-]+$/;

/** Parse the subset above into {table: {key: value}} (top-level keys under ""). */
export function parseToml(text) {
  const out = {};
  let table = "";
  for (const raw of String(text).split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    const head = /^\[\s*([A-Za-z0-9_-]+)\s*\]$/.exec(line);
    if (head) { table = head[1]; continue; }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = unquoteKey(line.slice(0, eq).trim());
    if (key === null) continue;
    const value = parseValue(line.slice(eq + 1).trim());
    if (value === undefined) continue;
    (out[table] ??= {})[key] = value;
  }
  return out;
}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

function unquoteKey(k) {
  if (BARE.test(k)) return k;
  const v = parseValue(k);
  return typeof v === "string" ? v : null;
}

function parseValue(v) {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^[+-]?(\d[\d_]*)$/.test(v)) return Number(v.replace(/_/g, ""));
  if (/^[+-]?(\d[\d_]*)(\.\d[\d_]*)?([eE][+-]?\d+)?$/.test(v)) return Number(v.replace(/_/g, ""));
  if (v.length >= 2 && v[0] === "'" && v.endsWith("'")) return v.slice(1, -1);
  if (v.length >= 2 && v[0] === '"' && v.endsWith('"')) {
    let s = "";
    for (let i = 1; i < v.length - 1; i++) {
      const c = v[i];
      if (c !== "\\") { s += c; continue; }
      const e = v[++i];
      const simple = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" }[e];
      if (simple !== undefined) { s += simple; continue; }
      const len = e === "u" ? 4 : e === "U" ? 8 : 0;
      if (!len) return undefined;
      const cp = parseInt(v.slice(i + 1, i + 1 + len), 16);
      if (!Number.isFinite(cp)) return undefined;
      s += String.fromCodePoint(cp);
      i += len;
    }
    return s;
  }
  return undefined;
}

function tomlValue(v) {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  let s = '"';
  for (const ch of String(v)) {
    const cp = ch.codePointAt(0);
    if (ch === '"' || ch === "\\") s += "\\" + ch;
    else if (cp < 0x20 || cp === 0x7f) s += "\\u" + cp.toString(16).padStart(4, "0");
    else s += ch;
  }
  return s + '"';
}

const HEADER = [
  "# Microtone's settings, as its Settings tab chose them (Ctrl+,).",
  "# The app reads this file when it starts and writes it whole when a",
  "# setting changes: edit it while Microtone is closed.",
];

/** {table: {key: value}} as the file, tables in the order given, the known
 *  ones first in PREFS order — after the keys of no table (""), which TOML
 *  can only hold above the first one. */
export function serialiseToml(data) {
  const lines = [...HEADER];
  const tables = Object.keys(data);
  const known = [...new Set(PREFS.map((p) => p.id.split(".")[0]))];
  const order = ["", ...known, ...tables.filter((t) => t !== "" && !known.includes(t))].filter((t) => tables.includes(t));
  for (const table of order) {
    const entries = Object.entries(data[table] ?? {});
    if (!entries.length) continue;
    lines.push("");
    if (table) lines.push(`[${table}]`);
    for (const [k, v] of entries) lines.push(`${BARE.test(k) ? k : tomlValue(k)} = ${tomlValue(v)}`);
  }
  return lines.join("\n") + "\n";
}

// ── the store ──

/** Does `value` fit the entry? */
function valid(p, value) {
  if (typeof value !== typeof p.def) return false;
  if (p.fits) return p.fits(value);
  return p.choices ? p.choices.includes(value) : true;
}

const lsRead = (p, ls) => {
  let s = null;
  try { s = ls?.getItem(p.local.key) ?? null; } catch { /* private window */ }
  return p.local.read ? p.local.read(s) : s;
};
const lsWrite = (p, ls, value) => {
  const s = p.local.write ? p.local.write(value) : value;
  try {
    if (s === null) ls?.removeItem(p.local.key);
    else ls?.setItem(p.local.key, String(s));
  } catch { /* private window */ }
};

/**
 * A settings store over a backend: `{read() → data|null, write(data), ls,
 * keepsLocal}` (data = {table: {key: value}}; `ls` a localStorage-like
 * object; `keepsLocal` true where a `local` key IS the setting's storage, the
 * browser). Exported for the tests; the page uses the one below.
 */
export function createPrefs(backend) {
  const ls = backend.ls ?? null;
  let data = {};
  // A store that could not be read is not written either: a file the app
  // failed to read must not be replaced by the one change made since.
  let writable = true;
  try { data = backend.read() ?? {}; } catch (err) {
    writable = false;
    console.warn("settings: could not read them; changes last this session", err);
  }
  const listeners = new Set();
  const own = (p) => p.local && backend.keepsLocal;
  const raw = (p) => {
    if (own(p)) return lsRead(p, ls);
    const [t, k] = p.id.split(".");
    return data[t]?.[k];
  };
  const entry = (id) => {
    const p = BY_ID.get(id);
    if (!p) throw new Error(`no setting ${id}`);
    return p;
  };
  const hidden = (p, v) => !own(p) && !!p.fileOnly?.includes(v);
  // The mirrors say what the file says, so the page that paints from one
  // before its scripts run paints the theme the app is about to start in. A
  // hidden value the file no longer has goes: nothing else would replace it.
  if (writable) {
    for (const p of PREFS) {
      if (!p.local?.mirror || own(p)) continue;
      const v = raw(p), was = lsRead(p, ls);
      if (valid(p, v) || hidden(p, v)) { if (was !== v) lsWrite(p, ls, v); }
      else if (hidden(p, was)) lsWrite(p, ls, null);
    }
  }
  return {
    /** The value in force. */
    get(id) {
      const p = entry(id);
      const v = raw(p);
      if (valid(p, v) || hidden(p, v)) return v;
      // the desktop, before its file has it: what this page remembered
      if (p.local && !own(p)) {
        const old = lsRead(p, ls);
        if (valid(p, old)) return old;
      }
      return p.def;
    },
    /** Choose; nothing happens when it is the value in force already. A
     *  value that does not fit is refused (false). */
    set(id, value) {
      const p = entry(id);
      if (!valid(p, value)) return false;
      if (this.get(id) === value && valid(p, raw(p))) return true;
      if (own(p)) {
        lsWrite(p, ls, value);
      } else {
        const [t, k] = id.split(".");
        data = { ...data, [t]: { ...(data[t] ?? {}), [k]: value } };
        if (writable) {
          try { backend.write(data); } catch { /* storage refused: it lasts the session */ }
        }
        if (p.local?.mirror) lsWrite(p, ls, value);
      }
      for (const fn of listeners) fn(id, value);
      return true;
    },
    /** What the app noted for itself under `key`, or undefined. */
    note(key) { return data[""]?.[key]; },
    /** Note it: kept at the top of the store, and written at once. */
    setNote(key, value) {
      data = { ...data, "": { ...(data[""] ?? {}), [key]: value } };
      if (!writable) return;
      try { backend.write(data); backend.flush?.(); } catch { /* storage refused: it lasts the session */ }
    },
    /** `fn(id, value)` after every change; returns the unsubscribe. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Where they are kept, for the tab to say. */
    where: backend.where ?? { kind: "memory" },
    /** What is stored in the backend's own record, as stored (tests). */
    data: () => data,
    /** Write now what a delayed write is holding (the page is going). */
    flush() { backend.flush?.(); },
  };
}

/** The browser's storage: one JSON object under LS_KEY, and the older
 *  settings in keys of their own. */
export function browserBackend(ls) {
  return {
    where: { kind: "browser" },
    ls,
    keepsLocal: true,
    read() {
      const s = ls?.getItem(LS_KEY);
      const o = s ? JSON.parse(s) : null;
      return o && typeof o === "object" ? o : null;
    },
    write(data) { ls?.setItem(LS_KEY, JSON.stringify(data)); },
  };
}

/** The desktop's file, through the shell's file store. `XHR` makes a
 *  synchronous GET (the one read, as the page starts); writes are a PUT
 *  SAVE_DELAY_MS after the last change, or at once on flush(). */
export function nativeBackend(files, { ls = null, fetchFn = globalThis.fetch, XHR = globalThis.XMLHttpRequest } = {}) {
  const url = `${files.base}/config`;
  let pending = null, timer = null;
  const put = () => {
    timer = null;
    if (pending === null) return;
    const body = serialiseToml(pending);
    pending = null;
    fetchFn(url, { method: "PUT", body, keepalive: body.length < 60000, headers: { "Content-Type": "text/plain; charset=utf-8" } })
      .then((res) => { if (!res.ok) console.warn(`settings: could not write ${files.config ?? url} (HTTP ${res.status})`); })
      .catch((err) => console.warn("settings: could not write them", err));
  };
  return {
    where: { kind: "file", path: files.config ?? "~/Microtone/config.toml" },
    ls,
    keepsLocal: false,
    read() {
      const req = new XHR();
      req.open("GET", url, false);
      req.send();
      if (req.status === 404) return null;
      if (req.status !== 200) throw new Error(`HTTP ${req.status}`);
      return parseToml(req.responseText);
    },
    write(data) {
      pending = data;
      clearTimeout(timer);
      timer = setTimeout(put, SAVE_DELAY_MS);
    },
    flush() { clearTimeout(timer); put(); },
  };
}

function pageBackend() {
  const host = globalThis;
  let ls = null;
  // (Node has a localStorage of its own that warns when touched: a page only)
  try { ls = typeof window !== "undefined" ? host.localStorage ?? null : null; } catch { /* private window */ }
  const files = host.__MICROTONE_NATIVE__?.files;
  if (files?.base && typeof host.XMLHttpRequest === "function") return nativeBackend(files, { ls });
  return browserBackend(ls);
}

const prefs = createPrefs(pageBackend());
if (typeof window !== "undefined") window.addEventListener("pagehide", () => prefs.flush());

/** The value in force of setting `id` ("interface.theme", …). */
export const pref = (id) => prefs.get(id);
/** Choose a value for setting `id`; false if it does not fit. */
export const setPref = (id, value) => prefs.set(id, value);
/** What the app noted for itself in the settings file (see the header). */
export const prefNote = (key) => prefs.note(key);
export const setPrefNote = (key, value) => prefs.setNote(key, value);
/** `fn(id, value)` after every change; returns the unsubscribe. */
export const onPrefChange = (fn) => prefs.onChange(fn);
/** Where the settings are kept: {kind: "browser"} or {kind: "file", path}. */
export const prefsWhere = () => prefs.where;
