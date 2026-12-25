// The order a module's rows play in, against the ORIGINAL trackers' own: random modules in which jumps, breaks,
// pattern loops and row delays tangle, and a named one for each rule. test/fixtures/rowflow.json holds what
// ProTracker, ST3.EXE, FT2.EXE and IT.EXE played; tools/flowfuzz.py makes the modules, asked the programs (--record),
// and says what is wrong here.
//
// Every answer is held against the compilers' model of its tracker (taud_common.py rows_*). The named modules and
// some of the random ones also go the whole way: compiled, and played by the engine.
//
// The exporters' machines (src/convert/playorder.js) are twins of two of those and are held against the same answers;
// and random Taud songs, exported, must play in the module what the engine plays of them (flowfuzz.py tomod, toit, which
// can ask the programs themselves).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import { CONVERTER_SOURCES, loadConverterRuntime } from "../../src/convert/convert-core.js";
import { documentOf, exported, heardRows, heardSong } from "../../tools/flowfuzz-play.mjs";
import { rowsImpulseTracker, rowsProTracker, walkSong } from "../../src/convert/playorder.js";
import { exportModSong } from "../../src/convert/modexport.js";
import { exportItSong } from "../../src/convert/itexport.js";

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

// ── the way back: Taud songs as modules ─────────────────────────────────────

for (const [fmt, rowsOf] of [["mod", (cmds, orders) => rowsProTracker(cmds, orders.length)], ["it", (cmds, orders, rows) => rowsImpulseTracker(cmds, orders.map((p) => rows[p]))]]) {
  test(`${fmt}: the exporter's machine plays every row the original played`, () => {
    // (Those of the modules that hold nothing the exporter never writes: an F00, an S00, a +++, a skipped cell.)
    const songs = ask(`
out = []
for seed, (key, want, stops) in g['known'].items():
    s = F.generate(g['fmt'], seed)
    kinds = {k for k, _ in s['cmds'].values()}
    if kinds & {'F', 'R'} or s['void'] or any(o >= len(s['rows']) for o in s['orders']):
        continue
    ten = lambda v: (v >> 4) * 10 + (v & 15) if g['fmt'] == 'mod' else v
    out.append([seed, s['orders'], s['rows'], [[p, r, ch, k, ten(v) if k == 'C' else v & 127 if k == 'B' and g['fmt'] == 'mod' else v]
                for (p, r, ch), (k, v) in sorted(s['cmds'].items())], F.unruns(want)])
json.dumps(out)`, { fmt, known: KNOWN[fmt] });
    assert.ok(songs.length > 20, `${songs.length} songs`);
    for (const [seed, orders, rows, cmds, want] of songs) {
      const at = (pos, row) => cmds.filter(([p, r]) => p === orders[pos] && r === row)
        .map(([, , ch, kind, v]) => [ch, kind, kind === "C" && fmt === "mod" && v > 63 ? 0 : v]);
      const got = [];
      for (const { pos, row, fresh } of rowsOf(at, orders, rows)) {
        if (got.length === want.length) break;
        got.push(fresh && row < rows[orders[pos]] ? [orders[pos], row] : got.at(-1));
      }
      assert.deepEqual(got, want, `${fmt} ${seed}`);
    }
  });
}

for (const [fmt, to] of [["tomod", "mod"], ["toit", "it"]]) {
  test(`a Taud song exported as .${to} plays its rows in the engine's order`, () => {
    const songs = ask("json.dumps([[str(k), F.generate_taud(g['fmt'], k)] for k in [*F.named_taud(g['fmt']), *range(50)]])", { fmt });
    const how = {};
    for (const [seed, song] of songs) {
      const r = exported({ song, to, slots: 90 });
      assert.ok(r.module, `${fmt} ${seed}: ${r.said}`);
      assert.equal(ask(`
import base64
r = g['r']
paces = []
heard = F.machine_plays(F.EXPORTS[g['fmt']], base64.b64decode(r['module']), len(r['heard']) + r['ended'], paces)
json.dumps(F.wrong_way(g['fmt'], r, heard, paces))`, { fmt, r }), "", `${fmt} ${seed}`);
      for (const code of r.said) how[code] = (how[code] ?? 0) + 1;
    }
    assert.ok(how.laidOut > 20 && how.laidOut < songs.length - 20, `laid out: ${how.laidOut} of ${songs.length}`);
    assert.equal(how.playOrder, undefined);
  });
}

const taudSong = (name, fmt = "tomod") => ask(`
F.NAMED_TAUD['this'] = g['of']
json.dumps(F.generate_taud(g['fmt'], 'this'))`, { of: name, fmt });
const cellsOf = (bytes, pattern, row) => Array.from({ length: 4 }, (_, ch) => {
  const o = 1084 + pattern * 1024 + (row * 4 + ch) * 4;
  return [bytes[o + 2] & 0xf, bytes[o + 3]];
});

test("the least is done: a loop's start of its own first, the rows laid out only where that is not enough", () => {
  const plain = exportModSong(documentOf(taudSong(["0/12, 1/12 halt", "0:6.1 L0, 0:8.1 L1, 1:2.1 L0, 1:5.1 L2"])), 0);
  assert.deepEqual(plain.warnings, []);
  assert.deepEqual(cellsOf(plain.bytes, 1, 0)[0], [0, 0], "nothing to mend");
  const mended = exportModSong(documentOf(taudSong(["0/12, 1/12 halt", "0:6.1 L0, 0:8.1 L1, 1:3.1 L1"])), 0);
  assert.deepEqual(mended.warnings, [], "mended without a word");
  assert.deepEqual([mended.bytes[950], cellsOf(mended.bytes, 1, 0)[0], cellsOf(mended.bytes, 1, 3)[0]], [2, [0xe, 0x60], [0xe, 0x61]]);
  // Every channel has an effect on the row the start would go on: none is given up for it.
  const laid = exportModSong(documentOf(taudSong(["0/12, 1/12 halt", "0:6.1 L0, 0:8.1 L1, 1:3.1 L1, 1:0.1 V2, 1:0.2 V2, 1:0.3 V2, 1:0.4 V2"])), 0);
  assert.deepEqual(laid.warnings.map((w) => [w.code, w.args]), [["laidOut", { n: 4 }]]);
  assert.equal(laid.bytes[950], 4, "0-8, 6-11, then 0-3 and 0-11 of the second cue");
  assert.deepEqual(cellsOf(laid.bytes, laid.bytes[952 + 2], 0), [[0xa, 2], [0xa, 2], [0xa, 2], [0xa, 2]]);
});

test("a delayed row a short pattern would end on is written out in a MOD, and stays one in an IT", () => {
  const of = ["0, 1/9 halt", "0:7.1 C3, 0:7.2 E2, 0:7.3 V3"];
  const mod = exportModSong(documentOf(taudSong(of)), 0), at = (r) => cellsOf(mod.bytes, mod.bytes[952], r);
  assert.deepEqual(mod.warnings.map((w) => w.code), ["laidOut"]);
  assert.deepEqual([7, 8, 9].map((r) => at(r)[2]), [[0xa, 3], [0xa, 3], [0xa, 3]], "the slide goes on through it");
  assert.deepEqual([8, 9].map((r) => mod.bytes[1084 + mod.bytes[952] * 1024 + r * 16 + 1]), [0, 0], "and no note is struck again");
  assert.ok(at(9).some(([fx, arg]) => fx === 0xd && arg === 0));
  const it = exportItSong(documentOf(taudSong(of, "toit")), 0);
  assert.deepEqual(it.warnings, [], "Impulse Tracker plays the delay out before the break, as Taud does");
});

test("a row and its delay's repeats are one visit of a pattern loop", () => {
  // In the engine, and in both walks that stand for it (rowsTaud, rows_taud). Each of these went round for ever.
  for (const [cmds, want] of [
    ["0:2.1 L0, 0:5.1 L1, 0:5.2 E1", "0:0-5 0:5 0:2-5 0:5-9 1:0-9"],
    ["0:2.1 L0, 0:5.2 E1, 0:5.3 L2", "0:0-5 0:5 0:0-5 0:5 0:0-5 0:5-9 1:0-9"],                     // the delay on its left, no start
    ["0:2.1 L0, 0:5.1 L2, 0:5.2 E3, 0:5.3 C4", "0:0-5 0:5x3 0:2-5 0:5x3 0:2-5 0:5x3 1:4-9"],         // a break waits for its end
    ["0:2.3 L0, 0:5.3 D2, 0:5.3 L2, 0:5.2 E1", "0:0-5 0:5 0:2-5 0:5 0:2-5 0:5-9 1:0-9"],             // it acts on its tick
    ["0:4.1 L0, 0:4.1 L3, 0:4.2 E1", "0:0-4 0:4x7 0:5-9 1:0-9"],                                     // a row that loops alone
    ["0:2.1 L0, 0:5.1 L1, 0:5.2 E0", "0:0-5 0:2-9 1:0-9"],                                           // a delay of none
  ]) {
    const song = taudSong(["0/10, 1/10 halt", cmds]), doc = documentOf(song);
    const { heard, ended } = heardSong(doc.toRenderable(0), 90, 2);
    const walk = walkSong(doc, 0).steps.flatMap(({ pos, row, again }) => Array(again + 1).fill([pos, row]));
    const [engine, js, python] = ask(`
at, rows = {(n % F.K + F.BASE['mod'], n // F.K + F.BASE['mod']): (n // 64, n % 64) for n in range(128)}, []
for pair in g['heard']:
    rows.append(at.get(tuple(pair), rows[-1] if rows else None))
import taud_common as T
fx = [{} for _ in range(2)]
for p, own in enumerate(g['song']['patterns']):
    for spot, c in own.items():
        r, ch = map(int, spot.split('.'))
        fx[p].setdefault(r, []).extend((ch, k, v) for k, v in c.get('fx', ()) if k in 'BCLE')
walk = T.flow_taud(lambda c, r: sorted(fx[c].get(r, []), key=lambda x: x[0]), 2, [10, 10])[0]
json.dumps([F.runs(rows), F.runs([tuple(x) for x in g['walk']]), F.runs([(c, r) for c, r, n in walk for _ in range(n + 1)])])`, { heard, song, walk });
    assert.deepEqual([engine, js, python, ended], [want, want, want, true], cmds);
  }
});

test("a finding of a song laid out names the song's own cue and row", () => {
  // (Taud takes the first of the two jumps, so the third cue is the module's second order.)
  const song = taudSong(["0/12, 1/12 halt, 2/12 halt", "0:7.1 B2, 0:7.2 B1, 2:4.3 V2"], "toit");
  const doc = documentOf(song), cell = doc.songs[0].patterns[2 * 4 + 2][4];
  cell.effect = 0x02; cell.effectArg = 0x1234;                 // no word for it in an .it
  const r = exportItSong(doc, 0);
  assert.equal(r.warnings[0].code, "laidOut");
  assert.deepEqual(r.warnings.find((w) => w.code === "effect").where, { cue: 2, lane: 2, row: 4 });
});

test("a MOD comes back to its start at the speed the song has come to, by a second first cue without the first one's", () => {
  const orders = (b) => [...b.slice(952, 952 + b[950])], fxAt = (b, order, row) => cellsOf(b, b[952 + order], row).filter(([fx, arg]) => fx || arg);
  const changed = exportModSong(documentOf(taudSong(["0/12, 1/12 jump 0", "1:5.3 A5", "", { speed: 3 }])), 0);
  assert.deepEqual(changed.warnings, [], "without a word");
  assert.equal(orders(changed.bytes).length, 3);
  assert.deepEqual([0, 2].map((o) => fxAt(changed.bytes, o, 0)), [[[0xf, 3]], []], "the starting speed, once");
  assert.deepEqual([fxAt(changed.bytes, 1, 11), fxAt(changed.bytes, 2, 11)], [[[0xb, 2]], [[0xb, 1]]], "round by the second");
  // One that says its speed at the start itself, or never leaves it, needs none.
  for (const fx of ["1:5.3 A5, 0:0.3 A3", "1:5.3 A3"]) {
    assert.equal(orders(exportModSong(documentOf(taudSong(["0/12, 1/12 jump 0", fx, "", { speed: 3 }])), 0).bytes).length, 2, fx);
  }
  // Nor is there room for one after 128 full patterns.
  const full = exportModSong(documentOf(taudSong([`${"0, ".repeat(127)}1 jump 0`, "1:5.3 A5", "", { speed: 3 }])), 0);
  assert.deepEqual([full.warnings.map((w) => w.code), full.bytes[950]], [["paceBack"], 128]);
});

test("a song too long to be laid out goes out as it stands, and says that it plays otherwise", () => {
  // Three loops of fifteen inside each other, and a break beside a delay: 33,000 rows.
  const doc = documentOf(taudSong(["0/12, 1/12 halt", "0:0.1 L0, 0:0.2 L0, 0:0.3 L0, 0:7.1 L15, 0:8.2 L15, 0:9.3 L15, 0:10.4 E1, 0:10.1 C0"]));
  assert.ok(walkSong(doc, 0).steps.length > 128 * 64);
  const r = exportModSong(doc, 0);
  assert.deepEqual(r.warnings.map((w) => w.code), ["playOrder"]);
  assert.equal(r.bytes[950], 2);
});
