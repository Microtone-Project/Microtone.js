// What a module or a MIDI file lost in its conversion, as the notice after the import says it:
// the compilers' report (taud_common.py warn, print_warnings), its reading
// (warningsOf) and its words (ui/popups/convwarnings.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { CONVERTERS, buildArgv, converterFor, warningsOf } from "../../src/convert/convert-core.js";
import { WARNING_KINDS, WARNING_SLOTS, warningLines } from "../../src/ui/popups/convwarnings.js";
import { makeLossyMod } from "../fixtures/lossymod.js";
import { makeLossyMidi } from "../fixtures/lossymid.js";
import { makeStereoSf2 } from "../fixtures/sf2.js";
import en from "../../src/ui/lang/en.js";
import ko from "../../src/ui/lang/ko.js";

const dir = fileURLToPath(new URL("../../vendor/converters/", import.meta.url));
const compilers = [...new Set(Object.values(CONVERTERS))];
const source = (name) => readFileSync(dir + name, "utf8");
const skip = spawnSync("python3", ["-c", "pass"]).status !== 0 && "needs python3";

test("every kind of loss a compiler or the page reports has its words, and no words are left over", () => {
  const kinds = new Set(), slots = new Set(), holes = {};
  const page = readFileSync(new URL("../../src/ui/app.js", import.meta.url), "utf8");
  for (const [, kind] of page.matchAll(/lost\.push\(\{ kind: "(\w+)"/g)) kinds.add(kind);
  assert.ok(kinds.has("zones") && kinds.has("poolShrunk"), "what the page has to do to fit an archive's programs");
  for (const name of [...compilers, "taud_common.py"]) {
    const text = source(name);
    // a call, up to the parenthesis that closes it (the log's line holds none unbalanced)
    for (const m of text.matchAll(/^ *(?:warn|say)\('(\w+)'/gm)) {
      let depth = 0, end = m.index + m[0].indexOf("(");
      do depth += { "(": 1, ")": -1 }[text[end++]] ?? 0; while (depth > 0);
      const call = text.slice(m.index, end);
      kinds.add(m[1]);
      if (m[1] === "noSlot") {
        const slot = /,\s*'(\w+)'(?:, len\(writes\))?\)$/.exec(call);
        assert.ok(slot, `${name}: a noSlot says what for: ${call}`);
        slots.add(slot[1]);
      }
      for (const [, a, b] of call.matchAll(/'(from|to)':|\b(to|percent)=/g)) (holes[m[1]] ??= new Set()).add(a ?? b);
    }
  }
  assert.deepEqual([...kinds].sort(), [...WARNING_KINDS].sort());
  assert.deepEqual([...slots].sort(), [...WARNING_SLOTS].sort());
  for (const [lang, table] of [["en", en], ["ko", ko]]) {
    for (const kind of WARNING_KINDS) {
      const words = table[`convwarn.f.${kind}`];
      assert.ok(words, `${lang}: convwarn.f.${kind}`);
      const asked = [...words.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((h) => h !== "n" && h !== "list");
      assert.deepEqual(asked.sort(), [...(holes[kind] ?? [])].sort(), `${lang}: ${kind} is given the numbers it asks for`);
    }
    for (const slot of WARNING_SLOTS) assert.ok(table[`convwarn.slot.${slot}`], `${lang}: convwarn.slot.${slot}`);
  }
});

test("every compiler is asked for its report", () => {
  for (const ext of Object.keys(CONVERTERS)) {
    const conv = converterFor(`x.${ext}`);
    const argv = buildArgv({ ...conv, inPath: "/in", sf2Path: "/sf.sf2", outPath: "/out.taud" });
    assert.ok(argv.includes("--warnings"), ext);
  }
  for (const name of compilers) {
    assert.match(source(name), /add_argument\('--warnings'/, name);
    assert.match(source(name), /if args\.warnings:\n {8}print_warnings\(\)\n\n\n(?:if __name__|# ── Pipeline helpers)/, `${name}: its last line`);
  }
});

test("the report is one line of its own", () => {
  assert.deepEqual(warningsOf('warnings [{"kind": "cut", "count": 1, "of": []}]\n'), [{ kind: "cut", count: 1, of: [] }]);
  assert.deepEqual(warningsOf("warnings []"), []);
  for (const line of ["  warning: sample bin full, dropping 'x'", "warnings [", "warnings", "wrote 12 bytes"]) {
    assert.equal(warningsOf(line), null, line);
  }
});

test("a module that loses something says so last, and a sound one says nothing", { skip }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "microtone-convwarn-"));
  try {
    const run = (bytes, ...more) => {
      writeFileSync(join(tmp, "in.mod"), bytes);
      const r = spawnSync("python3", ["-B", dir + "mod2taud.py", join(tmp, "in.mod"), join(tmp, "out.taud"), ...more], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return { said: r.stdout.trimEnd().split("\n"), out: readFileSync(join(tmp, "out.taud")) };
    };
    const lossy = run(makeLossyMod(), "-v", "--warnings");
    assert.deepEqual(warningsOf(lossy.said.at(-1)), [
      { kind: "patterns", count: 1, of: [["#1", 1]] },
      { kind: "jumps", count: 1, of: [] },
    ]);
    const plain = run(makeLossyMod());
    assert.ok(plain.said.every((l) => warningsOf(l) === null), "on a command line, only when asked");
    assert.ok(plain.out.equals(lossy.out), "and the song is the same");

    const whole = makeLossyMod();
    const o = 20 + 31 * 30;
    whole[o] = 1; whole[o + 3] = 0; whole.set([0, 0, 0, 0], o + 134 + 63 * 16);
    assert.deepEqual(warningsOf(run(whole, "--warnings").said.at(-1)), []);
  } finally {
    rmSync(tmp, { recursive: true });
  }
});

test("a MIDI file says what it lost, and to which instruments", { skip }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "microtone-convwarn-"));
  try {
    writeFileSync(join(tmp, "in.mid"), makeLossyMidi());
    writeFileSync(join(tmp, "sf.sf2"), makeStereoSf2());
    const run = (...more) => {
      const r = spawnSync("python3", ["-B", dir + "midi2taud.py", join(tmp, "in.mid"), join(tmp, "sf.sf2"), join(tmp, "out.taud"), ...more], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return { said: r.stdout.trimEnd().split("\n"), out: readFileSync(join(tmp, "out.taud")) };
    };
    const told = run("-v", "--warnings");
    const list = warningsOf(told.said.at(-1));
    assert.deepEqual(list.map((w) => w.kind), ["tracks", "presets", "polyphony", "tempos"]);
    const [tracks, presets, polyphony, tempos] = list;
    assert.deepEqual([tracks.count, presets.of, polyphony.count, polyphony.to], [1, [["0:099", 1]], 6, 64]);
    assert.deepEqual(tempos.of.map(([what]) => what), ["9000 BPM"]);
    assert.equal(warningLines(list)[1], "Instruments the soundfont does not have, their notes left out: 0:099.");
    assert.ok(run().out.equals(told.out));
  } finally {
    rmSync(tmp, { recursive: true });
  }
});

test("the lines: worst first, names listed, and how often a command was lost", () => {
  assert.deepEqual(warningLines([
    { kind: "noSlot", count: 973, of: [["waveform", 972], ["glide", 1]] },
    { kind: "command", count: 4, of: [["Zxx", 3], ["SAx", 1]] },
    { kind: "lanes", count: 1, of: [], from: 70, to: 64 },
    { kind: "bank", count: 16, of: [["arang", 9], ["kkwangju", 7]] },
  ]), [
    "It has 70 channels, and a song here has at most 64 lanes: the channels past those were left out.",
    "Instruments that are in no bank, played with IMPLAY's built-in sounds instead: arang, kkwangju.",
    "Commands with no equivalent here, left out: Zxx (×3), SAx.",
    "Left out for want of a free effect slot on their row: vibrato and tremolo waveforms (×972), portamentos of the volume column.",
  ]);
  const many = Array.from({ length: 11 }, (_, i) => [`s${i + 1}`, 1]);
  assert.deepEqual(warningLines([{ kind: "silent", count: 11, of: many }]),
    ["Samples missing or damaged in the file, silent here: s1, s2, s3, s4, s5, s6, s7, s8 and 3 more."]);
});
