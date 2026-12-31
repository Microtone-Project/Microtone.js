#!/usr/bin/env node
// The desktop releases on the CDN (item 423): Cloudflare R2 behind
// https://cdn.microtone.cc, mirrored to https://build.microtone.cc — where
// installed copies (5.4.1 on) find their updates (src/updater.h,
// server/desktop-update.js) and where every download a person makes comes
// from.
//
//   node desktop-qt/tools/cdn-publish.js release <dist> <version> [--notes T] [--to S] [--partial]
//   node desktop-qt/tools/cdn-publish.js preview <dist> <version> [--notes T] [--to S] [--partial]
//   node desktop-qt/tools/cdn-publish.js check   <dist> <version> [--to S] [--from URL]
//   node desktop-qt/tools/cdn-publish.js mirror  <dir> [--from URL] [--archive DIR]
//
// THE LAYOUT, the same on the CDN and on its mirror (only the host differs):
//
//   desktop/stable.json          the stable channel's manifest: the newest
//                                release's desktop.json (written LAST, so no
//                                copy is offered a release half there)
//   desktop/preview.json         the preview channel's (published by hand)
//   desktop/versions.json        what is kept: [{version, files}], newest first
//   desktop/<version>/…          a release: the files, their .sig, desktop.json,
//                                SHA256SUMS and index.html (the manifest's
//                                `page`: where a copy that does not update
//                                itself sends a person)
//   desktop/preview/…            the preview's, replaced whole each time
//
// Only the two newest releases are kept (`KEEP`); the mirror's archive keeps
// every one (the backup machine's, out of this tree).
//
// STORES (`--to`): `s3` (the default) is R2 through the AWS CLI —
// R2_BUCKET, R2_ENDPOINT (https://<account>.r2.cloudflarestorage.com) and
// the AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY of an R2 API token;
// `dir:<path>` is a folder (the mirror's, a test's).
//
// `check` asks, before a version is marked released, whether it is all there:
// the STORE decides (stable.json is this version's, and every file it names
// is there, whole), and the public address is asked as well. A 403 from that
// one is a warning, not a failure: Cloudflare turns GitHub's runners away there
// (6.0.0, 2026-12-29: 403 to both, 200 elsewhere at the same time; by all
// signs its bot check, which covers the whole zone), and that says nothing
// about the release. Any other wrong answer, a 404 or an older manifest,
// still fails.
//
// `mirror` copies what the CDN keeps into <dir> over plain HTTPS (no keys),
// each file checked against its release's SHA256SUMS, then removes from <dir>
// the releases the CDN no longer keeps; with --archive, every release is also
// copied (never removed) into <archive>/<version>/.
//
// Node only, no dependencies (the repository's rule).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { releaseFiles, releaseManifest } from "./release-manifest.js";

export const CDN = "https://cdn.microtone.cc";
export const MIRROR = "https://build.microtone.cc";
export const PREFIX = "desktop";
export const KEEP = 2;

const IMMUTABLE = "public, max-age=31536000, immutable";
const FRESH = "no-cache";

export const contentType = (name) =>
  name.endsWith(".exe") ? "application/vnd.microsoft.portable-executable"
    : name.endsWith(".dmg") ? "application/x-apple-diskimage"
      : name.endsWith(".tar.gz") ? "application/gzip"
        : name.endsWith(".AppImage") ? "application/vnd.appimage"
          : name.endsWith(".deb") ? "application/vnd.debian.binary-package"
            : name.endsWith(".rpm") ? "application/x-rpm"
              : name.endsWith(".json") ? "application/json"
                : name.endsWith(".html") ? "text/html; charset=utf-8"
                  : "text/plain; charset=utf-8";

/** x.y.z[-pre]: is `a` newer than `b`? (as the updater judges: Updater::newer) */
export function newer(a, b) {
  const form = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
  const ma = form.exec(a), mb = form.exec(b);
  if (!ma || !mb) return false;
  for (let i = 1; i <= 3; i++) if (Number(ma[i]) !== Number(mb[i])) return Number(ma[i]) > Number(mb[i]);
  if (!ma[4] || !mb[4]) return !ma[4] && !!mb[4];
  return ma[4] > mb[4];
}
export const isVersion = (s) => /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(s);
export const byNewest = (list) => [...list].sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0));

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const size = (n) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MiB` : `${Math.ceil(n / 1024)} KiB`);

/** The page a release's manifest names: what is in it, for a person. */
export function indexPage(version, entries, { preview = false } = {}) {
  const rows = entries.map(({ file, label, bytes, sum }) =>
    `<tr><td><a href="${escapeHtml(file)}">${escapeHtml(label)}</a><br><code>${escapeHtml(file)}</code></td>` +
    `<td>${size(bytes)}</td><td><code class="sum">${sum}</code></td></tr>`).join("\n");
  const title = preview ? `Microtone ${version} — desktop preview` : `Microtone ${version}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { max-width: 60rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
table { border-collapse: collapse; width: 100%; }
td, th { text-align: left; vertical-align: top; padding: .5rem .75rem .5rem 0; border-bottom: 1px solid color-mix(in srgb, currentColor 20%, transparent); }
code { font-size: .85em; }
.sum { word-break: break-all; opacity: .7; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p>${preview ? "A preview of the next Microtone desktop app, for testing. Copies of it update from here." :
    "The Microtone desktop app. Installed copies update themselves; these are the files they update from."}
What changed: <a href="https://microtone.cc/docs.html#patchnotes">the patch notes</a>.</p>
<table>
<thead><tr><th>File</th><th>Size</th><th>SHA-256</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p>Each update carries a <code>.sig</code> beside it: the app installs nothing its signature does not vouch for.</p>
</body>
</html>
`;
}

// ── stores ──

/** R2 through the AWS CLI. */
export function s3Store({ bucket = process.env.R2_BUCKET, endpoint = process.env.R2_ENDPOINT, run = spawnSync } = {}) {
  if (!bucket || !endpoint) throw new Error("the s3 store needs R2_BUCKET and R2_ENDPOINT (and the AWS_* keys of an R2 token)");
  const env = {
    ...process.env, AWS_DEFAULT_REGION: process.env.AWS_DEFAULT_REGION || "auto",
    // R2 answers the checksums the newer CLIs send by default only in part.
    AWS_REQUEST_CHECKSUM_CALCULATION: "when_required", AWS_RESPONSE_CHECKSUM_VALIDATION: "when_required",
  };
  const aws = (args, { quiet = false } = {}) => {
    const r = run("aws", [...args, "--endpoint-url", endpoint], { env, encoding: "utf8", stdio: ["ignore", "pipe", quiet ? "pipe" : "inherit"] });
    return r;
  };
  const must = (args) => {
    const r = aws(args);
    if (r.status !== 0) throw new Error(`aws ${args.slice(0, 2).join(" ")} failed (${r.status}): ${r.stdout ?? ""}`);
    return r.stdout;
  };
  return {
    name: `s3://${bucket}`,
    put(key, path, { cacheControl }) {
      must(["s3", "cp", path, `s3://${bucket}/${key}`, "--no-progress", "--only-show-errors",
        "--content-type", contentType(key), "--cache-control", cacheControl]);
    },
    /** The names directly under `prefix/`: folders (with no slash) and files. */
    list(prefix) {
      const out = must(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", `${prefix}/`, "--delimiter", "/", "--output", "json"]);
      const j = out.trim() ? JSON.parse(out) : {};
      return [...(j.CommonPrefixes ?? []).map((p) => p.Prefix.slice(prefix.length + 1, -1)),
        ...(j.Contents ?? []).map((c) => c.Key.slice(prefix.length + 1))];
    },
    /** The files directly under `prefix/`, each with its size in bytes. */
    sizes(prefix) {
      const out = must(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", `${prefix}/`, "--delimiter", "/", "--output", "json"]);
      return new Map(((out.trim() ? JSON.parse(out) : {}).Contents ?? []).map((c) => [c.Key.slice(prefix.length + 1), c.Size]));
    },
    text(key) { return must(["s3", "cp", `s3://${bucket}/${key}`, "-", "--only-show-errors"]); },
    removeFolder(prefix) { must(["s3", "rm", `s3://${bucket}/${prefix}/`, "--recursive", "--only-show-errors"]); },
    remove(key) { must(["s3", "rm", `s3://${bucket}/${key}`, "--only-show-errors"]); },
  };
}

/** A folder, laid out as the CDN is (the mirror's; a test's). */
export function dirStore(root) {
  return {
    name: root,
    put(key, path) {
      const to = join(root, key);
      mkdirSync(dirname(to), { recursive: true });
      const part = `${to}.part`;
      copyFileSync(path, part);
      renameSync(part, to);
    },
    list(prefix) { try { return readdirSync(join(root, prefix)); } catch { return []; } },
    sizes(prefix) { return new Map(this.list(prefix).map((n) => [n, statSync(join(root, prefix, n)).size])); },
    text(key) { return readFileSync(join(root, key), "utf8"); },
    removeFolder(prefix) { rmSync(join(root, prefix), { recursive: true, force: true }); },
    remove(key) { rmSync(join(root, key), { force: true }); },
  };
}

export function storeOf(spec) {
  if (!spec || spec === "s3") return s3Store();
  if (spec.startsWith("dir:")) return dirStore(spec.slice(4));
  throw new Error(`unknown store ${spec} (s3, dir:<path>)`);
}

// ── publishing ──

/** What of a release is in <dist>: [{what, file, label, bytes, sum, sig}]. */
function present(dist, version, { partial }) {
  const out = [];
  for (const [what, { file, sig, label, optional }] of Object.entries(releaseFiles(version))) {
    const path = join(dist, file);
    if (!existsSync(path)) {
      if (partial || optional) continue;
      throw new Error(`${file} is not in ${dist}`);
    }
    if (sig && !existsSync(`${path}.sig`)) throw new Error(`${file} has no signature beside it`);
    out.push({ what, file, label, bytes: statSync(path).size, sum: sha256(path), sig });
  }
  return out;
}

/**
 * Put a release (or the preview) into the store. Order: the files, then the
 * release's own manifest, sums and page, then the channel's manifest, then
 * versions.json, and last the pruning — so at every moment what a manifest
 * names is there.
 */
export function publish(store, dist, version, { channel = "stable", notes, partial = false, cdn = CDN, mirror = MIRROR, log = console.log, work = dist } = {}) {
  const preview = channel === "preview";
  if (!isVersion(version)) throw new Error(`${version} is not a version`);
  const folder = preview ? `${PREFIX}/preview` : `${PREFIX}/${version}`;
  const entries = present(dist, version, { partial });
  const manifest = releaseManifest(dist, version, {
    notes: notes ?? (preview ? "A preview of the next Microtone desktop app."
      : `Microtone ${version}. What changed: https://microtone.cc/docs.html#patchnotes`),
    page: `${cdn}/${folder}/index.html`,
    url: (file) => `${cdn}/${folder}/${file}`,
    mirrors: (file) => (mirror ? [`${mirror}/${folder}/${file}`] : []),
    partial,
  });

  const made = join(work, `.cdn-${preview ? "preview" : version}`);
  mkdirSync(made, { recursive: true });
  const write = (name, text) => { const p = join(made, name); writeFileSync(p, text); return p; };
  const manifestFile = write("desktop.json", JSON.stringify(manifest, null, 1) + "\n");
  const sumsFile = write("SHA256SUMS", entries.map((e) => `${e.sum}  ${e.file}\n`).join(""));
  const pageFile = write("index.html", indexPage(version, entries, { preview }));

  // A preview's files are replaced whole: what the last one had and this one
  // does not goes, after the channel's manifest no longer names it.
  const before = preview ? store.list(folder) : [];

  for (const e of entries) {
    store.put(`${folder}/${e.file}`, join(dist, e.file), { cacheControl: preview ? FRESH : IMMUTABLE });
    if (e.sig) store.put(`${folder}/${e.file}.sig`, join(dist, `${e.file}.sig`), { cacheControl: preview ? FRESH : IMMUTABLE });
    log(`  ${folder}/${e.file}`);
  }
  store.put(`${folder}/desktop.json`, manifestFile, { cacheControl: FRESH });
  store.put(`${folder}/SHA256SUMS`, sumsFile, { cacheControl: FRESH });
  store.put(`${folder}/index.html`, pageFile, { cacheControl: FRESH });
  store.put(`${PREFIX}/${preview ? "preview" : "stable"}.json`, manifestFile, { cacheControl: FRESH });
  log(`${PREFIX}/${preview ? "preview" : "stable"}.json → ${version} (${Object.keys(manifest.platforms).length} platform keys)`);

  if (preview) {
    const now = new Set([...entries.flatMap((e) => (e.sig ? [e.file, `${e.file}.sig`] : [e.file])), "desktop.json", "SHA256SUMS", "index.html"]);
    for (const name of before) if (!now.has(name)) { store.remove(`${folder}/${name}`); log(`  removed ${folder}/${name}`); }
    return { manifest, kept: null, removed: [] };
  }

  // What is kept: the newest KEEP releases — never this one's older
  // neighbour in place of it (a re-run of an old version keeps the newest).
  const versions = byNewest(new Set([...store.list(PREFIX).filter(isVersion), version]));
  const kept = versions.slice(0, KEEP);
  if (!kept.includes(version)) log(`note: ${version} is older than the ${KEEP} kept; stable.json was set to it all the same`);
  const listing = kept.map((v) => ({
    version: v,
    files: v === version ? [...entries.flatMap((e) => (e.sig ? [e.file, `${e.file}.sig`] : [e.file])), "desktop.json", "SHA256SUMS", "index.html"]
      : store.list(`${PREFIX}/${v}`).filter((n) => !n.endsWith(".part")),
  }));
  store.put(`${PREFIX}/versions.json`, write("versions.json", JSON.stringify(listing, null, 1) + "\n"), { cacheControl: FRESH });
  const removed = versions.slice(KEEP).filter((v) => v !== version);
  for (const v of removed) { store.removeFolder(`${PREFIX}/${v}`); log(`removed ${PREFIX}/${v}`); }
  return { manifest, kept, removed };
}

// ── the check ──

/** A public address, asked until it answers well: {res} or, where Cloudflare
 *  refuses this machine (asking again does not help), {refused}. */
async function askPublic(url, { method = "GET", ask, tries, wait }) {
  let wrong = "";
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, wait * 2 ** (i - 1)));
    try {
      const res = await ask(url, { method, cache: "no-store", headers: { "user-agent": "microtone-release-check" }, signal: AbortSignal.timeout(20000) });
      if (res.ok) return { res };
      if (res.status === 403) {
        const said = ["cf-mitigated", "cf-ray"].filter((h) => res.headers.get(h)).map((h) => `${h}: ${res.headers.get(h)}`);
        return { refused: `${url} answered 403${said.length ? ` (${said.join(", ")})` : ""}` };
      }
      wrong = String(res.status);
    } catch (err) { wrong = String(err?.cause?.message ?? err?.message ?? err); }
  }
  throw new Error(`${url}: ${wrong}`);
}

/**
 * Is `version` released whole? Throws where it is not; returns {files, refused},
 * `refused` saying how the public address turned this machine away, or null.
 */
export async function check(store, dist, version, { cdn = CDN, log = console.log, ask = fetch, tries = 5, wait = 1000 } = {}) {
  const folder = `${PREFIX}/${version}`;
  const manifest = JSON.parse(store.text(`${PREFIX}/stable.json`));
  if (manifest.version !== version) throw new Error(`${store.name} offers ${manifest.version}, not ${version}`);
  const there = store.sizes(folder);
  const files = present(dist, version, { partial: false }).flatMap((e) => (e.sig ? [e.file, `${e.file}.sig`] : [e.file]));
  for (const file of files) {
    const want = statSync(join(dist, file)).size;
    if (!there.has(file)) throw new Error(`${folder}/${file} is not in ${store.name}`);
    if (there.get(file) !== want) throw new Error(`${folder}/${file} is ${there.get(file)} bytes in ${store.name}, not ${want}`);
  }
  const urls = [...new Set(Object.values(manifest.platforms).map((p) => p.url))];
  for (const url of urls) {
    const name = url.startsWith(`${CDN}/${folder}/`) ? url.slice(`${CDN}/${folder}/`.length) : null;
    if (!name || !files.includes(name)) throw new Error(`stable.json names ${url}, which is not a file of ${version}`);
  }
  log(`${store.name}: stable.json is ${version}'s, and its ${files.length} files are there, whole`);

  const opts = { ask, tries, wait };
  const first = await askPublic(`${cdn}/${PREFIX}/stable.json`, opts);
  if (first.refused) return { files, refused: first.refused };
  const live = await first.res.json();
  if (live.version !== version) throw new Error(`${cdn} offers ${live.version}, not ${version}`);
  for (const url of urls) {
    const { refused } = await askPublic(url.replace(CDN, cdn), { ...opts, method: "HEAD" });
    if (refused) return { files, refused };
    log(`there: ${url}`);
  }
  return { files, refused: null };
}

// ── the mirror ──

async function fetchBytes(url) {
  const res = await fetch(url, { headers: { "user-agent": "microtone-mirror" }, cache: "no-store" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Copy what the CDN keeps into <dir> (laid out as the CDN is), checked against
 * each release's SHA256SUMS; then drop from <dir> the releases the CDN no
 * longer keeps. A release already whole in <dir> is not fetched again. With
 * `archive`, every release is copied into <archive>/<version>/ as well and
 * never removed from there. Nothing is removed unless the CDN answered whole.
 */
export async function mirror(dir, { from = CDN, archive = null, log = console.log, get = fetchBytes } = {}) {
  const base = `${from}/${PREFIX}`;
  const listing = JSON.parse((await get(`${base}/versions.json`)).toString("utf8"));
  if (!Array.isArray(listing) || listing.length === 0 || !listing.every((r) => isVersion(r.version) && Array.isArray(r.files))) {
    throw new Error("versions.json is not a list of releases: nothing changed");
  }
  const local = dirStore(dir);
  const fetched = [];
  const tmp = join(dir, ".mirror-tmp");
  mkdirSync(tmp, { recursive: true });
  const take = async (key, bytes) => { const p = join(tmp, key.replaceAll("/", "_")); writeFileSync(p, bytes); return p; };

  for (const { version, files } of listing) {
    const sums = new Map((await get(`${base}/${version}/SHA256SUMS`)).toString("utf8").trim().split("\n")
      .map((l) => /^([0-9a-f]{64}) {2}(.+)$/.exec(l)).filter(Boolean).map((m) => [m[2], m[1]]));
    for (const name of files) {
      const key = `${PREFIX}/${version}/${name}`;
      const here = join(dir, key);
      const want = sums.get(name);
      if (want && existsSync(here) && sha256(here) === want) continue;  // whole already
      if (!want && existsSync(here) && !/^(desktop\.json|index\.html|SHA256SUMS)$/.test(name)) continue;  // a .sig: kept
      const bytes = await get(`${base}/${version}/${name}`);
      if (want && createHash("sha256").update(bytes).digest("hex") !== want) throw new Error(`${key} does not match its SHA256SUMS: nothing removed`);
      local.put(key, await take(key, bytes));
      fetched.push(key);
      log(`  ${key}`);
    }
    if (archive) {
      for (const name of files) {
        const to = join(archive, version, name);
        const here = join(dir, PREFIX, version, name);
        if (existsSync(to) && statSync(to).size === statSync(here).size && sha256(to) === sha256(here)) continue;
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(here, `${to}.part`);
        renameSync(`${to}.part`, to);
      }
    }
  }
  // The channels last, so the mirror never names a file it does not have.
  for (const name of ["versions.json", "stable.json", "preview.json"]) {
    let bytes;
    try { bytes = await get(`${base}/${name}`); } catch (err) {
      if (name === "preview.json" && /: 404$/.test(err.message)) continue;
      throw err;
    }
    if (name === "preview.json") {
      // The preview's files, by its own sums (fetched only when changed);
      // what the last preview had and this one does not goes.
      const folder = `${PREFIX}/preview`;
      const sumsBytes = await get(`${base}/preview/SHA256SUMS`);
      const sums = sumsBytes.toString("utf8").trim().split("\n").map((l) => /^([0-9a-f]{64}) {2}(.+)$/.exec(l)).filter(Boolean);
      const now = new Set(["desktop.json", "SHA256SUMS", "index.html"]);
      for (const [, want, file] of sums) {
        now.add(file);
        const here = join(dir, folder, file);
        if (!(existsSync(here) && sha256(here) === want)) {
          const bytes = await get(`${base}/preview/${file}`);
          if (createHash("sha256").update(bytes).digest("hex") !== want) throw new Error(`${folder}/${file} does not match its SHA256SUMS`);
          local.put(`${folder}/${file}`, await take(`${folder}/${file}`, bytes));
          fetched.push(`${folder}/${file}`);
        }
        let sig = null;
        try { sig = await get(`${base}/preview/${file}.sig`); } catch (err) { if (!/: 404$/.test(err.message)) throw err; }
        if (sig) { now.add(`${file}.sig`); local.put(`${folder}/${file}.sig`, await take(`${folder}/${file}.sig`, sig)); }
      }
      local.put(`${folder}/SHA256SUMS`, await take(`${folder}/SHA256SUMS`, sumsBytes));
      for (const n of ["desktop.json", "index.html"]) local.put(`${folder}/${n}`, await take(`${folder}/${n}`, await get(`${base}/preview/${n}`)));
      for (const n of local.list(folder)) if (!now.has(n)) local.remove(`${folder}/${n}`);
    }
    local.put(`${PREFIX}/${name}`, await take(name, bytes));
  }
  rmSync(tmp, { recursive: true, force: true });
  const keep = new Set(listing.map((r) => r.version));
  const removed = local.list(PREFIX).filter((v) => isVersion(v) && !keep.has(v));
  for (const v of removed) { local.removeFolder(`${PREFIX}/${v}`); log(`removed ${PREFIX}/${v}`); }
  return { fetched, removed, kept: [...keep] };
}

// ── the command line ──

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback = null) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
  const flag = (name) => args.includes(`--${name}`);
  const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && !["--partial"].includes(args[i - 1])));
  const [command, a, b] = positional;
  if (command === "release" || command === "preview") {
    if (!a || !b) throw new Error(`usage: cdn-publish.js ${command} <dist> <version> [--notes T] [--to s3|dir:<path>] [--partial]`);
    const store = storeOf(opt("to", "s3"));
    console.log(`${command} ${b} → ${store.name}`);
    const { kept, removed } = publish(store, a, b, { channel: command === "preview" ? "preview" : "stable", notes: opt("notes") ?? undefined, partial: flag("partial") });
    if (kept) console.log(`kept: ${kept.join(", ")}${removed.length ? `; removed: ${removed.join(", ")}` : ""}`);
  } else if (command === "check") {
    if (!a || !b) throw new Error("usage: cdn-publish.js check <dist> <version> [--to s3|dir:<path>] [--from URL]");
    const { refused } = await check(storeOf(opt("to", "s3")), a, b, { cdn: opt("from", CDN) });
    if (refused) {
      const text = `The release is on the CDN, but its public address could not be tried from here: ${refused}. ` +
        "Cloudflare's Security Events say which rule it was; a copy on a network it distrusts would be refused too.";
      console.log(process.env.GITHUB_ACTIONS ? `::warning title=The CDN refused the runner::${text}` : `warning: ${text}`);
    }
  } else if (command === "mirror") {
    if (!a) throw new Error("usage: cdn-publish.js mirror <dir> [--from URL] [--archive DIR]");
    const { fetched, removed, kept } = await mirror(a, { from: opt("from", CDN), archive: opt("archive") });
    console.log(`mirror: ${kept.join(", ")} kept; ${fetched.length} files fetched; ${removed.length ? `removed ${removed.join(", ")}` : "nothing removed"}`);
  } else {
    console.error("usage: cdn-publish.js release|preview|check <dist> <version> … | mirror <dir> …");
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
