#!/usr/bin/env node
// A release's downloads onto the Gumroad product (item 423), from CI:
//
//   GUMROAD_ACCESS_TOKEN=… GUMROAD_PRODUCT_ID=… node desktop-qt/tools/storefront-gumroad.js <dist> <version> [--dry-run]
//
// Gumroad's API v2 (its source: github.com/antiwork/gumroad,
// app/controllers/api/v2/files_controller.rb and links_controller.rb, read
// 2026-12-17): each file goes up through POST /v2/files/presign (S3 multipart
// parts of 100 MiB, each PUT to its presigned address), POST
// /v2/files/complete → its file_url; then PUT /v2/products/:id with `files`,
// which REPLACES the product's files whole — so the files already there that
// are not a Microtone release ("Microtone x.y.z — …") are carried by their
// ids, and the last release's are dropped. The token is an OAuth application's
// access token with the edit_products scope (gumroad.com → Settings →
// Advanced → Applications).
//
// Node only, no dependencies (the repository's rule).
import { openSync, readSync, closeSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { releaseFiles } from "./release-manifest.js";

export const API = "https://api.gumroad.com/v2";
export const PART = 100 * 1024 * 1024;  // the server's PART_SIZE (100.megabytes)

/** What a buyer downloads: the installers and packages, not the updates' own
 *  forms — and of the optional ones, those `has(file)` says this release has. */
export function storeFiles(version, has = () => true) {
  const f = releaseFiles(version);
  return ["windows", "windowsArm", "dmg", "appimage", "deb", "rpm", "appimageArm", "debArm", "rpmArm"].map((what) => f[what])
    .filter(({ file, optional }) => !optional || has(file))
    .map(({ file, label }) => ({ file, display: `Microtone ${version} — ${label}` }));
}
/** A file a release of ours put on the product. */
export const ours = (name) => /^Microtone \d+\.\d+\.\d+/.test(name ?? "");

export function gumroad({ token, fetchImpl = fetch, log = console.log } = {}) {
  if (!token) throw new Error("GUMROAD_ACCESS_TOKEN is not set");
  const call = async (method, path, body) => {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let j;
    try { j = JSON.parse(text); } catch { j = null; }
    if (!res.ok || !j || j.success === false) throw new Error(`${method} ${path}: ${res.status} ${j?.message ?? j?.error ?? text.slice(0, 200)}`);
    return j;
  };

  /** One file up; → its file_url. */
  async function upload(path, filename) {
    const size = statSync(path).size;
    const { upload_id, key, parts } = await call("POST", "/files/presign", { filename, file_size: size });
    try {
      const done = [];
      const fd = openSync(path, "r");
      try {
        for (const { part_number, presigned_url } of parts) {
          const start = (part_number - 1) * PART;
          const length = Math.min(PART, size - start);
          const buf = Buffer.alloc(length);
          readSync(fd, buf, 0, length, start);
          const res = await fetchImpl(presigned_url, { method: "PUT", body: buf });
          if (!res.ok) throw new Error(`part ${part_number} of ${filename}: ${res.status}`);
          const etag = res.headers.get("etag");
          if (!etag) throw new Error(`part ${part_number} of ${filename}: no ETag`);
          done.push({ part_number, etag });
        }
      } finally {
        closeSync(fd);
      }
      const { file_url } = await call("POST", "/files/complete", { upload_id, key, parts: done });
      log(`  ${filename}: ${parts.length} part(s) up`);
      return file_url;
    } catch (err) {
      await call("POST", "/files/abort", { upload_id, key }).catch(() => {});
      throw err;
    }
  }

  /** The release's files onto the product, in place of the last release's. */
  async function release(productId, dist, version, { dryRun = false } = {}) {
    const { product } = await call("GET", `/products/${encodeURIComponent(productId)}`);
    const kept = (product?.files ?? []).filter((f) => !ours(f.name)).map((f) => ({ id: f.id }));
    const dropped = (product?.files ?? []).filter((f) => ours(f.name)).map((f) => f.name);
    const files = storeFiles(version, (file) => existsSync(join(dist, file)));
    for (const { file } of files) statSync(join(dist, file));  // all there before anything goes up
    if (dryRun) return { kept, dropped, files };
    const added = [];
    for (const { file, display } of files) added.push({ url: await upload(join(dist, file), file), display_name: display });
    await call("PUT", `/products/${encodeURIComponent(productId)}`, { files: [...kept, ...added] });
    return { kept, dropped, files };
  }
  return { call, upload, release };
}

async function main() {
  const args = process.argv.slice(2);
  const [dist, version] = args.filter((a) => !a.startsWith("--"));
  if (!dist || !version) {
    console.error("usage: storefront-gumroad.js <dist> <version> [--dry-run]");
    process.exit(2);
  }
  const productId = process.env.GUMROAD_PRODUCT_ID;
  if (!productId) throw new Error("GUMROAD_PRODUCT_ID is not set");
  const g = gumroad({ token: process.env.GUMROAD_ACCESS_TOKEN });
  const { kept, dropped, files } = await g.release(productId, dist, version, { dryRun: args.includes("--dry-run") });
  console.log(`Gumroad ${productId}: ${files.length} file(s) of ${version}${dropped.length ? `, in place of ${dropped.join(", ")}` : ""}` +
    `${kept.length ? `; ${kept.length} other file(s) kept` : ""}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
