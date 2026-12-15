// sfz2sf2.py — SFZ instruments to SoundFont 2 (the File view's Add SFZ
// folder…), run under Pyodide as the app runs it, on test/fixtures/sfz.js's
// small library: the SFZ syntax (#define, #include, <control> default_path,
// header inheritance, note names, backslash paths in another case), which
// regions sound, and how each opcode lands in the SoundFont.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "../../vendor/pyodide/pyodide.js";
import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, SF2TAUDIFY_SOURCE, SFZ2SF2_SOURCE, SAMPLEFILES_SOURCE, SF2TSAR_SOURCE,
  loadConverterRuntime, runConverter, sfzArgv, progressOf,
} from "../../src/convert/convert-core.js";
import { makeSfzLibrary, wav } from "../fixtures/sfz.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sources = {};
for (const name of CONVERTER_SOURCES) sources[name] = await readFile(root + "vendor/converters/" + name);
sources[SF2BANK_SOURCE] = await readFile(root + "src/convert/" + SF2BANK_SOURCE);
sources[SF2TSAR_SOURCE] = await readFile(root + "src/convert/" + SF2TSAR_SOURCE);
sources[SF2TAUDIFY_SOURCE] = await readFile(root + SF2TAUDIFY_SOURCE);
sources[SFZ2SF2_SOURCE] = await readFile(root + SFZ2SF2_SOURCE);
sources[SAMPLEFILES_SOURCE] = await readFile(root + SAMPLEFILES_SOURCE);
const py = await loadConverterRuntime({ loadPyodide, indexURL: root + "vendor/pyodide/", sources });
await py.loadPackage("numpy", { messageCallback: () => {} });

const library = () => makeSfzLibrary().map((f) => ({ path: "/sfz/" + f.path, bytes: f.bytes }));

/** Run sfz2sf2.py over the library: plain (an .sf2) or as the app does. */
function convert(argv, read) {
  const log = [];
  const out = runConverter(py, {
    script: SFZ2SF2_SOURCE, argv, inputs: library(), output: "/out.json",
    onLog: (line) => log.push(line), read,
  });
  return { out, log };
}

// The SoundFont read back: per preset, its zones with every generator the
// instrument's global zone gives them, and the sample headers.
const READ_SF2 = `
import json, struct, sys
def read(path):
    d = open(path, 'rb').read()
    pd, info, pos = {}, {}, 12
    while pos < len(d):
        cid, n = d[pos:pos+4], struct.unpack_from('<I', d, pos+4)[0]
        if cid == b'LIST':
            t, q = d[pos+8:pos+12], pos + 12
            while q < pos + 8 + n:
                sc, sn = d[q:q+4].decode(), struct.unpack_from('<I', d, q+4)[0]
                (pd if t == b'pdta' else info)[sc] = d[q+8:q+8+sn]
                q += 8 + sn + (sn & 1)
        pos += 8 + n + (n & 1)
    def bags(bag, gen, mod, b0, b1):
        out = []
        for b in range(b0, b1):
            g0, m0 = struct.unpack_from('<HH', bag, b*4)
            g1, m1 = struct.unpack_from('<HH', bag, b*4+4)
            gens = {}
            for g in range(g0, g1):
                op, = struct.unpack_from('<H', gen, g*4)
                fmt = '<H' if op in (43, 44) else '<h'
                gens[op] = struct.unpack_from(fmt, gen, g*4+2)[0]
            mods = [list(struct.unpack_from('<HHhHH', mod, m*10)) for m in range(m0, m1)]
            out.append((gens, mods))
        return out
    shdr = pd['shdr']
    samples = []
    for i in range(len(shdr)//46 - 1):
        r = shdr[i*46:(i+1)*46]
        st, en, ls, le, rate = struct.unpack_from('<IIIII', r, 20)
        samples.append(dict(name=r[:20].split(b'\\0')[0].decode(), frames=en-st, loop=[ls-st, le-st],
                            rate=rate, key=r[40], link=struct.unpack_from('<H', r, 42)[0],
                            type=struct.unpack_from('<H', r, 44)[0]))
    def zones_of(inst):
        b0 = struct.unpack_from('<H', pd['inst'], inst*22+20)[0]
        b1 = struct.unpack_from('<H', pd['inst'], inst*22+42)[0]
        zs, glob, gmods = [], {}, []
        for k, (g, m) in enumerate(bags(pd['ibag'], pd['igen'], pd['imod'], b0, b1)):
            if 53 not in g:
                glob, gmods = g, m
                continue
            z = dict(glob); z.update(g)
            zs.append(dict(gens={str(k): v for k, v in z.items()}, mods=m or gmods))
        return zs
    presets = []
    ph = pd['phdr']
    for i in range(len(ph)//38 - 1):
        prog, bank, b0 = struct.unpack_from('<HHH', ph, i*38+20)
        b1 = struct.unpack_from('<H', ph, i*38+38+24)[0]
        zones = []
        for g, _ in bags(pd['pbag'], pd['pgen'], pd['pmod'], b0, b1):
            zones += zones_of(g[41])
        presets.append(dict(name=ph[i*38:i*38+20].split(b'\\0')[0].decode(), bank=bank, program=prog, zones=zones))
    names = info['mtpn'].rstrip(b'\\0').decode().split('\\x1e')
    return json.dumps(dict(presets=presets, samples=samples, names=names,
                           comment=info['ICMT'].rstrip(b'\\0').decode('latin-1')))
`;
py.runPython(READ_SF2);
const readSf2 = (path) => JSON.parse(py.globals.get("read")(path));

const G = { pan: 17, attack: 34, decay: 36, sustain: 37, release: 38, keyRange: 43, velRange: 44,
  atten: 48, sampleID: 53, modes: 54, rootKey: 58 };
const range = (v) => [v & 0xff, v >> 8];

test("sfz2sf2: a folder → one SoundFont, its presets named by path (the mtpn long names)", () => {
  const { out: sf2 } = convert(["/sfz/Lib", "-o", "/out.sf2", "--manifest", "/out.json"],
    (p) => readSf2("/out.sf2"));
  assert.deepEqual(sf2.names, ["Keys/piano", "Keys/switch (Loud)", "Keys/switch (Soft)", "Pads/pad"],
    "every .sfz in path order; a keyswitched one per switch, the default first");
  assert.deepEqual(sf2.presets.map((p) => [p.bank, p.program]), [[0, 0], [0, 1], [0, 2], [0, 3]]);
  assert.equal(sf2.presets[1].name, "Keys/switch (Loud)", "19 characters fit the record itself");
  assert.match(sf2.comment, /1 regions whose sample is missing/);
  assert.match(sf2.comment, /a FLAC file without its STREAMINFO/, "a damaged FLAC is reported, its region left out");
  assert.match(sf2.comment, /trigger=release/);
  assert.match(sf2.comment, /round-robin/);
});

test("sfz2sf2: inheritance, #define/#include, note names, levels, crossfade bands, envelopes", () => {
  const { out: sf2 } = convert(["/sfz/Lib", "-o", "/out.sf2"], () => readSf2("/out.sf2"));
  const piano = sf2.presets[0];
  const soft = sf2.samples.findIndex((s) => s.name === "piano_soft");
  const loud = sf2.samples.findIndex((s) => s.name === "piano_loud");
  assert.ok(soft >= 0 && loud >= 0, "Piano_SOFT.WAV under samples\\ found as samples/piano_soft.wav");
  const zs = (si) => piano.zones.filter((z) => z.gens[G.sampleID] === si);
  for (const z of piano.zones) {
    assert.deepEqual(range(z.gens[G.keyRange]), [60, 71], "lokey=c4 hikey=b4: c4 is 60");
    assert.equal(z.gens[G.rootKey], undefined, "a4 (69) is the sample header's own key");
    assert.equal(z.gens[G.release], Math.round(1200 * Math.log2(0.5 * 100 / (160 / Math.log(10)))),
      "ampeg_release from the #include'd <global>, a 69.49 dB fall stretched to SF2's 100 dB");
    assert.equal(z.gens[G.decay], Math.round(1200 * Math.log2(100 / (160 / Math.log(10)))));
    assert.equal(z.gens[G.sustain], 60, "ampeg_sustain 50 % is 6.02 dB down");
  }
  assert.equal(sf2.samples[soft].key, 69);
  assert.deepEqual(sf2.samples[soft].loop, [10000, 19100], "the smpl loop; its end is the loop's last frame");
  assert.equal(zs(soft)[0].gens[G.modes], 1, "a sample with a loop loops (loop_continuous)");
  assert.equal(zs(loud)[0].gens[G.modes], undefined, "one without plays once");

  // hivel=$LOUD0 → 60; crossfades 40…60 by velocity: bands, gains complementary
  const vr = (z) => range(z.gens[G.velRange] ?? 0x7f00);
  const softBands = zs(soft).map(vr), loudBands = zs(loud).map(vr);
  assert.equal(softBands[0][0], 1);
  assert.equal(softBands.at(-1)[1], 59, "silent from xfout_hivel on");
  assert.equal(loudBands[0][0], 41, "silent up to xfin_lovel");
  assert.equal(loudBands.at(-1)[1], 127);
  assert.ok(softBands.length > 2 && loudBands.length > 2, "the crossfades are cut into bands");
  const atten = (z) => (z.gens[G.atten] ?? 0) * 0.4 / 10;      // dB, as the players hear it
  const loudTop = zs(loud).at(-1);
  assert.ok(Math.abs(atten(loudTop) - 6) < 0.05, `volume=-6 at full velocity: ${atten(loudTop)} dB`);
  const at50 = (list) => list.find((z) => vr(z)[0] <= 50 && vr(z)[1] >= 50);
  const g = (db) => 10 ** (-db / 20);
  const power = g(atten(at50(zs(soft)))) ** 2 + (g(atten(at50(zs(loud)))) / g(6)) ** 2;
  assert.ok(Math.abs(power - 1) < 0.25, `equal power in the crossfade: ${power}`);
});

test("sfz2sf2: a 24-bit stereo sample is a linked pair; width, pan, a boost, one_shot, the attack", () => {
  const { out: sf2 } = convert(["/sfz/Lib", "-o", "/out.sf2"], () => readSf2("/out.sf2"));
  const pad = sf2.presets[3];
  const l = sf2.samples.findIndex((s) => s.name === "padL"), r = sf2.samples.findIndex((s) => s.name === "padR");
  assert.deepEqual([sf2.samples[l].type, sf2.samples[r].type, sf2.samples[l].link, sf2.samples[r].link], [4, 2, r, l]);
  assert.equal(sf2.samples[l].rate, 48000);
  const side = (si) => pad.zones.find((z) => z.gens[G.sampleID] === si);
  assert.equal(side(l).gens[G.pan], 5 * (-50 + 20), "width 50 spreads the pair, pan 20 moves it");
  assert.equal(side(r).gens[G.pan], 5 * (50 + 20));
  assert.equal(side(l).gens[G.atten], undefined, "volume=+6 cannot be a boost: the preset is lowered instead");
  assert.equal(side(l).gens[G.attack], Math.round(1200 * Math.log2(0.1)));
  assert.equal(side(l).gens[G.decay], 0, "0.6949 s of SFZ decay is SF2's 1 s");
  assert.equal(side(l).gens[G.sustain], 200);
  assert.equal(side(l).gens[G.release], 8000, "one_shot: the longest release, so a note-off barely touches it");
});

test("sfz2sf2: the .sf2, a manifest, progress (the library makes an archive: tsar.test.js)", () => {
  const progress = [];
  const out = runConverter(py, {
    script: SFZ2SF2_SOURCE,
    argv: ["/sfz/Lib", "-o", "/out.sf2", "--manifest", "/out.json", "--name", "Lib", "--progress"],
    inputs: library(), output: "/out.json",
    onLog: (line) => { const f = progressOf(line); if (f !== null) progress.push(f); },
    read: (p) => JSON.parse(new TextDecoder().decode(p.FS.readFile("/out.json"))).map((part) => {
      const bytes = p.FS.readFile(part.file);
      p.FS.unlink(part.file);
      return { ...part, bytes };
    }),
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "Lib");
  const sf2 = out[0].bytes;
  assert.equal(Buffer.from(sf2.subarray(8, 12)).toString(), "sfbk");
  assert.ok(Buffer.from(sf2).includes("mtpn"), "the long names ride in INFO");
  assert.ok(progress.length >= 2 && progress.every((f, i) => i === 0 || f >= progress[i - 1]), `${progress}`);
  assert.equal(progress.at(-1), 1);

  // …and the bank build reads the long names
  const list = JSON.parse(Buffer.from(runConverter(py, {
    script: SF2BANK_SOURCE, argv: ["list", "/in.sf2", "/list.json"],
    inputs: [{ path: "/in.sf2", bytes: sf2 }], output: "/list.json", onLog: () => {},
  })).toString());
  assert.deepEqual(list.map((p) => p.name), ["Keys/piano", "Keys/switch (Loud)", "Keys/switch (Soft)", "Pads/pad"]);
  assert.deepEqual(list.map((p) => p.stereo), [false, false, false, true]);
});

test("sfz2sf2: a folder SoundFont 2 cannot hold whole is written per subfolder", () => {
  // The 16-bit limit lowered so this little library overflows it
  for (const f of library()) {
    py.FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")));
    py.FS.writeFile(f.path, f.bytes);
  }
  const parts = JSON.parse(py.runPython(`
import sys, json
sys.argv = ['sfz2sf2.py']
import sfz2sf2 as S
presets, recs, gone, wavs, n = S.collect('/sfz/Lib', lambda f: None)
S.REC_TABLE[:] = recs
S.finish_levels(presets)
whole = S.plan_instruments(presets)
S.LIMIT = whole.ngen - 1
out = [(name, [p.name for p in ps], prefix) for name, ps, prefix in S.split_parts('Lib', presets, recs)]
S.LIMIT = 0xFFFF
json.dumps(out)`));
  assert.deepEqual(parts.map((p) => [p[0], p[2]]), [["Lib – Keys", "Keys/"], ["Lib – Pads", "Pads/"]]);
});

test("sfz2sf2: the syntax — a value runs to the next opcode, headers mid-line, note names", () => {
  const got = JSON.parse(py.runPython(`
import json, sfz2sf2 as S
toks = list(S.tokens('<region>sample=My Piano C4.wav lokey=c#-1 hikey=B9 // x'))
json.dumps([toks, [S.note_value(v) for v in ('c4', 'c#-1', 'Bb3', 'B9', '61', 'x')]])`));
  assert.deepEqual(got[0], [["region", null], ["sample", "My Piano C4.wav"], ["lokey", "c#-1"], ["hikey", "B9 // x"]]);
  assert.deepEqual(got[1], [60, 1, 58, 131, 61, null]);
});

test("sfz2sf2: samples beyond the picked folder — the exit names where they are, as one line", () => {
  // An orchestra keeping its samples in a sibling folder (Virtual Playing
  // Orchestra: Brass/*.sfz read ../libs/…), picked one section at a time.
  const horn = new TextEncoder().encode("<region> sample=..\\libs\\Horn\\c4.wav pitch_keycenter=60\n");
  const brass = [{ path: "/orch/Brass/horn.sfz", bytes: horn }];
  const tone = Array.from({ length: 2000 }, (_, i) => Math.round(8000 * Math.sin(i / 10)));
  const libs = [{ path: "/orch/libs/Horn/c4.wav", bytes: wav([tone]) }];
  const run = (inputs, dir) => runConverter(py, {
    script: SFZ2SF2_SOURCE, argv: sfzArgv(dir, "/o.tsar", "/o.json", "x"),
    inputs, output: "/o.json", onLog: () => {}, cleanup: ["/o.tsar"],
  });
  assert.throws(() => run(brass, "/orch/Brass"),
    (err) => err.message === "error: samples outside the folder: ../libs", "the converter's own line, no traceback");
  // The same section with its samples, picked from the folder holding both
  const made = JSON.parse(new TextDecoder().decode(run([...brass, ...libs], "/orch")));
  assert.equal(made.length, 1);
});

test("sfz2sf2: amp_veltrack between 0 and 100 blends AMPLITUDE (sfizz), and scales a velcurve", () => {
  // sfizz RegionStateful.cpp velocityCurve: c = velcurve or (v/127)²,
  // gain = 1 − t(1 − c) for t ≥ 0, |t|(1 − c) below. At 50 the quietest note
  // is about −6 dB, where half of the default curve's decibels was −42.
  const tone = Array.from({ length: 2000 }, (_, i) => Math.round(8000 * Math.sin(i / 10)));
  const text = (s) => new TextEncoder().encode(s);
  const lay = (files) => files.forEach((f) => {
    py.FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")));
    py.FS.writeFile(f.path, f.bytes);
  });
  lay([
    { path: "/vt/Lib/a.wav", bytes: wav([tone]) },
    { path: "/vt/Lib/half.sfz", bytes: text("<region> sample=a.wav amp_veltrack=50\n") },
    { path: "/vt/Lib/neg.sfz", bytes: text("<region> sample=a.wav amp_veltrack=-100\n") },
    { path: "/vt/Lib/curve.sfz", bytes: text("<region> sample=a.wav amp_velcurve_1=0.2 amp_veltrack=50\n") },
    { path: "/vt/Lib/off.sfz", bytes: text("<region> sample=a.wav amp_veltrack=0 amp_velcurve_64=0.1\n") },
    { path: "/vt/Lib/full.sfz", bytes: text("<region> sample=a.wav\n") },
  ]);
  const got = JSON.parse(py.runPython(`
import json, sfz2sf2 as S
presets, recs, gone, wavs, n = S.collect('/vt/Lib', lambda f: None)
out = {}
for p in presets:
    out[p.name] = [dict(lo=z.gens[S.G['velRange']] & 0xff, hi=z.gens[S.G['velRange']] >> 8,
                        db=z.gain_db, amt=[m[2] for m in z.mods if m[0] == 0x0502])
                   for z in p.zones]
json.dumps(dict(zones=out, f=[S.velocity_gain(None, 50)(v) for v in (1, 64, 127)]))`));
  const blend = (t, c) => (t >= 0 ? 1 - t * (1 - c) : -t * (1 - c));
  const db = (g) => 20 * Math.log10(g);
  assert.deepEqual(got.f.map((x) => +x.toFixed(6)),
    [1, 64, 127].map((v) => +blend(0.5, (v / 127) ** 2).toFixed(6)));
  const check = (name, gainAt) => {
    const zs = got.zones[name];
    assert.ok(zs.length > 1, `${name}: cut into velocity bands`);
    assert.ok(zs.every((z) => z.amt.join() === "0"), `${name}: the default velocity modulator replaced by none`);
    // levels relative to the loudest band, against sfizz's at each band's middle
    const top = Math.max(...zs.map((z) => z.db));
    const wants = zs.map((z) => db(gainAt(Math.floor((z.lo + z.hi) / 2))));
    const topWant = Math.max(...wants);
    zs.forEach((z, i) => {
      const want = wants[i] - topWant;
      assert.ok(Math.abs(z.db - top - want) < 1.6, `${name} ${z.lo}–${z.hi}: ${(z.db - top).toFixed(2)} dB, sfizz ${want.toFixed(2)}`);
    });
    return zs;
  };
  const half = check("half", (v) => blend(0.5, (v / 127) ** 2));
  assert.ok(half[0].db - Math.max(...half.map((z) => z.db)) > -7, "the quietest band near −6 dB, not −42");
  check("neg", (v) => blend(-1, (v / 127) ** 2));
  const curve = (v) => (v <= 1 ? 0.2 : 0.2 + (0.8 * (v - 1)) / 126);
  check("curve", (v) => blend(0.5, curve(v)));
  assert.equal(got.zones.off.length, 1, "amp_veltrack=0 ignores the curve: one zone, flat");
  assert.deepEqual(got.zones.off[0].amt, [0]);
  assert.equal(got.zones.full.length, 1, "the default: one zone…");
  assert.deepEqual(got.zones.full[0].amt, [], "…on the default modulator");
});

test("sfz2sf2: pitch_veltrack is the cents at velocity 127, in proportion, as bands of tuning", () => {
  const tone = Array.from({ length: 2000 }, (_, i) => Math.round(8000 * Math.sin(i / 10)));
  py.FS.mkdirTree("/pv/Lib");
  py.FS.writeFile("/pv/Lib/a.wav", wav([tone]));
  py.FS.writeFile("/pv/Lib/up.sfz", new TextEncoder().encode("<region> sample=a.wav amp_veltrack=0 pitch_veltrack=600 tune=20\n"));
  py.FS.writeFile("/pv/Lib/none.sfz", new TextEncoder().encode("<region> sample=a.wav\n"));
  const got = JSON.parse(py.runPython(`
import json, sfz2sf2 as S
presets, recs, gone, wavs, n = S.collect('/pv/Lib', lambda f: None)
out = {}
for p in presets:
    out[p.name] = [dict(lo=z.gens[S.G['velRange']] & 0xff, hi=z.gens[S.G['velRange']] >> 8,
                        cents=100 * z.gens.get(S.G['coarseTune'], 0) + z.gens.get(S.G['fineTune'], 0)) for z in p.zones]
json.dumps(out)`));
  assert.equal(got.none.length, 1);
  assert.equal(got.none[0].cents, 0);
  assert.ok(got.up.length > 3, "cut into velocity bands");
  for (const z of got.up) {
    const mid = Math.floor((z.lo + z.hi) / 2);
    assert.ok(Math.abs(z.cents - (20 + (600 * mid) / 127)) <= 8, `${z.lo}–${z.hi}: ${z.cents} ¢`);
  }
});
