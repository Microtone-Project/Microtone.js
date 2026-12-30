#!/usr/bin/env python3
"""Auto-vibrato ground truth, read out of the original trackers while they play.

    python3 -B autovib-oracle.py            # the cases test/node/autovibrato.test.js pins
    python3 -B autovib-oracle.py --json     # machine-readable, one object per case

FT2.EXE 2.09 and IT.EXE 2.14p3 play a held note under each setting, under DOSBox
with no display, and the pitch they mean is read out of their own channel
records on every tick: FastTracker 2's period (64 to a semitone), Impulse
Tracker's frequency. So no sound is measured. Prints the depth in cents to each
side and the ticks of one cycle.

Needs dosbox and tsvm's reference_materials (`fasttracker_2.09/probes`,
`first-tick/probes`). The numbers are kept in the node test: after touching the
engine's auto-vibrato run that; this only says again what they came from.

IT's `Vir` is the ONLY thing that lifts the depth off zero, by Vir / 256 a tick,
so a sample with `Vir` = 0 is flat whatever its `Vid` (IT_MUSIC.ASM
UpdateVibrato). The other cases have 255, and the depth is read once it is full.
"""
import json, math, os, struct, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.expanduser('~/Documents/tsvm/reference_materials')
AS_JSON = '--json' in sys.argv
sys.argv = [sys.argv[0], '0', '0']                          # (it_channels reads its own)
sys.path[:0] = [HERE + '/../../tools', REF + '/fasttracker_2.09/probes', REF + '/first-tick/probes']
import flowfuzz as F
import it_channels as I
import xmprobe
from ft2trace import missed, trace

XM = [(32, 15), (8, 15), (32, 4)]                           # rate, depth
IT = [(32, 64, 255), (32, 32, 255), (8, 64, 255), (32, 64, 0)]      # Vis, Vid, Vir


def cycle(cents):
    """(the most to a side, ticks between the rising zero crossings)."""
    peak = max(max(cents), -min(cents))
    up = [i for i in range(1, len(cents)) if cents[i - 1] <= 0 < cents[i]]
    return peak, (up[-1] - up[0]) / (len(up) - 1) if peak > 1 and len(up) > 1 else None


def ft2(rate, depth):
    data = bytearray(xmprobe.song([{0: xmprobe.NOTE}], 24))
    at = data.index(b'probe'.ljust(22, b'\0') + b'\0', 60) - 4      # the instrument; its vibrato is at 235
    data[at + 235:at + 239] = bytes([0, 0, depth, rate])
    with tempfile.TemporaryDirectory() as t:
        open(t + '/v.xm', 'wb').write(data)
        for _ in range(4):
            rows = [r['lanes'][0] for r in trace(t + '/v.xm', 14) if r['order'] == 1]
            if rows and not missed([dict(n=i) for i in range(len(rows))]):
                break
    return cycle([(r['operiod'] - r['fperiod']) * 100 / 64 for r in rows[2:130]])


def it(cases):
    """All of them at once, a channel each."""
    data = bytearray(I.module([{0: (I.FIRST, i % 4 + 1, None, None, None)} for i in range(I.LANES)], True))
    at = 0
    for vis, vid, vir in cases:                             # the sample headers' last four bytes
        at = data.index(b'IMPS', at) + 4
        data[at + 0x48:at + 0x4C] = bytes([vis, vid, vir, 0])
    said, p = [[] for _ in cases], F.DOS['it']
    with F.dosbox('it', bytes(data)) as dos:
        base, mem, until = None, os.open(f'/proc/{dos.pid}/mem', os.O_RDONLY), time.time() + 25
        while base is None and time.time() < until:
            time.sleep(.1)
            for line in open(f'/proc/{dos.pid}/maps'):
                span, mode = line.split()[:2]
                a, b = (int(x, 16) for x in span.split('-'))
                if 'rw' not in mode or b - a < 16 << 20:
                    continue
                try:
                    block = os.pread(mem, b - a, a)
                except OSError:
                    continue
                low = block.find(b'\xf8\x03\xf8\x02')
                k = block.find(p['find'], low) if low >= 0 else -1
                if 0 <= k < low + 0xA0000:
                    base = a + k
                    break
        word = lambda o: struct.unpack('<H', os.pread(mem, 2, base + o))[0]
        host = lambda c: os.pread(mem, 80, base + 4 + 80 * c)
        while host(0)[3] != I.FIRST or word(p['speed']) != 6:
            time.sleep(.001)
        time.sleep(.4)
        voice = [struct.unpack_from('<H', host(c), 0x24)[0] for c in range(I.LANES)]
        # a voice's [38h] is its channel's offset: that finds the segment
        seg = next(base + 4 - x for x in range(0x10000) if all(
            os.pread(mem, 2, base + 4 - x + voice[c] + 0x38) == struct.pack('<H', (x + 80 * c) & 0xFFFF) for c in range(I.LANES)))
        last = None
        while len(said[0]) < 130:
            tick = word(p['tick'])
            if tick != last:
                last = tick
                time.sleep(.004)                            # let it finish the tick
                for i in range(len(cases)):
                    now, meant = struct.unpack('<ii', os.pread(mem, 8, seg + voice[i] + 0x10))
                    said[i].append(1200 * math.log2(now / meant))
            time.sleep(.0008)
    return [cycle(s) for s in said]


def main():
    with ThreadPoolExecutor(4) as pool:
        its, xms = pool.submit(it, IT), [pool.submit(ft2, r, d) for r, d in XM]
        said = [f.result() for f in xms] + its.result()
    names = [f'XM rate={r} depth={d}' for r, d in XM] + [f'IT Vis={a} Vid={b} Vir={c}' for a, b, c in IT]
    out = [dict(case=c, depth_cents=x, ticks_per_cycle=n) for c, (x, n) in zip(names, said)]
    if AS_JSON:
        return print(json.dumps(out))
    for r in out:
        print(f"{r['case']:26} ±{r['depth_cents']:6.2f} cents   {r['ticks_per_cycle'] or '-'} ticks a cycle")


if __name__ == '__main__':
    main()
