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
  SUITE_DIR, RESULTS, NOTES, FORMATS, RANK, runSuite, recordOf, listTests, renderDoc, DOC,
} from "../../tools/openmpt-suite.js";

const have = (cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
const suiteHere = existsSync(join(SUITE_DIR, "wiki", "IT.wiki")) &&
  have("openmpt123", ["--short-version"]) && have("python3", ["--version"]);
const ready = suiteHere && existsSync(RESULTS);
const recorded = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : null;
const notes = existsSync(NOTES) ? JSON.parse(readFileSync(NOTES, "utf8")) : {};

test("results.json records every test of the suite, and only those", { skip: !ready && "suite not fetched" }, async () => {
  const keys = (await listTests()).map((t) => `${t.format}/${t.name}`).sort();
  assert.deepEqual(Object.keys(recorded.tests).sort(), keys);
});

test("every note names a recorded test, a status, and a reason", { skip: !recorded && "no results.json yet" }, () => {
  for (const [key, n] of Object.entries(notes.tests ?? {})) {
    assert.ok(recorded.tests[key], `notes.json: ${key} is not a test`);
    assert.ok(["fails", "approximate", "unimplemented", "fixed"].includes(n.status), `${key}: status ${n.status}`);
    assert.ok(typeof n.why === "string" && n.why.length > 20, `${key}: no reason`);
  }
  for (const u of notes.unimplemented ?? []) {
    assert.ok(u.what && u.formats && u.why, "an unimplemented entry needs what, formats and why");
  }
});

test("OPENMPT_TEST_SUITE.md is the page results.json and notes.json make", { skip: !recorded && "no results.json yet" }, () => {
  assert.equal(readFileSync(DOC, "utf8"), renderDoc(recorded, notes),
    "regenerate with: node tools/openmpt-suite.js doc");
});

for (const format of FORMATS) {
  test(`no ${format.toUpperCase()} test does worse than recorded`, { skip: !ready && "suite not fetched", timeout: 600_000 }, async () => {
    const { rows } = await runSuite({ format, gains: recorded.gains });
    const worse = [], better = [];
    for (const r of rows) {
      const key = `${r.format}/${r.name}`;
      const was = recorded.tests[key];
      if (!was) continue;
      const now = recordOf(r);
      if (now.random || was.random) continue;   // the reference itself varies
      if (RANK[now.verdict] < RANK[was.verdict]) worse.push(`${key}: ${was.verdict} → ${now.verdict} ${JSON.stringify(now)}`);
      else if (RANK[now.verdict] > RANK[was.verdict]) better.push(`${key}: ${was.verdict} → ${now.verdict}`);
    }
    if (better.length) console.log(`better than recorded (record with --write):\n  ${better.join("\n  ")}`);
    assert.deepEqual(worse, [], "tests that regressed");
  });
}
