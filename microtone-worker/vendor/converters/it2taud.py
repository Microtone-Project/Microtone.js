#!/usr/bin/env python3
"""it2taud.py — Convert ImpulseTracker (.it) to TSVM Taud (.taud)

Usage:
    python3 it2taud.py input.it output.taud [-v] [--no-decompress]

Limits:
    - Up to 20 IT channels (excess dropped; hard error if chunk count
      × channel count > 4095).
    - IT patterns with >64 rows are split into ⌈rows/64⌉ consecutive
      Taud patterns; B/C effects are remapped to new cue indices. A song
      whose jumps, breaks and pattern loops Taud would follow otherwise
      (one loop across that seam, say) is laid out in the order it is
      played (follow_it_flow).
    - IT2.14/IT2.15 compressed samples are decoded unless --no-decompress.
    - IT instrument volume/pan/pitch-or-filter envelopes (up to 25 nodes,
      sustain & env loops) are converted directly to the new Taud 192-byte
      instrument format, NNA included. Each IT instrument resolves to
      its C-5 canonical sample; a sample-mode file (no "use instruments"
      flag) gets one instrument per sample, with NNA = cut.
    - Pitch and filter envelopes are emitted natively (engine-evaluated);
      auto-vibrato, fadeout, PPS/PPC, default pan, volume/pan swing, and
      initial filter cutoff/resonance are forwarded to the engine via
      the new instrument fields.
    - OpenMPT's OPL samples (an IMPS header with cvt 0x40, its "sample" the
      twelve register bytes of an S3M AdLib instrument — ITTools.cpp) become
      Taud OPL instruments (Metainstrument type 8), keeping the IT instrument's
      envelopes, NNA, fadeout and the rest around the chip.  See "OPL samples"
      below.

Effect support:
    A-Z dispatch per TAUD_NOTE_EFFECTS.md. IT-specific: Cxx is binary
    (not BCD like ST3). V scales by ×2 (IT 0-128 → Taud 0-255). X is
    the full 8-bit IT pan, and P the panning column's slide, four of its
    steps for each of IT's (resolve_it_panning). R's depth is 8 × y, IT's
    ±2y volume steps of 64. Y panbrello nibble-repeats. Z (MIDI macro)
    dropped. S6x fine-pattern-delay forwarded directly to Taud S$6x. SAx
    high-offset dropped. S7x NNA /
    past-note / envelope toggles forwarded directly (IT sub-codes match
    Taud one-to-one). Vol-column pitch-slide / tone-porta / vibrato sub-
    commands forwarded to main effect slot when empty; dropped otherwise.
    Per-effect private memory cohorts resolved eagerly (D/K/L share;
    E/F and G too, but under Compatible Gxx, flag bit 5).

    A note tied by tone portamento (G / L, main or vol column) that names
    the instrument the channel already holds is emitted WITHOUT the
    instrument byte — see drop_porta_retriggers for the IT bug that makes
    this the faithful conversion rather than a liberty.

OPL samples, as OpenMPT plays them (soundlib/OPL.cpp, Sndmix.cpp, Load_it.cpp;
openmpt123 the oracle, 2026-10-14):
    - Everything OpenMPT multiplies into a voice's volume reaches the chip as
      total level on the carrier (`taud_common.tracker_opl_gain`), so it is
      no linear gain.  The converter puts that curve where it can: on a volume
      SET, on the default volume, on the instrument and sample global volumes
      and on the volume envelope's nodes.  Slides, fadeout and the song's own
      volumes stay linear, which is where the conversion is approximate.
    - OpenMPT uses an instrument's filter cutoff as the modulator's level
      ("cutoff doubles as modulator intensity for FM instruments"): a set,
      enabled cutoff below 63 is folded into the modulator's total level on
      the same curve, and the voice's own filter is left open.
    - An OPL instrument has no keyboard map of samples: an instrument whose
      sample is OPL plays it on every note.
    - Loudness against the samples is OpenMPT's own (its `VSTV` song setting,
      48 unless the file says otherwise): `OPL_LEVEL_OCTET`.
"""

import argparse
import collections
import copy
import math
import struct
import sys

from taud_common import (
    copy_cells,
    TUNING_C9, TUNING_IT, fit_rate,
    resolve_row_jumps, half_up,
    dnv_from_volume64,
    set_verbose, vprint, warn, print_warnings,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    SAMPLEBIN_SIZE, INSTBIN_SIZE, SAMPLEINST_SIZE, SAMPLE_LEN_LIMIT, SAMPLE_POOL_MAX, pool_size_for,
    image_pool_size, is_image_size,
    PATTERN_ROWS, PATTERN_BYTES, CELL_BYTES, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    MAX_VOICES, CUE_SIZE_64, NUM_CUES_64, XHDR_FLAG,
    NOTE_NOP, NOTE_KEYOFF, NOTE_CUT, NOTE_NOTEFADE, TAUD_C4,
    TOP_NONE, TOP_A, TOP_B, TOP_C, TOP_D, TOP_E, TOP_F, TOP_G, TOP_H, TOP_I,
    TOP_J, TOP_K, TOP_L, TOP_M, TOP_N, TOP_O, TOP_Q, TOP_R, TOP_S, TOP_T, TOP_U, TOP_V, TOP_W, TOP_Y, TOP_FILTER_CUTOFF, TOP_FILTER_RESONANCE,
    SEL_SET, SEL_UP, SEL_DOWN, SEL_FINE,
    COL_EMPTY, INST_VOLENV8, INST_FADE_WAITS, vcol_set, vcol_fine64, vol_from64, vol_from_unit, vol_step64,
    pcol_set, pcol_fine, pan_from64, note_pitch, put_cell, blank_pattern,
    LFO_SINE, LFO_RAMP_DOWN, LFO_RANDOM, LFO_RAMP_UP, LFO_SQUARE_UP, LFO_SQUARE_DOWN, LFO_HALF,
    lfo_s_arg, inst_flag_vib_wave,
    EFF_A, EFF_B, EFF_C, EFF_D, EFF_E, EFF_F, EFF_G, EFF_H, EFF_I, EFF_J,
    EFF_K, EFF_L, EFF_M, EFF_N, EFF_O, EFF_P, EFF_Q, EFF_R, EFF_S, EFF_T,
    EFF_U, EFF_V, EFF_W, EFF_X, EFF_Y, EFF_Z,
    J_SEMI_TABLE,
    d_arg_to_col, resample_linear, rescale_offset_effects_per_slot,
    loop_resample_ratio, scale_loop, guard_loop,
    encode_cue, deduplicate_patterns, stop_short_glides,
    flow_impulsetracker, follow_flow, write_jump, set_aside, put_back,
    finalize_cue_sheet, set_cue_instruction,
    normalise_sample, normalise_sample_channels,
    encode_song_entry, envelope_offsets, compress_blob,
    CUE_INST_NOP, CUE_INST_HALT, cue_instruction_len,
    cue_instruction_halt_at,
    build_project_data, detect_subsongs, order_edges,
    IXMP_PAN_NO_OVERRIDE, IXMP_CHAN_DISCRETE,
    ILUP_RECORD, LOOP_FORWARD, LOOP_PINGPONG, LOOP_PHASE_HELD, LOOP_PHASE_RELEASED,
    loops_guard, ilup_entries_for_patches,
    OPL_KIND_2OP, opl_block, make_opl_record, tracker_opl_gain,
    renumber_patterns_lane_major, lfo_speed_byte, arpeggio_slots, it_panbrello_arg, place_global_slides, wide_depth, depth_byte,
    TaudLane, TOP_Z, PLUMB_TAKE_SAMPLE, PLUMB_ENVELOPES, GlidePass, fit_glides, period_slides, looped_rows, loops_gone_round, amiga_period, amiga_pitch, period_depth,
)


# ── IT constants ─────────────────────────────────────────────────────────────

IT_MAGIC      = b'IMPM'
IT_SMP_MAGIC  = b'IMPS'
#: IMPS `cvt` 0x40: OpenMPT's OPL instrument in place of a sample (ITTools.h
#: `cvtOPLInstrument`, "FM instrument in MPTM").
IT_CVT_OPL = 0x40
IT_INST_MAGIC = b'IMPI'

IT_NOTE_OFF   = 255
IT_NOTE_CUT   = 254
IT_NOTE_FADE  = 246   # → Taud Note Fade (0x0003): fade by instrument fadeout, sustain kept

IT_ORD_END    = 255
IT_ORD_SKIP   = 254

IT_FLAG_STEREO        = 0x01
IT_FLAG_USE_INST      = 0x04
IT_FLAG_LINEAR        = 0x08
IT_FLAG_OLD_EFFECTS   = 0x10
IT_FLAG_COMPAT_GXX    = 0x20   # "Compatible Gxx": G has a memory of its own

IT_SPECIAL_MESSAGE    = 0x01   # Special word bit 0: a song message is attached
EFF_ZCUT = 0x101   # a Zxx resolved to a filter cutoff (resolve_it_macros)
EFF_ZRES = 0x102   # … to a resonance
EFF_TAUD_S = 0x103  # a Taud S argument written as it is
EFF_TAUD_Z = 0x104  # …and a Taud Z's
EFF_TAUD_E = 0x105  # …an E's and an F's (play_linear_slides)
EFF_TAUD_F = 0x106

# Sample flags (Flg byte at IMPS+0x12)
IT_SMP_ASSOC      = 0x01
IT_SMP_16BIT      = 0x02
IT_SMP_STEREO     = 0x04
IT_SMP_COMPRESSED = 0x08
IT_SMP_LOOP       = 0x10
IT_SMP_SUS_LOOP   = 0x20
IT_SMP_PINGPONG   = 0x40
IT_SMP_PINGPONG_SUS = 0x80

# Vol-column byte ranges (inclusive lower, inclusive upper)
VC_VOL_LO,    VC_VOL_HI    =   0,  64
VC_FVUP_LO,   VC_FVUP_HI   =  65,  74   # fine vol up  A (value = vc-64, 1..10)
VC_FVDN_LO,   VC_FVDN_HI   =  75,  84   # fine vol down B (value = vc-74, 1..10)
VC_VUP_LO,    VC_VUP_HI    =  85,  94   # vol slide up  C (value = vc-84, 1..10)
VC_VDN_LO,    VC_VDN_HI    =  95, 104   # vol slide dn  D (value = vc-94, 1..10)
VC_PDN_LO,    VC_PDN_HI    = 105, 114   # pitch dn      E (value = vc-104, 1..10)
VC_PUP_LO,    VC_PUP_HI    = 115, 124   # pitch up      F (value = vc-114, 1..10)
VC_PAN_LO,    VC_PAN_HI    = 128, 192   # set pan 0..64 (value = vc-128)
VC_TPORTA_LO, VC_TPORTA_HI = 193, 202   # tone porta    G
VC_VIB_LO,    VC_VIB_HI    = 203, 212   # vibrato       H (depth 1..10)

VC_TPORTA_TABLE = (0, 1, 4, 8, 16, 32, 64, 96, 128, 255)

# IT effects that recall last non-zero arg (per-effect-private, with cohort exceptions).
# V (Set Global Volume) recalls in IT compat mode — the first V $00 resolves to the
# header's global_vol, not literal 0. Without this, songs starting with V $00 silence.
IT_MEM_EFFECTS = frozenset({
    EFF_D, EFF_E, EFF_F, EFF_G, EFF_I, EFF_J,
    EFF_K, EFF_L, EFF_N, EFF_O, EFF_P, EFF_Q, EFF_R,
    EFF_S, EFF_T, EFF_Y,
    # EFF_V excluded: V00 means literal 0 in IT, not recall.
    # EFF_H, EFF_U, EFF_W excluded: resolve_it_vibrato and resolve_it_global_slides
    # follow theirs.
})


# ── Taud constants (it-specific) ──────────────────────────────────────────────

SIGNATURE        = b'it2taud/TSVM  '   # 14 bytes


# ── IT header parser ──────────────────────────────────────────────────────────

class ITHeader:
    __slots__ = ('title', 'ord_count', 'ins_count', 'smp_count', 'pat_count',
                 'cwt', 'cmwt', 'slide_tables', 'flags', 'special',
                 'msg_length', 'msg_offset', 'message',
                 'global_vol', 'mix_vol', 'initial_speed', 'initial_tempo',
                 'pan_sep', 'linear_slides', 'use_instruments',
                 'compat_gxx', 'old_effects',
                 'chnl_pan', 'chnl_vol',
                 'order_list', 'ins_ptrs', 'smp_ptrs', 'pat_ptrs', 'midi')

def parse_it_header(data: bytes) -> ITHeader:
    if len(data) < 0xC0:
        sys.exit("error: file too short to be IT")
    if data[0:4] != IT_MAGIC:
        sys.exit("error: not an IT file (bad magic)")

    h = ITHeader()
    h.title         = data[0x04:0x1E].rstrip(b'\x00').decode('latin-1', errors='replace')
    h.ord_count     = struct.unpack_from('<H', data, 0x20)[0]
    h.ins_count     = struct.unpack_from('<H', data, 0x22)[0]
    h.smp_count     = struct.unpack_from('<H', data, 0x24)[0]
    h.pat_count     = struct.unpack_from('<H', data, 0x26)[0]
    h.cwt           = struct.unpack_from('<H', data, 0x28)[0]
    h.cmwt          = struct.unpack_from('<H', data, 0x2A)[0]
    h.flags         = struct.unpack_from('<H', data, 0x2C)[0]
    h.special       = struct.unpack_from('<H', data, 0x2E)[0]
    h.global_vol    = data[0x30]
    h.mix_vol       = data[0x31]
    h.initial_speed = data[0x32]
    h.initial_tempo = data[0x33]
    h.pan_sep       = data[0x34]
    h.msg_length    = struct.unpack_from('<H', data, 0x36)[0]
    h.msg_offset    = struct.unpack_from('<I', data, 0x38)[0]
    # Impulse Tracker up to 2.14p3 slides by its tables (it_slide_tick). It has
    # kept a song's editing time in the reserved word since 2.07; what only
    # stamps itself with its number leaves that empty, or signs it.
    h.slide_tables     = 0x100 <= h.cwt < 0x217 and data[0x3C:0x40] != b'CHBI' and (
        h.cwt < 0x207 or any(data[0x3C:0x40]))
    h.linear_slides    = bool(h.flags & IT_FLAG_LINEAR)
    h.use_instruments  = bool(h.flags & IT_FLAG_USE_INST)
    h.compat_gxx         = bool(h.flags & IT_FLAG_COMPAT_GXX)
    h.old_effects      = bool(h.flags & IT_FLAG_OLD_EFFECTS)

    h.chnl_pan = list(data[0x40:0x80])
    h.chnl_vol = list(data[0x80:0xC0])

    off = 0xC0
    h.order_list = list(data[off:off + h.ord_count])
    off += h.ord_count

    h.ins_ptrs = [struct.unpack_from('<I', data, off + i*4)[0]
                  for i in range(h.ins_count)]
    off += h.ins_count * 4

    h.smp_ptrs = [struct.unpack_from('<I', data, off + i*4)[0]
                  for i in range(h.smp_count)]
    off += h.smp_count * 4

    h.pat_ptrs = [struct.unpack_from('<I', data, off + i*4)[0]
                  for i in range(h.pat_count)]
    off += h.pat_count * 4
    h.midi = read_it_midi_config(data, h, off)
    # The song message is read HERE because this is the last place that holds the
    # whole file; assemble_taud only ever sees the parsed header.
    h.message = read_it_message(data, h)
    return h


# ── MIDI macros (Zxx / SFx) ───────────────────────────────────────────────────
#
# Impulse Tracker drives its resonant filter through MIDI macros: Z00-Z7F send
# the channel's parametric macro (chosen by SFx), Z80-ZFF one of 128 fixed
# ones, and the internal messages `F0 F0 00 vv` / `F0 F0 01 vv` set the
# channel's cutoff / resonance (Schism player/effects.c csf_midi_send). A song
# may embed its own configuration (special bit 3); otherwise the defaults are
# SF0 = "F0F000z" and Z80-Z8F = "F0F001" + 8·n (Schism schism/midi-core.c).
# The converter evaluates the macros and writes Taud's filter commands
# `5 $xx00` / `6 $xx00` (IT's 0..127 doubled, as the instrument's IFC/IFR
# are). Taud's are INSTRUMENT-wide where IT's are per channel (accepted;
# OPENMPT_TEST_SUITE.md). Only what the converter can know is evaluated:
# hex digits, `z` (the parameter), `c` (the MIDI channel), `h` (the host
# channel), `n` (the last note) and `o` (the last offset); a macro using a
# letter that reads playback state (`u` `v` `x` `y` `m` `a` `b` `p`) is left
# out (item 414).

IT_SPECIAL_HISTORY = 0x02   # special bit 1: edit history embedded
IT_SPECIAL_MIDI    = 0x08   # special bit 3: MIDI configuration embedded
MIDI_MACRO_LEN     = 32


def default_it_midi_config() -> dict:
    return {'sfx': ['F0F000z'] + [''] * 15,
            'zxx': [f'F0F001{i * 8:02X}' if i < 16 else '' for i in range(128)]}


def read_it_midi_config(data: bytes, h, off: int) -> dict:
    """The song's MIDI configuration (Schism fmt/it.c it_read_midi_config):
    after the parapointers and the edit history, 4896 bytes — nine global
    macros, then SF0-SFF, then Z80-ZFF, 32 bytes each."""
    if not (h.special & IT_SPECIAL_MIDI):
        return default_it_midi_config()
    if h.cmwt < 0x0214 and h.cwt < 0x0214:
        return {'sfx': [''] * 16, 'zxx': [''] * 128}   # Schism: too old, ignored
    para = [p for p in list(h.ins_ptrs) + list(h.smp_ptrs) + list(h.pat_ptrs) if p]
    para_min = min(para) if para else len(data)
    if h.special & IT_SPECIAL_HISTORY and off + 2 <= len(data):
        hist = struct.unpack_from('<H', data, off)[0]
        off += 2
        if para_min >= off + 8 * hist:   # history overlapping the data is junk
            off += 8 * hist
    if off + 4896 > len(data):
        return default_it_midi_config()
    def text(i):
        raw = data[off + i * MIDI_MACRO_LEN: off + (i + 1) * MIDI_MACRO_LEN]
        return raw.split(b'\x00', 1)[0].decode('latin-1')
    return {'sfx': [text(9 + i) for i in range(16)],
            'zxx': [text(25 + i) for i in range(128)]}


MACRO_STATIC = set('0123456789ABCDEFczhno')


def eval_it_macro(macro: str, param: int, host: int, note: int, offset: int):
    """Translate a macro string to bytes (Schism csf_process_midi_macro), or
    None when it reads playback state the converter does not know."""
    out = []
    nib = None
    for ch in macro:
        if ch == ' ':
            continue
        if ch not in MACRO_STATIC:
            if ch.isalpha():
                return None
            continue
        if ch in '0123456789ABCDEF' or ch == 'c':
            v = 15 if ch == 'c' else int(ch, 16)   # no MIDI channel: 15, as Schism
            if nib is None:
                nib = v
            else:
                out.append((nib << 4) | v)
                nib = None
            continue
        if nib is not None:
            out.append(nib)
            nib = None
        out.append({'z': param, 'h': host & 0x7F, 'n': note & 0xFF,
                    'o': offset & 0xFF}[ch] & 0xFF)
    if nib is not None:
        out.append(nib)
    return out


def it_filter_messages(buf: list) -> list:
    """The filter writes in a macro's bytes, in order: [('cut'|'res'|'reset', v)]."""
    res = []
    i = 0
    while i < len(buf):
        b = buf[i]
        if b == 0xF0 and i + 3 < len(buf) + 0 and len(buf) - i >= 4 and buf[i + 1] == 0xF0:
            kind, v = buf[i + 2], buf[i + 3]
            if v < 0x80 and kind in (0, 1):
                res.append(('cut' if kind == 0 else 'res', v))
            i += 4
        elif b in (0xFA, 0xFC, 0xFF):
            res.append(('reset', 0))
            i += 1
        else:
            i += 1
    return res


def read_it_message(data: bytes, h: ITHeader) -> str:
    """The IT song message, as Taud PMsg text (item 115.2).

    ITTECH: Special bit 0 says a message is attached; MsgLgth/MsgOffset (header
    0x36 / 0x38) locate it. IT separates lines with a bare CR and pads the block
    out with NULs (and, in the wild, with trailing blanks the editor's fixed
    74x-line grid leaves behind) — TAUD_FILE_FORMAT §9.2 wants LF and no
    padding, so translate and trim. Returns '' when there is no message.
    """
    if not (h.special & IT_SPECIAL_MESSAGE) or h.msg_length == 0:
        return ''
    start, end = h.msg_offset, h.msg_offset + h.msg_length
    if start <= 0 or start >= len(data):
        return ''
    raw = data[start:min(end, len(data))]
    nul = raw.find(b'\x00')
    if nul >= 0:
        raw = raw[:nul]
    text = raw.decode('latin-1', errors='replace').replace('\r\n', '\n').replace('\r', '\n')
    # Drop the trailing space padding on each line, then the trailing blank lines.
    return '\n'.join(line.rstrip() for line in text.split('\n')).rstrip('\n')


# ── IT2.14 / IT2.15 sample decompressor ──────────────────────────────────────

def _wrap8(v: int) -> int:
    """Wrap to signed int8 range (C int8 overflow behaviour)."""
    v &= 0xFF
    return v if v < 128 else v - 256

def _wrap16(v: int) -> int:
    """Wrap to signed int16 range."""
    v &= 0xFFFF
    return v if v < 32768 else v - 65536

def _sign_extend(val: int, bits: int) -> int:
    sign_bit = 1 << (bits - 1)
    return (val & (sign_bit - 1)) - (val & sign_bit)

def _it214_decompress_block(payload: bytes, num_samples: int,
                             is_16bit: bool, is_it215: bool) -> list:
    """Decode one compressed block payload. Returns list of signed int output samples.

    Algorithm from libxmp / schism source:
      8-bit:  init_width=9,  short escape reads 3 bits, mid border=(1<<w)-8
      16-bit: init_width=17, short escape reads 4 bits, mid border=(1<<w)-16
    """
    bit_buf  = 0
    bit_cnt  = 0
    byte_pos = 0

    def read_bits(n):
        nonlocal bit_buf, bit_cnt, byte_pos
        while bit_cnt < n:
            b = payload[byte_pos] if byte_pos < len(payload) else 0
            bit_buf |= b << bit_cnt
            byte_pos += 1
            bit_cnt  += 8
        val      = bit_buf & ((1 << n) - 1)
        bit_buf >>= n
        bit_cnt  -= n
        return val

    if is_16bit:
        init_width   = 17
        range_count  = 16    # escape range size in mid form
        border_sub   = 8     # = range_count / 2; centres escape range on signed midpoint
        escape_bits  = 4     # bits to read in short-form escape
    else:
        init_width   = 9
        range_count  = 8
        border_sub   = 4
        escape_bits  = 3

    width = init_width
    d1 = d2 = 0
    out = []
    n = 0

    mask = (1 << (init_width - 1)) - 1   # 0xFF (8-bit) or 0xFFFF (16-bit)

    while n < num_samples:
        v = read_bits(width)

        is_data = False
        if width < 7:
            # Mode A (short): single escape code at v == 1<<(width-1).
            if v == (1 << (width - 1)):
                new_w = read_bits(escape_bits) + 1
                width = new_w if new_w < width else new_w + 1   # skip-self
                continue
            # Else: data, sign-extend from `width` bits.
            delta = _sign_extend(v, width)
            is_data = True
        elif width < init_width:
            # Mode B (mid): `range_count` escape codes occupy values (border, border+range_count].
            # The encoder simply does NOT emit data values that would collide with this slot —
            # it widens first. So values *above* the escape range are sign-extended verbatim,
            # not collapsed. Reference: schismtracker fmt/compression.c:103-127 and
            # MilkyTracker XModule.cpp:629-640.
            # border = (mask >> (init_width-width)) - border_sub, where border_sub
            # = range_count / 2.
            # 8-bit:  width=7 → border=63-4=59, width=8 → border=127-4=123
            # 16-bit: width=7..16 with border_sub=8.
            border = (mask >> (init_width - width)) - border_sub
            if border < v <= border + range_count:
                new_w = v - border
                width = new_w if new_w < width else new_w + 1   # skip-self
                continue
            delta = _sign_extend(v, width)
            is_data = True
        else:
            # Mode C (full): top bit (bit init_width-1) signals width change.
            top_bit = 1 << (init_width - 1)
            if v & top_bit:
                width = (v & (top_bit - 1)) + 1
                continue
            # Else: data is (init_width-1) bits wide, sign-extend from there.
            delta = _sign_extend(v, init_width - 1)
            is_data = True

        if is_data:
            if is_16bit:
                d1 = _wrap16(d1 + delta)
                if is_it215:
                    d2 = _wrap16(d2 + d1)
                    out.append(d2)
                else:
                    out.append(d1)
            else:
                d1 = _wrap8(d1 + delta)
                if is_it215:
                    d2 = _wrap8(d2 + d1)
                    out.append(d2)
                else:
                    out.append(d1)
            n += 1

    return out

def _it214_decompress_channel(blob: bytes, pos: int, num_samples: int,
                              is_16bit: bool, is_it215: bool) -> tuple:
    """Decode one channel of IT2.14/IT2.15 compressed data. Returns
    (raw PCM bytes, next position after consumed blocks)."""
    block_size = 0x4000 if is_16bit else 0x8000
    out_samples = []

    while len(out_samples) < num_samples:
        if pos + 2 > len(blob):
            break
        block_len = struct.unpack_from('<H', blob, pos)[0]
        pos += 2
        payload   = blob[pos:pos + block_len]
        pos      += block_len

        remaining = num_samples - len(out_samples)
        chunk_n   = min(remaining, block_size)
        chunk = _it214_decompress_block(payload, chunk_n, is_16bit, is_it215)
        out_samples.extend(chunk)

    if is_16bit:
        result = bytearray(len(out_samples) * 2)
        for i, s in enumerate(out_samples):
            struct.pack_into('<h', result, i * 2, max(-32768, min(32767, s)))
        return bytes(result), pos
    else:
        return bytes(s & 0xFF for s in out_samples), pos


def it214_decompress(blob: bytes, smp_offset: int, num_samples: int,
                     is_16bit: bool, is_it215: bool,
                     is_stereo: bool = False) -> bytes:
    """Decode IT2.14/IT2.15 compressed sample data. Returns raw PCM bytes
    (signed). For stereo samples, returns the left channel block followed
    by the right channel block (matching IT's on-disk SF_SS layout)."""
    left, pos = _it214_decompress_channel(blob, smp_offset, num_samples,
                                           is_16bit, is_it215)
    if not is_stereo:
        return left
    right, _ = _it214_decompress_channel(blob, pos, num_samples,
                                          is_16bit, is_it215)
    return left + right


# ── IT sample parser ──────────────────────────────────────────────────────────

class ITSample:
    __slots__ = ('name', 'filename', 'gv', 'vol', 'flags', 'cvt', 'dfp',
                 'c5_speed', 'c5_own', 'length', 'loop_beg', 'loop_end',
                 'sus_beg', 'sus_end', 'smp_point',
                 'has_loop', 'is_16bit', 'is_stereo', 'is_compressed',
                 'is_signed', 'sample_data', 'sample_data_r',
                 'av_speed', 'av_depth', 'av_sweep', 'av_wave', 'opl')

def silence_sample() -> 'ITSample':
    """One frame of silence (unsigned 8-bit, as the pool holds it), for the
    REST patch a key that maps to a missing or empty sample plays."""
    s = ITSample()
    s.name, s.filename = '(rest)', ''
    s.gv = s.vol = 64
    s.flags = 0x01
    s.cvt = 0x01
    s.dfp = 0
    s.c5_speed = s.c5_own = 8363
    s.length = 1
    s.loop_beg = s.loop_end = s.sus_beg = s.sus_end = 0
    s.smp_point = 0
    s.has_loop = s.is_16bit = s.is_stereo = s.is_compressed = False
    s.is_signed = True
    s.sample_data = bytes([0x80])
    s.sample_data_r = b''
    s.av_speed = s.av_depth = s.av_sweep = s.av_wave = 0
    s.opl = None
    return s


def key_plays_nothing(smp: int, samples: list) -> bool:
    """An instrument key naming a sample that is not there or holds no data:
    Impulse Tracker plays nothing for it (emptyslot.it, NoMap.it). Sample 0
    is not this — a cell naming it is skipped whole (resolve_instrument_cells)."""
    if smp == 0:
        return False
    if not (1 <= smp <= len(samples)) or samples[smp - 1] is None:
        return True
    s = samples[smp - 1]
    return not s.sample_data and not getattr(s, 'opl', None)


def parse_samples(data: bytes, h: ITHeader, decompress: bool,
                  keep_stereo: bool = True) -> list:
    """`keep_stereo` (the default) keeps an IT stereo sample's two channels
    apart in `sample_data` / `sample_data_r`; the Taud side pools them as two
    spans joined by an Ixmp 's' patch. With it off they are downmixed to mono
    the way every pre-2026-07 conversion did."""
    samples = []
    # IT2.15 compression is signaled PER-SAMPLE via cvt bit 2 (0x04), not globally
    # via the file's cwt. Reference: OpenMPT ITTools.cpp, libxmp it_load.c.
    for i, ptr in enumerate(h.smp_ptrs):
        if ptr == 0 or ptr + 0x50 > len(data):
            warn('silent', f"  warning: sample {i+1} pointer {ptr:#x} out of range, skipping", f'#{i + 1}')
            samples.append(None)
            continue
        if data[ptr:ptr+4] != IT_SMP_MAGIC:
            warn('silent', f"  warning: sample {i+1} at {ptr:#x} has bad magic, skipping", f'#{i + 1}')
            samples.append(None)
            continue

        s = ITSample()
        s.filename    = data[ptr+0x04:ptr+0x10].rstrip(b'\x00').decode('latin-1', errors='replace')
        s.gv          = data[ptr+0x11]
        s.flags       = data[ptr+0x12]
        s.vol         = data[ptr+0x13]
        s.name        = data[ptr+0x14:ptr+0x2E].rstrip(b'\x00').decode('latin-1', errors='replace')
        s.cvt         = data[ptr+0x2E]
        s.dfp         = data[ptr+0x2F]
        s.length      = struct.unpack_from('<I', data, ptr+0x30)[0]
        s.loop_beg    = struct.unpack_from('<I', data, ptr+0x34)[0]
        s.loop_end    = struct.unpack_from('<I', data, ptr+0x38)[0]
        s.c5_speed    = struct.unpack_from('<I', data, ptr+0x3C)[0] or 8363
        s.c5_own      = s.c5_speed      # whatever a resample makes of the other
        s.sus_beg     = struct.unpack_from('<I', data, ptr+0x40)[0]
        s.sus_end     = struct.unpack_from('<I', data, ptr+0x44)[0]
        s.smp_point   = struct.unpack_from('<I', data, ptr+0x48)[0]
        # Auto-vibrato (per-sample): IMPS+0x4C..0x4F.
        s.av_speed   = data[ptr + 0x4C]
        s.av_depth   = data[ptr + 0x4D]
        s.av_sweep   = data[ptr + 0x4E]
        s.av_wave    = data[ptr + 0x4F]

        s.has_loop     = bool(s.flags & IT_SMP_LOOP)
        s.is_16bit     = bool(s.flags & IT_SMP_16BIT)
        s.is_stereo    = bool(s.flags & IT_SMP_STEREO)
        s.is_compressed = bool(s.flags & IT_SMP_COMPRESSED)
        s.is_signed    = bool(s.cvt & 0x01)
        s.sample_data  = b''
        s.sample_data_r = b''
        s.opl = None

        if s.cvt == IT_CVT_OPL:
            # OpenMPT's OPL sample: the patch where the sample data would be,
            # whatever the length field says (Load_it.cpp reads twelve bytes).
            if s.smp_point + 12 <= len(data):
                s.opl = bytes(data[s.smp_point:s.smp_point + 12])
            else:
                warn('silent', f"  warning: OPL sample '{s.name}' patch out of range, silent",
                     s.name.strip() or f'#{i + 1}')
            s.length = 0
            samples.append(s)
            continue

        has_data = bool(s.flags & IT_SMP_ASSOC) and s.length > 0
        if has_data:
            if s.is_compressed:
                if not decompress:
                    warn('silent', f"  warning: '{s.name}' is IT2.14 compressed, --no-decompress → silent",
                         s.name.strip() or f'#{i + 1}')
                else:
                    try:
                        is_it215 = bool(s.cvt & 0x04)
                        raw = it214_decompress(data, s.smp_point, s.length,
                                               s.is_16bit, is_it215, s.is_stereo)
                        chans = normalise_sample_channels(raw, True, s.is_16bit,
                                                          s.is_stereo and keep_stereo, s.name)
                        if not keep_stereo and s.is_stereo:
                            chans = [normalise_sample(raw, True, s.is_16bit, True, s.name)]
                        s.sample_data = chans[0]
                        s.sample_data_r = chans[1] if len(chans) > 1 else b''
                        s.length = len(s.sample_data)
                        s.loop_beg = min(s.loop_beg, s.length)
                        s.loop_end = min(s.loop_end, s.length)
                        s.sus_beg = min(s.sus_beg, s.length)
                        s.sus_end = min(s.sus_end, s.length)
                    except Exception as e:
                        warn('silent', f"  warning: '{s.name}' decompression failed ({e}), silent",
                             s.name.strip() or f'#{i + 1}')
            else:
                byte_len = s.length * (2 if s.is_16bit else 1) * (2 if s.is_stereo else 1)
                if s.smp_point + byte_len > len(data):
                    warn('silent', f"  warning: '{s.name}' sample data out of range, zeroing",
                         s.name.strip() or f'#{i + 1}')
                    s.sample_data = bytes(min(s.length, 256))
                else:
                    raw = data[s.smp_point : s.smp_point + byte_len]
                    if s.is_stereo and not keep_stereo:
                        s.sample_data = normalise_sample(raw, s.is_signed,
                                                          s.is_16bit, True, s.name)
                        s.sample_data_r = b''
                    else:
                        chans = normalise_sample_channels(raw, s.is_signed,
                                                          s.is_16bit, s.is_stereo, s.name)
                        s.sample_data = chans[0]
                        s.sample_data_r = chans[1] if len(chans) > 1 else b''
                    s.length    = len(s.sample_data)
                    s.loop_beg  = min(s.loop_beg, s.length)
                    s.loop_end  = min(s.loop_end,  s.length)
                    s.sus_beg   = min(s.sus_beg,  s.length)
                    s.sus_end   = min(s.sus_end,  s.length)
        unroll_ping_pong(s)
        samples.append(s)
    return samples


def unroll_ping_pong(s) -> None:
    """In place: a short ping-pong loop as the forward loop Impulse Tracker's
    software mixer makes of it, there and back in 2L - 1 frames: it turns at
    the bottom one frame early (MIX.INC MixPingPongLoopBackwards1 compares with
    LOOPSTART + $FFFF / $10000; its Gravis driver does not). Taud's lap is 2L.
    At 16 frames that is 55 cents, from 1024 on under one, and a long one stays
    as it is. (OpenMPT test suite: Bidi-Loops.it, BidiPrecision.it.)"""
    size = s.loop_end - s.loop_beg
    if not (s.has_loop and s.flags & IT_SMP_PINGPONG) or not 2 <= size < 1024:
        return
    if s.flags & IT_SMP_SUS_LOOP and s.sus_end > s.loop_end:
        return
    lap = lambda d: d[:s.loop_end] + d[s.loop_beg + 1:s.loop_end][::-1]
    s.sample_data = lap(s.sample_data)
    if s.sample_data_r:
        s.sample_data_r = lap(s.sample_data_r)
    s.loop_end += size - 1
    s.length = len(s.sample_data)
    s.flags &= ~IT_SMP_PINGPONG


# ── IT instrument parser ──────────────────────────────────────────────────────

class ITInstrument:
    __slots__ = ('name', 'dfp', 'gv', 'canonical_sample', 'canonical_volume',
                 'vol_envelope', 'pan_envelope', 'pf_envelope', 'pf_is_filter',
                 'vol_env_loop', 'pan_env_loop', 'pf_env_loop',
                 'vol_env_sus', 'pan_env_sus', 'pf_env_sus',
                 'ifc', 'ifr', 'fadeout', 'pps', 'ppc', 'rv', 'rp', 'nna',
                 'dct', 'dca', 'keyboard', 'kb_notes', 'vol_env_dies')
    # keyboard: list[int], 120 entries — keyboard[it_note] = sample_1based (0 = none).
    # kb_notes: list[int], 120 entries — the note key it_note PLAYS (the table's
    # note column; = it_note for an ordinary instrument). Carried verbatim from
    # the IT file so the Ixmp emitter can build patches that cover non-canonical
    # samples and transposed keys. terranmon.txt "Ixmp" + Schism iti.c:116.
    # vol_envelope / pan_envelope / pf_envelope: list of 25 (value, minifloat_idx) tuples, or None
    # *_env_sustain: int (16-bit, 0b 0ut sssss pcb eeeee), 0 = no envelope
    # pf_is_filter: bool — pf envelope mode (False = pitch, True = filter)
    # ifc / ifr  : initial filter cutoff / resonance (0..127, 0 if not set)
    # fadeout    : 0..1024 (IT FadeOut field; doubled to 0..2048 when written to Taud's 12-bit field)
    # pps / ppc  : pitch-pan separation (signed -32..+32) and centre note (0..119)
    # rv / rp    : random volume swing (0..100) / random pan swing (0..64)
    # nna        : new note action (IT 0=cut, 1=continue, 2=note off, 3=note fade)

def parse_instruments(data: bytes, h: ITHeader, tempo: int = None) -> list:
    """`tempo` is the BPM the song starts at (song_start_tempo), which times
    the envelopes; the header's tempo when not given."""
    insts = []
    for i, ptr in enumerate(h.ins_ptrs):
        if ptr == 0 or ptr + 0x48 > len(data):
            insts.append(None); continue
        if data[ptr:ptr+4] != IT_INST_MAGIC:
            insts.append(None); continue

        inst = ITInstrument()
        inst.name = data[ptr+0x20:ptr+0x3A].rstrip(b'\x00').decode('latin-1', errors='replace')
        # NNA at IMPI+0x11 (new format). 0=cut, 1=continue, 2=note off, 3=note fade.
        inst.nna  = data[ptr + 0x11] & 0x03
        # DCT (Duplicate Check Type) and DCA (Duplicate Check Action), per Schism iti.c:80-94.
        # DCT: 0=off, 1=note, 2=sample, 3=instrument.
        # DCA: 0=note cut, 1=note off, 2=note fade.
        inst.dct  = data[ptr + 0x12] & 0x03
        inst.dca  = data[ptr + 0x13] & 0x03
        inst.fadeout = struct.unpack_from('<H', data, ptr + 0x14)[0]   # 0..1024
        # PPS is signed -32..+32; PPC is the centre note (IT note number 0..119, C-5=60).
        inst.pps  = struct.unpack_from('b', data, ptr + 0x16)[0]
        inst.ppc  = data[ptr + 0x17]
        inst.gv   = data[ptr+0x18]
        dfp_raw   = data[ptr+0x19]
        # DfP bit 7 SET = "don't use" (ITTECH; Schism iti.c sets ENV_SETPANNING
        # when it is clear) — the opposite of a sample's DfP, whose bit 7 means "use".
        inst.dfp  = None if (dfp_raw & 0x80) else min(dfp_raw, 64)  # None = don't use
        inst.rv   = data[ptr + 0x1A]   # 0..100
        inst.rp   = data[ptr + 0x1B]   # 0..64

        # Keyboard table: 240 bytes at ptr+0x40 (ITTECH; Schism iti.c reads it
        # straight after mbank), 120 pairs of (note, sample_1based). A note
        # outside 0..119 maps the key to itself, as Schism loads it.
        keyboard = []
        kb_notes = []
        for n in range(120):
            at = ptr + 0x40 + n*2
            kb_note = data[at]     if at     < len(data) else n
            kb_smp  = data[at + 1] if at + 1 < len(data) else 0
            kb_notes.append(kb_note if kb_note < 120 else n)
            keyboard.append(kb_smp)  # 0 = no sample
        inst.keyboard = keyboard
        inst.kb_notes = kb_notes

        # Pick C-5 (note 60) sample; fall back to most-frequent non-zero
        c5_smp = keyboard[60] if 60 < len(keyboard) else 0
        if c5_smp == 0:
            from collections import Counter
            freq = Counter(s for s in keyboard if s != 0)
            c5_smp = freq.most_common(1)[0][0] if freq else 0

        inst.canonical_sample = c5_smp   # 1-based sample index, 0 = none
        inst.canonical_volume  = min(inst.gv, 64)

        # Initial filter cutoff/resonance (high bit = enabled, low 7 bits = value).
        # Per Schism iti.c struct it_instrument: name[26] occupies 0x20..0x39,
        # ifc is at 0x3A, ifr at 0x3B. Off-by-one would silently disable filters
        # on every IT instrument because name's last byte is always NUL.
        ifc_raw = data[ptr + 0x3A]
        ifr_raw = data[ptr + 0x3B]
        # Taud uses full 0..255 range (double IT's resolution): IT 0..127 → Taud 0..254,
        # IT "off" (high bit clear) → Taud 255.
        inst.ifc = (ifc_raw & 0x7F) * 2 if (ifc_raw & 0x80) else 255
        inst.ifr = (ifr_raw & 0x7F) * 2 if (ifr_raw & 0x80) else 255
        # (…but 127 with no resonance is no filter: resolve_it_macros.)

        # Parse IT envelopes (new-format only, ≥cmwt 0x200)
        # Vol envelope at ptr+0x130; pan envelope at ptr+0x182; pf envelope at ptr+0x1D4
        # IT advances an envelope one node position per tick, and a tick lasts
        # 2.5/BPM s. Taud's envelopes are in seconds, so they are timed at the
        # BPM the song STARTS at — row 0's T where it has one, as the song's
        # own starting BPM is (find_initial_bpm_speed), not the header's.
        ticks_per_sec = max((tempo or h.initial_tempo) * 2.0 / 5.0, 1.0)
        inst.vol_envelope, inst.vol_env_loop, inst.vol_env_sus = _parse_it_envelope(
            data, ptr + 0x130, kind='vol', ticks_per_sec=ticks_per_sec)
        inst.pan_envelope, inst.pan_env_loop, inst.pan_env_sus = _parse_it_envelope(
            data, ptr + 0x182, kind='pan', ticks_per_sec=ticks_per_sec)
        inst.vol_env_dies = _it_vol_env_dies(data, ptr + 0x130, inst.fadeout)
        # pf envelope: byte 0 bit 7 distinguishes filter (1) from pitch (0).
        pf_flag_byte = data[ptr + 0x1D4] if ptr + 0x1D4 < len(data) else 0
        inst.pf_is_filter = bool(pf_flag_byte & 0x80)
        inst.pf_envelope, inst.pf_env_loop, inst.pf_env_sus = _parse_it_envelope(
            data, ptr + 0x1D4, kind=('filter' if inst.pf_is_filter else 'pitch'),
            ticks_per_sec=ticks_per_sec)
        insts.append(inst)
    return insts


def _it_vol_env_dies(data: bytes, env_ptr: int, fadeout: int):
    """The tick a volume envelope stops its note at, or None: an enabled one with
    no loop and no sustain loop ends the note at its last node where that is 0,
    and starts the fade-out there where it is not, with or without a key-off
    (IT_MUSIC.ASM UpdateVolumeEnvelope1). The channel then has nothing playing."""
    if env_ptr + 82 > len(data):
        return None
    flags = data[env_ptr]
    if not (flags & 0x01) or (flags & 0x06):
        return None
    num = max(1, min(data[env_ptr + 1], 25))
    nptr = env_ptr + 6 + (num - 1) * 3
    if nptr + 2 >= len(data):
        return None
    end = struct.unpack_from('<H', data, nptr + 1)[0]
    if struct.unpack_from('b', data, nptr)[0] == 0:
        return end
    return end + -(-1024 // fadeout) - 1 if fadeout else None


def _parse_it_envelope(data: bytes, env_ptr: int, kind: str,
                       ticks_per_sec: float) -> tuple:
    """Parse one IT envelope block (vol / pan / pitch / filter) into up to 25
    Taud (value, minifloat_idx) points + LOOP word + SUSTAIN word.

    Returns (points_list, loop_word, sustain_word).
    points_list has 25 entries (padded with hold) or None if the envelope is
    disabled. loop_word and sustain_word are zero when the corresponding
    region is not enabled.

    kind:
      'vol'    — IT 0..64    →  Taud 0..255 (8-bit, byte 14 bit 6)
      'pan'    — IT -32..+32 →  Taud 0..255 (0x80 = centre)
      'pitch'  — IT -32..+32 →  Taud 0..255 (0x80 = no change), half a
                 semitone being four of its steps: +32 is one past the top
      'filter' — IT -32..+32 →  Taud 0..255 (0xFF = the whole cutoff)

    Word layout (terranmon.txt:2049+ / 2114+):
      LOOP    word: 0b 00P0_0sss_ssXcb_eeeee  (X = 'p'/'m' for pan/pf, 0 for vol)
      SUSTAIN word: 0b 0000_0sss_ss00b_eeeee
        bits 12..8 = start index, bits 4..0 = end index
        bit  13 = P (envelope present; gates pan/pf evaluation in the engine)
        bit  7 = p (pan: use default pan) / m (pf: pitch=0/filter=1) / 0 (vol)
        bit  6 = c (envelope carry — placed in the LOOP word)
        bit  5 = b (enable that region)
    """
    if env_ptr + 82 > len(data):
        return None, 0, 0
    flags = data[env_ptr]
    if not (flags & 0x01):
        return None, 0, 0       # envelope not enabled

    num_nodes  = max(1, min(data[env_ptr + 1], 25))
    it_lpb     = data[env_ptr + 2]
    it_lpe     = data[env_ptr + 3]
    it_slb     = data[env_ptr + 4]
    it_sle     = data[env_ptr + 5]
    has_env_loop = bool(flags & 0x02)
    has_sus_loop = bool(flags & 0x04)
    carry        = bool(flags & 0x08)
    is_filter    = bool(flags & 0x80) and kind in ('pitch', 'filter')

    # Read IT nodes: (int8 value, uint16 tick_pos LE)
    nodes = []
    for n in range(num_nodes):
        nptr = env_ptr + 6 + n * 3
        if nptr + 2 >= len(data):
            break
        val  = struct.unpack_from('b', data, nptr)[0]
        tick = struct.unpack_from('<H', data, nptr + 1)[0]
        nodes.append((val, tick))
    if not nodes:
        return None, 0, 0

    def _to_taud_val(it_val: int) -> int:
        if kind == 'vol':
            return vol_from64(it_val)
        if kind == 'pitch' and not is_filter:
            return min(255, max(0, 128 + 4 * it_val))
        return min(255, max(0, round((it_val + 32) * 255 / 64)))

    pad_value = (0xFF if kind == 'vol' else 0x80)

    # Build Taud envelope points with delta-time minifloats. We keep all
    # IT nodes verbatim (up to 25), so loop indices stay valid.
    points = []
    offsets = envelope_offsets([tick for _, tick in nodes], ticks_per_sec,
                               [it_lpb] * has_env_loop + [it_slb] * has_sus_loop)
    for k in range(25):
        if k < len(nodes):
            taud_val, mf_idx = _to_taud_val(nodes[k][0]), offsets[k]
        else:
            taud_val = points[-1][0] if points else pad_value
            mf_idx   = 0
        points.append((taud_val, mf_idx))

    # Build LOOP word (offsets 15/17/19) and SUSTAIN word (offsets 189/191/193).
    # IT distinguishes envelope loop and sustain loop natively; map both
    # directly. Bits: 5=b enable, 6=c carry, 7=p (pan default-pan flag) /
    # m (pf filter mode); 12..8=start, 4..0=end. SUSTAIN word never carries
    # c/p/m — those live in the LOOP word.
    # P (bit 13) marks the envelope as present in source, regardless of LOOP/
    # SUSTAIN enable. We reach this point only when the IT envelope flag bit 0
    # is set (handled at function top), so P is unconditionally set here.
    loop_word = 0x2000                                   # P: envelope present
    if has_env_loop and 0 <= it_lpb < 25 and 0 <= it_lpe < 25:
        loop_word |= 0x0020                              # b: enable LOOP
        loop_word |= (it_lpb & 0x1F) << 8
        loop_word |= (it_lpe & 0x1F)
    if carry:
        loop_word |= 0x0040                              # c carry — kept in LOOP word
    if is_filter:
        loop_word |= 0x0080                              # m filter-mode (pf only)

    sus_word = 0
    if has_sus_loop and 0 <= it_slb < 25 and 0 <= it_sle < 25:
        sus_word |= 0x0020                               # b: enable SUSTAIN
        sus_word |= (it_slb & 0x1F) << 8
        sus_word |= (it_sle & 0x1F)

    return points, loop_word, sus_word


# ── IT pattern parser ─────────────────────────────────────────────────────────

class ITRow:
    __slots__ = ('note', 'inst', 'vol', 'effect', 'effect_arg', 'volcol',
                 'pan_set', 'pan_slide', 'aux_effect', 'vib_wave', 'vib_wide', 'trem_wave', 'pan_wave', 'clock',
                 'place', 'pitch', 'glided', 'glide', 'overruled', 'begun')
    def __init__(self):
        self.overruled = None       # a B or C that a later one replaces (resolve_row_jumps)
        # The row's (ticks but the first ones, ticks): what Old Effects'
        # oscillators move on (mark_clock_it).
        self.clock = (5, 6)
        # The channel's S3x waveform where this row plays a vibrato that is
        # not Taud's default sine, else None (mark_vibrato_waves_it).
        self.vib_wave   = None
        self.vib_wide   = 0         # …and the bit its S $3x keeps (resolve_it_vibrato)
        # In a song with Amiga slides, where the channel is as the row starts
        # (Taud's period, the sample's scale), and a glide's note where it is
        # not the cell's own (play_amiga_slides).
        self.place = self.pitch = None
        self.glided = False         # a glide written as a strike (unglide_sample_switches)
        self.glide  = None          # Taud's own speed for the cell's G (play_linear_slides)
        # The channel's S5x waveform, on a row with a Y.
        self.trem_wave  = None      # the same for a tremolo's S4x and a panbrello's S5x
        self.pan_wave   = None
        self.note       = -1        # -1=empty, 0-119=pitch, IT_NOTE_*
        self.inst       = 0         # 1-based
        self.begun      = 0         # a number beside a note-off that starts the instrument over
                                    # (resolve_instrument_cells), for its pan
        self.vol        = -1        # a volume to set beside another volume-column command (_reset_volume)
        self.effect     = 0
        self.effect_arg = 0
        self.volcol     = -1        # raw IT vol-col byte, -1 = not set
        self.pan_set    = None      # an azimuth 0..255 from vol-col, or None
        self.pan_slide  = None      # a P as a panning column, or None (resolve_it_panning)
        self.aux_effect = None      # (cmd,arg) from vol-col, or None

def _parse_one_pattern(data: bytes, ptr: int) -> tuple:
    """Returns (grid: list[64_channels][rows], row_count: int)."""
    if ptr == 0 or ptr + 8 > len(data):
        return [[ITRow() for _ in range(PATTERN_ROWS)] for _ in range(64)], PATTERN_ROWS

    data_len  = struct.unpack_from('<H', data, ptr)[0]
    row_count = struct.unpack_from('<H', data, ptr+2)[0]
    end = ptr + 8 + data_len
    pos = ptr + 8

    grid = [[ITRow() for _ in range(row_count)] for _ in range(64)]

    # Per-channel last-data memory
    last_mask    = [0]   * 64
    last_note    = [0]   * 64
    last_inst    = [0]   * 64
    last_volcol  = [0]   * 64
    last_cmd     = [0]   * 64
    last_arg     = [0]   * 64

    row = 0
    while row < row_count and pos < end:
        chan_byte = data[pos]; pos += 1
        if chan_byte == 0:
            row += 1
            continue
        ch = (chan_byte - 1) & 63
        if chan_byte & 0x80:
            if pos >= end: break
            last_mask[ch] = data[pos]; pos += 1
        mask = last_mask[ch]

        cell = grid[ch][row]

        if mask & 0x01:
            last_note[ch] = data[pos]; pos += 1
        if mask & 0x02:
            last_inst[ch] = data[pos]; pos += 1
        if mask & 0x04:
            last_volcol[ch] = data[pos]; pos += 1
        if mask & 0x08:
            last_cmd[ch] = data[pos]; pos += 1
            last_arg[ch] = data[pos]; pos += 1

        if mask & 0x11:   cell.note       = last_note[ch]
        if mask & 0x22:   cell.inst       = last_inst[ch]
        if mask & 0x44:   cell.volcol     = last_volcol[ch]
        if mask & 0x88:
            cell.effect     = last_cmd[ch]
            cell.effect_arg = last_arg[ch]

    return grid, row_count

def parse_patterns(data: bytes, h: ITHeader) -> list:
    """Returns list of (grid, row_count) tuples. An order may name a pattern the
    file has not got: 64 blank rows (heard in IT.EXE)."""
    patterns = []
    missing = max((o for o in h.order_list if o < 200), default=-1) + 1 - h.pat_count
    for ptr in h.pat_ptrs + [0] * missing:
        grid, rows = _parse_one_pattern(data, ptr)
        patterns.append((grid, rows))
    return patterns


# ── Note encoding (IT linear 0-119 → Taud pitch units) ───────────────────────

def encode_note_it(it_note: int) -> int:
    if it_note == IT_NOTE_OFF:
        return NOTE_KEYOFF
    if it_note == IT_NOTE_FADE:
        # IT "~~~" Note Fade: CHN_NOTEFADE — begins the instrument's volume fadeout
        # without releasing the sustain loop (Schism effects.c:1505-1509). Distinct from
        # key-off (0x0001), which lifts sustain. Engine handles it via voice.noteFading.
        return NOTE_NOTEFADE
    if it_note == IT_NOTE_CUT:
        return NOTE_CUT
    if 0 <= it_note <= 119:
        # IT middle C is C-5 (note 60); Taud reference is C-4 (TAUD_C4 = 0x5000).
        # IT C-5 anchors to Taud C-4, so offset = it_note - 60.
        semis = it_note - 60
        # C-0 lands on word $0000, a sentinel: the lowest note word, $0020,
        # is the nearest pitch a cell can hold (9 cents sharp).
        return max(0x20, note_pitch(TAUD_C4 + semis * 4096 / 12))
    return NOTE_NOP


# ── Vol-column decoder ────────────────────────────────────────────────────────

def decode_volcol(vc: int, recall_volslide: int = 0):
    """Return (vol, pan_set, aux_effect): the volume column in the wide cell's
    units (COL_EMPTY for none), an azimuth 0..255 for the pan column or None,
    and an IT effect (letter, arg) the column carries, or None.

    IT vol-col x=0 means "recall last value" for the relevant memory cohort
    (Schism player/effects.c:2097-2137 — Ax/Bx/Cx/Dx share `mem_vc_volslide`,
    a per-channel slot separate from the main column's D memory; Ex/Fx share
    `mem_pitchslide` with the main effect column; Gx shares `mem_portanote`
    with main G). For pitch and porta we emit Taud E/F/G with arg=0 so Taud's
    own private (E/F-cohort, G) memory recalls naturally; Hx has gone into an
    effect before this (resolve_it_vibrato). For volume slides Taud has no
    recall in the volume column, so the converter passes `recall_volslide`
    (the per-channel A/B/C/D shared memory tracked by build_pattern_it) and
    substitutes it when x=0.
    """
    if vc < 0:   # not set
        return COL_EMPTY, None, None
    if vc <= VC_VOL_HI:
        return vcol_set(vol_from64(vc)), None, None
    if VC_FVUP_LO <= vc <= VC_FVUP_HI:
        mag = vc - VC_FVUP_LO            # 0..9 — Schism fmt/it.c:234
        if mag == 0:
            mag = recall_volslide
        return vcol_fine64(mag), None, None                  # fine up
    if VC_FVDN_LO <= vc <= VC_FVDN_HI:
        mag = vc - VC_FVDN_LO
        if mag == 0:
            mag = recall_volslide
        return vcol_fine64(-mag), None, None                 # fine down
    if VC_VUP_LO <= vc <= VC_VUP_HI:
        mag = vc - VC_VUP_LO
        if mag == 0:
            mag = recall_volslide
        if mag == 0:
            return COL_EMPTY, None, None
        return (SEL_UP, vol_step64(mag)), None, None
    if VC_VDN_LO <= vc <= VC_VDN_HI:
        mag = vc - VC_VDN_LO
        if mag == 0:
            mag = recall_volslide
        if mag == 0:
            return COL_EMPTY, None, None
        return (SEL_DOWN, vol_step64(mag)), None, None
    if VC_PDN_LO <= vc <= VC_PDN_HI:
        # IT vol-col Ex slides pitch down by 4×e raw IT period units (Schism
        # player/effects.c:294-298). e=0 recalls mem_pitchslide; emit
        # E $0000 so Taud's E/F-cohort memory supplies the value.
        e = vc - VC_PDN_LO
        units = e * 4
        return COL_EMPTY, None, (EFF_E, units & 0xFF)
    if VC_PUP_LO <= vc <= VC_PUP_HI:
        f = vc - VC_PUP_LO
        units = f * 4
        return COL_EMPTY, None, (EFF_F, units & 0xFF)
    if VC_PAN_LO <= vc <= VC_PAN_HI:
        pan64 = vc - VC_PAN_LO   # 0..64
        return COL_EMPTY, pan_from64(pan64), None
    if VC_TPORTA_LO <= vc <= VC_TPORTA_HI:
        # IT Gg tone-porta speed: VC_TPORTA_TABLE[0]=0 → g=0 recalls
        # mem_portanote. Emit G $0000; Taud's private G memory recalls.
        g = vc - VC_TPORTA_LO
        spd = VC_TPORTA_TABLE[g]
        return COL_EMPTY, None, (EFF_G, spd & 0xFF)
    return COL_EMPTY, None, None


# ── Effect translator ─────────────────────────────────────────────────────────

# Impulse Tracker's LFO shapes as Taud's LFO_WAVE codes (IT_MUSIC.ASM
# FineSineData / FineRampDownData / FineSquareWave, read by CommandH and
# UpdateVibrato): its sine goes up first, its ramp falls from the crest, its
# square is up for half a cycle and on the note for the other, its random a new
# value a tick. The same tables drive the tremolo and the sample's auto-vibrato.
IT_LFO_WAVES = (LFO_SINE, LFO_RAMP_DOWN, LFO_SQUARE_UP, LFO_RANDOM)
# Under Old Effects CommandH NEGATES the vibrato (`Neg AH`; ITTECH.TXT names
# only its doubled depth): the sine down first, the ramp up from the trough,
# the square down for half a cycle. The auto-vibrato and the tremolo are not.
IT_OLD_VIBRATO_WAVES = (LFO_SINE | LFO_HALF, LFO_RAMP_UP, LFO_SQUARE_DOWN, LFO_RANDOM)


def it_vibrato_wave(x: int, old_effects: bool) -> int:
    """The LFO_WAVE code of IT's vibrato waveform S3x (x 0…3)."""
    return (IT_OLD_VIBRATO_WAVES if old_effects else IT_LFO_WAVES)[x & 3]


def it_autovib_wave(vit: int) -> int:
    """The LFO_WAVE code of an IT sample's auto-vibrato type Vit (0…3; IT
    reads any other value past its tables, so one is taken as the sine)."""
    return IT_LFO_WAVES[vit] if 0 <= vit <= 3 else LFO_SINE


def it_lfo_speed(nibble: int, old_effects: bool, clock: tuple) -> int:
    """A vibrato's or tremolo's speed as H's or R's byte. Impulse Tracker's
    oscillators move on every tick, as Taud's; under Old Effects they stand
    still on a row's first (InitVibrato, InitTremelo)."""
    return lfo_speed_byte(nibble, *clock) if old_effects else nibble * 0x11


def it_vibrato_depth(depth: float) -> int:
    """A vibrato's depth in H's or U's units. Impulse Tracker's H swings
    depth × 4 ÷ 64 of a semitone to each side (CommandH: a sine of ±64 × 4
    times the depth), and U a quarter of it as Taud's U is a quarter of H; H's
    peak is 127/64 note-word units for each of its own depth. A sixteenth of a
    semitone is 4096/192 of them. Over 255 only a wide one says it (wide_depth)."""
    return max(1, half_up(depth * 4096 / 192 * 64 / 127))


def encode_effect_it(cmd: int, arg: int, ch: int = 0, row: int = 0,
                     amiga_mode: bool = False, old_effects: bool = False,
                     clock: tuple = (5, 6)) -> tuple:
    """Return (taud_op, taud_arg16, vol_override, pan_override).

    Differs from s3m2taud.encode_effect in:
      - Cxx: binary row number, not BCD
      - V: IT global vol 0-128 scaled ×2
      - X: IT full 8-bit pan → 6-bit
      - S6x: fine pattern delay forwarded; S7x forwarded; SAx/SFx dropped

    amiga_mode mirrors the inverse of the IT ``linear_slides`` flag. When set,
    the arguments of E, F and G are Taud's already (play_amiga_slides); when
    clear they are 1/16 semitones, ``round(× 64/3)``, where play_linear_slides
    has not written Taud's own (EFF_TAUD_E, EFF_TAUD_F, cell.glide).

    IT's fine slide (EFx/FFx) moves by the COARSE unit once, its extra-fine
    (EEx/FEx) by a quarter of it (Schism effects.c fx_fine_portamento_* pass
    ``param * 4``, fx_extra_fine_* ``param``, to the same slide function the
    coarse ``param * 4`` goes to).
    """
    if cmd == 0:
        return (TOP_NONE, 0, None, None)

    if cmd == EFF_A:
        if arg == 0:
            return (TOP_NONE, 0, None, None)
        return (TOP_A, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_B:
        return (TOP_B, arg & 0xFF, None, None)

    if cmd == EFF_C:
        # IT stores binary (not BCD like ST3)
        row_num = arg & 0xFF
        if row_num >= PATTERN_ROWS:
            row_num = 0
        return (TOP_C, row_num & 0xFF, None, None)

    if cmd == EFF_D:
        return (TOP_D, (arg & 0xFF) << 8, None, None)

    if cmd in (EFF_E, EFF_F):
        # Coarse: 1/16 semitone = 64/3 Taud units. Fine (hi = F): that, once per
        # row at tick 0. Extra-fine (hi = E): a quarter of it, 16/3 units. In
        # Amiga mode Taud's argument already (play_amiga_slides).
        op = TOP_E if cmd == EFF_E else TOP_F
        if amiga_mode:
            return (op, arg & 0xFFFF, None, None)
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        if 0xE0 <= arg <= 0xFF and lo > 0:
            quarters = lo * 4 if hi == 0xF else lo
            return (op, 0xF000 | (round(quarters * 16 / 3) & 0xFFF), None, None)
        return (op, round(arg * 64 / 3) & 0xFFFF, None, None)

    if cmd == EFF_G:
        return (TOP_G, arg if amiga_mode else round(arg * 64 / 3) & 0xFFFF, None, None)

    if cmd == EFF_I:
        # Tremor Ixy → I $0x0y, whole ticks per byte (Taud adds 1 to each).
        # IT plays x+1 / y+1 ticks under Old Effects, else x / y with a zero
        # nibble still one tick (Schism fx_tremor takes 1 off each non-zero
        # nibble). On 1 / off 1 is I $0000 — Taud's recall — which plays
        # one tick each only while the memory is empty.
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        if not old_effects:
            hi, lo = max(hi - 1, 0), max(lo - 1, 0)
        if arg and not (hi or lo):
            vprint(f"    I{arg:02X} (on 1, off 1) written as I $0000 at ch{ch} row{row}")
        return (TOP_I, (hi << 8) | lo, None, None)

    if cmd in (EFF_H, EFF_U):           # Taud's argument already (resolve_it_vibrato)
        return (TOP_H if cmd == EFF_H else TOP_U, arg, None, None)

    if cmd == EFF_R:
        # IT's tremolo reaches 2 of its 64 volume steps for each of the depth
        # (IT_M_EFF.INC CommandR: a sine of ±64 × 2y × 4 ÷ 256, Old Effects or
        # not); Taud's R 127 ÷ 512 of one for each of its own, so 8y.
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        return (TOP_R, it_lfo_speed(hi, old_effects, clock) << 8 | lo * 8, None, None)

    if cmd == EFF_J:
        hi_semi = (arg >> 4) & 0xF
        lo_semi = arg & 0xF
        return (TOP_J, (J_SEMI_TABLE[hi_semi] << 8) | J_SEMI_TABLE[lo_semi], None, None)

    if cmd == EFF_K:
        # K = vibrato continuation + vol slide; emitted verbatim. IT's D/K/L
        # shared cohort is already resolved upstream by resolve_it_recalls.
        return (TOP_K, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_L:
        # L = tone-porta continuation + vol slide; emitted verbatim.
        return (TOP_L, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_M:
        # M = set channel volume; literal byte (no recall). IT's 0…64 is a
        # format-3 lane volume's 0…255.
        return (TOP_M, vol_from64(arg) << 8, None, None)

    if cmd == EFF_N:
        # N = channel volume slide; D-style encoding.
        return (TOP_N, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_O:
        return (TOP_O, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_Q:
        return (TOP_Q, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_S:
        sub = (arg >> 4) & 0xF
        val = arg & 0xF
        if sub == 0xC:
            # IT's SCx CUTS the note (Schism fx_note_cut: fadeout volume 0, no
            # increment), where Taud's S $Cx is ST3's mute that a later volume
            # brings back (scx.it). S $D01x is the cut, x ticks after a
            # trigger that does not wait; SC0 cuts on tick 1 (`param ? : 1`).
            return (TOP_S, 0xD010 | max(1, val), None, None)
        if sub in (0x3, 0x4, 0x5):
            # Vibrato, tremolo or panbrello waveform. IT takes 0…3 only and IGNORES the rest
            # (IT_M_EFF.INC InitCommandS3x/S4x/S5x: `Cmp AL, 3; JA`): there is
            # no keep-the-phase variant, so S34 and up are dropped. A tremolo and
            # a panbrello always keep it: no note restarts one (InitCommandR,
            # InitCommandY). S5x itself does start the panbrello over, as
            # Taud's form that does not keep the phase; the next Y has the
            # keeping one beside it again (mark_vibrato_waves_it).
            # A vibrato starts over in IT only at a note with H or U beside it
            # (InitCommandH), in Taud at every note: left so ON PURPOSE
            # (TAUD_CONVERSION_NOTES 1.12).
            if val > 3:
                return (TOP_NONE, 0, None, None)
            wave = it_vibrato_wave(val, old_effects) if sub == 0x3 else IT_LFO_WAVES[val]
            return (TOP_S, lfo_s_arg(sub, wave, keep=sub == 0x4), None, None)
        if sub in (0x1, 0x2, 0xB, 0xD, 0xE):
            return (TOP_S, (sub << 12) | (val << 8), None, None)
        if sub == 0x8:
            # IT S8x: 4-bit → nibble-repeat into 8-bit SEL_SET pan
            pan8 = (val << 4) | val
            return (TOP_S, 0x8000 | pan8, None, None)
        if sub == 0x6:
            # IT S6x = fine pattern delay (extends row by x ticks) — maps directly.
            return (TOP_S, 0x6000 | (val << 8), None, None)
        if sub == 0x7:
            # NNA / past-note / envelope on-off — IT S7x maps directly to Taud S $7x00
            # (same sub-code table). No payload to translate.
            return (TOP_S, 0x7000 | (val << 8), None, None)
        if sub == 0x9:
            return (TOP_NONE, 0, None, None)  # sound control — drop silently
        if sub == 0xA:
            if val:                         # SA0 asks for nothing
                warn('command', f"    dropped SA{val:X} (high offset) at ch{ch} row{row}", 'SAx')
            return (TOP_NONE, 0, None, None)
        if sub == 0xF:
            return (TOP_NONE, 0, None, None)  # its choice is in the Zxx after it (resolve_it_macros)
        return (TOP_NONE, 0, None, None)

    if cmd == EFF_T:
        if arg >= 0x20:
            return (TOP_T, ((arg - 0x19) & 0xFF) << 8, None, None)
        return (TOP_T, arg & 0xFF, None, None)

    if cmd == EFF_V:
        # IT global vol is 0-128; Taud uses 0-255 → ×2. V81…VFF are out of
        # range and change nothing (Schism fx_global_volume: `param <= 128`;
        # globalvol-invalid.it).
        if arg > 0x80:
            vprint(f"    dropped V{arg:02X} (global volume over 128) at ch{ch} row{row}")
            return (TOP_NONE, 0, None, None)
        taud_v = min(arg * 2, 0xFF)
        return (TOP_V, (taud_v & 0xFF) << 8, None, None)

    if cmd == EFF_W:
        # Taud's argument already (resolve_it_global_slides).
        return (TOP_W, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_X:
        return (TOP_S, 0x8000 | (arg & 0xFF), None, None)

    if cmd == EFF_Y:
        return (TOP_Y, it_panbrello_arg(arg), None, None)

    if cmd == EFF_ZCUT:
        return (TOP_FILTER_CUTOFF, (arg & 0xFF) << 8, None, None)
    if cmd == EFF_ZRES:
        return (TOP_FILTER_RESONANCE, (arg & 0xFF) << 8, None, None)
    if cmd == EFF_TAUD_S:
        return (TOP_S, arg & 0xFFFF, None, None)
    if cmd == EFF_TAUD_Z:
        return (TOP_Z, arg & 0xFFFF, None, None)
    if cmd in (EFF_TAUD_E, EFF_TAUD_F):
        return (TOP_E if cmd == EFF_TAUD_E else TOP_F, arg & 0xFFFF, None, None)
    if cmd == EFF_Z:
        vprint(f"    dropped Z{arg:02X} (MIDI macro) at ch{ch} row{row}")
        return (TOP_NONE, 0, None, None)

    return (TOP_NONE, 0, None, None)


# ── IT recall resolution ──────────────────────────────────────────────────────

def seed_channel_volumes(cue_patterns: list, chnl_vol: list) -> int:
    """The header's initial channel volumes (0…64; IT's M00…M40 before the
    song starts) become an M on the first row each channel plays, in the
    effect column or, when that is taken, the second one. Taud has no
    initial lane volume of its own. Returns how many were written."""
    if not cue_patterns:
        return 0
    grid, rows = cue_patterns[0]
    if rows <= 0:
        return 0
    seeded = 0
    for ch in range(min(len(grid), len(chnl_vol))):
        v = min(chnl_vol[ch], 64)
        if v == 64:
            continue
        cell = grid[ch][0]
        if cell.effect == 0:
            cell.effect, cell.effect_arg = EFF_M, v
        elif cell.aux_effect is None:
            cell.aux_effect = (EFF_M, v)
        else:
            warn('noSlot', f"    channel {ch}: no room for its initial volume M{v:02X}", 'start')
            continue
        seeded += 1
    return seeded


def row_clock(grid: list, r: int, num_channels: int, speed: int) -> tuple:
    """(speed, repeats, extra) of a row: the speed from its A on, how many more
    times SEx plays it, and the ticks S6x adds."""
    repeats = extra = 0
    for ch in range(min(num_channels, len(grid))):
        c = grid[ch][r]
        if c.effect == EFF_A and c.effect_arg:
            speed = c.effect_arg
        elif c.effect == EFF_S and (c.effect_arg >> 4) == 0xE:
            repeats = max(repeats, c.effect_arg & 0xF)
        elif c.effect == EFF_S and (c.effect_arg >> 4) == 0x6:
            extra += c.effect_arg & 0xF
    return speed, repeats, extra


def mark_clock_it(cue_patterns: list, num_channels: int, speed: int) -> None:
    """In place, in play order: every cell's row length, for the oscillators
    that rest on a row's first tick (Old Effects)."""
    for grid, rows in cue_patterns:
        for r in range(rows):
            speed, repeats, extra = row_clock(grid, r, num_channels, speed)
            ticks = speed * (1 + repeats) + extra
            for ch in range(min(num_channels, len(grid))):
                cell, late = grid[ch][r], 0
                if cell.effect == EFF_S and cell.effect_arg >> 4 == 0xD:
                    late = min(speed - 1, max(1, cell.effect_arg & 0xF)) * (1 + repeats)    # it waits
                cell.clock = (ticks - 1 - repeats - late, ticks - late)


def it_pan_slide(arg: int) -> tuple:
    """Pxy as (steps of 64, + = right; fine), or None where IT does nothing
    (InitCommandP): 0y right and x0 left on every tick but the first, xF
    left and Fy right once, on the first."""
    left, right = arg >> 4, arg & 0xF
    if right == 0 or left == 0:
        return (right - left, False) if arg else None
    if right == 0xF:
        return (-left, True)
    return (right, True) if left == 0xF else None


def _it_sample_pan(samples: list, smp: int):
    """The azimuth of a 1-based sample's own default pan, or None."""
    sm = samples[smp - 1] if 0 < smp <= len(samples) else None
    return pan_from64(sm.dfp & 0x7F) if sm is not None and sm.dfp & 0x80 else None


def resolve_it_panning(cue_patterns: list, num_channels: int, chnl_pan: list,
                       instruments: list, samples: list, speed: int = 6, still: dict = None) -> int:
    """Impulse Tracker's ONE pan per channel, written on Taud's note axis.

    IT keeps a channel pan (the header's, then X, S8x and the volume
    column's pan) and gives each struck note its sample's default pan, else
    its instrument's, else the channel pan — so a note after a panned
    instrument goes back to where the channel sits (PanResetInstr.it), and a
    lone instrument number pans nothing (PanReset.it). It does so for a note
    WITHOUT a number too, where Taud leaves the pan alone, on purpose (engine
    spec §5.3.1). In a song without instruments the sample's pan becomes the
    channel's (IT_M_EFF.INC InitNoCommand, IT_MUSIC.ASM InitPlayInstrument;
    all asked of IT.EXE: tsvm first-tick/probes/it_channels.py). Taud adds the
    note's offset to the lane's direction instead, and keeps the offset
    across a trigger whose instrument has no default pan. So, as for XM, the
    lanes stay centred and every IT pan is a pan-column SET (an absolute
    place while the lane is centred): X, S8x and the volume column's pan
    write one, and a struck note gets the pan IT gives it written in where
    the record would not bring it, or the note axis holds something else.
    Walks play order.

    Pitch-pan separation is the engine's, as IT's: each struck note's own
    offset, never the channel's (IT_MUSIC.ASM InitPlayInstrument). But IT's
    X, S8x and volume-column pan replace the sounding voice's pan, offset
    and all, while Taud's offset stays under a SET for the whole note: a
    pan written while a shifted note sounds is written less that note's
    offset. A surround channel takes no offset (IT skips it for pan 100),
    so its struck notes are written less theirs too.

    Pxy slides that same one pan, in steps of 64 (CommandP): from where the
    voice sounds, offset and all, and what it reaches is the channel's from
    then on. So it is the panning column's slide, 4 of 255 for each step —
    never Taud's P, which moves the lane under the column and in 255ths. IT
    stops at 0 and 64 where Taud's note axis runs past the edge, so the first
    free column after such a slide states the edge. A column holds one thing:
    where the row also SETs the pan, it sets where the slide would end.
    `speed` is the song's initial one; `still` the instruments a surround
    channel plays by a copy (still_instruments).
    Returns the number of channel-pan restores written."""
    still = still or {}
    def default_pan(inst, note):
        """IT's: the sample's own, else the instrument's, else None."""
        ins = None
        if instruments:
            ins = instruments[inst - 1] if 0 < inst <= len(instruments) else None
            if ins is None:
                return None
            kb = getattr(ins, 'keyboard', None)
            smp = kb[note] if kb else 0
        else:
            smp = inst
        own_pan = _it_sample_pan(samples, smp)
        return own_pan if own_pan is not None or ins is None or ins.dfp is None else pan_from64(ins.dfp)

    def record_pan(inst, note):
        """What the record brings a note with this number: the same, but for a
        sample without a pan in an instrument without one, which plays the
        canonical sample's (build_multi_sample_ixmp_patches_it)."""
        dp = default_pan(inst, note)
        ins = instruments[inst - 1] if instruments and 0 < inst <= len(instruments) else None
        return dp if dp is not None or ins is None else _it_sample_pan(samples, ins.canonical_sample)

    def has_pan_env(inst):
        ins = (instruments[inst - 1]
               if instruments and 0 < inst <= len(instruments) else None)
        return ins is not None and ins.pan_envelope is not None

    def pitch_pan(inst, note):
        """The offset the engine gives this note, as it computes it (trigger.c:
        (note − centre) octaves × separation × 6, rounded) from the words
        this converter writes: IT's (note − centre) × pps ÷ 2."""
        ins = (instruments[inst - 1]
               if instruments and 0 < inst <= len(instruments) else None)
        if ins is None or not getattr(ins, 'pps', 0):
            return 0
        x = ((encode_note_it(note) - _it_ppc_word(ins.ppc)) / 4096.0
             * _it_pps(ins.pps) * 6.0)
        r = math.floor(x)
        return int(r + 1 if x - r >= 0.5 else r)

    chan = [_it_default_pan(chnl_pan[ch]) if ch < len(chnl_pan) else 128
            for ch in range(num_channels)]
    held = [128] * num_channels         # what the note axis says now
    cur = [0] * num_channels            # the sounding note's pitch-pan offset
    loaded = [0] * num_channels
    surround = [ch < len(chnl_pan) and chnl_pan[ch] == 100
                for ch in range(num_channels)]
    own = [False] * num_channels        # the voice has a default pan of its own
    struck = [False] * num_channels
    past = [False] * num_channels       # a slide left Taud's axis past the edge
    restores = dropped_y = merged = 0
    for grid, rows in cue_patterns:
        for r in range(rows):
            speed, repeats, extra = row_clock(grid, r, num_channels, speed)
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                slide = None
                if cell.inst > 0:
                    loaded[ch] = cell.inst
                if VC_PAN_LO <= cell.volcol <= VC_PAN_HI:
                    cell.pan_set = pan_from64(cell.volcol - VC_PAN_LO)
                    cell.volcol = -1
                    surround[ch] = False
                if cell.effect == EFF_X:
                    cell.pan_set = cell.effect_arg & 0xFF
                    cell.effect, cell.effect_arg = 0, 0
                    surround[ch] = False
                elif cell.effect == EFF_S and (cell.effect_arg >> 4) == 0x8:
                    cell.pan_set = (cell.effect_arg & 0xF) * 0x11
                    cell.effect, cell.effect_arg = 0, 0
                    surround[ch] = False
                elif cell.effect == EFF_S and cell.effect_arg == 0x91:
                    # S91 surround: the channel pan becomes 100, played at the
                    # centre (as a header pan of 100; PanResetInstr.it).
                    cell.pan_set = 128
                    cell.effect, cell.effect_arg = 0, 0
                    surround[ch] = True
                    own[ch] = False
                elif cell.effect == EFF_S and cell.effect_arg == 0x90:
                    surround[ch] = False        # OpenMPT's S90, surround off
                elif cell.effect == EFF_Y and surround[ch]:
                    # A surround channel ignores its pan, panbrello included
                    # (surround-pan.it; Schism rn_update_sample mixes a
                    # CHN_SURROUND voice without final_panning).
                    cell.effect, cell.effect_arg = 0, 0
                    dropped_y += 1
                elif cell.effect == EFF_P:
                    slide = it_pan_slide(cell.effect_arg)
                    cell.effect, cell.effect_arg = 0, 0
                strikes = (0 <= cell.note <= 119 and cell.effect not in (EFF_G, EFF_L)
                           and not (VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI))
                if surround[ch] and cell.inst in still and not (
                        own[ch] if not strikes else default_pan(cell.inst, cell.note) is not None):
                    cell.inst = loaded[ch] = still[cell.inst]
                if strikes:
                    dp = default_pan(loaded[ch], cell.note)
                    cur[ch] = pitch_pan(loaded[ch], cell.note)
                    if (surround[ch] and dp is None and cell.aux_effect is None
                            and has_pan_env(loaded[ch])):
                        # ...nor its pan envelope: S79 switches it off.
                        cell.aux_effect = (EFF_S, 0x79)
                    struck[ch], own[ch] = True, dp is not None
                if cell.note == IT_NOTE_CUT:
                    struck[ch] = False      # P slides the channel's pan now (CommandP)
                again = None
                if cell.begun and cell.pan_set is None:
                    # The instrument over again, its pan with it (InitPlayInstrument),
                    # the sample of its number standing in for a key's.
                    dp = _it_sample_pan(samples, cell.begun)
                    ins = instruments[cell.begun - 1] if cell.begun <= len(instruments) else None
                    if dp is None and ins is not None and ins.dfp is not None:
                        dp = pan_from64(ins.dfp)
                    own[ch], again = dp is not None, chan[ch] if dp is None else dp
                restore = False
                if strikes:
                    brings = record_pan(loaded[ch], cell.note) if cell.inst > 0 else None
                    if brings is not None:
                        held[ch], past[ch] = brings, False
                    if dp is not None and not instruments:
                        chan[ch] = dp
                if strikes and cell.pan_set is None:
                    want = chan[ch] if dp is None else dp
                    if surround[ch] and dp is None:
                        want = max(0, min(255, want - cur[ch]))
                    if held[ch] != want or past[ch]:
                        cell.pan_set = held[ch] = want
                        restores += 1
                    restore = True
                if again is not None and (held[ch] != again or past[ch]):
                    cell.pan_set = held[ch] = again
                    restore = True
                if cell.pan_set is not None and not restore:
                    # The voice sounds the pan IT gives it, the offset gone
                    # (PitchPanReset.it); the channel keeps the pan itself.
                    chan[ch] = cell.pan_set
                    cell.pan_set = held[ch] = max(0, min(255, cell.pan_set - cur[ch]))
                if slide is not None and not (surround[ch] and not own[ch]):
                    by, fine = 4 * slide[0], slide[1]
                    times = 1 + repeats if fine else (1 + repeats) * (speed - 1) + extra
                    at = max(0, min(255, held[ch] + cur[ch])) if struck[ch] else chan[ch]
                    to = at + by * times
                    chan[ch] = max(0, min(255, to))
                    surround[ch] = False
                    if struck[ch] and chan[ch] != at:
                        if cell.pan_set is not None:
                            cell.pan_set = chan[ch] - cur[ch]
                            merged += 1
                        elif past[ch]:
                            # Away from the edge again before a free column
                            # came to state it: as above, where it ends.
                            cell.pan_set = chan[ch] - cur[ch]
                        else:
                            # (The column's fine slide acts once, a repeated P each time.)
                            cell.pan_slide = (pcol_fine(by * times) if fine else
                                              (SEL_UP if by > 0 else SEL_DOWN, abs(by)))
                            past[ch] = not 0 <= to <= 255
                        held[ch] = chan[ch] - cur[ch]
                if cell.pan_set is not None:
                    cell.pan_set = max(0, min(255, cell.pan_set))
                    past[ch] = False
                elif past[ch] and cell.pan_slide is None:
                    cell.pan_set = max(0, min(255, held[ch]))
                    past[ch] = False
    if merged:
        vprint(f"    {merged} pan slide(s) beside a pan: set where the slide ends")
    return restores


def _it_pps(pps: int) -> int:
    """An IT instrument's pitch-pan separation as the record carries it: IT's
    own, ±32 (Schism iti.c clamps it so)."""
    return max(-32, min(32, pps))


def _it_ppc_word(ppc: int) -> int:
    """An IT pitch-pan centre (IT note 0…119, C-5 = 60) as a note word."""
    return TAUD_C4 + (max(0, min(119, ppc)) - 60) * 4096 // 12


def still_instruments(h: ITHeader, instruments: list, patterns_rows: list) -> dict:
    """Impulse Tracker plays a surround channel past every pan, a struck note's
    pan swing included (InitPlayInstrument :1045 leaves a pan of 100 alone;
    surround-pan.it). Swing is the instrument's in Taud, so an instrument that
    swings, has no pan of its own and is played on a channel that is ever
    surround gets a copy without it, or a pan envelope, at the end of
    `instruments`. Returns {instrument: copy}; resolve_it_panning uses it."""
    still = {}
    for ch in range(64):
        cells = [row for grid, rows in patterns_rows if ch < len(grid) for row in grid[ch][:rows]]
        if not (ch < len(h.chnl_pan) and h.chnl_pan[ch] == 100) and not any(
                c.effect == EFF_S and c.effect_arg == 0x91 for c in cells):
            continue
        for i in sorted({c.inst for c in cells if 0 < c.inst <= len(instruments)} - set(still)):
            ins = instruments[i - 1]
            if ins is None or not ins.rp or ins.dfp is not None or len(instruments) >= 255:
                continue
            quiet = copy.copy(ins)
            quiet.rp, quiet.pan_envelope = 0, None
            quiet.name = f"{ins.name} (surround)"
            instruments.append(quiet)
            still[i] = len(instruments)
    return still


def resolve_instrument_cells(cue_patterns: list, num_channels: int,
                             instruments: list, samples: list,
                             old_effects: bool = False,
                             speed: int = 6, tempo: int = 125,
                             compat_gxx: bool = False) -> dict:
    """What Impulse Tracker makes of a cell's note and instrument before it
    plays them, written out so the Taud cell says it plainly. Walks play
    order (the channel memories persist across patterns); libopenmpt's and
    Schism's readings of IT (player/effects.c csf_process_effects,
    csf_instrument_change, csf_note_change), the suite's reference:

    - Instrument mode, a cell with a note or an instrument number that comes
      to no sample is skipped WHOLE: note, instrument, volume column and
      effect, global effects included (IT_MUSIC.ASM PreInitCommand;
      NoMapEffects.it, emptyslot.it). The note is the cell's, else the
      channel's last, C-0 at the start; the instrument is the LAST NUMBER
      WRITTEN in the channel, whether or not anything played by it. A number
      naming no instrument is a blank one to IT, which maps every key to no
      sample: it stops the notes after it as well, until another number
      (InstrumentNumberChange.it). The last note becomes that note; what
      sounds goes on.
    - Instrument mode, a note in a channel where no number has been written
      strikes nothing, and the rest of the cell runs
      (InitialNoteMemoryInstrMode.it).
    - A lone instrument number strikes the last note again when it names
      another instrument (sample, in sample mode) than the channel holds, or
      the channel's note was cut (^^^, SCx; scx.it) or has stopped by itself — a
      sample without a loop played to its end, a volume envelope that ends
      at 0 run out (Schism's trigger_after_sample_end; EnvReset.it). The
      time is the rows' ticks (A, T, SEx, S6x; slides and jumps aside).
      Taud's instrument byte alone
      never strikes (engine spec §5.2), so the note is written in
      (InitialNoteMemoryInstrMode.it, PortaResetAfterRetrigger.it).
    - SCx beside a note and a volume-column tone portamento is dropped.
    - Q on a channel whose note was cut or has stopped by itself is dropped:
      Impulse Tracker turns the channel off when a sample ends, and Q strikes
      nothing there (retrig-short.it). Taud's would start the sample again, as
      ProTracker and FastTracker 2 do.
    - A tone portamento onto a note that was cut or has stopped by itself
      is dropped: IT strikes the note (G goes, L becomes its D).
    - Without Old Effects, an instrument number beside a note-off, cut or
      fade, or alone after one, sets only the volume (NoMapEffects.it,
      NoteOffInstr.it).
    - A lone instrument number naming the instrument the channel holds,
      on a note that sounds, sets only the volume too (its sample's, for
      the note as struck), and nothing of what Taud's byte does besides: the
      key-off, the fade (SCx-Reset.it).
    - In instrument mode, under Old Effects — beside a tone portamento under
      Compatible Gxx — that number starts the note's envelopes over, and lifts
      its key-off: Z $DF00 (ins-ox.it, ins-xc.it).
    - Oxx acts only on a row with a note or an instrument number, and not while
      the channel's last note is a note-off, cut or fade (IT_M_EFF.INC
      InitCommandO; OffsetWithInstr.it): Taud's moves whatever sounds. One that
      does nothing still sets the memory.
    - Beside SDx the whole cell waits, so a slide or glide in the volume
      column has the ticks after the delay only: with none left it goes (a
      glide's note with it, which would be struck; SlideDelay.it).
    Returns counts of what it did."""
    inst_mode = bool(instruments)

    def keyboard(i):
        ins = instruments[i - 1] if 0 < i <= len(instruments) else None
        return getattr(ins, 'keyboard', None)

    new_note = [0] * num_channels          # IT's last note: C-0 at the start
    loaded = [0] * num_channels            # instrument (sample) the channel holds
    cut = [True] * num_channels            # nothing sounding / note cut
    last_real = [0] * num_channels         # last note that was a note (chan->note)
    remember = [0] * num_channels          # an ignored number the next note plays
    number = [0] * num_channels            # the last number written (IT's [DI+4])
    INF = float('inf')
    dies = [INF] * num_channels            # when the struck sound stops by itself
    now = 0.0                              # seconds from the start of the walk
    rolls = [TaudLane() for _ in range(num_channels)]      # Q's countdown, IT's as Taud's
    q_mem = [0] * num_channels
    o_mem = [0] * num_channels

    def lifetime(inst, note):
        """Seconds a note struck now plays before it stops by itself."""
        tick = 2.5 / max(tempo, 1)
        life = INF
        if inst_mode:
            ins = instruments[inst - 1] if 0 < inst <= len(instruments) else None
            if ins is None or not ins.keyboard:
                return INF
            env = getattr(ins, 'vol_env_dies', None)
            if env is not None:
                # It stops while tick `env` is processed, after that tick's
                # row: a row ON that tick still finds it sounding (EnvReset.it).
                life = (env + 1) * tick
            smp, key = ins.keyboard[note], ins.kb_notes[note]
        else:
            smp, key = inst, note
        sm = samples[smp - 1] if 0 < smp <= len(samples) else None
        if (sm is not None and sm.sample_data is not None and sm.length > 0
                and not sm.has_loop and not (sm.flags & IT_SMP_SUS_LOOP)):
            rate = sm.c5_speed * 2 ** ((key - 60) / 12)
            life = min(life, sm.length / rate)
        return life

    def unmapped_volume(num):
        """The volume a number has while the channel's last note is a note-off, a
        cut or a fade: no key to look up, so IT takes the instrument's number for
        a sample's (IT_MUSIC.ASM PreInitCommand2, IT_M_EFF.INC InitNoCommand7;
        asked of IT.EXE, it_channels.py). An empty slot's is 64."""
        sm = samples[num - 1] if 0 < num <= len(samples) else None
        return sm.vol if sm is not None else 64

    n = {'skipped': 0, 'silenced': 0, 'voided': 0, 'restruck': 0, 'ignored': 0}
    for grid, rows in cue_patterns:
        for r in range(rows):
            repeats = extra = 0
            for ch in range(min(num_channels, len(grid))):
                c = grid[ch][r]
                if c.effect == EFF_A and c.effect_arg:
                    speed = c.effect_arg
                elif c.effect == EFF_T and c.effect_arg >= 0x20:
                    tempo = c.effect_arg
                elif c.effect == EFF_S and (c.effect_arg >> 4) == 0xE:
                    repeats = max(repeats, c.effect_arg & 0xF)
                elif c.effect == EFF_S and (c.effect_arg >> 4) == 0x6:
                    extra += c.effect_arg & 0xF
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                if 119 < cell.note < 253:
                    cell.note = IT_NOTE_FADE        # every value here is one (IT_M_EFF.INC InitNoCommand4)
                is_note = 0 <= cell.note <= 119
                named = cell.note >= 0 or cell.inst > 0
                if cell.effect == EFF_S and (cell.effect_arg >> 4) == 0xD:
                    left = speed - 1 - max(1, cell.effect_arg & 0xF)
                    vc = cell.volcol
                    if left <= 0 and (VC_VUP_LO <= vc <= VC_PUP_HI or VC_TPORTA_LO <= vc <= VC_TPORTA_HI):
                        cell.volcol = -1
                        if is_note and VC_TPORTA_LO <= vc <= VC_TPORTA_HI:
                            cell.note, is_note = -1, False
                        n['waited'] = n.get('waited', 0) + 1
                if (is_note and cell.effect == EFF_S and (cell.effect_arg >> 4) == 0xC
                        and VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI):
                    # SCx beside a note and a volume-column tone portamento
                    # cuts nothing (Schism fx_note_cut; SCx-Reset.it).
                    cell.effect, cell.effect_arg = 0, 0
                    n['nocut'] = n.get('nocut', 0) + 1
                number[ch] = cell.inst if cell.inst > 0 else number[ch]
                if inst_mode and number[ch] and named:
                    kb = keyboard(number[ch])
                    note = cell.note if cell.note >= 0 else new_note[ch]
                    if 0 <= note <= 119 and not (kb and kb[note]):
                        new_note[ch] = note
                        remember[ch] = number[ch] if kb and number[ch] != loaded[ch] else 0
                        grid[ch][r] = ITRow()
                        n['skipped' if kb else 'voided'] += 1
                        continue
                let_go = (cell.note if cell.note >= 0 else new_note[ch]) == IT_NOTE_OFF
                if (cell.inst > 0 and cell.note < 0 and 0 <= new_note[ch] <= 119
                        and (cell.inst != loaded[ch] or cut[ch]
                             or now >= dies[ch] - 1e-9)):
                    cell.note = new_note[ch]
                    is_note = True
                    n['restruck'] += 1
                elif (cell.inst > 0 and inst_mode
                        and (cell.inst == loaded[ch] or let_go)
                        and (compat_gxx if cell.effect in (EFF_G, EFF_L)
                             or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI else old_effects)
                        and (cell.note < 0 or cell.note == IT_NOTE_OFF) and not cut[ch]
                        and (cell.aux_effect is None or not cell.effect)):
                    # Under Old Effects the number starts the instrument over,
                    # its envelopes, key and fade, on the note that sounds; and
                    # beside a tone portamento it does so under Compatible Gxx
                    # instead. A note-off on the row is lifted again, whatever
                    # instrument is named (noteoff3.it); another one is the next
                    # note's.
                    # (IT_M_EFF.INC InitNoCommand1, InitCommandG18; ins-ox.it,
                    # ins-xc.it, ResetEnvNoteOffOldFx.it).
                    # Beside a key-off Taud's byte is just that, so it is written
                    # there, and Z $DF00 undoes the key-off as IT does.
                    kb, was = keyboard(cell.inst), loaded[ch]
                    if let_go:
                        cell.begun = cell.inst
                        _reset_volume(cell, unmapped_volume(cell.inst))
                        cell.note = IT_NOTE_OFF
                    else:
                        smp = kb[last_real[ch]] if kb else 0
                        if 0 < smp <= len(samples) and samples[smp - 1] is not None:
                            _reset_volume(cell, samples[smp - 1].vol)
                        cell.note, cell.inst = -1, 0
                    if cell.aux_effect is None:
                        cell.aux_effect = (EFF_TAUD_Z, PLUMB_ENVELOPES)
                    else:
                        cell.effect, cell.effect_arg = EFF_TAUD_Z, PLUMB_ENVELOPES
                    if dies[ch] < INF:
                        dies[ch] = now + lifetime(was, last_real[ch])
                    n['begun over'] = n.get('begun over', 0) + 1
                elif (cell.inst > 0 and (cell.note if cell.note >= 0 else new_note[ch]) >= 120
                        and (not old_effects or not let_go or cut[ch])):
                    # After ===, ^^^ or ~~~ the last note is that control
                    # note: the instrument is ignored but for a volume, and
                    # that of the SAMPLE of its number (unmapped_volume). A cut
                    # or a fade does this under Old Effects too (InitNoCommand4
                    # goes past them).
                    # Taud's byte alone would also lift the key-off.
                    _reset_volume(cell, unmapped_volume(cell.inst))
                    # ...but remembered for the next note without one, even
                    # though nothing plays (StoppedInstrSwap.it), at that same
                    # volume. Beside a control note Taud's byte does just that
                    # (engine spec §5.2), so a number alone repeats the last one.
                    if cell.note < 0:
                        cell.note = new_note[ch]
                    n['ignored'] += 1
                elif (cell.inst > 0 and cell.note < 0 and cell.inst == loaded[ch]
                        and not (compat_gxx and (cell.effect == EFF_G
                                 or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI))):
                    if inst_mode:
                        kb = keyboard(cell.inst)
                        smp = kb[last_real[ch]] if kb else 0
                    else:
                        smp = cell.inst
                    if 0 < smp <= len(samples) and samples[smp - 1] is not None:
                        _reset_volume(cell, samples[smp - 1].vol)
                    cell.inst = 0
                    n['ignored'] += 1
                if (is_note and (cut[ch] or now >= dies[ch] - 1e-9)
                        and (cell.effect in (EFF_G, EFF_L)
                             or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI)):
                    # A tone portamento onto a note that has stopped strikes
                    # the new note (Fade-Porta.it, PortaJustStoppedNote.it).
                    if VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI:
                        cell.volcol = -1
                    if cell.effect == EFF_G:
                        cell.effect, cell.effect_arg = 0, 0
                    elif cell.effect == EFF_L:
                        cell.effect = EFF_D
                    n['struck'] = n.get('struck', 0) + 1
                if cell.inst > 0:
                    loaded[ch] = cell.inst
                    remember[ch] = 0
                elif is_note and remember[ch]:
                    cell.inst, remember[ch] = remember[ch], 0
                if is_note:
                    new_note[ch] = last_real[ch] = cell.note
                    kb = keyboard(loaded[ch]) if inst_mode else None
                    if inst_mode and (kb is None or not kb[cell.note]):
                        cell.note = -1
                        n['silenced'] += 1
                    else:
                        cut[ch] = False
                        if not (cell.effect in (EFF_G, EFF_L)
                                or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI):
                            dies[ch] = now + lifetime(loaded[ch], cell.note)
                elif cell.note >= 120:
                    new_note[ch] = cell.note
                    if cell.note == IT_NOTE_CUT:
                        cut[ch] = True
                if cell.effect == EFF_Q:
                    q_mem[ch] = cell.effect_arg or q_mem[ch]
                    tick = 2.5 / max(tempo, 1)
                    load = 0 if cell.note >= 0 else None
                    hits, count = rolls[ch].run_retrig(
                        q_mem[ch] & 0xF, speed * (1 + repeats) + extra, load)
                    first = min(hits, default=0)
                    if cut[ch] or now + first * tick >= dies[ch] - 1e-9:
                        cell.effect, cell.effect_arg = 0, 0
                        n['late'] = n.get('late', 0) + 1
                    else:
                        rolls[ch].retrig = count
                        if hits:
                            dies[ch] = now + max(hits) * tick + lifetime(loaded[ch], last_real[ch])
                if cell.effect == EFF_O:
                    o_mem[ch] = cell.effect_arg = cell.effect_arg or o_mem[ch]
                    if not named or new_note[ch] >= 120:
                        cell.effect, cell.effect_arg = 0, 0
                        n['offset'] = n.get('offset', 0) + 1
                if cell.effect == EFF_S and (cell.effect_arg >> 4) == 0xC:
                    cut[ch] = True
            now += (speed * (1 + repeats) + extra) * 2.5 / max(tempo, 1)
    return n


def _reset_volume(cell: 'ITRow', vol: int) -> None:
    """What an instrument number does to the volume (InitNoCommand7,
    InitCommandG2): the sample's own, before the cell's volume column acts.
    `cell.vol` holds it where that column says something else."""
    vol, vc = min(vol, 64), cell.volcol
    if VC_FVUP_LO <= vc < VC_FVDN_LO:
        cell.volcol = min(64, vol + vc - VC_FVUP_LO)
    elif VC_FVDN_LO <= vc < VC_VUP_LO:
        cell.volcol = max(0, vol - (vc - VC_FVDN_LO))
    elif VC_VUP_LO <= vc <= VC_VDN_HI and cell.effect == 0 and cell.aux_effect is None and (vc - VC_VUP_LO) % 10:
        cell.aux_effect = (EFF_D, (vc - VC_VUP_LO) << 4 if vc < VC_VDN_LO else vc - VC_VDN_LO)
        cell.volcol = vol               # (as the second command: D's own memory is not told)
    elif vc < 0 or VC_VUP_LO <= vc <= VC_VDN_HI:
        cell.volcol = vol
    elif vc > VC_VOL_HI:
        cell.vol = vol


def _fold_volcol_motion(cell: 'ITRow') -> None:
    """A volume-column tone portamento (g) on a row whose effect column is
    empty moves into the effect column, as the G build_pattern_it would make of
    it anyway, so that its zero (g0: carry on at the speed in memory) is
    resolved with the rest. It shares its memory with the effect-column G
    (Schism player/effects.c: VOLFX_TONEPORTAMENTO reads mem_portanote); left
    as G $0000 it played the same, but a re-import of its export resolved it."""
    vc = cell.volcol
    if VC_TPORTA_LO <= vc <= VC_TPORTA_HI:
        cell.effect, cell.effect_arg = EFF_G, VC_TPORTA_TABLE[vc - VC_TPORTA_LO]
    else:
        return
    cell.volcol = -1


def split_fine_kl(cue_patterns: list, num_channels: int) -> int:
    """IT's K and L slide the volume as D does, fine slides included
    (Schism fx_volume_slide serves all three); Taud's K and L have no fine
    slide, so a fine one (DxF, DFx) is written as the motion's continuation
    (H $0000 / G $0000: the same memories K and L read) with the slide as a
    D in the second slot (LxxWith0Portamento-*.it). Runs after the recalls
    are resolved, so the argument is the slide itself. Returns the count."""
    n = 0
    for grid, rows in cue_patterns:
        for ch in range(min(num_channels, len(grid))):
            for r in range(rows):
                cell = grid[ch][r]
                if cell.effect not in (EFF_K, EFF_L) or cell.aux_effect is not None:
                    continue
                a = cell.effect_arg & 0xFF
                hi, lo = a >> 4, a & 0xF
                if not ((lo == 0xF and hi not in (0, 0xF)) or (hi == 0xF and lo not in (0, 0xF))):
                    continue
                cell.aux_effect = (EFF_D, a)
                cell.effect, cell.effect_arg = (EFF_H if cell.effect == EFF_K else EFF_G), 0
                n += 1
    return n


def mark_vibrato_waves_it(cue_patterns: list, num_channels: int, old_effects: bool) -> None:
    """In place, in play order (`cue_patterns` the per-position (grid, rows)
    copies): give every vibrato row (H, U, K, a volume column h) whose channel
    plays a shape other than Taud's default sine that shape's S3x value.
    build_pattern_it writes it beside the vibrato as S $3x — under Old Effects
    always, IT's DEFAULT sine then bending down first — so playback started
    later still hears it. An R has its S4x beside it always and a Y its S5x: Taud
    restarts a tremolo and a panbrello at a note unless told not to, and IT
    never does (tremolo.it)."""
    wave = [0] * num_channels
    trem_wave = [0] * num_channels
    pan_wave = [0] * num_channels
    for grid, rows in cue_patterns:
        for r in range(rows):
            for ch in range(min(num_channels, len(grid))):
                if r >= len(grid[ch]):
                    continue
                cell = grid[ch][r]
                if cell.effect == EFF_S and ((cell.effect_arg >> 4) & 0xF) == 0x3 \
                        and (cell.effect_arg & 0xF) <= 3:
                    wave[ch] = cell.effect_arg & 0xF
                elif cell.effect == EFF_S and ((cell.effect_arg >> 4) & 0xF) == 0x4 \
                        and (cell.effect_arg & 0xF) <= 3:
                    trem_wave[ch] = cell.effect_arg & 0xF
                elif cell.effect == EFF_S and ((cell.effect_arg >> 4) & 0xF) == 0x5 \
                        and (cell.effect_arg & 0xF) <= 3:
                    pan_wave[ch] = cell.effect_arg & 0xF
                elif cell.effect == EFF_R:
                    cell.trem_wave = trem_wave[ch]
                elif cell.effect == EFF_Y:
                    cell.pan_wave = pan_wave[ch]
                if (cell.effect in (EFF_H, EFF_U, EFF_K)
                      or VC_VIB_LO <= cell.volcol <= VC_VIB_HI) \
                        and it_vibrato_wave(wave[ch], old_effects) != LFO_SINE:
                    cell.vib_wave = wave[ch]


def resolve_it_vibrato(cue_patterns: list, num_channels: int, old_effects: bool) -> None:
    """In place, in play order: every vibrato as H or U with Taud's own two
    bytes, from Impulse Tracker's memory. A channel keeps ONE speed and ONE
    depth for H, U, K and the volume column's h, the depth as it swings (4y for
    H and h, y for U: IT_M_EFF.INC InitCommandH, InitCommandU,
    InitVolumeEffectH), so U00 after an H goes on at the H's depth and K at
    either's, where Taud's H, U and K each read the byte in their own scale.
    Old Effects double the depth of H and U and NOT the column's; OpenMPT and
    Schism double all three.

    A vibrato in both columns runs CommandH twice a tick: the oscillator steps
    twice, both bends are heard, and the depth is the column's unless that is 0
    (VibratoDouble.it). Two steps of a sine add up to one halfway between them,
    2 cos(half a step) times as deep, at twice the speed.

    K stays K where Taud's memory holds the vibrato; else its slide, like that
    of a D beside the column's h, is a D in the second slot. After the recalls
    (the slides'), split_fine_kl and mark_vibrato_waves_it."""
    for ch in range(num_channels):
        speed = depth = wide = 0
        held = None                             # what Taud's H/U memory plays under K
        for grid, rows in cue_patterns:
            if ch >= len(grid):
                continue
            for cell in grid[ch][:rows]:
                in_column = VC_VIB_LO <= cell.volcol <= VC_VIB_HI
                main = cell.effect in (EFF_H, EFF_U, EFF_K)
                if not (in_column or main):
                    continue
                if cell.effect in (EFF_H, EFF_U):
                    x, y = cell.effect_arg >> 4 & 0xF, cell.effect_arg & 0xF
                    speed = x or speed
                    if y:
                        depth = y * (4 if cell.effect == EFF_H else 1) * (2 if old_effects else 1)
                if in_column:
                    depth = 4 * (cell.volcol - VC_VIB_LO) or depth
                    cell.volcol = -1
                slide = cell.effect_arg if cell.effect == EFF_K or (in_column and cell.effect == EFF_D) else 0
                other = not main and cell.effect not in (0, EFF_D)
                vibrato = None
                pace = it_lfo_speed(speed, old_effects, cell.clock)
                if pace and depth:
                    swing = depth
                    if main and in_column:
                        swing, pace = depth * 2 * math.cos(math.pi * speed / 64), 2 * pace
                    if cell.place:              # periods, not pitch (play_amiga_slides)
                        at, scale = cell.place
                        units = period_depth(swing / 4 * scale, at)
                        fine = 4 * units <= 255 and (cell.effect == EFF_U or depth % 4 or units < 8)
                        units = period_depth(swing * scale, at) if fine else units
                    else:
                        fine = swing <= 23 and (cell.effect == EFF_U or depth % 4)
                        units = it_vibrato_depth(swing if fine else swing / 4)
                    byte, bit = wide_depth(units)
                    if bit != wide:             # an S $3x says so, where there is room
                        if cell.aux_effect is None and not other and not slide:
                            cell.aux_effect = (EFF_TAUD_S, bit | lfo_s_arg(
                                3, it_vibrato_wave(cell.vib_wave or 0, old_effects)))
                            cell.vib_wave, wide = None, bit
                        else:
                            byte = depth_byte(units, wide)
                    vibrato = (EFF_U if fine else EFF_H, min(255, pace) << 8 | byte)
                    if pace > 255:
                        vprint(f"    ch{ch}: a vibrato faster than H's $FF held to it")
                plain = slide >> 4 == 0 or slide & 0xF == 0
                if other:                       # the column's, beside another effect
                    if cell.aux_effect is None:
                        cell.aux_effect = vibrato
                    elif vibrato:
                        warn('noSlot', f"    ch{ch}: no free slot for a volume column's vibrato", 'vibrato')
                        continue
                elif slide and plain and vibrato and (vibrato == held or cell.aux_effect is not None):
                    cell.effect, cell.effect_arg = EFF_K, slide
                else:
                    if slide and vibrato:
                        cell.aux_effect = (EFF_D, slide)
                    elif slide:
                        vibrato = (EFF_D, slide)
                    cell.effect, cell.effect_arg = vibrato or (0, 0)
                cell.vib_wide = wide
                if vibrato and vibrato[0] != EFF_D:
                    held = vibrato if vibrato[0] == EFF_H else None


def resolve_it_global_slides(cue_patterns: list, lanes: list) -> tuple:
    """In place, in play order: every W with Taud's argument. Impulse Tracker's
    global volume is 0…128 (CommandW adds the nibble to it), Taud's 0…255, so a
    step is two of Taud's; W00 recalls the channel's last."""
    memory = {}

    def slide_of(ch, cell):
        if cell.effect != EFF_W:
            return None
        memory[ch] = arg = cell.effect_arg or memory.get(ch, 0)
        up, down = arg >> 4, arg & 0xF
        if up and down:                         # a fine one (WFF down), or nothing
            return (-2 * down, True) if up == 0xF else (2 * up, True) if down == 0xF else (0, False)
        return 2 * (up - down), False

    return place_global_slides(
        cue_patterns, lanes, slide_of,
        lambda c: c.effect == 0 and c.aux_effect is None and not VC_PDN_LO <= c.volcol <= VC_PUP_HI
        and not VC_TPORTA_LO <= c.volcol <= VC_TPORTA_HI, EFF_W)


def resolve_it_recalls(cue_patterns: list,
                       num_channels: int, compat_gxx: bool) -> None:
    """Walk in play order, resolve zero-arg recalls per-effect-per-channel.

    `cue_patterns` holds one PRIVATE (grid, rows) copy per order position
    (_build_song_payload), so a pattern played in several places resolves
    each recall against the memory of the place it is played in.

    IT effect memory groups:
      - D / K / L: shared vol-slide cohort
      - E / F / G: one shared pitch-slide cohort, the volume column's e, f and
        g with them; under Compatible Gxx (header bit 5, `compat_gxx`) G and g
        have a slot of their own (IT_M_EFF.INC InitCommandG :809, and OpenMPT
        and Schism alike; ITTECH.TXT has it the wrong way round)
      - All others: private slots

    Old Effects changes none of this: IT reads that flag for H, I, O, R and U
    alone, and an E00, F00 or J00 recalls under it as ever.

    A cell may slide the pitch in both its columns. Each does so on its own, but
    out of the one memory: under E or F the effect's parameter is written last,
    so both go by it (v114 beside E02 is E02 twice); under G or L the volume
    column's is, and a `g` there sets both going (DoubleSlide.it).

    A Q whose y is 0, or that has nothing to recall, strikes on every tick: the
    countdown it loads is 0, and CommandQ takes one off before it looks
    (IT_M_EFF.INC :2505; OpenMPT and Schism alike). That is a y of 1; Taud's Q
    $x000 does nothing (ScreamTracker 3's rule).

    V, W, X, H and U are excluded from IT_MEM_EFFECTS and are not resolved here:
    V00 and X00 in IT mean 0 and recall nothing (X00 is hard left: InitCommandX,
    it_channels.py), and the others have passes of
    their own (resolve_it_global_slides, resolve_it_vibrato).
    """
    # last_mem[ch][eff_key] = last_non_zero_arg
    # eff_key: integer 1-26 for most effects; we merge cohorts by normalising.
    last_mem = [{} for _ in range(num_channels)]

    def cohort_key(cmd):
        if cmd in (EFF_D, EFF_K, EFF_L):
            return EFF_D   # vol-slide cohort
        if cmd in (EFF_E, EFF_F) or (cmd == EFF_G and not compat_gxx):
            return EFF_E
        return cmd

    taud_g = [0] * num_channels             # what Taud's L would glide at

    def column_motion(ch, cell):
        """The volume column's e, f or g beside an effect: its memory, and a
        zero as the value it recalls."""
        vc = cell.volcol
        for lo, hi, cmd in ((VC_PDN_LO, VC_PDN_HI, EFF_E), (VC_PUP_LO, VC_PUP_HI, EFF_F),
                            (VC_TPORTA_LO, VC_TPORTA_HI, EFF_G)):
            if not lo <= vc <= hi:
                continue
            by, key = vc - lo, cohort_key(cmd)
            arg = VC_TPORTA_TABLE[by] if cmd == EFF_G else 4 * by
            if arg:
                last_mem[ch][key] = arg
            elif last_mem[ch].get(key) and cell.aux_effect is None:
                arg = last_mem[ch][key]
                cell.aux_effect, cell.volcol = (cmd, arg), -1
            if cmd == EFF_G:
                taud_g[ch] = arg or taud_g[ch]

    sounds = [None] * num_channels          # the note struck last, and what a glide
    goal = [None] * num_channels            # since is after

    def glide_from_nothing(ch, cell):
        """An L while no E, F or G has given the glide a speed. IT never sets its
        direction either, and runs it downwards at 0 (InitCommandG3 leaves
        before InitCommandG8, CommandL calls CommandG all the same): a target
        above the note is found passed at once and jumped to, on the row's
        second tick, and one below is never reached (LxxWith0Portamento-*.it;
        with linear slides that one sinks by 1 Hz a tick, which is left out)."""
        to, slide = goal[ch], cell.effect_arg
        if to is None or sounds[ch] is None or to <= sounds[ch]:
            cell.effect = EFF_D if slide else 0
            if 0 <= cell.note <= 119:
                cell.note = -1
        elif cell.aux_effect is None:
            cell.effect, cell.effect_arg, cell.note = EFF_G, 16 * (to - sounds[ch]), to
            cell.aux_effect = (EFF_D, slide) if slide else None
            sounds[ch], goal[ch], taud_g[ch] = to, None, cell.effect_arg

    for grid, rows in cue_patterns:
        for r in range(rows):
            for ch in range(num_channels):
                if ch >= len(grid):
                    continue
                cell = grid[ch][r]
                if cell.effect == 0:
                    _fold_volcol_motion(cell)
                vc, late = cell.volcol, cell.effect in (EFF_G, EFF_L)
                slides = VC_PDN_LO <= vc <= VC_PUP_HI
                if not late:
                    column_motion(ch, cell)
                if 0 <= cell.note <= 119:
                    tied = sounds[ch] is not None and (late or VC_TPORTA_LO <= vc <= VC_TPORTA_HI)
                    sounds[ch], goal[ch] = (sounds[ch], cell.note) if tied else (cell.note, None)
                elif cell.note == IT_NOTE_CUT:
                    sounds[ch] = goal[ch] = None
                if cell.effect not in IT_MEM_EFFECTS:
                    continue
                key = cohort_key(cell.effect)
                if cell.effect_arg == 0:
                    cell.effect_arg = last_mem[ch].get(key, 0)
                else:
                    last_mem[ch][key] = cell.effect_arg
                if cell.effect == EFF_Q and not cell.effect_arg & 0xF:
                    cell.effect_arg |= 1    # a count of 0 is over at once: a strike on every tick
                if late:
                    column_motion(ch, cell)
                if cell.effect == EFF_G and VC_TPORTA_LO <= vc <= VC_TPORTA_HI:
                    by = VC_TPORTA_TABLE[vc - VC_TPORTA_LO] or cell.effect_arg
                    cell.effect_arg, cell.volcol, cell.aux_effect = 2 * by, -1, None
                    taud_g[ch] = 0
                    continue
                if slides and cell.effect in (EFF_E, EFF_F) and cell.effect_arg < 0xE0:
                    cell.volcol, down = -1, vc <= VC_PDN_HI
                    if down == (cell.effect == EFF_E):
                        by = 2 * cell.effect_arg        # ($E0…$FF would be a fine slide)
                        cell.effect_arg, cell.aux_effect = by if not 0xE0 <= by <= 0xFF else 0xDF if by < 0xF0 else 0x100, None
                    else:
                        cell.effect = cell.effect_arg = 0
                        cell.aux_effect = None
                if cell.effect == EFF_G:
                    if not cell.effect_arg and taud_g[ch]:      # a G00 with nothing in memory
                        cell.effect = 0                         # glides nowhere, but names a target
                        if sounds[ch] is not None and 0 <= cell.note <= 119:
                            cell.note = -1
                    taud_g[ch] = cell.effect_arg or taud_g[ch]
                elif cell.effect == EFF_L:
                    # L glides at G's memory, which an E or F may have changed.
                    g = last_mem[ch].get(cohort_key(EFF_G), 0)
                    if not g:
                        glide_from_nothing(ch, cell)
                    elif g != taud_g[ch] and cell.aux_effect is None:
                        cell.aux_effect = (EFF_D, cell.effect_arg) if cell.effect_arg else None
                        cell.effect, cell.effect_arg, taud_g[ch] = EFF_G, g, g


def unglide_sample_switches(cue_patterns: list, num_channels: int,
                            instruments: list, compat_gxx: bool) -> int:
    """Instrument mode without Compatible Gxx: a tone portamento beside an
    INSTRUMENT NUMBER, whose note maps to ANOTHER sample than the one the channel
    plays, switches to that sample (IT_M_EFF.INC InitCommandG; PortaInsNum.it,
    gxsmp2.it; without a number the old one glides on:
    InstrAfterMultisamplePorta.it), where a
    Taud glide stays on the sounding note's patch (engine spec §5.4,
    rebind_patch). Such a row says Z $D100, which takes the note's sample and
    glides on. Where its cell has no slot left, it loses its portamento and
    strikes the note: the right sample, without the glide into it. With
    Compatible Gxx IT keeps the old sample, as Taud does, and nothing changes.
    Runs after resolve_it_recalls (a removed G no longer feeds the G memory).
    Returns (rows that take the sample, rows struck)."""
    if not instruments or compat_gxx:
        return 0, 0
    cur_inst = [0] * num_channels
    cur_smp = [None] * num_channels
    taken = changed = 0
    for grid, rows in cue_patterns:
        for r in range(rows):
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                if cell.inst > 0:
                    cur_inst[ch] = cell.inst
                if cell.note == IT_NOTE_CUT:
                    cur_smp[ch] = None
                if not (0 <= cell.note <= 119):
                    continue
                inst = cur_inst[ch]
                ins = instruments[inst - 1] if 0 < inst <= len(instruments) else None
                kb = getattr(ins, 'keyboard', None)
                smp = kb[cell.note] if kb else None
                porta = (cell.effect in (EFF_G, EFF_L)
                         or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI)
                if porta and cur_smp[ch] is not None and cell.inst <= 0:
                    continue
                column = VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI
                if porta and cur_smp[ch] is not None and smp != cur_smp[ch] and (
                        cell.aux_effect is None and (cell.effect == 0 if column else cell.effect in (EFF_G, EFF_L))):
                    if column:          # the glide out of its column, the sample beside it
                        cell.effect, cell.effect_arg = EFF_G, VC_TPORTA_TABLE[cell.volcol - VC_TPORTA_LO]
                        cell.volcol = -1
                    cell.aux_effect = (EFF_TAUD_Z, PLUMB_TAKE_SAMPLE)
                    taken += 1
                elif porta and cur_smp[ch] is not None and smp != cur_smp[ch]:
                    if cell.effect == EFF_G:
                        cell.effect, cell.effect_arg = 0, 0
                    elif cell.effect == EFF_L:
                        cell.effect = EFF_D
                    if VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI:
                        cell.volcol = -1
                    # IT's switch is the SAME voice; a strike hands the old
                    # note to the New Note Action, so cut what it leaves
                    # (S70 runs after the trigger, engine spec §5).
                    if ins is not None and ins.nna != 0 and cell.aux_effect is None:
                        cell.aux_effect = (EFF_S, 0x70)
                    cell.glided = True
                    changed += 1
                cur_smp[ch] = smp
    return taken, changed


def resolve_it_macros(cue_patterns: list, num_channels: int, midi: dict,
                      instruments: list = None) -> tuple:
    """Walk in play order and turn each Zxx into the filter writes its macro
    makes (EFF_ZCUT / EFF_ZRES; a second write rides the volume column's aux
    slot when that is free). SFx is per channel and persists, as in IT.

    IT keeps a cutoff and a resonance for each CHANNEL; a struck note loads its
    instrument's own, where it has them (InitPlayInstrument). Cutoff 127 with no
    resonance is no filter, but only a new note takes one off: on a note that
    sounds it changes nothing (MMXMSAM.INC; recorded in IT 2.14 with "MMX,
    Filtered" mixing, and OpenMPT alike: FilterPortaSmpChange.it). Taud keeps
    them for the INSTRUMENT, so a struck note says them too where they are not
    what its instrument has (as far as it has a free slot).
    Returns (converted, dropped)."""
    active = [0] * num_channels
    last_note = [0] * num_channels
    last_off = [0] * num_channels
    cur = [0] * num_channels
    chan = [[127, 0] for _ in range(num_channels)]
    has = {}                                # instrument → what Taud's filters it by
    done = dropped = 0

    def own(i):
        ins = instruments[i - 1] if instruments and 0 < i <= len(instruments) else None
        return getattr(ins, 'ifc', 255), getattr(ins, 'ifr', 255)

    def record(i):                          # as build_sample_inst_bin_it writes it
        cut, res = own(i)
        return [255 if cut == 254 and res in (0, 255) else cut, res % 255]

    for grid, rows in cue_patterns:
        for r in range(rows):
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                strikes = 0 <= cell.note <= 119 and not (cell.glided or _row_carries_tone_porta(cell))
                if 0 <= cell.note <= 119:
                    last_note[ch] = cell.note
                if cell.inst > 0:
                    cur[ch] = cell.inst
                state = chan[ch]
                if strikes and cur[ch]:
                    cut, res = own(cur[ch])
                    if cut < 255:
                        state[0] = cut // 2
                    if res < 255:
                        state[1] = res // 2
                if cell.effect == EFF_O and cell.effect_arg:
                    last_off[ch] = cell.effect_arg
                if cell.effect == EFF_S and (cell.effect_arg >> 4) == 0xF:
                    active[ch] = cell.effect_arg & 0xF
                told = False
                if cell.effect == EFF_Z:
                    p = cell.effect_arg
                    macro = midi['sfx'][active[ch]] if p < 0x80 else midi['zxx'][p & 0x7F]
                    buf = eval_it_macro(macro, p, ch, last_note[ch], last_off[ch])
                    msgs = [] if buf is None else it_filter_messages(buf)
                    for kind, v in msgs:
                        if kind == 'reset':     # FA/FC/FF
                            state[:] = 127, 0
                        else:
                            state[kind == 'res'] = min(127, v)
                    if buf is None:
                        warn('command', f"    dropped Z{p:02X} ('{macro}': reads playback state) at ch{ch} row{r}", 'Zxx')
                    elif buf and not msgs:
                        warn('command', f"    dropped Z{p:02X} ('{macro}': no filter's) at ch{ch} row{r}", 'Zxx')
                    told = bool(msgs)
                    dropped += not told
                    cell.effect, cell.effect_arg = 0, 0
                open_ = state == [127, 0]
                if not cur[ch] or not (strikes or told and not open_):
                    done += told
                    continue
                if cur[ch] not in has:
                    has[cur[ch]] = record(cur[ch])
                want = [255 if open_ else 2 * state[0], 2 * state[1]]
                for k, op in ((0, EFF_ZCUT), (1, EFF_ZRES)):
                    if want[k] == has[cur[ch]][k] or (k and open_):
                        continue
                    if cell.effect == 0:
                        cell.effect, cell.effect_arg = op, want[k]
                    elif cell.aux_effect is None and not _wants_aux(cell):
                        cell.aux_effect = (op, want[k])
                    else:
                        dropped += told
                        if told:
                            warn('noSlot', f"    ch{ch} row{r}: no free slot for the filter's {'resonance' if k else 'cutoff'}", 'filter')
                        continue
                    has[cur[ch]][k] = want[k]
                done += told
    return done, dropped


def _wants_aux(cell: 'ITRow') -> bool:
    """Whether the cell's volume column still needs its second effect slot."""
    vc = cell.volcol
    return VC_PDN_LO <= vc <= VC_PUP_HI or VC_TPORTA_LO <= vc <= VC_TPORTA_HI


def _row_carries_tone_porta(cell: 'ITRow') -> bool:
    """Does this IT cell reach the Taud pattern carrying a tone portamento?

    Main-column G and L always do. A volume-column g does wherever
    build_pattern_it finds it one of the cell's two slots: not beside an effect
    whose own second command has the other. There it is dropped, so the row is
    NOT "connected" in the output and must keep its instrument byte.
    """
    if cell.effect in (EFF_G, EFF_L):
        return True
    if VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI:
        return cell.effect == 0 or cell.aux_effect is None
    return False


def slide_clock(cue_patterns: list, num_channels: int, speed: int) -> tuple:
    """The song's rows as they are played, pattern loops gone round:
    ([(row of the song, its ticks, passes)], how many rows the song has, those
    played more than once)."""
    clock, count = [], 0
    for grid, rows in cue_patterns:
        def loops(r):
            cells = [(ch, grid[ch][r]) for ch in range(min(num_channels, len(grid)))]
            return [(ch, 'L' if c.effect_arg >> 4 == 0xB else 'E', c.effect_arg & 0xF) for ch, c in cells
                    if c.effect == EFF_S and c.effect_arg >> 4 in (0xB, 0xE)]

        for r in loops_gone_round(rows, loops):
            speed, repeats, extra = row_clock(grid, r, num_channels, speed)
            clock.append((count + r, max(speed + extra, 1), repeats + 1))
        count += rows
    return clock, count, {r for _, r in looped_rows([(0, r) for r, _, _ in clock])}


def struck_sample(instruments: list, samples: list, inst: int, note: int) -> tuple:
    """(C5Speed of the sample `inst` has for `note`, the key it plays it at)."""
    smp, key = inst, note
    if instruments:
        ins = instruments[inst - 1] if 0 < inst <= len(instruments) else None
        if ins is None or not ins.keyboard:
            return 8363, note
        smp, key = ins.keyboard[note], ins.kb_notes[note]
    sm = samples[smp - 1] if 0 < smp <= len(samples) else None
    return (sm.c5_own, key) if sm is not None else (8363, note)


def slides_to_note(cell: 'ITRow') -> bool:
    """Whether the cell has a tone portamento, in whichever column."""
    return cell.effect in (EFF_G, EFF_L) or VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI \
        or (cell.aux_effect is not None and cell.aux_effect[0] == EFF_G)


# What Impulse Tracker's slide tables (IT_MUSIC.ASM FineLinearSlide*Table, by
# 1/768 octave up to 15, LinearSlide*Table, by 1/192) have that is not
# 65536 x 2^±n, rounded: misprints, and heard (EE7 slides as EE3 does).
IT_SLIDE_MISPRINTS = {
    (768, -1): {7: 65359, 11: 64888, 15: 64645},
    (192, -1): {85: 48128, 132: 40639, 133: 40566, 135: 40253, 214: 30226},
    (192, 1): {21: 70693, 35: 73563, 108: 96784, 152: 113453, 201: 135399, 243: 156569},
}


def it_slide_tick(freq: int, units: int, sign: int, tables: bool) -> int:
    """One tick of a linear slide by `units`, 1/64 semitone each: Impulse
    Tracker keeps the FREQUENCY, in whole hertz.

    Up to 2.14p3 it multiplies by a table and drops the fraction (IT_MUSIC.ASM
    PitchSlideUpLinear, PitchSlideDownLinear, the USEFPUCODE = 0 side), so every
    tick loses up to a hertz: IT.EXE's E01 over 200 ticks from C-5 goes 1279
    cents down, its F01 1235 up. The released source, which stamps its files
    2.17, rounds, and so does OpenMPT (Snd_fx.cpp DoFreqSlide): 1250."""
    if not tables:
        return max(1, min(0x7FFFFFFF, half_up(freq * 2 ** (sign * units / 768))))
    n, per = (units, 768) if units <= 15 else (units >> 2, 192)
    by = IT_SLIDE_MISPRINTS.get((per, sign), {}).get(n) or half_up(65536 * 2 ** (sign * n / per))
    return max(1, min(0x7FFFFFFF, freq * by >> 16))


# How far, in note-word units, a tone portamento under way at the module's own
# speed may get from Impulse Tracker's before a cell has another (5 cents).
GLIDE_SLACK = 17


def play_linear_slides(cue_patterns: list, num_channels: int, instruments: list,
                       samples: list, speed: int, tables: bool) -> int:
    """In place, in play order, for a song with linear slides: the slides that
    `round(× 64/3)` a tick would leave beside Impulse Tracker's.

    A unit of IT's coarse slide is 21⅓ of Taud's steps, so an E01 written as 21
    is a cent off after ten ticks, and IT itself slides a frequency in whole
    hertz (it_slide_tick; `tables`, header.slide_tables). Each channel is played
    here in IT's frequency, Taud's lane beside it, and what one row leaves over
    the next one makes up, as FT2Voice.slide does in xm2taud:

    - E, F and the volume column's e, f, fine and extra-fine ones too: the step
      that ends the row nearest to IT (InstrAfterMultisamplePorta.it).
    - G, L and the column's g keep the module's speed while they are within
      GLIDE_SLACK of IT's; a glide that arrives there arrives here, on that row,
      and one that stops short stops where IT's does. A g beside a D is an L only where L would glide at its speed.
    - EE0 and its like slide nothing.

    A row in a pattern loop is one cell and several passes: it keeps the plain
    step, and the rows after the loop make up for it.

    After resolve_it_recalls, split_fine_kl and unglide_sample_switches. Returns
    how many cells have a step of their own."""
    clock, count, looped = slide_clock(cue_patterns, num_channels, speed)
    changed = 0

    def named(zone, note):
        """(IT's frequency for the note on the sample `zone` = (C5Speed, how
        far off the note its key is), its pitch in Taud)."""
        return max(1, zone[0] * half_up(65536 * 2 ** ((note + zone[1] - 60) / 12)) >> 16), encode_note_it(note)

    for ch in range(num_channels):
        cells = [grid[ch][r] for grid, rows in cue_patterns if ch < len(grid) for r in range(rows)]
        if len(cells) != count or not any(
                slides_to_note(c) or c.effect in (EFF_E, EFF_F) or VC_PDN_LO <= c.volcol <= VC_PUP_HI for c in cells):
            continue
        loaded, porta, memory = 0, 0, 0     # the instrument; G's speed, IT's and Taud's
        freq = base = None                  # IT's channel; (a frequency, the pitch Taud has for it)
        goal = aim = None                   # its glide's target; Taud's
        lane = 0.0                          # where Taud's lane is
        zone = (8363, 0)                    # the sample that sounds
        for i, (at, ticks, passes) in enumerate(clock):
            cell, fixed = cells[at], at in looped
            n = (ticks - 1) * passes
            if cell.inst > 0:
                loaded = cell.inst
            noted, gliding = 0 <= cell.note <= 119, slides_to_note(cell)
            if noted:
                c5, key = struck_sample(instruments, samples, loaded, cell.note)
                new = max(1, c5), key - cell.note
                if not (gliding and freq is not None):
                    zone, goal, aim = new, None, None
                    base = named(zone, cell.note)
                    freq, lane = base
                    if cell.effect == EFF_S and cell.effect_arg >> 4 == 0xD:
                        n = max(0, n - (cell.effect_arg & 0xF))
                else:
                    if cell.aux_effect == (EFF_TAUD_Z, PLUMB_TAKE_SAMPLE):  # the new sample at the old one's rate
                        by = 4096 * (math.log2(zone[0] / new[0]) + (zone[1] - new[1]) / 12)
                        zone, lane, base = new, lane + by, (base[0], base[1] + by)
                    goal = named(zone, cell.note)
                    aim = goal[1]
            elif cell.note == IT_NOTE_CUT:
                freq = goal = aim = None

            def where():
                return max(0x20, min(0xFFFF, base[1] + 4096 * math.log2(freq / base[0])))

            def slide(cmd, arg):
                """One E or F: (cmd, arg) to write, or None for nothing."""
                nonlocal freq, lane, changed
                hi, lo = arg >> 4, arg & 0xF
                fine = hi >= 0xE
                if fine and not lo:
                    return None
                units, times = (lo * 4 if hi == 0xF else lo) if fine else arg * 4, passes if fine else n
                step = plain = half_up(units * 16 / 3)
                if freq is None or not times:
                    return cmd, arg
                sign = -1 if cmd == EFF_E else 1
                for _ in range(times):
                    freq = it_slide_tick(freq, units, sign, tables)
                if not fixed and 0x20 < where() < 0xFFFF:       # (past Taud's range the plain one will do)
                    step = min(0xFFF if fine else 0xEFFF, half_up((where() - lane) * sign / times))
                    if step < 1:                # (IT's F01 moves nothing under 277 Hz)
                        changed += 1
                        return None
                lane = max(0x20, min(0xFFFF, lane + sign * step * times))
                if step == plain:
                    return cmd, arg
                changed += 1
                return EFF_TAUD_E if cmd == EFF_E else EFF_TAUD_F, 0xF000 | step if fine else step

            if cell.effect in (EFF_E, EFF_F):
                cell.effect, cell.effect_arg = slide(cell.effect, cell.effect_arg) or (0, 0)
            if cell.aux_effect is not None and cell.aux_effect[0] in (EFF_E, EFF_F):
                cell.aux_effect = slide(*cell.aux_effect)
            elif VC_PDN_LO <= cell.volcol <= VC_PUP_HI:
                down = cell.volcol <= VC_PDN_HI
                was = EFF_E if down else EFF_F, 4 * (cell.volcol - (VC_PDN_LO if down else VC_PUP_LO))
                now = slide(*was) if was[1] else was
                if now != was and cell.aux_effect is None:
                    cell.aux_effect, cell.volcol = now, -1

            if not gliding:
                continue
            column = VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI
            recalls = cell.effect == EFF_L or (cell.effect == EFF_D and cell.effect_arg != 0)
            if cell.effect == EFF_G:
                porta = cell.effect_arg or porta
            elif column:
                porta = VC_TPORTA_TABLE[cell.volcol - VC_TPORTA_LO] or porta
            elif cell.effect != EFF_L:
                porta = cell.aux_effect[1] or porta
            plain = half_up(porta * 64 / 3)
            pace = memory if cell.effect == EFF_L else plain
            fitted = pace
            if freq is not None and goal is not None and porta and n:
                sign = 1 if goal[0] > freq else -1
                arrived = 0
                for k in range(1, n + 1):
                    freq = it_slide_tick(freq, porta * 4, sign, tables)
                    if (goal[0] - freq) * sign <= 0:
                        freq, base, arrived = goal[0], goal, k
                        break
                way = 0 if aim is None else aim - lane
                if arrived:
                    goal = None
                    if pace * n + (2 if cell.effect == EFF_L else 0) < abs(way):    # (its next tick would do)
                        fitted = math.ceil(abs(way) / arrived - 1e-9)
                elif way:
                    want = abs(where() - lane) if (where() - lane) * way > 0 else 0
                    goes_on = cell.effect == EFF_L or (i + 1 < len(clock) and slides_to_note(cells[clock[i + 1][0]]))
                    if abs(min(pace * n, abs(way)) - want) > (GLIDE_SLACK if goes_on else 0):
                        fitted = max(1, half_up(want / n))
            if not fixed and fitted != pace and (cell.effect != EFF_L or cell.aux_effect is None):
                pace = min(0xFFFF, fitted)
                changed += 1
            # An L glides at the G before it, so one at another speed is a G and a D.
            if recalls and pace and pace != memory and cell.aux_effect is None:
                cell.aux_effect = (EFF_D, cell.effect_arg) if cell.effect_arg else None
                cell.effect, cell.effect_arg = EFF_G, porta
                if column:
                    cell.volcol = -1
            elif recalls:
                pace = memory
            if pace != plain and cell.effect != EFF_L:
                cell.glide = pace
            memory = pace or memory
            if aim is not None:
                way = aim - lane
                lane = aim if pace * n + 2 >= abs(way) else lane + math.copysign(pace * n, way)
                aim = None if lane == aim else aim
    return changed


def play_amiga_slides(cue_patterns: list, num_channels: int, instruments: list,
                      samples: list, speed: int) -> None:
    """In place, in play order, for a song with Amiga slides: every slide,
    glide and vibrato in Taud's own numbers.

    Impulse Tracker slides the FREQUENCY the sample is played at by a number of
    periods (IT_MUSIC.ASM PitchSlideUpAmiga: f = f K / (K - x f), K = 1712 x
    8363), so a period is the sample's C5Speed as much as the note's, and a
    slide goes further the higher the sample was recorded. Taud's E and F count
    periods of the WRITTEN note, its G and H pitch. So each channel is played
    here in Taud's periods (428 at C4; a unit of IT's coarse slide is one, times
    C5Speed / 8363 and the key's transposition), the Taud lane beside it
    (TaudLane), and each cell says what brings the lane to the same place:

    - E, F and the volume column's e, f, fine and extra-fine ones too, the
      rounding carried on to the next (EE1 alone is under a period).
    - G, L and the column's g slide in periods as well (CommandG calls the same
      routine), so their speed in pitch depends on where the glide is.
    - cell.place keeps (period, scale) for a vibrato's depth (resolve_it_vibrato).

    Pattern loops are gone round. The cells are those of the first time through,
    but for the glides, which are written for all of them (fit_glides);
    stop_short_glides then pauses what a pass leaves over.

    After resolve_it_recalls, split_fine_kl and unglide_sample_switches. The
    arguments of E, F and G are Taud's from here on (encode_effect_it)."""
    clock, count, looped = slide_clock(cue_patterns, num_channels, speed)

    def tuning(inst, note):
        """The struck sample's rate against 8363 Hz, as the key plays it."""
        rate, key = struck_sample(instruments, samples, inst, note)
        return rate / 8363 * 2 ** ((key - note) / 12)

    glides = slides_to_note

    for ch in range(num_channels):
        cells = [grid[ch][r] for grid, rows in cue_patterns if ch < len(grid) for r in range(rows)]
        if len(cells) != count:
            continue
        asked = [copy.copy(cell) for cell in cells] if looped else cells        # …and as IT reads them
        fresh, played, written, struck = set(looped), [], {}, set()
        lane, loaded = TaudLane(), 0
        period = goal = None            # where Impulse Tracker's channel is, in Taud's periods
        scale, porta = 1.0, 0
        for i, (at, ticks, passes) in enumerate(clock):
            cell = cells[at] if at not in looped or at in fresh else copy.copy(asked[at])
            fresh.discard(at)
            if at in looped or (i and clock[i - 1][0] in looped):
                lane.g = -1                 # what G remembers may be another pass's: no L
            n = (ticks - 1) * passes
            if cell.inst > 0:
                loaded = cell.inst
            noted = 0 <= cell.note <= 119
            gliding = glides(cell)
            if noted and not (gliding and lane.active):
                scale = tuning(loaded, cell.note)
                lane.strike(encode_note_it(cell.note), loaded)
                period, goal = amiga_period(lane.pitch), None
                played.append((i, at, None))
                struck.add(at)
                if cell.effect == EFF_S and cell.effect_arg >> 4 == 0xD:
                    n = max(0, n - (cell.effect_arg & 0xF))
            elif noted:
                if cell.aux_effect == (EFF_TAUD_Z, PLUMB_TAKE_SAMPLE):      # the new sample at the old one's rate
                    before, scale = scale, tuning(loaded, cell.note)
                    lane.pitch = note_pitch(lane.pitch + 4096 * math.log2(before / scale))
                    period = amiga_period(lane.pitch)
                goal = amiga_period(encode_note_it(cell.note))
            elif cell.note == IT_NOTE_CUT:
                lane.active = False
            cell.place = (period, scale) if lane.active else None

            def slide(cmd, arg):
                """One E or F, as (cmd, Taud's argument) or None for nothing."""
                nonlocal period
                hi, lo = arg >> 4, arg & 0xF
                fine = hi >= 0xE
                by = (lo if hi == 0xF else lo / 4) if fine else arg
                times = passes if fine else n
                if not lane.active:
                    return (cmd, 0xF000 | half_up(by) if fine else by) if half_up(by) else None
                period = max(1.0, period + (by if cmd == EFF_E else -by) * scale * times)
                op, step = lane.slide(amiga_pitch(period), times, 0xFFF if fine else 0xEFFF)
                return (EFF_E if op == TOP_E else EFF_F, 0xF000 | step if fine else step) if step else None

            moved = [slide(cell.effect, cell.effect_arg)] if cell.effect in (EFF_E, EFF_F) else []
            if moved:
                cell.effect, cell.effect_arg = moved[0] or (0, 0)
            if cell.aux_effect is not None and cell.aux_effect[0] in (EFF_E, EFF_F):
                cell.aux_effect = slide(*cell.aux_effect)
            elif VC_PDN_LO <= cell.volcol <= VC_PUP_HI and cell.aux_effect is None:
                down = cell.volcol <= VC_PDN_HI
                by = 4 * (cell.volcol - (VC_PDN_LO if down else VC_PUP_LO))
                cell.aux_effect, cell.volcol = slide(EFF_E if down else EFF_F, by) if by else None, -1
            if moved and moved[0] and moved[0][1] < 0xF000 and lane.active and cell.aux_effect is None and not _wants_aux(cell):
                op, rest = lane.slide_rest(amiga_pitch(period))
                if rest:
                    cell.aux_effect = EFF_E if op == TOP_E else EFF_F, rest

            if not gliding:
                continue
            column = VC_TPORTA_LO <= cell.volcol <= VC_TPORTA_HI
            if cell.effect == EFF_G:
                porta = cell.effect_arg or porta
            elif column:
                porta = VC_TPORTA_TABLE[cell.volcol - VC_TPORTA_LO] or porta
            elif cell.effect != EFF_L:
                porta = cell.aux_effect[1] or porta
            was, note, g, lane.glided, here = lane.g, 0, 0, None, lane.pitch
            if lane.active and goal is not None and porta and n:
                step, far = porta * scale, abs(goal - period)
                arrives = max(1, math.ceil(far / step - 1e-9))
                arrives = arrives if arrives <= n else 0
                end = goal if arrives else period + (step if goal > period else -step) * n
                after = asked[clock[i + 1][0]] if i + 1 < len(clock) else None
                goes_on = after is None or glides(after) or (
                    0 <= after.note <= 119 and not (after.effect == EFF_S and after.effect_arg >> 4 == 0xD))
                by = step if goal > period else -step
                note, g = lane.glide(amiga_pitch(goal), amiga_pitch(end), arrives, n, goes_on, [
                    amiga_pitch(period + by * t if t < arrives else goal) for t in range(1, arrives + 1)])
                period, goal = end, None if arrives else goal
            elif porta and period is not None:
                g = max(1, min(0xFFFF, half_up(porta * scale * 4096 / math.log(2) / period)))
            if looped and g and lane.active:
                turn = lane.glided or GlidePass(here, None, here, n, True, 0, g)
                turn.units = porta * scale
                played.append((i, at, turn))
                if at in looped:
                    note = turn.note = note or (note_pitch(encode_note_it(cell.note)) if noted else 0)
                    written.setdefault(at, (note, g, True))
            if note:
                cell.pitch = note
            if not g:
                g = max(1, half_up(porta * 64 / 3)) if porta else 0
            if column:
                cell.volcol = -1
            slid = cell.effect_arg if cell.effect in (EFF_D, EFF_L) else 0
            if cell.effect == EFF_G:
                cell.effect_arg = g
            elif cell.effect in (EFF_D, EFF_L):
                plain = slid >> 4 == 0 or slid & 0xF == 0
                if g == was and slid and plain:
                    cell.effect = EFF_L
                elif not slid:
                    cell.effect, cell.effect_arg = EFF_G, g
                elif cell.aux_effect is None or cell.aux_effect[0] == EFF_G:
                    cell.effect, cell.effect_arg, cell.aux_effect = EFF_G, g, (EFF_D, slid)
                elif cell.effect != EFF_L:
                    warn('noSlot', f"    ch{ch}: no free slot for a volume column's portamento", 'glide')
            elif column and cell.aux_effect is not None:
                warn('noSlot', f"    ch{ch}: no free slot for a volume column's portamento", 'glide')
            else:
                cell.aux_effect = (EFF_G, g)

        if not written:
            continue
        # (Beside an instrument number Taud's E or F strikes a note.)
        slides = period_slides(played, looped)
        if any(cells[at].inst > 0 or EFF_G not in (cells[at].effect, (cells[at].aux_effect or (0,))[0]) for at in slides):
            slides = {}
        for at, by in slides.items():
            cell, slide = cells[at], (EFF_F if by > 0 else EFF_E, abs(by))
            cell.note, cell.pitch = -1, None
            if cell.effect == EFF_G:
                cell.effect, cell.effect_arg = slide
            else:
                cell.aux_effect = slide
            written.pop(at, None)
        played = [(i, at, None if at in slides else p) for i, at, p in played]
        for at, (note, g, _) in fit_glides(played, written, struck | set(slides), dict.fromkeys(written, True)).items():
            cell = cells[at]
            if (note, g) == written[at][:2]:
                continue
            cell.pitch = note or cell.pitch
            if cell.effect == EFF_G:
                cell.effect_arg = g
            elif cell.aux_effect is not None and cell.aux_effect[0] == EFF_G:
                cell.aux_effect = (EFF_G, g)


def drop_porta_retriggers(cue_patterns: list, num_channels: int, compat_gxx: bool = False,
                          inst_mode: bool = True, instruments: list = (), samples: list = ()) -> int:
    """Strip the instrument byte from note rows tied by tone portamento.

    THE IMPULSE TRACKER BUG THIS WORKS AROUND. In IT, a row carrying a note, an
    instrument number AND a tone portamento does not reset the instrument's
    envelopes — the envelopes carry on from wherever the previous note left
    them, whether or not the instrument's Carry flag is set. Schism's
    csf_instrument_change says so outright (player/effects.c):

        reset_env = (!chan->length)
                 || (inst_column && porta && (csf->flags & SONG_COMPATGXX))
                 || (inst_column && !porta && (NOTEFADE|KEYOFF) && ITOLDEFFECTS);

    — with Compatible Gxx off, which is the ordinary case, an instrument next
    to a porta simply never reaches env_reset. The comment above it in Schism
    ("Conditions experimentally determined... Seems like it's just a total mess
    though") is the state of the art on WHY. OpenMPT carries the same quirk as
    kITPortamentoInstrument / kITEnvelopeReset and was still fixing corners of
    it in 1.32.11 ("Envelope Carry may not resume the envelope from the correct
    position when there is both an instrument number and tone portamento next
    to a note").

    The Taud engine deliberately does NOT reproduce it: an instrument byte on a
    porta row re-attacks the four envelope playheads (TAUD_ENGINE_SPEC §5.4,
    item 124), which is FastTracker's rule and the one a tracker musician can
    predict. Envelope carry is spelled out instead, in the LOOP word's `c` bit,
    where it is a property of the instrument rather than an accident of the row.

    So the conversion happens HERE: a note tied by G or L that names the
    instrument the channel already holds loses the instrument byte, which is
    what an IT author's ear expects and what the same passage would be written
    as by hand. The byte is dropped ONLY when it names the SAME instrument —
    that is the case where IT reloads nothing at all (Schism returns early at
    `psmp == chan->ptr_sample`, clearing KEYOFF only when the instrument
    changed), so nothing else is lost with it. A porta row naming a DIFFERENT
    instrument keeps its byte: there IT does swap the sample and clear the
    key-off, and Taud's re-attack is much the closer of the two readings.

    What the number does do beside a glide, in either mode, is put the volume
    back to the sample's own (InitCommandG2; recorded in IT.EXE), so that is
    written in its place.

    Under Compatible Gxx IT does start them over (IT_M_EFF.INC InitCommandG18;
    Off-Porta-CompatGxx.it), as Taud does for the byte: there it stays. In
    sample mode there is nothing to start over, and the old sample plays on
    whatever number stands beside the glide (InitGXXCompat1): every one goes.

    Walks in play order, so "the instrument the channel already holds" is the
    real one — the same per-position walk as resolve_it_recalls. Returns the
    number of instrument bytes dropped.
    """
    if compat_gxx and inst_mode:
        return 0
    current = [0] * num_channels      # instrument each channel has loaded
    plays = [0] * num_channels        # …and the sample that sounds
    dropped = 0
    for grid, rows in cue_patterns:
        for r in range(rows):
            for ch in range(num_channels):
                if ch >= len(grid):
                    continue
                cell = grid[ch][r]
                glides = _row_carries_tone_porta(cell)
                if 0 <= cell.note <= 119 and not glides:
                    i = cell.inst or current[ch]
                    kb = getattr(instruments[i - 1], 'keyboard', None) if inst_mode and 0 < i <= len(instruments) else None
                    plays[ch] = kb[cell.note] if kb else 0 if inst_mode else i
                if cell.inst == 0:
                    continue
                if (0 <= cell.note <= 119 and glides and cell.aux_effect != (EFF_TAUD_Z, PLUMB_TAKE_SAMPLE)
                        and (cell.inst == current[ch] or compat_gxx and current[ch])):
                    cell.inst = 0
                    dropped += 1
                    if 0 < plays[ch] <= len(samples) and samples[plays[ch] - 1] is not None:
                        _reset_volume(cell, samples[plays[ch] - 1].vol)
                else:
                    current[ch] = cell.inst
    return dropped


# ── Pattern row-chunk splitter ────────────────────────────────────────────────

def split_patterns(patterns_rows: list):
    """
    Returns (chunks, chunk_map, chunk_lens).
      chunks: flat list of 64-row grids (list of 64 × 64-channel ITRow arrays)
      chunk_map: list per source pattern of [chunk_idx_0, chunk_idx_1, ...]
      chunk_lens: list parallel to chunks giving the real row count of each
                  chunk (64 for full chunks, < 64 for partial-tail chunks).
                  The cue builder emits a Taud LEN ($02xx) instruction for
                  any chunk whose length is < 64.

    Patterns ≤ 64 rows produce one chunk of `rows` rows (LEN if rows < 64).
    Patterns > 64 rows split into ⌊rows/64⌋ full 64-row chunks plus, if
    `rows % 64 != 0`, a final chunk holding the remainder (which gets LEN).
    """
    chunks     = []
    chunk_map  = []
    chunk_lens = []

    for pi, (grid, rows) in enumerate(patterns_rows):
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
            # Build a 64-row grid for this chunk (rows past chunk_len are
            # silent padding; the engine will stop early via LEN when
            # chunk_len < 64).
            chunk_grid = []
            for ch in range(64):
                ch_rows = []
                src = grid[ch] if ch < len(grid) else []
                for ri in range(PATTERN_ROWS):
                    sr = r0 + ri
                    if sr < r1 and ri < len(src):
                        ch_rows.append(src[sr])
                    else:
                        ch_rows.append(ITRow())
                chunk_grid.append(ch_rows)

            idx = len(chunks)
            chunks.append(chunk_grid)
            chunk_lens.append(chunk_len)
            pat_chunks.append(idx)

        chunk_map.append(pat_chunks)
    return chunks, chunk_map, chunk_lens


def _remap_bc_effects(chunks: list, chunk_map: list,
                      it_ord_to_taud_cue: dict,
                      num_channels: int,
                      *, default_target: int = None,
                      warn_label: str = '',
                      chunk_indices=None) -> None:
    """Rewrite B (position-jump) effects using remapped order indices.

    B effects are rewritten to point to the first chunk of the target IT
    order. C effects (pattern break) need no special handling: each
    Taud cue carries its own LEN instruction, so a non-final chunk of a
    split source pattern simply terminates after its real row count
    when LEN < 64 — but full 64-row non-final chunks rely on the C
    being emitted by the engine when the source pattern's row pointer
    naturally hits a chunk boundary. Since splits at exact multiples of
    64 have no LEN gap, no C-skip injection is required.

    `default_target` (multi-song): when a Bxx points to an order outside
    `it_ord_to_taud_cue` (a cross-subsong jump), rewrite to this cue
    index instead of preserving the literal target. Set to 0 to make
    cross-song jumps loop the subsong; leave None for legacy behaviour.

    `chunk_indices`: optional iterable; when provided, only these chunks
    are visited. Used by multi-song to skip unreferenced chunks (avoids
    spurious cross-song warnings on chunks that won't be emitted).
    """
    crossings = 0
    iter_indices = (chunk_indices if chunk_indices is not None
                    else range(len(chunks)))
    for ci in iter_indices:
        chunk_grid = chunks[ci]
        for ch in range(num_channels):
            if ch >= len(chunk_grid): continue
            for row in chunk_grid[ch]:
                if row.effect == EFF_B:
                    it_tgt = row.effect_arg
                    if it_tgt in it_ord_to_taud_cue:
                        row.effect_arg = it_ord_to_taud_cue[it_tgt] & 0xFF
                    elif default_target is not None:
                        crossings += 1
                        row.effect_arg = default_target & 0xFF
                    else:
                        row.effect_arg = it_tgt & 0xFF
    if crossings and warn_label:
        warn('jumps', f"  warning: {warn_label}: {crossings} Bxx target(s) cross "
             f"subsong boundary; clamped to cue {default_target}", count=crossings)


# ── Ixmp patch builder (multi-sample IT instruments) ─────────────────────────

def _it_note_to_taud(note: int, clamp_low: bool = False, clamp_high: bool = False) -> int:
    """IT note (0..119, C-5 = 60) → Taud 4096-TET noteVal anchored at TAUD_C4.
    `clamp_low`/`clamp_high` expand the bottom/top of the keyboard to cover the
    full Taud playable range, so patches at the keyboard's edges don't leave
    notes outside the trigger rectangle unmatched."""
    if clamp_low:  return 0x0000
    if clamp_high: return 0xFFFF
    # The WORD holding the note's pitch as a cell writes it (encode_note_it):
    # a range runs through the whole of its last word, so a key whose pitch
    # carries a fraction is inside [word, word + 1). Rounding the word instead
    # put a patch's first key half a word below its start — D, F, G#, B… fell
    # through to the base record's sample.
    val = math.floor(note_pitch(TAUD_C4 + (note - 60) * 4096 / 12))
    return max(0x0020, min(0xFFFF, val))


def _it_sustain_wins(s) -> bool:
    """Whether sample `s` is written with its sustain loop rather than its
    regular one: Taud carries ONE loop region, and a sustain loop (loop-mode
    bit 2) plays out to the sample's end after key-off, where IT goes on in
    the regular loop. With both, the regular loop wins when it holds the
    sustain loop: a held note then loops a region around the right one, and
    a released one does not stop dead (ins-xx.it). A sustain loop outside
    the regular loop keeps the held sound (SusAfterLoop.it)."""
    if not (s.flags & IT_SMP_SUS_LOOP):
        return False
    if not s.has_loop:
        return True
    return not (s.loop_beg <= s.sus_beg and s.sus_end <= s.loop_end)


def _it_loop_list(s):
    """IT sample `s`'s two loops as an ILup loop list (TAUD_FILE_FORMAT §9.23),
    or None: [sustain loop, held only], [loop, after release only] — what
    Impulse Tracker plays, where the one loop the record's fields hold
    (_it_sustain_wins) is an approximation. The sustain loop holds while the
    key is down; at key-off the loop takes over, even behind the playhead
    (IT_MUSIC.ASM GetLoopInformation, its mixer's modulo wrap). Only for a
    sample with both, each a real loop inside the sample."""
    if not ((s.flags & IT_SMP_SUS_LOOP) and s.has_loop):
        return None
    n = s.length
    if not (0 <= s.sus_beg < s.sus_end <= n and 0 <= s.loop_beg < s.loop_end <= n):
        return None
    return [(s.sus_beg, s.sus_end,
             LOOP_PINGPONG if s.flags & IT_SMP_PINGPONG_SUS else LOOP_FORWARD, LOOP_PHASE_HELD, 0),
            (s.loop_beg, s.loop_end,
             LOOP_PINGPONG if s.flags & IT_SMP_PINGPONG else LOOP_FORWARD, LOOP_PHASE_RELEASED, 0)]


def _it_patch_fields(s):
    """Per-sample Ixmp patch fields for IT sample `s` — loop/sustain encoding
    and the default volume / pan / auto-vibrato that mirror what the
    use_instruments inst-record path (build_sample_inst_bin_it) would store, so
    a patch on this sample behaves exactly like the base record would.
    Returns (loop_start, loop_end, loop_mode, default_pan, dnv,
             vib_speed, vib_depth, vib_rate, vib_wave)."""
    if _it_sustain_wins(s):
        ls = min(s.sus_beg, 65535); le = min(s.sus_end, 65535)
        sustain_bit = 0x4
        pingpong = bool(s.flags & IT_SMP_PINGPONG_SUS)
        has_loop = True
    elif s.has_loop:
        ls = min(s.loop_beg, 65535); le = min(s.loop_end, 65535)
        sustain_bit = 0x0
        pingpong = bool(s.flags & IT_SMP_PINGPONG)
        has_loop = True
    else:
        ls = 0; le = 0
        sustain_bit = 0x0
        pingpong = False
        has_loop = False
    loop_mode = (2 if (has_loop and pingpong) else (1 if has_loop else 0)) | sustain_bit

    smp_vol  = min(getattr(s, 'vol', 64), 64)
    dnv      = dnv_from_volume64(smp_vol)
    smp_dfp  = getattr(s, 'dfp', 0)
    # A patch's pan byte $FF is its "no override" sentinel, so a hard-right
    # sample pan is written $FE (PanResetInstr.it: 255 read as "none").
    default_pan = (min(254, max(0, round((min(smp_dfp & 0x7F, 64)) * 255 / 64)))
                   if (smp_dfp & 0x80) else IXMP_PAN_NO_OVERRIDE)
    # Vir 0 = IT never ramps the depth in, i.e. no vibrato at all (see the
    # base-record branch); Taud reads a zero ramp field as full depth at once.
    av_sweep = getattr(s, 'av_sweep', 0) & 0xFF
    return (ls, le, loop_mode, default_pan, dnv,
            min(255, round(getattr(s, 'av_speed', 0) * 255 / 64)),
            0 if av_sweep == 0 else min(255, round(getattr(s, 'av_depth', 0) * 255 / 64)),
            av_sweep,
            it_autovib_wave(getattr(s, 'av_wave', 0)))


def _build_it_stereo_patch(s, sample_ptr, sample_ptr_r) -> list:
    """One full-range stereo patch for a sample the base record can only play as
    its left channel (sample mode, where no keyboard table exists). Covers the
    whole pitch/velocity space, so it always wins the trigger lookup."""
    (ls, le, loop_mode, default_pan, dnv,
     vs, vd, vr, vw) = _it_patch_fields(s)
    patches = []
    _emit_patch(patches, 0, 119, sample_ptr, s, ls, le, loop_mode, default_pan, dnv,
                vs, vd, vr, vw, sample_ptr_r)
    return patches


def _build_it_ixmp_patches(inst, samples, extras_offsets, extras_offsets_r=None) -> list:
    """For one IT instrument, return a list of Ixmp patch dicts covering every
    keyboard cell the base record cannot play: a NON-canonical sample, or a key
    whose note column transposes it (4THSYM's instrument 11 plays every key one
    up). The base record serves the canonical sample at its own pitch, so no
    patch is emitted there (the engine falls through to the base inst when no
    patch matches). Taud has no per-key note map; the transposition rides the
    patch's sample detune, which the engine adds to the trigger note.

    Note ranges are contiguous runs of keyboard cells with the same sample AND
    the same transposition. Per the Ixmp spec each (pitch_start..pitch_end,
    volume_start..end) rectangle MUST NOT overlap any other patch on the same
    instrument; this is guaranteed here because the keyboard mapping itself is
    a partition.

    Default pan: a sample's own wins over its instrument's (UPDATE.TXT, 2.14:
    "Default sample pan will override instrument pan"; IT_MUSIC.ASM
    InitPlayInstrument; Schism and OpenMPT have it the other way round), and
    rides its patch. The base record has the canonical sample's, else the
    instrument's: where it has the former, a sample without a pan names the
    instrument's in its patch. (Where there is none to name a patch cannot say
    "no default pan"; resolve_it_panning writes the channel's in.)"""
    canonical = inst.canonical_sample
    kbd = getattr(inst, 'keyboard', None)
    if not kbd:
        return []
    notes = getattr(inst, 'kb_notes', None) or list(range(120))
    extras_offsets_r = extras_offsets_r or {}
    # A STEREO canonical sample cannot be expressed by the base record (only an
    # Ixmp patch carries the 's' block), so it is treated as non-canonical here
    # and gets patches over its own keyboard runs.
    canon_stereo = (1 <= canonical <= len(samples)
                    and samples[canonical - 1] is not None
                    and ('it_smp', canonical - 1) in extras_offsets_r)
    named_pan = (IXMP_PAN_NO_OVERRIDE if getattr(inst, 'dfp', None) is None or _it_sample_pan(samples, canonical) is None
                 else min(254, pan_from64(inst.dfp)))

    def run_key(n):
        """(sample_1based, transposition) the patch for key n needs, or None
        when the base record (or nothing) serves it."""
        smp = kbd[n]
        if key_plays_nothing(smp, samples):
            return ('rest', 0) if ('rest',) in extras_offsets else None
        if smp == 0 or not (1 <= smp <= len(samples)) or samples[smp - 1] is None:
            return None
        shift = notes[n] - n
        if smp == canonical and not canon_stereo and shift == 0:
            return None
        s = samples[smp - 1]
        if not s.sample_data or extras_offsets.get(('it_smp', smp - 1)) is None:
            return None   # not in the pool — bin overflow or corrupt source
        return (smp, shift)

    patches = []
    fields = {}

    def emit(key, lo, hi):
        smp, shift = key
        if smp == 'rest':
            _emit_patch(patches, lo, hi, extras_offsets[('rest',)], silence_sample(),
                        0, 0, 0, IXMP_PAN_NO_OVERRIDE, 0, 0, 0, 0, 0)
            return
        si = smp - 1
        s = samples[si]
        if smp not in fields:
            fields[smp] = _it_patch_fields(s)
        (ls, le, loop_mode, default_pan, dnv,
         vib_speed_taud, vib_depth_taud, vib_rate_taud, vib_wave_taud) = fields[smp]
        if default_pan == IXMP_PAN_NO_OVERRIDE:
            default_pan = named_pan
        # From the pitch a cell has for the key to the one it has for the key
        # played, so that the two are one pitch to the last step (InstrAfter-
        # MultisamplePorta.it, dct_smp_note_test.it): a zone of several keys goes
        # by most of them. A cell holds C-0 as $0020, nine cents sharp
        # (encode_note_it); a zone that is that key's alone takes it back.
        steps = collections.Counter(half_up((TAUD_C4 + (notes[n] - 60) * 4096 / 12) * 16) - half_up(encode_note_it(n) * 16)
                                    for n in range(lo, hi + 1))
        _emit_patch(patches, lo, hi, extras_offsets[('it_smp', si)], s,
                    ls, le, loop_mode, default_pan, dnv,
                    vib_speed_taud, vib_depth_taud, vib_rate_taud, vib_wave_taud,
                    extras_offsets_r.get(('it_smp', si)),
                    sample_detune=steps.most_common(1)[0][0] / 16)

    run_start = None
    run = None
    for n in range(121):
        key = run_key(n) if n < 120 else None
        if key != run:
            if run is not None:
                emit(run, run_start, n - 1)
            run, run_start = key, n
    return patches


def ratios_by_key(instruments: list, by_slot: dict, extras: dict) -> dict:
    """rescale_offset_effects_per_slot's `slot_ratios` for instruments: how much
    shorter each one's canonical sample has become to fit (`by_slot`) and, where
    its other keys' samples (`extras`, by 0-based number) have not changed alike,
    a function of the note struck. An Oxx goes into the sample of its own note."""
    out = dict(by_slot)
    for slot, ins in enumerate(instruments[:255], 1):
        if ins is None or not getattr(ins, 'keyboard', None):
            continue
        own = by_slot.get(slot, 1.0)
        keys = [own if smp == ins.canonical_sample else extras.get(smp - 1, own) for smp in ins.keyboard]
        if any(ratio != own for ratio in keys):
            out[slot] = lambda note, keys=keys: keys[max(0, min(119, half_up((note - TAUD_C4) * 12 / 4096) + 60))]
    return out


def _emit_patch(patches, it_lo, it_hi, sample_ptr, s,
                ls, le, loop_mode, default_pan, dnv,
                vib_speed, vib_depth, vib_rate, vib_wave, sample_ptr_r=None,
                sample_detune=0):
    """Append one patch dict covering IT-note range [it_lo, it_hi] inclusive.
    `sample_ptr_r` makes it a STEREO patch (Ixmp 's'): channel 2's pool span,
    same length and geometry as channel 1. `sample_detune` (4096-TET units)
    carries a keyboard note-column transposition."""
    taud_lo = _it_note_to_taud(it_lo, clamp_low=(it_lo == 0))
    taud_hi = _it_note_to_taud(it_hi, clamp_high=(it_hi == 119))
    # The fraction of a note-word unit goes in the rate, whose whole hertz are 0.1
    # cents and more: of the detunes next to it, the one whose rate comes nearest.
    c5, whole = getattr(s, 'c5_speed', 8363), half_up(sample_detune)
    if whole != sample_detune:
        def off(d):
            r = c5 * 2 ** ((sample_detune - d) / 4096)
            return abs(r - round(r)) / r
        whole = min(range(whole - 8, whole + 9), key=off)
    rate, octaves = fit_rate(c5 * 2 ** ((sample_detune - whole) / 4096))
    patches.append({
        'pitch_start':         taud_lo,
        'pitch_end':           taud_hi,
        'volume_start':        0,
        'volume_end':          63,
        'sample_ptr':          sample_ptr,
        'sample_length':       min(s.length, 65535),
        'play_start':          0,
        'loop_start':          ls,
        'loop_end':            le,
        'sampling_rate':       rate,
        'sample_detune':       max(-0x8000, min(0x7FFF, whole + octaves)),
        'loop_mode':           loop_mode,
        'default_pan':         default_pan,
        'default_note_volume': dnv,
        'vibrato_speed':       vib_speed,
        'vibrato_sweep':       0,                  # IT-side; FT2 sweep stays 0
        'vibrato_depth':       vib_depth,
        'vibrato_rate':        vib_rate,
        'vibrato_waveform':    vib_wave,
        **({'channels': {'mode': IXMP_CHAN_DISCRETE, 'flags': 0,
                         'ptrs': [sample_ptr_r]}} if sample_ptr_r is not None else {}),
        # Both of the sample's loops, for an ILup entry (§9.23); the Ixmp
        # encoder does not read it.
        **({'loop_list': _it_loop_list(s)} if _it_loop_list(s) else {}),
    })


# ── Sample / instrument bin (same as s3m2taud) ────────────────────────────────

def build_sample_inst_bin_it(samples_or_proxy: list,
                              instr_data_by_slot: dict = None) -> tuple:
    """samples_or_proxy: list of ITSample | None, indexed 1-based (index 0 unused).

    instr_data_by_slot: optional dict mapping taud_slot → dict with keys:
        vol_env, vol_sus, pan_env, pan_sus, pf_env, pf_sus, pf_is_filter,
        inst_gv, fadeout, vib_speed, vib_depth, vib_sweep, vib_rate, vib_wave,
        default_pan, pps, ppc_taud, pan_swing, vol_swing, ifc, ifr,
        sample_detune, nna, dct, dca.
    All optional; missing keys default to neutral values.

    Returns (bin_bytes[pool + INSTBIN_SIZE], offsets_dict, slot_ratios) where
    slot_ratios maps Taud slot index → effective TOP_O scale (combined
    global × per-sample resample ratio).
    """
    pcm_list = [(i, s) for i, s in enumerate(samples_or_proxy)
                if s is not None and s.sample_data]

    def _scale_sample(s, r):
        """Resample `s` by about `r` — exactly the ratio that keeps its shorter
        active loop a whole number of frames (taud_common.loop_resample_ratio),
        the other within half a frame — and return the ratio actually used,
        which the rate and TOP_O offsets follow."""
        loops = []
        if s.has_loop:
            loops.append((s.loop_beg, s.loop_end))
        if s.flags & IT_SMP_SUS_LOOP:
            loops.append((s.sus_beg, s.sus_end))
        r = loop_resample_ratio(r, loops)
        s.sample_data = resample_linear(s.sample_data, r)
        if getattr(s, 'sample_data_r', b''):
            # The pair must stay frame-aligned: resample channel 2 by the same
            # ratio and clamp it to channel 1's length (rounding can differ by 1).
            r2 = resample_linear(s.sample_data_r, r)
            n = len(s.sample_data)
            s.sample_data_r = (r2[:n] if len(r2) >= n
                               else r2 + bytes([0x80]) * (n - len(r2)))
        s.length      = len(s.sample_data)
        s.loop_beg, s.loop_end = scale_loop(s.loop_beg, s.loop_end, r, s.length)
        s.sus_beg, s.sus_end   = scale_loop(s.sus_beg, s.sus_end, r, s.length)
        s.c5_speed    = max(1, round(s.c5_speed * r))
        return r

    # ── Pass 1: global pool-overflow resample (256 MB cap) ──────────────────
    total = sum(len(s.sample_data) + len(getattr(s, 'sample_data_r', b''))
                for _, s in pcm_list)
    global_ratio = 1.0
    global_eff = {}           # id(s) → the ratio pass 1 actually applied to s
    if total > SAMPLE_POOL_MAX:
        global_ratio = SAMPLE_POOL_MAX / total
        warn('poolShrunk', f"  info: sample bin overflow ({total} bytes); resampling all by {global_ratio:.4f}",
             percent=round(100 * global_ratio))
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

    # Effective slot → ratio for TOP_O rescaling. Slots sharing a sample
    # object (IT use_instruments mode) get the same ratio.
    slot_ratios = {}
    for slot_idx, s in pcm_list:
        slot_ratios[slot_idx] = global_eff.get(id(s), 1.0) * per_sample_ratio.get(id(s), 1.0)
    ratio = slot_ratios

    for s in {id(s): s for _, s in pcm_list}.values():
        if s.has_loop and not s.flags & IT_SMP_SUS_LOOP:    # (a sustain loop is left: what is behind it plays)
            turn = bool(s.flags & IT_SMP_PINGPONG)
            s.sample_data = guard_loop(s.sample_data, s.loop_beg, s.loop_end, turn)
            if getattr(s, 'sample_data_r', b''):
                s.sample_data_r = guard_loop(s.sample_data_r, s.loop_beg, s.loop_end, turn)
            s.length = len(s.sample_data)

    # Laid out end to end, then padded to the smallest pool (8…256 MiB, item
    # 427) that holds what was written — shared samples are written once.
    sample_bin = bytearray()
    offsets    = {}
    pos        = 0
    # IT use_instruments mode points many Taud instrument slots at the same
    # underlying sample object (e.g. seven "ChipBass.*" instruments all play
    # "ChipBass.looped"). Write each distinct sample's PCM into the pool once and
    # let every referencing slot share the offset, rather than emitting one
    # identical copy per slot. `pool_order` records the distinct samples in
    # ascending-offset order — the order taut.js's sample viewer expects SNam to
    # follow (it dedupes instrument records by (ptr,len), sorts by ptr, and
    # matches SNam[i+1] positionally — see taut.js buildSampleIndex).
    #
    # Two sample HEADERS may point at one data block too (an export's detuned
    # copies of a sample, itexport.js): those are pooled once as well, as long
    # as the PCM is still the same after resampling, so a re-export shares the
    # block again instead of writing a copy per header.
    written    = {}     # id(sample) -> pool offset already written
    written_r  = {}     # id(sample) -> channel-2 pool offset (stereo samples only)
    offsets_r  = {}     # slot idx -> channel-2 pool offset
    pool_order = []     # distinct sample objects, in pool (ascending-offset) order
    by_block   = {}     # source data pointer -> sample objects already written from it
    for idx, s in pcm_list:
        if id(s) not in written and s.sample_data:
            for t in by_block.get(s.smp_point, ()):
                if (t.sample_data == s.sample_data
                        and getattr(t, 'sample_data_r', b'') == getattr(s, 'sample_data_r', b'')):
                    written[id(s)] = written[id(t)]
                    if id(t) in written_r:
                        written_r[id(s)] = written_r[id(t)]
                    break
        shared = written.get(id(s))
        if shared is not None:
            offsets[idx] = shared
            if id(s) in written_r:
                offsets_r[idx] = written_r[id(s)]
            continue
        n = min(len(s.sample_data), SAMPLE_POOL_MAX - pos)
        if n <= 0:
            warn('poolFull', f"  warning: sample bin full, dropping '{s.name}'", s.name.strip() or f'#{idx + 1}')
            offsets[idx] = 0; s.length = 0; continue
        sample_bin[pos:pos+n] = s.sample_data[:n]
        offsets[idx] = pos
        written[id(s)] = pos
        pool_order.append(s)
        if n == len(s.sample_data):          # a truncated sample is nobody's twin
            by_block.setdefault(s.smp_point, []).append(s)
        if n < len(s.sample_data):
            warn('poolFull', f"  warning: '{s.name}' truncated {len(s.sample_data)} → {n}",
                 s.name.strip() or f'#{idx + 1}')
            s.length = n
            s.loop_end = min(s.loop_end, n)
            s.sus_end  = min(s.sus_end,  n)
        pos += n
        # Channel 2 of a stereo sample: its own span, same length, written
        # right after channel 1 so the pair stays adjacent in the pool. If it
        # cannot fit, the sample degrades to mono rather than to garbage.
        right = getattr(s, 'sample_data_r', b'')
        if right:
            nr = min(n, SAMPLE_POOL_MAX - pos)
            if nr < n:
                warn('poolFull', f"  warning: sample bin full, '{s.name}' falls back to mono",
                     s.name.strip() or f'#{idx + 1}')
                s.sample_data_r = b''
            else:
                sample_bin[pos:pos+nr] = right[:nr]
                written_r[id(s)] = pos
                offsets_r[idx] = pos
                pos += nr

    sample_bin += bytes(pool_size_for(pos) - len(sample_bin))

    # 256-byte instrument layout (terranmon.txt:2001+).
    INST_STRIDE = 256
    USE_ENV_BIT     = 0x0020   # b — LOOP wrap enable (legacy; engine still honours)
    ENV_PRESENT_BIT = 0x2000   # P — envelope present in source (terranmon.txt byte 16/18/20 bit 5)

    def _write_env(buf: bytearray, base: int, env_pts):
        """Write 25 (value, minifloat) pairs starting at `buf[base]`. Pads
        with the previous value (or 0/0x80) and offset=0 if shorter than 25."""
        for k in range(25):
            if env_pts and k < len(env_pts):
                val, mf = env_pts[k]
            else:
                val = (env_pts[-1][0] if env_pts else 0)
                mf  = 0
            buf[base + k*2]     = val & 0xFF
            buf[base + k*2 + 1] = mf  & 0xFF

    inst_bin = bytearray(INSTBIN_SIZE)
    for i, s in enumerate(samples_or_proxy):
        taud_idx = i  # samples_or_proxy is 0-based here; slot 0 unused
        if i == 0 or i >= 256 or s is None:
            continue
        ptr      = offsets.get(i, 0) & 0xFFFFFFFF
        s_len    = min(s.length, 65535)
        c2spd, octaves = fit_rate(s.c5_speed)
        # Taud carries ONE loop region (_it_sustain_wins: which one).
        if _it_sustain_wins(s):
            ls = min(s.sus_beg, 65535)
            le = min(s.sus_end, 65535)
            sustain_bit = 0x4
            pingpong_active = bool(s.flags & IT_SMP_PINGPONG_SUS)
            has_active_loop = True
        elif s.has_loop:
            ls = min(s.loop_beg, 65535)
            le = min(s.loop_end, 65535)
            sustain_bit = 0x0
            pingpong_active = bool(s.flags & IT_SMP_PINGPONG)
            has_active_loop = True
        else:
            ls = min(s.loop_beg, 65535)
            le = min(s.loop_end, 65535)
            sustain_bit = 0x0
            pingpong_active = False
            has_active_loop = False
        if has_active_loop and pingpong_active:
            loop_mode = 2   # backandforth
        elif has_active_loop:
            loop_mode = 1   # forward loop
        else:
            loop_mode = 0   # no loop
        flags_byte = (loop_mode & 0x3) | sustain_bit | INST_VOLENV8   # 8-bit volume envelope

        base = taud_idx * INST_STRIDE
        struct.pack_into('<I', inst_bin, base + 0,  ptr)
        struct.pack_into('<H', inst_bin, base + 4,  s_len)
        struct.pack_into('<H', inst_bin, base + 6,  c2spd)
        struct.pack_into('<H', inst_bin, base + 8,  0) # play start. IT samples always start playing from zero
        struct.pack_into('<H', inst_bin, base + 10, ls)
        struct.pack_into('<H', inst_bin, base + 12, le)
        inst_bin[base + 14] = flags_byte

        idata = (instr_data_by_slot or {}).get(taud_idx) or {}
        vol_env       = idata.get('vol_env')
        pan_env       = idata.get('pan_env')
        pf_env        = idata.get('pf_env')
        # LOOP words live at offsets 15/17/19. SUSTAIN words at 189/191/193.
        # When the source has neither loop nor sustain on the volume envelope
        # the engine still needs the b flag so the single-point unit envelope
        # is evaluated — synthesise USE_ENV_BIT into the LOOP word as a fallback.
        # The P bit is informational for vol but set for consistency.
        vol_env_loop  = idata.get('vol_env_loop', USE_ENV_BIT | ENV_PRESENT_BIT)
        vol_env_sus   = idata.get('vol_env_sus',  0)
        pan_env_loop  = idata.get('pan_env_loop', 0)
        pan_env_sus   = idata.get('pan_env_sus',  0)
        pf_env_loop   = idata.get('pf_env_loop',  0)
        pf_env_sus    = idata.get('pf_env_sus',   0)
        # Sample-mode default IGV is now a pure continuous multiplier
        # (sample.gv only — there is no inst.gv in IT sample mode). The
        # samplewise default vol (Sv) is carried separately by byte 196.
        # Instrument-mode supplies both inst_gv and default_note_vol pre-
        # computed in the upstream proxy walk.
        if 'inst_gv' in idata:
            inst_gv = idata['inst_gv']
        else:
            smp_gv_default  = min(getattr(s, 'gv', 64), 64)
            inst_gv = min(255, round(smp_gv_default * 255 / 64))
        if 'default_note_vol' in idata:
            default_note_vol = idata['default_note_vol']
        else:
            smp_vol_default = min(getattr(s, 'vol', 64), 64)
            default_note_vol = dnv_from_volume64(smp_vol_default)
        # IT fadeout (file-stored 0..1024 per ITTECH; some loaders accept up to 2048) maps
        # verbatim to Taud's 12-bit fadeStep. Schism's per-tick decrement is stored / 1024 of
        # unit volume (sndmix.c:331-339, effects.c:1261: accumulator 65536, decrement
        # = (stored<<5)<<1 = stored*64) — identical to Taud's engine divisor of 1024. Clamp
        # defensively to 4095. See terranmon.txt byte 172/173 and TAUD_NOTE_EFFECTS.md §1
        # "Volume Fadeout".
        fadeout = min(0xFFF, idata.get('fadeout', 0) & 0xFFFF)

        # LOOP words at offsets 15/17/19.
        struct.pack_into('<H', inst_bin, base + 15, vol_env_loop & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 17, pan_env_loop & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 19, pf_env_loop  & 0xFFFF)

        if vol_env:
            _write_env(inst_bin, base + 21,  vol_env)
        else:
            # Single-point envelope held at full-scale; the per-sample level is
            # carried by IGV (byte 171), so the envelope must be a unit multiplier.
            inst_bin[base + 21] = 0xFF
            inst_bin[base + 22] = 0
            # Force engine to use this single point — set the b bit on the LOOP
            # word so the envelope is evaluated even though no wrap region exists.
            # P is also set for consistency (vol-env presence is informational
            # but converters mark it whenever they emit any node data).
            cur_loop = struct.unpack_from('<H', inst_bin, base + 15)[0]
            struct.pack_into('<H', inst_bin, base + 15, cur_loop | USE_ENV_BIT | ENV_PRESENT_BIT)

        if pan_env:
            _write_env(inst_bin, base + 71, pan_env)
        else:
            for k in range(25):
                inst_bin[base + 71 + k*2]     = 0x80
                inst_bin[base + 71 + k*2 + 1] = 0x00

        if pf_env:
            _write_env(inst_bin, base + 121, pf_env)
        else:
            for k in range(25):
                inst_bin[base + 121 + k*2]     = 0x80
                inst_bin[base + 121 + k*2 + 1] = 0x00

        inst_bin[base + 171] = inst_gv & 0xFF
        inst_bin[base + 172] = fadeout & 0xFF                                # low 8 bits
        # Byte 173: low nibble = fadeout high bits; bit 5 = the fade-out waits for
        # the volume envelope's end, as Impulse Tracker's does (0b 00w0 ffff).
        inst_bin[base + 173] = (fadeout >> 8) & 0x0F | (INST_FADE_WAITS if vol_env else 0)
        inst_bin[base + 174] = idata.get('vol_swing',   0) & 0xFF
        inst_bin[base + 175] = idata.get('vib_speed',   0) & 0xFF
        inst_bin[base + 176] = idata.get('vib_sweep',   0) & 0xFF
        inst_bin[base + 177] = idata.get('default_pan', 0x80) & 0xFF
        struct.pack_into('<H', inst_bin, base + 178,
                         idata.get('ppc_taud', 0x5000) & 0xFFFF)
        # PPS is signed (-128..+127); struct 'b' handles the conversion.
        struct.pack_into('b', inst_bin, base + 180,
                         max(-128, min(127, idata.get('pps', 0))))
        inst_bin[base + 181] = idata.get('pan_swing', 0) & 0xFF
        ifc = idata.get('ifc', 255) & 0xFF
        inst_bin[base + 182] = 255 if ifc == 254 and idata.get('ifr', 255) in (0, 255) else ifc
        inst_bin[base + 183] = idata.get('ifr',     255) & 0xFF
        # Bytes 184-185: sample detune (4096-TET, signed stored as u16), the
        # octaves of a rate past the field's included (fit_rate).
        struct.pack_into('<H', inst_bin, base + 184,
                         (idata.get('sample_detune', 0) + octaves) & 0xFFFF)
        # Byte 186: instrument flag — 0b H00 www nn
        #     nn = NNA (Taud encoding: 00=note off, 01=cut, 10=continue, 11=fade)
        #     www = vibrato waveform, H its half cycle (an LFO_WAVE code; inst_flag_vib_wave)
        # The default is CUT, not the 00 the field happens to encode: the only
        # caller that omits 'nna' is the sample-mode branch, and IT sample mode
        # has no NNA at all — a new note replaces the channel's voice outright.
        # Defaulting to 00 (note off) spawned a ghost per trigger that, with no
        # volume envelope and fadeout 0, never stopped ringing. Same choice the
        # mod/s3m/xm/mon converters make for their own NNA-less sources.
        nna = idata.get('nna', 0b01) & 0x03
        inst_bin[base + 186] = inst_flag_vib_wave(idata.get('vib_wave', 0) & 0x0F) | nna
        # Byte 187: vibrato depth (0..255 full range).
        inst_bin[base + 187] = idata.get('vib_depth', 0) & 0xFF
        # Byte 188: vibrato rate (0..255 full range, IT samplewise Vir).
        inst_bin[base + 188] = idata.get('vib_rate', 0) & 0xFF
        # SUSTAIN words at offsets 189/191/193.
        struct.pack_into('<H', inst_bin, base + 189, vol_env_sus & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 191, pan_env_sus & 0xFFFF)
        struct.pack_into('<H', inst_bin, base + 193, pf_env_sus  & 0xFFFF)
        # Byte 195: duplicate-check / action (IT-only — bits 0-1 = DCT, bits 2-3 = DCA).
        # Relocated 2026-05-06 from old offset 189 (now part of the vol sustain word).
        dct = idata.get('dct', 0) & 0x03
        dca = idata.get('dca', 0) & 0x03
        inst_bin[base + 195] = (dca << 2) | dct
        # Byte 196: default note volume (per-trigger seed for the engine's
        # noteVolume axis when no V column accompanies a fresh trigger).
        # Replaces the old "fold sample.vol into IGV" trick — see terranmon
        # byte 196 / TODO §2350.
        inst_bin[base + 196] = default_note_vol & 0xFF
        # Bytes 197..255: reserved (already zeroed).

        if getattr(s, 'opl', None):
            inst_bin[base:base + 256] = opl_record_it(bytes(inst_bin[base:base + 256]), s)
            vprint(f"  instrument[{taud_idx}] '{s.name}' OPL, c5spd:{s.c5_speed}")
            continue
        vprint(f"  instrument[{taud_idx}] '{s.name}' ptr:{ptr} c5spd:{s.c5_speed}")

    return bytes(sample_bin) + bytes(inst_bin), offsets, ratio, pool_order, offsets_r


# ── OPL samples ───────────────────────────────────────────────────────────────

#: How far an OPL voice sits under a sample in OpenMPT, as the record's initial
#: attenuation octet (TAUD_FILE_FORMAT §7.10).  Measured with openmpt123
#: (2026-10-14): in an IT-structured file a full-volume OPL sine is 2.90 dB
#: under a full-scale square sample, both centred — OpenMPT's `VSTV` of 48
#: against an S3M's 36, the 2.5 dB the two formats differ by.
OPL_LEVEL_OCTET = 159


def opl_carrier_tl(patch: bytes) -> int:
    return patch[3] & 63


def opl_record_it(rec: bytes, s) -> bytes:
    """An ordinary IT-derived record with sample `s`'s OPL patch in place of
    its sample: the curve put on the default volume, the global volume and the
    volume envelope; the filter folded into the modulator's level and opened."""
    d = bytearray(s.opl)
    tl = opl_carrier_tl(d)
    r = bytearray(rec)
    # OpenMPT: an enabled instrument cutoff is the modulator's level — IT's
    # 0…127 halved onto the volume's 0…63 (Sndmix.cpp HandleNoteChangeFilter),
    # through the same curve.  The record holds the cutoff doubled.
    if r[182] != 0xFF:
        v63 = (r[182] // 2) // 2
        if v63 < 63:
            mtl = d[2] & 63
            t = v63 + 1 if v63 > 0 else 0
            d[2] = (d[2] & 0xC0) | (63 - ((63 - mtl) * t) // 64)
    r[182] = 0xFF
    r[183] = 0xFF
    # A filter-role pitch/filter envelope drove the modulator in OpenMPT, not
    # a filter; it is dropped rather than turned into one.
    pf_loop = struct.unpack_from('<H', r, 19)[0]
    if pf_loop & 0x80:
        struct.pack_into('<H', r, 19, 0)
        struct.pack_into('<H', r, 193, 0)
    on_curve = lambda v255: round(255 * tracker_opl_gain(round(v255 * 64 / 255), tl))
    r[196] = on_curve(r[196])
    r[171] = on_curve(r[171])
    for k in range(25):                       # volume envelope node values, 0…255
        o = 21 + 2 * k
        r[o] = vol_from_unit(tracker_opl_gain(round(r[o] * 64 / 255), tl))
    ops = [(d[0], d[2], d[4], d[6], d[8]), (d[1], d[3], d[5], d[7], d[9])]
    block = opl_block(OPL_KIND_2OP, ops, feedback=(d[10] >> 1) & 7, cnt_a=d[10] & 1)
    out = bytearray(make_opl_record(bytes(r), block, rate=fit_rate(s.c5_speed)[0]))
    out[251] = OPL_LEVEL_OCTET if OPL_LEVEL_OCTET != 159 else 0
    return bytes(out)


# ── Pattern builder ───────────────────────────────────────────────────────────

def _it_default_pan(raw_pan: int) -> int:
    """Convert a raw IT channel-pan byte (0..64, 100 = surround) to an azimuth
    0..255 (128 the centre)."""
    if raw_pan == 100:   # surround → centre
        return 128
    return pan_from64(raw_pan & 0x7F)

def build_pattern_it(chunk_grid: list, ch_idx: int, default_pan: int,
                     inst_vols: dict, amiga_mode: bool = False,
                     opl_tl: dict = None, entry_inst: int = 0,
                     old_effects: bool = False) -> bytes:
    """Build a Taud pattern (wide cells) for one IT channel from a 64-row chunk grid.

    `opl_tl` maps the Taud slot of every OPL instrument to its carrier's total
    level, so a volume SET on one goes through the chip's curve; `entry_inst`
    is the slot the channel holds as the chunk begins, in play order."""
    if opl_tl is None:
        opl_tl = {}
    last_inst = entry_inst
    out = blank_pattern()
    rows = chunk_grid[ch_idx] if ch_idx < len(chunk_grid) else [ITRow()] * PATTERN_ROWS
    last_note_it = -1
    # IT shares one mem_vc_volslide across A/B/C/D vol-col commands (Schism
    # player/effects.c:2099-2131). Track it locally so x=0 resolves to the
    # last explicit value within the chunk.
    mem_vc_volslide = 0

    for r, cell in enumerate(rows[:PATTERN_ROWS]):
        if cell.inst > 0:
            last_inst = cell.inst
        # ── Resolve vol-col into overrides ──────────────────────────────────
        # Update mem_vc_volslide before decode so a fresh non-zero on this
        # row stays visible for any later x=0 in the same channel.
        if (VC_FVUP_LO <= cell.volcol <= VC_VDN_HI):
            raw_mag = (cell.volcol - VC_FVUP_LO) % 10
            if raw_mag != 0:
                mem_vc_volslide = raw_mag
        vc_vol, pan_from_vc, aux_eff = decode_volcol(cell.volcol, mem_vc_volslide)
        # A Zxx whose macro wrote cutoff AND resonance carries the second
        # write here (resolve_it_macros), and a portamento struck as a note
        # its past-note cut (unglide_sample_switches); the volume column's
        # own wins.
        if aux_eff is None and cell.aux_effect is not None:
            aux_eff = cell.aux_effect

        # ── Slot juggling: combine D + G into L when both are present ──────
        # When the main effect is a pure vol-slide (D) and the vol-col aux is
        # tone-porta (G), L $xy00 says both.
        if aux_eff is not None and cell.effect == EFF_D and cell.effect_arg != 0:
            aux_op, aux_arg = aux_eff
            d_arg = cell.effect_arg & 0xFF
            if aux_op == EFF_G:
                cell.effect, cell.effect_arg = EFF_L, d_arg
                aux_eff = None

        # If vol-col provides an aux effect and cell has no main effect, use it;
        # otherwise it becomes the second effect (format 3) — below.
        if aux_eff is not None and cell.effect == 0:
            cell.effect, cell.effect_arg = aux_eff
            aux_eff = None

        # If vol-col has a pan override
        if pan_from_vc is not None:
            cell.pan_set = pan_from_vc

        # Encode main effect
        op, arg16, vol_override, pan_override = encode_effect_it(
            cell.effect, cell.effect_arg, ch_idx, r, amiga_mode=amiga_mode,
            old_effects=old_effects, clock=cell.clock)
        # The vol-col aux beside a main effect: the second effect. A tone
        # portamento takes slot 1 — only there does a G keep the row from
        # retriggering — and the main effect moves after it, which is IT's
        # order too (the volume column first).
        op2, arg2 = TOP_NONE, 0
        if op == TOP_G and cell.glide:
            arg16 = cell.glide
        if aux_eff is not None:
            aop, aarg, _, _ = encode_effect_it(aux_eff[0], aux_eff[1], ch_idx, r,
                                               amiga_mode=amiga_mode,
                                               old_effects=old_effects, clock=cell.clock)
            if aop == TOP_G and cell.glide:
                aarg = cell.glide
            if aop == TOP_G and op not in (TOP_G, TOP_L):
                op2, arg2 = op, arg16
                op, arg16 = aop, aarg
            else:
                op2, arg2 = aop, aarg
            aux_eff = None

        # ── Note ────────────────────────────────────────────────────────────
        note_taud = NOTE_NOP
        if cell.pitch is not None:
            note_taud = cell.pitch
        elif cell.note >= 0:
            note_taud = encode_note_it(cell.note)

        note_triggers = (0 <= (cell.note if cell.note >= 0 else -1) <= 119)

        # ── Volume column ────────────────────────────────────────────────────
        # Priority: explicit cell vol (vol-col 0-64) > vol-col slide > main-
        # effect vol override > nop. Per-trigger default volume now lives
        # in byte 196 of the instrument record (DNV); the engine seeds
        # noteVolume from it when this row has no V column, so the converter
        # still doesn't need to emit SEL_SET=Sv on plain trigger rows.
        if cell.volcol >= 0 and cell.volcol <= VC_VOL_HI:
            vol = vcol_set(
                vol_from_unit(tracker_opl_gain(cell.volcol, opl_tl[last_inst]))
                if last_inst in opl_tl else vol_from64(cell.volcol))
        elif vc_vol != COL_EMPTY:
            vol = vc_vol
        elif cell.vol >= 0:
            vol = vcol_set(vol_from64(cell.vol))
        elif vol_override is not None:
            vol = vol_override
        else:
            vol = COL_EMPTY

        if cell.note is not None and 0 <= (cell.note if cell.note >= 0 else -1) <= 119:
            last_note_it = cell.note

        # ── Pan column ───────────────────────────────────────────────────────
        if cell.pan_set is not None:
            pan = pcol_set(cell.pan_set)
        elif cell.pan_slide is not None:
            pan = cell.pan_slide
        elif pan_override is not None:
            pan = pan_override
        else:
            pan = COL_EMPTY

        # An arpeggio with both slots to itself is exact (arpeggio_slots).
        if op == TOP_J and cell.effect_arg and op2 == TOP_NONE:
            (op, arg16), (op2, arg2) = arpeggio_slots(cell.effect_arg >> 4, cell.effect_arg & 0xF)

        # Preserve cell.inst==0 verbatim — IT semantics: a note row with no
        # explicit instrument byte retriggers the channel's currently-loaded
        # instrument. Filling in last_inst converts that into an explicit
        # instrument-change, which can break NNA / envelope-reset behaviour.
        # A vibrato carries its waveform beside it (mark_vibrato_waves_it).
        if cell.vib_wave is not None:
            if op2 == TOP_NONE:
                op2, arg2 = TOP_S, lfo_s_arg(3, it_vibrato_wave(cell.vib_wave, old_effects)) | cell.vib_wide
            else:
                warn('noSlot', f"    ch{ch_idx} row{r}: no free slot for the vibrato's waveform", 'waveform')
        if cell.trem_wave is not None and op == TOP_R and op2 == TOP_NONE:
            op2, arg2 = TOP_S, lfo_s_arg(4, IT_LFO_WAVES[cell.trem_wave], keep=True)
        if cell.pan_wave is not None and op == TOP_Y:
            arg16 = it_panbrello_arg(cell.effect_arg, IT_LFO_WAVES[cell.pan_wave] == LFO_RANDOM)
            if op2 == TOP_NONE:
                op2, arg2 = TOP_S, lfo_s_arg(5, IT_LFO_WAVES[cell.pan_wave], keep=True)

        put_cell(out, r, note=note_taud, inst=cell.inst, vol=vol, pan=pan,
                 fx=op, arg=arg16, fx2=op2, arg2=arg2)

    return bytes(out)


# ── Main assembly ─────────────────────────────────────────────────────────────

def refire_zero_note_delays(cue_patterns: list, num_channels: int) -> int:
    """SD0 beside a note on a row with a pattern delay (SEx): IT strikes a
    note-delayed note again on every repetition, SD0's at each one's first
    tick (PatternDelay-NoteDelay.it), where Taud's S $D0 is no delay and the
    note sounds once. Written as SD1 — a tick late, struck every time.
    Returns the count."""
    n = 0
    for grid, rows in cue_patterns:
        chans = range(min(num_channels, len(grid)))
        for r in range(rows):
            if not any(grid[ch][r].effect == EFF_S and (grid[ch][r].effect_arg >> 4) == 0xE
                       and grid[ch][r].effect_arg & 0xF for ch in chans):
                continue
            for ch in chans:
                cell = grid[ch][r]
                if cell.effect == EFF_S and cell.effect_arg == 0xD0 and 0 <= cell.note <= 119:
                    cell.effect_arg = 0xD1
                    n += 1
    return n


def relocate_late_note_delays(cue_patterns: list,
                              num_channels: int, initial_speed: int) -> None:
    """Move SDx-delayed notes to the next row when x ≥ tick speed.

    IT triggers a Note Delay during the current row; if x reaches the tick
    speed, the trigger never lands. When the next row in the same channel is
    empty, relocate the note (with delay = x − speed) so it actually plays.
    """
    for cue, (grid, rows) in enumerate(cue_patterns):
        speed = initial_speed
        for r in range(rows):
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                if cell.effect == EFF_A and cell.effect_arg > 0:
                    speed = cell.effect_arg
                    break
            if r + 1 >= rows or speed <= 0:
                continue
            for ch in range(min(num_channels, len(grid))):
                cell = grid[ch][r]
                if cell.effect != EFF_S or cell.note < 0:
                    continue
                if ((cell.effect_arg >> 4) & 0xF) != 0xD:
                    continue
                x = cell.effect_arg & 0xF
                if x < speed:
                    continue
                nxt = grid[ch][r + 1]
                if (nxt.note >= 0 or nxt.inst or nxt.effect or nxt.effect_arg
                        or nxt.vol != -1 or nxt.volcol != -1
                        or nxt.pan_set is not None or nxt.pan_slide is not None
                        or nxt.aux_effect is not None):
                    continue
                new_delay = x - speed
                nxt.note       = cell.note
                nxt.inst       = cell.inst
                nxt.vol        = cell.vol
                nxt.volcol     = cell.volcol
                nxt.pan_set    = cell.pan_set
                nxt.aux_effect = cell.aux_effect
                if new_delay > 0:
                    nxt.effect     = EFF_S
                    nxt.effect_arg = 0xD0 | (new_delay & 0xF)
                cell.note       = -1
                cell.inst       = 0
                cell.vol        = -1
                cell.volcol     = -1
                cell.pan_set    = None
                cell.aux_effect = None
                cell.effect     = 0
                cell.effect_arg = 0
                vprint(f"  fix: position {cue} ch{ch} row{r}: SD{x:X} ≥ speed{speed}, "
                       f"moved note to row{r+1}"
                       + (f" with SD{new_delay:X}" if new_delay > 0 else ""))


def find_initial_bpm_speed(cue_patterns: list,
                            default_speed: int, default_tempo: int) -> tuple:
    speed = default_speed or 6
    tempo = default_tempo or 125
    for grid, _rows in cue_patterns[:1]:
        for ch_rows in grid:
            if not ch_rows: continue
            cell = ch_rows[0]
            if cell.effect == EFF_A and cell.effect_arg > 0:
                speed = cell.effect_arg
            # T $00..$1F slide the tempo (Schism fx_tempo); only $20 and up set it.
            if cell.effect == EFF_T and cell.effect_arg >= 0x20:
                tempo = cell.effect_arg
        break
    return speed, tempo


def song_start_tempo(h: ITHeader, patterns_rows: list) -> int:
    """The BPM the (first) song starts at, as its song entry stores it: the
    first played order's row 0 T, else the header's, clamped to Taud's range.
    Times the instruments' envelopes (parse_instruments)."""
    first = []
    for order in h.order_list:
        if order == IT_ORD_SKIP:
            continue
        if order < IT_ORD_END and order < len(patterns_rows):
            first = [patterns_rows[order]]
        break
    _, tempo = find_initial_bpm_speed(first, h.initial_speed, h.initial_tempo)
    return max(25, min(280, tempo))

def keep_muted_commands(h: ITHeader, patterns_rows: list, instruments: list) -> int:
    """In-place: Impulse Tracker runs the commands of a muted channel like any
    other's (its InitCommand table knows nothing of the mute; seen in IT.EXE for
    A, B, C, T, V, W, SBx and SEx), so one that holds a command of the whole song's
    stays a lane, with those alone, but for cells it skips whole for want of a
    sample (resolve_instrument_cells). Returns how many do."""
    kept, seen = 0, set()
    last = {}                   # channel → the last note and instrument number
    for order in h.order_list if instruments else ():
        if order in seen or order >= len(patterns_rows):
            continue
        seen.add(order)
        for ch, col in enumerate(patterns_rows[order][0]):
            for c in col if h.chnl_pan[ch] & 0x80 or h.chnl_pan[ch] == 0xC0 else ():
                if c.note < 0 and not c.inst:
                    continue
                note, inst = last.get(ch, (0, 0))
                note, inst = last[ch] = c.note if c.note >= 0 else note, c.inst or inst
                keys = instruments[inst - 1].keyboard if 0 < inst <= len(instruments) and instruments[inst - 1] else None
                if inst and 0 <= note <= 119 and not (keys and keys[note]):
                    c.effect = c.effect_arg = 0
    for ch, p in enumerate(h.chnl_pan):
        if not (p & 0x80 or p == 0xC0):
            continue
        cells = [c for grid, _ in patterns_rows if ch < len(grid) for c in grid[ch]]
        songs = lambda c: c.effect in (EFF_A, EFF_B, EFF_C, EFF_T, EFF_V, EFF_W) or (
            c.effect == EFF_S and (c.effect_arg >> 4 in (0x6, 0xB, 0xE) or not c.effect_arg))
        if not any(songs(c) and (c.effect != EFF_S or c.effect_arg) for c in cells):
            continue
        for c in cells:
            c.note, c.inst, c.volcol = -1, 0, -1
            if not songs(c) and c.effect != EFF_S:          # (an S00 recalls any S)
                c.effect = c.effect_arg = 0
        h.chnl_pan[ch] = 32
        kept += 1
    return kept


def _active_channels(h: ITHeader, patterns_rows: list) -> list:
    """Return the channel indices that become lanes (up to MAX_VOICES = 64):
    every non-muted channel up to the last one in use, so IT channel n stays
    lane n through an empty channel in between (a subsong exported alone
    leaves the lanes only the other subsongs use empty). A channel is in use
    when a cell holds anything, the volume column included.

    A song using 33..64 channels triggers 64-channel Taud mode (see assemble_taud);
    32 or fewer stays in the default 32-channel layout. Only a song exceeding 64
    active channels is capped."""
    # Muted = bit 7 of chnl_pan set, or == 0xC0
    muted = set()
    for i, p in enumerate(h.chnl_pan):
        if p & 0x80 or p == 0xC0:
            muted.add(i)

    # In-use = any non-empty cell appears on this channel
    in_use = set()
    for grid, rows in patterns_rows:
        for ch in range(64):
            if ch >= len(grid): continue
            for cell in grid[ch]:
                if cell.note >= 0 or cell.inst > 0 or cell.effect != 0 or cell.volcol >= 0:
                    in_use.add(ch)
                    break

    last = max((i for i in in_use if i not in muted), default=-1)
    active = [i for i in range(last + 1) if i not in muted]
    if len(active) > MAX_VOICES:
        warn('lanes', f"  warning: {len(active)} active channels; capping at {MAX_VOICES}",
             **{'from': len(active), 'to': MAX_VOICES})
        active = active[:MAX_VOICES]
    return active

def _per_pattern_bxx_it(patterns_rows: list):
    """Return callable(pat_idx) → (orders its jumps lead to, whether the song
    never goes on from it to the next), for `detect_subsongs`."""
    def fn(pat_idx: int):
        if not 0 <= pat_idx < len(patterns_rows):
            return set(), False
        return order_edges(*patterns_rows[pat_idx], EFF_B, EFF_C)
    return fn


def follow_it_flow(pats: list, virt_of: dict, positions: list, orders: list,
                   channels: list, label: str, instruments: list = ()) -> tuple:
    """Where Impulse Tracker's jumps, breaks and pattern loops do not lead where
    Taud's will, the song laid out in the order it is played (taud_common, "Row
    flow"): its loops outlive a pattern, a break past row 63 or out of a pattern
    longer than one cue has no Taud word, and a break in the last order goes on
    in the first. A cell whose instrument has no sample for its note is skipped
    with its commands (resolve_instrument_cells; NoMapEffects.it).

    Returns (pats, virt_of, positions, jump, aside): where the walks agree
    unchanged with no `jump`, but for the rows set_aside; else the cells in play
    order, a cue at a time, without their flow commands. `jump` is write_jump's,
    or None."""
    lengths = {pos: pats[virt_of[pos]][1] for pos in virt_of if pats[virt_of[pos]][1] > 0}
    if not lengths:
        return pats, virt_of, positions, None, []

    def lands(val):
        """The order a B leads to; another subsong's is this one's first."""
        while val < len(orders) and orders[val] == IT_ORD_SKIP:
            val += 1
        return val if val >= len(orders) or orders[val] == IT_ORD_END or val in lengths else positions[0]

    cells = [c for i in virt_of.values() for col in pats[i][0] for c in col]
    recalls = any(c.effect == EFF_S and not c.effect_arg for c in cells)
    keys = [getattr(ins, 'keyboard', None) for ins in instruments or ()]
    skips = bool(keys) and any(c.effect in (EFF_B, EFF_C, EFF_S) and (c.note >= 0 or c.inst) for c in cells) and (
        any(not kb or not all(kb) for kb in keys) or any(c.inst > len(keys) for c in cells))

    def names(cell):
        """The cell's note and instrument, and whether they come to no sample."""
        def after(was):
            note, inst = cell.note if cell.note >= 0 else was[0], cell.inst or was[1]
            kb = keys[inst - 1] if 0 < inst <= len(keys) else None
            return (note, inst), bool(inst and 0 <= note <= 119 and not (kb and kb[note]))
        return after

    def held(pos, row, over=True):
        grid, out = pats[virt_of[pos]][0], []
        for ch in channels:
            if ch >= len(grid) or row >= len(grid[ch]):
                continue
            cell = grid[ch][row]
            effect, arg = (over and cell.overruled) or (cell.effect, cell.effect_arg)
            if skips and (cell.note >= 0 or cell.inst):
                out.append((ch, 'N', names(cell)))
            if effect == EFF_B:
                out.append((ch, 'B', lands(arg)))
            elif effect == EFF_C:
                out.append((ch, 'C', arg))
            elif effect == EFF_S:
                if recalls:
                    out.append((ch, 'M', arg) if arg else (ch, 'S', 0))
                if arg >> 4 in (0xB, 0xE):
                    out.append((ch, 'L' if arg >> 4 == 0xB else 'E', arg & 0xF))
        return out

    def out_of_flow(cell, repeats, recalled=None):
        cell = copy.copy(cell)
        if recalled is not None and recalled >= 0:
            cell.effect_arg = recalled
        if cell.effect in (EFF_B, EFF_C) or (cell.effect == EFF_S and cell.effect_arg >> 4 == 0xB):
            cell.effect = cell.effect_arg = 0
        elif cell.effect == EFF_S and cell.effect_arg >> 4 == 0xE:
            cell.effect_arg = 0xE0 | min(15, repeats)
        return cell

    walk = flow_impulsetracker(held, orders, lengths, positions[0])
    laid, jump = follow_flow(walk, held,
                             {pos: pats[virt_of[pos]] for pos in positions if pos in lengths},
                             64, ITRow, out_of_flow, label, lambda pos, row: held(pos, row, False))
    if laid:
        return laid, {i: i for i in range(len(laid))}, list(range(len(laid))), jump, []
    memory = {}
    for pos, row, _ in walk[0] if recalls else ():          # an S00 says what it recalls where it is played
        for ch, col in enumerate(pats[virt_of[pos]][0]):
            if row < len(col) and col[row].effect == EFF_S:
                col[row].effect_arg = memory[ch] = col[row].effect_arg or memory.get(ch, 0)
    return pats, virt_of, positions, jump, set_aside(pats, {(virt_of[pos], row) for pos, row, _ in walk[0]}, ITRow)


def _build_song_payload(h: ITHeader, patterns_rows_template: list,
                        positions: list, sample_ratio: dict,
                        inst_vols: dict, active_channels: list,
                        *, song_label: str = 'song', opl_tl: dict = None,
                        instruments: list = None, samples: list = None,
                        still: dict = None) -> tuple:
    """Build pattern bin + cue sheet + song-entry kwargs for one subsong.

    Returns (pat_comp, cue_comp, entry_kwargs). The caller fills in
    `song_offset` from the global layout before calling encode_song_entry.

    Every order position gets a PRIVATE copy of its pattern before the
    stateful walks (recall resolution, porta-retrigger stripping, late-note-
    delay relocation, Bxx remap on chunks), so a pattern played in several
    places is read in the context of each — its `00` recalls and "the
    instrument the channel already holds" are those of the place it plays in,
    not of its first visit. Each copy is chunked on its own; the cues are
    already one Taud pattern per cue and lane, and deduplicate_patterns
    merges those that come out alike, so a song without such a pattern
    converts exactly as it did. The copies also keep the template intact for
    the next subsong.
    """
    # One copy per playable position, in play order; `virt_of` maps the
    # position to its copy.
    pats = []
    virt_of = {}
    for pos in positions:
        order = h.order_list[pos]
        if order >= IT_ORD_END or order >= len(patterns_rows_template):
            continue
        virt_of[pos] = len(pats)
        pats.append(copy_cells(patterns_rows_template[order]))
    pats, virt_of, positions, jump, aside = follow_it_flow(
        pats, virt_of, positions, h.order_list, active_channels, song_label, instruments)

    seed_channel_volumes(pats, h.chnl_vol)
    if h.old_effects:
        mark_clock_it(pats, 64, h.initial_speed or 6)
    ic = resolve_instrument_cells(pats, 64, instruments or [], samples or [], h.old_effects,
                                  h.initial_speed or 6, h.initial_tempo or 125,
                                  h.compat_gxx)
    if any(ic.values()):
        vprint(f"  [{song_label}] instrument cells: {ic['skipped']} skipped (note maps "
               f"to no sample), {ic['silenced']} note(s) silenced, {ic['voided']} "
               f"void instrument(s), {ic['restruck']} lone instrument(s) restruck, "
               f"{ic['ignored']} ignored after a note-off")

    vprint(f"  [{song_label}] resolving IT recalls…")
    resolve_it_recalls(pats, 64, h.compat_gxx)
    mark_vibrato_waves_it(pats, 64, h.old_effects)
    split_fine_kl(pats, 64)
    n_taken, n_unglide = unglide_sample_switches(pats, 64, instruments, h.compat_gxx)
    if h.linear_slides:
        n_stepped = play_linear_slides(pats, 64, instruments or [], samples or [], h.initial_speed or 6, h.slide_tables)
        if n_stepped:
            vprint(f"  [{song_label}] {n_stepped} slide(s) at a step of their own, to stay with Impulse Tracker's")
    else:
        play_amiga_slides(pats, 64, instruments or [], samples or [], h.initial_speed or 6)
    resolve_it_vibrato(pats, 64, h.old_effects)
    resolve_it_panning(pats, 64, h.chnl_pan, instruments or [], samples or [],
                       h.initial_speed or 6, still)
    if n_taken:
        vprint(f"  [{song_label}] {n_taken} portamento(s) onto another sample")
    if n_unglide:
        vprint(f"  [{song_label}] {n_unglide} portamento(s) onto another sample "
               f"struck as notes")
    n_z, n_zdrop = resolve_it_macros(pats, 64, h.midi, instruments)
    if n_z or n_zdrop:
        vprint(f"  [{song_label}] Zxx: {n_z} filter write(s), {n_zdrop} left out")

    n_dropped = drop_porta_retriggers(pats, 64, h.compat_gxx, bool(instruments and h.use_instruments),
                                      instruments or [], samples or [])
    if n_dropped:
        vprint(f"  [{song_label}] dropped {n_dropped} instrument byte(s) from "
               f"porta-tied rows (IT envelope-retrigger bug)")

    init_speed, _ = find_initial_bpm_speed(pats, h.initial_speed, h.initial_tempo)
    relocate_late_note_delays(pats, 64, init_speed)
    refire_zero_note_delays(pats, 64)

    # The first channel after the song's with nothing on it (a muted one may
    # have) is a lane for their overflow, and becomes one of the song's when it
    # gets any; never the 33rd, which would make it a 64-lane song.
    spare = [ch for ch in range(max(active_channels) + 1, 64) if all(
        c.note < 0 and not c.inst and not c.effect and c.volcol < 0
        for grid, _ in pats if ch < len(grid) for c in grid[ch])][:len(active_channels) != NUM_VOICES]
    n_gvol, n_short = resolve_it_global_slides(pats, active_channels + spare)
    if any(c.effect for ch in spare for grid, _ in pats if ch < len(grid) for c in grid[ch]):
        active_channels = active_channels + spare
    if n_short:
        vprint(f"  [{song_label}] {n_short} of {n_gvol} global volume slide(s) too fast "
               f"for the free lanes: slowed")

    put_back(pats, aside)
    chunks, chunk_map, chunk_lens = split_patterns(pats)

    C = len(active_channels)

    # 64-channel Taud mode when the song uses 33+ channels (terranmon.txt §xHDR).
    # Cue width follows: 128 bytes / 64 channels vs the default 64 bytes / 32 channels.
    cue_voices = MAX_VOICES if C > NUM_VOICES else NUM_VOICES
    cue_size   = cue_voices * 2
    cue_cap    = NUM_CUES_64 if cue_voices > NUM_VOICES else NUM_CUES

    # Cue list = expand each subsong position into chunk indices for its pattern.
    # pos_to_cue maps the original order-list position → first cue in this song.
    cue_list = []
    pos_to_cue = {}
    for pos in positions:
        if pos not in virt_of:
            continue
        pos_to_cue[pos] = len(cue_list)
        for ci in chunk_map[virt_of[pos]]:
            cue_list.append(ci)
    for pos in range(len(h.order_list) - 2, -1, -1):    # a B to a "+++" goes on past it
        if h.order_list[pos] == IT_ORD_SKIP and pos + 1 in pos_to_cue:
            pos_to_cue.setdefault(pos, pos_to_cue[pos + 1])

    # Bxx remap: source-position → cue-index. Cross-subsong Bxx targets clamp
    # to cue 0 (loop the subsong rather than jump out of bounds). Only walk
    # chunks that this song actually emits — avoids spurious warnings on
    # patterns owned by other subsongs.
    _remap_bc_effects(chunks, chunk_map, pos_to_cue, C,
                      default_target=0, warn_label=song_label,
                      chunk_indices=set(cue_list))

    speed, tempo = find_initial_bpm_speed(pats, h.initial_speed, h.initial_tempo)
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF
    vprint(f"  [{song_label}] initial speed={speed}, tempo={tempo} BPM")

    default_pans = [_it_default_pan(h.chnl_pan[ch]) for ch in active_channels]

    pat_bin = bytearray()
    holding = {}                    # channel → the slot it holds, in play order
    for ci in cue_list:
        cg = chunks[ci]
        for vi, ch in enumerate(active_channels):
            pat_bin += build_pattern_it(cg, ch, default_pans[vi], inst_vols,
                                          amiga_mode=not h.linear_slides,
                                          opl_tl=opl_tl, entry_inst=holding.get(ch, 0),
                                          old_effects=h.old_effects)
            rows = cg[ch] if ch < len(cg) else []
            for cell in rows[:PATTERN_ROWS]:
                if cell.inst > 0:
                    holding[ch] = cell.inst

    pat_bin = rescale_offset_effects_per_slot(
        bytes(pat_bin), len(cue_list), C, sample_ratio)
    pat_bin, n_paused, n_nearer = stop_short_glides(
        pat_bin, C, [chunk_lens[ci] for ci in cue_list], speed, not h.linear_slides)
    if n_paused or n_nearer:
        vprint(f"  [{song_label}] {n_paused} tone portamento(s) paused short of their note, {n_nearer} given a nearer one")
    if jump:
        pat_bin = write_jump(pat_bin, C, *jump)

    orig_count = len(cue_list) * C
    pat_bin, pat_remap, num_taud_pats = deduplicate_patterns(pat_bin, orig_count)
    vprint(f"  [{song_label}] patterns: {orig_count} → {num_taud_pats} unique "
           f"({orig_count - num_taud_pats} deduplicated)")
    if num_taud_pats > NUM_PATTERNS_MAX:
        sys.exit(f"error: [{song_label}] {num_taud_pats} unique patterns "
                 f"> {NUM_PATTERNS_MAX} Taud pattern limit.")

    empty_cue = encode_cue([], 0, num_voices=cue_voices)
    sheet = bytearray(cue_cap * cue_size)
    for c in range(cue_cap):
        sheet[c*cue_size:(c+1)*cue_size] = empty_cue

    n_emit = min(len(cue_list), cue_cap)
    len_cue_count = 0
    for cue_idx in range(n_emit):
        ci = cue_list[cue_idx]
        base_pat = cue_idx * C
        pat_idx_list = [pat_remap[base_pat + vi] for vi in range(C)]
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
        sheet[cue_idx*cue_size:(cue_idx+1)*cue_size] = encode_cue(pat_idx_list, instr, num_voices=cue_voices)

    if n_emit == 0:
        set_cue_instruction(sheet, 0, CUE_INST_HALT, num_voices=cue_voices)
    if len_cue_count:
        vprint(f"  [{song_label}] emitted {len_cue_count} LEN cue instruction(s) "
               f"for partial-length patterns")

    cue_bytes, num_cues = finalize_cue_sheet(sheet, num_voices=cue_voices)
    # Number the patterns lane by lane, as Microtone's Renumber does (item 253).
    pat_bin, cue_bytes, num_taud_pats, num_cues, _ = renumber_patterns_lane_major(
        pat_bin, cue_bytes, num_voices=cue_voices)
    pat_comp = compress_blob(bytes(pat_bin), f"[{song_label}] pattern bin")
    cue_comp = compress_blob(cue_bytes,      f"[{song_label}] cue sheet")

    flags_byte = 0x00 if h.linear_slides else 0x01
    global_vol_taud = min(0xFF, round(h.global_vol * 255 / 128))
    mixing_vol_taud = min(0xFF, round(h.mix_vol    * 255 / 128))

    entry_kwargs = dict(
        num_voices=C,
        num_patterns=num_taud_pats,
        bpm_stored=bpm_stored,
        tick_rate=speed,
        base_note=TUNING_C9,
        base_freq=TUNING_IT,
        flags_byte=flags_byte,
        pat_bin_comp_size=len(pat_comp),
        cue_sheet_comp_size=len(cue_comp),
        global_vol=global_vol_taud,
        mixing_vol=mixing_vol_taud,
        num_cues=num_cues,
    )
    return pat_comp, cue_comp, entry_kwargs


def assemble_taud(h: ITHeader, samples: list, instruments: list,
                  patterns_rows: list, decompress: bool,
                  with_project_data: bool = True) -> bytes:
    # ── Active channels (shared across subsongs) ─────────────────────────────
    active_channels = _active_channels(h, patterns_rows)
    C = len(active_channels)
    if C == 0:
        sys.exit("error: no active channels found")
    # 64-channel Taud mode when the song uses 33+ channels (terranmon.txt §xHDR).
    is_64ch = C > NUM_VOICES
    if is_64ch:
        vprint(f"  64-channel mode: {C} active channels (>32)")

    # ── Build sample proxy list (0-indexed, slot 0 unused) ──────────────────
    # When use_instruments: map Taud instrument slots to samples via canonical_sample.
    # Pattern cells carry IT instrument numbers; for use_instruments mode, those
    # are instrument indices; we remap to samples below.
    # Taud only knows "instrument" slots (1-based, 8-bit). We lay samples in order.
    # Map IT sample (0-based) → IXMP patch dict template used when building the
    # per-instrument patch list. Populated by the use_instruments branch below.
    it_sample_patch_meta = {}
    still = still_instruments(h, instruments, patterns_rows) if h.use_instruments else {}
    if still:
        vprint(f"  {len(still)} instrument(s) copied without their pan swing, for surround channels")

    if h.use_instruments:
        # Build a proxy sample list where Taud inst slot = IT inst index,
        # resolved to the canonical sample. Slot 0 unused.
        proxy = [None] * (max(len(instruments), 256) + 1)
        inst_vols = {}
        instr_data_by_slot = {}
        for ii, inst in enumerate(instruments):
            taud_slot = ii + 1
            if taud_slot >= 256: break
            if inst is None: continue
            si = inst.canonical_sample - 1   # 0-based sample index
            if si < 0 or si >= len(samples) or samples[si] is None:
                continue
            src_smp = samples[si]
            proxy[taud_slot] = src_smp
            # IT splits per-sample volume into TWO concepts that Taud now
            # carries in two separate bytes:
            #   * inst.gv (0..128) * sample.gv (0..64) — continuous multiplier
            #     on every output sample (matches Schism's
            #     `chan->instrument_volume = (psmp->global_volume * penv->global_volume) >> 7`,
            #     csndfile.c:1317). Goes to byte 171 (IGV).
            #   * sample.vol (Sv, 0..64) — per-trigger seed for chan->volume,
            #     replaceable by an explicit V column on the same row (Schism
            #     effects.c:1302, :1432, :1819). Goes to byte 196 (DNV).
            # Folding sample.vol into IGV (the pre-2026-05-09 layout) caused
            # any V-column override on a sample with default vol < 64 to be
            # attenuated a second time — see terranmon §2350.
            smp_default_vol = min(getattr(src_smp, 'vol', 64), 64)
            inst_vols[taud_slot] = min(smp_default_vol, 0x3F)
            smp_gv = min(getattr(src_smp, 'gv', 64), 64)
            inst_gv_255 = min(255, round(inst.gv * smp_gv * 255 / (128 * 64)))
            default_note_vol_255 = dnv_from_volume64(smp_default_vol)

            # IT pitch-pan centre: note number 0..119 (C-5 = 60). The Taud
            # representation is the absolute 4096-TET note value used in patterns
            # (anchored to TAUD_C4 at IT note 60).
            ppc_taud = _it_ppc_word(inst.ppc)

            # IT default pan: instrumentwise (IMPI+0x19) takes precedence when
            # it is used (its bit 7 CLEAR); otherwise samplewise (IMPS+0x2F)
            # when its bit 7 is SET; otherwise none — the channel keeps its pan.
            # Both fields encode 0..64 → rescale to Taud's 0..255 range. The
            # engine applies byte 177 only under the pan LOOP word's `p` bit
            # (bit 7), set below exactly when one of the two is used.
            smp_dfp_raw = getattr(src_smp, 'dfp', 0)
            uses_pan = True
            if smp_dfp_raw & 0x80:              # (the sample's first: build_multi_sample_ixmp_patches_it)
                default_pan = min(255, max(0, round(min(smp_dfp_raw & 0x7F, 64) * 255 / 64)))
            elif inst.dfp is not None:
                default_pan = min(255, max(0, round(inst.dfp * 255 / 64)))
            else:
                default_pan = 0x80
                uses_pan = False

            # Auto-vibrato lives on the canonical sample (not the IT instrument).
            # IT samplewise auto-vibrato: Vis (speed 0..64), Vid (depth 0..64),
            # Vir (rate 0..255 — IT-style ramp-in), Vit (waveform 0..3).
            # Taud byte 175 (Vibrato Speed) follows FT2 0..255 scale: rescale Vis.
            # Taud byte 187 (Vibrato Depth) is full 0..255: rescale Vid 0..64 → 0..255.
            # Taud byte 188 (Vibrato Rate) is IT Vir verbatim.
            # Taud byte 176 (Vibrato Sweep) is FT2-only — leave 0 for IT.
            #
            # Vir 0 means the depth accumulator never leaves zero, so IT plays
            # NO auto-vibrato however deep Vid is (openmpt123 renders such a
            # sample dead flat). Taud reads a zero ramp field as "full depth at
            # once" — the FT2 sweep convention, and the one the instrument
            # editor needs — so the silence has to be carried as depth 0.
            vib_speed_taud = min(255, round(src_smp.av_speed * 255 / 64))
            vib_depth_taud = (0 if (src_smp.av_sweep & 0xFF) == 0
                              else min(255, round(src_smp.av_depth * 255 / 64)))
            # IT NNA (0=cut, 1=continue, 2=note off, 3=note fade) →
            # Taud NNA  (00=note off, 01=cut, 10=continue, 11=fade).
            it_to_taud_nna = (0b01, 0b10, 0b00, 0b11)
            nna_taud = it_to_taud_nna[inst.nna & 0x03]

            instr_data_by_slot[taud_slot] = {
                'vol_env':       inst.vol_envelope,
                'vol_env_loop':  inst.vol_env_loop,
                'vol_env_sus':   inst.vol_env_sus,
                'pan_env':       inst.pan_envelope,
                'pan_env_loop':  inst.pan_env_loop | (0x80 if uses_pan else 0),
                'pan_env_sus':   inst.pan_env_sus,
                'pf_env':        inst.pf_envelope,
                'pf_env_loop':   inst.pf_env_loop,
                'pf_env_sus':    inst.pf_env_sus,
                'inst_gv': inst_gv_255,
                'default_note_vol': default_note_vol_255,
                'fadeout': inst.fadeout,
                'vib_speed':  vib_speed_taud,
                'vib_depth':  vib_depth_taud,
                'vib_sweep':  0,                       # FT2-only; IT uses vib_rate
                'vib_rate':   src_smp.av_sweep & 0xFF, # IT Vir (samplewise sweep)
                'vib_wave':   it_autovib_wave(src_smp.av_wave),  # an LFO_WAVE code
                'default_pan': default_pan,
                # IT's units: the engine shifts (note − centre) octaves ×
                # separation × 6, IT's (note − centre) × pps ÷ 2.
                'pps':        _it_pps(inst.pps),
                'ppc_taud':   ppc_taud & 0xFFFF,
                'pan_swing':  min(255, round(inst.rp * 255 / 64)) if inst.rp else 0,
                'vol_swing':  min(255, round(inst.rv * 255 / 100)) if inst.rv else 0,
                'ifc':        inst.ifc,
                'ifr':        inst.ifr,
                'sample_detune': 0,                    # IT samples have no finetune
                'nna':        nna_taud,
                'dct':        inst.dct,
                'dca':        inst.dca,
            }
        # ── Ixmp: pool keyboard-referenced extra samples beyond slot 255 ───────
        # IT instruments can map different IT notes to different samples via the
        # keyboard table (IMPI+0x44). The canonical sample is already in the proxy
        # at the instrument's Taud slot; extras (any other sample referenced in
        # the keyboard) get appended past index 256 so build_sample_inst_bin_it
        # pools them (its inst-record loop skips i >= 256 — see the same file).
        # We then look up their bin offsets via the returned offsets dict and
        # emit one Ixmp patch per (sample, contiguous-note-range) pair.
        extras_keys = []   # ordered list of ('it_smp', si) — index into the proxy is 256 + position
        for ii, inst in enumerate(instruments):
            if inst is None: continue
            canonical = inst.canonical_sample
            kbd = getattr(inst, 'keyboard', None) or []
            for kb_smp in kbd:
                if kb_smp == 0 or kb_smp == canonical:
                    continue
                si = kb_smp - 1
                if 0 <= si < len(samples) and samples[si] is not None and samples[si].sample_data:
                    key = ('it_smp', si)
                    if key not in extras_keys:
                        extras_keys.append(key)
        if any(key_plays_nothing(k, samples)
               for inst in instruments if inst is not None
               for k in (getattr(inst, 'keyboard', None) or [])):
            extras_keys.append(('rest',))
        extras_base = len(proxy)
        for key in extras_keys:
            proxy.append(silence_sample() if key == ('rest',) else samples[key[1]])

        sampleinst_raw, bin_offsets, sample_ratio, pool_order, bin_offsets_r = build_sample_inst_bin_it(proxy, instr_data_by_slot)
        # Map ('it_smp', si) → sample-bin offset (and channel 2's, when the
        # sample is stereo — the Ixmp patch needs both pointers).
        extras_offsets = {key: bin_offsets.get(extras_base + j, 0)
                          for j, key in enumerate(extras_keys)}
        extras_offsets_r = {key: bin_offsets_r[extras_base + j]
                            for j, key in enumerate(extras_keys)
                            if (extras_base + j) in bin_offsets_r}
        # Also include each canonical sample at its taud-slot offset so the patch
        # builder can reuse them when an instrument's keyboard cell references the
        # canonical sample at a non-canonical note range.
        for ii, inst in enumerate(instruments):
            if inst is None: continue
            taud_slot = ii + 1
            if taud_slot >= 256: continue
            canon = inst.canonical_sample
            if canon == 0: continue
            si = canon - 1
            if 0 <= si < len(samples) and samples[si] is not None and ('it_smp', si) not in extras_offsets:
                # Look up the pool offset for the canonical via the proxy slot.
                if taud_slot in bin_offsets:
                    extras_offsets[('it_smp', si)] = bin_offsets[taud_slot]
                    if taud_slot in bin_offsets_r:
                        extras_offsets_r[('it_smp', si)] = bin_offsets_r[taud_slot]
        sample_ratio = ratios_by_key(instruments, sample_ratio, {
            key[1]: sample_ratio.get(extras_base + j, 1.0) for j, key in enumerate(extras_keys) if key != ('rest',)})
    else:
        # Samples referenced directly; proxy is samples list (0-based, slot 0 unused).
        # No instruments in the file → no multi-sample mapping → no Ixmp patches.
        proxy = [None] + list(samples)
        inst_vols = {
            i+1: min(s.vol, 0x3F)
            for i, s in enumerate(samples)
            if s is not None
        }
        # An IT sample still carries three things the base record has fields for,
        # and leaving them at their neutral defaults loses them: its own default
        # pan (IMPS+0x2F), its auto-vibrato (Vis/Vid/Vir/Vit at IMPS+0x4C), and
        # its New Note Action — which sample mode does not have at all, so a new
        # note replaces the voice outright and the record must say Note Cut.
        # The Ixmp patch builder (_it_patch_fields) already forwards the first
        # two for the stereo-sample patches it emits from this same branch; the
        # base record was the odd one out.
        instr_data_by_slot = {}
        for i, s in enumerate(samples):
            if s is None:
                continue
            smp_dfp = getattr(s, 'dfp', 0)
            instr_data_by_slot[i + 1] = {
                'nna':        0b01,                    # Note Cut
                'default_pan': (min(255, max(0, round(min(smp_dfp & 0x7F, 64) * 255 / 64)))
                                if (smp_dfp & 0x80) else 0x80),
                # `p` (use default pan): without it the engine ignores byte 177.
                'pan_env_loop': 0x80 if (smp_dfp & 0x80) else 0,
                'vib_speed':  min(255, round(getattr(s, 'av_speed', 0) * 255 / 64)),
                # Vir 0 = IT never ramps the depth in, i.e. no vibrato at all.
                'vib_depth':  (0 if (getattr(s, 'av_sweep', 0) & 0xFF) == 0
                               else min(255, round(getattr(s, 'av_depth', 0) * 255 / 64))),
                'vib_sweep':  0,                       # FT2-only; IT uses vib_rate
                'vib_rate':   getattr(s, 'av_sweep', 0) & 0xFF,   # IT Vir
                'vib_wave':   it_autovib_wave(getattr(s, 'av_wave', 0)),
            }
        sampleinst_raw, bin_offsets, sample_ratio, pool_order, bin_offsets_r = build_sample_inst_bin_it(proxy, instr_data_by_slot)
        extras_offsets = {}
        extras_offsets_r = {}

    assert is_image_size(len(sampleinst_raw))

    compressed   = compress_blob(sampleinst_raw, "sample+inst bin")
    comp_size    = len(compressed)

    # ── Detect subsongs ──────────────────────────────────────────────────────
    subsongs = detect_subsongs(h.order_list, _per_pattern_bxx_it(patterns_rows),
                               terminators=(IT_ORD_END,),
                               skip_marker=IT_ORD_SKIP)
    if not subsongs:
        # Degenerate file: every order is a terminator. Emit one empty subsong.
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
    song_payloads = []   # list of (pat_comp, cue_comp, entry_kwargs)
    # Taud slot → carrier total level of every slot an OPL sample plays.
    opl_tl = {slot: opl_carrier_tl(smp.opl) for slot, smp in enumerate(proxy)
              if 0 < slot < 256 and smp is not None and getattr(smp, 'opl', None)}
    if opl_tl:
        vprint(f"  {len(opl_tl)} OPL instrument(s)")

    for i, ss in enumerate(subsongs):
        label = f"song {i}" if n_songs > 1 else "song"
        song_payloads.append(_build_song_payload(
            h, patterns_rows, ss['positions'],
            sample_ratio, inst_vols, active_channels,
            song_label=label, opl_tl=opl_tl,
            instruments=instruments if h.use_instruments else [],
            samples=samples, still=still))

    # ── Compute layout offsets and assemble song table ───────────────────────
    song_table_off = TAUD_HEADER_SIZE + comp_size
    first_song_off = song_table_off + TAUD_SONG_ENTRY * n_songs

    song_table = bytearray()
    cur_off = first_song_off
    for pat_comp, cue_comp, entry_kwargs in song_payloads:
        entry = encode_song_entry(song_offset=cur_off, **entry_kwargs)
        assert len(entry) == TAUD_SONG_ENTRY
        song_table += entry
        cur_off += len(pat_comp) + len(cue_comp)

    # ── Project Data (optional) ──────────────────────────────────────────────
    # IT distinguishes instruments from samples, so both INam and SNam can carry
    # distinct content. Slot 0 is unused, so the tables are 1-indexed with an
    # empty slot-0 entry.
    proj_data = b''
    proj_off  = 0
    # 64-channel mode REQUIRES an xHDR section (else the version bit-5 file is invalid),
    # so emit project data even when --no-project-data would otherwise skip it — in that
    # case only the xHDR block is written, no names/Ixmp.
    if with_project_data or is_64ch:
        pd_kwargs = dict(is_64channel=is_64ch)
        if with_project_data:
            inst_names = [''] + [(inst.name if inst is not None else '')
                                 for inst in instruments[:255]]
            # SNam mirrors the deduplicated sample pool: one entry per distinct
            # sample, in pool order (0-based), named after the sample itself. The
            # reader dedupes instrument records by (ptr,len), sorts ascending by
            # ptr, and matches SNam[i] positionally to that list, so this ordering
            # labels every sample correctly and a shared sample (e.g.
            # "ChipBass.looped") appears exactly once instead of once per
            # referencing instrument slot.
            smp_names  = [(getattr(s, 'name', '') or '')
                          for s in pool_order[:255]]

            # Ixmp patches — only the use_instruments branch maps IT notes to multiple
            # samples; the sample-mode branch has nothing to emit because there's no
            # keyboard table on a raw IT sample.
            ixmp_patches = {}
            if h.use_instruments and extras_offsets:
                for ii, inst in enumerate(instruments):
                    if inst is None: continue
                    taud_slot = ii + 1
                    if taud_slot >= 256: continue
                    if taud_slot in opl_tl:
                        continue        # an OPL instrument has no keyboard map (§7.8)
                    patches = _build_it_ixmp_patches(inst, samples, extras_offsets,
                                                     extras_offsets_r)
                    if patches:
                        ixmp_patches[taud_slot] = patches
            elif bin_offsets_r:
                # Sample mode: no keyboard table, so the only patches needed are
                # the ones that carry a STEREO sample's second channel — one
                # full-range patch per stereo slot (item 90).
                for slot, ptr_r in bin_offsets_r.items():
                    if not (1 <= slot < 256):
                        continue
                    smp = samples[slot - 1] if slot - 1 < len(samples) else None
                    if smp is None or not smp.sample_data:
                        continue
                    ixmp_patches[slot] = _build_it_stereo_patch(
                        smp, bin_offsets.get(slot, 0), ptr_r)
            if ixmp_patches:
                vprint(f"  ixmp: {sum(len(p) for p in ixmp_patches.values())} "
                       f"patches across {len(ixmp_patches)} instruments")

            # IT's song message becomes PMsg (item 115.2) — the only project
            # string IT carries beyond the title.
            it_message = h.message
            if it_message:
                vprint(f"  message: {len(it_message)} chars, "
                       f"{it_message.count(chr(10)) + 1} lines -> PMsg")
            # ILup (§9.23): a sample with a sustain loop AND a loop plays both —
            # the record's own sample, and every patch's (_it_loop_list). The
            # record's guard is taken from its bytes as written.
            loop_lists = []
            for slot in range(1, min(len(proxy), 256)):
                s = proxy[slot]
                if s is None or not s.sample_data or slot in opl_tl:
                    continue
                loops = _it_loop_list(s)
                if not loops:
                    continue
                base = image_pool_size(len(sampleinst_raw)) + slot * 256
                ptr, slen, _rate, play, ls, le, fl = struct.unpack_from('<IHHHHHB', sampleinst_raw, base)
                loop_lists.append({'inst': slot, 'patch': ILUP_RECORD,
                                   'guard': loops_guard(ptr, slen, play, ls, le, fl),
                                   'length': slen, 'play_start': play, 'loops': loops})
            loop_lists += ilup_entries_for_patches(ixmp_patches)
            if loop_lists:
                vprint(f"  ilup: {len(loop_lists)} samples with a sustain loop and a loop")

            pd_kwargs.update(project_name=h.title,
                             message=it_message,
                             instrument_names=inst_names,
                             sample_names=smp_names,
                             ixmp_patches=ixmp_patches or None,
                             loop_lists=loop_lists or None)

        proj_data = build_project_data(**pd_kwargs)
        if proj_data:
            proj_off = cur_off
            vprint(f"  project data: {len(proj_data)} bytes @ offset {proj_off}")

    # ── Header ───────────────────────────────────────────────────────────────
    # Version byte carries the xHDR bit (0x20) in 64-channel mode (terranmon.txt §xHDR).
    sig = (SIGNATURE + b' ' * 14)[:14]
    version_byte = TAUD_VERSION | (XHDR_FLAG if is_64ch else 0)
    header = (
        TAUD_MAGIC +
        bytes([version_byte, n_songs & 0xFF]) +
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
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input',  help='Input .it file')
    ap.add_argument('output', help='Output .taud file')
    ap.add_argument('-v', '--verbose', action='store_true')
    ap.add_argument('--warnings', action='store_true',
                    help='End with a line of JSON saying what of the song was lost')
    ap.add_argument('--no-decompress', action='store_true',
                    help='Treat compressed IT samples as silent (debug)')
    ap.add_argument('--no-project-data', action='store_true',
                    help='Omit the optional Project Data section '
                         '(song / instrument / sample names)')
    ap.add_argument('--mono-samples', action='store_true',
                    help='Downmix stereo IT samples to mono instead of keeping '
                         'both channels (a stereo sample costs twice the pool '
                         'bytes and needs an Ixmp stereo patch)')
    args = ap.parse_args()
    set_verbose(args.verbose)

    with open(args.input, 'rb') as f:
        data = f.read()

    vprint(f"parsing '{args.input}' ({len(data)} bytes)…")
    h = parse_it_header(data)
    vprint(f"  title: '{h.title}'")
    vprint(f"  orders={h.ord_count} insts={h.ins_count} "
           f"samples={h.smp_count} patterns={h.pat_count}")
    vprint(f"  flags: linear={h.linear_slides} use_inst={h.use_instruments} "
           f"compat_gxx={h.compat_gxx}")

    samples     = parse_samples(data, h, decompress=not args.no_decompress,
                                keep_stereo=not args.mono_samples)
    patterns_rows = parse_patterns(data, h)
    instruments = (parse_instruments(data, h, song_start_tempo(h, patterns_rows))
                   if h.use_instruments else [])
    n_kept = keep_muted_commands(h, patterns_rows, instruments)
    if n_kept:
        vprint(f"  {n_kept} muted channel(s) kept for their commands")
    for grid, rows in patterns_rows:
        resolve_row_jumps(grid, rows, EFF_B, EFF_C, break_resets=False)

    taud = assemble_taud(h, samples, instruments, patterns_rows,
                         decompress=not args.no_decompress,
                         with_project_data=not args.no_project_data)

    with open(args.output, 'wb') as f:
        f.write(taud)

    print(f"wrote {len(taud)} bytes to '{args.output}'")
    if args.verbose:
        print(f"  magic ok: {taud[:8].hex()}", file=sys.stderr)
        sig_off = TAUD_HEADER_SIZE - 14
        print(f"  signature: {taud[sig_off:sig_off+14]}", file=sys.stderr)
    if args.warnings:
        print_warnings()


if __name__ == '__main__':
    main()
