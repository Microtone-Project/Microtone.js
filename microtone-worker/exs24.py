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

import os
import struct
import sys

# Block types (the low nibble of a block's fourth byte)
T_INSTRUMENT, T_ZONE, T_GROUP, T_SAMPLE, T_PARAMS = 0, 1, 2, 3, 4
HEADER = 84                     # every block: 20 bytes, its magic, a 64-byte name

# Parameter ids (the parameter block's; names as ConvertWithMoss gives them)
P_MASTER_VOLUME = 0x07          # dB
P_VOLUME_KEYSCALE = 0x08
P_COARSE_TUNE = 0x0E            # semitones: pitch only
P_FINE_TUNE = 0x0F              # cents
P_GLIDE = 0x14
P_FILTER1_TOGGLE = 0x2C
P_FILTER1_CUTOFF = 0x1E         # 0…1000
P_FILTER1_RESO = 0x1D
P_TRANSPOSE = 0x2D              # semitones: pitch AND zones (the manual)
P_ENV1_SUSTAIN = 0x51           # 0…127
P_ENV1_ATK_HI_VEL = 0x52        # envelope times: 0…127 (env_seconds)
P_ENV1_ATK_LO_VEL = 0x53
P_ENV1_DECAY = 0x54
P_ENV1_RELEASE = 0x55
P_ENV1_HOLD = 0x58
P_ENV1_VOLUME_HIGH = 0x59       # dB at the top velocity
P_ENV1_VEL_SENS = 0x5A          # Level via Vel: −60 (default) … 0
P_VELOCITY_OFFSET = 0x5F
P_XFADE_AMOUNT = 0x61
P_RANDOM_PITCH = 0x62
P_RANDOM_SAMPLE_SEL = 0xA3
P_ENV1_DELAY = 0x16D

# The modulation matrix: eleven rows of (destination, source, via, amount at
# the via's least, at its most); a row is off while its bypass is set.
MOD_ROWS = [(0xAD + 6 * i, 0xF4 + i) for i in range(10)] + [(0x19B, 0x1A2)]
SRC_VELOCITY, SRC_KEY = -3, -4
DEST_SAMPLE_SELECT = 2
DEST_NAMES = {5: 'glide time', 6: 'pitch', 7: 'filter drive', 8: 'filter cutoff',
              9: 'filter resonance', 10: 'volume', 11: 'pan', 36: 'loop position',
              37: 'loop start', 38: 'loop end', 40: 'sample start', 41: 'sample end'}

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
                 'loop_start', 'loop_end', 'loop_xfade', 'loop_tune', 'loop_on',
                 'loop_to_end', 'loop_dir', 'coarse', 'group', 'sample')


class Group:
    __slots__ = ('name', 'volume', 'pan', 'mute', 'exclusive', 'minvel', 'maxvel',
                 'random_offset', 'release', 'release_decay', 'vel_xfade', 'env1',
                 'enable_by', 'enable_note', 'rr_pos', 'cc', 'cc_lo', 'cc_hi',
                 'start_note', 'end_note', 'articulation')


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
    z.pan = s8(byte(c, 3))                   # −50…50 a full side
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
    g.vel_xfade = byte(c, 32, 128) - 128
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
    # older files carry no switch for the filter: a closed one counts as on
    if P.get(P_FILTER1_TOGGLE, 1) > 0 and (P.get(P_FILTER1_CUTOFF, 1000) < 1000
                                          or P.get(P_FILTER1_RESO, 0) > 0):
        note('instruments with their filter on (EXS24 filters are not converted)')
    if P.get(P_GLIDE, 0):
        note('instruments with glide')
    if P.get(P_RANDOM_PITCH, 0):
        note('instruments with a random pitch')
    if P.get(P_VELOCITY_OFFSET, 0):
        note('instruments with a velocity offset')
    if P.get(P_VOLUME_KEYSCALE, 0):
        note('instruments whose level follows the key')
    if P.get(P_RANDOM_SAMPLE_SEL, 0):
        note('instruments with random sample selection')
    for dest_id, bypass_id in MOD_ROWS:
        dest, src = P.get(dest_id, 0), P.get(dest_id + 1, -1)
        lo, hi = P.get(dest_id + 3, 0), P.get(dest_id + 4, 0)
        if dest == 0 or src == -1 or P.get(bypass_id, 0) or dest == DEST_SAMPLE_SELECT:
            continue
        # the depth is `lo` until the via source moves it towards `hi`: a
        # controller (the wheel …) rests at 0, velocity and key do not
        if lo == 0 and (hi == 0 or P.get(dest_id + 2, -1) not in (SRC_VELOCITY, SRC_KEY)):
            continue
        note('modulation-matrix routings to ' + DEST_NAMES.get(dest, 'other destinations'))

    layered = len({(z.lovel, z.hivel) for z in x.zones if z.vel_on}) > 1
    if layered and P.get(P_XFADE_AMOUNT, 0):
        note('velocity crossfades between zones')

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
        if g is not None:
            volume += g.volume
            pan += g.pan
            if g.exclusive:
                op['group'] = op['off_by'] = str(g.exclusive)
            if g.release:
                op['trigger'] = 'release'
                if g.release_decay:
                    note('release-triggered groups that decay with time (they do not)')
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
            op['pan'] = fmt(max(-100, min(100, 2 * pan)))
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
                note('loop crossfades')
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
        if a_hi != a_lo:
            op['ampeg_vel2attack'] = fmt(a_hi - a_lo)
        if env['hold']:
            op['ampeg_hold'] = fmt(t('hold'))
        if env['decay'] + env1_off[1]:
            op['ampeg_decay'] = fmt(t('decay', env1_off[1]))
        sus = max(0, min(127, env['sustain'] + env1_off[2]))
        if sus != 127:
            op['ampeg_sustain'] = fmt(100.0 * sus / 127)
        rel = t('release', env1_off[3])
        if rel:
            op['ampeg_release'] = fmt(rel)
        # Level via velocity: its default −60 is SFZ's full velocity tracking
        # and 0 none (ConvertWithMoss's reading: sens ÷ −60)
        veltrack = max(0.0, min(100.0, 100.0 * sens / -60.0))
        if veltrack != 100:
            op['amp_veltrack'] = fmt(veltrack)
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
