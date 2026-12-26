// The converters' fast loops against the plain ones they stand for: a pattern's
// private copy, a sample's bytes made unsigned 8-bit, the band-limited
// resampler (written out in Python, and in numpy where there is one). Speed
// is all they may change: every one gives the bytes of the loop below it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeSop, sopPair } from "../fixtures/sop.js";

const dir = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const havePython = spawnSync("python3", ["-c", "pass"]).status === 0;
const haveNumpy = spawnSync("python3", ["-c", "import numpy"]).status === 0;

/** Run `body` with the converters on the path; what it prints is JSON. */
function python(body, { numpy = true } = {}) {
  const head = `
import json, random, struct, sys
sys.dont_write_bytecode = True
${numpy ? "" : "sys.modules['numpy'] = None   # an import of it fails, as in the browser"}
sys.path[:0] = [${JSON.stringify(dir("vendor/converters"))}, ${JSON.stringify(dir("src/convert"))}]
rnd = random.Random(470)
`;
  const run = spawnSync("python3", ["-c", head + body], { encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("copy_cells copies a pattern as deepcopy does, for every compiler's cells", { skip: !havePython }, () => {
  const out = python(`
import copy
import taud_common, it2taud, xm2taud, s3m2taud, mod2taud, mon2taud
out = {}
for cls in (it2taud.ITRow, xm2taud.XMRow, s3m2taud.S3MRow, mod2taud.ModRow, mon2taud.MonRow):
    fields = lambda c: [getattr(c, s) for s in cls.__slots__]     # raises for a slot __init__ leaves unset
    kept = [s for s in cls.__slots__ if isinstance(getattr(cls(), s), (list, dict, set, bytearray))]
    grid = [[cls() for _ in range(8)] for _ in range(4)]
    for lane in grid:
        for c in lane:
            for s in cls.__slots__:
                setattr(c, s, rnd.choice([0, -1, 3.5, None, (1, 2), 'x']))
    ok = True
    for what in (grid, (grid, 8), [grid, grid], [(grid, 8)], [], ([], 0)):
        def flat(x):
            return [flat(y) for y in x] if isinstance(x, (list, tuple)) and not isinstance(x, str) else fields(x) if isinstance(x, cls) else x
        mine, theirs = taud_common.copy_cells(what), copy.deepcopy(what)
        ok = ok and type(mine) is type(theirs) and flat(mine) == flat(theirs)
    mine = taud_common.copy_cells((grid, 8))
    before = fields(grid[1][2])
    setattr(mine[0][1][2], cls.__slots__[0], 'changed')
    mine[0][1].append(None)
    out[cls.__name__] = [ok, kept, fields(grid[1][2]) == before, len(grid[1])]
print(json.dumps(out))
`);
  assert.deepEqual(Object.keys(out), ["ITRow", "XMRow", "S3MRow", "ModRow", "MonRow"]);
  for (const [cls, [same, mutable, untouched, rows]] of Object.entries(out)) {
    assert.ok(same, `${cls}: the copy differs`);
    assert.deepEqual(mutable, [], `${cls}: a slot that is changed in place would be shared by the copies`);
    assert.ok(untouched && rows === 8, `${cls}: the original changed with the copy`);
  }
});

test("samples become unsigned 8-bit as sample by sample", { skip: !havePython }, () => {
  const wrong = python(`
import taud_common as t
import tsar_common, array

def plain(raw, signed, is_16bit, is_stereo):
    bps, chans = (2 if is_16bit else 1), (2 if is_stereo else 1)
    n = len(raw) // (bps * chans)
    def at(c, i):
        if is_16bit:
            return struct.unpack_from('<h', raw, (c * n + i) * 2)[0]
        v = raw[c * n + i]
        return v - 256 if signed and v >= 128 else v
    def eight(v):
        return (((v >> 8) if is_16bit else v) + (128 if signed or is_16bit else 0)) & 0xFF
    split = [bytes(eight(at(c, i)) for i in range(n)) for c in range(chans)]
    mixed = bytes(eight((at(0, i) + at(1, i)) >> 1) for i in range(n)) if is_stereo else split[0]
    return split, mixed

wrong = []
for n in (0, 1, 2, 3, 5, 8, 401, 1023):
    raw = bytes(rnd.randrange(256) for _ in range(n))
    if n > 100:
        raw = b'\\x00\\x80\\xff\\x7f' * 20 + raw + b'\\x80\\x7f\\xff\\x00' * 20
    for signed in (False, True):
        for wide in (False, True):
            for stereo in (False, True):
                split, mixed = plain(raw, signed, wide, stereo)
                if t.normalise_sample_channels(raw, signed, wide, stereo, '') != split:
                    wrong.append(['channels', n, signed, wide, stereo])
                if t.normalise_sample(raw, signed, wide, stereo, '') != mixed:
                    wrong.append(['mix', n, signed, wide, stereo])
c = array.array('h', [rnd.randrange(-32768, 32768) for _ in range(999)] + [-32768, 32767, -1, 0, 255, 256, -256])
if tsar_common.raised_bytes([c, c[:7]], 0) != [bytes(((x >> 8) + 128) & 0xFF for x in d) for d in (c, c[:7])]:
    wrong.append('raised_bytes')
print(json.dumps(wrong))
`);
  assert.deepEqual(wrong, []);
});

const RESAMPLE = (long) => `
import taud_common as t

def plain(data, ratio):
    n_in = len(data)
    n_out = max(1, int(n_in * ratio))
    half = max(8, min(24, round(12.0 / min(1.0, ratio))))
    table = t._windowed_sinc_table(0.5 * min(1.0, ratio), half, 512)
    out, inv = bytearray(n_out), 1.0 / ratio
    for i in range(n_out):
        src = i * inv
        i0 = int(src)
        row = table[int((src - i0) * 512) & 511]
        acc = 0.0
        for k in range(2 * half):
            acc += data[min(max(i0 - (half - 1) + k, 0), n_in - 1)] * row[k]
        v = int(acc + 0.5)
        out[i] = 0 if v < 0 else (255 if v > 255 else v)
    return bytes(out)

wrong = []
for n, ratio in ((1, 0.5), (2, 1.7), (3, 0.99), (17, 0.31), (40, 3.0), (900, 0.7256235827664399), (1500, 1.25),
                 (2000, 0.1), (${long}, 0.9070294784580499)):
    # full-scale steps: what a kernel rings past the ends of the range on
    data = bytes((255 if (i // 23) % 2 else 0) if n < 2000 else rnd.randrange(256) for i in range(n))
    if t.resample_bandlimited(data, ratio) != plain(data, ratio):
        wrong.append([n, ratio])
print(json.dumps([wrong, 'numpy' in sys.modules and sys.modules['numpy'] is not None]))
`;

test("the resampler gives the plain loop's bytes, without numpy", { skip: !havePython }, () => {
  assert.deepEqual(python(RESAMPLE(3000), { numpy: false }), [[], false]);
});

test("…and with it, once a sample is long enough to load it for", { skip: !haveNumpy }, () => {
  assert.deepEqual(python(RESAMPLE(3000)), [[], false]);
  assert.deepEqual(python(RESAMPLE(70000)), [[], true]);          // the last one is long: numpy's
  assert.deepEqual(python(`import numpy${RESAMPLE(3000)}`), [[], true]);   // loaded already: all of them are
});

test("an XM whose last sample the file cuts short plays what is there", { skip: !havePython }, () => {
  const out = python(`
import itertools, xm2taud
from types import SimpleNamespace
def xm(bits16, cut):
    n = 400
    deltas = [rnd.randrange(-300, 300) for _ in range(n)]
    pcm = struct.pack(f'<{n}h', *deltas) if bits16 else bytes(d & 0xFF for d in deltas)
    head = struct.pack('<I22sBH', 263, b'inst', 0, 1) + struct.pack('<I', 40) + bytes(263 - 33)
    smp = struct.pack('<IIIBbBBbB22s', len(pcm), 0, 0, 64, 0, 0x10 if bits16 else 0, 128, 0, 0, b'smp')
    data = head + smp + pcm[:len(pcm) - cut]
    inst = xm2taud.parse_instruments(data, SimpleNamespace(instrument_count=1), 0)[0][0]
    lasts = list(itertools.accumulate(deltas))
    want = bytes((((v & 0xFFFF) >> 8 if bits16 else v & 0xFF) ^ 0x80) for v in lasts)
    s = inst.samples[0]
    return [len(s.sample_data), s.length, bytes(s.sample_data) == want[:len(s.sample_data)]]
print(json.dumps([xm(True, 0), xm(False, 0), xm(True, 101), xm(False, 100)]))
`);
  assert.deepEqual(out, [[400, 400, true], [400, 400, true], [349, 349, true], [300, 300, true]]);
});

test("a .sop bent after its last note has ended comes to an end", { skip: !havePython }, () => {
  // The bend leaves the note less than half a unit from its pitch, which no
  // slide can close: it was tried again on the next row, and the next…
  const bends = [71, 83, 96, 107, 113, 131].map((value, i) => ({ delta: i ? 8 : 24, code: 5, value }));
  const song = makeSop({
    title: "LATE BEND",
    instruments: [{ type: 1, shortName: "A", longName: "a", data: sopPair({ attack: 15, release: 5, eg: 1, mult: 1 }, { attack: 15, release: 5, eg: 1, mult: 1 }) }],
    tracks: [[{ delta: 0, code: 6, value: 0 }, { delta: 0, code: 2, value: 60, length: 4 }, ...bends],
             ...Array.from({ length: 19 }, () => [])],
    control: [{ delta: 0, code: 3, value: 120 }],
  });
  const out = python(`
import base64, os, runpy, signal, tempfile
signal.alarm(20)                       # it never came back
d = tempfile.mkdtemp()
open(d + '/a.sop', 'wb').write(base64.b64decode(${JSON.stringify(Buffer.from(song).toString("base64"))}))
import sop2taud
seen = []
real = sop2taud.build_cells
def build_cells(*a, **k):
    cells, rows = real(*a, **k)
    seen.append([rows, max(r for _, r in cells)])
    return cells, rows
sop2taud.build_cells = build_cells
sys.argv = ['sop2taud.py', d + '/a.sop', d + '/a.taud']
sys.stdout, keep = sys.stderr, sys.stdout
sop2taud.main()
sys.stdout = keep
print(json.dumps(seen[0]))
`);
  assert.ok(out[0] <= 80 && out[1] < out[0], `the song is as long as its events: ${out}`);
});

