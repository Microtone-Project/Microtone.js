#!/usr/bin/env python3
"""Random modules whose jumps, breaks, pattern loops and row delays tangle: the order the ORIGINAL trackers play
their rows in, against what the compilers make of them.

    python3 -B tools/flowfuzz.py [mod|s3m|xm|it|6chn|tomod|toit …] [FIRST LAST] [--jobs 22]
                         ask the originals about seeds FIRST…LAST-1 (0 40), compile the same modules and compare
    … --machines         ask nobody: the compilers' own models (taud_common.py rows_*) stand in, some 40 modules a
                         second. For the layout and for crashes, once --known says the models are right
    … --known            the answers kept in test/fixtures/rowflow.json stand in, and check the models too
    … --record           keep the answers there; rowflow.test.js replays them. A seed is asked until two answers agree
    … --show             print the modules, run nothing
    … --converters DIR   other *2taud.py: an old version, for a before and after
    … --keep DIR         leave the modules and .taud files in it

tomod and toit are the way back: random Taud songs, exported (src/convert/playorder.js) and played by ProTracker and
IT.EXE, against what the engine played of them. No answers are kept: the module is ours, and changes with the exporter.

Every row strikes a pair of notes of its own on lanes 1 and 2, so what sounds in each row's time IS the row that
plays: repeats of a delayed row, rows past a pattern's end and a stopped song included. No sound is compared.

Who answers:
    mod   ProTracker 1.1A, 1.1B and 2.3D: the programs' own 68000 code in the `unicorn` CPU emulator (pip install
          unicorn, in a venv), its music interrupt called once a tick: some 100 modules a second. (1.0C differs, by
          a bug of its own: tsvm reference_materials/protracker_1/README.md.)
    s3m   ST3.EXE 3.21  |  under DOSBox, no display, no sound: the row's notes are read out of the program's own
    xm    FT2.EXE 2.09  |  channel records while it plays, by its own count of ticks. In real time, so a module
    6chn  the same      |  takes some 15 seconds, --jobs of them at once. (6chn: a MOD of six channels, whose rules
    it    IT.EXE 2.14p3 |  are FastTracker 2's.) With more than two thirds of the CPU's threads busy, answers go
                        |  missing: ask again.

When it was new (item 468) it found 15 to 25 random modules in a hundred of each tracker's playing in the wrong order,
and half of the six-channel MODs, where OpenMPT's suite, 306 local modules and 90 random XMs had shown nothing.
"""
import argparse, collections, contextlib, hashlib, importlib, json, os, random, re, shutil, struct, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
KNOWN = os.path.join(ROOT, 'test/fixtures/rowflow.json')
CONVERTERS = os.path.join(ROOT, 'vendor/converters')
FORMATS = ('mod', 's3m', 'xm', 'it', '6chn')         # 6chn: a six-channel MOD, FastTracker 2's to play
EXPORTS = {'tomod': 'mod', 'toit': 'it'}             # Taud songs, and what they are exported as
K = 24                                  # notes used on each of the two lanes
SPEED = 3
BLANK = (None, None)


# ── The modules ──────────────────────────────────────────────────────────────

def generate(fmt, seed):
    """A song: `rows` of each pattern, `orders`, `cmds` {(pattern, row, lane): (kind, value)}, `restart` (XM),
    `chan` the four lanes' channel settings, `void` the cells with an instrument that has no sample (IT). Kinds: B a jump (the value an order), C a break (the raw byte),
    L a pattern loop, E a row delay, F a speed of 0, R an S00, which recalls, D an ED0. A `seed` that is no number
    names a case of NAMED."""
    if not str(seed).isdigit():
        return NAMED[fmt][seed]
    g = random.Random(f'{fmt} {seed}')
    fixed = fmt in ('mod', 's3m', '6chn')
    n = g.randint(1, 4)
    rows = [64 if fixed else g.choice((6, 9, 12, 16, 16, 24, 40, 64, 64, 70, 80, 130)) for _ in range(n)]
    orders = [g.randrange(n) for _ in range(g.randint(1, 5))]
    if fmt in ('s3m', 'it') and g.random() < .1:            # an end in the middle: only a jump goes past it
        orders.insert(g.randint(1, len(orders)), 255)
        orders.append(g.randrange(n))
    if not fixed and g.random() < .08 or fmt == 's3m' and g.random() < .08:       # a pattern that is not there
        orders.insert(g.randint(1, len(orders)), n)
    if fmt in ('s3m', 'it') and g.random() < .15:           # +++
        orders.insert(g.randrange(len(orders) + 1), 254)
    cmds = {}
    for p in range(n):
        size = min(rows[p], g.choice((8, 12, 16, 24)))      # what happens, happens in the first rows
        busy = [g.randrange(size) for _ in range(3)]

        def put(kind, value, at=None):
            for _ in range(8):
                r = at if at is not None else g.choice(busy) if g.random() < .5 else g.randrange(size)
                spot = (p, r, g.randrange(4))
                if spot not in cmds:
                    cmds[spot] = (kind, value)
                    return r

        count = lambda: g.choice((1, 1, 1, 2, 2, 3, 4, 15 if g.random() < .2 else 2))
        for _ in range(g.choice((0, 0, 1, 1, 2, 3))):
            put('L', 0)
        for _ in range(g.choice((0, 1, 1, 2, 2, 3))):
            put('L', count())
        for _ in range(g.choice((0, 0, 0, 1, 1, 2))):
            put('E', g.choice((0, 1, 1, 2, 3)))
        for _ in range(g.choice((0, 0, 0, 0, 1, 1, 2))):
            put('B', g.choice((g.randrange(len(orders)), g.randrange(len(orders)), len(orders) - 1,
                               g.choice((len(orders), len(orders) + 3, 127, 255 if fmt == 's3m' else 128 + g.randrange(len(orders)))))))
        for _ in range(g.choice((0, 1, 1, 2))):
            row = g.choice((0, 0, g.randrange(size), g.randrange(size), g.choice(busy), 63))
            row = g.choice((0x64, 0x70, 0x99, 0x1A, 0xA0, 0xFF)) if g.random() < .08 else (row // 10) << 4 | row % 10
            put('C', row if fmt != 'it' else g.choice((0, g.randrange(size), g.choice(busy), g.randrange(80))))
        if fixed and g.random() < .85 or not fixed and g.random() < .15:
            put('C', 0, size - 1)                           # and seldom all 64 rows
        if fmt in ('mod', 'xm', '6chn') and g.random() < .06:
            put('F', 0)
        if fmt in ('s3m', 'it') and g.random() < .2:
            put('R', 0)
    chan = [0, 1, 2, 3]
    if fmt == 's3m' and g.random() < .3:                    # ST3 plays L1…L8, then R1…R8
        chan = g.choice(([0, 8, 1, 9], [8, 0, 9, 1], [3, 2, 1, 0]))
    if fmt in ('s3m', 'it') and g.random() < .08:
        chan[3] |= 0x80                                     # a lane switched off
    # Impulse Tracker skips a cell whose instrument has no sample, command and all: lanes 3 and 4 only
    void = {at for at in sorted(cmds) if at[2] > 1 and g.random() < .4} if fmt == 'it' and g.random() < .2 else set()
    # FastTracker 2 runs an effect twice beside an S0 in the volume column
    twice = {at for at in sorted(cmds) if g.random() < .4} if fmt == 'xm' and g.random() < .12 else set()
    if twice:
        for at in sorted(twice):
            if g.random() < .5:
                cmds[at] = ('D', 0)
    return dict(fmt=fmt, rows=rows, orders=orders, cmds=cmds, chan=chan, void=void, twice=twice,
                restart=g.randrange(len(orders)) if fmt == 'xm' else 0)


def case(fmt, orders, cmds, rows=None, **more):
    """A song written by hand: `cmds` as 'pattern:row.lane kind value, …', lanes from 1."""
    at = [re.fullmatch(r'(\d+):(\d+)\.(\d) ([BCLEFRD])(\d*)', c.strip()).groups() for c in cmds.split(',')]
    rows = rows or [64 if fmt in ('mod', 's3m', '6chn') else 16] * (1 + max(o for o in orders if o < 200))
    cells = {name: {(int(p), int(r), int(ch) - 1) for p, r, ch in (x.split('.') for x in more.pop(name, '').split())} for name in ('void', 'twice')}
    return dict(dict(fmt=fmt, rows=rows, orders=orders, chan=[0, 1, 2, 3], restart=0, **cells,
                     cmds={(int(p), int(r), int(ch) - 1): (kind, int(v or 0)) for p, r, ch, kind, v in at}), **more)


#: One rule each. (C is the raw byte: 16 is a break to row 10; in IT the row itself.)
NAMED = {
    'mod': {
        'two loops that never let each other end': case('mod', [0, 1], '0:5.1 L1, 0:5.4 C0, 1:1.1 L1, 1:1.2 L1, 1:9.3 C0'),
        'a loop left running by a break': case('mod', [0, 1, 1], '0:3.1 L2, 0:3.2 C0, 1:2.1 L0, 1:5.1 L1, 1:9.3 C0'),
        'a loop and a delay on one row': case('mod', [0, 0], '0:0.1 L2, 0:0.4 E1, 0:4.3 C0'),
        'a break beside a delay skips a row': case('mod', [0, 1], '0:3.1 C4, 0:3.2 E3, 1:8.3 C0'),
        'the second time round the loop starts are still there': case('mod', [0], '0:2.2 L0, 0:7.2 L3, 0:10.1 C4'),
        'F00 stops the song': case('mod', [0, 1], '0:6.3 F, 1:9.3 C0'),
        'a jump past 127': case('mod', [0, 1, 0], '0:4.1 B129, 1:5.1 C0'),
    },
    's3m': {
        'a break past row 63 is none': case('s3m', [0, 1], '0:3.2 C100, 0:9.3 C0, 1:4.3 C0'),
        'nor is one with a digit past 9': case('s3m', [0, 1], '0:3.2 C26, 0:9.3 C0, 1:4.3 C0'),
        'a break beside a delay leaves again with every repeat': case('s3m', [0, 1, 0, 1, 1], '0:3.1 C2, 0:3.2 E2, 1:6.3 C0'),
        'a loop carried into a pattern goes nowhere': case('s3m', [0, 1], '0:7.3 L4, 0:7.4 L3, 1:3.1 L1, 1:9.2 C0'),
        'S00 recalls a loop': case('s3m', [0, 0], '0:2.1 L0, 0:5.1 L1, 0:8.1 R, 0:11.3 C0'),
        'a loop and a delay on one row': case('s3m', [0, 1], '0:2.1 L0, 0:5.1 L1, 0:5.2 E1, 0:9.3 C0, 1:9.3 C0'),
        'BFF stops the song': case('s3m', [0, 1], '0:6.2 B255, 1:9.3 C0'),
        'a jump onto a marker': case('s3m', [0, 254, 1, 0], '0:5.1 B1, 1:4.1 C0'),
        'orders only a jump reaches': case('s3m', [0, 255, 1], '0:5.1 B2, 1:4.1 C3'),
        'a pattern that is not there': case('s3m', [0, 1, 0], '0:5.1 C0', rows=[64]),
        'a lane switched off': case('s3m', [0, 0], '0:3.4 C0, 0:5.4 L2, 0:8.1 C0', chan=[0, 1, 2, 131]),
    },
    'xm': {
        'the pattern after a loop starts at its row': case('xm', [0, 1, 1], '0:4.1 L0, 0:7.1 L2'),
        'a jump beside a delay': case('xm', [0, 1, 0], '0:3.1 C4, 0:3.2 E3, 1:6.1 B0, 1:6.2 E2'),
        'F00 stops the song': case('xm', [0, 1], '0:6.3 F'),
        'a loop and a delay on one row': case('xm', [0, 1], '0:2.1 L0, 0:5.1 L1, 0:5.2 E1'),
        'S0 makes a break go to its second digit': case('xm', [0, 1], '0:5.3 C18', twice='0.5.3'),
        'and an ED0 a break': case('xm', [0, 1], '0:5.3 D', twice='0.5.3'),
        'a pattern that is not there': case('xm', [0, 1, 0], '0:5.1 C0', rows=[16]),
    },
    'it': {
        "a muted lane's commands count": case('it', [0, 1, 0], '0:5.4 C3, 1:7.4 L1, 1:9.4 B0', chan=[0, 1, 2, 131]),
        'a cell without a sample is skipped, command and all': case('it', [0, 1], '0:3.3 B0, 0:6.4 C5, 1:4.3 L2', void='0.3.3 1.4.3'),
        'S00 recalls a loop': case('it', [0, 0], '0:2.1 L0, 0:5.1 L1, 0:8.1 R'),
        'S00 recalls a delay': case('it', [0, 0], '0:2.1 E2, 0:8.1 R'),
        'a loop and a delay on one row': case('it', [0, 1], '0:2.1 L0, 0:5.1 L1, 0:5.2 E1'),
        'the break before a barred one waits': case('it', [0, 1], '0:4.1 C5, 0:4.2 L1, 0:4.3 C7, 0:12.1 L2'),
        'a loop start outlives its pattern': case('it', [0, 1], '0:6.1 L0, 1:3.1 L2, 1:9.1 L1'),
        'orders only a jump reaches': case('it', [0, 255, 1], '0:5.1 B2, 1:4.1 C3'),
        'a pattern that is not there': case('it', [0, 1, 0], '0:5.1 C0', rows=[16]),
    },
    '6chn': {
        'the pattern after a loop starts at its row': case('6chn', [0, 1, 1], '0:4.1 L0, 0:7.1 L2, 0:9.2 L1, 1:12.3 C0'),
        'a jump past the end goes to the restart order': case('6chn', [0, 1], '0:4.1 C0, 1:6.1 B9', restart=0),
    },
}


def generate_taud(fmt, seed):
    """A Taud song: `patterns` (of flowfuzz-play.mjs documentOf's) and `cues` [pattern, rows, instruction]. The kinds of
    generate, and a B a cue, a C a row; D a delay of what stands beside it, V a volume slide, Y a Pattern Ditto; A a
    speed and T a tempo, for a MOD alone (IT.EXE is read by a speed that stands)."""
    if not str(seed).isdigit():
        *song, pace = taud_case(*NAMED_TAUD[seed])
        return taud_song(fmt, *song, **(dict(dict(speed=6, bpm=125), **pace) if pace and fmt == 'tomod' else {}))
    g = random.Random(f'{fmt} {seed}')
    n, length = g.randint(1, 4), g.randint(1, 5)
    size = [g.choice((8, 12, 16, 24)) for _ in range(n)]
    cues = []
    for i in range(length):
        p = g.randrange(n)
        rows = g.choice((64, 64, size[p], size[p], g.choice((6, 9, 13, 40))))
        say = g.choice((None,) * 12 + (('jump', g.randrange(length)), ('back', g.randint(0, i + 1)), ('skip', g.randint(1, 2)), ('halt', 0)))
        cues.append([p, rows, say])
    if g.random() < .6:
        cues[-1][2] = ('halt', 0) if g.random() < .6 else ('jump', g.randrange(length))
    fx = [{} for _ in range(n)]
    for p in range(n):
        busy = [g.randrange(size[p]) for _ in range(3)]

        def put(kind, value, at=None):
            for _ in range(8):
                r = at if at is not None else g.choice(busy) if g.random() < .5 else g.randrange(size[p])
                here = fx[p].setdefault((r, g.randrange(4)), [])
                if len(here) < 2 and (not here or g.random() < .3):
                    here.append((kind, value))
                    return
        for kind, often, value in (('L', (0, 0, 1, 1, 2), lambda: 0), ('L', (0, 1, 1, 2, 2), lambda: g.choice((1, 1, 2, 2, 3, 4, 15 if g.random() < .2 else 1))),
                                   ('E', (0, 0, 0, 1, 1, 2), lambda: g.choice((0, 1, 1, 2, 3))),
                                   ('B', (0, 0, 0, 0, 1, 1), lambda: g.choice((g.randrange(length), g.randrange(length), length, length + 3))),
                                   ('C', (0, 0, 1, 1, 2), lambda: g.choice((0, 0, g.randrange(size[p]), g.choice(busy), 63, 80))),
                                   ('V', (0, 0, 1, 3), lambda: 2)):
            for _ in range(g.choice(often)):
                put(kind, value())
        if g.random() < .4:
            put('C', 0, size[p] - 1)
        if g.random() < .12:                                # what waits for its tick, or for one the row does not have
            for at in [at for at in sorted(fx[p]) if at[1] > 1 and len(fx[p][at]) == 1][:2]:
                fx[p][at].insert(g.randrange(2), ('D', g.randint(1, 7)))
        if g.random() < .12:
            r = g.randrange(2, size[p])
            here = fx[p].setdefault((r, g.choice((2, 3))), [])
            if not here:
                here.append(('Y', g.randint(1, min(r, 6)) << 8 | g.randint(1, 4)))
    void = {(p, at) for p in range(n) for at in sorted(fx[p]) if at[1] > 1 and g.random() < .3} if g.random() < .15 else set()
    pace = random.Random(f'{fmt} {seed} pace')              # (of its own: the songs without one stay what they were)
    if fmt == 'toit' or pace.random() < .5:
        return taud_song(fmt, cues, fx, void)
    for _ in range(pace.choice((0, 1, 1, 2, 3))):
        p, kind = pace.randrange(n), pace.choice('AAT')
        here = fx[p].setdefault((pace.choice((0, pace.randrange(size[p]), pace.randrange(size[p]))), pace.randrange(4)), [])
        if not here:
            here.append((kind, pace.choice((3, 4, 5, 6)) if kind == 'A' else pace.choice((100, 125, 150))))
    return taud_song(fmt, cues, fx, void, speed=pace.choice((6, 3, 4)), bpm=pace.choice((125, 125, 150)))


def taud_song(fmt, cues, fx, void=(), **pace):
    patterns = []
    for p, own in enumerate(fx):
        cells = {}
        for r in range(64):
            k = p * 64 + r
            for ch, n in ((0, k % K), (1, k // K)):
                cells[f'{r}.{ch}'] = dict(n=n + BASE[EXPORTS[fmt]], i=1)
        for (r, ch), said in own.items():
            if said:
                cells.setdefault(f'{r}.{ch}', {})['fx'] = said
            if (p, (r, ch)) in void:                        # a note of the instrument that has no sample
                cells.setdefault(f'{r}.{ch}', {}).update(n=0, i=2)
        patterns.append(cells)
    assert len(fx) * 64 <= K * K
    return dict(patterns=patterns, cues=cues, **(pace or (dict(speed=SPEED, bpm=250) if fmt == 'toit' else dict(speed=6, bpm=125))))


def taud_case(cues, cmds, void='', pace=None):
    """As `case`, for a Taud song: cues as 'pattern[/rows][ instruction n], …'; two commands of one cell in turn."""
    fx = {}
    for word in cmds.split(','):
        p, r, ch, kind, v = re.fullmatch(r'(\d+):(\d+)\.(\d) ([BCLEDVYAT])(\d+)', word.strip()).groups()
        fx.setdefault(int(p), {}).setdefault((int(r), int(ch) - 1), []).append((kind, int(v)))
    order = []
    for word in cues.split(','):
        p, rows, what, n = re.fullmatch(r'(\d+)(?:/(\d+))?(?: ([a-z]+) ?(\d*))?', word.strip()).groups()
        order.append([int(p), int(rows or 64), (what, int(n or 0)) if what else None])
    gone = {(int(p), (int(r), int(ch) - 1)) for p, r, ch in (x.replace(':', '.').split('.') for x in void.split())}
    return order, [fx.get(p, {}) for p in range(1 + max(p for p, _, _ in order))], gone, pace


#: One rule each, both ways: what Taud plays, and a module has to be made to.
NAMED_TAUD = {
    'a loop without a start, after one that has it': ('0/12, 1/12 halt', '0:6.1 L0, 0:8.1 L1, 1:3.1 L1'),
    'its row 0 is taken, and by a channel that is needed': ('0/12, 1/12 halt', '0:6.1 L0, 0:8.1 L1, 1:3.1 L1, 1:0.1 V2, 1:0.2 V2, 1:0.3 V2, 1:0.4 V2'),
    'a loop left running by a break': ('0/12, 0/12 halt', '0:3.1 L2, 0:3.2 C0'),
    'two loops of a lane end on one start': ('0/16 halt', '0:2.1 L0, 0:5.1 L1, 0:9.1 L1'),
    'a break beside a delay': ('0, 1/9 halt', '0:7.1 C3, 0:7.2 E2'),
    'a delay on the last row of a short cue': ('0/9, 1/9, 0/9 jump 1', '0:8.3 E1'),
    'a delay on the last row before the way back': ('0/9, 1 jump 0', '1:63.3 E2'),
    'a delay of none claims the row': ('0/12 halt', '0:4.3 E0, 0:4.4 E3, 0:6.3 E2, 0:6.4 E3'),
    'the first of two jumps counts': ('0/12, 1/12 halt, 2/12 halt', '0:7.1 B2, 0:7.2 B1'),
    'a break on the last row of the song': ('0/12, 1/12 halt', '1:7.1 C5'),
    'a break past the end of a short cue': ('0/12, 1/12, 0/8 halt', '0:7.1 C30'),
    'a loop beside a jump': ('0/12, 1/12 halt', '0:2.1 L0, 0:7.1 L2, 0:7.2 B1'),
    'a row that loops alone': ('0/12 halt', '0:4.1 L0, 0:4.1 L3'),
    'a loop beside a delay': ('0/10, 1/10 halt', '0:2.1 L0, 0:5.1 L1, 0:5.2 E1'),
    'a loop beside a delay and a break': ('0/10, 1/10 halt', '0:2.1 L0, 0:5.1 L2, 0:5.2 E3, 0:5.3 C4'),
    'a loop that waits for its tick beside a delay': ('0/10, 1/10 halt', '0:2.3 L0, 0:5.3 D2, 0:5.3 L2, 0:5.2 E1'),
    'a jump goes past the halt': ('0/12, 1/12 halt, 2/12 halt', '0:7.1 B2'),
    'a jump that comes too late for its row': ('0/12, 1/12 halt', '0:7.3 D7, 0:7.3 B0'),
    'a Pattern Ditto of a loop': ('0/16 halt', '0:2.3 L0, 0:4.3 L1, 0:5.3 Y1026'),
    'back to the start at another speed': ('0/12, 1/12 jump 0', '1:5.3 A5', '', dict(speed=3)),
    'the same, by a B, with a loop in the first cue': ('0/12, 1/12 halt', '0:3.1 L0, 0:6.1 L1, 1:5.3 T100, 1:8.2 B0', '', dict(speed=6, bpm=150)),
    'a song of one cue that comes back faster': ('0/12 jump 0', '0:7.3 A4', '', dict(speed=5)),
    'commands of a cell without a sample': ('0/12, 1/12 halt', '0:2.3 L0, 0:5.3 L2, 0:7.3 E2, 0:9.3 C4', '0:2.3 0:5.3 0:7.3 0:9.3'),
}


def named_taud(fmt):
    """The names of NAMED_TAUD for a format: those with a speed of their own are a MOD's (see generate_taud)."""
    return [k for k, song in NAMED_TAUD.items() if fmt == 'tomod' or len(song) < 4]


def ids(song):
    """{(pattern, row): (note on lane 0, note on lane 1)}, 0…K-1 each, no two alike."""
    out, n = {}, 0
    for p, rows in enumerate(song['rows']):
        for r in range(rows):
            out[p, r] = (n % K, n // K)
            n += 1
    assert n <= K * K, n
    return out


#: kind -> the command and its parameter, by format
CODE = {
    'mod': dict(B=lambda v: (0xB, v), C=lambda v: (0xD, v), L=lambda v: (0xE, 0x60 | v), E=lambda v: (0xE, 0xE0 | v), F=lambda v: (0xF, 0), D=lambda v: (0xE, 0xD0)),
    's3m': dict(B=lambda v: (2, v), C=lambda v: (3, v), L=lambda v: (19, 0xB0 | v), E=lambda v: (19, 0xE0 | v), R=lambda v: (19, 0)),
}
CODE['xm'], CODE['6chn'], CODE['it'] = CODE['mod'], CODE['mod'], CODE['s3m']
SINE = bytes(b & 0xFF for b in ([0, 38, 71, 92, 100, 92, 71, 38, 0, -38, -71, -92, -100, -92, -71, -38] * 4))
PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
           214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113]


def cells(song):
    """(pattern, row, lane, note 0…K-1 or None, command, parameter) of every cell that holds something."""
    note = ids(song)
    for p, rows in enumerate(song['rows']):
        for r in range(rows):
            for ch in range(4):
                kind = song['cmds'].get((p, r, ch))
                fx = CODE[song['fmt']][kind[0]](kind[1]) if kind else (0, 0)
                if ch < 2 or kind:
                    yield p, r, ch, note[p, r][ch] if ch < 2 else None, *fx


def write_mod(song):
    orders, n = song['orders'], len(song['rows'])
    pats = [bytearray(1024) for _ in range(n)]
    for p, r, ch, note, cmd, info in cells(song):
        per = PERIODS[6 + note] if note is not None else 0
        pats[p][r * 16 + ch * 4:r * 16 + ch * 4 + 4] = bytes([per >> 8, per & 255, (0x10 if per else 0) | cmd, info])
    out = b'flow'.ljust(20, b'\0') + b's'.ljust(22, b'\0') + struct.pack('>HBBHH', 32, 0, 64, 0, 32)
    out += (bytes(22) + struct.pack('>HBBHH', 0, 0, 0, 0, 1)) * 30
    return out + bytes([len(orders), 127]) + bytes(orders).ljust(128, b'\0') + b'M.K.' + b''.join(pats) + SINE


def write_s3m(song):
    orders, n = song['orders'] + [255], len(song['rows'])
    orders += [255] * (len(orders) % 2)
    h = b'flow'.ljust(28, b'\0') + bytes([0x1A, 16, 0, 0]) + struct.pack('<HHHHHH', len(orders), 1, n, 0, 0x1320, 2)
    h += b'SCRM' + bytes([64, SPEED, 250, 0xB0, 0, 0]) + bytes(10) + bytes(song['chan'] + [255] * 28) + bytes(orders)
    up = lambda k: (k + 15) // 16 * 16
    at = up(len(h) + 2 + 2 * n)
    ptrs, blob, ins_at = [at >> 4], b'', at
    body = {}
    for p, r, ch, note, cmd, info in cells(song):
        c = bytes([ch | (0x20 if note is not None else 0) | (0x80 if cmd else 0)])
        if note is not None:
            c += bytes([3 + note // 12 << 4 | note % 12, 1])
        body[p, r] = body.get((p, r), b'') + c + (bytes([cmd, info]) if cmd else b'')
    at += 0x50
    pats = []
    for p in range(n):
        d = b''.join(body.get((p, r), b'') + b'\0' for r in range(64))
        d = struct.pack('<H', len(d) + 2) + d
        ptrs.append(at >> 4)
        pats.append(d.ljust(up(len(d)), b'\0'))
        at += len(pats[-1])
    ins = bytes([1]) + b's.smp'.ljust(12, b'\0') + bytes([at >> 20]) + struct.pack('<H', at >> 4 & 0xFFFF)
    ins += struct.pack('<IIIBBBBI', 64, 0, 64, 48, 0, 0, 1, 8363) + bytes(12) + b's'.ljust(28, b'\0') + b'SCRS'
    return (h + struct.pack(f'<{n + 1}H', *ptrs)).ljust(ins_at, b'\0') + ins + b''.join(pats) + bytes(b ^ 128 for b in SINE)


def write_xm(song):
    """The song, a blank pattern in front (FT2 starts to play before its memory can be read): order 0."""
    orders = [0] + [o + 1 for o in song['orders']]
    h = b'Extended Module: ' + b'flow'.ljust(20) + b'\x1a' + b'FastTracker v2.00   ' + struct.pack('<H', 0x104)
    h += struct.pack('<I8H', 276, len(orders), song['restart'] + 1, 4, len(song['rows']) + 1, 1, 1, 1, 64)
    h += bytes(orders).ljust(256, b'\0')
    lead = bytearray(64 * 4 * 5)
    lead[63 * 20 + 3:63 * 20 + 5] = bytes([0xF, SPEED])
    lead[63 * 20 + 8:63 * 20 + 10] = bytes([0xF, 250])
    pats = [lead] + [bytearray(r * 20) for r in song['rows']]
    for p, r, ch, note, cmd, info in cells(song):
        cell = [37 + note, 1] if note is not None else [0, 0]
        info += cmd == 0xB and info < 255
        s0 = 0xA0 if (p, r, ch) in song['twice'] else 0
        pats[p + 1][r * 20 + ch * 5:r * 20 + ch * 5 + 5] = bytes(cell + [s0, cmd, info])
    for d in pats:
        h += struct.pack('<IBHH', 9, 0, len(d) // 20, len(d)) + d
    env = struct.pack('<HHHH', 0, 64, 10, 64).ljust(48, b'\0')
    i = struct.pack('<I', 263) + b's'.ljust(22, b'\0') + b'\0' + struct.pack('<HI', 1, 40) + bytes(96) + env + env
    i = (i + bytes([2, 2]) + bytes(12)).ljust(263, b'\0')
    delta = bytes((SINE[k] - (SINE[k - 1] if k else 0)) & 255 for k in range(64))
    return h + i + struct.pack('<IIIBbBBbB', 64, 0, 64, 48, 0, 1, 128, 0, 0) + b's'.ljust(22, b'\0') + delta


def write_it(song):
    orders, n = song['orders'] + [255], len(song['rows'])
    pan = [32 | (c & 0x80) for c in song['chan']] + [32 | 0x80] * 60
    void = song.get('void') or ()                           # instrument mode, only where one has no sample
    h = b'IMPM' + b'flow'.ljust(26, b'\0') + struct.pack('<10H', 0x1004, len(orders), 2 * bool(void), 1, n, 0x214, 0x214,
                                                         13 if void else 9, 0, 128 | 48 << 8)
    h += bytes([SPEED, 250, 128, 0]) + bytes(10) + bytes(pan) + bytes([64] * 64) + bytes(orders)
    at = len(h) + 4 + 4 * n + 8 * bool(void)
    ptrs, body, pats, ins = [], {}, [], b''
    for smp in (1, 0) if void else ():
        i = b'IMPI' + b'i'.ljust(12, b'\0') + bytes(4) + struct.pack('<H', 0) + bytes([0, 60, 128, 32 | 128, 0, 0, 0, 0, 1, 0])
        i = i.ljust(0x20, b'\0') + b'i'.ljust(32, b'\0') + b''.join(bytes([k, smp]) for k in range(120))
        ptrs.append(at)
        ins += i.ljust(0x22A, b'\0')
        at += 0x22A
    ptrs.append(at)
    for p, r, ch, note, cmd, info in cells(song):
        gone = (p, r, ch) in void
        c = bytes([ch + 1 | 0x80, (3 if note is not None or gone else 0) | (8 if cmd else 0)])
        if note is not None or gone:
            c += bytes([60, 2] if gone else [48 + note, 1])
        body[p, r] = body.get((p, r), b'') + c + (bytes([cmd, info]) if cmd else b'')
    data = at + 0x50
    smp = b'IMPS' + b's'.ljust(12, b'\0') + bytes([0, 64, 0x11, 64]) + b's'.ljust(26, b'\0') + bytes([1, 32])
    smp += struct.pack('<7I', 64, 0, 64, 8363, 0, 0, data) + bytes(4)
    at = data + 64
    for p in range(n):
        d = b''.join(body.get((p, r), b'') + b'\0' for r in range(song['rows'][p]))
        ptrs.append(at)
        pats.append(struct.pack('<HHI', len(d), song['rows'][p], 0) + d)
        at += len(pats[-1])
    return h + struct.pack(f'<{len(ptrs)}I', *ptrs) + ins + smp + SINE + b''.join(pats)


def write_6chn(song):
    """As write_mod, with a blank pattern in front as in write_xm."""
    orders, n = [0] + [o + 1 for o in song['orders']], len(song['rows'])
    pats = [bytearray(64 * 24) for _ in range(n + 1)]
    for r, ch, info in ((0, 0, 1), (0, 1, 64), (63, 0, SPEED), (63, 1, 250)):
        pats[0][r * 24 + ch * 4 + 2:r * 24 + ch * 4 + 4] = bytes([0xF, info])
    for p, r, ch, note, cmd, info in cells(song):
        per = PERIODS[6 + note] if note is not None else 0
        info += cmd == 0xB and info < 255
        pats[p + 1][r * 24 + ch * 4:r * 24 + ch * 4 + 4] = bytes([per >> 8, per & 255, (0x10 if per else 0) | cmd, info])
    out = b'flow'.ljust(20, b'\0') + b's'.ljust(22, b'\0') + struct.pack('>HBBHH', 32, 0, 64, 0, 32)
    out += (bytes(22) + struct.pack('>HBBHH', 0, 0, 0, 0, 1)) * 30
    return out + bytes([len(orders), 1]) + bytes(orders).ljust(128, b'\0') + b'6CHN' + b''.join(pats) + SINE


WRITE = {'mod': write_mod, 's3m': write_s3m, 'xm': write_xm, 'it': write_it, '6chn': write_6chn}


def show(song):
    out = [f"orders {song['orders']}" + (f" restart {song['restart']}" if song['fmt'] == 'xm' else '')
           + (f" lanes {song['chan']}" if song['chan'] != [0, 1, 2, 3] else '')]
    for p, rows in enumerate(song['rows']):
        at = sorted((r, ch, kind, v) for (q, r, ch), (kind, v) in song['cmds'].items() if q == p)
        name = lambda kind, v: {'L': f'loop{v}', 'E': f'delay{v}', 'B': f'B{v}', 'C': f'C${v:02X}' if song['fmt'] != 'it' else f'C{v}',
                                'F': 'F00', 'R': 'S00', 'D': 'ED0'}[kind]
        out.append(f'  pattern {p} ({rows} rows): ' + '  '.join(f"{r}.{ch + 1}:{name(kind, v)}{'(void)' * ((p, r, ch) in song['void'])}{'(S0)' * ((p, r, ch) in song['twice'])}" for r, ch, kind, v in at))
    return '\n'.join(out)


# ── ProTracker: its own code, in a CPU emulator ──────────────────────────────

REF = os.path.join(os.path.expanduser('~'), 'Documents/tsvm/reference_materials')
#: hunk of the program; in it, the music interrupt's entry, `PatternPos` (SongPosition, Counter and SongDataPtr
#: are 4, 8 and 16 on), the run mode, the speed, the first lane's on/off word (8 apart) and record (44 apart)
PT = {'1.0C': (0, 0xB53E, 0xD36E, 0xD1F8, 0xD214, 0x88E, 0xB48E), '1.1A': (1, 0xE61E, 0x10370, 0x1025E, 0x1027E, 0x14BE, 0xE56E),
      '1.1B': (1, 0xE6F2, 0x10458, 0x10346, 0x10366, 0x14C2, 0xE642), '2.3D': (1, 0x13A26, 0x15834, 0x15726, 0x15746, 0x1BE6, 0x13976)}


def amiga_hunks(data):
    """An executable's hunks, relocated to $10000000, $20000000, …"""
    word = lambda o: struct.unpack_from('>I', data, o)[0]
    at = 4
    while word(at):
        at += 4 + 4 * word(at)
    n = word(at + 12) - word(at + 8) + 1
    segs = [bytearray((word(at + 16 + 4 * i) & 0x3FFFFFFF) * 4) for i in range(n)]
    at, i = at + 16 + 4 * n, 0
    while at < len(data):
        kind, at = word(at) & 0x3FFFFFFF, at + 4
        if kind in (0x3E9, 0x3EA):
            size = (word(at) & 0x3FFFFFFF) * 4
            segs[i][:size] = data[at + 4:at + 4 + size]
            at += 4 + size
        elif kind == 0x3EB:
            at += 4
        elif kind == 0x3EC:
            while word(at):
                for k in range(word(at)):
                    o = word(at + 8 + 4 * k)
                    struct.pack_into('>I', segs[i], o, struct.unpack_from('>I', segs[i], o)[0] + ((word(at + 4) + 1) << 28))
                at += 8 + 4 * word(at)
            at += 4
        elif kind == 0x3F0:
            while word(at):
                at += 8 + 4 * word(at)
            at += 4
        elif kind == 0x3F2:
            i += 1
        else:
            raise ValueError(f'hunk {kind:#x}')
    return segs


class ProTracker:
    programs = {}

    def __init__(self, version):
        import unicorn
        from unicorn import m68k_const as m
        self.version, self.u, self.m = version, unicorn, m
        if version not in self.programs:
            d = REF + '/protracker_1'
            with tempfile.TemporaryDirectory() as t:
                if version == '2.3D':
                    segs = amiga_hunks(open(d + '/2.3d/PT2.3D', 'rb').read())
                elif version == '1.1B':
                    subprocess.run([sys.executable, '-I', d + '/1.1b/unpack_pt11b.py', d + '/1.1b/pt1.1b', t + '/p'], check=True, capture_output=True)
                    segs = amiga_hunks(open(t + '/p', 'rb').read())
                else:
                    src = '/1.0c/PT1.0' if version == '1.0C' else '/1.1a/pt1.1a'
                    subprocess.run([sys.executable, '-I', d + '/1.0c/unpack_pt10.py', d + src, t + '/p'], check=True, capture_output=True)
                    segs = [open(f'{t}/p.{i}', 'rb').read() for i in range(len(os.listdir(t)))]
            self.programs[version] = segs

    def play(self, module, slots, speed=6, places=None, paces=None, paula=None):
        """The two lanes' periods in each row's time, and whether the song was stopped. `places` is given the (order,
        row) of each as ProTracker has them: a repeat of a delayed row is the one before; `paces` its [speed, tempo] on each;
        `paula`, after every tick, the four period registers as they then stand.
        An F of $20 and up is a tempo in 1.1B and 2.3D only where their timing is CIA's: a flag they test before the
        `CMP #$20`, which the start of the program sets, not run here."""
        U, M = self.u, self.m
        hunk, entry, pos, mode, spd, on, rec = PT[self.version]
        base = (hunk + 1) << 28
        u = U.Uc(U.UC_ARCH_M68K, U.UC_MODE_BIG_ENDIAN)
        u.ctl_set_cpu_model(M.UC_CPU_M68K_M68000)
        for i, seg in enumerate(self.programs[self.version]):
            u.mem_map((i + 1) << 28, 0x40000)
            u.mem_write((i + 1) << 28, bytes(seg))
        song, stack, back = 0x100000, 0x80000, 0x90000
        u.mem_map(0, 0x200000)
        u.mem_map(0xBF0000, 0x10000)
        u.mem_map(0xDF0000, 0x10000)
        u.mem_write(song, module)
        long = lambda a, v: u.mem_write(base + a, struct.pack('>I', v))
        read = lambda a, n=4: int.from_bytes(u.mem_read(base + a, n), 'big')
        long(pos, 0), long(pos + 4, 0), long(pos + 8, speed - 1), long(pos + 16, song), long(spd, speed)
        for i in range(31):
            long(pos + 20 + 4 * i, song + len(module) - len(SINE))
        code = bytes(self.programs[self.version][hunk][entry:entry + 0x1000])
        cia, tempo = (re.search(x, code, re.S) for x in (rb'\x4a\x39(.{4})\x67.(?:\xb0\x7c|\x0c\x40)\0 ', rb'(?:\xb0\x7c|\x0c\x40)\0 \x65.\x33\xc0(.{4})'))
        if cia:
            u.mem_write(int.from_bytes(cia[1], 'big'), b'\xff')
        if tempo:
            tempo = int.from_bytes(tempo[1], 'big')
            u.mem_write(tempo, struct.pack('>H', 125))
        long(mode, 0x70617470)                              # 'patp': the song plays
        for i in range(4):
            u.mem_write(base + on + 8 * i, b'\xff\xff')
            u.mem_write(base + rec + 44 * i, bytes(44))
            u.mem_write(base + rec + 44 * i + 20, struct.pack('>H', 1 << i))

        def elsewhere(uc, address, size, _):                # the screen, the meters: return at once
            sp = uc.reg_read(M.UC_M68K_REG_A7)
            uc.reg_write(M.UC_M68K_REG_PC, int.from_bytes(uc.mem_read(sp, 4), 'big'))
            uc.reg_write(M.UC_M68K_REG_A7, sp + 4)
        u.hook_add(U.UC_HOOK_CODE, elsewhere, begin=base, end=base + rec - 1)
        u.hook_add(U.UC_HOOK_CODE, elsewhere, begin=base + entry + 0x1000, end=base + 0x3FFFF)
        registers = [None] * 4

        def period(uc, _, address, size, value, __):
            if address & 15 == 6 and size == 2:
                registers[(address - 0xDFF0A0) >> 4] = value & 0xFFFF
        if paula is not None:
            u.hook_add(U.UC_HOOK_MEM_WRITE, period, begin=0xDFF0A0, end=0xDFF0DF)
        out = []
        while len(out) < slots:
            if places is not None and read(pos + 8) + 1 >= read(spd):   # the next tick is a row's first
                delayed = read(pos - (0x5D if self.version == '1.0C' else 0x1D), 1)     # PattDelTime2
                places.append(places[-1] if delayed else (read(pos + 4), read(pos) >> 4))
            u.reg_write(M.UC_M68K_REG_A7, stack)
            u.mem_write(stack, struct.pack('>I', back))
            u.emu_start(base + entry, back, count=100000)
            if paula is not None:
                paula.append(tuple(registers))
            stopped = read(mode) == 0                       # F00, on a row whose notes ring on
            if read(pos + 8) == 0 or stopped:
                out.append((read(rec + 16, 2), read(rec + 44 + 16, 2)))
                if paces is not None:
                    paces.append([read(spd), int.from_bytes(u.mem_read(tempo, 2), 'big')])
            if stopped:
                return out, True
        return out, False


def ask_mod(module, slots, versions=('2.3D', '1.1B', '1.1A'), paces=None):
    """(rows as heard, stopped); an error where the versions differ. `paces` is given each row's
    [speed, tempo]."""
    back = {per: i - 6 for i, per in enumerate(PERIODS)}
    had = [[] for _ in versions]
    said = [ProTracker(v).play(module, slots, paces=own) for v, own in zip(versions, had)]
    if any(x != said[0] for x in said) or any(x != had[0] for x in had):
        raise ValueError(f'ProTracker {versions} differ')
    if paces is not None:
        paces += had[0]
    return [tuple(back.get(p) for p in pair) for pair in said[0][0]], said[0][1]


# ── The DOS trackers: the programs themselves, under DOSBox ──────────────────
#
# `find` is a run of bytes that names a place in the running program, `at` how far that is from where the other
# offsets count from. `phase` turns the tick word into 0, 1, 2 … as a row goes on; `lane` is the note byte of the
# first channel's record, `size` a record's, and `note` makes a note of ours of the byte.

SB, GUS = '[sblaster]\nsbtype=sb16\n[gus]\ngus=false\n', '[sblaster]\nsbtype=none\n[gus]\ngus=true\n'
DOS = {
    's3m': dict(files=['screamtracker_3.21/ST3.EXE'], name='SONG.S3M', conf=GUS, cycles=20000, run=['ST3.EXE'],
                find=bytes.fromhex('32e43d20007656502ea21109b90032f7e1b97d00f7f18ac432e42ea3db0859b83200f7e1660fb7d8'), at=0x3D5D,
                tick=0x1FB0, speed=0x1FB2, count=0x8FD, order=0x948, lane=0xD50 + 0x32, size=0x60, phase=lambda t, s: (t - 1) % s,
                note=lambda b: (b >> 4) * 12 + (b & 15) - 36 if b < 254 else None),
    'xm': dict(files=['fasttracker_2.09/FT2.EXE', 'fasttracker_2.09/FT2.CFG'], name='T.XM', conf=SB, cycles=30000, run=['FT2.EXE T.XM'],
               find=bytes.fromhex('f6c34075fbc6453b00c6454c00c6457d00'), at=0x1A960 + 0x39F - 0x315F0,
               tick=0x9E8A, speed=0x9E86, count=0x3D44, order=0x9E7C, lane=0x8C76 + 0x57, size=0x90, phase=lambda t, s: s - t,
               note=lambda b: b - 37 if b else None),
    'it': dict(files=['sop/DOSBOXDIR/IT/IT.EXE', 'sop/DOSBOXDIR/IT/ITSB16.DRV', 'sop/DOSBOXDIR/IT/ITMIDI.CFG'], name='T.IT', conf=SB, cycles=30000,
               run=['AUTOTYPE -w 3 -p 0.4 enter f9 , enter , f5', 'IT.EXE /sITSB16.DRV /x2'],
               find=struct.pack('<f', 98304.0), at=0,               # PitchDepthConstant, IT_MUSIC.ASM:283
               tick=0x95DC, speed=0x95DE, count=None, order=-0x16, lane=4 + 3, size=80, phase=lambda t, s: s - t,
               note=lambda b: b - 48 if 48 <= b < 120 else None),
}
DOS['6chn'] = dict(DOS['xm'], name='T.MOD', run=['FT2.EXE T.MOD'], note=lambda b: b - 43 if b else None)


@contextlib.contextmanager
def dosbox(fmt, module):
    p = DOS[fmt]
    disk = '/media/torvald/Warehouse/_tmp_microtone-openmpt-suite'
    work = tempfile.mkdtemp(prefix='flow-', dir=os.environ.get('FLOWFUZZ_WORK') or (disk if os.path.isdir(disk) else None))
    try:
        os.makedirs(work + '/c')
        os.makedirs(work + '/home')
        for f in p['files']:
            shutil.copy(f'{REF}/{f}', work + '/c/')
        open(f"{work}/c/{p['name']}", 'wb').write(module)
        with open(work + '/d.conf', 'w') as f:
            f.write('[sdl]\noutput=texture\nfullscreen=false\n[dosbox]\nmemsize=16\nstartup_verbosity=quiet\n[cpu]\n'
                    f"cpu_cycles={p['cycles']}\ncpu_cycles_protected={p['cycles']}\n{p['conf']}[autoexec]\nmount c {work}/c\nc:\n"
                    + '\n'.join(p['run']) + '\n')
        env = dict(os.environ, SDL_VIDEODRIVER='dummy', SDL_AUDIODRIVER='dummy', XDG_CONFIG_HOME=work + '/home', HOME=work + '/home')
        env.pop('DISPLAY', None), env.pop('WAYLAND_DISPLAY', None)
        dos = subprocess.Popen(['dosbox', '--noprimaryconf', '--nolocalconf', '--conf', work + '/d.conf'], env=env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=work)
        try:
            yield dos
        finally:
            dos.kill(), dos.wait()
    finally:
        shutil.rmtree(work, ignore_errors=True)


def ask_dos(song, module, slots):
    """(rows as heard, stopped) of the original, or None where it never played."""
    fmt = song['fmt']
    p = DOS[fmt]
    lanes = [p['lane'] + p['size'] * (song['chan'][ch] & 31) for ch in (0, 1)]      # (ST3's R1 is record 8)
    with dosbox(fmt, module) as dos:
        base = bios = None
        until = time.time() + 25
        mem = os.open(f'/proc/{dos.pid}/mem', os.O_RDWR)
        try:
            while base is None and time.time() < until and dos.poll() is None:
                time.sleep(0.1)
                for line in open(f'/proc/{dos.pid}/maps'):
                    span, mode = line.split()[:2]
                    a, b = (int(x, 16) for x in span.split('-'))
                    if 'rw' not in mode or b - a < 16 << 20:
                        continue
                    try:
                        data = os.pread(mem, b - a, a)
                    except OSError:
                        continue
                    low = data.find(b'\xf8\x03\xf8\x02')      # 0040:0000, the BIOS's list of serial ports
                    at = data.find(p['find'], low) if low >= 0 else -1
                    if at >= 0 and (fmt != 'it' or at < low + 0xA0000):
                        base, bios = a + at - p['at'], a + low
                        break
            if base is None:
                return None
            word = lambda o: struct.unpack('<H', os.pread(mem, 2, base + o))[0]

            def key(scan, char):                                # into the BIOS's buffer; True once the program took it
                tail = struct.unpack('<H', os.pread(mem, 2, bios + 0x1C))[0]
                os.pwrite(mem, bytes([char, scan]), bios + tail)
                after = struct.pack('<H', 0x1E if tail >= 0x3C else tail + 2)
                os.pwrite(mem, after, bios + 0x1C)
                for _ in range(400):
                    if os.pread(mem, 2, bios + 0x1A) == after:
                        return time.sleep(0.04) is None
                    time.sleep(0.005)
                return False

            if fmt == 's3m':                                    # Ctrl-L, the name, Enter; F5 once the song is there
                loaded = lambda: re.search(rb'flow\0.{39}SCRM', os.pread(mem, 0x8000, base + 0x10000), re.S)
                time.sleep(2)
                while not loaded():
                    if time.time() > until:
                        return None
                    if key(0x26, 0x0C):
                        time.sleep(0.5)
                        for char, scan in zip('song.s3m', (31, 24, 49, 34, 52, 31, 4, 50)):
                            key(scan, ord(char))
                        key(0x1C, 0x0D)
                        for _ in range(40):
                            if loaded():
                                break
                            time.sleep(0.05)
                        else:
                            key(0x01, 27)
                time.sleep(0.5)
                tail = struct.unpack('<H', os.pread(mem, 2, bios + 0x1C))[0]
                os.pwrite(mem, bytes([0, 0x3F]), bios + tail)
                os.pwrite(mem, struct.pack('<H', 0x1E if tail >= 0x3C else tail + 2), bios + 0x1C)
            heard, last, first, now = [], None, None, None
            until, looked = time.time() + slots / 27 + 1 + {'xm': 4, '6chn': 4, 'it': 6}.get(fmt, 0), time.time()
            while time.time() < until and len(heard) < slots:
                time.sleep(0.0004)
                paused, looked = time.time() - looked > 0.012, time.time()
                if paused and not p['count'] and first is not None:
                    return heard + ['?'], False             # no telling how many rows went by
                n = word(p['count']) if p['count'] else 0
                tick, speed, order = word(p['tick']), word(p['speed']), word(p['order'])
                notes = tuple(p['note'](os.pread(mem, 1, base + o)[0]) for o in lanes)
                if word(p['tick']) != tick or p['count'] and word(p['count']) != n:
                    continue                                    # a tick went by while this was read
                if fmt in ('xm', '6chn') and speed == 0 and first is not None:
                    time.sleep(0.02)
                    notes = tuple(p['note'](os.pread(mem, 1, base + o)[0]) for o in lanes)
                    new = (n - first) % 65536 // SPEED > last   # else `now` was this very row, half read
                    return heard + [now] * new + [notes], True
                if speed != SPEED:
                    continue
                phase = p['phase'](tick, speed)
                if first is None:                               # its first row, not the lead-in's or a stopped song's
                    if notes == (None, None) or fmt in ('xm', '6chn') and order < 1 or phase not in (0, 1):
                        continue
                    first, last, now, was = (n - phase) % 65536, 0, notes, phase
                    continue
                at = (n - first) % 65536 // speed if p['count'] else last + (phase < was)
                was = phase
                if at != last:                                  # (a row nobody looked at is not known)
                    heard += [now] + ['?'] * (at - last - 1)
                    last = at
                now = notes
            if fmt == 's3m' and first is not None and len(heard) < slots and not os.pread(mem, 1, base + 0x93F)[0]:
                return heard + [now], True                      # BFF: it plays no more (cs:44F0)
            return heard[:slots], False
        finally:
            os.close(mem)


# ── The compilers' models of the trackers (taud_common.py rows_*) ────────────

def model(song, slots):
    """The rows the compiler's own machine for the tracker plays, on past the song's end; whether it stops; and the
    slots a song that ended there would have ended at."""
    if CONVERTERS not in sys.path:
        sys.path.insert(0, CONVERTERS)
    T = importlib.import_module('taud_common')
    fmt, orders = song['fmt'], song['orders']
    lanes = sorted(range(4), key=lambda ch: song['chan'][ch] & 31) if fmt == 's3m' else range(4)
    if fmt == 's3m':                                        # (Impulse Tracker obeys a muted channel's commands)
        lanes = [ch for ch in lanes if not song['chan'][ch] & 0x80]
    length = lambda o: song['rows'][o] if o < len(song['rows']) else 64      # a pattern that is not there is blank
    playable = [i for i, o in enumerate(orders) if o < 254]

    def lands(v):
        while v < len(orders) and orders[v] == 254:
            v += 1
        return playable.index(v) if v < len(orders) and orders[v] != 255 else len(playable)
    decimal = lambda v: (v >> 4) * 10 + (v & 15)
    recalls = any(kind == 'R' for kind, _ in song['cmds'].values())

    def held(pos, row):
        out = []
        for ch in lanes:
            at = (orders[playable[pos] if fmt in ('mod', 's3m') else pos], row, ch)
            kind, v = song['cmds'].get(at, (None, 0)) if at not in song['void'] else (None, 0)
            if kind == 'B':
                if fmt == 's3m' and v == 255:
                    out.append((ch, 'X', 0))
                else:
                    if fmt == 's3m':
                        v = lands(v)
                    elif fmt in ('xm', '6chn'):
                        v = v if v < len(orders) else song['restart']
                    elif fmt == 'mod':
                        v &= 127
                    out.append((ch, 'B', v))
            elif kind == 'C' and at in song['twice']:       # once for row xy, then for row y (cs:084A)
                out.append((ch, 'C', v & 15))
            elif kind == 'D' and at in song['twice']:
                out.append((ch, 'C', 0))
            elif kind == 'C':
                if fmt == 's3m' and (v >> 4 > 9 or v & 15 > 9 or decimal(v) > 63):
                    pass                                    # cs:3DEA: not a decimal, or past the end: no break
                else:
                    out.append((ch, 'C', v if fmt == 'it' else decimal(v) if decimal(v) < 64 else 0))
            elif kind in ('L', 'E'):
                out.append((ch, kind, v))
            elif kind == 'F':
                out.append((ch, 'X', 0))
            elif kind == 'R':
                out.append((ch, 'S', 0))
            if kind and kind != 'R' and recalls:
                code = CODE[fmt][kind](v)
                if code[1] and (fmt == 's3m' or kind in ('L', 'E')):
                    out.insert(-1, (ch, 'M', code[1]))
        return out
    rows = [length(o) if o < 254 else 0 for o in orders]
    if fmt == 'mod':
        machine = T.rows_protracker(held, len(orders))
    elif fmt == 's3m':
        machine = T.rows_screamtracker(held, len(playable), last={i for i, o in enumerate(playable) if lands(o + 1) == len(playable)})
    elif fmt in ('xm', '6chn'):
        machine = T.rows_fasttracker(held, playable, dict(enumerate(rows)), song['restart'])
    else:
        machine = T.rows_impulsetracker(held, orders + [255], {i: r for i, r in enumerate(rows) if r})
    out, ends, ended, note = [], [], False, ids(song)
    for _, pos, row, fresh, over in machine:
        ended = ended or over
        if ended and fresh:
            ends.append(len(out))
            ended = False
        if len(out) >= slots:
            return out, False, ends
        at = (orders[playable[pos] if fmt in ('mod', 's3m') else pos], row)
        out.append(at if fresh and at in note else out[-1] if out else None)
    return out, True, ends


# ── Ours: compiled, and played by the engine ─────────────────────────────────

BASE = {'mod': -6, 's3m': -12, 'xm': -12, 'it': -12, '6chn': -6}         # the lowest note, in semitones from C4


def compile_one(job):
    """`*2taud.py` in this process: '' or the last lines of its crash."""
    fmt, src, dst, folder = job
    import io, traceback
    if folder not in sys.path:
        sys.path.insert(0, folder)
    said, argv = io.StringIO(), sys.argv
    try:
        sys.argv = [fmt, src, dst]
        with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
            importlib.import_module(fmt.replace('6chn', 'mod') + '2taud').main()
        return ''
    except BaseException:                                   # noqa: BLE001 — SystemExit is an answer too
        return ' / '.join(traceback.format_exc().strip().splitlines()[-3:])
    finally:
        sys.argv = argv


def as_ours(fmt, played):
    """What flowfuzz-play.mjs says, as (pairs of notes 0…K-1, ended)."""
    return [tuple(None if n is None else n - BASE[fmt] for n in pair) for pair in played['heard']], played['ended']


def ours(jobs, folder, slots, workers, keep=None):
    """[(rows as heard, ended) or an error] of [(format, module bytes)]."""
    import multiprocessing as mp
    if keep:
        os.makedirs(keep, exist_ok=True)
    with contextlib.nullcontext(keep) if keep else tempfile.TemporaryDirectory(prefix='flowfuzz-') as t:
        work = []
        for i, (fmt, data) in enumerate(jobs):
            open(f'{t}/{i}.{fmt}', 'wb').write(data)
            work.append((fmt, f'{t}/{i}.{fmt}', f'{t}/{i}.taud', folder))
        with mp.get_context('spawn').Pool(workers) as pool:
            errors = pool.map(compile_one, work, chunksize=4)
        good = [i for i, e in enumerate(errors) if not e]
        parts = [good[k::workers] for k in range(workers) if good[k::workers]]
        node = [subprocess.Popen(['node', os.path.join(HERE, 'flowfuzz-play.mjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) for _ in parts]
        for p, part in zip(node, parts):
            p.stdin.write(json.dumps([dict(file=f'{t}/{i}.taud', slots=slots[i]) for i in part]))
            p.stdin.close()
        out = [f'compiler: {e}' if e else None for e in errors]
        for p, part in zip(node, parts):
            for i, line in zip(part, p.stdout):
                r = json.loads(line)
                out[i] = f"engine: {r['error']}" if 'error' in r else as_ours(jobs[i][0], r)
            p.wait()
        return out


# ── Taud songs, exported ─────────────────────────────────────────────────────

def read_mod(data):
    """(orders, rows of each, cells {(pattern, row, lane): (note, command, parameter)}, whether a cell is skipped)."""
    orders, cells = list(data[952:952 + data[950]]), {}
    for p in set(orders):
        for r in range(64):
            for ch in range(4):
                a, b, c, d = data[1084 + p * 1024 + r * 16 + ch * 4:][:4]
                cells[p, r, ch] = ((a & 15) << 8 | b, c & 15, d)
    return orders, {p: 64 for p in orders}, cells, None


def read_it(data):
    word = lambda at: struct.unpack_from('<H', data, at)[0]
    long = lambda at: struct.unpack_from('<I', data, at)[0]
    n_ord, n_ins, n_smp, n_pat = (word(0x20 + 2 * i) for i in range(4))
    orders, table = [o for o in data[0xC0:0xC0 + n_ord] if o < 254], 0xC0 + n_ord
    keys = [data[long(table + 4 * i) + 0x40:][:240] for i in range(n_ins)]
    cells, rows = {}, {}
    for p in range(n_pat):
        at = long(table + 4 * (n_ins + n_smp + p))
        rows[p] = word(at + 2)
        at, r, masks, last = at + 8, 0, {}, {}
        while r < rows[p]:
            v = data[at]
            at += 1
            if not v:
                r += 1
                continue
            ch = v - 1 & 63
            if v & 128:
                masks[ch] = data[at]
                at += 1
            m, was = masks[ch], last.setdefault(ch, [None, 0, None, (0, 0)])
            for bit, k, size in ((1, 0, 1), (2, 1, 1), (4, 2, 1), (8, 3, 2)):
                if m & bit:
                    was[k] = data[at] if size == 1 else (data[at], data[at + 1])
                    at += size
            cells[p, r, ch] = (was[0] if m & 0x11 else None, *(was[3] if m & 0x88 else (0, 0)), was[1] if m & 0x22 else 0)
    return orders, rows, cells, lambda note, ins: ins > 0 and note <= 119 and not (ins <= len(keys) and keys[ins - 1][2 * note + 1])


def machine_plays(what, data, slots, paces=None):
    """What `ask_mod` and `ask_dos` say of a module of ours, by the compilers' machine and the module as it is read here.
    `paces` is given the [speed, BPM] of each row of a MOD."""
    if CONVERTERS not in sys.path:
        sys.path.insert(0, CONVERTERS)
    T = importlib.import_module('taud_common')
    orders, rows, cells, silent = (read_mod if what == 'mod' else read_it)(data)
    by_row = {}
    for (p, r, ch), cell in sorted(cells.items()):
        by_row.setdefault((p, r), []).append((ch, cell))

    def names(note, ins):
        def after(was):
            now = (note if note is not None else was[0], ins or was[1])
            return now, silent(*now)
        return after

    def held(pos, row):
        out = []
        for ch, (note, cmd, v, *ins) in by_row.get((orders[pos], row), ()):
            if what == 'mod':
                kind = {0xB: 'B', 0xD: 'C'}.get(cmd) or {6: 'L', 14: 'E'}.get(v >> 4) if cmd in (0xB, 0xD, 0xE) else None
                v = v & 127 if kind == 'B' else (v >> 4) * 10 + (v & 15) if kind == 'C' else v & 15
            else:
                if note is not None or ins[0]:
                    out.append((ch, 'N', names(note, ins[0])))
                kind = {2: 'B', 3: 'C'}.get(cmd) or {11: 'L', 14: 'E'}.get(v >> 4) if cmd in (2, 3, 19) else None
                v = v if cmd != 19 else v & 15
            if kind:
                out.append((ch, kind, v))
        return out
    if what == 'mod':
        machine = T.rows_protracker(held, len(orders))
    else:
        machine = T.rows_impulsetracker(held, orders + [255], {i: rows[p] for i, p in enumerate(orders)})
    back = {per: i - 6 for i, per in enumerate(PERIODS)}
    out, now, pace = [], [None, None], [6, 125]
    for _, pos, row, fresh, _ in machine:
        if len(out) >= slots:
            break
        for ch in (0, 1) if fresh else ():
            note = cells.get((orders[pos], row, ch), (0, 0, 0))[0]
            if what == 'mod' and note:
                now[ch] = back.get(note)
            elif what == 'it' and note is not None:
                now[ch] = note - 48
        for _, cell in by_row.get((orders[pos], row), ()) if fresh and what == 'mod' else ():
            if cell[1] == 0xF and cell[2]:
                pace[cell[2] >= 0x20] = cell[2]
        if paces is not None:
            paces.append(list(pace))
        out.append(tuple(now))
    return out


def ask_export(job):
    """What an original, or its machine, plays of an exported module: pairs of notes and, of a MOD, each row's [speed,
    tempo], or why not. An answer of IT.EXE's
    that is not what the engine played counts once it has been given twice: a reader that was kept waiting misses a row."""
    fmt, data, slots, machines, ours = job
    what, had, paces = EXPORTS[fmt], [], []
    if machines:
        return machine_plays(what, data, slots, paces), paces
    for _ in range(1 if what == 'mod' else 8):
        try:
            said = ask_mod(data, slots, paces=paces) if what == 'mod' else ask_dos(dict(fmt='it', chan=[0, 1, 2, 3]), data, slots)
        except Exception as e:                              # noqa: BLE001 — one module, not the run
            if what == 'mod':
                return f'{type(e).__name__}: {e}'
            continue                                        # (DOSBox gone while its memory was read)
        if said is not None and '?' not in said[0] and len(said[0]) >= slots:
            if what == 'mod' or said[0] in had or not wrong_way(fmt, ours, said[0]):
                return said[0], paces
            had.append(said[0])
    return 'no answer' if not had else 'answers differ'


def exports(jobs, workers):
    """What the engine plays of Taud songs, and what they are exported as: flowfuzz-play.mjs exported's, in turn."""
    parts = [range(k, len(jobs), workers) for k in range(min(workers, len(jobs)))]
    node = [subprocess.Popen(['node', os.path.join(HERE, 'flowfuzz-play.mjs'), 'export'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) for _ in parts]
    for p, part in zip(node, parts):
        p.stdin.write(json.dumps([jobs[i] for i in part]))
        p.stdin.close()
    out = [None] * len(jobs)
    for p, part in zip(node, parts):
        for i, line in zip(part, p.stdout):
            out[i] = json.loads(line)
        p.wait()
    return out


def wrong_way(fmt, ours, theirs, paces=()):
    """'' where the module plays what the engine did, else what is not the same. After a song's end comes its start.
    `paces`: the [speed, tempo] of each row of a MOD."""
    want, got, now = [tuple(n - BASE[EXPORTS[fmt]] for n in pair) for pair in ours['heard']], [], (None, None)
    want += want[:1] * ours['ended']
    for pair in theirs:
        now = tuple(b if a is None else a for a, b in zip(pair, now))
        got.append(now)
    at = lambda pair: '?' if None in pair else '%d:%d' % divmod(pair[1] * K + pair[0], 64)
    for i, (a, b) in enumerate(zip(want, got)):
        if a != b:
            return f"row {i}: want {' '.join(map(at, want[max(0, i - 4):i + 10]))} | got {' '.join(map(at, got[max(0, i - 4):i + 10]))}"
    if len(got) < len(want):
        return f'{len(got)} rows for {len(want)}'
    for i, (a, b) in enumerate(zip(ours['paces'], paces) if fmt == 'tomod' else ()):
        if a != b:
            return f"row {i} ({at(want[i])}): speed and tempo {a}, and in the module {b}"
    return ''


def run_exports(fmt, which, a, pool):
    t0, said, shown = time.time(), collections.Counter(), 0
    songs = [generate_taud(fmt, k) for k in which]
    if a.show:
        for k, song in zip(which, songs):
            print(f'{fmt} {k}: {show_taud(song)}')
        return 0
    played = exports([dict(song=song, to=EXPORTS[fmt], slots=a.slots) for song in songs], a.jobs)
    asked = [(fmt, __import__('base64').b64decode(r['module']), len(r['heard']) + r['ended'], a.machines, r) if r.get('module') else None for r in played]
    with pool(a.jobs) as p:
        answers = iter(p.map(ask_export, [x for x in asked if x], chunksize=8 if a.machines else 1))
    for k, song, r, job in zip(which, songs, played, asked):
        answer = next(answers) if job else None
        why = r['error'] if 'error' in r else f"not exported: {r['said']}" if not job else answer if isinstance(answer, str) else wrong_way(fmt, r, *answer)
        how = next((c for c in r.get('said', ()) if c in ('laidOut', 'playOrder', 'paceBack')), 'as it is or mended')
        said[('the same, ' if not why else 'NOT the same, ') + how] += 1
        if why and shown < a.most:
            shown += 1
            print(f"--- {fmt} {k} ({how}): {show_taud(song)}\n  {why}")
        if a.keep and job:
            os.makedirs(a.keep, exist_ok=True)
            open(f'{a.keep}/{fmt}-{k}.{EXPORTS[fmt]}'.replace(' ', '_'), 'wb').write(job[1])
    print(f"{fmt}: {', '.join(f'{n} {what}' for what, n in sorted(said.items()))} of {len(which)}, {time.time() - t0:.0f} s", flush=True)
    return sum(n for what, n in said.items() if what.startswith('NOT'))


def show_taud(song):
    return f"speed {song['speed']} at {song['bpm']}; {show_cues(song)}"


def show_cues(song):
    cues = ', '.join(f'{p}/{rows}' + (f' {say[0]} {say[1]}' if say else '') for p, rows, say in song['cues'])
    cells = sorted((p, *map(int, at.split('.')), c) for p, own in enumerate(song['patterns']) for at, c in own.items() if 'fx' in c)
    return f"cues {cues}; " + ', '.join(f"{p}:{r}.{ch + 1} " + '+'.join(f'{kind}{v}' for kind, v in c['fx']) + ' void' * (c.get('i') == 2) for p, r, ch, c in cells)


# ── The comparison ───────────────────────────────────────────────────────────

def as_rows(heard, song):
    """Pairs of notes → (pattern, row); a row without notes holds the one before."""
    back, out = {v: k for k, v in ids(song).items()}, []
    for pair in heard:
        out.append('?' if pair == '?' else back.get(tuple(pair), out[-1] if out else None))
    return out


def runs(rows):
    """[(pattern, row), …] as '0:0-15 1:3-7 …', a row played on as '0:4x3'."""
    out = []
    for at in rows:
        p, r = at if at and at != '?' else ('?', 0)
        if out and out[-1][0] == p and out[-1][2] == r and out[-1][1] == r:
            out[-1][3] += 1
        elif out and out[-1][0] == p and out[-1][2] + 1 == r and out[-1][3] == 1:
            out[-1][2] = r
        else:
            out.append([p, r, r, 1])
    return ' '.join(f'{p}:{a}' + (f'-{b}' if a != b else '') + (f'x{n}' if n > 1 else '') for p, a, b, n in out)


def unruns(text):
    out = []
    for word in text.split():
        p, a, b, n = re.fullmatch(r'(\d+):(\d+)(?:-(\d+))?(?:x(\d+))?', word).groups()
        out += [(int(p), r) for r in range(int(a), int(b or a) + 1) for _ in range(int(n or 1))]
    return out


def differ(want, stopped, got, ended, ends):
    """'' where the rows are the same, else what is not. `ends`: where the song may end by itself (model)."""
    for i, (a, b) in enumerate(zip(want, got)):
        if a != b and a != '?':
            return f'row {i}: want {runs(want[max(0, i - 4):i + 14])} | got {runs(got[max(0, i - 4):i + 14])}'
    if ended and len(got) in ends:
        return ''
    if ended and len(got) < len(want):
        return f'ends after {len(got)} rows; the original goes on: {runs(want[len(got):][:20])}'
    if not ended and len(got) < len(want):
        return f'is cut after {len(got)} rows'
    if stopped and not (ended and len(got) == len(want)):
        return f"the original stops after {len(want)} rows; ours {f'ends after {len(got)}' if ended else 'goes on'}"
    return ''


# ── The run ──────────────────────────────────────────────────────────────────

def key_of(module):
    return hashlib.sha256(module).hexdigest()[:10]


def original(job):
    """What the original plays: [the module's key, runs, whether it stops], or why not. `sure`: two answers alike."""
    fmt, seed, slots, sure = job
    song = generate(fmt, seed)
    module, had = WRITE[fmt](song), []
    for _ in range(6 if fmt != 'mod' else 1):
        try:
            said = ask_mod(module, slots) if fmt == 'mod' else ask_dos(song, module, slots)
        except Exception as e:                              # noqa: BLE001 — one module, not the run
            return f'{type(e).__name__}: {e}'
        if said is None or '?' in said[0] or len(said[0]) < slots and not said[1]:
            continue
        said = [key_of(module), runs(as_rows(said[0], song)), said[1]]
        if fmt == 'mod' or not sure or said in had:
            return said
        had.append(said)
    return 'no answer' if not had else 'answers differ'


def by_machine(job):
    fmt, seed, slots = job
    song = generate(fmt, seed)
    rows, stopped, _ = model(song, slots)
    return [key_of(WRITE[fmt](song)), runs(rows), stopped]


def faults(fmt, seed, answer, got=None, checked=True):
    """What is wrong about a module whose original answered `answer`: with the compiler's model of the tracker
    (`checked`), and with `got`, the (rows as heard, ended) of ours or an error."""
    song, (key, want, stops) = generate(fmt, seed), answer
    want = unruns(want)
    rows, stopped, ends = model(song, len(want) + 1)
    out = [] if key_of(WRITE[fmt](song)) == key else ['the module is not the one that was asked about: --record it again']
    if checked and (rows[:len(want)] != want or (stopped and len(rows) == len(want)) != stops):
        out.append('the model: ' + (differ(want, stops, rows[:len(want)], stopped, []) or 'stops elsewhere'))
    if got is not None:
        why = got if isinstance(got, str) else differ(want, stops, as_rows(got[0], song), got[1], ends)
        out += [why] * bool(why)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('what', nargs='*', help='formats, then the first seed and the one after the last')
    ap.add_argument('--jobs', type=int, default=22); ap.add_argument('--slots', type=int, default=150)
    ap.add_argument('--machines', action='store_true'); ap.add_argument('--known', action='store_true')
    ap.add_argument('--record', action='store_true'); ap.add_argument('--show', action='store_true')
    ap.add_argument('--named', action='store_true', help='the cases written by hand alone')
    ap.add_argument('--converters', default=CONVERTERS); ap.add_argument('--keep')
    ap.add_argument('--most', type=int, default=6, help='how many differences to print for a format')
    a = ap.parse_args()
    seeds = [int(x) for x in a.what if x.isdigit()] or [0, 40]
    formats = [x for x in a.what if not x.isdigit()] or list(FORMATS) + list(EXPORTS) * (not a.known and not a.record)
    if set(formats) - set(FORMATS) - set(EXPORTS):
        ap.error(f'formats are {", ".join((*FORMATS, *EXPORTS))}')
    known = json.load(open(KNOWN)) if os.path.exists(KNOWN) else {}
    pool = __import__('multiprocessing').get_context('spawn').Pool
    bad = 0
    for fmt in formats:
        t0 = time.time()
        if fmt in EXPORTS:
            bad += run_exports(fmt, named_taud(fmt) + ([] if a.named else list(range(*(seeds if len(seeds) > 1 else (seeds[0], seeds[0] + 1))))), a, pool)
            continue
        which = list(NAMED[fmt]) + ([] if a.named else list(range(*(seeds if len(seeds) > 1 else (seeds[0], seeds[0] + 1)))))
        if a.show:
            for k in which:
                print(f'{fmt} {k}: {show(generate(fmt, k))}')
            continue
        with pool(a.jobs) as p:
            if a.known:
                which = list(known.get(fmt, {}))
                want = [known[fmt][k] for k in which]
            elif a.machines:
                want = p.map(by_machine, [(fmt, k, a.slots) for k in which], chunksize=8)
            else:
                want = p.map(original, [(fmt, k, a.slots, a.record) for k in which], chunksize=1)
        asked = [(k, w) for k, w in zip(which, want) if not isinstance(w, str)]
        for k, w in zip(which, want):
            if isinstance(w, str):
                print(f'  {fmt} {k}: {w}')
        if a.record:
            known.setdefault(fmt, {}).update((str(k), w) for k, w in asked)
            write_known(known)
        modules = [(fmt, WRITE[fmt](generate(fmt, k))) for k, _ in asked]
        played = ours(modules, a.converters, [len(unruns(w[1])) + 4 * w[2] for _, w in asked], a.jobs, a.keep)
        said, shown = collections.Counter(), 0
        for (k, w), got in zip(asked, played):
            why = faults(fmt, k, w, got, not a.machines)
            said['the same' if not why else 'a crash' if isinstance(got, str) else 'not the same'] += 1
            if why and shown < a.most:
                shown += 1
                print(f'--- {fmt} {k}: {show(generate(fmt, k))}\n  the original: {w[1][:200]}\n  ' + '\n  '.join(why))
        bad += len(asked) - said['the same'] + len(which) - len(asked)
        print(f"{fmt}: {', '.join(f'{n} {what}' for what, n in said.items())} of {len(which)}, {time.time() - t0:.0f} s", flush=True)
    return bad


def write_known(known):
    order = lambda k: (k.isdigit(), int(k) if k.isdigit() else 0, k)
    with open(KNOWN, 'w') as f:
        f.write('{' + ','.join(f'\n"{fmt}": {{\n' + ',\n'.join(f'{json.dumps(k)}: {json.dumps(known[fmt][k])}' for k in sorted(known[fmt], key=order) if k.isdigit() or k in NAMED[fmt]) + '\n}'
                               for fmt in FORMATS if fmt in known) + '\n}\n')


if __name__ == '__main__':
    sys.exit(1 if main() else 0)
