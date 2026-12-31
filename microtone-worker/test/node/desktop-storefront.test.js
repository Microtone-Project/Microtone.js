// A release onto the Gumroad product (desktop-qt/tools/storefront-gumroad.js,
// item 423), against a stand-in of Gumroad's API v2 as its source has it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, gumroad, ours, storeFiles } from "../../../desktop-qt/tools/storefront-gumroad.js";
import { releaseFiles } from "../../../desktop-qt/tools/release-manifest.js";

function dist(version) {
  const dir = mkdtempSync(join(tmpdir(), "microtone-gumroad-"));
  for (const { file } of Object.values(releaseFiles(version))) writeFileSync(join(dir, file), `${file}\n`);
  return dir;
}

/** Gumroad, as far as the tool uses it. */
function standIn(files) {
  const calls = [];
  const uploaded = new Map();
  let n = 0;
  const reply = (status, body, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  const fetchImpl = async (url, init) => {
    const body = init.body && !(init.body instanceof Buffer) ? JSON.parse(init.body) : init.body;
    calls.push({ url, method: init.method, body, auth: init.headers?.authorization });
    if (url.startsWith("https://s3.invalid/")) {
      uploaded.set(url, body);
      return reply(200, "", { etag: `"etag-${url.split("/").pop()}"` });
    }
    const path = url.slice(API.length);
    if (path === "/files/presign") {
      const key = `attachments/seller/${++n}/original/${body.filename}`;
      return reply(200, { success: true, upload_id: `up${n}`, key, file_url: `https://files.invalid/${key}`,
        parts: [{ part_number: 1, presigned_url: `https://s3.invalid/${n}/1` }] });
    }
    if (path === "/files/complete") return reply(200, { success: true, file_url: `https://files.invalid/${body.key}` });
    if (path === "/files/abort") return reply(200, { success: true, status: "accepted" });
    if (path === "/products/prod1" && init.method === "GET") return reply(200, { success: true, product: { files } });
    if (path === "/products/prod1" && init.method === "PUT") return reply(200, { success: true, product: {} });
    return reply(404, { success: false, message: "not found" });
  };
  return { calls, uploaded, fetchImpl };
}

test("the installers and packages go up, and replace the last release's; the product's other files stay", async () => {
  const g = standIn([
    { id: "a", name: "Microtone 5.4.1 — Windows 10 and later, installer" },
    { id: "b", name: "Read me first.pdf" },
    { id: "c", name: "Microtone 5.4.1 — Linux, AppImage" },
  ]);
  const { release } = gumroad({ token: "tok", fetchImpl: g.fetchImpl, log: () => {} });
  const r = await release("prod1", dist("5.5.0"), "5.5.0");
  assert.deepEqual(r.dropped, ["Microtone 5.4.1 — Windows 10 and later, installer", "Microtone 5.4.1 — Linux, AppImage"]);
  assert.ok(g.calls.every((c) => c.url.startsWith("https://s3.invalid/") || c.auth === "Bearer tok"));
  const presigned = g.calls.filter((c) => c.url.endsWith("/files/presign")).map((c) => c.body.filename);
  assert.deepEqual(presigned, ["Microtone-5.5.0-windows-x64-setup.exe", "Microtone-5.5.0-windows-arm64-setup.exe", "Microtone-5.5.0-macos.dmg",
    "Microtone-5.5.0-linux-x86_64.AppImage", "Microtone-5.5.0-linux-amd64.deb", "Microtone-5.5.0-linux-x86_64.rpm",
    "Microtone-5.5.0-linux-aarch64.AppImage", "Microtone-5.5.0-linux-arm64.deb", "Microtone-5.5.0-linux-aarch64.rpm"]);
  const complete = g.calls.find((c) => c.url.endsWith("/files/complete")).body;
  assert.deepEqual(complete.parts, [{ part_number: 1, etag: '"etag-1"' }]);
  assert.equal(String(g.uploaded.get("https://s3.invalid/1/1")), "Microtone-5.5.0-windows-x64-setup.exe\n");
  const put = g.calls.find((c) => c.method === "PUT" && c.url.endsWith("/products/prod1")).body;
  assert.deepEqual(put.files[0], { id: "b" });
  assert.equal(put.files.length, 10);
  assert.deepEqual(put.files[1], { url: "https://files.invalid/attachments/seller/1/original/Microtone-5.5.0-windows-x64-setup.exe",
    display_name: "Microtone 5.5.0 — Windows 10 and later, installer" });
  assert.ok(put.files.slice(1).every((f) => ours(f.display_name)));
});

test("a release without its ARM64 packages goes up without them", async () => {
  const g = standIn([]), d = dist("6.1.0");
  for (const { file, optional } of Object.values(releaseFiles("6.1.0"))) if (optional) unlinkSync(join(d, file));
  const { files } = await gumroad({ token: "tok", fetchImpl: g.fetchImpl, log: () => {} }).release("prod1", d, "6.1.0");
  assert.equal(files.length, 5);
  assert.ok(files.every(({ display }) => !display.includes("ARM64")));
});

test("a missing file stops it before anything goes up; a failed part aborts its upload", async () => {
  const g = standIn([]);
  const { release } = gumroad({ token: "tok", fetchImpl: g.fetchImpl, log: () => {} });
  const d = dist("5.5.0");
  await assert.rejects(release("prod1", d, "5.6.0"), /ENOENT/);
  assert.ok(!g.calls.some((c) => c.url.endsWith("/files/presign")));
  const failing = async (url, init) => (url.startsWith("https://s3.invalid/") ? new Response("", { status: 403 }) : g.fetchImpl(url, init));
  const broken = gumroad({ token: "tok", fetchImpl: failing, log: () => {} });
  await assert.rejects(broken.upload(join(d, storeFiles("5.5.0")[0].file), "x.exe"), /part 1 of x\.exe: 403/);
  assert.ok(g.calls.some((c) => c.url.endsWith("/files/abort")));
  assert.throws(() => gumroad({ token: "" }), /GUMROAD_ACCESS_TOKEN/);
});
