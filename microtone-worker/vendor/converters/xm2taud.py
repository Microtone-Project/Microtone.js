#!/usr/bin/env python3
"""xm2taud.py — Convert FastTracker 2 (.xm) to TSVM Taud (.taud)

Usage:
    python3 xm2taud.py input.xm output.taud [-v]

Limits:
    - Up to 20 XM channels (excess unused).
    - The sample pool grows from 8 MB up to 256 MB; if all samples together
      exceed that, every sample is globally resampled down (with c2spd adjusted)
      so pitch is preserved, mirroring it2taud / mod2taud. Any individual
      sample whose 8-bit-mono form still exceeds the u16 length cap
      (SAMPLE_LEN_LIMIT bytes) is then resampled selectively to fit, and
      TOP_O sample-offset args are rescaled with the sample they start.
    - An XM instrument is the Taud instrument of the same number. Its
      record plays the sample of the C-4 key, and Ixmp patches the keys
      that have another (xm_zones, xm_patches), as it2taud's do. A sample
      no key reaches is left out: FastTracker 2 cannot play it either.

Pattern length policy:
    - XM patterns ≤ 64 rows → 1 Taud cue with the LEN ($02xx)
      cuesheet instruction (rows < 64) or no instruction (rows == 64).
    - XM patterns > 64 rows → split into ⌊rows/64⌋ full 64-row cues
      plus, if rows % 64 != 0, a final cue holding the remainder rows
      with the LEN instruction. Full 64-row cues emit no instruction.
    - The cuesheet LEN instruction is decoded by AudioAdapter.kt — the
      engine wraps to the next cue after `rows` rows instead of always
      waiting for row 64.

Effect support:
    Full XM effect dispatch per TAUD_NOTE_EFFECTS.md (FastTracker 2 →
    Taud conversion table). Volume column commands fold into either
    the Taud volume column directly or as an aux effect on the main
    effect slot when free, dropped otherwise (same policy as
    it2taud's decode_volcol). Position-jump (Bxx) and pattern-break
    (Dxx) are remapped to Taud cue indices.

Reference:
    XM format spec — xm-form.txt, M. Hämäläinen's (tsvm reference_materials/MilkyTracker/resources/reference/)
    The player — FT2.EXE 2.09, its replayer disassembled (tsvm reference_materials/fasttracker_2.09/); the cs: addresses here
"""

import argparse
import bisect
import copy
import itertools
import math
import struct
import sys

from taud_common import (
    copy_cells,
    TUNING_C9, TUNING_FT2, fit_rate,
    resolve_row_jumps, flow_fasttracker, follow_flow, write_jump, set_aside, put_back,
    dnv_from_volume64, pt_slide_nibbles, pt_volume_slide,
    set_verbose, vprint, warn, print_warnings,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    SAMPLEBIN_SIZE, INSTBIN_SIZE, SAMPLEINST_SIZE, SAMPLE_LEN_LIMIT, SAMPLE_POOL_MAX, pool_size_for, is_image_size,
    PATTERN_ROWS, PATTERN_BYTES, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    NOTE_NOP, NOTE_KEYOFF, NOTE_CUT, TAUD_C4,
    TOP_NONE, TOP_A, TOP_B, TOP_C, TOP_D, TOP_E, TOP_F, TOP_G, TOP_H, TOP_I,
    TOP_J, TOP_K, TOP_L, TOP_O, TOP_Q, TOP_R, TOP_S, TOP_T, TOP_U, TOP_V, TOP_W, TOP_Y,
    SEL_SET, SEL_UP, SEL_DOWN,
    COL_EMPTY, INST_VOLENV8, VOL_MAX, vcol_set, vcol_slide, vcol_fine64, vol_from64, pcol_set,
    half_up, lfo_speed_byte, arpeggio_slots, arpeggio_bytes, min_nibble14, TaudLane, settle_retrigs, settle_roll_volumes, taud_roll,
    place_global_slides, wide_depth, depth_byte, period_depth,
    note_pitch, put_cell, blank_pattern,
    LFO_SINE, LFO_RAMP_DOWN, LFO_SQUARE, LFO_RAMP_UP, LFO_HALF, lfo_s_arg, inst_flag_vib_wave, TremoloRamp,
    J_SEMI_TABLE,
    d_arg_to_col, resample_linear,
    loop_resample_ratio, scale_loop, guard_loop,
    encode_cue, deduplicate_patterns, stop_short_glides, finalize_cue_sheet, set_cue_instruction,
    TOP_Z, PLUMB_ENVELOPES, GlidePass, fit_glides, glide_speed, period_slides, looped_rows, loops_gone_round,
    normalise_sample, encode_song_entry, envelope_offsets, compress_blob,
    CUE_INST_NOP, CUE_INST_HALT, cue_instruction_len,
    cue_instruction_halt_at,
    build_project_data, detect_subsongs, order_edges,
    renumber_patterns_lane_major,
)


# ── XM constants ─────────────────────────────────────────────────────────────

XM_MAGIC      = b'Extended Module: '   # 17 bytes
XM_NOTE_OFF   = 97                     # XM raw note value for key-off
XM_NOTE_CUT   = 254                    # ours: the voice stops (follow_ft2_voices)
XM_RELNOTE_C4 = 49                     # XM note 49 (after relnote applied) = C-4

# Sample type flags
XM_SMP_LOOP_FWD      = 0x01
XM_SMP_LOOP_PINGPONG = 0x02
XM_SMP_LOOP_MASK     = 0x03
XM_SMP_16BIT         = 0x10

# Envelope type flags
XM_ENV_ON       = 0x01
XM_ENV_SUSTAIN  = 0x02
XM_ENV_LOOP     = 0x04

# The note word each key's part of the pitch axis begins at, C-0 first: from the
# word its own pitch is in up to the next key's, the first and the last key
# taking what is below and above.
XM_KEY_WORDS = [0] + [math.floor(TAUD_C4 + (key - XM_RELNOTE_C4) * 4096 / 12) for key in range(2, 97)]

SIGNATURE = b"xm2taud/TSVM  "          # 14 bytes


# ── Data classes ─────────────────────────────────────────────────────────────

class XMHeader:
    __slots__ = ('title', 'tracker', 'version', 'header_size',
                 'order_count', 'restart_pos', 'channels', 'pattern_count',
                 'instrument_count', 'flags', 'default_speed', 'default_bpm',
                 'order_list', 'linear_freq')


class XMSample:
    __slots__ = ('name', 'length', 'loop_start', 'loop_length',
                 'volume', 'finetune', 'flags', 'panning', 'rel_note',
                 'sample_data', 'is_16bit', 'pingpong')


class XMInstrument:
    __slots__ = ('name', 'sample_count', 'keymap',
                 'vol_env_pts', 'pan_env_pts',
                 'vol_env_count', 'pan_env_count',
                 'vol_sustain', 'vol_loop_start', 'vol_loop_end',
                 'pan_sustain', 'pan_loop_start', 'pan_loop_end',
                 'vol_env_type', 'pan_env_type',
                 'vib_type', 'vib_sweep', 'vib_depth', 'vib_rate',
                 'fadeout', 'samples')


class XMRow:
    __slots__ = ('note', 'inst', 'volcol', 'effect', 'effect_arg',
                 'pan_reset', 'vol_reset', 'smp', 'by', 'begins', 'unnamed', 'ratio', 'porta_speed', 'vib_wave', 'trem_wave', 'gate',
                 'speed', 'reps', 'every', 'pan_edge', 'note_pan', 'note_vol', 'level',
                 'vib', 'vib_held', 'mute_porta', 'kept', 'envelope', 'wait', 'hold_pan',
                 'tune', 'arp', 'slide', 'glide', 'strike_at', 'period', 'slides_on')
    def __init__(self):
        # What follow_ft2_voices makes of the row's pitch: semitones the note is
        # off its key by (E5x, a note picked up between two), 0xy's two offsets
        # in semitones, 1xx's and E1x's step and G's speed in Taud's units, the
        # frame a note picked up again starts at, and the period it all is at.
        self.tune, self.arp, self.slide, self.glide = 0.0, None, None, None
        self.strike_at, self.period = 0, 0.0
        # A 3xx in a loop that is a period slide on every pass: 1 up, 2 down.
        self.slides_on = 0
        # A tone portamento with nothing to move (follow_ft2_voices).
        self.mute_porta = False
        # Z $DFxx's argument: where the envelopes go on from (follow_ft2_voices).
        self.envelope = None
        self.wait = 0               # its ticks before it (S $Dx), where no EDx says so
        # S $7900: the panning envelope stays at its sustain point for good.
        self.hold_pan = False
        # The volume and pan a bare note keeps that switches the instrument.
        self.kept = None
        # The row's clock (mark_clock_xm): ticks, and EEx's repeats.
        self.speed, self.reps = 6, 0
        # Q's interval on a retriggering row, or one that only sets its
        # countdown going (place_retrigs_xm); 0 = none.
        self.every = 0
        # Where the pan stands, on a row that has to say it (mark_pan_edges_xm).
        self.pan_edge = None
        # A row that vibrates: H's (speed, depth) bytes, and whether Taud's
        # memory holds them already (resolve_ft2_vibrato).
        self.vib, self.vib_held = None, False
        # …and what a struck note's instrument number sets it to (mark_ft2_resets),
        # with the volume it does.
        self.note_pan = self.note_vol = None
        # The volume (0…255) a roll left, on the row that says it (follow_roll_volumes_xm).
        self.level = None
        # The channel's E4x waveform where this row plays a vibrato (4xy, 6xy,
        # a volume column Bx), else None (mark_vibrato_waves_xm).
        self.vib_wave = None
        # S $4x beside a 7xy that plays E71's ramp, else None (mark_tremolo_ramps_xm).
        self.trem_wave = None
        # I's argument on a Txy row (follow_roll_volumes_xm).
        self.gate = None
        # The sample a note picked up again goes on with, and the number of its
        # instrument, whatever its pitch and the row's number say
        # (follow_ft2_voices).
        self.smp, self.by = None, 0
        # Where the row names an instrument, whether a voice sounds, and starting
        # its envelopes over can be heard: None, False, True (follow_ft2_voices);
        # whether the row has to leave the number out; how much shorter the sample a 9xx starts has become
        # (keep_samples_xm).
        self.begins, self.unnamed, self.ratio = None, False, 1.0
        self.porta_speed = None
        # Set by mark_ft2_resets on a row whose instrument number resets the
        # pan and volume without triggering a note (FT2 resetVolumes).
        self.pan_reset  = None
        self.vol_reset  = None
        self.note       = 0    # 0=empty, 1..96=pitch, 97=key off
        self.inst       = 0    # 1-based; 0=none
        self.volcol     = 0    # 0=none; otherwise raw vol-col byte
        self.effect     = 0
        self.effect_arg = 0


# ── Header parser ─────────────────────────────────────────────────────────────

def _read_u8(data, off):  return data[off]
def _read_u16(data, off): return struct.unpack_from('<H', data, off)[0]
def _read_u32(data, off): return struct.unpack_from('<I', data, off)[0]


def parse_xm_header(data: bytes) -> XMHeader:
    if data[:17] != XM_MAGIC:
        sys.exit(f"error: not an XM file (bad magic: {data[:17]!r})")
    if data[37] != 0x1A:
        warn('header', f"  warning: expected 0x1A marker at offset 37, got 0x{data[37]:02X}")

    h = XMHeader()
    h.title         = data[17:37].rstrip(b'\x00 ').decode('latin-1', errors='replace')
    h.tracker       = data[38:58].rstrip(b'\x00 ').decode('latin-1', errors='replace')
    h.version       = _read_u16(data, 58)
    h.header_size   = _read_u32(data, 60)
    h.order_count   = _read_u16(data, 64)
    h.restart_pos   = _read_u16(data, 66)
    h.channels      = _read_u16(data, 68)
    h.pattern_count = _read_u16(data, 70)
    h.instrument_count = _read_u16(data, 72)
    h.flags         = _read_u16(data, 74)
    h.linear_freq   = bool(h.flags & 0x01)
    h.default_speed = _read_u16(data, 76)
    h.default_bpm   = _read_u16(data, 78)
    h.order_list    = list(data[80:80 + 256])

    if h.version not in (0x0102, 0x0103, 0x0104):
        warn('header', f"  warning: unusual XM version 0x{h.version:04X}")
    if h.channels < 2 or h.channels > 32:
        warn('header', f"  warning: unusual channel count {h.channels}")

    return h


# ── Pattern parser ────────────────────────────────────────────────────────────

def parse_patterns(data: bytes, h: XMHeader, patterns_offset: int):
    """Returns (patterns_rows, next_offset).

    patterns_rows: list of (grid, rows) where grid is a list of `channels`
    arrays, each `rows` long, of XMRow.
    """
    patterns = []
    off = patterns_offset
    for pi in range(h.pattern_count):
        if off + 9 > len(data):
            sys.exit(f"error: truncated pattern {pi} header at offset {off}")
        hdr_len    = _read_u32(data, off)
        # packing_type = data[off + 4]   # always 0
        rows       = _read_u16(data, off + 5)
        packed_sz  = _read_u16(data, off + 7)
        body_off   = off + hdr_len
        if body_off + packed_sz > len(data):
            sys.exit(f"error: truncated pattern {pi} body")

        grid = [[XMRow() for _ in range(rows)] for _ in range(h.channels)]
        if packed_sz == 0:
            patterns.append((grid, rows))
            off = body_off + packed_sz
            continue

        p = body_off
        end = body_off + packed_sz
        for r in range(rows):
            for c in range(h.channels):
                if p >= end:
                    break
                first = data[p]; p += 1
                cell = grid[c][r]
                if first & 0x80:
                    if first & 0x01:
                        cell.note = data[p]; p += 1
                    if first & 0x02:
                        cell.inst = data[p]; p += 1
                    if first & 0x04:
                        cell.volcol = data[p]; p += 1
                    if first & 0x08:
                        cell.effect = data[p]; p += 1
                    if first & 0x10:
                        cell.effect_arg = data[p]; p += 1
                else:
                    # Uncompressed — `first` is the note byte; 4 more follow
                    cell.note       = first
                    cell.inst       = data[p];     p += 1
                    cell.volcol     = data[p];     p += 1
                    cell.effect     = data[p];     p += 1
                    cell.effect_arg = data[p];     p += 1

        patterns.append((grid, rows))
        off = body_off + packed_sz
    # An order may name a pattern the file has not got: 64 blank rows (heard in FT2.EXE).
    while h.pattern_count <= max((o for o in h.order_list[:h.order_count] if o < 0xFE), default=-1):
        patterns.append(([[XMRow() for _ in range(64)] for _ in range(h.channels)], 64))
        h.pattern_count += 1
    return patterns, off


# ── Instrument / sample parser ────────────────────────────────────────────────

def parse_instruments(data: bytes, h: XMHeader, off_start: int) -> list:
    insts = []
    off = off_start
    for ii in range(h.instrument_count):
        if off + 29 > len(data):
            for k in range(ii, h.instrument_count):
                warn('silent', f"  warning: truncated instrument {k} at offset {off}", f'#{k + 1}')
            break
        hdr_size = _read_u32(data, off)
        name = data[off + 4:off + 26].rstrip(b'\x00 ').decode('latin-1', errors='replace')
        # type byte at +26 ignored (almost always 0)
        n_samples = _read_u16(data, off + 27)

        inst = XMInstrument()
        inst.name = name
        inst.sample_count = n_samples
        inst.keymap = [0] * 96
        inst.vol_env_pts = []
        inst.pan_env_pts = []
        inst.vol_env_count = 0
        inst.pan_env_count = 0
        inst.vol_sustain = 0
        inst.vol_loop_start = 0
        inst.vol_loop_end = 0
        inst.pan_sustain = 0
        inst.pan_loop_start = 0
        inst.pan_loop_end = 0
        inst.vol_env_type = 0
        inst.pan_env_type = 0
        inst.vib_type = 0
        inst.vib_sweep = 0
        inst.vib_depth = 0
        inst.vib_rate = 0
        inst.fadeout = 0
        inst.samples = []

        if n_samples == 0:
            insts.append(inst)
            off += hdr_size
            continue

        # Extended header begins at off + 29 (per LoaderXM.cpp:162)
        ext = off + 29
        if ext + 214 > len(data):
            warn('silent', f"  warning: truncated extended header for inst {ii}", f'#{ii + 1}')
            insts.append(inst)
            off += hdr_size
            continue

        sample_hdr_size = _read_u32(data, ext)        # 4 bytes
        inst.keymap     = list(data[ext + 4:ext + 100])  # 96 bytes
        # Volume envelope: 12 × (frame:u16, value:u16) = 48 bytes at ext+100
        for k in range(12):
            fr  = _read_u16(data, ext + 100 + k * 4)
            val = _read_u16(data, ext + 100 + k * 4 + 2)
            inst.vol_env_pts.append((fr, val))
        # Panning envelope at ext+148
        for k in range(12):
            fr  = _read_u16(data, ext + 148 + k * 4)
            val = _read_u16(data, ext + 148 + k * 4 + 2)
            inst.pan_env_pts.append((fr, val))
        inst.vol_env_count  = data[ext + 196]
        inst.pan_env_count  = data[ext + 197]
        inst.vol_sustain    = data[ext + 198]
        inst.vol_loop_start = data[ext + 199]
        inst.vol_loop_end   = data[ext + 200]
        inst.pan_sustain    = data[ext + 201]
        inst.pan_loop_start = data[ext + 202]
        inst.pan_loop_end   = data[ext + 203]
        inst.vol_env_type   = data[ext + 204]
        inst.pan_env_type   = data[ext + 205]
        inst.vib_type       = data[ext + 206]
        inst.vib_sweep      = data[ext + 207]
        inst.vib_depth      = data[ext + 208]
        inst.vib_rate       = data[ext + 209]
        inst.fadeout        = _read_u16(data, ext + 210)
        # 2 reserved bytes at ext+212

        off += hdr_size

        # Sample headers (40 bytes each per xm-form.txt:262-283)
        sample_hdrs_off = off
        sample_hdrs = []
        for si in range(n_samples):
            sh = sample_hdrs_off + si * sample_hdr_size
            if sh + 40 > len(data):
                warn('silent', f"  warning: truncated sample header inst {ii} sample {si}", f'#{ii + 1}')
                break
            s = XMSample()
            s.length      = _read_u32(data, sh + 0)
            s.loop_start  = _read_u32(data, sh + 4)
            s.loop_length = _read_u32(data, sh + 8)
            s.volume      = data[sh + 12]
            s.finetune    = struct.unpack_from('b', data, sh + 13)[0]   # signed
            s.flags       = data[sh + 14]
            s.panning     = data[sh + 15]
            s.rel_note    = struct.unpack_from('b', data, sh + 16)[0]   # signed
            # reserved byte at +17
            s.name        = data[sh + 18:sh + 40].rstrip(b'\x00 ').decode('latin-1', errors='replace')
            s.is_16bit    = bool(s.flags & XM_SMP_16BIT)
            loop_type     = s.flags & XM_SMP_LOOP_MASK
            s.pingpong    = (loop_type == XM_SMP_LOOP_PINGPONG)
            s.sample_data = b''
            sample_hdrs.append(s)
        off = sample_hdrs_off + n_samples * sample_hdr_size

        # Sample data follows immediately after all sample headers
        for s in sample_hdrs:
            if s.length == 0:
                continue
            raw = data[off:off + s.length]
            off += s.length
            # Integrate delta encoding
            if s.is_16bit:
                deltas = struct.unpack(f'<{len(raw) // 2}h', raw[:len(raw) & ~1])
                pcm = struct.pack(f'<{len(deltas)}H', *[v & 0xFFFF for v in itertools.accumulate(deltas)])
                # Update length / loop fields to be in sample units (not byte units)
                s.length      //= 2
                s.loop_start  //= 2
                s.loop_length //= 2
                s.sample_data = pcm
            else:
                # signed-stored, will be flipped by normalise_sample
                s.sample_data = bytes([v & 0xFF for v in itertools.accumulate(raw)])

            # Normalise to unsigned 8-bit mono
            s.sample_data = normalise_sample(
                s.sample_data, signed=True, is_16bit=s.is_16bit,
                is_stereo=False, name=s.name or '<unnamed>'
            )
            # length is now in 8-bit mono samples
            s.length = len(s.sample_data)
            s.loop_start  = min(s.loop_start, s.length)
            s.loop_length = max(0, min(s.loop_length, s.length - s.loop_start))

        inst.samples = sample_hdrs
        insts.append(inst)

    return insts, off


# ── The keyboard ──────────────────────────────────────────────────────────────

def key_sample(ins: XMInstrument, key: int):
    """The sample `key` (1…96) of an instrument plays, or None."""
    i = ins.keymap[key - 1] if ins is not None and ins.keymap else 0
    s = ins.samples[i] if ins is not None and 0 <= i < len(ins.samples) else None
    return s if s is not None and s.sample_data else None


def sample_at(ins: XMInstrument, pitch: float):
    """The sample of the key whose part of the pitch axis holds `pitch` (note
    words): the one Taud strikes there, but for the pins of keep_samples_xm."""
    return key_sample(ins, bisect.bisect_right(XM_KEY_WORDS, pitch))


def xm_zones(ins: XMInstrument, pins: dict) -> list:
    """An instrument's keyboard as [first word, last word, sample or None], from
    one end of the pitch axis to the other. `pins`: {word: sample}, the single
    words at which another sample is struck than the key's own (keep_samples_xm)."""
    starts = {word: key_sample(ins, key) for key, word in enumerate(XM_KEY_WORDS, 1)}
    for word in sorted(pins):
        starts.setdefault(word + 1, sample_at(ins, word + 1))
        starts[word] = pins[word]
    zones = []
    for word in sorted(starts):
        if not zones or zones[-1][2] is not starts[word]:
            zones.append([word, 0xFFFF, starts[word]])
    for zone, after in zip(zones, zones[1:]):
        zone[1] = after[0] - 1
    return zones


# ── Note / volume column / effect translation ────────────────────────────────

def encode_note_xm(xm_note: int, tune: float = 0.0) -> int:
    """XM raw note (1..96), `tune` semitones off its key → Taud 4096-TET pitch.

    XM note 1 = C-0; note 49 = C-4 (matches Taud TAUD_C4 anchor).
    """
    if xm_note == XM_NOTE_OFF:
        return NOTE_KEYOFF
    if xm_note == XM_NOTE_CUT:
        return NOTE_CUT
    if 1 <= xm_note <= 96:
        semis = xm_note - XM_RELNOTE_C4 + tune
        return note_pitch(max(0x20, TAUD_C4 + semis * 4096 / 12))
    return NOTE_NOP


def decode_volcol_xm(vc: int, amiga_mode: bool = False, speed: int = 6, reps: int = 0, lost: int = 0):
    """Decode XM volume column byte.

    Returns (vol, pan_set, aux_effect):
      vol               : the Taud volume column (wide units; COL_EMPTY for none)
      pan_set           : an azimuth 0..255 for the pan column, or None
      aux_effect        : (Taud op, arg) folded into main effect slot if
                          unoccupied, dropped otherwise

    XM vol-col byte ranges (xm-form.txt:958-1030):
      0x10..0x50  Set volume value-0x10 (0..64)
      0x60..0x6F  Volume slide down (nybble = speed)
      0x70..0x7F  Volume slide up
      0x80..0x8F  Fine volume slide down
      0x90..0x9F  Fine volume slide up
      0xA0..0xAF  Set vibrato speed (nybble)
      0xB0..0xBF  Vibrato with depth (nybble)
      0xC0..0xCF  Set panning (nybble << 4)
      0xD0..0xDF  Panning slide left
      0xE0..0xEF  Panning slide right
      0xF0..0xFF  Tone portamento (nybble × 16)
    """
    if vc == 0:
        return COL_EMPTY, None, None
    if 0x10 <= vc <= 0x50:
        # Set volume 0..64 → the wide column's 0..255
        return vcol_set(vol_from64(vc - 0x10)), None, None
    nybble = vc & 0xF
    if 0x60 <= vc <= 0x6F:
        return vcol_slide(-nybble, *slide_ticks(speed, reps, lost)), None, None
    if 0x70 <= vc <= 0x7F:
        return vcol_slide(nybble, *slide_ticks(speed, reps, lost)), None, None
    if 0x80 <= vc <= 0x8F:
        return vcol_fine64(-nybble), None, None          # fine slide down
    if 0x90 <= vc <= 0x9F:
        return vcol_fine64(nybble), None, None           # fine slide up
    if 0xA0 <= vc <= 0xAF:
        # Set vibrato speed: remembered, and nothing vibrates
        # (resolve_ft2_vibrato).
        return COL_EMPTY, None, None
    if 0xB0 <= vc <= 0xBF:
        return COL_EMPTY, None, None        # vibrato: build_pattern_xm, from cell.vib
    if 0xC0 <= vc <= 0xCF:
        # Set panning: FT2 sets the pan to nybble << 4 (v_SetPan,
        # cs:0890), so CF is $F0, not hard right.
        return COL_EMPTY, nybble << 4, None
    if 0xD0 <= vc <= 0xDF:
        return COL_EMPTY, None, None  # pan slide left: consumed via pan_override below
    if 0xE0 <= vc <= 0xEF:
        return COL_EMPTY, None, None
    if 0xF0 <= vc <= 0xFF:
        # Tone portamento: nybble × 16 → TOP_G argument in linear units.
        spd_period = nybble * 16
        return COL_EMPTY, None, (TOP_G, round(spd_period * 64 / 3) & 0xFFFF)
    return COL_EMPTY, None, None


def _xm_volcol_pan_override(vc: int, speed: int = 6, reps: int = 0, lost: int = 0):
    """Returns (pan_sel, pan_value) for vol-col D/E pan slides, or None."""
    if vc == 0xD0:
        # FT2 bug (v_PanSlideLeft, cs:0E93): a slide left of 0 sets the pan
        # to 0 on every tick but the first. A slide left by the column's
        # largest step does the same: nothing on tick 0, hard left from tick
        # 1. (OpenMPT test suite: PanSlideZero.xm.)
        return (SEL_DOWN, 0xFF)
    if 0xD0 <= vc <= 0xEF:
        theirs, ours = slide_ticks(speed, reps, lost)
        by = half_up((vc & 0xF) * theirs / ours) if ours else 0
        return (SEL_DOWN if vc < 0xE0 else SEL_UP, by) if by else None
    return None


def ft2_vibrato_s_arg(x: int) -> int:
    """The S $3 argument for FT2's vibrato waveform E4x. FT2's vibrato, as
    ProTracker's, bends the pitch DOWN first (doVibrato, cs:0C92: the offset
    goes onto the PERIOD in the first half-cycle), so every shape is Taud's
    half a cycle on: sine down first, the ramp down from the middle line, the
    square from the trough. $3 is a square too (no random). Bit 2 keeps the
    phase over a new note."""
    shape = LFO_SQUARE if (x & 3) == 3 else x & 3
    return lfo_s_arg(3, shape | LFO_HALF, (x & 4) != 0)


# FT2's auto-vibrato types as Taud's LFO_WAVE codes (cs:118C,
# which adds the wave to the PERIOD; these are by PITCH, as FT2's editor names
# the ramps): 0 sine, up first; 1 square, up first, both
# sides; 2 ramp down from the middle line; 3 ramp up from the middle line.
XM_AUTOVIB_WAVES = (LFO_SINE, LFO_SQUARE, LFO_RAMP_DOWN | LFO_HALF, LFO_RAMP_UP | LFO_HALF)


def slide_ticks(speed: int, reps: int, lost: int = 0) -> tuple:
    """How often FT2 slides on a row, and how often Taud does: the repeats of a
    delayed row (EEx) run no first-tick effects in FT2, but the per-tick ones
    on every tick, the first included (tickReplayer). `lost`: ticks Taud rests
    on besides, under a note delay all that come before the note and its own."""
    ours = (speed - 1) * (reps + 1)
    return ours + reps, max(0, ours - lost)


def ft2_vibrato_depth(depth: int, amiga_mode: bool) -> int:
    """4xy's depth as H's byte. FT2 swings 255 × depth ÷ 32 of its periods to
    each side (doVibrato), which in a linear song are 1/64 semitone each; H's
    peak is 127/64 note-word units for each of depth. In an Amiga song it is
    more of a pitch the higher the note, and the byte is the middle octave's.
    Over 255 only a wide vibrato says it (wide_depth)."""
    if amiga_mode:
        return depth * 0x11
    return half_up((255 * depth >> 5) * 4096 / 768 * 64 / 127)


def ft2_arpeggio(arg: int, speed: int) -> tuple:
    """0xy's two offsets in the order Taud's J plays them (note, first, second,
    note, …). FT2 counts the ticks of a row DOWN (arpeggio, arpeggioTab): at a
    speed that divides by 3 it plays note, y, x. At any other the round starts
    elsewhere — note, note, y, x at 4, note, x, note, y, x at 5 — which no J
    can say, and x, y has the most ticks right."""
    x, y = arg >> 4, arg & 0xF
    return (y, x) if speed % 3 == 0 else (x, y)


def ft2_break_row(arg: int) -> int:
    """Dxy's row, in decimal digits; past 63 it is 0 (cs:08D8)."""
    row = (arg >> 4) * 10 + (arg & 0xF)
    return row if row < PATTERN_ROWS else 0


def encode_effect_xm(cmd: int, arg: int, ch: int = 0, row: int = 0,
                     amiga_mode: bool = False, speed: int = 6, reps: int = 0, slide: int = None) -> tuple:
    """Map an XM effect (cmd, arg) → (taud_op, taud_arg16, vol_override, pan_override).

    XM effect numbers per XModule.cpp:1303 / xm-form.txt:690-743. `slide` is
    the step of 1xx, 2xx, E1x, E2x, X1x or X2x as follow_ft2_voices has it,
    where it is known.
    """
    # 0 with arg=0 = true no-op; 0 with arg!=0 = arpeggio.
    if cmd == 0x00:
        if arg == 0:
            return (TOP_NONE, 0, None, None)
        first, second = ft2_arpeggio(arg, speed)
        return (TOP_J, (J_SEMI_TABLE[first] << 8) | J_SEMI_TABLE[second], None, None)

    theirs, ours = slide_ticks(speed, reps)

    if slide is not None and (cmd in (0x01, 0x02) or arg >> 4 in (0x1, 0x2) and cmd in (0x0E, 0x21)):
        up = cmd == 0x01 or cmd in (0x0E, 0x21) and arg >> 4 == 0x1
        fine = 0 if cmd in (0x01, 0x02) else 0xF000
        return (TOP_F if up else TOP_E, fine | slide, None, None) if slide else (TOP_NONE, 0, None, None)

    if cmd in (0x01, 0x02):
        # Porta up, down: arg in period units (Amiga) or 1/16 semitones.
        unit = 1 if amiga_mode else 64 / 3
        by = half_up(arg * unit * theirs / ours) if reps and ours else round(arg * unit)
        return (TOP_F if cmd == 0x01 else TOP_E, by & 0xFFFF, None, None)

    if cmd == 0x03:
        # Tone portamento: always linear regardless of mode.
        return (TOP_G, round(arg * 64 / 3) & 0xFFFF, None, None)

    if cmd in (0x04, 0x06):
        return (TOP_NONE, 0, None, None)            # build_pattern_xm, from cell.vib

    if cmd == 0x05:
        # Tone porta + vol slide → Taud L verbatim. The XM source byte goes
        # straight into L's high byte; the engine handles the combined
        # porta-continuation + vol-slide semantics natively (see
        # TAUD_NOTE_EFFECTS.md §L). XM's 500 (arg = 0) recall is honoured by
        # Taud's L $0000 recall against L's own private memory, so a 500 row
        # plays the previously emitted slide rate. This avoids the volume-
        # column collision that the H+vol-col split form caused on rows
        # already carrying a vol-column SET.
        # Only the slide nibble that acts crosses: FT2 lets up win where L
        # lets down win (pt_slide_nibbles). A slide by 15 acts on the first
        # tick too in Taud: 14, where build_pattern has no column for it.
        return (TOP_L, min_nibble14(pt_slide_nibbles(arg)) << 8, None, None)

    if cmd == 0x07:
        if not theirs:
            return (TOP_NONE, 0, None, None)
        return (TOP_R, lfo_speed_byte(arg >> 4, theirs, speed * (reps + 1)) << 8 | (arg & 0xF) * 0x10, None, None)

    if cmd == 0x08:
        # Set panning 0..255 → the pan column's azimuth, as it stands.
        return (TOP_NONE, 0, None, pcol_set(ft2_pan(arg & 0xFF)))

    if cmd == 0x09:
        return (TOP_O, (arg & 0xFF) << 8, None, None)

    if cmd == 0x0A:
        # Volume slide, read as FT2 reads it (and ProTracker): the up nibble
        # wins, and $F is a speed, never a fine slide — see pt_volume_slide.
        # A slide by 15, or one on a delayed row, comes back as a volume-column
        # slide. (Beside a volume command in the row's own volume column it never
        # gets here: settle_volumes_xm.)
        if reps:
            xy = pt_slide_nibbles(arg)
            return (TOP_NONE, 0, vcol_slide(xy >> 4 or -xy, theirs, ours), None)
        return pt_volume_slide(arg)

    if cmd == 0x0B:
        # Position jump — order index translated to Taud cue at remap time.
        return (TOP_B, arg & 0xFF, None, None)

    if cmd == 0x0C:
        # Set volume 0..64 → vol column SEL_SET (0..255).
        return (TOP_NONE, 0, vcol_set(vol_from64(arg)), None)

    if cmd == 0x0D:
        return (TOP_C, ft2_break_row(arg), None, None)

    if cmd == 0x0E:
        # Extended commands E0x..EFx — fold into Taud TOP_S sub-codes
        # where possible.
        sub = (arg >> 4) & 0xF
        val = arg & 0xF
        # Fine porta up E1x / down E2x:
        if sub == 0x1:
            # Fine porta up: TOP_F's fine form. FT2 moves the period by x × 4
            # once (finePitchSlideUp, cs:0934) — the step a tick of 1xx takes,
            # so it scales as 1xx does: × 64/3 in linear songs (1/16 semitone
            # a unit), and x whole ProTracker periods in Amiga songs (FT2's
            # Amiga periods are four times ProTracker's).
            # On a delayed row FT2 takes it once and Taud on every repeat.
            by = half_up(val * (1 if amiga_mode else 64 / 3) / (reps + 1))
            return (TOP_F, 0xF000 | by, None, None) if by else (TOP_NONE, 0, None, None)
        if sub == 0x2:
            by = half_up(val * (1 if amiga_mode else 64 / 3) / (reps + 1))
            return (TOP_E, 0xF000 | by, None, None) if by else (TOP_NONE, 0, None, None)
        # E3x glissando control / E4x vibrato wave / E5x finetune /
        # E7x tremolo wave / E9x retrigger / EAx fine vol up / EBx fine
        # vol down / ECx note cut / EDx note delay / EEx pattern delay.
        if sub == 0xC and val == 0:
            # EC0 cuts at tick 0 in FastTracker 2 and leaves the channel at
            # volume 0. S $C0 is ScreamTracker's no-op, so the cut becomes the
            # volume it leaves behind (build_pattern lets it beat the column).
            return (TOP_NONE, 0, vcol_set(0), None)
        if sub in (0xC, 0xD, 0xE):
            return (TOP_S, (sub << 12) | (val << 8), None, None)
        if sub == 0x3:
            # Glissando control → S $1x.
            return (TOP_S, 0x1000 | (val << 8), None, None)
        if sub == 0x4:
            return (TOP_S, ft2_vibrato_s_arg(val), None, None)
        if sub == 0x7:
            # Tremolo waveform (E7x → S $4x); bit 2 (no restart on a new
            # note) is Taud's too. $3 is a square, as $2 (tremolo, cs:0CF2);
            # its ramp changes shape from row to row (mark_tremolo_ramps_xm).
            w = val & 3
            return (TOP_S, lfo_s_arg(4, LFO_SQUARE if w == 3 else w, (val & 4) != 0), None, None)
        if sub == 0x5:
            # Set finetune: in the note's own pitch (follow_ft2_voices).
            return (TOP_NONE, 0, None, None)
        if sub == 0x6:
            # XM E6x = pattern loop (E60 sets loop start, E6x with x>0 loops
            # x times). Maps directly onto Taud SBx, which has identical
            # semantics — the engine handles per-voice loopStartRow /
            # loopCount in applySEffect (sub 0xB).
            return (TOP_S, 0xB000 | (val << 8), None, None)
        if sub == 0x8:
            # Pan position 0..15 → set pan column (XM nybble × 17 → 8-bit).
            return (TOP_NONE, 0, None, pcol_set(ft2_pan((val << 4) | val)))
        if sub == 0x9:
            # Placed by build_pattern (place_retrigs_xm).
            return (TOP_NONE, 0, None, None)
        if sub == 0xA:
            # Fine vol up: vol col fine slide
            return (TOP_NONE, 0, vcol_fine64(val & 0xF), None)
        if sub == 0xB:
            # Fine vol down
            return (TOP_NONE, 0, vcol_fine64(-(val & 0xF)), None)
        if sub == 0xF:
            # E$Fx in XM is unused (or "Funk repeat" in old PT) — drop.
            vprint(f"    dropped EF{val:X} (unused / funk) at ch{ch} row{row}")
            return (TOP_NONE, 0, None, None)
        return (TOP_NONE, 0, None, None)

    if cmd == 0x0F:
        # Set speed if arg < 0x20, else set tempo (BPM).
        if arg == 0:
            return (TOP_NONE, 0, None, None)
        if arg < 0x20:
            return (TOP_A, (arg & 0xFF) << 8, None, None)
        # Tempo: Taud T uses bias of -25 in stored form; mirror it2taud:
        return (TOP_T, ((arg - 0x19) & 0xFF) << 8, None, None)

    if cmd == 0x10:
        # Set global volume 0..64 → Taud V (×4 to fit 0..255).
        taud_v = min(arg * 4, 0xFF)
        return (TOP_V, (taud_v & 0xFF) << 8, None, None)

    if cmd == 0x11:
        # Taud's argument already (resolve_ft2_global_slides).
        return (TOP_W, (arg & 0xFF) << 8, None, None)

    if cmd == 0x14:
        # Key off (delayed): TAUD_NOTE_EFFECTS.md "S $Dxny" compat note —
        # FastTracker Kxx maps to S $D00xx (x=0 no delay-to-trigger, n=0 note
        # off, y=xx ticks after row start). The row keeps its own empty note
        # column — the engine's $n follow-up action applies to whichever note
        # is already sounding on the channel (see row.js's note===0 branch).
        # K00 (arg=0) has no follow-up window at all (y=0 disables the S$D
        # action per the "$y is zero" case), so it forces an immediate
        # key-off note instead, same as before.
        if arg == 0:
            return (TOP_NONE, 0, None, None)   # caller forces note=NOTE_KEYOFF
        y = min(arg, 0xF)
        if arg > 0xF:
            vprint(f"    K{arg:02X} clamped to y={y:X} (S $D range) at ch{ch} row{row}")
        return (TOP_S, 0xD000 | y, None, None)

    if cmd == 0x15:
        return (TOP_NONE, 0, None, None)   # the Z $DFxx of cell.envelope, where it moves one

    if cmd == 0x19:
        # Pan slide → a pan-column slide, in azimuth units as FT2's. FT2
        # reads Pxy its own way (panningSlide, cs:0DEC): the right nibble
        # wins whenever it is set, every tick after the first, and $F is a
        # speed, never a fine slide — not ST3's D rule.
        by = half_up((arg >> 4 or arg & 0xF) * theirs / ours) if ours else 0
        if by:
            return (TOP_NONE, 0, None, (SEL_UP if arg >> 4 else SEL_DOWN, by))
        return (TOP_NONE, 0, None, None)

    if cmd == 0x1B:
        # Multi retrig: placed by build_pattern (place_retrigs_xm).
        return (TOP_NONE, 0, None, None)

    if cmd == 0x1D:
        # Tremor Txy → I $0x0y: on x+1 ticks, off y+1 (FT2 tremor(): each
        # phase is its nibble + 1). Taud's I counts whole ticks per byte.
        return (TOP_I, ((arg >> 4) << 8) | (arg & 0xF), None, None)

    if cmd == 0x21:
        # Extra-fine porta X1x / X2x: FT2 moves the period by x once
        # (extraFinePitchSlide), a quarter of E1x's step — Taud's fine form
        # at round(x × 16/3) in linear songs (1/64 semitone). In Amiga songs a
        # quarter period cannot be written: follow_ft2_voices has
        # already summed them into E1x / E2x by then, so none reach here.
        # (Taud has no extra-fine form: E/F $E0xx is a COARSE slide.)
        sub = (arg >> 4) & 0xF
        val = arg & 0xF
        if sub == 6:
            # X6x: ModPlug's fine pattern delay (an extension FT2 ignores;
            # OpenMPT plays it in XM): the row runs x ticks longer, summed
            # over the row's lanes — Taud's S $6x00 exactly.
            return (TOP_S, 0x6000 | (val << 8), None, None) if val else (TOP_NONE, 0, None, None)
        if amiga_mode or val == 0:
            return (TOP_NONE, 0, None, None)
        if sub == 1:
            return (TOP_F, 0xF000 | max(1, half_up(val * 16 / 3 / (reps + 1))), None, None)
        if sub == 2:
            return (TOP_E, 0xF000 | max(1, half_up(val * 16 / 3 / (reps + 1))), None, None)
        return (TOP_NONE, 0, None, None)

    return (TOP_NONE, 0, None, None)


# ── Pattern splitting (XM-specific; mirrors it2taud's $02xx policy) ──────────

# FastTracker 2's effect memories (FT2.EXE's lane record), resolved at
# conversion time: Taud's cohorts differ (D, K and L private where FT2's A, 5
# and 6 share one; E and F shared where FT2's 1xx and 2xx are private), and
# some XM recalls have no Taud counterpart at all (A00 converts to nothing).
# Keyed by the XM effect number; the value is the memory's name.
_FT2_WHOLE_MEM = {
    0x01: 'pitch_up',     # pitchSlideUpSpeed
    0x02: 'pitch_down',   # pitchSlideDownSpeed
    0x05: 'vol_slide',    # portaPlusVolSlide → volSlide
    0x06: 'vol_slide',    # vibratoPlusVolSlide → volSlide
    0x0A: 'vol_slide',    # volSlide
    0x11: 'gvol_slide',   # globVolSlideSpeed
    0x19: 'pan_slide',    # panningSlideSpeed
    0x1D: 'tremor',       # tremorParam
}
# E-subcommands and X-subcommands with a private nibble memory each.
_FT2_E_MEM = {0x1: 'fine_up', 0x2: 'fine_down', 0xA: 'fvol_up', 0xB: 'fvol_down'}
_FT2_X_MEM = {0x1: 'xfine_up', 0x2: 'xfine_down'}


def mark_vibrato_waves_xm(patterns: list, n_channels: int) -> None:
    """In place, in play order (`patterns` the per-position copies, [(grid,
    rows)]): give every vibrato row (4xy, 6xy, a volume column Bx) the
    channel's E4x waveform as it stands there. build_pattern_xm writes it
    beside the vibrato as S $3x: FT2's DEFAULT shape — its sine, down first —
    is not Taud's, and a waveform written once would be missed by playback
    started later."""
    wave = [0] * n_channels
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                if cell.effect == 0x0E and ((cell.effect_arg >> 4) & 0xF) == 0x4:
                    wave[ch] = cell.effect_arg & 0xF
                if cell.effect in (0x04, 0x06) or 0xB0 <= cell.volcol <= 0xBF:
                    cell.vib_wave = wave[ch]


def resolve_ft2_recalls(patterns: list, n_channels: int) -> int:
    """In place, in play order: give every FT2 recall (a zero argument that
    reuses the effect's memory) the value FT2 recalls there, so the Taud
    engine's own memories — whose cohorts differ — are never relied on.

    `patterns` is the song's per-POSITION copies, [(grid, rows)], in play
    order. Also resolves the two memories with rules of their own:

    * 9xx (sample offset) updates its memory only when a note TRIGGERS beside
      it — not a key-off, not under a tone portamento (triggerNote,
      cs:0361); anywhere else FT2 ignores it, so it is dropped. A 900
      with nothing remembered is no offset at all, and dropped too.
    * Rxy (multi retrig) remembers each nibble on its own
      (doMultiNoteRetrig: x the volume change, y the speed).

    A recall with NOTHING remembered slides by 0 in FT2, so it is dropped:
    left as a zero, it would recall whatever Taud's own (differently shared)
    memory holds — an E13 before a first 100 is Taud's E/F memory. Kept
    instead: 500 / 600 (the portamento or vibrato still runs, and with FT2's
    slide memory empty Taud's L / K memory is too) and T00 (FT2's tremor
    still runs, on 1 tick and off 1, as Taud's I $0000 does).

    Returns the number of cells changed."""
    keep_empty = {0x05, 0x06, 0x1D}

    def drop(cell):
        cell.effect, cell.effect_arg = 0, 0

    mem = [dict() for _ in range(n_channels)]
    changed = 0
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                m = mem[ch]
                fx, arg = cell.effect, cell.effect_arg
                if fx in _FT2_WHOLE_MEM:
                    key = _FT2_WHOLE_MEM[fx]
                    if arg == 0:
                        if m.get(key):
                            cell.effect_arg = m[key]
                            changed += 1
                        elif fx not in keep_empty:
                            drop(cell)
                            changed += 1
                    else:
                        m[key] = arg
                elif fx == 0x0E and (arg >> 4) in _FT2_E_MEM:
                    key = _FT2_E_MEM[arg >> 4]
                    if arg & 0xF == 0:
                        if m.get(key):
                            cell.effect_arg = (arg & 0xF0) | m[key]
                        else:
                            drop(cell)
                        changed += 1
                    else:
                        m[key] = arg & 0xF
                elif fx == 0x21 and (arg >> 4) in _FT2_X_MEM:
                    key = _FT2_X_MEM[arg >> 4]
                    if arg & 0xF == 0:
                        if m.get(key):
                            cell.effect_arg = (arg & 0xF0) | m[key]
                        else:
                            drop(cell)
                        changed += 1
                    else:
                        m[key] = arg & 0xF
                elif fx == 0x1B:
                    vol = (arg >> 4) or m.get('retrig_vol', 0)
                    spd = (arg & 0xF) or m.get('retrig_speed', 0)
                    m['retrig_vol'], m['retrig_speed'] = vol, spd
                    if (vol << 4 | spd) != arg:
                        cell.effect_arg = vol << 4 | spd
                        changed += 1
                elif fx == 0x09:
                    porta = (cell.volcol & 0xF0) == 0xF0
                    triggers = 1 <= cell.note <= 96 and not porta
                    if triggers and arg:
                        m['offset'] = arg
                    elif triggers and m.get('offset'):
                        cell.effect_arg = m['offset']
                        changed += 1
                    else:
                        cell.effect, cell.effect_arg = 0, 0
                        changed += 1
    return changed


def mark_ft2_resets(patterns: list, n_channels: int, instruments: list) -> int:
    """FT2 resets a channel's volume and pan whenever a row carries an
    instrument number (resetVolumes, cs:037B), to `oldVol` / `oldPan`: the
    volume and panning of the sample the LAST TRIGGERED note played
    (triggerNote), not of the instrument the row names. Where the row
    triggers a note, that note's sample is the one, and Taud's default pan /
    volume at the trigger say the same. Where it does not — an instrument
    alone, beside a key-off or K00, or beside a tone portamento (3xx, 5xy,
    volume column Mx) — Taud re-seeds no pan at all and the volume from the
    named instrument, so the row is marked with FT2's values for
    build_pattern_xm to write as SETs (the row's own volume or pan commands,
    which FT2 applies after the reset, still win there).

    The instrument number on such a row does not change what is sounding
    either: FT2 only remembers it for the next note (instrNum), while the
    playing instrument (instrPtr) and sample stay — and Taud's instrument
    byte alone would switch the sounding note to the named record. So the
    row is made to name the SOUNDING instrument (keep_samples_xm sees to its
    sample), and the next note that would have inherited the new number names
    it explicitly. ("If a tone portamento effect is encountered, the
    instrument number next to it is always interpreted as the instrument
    number of the currently playing instrument": 3xxins.xm;
    NoteOffInstrChange.xm.)

    Walks the per-position copies in play order. Returns the rows marked.
    (OpenMPT test suite: PanMemory2.xm, 3xxins.xm.)"""
    instr = [0] * n_channels
    playing = [0] * n_channels          # instrPtr's number, 0 before any
    old_pan = [128] * n_channels
    old_vol = [0] * n_channels          # no note yet: an instrument alone sets this
    marked = 0
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                inst = cell.inst if 1 <= cell.inst <= 128 else 0
                if inst:
                    instr[ch] = inst
                porta = cell.effect in (0x03, 0x05) or (cell.volcol & 0xF0) == 0xF0
                k00 = cell.effect == 0x14 and cell.effect_arg == 0
                if 1 <= cell.note <= 96 and not porta and not k00:
                    if not inst and instr[ch] != playing[ch]:
                        cell.inst = instr[ch]
                        if cell.kept is not None:
                            cell.vol_reset, cell.pan_reset = cell.kept
                    if cell.smp is not None:        # picked up again: the voice there is
                        cell.inst = cell.by
                    playing[ch] = cell.by or instr[ch]
                    i = playing[ch]
                    smp = cell.smp or (key_sample(instruments[i - 1], cell.note) if 1 <= i <= len(instruments) else None)
                    if smp is not None:
                        old_pan[ch], old_vol[ch] = smp.panning, smp.volume
                    if inst:
                        cell.note_pan, cell.note_vol = old_pan[ch], old_vol[ch]
                elif inst:
                    cell.pan_reset = old_pan[ch]
                    cell.vol_reset = old_vol[ch]
                    if playing[ch]:
                        cell.inst = playing[ch]
                    marked += 1
    return marked


def keep_samples_xm(patterns: list, n_channels: int, instruments: list, ratios: dict, struck: dict) -> dict:
    """In place, in play order: every note on the sample FastTracker 2 plays it
    with, and struck as often as there. FT2 takes the sample of the note's KEY;
    Taud finds it by the PITCH the note is struck at (engine spec §5.4). They
    part in an instrument of more than one sample, at a note struck off its key
    (E5x, one picked up between two keys) whose pitch is in another sample's part
    of the keyboard: that one note word gets a zone of its own (`struck`,
    {(instrument, word): sample}, over all the songs of the file; xm_zones). It
    is struck two words off, 0.6 cents, where no other note is: FT2's pitches are
    5 words apart and more. A word taken all the same, by a note that has another
    sample there, sends the later note to the next free one.

    An instrument number beside a pitch slide or a glide without a note is left
    out (`cell.unnamed`), where Taud would strike the lane again, and the row says
    all it does: the volume, the pan (mark_ft2_resets) and Z $DF00.

    A 9xx starts no sample but its own note's, and is scaled with that one
    (`ratios`). After mark_ft2_resets. Returns counts by kind."""
    lane, did = [0] * n_channels, {}

    def count(what):
        did[what] = did.get(what, 0) + 1

    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                fx, sub = cell.effect, cell.effect_arg >> 4
                if 1 <= cell.inst <= len(instruments):
                    lane[ch] = cell.inst
                ins = instruments[lane[ch] - 1] if lane[ch] else None
                porta = fx in (0x03, 0x05) or (cell.volcol & 0xF0) == 0xF0
                k00 = fx == 0x14 and cell.effect_arg == 0
                strikes = 1 <= cell.note <= 96 and not porta and not k00
                if fx == 0x09 and not strikes:
                    cell.effect = cell.effect_arg = 0
                if ins is None:
                    continue
                if strikes:
                    smp = cell.smp or key_sample(ins, cell.note)
                    if smp is None:
                        continue
                    cell.ratio = ratios.get(smp, 1.0)
                    if len(ins.samples) < 2:
                        continue
                    word = int(encode_note_xm(cell.note, cell.tune))
                    away = 0 if sample_at(ins, word) is smp else 2
                    by = next(d for d in (n if word < 0x8000 else -n for n in range(away, 64))
                              if struck.get((lane[ch], word + d), smp) is smp)
                    cell.tune += by * 12 / 4096
                    struck[lane[ch], word + by] = smp
                    if by:
                        count('note(s) struck off their keys')
                elif (cell.inst and cell.begins is not None and not cell.note and not k00
                        and (porta or fx in (0x01, 0x02) or fx in (0x0E, 0x21) and sub in (0x1, 0x2))):
                    cell.unnamed = True
                    if cell.envelope is None and cell.begins:
                        cell.envelope = 0x00
                    count('instrument number(s) left out')
    return did


def rewrite_delayed_keyoffs(patterns: list, n_channels: int, instruments: list) -> int:
    """A key-off with a note delay (=== beside EDx) is not a key-off in FT2.
    At the delay tick FT2's noteDelay (cs:0F07) runs triggerNote(NOTE_OFF) — the
    key-off, which zeroes the volume of an instrument without a volume
    envelope — then resetVolumes if the row names an instrument, then
    triggerInstrument, which CLEARS the key-off, rewinds the envelopes and
    resets the fadeout. What is left, by case:

    * an instrument number on the row: the volume and pan come back and
      nothing is released — Taud's instrument byte alone, delayed (the note
      is dropped, the EDx stays);
    * no instrument, no volume envelope: the volume is 0 from tick x and
      nothing is released — Taud's S $Cx00, which keeps the sample running
      for a later volume command (the EDx becomes ECx);
    * no instrument, a volume envelope: only the envelopes rewind — Z $DF00
      under the row's S $Dx, which follow_ft2_voices has written by now.

    A row whose volume column also acts is left as it was. Walks the
    per-position copies in play order. Returns the rows rewritten.
    (OpenMPT test suite: NoteOffFadeNoEnv.xm, OffDelay.xm.)"""
    instr = [0] * n_channels
    done = 0
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                if 1 <= cell.inst <= 128:
                    instr[ch] = cell.inst
                if not (cell.note == XM_NOTE_OFF and cell.effect == 0x0E
                        and 0xD1 <= cell.effect_arg <= 0xDF and cell.volcol == 0):
                    continue
                x = cell.effect_arg & 0x0F
                cell.note = 0
                if cell.inst:
                    pass                                    # EDx stays
                else:
                    i = instr[ch]
                    env = (1 <= i <= len(instruments)
                           and instruments[i - 1].vol_env_type & 1)
                    if env:
                        cell.effect, cell.effect_arg = 0, 0
                    else:
                        cell.effect_arg = 0xC0 | x
                done += 1
    return done


def resolve_pattern_delays_xm(patterns: list, n_channels: int) -> int:
    """Several EEx on one row: FT2 obeys the RIGHTMOST one, even EE0 (which
    cancels the others); Taud obeys the first S $Ex in lane order. Keep only
    the one FT2 reads. Returns the commands removed. (OpenMPT test suite:
    PatternDelays.xm.)"""
    removed = 0
    for grid, rows in patterns:
        for r in range(rows):
            hits = [grid[ch][r] for ch in range(min(n_channels, len(grid)))
                    if r < len(grid[ch]) and grid[ch][r].effect == 0x0E
                    and (grid[ch][r].effect_arg >> 4) == 0xE]
            if len(hits) < 2 and not (hits and hits[0].effect_arg == 0xE0):
                continue
            keep = hits[-1] if hits[-1].effect_arg != 0xE0 else None
            for c in hits:
                if c is not keep:
                    c.effect, c.effect_arg = 0, 0
                    removed += 1
    return removed


def volume_commands_xm(cell) -> tuple:
    """What a row does to the volume, both columns together: (level, fines,
    slides). FT2 runs the volume column and then the effect, on the first tick
    (handleEffects_TickZero) and on every later one (handleEffects_TickNonZero),
    each on what the other left and each stopped at 0 and 64 by itself.

    `level` is what the first tick sets (0…64), None where it sets nothing;
    `fines` the fine slides it takes after that; `slides` the two steps, the
    column's and the effect's, of every later tick. Not here: what an instrument
    number, a key-off, ECx, a note delay or Rxy does. After resolve_ft2_recalls."""
    vc, fx, arg = cell.volcol, cell.effect, cell.effect_arg
    x, sub, y = vc & 0xF, arg >> 4, arg & 0xF
    level, fines, column, effect = None, [], 0, 0
    if 0x10 <= vc <= 0x50:
        level = vc - 0x10
    elif 0x60 <= vc <= 0x7F:
        column = x if vc >= 0x70 else -x
    elif 0x80 <= vc <= 0x9F:
        fines.append(x if vc >= 0x90 else -x)
    # (The effect runs second, so its volume beats the column's.)
    if fx == 0x0C or fx == 0x0E and arg == 0xC0:
        level, fines = min(64, arg) if fx == 0x0C else 0, []
    elif fx == 0x0E and sub in (0xA, 0xB):
        fines.append(y if sub == 0xA else -y)
    elif fx in (0x05, 0x06, 0x0A):
        effect = sub or -y
    return level, fines, (column, effect)


def after_ticks(vol: int, steps: tuple) -> int:
    """A volume of FT2's (0…64) after some steps, stopped at each end of each."""
    for by in steps:
        vol = max(0, min(64, vol + by))
    return vol


class FT2Voice:
    """One channel's mixer voice as FastTracker 2 drives it: whether a sample
    sounds, and how much of a one-shot is left (triggerNote, cs:026E;
    preparePortamento, cs:0725; portamento, cs:0C2E; updateVoice, cs:1799)."""
    __slots__ = ('ins', 'smp', 'left', 'period', 'target', 'speed', 'linear',
                 'vol', 'pan', 'old_vol', 'old_pan', 'note', 'off', 'tick', 'fade', 'fade_by',
                 'pan_tick', 'pan_held', 'pan_stop', 'fine', 'drift', 'pos', 'way', 'aimed', 'turn', 'by')

    def __init__(self, linear: bool):
        self.ins = self.smp = None
        self.by = 0                 # the number of the instrument it was struck with
        self.left = 0.0             # frames to play; infinite in a loop, 0 = silent
        self.period = self.target = 0.0
        self.way = 0                # the target lies: 1 below, 2 above, 0 nowhere
        self.turn = None            # the end of the envelope's loop, on the tick it goes round
        self.aimed = False          # Taud's lane has it too: until it is there, or strikes
        self.speed = 0              # tone portamento, period units a tick
        self.linear = linear
        self.vol, self.pan = 0, 128             # as FT2's channels start
        self.old_vol, self.old_pan = 0, 128     # what an instrument number brings back
        self.note = 0               # the last one struck or glided to
        self.off = False            # the key is up: the fade runs, no sustain holds
        self.tick = 0               # the volume envelope's
        self.fade, self.fade_by = 32768, 0
        self.pan_tick = 0           # the panning envelope's
        self.pan_held = False       # it has reached its sustain point, key down
        self.pan_stop = False       # …within the row whose key-off came after
        self.fine = 0               # the channel's finetune, sixteenths of a semitone
        self.drift = 0.0            # how far Taud's pitch is above, note-word units
        self.pos = 0.0              # frames into the sample

    def entry(self, i: int) -> float:
        """note2PeriodLUT[i]: sixteenths of a semitone, 16 = C-0."""
        return 7744.0 - 4 * i if self.linear else round(1712 * 2 ** ((784 - i) / 192))

    def period_of(self, note: int) -> float:
        """The period of an XM note on the sample that plays."""
        return self.entry((note - 1 + self.smp.rel_note) * 16 + self.fine + 16)

    def semitones(self, period: float) -> float:
        """How far `period` is above where the channel stands."""
        if self.linear:
            return (self.period - period) / 64
        return 12 * math.log2(max(1.0, self.period) / max(1.0, period))

    def arpeggio(self, by: int) -> float:
        """The period 0xy plays `by` semitones up (relocateTon): the channel's,
        rounded to a note of its finetune first, and no higher than the last of
        eight octaves, which a sample's relative note takes others past."""
        fine, lo, hi = self.fine + 16, 0, 8 * 12 * 16
        for _ in range(8):
            mid = (lo + hi >> 1) & ~15
            if self.period >= self.entry(max(0, mid + fine - 8)):
                hi = mid
            else:
                lo = mid
        i = lo + fine + by * 16
        return self.entry(i if i < 8 * 12 * 16 + 14 else 8 * 12 * 16 + 15)

    def strike(self, note: int, offset: int) -> bool:
        """A note on self.ins/self.smp from `offset` frames in; False where it
        starts past the end, which stops the voice (loops included)."""
        s = self.smp
        end = s.loop_start + s.loop_length if s.loop_length > 0 else s.length
        self.period = self.period_of(note)
        self.drift, self.pos, self.aimed = 0.0, float(offset), False
        self.left = 0.0 if offset >= end else math.inf if s.loop_length > 0 else float(end - offset)
        return self.left > 0

    def play(self, seconds: float) -> None:
        if self.left <= 0:
            return
        rate = 8363 * (2 ** ((4608 - self.period) / 768) if self.linear else 1712 / max(1.0, self.period))
        self.pos += rate * seconds
        if self.left < math.inf:
            self.left = max(0.0, self.left - rate * seconds)
            if self.left < 1:
                self.left = 0.0

    def frame(self) -> int:
        """The frame of its sample the voice is at, loops gone round."""
        s, at = self.smp, self.pos
        if s.loop_length > 0 and at >= s.loop_start + s.loop_length:
            over = (at - s.loop_start) % (s.loop_length * (2 if s.pingpong else 1))
            at = s.loop_start + (over if over < s.loop_length else 2 * s.loop_length - over)
        return int(at)

    def roll(self) -> None:
        """The sample from its start again (E9x, Rxy)."""
        if self.smp is not None and self.period:
            self.left = math.inf if self.smp.loop_length > 0 else float(self.smp.length)
            self.pos = 0.0

    def attack(self) -> None:
        """triggerInstrument: envelopes, key and fade from the start."""
        self.off, self.tick, self.fade, self.turn = False, 0, 32768, None
        self.pan_tick, self.pan_held, self.pan_stop = 0, False, False
        self.fade_by = self.ins.fadeout if self.ins is not None else 0

    def shapes(self) -> bool:
        """Whether where its envelopes stand can be heard."""
        i = self.ins
        return i is not None and any(
            t & XM_ENV_ON and len({v for _, v in pts[:n]}) > 1
            for t, pts, n in ((i.vol_env_type, i.vol_env_pts, i.vol_env_count),
                              (i.pan_env_type, i.pan_env_pts, i.pan_env_count)))

    def age(self, ticks: int) -> None:
        """The fade and the envelopes, `ticks` later."""
        if self.off:
            self.fade = max(0, self.fade - self.fade_by * ticks)
        i = self.ins
        if (i is not None and not self.off and i.pan_env_type & XM_ENV_ON and i.pan_env_type & XM_ENV_SUSTAIN
                and i.pan_sustain < i.pan_env_count
                and not (i.pan_env_type & XM_ENV_LOOP and i.pan_loop_start < i.pan_loop_end <= i.pan_sustain)
                and self.pan_tick <= i.pan_env_pts[i.pan_sustain][0] < self.pan_tick + ticks):
            self.pan_held = True
        self.pan_tick += ticks
        if i is None or not i.vol_env_type & XM_ENV_ON:
            return
        pts, at, self.turn = i.vol_env_pts, self.tick + ticks, None
        sus = i.vol_sustain if i.vol_env_type & XM_ENV_SUSTAIN and i.vol_sustain < i.vol_env_count else None
        looped = (i.vol_env_type & XM_ENV_LOOP and i.vol_loop_start < i.vol_loop_end < i.vol_env_count
                  and not (self.off and sus == i.vol_loop_end))
        if sus is not None and not self.off and not (looped and sus >= i.vol_loop_end):
            hold = pts[sus][0]
            if self.tick <= hold:
                at = min(at, hold)
        if looped:
            lo, hi = pts[i.vol_loop_start][0], pts[i.vol_loop_end][0]
            if self.tick <= hi <= at and hi > lo:
                at = lo + (at - lo) % (hi - lo)
                self.turn = hi if at == lo and sus == i.vol_loop_end else None
        self.tick = at

    def faded(self) -> bool:
        """Faded out: FT2's voice goes on in silence, and Taud's is over."""
        return self.off and self.fade <= 0

    def ended(self) -> bool:
        """At the end of an envelope that ends at 0: the same."""
        i = self.ins
        if i is None or not i.vol_env_type & XM_ENV_ON or not i.vol_env_count:
            return False
        end, level = i.vol_env_pts[i.vol_env_count - 1]
        return level == 0 and self.tick >= end

    def level(self, cell, instrument: bool, off: bool, delay: int = 0) -> None:
        """The channel's volume and pan after a row: a key-off without a volume
        envelope, an instrument number's reset, the volume column, the effect."""
        vc, fx, arg = cell.volcol, cell.effect, cell.effect_arg
        ticks = cell.speed * (cell.reps + 1) - 1
        if instrument and 0 < delay < cell.speed:       # the reset wipes out what came before
            ticks -= delay
        if off and (self.ins is None or not self.ins.vol_env_type & XM_ENV_ON):
            self.vol = 0
        if instrument:
            self.vol, self.pan = self.old_vol, self.old_pan
        p, x = self.pan, vc & 0xF
        level, fines, slides = volume_commands_xm(cell)
        v = after_ticks(self.vol if level is None else level, fines)
        if fx == 0x0E and arg >> 4 == 0xC and arg & 0xF < cell.speed:
            v, ticks = 0, cell.speed - 1 - (arg & 0xF)  # cut each time round of a delayed row
        self.vol = after_ticks(v, slides * ticks) if any(slides) else v
        if vc >> 4 in (0xD, 0xE):
            p += (x if vc >= 0xE0 else -x) * ticks
        elif vc >> 4 == 0xC:
            p = x << 4
        if fx == 0x08:
            p = arg
        elif fx == 0x19:
            p += ((arg >> 4) or -(arg & 0xF)) * ticks
        self.pan = max(0, min(255, p))

    def note_at(self, period: float) -> tuple:
        """The XM note nearest a period, and the semitones it is off."""
        n = ((4608 - period) / 64 if self.linear else 12 * math.log2(1712 / max(1.0, period))) \
            + 49 - self.smp.rel_note - (self.smp.finetune >> 3) / 16
        note = max(1, min(96, round(n)))
        return note, n - note

    def slide(self, by: float, times: int) -> int:
        """The period moved by `by`, and the step that has Taud's lane make the
        same way in `times`: FT2's sixteenth of a semitone is no whole number of
        note-word units, so what one step leaves over the next one makes up."""
        to = max(1.0, min(31999.0, self.period + by))
        moved, self.period = to - self.period, to
        if times < 1:
            return 0
        # (In an Amiga song FT2 moves the period the SAMPLE plays at, quarter
        # periods of its relative note and finetune, and Taud whole periods of
        # the written note: the same slide is that much further there.)
        want = -moved * (16 / 3 if self.linear else
                         2 ** ((self.smp.rel_note + (self.smp.finetune >> 3) / 16) / 12) / 4)
        step = max(0, half_up((want - self.drift) * (1 if by < 0 else -1) / times))
        self.drift += step * times * (1 if by < 0 else -1) - want
        return step

    def aim(self, note: int) -> None:
        """preparePortamento: a new target, and which way it lies."""
        self.target, self.aimed = self.period_of(note), True
        self.way = 0 if self.target == self.period else 1 if self.target > self.period else 2

    def glide(self, ticks: int, times: int) -> int:
        """`ticks` steps of the tone portamento; G's speed that makes the same
        way in `times` of Taud's, or 0 where the plain one does.

        FT2 remembers which way the target lay when it was named, and `down`
        once it has been reached (portamento, PortaResetDirection.xm): a channel
        that has got past it since, by a slide or a note, is there in one step."""
        start, off, way = self.period, abs(self.drift), []
        leap = (start - self.target if self.way == 1 else self.target - start) > self.speed
        while len(way) < ticks and (self.way == 2 or self.period != self.target):
            to = self.period + (-self.speed if self.way == 2 else self.speed)
            if to <= self.target if self.way == 2 else to >= self.target:
                to, self.way = self.target, 1
            self.period = to
            way.append(abs(start - to) * 16 / 3 if self.linear else 4096 * abs(math.log2(to / start)))
        up, taken = self.period < start, len(way)
        if self.period == self.target:
            self.drift, self.aimed = 0.0, False
        elif self.linear and taken:
            theirs, ours = taken * self.speed * 16 / 3, times * round(self.speed * 16 / 3)
            self.drift += (ours - theirs) * (1 if up else -1)
        if self.linear and not leap or not taken or times < 1 or self.period == start:
            return 0
        if self.period == self.target:
            way[-1] += off + 1                                          # there, roundings and all
            both = max(1, ticks // times)                               # a volume column's beside 3xx: two of FT2's a tick
            return glide_speed(way[both - 1:-1:both] + way[-1:]) if taken <= times * both else \
                min(0xFFFF, math.ceil(way[-1] / times))
        return max(1, half_up(way[-1] / times))


def _as_played_xm(grid: list, rows: int) -> list:
    """A pattern's rows with its loops gone round (loops_gone_round)."""
    def loops(r):
        return [(ch, 'L' if col[r].effect_arg >> 4 == 0x6 else 'E', col[r].effect_arg & 0xF)
                for ch, col in enumerate(grid) if r < len(col) and col[r].effect == 0x0E and col[r].effect_arg >> 4 in (0x6, 0xE)]
    return loops_gone_round(rows, loops)


def follow_ft2_voices(patterns: list, n_channels: int, instruments: list, linear: bool,
                      speed: int, tempo: int, kinds: dict = None) -> dict:
    """In place, in play order: what FT2's channel plays where Taud's lane would
    play something else.

    - **A tone portamento picks nothing up.** Beside 3xx, 5xy or Mx a note is only
      a target, so on a channel whose voice is silent (never struck, a one-shot
      that has run out, a 9xx past the end) nothing sounds; Taud's G would start
      the lane. The note and the portamento go (`mute_porta`; its speed still
      counts for FT2's memory).
    - **A 9xx past the end stops the voice**, a loop's end included: a note cut.
    - **A note off the end of the scale is no note**: with the sample's relative
      note it leaves C-0…B-9, FT2 returns before it strikes and what sounds goes
      on; as a portamento's target it is ignored.
      Nor is a portamento at speed 0 written, before any 3xx: it moves nothing.
      Its note is FT2's target all the same, and the next that moves names it.
    - **An instrument that names no sample, or a note before any instrument**,
      plays the empty one: silence.
    - **Beside EDx a note is struck, not glided to**, whatever the volume column
      says: the Mx goes.
    - **Only an instrument number starts the envelopes over** (and lifts a
      key-off, and its fade): one alone does so on the note that sounds
      (`cell.envelope` $00: Z $DF00), and a note without one goes on under the
      envelopes, the key-off and the fade there are ($FF: Z $DFFF). Lxx puts
      them at a tick.
    - **The panning envelope never leaves a sustain point it has reached**: a
      key-off winds it on only when it is switched OFF (FT2.EXE cs:0221). One
      let go before it gets there, or on that tick, passes it, as Taud's does;
      one let go after it is stopped where it stands (`cell.hold_pan`, S $7900).
    - **A voice that has faded, or whose envelope has ended at 0, is silent and
      not over**: an instrument number brings back the note there is, where it
      has got to. An envelope that such a note stands at the end of is held there
      (`kinds['held']`, a loop on its last point: hold_xm_envelopes), so Taud's
      note goes on too; a faded one is over in Taud, and is struck again at the
      frame it had reached.
    - **E5x is the pitch of the note beside it** (`cell.tune`), whatever the
      sample's own finetune, and of the portamenti after it, until another note
      is struck; without a note it does nothing.
    - **An arpeggio starts from the nearest note** (`cell.arp`), not from where a
      slide has left the channel, and stops at the top of eight octaves.
    - **A key-off beside EDx starts the envelopes over** and lets nothing go
      (triggerNote, then triggerInstrument), and a volume-column pan there is not
      heard: Z $DF00, which S $Dx holds back to its tick (`cell.wait`).
    - **E9x starts the instrument over with the sample, Rxy the sample alone**, as
      Taud's Q does (`kinds['again']`, `kinds['roll']`: hold_xm_envelopes).
    - **A volume-column slide beside EDx goes by the row, not by the note**: from
      the second tick on, through the delay; a fine one is not run at all.

    Pattern loops are gone round: the cells are those of the first time through,
    but in an Amiga song the glides, whose speed in pitch is another on every pass,
    are written for all of them (period_slides, fit_glides).

    Needs the rows' clock (mark_clock_xm). Returns counts by kind. (OpenMPT test
    suite: 3xx-no-old-samp.xm, OffsetRange.xm, NoteLimit.xm, PanMemory.xm,
    PanSustainRelease.xm.)"""
    voices = [FT2Voice(linear) for _ in range(n_channels)]
    number = [0] * n_channels
    did = {}
    kinds = {} if kinds is None else kinds
    held, again, rolled = (kinds.setdefault(k, set()) for k in ('held', 'again', 'roll'))

    def count(what):
        did[what] = did.get(what, 0) + 1

    seq, asked = [], {}                 # the rows as played; a looped pattern's cells as FT2 reads them
    for k, (grid, rows) in enumerate(patterns):
        order = _as_played_xm(grid, rows)
        seq += [(k, r) for r in order]
        if len(set(order)) < len(order):    # not by its length: an endless loop leaves rows out
            asked[k] = [[copy.copy(cell) for cell in col] for col in grid]
    looped, done = looped_rows(seq), set()
    turns = [[] for _ in range(n_channels)]     # each channel's (step, row, GlidePass or None)
    begins = {}                         # rows with a number that find a voice, each time round

    def after(i, ch):
        """Whether the row played next glides on, or strikes a note."""
        if i + 1 >= len(seq):
            return True
        k, r = seq[i + 1]
        col = (asked.get(k) or patterns[k][0])[ch]
        return r < len(col) and (col[r].effect in (0x03, 0x05) or col[r].volcol >> 4 == 0xF or 1 <= col[r].note <= 96)

    for i, (k, r) in enumerate(seq):
        afresh = (k, r) not in done     # another time round is played on copies
        grid = patterns[k][0] if afresh else asked[k]
        cells = [grid[ch][r] if ch < len(grid) and r < len(grid[ch]) else None for ch in range(n_channels)]
        if not afresh:
            cells = [copy.copy(cell) for cell in cells]
        done.add((k, r))
        for cell in cells:
            if cell is not None and cell.effect == 0x0F and cell.effect_arg >= 0x20:
                tempo = cell.effect_arg
        for ch, cell in enumerate(cells):
            if cell is None:
                continue
            v = voices[ch]
            fx, arg = cell.effect, cell.effect_arg
            ticks = cell.speed * (cell.reps + 1)
            second = 2.5 / tempo
            if 1 <= cell.inst <= 128:
                number[ch] = cell.inst
            delay = arg & 0xF if fx == 0x0E and 0xD1 <= arg <= 0xDF else 0
            named = 1 <= cell.inst <= 128
            if named and v.left > 0 and v.period:
                begins[ch, k, r] = begins.get((ch, k, r), False) or v.off or v.shapes()
            off = cell.note == XM_NOTE_OFF or (fx == 0x14 and arg == 0)
            mx = (cell.volcol & 0xF0) == 0xF0
            if fx == 0x03 and arg:
                v.speed = arg * 4
            if mx and cell.volcol & 0xF and not delay:
                v.speed = (cell.volcol & 0xF) * 64
            note = cell.note if 1 <= cell.note <= 96 else 0
            k00 = fx == 0x14 and arg == 0
            if delay and cell.volcol >> 4 in (0x8, 0x9):
                cell.volcol = 0
            if cell.note == XM_NOTE_OFF and delay:
                off = False
                if not named and cell.volcol >> 4 == 0xC:
                    cell.volcol = 0
                if delay >= cell.speed:
                    cell.note = cell.effect = cell.effect_arg = 0
                elif not named and v.ins is not None and v.ins.vol_env_type & XM_ENV_ON:
                    cell.note = cell.effect = cell.effect_arg = 0
                    cell.envelope, cell.wait = 0x00, delay
                    count('delayed key-off')
                    v.attack()
                else:
                    v.vol = 0
                    v.attack()

            if delay >= cell.speed and not cell.inst and cell.note != XM_NOTE_OFF:
                cell.note = note = cell.effect = cell.effect_arg = delay = 0    # never struck
                fx, arg = 0, 0

            faded = v.faded() and v.left > 0
            if (v.left > 0 and v.ended() and not faded
                    and (named or note or mx or fx in (0x01, 0x02, 0x03, 0x05))):
                held.add(id(v.ins))             # it goes on, unheard

            def pick_up():                      # back at the pitch and frame it has got to
                cell.note, cell.tune = v.note_at(v.period)
                cell.smp, cell.by = v.smp, v.by
                cell.strike_at, v.drift = v.frame(), 0.0
                count('note picked up again')

            if (mx or fx in (0x03, 0x05)) and not delay:
                if note and v.smp is not None:
                    if 0 <= note - 1 + v.smp.rel_note < 120:
                        v.aim(note)
                        cell.tune = (v.fine - (v.smp.finetune >> 3)) / 16
                    else:
                        cell.note = note = 0
                        count('target off the scale')
                if note:
                    v.note = note
                if named and cell.note != XM_NOTE_OFF:
                    if faded:
                        pick_up()
                        cell.mute_porta = True
                    v.attack()
                elif faded:
                    cell.note, cell.mute_porta = 0, True
                if v.left <= 0:
                    if note:
                        cell.note = 0
                        count('portamento on a silent channel')
                    cell.mute_porta = True
            elif note and not k00:
                if mx:
                    cell.volcol = 0
                    count('portamento beside a note delay')
                slot = number[ch]
                ins = instruments[slot - 1] if 1 <= slot <= len(instruments) else None
                key = ins.keymap[note - 1] if ins is not None and ins.keymap else 0
                smp = ins.samples[key] if ins is not None and 0 <= key < len(ins.samples) else None
                if smp is None or smp.length < 1:
                    v.ins, v.smp, v.left = ins, smp, 0.0
                    cell.note, cell.inst = XM_NOTE_CUT, 0
                    count('note without a sample')
                elif not 0 <= note + smp.rel_note < 120:
                    cell.note = 0
                    count('note off the scale')
                elif note + smp.rel_note == 0 and v.smp is None:
                    cell.note = 0           # no period of its own, and none before it
                    count('note off the scale')
                else:
                    v.play(delay * second)
                    if not named and ins is not v.ins:
                        # the last number named another: the switch is written
                        # out (mark_ft2_resets), the volume and pan stay
                        cell.kept = (v.vol, v.pan)
                    v.ins, v.smp, v.by = ins, smp, slot
                    v.old_vol, v.old_pan = smp.volume, smp.panning
                    v.note = note
                    v.fine = smp.finetune >> 3
                    if fx == 0x0E and arg >> 4 == 0x5:
                        v.fine = 2 * (arg & 0xF) - 16
                        cell.tune = (v.fine - (smp.finetune >> 3)) / 16
                    if named or delay:
                        v.attack()
                    elif faded:
                        cell.note = 0
                        count('note under a spent fade')
                    elif v.off or v.shapes():
                        cell.envelope = 0xFF
                    if note + smp.rel_note == 0:        # struck where the last one was
                        note = cell.note = v.note
                    if not v.strike(note, arg * 256 if fx == 0x09 else 0):
                        cell.note, cell.inst = XM_NOTE_CUT, 0
                        count('offset past the end')
                    ticks = max(1, ticks - delay)

            elif named and not off and not cell.note and not delay:
                was_off = v.off
                v.attack()
                if faded:
                    pick_up()
                elif v.shapes() or was_off:
                    cell.envelope = 0x00
            if fx == 0x15 and v.ins is not None and (
                    v.ins.vol_env_type & XM_ENV_ON or v.ins.vol_env_type & v.ins.pan_env_type & XM_ENV_SUSTAIN):
                # (FT2 asks the volume envelope whether the panning one moves)
                v.tick = v.pan_tick = arg
                cell.envelope = min(arg, 0xFE) or int(v.off)
            v.level(cell, named, off, delay)
            late = arg if fx == 0x14 and 0 < arg < ticks and not v.off else 0
            if v.pan_stop or (off and v.pan_held and not v.off):
                cell.hold_pan, v.pan_stop = True, False
            if off:
                if v.turn is not None and not v.off and cell.envelope is None:
                    # let go on the tick the loop would go round: it does not
                    v.tick = cell.envelope = min(v.turn, 0xFE)
                v.off = True
            if late:
                had = v.pan_held
                v.age(late)
                if had:                         # S $7900 takes no delay, and needs none here
                    cell.hold_pan = True
                v.off, v.pan_stop = True, v.pan_held and not had
            v.age(ticks - late)
            theirs, ours = slide_ticks(cell.speed, cell.reps)
            if v.left > 0 and v.period:
                cell.period, x = v.period, arg & 0xF
                if fx == 0x00 and arg and not mx:
                    cell.arp = tuple(v.semitones(v.arpeggio(by)) for by in ft2_arpeggio(arg, cell.speed))
                elif fx in (0x01, 0x02):
                    cell.slide = v.slide((-4 if fx == 0x01 else 4) * arg * theirs, ours)
                elif fx == 0x0E and arg >> 4 in (0x1, 0x2) or fx == 0x21 and arg >> 4 in (0x1, 0x2):
                    cell.slide = v.slide((4 if fx == 0x0E else 1) * (-x if arg >> 4 == 0x1 else x), cell.reps + 1)
                elif fx == 0x0E and arg >> 4 == 0x9 and 0 < x < cell.speed:
                    again.add(id(v.ins))
                    v.roll()
                    v.attack()
                    v.age((cell.speed - 1) % x + 1)
                elif fx == 0x1B:
                    rolled.add(id(v.ins))
                    v.roll()
                if (mx or fx in (0x03, 0x05)) and not v.way:
                    cell.mute_porta = not note
                    if named and not note and cell.note != XM_NOTE_OFF:
                        cell.envelope = 0x00            # no G to start them over
                elif (mx or fx in (0x03, 0x05)) and not cell.mute_porta:
                    if not v.aimed and v.period != v.target and not cell.note:
                        cell.note, cell.tune = v.note_at(v.target)
                        v.aimed = True
                    both, start, to = 2 if mx and fx in (0x03, 0x05) else 1, v.period, v.target
                    cell.glide = v.glide(theirs * both, ours) or None
                    if not v.speed and v.period == start:   # which G $0000, the last speed, cannot say
                        cell.note, cell.mute_porta, v.aimed = 0, True, False
                        if named:
                            cell.envelope = 0x00            # no G to start them over
                    if looped and not linear and cell.glide and ours:
                        # (Pitches here are as good from any zero: the notes stay.)
                        turn = GlidePass(*(-4096 * math.log2(max(1.0, p)) for p in (start, to, v.period)),
                                         ours, after(i, ch), 0, cell.glide)
                        turn.units = both * v.speed / 4 * 2 ** ((v.smp.rel_note + (v.smp.finetune >> 3) / 16) / 12)
                        turns[ch].append((i, (k, r), turn))
                elif note and looped and not linear:
                    turns[ch].append((i, (k, r), None))
                v.play(ticks * second)

    for (ch, k, r), heard in begins.items():
        patterns[k][0][ch][r].begins = heard

    for ch, played in enumerate(turns):
        grids = {key: patterns[key[0]][0][ch][key[1]] for _, key, _ in played}
        slides = period_slides(played, looped)
        if any(grids[key].effect != 0x03 or grids[key].inst or grids[key].volcol >> 4 == 0xF for key in slides):
            slides = {}                         # beside a number Taud's E or F would strike a note
        for key, by in slides.items():
            grids[key].slides_on, grids[key].slide, grids[key].glide = 1 if by > 0 else 2, abs(by), None
        written = {key: (0, grids[key].glide, True) for _, key, p in played
                   if key in looped and key not in slides and p is not None and grids[key].glide}
        played = [(i, key, None if key in slides else p) for i, key, p in played]
        for key, (_, speed, _) in fit_glides(played, written, set(written), dict.fromkeys(written, True)).items():
            grids[key].glide = speed
    return did


def ft2_pan(p: int) -> int:
    """An FT2 pan position (0…255) as the Taud pan that sounds the same.
    FT2's law is sqrt((256 − p)/256) left, sqrt(p/256) right (cs:18FC,
    its table cs:19A0); Taud's is cos / sin(π · pan / 512). Both keep the
    power constant, so the pan whose angle has the same tangent gives FT2's
    two gains exactly: 128 stays 128, 255 (which FT2 leaves at −24 dB on the
    left) becomes 246. Only SET positions go through it — a slide still
    moves in FT2 units, and the pan envelope is additive (TAUD_CONVERSION_
    NOTES.md §4.5)."""
    p = max(0, min(255, int(p)))
    return int(round(math.atan2(math.sqrt(p), math.sqrt(256 - p)) * 512 / math.pi))


def resolve_ft2_porta(patterns: list, n_channels: int) -> int:
    """FT2's tone portamento speed, written out where Taud's G would play
    another. FT2 keeps ONE speed for 3xx and the volume column's Mx (Mx sets
    x << 4); Taud's G memory follows it only while each row names its own
    speed. Two cases part them (TonePortamentoMemory.xm):

    - Mx beside 3xx or 5xx: getNewNote takes Mx's speed and skips 3xx's
      parameter, then BOTH columns slide on every later tick — twice Mx's
      speed (M2 3FF = M4 000).
    - A recall (300, M0, 5xx, A + Mx) after such a row, or a speed Taud's
      L / A + Mx forms cannot carry, reads Taud's memory, not FT2's.

    Sets cell.porta_speed (3xx units, may pass $FF) where the speed must be
    written; build_pattern_xm puts it in slot 1 as G, and 5xx's or Axy's
    volume slide after it as D. Walks the per-position copies in play order.
    Returns the cells given a speed."""
    done = 0
    fm = [0] * n_channels     # FT2's speed
    tm = [0] * n_channels     # what Taud's G memory will hold
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                if cell.slides_on:          # a period slide (follow_ft2_voices): FT2's memory moves
                    fm[ch] = cell.effect_arg or fm[ch]
                    cell.effect, cell.effect_arg, cell.note = cell.slides_on, 1, 0
                    continue
                vc = (cell.volcol & 0xF0) == 0xF0
                eff = cell.effect
                if not (vc or eff in (0x03, 0x05)):
                    continue
                if cell.mute_porta:         # nothing sounds: only FT2's memory moves
                    if vc and cell.volcol & 0x0F:
                        fm[ch] = (cell.volcol & 0x0F) << 4
                    elif not vc and eff == 0x03 and cell.effect_arg:
                        fm[ch] = cell.effect_arg
                    if vc:
                        cell.volcol = 0
                    if eff == 0x03:
                        cell.effect = cell.effect_arg = 0
                    elif eff == 0x05:
                        cell.effect = 0x0A
                    continue
                x = cell.volcol & 0x0F if vc else 0
                if vc:
                    if x:
                        fm[ch] = x << 4
                elif eff == 0x03 and cell.effect_arg:
                    fm[ch] = cell.effect_arg
                double = vc and eff in (0x03, 0x05)
                want = fm[ch] * (2 if double else 1)
                if cell.glide:              # a speed of its own (follow_ft2_voices)
                    tm[ch] = None
                    done += 1
                    continue
                # What Taud plays as converted, and what its memory becomes.
                if double:
                    natural = None
                elif vc and eff == 0x0A:
                    natural = tm[ch]                     # → L: G's memory
                elif vc:
                    natural = fm[ch] if x else tm[ch]    # → G $(Mx) or recall
                elif eff == 0x03:
                    natural = fm[ch] if cell.effect_arg else tm[ch]
                else:
                    natural = tm[ch]                     # 5xx → L
                if natural != want:
                    cell.porta_speed = want
                    tm[ch] = want
                    done += 1
                else:
                    tm[ch] = natural
    return done


def rewrite_restrikes(patterns: list, n_channels: int) -> int:
    """Rows on which FT2 strikes a note the cell does not name: it calls
    triggerNote with note 0, which re-strikes the channel's last note
    (noteNum). Both become that note, written out:

    - E90 is not a retrigger every 0 ticks: getNewNote skips the row's
      special cases and triggers at once. The effect goes (left in, it would
      be Q $0000 — a recall of Q's memory); beside a note or a key-off it
      simply goes. (E90.xm)
    - A rogue ED1…EDF — a note delay with no note — strikes at tick x
      (noteDelay triggers the cell's note, 0 here). The note is written
      beside the S $Dx00 it becomes. ED0 does nothing. (delay2.xm, delay3.xm)

    noteNum follows the notes FT2 really triggers (no tone portamento, no
    K00). Walks the per-position copies in play order. Returns the cells
    rewritten."""
    last = [0] * n_channels
    done = 0
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                e90 = cell.effect == 0x0E and cell.effect_arg == 0x90
                rogue = (cell.effect == 0x0E and 0xD1 <= cell.effect_arg <= 0xDF
                         and cell.note == 0)
                if e90:
                    if cell.note == 0 and last[ch]:
                        cell.note = last[ch]
                    cell.effect, cell.effect_arg = 0, 0
                    done += 1
                elif rogue and last[ch]:
                    cell.note = last[ch]
                    done += 1
                porta = cell.effect in (0x03, 0x05) or (cell.volcol & 0xF0) == 0xF0
                k00 = cell.effect == 0x14 and cell.effect_arg == 0
                if 1 <= cell.note <= 96 and (e90 or rogue or not (porta or k00)):
                    last[ch] = cell.note
    return done


def mark_clock_xm(patterns: list, n_channels: int, speed: int) -> None:
    """In place, in play order: every cell's row length in ticks (Fxx) and its
    row's repeats (EEx), which FT2's slides, vibratos, arpeggios and retriggers
    all depend on. After resolve_pattern_delays_xm; jumps are not followed."""
    for grid, rows in patterns:
        chans = range(min(n_channels, len(grid)))
        for r in range(rows):
            cells = [grid[ch][r] for ch in chans if r < len(grid[ch])]
            reps = 0
            for c in cells:
                if c.effect == 0x0F and 0 < c.effect_arg < 0x20:
                    speed = c.effect_arg
                elif c.effect == 0x0E and c.effect_arg >> 4 == 0xE:
                    reps = c.effect_arg & 0xF
            for c in cells:
                c.speed, c.reps = speed, reps


def mark_tremolo_ramps_xm(patterns: list, n_channels: int) -> None:
    """In place, in play order: which of Taud's ramps a 7xy under E71 plays
    (TremoloRamp). An instrument number puts the vibrato's and the tremolo's
    position back, unless E4x or E7x says not to (their bit 2). After
    mark_clock_xm."""
    ctrl = [[0, 0] for _ in range(n_channels)]          # E4x, E7x
    speed = [[0, 0] for _ in range(n_channels)]         # the vibrato's, the tremolo's
    ramps = [TremoloRamp() for _ in range(n_channels)]
    for grid, rows in patterns:
        for r in range(rows):
            for ch in range(min(n_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell, c, by, ramp = grid[ch][r], ctrl[ch], speed[ch], ramps[ch]
                if cell.inst > 0 and cell.note != 97:
                    ramp.restart(not c[0] & 4, not c[1] & 4)
                sub, val, column = cell.effect_arg >> 4, cell.effect_arg & 0xF, cell.volcol >> 4
                if cell.effect == 0x0E and sub in (0x4, 0x7):
                    c[sub == 0x7] = val
                elif cell.effect in (0x04, 0x07) and sub:
                    by[cell.effect == 0x07] = sub
                if column == 0xA:
                    by[0] = cell.volcol & 0xF
                shakes = cell.effect in (0x04, 0x06) or column == 0xB
                moving = slide_ticks(cell.speed, cell.reps)[0]
                if cell.effect == 0x07:
                    wave = ramp.row(by[1], moving, cell.speed * (cell.reps + 1), by[0] if shakes else 0)
                    if c[1] & 3 == 1:
                        cell.trem_wave = lfo_s_arg(4, wave, (c[1] & 4) != 0)
                elif shakes:
                    ramp.shake(by[0], moving)


def _strikes_xm(cell) -> bool:
    """The row strikes its note on the first tick."""
    porta = cell.effect in (0x03, 0x05) or (cell.volcol & 0xF0) == 0xF0
    late = cell.effect == 0x0E and cell.effect_arg >> 4 == 0xD and cell.effect_arg & 0xF
    k00 = cell.effect == 0x14 and cell.effect_arg == 0
    return 1 <= cell.note <= 96 and not (porta or late or k00)


def resolve_ft2_vibrato(patterns: list, n_channels: int, amiga_mode: bool) -> None:
    """In place, in play order: what every vibrating row (4xy, 6xy, the volume
    column's Bx) plays, as H's two bytes. FT2 keeps one speed and one depth a
    channel: 4xy sets each nibble by itself, the volume column's Ax the speed
    and nothing else — it starts no vibrato — and Bx the depth. With a vibrato
    in both columns the oscillator steps twice a tick (v_Vibrato, then vibrato:
    both run doVibrato), and what sounds is the second. Read in FT2 2.09
    (cs:0E89, 0C7A, 0C92) and measured there. After mark_clock_xm."""
    for ch in range(n_channels):
        speed = depth = 0
        held = None                         # what Taud's H/U memory holds
        for grid, length in patterns:
            if ch >= len(grid):
                continue
            for cell in grid[ch][:length]:
                vc, times = cell.volcol, 0
                if 0xA0 <= vc <= 0xAF:
                    speed = vc & 0xF or speed
                elif 0xB0 <= vc <= 0xBF:
                    depth, times = vc & 0xF or depth, 1
                if cell.effect == 0x04:
                    speed, depth = cell.effect_arg >> 4 or speed, cell.effect_arg & 0xF or depth
                if cell.effect in (0x04, 0x06):
                    times += 1
                moving = slide_ticks(cell.speed, cell.reps)[0]
                if not (times and moving and speed and depth):
                    continue                # nothing moves, or not off the note
                units = ft2_vibrato_depth(depth, amiga_mode)
                if amiga_mode and cell.period:      # so many periods of the pitch it is at
                    units = period_depth(255 * depth >> 5, cell.period)
                cell.vib = (lfo_speed_byte(speed, moving * times, cell.speed * (cell.reps + 1)), units)
                cell.vib_held, held = cell.vib == held, cell.vib


def resolve_ft2_global_slides(patterns: list, n_channels: int) -> tuple:
    """In place: every Hxy with W's argument. FT2's global volume is 0…64
    (globalVolSlide adds the nibble to it), Taud's 0…255, so a step is four of
    Taud's; up wins where both nibbles are set, and none is a fine slide. After
    resolve_ft2_recalls."""
    def slide_of(ch, cell):
        if cell.effect != 0x11:
            return None
        up, down = cell.effect_arg >> 4, cell.effect_arg & 0xF
        return 4 * (up or -down), False

    return place_global_slides(
        patterns, range(n_channels), slide_of,
        lambda c: not (c.effect or c.effect_arg or 0xB0 <= c.volcol <= 0xBF or c.volcol >= 0xF0), 0x11)


def _starts_over_xm(cell) -> bool:
    """FT2 calls triggerInstrument somewhere in the row, which puts Rxy's count
    back to 0 (cs:03A8): an instrument number, a note delay, an E9x that strikes.
    Neither of the last two has an Rxy beside it."""
    sub, x = cell.effect_arg >> 4, cell.effect_arg & 0xF
    return (cell.inst > 0 and cell.note != XM_NOTE_OFF
            or cell.effect == 0x0E and 0 < x < cell.speed and sub in (0x9, 0xD))


def _roll_ticks(cell, count: int, silent: bool = False) -> tuple:
    """The ticks of a row its Rxy strikes on (doMultiNoteRetrig), and where the
    channel's count stands after it, from where it stood before. `silent`: the
    volume is 0 after the first tick, which counts with a fine slide that came to
    that: FT2 tests what the volume column's handler has left over (cs:0989)."""
    want, every = [], cell.effect_arg & 0xF
    for t in range(cell.speed * (cell.reps + 1)):
        if t == 0 and cell.volcol not in (0x00, 0x10, 0xA0, 0xC0) and not (silent and 0x80 <= cell.volcol <= 0x9F):
            continue
        count += 1
        if count >= every:
            count = 0
            want.append(t)
    return want, count


def place_retrigs_xm(patterns: list, n_channels: int) -> None:
    """In place, in play order: Q's interval for every E9x and Rxy, so that it
    strikes on FT2's ticks (settle_retrigs).

    - E9x strikes on the ticks x divides, but for the row's first (retrigNote;
      a delayed row's repeats include theirs).
    - Rxy counts from row to row (doMultiNoteRetrig), from 0 at an instrument
      number, a note delay or an E9x's strike, and counts a row's first tick only
      where the volume column leaves 0 behind (multiNoteRetrig): empty, a volume
      of 0, a pan of 0. (A fine slide that ends at 0 does too; the volume is not
      followed here.)

    From a cut (ECx) to the next note Taud's Q does nothing, and its countdown
    stands still: no such row gets one."""
    for ch in range(n_channels):
        rows, count, cut = [], 0, False
        for grid, length in patterns:
            if ch >= len(grid):
                continue
            for cell in grid[ch][:length]:
                strikes = _strikes_xm(cell)
                ticks = cell.speed * (cell.reps + 1)
                sub, x = cell.effect_arg >> 4, cell.effect_arg & 0xF
                cell.every = 0
                late = cell.effect == 0x0E and sub == 0xD and 0 < x < cell.speed and 1 <= cell.note <= 96
                cut = cut and not strikes and not late
                row = {'cell': cell, 'ticks': ticks, 'load': 0 if strikes else None,
                       'free': cell.effect == 0 and cell.effect_arg == 0 and cell.volcol >> 4 not in (0xA, 0xB, 0xF)}
                if _starts_over_xm(cell):
                    count = 0
                if cell.effect == 0x0E and sub == 0x9 and x:
                    row['want'] = [t for t in range(1, ticks) if t % cell.speed % x == 0]
                elif cell.effect == 0x1B:
                    row['want'], count = _roll_ticks(cell, count)
                if strikes or 'want' in row and not cut:
                    rows.append(row)
                cut = cut or cell.effect == 0x0E and sub == 0xC and 0 < x < cell.speed
        settle_retrigs(rows)
        for row in rows:
            row['cell'].every = row.get('every', 0)


def ft2_roll(x: int, vol: int) -> int:
    """FT2's volume (0…64) after one strike of Rxy (cs:0471…04DD): x = 0 is the
    last x (resolve_ft2_recalls), and nothing where there was none."""
    if x == 6:
        return (vol >> 1) + (vol >> 3) + (vol >> 4)
    if x in (7, 0xE, 0xF):
        return min(64, {7: vol >> 1, 0xE: vol + (vol >> 1), 0xF: vol * 2}[x])
    if x in (0, 8):
        return vol
    return max(0, min(64, vol + (1 << x - 9 if x > 8 else -(1 << x - 1))))


def rolls_the_volume(cell) -> bool:
    """Rxy changes the volume here. Beside a volume in the volume column it does
    not: FT2 puts that one back at every strike (cs:043C, doMultiNoteRetrig)."""
    return cell.effect == 0x1B and cell.effect_arg >> 4 not in (0, 8) and not 0x10 <= cell.volcol <= 0x50


def _slides_after_cut(cell) -> bool:
    """The volume column slides up from the 0 an ECx has cut to: FT2 slides and
    then cuts, Taud cuts before that tick's slide, and is a step higher."""
    return (cell.effect == 0x0E and cell.effect_arg >> 4 == 0xC and 0 < cell.effect_arg & 0xF < cell.speed
            and 0x71 <= cell.volcol <= 0x7F)


def _parts_from_ft2(cell) -> bool:
    """After the row Taud's lane may be at another volume than FT2's channel:
    a tremolo or a tremor (OutVolume), a roll, a slide up beside a cut, or two
    fine slides that pull apart, of which Taud takes the sum and FT2 stops at 0
    or 64 between them."""
    fines = volume_commands_xm(cell)[1]
    return cell.effect in (0x07, 0x1D) or rolls_the_volume(cell) or _slides_after_cut(cell) or len(fines) == 2 and fines[0] * fines[1] < 0


def _has_room_xm(cell) -> bool:
    """The row's volume column can say a level: its slide, if it has one, can
    go beside it as D, or as the L or K it is (settle_volumes_xm)."""
    column, effect = volume_commands_xm(cell)[2]
    if not column and not effect:
        return True
    if cell.reps or column * effect < 0 or abs(column + effect) > 14:
        return False
    if cell.effect == 0x0E and cell.effect_arg >> 4 == 0xD:
        return False                            # a D beside S $Dx waits with the note
    if cell.effect == 0x06:                     # H would need D's slot for its waveform
        return bool(cell.vib_held and not column)
    return cell.effect != 0x04 and (cell.effect != 0x00 or not cell.effect_arg) and cell.volcol >> 4 != 0xB


#: FT2's sine (ds:3CD2), half a cycle.
FT2_SINE = [int(255 * math.sin(math.pi * i / 32)) for i in range(32)]


class OutVolume:
    """What a tremolo or a tremor makes of the channel's volume, tick by tick.
    FT2 keeps two (cs:0D50, 0E55): realVol, which every volume command works on
    and then copies, and outVol, the one that is heard. 7xy and Txy move only
    outVol, and it stays where their last tick had it until something sets the
    volume; a note without an instrument number does not."""

    def __init__(self):
        self.trem = self.vib = 0        # tremPos, vibPos
        self.speed = self.depth = self.vib_speed = 0
        self.ctrl = [0, 0]              # E4x, E7x
        self.tremor = 0                 # tremorMem
        self.is_open, self.left = False, 0      # tremorPos: bit 7, and the ticks to come

    def begin(self, cell, starts_over: bool) -> None:
        if starts_over:                 # (cs:0393, an instrument number; bit 2 of E4x and E7x keeps the place)
            self.vib = self.vib if self.ctrl[0] & 4 else 0
            self.trem = self.trem if self.ctrl[1] & 4 else 0
            self.is_open, self.left = False, 0
        fx, arg = cell.effect, cell.effect_arg
        if fx == 0x0E and arg >> 4 in (0x4, 0x7):
            self.ctrl[arg >> 4 == 0x7] = arg & 0xF
        elif fx == 0x07:
            self.speed, self.depth = arg >> 4 or self.speed, arg & 0xF or self.depth
        elif fx == 0x04:
            self.vib_speed = arg >> 4 or self.vib_speed
        elif fx == 0x1D:
            self.tremor = arg or self.tremor
        if cell.volcol >> 4 == 0xA:
            self.vib_speed = cell.volcol & 0xF

    def tick(self, cell, real: int, out: int) -> int:
        """One of a row's later ticks."""
        shakes = cell.effect in (0x04, 0x06) or cell.volcol >> 4 == 0xB
        if cell.effect == 0x07:                                         # cs:0CF2
            at, wave = self.trem >> 2 & 0x1F, self.ctrl[1] & 3
            swing = FT2_SINE[at] if wave == 0 else 255 if wave != 1 else at << 3 ^ (0xFF if self.vib >= 128 else 0)
            swing = swing * self.depth >> 6
            out = max(0, real - swing) if self.trem >= 128 else min(64, real + swing)
            self.trem = self.trem + 4 * self.speed & 0xFF
        elif cell.effect == 0x1D:                                       # cs:0E1A
            self.left -= 1
            if self.left < 0:
                self.is_open = not self.is_open
                self.left = self.tremor >> 4 if self.is_open else self.tremor & 0xF
            out = real if self.is_open else 0
        if shakes:
            self.vib = self.vib + 4 * self.vib_speed & 0xFF
        return out


def follow_roll_volumes_xm(patterns: list, n_channels: int, instruments: list) -> int:
    """In place: the volume FT2's channel is at after an Rxy, or another row that
    parts the two (_parts_from_ft2), said on a later row (`cell.level`) where
    Taud's lane stands at another. Beside a note FT2 strikes
    once more than Q does, so R72 leaves 6 of 48 and Q $7200 twelve; and its two
    thirds are 11/16, each part rounded down. The channel's volume (realVol) is
    followed tick by tick through everything that moves it, and the one that is
    heard beside it (OutVolume); an instrument number
    a bare note has waiting keeps it too (`cell.kept`). A slide in the volume
    column makes room for it (settle_volumes_xm), where the effect column is free.

    After resolve_ft2_recalls, mark_ft2_resets and place_retrigs_xm. Returns the
    rows that say one."""
    seq = [(k, r) for k, (grid, rows) in enumerate(patterns) for r in _as_played_xm(grid, rows)]
    marked = 0
    for ch in range(n_channels):
        cells = {(k, r): patterns[k][0][ch][r] for k, r in seq
                 if ch < len(patterns[k][0]) and r < len(patterns[k][0][ch])}
        if not any(_parts_from_ft2(cell) for cell in cells.values()):
            continue
        lane, vol, count, bound, cut = TaudLane(), 0, 0, 0, False
        out, swing = 0, OutVolume()
        rows, kept = [], {}
        for key in seq:
            cell = cells.get(key)
            if cell is None:
                continue
            vc, fx, arg = cell.volcol, cell.effect, cell.effect_arg
            ticks, sub, x = cell.speed * (cell.reps + 1), arg >> 4, arg & 0xF
            strikes = _strikes_xm(cell)
            delay = x if fx == 0x0E and sub == 0xD else 0
            bound = cell.inst or bound
            env = 0 < bound <= len(instruments) and instruments[bound - 1].vol_env_type & XM_ENV_ON
            swing.begin(cell, _starts_over_xm(cell))
            if _starts_over_xm(cell):
                count = 0
            cut = cut and not strikes and not delay
            # ── the first tick ──
            said, column = False, vc - 0x10 if 0x10 <= vc <= 0x50 else None
            level, fines, slides = volume_commands_xm(cell)
            reset = cell.vol_reset if cell.vol_reset is not None else cell.note_vol
            swings = fx in (0x07, 0x1D)
            # A slide by nothing copies the volume too.
            at_first = 0x80 <= vc <= 0x9F or fx == 0x0E and sub in (0xA, 0xB)
            at_later = 0x60 <= vc <= 0x7F or fx in (0x05, 0x06, 0x0A)
            stays = not (swings or fx == 0x1B or at_first or at_later or level is not None)     # outVol is heard on
            if cell.kept is not None:
                kept.setdefault(key, set()).add(out if stays else vol)
                said, reset = True, vol
            if delay:
                fines = []
            else:
                if (cell.note == XM_NOTE_OFF or (fx == 0x14 and arg == 0)) and not env:
                    vol, said = 0, True
                if reset is not None:
                    vol, said = reset, True
                if level is not None:
                    vol, said = level, True
                vol = after_ticks(vol, fines)
            if not delay and at_first or said and (cell.kept is None or level is not None):
                out = vol
            start, waits = out if stays else vol, delay and (reset is not None or column is not None)
            # ── the others, and the strikes of both ──
            want, hits, ends = (), (), False
            if fx == 0x1B:
                want, count = _roll_ticks(cell, count, silent=vol == 0)
            if cell.every:
                hits, lane.retrig = lane.run_retrig(cell.every, ticks, 0 if strikes else None)
            rolls, gates = rolls_the_volume(cell), [bool(out)]
            for t in range(ticks):
                was = vol
                if t:
                    vol = after_ticks(vol, slides)
                    out = swing.tick(cell, vol, out)
                    gates.append(swing.is_open)
                    if delay and t % cell.speed == delay:
                        if reset is not None:
                            vol, ends = reset, True
                        if column is not None:
                            vol, ends = column, True
                    elif arg == 0xC0 and t % cell.speed == 0 and fx == 0x0E:
                        vol = 0
                    elif x and t % cell.speed == x and fx == 0x0E and sub == 0xC:
                        vol, ends, cut = 0, True, True
                    elif fx == 0x14 and arg and t % cell.speed == arg and not env:
                        vol, ends, cut = 0, True, True
                if rolls and t in want:
                    vol = ft2_roll(sub, vol)
                if not swings and (vol != was or at_later and t or t in want or ends):
                    out = vol
            if fx == 0x1D:
                cell.gate = lane.fit_tremor(gates if vol else [swing.is_open] * ticks, swing.tremor >> 4, swing.tremor & 0xF)
            slide, end = 4 * sum(slides), vol_from64(vol)
            if _slides_after_cut(cell):
                end = min(VOL_MAX, slide * (cell.speed - x))
            hits = () if cut or not rolls else hits

            def play(level, ticks=ticks, slide=slide, hits=hits, x=sub, end=end if ends else None):
                if end is not None:
                    return end
                for t in range(ticks):              # (Taud slides and then strikes, as FT2 does)
                    if t:
                        level = max(0, min(VOL_MAX, level + slide))
                    if t in hits:
                        level = taud_roll(x, level)
                return level

            rows.append({'key': key, 'start': vol_from64(start), 'fine': 4 * sum(fines), 'said': said, 'play': play,
                         'free': _has_room_xm(cell) and not waits})
        for key, level in settle_roll_volumes(rows).items():
            cells[key].level, marked = level, marked + 1
        for key, at in kept.items():
            if len(at) == 1:
                cells[key].vol_reset = at.pop()
    return marked


def mark_pan_edges_xm(patterns: list, n_channels: int) -> None:
    """In place, in play order: FT2's pan stops at 0 and 255 (panningSlide,
    v_PanSlideLeft, v_PanSlideRight), where Taud's note axis runs on past the
    edge and would have to come all the way back. The first row after such a
    slide says where the pan stands, and one that slides again says where that
    slide ends. After mark_ft2_resets."""
    for ch in range(n_channels):
        pan, past = 128, False
        for grid, length in patterns:
            if ch >= len(grid):
                continue
            for cell in grid[ch][:length]:
                vc, by, told = cell.volcol, None, False
                theirs, ours = slide_ticks(cell.speed, cell.reps)
                if cell.pan_reset is not None:
                    pan, told = cell.pan_reset, True
                elif cell.note_pan is not None:
                    pan, told = cell.note_pan, True     # Taud loads it too
                if 0xC0 <= vc <= 0xCF:
                    pan, told = (vc & 0xF) << 4, True
                elif vc == 0xD0:
                    by = -255
                elif 0xD0 <= vc <= 0xEF:
                    by = (vc & 0xF) * (1 if vc >= 0xE0 else -1) * theirs
                if cell.effect == 0x08:
                    pan, told = cell.effect_arg, True
                elif cell.effect == 0x0E and cell.effect_arg >> 4 == 0x8:
                    pan, told = (cell.effect_arg & 0xF) * 17, True
                elif cell.effect == 0x19 and cell.effect_arg:
                    x, y = cell.effect_arg >> 4, cell.effect_arg & 0xF
                    by = (by or 0) + (x or -y) * theirs
                if by and ours:
                    to, pan = pan + by, max(0, min(255, pan + by))
                    if past and not told:
                        cell.pan_edge, past = pan, False
                    else:
                        past = to != pan
                elif told:
                    past = False
                elif past:
                    cell.pan_edge, past = pan, False


def split_patterns_xm(patterns: list):
    """Returns (chunks, chunk_map, chunk_lens) as in it2taud.split_patterns."""
    chunks     = []
    chunk_map  = []
    chunk_lens = []

    for pi, (grid, rows) in enumerate(patterns):
        if rows == 0:
            chunk_map.append([])
            continue
        n_chunks = (rows + PATTERN_ROWS - 1) // PATTERN_ROWS
        if n_chunks > 1:
            vprint(f"  pattern {pi}: {rows} rows → {n_chunks} chunks")
        pat_chunks = []
        for k in range(n_chunks):
            r0 = k * PATTERN_ROWS
            r1 = min(r0 + PATTERN_ROWS, rows)
            chunk_len = r1 - r0
            chunk_grid = []
            for ch in range(len(grid)):
                ch_rows = []
                src = grid[ch]
                for ri in range(PATTERN_ROWS):
                    sr = r0 + ri
                    if sr < r1 and sr < len(src):
                        ch_rows.append(src[sr])
                    else:
                        ch_rows.append(XMRow())
                chunk_grid.append(ch_rows)
            idx = len(chunks)
            chunks.append(chunk_grid)
            chunk_lens.append(chunk_len)
            pat_chunks.append(idx)
        chunk_map.append(pat_chunks)
    return chunks, chunk_map, chunk_lens


def remap_b_effects_xm(chunks: list, chunk_map: list,
                       order_list: list, xm_ord_to_taud_cue: dict,
                       num_channels: int,
                       *, default_target: int = None,
                       warn_label: str = '',
                       chunk_indices=None) -> None:
    """Rewrite XM B (position jump) effects so the argument indexes Taud cues
    rather than XM order positions. (Pattern break Dxx already targets a row,
    no remap needed — the post-break behaviour is "advance to next order",
    which Taud emulates correctly when the cue ends.)

    `default_target`: when a Bxx target isn't in `xm_ord_to_taud_cue` (a
    cross-subsong jump), rewrite to this cue index instead of preserving
    the literal target. Use 0 to make cross-song jumps loop the subsong.

    `chunk_indices`: optional iterable; when provided, only these chunks are
    visited. Used by multi-song to skip unreferenced chunks (avoids spurious
    cross-song warnings on chunks not emitted in this song).
    """
    crossings = 0
    iter_indices = (chunk_indices if chunk_indices is not None
                    else range(len(chunks)))
    for ci in iter_indices:
        chunk_grid = chunks[ci]
        for ch in range(min(num_channels, len(chunk_grid))):
            for row in chunk_grid[ch]:
                if row.effect == 0x0B:
                    xm_ord = row.effect_arg & 0xFF
                    if xm_ord in xm_ord_to_taud_cue:
                        row.effect_arg = xm_ord_to_taud_cue[xm_ord] & 0xFF
                    elif default_target is not None:
                        crossings += 1
                        row.effect_arg = default_target & 0xFF
                    else:
                        row.effect_arg = xm_ord & 0xFF
    if crossings and warn_label:
        warn('jumps', f"  warning: {warn_label}: {crossings} Bxx target(s) cross "
             f"subsong boundary; clamped to cue {default_target}", count=crossings)


def compute_keyoff_zero_marks_xm(taud_cue_list: list, chunks: list,
                                 num_xm_channels: int, instruments: list,
                                 active_channels: list) -> dict:
    """Identify key-off cells whose bound XM instrument has the volume envelope
    DISABLED. FT2's keyOff (cs:0211) zeroes realVol/outVol on
    such key-offs; Impulse Tracker does not (IT_M_EFF.INC InitNoCommand5), and
    the Taud engine follows its semantics.
    To preserve XM gating without diverging engine behaviour, the converter pairs
    each flagged key-off with `SEL_SET vol=0` in the same row's volume column —
    a later vol-col SET on the channel restores audibility, exactly mirroring
    the FT2 outVol/realVol path.

    Walks taud_cue_list in playback order so per-channel instrument bindings
    carry across cues. When the same chunk is visited under conflicting
    bindings, the union of all flags is kept (conservatively prefers gating).

    Returns: dict mapping chunk_idx → set of (active_voice_idx, row_idx) tuples.
    The voice_idx matches build_pattern_xm's `ch_idx` (the index into
    `active_channels`).
    """
    xm_to_vi = {ch: vi for vi, ch in enumerate(active_channels)}
    marks = {}
    bound = [0] * num_xm_channels   # 1-based XM instrument id; 0 = none

    for ci in taud_cue_list:
        cg = chunks[ci]
        chunk_marks = marks.setdefault(ci, set())
        max_ch = min(num_xm_channels, len(cg))
        max_rows = max((len(cg[ch]) for ch in range(max_ch)), default=0)
        for r in range(max_rows):
            for xm_ch in range(max_ch):
                if r >= len(cg[xm_ch]):
                    continue
                cell = cg[xm_ch][r]
                # FT2 keyOff() reads ch->instrPtr — the latest binding wins, even
                # when the inst byte is on the same row as the key-off.
                if cell.inst > 0:
                    bound[xm_ch] = cell.inst
                is_keyoff = (cell.note == XM_NOTE_OFF) or (cell.effect == 0x14)
                if not is_keyoff:
                    continue
                ii = bound[xm_ch]
                if ii == 0 or ii - 1 >= len(instruments):
                    continue
                inst = instruments[ii - 1]
                if inst.vol_env_type & XM_ENV_ON:
                    continue
                vi = xm_to_vi.get(xm_ch)
                if vi is not None:
                    chunk_marks.add((vi, r))
    return marks


# ── Sample / instrument bin ───────────────────────────────────────────────────

class _XMSampleProxy:
    """Adapter object passed to the inst-bin builder. One per
    (xm_instrument, sample-in-instrument) pair. Envelopes / fadeout /
    NNA / vibrato are filled from the parent XM instrument. `smp` is the
    XMSample, `at` its (instrument, sample) numbers: the pool's order."""
    __slots__ = ('name', 'length', 'loop_begin', 'loop_end', 'volume',
                 'finetune', 'rel_note', 'panning', 'pingpong',
                 'sample_data', 'c2spd', 'flags',
                 'fadeout', 'vib_speed', 'vib_depth', 'vib_sweep', 'vib_wave',
                 'vol_env_pts', 'vol_env_loop_word', 'vol_env_sus_word',
                 'pan_env_pts', 'pan_env_loop_word', 'pan_env_sus_word',
                 'has_pan_env', 'nna', 'of', 'smp', 'at')


def _xm_envelope_to_taud(env_pts: list, num_pts: int, env_type: int,
                         sustain: int, loop_start: int, loop_end: int,
                         kind: str, ticks_per_sec: float, pan: int = 128) -> tuple:
    """Translate one XM envelope (frame, value) list → 25 (val, mf) Taud
    points + LOOP word + SUSTAIN word.

    Returns (points, loop_word, sus_word).

    XM envelope value ranges:
      'vol' — 0..64  → Taud 0..255 (8-bit, byte 14 bit 6)
      'pan' — 0..64  → Taud 0..255 (32 = centre → 0x80): FT2 moves the pan by
              its share of the room there is to the nearer side of `pan`, the
              sample's own (updateVolPanAutoVib), and pans by its own law
              (ft2_pan); each node is what it adds there.

    XM single-point sustain becomes the SUSTAIN word with start == end, and
    the envelope loop the LOOP word, by FastTracker 2's own rules (FT2.EXE
    2.09, traced; updateVolPanAutoVib, cs:0F53):

    - The end node and the start node of a loop are one tick to it: a lap is
      end − start ticks, where Taud's and Impulse Tracker's give each a tick
      of its own. The loop ends on a node put in a tick before the end.
    - A loop from a node to itself is none: the envelope goes on.
    - A sustain point on the loop's end does not hold: the loop runs while the
      key is held, and the envelope goes on from there once it is up.
    - A sustain point behind the loop is never reached.

    Returns (None, 0, 0) when the envelope is disabled (XM_ENV_ON not set).
    """
    if not (env_type & XM_ENV_ON) or num_pts < 1:
        return None, 0, 0
    nodes = list(env_pts[:max(1, min(num_pts, 12))])

    has_sus  = bool(env_type & XM_ENV_SUSTAIN) and 0 <= sustain < len(nodes)
    has_loop = (bool(env_type & XM_ENV_LOOP)
                and 0 <= loop_start < len(nodes)
                and loop_start < loop_end < len(nodes))
    hold = (sustain, sustain)       # FT2's sustain is one point
    if has_loop:
        while_held = has_sus and sustain == loop_end
        if sustain >= loop_end:
            has_sus = False
        (t0, v0), (t1, v1) = nodes[loop_end - 1], nodes[loop_end]
        if t1 - 1 <= t0:
            loop_end -= 1               # the node before stands there already
        else:
            nodes.insert(loop_end, (t1 - 1, v0 + (v1 - v0) * (t1 - 1 - t0) / (t1 - t0)))
        if while_held:
            has_loop, has_sus, hold = False, True, (loop_start, loop_end)

    def _to_taud_val(xm_val: int) -> int:
        v = max(0, min(64, xm_val))
        if kind == 'vol':
            return vol_from64(v)
        to = min(255, pan + math.floor((v - 32) * (128 - abs(pan - 128)) / 32))
        return min(255, max(0, 128 + ft2_pan(to) - ft2_pan(pan)))

    pad_value = (0xFF if kind == 'vol' else 0x80)

    points = []
    offsets = envelope_offsets([t for t, _ in nodes], ticks_per_sec,
                               [loop_start] * has_loop + [hold[0]] * has_sus)
    for k in range(25):
        if k < len(nodes):
            taud_val, mf_idx = _to_taud_val(nodes[k][1]), offsets[k]
        else:
            taud_val = points[-1][0] if points else pad_value
            mf_idx   = 0
        points.append((taud_val, mf_idx))

    # LOOP word (offsets 15/17/19): b=enable, bits 12..8=start, 4..0=end.
    # SUSTAIN word (offsets 189/191/193): same bit layout.
    # P (bit 13) marks the envelope as present in source — this branch is only
    # reached when XM_ENV_ON is set, so P is unconditionally 1 here. P gates
    # whether the engine evaluates pan envelope at all (terranmon.txt byte
    # 16/18/20 bit 5); for vol it is informational.
    # P (bit 13) is what keeps the envelope active; b (bit 5) ENABLES THE
    # WRAP and must be set only for a real XM loop. With b set and start =
    # end = 0 the engine wraps node 0 onto itself, so an envelope without a
    # loop or sustain froze at its first point (DEADLOCK.XM's instrument 32
    # droned instead of fading in ~1.7 s, and its pan stuck at node 0).
    loop_word = 0x2000   # P (bit 13)
    if has_loop:
        loop_word |= 0x0020             # b: enable LOOP
        loop_word |= (loop_start & 0x1F) << 8
        loop_word |= (loop_end   & 0x1F)

    sus_word = 0
    if has_sus:
        sus_word |= 0x0020             # b: enable SUSTAIN
        sus_word |= (hold[0] & 0x1F) << 8
        sus_word |= (hold[1] & 0x1F)

    return points, loop_word, sus_word


def _xm_sample_to_proxy(inst: XMInstrument, samp: XMSample,
                        ticks_per_sec: float) -> _XMSampleProxy:
    p = _XMSampleProxy()
    p.of, p.smp, p.at = inst, samp, None
    p.name        = samp.name
    p.length      = samp.length
    p.loop_begin  = samp.loop_start
    p.loop_end    = samp.loop_start + samp.loop_length
    p.volume      = min(samp.volume, 64)   # XM 0..64
    p.finetune    = samp.finetune          # signed -128..+127
    p.rel_note    = samp.rel_note          # signed semitones
    p.panning     = samp.panning           # 0..255
    p.pingpong    = samp.pingpong
    p.sample_data = samp.sample_data
    # c2spd: XM uses a per-sample finetune (1/128 semitone units) plus a
    # rel_note offset. We bake both into c2spd so the engine plays the
    # XM "C-4 row" at the correct audible pitch when the Taud note is
    # also C-4.
    # FT2 reads the finetune in sixteenths of a semitone (triggerNote's
    # `finetune >> 3`; FT2.EXE 2.09 plays a −28 at period 2768, not 2766).
    semis = samp.rel_note + (samp.finetune >> 3) / 16
    p.c2spd       = max(1, round(8363.0 * (2.0 ** (semis / 12.0))))
    loop_type     = samp.flags & XM_SMP_LOOP_MASK
    p.flags       = 1 if loop_type != 0 else 0   # 1=loop on, 0=off
    # Fadeout: XM file value (16-bit, spec range 0..0xFFF; MilkyTracker writes up to 32767
    # to encode the "cut" UI slider position — SectionInstruments.cpp:499-500). FT2 takes the stored
    # number off 32768 every tick (read out of FT2.EXE as it played); Taud's engine uses stored / 1024. Divide
    # source by 32 (round-to-nearest) to match the per-tick rate. XM stored 1..15 round to
    # Taud 0 — those originals were >11 min at 50 Hz, effectively no-fade. Stored 32 → Taud 1
    # (~20 s). Stored 32767 (Milky cut sentinel) → Taud 1024 (1-tick cut). See terranmon.txt
    # byte 172/173 and TAUD_NOTE_EFFECTS.md §1 "Volume Fadeout".
    p.fadeout     = min(0xFFF, (int(inst.fadeout & 0xFFFF) + 16) // 32)
    # Auto-vibrato. XM's rate (0..63) is the LFO speed and its depth (0..15)
    # is IT's Vid unit for unit, 1/64 of a semitone to each side: FT2.EXE
    # swings its period by ±15 of 64 at depth 15, and IT_MUSIC.ASM UpdateVibrato
    # slides by ±Vid of the same — so both fields take the
    # same ×4 into Taud's 0..255 bytes that it2taud gives Vis / Vid. XM has no
    # IT-style ramp acceleration: byte 188 stays 0 and the ramp-in comes from
    # the FT2 sweep (byte 176) alone.
    p.vib_speed   = min(255, (inst.vib_rate & 0xFF) * 4)
    p.vib_depth   = min(255, (inst.vib_depth & 0xFF) * 4)
    p.vib_sweep   = inst.vib_sweep & 0xFF
    p.vib_wave    = XM_AUTOVIB_WAVES[inst.vib_type] if inst.vib_type < 4 else LFO_SINE  # FT2 plays >3 as its sine

    # Envelopes (volume + panning).
    p.vol_env_pts, p.vol_env_loop_word, p.vol_env_sus_word = _xm_envelope_to_taud(
        inst.vol_env_pts, inst.vol_env_count, inst.vol_env_type,
        inst.vol_sustain, inst.vol_loop_start, inst.vol_loop_end,
        kind='vol', ticks_per_sec=ticks_per_sec)
    p.pan_env_pts, p.pan_env_loop_word, p.pan_env_sus_word = _xm_envelope_to_taud(
        inst.pan_env_pts, inst.pan_env_count, inst.pan_env_type,
        inst.pan_sustain, inst.pan_loop_start, inst.pan_loop_end,
        kind='pan', ticks_per_sec=ticks_per_sec, pan=samp.panning)
    p.has_pan_env = p.pan_env_pts is not None

    # XM has no NNA: every new note unconditionally retriggers the
    # channel, completely replacing whatever was playing. Use Taud
    # NNA=1 (cut) to suppress the engine's NNA-ghosting path entirely,
    # otherwise the previous voice keeps running in the background pool
    # while the new note plays — IT semantics, not FT2.
    p.nna = 1
    return p


def rest_proxy() -> _XMSampleProxy:
    """One frame of silence (unsigned 8-bit, as the pool holds it), for the keys
    of an instrument that have no sample."""
    s = XMSample()
    s.name, s.sample_data, s.length = '(rest)', bytes([0x80]), 1
    s.loop_start = s.loop_length = s.finetune = s.flags = s.rel_note = 0
    s.volume, s.panning, s.is_16bit, s.pingpong = 64, 128, False, False
    ins = XMInstrument()
    for field in ins.__slots__:
        setattr(ins, field, 0)
    ins.vol_env_pts, ins.pan_env_pts = [], []
    p = _xm_sample_to_proxy(ins, s, 50.0)
    p.smp, p.at = None, (256, 0)
    return p


def xm_loop_mode(p) -> int:
    return (2 if p.pingpong else 1) if p.flags & 1 else 0


def xm_patches(ins: XMInstrument, pins: dict, base: _XMSampleProxy, places: dict) -> list:
    """The Ixmp patches of an instrument whose record plays `base`: its zones
    (xm_zones) that have another sample, or none. `places` maps a sample to (its
    proxy, where it is in the pool), None to the rest's. What an XM instrument
    has once for all its samples, the volume envelope, the fadeout and the
    vibrato, a patch leaves to the record; a panning envelope is written about
    its sample's own pan (_xm_envelope_to_taud), so a patch may have its own."""
    patches = []
    for start, end, smp in xm_zones(ins, pins):
        if smp is base.smp:
            continue
        p, ptr = places[smp]
        rate, octaves = fit_rate(p.c2spd)
        patch = {
            'pitch_start': start, 'pitch_end': end, 'volume_start': 0, 'volume_end': 255,
            'sample_ptr': ptr, 'sample_length': min(p.length, 65535),
            'loop_start': min(p.loop_begin, 65535), 'loop_end': min(p.loop_end, 65535),
            'sampling_rate': rate, 'sample_detune': octaves, 'loop_mode': xm_loop_mode(p),
        }
        if smp is not None:
            patch['default_pan'] = ft2_pan(p.panning)
            patch['default_note_volume'] = dnv_from_volume64(p.volume)
            if p.pan_env_pts is not None and p.pan_env_pts != base.pan_env_pts:
                patch['pan_env'] = {'loop': p.pan_env_loop_word, 'sustain': p.pan_env_sus_word, 'nodes': p.pan_env_pts}
        patches.append(patch)
    return patches


def hold_xm_envelopes(raw: bytes, proxies: list, kinds: dict) -> bytes:
    """What the songs ask of the instruments (follow_ft2_voices): one whose note
    goes on, unheard, at the end of an envelope that ends at 0 loops on that last
    point, where Taud's note would be over; one under E9x starts over whole when
    it is struck again (record byte 186 bit 6), as its new notes do — but not one
    that is under Rxy too, whose envelopes go on."""
    out = bytearray(raw)
    first = len(out) - INSTBIN_SIZE
    for slot, p in enumerate(proxies[:256]):
        if p is None or not p.sample_data:
            continue
        base = first + slot * 256
        if id(p.of) in kinds.get('held', ()) and p.vol_env_pts is not None:
            last = min(p.of.vol_env_count, 12) - 1
            struct.pack_into('<H', out, base + 15, struct.unpack_from('<H', out, base + 15)[0] & 0xE0C0 | 0x20 | last << 8 | last)
        if id(p.of) in kinds.get('again', ()) and id(p.of) not in kinds.get('roll', ()):
            out[base + 186] |= 0x40
    return bytes(out)


def pooled_xm(proxies: list) -> list:
    """[(index, proxy)] in the order the pool has them: the XM's own, instrument
    by instrument."""
    return sorted(((i, s) for i, s in enumerate(proxies) if s is not None and s.sample_data),
                  key=lambda e: getattr(e[1], 'at', None) or (0, e[0]))


def build_sample_inst_bin_xm(proxies: list) -> tuple:
    """proxies: list (1-indexed; slot 0 unused) of _XMSampleProxy | None. Those
    from 256 on have no record: they are the samples only patches play.

    Returns (sampleinst_bin, offsets_dict, ratios) where ratios maps an index
    → effective TOP_O scale (combined global × per-sample resample ratio).
    """
    pcm_list = pooled_xm(proxies)

    def _scale_sample(s, r):
        """Resample `s` by about `r` — exactly the ratio that keeps its loop a
        whole number of frames (taud_common.loop_resample_ratio) — and return
        the ratio actually used, which the rate and TOP_O offsets follow."""
        r = loop_resample_ratio(r, [(s.loop_begin, s.loop_end)] if (s.flags & 1) else [])
        s.sample_data = resample_linear(s.sample_data, r)
        s.length      = len(s.sample_data)
        s.loop_begin, s.loop_end = scale_loop(s.loop_begin, s.loop_end, r, s.length)
        s.c2spd       = max(1, round(s.c2spd * r))
        return r

    # ── Pass 1: global pool-overflow resample (256 MB cap) ──────────────────
    total = sum(len(s.sample_data) for _, s in pcm_list)
    global_ratio = 1.0
    global_eff = {}           # id(s) → the ratio pass 1 actually applied to s
    if total > SAMPLE_POOL_MAX:
        global_ratio = SAMPLE_POOL_MAX / total
        warn('poolShrunk', f"  info: sample bin overflow ({total} bytes); "
             f"resampling all by {global_ratio:.4f}", percent=round(100 * global_ratio))
        for _, s in pcm_list:
            if id(s) in global_eff:
                continue
            global_eff[id(s)] = _scale_sample(s, global_ratio)

    # ── Pass 2: per-sample u16 cap (each sample must fit in 65535 bytes) ────
    # The Taud instrument record stores the sample length as u16, and TOP_O
    # offsets address up to 0xFF00 bytes — anything longer would silently
    # truncate at load time and over-shoot O-jumps. Resample only the
    # over-long samples and remember each one's individual ratio so the
    # caller can rescale TOP_O args per channel rather than globally.
    per_sample_ratio = {}     # id(s) → per-sample ratio (after global)
    seen_p = set()
    for _, s in pcm_list:
        if id(s) in seen_p:
            continue
        seen_p.add(id(s))
        if len(s.sample_data) > SAMPLE_LEN_LIMIT:
            r = SAMPLE_LEN_LIMIT / len(s.sample_data)
            vprint(f"  info: '{s.name}' exceeds {SAMPLE_LEN_LIMIT}-byte cap "
                   f"({len(s.sample_data)}); resampling by {r:.4f}")
            per_sample_ratio[id(s)] = _scale_sample(s, r)

    ratio = {i: global_eff.get(id(s), 1.0) * per_sample_ratio.get(id(s), 1.0) for i, s in pcm_list}

    for s in {id(s): s for _, s in pcm_list}.values():
        if s.flags & 1:
            s.sample_data = guard_loop(s.sample_data, s.loop_begin, s.loop_end, s.pingpong)
            s.length      = len(s.sample_data)

    # The smallest pool (8…256 MiB, item 427) that holds them all.
    pool_size = pool_size_for(sum(len(s.sample_data) for _, s in pcm_list))
    sample_bin = bytearray(pool_size)
    offsets = {}
    pos = 0
    for idx, s in pcm_list:
        n = min(len(s.sample_data), pool_size - pos)
        if n <= 0:
            warn('poolFull', f"  warning: sample bin full, dropping '{s.name}'", s.name.strip() or f'#{idx}')
            offsets[idx] = 0
            s.length = 0
            continue
        sample_bin[pos:pos + n] = s.sample_data[:n]
        offsets[idx] = pos
        if n < len(s.sample_data):
            warn('poolFull', f"  warning: '{s.name}' truncated {len(s.sample_data)} → {n}",
                 s.name.strip() or f'#{idx}')
            s.length = n
            s.loop_end = min(s.loop_end, n)
        pos += n

    USE_ENV_BIT     = 0x0020   # b: engine should evaluate the envelope (LOOP wrap enable)
    ENV_PRESENT_BIT = 0x2000   # P: envelope present in source (terranmon.txt byte 16/18/20 bit 5)
    INST_STRIDE = 256

    def _write_env(buf: bytearray, base: int, env_pts, pad_value: int) -> None:
        """Write 25 (value, minifloat) pairs. Pads with the previous value
        (or pad_value) and offset=0 if shorter than 25."""
        for k in range(25):
            if env_pts and k < len(env_pts):
                val, mf = env_pts[k]
            else:
                val = (env_pts[-1][0] if env_pts else pad_value)
                mf  = 0
            buf[base + k * 2]     = val & 0xFF
            buf[base + k * 2 + 1] = mf  & 0xFF

    inst_bin = bytearray(INSTBIN_SIZE)
    for i, s in enumerate(proxies):
        if i == 0 or i >= 256 or s is None or not s.sample_data:
            continue
        ptr   = offsets.get(i, 0) & 0xFFFFFFFF
        s_len = min(s.length, 65535)
        c2spd, octaves = fit_rate(s.c2spd)
        ls    = min(s.loop_begin, 65535)
        le    = min(s.loop_end,   65535)
        loop_mode = xm_loop_mode(s)
        flags_byte = (loop_mode & 0x3) | INST_VOLENV8   # 8-bit volume envelope

        # Resolve envelope LOOP / SUSTAIN words from the proxy. When XM has no
        # envelope, fall back to a single-point unit envelope (vol LOOP word
        # b=1 plus P=1 for consistency) and rely on DNV (byte 196) for the
        # per-trigger initial level. Pan stays zero so the engine sees P=0
        # there and skips envelope-driven pan.
        if s.vol_env_pts is not None:
            vol_env_loop = s.vol_env_loop_word
            vol_env_sus  = s.vol_env_sus_word
            vol_env      = s.vol_env_pts
        else:
            vol_env_loop = USE_ENV_BIT | ENV_PRESENT_BIT
            vol_env_sus  = 0
            vol_env      = None
        if s.pan_env_pts is not None:
            pan_env_loop = s.pan_env_loop_word
            pan_env_sus  = s.pan_env_sus_word
            pan_env      = s.pan_env_pts
        else:
            pan_env_loop = 0
            pan_env_sus  = 0
            pan_env      = None
        # p (bit 7): every FT2 note takes its sample's panning at the trigger
        # (cs:0302 oldPan, cs:0387 outPan), envelope or
        # not — and the engine seeds byte 177 only under this bit.
        pan_env_loop |= 0x0080

        base = i * INST_STRIDE
        struct.pack_into('<I', inst_bin, base + 0,  ptr)
        struct.pack_into('<H', inst_bin, base + 4,  s_len)
        struct.pack_into('<H', inst_bin, base + 6,  c2spd)
        struct.pack_into('<h', inst_bin, base + 184, octaves)
        struct.pack_into('<H', inst_bin, base + 8,  0)         # play start
        struct.pack_into('<H', inst_bin, base + 10, ls)
        struct.pack_into('<H', inst_bin, base + 12, le)
        inst_bin[base + 14] = flags_byte
        # LOOP words at 15/17/19.
        struct.pack_into('<H', inst_bin, base + 15, vol_env_loop & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 17, pan_env_loop & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 19, 0)         # pf envelope: off

        if vol_env:
            _write_env(inst_bin, base + 21, vol_env, pad_value=0xFF)
        else:
            inst_bin[base + 21] = 0xFF
            inst_bin[base + 22] = 0

        if pan_env:
            _write_env(inst_bin, base + 71, pan_env, pad_value=0x80)
        else:
            for k in range(25):
                inst_bin[base + 71 + k * 2]     = 0x80
                inst_bin[base + 71 + k * 2 + 1] = 0x00

        # pf envelope (pitch/filter): unused — keep at unity centre.
        for k in range(25):
            inst_bin[base + 121 + k * 2]     = 0x80
            inst_bin[base + 121 + k * 2 + 1] = 0x00

        # XM has no continuous instrumentwise volume scaler — `s.volume` (0..64)
        # is purely the per-trigger initial value (FT2 takes it at
        # the note, cs:02F7, exactly as IT does sample.vol). So byte 171 (IGV)
        # stays at full unity and byte 196 (DNV) carries the per-instrument
        # default. Pre-2026-05-09 layout folded s.volume into IGV — see
        # terranmon §2350.
        inst_bin[base + 171] = 0xFF                                                  # IGV: continuous unity
        inst_bin[base + 196] = dnv_from_volume64(s.volume)                                  # DNV
        # Fadeout: 12-bit. Low 8 bits at +172, high 4 bits at +173.
        inst_bin[base + 172] = s.fadeout & 0xFF
        inst_bin[base + 173] = (s.fadeout >> 8) & 0x0F
        # Default pan: the sample's panning through FT2's pan law (ft2_pan).
        inst_bin[base + 177] = ft2_pan(s.panning)
        # Filter cutoff/resonance: XM has no filters → off.
        inst_bin[base + 182] = 0xFF
        inst_bin[base + 183] = 0xFF
        # Auto-vibrato (XM instrument-level; already scaled ×4 at parse time).
        # Byte 188 is IT's ramp ACCELERATION and XM has no such field — writing
        # the speed there turned FT2's "sweep 0 = full depth at once" into a
        # ramp thousands of ticks long.
        inst_bin[base + 175] = s.vib_speed & 0xFF
        inst_bin[base + 176] = s.vib_sweep & 0xFF
        inst_bin[base + 187] = s.vib_depth & 0xFF
        inst_bin[base + 188] = 0
        # Inst flag byte: H0bN wwwnn — www the vib waveform, H its half cycle, nn=NNA
        inst_bin[base + 186] = inst_flag_vib_wave(s.vib_wave) | (s.nna & 0x03)
        # SUSTAIN words at 189/191/193.
        struct.pack_into('<H', inst_bin, base + 189, vol_env_sus & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 191, pan_env_sus & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 193, 0)        # pf sustain: off
        # Byte 195 (DCT/DCA) — XM has no NNA / duplicate-check, leave 0.

        env_tag = ''
        if vol_env: env_tag += 'V'
        if pan_env: env_tag += 'P'
        vprint(f"  instrument[{i}] '{s.name}' ptr={ptr} c2spd={s.c2spd} "
               f"vol={s.volume} loop=({ls},{le},{'on' if loop_mode else 'off'}) "
               f"fade={s.fadeout} nna={s.nna} env=[{env_tag or '-'}]")

    return bytes(sample_bin) + bytes(inst_bin), offsets, ratio


# ── Pattern bin builder ───────────────────────────────────────────────────────

def settle_volumes_xm(cell, off: int = None) -> tuple:
    """What a row with more than one volume command says in Taud: (a copy of the
    cell without them, its volume column, D's slide or 0); with one or none, the
    cell itself, None and 0.

    Taud's cell has one volume column. What the first tick does goes there, added
    up: v40 EB1 is 39, v20 C10 is 16, two fine slides are their sum. A slide
    beside it is D, or stays in the L or K that has it. Two slides one way are
    one of both steps in the column; of two that pull apart D takes the column's
    and the column the effect's, for Taud's D acts before its volume column, as
    FT2's column does before its effect, and each stops at 0 and 64 by itself.

    `off`: the volume (0…64) a key-off leaves before them, where it is not the
    one before the row: 0 of a cut (compute_keyoff_zero_marks_xm), or what the
    instrument number beside it puts back, which Taud's key-off does not.
    `cell.level` (follow_roll_volumes_xm) has the first tick's in it already."""
    level, fines, (column, effect) = volume_commands_xm(cell)
    vc, fx, arg = cell.volcol, cell.effect, cell.effect_arg
    # Beside another effect and the Z $DFxx of a number left out, or of a note that
    # switches the instrument (keep_samples_xm, mark_ft2_resets), there is no room
    # for a slide: the row stands at its end from the start.
    at_once = (cell.unnamed or cell.kept) and cell.envelope is not None and (
        fx in (0x01, 0x02, 0x03, 0x04, 0x06, 0x09, 0x21) or vc >> 4 in (0xB, 0xF)
        or fx == 0x0E and arg >> 4 not in (0x5, 0xA, 0xB)
        or fx == 0x05 and (cell.glide or cell.porta_speed is not None))
    in_column = 0x10 <= vc <= 0x50 or 0x60 <= vc <= 0x9F and vc & 0xF
    sets = fx == 0x0C or fx == 0x0E and (arg == 0xC0 or arg >> 4 in (0xA, 0xB) and arg & 0xF)
    if bool(in_column) + bool(sets or effect) + (off is not None) + (cell.level is not None) < 2:
        return cell, None, 0
    theirs, ours = slide_ticks(cell.speed, cell.reps)
    if fx == 0x0E and arg == 0xC0:                  # FT2 cuts again at each repeat
        theirs = cell.speed - 1
    if level is None:
        level = off
    first = level is not None or cell.level is not None or bool(fines)

    cell = copy.copy(cell)
    if in_column:
        cell.volcol = 0
    if (first and abs(effect) != 15 and not cell.reps and not at_once
            and (fx == 0x05 or fx == 0x06 and cell.vib_held)):
        effect = 0                                  # L or K says it
    elif fx in (0x05, 0x06):
        cell.effect, cell.effect_arg = fx - 2, 0    # the glide or the vibrato goes on
    elif sets or effect:
        cell.effect = cell.effect_arg = 0

    if not ours or at_once:                         # (Taud has no tick to slide on)
        fines, first = fines + [column, effect] * theirs, True
        column = effect = 0
    if cell.level is not None:
        vol = vcol_set(cell.level)
    elif level is not None:
        vol = vcol_set(vol_from64(after_ticks(level, fines)))
    elif first:
        vol = vcol_fine64(max(-31, min(31, sum(fines))))
    elif column * effect > 0:
        vol, column, effect = vcol_slide(column + effect, theirs, ours), 0, 0
    else:
        vol, effect = vcol_slide(effect, theirs, ours), 0
    by = column + effect
    if by:                                          # 15 would act on the first tick (min_nibble14)
        by = max(1, min(14, half_up(abs(by) * theirs / ours))) * (1 if by > 0 else -1)
    return cell, vol, by


def build_pattern_xm(chunk_grid: list, ch_idx: int, default_pan: int,
                     recorded: set, amiga_mode: bool = False,
                     keyoff_zero_rows: set = None, wide: dict = None) -> bytes:
    """Render one Taud channel's pattern (wide cells) from a 64-row chunk grid.

    `recorded`: the numbers of the instruments that have a record.

    `wide` keeps, from pattern to pattern in play order, the channels whose
    last S $3x made the vibrato wide.

    `keyoff_zero_rows`: optional set of row indices on this channel whose key-off
    cells should be paired with `SEL_SET vol=0` (FT2 vol-env-off gating — see
    compute_keyoff_zero_marks_xm).
    """
    if keyoff_zero_rows is None:
        keyoff_zero_rows = frozenset()
    out = blank_pattern()
    if ch_idx >= len(chunk_grid):
        rows = [XMRow()] * PATTERN_ROWS
    else:
        rows = chunk_grid[ch_idx]

    for r, cell in enumerate(rows[:PATTERN_ROWS]):
        # ── Several volume commands in one cell ─────────────────────────────
        lets_go = cell.note == XM_NOTE_OFF or cell.effect == 0x14 and cell.effect_arg == 0
        delayed = cell.effect == 0x0E and cell.effect_arg >> 4 == 0xD       # its reset comes with the note
        muted = lets_go and cell.inst == 0 and r in keyoff_zero_rows
        cell, settled, slide_too = settle_volumes_xm(
            cell, 0 if muted else cell.vol_reset if cell.unnamed or cell.kept or lets_go and not delayed else None)

        # ── Volume column → vol/pan/aux-effect overrides ────────────────────
        clock = {'speed': cell.speed, 'reps': cell.reps}
        lost = cell.effect_arg & 0xF if cell.effect == 0x0E and cell.effect_arg >> 4 == 0xD and cell.inst == 0 else 0
        vc_vol, pan_from_vc, aux_eff = decode_volcol_xm(cell.volcol, amiga_mode, lost=lost, **clock)
        # Pan slide via vol-col D/E (encoded as pan_override below)
        vc_pan_override = _xm_volcol_pan_override(cell.volcol, lost=lost, **clock)

        # ── Slot juggling for combined effects ──────────────────────────────
        # XM main 0x0A (vol slide → TOP_D) + vol-col Mx (porta → TOP_G aux)
        # combine cleanly into Taud L (porta + vol slide), its slide nibble
        # taken from the Axy as main XM effect 5's is.
        if (aux_eff is not None and cell.effect == 0x0A
                and cell.effect_arg != 0):
            aux_op, aux_arg = aux_eff
            d_arg = pt_slide_nibbles(cell.effect_arg & 0xFF)
            if aux_op == TOP_G:
                # XM A + vol-col M → Taud L verbatim. Porta speed already
                # lives in Taud's private G memory (vol-col aux → G $00xx).
                cell.effect, cell.effect_arg = 0x05, d_arg
                aux_eff = None

        # ── Vibrato, of either column ───────────────────────────────────────
        # Written out from FT2's memories (resolve_ft2_vibrato). The volume
        # slide of 6xy, or of Axy beside the volume column's Bx, goes along as
        # K where Taud's memory holds the vibrato already, and else in the
        # volume column, which such a row nearly always has free.
        vib_vol = None
        in_column = 0xB0 <= cell.volcol <= 0xBF
        if cell.effect in (0x04, 0x06) or in_column:
            slide = 0
            if cell.effect == 0x06 or (in_column and cell.effect == 0x0A):
                slide = pt_slide_nibbles(cell.effect_arg)
            if cell.effect in (0x04, 0x06) or slide:
                cell.effect, cell.effect_arg = 0, 0
            nibble = slide and slide not in (0xF0, 0x0F) and not cell.reps
            if cell.vib is not None and nibble and cell.vib_held:
                aux_eff = (TOP_K, slide << 8)
            else:
                if cell.vib is not None:
                    aux_eff = (TOP_H, cell.vib[0] << 8)     # its depth: below
                if slide and vc_vol == COL_EMPTY:
                    vib_vol = vcol_slide(slide >> 4 or -slide, *slide_ticks(cell.speed, cell.reps))
                elif slide:
                    cell.effect, cell.effect_arg = 0x0A, slide

        # ── Main effect translation ─────────────────────────────────────────
        op, arg16, vol_override, pan_override = encode_effect_xm(
            cell.effect, cell.effect_arg, ch_idx, r, amiga_mode=amiga_mode, slide=cell.slide, **clock)

        if vib_vol is not None:
            vol_override = vib_vol

        # 5xy's volume slide where L's nibble cannot say it (a slide by 15, a
        # delayed row): the column's, beside the bare portamento.
        if (cell.effect == 0x05 and vc_vol == COL_EMPTY
                and (cell.reps or pt_slide_nibbles(cell.effect_arg) in (0xF0, 0x0F))):
            xy = pt_slide_nibbles(cell.effect_arg)
            vol_override = vcol_slide(xy >> 4 or -xy, *slide_ticks(cell.speed, cell.reps))
            op, arg16 = TOP_G, 0

        # A retrigger (or, beside a plain note, the Q that sets its countdown).
        if cell.every:
            volume = cell.effect_arg & 0xF0 if rolls_the_volume(cell) or cell.effect == 0x1B and cell.effect_arg >> 4 == 8 else 0
            op, arg16 = TOP_Q, (volume | cell.every) << 8

        # FT2's porta speed written out (resolve_ft2_porta): G in slot 1, and
        # the volume slide of 5xy (or of A beside Mx, already folded into 5)
        # after it as D. The volume column's M goes — its speed is in the G.
        if cell.porta_speed is not None or cell.glide:
            g = (TOP_G, cell.glide or round(cell.porta_speed * 64 / 3) & 0xFFFF)
            other = None
            if cell.effect == 0x05:
                d = min_nibble14(pt_slide_nibbles(cell.effect_arg))
                if vol_override is None and d:
                    other = (TOP_D, d << 8)
            elif cell.effect != 0x03 and op != TOP_NONE:
                other = (op, arg16)
            op, arg16 = g
            if aux_eff is not None and aux_eff[0] == TOP_G:
                aux_eff = None
            if other is not None:
                if aux_eff is None:
                    aux_eff = other
                else:
                    vprint(f"    ch{ch_idx} row{r}: porta speed written out; "
                           f"no slot left for {other}")

        # XM K00 (0x14, arg==0) = immediate key off — force note to
        # NOTE_KEYOFF. Kxx with arg>0 is deferred via the S $D00xx effect
        # encode_effect_xm already returned; leave the note column alone so
        # that path (not this immediate one) does the work.
        if cell.effect == 0x14 and cell.effect_arg == 0:
            cell.note = XM_NOTE_OFF

        # The vol-col aux takes the main slot if it is free, and the second
        # effect if it is not (format 3). A tone portamento always takes slot 1
        # — older engines take a G for a glide only there — and the main
        # effect moves after it, which is FT2's order too (volume column first).
        op2, arg2 = TOP_NONE, 0
        if aux_eff is not None:
            if op == TOP_NONE:
                op, arg16 = aux_eff
            elif aux_eff[0] == TOP_G and op not in (TOP_G, TOP_L):
                op2, arg2 = op, arg16
                op, arg16 = aux_eff
            else:
                op2, arg2 = aux_eff
            aux_eff = None

        # The slide of two volume commands (settle_volumes_xm). A G or L stays in slot 1.
        if slide_too:
            d = (TOP_D, (slide_too << 4 if slide_too > 0 else -slide_too) << 8)
            if op == TOP_NONE:
                op, arg16 = d
            elif op2 != TOP_NONE:
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot for the volume slide {slide_too:+d}", 'volume')
            elif op in (TOP_G, TOP_L):
                op2, arg2 = d
            else:
                (op, arg16), (op2, arg2) = d, (op, arg16)

        # ── Note ────────────────────────────────────────────────────────────
        note_taud = NOTE_NOP
        if cell.note > 0:
            note_taud = encode_note_xm(cell.note, cell.tune)

        # No number is "no instrument change" in Taud too; the instrument finds
        # the note's sample itself (xm_patches, keep_samples_xm).
        taud_slot = cell.inst if cell.inst in recorded and not cell.unnamed else 0

        note_triggers = (1 <= cell.note <= 96)

        # ── Volume column resolution ────────────────────────────────────────
        if settled is not None and settled != COL_EMPTY:
            vol = settled
        elif cell.level is not None:
            vol = vcol_set(cell.level)
        elif vc_vol != COL_EMPTY:
            vol = vc_vol
        elif vol_override is not None:
            vol = vol_override
        elif cell.vol_reset is not None:
            vol = vcol_set(vol_from64(cell.vol_reset))
        else:
            vol = COL_EMPTY

        # ── Pan column resolution ───────────────────────────────────────────
        if cell.pan_edge is not None:
            pan = pcol_set(ft2_pan(cell.pan_edge))
        elif pan_from_vc is not None:
            pan = pcol_set(ft2_pan(pan_from_vc))
        elif (cell.pan_reset is not None
              and not (pan_override is not None and pan_override[0] == SEL_SET)):
            pan = pcol_set(ft2_pan(cell.pan_reset))
        elif vc_pan_override is not None:
            pan = vc_pan_override
        elif pan_override is not None:
            pan = pan_override
        elif r == 0 and default_pan is not None:
            pan = pcol_set(default_pan)
        else:
            pan = COL_EMPTY

        # FT2 vol-env-off key-off gating: pair the key-off with SEL_SET vol=0
        # so a later vol-col SET on the channel restores audibility (see
        # compute_keyoff_zero_marks_xm). FT2's getNewNote runs keyOff() FIRST,
        # then an instrument number's resetVolumes() (the sample's volume
        # back) and then handleEffects_TickZero (the volume column, Cxx), so
        # a key-off row with an instrument or a volume SET keeps sounding and
        # fades instead (OpenMPT NoteOffVolume.xm, key_off.xm; item 414).
        # A slide on the row starts from that 0 (settle_volumes_xm).
        if muted and vol == COL_EMPTY:
            vol = vcol_set(0)
        elif (r in keyoff_zero_rows and cell.effect == 0x14
              and op == TOP_S and (arg16 & 0xF000) == 0xD000):
            # Delayed Kxx on a vol-env-off instrument: FT2's keyOff() zeroes
            # the volume at tick xx while the sample runs on (a later volume
            # command brings it back) and starts the fadeout. S $D00y is the
            # key-off (the fadeout); S $Cy00 in the second slot is the mute —
            # Taud's note cut is exactly that volume-0 (KeyOff2.xm).
            y = arg16 & 0xF
            if op2 == TOP_NONE:
                op2, arg2 = TOP_S, 0xC000 | (y << 8)
            else:
                warn('noSlot', f"    ch{ch_idx} row{r}: delayed K{cell.effect_arg:02X} "
                     f"on vol-env-off instrument — no free slot for its mute", 'mute')

        # An arpeggio with both slots to itself is exact (arpeggio_slots); with
        # one it still starts from the nearest note and stops at the 96th.
        if cell.effect == 0 and TOP_J in (op, op2):
            arp = cell.arp or ft2_arpeggio(cell.effect_arg, cell.speed)
            if op2 == TOP_NONE:
                (op, arg16), (op2, arg2) = arpeggio_slots(*arp)
            else:
                coarse = (TOP_J if arpeggio_bytes(*arp) else TOP_NONE, arpeggio_bytes(*arp))
                if op == TOP_J:
                    op, arg16 = coarse
                else:
                    op2, arg2 = coarse

        # A note picked up again, at the frame it had reached.
        if cell.strike_at and note_triggers:
            if op == TOP_NONE:
                op, arg16 = TOP_O, min(0xFFFF, cell.strike_at)
            elif op2 == TOP_NONE:
                op2, arg2 = TOP_O, min(0xFFFF, cell.strike_at)

        if cell.ratio != 1.0:           # into a sample resampled to fit
            if op == TOP_O:
                arg16 = min(0xFFFF, int(arg16 * cell.ratio + 0.5))
            if op2 == TOP_O:
                arg2 = min(0xFFFF, int(arg2 * cell.ratio + 0.5))

        if cell.wait:                   # the row's S $Dx, for what else it does
            op, arg16 = TOP_S, 0xD000 | cell.wait << 8

        if cell.envelope is not None:
            if op == TOP_NONE:
                op, arg16 = TOP_Z, PLUMB_ENVELOPES | cell.envelope
            elif op2 == TOP_NONE:
                op2, arg2 = TOP_Z, PLUMB_ENVELOPES | cell.envelope
            else:
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot for the envelopes' Z DF{cell.envelope:02X}",
                     'envelope')

        if cell.hold_pan and cell.envelope is None:
            if op == TOP_NONE:
                op, arg16 = TOP_S, 0x7900
            elif op2 == TOP_NONE:
                op2, arg2 = TOP_S, 0x7900
            else:
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot to stop the panning envelope (S 7900)",
                     'envelope')

        # A vibrato carries its waveform beside it (mark_vibrato_waves_xm).
        if cell.vib_wave is not None and (TOP_H in (op, op2) or TOP_K in (op, op2)):
            wide = {} if wide is None else wide
            depth = cell.vib[1] if cell.vib else 0
            byte, bit = wide_depth(depth) if depth else (0, wide.get(ch_idx, 0))
            if op2 == TOP_NONE:
                op2, arg2 = TOP_S, ft2_vibrato_s_arg(cell.vib_wave) | bit
                wide[ch_idx] = bit
            else:
                byte = depth_byte(depth, wide.get(ch_idx, 0))
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot for the vibrato's waveform", 'waveform')
            if op == TOP_H:
                arg16 |= byte
            elif op2 == TOP_H:
                arg2 |= byte

        if cell.gate is not None and op == TOP_I:
            arg16 = cell.gate
        elif cell.gate is not None and op2 == TOP_I:
            arg2 = cell.gate
        if cell.trem_wave is not None and op == TOP_R:
            if op2 == TOP_NONE:
                op2, arg2 = TOP_S, cell.trem_wave
            else:
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot for the tremolo's waveform", 'waveform')

        put_cell(out, r, note=note_taud, inst=taud_slot, vol=vol, pan=pan,
                 fx=op, arg=arg16, fx2=op2, arg2=arg2)

    return bytes(out)


# ── Channel selection ─────────────────────────────────────────────────────────

def _active_channels_xm(h: XMHeader, patterns: list) -> list:
    in_use = set()
    for grid, _rows in patterns:
        for ch in range(len(grid)):
            for cell in grid[ch]:
                if cell.note != 0 or cell.inst != 0 or cell.effect != 0 or cell.volcol != 0:
                    in_use.add(ch)
                    break
    active = sorted(in_use)
    if len(active) > NUM_VOICES:
        warn('lanes', f"  warning: {len(active)} active channels; capping at {NUM_VOICES}",
             **{'from': len(active), 'to': NUM_VOICES})
        active = active[:NUM_VOICES]
    return active


# ── Main assembly ─────────────────────────────────────────────────────────────

def _per_pattern_bxx_xm(patterns: list):
    """Return callable(pat_idx) → (orders its jumps lead to, whether the song
    never goes on from it to the next), for `detect_subsongs`."""
    def fn(pat_idx: int):
        if not 0 <= pat_idx < len(patterns):
            return set(), False
        return order_edges(*patterns[pat_idx], 0x0B, 0x0D)
    return fn


def aim_jumps_xm(per_pos: list, playable: list, h: XMHeader) -> None:
    """In-place: a Bxx past the song's end is one to its restart position
    (cs:13C0), and one to an order that names no pattern goes on to the next."""
    for grid, _ in per_pos:
        for col in grid:
            for cell in col:
                if cell.effect == 0x0B:
                    to = cell.effect_arg if cell.effect_arg < h.order_count else h.restart_pos
                    while to < h.order_count and h.order_list[to] >= h.pattern_count:
                        to += 1
                    cell.effect_arg = to if to < h.order_count else 0


def follow_ft2_flow(per_pos: list, playable: list, h: XMHeader, label: str) -> tuple:
    """Where FastTracker 2's jumps, breaks and pattern loops do not lead where
    Taud's will, the song laid out in the order it is played (taud_common, "Row
    flow"): the row a loop began at is also the next pattern's first, a loop
    outlives its pattern, a break in the last order goes on in the one to restart
    at, and a pattern longer than 64 rows is more than one cue.

    Returns (per_pos, playable, jump, aside) — as they were but for the rows
    set_aside, or a pattern a cue in play order with no flow commands left;
    `jump` is write_jump's, or None."""
    pats = {pos: per_pos[i] for i, pos in enumerate(playable) if per_pos[i][1] > 0}
    if not pats:
        return per_pos, playable, None, []

    def held(pos, row, twice=True):
        out, speed = [], 1
        for ch, col in enumerate(pats[pos][0]):
            cell = col[row] if row < len(col) else None
            if cell is None:
                continue
            if cell.effect == 0x0B:
                val = cell.effect_arg
                out.append((ch, 'B', val if val in pats else next(iter(pats))))
            elif cell.volcol == 0xA0 and twice and (cell.effect == 0x0D or cell.effect == 0x0E and cell.effect_arg == 0xD0):
                # S0 beside it runs an effect twice, the second time with what is left of it: Dxy goes to
                # row y, ED0 to row 0 (cs:084A)
                out.append((ch, 'C', cell.effect_arg & 0xF))
            elif cell.effect == 0x0D:
                out.append((ch, 'C', ft2_break_row(cell.effect_arg)))
            elif cell.effect == 0x0E and cell.effect_arg >> 4 in (0x6, 0xE):
                out.append((ch, 'L' if cell.effect_arg >> 4 == 0x6 else 'E', cell.effect_arg & 0xF))
            elif cell.effect == 0x0F and cell.effect_arg < 0x20:
                speed = cell.effect_arg
        return out if speed else out + [(0, 'X', 0)]        # the last speed counts

    def out_of_flow(cell, repeats, _recalled=None):
        cell = copy.copy(cell)
        if cell.effect in (0x0B, 0x0D) or (cell.effect == 0x0E and cell.effect_arg >> 4 == 0x6):
            cell.effect = cell.effect_arg = 0
        elif cell.effect == 0x0E and cell.effect_arg >> 4 == 0xE:
            cell.effect_arg = 0xE0 | min(15, repeats)
        return cell

    walk = flow_fasttracker(held, list(pats), {pos: rows for pos, (_, rows) in pats.items()}, h.restart_pos)
    laid, jump = follow_flow(walk, held, pats, h.channels, XMRow, out_of_flow, label, lambda pos, row: held(pos, row, False))
    if laid:
        return laid, list(range(len(laid))), jump, []
    index = {pos: i for i, pos in enumerate(playable)}
    return per_pos, playable, jump, set_aside(per_pos, {(index[pos], row) for pos, row, _ in walk[0]}, XMRow)


def _build_song_payload_xm(h: XMHeader, patterns_template: list,
                           instruments: list, positions: list,
                           ratios: dict, active_channels: list,
                           default_pans: list, recorded: set,
                           *, song_label: str = 'song', kinds: dict = None, struck: dict = None) -> tuple:
    """Build pattern bin + cue sheet + (subset of) song-entry kwargs for
    one subsong. The caller fills in song_offset, flags_byte, and shared
    globals.

    The template is never mutated: each order position plays a private copy
    (the recall walk and `remap_b_effects_xm` both write into the copies).
    (`compute_keyoff_zero_marks_xm` only reads.)
    """
    # Every order position gets a PRIVATE copy of its pattern, so the recall
    # walk sees each pattern where it is played (as mod2taud / s3m2taud /
    # it2taud do); the pattern deduplication merges copies that came out
    # alike.
    playable = [pos for pos in positions
                if h.order_list[pos] < h.pattern_count
                and h.order_list[pos] < len(patterns_template)]
    per_pos = [copy_cells(patterns_template[h.order_list[pos]]) for pos in playable]
    aim_jumps_xm(per_pos, playable, h)
    per_pos, playable, jump, aside = follow_ft2_flow(per_pos, playable, h, song_label)
    n_rec = resolve_ft2_recalls(per_pos, h.channels)
    mark_vibrato_waves_xm(per_pos, h.channels)
    if n_rec:
        vprint(f"  [{song_label}] {n_rec} FT2 effect-memory recall(s) resolved")
    resolve_pattern_delays_xm(per_pos, h.channels)
    mark_clock_xm(per_pos, h.channels, h.default_speed if h.default_speed > 0 else 6)
    mark_tremolo_ramps_xm(per_pos, h.channels)
    rewrite_restrikes(per_pos, h.channels)
    did = follow_ft2_voices(per_pos, h.channels, instruments, h.linear_freq,
                            h.default_speed if h.default_speed > 0 else 6, h.default_bpm or 125, kinds)
    if did:
        vprint(f"  [{song_label}] as FT2's voices play it: " + ', '.join(f'{n} {what}' for what, n in did.items()))
    resolve_ft2_porta(per_pos, h.channels)
    rewrite_delayed_keyoffs(per_pos, h.channels, instruments)
    mark_ft2_resets(per_pos, h.channels, instruments)
    did = keep_samples_xm(per_pos, h.channels, instruments, ratios, {} if struck is None else struck)
    if did:
        vprint(f"  [{song_label}] on FT2's samples: " + ', '.join(f'{n} {what}' for what, n in did.items()))
    resolve_ft2_vibrato(per_pos, h.channels, not h.linear_freq)
    n_gvol, n_short = resolve_ft2_global_slides(per_pos, h.channels)
    if n_short:
        vprint(f"  {n_short} of {n_gvol} global volume slide(s) too fast for the free lanes: slowed")
    place_retrigs_xm(per_pos, h.channels)
    n_left = follow_roll_volumes_xm(per_pos, h.channels, instruments)
    if n_left:
        vprint(f"  [{song_label}] {n_left} row(s) say the volume an Rxy, 7xy or Txy left")
    mark_pan_edges_xm(per_pos, h.channels)
    put_back(per_pos, aside)
    chunks, chunk_map, chunk_lens = split_patterns_xm(per_pos)

    C = len(active_channels)

    cue_list = []
    pos_to_cue = {}
    for i, pos in enumerate(playable):
        pos_to_cue[pos] = len(cue_list)
        for ci in chunk_map[i]:
            cue_list.append(ci)

    if not cue_list:
        # Degenerate subsong (e.g. all orders point to invalid patterns).
        warn('empty', f"  warning: [{song_label}] no playable cues; emitting halt-only song")

    remap_b_effects_xm(chunks, chunk_map, h.order_list, pos_to_cue, C,
                       default_target=0, warn_label=song_label,
                       chunk_indices=set(cue_list))

    keyoff_zero_marks = compute_keyoff_zero_marks_xm(
        cue_list, chunks, h.channels, instruments, active_channels)
    if any(keyoff_zero_marks.values()):
        flagged = sum(len(s) for s in keyoff_zero_marks.values())
        vprint(f"  [{song_label}] FT2 keyoff-gate: {flagged} key-off cell(s) "
               f"paired with vol=0 (vol-env-off instruments)")

    total_taud_pats = len(cue_list) * C
    if total_taud_pats > NUM_PATTERNS_MAX:
        sys.exit(f"error: [{song_label}] {len(cue_list)} cues × {C} channels = "
                 f"{total_taud_pats} > {NUM_PATTERNS_MAX} Taud pattern limit.")

    pat_bin, wide = bytearray(), {}
    for ci in cue_list:
        cg = chunks[ci]
        chunk_marks = keyoff_zero_marks.get(ci, frozenset())
        for vi, ch in enumerate(active_channels):
            row_marks = {r for (mvi, r) in chunk_marks if mvi == vi}
            pat_bin += build_pattern_xm(cg, ch, default_pans[vi],
                                        recorded,
                                        amiga_mode=not h.linear_freq,
                                        keyoff_zero_rows=row_marks, wide=wide)
    pat_bin, n_paused, n_nearer = stop_short_glides(
        bytes(pat_bin), C, [chunk_lens[ci] for ci in cue_list],
        h.default_speed if h.default_speed > 0 else 6, not h.linear_freq)
    if n_paused or n_nearer:
        vprint(f"  [{song_label}] {n_paused} tone portamento(s) paused short of their note, {n_nearer} given a nearer one")
    if jump:
        pat_bin = write_jump(pat_bin, C, *jump)

    orig_count = len(cue_list) * C
    pat_bin, pat_remap, num_taud_pats = deduplicate_patterns(pat_bin, orig_count)
    vprint(f"  [{song_label}] patterns: {orig_count} → {num_taud_pats} unique "
           f"({orig_count - num_taud_pats} deduplicated)")

    sheet = bytearray(NUM_CUES * CUE_SIZE)
    for c in range(NUM_CUES):
        sheet[c * CUE_SIZE:c * CUE_SIZE + CUE_SIZE] = encode_cue([], 0)

    n_emit = min(len(cue_list), NUM_CUES)
    len_cue_count = 0
    for cue_idx in range(n_emit):
        ci = cue_list[cue_idx]
        base_pat = cue_idx * C
        pats = [pat_remap[base_pat + vi] for vi in range(C)]
        clen = chunk_lens[ci] if ci < len(chunk_lens) else PATTERN_ROWS
        if cue_idx == n_emit - 1:
            # Final cue: play its own length then HALT. "Halt at x" preserves the
            # partial length (a short terminal pattern halts at `clen` instead of
            # running the full 64-row padding); a full-length cue emits a plain HALT.
            instr = cue_instruction_halt_at(clen)
        elif clen < PATTERN_ROWS:
            instr = cue_instruction_len(clen)
            len_cue_count += 1
        else:
            instr = CUE_INST_NOP
        sheet[cue_idx * CUE_SIZE:(cue_idx + 1) * CUE_SIZE] = encode_cue(pats, instr)

    if n_emit == 0:
        set_cue_instruction(sheet, 0, CUE_INST_HALT)
    if len_cue_count:
        vprint(f"  [{song_label}] emitted {len_cue_count} LEN cue instruction(s) "
               f"for partial-length patterns")

    cue_bytes, num_cues = finalize_cue_sheet(sheet)
    # Number the patterns lane by lane, as Microtone's Renumber does (item 253).
    pat_bin, cue_bytes, num_taud_pats, num_cues, _ = renumber_patterns_lane_major(pat_bin, cue_bytes)
    pat_comp = compress_blob(bytes(pat_bin), f"[{song_label}] pattern bin")
    cue_comp = compress_blob(cue_bytes,      f"[{song_label}] cue sheet")

    # Speed/tempo are file-wide for XM; pass them through the kwargs so the
    # outer function fills in shared header fields uniformly.
    speed = h.default_speed if h.default_speed > 0 else 6
    tempo = h.default_bpm  if h.default_bpm  > 0 else 125
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF

    entry_kwargs = dict(
        num_voices=C,
        num_patterns=num_taud_pats,
        bpm_stored=bpm_stored,
        tick_rate=speed,
        pat_bin_comp_size=len(pat_comp),
        cue_sheet_comp_size=len(cue_comp),
        num_cues=num_cues,
    )
    return pat_comp, cue_comp, entry_kwargs


def assemble_taud(h: XMHeader, patterns: list, instruments: list,
                  with_project_data: bool = True) -> bytes:
    # XM envelope frames advance once per row tick. Tick rate is derived
    # from BPM the same way ProTracker derives it: ticks_per_sec = BPM × 2/5
    # (as it2taud's ticks_per_sec).
    tempo_for_envs = max(25, min(280, h.default_bpm if h.default_bpm > 0 else 125))
    ticks_per_sec  = max(1.0, tempo_for_envs * 2.0 / 5.0)

    # ── Samples ─────────────────────────────────────────────────────────────
    # An instrument's record, in the slot of its own number, plays its C-4
    # key's sample; the others its keys reach go past slot 255, where they get
    # a place in the pool and no record (xm_patches).
    proxies, rest, unreached = [None] * 256, None, 0
    for ii, inst in enumerate(instruments[:255], start=1):
        by_key = [s for s in (key_sample(inst, key) for key in range(1, 97)) if s is not None]
        if not by_key:
            continue
        base = key_sample(inst, XM_RELNOTE_C4) or by_key[0]
        for si, samp in enumerate(inst.samples):
            if not any(samp is s for s in by_key):
                unreached += bool(samp.sample_data)
                continue
            p = _xm_sample_to_proxy(inst, samp, ticks_per_sec)
            p.at = (ii, si)
            if samp is base:
                proxies[ii] = p
            else:
                proxies.append(p)
        if len(by_key) < 96:
            rest = rest or rest_proxy()
    if rest:
        proxies.append(rest)
    if unreached:
        vprint(f"  {unreached} sample(s) that no key plays left out")

    # ── Sample / instrument bin ─────────────────────────────────────────────
    recorded = {ii for ii, p in enumerate(proxies[:256]) if p is not None}
    vprint(f"  building sample/inst bin… ({len(recorded)} instruments, {len(pooled_xm(proxies))} samples)")
    sampleinst_raw, offsets, by_index = build_sample_inst_bin_xm(proxies)
    places = {p.smp: (p, offsets[i]) for i, p in pooled_xm(proxies)}
    ratios = {p.smp: by_index[i] for i, p in pooled_xm(proxies)}

    # ── Tempo / speed ───────────────────────────────────────────────────────
    speed = h.default_speed if h.default_speed > 0 else 6
    tempo = h.default_bpm  if h.default_bpm  > 0 else 125
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF
    vprint(f"  initial speed={speed}, tempo={tempo} BPM")

    # ── Channels / pattern split (shared) ───────────────────────────────────
    active_channels = _active_channels_xm(h, patterns)
    C = len(active_channels)
    if C == 0:
        sys.exit("error: no active channels found")

    # FastTracker 2 has no channel panning: every channel starts centred
    # (initVoices, cs:1DA9: pan $80) and a note takes its SAMPLE's panning
    # (the instrument's default pan, byte 177) — 8xx and the volume column's
    # Px move it from there. So the lanes stay at the engine's centre and no
    # row-0 pan SET is written: one would REPLACE the seed of a note struck
    # on row 0 and re-centre a note sounding across a pattern boundary.
    # (An Amiga-style L/R/R/L default lived here until 2026-12; FT2 uses that
    # only for the MODs it loads. OpenMPT test suite, item 414.)
    default_pans = [None] * C

    # ── Detect subsongs ──────────────────────────────────────────────────────
    # XM has no terminator marker; `order_count` bounds the live order list.
    # Out-of-range pattern refs (≥ pattern_count) are skipped during playback,
    # so we feed the detector a slice of length `order_count` and treat
    # everything ≥ pattern_count as a skip.
    orders_view = list(h.order_list[:h.order_count])
    skip_set = set(range(h.pattern_count, 256))
    subsongs = detect_subsongs(orders_view, _per_pattern_bxx_xm(patterns),
                               terminators=(),
                               skip_marker=skip_set)
    if not subsongs:
        warn('empty', "  warning: no traversable orders in source; emitting empty song")
        subsongs = [{'entry': 0, 'positions': []}]
    n_songs = len(subsongs)
    if n_songs == 1:
        vprint(f"  detected 1 song ({len(subsongs[0]['positions'])} orders)")
    else:
        vprint(f"  detected {n_songs} subsongs:")
        for i, ss in enumerate(subsongs):
            vprint(f"    song {i}: entry@{ss['entry']}, {len(ss['positions'])} orders")

    # ── Build per-song payloads ──────────────────────────────────────────────
    song_payloads, kinds, struck = [], {}, {}
    for i, ss in enumerate(subsongs):
        label = f"song {i}" if n_songs > 1 else "song"
        song_payloads.append(_build_song_payload_xm(
            h, patterns, instruments, ss['positions'],
            ratios, active_channels, default_pans, recorded,
            song_label=label, kinds=kinds, struck=struck))
    compressed = compress_blob(hold_xm_envelopes(sampleinst_raw, proxies, kinds), "sample+inst bin")
    comp_size  = len(compressed)

    # ── Layout offsets and song table ────────────────────────────────────────
    song_table_off = TAUD_HEADER_SIZE + comp_size
    first_song_off = song_table_off + TAUD_SONG_ENTRY * n_songs

    flags_byte = (0x00 if h.linear_freq else 0x01)
    song_table = bytearray()
    cur_off = first_song_off
    for pat_comp, cue_comp, entry_kwargs in song_payloads:
        # Header BPM/speed go into per-song; flags is shared (XM doesn't switch
        # period mode mid-file).
        entry = encode_song_entry(song_offset=cur_off,
                                  flags_byte=flags_byte,
                                  global_vol=0xFF,
                                  mixing_vol=0x80,
                                  base_note=TUNING_C9,
                                  base_freq=TUNING_FT2,
                                  **entry_kwargs)
        assert len(entry) == TAUD_SONG_ENTRY
        song_table += entry
        cur_off += len(pat_comp) + len(cue_comp)

    # Project Data (optional): the instruments' names by their numbers, the
    # samples' in the pool's order, 0-based, and the keyboards.
    proj_data = b''
    proj_off  = 0
    if with_project_data:
        inst_names = [''] + [(inst.name if inst is not None else '')
                             for inst in instruments[:255]]
        ixmp_patches = {}
        for ii in sorted(recorded):
            pins = {word: smp for (number, word), smp in struck.items()
                    if number == ii and smp is not sample_at(instruments[ii - 1], word)}
            patches = xm_patches(instruments[ii - 1], pins, proxies[ii], places)
            if patches:
                ixmp_patches[ii] = patches
        if ixmp_patches:
            vprint(f"  ixmp: {sum(len(p) for p in ixmp_patches.values())} "
                   f"patches across {len(ixmp_patches)} instruments")
        proj_data = build_project_data(
            project_name=h.title,
            instrument_names=inst_names,
            sample_names=[p.name for _, p in pooled_xm(proxies)],
            ixmp_patches=ixmp_patches or None,
        )
        if proj_data:
            proj_off = cur_off
            vprint(f"  project data: {len(proj_data)} bytes @ offset {proj_off}")

    sig = (SIGNATURE + b' ' * 14)[:14]
    header = (
        TAUD_MAGIC +
        bytes([TAUD_VERSION, n_songs & 0xFF]) +
        struct.pack('<I', comp_size) +
        struct.pack('<I', proj_off) +
        sig
    )
    assert len(header) == TAUD_HEADER_SIZE

    out = bytearray()
    out += header
    out += compressed
    out += song_table
    for pat_comp, cue_comp, _ in song_payloads:
        out += pat_comp
        out += cue_comp
    out += proj_data
    return bytes(out)


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input',  help='Input .xm file')
    ap.add_argument('output', help='Output .taud file')
    ap.add_argument('-v', '--verbose', action='store_true')
    ap.add_argument('--warnings', action='store_true',
                    help='End with a line of JSON saying what of the song was lost')
    ap.add_argument('--no-project-data', action='store_true',
                    help='Omit the optional Project Data section '
                         '(song / instrument / sample names)')
    args = ap.parse_args()
    set_verbose(args.verbose)

    with open(args.input, 'rb') as f:
        data = f.read()

    vprint(f"parsing '{args.input}' ({len(data)} bytes)…")
    h = parse_xm_header(data)
    vprint(f"  title:    '{h.title}'")
    vprint(f"  tracker:  '{h.tracker}'  version=0x{h.version:04X}")
    vprint(f"  channels={h.channels} patterns={h.pattern_count} "
           f"insts={h.instrument_count} orders={h.order_count}")
    vprint(f"  freq table: {'linear' if h.linear_freq else 'Amiga'}")

    patterns_off = 60 + h.header_size
    patterns, after_patterns = parse_patterns(data, h, patterns_off)
    for grid, rows in patterns:
        resolve_row_jumps(grid, rows, 0xB, 0xD, break_resets=True)
    instruments, _after = parse_instruments(data, h, after_patterns)

    taud = assemble_taud(h, patterns, instruments,
                         with_project_data=not args.no_project_data)

    with open(args.output, 'wb') as f:
        f.write(taud)

    print(f"wrote {len(taud)} bytes to '{args.output}'")
    if args.verbose:
        print(f"  magic ok: {taud[:8].hex()}", file=sys.stderr)
        sig_off = TAUD_HEADER_SIZE - 14
        print(f"  signature: {taud[sig_off:sig_off + 14]}", file=sys.stderr)
    if args.warnings:
        print_warnings()


if __name__ == '__main__':
    main()
