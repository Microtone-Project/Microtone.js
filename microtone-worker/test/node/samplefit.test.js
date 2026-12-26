// The sample fit's two copies — vendor/converters/samplefit.py (a .sf2
// conversion's) and core/format/samplefit.js (an archive import's) — are one
// set of rules: the same samples through both make the same bytes, the same
// ratios and the same loops (TAUD_SOUND_ARCHIVE.md §9.4).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  fitSamples, resampleU8, synthDecayVolEnv, SAMPLE_LEN_LIMIT,
} from "../../core/format/samplefit.js";

const converters = fileURLToPath(new URL("../../vendor/converters/", import.meta.url));

const PY = String.raw`
import base64, json, sys
from types import SimpleNamespace
import samplefit
from taud_common import resample_bandlimited

req = json.load(sys.stdin)
out = {}
out['resample'] = [base64.b64encode(resample_bandlimited(base64.b64decode(d), r)).decode()
                   for d, r in req['resample']]
out['decay'] = samplefit.synth_decay_vol_env(samplefit.SF2_SYNTH_DECAY_SEC)
fits = []
for case in req['fits']:
    ss = []
    for s in case['samples']:
        ss.append(SimpleNamespace(
            data=base64.b64decode(s['data']),
            data_r=base64.b64decode(s['dataR']) if s['dataR'] else None,
            rate=s['rate'], loop_native=tuple(s['loop']) if s['loop'] else None,
            name=s['name'], loops=[tuple(l) for l in s['loops']], one_shot=s['oneShot'],
            ratio=1.0, synth_loop=None, synth_decay=None))
    out.setdefault('shrunk', []).append(samplefit.fit_samples(ss, lambda m: m.loops, case['budget'], case['force']))
    fits.append([{'data': base64.b64encode(m.data).decode(),
                  'dataR': base64.b64encode(m.data_r).decode() if m.data_r else None,
                  'ratio': m.ratio, 'synth': list(m.synth_loop) if m.synth_loop else None,
                  'decay': m.synth_decay} for m in ss])
out['fits'] = fits
json.dump(out, sys.stdout)
`;

const havePython = spawnSync("python3", ["-c", "pass"]).status === 0;

/** A seeded stream (mulberry32), so the samples are the same every run. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` frames of a decaying tone with a little noise, 8-bit. */
function tone(n, seed, period = 97.3) {
  const r = rng(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-i / (n * 0.6));
    const v = 128 + 100 * env * Math.sin((2 * Math.PI * i) / period) + 12 * (r() - 0.5);
    out[i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return out;
}

const b64 = (u8) => Buffer.from(u8).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));

const sample = (name, data, rate, loop = null, loops = loop ? [loop] : [], dataR = null, oneShot = false) =>
  ({ name, data, dataR, rate, loopNative: loop, loops, oneShot });

// Every branch of the cap, the pool pass, a stereo pair, and a sample left alone.
const FITS = [
  { force: false, budget: 8 << 20, samples: [sample("short", tone(40000, 1), 44100, [1000, 39000])] },
  { force: false, budget: 8 << 20, samples: [sample("fit whole", tone(80000, 2), 96000)] },
  { force: false, budget: 8 << 20, samples: [sample("unlooped", tone(120000, 3), 44100)] },
  { force: false, budget: 8 << 20, samples: [sample("loop fits", tone(110000, 4), 44100, [20000, 60000], [[20000, 60000], [20013, 59000]])] },
  { force: true, budget: 8 << 20, samples: [sample("far, forced", tone(130000, 5), 44100, [100000, 120000])] },
  { force: false, budget: 8 << 20, samples: [sample("far, mostly in", tone(100000, 6), 44100, [80000, 98000])] },
  { force: false, budget: 8 << 20, samples: [sample("far, whole", tone(150000, 7), 44100, [140000, 149000])] },
  { force: false, budget: 8 << 20, samples: [sample("stereo", tone(90000, 8), 44100, null, [], tone(90000, 9, 61.1))] },
  // a one-shot is never cut: whole, below 32 kHz, though a forced synth would take a sample as long
  { force: true, budget: 8 << 20, samples: [sample("one-shot", tone(150000, 13), 44100, null, [], tone(150000, 14, 61.1), true)] },
  { force: true, budget: 150000, samples: [
    sample("pool a", tone(60000, 10), 22050, [100, 59000]),
    sample("pool b", tone(70000, 11), 44100),
    sample("pool c", tone(30000, 12), 32000, [5000, 5013]),
  ] },
];

test("samplefit.py and samplefit.js fit the same samples to the same bytes", { skip: !havePython }, () => {
  const resample = [];
  for (const [n, r] of [[3000, 0.5], [3001, 0.72561], [2000, 1.37], [5000, 32000 / 44100], [777, 0.1]]) {
    resample.push([tone(n, n), r]);
  }
  const req = {
    resample: resample.map(([d, r]) => [b64(d), r]),
    fits: FITS.map((c) => ({
      force: c.force, budget: c.budget,
      samples: c.samples.map((s) => ({ name: s.name, data: b64(s.data), dataR: s.dataR ? b64(s.dataR) : null,
                                        rate: s.rate, loop: s.loopNative, loops: s.loops, oneShot: s.oneShot })),
    })),
  };
  const run = spawnSync("python3", ["-c", PY], {
    input: JSON.stringify(req), encoding: "utf8", maxBuffer: 1 << 28,
    env: { ...process.env, PYTHONPATH: converters },
  });
  assert.equal(run.status, 0, run.stderr);
  const py = JSON.parse(run.stdout);

  resample.forEach(([d, r], k) => {
    assert.deepEqual(resampleU8(d, r), unb64(py.resample[k]), `resample ×${r}`);
  });
  const env = synthDecayVolEnv(10.0);
  assert.deepEqual({ loop: env.loop, sustain: env.sustain, nodes: env.nodes }, py.decay);

  FITS.forEach((c, k) => {
    const ss = c.samples.map((s) => ({ ...s }));
    const shrunk = fitSamples(ss, (m) => m.loops, { budget: c.budget, forceSynthLoop: c.force });
    assert.equal(shrunk, py.shrunk[k], "by how much all of them were shrunk together");
    ss.forEach((m, j) => {
      const want = py.fits[k][j];
      const what = `${m.name}`;
      assert.equal(m.ratio, want.ratio, `${what}: ratio`);
      assert.deepEqual(m.synthLoop, want.synth, `${what}: synthesized loop`);
      assert.equal(m.synthDecay, want.decay, `${what}: decay`);
      assert.ok(m.data.length <= SAMPLE_LEN_LIMIT, `${what}: within the cap`);
      assert.deepEqual(Uint8Array.from(m.data), unb64(want.data), `${what}: data`);
      if (want.dataR) assert.deepEqual(Uint8Array.from(m.dataR), unb64(want.dataR), `${what}: right channel`);
      else assert.ok(!m.dataR);
    });
  });
});

test("a one-shot is resampled whole, below 32 kHz if it must, and nothing of it cut", () => {
  const s = sample("one-shot", tone(200000, 15), 44100, [20000, 30000], [], null, true);
  fitSamples([s], () => [], { forceSynthLoop: true });
  assert.equal(s.synthLoop, null, "no loop made");
  assert.equal(s.synthDecay, null);
  assert.equal(s.ratio, SAMPLE_LEN_LIMIT / 200000, "the whole sample in the cap");
  assert.equal(s.data.length, Math.trunc(200000 * s.ratio), "every frame of it, resampled");
  assert.ok(44100 * s.ratio < 32000, "below the floor a cut would have kept");
});

test("a sample inside the cap and the budget is left as it is", () => {
  const data = tone(5000, 3);
  const s = sample("small", data, 44100, [10, 4000]);
  fitSamples([s], () => [[10, 4000]]);
  assert.equal(s.data, data);
  assert.equal(s.ratio, 1);
  assert.equal(s.synthLoop, null);
});

test("synthesize: a loop the import makes replaces the seam-matched loop and the decay; none leaves the old way, byte for byte", () => {
  const mk = () => sample("long", tone(100000, 7), 44100, null);
  const old = mk();
  fitSamples([old], () => [], { forceSynthLoop: true });
  assert.ok(old.synthLoop && old.synthDecay !== null, "the old way: a loop and the ten-second decay");

  const none = mk();
  fitSamples([none], () => [], { forceSynthLoop: true, synthesize: () => null });
  assert.deepEqual([...none.data], [...old.data]);
  assert.deepEqual(none.synthLoop, old.synthLoop);
  assert.equal(none.synthDecay, old.synthDecay);
  assert.equal(none.ratio, old.ratio);

  const made = mk();
  const body = new Uint8Array(30000).fill(0x90), curve = { volume: [[0, 1]], cutoff: null };
  const logs = [];
  fitSamples([made], () => [], { forceSynthLoop: true, log: (m) => logs.push(m), synthesize: () => ({ chans: [body], loop: [10000, 28000], curve, count: 5, report: "made" }) });
  assert.equal(made.data, body, "its samples, at their own rate");
  assert.equal(made.ratio, 1, "not resampled");
  assert.deepEqual(made.synthLoop, [10000, 28000]);
  assert.equal(made.synthDecay, null, "no ten-second decay: the curves say how it ends");
  assert.equal(made.synthCurve, curve);
  assert.equal(made.synthCount, 5);
  assert.ok(logs[0].includes("made"));

  // and the pool pass scales its loop with it
  const squeezed = mk();
  fitSamples([squeezed], () => [], { forceSynthLoop: true, budget: 12000, synthesize: () => ({ chans: [body], loop: [10000, 28000], curve, count: 5, report: "made" }) });
  assert.ok(squeezed.ratio < 0.5 && squeezed.data.length <= 12000, `${squeezed.ratio} ${squeezed.data.length}`);
  assert.ok(squeezed.synthLoop[1] <= squeezed.data.length - 1 && squeezed.synthLoop[0] < squeezed.synthLoop[1]);
});
