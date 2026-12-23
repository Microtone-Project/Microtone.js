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
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  SUITE_DIR, RESULTS, NOTES, FORMATS, RANK, JUDGE, ORIGINALS_AT, runSuite, recordOf, listTests, renderDoc, DOC, analyse, panLawOf,
} from "../../tools/openmpt-suite.js";
import { runOriginals } from "../../tools/openmpt-originals.js";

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
    assert.ok(typeof n.why === "string" && n.why.length > 20, `${key}: no reason`);
  }
  assert.ok(notes.deviation?.length > 20, "what a deviation is, for the page");
  for (const u of notes.unimplemented ?? []) {
    assert.ok(u.what && u.formats && u.why, "an unimplemented entry needs what, formats and why");
  }
});

test("originals.json judges the suite's tests, by programs it names", { skip: (!recorded || !originals) && "not recorded" }, () => {
  assert.deepEqual(Object.keys(originals.tests).sort(), Object.keys(recorded.tests).sort());
  for (const [key, r] of Object.entries(originals.tests)) {
    assert.ok(RANK[r.verdict] !== undefined, `${key}: ${r.verdict}`);
    assert.ok(r.error || originals.programs[r.program], `${key}: ${r.program} is not named`);
  }
});

test("OPENMPT_TEST_SUITE.md is the page results.json and notes.json make", { skip: !recorded && "no results.json yet" }, () => {
  assert.equal(readFileSync(DOC, "utf8"), renderDoc(recorded, notes, originals),
    "regenerate with: node tools/openmpt-suite.js doc");
});

// libopenmpt pans MOD, S3M and IT linearly, Taud at constant power, and the
// engine keeps its law (TODO 415): the harness reads a linear render as the
// same voices at constant power, band by band, normalised at the centre.
test("a linearly panned render reads as the same voices at constant power", () => {
  const N = 48000;
  const render = (voices, law) => {
    const pcm = new Float32Array(N * 2);
    for (const { hz, x } of voices) {
      const [l, r] = law === "linear" ? [1 - x, x]
        : [Math.SQRT1_2 * Math.cos(Math.PI / 2 * x), Math.SQRT1_2 * Math.sin(Math.PI / 2 * x)];
      for (let i = 0; i < N; i++) {
        const v = 0.25 * Math.sin(2 * Math.PI * hz * i / 48000);
        pcm[2 * i] += l * v; pcm[2 * i + 1] += r * v;
      }
    }
    return pcm;
  };
  const level = (a, s) => a.sides[s].db[50];
  const cases = [
    [{ hz: 440, x: 0.5 }], [{ hz: 440, x: 0.25 }], [{ hz: 440, x: 0.8 }], [{ hz: 440, x: 0 }],
    // two hard-panned voices in their own bands are not one centred voice
    [{ hz: 440, x: 0 }, { hz: 3000, x: 1 }],
  ];
  for (const voices of cases) {
    const mapped = analyse(render(voices, "linear"), N, "linear");
    const power = analyse(render(voices, "power"), N);
    for (const s of [0, 1]) {
      if (level(power, s) < -60) continue;
      assert.ok(Math.abs(level(mapped, s) - level(power, s)) < 0.1,
        `${JSON.stringify(voices)} side ${s}: ${level(mapped, s).toFixed(2)} against ${level(power, s).toFixed(2)} dB`);
    }
  }
  const centre = render([{ hz: 440, x: 0.5 }], "linear");
  assert.ok(Math.abs(level(analyse(centre, N, "linear"), 0) - level(analyse(centre, N), 0)) < 0.01,
    "a centred voice keeps its level");
});

test("an XM's pan law goes by the tracker that wrote it, as libopenmpt's does", () => {
  const xm = (tracker, stored = null) => Buffer.concat([Buffer.from("Extended Module: ".padEnd(38)), Buffer.from(tracker.padEnd(20)),
    Buffer.alloc(300), stored === null ? Buffer.alloc(0) : Buffer.from([...Buffer.from(".MMP"), 4, 0, stored, 0, 0, 0])]);
  for (const [tracker, law] of [["FastTracker v2.00", "power"], ["Fasttracker II clone", "power"], ["OpenMPT 1.20.00.39", "linear"],
    ["OpenMPT 1.22.07.11", "linear"], ["OpenMPT 1.22.07.19", "power"], ["OpenMPT 1.23.01.00", "power"]]) {
    assert.equal(panLawOf("xm", xm(tracker)), law, tracker);
  }
  assert.equal(panLawOf("xm", xm("OpenMPT 1.22.07.19", 4)), "linear", "a stored mix level is read last");
  assert.equal(panLawOf("xm", xm("OpenMPT 1.20.00.39", 5)), "power");
  assert.equal(panLawOf("it", xm("FastTracker v2.00")), "linear");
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
