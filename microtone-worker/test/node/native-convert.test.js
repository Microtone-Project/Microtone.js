// The converters under the desktop app's own Python: native-convert.js and
// shellrun.py, over a shell played by Node (fixtures/shell-converter.js), make
// what the browser's worker makes of the same job — and give the job back to
// the worker when Python does not do it.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, openAsBlob } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, BNKBANK_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS,
  jobSpec, loadConverterRuntime, runConverter, warningsOf,
} from "../../src/convert/convert-core.js";
import { shellConverter } from "../../src/convert/native-convert.js";
import { parseTaud } from "../../core/format/taud-parse.js";
import { openTsar } from "../../core/format/tsar.js";
import { makeShell } from "../fixtures/shell-converter.js";
import { makeSfzLibrary } from "../fixtures/sfz.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";
import { IMS_BANK, IMS_SONG } from "../fixtures/ims.js";
import { makeLossyMod } from "../fixtures/lossymod.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const skip = spawnSync("python3", ["-c", "import numpy"]).status !== 0 && "needs python3 with numpy";
const corpus = root + "test/corpus/import/";

const shells = [];
const shell = (o) => { shells.push(makeShell(o)); return shells.at(-1); };
after(() => shells.forEach((s) => s.end()));

let runtime = null;
/** The job as the worker does it, under Pyodide. */
async function inWorker(m, onLog = null) {
  runtime ??= (async () => {
    const sources = {};
    for (const name of CONVERTER_SOURCES) sources[name] = readFileSync(root + "vendor/converters/" + name);
    for (const name of [SF2BANK_SOURCE, BNKBANK_SOURCE]) sources[name] = readFileSync(root + "src/convert/" + name);
    for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = readFileSync(root + path);
    for (const d of TSAR_DOCS) sources[d] = readFileSync(root + "assets/" + d);
    const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
    await py.loadPackage("numpy", { messageCallback: () => {} });
    return py;
  })();
  const py = await runtime;
  const spec = jobSpec(m);
  const inputs = [...spec.inputs];
  for (const f of spec.mount?.blobs ?? []) {
    inputs.push({ path: `${spec.mount.path}/${f.name}`, bytes: new Uint8Array(await f.data.arrayBuffer()) });
  }
  return runConverter(py, { ...spec, onLog, mount: null, inputs, read: spec.result === "archive" ? () => py.FS.readFile("/out.tsar") : null });
}

const sections = (bytes) => {
  const p = parseTaud(new Uint8Array(bytes));
  return { image: Buffer.from(p.sampleInstImage ?? []), patterns: p.patterns?.length,
           rest: JSON.stringify(p, (k, v) => (k === "sampleInstImage" ? undefined
             : ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") : v)) };
};
const same = (a, b, what) => assert.deepEqual(sections(a), sections(b), what);
const file = (bytes, name) => new File([bytes], name);

test("a module, an AdLib song and a soundfont's presets come out as the worker makes them", { skip }, async () => {
  const s = shell();
  const { run } = shellConverter("/api/convert", s.fetch);
  const said = [];
  for (const name of ["alternate past (31edo).mod", "milky.xm", "TUTE.IT"]) {
    const m = { t: "convert", fileName: name, bytes: new Uint8Array(readFileSync(corpus + name)) };
    const made = await run(m, { onStatus: (l) => said.push(l) });
    same(made.bytes, await inWorker(m), name);
  }
  assert.ok(said.includes("converting milky.xm…") && said.length > 20, "the converters' own lines arrive");
  assert.ok(!said.some((l) => /[\x01\x04]/.test(l)), "and none of the shell's words among them");
  const ims = { t: "convert", fileName: "song.ims", bytes: IMS_SONG, banks: [{ name: "a.bnk", bytes: IMS_BANK }] };
  same((await run(ims)).bytes, await inWorker(ims), "ims");

  const sf2 = new Uint8Array(makeStereoSf2());
  const list = { t: "sf2", mode: "list", bytes: sf2 };
  const presets = JSON.parse(Buffer.from((await run(list)).bytes).toString());
  assert.deepEqual(presets, JSON.parse(Buffer.from(await inWorker(list)).toString()));
  const build = { t: "sf2", mode: "build", bytes: sf2, selection: [[presets[0].bank, presets[0].program]], bpm: 140, stereo: true };
  same((await run(build)).bytes, await inWorker(build), "bank");
  assert.equal(s.jobs(), 0, "no job's folder is left");
});

test("what a module lost is reported alike by both, once, and forgotten by the next", { skip }, async () => {
  const s = shell();
  const { run } = shellConverter("/api/convert", s.fetch);
  const reports = async (convert, fileName, bytes) => {
    const said = [];
    await convert({ t: "convert", fileName, bytes }, (l) => said.push(l));
    return said.map(warningsOf).filter((w) => w !== null);
  };
  const native = (m, onStatus) => run(m, { onStatus });
  const lost = [[{ kind: "patterns", count: 1, of: [["#1", 1]] }, { kind: "jumps", count: 1, of: [] }]];
  for (const convert of [native, inWorker]) {
    assert.deepEqual(await reports(convert, "a.mod", makeLossyMod()), lost);
    assert.deepEqual(await reports(convert, "a.mod", makeLossyMod()), lost, "not added up in a Python that goes on");
    assert.deepEqual(await reports(convert, "milky.xm", new Uint8Array(readFileSync(corpus + "milky.xm"))), [[]]);
  }
});

test("a soundfont is read where it was picked, and its archive goes into the store", { skip }, async () => {
  const s = shell();
  const at = join(s.lay("Downloads", [{ path: "Two tones.sf2", bytes: new Uint8Array(makeStereoSf2()) }]), "Two tones.sf2");
  const { run } = shellConverter("/api/convert", s.fetch);
  const blob = await openAsBlob(at);
  const f = new File([blob], basename(at), { lastModified: Math.floor(statSync(at).mtimeMs) });
  const m = { t: "tsar", bytes: f, source: f.name, name: "Two tones" };
  const want = Buffer.from(await inWorker({ ...m, bytes: new Uint8Array(await f.arrayBuffer()) }));

  const steps = [];
  const sent = await run(m, { onProgress: (v, step) => steps.push([v, step?.step]) });   // not picked: sent
  assert.ok(want.equals(Buffer.from(sent.bytes)));
  assert.ok(s.log.includes("POST job/1?put=sf.sf2"));
  assert.deepEqual(steps[0], [0, "start"]);
  assert.ok(steps.at(-1)[0] === 1 && steps.some(([, step]) => step === "write"));

  s.pick(at);
  s.log.length = 0;
  const kept = await run({ ...m, store: true });
  assert.deepEqual(kept, { parts: [{ name: "Two tones", stored: "converting/Two tones.tsar" }] });
  assert.ok(!s.log.some((l) => l.includes("put=") || l.includes("get=")), "nothing of it passes through the page");
  assert.ok(want.equals(readFileSync(join(s.store, "converting", "Two tones.tsar"))));
});

test("a folder of instruments: where it was picked, or sent file by file", { skip }, async () => {
  const library = makeSfzLibrary();
  const files = library.map((f) => ({ path: f.path, file: file(f.bytes, basename(f.path)) }));
  const m = { t: "sfz", root: "Lib", name: "Lib", files, exs: false };
  const want = Buffer.from(await inWorker(m));

  const s = shell();
  const { run } = shellConverter("/api/convert", s.fetch);
  const sent = await run(m);
  assert.ok(want.equals(Buffer.from(sent.parts[0].bytes)));
  assert.equal(s.log.filter((l) => l.includes("put=sfz/Lib/")).length, files.length);

  const folder = join(s.lay("Music", [...library, { path: "Lib/Keys/._piano.sfz", bytes: new Uint8Array(82) },
                                      { path: "Lib/.trash/old.sfz", bytes: new TextEncoder().encode("<region> sample=x.wav") }]), "Lib");
  s.pick(folder);
  s.log.length = 0;
  const { parts } = await run({ ...m, store: true });
  assert.ok(!s.log.some((l) => l.includes("put=")));
  assert.ok(want.equals(readFileSync(join(s.store, parts[0].stored))), "hidden files are left alone, as the page leaves them");
  assert.deepEqual(readdirSync(join(s.store, "converting")), ["Lib.tsar"]);
});

test("a MIDI file through an archive of the library, read from the store", { skip }, async () => {
  const s = shell();
  const { run } = shellConverter("/api/convert", s.fetch);
  const sf2 = new Uint8Array(makeStereoSf2());
  await run({ t: "tsar", bytes: sf2, source: "a.sf2", name: "a", store: true });
  const archive = readFileSync(join(s.store, "converting", "a.tsar"));
  const bytes = new Uint8Array(readFileSync(corpus + "M_E1M1.mid"));
  const place = { store: "soundfonts", path: "converting/a.tsar" };
  s.log.length = 0;
  const made = await run({ t: "convert", fileName: "a.mid", bytes,
                           tsar: { name: "a", blob: null, place, fetchBlob: () => assert.fail("the archive is not fetched") } });
  const sent = await run({ t: "convert", fileName: "a.mid", bytes, tsar: { name: "a", blob: null, fetchBlob: async () => new Blob([archive]) } });
  assert.deepEqual(s.log.filter((l) => l.includes("put=")).map((l) => l.replace(/job\/\d+/, "job")),
    ["POST job?put=in.mid", "POST job?put=in.mid", "POST job?put=tsar/library.tsar"]);
  assert.deepEqual(made.programs, sent.programs);
  assert.ok(made.programs.length > 0 && (await openTsar(new Blob([archive]))).programs.length > 0);
  const want = await inWorker({ t: "convert", fileName: "a.mid", bytes, tsar: { blob: new Blob([archive]) } });
  same(made.bytes, want, "through the store");
  same(sent.bytes, want, "sent");
});

test("a converter's refusal is its own words", { skip }, async () => {
  const s = shell();
  const { run } = shellConverter("/api/convert", s.fetch);
  const bad = { t: "convert", fileName: "x.xm", bytes: new Uint8Array(100) };
  const theirs = await inWorker(bad).then(() => null, (e) => e.message);
  assert.match(theirs, /^error: /);
  await assert.rejects(run(bad), (e) => e.message === theirs);
  const lone = [{ path: "Lib/a.sfz", file: file("<region> sample=../../elsewhere/x.wav", "a.sfz") }];
  await assert.rejects(run({ t: "sfz", root: "Lib", name: "Lib", files: lone }), { message: "error: samples outside the folder: ../../elsewhere" });
  assert.equal(s.jobs(), 0);
});

test("without its Python the job goes back to the worker", { skip }, async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const m = { t: "convert", fileName: "milky.xm", bytes: new Uint8Array(readFileSync(corpus + "milky.xm")) };
    assert.equal(await shellConverter(null, () => assert.fail("nothing to ask")).run(m), null);

    const none = shell({ program: () => ["false", []] });           // it does not start: never asked again
    const dead = shellConverter("/api/convert", none.fetch);
    assert.equal(await dead.run(m), null);
    const asked = none.log.length;
    assert.equal(await dead.run(m), null);
    assert.equal(none.log.length, asked);

    const crash = shell({ program: () => ["sh", ["-c", "printf '\\001{\"ready\":\"3\"}\\n'; kill -SEGV $$"]] });
    const falls = shellConverter("/api/convert", crash.fetch);      // it crashes on this one: the next may do
    assert.equal(await falls.run(m), null);
    const before = crash.log.length;
    assert.equal(await falls.run(m), null);
    assert.ok(crash.log.length > before);

    const refuses = shellConverter("/api/convert", async () => new Response("no", { status: 500 }));
    assert.equal(await refuses.run(m), null);
    assert.equal(none.jobs() + crash.jobs(), 0);
  } finally {
    console.warn = warn;
  }
});

test("cancelling ends the process before the page goes on", { skip }, async () => {
  const s = shell({ program: () => ["sh", ["-c", "printf '\\001{\"ready\":\"3\"}\\nprogress 0.5\\n'; exec sleep 60"]] });
  const { run } = shellConverter("/api/convert", s.fetch);
  const stop = new AbortController();
  const job = run({ t: "tsar", bytes: new Uint8Array(4), source: "a.sf2", name: "a", store: true },
    { signal: stop.signal, onProgress: (v) => { if (v === 0.5) stop.abort(); } });
  await assert.rejects(job, (e) => e.name === "AbortError");
  assert.equal(s.jobs(), 0);
  assert.equal(s.log.at(-1), "DELETE job/1");
  assert.ok(!existsSync(join(s.store, "converting", "a.tsar")));
});
