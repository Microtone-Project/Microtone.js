// The About page's pictures of the tracker are written by
// tools/make-screenshots.js, from the scenes in tools/shots/tracker.js. A shot
// put on the page without a scene that writes it would only ever go stale.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import tracker from "../../tools/shots/tracker.js";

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
