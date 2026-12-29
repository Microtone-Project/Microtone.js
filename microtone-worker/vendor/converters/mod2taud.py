#!/usr/bin/env python3
"""mod2taud.py — Convert ProTracker (.mod) to TSVM Taud (.taud)

Usage:
    python3 mod2taud.py input.mod output.taud [-v]

Limits:
    - Up to 20 MOD channels (excess disabled; hard error if pattern count
      × channel count > 4095).
    - The sample pool grows from 8 MB up to 256 MB; if all samples together
      exceed that, every sample is globally resampled down (with c2spd adjusted)
      so pitch is preserved.

How it converts:
    A module ProTracker itself could have made (plays_as_protracker) is PLAYED,
    row by row in the order ProTracker plays it, one model of its replayer's
    channel a lane (PTChannel), and every Taud cell says what
    the lane needs to be where the channel is: period limits, the sample
    pointer 9xx moves, swaps by a lone sample number, retriggers and glides
    included (TAUD_CONVERSION_NOTES.md §2 has the rules and their reasons).
    A later tracker's module goes through the same model without ProTracker's
    limits and habits, its $00 recalls resolved first.
    Jumps, breaks and pattern loops that Taud would follow otherwise are laid
    out in the order they are played (flow_protracker).
    Periods convert against ProTracker's period 428 (Taud C4), and a sample's
    finetune is in its instrument's rate. The song slides in periods (the
    Amiga flag).
"""

import argparse
import copy
import math
import struct
import sys

from taud_common import (
    copy_cells,
    TUNING_C9, TUNING_PT_PAL,
    resolve_row_jumps,
    dnv_from_volume64,
    set_verbose, vprint, warn, print_warnings,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    SAMPLEBIN_SIZE, INSTBIN_SIZE, SAMPLEINST_SIZE, SAMPLE_POOL_MAX, pool_size_for, is_image_size,
    PATTERN_ROWS, PATTERN_BYTES, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    NOTE_NOP, NOTE_KEYOFF, NOTE_CUT, TAUD_C4,
    TOP_NONE, TOP_A, TOP_B, TOP_C, TOP_D, TOP_G, TOP_H, TOP_I,
    TOP_K, TOP_L, TOP_O, TOP_Q, TOP_R, TOP_S, TOP_T, TOP_U, TOP_V, TOP_Y, TOP_Z, PLUMB_AT_LOOP,
    COL_EMPTY, INST_VOLENV8, vcol_set, vcol_slide, vcol_fine64, vol_from64, pcol_set, note_pitch,
    half_up, TaudLane, looped_rows, settle_glides, amiga_pitch, lfo_speed_byte, period_depth, wave_beside, add_arpeggio,
    flow_protracker, flow_fasttracker, flow_taud, follow_flow, LaneCell, pack_lane,
    cue_instruction_len, cue_instruction_halt_at,
    LFO_SQUARE, LFO_HALF, lfo_s_arg, TremoloRamp,
    d_arg_to_col, pt_slide_nibbles, resample_linear, rescale_offset_effects_per_slot, encode_cue, deduplicate_patterns,
    loop_resample_ratio, scale_loop,
    finalize_cue_sheet, set_cue_instruction, CUE_INST_HALT,
    encode_song_entry, compress_blob,
    build_project_data, detect_subsongs, order_edges,
    renumber_patterns_lane_major,
)


# ── MOD constants ────────────────────────────────────────────────────────────

MOD_NUM_SAMPLES = 31
MOD_PATTERN_ROWS = 64

# PT effect numbers (single hex digit 0..F). Effect $E uses sub-nibbles.
PT_E_BASE = 0xE
PT_F = 0xF

# PT effects that have private memory and therefore recall their last
# non-zero argument when re-issued with $00. Top-level effects:
PT_MEM_TOP = frozenset({0x1, 0x2, 0x3, 0x4, 0x5, 0x6, 0x7, 0xA})
# E sub-effects with memory (key is sub-nibble of the E command):
PT_MEM_E_SUB = frozenset({0x1, 0x2, 0xA, 0xB})

GLOBAL_FLAGS_AMIGA_FREQ = 0b01
GLOBAL_FLAGS_A500_INTP = 0b1000


# ── Taud constants (mod-specific) ────────────────────────────────────────────

SIGNATURE        = b"mod2taud/TSVM "    # 14 bytes

# PT period 428 (PT "C-2") corresponds to OpenMPT/IT C-4 which s3m2taud
# anchors to Taud C4 (0x5000). We use the same anchor so MOD/S3M imports
# share a pitch reference.
PT_REFERENCE_PERIOD = 428.0

# sMet notation index 1 = "ProTracker pitch". PT tunes from a hand-made table
# of integer Amiga periods, not from 12-TET, so its notes sit up to ~6 cents
# off the 12-TET grid -- and the table is not even exactly octave-periodic
# (E-3 is period 170, not 339/2 = 169.5). Stamping the notation lets the
# editor name those notes correctly instead of flagging the song out of tune.
PT_NOTATION = 1


# ── MOD parser ───────────────────────────────────────────────────────────────

class ModSample:
    __slots__ = ('name','length','finetune','volume','loop_begin','loop_end',
                 'sample_data','c2spd','flags','src_len','src_loop')

class ModRow:
    __slots__ = ('period','inst','effect','effect_arg','vol_set')
    def __init__(self):
        self.period     = 0      # 0 = empty / no trigger
        self.inst       = 0      # 0 = no instrument set
        self.effect     = 0      # PT effect digit ($0..$F)
        self.effect_arg = 0
        # PT has no volume column; Cxx folds into vol_set during parsing.
        # -1 = no explicit volume.
        self.vol_set    = -1


def _parse_magic(magic: bytes) -> int:
    """Return number of channels declared by the 4-byte MOD magic."""
    if magic in (b'M.K.', b'M!K!', b'FLT4', b'M&K!', b'N.T.'):
        return 4
    if magic == b'FLT8':
        return 8
    if magic == b'OCTA' or magic == b'CD81':
        return 8
    # xCHN (1..9 channels)
    if len(magic) == 4 and magic[1:] == b'CHN' and 0x31 <= magic[0] <= 0x39:
        return magic[0] - 0x30
    # xxCH (10..32 channels)
    if len(magic) == 4 and magic[2:] == b'CH' and magic[:2].isdigit():
        return int(magic[:2].decode('ascii'))
    # xxCN (e.g., 16CN — rare)
    if len(magic) == 4 and magic[2:] == b'CN' and magic[:2].isdigit():
        return int(magic[:2].decode('ascii'))
    return 0


def parse_mod(data: bytes):
    if len(data) < 0x43C:
        sys.exit("error: file too short to be a ProTracker module")

    title = data[0x00:0x14].rstrip(b'\x00').decode('latin-1', errors='replace')

    # 31 sample headers
    samples = []
    for i in range(MOD_NUM_SAMPLES):
        base = 0x14 + i * 30
        s = ModSample()
        s.name        = data[base:base+22].rstrip(b'\x00').decode('latin-1', errors='replace')
        s.length      = struct.unpack_from('>H', data, base + 22)[0] * 2
        s.finetune    = data[base + 24] & 0x0F     # signed nibble 0..15
        s.volume      = data[base + 25]            # 0..64
        s.loop_begin  = struct.unpack_from('>H', data, base + 26)[0] * 2
        loop_len_w    = struct.unpack_from('>H', data, base + 28)[0]
        loop_len      = loop_len_w * 2
        s.loop_end    = s.loop_begin + loop_len
        # Flag bit 0 = looped (loop_len > 2 by convention; loop_len_w == 1 means no loop)
        s.flags       = 1 if loop_len_w > 1 else 0
        if not s.flags:
            s.loop_begin = 0
            s.loop_end   = 0
        s.sample_data = b''
        s.c2spd       = round(8363.0 * (2.0 ** (_signed4(s.finetune) / 96.0)))
        samples.append(s)

    song_length = data[0x3B6]
    # 0x3B7: the restart byte, FastTracker 2's order to go round to; ProTracker writes 127
    order_table = list(data[0x3B8:0x438])

    magic = data[0x438:0x43C]
    n_channels = _parse_magic(magic)
    if n_channels == 0:
        # Some very old MODs have only 15 samples and no magic. Detect 15-sample MOD.
        # Header is 0x14 (title) + 15*30 (samples) = 0x14 + 0x1C2 = 0x1D6.
        # Order table at 0x1D6, then 0x1D6+0x80 = 0x256, then patterns directly.
        # We don't auto-detect that; require a magic.
        sys.exit(f"error: unrecognised MOD magic {magic!r} at 0x438; "
                 f"expected M.K., M!K!, FLT4, FLT8, xCHN or xxCH")

    # Order list: only the first song_length entries are part of the song.
    # Pattern count = 1 + max(order_table[0..127]) (scan all 128).
    n_patterns = 1 + max(order_table)

    pat_data_off = 0x43C
    cell_size    = 4
    pattern_size = MOD_PATTERN_ROWS * n_channels * cell_size

    # Parse patterns
    patterns = []   # patterns[pat_idx][channel][row] -> ModRow
    for pi in range(n_patterns):
        grid = [[ModRow() for _ in range(MOD_PATTERN_ROWS)] for _ in range(n_channels)]
        base = pat_data_off + pi * pattern_size
        if base + pattern_size > len(data):
            warn('patterns', f"  warning: pattern {pi} truncated; padding with empty rows", f'#{pi}')
            patterns.append(grid)
            continue
        for r in range(MOD_PATTERN_ROWS):
            row_off = base + r * n_channels * cell_size
            for ch in range(n_channels):
                cell_off = row_off + ch * cell_size
                b0 = data[cell_off]
                b1 = data[cell_off + 1]
                b2 = data[cell_off + 2]
                b3 = data[cell_off + 3]
                period = ((b0 & 0x0F) << 8) | b1
                inst   = (b0 & 0xF0) | ((b2 >> 4) & 0x0F)
                effect = b2 & 0x0F
                arg    = b3
                # MT-style PT-strict cell rewrites (LoaderMOD.cpp:354-365):
                # PT does not recall arg for portamento up/down (1xx, 2xx) or
                # volume slide (Axx); the literal arg is read every tick. The
                # vol-slide nibbles in 5xx/6xx likewise take literal args, with
                # the recalled state living in the porta/vibrato side. So a
                # zero-arg cell decays to a no-slide variant: 1/2/A drop to
                # no-op, 5 collapses to bare tone-porta (3), 6 to bare vibrato
                # (4). Without this, resolve_pt_recalls would back-fill these
                # zero args from the cohort memory and produce a continuous
                # slide where PT plays a single-row swell (canonical bug:
                # GSLINGER ord 0x03 ch1 — `5 01` on r30/r38 with `5 00` on the
                # rest, was fading 24→0 in 5 rows instead of stair-stepping
                # 24→14 across 16 rows).
                if arg == 0:
                    if effect in (0x1, 0x2, 0xA):
                        effect = 0x0
                    elif effect == 0x5:
                        effect = 0x3
                    elif effect == 0x6:
                        effect = 0x4
                elif effect == 0xB and n_channels == 4:
                    arg &= 0x7F         # ProTracker's song position is seven bits (1.1B $EB48)
                cell = grid[ch][r]
                cell.period     = period
                cell.inst       = inst
                cell.effect     = effect
                cell.effect_arg = arg
        patterns.append(grid)

    # Sample data follows pattern data
    sample_off = pat_data_off + n_patterns * pattern_size
    for s in samples:
        if s.length == 0:
            continue
        n = min(s.length, max(0, len(data) - sample_off))
        if n <= 0:
            break
        raw = data[sample_off:sample_off + n]
        # PT samples are signed 8-bit; convert to unsigned by XOR 0x80.
        s.sample_data = bytes((b ^ 0x80) for b in raw)
        s.length      = len(s.sample_data)
        if s.flags:
            s.loop_begin = min(s.loop_begin, s.length)
            s.loop_end   = min(s.loop_end,   s.length)
        sample_off += n
    for s in samples:
        # The geometry ProTracker plays, in the module's own bytes: the pool
        # may resample what the engine plays.
        s.src_len, s.src_loop = len(s.sample_data), (s.loop_begin, s.loop_end)

    return {
        'title':      title,
        'samples':    samples,
        'restart':       data[0x3B7],
        'order_list': order_table[:song_length],
        'order_full': order_table,
        'n_channels': n_channels,
        'n_patterns': n_patterns,
        'patterns':   patterns,
        'magic':      magic,
    }


def _signed4(nibble: int) -> int:
    """Convert a 4-bit unsigned nibble to signed -8..+7."""
    return nibble - 16 if nibble >= 8 else nibble


# ── Note encoding (period → Taud) ────────────────────────────────────────────

def period_to_taud_note(period: int) -> float:
    """A period as a pitch, to the sixteenth of a unit a format-3 cell holds —
    exactly the ProTracker notation's fine table (pitchtables.js exactOffsets,
    quantiseNote) for a period on it, and the nearest sixteenth off it."""
    if period <= 0:
        return NOTE_NOP
    return note_pitch(TAUD_C4 + 4096.0 * math.log2(PT_REFERENCE_PERIOD / period))


# ── PT effect → Taud effect ──────────────────────────────────────────────────

def pt_vibrato_s_arg(x: int) -> int:
    """The S $3 argument for ProTracker's vibrato waveform E4x. Its vibrato
    bends the pitch DOWN first (mt_Vibrato2, ProTracker_v1.1b.s:574: the
    offset is added to the PERIOD in the first half-cycle), so every shape is
    Taud's half a cycle on: sine down first, the ramp down from the middle
    line, the square from the trough. $3 is a square too — ProTracker has no
    random. Bit 2 keeps the phase over a new note, as Taud's."""
    shape = LFO_SQUARE if (x & 3) == 3 else x & 3
    return lfo_s_arg(3, shape | LFO_HALF, (x & 4) != 0)


def encode_effect(cmd: int, arg: int) -> tuple:
    """Return (taud_op, taud_arg16, vol_override, pan_override) for the
    commands that stand alone in their cell. What moves the pitch, strikes a
    note or oscillates (0…7, 9, E1x, E2x, E5x, E9x, EDx) depends on what the
    channel is doing: PTChannel writes those.
    """
    if cmd == 0x8:
        # PT 8xx is fine pan (or unused/sync in some trackers): the pan
        # column's azimuth takes the whole byte (0 left, $80 centre, $FF right).
        return (TOP_NONE, 0, None, pcol_set(arg & 0xFF))

    if cmd == 0xB:
        return (TOP_B, arg & 0xFF, None, None)

    if cmd == 0xD:
        return (TOP_C, pt_break_row(arg), None, None)

    if cmd == 0xE:
        sub = (arg >> 4) & 0xF
        x   = arg & 0xF
        if sub == 0x0:
            # The Amiga's "LED" low-pass: E00 on, E01 off, as S $0x.
            return (TOP_S, (x & 1) << 8, None, None)
        if sub == 0x3:
            return (TOP_S, 0x1000 | (x << 8), None, None)
        if sub == 0x4:
            return (TOP_S, pt_vibrato_s_arg(x), None, None)
        if sub == 0x6:
            return (TOP_S, 0xB000 | (x << 8), None, None)
        if sub == 0x7:
            # Tremolo waveform → S $4x. ProTracker's tremolo goes up first, as
            # Taud's; its $3 is a square, as its $2 (mt_Tremolo2).
            return (TOP_S, lfo_s_arg(4, LFO_SQUARE if (x & 3) == 3 else x & 3, (x & 4) != 0), None, None)
        if sub == 0x8:
            # Coarse pan (4-bit): nibble 0..15 across the whole 0..255.
            return (TOP_NONE, 0, None, pcol_set(x * 17))
        if sub == 0xA:
            # Fine vol slide up.
            return (TOP_NONE, 0, vcol_fine64(x & 0xF), None)
        if sub == 0xB:
            # Fine vol slide down.
            return (TOP_NONE, 0, vcol_fine64(-(x & 0xF)), None)
        if sub == 0xC:
            if x == 0:
                # EC0 cuts at tick 0 in ProTracker (the note is silent from the
                # first sample, and the lane stays at volume 0 until a sample
                # number sets it again). S $C0 is ScreamTracker's no-op, so the
                # cut becomes the volume it leaves behind: volume column SET 0.
                return (TOP_NONE, 0, vcol_set(0), None)
            return (TOP_S, 0xC000 | (x << 8), None, None)
        if sub == 0xE:
            return (TOP_S, 0xE000 | (x << 8), None, None)
        if sub == 0xF:
            funk_table = [0, 5, 6, 7, 8, 0xA, 0xB, 0xD, 0x10, 0x13, 0x16, 0x1A, 0x20, 0x2B, 0x40, 0x80]
            return (TOP_S, 0xF000 | funk_table[x], None, None)
        return (TOP_NONE, 0, None, None)

    if cmd == 0xF:
        if arg < 0x20:
            if arg == 0:
                return (TOP_NONE, 0, None, None)
            return (TOP_A, (arg & 0xFF) << 8, None, None)
        return (TOP_T, ((arg - 0x19) & 0xFF) << 8, None, None)

    return (TOP_NONE, 0, None, None)


def pt_break_row(arg: int) -> int:
    """Dxx's row: two decimal digits on disk; past the pattern it is row 0."""
    row = ((arg >> 4) & 0xF) * 10 + (arg & 0xF)
    return row if row < PATTERN_ROWS else 0


def relocate_late_note_delays(patterns: list, order_list: list,
                              n_channels: int, initial_speed: int) -> None:
    """Move EDx-delayed notes to the next row when x ≥ tick speed.

    PT triggers a Note Delay during the current row; if x reaches the tick
    speed, the trigger never lands. When the next row in the same channel is
    empty, relocate the note (with delay = x − speed) so it actually plays.
    """
    visited = set()
    for order in order_list:
        if order >= 0xFF:
            break
        if order >= len(patterns) or order in visited:
            continue
        visited.add(order)
        grid = patterns[order]
        speed = initial_speed
        for r in range(MOD_PATTERN_ROWS):
            for ch in range(min(n_channels, len(grid))):
                row = grid[ch][r]
                if row.effect == 0xF and 0 < row.effect_arg < 0x20:
                    speed = row.effect_arg
                    break
            if r + 1 >= MOD_PATTERN_ROWS or speed <= 0:
                continue
            for ch in range(min(n_channels, len(grid))):
                row = grid[ch][r]
                if row.effect != 0xE or row.period == 0:
                    continue
                if ((row.effect_arg >> 4) & 0xF) != 0xD:
                    continue
                x = row.effect_arg & 0xF
                if x < speed:
                    continue
                nxt = grid[ch][r + 1]
                if (nxt.period or nxt.inst or nxt.effect or nxt.effect_arg
                        or nxt.vol_set != -1):
                    continue
                new_delay = x - speed
                nxt.period     = row.period
                nxt.inst       = row.inst
                nxt.vol_set    = row.vol_set
                if new_delay > 0:
                    nxt.effect     = 0xE
                    nxt.effect_arg = 0xD0 | (new_delay & 0xF)
                row.period     = 0
                row.inst       = 0
                row.effect     = 0
                row.effect_arg = 0
                row.vol_set    = -1
                vprint(f"  fix: pat{order} ch{ch} row{r}: ED{x:X} ≥ speed{speed}, "
                       f"moved note to row{r+1}"
                       + (f" with ED{new_delay:X}" if new_delay > 0 else ""))


def resolve_pt_recalls(patterns: list, order_list: list, n_channels: int) -> None:
    """In-place: replace PT zero-arg recalls with each effect's last non-zero arg.

    PT memory is per-effect-private. Walking patterns in order-list order,
    we track each channel's last non-zero arg per memorising effect and
    rewrite recall args to make them explicit.
    """
    # mem[ch][key] = last_non_zero_arg
    # key is either an int (top-level 0..F) or a tuple ('E', sub) for E-subs.
    mem = [dict() for _ in range(n_channels)]
    for order in order_list:
        if order >= 0xFF:
            break
        if order >= len(patterns):
            continue
        grid = patterns[order]
        for r in range(MOD_PATTERN_ROWS):
            for ch in range(n_channels):
                if ch >= len(grid):
                    continue
                row = grid[ch][r]
                cmd = row.effect
                arg = row.effect_arg
                if cmd in PT_MEM_TOP:
                    if arg == 0:
                        row.effect_arg = mem[ch].get(cmd, 0)
                    else:
                        mem[ch][cmd] = arg
                elif cmd == 0xE:
                    sub = (arg >> 4) & 0xF
                    x   = arg & 0xF
                    if sub in PT_MEM_E_SUB:
                        key = ('E', sub)
                        if x == 0:
                            recalled = mem[ch].get(key, 0)
                            row.effect_arg = (sub << 4) | (recalled & 0xF)
                        else:
                            mem[ch][key] = x


# ── ProTracker's channel, row by row ─────────────────────────────────────────
#
# A module's cells say what ProTracker's replayer should DO; what is heard also
# hangs on what the channel was left doing: the period it stands at, a tone
# portamento's target, the sample the last number chose, the offset 9xx left in
# its start address, and the loop Paula reads next. So the converter plays the
# song through a model of that channel (the comments name ProTracker's routines
# and variables, as ProTracker_v1.1b.s has them) and writes the Taud cell that gives the same
# result, with TaudLane keeping what Taud's own lane then stands at.

PAULA_PAL = 3546895         # Hz: bytes a second = this / period
PERIOD_MIN, PERIOD_MAX = 113, 856
# A C4 (period 428) is read at 8287.1 Hz on a PAL Amiga: the pitch a MOD is
# imported at, OpenMPT's too. A sample's rate is written against 8363, as
# everywhere in Taud, and the song's tuning takes the 16 cents (TUNING_PT_PAL).

# ProTracker's own period table, one row of three octaves for each finetune
# nibble 0…15. It is made by hand: a finetune is not an exact ratio of row 0.
PT_PERIODS = (
    # finetune 0
    (856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
     428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
     214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113),
    # finetune +1
    (850, 802, 757, 715, 674, 637, 601, 567, 535, 505, 477, 450,
     425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 239, 225,
     213, 201, 189, 179, 169, 159, 150, 142, 134, 126, 119, 113),
    # finetune +2
    (844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474, 447,
     422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237, 224,
     211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118, 112),
    # finetune +3
    (838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470, 444,
     419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235, 222,
     209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118, 111),
    # finetune +4
    (832, 785, 741, 699, 660, 623, 588, 555, 524, 495, 467, 441,
     416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233, 220,
     208, 196, 185, 175, 165, 156, 147, 139, 131, 124, 117, 110),
    # finetune +5
    (826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463, 437,
     413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232, 219,
     206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116, 109),
    # finetune +6
    (820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460, 434,
     410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230, 217,
     205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115, 109),
    # finetune +7
    (814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457, 431,
     407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228, 216,
     204, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114, 108),
    # finetune -8
    (907, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480,
     453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240,
     226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120),
    # finetune -7
    (900, 850, 802, 757, 715, 675, 636, 601, 567, 535, 505, 477,
     450, 425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 238,
     225, 212, 200, 189, 179, 169, 159, 150, 142, 134, 126, 119),
    # finetune -6
    (894, 844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474,
     447, 422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237,
     223, 211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118),
    # finetune -5
    (887, 838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470,
     444, 419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235,
     222, 209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118),
    # finetune -4
    (881, 832, 785, 741, 699, 660, 623, 588, 555, 524, 494, 467,
     441, 416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233,
     220, 208, 196, 185, 175, 165, 156, 147, 139, 131, 123, 117),
    # finetune -3
    (875, 826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463,
     437, 413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232,
     219, 206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116),
    # finetune -2
    (868, 820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460,
     434, 410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230,
     217, 205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115),
    # finetune -1
    (862, 814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457,
     431, 407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228,
     216, 203, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114),
)


#: The table as 0xy walks it: 37 words to a finetune, the last of them 0, and past finetune -1's the editor's own data
#: (CursorPosTable, UnshiftedKeymap). Read out of 1.1A, 1.1B and 2.3D by playing them; 1.0C has 233 for 224 at finetune 2.
PT_WALK = tuple(p for row in PT_PERIODS for p in (*row, 0)) + (
    774, 1800, 2314, 3087, 4113, 4627, 5400, 6426, 6940, 7713, 8739, 9253, 24625, 12851, 13365)
PT_STANDSTILL = 65536 / PAULA_PAL       # seconds: how long Paula holds a byte at period 0, whatever is written meanwhile
PT_STOP = -96                           # …as an arpeggio's offset, semitones: as far down as J goes


def plays_as_protracker(mod: dict) -> bool:
    """Is this a module ProTracker itself could have made: four channels, its
    own signatures, every note one of its 36? Only then do its replayer's
    limits and quirks apply; anything else came from a later tracker, which
    kept the format and not the quirks."""
    if mod['n_channels'] != 4 or mod['magic'] not in (b'M.K.', b'M!K!', b'M&K!', b'FLT4', b'N.T.'):
        return False
    known = set(PT_PERIODS[0])
    return all(row.period == 0 or row.period in known
               for grid in mod['patterns'] for col in grid for row in col)


def pt_period(note: int, finetune: int) -> int:
    """mt_SetPeriod: the note's place in the table, read in the finetune's row."""
    for i, p in enumerate(PT_PERIODS[0]):
        if note >= p:
            return PT_PERIODS[finetune][i]
    return PT_PERIODS[finetune][35]


def pt_porta_target(note: int, finetune: int) -> int:
    """setTonePorta: the place is looked up in the finetune's row itself, one
    back for a negative one."""
    row = PT_PERIODS[finetune]
    i = next((k for k, p in enumerate(row) if note >= p), 35)
    return row[i - 1 if finetune & 8 and i > 0 else i]


class StartVariants:
    """Instruments that differ from a module's own only in where they start.
    ProTracker can start a sample part-way in on any tick (a retrigger after
    9xx); Taud's O acts on a row's first tick
    alone, so such a note names a copy of the instrument with that play
    start."""

    def __init__(self, n_samples: int):
        self.next = n_samples + 1
        self.slots = {}          # (instrument, start in source bytes) → slot
        self.source = {}         # slot → the module's instrument

    def state(self) -> tuple:
        return self.next, dict(self.slots), dict(self.source)

    def restore(self, state: tuple) -> None:
        self.next, self.slots, self.source = state[0], dict(state[1]), dict(state[2])

    def slot(self, inst: int, start: int) -> int:
        """The instrument to name, or 0 when the slots have run out."""
        if start <= 0:
            return inst
        key = (inst, start)
        if key not in self.slots:
            if self.next > 255:
                return 0
            self.slots[key] = self.next
            self.source[self.next] = inst
            self.next += 1
        return self.slots[key]


class PTChannel:
    """One channel of the replayer and the Taud lane that stands in for it."""

    def __init__(self, samples: list, variants: StartVariants, strict: bool, waits: bool = True):
        self.samples, self.variants, self.strict = samples, variants, strict
        self.lane = TaudLane()
        self.waits = strict and waits   # the lane's sample numbers wait for the loop's end by
                                # themselves (Z $D111: `place_waits`)…
        self.needed = False     # …and one that names another sample has come
        self.given = 0          # …the last such number, while it waits
        self.quiet = False      # Taud's voice has run out of sample, and wakes with a number
        self.empty = False      # …or was struck on an empty slot: only a note brings it back
        self.tick = 0.02        # a tick of the row, seconds
        self.per = 0            # n_period
        self.out = 0            # …as last written to Paula
        self.ft = 0             # n_finetune
        self.want = 0           # n_wantedperiod, 0 = none
        self.up = False         # n_toneportdirec: it was above the channel when it was named
        self.goal = 0.0         # …as the pitch Taud calls it
        self.bias = 0.0         # how far a note's pitch is from its period's:
                                # the table is rounded, and a slide is not to
                                # make that good
        self.porta = 0          # n_toneportspeed
        self.vib = [0, 0]       # n_vibratocmd: speed, depth
        self.trem = [0, 0]      # n_tremolocmd
        self.wave = 0           # E4x
        self.trem_wave = 0      # E7x
        self.ramp = TremoloRamp()
        self.smp = 0            # n_samplenum + 1
        self.start = self.len = 0   # n_start (from the sample's), n_length, in bytes
        self.off = 0            # n_sampleoffset, in bytes
        self.vol = 0            # n_volume
        self.dma = None         # what Paula reads: [sample, position, end, silent]
        self.loop = (0, 0, 0)   # …and next: (sample, start, length)

    # ── pitch ──
    def _tuned(self, inst: int) -> int:
        inst = self.variants.source.get(inst, inst)
        s = self.samples[inst - 1] if 0 < inst <= len(self.samples) else None
        return s.finetune if s else 0

    def _pitch(self, period: float, inst: int) -> float:
        """The note Taud must sound for Paula to be at `period`: the sample's
        rate carries its finetune already."""
        return note_pitch(amiga_pitch(period) - 4096 / 96 * _signed4(self._tuned(inst)))

    def _note(self, row, inst: int) -> float:
        """A cell's own note. In tune with its sample it is the note as named;
        under another finetune (E5x, or a swapped sample) it is where the
        period puts it."""
        if self.ft == self._tuned(inst) or not self.strict:
            return period_to_taud_note(row.period)
        return self._pitch(self.per, inst)

    def _arpeggio(self, by: int) -> float:
        """mt_Arpeggio: how many semitones above the lane 0xy's digit `by` sounds.
        It looks for the first period of the finetune's row that is no longer than
        the channel's, and takes the one `by` places on: from a channel that has
        slid the notes are the table's all the same, and past its top come a 0,
        at which Paula all but stands still, and the next finetune's low notes."""
        lane, row = self.lane, 37 * self.ft
        if not (self.strict and self.per > 0 and lane.active):
            return by

        def pitch(k: int) -> float:     # …as `_note` names it, in tune with the sample
            if k < 36 and self.ft == self._tuned(lane.inst):
                return period_to_taud_note(PT_PERIODS[0][k])
            return self._pitch(PT_WALK[row + k], lane.inst)

        i = next(k for k in range(37) if self.per >= PT_WALK[row + k])
        if i + by < 36 and abs(pitch(i) - lane.pitch) < 1:
            return by
        return (pitch(i + by) - lane.pitch) * 12 / 4096 if PT_WALK[row + i + by] else PT_STOP

    # ── the sample ──
    def _load(self, inst: int) -> None:
        """mt_PlayVoice: a sample number, with or without a note."""
        self.smp = inst
        s = self.samples[inst - 1] if inst <= len(self.samples) else None
        self.start, self.ft = 0, s.finetune if s else 0
        self.vol = self._loaded(inst)
        self.len = (s.src_loop[1] if s.src_loop[0] else s.src_len) if s else 0

    def _offset(self) -> None:
        """mt_SampleOffset: moves n_start on, or leaves one word."""
        if self.off < self.len:
            self.len -= self.off
            self.start += self.off
        else:
            self.len = 2

    def _set_loop(self) -> None:
        """mt_SetDMA: what Paula reads once the present run is over."""
        s = self.samples[self.smp - 1] if 0 < self.smp <= len(self.samples) else None
        if s is None or s.src_len == 0:
            self.loop = (self.smp, 0, 0)
        else:
            self.loop = (self.smp, s.src_loop[0], s.src_loop[1] - s.src_loop[0])

    def _strike(self) -> None:
        self.dma = [self.smp, self.start, self.start + self.len, self.len == 0]

    def _play(self, seconds: float):
        """Paula for one tick. ('swap' | 'cut', the part of the tick gone by)
        when it goes over to another sample, else None."""
        d = self.dma
        if d is None or d[3] or self.out <= 0:
            return None
        step = seconds * PAULA_PAL / self.out
        d[1] += step
        if d[1] < d[2]:
            return None
        over = d[1] - d[2]
        smp, ls, ll = self.loop
        other, d[0] = smp != d[0], smp
        if ll <= 2:
            d[3] = True
        else:
            d[1], d[2] = ls + over % ll, ls + ll
        return ('cut' if d[3] else 'swap', max(0.0, 1 - over / step)) if other else None

    # ── one row ──
    def row(self, row, speed: int, tick: float, reps: int, after) -> LaneCell:
        """Play `row` (ProTracker's cell, Cxx in vol_set) and return Taud's.
        `tick` is a tick in seconds, `reps` the row delay's repeats, `after`
        the channel's next row in play order (or None)."""
        cell, lane, strict = LaneCell(), self.lane, self.strict
        cmd, arg = row.effect, row.effect_arg
        sub, x = (arg >> 4, arg & 0xF) if cmd == 0xE else (-1, 0)
        noted = row.period > 0
        porta = cmd in (0x3, 0x5)
        delayed = noted and sub == 0xD
        sounding = lane.active
        was_quiet, was_empty = self.quiet and not sounding, self.empty
        self.tick = tick
        old_vol = self.vol

        # ── mt_PlayVoice, tick 0 ──
        if row.inst:
            self._load(row.inst)
        if sub == 0x5:
            self.ft = x
        if noted and porta:
            self.want = pt_porta_target(row.period, self.ft) if strict else row.period
            self.goal = (period_to_taud_note(row.period)
                         if self.ft == self._tuned(lane.inst or self.smp) or not strict
                         else self._pitch(self.want, lane.inst or self.smp))
            self.up = self.want < self.per
            if self.want == self.per:
                self.want = 0
        elif noted:
            self.per = pt_period(row.period, self.ft) if strict else row.period
        # Nothing has sounded here yet: every player starts the note (the
        # first note of a song under a 3xx), whatever ProTracker would do.
        first = noted and porta and not lane.active and (not strict or self.dma is None)
        if first:
            self.per, self.want = pt_period(row.period, self.ft) if strict else row.period, 0
        strike = first or (noted and not porta and not delayed)
        if cmd == 0x9:
            if arg:
                self.off = arg << 8
            if noted or strict:
                self._offset()
        begin, length = self.start, self.len
        if strike:
            self._strike()
            if cmd == 0x9 and strict:
                self._offset()          # mt_SetPeriod runs the command a second time
        if not strict and cmd == 0x9:
            self.start, self.len = 0, 0
        if row.vol_set >= 0:
            self.vol = row.vol_set
        self._set_loop()
        swap = None                     # (tick, 'swap' | 'cut')
        d = self.dma
        if strict and d and d[3] and self.loop[2] > 2 and self.loop[0] == self.smp and not strike:
            # Paula has been reading a silent word round and round: it takes
            # the new loop at once.
            self.dma = [self.smp, self.loop[1], self.loop[1] + self.loop[2], False]
            swap = (0, 'swap')

        # ── the ticks ──
        per0, vol0, slid = self.per, self.vol, False
        hits, arrives, moved, levels = [], 0, 0, []
        want0, way = self.want, []
        self.late = 0
        if cmd == 0x3 and arg:
            self.porta = arg
        for rep in range(reps + 1):
            for t in range(speed):
                now = rep * speed + t
                later = rep or t
                if t:
                    moved += 1
                if cmd == 0xE:
                    if t == 0 and sub in (1, 2):
                        self._bend(-x if sub == 1 else x)
                    elif t == 0 and sub in (0xA, 0xB):
                        self.vol = max(0, min(64, self.vol + (x if sub == 0xA else -x)))
                    elif sub == 0xC and t == x:
                        self.vol = 0
                    elif sub == 0xD and noted and t == x:
                        self._strike()
                        hits.append(now)
                    elif sub == 0x9 and x and t % x == 0 and not (t == 0 and noted) and strict:
                        self._strike()
                        hits.append(now)
                elif later:
                    if cmd == 0x1:
                        self._bend(-arg)
                    elif cmd == 0x2:
                        self._bend(arg)
                    elif porta and self.want:
                        # The way there is the one it was when the note was named: a
                        # channel that has slid past it since is there in one step.
                        self.per += -self.porta if self.up else self.porta
                        if self.per <= self.want if self.up else self.per >= self.want:
                            self.per, self.want = self.want, 0
                            arrives = arrives or moved
                        way.append(self.per)
                    if cmd in (0x5, 0x6, 0xA):
                        self.vol = max(0, min(64, self.vol + ((arg >> 4) or -(arg & 0xF))))
                levels.append(self.vol)
                if not delayed or hits:
                    self.out = self.per
                event = self._play(tick)
                if event and strict and swap is None:
                    swap = (now + event[1], event[0])

        # ── the note ──
        named = lane.inst           # the instrument Taud's lane sounds with
        if strike:
            inst = self.smp
            named = self.given or named
            cell.inst = row.inst or (inst if inst != named else 0)
            cell.note = self._note(row, inst or named)
            lane.strike(cell.note, inst)
            self._struck()
            if first:
                cell.add(TOP_G, self._porta_units())
            bend = _signed4(x) - _signed4(self._tuned(inst))
            if sub == 0x5 and -8 <= bend <= 7:
                # E5x replaces the sample's finetune, S $2x is added to it, and
                # counts from 8 (ScreamTracker's) where E5x counts from 0.
                cell.note = period_to_taud_note(row.period)
                if bend:
                    cell.add(TOP_S, 0x2000 | ((bend + 8) << 8))
            if cell.inst and not row.inst:
                self._hold_volume(cell, vol0, cell.inst)
            if cmd == 0x9 and not strict:
                cell.add(TOP_O, begin or self.off)
            else:
                if length <= 2 and 0 < inst <= len(self.samples) and self.samples[inst - 1].src_len > 2:
                    # Past the end: one word is read, then the loop, if any.
                    begin = self.loop[1] if self.loop[2] > 2 else self.samples[inst - 1].src_len
                if begin:
                    cell.add(TOP_O, min(0xFFFF, begin))
        elif delayed and hits:
            inst = self.smp
            slot = (self.variants.slot(inst, begin) if strict and inst else 0) or inst
            named = self.given or named
            cell.inst = (row.inst and slot) or (slot if slot != named else 0)
            cell.note = self._note(row, inst or named)
            cell.add(TOP_S, 0xD000 | (x << 8))
            lane.strike(cell.note, slot or named)
            self._struck()
            # (ProTracker loads the sample number's volume on the first tick, under
            # the note that still sounds; the delayed cell's waits with its note.)
        elif delayed and not strict:
            cell.inst, cell.note = row.inst, period_to_taud_note(row.period)
            cell.add(TOP_S, 0xD000 | (x << 8))
        elif row.inst and not hits and self.waits and (sounding or was_quiet) and not was_empty:
            # The number as it stands: its volume counts on this row, its sample
            # from the end of the loop on, by the lane's Z $D111.
            cell.inst = self.given = row.inst
            self.needed = self.needed or row.inst != self.variants.source.get(named, named)
            s = self.samples[row.inst - 1] if row.inst <= len(self.samples) else None
            if row.vol_set < 0 and not (s and s.sample_data):
                cell.vol = vcol_set(vol_from64(self._loaded(row.inst)))     # no instrument to say it
        elif row.inst and not hits and (not strict or row.inst == named or not sounding):
            # (A start variant of the same sample keeps sounding: below.)
            cell.inst = lane.inst = row.inst
        elif row.inst and sounding and row.vol_set < 0:
            # Another sample, still to come: its volume counts already.
            told = sub in (0xA, 0xB) or (sub == 0xC and x == 0)
            cell.vol = vcol_set(vol_from64(self.vol if told else vol0))

        if noted and not porta and not delayed:
            self.ramp.restart(not self.wave & 4, not self.trem_wave & 4)

        swapped = taken = False
        if swap and self.waits and not was_empty and not strike and not hits and (sounding or (
                was_quiet and row.inst and abs(self._pitch(per0, lane.inst) + self.bias - lane.pitch) < 2)):
            taken = swap[1] == 'swap'
            lane.active = lane.active or taken
        elif swap:
            swapped = self._swap(cell, swap, speed, levels)
            self.quiet = self.quiet and not swapped
            self.empty = self.empty and not swapped
        elif sub == 0x9:
            if strict:
                self._retrigger(cell, hits, strike, speed)
            elif x:
                cell.add(TOP_Q, x << 8)

        # ── its motion ──
        n = moved
        if strike or (delayed and hits):
            self.bias = lane.pitch - self._pitch(per0, lane.inst)
        elif hits or swapped:
            self.bias = 0.0
        if swapped:
            pass
        elif cmd in (0x1, 0x2):
            if lane.active and self.per != per0:
                if strict and abs(self.per - per0) != arg * n:
                    self._into_limit(cell, per0, arg, n)
                else:
                    cell.add(*lane.slide(self._pitch(self.per, lane.inst) + self.bias, n))
        elif sub in (0x1, 0x2):
            if lane.active and self.per != per0:
                op, step = lane.slide(self._pitch(self.per, lane.inst) + self.bias, reps + 1, 0xFFF)
                cell.add(op, 0xF000 | step)
        elif porta and lane.active and not strike:
            slid = self._glide(cell, cmd, arg, noted, want0, arrives, n, after, reps, way)
        elif cmd == 0x5 and not lane.active and not strike:
            slid = self._slides_as_nibble(arg, reps) and cell.add(TOP_L, pt_slide_nibbles(arg) << 8)
        elif strict and lane.active and not lane.running and not strike and not hits:
            # EDx past the row's end: the note is never struck, but the period
            # it set reaches Paula with the next row that has no note of its
            # own (NoteDelay-NextRow.mod); a G's on that row's second tick.
            # An arpeggio's other notes are right without it. Beside a G they are
            # 75 cents apart, and none is below: it takes 25 cents for one.
            goal, near = self._pitch(self.out, lane.inst) + self.bias, 40
            if cmd == 0 and arg:
                near = 85 if min(self._arpeggio(arg >> 4), self._arpeggio(arg & 0xF)) > -1 else math.inf
            if not delayed and speed > 1 and abs(goal - lane.pitch) > near and len(cell.fx) < 2:
                cell.note, _ = lane.glide(goal, goal, 1, n, False)
                cell.add(TOP_G, 0xFFFF, front=True)
                lane.g = 0xFFFF
        self._effects(cell, row, speed, reps, moved, per0, slid)
        if taken:
            self._taken()
        if self.dma and self.dma[3]:
            self.quiet = self.quiet or lane.active
            lane.active = False
        return cell

    def _struck(self) -> None:
        s = self.samples[self.smp - 1] if 0 < self.smp <= len(self.samples) else None
        self.given, self.quiet, self.empty = 0, False, not (s and s.sample_data)

    def _taken(self) -> None:
        """The waiting sample has come in: at the same rate, so where its finetune
        is another the lane, and what it glides to, stand at another pitch."""
        lane = self.lane
        by = 4096 / 96 * (_signed4(self._tuned(lane.inst)) - _signed4(self._tuned(self.smp)))
        lane.inst, self.given = self.smp, 0
        lane.pitch += by
        self.goal += by
        if lane.target is not None:
            lane.target += by

    def _loaded(self, inst: int) -> int:
        s = self.samples[inst - 1] if 0 < inst <= len(self.samples) else None
        return min(64, s.volume) if s else 0

    def _porta_units(self) -> int:
        """3xx's speed as G's argument where the lane stands: what one period
        is in pitch there."""
        return max(1, min(0xFFFF, half_up(self.porta * 4096 / math.log(2) / max(1, self.per))))

    def _bend(self, by: int) -> None:
        """mt_PortaUp, mt_PortaDown."""
        self.per += by
        if self.strict:
            self.per = (max if by < 0 else min)(self.per, PERIOD_MIN if by < 0 else PERIOD_MAX)
        self.per = max(1, self.per)

    def _into_limit(self, cell, per0: int, arg: int, n: int) -> None:
        """1xx or 2xx from `per0` into 113 or 856, where it stays for the rest of
        the row's `n` slide ticks: G to there, or a slide that ends there, with
        what whole periods a tick leave of it as a fine slide. A struck note
        starts at its pitch, so it has the slide alone: G would strike nothing."""
        lane, by = self.lane, arg if self.per > per0 else -arg
        way = [self._pitch(max(PERIOD_MIN, min(PERIOD_MAX, per0 + by * t)), lane.inst) + self.bias for t in range(n + 1)]
        arrives = lane.stops_at(way) if cell.note == NOTE_NOP and not cell.fx else 0
        if arrives:
            _, speed = lane.glide(way[-1], way[-1], arrives, n, False)
            cell.note, cell.glide = way[-1], lane.glided
            cell.glide.units = arg
            cell.add(TOP_G, speed)
            return
        cell.add(*lane.slide(way[-1], n))
        if len(cell.fx) < 2 and (cell.note != NOTE_NOP or not cell.inst):   # (pack_lane: beside a number alone one of two would strike)
            cell.add(*lane.slide_rest(way[-1]))

    def _hold_volume(self, cell, volume: int, inst: int) -> None:
        """An instrument number the module does not have loads a volume the
        channel does not: write the one it has beside it."""
        s = self.samples[inst - 1] if 0 < inst <= len(self.samples) else None
        if cell.vol == COL_EMPTY and s and min(64, s.volume) != volume:
            cell.vol = vcol_set(vol_from64(volume))

    def _swap(self, cell, swap, speed: int, levels: list) -> bool:
        """Paula goes over to the sample a lone number chose, at the end of the
        run it was reading: a note at the pitch the channel stands at, from
        the new sample's loop — or, where that has none, the end. False where
        the cell has a note already. The whole cell waits for the note
        (S $Dx), so it is struck at the volume the channel has got to by then
        (`levels`, tick by tick) and a slide has the ticks after it."""
        at, kind = swap
        lane, t = self.lane, min(speed - 1, int(at + 0.5))
        if cell.note != NOTE_NOP:
            return False
        if t and len(cell.fx) >= 2:
            t = 0
        if kind == 'cut':
            cell.note = NOTE_CUT
            lane.active, lane.target, lane.running = False, None, False
        else:
            base, start = self.smp, self.loop[1]
            slot = self.variants.slot(base, start) if t else base
            cell.inst = slot or base
            cell.note = self._pitch(self.per, base)
            if not t and start:
                cell.add(TOP_O, start)
            if t and cell.vol != COL_EMPTY:     # the new number's, from before the slide
                cell.vol = COL_EMPTY
            self._hold_volume(cell, levels[t], base)
            lane.strike(cell.note, cell.inst)
        if t:
            cell.add(TOP_S, 0xD000 | (t << 8))
            self.late = t
        return True

    def _retrigger(self, cell, hits: list, strike: bool, speed: int) -> None:
        """E9x (mt_RetrigNote): from n_start, on every tick the parameter divides
        — the row's first among them, unless a note is struck on it. Q counts
        on from row to row instead, so the first strike of a row is written as
        a note, which starts the count again, and Q gives the rest."""
        lane = self.lane
        ticks = sorted({h for h in hits if h < speed})
        if not ticks or not self.per:       # no note yet: nothing to strike again
            return
        base = self.smp
        slot = self.variants.slot(base, self.start) or base
        rest = [t for t in ticks if t]
        if strike:
            # Q starts where the instrument does, not where O put the note.
            if rest and slot != lane.inst:
                cell.fx = [fx for fx in cell.fx if fx[0] != TOP_O]
                cell.inst = lane.inst = slot
                self._hold_volume(cell, self.vol, base)
            slot = lane.inst
        if not strike and (0 in ticks or len(rest) == 1 or slot != lane.inst or not lane.active):
            t = ticks[0]
            cell.note = self._pitch(self.per, base)
            cell.inst = slot if slot != lane.inst else 0
            if cell.inst:
                self._hold_volume(cell, self.vol, base)
            lane.strike(cell.note, slot)
            if t:
                cell.add(TOP_S, 0xD000 | (t << 8))
                rest = []
        if rest:
            every = lane.fit_retrig(rest, speed, 0)     # the row has a note: it loads the countdown
            if every:
                cell.add(TOP_Q, every << 8)

    def _glide(self, cell, cmd: int, arg: int, noted: bool, want0: int, arrives: int,
               n: int, after, reps: int, way: list) -> bool:
        """3xx and 5xx. ProTracker forgets the target once it is reached, and
        keeps one a new note has interrupted. True where the volume slide of
        5xx went along (as L)."""
        lane, was = self.lane, self.lane.g
        if want0 and not self.porta and not arrives:
            # Before any 3xx with a speed it moves nothing, but back to a note the
            # channel is past; and G has no speed 0 (G $0000 is the last one).
            return False
        if want0:
            # Only a channel that plays on without the command has to be
            # stopped: a new note ends the glide by itself.
            goes_on = after is None or after.effect in (0x3, 0x5) or (
                after.period > 0 and not (after.effect == 0xE and after.effect_arg >> 4 == 0xD))
            note, speed = lane.glide(self.goal, self._pitch(self.per, lane.inst) + self.bias, arrives, n, goes_on,
                                     [self._pitch(p, lane.inst) + self.bias for p in way])
            if arrives:
                self.bias = self.goal - self._pitch(self.per, lane.inst)
            if (noted or cell.inst) and speed:      # (beside a number alone G strikes the note again)
                note = note or lane.target or self.goal
        elif lane.target is None and n and (noted or not cell.inst):
            # Nowhere to go: the note, if there is one, is where it stands.
            note, speed = self.goal if noted else 0, self._porta_units()
            lane.rest(note, speed, n)
            if noted:
                lane.pitch = self.goal
        else:
            return False
        if not speed:
            return False
        cell.glide = lane.glided
        cell.glide.units = self.porta
        if note:
            cell.note = note
        if cmd == 0x5 and speed == was and self._slides_as_nibble(arg, reps):
            return cell.add(TOP_L, pt_slide_nibbles(arg) << 8, front=True)
        cell.add(TOP_G, speed, front=True)
        return False

    @staticmethod
    def _slides_as_nibble(arg: int, reps: int) -> bool:
        """5xy's and 6xy's volume slide goes as L's or K's nibble. Not one by
        15, which Taud's take on the row's first tick as well, nor under a row
        delay, whose repeats slide from their first tick in ProTracker."""
        return not reps and pt_slide_nibbles(arg) not in (0xF0, 0x0F)

    def _effects(self, cell, row, speed: int, reps: int, moved: int, period: int,
                 slid: bool) -> None:
        """What is left of the cell: the commands that are neither pitch nor
        strike."""
        cmd, arg = row.effect, row.effect_arg
        lane = self.lane
        ticks = speed * (reps + 1) - self.late
        moved -= self.late          # a cell that waits (_swap) has the ticks after its note
        still = moved + reps        # ProTracker's effects also run on a repeat's first tick
        slide = cmd in (0x5, 0x6, 0xA) and not slid
        if cmd == 0x0 and arg:
            first, second = self._arpeggio(arg >> 4), self._arpeggio(arg & 0xF)
            if first == PT_STOP and math.ceil(self.tick / PT_STANDSTILL) * PT_STANDSTILL > 1.5 * self.tick:
                second = first          # the byte is held for most of the next tick too
            add_arpeggio(cell, first, second)
        elif cmd in (0x4, 0x6):
            if cmd == 0x4:
                self.vib = [arg >> 4 or self.vib[0], arg & 0xF or self.vib[1]]
            sp = lfo_speed_byte(self.vib[0], still, ticks)
            # mt_Vibrato2: 255 × depth ÷ 128 periods to each side.
            dp = period_depth(255 * self.vib[1] / 128, period)
            if (cmd == 0x6 and self._slides_as_nibble(arg, reps)
                    and (lane.hu == (sp, dp) or not (sp and dp))):
                cell.add(TOP_K, pt_slide_nibbles(arg) << 8)
                slide = False
            elif still and (sp or dp):
                cell.add(TOP_H, sp << 8)            # its depth: wave_beside
                lane.hu = (sp or lane.hu[0], dp or lane.hu[1])
            if still:
                wave_beside(cell, lane, pt_vibrato_s_arg(self.wave), dp)
            self.ramp.shake(self.vib[0], still)
        elif cmd == 0x7:
            self.trem = [arg >> 4 or self.trem[0], arg & 0xF or self.trem[1]]
            if still:           # 255 × depth ÷ 64 volume steps to each side
                cell.add(TOP_R, (lfo_speed_byte(self.trem[0], still, ticks) << 8) | self.trem[1] * 16)
                wave = self.ramp.row(self.trem[0], still, ticks)
                if self.trem_wave & 3 == 1:
                    cell.add(TOP_S, lfo_s_arg(4, wave, (self.trem_wave & 4) != 0))
        elif reps and cmd == 0xE and arg >> 4 in (0xA, 0xB) and arg & 0xF:
            # Once on every repeat, where the volume column's fine slide acts once.
            by = arg & 0xF if arg >> 4 == 0xA else -(arg & 0xF)
            if by == -15:
                cell.vol = vcol_fine64(by * (reps + 1))     # D $FF00 is up
            else:
                cell.add(TOP_D, (by << 4 | 0xF if by > 0 else 0xF0 | -by) << 8)
        elif cmd not in (0x1, 0x2, 0x3, 0x5, 0x9, 0xA) and not (cmd == 0xE and arg >> 4 in (0x1, 0x2, 0x9, 0xD)):
            if cmd == 0xE and arg >> 4 == 0x4:
                self.wave = arg & 0xF
            elif cmd == 0xE and arg >> 4 == 0x7:
                self.trem_wave = arg & 0xF
            if cmd == 0xE and arg >> 4 == 0x5:
                return              # the note carries it
            op, a, vol, pan = encode_effect(cmd, arg)
            cell.add(op, a)
            if vol is not None and cell.vol == COL_EMPTY:
                cell.vol = vol
            if pan is not None:
                cell.pan = pan
        if row.vol_set >= 0:
            cell.vol = vcol_set(vol_from64(row.vol_set))
        if slide:
            xy = pt_slide_nibbles(arg)
            by = xy >> 4 or -xy
            if not moved:           # one tick a row: only a delay's repeats slide
                if by and still and cell.vol == COL_EMPTY:
                    cell.vol = vcol_fine64(by * still)
            elif by and cmd == 0xA and self._slides_as_nibble(arg, reps):
                cell.add(TOP_D, xy << 8)
            elif by and cell.vol == COL_EMPTY:
                cell.vol = vcol_slide(by, still, moved)
            elif by:
                cell.add(TOP_D, (min(by, 14) << 4 if by > 0 else min(-by, 14)) << 8)


# ── The song, in the order it is played ──────────────────────────────────────

def _flow_commands(grids: list, n_channels: int):
    """What flow_protracker and flow_taud read of a row: F00 stops the song in
    ProTracker (1.1B $F0EC), and is nothing in Taud's reading."""
    def cmds(cue: int, row: int) -> list:
        out = []
        for ch in range(min(n_channels, len(grids[cue]))):
            c = grids[cue][ch][row]
            if c.effect == 0xB:
                out.append((ch, 'B', c.effect_arg))
            elif c.effect == 0xD:
                out.append((ch, 'C', pt_break_row(c.effect_arg)))
            elif c.effect == 0xE and c.effect_arg >> 4 == 0x6:
                out.append((ch, 'L', c.effect_arg & 0xF))
            elif c.effect == 0xE and c.effect_arg >> 4 == 0xE:
                out.append((ch, 'E', c.effect_arg & 0xF))
            elif c.effect == 0xF and c.effect_arg == 0:
                out.append((ch, 'X', 0))
        return out
    return cmds


def _ft2_reading(held: list, grids: list, cue: int, row: int, n_channels: int) -> list:
    """A row's commands as FastTracker 2 takes them, which writes the MODs of
    more than four channels and plays them by its own rules (six-channel ones,
    run in FT2.EXE): the last speed of the row counts, so F00 stops the song only
    where it is that one."""
    speeds = [c.effect_arg for c in (grids[cue][ch][row] for ch in range(n_channels)) if c.effect == 0xF and c.effect_arg < 0x20]
    return [x for x in held if x[1] != 'X'] + ([(0, 'X', 0)] if speeds and not speeds[-1] else [])


def settle_row_delays(grids: list, n_channels: int, strict: bool = True) -> None:
    """In-place: one EEx a row, the last (mt_PatternDelay: a later channel's
    replaces it, EE0 included), where Taud takes the first; and, ProTracker's
    alone, beside a pattern break the row after its target, the target itself
    being skipped (mt_music steps the row once more when the delay is over)."""
    for grid in grids:
        for r in range(PATTERN_ROWS):
            cells = [col[r] for col in grid[:n_channels]]
            held = [c for c in cells if c.effect == 0xE and c.effect_arg >> 4 == 0xE]
            for c in held[:-1]:
                c.effect = c.effect_arg = 0
            if not strict or not held or held[-1].effect_arg & 0xF == 0 or any(c.effect == 0xB for c in cells):
                continue
            for c in cells:
                if c.effect == 0xD and pt_break_row(c.effect_arg) + 1 < PATTERN_ROWS:
                    row = pt_break_row(c.effect_arg) + 1
                    c.effect_arg = (row // 10 << 4) | row % 10


def _out_of_flow(cell, repeats: int, _recalled=None):
    """A copy of a cell with no jump, break or pattern loop, its row delay
    `repeats` long (lay_out_walk)."""
    cell = copy.copy(cell)
    if cell.effect in (0xB, 0xD) or (cell.effect == 0xE and cell.effect_arg >> 4 == 0x6):
        cell.effect = cell.effect_arg = 0
    elif cell.effect == 0xE and cell.effect_arg >> 4 == 0xE:
        cell.effect_arg = 0xE0 | min(15, repeats)
    return cell


def _tempo_a_tick_late(made: list) -> None:
    """ProTracker's tempo is a CIA timer's, whose new value counts from its next
    interrupt (SetTempo writes the latch of a running timer): the row's first
    tick still has the old one. S $D100 beside a T says so, but holds back all
    of its cell — so in a cell with nothing else in it, the command's own or
    another channel's. With none, the tempo comes on the row."""
    def blank(c, fx):
        return (c.note == NOTE_NOP and not c.inst and c.vol == COL_EMPTY and c.pan == COL_EMPTY
                and all(f in fx for f in c.fx))

    told = [(c, fx) for c in made for fx in c.fx if fx[0] == TOP_T]
    if not told:
        return
    own, fx = told[-1]                      # the last channel's counts
    to = own if blank(own, [fx]) else next((c for c in made if blank(c, [])), None)
    if to is None:
        return
    for c, f in told:
        c.fx.remove(f)
    to.fx = [(TOP_S, 0xD100), fx]


def play_through(grids: list, lengths: list, walk: list, samples: list,
                 variants: StartVariants, strict: bool, n_channels: int,
                 speed: int, tempo: int, crowded: frozenset = frozenset()) -> list:
    """Every cell as Taud's: [cue][channel][row] → LaneCell. The rows are played
    in `walk`'s order, the first time through being the one that is written (but
    for its glides: settle_glides); rows the song never reaches are played
    on their own after it. `crowded`: the channels without a place for Z $D111."""
    cells = [[[None] * PATTERN_ROWS for _ in range(n_channels)] for _ in grids]
    begun = (speed, tempo)
    looped, passes = looped_rows(walk), {}
    needed = {}                 # channel → the step its sample numbers first wait on
    kept = variants.state()

    def play(steps, speed, tempo):
        channels = [PTChannel(samples, variants, strict, ch not in crowded) for ch in range(n_channels)]
        late = []
        for i, (cue, row, reps) in enumerate(steps):
            rows = [grids[cue][ch][row] for ch in range(n_channels)]
            heard = was = tempo
            for c in rows:
                if c.effect == 0xF and c.effect_arg:
                    if c.effect_arg < 0x20:
                        speed = c.effect_arg
                    else:
                        tempo = c.effect_arg
            if speed > 1:
                heard = tempo
            after = steps[i + 1] if i + 1 < len(steps) else None
            fresh = cells[cue][0][row] is None
            made = [channels[ch].row(rows[ch], speed, 2.5 / heard, reps,
                                     grids[after[0]][ch][after[1]] if after else None)
                    for ch in range(n_channels)]
            if steps is walk:
                for ch in range(n_channels):
                    if channels[ch].needed:
                        needed.setdefault(ch, i)
                for ch, c in enumerate(made):
                    passes.setdefault((cue, ch, row), []).append((i, c))
                    if (cue, row) in looped:
                        channels[ch].lane.g = 0
            if not fresh:
                late = []
                continue
            waited, late = late, []
            for ch, c in enumerate(made):
                if speed == 1 and after and strict:
                    late += [fx for fx in c.fx if fx[0] == TOP_T]
                    c.fx = [fx for fx in c.fx if fx[0] != TOP_T]
                cells[cue][ch][row] = c
            for fx in waited[-1:]:
                # A tempo waits for the tick after the one it is read on
                # (ciaSetBPM): at one tick a row, that is the next row's.
                if not any(op == TOP_T for c in made for op, _ in c.fx):
                    next((c for c in made if len(c.fx) < 2), made[0]).add(*fx)
            if strict and speed > 1 and tempo != was:
                _tempo_a_tick_late(made)

    if n_channels:
        play(walk, *begun)
        rest = [(cue, row, 0) for cue in range(len(grids)) for row in range(lengths[cue])
                if cells[cue][0][row] is None]
        while rest:
            n = next((k for k in range(1, len(rest)) if rest[k][0] != rest[k - 1][0]
                      or rest[k][1] != rest[k - 1][1] + 1), len(rest))
            play(rest[:n], *begun)
            rest = rest[n:]
        changed, paused, nearer = settle_glides(cells, walk, passes, looped)
        if changed:
            vprint(f"    {changed} tone portamento(s) in a loop written for all of its passes")
        if paused or nearer:
            vprint(f"    {paused} tone portamento(s) paused short of their note, {nearer} given a nearer one")
        full = place_waits(cells, walk, needed)
        if full:
            variants.restore(kept)
            return play_through(grids, lengths, walk, samples, variants, strict, n_channels, *begun, crowded | full)
        if needed:
            vprint(f"    channel(s) {', '.join(str(ch + 1) for ch in sorted(needed))} change samples at the end of a loop")
    return cells


def place_waits(cells: list, walk: list, needed: dict) -> frozenset:
    """Z $D111 on every channel of `needed` ({channel: step of `walk`}), in the
    first cell it plays that has a slot. The channels without one before a
    sample has to wait."""
    full = set()
    for ch, last in needed.items():
        cell = next((c for c in (cells[cue][ch][row] for cue, row, _ in walk[:last + 1]) if len(c.fx) < 2), None)
        if cell is None:
            full.add(ch)
        else:
            cell.add(TOP_Z, PLUMB_AT_LOOP)
    return frozenset(full)


# ── Sample resampling and Taud sample/instrument bin (port of s3m2taud) ──────

def build_sample_inst_bin(samples: list) -> tuple:
    """Returns (bin_bytes[786432], offsets_dict, slot_ratios). 1-based indexing.

    slot_ratios maps Taud slot → the ratio that slot's sample was resampled by
    (for TOP_O rescaling); slot 0 — an O before any instrument byte — gets the
    pass's nominal ratio."""
    pcm = [(i, s) for i, s in enumerate(samples) if s.sample_data]

    total = sum(len(s.sample_data) for _, s in pcm)
    ratio = 1.0
    slot_ratios = {}
    if total > SAMPLE_POOL_MAX:
        ratio = SAMPLE_POOL_MAX / total
        warn('poolShrunk', f"  info: sample bin overflow ({total} bytes); resampling all by {ratio:.4f}",
             percent=round(100 * ratio))
        slot_ratios[0] = ratio
    for i, s in pcm:
        r = min(ratio, 65535 / len(s.sample_data))
        if r == 1.0:
            continue
        # Each looped sample gets the ratio that keeps its loop a whole
        # number of frames (taud_common.loop_resample_ratio).
        r = loop_resample_ratio(r, [(s.loop_begin, s.loop_end)] if (s.flags & 1) else [])
        if ratio == 1.0:
            vprint(f"  info: '{s.name}' is {len(s.sample_data)} bytes, more than an "
                   f"instrument's 65535; resampling by {r:.4f}")
        s.sample_data = resample_linear(s.sample_data, r)
        s.length      = len(s.sample_data)
        s.loop_begin, s.loop_end = scale_loop(s.loop_begin, s.loop_end, r, s.length)
        s.c2spd       = max(1, round(s.c2spd * r))
        slot_ratios[i + 1] = r

    # The smallest pool (8…256 MiB, item 427) that holds them all.
    pool_size  = pool_size_for(sum(len(s.sample_data) for _, s in pcm))
    sample_bin = bytearray(pool_size)
    offsets    = {}
    pos        = 0
    for idx, s in pcm:
        n = min(len(s.sample_data), pool_size - pos)
        if n <= 0:
            warn('poolFull', f"  warning: sample bin full, dropping '{s.name}'", s.name.strip() or f'#{idx + 1}')
            offsets[idx] = 0
            s.length = 0
            continue
        sample_bin[pos:pos+n] = s.sample_data[:n]
        offsets[idx] = pos
        if n < len(s.sample_data):
            warn('poolFull', f"  warning: '{s.name}' truncated from {len(s.sample_data)} to {n}",
                 s.name.strip() or f'#{idx + 1}')
            s.length   = n
            s.loop_end = min(s.loop_end, n)
        pos += n

    # New 256-byte instrument layout (terranmon.txt:2001+).
    INST_STRIDE = 256
    inst_bin = bytearray(INSTBIN_SIZE)
    for i, s in enumerate(samples):
        taud_idx = i + 1     # 1-based instrument number
        if i >= 256:
            break
        if not s.sample_data:
            continue
        ptr      = offsets.get(i, 0) & 0xFFFFFFFF
        s_len    = min(s.length, 65535)
        c2spd    = min(s.c2spd, 65535)
        ps       = 0
        ls       = min(s.loop_begin, 65535)
        le       = min(s.loop_end,   65535)
        loop_mode = 1 if (s.flags & 1) else 0
        flags_byte = (loop_mode & 0x3) | INST_VOLENV8
        # Envelope first point is full-scale (8-bit, byte 14 bit 6); per-trigger
        # initial level is carried by Default Note Volume (byte 196) so the
        # envelope must contribute a unit multiplier.
        env_vol   = 0xFF
        # MOD has no envelopes; vol LOOP word b=1 just so the engine evaluates
        # the unit envelope, plus P=1 (envelope present) for consistency with
        # the new gate spec (terranmon.txt byte 16/18/20 bit 5). Pan/PF stay
        # fully zero — the engine sees P=0 there and skips them.
        vol_env_loop = 0x2020   # P (bit 13) | b (bit 5)

        base = taud_idx * INST_STRIDE
        struct.pack_into('<I', inst_bin, base + 0,  ptr)
        struct.pack_into('<H', inst_bin, base + 4,  s_len)
        struct.pack_into('<H', inst_bin, base + 6,  c2spd)
        struct.pack_into('<H', inst_bin, base + 8,  ps)
        struct.pack_into('<H', inst_bin, base + 10, ls)
        struct.pack_into('<H', inst_bin, base + 12, le)
        inst_bin[base + 14] = flags_byte
        # LOOP words at 15/17/19; SUSTAIN words at 189/191/193 (left zero).
        struct.pack_into('<H', inst_bin, base + 15, vol_env_loop)
        struct.pack_into('<H', inst_bin, base + 17, 0)
        struct.pack_into('<H', inst_bin, base + 19, 0)
        inst_bin[base + 21] = env_vol
        inst_bin[base + 22] = 0
        # MOD has no continuous instrumentwise volume scaler — its `s.volume`
        # (0..64) is purely the per-trigger initial value. Byte 171 (IGV)
        # stays at full and byte 196 (DNV) carries the per-instrument default.
        # Pre-2026-05-09 layout folded s.volume into IGV — see terranmon §2350.
        inst_bin[base + 171] = 0xFF                                                 # IGV: continuous unity
        inst_bin[base + 177] = 0x80 # default pan = centre (unused; pan env "p" flag not set)
        inst_bin[base + 182] = 0xFF # filter cutoff = off
        inst_bin[base + 183] = 0xFF # filter resonance = off
        inst_bin[base + 186] = 1 # NNA: note cut
        inst_bin[base + 196] = dnv_from_volume64(s.volume)                                # DNV

        vprint(f"  instrument[{taud_idx}] '{s.name}' ptr={ptr} c2spd={s.c2spd} "
               f"vol={s.volume} loop=({ls},{le},{'on' if loop_mode else 'off'})")

    return bytes(sample_bin) + bytes(inst_bin), offsets, slot_ratios


def add_start_variants(sampleinst: bytes, variants: StartVariants, slot_ratios: dict) -> bytes:
    """Write the instruments StartVariants handed out: their originals'
    records with a play start (bytes 8–9)."""
    if not variants.slots:
        return sampleinst
    out = bytearray(sampleinst)
    base = len(out) - INSTBIN_SIZE
    for (inst, start), slot in variants.slots.items():
        rec = out[base + inst * 256 : base + (inst + 1) * 256]
        length = struct.unpack_from('<H', rec, 4)[0]
        struct.pack_into('<H', rec, 8, min(length, round(start * slot_ratios.get(inst, 1.0))))
        out[base + slot * 256 : base + (slot + 1) * 256] = rec
    return bytes(out)


# ── Pattern build ────────────────────────────────────────────────────────────

# PT hard-pans channels in LRRL order: 0=L 1=R 2=R 3=L (and tile for >4). The
# separation is this converter's own choice, kept from format 2 (6-bit 8 / 55),
# as azimuths: the bytes the format-2 engine — and the editor's widening — made
# of those (v << 2 | v >> 4).
def _default_channel_pan(ch_idx: int) -> int:
    side = (ch_idx % 4)
    return 32 if side in (0, 3) else 223


def find_initial_bpm_speed(patterns: list, order_list: list) -> tuple:
    """Scan first pattern in order for Fxx in row 0 of any channel."""
    speed = 6
    tempo = 125
    for order in order_list:
        if order >= 0xFF:
            break
        if order >= len(patterns):
            continue
        grid = patterns[order]
        for ch_rows in grid:
            row = ch_rows[0]
            if row.effect == 0xF and row.effect_arg > 0:
                if row.effect_arg < 0x20:
                    speed = row.effect_arg
                else:
                    tempo = row.effect_arg
        break
    return speed, tempo


def _per_pattern_bxx_mod(patterns: list, n_channels: int):
    """Return callable(pat_idx) → (orders its jumps lead to, whether the song
    never goes on from it to the next), for `detect_subsongs`."""
    def fn(pat_idx: int):
        if not 0 <= pat_idx < len(patterns):
            return set(), False
        return order_edges(patterns[pat_idx][:n_channels], PATTERN_ROWS, 0xB, 0xD)
    return fn


def _build_song_payload_mod(mod: dict, patterns_template: list,
                            positions: list, sample_ratio: dict,
                            variants: StartVariants, strict: bool, n_channels: int,
                            *, song_label: str = 'song') -> tuple:
    """Build pattern bin + cue sheet + song-entry kwargs for one MOD subsong.

    Every cue gets a PRIVATE copy of its pattern, so the stateful walks
    (recall resolution, late-note-delay relocation, Bxx remap) see each
    pattern in the context it is played in: a pattern reused after a
    different 3xx/4xy/7xy/9xx resolves its `00` recalls to what PT would
    recall THERE, not to what its first visit recalled. deduplicate_patterns
    then merges the copies that came out alike, so a pattern with no such
    context costs nothing extra. The copies also keep the template intact
    for the next subsong.
    """
    order_list = mod['order_list']
    n_patterns = mod['n_patterns']

    # Cue list and pos→cue mapping, skipping orders that aren't valid pattern refs.
    cue_list = []
    pos_to_cue = {}
    for pos in positions:
        order = order_list[pos]
        if order >= n_patterns:
            continue
        pos_to_cue[pos] = len(cue_list)
        cue_list.append(order)
    patterns = [copy_cells(patterns_template[src]) for src in cue_list]
    cue_orders = list(range(len(patterns)))

    # Bxx remap, cue by cue. Past the end ProTracker goes on in the first order,
    # FastTracker 2 in the one the header restarts at.
    home = 0 if strict else pos_to_cue.get(mod['restart'], 0)
    crossings = 0
    for grid in patterns:
        for ch in range(min(n_channels, len(grid))):
            for row in grid[ch]:
                if row.effect == 0xB:
                    if row.effect_arg in pos_to_cue:
                        row.effect_arg = pos_to_cue[row.effect_arg] & 0xFF
                    else:
                        crossings += 1
                        row.effect_arg = home
    if crossings:
        warn('jumps', f"  warning: [{song_label}]: {crossings} Bxx target(s) past the end or "
             f"across a subsong's; aimed at cue {home}", count=crossings)

    # ── The walk ──
    speed, tempo = find_initial_bpm_speed(patterns, cue_orders)
    if strict:
        tempo = 125         # its first tick, whatever row 0 says (_tempo_a_tick_late)
    lengths, jump = [PATTERN_ROWS] * len(patterns), None
    if patterns:
        cmds = _flow_commands(copy_cells(patterns), n_channels)
        theirs = flow_protracker(cmds, len(patterns)) if strict else flow_fasttracker(
            lambda cue, row: _ft2_reading(cmds(cue, row), patterns, cue, row, n_channels), list(range(len(patterns))),
            dict.fromkeys(range(len(patterns)), PATTERN_ROWS), home)
        settle_row_delays(patterns, n_channels, strict)
        if not strict:
            # A later tracker's module: its recalls remember, and a note delayed
            # past its row moves to the next.
            resolve_pt_recalls(patterns, cue_orders, n_channels)
            relocate_late_note_delays(patterns, cue_orders, n_channels, speed)
        laid, jump = follow_flow(theirs, _flow_commands(patterns, n_channels), {i: (g, PATTERN_ROWS) for i, g in enumerate(patterns)},
                                 n_channels, ModRow, _out_of_flow, song_label)
        if laid:
            patterns, lengths = [g for g, _ in laid], [n for _, n in laid]
    walk = flow_taud(_flow_commands(patterns, n_channels), len(patterns), lengths)[0] if patterns else []
    cue_orders = list(range(len(patterns)))
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF
    vprint(f"  [{song_label}] initial speed={speed}, tempo(BPM)={tempo}")

    cells = play_through(patterns, lengths, walk, mod['samples'], variants, strict,
                         n_channels, speed, tempo)
    if jump:                    # beside the C, or on a lane with room
        cue, row, to = jump
        there = sorted((cells[cue][ch][row] for ch in range(n_channels)), key=lambda c: all(op != TOP_C for op, _ in c.fx))
        if not any(c.add(TOP_B, to) for c in there):
            there[-1].fx[1] = (TOP_B, to)

    P_used = len(patterns)
    pat_bin = bytearray()
    for lanes in cells:
        for ch in range(n_channels):
            pat_bin += pack_lane(lanes[ch], _default_channel_pan(ch))
    sample_ratio = {**sample_ratio, **{slot: sample_ratio[inst] for (inst, _), slot
                                       in variants.slots.items() if inst in sample_ratio}}
    pat_bin = rescale_offset_effects_per_slot(bytes(pat_bin), P_used, n_channels, sample_ratio)

    orig_count = P_used * n_channels
    pat_bin, pat_remap, num_taud_pats = deduplicate_patterns(pat_bin, orig_count)
    vprint(f"  [{song_label}] patterns: {orig_count} → {num_taud_pats} unique "
           f"({orig_count - num_taud_pats} deduplicated)")
    if num_taud_pats > NUM_PATTERNS_MAX:
        sys.exit(f"error: [{song_label}] {num_taud_pats} unique patterns "
                 f"> {NUM_PATTERNS_MAX} Taud pattern limit.")

    sheet = bytearray(NUM_CUES * CUE_SIZE)
    for c in range(NUM_CUES):
        sheet[c*CUE_SIZE:c*CUE_SIZE+CUE_SIZE] = encode_cue([], 0)

    last_active = -1
    for cue_idx in cue_orders:
        if cue_idx >= NUM_CUES: break
        orig_pats = [cue_idx * n_channels + v for v in range(n_channels)]
        sheet[cue_idx*CUE_SIZE:(cue_idx+1)*CUE_SIZE] = encode_cue(
            [pat_remap[p] for p in orig_pats],
            cue_instruction_len(lengths[cue_idx]) if lengths[cue_idx] < PATTERN_ROWS else 0)
        last_active = cue_idx

    if last_active >= 0:
        set_cue_instruction(sheet, last_active, cue_instruction_halt_at(lengths[last_active]))
    else:
        set_cue_instruction(sheet, 0, CUE_INST_HALT)

    cue_bytes, num_cues = finalize_cue_sheet(sheet)
    # Number the patterns lane by lane, as Microtone's Renumber does (item 253).
    pat_bin, cue_bytes, num_taud_pats, num_cues, _ = renumber_patterns_lane_major(pat_bin, cue_bytes)
    pat_comp = compress_blob(bytes(pat_bin), f"[{song_label}] pattern bin")
    cue_comp = compress_blob(cue_bytes,      f"[{song_label}] cue sheet")

    flags_byte = GLOBAL_FLAGS_AMIGA_FREQ | GLOBAL_FLAGS_A500_INTP
    entry_kwargs = dict(
        num_voices=n_channels,
        num_patterns=num_taud_pats,
        bpm_stored=bpm_stored,
        tick_rate=speed,
        base_note=TUNING_C9,
        base_freq=TUNING_PT_PAL,
        flags_byte=flags_byte,
        pat_bin_comp_size=len(pat_comp),
        cue_sheet_comp_size=len(cue_comp),
        global_vol=0xFF,
        mixing_vol=180,
        num_cues=num_cues,
    )
    return pat_comp, cue_comp, entry_kwargs


def assemble_taud(mod: dict, with_project_data: bool = True) -> bytes:
    samples    = mod['samples']
    patterns   = mod['patterns']
    order_list = mod['order_list']
    n_channels = mod['n_channels']
    n_patterns = mod['n_patterns']

    if n_channels > NUM_VOICES:
        warn('lanes', f"  warning: MOD has {n_channels} channels; truncating to {NUM_VOICES}",
             **{'from': n_channels, 'to': NUM_VOICES})
        n_channels = NUM_VOICES
    vprint(f"  channels: {n_channels}, mod patterns: {n_patterns}")

    # Fold Cxx into row.vol_set so the volume column carries explicit set-volume.
    # This is non-stateful (doesn't depend on order list) so it runs once on the
    # shared template; per-song deepcopies inherit the folded form.
    for grid in patterns:
        for ch in range(min(n_channels, len(grid))):
            for row in grid[ch]:
                if row.effect == 0xC:
                    row.vol_set = min(row.effect_arg, 64)
                    row.effect = 0
                    row.effect_arg = 0

    vprint("  building sample/instrument bin…")
    sampleinst_raw, _offsets, sample_ratio = build_sample_inst_bin(samples)
    assert is_image_size(len(sampleinst_raw))
    strict = plays_as_protracker(mod)
    if not strict:
        vprint("  not a module of ProTracker's own: played without its limits and quirks")
    variants = StartVariants(len(samples))

    # ── Detect subsongs ──────────────────────────────────────────────────────
    # MOD shares IT/S3M's 0xFF-end / 0xFE-skip convention; orders ≥ n_patterns
    # are also unplayable and treated as skips by the player (build_cue_sheet).
    skip_set = set([0xFE]) | set(range(n_patterns, 256))
    subsongs = detect_subsongs(order_list,
                               _per_pattern_bxx_mod(patterns, n_channels),
                               terminators=(0xFF,),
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
    song_payloads = []
    for i, ss in enumerate(subsongs):
        label = f"song {i}" if n_songs > 1 else "song"
        song_payloads.append(_build_song_payload_mod(
            mod, patterns, ss['positions'], sample_ratio, variants, strict,
            n_channels, song_label=label))

    compressed = compress_blob(add_start_variants(sampleinst_raw, variants, sample_ratio), "sample+inst bin")
    comp_size  = len(compressed)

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

    # Project Data (optional). MOD samples *are* its instruments — the same
    # names populate INam and SNam, but with different indexing: INam is
    # slot-indexed (slot 0 empty, sample #1 → slot $01), while SNam is
    # pool-ordered and 0-based (pool sample i → SNam[i]).
    proj_data = b''
    proj_off  = 0
    if with_project_data:
        inst_names = [''] + [s.name for s in samples[:255]]
        for (inst, start), slot in sorted(variants.slots.items(), key=lambda kv: kv[1]):
            inst_names += [''] * (slot + 1 - len(inst_names))
            inst_names[slot] = f"{samples[inst - 1].name} (from {start})".strip()
        smp_names  = [s.name for s in samples[:255]]
        proj_data = build_project_data(
            project_name=mod['title'],
            instrument_names=inst_names,
            sample_names=smp_names,
            song_metadata=[{'index': i, 'notation': PT_NOTATION}
                           for i in range(n_songs)],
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


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input',  help='Input .mod file')
    ap.add_argument('output', help='Output .taud file')
    ap.add_argument('-v', '--verbose', action='store_true',
                    help='Print conversion details to stderr')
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
    mod = parse_mod(data)
    for grid in mod['patterns']:
        resolve_row_jumps(grid, MOD_PATTERN_ROWS, 0xB, 0xD, break_resets=True)
    vprint(f"  title: '{mod['title']}'")
    vprint(f"  magic: {mod['magic']!r} ({mod['n_channels']} channels)")
    vprint(f"  orders={len(mod['order_list'])}, patterns={mod['n_patterns']}, "
           f"samples={sum(1 for s in mod['samples'] if s.sample_data)}")

    taud = assemble_taud(mod, with_project_data=not args.no_project_data)

    with open(args.output, 'wb') as f:
        f.write(taud)

    print(f"wrote {len(taud)} bytes to '{args.output}'")
    if args.verbose:
        print(f"  magic ok: {taud[:8].hex()}", file=sys.stderr)
    if args.warnings:
        print_warnings()


if __name__ == '__main__':
    main()
