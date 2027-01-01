"""taud_common.py — Shared constants and helpers for *2taud converters.

Imported by s3m2taud.py, it2taud.py, and mod2taud.py. Holds the Taud
container constants, the effect-letter index table, and the small set
of helpers (sample resampler, vol/pan column packer, cue encoder,
pattern deduper, sample normaliser) that all three converters used to
duplicate verbatim.
"""

import bisect
import functools
import gzip as _gzip
import json
import math
import struct
import sys

try:
    import zstandard as _zstd
    _ZSTD_CCTX = _zstd.ZstdCompressor(level=22)
except ImportError:
    _ZSTD_CCTX = None


# ── Verbose logging (shared across converters via set_verbose) ───────────────

VERBOSE = False

def set_verbose(b: bool) -> None:
    """The first thing every compiler's main does: a run begins, with nothing
    lost yet (the browser's Python keeps this module from one to the next)."""
    global VERBOSE
    VERBOSE = bool(b)
    WARNINGS.clear()

def vprint(*a, **kw) -> None:
    if VERBOSE:
        print(*a, **kw, file=sys.stderr)

WARNINGS = {}                # kind → {kind, count, of: {what: how often}, …facts}

def warn(kind: str, line: str, of=None, count: int = 1, **facts) -> None:
    """Something of the song is lost: `line` goes to the log as vprint's do, and
    the tally keeps it for print_warnings. `kind` and `of` (a sample's name, a
    command, or a slot's key) are what the app has words for: a new one goes
    into src/ui/popups/convwarnings.js too, and `facts` are the numbers those
    words ask for.

    Only for what one could miss. A command the tracker itself ignores, or one
    written as something else, is a vprint."""
    vprint(line)
    entry = WARNINGS.setdefault(kind, {'kind': kind, 'count': 0, 'of': {}})
    entry['count'] += count
    if of is not None:
        entry['of'][of] = entry['of'].get(of, 0) + count
    entry.update(facts)

def print_warnings() -> None:
    """The tally as one line, `warnings [{…}, …]`, `of` as [what, how often]
    pairs: a compiler's last with --warnings, for the app (warningsOf in
    src/convert/convert-core.js)."""
    print('warnings ' + json.dumps([{**w, 'of': list(w['of'].items())} for w in WARNINGS.values()]))


# ── Compression (gzip vs zstd; whichever is smaller) ─────────────────────────
#
# The Taud loader sniffs the 4-byte magic of every compressed slot and routes
# to GZIPInputStream or ZstdInputStream accordingly (CompressorDelegate.kt:148-149),
# so each blob can independently pick whichever codec compresses it smaller.

def best_compress(payload: bytes) -> tuple:
    """Return (compressed_bytes, method) for the smaller of gzip/zstd output.

    Method is "gzip" or "zstd". Falls back to gzip when the `zstandard`
    package is not installed.
    """
    gz = _gzip.compress(payload, compresslevel=9, mtime=0)
    if _ZSTD_CCTX is None:
        return gz, "gzip"
    zs = _ZSTD_CCTX.compress(payload)
    if len(zs) < len(gz):
        return zs, "zstd"
    return gz, "gzip"


def compress_blob(payload: bytes, label: str) -> bytes:
    """Compress `payload` with whichever of gzip/zstd is smaller; vprint stats; return bytes.

    `label` is the human-readable name in the verbose log line, e.g. "sample+inst bin".
    """
    out, method = best_compress(payload)
    vprint(f"  {label}: {len(payload)} → {len(out)} bytes ({method})")
    return out


# ── Taud container constants ─────────────────────────────────────────────────

TAUD_MAGIC       = bytes([0x1F,0x54,0x53,0x56,0x4D,0x61,0x75,0x64])
# Format version carried in the low six bits of the version byte (top two = kind).
#   1 → legacy cue sheet (20 voices, 12-bit pattern numbers, 32-byte cues).
#   2 → extended cue sheet (2026-07-01): 32 voices, 15-bit pattern numbers, 64-byte
#       cues with sign-bit instructions; song-table reserved[0:2] carries the cue
#       count. See terranmon.txt §"Cue sheet". Loaders branch on this to pick the
#       cue-image layout; a v1 file must be re-converted for full 32-channel range.
TAUD_VERSION     = 3        # format 3, the wide cell (TAUD_FILE_FORMAT.md §5.1): every
                            # converter writes it — 16-byte cells, 0…255 volumes, 65536-TET
                            # pitches, a whole spherical position, a second effect
TAUD_HEADER_SIZE = 32       # magic(8)+ver(1)+numSongs(1)+compSize(4)+projOff(4)+sig(14)
TAUD_SONG_ENTRY  = 32       # full spec entry (see encode_song_entry)

# Container kind = top two bits of the version byte (terranmon.txt §.tsii / §.tpif,
# 3342-3401). The low six bits always carry TAUD_VERSION, so the full version byte
# is `kind | TAUD_VERSION`.
#   00 → full song file (.taud): sample+inst image + song table + patterns
#   10 → sample+instrument image (.tsii): numSongs = 0, no song table/patterns;
#        project data carries only I*/S* blocks (INam, SNam, Ixmp)
#   11 → pattern image (.tpif): sample+inst compSize = 0 (section absent), song
#        table + patterns present; project data carries only p*/s* blocks (pNam, sMet)
TAUD_KIND_FULL       = 0x00
TAUD_KIND_SAMPLEINST = 0x80
TAUD_KIND_PATTERN    = 0xC0
INST_RECORD_SIZE = 256      # widened 2026-05-06 (was 192). 256 inst × 256 = 64K.
# Sample+instrument image (terranmon.txt:1985-1997, 2533-2564 — updated 2026-05-08).
# Sample pool is now 8 MB, banked through MMIO 46 in 16 × 512 K windows.
# Converters write the pool bank-major (bank 0's 512 K first, then bank 1's, ...);
# the runtime decompresses the whole blob straight into native peripheral storage,
# so converters just lay out an 8 MB linear array as if banking didn't exist.
SAMPLE_BANK_SIZE = 524288               # 512 K per bank
SAMPLE_BANK_COUNT = 16                  # 16 banks × 512 K = 8 MB
SAMPLEBIN_SIZE   = SAMPLE_BANK_SIZE * SAMPLE_BANK_COUNT   # 8 MB
# 1024 instrument records: 0..255 = directly-addressable bin $00..$FF, 256..1023 =
# auxiliary bin $100..$3FF (Metainstrument-layer-only; terranmon.txt:2036-2044, 2026-07-01).
# The aux bin is exposed in-hardware through a banked 64K window (MMIO 48 = bank 0..2), but
# the file image is a flat 1024-record array uploaded straight into instruments[].
INSTBIN_SIZE     = INST_RECORD_SIZE * 1024   # 262144 = 256K
SAMPLEINST_SIZE  = SAMPLEBIN_SIZE + INSTBIN_SIZE          # 8650752 = 8448 kB
# The pool is 8, 16, 32, 64, 128 or 256 MiB (item 427; TAUD_FILE_FORMAT.md §3), the
# instrument bin right after it. SAMPLEBIN_SIZE / SAMPLEINST_SIZE above are the
# SMALLEST pool and its image — every file before item 427 has them; a converter
# lays its samples into the smallest pool that holds them (pool_size_for) and fits
# them into SAMPLE_POOL_MAX before it resamples anything for room.
SAMPLE_POOL_MAX  = 256 * 1024 * 1024
SAMPLE_POOL_SIZES = tuple(m * 1024 * 1024 for m in (8, 16, 32, 64, 128, 256))
# Formant instruments and lyric recipes point into the pool with 24 bits (§7.6,
# §9.17): everything they are made of ends at or below $FFFFFF.
FORMANT_POOL_LIMIT = 0xFFFFFF


def pool_size_for(n: int) -> int:
    """The smallest pool of 8…256 MiB holding `n` bytes (256 MiB past it)."""
    for size in SAMPLE_POOL_SIZES:
        if n <= size:
            return size
    return SAMPLE_POOL_MAX


def image_pool_size(length: int) -> int:
    """The pool size of a decompressed image `length` bytes long: the largest of
    8…256 MiB SMALLER than the image — 8 MiB for a short one (§3). Twin of
    core/engine/constants.js imagePoolSize and the C te_image_pool_size."""
    n = SAMPLE_POOL_MAX
    while n > SAMPLEBIN_SIZE and n >= length:
        n //= 2
    return n


def is_image_size(length: int) -> bool:
    """True when `length` is a whole image: a pool of 8…256 MiB + the bin."""
    return length - INSTBIN_SIZE in SAMPLE_POOL_SIZES
PATTERN_ROWS     = 64
CELL_BYTES       = 16                   # the wide cell (format 3, §5.5)
PATTERN_BYTES    = PATTERN_ROWS * CELL_BYTES   # 1024
# Extended cue sheet (terranmon.txt §"Cue sheet", 2026-07-01). Pattern numbers are now
# 15-bit (0..0x7FFE; 0x7FFF = "no pattern on this channel"), so a song may carry up to
# 32767 distinct patterns. Cues are 64 bytes = 32 little-endian Sint16 (one per channel);
# the sign bits encode two per-cue instruction words. The engine holds 8192 cues (4 banks).
NUM_PATTERNS_MAX = 32767            # max distinct patterns (indices 0..32766)
NUM_CUES         = 8192            # 4 banks × 2048 cues (32-channel mode)
CUE_SIZE         = 64             # bytes per cue entry (32 × Sint16)
NUM_VOICES       = 32
CUE_EMPTY        = 0x7FFF          # pattern-number sentinel: no pattern on this channel
# 64-channel mode (terranmon.txt §xHDR / :2039-2053): a cue spans two 64-byte "rows" =
# 128 bytes / 64 channels, so a 128 K bank holds 1024 cues (4096 total). Instruction words
# still ride the sign bits of channels 0..31 (row 0); channels 32..63 carry none. The mode
# is signalled by an xHDR Project-Data section (Flags1 bit 0) and the version byte's bit 5.
MAX_VOICES       = 64
CUE_SIZE_64      = 128            # bytes per cue entry (64 × Sint16)
NUM_CUES_64      = 4096           # 4 banks × 1024 cues (64-channel mode)
XHDR_FLAG        = 0x20           # version byte bit 5: Project Data carries an xHDR section

# Per-sample length cap. Taud instrument records carry the sample length as
# a u16 (terranmon.txt:2001+ — bytes 4..5), so any single sample must fit in
# 65535 bytes. Converters resample over-long samples individually after the
# global pool-overflow pass and rescale the affected channel's TOP_O args.
SAMPLE_LEN_LIMIT = 65535

# Note word sentinels
NOTE_NOP    = 0x0000
NOTE_KEYOFF = 0x0001
NOTE_CUT    = 0x0002
NOTE_NOTEFADE = 0x0003   # IT Note Fade ("~~~"): CHN_NOTEFADE — fade by instrument fadeout, sustain kept
NOTE_FASTFADE = 0x0004   # ~0.3 s note-fade (SF2 exclusiveClass choke: "rapidly terminated")
TAUD_C4     = 0x5000   # The audio engine's Middle C

# Cue sheet instruction byte (cue offset 30; offset 31 = arg byte for 2-byte forms).
# Per terranmon.txt §"Cue Sheet":
#   00000010 00xxxxxx (LEN)    pattern length: rows = (xxxxxx) + 1, range 1..64
#   00000001 00000000 (HALT)   play the full pattern then stop (end of song)
#   00000001 01xxxxxx (HALT x) play x rows then stop (x = 0 ⇒ full length)
#   00000000          (NOP)    default 64-row cue
#   1000xxxx yyyyyyyy (BAK)    go back 12-bit arg
#   1001xxxx yyyyyyyy (FWD)    skip forward 12-bit arg
#   1111xxxx yyyyyyyy (JMP)    go to absolute pattern
CUE_INST_NOP  = 0x00
CUE_INST_HALT = 0x01
CUE_INST_LEN  = 0x02

# Taud effect opcodes (base-36: 0..9 → 0x00..0x09, A..Z → 0x0A..0x23)
TOP_NONE = 0x00
TOP_A    = 0x0A
TOP_B    = 0x0B
TOP_C    = 0x0C
TOP_D    = 0x0D
TOP_E    = 0x0E
TOP_F    = 0x0F
TOP_G    = 0x10
TOP_H    = 0x11
TOP_I    = 0x12
TOP_J    = 0x13
TOP_K    = 0x14
TOP_L    = 0x15
TOP_M    = 0x16
TOP_N    = 0x17
TOP_O    = 0x18
TOP_P    = 0x19
TOP_Q    = 0x1A
TOP_R    = 0x1B
TOP_S    = 0x1C
TOP_T    = 0x1D
TOP_U    = 0x1E
TOP_V    = 0x1F
TOP_W    = 0x20
TOP_Y    = 0x22
TOP_Z = 0x23
PLUMB_PAUSE = 0xD000         # Z: the glide stands still; the next G or L goes on with it
PLUMB_AT_LOOP = 0xD111       # Z: from here on the lane's lone instrument numbers wait for the loop's end
PLUMB_TAKE_SAMPLE = 0xD100   # Z: the row's instrument without a strike
PLUMB_ENVELOPES = 0xDF00     # Z $DFxx: the envelopes at tick xx ($FF: this note keeps them)
TOP_COLON = 0xBA  # `:` — the paired slot's second argument
TOP_CARET = 0xDE  # `^` — when the row's key-off comes
TOP_FILTER_CUTOFF    = 0x05   # 5 $xxyy (TAUD_NOTE_EFFECTS.md §5/6)
TOP_FILTER_RESONANCE = 0x06   # 6 $xxyy

# The tempo register: ten bits biased by -25 (song table byte 7, byte 8 bit 7,
# byte 28 bit 7), so 25..1048 BPM (TAUD_FILE_FORMAT.md §4).
TAUD_BPM_MIN = 25
TAUD_BPM_MAX = 25 + 0x3FF


#: Where a converter keeps a tempo it chooses, when the source's own allows:
#: the range trackers have always had, ST3's 32 up to a byte's 255.
TAUD_BPM_PLAIN_MIN = 32
TAUD_BPM_PLAIN_MAX = 255
#: A row may come out this much longer or shorter than the source's, relative,
#: for a BPM nearer the one it declares: 0.1 % is at most 180 ms over three
#: minutes at one tempo, about what an 800 BPM tick rounded to at worst.  Over
#: the IMS and SOP reference corpora it keeps the declared BPM for 89 % of the
#: IMS songs and 37 of the 40 SOPs (0.05 % would lose most of the SOPs, whose
#: tempi are what Note's timer makes of them, 120.04 for 120).
SPEED_BPM_TOLERANCE = 0.001


def speed_bpm_near(seconds: float, tempo: float, max_speed: int = 127):
    """(ticks per row, BPM) realising a row of `seconds`, at the BPM nearest
    `tempo` — the tempo the source declares — that the row allows.

    A Taud row lasts `speed × 2.5 ÷ BPM` seconds, so the pair is one equation
    with a free parameter, and the parameter is spent on the BPM a person reads:
    with four rows a beat the declared tempo itself at speed 6, with eight at
    speed 3, and so on. In order, it looks for a row within SPEED_BPM_TOLERANCE
    of `seconds` (else the least wrong one), a BPM inside
    TAUD_BPM_PLAIN_MIN…TAUD_BPM_PLAIN_MAX, and the BPM nearest `tempo`."""
    if seconds <= 0:
        return 6, 125
    best = None
    for speed in range(1, max_speed + 1):
        exact = speed * 2.5 / seconds
        bpm = max(TAUD_BPM_MIN + 1, min(TAUD_BPM_MAX, int(round(exact))))
        err = abs(bpm - exact) / exact
        key = (err > SPEED_BPM_TOLERANCE, err if err > SPEED_BPM_TOLERANCE else 0.0,
               not (TAUD_BPM_PLAIN_MIN <= bpm <= TAUD_BPM_PLAIN_MAX),
               abs(math.log(bpm / tempo)) if tempo > 0 else 0.0, speed)
        if best is None or key < best[0]:
            best = (key, speed, bpm)
    return best[1], best[2]


def tempo_effect_arg(bpm: int) -> int:
    """Argument of the `T` effect that sets `bpm` (TAUD_NOTE_EFFECTS.md §T).

    `T $xx00` sets 26..280. Above that, `T $FFxx`..`T $FCxx` with a NON-ZERO xx
    each carry on where the one above stops: $FF 281..535, $FE 536..790,
    $FD 791..1045, $FC 1046..1048. 25 BPM itself has no set form ($0000 is an
    empty tempo slide), so it comes out as that no-op, as it always has."""
    bpm = max(TAUD_BPM_MIN, min(TAUD_BPM_MAX, int(bpm)))
    if bpm <= 280:
        return ((bpm - 25) & 0xFF) << 8
    k = (bpm - 281) // 255
    return ((0xFF - k) << 8) | (bpm - 280 - 255 * k)


# Volume / pan column selectors (byte 8 of the wide cell: vvv = volume, pppp = pan)
SEL_SET  = 0     # set the note volume (0…255) / the note's position
SEL_UP   = 1     # per-tick slide up / right
SEL_DOWN = 2     # per-tick slide down / left
SEL_FINE = 3     # a one-shot delta on tick 0; FINE by 0 is the empty column


# ── The wide cell (TAUD_FILE_FORMAT.md §5.1) ─────────────────────────────────
#
#   0  U16  note word        8  U8  0b A vvv pppp — A = azimuth bit 8, the
#   2  U8   instrument               volume selector, the panning selector
#   3  U8   volume value     9  S8  elevation
#   4  U8   azimuth, low 8   10 U8  effect 2 opcode, 11 U16 its argument
#   5  U8   effect 1 opcode  13 U8  bits 4…7 the pitch's fine nibble
#   6  U16  its argument     14 Byte[2] reserved
#
# A COLUMN is a pair (selector, value) in the cell's own units:
#   volume — SET 0…255; UP / DOWN a per-tick step 0…255; FINE bit 7 = up,
#            bits 0…6 the magnitude.
#   pan    — SET an azimuth 0…511 (0 left, 128 front, 256 right, 384 behind;
#            a stereo song reads 0…255, 255 ≈ right); UP / DOWN a per-tick
#            step 0…255; FINE the magnitude 0…255 with bit 8 = right (the A
#            bit). An optional third item is the elevation (SET only).
# Volumes and steps of a tracker's 0…64 scale cross as round(v × 255 ÷ 64) and
# 4 × step — the engine's own scaling of the effect column's nibble slides
# (VOLUME_STEP_WIDE), so a column slide and a `D` of one speed agree.

VOL_MAX = 255
COL_EMPTY = (SEL_FINE, 0)
INST_VOLENV8 = 0x40   # instrument byte 14 bit 6: the volume envelopes are 0…255 (§7.2)
INST_FADE_WAITS = 0x20    # …byte 173 bit 5: the fade-out waits for the volume envelope (§7.1)


def half_up(x: float) -> int:
    """Round half up — JavaScript's Math.round, which the app's tables use."""
    return math.floor(x + 0.5)


def vol_from64(v) -> int:
    """A tracker volume 0…64 as a wide note volume 0…255."""
    return max(0, min(VOL_MAX, half_up(max(0.0, min(64.0, v)) * 255 / 64)))


def vol_from_unit(f) -> int:
    """A linear level 0…1 as a wide note volume 0…255."""
    return max(0, min(VOL_MAX, half_up(f * 255)))


def vol_step64(x) -> int:
    """A per-tick volume step on a tracker's 0…64 scale, in wide units."""
    return max(0, min(VOL_MAX, 4 * int(x)))


def vcol_slide(step, steps: int = 1, ticks: int = 1) -> tuple:
    """`step` (0…64 scale, signed) taken `steps` times, as the volume column's
    slide over `ticks` ticks of Taud's: the two counts differ under a row
    delay, whose repeats some trackers slide on from their first tick."""
    if not step or not steps:
        return COL_EMPTY
    if ticks <= 0:                      # none of Taud's to slide on: all at once
        return vcol_fine64(max(-31, min(31, step * steps)))
    by = min(VOL_MAX, half_up(4 * abs(step) * steps / ticks))
    return (SEL_UP if step > 0 else SEL_DOWN, by)


def vcol_set(v255) -> tuple:
    return (SEL_SET, max(0, min(VOL_MAX, int(v255))))


def vcol_fine(delta255) -> tuple:
    """A one-shot volume delta (wide units); 0 is the empty column."""
    m = min(0x7F, abs(int(delta255)))
    if m == 0:
        return COL_EMPTY
    return (SEL_FINE, m | (0x80 if delta255 > 0 else 0))


def vcol_fine64(delta) -> tuple:
    """A tracker fine volume slide (0…64 scale, signed) as a volume column."""
    return vcol_fine(4 * int(delta))


def pan_from64(p) -> int:
    """A tracker pan 0…64 (32 the centre) as an azimuth 0…255."""
    return max(0, min(255, half_up(max(0, min(64, p)) * 255 / 64)))


def resolve_row_jumps(grid, rows: int, jump: int, brk: int,
                      break_resets: bool) -> int:
    """Leave ONE effective order jump and ONE effective row break per row.

    A Taud row with several B or C commands lets the LOWEST lane win each
    (TAUD_NOTE_EFFECTS.md, B), but the trackers resolve them left to right,
    the last one winning — and differently:

    - ProTracker and FastTracker 2 (`break_resets`): Bxx sets the order AND
      resets the break row to 0; Dxx sets the break row (mt_PositionJump and
      mt_PatternBreak; FT2.EXE 2.09 cs:08AB, 08D8). The row is the
      LAST of the B/D commands; the order the last B.
    - Scream Tracker 3 and Impulse Tracker: Bxx sets the order, Cxx the row,
      independently (ST3.EXE cs:3DC9, 3DEA; IT_M_EFF.INC InitCommandB, InitCommandC).

    `grid[ch][row]` cells carry `.effect` / `.effect_arg`; the commands that
    no longer matter are blanked, so what is left reads the same under
    Taud's rule; Impulse Tracker's are kept in `.overruled` (follow_it_flow),
    where the break before the last is read if a loop bars the last one.
    Returns the number of commands removed. (OpenMPT test suite:
    PatternJump.mod, item 414.)
    """
    removed = 0
    for r in range(rows):
        cells = [col[r] for col in grid if r < len(col)]
        hits = [c for c in cells if c.effect in (jump, brk)]
        if len(hits) < 2:
            continue
        jumps = [c for c in hits if c.effect == jump]
        breaks = [c for c in hits if c.effect == brk]
        keep_jump = jumps[-1] if jumps else None
        if break_resets:
            keep_break = hits[-1] if hits[-1].effect == brk else None
        else:
            keep_break = breaks[-1] if breaks else None
        for c in hits:
            if c is not keep_jump and c is not keep_break:
                if not break_resets:
                    c.overruled = c.effect, c.effect_arg
                c.effect = 0
                c.effect_arg = 0
                removed += 1
    return removed


# ── Row flow: which rows a song plays, in which order ────────────────────────
#
# The trackers and Taud read the same jumps, breaks and pattern loops by
# different rules (Taud clears its loops at every cue; ProTracker's break
# leaves them running, and a row delay beside it skips a row; Scream Tracker 3
# holds a break back while a loop runs). Where the two walks come out alike
# there is nothing to do. Where they do not, the converter lays the rows out in
# the order the source plays them (lay_out_walk) and drops the commands.
#
# Each tracker is a machine here (rows_*): a generator that plays for ever and
# yields every row's time as (state, cue, row, fresh, over). `fresh` is False
# where a row delay plays the row before again; `over` True where the song had
# come to its end before this one (the repeats still due are the last row's); `state` is ALL that the rows to come depend
# on, since a place played once with a loop running and once without is not one
# place. A machine that returns has stopped the song. tools/flowfuzz.py holds
# them against the original programs, slot by slot, on random tangles.
#
# (rows_protracker and rows_impulsetracker have twins in src/convert/playorder.js,
# for the exporters: change both.)
#
# A walk (flow_*) is a list of [cue, row, repeats]; `end` is the index in it the
# song goes back to, or None where it ends. `cmds(cue, row)` lists the row's
# commands in the order the tracker runs its channels, as (lane, kind, value):
# 'B' a jump to a cue, 'C' a break to a row, 'L' a pattern loop (0 = its start),
# 'E' a row delay, 'X' a stop; and, in a song with an S00, 'S' for one, which
# recalls, and 'M' for every parameter it may recall, the row's own before it.
# 'N', before the others of its cell, is Impulse Tracker's note and instrument:
# (the channel's last ones) → (these, whether they make it skip the cell whole).

FLOW_LIMIT = 64 * 1024       # rows; a longer walk is cut there


def walk_of(rows, say=warn) -> tuple:
    """The walk of a machine: to its end, or once round. `say`: how a walk that
    had to be cut is reported."""
    seq, seen, ended = [], {}, False
    for state, pos, row, fresh, over in rows:
        ended = ended or over
        if ended and fresh:
            break
        if not fresh:
            seq[-1][2] += 1
            continue
        if state in seen:
            return seq, seen[state]
        if len(seq) >= FLOW_LIMIT:
            say('cut', f"  warning: over {FLOW_LIMIT} rows without a repeat; cut there")
            break
        seen[state] = len(seq)
        seq.append([pos, row, 0])
    return seq, None


def _held(of: dict) -> tuple:
    """A channel dict as part of a state: what is 0 is not there."""
    return tuple(sorted((ch, n) for ch, n in of.items() if n))


def _recalled(held: list, memory: dict, said: dict = None) -> list:
    """A row's commands, an S00 as what its channel remembers, and those of a
    cell the tracker skips whole left out. `said` is given both: {lane: the
    parameter}, or -1."""
    out, skipped = [], set()
    for ch, kind, val in held:
        if kind == 'N':
            memory[ch + 1000], gone = val(memory.get(ch + 1000, (0, 0)))
            if gone:
                skipped.add(ch)
        elif ch in skipped:
            if said is not None and kind in 'BCLE':
                said[ch] = -1
        elif kind == 'M':
            memory[ch] = val
        elif kind == 'S':
            val = memory.get(ch, 0)
            if val >> 4 in (0xB, 0xE):
                out.append((ch, 'L' if val >> 4 == 0xB else 'E', val & 0xF))
                if said is not None:
                    said[ch] = val
        else:
            out.append((ch, kind, val))
    return out


def rows_protracker(cmds, cues: int, rows: int = PATTERN_ROWS):
    """ProTracker 1.1A to 2.3D (1.1B: $E6F2…$EB96, E6x $F21A, EEx $F3B8, Bxx
    $F038, Dxx $F06E, F00 $F0EC). A loop goes to its row through the variable a
    break names its own in; what a repeat of a delayed row runs again is the row's
    cells of before, its loops too, wherever a jump beside the delay has led."""
    start, count, held = {}, {}, []
    pos = row = brk = left = 0
    over = False
    while True:
        fresh = left == 0
        if fresh:
            held = cmds(pos, row)
        yield (pos, row, _held(start), _held(count)), pos, row, fresh, over
        loop, jump, to, armed, stop = False, False, None, 0, False
        for ch, kind, val in held:
            if kind == 'L':
                if val == 0:
                    start[ch] = row % rows
                    continue
                count[ch] = count[ch] - 1 if count.get(ch) else val
                if count[ch]:
                    brk, loop = start.get(ch, 0), True
            elif not fresh:
                continue
            elif kind == 'B':
                to, brk, jump = val, 0, True
            elif kind == 'C':
                brk, jump = val, True
            elif kind == 'E':
                armed = val + 1
            elif kind == 'X':
                stop = True
        if stop:
            return
        row += 1
        left = max(0, (armed or left) - 1)
        if left:
            row -= 1
        if loop:
            row, brk = brk, 0
        over = False
        if row >= rows or jump:
            row, brk = brk, 0
            pos = pos + 1 if to is None else to
            if pos >= cues:
                pos, over = 0, to is None and row == 0


def rows_screamtracker(cmds, cues: int, rows: int = PATTERN_ROWS, last=()):
    """Scream Tracker 3.21 (its ticker cs:4457…4532, SBx cs:43EA). ONE pattern loop for the whole song, its start forgotten
    at every new pattern but not its count; a loop that is over starts the next on
    the row after it; a jump or break waits while a loop runs. A repeat of a
    delayed row takes a step back and runs its commands once more, a jump or
    break among them: so it leaves again, from where the last one led. BFF ('X')
    stops the song where the pattern is left. `last`: the cues an end marker of
    the order list stands behind, which only a jump goes past."""
    start, count, back, held, memory = -1, 0, None, [], {}
    leave, to, first, left = None, None, 0, 0
    pos = row = 0
    over = False
    while True:
        fresh = left == 0
        state = (pos, row, start, count, leave, to, first, _held(memory))
        if fresh:
            held = _recalled(cmds(pos, row), memory)
        else:
            row -= 1
        yield state, pos, row, fresh, over
        for _, kind, val in held:
            if kind == 'B':
                leave, to = 'B', val
            elif kind == 'C':
                leave, first = 'C', val
            elif kind == 'X':
                leave = 'X'
            elif kind == 'E' and left == 0:
                left = val
            elif kind == 'L' and val == 0:
                start = row
            elif kind == 'L':
                if count == 0:
                    count, start = val + 1, max(start, 0)
                if count > 1:           # (-1 again in a new pattern: no jump)
                    count, back = count - 1, None if start < 0 else start
                else:
                    count, start = 0, row + 1
        if not fresh:
            left -= 1
        row, back = row + 1 if back is None else back, None
        over = False
        if row >= rows or (leave and count == 0):
            if leave == 'X':
                return
            pos, row = (cues if pos in last else pos + 1) if to is None else to, first
            if pos >= cues:
                pos, over = 0, to is None and row == 0
            leave, to, first, start = None, None, 0, -1


def rows_impulsetracker(cmds, orders: list, lengths: dict, first: int = 0):
    """Impulse Tracker (IT_MUSIC.ASM UpdateData_PlayMode2, UpdateNoteData,
    UpdateGOTONote; IT_M_EFF.INC InitCommandB, C, SBx, SEx). `orders` is the order
    list, `lengths` the rows of each order that plays.

    A pattern loop is its channel's, and neither its start nor its count is
    forgotten at a new pattern; one that is over starts the next on the row after
    it. The commands of a row act in channel order, each on where the song goes
    next: a loop overrules a break or jump before it, a break after one that
    loops is not read, a jump after it is. A delayed row runs them again on every
    repeat. Past the last order the song goes on in the first, at the row a break
    there named; at row 0 that is its end, unless a jump led there (B past the
    list: round from the first order)."""
    def onward(pos):
        """The next order that plays, and whether the list ended before it."""
        wrapped = False
        while True:
            if pos >= len(orders) or (orders[pos] >= 200 and orders[pos] != 254):
                if wrapped:
                    return None, True
                pos, wrapped = 0, True
            elif pos in lengths:
                return pos, wrapped
            else:
                pos += 1

    start, count, memory = {}, {}, {}
    order, _ = onward(first)
    away = order != onward(0)[0]                    # a later subsong: round is out of it
    pos, row, brk = order, 0, 0
    over = False
    while pos is not None:
        state = (pos, order, row, brk, _held(start), _held(count), _held(memory))
        held = _recalled(cmds(pos, row), memory)
        to, looping, jump = row + 1, False, False       # `to` None: leave the pattern
        for rep in range(next((v for _, k, v in held if k == 'E'), 0) + 1):
            yield state, pos, row, rep == 0, over and rep == 0
            for ch, kind, val in held:
                if kind == 'B':
                    order, to, jump = val - 1, None, True
                elif kind == 'C' and not looping:
                    brk, to = val, None
                elif kind == 'L' and val == 0:
                    start[ch] = row
                elif kind == 'L':
                    count[ch] = count[ch] - 1 if count.get(ch) else val
                    if count[ch]:
                        to, looping = start.get(ch, 0), True
                    else:
                        start[ch] = row + 1
        over = False
        if to is not None and to < lengths[pos]:
            row = to
            continue
        pos, wrapped = onward(order + 1)
        over = wrapped and not jump and (not brk or away)
        order, row, brk = pos, brk if pos is not None and brk < lengths[pos] else 0, 0


def rows_fasttracker(cmds, order: list, lengths: dict, restart=None):
    """FastTracker 2 (FT2.EXE 2.09 cs:08AB, 08D8, 0A17, 0A9B, 1342:
    positionJump, patternBreak, patternLoop, patternDelay, getNextPos in its
    listing). `order` lists the orders that play, `lengths` their rows,
    `restart` the one the song goes back to (the first).

    The row a pattern loop goes back to and the row a break names are ONE
    variable, which only a new pattern empties: so a pattern played after a loop
    starts at the row the loop did. A loop's start and count belong to its lane
    and outlive the pattern. A jump beside a row delay is made at once, and the
    row it leads to spends the repeats that are left, never heard. A row past the
    pattern's end is played, once (FT2 reads what lies there; here it is blank).
    Past the last order the song goes on in `restart`; at row 0 that is its end,
    unless a B led there. A row with a speed of 0 ('X') never ends: 65536 ticks."""
    at_order = {pos: i for i, pos in enumerate(order)}
    start, count = {}, {}
    i = row = brk = 0
    over = False
    while True:
        state = (i, row, brk, _held(start), _held(count))
        reps, loop, jump, to, stop = 0, False, False, None, False
        for ch, kind, val in cmds(order[i], row):
            if kind == 'X':
                stop = True
            elif kind == 'B':
                to, brk, jump = at_order[val], 0, True
            elif kind == 'C':
                brk, jump = val, True
            elif kind == 'E':
                reps = val
            elif kind == 'L' and val == 0:
                start[ch] = row
            elif kind == 'L':
                count[ch] = count[ch] - 1 if count.get(ch) else val
                if count[ch]:
                    brk, loop = start.get(ch, 0), True
        fresh = True
        for left in range(reps, -1, -1):
            yield state, order[i], row, fresh, over
            if stop:
                return
            fresh = over = False
            if not left:
                row += 1
            if loop:
                row, loop = brk, False
            if row >= lengths[order[i]] or jump:
                row, brk, jump = brk, 0, False
                if to is None and i + 1 == len(order):
                    over = row == 0
                    to = at_order.get(restart, 0)
                i, to = i + 1 if to is None else to, None


def rows_taud(cmds, cues: int, rows=PATTERN_ROWS, first: int = 0):
    """Taud (row.c te_advance_row_position, effects.c B, C, S $Bx, S $Ex), the
    last cue halting. `rows`: every cue's, or a list; `first`: the row the first
    one is entered at."""
    lengths = rows if isinstance(rows, list) else [rows] * cues
    start, count = {}, {}
    pos, row = 0, first
    while True:
        held = cmds(pos, row)
        state = (pos, row, _held(start), _held(count))
        b = c = None
        local = False
        for rep in range(next((v for _, k, v in held if k == 'E'), 0) + 1):
            yield state, pos, row, rep == 0, False
            for ch, kind, val in held:
                if kind == 'B':
                    b = val if b is None else b
                elif kind == 'C':
                    c = val if c is None else c
                elif kind == 'L':
                    if val == 0:
                        start[ch] = row
                    elif rep == 0:                  # (a delayed row is one visit)
                        count[ch] = count[ch] - 1 if count.get(ch) else val
                        if count[ch]:
                            c, local = start.get(ch, 0), True
        if b is None and c is not None and local:
            row = c
            continue
        if b is None and c is None and row + 1 < lengths[pos]:
            row += 1
            continue
        pos, row = (b if b is not None else pos + 1), (c or 0)
        start, count = {}, {}
        if pos >= cues:
            return


def flow_protracker(cmds, cues: int, rows: int = PATTERN_ROWS) -> tuple:
    return walk_of(rows_protracker(cmds, cues, rows))


def flow_screamtracker(cmds, cues: int, rows: int = PATTERN_ROWS, last=()) -> tuple:
    return walk_of(rows_screamtracker(cmds, cues, rows, last))


def flow_impulsetracker(cmds, orders: list, lengths: dict, first: int = 0) -> tuple:
    return walk_of(rows_impulsetracker(cmds, orders, lengths, first))


def flow_fasttracker(cmds, order: list, lengths: dict, restart=None) -> tuple:
    return walk_of(rows_fasttracker(cmds, order, lengths, restart))


def flow_taud(cmds, cues: int, rows=PATTERN_ROWS, first: int = 0) -> tuple:
    # (a try at how Taud would go: cut short, it only fails to match)
    return walk_of(rows_taud(cmds, cues, rows, first), lambda kind, line: vprint(line))


def same_walk(walk: tuple) -> tuple:
    """A walk as its shortest lead-in and shortest round, so that two which play
    the same rows for ever are equal however far each was followed."""
    seq, end = walk
    if end is None:
        return walk
    n = len(seq) - end
    for d in range(1, n // 2 + 1):
        if n % d == 0 and all(seq[end + i] == seq[end + i % d] for i in range(d, n)):
            n = d
            break
    while end and seq[end - 1] == seq[end - 1 + n]:
        end -= 1
    return seq[:end + n], end


def loops_gone_round(rows: int, cmds) -> list:
    """A pattern's rows as they are played, its pattern loops gone round and
    nothing else followed: every row is there, but for those after a loop that
    never ends. `cmds(row)` is flow_taud's, the 'L's and 'E's alone."""
    return [r for _, r, _ in flow_taud(lambda _, r: cmds(r), 1, [rows])[0]] if rows else []


def round_from(theirs: tuple, ours: tuple, cmds):
    """The (cue, row) of the last order's break, where all that parts the two
    walks is that the source's goes on from it in the first order (XM: the one
    to restart at) and Taud's stops there: a B beside the C says it. Else None:
    a break may also be one an earlier row left waiting."""
    if theirs[0] == ours[0] and ours[1] is None and theirs[1] is not None:
        row, (cue, at, _) = theirs[0][theirs[1]][1], theirs[0][-1]
        if any(kind == 'C' and val == row for _, kind, val in cmds(cue, at)):
            return cue, at
    return None


def recalls_of(seq: list, cmds) -> list:
    """Where the commands of a walk's rows are not the ones written: {lane: the
    parameter its S00 recalls, a pattern loop's or a row delay's; or -1, for a
    cell the tracker skips} of every row."""
    memory, out = {}, []
    for pos, row, _ in seq:
        out.append({})
        _recalled(cmds(pos, row), memory, out[-1])
    return out


def follow_flow(theirs, cmds, pats: dict, lanes: int, blank, strip, label: str, written=None) -> tuple:
    """A song of patterns of any length, laid out where `theirs`, the source's
    walk, parts from Taud's over the cues its patterns will be cut into.
    `pats` holds the (grid, rows) of every order that plays, in play order;
    `blank` and `strip` are lay_out_walk's, `cmds` the source's commands (a B's
    value an order), and `written` those the cells will still have when Taud
    reads them, in lane order, if they are not the same.

    Returns (patterns, jump): None for patterns that stay as they are, else the
    (grid, rows) of the cues, without flow commands; `jump` is (cue, row, cue to
    go to) for write_jump, a C on that row kept, or None."""
    written = written or cmds
    cues = [(pos, at) for pos, (_, rows) in pats.items() for at in range(0, rows, PATTERN_ROWS)]
    cue_of = {}
    for cue, (pos, _) in enumerate(cues):
        cue_of.setdefault(pos, cue)

    def taud_walk(turn=None, to=0):
        """Taud's, over the orders; `turn`: a (cue, row) with a B to cue `to` added."""
        def as_taud(cue, row):
            pos, at = cues[cue]
            return [(0, 'B', to)] * ((cue, row) == turn) + [
                (ch, kind, cue_of.get(val, 0) if kind == 'B' else val if kind != 'C' or val < PATTERN_ROWS else 0)
                for ch, kind, val in written(pos, at + row)]
        seq, end = flow_taud(as_taud, len(cues), [min(PATTERN_ROWS, pats[pos][1] - at) for pos, at in cues])
        return same_walk(([[cues[c][0], cues[c][1] + r, reps] for c, r, reps in seq], end))

    theirs, ours = same_walk(theirs), taud_walk()
    said = recalls_of(theirs[0], cmds)
    if theirs == ours and not any(said):
        return None, None
    turn = None if any(said) else round_from(theirs, ours, cmds)
    if turn:
        (cue, row), to = divmod(turn[1], PATTERN_ROWS), theirs[0][theirs[1]][0]
        cue += cue_of[turn[0]]
        if taud_walk((cue, row), cue_of[to]) == theirs:
            return None, (cue, row, cue_of[to])
    need = {}                   # a row past the pattern's end is a blank one
    for pos, row, _ in theirs[0]:
        need[pos] = max(need.get(pos, 0), row + 1)
    grids = {pos: [col + [blank() for _ in range(need.get(pos, 0) - len(col))] for col in grid]
             for pos, (grid, _) in pats.items()}
    grids, counts, back = lay_out_walk(grids, *theirs, lanes, blank, strip, said)
    vprint(f"  [{label}] its jumps, breaks and loops are not Taud's: laid out in the "
           f"order they are played, {len(grids)} cues")
    return list(zip(grids, counts)), None if back is None else (len(grids) - 1, counts[-1] - 1, back)


def set_aside(pats: list, played: set, blank) -> list:
    """In-place: the rows of `pats` ((grid, rows) each) that hold something and
    that the song never plays, `played` being the (pattern, row)s it does, moved
    behind the last pattern, so that what a lane remembers of them is not in the
    song: rows behind a break are often leftovers. Returns put_back's list."""
    empty, out = blank(), []
    holds = lambda c: any(getattr(c, k) != getattr(empty, k) for k in ('note', 'inst', 'volcol', 'effect', 'effect_arg'))
    for i, (grid, rows) in enumerate(pats[:]):
        rest = [r for r in range(rows) if (i, r) not in played and any(r < len(col) and holds(col[r]) for col in grid)]
        if rest:
            own = [[blank() for _ in col] for col in grid]
            pats.append((own, rows))
            out.append((i, len(pats) - 1, rest))
            swap_rows(grid, own, rest)
    return out


def swap_rows(grid: list, own: list, rest: list) -> None:
    for col, other in zip(grid, own):
        for r in rest:
            if r < len(col):
                col[r], other[r] = other[r], col[r]


def put_back(pats: list, aside: list) -> None:
    """In-place: undoes set_aside, the cells as they have become."""
    for i, k, rest in aside:
        swap_rows(pats[i][0], pats[k][0], rest)
    del pats[len(pats) - len(aside):]


def write_jump(pat_bin: bytes, lanes: int, cue: int, row: int, target: int) -> bytes:
    """A B to cue `target` on a row, beside its C or in the first free slot."""
    out, free = bytearray(pat_bin), []
    for lane in range(lanes):
        at = (cue * lanes + lane) * PATTERN_BYTES + row * CELL_BYTES
        for o in (5, 10):
            if out[at + o] == 0 and out[at + o + 1] == 0 and out[at + o + 2] == 0:
                free.append((out[at + 5] != TOP_C, lane, at + o))
                break
    if not free:
        warn('noSlot', f"    no free slot for the jump back to cue {target}", 'jump')
        return pat_bin
    at = min(free)[2]
    out[at] = TOP_B
    struct.pack_into('<H', out, at + 1, target)
    return bytes(out)


def flow_segments(seq: list, end, rows: int = PATTERN_ROWS) -> list:
    """Cut a walk into runs of consecutive rows of one cue: [first index,
    cue, first row, rows]. A run starts where the song goes back to."""
    out = []
    for i, (cue, row, _) in enumerate(seq):
        last = out[-1] if out else None
        if (last is None or i == end or cue != last[1] or
                row != last[2] + last[3] or last[3] >= rows):
            out.append([i, cue, row, 1])
        else:
            last[3] += 1
    return out


def lay_out_walk(grids, seq: list, end, lanes: int, blank, strip, said: list = None) -> tuple:
    """The rows in the order the source plays them, as cues of their own with
    no jump, break or pattern loop left. `blank()` makes an empty cell and
    `strip(cell, repeats, recalled)` a copy without its flow command: a row
    delay's set to `repeats`, an S00 the command it recalls (`said`, where it is
    not -1). Returns
    (grids, cue lengths, the cue the song goes back to or None).

    A run of rows of one pattern is a cue, unless that makes too many; then
    every cue is filled up. What is still too long is cut."""
    most = min(FLOW_LIMIT // PATTERN_ROWS, NUM_PATTERNS_MAX // max(1, lanes))
    pieces = [(first, count) for first, _, _, count in flow_segments(seq, end)]
    if len(pieces) > most:
        turn = len(seq) if end is None else end
        pieces = [(at, min(PATTERN_ROWS, stop - at)) for begin, stop in ((0, turn), (turn, len(seq)))
                  for at in range(begin, stop, PATTERN_ROWS)]
        if len(pieces) > most:
            warn('cut', f"  warning: {len(seq)} rows are too many; cut after {most} cues")
            pieces, end = pieces[:most], None
    out, lengths, back = [], [], None
    for first, count in pieces:
        if first == end:
            back = len(out)
        grid = [[blank() for _ in range(PATTERN_ROWS)] for _ in range(lanes)]
        for k in range(count):
            cue, row, repeats = seq[first + k]
            for ch in range(min(lanes, len(grids[cue]))):
                grid[ch][k] = strip(grids[cue][ch][row], repeats, said[first + k].get(ch) if said else None)
        out.append(grid)
        lengths.append(count)
    return out, lengths, back


# ── A lane of Taud, as the rows written so far leave it ──────────────────────

class GlidePass:
    """What one time round asks of a tone portamento's cell: from `start`, on
    the way to `goal` (None = nowhere), to stand at `end` after `ticks`; whether
    the row played next glides on, or ends it with a note (`goes_on`); and the
    `note` and the `speed` of G that would do it, were it the only one. `units`
    is the tracker's own speed, in periods of Taud's a tick (0 = not told)."""
    __slots__ = ('start', 'goal', 'end', 'ticks', 'goes_on', 'note', 'speed', 'units')

    def __init__(self, *what):
        self.start, self.goal, self.end, self.ticks, self.goes_on, self.note, self.speed = what
        self.units = 0

    def slide(self) -> int:
        """The period slide this is where it does not arrive, + = up; else 0."""
        whole = half_up(self.units)
        if self.goal is None or abs(self.goal - self.end) < 1 or not whole or abs(whole - self.units) > self.units / 32:
            return 0
        return whole if self.goal > self.start else -whole


def period_slides(played: list, looped: set) -> dict:
    """The tone portamentos of a lane that are period slides on every pass:
    {cell: + up, - down}. A period is more of a pitch the higher the note, so no
    one speed of G follows a glide which a pattern loop carries on from pass to
    pass; Taud's E and F, in Amiga mode, do to the bit. But they arrive nowhere,
    and G's glide runs on under them: so it is all the rows that glide on into
    one another or none, and only where they never get to their note.

    `played` is [(step, cell, GlidePass or None)], every row of the lane."""
    group = {}

    def of(cell):
        while group.setdefault(cell, cell) != cell:
            cell = group[cell]
        return cell

    slides, before = {}, None
    for step, cell, p in played:
        slides.setdefault(cell, set()).add(p.slide() if p is not None else 0)
        if p is not None and before is not None and before[0] == step - 1 and before[2] is not None and before[2].goes_on:
            group[of(cell)] = of(before[1])
        before = (step, cell, p)
    whole = {}
    for cell, ways in slides.items():
        whole.setdefault(of(cell), []).append((cell, ways))
    return {cell: min(ways) for cells in whole.values()
            if any(cell in looped for cell, _ in cells) and all(len(ways) == 1 and 0 not in ways for _, ways in cells)
            for cell, ways in cells}


def fit_glides(played: list, fits: dict, struck: dict, rests: dict) -> dict:
    """One lane's tone portamentos that a pattern loop plays several times, each
    time from another pitch: for every cell the note, G's speed, and whether the
    row after a pass that stops short has to pause what is left of it (Z $D000).

    `played` is the lane in the order it is played: (step, cell, GlidePass), the
    last None where a note is struck; rows with neither are left out, for what a
    glide leaves over stands through them. `fits` holds the cells as written, kept
    where they are as good as any; `struck` the cells that strike their note on
    some pass, and so keep it; `rests` those whose passes all have room after
    them for the pause. What is chosen puts the lane nearest to where the tracker's is after
    every row, each glide going on from where the ones before it really end."""
    def misses(fits):
        total = off = 0.0
        for _, cell, p in played:
            if p is None or cell not in fits:
                off = 0.0
                continue
            note, speed, pause = fits[cell]
            start, to = p.start + off, note or p.goal
            far = 0.0 if to is None else to - start
            way = min(abs(far), speed * p.ticks)
            off, left = start + math.copysign(way, far) - p.end, abs(far) - way
            # (Where the lane rests is heard the longest.)
            total += off * off * (1 if p.goes_on else 4) + (speed - p.speed) ** 2 / 4096
            if not p.goes_on:
                total += min(left * left, 4.0) if pause else 4 * left * left
        return total

    asked = {}
    for _, cell, p in played:
        if p is not None and cell in fits:
            asked.setdefault(cell, []).append(p)
    fits, least = dict(fits), misses(fits)
    for _ in range(4):
        was = least
        for cell, passes in asked.items():
            notes = [p.note for p in passes if p.note]
            notes = [fits[cell][0]] if cell in struck else notes + [p.goal for p in passes if p.goal] if notes else [0]
            speeds = {p.speed for p in passes}
            speeds |= {(a + b) // 2 for a in speeds for b in speeds}
            for note in dict.fromkeys(notes):
                for speed in sorted(speeds):
                    for pause in (False, True)[:1 + rests[cell]]:
                        n = misses({**fits, cell: (note, speed, pause)})
                        if n < least - 16:      # (a cent or so)
                            fits[cell], least = (note, speed, pause), n
        if least == was:
            break
    return fits


#: A slide this near its goal is there (note-word units, 3 cents).
SLIDE_NEAR = 10


def glide_speed(way: list) -> int:
    """G's speed for a tone portamento that arrives: `way` is how far from its
    start the tracker's is after each slide tick, the last one its note. A
    period tracker's steps are of one size in periods and not in pitch, and its
    last is what was left: ScreamTracker 3 goes up an octave at GF0 by 1090
    cents and 110, and two steps of 600 are a swoop where that is a new note
    (engine spec 8.8). So it is the speed whose steps lie nearest to the
    tracker's, of those that arrive on the same tick."""
    n, dist = len(way), way[-1]
    least = max(1, math.ceil(dist / n - 1e-9))
    if n == 1:
        return min(0xFFFF, least)
    most = math.ceil(dist / (n - 1) - 1e-9) - 1         # one more would be there a tick early
    near = half_up(sum(t * d for t, d in enumerate(way[:-1], 1)) / sum(t * t for t in range(1, n)))
    return min(0xFFFF, max(least, min(most, near)))


class TaudLane:
    """The pitch side of one lane, so that a converter which follows its
    source's own playback can write the slide that brings Taud where the
    source is. Pitches are note-word units (floats, to the sixteenth).

    Taud differs from the period trackers in two ways this puts right:

    - G counts in pitch, not in periods (engine spec §3.4), so one 3xx speed is
      another G at every pitch: 1 period is 2 cents at C-1 and 15 at B-3.
    - A glide runs on to its target by itself; a tracker's stops with the last
      row that carries the command. The row after that one pauses Taud's
      (settle_glides, Z $D000), and a later 3xx goes on with it.
    """
    __slots__ = ('pitch', 'target', 'inst', 'active', 'retrig', 'hits', 'g', 'hu', 'wide', 'glided', 'running', 'gate')

    def __init__(self):
        self.pitch = 0.0
        self.target = None      # an unfinished glide's
        self.inst = 0
        self.active = False
        self.retrig = 0         # Q's countdown, which only a note beside a Q loads
        self.hits = set()       # the ticks the last Q fitted strikes on (fit_retrig)
        self.g = 0              # G's memory (L reads it)
        self.hu = (0, 0)        # H's (K reads it)
        self.wide = 0           # LFO_S_WIDE while the last S $3x said so
        self.glided = None      # the row's GlidePass
        self.running = False    # the glide goes on over the next row
        self.gate = (True, 0)   # I's: open or shut, and for how many ticks by now

    def strike(self, pitch: float, inst: int = 0) -> None:
        self.pitch, self.target, self.active, self.running = pitch, None, True, False
        if inst:
            self.inst = inst

    def slide(self, want: float, ticks: int, limit: int = 0xEFFF) -> tuple:
        """The Amiga-mode E/F that brings the lane to `want` over `ticks`
        slide ticks: (op, periods a tick), or (TOP_NONE, 0)."""
        if ticks <= 0:
            return (TOP_NONE, 0)
        here = amiga_period(self.pitch)
        step = half_up(abs(here - amiga_period(want)) / ticks)
        if step == 0:
            return (TOP_NONE, 0)
        step = min(step, limit)
        up = want > self.pitch
        there = max(1.0, here - step * ticks if up else here + step * ticks)
        self.pitch = note_pitch(amiga_pitch(there))
        return (TOP_F if up else TOP_E, step)

    def fit_tremor(self, gates: list, on: int, off: int) -> int:
        """I's argument for a row that is heard on the ticks `gates` says, one that a
        tracker's I with `on` and `off` plays. Taud's gate goes on from where the
        last I left it, and nothing starts it over; so a row may need other lengths
        than the tracker's to open and shut where that does."""
        def run(lengths):
            (is_open, ticks), wrong = self.gate, 0
            for want in gates:
                if ticks >= lengths[not is_open]:
                    is_open, ticks = not is_open, 0
                ticks += 1
                wrong += is_open != want
            return wrong, (is_open, ticks)
        best, least = (on + 1, off + 1), run((on + 1, off + 1))[0]
        some = range(1, min(len(gates), 32) + 2)    # (a tracker's lengths end at 16)
        for tried in ((a, b) for a in some for b in some if a + b > 2):     # ($0000 is the last one again)
            if not least:
                break
            wrong = run(tried)[0]
            if wrong < least:
                best, least = tried, wrong
        self.gate = run(best)[1]
        return best[0] - 1 << 8 | best[1] - 1

    def slide_rest(self, want: float) -> tuple:
        """What `slide` left of the way to `want`, as a fine slide for the
        cell's other slot: (op, argument), or (TOP_NONE, 0). A step of whole
        periods is up to half a period out on EVERY tick, 10 to 40 cents by the
        end of a row on high notes; one fine slide leaves half a period in all.
        Not while a glide waits to be paused: that needs the slot (settle_glides)."""
        if self.target is not None or abs(want - self.pitch) <= SLIDE_NEAR:
            return (TOP_NONE, 0)
        op, step = self.slide(want, 1, 0xFFF)
        return (op, 0xF000 | step) if step else (TOP_NONE, 0)

    def stops_at(self, way: list) -> int:
        """Where the tracker's slide runs into the shortest or longest period, goes
        there at its speed and stops, and Taud's E and F go on: the tick on which
        G should arrive there, or 0 where a slide over the whole row is nearer.
        `way` is the tracker's pitch on each of the row's ticks, the first
        included. G is as straight in pitch as the slide is in periods, but it
        stops; tick by tick it is nearer unless the limit comes late in the row."""
        end, ticks = way[-1], len(way) - 1
        here, there, dist = amiga_period(self.pitch), amiga_period(end), abs(end - self.pitch)
        arrives = way.index(end)
        speed = math.ceil(dist / arrives - 1e-9) if arrives else 0
        up = 1 if end > self.pitch else -1
        by_glide = sum(abs(self.pitch + up * min(speed * t, dist) - at) for t, at in enumerate(way))
        by_slide = sum(abs(amiga_pitch(here + (there - here) * t / ticks) - at) for t, at in enumerate(way))
        return arrives if by_glide < by_slide else 0

    def glide(self, goal: float, end: float, arrives: int, ticks: int,
              goes_on: bool, way: list = ()) -> tuple:
        """One row of a tone portamento: toward `goal`, standing at `end` when
        the row is over, there at slide tick `arrives` (0 = not in this row).
        `goes_on`: the next row slides on too. `way`: the tracker's pitch after
        each slide tick until it arrives, for a glide that goes there as it does
        (glide_speed). Returns (note to write or 0, G's argument)."""
        if ticks <= 0:
            return (0, 0)
        start, stop = self.pitch, goal if arrives else end
        dist = abs(stop - self.pitch)
        speed = math.ceil(dist / min(arrives, ticks) - 1e-9) if arrives else half_up(dist / ticks)
        if arrives and len(way) == arrives <= ticks:
            speed = glide_speed([abs(p - self.pitch) for p in way[:-1]] + [dist])
        speed = max(1, min(0xFFFF, speed))
        note = 0 if self.target == goal else goal
        travelled = min(speed * ticks, abs(goal - self.pitch))
        self.pitch = note_pitch(self.pitch + (travelled if goal > self.pitch else -travelled))
        self.target = None if self.pitch == note_pitch(goal) else goal
        self.running = self.target is not None and goes_on
        self.g = speed
        self.glided = GlidePass(start, goal, stop, ticks, goes_on, note, speed)
        return (note, speed)

    def rest(self, note: float, speed: int, ticks: int) -> None:
        """A row with a tone portamento and nowhere to go."""
        self.g = speed
        self.glided = GlidePass(note or self.pitch, note or None, note or self.pitch, ticks, True, note, speed)

    def run_retrig(self, every: int, ticks: int, load: int = None) -> tuple:
        """What Q with the interval `every` does over a row of `ticks` ticks
        (a row delay's repeats included): (the ticks it strikes on, where its
        countdown stands after them). The countdown is Impulse Tracker's: it
        goes on from the last row with a Q, and a note loads it at tick `load`
        (None = no note on the row), before which the row does nothing: a late
        note's S $Dx holds the Q back with it."""
        count, hits = self.retrig, set()
        for t in range(load or 0, ticks):
            if t == load:
                count = every
                continue
            count -= 1
            if count <= 0:
                count = every
                hits.add(t)
        return hits, count

    def fit_retrig(self, want, ticks: int, load: int = None, then: int = None) -> int:
        """The interval with which Q comes nearest to striking at the ticks
        `want`. A strike too many costs most, then one missing, then one at a
        tick beside its own: a roll at its own pace a tick late is nearer than
        one twice as fast. Between equals, the interval that leaves the
        countdown ready for tick `then` of the next row with a Q, then the
        plainest. 0 where leaving Q out comes nearer. Moves the countdown."""
        want, self.hits = set(want), set()
        first = min(want, default=0)
        plain = first - load if load is not None else min(
            (b - a for a, b in zip(sorted(want), sorted(want)[1:])), default=first)
        best = None
        for y in range(1, 16):
            hits, count = self.run_retrig(y, ticks, load)
            off = sum(min((abs(h - w) for h in hits), default=ticks) for w in want)
            miss = 2 * max(0, len(hits) - len(want)) + max(0, len(want) - len(hits)) + off / 2
            late = abs(count - 1 - then) if then is not None else 0
            key = (miss, late, y != plain, y)
            if best is None or key < best[0]:
                best = (key, count, hits)
        if best[0][0] > len(want):
            return 0
        self.retrig, self.hits = best[1:]
        return best[0][3]


def settle_retrigs(rows: list) -> None:
    """Q's intervals for one lane, over its rows in play order. A row is a dict:
    `ticks` (its length, a delay's repeats included), `load` (the tick its note
    is struck, None without one) and, where the source retriggers, `want` (the
    ticks it strikes on); each of those gets `every`, the interval (0 = write no
    Q). A row that strikes a note, has no Q and says `free` may get `every` too:
    a Q that strikes nothing there and only sets the countdown going for the
    first retrigger after it."""
    lane, last = TaudLane(), None
    for i, row in enumerate(rows):
        if 'want' not in row:
            if row['load'] == 0:
                last = row if row.get('free') else None
            continue
        want, load = set(row['want']), row['load']
        want.discard(load)
        then = next((min(r['want'], default=None) for r in rows[i + 1:]
                     if 'want' in r and r['load'] is None), None)
        if want and load is None and last is not None:
            first = min(want)
            if first + last['ticks'] <= 15 and lane.retrig != first + 1:
                last['every'], lane.retrig = first + last['ticks'], first + 1
        row['every'] = lane.fit_retrig(want, row['ticks'], load, then) if want else 0
        last = None


#: How far apart two levels of 0…255 may stand and be one volume of 0…64.
ROLL_NEAR = 2


def taud_roll(x: int, vol: int) -> int:
    """A note volume of 0…255 after one strike of Q $xy00 (the engine's
    te_apply_retrig_vol_mod)."""
    x &= 0xF
    if x in (0, 8):
        return vol
    if x in (6, 7, 0xE, 0xF):
        vol = {6: vol * 2 // 3, 7: vol // 2, 0xE: vol * 3 // 2, 0xF: vol * 2}[x]
    else:
        vol += 4 * ((1 << x - 9) if x > 8 else -(1 << x - 1))
    return max(0, min(VOL_MAX, vol))


def settle_roll_volumes(rows: list) -> dict:
    """What a roll leaves behind it, for one lane. A tracker's roll and the Q
    that stands in for it can end a row at different volumes: Q strikes once
    fewer (settle_retrigs), or rounds its two thirds another way. The next row
    whose volume column is free then says where the tracker stands, or the lane
    stays too loud until something else sets it. (So it does after a note cut
    that moves Taud's volume and not the tracker's: ScreamTracker 3's SCx.)

    `rows` in play order, those of a pattern loop as often as they are played,
    each a dict; levels are 0…255:

    - `key`: its cell;
    - `start`: the tracker's level once the row's first tick has set or finely
      slid it, before any strike;
    - `fine`: that fine slide, which Taud's cell makes too;
    - `said`: Taud's cell sets the level by itself;
    - `free`: its volume column can be made to say `start`;
    - `play`: Taud's level after the row, from its level at `start`.

    Returns {key: the level to say}. A cell played at several levels says none:
    the next one that can does."""
    starts, told = {}, {}
    for row in rows:
        starts.setdefault(row['key'], set()).add(row['start'])
    while True:
        level, more = None, False
        for row in rows:
            key = row['key']
            if level is None or row['said'] or key in told:
                level = row['start']
            else:
                level = max(0, min(VOL_MAX, level + row['fine']))
                if row['free'] and abs(level - row['start']) > ROLL_NEAR and len(starts[key]) == 1:
                    level = told[key] = row['start']
                    more = True
            level = row['play'](level)
        if not more:                # (one said in a loop's later pass is said in its first)
            return told


# ── A Taud cell in the making ────────────────────────────────────────────────

class LaneCell:
    """`fx` holds up to two (op, arg)."""
    __slots__ = ('note', 'inst', 'vol', 'pan', 'fx', 'glide', 'level')

    def __init__(self):
        self.note, self.inst, self.vol, self.pan, self.fx = NOTE_NOP, 0, COL_EMPTY, COL_EMPTY, []
        self.glide = None       # its tone portamento's GlidePass
        self.level = None       # its row for settle_roll_volumes

    def add(self, op: int, arg: int, front: bool = False) -> bool:
        if op == TOP_NONE:
            return True
        if len(self.fx) >= 2:
            return False
        self.fx.insert(0 if front else len(self.fx), (op, arg))
        return True


def rest_room(ops: list) -> bool:
    """Whether a cell with these (op, arg)s can hold the pause of a glide that
    rests there (or has it): not one that glides, nor one S $Dx holds back."""
    ops = [(op, arg) for op, arg in ops if op != TOP_NONE]
    return (TOP_Z, PLUMB_PAUSE) in ops or len(ops) < 2 and not any(
        op in (TOP_G, TOP_L) or op == TOP_S and arg >> 12 == 0xD for op, arg in ops)


def settle_glides(cells: list, walk: list, passes: dict, looped: set) -> tuple:
    """In place: what the lanes' own rows cannot say of a tone portamento.

    - One that a pattern loop plays several times is written for all of them and
      not for the first alone: as the period slide it is (period_slides), else
      fit_glides.
    - One that the tracker leaves short of its note is paused on the row after it
      (Z $D000), where Taud's would go on. Without room there, its last row's note
      becomes the pitch it stops at, and the next glide names the real one.

    `cells` is [cue][lane][row], as written the first time through; `walk` the
    rows in the order they are played, `passes` {(cue, lane, row): [(place in
    `walk`, the LaneCell of that time)]}, every row's. Returns (glides written for
    all their passes, glides paused, glides given a nearer note).

    (Nothing may read G's memory after a looped row, where another pass's speed
    may stand: play_through forgets it, and so no L is written.)"""
    def after(step, lane):
        if step + 1 >= len(walk):
            return None
        cue, row = walk[step + 1][:2]
        return cells[cue][lane][row]

    changed = paused = nearer = 0
    lanes = {}
    for (cue, lane, row), times in passes.items():
        for step, made in times:
            if made.glide is not None or made.note > NOTE_FASTFADE:
                lanes.setdefault(lane, []).append((step, (cue, row), made))
    for lane, rows in sorted(lanes.items()):
        if not any(made.glide is not None for *_, made in rows):
            continue
        rows.sort(key=lambda r: r[0])
        slides, fits = {}, {}
        if any(key in looped and made.glide is not None for _, key, made in rows):
            slides = period_slides([(step, key, made.glide) for step, key, made in rows], looped)
            fx = {key: cells[key[0]][lane][key[1]].fx for key in slides}
            if any(not f or f[0][0] != TOP_G and (f[0][0] != TOP_L or len(f) > 1) for f in fx.values()):
                slides = {}
            for key, by in slides.items():
                cell = cells[key[0]][lane][key[1]]
                cell.note = NOTE_NOP
                slide = (TOP_F if by > 0 else TOP_E, abs(by))
                beside = (TOP_D, fx[key][0][1]) if fx[key][0][0] == TOP_L else (fx[key] + [(TOP_NONE, 0)])[1]
                # (Beside an instrument number alone, a slide in the first slot strikes a note.)
                cell.fx = [beside, slide] if cell.inst else [slide] + [beside] * (beside[0] != TOP_NONE)
            changed += len(slides)

            written, rests, struck, played = {}, {}, set(), []
            for step, key, made in rows:
                cell, p = cells[key[0]][lane][key[1]], None if key in slides else made.glide
                played.append((step, key, p))   # (after a period slide the lane is where the tracker's is)
                speeds = [arg for op, arg in cell.fx if op == TOP_G]
                if key not in looped or key in slides:
                    continue
                if p is not None and (speeds or len(cell.fx) < 2):
                    written.setdefault(key, (cell.note, speeds[0] if speeds else p.speed, True))
                    follows = after(step, lane)
                    rests[key] = rests.get(key, True) and (p.goes_on or follows is None or rest_room(follows.fx))
                elif made.note > NOTE_FASTFADE:
                    struck.add(key)
            written = {key: (note, speed, rests[key]) for key, (note, speed, _) in written.items()}
            fits = fit_glides(played, written, struck, rests) if written else {}
            for key, (note, speed, pause) in fits.items():
                if (note, speed) == written[key][:2]:
                    continue
                changed += 1
                cell = cells[key[0]][lane][key[1]]
                cell.note = note_pitch(note) if note else cell.note
                at = next((k for k, (op, _) in enumerate(cell.fx) if op == TOP_G), None)
                if at is None:
                    cell.add(TOP_G, speed, front=True)
                else:
                    cell.fx[at] = (TOP_G, speed)

        astray = False                  # Taud's lane has a nearer note for its target
        for step, key, made in rows:
            p, cell = made.glide, cells[key[0]][lane][key[1]]
            if p is None or key in slides:
                astray = False
                continue
            if p.goal is None:
                continue
            if astray and cell.note == NOTE_NOP and any(op in (TOP_G, TOP_L) for op, _ in cell.fx):
                cell.note = note_pitch(p.goal)
            astray = False
            follows = after(step, lane)
            if p.goes_on or follows is None or abs(p.goal - p.end) < 1 or key in fits and not fits[key][2]:
                continue
            if rest_room(follows.fx):
                if (TOP_Z, PLUMB_PAUSE) not in follows.fx:
                    follows.add(TOP_Z, PLUMB_PAUSE)
                    paused += 1
            elif key not in looped:
                cell.note, astray = note_pitch(p.end), True
                nearer += 1
    return changed, paused, nearer


def looped_rows(walk: list) -> set:
    """The (cue, row)s of a walk that it plays more than once."""
    seen, twice = set(), set()
    for cue, row, *_ in walk:
        (twice if (cue, row) in seen else seen).add((cue, row))
    return twice


def pack_lane(rows: list, default_pan: int = None) -> bytes:
    """One lane's pattern from its LaneCells. A plain trigger's volume is the
    instrument's own (Default Note Volume, byte 196), so the volume column is
    written only where the module says something."""
    out = blank_pattern()
    for r, c in enumerate(rows):
        if c is None:
            continue
        pan = c.pan if c.pan != COL_EMPTY or r or default_pan is None else pcol_set(default_pan)
        (op, arg), (op2, arg2) = (c.fx + [(TOP_NONE, 0)] * 2)[:2]
        if c.inst and c.note == NOTE_NOP and op in (TOP_E, TOP_F) and op2 not in (TOP_E, TOP_F, TOP_G, TOP_L):
            # Beside a number alone a slide in the first slot strikes the note again.
            (op, arg), (op2, arg2) = (op2, arg2), (op, arg)
        put_cell(out, r, note=c.note, inst=c.inst, vol=c.vol, pan=pan,
                 fx=op, arg=arg, fx2=op2, arg2=arg2)
    return bytes(out)


# The engine's Amiga mode: period 428 at C4 (tables.c).
def amiga_period(pitch: float) -> float:
    return 428.0 * 2.0 ** (-(pitch - TAUD_C4) / 4096.0)


def amiga_pitch(period: float) -> float:
    return TAUD_C4 + 4096.0 * math.log2(428.0 / period)


def lfo_speed_byte(nibble: int, moving: int, ticks: int) -> int:
    """A tracker's 4-bit vibrato or tremolo speed as H's or R's byte. Taud's
    oscillator moves on every tick, as Impulse Tracker's does; ProTracker's,
    ScreamTracker's, FastTracker's and Old Effects' stand still on a row's
    first, so the byte (17 for each of theirs) is scaled to the ticks theirs
    moves on. The shapes then go by at the same pace, Taud's a step or two
    ahead: that is by design (TAUD_CONVERSION_NOTES.md §1.12)."""
    if nibble == 0 or moving <= 0:
        return 0
    return max(1, min(255, half_up(17 * nibble * moving / ticks)))


def global_slide_args(steps: int, fine: bool) -> list:
    """W's arguments (their high bytes) for a slide of `steps` of Taud's 255
    global volume steps, + = up, on every tick but a row's first, or `fine`:
    once. One W moves 15 at most (a fine one down 14), so a wide slide is
    several: each lane's W counts, whichever lane it is on."""
    out, left = [], abs(steps)
    while left:
        n = min(left, 14 if fine and steps < 0 else 15)
        left -= n
        if fine:
            out.append((n << 4 | 0xF) if steps > 0 else (0xF0 | n))
        else:
            out.append(n << 4 if steps > 0 else n)
    return out


def place_global_slides(patterns: list, lanes, slide_of, free, effect: int) -> tuple:
    """In place: every global volume slide of a tracker's as W's argument, in
    `effect`. `patterns` is [(grid, rows)] in play order, `slide_of(lane, cell)`
    a row's own slide as (steps of Taud's, fine), or None where the cell has
    none. What one W cannot move goes to lanes that `free(cell)` says have no
    effect on that row. Returns (slides, those left short of room)."""
    n = short = 0
    for grid, rows in patterns:
        here = [ch for ch in lanes if ch < len(grid)]
        for r in range(rows):
            rest = []
            for ch in here:
                cell = grid[ch][r]
                slide = slide_of(ch, cell)
                if slide is None:
                    continue
                args = global_slide_args(*slide)
                cell.effect, cell.effect_arg = (effect, args[0]) if args else (0, 0)
                rest += args[1:]
                n += 1
            for ch in here if rest else ():
                if rest and free(grid[ch][r]):
                    grid[ch][r].effect, grid[ch][r].effect_arg = effect, rest.pop(0)
            short += bool(rest)
    return n, short


def it_panbrello_arg(arg: int, random: bool = False) -> int:
    """Impulse Tracker's Yxy as Y's argument. Its oscillator moves x of 256
    steps a tick, a quarter of its vibrato's pace, and swings 2y of the pan's
    64 to each side (IT_M_EFF.INC InitCommandY, CommandY); Y's peak is 127/128
    of 255 for each of depth. With the `random` shape (S53) x is how many
    ticks a value is held, as Y's speed byte is with it."""
    x, y = arg >> 4 & 0xF, arg & 0xF
    return (x if random else half_up(17 * x / 4)) << 8 | 8 * y


def period_depth(swing: float, period: float) -> int:
    """H's depth for a vibrato that swings `swing` periods to each side of a
    note at `period` (same scale): H's peak is 127/64 note-word units for each
    of depth, wherever the note is. Over 255 only a wide one says it."""
    if swing <= 0 or period <= 0:
        return 0
    units = 4096.0 / math.log(2) * swing / period
    return max(1, half_up(units * 64 / 127))


# S $3xyy's bit 6: H, U and K swing four times as far on the lane, until the
# next S $3x. For what H's 255 (1.5 semitones) cannot reach.
LFO_S_WIDE = 0x40


def wide_depth(depth: int) -> tuple:
    """(H's byte, the S $3x bit) for a depth in H's units, of any size."""
    return (depth, 0) if depth <= 255 else (depth_byte(depth, LFO_S_WIDE), LFO_S_WIDE)


def depth_byte(depth: int, wide: int) -> int:
    """H's byte for a depth in its units, on a lane that is wide or not."""
    return min(255, max(1, half_up(depth / 4)) if wide and depth else depth)


def wave_beside(cell, lane, wave_arg: int, depth: int) -> None:
    """The S $3x beside a LaneCell's vibrato, `depth` in H's units, and with it
    the byte its H or U holds. With no slot for the S the lane stays as wide as
    it was, and the byte says what it can there."""
    byte, wide = wide_depth(depth) if depth else (0, lane.wide)
    if cell.add(TOP_S, wave_arg | wide):
        lane.wide = wide
    else:
        byte = depth_byte(depth, lane.wide)
    cell.fx = [(op, arg & 0xFF00 | byte) if op in (TOP_H, TOP_U) else (op, arg) for op, arg in cell.fx]


def arpeggio_slots(x: float, y: float) -> tuple:
    """A tracker's semitone arpeggio as J's extended form, ((op, arg), (op,
    arg)): two sixteen-bit offsets, J's own and the paired `:`'s, each to a
    note-word unit (0.3 cents) where the plain form's bytes are 75 cents apart,
    and signed (FastTracker 2's and ProTracker's can lie below the note). An
    offset of 0 would recall the last one, so none is written as 1."""
    def units(semitones):
        return (max(-0x8000, min(0x7FFF, half_up(semitones * 4096 / 12))) or 1) & 0xFFFF
    return ((TOP_J, units(x)), (TOP_COLON, units(y)))


def arpeggio_bytes(x: float, y: float) -> int:
    """The same in J's plain form, for a cell with one slot left: two bytes, 75
    cents apart, that only go up. A note below becomes the one of its name
    above. 0 where neither moves (J $0000 is the last one again)."""
    a, b = (min(255, half_up((s if s >= 0 else s % 12) * 4 / 3)) for s in (x, y))
    return a << 8 | b


def add_arpeggio(cell, x: float, y: float) -> None:
    """An arpeggio of `x` and `y` semitones in a LaneCell: exact where both of
    its slots are free."""
    if not cell.fx:
        for op, arg in arpeggio_slots(x, y):
            cell.add(op, arg)
    elif arpeggio_bytes(x, y):
        cell.add(TOP_J, arpeggio_bytes(x, y))


def pcol_set(az, el=0) -> tuple:
    return (SEL_SET, int(az) & 0x1FF, int(el))


def pcol_fine(delta) -> tuple:
    """A one-shot pan delta (azimuth units, + = right); 0 is the empty column."""
    m = min(0xFF, abs(int(delta)))
    if m == 0:
        return COL_EMPTY
    return (SEL_FINE, m | (0x100 if delta > 0 else 0))


def note_pitch(exact) -> float:
    """An exact pitch (4096-TET units, fractions welcome) as the wide cell holds
    it: to the nearest sixteenth, half up, as the app's fine tables round
    (pitchtables.js quantiseNote). A sentinel word below $20 passes as is."""
    if exact < 0x20:
        return int(exact)
    return max(0x20, min(0xFFFF + 15 / 16, half_up(exact * 16) / 16))


def put_cell(out, row: int, note=0, inst: int = 0, vol=COL_EMPTY, pan=COL_EMPTY,
             fx: int = 0, arg: int = 0, fx2: int = 0, arg2: int = 0) -> None:
    """Write one wide cell at `row` of the pattern buffer `out`."""
    base = row * CELL_BYTES
    if note >= 0x20:
        pitch = max(0x200, min(0xFFFFF, half_up(note * 16)))
        word, fine = pitch >> 4, pitch & 0xF
    else:
        word, fine = int(note) & 0xFFFF, 0
    vsel, vval = vol[0], vol[1]
    psel, paz = pan[0], pan[1]
    pel = pan[2] if len(pan) > 2 and psel == SEL_SET else 0
    struct.pack_into('<H', out, base, word)
    out[base + 2] = inst & 0xFF
    out[base + 3] = int(vval) & 0xFF
    out[base + 4] = int(paz) & 0xFF
    out[base + 5] = fx & 0xFF
    struct.pack_into('<H', out, base + 6, arg & 0xFFFF)
    out[base + 8] = (((int(paz) >> 8) & 1) << 7) | ((vsel & 7) << 4) | (psel & 0xF)
    out[base + 9] = int(pel) & 0xFF
    out[base + 10] = fx2 & 0xFF
    struct.pack_into('<H', out, base + 11, arg2 & 0xFFFF)
    out[base + 13] = fine << 4
    out[base + 14] = 0
    out[base + 15] = 0


def blank_pattern() -> bytearray:
    """A pattern of empty cells: both columns FINE by 0 (byte 8 = $33)."""
    out = bytearray(PATTERN_BYTES)
    for r in range(PATTERN_ROWS):
        out[r * CELL_BYTES + 8] = 0x33
    return out


# Readers, for the passes that walk finished pattern bytes.
def cell_word(b, base) -> int:
    return b[base] | (b[base + 1] << 8)


def cell_fx(b, base, slot: int = 1) -> int:
    return b[base + (5 if slot == 1 else 10)]


def cell_arg(b, base, slot: int = 1) -> int:
    o = base + (6 if slot == 1 else 11)
    return b[o] | (b[o + 1] << 8)


def set_cell_arg(b, base, value: int, slot: int = 1) -> None:
    struct.pack_into('<H', b, base + (6 if slot == 1 else 11), value & 0xFFFF)


def cell_vol_sel(b, base) -> int:
    return (b[base + 8] >> 4) & 7


def cell_pan_sel(b, base) -> int:
    return b[base + 8] & 0xF

# 12-TET semitone → Taud J-arpeggio byte (high byte of pitch delta).
# byte = round(semitone * 4096 / 12 / 256) = round(semitone * 4 / 3).
# ── LFO waveforms (S $3x/$4x/$5x, an instrument's auto-vibrato) ─────────────
# The engine's LFO_WAVE codes (engine spec §6.2; core/engine/inst.js LFO_WAVE):
# a shape, plus LFO_HALF to start it half a cycle on — the sine down first, a
# ramp from the middle line, a square from the trough.
LFO_SINE = 0
LFO_RAMP_DOWN = 1          # from the crest
LFO_SQUARE = 2             # up first, both sides of the note
LFO_RANDOM = 3
LFO_RAMP_UP = 4            # from the trough
LFO_SQUARE_UP = 5          # up for half a cycle, then the note (Impulse Tracker's)
LFO_SQUARE_DOWN = 6        # down for half a cycle, then the note (Scream Tracker 3's)
LFO_SMOOTH_RANDOM = 7      # a fresh target each half cycle, eased into
LFO_HALF = 8


def lfo_s_arg(sub: int, wave: int, keep: bool = False) -> int:
    """The S argument that selects LFO waveform `wave` for S $3 (vibrato),
    $4 (tremolo) or $5 (panbrello): the nibble's low bits the shape (bit 3 the
    second set: ramp up, square up only, square down only, smooth random),
    bit 2 `keep` (the phase carries over a new note), the low byte's bit 7
    LFO_HALF."""
    shape = wave & 7
    x = shape if shape <= 3 else 4 + shape   # ramp up $8 … smooth random $B
    half = 0x80 if (wave & LFO_HALF) and shape not in (LFO_RANDOM, LFO_SMOOTH_RANDOM) else 0
    return (sub << 12) | ((x | (4 if keep else 0)) << 8) | half


def inst_flag_vib_wave(wave: int) -> int:
    """Byte 186's auto-vibrato waveform bits for `wave`: bits 2…4 the shape,
    bit 7 LFO_HALF. OR them into the NNA and retrigger bits."""
    return ((wave & 7) << 2) | ((wave & LFO_HALF) << 4)


class TremoloRamp:
    """Which of Taud's ramps a 7xy plays under E71, row by row (mod2taud, xm2taud).

    ProTracker's ramp climbs from the volume for half its cycle and falls from
    the volume for the other; and it reads the VIBRATO's position where it means
    its own (mt_tre_rampdown, ProTracker_v1.1b_CIA.s:837; FastTracker 2 took it
    over, FT2.EXE cs:0D61, heard in 2.09: TremoloVibrato.xm), so both halves
    run backwards while the vibrato stands past half its cycle, where the last
    4xy may have left it. Each half is one of Taud's two ramps, up from the
    middle line or down from the crest: a row says the one that comes nearer to
    the tracker's over its ticks, Taud's oscillator being where it is by then."""
    UP, DOWN = LFO_RAMP_UP | LFO_HALF, LFO_RAMP_DOWN

    def __init__(self):
        self.vib = self.trem = 0        # n_vibratopos, n_tremolopos
        self.lane = 0                   # Taud's phase, 0…1087
        self.held = 0                   # what the tracker's tremolo last added

    def restart(self, vibrato: bool, tremolo: bool) -> None:
        if vibrato:
            self.vib = 0
        if tremolo:
            self.trem = self.lane = self.held = 0

    def shake(self, speed: int, moving: int) -> None:
        """A vibrato of `speed` (4xy's x) on a row's `moving` ticks."""
        self.vib = self.vib + 4 * speed * moving & 0xFF

    def row(self, speed: int, moving: int, ticks: int, vibrato: int = 0) -> int:
        """One row of a tremolo of `speed`, `vibrato` the speed of one beside it:
        the LFO code."""
        byte, off = lfo_speed_byte(speed, moving, ticks), {self.UP: 0, self.DOWN: 0}
        for tick in range(ticks):
            if tick >= ticks - moving:
                up = (self.trem >> 2 & 0x1F) << 3
                up = up ^ 0xFF if self.vib >= 128 else up
                self.held = -up if self.trem >= 128 else up
                self.trem = self.trem + 4 * speed & 0xFF
                self.vib = self.vib + 4 * vibrato & 0xFF
            self.lane = (self.lane + byte) % 1088
            i = self.lane // 17
            off[self.UP] += abs(2 * (((i + 32 & 63) << 2) - 127) - self.held)
            off[self.DOWN] += abs(2 * (127 - (i << 2)) - self.held)
        return min(off, key=off.get)


J_SEMI_TABLE = [0x00, 0x01, 0x03, 0x04, 0x05, 0x07, 0x08, 0x09,
                0x0B, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 0x13, 0x14]

# Effect-letter indices (1-based; A=1..Z=26). Shared by s3m2taud and it2taud.
EFF_A = 1;  EFF_B = 2;  EFF_C = 3;  EFF_D = 4;  EFF_E = 5
EFF_F = 6;  EFF_G = 7;  EFF_H = 8;  EFF_I = 9;  EFF_J = 10
EFF_K = 11; EFF_L = 12; EFF_M = 13; EFF_N = 14; EFF_O = 15
EFF_P = 16; EFF_Q = 17; EFF_R = 18; EFF_S = 19; EFF_T = 20
EFF_U = 21; EFF_V = 22; EFF_W = 23; EFF_X = 24; EFF_Y = 25
EFF_Z = 26


# ── Envelope offset minifloat ────────────────────────────────────────────────
#
# Mirror of tsvm_core/.../ThreeFiveMinifloat.kt — used by every *2taud
# converter that emits envelope nodes. 3.5 unsigned minifloat (3-bit exponent
# + 5-bit mantissa) rebiased so the smallest non-zero step is 1/256 s ≈ 3.91
# ms and the maximum is 15.75 s. The previous bias (1/32-step, max 126 s)
# under-resolved single-tick deltas at typical tracker BPMs. Every value here
# is the original LUT divided by 8.

MINUFLOAT_LUT = (
    0.0, 0.00390625, 0.0078125, 0.01171875, 0.015625, 0.01953125, 0.0234375, 0.02734375,
    0.03125, 0.03515625, 0.0390625, 0.04296875, 0.046875, 0.05078125, 0.0546875, 0.05859375,
    0.0625, 0.06640625, 0.0703125, 0.07421875, 0.078125, 0.08203125, 0.0859375, 0.08984375,
    0.09375, 0.09765625, 0.1015625, 0.10546875, 0.109375, 0.11328125, 0.1171875, 0.12109375,
    0.125, 0.12890625, 0.1328125, 0.13671875, 0.140625, 0.14453125, 0.1484375, 0.15234375,
    0.15625, 0.16015625, 0.1640625, 0.16796875, 0.171875, 0.17578125, 0.1796875, 0.18359375,
    0.1875, 0.19140625, 0.1953125, 0.19921875, 0.203125, 0.20703125, 0.2109375, 0.21484375,
    0.21875, 0.22265625, 0.2265625, 0.23046875, 0.234375, 0.23828125, 0.2421875, 0.24609375,
    0.25, 0.2578125, 0.265625, 0.2734375, 0.28125, 0.2890625, 0.296875, 0.3046875,
    0.3125, 0.3203125, 0.328125, 0.3359375, 0.34375, 0.3515625, 0.359375, 0.3671875,
    0.375, 0.3828125, 0.390625, 0.3984375, 0.40625, 0.4140625, 0.421875, 0.4296875,
    0.4375, 0.4453125, 0.453125, 0.4609375, 0.46875, 0.4765625, 0.484375, 0.4921875,
    0.5, 0.515625, 0.53125, 0.546875, 0.5625, 0.578125, 0.59375, 0.609375,
    0.625, 0.640625, 0.65625, 0.671875, 0.6875, 0.703125, 0.71875, 0.734375,
    0.75, 0.765625, 0.78125, 0.796875, 0.8125, 0.828125, 0.84375, 0.859375,
    0.875, 0.890625, 0.90625, 0.921875, 0.9375, 0.953125, 0.96875, 0.984375,
    1.0, 1.03125, 1.0625, 1.09375, 1.125, 1.15625, 1.1875, 1.21875,
    1.25, 1.28125, 1.3125, 1.34375, 1.375, 1.40625, 1.4375, 1.46875,
    1.5, 1.53125, 1.5625, 1.59375, 1.625, 1.65625, 1.6875, 1.71875,
    1.75, 1.78125, 1.8125, 1.84375, 1.875, 1.90625, 1.9375, 1.96875,
    2.0, 2.0625, 2.125, 2.1875, 2.25, 2.3125, 2.375, 2.4375,
    2.5, 2.5625, 2.625, 2.6875, 2.75, 2.8125, 2.875, 2.9375,
    3.0, 3.0625, 3.125, 3.1875, 3.25, 3.3125, 3.375, 3.4375,
    3.5, 3.5625, 3.625, 3.6875, 3.75, 3.8125, 3.875, 3.9375,
    4.0, 4.125, 4.25, 4.375, 4.5, 4.625, 4.75, 4.875,
    5.0, 5.125, 5.25, 5.375, 5.5, 5.625, 5.75, 5.875,
    6.0, 6.125, 6.25, 6.375, 6.5, 6.625, 6.75, 6.875,
    7.0, 7.125, 7.25, 7.375, 7.5, 7.625, 7.75, 7.875,
    8.0, 8.25, 8.5, 8.75, 9.0, 9.25, 9.5, 9.75,
    10.0, 10.25, 10.5, 10.75, 11.0, 11.25, 11.5, 11.75,
    12.0, 12.25, 12.5, 12.75, 13.0, 13.25, 13.5, 13.75,
    14.0, 14.25, 14.5, 14.75, 15.0, 15.25, 15.5, 15.75,
)


def nearest_minifloat(sec: float) -> int:
    """Return the ThreeFiveMiniUfloat index (0..255) for the LUT entry nearest to `sec`."""
    if sec <= 0.0:
        return 0
    if sec >= MINUFLOAT_LUT[-1]:
        return 255
    lo, hi = 0, len(MINUFLOAT_LUT) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if MINUFLOAT_LUT[mid] < sec:
            lo = mid + 1
        else:
            hi = mid
    if lo > 0 and abs(MINUFLOAT_LUT[lo - 1] - sec) < abs(MINUFLOAT_LUT[lo] - sec):
        return lo - 1
    return lo


def envelope_offsets(frames: list, ticks_per_sec: float, starts=()) -> list:
    """The minifloat from each envelope node to the next, for nodes at the given
    ticks of the song's clock (the last one's is 0).

    A tracker's node takes effect on its tick, and Taud's playhead gives a
    node's value on the first tick at or past it (engine spec §7.1). So a node
    must come out at its tick or less than one before it: rounded to the
    nearest step instead, one that lands a hair late is a whole tick late. What
    a node is early by is carried to the next, except into one a loop goes back
    to (`starts`), where the playhead stands on the node itself."""
    out, carry = [], 0.0
    for k in range(len(frames) - 1):
        ticks = frames[k + 1] - frames[k]
        if k in starts:
            carry = 0.0
        if ticks <= 0:
            out.append(0)
            continue
        want = (carry + ticks - 1e-3) / ticks_per_sec
        i = bisect.bisect_right(MINUFLOAT_LUT, want) - 1
        if i < 1 or (carry + ticks) - MINUFLOAT_LUT[i] * ticks_per_sec >= 1.0:
            i = max(1, nearest_minifloat(want))     # the steps are wider than a tick here
        out.append(i)
        carry = min(0.999, max(0.0, carry + ticks - MINUFLOAT_LUT[i] * ticks_per_sec))
    return out + [0]


# ── Helpers ──────────────────────────────────────────────────────────────────

def d_arg_to_col(arg: int, pan: bool = False):
    """Convert a two-nibble D-style vol/pan slide arg into a column override,
    in the wide cell's units (see the wide cell above): a volume step is the
    tracker's ×4, a pan step an azimuth step as it stands.

    Returns the column or None for no-op. The volume column treats selector 1
    as up / 2 as down; the pan column reuses 1 = right, 2 = left. Both nibbles
    non-zero (and neither $F) is ambiguous; ST3/PT/IT all prefer up.
    """
    if arg == 0:
        return None
    hi = (arg >> 4) & 0xF
    lo = arg & 0xF
    if hi == 0xF and lo > 0:                       # fine slide down / left
        return pcol_fine(-lo) if pan else vcol_fine64(-lo)
    if lo == 0xF and hi > 0:                       # fine slide up / right
        return pcol_fine(hi) if pan else vcol_fine64(hi)
    step = (lambda x: x) if pan else vol_step64
    if hi > 0 and lo == 0:
        return (SEL_UP, step(hi))
    if lo > 0 and hi == 0:
        return (SEL_DOWN, step(lo))
    return (SEL_UP, step(hi))



def dnv_from_volume64(volume: int) -> int:
    """A tracker's 0…64 default volume as Default Note Volume (instrument byte
    196, an Ixmp patch's DNV). DNV 0 is the "not stated" sentinel — the base
    record reads it as full volume, a patch as "inherit the base's" — so a
    source volume of 0 becomes DNV 1, which the engine rounds to note volume 0
    (trigger.js rowVolumeFromDefault: (1 × 63 + 127) ÷ 255 = 0). Every other
    volume maps as it always did, round(v × 255 ÷ 64), which never lands on 0.
    """
    v = max(0, min(64, volume))
    return 1 if v == 0 else min(0xFF, round(v * 255 / 64))

def pt_slide_nibbles(xy: int) -> int:
    """The volume-slide byte of a ProTracker / FastTracker 2 `Axy`, `5xy` or
    `6xy` with only the nibble that acts kept: the up nibble whenever it is set
    (the trackers' rule), else the down one. Taud's D, K and L take
    ScreamTracker's rule instead — with both set, DOWN wins (K and L) or
    nothing moves (D) — so a byte with both nibbles set must not cross as is."""
    up = (xy >> 4) & 0xF
    return (up << 4) if up else (xy & 0xF)

def min_nibble14(xy: int) -> int:
    """A volume slide's byte with 15 made 14: Taud's D, K and L take a slide by
    15 on the row's first tick as well, as Impulse Tracker does."""
    return {0xF0: 0xE0, 0x0F: 0x0E}.get(xy, xy)


def pt_volume_slide(arg: int) -> tuple:
    """ProTracker / FastTracker 2 `Axy` (volume slide) → (taud_op, arg16,
    vol_override, pan_override), the shape encode_effect returns.

    The two trackers read Axy alike and NOT as ScreamTracker reads Dxy: the up
    nibble wins whenever it is set (`A35` slides up 3), and an $F nibble is an
    ordinary speed of 15, never a fine slide (fine slides are EAx / EBx).
    Taud's D takes Impulse Tracker's reading — D $Fx00 and D $xF00 are fine
    slides, both nibbles set slides neither way, and a slide by 15 acts on the
    row's first tick too, where these trackers rest — so the arg is reduced to
    the one nibble that acts, and a slide by 15 goes to the volume column
    instead, which rests on that tick.
    """
    xy = pt_slide_nibbles(arg)
    if xy in (0xF0, 0x0F):
        return (TOP_NONE, 0, vcol_slide(15 if xy == 0xF0 else -15), None)
    if xy:
        return (TOP_D, xy << 8, None, None)
    return (TOP_NONE, 0, None, None)

_CELL_COPIERS = {}

def _cell_copier(cls):
    """f(cell) -> a copy of a cell of the class `cls`, slot by slot."""
    f = _CELL_COPIERS.get(cls)
    if f is None:
        ns = {'new': cls.__new__, 'cls': cls}
        exec("def copy_cell(c):\n    n = new(cls)\n"
             + ''.join(f"    n.{s} = c.{s}\n" for s in cls.__slots__) + "    return n\n", ns)
        f = _CELL_COPIERS[cls] = ns['copy_cell']
    return f


def copy_cells(x):
    """A private copy of a pattern, or of lists or tuples of patterns: every
    list and every cell its own. What copy.deepcopy does, some fifteen times
    faster, for cells whose class names all its slots, sets each of them and
    keeps nothing in one that is changed in place (numbers, strings, None,
    tuples of those) — the *Row classes of the compilers."""
    if not isinstance(x, (list, tuple)):
        return x
    if x and hasattr(type(x[0]), '__slots__') and not isinstance(x[0], (list, tuple)):
        return [_cell_copier(type(x[0]))(c) for c in x]
    return type(x)([copy_cells(y) for y in x])


_SINC_TABLE_CACHE = {}
_KAISER_BETA = 8.0          # ~-70 dB stop-band, near-flat pass-band to the corner

def _bessel_i0(x: float) -> float:
    """Modified Bessel function of the first kind, order 0 (for the Kaiser window)."""
    s = 1.0
    t = 1.0
    k = 1
    while True:
        t *= (x * x) / (4.0 * k * k)
        s += t
        if t < 1e-12 * s:
            return s
        k += 1

_KAISER_CACHE = {}

def _kaiser_window(half_width: int, phases: int) -> list:
    """The Kaiser window over [-half_width, +half_width] at every tap of every
    phase of _windowed_sinc_table: the same for every cutoff."""
    key = (half_width, phases)
    window = _KAISER_CACHE.get(key)
    if window is None:
        inv_i0 = 1.0 / _bessel_i0(_KAISER_BETA)
        window = _KAISER_CACHE[key] = []
        for p in range(phases):
            row = []
            for k in range(2 * half_width):
                r = (k - (half_width - 1) - p / phases) / half_width    # -1..1
                row.append(_bessel_i0(_KAISER_BETA * math.sqrt(max(0.0, 1.0 - r * r))) * inv_i0)
            window.append(row)
    return window


def _windowed_sinc_table(cutoff: float, half_width: int, phases: int):
    """Precompute a polyphase Kaiser-windowed-sinc kernel.

    `cutoff` is the low-pass corner in cycles/input-sample (<= 0.5); for a
    downsample it is half the TARGET rate so the kernel doubles as the
    anti-alias filter. Each of `phases` sub-sample positions gets a row of
    `2*half_width` taps, DC-normalised to unity gain so a constant signal
    (e.g. the u8 128 silence bias, or any DC offset) passes through unchanged.
    Cached: the same (cutoff, width, phases) recurs across a whole sample pool.
    Keyed by the exact cutoff, so a table depends on its arguments alone and
    not on which sample came first (core/format/samplefit.js builds the same).
    """
    key = (cutoff, half_width, phases)
    cached = _SINC_TABLE_CACHE.get(key)
    if cached is not None:
        return cached
    n_taps = 2 * half_width
    window = _kaiser_window(half_width, phases)
    table  = []
    for p in range(phases):
        frac = p / phases
        win  = window[p]
        row  = [0.0] * n_taps
        s    = 0.0
        for k in range(n_taps):
            t = k - (half_width - 1)            # tap index relative to left sample
            x = t - frac                        # distance from the output position
            a = 2.0 * cutoff * x
            sinc = 1.0 if a == 0.0 else math.sin(math.pi * a) / (math.pi * a)
            c = sinc * win[k]
            row[k] = c
            s += c
        inv = 1.0 / s if s else 1.0
        table.append([c * inv for c in row])
    _SINC_TABLE_CACHE[key] = table
    return table


_NUMPY_FROM = 40000         # output frames that repay numpy's import (a tenth of a second)

def _numpy_for(n_out: int):
    """numpy, for a resample of `n_out` frames: when a script has it loaded
    already, or when the resample is long enough to load it for. None where
    there is no numpy (the compilers need none: the loop below gives the same
    bytes)."""
    np = sys.modules.get('numpy')
    if np is None and n_out >= _NUMPY_FROM:
        try:
            import numpy as np
        except ImportError:
            pass
    return np


def _resample_np(np, held: bytes, table: list, n_out: int, inv_ratio: float) -> bytes:
    """resample_bandlimited's loop, a block of output frames at a time. The
    products are added tap by tap in the loop's order, in binary64, so the
    sums are the same to the bit."""
    held  = np.frombuffer(held, dtype=np.uint8).astype(np.float64)
    table = np.array(table, dtype=np.float64)
    phases, n_taps = table.shape
    out = []
    for at in range(0, n_out, 1 << 16):
        src  = np.arange(at, min(n_out, at + (1 << 16)), dtype=np.float64) * inv_ratio
        i0   = src.astype(np.int64)
        rows = table[((src - i0) * phases).astype(np.int64) & (phases - 1)]
        acc  = np.zeros(len(src))
        for k in range(n_taps):
            acc += held[i0 + 1 + k] * rows[:, k]
        out.append(np.clip((acc + 0.5).astype(np.int64), 0, 255).astype(np.uint8).tobytes())
    return b''.join(out)


_DOT_PRODUCTS = {}

def _dot_product(n: int):
    """f(xs, ys) -> xs[0]*ys[0] + xs[1]*ys[1] + … of `n` terms, added from the
    left, written out with both in locals: three times as fast as a loop.
    (Python's sum() and math.sumprod() round differently.)"""
    f = _DOT_PRODUCTS.get(n)
    if f is None:
        xs, ys = [f'x{k}' for k in range(n)], [f'y{k}' for k in range(n)]
        ns = {}
        exec(f"def dot(xs, ys):\n"
             f"    {', '.join(xs)}, = xs\n"
             f"    {', '.join(ys)}, = ys\n"
             f"    return {' + '.join(f'{x} * {y}' for x, y in zip(xs, ys))}\n", ns)
        f = _DOT_PRODUCTS[n] = ns['dot']
    return f


def resample_bandlimited(data: bytes, ratio: float) -> bytes:
    """Resample u8 bytes by `ratio` (< 1 = downsample) with a band-limited
    windowed-sinc kernel.

    Replaces the old linear interpolator, whose triangular kernel has a sinc^2
    response that rolled off the top octave (~3.4 dB @ 15 kHz, worse near the
    source Nyquist) and audibly muffled bright percussion and any SF2 sample
    downsampled to the 65535-frame / 32 kHz fit — e.g. the GeneralUser-GS open
    hi-hat, ~3.6% spectral-centroid loss on a single pass, compounding on the
    sub-32 kHz fit and 8 MB-pool re-resample paths. The windowed sinc stays
    flat to the post-resample Nyquist and anti-aliases on the way down (cutoff
    follows `ratio`). DC-normalised so the u8 128 bias is preserved; output is
    CLAMPED (not wrapped like the old `& 0xFF`) because sinc ringing can
    overshoot 0..255.
    """
    if not data or ratio == 1.0:
        return data
    n_in  = len(data)
    n_out = max(1, int(n_in * ratio))
    cutoff = 0.5 * min(1.0, ratio)              # anti-alias corner (== target Nyquist)
    # More taps when downsampling so the (wider) sinc keeps the same lobe count and the
    # stop-band stays steep at the lower corner. 16 half-taps at unity matches a scipy
    # polyphase resample to within ~0.3% spectral centroid; capped for the rare 8 MB pass.
    half_width = max(8, min(24, round(12.0 / min(1.0, ratio))))
    PHASES = 512                                # power of two → cheap phase index
    table  = _windowed_sinc_table(cutoff, half_width, PHASES)
    inv_ratio = 1.0 / ratio
    # The first and last samples go on past the ends, as far as a kernel reaches.
    held   = data[:1] * half_width + data + data[-1:] * (half_width + 1)
    np = _numpy_for(n_out)
    if np is not None:
        return _resample_np(np, held, table, n_out, inv_ratio)
    out    = bytearray(n_out)
    dot    = _dot_product(2 * half_width)
    n_taps = 2 * half_width
    for i in range(n_out):
        src = i * inv_ratio
        i0  = int(src)
        v = int(dot(held[i0 + 1:i0 + 1 + n_taps], table[int((src - i0) * PHASES) & (PHASES - 1)]) + 0.5)
        out[i] = 0 if v < 0 else (255 if v > 255 else v)
    return bytes(out)


# Back-compat alias: every *2taud converter imports `resample_linear` by name.
# It is now band-limited (the name is kept to avoid churn across six converters).
resample_linear = resample_bandlimited


def loop_resample_ratio(ratio: float, loops) -> float:
    """The ratio to resample by in place of `ratio`, for a sample whose ACTIVE
    loops are `loops` — (begin, end) frame pairs; None entries and loops under
    two frames are ignored.

    A loop is a whole number of frames, so a loop scaled by an arbitrary ratio
    has to be rounded, and that moves the pitch of everything it sustains — by
    up to a frame in a loop that may be a dozen frames long, most of a semitone
    on a single-cycle wave (TAUD_CONVERSION_NOTES.md §1.2). This lowers `ratio`
    to the nearest value at which the SHORTEST loop spans exactly
    floor(length × ratio) frames: that loop keeps its period exactly, and any
    other is off by half a frame at most (scale_loop). Lowering, never raising,
    keeps a pool-overflow pass inside its budget and a capped sample under its
    cap. The resampler scales time by exactly the ratio it is given, so the
    sample's rate, its loop points and any offset into it all scale by the
    returned value — never by the output length over the input length, which
    int() truncation makes short. No loop, or no resampling: `ratio` itself.
    """
    if ratio == 1.0:
        return ratio
    lengths = [lp[1] - lp[0] for lp in loops if lp and lp[1] - lp[0] >= 2]
    if not lengths:
        return ratio
    shortest = min(lengths)
    frames = math.floor(shortest * ratio)
    return frames / shortest if frames >= 2 else ratio


def scale_loop(begin: int, end: int, ratio: float, length: int) -> tuple:
    """A loop's (begin, end) once its sample has been resampled by exactly
    `ratio` into `length` frames. The start rounds to the nearest frame and the
    LENGTH is rounded once — never the two ends separately — so the loop keeps
    its period (exactly, when `ratio` came from loop_resample_ratio). A loop
    that would run past the data slides back rather than shrinking. Ratio 1.0
    returns the loop untouched."""
    if ratio == 1.0:
        return begin, end
    n = max(0, round((end - begin) * ratio))
    b = max(0, round(begin * ratio))
    if b + n > length:
        b = max(0, length - n)
        n = min(n, length - b)
    return b, b + n


#: How many frames past the playhead the engine's interpolators read (engine
#: spec §8.3: s(i0 + 1) and s(i0 + 2)).
LOOP_GUARD = 2


def guard_loop(data: bytes, begin: int, end: int, pingpong: bool = False) -> bytes:
    """`data` with the frames that sound after the loop's last one written
    behind it: the loop's first two, or for a ping-pong loop its last two, last
    first. The engine reads what LIES behind a loop's end, not what comes next,
    and a tracker's sample may hold anything there: silence at another level is
    a click each time round (bb.s3m). ScreamTracker 3 does the same as it loads
    a song, 512 bytes of it (TECH.DOC "extra 512 bytes of loop", and read out of
    ST3.EXE's memory with a song loaded).

    Only for a loop that is never left, whose tail nothing plays. A sample that
    ends with its loop grows by the two, up to the 65535 frames one may have.
    A MOD needs none: it plays by the Amiga's hold, which reads one frame, and
    is exported again byte for byte."""
    if not 0 <= begin < end <= len(data):
        return data
    size = end - begin
    again = bytes(data[end - 1 - i % size] if pingpong else data[begin + i % size] for i in range(LOOP_GUARD))
    return (bytes(data[:end]) + again + bytes(data[end + LOOP_GUARD:]))[:max(len(data), min(65535, end + LOOP_GUARD))]


def rescale_offset_effects(pat_bin: bytes, ratio: float) -> bytes:
    """Scale TOP_O sample-offset args in raw pattern bytes by `ratio`.

    Each row is a wide cell; either effect slot may hold the O (opcode at
    byte 5 / 10, its little-endian arg at 6 / 11 = byte offset into the
    sample). When the sample bin overflows and every sample is downsampled
    globally, the offset commands must shrink the same amount or O-jumps land
    past the new end of sample.
    """
    if ratio == 1.0 or not pat_bin:
        return pat_bin
    out = bytearray(pat_bin)
    for i in range(0, len(out) - CELL_BYTES + 1, CELL_BYTES):
        for slot in (1, 2):
            if cell_fx(out, i, slot) == TOP_O:
                arg = cell_arg(out, i, slot)
                set_cell_arg(out, i, max(0, min(0xFFFF, int(arg * ratio + 0.5))), slot)
    return bytes(out)


def rescale_offset_effects_per_slot(pat_bin: bytes,
                                     num_cues: int,
                                     num_channels: int,
                                     slot_ratios: dict) -> bytes:
    """Scale TOP_O args using a per-slot ratio map.

    `pat_bin` is laid out as `num_cues × num_channels` consecutive
    PATTERN_BYTES blocks, channel-minor within each cue. For each
    channel, walk the rows in cue order and track the most recently
    written slot byte (row offset 2). When a TOP_O effect appears, scale
    its arg by `slot_ratios[active_slot]`, falling back to ratio 1.0 if
    the slot is unknown (e.g. row hits an O before any inst byte has
    selected a sample for the channel).

    Where an instrument's keys have several samples, each with a ratio of its
    own, `slot_ratios` holds a function instead: the ratio for the note word the
    lane has struck, which a tone portamento's note is not.
    """
    if not pat_bin or not slot_ratios:
        return pat_bin
    if all(r == 1.0 for r in slot_ratios.values()):
        return pat_bin
    out = bytearray(pat_bin)
    active = [0] * num_channels
    struck = [TAUD_C4] * num_channels
    for cue in range(num_cues):
        for ch in range(num_channels):
            block = (cue * num_channels + ch) * PATTERN_BYTES
            for row in range(PATTERN_ROWS):
                rb = block + row * CELL_BYTES
                inst = out[rb + 2]
                if inst != 0:
                    active[ch] = inst
                note = out[rb] | out[rb + 1] << 8
                if note >= 0x20 and cell_fx(out, rb, 1) not in (TOP_G, TOP_L):
                    struck[ch] = note
                for slot in (1, 2):
                    if cell_fx(out, rb, slot) == TOP_O:
                        ratio = slot_ratios.get(active[ch], 1.0)
                        if callable(ratio):
                            ratio = ratio(struck[ch])
                        if ratio != 1.0:
                            arg = cell_arg(out, rb, slot)
                            set_cell_arg(out, rb, max(0, min(0xFFFF, int(arg * ratio + 0.5))), slot)
    return bytes(out)


def _inst_to_word(instruction) -> int:
    """Fold a cue instruction into its 16-bit word (terranmon.txt §"Cue sheet").

    `instruction` is either an int (single byte30 value, byte31 = 0 — e.g. a plain
    HALT 0x01) or a 2-tuple `(byte30, byte31)` for two-byte forms (LEN, HALT-at,
    BAK, FWD, JMP). The word is `(byte30 << 8) | byte31`, the same encoding the old
    byte30/byte31 pair used; it is spread across channel sign bits by encode_cue.
    """
    if isinstance(instruction, tuple):
        b30, b31 = instruction
    else:
        b30, b31 = instruction, 0
    return ((b30 & 0xFF) << 8) | (b31 & 0xFF)


def encode_cue(patterns, instruction=0, instruction1=None, num_voices=NUM_VOICES) -> bytearray:
    """Encode a cue entry for up to `num_voices` channels (terranmon.txt §"Cue sheet").

    The cue is `num_voices` little-endian Sint16, one per channel (64 bytes for the
    default 32 channels; 128 bytes for 64-channel mode): low 15 bits = pattern number
    (0..0x7FFE; CUE_EMPTY = 0x7FFF = no pattern on this channel), sign bit = one bit of
    an instruction word. Sign bits of channels 0..15 form `instruction` (word 0);
    16..31 form `instruction1` (word 1); channels 32..63 (64-channel mode) carry no
    instruction bit. Each word uses the same layout as the legacy byte30/byte31 pair.
    Most callers emit a single instruction (word 0) and leave word 1 as NOP.
    """
    pats = list(patterns) + [CUE_EMPTY] * num_voices
    pats = pats[:num_voices]
    word0 = _inst_to_word(instruction)
    word1 = _inst_to_word(instruction1) if instruction1 is not None else 0
    entry = bytearray(num_voices * 2)
    for ch in range(num_voices):
        val = pats[ch] & 0x7FFF
        if ch < 16:
            if (word0 >> ch) & 1:                    val |= 0x8000
        elif ch < 32:
            if (word1 >> (ch - 16)) & 1:             val |= 0x8000
        entry[ch*2]     = val & 0xFF
        entry[ch*2 + 1] = (val >> 8) & 0xFF
    return entry


# A fully-empty cue: every channel CUE_EMPTY, both instruction words NOP. Two widths:
# 64-byte (32-channel) and 128-byte (64-channel mode).
EMPTY_CUE    = bytes(encode_cue([], 0))
EMPTY_CUE_64 = bytes(encode_cue([], 0, num_voices=MAX_VOICES))


def set_cue_instruction(sheet: bytearray, cue_idx: int, instruction, instruction1=None,
                        num_voices=NUM_VOICES) -> None:
    """Overlay instruction words onto an already-encoded cue's channel sign bits.

    Replaces the legacy `sheet[cue*CUE_SIZE + 30] = ...` poke: the instruction no
    longer occupies dedicated bytes, so we set the sign bit of each affected
    channel's Sint16 in place, leaving the pattern numbers intact. Instruction bits
    only ride channels 0..31 (both 32- and 64-channel modes).
    """
    word0 = _inst_to_word(instruction)
    word1 = _inst_to_word(instruction1) if instruction1 is not None else 0
    cue_size = num_voices * 2
    base = cue_idx * cue_size
    for ch in range(min(32, num_voices)):
        bit = ((word0 >> ch) & 1) if ch < 16 else ((word1 >> (ch - 16)) & 1)
        hi = base + ch*2 + 1
        sheet[hi] = (sheet[hi] & 0x7F) | (0x80 if bit else 0x00)


def finalize_cue_sheet(sheet: bytearray, num_voices=NUM_VOICES) -> tuple:
    """Trim trailing empty cues and return (trimmed_bytes, num_cues).

    A cue is "empty" only when every channel is CUE_EMPTY and both instruction
    words are NOP. Only TRAILING empties are dropped so interior rests survive; at
    least one cue is always kept. `num_cues` is the kept count, to be stored in the
    song table (terranmon.txt §"Song Table"). Cue width follows `num_voices`.
    """
    cue_size = num_voices * 2
    empty = EMPTY_CUE_64 if num_voices > NUM_VOICES else EMPTY_CUE
    n = len(sheet) // cue_size
    last = 0
    for ci in range(n):
        if bytes(sheet[ci*cue_size:(ci+1)*cue_size]) != empty:
            last = ci
    num_cues = last + 1
    return bytes(sheet[:num_cues * cue_size]), num_cues


def cue_instruction_len(rows: int) -> tuple:
    """Build the 2-byte LEN cue instruction for `rows` (1..64).

    Returns (byte30, byte31) where byte30 = 0x02 and byte31 = (rows - 1) & 0x3F.
    """
    if not 1 <= rows <= 64:
        raise ValueError(f"LEN row count must be 1..64, got {rows}")
    return (CUE_INST_LEN, (rows - 1) & 0x3F)


def cue_instruction_halt_at(rows: int) -> tuple:
    """Build the 2-byte 'Halt at x' cue instruction (terranmon.txt §"Cue Sheet").

    Plays `rows` rows of the pattern (1..64) then stops playback. Encoding is
    byte30 = 0x01, byte31 = 0b01xxxxxx where x is the row count itself (NOT
    rows-1 like LEN); x = 0 means "full length". A full-length halt (rows >= 64)
    is therefore emitted as a plain HALT (byte31 = 0) so existing full-pattern
    final cues stay byte-identical.
    """
    if not 1 <= rows <= 64:
        raise ValueError(f"halt-at row count must be 1..64, got {rows}")
    if rows >= 64:
        return (CUE_INST_HALT, 0x00)
    return (CUE_INST_HALT, 0x40 | (rows & 0x3F))


def cue_instruction_jump(cue: int) -> tuple:
    """Build the 2-byte JMP cue instruction (terranmon.txt §"Cue Sheet").

    Go to absolute cue `cue` when this cue finishes its full pattern — the engine
    never halts here, so it loops. Encoding is byte30 = 0b1111xxxx (high nybble of
    the 12-bit cue) and byte31 = low 8 bits; the instruction word is 12-bit, so a
    JMP target must be 0..4095 even though the sheet holds up to 8192 cues.
    """
    if not 0 <= cue <= 0xFFF:
        raise ValueError(f"JMP cue target must be 0..4095, got {cue}")
    return (0xF0 | ((cue >> 8) & 0x0F), cue & 0xFF)


def last_note_cue_index(pat_bin: bytes, num_cues: int, num_channels: int) -> int:
    """Index of the last cue holding an *actual* note, or -1 if none.

    `pat_bin` is the raw (pre-dedup) pattern binary, laid out as
    `num_cues × num_channels` consecutive PATTERN_BYTES blocks, channel-minor
    within each cue (block = (cue*num_channels + ch)*PATTERN_BYTES; each row is
    a wide cell, its note word the little-endian u16 at offset 0). Special notes — NOP,
    key-off, cut, note-fade, fast-fade (values 0..NOTE_FASTFADE) — are not
    notes; only pitches above that count. Used to trim trailing note-free cues
    (e.g. a MIDI conversion's final all-key-off release cue).
    """
    for cue in range(num_cues - 1, -1, -1):
        for ch in range(num_channels):
            block = (cue * num_channels + ch) * PATTERN_BYTES
            for row in range(PATTERN_ROWS):
                rb = block + row * CELL_BYTES
                if cell_word(pat_bin, rb) > NOTE_FASTFADE:
                    return cue
    return -1


def rows_as_played(pat_bin: bytes, lanes: int, lengths: list, speed: int) -> list:
    """Every cue's rows in the order Taud plays them, its pattern loops (S $Bx)
    gone round, the cues one after the other (a B is not followed):
    [(offset of the row's first cell, ticks a pass, passes)]."""
    out, start = [], 0
    for cue, length in enumerate(lengths):
        base, first, start = cue * lanes * PATTERN_BYTES, min(start, PATTERN_ROWS - 1), 0
        length = min(length, PATTERN_ROWS)
        if first >= length:
            continue
        clock, flow = {}, {}                # a row's own: (A's speed, S $6x's ticks, S $Ex's repeats)
        for r in range(length):             # a loop without a start goes back to row 0, wherever a break came in
            tempo, extra, repeats, cmds = 0, 0, -1, []
            for lane in range(lanes):
                at = base + lane * PATTERN_BYTES + r * CELL_BYTES
                for o in (5, 10):
                    op = pat_bin[at + o]
                    if op not in (TOP_A, TOP_B, TOP_C, TOP_S):
                        continue
                    arg = pat_bin[at + o + 1] | pat_bin[at + o + 2] << 8
                    if op == TOP_A:
                        tempo = arg >> 8 or tempo
                    elif op == TOP_B:
                        cmds.append((lane, 'B', 1))         # out of the one cue walked here, wherever to
                    elif op == TOP_C:
                        cmds.append((lane, 'C', arg & 0xFF))
                    elif arg >> 12 == 0x6:
                        extra += arg >> 8 & 0xF
                    elif arg >> 12 == 0xB:
                        cmds.append((lane, 'L', arg >> 8 & 0xF))
                    elif arg >> 12 == 0xE and repeats < 0:
                        repeats = arg >> 8 & 0xF
                        cmds.append((lane, 'E', repeats))
            clock[r], flow[r] = (tempo, extra, max(repeats, 0)), cmds
        walk = flow_taud(lambda _, r: flow[r], 1, [length], first)
        for _, r, _ in walk[0]:
            tempo, extra, repeats = clock[r]
            speed = tempo or speed
            out.append((base + r * CELL_BYTES, max(speed + extra, 1), repeats + 1))
        leaves = [val if kind == 'C' else 0 for _, kind, val in flow[r] if kind in 'BC']
        start = leaves[-1] if leaves else 0
    return out


def stop_short_glides(pat_bin: bytes, lanes: int, lengths: list, speed: int, amiga: bool) -> tuple:
    """Taud's tone portamento goes on by itself; a tracker's stops on the last
    row that has its command. So where a run of G or L ends before the glide is
    there, the row after it holds Z $D000, which pauses Taud's: the target and G's
    speed stay, and the next G or L goes on. (A row in a pattern loop is one cell
    and several passes, and may need it after some of them only: a glide that has
    arrived has nothing to pause.)

    A row without a free slot, or one S $Dx holds back, cannot. Then the last
    row's note becomes the pitch the row ends on (what most of its passes ask),
    and a later G without a note names the real one again.

    `pat_bin` holds one wide pattern per cue and lane, in cue order, `lengths`
    the rows each cue plays; the pitch is followed as the engine moves it (the
    written notes, G and L, E and F, linear or in Amiga periods). Where it is lost
    (S $2x, a sample taken by Z $D100) a glide counts as not there yet. Returns
    (pat_bin, glides paused, glides given a nearer note)."""
    out = bytearray(pat_bin)
    rows = rows_as_played(pat_bin, lanes, lengths, speed)

    def sixteenths(pitch, was=None):        # rounded back towards where it comes from
        steps = pitch * 16
        return half_up(steps) if was is None else math.floor(steps) if pitch > was else math.ceil(steps)

    slots = lambda at: [(out[at + o], out[at + o + 1] | out[at + o + 2] << 8) for o in (5, 10)]
    paused = nearer = 0
    for lane in range(lanes):
        pitch = goal = None                 # where the lane is, and its glide's note
        gliding = False                     # a glide's target stands (pitch or no pitch)
        named = True                        # …which Taud's lane has as its target
        porta = last_ef = 0
        ats = [offset + lane * PATTERN_BYTES for offset, _, _ in rows]
        asked = {}                          # a glide's cell -> what each pass asks of its note:
                                            # sixteenths, or None for the one it has
        for i, (_, ticks, passes) in enumerate(rows):
            at = ats[i]
            word, inst = pat_bin[at] | pat_bin[at + 1] << 8, pat_bin[at + 2]
            fx = [(pat_bin[at + o], pat_bin[at + o + 1] | pat_bin[at + o + 2] << 8) for o in (5, 10)]
            glides = fx[0][0] in (TOP_G, TOP_L)
            steps, cut = (ticks - 1) * passes, word == NOTE_CUT
            if word >= 0x20:
                note = word + (pat_bin[at + 13] >> 4) / 16
                if glides and (pitch is not None or gliding):
                    goal, named, gliding = note, True, True
                else:
                    pitch, goal, gliding = note, None, False
            elif glides and inst:           # struck again where it stands, or its volume alone
                goal = None if fx[0][0] == TOP_G else goal
                gliding = goal is not None
            for op, arg in fx:
                if op == TOP_G:
                    porta = arg or porta
                elif op == TOP_Z and arg == PLUMB_TAKE_SAMPLE:
                    pitch = None
                elif op == TOP_S:
                    if arg >> 12 == 0x2:
                        pitch = None
                    elif arg >> 12 == 0xD:
                        if arg >> 8 & 0xF and word >= 0x20:
                            steps = max(0, steps - (arg >> 8 & 0xF))
                        cut = cut or arg >> 8 & 0xF == 0 and arg >> 4 & 0xF == 1
                elif op in (TOP_E, TOP_F) and pitch is not None:
                    last_ef = arg or last_ef
                    by, times = (last_ef & 0xFFF, 1) if last_ef >= 0xF000 else (last_ef, steps)
                    by *= times if op == TOP_F else -times
                    pitch = amiga_pitch(max(1.0, amiga_period(pitch) - by)) if amiga else pitch + by
                    pitch = max(0x20, min(0xFFFF, pitch))
            writable = (word >= 0x20 or not inst) and fx[1][0] != TOP_Q
            ask = None
            if glides and gliding and goal is not None and porta:
                far = goal - pitch if pitch is not None else math.inf
                there = abs(far) <= porta * steps + 2       # (G's rounding: the next tick ends it, half a cent on)
                end = goal if there else None if pitch is None else pitch + (porta if far > 0 else -porta) * steps
                follows = ats[i + 1] if i + 1 < len(ats) else None
                next_word = 0x20 if follows is None else pat_bin[follows] | pat_bin[follows + 1] << 8
                late = follows is not None and any(op == TOP_S and arg >> 12 == 0xD for op, arg in slots(follows))
                goes_on = next_word >= 0x20 and not late or next_word == NOTE_CUT or (
                    follows is not None and pat_bin[follows + 5] in (TOP_G, TOP_L))
                rests = not there and not goes_on
                if rests and rest_room(slots(follows)):
                    if (TOP_Z, PLUMB_PAUSE) not in slots(follows):
                        o = 5 if out[follows + 5] == out[follows + 6] == out[follows + 7] == 0 else 10
                        out[follows + o:follows + o + 3] = bytes((TOP_Z, PLUMB_PAUSE & 0xFF, PLUMB_PAUSE >> 8))
                        paused += 1
                elif rests and writable and end is not None and abs(goal - end) * 16 > 32:
                    ask = sixteenths(end, pitch)
                    end, named = ask / 16, False
                if ask is None and not named and writable:      # (paused after it or not)
                    ask, named = sixteenths(goal), True
                pitch = end
                if there:
                    goal, gliding = None, False
            if glides and writable:
                asked.setdefault(at, []).append(ask)
            if cut:
                pitch = goal = None
                gliding = False

        for at, asks in asked.items():
            ask = max(reversed(asks), key=asks.count)
            if ask is not None:
                struct.pack_into('<H', out, at, ask >> 4)
                out[at + 13] = out[at + 13] & 0x0F | (ask & 0xF) << 4
                nearer += 1
    return bytes(out), paused, nearer


def deduplicate_patterns(pat_bin: bytes, num_pats: int) -> tuple:
    """Consolidate identical Taud patterns into a single copy.

    Returns (deduped_bin, remap, num_unique) where remap[original_idx] =
    canonical_idx.
    """
    seen = {}
    remap = {}
    canonical = []
    for i in range(num_pats):
        pat = pat_bin[i * PATTERN_BYTES : (i + 1) * PATTERN_BYTES]
        if pat in seen:
            remap[i] = seen[pat]
        else:
            ci = len(canonical)
            seen[pat] = ci
            remap[i] = ci
            canonical.append(pat)
    return b''.join(canonical), remap, len(canonical)


# ── Lane-major pattern numbering (Microtone item 253) ──
#
# The order a song's patterns are numbered in, the same as Microtone's own
# "Renumber patterns" (src/doc/cleanup.js planRenumberPatterns, which this
# mirrors): lane 1's patterns in cue order take $0000, $0001, …, the next lane
# starts at a round number — the next multiple of $10 after a lane of at most
# $10 new patterns, of $100 after a longer one — and so on. When that runs past
# the last pattern number every lane rounds to $10, and when even that does not
# fit nothing is rounded. The gaps are blank patterns (they compress to almost
# nothing).
#
# A BLANK pattern is not numbered at all: a cue slot that plays one becomes
# CUE_EMPTY — but only where that cannot change the sound. A blank row still
# ENDS whatever the lane's previous row left running (a vibrato, a slide, a
# pending note delay); an empty slot skips the lane and lets it run on. So a
# slot is emptied only when every row that can be the lane's last one before
# that cue — through the cue flow, B jumps and C breaks, and any empty slots
# in between — leaves nothing running.

_BLANK_CELL = bytes([0, 0, 0, 0, 0, 0, 0, 0, 0x33, 0, 0, 0, 0, 0, 0, 0])
_BLANK_PATTERN = _BLANK_CELL * PATTERN_ROWS
_FX_B, _FX_C, _FX_DITTO = 0x0B, 0x0C, 0x07
_RENUMBER_ROUNDING = ((0x10, 0x100), (0x10, 0x10), (1, 1))


def _cue_words(cue: bytes, num_voices: int) -> list:
    return [cue[ch * 2] | (cue[ch * 2 + 1] << 8) for ch in range(num_voices)]


def _decode_inst(w: int):
    """(kind, arg, rows) of one instruction word, as the engine reads it."""
    b30, b31 = (w >> 8) & 0xFF, w & 0xFF
    if w == 0:
        return ('nop', 0, 64)
    if b30 == CUE_INST_LEN:
        return ('len', 0, (b31 & 0x3F) + 1)
    if b30 == CUE_INST_HALT:
        x = b31 & 0x3F
        return ('halt', 0, (x or 64) if (b31 & 0xC0) == 0x40 else 64)
    hi = b30 & 0xF0
    arg = ((b30 & 0x0F) << 8) | b31
    if hi == 0x80:
        return ('bak', arg, 64)
    if hi == 0x90:
        return ('fwd', arg, 64)
    if hi == 0xF0:
        return ('jmp', arg, 64)
    return ('nop', 0, 64)


def _lingering_row(cell: bytes) -> bool:
    """Does this row leave something running into the next one — an effect in
    either slot, or a volume/panning column slide (selectors 1 and 2)?"""
    return (cell[5] != 0 or cell[10] != 0
            or cell_vol_sel(cell, 0) in (1, 2) or cell_pan_sel(cell, 0) in (1, 2))


def renumber_patterns_lane_major(pat_bin: bytes, cue_bytes: bytes,
                                 num_voices: int = NUM_VOICES,
                                 pattern_names=None) -> tuple:
    """Renumber a finished song lane-major (see above) and empty the cue slots
    of blank patterns where that is safe.

    `pat_bin` holds the song's patterns back to back (wide cells); `cue_bytes`
    is the finished cue sheet (finalize_cue_sheet's bytes, instructions set),
    `num_voices` channels wide. `pattern_names`, if given, is aligned to the
    pattern indices; a blank pattern's name is dropped with it.

    Returns (pat_bin, cue_bytes, num_patterns, num_cues, pattern_names), the
    cue sheet trimmed again by finalize_cue_sheet. Patterns no cue plays are
    kept (after the last lane) unless they are blank.
    """
    n_pats = len(pat_bin) // PATTERN_BYTES
    names = list(pattern_names or [])
    cue_size = num_voices * 2
    n_cues = len(cue_bytes) // cue_size
    pats = [bytes(pat_bin[i * PATTERN_BYTES:(i + 1) * PATTERN_BYTES]) for i in range(n_pats)]
    blank = [p == _BLANK_PATTERN for p in pats]
    words = [_cue_words(cue_bytes[c * cue_size:(c + 1) * cue_size], num_voices) for c in range(n_cues)]
    slot = lambda c, ch: words[c][ch] & 0x7FFF

    def cell(p, r):
        return pats[p][r * CELL_BYTES:(r + 1) * CELL_BYTES]

    # Per cue: the rows that can be its last, and the cues that can follow it.
    finals, succ = [], []
    for c in range(n_cues):
        w0 = w1 = 0
        for ch in range(min(32, num_voices)):
            if words[c][ch] & 0x8000:
                if ch < 16:
                    w0 |= 1 << ch
                else:
                    w1 |= 1 << (ch - 16)
        i0, i1 = _decode_inst(w0), _decode_inst(w1)
        limit = min(i0[2], i1[2])
        is_halt = i0[0] == 'halt' or i1[0] == 'halt'
        flow = i0 if i0[0] in ('bak', 'fwd', 'jmp') else i1 if i1[0] in ('bak', 'fwd', 'jmp') else None
        rows, nxt = {limit - 1}, set()
        for ch in range(num_voices):
            s = slot(c, ch)
            if s == CUE_EMPTY or s >= n_pats:
                continue
            for r in range(limit):
                cl = cell(s, r)
                for k in (1, 2):
                    if cell_fx(cl, 0, k) == _FX_B:
                        rows.add(r)
                        nxt.add(cell_arg(cl, 0, k))
                    elif cell_fx(cl, 0, k) == _FX_C:
                        rows.add(r)
        if not is_halt:
            if flow is None:
                nxt.add(c + 1)
            elif flow[0] == 'bak':
                nxt.add(max(c - flow[1], 0))
            elif flow[0] == 'fwd':
                nxt.add(c + flow[1])
            else:
                nxt.add(flow[1])
        finals.append(sorted(rows))
        succ.append([n for n in nxt if n < n_cues])

    def lingers(p, c):
        if any(cell_fx(pats[p], r * CELL_BYTES, k) == _FX_DITTO and cell_arg(pats[p], r * CELL_BYTES, k)
               for r in range(PATTERN_ROWS) for k in (1, 2)):
            return True
        return any(_lingering_row(cell(p, r)) for r in finals[c])

    # Lane by lane: which cues can be ENTERED with something still running?
    emptied = 0
    for ch in range(num_voices):
        dirty = [False] * n_cues
        queue = []

        def mark(c):
            if not dirty[c]:
                dirty[c] = True
                queue.append(c)
        for c in range(n_cues):
            s = slot(c, ch)
            if s == CUE_EMPTY or s >= n_pats or blank[s]:
                continue
            if lingers(s, c):
                for n in succ[c]:
                    mark(n)
        while queue:
            c = queue.pop()
            if slot(c, ch) == CUE_EMPTY:
                for n in succ[c]:
                    mark(n)
        for c in range(n_cues):
            s = slot(c, ch)
            if s != CUE_EMPTY and s < n_pats and blank[s] and not dirty[c]:
                words[c][ch] = (words[c][ch] & 0x8000) | CUE_EMPTY
                emptied += 1

    # Lane-major groups, then whatever has content but plays nowhere.
    seen, groups = set(), []
    for ch in range(num_voices):
        g = []
        for c in range(n_cues):
            s = slot(c, ch)
            if s != CUE_EMPTY and s < n_pats and s not in seen:
                seen.add(s)
                g.append(s)
        if g:
            groups.append(g)
    extra = [i for i in range(n_pats) if i not in seen and not blank[i]]
    if extra:
        groups.append(extra)

    starts = None
    for short, long in _RENUMBER_ROUNDING:
        at, nxt = [], 0
        for g in groups:
            at.append(nxt)
            nxt += len(g)
            size = long if len(g) > 0x10 else short
            nxt = -(-nxt // size) * size
        last = at[-1] + len(groups[-1]) - 1 if groups else -1
        if last < NUM_PATTERNS_MAX:
            starts = at
            break
    if starts is None:
        raise ValueError("renumber: more patterns than the format holds")

    old_to_new = {}
    for k, g in enumerate(groups):
        for i, old in enumerate(g):
            old_to_new[old] = starts[k] + i
    count = (starts[-1] + len(groups[-1])) if groups else 0
    if count == 0:
        # Nothing plays anywhere: keep one blank so the song still has a pattern.
        count = 1
    out = bytearray(_BLANK_PATTERN * count)
    new_names = [''] * count
    for old, nn in old_to_new.items():
        out[nn * PATTERN_BYTES:(nn + 1) * PATTERN_BYTES] = pats[old]
        if old < len(names):
            new_names[nn] = names[old] or ''
    sheet = bytearray(cue_bytes)
    for c in range(n_cues):
        for ch in range(num_voices):
            w = words[c][ch]
            s = w & 0x7FFF
            if s != CUE_EMPTY and s < n_pats:
                w = (w & 0x8000) | old_to_new[s]
            sheet[c * cue_size + ch * 2] = w & 0xFF
            sheet[c * cue_size + ch * 2 + 1] = (w >> 8) & 0xFF
    while new_names and not new_names[-1]:
        new_names.pop()
    if emptied:
        vprint(f"  renumber: {emptied} blank cue slot(s) emptied; {count} pattern number(s), "
               f"{len(old_to_new)} in use")
    sheet, n_cues = finalize_cue_sheet(sheet, num_voices=num_voices)
    return bytes(out), sheet, count, n_cues, new_names


def fit_rate(rate: float) -> tuple:
    """A sample's C-4 rate as a record holds it, whose field stops at 65535 Hz:
    (rate, detune). One above goes down by whole octaves, and the detune (note-
    word units) takes them back; cut off at the top, it would play flat."""
    octaves = 0
    while round(rate) > 0xFFFF:
        rate, octaves = rate / 2, octaves + 1
    return max(1, round(rate)), 4096 * octaves


# ── Song tuning ──────────────────────────────────────────────────────────────
#
# The song table says "C9 sounds at F Hz", concert pitch being 8372.02, and the
# engine plays a sample at its own rate in a song tuned to concert (engine spec
# §3.3). A converted sample's rate is written against 8363 Hz, so a tracker that
# reads such a sample at R Hz on its C-4 is tuned to 8372.02 × R ÷ 8363. The
# format's default for an empty pair, C9 at 8363, is NOT that: it is 1.87 cents
# under every tracker here, and the converters wrote it until 5.5.0. The Project
# tab names these figures (src/doc/tuningpresets.js; a test pins the two).

TUNING_C9 = 0xA000
C9_CONCERT_HZ = 440 * 2 ** (51 / 12)


def tuning_c9(rate: float) -> float:
    """C9's frequency in a song whose tracker reads an 8363 Hz sample at `rate`
    Hz on its C-4."""
    return C9_CONCERT_HZ * rate / 8363


TUNING_PT_PAL = tuning_c9(3546895 / 428)        # Paula's PAL clock over period 428
TUNING_ST3    = tuning_c9(14317056 / 1712)      # TECH.DOC: 14317056 over the period
TUNING_FT2    = tuning_c9(8363)                 # 8363 × 1712 over the period
TUNING_IT     = TUNING_FT2                      # the sample's C5Speed as it stands


def encode_song_entry(song_offset: int, num_voices: int, num_patterns: int,
                      bpm_stored: int, tick_rate: int,
                      base_note: int, base_freq: float, flags_byte: int,
                      pat_bin_comp_size: int, cue_sheet_comp_size: int,
                      global_vol: int = 0x80, mixing_vol: int = 0x80,
                      num_cues: int = 0) -> bytes:
    """Pack a 32-byte Taud song table entry.

    Layout:
        u32 song_offset, u8 num_voices, u16 num_patterns,
        u8 bpm_stored, u8 bpm_hi_bit<<7 | tick_rate,
        u16 base_note, f32 base_freq,
        u8 flags, u8 global_vol, u8 mixing_vol,
        u32 pat_bin_comp_size, u32 cue_sheet_comp_size,
        u16 num_cues (was reserved), u8 bpm_bit9<<7 (immutable song flags),
        byte[3] reserved.

    `bpm_stored` is `bpm - 25`, a 10-bit value (0..1023 ⇒ BPM 25..1048): its
    low 8 bits go to the bpm byte, bit 8 into bit 7 of the tick-rate byte (which
    therefore caps tick_rate at 0..127) and bit 9 into bit 7 of the immutable
    song flags, whose surround model (bits 0..1) a converter leaves 0. `num_cues` is the
    cue count of the (v2) cue sheet, so a loader need not derive it from the
    decompressed size (0 in a legacy v1 file). See terranmon.txt §"Song Table".
    """
    bpm_stored = max(0, min(TAUD_BPM_MAX - TAUD_BPM_MIN, bpm_stored))
    entry = struct.pack('<IBHBBHfBBBIIH',
        song_offset,
        num_voices & 0xFF,
        num_patterns & 0xFFFF,
        bpm_stored & 0xFF,
        (((bpm_stored >> 8) & 1) << 7) | (tick_rate & 0x7F),
        base_note & 0xFFFF,
        float(base_freq),
        flags_byte & 0xFF,
        global_vol & 0xFF,
        mixing_vol & 0xFF,
        pat_bin_comp_size & 0xFFFFFFFF,
        cue_sheet_comp_size & 0xFFFFFFFF,
        num_cues & 0xFFFF,
    ) + bytes([((bpm_stored >> 9) & 1) << 7, 0, 0, 0])
    assert len(entry) == TAUD_SONG_ENTRY
    return entry


# ── Subsong detection (multi-song .taud emission) ────────────────────────────
#
# Modules and trackers don't natively carry a subsong table; subsongs emerge
# from the order-list flow graph. OpenMPT-style: take the lowest unvisited
# non-terminator order as the next subsong entry, do forward reachability via
# fall-through (oi→oi+1) plus pattern-Bxx targets, mark all reached orders
# visited, repeat until no entries remain.
#
# Fall-through is treated as dead when the pattern at oi has a Bxx on its
# absolute last row — the convention every tracker uses for "song ends here,
# loop back" — which lets non-looping subsongs separated by Bxx-terminated
# predecessors be detected even without an explicit 0xFF marker.
#
# WHEN.s3m → 4 subsongs (0xFF separators); Insaniq2.it → 8 subsongs (Bxx-row-63
# terminators, no 0xFF separators). Single-song files collapse to 1 subsong.

def order_edges(grid: list, rows: int, jump: int, brk: int) -> tuple:
    """What detect_subsongs asks of a pattern (`grid[ch][row]`, cells with
    .effect / .effect_arg): the orders its position jumps lead to, and whether
    the song never goes on from it to the next order — a jump on its last row,
    and no pattern break that leaves it sooner."""
    targets, jumps, breaks = set(), set(), set()
    for col in grid:
        for r, cell in enumerate(col[:rows]):
            if cell.effect == jump:
                targets.add(cell.effect_arg & 0xFF)
                jumps.add(r)
            elif cell.effect == brk:
                breaks.add(r)
    return targets, rows - 1 in jumps and breaks <= jumps


def detect_subsongs(orders, pattern_bxx_fn, *,
                    terminators=(0xFF,), skip_marker=0xFE):
    """Detect subsongs by repeated forward reachability.

    Args:
        orders: list of raw order bytes from the source file. Each element is
            either a pattern index (0..n-1), a skip value (transparently
            skipped), or a terminator value (ends a path).
        pattern_bxx_fn: callable(pattern_idx) → (set_of_bxx_target_order_indices,
            kills_fallthrough). `kills_fallthrough` is True when the pattern's
            last row carries a Bxx (unconditional terminator); when False,
            fall-through to oi+1 is kept as a graph edge.
        terminators: int, or iterable of ints. Order values that end a path
            (default 0xFF). Pass an empty iterable for formats without a
            terminator marker (XM).
        skip_marker: int, or iterable of ints. Order values that are
            transparently passed during traversal (default 0xFE). XM passes
            `range(pattern_count, 256)` to skip out-of-range pattern refs.

    Returns:
        List of subsongs in entry-order. Each subsong is a dict:
            'entry': original order-list position of the entry (int)
            'positions': list of original order-list positions belonging to this
                subsong, in cue-sheet order (entry first, then ascending index
                wrap-around). Each position's pattern index = orders[pos].
        For a single-song file the result has one element whose 'positions'
        covers the whole order list (minus terminators/skips). For files where
        every order is a terminator/skip, the result is empty.
    """
    n = len(orders)
    term = {terminators} if isinstance(terminators, int) else set(terminators)
    skips = ({skip_marker} if isinstance(skip_marker, int)
             else set(skip_marker))

    def _is_traversable(pos: int) -> bool:
        if pos < 0 or pos >= n:
            return False
        v = orders[pos]
        return v not in term and v not in skips

    visited = set()
    songs = []

    while True:
        # Lowest unvisited traversable position = next subsong entry.
        entry = next((i for i in range(n)
                      if i not in visited and _is_traversable(i)), None)
        if entry is None:
            break

        # Reachability claims orders for this subsong, stopping at orders
        # already owned by a previous subsong.
        owned = set()
        stack = [entry]
        while stack:
            oi = stack.pop()
            if oi in owned or oi in visited:
                continue
            if oi < 0 or oi >= n:
                continue
            v = orders[oi]
            if v in term:
                continue
            if v in skips:
                if oi + 1 < n:
                    stack.append(oi + 1)
                continue
            owned.add(oi)
            tgts, kills = pattern_bxx_fn(v)
            for t in tgts:
                if 0 <= t < n:
                    stack.append(t)
            if not kills and oi + 1 < n:
                stack.append(oi + 1)

        if not owned:
            # Avoid infinite loop on a degenerate entry (shouldn't happen
            # since _is_traversable already filtered terminators / skips).
            visited.add(entry)
            continue
        visited |= owned

        # Cue-sheet order: ascending index, rotated so entry comes first.
        # The natural order-list traversal is sequential, so increasing index
        # matches the play sequence when fall-through is alive; rotation
        # ensures cue 0 is the entry order.
        sorted_owned = sorted(owned)
        rot = sorted_owned.index(entry)
        positions = sorted_owned[rot:] + sorted_owned[:rot]

        songs.append({'entry': entry, 'positions': positions})

    return songs


# ── Project Data section (terranmon.txt:2601+) ───────────────────────────────

PROJECT_DATA_MAGIC = bytes([0x1E, 0x54, 0x61, 0x75, 0x64, 0x50, 0x72, 0x4A])  # \x1ETaudPrJ
PROJECT_DATA_HEADER_SIZE = 16   # 8-byte magic + 8 reserved


def _name_table_blob(names) -> bytes:
    """Encode a list of names as 0x1E-separated UTF-8 bytes. Trailing empty
    entries are trimmed to save space; returns b'' when every name is empty.

    The caller chooses the indexing: INam/pNam are slot-indexed (entry 0 = the
    unused slot 0), while SNam is pool-ordered and 0-based (pool sample i =
    entry i).
    """
    if not names:
        return b''
    end = len(names)
    while end > 0 and not names[end - 1]:
        end -= 1
    if end == 0:
        return b''
    return b'\x1E'.join((n or '').encode('utf-8', 'replace') for n in names[:end])


# ── Ixmp encoder (terranmon.txt §Project Data → Ixmp) ───────────────────────

# Per-patch byte layout. Field offsets / version flags must match
# AudioJSR223Delegate.uploadInstrumentPatches (Kotlin parser) and terranmon.txt
# "Ixmp. Instrument extra samples". Patches are VARIABLE LENGTH since 2026-06-13:
# a version byte (feature bit-flags) + 30 common bytes + optional blocks. A
# version byte with only the 'i' bit set yields the legacy 31-byte record.
IXMP_COMMON_SIZE    = 31     # version byte + 30 common bytes (legacy record size)
IXMP_PAN_NO_OVERRIDE = 0xFF
IXMP_DNV_NO_OVERRIDE = 0
IXMP_VIBWAVE_NO_OVERRIDE = 0xFF

# Version byte feature bits (terranmon.txt 0b x00Pfpvi).
IXMP_VER_I = 0x01            # always set (version 1)
IXMP_VER_V = 0x02            # has volume envelope block
IXMP_VER_P = 0x04            # has panning envelope block
IXMP_VER_F = 0x08            # has filter envelope block
IXMP_VER_PITCH = 0x10        # has pitch envelope block ('P')
IXMP_VER_S = 0x20            # has stereo/surround channel block ('s')
IXMP_VER_FALLBACK = 0x40     # a fallback patch: sounds only where no ordinary one does
# …and its byte 23's bit 7: the volume range is 0..255, not 0..63 in steps of four.
IXMP_VOL8 = 0x80
IXMP_VER_X = 0x80            # has extra-base-info block

# 's' block channel modes (low nibble of the count/mode byte).
IXMP_CHAN_DISCRETE = 0       # XY stereo, 4-track quad — one channel per speaker feed
IXMP_CHAN_MATRIX   = 1       # M/S stereo, ambisonic B-format — decoded before panning


# ── OPL instruments — Metainstrument type 8 (TAUD_FILE_FORMAT.md §7.8) ───────────
#
# An ordinary instrument record with one channel of a YM3812 / YMF262 where its
# sample would be: the Metainstrument header in bytes 0…3, the C2SPD in the
# rate field, and the patch in the 54 bytes an ordinary record spends on its
# second pitch/filter envelope slot.  Every other field keeps its meaning, so a
# converter builds an OPL instrument as it builds any other and then hands the
# record to `make_opl_record`.  Used by opl2taud (AdLib banks, .ims, .sop) and by
# s3m2taud / it2taud (Scream Tracker AdLib instruments, OpenMPT OPL samples).

OPL_KIND_2OP, OPL_KIND_4OP, OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TOM, OPL_KIND_TC, \
    OPL_KIND_HH = range(7)
OPL_FLAG_DEEP_TREMOLO = 0x08    # register 0xBD bit 7
OPL_FLAG_DEEP_VIBRATO = 0x10    # register 0xBD bit 6
OPL_FLAG_NTS = 0x20             # register 0x08 bit 6
OPL_FLAG_LOW_FNUM = 0x40        # Note's F-number range (343…685 a block)
OPL_BLOCK_START = 197
OPL_BLOCK_LEN = 54
OPL_RECORD_HEADER = bytes([0x80, 0x00, 0xFF, 0xFF])
#: The rate at which an OPL instrument sounds concert middle C at note $5000: the
#: trackers' C2SPD convention. (Scream Tracker 3 is flat of it: s3m2taud ST3_OPL_PITCH.)
OPL_C4_RATE = 8363


def tracker_opl_gain(vol: int, total_level: int, st3: bool = False) -> float:
    """A tracker volume 0…64 on an OPL voice → the linear gain the chip makes
    of it: the carrier's level `63 − TL` scaled by `(v + 1) / 64` in whole
    0.75 dB total-level steps, and by 0 for a volume of 0. It is no linear gain.
    `st3`: as Scream Tracker 3 does it (ST3.EXE 3.21 cs:4F22…4F50), v being the
    volume itself, stopped at 63. Recorded: 48 → −11.3 dB, 32 → −23.3,
    16 → −35.4, 0 → −47.4, not silence. Else as OpenMPT does it for the OPL
    samples of its own files (OPL.cpp `CalcVolume`), which brings 0…64 to 0…63
    first: 48 → −12."""
    v63 = max(0, min(63, vol)) if st3 else min(63, (max(0, min(64, vol)) * 63 * 2 + 64) // 128)
    if v63 >= 63:
        return 1.0
    t = v63 + 1 if v63 > 0 else 0
    tl = total_level & 63
    steps = (63 - ((63 - tl) * t) // 64) - tl
    return 10.0 ** (-0.75 * steps / 20.0)


def opl_block(kind: int, ops, *, feedback: int = 0, cnt_a: int = 0, cnt_b: int = 0,
              partner_mult: int = 0, partner_detune: int = 0,
              deep_tremolo: bool = False, deep_vibrato: bool = False,
              nts: bool = False, low_fnum: bool = False) -> bytes:
    """The 54-byte patch block.  `ops` are up to four operators, each the five
    register bytes the chip takes for it: (0x20, 0x40, 0x60, 0x80, 0xE0)."""
    b = bytearray(OPL_BLOCK_LEN)
    b[0] = ((kind & 7) | (OPL_FLAG_DEEP_TREMOLO if deep_tremolo else 0)
            | (OPL_FLAG_DEEP_VIBRATO if deep_vibrato else 0)
            | (OPL_FLAG_NTS if nts else 0) | (OPL_FLAG_LOW_FNUM if low_fnum else 0))
    b[1] = ((feedback & 7) << 1) | (cnt_a & 1)
    b[2] = cnt_b & 1
    b[3] = partner_mult & 0x0F
    # Whole 4096-TET units: a format-3 note's sixteenths round off here.
    struct.pack_into('<h', b, 4, max(-32768, min(32767, half_up(partner_detune))))
    for i, regs in enumerate(ops[:4]):
        o = 6 + 5 * i
        b[o] = regs[0] & 0xFF
        b[o + 1] = regs[1] & 0xFF
        b[o + 2] = regs[2] & 0xFF
        b[o + 3] = regs[3] & 0xFF
        b[o + 4] = regs[4] & 0x07
    return bytes(b)


def make_opl_record(base: bytes, block: bytes, rate: int = OPL_C4_RATE) -> bytes:
    """Turn an ordinary 256-byte record into a type-8 one: the header where the
    sample pointer was, the C2SPD as the rate, no sample geometry or loop, and
    `block` in place of the second pitch/filter envelope slot.  Everything else
    — envelopes, fadeout, NNA, pan, volumes, vibrato, detune — is kept."""
    r = bytearray(base)
    r[0:4] = OPL_RECORD_HEADER
    struct.pack_into('<H', r, 4, 0)
    struct.pack_into('<H', r, 6, rate & 0xFFFF)
    struct.pack_into('<HHH', r, 8, 0, 0, 0)
    r[14] &= 0x70                     # keep percussion, the azimuth MSB, the envelope's units
    r[OPL_BLOCK_START:OPL_BLOCK_START + OPL_BLOCK_LEN] = block
    return bytes(r)


def build_opl_record(block: bytes, *, rate: int = OPL_C4_RATE, detune: int = 0,
                     nna: int = 1, percussion: bool = False, pan: int = 0x80,
                     fadeout: int = 0, global_volume: int = 0xFF,
                     note_volume: int = 0xFF) -> bytes:
    """A whole type-8 record with an ordinary instrument's neutral defaults: no
    envelopes, the filter open, centre pan, full volumes.  NNA defaults to Note
    Cut, which on an OPL voice means a retrigger keys the same channel on again,
    envelopes carried, as the chip does (TAUD_ENGINE_SPEC.md §5.5.2)."""
    r = bytearray(256)
    for i in range(25):
        r[21 + 2 * i] = 0xFF            # 8-bit volume envelope (byte 14 bit 6), full
        r[71 + 2 * i] = 0x80
        r[121 + 2 * i] = 0x80
    r[14] = (0x10 if percussion else 0) | INST_VOLENV8
    r[171] = global_volume & 0xFF
    r[172] = fadeout & 0xFF
    r[173] = (fadeout >> 8) & 0x0F
    r[177] = pan & 0xFF
    struct.pack_into('<H', r, 178, 0x5000)
    r[182] = 0xFF
    struct.pack_into('<h', r, 184, max(-32768, min(32767, detune)))
    r[186] = (nna & 3) | (((nna >> 2) & 1) << 5)
    r[196] = note_volume & 0xFF
    return make_opl_record(bytes(r), block, rate)


# "Perceptually Significant Octet to Decibel Table" → linear gain (octet → amplitude).
# The canonical perceptual loudness curve shared by the engine (AudioAdapter.META_MIX_GAIN),
# the Metainstrument layer mix volume, and the base/patch initialAttenuation octet.
# Octet 0 = silence, 159 = unity (0 dB), 255 = +24 dB.
META_GAIN = (
    0.0, 5e-05, 5.6e-05, 6.3e-05, 7.1e-05, 7.9e-05, 8.9e-05, 0.0001,
    0.000112, 0.000126, 0.000141, 0.000158, 0.000178, 0.0002, 0.000224, 0.000251,
    0.000282, 0.000316, 0.000355, 0.000398, 0.000447, 0.000501, 0.000562, 0.000631,
    0.000708, 0.000794, 0.000891, 0.001, 0.001122, 0.001259, 0.001413, 0.001585,
    0.001778, 0.001995, 0.002239, 0.002512, 0.002818, 0.003162, 0.003548, 0.003981,
    0.004467, 0.005012, 0.005623, 0.00631, 0.007079, 0.007943, 0.008913, 0.01,
    0.01122, 0.012589, 0.014125, 0.015849, 0.017783, 0.019953, 0.022387, 0.025119,
    0.028184, 0.031623, 0.035481, 0.039811, 0.044668, 0.050119, 0.056234, 0.063096,
    0.066834, 0.070795, 0.074989, 0.079433, 0.08414, 0.089125, 0.094406, 0.1,
    0.105925, 0.112202, 0.11885, 0.125893, 0.133352, 0.141254, 0.149624, 0.158489,
    0.16788, 0.177828, 0.188365, 0.199526, 0.211349, 0.223872, 0.237137, 0.251189,
    0.258523, 0.266073, 0.273842, 0.281838, 0.290068, 0.298538, 0.307256, 0.316228,
    0.325462, 0.334965, 0.344747, 0.354813, 0.365174, 0.375837, 0.386812, 0.398107,
    0.409732, 0.421697, 0.43401, 0.446684, 0.459727, 0.473151, 0.486968, 0.501187,
    0.508452, 0.515822, 0.523299, 0.530884, 0.53858, 0.546387, 0.554307, 0.562341,
    0.570493, 0.578762, 0.587151, 0.595662, 0.604296, 0.613056, 0.621942, 0.630957,
    0.640103, 0.649382, 0.658795, 0.668344, 0.678032, 0.68786, 0.697831, 0.707946,
    0.718208, 0.728618, 0.73918, 0.749894, 0.760764, 0.771792, 0.782979, 0.794328,
    0.805842, 0.817523, 0.829373, 0.841395, 0.853591, 0.865964, 0.878517, 0.891251,
    0.90417, 0.917276, 0.930572, 0.944061, 0.957745, 0.971628, 0.985712, 1.0,
    1.014495, 1.029201, 1.044119, 1.059254, 1.074608, 1.090184, 1.105987, 1.122018,
    1.138282, 1.154782, 1.171521, 1.188502, 1.20573, 1.223207, 1.240938, 1.258925,
    1.277174, 1.295687, 1.314468, 1.333521, 1.352851, 1.372461, 1.392355, 1.412538,
    1.433013, 1.453784, 1.474857, 1.496236, 1.517924, 1.539927, 1.562248, 1.584893,
    1.607867, 1.631173, 1.654817, 1.678804, 1.703139, 1.727826, 1.752871, 1.778279,
    1.804056, 1.830206, 1.856735, 1.883649, 1.910953, 1.938653, 1.966754, 1.995262,
    2.053525, 2.113489, 2.175204, 2.238721, 2.304093, 2.371374, 2.440619, 2.511886,
    2.585235, 2.660725, 2.73842, 2.818383, 2.900681, 2.985383, 3.072557, 3.162278,
    3.254618, 3.349654, 3.447466, 3.548134, 3.651741, 3.758374, 3.868121, 3.981072,
    4.216965, 4.466836, 4.731513, 5.011872, 5.308844, 5.623413, 5.956621, 6.309573,
    6.683439, 7.079458, 7.498942, 7.943282, 8.413951, 8.912509, 9.440609, 10.0,
    10.592537, 11.220185, 11.885022, 12.589254, 13.335214, 14.125375, 14.962357, 15.848932,
)


@functools.lru_cache(maxsize=65536)
def atten_cb_to_octet(atten_cb: float) -> int:
    """SF2 initialAttenuation (centibels) → nearest [META_GAIN] octet (159 = 0 dB /
    unity). Returns 159 for 0 attenuation and never 0 — octet 0 is the engine's "unset"
    sentinel (treated as unity), so emitting it for a real value would silence the voice.
    A NEGATIVE attenuation is a boost, up to the table's +24 dB (octet 255): midi2taud
    asks for one when a layer's own velocity curve is flatter than the one its key's note
    volume was mapped through (see _split_layer_velocity_bands)."""
    if atten_cb == 0:
        return 159
    g = 10.0 ** (-atten_cb / 200.0)
    octets = range(1, 160) if atten_cb > 0 else range(159, 256)
    return min(octets, key=lambda o: abs(META_GAIN[o] - g))


def _encode_env_block(env: dict) -> bytes:
    """One v/p/f/P envelope block: LOOP word + SUSTAIN word + 25 (value, minifloat)
    node pairs = 54 bytes. `env` keys: 'loop' (u16), 'sustain' (u16), 'nodes'
    (list of (value 0..255, minifloat_index 0..255); padded/truncated to 25)."""
    out = bytearray(struct.pack('<HH', int(env.get('loop', 0)) & 0xFFFF,
                                int(env.get('sustain', 0)) & 0xFFFF))
    nodes = list(env.get('nodes', []))
    while len(nodes) < 25:
        nodes.append((nodes[-1][0] if nodes else 0, 0))
    for val, mf in nodes[:25]:
        out.append(int(val) & 0xFF)
        out.append(int(mf) & 0xFF)
    return bytes(out)


def encode_ixmp_patch(p: dict) -> bytes:
    """Encode one variable-length patch.

    Common keys (numeric; defaults applied for missing optionals):
        pitch_start, pitch_end        : Taud 4096-TET noteVal (Uint16)
        volume_start, volume_end      : note volumes 0..255, both inside (default: all)
        sample_ptr                    : Uint32 (sample bin offset)
        sample_length                 : Uint16
        play_start, loop_start, loop_end : Uint16
        sampling_rate                 : Uint16 (same encoding as base inst byte 6-7)
        sample_detune                 : Int16, signed 4096-TET (default 0)
        loop_mode                     : Uint8 (default 0)
        default_pan                   : Uint8, 0xFF = no override (default 0xFF)
        default_note_volume           : Uint8 IT-scaled (0 = no override, default 0)
        vibrato_speed/sweep/depth/rate: Uint8 (default 0)
        vibrato_waveform              : Uint8 (0..7 or 0xFF for no override, default 0xFF)

    Optional blocks (presence sets the version flag; appended in spec order x,v,p,f,P):
        extra      : dict {fadeout (u16), default_cutoff (u16), default_resonance (u16),
                           initial_attenuation (u8 dB-table octet),
                           filter_sf_mode (bool — flag1 bit 0; SoundFont filter params)}
                     → 'x' block (15 bytes)
        vol_env    : env-block dict → 'v' block (54 bytes)
        pan_env    : env-block dict → 'p' block
        filter_env : env-block dict → 'f' block
        pitch_env  : env-block dict → 'P' block
        channels   : dict {mode (0 discrete / 1 matrix), flags (u24, reserved),
                           ptrs [u32, …]} → 's' block, emitted LAST. `ptrs` are the
                     EXTRA channels' sample pointers (channel 1 is sample_ptr), so a
                     stereo sample passes one pointer. Every channel shares this
                     record's length / play-start / loop / rate.
    """
    pitch_start = max(0, min(0xFFFF, int(p['pitch_start'])))
    pitch_end   = max(0, min(0xFFFF, int(p['pitch_end'])))
    vol_start   = max(0, min(255,    int(p.get('volume_start', 0))))
    vol_end     = max(0, min(255,    int(p.get('volume_end', 255))))
    # Steps of four volumes, 0..63, wherever they say it all: what every player reads.
    vol8        = vol_start & 3 != 0 or vol_end & 3 != 3
    if not vol8:
        vol_start, vol_end = vol_start >> 2, vol_end >> 2
    sample_ptr  = int(p['sample_ptr']) & 0xFFFFFFFF
    sample_len  = max(0, min(0xFFFF, int(p['sample_length'])))
    play_start  = max(0, min(0xFFFF, int(p.get('play_start', 0))))
    loop_start  = max(0, min(0xFFFF, int(p.get('loop_start', 0))))
    loop_end    = max(0, min(0xFFFF, int(p.get('loop_end',   0))))
    rate        = max(0, min(0xFFFF, int(p.get('sampling_rate', 0))))
    detune      = max(-0x8000, min(0x7FFF, int(p.get('sample_detune', 0))))

    extra  = p.get('extra')
    vol_e  = p.get('vol_env')
    pan_e  = p.get('pan_env')
    filt_e = p.get('filter_env')
    pit_e  = p.get('pitch_env')
    chans  = p.get('channels')
    if chans is not None and not chans.get('ptrs'):
        chans = None                             # no extra channels ⇒ plain mono patch

    ver = IXMP_VER_I
    if extra  is not None: ver |= IXMP_VER_X
    if vol_e  is not None: ver |= IXMP_VER_V
    if pan_e  is not None: ver |= IXMP_VER_P
    if filt_e is not None: ver |= IXMP_VER_F
    if pit_e  is not None: ver |= IXMP_VER_PITCH
    if chans  is not None: ver |= IXMP_VER_S
    if p.get('fallback'):  ver |= IXMP_VER_FALLBACK

    common = struct.pack(
        '<BHHBBIHHHHHhBBBBBBBB',
        ver,                                     # patch version / feature flags
        pitch_start, pitch_end,
        vol_start,   vol_end,
        sample_ptr,
        sample_len,
        play_start, loop_start, loop_end,
        rate,
        detune,
        (int(p.get('loop_mode', 0)) & 0x07) | (IXMP_VOL8 if vol8 else 0),
        int(p.get('default_pan', IXMP_PAN_NO_OVERRIDE))     & 0xFF,
        int(p.get('default_note_volume', IXMP_DNV_NO_OVERRIDE)) & 0xFF,
        int(p.get('vibrato_speed', 0))        & 0xFF,
        int(p.get('vibrato_sweep', 0))        & 0xFF,
        int(p.get('vibrato_depth', 0))        & 0xFF,
        int(p.get('vibrato_rate',  0))        & 0xFF,
        int(p.get('vibrato_waveform', IXMP_VIBWAVE_NO_OVERRIDE)) & 0xFF,
    )
    out = bytearray(common)
    if extra is not None:                        # 'x' block (15 bytes), spec order
        # flags1 bit 0 (m): 0 = IT filter params, 1 = SoundFont (Fc cents / Q centibels).
        flags1 = 0x01 if extra.get('filter_sf_mode') else 0x00
        out += struct.pack('<I', flags1)         # Bit32 extra-feature-flags 1..32
        out += struct.pack('<I', 0)              # Bit32 extra-feature-flags 33..64 (reserved)
        out += struct.pack('<H', int(extra.get('fadeout', 0)) & 0xFFFF)
        out += struct.pack('<H', int(extra.get('default_cutoff', 0xFFFF)) & 0xFFFF)
        out += struct.pack('<H', int(extra.get('default_resonance', 0xFFFF)) & 0xFFFF)
        # per-patch initialAttenuation as a dB-table octet (159 = unity); 0 = unset sentinel.
        out.append(int(extra.get('initial_attenuation', 0)) & 0xFF)
    if vol_e  is not None: out += _encode_env_block(vol_e)
    if pan_e  is not None: out += _encode_env_block(pan_e)
    if filt_e is not None: out += _encode_env_block(filt_e)
    if pit_e  is not None: out += _encode_env_block(pit_e)
    if chans is not None:                        # 's' block, always LAST
        ptrs = list(chans['ptrs'])[:15]          # count-1 fits a nibble
        out.append(((len(ptrs) & 0x0F) << 4) | (int(chans.get('mode', IXMP_CHAN_DISCRETE)) & 0x0F))
        flags = int(chans.get('flags', 0)) & 0xFFFFFF
        out += bytes([flags & 0xFF, (flags >> 8) & 0xFF, (flags >> 16) & 0xFF])
        for ptr in ptrs:
            out += struct.pack('<I', int(ptr) & 0xFFFFFFFF)
    return bytes(out)


IXMP_MODE_FIRST, IXMP_MODE_ROUND_ROBIN, IXMP_MODE_RANDOM = 0, 1, 2


def encode_ixmp_payload(patches_by_inst: dict) -> bytes:
    """Encode a dict {instrument_id: [patch_dict, ...]} as one Ixmp section payload
    (the body that follows the FourCC + length header). Instruments are written in
    ascending id order. A value may instead be {'mode': m, 'patches': [...]}: the
    entry's MODE (header byte 3 bits 2-3, TAUD_FILE_FORMAT §9.10) — 0 first match,
    1 round robin, 2 random. In mode 0 overlapping patches shadow each other, so the
    caller keeps them disjoint; in modes 1 and 2 overlapping patches are the
    alternatives a trigger takes turns among."""
    if not patches_by_inst:
        return b''
    out = bytearray()
    for inst_id in sorted(patches_by_inst):
        patches = patches_by_inst[inst_id]
        mode = 0
        if isinstance(patches, dict):
            mode = int(patches.get('mode', 0)) & 0x03
            patches = patches.get('patches') or []
        if not patches:
            continue
        iid = int(inst_id) & 0x3FF                                # 10-bit: 0..1023
        # Header is 4 bytes. byte0 = instId low 8; bytes1-2 = Uint16 count; byte3 =
        # instId high (bits 0..1 -> instId bits 8..9; the auxiliary-bin $100..$3FF selector).
        # byte3 was the Uint24 count's top byte (always 0 for the tiny real counts),
        # so a pre-2026-06-30 reader still parses legacy $00..$FF entries correctly.
        out.append(iid & 0xFF)
        cnt = len(patches)
        out += bytes([cnt & 0xFF, (cnt >> 8) & 0xFF, ((iid >> 8) & 0x03) | (mode << 2)])
        for patch in patches:
            out += encode_ixmp_patch(patch)
    return bytes(out)


def ixmp_rects(payload: bytes) -> dict:
    """An Ixmp payload's {instrument id: [(pitch start, pitch end, volume start, volume
    end, (default pan, sample pointer, detune)) of each patch]}: which notes each patch
    answers (the volumes 0..255, whichever way it keeps them), where it sits, and what it
    plays."""
    env = 54                                     # a 'v'/'p'/'f'/'P' block (_encode_env_block)
    out, pos = {}, 0
    while pos + 4 <= len(payload):
        iid = payload[pos] | (payload[pos + 3] & 0x03) << 8
        rects = out.setdefault(iid, [])
        count = payload[pos + 1] | payload[pos + 2] << 8
        pos += 4
        for _ in range(count):
            ver, p0, p1, v0, v1 = struct.unpack_from('<BHHBB', payload, pos)
            if not payload[pos + 23] & IXMP_VOL8:
                v0, v1 = v0 * 4, v1 * 4 + 3
            rects.append((p0, p1, v0, v1, (payload[pos + 24], *struct.unpack_from('<I', payload, pos + 7),
                                  *struct.unpack_from('<h', payload, pos + 21))))
            pos += 31 + (15 if ver & IXMP_VER_X else 0) + env * sum(
                bool(ver & f) for f in (IXMP_VER_V, IXMP_VER_P, IXMP_VER_F, IXMP_VER_PITCH))
            if ver & IXMP_VER_S:
                pos += 4 + 4 * (payload[pos] >> 4)
    return out


# ── ILup: sample loop lists (TAUD_FILE_FORMAT §9.23) ──────────────────────────
# A record's or a patch's sample with a list of loops, each in a PHASE of the
# note — Impulse Tracker's sustain loop and loop are [sustain, held only],
# [loop, after release only]. The sixteen-bit fields keep the one loop a reader
# without the section plays; the entry is guarded by a CRC-16 of them.

ILUP_RECORD = 0xFFFF
LOOP_FORWARD, LOOP_PINGPONG = 1, 2
LOOP_PHASE_ALWAYS, LOOP_PHASE_HELD, LOOP_PHASE_RELEASED = 0, 1, 2


def _crc16_ccitt_false(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def loops_guard(ptr: int, length: int, play_start: int, loop_start: int,
                loop_end: int, loop_mode: int) -> int:
    """The ILup guard over a sample's sixteen-bit fields as they stand in the
    file: pointer, length, play start, loop start, loop end, then the loop-mode
    byte (a record's byte 14, a patch's byte 23) with bits 3-7 cleared."""
    return _crc16_ccitt_false(struct.pack('<IHHHHB', ptr & 0xFFFFFFFF, length & 0xFFFF,
                                          play_start & 0xFFFF, loop_start & 0xFFFF,
                                          loop_end & 0xFFFF, loop_mode & 0x07))


def encode_ilup_payload(entries) -> bytes:
    """Encode ILup entries — dicts {inst, patch (ILUP_RECORD for the record's own
    sample), guard, length, play_start, loops: [(start, end, dir, phase, count)
    or (start, end, dir, phase, count, xfade, equal_power)]} — as one section
    payload, version 0, in the order given. `xfade` is a forward loop's
    crossfade in frames, `equal_power` its curve (engine spec §8.2)."""
    out = bytearray()
    for e in entries or ():
        loops = e['loops']
        if not (0 <= len(loops) <= 8):
            raise ValueError(f"ILup: {len(loops)} loops (at most 8)")
        out += struct.pack('<HHHBBII', e['inst'] & 0x3FF, e.get('patch', ILUP_RECORD) & 0xFFFF,
                           e['guard'] & 0xFFFF, 0, len(loops),
                           e['length'] & 0xFFFFFFFF, e.get('play_start', 0) & 0xFFFFFFFF)
        for lp in loops:
            a, b, d, ph, n = lp[:5]
            xf, power = (lp[5], lp[6]) if len(lp) > 5 else (0, False)
            out += struct.pack('<IIBBH', a, b, (d & 3) | ((ph & 3) << 2) | (0x10 if power else 0),
                               n & 0xFF, xf & 0xFFFF)
    return bytes(out)


def ilup_entries_for_patches(patches_by_inst: dict) -> list:
    """ILup entries for every Ixmp patch dict that carries a 'loop_list' (a list
    of (start, end, dir, phase, count)), guarded by the patch's own fields; in
    instrument order, then patch order — the order encode_ixmp_payload writes."""
    out = []
    for inst_id in sorted(patches_by_inst or {}):
        patches = patches_by_inst[inst_id]
        if isinstance(patches, dict):
            patches = patches.get('patches') or []
        for j, p in enumerate(patches):
            loops = p.get('loop_list')
            if not loops:
                continue
            out.append({'inst': int(inst_id), 'patch': j,
                        'guard': loops_guard(p.get('sample_ptr', 0), p.get('sample_length', 0),
                                             p.get('play_start', 0), p.get('loop_start', 0),
                                             p.get('loop_end', 0), p.get('loop_mode', 0)),
                        'length': p.get('sample_length', 0), 'play_start': p.get('play_start', 0),
                        'loops': loops})
    return out


def build_project_data(*, project_name: str = '',
                       author: str = '',
                       copyright_str: str = '',
                       message: str = '',
                       sample_names=None,
                       instrument_names=None,
                       pattern_names=None,
                       song_metadata=None,
                       ixmp_patches=None,
                       loop_lists=None,
                       is_64channel: bool = False) -> bytes:
    """Build the optional PROJECT DATA section payload.

    Returns the full block (8-byte magic + 8 reserved bytes + concatenated
    FourCC sections), or b'' when there's nothing to write so the caller can
    leave the header's projOff field at zero.

    When `is_64channel` is set, an xHDR (Extended header) section is emitted with
    Flags1 bit 0 (64-channel mode) — the caller MUST also set the version byte's
    xHDR bit (0x20). This forces a non-empty block even with no other sections.

    `project_name` / `author` / `copyright_str` / `message` become the four
    project strings PNam / PCom / PCpr / PMsg; each is skipped when empty.

    `instrument_names` / `pattern_names` are slot-indexed lists (entry 0 is
    typically empty since slot 0 is reserved); `sample_names` is pool-ordered
    and 0-based (entry i names pool sample i — NO reserved leading entry).
    All three are encoded as 0x1E-separated UTF-8 strings inside INam / pNam /
    SNam blocks.

    `loop_lists` is a list of ILup entries (encode_ilup_payload) — samples with
    more than one loop, such as Impulse Tracker's sustain loop and loop.

    `song_metadata` is an optional list of dicts, one per song:
        { 'index': int (0..255),
          'notation': int = 0,
          'beat_pri': int = 4,
          'beat_sec': int = 16,
          'name': str = '',
          'composer': str = '',
          'copyright': str = '' }
    """
    sections = []

    def add(fourcc: bytes, payload: bytes) -> None:
        if not payload:
            return
        sections.append(fourcc + struct.pack('<I', len(payload)) + payload)

    # xHDR (Extended header) leads when 64-channel mode is on: Flags1 bit 0 = 64ch,
    # then 255 reserved bytes (terranmon.txt §xHDR).
    if is_64channel:
        add(b'xHDR', bytes([0x01]) + b'\x00' * 255)

    if project_name:
        add(b'PNam', project_name.encode('utf-8', 'replace'))
    if author:
        add(b'PCom', author.encode('utf-8', 'replace'))
    if copyright_str:
        add(b'PCpr', copyright_str.encode('utf-8', 'replace'))
    if message:
        # PMsg is the one project string that may hold line breaks, and they are
        # LF ($0A) — a source whose message separates lines with CR (IT) or CRLF
        # must have been translated before it gets here (TAUD_FILE_FORMAT §9.2).
        add(b'PMsg', message.encode('utf-8', 'replace'))

    add(b'INam', _name_table_blob(instrument_names))
    add(b'SNam', _name_table_blob(sample_names))
    add(b'pNam', _name_table_blob(pattern_names))

    if song_metadata:
        smet = bytearray()
        for entry in song_metadata:
            idx      = entry.get('index', 0) & 0xFF
            notation = entry.get('notation', 0) & 0xFFFF
            beat_pri = entry.get('beat_pri', 4) & 0xFF
            beat_sec = entry.get('beat_sec', 16) & 0xFF
            name_b = entry.get('name', '').encode('utf-8', 'replace') + b'\x00'
            comp_b = entry.get('composer', '').encode('utf-8', 'replace') + b'\x00'
            copr_b = entry.get('copyright', '').encode('utf-8', 'replace') + b'\x00'
            payload = (struct.pack('<HBB', notation, beat_pri, beat_sec)
                       + name_b + comp_b + copr_b)
            smet.append(idx)
            smet += struct.pack('<I', len(payload))
            smet += payload
        add(b'sMet', bytes(smet))

    if ixmp_patches:
        add(b'Ixmp', encode_ixmp_payload(ixmp_patches))
    # `loop_lists`: ILup entries (encode_ilup_payload), §9.23.
    if loop_lists:
        add(b'ILup', encode_ilup_payload(loop_lists))

    if not sections:
        return b''

    return PROJECT_DATA_MAGIC + b'\x00' * 8 + b''.join(sections)


# ── Sample normalisation ─────────────────────────────────────────────────────

_FLIP_SIGN = bytes(b ^ 0x80 for b in range(256))

def unsigned8(raw: bytes, signed: bool, is_16bit: bool) -> bytes:
    """One channel's little-endian bytes as unsigned 8-bit samples: of a 16-bit
    sample (always signed) the top byte."""
    if is_16bit:
        return bytes(raw[1::2]).translate(_FLIP_SIGN)
    return bytes(raw).translate(_FLIP_SIGN) if signed else bytes(raw)


def normalise_sample_channels(raw: bytes, signed: bool, is_16bit: bool,
                              is_stereo: bool, name: str) -> list:
    """Return unsigned 8-bit sample bytes PER CHANNEL — [mono] or [left, right].

    Same depth conversion as [normalise_sample], minus the downmix: a stereo
    source keeps its two channels, which the Taud side stores as two pool spans
    tied together by an Ixmp 's' patch (terranmon.txt "Patch definition flag
    's'"). The on-disk layout is split (non-interleaved): the whole left channel
    block followed by the whole right one, as TECH.DOC lays out an S3M's and the
    later trackers their own stereo ITs and XMs.
    """
    bps      = 2 if is_16bit else 1
    chans    = 2 if is_stereo else 1
    n_frames = len(raw) // (bps * chans)
    chan_bytes = n_frames * bps
    out = []
    for c in range(chans):
        out.append(unsigned8(raw[c * chan_bytes:(c + 1) * chan_bytes], signed, is_16bit))
    if is_16bit or is_stereo:
        vprint(f"  info: '{name}' converted to unsigned 8-bit "
               f"{'stereo' if chans == 2 else 'mono'} ({n_frames} frames)")
    return out


def normalise_sample(raw: bytes, signed: bool, is_16bit: bool,
                     is_stereo: bool, name: str) -> bytes:
    """Return unsigned 8-bit mono sample bytes, downmixing/depthing as needed.

    Stereo samples are stored as a split (non-interleaved) layout — the full
    left channel block followed by the full right channel block — matching the
    on-disk format of an S3M (TECH.DOC) and of later trackers' ITs and XMs.
    """
    bps     = 2 if is_16bit else 1
    chans   = 2 if is_stereo else 1
    n_frames = len(raw) // (bps * chans)
    chan_bytes = n_frames * bps

    if not is_stereo:
        out = unsigned8(raw[:chan_bytes], signed, is_16bit)
    else:
        kind  = 'h' if is_16bit else ('b' if signed else 'B')
        left  = struct.unpack(f'<{n_frames}{kind}', raw[:chan_bytes])
        right = struct.unpack(f'<{n_frames}{kind}', raw[chan_bytes:2 * chan_bytes])
        if is_16bit:
            out = bytes([((l + r) >> 9) + 128 for l, r in zip(left, right)])
        elif signed:
            out = bytes([((l + r) >> 1) + 128 for l, r in zip(left, right)])
        else:
            out = bytes([(l + r) >> 1 for l, r in zip(left, right)])
    if is_16bit or is_stereo:
        vprint(f"  info: '{name}' converted to unsigned 8-bit mono ({len(out)} samples)")
    return out
