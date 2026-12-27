// Geist, the wordmark's face, as both apps serve it: core/fonts/geist.woff2,
// cut by design-system/fonts/geist.py. And the rule it is there for: no page
// fetches a typeface from another company's server, so the apps look the same
// without a connection and the privacy policy can say what it says.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import { readWoff2, cmapOf, weightAxis } from "../fixtures/woff2.js";

const REPO = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, REPO), "utf8");

test("Geist has the weights the pages ask for, and more than Latin", () => {
  const font = readWoff2(new URL("core/fonts/geist.woff2", REPO));
  assert.deepEqual(weightAxis(font), [400, 400, 900]);
  const cmap = cmapOf(font);
  // A song's title is set in it, so it keeps the font's other scripts too.
  for (const ch of "MicrotoneTouch™0123456789éőŁşĐẠЯж“”–—…") {
    assert.ok(cmap.get(ch.codePointAt(0)), `${ch} (U+${ch.codePointAt(0).toString(16)})`);
  }
  assert.match(read("core/fonts/Geist-OFL.txt"), /The Geist Project Authors/);
});

test("both apps declare it from the shared fonts, and ask for it early", () => {
  for (const css of ["microtone-worker/css/microtone.css", "microtone-touch-worker/css/touch.css"]) {
    assert.match(read(css), /@font-face\s*{[^}]*font-family:\s*"Geist";[^}]*url\("\.\.\/core\/fonts\/geist\.woff2"\)[^}]*font-weight:\s*400 900;/, css);
  }
  for (const page of ["microtone-worker/index.html", "microtone-touch-worker/index.html"]) {
    assert.match(read(page), /<link rel="preload" href="core\/fonts\/geist\.woff2" as="font"/, page);
  }
});

test("nothing that is served fetches a font from somewhere else", () => {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(new URL(dir, REPO), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${dir}${e.name}/`);
      else if (/\.(js|css|html|svg)$/.test(e.name)) files.push(dir + e.name);
    }
  };
  for (const app of ["microtone-worker/", "microtone-touch-worker/"]) {
    for (const dir of ["css/", "src/"]) walk(app + dir);
    files.push(...readdirSync(new URL(app, REPO)).filter((f) => f.endsWith(".html")).map((f) => app + f));
  }
  for (const dir of ["microtone-worker/about/", "microtone-worker/fonts/", "microtone-worker/translation/",
    "design-system/docs/", "core/docs/", "core/fonts/", "core/storage/"]) walk(dir);
  assert.ok(files.length > 250, `scanned only ${files.length} files`);
  for (const f of files) {
    const text = read(f);
    assert.doesNotMatch(text, /fonts\.(?:googleapis|gstatic)\.com|use\.typekit\.net|fonts\.bunny\.net/, f);
    assert.doesNotMatch(text, /@import\s+(?:url\(\s*)?["']?(?:https?:)?\/\//, f);
    for (const [, src] of text.matchAll(/@font-face\s*{[^}]*?src:([^;}]*)/g)) assert.doesNotMatch(src, /url\(\s*["']?(?:https?:)?\/\//, f);
  }
});
