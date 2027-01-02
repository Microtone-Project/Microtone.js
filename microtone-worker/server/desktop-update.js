// Where an installed desktop app looks for updates (desktop-qt/src/updater.cpp):
//
//   GET /api/desktop/update?channel=stable|preview[&feed=cdn&version=…&platform=…]
//     → 302 to that channel's update manifest (the Tauri updater's latest.json
//       shape: version, notes, pub_date, page, platforms → url + signature
//       [+ mirrors])
//
// An address on this site, compiled into every copy, so the releases can move
// without stranding a copy anyone has installed: change the tables here
// instead. `version` and `platform` are the asking copy's, ignored for now
// (one manifest serves every platform), and there so a later server can
// answer per copy.
//
// TWO FEEDS (item 423). The releases live on the CDN, Cloudflare R2 behind
// cdn.microtone.cc (.github/workflows/desktop-qt.yml, desktop-qt/tools/
// cdn-publish.js), mirrored to build.microtone.cc. A copy that knows that —
// 5.4.1 on — says `feed=cdn`, and goes there:
//
//   stable   cdn.microtone.cc/desktop/stable.json, the newest release's
//   preview  cdn.microtone.cc/desktop/preview.json, published by hand
//
// Every copy before it asks without `feed` and is sent to GitHub, where the
// releases stopped at the BRIDGE (5.4.1: the last GitHub release, and the
// first copy that knows the CDN) — so an old copy updates to the bridge, which
// then offers what the CDN has. That lasts until GITHUB_ENDS; after it an old
// copy hears "nothing new" (Qt: 404; Tauri: 204), and a person who did not
// update in time gets the current version from a storefront.
//
// The Tauri build asks here too from 5.0.6 on, with `from=tauri`
// (its tauri.conf.json; the Tauri build's source left the tree with 5.1.0,
// and test/node/desktop-update-tauri.test.js keeps the address): its move to the new app is the new app's
// manifest, installed by Tauri's own updater (the same key signs both). On the
// stable channel that waited for TAURI_MOVES (thrown 2026-11-26). The preview
// channel moves a Tauri copy at once. Tauri copies up to 5.0.5 ask GitHub's
// latest release for latest.json instead, and the bridge release carries one
// that brings them to 5.0.6. A Tauri copy never says `feed=cdn`: it follows
// the old feed, and the bridge it reaches knows the new one.
//
// The repository was called `Microtone.js` until 2027-01-02, and that is the
// address compiled into those copies. GitHub redirects it, and the API's asset
// links in latest.json, only while nobody takes the name again: never create a
// repository `Microtone-Project/Microtone.js`.

const RELEASES = "https://github.com/Microtone-Project/Microtone/releases";
const CDN = "https://cdn.microtone.cc/desktop";

/** The old feed: GitHub's releases, for copies before the bridge. */
export const CHANNELS = Object.freeze({
  stable: `${RELEASES}/latest/download/desktop.json`,
  preview: `${RELEASES}/download/desktop-preview/desktop.json`,
});

/** The CDN feed, for copies that say `feed=cdn`. */
export const CDN_CHANNELS = Object.freeze({
  stable: `${CDN}/stable.json`,
  preview: `${CDN}/preview.json`,
});

/** When the old feed stops answering: copies that never reached the bridge
 *  by then stay where they are (TODO 423: "until 2027-02-01"). */
export const GITHUB_ENDS = Date.UTC(2027, 1, 1);

export const UPDATE_PATH = "/api/desktop/update";

/** Whether Tauri copies (5.0.6 on) are offered the new app on the stable
 *  channel. Thrown 2026-11-26, once 5.1.0 had been released and the move tried
 *  on Windows and macOS. */
export const TAURI_MOVES = true;

export function desktopUpdate(request, { tauriMoves = TAURI_MOVES, now = Date.now(), githubEnds = GITHUB_ENDS } = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" } });
  }
  const params = new URL(request.url).searchParams;
  const channel = params.get("channel") || "stable";
  const tauri = params.get("from") === "tauri";
  const cdn = params.get("feed") === "cdn" && !tauri;
  const table = cdn ? CDN_CHANNELS : CHANNELS;
  const to = Object.hasOwn(table, channel) ? table[channel] : null;
  if (!to) return new Response("No such channel", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
  const nothingNew = () => new Response(null, { status: tauri ? 204 : 404, headers: { "cache-control": "no-store" } });
  if (tauri && channel === "stable" && !tauriMoves) return nothingNew();
  if (!cdn && now >= githubEnds) return nothingNew();
  return new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store" } });
}
