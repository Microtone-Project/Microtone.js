// OpenMPT's player test suite as a regression gate (item 414).
//
// tools/openmpt-suite.js converts each of OpenMPT's test modules with our
// converter, plays it with our engine and compares it with libopenmpt's
// rendering; test/openmpt/results.json records each test's verdict. This test
// runs the suite again and fails when a test does WORSE than recorded: a
// converter or engine change that breaks a rule the suite pins. A test that
// does better is reported, not failed — record it with
// `node tools/openmpt-suite.js run --write` (and `… doc` for the page).
//
// Local-only, like the golden corpus: it needs the modules (fetched with
// `node tools/openmpt-suite.js fetch`, kept out of the repository —
// OPENMPT_TESTS or tsvm's reference_materials/openmpt-tests/), openmpt123 and
// python3. Without them it skips.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  SUITE_DIR, RESULTS, NOTES, FORMATS, RANK, JUDGE, ORIGINALS_AT, runSuite, recordOf, listTests, renderDoc, DOC, WORK_DIR, analyse, panLawOf, panGains,
  renderOurs, apartOf, compare, verdictOf, judged,
} from "../../tools/openmpt-suite.js";
import { runOriginals } from "../../tools/openmpt-originals.js";
import { SAMPLING_RATE } from "../../core/engine/constants.js";
import { makeIt, SQUARE } from "../fixtures/it.js";

const have = (cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
const suiteHere = existsSync(join(SUITE_DIR, "wiki", "IT.wiki")) &&
  have("openmpt123", ["--short-version"]) && have("python3", ["--version"]);
const ready = suiteHere && existsSync(RESULTS);
const recorded = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : null;
const originals = existsSync(ORIGINALS_AT) ? JSON.parse(readFileSync(ORIGINALS_AT, "utf8")) : null;
const notes = existsSync(NOTES) ? JSON.parse(readFileSync(NOTES, "utf8")) : {};

test("results.json records every test of the suite, and only those", { skip: !ready && "suite not fetched" }, async () => {
  const keys = (await listTests()).map((t) => `${t.format}/${t.name}`).sort();
  assert.deepEqual(Object.keys(recorded.tests).sort(), keys);
});

test("every note names a recorded test, a status, and a reason", { skip: !recorded && "no results.json yet" }, () => {
  for (const [key, n] of Object.entries(notes.tests ?? {})) {
    assert.ok(recorded.tests[key], `notes.json: ${key} is not a test`);
    assert.ok(["fails", "approximate", "deviation", "unimplemented", "fixed"].includes(n.status), `${key}: status ${n.status}`);
    if (n.status === "deviation") assert.ok(n.topic, `${key}: a deviation needs a topic, its label on the page`);
    assert.ok(typeof n.why === "string" && n.why.length > 20, `${key}: no reason`);
  }
  assert.ok(notes.deviation?.length > 20, "what a deviation is, for the page");
  for (const u of notes.unimplemented ?? []) {
    assert.ok(u.what && u.formats && u.why, "an unimplemented entry needs what, formats and why");
  }
});

test("originals.json judges the suite's tests, by programs it names", { skip: (!recorded || !originals) && "not recorded" }, () => {
  // All but those that turn on what the recorded program does not have.
  const beyond = notes.beyond.flatMap((b) => b.tests);
  assert.deepEqual(beyond.filter((k) => !recorded.tests[k] || originals.tests[k]), []);
  assert.deepEqual([...Object.keys(originals.tests), ...beyond].sort(), Object.keys(recorded.tests).sort());
  assert.equal(judged(beyond[0], recorded, originals), recorded.tests[beyond[0]], "libopenmpt decides those");
  for (const [key, r] of Object.entries(originals.tests)) {
    assert.ok(RANK[r.verdict] !== undefined, `${key}: ${r.verdict}`);
    assert.ok(r.error || originals.programs[r.program], `${key}: ${r.program} is not named`);
  }
});

test("OPENMPT_TEST_SUITE.md is the page results.json and notes.json make", { skip: !recorded && "no results.json yet" }, () => {
  assert.equal(readFileSync(DOC, "utf8"), renderDoc(recorded, notes, originals),
    "regenerate with: node tools/openmpt-suite.js doc");
});

test("lanes that cancel are judged by whether they cancel, a silence against a voice in full", () => {
  const N = SAMPLING_RATE, wave = (level, hz = 440) => Float32Array.from({ length: 2 * N }, (_, i) => level * Math.sin(2 * Math.PI * hz * (i >> 1) / SAMPLING_RATE));
  const squares = (level) => new Float32Array(2 * N).fill(level * level);       // two voices of 0.2, say, one by one
  const ours = (level, hz, apart) => { const a = analyse(wave(level, hz), N); if (apart) a.apart = apartOf(squares(apart), N); return a; };
  const verdict = (ref, own) => verdictOf(compare(ref, own, 0));
  // Leftovers of another colour, 26 and 34 dB under the voices.
  assert.equal(verdict(analyse(wave(0.01), N), ours(0.004, 3000, 0.2)), "pass");
  assert.equal(verdict(analyse(wave(0.01), N), ours(0.004, 3000)), "fail", "but for the voices' own level they are two sounds");
  // One that does not cancel in the original is no leftover, nor is one of ours.
  assert.equal(verdict(analyse(wave(0.2), N), ours(0.004, 440, 0.2)), "fail");
  assert.equal(verdict(analyse(wave(0.004), N), ours(0.2, 440, 0.2)), "fail");
  // Quiet against silent is as far apart as it is loud, not a cliff.
  const quiet = compare(analyse(new Float32Array(2 * N), N), ours(0.005, 440), 0).sides[0].levelErr;
  assert.ok(quiet > 0.5 && quiet < 2, `-49 dB against nothing: ${quiet}`);
});

// libopenmpt and the originals pan MOD and IT linearly, Taud at constant power,
// and the engine keeps its law (TODO 415): the harness renders ours with its
// voices at the other's law (panGains), from the engine's stem tap.
test("our voices are played at the reference's pan law, two hard-panned twins as two", { skip: !have("python3", ["--version"]) && "no python3" }, async () => {
  mkdirSync(WORK_DIR, { recursive: true });
  const work = mkdtempSync(join(WORK_DIR, "panlaw-"));
  try {
    const X = 24, sample = { data: SQUARE, loop: true, vol: 32, c5: 16726 };
    /** Both sides' levels, dB, of one held note a channel at IT's pans 0…64. */
    const levels = async (pans, law) => {
      const cells = pans.flatMap((p, ch) => [{ row: 0, ch, note: 60, smp: 1, cmd: X, info: Math.min(255, p * 4) }]);
      const src = join(work, "pan.it");
      writeFileSync(src, makeIt({ channels: 2, samples: [sample], patterns: [cells] }));
      const { pcm } = await renderOurs(src, "it", work, 1, law), a = analyse(pcm, pcm.length / 2);
      return a.sides.map((s) => s.db[50]);
    };
    const [centre] = await levels([32], "power"), full = centre + 20 * Math.log10(Math.SQRT2);    // the voice ahead of its pan
    const near = (got, gains, what) => got.forEach((db, c) => {
      const want = Math.max(-80, full + 20 * Math.log10(gains[c] + 1e-9));
      if (want > -50) assert.ok(Math.abs(db - want) < 0.02, `${what}, side ${c}: ${db.toFixed(2)} against ${want.toFixed(2)} dB`);
      else assert.ok(db < -45, `${what}, side ${c}: ${db.toFixed(2)} dB`);
    });
    const linear = (x) => [Math.SQRT2 * (1 - x), Math.SQRT2 * x];
    for (const p of [0, 8, 16, 32, 52]) near(await levels([p], "linear"), linear(p / 64), `a voice at ${p}`);
    // Two of the same, hard left (0) and hard right (255 of 256: a hair is left).
    near(await levels([0, 64], "linear"), [Math.SQRT2 * 257 / 256, Math.SQRT2 * 255 / 256], "twins, linear");
    const t = Math.PI * 255 / 512;
    near(await levels([0, 64], "power"), [1 + Math.cos(t), Math.sin(t)], "twins at our own law");
    // An XM's pan came through FT2's square root: linear is its square.
    const [l, r] = panGains("xm", "linear")(64);
    assert.ok(Math.abs(l / r - (Math.cos(Math.PI / 8) / Math.sin(Math.PI / 8)) ** 2) < 1e-9);
    assert.equal(panGains("xm", "power"), null);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("an XM's pan law goes by the tracker that wrote it, as libopenmpt's does", () => {
  const xm = (tracker, stored = null) => Buffer.concat([Buffer.from("Extended Module: ".padEnd(38)), Buffer.from(tracker.padEnd(20)),
    Buffer.alloc(300), stored === null ? Buffer.alloc(0) : Buffer.from([...Buffer.from(".MMP"), 4, 0, stored, 0, 0, 0])]);
  for (const [tracker, law] of [["FastTracker v2.00", "power"], ["MilkyTracker 1.02.00", "power"], ["OpenMPT 1.20.00.39", "linear"],
    ["OpenMPT 1.22.07.11", "linear"], ["OpenMPT 1.22.07.19", "power"], ["OpenMPT 1.23.01.00", "power"]]) {
    assert.equal(panLawOf("xm", xm(tracker)), law, tracker);
  }
  assert.equal(panLawOf("xm", xm("OpenMPT 1.22.07.19", 4)), "linear", "a stored mix level is read last");
  assert.equal(panLawOf("xm", xm("OpenMPT 1.20.00.39", 5)), "power");
  assert.equal(panLawOf("it", xm("FastTracker v2.00")), "linear");
});

test("the summary counts a fail where its note puts it", () => {
  const fail = (more) => ({ verdict: "fail", level: [9, 9], spectral: [0.5, 0.5], ...more });
  const tests = { "it/a.it": fail(), "it/b.it": fail(), "it/c.it": fail(), "it/d.it": fail({ random: true }), "it/e.it": { ...fail(), verdict: "approximate" } };
  const doc = renderDoc({ commit: "abc", date: "", libopenmpt: "", tests }, { deviation: "why", tests: {
    "it/b.it": { status: "unimplemented", why: "left out" }, "it/c.it": { status: "deviation", why: "another rule" },
    "it/d.it": { status: "approximate", why: "random" }, "it/e.it": { status: "unimplemented", why: "left out" } } });
  assert.match(doc, /\| Approximate \| Fails by design \| Fails by randomness \| Left unimplemented \| \*\*Fails\*\* \|/);
  assert.match(doc, /\| IT \| 5 \| 0 \| 1 \| 1 \| 1 \| 1 \| \*\*1\*\* \|/);
  assert.match(doc, /b\.it\) \| Fails, left unimplemented \|/);
});

for (const format of FORMATS) {
  // The judge of the format, where its recordings are here; else libopenmpt.
  const original = JUDGE[format] === "original" && originals && existsSync(join(SUITE_DIR, "originals", "index.json"));
  test(`no ${format.toUpperCase()} test does worse than recorded`, { skip: !ready && "suite not fetched", timeout: 600_000 }, async () => {
    const was = original ? originals.tests : recorded.tests;
    const now = original ? await runOriginals({ format })
      : Object.fromEntries((await runSuite({ format })).rows.map((r) => [`${r.format}/${r.name}`, recordOf(r)]));
    const worse = [], better = [];
    for (const [key, r] of Object.entries(now)) {
      if (!was[key] || r.random || recorded.tests[key]?.random) continue;   // the reference itself varies
      if (RANK[r.verdict] < RANK[was[key].verdict]) worse.push(`${key}: ${was[key].verdict} → ${r.verdict} ${JSON.stringify(r)}`);
      else if (RANK[r.verdict] > RANK[was[key].verdict]) better.push(`${key}: ${was[key].verdict} → ${r.verdict}`);
    }
    assert.ok(Object.keys(now).length > 10, "the suite ran");
    if (better.length) console.log(`better than recorded (record with --write):\n  ${better.join("\n  ")}`);
    assert.deepEqual(worse, [], "tests that regressed");
  });
}
