// Logic Pro's own numbers (item 416): exs24.py's scales — the filter's cutoff
// and resonance, key and velocity into the cutoff, Level via Vel and its
// curve, the envelopes, LFO 1, the velocity crossfade, pan, the release
// trigger's decay — against what the Sampler did in the measurement job, as
// exs2tsar.py compiles them into the archive's zones.
//
// The instruments the job saved (the user's own Logic Pro 12.4 output), their
// readings and measurements.json (what analysis/analyse.py found in the
// bounces) live OUT OF TREE, tsvm reference_materials/exs24/logic-measurements/
// (EXS24_LOGIC overrides); the test skips where they are not. It runs
// exs2tsar.py itself, with python3, on those saved instruments — every sample
// they name answered by one silent stub of 48 kHz (the job's samples are not
// kept), so what is checked is what a zone becomes, not what it plays.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = (process.env.EXS24_LOGIC || "/home/torvald/Documents/tsvm/reference_materials/exs24/logic-measurements").replace(/\/$/, "") + "/";
const have = existsSync(dir + "measurements.json");
const skip = have ? false : "the Logic measurements are not at " + dir;
const M = have ? JSON.parse(readFileSync(dir + "measurements.json", "utf8")) : null;

let python = true;
try { execFileSync("python3", ["-c", "import numpy"], { stdio: "ignore" }); } catch { python = false; }

/** exs2tsar's compile of the saved instruments `names`: {name: {inst, zones, rel, notes}} — the
 *  instrument's numbers as the compile reads them, its programs' zones (every turn's) and its
 *  release instrument's, each zone's physical fields; the report's notes. */
function convert(names) {
  const code = `
import json, os, struct, sys, tempfile
sys.path[:0] = [${JSON.stringify(root + "src/convert")}, ${JSON.stringify(root)}]
import tsar_common, exs24 as E, exs2tsar
stub = os.path.join(tempfile.mkdtemp(prefix='exs-logic-'), 'stub.wav')
n = 48000 * 30
with open(stub, 'wb') as fh:
    fh.write(b'RIFF' + struct.pack('<I', 36 + 2 * n) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 48000, 96000, 2, 16)
             + b'data' + struct.pack('<I', 2 * n) + bytes(2 * n))
class Stub:
    def find(self, s):
        return stub
def zd(z):
    fc = z.filter_fc
    return dict(keys=[z.keylo, z.keyhi], vels=[z.vello, z.velhi], root=z.rootkey, cents=z.tune_cents,
                scale=z.scale, pan=z.pan, atten=z.atten_cb, curve=list(z.curve), modes=z.modes,
                xfade=z.xfade, attack=z.env_attack, hold=z.env_hold, delay=z.env_delay, decay=z.env_decay,
                sustain=z.env_sustain_cb, release=z.env_release,
                cutoff=None if fc == 13500.0 else 8.176 * 2 ** (fc / 1200.0), res=z.filter_q / 10.0,
                fil_vel=z.fil_veltrack, me2filt=z.me2filt, me2pitch=z.me2pitch,
                m=dict(attack=z.m_attack, decay=z.m_decay, release=z.m_release, sustain=z.m_sustain_pc),
                vib=[z.vib_cents, z.vib_hz, z.vib_delay])
out = {}
for name in json.loads(sys.argv[2]):
    x = E.read_exs(open(sys.argv[1] + name + '.exs', 'rb').read())
    bank, gone = tsar_common.Bank(), tsar_common.Unsupported()
    ps = exs2tsar.instrument_presets(x, name, Stub(), {}, bank, gone)
    I = exs2tsar.Instrument(x, tsar_common.Unsupported())
    zones = [zd(z) for p in ps for q in [p] + [a for a in p.alts if a is not None] for z in q.zones]
    rel = [zd(z) for p in ps if p.rel is not None for z in p.rel.zones]
    inst = dict(env1_vel=I.env1_vel, attack=E.env_seconds(I.env['attack']), pitch_vel=I.pitch_vel,
                law=[I.vel_gain(v) for v in range(1, 128)])
    out[name] = dict(inst=inst, zones=zones, rel=rel, notes=gone.notes)
print(json.dumps(out))`;
  return JSON.parse(execFileSync("python3", ["-c", code, dir, JSON.stringify(names)],
    { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }));
}
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (±${tol})`);
const ratio = (a, b, tol, what) => assert.ok(Math.abs(Math.log(a / b)) <= Math.log(1 + tol), `${what}: ${a} vs ${b} (×${1 + tol})`);
const FACTOR4 = Math.sqrt(2 ** 0.25 - 1);               // four one-pole sections, −3 dB at 0.435 of the corner
const KNOB_CENTS = 1200 * Math.log2(1000);              // a cutoff modulation of 100 %: the knob's whole travel
const dbAt = (z, v) => -z.curve[v - 1] / 10;            // a zone's level at velocity v, its velocity law's
const zoneAt = (zones, key) => zones.find((z) => z.keys[0] <= key && key <= z.keys[1]);

test("Logic: the cutoff knob is 20 Hz … 20 kHz, exponential, the corner of four one-pole sections", { skip: skip || !python }, () => {
  const names = Object.keys(M.cutoffCorner).map((c) => `F1-lp24-cut${String(c).padStart(3, "0")}`);
  const got = convert(names);
  for (const c of Object.keys(M.cutoffCorner)) {
    const z = got[`F1-lp24-cut${String(c).padStart(3, "0")}`].zones[0];
    if (c === "100") { assert.equal(z.cutoff, null, "a wide-open filter is no filter"); continue; }
    ratio(z.cutoff / FACTOR4, M.cutoffCorner[c], 0.15, `knob ${c} %`);
  }
});

test("Logic: resonance is a ladder's feedback, 0.006 × the knob, held under self-oscillation", { skip: skip || !python }, () => {
  const res = [0, 25, 50, 75, 100];
  const names = res.map((r) => `F3-lp24-cut050-reso${String(r).padStart(3, "0")}`);
  const got = convert(names);
  const dbOf = (k) => 20 * Math.log10((1 + k) / (4 - k));
  res.forEach((r, i) => {
    const z = got[names[i]].zones[0];
    const k = M.resonanceK["50"][String(r)];
    if (r === 0) { assert.equal(z.res, 0); return; }
    near(z.res, Math.max(0, Math.min(40, dbOf(Math.min(k, 3.93)))), r < 75 ? 1.5 : 4, `resonance ${r} %`);
  });
  near(M.resonanceK["50"]["25"], 1.5, 0.1, "k at 25 %");
  near(M.resonanceK["50"]["50"], 3.0, 0.15, "k at 50 %");
  assert.ok(M.resonanceK["50"]["100"] < 4 && M.resonanceK["50"]["100"] > 3.85, "held under 4");
});

test("Logic: key tracking moves the cutoff 10 octaves × depth over 64 keys from key 60; velocity over 127 steps", { skip: skip || !python }, () => {
  const got = convert(["F4-lp24-cut030-keytrackcutoff-100", "F5-lp24-cut030-veltrackcutoff-50"]);
  // measured: C3 and C5 sit 1.85 octaves either side of key 60 (the untracked 162 Hz) at depth 100 %
  const oct = (a, b) => Math.log2(a / b);
  near(oct(M.keyTracking.C5, M.keyTracking.untracked), 12 / 64 * Math.log2(1000), 0.1, "C5");
  near(oct(M.keyTracking.untracked, M.keyTracking.C3), 12 / 64 * Math.log2(1000), 0.1, "C3");
  // the compile bakes it at the zone's middle key (keys 24…108: 66)
  const k = got["F4-lp24-cut030-keytrackcutoff-100"].zones[0];
  const base = 20 * 1000 ** 0.3 * FACTOR4;
  near(Math.log2(k.cutoff / base), 6 / 64 * Math.log2(1000), 0.02, "baked at key 66");
  // velocity: depth 50 % = 5 octaves at velocity 127, in cents on the cutoff
  near(got["F5-lp24-cut030-veltrackcutoff-50"].zones[0].fil_vel, 0.5 * KNOB_CENTS, 1, "the cutoff's velocity track");
  near(oct(M.velocityCutoff["127"][0], M.velocityCutoff["1"][0]), 0.5 * Math.log2(1000) * 126 / 127, 0.25, "measured 127 vs 1");
  near(oct(M.velocityCutoff["64"][0], M.velocityCutoff["1"][0]), 0.5 * Math.log2(1000) * 63 / 127, 0.2, "measured 64 vs 1");
});

test("Logic: Level via Vel is linear in dB along the curved velocity", { skip: skip || !python }, () => {
  const files = { depth0: "V1-vel-0dB-the-minimum", depth24: "V1-vel-24dB-the-half", depth30curveM10: "V1-vel-30dB-the-default",
    depth48: "V1-vel-48dB-the-maximum", depth30curve0: "V2-velcurve-000", depth30curveP20: "V2-velcurve-020-maximum",
    depth30curveM20: "V2-velcurve-M020-minimum" };
  const got = convert(Object.values(files));
  const vels = [1, 16, 32, 64, 96, 127];
  const tol = { depth30curveP20: 1.0, depth30curveM20: 0.7 };
  for (const [key, name] of Object.entries(files)) {
    const z = got[name].zones[0];
    if (key === "depth0") { assert.ok(z.curve.every((c) => c === 0), "no depth: a flat curve"); continue; }
    vels.forEach((v, i) => near(dbAt(z, v), M.velocityLaw[key][i], (tol[key] ?? 0.5) + (v < 8 ? 0.4 : 0), `${key} at ${v}`));
  }
});

test("Logic: envelopes — release 20 dB a time, decay to the sustain in its time, times 10 s × (v/127)⁴", { skip: skip || !python }, () => {
  const e2 = convert(["E2"]).E2.zones[0];
  near(e2.attack, 0.977, 0.003, "attack");
  // the builder's release is the time of a 100 dB fall; Logic's falls 20 dB in its time
  near(e2.release * 20 / 100, 0.977, 0.003, "release time");
  near(M.envelope.releaseDbPerSecond, -20 / 0.977, 0.1, "release rate");
  near(M.envelope["attackTimeTo0.5"], 0.977, 0.005, "attack, measured");
  // the sustain: one measured point, −7.0 dB
  near(-e2.sustain / 10, M.envelope.sustainDb, 0.1, "sustain level");
  // the decay reaches it in 977 ms: its dB a second, in the builder's time for 100 dB
  near(-M.envelope.decayDbPerSecond * e2.decay, 100, 1.5, "decay's rate");
});

test("Logic: LFO 1 → pitch ±1200 cents at 100 %, the rate parameter in hertz; on the volume it is left out", { skip: skip || !python }, () => {
  const names = ["L1-LFO-pitch+1200c-1hz", "L3-LFO-2hz-pitch+1200c-bipolar-sine", "L1-LFO-pitch+1200c-5.15hz", "L1-LFO-pitch+1200c-35hz-fastest",
    "L1-LFO-volume+100-5.15hz", "L1-LFO-volume+030-5.15hz", "L3-LFO-2hz-pitch+1200c-bipolar-sine-fadein-1000ms",
    "L3-LFO-2hz-pitch+1200c-bipolar-square", "L3-LFO-2hz-pitch+1200c-unipolar-sine"];
  const got = convert(names);
  [["71", 0], ["83", 1], ["99", 2], ["127", 3]].forEach(([raw, i]) => {
    const [cents, hz] = got[names[i]].zones[0].vib;
    ratio(hz, M.lfoRate[raw].hz, 0.03, `rate ${raw}`);
    assert.equal(cents, 1200);
    near(M.lfoRate[raw].cents, 1200, 80, `measured swing ${raw}`);     // the instantaneous frequency's own error
  });
  for (const i of [4, 5]) assert.equal(got[names[i]].notes["LFOs on the volume (left out)"], 1, names[i]);
  near(M.lfoVolumeDepth["100"], 1.0, 0.03, "measured, 100 %");
  near(M.lfoVolumeDepth["30"], 0.3, 0.01, "measured, 30 %");
  near(got[names[6]].zones[0].vib[2], 0.7, 0.001, "a 1 s fade-in as a 0.7 s delay");
  assert.equal(got[names[7]].notes["LFO waveforms other than sine and triangle (played as a sine)"], 1);
  assert.equal(got[names[8]].notes["unipolar LFOs (played bipolar)"], 1);
});

test("Logic: the group's velocity crossfade — the neighbour fades in over the width, 1 − d/w or its root", { skip: skip || !python }, () => {
  const names = ["Ze-xfade064-lingain", "Ze-xfade064-equpwr", "Ze-xfade127-lingain", "Ze-xfade064-lindb", "Ze-xfade064-off", "Ze-xfade000-equpwr"];
  const got = convert(names);
  // a layer's own share of its level: its curve over the instrument's velocity law
  const fade = (r, z, v) => (v < z.vels[0] || v > z.vels[1] ? 0 : 10 ** (-z.curve[v - 1] / 200) / r.inst.law[v - 1]);
  const layers = (r) => [...r.zones].sort((p, q) => p.vels[0] - q.vels[0]);
  // measured: the saw layer (65…127) at velocities 56 and 64, the square layer (…64) at 72; each relative to its own full level
  const full = [0.262, 0.32, 0.385];
  for (const [name, key] of [["Ze-xfade064-lingain", "lingain/64"], ["Ze-xfade064-equpwr", "equpwr/64"], ["Ze-xfade127-lingain", "lingain/127"]]) {
    const r = got[name], [a, b] = layers(r);
    const m = M.velocityCrossfade[key];
    near(fade(r, b, 56), m[0][1] / full[0], 0.03, `${name}: saw layer at 56`);
    near(fade(r, b, 64), m[1][1] / full[1], 0.03, `${name}: saw layer at 64`);
    near(fade(r, a, 72), m[2][0] / full[2], 0.03, `${name}: square layer at 72`);
    near(fade(r, a, 56), 1, 1e-9, "the layer's own range is untouched");
  }
  assert.equal(got["Ze-xfade064-lindb"].notes["velocity crossfades of the linear-decibel curve (played as a short linear one)"], 2);
  // linear dB: −0.73 dB a velocity step at width 64: at 64 the saw is 0.92, at 56 0.47
  near(M.velocityCrossfade["lindb/64"][1][1] / full[1], 0.919, 0.02, "measured linear dB at 64");
  assert.equal(layers(got["Ze-xfade064-off"])[1].vels[0], 65, "the Off curve crossfades nothing");
  assert.equal(layers(got["Ze-xfade000-equpwr"])[1].vels[0], 65, "a width of 0 neither");
});

test("Logic: zone pan runs to ±100, volumes are decibels, a release-trigger group decays 20 dB a Time", { skip: skip || !python }, () => {
  const got = convert(["Zc-panM050", "Zc-panM100", "Zd-zonevolM12.00-groupvolM12.00", "Zf-reltrig-time300"]);
  assert.equal(got["Zc-panM050"].zones[0].pan, -250, "half left, a full side 500");
  assert.equal(got["Zc-panM100"].zones[0].pan, -500);
  near(M.pan.M050[0] - M.pan.M050[1], 6.02, 0.05, "half left: the right is 6 dB down, the left untouched");
  assert.equal(got["Zd-zonevolM12.00-groupvolM12.00"].zones[0].atten, 240, "−24 dB");
  near(M.volumes["zonevolM12.00-groupvolM12.00"] - M.volumes.none, -24, 0.01, "measured, zone + group");
  const rel = got["Zf-reltrig-time300"].rel[0];
  near(rel.decay * 20 / 100, 0.3, 0.001, "the decay: Time 300 ms of 20 dB");
  assert.equal(rel.sustain, 1440, "to silence");
  near(M.releaseTriggerDecay.dbPerSecond, -20 / 0.3, 2, "measured rate");
});

test("Logic: ENV2 into the cutoff, the filter types it does not convert", { skip: skip || !python }, () => {
  const names = ["F6-lp24-cut010-env2-atk0-dec498-sus0-amount100", "F6-lp24-cut010-env2-atk0-dec498-sus0-amount50",
    "F2-hp12-creamy", "F2-bp12-edgy", "F2-lp6-lush", "F2-lp12-lush", "F2-lp18-lush", "F7-lp24-cut050-drive050"];
  const got = convert(names);
  const full = got[names[0]].zones[0];
  near(full.me2filt, KNOB_CENTS, 1, "depth 100 %");
  near(got[names[1]].zones[0].me2filt, 0.5 * KNOB_CENTS, 1, "depth 50 %");
  // measured again with batch 3's pitch: the fall from the top to the sustain takes 1.095 × the screen's time
  near(full.m.decay, 0.498 * 1.095, 0.002, "decay 498 ms");
  assert.equal(full.m.sustain, 1000, "a sustain of 0: the whole travel below the peak");
  assert.equal(got[names[2]].zones[0].cutoff, null);
  assert.equal(got[names[2]].notes["high-pass, band-pass, band-reject and peak filters"], 1);
  assert.equal(got[names[3]].notes["high-pass, band-pass, band-reject and peak filters"], 1);
  // the types differ by their slope: n sections of one corner, each given the cascade's −3 dB point
  const hz = (i) => got[names[i]].zones[0].cutoff;
  ratio(hz(4), 632.46 * 1, 0.01, "LP 6 dB");
  ratio(hz(5), 632.46 * Math.sqrt(2 ** 0.5 - 1), 0.01, "LP 12 dB");
  ratio(hz(6), 632.46 * Math.sqrt(2 ** (1 / 3) - 1), 0.01, "LP 18 dB");
  assert.equal(got[names[7]].notes["filter drive"], 1);
  // the measured slopes at knob 50 %: one section to four, from 1 kHz to 2 kHz
  const fall = (n) => M.typeLevels[n]["1000"] - M.typeLevels[n]["2000"];
  near(fall("lp6"), 4.8, 0.7, "LP 6 slope");
  near(fall("lp24"), 19.4, 1.2, "LP 24 slope");
});

test("Logic: a loop's crossfade is stored in milliseconds, its curve in the zone's mode byte", { skip: skip || !python }, () => {
  const got = convert(["X-linear", "X-equalpower"]);
  const lin = got["X-linear"].zones[0], pow = got["X-equalpower"].zones[0];
  // the job typed 12345 samples at 48 kHz: 257 ms stored, the audio's crossfade 12331-12333 frames long
  near(lin.xfade[0], 12345, 48, "linear");
  near(pow.xfade[0], 12345, 48, "equal power");
  near(M.loopCrossfade["X-linear"].lengthFrames, lin.xfade[0], 12, "measured length");
  assert.deepEqual([lin.xfade[1], pow.xfade[1]], [false, true], "linear, then equal power");
  assert.equal(lin.modes, 1, "a loop that goes on");
});

// ---------------------------------------------------------------- batch 2
const have2 = have && existsSync(dir + "measurements2.json");
const skip2 = have2 ? false : "measurements2.json is not at " + dir;
const M2 = have2 ? JSON.parse(readFileSync(dir + "measurements2.json", "utf8")) : null;

test("Logic: ENV1's sustain is (v/127)² of the amplitude, to the whole decibel (rounded down)", { skip: skip2 || !python }, () => {
  const rows = M2.sustain.filter((r) => r.raw > 0);
  const got = convert(M2.sustain.map((r) => `S1-sustain${String(r.screenPermille).padStart(4, "0")}`));
  for (const r of M2.sustain) {
    const z = got[`S1-sustain${String(r.screenPermille).padStart(4, "0")}`].zones[0];
    if (r.raw === 127) { assert.equal(z.sustain, 0, "the top is no stage"); continue; }
    if (r.raw === 0) { assert.equal(z.sustain, 1440, "silence"); continue; }
    near(-z.sustain / 10, r.db, 0.05, `raw ${r.raw}`);
    near(r.screenPermille / 1000, (r.raw / 127) ** 2, 0.002, `the screen's percentage at raw ${r.raw}`);
  }
  assert.ok(rows.length >= 9);
});

test("Logic: ENV1's decay is a straight line in decibels that reaches the sustain in its time; a sustain of 0 falls 20 dB in it", { skip: skip2 || !python }, () => {
  const names = Object.keys(M2.decay);
  const got = convert(names);
  for (const b of names) {
    const z = got[b].zones[0], m = M2.decay[b];
    const rate = 100 / z.decay;                                      // dB a second: the builder's time is 100 dB's
    const measured = -m.dbAt["0.5"] / 0.5;
    near(rate, measured, 0.04 * measured + 0.05, `${b}: the rate`);
  }
});

test("Logic: velocity into Env 1 Attack is a matrix row, 10 s × (amount/1000)⁴ added at velocity 127, in proportion to velocity", { skip: skip2 || !python }, () => {
  const names = Object.keys(M2.velocityAttack);
  const got = convert(names);
  const base = M2.velocityAttack[names[0]].rise10to90[0];            // a 977 ms attack's 10…90 % rise
  for (const b of names) {
    const { inst } = got[b], m = M2.velocityAttack[b];
    const attack = (rise) => 0.977 * rise / base;                    // the attack time a rise stands for
    const v2 = inst.env1_vel.attack ?? 0;
    near(attack(m.rise10to90[2]) - attack(m.rise10to90[0]), v2 * 126 / 127, 0.1 + 0.03 * Math.abs(v2), `${b}: velocity 127 against 1`);
    near(attack(m.rise10to90[1]) - attack(m.rise10to90[0]), v2 * 63 / 127, 0.1 + 0.03 * Math.abs(v2), `${b}: velocity 64 against 1`);
    near(inst.attack, 0.977, 0.003, `${b}: the attack at rest`);
    // the zones are cut into velocity bands, each with the attack its middle velocity has
    for (const z of got[b].zones) {
      const mid = Math.floor((z.vels[0] + z.vels[1]) / 2);
      near(z.attack, Math.max(0, inst.attack + v2 * mid / 127), 1e-9, `${b}: the band ${z.vels}`);
    }
  }
  near(got[names[1]].inst.env1_vel.attack, 0.998, 0.01, "+998 ms");
  near(got[names[2]].inst.env1_vel.attack, -0.501, 0.01, "−501 ms");
  near(got[names[3]].inst.env1_vel.attack, 3.995, 0.02, "+3995 ms");
});

test("Logic: LFO 1 into the cutoff swings ± amount of the knob's travel (left out); key and velocity depth scale linearly, signed", { skip: skip2 || !python }, () => {
  const names = Object.keys(M2.lfoCutoff).filter((b) => !b.includes("+050"));
  const got = convert(names);
  for (const b of names) {
    const m = M2.lfoCutoff[b];
    assert.equal(got[b].notes["LFOs on the cutoff (left out)"], 1, `${b}: reported`);
    near(Math.abs(m.high - m.low) / 2, Math.abs(m.row[3]) / 1000, 0.03, `${b}: the measured swing`);
  }
  const k = convert(["K1-keytrack+050", "K1-keytrack-100", "K2-veltrack-050", "K2-veltrack+100"]);
  // key tracking: the notes' positions are the knob's (0.3) + amount × (key − 60) ÷ 64
  [[24, 0], [48, 1], [72, 2]].forEach(([key, i]) => {
    near(M2.keyVelCutoff["K1-keytrack+050"][i], 0.3 + 0.5 * (key - 60) / 64, 0.03, `+50 % at key ${key}`);
    near(M2.keyVelCutoff["K1-keytrack-100"][i], 0.3 - 1.0 * (key - 60) / 64, 0.06, `−100 % at key ${key}`);
  });
  near(k["K2-veltrack-050"].zones[0].fil_vel, -0.5 * KNOB_CENTS, 1);
  near(M2.keyVelCutoff["K2-veltrack+100"][1], 0.3 + 1.0 * 64 / 127, 0.04, "+100 % at velocity 64");
  near(M2.keyVelCutoff["K2-veltrack-050"][1], 0.3 - 0.5 * 64 / 127, 0.04, "−50 % at velocity 64");
});

test("Logic: velocity offset, volume key scale, tune and group pan are plain", { skip: skip2 || !python }, () => {
  const got = convert(["T4-veloffset+30", "T4-veloffset-30", "T5-ampkeyscale+24dB", "T2-coarse+7", "T2-fine+50", "T2-fine-50", "T3-grouppan-100", "T3-grouppan+050", "T1-volume-12dB"]);
  // level at velocities 1, 64, 127 against the measured (the offset moves the velocity the law sees)
  for (const name of ["T4-veloffset+30", "T4-veloffset-30"]) {
    [1, 64, 127].forEach((v, i) => near(dbAt(got[name].zones[0], v), M2.units.velOffset[name][i], 0.7, `${name} at ${v}`));
  }
  // the key scale: cut into key bands (at most eight), each at its middle key's level
  const ks = got["T5-ampkeyscale+24dB"].zones;
  assert.ok(ks.length > 1, "cut into key bands");
  for (const z of ks) {
    near(-z.atten / 10, 0.4 * (Math.floor((z.keys[0] + z.keys[1]) / 2) - 60), 1e-9, `the band ${z.keys}`);
  }
  [24, 48, 72].forEach((key, i) => {
    near(-zoneAt(ks, key).atten / 10, 0.4 * (key - 60), 2.5, `key ${key}: within its band`);
    near(0.4 * (key - 60), M2.units.keyScale["T5-ampkeyscale+24dB"][i], 0.3, `measured at key ${key}`);
  });
  assert.equal(got["T2-coarse+7"].zones[0].cents, 700);
  assert.equal(got["T2-fine+50"].zones[0].cents, 50);
  assert.equal(got["T2-fine-50"].zones[0].cents, -50);
  assert.equal(got["T3-grouppan-100"].zones[0].pan, -500);
  assert.equal(got["T3-grouppan+050"].zones[0].pan, 250);
  near(M2.units.groupPan["T3-grouppan+050"][0] - M2.units.groupPan["T3-grouppan+050"][1], -6.02, 0.05, "half right: the left 6 dB down");
  assert.equal(got["T1-volume-12dB"].zones[0].atten, 120);
  near(M2.units.volume["T1-volume-12dB"], -12, 0.01, "measured volume");
});

test("Logic: the LFO rate parameter, read at seventeen points, is interpolated on a logarithmic scale; LFO 2 is the same scale", { skip: skip2 || !python }, () => {
  const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('exs24', ${JSON.stringify(root + "exs24.py")})
e = importlib.util.module_from_spec(spec); spec.loader.exec_module(e)
print(json.dumps([e.lfo_rate_hz(r) for r in json.loads(sys.argv[1])]))`;
  const rates = JSON.parse(execFileSync("python3", ["-c", code, JSON.stringify(M2.lfoRate.map((r) => r[0]))], { encoding: "utf8" }));
  M2.lfoRate.forEach(([raw, hz], i) => ratio(rates[i], hz, 0.03, `raw ${raw}`));
  const got = convert(["R3-lfo2-rate-0.12Hz", "R3-lfo2-rate-2.00Hz", "R3-lfo2-rate-35.0Hz"]);
  ratio(got["R3-lfo2-rate-2.00Hz"].zones[0].vib[1], 2.0, 0.03, "LFO 2 at 2 Hz");
  ratio(got["R3-lfo2-rate-35.0Hz"].zones[0].vib[1], 35.0, 0.03, "LFO 2 at 35 Hz");
});

test("Logic: Envelope 2's release is linear in the cutoff's position, the full travel in its time", { skip: skip2 || !python }, () => {
  const z = convert(["H2-env1-release10000-env2-release977-sustain100"])["H2-env1-release10000-env2-release977-sustain100"].zones[0];
  // the builder's modulation release is the time of a whole-travel change, linear: the same number of seconds
  near(z.m.release, 0.977, 0.003, "release time");
  const pts = M2.env2Release;
  const slope = (pts[pts.length - 1][1] - pts[0][1]) / (pts[pts.length - 1][0] - pts[0][0]);
  near(-slope, 1 / 0.977, 0.08, "measured slope, travel a second");
  // straight: every point within 0.06 of the line through the ends
  for (const [t, p] of pts) near(p, pts[0][1] + slope * (t - pts[0][0]), 0.06, `position at ${t.toFixed(2)} s`);
});

// ---------------------------------------------------------------- batch 3
const have3 = have && existsSync(dir + "measurements3.json");
const skip3 = have3 ? false : "measurements3.json is not at " + dir;
const M3 = have3 ? JSON.parse(readFileSync(dir + "measurements3.json", "utf8")) : null;

test("Logic: Envelope 2 into the pitch is the amount in cents, over its own envelope (linear in cents; the decay takes 1.095 × its time)", { skip: skip3 || !python }, () => {
  const names = Object.keys(M3.env2Pitch);
  const got = convert(names);
  for (const b of names) {
    const z = got[b].zones[0], tr = M3.env2Pitch[b].track.filter(([t]) => t < 0.9);
    // least squares: cents a second over the first 0.9 s
    const n = tr.length, mt = tr.reduce((s, [t]) => s + t, 0) / n, mc = tr.reduce((s, [, c]) => s + c, 0) / n;
    const slope = tr.reduce((s, [t, c]) => s + (t - mt) * (c - mc), 0) / tr.reduce((s, [t]) => s + (t - mt) ** 2, 0);
    const depth = z.me2pitch, T = b.includes("attack") ? z.m.attack : z.m.decay;
    near(Math.abs(slope), Math.abs(depth) / T, 0.025 * Math.abs(depth) / T + 3, `${b}: cents a second`);
    assert.equal(Math.sign(slope), b.includes("attack") ? Math.sign(depth) : -Math.sign(depth), `${b}: the direction`);
  }
  near(got["P1-env2pitch+600c"].zones[0].me2pitch, 600, 0.01);
  near(got["P1-env2pitch+1200c"].zones[0].me2pitch, 1200, 0.01);
  near(got["P1-env2pitch-300c"].zones[0].me2pitch, -300, 0.01);
  assert.equal(got["P1-env2pitch+600c"].zones[0].m.sustain, 1000, "a sustain of 0");
  assert.equal(got["P2-env2pitch-attack977"].zones[0].m.sustain, 0, "a sustain at the top");
});

test("Logic: velocity into the pitch is the amount at velocity 127, in proportion; key into the pitch is the amount × key ÷ 127", { skip: skip3 || !python }, () => {
  const got = convert(["P3-velpitch+600c", "P3-keypitch+600c"]);
  const v = got["P3-velpitch+600c"], k = got["P3-keypitch+600c"].zones[0];
  [1, 64, 127].forEach((vel, i) => near(v.inst.pitch_vel * vel / 127, M3.velKeyPitch.vel[i], 1.5, `velocity ${vel}`));
  // the zones are cut into velocity bands of tuning, each its middle velocity's share
  for (const z of v.zones) {
    const mid = Math.floor((z.vels[0] + z.vels[1]) / 2);
    near(z.cents, v.inst.pitch_vel * mid / 127, 1e-9, `the band ${z.vels}`);
  }
  // a key's shift: (scale − 100) cents a key from the root, plus the zone's cents
  [24, 48, 72].forEach((key, i) => near((k.scale - 100) * (key - k.root) + k.cents, M3.velKeyPitch.key[i], 1.5, `key ${key}`));
});

test("Logic: velocity into the volume adds amount × velocity ÷ 127 to the gain (+50 % is +3.5 dB at 127)", { skip: skip3 || !python }, () => {
  const z = convert(["V1-velvol+050"])["V1-velvol+050"].zones[0];
  [1, 64, 127].forEach((v, i) => near(dbAt(z, v), M3.velVolume[i], 0.1, `velocity ${v}`));
});

test("Logic: a sustain stops at −40 dB at the deepest; the decay never falls faster than 20 dB in its time", { skip: skip3 || !python }, () => {
  const names = Object.keys(M3.deepSustain).filter((b) => !b.includes("0.00%"));
  const got = convert(names);
  for (const b of names) {
    const z = got[b].zones[0], m = M3.deepSustain[b];
    if (!b.startsWith("S5")) near(-z.sustain / 10, m.plateau, 1.1, `${b}: the plateau`);
    near(100 / z.decay, m.rate, 0.4, `${b}: the rate`);
  }
});

test("Logic: a pitch amount's stored value is 1200·x ÷ (12 − 11x) cents, snapping to whole semitones within 2.1 %", { skip: skip3 || !python }, () => {
  assert.ok(M3.pitchAmount && M3.pitchAmount.length === 30);
  const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('exs24', ${JSON.stringify(root + "exs24.py")})
e = importlib.util.module_from_spec(spec); spec.loader.exec_module(e)
print(json.dumps([e.pitch_amount_cents(v) for v in json.loads(sys.argv[1])]))`;
  const got = JSON.parse(execFileSync("python3", ["-c", code, JSON.stringify(M3.pitchAmount.map((r) => r[0]))], { encoding: "utf8" }));
  M3.pitchAmount.forEach(([lo, cents], i) => near(Math.round(got[i]), cents, 1, `stored ${lo}`));
  // and the files the user saved by hand: the stored amounts of 600 and −300 ¢
  const f = convert(["P1-env2pitch+600c", "P1-env2pitch-300c"]);
  near(f["P1-env2pitch+600c"].zones[0].me2pitch, 600, 0.01);
  near(f["P1-env2pitch-300c"].zones[0].me2pitch, -300, 0.01);
});

// ---- batch 4: the destination menu, read off the screen (readings-5.txt) ----
const have5 = existsSync(dir + "probes4/D3-targets-21to30.exs");
const skip5 = have5 ? false : "probes4 is not at " + dir;

test("Logic: velocity into Env 1's delay, hold, decay and release read 625 ms at +500, as the attack does", { skip: skip5 || !python }, () => {
  // each probe's row 1…10 is Velocity → destination 10k+1 … 10k+10 at 500, row 2 off; the template
  // has no sustain below the top, so the decay row has nothing to move
  const got = convert(["probes4/D3-targets-21to30", "probes4/D4-targets-31to40", "probes4/D5-targets-41to50"]);
  const d3 = got["probes4/D3-targets-21to30"], d4 = got["probes4/D4-targets-31to40"], d5 = got["probes4/D5-targets-41to50"];
  near(d3.inst.env1_vel.attack, 0.625, 0.001, "destination 24, Env 1 Attack");
  near(d4.inst.env1_vel.delay, 0.625, 0.001, "destination 33, Env 1 Delay");
  near(d5.inst.env1_vel.hold, 0.625, 0.001, "destination 50, Env 1 Hold");
  near(d3.inst.env1_vel.release, 0.625, 0.001, "destination 26, Env 1 Release (the time of its 20 dB)");
  assert.ok(d3.zones.every((z) => z.decay === 0), "no sustain below the top: nothing to decay to");
  assert.equal(d5.notes["modulation-matrix routings to envelope hold"], undefined, "hold is converted");
  assert.ok(d5.notes["modulation-matrix routings to envelope 2 hold"], "Env 2's is named, not converted");
});
