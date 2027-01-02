// TOML, the subset the app's own text files need: the settings (prefs.js,
// ~/Microtone/config.toml on the desktop) and the keyboard shortcuts
// (shortcuts.js). Tables of one level ([interface]), and in them
// `key = value` with a string (basic, or literal in single quotes), a boolean,
// an integer or a float; comments. Anything else in a hand-edited file is
// skipped, not an error: a setting this cannot read is a setting at its default.

/** A key that needs no quotes. */
export const BARE = /^[A-Za-z0-9_-]+$/;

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

/** A value as TOML writes it. */
export function tomlValue(v) {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  return tomlString(v);
}

/** …and a string. */
export function tomlString(v) {
  let s = '"';
  for (const ch of String(v)) {
    const cp = ch.codePointAt(0);
    if (ch === '"' || ch === "\\") s += "\\" + ch;
    else if (cp < 0x20 || cp === 0x7f) s += "\\u" + cp.toString(16).padStart(4, "0");
    else s += ch;
  }
  return s + '"';
}
