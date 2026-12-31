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
  CDN, KEEP, MIRROR, byNewest, check, contentType, dirStore, mirror, newer, publish, s3Store,
} from "../../../desktop-qt/tools/cdn-publish.js";
import { releaseFiles } from "../../../desktop-qt/tools/release-manifest.js";

const tools = fileURLToPath(new URL("../../../desktop-qt/tools/", import.meta.url));
const scratch = () => mkdtempSync(join(tmpdir(), "microtone-cdn-"));
const quiet = () => {};

/** A release's files as CI leaves them in dist/, each update with a .sig. */
function dist(version, { only = null, without = [] } = {}) {
  const dir = scratch();
  for (const [what, { file, sig }] of Object.entries(releaseFiles(version))) {
    if ((only && !only.includes(what)) || without.includes(what)) continue;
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
  assert.deepEqual(Object.keys(manifest.platforms), ["windows-x86_64", "windows-x86_64-nsis", "windows-aarch64", "windows-aarch64-nsis", "darwin-universal",
    "darwin-aarch64", "darwin-x86_64", "linux-x86_64", "linux-x86_64-appimage", "linux-x86_64-deb", "linux-x86_64-rpm",
    "linux-aarch64", "linux-aarch64-appimage", "linux-aarch64-deb", "linux-aarch64-rpm"]);
  const win = manifest.platforms["windows-x86_64"];
  assert.equal(win.url, `${CDN}/desktop/5.4.1/Microtone-5.4.1-windows-x64-setup.exe`);
  assert.deepEqual(win.mirrors, [`${MIRROR}/desktop/5.4.1/Microtone-5.4.1-windows-x64-setup.exe`]);
  assert.equal(win.signature, "sig of Microtone-5.4.1-windows-x64-setup.exe");
  assert.equal(manifest.page, `${CDN}/desktop/5.4.1/index.html`);
  const sums = readFileSync(join(folder, "SHA256SUMS"), "utf8");
  const exe = readFileSync(join(folder, "Microtone-5.4.1-windows-x64-setup.exe"));
  assert.match(sums, new RegExp(`^${createHash("sha256").update(exe).digest("hex")}  Microtone-5\\.4\\.1-windows-x64-setup\\.exe$`, "m"));
  assert.equal(sums.trim().split("\n").length, 10);  // the ten files, not their signatures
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

test("a release goes out without the ARM64 packages, and says nothing of them; never without the others", async () => {
  const root = scratch(), arm = ["windowsArm", "appimageArm", "debArm", "rpmArm"];
  const d = dist("6.1.0", { without: arm });
  const { manifest } = publish(dirStore(root), d, "6.1.0", { log: quiet });
  assert.ok(!Object.keys(manifest.platforms).some((k) => /^(linux|windows)-aarch64/.test(k)), "an ARM64 copy is offered nothing, not another processor's file");
  assert.equal(Object.keys(manifest.platforms).length, 9);
  assert.ok(!readFileSync(join(root, "desktop/6.1.0/index.html"), "utf8").includes("ARM64"));
  const { files } = await check(dirStore(root), d, "6.1.0", { log: quiet, ask: async () => new Response(null, { status: 403 }) });
  assert.equal(files.length, 11);
  // There, but not signed: a mistake, not an absence.
  const unsigned = dist("6.1.1");
  const sig = join(unsigned, "Microtone-6.1.1-linux-aarch64.rpm.sig");
  spawnSync("mv", [sig, `${sig}.away`]);
  assert.throws(() => publish(dirStore(root), unsigned, "6.1.1", { log: quiet }), /aarch64\.rpm has no signature beside it/);
  for (const [what, { optional }] of Object.entries(releaseFiles("6.1.2"))) {
    assert.equal(!!optional, arm.includes(what), what);
    if (!optional) assert.throws(() => publish(dirStore(root), dist("6.1.2", { without: [what] }), "6.1.2", { log: quiet }), /is not in/);
  }
});

test("each processor's copies ask for that processor's files, under the names the manifest has", () => {
  const updater = readFileSync(join(tools, "../src/updater.cpp"), "utf8");
  const arm = /#if defined\(Q_PROCESSOR_ARM_64\)\nconst QString kLinux = QStringLiteral\("([^"]+)"\);\n#else\nconst QString kLinux = QStringLiteral\("([^"]+)"\);/.exec(updater);
  assert.deepEqual(arm?.slice(1), ["linux-aarch64", "linux-x86_64"]);
  assert.equal(updater.split('"linux-').length, 3, "no Linux key is written out anywhere else");
  const win = /#if defined\(Q_PROCESSOR_ARM_64\)\nconst QString kWindows = QStringLiteral\("([^"]+)"\);\n#else\nconst QString kWindows = QStringLiteral\("([^"]+)"\);/.exec(updater);
  assert.deepEqual(win?.slice(1), ["windows-aarch64", "windows-x86_64"]);
  assert.equal(updater.split('"windows-').length, 3, "no Windows key is written out anywhere else");
  const { platforms } = publish(dirStore(scratch()), dist("6.1.0"), "6.1.0", { log: quiet }).manifest;
  for (const [cpu, names] of [["linux-aarch64", /-linux-(aarch64|arm64)\./], ["linux-x86_64", /-linux-(x86_64|amd64)\./]]) {
    for (const kind of ["", "-appimage", "-deb", "-rpm"]) assert.match(platforms[cpu + kind].url, names, cpu + kind);
  }
  for (const [cpu, name] of [["windows-aarch64", /-windows-arm64-setup\.exe$/], ["windows-x86_64", /-windows-x64-setup\.exe$/]]) {
    for (const kind of ["", "-nsis"]) assert.match(platforms[cpu + kind].url, name, cpu + kind);
  }
});

test("the workflow: ARM64 holds no release up, and stays out of them until it is said to be ready", () => {
  const workflow = readFileSync(new URL("../../../.github/workflows/desktop-qt.yml", import.meta.url), "utf8");
  const job = (name) => new RegExp(`^  ${name}:\\n[\\s\\S]*?(?=^  \\S|$(?![\\s\\S]))`, "m").exec(workflow)[0];
  assert.match(workflow, /^ {2}ARM64_RELEASED: "(true|false)"$/m);
  assert.match(workflow, /^ {2}WINDOWS_ARM64_RELEASED: "(true|false)"$/m);
  assert.match(job("windows"), /continue-on-error: \$\{\{ matrix\.arch == 'arm64' \}\}/);
  for (const name of ["linux", "linux-newer"]) assert.match(job(name), /continue-on-error: \$\{\{ matrix\.arch == 'aarch64' \}\}/, name);
  for (const name of ["release", "storefronts"]) {
    const steps = job(name);
    const gate = steps.indexOf("if: env.ARM64_RELEASED != 'true'\n        run: rm -f dist/*-linux-aarch64.* dist/*-linux-arm64.*");
    const windows = steps.indexOf("if: env.WINDOWS_ARM64_RELEASED != 'true'\n        run: rm -f dist/*-windows-arm64-setup.exe*");
    for (const at of [gate, windows]) {
      assert.ok(at > steps.indexOf("actions/download-artifact") && at < steps.indexOf(name === "release" ? "Publish on the CDN" : "name: itch.io"), name);
    }
  }
  assert.ok(!job("publish-preview").includes("ARM64"), "a preview always has them");
});

test("the workflow: the ARM64 Windows app is built, named and packaged as itself", () => {
  const workflow = readFileSync(new URL("../../../.github/workflows/desktop-qt.yml", import.meta.url), "utf8");
  const windows = /^ {2}windows:\n[\s\S]*?(?=^ {2}\S)/m.exec(workflow)[0];
  // Left out, the compiler is the x64 one on an ARM64 machine too.
  assert.match(windows, /ilammy\/msvc-dev-cmd@v1\n {8}with:\n {10}arch: \$\{\{ matrix\.arch \}\}/);
  assert.match(windows, /- arch: arm64\n {12}runner: windows-11-arm\n {12}qt-host: windows_arm64\n {12}qt-arch: win64_msvc2022_arm64\n {12}nsis: \/DARM64\n/);
  assert.doesNotMatch(windows, /windows-x64|\\x64/, "a name of one processor's outside the matrix");
  assert.match(readFileSync(join(tools, "../installer/microtone.nsi"), "utf8"), /!ifdef ARM64\n {2}\$\{IfNot\} \$\{IsNativeARM64\}/);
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

test("the check: the bucket decides; a 403 from the public address is a warning, anything else wrong is not", async () => {
  const root = scratch(), d = dist("6.0.0");
  const store = dirStore(root);
  publish(store, d, "6.0.0", { log: quiet });
  const asked = [];
  const answers = (over = () => null) => async (url, { method }) => {
    asked.push(`${method} ${url}`);
    const path = join(root, new URL(url).pathname);
    return over(url) ?? (existsSync(path) ? new Response(method === "HEAD" ? null : readFileSync(path)) : new Response(null, { status: 404 }));
  };
  const run = (ask, version = "6.0.0", from = d) => check(store, from, version, { log: quiet, ask, tries: 3, wait: 1 });

  // All well: the manifest and each of its files asked for, once.
  assert.equal((await run(answers())).refused, null);
  assert.equal(asked[0], `GET ${CDN}/desktop/stable.json`);
  assert.equal(asked.length, 10);  // nine updates; the .dmg is no update
  assert.ok(asked.slice(1).every((a) => a.startsWith(`HEAD ${CDN}/desktop/6.0.0/Microtone-6.0.0-`)));

  // Cloudflare refuses the machine: said, not failed, and not asked again.
  asked.length = 0;
  const challenge = () => new Response("Just a moment...", { status: 403, headers: { "cf-mitigated": "challenge", "cf-ray": "abc-SEA" } });
  assert.match((await run(answers(challenge))).refused, /stable\.json answered 403 \(cf-mitigated: challenge, cf-ray: abc-SEA\)/);
  assert.equal(asked.length, 1);
  assert.match((await run(answers((u) => (u.endsWith(".deb") ? challenge() : null)))).refused, /\.deb answered 403/);

  // A file the public address does not have, an old manifest, a server down.
  asked.length = 0;
  await assert.rejects(run(answers((u) => (u.endsWith(".exe") ? new Response(null, { status: 404 }) : null))), /setup\.exe: 404/);
  assert.equal(asked.filter((a) => a.endsWith(".exe")).length, 3);
  await assert.rejects(run(answers((u) => (u.endsWith("stable.json") ? Response.json({ version: "5.4.2" }) : null))), /offers 5\.4\.2, not 6\.0\.0/);
  await assert.rejects(run(async () => { throw new Error("no route"); }), /no route/);
  let n = 0;
  assert.equal((await run(answers(() => (n++ ? null : new Response(null, { status: 502 }))))).refused, null);

  // The bucket itself wrong: a failure, whatever the public address says.
  await assert.rejects(run(answers(challenge), "6.0.1", dist("6.0.1")), /offers 6\.0\.0, not 6\.0\.1/);
  const deb = join(root, "desktop/6.0.0/Microtone-6.0.0-linux-amd64.deb");
  const whole = readFileSync(deb);
  writeFileSync(deb, "half");
  await assert.rejects(run(answers(challenge)), /amd64\.deb is 4 bytes in .*, not \d+/);
  spawnSync("mv", [deb, `${deb}.away`]);
  await assert.rejects(run(answers(challenge)), /amd64\.deb is not in/);
  writeFileSync(deb, whole);
  assert.ok((await run(answers(challenge))).refused);
});

test("the check reads R2 through the AWS CLI, and the workflow runs it with the bucket's keys", async () => {
  const root = scratch(), d = dist("6.0.0");
  const local = dirStore(root);
  publish(local, d, "6.0.0", { log: quiet });
  const calls = [];
  const run = (cmd, args) => {
    calls.push(args);
    if (args[1] === "list-objects-v2") {
      const prefix = args[args.indexOf("--prefix") + 1];
      return { status: 0, stdout: JSON.stringify({ Contents: [...local.sizes(prefix.slice(0, -1))].map(([n, Size]) => ({ Key: prefix + n, Size })) }) };
    }
    return { status: 0, stdout: local.text(args[2].replace("s3://microtone/", "")) };
  };
  const store = s3Store({ bucket: "microtone", endpoint: "https://acc.r2.cloudflarestorage.com", run });
  const { files, refused } = await check(store, d, "6.0.0", { log: quiet, ask: async () => new Response(null, { status: 403 }) });
  assert.equal(files.length, 19);
  assert.match(refused, /answered 403$/);
  assert.deepEqual(calls[0].slice(0, 4), ["s3", "cp", "s3://microtone/desktop/stable.json", "-"]);
  assert.ok(calls.every((c) => c.at(-1) === "https://acc.r2.cloudflarestorage.com"));

  const workflow = readFileSync(new URL("../../../.github/workflows/desktop-qt.yml", import.meta.url), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: The CDN answers with it"), workflow.indexOf("- name: The bridge for the Tauri"));
  assert.match(step, /cdn-publish\.js check dist "\$VERSION"/);
  for (const key of ["R2_BUCKET", "R2_ENDPOINT", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) assert.match(step, new RegExp(`${key}: \\$\\{\\{`));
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
  assert.equal(Object.keys(m.platforms).length, 15);
});

test("the command line publishes into a folder", () => {
  const root = scratch();
  const r = spawnSync(process.execPath, [join(tools, "cdn-publish.js"), "release", dist("5.4.1"), "5.4.1", "--to", `dir:${root}`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(json(root, "desktop/stable.json").version, "5.4.1");
});
