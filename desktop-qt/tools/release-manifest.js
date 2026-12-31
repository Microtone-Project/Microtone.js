#!/usr/bin/env node
// The update manifest of a release (.github/workflows/desktop-qt.yml):
//
//   node desktop-qt/tools/release-manifest.js <dist> <version> <tag> [notes]
//
// reads the signed updates in <dist> (Microtone-<version>-… and their .sig)
// and writes <dist>/desktop.json: the Tauri updater's latest.json shape
// (desktop-qt/src/updater.h), each platform's file under the GitHub release
// <tag>, and `page` (ours alone), where a copy that does not update itself
// sends people. The keys are the ones the Tauri updater looks for too, so the
// Tauri build's copies install from the same manifest.
//
// The CDN's releases (item 423) are written by cdn-publish.js through
// `releaseManifest()` below, with the files under a base address, `mirrors`
// (ours alone, as `page` is) and a page of their own.
//
// Node only, no dependencies (the repository's rule).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The files of a release, by what they are. `sig`: an update, signed.
 *  `optional`: a release goes out without it (an ARM64 build must not hold
 *  the others up); a copy it would have been for hears of nothing new. */
export const releaseFiles = (version) => ({
  windows: { file: `Microtone-${version}-windows-x64-setup.exe`, sig: true, label: "Windows 10 and later, installer" },
  windowsArm: { file: `Microtone-${version}-windows-arm64-setup.exe`, sig: true, optional: true, label: "Windows 11 on ARM64, installer" },
  mac: { file: `Microtone-${version}-macos.app.tar.gz`, sig: true, label: "macOS update (the app updates itself with this)" },
  dmg: { file: `Microtone-${version}-macos.dmg`, sig: false, label: "macOS 13 and later, disk image" },
  appimage: { file: `Microtone-${version}-linux-x86_64.AppImage`, sig: true, label: "Linux (x86-64), AppImage" },
  deb: { file: `Microtone-${version}-linux-amd64.deb`, sig: true, label: "Linux (x86-64), .deb (Debian, Ubuntu)" },
  rpm: { file: `Microtone-${version}-linux-x86_64.rpm`, sig: true, label: "Linux (x86-64), .rpm (Fedora, openSUSE)" },
  appimageArm: { file: `Microtone-${version}-linux-aarch64.AppImage`, sig: true, optional: true, label: "Linux (ARM64), AppImage" },
  debArm: { file: `Microtone-${version}-linux-arm64.deb`, sig: true, optional: true, label: "Linux (ARM64), .deb (Debian, Ubuntu)" },
  rpmArm: { file: `Microtone-${version}-linux-aarch64.rpm`, sig: true, optional: true, label: "Linux (ARM64), .rpm (Fedora, openSUSE)" },
});

/**
 * The manifest. `url(file)` → where the file is; `mirrors(file)` → more
 * places with it (may be empty). A platform whose file is not in <dist> is
 * left out when it is optional or the release `partial` (a backup build that
 * could make only some), else an error.
 */
export function releaseManifest(dist, version, { notes = `Microtone ${version}.`, page, url, mirrors = () => [], partial = false, read = readFileSync } = {}) {
  const files = releaseFiles(version);
  const entry = (what) => {
    const { file, optional } = files[what];
    let signature;
    try {
      signature = read(join(dist, `${file}.sig`), "utf8").trim();
    } catch (err) {
      if ((partial || optional) && err.code === "ENOENT") return null;
      throw err;
    }
    const more = mirrors(file);
    return more.length ? { url: url(file), signature, mirrors: more } : { url: url(file), signature };
  };
  const win = entry("windows"), mac = entry("mac"), appimage = entry("appimage"), deb = entry("deb"), rpm = entry("rpm");
  const platforms = {};
  const put = (keys, e) => { if (e) for (const k of keys) platforms[k] = e; };
  put(["windows-x86_64", "windows-x86_64-nsis"], win);
  put(["windows-aarch64", "windows-aarch64-nsis"], entry("windowsArm"));
  put(["darwin-universal", "darwin-aarch64", "darwin-x86_64"], mac);
  put(["linux-x86_64", "linux-x86_64-appimage"], appimage);
  put(["linux-x86_64-deb"], deb);
  put(["linux-x86_64-rpm"], rpm);
  put(["linux-aarch64", "linux-aarch64-appimage"], entry("appimageArm"));
  put(["linux-aarch64-deb"], entry("debArm"));
  put(["linux-aarch64-rpm"], entry("rpmArm"));
  if (Object.keys(platforms).length === 0) throw new Error(`no signed update of ${version} in ${dist}`);
  return { version, notes, pub_date: new Date().toISOString(), page, platforms };
}

function main() {
  const [dist, version, tag, notes = `Microtone ${version}.`] = process.argv.slice(2);
  if (!dist || !version || !tag) {
    console.error("usage: release-manifest.js <dist> <version> <tag> [notes]");
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY || "Microtone-Project/Microtone.js";
  const releases = `https://github.com/${repo}/releases`;
  const manifest = releaseManifest(dist, version, {
    notes,
    page: `${releases}/tag/${tag}`,
    url: (file) => `${releases}/download/${tag}/${file}`,
  });
  writeFileSync(join(dist, "desktop.json"), JSON.stringify(manifest, null, 1));
  console.log(`desktop.json: ${version}, ${Object.keys(manifest.platforms).length} platforms, ${manifest.page}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
