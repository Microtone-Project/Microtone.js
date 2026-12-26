#!/usr/bin/env python3
"""exs24.py — Logic's EXS24 / Sampler instruments (.exs) read (Microtone.js).

The EXS24 boundary's READER: read_exs() turns an .exs file into its own
model — zones, groups, samples and the instrument's parameters, as the file
says them, each zone and group keeping its block's bytes — and SampleIndex
finds the samples again. What the parameters MEAN is said here too, in
Logic's own scales (measured: env_seconds, sustain_amp, cutoff_hz, …).
src/convert/exs2tsar.py compiles the instruments into a Taud Sound Archive.

An EXS24 instrument, like an SFZ one, is a definition file whose zones name
sample files kept elsewhere. Unlike SFZ it is binary, and it names each sample
by the ABSOLUTE path it had on its author's Mac; the samples are found again
by file name under the folder being converted (the folder the path names
counting for a tie).

  python3 exs24.py INSTRUMENT.exs      prints what it reads

The format is Apple's and undocumented. The layout read here is the one
ConvertWithMoss (Jürgen Moßgraber, LGPL-3) reads — a behaviour reference
only, nothing of its code is in this file; its EXS reader is kept in tsvm
reference_materials/exs24/ with a README citing each field — checked on the
instruments of three free libraries. The rules are written out in
TAUD_CONVERSION_NOTES.md ("EXS24 instruments").

Needs nothing beyond the standard library.
"""

import math
import os
import struct
import sys

# Block types (the low nibble of a block's fourth byte)
T_INSTRUMENT, T_ZONE, T_GROUP, T_SAMPLE, T_PARAMS = 0, 1, 2, 3, 4
HEADER = 84                     # every block: 20 bytes, its magic, a 64-byte name

# Parameter ids (the parameter block's; ConvertWithMoss's names, the ones past
# it read from Logic Pro's own files — tsvm reference_materials/exs24/
# logic-measurements/, item 416)
P_MASTER_VOLUME = 0x07          # dB
P_VOLUME_KEYSCALE = 0x08        # dB over 60 keys, reaching above and below key 60
P_COARSE_TUNE = 0x0E            # semitones: pitch only
P_FINE_TUNE = 0x0F              # cents
P_GLIDE = 0x14
P_FILTER1_TOGGLE = 0x2C
P_FILTER1_CUTOFF = 0x1E         # 0…1000: 20 Hz … 20 kHz, exponential (cutoff_hz)
P_FILTER1_RESO = 0x1D           # 0…1000
P_FILTER1_DRIVE = 0x4B          # 0…1000
P_FILTER1_MODEL = 0x185         # which filter: FILTER_POLES
P_TRANSPOSE = 0x2D              # semitones: pitch AND zones (the manual)
P_LFO1_FADE = 0x3C              # ms: > 0 fades in, < 0 fades out (10000 + v ms)
P_LFO1_RATE = 0x3D              # 35…127, lfo_rate_hz
P_LFO1_WAVE = 0x3E              # LFO_WAVES
P_LFO1_UNIPOLAR = 0x14F
P_LFO2_RATE = 0x3F              # the same scale as LFO 1's
P_LFO2_WAVE = 0x40
P_ENV1_HOLD = 0x38              # (0x58 is ENV2's)
P_ENV1_SUSTAIN = 0x51           # 0…127, sustain_amp
P_ENV1_ATK_HI_VEL = 0x52        # envelope times: 0…127 (env_seconds); Logic 12 writes the
P_ENV1_ATK_LO_VEL = 0x53        # attack to both (older files differ by a hair)
P_ENV1_DECAY = 0x54
P_ENV1_RELEASE = 0x55
P_ENV1_VOLUME_HIGH = 0x59       # dB at the top velocity
P_ENV1_VEL_SENS = 0x5A          # Level via Vel: −2 × depth in dB, default −60 (30 dB)
P_VELOCITY_OFFSET = 0x5F        # added to the velocity before Level via Vel's law
P_XFADE_AMOUNT = 0x61
P_RANDOM_PITCH = 0x62
P_RANDOM_SAMPLE_SEL = 0xA3
P_AMP_VEL_CURVE = 0x183         # −20…20, default −10 (vel_curve_u)
P_ENV1_DELAY = 0x16D
P_ENV2_ATK_HI_VEL = 0x4D        # ENV2, the filter's: the same scales
P_ENV2_ATK_LO_VEL = 0x4C
P_ENV2_DECAY = 0x4E
P_ENV2_SUSTAIN = 0x4F           # 0…127: (v ÷ 127)² of the travel (0 default)
P_ENV2_RELEASE = 0x50           # the next id after the sustain: not measured
P_ENV2_HOLD = 0x58
P_ENV2_DELAY = 0x16C

# The modulation matrix: eleven rows of (destination, source, via, amount at
# the via's least, at its most); a row is off while its bypass is set.
MOD_ROWS = [(0xAD + 6 * i, 0xF4 + i) for i in range(10)] + [(0x19B, 0x1A2)]
SRC_VELOCITY, SRC_KEY, SRC_LFO1, SRC_LFO2, SRC_ENV2 = -3, -4, -12, -11, -14
DEST_ATTACK = 24                # Env 1 Attack (Amp): milliseconds, see attack_ms
DEST_SAMPLE_SELECT = 2
# Env 1's times (Amp) that a velocity row can move, by destination number: SFZ's name for each
ENV1_TIME_DESTS = {33: 'delay', 24: 'attack', 50: 'hold', 25: 'decay', 26: 'release'}
# the destination menu, read off the screen in Logic Pro 12.4's Sampler (the numbers are the file's)
DEST_NAMES = {
    1: 'filter 1 cutoff', 2: 'sample select', 4: 'sample start later', 5: 'glide time', 6: 'pitch',
    7: 'filter 1 drive', 8: 'filter 1 cutoff', 9: 'filter 1 resonance', 10: 'volume', 11: 'pan',
    12: 'relative volume', 13: 'relative volume', 15: 'LFO 1 fade', 16: 'LFO 1 rate',
    17: 'LFO 2 rate', 18: 'LFO 3 rate', 20: 'envelope 2 attack', 21: 'envelope 2 decay',
    22: 'envelope 2 release', 23: 'all envelope times', 24: 'envelope attack',
    25: 'envelope decay', 26: 'envelope release', 28: 'hold', 30: 'articulation ID',
    31: 'filter 1 cutoff', 32: 'envelope 2 delay', 33: 'envelope delay', 34: 'bit resolution',
    36: 'loop position', 37: 'loop start', 38: 'loop end', 40: 'sample start', 41: 'sample end',
    42: 'pitch', 43: 'LFO 2 fade', 44: 'LFO 3 fade', 45: 'LFO 1 phase', 46: 'LFO 2 phase',
    47: 'LFO 3 phase', 49: 'envelope 2 hold', 50: 'envelope hold', 51: 'envelope 3 delay',
    52: 'envelope 3 attack', 53: 'envelope 3 hold', 54: 'envelope 3 decay',
    55: 'envelope 3 release', 56: 'filter 2 cutoff', 57: 'filter 2 drive', 58: 'filter 2 cutoff',
    59: 'filter 2 resonance', 60: 'filter blend', 61: 'envelope 2 attack curve',
    62: 'filter 2 resonance', 63: 'envelope attack curve', 64: 'envelope 2 attack curve',
    65: 'envelope 3 attack curve', 66: 'envelope time', 67: 'envelope 2 time',
    68: 'envelope 3 time', 69: 'envelope 3 attack', 70: 'LFO 4 fade', 71: 'LFO 4 rate',
    72: 'LFO 4 phase', 73: 'LFO 4 rate', 74: 'envelope 4 delay', 75: 'envelope 4 attack',
    76: 'envelope 4 hold', 77: 'envelope 4 decay', 78: 'envelope 4 release',
    79: 'envelope 4 attack curve', 80: 'envelope 4 time'}

AUDIO_EXT = ('.wav', '.aif', '.aiff', '.aifc', '.flac', '.ogg', '.caf')


class ExsError(ValueError):
    pass


def s8(b):
    return b - 256 if b > 127 else b


def cstr(b):
    """A NUL-terminated name. Logic writes UTF-8 (older files Mac Roman,
    which only differs past ASCII)."""
    b = b.split(b'\0', 1)[0]
    try:
        return b.decode('utf-8')
    except UnicodeDecodeError:
        return b.decode('mac_roman')


class Zone:
    __slots__ = ('raw', 'name', 'pitch', 'oneshot', 'reverse', 'vel_on', 'key', 'fine', 'pan',
                 'volume', 'vol_scale', 'lokey', 'hikey', 'lovel', 'hivel', 'start', 'end',
                 'loop_start', 'loop_end', 'loop_xfade', 'loop_power', 'loop_tune', 'loop_on',
                 'loop_to_end', 'loop_dir', 'coarse', 'group', 'sample')


class Group:
    __slots__ = ('raw', 'name', 'volume', 'pan', 'mute', 'exclusive', 'minvel', 'maxvel',
                 'random_offset', 'release', 'release_decay', 'vel_xfade', 'env1',
                 'enable_by', 'enable_note', 'rr_pos', 'cc', 'cc_lo', 'cc_hi',
                 'start_note', 'end_note', 'articulation', 'xfade_curve', 'xfade_off',
                 'release_time')


class Sample:
    __slots__ = ('name', 'frames', 'rate', 'bits', 'channels', 'folder', 'file')


class Exs:
    __slots__ = ('name', 'zones', 'groups', 'samples', 'params', 'own_blocks')


def blocks(data):
    """(type, name, content, '<' or '>', the whole block) for every block of
    an .exs file."""
    p, n = 0, len(data)
    while p < n:
        if p + HEADER > n:
            raise ExsError('truncated block header')
        e = '>' if data[p] == 0 else '<'
        if data[p + 1] != 1 and data[p + 2] != 0:
            raise ExsError(f'unknown block version {data[p + 1]}.{data[p + 2]}')
        tf = data[p + 3]
        size = struct.unpack_from(e + 'I', data, p + 4)[0]
        if tf & 0x80:
            # the big-endian variant that flags its type with $80 also sets
            # bit 15 of the size; its blocks are never that long
            size &= 0x7FFF
        magic = data[p + 16:p + 20]
        if magic not in ((b'SOBT', b'SOBJ') if e == '>' else (b'TBOS', b'JBOS')):
            raise ExsError(f'not an EXS block ({magic!r})')
        if p + HEADER + size > n:
            raise ExsError('truncated block')
        yield (tf & 0x0F, cstr(data[p + 20:p + 84]), data[p + HEADER:p + HEADER + size], e,
               data[p:p + HEADER + size])
        p += HEADER + size


def u32(c, off, e):
    return struct.unpack_from(e + 'I', c, off)[0] if off + 4 <= len(c) else 0


def i32(c, off, e):
    return struct.unpack_from(e + 'i', c, off)[0] if off + 4 <= len(c) else 0


def byte(c, off, default=0):
    return c[off] if off < len(c) else default


def read_zone(name, c, e):
    z = Zone()
    z.name = name
    opts = byte(c, 0)
    z.oneshot = bool(opts & 1)
    z.pitch = not (opts & 2)
    z.reverse = bool(opts & 4)
    z.vel_on = bool(opts & 8)
    z.key = byte(c, 1)
    z.fine = s8(byte(c, 2))                  # cents
    z.pan = s8(byte(c, 3))                   # −100…100 a full side
    z.volume = s8(byte(c, 4))                # dB
    z.vol_scale = byte(c, 5)
    z.lokey, z.hikey = byte(c, 6), byte(c, 7, 127)
    z.lovel, z.hivel = byte(c, 9), byte(c, 10, 127)
    z.start, z.end = u32(c, 12, e), u32(c, 16, e)     # end: exclusive
    z.loop_start, z.loop_end = u32(c, 20, e), u32(c, 24, e)
    z.loop_xfade = u32(c, 28, e)             # milliseconds
    z.loop_tune = s8(byte(c, 32))
    lo = byte(c, 33)
    z.loop_on, z.loop_to_end = bool(lo & 1), bool(lo & 4)
    z.loop_power = bool(lo & 2)              # the crossfade's curve: equal power, else linear
    z.loop_dir = byte(c, 34)                 # 0 forward, 1 backward, 2 alternate
    z.coarse = s8(byte(c, 80))               # semitones
    z.group = i32(c, 88, e)
    z.sample = i32(c, 92, e) if len(c) >= 96 else -1
    return z


def read_group(name, c, e):
    g = Group()
    g.name = name
    g.volume, g.pan = s8(byte(c, 0)), s8(byte(c, 1))
    opts = byte(c, 3)
    g.mute = bool(opts & 16)
    g.release_decay = bool(opts & 64)
    g.exclusive = byte(c, 4)
    g.minvel, g.maxvel = byte(c, 5), byte(c, 6, 127)
    g.random_offset = byte(c, 7)
    g.vel_xfade = byte(c, 32, 128) - 128     # in velocity steps
    g.xfade_curve = byte(c, 33)              # 0 linear dB, 1 linear gain, 2 equal power
    g.xfade_off = bool(byte(c, 3) & 128)     # the curve menu's "Off"
    g.release_time = struct.unpack_from(e + 'H', c, 16)[0] if len(c) >= 18 else 0   # ms
    g.env1 = tuple(i32(c, 56 + 4 * k, e) for k in range(4))   # A, D, S, R offsets
    g.release = byte(c, 73) > 0
    g.enable_note = byte(c, 75)
    if len(c) >= 92:
        g.rr_pos = i32(c, 80, e)
        g.enable_by = byte(c, 84)            # 1 note, 2 round robin, 3 controller,
        g.cc, g.cc_lo, g.cc_hi = byte(c, 85), byte(c, 86), byte(c, 87)   # 4 bend,
        g.start_note, g.end_note = byte(c, 88), byte(c, 89)              # 5 channel,
        g.articulation = byte(c, 91)                                     # 6 artic., 7 tempo
    else:
        g.rr_pos, g.enable_by, g.cc, g.cc_lo, g.cc_hi = -1, 0, 0, 0, 127
        g.start_note, g.end_note, g.articulation = 0, 127, 0
    return g


def read_sample(name, c, e):
    s = Sample()
    s.name = name
    s.frames, s.rate = u32(c, 4, e), u32(c, 8, e)
    s.bits, s.channels = u32(c, 12, e), u32(c, 16, e)
    s.folder = cstr(c[80:336]) if len(c) > 80 else ''
    # the block's own name is cut to 31 characters the Mac way ('…#7DC52D');
    # the full file name follows the folder in all but the oldest files
    full = cstr(c[336:592]) if len(c) > 336 else ''
    s.file = full or name
    return s


def read_params(c, e):
    """{id: value}: a byte table of ids with their signed 16-bit values,
    then (newer files) a list of (16-bit id, 16-bit value) pairs."""
    params = {}
    if len(c) < 4:
        return params
    n = u32(c, 0, e)
    if 4 + 3 * n > len(c):
        raise ExsError('truncated parameter block')
    for i in range(n):
        pid = c[4 + i]
        if pid:
            params[pid] = struct.unpack_from(e + 'h', c, 4 + n + 2 * i)[0]
    p = 4 + 3 * n
    if p + 4 <= len(c):
        m = u32(c, p, e)
        if 0 < m and p + 4 + 4 * m <= len(c):
            for i in range(m):
                pid, v = struct.unpack_from(e + 'Hh', c, p + 4 + 4 * i)
                if pid:
                    params[pid] = v
    return params


def read_exs(data):
    """An .exs file's bytes -> Exs. Groups and samples are numbered by the
    order of their blocks: that is what a zone's indexes count."""
    x = Exs()
    x.name, x.zones, x.groups, x.samples, x.params = '', [], [], [], {}
    x.own_blocks = []                  # every block not a zone's, group's or sample's, whole
    seen = False
    for typ, name, c, e, raw in blocks(data):
        if typ not in (T_ZONE, T_GROUP, T_SAMPLE):
            x.own_blocks.append(raw)
        if typ == T_INSTRUMENT:
            x.name, seen = name, True
        elif typ == T_ZONE:
            x.zones.append(read_zone(name, c, e))
            x.zones[-1].raw = raw
        elif typ == T_GROUP:
            x.groups.append(read_group(name, c, e))
            x.groups[-1].raw = raw
        elif typ == T_SAMPLE:
            x.samples.append(read_sample(name, c, e))
        elif typ == T_PARAMS:
            x.params = read_params(c, e)
        # 5 tagged float records, 7/8 empty, 10/11 Sampler's property lists:
        # nothing of the sound
    if not seen:
        raise ExsError('no instrument block')
    if x.zones and x.samples and all(z.sample < 0 for z in x.zones):
        # no zone names its sample: the oldest files play them in order
        for i, z in enumerate(x.zones):
            z.sample = i
    return x


# ------------------------------------------------------------------ samples

class SampleIndex:
    """Every audio file under a folder, by name without regard to case."""

    def __init__(self, root):
        self.by_name, self.by_stem = {}, {}
        for d, dirs, fs in os.walk(root):
            dirs[:] = sorted(n for n in dirs if n[0] != '.')  # not .git, nor macOS's ._ files
            for f in sorted(fs):
                stem, ext = os.path.splitext(f)
                if ext.lower() not in AUDIO_EXT or f[0] == '.':
                    continue
                path = os.path.join(d, f)
                self.by_name.setdefault(f.lower(), []).append(path)
                self.by_stem.setdefault(stem.lower(), []).append(path)

    def find(self, s):
        """The file sample `s` names: by its file name (or, failing that, its
        name with another audio extension); of several, the one whose folders
        end most like the folder the instrument recorded. None if absent."""
        cands = self.by_name.get(s.file.lower())
        if not cands:
            cands = self.by_stem.get(os.path.splitext(s.file)[0].lower())
        if not cands:
            return None
        want = [p.lower() for p in s.folder.replace('\\', '/').split('/') if p]

        def score(path):
            have = [p.lower() for p in os.path.dirname(path).replace(os.sep, '/').split('/') if p]
            k = 0
            while k < min(len(want), len(have)) and want[-1 - k] == have[-1 - k]:
                k += 1
            return k
        return max(cands, key=score)            # max keeps the first of equals


def env_seconds(v):
    """An envelope time parameter (0…127) in seconds: 10 s × (v/127)⁴, as
    ConvertWithMoss reads it (the only published reading)."""
    v = max(0, min(127, v)) / 127.0
    return 10.0 * v ** 4


# ---------------------------------------------------- Logic's own scales
# Measured on Logic Pro 12.4's Sampler (item 416: the bounces and the saved
# instruments are out of tree, tsvm reference_materials/exs24/
# logic-measurements/; TAUD_CONVERSION_NOTES.md §7.10 gives the evidence).

KNOB_OCTAVES = math.log2(1000.0)    # a cutoff knob's whole travel, 20 Hz … 20 kHz
KNOB_CENTS = 1200.0 * KNOB_OCTAVES  # … and a modulation of 100 % moves it by all of it

# Filter models (P_FILTER1_MODEL) → the number of identical one-pole sections
# the Low-pass types are made of (LP 6, 12, 18, 24 dB, each in its flavours);
# the others (band-pass, high-pass, band-reject, peak) are not low-passes.
FILTER_POLES = {1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 3, 9: 3, 10: 4, 11: 4, 12: 4}
FILTER_DEFAULT_MODEL = 10           # LP 24 dB Lush


def cutoff_hz(raw):
    """The filter knob (0…1000) as the corner of each one-pole section:
    exponential, 20 Hz at 0 and 20 kHz at 1000."""
    return 20.0 * 1000.0 ** (max(0, min(1000, raw)) / 1000.0)


def minus3db_factor(poles):
    """Where a cascade of `poles` equal one-pole sections is 3 dB down, as a
    fraction of the sections' own corner: 1, 0.644, 0.510, 0.435."""
    return math.sqrt(2.0 ** (1.0 / poles) - 1.0)


def resonance_db(raw):
    """The knob (0…1000) as the height of the resonant peak above the
    passband, in decibels. The filter is a ladder: feedback k = 0.006 × raw
    around the four sections (self-oscillation at 4, held near 3.93), so the
    peak, at the corner, stands (1 + k) ÷ (4 − k) above the passband."""
    k = min(0.006 * max(0, raw), 3.93)
    return max(0.0, min(40.0, 20.0 * math.log10((1.0 + k) / (4.0 - k))))


def vel_curve_u(curve, x):
    """The Amp Velocity Curve (−20…20, 0 straight) applied to x = velocity ÷ 127:
    below 0 a logarithmic curve ln(1 + a·x) ÷ ln(1 + a) with a = (1 + |c| ÷ 10)² − 1
    (fitted: within 0.007 at −10, 0.018 at −20), above 0 its inverse."""
    if curve == 0:
        return x
    a = (1.0 + abs(curve) / 10.0) ** 2 - 1.0
    if curve < 0:
        return math.log1p(a * x) / math.log1p(a)
    return ((1.0 + a) ** x - 1.0) / a


def level_via_vel_gain(depth_db, curve, v):
    """Level via Vel's gain at velocity v: linear in decibels along the curved
    velocity, 0 dB at 127 and −depth at the least."""
    return 10.0 ** (-depth_db * (1.0 - vel_curve_u(curve, v / 127.0)) / 20.0)


def sustain_amp(raw):
    """ENV1's sustain (0…127) as a fraction of full amplitude. Measured at ten
    points, to the whole decibel: 40·log10(v ÷ 127) rounded DOWN (the level
    steps a decibel at a time), 0 dB at the top — 127 → 0, 90 → −7, 63 → −13,
    40 → −21 dB, and no deeper than −40 dB (a sustain of 0 is the only one that
    goes on falling). The screen's percentage is (v ÷ 127)², the same number in
    amplitude."""
    raw = max(0, min(127, raw))
    if raw >= 127:
        return 1.0
    if raw == 0:
        return 0.0
    # below −40 dB the stage holds at −40 (v = 7, 0.3 %, measured at −40.0)
    return 10.0 ** (max(-40.0, math.floor(40.0 * math.log10(raw / 127.0) - 0.03)) / 20.0)


# Envelope 2's decay reaches its sustain in 1.095 × the time the scale says (the
# pitch fell 1200, 600 and −300 ¢ in 1.070 s for the 0.977 s of raw 71, and the
# filter reached 50 % and 25 % in 1.08 s); its attack and release take the time itself
ENV2_DECAY_STRETCH = 1.095


def env2_sustain(raw):
    """ENV2's sustain as a fraction of the cutoff's travel: the screen's
    percentage, (v ÷ 127)²."""
    return (max(0, min(127, raw)) / 127.0) ** 2


# a pitch amount (the matrix's `lo`, −1000…1000) in cents, as the screen shows it
# and the engine applies it (measured at thirty stored values, within a cent):
# 1200·x ÷ (12 − 11·x) with x = |lo| ÷ 1000, a hyperbola through 0 and 1200, which
# lands on a whole number of semitones when it falls within 2.1 % of one
PITCH_SNAP = 0.021


def pitch_amount_cents(lo):
    """The cents a matrix amount `lo` on the pitch stands for (odd: a negative
    amount is the positive's mirror)."""
    x = min(1.0, abs(lo) / 1000.0)
    c = 1200.0 * x / (12.0 - 11.0 * x)
    semis = round(c / 100.0)
    if semis and abs(c - 100.0 * semis) <= PITCH_SNAP * 100.0 * semis:
        c = 100.0 * semis
    return math.copysign(c, lo)


def attack_ms(lo):
    """A matrix amount (−1000…1000) on Env 1 Attack, in seconds added at
    velocity 127 (and in proportion to the velocity): 10 s × (|lo| ÷ 1000)⁴,
    signed — the envelope times' own law."""
    return math.copysign(10.0 * (abs(lo) / 1000.0) ** 4, lo)


# Env 1's release (and a release-trigger group's decay) is the time the level
# takes to fall 20 dB; the fall goes on, in decibels, for 60.
RELEASE_FALL_DB = 20.0


# an LFO's rate parameter → hertz, read off the screen at seventeen points (log-linear between)
LFO_RATE_POINTS = ((35, 0.12), (43, 0.2), (50, 0.3), (59, 0.51), (64, 0.68), (71, 0.989), (78, 1.53),
                   (83, 1.999), (90, 3.0), (95, 4.0), (99, 5.15), (104, 6.8), (110, 9.7),
                   (117, 14.5), (122, 20.0), (125, 27.5), (127, 35.01))
LFO_WAVES = {0: 'triangle', 1: 'saw', 3: 'square', 5: 'random', 6: 'smooth random', 7: 'sine'}


def lfo_rate_hz(raw):
    pts = LFO_RATE_POINTS
    i = 1
    while i < len(pts) - 1 and raw > pts[i][0]:
        i += 1
    (r0, f0), (r1, f1) = pts[i - 1], pts[i]
    return f0 * (f1 / f0) ** ((raw - r0) / (r1 - r0))


def main():
    import argparse
    ap = argparse.ArgumentParser(description="An EXS24 instrument as exs24.py reads it.")
    ap.add_argument('file')
    ap.add_argument('--root', default=None, help="the folder to find its samples in")
    args = ap.parse_args()
    with open(args.file, 'rb') as fh:
        x = read_exs(fh.read())
    index = SampleIndex(args.root) if args.root else None
    print(f"{x.name}: {len(x.zones)} zones, {len(x.groups)} groups, {len(x.samples)} samples")
    for k in sorted(x.params):
        print(f"  param {k:#05x} = {x.params[k]}")
    for g in x.groups:
        print(f"  group {g.name!r}: " + ", ".join(f"{k} {getattr(g, k)}" for k in Group.__slots__[2:]))
    for z in x.zones:
        s = x.samples[z.sample] if 0 <= z.sample < len(x.samples) else None
        found = index.find(s) if (index and s) else None
        print(f"  zone {z.name!r}: " + ", ".join(f"{k} {getattr(z, k)}" for k in Zone.__slots__[2:])
              + (f" -> {found or s.file}" if s else ""))


if __name__ == '__main__':
    main()
