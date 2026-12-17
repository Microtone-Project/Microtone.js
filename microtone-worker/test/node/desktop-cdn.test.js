// The desktop releases on the CDN (desktop-qt/tools/cdn-publish.js, item 423):
// the layout installed copies and the mirror read, what is kept, the order
// things are put in, and the mirror's copy of it all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CDN, KEEP, MIRROR, byNewest, contentType, dirStore, mirror, newer, publish, s3Store,
} from "../../../desktop-qt/tools/cdn-publish.js";
import { releaseFiles } from "../../../desktop-qt/tools/release-manifest.js";

const tools = fileURLToPath(new URL("../../../desktop-qt/tools/", import.meta.url));
const scratch = () => mkdtempSync(join(tmpdir(), "microtone-cdn-"));
const quiet = () => {};

/** A release's files as CI leaves them in dist/, each update with a .sig. */
function dist(version, { only = null } = {}) {
  const dir = scratch();
  for (const [what, { file, sig }] of Object.entries(releaseFiles(version))) {
    if (only && !only.includes(what)) continue;
    writeFileSync(join(dir, file), `${what} of ${version}\n`);
    if (sig) writeFileSync(join(dir, `${file}.sig`), `sig of ${file}`);
  }
  return dir;
}
const json = (root, key) => JSON.parse(readFileSync(join(root, key), "utf8"));

test("versions compare as the updater compares them", () => {
  assert.ok(newer("5.10.0", "5.9.9"));
  assert.ok(newer("5.4.1", "5.4.1-rc1"));
  assert.ok(!newer("5.4.1", "5.4.1"));
  assert.deepEqual(byNewest(["5.4.1", "5.10.0", "5.5.0", "4.99.99"]), ["5.10.0", "5.5.0", "5.4.1", "4.99.99"]);
});

test("a release: its files, a manifest on the CDN with the mirror, sums and a page; stable.json names it", () => {
  const root = scratch();
  const { manifest } = publish(dirStore(root), dist("5.4.1"), "5.4.1", { log: quiet });
  const folder = join(root, "desktop/5.4.1");
  for (const { file, sig } of Object.values(releaseFiles("5.4.1"))) {
    assert.ok(existsSync(join(folder, file)), file);
    assert.equal(existsSync(join(folder, `${file}.sig`)), sig, `${file}.sig`);
  }
  assert.deepEqual(json(root, "desktop/stable.json"), manifest);
  assert.deepEqual(json(root, "desktop/5.4.1/desktop.json"), manifest);
  // The keys the updater (and Tauri's) look for, as the GitHub manifest has them.
  assert.deepEqual(Object.keys(manifest.platforms), ["windows-x86_64", "windows-x86_64-nsis", "darwin-universal",
    "darwin-aarch64", "darwin-x86_64", "linux-x86_64", "linux-x86_64-appimage", "linux-x86_64-deb", "linux-x86_64-rpm"]);
  const win = manifest.platforms["windows-x86_64"];
  assert.equal(win.url, `${CDN}/desktop/5.4.1/Microtone-5.4.1-windows-x64-setup.exe`);
  assert.deepEqual(win.mirrors, [`${MIRROR}/desktop/5.4.1/Microtone-5.4.1-windows-x64-setup.exe`]);
  assert.equal(win.signature, "sig of Microtone-5.4.1-windows-x64-setup.exe");
  assert.equal(manifest.page, `${CDN}/desktop/5.4.1/index.html`);
  const sums = readFileSync(join(folder, "SHA256SUMS"), "utf8");
  const exe = readFileSync(join(folder, "Microtone-5.4.1-windows-x64-setup.exe"));
  assert.match(sums, new RegExp(`^${createHash("sha256").update(exe).digest("hex")}  Microtone-5\\.4\\.1-windows-x64-setup\\.exe$`, "m"));
  assert.equal(sums.trim().split("\n").length, 6);  // the six files, not their signatures
  const page = readFileSync(join(folder, "index.html"), "utf8");
  assert.match(page, /<a href="Microtone-5\.4\.1-macos\.dmg">/);
  assert.match(page, /docs\.html#patchnotes/);
  assert.deepEqual(json(root, "desktop/versions.json").map((r) => r.version), ["5.4.1"]);
});

test(`only the ${KEEP} newest releases are kept, whatever order they came in`, () => {
  const root = scratch();
  const store = dirStore(root);
  for (const v of ["5.4.1", "5.5.0", "5.4.2", "5.6.0"]) publish(store, dist(v), v, { log: quiet });
  assert.deepEqual(readdirSync(join(root, "desktop")).filter((n) => /^\d/.test(n)).sort(), ["5.5.0", "5.6.0"]);
  assert.equal(json(root, "desktop/stable.json").version, "5.6.0");
  const listing = json(root, "desktop/versions.json");
  assert.deepEqual(listing.map((r) => r.version), ["5.6.0", "5.5.0"]);
  assert.ok(listing[1].files.includes("Microtone-5.5.0-linux-amd64.deb.sig"));
  assert.ok(listing[1].files.includes("desktop.json"));
});

test("the order: files before their manifest, the channel after, the pruning last", () => {
  const root = scratch();
  const real = dirStore(root);
  const seen = [];
  const store = { ...real, put: (k, p, o) => { seen.push(`put ${k}`); real.put(k, p, o); }, removeFolder: (k) => { seen.push(`rm ${k}`); real.removeFolder(k); } };
  for (const v of ["5.4.1", "5.5.0"]) publish(real, dist(v), v, { log: quiet });
  publish(store, dist("5.6.0"), "5.6.0", { log: quiet });
  const at = (s) => seen.indexOf(s);
  const lastFile = Math.max(...seen.filter((s) => /Microtone-5\.6\.0/.test(s)).map(at));
  assert.ok(lastFile < at("put desktop/5.6.0/desktop.json"));
  assert.ok(at("put desktop/5.6.0/desktop.json") < at("put desktop/stable.json"));
  assert.ok(at("put desktop/stable.json") < at("put desktop/versions.json"));
  assert.equal(seen.at(-1), "rm desktop/5.4.1");
});

test("a missing file stops a release; --partial publishes what there is (a backup build: Linux only)", () => {
  const root = scratch();
  assert.throws(() => publish(dirStore(root), dist("5.6.0", { only: ["appimage", "deb", "rpm"] }), "5.6.0", { log: quiet }), /is not in/);
  assert.ok(!existsSync(join(root, "desktop/stable.json")));
  const { manifest } = publish(dirStore(root), dist("5.6.0", { only: ["appimage", "deb", "rpm"] }), "5.6.0", { partial: true, log: quiet });
  assert.deepEqual(Object.keys(manifest.platforms), ["linux-x86_64", "linux-x86_64-appimage", "linux-x86_64-deb", "linux-x86_64-rpm"]);
  // An update with no signature never goes out.
  const unsigned = dist("5.6.1");
  const sig = join(unsigned, "Microtone-5.6.1-linux-amd64.deb.sig");
  writeFileSync(sig, "");
  spawnSync("mv", [sig, `${sig}.away`]);
  assert.throws(() => publish(dirStore(root), unsigned, "5.6.1", { log: quiet }), /has no signature beside it/);
  assert.equal(json(root, "desktop/stable.json").version, "5.6.0");
});

test("the preview: its own folder and channel, replaced whole, never touching the releases", () => {
  const root = scratch();
  const store = dirStore(root);
  publish(store, dist("5.4.1"), "5.4.1", { log: quiet });
  publish(store, dist("5.5.0"), "5.5.0", { channel: "preview", log: quiet });
  publish(store, dist("5.5.1"), "5.5.1", { channel: "preview", log: quiet });
  const preview = readdirSync(join(root, "desktop/preview"));
  assert.ok(preview.includes("Microtone-5.5.1-linux-x86_64.AppImage"));
  assert.ok(!preview.some((n) => n.includes("5.5.0")), preview);
  const m = json(root, "desktop/preview.json");
  assert.equal(m.version, "5.5.1");
  assert.equal(m.platforms["linux-x86_64-deb"].url, `${CDN}/desktop/preview/Microtone-5.5.1-linux-amd64.deb`);
  assert.equal(json(root, "desktop/stable.json").version, "5.4.1");
  assert.deepEqual(json(root, "desktop/versions.json").map((r) => r.version), ["5.4.1"]);
});

test("R2 through the AWS CLI: content types, caching, the endpoint, listing", () => {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    if (args[1] === "list-objects-v2") {
      return { status: 0, stdout: JSON.stringify({ CommonPrefixes: [{ Prefix: "desktop/5.4.1/" }, { Prefix: "desktop/preview/" }], Contents: [{ Key: "desktop/stable.json" }] }) };
    }
    return { status: 0, stdout: "" };
  };
  const store = s3Store({ bucket: "microtone", endpoint: "https://acc.r2.cloudflarestorage.com", run });
  publish(store, dist("5.5.0"), "5.5.0", { log: quiet });
  const put = (key) => calls.find((c) => c.args[0] === "s3" && c.args[1] === "cp" && c.args[3] === `s3://microtone/${key}`)?.args;
  const exe = put("desktop/5.5.0/Microtone-5.5.0-windows-x64-setup.exe");
  assert.equal(exe[exe.indexOf("--content-type") + 1], "application/vnd.microsoft.portable-executable");
  assert.match(exe[exe.indexOf("--cache-control") + 1], /immutable/);
  assert.equal(exe.at(-1), "https://acc.r2.cloudflarestorage.com");
  const stable = put("desktop/stable.json");
  assert.equal(stable[stable.indexOf("--cache-control") + 1], "no-cache");
  assert.equal(stable[stable.indexOf("--content-type") + 1], "application/json");
  assert.equal(calls[0].env.AWS_DEFAULT_REGION, process.env.AWS_DEFAULT_REGION || "auto");
  assert.equal(calls[0].env.AWS_REQUEST_CHECKSUM_CALCULATION, "when_required");
  // 5.4.1 and 5.5.0 kept: nothing removed.
  assert.ok(!calls.some((c) => c.args[1] === "rm"));
  assert.equal(contentType("x.AppImage"), "application/vnd.appimage");
  assert.throws(() => s3Store({ bucket: "", endpoint: "" }), /R2_BUCKET/);
});

test("the mirror: what the CDN keeps, checked; an archive of everything; nothing removed on a bad answer", async () => {
  const cdn = scratch();
  const store = dirStore(cdn);
  let corrupt = null;
  const server = createServer((req, res) => {
    const path = join(cdn, decodeURIComponent(req.url.split("?")[0]));
    if (!existsSync(path)) { res.writeHead(404); res.end(); return; }
    let body = readFileSync(path);
    if (corrupt && req.url.endsWith(corrupt)) body = Buffer.concat([body, Buffer.from("!")]);
    res.writeHead(200); res.end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const from = `http://127.0.0.1:${server.address().port}`;
  try {
    const here = scratch(), archive = scratch();
    for (const v of ["5.4.1", "5.5.0"]) publish(store, dist(v), v, { log: quiet });
    publish(store, dist("5.6.0-rc1"), "5.6.0-rc1", { channel: "preview", log: quiet });
    let r = await mirror(here, { from, archive, log: quiet });
    assert.deepEqual(r.kept, ["5.5.0", "5.4.1"]);
    assert.deepEqual(readFileSync(join(here, "desktop/stable.json")), readFileSync(join(cdn, "desktop/stable.json")));
    assert.ok(existsSync(join(here, "desktop/5.4.1/Microtone-5.4.1-macos.dmg")));
    assert.ok(existsSync(join(here, "desktop/preview/Microtone-5.6.0-rc1-linux-amd64.deb.sig")));
    assert.ok(existsSync(join(archive, "5.4.1/Microtone-5.4.1-linux-x86_64.rpm.sig")));

    // Again: nothing to fetch but what may change.
    r = await mirror(here, { from, archive, log: quiet });
    assert.ok(r.fetched.every((k) => /(desktop\.json|index\.html|SHA256SUMS)$/.test(k)), r.fetched);

    // A newer release: the oldest leaves the mirror, never the archive.
    publish(store, dist("5.6.0"), "5.6.0", { log: quiet });
    r = await mirror(here, { from, archive, log: quiet });
    assert.deepEqual(r.removed, ["5.4.1"]);
    assert.ok(!existsSync(join(here, "desktop/5.4.1")));
    assert.ok(existsSync(join(archive, "5.4.1/Microtone-5.4.1-macos.dmg")));
    assert.ok(existsSync(join(archive, "5.6.0/desktop.json")));

    // A file the CDN serves wrong: the run stops, and nothing is removed.
    publish(store, dist("5.7.0"), "5.7.0", { log: quiet });
    corrupt = "Microtone-5.7.0-macos.dmg";
    await assert.rejects(mirror(here, { from, archive, log: quiet }), /does not match its SHA256SUMS/);
    assert.ok(existsSync(join(here, "desktop/5.5.0")), "5.5.0 stays until the CDN answers whole");
    assert.equal(json(here, "desktop/stable.json").version, "5.6.0");
    corrupt = null;
    r = await mirror(here, { from, archive, log: quiet });
    assert.deepEqual(r.removed, ["5.5.0"]);
    assert.equal(json(here, "desktop/stable.json").version, "5.7.0");
  } finally {
    server.close();
  }
});

test("the GitHub manifest (the bridge) is what it was", () => {
  const d = dist("5.4.1");
  const r = spawnSync(process.execPath, [join(tools, "release-manifest.js"), d, "5.4.1", "v5.4.1", "notes"], {
    encoding: "utf8", env: { ...process.env, GITHUB_REPOSITORY: "Microtone-Project/Microtone.js" },
  });
  assert.equal(r.status, 0, r.stderr);
  const m = json(d, "desktop.json");
  assert.equal(m.page, "https://github.com/Microtone-Project/Microtone.js/releases/tag/v5.4.1");
  assert.deepEqual(m.platforms["linux-x86_64-rpm"], {
    url: "https://github.com/Microtone-Project/Microtone.js/releases/download/v5.4.1/Microtone-5.4.1-linux-x86_64.rpm",
    signature: "sig of Microtone-5.4.1-linux-x86_64.rpm",
  });
  assert.equal(Object.keys(m.platforms).length, 9);
});

test("the command line publishes into a folder", () => {
  const root = scratch();
  const r = spawnSync(process.execPath, [join(tools, "cdn-publish.js"), "release", dist("5.4.1"), "5.4.1", "--to", `dir:${root}`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(json(root, "desktop/stable.json").version, "5.4.1");
});
