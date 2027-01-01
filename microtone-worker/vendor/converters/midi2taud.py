#!/usr/bin/env python3
"""midi2taud.py — Convert Standard MIDI (.mid) + SoundFont 2 (.sf2) to TSVM Taud (.taud)

Usage:
    python3 midi2taud.py song.mid soundfont.sf2 [output.taud]
                         [--perc-force-mapping BANK INST]
                         [--rpb N] [--speed N] [--fadeout N]
                         [--bend-epsilon CENTS] [--drum-keyoff]
                         [--loop] [--loop-at-eot] [--no-dedup-patterns]
                         [--realign-tempo BPM] [--quantise GRID]
                         [-v] [--no-project-data]

    # Through a Taud Sound Archive (.tsar) instead of a SoundFont:
    python3 midi2taud.py song.mid library.tsar out.tpif [--programs-json P.json]

  With a .tsar the instruments are the archive's ready-made programs, found by
  their MIDI bank and program (TAUD_SOUND_ARCHIVE.md §5) and read for the song's
  note volumes and exclusive classes (their IMid sections, §7.5): the output is
  the song alone as a Pattern Image (.tpif), its instruments numbered $01, $02, …
  in first-use order, and P.json lists the archive's program for each
  ({"programs": [n, …]}) — whoever lays the song over the archive's bank (the
  app: src/doc/tsarbank.js + combineTpif) imports those programs in that order.
  No zone is trimmed by the song: a program is the whole preset.

    # Batch / directory mode (terranmon.txt:3342-3401):
    python3 midi2taud.py midi_dir/ soundfont.sf2 [out_dir/]

  When the first argument is a DIRECTORY, every .mid/.midi inside it is compiled
  against the one SoundFont into the split Taud format: a single shared Sample and
  Instrument Image (<soundfont>.tsii) holding the instrument bank for all the songs,
  plus one Pattern Image (<song>.tpif) per MIDI carrying just that song's patterns.
  A .tpif is played by first loading its companion .tsii. The shared bank spans the
  UNION of every song's instruments, so the 256 MB sample / 255 slot budgets are shared
  too (overflow degrades exactly as in single-file mode). Instrument fadeouts encode
  SF2 release times in seconds but the engine fades per song-tick (rate ∝ BPM), so the
  shared image targets the mean of the songs' initial tempos; pass --fadeout for a
  tempo-independent step. Output directory defaults to the input directory.

Behaviour (per midi2taud.md):
  * Pitch bends are preserved as much as possible. A note starting under a
    non-zero bend triggers directly at the bent 4096-TET pitch (Taud notes
    are 4096-TET, so the trigger encodes the exact shifted pitch). Bend
    movement during a note is approximated as linear segments: each segment
    is one row carrying the exact 4096-TET target note plus tone portamento
    (G $xxxx, units/tick) sized to land on the target by row end. Jittery
    curves are simplified via --bend-epsilon (cents). RPN 0,0 pitch-bend
    range messages are honoured; bend values are computed as floats from
    the full 14-bit word (MIDIs that only drive the MSB work transparently).
    The percussion channel's bends are ignored: a GM drum kit plays every key
    at its own pitch, so a synth does not bend it, and a file that sends one
    there (by accident or for a part played elsewhere) would detune the kit.
  * Both MIDI key-off idioms — real note-off messages and note-on with
    velocity 0 — are translated into Taud KEY_OFF. Percussion-channel
    key-offs are dropped by default (GM percussion ignores note-off, and
    emitting them would chop one-shot drum tails); --drum-keyoff re-enables.
    A note only a handful of MIDI ticks long lands on the fine tick it started
    on; it is held to MIN_NOTE_FT, as is one the source itself gave no length.
    This matters most for percussion, where a one-tick note-on is the ordinary
    idiom precisely because note-off is ignored. A note-off on the tick its note
    began is first asked whose it is: where the key was struck over a note of
    its own that still waits for its note-off, it is that older note's
    (extract_song).
  * The SF2 key/velocity sample-layering model is recreated faithfully. Each
    preset's zones are partitioned into the fewest mutually-DISJOINT layers
    (--max-layers cap, default 4); each layer becomes one normal Taud instrument
    with its zones as Ixmp patches. A patch's volume range is a range of NOTE
    VOLUME, which the engine plays as linear amplitude, so a zone's velocity range
    is mapped through the SoundFont's own velocity→attenuation curve (the SF2
    spec's default 960 cB concave modulator, (vel/127)² in amplitude, unless the
    bank overrides it) — and every note is written at the volume the SoundFont
    plays it at. Timbre and level then agree: the layer a note selects is the layer that
    sounds at that loudness (see VelAxis). A preset
    needing >1 layer is emitted as a Metainstrument (terranmon.txt "Metainstrument
    definition"): the note references the meta slot and the engine fans out one
    voice per matching layer, so SF2's simultaneous layering (and detune-stacks)
    now sound — overlapping zones are no longer dropped. Single-layer presets stay
    plain instruments. Stereo SF2 samples are mixed to mono. Unused instruments and
    the samples nothing references are trimmed; each preset's full zone map is kept
    as Ixmp patches so the imported instruments stay playable beyond the notes this
    song happens to use (--trim-unused-patches restores the old trim-to-triggered
    behaviour for the smallest file).
  * The SF2 volume-envelope ADSR is preserved on the (instrument-scope) Taud
    volume envelope: delay/attack/hold/decay nodes and a sustain level. A sound
    that HOLDS (its sustain within HOLD_DB of its peak) has the SF2 *release
    segment* there too, as the nodes after its sustain node, falling evenly in
    dB as the spec's does. One still falling when its key is let go cannot — a
    release leg starts at the sustain node's level, not the note's — and has
    the Volume Fadeout instead, which starts from anywhere but is linear in
    amplitude: it lasts as long as the release takes to fall 20 dB
    (_zone_fadeout).
    Per-layer Ixmp patches carry their own envelope and fadeout where they differ.
    The canonical zone's ADSR represents the instrument.
  * Polyphony rides the engine's New Note Action (matching MIDI semantics):
    every instrument (drum kits included) gets NNA = Release, so a voice
    column is reusable the moment its note releases — the release/fade tail
    moves to a background ghost on the next trigger and dies over its own
    release time. Voice budget defaults to 64 columns (--max-voices) — the
    song only becomes a 64-lane one when it needs more than 32; overflow
    releases the oldest pedal-held or soonest-ending note early, not cut.
  * SF2 exclusiveClass (gen 57) is honoured on the percussion channel: a new note
    in a class chokes any ringing note of the same class (e.g. a closed hi-hat
    silences a ringing open hi-hat) within the same preset, as the spec scopes it.
    The choke is the new fast note-fade (note 0x0004, ~0.3 s) emitted at the next
    same-class onset; without it long percussion tails wash over the whole beat.
  * Sub-row timing is carried by S $Dx note delays (one row = `--speed`
    ticks; one beat = `--rpb` rows). The grid (Tickspeed + RPB) is auto-set by
    default from the tempo map, the MIDI time signatures and onset-subdivision
    analysis: rpb·speed fine-ticks per beat is chosen to represent the finest
    subdivision actually used, keep every tempo inside the Taud BPM register
    (25..1048), and stay near the proven 24-fts/beat grid — so plain 4/4 @ 120
    BPM still reproduces the old speed 6 / rpb 4. Passing --rpb or --speed pins
    that axis and auto-fits the other; pass both to fully override. As a final
    step, a bend- or polyphony-heavy song with rpb < 8 has its rpb doubled (and
    speed halved, so F and the tempo are unchanged) up to 8: the extra rows give
    key-offs, exclusiveClass chokes, bend portamento (G) and channel-volume (M)
    effects more distinct rows to land on, so fewer are eaten by same-row / per-
    cell-slot collisions. Disabled by pinning --rpb or --speed.
    MIDI tempo changes map to T $xx00 set-tempo effects (or the T $FFxx…$FCxx
    extended set-tempo above 280 BPM); channel volume /
    expression (CC7 × CC11) map to M $xx00 lane-volume effects so they
    never disturb the velocity-driven patch selection axis. Both pass through
    the spec's default 960 cB concave modulators, as velocity does: the lane volume
    is (CC7/127)² × (CC11/127)², not the plain product.
  * A MIDI whose declared tempo does not describe its own events — the beat is
    1.2 or 1.35 quarter notes long, so bar lines fall mid-phrase and rows per
    beat means nothing — can be put back on a sane grid with --realign-tempo.
    Every tick and every tempo is multiplied by one factor, so the performance
    is untouched in real time and the music's own beat becomes one quarter note;
    the file then declares the tempo it actually plays at. Pass the real tempo
    in BPM, or bare --realign-tempo to infer it from the onsets (an IOI comb
    for the grid period, a coherence sweep to sharpen it, then the metrical
    level from the accents and the plausibility of the tempo — it reports what
    it chose and the other readings of the same grid). Nothing is snapped by
    this: --quantise is a separate, later step, and the two compose.
  * Cues are broken at every time-signature change, and each section is packed
    into whole-bar cues (the largest multiple of its bar length that fits in 64
    rows) so the tracker's bar/beat highlighting (sMet beat divisions) lines up
    with the music.
  * Byte-identical patterns are pooled into one copy by default (a repeated bar,
    and every silent column, costs one pattern for the whole song). The cue sheet
    then references the same pattern from several cues, so an edit to one of them
    changes all of its occurrences; --no-dedup-patterns gives every cue×voice
    cell its own private pattern instead, which is what you want when the import
    is a starting point for editing rather than a finished song.
  * Looping. A MIDI that carries its own loop markers is ALWAYS made to loop at
    those points (regardless of --loop); --loop additionally loops a marker-less
    MIDI start-to-end. Recognised loop-marker conventions (case-insensitive,
    first occurrence wins; resolved in this priority):
      - FF 06 / FF 01 text STARTING with "loops" (loop start) / "loope" (end);
      - CC #116 (loop start) + CC #117 (loop end);
      - CC #110 (loop start) + CC #111 (loop end);
      - CC #111 alone = loop START, loop end = End-of-Track (FF 2F 00).
    A missing loop end defaults to End-of-Track. The loop is realised as a cue
    jump: when it spans complete full-length cues from a cue boundary, the final
    cue's HALT is replaced with a JMP back to the loop-start cue; otherwise an
    in-pattern order jump (effect B → loop-start cue, plus effect C → row when
    the loop start is mid-cue) is placed on the last looped row. Cues after the
    loop end are dropped.
    --loop (whole song) rounds its loop-end UP to the next bar line by default,
    so the loop seam stays on the beat grid (and usually lands on a full cue → a
    clean JMP); --loop-at-eot loops exactly at End-of-Track instead. Bar rounding
    never applies to explicit MIDI loop markers — those loop verbatim.
"""

import argparse
import array
import bisect
import cmath
import copy
import json
import math
import os
import struct
import sys

from taud_common import (
    set_verbose, vprint, warn, print_warnings, fit_rate,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    TAUD_KIND_FULL, TAUD_KIND_SAMPLEINST, TAUD_KIND_PATTERN,
    MINUFLOAT_LUT,
    SAMPLEBIN_SIZE, INSTBIN_SIZE, SAMPLEINST_SIZE, SAMPLE_LEN_LIMIT, SAMPLE_POOL_MAX, pool_size_for,
    is_image_size,
    PATTERN_ROWS, PATTERN_BYTES, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    MAX_VOICES, CUE_SIZE_64, NUM_CUES_64, XHDR_FLAG, EMPTY_CUE_64,
    CUE_EMPTY, EMPTY_CUE, finalize_cue_sheet, set_cue_instruction,
    NOTE_NOP, NOTE_KEYOFF, NOTE_FASTFADE, TAUD_C4,
    TOP_B, TOP_C, TOP_E, TOP_F, TOP_G, TOP_M, TOP_S, TOP_T,
    SEL_SET, SEL_FINE,
    CELL_BYTES, COL_EMPTY, INST_VOLENV8, vcol_set, pcol_set, note_pitch, put_cell, blank_pattern,
    CUE_INST_NOP, CUE_INST_HALT,
    resample_linear, loop_resample_ratio, scale_loop,
    encode_cue, deduplicate_patterns, encode_song_entry,
    compress_blob, build_project_data, cue_instruction_len,
    cue_instruction_halt_at, cue_instruction_jump,
    last_note_cue_index, nearest_minifloat,
    IXMP_PAN_NO_OVERRIDE, IXMP_CHAN_DISCRETE, atten_cb_to_octet, ixmp_rects,
    TAUD_BPM_MIN, TAUD_BPM_MAX, tempo_effect_arg,
    renumber_patterns_lane_major,
)

import tsar

SIGNATURE = b'midi2taud/TSVM'   # 14 bytes

# Shortest length, in fine ticks, a note is allowed to come out with. A note
# only a handful of MIDI ticks long lands on the same fine tick it started on —
# the Taud grid is coarser than the performance — and one of no length at all
# cannot be written. Dropping those silently deleted
# PERCUSSION above all: GM drums ignore note-off, so sequencers write drum hits
# as the shortest note they can, one or two ticks, and a whole kit could vanish
# from a converted song. (Measured on flourish.mid: 50 notes lost, 49 of them on
# channel 10.) It was phase-dependent too — the same 10-tick note survived or
# died depending on which tick it started on, because the ft conversion rounds.
# One fine tick is the shortest length the grid can hold, and it is enough:
# a drum keeps its trigger and no key-off (so the sample rings out in full),
# and a melodic note is let go a tick on, inside its own row (_off_in_row). A note-on and a note-off on one MIDI tick are held to it
# too: a synth sounds them (FluidSynth for 10 ms, its synth.min-note-length).
MIN_NOTE_FT = 1

# Keys that are not a semitone apart share a patch, tuned at their middle, only
# while none of them is further than this from its own pitch (_key_patches).
KEY_TUNE_CENTS = 0.5

UNITS_PER_SEMI = 4096.0 / 12.0  # 4096-TET units per 12-TET semitone

# Note delays (S $Dx) always sit in the SECOND effect column, so they never
# compete for the first: the engine reads an S $Dx in either (row.c
# s_delay_arg), and a tone portamento goes in the first (engines before
# 2026-12-31 read it in no other). A delay holds its whole cell back, the first effect with the note, so
# a tempo goes where nothing waits (_cell_wait). A cell's 'prio' describes its
# FIRST effect alone. Higher wins when a later pass needs that slot: T tempo is
# global and may evict G/M; M only takes free slots (the first, else the
# second). PRIO_DELAY is the bound below which an effect may be evicted.
PRIO_FREE  = 0
PRIO_M     = 1
PRIO_PORTA = 2
PRIO_DELAY = 3
PRIO_TEMPO = 4


def _cell_wait(c) -> int:
    """The ticks a cell waits: its S $Dx, which holds back all of it."""
    op, arg = (c.get('eff2') if c else None) or (0, 0)
    return arg >> 8 & 0xF if op == TOP_S and arg >> 12 == 0xD else 0


def key_to_noteval(key: float) -> float:
    """MIDI key (float, 60 = middle C) → Taud pitch (C4 = 0x5000), to the
    sixteenth of a 4096-TET unit a format-3 cell holds (65536-TET)."""
    return note_pitch(TAUD_C4 + (key - 60.0) * UNITS_PER_SEMI)


# ── MIDI parser ───────────────────────────────────────────────────────────────

def _read_varlen(data: bytes, pos: int):
    val = 0
    while True:
        b = data[pos]; pos += 1
        val = (val << 7) | (b & 0x7F)
        if not (b & 0x80):
            return val, pos


def _parse_track(data: bytes, pos: int, end: int) -> list:
    """Parse one MTrk body → list of (abs_tick, event_tuple)."""
    evs = []
    tick = 0
    status = 0
    while pos < end:
        delta, pos = _read_varlen(data, pos)
        tick += delta
        if pos >= end:
            break
        b = data[pos]
        if b & 0x80:
            status = b
            pos += 1
        elif status < 0x80:
            warn('tracks', f"  warning: corrupt track data at {pos:#x}, truncating track")
            break

        if status == 0xFF:                       # meta
            mtype = data[pos]; pos += 1
            ln, pos = _read_varlen(data, pos)
            payload = data[pos:pos+ln]; pos += ln
            if mtype == 0x51 and ln >= 3:
                uspq = int.from_bytes(payload[:3], 'big')
                if uspq > 0:
                    evs.append((tick, ('tempo', 60000000.0 / uspq)))
            elif mtype == 0x03:
                txt = payload.decode('latin-1', errors='replace').strip()
                if txt:
                    evs.append((tick, ('title', txt)))
            elif mtype in (0x01, 0x06):                # text (0x01) / marker (0x06)
                # Loop points by text convention: a marker/text whose ASCII
                # STARTS with "loops" / "loope" (case-insensitive) — see the
                # loop-convention list in the module docstring.
                tag = payload.decode('latin-1', errors='replace').strip().lower()
                if tag.startswith('loops'):
                    evs.append((tick, ('loopstart',)))
                elif tag.startswith('loope'):
                    evs.append((tick, ('loopend',)))
            elif mtype == 0x58 and ln >= 2:        # time signature (FF 58 04 nn dd cc bb)
                # nn = numerator, dd = denominator as a negative power of 2
                # (2 = quarter, 3 = eighth). cc/bb (clocks-per-click, 32nds-per-
                # quarter) carry no information the Taud grid needs.
                evs.append((tick, ('timesig', payload[0], payload[1])))
            elif mtype == 0x2F:
                evs.append((tick, ('eot',)))
                break
            status = 0                           # meta cancels running status
        elif status in (0xF0, 0xF7):             # sysex
            ln, pos = _read_varlen(data, pos)
            pos += ln
            status = 0
        else:
            hi = status & 0xF0
            ch = status & 0x0F
            if hi in (0xC0, 0xD0):
                d1 = data[pos]; pos += 1
                if hi == 0xC0:
                    evs.append((tick, ('prog', ch, d1)))
            else:
                d1 = data[pos]; d2 = data[pos+1]; pos += 2
                if hi == 0x90:
                    if d2 > 0:
                        evs.append((tick, ('on', ch, d1, d2)))
                    else:
                        evs.append((tick, ('off', ch, d1)))   # vel-0 idiom
                elif hi == 0x80:
                    evs.append((tick, ('off', ch, d1)))
                elif hi == 0xB0:
                    evs.append((tick, ('cc', ch, d1, d2)))
                elif hi == 0xE0:
                    evs.append((tick, ('bend', ch, (d2 << 7) | d1)))
                # 0xA0 polyphonic aftertouch: ignored
    return evs


def parse_midi(path: str):
    """Returns (division, merged_events). division: ('ppq', tpq) or
    ('smpte', fps, tpf). merged_events: [(tick, seq, event_tuple)] sorted."""
    with open(path, 'rb') as f:
        data = f.read()

    if data[:4] == b'RIFF':                      # RMID wrapper
        pos = 12
        while pos + 8 <= len(data):
            cid = data[pos:pos+4]
            sz  = struct.unpack_from('<I', data, pos+4)[0]
            if cid == b'data':
                data = data[pos+8 : pos+8+sz]
                break
            pos += 8 + sz + (sz & 1)

    if data[:4] != b'MThd':
        sys.exit("error: not a MIDI file (bad MThd magic)")
    hlen = struct.unpack_from('>I', data, 4)[0]
    fmt, ntrk, div = struct.unpack_from('>HHH', data, 8)
    if fmt == 2:
        warn('merged', "  warning: SMF format 2 — tracks merged on a shared timeline")

    if div & 0x8000:
        fps = -struct.unpack_from('b', data, 12)[0]
        tpf = div & 0xFF
        division = ('smpte', fps, tpf)
    else:
        division = ('ppq', max(1, div))

    pos = 8 + hlen
    merged = []
    seq = 0
    tracks_found = 0
    # Per-channel display name. Each MIDI track's FF 03 name votes for the
    # channels it plays note-ons on, weighted by note count; a channel is named
    # after whichever named track drives it most (usually 1:1 in GM Format-1
    # files). The conductor track's name — no note-ons — votes for nothing and
    # stays the song title. Falls back downstream to the preset name, then "Ch{n}".
    chan_name_votes = {}
    while pos + 8 <= len(data) and tracks_found < ntrk:
        cid = data[pos:pos+4]
        sz  = struct.unpack_from('>I', data, pos+4)[0]
        body_start = pos + 8
        pos = body_start + sz
        if cid != b'MTrk':
            continue
        tracks_found += 1
        track_name = None
        on_counts = {}
        for tick, ev in _parse_track(data, body_start, min(pos, len(data))):
            if ev[0] == 'title' and track_name is None:
                track_name = ev[1]
            elif ev[0] == 'on':
                on_counts[ev[1]] = on_counts.get(ev[1], 0) + 1
            merged.append((tick, seq, ev))
            seq += 1
        if track_name:
            for ch, cnt in on_counts.items():
                votes = chan_name_votes.setdefault(ch, {})
                votes[track_name] = votes.get(track_name, 0) + cnt
    merged.sort(key=lambda e: (e[0], e[1]))
    channel_names = {ch: max(votes.items(), key=lambda kv: kv[1])[0]
                     for ch, votes in chan_name_votes.items()}
    return division, merged, channel_names


# ── Note / controller extraction ──────────────────────────────────────────────

class Note:
    __slots__ = ('ch', 'key', 'vel', 'start_ft', 'end_ft', 'inst_key',
                 'bend0', 'slot', 'voice', 'drum', 'pedal_ft', 'excl_cut_ft',
                 'start_tick', 'vol8')
    def __init__(self, ch, key, vel, start_ft, inst_key, bend0, start_tick=0):
        self.ch       = ch
        self.key      = key
        self.vel      = vel
        self.start_ft = start_ft
        # The SOURCE tick the note-on sat on: what tells a note-off on that very
        # tick, and a note the source itself gave no length, from one the
        # fine-tick grid collapsed (extract_song).
        self.start_tick = start_tick
        self.end_ft   = None
        self.inst_key = inst_key
        self.bend0    = bend0
        self.slot     = 0
        self.voice    = -1
        self.drum     = (inst_key[0] == 'd')
        self.pedal_ft = None     # physical key-up time when only the pedal holds it
        self.excl_cut_ft = None  # ft at which a same-exclusiveClass note chokes this one
        self.vol8     = None     # the note volume 0..255 its cell carries, and selects zones at (assign_note_volumes)


class _ChState:
    __slots__ = ('bank', 'prog', 'rpn_msb', 'rpn_lsb', 'range_semi',
                 'range_cents', 'cur_bend', 'bend_ft', 'bend_val',
                 'cc7_ft', 'cc7_val', 'cc11_ft', 'cc11_val',
                 'cc10_ft', 'cc10_val', 'sus', 'pending', 'active', 'owed')
    def __init__(self):
        self.bank = 0
        self.prog = 0
        self.rpn_msb = 0x7F
        self.rpn_lsb = 0x7F
        self.range_semi  = 2
        self.range_cents = 0
        self.cur_bend = 0.0
        self.bend_ft  = [0];   self.bend_val = [0.0]
        self.cc7_ft   = [0];   self.cc7_val  = [100]    # GM default
        self.cc11_ft  = [0];   self.cc11_val = [127]
        self.cc10_ft  = [];    self.cc10_val = []       # empty = never set
        self.sus = False
        self.pending = []        # notes held by the sustain pedal
        self.active  = {}        # key → Note
        self.owed    = {}        # key → notes struck over, their note-offs still to come


def _curve_at(fts: list, vals: list, ft: int, default):
    i = bisect.bisect_right(fts, ft) - 1
    return vals[i] if i >= 0 else default


def _curve_over(fts: list, vals: list, a: int, b: int, struck: bool, default):
    """What a controller comes to over the fine ticks [a, b) of one row, which can say one
    value: what it has as the row's note is struck, else in the row's middle, so that a
    fade runs as much ahead of the source as behind it. Where it moves three times or
    more in there (an LFO written out, a fast fade) it is the mean, or a swing quicker
    than the rows would freeze wherever they happened to catch it."""
    i, j = bisect.bisect_right(fts, a), bisect.bisect_left(fts, b)
    if j - i < 3:
        return _curve_at(fts, vals, a if struck else (a + b) // 2, default)
    total, at, now = 0.0, a, vals[i - 1] if i else default
    for k in range(i, j):
        total += now * (fts[k] - at)
        at, now = fts[k], vals[k]
    return (total + now * (b - at)) / (b - a)


def _curve_push(fts: list, vals: list, ft: int, val):
    if fts and fts[-1] == ft:
        vals[-1] = val
    else:
        fts.append(ft); vals.append(val)


class Song:
    __slots__ = ('notes', 'channels', 'tempo_ft', 'tempo_bpm', 'title', 'end_ft',
                 'timesig_ft', 'timesig', 'loop_start_ft', 'loop_end_ft', 'eot_ft',
                 'track_names',
                 # slot → what a note on it can strike (note_zones): a list of its layers,
                 # each ([(pitch lo, pitch hi, volume lo, volume hi, sound) of a patch], the
                 # base record's sound); a sound is (pan, sample, detune). Where a bend must
                 # not carry a note over, and what the channel's pan is added to.
                 'zones')


# CC numbers used as loop start / end markers by various sequencers (see the
# loop-convention list in the module docstring). Values are ignored — only the
# tick matters.
CC_LOOP_START_A = 110    # 0x6E  (paired with CC 111 as end)
CC_LOOP_END_A   = 111    # 0x6F  (also a loop-START when 110 is absent → end = EoT)
CC_LOOP_START_B = 116    # 0x74
CC_LOOP_END_B   = 117    # 0x75


def _resolve_loop(text_start, text_end, cc, eot_ft, max_ft):
    """Resolve the song's loop region (start_ft, end_ft) from the collected loop
    markers, or (None, None) when the MIDI defines none. `cc` maps each loop CC
    number to its first occurrence ft. Priority: text markers > CC 116/117 >
    CC 110/111 > CC 111-only (RPG-Maker style; loop-end = End-of-Track). An
    absent end falls back to End-of-Track (or the last event when no EoT)."""
    end_default = eot_ft if eot_ft is not None else max_ft
    if text_start is not None or text_end is not None:
        return (text_start if text_start is not None else 0,
                text_end   if text_end   is not None else end_default)
    if CC_LOOP_START_B in cc:
        return cc[CC_LOOP_START_B], cc.get(CC_LOOP_END_B, end_default)
    if CC_LOOP_START_A in cc:                       # 110 present ⇒ 111 is the end
        return cc[CC_LOOP_START_A], cc.get(CC_LOOP_END_A, end_default)
    if CC_LOOP_END_A in cc:                          # 111 alone ⇒ it is the start
        return cc[CC_LOOP_END_A], end_default
    return None, None


def extract_song(division, merged, rpb: int, speed: int) -> Song:
    """Walk merged MIDI events, producing note instances (with both key-off
    idioms resolved to a definite end time), per-channel bend/CC curves, and
    the tempo map — all on the Taud fine-tick (ft) grid where one row =
    `speed` fts and one beat = `rpb` rows."""
    if division[0] == 'ppq':
        tpq = division[1]
        def to_ft(tick):
            return round(tick * rpb * speed / tpq)
    else:
        _, fps, tpf = division
        tps = max(1.0, float(fps * tpf))         # ticks per second
        # SMPTE timing has no musical beats: pin a 120 BPM equivalent grid.
        def to_ft(tick):
            return round((tick / tps) * 2.0 * rpb * speed)
        vprint("  info: SMPTE division — pinned to a 120 BPM-equivalent grid")

    chs = [_ChState() for _ in range(16)]
    notes = []
    tempo_ft, tempo_bpm = [], []
    timesig_ft, timesig = [], []          # ft → (numerator, denom_power)
    title = None
    max_ft = 0
    max_tick = 0
    loop_text_start = loop_text_end = None    # FF 06/01 "loops"/"loope" ft
    loop_cc = {}                              # loop CC number → first occurrence ft
    eot_ft = None                             # latest End-of-Track ft (loop-end fallback)

    extended = [0]      # notes rescued by the MIN_NOTE_FT floor, for the log
    no_length = []      # notes the source ended on the tick they began

    def end_note(n: Note, ft: int, tick: int, floor: bool = True):
        """Close `n` at fine tick `ft` (source tick `tick`), MIN_NOTE_FT after
        its start at the soonest — see the constant.

        `floor=False` is the RE-STRIKE case: the note is being closed because
        the same key sounds again, so the floor must not push its end past its
        own successor. Two hits of one key on one fine tick are a thing the
        grid cannot hold either way, and dropping the first is what happens to
        any two events that land on one cell.
        """
        if n.end_ft is not None:
            return
        end = max(ft, n.start_ft)
        if floor and end < n.start_ft + MIN_NOTE_FT:
            end = n.start_ft + MIN_NOTE_FT
            if tick > n.start_tick:
                extended[0] += 1
            else:
                no_length.append(n)
        n.end_ft = end

    # The note-offs whose key has another note-off for its next event. Where a
    # key is struck while an older note of it still sounds (two tracks on one
    # channel, or a legato repeat) and a note-off comes on that same tick, the
    # note-off is the OLDER one's: the new note's own is the one that follows.
    # Read as the new note's it left a note of no length, and its real end with
    # nothing to close.
    another_off, coming = set(), {}
    for _tick, seq, ev in reversed(merged):
        if ev[0] in ('on', 'off'):
            if ev[0] == 'off' and coming.get(ev[1:3]) == 'off':
                another_off.add(seq)
            coming[ev[1:3]] = ev[0]
    overlapped = 0

    for tick, seq, ev in merged:
        ft = to_ft(tick)
        if ft > max_ft:
            max_ft = ft
        if tick > max_tick:
            max_tick = tick
        kind = ev[0]

        if kind == 'on':
            _, ch, key, vel = ev
            st = chs[ch]
            prev = st.active.pop(key, None)
            if prev is not None:                 # re-strike: close the old one
                end_note(prev, ft, tick, floor=False)
                st.owed[key] = st.owed.get(key, 0) + 1
            ik = ('d', st.prog) if ch == 9 else ('m', st.bank, st.prog)
            n = Note(ch, key, vel, ft, ik, st.cur_bend, tick)
            st.active[key] = n
            notes.append(n)

        elif kind == 'off':
            _, ch, key = ev
            st = chs[ch]
            owed = st.owed.get(key, 0)
            n = st.active.get(key)
            if owed and (n is None or (tick == n.start_tick and seq in another_off)):
                st.owed[key] = owed - 1          # an older note's, not n's
                overlapped += n is not None
            elif n is not None:
                del st.active[key]
                if st.sus:
                    n.pedal_ft = ft
                    st.pending.append(n)
                else:
                    end_note(n, ft, tick)

        elif kind == 'bend':
            _, ch, val14 = ev
            if ch == 9:
                # GM percussion: a drum kit sounds every key at its own pitch,
                # and a synth does not bend it — a bend sent here would detune
                # the whole kit (PM3 M006.MID sends one, +2 semitones).
                continue
            st = chs[ch]
            # MUST be float maths: 14-bit word (or MSB-only 7-bit source,
            # which simply leaves the low 7 bits zero) → ±range semitones.
            norm  = (float(val14) - 8192.0) / 8192.0
            semis = norm * (st.range_semi + st.range_cents / 100.0)
            st.cur_bend = semis
            _curve_push(st.bend_ft, st.bend_val, ft, semis)

        elif kind == 'cc':
            _, ch, num, val = ev
            st = chs[ch]
            if num in (CC_LOOP_START_A, CC_LOOP_END_A,
                       CC_LOOP_START_B, CC_LOOP_END_B):
                loop_cc.setdefault(num, ft)        # first occurrence wins
            if num == 0:
                st.bank = val
            elif num == 7:
                _curve_push(st.cc7_ft, st.cc7_val, ft, val)
            elif num == 10:
                _curve_push(st.cc10_ft, st.cc10_val, ft, val)
            elif num == 11:
                _curve_push(st.cc11_ft, st.cc11_val, ft, val)
            elif num == 64:
                if val >= 64:
                    st.sus = True
                else:
                    st.sus = False
                    for n in st.pending:
                        end_note(n, ft, tick)
                    st.pending.clear()
            elif num == 100:
                st.rpn_lsb = val
            elif num == 101:
                st.rpn_msb = val
            elif num in (98, 99):                # NRPN deselects RPN
                st.rpn_msb = st.rpn_lsb = 0x7F
            elif num == 6:
                if st.rpn_msb == 0 and st.rpn_lsb == 0:
                    st.range_semi = val
            elif num == 38:
                if st.rpn_msb == 0 and st.rpn_lsb == 0:
                    st.range_cents = val
            elif num in (120, 123):              # all sound / notes off
                for n in list(st.active.values()):
                    end_note(n, ft, tick)
                st.active.clear()
                for n in st.pending:
                    end_note(n, ft, tick)
                st.pending.clear()
            elif num == 121:                     # reset all controllers
                st.cur_bend = 0.0
                _curve_push(st.bend_ft, st.bend_val, ft, 0.0)
                _curve_push(st.cc11_ft, st.cc11_val, ft, 127)
                st.sus = False
                for n in st.pending:
                    end_note(n, ft, tick)
                st.pending.clear()
                st.rpn_msb = st.rpn_lsb = 0x7F

        elif kind == 'prog':
            _, ch, val = ev
            chs[ch].prog = val

        elif kind == 'tempo':
            tempo_ft.append(ft); tempo_bpm.append(ev[1])

        elif kind == 'timesig':
            sig = (ev[1], ev[2])
            if timesig_ft and timesig_ft[-1] == ft:
                timesig[-1] = sig             # last event at this ft wins
            elif not timesig or timesig[-1] != sig:
                timesig_ft.append(ft); timesig.append(sig)

        elif kind == 'title':
            if title is None:
                title = ev[1]

        elif kind == 'loopstart':
            if loop_text_start is None:
                loop_text_start = ft
        elif kind == 'loopend':
            if loop_text_end is None:
                loop_text_end = ft
        elif kind == 'eot':
            if eot_ft is None or ft > eot_ft:
                eot_ft = ft

    # Close anything still ringing at end-of-file (`max_tick` is the last event
    # in the file): notes the source never ended.
    for st in chs:
        for n in list(st.active.values()):
            end_note(n, max_ft, max_tick)
        st.active.clear()
        for n in st.pending:
            end_note(n, max_ft, max_tick)
        st.pending.clear()

    if extended[0]:
        vprint(f"  info: {extended[0]} note(s) shorter than one fine tick held "
               f"to {MIN_NOTE_FT} (they would have been dropped)")
    if overlapped:
        vprint(f"  info: {overlapped} note-off(s) on the tick a key was struck again "
               f"taken as the older note's")
    # Of the notes the source gave no length, one a key and fine tick is held:
    # the loudest, and none where another note of that key begins there anyway.
    if no_length:
        short = {id(n) for n in no_length}
        held = {(n.ch, n.key, n.start_ft) for n in notes if n.end_ft > n.start_ft and id(n) not in short}
        rescued = 0
        for n in sorted(no_length, key=lambda n: -n.vel):
            place = (n.ch, n.key, n.start_ft)
            if place in held:
                n.end_ft = n.start_ft
            else:
                held.add(place)
                rescued += 1
        vprint(f"  info: {rescued} note(s) with no length in the file held to {MIN_NOTE_FT} fine tick")
    # What has no length now is a key struck twice on one fine tick: the other
    # strike sounds.
    dropped = sum(n.end_ft <= n.start_ft for n in notes)
    if dropped:
        vprint(f"  info: {dropped} note(s) struck again on the same fine tick left out")
    notes = [n for n in notes if n.end_ft > n.start_ft]
    notes.sort(key=lambda n: (n.start_ft, n.ch, n.key))

    song = Song()
    song.notes     = notes
    song.channels  = chs
    song.tempo_ft  = tempo_ft
    song.tempo_bpm = tempo_bpm
    song.timesig_ft = timesig_ft
    song.timesig    = timesig
    song.title     = title
    song.end_ft    = max_ft
    song.eot_ft = eot_ft
    song.track_names = {}    # channel → MIDI FF03 name; filled by load_midi_song
    song.loop_start_ft, song.loop_end_ft = _resolve_loop(
        loop_text_start, loop_text_end, loop_cc, eot_ft, max_ft)
    return song


# ── Quantisation (item 168; OFF unless --quantise is passed) ──────────────────

# Beat subdivisions --quantise accepts as a grid. 'auto' takes the subdivision
# the onset analyser detected — the grid the piece is actually written on —
# and 'row' takes the Taud row grid, which is the finest timing a tracker can
# spell without an S $Dx note delay.
QUANTISE_GRIDS = (1, 2, 3, 4, 6, 8, 12, 16, 24, 32)


def resolve_quantise_grid(spec, division, merged, rpb: int) -> int:
    """--quantise's GRID → a beat subdivision. 'row' is the row grid; 'auto' is
    the detected onset subdivision (the row grid for SMPTE timing, which has no
    musical beat to analyse)."""
    if spec == 'row':
        return max(1, rpb)
    if spec == 'auto':
        if division[0] != 'ppq':
            return max(1, rpb)
        onsets = [tick for (tick, _seq, ev) in merged if ev[0] == 'on']
        return max(1, _detect_subdivision(onsets, division[1]))
    return int(spec)


def quantise_notes(song: Song, rpb: int, speed: int, denom: int,
                   strength: float) -> tuple:
    """Snap notes onto a 1/`denom`-of-a-beat grid, `strength` (0..1) of the way.

    BOTH ENDS move: the onset and the key-off are each snapped, so a quantised
    note starts on the grid and lasts a whole number of grid steps. Moving only
    the onset would leave every release exactly as ragged as it was played,
    which is half a job — a phrase quantised that way still has its key-offs
    scattered across the ticks between rows.

    A note whose two ends land on the SAME grid point keeps the length it was
    played with, from there: lengthening it to a full step would turn a drum hit
    or a grace note into a sixteenth, and there is no shorter step to give it.

    `strength` is the answer to the warning this option prints: at 100 the grid
    wins outright, and at (say) 50 everything moves half way to it, which
    tightens sloppy playing while leaving a deliberate push or drag audible.
    Both ends take the same strength, so a partly-quantised note keeps a
    proportionate amount of its own length.

    Runs before apply_exclusive_class, so percussion chokes are measured from
    the quantised onsets. Returns (moved, worst_shift, mean_shift) in fine
    ticks over the ENDS THAT MOVED (onsets and key-offs counted alike), plus the
    two accidental-overlap counts — notes shortened, and notes that collapsed
    onto another strike of the same key and were dropped — for the log line.
    """
    step = (rpb * speed) / denom
    if step <= 0.0 or not song.notes:
        return 0, 0, 0.0, 0, 0

    def snap(ft: int) -> int:
        """`ft` pulled `strength` of the way to its nearest grid point."""
        target = round(ft / step) * step
        return ft + int(round((target - ft) * strength))

    moved = 0
    total = 0
    worst = 0
    for n in song.notes:
        start = max(0, snap(n.start_ft))          # never before the song starts
        end = snap(n.end_ft)
        if end <= start:
            end = start + max(MIN_NOTE_FT, n.end_ft - n.start_ft)
        for was, now in ((n.start_ft, start), (n.end_ft, end)):
            if was != now:
                moved += 1
                total += abs(now - was)
                worst = max(worst, abs(now - was))
        if n.pedal_ft is not None:
            # The physical key-up rides between the two, wherever they land.
            n.pedal_ft = min(max(n.pedal_ft + (start - n.start_ft), start), end)
        n.start_ft, n.end_ft = start, end

    # ── accidental overlaps ──────────────────────────────────────────────────
    # Quantising puts every boundary on the grid, so an overlap it leaves is a
    # whole number of steps — a real chord, a real pedal, a real held bass.
    # The exception is a note whose two ends collapsed onto ONE grid point: it
    # keeps its length, less than a step, and that is the only way an
    # overlap SHORTER than a step can exist afterwards. (Measured on Temjin.mid
    # and Cuba Baion.mid: every single sub-step overlap has such a note as
    # its earlier half — 1139 of 1139 and 55 of 55.) So "shorter than one step"
    # is an exact test for "this pass caused it", and this pass cleans it up.
    #
    # Only within one (channel, KEY): nothing can strike one key twice at once,
    # so an overlap there is impossible in the source and definitionally an
    # artefact. Same channel, DIFFERENT key is left alone — 1005 of Temjin's
    # 1139 are that, nearly all on channel 10, and they are a kick sounding
    # under a hi-hat. Shortening those would be cutting up a drum kit, and it
    # would buy nothing: _note_end_row frees a drum's column after ONE ROW
    # whatever its end_ft says, and a one-fine-tick overlap between two melodic
    # notes almost never crosses a row boundary either, so neither costs a
    # voice column in the first place.
    trimmed = collapsed = 0
    runs = {}
    for n in song.notes:
        runs.setdefault((n.ch, n.key), []).append(n)
    for run in runs.values():
        # Equal onsets sort SHORTEST first, so the note that loses is the one
        # with least to lose.
        run.sort(key=lambda n: (n.start_ft, n.end_ft))
        for a, b in zip(run, run[1:]):
            overlap = a.end_ft - b.start_ft
            if overlap <= 0 or overlap >= step:
                continue
            # Shorten the EARLIER note to where the later one begins. When the
            # two begin together — which is nearly every case in practice, the
            # one having kept its length from the grid point its successor
            # also landed on — there is nothing left of it, and that is the
            # right answer too: one strike of a key is one strike, and `b` is
            # the half of the pair with a length to keep. The filter below
            # drops what came out empty.
            a.end_ft = max(b.start_ft, a.start_ft)
            if a.end_ft > a.start_ft:
                trimmed += 1
            else:
                collapsed += 1
    if collapsed:
        song.notes = [n for n in song.notes if n.end_ft > n.start_ft]

    if moved:
        # extract_song left the list sorted; a move can reorder it, and both the
        # voice allocator and the cell emitter walk it in onset order.
        song.notes.sort(key=lambda n: (n.start_ft, n.ch, n.key))
        song.end_ft = max(song.end_ft, max(n.end_ft for n in song.notes))
    return moved, worst, (total / moved if moved else 0.0), trimmed, collapsed


# ── Tempo realignment (OFF unless --realign-tempo is passed) ──────────────────
#
# The problem this solves: a MIDI whose tempo metadata does not describe the
# music in it. The events are internally consistent — the piece was written on
# SOME grid — but that grid is not the file's quarter note, so a beat is 1.2 or
# 1.35 quarters instead of one and NOTHING downstream lines up: rows per beat is
# meaningless, bar lines fall mid-phrase, and the tracker's beat highlighting
# lands wherever it lands. It is common in MIDIs whose ticks are really a fixed
# clock (a tempo of 60 at 240 PPQ is 240 ticks per SECOND, not a musical tempo)
# and in files typed in against the wrong project tempo.
#
# The fix is a rescale, not a rewrite of the performance: multiply every event
# tick AND every tempo by the same factor r. Wall-clock timing is then EXACTLY
# preserved (a tick is r times shorter and there are r times as many of them),
# and r is chosen so the music's own beat becomes one quarter note. The file
# then declares the tempo it actually plays at, and everything downstream — the
# fine-tick grid, rows per beat, the bar packing, --quantise — is measuring the
# right thing. Nothing is snapped and no note moves relative to any other; pass
# --quantise as well if the timing itself wants tightening.
#
# r comes from one of two places. --realign-tempo BPM takes the user's word for
# the real tempo (r = BPM / declared), which is the only thing that can help a
# file whose grid is fine and whose tempo NUMBER is simply wrong — that case
# leaves no evidence in the event positions at all. --realign-tempo auto infers
# the beat from the onsets, below.

_REALIGN_MIN_ONSETS   = 12      # fewer onset clusters than this: nothing to fit
_REALIGN_BPM_LO       = 30.0    # plausible range for the REAL beat, searched
_REALIGN_BPM_HI       = 400.0   #   both as the grid range and as the answer
_REALIGN_SUBDIV_MAX   = 8       # the grid unit may be this fine a division of a beat
_REALIGN_FINEST_MS    = 40.0    # ... but never finer than this in real time
_REALIGN_CLUSTER_MS   = 50.0    # cap on the near-simultaneous onset window
_REALIGN_LAG_BEATS    = 8.0     # widest inter-onset gap the histogram collects
_REALIGN_BINS_PER_BEAT = 96     # IOI histogram resolution
_REALIGN_PAIR_CAP     = 32      # successors each onset is paired with
_REALIGN_COMB_K       = 8       # harmonics summed by the comb
_REALIGN_SWEEP_STEPS  = 1500    # log-spaced comb candidates
_REALIGN_COARSE_BAND  = 0.02    # the comb locates a period to about this
_REALIGN_SPAN0        = 32      # periods in the first refinement stage...
_REALIGN_SPAN_GROWTH  = 4.0     # ... and how fast the span grows after it
# Beat = grid unit × one of these. A beat is a whole number of grid units, so
# the level is what turns "the onsets are 92 ms apart" into a tempo.
_REALIGN_LEVELS       = (1, 2, 3, 4, 6, 8, 12, 16)
# Straight subdivision is far commoner than triplet subdivision as a whole
# piece's finest grid, and the two readings are often close on every other
# count, so a binary level starts ahead...
_REALIGN_BINARY       = (1, 2, 4, 8, 16)
_REALIGN_TERNARY_PEN  = 0.8     # ... so a ternary one has to score 1.25x as well
# Tempo prior: the metrical level is genuinely ambiguous from timing alone
# (81 BPM in eighths and 162 BPM in sixteenths are the same event stream), so
# the level is scored against how ordinary its tempo is, in octaves from 120.
_REALIGN_PRIOR_BPM    = 120.0
_REALIGN_SIGMA_TEMPO  = 1.1
# ... and against how far it moves the file from what it claims. A wrong tempo
# is usually wrong by a modest factor: the author typed something plausible and
# the GRID is what came out wrong. This is also what keeps a healthy file still:
# when the beat already IS the quarter note, r = 1 wins outright.
_REALIGN_SIGMA_RATIO  = 0.75
# Beat-accent evidence: the share of onset weight landing on the level's own
# grid, over the 1/m a level-less stream would give. Square-rooted and capped
# because it is a tie-breaker, not the answer — dense music saturates it.
_REALIGN_EXCESS_CAP   = 4.0
_REALIGN_EXCESS_POW   = 0.5
# A ratio inside this many octaves of 1 is not worth rewriting the file for.
_REALIGN_NOOP_TOL     = 0.004
# Below this the onsets are not on any single grid (a rubato performance, or a
# file that really is that ragged) and auto has nothing to stand on.
_REALIGN_COHERENCE_MIN = 0.30
# Coherence difference below which two candidate grids are called equally good,
# and the COARSER one wins. Every grid is also a grid at half and a third of
# itself — a stream of quarter notes sits perfectly on an eighth-note grid too —
# so on a tie the finer reading is the same answer needing twice the metrical
# level to express, and the level search is finite.
_REALIGN_COHERENCE_TIE = 0.02


def _declared_bpm0(merged) -> float:
    """The tempo in force at the first note-on — the number the file claims to
    play at, and what auto_timing's own bpm0 reads."""
    tempos = sorted((tick, ev[1]) for (tick, _s, ev) in merged if ev[0] == 'tempo')
    if not tempos:
        return 120.0
    first_on = next((tick for (tick, _s, ev) in merged if ev[0] == 'on'), 0)
    i = bisect.bisect_right([t for t, _ in tempos], first_on) - 1
    return tempos[i][1] if i >= 0 else tempos[0][1]


def _onset_clusters(merged, window):
    """[(tick, weight)] — note-ons within `window` of each other are ONE
    musical onset, at their mean tick and carrying their count as weight.

    Two things need this. A chord written by a sequencer that spreads its notes
    over a few ticks would otherwise put a huge false peak at that spread in the
    IOI histogram (measured: 780 pairs at 4 ticks in Temjin.mid, more than any
    real interval). And the weight is the accent evidence the metrical level is
    chosen on: a downbeat carrying a kick, a bass note and a chord is worth more
    than a passing note, and deduplicating the tick would throw exactly that
    away."""
    ons = sorted(tick for (tick, _s, ev) in merged if ev[0] == 'on')
    out = []
    i, n = 0, len(ons)
    while i < n:
        j = i + 1
        while j < n and ons[j] - ons[i] <= window:
            j += 1
        grp = ons[i:j]
        out.append((sum(grp) / len(grp), float(len(grp))))
        i = j
    return out


def _ioi_histogram(times, lag_max, bin_w):
    """Smoothed histogram of inter-onset intervals up to `lag_max`.

    Pairs, not just adjacent onsets: a grid shows up at every multiple of
    itself, which is what makes the comb below work. Intervals are local, so
    unlike absolute positions this says nothing about phase and cannot be
    thrown off by a song that is thousands of beats long."""
    nbins = int(lag_max / bin_w) + 3
    hist = [0.0] * nbins
    n = len(times)
    for i in range(n):
        ti = times[i]
        for j in range(i + 1, min(n, i + 1 + _REALIGN_PAIR_CAP)):
            d = times[j] - ti
            if d > lag_max:
                break
            hist[int(d / bin_w + 0.5)] += 1.0
    sm = [0.0] * nbins                        # 1-2-3-2-1 taper over ±2 bins
    for i in range(nbins):
        acc = 3.0 * hist[i]
        if i >= 1:          acc += 2.0 * hist[i - 1]
        if i >= 2:          acc += 1.0 * hist[i - 2]
        if i + 1 < nbins:   acc += 2.0 * hist[i + 1]
        if i + 2 < nbins:   acc += 1.0 * hist[i + 2]
        sm[i] = acc / 9.0
    return sm


def _comb_periods(hist, bin_w, lag_max, p_lo, p_hi, keep=4):
    """Candidate grid periods: the best local maxima of a harmonic comb over the
    IOI histogram. Score is the 1/k-weighted MEAN of the histogram at k·p, not
    the sum — a sum would simply reward the smallest period for having the most
    harmonics to add up."""
    ratio = (p_hi / p_lo) ** (1.0 / _REALIGN_SWEEP_STEPS)
    nbins = len(hist)
    scored = []
    p = p_lo
    for _ in range(_REALIGN_SWEEP_STEPS + 1):
        kmax = min(_REALIGN_COMB_K, int(lag_max / p))
        if kmax >= 2:
            acc = wsum = 0.0
            for k in range(1, kmax + 1):
                b = int(k * p / bin_w + 0.5)
                if b < nbins:
                    acc += hist[b] / k
                    wsum += 1.0 / k
            scored.append((p, acc / wsum if wsum > 0.0 else 0.0))
        p *= ratio
    peaks = [scored[i] for i in range(1, len(scored) - 1)
             if scored[i][1] >= scored[i - 1][1] and scored[i][1] > scored[i + 1][1]]
    peaks.sort(key=lambda ps: -ps[1])
    out = []
    for p, _s in peaks:
        if all(abs(math.log(p / q, 2)) > 0.03 for q in out):
            out.append(p)
        if len(out) >= keep:
            break
    return out


def _grid_coherence(times, weights, period):
    """(|R|, phase) — how tightly the onsets sit on a grid of `period`.

    The Rayleigh statistic: every onset is a unit vector at the angle of its
    position within the period, and |R| is the length of their weighted mean.
    1.0 is a perfect grid, 0.0 is no grid at all, and the argument gives the
    grid's offset for free. It needs no tolerance and no phase guess, which is
    why the fit is done with this rather than by least squares — a least-squares
    fit over a long song locks onto a period a hundredth of a percent off and
    reports the resulting drift as if the music were ragged."""
    acc = 0j
    w = 0.0
    k = 2.0 * math.pi / period
    for t, wt in zip(times, weights):
        acc += wt * cmath.exp(1j * k * t)
        w += wt
    return abs(acc) / w, cmath.phase(acc) / (2.0 * math.pi) * period


def _refine_grid_period(times, weights, p, band):
    """Sharpen a coarse period into the exact one by maximising the coherence.

    The peak is one Rayleigh cell wide — a relative width of one period in the
    span being measured — so sweeping a whole song at that resolution would take
    hundreds of passes over every onset. Instead the span starts at a few dozen
    periods, where the peak is broad and the comb's ±2% band is only a couple of
    cells, and quadruples each round: each stage's estimate is what makes the
    next stage's band narrow enough to stay cheap. The parabolic vertex at the
    end of each sweep is what keeps the phase from walking: a quarter-cell error
    is invisible over 32 periods and half a beat by the end of 3000."""
    t0, t_end = times[0], times[-1]
    total = t_end - t0
    span = min(_REALIGN_SPAN0 * p, total)
    while True:
        m = 0
        while m < len(times) and times[m] - t0 <= span:
            m += 1
        sub, sw = times[:max(m, 8)], weights[:max(m, 8)]
        cell = p / max(4.0 * p, span)          # one Rayleigh cell, relative
        band = max(band, 3.0 * cell)
        half = min(200, max(16, int(3.0 * band / cell)))
        step = band / half
        rs = [_grid_coherence(sub, sw, p * (1.0 + step * j))[0]
              for j in range(-half, half + 1)]
        b = max(range(len(rs)), key=rs.__getitem__)
        off = 0.0
        if 0 < b < len(rs) - 1:
            y0, y1, y2 = rs[b - 1], rs[b], rs[b + 1]
            den = y0 - 2.0 * y1 + y2
            if den < 0.0:
                off = max(-0.5, min(0.5, 0.5 * (y0 - y2) / den))
        p *= 1.0 + step * (b - half + off)
        band = 2.0 * cell
        if span >= total:
            break
        span = min(span * _REALIGN_SPAN_GROWTH, total)
    r, phase = _grid_coherence(times, weights, p)
    return p, phase, r


def _grid_deviation(times, weights, period, phase):
    """Mean distance from a grid point, in grid steps (0 = exact, 0.25 = none)."""
    tot = w = 0.0
    for t, wt in zip(times, weights):
        x = (t - phase) / period
        tot += wt * abs(x - round(x))
        w += wt
    return tot / w


def _realign_axes(division, merged):
    """(q, bpm0) — the tick count the file calls a quarter note, and the tempo
    it claims at the first note. SMPTE division has no musical tick at all, so
    it borrows the 120 BPM-equivalent quarter extract_song pins its grid to."""
    if division[0] == 'ppq':
        return float(division[1]), _declared_bpm0(merged)
    _, fps, tpf = division
    return max(1.0, float(fps * tpf)) / 2.0, 120.0


def detect_musical_grid(division, merged):
    """Infer the beat the events are actually written on.

    Returns a dict (grid period and its coherence, the chosen beat, the tempo it
    implies, the rescale ratio that would make it a quarter note, and the runner-
    up readings) or None when there is nothing to measure. Three stages:

      1. cluster the note-ons, so a spread chord is one onset with weight;
      2. an IOI comb picks candidate grid periods, and the coherence sweep
         sharpens each into an exact one — the winner is the period the onsets
         sit on most tightly;
      3. the beat is a whole number of those grid units, and which number is
         chosen by how ordinary the resulting tempo is, how far it moves the
         file from what it declares, and whether the onsets are actually
         accented on that level.

    Stage 3 is a judgement, not a measurement — a stream of eighths at 162 BPM
    and one of sixteenths at 81 are the same set of onsets, and no amount of
    timing analysis separates them. `cands` carries the alternatives so the
    caller can print them; --realign-tempo BPM is how the user overrules it."""
    q, bpm0 = _realign_axes(division, merged)
    tick_ms = 60000.0 / max(1e-9, bpm0 * q)
    beat_lo = q * bpm0 / _REALIGN_BPM_HI
    beat_hi = q * bpm0 / _REALIGN_BPM_LO
    p_lo = max(beat_lo / _REALIGN_SUBDIV_MAX, _REALIGN_FINEST_MS / tick_ms)
    if p_lo >= beat_hi:
        return None
    clusters = _onset_clusters(merged, min(p_lo / 2.0,
                                           _REALIGN_CLUSTER_MS / tick_ms))
    if len(clusters) < _REALIGN_MIN_ONSETS:
        return None
    times = [t for t, _w in clusters]
    weights = [w for _t, w in clusters]

    lag_max = _REALIGN_LAG_BEATS * beat_hi
    bin_w = max(beat_lo / _REALIGN_BINS_PER_BEAT, 1e-6)
    hist = _ioi_histogram(times, lag_max, bin_w)
    fits = []
    tried = []
    for p0 in _comb_periods(hist, bin_w, lag_max, p_lo, beat_hi):
        # A comb peak can land on the second or third harmonic of the real
        # grid, so each one is tested divided down as well.
        for j in (1, 2, 3):
            g0 = p0 / j
            if g0 < p_lo * 0.6 or any(abs(math.log(g0 / t, 2)) < 0.015 for t in tried):
                continue
            tried.append(g0)
            fits.append(_refine_grid_period(times, weights, g0,
                                            _REALIGN_COARSE_BAND))
    if not fits:
        return None
    fits.sort(key=lambda f: (-int(f[2] / _REALIGN_COHERENCE_TIE), -f[0]))
    grid, phase, coherence = fits[0]
    dev = _grid_deviation(times, weights, grid, phase)

    ks = [round((t - phase) / grid) for t in times]
    wsum = sum(weights)
    cands = []
    for m in _REALIGN_LEVELS:
        beat = grid * m
        bpm = bpm0 * q / beat
        if not (_REALIGN_BPM_LO <= bpm <= _REALIGN_BPM_HI):
            continue
        counts = [0.0] * m
        for k, wt in zip(ks, weights):
            counts[k % m] += wt
        cover = max(counts) / wsum
        ratio = q / beat
        score = (math.exp(-0.5 * (math.log(bpm / _REALIGN_PRIOR_BPM, 2)
                                  / _REALIGN_SIGMA_TEMPO) ** 2)
                 * math.exp(-0.5 * (math.log(ratio, 2)
                                    / _REALIGN_SIGMA_RATIO) ** 2)
                 * min(cover * m, _REALIGN_EXCESS_CAP) ** _REALIGN_EXCESS_POW
                 * (1.0 if m in _REALIGN_BINARY else _REALIGN_TERNARY_PEN))
        cands.append((score, m, beat, bpm, cover, ratio))
    if not cands:
        return None
    cands.sort(reverse=True)
    _s, level, beat, bpm, cover, ratio = cands[0]
    return {'grid': grid, 'coherence': coherence, 'deviation': dev,
            'beat': beat, 'bpm': bpm, 'level': level, 'cover': cover,
            'ratio': ratio, 'bpm0': bpm0, 'quarter': q,
            'clusters': len(times), 'cands': cands}


def realign_tempo(division, merged, spec):
    """Rewrite `merged` onto the grid of the real tempo. Returns the new event
    list (the division is untouched — the rescale lives in the ticks, so the
    file's PPQ still means what it says).

    `spec` is 'auto' or a BPM. Every tick and every tempo is multiplied by the
    same ratio, which leaves the performance identical in real time and makes
    one quarter note one beat of the music. A file with no tempo event at all
    gets one, since 'the same as before' is now a different number."""
    q, bpm0 = _realign_axes(division, merged)
    if spec == 'auto':
        found = detect_musical_grid(division, merged)
        if found is None:
            warn('beat', "  realign: too few onsets to infer a grid — left alone")
            return merged
        vprint(f"  realign: grid {found['grid']:.4f} tick(s) over "
               f"{found['clusters']} onset(s), coherence {found['coherence']:.2f}, "
               f"mean deviation {found['deviation'] * 100:.1f}% of a grid step")
        if found['coherence'] < _REALIGN_COHERENCE_MIN:
            warn('beat', '  realign: no consistent grid — left alone')
            print(f"warning: --realign-tempo auto found no consistent grid in this "
                  f"MIDI (coherence {found['coherence']:.2f}) — the timeline was "
                  f"left alone. Pass --realign-tempo BPM if you know the tempo.",
                  file=sys.stderr)
            return merged
        if abs(math.log(found['ratio'], 2)) <= _REALIGN_NOOP_TOL:
            vprint(f"  realign: the beat already IS the quarter note "
                   f"({found['bpm']:.2f} BPM) — nothing to realign")
            return merged
        ratio = found['ratio']
        alts = ", ".join(f"{c[3]:.2f}" for c in found['cands'][1:4])
        print(f"note: --realign-tempo auto read this MIDI as {found['bpm']:.2f} BPM "
              f"(it declares {bpm0:.2f}) and rewrote its timeline to match — the "
              f"beat was {found['beat'] / q:.3f} quarter notes. Other readings of "
              f"the same grid: {alts} BPM; pass --realign-tempo BPM to pick one.",
              file=sys.stderr)
        vprint(f"  realign: beat {found['beat']:.3f} tick(s) = {found['level']} "
               f"grid unit(s), {found['cover'] * 100:.0f}% of the onset weight on it")
    else:
        ratio = float(spec) / bpm0
        vprint(f"  realign: {bpm0:.2f} BPM declared, {float(spec):.2f} BPM asked for")

    # Ticks stay FRACTIONAL. Rounding them to integers would be tidier to look
    # at and would silently merge events a hair apart — which for a two-tick
    # drum note means a note-on and a note-off on one tick, i.e. a note of no
    # length. Every consumer of these ticks divides them into fine ticks and
    # rounds once, at the end.
    out = []
    have_tempo = False
    for tick, seq, ev in merged:
        if ev[0] == 'tempo':
            ev = ('tempo', ev[1] * ratio)
            have_tempo = True
        out.append((tick * ratio, seq, ev))
    if not have_tempo:
        # The file was riding the 120 BPM default, which is no longer the
        # tempo this timeline plays at.
        out.append((0.0, -1, ('tempo', 120.0 * ratio)))
        out.sort(key=lambda e: (e[0], e[1]))
    vprint(f"  realign: ticks x{ratio:.5f}, tempo {bpm0:.2f} -> {bpm0 * ratio:.2f} BPM "
           f"(the performance keeps its real-time timing exactly)")
    return out


# ── Auto timing (Tickspeed + RPB) ──────────────────────────────────────────────

# Candidate beat subdivisions tested by the onset analyser (per quarter note).
_SUBDIV_CANDIDATES = (1, 2, 3, 4, 6, 8, 12, 16)
# Fraction-of-a-quarter tolerance for an onset to count as "on" a 1/D grid.
_SUBDIV_TOL = 0.04
# Coverage at which a subdivision is accepted as the finest one in use. 0.95
# keeps the picker from chasing the last few percent of ornament/swing onsets
# into a needlessly fine grid (those land on the sub-row S$Dx grid anyway).
_SUBDIV_THRESHOLD = 0.95
# The proven default resolution (rpb 4 × speed 6). The picker anchors F=rpb·speed
# at the smallest multiple of the detected subdivision that is >= this, so any
# subdivision dividing 24 (1/2..1/12 and triplets) reproduces the old 6/4 grid.
# NOTE: row/pattern count depends only on rpb (rows = beats×rpb); speed is "free"
# sub-row + tempo precision, so the picker spends it rather than minimising F.
_F_TARGET = 24
# Taud BPM register is bias-25 in [25, 1048] (T $FFxx…$FCxx extend past 280); tick rate Hz = bpm·2/5.
_TAUD_BPM_LO, _TAUD_BPM_HI = TAUD_BPM_MIN, TAUD_BPM_MAX

# RPB bump: bend- or polyphony-heavy songs cram more triggers / key-offs / chokes
# / bend-G / channel-M into each beat than emit_cells can place on distinct rows,
# so events get eaten by same-row & per-cell-slot collisions. Raising rows-per-beat
# (doubling rpb, halving tickspeed so F=rpb·speed — hence the tempo — is unchanged)
# spreads them out. Applied only when both axes are auto and rpb < 8.
_BUMP_TARGET_RPB       = 8     # raise rpb up to (at least) this
_BUMP_BEND_MIN_EVENTS  = 24    # "significant pitch-bend": at least this many...
_BUMP_BEND_MIN_DENSITY = 0.25  # ... non-centre bend events, and >= this per note
_BUMP_POLY_PEAK        = 10    # "many polyphony": peak simultaneous notes >= this


def _peak_polyphony(merged) -> int:
    """Peak count of simultaneously-sounding (channel, key) notes across the song.
    Sustain pedal is ignored — this is a polyphony proxy, not exact voicing."""
    active = set()
    cur = peak = 0
    for _tick, _seq, ev in merged:
        if ev[0] == 'on':
            k = (ev[1], ev[2])
            if k not in active:
                active.add(k); cur += 1
                if cur > peak:
                    peak = cur
        elif ev[0] == 'off':
            k = (ev[1], ev[2])
            if k in active:
                active.discard(k); cur -= 1
    return peak


def _detect_subdivision(onsets, tpq: int) -> int:
    """Finest beat subdivision (per quarter) the onsets actually use.

    Returns the smallest D from _SUBDIV_CANDIDATES whose 1/D grid covers
    >= _SUBDIV_THRESHOLD of onsets within _SUBDIV_TOL; else the best-covering
    candidate (so heavily syncopated/swing material lands on a usable grid
    rather than forcing the maximum)."""
    if not onsets:
        return 1
    best_d, best_cov = 1, -1.0
    for d in _SUBDIV_CANDIDATES:
        hits = 0
        for t in onsets:
            frac = (t % tpq) / tpq
            if abs(frac - round(frac * d) / d) <= _SUBDIV_TOL:
                hits += 1
        cov = hits / len(onsets)
        if cov >= _SUBDIV_THRESHOLD:
            return d
        if cov > best_cov:
            best_d, best_cov = d, cov
    return best_d


def auto_timing(division, merged, rpb_fixed, speed_fixed, max_voices) -> tuple:
    """Choose (rpb, speed, info) for the Taud grid from the tempo map, the MIDI
    time signatures and onset-subdivision analysis. A non-None rpb_fixed /
    speed_fixed pins that axis (the user passed it); the other is auto-fit. Both
    pinned → returned verbatim. When both are auto, a final RPB bump raises
    rows-per-beat for bend/polyphony-heavy songs (see the _BUMP_* constants)."""
    # SMPTE has no musical beat grid; the ft mapping pins a 120 BPM equivalent,
    # so there is nothing to optimise — keep the proven default / pinned values.
    if division[0] != 'ppq':
        return (rpb_fixed or 4, speed_fixed or 6,
                "SMPTE division — auto timing skipped")
    tpq = division[1]

    onsets = [tick for (tick, _seq, ev) in merged if ev[0] == 'on']
    tempos = sorted((tick, ev[1]) for (tick, _seq, ev) in merged if ev[0] == 'tempo')
    first_onset = onsets[0] if onsets else 0
    last_tick = max((tick for tick, _s, _e in merged), default=0)

    def bpm_at(tick):
        i = bisect.bisect_right([t for t, _ in tempos], tick) - 1
        return tempos[i][1] if i >= 0 else 120.0

    bpm0 = bpm_at(first_onset)
    all_bpms = {b for _t, b in tempos} or {120.0}
    bend_events = sum(1 for (_t, _s, ev) in merged if ev[0] == 'bend' and ev[2] != 8192)
    bends_present = bend_events > 0
    peak_poly = _peak_polyphony(merged)

    subdiv = _detect_subdivision(onsets, tpq)
    # Anchor: smallest multiple of the subdivision that is >= the proven grid, so
    # it represents the rhythm exactly (F % subdiv == 0) without going below 24.
    f_want = -(-_F_TARGET // subdiv) * subdiv

    rpb_opts   = [rpb_fixed] if rpb_fixed else [4, 8, 2, 16, 32, 64]
    speed_lo   = 2 if bends_present else 1
    speed_opts = [speed_fixed] if speed_fixed else list(range(1, 16))

    def taud_bpm(bpm, F):
        return round(bpm * F / 24.0)

    best = None       # (sort_key, rpb, speed)
    for rpb in rpb_opts:
        for speed in speed_opts:
            if speed < speed_lo:
                continue
            F = rpb * speed
            init_ok   = _TAUD_BPM_LO <= taud_bpm(bpm0, F) <= _TAUD_BPM_HI
            rhythm_ok = (F % subdiv == 0)
            clamped   = sum(1 for b in all_bpms
                            if not _TAUD_BPM_LO <= taud_bpm(b, F) <= _TAUD_BPM_HI)
            key = (0 if init_ok else 1,        # initial tempo must fit the register
                   clamped,                    # fewest tempo changes forced to clamp
                   [4, 8, 2, 16, 32, 64].index(rpb),   # prefer the conventional rpb=4 (rows
                                               #   = beats×rpb, so this caps pattern
                                               #   count and keeps the highlight grid)
                   abs(F - f_want),            # spend speed to reach the subdiv grid
                   0 if rhythm_ok else 1,      # ... exactly, if a tie remains
                   abs(speed - 6))              # tie-break: near the proven speed 6
            if best is None or key < best[0]:
                best = (key, rpb, speed)

    _, rpb, speed = best

    # ── RPB bump for bend/polyphony-heavy songs (both axes auto only) ──
    # Double rpb / halve speed (F, hence tempo, unchanged) until rpb reaches the
    # target, while speed stays an integer >= the portamento floor and the bumped
    # grid is estimated to fit the cue / pattern budget (so a long dense song does
    # not flip a working conversion into a hard error — pin --rpb 4 to opt out).
    bend_heavy = (bend_events >= _BUMP_BEND_MIN_EVENTS and
                  bend_events >= _BUMP_BEND_MIN_DENSITY * max(1, len(onsets)))
    many_poly  = peak_poly >= _BUMP_POLY_PEAK
    bumped = False
    if rpb_fixed is None and speed_fixed is None and rpb < _BUMP_TARGET_RPB \
            and (bend_heavy or many_poly):
        total_quarters = max(0, last_tick - first_onset) / tpq
        nvoices_est = min(max_voices, peak_poly + 1)

        def fits(rpb_try):
            est_rows = math.ceil(total_quarters * rpb_try) + rpb_try
            est_cues = math.ceil(est_rows / 56) + 4   # /56 (not 64) + margin: odd meters
            return est_cues <= NUM_CUES and est_cues * nvoices_est <= NUM_PATTERNS_MAX

        while (rpb < _BUMP_TARGET_RPB and speed % 2 == 0
               and speed // 2 >= speed_lo and rpb * 2 <= 16 and fits(rpb * 2)):
            rpb *= 2; speed //= 2; bumped = True

    info = (f"bpm0 {bpm0:.1f}, finest 1/{subdiv}-quarter subdivision, "
            f"{'bends present, ' if bends_present else ''}"
            f"F={rpb * speed} fts/beat (want {f_want}) → Taud BPM "
            f"{taud_bpm(bpm0, rpb * speed)}")
    if bumped:
        why = " + ".join(w for w, on in
                         (("dense bends", bend_heavy), ("high polyphony", many_poly)) if on)
        info += (f"; RPB bumped to {rpb} / speed {speed} to spread events "
                 f"({why}; peak poly {peak_poly})")
    return rpb, speed, info


# ── SF2 parser ────────────────────────────────────────────────────────────────

GEN_START_OFF        = 0
GEN_END_OFF          = 1
GEN_STARTLOOP_OFF    = 2
GEN_ENDLOOP_OFF      = 3
GEN_START_COARSE     = 4
GEN_MODLFO2PITCH     = 5      # modLfoToPitch (signed cents at full LFO excursion)
GEN_VIBLFO2PITCH     = 6      # vibLfoToPitch (signed cents at full LFO excursion)
GEN_MODENV2PITCH     = 7      # modEnvToPitch (signed cents at full mod-env)
GEN_FILTERFC         = 8      # initialFilterFc (absolute cents; default 13500 = open)
GEN_FILTERQ          = 9      # initialFilterQ (cB of resonance; default 0)
GEN_MODENV2FILT      = 11     # modEnvToFilterFc (signed cents at full mod-env)
GEN_END_COARSE       = 12
GEN_EXCLUSIVECLASS   = 57     # drum mutual-exclusion group (instrument-level; 0 = none)
GEN_PAN              = 17
GEN_DELAY_MODLFO     = 21     # delayModLFO (timecents; -12000 = none)
GEN_FREQ_MODLFO      = 22     # freqModLFO (absolute cents; 0 = 8.176 Hz)
GEN_DELAY_VIBLFO     = 23     # delayVibLFO
GEN_FREQ_VIBLFO      = 24     # freqVibLFO
GEN_DELAY_MODENV     = 25
GEN_ATTACK_MODENV    = 26
GEN_HOLD_MODENV      = 27
GEN_DECAY_MODENV     = 28
GEN_SUSTAIN_MODENV   = 29     # 0.1% units of full-scale DECREASE (0..1000)
GEN_RELEASE_MODENV   = 30
GEN_DELAY_VOLENV     = 33
GEN_ATTACK_VOLENV    = 34
GEN_HOLD_VOLENV      = 35
GEN_DECAY_VOLENV     = 36
GEN_SUSTAIN_VOLENV   = 37     # centibels of attenuation, 0..1440
GEN_RELEASE_VOLENV   = 38
GEN_INSTRUMENT       = 41
GEN_KEYRANGE         = 43
GEN_VELRANGE         = 44
GEN_STARTLOOP_COARSE = 45
GEN_INITATTEN        = 48     # initialAttenuation (cB; per-zone static gain)
# The EMU8000/10K hardware the banks are voiced on applies the initialAttenuation
# GENERATOR value set at preset and instrument level at 0.4 of its nominal centibels.
# That is the hardware's, not the spec's (SF2 §8.1.2 #48 reads it as plain cB), and
# the SF2 players that aim to sound like the hardware, FluidSynth among them, scale it
# the same way. Applying the full cB makes every attenuated instrument ~2.5× too quiet
# in cB against them (a 200 cB zone is −8 dB there but −20 dB raw), so the balance
# between instruments is wrong.
EMU_ATTENUATION_FACTOR = 0.4
GEN_ENDLOOP_COARSE   = 50
GEN_COARSETUNE       = 51
GEN_FINETUNE         = 52
GEN_SAMPLEID         = 53
GEN_SAMPLEMODES      = 54
GEN_SCALETUNING      = 56
GEN_KEY2VOLHOLD      = 39     # keynumToVolEnvHold (timecents a key, less above key 60)
GEN_KEY2VOLDECAY     = 40     # keynumToVolEnvDecay
GEN_ROOTKEY          = 58

_SIGNED_GENS = frozenset({GEN_START_OFF, GEN_END_OFF, GEN_STARTLOOP_OFF,
                          GEN_ENDLOOP_OFF, GEN_START_COARSE, GEN_END_COARSE,
                          GEN_STARTLOOP_COARSE, GEN_ENDLOOP_COARSE,
                          GEN_PAN, GEN_COARSETUNE, GEN_FINETUNE, GEN_SCALETUNING,
                          GEN_DELAY_VOLENV, GEN_ATTACK_VOLENV, GEN_HOLD_VOLENV,
                          GEN_DECAY_VOLENV, GEN_RELEASE_VOLENV,
                          GEN_KEY2VOLHOLD, GEN_KEY2VOLDECAY,
                          GEN_MODENV2PITCH, GEN_MODENV2FILT,
                          GEN_DELAY_MODENV, GEN_ATTACK_MODENV, GEN_HOLD_MODENV,
                          GEN_DECAY_MODENV, GEN_RELEASE_MODENV,
                          # the two LFOs' pitch depths, rates and delays (all signed)
                          GEN_MODLFO2PITCH, GEN_VIBLFO2PITCH, GEN_DELAY_MODLFO,
                          GEN_FREQ_MODLFO, GEN_DELAY_VIBLFO, GEN_FREQ_VIBLFO,
                          # cB/cents value-generators that are ADDITIVE (and so may be
                          # NEGATIVE) at the preset level. Their instrument-level absolutes
                          # all sit well under 0x8000 (atten≤1440, filterFc≤13500, Q≤960,
                          # sustain≤1440/1000), so reading them signed is lossless there and
                          # correct for relative preset deltas. Without this a preset zone
                          # carrying e.g. initialAttenuation 0xFFFE (a −2 cB boost) was read
                          # as 65534 cB → ~−6575 dB → the whole instrument went silent
                          # (SGM 'Synth Strings 1' vol-env nodes stuck at 0).
                          GEN_INITATTEN, GEN_FILTERFC, GEN_FILTERQ,
                          GEN_SUSTAIN_VOLENV, GEN_SUSTAIN_MODENV})


def _timecents_to_sec(tc: int) -> float:
    """SF2 timecents → seconds (2^(tc/1200)); default -12000 ≈ 1 ms."""
    return 2.0 ** (max(-12000, min(8000, tc)) / 1200.0)


def _zone_lfo_pitch(z, iz, pz):
    """The LFO that moves the zone's pitch, from its generators (instrument
    zone + preset zone, every one of them additive: SF2.04 §8.1.2 #5, #6, #21–24,
    §8.5): the vibrato LFO when vibLfoToPitch is set, else the modulation LFO
    when modLfoToPitch is. The depth is held to the spec's ±12000 cents, the
    rate to its −16000…4500 absolute cents (0 = 8.176 Hz), the delay to its
    −12000…5000 timecents, where −12000 is the "<1 ms" default and taken as none.
    The modulators that scale a depth by a controller (the default ones: channel
    pressure and CC1 → the vibrato depth, §8.4.3–§8.4.4) are not read — a note
    plays with the wheel and the pressure at rest."""
    def gen(g, d):
        return iz.get(g, d) + pz.get(g, 0)
    cents = gen(GEN_VIBLFO2PITCH, 0)
    freq_g, delay_g = GEN_FREQ_VIBLFO, GEN_DELAY_VIBLFO
    if cents == 0:
        cents = gen(GEN_MODLFO2PITCH, 0)
        freq_g, delay_g = GEN_FREQ_MODLFO, GEN_DELAY_MODLFO
    z.vib_cents = max(-12000, min(12000, cents))
    z.vib_hz = 8.176 * 2.0 ** (max(-16000, min(4500, gen(freq_g, 0))) / 1200.0)
    tc = max(-12000, min(5000, gen(delay_g, -12000)))
    z.vib_delay = 0.0 if tc <= -12000 else 2.0 ** (tc / 1200.0)


def _zone_vibrato(z, bpm0):
    """The zone's pitch LFO as auto-vibrato at `bpm0` (Engine Spec §6.1):
    (speed, sweep, depth), or None when it has none. Depth 255 is ±1 semitone,
    linear below it; the waveform is the sine, the nearest to SF2's triangle
    (§9.1.6: from zero, upward first) — the depth's sign only says which way the
    first swing goes, and is dropped. An LFO deeper than a semitone is a sound
    effect rather than a vibrato (GeneralUser GS's 808 Tom drops an octave on its
    first slow swing), which a ±1 semitone wobble the other way would only
    misrepresent: it is left out.
    The speed and the sweep count ticks: a cycle every 1024/speed ticks, a tick
    2.5/bpm0 s. SF2's delay holds the LFO at zero and then starts it; the sweep
    ramps the depth in over the same time instead (FT2's convention, the one
    Taud has). The rate and the delay are taken as the F32s an archive keeps
    (tsar.py IVbt), so a program fitted at any tempo equals this."""
    cents = abs(getattr(z, 'vib_cents', 0))
    depth = round(cents * 255 / 100)
    if depth == 0 or cents > 100:
        return None
    return (tsar.vib_speed_stored(tsar.f32(z.vib_hz), bpm0),
            tsar.vib_sweep_stored(tsar.f32(z.vib_delay), bpm0), depth)


class SFSampleHdr:
    """One SF2 sample header, and the SAMPLE OBJECT the Taud builder reads an
    SF2 zone's sample through (see "The builder's zone" below): `uid`, `name`,
    `rate`, `frames`, read(start, n) — frames counted from the header's own
    start, read from the smpl chunk wherever they lie (a zone's offsets may
    reach outside its header, SF2 lets them) — and at(pos), the place's
    identity (its address in the chunk). `index` is its place in the shdr
    table, `chunk` the SmplChunk; stype and link are SF2's alone (stereo
    pairing: merge_stereo_zones)."""
    __slots__ = ('name', 'start', 'end', 'loopstart', 'loopend', 'rate',
                 'origkey', 'correction', 'link', 'stype', 'index', 'chunk')

    @property
    def uid(self):
        return self.index

    @property
    def frames(self):
        return self.end - self.start

    def read(self, start: int, n: int) -> array.array:
        return self.chunk.read_frames(self.start + start, n)

    def at(self, pos: int):
        return self.start + pos

    def readable(self, start: int, n: int) -> int:
        """How many frames read(start, n) gives (the chunk may end first)."""
        return max(0, min(n, self.chunk.count - (self.start + start)))


# ── The builder's zone ────────────────────────────────────────────────────────
# What build_presets, the layer partition, Patch, MonoSample and the record
# writers read of a zone — the contract a soundfont READER compiles its own
# zones to (SFZone is SF2's; Microtone's archive drivers have their own for SFZ
# and EXS24, src/convert/tsar_common.py Zone). Every quantity is physical:
#   keylo, keyhi, vello, velhi   MIDI keys and velocities 0…127
#   sample                       a sample object: uid, name, rate, frames,
#                                read(start, n) -> array('h') of 16-bit frames,
#                                readable(start, n) -> how many read gives,
#                                at(pos) -> a hashable identity of that place
#   a_start, a_end               the window played, frames of `sample`
#   loop_abs_start, loop_abs_end the loop, frames of `sample`
#   modes                        0 no loop, 1 loop, 3 loop until the key is let go
#   pair, stereo                 None, or (left sample, right sample, the right
#                                window's start) with stereo = kept as two channels
#   rate, name                   the sample's rate (Hz) and name
#   rootkey, tune_cents, scale   the key it sounds unshifted at, cents, cents a key
#   pan                          None, or −500 (left) … +500 (right)
#   env_delay/attack/hold        seconds
#   env_decay, env_release       seconds the level takes to fall 100 dB (linear in dB)
#   env_sustain_cb               the sustain level, centibels below the peak
#   atten_cb                     the level, centibels below unity (negative: a boost)
#   filter_fc, filter_q          low-pass cutoff in absolute cents (13500 = open),
#                                resonance in centibels
#   m_delay…m_release, m_sustain_pc   the modulation envelope: seconds, and its
#                                sustain as tenths of a percent below the peak
#   me2pitch, me2filt            cents at that envelope's peak
#   vib_cents, vib_hz, vib_delay the pitch LFO: depth, rate, delay
#   excl_class                   0, or a choke group
#   xfade                        None, or (frames, equal power) of the loop's crossfade
#   src                          what the zone was read from, for an archive's ISrc
#   vel_curve                    a hashable velocity → attenuation curve: SF2's
#                                modulators, or an AttCurve table (VelAxis)
#   atten_at(vel), filter_at(vel) -> (filter_fc, me2filt), filter_varies
# and the soundfont (`sf`) offers presets {(bank, program): (name, zones)} and
# stereo_zones(zones, keep_stereo), its own pairing of left and right.

class SFZone:
    """One effective preset×instrument zone (post combination): SF2's zone for
    the builder (above), its velocity laws the SoundFont's modulators."""
    __slots__ = ('keylo', 'keyhi', 'vello', 'velhi', 'sample', 'rootkey',
                 'tune_cents', 'modes', 'pan', 'scale', 'a_start', 'a_end',
                 'loop_abs_start', 'loop_abs_end', 'pair', 'stereo', 'rate', 'name',
                 'env_delay', 'env_attack', 'env_hold', 'env_decay',
                 'env_sustain_cb', 'env_release',
                 # initialAttenuation (cB static per-zone gain) + static filter.
                 'atten_cb', 'filter_fc', 'filter_q',
                 # modulation envelope (drives pitch and/or filter) + its targets.
                 'm_delay', 'm_attack', 'm_hold', 'm_decay', 'm_sustain_pc',
                 'm_release', 'me2pitch', 'me2filt',
                 # exclusiveClass (gen 57): drum mutual-exclusion group (0 = none).
                 'excl_class',
                 # SF2 velocity→filter modulators (fc_mods, me2_mods); see
                 # _zone_velocity_filter_mods / _split_layer_velocity_bands.
                 'vel_filter_mods',
                 # SF2 velocity→attenuation modulators, defaults included (see
                 # _zone_velocity_atten_mods), and the static initialAttenuation BEFORE
                 # its [0, 1440] clamp — the SUM of the two is what is held in
                 # range (SF2 §10.5).
                 'vel_atten_mods', 'atten_raw_cb',
                 # the LFO that moves the pitch: depth in cents (0 = none), rate in Hz,
                 # delay in seconds (see _zone_vibrato)
                 'vib_cents', 'vib_hz', 'vib_delay',
                 # how much shorter the envelope's hold and decay are a key up, in
                 # timecents, right at key 60 (generators 39, 40; see _key_times)
                 'key_hold', 'key_decay',
                 # the zone as the SoundFont has it, for a Taud Sound Archive's ISrc
                 # section (tsar.encode_isrc): instrument- and preset-level generators
                 # (global zone, then the zone's own), their modulators (a local one
                 # supersedes an identical global one, SF2.04 §9.5.1), and the sample
                 # header's original key and pitch correction
                 'src', 'xfade')

    @property
    def vel_curve(self):
        return self.vel_atten_mods

    def atten_at(self, vel: int) -> float:
        return _zone_atten_at(self, vel)

    def filter_at(self, vel: int):
        return _eval_zone_filter_at(self, vel)

    @property
    def filter_varies(self) -> bool:
        fc_mods, me2_mods = self.vel_filter_mods
        return bool(fc_mods or me2_mods)


def _zone_mods(glob, local):
    """A level's modulators as SF2.04 §9.5.1 has them: the global zone's, but
    where the zone has one with the same source, destination and amount source,
    the zone's (§9.5.1: "identical" modulators)."""
    same = {(m[0], m[1], m[3]) for m in local}
    return [m for m in glob if (m[0], m[1], m[3]) not in same] + list(local)


class SmplChunk:
    """The 16-bit frames of an SF2 file's smpl chunk, read where they lie.
    `count` is how many there are."""
    __slots__ = ('file', 'off', 'count')

    def __init__(self, f, off: int, nbytes: int):
        self.file, self.off, self.count = f, off, nbytes // 2

    def read_frames(self, start_frame: int, n_frames: int) -> array.array:
        n_avail = max(0, min(n_frames, self.count - start_frame))
        a = array.array('h')
        if n_avail <= 0:
            return a
        self.file.seek(self.off + start_frame * 2)
        a.frombytes(self.file.read(n_avail * 2))
        if sys.byteorder == 'big':
            a.byteswap()
        return a

    def close(self):
        self.file.close()


class SF2:
    """A soundfont as the converter reads it: `presets` {(bank, program):
    (name, [SFZone])}, `shdrs` [SFSampleHdr], whose start/end/loop points
    are absolute frames of `frames` — the one stream of 16-bit samples, any
    object with read_frames(start, n) -> array('h'), `count` and close():
    an SF2 file's smpl chunk (SmplChunk). Each zone's sample is its header
    (SFSampleHdr, whose `chunk` is that stream)."""
    __slots__ = ('presets', 'shdrs', 'frames')

    def read_frames(self, start_frame: int, n_frames: int) -> array.array:
        """Read n_frames of 16-bit PCM starting at absolute frame index."""
        return self.frames.read_frames(start_frame, n_frames)

    def stereo_zones(self, zones: list, keep_stereo: bool = False) -> list:
        """A preset's zones with their left/right pairs joined (merge_stereo_zones)."""
        return merge_stereo_zones(zones, keep_stereo)

    def close(self):
        self.frames.close()


def _gen_amount(oper: int, raw: int) -> int:
    if oper in _SIGNED_GENS:
        return raw - 0x10000 if raw >= 0x8000 else raw
    return raw


def _parse_bags(bag_data, gen_data, mod_data, start_bag, end_bag, terminal_gen):
    """Resolve bags [start_bag, end_bag) into (global_gens, global_mods,
    [(zone_gens, zone_mods)...]). Each zone_gens is {oper: amount}; each
    zone_mods is a list of (src, dest, amount, amtsrc, trans) modulator tuples
    (the 10-byte SFModList record). Zones lacking the terminal generator other
    than a leading global zone are discarded per the SF2 spec; a leading bag with
    no terminal gen is the global zone (its gens AND mods apply to every zone)."""
    glob_g, glob_m = {}, []
    zones = []
    n_bags = len(bag_data) // 4
    n_gen  = len(gen_data) // 4
    n_mod  = len(mod_data) // 10
    for bi in range(start_bag, end_bag):
        g0 = struct.unpack_from('<H', bag_data, bi*4)[0]
        m0 = struct.unpack_from('<H', bag_data, bi*4 + 2)[0]
        g1 = (struct.unpack_from('<H', bag_data, (bi+1)*4)[0]
              if bi + 1 < n_bags else n_gen)
        m1 = (struct.unpack_from('<H', bag_data, (bi+1)*4 + 2)[0]
              if bi + 1 < n_bags else n_mod)
        gens = {}
        for gi in range(g0, min(g1, n_gen)):
            oper, raw = struct.unpack_from('<HH', gen_data, gi*4)
            gens[oper] = _gen_amount(oper, raw)
        mods = []
        for mi in range(m0, min(m1, n_mod)):
            mods.append(struct.unpack_from('<HHhHH', mod_data, mi*10))
        if terminal_gen in gens:
            zones.append((gens, mods))
        elif bi == start_bag and not zones:
            glob_g, glob_m = gens, mods
    return glob_g, glob_m, zones


# ── SF2 modulators (SoundFont 2.04 §8.2–§8.4, §9.5) ───────────────────────────
# A modulator adds Transform(amount × Map(source) × Map(amount source)) to its
# destination's summing node (§9.5.1). The converter evaluates only the modulators
# a NOTE fixes once it starts — those whose sources are note-on velocity or none —
# and only for the destinations it carries: initialAttenuation (48), which decides
# the note-volume axis, and the two filter-cutoff destinations initialFilterFc (8)
# and modEnvToFilterFc (11), folded per velocity band. A key-tracking or controller
# source would need a per-note or per-controller patch axis, and is left out.

MOD_SRC_NONE = 0x0000           # §8.2.1 index 0 with C clear: "No Controller"
MOD_VELOCITY = 2                # §8.2.1 general controller 2: Note-On Velocity
MOD_TYPE_LINEAR, MOD_TYPE_CONCAVE, MOD_TYPE_CONVEX, MOD_TYPE_SWITCH = 0, 1, 2, 3
MOD_TRANS_LINEAR, MOD_TRANS_ABSOLUTE = 0, 2     # §8.3

# §9.5.3 Table 2: a 7-bit value's top position maps to 127/128 — "the maximum
# position can not correspond to exactly 1".
MOD_TOP = 127.0 / 128.0
# The concave and convex curves span the 96 dB that the default attenuation
# modulators' 960 cB amount covers (§8.4.1, §9.1.7): 20·log10 of the squared
# fraction of the controller's range, over 96 dB.
MOD_CURVE_DB = 40.0 / 96.0


def _mod_curve_concave(v: float) -> float:
    """§8.2.4 type 1 over a native 7-bit value 0…127 already turned to its
    direction: output = log of the squared fraction of the range left, i.e.
    −(20/96)·log10(((127 − v)/127)²), held in [0, 1] — it reaches 1 only at the
    top, where the logarithm runs away."""
    if v <= 0.0:
        return 0.0
    if v >= 127.0:
        return 1.0
    return -MOD_CURVE_DB * math.log10((127.0 - v) / 127.0)


def _mod_curve_convex(v: float) -> float:
    """§8.2.4 type 2: "the same curve as the concave curve, except the start and
    end points are reversed" — 1 − concave(127 − v)."""
    if v <= 0.0:
        return 0.0
    if v >= 127.0:
        return 1.0
    return 1.0 + MOD_CURVE_DB * math.log10(v / 127.0)


def _mod_valid_source(oper: int) -> bool:
    """§8.2.4 and §7.4/§7.8: a source of an undefined type is ignored, with the
    modulator it belongs to."""
    return ((oper >> 10) & 0x3F) <= MOD_TYPE_SWITCH


def _mod_map(oper: int, value: int) -> float:
    """Map(source input) of §9.5.1 for a 7-bit input `value` (0…127) through the
    source operator `oper` (§8.2: type in bits 10–15, P bit 9, D bit 8, C bit 7,
    index bits 0–6). The source "no controller" maps to 1 (§8.4.1: "its effect is
    the same as the effect of multiplying the amount by 1").

    Direction (§8.2.2) mirrors the input: D = 1 reads 127 − value, so the default
    modulators' "input value of 127 is mapped to 0" (§8.4.1). Unipolar (§8.2.3,
    §9.5.3): the linear position is input/128, 0 … 127/128; concave and convex run
    their curve over the input and stop at the same 127/128, the top position of
    Table 2; a switch is 0 below half the range and 1 from there on (§8.2.4).
    Bipolar: P "is a change in the bias, as well as cutting the resolution of the
    source controller in half" (§9.5.2) — 2·position − 1, from −1 at the bottom to
    the 127/128 of Table 2 at the top — and a curved bipolar source is its unipolar
    curve run outward from the centre on each side (§9.5.2 Figure 8)."""
    if oper == MOD_SRC_NONE:
        return 1.0
    kind = (oper >> 10) & 0x3F
    bipolar = (oper >> 9) & 1
    v = 127 - value if (oper >> 8) & 1 else value
    if not bipolar:
        if kind == MOD_TYPE_SWITCH:
            return 1.0 if v >= 64 else 0.0
        if kind == MOD_TYPE_CONCAVE:
            return min(_mod_curve_concave(v), MOD_TOP)
        if kind == MOD_TYPE_CONVEX:
            return min(_mod_curve_convex(v), MOD_TOP)
        return v / 128.0
    if v == 127:                     # Table 2's top position (a switch is at its 1)
        return 1.0 if kind == MOD_TYPE_SWITCH else MOD_TOP
    d = 2 * v - 128                  # the input's distance from the centre, in 1/128ths
    if kind == MOD_TYPE_SWITCH:
        return 1.0 if d >= 0 else -1.0
    if kind == MOD_TYPE_CONCAVE:
        return min(_mod_curve_concave(d), MOD_TOP) if d >= 0 else -_mod_curve_concave(-d)
    if kind == MOD_TYPE_CONVEX:
        return min(_mod_curve_convex(d), MOD_TOP) if d >= 0 else -_mod_curve_convex(-d)
    return d / 128.0


def _mod_value(mod, value: int) -> float:
    """One evaluated modulator, (amount, src, amtsrc[, transform]), at input `value`:
    Transform(amount × Map(src) × Map(amtsrc)) (§9.5.1). The transform is carried
    only when it is not linear; absolute value is §8.3's other one."""
    out = mod[0] * _mod_map(mod[1], value) * _mod_map(mod[2], value)
    if len(mod) > 3 and mod[3] == MOD_TRANS_ABSOLUTE:
        return abs(out)
    return out


def _mod_sum_at(mods, vel: int) -> float:
    """Σ of the evaluated modulators `mods` at note-on velocity `vel`."""
    return sum(_mod_value(m, vel) for m in mods)


def _mod_reads_velocity(oper: int) -> bool:
    """A source operator reading note-on velocity (general controller 2, §8.2.1)."""
    return not (oper & 0x80) and (oper & 0x7F) == MOD_VELOCITY


def _mod_zone_list(mods) -> list:
    """One zone's modulators as the zone defines them (§7.4, §7.8): a modulator
    whose source, destination and amount source repeat an earlier one's in the same
    zone replaces it ("the first modulator will be ignored"); a modulator of an
    undefined source type, or whose amount source is a link, is ignored."""
    out = {}
    for m in mods:
        src, dest, _amt, amtsrc, _trans = m
        if not (_mod_valid_source(src) and _mod_valid_source(amtsrc)):
            continue
        if (amtsrc & 0xFF) == 0x7F:  # §8.2.1 index 127 with C clear: "Link"
            continue
        out.pop((src, dest, amtsrc), None)
        out[(src, dest, amtsrc)] = m
    return list(out.values())


def _mod_identity(m) -> tuple:
    """§9.5.1: two modulators are IDENTICAL when their source, destination, amount
    source and transform are the same. Modulators are (src, dest, amount, amtsrc,
    trans) tuples, the 10-byte record's order."""
    return (m[0], m[1], m[3], m[4])


def _mod_level(glob, local) -> list:
    """One level's modulators for a zone: at either level a local modulator identical
    to a global one "supersedes or replaces" it (§9.5.1), in the global one's place;
    the local zone's others follow the global zone's."""
    twin = {_mod_identity(m): m for m in _mod_zone_list(local)}
    out = [twin.pop(_mod_identity(m), m) for m in _mod_zone_list(glob)]
    return out + list(twin.values())


def _zone_modulators(inst_glob, inst_local, pre_glob, pre_local, defaults=()) -> list:
    """The modulators one sounding zone carries, by §9.5.1's precedence: `defaults`
    (§8.4, the instrument level's implicit ones); then the instrument zone's, each
    REPLACING the amount of an identical modulator already there ("IMOD modulators
    are absolute", §7.8) and otherwise added to the list; then the preset zone's,
    each ADDING its amount to an identical one ("a PMOD modulator can increase or
    decrease the amount of an IMOD modulator", §7.4) and otherwise added to the
    list. Returns (src, dest, amount, amtsrc, trans) tuples."""
    final = {}
    for m in defaults:
        final[_mod_identity(m)] = list(m)
    for m in _mod_level(inst_glob, inst_local):
        k = _mod_identity(m)
        if k in final:
            final[k][2] = m[2]
        else:
            final[k] = list(m)
    for m in _mod_level(pre_glob, pre_local):
        k = _mod_identity(m)
        if k in final:
            final[k][2] += m[2]
        else:
            final[k] = list(m)
    return [tuple(m) for m in final.values()]


def _mod_evaluable(m) -> tuple:
    """A carried modulator as the converter evaluates it per velocity, (amount, src,
    amtsrc) plus its transform when that is not linear — or None when it reads
    anything but velocity, or its amount source does, or it adds nothing."""
    src, _dest, amt, amtsrc, trans = m
    if amt == 0 or not _mod_reads_velocity(src):
        return None
    if amtsrc != MOD_SRC_NONE and not _mod_reads_velocity(amtsrc):
        return None
    return (amt, src, amtsrc) if trans == MOD_TRANS_LINEAR else (amt, src, amtsrc, trans)


# §8.4.2's default modulator (note-on velocity → initialFilterFc, −2400 cents) is
# deliberately NOT applied: §8.4.2 itself calls it an approximation of the AWE32, and
# applied to every bank it darkens each soft note of a bank voiced without it. A
# bank's own modulator of that shape still sounds, as any other modulator does.
def _zone_velocity_filter_mods(inst_glob, inst_local, pre_glob, pre_local):
    """A zone's velocity→filter modulators as (fc_mods, me2_mods): the evaluable
    modulators (see _mod_evaluable) aimed at initialFilterFc (8) and at
    modEnvToFilterFc (11), each a list evaluated later per velocity."""
    fc_mods, me2_mods = [], []
    for m in _zone_modulators(inst_glob, inst_local, pre_glob, pre_local):
        if m[1] not in (GEN_FILTERFC, GEN_MODENV2FILT):
            continue
        e = _mod_evaluable(m)
        if e is not None:
            (fc_mods if m[1] == GEN_FILTERFC else me2_mods).append(e)
    return (fc_mods, me2_mods)


def _eval_zone_filter_at(z: 'SFZone', vel: int):
    """(filter_fc, me2filt) for zone `z` at MIDI velocity `vel`, with its
    velocity→filter modulators added to the generators' summing nodes."""
    fc_mods, me2_mods = z.vel_filter_mods
    return z.filter_fc + _mod_sum_at(fc_mods, vel), z.me2filt + _mod_sum_at(me2_mods, vel)


# ── SF2 modulators (velocity → attenuation) and the note-volume axis ─────────
# A Taud note volume is LINEAR amplitude (the mixer applies vol ÷ 255), and the same
# number is the axis an Ixmp patch's volume range selects on. A SoundFont velocity is
# neither: it becomes attenuation through the default modulator of §8.4.1 — 960 cB ×
# the negative concave velocity curve, which is −40·log10(vel/127) dB, amplitude
# (vel/127)² — whose amount a bank may replace per instrument or add to per preset.
# GeneralUser-GS does both on nearly every instrument (800 cB is its usual amount; 0
# on its velocity-insensitive patches).
#
# So velocity becomes note volume through the curve the SoundFont actually applies,
# and so does every zone's velocity range: a note then sounds at the level the
# SoundFont gives it AND selects the layer its velocity range selects. Mapping
# velocity linearly instead (the old round(vel·63/127)) played a velocity-64 note
# 6 dB too loud, and handed a tracker volume of 32 the velocity-64 layer, which the
# SoundFont plays 12 dB down.

_DEFAULT_VEL2ATT = (0x0502, GEN_INITATTEN, 960, 0, 0)   # §8.4.1 (src, dest, amount, amtsrc, trans)
_DEFAULT_VEL2ATT_MODS = ((960, 0x0502, 0),)             # the same, as _zone_velocity_atten_mods emits it


def _zone_velocity_atten_mods(inst_glob, inst_local, pre_glob, pre_local) -> tuple:
    """A zone's velocity→attenuation modulators as a canonical, hashable tuple of
    evaluable modulators (see _mod_evaluable): §8.4.1's default with the zone's
    replacements and additions applied, plus any further note-on-velocity modulator
    aimed at initialAttenuation. The tuple doubles as the curve's identity
    (_vel_axis, _preset_vel_axes)."""
    out = []
    for m in _zone_modulators(inst_glob, inst_local, pre_glob, pre_local,
                              (_DEFAULT_VEL2ATT,)):
        if m[1] != GEN_INITATTEN:
            continue
        e = _mod_evaluable(m)
        if e is not None:
            out.append(e)
    return tuple(sorted(out))


def _zone_atten_at(z: 'SFZone', vel: int) -> float:
    """The attenuation (cB) zone `z` sounds at for velocity `vel`: its static
    initialAttenuation plus its velocity modulators, held in initialAttenuation's
    range [0, 1440] as a SUM — an out-of-range value "can be the result of the
    summation" and takes the nearest realisable one (§10.5)."""
    return max(0.0, min(1440.0, z.atten_raw_cb + _mod_sum_at(z.vel_atten_mods, vel)))


def _cc_gain(val: int) -> float:
    """The default CC7 and CC11 → attenuation modulators (§8.4.5, §8.4.7: 960 cB,
    the negative concave curve — the velocity default's shape) as linear gain:
    (val/127)², and −95 dB at 0."""
    return 10.0 ** (-960.0 * _mod_map(0x0587, val) / 200.0)


def _gain_to_v8(level: float) -> int:
    """A linear level on the 0..255 note-volume scale → the nearest note volume 1..255 IN
    DECIBELS (the crossover between x and x + 1 is their geometric mean). Never 0: a note
    the source plays must sound, and the quietest volume (−48 dB) is the nearest one to
    anything below it. The lane volume `M` is on the same scale."""
    x = int(level)
    if x < 1:
        return 1
    if x >= 255:
        return 255
    return x + 1 if level * level >= x * (x + 1) else x


class VelAxis:
    """One velocity → note-volume map, built from a velocity→attenuation curve.

    att[vel] is the curve's attenuation (cB) relative to its loudest velocity, and
    fwd[vel] the note volume that velocity plays at: att as linear amplitude on the
    0..255 scale, rounded in decibels (fwd[0] = 0). rep[x] is the velocity note volume x
    stands for — the median velocity mapping to x, or, for an x nothing maps to, the
    velocity whose level is nearest in decibels; x = 0 goes with the quietest step.
    A zone's volume range is every x whose rep lies in its velocity range (vrange), so
    velocity-adjacent zones meet without gap or overlap, and a note written at
    fwd[vel] selects the zone the SoundFont selects — unless the velocities sharing its x
    straddle a zone boundary and it is on the minority side."""
    __slots__ = ('att', 'fwd', 'rep')

    def __init__(self, mods):
        att = [_curve_att(mods, v) for v in range(1, 128)]
        top = min(att)
        self.att = [0.0] + [a - top for a in att]
        lvl = [0.0] + [255.0 * 10.0 ** (-a / 200.0) for a in self.att[1:]]
        self.fwd = [0] + [_gain_to_v8(lvl[v]) for v in range(1, 128)]
        rep = []
        for x in range(256):
            pre = [v for v in range(1, 128) if self.fwd[v] == x]
            if pre:
                rep.append(pre[len(pre) // 2])
            else:
                lx = math.log(max(x, 1))
                rep.append(min(range(1, 128), key=lambda v: abs(math.log(lvl[v]) - lx)))
        rep[0] = rep[1]
        self.rep = rep

    def monotonic(self) -> bool:
        """True when the curve never gets quieter as velocity rises."""
        return all(self.att[v] >= self.att[v + 1] for v in range(1, 127))

    def vrange(self, vlo: int, vhi: int):
        """(vol_lo, vol_hi) standing for the velocity range [vlo, vhi], or None when
        no note volume does (a sliver of velocities too quiet for any to stand for)."""
        xs = [x for x in range(256) if vlo <= self.rep[x] <= vhi]
        return (xs[0], xs[-1]) if xs else None


class AttCurve(tuple):
    """A velocity → attenuation curve as a TABLE: centibels for velocities 1…127
    (a reader's own velocity law, where SF2's is its modulators). Hashable, so it
    names its axis as a modulator tuple does."""
    __slots__ = ()


def _curve_att(curve, vel: int) -> float:
    """Curve `curve` (an AttCurve, or SF2 modulators) at velocity 1…127, centibels."""
    return curve[vel - 1] if isinstance(curve, AttCurve) else _mod_sum_at(curve, vel)


_AXIS_CACHE = {}


def _vel_axis(mods: tuple) -> VelAxis:
    """The (shared, immutable) axis of a velocity-curve identity tuple."""
    ax = _AXIS_CACHE.get(mods)
    if ax is None:
        ax = _AXIS_CACHE[mods] = VelAxis(mods)
    return ax


# An axis must tell a key's velocity layers apart. A curve spanning under 6 dB end to
# end maps them onto a handful of note volumes, so a key that HAS layers falls back to
# the default curve, and its zones keep their own flat level through gain correction.
MIN_AXIS_SPAN_CB = 60.0


def _preset_vel_axes(zones: list) -> list:
    """The note-volume axis (VelAxis) of each MIDI key 0..127 of a preset.

    A Taud note carries ONE volume, and every layer of a Metainstrument selects on it,
    so all the zones sounding at a key must share one axis — otherwise the layers would
    disagree about which velocity a volume stands for (the GeneralUser-GS snare lays a
    529 cB zone over a 900 cB one in every velocity band). The axis is the curve that
    covers most of the key's velocity range, summed over its zones (first seen wins a
    tie); a minority layer keeps its own level through gain correction
    (_split_layer_velocity_bands). A key whose winning curve is not monotonic, or is
    too flat to tell its velocity layers apart, takes the default curve instead.
    Built from the RAW zone list — stereo merging never changes a zone's keys,
    velocities or curve — so build_presets and assign_note_volumes always agree."""
    default = _vel_axis(_DEFAULT_VEL2ATT_MODS)
    axes = []
    for key in range(128):
        weight, layered = {}, False
        for z in zones:
            if z.keylo <= key <= z.keyhi:
                weight[z.vel_curve] = (weight.get(z.vel_curve, 0)
                                       + z.velhi - z.vello + 1)
                layered = layered or z.vello > 1 or z.velhi < 127
        if not weight:
            axes.append(default)
            continue
        ax = _vel_axis(max(weight, key=weight.get))
        if not ax.monotonic() or (layered and ax.att[1] < MIN_AXIS_SPAN_CB):
            ax = default
        axes.append(ax)
    return axes


def parse_sf2(path: str) -> SF2:
    f = open(path, 'rb')
    hdr = f.read(12)
    if hdr[:4] != b'RIFF' or hdr[8:12] != b'sfbk':
        sys.exit("error: not an SF2 file (bad RIFF/sfbk magic)")
    riff_end = 8 + struct.unpack_from('<I', hdr, 4)[0]

    pdta = {}
    smpl_off = smpl_size = 0
    long_names = None
    pos = 12
    while pos + 8 <= riff_end:
        f.seek(pos)
        chdr = f.read(8)
        if len(chdr) < 8:
            break
        cid = chdr[:4]
        sz  = struct.unpack_from('<I', chdr, 4)[0]
        if cid == b'LIST':
            ltype = f.read(4)
            inner = pos + 12
            inner_end = pos + 8 + sz
            while inner + 8 <= inner_end:
                f.seek(inner)
                shdr_ = f.read(8)
                scid = shdr_[:4]
                ssz  = struct.unpack_from('<I', shdr_, 4)[0]
                if ltype == b'pdta':
                    pdta[scid.decode('latin-1')] = f.read(ssz)
                elif ltype == b'INFO' and scid == b'mtpn':
                    # Microtone's long preset names (sfz2sf2.py): UTF-8, one
                    # per phdr record, 0x1E between. SF2 keeps 19 characters,
                    # and an SFZ library names its instruments by their paths.
                    long_names = f.read(ssz).rstrip(b'\x00').decode(
                        'utf-8', errors='replace').split('\x1e')
                elif ltype == b'sdta' and scid == b'smpl':
                    smpl_off, smpl_size = inner + 8, ssz
                inner += 8 + ssz + (ssz & 1)
        pos += 8 + sz + (sz & 1)

    for need in ('phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr'):
        if need not in pdta:
            sys.exit(f"error: SF2 missing required pdta sub-chunk '{need}'")
    if not smpl_size:
        sys.exit("error: SF2 has no smpl chunk (sample data)")

    shdr_data = pdta['shdr']
    shdrs = []
    for i in range(len(shdr_data) // 46 - 1):    # last record is EOS sentinel
        s = SFSampleHdr()
        off = i * 46
        s.name = shdr_data[off:off+20].split(b'\x00')[0].decode('latin-1',
                                                                errors='replace')
        (s.start, s.end, s.loopstart, s.loopend, s.rate) = \
            struct.unpack_from('<IIIII', shdr_data, off+20)
        s.origkey    = shdr_data[off+40]
        s.correction = struct.unpack_from('b', shdr_data, off+41)[0]
        s.link, s.stype = struct.unpack_from('<HH', shdr_data, off+42)
        if s.rate == 0:
            s.rate = 8363
        s.index = i
        shdrs.append(s)

    # Modulators (imod/pmod) are optional per chunk presence; default to empty so
    # banks without them parse unchanged. Used for SF2 velocity→filter modulators
    # (see _zone_velocity_filter_mods) that the bare generators would miss.
    imod = pdta.get('imod', b'')
    pmod = pdta.get('pmod', b'')

    # Instruments: index → (global_gens, global_mods, [(zone_gens, zone_mods)])
    inst_data, ibag, igen = pdta['inst'], pdta['ibag'], pdta['igen']
    n_inst = len(inst_data) // 22 - 1
    inst_zones = []
    for i in range(n_inst):
        b0 = struct.unpack_from('<H', inst_data, i*22 + 20)[0]
        b1 = struct.unpack_from('<H', inst_data, (i+1)*22 + 20)[0]
        inst_zones.append(_parse_bags(ibag, igen, imod, b0, b1, GEN_SAMPLEID))

    # Presets
    phdr, pbag, pgen = pdta['phdr'], pdta['pbag'], pdta['pgen']
    n_pre = len(phdr) // 38 - 1
    rows = []
    for i in range(n_pre):
        off = i * 38
        pname = phdr[off:off+20].split(b'\x00')[0].decode('latin-1',
                                                          errors='replace')
        if long_names and len(long_names) == n_pre and long_names[i]:
            pname = long_names[i]
        preset, bank, bag0 = struct.unpack_from('<HHH', phdr, off+20)
        bag1 = struct.unpack_from('<H', phdr, (i+1)*38 + 24)[0]
        rows.append((pname, bank, preset,
                     _parse_bags(pbag, pgen, pmod, bag0, bag1, GEN_INSTRUMENT)))
    return assemble_sf2(shdrs, inst_zones, rows, SmplChunk(f, smpl_off, smpl_size))


def assemble_sf2(shdrs: list, inst_zones: list, rows: list, frames) -> SF2:
    """A soundfont's zones from what its pdta says: `shdrs` [SFSampleHdr],
    `inst_zones` per instrument (global generators, global modulators,
    [(zone generators, zone modulators)]) as _parse_bags gives them, `rows`
    per preset (name, bank, program, (the same of its own zones, each naming
    an instrument)), and `frames` (SF2's doc) the samples the headers point
    into. Generators are {oper: amount} with the amounts as SF2 reads them
    (_gen_amount); a modulator is (src, dest, amount, amtsrc, trans)."""
    sf = SF2()
    sf.frames, sf.shdrs = frames, shdrs
    for s in shdrs:
        s.chunk = frames
    n_inst = len(inst_zones)
    sf.presets = {}
    for pname, bank, preset, (pglob, pglob_m, pzones) in rows:
        zones = []
        for pz_raw, pz_mods in pzones:
            pz = dict(pglob); pz.update(pz_raw)
            ii = pz[GEN_INSTRUMENT]
            if not (0 <= ii < n_inst):
                continue
            iglob, iglob_m, izones = inst_zones[ii]
            pk = pz.get(GEN_KEYRANGE, 0x7F00)
            pv = pz.get(GEN_VELRANGE, 0x7F00)
            pklo, pkhi = pk & 0xFF, (pk >> 8) & 0xFF
            pvlo, pvhi = pv & 0xFF, (pv >> 8) & 0xFF
            for iz_raw, iz_mods in izones:
                iz = dict(iglob); iz.update(iz_raw)
                si = iz[GEN_SAMPLEID]
                if not (0 <= si < len(sf.shdrs)):
                    continue
                s = sf.shdrs[si]
                if s.stype & 0x8000:             # ROM sample
                    continue
                ik = iz.get(GEN_KEYRANGE, 0x7F00)
                iv = iz.get(GEN_VELRANGE, 0x7F00)
                klo = max(ik & 0xFF, pklo); khi = min((ik >> 8) & 0xFF, pkhi)
                vlo = max(iv & 0xFF, pvlo); vhi = min((iv >> 8) & 0xFF, pvhi)
                if klo > khi or vlo > vhi:
                    continue

                z = SFZone()
                z.keylo, z.keyhi = klo, khi
                z.vello, z.velhi = vlo, vhi
                z.sample = s
                rk = iz.get(GEN_ROOTKEY, -1)
                z.rootkey = rk if 0 <= rk <= 127 else \
                            (s.origkey if s.origkey <= 127 else 60)
                z.tune_cents = ((iz.get(GEN_COARSETUNE, 0)
                                 + pz.get(GEN_COARSETUNE, 0)) * 100
                                + iz.get(GEN_FINETUNE, 0)
                                + pz.get(GEN_FINETUNE, 0)
                                + s.correction)
                z.modes = iz.get(GEN_SAMPLEMODES, 0) & 3
                z.pan   = max(-500, min(500, iz.get(GEN_PAN, 0)
                                        + pz.get(GEN_PAN, 0)))
                # scaleTuning is valid at both levels (SF2.04 §8.1.3), the preset's
                # added to the instrument's: the sum is held in its range
                z.scale = max(0, min(1200, iz.get(GEN_SCALETUNING, 100)
                                           + pz.get(GEN_SCALETUNING, 0)))
                z.key_hold, z.key_decay = (
                    max(-1200, min(1200, iz.get(g, 0) + pz.get(g, 0)))
                    for g in (GEN_KEY2VOLHOLD, GEN_KEY2VOLDECAY))
                # Volume-envelope ADSR (timecents at inst level, preset adds).
                z.env_delay  = _timecents_to_sec(iz.get(GEN_DELAY_VOLENV,  -12000)
                                                 + pz.get(GEN_DELAY_VOLENV,  0))
                z.env_attack = _timecents_to_sec(iz.get(GEN_ATTACK_VOLENV, -12000)
                                                 + pz.get(GEN_ATTACK_VOLENV, 0))
                z.env_hold   = _timecents_to_sec(iz.get(GEN_HOLD_VOLENV,   -12000)
                                                 + pz.get(GEN_HOLD_VOLENV,   0))
                z.env_decay  = _timecents_to_sec(iz.get(GEN_DECAY_VOLENV,  -12000)
                                                 + pz.get(GEN_DECAY_VOLENV,  0))
                z.env_sustain_cb = max(0, min(1440, iz.get(GEN_SUSTAIN_VOLENV, 0)
                                              + pz.get(GEN_SUSTAIN_VOLENV, 0)))
                z.env_release = _timecents_to_sec(iz.get(GEN_RELEASE_VOLENV, -12000)
                                                  + pz.get(GEN_RELEASE_VOLENV, 0))
                # initialAttenuation: per-zone static gain in cB (preset adds to inst).
                # Clamped to the SF2 spec range [0, 1440] so any out-of-range value can
                # never collapse the folded vol-env to silence (see _SIGNED_GENS note).
                # The preset+instrument initialAttenuation is scaled by 0.4 as the EMU
                # hardware does (EMU_ATTENUATION_FACTOR) before it is held in the SF2
                # [0, 1440] cB range, so the instruments balance as the bank intends.
                z.atten_raw_cb = EMU_ATTENUATION_FACTOR * (iz.get(GEN_INITATTEN, 0)
                                                           + pz.get(GEN_INITATTEN, 0))
                z.atten_cb = max(0, min(1440, z.atten_raw_cb))
                # Velocity→attenuation: the default modulator as this zone overrides
                # it. Not folded here — it decides the note-volume axis (VelAxis).
                z.vel_atten_mods = _zone_velocity_atten_mods(iglob_m, iz_mods,
                                                             pglob_m, pz_mods)
                # Static low-pass filter. initialFilterFc is absolute cents (default
                # 13500 ≈ open); initialFilterQ is cB of resonance (default 0).
                z.filter_fc = iz.get(GEN_FILTERFC, 13500) + pz.get(GEN_FILTERFC, 0)
                z.filter_q  = max(0, iz.get(GEN_FILTERQ, 0) + pz.get(GEN_FILTERQ, 0))
                # Modulation envelope (drives pitch via modEnvToPitch and/or filter via
                # modEnvToFilterFc). Times are timecents; sustain is 0.1%-of-full DECREASE.
                z.m_delay   = _timecents_to_sec(iz.get(GEN_DELAY_MODENV,  -12000)
                                                + pz.get(GEN_DELAY_MODENV,  0))
                z.m_attack  = _timecents_to_sec(iz.get(GEN_ATTACK_MODENV, -12000)
                                                + pz.get(GEN_ATTACK_MODENV, 0))
                z.m_hold    = _timecents_to_sec(iz.get(GEN_HOLD_MODENV,   -12000)
                                                + pz.get(GEN_HOLD_MODENV,   0))
                z.m_decay   = _timecents_to_sec(iz.get(GEN_DECAY_MODENV,  -12000)
                                                + pz.get(GEN_DECAY_MODENV,  0))
                z.m_sustain_pc = max(0, min(1000, iz.get(GEN_SUSTAIN_MODENV, 0)
                                            + pz.get(GEN_SUSTAIN_MODENV, 0)))
                z.m_release = _timecents_to_sec(iz.get(GEN_RELEASE_MODENV, -12000)
                                                + pz.get(GEN_RELEASE_MODENV, 0))
                z.me2pitch  = iz.get(GEN_MODENV2PITCH, 0) + pz.get(GEN_MODENV2PITCH, 0)
                z.me2filt   = iz.get(GEN_MODENV2FILT,  0) + pz.get(GEN_MODENV2FILT,  0)
                _zone_lfo_pitch(z, iz, pz)
                # SF2 velocity→filter modulators (bare generators do not carry them).
                # Folded per-velocity in _split_velocity_filter so each velocity band gets
                # the cutoff / mod-env-to-filter its modulators give it (the GeneralUser-GS
                # "muffled" fix). Combined inst(replace)+preset(add) per SF2.04 §9.5.1.
                z.vel_filter_mods = _zone_velocity_filter_mods(iglob_m, iz_mods,
                                                               pglob_m, pz_mods)
                # exclusiveClass is instrument-level and NON-additive (SF2.04 §8.1.2 #57):
                # a new note in class C rapidly terminates sounding notes of the same class
                # in the same preset. Drum kits use it so a closed hi-hat (42) chokes a
                # ringing open hi-hat (46).
                z.excl_class = iz.get(GEN_EXCLUSIVECLASS, 0)
                z.a_start = (s.start + iz.get(GEN_START_OFF, 0)
                             + 32768 * iz.get(GEN_START_COARSE, 0))
                z.a_end   = (s.end + iz.get(GEN_END_OFF, 0)
                             + 32768 * iz.get(GEN_END_COARSE, 0))
                z.a_start = max(0, z.a_start)
                z.a_end   = max(z.a_start, min(z.a_end, frames.count))
                z.loop_abs_start = (s.loopstart + iz.get(GEN_STARTLOOP_OFF, 0)
                                    + 32768 * iz.get(GEN_STARTLOOP_COARSE, 0))
                z.loop_abs_end   = (s.loopend + iz.get(GEN_ENDLOOP_OFF, 0)
                                    + 32768 * iz.get(GEN_ENDLOOP_COARSE, 0))
                # positions within the zone's own sample (the builder's zone)
                z.a_start -= s.start
                z.a_end -= s.start
                z.loop_abs_start -= s.start
                z.loop_abs_end -= s.start
                z.pair = None
                z.stereo = False
                z.xfade = None
                z.rate = s.rate
                z.name = s.name
                z.src = {'igen': iz, 'pgen': pz,
                         'imod': _zone_mods(iglob_m, iz_mods), 'pmod': _zone_mods(pglob_m, pz_mods),
                         'key': s.origkey, 'correction': s.correction}
                zones.append(z)
        if zones:
            sf.presets[(bank, preset)] = (pname, zones)
    return sf


# ── Preset resolution / Taud instrument building ──────────────────────────────

def preset_address(inst_key) -> str:
    """An instrument key as the app's lists number a preset: bank:program."""
    return f'{128 if inst_key[0] == "d" else inst_key[1]}:{inst_key[-1]:03d}'


def resolve_preset(sf: SF2, inst_key, perc_force):
    """inst_key: ('m', bank, prog) or ('d', prog). Returns (name, zones) or None."""
    if inst_key[0] == 'd':
        prog = inst_key[1]
        cands = []
        if perc_force is not None:
            cands.append(tuple(perc_force))
        cands += [(128, prog), (128, 0)]
    else:
        _, bank, prog = inst_key
        cands = [(bank, prog), (0, prog)]
    for c in cands:
        if c in sf.presets:
            return sf.presets[c]
    # Last resort: same program number in any bank, then nothing.
    prog = inst_key[1] if inst_key[0] == 'd' else inst_key[2]
    for (b, p) in sorted(sf.presets):
        if p == prog:
            return sf.presets[(b, p)]
    return None


def merge_stereo_zones(zones: list, keep_stereo: bool = False) -> list:
    """Collapse L/R zone pairs into single zones. Two flavours are merged:
      (1) LINKED stereo — samples are each other's sampleLink with L/R types;
      (2) PAN stereo — two MONO-typed zones with the same key/vel rect and
          opposite hard pan (±500). SGM/Timbres store most "stereo" samples this
          way (e.g. 'VA LGFF C3-L' / '…-R'), NOT as linked L/R.
    The merged zone mixes both channels to mono and drops the pan override —
    unless `keep_stereo` (item 90), where the pair is kept as a genuine stereo
    sample: two pool spans joined by an Ixmp 's' patch. Either way the pan
    override goes, because the pair itself carries the image.
    Merging is essential: an unmerged R zone fully overlaps its L zone, so the
    disjointify spills it into a SECOND layer that then plays CENTRED alongside
    the L zone — a spurious +6 dB doubling. Lone L/R zones keep their channel."""
    out = []
    used = set()
    for i, z in enumerate(zones):
        if i in used:
            continue
        s = z.sample
        partner = None
        if s.stype in (2, 4):
            for j in range(i + 1, len(zones)):
                if j in used:
                    continue
                z2 = zones[j]
                if (z2.sample.index == s.link
                        and (z2.keylo, z2.keyhi, z2.vello, z2.velhi)
                            == (z.keylo, z.keyhi, z.vello, z.velhi)
                        and z2.modes == z.modes
                        and z2.rootkey == z.rootkey):
                    partner = j
                    break
        if partner is None and z.pan is not None and abs(z.pan) >= 400:
            for j in range(i + 1, len(zones)):
                if j in used:
                    continue
                z2 = zones[j]
                if (z2.sample is not z.sample
                        and z2.pan is not None and abs(z2.pan) >= 400
                        and (z.pan < 0) != (z2.pan < 0)        # opposite sides
                        and (z2.keylo, z2.keyhi, z2.vello, z2.velhi)
                            == (z.keylo, z.keyhi, z.vello, z.velhi)
                        and z2.modes == z.modes
                        and z2.rootkey == z.rootkey):
                    partner = j
                    break
        if partner is not None:
            used.add(partner)
            z2 = zones[partner]
            z.pair = (z.sample, z2.sample, z2.a_start)
            z.stereo = keep_stereo
            z.pan = None                          # mixed to mono → centred
            z.a_end = z.a_start + min(z.a_end - z.a_start,
                                      z2.a_end - z2.a_start)
        out.append(z)
    return out


def apply_exclusive_class(song, sf, perc_force):
    """SF2 exclusiveClass (gen 57): "when this note is initiated, any other sounding
    note with the same exclusive class value should be rapidly terminated", and "the
    scope of the exclusive class is the entire preset" (SF2.04 §8.1.2 #57). GM drum kits
    use it so a closed hi-hat (key 42) chokes a ringing open hi-hat (key 46); without it
    the open hi-hat's multi-second tail washes over the whole beat and buries the other
    hits.

    Resolve each percussion note's exclusiveClass from the SF2 zone it plays, then within
    each (channel, preset, class) serialise the chokes — a note sounds on one channel,
    and a kit changed under a ringing note is another preset: every note is cut at the next note of the
    same class that starts strictly later. `emit_cells` emits a fast note-fade
    (NOTE_FASTFADE) at that point and `allocate_voices` keeps the choked voice foreground
    until then. Drum channel only — GM melodic presets do not set gen 57, and a hard choke
    would fight the melodic key-off/release machinery."""
    zone_cache = {}
    def excl_of(n):
        if not n.drum:
            return 0
        zones = zone_cache.get(n.inst_key)
        if zones is None:
            res = resolve_preset(sf, n.inst_key, perc_force)
            zones = merge_stereo_zones(res[1]) if res else []  # mono view: only rects/classes are read here
            zone_cache[n.inst_key] = zones
        # SF2 zone selection: first zone whose key/velocity rect contains the note.
        for z in zones:
            if z.keylo <= n.key <= z.keyhi and z.vello <= n.vel <= z.velhi:
                return z.excl_class
        return 0

    groups = {}
    for n in song.notes:
        c = excl_of(n)
        if c:
            groups.setdefault((n.ch, n.inst_key, c), []).append(n)

    n_cut = 0
    for notes in groups.values():
        notes.sort(key=lambda n: n.start_ft)
        for i, n in enumerate(notes):
            for j in range(i + 1, len(notes)):
                if notes[j].start_ft > n.start_ft:    # next strictly-later onset chokes n
                    n.excl_cut_ft = notes[j].start_ft
                    n_cut += 1
                    break
    if n_cut:
        vprint(f"  exclusiveClass: {n_cut} percussion choke(s) across "
               f"{len(groups)} group(s)")


def assign_note_volumes(song, sf, perc_force) -> None:
    """Give every note its volume: its velocity through its preset's note-volume axis
    at its key (VelAxis.fwd) — the level the SoundFont plays it at, relative to the
    preset's loudest velocity there. build_presets derives the patches' volume ranges
    from the same axes, so the note also selects the layer its velocity selects."""
    axes_of = {}
    for n in song.notes:
        axes = axes_of.get(n.inst_key)
        if axes is None:
            res = resolve_preset(sf, n.inst_key, perc_force)
            axes = axes_of[n.inst_key] = _preset_vel_axes(res[1] if res else [])
        ax = axes[max(0, min(127, n.key))]
        v = max(1, min(127, n.vel))
        n.vol8 = ax.fwd[v]


def _key_span(lo: int, hi: int) -> tuple:
    """The note values of MIDI keys lo…hi, first and last: half a semitone past
    either, and to the end of the scale at key 0 and key 127."""
    def edge(k):
        return max(0, min(0xFFFF, round(TAUD_C4 + (k - 0.5 - 60) * UNITS_PER_SEMI)))
    return (0x0000 if lo <= 0 else edge(lo),
            0xFFFF if hi >= 127 else max(0, edge(hi + 1) - 1))


def _rects_of_zone(z: SFZone, axes: list) -> list:
    """Zone key/vel ranges → [((pitch_lo, pitch_hi, vol_lo, vol_hi), axis)], one per run
    of keys sharing a note-volume axis — a single rect unless the zone spans keys whose
    axes differ. Pitch bounds sit on half-semitone boundaries so triggers carrying an
    initial pitch bend (< 50 cents) still land inside the right rectangle; adjacent
    zones stay disjoint. The volume range is the axis's image of the velocity range
    (VelAxis.vrange); a run no note volume reaches yields nothing."""
    out = []
    k = z.keylo
    while k <= z.keyhi:
        ax = axes[min(k, 127)]
        kb = k
        while kb < z.keyhi and axes[min(kb + 1, 127)] is ax:
            kb += 1
        vr = ax.vrange(z.vello, z.velhi)
        if vr is not None:
            out.append((_key_span(k, kb) + (vr[0], vr[1]), ax))
        k = kb + 1
    return out


def _rect_subtract(r, k):
    """Pieces of rectangle r not covered by rectangle k (≤ 4 pieces)."""
    p0, p1, v0, v1 = r
    q0, q1, w0, w1 = k
    if p1 < q0 or p0 > q1 or v1 < w0 or v0 > w1:
        return [r]
    pieces = []
    if p0 < q0: pieces.append((p0, q0 - 1, v0, v1))
    if p1 > q1: pieces.append((q1 + 1, p1, v0, v1))
    m0, m1 = max(p0, q0), min(p1, q1)
    if v0 < w0: pieces.append((m0, m1, v0, w0 - 1))
    if v1 > w1: pieces.append((m0, m1, w1 + 1, v1))
    return pieces


class MonoSample:
    """One pooled (deduplicated) u8 sample slice — mono, or (item 90) a STEREO
    pair, where `data_r` holds the right channel: a second pool span of the same
    length that every resample/cap/truncate step below keeps frame-aligned with
    `data`, and that the Ixmp patch names through its 's' block."""
    __slots__ = ('pair', 'stereo', 'a_start', 'frames', 'rate', 'name',
                 'data', 'data_r', 'offset', 'offset_r',
                 'ratio', 'loop_native', 'synth_loop', 'synth_decay',
                 'pcm', 'pcm_r', 'smp', 'whole')
    def __init__(self, z: SFZone):
        self.pair    = z.pair                    # None or (left, right, right's start)
        self.stereo  = bool(getattr(z, 'stereo', False)) and z.pair is not None
        self.data_r  = None
        self.offset_r = 0
        self.a_start = z.a_start
        self.frames  = max(0, z.a_end - z.a_start)
        self.rate    = z.rate
        self.name    = z.name
        self.data    = None
        self.ratio   = 1.0
        self.offset  = 0
        # SF2 loop in NATIVE frames (mirrors the Patch loop test), or None when this
        # slice has no loop. Used by build_sample_inst_bin to decide how to fit an
        # over-length sample: a no-loop sample gets a synthesized loop, a looped one
        # is preserved (kept at 32 kHz when its loop fits, else fit-to-cap). Dedup
        # keeps the first zone's loop (same slice ⇒ same loop in practice).
        ls_n = max(0, min(z.loop_abs_start - z.a_start, self.frames))
        le_n = max(0, min(z.loop_abs_end   - z.a_start, self.frames))
        self.loop_native = (ls_n, le_n) if (z.modes in (1, 3) and le_n - ls_n >= 2) else None
        # Set when a too-long, originally UN-looped sample is resampled to the 32 kHz
        # floor and given a synthesized sustain loop (see _synth_sustain_loop): a
        # (loop_start, loop_end) pair in the FINAL output-frame domain (already scaled
        # by every resample) and the seconds over which a peak->0 vol-envelope fades
        # the looped note to silence (_synth_decay_vol_env). When set, the loop points
        # and vol-envelope of EVERY record/patch using this sample are overridden.
        self.synth_loop  = None
        self.synth_decay = None
        self.pcm = self.pcm_r = None   # the 16-bit frames, kept only for an archive
        self.smp     = z.sample                  # its sample (an archive pools it whole)
        self.whole   = False                     # for an archive, whose IGeo has the rate itself

    def rate_field(self, ratio: float) -> tuple:
        """The record's rate, resampled by `ratio`, and the octaves its detune
        takes of a rate past the field's 65535 Hz (taud_common.fit_rate)."""
        if self.whole:
            return max(1, min(0xFFFF, round(self.rate * ratio))), 0
        return fit_rate(self.rate * ratio)

    def key(self):
        # The stereo flag is part of the identity: the same pair rendered as one
        # mono mix and as two channels are different pool contents.
        return (self.pair[0].uid, self.pair[1].uid, self.smp.at(self.a_start), self.frames,
                self.stereo) if self.pair else (-1, -1, self.smp.at(self.a_start), self.frames, False)

    def render(self, sf: SF2, keep16: bool = False, lazy: bool = False):
        """The 8-bit data (and with `keep16` the 16-bit frames it is the top
        byte of: a 16-bit archive keeps those). `lazy` (an archive's build,
        _whole_pool's lazy pool): nothing is read — data and data_r are
        FrameCounts, as long as the frames would be — and frames_of() reads
        them when the archive's writer takes them, one sample at a time."""
        if lazy:
            if self.data is None:
                n = min(self.frames, 1 << 24)
                if self.pair:
                    m = min(self.smp.readable(self.a_start, n), self.pair[1].readable(self.pair[2], n))
                    self.data = FrameCount(m)
                    self.data_r = FrameCount(m) if self.stereo else None
                else:
                    self.data = FrameCount(self.smp.readable(self.a_start, n))
                self.frames = len(self.data)
            return
        if self.data is not None and not isinstance(self.data, FrameCount) \
                and (self.pcm is not None or not keep16):
            return
        self.data, self.data_r, self.pcm, self.pcm_r = self.frames_of(keep16)
        self.frames = len(self.data)

    def frames_of(self, keep16: bool = False):
        """(data, data_r, pcm, pcm_r) as render keeps them: the 8-bit frames,
        the right channel's, and with `keep16` the 16-bit frames they are the
        top byte of (None where there is none)."""
        n = min(self.frames, 1 << 24)            # hard sanity cap (16M frames)
        data_r = pcm = pcm_r = None
        if self.pair:
            la = self.smp.read(self.a_start, n)
            ra = self.pair[1].read(self.pair[2], n)
            m  = min(len(la), len(ra))
            if self.stereo:
                data   = bytes(((la[i] >> 8) + 128) & 0xFF for i in range(m))
                data_r = bytes(((ra[i] >> 8) + 128) & 0xFF for i in range(m))
                if keep16:
                    pcm, pcm_r = la[:m], ra[:m]
            else:
                mix = array.array('h', ((la[i] + ra[i]) >> 1 for i in range(m)))
                data = bytes(((s >> 8) + 128) & 0xFF for s in mix)
                if keep16:
                    pcm = mix
        else:
            la = self.smp.read(self.a_start, n)
            data = bytes(((s >> 8) + 128) & 0xFF for s in la)
            if keep16:
                pcm = la
        return data, data_r, pcm, pcm_r


class FrameCount:
    """A pooled sample's frames not read yet (MonoSample.render(lazy=True)):
    only how many there are."""
    __slots__ = ('n',)

    def __init__(self, n: int):
        self.n = n

    def __len__(self):
        return self.n


class Lazy:
    """`n` frames of a pool that read(), a function, gives when asked."""
    __slots__ = ('n', 'read')

    def __init__(self, n: int, read):
        self.n, self.read = n, read

    def __len__(self):
        return self.n


class LazyPool:
    """An archive's virtual pool whose frames are read when the writer takes
    a slice of it (TsarWriter.add_program takes each sample's channels by
    their spans): `typecode` 'B' or 'h' as the array it stands for, its parts
    (Lazy) laid end to end — so a program of gigabytes is never held whole.
    Its length is `size`, and it has no len() ON PURPOSE: len() must fit a
    C ssize_t, which under Pyodide (wasm32) stops at 2^31 - 1, and a big
    library's program passes that (Ivy Audio's Piano in 162: 2.2 × 10^9
    frames; the virtual pool has room for 2^32)."""

    def __init__(self, bits: int):
        self.typecode = 'h' if bits == 16 else 'B'
        self.parts, self.starts, self.size = [], [], 0

    def extend(self, part):
        if len(part):
            self.starts.append(self.size)
            self.parts.append(part)
            self.size += len(part)

    def append(self, value):
        tc = self.typecode
        self.extend(Lazy(1, lambda: array.array(tc, [value])))

    def __getitem__(self, sl):
        a, b = sl.start, sl.stop
        out = array.array(self.typecode)
        i = max(0, bisect.bisect_right(self.starts, a) - 1)
        while i < len(self.parts) and self.starts[i] < b:
            s0, part = self.starts[i], self.parts[i]
            lo, hi = max(a, s0), min(b, s0 + len(part))
            if lo < hi:
                got = part.read()
                out.extend(got if (lo, hi) == (s0, s0 + len(part)) else got[lo - s0:hi - s0])
            i += 1
        return out


class Patch:
    """One Ixmp-patch-to-be: a disjoint rect plus the zone's sample fields.
    `key` is the MIDI key it is in tune at, the zone's middle one unless given;
    it matters only where the zone's keys are not a semitone apart
    (_key_patches)."""
    __slots__ = ('rect', 'zone', 'ms', 'loop_start', 'loop_end', 'loop_mode',
                 'detune', 'pan8', 'hits')
    def __init__(self, rect, z: SFZone, ms: MonoSample, key: float = None):
        self.rect = rect
        self.zone = z
        self.ms   = ms
        ls = z.loop_abs_start - z.a_start
        le = z.loop_abs_end   - z.a_start
        nf = max(0, z.a_end - z.a_start)
        ls = max(0, min(ls, nf)); le = max(0, min(le, nf))
        if z.modes in (1, 3) and le - ls >= 2:
            self.loop_mode  = 1 | (0x4 if z.modes == 3 else 0)
            self.loop_start = ls
            self.loop_end   = le
        else:
            self.loop_mode  = 0
            self.loop_start = 0
            self.loop_end   = 0
        # samplingRate = SF2 rate; the rootkey/tuning shift goes into the
        # signed 4096-TET detune so MIDI key 60 always means noteVal 0x5000.
        # The engine moves a semitone a key; where the zone does not (its
        # scale: cents per key, 0 = fixed-pitch drums) the detune makes up the
        # difference at one key, k_ref.
        k_ref = (z.keylo + z.keyhi) / 2.0 if key is None else key
        det = round(((k_ref - z.rootkey) * (z.scale / 100.0)
                     - (k_ref - 60.0)) * UNITS_PER_SEMI
                    + z.tune_cents * 4096.0 / 1200.0)
        self.detune = max(-0x8000, min(0x7FFF, det))
        if z.pan is None:
            self.pan8 = IXMP_PAN_NO_OVERRIDE
        else:
            # (a hard right of 255 would read as the "no pan of its own" sentinel)
            self.pan8 = max(0, min(IXMP_PAN_NO_OVERRIDE - 1, round(127.5 + z.pan * 255.0 / 1000.0)))
        self.hits = 0

    def to_ixmp_dict(self, canonical, bpm0, fadeout_override):
        r = self.ms.ratio
        # Synthesized-loop samples carry their loop in the final output-frame domain
        # (already resampled) and force a plain forward loop; otherwise the zone's SF2
        # loop scaled by this sample's resample ratio.
        if self.ms.synth_loop is not None:
            ls_w, le_w, lm_w = self.ms.synth_loop[0], self.ms.synth_loop[1], 1
        else:
            # Length rounded once, never the two ends (taud_common.scale_loop).
            ls_w, le_w = scale_loop(self.loop_start, self.loop_end, r, len(self.ms.data))
            lm_w = self.loop_mode
        rate, octaves = self.ms.rate_field(r)
        d = {
            'pitch_start':         self.rect[0],
            'pitch_end':           self.rect[1],
            'volume_start':        self.rect[2],
            'volume_end':          self.rect[3],
            'sample_ptr':          self.ms.offset,
            'sample_length':       min(len(self.ms.data), 0xFFFF),
            'play_start':          0,
            'loop_start':          min(0xFFFF, ls_w),
            'loop_end':            min(0xFFFF, le_w),
            'sampling_rate':       rate,
            'sample_detune':       max(-0x8000, min(0x7FFF, self.detune + octaves)),
            'loop_mode':           lm_w,
            # A patch without one takes the record's: in the middle it says so itself,
            # unless that is where the record is.
            'default_pan':         0x80 if self.pan8 == IXMP_PAN_NO_OVERRIDE
                                   and canonical.pan8 not in (IXMP_PAN_NO_OVERRIDE, 0x80) else self.pan8,
            'default_note_volume': 0,            # no override → base DNV
            'vibrato_speed':       0,
            'vibrato_sweep':       0,
            'vibrato_depth':       0,
            'vibrato_rate':        0,
            'vibrato_waveform':    0xFF,         # no override
        }
        # Auto-vibrato: the base record carries the canonical zone's; a patch whose
        # zone differs overrides all five fields (one sentinel governs them, File
        # Format §9.10) — with depth 0 where the zone has none.
        vib_s = _zone_vibrato(self.zone, bpm0)
        if vib_s != _zone_vibrato(canonical.zone, bpm0):
            sp, sw, dp = vib_s or (0, 0, 0)
            d.update(vibrato_speed=sp, vibrato_sweep=sw, vibrato_depth=dp,
                     vibrato_rate=0, vibrato_waveform=0)
        # Stereo pair (item 90): channel 2 is its own pool span, same length and
        # geometry — only an Ixmp patch can say so, which is why a stereo
        # canonical is emitted as a patch too (see build_ixmp).
        if self.ms.stereo and self.ms.data_r:
            d['channels'] = {'mode': IXMP_CHAN_DISCRETE, 'flags': 0,
                             'ptrs': [self.ms.offset_r]}
        # Per-patch overrides — emitted ONLY when they differ from the canonical
        # zone (whose envelopes/filter live in the base instrument record, which the
        # patch falls through to when a block is absent). This is what gives SF2
        # velocity / key layers their own ADSR + filter while keeping patches lean.
        z, c = self.zone, canonical.zone
        # Effective vol-env: a synthesized-loop sample uses a peak->0 decay (no sustain),
        # else the zone's SF2 ADSR. Emitted only when it differs from the canonical's.
        leg = fadeout_override is None
        vol_self  = _effective_vol_env(z, self.ms, bpm0, leg)
        vol_canon = _effective_vol_env(c, canonical.ms, bpm0, leg)
        if vol_self != vol_canon:
            d['vol_env'] = vol_self
        # SF-mode filter: mode flag + 16-bit cutoff cents / Q centibels + filter env.
        sf_s, cut_s, res_s, filt_s = _zone_filter_sf(z)
        sf_c, cut_c, res_c, filt_c = _zone_filter_sf(c)
        pit_s = _pitch_env_block(z) if z.me2pitch else None
        pit_c = _pitch_env_block(c) if c.me2pitch else None
        # Emit the 'x' block when filter (mode/cutoff/resonance/env) OR initialAttenuation
        # differs from the canonical (base) zone. initialAttenuation is a per-voice gain (NOT
        # folded into the env); when 'x' is present it carries this patch's atten, else the
        # voice inherits the base record's atten. A differing filter ENV must co-emit 'x'
        # because the env's node ratios scale the patch's OWN peak cutoff (the 'x' cutoff).
        att_s = atten_cb_to_octet(z.atten_cb)
        att_c = atten_cb_to_octet(c.atten_cb)
        # Volume Fadeout = this patch's own SF2 release segment (0 where its envelope has
        # it); emit 'x' when it (or any filter / atten field) differs from the canonical zone so the per-layer release
        # time is faithful (an absent 'x' falls through to the base record's fadeout). A
        # synthesized-loop sample keeps its key-off fadeout too: the peak->0 decay vol-env
        # (no sustain wrap) only fades the HELD note to silence ~SF2_SYNTH_DECAY_SEC after
        # note-on; on key-off the voice must still release over the SF2 release time
        # (SF2.04 §9.1.7). Forcing 0 here left key-off inert, so released notes rang for the
        # whole 10 s decay (audible on piano/pizz/mallet patches in Musyng Kite & Timbres
        # of Heaven 4.00 whose long unlooped samples take the synth-loop path).
        fo_s = _zone_fadeout(z, bpm0, fadeout_override, self.ms)
        fo_c = _zone_fadeout(c, bpm0, fadeout_override, canonical.ms)
        filt_differs = (filt_s != filt_c)
        if (sf_s != sf_c or cut_s != cut_c or res_s != res_c or att_s != att_c
                or filt_differs or fo_s != fo_c):
            d['extra'] = {'fadeout':            fo_s,
                          'filter_sf_mode':     sf_s,
                          'default_cutoff':     cut_s,
                          'default_resonance':  res_s,
                          'initial_attenuation': att_s}
        if filt_differs:
            if filt_s is not None:
                d['filter_env'] = filt_s
            elif filt_c is not None:
                # This patch has NO filter env but the base/canonical zone DOES. Without an
                # explicit override the voice INHERITS the base record's filter env (the
                # engine's resolveActiveEnvelopes falls a patch through to the base pf-slots),
                # and since the canonical of a shared layer is the most-HIT drum (e.g. the
                # kick, ~6kHz me2filt sweep), an unfiltered patch like the open hi-hat gets
                # that sweep applied → "incredibly lowpassed". Emit an absent filter-env block
                # (PRESENT bit clear) so the engine sets hasFilterEnv=false and, with this
                # patch's 'x' cutoff already = off, bypasses the filter entirely.
                d['filter_env'] = {'loop': ENV_PF_FILTER, 'sustain': 0,
                                   'nodes': [(0, 0)] * 25}
        if pit_s != pit_c:
            if pit_s is not None:
                d['pitch_env'] = pit_s
            elif pit_c is not None:
                # Same inherited-env hazard as the filter leg above: a patch with no pitch
                # env must explicitly override the base's, or it inherits the canonical's
                # modEnvToPitch sweep (e.g. an 808 tom's pitch drop bleeding onto a co-layered
                # drum). Absent pitch-env block: m-bit clear (pitch role) + PRESENT bit clear.
                d['pitch_env'] = {'loop': 0, 'sustain': 0, 'nodes': [(0, 0)] * 25}
        return d


# How far a key's envelope times may lie from its patch's: an eighth of an octave, 9 %,
# a decibel by the time a decay has fallen ten.
KEY_TIME_CENTS = 150


def _key_times(z: SFZone) -> list:
    """The zone as runs of keys with one set of envelope times: [(lo, hi, zone)…].
    SF2's keynumToVolEnvHold and -Decay (SF2.04 §8.1.2 #39, #40) shorten them by so
    many timecents a key, and lengthen them below key 60 — a string bass rings for
    seconds, its top notes for a fraction of one — so each run gets the zone with the
    times of its middle key. One run, `z` itself, where nothing depends on the key."""
    tc = max(abs(getattr(z, 'key_decay', 0)) if z.env_decay > 0.001 else 0,
             abs(getattr(z, 'key_hold', 0)) if z.env_hold > 0.001 else 0)
    if not tc or z.env_sustain_cb <= 0:        # a level that never falls has no time to
        return [(z.keylo, z.keyhi, z)]
    run = 1 + 2 * KEY_TIME_CENTS // tc
    out = []
    for lo in range(z.keylo, z.keyhi + 1, run):
        hi = min(lo + run - 1, z.keyhi)
        q = copy.copy(z)
        keys = 60.0 - (lo + hi) / 2.0
        q.env_hold = min(100.0, z.env_hold * 2.0 ** (z.key_hold * keys / 1200.0))
        q.env_decay = min(100.0, z.env_decay * 2.0 ** (z.key_decay * keys / 1200.0))
        out.append((lo, hi, q))
    return out


def _key_patches(rect, z: SFZone, ms: MonoSample) -> list:
    """The patches of one disjoint piece of a zone: one, unless something else than
    its pitch goes by the key. Envelope times do in runs of keys (_key_times), and so
    does the pitch where the zone's keys are not a semitone apart (SF2 scaleTuning,
    SFZ pitch_keytrack, an EXS24's key-to-pitch routing): a patch has one detune, so
    there each key has a patch of its own — or each run of keys that one detune keeps
    within KEY_TUNE_CENTS of their pitches."""
    off = abs(100.0 - z.scale)               # what a key further away adds (cents)
    times = _key_times(z)
    if len(times) == 1 and (z.keylo == z.keyhi or off * (z.keyhi - z.keylo) / 2.0 <= KEY_TUNE_CENTS):
        return [Patch(rect, times[0][2], ms)]
    out = []
    for first, last, q in times:
        tuned = off * (last - first) / 2.0 > KEY_TUNE_CENTS
        run = 1 + int(2.0 * KEY_TUNE_CENTS / off) if tuned else last - first + 1
        for lo in range(first, last + 1, run):
            hi = min(lo + run - 1, last)
            n0, n1 = _key_span(lo, hi)
            n0, n1 = max(n0, rect[0]), min(n1, rect[1])
            if n0 <= n1:
                out.append(Patch((n0, n1, rect[2], rect[3]), q, ms, (lo + hi) / 2.0))
    return out


class TaudInstrument:
    __slots__ = ('slot', 'inst_key', 'name', 'patches', 'canonical', 'usable',
                 # True when this instrument is a LAYER of a multi-layer Metainstrument
                 # (set in allocate_slots). Meta layers emit the canonical INTO the Ixmp
                 # patch list too (build_ixmp) so the engine's resolvePatch covers the whole
                 # layer and a note in the layer's gating bbox but outside every patch
                 # resolves to null → the engine keeps the layer SILENT instead of sounding
                 # its base/canonical sample (the spurious meta-layer fallback). A standalone
                 # single-layer instrument keeps the canonical in its base record only.
                 'is_meta_layer')
    # patches: kept Patch list in zone order, canonical Patch INCLUDED
    # (the Ixmp emitter skips it unless is_meta_layer; the base record carries its fields).


def _rect_overlap(a, b) -> bool:
    """True when two (pitch_lo, pitch_hi, vol_lo, vol_hi) rectangles intersect."""
    p0, p1, v0, v1 = a
    q0, q1, w0, w1 = b
    return not (p1 < q0 or p0 > q1 or v1 < w0 or v0 > w1)


def _partition_layers(zones: list, registry: dict, max_layers: int, axes: list):
    """Split zones into disjoint layers by ITERATED first-wins disjointify.

    Layer 0 is the classic disjointify result: each zone is rectangle-SUBTRACTED
    against the rects already placed in the layer, so its non-overlapping pieces
    tile in. Velocity-adjacent zones already meet exactly on the note-volume axis
    (VelAxis.vrange), but partial overlaps remain — a key range one zone shares
    with another, a velocity range that straddles a neighbour's — and subtraction
    gives that sliver to the first zone instead of spawning a spurious extra layer
    (which would DOUBLE the level there). Only a zone that is *fully* covered by the
    layer below — SF2's real simultaneous layering, detune-stacks, duplicate zones —
    spills down to the next layer, where the same disjointify runs over the spilled
    set. `axes` is the preset's _preset_vel_axes. Returns ([ [(rect, zone, ms,
    axis), …] per layer ], dropped_zone_count, unreachable_zone_count) — an
    unreachable zone covers only velocities no note volume stands for."""
    remaining = []
    unreachable = 0
    for z in zones:
        ms = MonoSample(z)
        if ms.frames < 2:
            continue
        rects = _rects_of_zone(z, axes)
        if not rects:
            unreachable += 1
            continue
        ms = registry.setdefault(ms.key(), ms)
        remaining.append((z, ms, rects))

    layers = []
    while remaining and len(layers) < max_layers:
        kept_rects = []
        layer = []
        spill = []
        for z, ms, rects in remaining:
            pieces = list(rects)
            for k in kept_rects:
                pieces = [(p2, ax) for (p, ax) in pieces for p2 in _rect_subtract(p, k)]
                if not pieces:
                    break
            pieces = [(p, ax) for (p, ax) in pieces if p[0] <= p[1] and p[2] <= p[3]]
            if not pieces:
                spill.append((z, ms, rects))    # fully overlapped → next layer
                continue
            for p, ax in pieces:
                kept_rects.append(p)
                layer.append((p, z, ms, ax))
        if layer:
            layers.append(layer)
        remaining = spill
    return layers, len(remaining), unreachable


_STRUCK = [None, None]          # the last histogram asked about, and the answer


def _struck(trig: dict) -> tuple:
    """A trigger histogram by pitch: ({note value: (its volumes, ascending; a count for
    each)}, every volume in it). Kept for the next question, as each layer of each preset
    asks it of one histogram (sf2bank's has every key at all 256 volumes)."""
    if _STRUCK[0] is not trig:
        at = {}
        for (nv, vol), cnt in trig.items():
            at.setdefault(nv, []).append((vol, cnt))
        for nv, hits in at.items():
            hits.sort()
            at[nv] = ([v for v, _ in hits], [c for _, c in hits])
        _STRUCK[:] = [trig, (at, sorted({v for struck, _ in at.values() for v in struck}))]
    return _STRUCK[1]


def _build_layer_instrument(name: str, items: list, trig: dict, trim: bool = False):
    """One normal TaudInstrument from a layer's disjoint (rect, zone, ms) items.

    Trigger hits are always counted — the most-hit item's patch becomes the canonical
    one (the base record's sample + ADSR); of an item with a patch a key
    (_key_patches) the most-hit of them, or of several the nearest C4. With `trim`
    (--trim-unused-patches) the
    patches this song never triggers are dropped, and a layer nothing hits returns
    None (silent for the whole song → dropped). Trimming is OFF by default: the
    bank then carries the preset's full zone map, and the editor's Housekeeping
    ("Cleanup instrument patches") removes what the user doesn't want."""
    groups = [_key_patches(r, z, ms) for (r, z, ms) in items]
    all_patches = [p for g in groups for p in g]
    for nv, (struck, counts) in _struck(trig)[0].items():
        left = counts[:]        # a hit is the first patch's that holds it
        for p in all_patches:
            if p.rect[0] <= nv <= p.rect[1]:
                a, b = bisect.bisect_left(struck, p.rect[2]), bisect.bisect_right(struck, p.rect[3])
                p.hits += sum(left[a:b])
                left[a:b] = [0] * (b - a)
    kept = [p for p in all_patches if p.hits > 0] if trim else all_patches
    if not kept:
        return None
    ti = TaudInstrument()
    ti.name = name
    ti.patches = kept
    lead = max(groups, key=lambda g: sum(p.hits for p in g))
    ti.canonical = max(lead, key=lambda p: (p.hits, -abs((p.rect[0] + p.rect[1]) / 2 - TAUD_C4)))
    ti.usable = True
    ti.slot = 0
    ti.inst_key = None
    ti.is_meta_layer = False        # set True in allocate_slots for multi-layer presets
    return ti


# Cap on velocity bands a single zone is split into. Bounds patch growth so a
# velocity-rich song cannot blow a sustained instrument past the engine's
# ~192-patch/instrument cap (which would silently drop bands → wrong-sample fallback,
# the same failure mode as the meta velocity-patch bug). 12 bands of a whole zone are ~11
# velocities each, ~200 cents of brightness where a bank's velocity filter spans 2400 —
# finer than perceptible on a sustained note.
MAX_VEL_BANDS = 12

# A zone's level error across its own volume range (cB) beyond which it is banded,
# each band carrying its own correction; within it one constant correction serves.
GAIN_BAND_TOL_CB = 10.0


def _split_layer_velocity_bands(items: list, trig: dict) -> list:
    """Give each disjoint layer item ((pitch,vol)-rect, zone, ms, axis) what the
    SoundFont gives its zone across the velocities its volume range stands for, and return plain
    (rect, zone, ms) items.

    Two things vary with velocity inside one rect. The cutoff, when the zone carries
    velocity→filter modulators. And the level: the note volume already plays the key's
    AXIS curve, so the patch's initialAttenuation makes up the rest of the zone's OWN
    attenuation — static plus velocity, clamped as a sum — at each velocity. For a zone
    on its key's axis that rest is its static attenuation, constant, exactly what the
    patch always carried; a minority layer (a curve other than its key's) gets one that
    varies with velocity, and may be negative — a boost. Either kind of variation splits
    the item into per-velocity-band copies, each evaluated at its band's middle
    velocity (VelAxis.rep); a level that stays within GAIN_BAND_TOL_CB across the rect is
    applied as one constant instead.

    MUST run AFTER _partition_layers, not before. SF2 layering (e.g. the GeneralUser-GS
    closed hi-hat's bright 'Soft' sample over its filtered 'Hard' sample) is realised by
    the partition spilling a zone that is FULLY covered by a layer-mate into its own
    layer (so both sound). Fragmenting a zone into trigger-aligned bands BEFORE the
    partition makes a once-fully-covered mate only PARTIALLY covered, so disjointify
    subtracts (and loses) the overlap instead of spilling it — the bright 'Soft' layer
    vanished at the played velocities and the kit went muffled. Splitting per-layer here
    leaves the partition's coverage/spill decisions on whole zones intact.

    Bands TILE the item's OWN volume range (no gaps → no canonical fall-through), grouped at
    the distinct trigger volumes into at most [MAX_VEL_BANDS] contiguous buckets — over the whole
    rect when no trigger lands in it (a level correction must hold wherever it is played)."""
    volumes = _struck(trig)[1]
    out = []
    for (rect, z, ms, ax) in items:
        plo, phi, vlo, vhi = rect
        played = [vol for vol in volumes if vlo <= vol <= vhi]
        xs = played or list(range(vlo, vhi + 1))
        filtered = bool(played) and z.filter_varies
        atten = {x: z.atten_at(ax.rep[x]) - ax.att[ax.rep[x]] for x in xs}
        if not filtered and max(atten.values()) - min(atten.values()) <= GAIN_BAND_TOL_CB:
            a = atten[xs[len(xs) // 2]]
            if atten_cb_to_octet(a) != atten_cb_to_octet(z.atten_cb):
                z = copy.copy(z)                    # __slots__ shallow copy, own level
                z.atten_cb = a
            out.append((rect, z, ms))
            continue
        # Equal spans of VELOCITY, which the cutoff goes by and the quiet end is made of
        # (volumes 0..23 are velocities 1..36); no more of them than the volumes have steps
        # of four, as a narrow zone is not worth twelve patches.
        n = min(MAX_VEL_BANDS, len({x >> 2 for x in xs}))
        v0, span = ax.rep[xs[0]], ax.rep[xs[-1]] - ax.rep[xs[0]] + 1
        by_band = {}
        for x in xs:
            by_band.setdefault((ax.rep[x] - v0) * n // span, []).append(x)
        groups = [by_band[k] for k in sorted(by_band)]
        for gi, grp in enumerate(groups):
            b_lo = vlo if gi == 0 else grp[0]
            b_hi = vhi if gi == len(groups) - 1 else groups[gi + 1][0] - 1
            if b_lo > b_hi:
                continue
            vel = (ax.rep[grp[0]] + ax.rep[grp[-1]]) // 2
            zc = copy.copy(z)                       # __slots__ shallow copy, band-local
            if filtered:
                zc.filter_fc, zc.me2filt = z.filter_at(vel)
            zc.atten_cb = z.atten_at(vel) - ax.att[vel]
            out.append(((plo, phi, b_lo, b_hi), zc, ms))
    return out


def build_presets(sf: SF2, slot_keys: list, triggers: dict, perc_force,
                  registry: dict, max_layers: int, trim: bool = False,
                  keep_stereo: bool = False) -> dict:
    """For each preset (inst_key), partition its SF2 zones into disjoint layers
    and build one normal TaudInstrument per layer (`trim` keeps only the patches
    this song triggers — see _build_layer_instrument).
    Returns dict[inst_key → (name, [layer TaudInstrument])]. Downstream, a preset
    with >1 layer becomes a Metainstrument; a single-layer preset stays a plain
    instrument. `registry` dedupes MonoSamples across all presets/layers."""
    presets = {}
    for ik in slot_keys:
        res = resolve_preset(sf, ik, perc_force)
        if res is None:
            warn('presets', f"  warning: no SF2 preset for {ik!r} — its notes are dropped", preset_address(ik))
            presets[ik] = ('(missing preset)', [])
            continue
        name, zones = res
        axes = _preset_vel_axes(zones)          # from the raw zones — see its docstring
        zones = sf.stereo_zones(zones, keep_stereo)
        trig = triggers.get(ik, {})
        layer_items, dropped, unreachable = _partition_layers(zones, registry,
                                                              max_layers, axes)
        if dropped:
            warn('layers', f"  warning: '{name}': {dropped} zone(s) exceed the "
                 f"{max_layers}-layer cap and were dropped (raise --max-layers)", name)
        if unreachable:
            vprint(f"  '{name}': {unreachable} zone(s) span velocities too narrow for "
                   f"any note volume to select — dropped")
        # Per-velocity banding (filter and level) runs per-layer, AFTER the partition, so
        # SF2 layering (the spill of fully-covered layer-mates) is decided on whole zones
        # — see _split_layer_velocity_bands.
        layer_items = [_split_layer_velocity_bands(items, trig) for items in layer_items]
        layers = [ti for items in layer_items
                  if (ti := _build_layer_instrument(name, items, trig, trim)) is not None]
        if not layers and layer_items:
            # Nothing triggered (out-of-range): keep the single patch nearest the
            # mean trigger pitch so the preset still sounds (matches the old path).
            mean_nv = (sum(nv * c for (nv, _), c in trig.items())
                       / max(1, sum(trig.values()))) if trig else TAUD_C4
            flat = [p for items in layer_items for it in items for p in _key_patches(*it)]
            best = min(flat, key=lambda p: abs((p.rect[0] + p.rect[1]) / 2 - mean_nv))
            ti = TaudInstrument()
            ti.name = name; ti.patches = [best]; ti.canonical = best
            ti.usable = True; ti.slot = 0; ti.inst_key = ik; ti.is_meta_layer = False
            layers = [ti]
        for ti in layers:
            ti.inst_key = ik
        presets[ik] = (name, layers)
        if layers:
            vprint(f"  preset '{name}': {len(zones)} zone(s) → {len(layers)} layer(s)"
                   + (" → Metainstrument" if len(layers) > 1 else ""))
        else:
            warn('presets', f"  warning: '{name}': no usable zones — notes dropped", preset_address(ik))
    return presets


# Metainstrument mix-volume octet for an unmixed layer (159 = 0 dB / unity); the
# converter folds per-zone level/tune into each layer instrument's patches, so the
# meta layers stay neutral. (terranmon.txt "Perceptually Significant Octet …".)
META_UNITY_OCTET = 159
# Metainstrument record byte-0 flag: STRICT layering (see build_sample_inst_bin). The
# layered-meta sentinel lives in bytes 2-3 (0xFFFF), so byte 0 is free for this flag.
META_STRICT_FLAG = 0x01
# Metainstrument record byte-0 bit 1 (P): percussion (terranmon.txt:2419-2428). A meta
# carries its own P bit because its byte 14 is layer-table data, not a sample-flags byte.
META_PERCUSSION_FLAG = 0x02

# Instrument/Sample Flags byte (record offset 14, terranmon.txt:2127-2132). Bit 4 (P)
# marks the instrument as percussion: a retuner/transposer MUST NOT touch its notes.
# OR'd into the loop-mode byte (bits 0-2) of every drum-kit instrument record.
PERCUSSION_FLAG = 0x10


def _layer_bbox(ti: 'TaudInstrument'):
    """Bounding (pitch_lo, pitch_hi, vol_lo, vol_hi) over a layer instrument's kept
    patch rects — the Metainstrument layer's gating rectangle."""
    rs = [p.rect for p in ti.patches]
    return (min(r[0] for r in rs), max(r[1] for r in rs),
            min(r[2] for r in rs), max(r[3] for r in rs))


# ── Sample pool + instrument bin ──────────────────────────────────────────────

# A sustain this close to the peak is a sound that HOLDS: organs, strings, winds,
# leads. Whatever its key does meanwhile, it is near its sustain level when it is
# let go, so its release can be nodes of the envelope (_release_leg).
HOLD_DB = 12.0

# The engine passes an envelope node a tick at most, and a node is heard a tick after it
# is read (TAUD_ENGINE_SPEC.md §7.2). A release leg is drawn for these, not for the
# song's own tick, so that a program is the same at every tempo: no step shorter than a
# tick at 125 BPM, each heard LEG_LAG_SEC (samplefit.py) later.
LEG_STEP_SEC = 0.02
DECAY_STEP_DB = 4.0


def _holds(z: SFZone) -> bool:
    return z.env_sustain_cb <= HOLD_DB * 10.0


def _release_leg(level: float, rel: float) -> list:
    """The SF2 release from the sustain level (0..1) as envelope nodes: [(value,
    seconds to the next)…], the sustain node first and a 0 last. "A constant dB
    change for each time unit", 100 dB in `rel` seconds (SF2.04 §8.1.2 #38), drawn
    as straight lines of 3 dB and up, each node standing where the release is
    LEG_LAG_SEC later."""
    fall = 100.0 / max(rel, 0.001)                       # dB a second
    end = 20.0 * math.log10(level * ENV_FULL / 0.5)      # where it rounds to nothing
    out, t, v = [], 0.0, level
    for step in (3, 3, 4, 4, 6, 6, 8, 8, 10, 10, 12, 12):
        i = nearest_minifloat(max(LEG_STEP_SEC, step / fall))
        out.append((max(1, round(v * ENV_FULL)), MINUFLOAT_LUT[i]))
        t += MINUFLOAT_LUT[i]
        if fall * (t + LEG_LAG_SEC) >= end:
            break
        v = level * 10.0 ** (-fall * (t + LEG_LAG_SEC) / 20.0)
    out.append((0, 0.0))
    return out


def _adsr_to_env(z: SFZone, tick_sec: float = None, leg: bool = True):
    """SF2 volume-envelope ADSR → (env_points, sustain_idx, release_sec).

    env_points is up to 25 (value 0..63, minifloat_idx) pairs; each node's
    minifloat encodes the time to the NEXT node (engine interpolates values
    linearly across that span). The envelope carries the delay/attack/hold/decay
    legs and the sustain node, on which the engine wraps while the key is held
    (SUSTAIN word). What follows is the release, for a sound that holds (_holds;
    `leg` False leaves it out): the instrument's New Note Action is Release, so a
    key-off puts the playhead on the sustain node and the release plays from there.
    That node's level is where it starts, so a sound that is still falling when it
    is let go cannot have one: its envelope ENDS at the sustain node, and on key-off
    the Volume Fadeout is the SF2 *release segment* (see _zone_fadeout), from
    whatever level the note has reached. SF2's decay is LINEAR in dB
    (exponential in amplitude); per the SF2 spec decayVolEnv is the full-100dB
    time, truncated by the sustain level. The decay leg is sampled at equal-time
    (= equal-dB) points, at most DECAY_STEP_DB apart, and emitted as straight lines
    of amplitude between them. release_sec (= SF2 releaseVolEnv) is returned
    only to feed the fadeout calc.

    The engine walks a volume envelope once per TICK, first on the tick after
    the trigger, and spreads each step over the tick that follows (TAUD_ENGINE_
    SPEC.md §7.2), so a 0-node can never rise in less than a tick and costs a
    silent tick before it: FluidR3's Yamaha Grand Piano (an 8 ms attack after a
    1 ms delay) sounded nothing for 21 ms at 120 BPM and reached full level at
    42 ms. The SF2 attack rises over the attack time itself, linearly in amplitude
    (SF2.04 §8.1.2 #34: "the result is linear in amplitude") — full at 9 ms. So,
    given `tick_sec` (the song's tick, 2.5 / BPM), a delay + attack that ends
    within the first tick starts at the peak: an instant onset is the nearer of
    the two shapes the engine can draw, and its own note-start ramp keeps it
    from clicking. Without `tick_sec`, the legs are kept.
    """
    EPS = 0.004                       # below the minifloat resolution (1/256 s)
    sus_cb = min(z.env_sustain_cb, 1000.0)     # clamp to 100 dB full-scale
    slevel = 10.0 ** (-z.env_sustain_cb / 200.0)
    s63 = max(0, min(ENV_FULL, round(ENV_FULL * slevel)))      # the sustain node, 0..255
    pts = []                          # (value, delta_sec_to_next)
    delay = z.env_delay if z.env_delay >= EPS else 0.0
    attack = z.env_attack if z.env_attack >= EPS else 0.0
    if tick_sec is not None and delay + attack < tick_sec:
        delay = attack = 0.0
    if delay:
        pts.append((0, delay))
    if attack:
        pts.append((0, attack))
    hold = z.env_hold if z.env_hold >= EPS else 0.0
    # Decay leg: peak → sustain, exponential in amplitude, as straight lines of at most
    # DECAY_STEP_DB (over 25 dB one stands 7 dB too high in its middle) and no shorter
    # than the engine can pass. What 8 bits cannot tell from silence is not drawn: a
    # sustain down there is reached a step after the last level that is.
    # The hold is a node of its own: one that also began the decay would slope through it.
    if s63 < ENV_FULL:
        depth = sus_cb / 10.0 if s63 else 48.0           # dB
        fall = depth * z.env_decay / 100.0               # seconds
        if fall >= EPS:
            n = max(1, min(math.ceil(depth / DECAY_STEP_DB), int(fall / LEG_STEP_SEC)))
            seg = fall / n
            if hold:
                pts.append((ENV_FULL, hold))
            for i in range(n):
                v = round(ENV_FULL * 10.0 ** (-(depth * i / n) / 20.0))
                pts.append((max(s63, min(ENV_FULL, v)), seg))
            if not s63:
                pts.append((1, seg))
        else:
            pts.append((ENV_FULL, hold))
    sustain_idx = len(pts)            # the node appended next is the sustain node
    rel = z.env_release
    # The sustain node: with the release after it, or as the terminal node. A zero
    # sustain leaves a terminal 0 node, so the engine retires the voice naturally at
    # the end of decay.
    if leg and _holds(z):
        pts += _release_leg(slevel, rel)
    else:
        pts.append((s63, 0.0))
    env = [(v, nearest_minifloat(d)) for v, d in pts[:25]]
    while len(env) < 25:
        env.append((env[-1][0], 0))
    return env, min(sustain_idx, 24), rel


# A volume envelope's full scale: 8-bit, the record's byte 14 bit 6 (format 3).
ENV_FULL = 255

# Envelope LOOP-word bits (terranmon.txt base byte 15/17/19).
ENV_PRESENT_BIT = 0x2000          # P — envelope present in source (LOOP-word bit 13)
ENV_SUS_ENABLE  = 0x0020          # b — enable the SUSTAIN wrap (SUSTAIN-word bit 5)
ENV_USE_PAN     = 0x0080          # p — pan LOOP-word bit 7: byte 177 is the default pan
ENV_PF_FILTER   = 0x0080          # m — pitch/filter LOOP-word bit 7 (1 = filter)


def _atten_gain(atten_cb: float) -> float:
    """SF2 initialAttenuation (cB) → linear amplitude multiplier (≤ 1.0)."""
    return 10.0 ** (-max(0.0, atten_cb) / 200.0)


def _vol_env_block(z: SFZone, tick_sec: float = None, leg: bool = True):
    """Taud volume-envelope block dict from a zone's SF2 ADSR — the PURE ADSR shape
    at full 8-bit resolution (0..255, byte 14 bit 6). initialAttenuation is NO LONGER folded into the node
    peak (it would crush a heavily-attenuated env to peak ~3 and zero its tail, e.g.
    SGM 'Fantasia'); it is now carried as a separate per-voice gain — base record
    bytes 251-252 / Ixmp 'x' block initialAttenuation — applied in the mixer. Returns
    (block_dict, sustain_idx, release_sec)."""
    env, sidx, rel = _adsr_to_env(z, tick_sec, leg)
    nodes = [(max(0, min(ENV_FULL, v)), mf) for (v, mf) in env]
    # An envelope that ends at its sustain node stands there by itself; a SUSTAIN
    # wrap on it would make a key-off jump there (NNA Release), past a decay it is
    # still in the middle of.
    sustain = (ENV_SUS_ENABLE | ((sidx & 0x1F) << 8) | (sidx & 0x1F)) if leg and _holds(z) else 0
    return {'loop': ENV_PRESENT_BIT, 'sustain': sustain, 'nodes': nodes}, sidx, rel


# SF2 initialFilterFc default ≈ 13500 cents (~20 kHz) means "no filter / fully open".
SF2_FILTER_OPEN_CENTS = 13500
# Taud SF-mode "filter off" sentinel for the 16-bit cutoff/resonance fields.
SF_FILTER_OFF = 0xFFFF


def _zone_filter_sf(z: SFZone):
    """Resolve a zone's filter into Taud SF-mode parameters.

    Taud SF mode (base byte 173 bit 4 / patch 'x' flag) stores the cutoff as
    SoundFont **absolute cents** and resonance as **centibels above DC gain** —
    the engine computes freq = 8.176·2^(cents/1200) and dmpfac = 10^(−Qcb/200),
    so there is no ImpulseTracker ~5 kHz cutoff ceiling. When the zone has a
    modulation envelope driving the cutoff, the stored cutoff is the PEAK the
    envelope reaches and the filter-env nodes scale it back down (see
    [_filter_env_block_sf]); the engine's `currentCutoff = baseCut · envValue`
    then reproduces the SF2 sweep exactly (linear-in-cents = the right log-Hz
    sweep).

    Returns (sf_mode, cutoff16, resonance16, filter_env_block_or_None).
    sf_mode False → no filter (IT-mode 'off')."""
    base_fc = z.filter_fc
    amt     = z.me2filt
    has_static = base_fc < SF2_FILTER_OPEN_CENTS
    has_env    = bool(amt)
    if not has_static and not has_env:
        return False, SF_FILTER_OFF, SF_FILTER_OFF, None
    peak = max(1, min(0xFFFE, round(base_fc + max(0, amt))))   # engine baseCut
    qcb  = max(0, min(0xFFFE, round(z.filter_q)))              # cB above DC gain
    env  = _filter_env_block_sf(z, base_fc, amt, peak) if has_env else None
    return True, peak, qcb, env


def _filter_env_block_sf(z: SFZone, base_fc: float, amt: float, peak: int) -> dict:
    """Filter envelope in SF-cents domain. Each node value = cutoff_cents(u)/peak·255
    following the SF2 modulation-envelope DAHDSR (u walks 0→1→sustain), where
    cutoff_cents(u) = base_fc + amt·u. 0xFF (255) = fully open at `peak`; the
    release returns to the base cutoff. The engine multiplies `peak` (= baseCut)
    by node/255 each tick, so the node ratios reproduce the SF2 cutoff sweep."""
    EPS   = 0.004
    sus_u = 1.0 - z.m_sustain_pc / 1000.0          # mod-env sustain level (0..1)

    def nodeval(u: float) -> int:
        cents = base_fc + amt * u
        return max(0, min(255, round(255.0 * cents / peak)))

    pts = []                                        # (value_byte, secs_to_next)
    if z.m_delay >= EPS:
        pts.append((nodeval(0.0), z.m_delay))
    pts.append((nodeval(0.0), z.m_attack if z.m_attack >= EPS else 0.0))
    hold = z.m_hold if z.m_hold >= EPS else 0.0
    if sus_u < 1.0 and z.m_decay >= EPS:
        pts.append((nodeval(1.0), hold + z.m_decay))
        sustain_idx = len(pts)
        pts.append((nodeval(sus_u), z.m_release if z.m_release >= EPS else 0.0))
    else:
        pts.append((nodeval(1.0), hold))
        sustain_idx = len(pts) - 1
    pts.append((nodeval(0.0), 0.0))                 # release returns to base cutoff
    nodes = [(v, nearest_minifloat(d)) for v, d in pts[:25]]
    while len(nodes) < 25:
        nodes.append((nodes[-1][0], 0))
    sustain_idx = min(sustain_idx, 24)
    loop    = ENV_PRESENT_BIT | ENV_PF_FILTER       # m-bit set = filter role
    sustain = ENV_SUS_ENABLE | ((sustain_idx & 0x1F) << 8) | (sustain_idx & 0x1F)
    return {'loop': loop, 'sustain': sustain, 'nodes': nodes}


# The engine's Volume Fadeout is LINEAR IN AMPLITUDE (it drops 1→0 by fadeStep/1024
# a tick), whereas the SF2 release falls LINEARLY IN dB — "a constant dB change for each
# time unit", 100 dB over releaseVolEnv from full scale (SF2.04 §8.1.2 #38) — so no fade
# is the release's shape: one that ends where the release does is far too loud on the
# way, one that starts down as fast is over while the release still sounds. The fade
# taken lasts as long as the release takes to fall 20 dB, a fifth of releaseVolEnv.
# Judged against FluidSynth (GeneralUser GS): over 36 MIDI files and 24 instruments
# alone, 0.13 of it (the release's own energy) cuts a harp's or a vibraphone's tail
# short, and 0.25 (until 2026-12-27) leaves every release too loud. A sound that holds
# has the release itself instead, in its envelope (_release_leg).
_RELEASE_FADE_SCALE = 0.2


def _zone_fadeout(z: SFZone, bpm0: int, fadeout_override, ms: 'MonoSample' = None) -> int:
    """Volume Fadeout step encoding the zone's SF2 release segment (gen 38,
    releaseVolEnv), or 0 where the envelope has the release (_holds): on key-off the
    voice fades to silence over the release time.

    The SF2 release "linearly ramps toward zero from the current level, causing a
    constant dB change for each time unit", and releaseVolEnv is the time "for a 100%
    change" — from full scale to 100 dB down (SF2.04 §8.1.2 #38, §9.1.7). The rate is
    fixed, so a note released at envelope value v (on that dB scale) reaches silence in
    v·releaseVolEnv. v is HIGH whenever the
    note is still audible at key-off — which is the norm for the long-decay instruments
    (bells, organs, harpsichord, sitar, mute guitar) that Timbres of Heaven & friends
    encode with a silent sustain (sustainVolEnv≈1000 cB) and a multi-second decay: the
    decay IS the sound, and the key is lifted long before it reaches the silent sustain.
    So the fadeout must reflect the FULL releaseVolEnv, NOT a sustain-scaled fraction:
    scaled by (1000−sus_cb)/1000 it collapsed to ~0 for them, an instant cut on key-off.

    `ms`, where given, is the sample it plays: one with a synthesized loop plays under
    an envelope of its own (_effective_vol_env), which has no release, so its fade
    stands for the one that envelope replaced (samplefit.release_fade_seconds).

    fadeStep makes the fadeout complete in fade_sec at bpm0: the engine subtracts
    fadeStep/1024 of unit volume per song tick, and the tick rate is bpm0·2/5 Hz, giving
    fadeStep = 2560/(fade_sec·bpm0)."""
    if fadeout_override is not None:
        return min(0xFFF, max(0, fadeout_override))
    fade_sec = max(0.02, _RELEASE_FADE_SCALE * z.env_release)
    if _holds(z):
        if ms is None or ms.synth_decay is None:
            return 0
        own = _vol_env_block(z, 2.5 / bpm0)[0]
        fade_sec = max(0.02, _release_fade_seconds(own['nodes'], own['sustain']) or fade_sec)
    return max(1, min(0xFFF, round(2560.0 / (fade_sec * bpm0))))


def _pitch_env_block(z: SFZone) -> dict:
    """Pitch ('P') envelope block from the SF2 modulation envelope (DAHDSR),
    scaled by modEnvToPitch. A node of 0x80 changes nothing and a step is an
    eighth of a semitone, 12.5 cents (engine spec §7.4). The mod-env is
    unipolar 0→1; release returns to unity (0x80). (Filter envelopes are built
    separately in cents domain by [_filter_env_block_sf].)"""
    EPS = 0.004
    amount_cents = z.me2pitch
    sus_lvl = 1.0 - z.m_sustain_pc / 1000.0          # mod-env sustain level (0..1)

    def mapval(u: float) -> int:
        return max(0, min(255, 128 + round(amount_cents * u / 12.5)))

    pts = []                                          # (value_byte, secs_to_next)
    if z.m_delay >= EPS:
        pts.append((mapval(0.0), z.m_delay))
    pts.append((mapval(0.0), z.m_attack if z.m_attack >= EPS else 0.0))
    hold = z.m_hold if z.m_hold >= EPS else 0.0
    if sus_lvl < 1.0 and z.m_decay >= EPS:
        pts.append((mapval(1.0), hold + z.m_decay))
        sustain_idx = len(pts)
        pts.append((mapval(sus_lvl), z.m_release if z.m_release >= EPS else 0.0))
    else:
        pts.append((mapval(1.0), hold))
        sustain_idx = len(pts) - 1
    pts.append((mapval(0.0), 0.0))                    # release returns to unity (0x80)
    nodes = [(v, nearest_minifloat(d)) for v, d in pts[:25]]
    while len(nodes) < 25:
        nodes.append((nodes[-1][0], 0))
    sustain_idx = min(sustain_idx, 24)
    loop = ENV_PRESENT_BIT                            # m-bit clear = pitch role
    sustain = ENV_SUS_ENABLE | ((sustain_idx & 0x1F) << 8) | (sustain_idx & 0x1F)
    return {'loop': loop, 'sustain': sustain, 'nodes': nodes}


def _zone_pf_envs(z: SFZone):
    """Return (filter_env_block_or_None, pitch_env_block_or_None) for a zone's
    modulation envelope. SF2's single mod-env can drive both targets at once;
    the filter leg is built in SF-cents domain (see [_zone_filter_sf])."""
    _, _, _, filt = _zone_filter_sf(z)
    pit = _pitch_env_block(z) if z.me2pitch else None
    return filt, pit


# ── SF2 long-sample resampling + synthesized sustain loop ─────────────────────
#
# Per-sample handling when a rendered MonoSample exceeds the 65535-frame u16 cap
# (terranmon.txt sample_length is u16). Two strategies, by the rate that fitting
# the WHOLE sample into 65535 frames would leave:
#   (1)/(2) rate >= SF2_RESAMPLE_FLOOR_HZ  → downsample the whole sample to 65535
#           frames (quality stays acceptable, full sample preserved).
#   (3)     rate <  SF2_RESAMPLE_FLOOR_HZ  → resample to the 32 kHz floor instead
#           (keeps full bandwidth), keep the first 65535 frames, and — when the
#           sample has NO loop of its own — synthesize a near-seamless forward
#           loop near the end so held notes keep sounding, plus a peak->0 decay
#           vol-envelope (see _synth_decay_vol_env) that retires the voice
#           ~SF2_SYNTH_DECAY_SEC after the note fires.
# The rules, their constants and the synthesized loop and decay live in
# samplefit.py, shared with the archive import (core/format/samplefit.js).
from samplefit import (  # noqa: E402
    SF2_RESAMPLE_FLOOR_HZ, LOOP_KEEP_MIN, SF2_SYNTH_DECAY_SEC, SF2_LOOP_HINT,
    SF2_LOOP_MIN_PERIOD, SF2_LOOP_MATCH_WIN, SF2_LOOP_MATCH_STEP, SF2_LOOP_COARSE_STEP,
    synth_sustain_loop as _synth_sustain_loop, synth_decay_vol_env as _synth_decay_vol_env,
    release_fade_seconds as _release_fade_seconds, LEG_LAG_SEC,
    fit_samples,
)


def _effective_vol_env(z: SFZone, ms: 'MonoSample', bpm0: int = None, leg: bool = True) -> dict:
    """Volume-envelope block for a (zone, sample): a synthesized-loop sample fades
    from note-on via a peak->0 decay (no sustain), overriding the SF2 ADSR;
    otherwise the zone's SF2 ADSR shape (_vol_env_block) at the song's tick, its
    release in it unless `leg` is False (--fadeout: the fade given is the release)."""
    if ms is not None and ms.synth_decay is not None:
        return _synth_decay_vol_env(ms.synth_decay)
    blk, _, _ = _vol_env_block(z, 2.5 / bpm0 if bpm0 else None, leg)
    return blk


def build_sample_inst_bin(sf: SF2, pool: list, layer_insts: list, meta_records: list,
                          fadeout_override, bpm0: int, force_synth_loop: bool = False,
                          fit: bool = True, bits: int = 8):
    """Render & pool every used MonoSample (with the 65535-byte per-sample
    and 256 MB global caps), write the 256-byte normal-instrument records for every
    layer instrument, then the Metainstrument records. Returns the raw
    image: the smallest pool of 8…256 MB that holds the samples, then the
    INSTBIN_SIZE records.

    `fit` False (a Taud Sound Archive's build, TAUD_SOUND_ARCHIVE.md §10): the
    samples are pooled as the SoundFont has them — every frame, at their own
    rate, 8-bit or with `bits` 16 their own 16 bits — in a pool of any size,
    counted in frames, and the records' 16-bit fields hold their geometry
    clamped (the archive's IGeo section holds it whole). Returns (pool, the
    INSTBIN_SIZE record image): the pool an array('B') or array('h').

    `force_synth_loop`: when a looped sample's loop sits past the 65535-frame cap
    even at 32 kHz (case 3c), replace its real loop with a synthesized one at the
    32 kHz floor instead of muffling the whole sample down to fit (the default).
    Trades the genuine sustain loop for full bandwidth + a 10 s decay — useful for
    banks of multi-second far-loop instruments (e.g. Timbres of Heaven)."""
    for ms in pool:
        ms.whole = not fit
        ms.render(sf, keep16=not fit and bits == 16, lazy=not fit)

    # Every loop a zone plays out of each pooled sample, in native frames. A
    # resample picks the ratio that keeps the SHORTEST of them a whole number of
    # frames — the one rounding hurts most — and the rest land within half a
    # frame (taud_common.loop_resample_ratio / scale_loop).
    zone_loops = {}
    for ti in layer_insts:
        for p in ti.patches:
            if p.loop_mode and p.loop_end - p.loop_start >= 2:
                zone_loops.setdefault(id(p.ms), set()).add((p.loop_start, p.loop_end))

    if fit:
        # The per-sample 65535-frame cap and the 256 MB pool (samplefit.py).
        fitted = fit_samples(pool, lambda ms: zone_loops.get(id(ms), ()), SAMPLE_POOL_MAX,
                             force_synth_loop, vprint)
        if fitted < 1.0:
            warn('poolShrunk', f"  warning: every sample at {fitted:.1%} of its rate, to fit the pool",
                 percent=round(100 * fitted))
        sample_bin = _fitted_pool(pool)
    else:
        sample_bin, spans = _whole_pool(sf, pool, bits, lazy=True)
    inst_bin = _instrument_records(sf, layer_insts, meta_records, fadeout_override, bpm0)
    if not fit:
        return sample_bin, inst_bin, spans
    return bytes(sample_bin) + bytes(inst_bin)


def _whole_pool(sf: SF2, pool: list, bits: int, lazy: bool = False):
    """The SoundFont's samples that `pool` plays, each whole and once, laid end
    to end in a pool of any size whose addresses count frames (the archive's
    virtual pool, TAUD_SOUND_ARCHIVE.md §7.2): a pooled sample is a WINDOW of
    one, its offsets set to where the window lies. A stereo pair is one
    two-channel sample (channel by channel); a window outside its sample
    header, and a pair mixed to mono, is laid out as itself.
    `lazy` (the pool's samples rendered lazily): a LazyPool, each part read
    when the writer takes it — the same frames, one sample at a time.
    -> (pool, [(address, frames, channels, rate, name)])"""
    out = LazyPool(bits) if lazy else array.array('h' if bits == 16 else 'B')
    spans, at = [], {}
    silence = 0 if bits == 16 else 0x80

    def conv(a):
        return a if bits == 16 else array.array('B', (((x >> 8) + 128) & 0xFF for x in a))

    def put(chans, rate, name):
        off = out.size if lazy else len(out)
        for c in chans:
            out.extend(c)
        spans.append((off, len(chans[0]), len(chans), rate, name))
        return off

    def whole(h, frames, have=None):
        """Sample `h` read whole, padded with silence to `frames`.
        `have`: its frames as the pool sample already holds them (8- or
        16-bit, as `bits`), where its window IS the whole header — used as
        they are, not read again (a reader whose frames are decoded from
        their files, sfz2tsar's, would decode each a second time)."""
        if lazy:
            return Lazy(frames, lambda: read_whole(h, frames))
        if have is not None and len(have) == h.frames == frames:
            return array.array('h' if bits == 16 else 'B', have)
        return read_whole(h, frames)

    def read_whole(h, frames):
        a = conv(h.read(0, max(0, h.frames)))
        a.extend([silence] * (frames - len(a)))
        return a

    def window(ms, right):
        """`ms`'s own frames (its right channel's if `right`), as the pool keeps them."""
        if not lazy:
            if bits == 16:
                return ms.pcm_r if right else ms.pcm
            return array.array('B', ms.data_r if right else ms.data)
        n = len(ms.data)

        def read():
            data, data_r, pcm, pcm_r = ms.frames_of(bits == 16)
            if bits == 16:
                return pcm_r if right else pcm
            return array.array('B', data_r if right else data)
        return Lazy(n, read)

    def held(ms, right, offset, n, frames):
        """`ms`'s frames (its right channel's if `right`) when its window,
        at `offset`, is all `frames` of its header; else None."""
        if lazy or offset != 0 or n != frames:
            return None
        if bits == 16:
            return ms.pcm_r if right else ms.pcm
        return ms.data_r if right else ms.data

    for ms in pool:
        n = len(ms.data)
        if ms.pair and ms.stereo and ms.data_r:
            hl, hr = ms.pair[0], ms.pair[1]
            frames = max(hl.frames, hr.frames)
            ol, orr = ms.a_start, ms.pair[2]
            if 0 <= ol and ol + n <= frames and 0 <= orr and orr + n <= frames:
                key = ('s', hl.uid, hr.uid)
                if key not in at:
                    at[key] = put([whole(ms.pair[0], frames, held(ms, False, ol, n, frames)),
                                   whole(ms.pair[1], frames, held(ms, True, orr, n, frames))],
                                  hl.rate, hl.name)
                ms.offset, ms.offset_r = at[key] + ol, at[key] + frames + orr
                continue
        elif not ms.pair:
            h = ms.smp
            frames = h.frames
            o = ms.a_start
            if 0 <= o and o + n <= frames:
                key = ('m', h.uid)
                if key not in at:
                    at[key] = put([whole(h, frames, held(ms, False, o, n, frames))],
                                  h.rate, h.name)
                ms.offset = at[key] + o
                continue
        chans = [window(ms, False)]
        if ms.data_r:
            chans.append(window(ms, True))
        ms.offset = put(chans, ms.rate, ms.name)
        if ms.data_r:
            ms.offset_r = ms.offset + n
    return out, spans


def _fitted_pool(pool: list) -> bytearray:
    """The pool of the fitted samples, laid end to end — the smallest of
    8…256 MB that holds them (item 427). Sets each sample's offsets; a sample
    that does not fit is cut (or loses its second channel)."""
    sample_bin = bytearray()
    pos = 0
    for ms in pool:
        # A stereo sample needs room for BOTH spans; if only one fits it falls
        # back to mono rather than pointing channel 2 at someone else's bytes.
        need = len(ms.data) * (2 if ms.data_r else 1)
        if ms.data_r and pos + need > SAMPLE_POOL_MAX:
            warn('poolFull', f"  warning: pool full, '{ms.name}' falls back to mono", ms.name)
            ms.data_r = None
            ms.stereo = False
        n = min(len(ms.data), SAMPLE_POOL_MAX - pos)
        if n < len(ms.data):
            warn('poolFull', f"  warning: pool full, truncating '{ms.name}'", ms.name)
            ms.data = ms.data[:n]
            if ms.data_r:
                ms.data_r = ms.data_r[:n]
            if ms.synth_loop is not None:        # keep the synthesized loop inside the data
                le = min(n - 1, ms.synth_loop[1])
                ms.synth_loop = (max(0, min(le - 2, ms.synth_loop[0])), le)
        sample_bin[pos:pos+n] = ms.data
        ms.offset = pos
        pos += n
        if ms.data_r:
            sample_bin[pos:pos+n] = ms.data_r[:n]
            ms.offset_r = pos
            pos += n
    vprint(f"  sample pool: {len(pool)} sample(s), {pos} bytes")
    sample_bin += bytes(pool_size_for(pos) - len(sample_bin))
    return sample_bin


def _instrument_records(sf: SF2, layer_insts: list, meta_records: list,
                        fadeout_override, bpm0: int) -> bytearray:
    """The INSTBIN_SIZE image of every layer instrument's record and every
    Metainstrument record, over the pooled samples' offsets."""
    inst_bin = bytearray(INSTBIN_SIZE)
    # Slots of the drum-kit layer instruments, so a Metainstrument built from them can be
    # flagged percussion on its own byte-0 P bit (its byte 14 is layer-table data).
    drum_layer_slots = {ti.slot for ti in layer_insts
                        if ti.usable and ti.inst_key is not None and ti.inst_key[0] == 'd'}
    for ti in layer_insts:
        if not ti.usable:
            continue
        c  = ti.canonical
        ms = c.ms
        r  = ms.ratio
        base = ti.slot * 256
        struct.pack_into('<I', inst_bin, base + 0, ms.offset)
        struct.pack_into('<H', inst_bin, base + 4, min(len(ms.data), 0xFFFF))
        rate, octaves = ms.rate_field(r)
        struct.pack_into('<H', inst_bin, base + 6, rate)
        struct.pack_into('<H', inst_bin, base + 8, 0)            # play start
        # Synthesized-loop samples carry their loop in the final output-frame domain
        # (already scaled by every resample) and force a plain forward loop (mode 1);
        # otherwise the canonical zone's SF2 loop, scaled by this sample's ratio.
        if ms.synth_loop is not None:
            ls_w, le_w, lm_w = ms.synth_loop[0], ms.synth_loop[1], 1
        else:
            ls_w, le_w = scale_loop(c.loop_start, c.loop_end, r, len(ms.data))
            lm_w = c.loop_mode
        struct.pack_into('<H', inst_bin, base + 10, min(0xFFFF, ls_w))
        struct.pack_into('<H', inst_bin, base + 12, min(0xFFFF, le_w))
        # Drum-kit presets carry inst_key ('d', prog); flag them as percussion so an
        # editor's retuner/transposer leaves their notes alone (terranmon.txt:2127-2132).
        if ti.inst_key is not None and ti.inst_key[0] == 'd':
            lm_w |= PERCUSSION_FLAG
        inst_bin[base + 14] = lm_w | INST_VOLENV8   # 8-bit volume envelopes (§7.2)

        def wenv(loop_off, sus_off, nodes_off, blk):
            struct.pack_into('<H', inst_bin, base + loop_off, blk['loop'] & 0xFFFF)
            struct.pack_into('<H', inst_bin, base + sus_off,  blk['sustain'] & 0xFFFF)
            nodes = list(blk['nodes'])
            for k in range(25):
                v, mf = nodes[k] if k < len(nodes) else (nodes[-1][0] if nodes else 0, 0)
                inst_bin[base + nodes_off + k*2]     = v & 0xFF
                inst_bin[base + nodes_off + k*2 + 1] = mf & 0xFF

        # Volume envelope from the canonical zone's SF2 ADSR: delay/attack/hold/decay, and
        # for a sound that holds a single-node sustain, held while the key is on, with the
        # release after it; any other ends at its sustain level, and the Volume Fadeout
        # is its release (see _adsr_to_env, _zone_fadeout). initialAttenuation is carried
        # separately (byte 251 / 'x' octet), not folded into the node peak. Non-canonical
        # zones with a different ADSR carry their own per-patch vol_env (see
        # Patch.to_ixmp_dict); the base record is the canonical / fall-through. A
        # synthesized-loop sample instead uses a peak->0 decay envelope (no sustain) so
        # its otherwise-infinite loop fades to silence ~SF2_SYNTH_DECAY_SEC after firing.
        wenv(15, 189, 21, _effective_vol_env(c.zone, ms, bpm0, fadeout_override is None))
        # Pan envelope: none (default unity nodes; P bit clear in LOOP word), and byte 177
        # in use: without the `p` bit the canonical zone sounds wherever the note before
        # it on the lane did (TAUD_ENGINE_SPEC.md §5.3.1).
        struct.pack_into('<H', inst_bin, base + 17, ENV_USE_PAN)
        for k in range(25):
            inst_bin[base + 71 + k*2] = 0x80
        # Pitch/filter envelopes — SEPARATE, fixed slots (issue 2): slot #1 (bytes
        # 19/121) is the FILTER envelope (m-bit set), defaulting flat to 0xFF
        # (fully OPEN — the engine's filter-env neutral, since currentCutoff =
        # baseCut·envValue and 1.0 = open); slot #2 (bytes 197/201) is the PITCH
        # envelope (m-bit clear), defaulting flat to 0x80 (unity, no transpose). A
        # flat slot keeps its LOOP word at 0 (P-bit clear) so the engine ignores it.
        sf_mode, cut16, res16, filt_env = _zone_filter_sf(c.zone)
        pit_env = _pitch_env_block(c.zone) if c.zone.me2pitch else None
        for k in range(25):
            inst_bin[base + 121 + k*2] = 0xFF                    # filter-env (slot 1) flat = open
            inst_bin[base + 201 + k*2] = 0x80                    # pitch-env (slot 2) flat = unity
        if filt_env is not None:
            wenv(19, 193, 121, filt_env)
        if pit_env is not None:
            wenv(197, 199, 201, pit_env)

        # Volume Fadeout = the SF2 release segment, 0 where the envelope has it. Derived
        # from the canonical zone's full releaseVolEnv; see _zone_fadeout for the timecent→step
        # derivation and why it is NOT sustain-scaled. A synthesized-loop sample keeps
        # its key-off fadeout too: the peak->0 decay vol-env (no sustain wrap) only fades
        # the HELD note to silence over ~SF2_SYNTH_DECAY_SEC from note-on; on key-off the
        # voice must still release over the SF2 release time (SF2.04 §9.1.7), else the
        # released note rings for the whole decay span instead of stopping.
        fo = _zone_fadeout(c.zone, bpm0, fadeout_override, ms)
        inst_bin[base + 171] = 0xFF                              # IGV (unit)
        inst_bin[base + 172] = fo & 0xFF
        # byte 173: bits 0-3 = fadeout high nibble, bit 4 = SF filter mode (cutoff/resonance
        # are 16-bit SoundFont cents/centibels in bytes 182<<8|252 / 183<<8|253).
        inst_bin[base + 173] = ((fo >> 8) & 0x0F) | (0x10 if sf_mode else 0)
        inst_bin[base + 177] = (0x80 if c.pan8 == IXMP_PAN_NO_OVERRIDE
                                else c.pan8)                     # default pan
        struct.pack_into('<H', inst_bin, base + 178, TAUD_C4)    # PPC
        inst_bin[base + 182] = (cut16 >> 8) & 0xFF               # cutoff high (SF cents / IT byte)
        inst_bin[base + 252] = cut16 & 0xFF                      # cutoff low  (SF mode)
        inst_bin[base + 183] = (res16 >> 8) & 0xFF               # resonance high
        inst_bin[base + 253] = res16 & 0xFF                      # resonance low (SF mode)
        struct.pack_into('<H', inst_bin, base + 184, max(-0x8000, min(0x7FFF, c.detune + octaves)) & 0xFFFF)
        # NNA = Release (4: bit 5 is the field's high bit) for every instrument, drum
        # kits included: a key-off, or a fresh note displacing this voice, which the
        # engine ghosts, lets the note go as a MIDI key does. The envelope jumps to its
        # sustain node and plays the release after it, or goes on under the fadeout
        # where it has no sustain to jump to (_vol_env_block); a loop held only by the
        # key opens, and a one-shot plays through.
        inst_bin[base + 186] = 0x20                              # + auto-vibrato sine (bits 2-4 = 0)
        vib = _zone_vibrato(c.zone, bpm0)
        if vib is not None:                                      # the zone's pitch LFO
            inst_bin[base + 175], inst_bin[base + 176], inst_bin[base + 187] = vib
        inst_bin[base + 196] = 255                               # default note vol
        # initialAttenuation (byte 251, dB-table octet) — the canonical zone's static gain,
        # applied per-voice by the mixer (no longer folded into the vol-env). Per-patch zones
        # with a different attenuation carry their own octet in the Ixmp 'x' block.
        inst_bin[base + 251] = atten_cb_to_octet(c.zone.atten_cb) & 0xFF

    # Metainstrument records: a 0xFFFF-sentinel sample pointer (high 16 bits) plus a
    # layer table (terranmon.txt "Metainstrument definition"). Layers stay neutral
    # (unity mix, zero detune); per-zone level/tune already live in each layer
    # instrument's patches. The note references the meta slot; the engine fans out.
    for meta_slot, _name, layer_descs in meta_records:
        base = meta_slot * 256
        # byte 0 bit 0 = STRICT layering: each layer's canonical is also in its Ixmp patch
        # list (build_ixmp), so the engine silences a layer whose gating bbox contains the
        # note but whose patches do not, instead of sounding that layer's base/canonical
        # (the spurious meta-layer fallback). Old files left byte 0 = 0 (legacy: base
        # fallback) and have no canonical patch, so the engine gates this on the flag.
        is_drum = any(layer_slot in drum_layer_slots for layer_slot, _rect in layer_descs)
        inst_bin[base + 0] = (META_STRICT_FLAG                  # type 0 = layered, +strict bit
                              | (META_PERCUSSION_FLAG if is_drum else 0))  # +percussion (P) for drum kits
        inst_bin[base + 1] = len(layer_descs) & 0xFF            # layer count
        inst_bin[base + 2] = 0xFF; inst_bin[base + 3] = 0xFF    # identifier (hi 16 bits)
        o = base + 4
        for layer_slot, rect in layer_descs:
            plo, phi, vlo, vhi = rect
            # 10-bit layer instrument index: low 8 bits in byte 0; bits 8..9 (the
            # auxiliary-bin $100..$3FF selector) in bits 6..7 of the volume-start byte
            # (offset +8). Layers of multi-layer presets live in the aux bin.
            inst_bin[o]     = layer_slot & 0xFF
            inst_bin[o + 1] = META_UNITY_OCTET
            struct.pack_into('<h', inst_bin, o + 2, 0)          # sample detune (neutral)
            struct.pack_into('<H', inst_bin, o + 4, plo & 0xFFFF)
            struct.pack_into('<H', inst_bin, o + 6, phi & 0xFFFF)
            # …its volumes in steps of four, outwards: the layer is strict, so past its
            # patches' own volumes it is silent all the same.
            inst_bin[o + 8] = (vlo >> 2) | (((layer_slot >> 8) & 0x3) << 6)
            inst_bin[o + 9] = vhi >> 2
            o += 10

    return inst_bin


# ── Cell grid (voices × rows) ────────────────────────────────────────────────

def _cell(cells: dict, v: int, row: int) -> dict:
    c = cells.get((v, row))
    if c is None:
        c = {'note': NOTE_NOP, 'inst': 0, 'vol': COL_EMPTY,
             'pan': COL_EMPTY, 'eff': None, 'eff2': None, 'prio': PRIO_FREE}
        cells[(v, row)] = c
    return c


def _off_in_row(n: 'Note', speed: int) -> int:
    """For a note let go inside the row it is struck in, how many ticks after it was
    struck, a tick at least; 0 for one let go on a later row. It goes into the note's own
    cell, `S $Dx0y`: the row holds no second note event for a key-off, and one on the
    next row let a staccato note ring for up to a whole row too long."""
    on = n.start_ft % speed
    off = max(1, n.end_ft - n.start_ft)
    return off if on + off < speed and on <= 15 and off <= 15 else 0


FINE_SLIDE_MAX = 0xFFF        # E/F $Fxxx, in 4096-TET units: an octave less one


SAME_TUNE = 60                # 4096-TET units, a sixth of a semitone


def _sounds_at(layers: list, pitch: float, vol: int) -> list:
    """What `pitch` strikes, layer by layer: the sounds of its patches, or the base
    record's where a plain instrument has none for it."""
    return [[r[4] for r in rects if r[0] <= pitch < r[1] + 1 and r[2] <= vol <= r[3]]
            or ([base] if len(layers) == 1 else []) for rects, base in layers]


def _alike(a: list, b: list) -> bool:
    """Whether two _sounds_at are one sound: a bank may cut one sample into a zone a key."""
    return all(len(x) == len(y) and all(p[:2] == q[:2] and abs(p[2] - q[2]) <= SAME_TUNE for p, q in zip(x, y))
               for x, y in zip(a, b))


def _strike_in_zone(layers: list, key: float, bent: float, vol: int) -> tuple:
    """A note's zone is its KEY's, whatever the pitch wheel does (SF2.04 §9.4: the wheel
    is a modulator of the sounding pitch), but Taud finds the patch by the pitch a cell
    strikes. -> (the pitch to strike, a fine slide to add on it): the bent pitch and no
    slide where it strikes the same sound, else the nearest pitch in the key's own."""
    at = key_to_noteval(key)
    home = _sounds_at(layers, at, vol)
    if bent == at or _alike(home, _sounds_at(layers, bent, vol)):
        return bent, 0
    edges = sorted({e for rects, _base in layers for r in rects if r[2] <= vol <= r[3] for e in (r[0], r[1] + 1)})
    if bent < at:
        lo = next(e for e in reversed(edges) if e <= at and not _alike(home, _sounds_at(layers, e - 1, vol)))
        by = min(FINE_SLIDE_MAX, math.ceil(lo - bent))
        return max(lo, bent + by), -by
    hi = next(e for e in edges if e > at and not _alike(home, _sounds_at(layers, e, vol)))
    by = min(FINE_SLIDE_MAX, math.floor(bent - hi) + 1)
    return min(hi - 1 / 16, bent - by), by


def _zone_pan(layers: list, pitch: float, vol: int) -> int:
    """Where the zone a note strikes sits, 128 the centre: the channel's pan is added to
    it (SF2.04 §8.1.2 generator 17, §8.4.4), and a pan column would set it aside. Of a
    layered instrument the first layer's, from which the others keep their distances
    (TAUD_ENGINE_SPEC.md §5.5)."""
    return next((x[0][0] for x in _sounds_at(layers, pitch, vol) if x), 128)


def _note_end_row(n: 'Note', speed: int) -> int:
    """The row at which note `n` frees its column: key-off row for melodic
    notes, next row for a drum (its NNA ghost carries the ring), extended past
    an exclusiveClass choke so the choked note stays foreground through it."""
    srow = n.start_ft // speed
    if n.drum:
        end_row = srow + 1
    else:
        end_row = max(srow + 1, n.end_ft // speed)
    if n.excl_cut_ft is not None:
        crow = n.excl_cut_ft // speed
        if crow <= srow:
            crow = srow + 1
        end_row = max(end_row, crow + 1)
    return end_row


def _peak_columns(notes: list, speed: int) -> int:
    """Peak simultaneous columns a part needs = the maximum number of its notes
    overlapping at any row (= the min columns greedy interval-partitioning would
    use, uncapped). No mutation. Column i frees at `end_row` (exclusive), so a
    note starting on another's end row does NOT overlap it (ends sort first)."""
    events = []
    for n in notes:
        srow = n.start_ft // speed
        events.append((srow, 1))
        events.append((_note_end_row(n, speed), -1))
    events.sort()                       # (row, +1) after (row, -1): frees first
    cur = peak = 0
    for _, delta in events:
        cur += delta
        peak = max(peak, cur)
    return peak


def _schedule_part(notes: list, speed: int, cap: int) -> tuple:
    """Greedy per-row interval scheduling of ONE part's notes onto <= `cap`
    columns.

    The engine's New Note Action does the heavy lifting (matching MIDI
    polyphony semantics): a fresh trigger on an occupied voice migrates the
    old note into the mixer's background-ghost pool, so a voice is reusable
    the moment its note is *released* — the Note-Fade tail rides the ghost
    (fading over the instrument's SF2 release). Melodic voices free at their
    key-off row; drum voices (no key-off by default) free on the very next
    row. Stealing is therefore graceful: the victim is released early, not cut.

    Mutates note.voice to a LOCAL column index (and truncates stolen notes'
    end_ft). Returns (columns_used, stolen)."""
    cap = max(1, cap)
    v_end  = []     # voice → first row at which it is free again
    v_slot = []     # voice → last instrument slot (affinity only)
    v_note = []     # voice → currently scheduled note
    stolen = 0
    for n in notes:
        srow = n.start_ft // speed
        free = [v for v in range(len(v_end)) if v_end[v] <= srow]
        v = next((x for x in free if v_slot[x] == n.slot),
                 free[0] if free else -1)
        if v < 0:
            if len(v_end) < cap:
                v = len(v_end)
                v_end.append(0); v_slot.append(0); v_note.append(None)
            else:
                # Steal preference: notes held only by the sustain pedal lose
                # least (their key is already up); otherwise the note ending
                # soonest. Either way NNA turns the steal into an early release.
                pedal = [x for x in range(len(v_end))
                         if v_note[x] is not None
                         and v_note[x].pedal_ft is not None
                         and v_note[x].pedal_ft <= n.start_ft]
                cand = pedal if pedal else range(len(v_end))
                v = min(cand, key=lambda x: v_end[x])
                victim = v_note[v]
                if victim is not None and victim.end_ft > n.start_ft:
                    victim.end_ft = n.start_ft
                stolen += 1
        end_row = _note_end_row(n, speed)
        n.voice = v
        v_end[v], v_slot[v], v_note[v] = end_row, n.slot, n
    return len(v_end), stolen


def allocate_voices(notes: list, speed: int, max_voices: int) -> tuple:
    """Assign each note a voice column, laid out in per-part pools so a column
    stays with ONE MIDI part for the whole song — the way a human arranges a
    tracker, rather than the old global-greedy packing that let a column drift
    between instruments bar to bar.

    Each part (MIDI channel) reserves a contiguous block of HOME columns sized to
    its polyphony (water-filled to the most-polyphonic parts when the summed
    demand exceeds `max_voices`). A note prefers a free home column of its part —
    keeping the column part-aligned — but when its part momentarily needs more
    than it reserved it BORROWS any idle column rather than cutting a note; only
    when every column is busy (true simultaneous polyphony > cap) does it steal
    (soonest-ending / sustain-pedal-held first, the graceful NNA early-release).
    Because parts peak at different times, the global peak is usually far below
    the SUMMED per-part peaks, so borrowing absorbs the overflow with no steals on
    typical songs — matching the old global-greedy column count while keeping the
    per-part layout. Only when there are literally more parts than columns
    (`--max-voices` below the channel count) do we fall back to a shared pool.

    Mutates note.voice. Returns (n_voices, voice_part, voice_slot) where
    voice_part[v] / voice_slot[v] are the dominant MIDI channel / instrument
    slot of column v (used for pattern naming)."""
    cap = max(1, min(max_voices, MAX_VOICES))
    # Group notes by part, stable first-appearance order so intro parts take the
    # low columns (notes arrive pre-sorted by start_ft).
    parts, order = {}, []
    for n in notes:
        if n.ch not in parts:
            parts[n.ch] = []
            order.append(n.ch)
        parts[n.ch].append(n)
    natural = {ch: _peak_columns(parts[ch], speed) for ch in order}
    active = [ch for ch in order if natural[ch] > 0]

    total_stolen = 0
    if 0 < len(active) <= cap:
        # Water-fill home-column counts: each active part keeps >=1, extras go to
        # the parts with the largest unmet peak until the budget is spent.
        alloc = {ch: 1 for ch in active}
        remaining = cap - len(active)
        while remaining > 0:
            cands = [ch for ch in active if alloc[ch] < natural[ch]]
            if not cands:
                break
            ch = max(cands, key=lambda c: (natural[c] - alloc[c], natural[c]))
            alloc[ch] += 1
            remaining -= 1
        col_owner, home_cols = [], {}
        for ch in active:
            home_cols[ch] = list(range(len(col_owner), len(col_owner) + alloc[ch]))
            col_owner.extend([ch] * alloc[ch])
        total_cols = len(col_owner)
        v_end  = [0] * total_cols       # column → first row it is free again
        v_note = [None] * total_cols    # column → currently scheduled note
        for n in notes:                 # global start-time order
            hcols = home_cols.get(n.ch)
            if not hcols:
                continue
            srow = n.start_ft // speed
            v = next((c for c in hcols if v_end[c] <= srow), -1)
            if v < 0:
                # Home full: borrow an idle column before resorting to a steal.
                # Prefer one this part most recently held (sticky — concentrates a
                # part's borrowed footprint onto a few columns instead of rotating
                # through everyone's, so columns stay mostly single-part); else the
                # column freed longest ago.
                free = [c for c in range(total_cols) if v_end[c] <= srow]
                if free:
                    own = [c for c in free if v_note[c] is not None
                           and v_note[c].ch == n.ch]
                    v = min(own or free, key=lambda c: (v_end[c], c))
                else:
                    pedal = [c for c in range(total_cols)
                             if v_note[c] is not None
                             and v_note[c].pedal_ft is not None
                             and v_note[c].pedal_ft <= n.start_ft]
                    cand = pedal if pedal else range(total_cols)
                    v = min(cand, key=lambda c: v_end[c])
                    victim = v_note[v]
                    if victim is not None and victim.end_ft > n.start_ft:
                        victim.end_ft = n.start_ft
                    total_stolen += 1
            n.voice = v
            v_end[v], v_note[v] = _note_end_row(n, speed), n
    else:
        if active:
            vprint(f"  info: {len(active)} parts exceed the {cap}-column budget — "
                   f"sharing columns across parts (naming falls back per column)")
        _, total_stolen = _schedule_part(notes, speed, cap)

    if total_stolen:
        warn('polyphony', f"  info: simultaneous polyphony exceeded {cap} voices; {total_stolen} "
             f"note(s) released early (NNA ghost keeps the tail)", count=total_stolen, to=cap)

    n_voices = max((n.voice for n in notes), default=-1) + 1
    part_tally = [dict() for _ in range(n_voices)]
    slot_tally = [dict() for _ in range(n_voices)]
    for n in notes:
        part_tally[n.voice][n.ch]   = part_tally[n.voice].get(n.ch, 0) + 1
        slot_tally[n.voice][n.slot] = slot_tally[n.voice].get(n.slot, 0) + 1
    voice_part = [max(t.items(), key=lambda kv: kv[1])[0] if t else -1
                  for t in part_tally]
    voice_slot = [max(t.items(), key=lambda kv: kv[1])[0] if t else 0
                  for t in slot_tally]
    return n_voices, voice_part, voice_slot


def _yield_off(cells: dict, v: int, row: int) -> bool:
    """Free the second column of a cell whose S $D00y only lets its note go inside the
    row: the key-off goes on the next row, if that has no note event of its own. Whether
    it did. (What the column is wanted for is worth more than a row's part of a note.)"""
    c, after = cells[(v, row)], cells.get((v, row + 1))
    op, arg = c.get('eff2') or (0, 0)
    if op != TOP_S or arg >> 8 != 0xD0 or not arg & 0xF or (after is not None and after['note'] != NOTE_NOP):
        return False
    _cell(cells, v, row + 1)['note'] = NOTE_KEYOFF
    c['eff2'] = None
    return True


def _move_volume(cells: dict, v: int, row: int) -> bool:
    """Take the lane volume out of a cell's first column and keep it: in the second, or on
    the next row where nothing sets another. Whether it found a place."""
    c = cells[(v, row)]
    if c.get('eff2') is None or _yield_off(cells, v, row):
        c['eff2'] = c['eff']
        return True
    after = _cell(cells, v, row + 1)
    if any(e and e[0] == TOP_M for e in (after['eff'], after['eff2'])):
        return True
    slot = next((k for k in ('eff', 'eff2') if after[k] is None), None)
    if slot is None:
        return False
    after[slot] = c['eff']
    if slot == 'eff':
        after['prio'] = PRIO_M
    return True


def _place_tempo(cells: dict, n_voices: int, row: int, tb: int) -> tuple:
    """Write tempo `tb` (a Taud BPM) on `row`, on whichever lane has room.
    -> (whether it found a place, how many lesser effects it put out: 0 or 1)."""
    evicted = 0
    # On a cell that begins with its row: S $Dx holds the whole cell back,
    # its tempo too. Only where every lane's waits does it go on the one
    # that waits least.
    row_cells = [cells.get((v, row)) for v in range(n_voices)]
    waits = [_cell_wait(c) for c in row_cells]
    victims = []
    placed = False
    for v in sorted(range(n_voices), key=lambda v: waits[v]):
        c = row_cells[v]
        if waits[v] and victims:
            break
        if c is None or c['eff'] is None:
            c = _cell(cells, v, row)
            c['eff']  = (TOP_T, tempo_effect_arg(tb))
            c['prio'] = PRIO_TEMPO
            placed = True
            break
        if c['prio'] < PRIO_DELAY:
            victims.append((c['prio'] == PRIO_PORTA, c['eff2'] is not None, v))
    if not placed and victims:
        v = min(victims)[2]                   # a volume before a bend, one with room first
        victim = row_cells[v]
        if victim['prio'] == PRIO_PORTA:
            victim['note'] = NOTE_NOP         # orphan G note would retrigger
            warn('noSlot', f"  tempo: a bend gave way to it on row {row}", 'bend')
        elif victim['prio'] == PRIO_M and not _move_volume(cells, v, row):
            warn('noSlot', f"  tempo: a channel volume gave way to it on row {row}", 'level')
        victim['eff']  = (TOP_T, tempo_effect_arg(tb))
        victim['prio'] = PRIO_TEMPO
        placed = True
        evicted = 1
    return placed, evicted


def _carry_over_loop(cells: dict, notes: list, n_voices: int, speed: int,
                     rs: int, re: int, drum_keyoff: bool) -> None:
    """What the rows rs…re−1 leave behind when the song jumps from the end of
    them back to rs. The cells were written for the first time through, where row
    rs follows row rs−1; after the jump it follows row re−1, whose notes, lane
    volumes and tempo are other ones.

    * A note still held at the jump goes on for as long as its own length says, and
      is let go that far into the loop: a note that ends ON the jump, the ordinary
      case, on row rs itself. Its key-off was written past the loop's end, where no
      row is ever played, and the note sounded on until its lane's next one. Where the
      first time through another note is sounding on the lane there, it is let go on
      the loop's last tick instead.
    * A lane whose volume the loop leaves other than it found it gets it back beside
      its first note, and the song its tempo on row rs."""
    jump, back = re * speed, rs * speed
    lanes = {}
    for n in notes:
        if n.start_ft < jump:
            lanes.setdefault(n.voice, []).append(n)
    is_note = lambda c: c is not None and c['note'] >= 0x20 and not any(
        e and e[0] == TOP_G for e in (c['eff'], c['eff2']))
    let_go = 0
    for v, ns in lanes.items():
        ns.sort(key=lambda n: n.start_ft)
        n = ns[-1]
        off = n.end_ft if n.end_ft // speed > n.start_ft // speed or _off_in_row(n, speed) \
            else (n.start_ft // speed + 1) * speed
        rest = off - jump
        if (n.drum and not drum_keyoff) or rest < 0 or rest >= jump - back or n.excl_cut_ft is not None:
            continue
        row, tick = (back + rest) // speed, (back + rest) % speed
        ahead = [cells.get((v, q)) for q in range(rs, row + 1)]
        if any(c is not None and (is_note(c) or c['note'] == NOTE_KEYOFF) for c in ahead):
            continue                          # the lane's next note, or a key-off there, lets it go
        if any(q.start_ft < back < q.end_ft for q in ns):
            row, tick = re - 1, speed - 1
            c = cells.get((v, row))
            if c is not None and (c['note'] != NOTE_NOP or c['eff2'] is not None):
                vprint(f"  loop: lane {v + 1} holds a note over the jump until its next one")
                continue
        c = _cell(cells, v, row)
        c['note'] = NOTE_KEYOFF
        if tick and c['eff2'] is None:
            c['eff2'] = (TOP_S, 0xD000 | (tick << 8))
        let_go += 1

    volumes = 0
    rows = {}
    for (v, q), c in cells.items():
        for e in (c['eff'], c['eff2']):
            if e and e[0] == TOP_M and q < re:
                rows.setdefault(v, []).append((q, e[1]))
    for v, ms in rows.items():
        ms.sort()
        before = [arg for q, arg in ms if q < rs]
        found, left = before[-1] if before else 0xFF00, ms[-1][1]
        first = next((q for q in range(rs, re) if is_note(cells.get((v, q)))), None)
        if found == left or first is None or any(rs <= q <= first for q, _ in ms):
            continue
        for q in range(first, rs - 1, -1):
            c = _cell(cells, v, q)
            slot = next((k for k in ('eff', 'eff2') if c[k] is None), None)
            if slot:
                c[slot] = (TOP_M, found)
                if slot == 'eff':
                    c['prio'] = PRIO_M
                volumes += 1
                break
        else:
            warn('noSlot', f"  warning: lane {v + 1} comes back to the loop at another volume", 'level')
    if let_go or volumes:
        vprint(f"  loop: {let_go} note(s) let go past the jump, {volumes} lane volume(s) restated")


def emit_cells(song: Song, insts: dict, speed: int, rpb: int,
               eps_units: float, drum_keyoff: bool, shift_ft: int,
               max_voices: int) -> tuple:
    """Place triggers, key-offs, portamento bend segments, M channel-volume
    and T tempo effects into the (voice,row) cell grid.
    Returns (cells, n_voices, total_rows, taud_bpm0, voice_part, voice_slot)."""
    notes = [n for n in song.notes if n.slot > 0]

    def midi_bpm_at(ft):
        i = bisect.bisect_right(song.tempo_ft, ft) - 1
        return song.tempo_bpm[i] if i >= 0 else 120.0

    scale = rpb * speed / 24.0

    def taud_bpm(b):
        t = round(b * scale)
        if not (_TAUD_BPM_LO <= t <= _TAUD_BPM_HI):
            warn('tempos', f"  warning: tempo {b:.1f} BPM maps to Taud {t}, "
                 f"clamped to {_TAUD_BPM_LO}..{_TAUD_BPM_HI} (try a different --rpb/--speed)", f'{round(b)} BPM')
        return max(_TAUD_BPM_LO, min(_TAUD_BPM_HI, t))

    # T $xx00 set-tempo (BPM = xx+$19) up to 280; T $FFxx…$FCxx extended above.
    tempo_effarg = tempo_effect_arg

    n_voices, voice_part, voice_slot = allocate_voices(notes, speed, max_voices)
    if n_voices == 0:
        sys.exit("error: no playable notes")
    vprint(f"  voices: {n_voices} used (cap {max_voices}; NNA carries tails)")

    cells = {}

    # ── Pass 1: triggers, and the key-off of a note no longer than its row ──
    struck_at = {}       # a note a bend would have carried out of its zone → its pitch as struck
    moves = {}           # (lane, row) → the pan a held note is moved to
    for n in notes:
        row, tick = n.start_ft // speed, n.start_ft % speed
        c = _cell(cells, n.voice, row)
        nv = key_to_noteval(n.key + n.bend0)
        if n.bend0:
            nv, slide = _strike_in_zone(song.zones.get(n.slot, ()), n.key, nv, n.vol8)
            if slide:
                c['eff']  = (TOP_F if slide > 0 else TOP_E, 0xF000 | abs(slide))
                c['prio'] = PRIO_DELAY
                struck_at[id(n)] = nv + slide
        c['note'] = nv
        c['inst'] = n.slot
        c['vol']  = vcol_set(n.vol8)
        st = song.channels[n.ch]
        if st.cc10_ft:
            side = _zone_pan(song.zones.get(n.slot, ()), nv, n.vol8) - 128
            def at(a, b, struck=False):
                v = _curve_over(st.cc10_ft, st.cc10_val, a + shift_ft, b + shift_ft, struck, 64)
                return max(0, min(255, (255 if v >= 127 else round(v * 2)) + side))
            pan = at(n.start_ft, max(n.start_ft + 1, min((row + 1) * speed, n.end_ft)), True)
            c['pan'] = pcol_set(pan)
            # and where it moves under a held note
            for r in range(row + 1, (n.end_ft - 1) // speed + 1) if len(st.cc10_ft) > 1 else ():
                to = at(r * speed, min((r + 1) * speed, n.end_ft))
                if to != pan:
                    moves[n.voice, r] = pan = to
        off = 0 if n.drum and not drum_keyoff else _off_in_row(n, speed)
        if tick or off:
            c['eff2'] = (TOP_S, 0xD000 | tick << 8 | off)
    struck_rows = set(cells)
    if struck_at:
        vprint(f"  bend: {len(struck_at)} note(s) struck in their key's zone and slid to their pitch")

    # ── Pass 2: key-offs (both MIDI idioms arrive here as note.end_ft) ──
    skipped_offs = 0
    for n in notes:
        if (n.drum and not drum_keyoff) or _off_in_row(n, speed):
            continue
        row, tick = n.end_ft // speed, n.end_ft % speed
        srow = n.start_ft // speed
        if row == srow:
            # Its own row could not say it: a row longer than the sixteen ticks S $Dx0y
            # counts, or a note struck on the row's last tick. The next row's start is
            # the nearest; if that is itself a fresh trigger, it lets this one go.
            row = srow + 1
            tick = 0
        c = cells.get((n.voice, row))
        if c is None:
            c = _cell(cells, n.voice, row)
            c['note'] = NOTE_KEYOFF
            if tick > 0:
                c['eff2'] = (TOP_S, 0xD000 | (tick << 8))
        elif c['note'] == NOTE_NOP:
            c['note'] = NOTE_KEYOFF
            if tick > 0 and c.get('eff2') is None:
                c['eff2'] = (TOP_S, 0xD000 | (tick << 8))
        else:
            skipped_offs += 1    # row taken by a retrigger — which cuts/NNAs anyway
    if skipped_offs:
        vprint(f"  info: {skipped_offs} key-off(s) absorbed by same-row retriggers")

    # ── Pass 2b: exclusiveClass chokes (fast note-fade) ──
    # The choked note holds its voice through the choke row (allocate_voices), so the
    # NOTE_FASTFADE lands on it while it is still foreground. The next same-class note
    # plays on a different column, so this never collides with a fresh trigger.
    for n in notes:
        if n.excl_cut_ft is None:
            continue
        srow = n.start_ft // speed
        row, tick = n.excl_cut_ft // speed, n.excl_cut_ft % speed
        if row <= srow:          # choke within the trigger row → round up one row
            row = srow + 1
            tick = 0
        c = cells.get((n.voice, row))
        if c is None:
            c = _cell(cells, n.voice, row)
            c['note'] = NOTE_FASTFADE
            if tick > 0:
                c['eff2'] = (TOP_S, 0xD000 | (tick << 8))
        elif c['note'] in (NOTE_NOP, NOTE_KEYOFF):
            c['note'] = NOTE_FASTFADE          # choke supersedes a natural key-off
            if tick > 0 and c.get('eff2') is None:
                c['eff2'] = (TOP_S, 0xD000 | (tick << 8))
        # else: row already holds a fresh trigger — that note cuts/NNAs this one anyway.

    # ── Pass 3: pitch-bend portamento segments ──
    # One linear segment per row: the cell carries the exact 4096-TET target
    # plus G at units/tick sized to land on it by row end (G slides on the
    # speed-1 non-first ticks). Targets within eps_units are skipped (jitter
    # simplification).
    seg_count = 0
    if speed >= 2:
        for n in notes:
            st = song.channels[n.ch]
            if len(st.bend_ft) <= 1 and n.bend0 == 0.0:
                continue
            start_row = n.start_ft // speed
            end_row   = n.end_ft   // speed
            cur = struck_at.get(id(n), key_to_noteval(n.key + n.bend0))
            for r in range(start_row + 1, end_row):
                ftr = min((r + 1) * speed, n.end_ft) + shift_ft
                target = key_to_noteval(
                    n.key + _curve_at(st.bend_ft, st.bend_val, ftr, 0.0))
                if abs(target - cur) < eps_units:
                    continue
                if (n.voice, r) in cells:
                    continue
                step = math.ceil(abs(target - cur) / (speed - 1))
                c = _cell(cells, n.voice, r)
                c['note'] = target
                c['eff']  = (TOP_G, min(0xFFFF, step))
                c['prio'] = PRIO_PORTA
                cur = target
                seg_count += 1
    elif any(len(st.bend_ft) > 1 for st in song.channels):
        warn('bends', "  warning: --speed 1 cannot express portamento; "
             "pitch-bend movement dropped")
    if seg_count:
        vprint(f"  bend: {seg_count} portamento segment(s) emitted")

    # ── Pass 3b: the pans held notes are moved to. After the bends, which take only rows
    #    nothing is on yet; a pan column stands beside any of them. A row that strikes a
    #    note has that note's own pan. ──
    moves = {at: pan for at, pan in moves.items() if at not in struck_rows}
    for (v, r), pan in moves.items():
        _cell(cells, v, r)['pan'] = pcol_set(pan)
    if moves:
        vprint(f"  pan: {len(moves)} move(s) under held notes")

    # ── Pass 4: M lane volume (CC7 × CC11 through the SF2 default modulators), per
    #    lane chronologically ──
    by_voice = {}
    for n in notes:
        by_voice.setdefault(n.voice, []).append(n)
    m_emitted = 0
    for v, vnotes in by_voice.items():
        vnotes.sort(key=lambda n: n.start_ft)
        m_state = 0xFF                            # engine channel_vol default (format 3)
        for n in vnotes:
            st = song.channels[n.ch]
            srow = n.start_ft // speed
            for r in range(srow, n.end_ft // speed + 1):
                # (a delayed note's cell waits with it: read at the row's start, it would
                # be struck at the volume before its own)
                a = n.start_ft if r == srow else r * speed
                span = a + shift_ft, max(a + 1, min((r + 1) * speed, n.end_ft)) + shift_ft, r == srow
                c7  = _curve_over(st.cc7_ft,  st.cc7_val,  *span, 100)
                c11 = _curve_over(st.cc11_ft, st.cc11_val, *span, 127)
                m = (_gain_to_v8(255 * _cc_gain(c7) * _cc_gain(c11))
                     if c7 > 0 and c11 > 0 else 0)
                if m == m_state:
                    continue
                c = _cell(cells, v, r)
                if c['eff'] is None:
                    c['eff']  = (TOP_M, (m & 0xFF) << 8)
                    c['prio'] = PRIO_M
                elif c.get('eff2') is None or _yield_off(cells, v, r):
                    c['eff2'] = (TOP_M, (m & 0xFF) << 8)   # format 3: the second effect
                else:
                    continue                      # both slots busy — retry next row
                m_state = m
                m_emitted += 1
    if m_emitted:
        vprint(f"  cc: {m_emitted} M channel-volume effect(s) emitted")

    total_rows = max(r for (_v, r) in cells) + 1

    # Anchor the song's length to the MIDI End-of-Track, NOT to the last
    # surviving note. Preset resolution drops notes whose SoundFont preset is
    # missing, so a sparse bank can drop the trailing notes and silently shorten
    # the song (E2M1: 3453 rows on a full GM bank vs 3449 when the last notes are
    # dropped) — the cue layout and final HALT then depend on the SoundFont. EoT
    # is a fixed MIDI property, so the row count is the same for every bank: the
    # dropped notes' time becomes trailing silence instead of vanishing. `max`
    # with the last trigger row still honours a note that (pathologically) starts
    # past EoT. The EoT row itself is the end-of-song boundary (exclusive), so a
    # final key-off landing exactly on it is dropped (the HALT cuts the note),
    # which also avoids the lone-key-off terminus cue the trim below handled.
    if song.eot_ft is not None:
        eot_row = (song.eot_ft - shift_ft) // speed
        last_trigger = max((n.start_ft // speed for n in notes), default=0)
        total_rows = max(eot_row, last_trigger + 1)

    # ── Pass 5: T tempo changes ──
    bpm0 = midi_bpm_at(shift_ft)                  # tempo in effect at row 0
    last = taud_bpm(bpm0)
    t_emitted = t_evict = 0
    for ft, b in zip(song.tempo_ft, song.tempo_bpm):
        row = (ft - shift_ft) // speed
        if row < 0:
            continue
        if row >= total_rows:
            break
        tb = taud_bpm(b)
        if tb == last:
            continue
        for late in range(min(4, total_rows - row)):          # a row late rather than never
            placed, evicted = _place_tempo(cells, n_voices, row + late, tb)
            t_evict += evicted
            if placed:
                break
        if placed:
            last = tb
            t_emitted += 1
        else:
            warn('noSlot', f"  warning: row {row} had no free effect column for its tempo", 'tempo')
    if t_emitted:
        vprint(f"  tempo: {t_emitted} T effect(s)"
               + (f" ({t_evict} evicted a lesser effect)" if t_evict else ""))

    return cells, n_voices, total_rows, taud_bpm(bpm0), voice_part, voice_slot


# ── Pattern / cue emission and final assembly ────────────────────────────────

def _bar_align_up(row: int, timesig_ft: list, timesig: list,
                  shift_ft: int, speed: int, rpb: int) -> int:
    """Smallest bar-line row >= `row`, using the time signature of the section
    `row` falls in (sections start at time-sig changes, as in plan_cues). A row
    already on a bar line is returned unchanged. Used to bar-align the --loop
    whole-song loop-end so the loop seam lands on a bar (and a full cue)."""
    def bar_rows_of(r):
        ft = r * speed + shift_ft
        i = bisect.bisect_right(timesig_ft, ft) - 1
        num, dpow = timesig[i] if i >= 0 else (4, 2)
        return max(1, round(num * 4.0 / (2 ** dpow) * rpb))
    breaks = sorted({0} | {(ft - shift_ft) // speed for ft in timesig_ft})
    sec_start = max(b for b in breaks if b <= row)
    br = bar_rows_of(sec_start)
    return sec_start + ((row - sec_start + br - 1) // br) * br


def _bar_number_at(row: int, timesig_ft: list, timesig: list,
                   shift_ft: int, speed: int, rpb: int) -> int:
    """1-based musical bar number of grid row `row`. Bars count continuously
    from 1 at song start; bar LENGTH follows the time signature of each section
    (sections start at time-sig changes, as in plan_cues), so the count carries
    over correctly across meter changes. Since cues are whole-bar aligned within
    each section, a cue start always lands exactly on a bar line."""
    def bar_rows_of(r):
        ft = r * speed + shift_ft
        i = bisect.bisect_right(timesig_ft, ft) - 1
        num, dpow = timesig[i] if i >= 0 else (4, 2)
        return max(1, round(num * 4.0 / (2 ** dpow) * rpb))
    breaks = sorted({0} | {(ft - shift_ft) // speed for ft in timesig_ft
                           if (ft - shift_ft) // speed > 0})
    bars_before = 0
    for i, sec_start in enumerate(breaks):
        br = bar_rows_of(sec_start)
        sec_end = breaks[i + 1] if i + 1 < len(breaks) else None
        if sec_end is not None and row >= sec_end:
            bars_before += (sec_end - sec_start + br - 1) // br
            continue
        return bars_before + (row - sec_start) // br + 1
    return bars_before + 1


def plan_cues(timesig_ft: list, timesig: list, total_rows: int,
              shift_ft: int, speed: int, rpb: int) -> tuple:
    """Plan the cue layout: break a cue at every time-signature change, and pack
    each section into whole-bar cues — the largest multiple of the section's bar
    length that fits in 64 rows (so the tracker's bar/beat highlight lines up).

    Returns (cue_starts, cue_lens, init_bar_rows). cue_starts[i] is the absolute
    starting row of cue i; cue_lens[i] is its playable row count (<= 64). A
    constant 4/4 song still yields 64-row (= 4-bar) cues."""
    def timesig_at(row):
        ft = row * speed + shift_ft
        i = bisect.bisect_right(timesig_ft, ft) - 1
        return timesig[i] if i >= 0 else (4, 2)   # MIDI default = 4/4

    def bar_rows_of(sig):
        num, dpow = sig
        bar_quarters = num * 4.0 / (2 ** dpow)    # bar length in quarter notes
        return max(1, round(bar_quarters * rpb))

    breaks = {(ft - shift_ft) // speed for ft in timesig_ft}
    bounds = sorted({0, total_rows} | {r for r in breaks if 0 < r < total_rows})

    cue_starts, cue_lens = [], []
    for bi in range(len(bounds) - 1):
        seg_start, seg_end = bounds[bi], bounds[bi + 1]
        br = bar_rows_of(timesig_at(seg_start))
        cue_max = br * (PATTERN_ROWS // br) if br <= PATTERN_ROWS else PATTERN_ROWS
        r = seg_start
        while r < seg_end:
            length = min(cue_max, seg_end - r)
            cue_starts.append(r)
            cue_lens.append(length)
            r += length
    return cue_starts, cue_lens, bar_rows_of(timesig_at(0))


def _pattern_is_empty(pat_bin: bytes, idx: int) -> bool:
    """True when unique pattern `idx` carries no note / instrument / effect on any
    row — the shared silent filler emitted for a part that rests through a cue.
    (Only the selector byte is non-zero in a filler cell; note, inst and both
    effect opcodes are zero. A key-off/cut cell has a nonzero note value, so it
    is NOT empty.)"""
    base = idx * PATTERN_BYTES
    for r in range(PATTERN_ROWS):
        o = base + r * CELL_BYTES
        if (pat_bin[o] or pat_bin[o + 1] or pat_bin[o + 2] or pat_bin[o + 5]
                or pat_bin[o + 10]):
            return False
    return True


def build_pattern_bin(cells: dict, n_voices: int,
                      cue_starts: list, cue_lens: list) -> bytes:
    """Pack patterns for cues that may start at arbitrary rows and run fewer
    than 64 rows (bar-aligned / time-signature-broken cues). Rows past a cue's
    length are silent padding (the LEN cue instruction stops playback there)."""
    n_cues = len(cue_starts)
    out = bytearray()
    for ci, (start, length) in enumerate(zip(cue_starts, cue_lens)):
        for v in range(n_voices):
            pat = blank_pattern()
            for r in range(min(length, PATTERN_ROWS)):
                c = cells.get((v, start + r))
                if c is None:
                    continue
                op, arg = c['eff'] if c['eff'] is not None else (0, 0)
                op2, arg2 = c['eff2'] if c.get('eff2') is not None else (0, 0)
                put_cell(pat, r, note=c['note'], inst=c['inst'], vol=c['vol'], pan=c['pan'],
                         fx=op, arg=arg, fx2=op2, arg2=arg2)
            out += pat
    return bytes(out)


def _inject_loop(pat_bin: bytes, cue_starts: list, cue_lens: list, n_voices: int,
                 rs: int, re: int) -> tuple:
    """Make the song loop from row `re` (exclusive) back to row `rs`.

    Returns (pat_bin, cue_starts, cue_lens, jump_instr). When the loop covers
    complete full-length cues from a cue boundary, `jump_instr` is the 2-byte JMP
    cue instruction to place on the (new) last cue — the clean "replace HALT with
    JMP000" case. Otherwise an in-pattern order jump (effect B → cue cs, plus
    effect C → row when the loop-start is mid-cue) is written on the last looped
    row and `jump_instr` is None. Cues after the loop-end are unreachable once we
    loop, so they are dropped."""
    n_cues = len(cue_starts)
    song_end_row = cue_starts[-1] + cue_lens[-1]
    rs = max(0, min(rs, song_end_row - 1))
    re = max(rs + 1, min(re, song_end_row))
    last_played = re - 1

    def cue_of(row):
        for ci in range(n_cues):
            if cue_starts[ci] <= row < cue_starts[ci] + cue_lens[ci]:
                return ci
        return n_cues - 1
    cs = cue_of(rs)
    ce = cue_of(last_played)
    rs_off = rs - cue_starts[cs]
    re_off = last_played - cue_starts[ce]

    # Drop the now-unreachable tail cues (after the loop-end cue).
    if ce < n_cues - 1:
        cue_starts = cue_starts[:ce + 1]
        cue_lens   = cue_lens[:ce + 1]
        pat_bin    = pat_bin[:(ce + 1) * n_voices * PATTERN_BYTES]
        n_cues = ce + 1

    # Clean whole-cue case: loop-start on a cue boundary AND loop-end on the last
    # row of a FULL 64-row cue. A cue-level JMP fires at the cue's full-pattern
    # end, which only lines up here; partial / mid-pattern loops use effect B.
    if rs_off == 0 and re_off == cue_lens[ce] - 1 and cue_lens[ce] == PATTERN_ROWS:
        return pat_bin, cue_starts, cue_lens, cue_instruction_jump(cs)

    buf = bytearray(pat_bin)

    def free_voice(skip):
        # Prefer a fully-empty cell, then any cell with an effect slot free —
        # the first, else the second (format 3). Returns (voice, cell offset,
        # opcode offset).
        for want_empty in (True, False):
            for v in range(n_voices):
                if v in skip:
                    continue
                off = (ce * n_voices + v) * PATTERN_BYTES + re_off * CELL_BYTES
                if want_empty and (buf[off] != 0 or buf[off + 1] != 0 or buf[off + 5] != 0
                                   or buf[off + 10] != 0):
                    continue
                if buf[off + 5] == 0:
                    return v, off, off + 5
                if buf[off + 10] == 0:
                    return v, off, off + 10
        return None, None, None

    vb, ob, fb = free_voice(set())
    if vb is None:                       # every cell on this row already has two effects
        vb, ob = 0, (ce * n_voices) * PATTERN_BYTES + re_off * CELL_BYTES
        fb = ob + 5
        warn('noSlot', "  warning: loop-end row crowded — overwriting an effect with the B jump", 'effect')
    buf[fb] = TOP_B
    struct.pack_into('<H', buf, fb + 1, cs & 0xFFFF)
    if rs_off > 0:
        vc, oc, fc = free_voice({vb})
        if vc is None and buf[ob + 10] == 0:     # no other lane has room: B's own cell
            vc, oc, fc = vb, ob, ob + 10
        if vc is None:                           # a key-off's delay: worth less than the row
            vc = next((v for v in range(n_voices) for o in [(ce * n_voices + v) * PATTERN_BYTES + re_off * CELL_BYTES]
                       if buf[o + 10] == TOP_S and buf[o + 12] >> 4 == 0xD
                       and struct.unpack_from('<H', buf, o)[0] == NOTE_KEYOFF), None)
            if vc is not None:
                oc = (ce * n_voices + vc) * PATTERN_BYTES + re_off * CELL_BYTES
                fc = oc + 10
        if vc is None:
            warn('noSlot', "  warning: no free slot for the C row-jump — looping to the "
                 "loop-start cue's first row instead", 'loopRow')
        else:
            buf[fc] = TOP_C
            struct.pack_into('<H', buf, fc + 1, rs_off & 0xFFFF)
    return bytes(buf), cue_starts, cue_lens, None


def build_song_section(song: Song, speed: int, rpb: int, src_path: str,
                       args, slot_name: dict = None) -> dict:
    """Per-song pattern/cue build shared by the full .taud and the .tpif paths.

    Trims leading silence, emits the cell grid, plans cues, builds & dedupes the
    pattern bin, and packs the cue sheet — everything that depends on this song's
    notes but NOT on the (possibly shared) sample+instrument image. Returns a dict
    carrying the compressed pattern bin / cue sheet plus the song-table and sMet
    fields the container assemblers need.

    `slot_name` (slot → preset name) feeds the pattern-name (pNam) generator; when
    omitted, patterns fall back to preset-less names."""
    # Leading-silence trim: shift the grid so the first trigger is row 0. A loop that
    # comes back to the silence keeps its own: without it every pass after the first
    # would come round too soon.
    first_row = min(n.start_ft // speed for n in song.notes if n.slot > 0)
    if song.loop_start_ft is not None:
        first_row = min(first_row, max(0, song.loop_start_ft) // speed)
    shift_ft = first_row * speed
    if shift_ft:
        vprint(f"  info: trimming {first_row} leading silent row(s)")
        for n in song.notes:
            n.start_ft -= shift_ft
            n.end_ft   -= shift_ft
            if n.excl_cut_ft is not None:
                n.excl_cut_ft -= shift_ft

    eps_units = args.bend_epsilon * 4096.0 / 1200.0
    cells, n_voices, total_rows, bpm0, voice_part, voice_slot = emit_cells(
        song, None, speed, rpb, eps_units, args.drum_keyoff, shift_ft,
        args.max_voices)

    # --loop (whole song, no MIDI markers) bar-aligns its loop-end by DEFAULT:
    # extend the song to the next bar line so the loop seam stays on the beat grid
    # (and lands on a full cue → a clean cue-level JMP). --loop-at-eot opts out,
    # looping exactly at End-of-Track. The extension is silent padding past EoT;
    # MIDI loop markers are always honoured verbatim, never bar-rounded.
    if args.loop and song.loop_start_ft is None and not args.loop_at_eot:
        aligned = _bar_align_up(total_rows, song.timesig_ft, song.timesig,
                                shift_ft, speed, rpb)
        if aligned != total_rows:
            vprint(f"  loop: bar-aligning song end {total_rows} → {aligned} rows")
        total_rows = aligned

    # What the loop comes back with, and its tempo (the rows as _inject_loop has them).
    if song.loop_start_ft is not None or args.loop:
        rs, re = 0, total_rows
        if song.loop_start_ft is not None:
            rs = max(0, min((song.loop_start_ft - shift_ft) // speed, total_rows - 1))
            re = min((song.loop_end_ft - shift_ft) // speed, total_rows)
        if re > rs:
            _carry_over_loop(cells, [n for n in song.notes if n.slot > 0], n_voices, speed, rs, re, args.drum_keyoff)
            at = lambda row: song.tempo_bpm[max(0, bisect.bisect_right(song.tempo_ft, row * speed + shift_ft + speed - 1) - 1)] if song.tempo_ft else 120.0
            here, there = (max(_TAUD_BPM_LO, min(_TAUD_BPM_HI, round(at(q) * rpb * speed / 24.0))) for q in (rs, re - 1))
            if here != there and not any(e and e[0] == TOP_T for v in range(n_voices) for c in [cells.get((v, rs))] if c for e in (c['eff'], c['eff2'])):
                if not _place_tempo(cells, n_voices, rs, here)[0]:
                    warn('noSlot', f"  warning: row {rs} had no free effect column for its tempo", 'tempo')

    # Cue layout: break at time-signature changes, pack into whole-bar cues.
    cue_starts, cue_lens, init_bar_rows = plan_cues(
        song.timesig_ft, song.timesig, total_rows, shift_ft, speed, rpb)
    n_cues = len(cue_starts)

    if n_cues > NUM_CUES:
        sys.exit(f"error: song needs {n_cues} cues > {NUM_CUES} limit "
                 f"(try a smaller --rpb)")
    if n_cues * n_voices > NUM_PATTERNS_MAX:
        sys.exit(f"error: {n_cues} cues × {n_voices} voices "
                 f"> {NUM_PATTERNS_MAX} pattern limit")

    pat_bin = build_pattern_bin(cells, n_voices, cue_starts, cue_lens)

    # The song length is anchored to End-of-Track (emit_cells), so when the MIDI
    # carries an EoT the last cue IS the EoT cue: keep the whole span (n_cues-1
    # floor) so the trailing-rest trim can't shorten it — dropped trailing notes
    # must stay as silence, not vanish, or the length would again depend on the
    # SoundFont. Without an EoT, fall back to the note-based trim; an explicit
    # loop-end marker still floors it at the cue holding the loop-end row (the
    # marker may sit in a trailing rest before EoT).
    keep_floor = 0
    if song.eot_ft is not None:
        keep_floor = n_cues - 1
    elif song.loop_end_ft is not None:
        end_row = max(0, (song.loop_end_ft - shift_ft) // speed - 1)
        for ci in range(n_cues):
            if cue_starts[ci] <= end_row < cue_starts[ci] + cue_lens[ci]:
                keep_floor = ci
                break

    # Trim trailing note-free cues: the MIDI release pass emits a final cue that
    # is just key-offs (and the silence after the song's last note), which shows
    # up as a dead bar at the end (e.g. M_E1M1's lone-key-off terminus cue). Drop
    # whole cues with no actual note; the new last cue then HALTs at its own
    # length. Special notes (key-off/cut/fade) are not notes here.
    last_cue = max(last_note_cue_index(pat_bin, n_cues, n_voices), keep_floor)
    if 0 <= last_cue < n_cues - 1:
        dropped = n_cues - 1 - last_cue
        n_cues = last_cue + 1
        cue_starts = cue_starts[:n_cues]
        cue_lens   = cue_lens[:n_cues]
        pat_bin    = pat_bin[:n_cues * n_voices * PATTERN_BYTES]
        vprint(f"  info: trimmed {dropped} trailing note-free cue(s)")

    # Looping. MIDI loop markers (loops/loope text, CC 110/111/116/117) ALWAYS
    # convert to a pattern jump; the --loop flag additionally loops a marker-less
    # MIDI start-to-end. Markers win when both are present.
    loop_jump = None
    song_end_row = cue_starts[-1] + cue_lens[-1]
    if song.loop_start_ft is not None:
        rs = (song.loop_start_ft - shift_ft) // speed
        re = (song.loop_end_ft   - shift_ft) // speed
        loop_src = "MIDI loop marker"
    elif args.loop:
        rs, re = 0, song_end_row
        loop_src = "--loop (whole song)"
    else:
        rs = re = None
    if rs is not None:
        rs = max(0, min(rs, song_end_row - 1))
        re = min(re, song_end_row)
        if re <= rs:
            warn('loop', f"  warning: {loop_src} loop region empty after clamping — not looping")
        else:
            pat_bin, cue_starts, cue_lens, loop_jump = _inject_loop(
                pat_bin, cue_starts, cue_lens, n_voices, rs, re)
            n_cues = len(cue_starts)
            how = "JMP cue jump" if loop_jump is not None else "in-pattern B jump"
            vprint(f"  loop: {loop_src} → rows [{rs}, {re}) via {how} "
                   f"({n_cues} cue(s) after loop trim)")

    n_pats = n_cues * n_voices
    if args.dedup_patterns:
        pat_bin, remap, n_unique = deduplicate_patterns(pat_bin, n_pats)
    else:
        # --no-dedup-patterns: keep one pattern per cue×voice cell, so no two
        # cues ever share a pattern and editing one leaves the others alone.
        remap, n_unique = {i: i for i in range(n_pats)}, n_pats
    # The cue-planning guard above counted cues BEFORE loop injection, which may
    # have split one; re-check now that the real pattern count is known.
    if n_unique > NUM_PATTERNS_MAX:
        sys.exit(f"error: song needs {n_unique} patterns > {NUM_PATTERNS_MAX} limit"
                 + ("" if args.dedup_patterns else " (drop --no-dedup-patterns)"))
    n_breaks = sum(1 for ft in song.timesig_ft
                   if 0 < (ft - shift_ft) // speed < total_rows)
    vprint(f"  patterns: {n_pats} → {n_unique} unique"
           + ("" if args.dedup_patterns else " (de-duplication off)")
           + f"; {n_cues} cue(s), {n_voices} voice(s), {total_rows} rows"
           + (f"; {n_breaks} time-signature break(s)" if n_breaks > 0 else ""))

    # ── Pattern names (pNam): "{track name} {bar}-{dup}" ──
    # allocate_voices lays columns out in per-part pools, so a column belongs to
    # one part and reads as a human-tracker label: the part's MIDI track name
    # (→ preset name → "Ch{n}"), the 1-based musical bar its cue starts on, and
    # the column's index among all columns sharing that display name (so a
    # polyphonic part's stacked columns stay distinct). Deduplicated patterns
    # take the name of their FIRST occurrence; fully-silent filler stays blank.
    def _voice_disp_name(v):
        ch = voice_part[v] if v < len(voice_part) else -1
        nm = song.track_names.get(ch) if (song.track_names and ch >= 0) else None
        if not nm and slot_name:
            nm = slot_name.get(voice_slot[v] if v < len(voice_slot) else 0)
        if not nm:
            nm = f"Ch{ch + 1}" if ch >= 0 else f"Voice{v + 1}"
        return nm.strip()
    disp_names = [_voice_disp_name(v) for v in range(n_voices)]
    voice_dup, dup_seen = [], {}
    for nm in disp_names:
        voice_dup.append(dup_seen.get(nm, 0))
        dup_seen[nm] = dup_seen.get(nm, 0) + 1
    empty_uidx = {u for u in range(n_unique) if _pattern_is_empty(pat_bin, u)}
    pattern_names = [''] * n_unique
    for ci in range(n_cues):
        bar = _bar_number_at(cue_starts[ci], song.timesig_ft, song.timesig,
                             shift_ft, speed, rpb)
        for v in range(n_voices):
            uidx = remap[ci * n_voices + v]
            if pattern_names[uidx] or uidx in empty_uidx:
                continue
            pattern_names[uidx] = f"{disp_names[v]} {bar}-{voice_dup[v]}"

    # 64-channel Taud mode kicks in only when the song ACTUALLY allocates 33+ voices
    # (which requires the user to raise --max-voices above 32). Cue width follows: 128
    # bytes / 64 channels vs the default 64 bytes / 32 channels (terranmon.txt §xHDR).
    is_64ch    = n_voices > NUM_VOICES
    cue_voices = MAX_VOICES if is_64ch else NUM_VOICES
    cue_size   = cue_voices * 2
    empty_cue  = EMPTY_CUE_64 if is_64ch else EMPTY_CUE
    if is_64ch:
        vprint(f"  64-channel mode: {n_voices} voices allocated (>32)")

    sheet = bytearray(empty_cue * n_cues)
    for ci in range(n_cues):
        pats = [remap[ci * n_voices + v] for v in range(n_voices)]
        if ci == n_cues - 1:
            # Loop back via a cue-level JMP when the loop is whole-cue clean; else
            # halt after this cue's own length (an in-pattern B jump, if any, fires
            # first, so the HALT is just the never-reached safety terminus).
            instr = loop_jump if loop_jump is not None \
                else cue_instruction_halt_at(cue_lens[ci])
        elif cue_lens[ci] < PATTERN_ROWS:
            instr = cue_instruction_len(cue_lens[ci])
        else:
            instr = CUE_INST_NOP
        sheet[ci*cue_size:(ci+1)*cue_size] = encode_cue(pats, instr, num_voices=cue_voices)

    # sMet beat divisions drive the tracker's row highlighting: primary = rows per
    # NOTATED beat (the time-sig denominator), secondary = rows per bar. Using the
    # denominator beat (not the rpb=rows-per-quarter) keeps the primary highlight a
    # divisor of the bar — e.g. 7/8 → 2 rows (eighth), bar 14: 14 % 2 == 0, aligned;
    # rpb=4 would drift (14 % 4 != 0). 4/4 → 4.
    i = bisect.bisect_right(song.timesig_ft, shift_ft) - 1
    _, init_dpow = song.timesig[i] if i >= 0 else (4, 2)
    beat_pri = max(1, round(rpb * 4 / (2 ** init_dpow)))
    title = song.title or os.path.splitext(os.path.basename(src_path))[0]

    cue_bytes, n_cues_stored = finalize_cue_sheet(sheet, num_voices=cue_voices)
    # Number the patterns lane by lane, as Microtone's Renumber does (item 253):
    # a part resting through a cue then plays nothing there instead of a blank.
    pat_bin, cue_bytes, n_unique, n_cues_stored, pattern_names = renumber_patterns_lane_major(
        pat_bin, cue_bytes, num_voices=cue_voices, pattern_names=pattern_names)

    return {
        'pat_comp':  compress_blob(pat_bin,      "pattern bin"),
        'cue_comp':  compress_blob(cue_bytes,    "cue sheet"),
        'n_cues':    n_cues_stored,
        'n_voices':  n_voices,
        'is_64ch':   is_64ch,
        'n_unique':  n_unique,
        'bpm0':      bpm0,
        'speed':     speed,
        'title':     title,
        'beat_pri':  max(1, min(255, beat_pri)),
        'beat_sec':  max(1, min(255, init_bar_rows)),
        'pattern_names': pattern_names,
    }


def make_song_entry(section: dict, song_off: int, args) -> bytes:
    """32-byte song-table row from a build_song_section() result."""
    return encode_song_entry(
        song_offset=song_off,
        num_voices=section['n_voices'],
        num_patterns=section['n_unique'],
        bpm_stored=section['bpm0'] - 25,   # 9-bit; encode_song_entry packs bit 8 into byte-8 bit 7
        tick_rate=section['speed'],
        # Declare CONCERT pitch, not the tracker default. This converter pins
        # MIDI key 60 to noteVal 0x5000 (see _sample_from_zone: the rootkey
        # shift goes into the detune), and key 60 is concert middle C — so the
        # rendered song really is at A4 = 440. The tracker default (C9 @ 8363)
        # would declare A4 = 439.53 Hz, ~1.87 cents flat, which was harmless
        # only while players ignored the tuning fields. They no longer do, so a
        # mis-declaration is now audible: it would drag the whole song flat.
        # A4 @ 440 is also the exact-identity pair (440 is representable and
        # 440/2**0.75 is the reference C4 bit-for-bit), so this renders
        # byte-identically to the pre-tuning output.
        base_note=0x5C00,
        base_freq=440.0,
        flags_byte=0x00,                          # linear pitch mode
        pat_bin_comp_size=len(section['pat_comp']),
        cue_sheet_comp_size=len(section['cue_comp']),
        global_vol=0xFF,
        mixing_vol=args.mixing_vol,
        num_cues=section['n_cues'],
    )


def make_song_meta(section: dict, index: int) -> dict:
    """sMet entry (Project Data 's' block) from a build_song_section() result."""
    return {'index': index, 'name': section['title'],
            'notation': 240,    # 24-TET (MIDI is 12-TET but 24 is harmless & cleaner pre-pitchbend transpose notation); 0 = raw/hex display
            'beat_pri': section['beat_pri'],
            'beat_sec': section['beat_sec']}


def build_sampleinst_blob(sf: SF2, pool: list, layer_insts: list,
                          meta_records: list, bpm0: int, args) -> bytes:
    """Render + compress the sample+instrument image. MUST run before any
    to_ixmp_dict() call, as it assigns each MonoSample's pool offset."""
    sampleinst_raw = build_sample_inst_bin(sf, pool, layer_insts, meta_records,
                                           args.fadeout, bpm0,
                                           force_synth_loop=args.force_synth_loop)
    assert is_image_size(len(sampleinst_raw))
    return compress_blob(sampleinst_raw, "sample+inst bin")


def build_inst_names(slot_name: dict, pool: list) -> tuple:
    """(instrument_names, sample_names) for INam / SNam.

    INam is slot-indexed (entry 0 = the unused slot 0). SNam is pool-ordered
    and 0-based: pool sample i is named at SNam[i] (the reader dedupes records
    by (ptr,len), sorts by ptr, and matches that list to SNam positionally)."""
    max_slot = max([0] + list(slot_name))
    inst_names = ['' for _ in range(max_slot + 1)]
    for s, nm in slot_name.items():
        inst_names[s] = nm
    smp_names = [ms.name for ms in pool]
    return inst_names, smp_names


def build_ixmp(layer_insts: list, bpm0: int, args) -> dict:
    """The Ixmp section recreating SF2 layering (instrument-id → patch dicts).
    Reads each MonoSample's pool offset, so build_sampleinst_blob() must run first."""
    ixmp = {}
    for ti in layer_insts:
        if not ti.usable:
            continue
        # A standalone instrument keeps the canonical in its base record only (skipped here,
        # the engine falls back to base for an unmatched note). A META LAYER also emits its
        # canonical as a (thin, no-override) Ixmp patch so the engine's resolvePatch covers
        # the layer's FULL coverage — an unmatched note then resolves to null and the engine
        # keeps that layer silent instead of sounding its canonical (the spurious meta-layer
        # fallback, e.g. a closed hi-hat firing under the open hi-hat). The thin canonical
        # patch carries the same sample + rect and defers envelopes to the base, so a note
        # that DOES match the canonical plays identically.
        # A STEREO canonical must be emitted even for a standalone instrument:
        # the base record has no room for channel 2, so without a patch the note
        # would play the left channel alone (item 90).
        emitted = ti.patches if ti.is_meta_layer else \
                  [p for p in ti.patches
                   if p is not ti.canonical or (p.ms.stereo and p.ms.data_r)]
        pl = [p.to_ixmp_dict(ti.canonical, bpm0, args.fadeout) for p in emitted]
        if pl:
            ixmp[ti.slot] = pl
    if ixmp:
        vprint(f"  ixmp: {sum(len(p) for p in ixmp.values())} patch(es) "
               f"across {len(ixmp)} instrument(s)")
    return ixmp


def taud_header(kind: int, num_songs: int, comp_size: int,
                is_64channel: bool = False) -> bytes:
    """32-byte container header with projOff left at zero (patched by
    finish_container when project data is present). `kind` is one of the
    TAUD_KIND_* constants; the version byte is `kind | TAUD_VERSION`, plus the
    xHDR bit (0x20) in 64-channel mode (terranmon.txt §xHDR)."""
    version_byte = (kind & 0xC0) | TAUD_VERSION | (XHDR_FLAG if is_64channel else 0)
    header = (TAUD_MAGIC
              + bytes([version_byte, num_songs & 0xFF])
              + struct.pack('<I', comp_size)
              + struct.pack('<I', 0)              # projOff, patched in finish_container
              + (SIGNATURE + b' ' * 14)[:14])
    assert len(header) == TAUD_HEADER_SIZE
    return header


def finish_container(kind: int, num_songs: int, comp_size: int,
                     body_parts: list, proj_data: bytes,
                     is_64channel: bool = False) -> bytes:
    """Concatenate header + body parts + optional project data, patching projOff."""
    out = bytearray(taud_header(kind, num_songs, comp_size, is_64channel))
    for part in body_parts:
        out += part
    if proj_data:
        proj_off = len(out)
        struct.pack_into('<I', out, 14, proj_off)
        out += proj_data
        vprint(f"  project data: {len(proj_data)} bytes @ {proj_off}")
    return bytes(out)


def assemble_taud(sf: SF2, song: Song, layer_insts: list, meta_records: list,
                  slot_name: dict, pool: list, args) -> bytes:
    """Full single-song .taud file: sample+inst image + song table + patterns."""
    section = build_song_section(song, args.speed, args.rpb, args.input, args,
                                 slot_name)
    compressed = build_sampleinst_blob(sf, pool, layer_insts, meta_records,
                                       section['bpm0'], args)
    comp_size  = len(compressed)

    song_off = TAUD_HEADER_SIZE + comp_size + TAUD_SONG_ENTRY
    entry    = make_song_entry(section, song_off, args)
    is_64ch  = section['is_64ch']

    # ── Project data: names + Ixmp (I/S) + song metadata (s) + project name (P) ──
    # 64-channel mode REQUIRES an xHDR section, so emit project data (at least xHDR)
    # even under --no-project-data.
    proj_data = b''
    if not args.no_project_data:
        inst_names, smp_names = build_inst_names(slot_name, pool)
        ixmp = build_ixmp(layer_insts, section['bpm0'], args)
        proj_data = build_project_data(
            project_name=section['title'],
            instrument_names=inst_names,
            sample_names=smp_names,
            pattern_names=section.get('pattern_names'),
            song_metadata=[make_song_meta(section, 0)],
            ixmp_patches=ixmp or None,
            is_64channel=is_64ch,
        )
    elif is_64ch:
        proj_data = build_project_data(is_64channel=True)

    return finish_container(TAUD_KIND_FULL, 1, comp_size,
                            [compressed, entry, section['pat_comp'],
                             section['cue_comp']], proj_data, is_64channel=is_64ch)


def assemble_tsii(sf: SF2, pool: list, layer_insts: list, meta_records: list,
                  slot_name: dict, bpm0: int, args) -> bytes:
    """Sample and Instrument Image (.tsii): the shared sample+instrument bank for
    a collection of .tpif pattern files (terranmon.txt:3342). numSongs = 0, no
    song table / patterns; project data carries only the I/S blocks
    (INam, SNam, Ixmp)."""
    compressed = build_sampleinst_blob(sf, pool, layer_insts, meta_records,
                                       bpm0, args)
    proj_data = b''
    if not args.no_project_data:
        inst_names, smp_names = build_inst_names(slot_name, pool)
        ixmp = build_ixmp(layer_insts, bpm0, args)
        proj_data = build_project_data(
            instrument_names=inst_names,
            sample_names=smp_names,
            ixmp_patches=ixmp or None,
        )
    return finish_container(TAUD_KIND_SAMPLEINST, 0, len(compressed),
                            [compressed], proj_data)


def assemble_tpif(sections: list, args) -> bytes:
    """Pattern Image (.tpif): song table + patterns only, sharing the instruments
    of a separately-loaded .tsii (terranmon.txt:3368). Sample+inst compSize = 0
    (section absent); project data carries only the p/s blocks (sMet here, no
    pattern names). `sections` is a list of build_song_section() results — one
    per song in the file."""
    n = len(sections)
    table = bytearray()
    blobs = bytearray()
    # Pattern/cue data follows the whole song table; each entry points at its blob.
    cursor = TAUD_HEADER_SIZE + n * TAUD_SONG_ENTRY
    for sec in sections:
        table += make_song_entry(sec, cursor, args)
        blobs += sec['pat_comp']
        blobs += sec['cue_comp']
        cursor += len(sec['pat_comp']) + len(sec['cue_comp'])

    # A .tpif is always built from a single section (directory mode → one per MIDI),
    # so its channel mode is that section's. `any` guards the general case; mixed-mode
    # sections in one file are not produced (their cue widths would already disagree).
    is_64ch = any(sec.get('is_64ch') for sec in sections)

    proj_data = b''
    if not args.no_project_data:
        metas = [make_song_meta(sec, i) for i, sec in enumerate(sections)]
        # pNam is a single project-wide table; it maps cleanly only for a
        # one-song file (directory mode builds one .tpif per MIDI), so emit
        # pattern names only then. Multi-song .tpif files omit them.
        pat_names = sections[0].get('pattern_names') if len(sections) == 1 else None
        proj_data = build_project_data(song_metadata=metas,
                                       pattern_names=pat_names,
                                       is_64channel=is_64ch)
    elif is_64ch:
        proj_data = build_project_data(is_64channel=True)

    return finish_container(TAUD_KIND_PATTERN, n, 0,
                            [bytes(table), bytes(blobs)], proj_data, is_64channel=is_64ch)


# ── Main ──────────────────────────────────────────────────────────────────────

def _realign_target(text: str):
    """--realign-tempo VALUE: 'auto', or the real tempo in BPM."""
    t = text.strip().lower()
    if t == 'auto':
        return t
    try:
        v = float(t)
    except ValueError:
        raise argparse.ArgumentTypeError(
            f"expected auto or a tempo in BPM, got {text!r}")
    if not (_REALIGN_BPM_LO / 2.0 <= v <= _REALIGN_BPM_HI * 2.0):
        raise argparse.ArgumentTypeError(
            f"tempo must be {_REALIGN_BPM_LO / 2.0:g}..{_REALIGN_BPM_HI * 2.0:g} BPM, got {v:g}")
    return v


def _quantise_grid(text: str):
    """--quantise GRID: 'auto', 'row', or a beat subdivision from QUANTISE_GRIDS."""
    t = text.strip().lower()
    if t in ('auto', 'row'):
        return t
    try:
        v = int(t)
    except ValueError:
        raise argparse.ArgumentTypeError(
            f"expected auto, row or one of {QUANTISE_GRIDS}, got {text!r}")
    if v not in QUANTISE_GRIDS:
        raise argparse.ArgumentTypeError(
            f"grid must be one of {QUANTISE_GRIDS} (or auto / row), got {v}")
    return v


def main():
    ap = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input',     help='Input .mid file, OR a directory of MIDIs '
                                      '(batch mode → shared .tsii + per-file .tpif)')
    ap.add_argument('soundfont', help='SoundFont 2 (.sf2) sample library, or a Taud '
                                      'Sound Archive (.tsar): then the output is a .tpif')
    ap.add_argument('--programs-json', default=None, dest='programs_json',
                    help='With a .tsar: where to list the programs the song plays '
                         '(default: output + .json)')
    ap.add_argument('output', nargs='?', default=None,
                    help='Output .taud (default: input stem + .taud). In directory '
                         'mode: output directory (default: the input directory)')
    ap.add_argument('--perc-force-mapping', nargs=2, type=int, default=None,
                    metavar=('BANK', 'INST'),
                    help='Force the percussion channel to this SF2 preset '
                         '(default: bank 128, channel program)')
    ap.add_argument('--rpb', type=int, default=None, choices=(2, 4, 8, 16, 32, 64),
                    help='Rows per beat (default: auto from time signatures + '
                         'onset analysis). Passing a value pins this axis and '
                         'auto-fits --speed')
    ap.add_argument('--speed', type=int, default=None,
                    help='Ticks per row, 1..15 (default: auto, see --rpb). '
                         'Passing a value pins this axis and auto-fits --rpb')
    ap.add_argument('--fadeout', type=int, default=None,
                    help='Fade every instrument out by this step (0..4095) as '
                         'its key is let go. By default a sound that holds has '
                         'its SF2 release in its volume envelope, and any other '
                         'a Volume Fadeout as long as its release takes to fall '
                         '20 dB')
    ap.add_argument('--max-voices', type=int, default=64,
                    help='Voice-column budget, 1..64 (default 64). NNA '
                         'background ghosts carry release/ring tails, so '
                         'few foreground voices are needed; songs exceeding '
                         'the budget release the oldest pedal-held or '
                         'soonest-ending note early. Setting >32 opts in to '
                         '64-channel Taud mode, but only takes effect when the '
                         'song ACTUALLY allocates 33+ voices')
    ap.add_argument('--max-layers', type=int, default=25,
                    help='Max simultaneous layers per note (default 25). Each SF2 '
                         'preset is split into this many disjoint layers; presets '
                         'needing >1 layer become a Metainstrument. 1 disables '
                         'layering (first-zone-wins, like the old behaviour). '
                         'Covers ~93%% of big-bank presets at 4, ~98%% at 5')
    ap.add_argument('--trim-unused-patches', action='store_true',
                    help='Keep only the Ixmp patches this song actually triggers, '
                         'dropping the rest of each preset\'s zone map (and the '
                         'samples only they used). OFF by default: the bank carries '
                         'the full zone map, so the instruments stay playable across '
                         'the whole keyboard after import and the editor decides what '
                         'to remove (Housekeeping > Cleanup instrument patches). Turn '
                         'it on for the smallest possible file, or when the untrimmed '
                         'pool overflows the 256 MB budget (which resamples EVERY sample '
                         'down, costing quality song-wide)')
    ap.add_argument('--bend-epsilon', type=float, default=4.0,
                    help='Pitch-bend simplification threshold in cents '
                         '(default 4.0); smaller = more faithful')
    ap.add_argument('--mixingvol', type=int, default=180, dest='mixing_vol',
                    metavar='0..255',
                    help='Song Mixingvol, 0..255 (default 180). Headroom for '
                         'the summed polyphony before the final mix clips')
    ap.add_argument('--drum-keyoff', action='store_true',
                    help='Emit KEY_OFF for percussion-channel notes too '
                         '(GM drums normally ignore note-off)')
    ap.add_argument('--loop', action='store_true',
                    help='Loop a non-looping MIDI start-to-end (replace the final '
                         'HALT with a jump back to the first cue). The loop-end is '
                         'rounded up to the next BAR LINE by default so the loop '
                         'seam stays on the beat (use --loop-at-eot to loop exactly '
                         'at End-of-Track instead). MIDIs that carry their own loop '
                         'markers (loops/loope text, or CC 110/111/116/117) are '
                         'ALWAYS looped at those points regardless of this flag')
    ap.add_argument('--loop-at-eot', action='store_true',
                    help='With --loop: loop precisely at End-of-Track instead of '
                         'rounding the loop-end up to a full bar (no effect without '
                         '--loop, or when the MIDI has its own loop markers)')
    ap.add_argument('--no-dedup-patterns', action='store_false',
                    dest='dedup_patterns', default=True,
                    help='Give every cue x voice cell its own pattern instead of '
                         'pooling byte-identical ones. By default a repeated bar '
                         '(and every silent column) is stored once and referenced '
                         'from each cue that uses it, which means editing one '
                         'occurrence in a tracker changes ALL of them. Pass this '
                         'flag when the import is a starting point for editing: '
                         'every cue becomes independent, at the cost of a bigger '
                         'pattern count (still capped at the 32767 limit)')
    ap.add_argument('--no-force-synth-loop', action='store_false',
                    dest='force_synth_loop', default=True,
                    help='Disable the default synth-loop behaviour. By default, '
                         'looped samples whose loop sits past the 65535-frame '
                         'cap even at 32 kHz (multi-second far-loop instruments, '
                         'e.g. Timbres of Heaven) have their real loop replaced '
                         'with a synthesized one at 32 kHz + a 10 s decay, instead '
                         'of muffling the whole sample down to fit — trading the '
                         'genuine sustain loop for full bandwidth. Pass this flag '
                         'to keep the genuine loop (and accept the muffling)')
    ap.add_argument('--stereo-samples', action='store_true',
                    help='Keep SF2 stereo sample pairs as genuine STEREO samples '
                         '(two pool spans joined by an Ixmp stereo patch) instead '
                         'of mixing them down to mono. Doubles the pool cost of '
                         'every stereo instrument, so a large bank may end up '
                         'resampled harder to fit the 256 MB budget')
    ap.add_argument('--realign-tempo', '--realign', nargs='?', const='auto',
                    default=None, type=_realign_target, metavar='BPM',
                    dest='realign_tempo',
                    help='Rewrite the timeline onto the grid of the tempo the '
                         'music is REALLY written in, for a MIDI whose declared '
                         'tempo does not describe its events (a beat that is 1.2 '
                         'or 1.35 quarter notes long, so nothing lines up with a '
                         'bar). Every tick and every tempo is scaled by the same '
                         'factor, which keeps the performance identical in real '
                         'time and makes the music\'s own beat one quarter note. '
                         'Give the real tempo in BPM if you know it; bare '
                         '--realign-tempo (or auto) infers it from the note '
                         'onsets and says what it chose. OFF by default. Nothing '
                         'is snapped to the new grid — add --quantise for that. '
                         'Auto leaves the file alone when the beat already is the '
                         'quarter note, or when the onsets sit on no grid at all')
    ap.add_argument('--quantise', '--quantize', nargs='?', const='auto',
                    default=None, type=_quantise_grid, metavar='GRID',
                    help='Snap notes onto a beat grid, both ends (OFF by default). '
                         'GRID is auto (the subdivision the onsets already use), '
                         'row (the Taud row grid), or one of '
                         + '/'.join(str(g) for g in QUANTISE_GRIDS)
                         + ' as a beat subdivision; bare --quantise means auto. '
                           'WARNING: this erases deliberate off-grid timing — '
                           'swing, flams, grace notes, humanised phrasing — '
                           'along with the mistakes. Onsets AND key-offs are '
                           'snapped, so a note lasts a whole number of grid '
                           'steps; anything shorter than half a step stays as '
                           'short as the grid can hold it')
    ap.add_argument('--quantise-strength', '--quantize-strength', type=int,
                    default=100, metavar='PCT', dest='quantise_strength',
                    help='How far --quantise moves each onset towards the grid, '
                         '0..100 (default 100 = onto it). Lower values tighten '
                         'sloppy timing while leaving a deliberate push or drag '
                         'audible')
    ap.add_argument('--no-project-data', action='store_true',
                    help='Omit the Project Data section — NOTE: this also '
                         'omits Ixmp, collapsing every instrument to its '
                         'canonical sample')
    ap.add_argument('-v', '--verbose', action='store_true')
    ap.add_argument('--warnings', action='store_true',
                    help='End with a line of JSON saying what of the song was lost')
    args = ap.parse_args()
    set_verbose(args.verbose)

    if args.speed is not None and not (1 <= args.speed <= 15):
        sys.exit("error: --speed must be 1..15")
    if not (1 <= args.max_voices <= MAX_VOICES):
        sys.exit("error: --max-voices must be 1..64")
    if not (1 <= args.max_layers <= 25):
        sys.exit("error: --max-layers must be 1..25")
    if not (0 <= args.mixing_vol <= 255):
        sys.exit("error: --mixingvol must be 0..255")
    if not (0 <= args.quantise_strength <= 100):
        sys.exit("error: --quantise-strength must be 0..100")

    # Not vprint: quantisation is the one option here that rewrites the
    # performance rather than the encoding of it, and somebody who passed it
    # without -v still has to be told what it costs.
    if args.quantise is not None:
        print("warning: --quantise snaps notes onto the beat grid, both ends. "
              "Deliberate off-grid timing — swing, flams, grace notes, "
              "humanised phrasing — is erased along with the mistakes. "
              "Lower --quantise-strength to tighten the timing without "
              "flattening it.", file=sys.stderr)

    if os.path.isdir(args.input):
        if tsar.is_tsar(args.soundfont):
            sys.exit("error: a directory of MIDIs is converted against a SoundFont, not an archive")
        run_directory(args)
    else:
        run_single(args)
    if args.warnings:
        print_warnings()


# ── Pipeline helpers (shared by single-file and directory modes) ───────────────

def load_sf2_verbose(path: str) -> SF2:
    vprint(f"parsing SF2 '{path}'…")
    sf = parse_sf2(path)
    vprint(f"  {len(sf.presets)} preset(s), {len(sf.shdrs)} sample header(s)")
    return sf


def load_midi_song(path: str, sf: SF2, args):
    """Parse one MIDI into a Song with its resolved Taud grid, then apply SF2
    exclusive-class percussion choking. Returns (song, rpb, speed), or None when
    the MIDI carries no playable notes."""
    vprint(f"parsing MIDI '{path}'…")
    division, merged, channel_names = parse_midi(path)

    # Tempo realignment — opt-in, and FIRST: it rewrites the tick timeline the
    # rest of this function measures, so auto_timing's subdivision analysis and
    # every tempo below must see the corrected grid rather than the declared one.
    if args.realign_tempo is not None:
        merged = realign_tempo(division, merged, args.realign_tempo)

    # Resolve the Taud grid (Tickspeed + RPB) before mapping ticks to fine-ticks.
    # A pinned --rpb/--speed fixes that axis; the rest is auto-fit.
    rpb, speed, timing_info = auto_timing(
        division, merged, args.rpb, args.speed, args.max_voices)
    vprint(f"  timing: rpb {rpb}, speed {speed} ({timing_info})")

    song = extract_song(division, merged, rpb, speed)
    song.track_names = channel_names
    vprint(f"  {len(song.notes)} note(s), {len(song.tempo_ft)} tempo event(s), "
           f"{len(song.timesig_ft)} time-signature event(s)")
    if not song.notes:
        return None

    # Timing quantisation (item 168) — opt-in, and deliberately AFTER the grid
    # has been chosen: auto_timing reads the RAW onsets, so the subdivision it
    # detects is the one the performance is aiming at rather than one this pass
    # has already imposed.
    if args.quantise is not None:
        denom = resolve_quantise_grid(args.quantise, division, merged, rpb)
        strength = max(0, min(100, args.quantise_strength)) / 100.0
        moved, worst, mean, trimmed, collapsed = quantise_notes(
            song, rpb, speed, denom, strength)
        vprint(f"  quantise: 1/{denom} of a beat at {round(strength * 100)}% — "
               f"{moved}/{2 * len(song.notes)} note end(s) moved, mean {mean:.1f} / "
               f"max {worst} fine-tick(s)")
        if trimmed or collapsed:
            vprint(f"  quantise: {trimmed} accidental overlap(s) trimmed, "
                   f"{collapsed} note(s) collapsed onto another strike of the "
                   f"same key")

    # SF2 exclusiveClass percussion choking (closed hi-hat silences open hi-hat, etc.).
    if isinstance(sf, TsarSoundfont):
        sf.apply_exclusive_class(song, args.perc_force_mapping)
        sf.assign_note_volumes(song, args.perc_force_mapping)
    else:
        apply_exclusive_class(song, sf, args.perc_force_mapping)
        assign_note_volumes(song, sf, args.perc_force_mapping)
    return song, rpb, speed


def collect_triggers(song: Song, slot_keys: list, seen_keys: set,
                     triggers: dict) -> None:
    """Append this song's presets (first-use order) to slot_keys and merge its
    trigger (noteVal-with-initial-bend, note volume) histogram into `triggers`. The keys
    match exactly what the patterns will carry, so layer trimming sees precisely
    what the engine matches at runtime."""
    for n in song.notes:
        if n.inst_key not in seen_keys:
            seen_keys.add(n.inst_key)
            slot_keys.append(n.inst_key)
        t = triggers.setdefault(n.inst_key, {})
        k = (key_to_noteval(n.key + n.bend0), n.vol8)
        t[k] = t.get(k, 0) + 1


def allocate_slots(presets: dict, slot_keys: list):
    """Assign instrument-bin slots across `slot_keys`.

    Two bins (terranmon.txt:2036-2044): the directly-addressable bin $01..$FF (255
    slots) holds everything a pattern cell references — single-layer presets and the
    Metainstrument slot of a multi-layer preset; the auxiliary bin $100..$3FF (768
    slots, exposed in-hardware through a 3-way banked window) holds the layer
    SUBINSTRUMENTS of multi-layer presets, which are reachable only through their
    Metainstrument's layer table (never a pattern cell). So a meta at e.g. $01 with 10
    layers puts those layers at $100..$109 and the meta at $01. Metainstruments
    themselves are NEVER allocated in the aux bin.

    Returns (layer_insts, meta_records, slot_name, note_slot)."""
    next_norm   = 1          # directly-addressable bin $01..$FF
    next_aux    = 0x100      # auxiliary bin $100..$3FF (layer subinstruments)
    layer_insts = []         # all normal instruments, .slot assigned
    meta_records = []        # (meta_slot, name, [(layer_slot, bbox_rect)])
    slot_name   = {}         # slot → display name
    note_slot   = {}         # inst_key → slot a note triggers (0 = unplayable)
    for ik in slot_keys:
        name, layers = presets[ik]
        if not layers:
            note_slot[ik] = 0
            continue
        if len(layers) == 1:
            # Single layer: a plain instrument the pattern references directly.
            if next_norm > 255:
                warn('noRoom', f"  warning: $01..$FF budget exhausted — preset '{name}' dropped", name)
                note_slot[ik] = 0
                continue
            ti = layers[0]
            ti.slot = next_norm; next_norm += 1
            ti.is_meta_layer = False
            layer_insts.append(ti)
            slot_name[ti.slot] = name
            note_slot[ik] = ti.slot
        else:
            # Multi-layer: the Metainstrument goes in the directly-addressable bin;
            # its layer subinstruments go in the auxiliary bin.
            if next_norm > 255 or next_aux + len(layers) - 1 > 0x3FF:
                warn('noRoom', f"  warning: instrument budget exhausted — preset '{name}' dropped", name)
                note_slot[ik] = 0
                continue
            meta_slot = next_norm; next_norm += 1
            for li, ti in enumerate(layers):
                ti.slot = next_aux; next_aux += 1
                ti.is_meta_layer = True     # emit canonical into Ixmp too (strict layering)
                layer_insts.append(ti)
                slot_name[ti.slot] = f"{name} L{li}"
            meta_records.append((meta_slot, name,
                                 [(ti.slot, _layer_bbox(ti)) for ti in layers]))
            slot_name[meta_slot] = name
            note_slot[ik] = meta_slot
    vprint(f"  slots: {next_norm - 1} in $01..$FF, {next_aux - 0x100} in aux $100..$3FF — "
           f"{len(layer_insts)} instrument(s), {len(meta_records)} Metainstrument(s)")
    return layer_insts, meta_records, slot_name, note_slot


def tag_notes(song: Song, note_slot: dict) -> bool:
    """Tag each note with its trigger slot and drop the unresolvable ones. Returns
    True when the song keeps at least one note."""
    unplayable = 0
    for n in song.notes:
        n.slot = note_slot.get(n.inst_key, 0)
        if n.slot == 0:
            unplayable += 1
    if unplayable:
        vprint(f"  warning: {unplayable} note(s) dropped (unresolvable preset)")
    song.notes = [n for n in song.notes if n.slot > 0]
    return bool(song.notes)


def note_zones(layer_insts: list, meta_records: list) -> dict:
    """Song.zones of an instrument set built from a SoundFont."""
    def sound(p):
        return (128 if p.pan8 == IXMP_PAN_NO_OVERRIDE else p.pan8), id(p.ms), p.detune
    of = {ti.slot: [([(*p.rect, sound(p)) for p in ti.patches if ti.is_meta_layer or p is not ti.canonical],
                     sound(ti.canonical))] for ti in layer_insts if ti.usable}
    for slot, _name, layers in meta_records:
        of[slot] = [x for layer, _bbox in layers for x in of.get(layer, ())]
    return of


def build_pool(layer_insts: list) -> list:
    """Pool = every sample referenced by a kept patch (canonical included), in
    deterministic first-reference order. Everything else is trimmed."""
    pool = []
    seen = set()
    for ti in layer_insts:
        for p in ti.patches:
            if id(p.ms) not in seen:
                seen.add(id(p.ms))
                pool.append(p.ms)
    return pool


def find_midi_files(dir_path: str) -> list:
    """Top-level .mid / .midi files in `dir_path`, sorted for deterministic order."""
    out = []
    for name in sorted(os.listdir(dir_path)):
        full = os.path.join(dir_path, name)
        if (os.path.isfile(full)
                and os.path.splitext(name)[1].lower() in ('.mid', '.midi')):
            out.append(full)
    return out


# ── Conversion entry points ────────────────────────────────────────────────────

class TsarSoundfont:
    """A Taud Sound Archive standing where the SoundFont stands: its programs
    found by MIDI address with resolve_preset's candidates, and each one's IMid
    section (TAUD_SOUND_ARCHIVE.md §7.5) — the velocity curves and exclusive
    classes the SoundFont conversion that made it read from the preset — used
    as assign_note_volumes and apply_exclusive_class use the preset's zones."""

    def __init__(self, path: str):
        self.arc = tsar.TsarReader(path)
        self.by_addr = {}
        for p in self.arc.programs:
            if p.bank != tsar.NO_BANK and p.program != tsar.NO_PROGRAM:
                self.by_addr.setdefault((p.bank, p.program), p.index)
        self._midi = {}
        self._default = _vel_axis(_DEFAULT_VEL2ATT_MODS).fwd

    def resolve(self, inst_key, perc_force):
        """resolve_preset's candidates, over the archive's MIDI addresses.
        -> program number, or None."""
        if inst_key[0] == 'd':
            prog = inst_key[1]
            cands = ([tuple(perc_force)] if perc_force is not None else []) + [(128, prog), (128, 0)]
        else:
            _, bank, prog = inst_key
            cands = [(bank, prog), (0, prog)]
        for c in cands:
            if c in self.by_addr:
                return self.by_addr[c]
        prog = inst_key[1] if inst_key[0] == 'd' else inst_key[2]
        for (b, p) in sorted(self.by_addr):
            if p == prog:
                return self.by_addr[(b, p)]
        return None

    def midi(self, idx):
        m = self._midi.get(idx)
        if m is None:
            m = self._midi[idx] = self.arc.midi_map(idx) or ([self._default], [0] * 128, [])
        return m

    def zones(self, idx) -> list:
        """Song.zones of program `idx`."""
        prog = self.arc.read_program(idx)
        of = {}
        for fcc, payload in prog['sections']:
            if fcc == b'Ixmp':
                of = ixmp_rects(payload)
        records = prog['records']

        def layer(slot):
            r = records[slot]
            pan = r[177] if r[17] & ENV_USE_PAN else 128
            return ([(*x[:4], (pan if x[4][0] == IXMP_PAN_NO_OVERRIDE else x[4][0], *x[4][1:])) for x in of.get(slot, ())],
                    (pan, *struct.unpack_from('<I', r, 0), *struct.unpack_from('<h', r, 184)))
        rec = records.get(1)
        if rec is None or rec[2:4] != b'\xff\xff':  # not a Metainstrument
            return [layer(1)] if rec else []
        entries = (rec[4 + 10 * k:14 + 10 * k] for k in range(rec[1]))
        return [layer(s) for s in (e[0] | (e[8] >> 6) << 8 for e in entries) if s in records]

    def assign_note_volumes(self, song, perc_force) -> None:
        for n in song.notes:
            idx = self.resolve(n.inst_key, perc_force)
            curves, key_curve, _ = self.midi(idx) if idx is not None else ([self._default], [0] * 128, [])
            curve = curves[key_curve[max(0, min(127, n.key))]]
            n.vol8 = curve[max(1, min(127, n.vel))]

    def apply_exclusive_class(self, song, perc_force) -> None:
        def excl_of(n):
            if not n.drum:
                return 0
            idx = self.resolve(n.inst_key, perc_force)
            if idx is None:
                return 0
            for kl, kh, vl, vh, cls in self.midi(idx)[2]:
                if kl <= n.key <= kh and vl <= n.vel <= vh:
                    return cls
            return 0
        groups = {}
        for n in song.notes:
            c = excl_of(n)
            if c:
                groups.setdefault((n.ch, n.inst_key, c), []).append(n)
        for notes in groups.values():      # as apply_exclusive_class serialises them
            notes.sort(key=lambda n: n.start_ft)
            for i, n in enumerate(notes):
                for j in range(i + 1, len(notes)):
                    if notes[j].start_ft > n.start_ft:
                        n.excl_cut_ft = notes[j].start_ft
                        break


def run_single_tsar(args) -> None:
    """Single MIDI through a .tsar → the song as a .tpif + the programs it
    plays, in slot order (see the module docstring)."""
    if args.output is None:
        args.output = os.path.splitext(args.input)[0] + '.tpif'
    vprint(f"reading archive '{args.soundfont}'…")
    src = TsarSoundfont(args.soundfont)
    vprint(f"  {len(src.arc.programs)} program(s), {len(src.arc.samples)} sample(s)")
    loaded = load_midi_song(args.input, src, args)
    if loaded is None:
        sys.exit("error: MIDI contains no playable notes")
    song, args.rpb, args.speed = loaded
    programs, note_slot, slot_name = [], {}, {}
    for n in song.notes:
        if n.inst_key in note_slot:
            continue
        idx = src.resolve(n.inst_key, args.perc_force_mapping)
        if idx is None:
            warn('presets', f"  warning: no program for {n.inst_key!r} — its notes are dropped", preset_address(n.inst_key))
            note_slot[n.inst_key] = 0
            continue
        if idx not in programs:
            if len(programs) >= 255:
                warn('noRoom', f"  warning: $01..$FF budget exhausted — {src.arc.programs[idx].name} dropped",
                     src.arc.programs[idx].name)
                note_slot[n.inst_key] = 0
                continue
            programs.append(idx)
            slot_name[len(programs)] = src.arc.programs[idx].name
        note_slot[n.inst_key] = programs.index(idx) + 1
    vprint(f"  {len(programs)} program(s) in use")
    if not tag_notes(song, note_slot):
        sys.exit("error: no notes survived preset resolution")
    song.zones = {slot: src.zones(programs[slot - 1]) for slot in {n.slot for n in song.notes}}
    section = build_song_section(song, args.speed, args.rpb, args.input, args, slot_name)
    tpif = assemble_tpif([section], args)
    with open(args.output, 'wb') as f:
        f.write(tpif)
    with open(args.programs_json or args.output + '.json', 'w') as f:
        json.dump({'programs': programs, 'bpm': section['bpm0']}, f)
    print(f"wrote {len(tpif)} bytes to '{args.output}' ({len(programs)} programs)")


def run_single(args) -> None:
    """Single MIDI → one self-contained .taud."""
    if tsar.is_tsar(args.soundfont):
        return run_single_tsar(args)
    if args.output is None:
        args.output = os.path.splitext(args.input)[0] + '.taud'

    sf = load_sf2_verbose(args.soundfont)
    loaded = load_midi_song(args.input, sf, args)
    if loaded is None:
        sys.exit("error: MIDI contains no playable notes")
    song, args.rpb, args.speed = loaded

    slot_keys, seen_keys, triggers = [], set(), {}
    collect_triggers(song, slot_keys, seen_keys, triggers)
    vprint(f"  {len(slot_keys)} preset(s) in use")

    registry = {}
    presets = build_presets(sf, slot_keys, triggers, args.perc_force_mapping,
                            registry, args.max_layers, args.trim_unused_patches,
                            getattr(args, 'stereo_samples', False))
    layer_insts, meta_records, slot_name, note_slot = allocate_slots(
        presets, slot_keys)

    if not tag_notes(song, note_slot):
        sys.exit("error: no notes survived preset resolution")
    song.zones = note_zones(layer_insts, meta_records)
    pool = build_pool(layer_insts)

    taud = assemble_taud(sf, song, layer_insts, meta_records, slot_name, pool, args)
    sf.close()

    with open(args.output, 'wb') as f:
        f.write(taud)
    print(f"wrote {len(taud)} bytes to '{args.output}'")


def run_directory(args) -> None:
    """Directory of MIDIs → one shared .tsii (sample+instrument bank spanning the
    union of every song) + one .tpif per MIDI (patterns only). terranmon.txt:3342."""
    out_dir = args.output or args.input
    midis = find_midi_files(args.input)
    if not midis:
        sys.exit(f"error: no .mid/.midi files in directory '{args.input}'")
    os.makedirs(out_dir, exist_ok=True)
    vprint(f"directory mode: {len(midis)} MIDI file(s) → shared .tsii + per-file .tpif")

    sf = load_sf2_verbose(args.soundfont)

    # Phase 1: parse every MIDI, aggregating the preset/trigger universe so the
    # shared instrument bank covers the union of all songs.
    jobs = []     # (path, song, rpb, speed) for files with playable notes
    slot_keys, seen_keys, triggers = [], set(), {}
    for path in midis:
        loaded = load_midi_song(path, sf, args)
        if loaded is None:
            vprint(f"  warning: '{os.path.basename(path)}' has no playable notes — skipped")
            continue
        song, rpb, speed = loaded
        collect_triggers(song, slot_keys, seen_keys, triggers)
        jobs.append((path, song, rpb, speed))
    if not jobs:
        sys.exit("error: no MIDI file produced playable notes")
    vprint(f"  {len(slot_keys)} preset(s) across {len(jobs)} song(s)")

    # Phase 2: build the one shared instrument set for the whole union.
    registry = {}
    presets = build_presets(sf, slot_keys, triggers, args.perc_force_mapping,
                            registry, args.max_layers, args.trim_unused_patches,
                            getattr(args, 'stereo_samples', False))
    layer_insts, meta_records, slot_name, note_slot = allocate_slots(
        presets, slot_keys)

    # Phase 3: per song — tag notes against the shared slots, build the pattern
    # section, and write its .tpif. (Independent of the sample+inst image below.)
    sections = []
    for path, song, rpb, speed in jobs:
        stem = os.path.splitext(os.path.basename(path))[0]
        vprint(f"building '{stem}'…")
        if not tag_notes(song, note_slot):
            vprint(f"  warning: '{stem}' lost all notes to preset resolution — skipped")
            continue
        song.zones = note_zones(layer_insts, meta_records)
        section = build_song_section(song, speed, rpb, path, args, slot_name)
        tpif = assemble_tpif([section], args)
        out_path = os.path.join(out_dir, stem + '.tpif')
        with open(out_path, 'wb') as f:
            f.write(tpif)
        print(f"wrote {len(tpif)} bytes to '{out_path}'")
        sections.append(section)
    if not sections:
        sys.exit("error: no song survived preset resolution")

    # Phase 4: the shared .tsii. Its fadeouts encode SF2 release times in seconds,
    # but the engine fades per song-tick (rate ∝ BPM), so one image matches only one
    # tempo exactly — target the mean of the songs' initial BPMs (override per-step
    # with --fadeout). build_pool / build_sampleinst_blob run last because they
    # assign the sample offsets the .tsii's Ixmp reads.
    pool = build_pool(layer_insts)
    ref_bpm0 = round(sum(s['bpm0'] for s in sections) / len(sections))
    vprint(f"building shared .tsii (reference BPM {ref_bpm0})…")
    tsii = assemble_tsii(sf, pool, layer_insts, meta_records, slot_name,
                         ref_bpm0, args)
    sf.close()

    sf_stem = os.path.splitext(os.path.basename(args.soundfont))[0]
    tsii_path = os.path.join(out_dir, sf_stem + '.tsii')
    with open(tsii_path, 'wb') as f:
        f.write(tsii)
    print(f"wrote {len(tsii)} bytes to '{tsii_path}'")


if __name__ == '__main__':
    main()
