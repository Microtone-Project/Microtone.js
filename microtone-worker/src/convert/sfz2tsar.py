#!/usr/bin/env python3
"""sfz2tsar.py — SFZ instruments → Taud Sound Archive (.tsar) (Microtone.js).

The SFZ boundary. sfz.py reads a folder of SFZ instruments (or one .sfz) in
SFZ's own words — regions, their opcodes, the turns, the release regions —
and this file COMPILES each region a note plays into the archive's zones
(tsar_common.Zone: seconds, cents, centibels, Hz) at the last step, straight
from its opcodes; tsar_common.py builds the programs. Nothing passes through
SoundFont 2: no generators, no modulators, none of its limits.

    sfz2tsar.py INPUT [-o OUT.tsar] [--name NAME] [--source NAME] [--16bit]
                [--manifest M] [--progress] [-v]

One archive per folder, a program per instrument (or per articulation of a
keyswitched one), named by its path. What a program keeps of an SFZ
instrument: its ROUND ROBINS (seq_length/seq_position) and RANDOM LAYERS
(lorand/hirand) as alternatives that take turns (Ixmp round-robin or random
mode), its release regions as its RELEASE INSTRUMENT (IRel), loop crossfades
(ILup), amp_random and pan_random as the program's swing, and each region's
opcodes as its zones' source (ISrc). The licence and read-me files beside the
instruments become the archive's source notes. The rules are
TAUD_CONVERSION_NOTES.md "SFZ instruments".

The samples go in as the files have them, every frame at its own rate, 8-bit
(raised to full scale, then the top byte; tsar_common.Normaliser) or with
--16bit sixteen bits; wider ones are rounded to 16
bits on the way (samplefiles.to_int16), and the archive's header says what
was lost.
"""
import argparse
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
for d in (HERE, os.path.normpath(os.path.join(HERE, '..', '..'))):
    if os.path.isdir(d) and d not in sys.path:
        sys.path.insert(0, d)

import tsar_common  # noqa: E402  (puts vendor/converters on the path)
from tsar_common import (Zone, att_curve, cb_of_db, abs_cents, bands,  # noqa: E402
                         ENV_MAX_SEC, BAND_DB, BAND_TIME, BAND_CENTS)
import sfz  # noqa: E402
from sfz import (Ctx, num, find_file, outside_root, fade, velcurve, velocity_gain,  # noqa: E402
                 SFZ_DECAY_DB)
import samplefiles  # noqa: E402
import midi2taud  # noqa: E402
import tsar  # noqa: E402

def sustain_cb(percent):
    """An SFZ sustain level (% of full amplitude) as centibels below the
    peak, silence held at 144 dB."""
    if percent <= 0:
        return tsar_common.ATT_SILENT_CB
    if percent >= 100:
        return 0.0
    return min(tsar_common.ATT_SILENT_CB, -200.0 * math.log10(min(100.0, percent) / 100.0))


def aria_fall(seconds):
    """An SFZ decay or release time — the time of ARIA's 8-neper (69.5 dB)
    fall, exp(−8/(t·rate)) a sample — as the builder's: seconds per 100 dB."""
    return seconds * 100.0 / SFZ_DECAY_DB


def region_source(op, key, ctl=None):
    """What a region says, for ISrc: its opcodes after inheritance, one
    `opcode=value` line each (tsar.ISRC_SFZ) — then, where a <control> set
    a controller's initial value, `<control>` and those opcodes as written."""
    text = ''.join(f"{k}={v}\n" for k, v in op.items())
    sets = (ctl or {}).get('set')
    if sets:
        text += '<control>\n' + ''.join(f"{k}={v}\n" for k, v in sets.items())
    return tsar.SourceBytes(tsar.ISRC_SFZ, key if 0 <= key <= 127 else 255, text.encode('utf-8'))


class Compiler:
    """compile_region for sfz.collect: a region a note plays -> [SfzZone]. The
    samples it names are found once and kept in `bank`'s samples."""

    def __init__(self, bank):
        self.bank, self.infos, self.made = bank, {}, {}

    def __call__(self, region, cx, excl_of, gone):
        # a region plays in every turn it belongs to: compiled (and reported)
        # once. The cache holds the region too: an id is only an object's while
        # the object lives, and a finished file's regions are let go.
        got = self.made.get(id(region))
        if got is None or got[0] is not region:
            got = self.made[id(region)] = (region, region_zones(region, cx, excl_of, gone,
                                                                self.bank, self.infos))
        return list(got[1])


class SfzZone(Zone):
    """A Zone that remembers its region's amp_random and pan_random (dB, %),
    which the program's swing is made of."""
    __slots__ = ('amp_random', 'pan_random')


def region_zones(region, cx, excl_of, gone, bank, infos):
    """A region as the archive's zones: one per key band × velocity band
    (usually one), a stereo sample one zone of two channels."""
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
        gone.note('regions whose sample is missing')
        sfz.vprint(f"  missing sample: {sample}")
        where = outside_root(region.ctl['sfz_root'], sdir, region.ctl['default_path'] + sample)
        if where is not None:
            gone.outside[where] = gone.outside.get(where, 0) + 1
        return []
    w = infos.get(path)
    if w is None:
        w = infos[path] = samplefiles.read_sample_info(path)
    if isinstance(w, str):
        gone.note(f'regions on samples it cannot read ({w})')
        return []
    if w.frames == 0:
        return []
    shift = region.ctl['note_offset'] + 12 * region.ctl['octave_offset']

    # keys and velocities
    key = cx.key('key', None)
    lokey = cx.key('lokey', key if key is not None else 0)
    hikey = cx.key('hikey', key if key is not None else 127)
    if lokey < 0 or hikey < 0:
        return []                      # key=-1: not played by a note
    if op.get('pitch_keycenter', '').strip().lower() == 'sample':
        center = w.unity if w.unity is not None else 0
    else:
        center = cx.key('pitch_keycenter', key if key is not None else 60)
    # note_offset/octave_offset shift every incoming note: a note n plays as
    # n + shift, so the region answers to n = lokey − shift … and keeps its pitch
    lokey, hikey, center = lokey - shift, hikey - shift, center - shift
    lokey, hikey = max(0, lokey), min(127, hikey)
    lovel, hivel = max(1, int(cx.f('lovel', 1))), min(127, int(cx.f('hivel', 127)))
    if lokey > hikey or lovel > hivel:
        return []

    # the level: decibels, the velocity's law, the key's
    gain_db = (cx.f('volume') + cx.f('group_volume') + cx.f('master_volume')
               + cx.f('global_volume'))
    amp = cx.f('amplitude', 100.0)
    if amp <= 0:
        return []
    gain_db += 20 * math.log10(amp / 100.0)
    amp_random = max(0.0, min(24.0, cx.f('amp_random')))
    pan_random = max(0.0, min(100.0, abs(cx.f('pan_random'))))
    gain_db += amp_random / 2          # ARIA draws amp_random as 0…+x dB
    vgain = velocity_gain(velcurve(cx), cx.f('amp_veltrack', 100.0)) or (lambda v: (v / 127.0) ** 2)
    xfv = (int(cx.f('xfin_lovel', 0)), int(cx.f('xfin_hivel', 0)),
           int(cx.f('xfout_lovel', 127)), int(cx.f('xfout_hivel', 127)))
    vcurve = op.get('xf_velcurve', 'power').strip().lower()

    def vel_gain(v):
        return max(0.0, vgain(v)) * fade(v, *xfv, vcurve)
    heard = [v for v in range(lovel, hivel + 1) if vel_gain(v) > 0]
    if not heard:
        return []
    lovel, hivel = heard[0], heard[-1]           # a crossfade's silent end plays nothing
    curve = att_curve(vel_gain)
    keytrack = cx.f('amp_keytrack')
    keycenter = cx.key('amp_keycenter', 60)
    xfk = (cx.key('xfin_lokey', 0), cx.key('xfin_hikey', 0),
           cx.key('xfout_lokey', 127), cx.key('xfout_hikey', 127))
    kcurve = op.get('xf_keycurve', 'power').strip().lower()

    def key_gain(k):
        g = fade(k, *xfk, kcurve)
        if g <= 0:
            return None
        return (20 * math.log10(g) + keytrack * (k - keycenter),)

    # the amplifier envelope, and what follows velocity besides the level
    env = {k: cx.f('ampeg_' + k, d) for k, d in
           (('delay', 0.0), ('attack', 0.0), ('hold', 0.0), ('decay', 0.0),
            ('sustain', 100.0), ('release', 0.001))}
    env['delay'] += cx.f('delay')
    v2 = {k: cx.f('ampeg_vel2' + k) for k in
          ('delay', 'attack', 'hold', 'decay', 'sustain', 'release')}
    pitch_vt = cx.f('pitch_veltrack')          # cents at velocity 127, in proportion

    def vel_env(v):
        return {k: max(0.0, env[k] + v2[k] * v / 127.0) if k != 'sustain'
                else max(0.0, min(100.0, env[k] + v2[k] * v / 127.0))
                for k in env}

    def vel_sig(v):
        e = vel_env(v)
        # times as heard: a few milliseconds either way are not, a fifth is
        return tuple(math.log2(e[k] + 0.01) for k in ('attack', 'decay', 'release', 'hold', 'delay')) \
            + (20 * math.log10(max(e['sustain'], 0.01) / 100.0), pitch_vt * v / 127.0)

    kb = bands(lokey + shift, hikey + shift, key_gain, (BAND_DB,)) \
        if (keytrack or xfk != (0, 0, 127, 127)) else [(lokey + shift, hikey + shift)]
    kb = [(a - shift, b - shift) for a, b in kb]
    vb = bands(lovel, hivel, vel_sig, (BAND_TIME,) * 5 + (BAND_DB, BAND_CENTS)) \
        if (any(v2.values()) or pitch_vt) else [(lovel, hivel)]

    # pitch
    cents = cx.f('tune') + 100 * cx.f('transpose')
    keytrk = cx.f('pitch_keytrack', 100.0)
    if keytrk < 0:
        gone.note('negative pitch_keytrack (held at 0)')

    # the window played, the loop
    reverse = op.get('direction', 'forward').strip().lower() == 'reverse'
    mode_raw = op.get('loop_mode', '').strip().lower()
    if 'count' in op and not mode_raw:
        mode_raw = 'one_shot'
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
    start = int(cx.f('offset'))
    end = int(op['end']) + 1 if 'end' in op and num(op['end']) > 0 else w.frames
    end = max(start + 1, min(end, w.frames))
    if start >= w.frames:
        return []
    ls, le = w.loop if w.loop else (0, w.frames)       # ARIA loops the whole file
    if 'loop_start' in op:
        ls = int(num(op['loop_start']))
    if 'loop_end' in op:
        le = int(num(op['loop_end'])) + 1        # loop_end is the loop's last frame
    if mode and not (0 <= ls < le <= w.frames):
        mode = 0
        gone.note('loops outside their sample (played unlooped)')
    # loop_crossfade (seconds; sfizz, OpenMPT): the loop's end faded into the
    # frames before its start, an ILup crossfade. loop_crossfade_curve (gain =
    # linear, power = equal power) is ours.
    xfade = None
    if mode and 'loop_crossfade' in op:
        if reverse:
            gone.note('loop crossfades of reversed samples')
        else:
            frames = int(round(max(0.0, cx.f('loop_crossfade')) * w.rate))
            if frames:
                xfade = (frames, op.get('loop_crossfade_curve', 'gain').strip().lower() == 'power')
    if reverse:                        # a reversed sample's positions mirror
        n = w.frames
        start, end = n - end, n - start
        ls, le = n - le, n - ls

    # the sample, one channel or two
    if w.channels > 2:
        gone.note('samples with more than two channels (first two kept)')
        samplefiles.LOSSES.add('channels')
    stem = os.path.splitext(os.path.basename(path))[0]
    left = bank.samples.get(w, 0, reverse, stem)
    right = bank.samples.get(w, 1, reverse, stem) if w.channels >= 2 else None

    pan = cx.f('pan')
    position = cx.f('position')
    if right is not None:
        pan += position                # a pair's image moves by both
        if cx.f('width', 100.0) != 100.0:
            gone.note('stereo samples at a width other than 100 % (played at full width)')

    # the filter
    cutoff = None
    if 'cutoff' in op:
        ftype = op.get('fil_type', 'lpf_2p').strip().lower()
        if ftype.startswith('lpf'):
            cutoff = abs_cents(cx.f('cutoff'))
            if ftype != 'lpf_2p':
                gone.note(f'fil_type={ftype} (played as lpf_2p)')
        else:
            gone.note(f'fil_type={ftype} filters (left out)')

    # LFOs: the pitch's; the level's and the cutoff's have nowhere to go
    if cx.f('amplfo_depth') and cx.f('amplfo_freq') > 0:
        gone.note('amplitude LFOs (amplfo, left out)')
    if cx.f('fillfo_depth') and cx.f('fillfo_freq') > 0 and cutoff is not None:
        gone.note('filter LFOs (fillfo, left out)')

    # the modulation envelope: the filter's, else the pitch's
    fdepth = cx.f('fileg_depth') if cutoff is not None else 0.0
    pdepth = cx.f('pitcheg_depth')

    def eg(prefix):
        return tuple(cx.f(prefix + k, 0.0) for k in
                     ('delay', 'attack', 'hold', 'decay', 'sustain', 'release'))
    feg, peg = eg('fileg_'), eg('pitcheg_')
    meg = feg if fdepth else peg if pdepth else None
    if fdepth and pdepth and peg != feg:
        gone.note('a pitch envelope beside a filter envelope of another shape')

    excl = excl_of(cx)
    one_shot = mode_raw == 'one_shot'
    src = region_source(op, center, region.ctl)

    zones = []
    for ka, kb_ in kb:
        kg = key_gain((ka + kb_) // 2 + shift)
        if kg is None:
            continue
        for va, vb_ in vb:
            vmid = (va + vb_) // 2
            e = vel_env(vmid)
            z = SfzZone(left, ka, kb_, va, vb_)
            z.amp_random, z.pan_random = amp_random, pan_random
            z.a_start, z.a_end = start, end
            if mode:
                z.modes, z.loop_abs_start, z.loop_abs_end, z.xfade = mode, ls, le, xfade
            if right is not None:
                z.pair = (left, right, start)
            z.rootkey = center
            z.tune_cents = cents + pitch_vt * vmid / 127.0
            z.scale = max(0.0, keytrk)
            p = max(-500.0, min(500.0, 5.0 * pan))
            z.pan = p if p else None
            z.atten_cb = cb_of_db(gain_db + kg[0])
            z.curve = curve
            z.env_seconds(env_delay=e['delay'], env_attack=e['attack'], env_hold=e['hold'],
                          env_decay=aria_fall(e['decay']),
                          env_release=ENV_MAX_SEC if one_shot else aria_fall(e['release']))
            z.env_sustain_cb = sustain_cb(e['sustain'])
            if cutoff is not None:
                z.filter_fc = cutoff
                z.filter_q = max(0.0, 10.0 * cx.f('resonance'))
                z.fil_veltrack = cx.f('fil_veltrack')
            if cx.f('pitchlfo_depth') and cx.f('pitchlfo_freq') > 0:
                z.vib_cents, z.vib_hz = cx.f('pitchlfo_depth'), cx.f('pitchlfo_freq')
                z.vib_delay = max(0.0, cx.f('pitchlfo_delay'))
            if meg is not None:
                d, a, h, dc, s, r = meg
                z.env_seconds(m_delay=d, m_attack=a, m_hold=h, m_decay=dc, m_release=r)
                z.m_sustain_pc = max(0.0, min(1000.0, 1000.0 - 10.0 * s))
                z.me2filt = fdepth
                if pdepth and (not fdepth or peg == feg):
                    z.me2pitch = pdepth
            z.excl_class = excl
            z.src = src
            zones.append(z)
    return zones


def swing_of(p, gone):
    """(volume swing, pan swing) for preset `p` and its turns, from its
    regions' amp_random and pan_random (its zones keep them) — None when it
    has neither.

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


def program_specs(presets, gone):
    """A tsar_common.ProgramSpec per instrument, its turns and release
    instrument named by the (bank, program) the Bank gave them."""
    return [tsar_common.ProgramSpec(
                p.name, [(q.bank, q.program) if q is not None else None for q in [p] + p.alts],
                mode=p.mode, midi=p.midi, drum=tsar_common.drum_kit(p),
                label=p.name.rsplit('/', 1)[-1], weights=p.weights, swing=swing_of(p, gone),
                release=(p.rel.bank, p.rel.program) if p.rel is not None else None,
                release_flags=p.rel_flags, release_decay=p.rel_decay,
                controls=tsar_common.preset_controls(p), sources=p.sources)
            for p in presets]


def main():
    args = tsar_common.arguments('SFZ')
    sfz.VERBOSE = tsar_common.VERBOSE = midi2taud.VERBOSE = args.verbose
    progress = tsar_common.progress_printer(args.progress)
    inp = args.input.rstrip('/') if len(args.input) > 1 else args.input
    stem = inp[:-4] if inp.lower().endswith('.sfz') else inp
    name = args.name or os.path.basename(stem) or 'SFZ'
    out = args.output or stem + '.tsar'
    bank = tsar_common.Bank()
    presets, gone, _nfiles, report = sfz.read_folder(inp, progress, Compiler(bank))
    tsar_common.write_archive(out, presets, bank, gone, args, name, program_specs,
                  args.source or os.path.basename(inp) or name, tsar_common.source_notes(inp), 'sfz2tsar 3')


if __name__ == '__main__':
    main()
