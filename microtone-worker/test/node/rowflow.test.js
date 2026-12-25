// The order a module's rows play in, against the ORIGINAL trackers' own: random modules in which jumps, breaks,
// pattern loops and row delays tangle, and a named one for each rule. test/fixtures/rowflow.json holds what
// ProTracker, ST3.EXE, FT2.EXE and IT.EXE played; tools/flowfuzz.py makes the modules, asked the programs (--record),
// and says what is wrong here.
//
// Every answer is held against the compilers' model of its tracker (taud_common.py rows_*). The named modules and
// some of the random ones also go the whole way: compiled, and played by the engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import { CONVERTER_SOURCES, loadConverterRuntime } from "../../src/convert/convert-core.js";
import { heardRows } from "../../tools/flowfuzz-play.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const KNOWN = JSON.parse(readFileSync(root + "test/fixtures/rowflow.json", "utf8"));
const WHOLE = 12;               // random modules of a format that go the whole way

const sources = { "flowfuzz.py": await readFile(root + "tools/flowfuzz.py") };
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
const ask = (code, given = {}) => {
  py.globals.set("given", JSON.stringify(given));
  return JSON.parse(py.runPython("import json, flowfuzz as F\ng = json.loads(given)\n" + code));
};
ask("import os\nF.CONVERTERS = os.path.dirname(F.__file__)\njson.dumps(F.CONVERTERS)");

for (const fmt of Object.keys(KNOWN)) {
  test(`${fmt}: the compiler's model plays every row the original played`, () => {
    const faults = ask("json.dumps([[k, w] for k, a in g['known'].items() if (w := F.faults(g['fmt'], k, a))])", { fmt, known: KNOWN[fmt] });
    assert.deepEqual(faults, []);
    assert.ok(Object.keys(KNOWN[fmt]).length > 50, "enough of them");
  });

  test(`${fmt}: compiled, the engine plays the same rows`, () => {
    let random = 0;
    for (const [seed, answer] of Object.entries(KNOWN[fmt])) {
      if (/^\d+$/.test(seed) && random++ >= WHOLE) continue;
      const slots = ask("json.dumps(len(F.unruns(g['answer'][1])) + 4 * g['answer'][2])", { answer });
      const crash = ask("open('/m', 'wb').write(F.WRITE[g['fmt']](F.generate(g['fmt'], g['seed'])))\n"
        + "json.dumps(F.compile_one((g['fmt'], '/m', '/m.taud', F.CONVERTERS)))", { fmt, seed });
      assert.equal(crash, "", `${fmt} ${seed}`);
      const played = heardRows(py.FS.readFile("/m.taud"), slots);
      assert.deepEqual(ask("json.dumps(F.faults(g['fmt'], g['seed'], g['answer'], F.as_ours(g['fmt'], g['played'])))",
        { fmt, seed, answer, played }), [], `${fmt} ${seed}`);
    }
  });
}

test("a song of thousands of pieces is laid out all the same, 64 rows to a cue", () => {
  // Three loops of fifteen inside each other, whose starts are another pattern's: 4096 times round the inner one.
  const [crash, slots] = ask(`
song = F.case('xm', [0, 1], '0:2.1 L0, 0:2.2 L0, 0:2.3 L0, 0:4.4 C0, 1:3.1 L15, 1:4.2 L15, 1:5.3 L15, 1:10.4 C0')
F.NAMED['xm']['nested'] = song
open('/m', 'wb').write(F.write_xm(song))
json.dumps([F.compile_one(('xm', '/m', '/m.taud', F.CONVERTERS)), 9000])`);
  assert.equal(crash, "");
  const played = heardRows(py.FS.readFile("/m.taud"), slots);
  assert.equal(played.ended, true);
  assert.deepEqual(ask(`
rows, stops, ends = F.model(F.NAMED['xm']['nested'], len(g['heard']) + 1)
json.dumps([F.differ(rows[:len(g['heard'])], False, F.as_rows(F.as_ours('xm', g)[0], F.NAMED['xm']['nested']), True, ends), len(g['heard']) > 8000])`, played), ["", true]);
});
