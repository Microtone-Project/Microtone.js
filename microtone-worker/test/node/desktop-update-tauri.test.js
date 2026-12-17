// The Tauri build's move to the next desktop app (server/desktop-update.js):
// Tauri copies from 5.0.6 on ask the site with from=tauri, and on the stable
// channel hear "nothing new" (204, the Tauri updater's word for it) until
// TAURI_MOVES is thrown; then the new app's manifest, as every other copy.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, GITHUB_ENDS, TAURI_MOVES, UPDATE_PATH, desktopUpdate } from "../../server/desktop-update.js";

// The old feed answers until GITHUB_ENDS: these ask on a day before it.
const now = Date.UTC(2026, 11, 17);
const ask = (query, options) => desktopUpdate(new Request(`https://microtone.cc${UPDATE_PATH}?${query}`), { now, ...options });

test("a Tauri copy on stable hears nothing new until the switch", () => {
  const res = ask("channel=stable&from=tauri&version=5.0.6&platform=windows-x86_64-nsis", { tauriMoves: false });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("thrown, the switch sends a Tauri copy to the new app's manifest", () => {
  const res = ask("channel=stable&from=tauri&version=5.0.6", { tauriMoves: true });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), CHANNELS.stable);
});

test("the preview channel moves a Tauri copy at once (how the move is tried)", () => {
  const res = ask("channel=preview&from=tauri", { tauriMoves: false });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), CHANNELS.preview);
});

test("the new app's own copies are not held back", () => {
  for (const query of ["channel=stable", "", "channel=stable&version=5.1.0&platform=linux-x86_64-appimage"]) {
    const res = ask(query, { tauriMoves: false });
    assert.equal(res.status, 302, query);
    assert.equal(res.headers.get("location"), CHANNELS.stable, query);
  }
});

test("the switch is thrown: Tauri copies are moving to the new app", () => {
  assert.equal(TAURI_MOVES, true);
  const res = desktopUpdate(new Request(`https://microtone.cc${UPDATE_PATH}?channel=stable&from=tauri&version=5.0.6`), { now });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), CHANNELS.stable);
});

// What Tauri 5.0.6 asks, as it shipped (desktop/tauri.conf.json, retired with
// 5.1.0; Tauri fills in the {{…}}): the address is compiled into every copy.
const TAURI_ENDPOINT =
  "https://microtone.cc/api/desktop/update?channel=stable&from=tauri&version={{current_version}}&platform={{target}}-{{arch}}-{{bundle_type}}";

test("the address Tauri 5.0.6 asks is answered here", () => {
  const asked = TAURI_ENDPOINT.replace("{{current_version}}", "5.0.6").replace("{{target}}", "linux")
    .replace("{{arch}}", "x86_64").replace("{{bundle_type}}", "appimage");
  const url = new URL(asked);
  assert.equal(url.pathname, UPDATE_PATH);
  assert.equal(desktopUpdate(new Request(asked), { now, tauriMoves: false }).status, 204);
  assert.equal(desktopUpdate(new Request(asked), { now, tauriMoves: true }).headers.get("location"), CHANNELS.stable);
});

test("a Tauri copy stays on the old feed (feed=cdn is not its word), and after 2027-02-01 hears 204", () => {
  const res = ask("channel=stable&from=tauri&feed=cdn&version=5.0.6");
  assert.equal(res.headers.get("location"), CHANNELS.stable);
  const late = desktopUpdate(new Request(`https://microtone.cc${UPDATE_PATH}?channel=stable&from=tauri&version=5.0.6`), { now: GITHUB_ENDS });
  assert.equal(late.status, 204);  // Tauri's "nothing new"
});
