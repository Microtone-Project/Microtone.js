#!/usr/bin/env python3
"""s3m2taud.py — Convert Scream Tracker 3 (.s3m) to TSVM Taud (.taud)

Usage:
    python3 s3m2taud.py input.s3m output.taud [-v]

Limits:
    - Up to 20 S3M channels (excess disabled; hard error if pattern count
      × channel count > 4095).
    - The sample pool grows from 8 MB up to 256 MB; if all samples together
      exceed that, every sample is globally resampled down (with c2spd adjusted)
      so pitch is preserved.
    - AdLib melody instruments become Taud OPL instruments (Metainstrument type
      8): the instrument's twelve register bytes, played by the engine's own
      OPL channel at the instrument's C2SPD, on OpenMPT's reading of how ST3
      drives the chip (see "AdLib instruments" below).  The AdLib DRUM types
      3…7 are silent, as they are in ST3 and OpenMPT.

Effect support:
    Full A..Z dispatch per TAUD_NOTE_EFFECTS.md "ProTracker to Taud conversion
    table" and "ScreamTracker 3 conversion notes". ST3 shared-memory recalls
    (D/E/F/I/J/K/L/Q/R/S with $00 arg) are eagerly resolved per channel.
    Cxx is BCD-decoded. K/L are split into H $0000 / G $0000 + volume-column
    slide. M/N/X/P fold into volume / pan columns. W (global vol slide)
    converts to Taud W (arg in high byte, same encoding as D). X converts to
    pan column. Y (panbrello) converts
    to Taud Y. S5 selects the panbrello LFO waveform. S8x converts to a pan
    column SET of round(x * 4.2), mapping nibble 0-15 directly to pan 0-63.

AdLib instruments, as OpenMPT plays them (soundlib/OPL.cpp, Sndmix.cpp,
S3MTools.cpp — openmpt123 is the oracle every number here was checked against):
    - The instrument record's bytes 0x10…0x1B are the patch: D00…D0B, the
      modulator then the carrier for registers 0x20, 0x40, 0x60, 0x80 and 0xE0,
      then 0xC0.  The wave selects keep all three bits (OpenMPT runs the chip
      in OPL3 mode).  C2SPD 0 reads as 8363, below 1024 as 1024, and an ST3
      file's AdLib C2SPD keeps only its low 16 bits.
    - Volume reaches the chip as total level: `63 − (63 − TL)·(v′+1)/64` on the
      carrier, v′ being the 0…64 volume scaled to 0…63 — so volume 32 is 23 dB
      down, not 6, and volume 0 is 47 dB down, not silence.  A volume SET and
      the default volume are converted on that curve (`opl_volume`); a volume
      SLIDE stays a linear slide, which is where the conversion is approximate.
    - `^^^` keys the channel off — "OPL voices are not cut but enter the
      release portion of their envelope" — where a sample is cut.
    - An AdLib channel (types 16…29) starts centred, whatever the panning
      table says, as OpenMPT reads an ST3 file.
    - Loudness against the samples is OpenMPT's own calibration, "as loud as in
      DOSBox and a real SoundBlaster 16": `OPL_LEVEL_OCTET`.
"""

import argparse
import copy
import math
import struct
import sys

from taud_common import (
    resolve_row_jumps,
    dnv_from_volume64,
    set_verbose, vprint,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    SAMPLEBIN_SIZE, INSTBIN_SIZE, SAMPLEINST_SIZE, SAMPLE_POOL_MAX, pool_size_for, is_image_size,
    PATTERN_ROWS, PATTERN_BYTES, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    NOTE_NOP, NOTE_KEYOFF, NOTE_CUT, TAUD_C4,
    TOP_NONE, TOP_A, TOP_B, TOP_C, TOP_D, TOP_E, TOP_F, TOP_G, TOP_H, TOP_I,
    TOP_J, TOP_K, TOP_L, TOP_M, TOP_N, TOP_O, TOP_P, TOP_Q, TOP_R, TOP_S, TOP_T, TOP_U, TOP_V, TOP_W, TOP_Y,
    SEL_SET, SEL_UP, SEL_DOWN, SEL_FINE,
    COL_EMPTY, INST_VOLENV8, vcol_set, vol_from64, vol_from_unit, pcol_set, note_pitch,
    put_cell, blank_pattern,
    LFO_SINE, LFO_RAMP_DOWN, LFO_RANDOM, LFO_SQUARE_DOWN, LFO_HALF, lfo_s_arg,
    LFO_RAMP_UP, LFO_SQUARE_UP,
    EFF_A, EFF_B, EFF_C, EFF_D, EFF_E, EFF_F, EFF_G, EFF_H, EFF_I, EFF_J,
    EFF_K, EFF_L, EFF_M, EFF_N, EFF_O, EFF_P, EFF_Q, EFF_R, EFF_S, EFF_T,
    EFF_U, EFF_V, EFF_W, EFF_X, EFF_Y, EFF_Z,
    J_SEMI_TABLE,
    d_arg_to_col, resample_linear, rescale_offset_effects_per_slot, encode_cue, deduplicate_patterns,
    loop_resample_ratio, scale_loop,
    finalize_cue_sheet, set_cue_instruction, CUE_INST_HALT,
    normalise_sample, encode_song_entry, compress_blob,
    build_project_data, detect_subsongs,
    OPL_KIND_2OP, opl_block, build_opl_record, tracker_opl_gain,
    renumber_patterns_lane_major,
)


# ── S3M constants ────────────────────────────────────────────────────────────

S3M_MAGIC        = b"SCRM"
S3M_TYPE_PCM     = 1
S3M_TYPE_ADMEL   = 2     # an AdLib melody instrument (3…7 are the drums ST3 never played)
S3M_NOTE_EMPTY   = 0xFF
S3M_NOTE_OFF     = 0xFE
S3M_ORDER_SKIP   = 0xFE
S3M_ORDER_END    = 0xFF

SIGNATURE        = b"s3m2taud/TSVM "    # 14 bytes

# ── AdLib instruments ───────────────────────────────────────────────────────

#: How far an OPL voice sits under a sample in OpenMPT, as the record's initial
#: attenuation octet (TAUD_FILE_FORMAT §7.10).  Measured with openmpt123
#: (2026-10-14): a full-volume AdLib sine is 5.40 dB under a full-scale square
#: sample there (5.49 in a mono file), both centred, and 2.98 dB under it once
#: both are converted and rendered here — so the OPL voices give up another
#: 2.4 dB.  OpenMPT's own figure is its `m_nVSTiVolume = 36` for an S3M, "as
#: loud as in DOSBox and a real SoundBlaster 16".
OPL_LEVEL_OCTET = 140      # −2.375 dB


#: S3M volume 0…64 on an AdLib channel → the linear gain the chip makes of it.
opl_gain = tracker_opl_gain


def opl_volume(vol: int, total_level: int) -> int:
    """`opl_gain` on the wide cell's linear volume axis, 0…255."""
    return vol_from_unit(opl_gain(vol, total_level))


def opl_carrier_tl(inst) -> int:
    """The total level the volume scales: the carrier's (D03)."""
    return inst.opl[3] & 63


def opl_record(inst) -> bytes:
    """An AdLib instrument as a Taud OPL instrument (TAUD_FILE_FORMAT §7.8)."""
    d = inst.opl
    ops = [(d[0], d[2], d[4], d[6], d[8]), (d[1], d[3], d[5], d[7], d[9])]
    block = opl_block(OPL_KIND_2OP, ops, feedback=(d[10] >> 1) & 7, cnt_a=d[10] & 1)
    rec = bytearray(build_opl_record(
        block, rate=min(inst.c2spd, 0xFFFF), nna=1,
        note_volume=round(255 * opl_gain(inst.volume, opl_carrier_tl(inst)))))
    rec[251] = OPL_LEVEL_OCTET if OPL_LEVEL_OCTET != 159 else 0
    return bytes(rec)


# ST3's single shared memory slot backs these effects.
ST3_SHARED_EFFECTS = frozenset({
    EFF_D, EFF_E, EFF_F, EFF_I, EFF_J, EFF_K, EFF_L, EFF_Q, EFF_R, EFF_S
})


# ── S3M parser ───────────────────────────────────────────────────────────────

class S3MHeader:
    __slots__ = ('title','order_count','inst_count','pat_count',
                 'flags','cwt_v','sample_type','global_vol',
                 'initial_speed','initial_tempo','master_vol',
                 'linear_slides','default_pan_flag',
                 'channel_settings','pan_values','order_list',
                 'inst_ptrs','pat_ptrs')

def parse_s3m(data: bytes) -> S3MHeader:
    if len(data) < 0x60:
        sys.exit("error: file too short to be S3M")
    if data[0x2C:0x30] != S3M_MAGIC:
        sys.exit("error: not an S3M file (bad magic at 0x2C)")

    h = S3MHeader()
    h.title          = data[0x00:0x1C].rstrip(b'\x00').decode('latin-1', errors='replace')
    h.order_count    = struct.unpack_from('<H', data, 0x20)[0]
    h.inst_count     = struct.unpack_from('<H', data, 0x22)[0]
    h.pat_count      = struct.unpack_from('<H', data, 0x24)[0]
    h.flags          = struct.unpack_from('<H', data, 0x26)[0]
    h.cwt_v          = struct.unpack_from('<H', data, 0x28)[0]
    h.sample_type    = data[0x2B]          # 1=signed, 2=unsigned
    h.global_vol     = data[0x30]
    h.initial_speed  = data[0x31]          # ticks per row
    h.initial_tempo  = data[0x32]          # BPM
    h.master_vol     = data[0x33]
    # ST3 has no linear slides. Flag bit 6 ($40) is "ST3.00 volume slides"
    # (fast slides), which ModPlug/OpenMPT set in every S3M they save; it was
    # once read here as linear frequency slides. Schism ignores the flags word
    # (fmt/s3m.c: "don't really care") and never sets SONG_LINEARSLIDES.
    h.linear_slides  = False
    h.default_pan_flag = data[0x35]        # 0xFC → use pan values

    # Channel settings: bytes 0x40..0x5F; bit 7 = disabled
    h.channel_settings = list(data[0x40:0x60])

    # Order list
    off = 0x60
    h.order_list = list(data[off:off + h.order_count])

    # Instrument parapointers (×16 = file offset)
    off2 = off + h.order_count
    h.inst_ptrs = [struct.unpack_from('<H', data, off2 + i*2)[0] * 16
                   for i in range(h.inst_count)]

    # Pattern parapointers
    off3 = off2 + h.inst_count * 2
    h.pat_ptrs  = [struct.unpack_from('<H', data, off3 + i*2)[0] * 16
                   for i in range(h.pat_count)]

    # Default pan values (if present)
    pan_off = off3 + h.pat_count * 2
    h.pan_values = []
    if h.default_pan_flag == 0xFC and pan_off + h.inst_count <= len(data):
        for i in range(h.inst_count):
            h.pan_values.append(data[pan_off + i])
    # per-channel pan is in channel settings nibbles (separate from above)

    return h


class S3MInstrument:
    __slots__ = ('itype','filename','memseg','length','loop_begin','loop_end',
                 'volume','flags','c2spd','name','sample_data','signed','opl')

def parse_instruments(data: bytes, h: S3MHeader) -> list:
    insts = []
    for ptr in h.inst_ptrs:
        if ptr + 0x50 > len(data):
            vprint(f"  warning: instrument pointer {ptr:#x} out of range, skipping")
            insts.append(None)
            continue
        inst = S3MInstrument()
        inst.itype    = data[ptr]
        # 12-byte DOS filename field; null-terminated with possible trailing
        # garbage after the terminator (ST3 doesn't zero the tail). Truncate at
        # the first null. This field carries the per-sample short name (e.g.
        # 'HIT1') as distinct from the 28-byte title at 0x30.
        inst.filename = data[ptr+1:ptr+13].split(b'\x00', 1)[0].decode('latin-1', errors='replace')
        # memseg: 3 bytes at offsets 0x0D,0x0E,0x0F — high byte first (quirk)
        memseg_hi  = data[ptr + 0x0D]
        memseg_lo  = struct.unpack_from('<H', data, ptr + 0x0E)[0]
        inst.memseg   = (memseg_hi << 16) | memseg_lo
        inst.length   = struct.unpack_from('<I', data, ptr + 0x10)[0]
        inst.loop_begin = struct.unpack_from('<I', data, ptr + 0x14)[0]
        inst.loop_end   = struct.unpack_from('<I', data, ptr + 0x18)[0]
        inst.volume   = data[ptr + 0x1C]
        inst.flags    = data[ptr + 0x1F]     # bit0=loop, bit1=stereo, bit2=16bit
        inst.c2spd    = struct.unpack_from('<I', data, ptr + 0x20)[0] or 8363
        inst.name     = data[ptr + 0x30:ptr + 0x4C].rstrip(b'\x00').decode('latin-1', errors='replace')
        inst.signed   = (h.sample_type == 1)
        inst.sample_data = b''
        inst.opl = None

        if inst.itype == S3M_TYPE_ADMEL:
            # The patch lives where a sample's length and loop would (OpenMPT
            # S3MTools.cpp).  ST3 reads only the low 16 bits of an AdLib C2SPD.
            inst.opl = bytes(data[ptr + 0x10:ptr + 0x1C])
            c2 = struct.unpack_from('<I', data, ptr + 0x20)[0]
            if (h.cwt_v & 0xF000) == 0x1000:
                c2 &= 0xFFFF
            inst.c2spd = 8363 if c2 == 0 else max(1024, c2)

        if inst.itype == S3M_TYPE_PCM:
            sample_off = inst.memseg * 16
            sample_len = inst.length
            is_16bit  = bool(inst.flags & 4)
            is_stereo = bool(inst.flags & 2)
            if sample_off + sample_len > len(data):
                vprint(f"  warning: sample '{inst.name}' data out of range, zeroing")
                inst.sample_data = bytes(min(sample_len, 256))
            else:
                raw = data[sample_off:sample_off + sample_len]
                inst.sample_data = normalise_sample(raw, inst.signed, is_16bit, is_stereo, inst.name)
                inst.length      = len(inst.sample_data)
                inst.loop_begin  = min(inst.loop_begin, inst.length)
                inst.loop_end    = min(inst.loop_end,   inst.length)
        insts.append(inst)
    return insts


# ── S3M pattern parser ───────────────────────────────────────────────────────

class S3MRow:
    """One cell in a pattern grid."""
    __slots__ = ('note','inst','vol','effect','effect_arg','vib_wave')
    def __init__(self):
        # The channel's S3x waveform where this row plays a vibrato (H, U,
        # K), else None (mark_vibrato_waves).
        self.vib_wave   = None
        self.note       = S3M_NOTE_EMPTY   # 0xFF=empty, 0xFE=off, else (oct<<4|pitch)
        self.inst       = 0
        self.vol        = -1               # -1 = not set (use instrument default)
        self.effect     = 0               # 1-based letter index (0=none)
        self.effect_arg = 0

def parse_patterns(data: bytes, h: S3MHeader) -> list:
    """Returns list[pat_idx] of list[channel][row] → S3MRow."""
    patterns = []
    for pi, ptr in enumerate(h.pat_ptrs):
        # 32 channels × 64 rows
        grid = [[S3MRow() for _ in range(PATTERN_ROWS)] for _ in range(32)]
        if ptr == 0 or ptr + 2 > len(data):
            patterns.append(grid)
            continue
        pat_len = struct.unpack_from('<H', data, ptr)[0]
        end     = min(ptr + 2 + pat_len, len(data))
        pos     = ptr + 2
        row     = 0
        while row < PATTERN_ROWS and pos < end:
            b = data[pos]; pos += 1
            if b == 0:
                row += 1
                continue
            ch    = b & 0x1F
            has_n = bool(b & 0x20)
            has_v = bool(b & 0x40)
            has_e = bool(b & 0x80)
            cell  = grid[ch][row] if ch < 32 else S3MRow()
            if has_n:
                if pos + 1 >= end: break
                cell.note = data[pos]; pos += 1
                cell.inst = data[pos]; pos += 1
            if has_v:
                if pos >= end: break
                cell.vol = data[pos]; pos += 1
            if has_e:
                if pos + 1 >= end: break
                cell.effect     = data[pos];     pos += 1
                cell.effect_arg = data[pos];     pos += 1
        patterns.append(grid)
    return patterns


# ── Note / effect encoding ───────────────────────────────────────────────────

def encode_note(s3m_note: int) -> int:
    if s3m_note == S3M_NOTE_EMPTY:
        return NOTE_NOP
    if s3m_note == S3M_NOTE_OFF:
        return NOTE_CUT
    octave = (s3m_note >> 4) & 0xF
    pitch  = s3m_note & 0xF
    if pitch > 11:
        return NOTE_NOP
    semitones = (octave - 4) * 12 + pitch
    return note_pitch(TAUD_C4 + semitones * 4096 / 12)


# Scream Tracker 3's vibrato shapes as Taud's LFO_WAVE codes (st3play
# s_vibrato, a port of ST3.21's: vibsin, vibramp, vibsqu, added to the
# PERIOD). Its sine bends DOWN first — Taud's half a cycle on; its ramp falls
# from the crest, as Taud's ramp down (but for a first step on the middle
# line); its square is down for half a cycle and on the note for the other;
# its random is the sine read at a counter that jumps (approximate).
ST3_VIBRATO_WAVES = (LFO_SINE | LFO_HALF, LFO_RAMP_DOWN, LFO_SQUARE_DOWN, LFO_RANDOM)

# Its tremolo reads the same tables but ADDS them to the volume (s_tremolo), so
# nothing is turned over: the sine rises first, the ramp climbs from the trough
# (after its first step on the middle line), the square is up for half a cycle.
ST3_TREMOLO_WAVES = (LFO_SINE, LFO_RAMP_UP, LFO_SQUARE_UP, LFO_RANDOM)


def st3_lfo_s_arg(sub: int, x: int) -> int:
    """The S $3/$4 argument for ST3's S3x/S4x: x & 3 the shape. x & 4 is NOT
    Taud's keep-phase: ST3 restarts the counter at every note regardless
    (digamg.c), and S34…S37 only drop the restart a row with another effect
    marks (docmd1), which Taud has no counterpart for — so both are Taud's
    restarting forms."""
    waves = ST3_VIBRATO_WAVES if sub == 3 else ST3_TREMOLO_WAVES
    return lfo_s_arg(sub, waves[x & 3], False)


def st3_vibrato_s_arg(x: int) -> int:
    """The S $3 argument for ST3's S3x (see st3_lfo_s_arg)."""
    return st3_lfo_s_arg(3, x)


def encode_effect(cmd: int, arg: int, ch: int = 0, row: int = 0,
                  amiga_mode: bool = False) -> tuple:
    """Return (taud_op, taud_arg16, vol_override, pan_override).

    vol/pan_override is None or (selector, value). The caller is responsible
    for resolving ST3 zero-arg recalls before this point — see
    resolve_st3_recalls().

    amiga_mode mirrors the inverse of the S3M ``linear_slides`` flag.  When
    set, E/F coarse pitch-slide arguments are emitted as raw ST3 period units
    (the engine applies them directly in period space); when clear they are
    quantised to 4096-TET units via ``round(× 64/3)``.  Fine/extra-fine
    slides and tone portamento (G) are always linear regardless of mode.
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
        # ST3 stores break-row as BCD: $10 means decimal 10.
        bcd_row = ((arg >> 4) & 0xF) * 10 + (arg & 0xF)
        if bcd_row >= PATTERN_ROWS:
            bcd_row = 0
        return (TOP_C, bcd_row & 0xFF, None, None)

    if cmd == EFF_D:
        # D-style four-form arg passed through verbatim in the high byte.
        return (TOP_D, (arg & 0xFF) << 8, None, None)

    if cmd in (EFF_E, EFF_F):
        # Coarse: 1/16 semitone = 64/3 Taud units in linear mode; raw period
        # units in Amiga mode (engine consumes them in period space).
        # Fine (EFx) moves by the COARSE unit once, extra-fine (EEx) by a
        # quarter of it (Schism player/effects.c runs S3M through the same
        # fx_fine_portamento_* (param × 4) and fx_extra_fine_* (param) as IT):
        # linear x × 64/3 and x × 16/3 Taud units; Amiga x whole periods and
        # x quarters — carry_extra_fine_slides has turned every EEx into an
        # EFn (or nothing) by now, and the round here is only the fallback.
        op = TOP_E if cmd == EFF_E else TOP_F
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        if hi in (0xE, 0xF) and lo > 0:
            if amiga_mode:
                m = lo if hi == 0xF else max(1, round(lo / 4))
                return (op, 0xF000 | m, None, None)
            m = round(lo * (64 if hi == 0xF else 16) / 3)
            return (op, 0xF000 | (m & 0xFFF), None, None)
        if amiga_mode:
            return (op, arg & 0xFFFF, None, None)
        return (op, round(arg * 64 / 3) & 0xFFFF, None, None)

    if cmd == EFF_G:
        return (TOP_G, round(arg * 64 / 3) & 0xFFFF, None, None)

    if cmd == EFF_I:
        # Tremor Ixy → I $0x0y: ST3 plays x+1 ticks on, y+1 off, as Taud
        # reads each byte.
        return (TOP_I, (((arg >> 4) & 0xF) << 8) | (arg & 0xF), None, None)

    if cmd in (EFF_H, EFF_R, EFF_U):
        op = {EFF_H: TOP_H, EFF_R: TOP_R, EFF_U: TOP_U}[cmd]
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        return (op, ((hi * 0x11) << 8) | (lo * 0x11), None, None)

    if cmd == EFF_J:
        hi_semi = (arg >> 4) & 0xF
        lo_semi = arg & 0xF
        return (TOP_J, (J_SEMI_TABLE[hi_semi] << 8) | J_SEMI_TABLE[lo_semi],
                None, None)

    if cmd == EFF_K:
        # K = vibrato continuation + vol slide; emitted verbatim. ST3's shared
        # memory cohort is already resolved upstream by resolve_st3_recalls.
        return (TOP_K, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_L:
        # L = tone-porta continuation + vol slide; emitted verbatim.
        return (TOP_L, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_M:
        # M = set channel volume; literal byte (no recall). ST3/IT's 0…64 is a
        # format-3 lane volume's 0…255.
        return (TOP_M, vol_from64(arg) << 8, None, None)

    if cmd == EFF_N:
        # N = channel volume slide; D-style encoding.
        return (TOP_N, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_O:
        return (TOP_O, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_P:
        # P = channel panning slide; D-style encoding (low nib = right, high nib = left).
        return (TOP_P, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_Q:
        return (TOP_Q, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_S:
        sub = (arg >> 4) & 0xF
        val = arg & 0xF
        if sub in (0x3, 0x4):
            return (TOP_S, st3_lfo_s_arg(sub, val), None, None)
        if sub in (0x1, 0x2, 0xB, 0xC, 0xD, 0xE):
            vprint(f"    dropped S{sub:01X} at ch{ch} row{row}")
            return (TOP_S, (sub << 12) | (val << 8), None, None)
        if sub == 0x5:
            # Panbrello LFO waveform — maps directly to Taud S$5x00.
            return (TOP_S, 0x5000 | (val << 8), None, None)
        if sub == 0x8:
            # S8x: 4-bit → nibble-repeat into 8-bit SEL_SET pan
            pan8 = (val << 4) | val
            return (TOP_S, 0x8000 | pan8, None, None)
        if sub == 0xF:
            funk_table = [0, 5, 6, 7, 8, 0xA, 0xB, 0xD, 0x10, 0x13, 0x16, 0x1A, 0x20, 0x2B, 0x40, 0x80]
            return (TOP_S, 0xF000 | funk_table[x], None, None)
        # S0/S6/S7/S9/SA: filter, NNA, sound-control, stereo — drop silently.
        return (TOP_NONE, 0, None, None)

    if cmd == EFF_T:
        if arg >= 0x20:
            return (TOP_T, ((arg - 0x19) & 0xFF) << 8, None, None)
        # OpenMPT slide forms: $0y down per tick, $1y up per tick.
        return (TOP_T, arg & 0xFF, None, None)

    if cmd == EFF_V:
        return (TOP_V, (min(arg * 4, 0xFF) & 0xFF) << 8, None, None)

    if cmd == EFF_W:
        # W$xy: same nibble-pair layout as D, passed in the high byte.
        return (TOP_W, (arg & 0xFF) << 8, None, None)

    if cmd == EFF_X:
        return (TOP_S, 0x8000 | (arg & 0xFF), None, None)

    if cmd == EFF_Y:
        hi = (arg >> 4) & 0xF
        lo = arg & 0xF
        return (TOP_Y, ((hi * 0x11) << 8) | (lo * 0x11), None, None)

    if cmd == EFF_Z:
        return (TOP_NONE, 0, None, None)

    return (TOP_NONE, 0, None, None)


def resolve_st3_recalls(cue_grids: list, num_channels: int) -> None:
    """In-place: replace ST3 zero-arg recalls with the last non-zero arg.

    ST3 backs D/E/F/I/J/K/L/Q/R/S with a single per-channel memory slot.
    Taud's narrower cohort model can't recover this, so we eagerly resolve
    by walking the song's patterns in play order and rewriting recall args.

    `cue_grids` holds one PRIVATE copy of its pattern per cue
    (_build_song_payload_s3m), so a pattern played in several places resolves
    each of its recalls against the memory of the place it is played in.
    """
    last_arg = [0] * num_channels
    for grid in cue_grids:
        for r in range(PATTERN_ROWS):
            for ch in range(num_channels):
                if ch >= len(grid):
                    continue
                row = grid[ch][r]
                if row.effect in ST3_SHARED_EFFECTS:
                    if row.effect_arg == 0:
                        row.effect_arg = last_arg[ch]
                    else:
                        last_arg[ch] = row.effect_arg


def mark_vibrato_waves(cue_grids: list, num_channels: int) -> None:
    """In-place: give every vibrato row (H, U, K) the channel's S3x waveform as
    it stands there, walking the cues in play order (each its own copy of its
    pattern). build_pattern writes it beside the vibrato as S $3x: ST3's
    DEFAULT shape — its sine, down first — is not Taud's, and a waveform written
    once would be missed by playback started later."""
    wave = [0] * num_channels
    for grid in cue_grids:
        for r in range(PATTERN_ROWS):
            for ch in range(min(num_channels, len(grid))):
                row = grid[ch][r]
                if row.effect == EFF_S and ((row.effect_arg >> 4) & 0xF) == 0x3:
                    wave[ch] = row.effect_arg & 0xF
                elif row.effect in (EFF_H, EFF_U, EFF_K):
                    row.vib_wave = wave[ch]


def carry_extra_fine_slides(cue_grids: list, num_channels: int) -> int:
    """Rewrite every extra-fine slide (EEx/FEx) as a whole-period fine slide
    (EFn/FFn) or nothing, carrying the remainder — it2taud's function of the
    same name, for ST3's cells (no volume-column porta; a note is tied only by
    G or L). An extra-fine unit is a quarter of the period Taud's Amiga-mode
    argument counts, so the quarters are summed per channel in PLAY order and
    a period emitted on the row the sum reaches one; a note that is not tied
    resets the pitch and the sum. Run after resolve_st3_recalls. Returns the
    number of commands dropped."""
    acc = [0] * num_channels      # quarter periods, + = pitch down (E)
    dropped = 0
    for grid in cue_grids:
        for r in range(PATTERN_ROWS):
            for ch in range(min(num_channels, len(grid))):
                row = grid[ch][r]
                if row.note < S3M_NOTE_OFF and row.effect not in (EFF_G, EFF_L):
                    acc[ch] = 0
                if row.effect not in (EFF_E, EFF_F) or (row.effect_arg & 0xF0) != 0xE0:
                    continue
                q = row.effect_arg & 0x0F
                if q == 0:
                    continue
                acc[ch] += q if row.effect == EFF_E else -q
                n = round(acc[ch] / 4)
                acc[ch] -= n * 4
                if n == 0:
                    row.effect, row.effect_arg = 0, 0
                    dropped += 1
                else:
                    row.effect = EFF_E if n > 0 else EFF_F
                    row.effect_arg = 0xF0 | min(abs(n), 0x0F)
    return dropped


def warn_st3_quirks(patterns: list, order_list: list, num_channels: int) -> None:
    """Emit -v warnings for ST3 quirks Taud handles differently."""
    seen_pats = set()
    for order in order_list:
        if order >= S3M_ORDER_END:
            break
        if order >= len(patterns) or order in seen_pats:
            continue
        seen_pats.add(order)
        grid = patterns[order]
        for ch in range(min(num_channels, len(grid))):
            saw_sbx = saw_sex = False
            for r in range(PATTERN_ROWS):
                row = grid[ch][r]
                if row.effect == EFF_S:
                    sub = (row.effect_arg >> 4) & 0xF
                    if sub == 0xB: saw_sbx = True
                    elif sub == 0xE: saw_sex = True
            if saw_sbx and saw_sex:
                vprint(f"  warning: pattern {order} ch{ch} mixes SBx and SEx "
                       f"(Taud fixes the ST3 loop-counter bug; loop count may differ)")
        for r in range(PATTERN_ROWS):
            sex_channels = [ch for ch in range(min(num_channels, len(grid)))
                            if grid[ch][r].effect == EFF_S
                            and ((grid[ch][r].effect_arg >> 4) & 0xF) == 0xE]
            if len(sex_channels) > 1:
                vprint(f"  warning: pattern {order} row {r} SEx on multiple "
                       f"channels {sex_channels} (Taud uses ascending channel order)")


# ── Taud builders ────────────────────────────────────────────────────────────

def build_sample_inst_bin(instruments: list) -> tuple:
    """
    Returns (bin_bytes[786432], offsets_list, slot_ratios).
    Resamples globally if total exceeds SAMPLE_POOL_MAX; slot_ratios maps Taud
    slot → the ratio that slot's sample was resampled by (for TOP_O
    rescaling), and slot 0 — an O before any instrument byte — gets the pass's
    nominal ratio.
    """
    pcm_insts = [(i, inst) for i, inst in enumerate(instruments)
                 if inst is not None and inst.itype == S3M_TYPE_PCM and inst.sample_data]

    total = sum(len(inst.sample_data) for _, inst in pcm_insts)
    ratio = 1.0
    slot_ratios = {}
    if total > SAMPLE_POOL_MAX:
        ratio = SAMPLE_POOL_MAX / total
        vprint(f"  info: sample bin overflow ({total} bytes); resampling all by {ratio:.4f}")
        slot_ratios[0] = ratio
        for i, inst in pcm_insts:
            # Each looped sample gets the ratio that keeps its loop a whole
            # number of frames (taud_common.loop_resample_ratio).
            r = loop_resample_ratio(ratio, [(inst.loop_begin, inst.loop_end)] if (inst.flags & 1) else [])
            inst.sample_data  = resample_linear(inst.sample_data, r)
            inst.length       = len(inst.sample_data)
            inst.loop_begin, inst.loop_end = scale_loop(inst.loop_begin, inst.loop_end, r, inst.length)
            inst.c2spd        = max(1, round(inst.c2spd * r))
            slot_ratios[i + 1] = r

    # The smallest pool (8…256 MiB, item 427) that holds them all.
    pool_size  = pool_size_for(sum(len(inst.sample_data) for _, inst in pcm_insts))
    sample_bin = bytearray(pool_size)
    offsets    = {}
    pos        = 0
    for idx, inst in pcm_insts:
        n = min(len(inst.sample_data), pool_size - pos)
        if n <= 0:
            vprint(f"  warning: sample bin full, dropping '{inst.name}'")
            offsets[idx] = 0
            inst.length  = 0
            continue
        sample_bin[pos:pos+n] = inst.sample_data[:n]
        offsets[idx] = pos
        if n < len(inst.sample_data):
            vprint(f"  warning: '{inst.name}' truncated from {len(inst.sample_data)} to {n}")
            inst.length = n
            inst.loop_end = min(inst.loop_end, n)
        pos += n

    # Build instrument bin (256 × 256 bytes)
    # New layout (terranmon.txt:2001+): LOOP words at 15/17/19, SUSTAIN words at 189/191/193.
    # S3M has no envelope sustain or loop, so SUSTAIN words stay zero.
    INST_STRIDE = 256
    inst_bin = bytearray(INSTBIN_SIZE)
    for i, inst in enumerate(instruments):
        taud_idx = i + 1
        if i >= 256:
            break
        if inst is not None and inst.itype == S3M_TYPE_ADMEL:
            inst_bin[taud_idx * 256:(taud_idx + 1) * 256] = opl_record(inst)
            vprint(f"  instrument[{taud_idx}] '{inst.name}' AdLib, C2SPD {inst.c2spd}")
            continue
        if inst is None or inst.itype != S3M_TYPE_PCM:
            continue
        ptr      = offsets.get(i, 0) & 0xFFFFFFFF
        s_len    = min(inst.length, 65535)
        c2spd    = min(inst.c2spd, 65535)
        ps       = 0
        ls       = min(inst.loop_begin, 65535)
        le       = min(inst.loop_end,   65535)
        loop_mode = 1 if (inst.flags & 1) else 0
        flags_byte = (loop_mode & 0x3) | INST_VOLENV8   # 0b 0V00 00pp: 8-bit envelope

        # Volume envelope first point is full-scale; per-trigger initial level
        # is carried by Default Note Volume (byte 196), so the envelope
        # contributes a unit multiplier.
        env_vol = 0xFF
        # Vol LOOP word: P=1 (envelope present) | b=1 (use envelope) — no actual
        # loop / sustain. P added 2026-05-06 alongside the pan/pf gate spec
        # change (terranmon.txt byte 16/18/20 bit 5); informational for vol but
        # set for consistency. Pan/PF stay zero so the engine sees P=0 there.
        vol_env_loop = 0x2020

        base = taud_idx * INST_STRIDE
        struct.pack_into('<I', inst_bin, base + 0,  ptr)        # u32 sample pointer
        struct.pack_into('<H', inst_bin, base + 4,  s_len)
        struct.pack_into('<H', inst_bin, base + 6,  c2spd)      # rate at TAUD_C4
        struct.pack_into('<H', inst_bin, base + 8,  ps)
        struct.pack_into('<H', inst_bin, base + 10, ls)
        struct.pack_into('<H', inst_bin, base + 12, le)
        inst_bin[base + 14] = flags_byte
        # LOOP words at 15/17/19; SUSTAIN words at 189/191/193 (left zero).
        struct.pack_into('<H', inst_bin, base + 15, vol_env_loop)
        struct.pack_into('<H', inst_bin, base + 17, 0)
        struct.pack_into('<H', inst_bin, base + 19, 0)
        # Volume env point 0: hold at env_vol indefinitely (offset minifloat = 0 → hold).
        inst_bin[base + 21] = env_vol
        inst_bin[base + 22] = 0
        # S3M has no continuous instrumentwise volume scaler — its `inst.volume`
        # (0..64) is purely the per-trigger initial value, equivalent to IT's
        # sample.vol. So byte 171 (IGV) stays at full and byte 196 (DNV)
        # carries the per-instrument default. Pre-2026-05-09 layout folded
        # inst.volume into IGV — see terranmon §2350.
        inst_bin[base + 171] = 0xFF                                                    # IGV: continuous unity
        inst_bin[base + 177] = 0x80 # default pan = centre (unused; pan env "p" flag not set)
        inst_bin[base + 182] = 0xFF # filter cutoff = off
        inst_bin[base + 183] = 0xFF # filter resonance = off
        inst_bin[base + 186] = 1 # NNA: note cut
        inst_bin[base + 196] = dnv_from_volume64(inst.volume)                                # DNV

        vprint(f"  instrument[{base // INST_STRIDE}] '{inst.name}' ptr: '{ptr}', sampling rate: '{inst.c2spd}'")
        if inst.c2spd > 65535:
            vprint(f"  warning: sampling rate of '{inst.name}' exceeds 65535 (got '{inst.c2spd}')")

    return bytes(sample_bin) + bytes(inst_bin), offsets, slot_ratios


def _default_channel_pan(ch_setting: int) -> int:
    """The lane's azimuth (0 left … 255 right) from the S3M channel-setting
    byte: the channel type (0-7 left, 8-15 right) is its stereo side. The
    separation is this converter's own, kept from format 2 (6-bit 16 / 47 / 31)
    as the azimuths the format-2 engine made of those (v << 2 | v >> 4)."""
    ch_type = ch_setting & 0x7F
    if 0 <= ch_type <= 7:
        return 65    # left   (16)
    elif 8 <= ch_type <= 15:
        return 190   # right  (47)
    return 125   # centre (31)


def build_pattern(s3m_grid: list, ch_idx: int, default_pan: int,
                  linear_slides: bool, inst_vols: dict = None,
                  amiga_mode: bool = False, opl_tl: dict = None,
                  entry_inst: int = 0) -> bytes:
    """Build a Taud pattern (wide cells) for one S3M channel.

    Volume column: explicit S3M cell vol -> SEL_SET; M/N/K/L vol slides folded
    by encode_effect -> vol_override; otherwise SEL_FINE/0 (no-op). Per-
    instrument default volume lives in DNV (byte 196) and is consulted by
    the engine when the trigger row has no V column, so the converter
    doesn't need to emit SEL_SET=Sv on plain trigger rows.
    Pan column: row 0 emits SEL_SET = default_pan to position the channel;
    other rows default to SEL_FINE/0 unless an X/P/etc effect overrides.

    On an AdLib instrument (`opl_tl` maps its 1-based index to its carrier's
    total level) a volume SET goes through the chip's own curve and `^^^` is
    a key-off.  `entry_inst` is the instrument the channel holds when the
    pattern begins, from the order list.
    """
    if inst_vols is None:
        inst_vols = {}
    if opl_tl is None:
        opl_tl = {}
    out = blank_pattern()
    rows = s3m_grid[ch_idx] if ch_idx < len(s3m_grid) else [S3MRow()] * PATTERN_ROWS
    last_inst = entry_inst    # 1-based; tracks which instrument is loaded on this channel
    for r, row in enumerate(rows[:PATTERN_ROWS]):
        note = encode_note(row.note)
        inst = row.inst   # S3M 1-based -> Taud 1-based

        if row.inst > 0:
            last_inst = row.inst
        adlib = last_inst in opl_tl
        if adlib and row.note == S3M_NOTE_OFF:
            # OpenMPT: "OPL voices are not cut but enter the release portion
            # of their envelope" — and ST3 can still change their volume.
            note = NOTE_KEYOFF

        op, arg, vol_override, pan_override = encode_effect(
            row.effect, row.effect_arg, ch_idx, r, amiga_mode=amiga_mode)

        # -- Volume column --
        if row.vol >= 0:
            vol = vcol_set(opl_volume(row.vol, opl_tl[last_inst]) if adlib
                           else vol_from64(row.vol))
            if vol_override is not None and vol_override[0] != SEL_SET:
                vprint(f"    ch{ch_idx} row{r}: dropped vol slide "
                       f"(cell already carries explicit volume)")
        elif vol_override is not None:
            vol = vol_override
        else:
            vol = COL_EMPTY   # no-op fine slide

        # ── Pan column ──
        if pan_override is not None:
            pan = pan_override
        elif r == 0:
            # Position channel to its default pan once per pattern (row 0).
            pan = pcol_set(default_pan)
        else:
            pan = COL_EMPTY

        # A vibrato carries its waveform beside it (mark_vibrato_waves).
        op2, arg2 = (TOP_S, st3_vibrato_s_arg(row.vib_wave)) if row.vib_wave is not None else (TOP_NONE, 0)
        put_cell(out, r, note=note, inst=inst, vol=vol, pan=pan, fx=op, arg=arg, fx2=op2, arg2=arg2)
    return bytes(out)


def build_cue_sheet(order_list: list, num_pats_s3m: int, num_channels: int,
                    pat_remap: dict = None) -> bytes:
    """Build the 1024×32-byte cue sheet with 12-bit packed pattern numbers."""
    sheet = bytearray(NUM_CUES * CUE_SIZE)
    # Fill entire sheet with the "all disabled" cue (patterns=0xFFF, instr=0)
    for c in range(NUM_CUES):
        sheet[c*CUE_SIZE : c*CUE_SIZE+CUE_SIZE] = encode_cue([], 0)

    cue_idx = 0
    last_active = -1
    for order in order_list:
        if order == S3M_ORDER_END or cue_idx >= NUM_CUES:
            break
        if order == S3M_ORDER_SKIP:
            continue
        orig = [order * num_channels + v for v in range(num_channels)]
        pats = [pat_remap[p] if pat_remap else p for p in orig]
        sheet[cue_idx*CUE_SIZE : cue_idx*CUE_SIZE+CUE_SIZE] = encode_cue(pats, 0)
        last_active = cue_idx
        cue_idx += 1

    # Halt on the last active cue (instruction byte at offset 30), so the
    # engine stops immediately after that pattern completes with no silent gap.
    if last_active >= 0:
        set_cue_instruction(sheet, last_active, CUE_INST_HALT)
    elif cue_idx < NUM_CUES:
        # Edge case: no active cues at all — halt at cue 0.
        set_cue_instruction(sheet, 0, CUE_INST_HALT)

    return finalize_cue_sheet(sheet)[0]


def relocate_late_note_delays(cue_grids: list,
                              num_channels: int, initial_speed: int) -> None:
    """Move SDx-delayed notes to the next row when x ≥ tick speed.

    ST3 triggers a Note Delay during the current row; if x reaches the tick
    speed, the trigger never lands. When the next row in the same channel is
    empty, relocate the note (with delay = x − speed) so it actually plays.
    """
    for cue, grid in enumerate(cue_grids):
        speed = initial_speed
        for r in range(PATTERN_ROWS):
            for ch in range(min(num_channels, len(grid))):
                row = grid[ch][r]
                if row.effect == EFF_A and row.effect_arg > 0:
                    speed = row.effect_arg
                    break
            if r + 1 >= PATTERN_ROWS or speed <= 0:
                continue
            for ch in range(min(num_channels, len(grid))):
                row = grid[ch][r]
                if row.effect != EFF_S or row.note == S3M_NOTE_EMPTY:
                    continue
                if ((row.effect_arg >> 4) & 0xF) != 0xD:
                    continue
                x = row.effect_arg & 0xF
                if x < speed:
                    continue
                nxt = grid[ch][r + 1]
                if (nxt.note != S3M_NOTE_EMPTY or nxt.inst or nxt.effect
                        or nxt.effect_arg or nxt.vol != -1):
                    continue
                new_delay = x - speed
                nxt.note       = row.note
                nxt.inst       = row.inst
                nxt.vol        = row.vol
                if new_delay > 0:
                    nxt.effect     = EFF_S
                    nxt.effect_arg = 0xD0 | (new_delay & 0xF)
                row.note       = S3M_NOTE_EMPTY
                row.inst       = 0
                row.vol        = -1
                row.effect     = 0
                row.effect_arg = 0
                vprint(f"  fix: cue{cue} ch{ch} row{r}: SD{x:X} ≥ speed{speed}, "
                       f"moved note to row{r+1}"
                       + (f" with SD{new_delay:X}" if new_delay > 0 else ""))


def find_initial_bpm_speed(cue_grids: list,
                           default_speed: int, default_tempo: int) -> tuple:
    """Scan the first cue's pattern for Axx/Txx in row 0 of any channel."""
    speed = default_speed or 6
    tempo = default_tempo or 125
    for grid in cue_grids[:1]:
        for ch_rows in grid:
            row = ch_rows[0]
            if row.effect == EFF_A and row.effect_arg > 0:
                speed = row.effect_arg
            if row.effect == EFF_T and row.effect_arg > 0:
                tempo = row.effect_arg
        break
    return speed, tempo


def _per_pattern_bxx_s3m(patterns: list):
    """Return callable(pat_idx) → (set_of_bxx_target_orders, kills_fallthrough)
    for `detect_subsongs`. `kills_fallthrough` is True iff the pattern carries
    a Bxx on its absolute last row (the unconditional terminating-jump idiom).
    S3M patterns are always 64 rows.
    """
    def fn(pat_idx: int):
        if pat_idx < 0 or pat_idx >= len(patterns):
            return set(), False
        grid = patterns[pat_idx]
        targets = set()
        last_row_has_b = False
        for ch in range(min(32, len(grid))):
            ch_rows = grid[ch]
            for r in range(min(PATTERN_ROWS, len(ch_rows))):
                cell = ch_rows[r]
                if getattr(cell, 'effect', 0) == EFF_B:
                    targets.add(cell.effect_arg)
                    if r == PATTERN_ROWS - 1:
                        last_row_has_b = True
        return targets, last_row_has_b
    return fn


def _build_song_payload_s3m(h: S3MHeader, patterns_template: list,
                            positions: list, sample_ratio: dict,
                            inst_vols: dict, active_channels: list,
                            *, song_label: str = 'song', opl_tl: dict = None) -> tuple:
    """Build pattern bin + cue sheet + song-entry kwargs for one subsong.

    Returns (pat_comp, cue_comp, entry_kwargs). The caller fills in
    `song_offset` from the global layout.

    Every cue gets a PRIVATE copy of its pattern before the stateful walks
    (recall resolution, late-note-delay relocation, Bxx remap), so a pattern
    played in several places resolves ST3's shared-memory recalls against the
    memory of each place rather than of its first visit; deduplicate_patterns
    merges the copies that come out alike, so a song without such a pattern
    converts exactly as it did. The copies also keep `patterns_template`
    intact for the next subsong.
    """
    virtual_orders = [h.order_list[pos] for pos in positions]

    # Cue list (source pattern indices) and pos→cue mapping. Skip orders that
    # already terminate (S3M_ORDER_END) or point past the pattern table.
    cue_list = []
    pos_to_cue = {}
    for pos in positions:
        order = h.order_list[pos]
        if order >= S3M_ORDER_END or order >= len(patterns_template):
            continue
        pos_to_cue[pos] = len(cue_list)
        cue_list.append(order)
    pats = [copy.deepcopy(patterns_template[src]) for src in cue_list]

    vprint(f"  [{song_label}] resolving ST3 shared-memory recalls…")
    resolve_st3_recalls(pats, 32)
    mark_vibrato_waves(pats, 32)
    if not h.linear_slides:
        n_fine = carry_extra_fine_slides(pats, 32)
        if n_fine:
            vprint(f"  [{song_label}] {n_fine} extra-fine slide(s) under a whole "
                   f"period carried to the next")
    # Read-only, and once per SOURCE pattern: the template serves.
    warn_st3_quirks(patterns_template, virtual_orders, 32)

    init_speed, _ = find_initial_bpm_speed(pats, h.initial_speed, h.initial_tempo)
    relocate_late_note_delays(pats, 32, init_speed)

    speed, tempo = find_initial_bpm_speed(pats, h.initial_speed, h.initial_tempo)
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF
    vprint(f"  [{song_label}] initial speed={speed}, tempo(BPM)={tempo}")

    C = len(active_channels)
    P_used = len(pats)

    # Bxx remap: target source-position → cue-index. Cross-subsong jumps
    # clamp to cue 0 (loop the subsong rather than jump out of bounds).
    crossings = 0
    for grid in pats:
        for ch in range(min(32, len(grid))):
            for row in grid[ch]:
                if row.effect == EFF_B:
                    if row.effect_arg in pos_to_cue:
                        row.effect_arg = pos_to_cue[row.effect_arg] & 0xFF
                    else:
                        crossings += 1
                        row.effect_arg = 0
    if crossings:
        vprint(f"  warning: [{song_label}]: {crossings} Bxx target(s) cross "
               f"subsong boundary; clamped to cue 0")

    # The instrument each channel holds as each cue begins — what an AdLib
    # volume or note-off on a row before the pattern's own first instrument
    # byte belongs to.
    entry_inst = {}
    holding = [0] * 32
    for cue, grid in enumerate(pats):
        for ch in range(32):
            entry_inst[(cue, ch)] = holding[ch]
            for row in grid[ch]:
                if row.inst > 0:
                    holding[ch] = row.inst

    # Pattern bin: one pattern per cue and lane, merged by the dedupe below.
    default_pans = [_default_channel_pan(h.channel_settings[ch])
                    for ch in active_channels]
    pat_bin = bytearray()
    for cue, grid in enumerate(pats):
        for vi, ch in enumerate(active_channels):
            pat_bin += build_pattern(grid, ch, default_pans[vi],
                                      h.linear_slides, inst_vols,
                                      amiga_mode=not h.linear_slides,
                                      opl_tl=opl_tl,
                                      entry_inst=entry_inst.get((cue, ch), 0))

    pat_bin = rescale_offset_effects_per_slot(bytes(pat_bin), P_used, C, sample_ratio)
    orig_count = P_used * C
    pat_bin, pat_remap, num_taud_pats = deduplicate_patterns(pat_bin, orig_count)
    vprint(f"  [{song_label}] patterns: {orig_count} → {num_taud_pats} unique "
           f"({orig_count - num_taud_pats} deduplicated)")
    if num_taud_pats > NUM_PATTERNS_MAX:
        sys.exit(f"error: [{song_label}] {num_taud_pats} unique patterns "
                 f"> {NUM_PATTERNS_MAX} Taud pattern limit.")

    # Cue sheet
    sheet = bytearray(NUM_CUES * CUE_SIZE)
    for c in range(NUM_CUES):
        sheet[c*CUE_SIZE:c*CUE_SIZE+CUE_SIZE] = encode_cue([], 0)

    last_active = -1
    for cue_idx in range(P_used):
        if cue_idx >= NUM_CUES: break
        orig_pats = [cue_idx * C + v for v in range(C)]
        sheet[cue_idx*CUE_SIZE:(cue_idx+1)*CUE_SIZE] = encode_cue(
            [pat_remap[p] for p in orig_pats], 0)
        last_active = cue_idx

    if last_active >= 0:
        set_cue_instruction(sheet, last_active, CUE_INST_HALT)
    else:
        set_cue_instruction(sheet, 0, CUE_INST_HALT)

    cue_bytes, num_cues = finalize_cue_sheet(sheet)
    # Number the patterns lane by lane, as Microtone's Renumber does (item 253).
    pat_bin, cue_bytes, num_taud_pats, num_cues, _ = renumber_patterns_lane_major(pat_bin, cue_bytes)
    pat_comp = compress_blob(bytes(pat_bin), f"[{song_label}] pattern bin")
    cue_comp = compress_blob(cue_bytes,      f"[{song_label}] cue sheet")

    flags_byte = (0x00 if h.linear_slides else 0x01)
    entry_kwargs = dict(
        num_voices=C,
        num_patterns=num_taud_pats,
        bpm_stored=bpm_stored,
        tick_rate=speed,
        base_note=0xA000,   # C9
        base_freq=8363.0,
        flags_byte=flags_byte,
        pat_bin_comp_size=len(pat_comp),
        cue_sheet_comp_size=len(cue_comp),
        global_vol=0xFF,
        mixing_vol=180,
        num_cues=num_cues,
    )
    return pat_comp, cue_comp, entry_kwargs


def assemble_taud(h: S3MHeader, instruments: list, patterns: list,
                  with_project_data: bool = True) -> bytes:
    # Determine active channels (bit7 clear = enabled)
    active_channels = [i for i, cs in enumerate(h.channel_settings)
                       if i < 32 and not (cs & 0x80)][:NUM_VOICES]
    C = len(active_channels)
    P = len(patterns)
    vprint(f"  channels: {C}, s3m patterns: {P}")

    # Build sample+instrument bin (shared across subsongs)
    vprint("  building sample/instrument bin…")
    sampleinst_raw, _offsets, sample_ratio = build_sample_inst_bin(instruments)
    assert is_image_size(len(sampleinst_raw))
    compressed = compress_blob(sampleinst_raw, "sample+inst bin")
    comp_size  = len(compressed)

    # 1-based inst index → default volume (0..63) for note-trigger vol injection.
    inst_vols = {
        i + 1: min(inst.volume, 0x3F)
        for i, inst in enumerate(instruments)
        if inst is not None and inst.itype == S3M_TYPE_PCM
    }

    # 1-based AdLib instrument index → its carrier's total level.
    opl_tl = {i + 1: opl_carrier_tl(inst) for i, inst in enumerate(instruments)
              if inst is not None and inst.itype == S3M_TYPE_ADMEL}

    # ── Detect subsongs ──────────────────────────────────────────────────────
    subsongs = detect_subsongs(h.order_list, _per_pattern_bxx_s3m(patterns),
                               terminators=(S3M_ORDER_END,),
                               skip_marker=S3M_ORDER_SKIP)
    if not subsongs:
        vprint("  warning: no traversable orders in source; emitting empty song")
        subsongs = [{'entry': 0, 'positions': []}]
    n_songs = len(subsongs)
    if n_songs == 1:
        vprint(f"  detected 1 song ({len(subsongs[0]['positions'])} orders)")
    else:
        vprint(f"  detected {n_songs} subsongs:")
        for i, ss in enumerate(subsongs):
            vprint(f"    song {i}: entry@{ss['entry']}, {len(ss['positions'])} orders")

    # ── Build per-song payloads ──────────────────────────────────────────────
    song_payloads = []
    for i, ss in enumerate(subsongs):
        label = f"song {i}" if n_songs > 1 else "song"
        song_payloads.append(_build_song_payload_s3m(
            h, patterns, ss['positions'], sample_ratio, inst_vols,
            active_channels, song_label=label, opl_tl=opl_tl))

    # ── Layout offsets and song table ────────────────────────────────────────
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
    # S3M instruments and samples share the same slot space, but carry two
    # distinct name fields: the 28-byte title (inst.name → INam) and the
    # 12-byte DOS filename (inst.filename → SNam). e.g. WHEN.s3m instrument #1
    # is titled "(c) Purple Motion / 1994" with sample name 'HIT1'.
    proj_data = b''
    proj_off  = 0
    if with_project_data:
        # INam is slot-indexed (slot 0 empty); SNam is pool-ordered and 0-based.
        inst_names   = [''] + [(inst.name     if inst is not None else '')
                               for inst in instruments[:255]]
        sample_names =        [(inst.filename if inst is not None else '')
                               for inst in instruments[:255]]
        proj_data = build_project_data(
            project_name=h.title,
            instrument_names=inst_names,
            sample_names=sample_names,
        )
        if proj_data:
            proj_off = cur_off
            vprint(f"  project data: {len(proj_data)} bytes @ offset {proj_off}")

    # ── Header ───────────────────────────────────────────────────────────────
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


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input',  help='Input .s3m file')
    ap.add_argument('output', help='Output .taud file')
    ap.add_argument('-v', '--verbose', action='store_true',
                    help='Print conversion details to stderr')
    ap.add_argument('--no-project-data', action='store_true',
                    help='Omit the optional Project Data section '
                         '(song / instrument / sample names)')
    args = ap.parse_args()

    set_verbose(args.verbose)

    with open(args.input, 'rb') as f:
        data = f.read()

    vprint(f"parsing '{args.input}' ({len(data)} bytes)…")
    h = parse_s3m(data)
    vprint(f"  title: '{h.title}'")
    vprint(f"  orders={h.order_count}, instruments={h.inst_count}, patterns={h.pat_count}")

    instruments = parse_instruments(data, h)
    patterns    = parse_patterns(data, h)
    for grid in patterns:
        resolve_row_jumps(grid, max((len(c) for c in grid), default=0), EFF_B, EFF_C, break_resets=False)

    taud = assemble_taud(h, instruments, patterns,
                         with_project_data=not args.no_project_data)

    with open(args.output, 'wb') as f:
        f.write(taud)

    print(f"wrote {len(taud)} bytes to '{args.output}'")
    if args.verbose:
        print(f"  magic ok: {taud[:8].hex()}", file=sys.stderr)


if __name__ == '__main__':
    main()
