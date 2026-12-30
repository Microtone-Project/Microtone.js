#!/usr/bin/env node
// Regenerate the promo screenshots: the tracker's nine (Screenshot1..9.png at
// the repository root, which README.md shows — the first is also
// microtone-worker/screenshot.png, the og:image — and the About page's
// about/shot-N.webp, for the shots it uses), Microtone Touch's
// (microtone-touch-worker/screenshots/), and those a link is shown with on
// GitHub, Ko-fi and itch.io (social/ at the repository root, which git ignores).
//
//   node tools/make-screenshots.js               # the tracker's nine
//   node tools/make-screenshots.js 1 6           # two of them
//   node tools/make-screenshots.js touch [n …]   # Touch's
//   node tools/make-screenshots.js social [n …]  # GitHub's 2:1, Ko-fi's 3:1, itch.io's cover
//   … --out <dir>                                # somewhere else, to look first
//
// Each shot is a SCENE (tools/shots/<set>.js): a page to load, and a function
// run IN the page that puts the app where the shot wants it — a tab, a
// selection, the song playing from a given row — resolving once it is there.
// The capture follows at once. Every shot starts from a clean slate (the
// origin's storage is cleared and the page loaded afresh), so one scene's
// preferences never leak into the next.
//
// A shot goes to every file its scene lists in `out`, one capture for them all;
// a .webp among them is that same picture, encoded by the browser. With --out,
// only the first (the PNG) is written.
//
// Shots with the song playing are taken in REAL time, so their meters,
// playhead and sample tint are live: each run gives the same scene, not the
// same pixels — a row of drift either way is normal. Look before committing.
//
// The tracker's songs come from test/corpus/, which is local-only.

import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { launchChromium, startTestServer, sleep } from "./chromium.js";
import { agreeInBrowser } from "./agreed.js";
import tracker from "./shots/tracker.js";
import touch from "./shots/touch.js";
import social from "./shots/social.js";

const APPS = { tracker, touch, social };
const WEBP_QUALITY = 0.75; // cwebp's and ImageMagick's own default

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const outDir = outAt >= 0 ? resolve(args.splice(outAt, 2)[1] ?? ".") : null;
const app = APPS[args[0]] ?? tracker;
if (APPS[args[0]]) args.shift();
const wanted = args.map(Number);
if (wanted.some((n) => !Number.isInteger(n) || n < 1 || n > app.shots.length)) {
  console.error(`usage: make-screenshots.js [${Object.keys(APPS).join("|")}] [1…${app.shots.length} …]`);
  process.exit(2);
}
const shots = app.shots.map((s, i) => ({ ...s, n: i + 1 }))
  .filter((s) => wanted.length === 0 || wanted.includes(s.n))
  .map((s) => (outDir ? { ...s, out: [join(outDir, basename(s.out[0]))] } : s));

const server = await startTestServer(app.root);
const { cdp, close } = await launchChromium();
let failed = 0;
try {
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  // The page's own errors, as they happen: a scene that never becomes ready
  // is usually a module that never loaded.
  cdp.on("Runtime.exceptionThrown", (p) => {
    console.log(`  page: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
  });

  for (const shot of shots) {
    const t0 = Date.now();
    try {
      await capture(shot);
      console.log(`${app.name} ${shot.n}: ${shot.out.map(shown).join(", ")} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    } catch (e) {
      failed++;
      console.log(`${app.name} ${shot.n}: FAILED — ${e.message}`);
    }
  }
} finally {
  await close();
  server.close();
}
process.exit(failed ? 1 : 0);

/** A path as the console should show it: relative when it is under here. */
function shown(file) {
  const rel = relative(process.cwd(), file);
  return rel.startsWith("..") ? file : rel;
}

async function capture(shot) {
  const viewport = { ...app.viewport, ...shot.viewport };
  await cdp.send("Storage.clearDataForOrigin", { origin: server.origin, storageTypes: "all" });
  await agreeInBrowser(cdp, server.origin, app.agreement);
  await cdp.send("Emulation.setDeviceMetricsOverride", viewport);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: !!viewport.mobile, maxTouchPoints: 5 });

  // Anything the app reads at boot (a saved sketch, a preference) goes in
  // first, from a page of the same origin that runs nothing.
  if (shot.storage) {
    await navigate(`${server.origin}/favicon.svg`);
    await cdp.call((entries) => {
      for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
    }, shot.storage);
  }
  await navigate(`${server.origin}/${shot.url}`);
  await cdp.call(shot.ready ?? app.ready, { timeout: 30000 });
  await cdp.call(shot.stage, shot.arg);
  await cdp.call(() => document.fonts.ready.then(() => true));
  await sleep(shot.settle ?? 300);

  const { result } = await cdp.send("Page.captureScreenshot", { format: "png" });
  if (!result?.data) throw new Error("the capture came back empty");
  const webp = shot.out.some(isWebp)
    ? await cdp.call(encodeWebp, { png: result.data, quality: WEBP_QUALITY }) : null;
  for (const file of shot.out) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(isWebp(file) ? webp : result.data, "base64"));
  }
}

function isWebp(file) { return file.endsWith(".webp"); }

/** IN THE PAGE: a PNG as a WebP, both in base64. */
async function encodeWebp({ png, quality }) {
  const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/webp", quality });
  // A browser that cannot write the type asked for writes a PNG, and says so.
  if (blob.type !== "image/webp") throw new Error(`the browser wrote ${blob.type}, not WebP`);
  let out = "";
  for (const b of new Uint8Array(await blob.arrayBuffer())) out += String.fromCharCode(b);
  return btoa(out);
}

async function navigate(url) {
  const loaded = cdp.once("Page.domContentEventFired");
  await cdp.send("Page.navigate", { url });
  await Promise.race([loaded, sleep(15000)]);
}
