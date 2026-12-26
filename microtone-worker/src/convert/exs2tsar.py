#!/usr/bin/env python3
"""exs2tsar.py — Logic's EXS24 instruments → Taud Sound Archive (Microtone.js).

The EXS24 boundary. exs24.py reads each .exs into its own model — zones,
groups, samples, the instrument's parameters — and says what Logic's numbers
mean (its measured scales); this file COMPILES the instruments at the last
step, straight from that model: its groups' structure into programs (a key
switch an articulation, round-robin groups turns, release-trigger groups a
release instrument, exclusive groups choke classes) and each zone into the
archive's zones (tsar_common.Zone: seconds, cents, centibels, Hz).
tsar_common.py builds the programs. Nothing passes through SFZ or SoundFont 2.

    exs2tsar.py INPUT [-o OUT.tsar] [--name NAME] [--source NAME] [--16bit]
                [--manifest M] [--progress] [-v]

INPUT is an .exs file or a folder of them; their samples are found by name
anywhere under it (an .exs names them by its author's own folders), or, for
one file, under the folder above its own. The rules are
TAUD_CONVERSION_NOTES.md "EXS24 instruments".
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
for d in (HERE, os.path.normpath(os.path.join(HERE, '..', '..'))):
    if os.path.isdir(d) and d not in sys.path:
        sys.path.insert(0, d)

import tsar_common  # noqa: E402  (puts vendor/converters on the path)
from tsar_common import (Zone, Preset, Unsupported, att_curve, cb_of_db, abs_cents,  # noqa: E402
                         bands, ENV_MAX_SEC, ATT_SILENT_CB, BAND_DB, BAND_TIME, BAND_CENTS,
                         MAX_TURNS)
import exs24  # noqa: E402
from exs24 import P_MASTER_VOLUME, P_ENV1_VOLUME_HIGH, P_TRANSPOSE, P_COARSE_TUNE  # noqa: E402
import samplefiles  # noqa: E402
import midi2taud  # noqa: E402
import tsar  # noqa: E402

E = exs24
missing = {}       # the folder a missing sample was recorded in -> zones, for the exit line


def note_name(k):
    return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][k % 12] + str(k // 12 - 1)


class Instrument:
    """What an .exs instrument's parameters say for every zone: levels,
    tuning, the amplifier and filter envelopes, the velocity law, what the
    modulation matrix routes. Each is read in Logic's own scale (exs24)."""

    def __init__(self, x, gone):
        P = self.P = x.params
        note = gone.note
        self.master_db = P.get(P_MASTER_VOLUME, 0) + P.get(P_ENV1_VOLUME_HIGH, 0)
        self.transpose = P.get(P_TRANSPOSE, 0)
        self.coarse, self.fine = P.get(P_COARSE_TUNE, 0), P.get(E.P_FINE_TUNE, 0)
        self.env = {
            'delay': P.get(E.P_ENV1_DELAY, 0), 'attack': P.get(E.P_ENV1_ATK_LO_VEL, 0),
            'hold': P.get(E.P_ENV1_HOLD, 0), 'decay': P.get(E.P_ENV1_DECAY, 0),
            'sustain': P.get(E.P_ENV1_SUSTAIN, 127), 'release': P.get(E.P_ENV1_RELEASE, 0),
        }
        # the filter: an older file carries no switch for it, so a closed one counts as on
        self.filt = None
        cut, reso = P.get(E.P_FILTER1_CUTOFF, 1000), P.get(E.P_FILTER1_RESO, 0)
        if P.get(E.P_FILTER1_TOGGLE, 1) > 0 and (cut < 1000 or reso > 0):
            poles = E.FILTER_POLES.get(P.get(E.P_FILTER1_MODEL, E.FILTER_DEFAULT_MODEL))
            if poles is None:
                note('high-pass, band-pass, band-reject and peak filters')
            else:
                self.filt = {'poles': poles, 'cut': cut, 'reso': reso,
                             'key': 0.0, 'vel': 0.0, 'env2': 0.0, 'lfo': {}}
            if P.get(E.P_FILTER1_DRIVE, 0):
                note('filter drive')
        for pid, what in ((E.P_GLIDE, 'instruments with glide'),
                          (E.P_RANDOM_PITCH, 'instruments with a random pitch'),
                          (E.P_VELOCITY_OFFSET, 'velocity offsets beyond the level (a filter '
                                                'or an attack that follows velocity does not)'),
                          (E.P_RANDOM_SAMPLE_SEL, 'instruments with random sample selection')):
            if P.get(pid, 0):
                note(what)

        # the modulation matrix: each row that rests at a depth
        lfo_use = {'pitch': {}, 'volume': {}}              # per target: LFO source -> depth
        self.env1_vel = {}       # Env 1's times: seconds added at velocity 127
        self.pitch_env = self.pitch_vel = self.pitch_key = 0.0   # cents
        self.vol_vel = 0.0       # gain added at velocity 127
        for dest_id, bypass_id in E.MOD_ROWS:
            dest, src, via = P.get(dest_id, 0), P.get(dest_id + 1, -1), P.get(dest_id + 2, -1)
            lo, hi = P.get(dest_id + 3, 0), P.get(dest_id + 4, 0)
            if dest == 0 or src == -1 or P.get(bypass_id, 0) or dest == E.DEST_SAMPLE_SELECT:
                continue
            # the depth is `lo` until the via source moves it towards `hi`: a
            # controller (the wheel …) rests at 0, velocity and key do not
            if lo == 0 and (hi == 0 or via not in (E.SRC_VELOCITY, E.SRC_KEY)):
                continue
            depth = lo / 1000.0                    # of the destination's whole range
            if via in (E.SRC_VELOCITY, E.SRC_KEY):
                pass
            elif dest in E.ENV1_TIME_DESTS and src == E.SRC_VELOCITY:
                # every envelope time's amount reads the same off the screen (+500 is
                # 625 ms), so the attack's law (measured) stands for the rest
                k = E.ENV1_TIME_DESTS[dest]
                self.env1_vel[k] = self.env1_vel.get(k, 0.0) + E.attack_ms(lo)
                continue
            elif dest == 8 and self.filt is None:
                continue                           # no filter engaged: nothing to move
            elif dest == 8 and src in (E.SRC_KEY, E.SRC_VELOCITY, E.SRC_ENV2):
                self.filt[{E.SRC_KEY: 'key', E.SRC_VELOCITY: 'vel', E.SRC_ENV2: 'env2'}[src]] += depth
                continue
            elif dest == 8 and src in (E.SRC_LFO1, E.SRC_LFO2):
                note('LFOs on the cutoff (left out)')
                continue
            elif dest == 6 and src == E.SRC_ENV2:
                self.pitch_env += E.pitch_amount_cents(lo)
                continue
            elif dest == 6 and src == E.SRC_VELOCITY:
                self.pitch_vel += E.pitch_amount_cents(lo)
                continue
            elif dest == 6 and src == E.SRC_KEY:
                self.pitch_key += E.pitch_amount_cents(lo)
                continue
            elif dest == 10 and src == E.SRC_VELOCITY:
                self.vol_vel += depth              # the gain is 1 + depth × velocity ÷ 127
                continue
            elif dest in (6, 10) and src in (E.SRC_LFO1, E.SRC_LFO2):
                use = lfo_use['pitch' if dest == 6 else 'volume']
                use[src] = use.get(src, 0.0) + depth
                continue
            note('modulation-matrix routings to ' + E.DEST_NAMES.get(dest, 'other destinations'))
        if any(lfo_use['volume'].values()):
            note('LFOs on the volume (left out)')
        self.vib = self.lfo_of(lfo_use['pitch'], note)

        # Envelope 2 (the filter's and the pitch's): seconds, and its sustain a fraction
        sus2 = E.env2_sustain(P.get(E.P_ENV2_SUSTAIN, 0))
        t2 = {k: E.env_seconds(P[pid]) if P.get(pid, 0) else 0.0
              for k, pid in (('delay', E.P_ENV2_DELAY), ('attack', E.P_ENV2_ATK_LO_VEL),
                             ('hold', E.P_ENV2_HOLD), ('release', E.P_ENV2_RELEASE))}
        # linear to the sustain in the time: the builder's decay is the whole travel's
        t2['decay'] = (E.ENV2_DECAY_STRETCH * E.env_seconds(P[E.P_ENV2_DECAY]) / (1.0 - sus2)
                       if P.get(E.P_ENV2_DECAY, 0) and sus2 < 1.0 else 0.0)
        self.env2, self.sus2 = t2, sus2

        # the amplifier's velocity law: Level via Vel (−2 × its decibels) along the curve
        self.vel_db = max(0.0, min(48.0, -P.get(E.P_ENV1_VEL_SENS, -60) / 2.0))
        self.vel_curve = P.get(E.P_AMP_VEL_CURVE, -10)
        self.vel_offset = P.get(E.P_VELOCITY_OFFSET, 0)
        self.keyscale = P.get(E.P_VOLUME_KEYSCALE, 0)        # dB over 60 keys, from key 60

    def lfo_of(self, use, note):
        """The pitch LFO: (cents, Hz, delay s), or None. One LFO a destination."""
        P = self.P
        use = {k: v for k, v in use.items() if v}
        if not use:
            return None
        if len(use) > 1:
            note('two LFOs on one destination (the deeper one is kept)')
        src = max(use, key=lambda k: abs(use[k]))
        wave_id, rate_id = (E.P_LFO1_WAVE, E.P_LFO1_RATE) if src == E.SRC_LFO1 \
            else (E.P_LFO2_WAVE, E.P_LFO2_RATE)
        if E.LFO_WAVES.get(P.get(wave_id, 0)) not in ('sine', 'triangle'):
            note('LFO waveforms other than sine and triangle (played as a sine)')
        fade = 0
        if src == E.SRC_LFO1:
            if P.get(E.P_LFO1_UNIPOLAR, 0):
                note('unipolar LFOs (played bipolar)')
            fade = P.get(E.P_LFO1_FADE, 0)
            if fade < 0:
                note('LFO fade-outs')
        # the fade-in's depth grows as (t ÷ time)²: half depth at 0.7 of the time,
        # which the auto-vibrato's delay (full depth after it) stands for
        return (1200.0 * use[src], E.lfo_rate_hz(P.get(rate_id, 98)),
                0.7 * fade / 1000.0 if fade > 0 else 0.0)

    def vel_gain(self, v):
        """Level via Vel's gain at velocity v, times Velocity → Volume's (measured:
        +50 % is +3.5 dB at 127, +1.9 at 64)."""
        g = 1.0
        if self.vel_db > 0:
            g = E.level_via_vel_gain(self.vel_db, self.vel_curve,
                                     max(1, min(127, v + self.vel_offset)))
        return g * max(0.0, 1.0 + self.vol_vel * v / 127.0)


def ramp(x, curve):
    """A crossfade's gain at x ∈ [0, 1]: linear, or equal power."""
    x = max(0.0, min(1.0, x))
    return math.sqrt(x) if curve == 'power' else x


def zone_zones(x, I, z, g, index, infos, bank, gone, excl):
    """An EXS24 zone (in group `g`, or None) as the archive's zones: one per
    key band × velocity band, usually one; a stereo sample one zone of two
    channels. [] when it plays nothing."""
    if z.sample < 0 or z.sample >= len(x.samples):
        return []                      # an empty zone: plays nothing in Logic
    s = x.samples[z.sample]
    path = index.find(s)
    if path is None:
        gone.note('zones whose sample is missing')
        where = s.folder.replace('\\', '/').rstrip('/').rsplit('/', 1)[-1] or s.file
        missing[where] = missing.get(where, 0) + 1
        return []
    w = infos.get(path)
    if w is None:
        w = infos[path] = samplefiles.read_sample_info(path)
    if isinstance(w, str):
        gone.note(f'zones on samples it cannot read ({w})')
        return []
    if w.frames == 0:
        return []

    # keys and velocities, a group's ranges limiting its zones' (0 = no limit)
    lokey, hikey = z.lokey, z.hikey
    lovel, hivel = (z.lovel, z.hivel) if z.vel_on else (1, 127)
    fade_in = fade_out = None
    curve = 'gain'
    if g is not None:
        if hivel < g.minvel or lovel > g.maxvel or hikey < g.start_note or lokey > g.end_note:
            return []
        if g.minvel:
            lovel = max(lovel, g.minvel)
        if g.maxvel:
            hivel = min(hivel, g.maxvel)
        if g.start_note:
            lokey = max(lokey, g.start_note)
        if g.end_note:
            hikey = min(hikey, g.end_note)
        if g.random_offset:
            gone.note('groups with a random sample offset')
        # the group's velocity crossfade: the zone's range grows by its width at
        # either end, the neighbour fading in over it (gain: 1 − d ÷ width, equal
        # power: its square root; the linear-dB curve, −48 dB × d ÷ width, is
        # played as a linear fade a quarter as wide)
        if g.vel_xfade > 0 and not g.xfade_off and (lovel > 1 or hivel < 127):
            width, curve = g.vel_xfade, ('power' if g.xfade_curve == 2 else 'gain')
            if g.xfade_curve == 0:
                gone.note('velocity crossfades of the linear-decibel curve (played as a short linear one)')
                width = max(1, round(width / 4))
            if lovel > 1:
                fade_in = (lovel - width, lovel)
                lovel = max(1, lovel - width)
            if hivel < 127:
                fade_out = (hivel, hivel + width)
                hivel = min(127, hivel + width)
    lovel = max(1, lovel)
    if lokey > hikey or lovel > hivel:
        return []
    # Transpose moves the keys and keeps the pitch: a note n plays as n + t
    shift = I.transpose
    lokey, hikey, center = max(0, lokey - shift), min(127, hikey - shift), z.key - shift
    if lokey > hikey:
        return []

    def vel_gain(v):
        gn = I.vel_gain(v)
        if fade_in is not None:
            a, b = fade_in
            gn *= 0.0 if v <= a else ramp((v - a) / (b - a), curve) if v < b else 1.0
        if fade_out is not None:
            a, b = fade_out
            gn *= 0.0 if v >= b else ramp((b - v) / (b - a), curve) if v > a else 1.0
        return gn
    heard = [v for v in range(lovel, hivel + 1) if vel_gain(v) > 0]
    if not heard:
        return []
    lovel, hivel = heard[0], heard[-1]
    vcurve = att_curve(vel_gain)

    volume = z.volume + I.master_db + (g.volume if g is not None else 0)
    pan = max(-100, min(100, z.pan + (g.pan if g is not None else 0)))
    if z.vol_scale:
        gone.note('zones with a volume key scale')

    def key_gain(k):
        return (I.keyscale / 60.0 * (k + shift - 60),)
    kb = bands(lokey, hikey, key_gain, (BAND_DB,)) if I.keyscale else [(lokey, hikey)]

    # the amplifier envelope: the instrument's, a group's offsets added
    off = g.env1 if g is not None else (0, 0, 0, 0)

    def t(k, o=0):
        return E.env_seconds(I.env[k] + o)
    sus = max(0, min(127, I.env['sustain'] + off[2]))
    level = E.sustain_amp(sus)
    # the fall to the sustain takes the decay's time (a straight line in decibels);
    # a sustain of 0 falls 20 dB in it, as the release does, and one deeper than
    # 20 dB is held to that rate (not measured)
    fall = 20.0 if level <= 0 else min(20.0, -20.0 * math.log10(level))
    rel_decay = g.release_time / 1000.0 if (g is not None and g.release and g.release_decay
                                            and g.release_time) else 0.0
    ev = I.env1_vel
    base = {'delay': t('delay') if I.env['delay'] else 0.0, 'attack': t('attack', off[0]),
            'hold': t('hold') if I.env['hold'] else 0.0,
            'decay': t('decay', off[1]) if (I.env['decay'] + off[1]) else 0.0,
            'release': t('release', off[3])}

    def vel_env(v):
        return {k: max(0.0, base[k] + ev.get(k, 0.0) * v / 127.0) for k in base}

    def vel_sig(v):
        e = vel_env(v)
        return tuple(math.log2(e[k] + 0.01) for k in ('attack', 'decay', 'release', 'hold', 'delay')) \
            + (I.pitch_vel * v / 127.0,)
    vb = bands(lovel, hivel, vel_sig, (BAND_TIME,) * 5 + (BAND_CENTS,)) \
        if (any(ev.values()) or I.pitch_vel) else [(lovel, hivel)]

    # pitch: a key track of so many cents a key, from key 0
    per_key = I.pitch_key / 127.0
    scale = (100.0 if z.pitch else 0.0) + per_key
    cents = 100.0 * (z.coarse + I.coarse) + z.fine + I.fine + per_key * z.key

    # where it plays
    frames = w.frames
    start = min(z.start, frames - 1)
    end = z.end if z.end and (not s.frames or z.end < s.frames) else frames
    end = max(start + 1, min(end, frames))
    mode, ls, le, xfade = 0, 0, 0, None
    if z.loop_on:
        mode = 3 if z.loop_to_end else 1
        ls, le = (z.loop_start, z.loop_end) if z.loop_end > z.loop_start \
            else (w.loop if w.loop else (0, frames))
        if not (0 <= ls < le <= frames):
            mode = 0
            gone.note('loops outside their sample (played unlooped)')
        if z.loop_dir in (1, 2):
            gone.note('backward and alternating loops (played forward)')
        if z.loop_xfade and mode:
            # milliseconds in the file; a loop played forward only
            if z.loop_dir == 0 and not z.reverse:
                xfade = (int(round(z.loop_xfade / 1000.0 * w.rate)), bool(z.loop_power))
            else:
                gone.note('loop crossfades of backward, alternating and reversed loops')
        if z.loop_tune:
            gone.note('loops tuned apart from their zone')
    one_shot = not z.loop_on and z.oneshot
    if z.reverse:                      # a reversed sample's positions mirror
        start, end = frames - end, frames - start
        ls, le = frames - le, frames - ls

    if w.channels > 2:
        gone.note('samples with more than two channels (first two kept)')
        samplefiles.LOSSES.add('channels')
    stem = os.path.splitext(os.path.basename(path))[0]
    left = bank.samples.get(w, 0, z.reverse, stem)
    right = bank.samples.get(w, 1, z.reverse, stem) if w.channels >= 2 else None

    filt = I.filt
    src = tsar.SourceBytes(tsar.ISRC_EXS, z.key if 0 <= z.key <= 127 else 255,
                           (z.raw or b'') + ((g.raw or b'') if g is not None else b''))
    out = []
    for ka, kb_ in kb:
        kg = key_gain((ka + kb_) // 2)
        for va, vb_ in vb:
            vmid = (va + vb_) // 2
            e = vel_env(vmid)
            q = Zone(left, ka, kb_, va, vb_)
            q.a_start, q.a_end = start, end
            if mode:
                q.modes, q.loop_abs_start, q.loop_abs_end, q.xfade = mode, ls, le, xfade
            if right is not None:
                q.pair = (left, right, start)
            q.rootkey, q.scale = center, scale
            q.tune_cents = cents + I.pitch_vel * vmid / 127.0
            q.pan = 5.0 * pan if pan else None
            q.atten_cb = cb_of_db(volume + kg[0])
            q.curve = vcurve
            # Env 1's decay and release are times of a 20 dB fall: the builder's
            # are of 100 dB
            q.env_seconds(env_delay=e['delay'], env_attack=e['attack'], env_hold=e['hold'],
                          env_decay=e['decay'] * 100.0 / fall if fall > 0 else 0.0,
                          env_release=ENV_MAX_SEC if one_shot
                          else e['release'] * 100.0 / E.RELEASE_FALL_DB)
            q.env_sustain_cb = ATT_SILENT_CB if level <= 0 else 0.0 if level >= 1 else -200.0 * math.log10(level)
            if rel_decay:
                # a release-trigger group that decays: 20 dB a "Time", however long the key
                q.env_seconds(env_decay=rel_decay * 100.0 / E.RELEASE_FALL_DB)
                q.env_sustain_cb = ATT_SILENT_CB
            if filt is not None:
                # the cutoff at the zone's middle key; key tracking moves it 10 octaves ×
                # depth over 64 keys from key 60
                mid = (ka + kb_) / 2.0 + shift
                pos = filt['cut'] + 1000.0 * filt['key'] * (mid - 60.0) / 64.0
                q.filter_fc = abs_cents(E.cutoff_hz(pos) * E.minus3db_factor(filt['poles']))
                if filt['reso'] > 0:
                    q.filter_q = 10.0 * E.resonance_db(filt['reso'])
                q.fil_veltrack = filt['vel'] * E.KNOB_CENTS
                q.me2filt = filt['env2'] * E.KNOB_CENTS
            q.me2pitch = I.pitch_env
            if q.me2filt or q.me2pitch:
                t2 = I.env2
                q.env_seconds(m_delay=t2['delay'], m_attack=t2['attack'], m_hold=t2['hold'],
                              m_decay=t2['decay'], m_release=t2['release'])
                q.m_sustain_pc = 1000.0 * (1.0 - I.sus2)
            if I.vib is not None:
                q.vib_cents, q.vib_hz, q.vib_delay = I.vib
            q.excl_class = excl
            q.src = src
            out.append(q)
    return out


def instrument_presets(x, title, index, infos, bank, gone):
    """One .exs as Presets: one per key-switched articulation (or one), its
    round-robin groups turns, its release-trigger groups a release instrument,
    the groups a controller enables away from its rest its CONTROLLER LAYERS
    (one per controller range, and release or not: tsar_common.Control), the
    file's own blocks (parameters …) its source words (ISrc kind 4)."""
    I = Instrument(x, gone)
    classes = {}

    def excl_of(g):
        if g is None or not g.exclusive:
            return 0
        return classes.setdefault(g.exclusive, len(classes) + 1)

    def group_of(z):
        return x.groups[z.group] if 0 <= z.group < len(x.groups) else None

    live = []                          # (zone, group) a note can play
    gated = []                         # (zone, group) a controller away from its rest enables
    for z in x.zones:
        g = group_of(z)
        if g is not None:
            if g.mute:
                continue
            if g.enable_by == 3 and not (g.cc_lo <= 0 <= g.cc_hi):
                gated.append((z, g))
                continue
            if g.enable_by in (4, 5, 6, 7):
                gone.note({4: 'groups selected by pitch bend', 5: 'groups selected by MIDI channel',
                           6: 'groups selected by articulation', 7: 'groups selected by tempo'}
                          [g.enable_by])
                continue
        live.append((z, g))
    rr = sorted({g.rr_pos for g in x.groups if g.enable_by == 2})
    if len(rr) > MAX_TURNS:
        gone.note(f'round robins past the {MAX_TURNS}th')
        rr = rr[:MAX_TURNS]
    switches = {}
    for _, g in live:
        if g is not None and g.enable_by == 1 and g.enable_note not in switches:
            switches[g.enable_note] = g.name
    variants = [(k, f"{title} ({switches[k] or note_name(k)})") for k in sorted(switches)] \
        or [(None, title)]

    made_of = {}                       # a zone plays in every turn and articulation it is in:

    def compile_all(pairs):            # compiled (and reported) once
        zs = []
        for z, g in pairs:
            if id(z) not in made_of:
                made_of[id(z)] = zone_zones(x, I, z, g, index, infos, bank, gone, excl_of(g))
            zs += made_of[id(z)]
        return zs

    presets = []
    for sw, name in variants:
        mine = [(z, g) for z, g in live
                if g is None or g.enable_by != 1 or g.enable_note == sw]
        notes = [(z, g) for z, g in mine if g is None or not g.release]
        rel = [(z, g) for z, g in mine if g is not None and g.release]
        if len(rr) > 1:
            turns = [[(z, g) for z, g in notes
                      if g is None or g.enable_by != 2 or g.rr_pos == pos] for pos in rr]
        else:
            turns = [notes]
        made = []
        for k, pairs in enumerate(turns):
            zs = compile_all(pairs)
            made.append(Preset(f"{name} ⟳{k + 1}", zs) if zs else None)
        lead = next((k for k, p in enumerate(made) if p is not None), None)
        if lead is None:
            print(f"warning: {name}: nothing it plays could be converted")
            continue
        made = made[lead:] + made[:lead]   # a cycle may start anywhere: the first that plays leads
        head = made[0]
        head.name = name
        if len(made) > 1:
            head.alts, head.mode = made[1:], 1
        if rel:
            zs = compile_all(rel)
            if zs:
                head.rel = Preset(f"{name} (release)", zs)
        by = {}
        for z, g in gated:
            how = tsar.CTL_RELEASE if g.release else tsar.CTL_NOTE
            by.setdefault((how, (tsar.CTL_SRC_CC, g.cc, g.cc_lo, g.cc_hi)), []).append((z, g))
        for (how, cond), pairs in by.items():
            zs = compile_all(pairs)
            if zs:
                head.ctl.append(tsar_common.Control(Preset(name, zs), how, [cond]))
        if x.own_blocks:
            head.sources = [tsar.SourceBytes(tsar.ISRC_EXS_FILE, 255, b''.join(x.own_blocks))]
        presets.append(head)
    return presets


def collect(inp, progress, bank):
    """Every .exs under `inp` (or that file) -> (presets, gone, nfiles)."""
    if os.path.isdir(inp):
        root = inp.rstrip('/')
        files = []
        for d, dirs, fs in os.walk(root):
            dirs[:] = sorted(n for n in dirs if n[0] != '.')  # not .git, nor macOS's ._ files
            files += [os.path.join(d, f) for f in fs if f.lower().endswith('.exs') and f[0] != '.']
        files.sort(key=lambda p: os.path.relpath(p, root).replace(os.sep, '/'))
        index = E.SampleIndex(root)
    else:
        root = os.path.dirname(inp) or '.'
        files = [inp]
        # one instrument: its samples usually sit in an Audio folder beside its own
        index = E.SampleIndex(os.path.dirname(os.path.abspath(root)))
    if not files:
        sys.exit("error: no .exs files found")
    gone, infos, presets = Unsupported(), {}, []
    for n, path in enumerate(files):
        progress(0.05 * n / len(files), 'files', n=n + 1, total=len(files))
        rel = os.path.relpath(path, root).replace(os.sep, '/')
        title = rel[:-4] if rel.lower().endswith('.exs') else rel
        try:
            with open(path, 'rb') as fh:
                x = E.read_exs(fh.read())
        except (OSError, E.ExsError) as e:
            print(f"warning: {rel}: {e}")
            gone.note('.exs files it cannot read')
            continue
        presets += instrument_presets(x, title, index, infos, bank, gone)
    return presets, gone, len(files)


def program_specs(presets, gone):
    """A tsar_common.ProgramSpec per instrument."""
    return [tsar_common.ProgramSpec(
                p.name, [(q.bank, q.program) if q is not None else None for q in [p] + p.alts],
                mode=p.mode, midi=p.midi, drum=tsar_common.drum_kit(p),
                label=p.name.rsplit('/', 1)[-1],
                release=(p.rel.bank, p.rel.program) if p.rel is not None else None,
                controls=tsar_common.preset_controls(p), sources=p.sources)
            for p in presets]


def main():
    args = tsar_common.arguments('EXS24')
    tsar_common.VERBOSE = midi2taud.VERBOSE = args.verbose
    progress = tsar_common.progress_printer(args.progress)
    inp = args.input.rstrip('/') if len(args.input) > 1 else args.input
    stem = inp[:-4] if inp.lower().endswith('.exs') else inp
    name = args.name or os.path.basename(stem) or 'EXS24'
    out = args.output or stem + '.tsar'
    bank = tsar_common.Bank()
    presets, gone, nfiles = collect(inp, progress, bank)
    if not presets:
        if missing:
            # One line the app reads (sflibrary.js): the folders the
            # instruments' samples were in, most-used first
            where = sorted(missing, key=lambda k: (-missing[k], k))
            sys.exit("error: samples not in the folder: " + ", ".join(where[:3]))
        sys.exit("error: no instrument in it could be converted")
    print(f"{inp}: {nfiles} EXS24 files, {len(presets)} instruments")
    for line in tsar_common.left_out(gone):
        print("  left out: " + line)
    tsar_common.write_archive(out, presets, bank, gone, args, name, program_specs,
                              args.source or os.path.basename(inp) or name,
                              tsar_common.source_notes(inp), 'exs2tsar 3')


if __name__ == '__main__':
    main()
