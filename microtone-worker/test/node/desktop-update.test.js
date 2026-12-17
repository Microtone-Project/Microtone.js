// The desktop app's update address (server/desktop-update.js): a redirect to
// the channel's manifest — on the CDN for a copy that says feed=cdn (5.4.1 on),
// on GitHub for one before it until GITHUB_ENDS — from an address on this site
// that every installed copy has compiled in.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../../server/worker.js";
import { CDN_CHANNELS, CHANNELS, GITHUB_ENDS, UPDATE_PATH, desktopUpdate } from "../../server/desktop-update.js";

const ask = (path, init) => worker.fetch(new Request(new URL(path, "https://microtone.cc"), init), {});
const BEFORE = Date.UTC(2026, 11, 17), AFTER = GITHUB_ENDS;
const askAt = (now, query) => desktopUpdate(new Request(`https://microtone.cc${UPDATE_PATH}${query}`), { now });

test("a copy that knows the CDN goes there, stable by default, whatever the date", async () => {
  for (const [query, to] of [["?feed=cdn", CDN_CHANNELS.stable], ["?channel=stable&feed=cdn&version=5.4.1&platform=linux-x86_64", CDN_CHANNELS.stable],
    ["?channel=preview&feed=cdn&version=5.4.1&platform=windows-x86_64", CDN_CHANNELS.preview]]) {
    const res = await ask(`/api/desktop/update${query}`);
    assert.equal(res.status, 302, query);
    assert.equal(res.headers.get("location"), to);
    assert.equal(res.headers.get("cache-control"), "no-store");
    for (const now of [BEFORE, AFTER + 86400e3 * 3650]) assert.equal(askAt(now, query).headers.get("location"), to);
  }
  assert.equal(CDN_CHANNELS.stable, "https://cdn.microtone.cc/desktop/stable.json");
  assert.equal(CDN_CHANNELS.preview, "https://cdn.microtone.cc/desktop/preview.json");
});

test("a copy before the bridge goes to GitHub until 2027-02-01, then hears nothing new", () => {
  assert.equal(new Date(GITHUB_ENDS).toISOString(), "2027-02-01T00:00:00.000Z");
  for (const query of ["", "?channel=stable&version=5.4.0&platform=windows-x86_64", "?channel=preview"]) {
    assert.equal(askAt(BEFORE, query).status, 302, query);
    assert.equal(askAt(GITHUB_ENDS - 1, query).status, 302, query);
    const late = askAt(AFTER, query);
    assert.equal(late.status, 404, query);  // the Qt updater's "none"
    assert.equal(late.headers.get("cache-control"), "no-store");
  }
});

test("each channel of the old feed goes to its manifest, stable by default", async () => {
  for (const [query, to] of [["", CHANNELS.stable], ["?channel=stable", CHANNELS.stable],
    ["?channel=preview&version=5.0.5&platform=windows-x86_64", CHANNELS.preview]]) {
    const res = askAt(BEFORE, query);
    assert.equal(res.status, 302, query);
    assert.equal(res.headers.get("location"), to);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.match(CHANNELS.stable, /^https:\/\/github\.com\/Microtone-Project\/Microtone\.js\/releases\/latest\/download\/desktop\.json$/);
  assert.match(CHANNELS.preview, /\/releases\/download\/desktop-preview\/desktop\.json$/);
});

test("an unknown channel, another method, a neighbouring path", async () => {
  assert.equal((await ask("/api/desktop/update?channel=nightly")).status, 400);
  assert.equal((await ask("/api/desktop/update?channel=nightly&feed=cdn")).status, 400);
  assert.equal((await ask("/api/desktop/update?channel=toString")).status, 400);
  assert.equal((await ask("/api/desktop/update", { method: "POST" })).status, 405);
  assert.equal((await ask("/api/desktop/update/x")).status, 404);
  assert.equal((await ask("/api/desktop")).status, 404);
});

// The Tauri build's updater key, as every copy of it out there has it compiled
// in (its tauri.conf.json, until desktop/ was retired with 5.1.0): only an
// update signed with it moves those copies to this app, so it never changes.
const TAURI_UPDATER_KEY =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEIxMThGMkQ0MzdEODVDNTAKUldSUVhOZzMxUElZc1VnWm0zM215SWxiNGpnSjNaWnR6cCtRR2VCWkU0Sm15SWNPQWloQytYZ0sK";

test("the Qt build trusts exactly the Tauri build's updater key", async () => {
  const { readFile } = await import("node:fs/promises");
  const header = await readFile(new URL("../../../desktop-qt/src/updatekey.h", import.meta.url), "utf8");
  const compiled = /kUpdateKey\[\] =\s*"([A-Za-z0-9+/=]+)";/.exec(header)?.[1];
  assert.ok(compiled, "updatekey.h holds the key");
  assert.equal(compiled, TAURI_UPDATER_KEY);
  assert.match(Buffer.from(compiled, "base64").toString(), /minisign public key: B118F2D437D85C50\n/);
});
