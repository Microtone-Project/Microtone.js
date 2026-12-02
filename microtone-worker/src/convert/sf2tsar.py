#!/usr/bin/env python3
"""sf2tsar.py — SoundFont 2 → Taud Sound Archive (.tsar) (Microtone.js).

Every preset becomes a PROGRAM of the archive: the instrument the bank build
(sf2bank.py build, midi2taud's canonical SF2→Taud mapping) makes of that
preset alone, its pool laid out as the program's virtual pool, every sample
it plays an archive sample stored once (TAUD_SOUND_ARCHIVE.md §10). Like
sf2bank.py, this file only ORCHESTRATES midi2taud's functions, so there is
still exactly one SF2→Taud mapping.

    sf2tsar.py IN.sf2 [-o OUT.tsar] [--copyright TEXT] [--progress] [-v]

The soundfont goes through sf2taudify.py's transform first (its samples into
the shape the build would reduce them to: the 32 kHz floor, the 65535-frame
cap, the tail trim, the 8-bit quantisation), unless it already carries
sf2taudify's mark. Stereo pairs stay stereo: one two-channel sample, whose
mono fold the reader computes — the channels were quantised one by one, so
the mean a reader takes IS the mix the build would make (no fold sample).

The fades are written for the reference tempo (REF_BPM) and carried as times
in each program's IFdt section, and each program's IMid section holds what a
MIDI conversion reads from the preset: its velocity → note-volume curves and
its exclusive classes. A pitch LFO, which the build writes as auto-vibrato in
ticks, is carried the same way as a fade: its rate and delay in the IVbt
section, so an import at any tempo runs it as the preset does. A patch whose release differs from its instrument's
gets an 'x' block even where the two round to one fadeout at REF_BPM, so an
import at any tempo fades it as the preset does.

Used by sfz2sf2.py --tsar too, with ALTERNATIVES: an SFZ instrument's round
robins (or random layers) are built as presets of their own and merged here
into one program whose overlapping patches take turns (Ixmp mode 1 or 2) —
every turn's every patch, cut into cells where the turns' rectangles
differ, with a silent REST where a turn plays nothing (merge_turns).
"""
import argparse
import json
import os
import struct
import sys
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
for d in (os.path.join(HERE, '..', '..', 'vendor', 'converters'), os.path.join(HERE, '..', '..'), HERE):
    d = os.path.normpath(d)
    if os.path.isdir(d) and d not in sys.path:
        sys.path.append(d)

import midi2taud  # noqa: E402
from midi2taud import (  # noqa: E402
    parse_sf2, key_to_noteval, build_presets, allocate_slots, build_sample_inst_bin,
    build_inst_names, resolve_preset, _preset_vel_axes, _zone_filter_sf, _zone_vibrato,
    _RELEASE_PERCEPTUAL_SCALE, SAMPLEBIN_SIZE,
)
from taud_common import build_project_data, atten_cb_to_octet  # noqa: E402
import tsar  # noqa: E402

REF_BPM = 125           # the reference tempo, sf2bank.py build's default
MAX_LAYERS = 4          # sf2bank.py build's default
MAX_ALTS = 16           # the most alternatives a cell lists (sfz2sf2's MAX_TURNS)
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
    become; None leaves them 0, as a SoundFont has nothing of the kind."""
    __slots__ = ('name', 'alts', 'mode', 'midi', 'drum', 'label', 'weights', 'swing')

    def __init__(self, name, alts, mode=0, midi=None, drum=None, label=None, weights=None,
                 swing=None):
        self.name, self.alts, self.mode, self.midi, self.drum = name, alts, mode, midi, drum
        self.label, self.weights, self.swing = label, weights, swing


def preset_key(bank, prog):
    """sf2bank.py build's key: anything from bank 128 IS a drum kit."""
    return ('d', prog) if bank == 128 else ('m', bank, prog)


_GRID = None


def full_grid():
    """sf2bank.py build's uniform histogram: every key at every volume."""
    global _GRID
    if _GRID is None:
        _GRID = {(key_to_noteval(k), v6): 1 for k in range(128) for v6 in range(64)}
    return _GRID


def fade_seconds(z):
    """midi2taud _zone_fadeout's time, before it becomes ticks."""
    return tsar.f32(max(0.02, _RELEASE_PERCEPTUAL_SCALE * z.env_release))


def make_imid(zones):
    """The IMid payload of a preset's RAW zones: each key's note-volume axis
    (midi2taud _preset_vel_axes, VelAxis.fwd8) and the exclusive classes."""
    axes = _preset_vel_axes(zones)
    curves, at, key_curve = [], {}, []
    for ax in axes:
        k = at.get(id(ax))
        if k is None:
            k = at[id(ax)] = len(curves)
            curves.append(ax.fwd8)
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


def _sections(project_data):
    """build_project_data's block → [(fourcc, payload)]."""
    out, p = [], 16
    while p + 8 <= len(project_data):
        (n,) = struct.unpack_from('<I', project_data, p + 4)
        out.append((project_data[p:p + 4], project_data[p + 8:p + 8 + n]))
        p += 8 + n
    return out


def repeats(weights, cap=MAX_ALTS):
    """Whole counts whose shares come nearest `weights`' (each at least 1, at
    most `cap` in all): how many times a cell lists each alternative, since
    the engine draws among the listed ones evenly (§9.11). Equal weights ->
    all 1; 1 : 3 -> [1, 3]."""
    n, total = len(weights), float(sum(weights))
    w = [x / total for x in weights]
    best = None
    for t in range(n, max(n, cap) + 1):
        c = [max(1, round(x * t)) for x in w]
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
        counts = repeats([total[sh] for sh, _ in order]) if len(order) > 1 else [1]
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


def build_program(sf, spec, writer, max_layers=MAX_LAYERS):
    """Build `spec` into `writer`. -> the program's number, or None when the
    preset has nothing that plays."""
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
    built = list(dict.fromkeys(k for k in keys if k is not None))
    presets = build_presets(sf, built, {k: grid for k in built}, None, {}, max_layers,
                            False, True)
    name0, layers0 = presets[lead]
    turned = len(keys) > 1
    # Alternatives: every turn's layers merged, layer by layer, into cells
    # whose turns are listed patch by patch (merge_turns). Nothing a turn
    # plays is left out.
    cells = {}
    if turned:
        layers0, cells = merge_turns([presets[k][1] if k is not None else [] for k in keys])
    if not layers0:
        print(f"warning: {spec.name}: nothing in it plays")
        return None
    mode = spec.mode if turned else 0

    layer_insts, meta_records, slot_name, _ = allocate_slots({lead: (name0, layers0)}, [lead])
    pool, seen = [], set()
    for ti in layer_insts:
        for p in ti.patches:
            if id(p.ms) not in seen:
                seen.add(id(p.ms))
                pool.append(p.ms)
    image = bytearray(build_sample_inst_bin(sf, pool, layer_insts, meta_records, None,
                                            REF_BPM, force_synth_loop=True))
    spans = [(ms.offset, len(ms.data), 2 if ms.data_r else 1,
              max(1, round(ms.rate * ms.ratio)), ms.name) for ms in pool]
    rest_ptr = None

    def rest_at():
        """The pool address of the rest's silent frame, laid after the pool."""
        nonlocal rest_ptr
        if rest_ptr is None:
            rest_ptr = max([a + n * c for a, n, c, _, _ in spans] + [0])
            if rest_ptr >= SAMPLEBIN_SIZE:
                raise ValueError(f"{spec.name}: no room in the pool for a rest")
            image[rest_ptr] = 0x80
            spans.append((rest_ptr, 1, 1, REST_RATE, '(rest)'))
        return rest_ptr

    def patch_dict(q, canon, csec, rect=None):
        """Patch `q` as Ixmp writes it under `canon`, its fade and its vibrato
        carried for any tempo. -> (dict, its release in seconds or None, its
        vibrato's (Hz, delay) or None)."""
        d = q.to_ixmp_dict(canon, REF_BPM, None)
        if rect is not None:
            d['pitch_start'], d['pitch_end'], d['volume_start'], d['volume_end'] = rect
        sec = fade_seconds(q.zone)
        if 'extra' in d:
            d['extra']['fadeout'] = tsar.fade_stored(sec, REF_BPM)
        elif sec != csec:
            d['extra'] = _extra_of(q.zone, tsar.fade_stored(sec, REF_BPM))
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
    for ti in layer_insts:
        if not ti.usable:
            continue
        canon = ti.canonical
        csec = fade_seconds(canon.zone)
        base = SAMPLEBIN_SIZE + ti.slot * 256
        fo = tsar.fade_stored(csec, REF_BPM)
        image[base + 172] = fo & 0xFF
        image[base + 173] = (image[base + 173] & 0xF0) | ((fo >> 8) & 0x0F)
        ifdt.append((ti.slot, tsar.FADE_RECORD, csec))
        vt = vib_times(canon.zone)
        if vt is not None:
            ivbt.append((ti.slot, tsar.FADE_RECORD) + vt)
        if spec.swing is not None:
            image[base + 174], image[base + 181] = spec.swing
        out = []
        if turned:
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
                listed.append((rect, cell_alternatives(ds, mode, spec.weights)))
            for rect, alts in merged_runs([c for c in listed if c[1]]):
                for d in alts:
                    if d is None:
                        d = rest_patch(rect, rest_at())
                    else:
                        sec, vt = secs[id(d)], vibs[id(d)]
                        d = dict(d)
                        d['pitch_start'], d['pitch_end'], d['volume_start'], d['volume_end'] = rect
                        if sec is not None:
                            ifdt.append((ti.slot, len(out), sec))
                        if vt is not None:
                            ivbt.append((ti.slot, len(out)) + vt)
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
                out.append(d)
        if out:
            ixmp[ti.slot] = {'mode': mode, 'patches': out} if turns else out
        records[ti.slot] = bytes(image[base:base + 256])
    for meta_slot, _n, _l in meta_records:
        base = SAMPLEBIN_SIZE + meta_slot * 256
        records[meta_slot] = bytes(image[base:base + 256])
    if 1 not in records:
        print(f"warning: {spec.name}: nothing in it plays")
        return None

    inst_names, smp_names = build_inst_names(slot_name, pool)
    inst_names[1] = spec.label or spec.name
    sections = _sections(build_project_data(instrument_names=inst_names,
                                            sample_names=smp_names,
                                            ixmp_patches=ixmp or None))
    sections += [(b'IFdt', tsar.encode_ifdt(ifdt)), (b'IMid', imid)]
    if ivbt:
        sections.append((b'IVbt', tsar.encode_ivbt(ivbt)))
    if ifld:
        sections.append((b'IFld', tsar.encode_ifld(ifld)))
    bank, program = spec.midi if spec.midi is not None else (tsar.NO_BANK, tsar.NO_PROGRAM)
    drum = spec.drum if spec.drum is not None else lead[0] == 'd'
    return writer.add_program(spec.name, records, memoryview(image)[:SAMPLEBIN_SIZE], spans,
                              sections, bank=bank, program=program,
                              flags=tsar.FLAG_DRUM_KIT if drum else 0)


def add_programs(writer, sf2_path, specs=None, progress=lambda f: None,
                 max_layers=MAX_LAYERS):
    """Build every program of `specs` (default: every preset of the soundfont,
    in bank and program order) from the soundfont at `sf2_path` — already in
    sf2taudify's shape — into `writer`. -> how many were made."""
    sf = parse_sf2(sf2_path)
    try:
        if specs is None:
            specs = [ProgramSpec(sf.presets[(b, p)][0], [(b, p)], midi=(b, p))
                     for (b, p) in sorted(sf.presets)]
        made = 0
        for i, spec in enumerate(specs):
            progress(i / max(1, len(specs)))
            if build_program(sf, spec, writer, max_layers) is not None:
                made += 1
        progress(1.0)
        return made
    finally:
        sf.file.close()


def info_strings(info):
    """sf2taudify.parse_riff's INFO items → {id: text}."""
    out = {}
    for cid, body in info:
        b = bytes(body).rstrip(b'\x00')
        try:
            s = b.decode('utf-8')
        except UnicodeDecodeError:
            s = b.decode('latin-1')
        out[cid.decode('latin-1')] = s.replace('\r\n', '\n').replace('\r', '\n')
    return out


def source_notes(info):
    """The notices a soundfont carries, for the archive's source notes: its
    copyright, engineers, date and comment, as they came (sf2taudify's own
    line in the comment left out)."""
    s = info_strings(info)
    lines = []
    for cid, label in (('INAM', 'Name'), ('ICOP', 'Copyright'), ('IENG', 'Engineers'),
                       ('ICRD', 'Created')):
        if s.get(cid, '').strip():
            lines.append(f"{label}: {s[cid].strip()}")
    cmt = '\n'.join(ln for ln in s.get('ICMT', '').split('\n')
                    if not ln.startswith(('sf2taudify:', 'sfz2sf2:'))).strip()
    if cmt:
        lines += ['', cmt] if lines else [cmt]
    return '\n'.join(lines)


def taudify_to(in_path, out_path, progress):
    """sf2taudify's transform of `in_path` written raw to `out_path`, or None
    when the soundfont already carries its mark (then `in_path` is used as
    it is). -> (info of the ORIGINAL soundfont, path to build from)."""
    import sf2taudify
    import numpy as np
    sf2taudify.VERBOSE = VERBOSE
    with open(in_path, 'rb') as fh:
        data = fh.read()
    info, (smpl_off, smpl_size), pdta = sf2taudify.parse_riff(data)
    if any(cid == b'ICMT' and b'sf2taudify:' in bytes(body) for cid, body in info):
        return info, in_path
    smpl16 = np.frombuffer(data, dtype='<i2', count=smpl_size // 2, offset=smpl_off)
    res = sf2taudify.taudify(info, pdta, smpl16, progress=progress)
    del data, smpl16
    sf2taudify.write_outputs(out_path, res, gz=False, raw=True)
    sf2taudify.report(res)
    return info, out_path


def main():
    ap = argparse.ArgumentParser(description="SoundFont 2 → Taud Sound Archive.")
    ap.add_argument('input')
    ap.add_argument('-o', '--output', default=None, help="default <input stem>.tsar")
    ap.add_argument('--source', default=None,
                    help="the source's name for the provenance (default the input's file name)")
    ap.add_argument('--name', default=None, help="the archive's name (INAM)")
    ap.add_argument('--copyright', default='', help="the archive's own copyright notice")
    ap.add_argument('--max-layers', type=int, default=MAX_LAYERS, dest='max_layers')
    ap.add_argument('--progress', action='store_true',
                    help="print 'progress F' lines (0 <= F <= 1) as it works")
    ap.add_argument('-v', '--verbose', action='store_true')
    args = ap.parse_args()
    global VERBOSE
    VERBOSE = args.verbose
    midi2taud.VERBOSE = args.verbose
    shown = [-1]

    def progress(f):
        if args.progress and int(f * 100) > shown[0]:
            shown[0] = int(f * 100)
            print(f"progress {f:.2f}", flush=True)

    stem = args.input[:-4] if args.input.lower().endswith('.sf2') else args.input
    for suffix in ('.taud',):
        if stem.lower().endswith(suffix):
            stem = stem[:-len(suffix)]
    out = args.output or stem + '.tsar'
    tmp = out + '.taud.sf2.tmp'
    info, src = taudify_to(args.input, tmp, lambda f: progress(0.5 * f))
    try:
        writer = tsar.TsarWriter(ref_bpm=REF_BPM, tmp_dir=os.path.dirname(os.path.abspath(out)))
        made = add_programs(writer, src, progress=lambda f: progress(0.5 + 0.45 * f),
                            max_layers=args.max_layers)
    finally:
        if src == tmp and os.path.exists(tmp):
            os.unlink(tmp)
    if not made:
        sys.exit("error: no preset in it could be converted")
    strings = info_strings(info)
    source = args.source or os.path.basename(args.input)
    total = writer.write(out, source=source, copyright=args.copyright,
                         notes=source_notes(info),
                         name=args.name or strings.get('INAM', '').strip() or os.path.basename(stem),
                         software='sf2tsar 1')
    progress(1.0)
    print(f"{args.input}: {made} programs, {len(writer.samples)} samples -> {out}: "
          f"{total / 1048576:.2f} MiB")


if __name__ == '__main__':
    main()
