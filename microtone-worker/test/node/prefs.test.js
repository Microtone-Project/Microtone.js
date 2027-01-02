// The person's settings (src/ui/prefs.js, item 412): the browser keeps them in
// its storage — the older choices in the keys they always had, so nothing
// that read those keys breaks — and the desktop in ~/Microtone/config.toml,
// served by the shell's file store (desktop-qt/src/filestore.cpp, /api/files/config).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PREFS, createPrefs, browserBackend, nativeBackend, parseToml, serialiseToml,
} from "../../src/ui/prefs.js";
import { DEFAULT_THEME, FANCY_THEMES, HIDDEN_THEMES } from "../../src/ui/themenames.js";

/** A localStorage stand-in. */
function memoryStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

/** The shell's file store: a synchronous GET (XHR) and a PUT (fetch). */
function fileServer(text = null, status = null) {
  const srv = { text, puts: [] };
  srv.XHR = class {
    open(method, url, sync) { assert.equal(method, "GET"); assert.equal(url, "/api/files/config"); assert.equal(sync, false); }
    send() {
      this.status = status ?? (srv.text === null ? 404 : 200);
      this.responseText = srv.text ?? "";
    }
  };
  srv.fetchFn = async (url, init) => {
    assert.equal(url, "/api/files/config");
    assert.equal(init.method, "PUT");
    srv.puts.push(init.body);
    srv.text = init.body;
    return { ok: true, status: 204 };
  };
  return srv;
}

const FILES = { base: "/api/files", config: "~/Microtone/config.toml" };

test("TOML: what the app writes, it reads back; a hand-edited file's comments and quoting are read", () => {
  const data = { interface: { theme: "light", narrow_arguments: true }, soundfonts: { minify_on_import: false },
    performance: { polyphony: 512 }, future: { "some key": "a \"quoted\"\nline", ratio: 0.5 } };
  const text = serialiseToml(data);
  assert.match(text, /^# Microtone's settings/);
  assert.match(text, /\[interface\]\ntheme = "light"\nnarrow_arguments = true\n/);
  assert.deepEqual(parseToml(text), data);
  assert.deepEqual(parseToml([
    "# by hand",
    "[interface]  # the look",
    "theme = 'dark'   # literal string",
    "second_effect=true",
    "\"cue_sheet\" = \"hex\" # a quoted key",
    "not a setting",
    "[performance]",
    "polyphony = 1_024",
  ].join("\r\n")), { interface: { theme: "dark", second_effect: true, cue_sheet: "hex" }, performance: { polyphony: 1024 } });
});

test("every setting has a default of its own kind, and a string or number one is among its choices", () => {
  for (const p of PREFS) {
    assert.match(p.id, /^[a-z]+\.[a-z_]+$/, p.id);
    if (p.choices) assert.ok(p.choices.includes(p.def), p.id);
  }
});

test("browser: defaults until chosen; a choice is kept, one that does not fit is refused", () => {
  const ls = memoryStorage();
  const prefs = createPrefs(browserBackend(ls));
  assert.equal(prefs.get("interface.narrow_arguments"), false);
  assert.equal(prefs.get("interface.theme"), DEFAULT_THEME);
  const heard = [];
  prefs.onChange((id, v) => heard.push([id, v]));
  assert.equal(prefs.set("interface.narrow_arguments", true), true);
  assert.equal(prefs.set("interface.narrow_arguments", true), true);   // no change, no word
  assert.equal(prefs.set("interface.theme", "chartreuse"), false);
  assert.equal(prefs.set("interface.flat_layers", "yes"), false);
  assert.deepEqual(heard, [["interface.narrow_arguments", true]]);
  assert.deepEqual(JSON.parse(ls.dump()["microtone-settings"]), { interface: { narrow_arguments: true } });
  // a fresh page reads it back
  assert.equal(createPrefs(browserBackend(ls)).get("interface.narrow_arguments"), true);
  assert.throws(() => prefs.get("interface.nonsense"));
});

test("browser: the older choices stay in their own keys, read and written there", () => {
  const ls = memoryStorage({ "microtone-theme": "light", "microtone-cuesheet": "text" });
  const prefs = createPrefs(browserBackend(ls));
  assert.equal(prefs.get("interface.theme"), "light");
  assert.equal(prefs.get("interface.cue_sheet"), "hex");
  prefs.set("interface.theme", "dark");
  prefs.set("interface.cue_sheet", "visual");
  assert.equal(ls.getItem("microtone-theme"), "dark");     // index.html reads it before the first paint
  assert.equal(ls.getItem("microtone-cuesheet"), null);    // the default stores nothing, as before
  assert.equal(ls.getItem("microtone-settings"), null);
  ls.setItem("microtone-theme", "chartreuse");
  assert.equal(prefs.get("interface.theme"), DEFAULT_THEME, "a value that does not fit reads as the default");
});

test("desktop: config.toml is read as the page starts and written whole a moment after a change", async () => {
  const srv = fileServer("[interface]\nsecond_effect = true\n\n[elsewhere]\nkept = \"yes\"\n");
  const ls = memoryStorage();
  const backend = nativeBackend(FILES, { ls, fetchFn: srv.fetchFn, XHR: srv.XHR });
  const prefs = createPrefs(backend);
  assert.deepEqual(prefs.where, { kind: "file", path: "~/Microtone/config.toml" });
  assert.equal(prefs.get("interface.second_effect"), true);
  prefs.set("interface.wavescopes", true);
  prefs.set("interface.theme", "light");
  assert.equal(srv.puts.length, 0, "not yet: one write for a run of changes");
  prefs.flush();
  await Promise.resolve();
  assert.equal(srv.puts.length, 1);
  assert.deepEqual(parseToml(srv.text), {
    interface: { second_effect: true, wavescopes: true, theme: "light" },
    elsewhere: { kept: "yes" },   // a key this version does not know is kept
  });
  // the theme is mirrored where the pages look before their scripts run
  assert.equal(ls.getItem("microtone-theme"), "light");
  prefs.flush();
  assert.equal(srv.puts.length, 1, "nothing held, nothing written");
});

test("desktop: until the file has a setting, the choice this page remembered stands", () => {
  const srv = fileServer(null);
  const ls = memoryStorage({ "microtone-polyphony": "1024", "microtone-cuesheet": "text" });
  const prefs = createPrefs(nativeBackend(FILES, { ls, fetchFn: srv.fetchFn, XHR: srv.XHR }));
  assert.equal(prefs.get("performance.polyphony"), 1024);
  assert.equal(prefs.get("interface.cue_sheet"), "hex");
  prefs.set("performance.polyphony", 2048);
  prefs.flush();
  assert.equal(parseToml(srv.text).performance.polyphony, 2048);
  assert.equal(prefs.get("performance.polyphony"), 2048);
});

test("desktop: a file that cannot be read is never written over", () => {
  const srv = fileServer("[interface]\ntheme = \"light\"\n", 500);
  const prefs = createPrefs(nativeBackend(FILES, { ls: memoryStorage(), fetchFn: srv.fetchFn, XHR: srv.XHR }));
  assert.equal(prefs.get("interface.theme"), DEFAULT_THEME);
  assert.equal(prefs.set("interface.theme", "dark"), true);
  assert.equal(prefs.get("interface.theme"), "dark", "it lasts the session");
  prefs.flush();
  assert.equal(srv.puts.length, 0);
});

test("a fancy theme, chosen in Settings, is saved like the ordinary ones", () => {
  for (const name of FANCY_THEMES) savedLikeTheRest(name);
});

function savedLikeTheRest(name) {
  const ls = memoryStorage();
  const web = createPrefs(browserBackend(ls));
  assert.equal(web.set("interface.theme", name), true);
  assert.equal(web.get("interface.theme"), name);
  assert.equal(ls.getItem("microtone-theme"), name);   // the pages paint from it
  const srv = fileServer(null), mirror = memoryStorage();
  const desk = createPrefs(nativeBackend(FILES, { ls: mirror, fetchFn: srv.fetchFn, XHR: srv.XHR }));
  assert.equal(desk.set("interface.theme", name), true);
  desk.flush();
  assert.equal(parseToml(srv.puts.at(-1)).interface.theme, name);
  assert.equal(mirror.getItem("microtone-theme"), name);
}

test("the default is written down at the first start, so a later default moves nobody", () => {
  // As theme.js does it: read the theme in force, apply it, and choose it.
  const ls = memoryStorage(), prefs = createPrefs(browserBackend(ls));
  prefs.set("interface.theme", prefs.get("interface.theme"));
  assert.equal(ls.getItem("microtone-theme"), DEFAULT_THEME);
  const srv = fileServer(null);
  const desk = createPrefs(nativeBackend(FILES, { ls: memoryStorage(), fetchFn: srv.fetchFn, XHR: srv.XHR }));
  desk.set("interface.theme", desk.get("interface.theme"));
  desk.flush();
  assert.equal(parseToml(srv.puts.at(-1)).interface.theme, DEFAULT_THEME);
  // Whoever started before 6.1.1 has "dim" there, and keeps it.
  assert.equal(createPrefs(browserBackend(memoryStorage({ "microtone-theme": "dim" }))).get("interface.theme"), "dim");
});

test("the hidden theme counts in the desktop's file, where a hand wrote it, and nowhere else", () => {
  const start = (text, ls) => {
    const srv = fileServer(text);
    return { srv, prefs: createPrefs(nativeBackend(FILES, { ls, fetchFn: srv.fetchFn, XHR: srv.XHR })) };
  };
  for (const name of HIDDEN_THEMES) {
    const ls = memoryStorage({ "microtone-theme": "dim" });
    const { srv, prefs } = start(`[interface]\ntheme = "${name}"\n`, ls);
    assert.equal(prefs.get("interface.theme"), name);
    // the pages paint from the mirror before their scripts run
    assert.equal(ls.getItem("microtone-theme"), name);
    // the app cannot choose one, and another setting's change keeps the line
    assert.equal(prefs.set("interface.theme", name), false);
    prefs.set("interface.second_effect", true);
    prefs.flush();
    assert.equal(parseToml(srv.puts.at(-1)).interface.theme, name);
    // a theme chosen in the app replaces it, in the file and in the mirror
    assert.equal(prefs.set("interface.theme", "light"), true);
    prefs.flush();
    assert.equal(parseToml(srv.puts.at(-1)).interface.theme, "light");
    assert.equal(ls.getItem("microtone-theme"), "light");

    // the line deleted by hand: the mirror does not bring the theme back
    const left = memoryStorage({ "microtone-theme": name });
    assert.equal(start("[interface]\nsecond_effect = true\n", left).prefs.get("interface.theme"), DEFAULT_THEME);
    assert.equal(left.getItem("microtone-theme"), null);

    // a browser's storage never makes one the saved theme
    const web = createPrefs(browserBackend(memoryStorage({ "microtone-theme": name })));
    assert.equal(web.get("interface.theme"), DEFAULT_THEME);
  }
  // an ordinary theme edited by hand reaches the mirror too
  const ls = memoryStorage({ "microtone-theme": "dim" });
  start("[interface]\ntheme = \"light\"\n", ls);
  assert.equal(ls.getItem("microtone-theme"), "light");
  // a name that is no theme at all is the default, and leaves the mirror be
  const odd = memoryStorage({ "microtone-theme": "dark" });
  assert.equal(start("[interface]\ntheme = \"chartreuse\"\n", odd).prefs.get("interface.theme"), "dark");
});

test("the language and the scale: settings with keys of their own, which start-up reads", () => {
  const ls = memoryStorage({ "microtone-lang": "ko", "microtone-zoom": "1.25" });
  const web = createPrefs(browserBackend(ls));
  assert.equal(web.get("interface.language"), "ko", "what the top bar's buttons had chosen stands");
  assert.equal(web.get("interface.scale"), 1.25);
  assert.equal(web.set("interface.language", "tlh"), false);
  for (const bad of [0, 0.4, 3, NaN, "1.1"]) assert.equal(web.set("interface.scale", bad), false, String(bad));
  assert.equal(web.set("interface.scale", 1.18), true, "a factor between two rungs is one");
  assert.equal(ls.getItem("microtone-zoom"), "1.18");
  web.set("interface.scale", 1);
  assert.equal(ls.getItem("microtone-zoom"), null, "100% is forgotten rather than stored, so the default can still change");
  ls.setItem("microtone-zoom", "banana");
  assert.equal(web.get("interface.scale"), 1);
});

test("desktop: the language and the scale are the file's, copied to where start-up looks", () => {
  const srv = fileServer("[interface]\nlanguage = \"es\"\nscale = 1.5\n");
  const ls = memoryStorage({ "microtone-lang": "en", "microtone-zoom": "2" });
  const prefs = createPrefs(nativeBackend(FILES, { ls, fetchFn: srv.fetchFn, XHR: srv.XHR }));
  assert.equal(prefs.get("interface.language"), "es");
  assert.equal(prefs.get("interface.scale"), 1.5);
  assert.deepEqual([ls.getItem("microtone-lang"), ls.getItem("microtone-zoom")], ["es", "1.5"]);
  prefs.set("interface.scale", 4 / 3);
  prefs.flush();
  assert.equal(parseToml(srv.text).interface.scale, 4 / 3, "to the last bit");
  assert.equal(ls.getItem("microtone-zoom"), String(4 / 3));
  // an earlier version's choice, before the file has one
  const fresh = createPrefs(nativeBackend(FILES, { ls: memoryStorage({ "microtone-lang": "ko" }), ...fileServer(null) }));
  assert.equal(fresh.get("interface.language"), "ko");
});
