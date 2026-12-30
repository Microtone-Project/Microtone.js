// The About page's pictures of the tracker are written by
// tools/make-screenshots.js, from the scenes in tools/shots/tracker.js. A shot
// put on the page without a scene that writes it would only ever go stale.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import tracker from "../../tools/shots/tracker.js";
import social from "../../tools/shots/social.js";

const ABOUT = new URL("../../about/", import.meta.url);

test("the About page shows the shots make-screenshots.js writes for it, and no others", () => {
  const html = readFileSync(new URL("index.html", ABOUT), "utf8");
  const shown = [...html.matchAll(/src="(shot-[^"]+)"/g)].map((m) => fileURLToPath(new URL(m[1], ABOUT)));
  assert.ok(shown.length > 0);
  const written = tracker.shots.flatMap((s) => s.out).filter((f) => f.startsWith(fileURLToPath(ABOUT)));
  assert.deepEqual(written.sort(), [...new Set(shown)].sort());
  for (const f of written) assert.ok(existsSync(f), f);
});

test("a shot's first file is the PNG: the one --out writes", () => {
  for (const s of tracker.shots) assert.match(s.out[0], /Screenshot\d+\.png$/);
});

test("the size every page states for a shot is the shot's", () => {
  const { width, height } = tracker.viewport;
  const png = readFileSync(new URL("../../screenshot.png", import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], "screenshot.png: re-run make-screenshots.js");
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  for (const [tag] of read("about/index.html").matchAll(/<img src="shot-[^>]+>/g)) {
    assert.ok(tag.includes(`width="${width}" height="${height}"`), tag);
  }
  const head = read("index.html");
  for (const kind of ["og", "twitter"]) {
    assert.ok(head.includes(`"${kind}:image:width" content="${width}"`) && head.includes(`"${kind}:image:height" content="${height}"`), kind);
  }
  const shot = JSON.parse(read("manifest.webmanifest")).screenshots.find((x) => x.src === "screenshot.png");
  assert.equal(shot.sizes, `${width}x${height}`);
});

test("the social pictures have the shapes their sites ask for, and stay out of git", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const shapes = Object.fromEntries(social.shots.map(({ out, viewport: { width, height } }) => {
    assert.equal(out.length, 1);
    return [out[0].slice(root.length), width / height];
  }));
  assert.deepEqual(shapes, { "social/github.png": 2, "social/kofi.png": 3, "social/itch.png": 630 / 500 });
  assert.ok(readFileSync(`${root}.gitignore`, "utf8").split("\n").includes("/social/"));
});
