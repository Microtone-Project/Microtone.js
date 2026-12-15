#!/usr/bin/env python3
"""exs24.py — Logic's EXS24 / Sampler instruments (.exs) read as SFZ regions.

An EXS24 instrument, like an SFZ one, is a definition file whose zones name
sample files kept elsewhere. Unlike SFZ it is binary, and it names each sample
by the ABSOLUTE path it had on its author's Mac; the samples are found again
by file name under the folder being converted (the folder the path names
counting for a tie). sfz2sf2.py --exs reads a folder of them through this
module: every zone becomes an SFZ region (opcodes in sfz2sf2's own words),
so the conversion rules — levels, envelopes, round robins, release
triggers, the archive — are sfz2sf2's, written once.

  python3 exs24.py INSTRUMENT.exs [--root FOLDER]      prints it as SFZ text

The format is Apple's and undocumented. The layout read here is the one
ConvertWithMoss (Jürgen Moßgraber, LGPL-3) reads — a behaviour reference
only, nothing of its code is in this file; its EXS reader is kept in tsvm
reference_materials/exs24/ with a README citing each field — checked on the
instruments of three free libraries. Where it gives a value scale this
module says so; where nobody publishes one (the filter's cutoff, the LFOs)
the parameter is left out and named in the report. The rules are written
out in TAUD_CONVERSION_NOTES.md ("EXS24 instruments").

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
    __slots__ = ('name', 'pitch', 'oneshot', 'reverse', 'vel_on', 'key', 'fine', 'pan',
                 'volume', 'vol_scale', 'lokey', 'hikey', 'lovel', 'hivel', 'start', 'end',
                 'loop_start', 'loop_end', 'loop_xfade', 'loop_power', 'loop_tune', 'loop_on',
                 'loop_to_end', 'loop_dir', 'coarse', 'group', 'sample')


class Group:
    __slots__ = ('name', 'volume', 'pan', 'mute', 'exclusive', 'minvel', 'maxvel',
                 'random_offset', 'release', 'release_decay', 'vel_xfade', 'env1',
                 'enable_by', 'enable_note', 'rr_pos', 'cc', 'cc_lo', 'cc_hi',
                 'start_note', 'end_note', 'articulation', 'xfade_curve', 'xfade_off',
                 'release_time')


class Sample:
    __slots__ = ('name', 'frames', 'rate', 'bits', 'channels', 'folder', 'file')


class Exs:
    __slots__ = ('name', 'zones', 'groups', 'samples', 'params')


def blocks(data):
    """(type, name, content, '<' or '>') for every block of an .exs file."""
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
        yield tf & 0x0F, cstr(data[p + 20:p + 84]), data[p + HEADER:p + HEADER + size], e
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
    seen = False
    for typ, name, c, e in blocks(data):
        if typ == T_INSTRUMENT:
            x.name, seen = name, True
        elif typ == T_ZONE:
            x.zones.append(read_zone(name, c, e))
        elif typ == T_GROUP:
            x.groups.append(read_group(name, c, e))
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
            dirs.sort()
            for f in sorted(fs):
                stem, ext = os.path.splitext(f)
                if ext.lower() not in AUDIO_EXT:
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

SFZ_DB = 160.0 / math.log(10)       # sfz2sf2's decay / release: 8 nepers (ARIA's)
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


# the points an instrument's velocity gain is handed to sfz2sf2 at (amp_velcurve_N)
VELCURVE_POINTS = (1, 2, 4, 8, 12, 16, 24, 32, 40, 48, 56, 64, 72, 80, 96, 112, 127)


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


def release_sfz(seconds):
    """An envelope's release time as SFZ's: Logic's is the time to fall 20 dB
    (the fall goes on, in decibels, for 60), SFZ's the time to fall SFZ_DB."""
    return seconds * SFZ_DB / 20.0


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


def fmt(v):
    s = f"{v:.6f}".rstrip('0').rstrip('.')
    return s if s not in ('', '-0') else '0'


def regions(x, index, note):
    """Exs -> [(opcodes, group key, note_offset)]: every zone as an SFZ
    region in sfz2sf2's terms. `index` finds a sample (SampleIndex); `note`
    is told what is left out. A zone whose sample is not found keeps the
    sample's file name, so sfz2sf2 reports it missing; the folders such
    samples were recorded in are counted in `missing`."""
    P = x.params
    out = []

    # instrument-wide
    master_db = P.get(P_MASTER_VOLUME, 0) + P.get(P_ENV1_VOLUME_HIGH, 0)
    transpose = P.get(P_TRANSPOSE, 0)
    coarse_all, fine_all = P.get(P_COARSE_TUNE, 0), P.get(P_FINE_TUNE, 0)
    sens = P.get(P_ENV1_VEL_SENS, -60)        # dB from the top velocity to the bottom
    env = {
        'delay': P.get(P_ENV1_DELAY, 0), 'attack_hi': P.get(P_ENV1_ATK_HI_VEL, 0),
        'attack_lo': P.get(P_ENV1_ATK_LO_VEL, 0), 'hold': P.get(P_ENV1_HOLD, 0),
        'decay': P.get(P_ENV1_DECAY, 0), 'sustain': P.get(P_ENV1_SUSTAIN, 127),
        'release': P.get(P_ENV1_RELEASE, 0),
    }
    # the filter: an older file carries no switch for it, so a closed one counts as on
    filt = None
    cut, reso = P.get(P_FILTER1_CUTOFF, 1000), P.get(P_FILTER1_RESO, 0)
    if P.get(P_FILTER1_TOGGLE, 1) > 0 and (cut < 1000 or reso > 0):
        poles = FILTER_POLES.get(P.get(P_FILTER1_MODEL, FILTER_DEFAULT_MODEL))
        if poles is None:
            note('high-pass, band-pass, band-reject and peak filters')
        else:
            filt = {'poles': poles, 'cut': cut, 'reso': reso,
                    'key': 0.0, 'vel': 0.0, 'env2': 0.0, 'lfo': {}}
        if P.get(P_FILTER1_DRIVE, 0):
            note('filter drive')
    if P.get(P_GLIDE, 0):
        note('instruments with glide')
    if P.get(P_RANDOM_PITCH, 0):
        note('instruments with a random pitch')
    if P.get(P_VELOCITY_OFFSET, 0):
        note('velocity offsets beyond the level (a filter or an attack that follows velocity does not)')
    if P.get(P_RANDOM_SAMPLE_SEL, 0):
        note('instruments with random sample selection')

    # the modulation matrix: each row that rests at a depth
    lfo_use = {'pitch': {}, 'volume': {}, 'cutoff': {}}     # per target: LFO source → depth
    env1_vel = {}                                          # Env 1's times: seconds added at velocity 127
    pitch_env = pitch_vel = pitch_key = 0.0                # cents: ENV2 at its peak, at velocity 127, key ÷ 127
    vol_vel = 0.0                                          # gain added at velocity 127
    for dest_id, bypass_id in MOD_ROWS:
        dest, src, via = P.get(dest_id, 0), P.get(dest_id + 1, -1), P.get(dest_id + 2, -1)
        lo, hi = P.get(dest_id + 3, 0), P.get(dest_id + 4, 0)
        if dest == 0 or src == -1 or P.get(bypass_id, 0) or dest == DEST_SAMPLE_SELECT:
            continue
        # the depth is `lo` until the via source moves it towards `hi`: a
        # controller (the wheel …) rests at 0, velocity and key do not
        if lo == 0 and (hi == 0 or via not in (SRC_VELOCITY, SRC_KEY)):
            continue
        depth = lo / 1000.0                    # of the destination's whole range
        if via in (SRC_VELOCITY, SRC_KEY):
            pass
        elif dest in ENV1_TIME_DESTS and src == SRC_VELOCITY:
            # every envelope time's amount reads the same off the screen (+500 is 625 ms),
            # so the attack's law (measured) stands for the rest
            k = ENV1_TIME_DESTS[dest]
            env1_vel[k] = env1_vel.get(k, 0.0) + attack_ms(lo)
            continue
        elif dest == 8 and filt is None:
            continue                           # no filter engaged: nothing to move
        elif dest == 8 and src in (SRC_KEY, SRC_VELOCITY, SRC_ENV2):
            filt[{SRC_KEY: 'key', SRC_VELOCITY: 'vel', SRC_ENV2: 'env2'}[src]] += depth
            continue
        elif dest == 8 and src in (SRC_LFO1, SRC_LFO2):
            filt['lfo'][src] = filt['lfo'].get(src, 0.0) + depth
            continue
        elif dest == 6 and src == SRC_ENV2:
            pitch_env += pitch_amount_cents(lo)
            continue
        elif dest == 6 and src == SRC_VELOCITY:
            pitch_vel += pitch_amount_cents(lo)
            continue
        elif dest == 6 and src == SRC_KEY:
            pitch_key += pitch_amount_cents(lo)
            continue
        elif dest == 10 and src == SRC_VELOCITY:
            vol_vel += depth                   # the gain is 1 + depth × velocity ÷ 127
            continue
        elif dest in (6, 10) and src in (SRC_LFO1, SRC_LFO2):
            use = lfo_use['pitch' if dest == 6 else 'volume']
            use[src] = use.get(src, 0.0) + depth
            continue
        note('modulation-matrix routings to ' + DEST_NAMES.get(dest, 'other destinations'))

    def env2_shape():
        """Envelope 2's times and sustain as SFZ's (the filter's and the pitch's share them)."""
        out = {}
        sus2 = env2_sustain(P.get(P_ENV2_SUSTAIN, 0))
        for k, pid in (('delay', P_ENV2_DELAY), ('attack', P_ENV2_ATK_LO_VEL),
                       ('hold', P_ENV2_HOLD), ('release', P_ENV2_RELEASE)):
            if P.get(pid, 0):
                out[k] = fmt(env_seconds(P[pid]))
        if P.get(P_ENV2_DECAY, 0) and sus2 < 1.0:
            # linear to the sustain in the time: SoundFont's time is the whole 100 %
            out['decay'] = fmt(ENV2_DECAY_STRETCH * env_seconds(P[P_ENV2_DECAY]) / (1.0 - sus2))
        out['sustain'] = fmt(100.0 * sus2)
        return out

    if filt is not None:
        lfo_use['cutoff'] = filt['lfo']
    # an LFO's own settings; one LFO to a target (SoundFont has two LFOs, shared:
    # the pitch's, and one for the volume and the cutoff together)
    def lfo_of(target):
        use = {k: v for k, v in lfo_use[target].items() if v}
        if not use:
            return None
        if len(use) > 1:
            note('two LFOs on one destination (the deeper one is kept)')
        src = max(use, key=lambda k: abs(use[k]))
        wave_id, rate_id = (P_LFO1_WAVE, P_LFO1_RATE) if src == SRC_LFO1 else (P_LFO2_WAVE, P_LFO2_RATE)
        if LFO_WAVES.get(P.get(wave_id, 0)) not in ('sine', 'triangle'):
            note('LFO waveforms other than sine and triangle (played as a triangle)')
        if src == SRC_LFO1:
            if P.get(P_LFO1_UNIPOLAR, 0):
                note('unipolar LFOs (played bipolar)')
            fade = P.get(P_LFO1_FADE, 0)
            if fade < 0:
                note('LFO fade-outs')
        else:
            fade = 0
        # the fade-in's depth grows as (t ÷ time)²: half depth at 0.7 of the time,
        # which SoundFont's delay (full depth after it) stands for
        return use[src], lfo_rate_hz(P.get(rate_id, 98)), (0.7 * fade / 1000.0 if fade > 0 else 0.0)

    lfo = {}
    got = lfo_of('pitch')
    if got:
        depth, rate, delay = got
        lfo['pitchlfo_depth'], lfo['pitchlfo_freq'] = fmt(1200.0 * depth), fmt(rate)
        if delay:
            lfo['pitchlfo_delay'] = fmt(delay)
    got = lfo_of('volume')
    if got:
        depth, rate, delay = got
        # the gain swings 1 ± depth: that as the decibels either side of unity
        a = max(-0.99, min(0.99, abs(depth)))
        lfo['amplfo_depth'] = fmt(10.0 * math.log10((1.0 + a) / (1.0 - a)))
        lfo['amplfo_freq'] = fmt(rate)
        if delay:
            lfo['amplfo_delay'] = fmt(delay)
    cut_lfo = lfo_of('cutoff') if filt is not None else None

    # the amplifier's velocity law: Level via Vel (−2 × its decibels) along the curve
    vel_db = max(0.0, min(48.0, -sens / 2.0))
    vel_curve = P.get(P_AMP_VEL_CURVE, -10)

    rr = sorted({g.rr_pos for g in x.groups if g.enable_by == 2})
    for zi, z in enumerate(x.zones):
        if z.sample < 0 or z.sample >= len(x.samples):
            continue                   # an empty zone: plays nothing in Logic
        g = x.groups[z.group] if 0 <= z.group < len(x.groups) else None
        if g is not None and g.mute:
            continue
        s = x.samples[z.sample]
        op = {}
        path = index.find(s)
        if path is None:
            op['sample'] = s.file
            where = s.folder.replace('\\', '/').rstrip('/').rsplit('/', 1)[-1] or s.file
            missing[where] = missing.get(where, 0) + 1
        else:
            op['sample'] = path

        lokey, hikey = z.lokey, z.hikey
        lovel, hivel = (z.lovel, z.hivel) if z.vel_on else (0, 127)
        volume, pan = z.volume + master_db, z.pan
        env1_off = (0, 0, 0, 0)
        rel_decay = 0.0
        if g is not None:
            volume += g.volume
            pan += g.pan
            if g.exclusive:
                op['group'] = op['off_by'] = str(g.exclusive)
            if g.release:
                op['trigger'] = 'release'
                if g.release_decay and g.release_time:
                    rel_decay = g.release_time / 1000.0
            # a group's ranges limit its zones' (0 = no limit)
            if hivel < g.minvel or lovel > g.maxvel or hikey < g.start_note or lokey > g.end_note:
                continue
            if g.minvel:
                lovel = max(lovel, g.minvel)
            if g.maxvel:
                hivel = min(hivel, g.maxvel)
            if g.start_note:
                lokey = max(lokey, g.start_note)
            if g.end_note:
                hikey = min(hikey, g.end_note)
            if g.vel_xfade > 0 and (g.minvel or g.maxvel != 127):
                note('group velocity crossfades')
            if g.random_offset:
                note('groups with a random sample offset')
            env1_off = g.env1
            if g.enable_by == 1:
                op['sw_last'] = str(g.enable_note)
                op['sw_label'] = g.name
            elif g.enable_by == 2 and len(rr) > 1:
                op['seq_length'] = str(len(rr))
                op['seq_position'] = str(rr.index(g.rr_pos) + 1)
            elif g.enable_by == 3:
                op[f'locc{g.cc}'], op[f'hicc{g.cc}'] = str(g.cc_lo), str(g.cc_hi)
            elif g.enable_by in (4, 5, 6, 7):
                note({4: 'groups selected by pitch bend', 5: 'groups selected by MIDI channel',
                      6: 'groups selected by articulation', 7: 'groups selected by tempo'}
                     [g.enable_by])
                continue
        if lokey > hikey or lovel > hivel:
            continue
        op['lokey'], op['hikey'] = str(lokey), str(hikey)
        op['lovel'], op['hivel'] = str(max(1, lovel)), str(hivel)
        # the group's velocity crossfade: each zone's range grows by its width
        # at either end, the neighbour fading in over it (gain: 1 − d ÷ width,
        # equal power: its square root; the linear-dB curve, −48 dB × d ÷ width,
        # is played as a linear fade a quarter as wide)
        if g is not None and g.vel_xfade > 0 and not g.xfade_off and (lovel > 1 or hivel < 127):
            width, curve = g.vel_xfade, ('power' if g.xfade_curve == 2 else 'gain')
            if g.xfade_curve == 0:
                note('velocity crossfades of the linear-decibel curve (played as a short linear one)')
                width = max(1, round(width / 4))
            # the ramps keep their whole width where it runs past the ends (a
            # negative or over-127 point is arithmetic only, in sfz2sf2's fade)
            if lovel > 1:
                op['lovel'] = str(max(1, lovel - width))
                op['xfin_lovel'], op['xfin_hivel'] = str(lovel - width), str(lovel)
            if hivel < 127:
                op['hivel'] = str(min(127, hivel + width))
                op['xfout_lovel'], op['xfout_hivel'] = str(hivel), str(hivel + width)
            op['xf_velcurve'] = curve
        op['pitch_keycenter'] = str(z.key)
        if not z.pitch:
            op['pitch_keytrack'] = '0'
        if z.coarse + coarse_all:
            op['transpose'] = str(z.coarse + coarse_all)
        if z.fine + fine_all:
            op['tune'] = str(z.fine + fine_all)
        if volume:
            op['volume'] = str(volume)
        if pan:
            op['pan'] = fmt(max(-100, min(100, pan)))         # −100 a full side, as SFZ's
        if z.vol_scale:
            note('zones with a volume key scale')

        # where it plays
        if z.start:
            op['offset'] = str(z.start)
        if z.end and (not s.frames or z.end < s.frames):
            op['end'] = str(z.end - 1)       # SFZ's end is the last frame played
        if z.reverse:
            op['direction'] = 'reverse'
        if z.loop_on:
            op['loop_mode'] = 'loop_sustain' if z.loop_to_end else 'loop_continuous'
            if z.loop_end > z.loop_start:
                op['loop_start'] = str(z.loop_start)
                op['loop_end'] = str(z.loop_end - 1)
            if z.loop_dir == 1:
                op['loop_type'] = 'backward'
            elif z.loop_dir == 2:
                op['loop_type'] = 'alternate'
            if z.loop_xfade:
                # milliseconds in the file; a loop played forward only (a backward
                # or alternating one is reported and played forward, uncrossfaded)
                if z.loop_dir == 0:
                    op['loop_crossfade'] = fmt(z.loop_xfade / 1000.0)
                    op['loop_crossfade_curve'] = 'power' if z.loop_power else 'gain'
                else:
                    note('loop crossfades of backward and alternating loops')
            if z.loop_tune:
                note('loops tuned apart from their zone')
        else:
            op['loop_mode'] = 'one_shot' if z.oneshot else 'no_loop'

        # the amplifier: the instrument's envelope, a group's offsets added
        def t(k, off=0):
            return env_seconds(env[k] + off)
        a_lo, a_hi = t('attack_lo', env1_off[0]), t('attack_hi', env1_off[0])
        if env['delay']:
            op['ampeg_delay'] = fmt(t('delay'))
        if a_lo:
            op['ampeg_attack'] = fmt(a_lo)
        # a time grows (or shrinks) in proportion to the velocity, never below 0
        if env1_vel.get('attack'):
            op['ampeg_vel2attack'] = fmt(max(-a_lo, env1_vel['attack']))
        if env1_vel.get('delay'):
            op['ampeg_vel2delay'] = fmt(max(-t('delay'), env1_vel['delay']))
        if env['hold']:
            op['ampeg_hold'] = fmt(t('hold'))
        if env1_vel.get('hold'):
            op['ampeg_vel2hold'] = fmt(max(-t('hold'), env1_vel['hold']))
        # sustain is a level, decay the time to reach it (a straight line in
        # decibels, so SFZ's time is the one for its own decibels' fall)
        sus = max(0, min(127, env['sustain'] + env1_off[2]))
        if sus != 127:
            level = sustain_amp(sus)
            op['ampeg_sustain'] = fmt(100.0 * level)
            if env['decay'] + env1_off[1] or env1_vel.get('decay'):
                # the fall to the sustain takes the decay's time (a straight line in
                # decibels); a sustain of 0 falls 20 dB in it, as the release does,
                # and one deeper than 20 dB is held to that rate (not measured)
                fall = 20.0 if level <= 0 else min(20.0, -20.0 * math.log10(level))
                if fall > 0:
                    if env['decay'] + env1_off[1]:
                        op['ampeg_decay'] = fmt(t('decay', env1_off[1]) * SFZ_DB / fall)
                    if env1_vel.get('decay'):
                        op['ampeg_vel2decay'] = fmt(max(-t('decay', env1_off[1]), env1_vel['decay'])
                                                    * SFZ_DB / fall)
        rel = t('release', env1_off[3])
        if rel:
            op['ampeg_release'] = fmt(release_sfz(rel))
        if env1_vel.get('release'):
            op['ampeg_vel2release'] = fmt(release_sfz(max(-rel, env1_vel['release'])))
        if rel_decay:
            # a release-trigger group that decays: 20 dB a "Time", whatever the key's length
            op['ampeg_decay'], op['ampeg_sustain'] = fmt(release_sfz(rel_decay)), '0'
        if vel_db > 0 or vol_vel:
            off = P.get(P_VELOCITY_OFFSET, 0)
            for n in VELCURVE_POINTS:
                g = level_via_vel_gain(vel_db, vel_curve, max(1, min(127, n + off))) if vel_db > 0 else 1.0
                # Velocity → Volume: the gain moves by amount × velocity ÷ 127 (measured: +50 %
                # is +3.5 dB at 127, +1.9 at 64; the rows' own law, as the LFO's)
                op[f'amp_velcurve_{n}'] = fmt(g * max(0.0, 1.0 + vol_vel * n / 127.0))
        else:
            op['amp_veltrack'] = '0'

        op.update(lfo)
        if P.get(P_VOLUME_KEYSCALE, 0):
            # the level follows the key: the parameter's decibels over 60 keys, from key 60
            op['amp_keytrack'] = fmt(P[P_VOLUME_KEYSCALE] / 60.0)
            op['amp_keycenter'] = '60'
        if pitch_key:
            # the shift is amount × key ÷ 127, from key 0: a track of that many cents more a
            # key, and the zone's own root's share of it as a tune
            per_key = pitch_key / 127.0
            op['pitch_keytrack'] = fmt(100.0 * (1.0 if z.pitch else 0.0) + per_key)
            op['tune'] = fmt(float(op.get('tune', 0)) + per_key * z.key)
        if pitch_vel:
            op['pitch_veltrack'] = fmt(pitch_vel)
        if pitch_env:
            op['pitcheg_depth'] = fmt(pitch_env)
            for k, v in env2_shape().items():
                op['pitcheg_' + k] = v
        if filt is not None:
            # the cutoff at the zone's middle key and the lowest velocity; key
            # tracking moves it 10 octaves × depth over 64 keys from key 60
            mid = (lokey + hikey) / 2.0
            pos = filt['cut'] + 1000.0 * filt['key'] * (mid - 60.0) / 64.0
            op['fil_type'] = 'lpf_2p'
            op['cutoff'] = fmt(cutoff_hz(pos) * minus3db_factor(filt['poles']))
            if filt['reso'] > 0:
                op['resonance'] = fmt(resonance_db(filt['reso']))
            if filt['vel']:
                op['fil_veltrack'] = fmt(filt['vel'] * KNOB_CENTS)
            if filt['env2']:
                op['fileg_depth'] = fmt(filt['env2'] * KNOB_CENTS)
                for k, v in env2_shape().items():
                    op['fileg_' + k] = v
            if cut_lfo:
                depth, rate, delay = cut_lfo
                op['fillfo_depth'], op['fillfo_freq'] = fmt(depth * KNOB_CENTS), fmt(rate)
                if delay:
                    op['fillfo_delay'] = fmt(delay)
        out.append((op, (0, 0, z.group), transpose))
    return out


missing = {}                           # recorded sample folder -> zones, of the last calls


def to_sfz(x, rs):
    lines = [f"// {x.name} — from an EXS24 instrument (exs24.py)", "<control>"]
    offs = {r[2] for r in rs}
    if offs and offs != {0}:
        lines.append(f"note_offset={next(iter(offs))}")
    lines.append("<group>")
    for op, _g, _o in rs:
        lines.append("<region> " + " ".join(f"{k}={v}" for k, v in op.items()))
    return "\n".join(lines) + "\n"


def main():
    import argparse
    ap = argparse.ArgumentParser(description="An EXS24 instrument as SFZ text.")
    ap.add_argument('input', help="an .exs file")
    ap.add_argument('--root', default=None,
                    help="the folder its samples are found under (default: the .exs's folder's parent)")
    args = ap.parse_args()
    with open(args.input, 'rb') as fh:
        x = read_exs(fh.read())
    root = args.root or os.path.dirname(os.path.dirname(os.path.abspath(args.input)))
    notes = {}
    rs = regions(x, SampleIndex(root), lambda w: notes.__setitem__(w, notes.get(w, 0) + 1))
    sys.stdout.write(to_sfz(x, rs))
    for w, n in sorted(notes.items()):
        print(f"// left out: {n} {w}", file=sys.stderr)
    for f, n in sorted(missing.items()):
        print(f"// missing: {n} zones' samples from {f}", file=sys.stderr)


if __name__ == '__main__':
    main()
