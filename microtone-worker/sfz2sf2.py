#!/usr/bin/env python3
"""sfz2sf2.py — SFZ instruments (and the samples they name) as one SoundFont.

An SFZ instrument is a plain-text .sfz file whose regions name sample files
beside it. This tool reads one .sfz, or every .sfz under a folder, and writes
ONE SoundFont 2 file: each .sfz is a preset (named by its path under the
folder), and a sample several instruments share is stored once.

  python3 sfz2sf2.py INPUT [-o OUT.sf2] [--name NAME] [--tsar [--16bit]] [--exs] [--progress] [-v]

INPUT is an .sfz file or a folder. OUT defaults to <input>.sf2. Each sample is
read from its own file only when it is written, so a library of several
hundred megabytes never sits in memory whole. Needs numpy, and for samples
in AIFF, FLAC or Ogg Vorbis samplefiles.py beside it.

With --tsar the folder becomes ONE Taud Sound Archive (OUT defaults to
<input>.tsar; TAUD_SOUND_ARCHIVE.md), what Microtone's soundfont library keeps
and how its File view runs this script: the soundfont is only a step on the
way (src/convert/sf2tsar.py builds each preset into a program, every sample
kept whole at its own rate — 8-bit, or 16-bit with --16bit — for the import
to fit), a folder SoundFont 2 cannot hold whole goes through it in parts, and the archive takes what SoundFont 2 cannot say — an instrument's
ROUND ROBINS (seq_length/seq_position) and RANDOM LAYERS (lorand/hirand) become
alternatives that take turns (Ixmp round-robin or random mode), each built as a
preset of its own and merged into its program. The licence and read-me files
beside the instruments become the archive's source notes.

With --exs the instruments are Logic's EXS24 ones (.exs) instead: exs24.py,
beside this script, reads each as SFZ regions — its samples found by name
anywhere under INPUT, since an .exs names them by its author's own folders —
and the rest of the conversion is this script's, unchanged
(TAUD_CONVERSION_NOTES.md "EXS24 instruments").

What SoundFont 2 can say, it says; the rest is approximated or left out, and
the report says what. The rules are written out in TAUD_CONVERSION_NOTES.md
("SFZ instruments"), and each opcode's meaning is the SFZ format's own
(sfzformat.com, CC0; tsvm reference_materials/sfz/). In short:

  * One articulation per preset. A keyswitched instrument (sw_last) becomes
    one preset per switch, named by its sw_label; round robins (seq_position)
    keep their first; random layers (lorand) the one at 0 (with --tsar both
    are kept, as alternatives — above). Release triggers (trigger=release or
    release_key) become, with --tsar, the program's RELEASE INSTRUMENT: its
    regions built as an instrument of their own, sounded as a note is let go
    (the archive's IRel section; rt_decay its decay, rt_dead its LIVE flag;
    their first round robin and random layer only); without --tsar they are
    left out. Legato regions, CC-triggered regions and regions held off by a
    controller are left out. Controllers stand where <control>'s set_ccN puts them (0
    otherwise), and every *_ccN / *_onccN modulation is evaluated there.
  * loop_crossfade (seconds, with --tsar) becomes the loop's crossfade, which
    an archive keeps as an ILup entry (File Format §9.23): the loop's end
    mixed with the frames before its start, so its jump is seamless while
    the sample stays as recorded. loop_crossfade_curve — ours, as xf_velcurve's
    words — says how: gain (the default: linear) or power (equal power).
    Only forward loops of unreversed samples; at most 32767 frames.
  * amp_random and pan_random (with --tsar; SF2 has nothing of the kind)
    become the program's volume and pan swing: a level drawn at each note. ARIA
    reads amp_random as 0…+x dB, so the region is raised x/2 dB and swung
    ±x/2 dB; pan_random is taken as ±x around the region's pan. An
    instrument whose regions differ takes the largest (reported).
  * Crossfades (xfin_/xfout_ by velocity or key), amp_velcurve_N, an
    amp_veltrack other than 100, amp_keytrack and the ampeg_vel2* modulations
    are cut into velocity and key BANDS — a zone each, at the band's middle —
    since a zone's gain cannot vary inside it in SoundFont 2. amp_veltrack
    between 0 and 100 blends in amplitude, as sfizz plays it (velocity_gain).
  * Levels: volume (+ the ARIA group/master/global volumes and amplitude) is
    initialAttenuation, written at 2.5× its centibels because the players SF2
    banks are voiced for (and Microtone's converter) apply 0.4 of it. A
    preset whose loudest zone would need a boost is lowered as a whole.
  * The amplifier envelope: attack is linear in amplitude in both formats;
    an SFZ decay or release time is the time of a 69.5 dB fall (ARIA's
    exp(−8/(t·rate)) per sample), SoundFont's the time of 100 dB, so those
    times are scaled by 100/69.49.
  * Long preset names: SoundFont 2 keeps 19 characters, so the full names
    ride an INFO sub-chunk `mtpn` (UTF-8, in preset order, 0x1E-separated),
    which a SoundFont reader must ignore and Microtone's reads.

Samples: WAV (PCM 8/16/24/32-bit, float, WAVE_FORMAT_EXTENSIBLE), mono or
stereo (a stereo file is a linked left/right pair), with the loop and unity
note of its `smpl` chunk; AIFF and AIFF-C (PCM, float) with the sustain loop
and base note of their INST chunk; FLAC (any depth), with a `smpl` chunk kept
as foreign metadata (flac --keep-foreign-metadata); and Ogg Vorbis — each
read by what its first bytes say, whatever its extension (samplefiles.py).
Samples wider than 16 bits and floating-point ones (Ogg Vorbis decodes to
floating point) are rounded to 16 bits. Other formats (Ogg Opus, MP3, …) are
reported and their regions left out.
"""

import argparse
import bisect
import math
import os
import re
import struct
import sys

try:
    import numpy as np
except ImportError:
    sys.exit("error: sfz2sf2.py needs numpy (pip install numpy)")

VERBOSE = False
# What the samples lost on the way in, for an archive's header (TAUD_SOUND_ARCHIVE.md
# §3.1): 'wide' a sample had more than 8 bits (an 8-bit archive is a loss then),
# 'clipped' floating-point or 32-bit audio went beyond 16 bits' range, 'channels'
# a sample had more than two channels, 'lossy' a sample was decoded from Ogg Vorbis.
LOSSES = set()
# Sample files whose header read but whose audio did not (written as silence).
DAMAGED = {}


def vprint(*a):
    if VERBOSE:
        print(*a)


# SF2 generator ids (SoundFont 2.04 §8.1.2).
G = dict(startAddrsOffset=0, endAddrsOffset=1, startloopAddrsOffset=2,
         endloopAddrsOffset=3, startAddrsCoarseOffset=4, vibLfoToPitch=6,
         modEnvToPitch=7, initialFilterFc=8, initialFilterQ=9,
         modLfoToFilterFc=10, modEnvToFilterFc=11, endAddrsCoarseOffset=12,
         modLfoToVolume=13, pan=17, delayModLFO=21, freqModLFO=22,
         delayVibLFO=23, freqVibLFO=24, delayModEnv=25, attackModEnv=26,
         holdModEnv=27, decayModEnv=28, sustainModEnv=29, releaseModEnv=30,
         delayVolEnv=33, attackVolEnv=34, holdVolEnv=35, decayVolEnv=36,
         sustainVolEnv=37, releaseVolEnv=38, instrument=41, keyRange=43,
         velRange=44, startloopAddrsCoarseOffset=45, initialAttenuation=48,
         endloopAddrsCoarseOffset=50, coarseTune=51, fineTune=52, sampleID=53,
         sampleModes=54, scaleTuning=56, exclusiveClass=57,
         overridingRootKey=58,
         # SF2 has no loop crossfade. Its unused generators 14 and 18 carry one
         # from here to sf2tsar.py (--tsar only; never into a .sf2 someone keeps):
         # the crossfade in frames, and 1 where its curve is equal power.
         loopCrossfade=14, loopCrossfadeCurve=18)

EMU_ATTENUATION_FACTOR = 0.4      # what the players apply to initialAttenuation
SFZ_DECAY_DB = 160.0 / math.log(10)  # 8 nepers = 69.49 dB: ARIA's decay/release
TC_MIN = -12000                   # 1 ms, the generators' least useful time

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
group_label master_label global_label region_label""".split())
# Read only into an archive (--tsar): the program's swing. Reported otherwise.
TSAR_READ = frozenset({'amp_random', 'pan_random', 'rt_decay', 'rt_dead',
                       'loop_crossfade', 'loop_crossfade_curve'})
# Read, and with nothing SoundFont 2 could do with them: not reported.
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
    force where it stands."""
    text = preprocess(path, root_dir, {})
    regions = []
    levels = {'global': {}, 'master': {}, 'group': {}}
    control = {'default_path': '', 'note_offset': 0, 'octave_offset': 0,
               'cc': {}}
    cur = None                         # the dict opcodes go to, or None
    ids = {'global': 0, 'master': 0, 'group': 0}
    for name, value in tokens(text):
        if value is None:              # a header
            if name == 'region':
                op = {}
                for lv in ('global', 'master', 'group'):
                    op.update(levels[lv])
                ctl = dict(control, cc=dict(control['cc']))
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
            else:                      # curve, effect, midi, sample: not ours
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
            continue
        if cur is None:
            continue
        cur[key] = value
    return regions


# ------------------------------------------------------------------ samples

class WavInfo:
    __slots__ = ('path', 'rate', 'channels', 'frames', 'kind', 'bits',
                 'data_off', 'block', 'loop', 'unity')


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


def read_wav_info(path):
    """The header of a WAV file, without its samples -> WavInfo, or a string
    saying why it cannot be read."""
    with open(path, 'rb') as f:
        head = f.read(12)
        if len(head) < 12 or head[:4] != b'RIFF' or head[8:12] != b'WAVE':
            return 'not a WAV file'
        size = os.fstat(f.fileno()).st_size
        w = WavInfo()
        w.path, w.loop, w.unity = path, None, None
        fmt = data = None
        pos = 12
        while pos + 8 <= size:
            f.seek(pos)
            ch = f.read(8)
            if len(ch) < 8:
                break
            cid, n = ch[:4], struct.unpack_from('<I', ch, 4)[0]
            if cid == b'fmt ':
                fmt = f.read(min(n, 40))
            elif cid == b'data':
                data = (pos + 8, min(n, size - pos - 8))
            elif cid == b'smpl' and n >= 36:
                body = f.read(min(n, 36 + 24 * 8))
                unity, fraction = struct.unpack_from('<II', body, 12)
                w.unity = unity if unity <= 127 else None
                loops = struct.unpack_from('<I', body, 28)[0]
                for k in range(min(loops, (len(body) - 36) // 24)):
                    _, ltype, ls, le = struct.unpack_from('<IIII', body, 36 + 24 * k)
                    if le > ls:        # dwEnd is the LAST sample of the loop
                        w.loop = (ls, le + 1)
                        break
            pos += 8 + n + (n & 1)
        if fmt is None or data is None or len(fmt) < 16:
            return 'no fmt or data chunk'
        tag, chans, rate, _, block, bits = struct.unpack_from('<HHIIHH', fmt)
        if tag == 0xFFFE and len(fmt) >= 26:
            tag = struct.unpack_from('<H', fmt, 24)[0]   # SubFormat GUID's first word
        if tag == 1 and bits in (8, 16, 24, 32):
            w.kind = 'int'
        elif tag == 3 and bits in (32, 64):
            w.kind = 'float'
        else:
            return f'sample format {tag}/{bits}-bit not supported'
        if not 1 <= chans or rate <= 0 or block < chans * bits // 8:
            return 'bad fmt chunk'
        w.rate, w.channels, w.bits, w.block = rate, chans, bits, block
        w.data_off = data[0]
        w.frames = data[1] // block
        if w.loop and not (0 <= w.loop[0] < w.loop[1] <= w.frames):
            w.loop = None
        return w


def read_wav_frames(w):
    """The whole of a WAV's audio as int16, shape (frames, channels)
    (to_int16's rounding)."""
    with open(w.path, 'rb') as f:
        f.seek(w.data_off)
        raw = f.read(w.frames * w.block)
    n, c, b = w.frames, w.channels, w.bits // 8
    if n == 0:
        return np.zeros((0, c), np.int16)
    a = np.frombuffer(raw, np.uint8, n * w.block).reshape(n, w.block)[:, :c * b]
    a = np.ascontiguousarray(a).reshape(n * c, b)
    if w.kind == 'float':
        v = np.frombuffer(a.tobytes(), '<f4' if b == 4 else '<f8').astype(np.float64)
    elif b == 1:
        v = a[:, 0].astype(np.int64) - 128
    elif b == 2:
        v = np.frombuffer(a.tobytes(), '<i2').astype(np.int64)
    elif b == 3:
        v = (a[:, 0].astype(np.int64) | (a[:, 1].astype(np.int64) << 8)
             | (a[:, 2].astype(np.int64) << 16))
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
    else:
        v = np.frombuffer(a.tobytes(), '<i4').astype(np.int64)
    return to_int16(v, w.kind, w.bits).reshape(n, c)


def to_int16(v, kind, bits):
    """Samples as int16: wider integers and floating point (full scale ±1)
    rounded to 16 bits, half up; narrower ones widened."""
    if bits > 8 or kind == 'float':
        LOSSES.add('wide')
    if kind == 'float':
        v = np.floor(v * 32768.0 + 0.5)
    elif bits > 16:
        v = (v + (1 << (bits - 17))) >> (bits - 16)
    elif bits < 16:
        v = v << (16 - bits)
    # 32768 is full scale rounded up, a step at most: only beyond it is a clip
    if v.size and (v.max() > 32768 or v.min() < -32768):
        LOSSES.add('clipped')
    return np.clip(v, -32768, 32767).astype(np.int16)


def read_sample_info(path):
    """A sample file's header, by what its first bytes say it is: a WAV here,
    AIFF, FLAC and Ogg Vorbis by samplefiles.py (beside this script) ->
    WavInfo or samplefiles.SampleInfo, or a string saying why it cannot be
    read."""
    try:
        with open(path, 'rb') as f:
            head = f.read(12)
    except OSError:
        return 'files it could not open'
    if head[:4] == b'RIFF' and head[8:12] == b'WAVE':
        return read_wav_info(path)
    known = {b'FORM': 'AIFF', b'fLaC': 'FLAC', b'OggS': 'Ogg'}.get(head[:4])
    if head[:3] == b'ID3':
        known = 'FLAC'
    if known:
        try:
            import samplefiles
        except ImportError:
            return f'{known} samples need samplefiles.py beside sfz2sf2.py'
        return samplefiles.read_info(path)
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.wav', '.wave'):
        return 'not a WAV file'
    return f'{ext[1:].upper() or "extensionless"} samples are not read'


def damaged_report():
    """The report's line for DAMAGED, as a list (empty when none)."""
    if not DAMAGED:
        return []
    names = sorted(os.path.basename(p) for p in DAMAGED)
    more = f" and {len(names) - 3} more" if len(names) > 3 else ""
    return [f"{len(names)} damaged sample files, written as silence ({', '.join(names[:3])}{more})"]


def read_sample_frames(w):
    """The whole of a sample file's audio as int16, shape (frames, channels)."""
    if isinstance(w, WavInfo):
        return read_wav_frames(w)
    import samplefiles
    if w.lossy:
        LOSSES.add('lossy')
    try:
        v = samplefiles.read_frames(w)
    except samplefiles.FormatError as e:
        # its header was sound, so its regions are built; the audio is not
        if w.path not in DAMAGED:
            DAMAGED[w.path] = str(e)
            print(f"  warning: {os.path.basename(w.path)}: {e} — written as silence", flush=True)
        return np.zeros((w.frames, w.channels), np.int16)
    return to_int16(v.reshape(-1), w.kind, w.bits).reshape(v.shape)


class SampleRec:
    """One SF2 sample record: a channel of a file, maybe reversed."""
    __slots__ = ('wav', 'chan', 'reverse', 'name', 'start', 'loop', 'link', 'origkey', 'gid',
                 'stype', 'index')

    @property
    def frames(self):
        return self.wav.frames


class Pool:
    """The sample pool as sf2taudify reads it: `pool[a:b]` is int16 frames
    of the ONE sample record whose span holds them, read from its file
    then (and the file kept for its other channel)."""

    def __init__(self, recs):
        self.recs = recs
        self.starts = [r.start for r in recs]
        self.cache = {}

    def frames_of(self, r):
        key = r.wav.path
        if key not in self.cache:
            if len(self.cache) >= 2:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = read_sample_frames(r.wav)
        d = self.cache[key][:, r.chan]
        return d[::-1] if r.reverse else d

    def __getitem__(self, sl):
        a, b = sl.start, sl.stop
        i = bisect.bisect_right(self.starts, a) - 1
        if i < 0 or b > self.recs[i].start + self.recs[i].frames:
            raise IndexError(f"pool slice {a}:{b} crosses a sample")
        r = self.recs[i]
        return np.ascontiguousarray(self.frames_of(r)[a - r.start:b - r.start])


# ---------------------------------------------------------- region → zones

def tc(seconds):
    """Seconds as SF2 timecents, held to [−12000, 8000]."""
    if seconds <= 0.001:
        return TC_MIN
    return max(TC_MIN, min(8000, round(1200 * math.log2(seconds))))


def abs_cents(hz):
    return round(1200 * math.log2(hz / 8.176)) if hz > 0 else -16000


class Unsupported:
    """What a conversion left out, counted for the report."""

    def __init__(self):
        self.opcodes = {}
        self.notes = {}
        # missing samples whose path leads OUT of the folder converted, by
        # the first folder they enter there ('../libs'): the folder holding
        # them was left out of the pick, not lost
        self.outside = {}

    def opcode(self, name):
        self.opcodes[name] = self.opcodes.get(name, 0) + 1

    def note(self, what):
        self.notes[what] = self.notes.get(what, 0) + 1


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


def region_active(cx, region, gone, turns=False, release=False):
    """Whether a region sounds on a plain note-on with the controllers at
    their initial values. A region that never does is counted in `gone`.
    With `turns` (--tsar) a round robin or random layer after the first is
    active too: alternatives() sorts them into turns, and a release region is
    left to the release pass. With `release`, whether it sounds as a plain
    note is let go instead (no turns: its first round robin and random layer)."""
    op = cx.op
    trig = op.get('trigger', 'attack').strip().lower()
    if release:
        if trig not in RELEASE_TRIGGERS:
            return False
        turns = False
    elif trig in RELEASE_TRIGGERS and turns:
        return False
    elif trig not in ('attack', 'first'):
        gone.note(f'trigger={trig} regions')
        return False
    if any(k in op for k in ('on_locc', 'on_hicc')) or \
            any(re.match(r'^on_(lo|hi)(hd)?cc\d+$', k) for k in op):
        gone.note('regions triggered by a controller')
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
    for k, v in op.items():
        m = re.match(r'^(lo|hi)(hd)?cc(\d+)$', k)
        if not m:
            continue
        val = cx.cc.get(int(m.group(3)), 0)
        lim = num(v) * (127 if m.group(2) else 1)
        if (m.group(1) == 'lo' and val < lim) or (m.group(1) == 'hi' and val > lim):
            gone.note('regions held off by a controller')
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


BAND_DB = 1.5        # a band's gain moves at most this far (dB) …
BAND_TIME = 0.25     # … and its envelope times a quarter octave (~19 %)
BAND_CENTS = 8.0     # … and its pitch (pitch_veltrack) eight cents
MAX_BANDS = 8        # per region and axis: past it, both tolerances widen


def bands(lo, hi, sig, tol):
    """[lo, hi] cut where sig(v) — a tuple of numbers, or None where nothing
    sounds — moves further than `tol` (per component) from where its band
    began; at most MAX_BANDS of them, the tolerance widened until it is so.
    -> [(a, b)]"""
    while True:
        out = _bands(lo, hi, sig, tol)
        if len(out) <= MAX_BANDS or all(t > 1e6 for t in tol):
            return out
        tol = tuple(t * 1.5 for t in tol)


def _bands(lo, hi, sig, tol):
    out = []
    a = None
    first = None
    for v in range(lo, hi + 1):
        s = sig(v)
        if s is None:
            if a is not None:
                out.append((a, v - 1))
                a = None
            continue
        if a is None:
            a, first = v, s
            continue
        if any(abs(x - y) > t for x, y, t in zip(s, first, tol)):
            out.append((a, v - 1))
            a, first = v, s
    if a is not None:
        out.append((a, hi))
    return out


class Zone:
    __slots__ = ('gens', 'mods', 'sample', 'gain_db', 'stereo_side',
                 'group_key', 'amp_random', 'pan_random')


def region_zones(region, wavs, recs, rec_of, gone, excl_of, randoms=False):
    """A region as SF2 instrument zones (a band each; two per band for a
    stereo sample). Levels are carried as gain_db, made into
    initialAttenuation once the preset's loudest zone is known. With
    `randoms` (--tsar) each zone keeps the region's amp_random (dB) and
    pan_random (%) for the program's swing, and the level is raised by half
    the amp_random, which ARIA draws as 0…+x dB (sfzformat.com amp_random)."""
    cx = Ctx(region)
    op = cx.op
    sample = op.get('sample', '').strip()
    if not sample:
        return []
    if sample.startswith('*'):
        if sample.lower() != '*silence':
            gone.note(f'regions on a generated sound ({sample.lower()})')
        return []
    sdir = region.ctl['sfz_dir']
    path = find_file(sdir, region.ctl['default_path'].replace('\\', '/') + sample)
    if path is None:
        gone.note(f'regions whose sample is missing')
        vprint(f"  missing sample: {sample}")
        where = outside_root(region.ctl['sfz_root'], sdir,
                             region.ctl['default_path'] + sample)
        if where is not None:
            gone.outside[where] = gone.outside.get(where, 0) + 1
        return []
    w = wavs.get(path)
    if w is None:
        w = wavs[path] = read_sample_info(path)
    if isinstance(w, str):
        gone.note(f'regions on samples it cannot read ({w})')
        return []
    if w.frames == 0:
        return []
    shift = region.ctl['note_offset'] + 12 * region.ctl['octave_offset']

    key = cx.key('key', None)
    lokey = cx.key('lokey', key if key is not None else 0)
    hikey = cx.key('hikey', key if key is not None else 127)
    if lokey < 0 or hikey < 0:
        return []                      # key=-1: not played by a note
    pkc_raw = op.get('pitch_keycenter', '').strip().lower()
    if pkc_raw == 'sample':
        center = w.unity if w.unity is not None else 0
    else:
        center = cx.key('pitch_keycenter', key if key is not None else 60)
    # note_offset/octave_offset shift every incoming note: a note n plays as
    # n + shift, so the region answers to n = lokey − shift … and keeps its pitch
    lokey, hikey, center = lokey - shift, hikey - shift, center - shift
    lokey, hikey = max(0, lokey), min(127, hikey)
    lovel = int(cx.f('lovel', 1))
    hivel = int(cx.f('hivel', 127))
    if lokey > hikey or lovel > hivel:
        return []

    # level
    gain_db = (cx.f('volume') + cx.f('group_volume') + cx.f('master_volume')
               + cx.f('global_volume'))
    amp = cx.f('amplitude', 100.0)
    if amp <= 0:
        return []
    gain_db += 20 * math.log10(amp / 100.0)
    amp_random = max(0.0, min(24.0, cx.f('amp_random'))) if randoms else 0.0
    pan_random = max(0.0, min(100.0, abs(cx.f('pan_random')))) if randoms else 0.0
    gain_db += amp_random / 2
    curve = velocity_gain(velcurve(cx), cx.f('amp_veltrack', 100.0))
    pitch_vt = cx.f('pitch_veltrack')          # cents at velocity 127, in proportion
    keytrack = cx.f('amp_keytrack')
    keycenter = cx.key('amp_keycenter', 60)
    xfk = (cx.key('xfin_lokey', 0), cx.key('xfin_hikey', 0),
           cx.key('xfout_lokey', 127), cx.key('xfout_hikey', 127))
    xfv = (int(cx.f('xfin_lovel', 0)), int(cx.f('xfin_hivel', 0)),
           int(cx.f('xfout_lovel', 127)), int(cx.f('xfout_hivel', 127)))
    kcurve = op.get('xf_keycurve', 'power').strip().lower()
    vcurve = op.get('xf_velcurve', 'power').strip().lower()

    # amplifier envelope
    env = {k: cx.f('ampeg_' + k, d) for k, d in
           (('delay', 0.0), ('attack', 0.0), ('hold', 0.0), ('decay', 0.0),
            ('sustain', 100.0), ('release', 0.001))}
    env['delay'] += cx.f('delay')
    v2 = {k: cx.f('ampeg_vel2' + k) for k in
          ('delay', 'attack', 'hold', 'decay', 'sustain', 'release')}

    def key_gain(k):
        g = fade(k, *xfk, kcurve)
        if g <= 0:
            return None
        return (20 * math.log10(g) + keytrack * (k - keycenter),)

    def vel_sig(v):
        g = fade(v, *xfv, vcurve)
        if curve is not None:
            g *= max(0.0, curve(v))
        if g <= 0:
            return None
        e = vel_env(v)
        # times as heard: a few milliseconds either way are not, a fifth is
        return (20 * math.log10(g),) + tuple(
            math.log2(e[k] + 0.01) for k in ('attack', 'decay', 'release', 'hold', 'delay')
        ) + (20 * math.log10(max(e['sustain'], 0.01) / 100.0), pitch_vt * v / 127.0)

    def vel_env(v):
        return {k: max(0.0, env[k] + v2[k] * v / 127.0) if k != 'sustain'
                else max(0.0, min(100.0, env[k] + v2[k] * v / 127.0))
                for k in env}

    kb = bands(lokey + shift, hikey + shift, key_gain, (BAND_DB,)) \
        if (keytrack or xfk != (0, 0, 127, 127)) else [(lokey + shift, hikey + shift)]
    kb = [(a - shift, b - shift) for a, b in kb]
    vb = bands(lovel, hivel, vel_sig, (BAND_DB,) + (BAND_TIME,) * 5 + (BAND_DB, BAND_CENTS))

    # pitch
    cents = cx.f('tune') + 100 * cx.f('transpose')
    coarse = int(round(cents / 100.0))
    fine = int(round(cents - 100 * coarse))
    keytrk = int(round(cx.f('pitch_keytrack', 100.0)))
    if keytrk < 0:
        gone.note('negative pitch_keytrack (held at 0)')

    # sample, loop and playback span
    reverse = op.get('direction', 'forward').strip().lower() == 'reverse'
    mode_raw = op.get('loop_mode', '').strip().lower()
    if 'count' in op and not mode_raw:
        mode_raw = 'one_shot'
    has_loop_info = w.loop is not None or 'loop_start' in op or 'loop_end' in op
    if not mode_raw:
        mode_raw = 'loop_continuous' if w.loop is not None else 'no_loop'
    if mode_raw in ('loop_continuous', 'loop_sustain'):
        mode = 1 if mode_raw == 'loop_continuous' else 3
    else:
        mode = 0
        if mode_raw not in ('no_loop', 'one_shot'):
            gone.note(f'loop_mode={mode_raw} (played unlooped)')
    if op.get('loop_type', 'forward').strip().lower() not in ('forward', ''):
        gone.note('loop_type other than forward (looped forward)')
    if mode and not has_loop_info:
        pass                           # ARIA loops the whole file
    start = int(cx.f('offset'))
    end = int(op['end']) + 1 if 'end' in op and num(op['end']) > 0 else w.frames
    end = max(start + 1, min(end, w.frames))
    if start >= w.frames:
        return []
    ls, le = w.loop if w.loop else (0, w.frames)
    if 'loop_start' in op:
        ls = int(num(op['loop_start']))
    if 'loop_end' in op:
        le = int(num(op['loop_end'])) + 1        # loop_end is the loop's last frame
    if mode and not (0 <= ls < le <= w.frames):
        mode = 0
        gone.note('loops outside their sample (played unlooped)')

    # loop_crossfade (seconds; sfizz, OpenMPT): the loop's end faded into the
    # frames before its start, which an archive keeps as an ILup crossfade. The
    # opcode loop_crossfade_curve (gain = linear, power = equal power) is ours.
    xfade, xfade_power = 0, False
    if randoms and mode and 'loop_crossfade' in op and not reverse:
        xfade = int(round(max(0.0, cx.f('loop_crossfade')) * w.rate))
        if xfade > 32767:              # SF2's generator amounts are signed 16 bits
            xfade = 32767
            gone.note('loop crossfades over 32767 frames (held there)')
        xfade_power = op.get('loop_crossfade_curve', 'gain').strip().lower() == 'power'
    elif 'loop_crossfade' in op and mode:
        gone.note('loop crossfades (outside a sound archive, and of reversed samples)')

    chans = [0] if w.channels == 1 else [0, 1]
    if w.channels > 2:
        gone.note('samples with more than two channels (first two kept)')
        LOSSES.add('channels')
    side_recs = []
    for ch in chans:
        k = (path, ch, reverse)
        r = rec_of.get(k)
        if r is None:
            r = SampleRec()
            r.wav, r.chan, r.reverse = w, ch, reverse
            stem = os.path.splitext(os.path.basename(path))[0]
            r.name = stem[:17] + ('' if len(chans) == 1 else 'LR'[ch])
            r.loop = None
            # the header's root key is the first region's, so the zones that
            # agree (nearly all) need no overridingRootKey of their own
            r.origkey = max(0, min(127, center))
            r.link, r.stype = None, 1 if len(chans) == 1 else (4 if ch == 0 else 2)
            r.gid = r.index = len(recs)   # gid stays; index is per soundfont
            recs.append(r)
            rec_of[k] = r
        side_recs.append(r)
    if len(side_recs) == 2:
        side_recs[0].link, side_recs[1].link = side_recs[1], side_recs[0]
    hdr = side_recs[0]
    if reverse:                        # a reversed sample's positions mirror
        n = w.frames
        start, end = n - end, n - start
        ls, le = n - le, n - ls
    if mode and hdr.loop is None:
        for r in side_recs:            # the first loop played is the header's
            r.loop = (ls, le)

    pan = cx.f('pan')
    width = cx.f('width', 100.0)
    position = cx.f('position')

    filt = {}
    if 'cutoff' in op:
        ftype = op.get('fil_type', 'lpf_2p').strip().lower()
        if ftype.startswith('lpf'):
            filt[G['initialFilterFc']] = max(1500, min(13500, abs_cents(cx.f('cutoff'))))
            q = int(round(10 * cx.f('resonance')))
            if q:
                filt[G['initialFilterQ']] = max(0, min(960, q))
            if ftype != 'lpf_2p':
                gone.note(f'fil_type={ftype} (played as lpf_2p)')
        else:
            gone.note(f'fil_type={ftype} filters (left out)')
    mods = []
    fvt = int(round(cx.f('fil_veltrack')))
    if fvt and filt:
        # velocity, linear, unipolar positive → initialFilterFc
        mods.append((0x0002, G['initialFilterFc'], max(-12000, min(12000, fvt)), 0, 0))
    if curve is not None:
        # replaces the default velocity → attenuation modulator (§8.4.1,
        # same source, destination, amount source and transform) by none:
        # the velocity's gain is the zones' own, cut into bands (vel_sig)
        mods.append((0x0502, G['initialAttenuation'], 0, 0, 0))

    lfo = {}
    if cx.f('pitchlfo_depth') and cx.f('pitchlfo_freq') > 0:
        lfo[G['vibLfoToPitch']] = int(round(cx.f('pitchlfo_depth')))
        lfo[G['freqVibLFO']] = max(-16000, min(4500, abs_cents(cx.f('pitchlfo_freq'))))
        if cx.f('pitchlfo_delay') > 0:
            lfo[G['delayVibLFO']] = min(5000, tc(cx.f('pitchlfo_delay')))
    mod_freq = None
    if cx.f('amplfo_depth') and cx.f('amplfo_freq') > 0:
        lfo[G['modLfoToVolume']] = max(-960, min(960, int(round(-10 * cx.f('amplfo_depth')))))
        mod_freq, mod_delay = cx.f('amplfo_freq'), cx.f('amplfo_delay')
    if cx.f('fillfo_depth') and cx.f('fillfo_freq') > 0 and filt:
        if mod_freq is None or abs(mod_freq - cx.f('fillfo_freq')) < 1e-6:
            lfo[G['modLfoToFilterFc']] = int(round(cx.f('fillfo_depth')))
            mod_freq, mod_delay = cx.f('fillfo_freq'), cx.f('fillfo_delay')
        else:
            gone.note('a filter LFO beside an amplitude LFO of another rate')
    if mod_freq is not None:
        lfo[G['freqModLFO']] = max(-16000, min(4500, abs_cents(mod_freq)))
        if mod_delay > 0:
            lfo[G['delayModLFO']] = min(5000, tc(mod_delay))

    meg = {}
    fdepth = int(round(cx.f('fileg_depth'))) if filt else 0
    pdepth = int(round(cx.f('pitcheg_depth')))

    def eg(prefix):
        return tuple(cx.f(prefix + k, 0.0) for k in
                     ('delay', 'attack', 'hold', 'decay', 'sustain', 'release'))
    feg, peg = eg('fileg_'), eg('pitcheg_')
    use = feg if fdepth else peg if pdepth else None
    if use is not None:
        d, a, h, dc, s, r = use
        meg.update({G['delayModEnv']: min(5000, tc(d)), G['attackModEnv']: tc(a),
                    G['holdModEnv']: min(5000, tc(h)), G['decayModEnv']: tc(dc),
                    G['sustainModEnv']: max(0, min(1000, round(1000 - 10 * s))),
                    G['releaseModEnv']: tc(r)})
        if fdepth:
            meg[G['modEnvToFilterFc']] = max(-12000, min(12000, fdepth))
        if pdepth and (not fdepth or peg == feg):
            meg[G['modEnvToPitch']] = max(-12000, min(12000, pdepth))
        elif pdepth:
            gone.note('a pitch envelope beside a filter envelope of another shape')

    excl = excl_of(cx)
    sustain_long = mode_raw == 'one_shot'

    zones = []
    for ka, kb_ in kb:
        for va, vb_ in vb:
            vmid = (va + vb_) // 2
            kmid = (ka + kb_) // 2
            e = vel_env(vmid)
            g = gain_db + vel_sig(vmid)[0]
            kg = key_gain(kmid + shift)
            if kg is None:
                continue
            g += kg[0]
            for side, r in enumerate(side_recs):
                z = Zone()
                z.sample, z.mods, z.group_key = r, mods, region.group_key
                z.amp_random, z.pan_random = amp_random, pan_random
                gens = {G['keyRange']: ka | (kb_ << 8),
                        G['velRange']: va | (vb_ << 8)}
                if start:
                    gens[G['startAddrsCoarseOffset']], gens[G['startAddrsOffset']] = split32k(start)
                if end != w.frames:
                    gens[G['endAddrsCoarseOffset']], gens[G['endAddrsOffset']] = split32k(end - w.frames)
                if mode:
                    hl, he = r.loop
                    if ls != hl:
                        gens[G['startloopAddrsCoarseOffset']], gens[G['startloopAddrsOffset']] = split32k(ls - hl)
                    if le != he:
                        gens[G['endloopAddrsCoarseOffset']], gens[G['endloopAddrsOffset']] = split32k(le - he)
                    gens[G['sampleModes']] = mode
                    if xfade:
                        gens[G['loopCrossfade']] = xfade
                        if xfade_power:
                            gens[G['loopCrossfadeCurve']] = 1
                if max(0, min(127, center)) != r.origkey:
                    gens[G['overridingRootKey']] = max(0, min(127, center))
                # pitch_veltrack: the band's middle velocity's share of it, on top
                zc, zf = coarse, fine
                if pitch_vt:
                    zcents = cents + pitch_vt * vmid / 127.0
                    zc = int(round(zcents / 100.0))
                    zf = int(round(zcents - 100 * zc))
                if zc:
                    gens[G['coarseTune']] = max(-120, min(120, zc))
                if zf:
                    gens[G['fineTune']] = zf
                if keytrk != 100:
                    gens[G['scaleTuning']] = max(0, min(1200, keytrk))
                if len(side_recs) == 1:
                    p = pan
                else:                  # width spreads the pair, pan/position move it
                    p = (-1 if side == 0 else 1) * width + pan + position
                p = max(-500, min(500, int(round(5 * p))))
                if p:
                    gens[G['pan']] = p
                gens[G['delayVolEnv']] = min(5000, tc(e['delay']))
                gens[G['attackVolEnv']] = tc(e['attack'])
                gens[G['holdVolEnv']] = min(5000, tc(e['hold']))
                gens[G['decayVolEnv']] = tc(e['decay'] * 100.0 / SFZ_DECAY_DB)
                gens[G['sustainVolEnv']] = sus_cb(e['sustain'])
                gens[G['releaseVolEnv']] = 8000 if sustain_long else \
                    tc(e['release'] * 100.0 / SFZ_DECAY_DB)
                gens.update(filt)
                gens.update(lfo)
                gens.update(meg)
                if excl:
                    gens[G['exclusiveClass']] = excl
                gens = {k: v for k, v in gens.items() if not default_gen(k, v)}
                z.gens = gens
                z.gain_db = g
                zones.append(z)
    return zones


def sus_cb(percent):
    """An SFZ sustain level (% of full amplitude) as SF2 centibels of
    attenuation, 1440 for silence."""
    if percent <= 0:
        return 1440
    return max(0, min(1440, int(round(-200 * math.log10(percent / 100.0)))))


def split32k(t):
    """A frame offset as SF2's (coarse, fine) generator pair."""
    coarse = int(t / 32768)
    return coarse, t - 32768 * coarse


DEFAULTS = {G['delayVolEnv']: TC_MIN, G['attackVolEnv']: TC_MIN,
            G['holdVolEnv']: TC_MIN, G['decayVolEnv']: TC_MIN,
            G['sustainVolEnv']: 0, G['releaseVolEnv']: TC_MIN,
            G['keyRange']: 0x7F00, G['velRange']: 0x7F00}


def default_gen(k, v):
    return DEFAULTS.get(k) == v


# ------------------------------------------------------------ the soundfont

MAX_TURNS = 16       # alternatives kept per instrument (--tsar)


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
    and its WEIGHT the stretch's width (sf2tsar turns weights into repeats).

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
    if len(stretches) > 1:
        if len(stretches) > MAX_TURNS:
            gone.note(f'random layers past the {MAX_TURNS}th')
            stretches = stretches[:MAX_TURNS]
        turns = [[r for r in regions
                  if num(r.op.get('lorand', 0.0)) <= a and num(r.op.get('hirand', 1.0)) >= b]
                 for a, b in stretches]
        return turns, 2, [b - a for a, b in stretches]
    return [regions], 0, None


class Preset:
    __slots__ = ('name', 'zones', 'bank', 'program', 'inst', 'alts', 'mode', 'midi', 'weights',
                 'swing', 'rel', 'rel_flags', 'rel_decay')

    def __init__(self):
        self.rel, self.rel_flags, self.rel_decay = None, 0, 0


# IRel's flags (TAUD_FILE_FORMAT.md §9.22): KEY = release_key, LIVE = rt_dead.
REL_KEY, REL_LIVE = 0x0001, 0x0002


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
    p = Preset()
    p.name = f"{title} (release)"
    p.zones, p.alts, p.mode, p.midi, p.weights, p.swing = zones, [], 0, None, None, None
    p.rel_flags = (REL_KEY if 'release_key' in trigs else 0) | (REL_LIVE if True in deads else 0)
    p.rel_decay = min(0xFFFF, round(max(decays) * 16))
    return p


def collect(input_path, progress, turns=False, exs=False):
    """Every .sfz under `input_path` (or that file) → (presets, recs, gone,
    wavs, number of .sfz files). With `turns` (--tsar) a preset's round
    robins or random layers are presets of their own in its `alts`, `mode`
    saying which (alternatives()). With `exs` the instruments are Logic's
    EXS24 ones (.exs, read by exs24.py) instead, their samples found by name
    anywhere under the folder."""
    ext = '.exs' if exs else '.sfz'
    if os.path.isdir(input_path):
        root = input_path.rstrip('/')
        files = []
        for d, dirs, fs in os.walk(root):
            dirs.sort()
            for f in fs:
                if f.lower().endswith(ext):
                    files.append(os.path.join(d, f))
        files.sort(key=lambda p: os.path.relpath(p, root).replace(os.sep, '/'))
    else:
        root = os.path.dirname(input_path) or '.'
        files = [input_path]
    if not files:
        sys.exit(f"error: no {ext} files found")
    if exs:
        import exs24
        # an .exs names its samples by the folders they had on its author's
        # Mac: look for them under the folder converted (or, for one file,
        # the folder above it, where an Audio folder usually sits)
        index = exs24.SampleIndex(root if os.path.isdir(input_path)
                                  else os.path.dirname(os.path.abspath(root)))
    gone = Unsupported()
    wavs, recs, rec_of = {}, [], {}
    presets = []
    for n, path in enumerate(files):
        progress(0.05 * n / len(files))
        rel = os.path.relpath(path, root).replace(os.sep, '/')
        title = rel[:-4] if rel.lower().endswith(ext) else rel
        sfz_dir = os.path.dirname(path) or '.'
        try:
            regions = exs_regions(path, index, gone) if exs else parse_sfz(path, sfz_dir)
        except (OSError, UnicodeError) as e:
            print(f"warning: {rel}: {e}")
            continue
        except ValueError as e:        # exs24.ExsError: not an instrument it can read
            print(f"warning: {rel}: {e}")
            gone.note('.exs files it cannot read')
            continue
        for r in regions:
            r.ctl['sfz_dir'] = sfz_dir
            r.ctl['sfz_root'] = root
            for k in r.op:
                fam, cc = opcode_family(k)
                if fam in QUIET or fam.startswith(('hint_', 'label_')):
                    continue
                if fam not in READ and not (turns and fam in TSAR_READ):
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
        for sw, ptitle in variants:
            active = []
            for r in regions:
                cx = Ctx(r)
                if sw is not None and 'sw_last' in r.op and note_value(r.op['sw_last']) != sw:
                    continue
                if not region_active(cx, r, gone, turns):
                    continue
                active.append(r)
            groups, mode, weights = alternatives(active, gone) if turns else ([active], 0, None)
            made = []          # a preset per turn; None for a turn that sounds nothing
            for k, rs in enumerate(groups):
                zones = []
                for r in rs:
                    zones += region_zones(r, wavs, recs, rec_of, gone, excl_of, turns)
                p = None
                if zones:
                    p = Preset()
                    p.name = f"{ptitle} \u27f3{k + 1}"
                    p.zones, p.alts, p.mode, p.midi, p.weights = zones, [], 0, None, None
                    p.swing = None
                made.append(p)
            lead = next((k for k, p in enumerate(made) if p is not None), None)
            if lead is None:
                print(f"warning: {ptitle}: nothing it plays could be converted")
                continue
            # A cycle may start anywhere: the first turn that plays leads it
            made = made[lead:] + made[:lead]
            if weights is not None:
                weights = weights[lead:] + weights[:lead]
            head = made[0]
            head.name = ptitle
            if len(made) > 1:
                head.alts, head.mode, head.weights = made[1:], mode, weights
            if turns:
                head.swing = swing_of(head, gone)
                # The regions sounded as a note is let go: its release instrument.
                rel_regions = [r for r in regions
                       if not (sw is not None and 'sw_last' in r.op and note_value(r.op['sw_last']) != sw)
                       and region_active(Ctx(r), r, gone, release=True)]
                if rel_regions:
                    rp = release_preset(ptitle, rel_regions, gone,
                                        lambda r: region_zones(r, wavs, recs, rec_of, gone, excl_of, turns))
                    if rp is not None:
                        head.rel, head.rel_flags, head.rel_decay = rp, rp.rel_flags, rp.rel_decay
            presets.append(head)
    return presets, recs, gone, wavs, len(files)


def exs_regions(path, index, gone):
    """An EXS24 instrument's zones as [Region] (exs24.py), in sfz2sf2's own
    opcodes: the rest of the conversion cannot tell them from an SFZ's."""
    import exs24
    with open(path, 'rb') as fh:
        x = exs24.read_exs(fh.read())
    out = []
    for op, group_key, offset in exs24.regions(x, index, gone.note):
        ctl = {'default_path': '', 'note_offset': offset, 'octave_offset': 0, 'cc': {}}
        out.append(Region(op, ctl, group_key))
    return out


def note_name(k):
    return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][k % 12] + str(k // 12 - 1)


def finish_levels(presets):
    """gain_db → initialAttenuation. A preset whose loudest zone asks for a
    boost is lowered as a whole (SF2 can only attenuate). -> presets lowered"""
    lowered = 0
    for p in presets:
        group = [p] + [q for q in (p.alts or []) if q is not None]   # turns: one level for all
        top = max(z.gain_db for q in group for z in q.zones)
        shift = max(0.0, top)
        if shift > 0.05:
            lowered += 1
        for z in (z for q in group for z in q.zones):
            cb = (shift - z.gain_db) * 10.0 / EMU_ATTENUATION_FACTOR
            cb = int(round(min(1440.0, max(0.0, cb))))
            if cb:
                z.gens[G['initialAttenuation']] = cb
    return lowered


def pack_name(s, n=20):
    b = s.encode('latin-1', 'replace')[:n - 1]
    return b + b'\x00' * (n - len(b))


LIMIT = 0xFFFF       # SoundFont 2 counts generators, zones and modulators in 16 bits


class Plan:
    """The instruments a set of presets is written as, and what they count
    in the fields SoundFont 2 keeps in 16 bits."""
    __slots__ = ('insts', 'preset_insts', 'ngen', 'nbag', 'nmod', 'npbag')

    def fits(self, headroom=0):
        return max(self.ngen + headroom, self.nbag, self.nmod, self.npbag) <= LIMIT


def plan_instruments(presets):
    """An SF2 instrument is made per SFZ <group>, so what its regions share
    sits once in the instrument's global zone, and the preset layers its
    groups; identical instruments are shared between presets. -> Plan"""
    insts = []                         # [(global gens, global mods, [zone])]
    inst_key = {}
    preset_insts = []
    for p in presets:
        by_group = {}
        for z in p.zones:
            by_group.setdefault(z.group_key, []).append(z)
        ids = []
        for gk in sorted(by_group):
            zs = by_group[gk]
            common = dict(zs[0].gens)
            for z in zs[1:]:
                for k in list(common):
                    if z.gens.get(k) != common[k]:
                        del common[k]
            for k in (G['keyRange'], G['velRange']):
                common.pop(k, None)
            if len(zs) == 1:
                common = {}
            mods_common = zs[0].mods if all(z.mods == zs[0].mods for z in zs) else None
            local = []
            for z in zs:
                gens = {k: v for k, v in z.gens.items() if k not in common}
                local.append((tuple(sorted(gens.items())), z.sample.index,
                              () if mods_common is not None else tuple(z.mods)))
            key = (tuple(sorted(common.items())),
                   tuple(mods_common) if mods_common is not None else (), tuple(local))
            ii = inst_key.get(key)
            if ii is None:
                ii = len(insts)
                inst_key[key] = ii
                insts.append(key)
            ids.append(ii)
        preset_insts.append(ids)
    plan = Plan()
    plan.insts, plan.preset_insts = insts, preset_insts
    plan.ngen = plan.nbag = plan.nmod = 0
    for common, mods_common, local in insts:
        if common or mods_common:
            plan.nbag += 1
            plan.ngen += len(common)
            plan.nmod += len(mods_common)
        plan.nbag += len(local)
        plan.ngen += sum(len(g) + 1 for g, _, _ in local)
        plan.nmod += sum(len(m) for _, _, m in local)
    plan.npbag = sum(len(ids) for ids in preset_insts)
    return plan


def build_pdta(presets, recs, plan):
    """The nine pdta sub-chunks, as `plan` (plan_instruments) lays out the
    instruments. -> [(id, bytes)]"""
    insts, preset_insts = plan.insts, plan.preset_insts

    def gen_bytes(gens):
        # keyRange, then velRange, first; sampleID/instrument last (§7.3, §7.9)
        order = sorted(gens, key=lambda k: (k != G['keyRange'], k != G['velRange'], k))
        return b''.join(struct.pack('<Hh' if k not in (G['keyRange'], G['velRange'])
                                    else '<HH', k, gens[k]) for k in order)

    def mod_bytes(mods):
        return b''.join(struct.pack('<HHhHH', *m) for m in mods)

    inst_b, ibag, igen, imod = bytearray(), bytearray(), bytearray(), bytearray()
    ngen = nmod = nbag = 0
    for ii, (common, mods_common, local) in enumerate(insts):
        inst_b += pack_name(f"i{ii}") + struct.pack('<H', nbag)
        if common or mods_common:
            ibag += struct.pack('<HH', ngen, nmod)
            nbag += 1
            g = dict(common)
            igen += gen_bytes(g)
            ngen += len(g)
            imod += mod_bytes(mods_common)
            nmod += len(mods_common)
        for gens, si, mods in local:
            ibag += struct.pack('<HH', ngen, nmod)
            nbag += 1
            g = dict(gens)
            igen += gen_bytes(g) + struct.pack('<HH', G['sampleID'], si)
            ngen += len(g) + 1
            imod += mod_bytes(mods)
            nmod += len(mods)
    inst_b += pack_name('EOI') + struct.pack('<H', nbag)
    ibag += struct.pack('<HH', ngen, nmod)
    igen += struct.pack('<HH', 0, 0)
    imod += struct.pack('<HHhHH', 0, 0, 0, 0, 0)

    phdr, pbag, pgen = bytearray(), bytearray(), bytearray()
    npb = npg = 0
    for pi, (p, ids) in enumerate(zip(presets, preset_insts)):
        phdr += pack_name(p.name) + struct.pack('<HHHIII', p.program, p.bank, npb, 0, 0, 0)
        for ii in ids:
            pbag += struct.pack('<HH', npg, 0)
            npb += 1
            pgen += struct.pack('<HH', G['instrument'], ii)
            npg += 1
    phdr += pack_name('EOP') + struct.pack('<HHHIII', 0, 0, npb, 0, 0, 0)
    pbag += struct.pack('<HH', npg, 0)
    pgen += struct.pack('<HH', 0, 0)
    pmod = struct.pack('<HHhHH', 0, 0, 0, 0, 0)

    shdr = bytearray()
    for r in recs:
        ls, le = r.loop if r.loop else (0, 0)
        shdr += struct.pack('<20sIIIIIBbHH', pack_name(r.name), r.start,
                            r.start + r.frames, r.start + ls, r.start + le,
                            r.wav.rate, r.origkey,
                            0, r.link.index if r.link else 0, r.stype)
    shdr += struct.pack('<20sIIIIIBbHH', pack_name('EOS'), 0, 0, 0, 0, 0, 0, 0, 0, 0)
    return [(b'phdr', bytes(phdr)), (b'pbag', bytes(pbag)), (b'pmod', pmod),
            (b'pgen', bytes(pgen)), (b'inst', bytes(inst_b)), (b'ibag', bytes(ibag)),
            (b'imod', bytes(imod)), (b'igen', bytes(igen)), (b'shdr', bytes(shdr))]


def info_items(name, presets, nfiles, gone_summary):
    def zstr(s, limit=255):
        # zero-terminated, an even number of bytes (§5.1)
        b = s.encode('latin-1', 'replace')[:limit]
        return b + (b'\x00' if len(b) & 1 else b'\x00\x00')
    long_names = '\x1e'.join(p.name for p in presets).encode('utf-8') + b'\x00'
    if len(long_names) & 1:
        long_names += b'\x00'
    return [(b'ifil', struct.pack('<HH', 2, 4)),
            (b'isng', zstr('EMU8000')),
            (b'INAM', zstr(name)),
            (b'ISFT', zstr('sfz2sf2')),
            (b'ICMT', zstr(f"sfz2sf2: {len(presets)} presets from {nfiles} SFZ "
                           f"files." + gone_summary, 65535)),
            (b'mtpn', long_names)]


def taud_headroom(plan, recs):
    """At most how many generators sf2taudify may add to `plan`'s
    instrument zones: a sample cut at its 65535 frames with no loop gets a
    baked decay (sampleModes, decayVolEnv, sustainVolEnv) on each zone, and a
    loop offset refitted at the new rate may grow its other end."""
    loop_gens = (G['startloopAddrsOffset'], G['endloopAddrsOffset'])
    zones = [(dict(common), dict(gens), si)
             for common, _, local in plan.insts for gens, si, _ in local]

    def mode(c, g):
        return g.get(G['sampleModes'], c.get(G['sampleModes'], 0)) & 1
    looped = {si for c, g, si in zones if mode(c, g)}    # sf2taudify: has_loop
    extra = 0
    for c, g, si in zones:
        w = recs[si].wav
        if si not in looped and w.frames * min(1.0, 32000 / w.rate) > 65535:
            extra += 3
        if w.rate > 32000 and any(k in g or k in c for k in loop_gens):
            extra += 2
    return extra


def expand(presets):
    """Presets with their alternatives (collect's turns) after each — the
    turns that sound something — and then its release instrument."""
    return [q for p in presets for q in [p] + (p.alts or []) + [p.rel] if q is not None]


def fits(presets, recs):
    plan = plan_instruments(expand(presets))
    return plan.fits(taud_headroom(plan, recs))


def split_parts(name, presets, recs):
    """The soundfonts a set of presets is written as: one, unless SoundFont
    2's 16-bit counts cannot hold it (a whole orchestra can't), then one per
    top-level folder, and a folder still too large in as few runs of its
    presets as hold. -> [(part name, presets, path prefix to drop)]"""
    if fits(presets, recs):
        return [(name, presets, '')]
    groups = {}
    for p in presets:
        top = p.name.split('/')[0] if '/' in p.name else ''
        groups.setdefault(top, []).append(p)
    parts = []
    for top, ps in groups.items():
        label = f"{name} – {top}" if top else name
        prefix = top + '/' if top else ''
        runs, cur = [], []
        for p in ps:
            if cur and not fits(cur + [p], recs):
                runs.append(cur)
                cur = []
            cur.append(p)
        if not fits(cur, recs):
            sys.exit(f"error: {cur[0].name} alone is more than one SoundFont can hold")
        runs.append(cur)
        for k, run in enumerate(runs):
            parts.append((label if len(runs) == 1 else f"{label} {k + 1}", run, prefix))
    return parts


def write_part(out, part_name, presets, prefix, nfiles, summary, progress, span):
    """One soundfont: its own samples, laid out in the order they were
    first met, its presets numbered from bank 0. -> (path written, report)"""
    used = sorted({z.sample.gid for p in presets for z in p.zones})
    recs = [REC_TABLE[i] for i in used]
    pos = 0
    for k, r in enumerate(recs):
        r.index, r.start = k, pos
        pos += r.frames + 46               # the 46 zero frames SF2 puts after each
    for i, p in enumerate(presets):        # banks of 128; bank 128 is for drums
        p.bank, p.program = divmod(i, 128)
        if p.bank >= 128:
            p.bank += 1
        if prefix and p.name.startswith(prefix):
            p.name = p.name[len(prefix):]
    plan = plan_instruments(presets)
    pdta = build_pdta(presets, recs, plan)
    info = info_items(part_name, presets, nfiles, summary)
    print(f"{part_name}: {len(presets)} presets, {plan.nbag} instrument zones, "
          f"{len(recs)} samples, {plan.ngen} instrument generators")
    write_sf2(out, info, pdta, recs, pos, progress, span)
    print(f"  -> {out}: {os.path.getsize(out)/1048576:.2f} MiB")
    return out


def write_sf2(out, info, pdta, recs, pos, progress, span):
    """The soundfont file: INFO, the samples of `recs` (laid out from 0, `pos`
    frames with the 46 zero frames after each) and `pdta`."""
    pool = Pool(recs)
    lo, hi = span

    def sub(f):
        progress(lo + (hi - lo) * f)
    def pieces():
        pad = bytes(92)
        for i, r in enumerate(recs):
            sub(i / max(1, len(recs)))
            yield pool.frames_of(r).astype('<i2').tobytes()
            yield pad

    def chunk(cid, body):
        return cid + struct.pack('<I', len(body)) + body + (b'\x00' if len(body) & 1 else b'')

    def list_chunk(t, items):
        body = t + b''.join(chunk(c, b) for c, b in items)
        return b'LIST' + struct.pack('<I', len(body)) + body
    smpl_len = 2 * pos
    info_l, pdta_l = list_chunk(b'INFO', info), list_chunk(b'pdta', pdta)
    sdta_len = 4 + 8 + smpl_len
    payload = 4 + len(info_l) + 8 + sdta_len + len(pdta_l)
    with open(out, 'wb') as fh:
        fh.write(b'RIFF' + struct.pack('<I', payload) + b'sfbk' + info_l
                 + b'LIST' + struct.pack('<I', sdta_len) + b'sdta'
                 + b'smpl' + struct.pack('<I', smpl_len))
        for piece in pieces():
            fh.write(piece)
        fh.write(pdta_l)


def write_part_tsar(writer, tmp, part_name, presets, nfiles, summary, progress, span, bits=8):
    """One part of the folder into the archive: its presets and their
    alternatives as a soundfont (`tmp`, deleted after), each preset built
    into a program with its turns (sf2tsar.py), its samples as they are."""
    import sf2tsar
    sf2tsar.VERBOSE = VERBOSE
    every = expand(presets)
    used = sorted({z.sample.gid for p in every for z in p.zones})
    recs = [REC_TABLE[i] for i in used]
    pos = 0
    for k, r in enumerate(recs):
        r.index, r.start = k, pos
        pos += r.frames + 46
    for i, p in enumerate(every):          # this soundfont's own numbering
        p.bank, p.program = divmod(i, 128)
        if p.bank >= 128:
            p.bank += 1
    plan = plan_instruments(every)
    pdta = build_pdta(every, recs, plan)
    info = info_items(part_name, every, nfiles, summary)
    turns = sum(len(p.alts) for p in presets)   # every turn after the first, the silent ones too
    print(f"{part_name}: {len(presets)} instruments" + (f" (+{turns} turns)" if turns else "")
          + f", {plan.nbag} zones, {len(recs)} samples")
    lo, hi = span
    mid = lo + 0.3 * (hi - lo)
    write_sf2(tmp, info, pdta, recs, pos, progress, (lo, mid))
    specs = [sf2tsar.ProgramSpec(p.name, [(q.bank, q.program) if q is not None else None
                                          for q in [p] + p.alts],
                                 mode=p.mode, midi=p.midi, drum=drum_kit(p),
                                 label=p.name.rsplit('/', 1)[-1], weights=p.weights,
                                 swing=p.swing,
                                 release=(p.rel.bank, p.rel.program) if p.rel is not None else None,
                                 release_flags=p.rel_flags, release_decay=p.rel_decay)
             for p in presets]
    try:
        return sf2tsar.add_programs(writer, tmp, specs,
                                    progress=lambda f: progress(mid + (hi - mid) * f), bits=bits)
    finally:
        os.unlink(tmp)


def swing_of(p, gone):
    """(volume swing, pan swing) for preset `p` and its turns, from its
    zones' amp_random and pan_random — None when it has neither.

    The engine draws a bias b in −s…s at each note and scales the voice by
    1 + b/255 (Engine Spec §4.3), so a swing of 255·(10^(x/40) − 1) reaches
    +x/2 dB, the top of ARIA's 0…+x dB once the region is raised by x/2; the
    bottom comes out a little lower than −x/2 dB, the swing being linear in
    amplitude. 255 is the most there is (x ≈ 12 dB); beyond it the swing is
    held. A pan bias is added to the pan (0…255, 127.5 a full side), so
    pan_random x% (taken as ±x, around the region's pan) is x × 1.275."""
    zones = [z for q in [p] + (p.alts or []) if q is not None for z in q.zones]
    amps = {round(z.amp_random, 3) for z in zones}
    pans = {round(z.pan_random, 3) for z in zones}
    if len(amps) > 1:
        gone.note('instruments whose regions differ in amp_random (the largest is the swing)')
    if len(pans) > 1:
        gone.note('instruments whose regions differ in pan_random (the largest is the swing)')
    amp, pan = max(amps, default=0.0), max(pans, default=0.0)
    if amp > 20 * math.log10(2) * 2 + 1e-9:
        gone.note('amp_random over 12 dB (the swing is held at its largest)')
    vol = min(255, round(255 * (10 ** (amp / 40) - 1)))
    pan8 = min(255, round(pan * 1.275))
    return (vol, pan8) if vol or pan8 else None


def drum_kit(p):
    """An SFZ instrument plays a drum KIT (TAUD_SOUND_ARCHIVE.md §5) when no
    zone follows the keyboard's pitch and it has zones on 8 keys or more."""
    keys = set()
    for z in p.zones:
        if z.gens.get(G['scaleTuning'], 100) != 0:
            return False
        keys.add(z.gens.get(G['keyRange'], 0x7F00))
    return len(keys) >= 8


NOTE_FILE = re.compile(r'licen[cs]e|read[ _-]?me|copying|copyright|credits|about|eula|terms',
                       re.I)


def source_notes(inp):
    """The licence and read-me files beside the instruments — in the folder
    and its own folders, one level down — each headed by its name, as they
    are (TAUD_SOUND_ARCHIVE.md §4.1: never shortened)."""
    root = inp if os.path.isdir(inp) else (os.path.dirname(inp) or '.')
    found = []
    for d, dirs, fs in os.walk(root):
        dirs.sort()
        rel_d = os.path.relpath(d, root)
        if rel_d != '.' and os.sep in rel_d:
            dirs[:] = []
            continue
        for f in sorted(fs):
            if NOTE_FILE.search(f) and os.path.splitext(f)[1].lower() in ('', '.txt', '.md', '.text', '.nfo'):
                path = os.path.join(d, f)
                try:
                    text = read_text(path)
                except OSError:
                    continue
                rel = os.path.relpath(path, root).replace(os.sep, '/')
                found.append(f"== {rel} ==\n" + text.replace('\r\n', '\n').replace('\r', '\n').strip())
    return '\n\n'.join(found)


REC_TABLE = []


def main():
    ap = argparse.ArgumentParser(description="SFZ instruments as SoundFont 2.")
    ap.add_argument('input', help="an .sfz file, or a folder of them")
    ap.add_argument('-o', '--output', default=None,
                    help="output path (default <input>.sf2, or .tsar with "
                         "--tsar); a folder too large for one soundfont is "
                         "written as several, named after their subfolders")
    ap.add_argument('--name', default=None, help="the soundfont's name (INAM)")
    ap.add_argument('--tsar', action='store_true',
                    help="write ONE Taud Sound Archive (.tsar), round robins and "
                         "random layers kept")
    ap.add_argument('--exs', action='store_true',
                    help="read Logic's EXS24 instruments (.exs) instead of SFZ "
                         "ones; their samples are found by name under INPUT "
                         "(needs exs24.py beside this script)")
    ap.add_argument('--16bit', dest='bits16', action='store_true',
                    help="with --tsar: keep the samples at 16 bits (8 by default)")
    ap.add_argument('--source', default=None,
                    help="with --tsar: the source's name in the provenance "
                         "(default the input's name)")
    ap.add_argument('--manifest', default=None,
                    help="write a JSON list of the soundfonts made: "
                         "[{\"name\": …, \"file\": …}]")
    ap.add_argument('--progress', action='store_true',
                    help="print 'progress F' lines (0 <= F <= 1) as it works")
    ap.add_argument('-v', '--verbose', action='store_true')
    args = ap.parse_args()
    global VERBOSE
    VERBOSE = args.verbose
    shown = [-1]

    def progress(f):
        if args.progress and int(f * 100) > shown[0]:
            shown[0] = int(f * 100)
            print(f"progress {f:.2f}", flush=True)

    if args.tsar:
        here = os.path.dirname(os.path.abspath(__file__))
        for d in (here, os.path.join(here, 'src', 'convert'),
                  os.path.join(here, 'vendor', 'converters')):
            if os.path.isdir(d) and d not in sys.path:
                sys.path.insert(0, d)
        import sf2tsar  # noqa: F401 — fail before the work, not after
    inp = args.input.rstrip('/') if len(args.input) > 1 else args.input
    stem = inp[:-4] if inp.lower().endswith(('.sfz', '.exs')) else inp
    name = args.name or os.path.basename(stem) or ('EXS24' if args.exs else 'SFZ')
    ext = '.tsar' if args.tsar else '.sf2'
    out = args.output or stem + ext

    presets, recs, gone, wavs, nfiles = collect(inp, progress, turns=args.tsar, exs=args.exs)
    if not presets:
        if args.exs:
            import exs24
            if exs24.missing:
                # One line the app reads (sflibrary.js): the folders the
                # instruments' samples were in, most-used first
                where = sorted(exs24.missing, key=lambda k: (-exs24.missing[k], k))
                sys.exit("error: samples not in the folder: " + ", ".join(where[:3]))
        if gone.outside:
            # One line the app reads (sflibrary.js): the folders, most-used first
            where = sorted(gone.outside, key=lambda k: (-gone.outside[k], k))
            sys.exit("error: samples outside the folder: " + ", ".join(where[:3]))
        sys.exit("error: no instrument in it could be converted")
    REC_TABLE[:] = recs
    lowered = finish_levels(presets)
    report = []
    for what, n in sorted(gone.notes.items()):
        report.append(f"{n} {what}")
    if gone.opcodes:
        report.append("opcodes not converted (regions): " + ", ".join(
            f"{k} ({n})" for k, n in sorted(gone.opcodes.items())))
    summary = (" Left out: " + "; ".join(report) + ".") if report else ""
    print(f"{inp}: {nfiles} {'EXS24' if args.exs else 'SFZ'} files, {len(presets)} presets, "
          f"{sum(1 for w in wavs.values() if not isinstance(w, str))} sample files")
    if lowered:
        print(f"  {lowered} presets lowered so their loudest zone needs no boost")
    for line in report:
        print("  left out: " + line)
    for where, n in sorted(gone.outside.items()):
        print(f"  warning: {n} regions read samples from {where}, outside {inp}: "
              f"convert the folder that holds both")

    if args.tsar:
        for i, p in enumerate(presets):    # the archive's MIDI addresses, as one soundfont's
            bank, prog = divmod(i, 128)
            p.midi = (bank + (1 if bank >= 128 else 0), prog)
        import sf2tsar
        import tsar
        writer = tsar.TsarWriter(ref_bpm=sf2tsar.REF_BPM,
                                 tmp_dir=os.path.dirname(os.path.abspath(out)))
        parts = split_parts(name, presets, recs)
        if len(parts) > 1:
            print(f"  too large for one SoundFont: built in {len(parts)} parts")
        weights = [sum(r.frames for r in {z.sample for p in expand(ps) for z in p.zones})
                   for _, ps, _ in parts]
        total_w, done_w, made = max(1, sum(weights)), 0, 0
        for (part_name, ps, _prefix), wt in zip(parts, weights):
            span = (0.05 + 0.9 * done_w / total_w, 0.05 + 0.9 * (done_w + wt) / total_w)
            made += write_part_tsar(writer, out + '.part.sf2', part_name, ps, nfiles, summary,
                                    progress, span, bits=16 if args.bits16 else 8)
            done_w += wt
        if not made:
            sys.exit("error: no instrument in it could be converted")
        notes = source_notes(inp)
        writer.losses |= ((tsar.LOSS_8BIT if 'wide' in LOSSES and not args.bits16 else 0)
                          | (tsar.LOSS_LOSSY_SOURCE if 'lossy' in LOSSES else 0)
                          | (tsar.LOSS_CLIPPED if 'clipped' in LOSSES else 0)
                          | (tsar.LOSS_CHANNELS if 'channels' in LOSSES else 0))
        total = writer.write(out, source=args.source or os.path.basename(inp) or name,
                             notes=notes, name=name,
                             comment=("Left out: " + "; ".join(report + damaged_report()) + ".")
                             if report or DAMAGED else '',
                             software='sfz2sf2 3' + (' exs24' if args.exs else ''))
        print(f"  -> {out}: {made} programs, {len(writer.samples)} samples, "
              f"{total / 1048576:.2f} MiB")
        progress(1.0)
        if args.manifest:
            import json
            with open(args.manifest, 'w', encoding='utf-8') as fh:
                json.dump([{'name': name, 'file': out}], fh, ensure_ascii=False)
        return

    parts = split_parts(name, presets, recs)
    if len(parts) > 1:
        print(f"  too large for one SoundFont: written as {len(parts)}")
    base = out[:-len(ext)] if out.endswith(ext) else out
    weights = [sum(r.frames for r in {z.sample for p in ps for z in p.zones})
               for _, ps, _ in parts]
    total_w = max(1, sum(weights))
    made, done_w = [], 0
    for (part_name, ps, prefix), wt in zip(parts, weights):
        path = out if len(parts) == 1 else base + part_name[len(name):] + ext
        span = (0.05 + 0.9 * done_w / total_w, 0.05 + 0.9 * (done_w + wt) / total_w)
        written = write_part(path, part_name, ps, prefix, nfiles, summary,
                             progress, span)
        made.append({'name': part_name, 'file': written})
        done_w += wt
    progress(1.0)
    if args.manifest:
        import json
        with open(args.manifest, 'w', encoding='utf-8') as fh:
            json.dump(made, fh, ensure_ascii=False)


if __name__ == '__main__':
    main()
