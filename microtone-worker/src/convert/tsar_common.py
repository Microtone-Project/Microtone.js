#!/usr/bin/env python3
"""tsar_common.py — the Taud Sound Archive builder every soundfont reader
shares (Microtone.js).

A reader turns its format into a soundfont MODEL — midi2taud's SF2: presets
of zones, sample headers, and the frames they point into — and this module
builds each preset into a PROGRAM of the archive: the instrument the bank
build (sf2bank.py build, midi2taud's canonical zone → Taud mapping) makes of
that preset alone, its pool laid out as the program's virtual pool, every
sample it plays an archive sample stored once (TAUD_SOUND_ARCHIVE.md §10).
Like sf2bank.py, it only ORCHESTRATES midi2taud's functions, so there is
still exactly one zone → Taud mapping.

    sf2tsar.py   an .sf2 file          (midi2taud.parse_sf2)
    sfz2tsar.py  a folder of .sfz      (sfz.py, in memory: no SoundFont file)
    exs2tsar.py  a folder of .exs      (exs24.py → sfz.py's regions)

The samples go in as the source has them: every frame, at their own rate,
8-bit — raised to full scale, then the top byte of each 16-bit frame, every
record and patch that plays it attenuated by as much (Normaliser; spec
§8.1) — or 16-bit, as they came. Nothing is resampled, cut or looped: a sample longer or faster than
a record's 16-bit fields hold has its geometry whole in the program's IGeo
section, and an import fits it (samplefit.py's rules, run by the app as
core/format/samplefit.js), so a program imported at a tempo is the bank
sf2bank.py builds of that preset at that tempo (but for a sample below full
scale, which keeps its bits under a lower attenuation). Each record and patch also
keeps the zone it was made from — generators, modulators and sample header —
in the ISrc section, for what a later engine can do that today's cannot.
Stereo pairs stay stereo: one two-channel sample, whose mono fold the reader
computes (the mean of its channels).

A sound that holds has its release in its envelope, whose times are seconds.
The fades of the rest are written for the reference tempo (REF_BPM) and carried
as times in each program's IFdt section, and each program's IMid section holds what a
MIDI conversion reads from the preset: its velocity → note-volume curves and
its exclusive classes. A pitch LFO, which the build writes as auto-vibrato in
ticks, is carried the same way as a fade: its rate and delay in the IVbt
section, so an import at any tempo runs it as the preset does. A patch whose
release differs from its instrument's gets an 'x' block even where the two
round to one fadeout at REF_BPM, so an import at any tempo fades it as the
preset does.

A program may have ALTERNATIVES (an SFZ instrument's round robins or random
layers, built as presets of their own): they are merged into one program
whose overlapping patches take turns (Ixmp mode 1 or 2) — every turn's every
patch, cut into cells where the turns' rectangles differ, with a silent REST
where a turn plays nothing (merge_turns). It may also have a RELEASE
instrument (ProgramSpec.release), and CONTROLLER LAYERS (ProgramSpec.controls):
what the source sounds only where a controller says — an SFZ region under
locc/hicc or on_locc, an EXS24 group a controller enables — built as
instruments of their own in the auxiliary bin, after everything else, named
by the program's ICtl section (TAUD_SOUND_ARCHIVE.md §7.10). Nothing reaches
them from slot 1 and today's import leaves them out: they are kept, samples
and source words, for an engine that plays controllers (item 422). They cost
nothing in the program's pool size, and the program's own instruments, pool
and sections are what they would be without them.
"""
import argparse
import array
import functools
import json
import math
import os
import re
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
for d in (os.path.join(HERE, '..', '..', 'vendor', 'converters'), os.path.join(HERE, '..', '..'), HERE):
    d = os.path.normpath(d)
    if os.path.isdir(d) and d not in sys.path:
        sys.path.append(d)

import midi2taud  # noqa: E402
from midi2taud import (  # noqa: E402
    parse_sf2, key_to_noteval, build_presets, allocate_slots, build_sample_inst_bin,
    build_inst_names, resolve_preset, _preset_vel_axes, _zone_filter_sf, _zone_vibrato,
    _RELEASE_FADE_SCALE, _holds, GEN_INSTRUMENT, GEN_SAMPLEID,
)
from samplefit import capped_frames  # noqa: E402
from taud_common import (build_project_data, unsigned8, atten_cb_to_octet, loops_guard,  # noqa: E402
                         encode_ilup_payload, LOOP_FORWARD, LOOP_PHASE_ALWAYS,
                         LOOP_PHASE_HELD)
import tsar  # noqa: E402
from tsar import (CTL_RELEASE, CTL_TRIGGER, CTL_SRC_CC, CTL_SRC_CHANNEL_AT,  # noqa: E402
                  CTL_SRC_POLY_AT)

REF_BPM = 125           # the reference tempo, sf2bank.py build's default
MAX_LAYERS = 4          # sf2bank.py build's default
MAX_ALTS = 16           # the most alternatives a cell lists (sfz.py's MAX_TURNS)
REST_RATE = 8000        # the rest sample's rate: any; it is one silent frame
VERBOSE = False


def vprint(*a):
    if VERBOSE:
        print(*a)


class ProgramSpec:
    """One program to build: `alts` the SF2 (bank, program) presets it is made
    of — the first the program itself, any others its round-robin or random
    alternatives (`mode` 1 or 2), None for a turn that sounds nothing — named
    `name`, at the MIDI address `midi` ((bank, program) or None). `weights`
    (random mode) the turns' chances, in any unit; None = equal. `label`
    names its instrument (slot 1) where that is not the name: an SFZ program
    named by its path is labelled by its last part (§7.3). `swing` is
    (volume swing, pan swing) for every instrument the program sounds through
    (record bytes 174 and 181) — what an SFZ's amp_random and pan_random
    become; None leaves them 0, as a SoundFont has nothing of the kind. A
    volume swing never goes past the instrument's full volume (Engine Spec
    §4.3), so the instrument's (byte 171) steps back by the swing's upper half
    and its attenuations are raised by as much (swing_room).
    `release` the (bank, program) preset sounded as a note is let go — an
    SFZ's release regions — built into the program as its RELEASE INSTRUMENT
    (in the auxiliary bin, after the program's layers; the IRel section,
    TAUD_FILE_FORMAT.md §9.22, with `release_flags` and `release_decay`).
    `controls` its controller layers, each a ControlSpec. `sources` the
    program's own source words (tsar.SourceBytes: an EXS24 file's own blocks,
    an SFZ file's curves), its ISrc entries at slot 0."""
    __slots__ = ('name', 'alts', 'mode', 'midi', 'drum', 'label', 'weights', 'swing',
                 'release', 'release_flags', 'release_decay', 'controls', 'sources')

    def __init__(self, name, alts, mode=0, midi=None, drum=None, label=None, weights=None,
                 swing=None, release=None, release_flags=0, release_decay=0,
                 controls=(), sources=()):
        self.name, self.alts, self.mode, self.midi, self.drum = name, alts, mode, midi, drum
        self.label, self.weights, self.swing = label, weights, swing
        self.release, self.release_flags, self.release_decay = release, release_flags, release_decay
        self.controls, self.sources = list(controls), list(sources)


class ControlSpec:
    """One controller layer of a program (TAUD_SOUND_ARCHIVE.md §7.10): `alts`
    and `mode`/`weights` as a ProgramSpec's (its own turns), `how`
    (tsar.CTL_NOTE, CTL_RELEASE, CTL_MOVE), `conds` [(source, number, lo,
    hi)] (source | tsar.CTL_TRIGGER for a move that sounds it), and for a
    release layer its IRel-style `flags` and `decay`; `label` its name."""
    __slots__ = ('alts', 'mode', 'weights', 'how', 'conds', 'flags', 'decay', 'label')

    def __init__(self, alts, how, conds, mode=0, weights=None, flags=0, decay=0, label=''):
        self.alts, self.how, self.conds, self.mode, self.weights = alts, how, conds, mode, weights
        self.flags, self.decay, self.label = flags, decay, label


def control_label(how, conds):
    """A controller layer's name after its program's: '(CC 64 64…127)',
    '(release, CC 64 0…63)', '(on CC 64 64…127)'."""
    words = []
    for src, num, lo, hi in conds:
        what = {CTL_SRC_CC: f"CC {num}", CTL_SRC_CHANNEL_AT: "aftertouch",
                CTL_SRC_POLY_AT: "key aftertouch"}.get(src & 0x7F, f"source {src & 0x7F}")
        words.append(("on " if src & CTL_TRIGGER else "") + f"{what} {lo}\u2026{hi}")
    return "(" + ", ".join((["release"] if how == CTL_RELEASE else []) + words) + ")"


def preset_controls(p, label=None):
    """A reader's Preset `p`'s controller layers (its `ctl`) as ControlSpecs,
    named after `label` (default: the preset's own name's last part)."""
    base = label or p.name.rsplit('/', 1)[-1]
    out = []
    for c in p.ctl:
        out.append(ControlSpec([(q.bank, q.program) if q is not None else None
                                for q in [c.head] + c.head.alts],
                               c.how, c.conds, mode=c.head.mode, weights=c.head.weights,
                               flags=c.flags, decay=c.decay,
                               label=f"{base} {control_label(c.how, c.conds)}"))
    return out


def preset_key(bank, prog):
    """sf2bank.py build's key: anything from bank 128 IS a drum kit."""
    return ('d', prog) if bank == 128 else ('m', bank, prog)


_GRID = None


def full_grid():
    """sf2bank.py build's uniform histogram: every key at every volume."""
    global _GRID
    if _GRID is None:
        _GRID = {(key_to_noteval(k), vol): 1 for k in range(128) for vol in range(256)}
    return _GRID


def fade_seconds(z):
    """midi2taud _zone_fadeout's time, before it becomes ticks; None where the
    zone's envelope has its release (midi2taud _holds), and it has no fade."""
    return None if _holds(z) else tsar.f32(max(0.02, _RELEASE_FADE_SCALE * z.env_release))


def fade_at_ref(sec):
    """The fadeout a record or a patch is written with, `sec` as fade_seconds has it."""
    return 0 if sec is None else tsar.fade_stored(sec, REF_BPM)


def make_imid(zones):
    """The IMid payload of a preset's RAW zones: each key's note-volume axis
    (midi2taud _preset_vel_axes, VelAxis.fwd) and the exclusive classes."""
    axes = _preset_vel_axes(zones)
    curves, at, key_curve = [], {}, []
    for ax in axes:
        k = at.get(id(ax))
        if k is None:
            k = at[id(ax)] = len(curves)
            curves.append(ax.fwd)
        key_curve.append(k)
    chokes = []
    if any(getattr(z, 'excl_class', 0) for z in zones):
        c = lambda v: max(0, min(127, int(v)))  # noqa: E731
        chokes = [(c(z.keylo), c(z.keyhi), c(z.vello), c(z.velhi), int(z.excl_class) & 0xFFFF)
                  for z in zones]
    return tsar.encode_imid(curves, key_curve, chokes)


def _extra_of(z, fadeout):
    """The 'x' block midi2taud's Patch.to_ixmp_dict writes for zone `z`."""
    sf_s, cut_s, res_s, _ = _zone_filter_sf(z)
    return {'fadeout': fadeout, 'filter_sf_mode': sf_s, 'default_cutoff': cut_s,
            'default_resonance': res_s, 'initial_attenuation': atten_cb_to_octet(z.atten_cb)}


# ── An 8-bit sample brought to full scale (TAUD_SOUND_ARCHIVE.md §8.1) ──────
# Before its top byte is taken a sample is raised to full scale, and every
# record and patch that plays it has its initial attenuation lowered by as
# much: the program sounds at its source's level, its samples with every bit
# 8 bits have. core/format/sample-gain.js is the same rule (minifying an
# archive); tsar.test.js "the gain rule" runs both. Gains count
# eighths of a decibel, which the decibel octet table holds exactly.

OCTET_UNITY = 159

try:
    import numpy as _np
except ImportError:            # the pure-Python path gives the same bytes
    _np = None


def octet_eighths(o):
    """An attenuation octet's level in eighths of a decibel (File Format
    §7.10); octet 0, the unset sentinel, is unity."""
    if o == 0:
        return 0
    if o >= 232:
        return 192 - 4 * (255 - o)
    if o >= 208:
        return 96 - 2 * (231 - o)
    if o >= 112:
        return 48 - (207 - o)
    if o >= 88:
        return -48 - 2 * (111 - o)
    if o >= 64:
        return -96 - 4 * (87 - o)
    if o >= 2:
        return -192 - 8 * (63 - o)
    return -688


@functools.lru_cache(maxsize=None)
def nearest_octet(e):
    """The octet (1…255) nearest a level in eighths; a tie goes to the louder."""
    best, best_d = 1, None
    for o in range(1, 256):
        d = abs(octet_eighths(o) - e)
        if best_d is None or d <= best_d:
            best, best_d = o, d
    return best


def _miss(o, g):
    e = octet_eighths(o) - g
    return abs(octet_eighths(nearest_octet(e)) - e)


def gain_of(g):
    """The linear amplitude of `g` eighths of a decibel."""
    return 10.0 ** (g / 160.0)


def normal_gain(peak, octets):
    """The gain in eighths of a decibel a sample whose largest 16-bit
    magnitude is `peak` is raised by before its top byte is taken: of the
    eight largest that keep the peak within 32767, the one that leaves the
    fewest eighths untaken back over the players' `octets` (each counted
    once); a tie goes to the larger. 0 for silence or a peak within an eighth."""
    if not peak > 0:
        return 0
    room = math.floor(160.0 * math.log10(32767.0 / peak))
    while room > 0 and peak * gain_of(room) > 32767:
        room -= 1
    if room < 1:
        return 0
    os_ = sorted({OCTET_UNITY if o == 0 else o for o in octets})
    best, best_miss = room, None
    for g in range(room, max(1, room - 7) - 1, -1):
        m = sum(_miss(o, g) for o in os_)
        if best_miss is None or m < best_miss:
            best, best_miss = g, m
    return best


def lowered(octet, g):
    """A player's attenuation octet once its sample is raised by `g` eighths."""
    if g == 0:
        return octet
    return nearest_octet(octet_eighths(OCTET_UNITY if octet == 0 else octet) - g)


def swing_room(swing):
    """(instrument volume, eighths of a decibel) that leave a volume swing of
    0…255 its upper half: the largest volume (1 + swing/255) times which is
    still full, and what the attenuations are raised by for it."""
    if not swing:
        return 255, 0
    igv = 255 * 255 // (255 + swing)
    return igv, round(160.0 * math.log10(255 / igv))


def raised_bytes(chans, g):
    """16-bit channels (array('h')) raised by `g` eighths — half away from
    zero, held to 16 bits — as their top bytes (unsigned, $80 the zero)."""
    if g == 0:
        return [unsigned8(c.tobytes(), True, True) for c in chans]
    k = gain_of(g)
    out = []
    if _np is not None:            # the same arithmetic, binary64 elementwise
        for c in chans:
            v = _np.frombuffer(c, dtype=_np.int16).astype(_np.float64) * k
            r = _np.where(v >= 0, _np.floor(v + 0.5), -_np.floor(-v + 0.5))
            r = _np.clip(r, -32768, 32767).astype(_np.int32)
            out.append((((r >> 8) + 128) & 0xFF).astype(_np.uint8).tobytes())
        return out
    for c in chans:
        b = bytearray(len(c))
        for i, x in enumerate(c):
            v = x * k
            r = math.floor(v + 0.5) if v >= 0 else -math.floor(-v + 0.5)
            r = 32767 if r > 32767 else (-32768 if r < -32768 else r)
            b[i] = ((r >> 8) + 128) & 0xFF
        out.append(bytes(b))
    return out


def _sections(project_data):
    """build_project_data's block → [(fourcc, payload)]."""
    out, p = [], 16
    while p + 8 <= len(project_data):
        (n,) = struct.unpack_from('<I', project_data, p + 4)
        out.append((project_data[p:p + 4], project_data[p + 8:p + 8 + n]))
        p += 8 + n
    return out


def repeats(weights, cap=MAX_ALTS, droppable=None):
    """Whole counts whose shares come nearest `weights`' (each at least 1, at
    most `cap` in all): how many times a cell lists each alternative, since
    the engine draws among the listed ones evenly (§9.11). Equal weights ->
    all 1; 1 : 3 -> [1, 3]. An alternative marked in `droppable` (a REST)
    may get 0 where its share is nearer none than one listing: a sliver of
    the random range no region covers (`hirand=0.500` beside `lorand=0.501`,
    a 0.1 % chance of silence in an SFZ player) must not become one turn in
    seventeen. A sounding alternative is never dropped."""
    n, total = len(weights), float(sum(weights))
    w = [x / total for x in weights]
    floor = [0 if droppable and droppable[i] else 1 for i in range(n)]
    best = None
    for t in range(n, max(n, cap) + 1):
        c = [max(f, round(x * t)) for x, f in zip(w, floor)]
        err = max(abs(ci / sum(c) - x) for ci, x in zip(c, w))
        if best is None or err < best[0] - 1e-12:
            best = (err, c)
        if err < 0.01:
            break
    return best[1]


def layer_cells(members):
    """One layer of every turn (None where a turn has no such layer) cut into
    CELLS: the key x volume rectangles between every boundary any turn's
    patches have. -> [(rect, (patch or None per turn))] for every cell some
    turn plays in, in key then volume order. A layer's patches are disjoint,
    so each turn has at most one patch in a cell."""
    ks, vs = set(), set()
    for m in members:
        for p in (m.patches if m is not None else ()):
            ks |= {p.rect[0], p.rect[1] + 1}
            vs |= {p.rect[2], p.rect[3] + 1}
    ks, vs = sorted(ks), sorted(vs)
    ki, vi = {k: i for i, k in enumerate(ks)}, {v: i for i, v in enumerate(vs)}
    grid = {}
    for t, m in enumerate(members):
        for p in (m.patches if m is not None else ()):
            for i in range(ki[p.rect[0]], ki[p.rect[1] + 1]):
                for j in range(vi[p.rect[2]], vi[p.rect[3] + 1]):
                    grid.setdefault((i, j), [None] * len(members))[t] = p
    return [((ks[i], ks[i + 1] - 1, vs[j], vs[j + 1] - 1), tuple(grid[(i, j)]))
            for i, j in sorted(grid)]


def merge_turns(turn_layers):
    """The turns' layers as ONE program's: layer L of the program is layer L
    of every turn that has one (a turn without plays a rest there), carried
    by the first such turn's instrument, which keeps its record and its
    canonical; its patch list becomes every patch any turn plays on it (its
    meta rectangle, its share of the pool, the loops the pool is fitted to).
    -> (layers, {id(layer): its cells})."""
    width = max(len(ls) for ls in turn_layers)
    layers, cells = [], {}
    for li in range(width):
        members = [ls[li] if li < len(ls) else None for ls in turn_layers]
        carrier = next(m for m in members if m is not None)
        cs = layer_cells(members)
        if not cs:
            continue
        carrier.patches = list({id(p): p for _, turn in cs for p in turn if p is not None}.values())
        layers.append(carrier)
        cells[id(carrier)] = cs
    return layers, cells


def _shape(d):
    """A patch dict without its rectangle: what two cells must share to merge."""
    return json.dumps({k: v for k, v in d.items()
                       if k not in ('pitch_start', 'pitch_end', 'volume_start', 'volume_end')},
                      sort_keys=True)


def cell_alternatives(turn, mode, weights):
    """A cell's turns (patch dicts, None for a rest) -> the list a trigger
    there takes its turns among. Round robin: the turns' shortest period (a
    region every turn plays is one patch, played every time; two of a
    six-turn cycle alternating stay two). Random: equal alternatives merged,
    their weights summed, then each listed as often as its share asks
    (repeats). A cell left with nothing but a rest lists nothing."""
    shapes = [None if d is None else _shape(d) for d in turn]
    if mode == 1:
        n = len(turn)
        per = next(q for q in range(1, n + 1)
                   if n % q == 0 and all(shapes[i] == shapes[i % q] for i in range(n)))
        out = list(turn[:per])
    else:
        w = list(weights) if weights else [1.0] * len(turn)
        order, total = [], {}
        for d, sh, x in zip(turn, shapes, w):
            if sh not in total:
                order.append((sh, d))
                total[sh] = 0.0
            total[sh] += x
        counts = repeats([total[sh] for sh, _ in order],
                         droppable=[d is None for _, d in order]) if len(order) > 1 else [1]
        out = [d for (sh, d), c in zip(order, counts) for _ in range(c)]
    return [] if all(d is None for d in out) else out


def rest_patch(rect, ptr):
    """A turn that sounds nothing: one frame of the pool's silence, under a
    volume envelope held at zero, so the trigger takes its turn and nothing
    is heard (§9.11)."""
    return {'pitch_start': rect[0], 'pitch_end': rect[1],
            'volume_start': rect[2], 'volume_end': rect[3],
            'sample_ptr': ptr, 'sample_length': 1, 'play_start': 0,
            'loop_start': 0, 'loop_end': 0, 'sampling_rate': REST_RATE,
            'sample_detune': 0, 'loop_mode': 0, 'default_pan': 0xFF,
            'default_note_volume': 0, 'vibrato_speed': 0, 'vibrato_sweep': 0,
            'vibrato_depth': 0, 'vibrato_rate': 0, 'vibrato_waveform': 0xFF,
            'vol_env': {'loop': 1 << 13, 'sustain': 0, 'nodes': [(0, 0)]}}


def merged_runs(cells):
    """Cells with their alternatives -> the fewest rectangles: runs along the
    keys within each volume band, then runs of bands with the same runs.
    -> [(rect, alternatives)] in key then volume order."""
    sig = lambda alts: tuple(None if d is None else _shape(d) for d in alts)  # noqa: E731
    bands = {}
    for rect, alts in cells:
        bands.setdefault((rect[2], rect[3]), []).append((rect[0], rect[1], alts))
    rows = []
    for (v0, v1), cs in sorted(bands.items()):
        cs.sort(key=lambda c: c[0])
        row = []
        for k0, k1, alts in cs:
            if row and row[-1][1] + 1 == k0 and sig(row[-1][2]) == sig(alts):
                row[-1][1] = k1
            else:
                row.append([k0, k1, alts])
        rows.append((v0, v1, row))
    last, runs = {}, []
    for v0, v1, row in rows:
        for k0, k1, alts in row:
            key = (k0, k1, sig(alts))
            o = last.get(key)
            if o is not None and o[1] + 1 == v0:
                o[1] = v1               # the band above continues this run
            else:
                last[key] = o = [v0, v1, k0, k1, alts]
                runs.append(o)
    return sorted((((k0, k1, v0, v1), alts) for v0, v1, k0, k1, alts in runs),
                  key=lambda r: (r[0][0], r[0][2]))


def zone_source(z):
    """The ISrc entry's zone (tsar.encode_isrc) of zone `z`: a reader's own
    words (tsar.SourceBytes) as they are; an SF2 zone what the font says,
    less the generators that name its own records (instrument, sampleID)."""
    src = z.src
    if isinstance(src, tsar.SourceBytes):
        return src
    drop = (GEN_INSTRUMENT, GEN_SAMPLEID)
    return {'igen': {k: v for k, v in src['igen'].items() if k not in drop},
            'pgen': {k: v for k, v in src['pgen'].items() if k not in drop},
            'imod': src['imod'], 'pmod': src['pmod'],
            'key': src['key'], 'correction': src['correction']}


def control_layers(spec, presets, ckeys, layer_insts, meta_records, slot_name, cells, cellmode):
    """The program's controller layers (spec.controls; `ckeys` their turns'
    preset keys) laid into the auxiliary bin after everything the program's
    own instruments take — each its layers, then its own instrument — and
    added to `layer_insts`, `meta_records` and `slot_name` (allocate_slots'
    shapes), their turns' cells to `cells`/`cellmode`. -> [(slot, ControlSpec)]
    for ICtl. A layer that would pass $3FF is left out, with a warning."""
    if not spec.controls:
        return []
    chosen, order, made = {}, [], []
    for c, ks in zip(spec.controls, ckeys):
        lead = next((k for k in ks if k is not None), None)
        if lead is None or not presets.get(lead, (None, []))[1]:
            continue
        layers = presets[lead][1]
        if len(ks) > 1:
            layers, cs = merge_turns([presets[k][1] if k is not None else [] for k in ks])
            for i in cs:
                cellmode[i] = (c.mode, c.weights)
            cells.update(cs)
        if not layers:
            continue
        key = ('ctl', len(order))
        chosen[key] = (c.label, layers)
        order.append(key)
        made.append(c)
    if not order:
        return []
    insts, metas, names, tops = allocate_slots(chosen, order)
    used = [ti.slot for ti in layer_insts] + [m[0] for m in meta_records] + [0xFF]
    nxt = max(used) + 1
    out = []
    for key, c in zip(order, made):
        top = tops.get(key, 0)
        if not top:
            continue
        meta = next((m for m in metas if m[0] == top), None)
        mine = [ti for ti in insts if (ti.slot in {ls for ls, _ in meta[2]} if meta else ti.slot == top)]
        if nxt + len(mine) - (0 if meta else 1) > 0x3FF:
            print(f"warning: {spec.name}: the auxiliary bin is full, controller layer "
                  f"{control_label(c.how, c.conds)} left out")
            break
        renum = {}
        if meta:
            for ti in mine:
                renum[ti.slot] = nxt
                nxt += 1
        renum[top] = nxt
        nxt += 1
        for ti in mine:
            # every zone a patch, the record's own too: a layer sounds only
            # where its zones are, and its patches say where (spec §7.10)
            ti.is_meta_layer = True
            name = names.pop(ti.slot)
            ti.slot = renum[ti.slot]
            slot_name[ti.slot] = name
            layer_insts.append(ti)
        if meta:
            names.pop(top)
            meta_records.append((renum[top], meta[1], [(renum[ls], r) for ls, r in meta[2]]))
        slot_name[renum[top]] = c.label
        out.append((renum[top], c))
    return out


def build_program(sf, spec, writer, max_layers=MAX_LAYERS, bits=8, progress=None):
    """Build `spec` into `writer`, its samples unfitted (8- or 16-bit);
    `progress(k, count)` before each of its samples is read (the writer's).
    -> the program's number, or None when the preset has nothing that
    plays."""
    keys = [None if a is None else preset_key(*a) for a in spec.alts]
    lead = keys[0]
    res = resolve_preset(sf, lead, None) if lead is not None else None
    if res is None:
        print(f"warning: {spec.name}: no such preset")
        return None
    zones = list(res[1])
    for k in keys[1:]:
        r = resolve_preset(sf, k, None) if k is not None else None
        if r is not None:
            zones += list(r[1])           # every turn's keys have their curves and chokes
    imid = make_imid(zones)
    grid = full_grid()
    rkey = preset_key(*spec.release) if spec.release is not None else None
    ckeys = [[None if a is None else preset_key(*a) for a in c.alts] for c in spec.controls]
    built = list(dict.fromkeys([k for k in keys if k is not None] + ([rkey] if rkey else [])
                               + [k for ks in ckeys for k in ks if k is not None]))
    presets = build_presets(sf, built, {k: grid for k in built}, None, {}, max_layers,
                            False, True)
    name0, layers0 = presets[lead]
    turned = len(keys) > 1
    # Alternatives: every turn's layers merged, layer by layer, into cells
    # whose turns are listed patch by patch (merge_turns). Nothing a turn
    # plays is left out.
    cells = {}
    cellmode = {}          # id(layer) → (mode, weights) of the turns its cells list
    if turned:
        layers0, cells = merge_turns([presets[k][1] if k is not None else [] for k in keys])
        for i in cells:
            cellmode[i] = (spec.mode, spec.weights)
    if not layers0:
        print(f"warning: {spec.name}: nothing in it plays")
        return None

    chosen = {lead: (name0, layers0)}
    if rkey is not None and presets.get(rkey, (None, []))[1]:
        chosen[rkey] = presets[rkey]
    else:
        rkey = None
    layer_insts, meta_records, slot_name, note_slot = allocate_slots(chosen, list(chosen))
    rel_slot = 0
    if rkey is not None:
        # The release instrument is no note's to strike: it goes to the
        # auxiliary bin, after every layer (a layered one, record and all).
        rel_slot = max([0xFF] + [ti.slot for ti in layer_insts]) + 1
        top = note_slot[rkey]
        if any(m[0] == top for m in meta_records):
            meta_records = [(rel_slot, n, l) if s == top else (s, n, l) for s, n, l in meta_records]
        else:
            for ti in layer_insts:
                if ti.slot == top:
                    ti.slot = rel_slot
        slot_name[rel_slot] = slot_name.pop(top)
    # What the program's own instruments play: its pool size counts these alone.
    own_pool, own_loops = set(), {}
    own_insts = {id(ti) for ti in layer_insts}
    for ti in layer_insts:
        for p in ti.patches:
            own_pool.add(id(p.ms))
            if p.loop_mode and p.loop_end - p.loop_start >= 2:
                own_loops.setdefault(id(p.ms), set()).add((p.loop_start, p.loop_end))
    ictl = control_layers(spec, presets, ckeys, layer_insts, meta_records, slot_name,
                          cells, cellmode)
    pool, seen = [], set()
    for ti in layer_insts:
        for p in ti.patches:
            if id(p.ms) not in seen:
                seen.add(id(p.ms))
                pool.append(p.ms)
    # An 8-bit archive's samples are read at 16 bits and brought to full
    # scale as the writer takes them (normal_gain, spec §8.1).
    vpool, image, spans = build_sample_inst_bin(sf, pool, layer_insts, meta_records, None,
                                                REF_BPM, fit=False, bits=16)
    # What the program takes in a Taud pool once an import has capped its
    # samples (samplefit.capped_frames, before any pool step): the index's
    # pool size (spec §4.1). The loops are the ones the fit keeps whole.
    # A controller layer's samples are not imported: they cost nothing.
    fitted = sum(capped_frames(len(ms.data), ms.rate, ms.loop_native, own_loops.get(id(ms), ()), True)
                 * (2 if ms.data_r else 1) for ms in pool if id(ms) in own_pool)
    rest_ptr, rest_counted = None, False

    def rest_at(own):
        """The pool address of the rest's silent frame, laid after the pool;
        counted in the pool size once one of the program's `own`
        instruments (not a controller layer) plays it."""
        nonlocal rest_ptr, fitted, rest_counted
        if rest_ptr is None:
            rest_ptr = vpool.size            # a LazyPool: no len() (midi2taud.py)
            vpool.append(0)
            spans.append((rest_ptr, 1, 1, REST_RATE, '(rest)'))
        if own and not rest_counted:
            rest_counted = True
            fitted += 1
        return rest_ptr

    igeo, isrc, ilup = [], [], []

    def crossfade(slot, patch, ms, zone, loop_start, loop_end, fields):
        """An ILup entry where `zone` crossfades its forward loop (its `xfade`:
        frames, equal power). `fields` are the record's or patch's sixteen-bit fields as they
        stand in the program, which the entry's guard covers: pointer, length,
        play start, loop start, loop end, loop mode. A loop that holds only
        until the release (the sustain bit) is a *held only* loop: the sound
        plays on past it after the release, as the record's own does."""
        xf = getattr(zone, 'xfade', None)
        mode = fields[5]
        if xf is None or not xf[0] or (mode & 3) != 1 or loop_end - loop_start < 2 \
                or ms.synth_loop is not None:
            return
        ilup.append({'inst': slot, 'patch': patch, 'guard': loops_guard(*fields),
                     'length': len(ms.data), 'play_start': 0,
                     'loops': [(loop_start, loop_end, LOOP_FORWARD,
                                LOOP_PHASE_HELD if mode & 4 else LOOP_PHASE_ALWAYS, 0,
                                min(xf[0], 0xFFFF), bool(xf[1]))]})

    def geometry(slot, patch, ms, loop_start, loop_end, zone, fields=None):
        """An IGeo entry where `ms` is longer or faster than 16 bits say, the
        ISrc entry of `zone`, and its loop's ILup entry, for record or patch
        `patch` of `slot`; `fields` as crossfade() has them."""
        if fields is not None:
            crossfade(slot, patch, ms, zone, loop_start, loop_end, fields)
        if tsar.needs_geometry(len(ms.data), 0, loop_start, loop_end, ms.rate):
            igeo.append((slot, patch, len(ms.data), 0, loop_start, loop_end, ms.rate))
        if zone is not None and getattr(zone, 'src', None) is not None:
            isrc.append((slot, patch, zone_source(zone)))

    def patch_fields(d):
        return (d['sample_ptr'], d['sample_length'], d['play_start'], d['loop_start'],
                d['loop_end'], d['loop_mode'])

    swing_igv, raise_by = swing_room(spec.swing[0] if spec.swing is not None else 0)

    def patch_dict(q, canon, csec, rect=None):
        """Patch `q` as Ixmp writes it under `canon`, its fade and its vibrato
        carried for any tempo. -> (dict, its release in seconds or None, its
        vibrato's (Hz, delay) or None)."""
        d = q.to_ixmp_dict(canon, REF_BPM, None)
        sources[id(d)] = q
        if rect is not None:
            d['pitch_start'], d['pitch_end'], d['volume_start'], d['volume_end'] = rect
        sec = fade_seconds(q.zone)
        if 'extra' in d:
            d['extra']['fadeout'] = fade_at_ref(sec)
        elif sec != csec:
            d['extra'] = _extra_of(q.zone, fade_at_ref(sec))
        if raise_by and 'extra' in d:
            d['extra'] = dict(d['extra'], initial_attenuation=lowered(d['extra']['initial_attenuation'], -raise_by))
        return d, (sec if 'extra' in d else None), vib_times(q.zone, d)

    def vib_times(z, d=None):
        """The (Hz, delay) an IVbt entry keeps for zone `z`'s auto-vibrato —
        for a patch `d`, only where it overrides the record's."""
        if _zone_vibrato(z, REF_BPM) is None:
            return None
        if d is not None and d.get('vibrato_waveform', 0xFF) == 0xFF:
            return None
        return tsar.f32(z.vib_hz), tsar.f32(z.vib_delay)

    ixmp, ifdt, ifld, ivbt, records = {}, [], [], [], {}
    sources = {}           # id(patch dict) → the Patch it was made from
    rec_fade = {}          # slot → (its canonical zone, its fade in seconds)
    for ti in layer_insts:
        if not ti.usable:
            continue
        canon = ti.canonical
        csec = fade_seconds(canon.zone)
        rec_fade[ti.slot] = (canon.zone, csec)
        base = ti.slot * 256
        rb = image[base:base + 256]
        geometry(ti.slot, tsar.FADE_RECORD, canon.ms, canon.loop_start, canon.loop_end, canon.zone,
                 (struct.unpack_from('<I', rb, 0)[0], struct.unpack_from('<H', rb, 4)[0],
                  struct.unpack_from('<H', rb, 8)[0], struct.unpack_from('<H', rb, 10)[0],
                  struct.unpack_from('<H', rb, 12)[0], rb[14]))
        fo = fade_at_ref(csec)
        image[base + 172] = fo & 0xFF
        image[base + 173] = (image[base + 173] & 0xF0) | ((fo >> 8) & 0x0F)
        if csec is not None:
            ifdt.append((ti.slot, tsar.FADE_RECORD, csec))
        vt = vib_times(canon.zone)
        if vt is not None:
            ivbt.append((ti.slot, tsar.FADE_RECORD) + vt)
        if spec.swing is not None:
            image[base + 174], image[base + 181] = spec.swing
            if raise_by:
                image[base + 171], image[base + 251] = swing_igv, lowered(image[base + 251], -raise_by)
        out = []
        tmode, tweights = cellmode.get(id(ti), (0, None))
        if id(ti) in cells:
            # Each cell's turns as patch dicts, the cells merged where they
            # agree, each cell's alternatives listed together (§9.11).
            secs, vibs = {}, {}
            listed = []
            for rect, turn in cells.get(id(ti), []):
                ds = []
                for q in turn:
                    if q is None:
                        ds.append(None)
                    else:
                        d, sec, vt = patch_dict(q, canon, csec, rect)
                        secs[id(d)], vibs[id(d)] = sec, vt
                        ds.append(d)
                listed.append((rect, cell_alternatives(ds, tmode, tweights)))
            for rect, alts in merged_runs([c for c in listed if c[1]]):
                for d in alts:
                    if d is None:
                        d = rest_patch(rect, rest_at(id(ti) in own_insts))
                    else:
                        sec, vt, q = secs[id(d)], vibs[id(d)], sources[id(d)]
                        d = dict(d)
                        d['pitch_start'], d['pitch_end'], d['volume_start'], d['volume_end'] = rect
                        if sec is not None:
                            ifdt.append((ti.slot, len(out), sec))
                        if vt is not None:
                            ivbt.append((ti.slot, len(out)) + vt)
                        geometry(ti.slot, len(out), q.ms, q.loop_start, q.loop_end, q.zone, patch_fields(d))
                    out.append(d)
            turns = any(len(alts) > 1 for _, alts in listed)
        else:
            turns = False
            if ti.is_meta_layer:
                emitted = ti.patches
            else:          # midi2taud build_ixmp's rule for a standalone instrument
                emitted = [p for p in ti.patches
                           if p is not canon or (p.ms.stereo and p.ms.data_r)]
            # A standalone instrument's canonical is emitted only to carry its
            # second channel (midi2taud build_ixmp): folded, it is the record's
            # own sound again, and IFld (spec §7.6) tells an import to drop it.
            stereo_only = not ti.is_meta_layer
            for p in emitted:
                d, sec, vt = patch_dict(p, canon, csec)
                if sec is not None:
                    ifdt.append((ti.slot, len(out), sec))
                if vt is not None:
                    ivbt.append((ti.slot, len(out)) + vt)
                if stereo_only and p is canon:
                    ifld.append((ti.slot, len(out)))
                geometry(ti.slot, len(out), p.ms, p.loop_start, p.loop_end, p.zone, patch_fields(d))
                out.append(d)
        if out:
            ixmp[ti.slot] = {'mode': tmode, 'patches': out} if turns else out
        records[ti.slot] = bytes(image[base:base + 256])
    for meta_slot, _n, _l in meta_records:
        base = meta_slot * 256
        records[meta_slot] = bytes(image[base:base + 256])
    if 1 not in records:
        print(f"warning: {spec.name}: nothing in it plays")
        return None

    # SNam names the program's own pool (a controller layer's samples are
    # named in the archive's sample index, tsSI): what it was without them
    inst_names, smp_names = build_inst_names(slot_name, [ms for ms in pool if id(ms) in own_pool])
    inst_names[1] = spec.label or spec.name
    irel = None
    if rel_slot:
        inst_names[rel_slot] = f"{inst_names[1]} (release)"
        guard = tsar.release_guard(inst_names[1].encode('utf-8', 'replace'),
                                   inst_names[rel_slot].encode('utf-8', 'replace'))
        irel = tsar.encode_irel([(1, rel_slot, spec.release_flags, spec.release_decay, guard)])
    for slot, c in ictl:
        inst_names[slot] = c.label or f"{inst_names[1]} {control_label(c.how, c.conds)}"
    for src in spec.sources:
        isrc.append((tsar.ISRC_PROGRAM, tsar.FADE_RECORD, src))
    norm = Normaliser(records, ixmp, spans) if bits == 8 else None

    def sections():
        if norm is not None:
            ifdt.extend(norm.apply(rec_fade))
        out = _sections(build_project_data(instrument_names=inst_names,
                                           sample_names=smp_names,
                                           ixmp_patches=ixmp or None))
        out += [(b'IFdt', tsar.encode_ifdt(ifdt)), (b'IMid', imid)]
        if irel is not None:
            out.append((b'IRel', irel))
        if ictl:
            out.append((b'ICtl', tsar.encode_ictl(
                [(1, slot, c.how, c.flags, c.decay, c.conds) for slot, c in ictl])))
        if ivbt:
            out.append((b'IVbt', tsar.encode_ivbt(ivbt)))
        if ifld:
            out.append((b'IFld', tsar.encode_ifld(ifld)))
        if igeo:
            out.append((b'IGeo', tsar.encode_igeo(igeo)))
        if isrc:
            out.append((b'ISrc', tsar.encode_isrc(isrc)))
        if ilup:
            out.append((b'ILup', encode_ilup_payload(ilup)))
        return out
    bank, program = spec.midi if spec.midi is not None else (tsar.NO_BANK, tsar.NO_PROGRAM)
    drum = spec.drum if spec.drum is not None else lead[0] == 'd'
    return writer.add_program(spec.name, (lambda: records), vpool, spans,
                              sections, bank=bank, program=program,
                              flags=tsar.FLAG_DRUM_KIT if drum else 0, pool_size=fitted,
                              quantise=norm.quantise if norm is not None
                              else (lambda _a, chans: list(chans)), progress=progress)


class Normaliser:
    """A program's samples brought to full scale as the writer takes them
    (normal_gain, spec §8.1), and its records' and patches' attenuation
    lowered by as much once it has (apply). `records` {slot: 256 bytes},
    `ixmp` {slot: [patch dict] or {'mode', 'patches'}} — rewritten in place;
    `spans` the virtual pool's [(address, frames, channels, rate, name)]."""

    def __init__(self, records, ixmp, spans):
        self.records, self.ixmp = records, ixmp
        self.spans = sorted((a, a + f * c) for a, f, c, _r, _n in spans)
        self.starts = [a for a, _e in self.spans]
        self.gains = {}                  # span address → eighths (None: silent)
        self.octets = {}                 # span address → its players' octets
        for slot, r in records.items():
            if (r[3] & 0x80) == 0 and struct.unpack_from('<H', r, 4)[0] > 0:
                self._player(struct.unpack_from('<I', r, 0)[0], r[251])
        for slot, e in ixmp.items():
            for d in (e['patches'] if isinstance(e, dict) else e):
                rec = records.get(slot)
                own = d['extra']['initial_attenuation'] if 'extra' in d else (rec[251] if rec else 0)
                self._player(d['sample_ptr'], own)

    def span_of(self, ptr):
        import bisect
        i = bisect.bisect_right(self.starts, ptr) - 1
        if i >= 0 and ptr < self.spans[i][1]:
            return self.spans[i][0]
        return None

    def _player(self, ptr, octet):
        at = self.span_of(ptr)
        if at is not None:
            self.octets.setdefault(at, set()).add(octet)

    def quantise(self, addr, chans):
        """16-bit channels -> their 8-bit bytes, raised by the span's gain."""
        if _np is not None:
            peak = max((int(_np.abs(_np.frombuffer(c, dtype=_np.int16).astype(_np.int32)).max())
                        for c in chans if len(c)), default=0)
        else:
            peak = max((max(max(c), -min(c)) for c in chans if len(c)), default=0)
        g = normal_gain(peak, sorted(self.octets.get(addr, ()))) if peak else None
        self.gains[addr] = g
        return raised_bytes(chans, g or 0)

    def gain(self, ptr):
        at = self.span_of(ptr)
        return self.gains.get(at) if at is not None else None

    def apply(self, rec_fade):
        """Rewrite the records and patches; `rec_fade` {slot: (canonical
        zone, fade seconds or None)}. -> the IFdt entries the patches given an 'x'
        block of their own need: (slot, patch, seconds)."""
        old, new = {}, {}
        for slot, r in list(self.records.items()):
            old[slot] = r[251]
            if (r[3] & 0x80) != 0:
                continue
            g = self.gain(struct.unpack_from('<I', r, 0)[0])
            if g:
                b = bytearray(r)
                b[251] = lowered(r[251], g)
                self.records[slot] = bytes(b)
        for slot, r in self.records.items():
            new[slot] = r[251]
        fades = []
        for slot, e in self.ixmp.items():
            patches = e['patches'] if isinstance(e, dict) else e
            memo = {}
            for k, d in enumerate(patches):
                if id(d) not in memo:
                    memo[id(d)] = self._patch(d, old.get(slot, 0), new.get(slot, 0), rec_fade.get(slot))
                nd, given = memo[id(d)]
                patches[k] = nd
                if given:
                    if rec_fade[slot][1] is not None:
                        fades.append((slot, k, rec_fade[slot][1]))
        return fades

    def _patch(self, d, rec_old, rec_new, fade):
        """Patch dict `d` as its sample's gain leaves it -> (dict, whether it
        was given an 'x' block of its own)."""
        g = self.gain(d['sample_ptr'])
        if g is None:                    # silent (a rest): what it inherits is no matter
            return d, False
        if 'extra' in d:
            if not g:
                return d, False
            nd = dict(d)
            nd['extra'] = dict(d['extra'], initial_attenuation=lowered(d['extra']['initial_attenuation'], g))
            return nd, False
        octet = lowered(rec_old, g)
        if octet == rec_new or fade is None:
            return d, False
        # it played its record's attenuation: an 'x' block of its own, the
        # record's fadeout, filter and attenuation with it (midi2taud's for
        # a zone like its canonical)
        zone, sec = fade
        nd = dict(d)
        nd['extra'] = dict(_extra_of(zone, fade_at_ref(sec)), initial_attenuation=octet)
        return nd, True


# ── The zone a reader compiles to ───────────────────────────────────────────
# An SF2 reader's zones are midi2taud's own (SFZone, the SoundFont's words up to
# the builder). Every other reader keeps its format's own words until it
# compiles a zone, and compiles it to THIS: midi2taud's "builder's zone", every
# quantity physical, nothing of SoundFont 2 in it.

ENV_MAX_SEC = 2.0 ** (8000 / 1200.0)    # a release so long a note-off barely touches it (a one-shot's)
ATT_SILENT_CB = 1440.0                   # 144 dB down: silence, as far as an attenuation goes


class Zone:
    """One zone as the Taud builder reads it (midi2taud, "The builder's zone"):
    keys, velocities, a sample (FileSample) and its window and loop, pitch,
    level, envelopes, filter, LFO — in seconds, cents, centibels and Hz. Its
    velocity law is `curve`, an AttCurve (centibels per velocity, the level's
    fall from its loudest), and the cutoff follows velocity by `fil_veltrack`
    cents at velocity 127. `src` is what the zone was compiled from
    (tsar.SourceBytes), which the program keeps in ISrc."""
    __slots__ = ('keylo', 'keyhi', 'vello', 'velhi', 'sample', 'a_start', 'a_end',
                 'loop_abs_start', 'loop_abs_end', 'modes', 'pair', 'stereo', 'rate', 'name',
                 'rootkey', 'tune_cents', 'scale', 'pan',
                 'env_delay', 'env_attack', 'env_hold', 'env_decay', 'env_sustain_cb',
                 'env_release', 'atten_cb', 'filter_fc', 'filter_q', 'fil_veltrack',
                 'm_delay', 'm_attack', 'm_hold', 'm_decay', 'm_sustain_pc', 'm_release',
                 'me2pitch', 'me2filt', 'vib_cents', 'vib_hz', 'vib_delay', 'excl_class',
                 'xfade', 'src', 'curve')

    def __init__(self, sample, keylo, keyhi, vello, velhi):
        self.keylo, self.keyhi, self.vello, self.velhi = keylo, keyhi, vello, velhi
        self.sample, self.rate, self.name = sample, sample.rate, sample.name
        self.a_start, self.a_end = 0, sample.frames
        self.loop_abs_start = self.loop_abs_end = 0
        self.modes, self.pair, self.stereo = 0, None, False
        self.rootkey, self.tune_cents, self.scale, self.pan = 60, 0.0, 100.0, None
        self.env_delay = self.env_attack = self.env_hold = self.env_decay = 0.0
        self.env_sustain_cb, self.env_release = 0.0, 0.0
        self.atten_cb, self.filter_fc, self.filter_q, self.fil_veltrack = 0.0, 13500.0, 0.0, 0.0
        self.m_delay = self.m_attack = self.m_hold = self.m_decay = self.m_release = 0.0
        self.m_sustain_pc, self.me2pitch, self.me2filt = 0.0, 0.0, 0.0
        self.vib_cents, self.vib_hz, self.vib_delay = 0.0, 0.0, 0.0
        self.excl_class, self.xfade, self.src = 0, None, None
        self.curve = FLAT_CURVE

    @property
    def vel_curve(self):
        return self.curve

    def atten_at(self, vel):
        return self.atten_cb + self.curve[vel - 1]

    def filter_at(self, vel):
        return self.filter_fc + self.fil_veltrack * vel / 127.0, self.me2filt

    @property
    def filter_varies(self):
        return bool(self.fil_veltrack) and self.filter_fc < 13500

    def env_seconds(self, **times):
        """Set envelope times (env_* or m_*), never below 0."""
        for k, v in times.items():
            setattr(self, k, max(0.0, v))


def att_curve(gain):
    """A velocity law as the builder's AttCurve: `gain(v)`, linear amplitude
    at velocity 1…127, as centibels below 1 (silence held at ATT_SILENT_CB)."""
    out = []
    for v in range(1, 128):
        g = gain(v)
        out.append(min(ATT_SILENT_CB, -200.0 * math.log10(g)) if g > 0 else ATT_SILENT_CB)
    return midi2taud.AttCurve(out)


FLAT_CURVE = midi2taud.AttCurve([0.0] * 127)


def cb_of_db(db):
    """Decibels of gain as the builder's attenuation (centibels below unity)."""
    return -10.0 * db


def abs_cents(hz):
    """A frequency as absolute cents (0 = 8.176 Hz, MIDI key 0), the builder's cutoff."""
    return 1200.0 * math.log2(max(hz, 1e-6) / 8.176)


class FileSample:
    """A channel of a sample file — maybe played backwards — as the builder
    reads a zone's sample: uid, name, rate, frames, read(start, n) (16-bit,
    silence outside the file), at(pos). Decoded when first read
    (samplefiles.Decoded)."""
    __slots__ = ('uid', 'name', 'rate', 'frames', 'info', 'chan', 'reverse', 'decoded')

    def read(self, start, n):
        import numpy as np
        d = self.decoded.channel(self.info, self.chan, self.reverse)
        out = np.zeros(max(0, n), dtype='<i2')
        a, b = max(0, start), min(self.frames, start + n)
        if a < b:
            out[a - start:b - start] = d[a:b]
        arr = array.array('h')
        arr.frombytes(out.tobytes())
        if sys.byteorder == 'big':
            arr.byteswap()
        return arr

    def at(self, pos):
        return (self.uid, pos)

    def readable(self, start, n):
        return max(0, n)                 # read() gives silence past the file's ends


class Samples:
    """The FileSamples of one conversion, one per (file, channel, direction)."""

    def __init__(self):
        import samplefiles
        self.decoded = samplefiles.Decoded()
        self.made = {}

    def get(self, info, chan, reverse=False, name=None):
        key = (info.path, chan, reverse)
        s = self.made.get(key)
        if s is None:
            s = FileSample()
            s.uid, s.info, s.chan, s.reverse = len(self.made), info, chan, reverse
            s.name = name or os.path.splitext(os.path.basename(info.path))[0]
            s.rate, s.frames, s.decoded = info.rate, info.frames, self.decoded
            self.made[key] = s
        return s


class Bank:
    """The soundfont model of a reader that is not SF2: `presets` {(bank,
    program): (name, [Zone])}, numbered as add() gives them (128 to a bank,
    bank 128 — a SoundFont's drums — left out), its zones' stereo pairs its
    own (a stereo file is one zone, `pair` set)."""

    def __init__(self):
        self.presets, self.samples, self._n = {}, Samples(), 0

    def add(self, name, zones):
        """A preset of `zones` named `name` -> its (bank, program)."""
        bank, prog = divmod(self._n, 128)
        if bank >= 128:
            bank += 1
        self._n += 1
        self.presets[(bank, prog)] = (name, zones)
        return bank, prog

    def stereo_zones(self, zones, keep_stereo=False):
        for z in zones:
            z.stereo = bool(keep_stereo and z.pair is not None)
        return zones

    def close(self):
        self.samples.decoded.clear()


# ── Bands, instruments, the report ───────────────────────────────────────────
# A source zone is cut into bands only where a Taud patch cannot follow it: its
# level along the KEYS (a key scaling, key crossfades), and its envelope times
# and pitch along the VELOCITIES. Its level along the velocities is the zone's
# own curve, which the note volume plays.
BAND_DB = 1.5        # a key band's gain moves at most this far (dB) …
BAND_TIME = 0.25     # … a velocity band's envelope times a quarter octave (~19 %)
BAND_CENTS = 8.0     # … and its pitch eight cents
MAX_BANDS = 8        # per zone and axis: past it, the tolerances widen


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
    a = first = None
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


# IRel's flags (TAUD_FILE_FORMAT.md §9.22): KEY = sounds as the key lifts, the
# pedal notwithstanding; LIVE = no release after a note already silent.
REL_KEY, REL_LIVE = 0x0001, 0x0002
MAX_TURNS = 16       # alternatives kept per instrument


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


def left_out(gone):
    """The report's lines for what a conversion left out (Unsupported)."""
    report = [f"{n} {what}" for what, n in sorted(gone.notes.items())]
    if gone.opcodes:
        report.append("opcodes not converted (regions): " + ", ".join(
            f"{k} ({n})" for k, n in sorted(gone.opcodes.items())))
    return report


class Preset:
    """An instrument (or one articulation of it) as a reader gathers it:
    `zones` what its lead turn compiled to, `alts` the other turns (a Preset,
    or None for a turn that sounds nothing), `mode` 1 round robin / 2 random,
    `weights` the random turns' chances; `regions` what it was compiled from;
    `rel` its release instrument with `rel_flags` and `rel_decay`; `ctl` its
    controller layers (Control); `sources` its file's own source words
    (ProgramSpec.sources). `bank`, `program` and `midi` are the writer's to
    give."""
    __slots__ = ('name', 'zones', 'bank', 'program', 'alts', 'mode', 'midi', 'weights',
                 'regions', 'rel', 'rel_flags', 'rel_decay', 'ctl', 'sources')

    def __init__(self, name, zones):
        self.name, self.zones, self.alts, self.mode = name, zones, [], 0
        self.bank = self.program = self.midi = self.weights = None
        self.regions = []
        self.rel, self.rel_flags, self.rel_decay = None, 0, 0
        self.ctl, self.sources = [], []


class Control:
    """A reader's controller layer: `head` a Preset (with its own `alts`,
    `mode`, `weights`), sounded `how` under `conds` (ControlSpec's words),
    a release layer with `flags` and `decay`."""
    __slots__ = ('head', 'how', 'conds', 'flags', 'decay')

    def __init__(self, head, how, conds, flags=0, decay=0):
        self.head, self.how, self.conds, self.flags, self.decay = head, how, conds, flags, decay


def expand(presets):
    """Presets with their alternatives after each — the turns that sound
    something — then its release instrument, then its controller layers."""
    return [q for p in presets
            for q in [p] + (p.alts or []) + [p.rel]
            + [r for c in p.ctl for r in [c.head] + (c.head.alts or [])]
            if q is not None]


def read_text(path):
    """A text file, as UTF-8 (a BOM dropped) or else Latin-1."""
    with open(path, 'rb') as fh:
        b = fh.read()
    try:
        return b.decode('utf-8-sig')
    except UnicodeDecodeError:
        return b.decode('latin-1')


NOTE_FILE = re.compile(r'licen[cs]e|read[ _-]?me|copying|copyright|credits|about|eula|terms',
                       re.I)


def source_notes(inp):
    """The licence and read-me files beside the instruments — in the folder
    and its own folders, one level down — each headed by its name, as they
    are (TAUD_SOUND_ARCHIVE.md §4.1: never shortened)."""
    root = inp if os.path.isdir(inp) else (os.path.dirname(inp) or '.')
    found = []
    for d, dirs, fs in os.walk(root):
        dirs[:] = sorted(n for n in dirs if n[0] != '.')
        rel_d = os.path.relpath(d, root)
        if rel_d != '.' and os.sep in rel_d:
            dirs[:] = []
            continue
        for f in sorted(fs):
            if f[0] != '.' and NOTE_FILE.search(f) and os.path.splitext(f)[1].lower() in ('', '.txt', '.md', '.text', '.nfo'):
                path = os.path.join(d, f)
                try:
                    text = read_text(path)
                except OSError:
                    continue
                rel = os.path.relpath(path, root).replace(os.sep, '/')
                found.append(f"== {rel} ==\n" + text.replace('\r\n', '\n').replace('\r', '\n').strip())
    return '\n\n'.join(found)


def drum_kit(p):
    """An instrument plays a drum KIT (TAUD_SOUND_ARCHIVE.md §5) when no zone
    follows the keyboard's pitch and it has zones on 8 keys or more."""
    keys = set()
    for z in p.zones:
        if z.scale != 0:
            return False
        keys.add((z.keylo, z.keyhi))
    return len(keys) >= 8


def add_programs(writer, sf, specs=None, progress=lambda f, step=None, **fields: None,
                 max_layers=MAX_LAYERS, bits=8):
    """Build every program of `specs` (default: every preset of `sf`, in bank
    and program order) from the soundfont model `sf` (midi2taud.SF2) into
    `writer`, its samples 8- or 16-bit. `progress` is told which program, and
    which of its samples, it is at (progress_printer's steps 'program' and
    'samples'): a program of a thousand recordings takes many minutes. -> how
    many were made."""
    if specs is None:
        specs = [ProgramSpec(sf.presets[(b, p)][0], [(b, p)], midi=(b, p))
                 for (b, p) in sorted(sf.presets)]
    made = 0
    total = max(1, len(specs))
    for i, spec in enumerate(specs):
        here = dict(n=i + 1, total=len(specs), name=spec.label or spec.name)
        progress(i / total, 'program', **here)

        def samples(k, count, i=i, here=here):
            progress((i + k / max(1, count)) / total, 'samples', sample=k + 1, samples=count, **here)
        if build_program(sf, spec, writer, max_layers, bits, progress=samples) is not None:
            made += 1
    progress(1.0)
    return made


def scaled(progress, lo, hi):
    """`progress` (progress_printer's) with its fraction mapped onto lo…hi."""
    return lambda f, step=None, **fields: progress(lo + (hi - lo) * f, step, **fields)


PROGRESS_EVERY = 0.25      # seconds between two lines that only move a count


def progress_printer(enabled):
    """-> progress(fraction, step=None, **fields) printing 'progress F' lines
    (0 <= F <= 1) when `enabled` (the app reads them, convert-core.js
    progressOf); else silent. A STEP says what is being done, its fields
    after the fraction as one JSON object — {"step": "samples", "n": 2,
    "total": 3, "name": …, "sample": 140, "samples": 1761} — which the page
    words (filessoundfonts.js): 'files' (n of total read), 'program' (n of
    total, name), 'samples' (that, at sample of samples), 'write' (the
    archive written). A line is printed when the whole percent moves, when
    the step or its program changes, or when only a count moved and
    PROGRESS_EVERY has passed: a thousand quick samples are not a thousand
    lines, one slow one is never hidden for long."""
    import time
    last = {'pct': -1, 'key': None, 'at': 0.0, 'detail': None}

    def progress(f, step=None, **fields):
        if not enabled:
            return
        f = min(1.0, max(0.0, f))
        pct = int(f * 100)
        key = (step, fields.get('n'))
        detail = json.dumps(dict(step=step, **fields), ensure_ascii=False,
                            separators=(',', ':')) if step else None
        now = time.monotonic()
        if pct > last['pct'] or key != last['key'] \
                or (detail != last['detail'] and now - last['at'] >= PROGRESS_EVERY):
            last.update(pct=max(pct, last['pct']), key=key, at=now, detail=detail)
            print(f"progress {f:.4f}" + (f" {detail}" if detail else ''), flush=True)
    return progress


def new_writer(out):
    """A TsarWriter at the reference tempo, its scratch files beside `out`."""
    return tsar.TsarWriter(ref_bpm=REF_BPM, tmp_dir=os.path.dirname(os.path.abspath(out)))


def write_archive(out, presets, bank, gone, args, name, program_specs, source, notes, software):
    """Every instrument of `presets` (Preset, their zones in `bank`) into
    the archive at `out`, a program each, as program_specs(presets, gone)
    describes them. With `args.store` (the desktop shell's store, below) the
    archive is written there instead. -> how many programs were made (0
    exits)."""
    import samplefiles
    progress = progress_printer(args.progress)
    for p in expand(presets):               # the model's own numbering
        p.bank, p.program = bank.add(p.name, p.zones)
    for i, p in enumerate(presets):         # the archive's MIDI addresses
        b, prog = divmod(i, 128)
        p.midi = (b + (1 if b >= 128 else 0), prog)
    specs = program_specs(presets, gone)
    turns = sum(len(p.alts) for p in presets)   # every turn after the first, the silent ones too
    print(f"{name}: {len(presets)} instruments" + (f" (+{turns} turns)" if turns else "")
          + f", {sum(len(z) for _, z in bank.presets.values())} zones, "
          f"{len(bank.samples.made)} samples")
    files = StoreTarget(args.store, out) if getattr(args, 'store', None) else None
    writer = tsar.TsarWriter(ref_bpm=REF_BPM, tmp=files.tmp) if files else new_writer(out)
    try:
        made = add_programs(writer, bank, specs, progress=scaled(progress, 0.05, 0.95),
                            bits=16 if args.bits16 else 8)
        if not made:
            sys.exit("error: no instrument in it could be converted")
        progress(0.95, 'write')
        total = finish_archive(writer, out, args, gone, name, source, notes, software,
                               files.out if files else None)
    except BaseException:
        if files:
            files.discard()
        raise
    finally:
        bank.close()
    if files:
        files.tmp.remove()
        out = files.out.path
    print(f"  -> {out}: {made} programs, {len(writer.samples)} samples, "
          f"{total / 1048576:.2f} MiB")
    progress(1.0)
    if args.manifest:
        with open(args.manifest, 'w', encoding='utf-8') as fh:
            json.dump([{'name': name, 'file': out, 'stored': bool(files)}], fh, ensure_ascii=False)
    return made


def finish_archive(writer, out, args, gone, name, source, notes, software, target=None):
    """The losses, the report and the archive written (to `target` when one
    is given, else to `out`). -> its size in bytes."""
    import samplefiles
    L = samplefiles.LOSSES
    writer.losses |= ((tsar.LOSS_8BIT if 'wide' in L and not args.bits16 else 0)
                      | (tsar.LOSS_LOSSY_SOURCE if 'lossy' in L else 0)
                      | (tsar.LOSS_CLIPPED if 'clipped' in L else 0)
                      | (tsar.LOSS_CHANNELS if 'channels' in L else 0))
    left = left_out(gone) + samplefiles.damaged_report()
    return writer.write(out, source=source, notes=notes, name=name,
                        comment=("Left out: " + "; ".join(left) + ".") if left else '',
                        software=software, out=target)


class StoreTarget:
    """Where an archive goes in the desktop shell's store (`--store`, an
    /api/files/<store> URL; storefile.py): `out`, the archive, and `tmp`,
    the file its samples wait in, both under converting/ — out of the
    library's sight until the page moves the archive into place — and
    both taken away if the conversion fails."""

    def __init__(self, base, name):
        import storefile
        self.out = storefile.StoreFile(base, f"converting/{name}")
        self.tmp = storefile.StoreFile(base, f"converting/{name}.wavs")

    def discard(self):
        for f in (self.tmp, self.out):
            try:
                f.remove()
            except OSError:
                pass


def arguments(what):
    """The command line of a folder driver (sfz2tsar, exs2tsar)."""
    ap = argparse.ArgumentParser(description=f"{what} instruments → Taud Sound Archive.")
    ap.add_argument('input', help="an instrument file, or a folder of them")
    ap.add_argument('-o', '--output', default=None, help="default <input>.tsar")
    ap.add_argument('--name', default=None, help="the archive's name (INAM)")
    ap.add_argument('--source', default=None,
                    help="the source's name in the provenance (default the input's name)")
    ap.add_argument('--16bit', dest='bits16', action='store_true',
                    help="keep the samples at 16 bits (8 by default, what an import plays)")
    ap.add_argument('--manifest', default=None,
                    help="write a JSON list naming the archive: [{\"name\": …, \"file\": …}]")
    ap.add_argument('--progress', action='store_true',
                    help="print 'progress F' lines (0 <= F <= 1) as it works")
    ap.add_argument('--store', default=None,
                    help="write the archive into the desktop shell's store at this URL "
                         "(/api/files/soundfonts; under Pyodide in the app): OUT is its "
                         "name there, under converting/")
    ap.add_argument('-v', '--verbose', action='store_true')
    return ap.parse_args()
