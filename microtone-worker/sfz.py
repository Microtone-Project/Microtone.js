#!/usr/bin/env python3
"""sfz.py — SFZ instruments read, in SFZ's own words (Microtone.js).

The SFZ boundary's READER: collect() reads one .sfz, or every .sfz under a
folder, into instruments — the #define/#include text, the <control>
<global> <master> <group> <region> inheritance, which regions a note plays
(region_active: key switches, controllers at rest, triggers), the turns a
note takes among round robins and random layers (alternatives), the release
regions — every region still its opcodes (Region, Ctx). Turning a region into
sound is not done here: collect() hands each region to `compile_region`,
src/convert/sfz2tsar.py's, which makes the archive's zones of it directly.

Samples are found as an SFZ names them (find_file: a backslash or `/`, any case) and
read by samplefiles.py. Each opcode's meaning is the SFZ format's own
(sfzformat.com, CC0; tsvm reference_materials/sfz/), ARIA's reading where the
format leaves a player one; the rules are TAUD_CONVERSION_NOTES.md "SFZ
instruments".
"""

import bisect
import math
import os
import re
import struct
import sys

from tsar_common import (Preset, Unsupported, expand, left_out,  # noqa: F401
                         REL_KEY, REL_LIVE, MAX_TURNS, source_notes, Control)
from tsar import (CTL_NOTE, CTL_RELEASE, CTL_MOVE, CTL_SRC_CC, CTL_SRC_CHANNEL_AT,
                  CTL_SRC_POLY_AT, CTL_TRIGGER, SourceBytes, ISRC_SFZ_FILE)


VERBOSE = False


def vprint(*a):
    if VERBOSE:
        print(*a)


SFZ_DECAY_DB = 160.0 / math.log(10)  # 8 nepers = 69.49 dB: ARIA's decay/release

# An SFZ opcode's other names (sfzformat.com syntax.yml `alias`).
ALIASES = {
    'loopmode': 'loop_mode', 'loopstart': 'loop_start', 'loopend': 'loop_end',
    'looptype': 'loop_type', 'pitch': 'tune', 'tune_keytrack': 'pitch_keytrack',
    'tune_random': 'pitch_random', 'tune_veltrack': 'pitch_veltrack',
    'polyphony_group': 'group', 'offby': 'off_by', 'filtype': 'fil_type',
    'cutoff_random': 'fil_random', 'gain_random': 'amp_random',
    'bendup': 'bend_up', 'benddown': 'bend_down',
    'amp_attack': 'ampeg_attack', 'amp_decay': 'ampeg_decay',
    'amp_delay': 'ampeg_delay', 'amp_hold': 'ampeg_hold',
    'amp_release': 'ampeg_release', 'amp_sustain': 'ampeg_sustain',
    'amp_vel2attack': 'ampeg_vel2attack', 'amp_vel2decay': 'ampeg_vel2decay',
    'amp_vel2delay': 'ampeg_vel2delay', 'amp_vel2hold': 'ampeg_vel2hold',
    'amp_vel2release': 'ampeg_vel2release',
    'amp_vel2sustain': 'ampeg_vel2sustain',
    'fil_attack': 'fileg_attack', 'fil_decay': 'fileg_decay',
    'fil_delay': 'fileg_delay', 'fil_depth': 'fileg_depth',
    'fil_hold': 'fileg_hold', 'fil_release': 'fileg_release',
    'fil_sustain': 'fileg_sustain',
    'pitch_attack': 'pitcheg_attack', 'pitch_decay': 'pitcheg_decay',
    'pitch_delay': 'pitcheg_delay', 'pitch_depth': 'pitcheg_depth',
    'pitch_hold': 'pitcheg_hold', 'pitch_release': 'pitcheg_release',
    'pitch_sustain': 'pitcheg_sustain',
}
# gain_ccN, gain_onccN and volume_onccN are volume_ccN.
CC_ALIAS = re.compile(r'^(?:gain|volume)_(?:on)?cc(\d+)$')

# What the converter reads, by kind, so the report can name the rest.
READ = set("""sample default_path note_offset octave_offset set_cc set_hdcc
lokey hikey key lovel hivel pitch_keycenter pitch_keytrack tune transpose
volume group_volume master_volume global_volume amplitude pan width position
offset end count loop_mode loop_start loop_end direction delay group off_by
trigger sw_lokey sw_hikey sw_last sw_default sw_label sw_up sw_down
sw_previous seq_length seq_position lorand hirand lochan hichan locc hicc
lohdcc hihdcc lobend hibend on_locc on_hicc on_lohdcc on_hihdcc
lochanaft hichanaft lopolyaft hipolyaft
xfin_lokey xfin_hikey xfout_lokey xfout_hikey xfin_lovel xfin_hivel
xfout_lovel xfout_hivel xf_keycurve xf_velcurve amp_veltrack amp_velcurve
amp_keytrack amp_keycenter ampeg_delay ampeg_attack ampeg_hold ampeg_decay
ampeg_sustain ampeg_release ampeg_vel2delay ampeg_vel2attack ampeg_vel2hold
ampeg_vel2decay ampeg_vel2sustain ampeg_vel2release fil_type cutoff
resonance fil_veltrack pitchlfo_depth pitchlfo_freq pitchlfo_delay
amplfo_depth amplfo_freq amplfo_delay fillfo_depth fillfo_freq fillfo_delay
fileg_depth fileg_delay fileg_attack fileg_hold fileg_decay fileg_sustain
fileg_release pitcheg_depth pitcheg_delay pitcheg_attack pitcheg_hold
pitcheg_decay pitcheg_sustain pitcheg_release label_cc sw_label
group_label master_label global_label region_label amp_random pan_random
rt_decay rt_dead loop_crossfade loop_crossfade_curve""".split())
# Read, and with nothing an archive does with them: not reported.
QUIET = set("""polyphony note_polyphony off_mode off_time label_cc group_label
master_label global_label region_label sw_label key_label hint_ image
background define include ampeg_dynamic note_selfmask""".split())


# ------------------------------------------------------------------ parsing

NOTE_RE = re.compile(r'^([a-g])([#b♯♭]?)(-?\d+)$', re.I)
NOTE_PC = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}


def note_value(v):
    """An SFZ key: a MIDI number, or a note name in IPN (c4 = 60). None if
    neither."""
    v = v.strip()
    try:
        return int(float(v))
    except ValueError:
        pass
    m = NOTE_RE.match(v)
    if not m:
        return None
    acc = {'#': 1, '♯': 1, 'b': -1, '♭': -1}.get(m.group(2).lower(), 0)
    return NOTE_PC[m.group(1).lower()] + acc + 12 * (int(m.group(3)) + 1)


def num(v, default=0.0):
    """The number at the front of an opcode value (`0.5`, `-3dB` …)."""
    m = re.match(r'\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)', str(v))
    return float(m.group(1)) if m else default


def read_text(path):
    raw = open(path, 'rb').read()
    if raw.startswith(b'\xef\xbb\xbf'):
        raw = raw[3:]
    try:
        return raw.decode('utf-8')
    except UnicodeDecodeError:
        return raw.decode('latin-1')


def strip_comments(text):
    """// to the end of a line and /* … */ — except inside a sample path,
    which may hold neither in practice; SFZ has no string quoting."""
    text = re.sub(r'/\*.*?\*/', ' ', text, flags=re.S)
    return re.sub(r'//[^\n]*', '', text)


DIRECTIVE = re.compile(r'#(define|include)\b[ \t]*(.*)')


def preprocess(path, root_dir, defines, seen=()):
    """The text of an .sfz with #include pasted in (paths relative to the MAIN
    file's folder, sfzformat.com opcodes/include) and #define'd $variables
    replaced from the point they are defined on. -> text"""
    if path in seen or len(seen) > 32:
        print(f"warning: #include loop at {path}")
        return ''
    out = []
    for line in strip_comments(read_text(path)).split('\n'):
        # a directive may follow other opcodes on its line
        m = DIRECTIVE.search(line)
        head, directive = (line[:m.start()], m) if m else (line, None)
        out.append(substitute(head, defines))
        if not directive:
            continue
        kind, rest = directive.group(1), directive.group(2).strip()
        if kind == 'define':
            parts = rest.split(None, 1)
            if parts and parts[0].startswith('$'):
                defines[parts[0][1:]] = substitute(parts[1].strip(), defines) \
                    if len(parts) > 1 else ''
        else:
            m2 = re.match(r'"([^"]*)"', rest)
            name = m2.group(1) if m2 else rest.split()[0] if rest else ''
            inc = find_file(root_dir, substitute(name, defines))
            if inc is None:
                print(f"warning: #include \"{name}\" not found")
                continue
            out.append(preprocess(inc, root_dir, defines, seen + (path,)))
    return '\n'.join(out)


def substitute(text, defines):
    if '$' not in text or not defines:
        return text
    # longest names first, so $VEL does not eat the front of $VELOCITY
    for k in sorted(defines, key=len, reverse=True):
        text = text.replace('$' + k, defines[k])
    return text


TOKEN = re.compile(r'<\s*([A-Za-z_]+)\s*>|(?:(?<=[\s>])|^)([A-Za-z0-9_]+)=')


def tokens(text):
    """(header, None) and (opcode, value) in file order. A value runs to the
    next opcode or header on its line, so sample paths may hold spaces."""
    for line in text.split('\n'):
        marks = list(TOKEN.finditer(line))
        for i, m in enumerate(marks):
            if m.group(1):
                yield (m.group(1).lower(), None)
                continue
            end = marks[i + 1].start() if i + 1 < len(marks) else len(line)
            yield (m.group(2), line[m.end():end].strip())


class Region:
    __slots__ = ('op', 'ctl', 'group_key', 'line')

    def __init__(self, op, ctl, group_key):
        self.op, self.ctl, self.group_key = op, ctl, group_key


def canonical(name):
    name = name.lower()
    name = ALIASES.get(name, name)
    m = CC_ALIAS.match(name)
    return f'volume_cc{m.group(1)}' if m else name


def parse_sfz(path, root_dir):
    """-> [Region]: every <region> with the opcodes it inherits from <global>,
    <master> and <group> (later levels win), plus the <control> state in
    force where it stands: its `cc` values, its `set` opcodes as written
    (set_ccN, set_hdccN), and the file's <curve> headers (`curves`, one list
    for the whole file: [{opcode: value}])."""
    text = preprocess(path, root_dir, {})
    regions = []
    levels = {'global': {}, 'master': {}, 'group': {}}
    control = {'default_path': '', 'note_offset': 0, 'octave_offset': 0,
               'cc': {}, 'set': {}, 'curves': []}
    cur = None                         # the dict opcodes go to, or None
    ids = {'global': 0, 'master': 0, 'group': 0}
    for name, value in tokens(text):
        if value is None:              # a header
            if name == 'region':
                op = {}
                for lv in ('global', 'master', 'group'):
                    op.update(levels[lv])
                ctl = dict(control, cc=dict(control['cc']), set=dict(control['set']))
                regions.append(Region(op, ctl, (ids['global'], ids['master'],
                                                 ids['group'])))
                cur = op               # the region's own opcodes go on top
            elif name in levels:
                ids[name] += 1
                levels[name] = {}
                if name == 'global':
                    levels['master'], levels['group'] = {}, {}
                elif name == 'master':
                    levels['group'] = {}
                cur = levels[name]
            elif name == 'control':
                control['default_path'] = ''        # ARIA: a new <control> resets it
                cur = 'control'
            elif name == 'curve':      # kept for ISrc: *_curveccN name them
                cur = {}
                control['curves'].append(cur)
            else:                      # effect, midi, sample: not ours
                cur = None
            continue
        key = canonical(name)
        if cur == 'control':
            if key == 'default_path':
                control['default_path'] = value
            elif key in ('note_offset', 'octave_offset'):
                control[key] = int(num(value))
            else:
                m = re.match(r'^set_(hd)?cc(\d+)$', key)
                if m:
                    v = num(value)
                    control['cc'][int(m.group(2))] = v * 127 if m.group(1) else v
                    control['set'][key] = value
            continue
        if cur is None:
            continue
        cur[key] = value
    return regions


# ------------------------------------------------------------------ samples

def outside_root(root, base_dir, rel):
    """Where a sample path leads when it climbs out of `root`, the folder
    being converted: the `..` steps and the first folder it names beyond
    them ('../libs'), or '..' for a file straight above. None when it stays
    inside, or is absolute."""
    rel = rel.replace('\\', '/').strip()
    if not rel or os.path.isabs(rel) or re.match(r'^[A-Za-z]:/', rel):
        return None
    target = os.path.normpath(os.path.join(base_dir, rel))
    up = os.path.relpath(target, os.path.normpath(root)).replace(os.sep, '/')
    if not up.startswith('../') and up != '..':
        return None
    parts = up.split('/')
    n = 0
    while n < len(parts) and parts[n] == '..':
        n += 1
    return '/'.join(parts[:n + 1]) if n + 1 < len(parts) else '/'.join(parts[:n])


def find_file(base_dir, rel, _cache={}):
    """A sample or include path as an SFZ names it — `\\` or `/`, relative to
    `base_dir` — to the file, matching names without regard to case where
    the exact name is not there (instruments are often made on systems that
    ignore it). None if there is no such file."""
    rel = rel.replace('\\', '/').strip()
    if not rel:
        return None
    if os.path.isabs(rel) or re.match(r'^[A-Za-z]:/', rel):
        exact = rel if os.path.isfile(rel) else None
        if exact:
            return exact
        return None
    cur = base_dir
    parts = [p for p in rel.split('/') if p not in ('', '.')]
    for i, part in enumerate(parts):
        if part == '..':
            cur = os.path.dirname(cur.rstrip('/')) or '/'
            continue
        nxt = os.path.join(cur, part)
        last = i == len(parts) - 1
        if (os.path.isfile(nxt) if last else os.path.isdir(nxt)):
            cur = nxt
            continue
        listing = _cache.get(cur)
        if listing is None:
            try:
                listing = {n.lower(): n for n in os.listdir(cur)}
            except OSError:
                listing = {}
            _cache[cur] = listing
        real = listing.get(part.lower())
        if real is None:
            return None
        cur = os.path.join(cur, real)
    return cur if os.path.isfile(cur) else None


CC_MOD = re.compile(r'^(.+?)_?(?:on)?cc(\d+)$')


def opcode_family(name):
    """The name an opcode's family is read and reported under, and whether
    it is a controller modulation: `amp_velcurve_64` → (`amp_velcurve`,
    False), `cutoff_oncc74` → (`cutoff`, True), `hicc64` → (`hicc`, True)."""
    m = CC_MOD.match(name)
    if m:
        return m.group(1), True
    m = re.match(r'^(.+?)_?\d+$', name)
    if m and not re.match(r'^(eq|fil|cutoff|resonance)\d', name):
        return m.group(1), False
    return name, False


class Ctx:
    """A region's opcodes evaluated with the controllers where they stand."""

    def __init__(self, region):
        self.op = region.op
        self.cc = region.ctl['cc']
        self.mods = {}                 # base opcode -> [(cc, amount)]
        for name, val in self.op.items():
            m = CC_MOD.match(name)
            if m:
                self.mods.setdefault(m.group(1), []).append((int(m.group(2)), num(val)))

    def has(self, k):
        return k in self.op

    def str(self, k, default=''):
        return self.op.get(k, default)

    def f(self, k, default=0.0):
        """A number with its *_ccN / *_onccN modulations at the controllers'
        values (sfzformat.com: a modulation adds amount × cc/127)."""
        v = num(self.op[k], default) if k in self.op else default
        for cc, amount in self.mods.get(k, ()):
            v += amount * self.cc.get(cc, 0) / 127.0
        return v

    def key(self, k, default):
        if k not in self.op:
            return default
        n = note_value(self.op[k])
        return default if n is None else n


RELEASE_TRIGGERS = ('release', 'release_key')

GATE_CC = re.compile(r'^(on_)?(lo|hi)(hd)?cc(\d+)$')
GATE_AT = {'lochanaft': (CTL_SRC_CHANNEL_AT, 'lo'), 'hichanaft': (CTL_SRC_CHANNEL_AT, 'hi'),
           'lopolyaft': (CTL_SRC_POLY_AT, 'lo'), 'hipolyaft': (CTL_SRC_POLY_AT, 'hi')}


class Gate:
    """What a region's controller opcodes say (sfzformat.com: locc/hicc,
    lohdcc/hihdcc, on_locc/on_hicc …, lochanaft/hichanaft,
    lopolyaft/hipolyaft): `conds` the controller layer's conditions
    (tsar_common.ControlSpec's words, a range on 0…127 inclusive, sorted;
    one that every value meets left out), `held_off` whether a controller
    at its initial value keeps the region silent, `moved` whether a
    controller's MOVE sounds it (on_*)."""
    __slots__ = ('conds', 'held_off', 'moved')

    def __init__(self, cx):
        ranges = {}                    # (source, number) → [lo, hi, lo limit, hi limit]
        for k, v in cx.op.items():
            m = GATE_CC.match(k)
            if m:
                trig, side = bool(m.group(1)), m.group(2)
                src = CTL_SRC_CC | (CTL_TRIGGER if trig else 0)
                key = (src, int(m.group(4)))
                lim = num(v) * (127 if m.group(3) else 1)
            elif k in GATE_AT:
                src, side = GATE_AT[k]
                key, lim = (src, 0), num(v)
            else:
                continue
            r = ranges.setdefault(key, [0, 127, 0.0, 127.0])
            if side == 'lo':
                r[0], r[2] = max(r[0], math.ceil(lim - 1e-9)), max(r[2], lim)
            else:
                r[1], r[3] = min(r[1], math.floor(lim + 1e-9)), min(r[3], lim)
        self.moved = any(src & CTL_TRIGGER for src, _ in ranges)
        self.held_off = False
        for (src, n), (lo, hi, llim, hlim) in ranges.items():
            if src & CTL_TRIGGER:
                continue
            val = cx.cc.get(n, 0) if src == CTL_SRC_CC else 0
            if val < llim or val > hlim:
                self.held_off = True
        self.conds = tuple(sorted((src, n, lo, hi) for (src, n), (lo, hi, _, _) in ranges.items()
                                  if src & CTL_TRIGGER or (lo, hi) != (0, 127)))

    @property
    def gated(self):
        return self.held_off or self.moved


def region_active(cx, region, gone, turns=False, release=False, controls=False):
    """Whether a region sounds on a plain note-on with the controllers at
    their initial values. A region that never does is counted in `gone` —
    but one a controller holds off or sounds is left silently to
    controller_layers(). With `turns` a round robin or random layer after the first is
    active too: alternatives() sorts them into turns, and a release region is
    left to the release pass. With `release`, whether it sounds as a plain
    note is let go instead (no turns: its first round robin and random layer).
    With `controls` the controllers are not asked (controller_layers asks
    them), and a region a controller's move sounds takes any trigger."""
    op = cx.op
    trig = op.get('trigger', 'attack').strip().lower()
    if not controls and Gate(cx).gated:
        return False
    if controls and Gate(cx).moved:
        pass
    elif release:
        if trig not in RELEASE_TRIGGERS:
            return False
        turns = False
    elif trig in RELEASE_TRIGGERS and turns:
        return False
    elif trig not in ('attack', 'first'):
        gone.note(f'trigger={trig} regions')
        return False
    if not turns and int(num(op.get('seq_position', 1), 1)) != 1:
        gone.note('round-robin regions after the first')
        return False
    if not turns and num(op.get('lorand', 0)) > 0:
        gone.note('random-layer regions (lorand > 0)')
        return False
    if not (num(op.get('lochan', 1), 1) <= 1 <= num(op.get('hichan', 16), 16)):
        gone.note('regions for another MIDI channel')
        return False
    if not (num(op.get('lobend', -8192), -8192) <= 0 <= num(op.get('hibend', 8192), 8192)):
        gone.note('regions for a bent pitch')
        return False
    if 'sw_down' in op or 'sw_previous' in op:
        gone.note('regions under a held key switch (sw_down, sw_previous)')
        return False
    if num(op.get('end', 0)) < 0:
        return False
    return True


def xf_gain(x, curve):
    """A crossfade's gain at position x ∈ [0, 1] (xf_*curve: gain = linear,
    power = equal-power, the default)."""
    x = max(0.0, min(1.0, x))
    return x if curve == 'gain' else math.sqrt(x)


def fade(v, in_lo, in_hi, out_lo, out_hi, curve):
    g = 1.0
    if in_hi > in_lo or in_lo > 0:
        if v <= in_lo:
            return 0.0
        if v < in_hi:
            g *= xf_gain((v - in_lo) / (in_hi - in_lo), curve)
    if out_hi > out_lo or out_hi < 127:
        if v >= out_hi:
            return 0.0
        if v > out_lo:
            g *= xf_gain((out_hi - v) / (out_hi - out_lo), curve)
    return g


def velcurve(cx):
    """amp_velcurve_N points as a function of velocity, or None."""
    pts = {}
    for k, v in cx.op.items():
        m = re.match(r'^amp_velcurve_(\d+)$', k)
        if m:
            pts[int(m.group(1))] = num(v)
    if not pts:
        return None
    pts.setdefault(127, 1.0)
    pts.setdefault(0, 0.0)
    xs = sorted(pts)

    def at(v):
        i = bisect.bisect_left(xs, v)
        if i < len(xs) and xs[i] == v:
            return pts[v]
        a, b = xs[i - 1], xs[i]
        return pts[a] + (pts[b] - pts[a]) * (v - a) / (b - a)
    return at


def velocity_gain(points, veltrack):
    """A region's gain at velocity v (0…127) as a function, or None when it
    is SoundFont's default (amp_veltrack 100 and no amp_velcurve_N: (v/127)²,
    the default velocity modulator's own curve).

    sfizz's rule (tsvm reference_materials/sfz/sfizz/RegionStateful.cpp
    `velocityCurve`; the SFZ reference defines only 0 and 100): c(v) is the
    amp_velcurve_N curve, else (v/127)²; with t = amp_veltrack / 100 the gain
    is 1 − t·(1 − c) for t ≥ 0 and |t|·(1 − c) below — a blend in AMPLITUDE,
    so 50 lifts the quietest note to about −6 dB, not to half its decibels;
    at 0 the curve is ignored."""
    if points is None and veltrack == 100:
        return None
    t = veltrack / 100.0

    def at(v):
        c = points(v) if points is not None else (v / 127.0) ** 2
        return 1.0 - t * (1.0 - c) if t >= 0 else -t * (1.0 - c)
    return at




def alternatives(regions, gone):
    """An instrument's regions as the TURNS a note takes among them ->
    (turns, mode, weights), a turn a list of regions — possibly EMPTY, a turn
    in which the note sounds nothing.

    Round robin (seq_length / seq_position) -> mode 1: every region counts its
    own notes and plays when the count is its place in its own cycle, so the
    turns repeat after the least common multiple of the cycles; turn a plays
    every region whose position is a's place in its own cycle, and every
    region with none.

    Random layers (lorand / hirand) -> mode 2: the random range cut at every
    region's bounds, a turn per stretch playing the regions that cover it,
    and its WEIGHT the stretch's width (tsar_common turns weights into repeats).

    Otherwise ([regions], 0, None)."""
    def seq(r):
        n = max(1, int(num(r.op.get('seq_length', 1), 1)))
        return n, int(num(r.op.get('seq_position', 1), 1))
    lengths = {seq(r)[0] for r in regions}
    n = math.lcm(*lengths) if lengths else 1
    if n > MAX_TURNS:
        longest = max(lengths)
        if longest > MAX_TURNS:
            gone.note(f'round robins past the {MAX_TURNS}th')
            n = MAX_TURNS
        else:
            gone.note(f'round robins of different lengths whose cycles meet after more '
                      f'than {MAX_TURNS} notes (each kept to the longest cycle)')
            n = longest
    if n > 1:
        plain = [r for r in regions if num(r.op.get('lorand', 0)) <= 0]
        if len(plain) < len(regions):
            gone.note('random-layer regions (lorand > 0) of a round robin')
        turns = [[r for r in plain if seq(r)[1] - 1 == a % seq(r)[0]] for a in range(n)]
        return turns, 1, None
    bounds = sorted({min(1.0, max(0.0, num(r.op.get(k, d)))) for r in regions
                     for k, d in (('lorand', 0.0), ('hirand', 1.0))} | {0.0, 1.0})
    stretches = [(a, b) for a, b in zip(bounds, bounds[1:]) if b > a]
    if len(stretches) <= 1:
        return [regions], 0, None
    turns = [[r for r in regions
              if num(r.op.get('lorand', 0.0)) <= a and num(r.op.get('hirand', 1.0)) >= b]
             for a, b in stretches]
    stretches, turns = close_seams(stretches, turns, gone)
    if len(stretches) == 1:
        return turns, 0, None
    if len(stretches) > MAX_TURNS:
        gone.note(f'random layers past the {MAX_TURNS}th')
        stretches, turns = stretches[:MAX_TURNS], turns[:MAX_TURNS]
    return turns, 2, [b - a for a, b in stretches]


RAND_SEAM = 0.01   # the widest gap or overlap between random ranges taken as a slip


def close_seams(stretches, turns, gone):
    """The random range's stretches without its SEAMS: a stretch at most
    RAND_SEAM wide that brings no region of its own — every region in it
    plays beside it too — is where two ranges failed to meet. `hirand=0.500`
    beside `lorand=0.501` leaves a gap where nothing plays, `hirand=0.501`
    beside `lorand=0.500` an overlap where both do; authoring tools write
    both, and sfzformat.com warns of the first. Taken literally, a seam is
    a 0.1 % chance of a silent or a doubled note, which a turn listed even
    once beside the others' would make far likelier (tsar_common.repeats),
    so it is left out and its sliver of chance goes to the rest in
    proportion. A narrow stretch with a region of its own (a rare variant,
    on purpose) stays. -> (stretches, turns), never empty."""
    keep = []
    for i, ((a, b), turn) in enumerate(zip(stretches, turns)):
        near = set()
        for j in (i - 1, i + 1):
            if 0 <= j < len(turns):
                near |= {id(r) for r in turns[j]}
        if b - a <= RAND_SEAM + 1e-9 and all(id(r) in near for r in turn):
            continue
        keep.append(i)
    if not keep:
        return stretches, turns
    if len(keep) < len(stretches):
        gone.note(f'random ranges that missed each other by at most {RAND_SEAM} (closed)')
    return [stretches[i] for i in keep], [turns[i] for i in keep]


def release_preset(title, regions, gone, zones_of):
    """The release instrument of an instrument whose release regions are
    `regions` (already filtered by region_active(release=True)) -> a Preset
    with its IRel flags and decay, or None when none of them converts.
    rt_decay (dB a second held) becomes sixteenths of a dB; regions that
    disagree take the largest, and a release_key beside a release makes
    the whole release a release_key (both reported)."""
    zones = []
    for r in regions:
        zones += zones_of(r)
    if not zones:
        return None
    trigs = {r.op.get('trigger', '').strip().lower() for r in regions}
    if len(trigs) > 1:
        gone.note('release and release_key regions in one instrument (all taken as release_key)')
    decays = {max(0.0, num(r.op.get('rt_decay', 0))) for r in regions}
    if len(decays) > 1:
        gone.note('release regions with different rt_decay values (the largest taken)')
    deads = {str(r.op.get('rt_dead', 'off')).strip().lower() == 'on' for r in regions}
    if len(deads) > 1:
        gone.note('release regions with and without rt_dead (taken as on)')
    p = Preset(f"{title} (release)", zones)
    p.regions = list(regions)
    p.rel_flags = (REL_KEY if 'release_key' in trigs else 0) | (REL_LIVE if True in deads else 0)
    p.rel_decay = min(0xFFFF, round(max(decays) * 16))
    return p


def collect(input_path, progress, compile_region):
    """Every .sfz under `input_path` (or that file) → (presets, gone, number
    of .sfz files): a Preset per instrument, or per articulation of a
    keyswitched one, its round robins or random layers Presets of their own
    in its `alts`, `mode` saying which (alternatives()), its release regions
    its `rel`. Each region a note plays is handed to compile_region(region,
    cx, excl_of, gone) -> [zones], which makes the preset's zones of it."""
    ext = '.sfz'
    if os.path.isdir(input_path):
        root = input_path.rstrip('/')
        files = []
        for d, dirs, fs in os.walk(root):
            dirs[:] = sorted(n for n in dirs if n[0] != '.')  # not .git, nor macOS's ._ files
            for f in fs:
                if f.lower().endswith(ext) and f[0] != '.':
                    files.append(os.path.join(d, f))
        files.sort(key=lambda p: os.path.relpath(p, root).replace(os.sep, '/'))
    else:
        root = os.path.dirname(input_path) or '.'
        files = [input_path]
    if not files:
        sys.exit(f"error: no {ext} files found")
    gone = Unsupported()
    presets = []
    for n, path in enumerate(files):
        progress(0.05 * n / len(files), 'files', n=n + 1, total=len(files))
        rel = os.path.relpath(path, root).replace(os.sep, '/')
        title = rel[:-4] if rel.lower().endswith(ext) else rel
        sfz_dir = os.path.dirname(path) or '.'
        try:
            regions = parse_sfz(path, sfz_dir)
        except (OSError, UnicodeError) as e:
            print(f"warning: {rel}: {e}")
            continue
        for r in regions:
            r.ctl['sfz_dir'] = sfz_dir
            r.ctl['sfz_root'] = root
            for k in r.op:
                if GATE_CC.match(k) or k in GATE_AT:
                    continue                   # a controller layer's (Gate)
                fam, cc = opcode_family(k)
                if fam in QUIET or fam.startswith(('hint_', 'label_')):
                    continue
                if fam not in READ:
                    gone.opcode(fam + ('_ccN' if cc else ''))
        # group/off_by → exclusive classes: a group and the groups it turns
        # off are one class (SF2's is symmetric)
        parent = {}

        def find(x):
            while parent.get(x, x) != x:
                x = parent[x]
            return x
        for r in regions:
            g = int(num(r.op.get('group', 0)))
            ob = int(num(r.op.get('off_by', 0)))
            if g and ob:
                parent[find(ob)] = find(g)
        classes = {}

        def excl_of(cx):
            g = int(num(cx.op.get('group', 0)))
            ob = int(num(cx.op.get('off_by', 0)))
            if not (g and (ob or any(int(num(r.op.get('off_by', 0))) == g for r in regions))):
                return 0
            c = find(g)
            return classes.setdefault(c, len(classes) + 1)

        # key switches: one preset per sw_last value
        switches = {}
        for r in regions:
            if 'sw_last' in r.op:
                k = note_value(r.op['sw_last'])
                if k is not None and k not in switches:
                    switches[k] = r.op.get('sw_label', '').strip()
        default_sw = None
        for r in regions:
            if 'sw_default' in r.op:
                default_sw = note_value(r.op['sw_default'])
                break
        variants = [(None, title)]
        if switches:
            order = sorted(switches, key=lambda k: (k != default_sw, k))
            variants = [(k, f"{title} ({switches[k] or note_name(k)})") for k in order]
        def zones_of(r):
            return compile_region(r, Ctx(r), excl_of, gone)

        sources = curve_sources(regions)
        for sw, ptitle in variants:
            mine = [r for r in regions
                    if not (sw is not None and 'sw_last' in r.op and note_value(r.op['sw_last']) != sw)]
            active = [r for r in mine if region_active(Ctx(r), r, gone, True)]
            head = turn_presets(ptitle, active, gone, zones_of)
            if head is None:
                print(f"warning: {ptitle}: nothing it plays could be converted")
                continue
            # The regions sounded as a note is let go: its release instrument.
            rel_regions = [r for r in mine if region_active(Ctx(r), r, gone, release=True)]
            if rel_regions:
                rp = release_preset(ptitle, rel_regions, gone, zones_of)
                if rp is not None:
                    head.rel, head.rel_flags, head.rel_decay = rp, rp.rel_flags, rp.rel_decay
            head.ctl = controller_layers(ptitle, mine, gone, zones_of)
            head.sources = sources
            presets.append(head)
    return presets, gone, len(files)


def turn_presets(ptitle, regions, gone, zones_of):
    """`regions` (those a note plays) as a Preset named `ptitle` whose `alts`
    are its other turns (alternatives()), or None when none of them converts."""
    groups, mode, weights = alternatives(regions, gone)
    made = []          # a preset per turn; None for a turn that sounds nothing
    for k, rs in enumerate(groups):
        zones = []
        for r in rs:
            zones += zones_of(r)
        p = None
        if zones:
            p = Preset(f"{ptitle} \u27f3{k + 1}", zones)
            p.regions = list(rs)
        made.append(p)
    lead = next((k for k, p in enumerate(made) if p is not None), None)
    if lead is None:
        return None
    # A cycle may start anywhere: the first turn that plays leads it
    made = made[lead:] + made[:lead]
    if weights is not None:
        weights = weights[lead:] + weights[:lead]
    head = made[0]
    head.name = ptitle
    if len(made) > 1:
        head.alts, head.mode, head.weights = made[1:], mode, weights
    return head


def controller_layers(ptitle, regions, gone, zones_of):
    """The regions of `regions` a controller holds off at rest or sounds by
    its move, as the instrument's CONTROLLER LAYERS (TAUD_SOUND_ARCHIVE.md
    §7.10): one per distinct (how it sounds, conditions), in the order of
    their first region — a note-on layer with its turns, a release layer
    as a release instrument, a move's layer as one instrument. -> [Control]"""
    by = {}
    for r in regions:
        cx = Ctx(r)
        g = Gate(cx)
        if not g.gated:
            continue
        trig = cx.op.get('trigger', 'attack').strip().lower()
        if g.moved:
            how, ok = CTL_MOVE, region_active(cx, r, gone, True, controls=True)
        elif trig in RELEASE_TRIGGERS:
            how, ok = CTL_RELEASE, region_active(cx, r, gone, release=True, controls=True)
        else:
            how, ok = CTL_NOTE, region_active(cx, r, gone, True, controls=True)
        if ok:
            by.setdefault((how, g.conds), []).append(r)
    out = []
    for (how, conds), rs in by.items():
        if how == CTL_NOTE:
            head = turn_presets(ptitle, rs, gone, zones_of)
            if head is not None:
                out.append(Control(head, how, list(conds)))
        elif how == CTL_RELEASE:
            rp = release_preset(ptitle, rs, gone, zones_of)
            if rp is not None:
                out.append(Control(rp, how, list(conds), rp.rel_flags, rp.rel_decay))
        else:
            zones = []
            for r in rs:
                zones += zones_of(r)
            if zones:
                p = Preset(ptitle, zones)
                p.regions = list(rs)
                out.append(Control(p, how, list(conds)))
    return out


def curve_sources(regions):
    """The file's <curve> headers as the program's own source words (ISrc
    kind 5): `<curve>` and an `opcode=value` line each, in file order."""
    curves = regions[0].ctl.get('curves') if regions else None
    if not curves:
        return []
    text = ''.join('<curve>\n' + ''.join(f"{k}={v}\n" for k, v in c.items()) for c in curves)
    return [SourceBytes(ISRC_SFZ_FILE, 255, text.encode('utf-8'))]


def note_name(k):
    return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][k % 12] + str(k // 12 - 1)


def read_folder(inp, progress, compile_region):
    """collect() for a command line: every instrument under `inp`, what was
    left out reported — or the exit the app reads (sflibrary.js) when
    nothing converts. -> (presets, gone, nfiles, report: [line])"""
    presets, gone, nfiles = collect(inp, progress, compile_region)
    if not presets:
        if gone.outside:
            # One line the app reads (sflibrary.js): the folders, most-used first
            where = sorted(gone.outside, key=lambda k: (-gone.outside[k], k))
            sys.exit("error: samples outside the folder: " + ", ".join(where[:3]))
        sys.exit("error: no instrument in it could be converted")
    report = left_out(gone)
    print(f"{inp}: {nfiles} SFZ files, {len(presets)} instruments")
    for line in report:
        print("  left out: " + line)
    for where, n in sorted(gone.outside.items()):
        print(f"  warning: {n} regions read samples from {where}, outside {inp}: "
              f"convert the folder that holds both")
    return presets, gone, nfiles, report
