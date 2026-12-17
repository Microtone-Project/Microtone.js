// sfz.py, the SFZ reader, and sfz2tsar.py, which compiles what it reads into a
// Taud Sound Archive (the File view's Add SFZ folder…), run under Pyodide as
// the app runs them, on test/fixtures/sfz.js's small library: the SFZ syntax
// (#define, #include, <control> default_path, header inheritance, note names,
// backslash paths in another case), which regions sound, and what each opcode
// becomes in the archive's zones — in seconds, cents and centibels, nothing of
// SoundFont 2 between.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS,
  loadConverterRuntime, runConverter, sfzJob, progressOf, progressStepOf,
} from "../../src/convert/convert-core.js";
import { openTsar, readProgram, parseSourceZones } from "../../core/format/tsar.js";
import { makeSfzLibrary, wav } from "../fixtures/sfz.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
for (const [name, path] of SOUNDFONT_SOURCES) sources[name] = await readFile(root + path);
for (const d of TSAR_DOCS) sources[d] = await readFile(root + "assets/" + d);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const library = () => makeSfzLibrary().map((f) => ({ path: "/sfz/" + f.path, bytes: f.bytes }));
const lay = (files) => files.forEach((f) => {
  py.FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")));
  py.FS.writeFile(f.path, f.bytes);
});
const text = (s) => new TextEncoder().encode(s);
const tone = Array.from({ length: 2000 }, (_, i) => Math.round(8000 * Math.sin(i / 10)));
const SFZ_DB = 160 / Math.log(10);          // ARIA's decay and release: an 8-neper fall

// What sfz.collect hands sfz2tsar's compile, and what that makes of it: per
// instrument, its zones' physical fields (tsar_common.Zone).
py.runPython(`
import json
def zones_of(folder):
    import tsar_common, sfz, sfz2tsar
    bank = tsar_common.Bank()
    presets, gone, n = sfz.collect(folder, lambda f, *step, **fields: None, sfz2tsar.Compiler(bank))
    def zd(z):
        return dict(sample=z.sample.name, stereo=z.pair is not None, rate=z.rate,
                    keys=[z.keylo, z.keyhi], vels=[z.vello, z.velhi], root=z.rootkey,
                    cents=z.tune_cents, scale=z.scale, pan=z.pan, modes=z.modes,
                    loop=[z.loop_abs_start, z.loop_abs_end], window=[z.a_start, z.a_end],
                    atten=z.atten_cb, curve=list(z.curve),
                    env=dict(delay=z.env_delay, attack=z.env_attack, hold=z.env_hold,
                             decay=z.env_decay, sustain=z.env_sustain_cb, release=z.env_release))
    def pd(p):
        return dict(name=p.name, zones=[zd(z) for z in p.zones], mode=p.mode,
                    alts=[None if q is None else [zd(z) for z in q.zones] for q in p.alts],
                    rel=None if p.rel is None else [zd(z) for z in p.rel.zones])
    return json.dumps(dict(presets=[pd(p) for p in presets], left=tsar_common.left_out(gone)))
`);
const zonesOf = (folder) => JSON.parse(py.globals.get("zones_of")(folder));

/** The archive the library's job makes of `dir`: [its bytes, its log]. */
function archiveOf(inputs, dir, name = "Lib") {
  const log = [];
  const bytes = runConverter(py, {
    ...sfzJob(dir, "/out.tsar", "/out.json", name, name), inputs, output: "/out.tsar",
    onLog: (line) => log.push(line), cleanup: ["/out.json"],
  });
  return [bytes, log];
}

test("sfz2tsar: a folder → one archive, an instrument per .sfz by its path, the report, progress", async () => {
  const [bytes, log] = archiveOf(library(), "/sfz/Lib");
  const arc = await openTsar(new Blob([bytes]));
  assert.deepEqual(arc.programs.map((p) => p.name),
    ["Keys/piano", "Keys/switch (Loud)", "Keys/switch (Soft)", "Pads/pad"],
    "every .sfz in path order; a keyswitched one per switch, the default first");
  assert.equal(arc.info.ISFT, "sfz2tsar 3");
  assert.match(arc.info.ICMT, /1 regions whose sample is missing/);
  assert.match(arc.info.ICMT, /a FLAC file without its STREAMINFO/, "a damaged FLAC is reported, its region left out");
  const progress = log.map(progressOf).filter((f) => f !== null);
  assert.ok(progress.length >= 2 && progress.every((f, i) => i === 0 || f >= progress[i - 1]), `${progress}`);
  assert.equal(progress.at(-1), 1);
  // …and what it is doing: the files read, each instrument by name, its
  // samples counted, then the archive written (filessoundfonts.js words them)
  const steps = log.map(progressStepOf).filter(Boolean);
  const kinds = [...new Set(steps.map((s) => s.step))];
  assert.deepEqual(kinds, ["files", "program", "samples", "write"], JSON.stringify(steps));
  assert.deepEqual(steps.filter((s) => s.step === "program").map((s) => `${s.n}/${s.total} ${s.name}`),
    ["1/4 piano", "2/4 switch (Loud)", "3/4 switch (Soft)", "4/4 pad"]);
  const last = steps.filter((s) => s.step === "samples" && s.n === 4).at(-1);
  assert.ok(last.sample === last.samples && last.samples > 0, JSON.stringify(last));
  assert.equal(progressStepOf("progress 0.50"), null, "a bare line says nothing");
  assert.equal(progressStepOf("progress 0.50 {not json}"), null);
  assert.equal(progressOf('progress 0.5000 {"step":"write"}'), 0.5);
  // each zone keeps the region it was compiled from, in SFZ's words (ISrc kind 2)
  const isrc = (await readProgram(arc, 3)).sections.find((x) => x.fourcc === "ISrc");
  const zone = parseSourceZones(isrc.payload)[0].zone;
  assert.equal(zone.kind, "sfz");
  assert.match(zone.text, /^sample=pad\.wav$/m);
  assert.match(zone.text, /^width=50$/m);
});

test("sfz2tsar: inheritance, #define/#include, note names, levels, velocity crossfades, envelopes", () => {
  lay(library());
  const lib = zonesOf("/sfz/Lib");
  const piano = lib.presets.find((p) => p.name === "Keys/piano");
  assert.equal(piano.mode, 1, "seq_position=2 makes the round robin's second turn");
  assert.ok(piano.rel?.length, "trigger=release regions are its release instrument");
  const soft = piano.zones.filter((z) => z.sample === "piano_soft");
  const loud = piano.zones.filter((z) => z.sample === "piano_loud");
  assert.ok(soft.length && loud.length, "Piano_SOFT.WAV under samples\\ found as samples/piano_soft.wav");
  for (const z of [...soft, ...loud]) {
    assert.deepEqual(z.keys, [60, 71], "lokey=c4 hikey=b4: c4 is 60");
    assert.equal(z.root, 69, "pitch_keycenter=a4");
    assert.ok(Math.abs(z.env.release - (0.5 * 100) / SFZ_DB) < 1e-9,
      "ampeg_release from the #include'd <global>, ARIA's 69.49 dB fall as the builder's 100 dB");
    assert.ok(Math.abs(z.env.decay - 100 / SFZ_DB) < 1e-9);
    assert.ok(Math.abs(z.env.sustain - 60.206) < 0.001, "ampeg_sustain 50 % is 6.02 dB down");
  }
  assert.deepEqual(soft[0].loop, [10000, 19100], "the smpl loop; its end is the loop's last frame");
  assert.equal(soft[0].modes, 1, "a sample with a loop loops (loop_continuous)");
  assert.equal(loud[0].modes, 0, "one without plays once");
  // hivel=$LOUD0 → 60; the crossfades 40…60 by velocity are the zones' own curves
  assert.equal(soft.length, 1, "no bands: the velocity's level is the zone's curve");
  assert.deepEqual(soft[0].vels, [1, 59], "silent from xfout_hivel on");
  assert.deepEqual(loud[0].vels, [41, 127], "silent up to xfin_lovel");
  assert.ok(Math.abs(loud[0].atten - 60) < 1e-9, "volume=-6 is 60 cB");
  // the crossfade's share of each zone's level: its curve over the default (v/127)²
  const fade = (z, v) => 10 ** (-(z.atten + z.curve[v - 1]) / 200) / (v / 127) ** 2;
  const power = fade(soft[0], 50) ** 2 + (fade(loud[0], 50) / 10 ** (-6 / 20)) ** 2;
  assert.ok(Math.abs(power - 1) < 1e-9, `equal power in the crossfade: ${power}`);
});

test("sfz2tsar: a 24-bit stereo sample is one zone of two channels; pan, a boost, one_shot, the attack", () => {
  lay(library());
  const lib = zonesOf("/sfz/Lib");
  const pad = lib.presets.find((p) => p.name === "Pads/pad").zones;
  assert.equal(pad.length, 1);
  const z = pad[0];
  assert.ok(z.stereo, "one zone, both channels");
  assert.equal(z.rate, 48000);
  assert.equal(z.pan, 100, "pan=20 moves the pair (a full side is 500)");
  assert.ok(lib.left.some((l) => /width other than 100/.test(l)), "width=50 is reported");
  assert.ok(Math.abs(z.atten + 60) < 1e-9, "volume=+6 is a boost: −60 cB");
  assert.ok(Math.abs(z.env.attack - 0.1) < 1e-12);
  assert.ok(Math.abs(z.env.decay - 1) < 1e-3, "0.6949 s of ARIA's decay is 1 s of 100 dB");
  assert.ok(Math.abs(z.env.sustain - 200) < 1e-9, "ampeg_sustain 10 % is 20 dB down");
  assert.ok(z.env.release > 100, "one_shot: the longest release, so a note-off barely touches it");
});

test("sfz.py: the syntax — a value runs to the next opcode, headers mid-line, note names", () => {
  const got = JSON.parse(py.runPython(`
import json, sfz as S
toks = list(S.tokens('<region>sample=My Piano C4.wav lokey=c#-1 hikey=B9 // x'))
json.dumps([toks, [S.note_value(v) for v in ('c4', 'c#-1', 'Bb3', 'B9', '61', 'x')]])`));
  assert.deepEqual(got[0], [["region", null], ["sample", "My Piano C4.wav"], ["lokey", "c#-1"], ["hikey", "B9 // x"]]);
  assert.deepEqual(got[1], [60, 1, 58, 131, 61, null]);
});

test("sfz2tsar: samples beyond the picked folder — the exit names where they are, as one line", () => {
  // An orchestra keeping its samples in a sibling folder (Virtual Playing
  // Orchestra: Brass/*.sfz read ../libs/…), picked one section at a time.
  const horn = text("<region> sample=..\\libs\\Horn\\c4.wav pitch_keycenter=60\n");
  const brass = [{ path: "/orch/Brass/horn.sfz", bytes: horn }];
  const libs = [{ path: "/orch/libs/Horn/c4.wav", bytes: wav([tone]) }];
  const run = (inputs, dir) => runConverter(py, {
    ...sfzJob(dir, "/o.tsar", "/o.json", "x"),
    inputs, output: "/o.json", onLog: () => {}, cleanup: ["/o.tsar"],
  });
  assert.throws(() => run(brass, "/orch/Brass"),
    (err) => err.message === "error: samples outside the folder: ../libs", "the converter's own line, no traceback");
  // The same section with its samples, picked from the folder holding both
  const made = JSON.parse(new TextDecoder().decode(run([...brass, ...libs], "/orch")));
  assert.equal(made.length, 1);
});

test("sfz2tsar: amp_veltrack between 0 and 100 blends AMPLITUDE (sfizz), and scales a velcurve", () => {
  // sfizz RegionStateful.cpp velocityCurve: c = velcurve or (v/127)²,
  // gain = 1 − t(1 − c) for t ≥ 0, |t|(1 − c) below. At 50 the quietest note
  // is about −6 dB, where half of the default curve's decibels was −42. The
  // zone carries the law as its curve: centibels below unity, per velocity.
  lay([
    { path: "/vt/Lib/a.wav", bytes: wav([tone]) },
    { path: "/vt/Lib/half.sfz", bytes: text("<region> sample=a.wav amp_veltrack=50\n") },
    { path: "/vt/Lib/neg.sfz", bytes: text("<region> sample=a.wav amp_veltrack=-100\n") },
    { path: "/vt/Lib/curve.sfz", bytes: text("<region> sample=a.wav amp_velcurve_1=0.2 amp_veltrack=50\n") },
    { path: "/vt/Lib/off.sfz", bytes: text("<region> sample=a.wav amp_veltrack=0 amp_velcurve_64=0.1\n") },
    { path: "/vt/Lib/full.sfz", bytes: text("<region> sample=a.wav\n") },
  ]);
  const by = Object.fromEntries(zonesOf("/vt/Lib").presets.map((p) => [p.name, p.zones]));
  const blend = (t, c) => (t >= 0 ? 1 - t * (1 - c) : -t * (1 - c));
  const check = (name, gainAt) => {
    const zs = by[name];
    assert.equal(zs.length, 1, `${name}: one zone, no bands`);
    const [lo, hi] = zs[0].vels;
    for (let v = lo; v <= hi; v++) {
      const want = -200 * Math.log10(gainAt(v));
      assert.ok(Math.abs(zs[0].curve[v - 1] - want) < 1e-6, `${name} at ${v}: ${zs[0].curve[v - 1]} cB, sfizz ${want}`);
    }
    return zs[0];
  };
  const half = check("half", (v) => blend(0.5, (v / 127) ** 2));
  assert.ok(half.curve[0] < 70, "the quietest note near −6 dB, not −42");
  const neg = check("neg", (v) => blend(-1, (v / 127) ** 2));
  assert.equal(neg.vels[1], 126, "−100 is silent at the top velocity: nothing to play there");
  const curve = (v) => (v <= 1 ? 0.2 : 0.2 + (0.8 * (v - 1)) / 126);
  check("curve", (v) => blend(0.5, curve(v)));
  check("off", () => 1);
  check("full", (v) => (v / 127) ** 2);
});

test("sfz2tsar: pitch_veltrack is the cents at velocity 127, in proportion, as bands of tuning", () => {
  lay([
    { path: "/pv/Lib/a.wav", bytes: wav([tone]) },
    { path: "/pv/Lib/up.sfz", bytes: text("<region> sample=a.wav amp_veltrack=0 pitch_veltrack=600 tune=20\n") },
    { path: "/pv/Lib/none.sfz", bytes: text("<region> sample=a.wav\n") },
  ]);
  const by = Object.fromEntries(zonesOf("/pv/Lib").presets.map((p) => [p.name, p.zones]));
  assert.equal(by.none.length, 1);
  assert.equal(by.none[0].cents, 0);
  assert.ok(by.up.length > 3, "cut into velocity bands");
  for (const z of by.up) {
    const mid = Math.floor((z.vels[0] + z.vels[1]) / 2);
    assert.ok(Math.abs(z.cents - (20 + (600 * mid) / 127)) < 1e-9, `${z.vels}: ${z.cents} ¢`);
  }
});

test("sfz2tsar --store (the desktop): the archive is written into the shell's store a piece at a time, the same archive", () => {
  // The shell's file store as storefile.py sees it (desktop-qt/src/filestore.cpp):
  // PUT makes a file, ?append adds the body, ?appendFrom another file, DELETE.
  const files = new Map();
  const log = [];
  const pathOf = (u) => decodeURIComponent(u.split("?")[0].replace(/^\/api\/files\/soundfonts\//, ""));
  globalThis.XMLHttpRequest = class {
    open(method, url, async) { this.method = method; this.url = url; this.async = async; }
    send(body) {
      assert.equal(this.async, false, "synchronous: a worker's converter waits for each");
      const [path, query = ""] = [pathOf(this.url), this.url.split("?")[1] ?? ""];
      log.push(`${this.method} ${path}${query ? "?" + query.split("=")[0] : ""}`);
      const bytes = body ? Uint8Array.from(body) : new Uint8Array(0);
      if (this.method === "PUT") files.set(path, bytes);
      else if (this.method === "DELETE") files.delete(path);
      else if (query === "append") files.set(path, Buffer.concat([files.get(path) ?? new Uint8Array(0), bytes]));
      else if (query.startsWith("appendFrom=")) {
        files.set(path, Buffer.concat([files.get(path), files.get(decodeURIComponent(query.slice(11)))]));
      }
      this.status = 204;
      this.responseText = "";
    }
  };
  try {
    const inputs = library();
    const made = JSON.parse(new TextDecoder().decode(runConverter(py, {
      ...sfzJob("/sfz/Lib", "Lib.tsar", "/out.json", "Lib", "Lib", { store: "/api/files/soundfonts" }),
      inputs, output: "/out.json", onLog: () => {},
    })));
    assert.deepEqual(made, [{ name: "Lib", file: "converting/Lib.tsar", stored: true }]);
    assert.deepEqual([...files.keys()], ["converting/Lib.tsar"], "the samples' file is gone, the archive waits under converting/");
    assert.ok(log.some((l) => l === "POST converting/Lib.tsar?appendFrom"), "the samples appended by the shell, not through the page");
    const [inMemory] = archiveOf(library(), "/sfz/Lib");
    assert.equal(Buffer.compare(Buffer.from(files.get("converting/Lib.tsar")), Buffer.from(inMemory)), 0,
      "byte for byte the archive made in memory");
  } finally {
    delete globalThis.XMLHttpRequest;
  }
});

test("sfz2tsar: a region is compiled once, and never answered with another's zones", () => {
  // An id is only an object's while it lives: a finished file's regions are
  // let go, and a later region may get one of their ids. The compile cache
  // holds the region itself, so a stale entry is never taken for it.
  lay(library());
  const got = JSON.parse(py.runPython(`
import json, tsar_common, sfz, sfz2tsar
bank = tsar_common.Bank()
c = sfz2tsar.Compiler(bank)
gone = tsar_common.Unsupported()
regions = sfz.parse_sfz('/sfz/Lib/Pads/pad.sfz', '/sfz/Lib/Pads')
for r in regions:
    r.ctl['sfz_dir'], r.ctl['sfz_root'] = '/sfz/Lib/Pads', '/sfz/Lib'
r = regions[0]
c.made[id(r)] = (object(), ['a zone of a region that is gone'])
zs = c(r, sfz.Ctx(r), lambda cx: 0, gone)
again = c(r, sfz.Ctx(r), lambda cx: 0, gone)
json.dumps([[z.sample.name for z in zs], [z is y for z, y in zip(zs, again)]])`));
  assert.deepEqual(got[0], ["pad"], "its own zone, not the stale entry");
  assert.deepEqual(got[1], [true], "and the same zone the second time");
});

test("the lazy pool addresses past 2^31 frames under Pyodide (wasm32: len() stops at 2^31 − 1)", () => {
  // Ivy Audio's Piano in 162 lays 2.2 × 10^9 frames in one program's virtual
  // pool; len() of a pool that size raised OverflowError here. Two samples
  // of 1.5 × 10^9 frames, never read, then one that is.
  const got = JSON.parse(py.runPython(`
import array, json, midi2taud
class H:
    def __init__(s, uid, frames, pcm=None):
        s.uid, s.frames, s.rate, s.name, s.pcm = uid, frames, 48000, 's%d' % uid, pcm
    def read(s, at, n):
        assert s.pcm is not None, 'a sample read that should not be'
        return array.array('h', s.pcm)
class MS:
    def __init__(s, h):
        s.smp, s.pair, s.a_start, s.data = h, None, 0, midi2taud.FrameCount(h.frames)
        s.data_r, s.rate, s.name = None, h.rate, h.name
big = 1500000000
pool = [MS(H(1, big)), MS(H(2, big)), MS(H(3, 4, [1, -2, 3, -4]))]
out, spans = midi2taud._whole_pool(None, pool, 16, lazy=True)
try:
    len(out); has_len = True
except TypeError:
    has_len = False
json.dumps(dict(offsets=[m.offset for m in pool], size=out.size, has_len=has_len,
                spans=[s[:2] for s in spans], tail=list(out[2 * big:2 * big + 4])))
`));
  assert.deepEqual(got.offsets, [0, 1500000000, 3000000000]);
  assert.equal(got.size, 3000000004);
  assert.equal(got.has_len, false, "LazyPool has no len(): its size is .size");
  assert.deepEqual(got.spans, [[0, 1500000000], [1500000000, 1500000000], [3000000000, 4]]);
  assert.deepEqual(got.tail, [1, -2, 3, -4]);
});
