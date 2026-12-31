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
      OPL channel as ST3 drives the chip (see "AdLib instruments" below).  So
      do the drums, in a file of ST3's own (`drum_records`, ST3Drum); type 3, the
      bass drum, is silent there too.

How it converts:
    The song is PLAYED, row by row in the order Scream Tracker plays it, one
    model of ST3's channel a lane (ST3Channel, checked against ST3.EXE 3.21),
    and every Taud cell says what the lane needs to be where the channel is
    (TAUD_CONVERSION_NOTES.md §3 has the rules and their reasons). So a
    parameter of $00 needs no memory of Taud's, slides are exact in periods,
    and a pattern played in two places is written for each.
    What an ST3 file means, another tracker's S3M may not: S3MRules reads who
    saved it.
    Jumps, breaks and pattern loops that Taud would follow otherwise are laid
    out in the order they are played (flow_screamtracker).

AdLib instruments, as ST3.EXE 3.21 plays them (read at cs:4BEB…4F60 and
recorded, 2026-12-30). A file of OpenMPT's or another later tracker's goes by
OpenMPT's own rules where the two differ (`S3MRules.st3`):
    - The instrument record's bytes 0x10…0x1B are the patch: D00…D0B, the
      modulator then the carrier for registers 0x20, 0x40, 0x60, 0x80 and 0xE0,
      then 0xC0 (cs:4BEB).  Only the low 16 bits of C2SPD count, and 999 or less
      reads as 8363 (cs:4C88).  OpenMPT: 0 as 8363, below 1024 as 1024.
    - The chip is played flat: `ST3_OPL_PITCH`.
    - Volume reaches the chip as total level: `63 − (63 − TL)·(v+1)/64` on the
      carrier (cs:4F22) — so volume 32 is 23 dB down, not 6, and volume 0 is
      47 dB down, not silence.  A volume SET and the default volume are
      converted on that curve (`opl_volume`); a volume SLIDE stays a linear
      slide, which is where the conversion is approximate.
    - `^^^` keys the channel off (cs:4EB7), where a sample is cut. SCx is
      nothing: it stops a sample (cs:435A).
    - No global volume reaches it, header's or V's (ST3Channel._take_volume).
    - An AdLib channel (types 16…29) is centred, whatever the panning table
      says: the chip has one output.
    - Loudness against the samples is this compiler's own setting,
      `OPL_LEVEL_OCTET`: in ST3 it is the sound card's mixer that decides it.
"""

import argparse
import copy
import math
import struct
import sys

from taud_common import (
    copy_cells,
    TUNING_C9, TUNING_ST3,
    dnv_from_volume64,
    set_verbose, vprint, warn, print_warnings,
    TAUD_MAGIC, TAUD_VERSION, TAUD_HEADER_SIZE, TAUD_SONG_ENTRY,
    INSTBIN_SIZE, SAMPLE_POOL_MAX, pool_size_for, is_image_size,
    PATTERN_ROWS, NUM_PATTERNS_MAX, NUM_CUES, CUE_SIZE, NUM_VOICES,
    NOTE_NOP, NOTE_KEYOFF, NOTE_CUT, NOTE_FASTFADE, TAUD_C4,
    TOP_NONE, TOP_A, TOP_B, TOP_C, TOP_D, TOP_G, TOP_H, TOP_I,
    TOP_J, TOP_K, TOP_L, TOP_M, TOP_N, TOP_O, TOP_Q, TOP_R, TOP_S, TOP_T, TOP_U, TOP_V, TOP_W, TOP_Y,
    SEL_UP, SEL_DOWN, SEL_SET, SEL_FINE,
    TOP_CARET, COL_EMPTY, INST_VOLENV8, VOL_MAX, vcol_set, vcol_slide, vcol_fine64, vol_from64, vol_from_unit,
    pcol_set, pcol_fine, note_pitch, half_up,
    LaneCell, pack_lane, TaudLane, looped_rows, settle_glides, settle_roll_volumes, taud_roll, lfo_speed_byte, period_depth, wave_beside, add_arpeggio, it_panbrello_arg,
    global_slide_args,
    flow_screamtracker, flow_taud, follow_flow,
    cue_instruction_len, cue_instruction_halt_at,
    LFO_SINE, LFO_RAMP_DOWN, LFO_RANDOM, LFO_SQUARE_DOWN, LFO_HALF, lfo_s_arg,
    LFO_RAMP_UP, LFO_SQUARE_UP,
    EFF_A, EFF_B, EFF_C, EFF_D, EFF_E, EFF_F, EFF_G, EFF_H, EFF_I, EFF_J,
    EFF_K, EFF_L, EFF_M, EFF_N, EFF_O, EFF_P, EFF_Q, EFF_R, EFF_S, EFF_T,
    EFF_U, EFF_V, EFF_W, EFF_X, EFF_Y,
    resample_linear, rescale_offset_effects_per_slot, encode_cue, deduplicate_patterns,
    loop_resample_ratio, scale_loop, guard_loop,
    finalize_cue_sheet, set_cue_instruction, CUE_INST_HALT,
    normalise_sample, encode_song_entry, compress_blob,
    build_project_data, detect_subsongs, order_edges,
    OPL_KIND_2OP, OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TOM, OPL_KIND_TC, OPL_KIND_HH,
    opl_block, build_opl_record, tracker_opl_gain,
    renumber_patterns_lane_major,
)


# ── S3M constants ────────────────────────────────────────────────────────────

S3M_MAGIC        = b"SCRM"
S3M_TYPE_PCM     = 1
S3M_TYPE_ADMEL   = 2     # an AdLib melody instrument
S3M_TYPE_DRUMS   = range(4, 8)      # snare, tom, cymbal, hi-hat (3, the bass drum, no channel of ST3's takes)
S3M_NOTE_EMPTY   = 0xFF
S3M_NOTE_OFF     = 0xFE
S3M_ORDER_SKIP   = 0xFE
S3M_ORDER_END    = 0xFF

SIGNATURE        = b"s3m2taud/TSVM "    # 14 bytes

# ── AdLib instruments ───────────────────────────────────────────────────────

#: How far an OPL voice sits under a sample, as the record's initial attenuation
#: octet (TAUD_FILE_FORMAT §7.10): a full-volume AdLib sine comes out 5.4 dB
#: under a full-scale square sample, both centred.  A setting of ours, not
#: ST3's: there the card mixes its two outputs as its own mixer is set.
OPL_LEVEL_OCTET = 140      # −2.375 dB

#: How far below its samples ST3 plays the chip.  cs:4E5F…4EA5 makes the F-number
#: `hz × 2 ÷ 2^block × 1024 ÷ 3125`, cut down, which on a chip of 49716 Hz is
#: 11.7 cents flat, and up to 3 more for what is cut.  Recorded: C-4 at C2SPD
#: 8363 is 259.44 Hz, and 9 to 14.5 cents flat over four octaves.
ST3_OPL_PITCH = (2 * 1024 / 3125 * 49716 / 2 ** 20) / (440 * 2 ** (-9 / 12) / 8363)


def opl_gain(inst, vol: int) -> float:
    """Volume 0…64 on an AdLib channel → the linear gain the chip makes of it."""
    return tracker_opl_gain(vol, opl_carrier_tl(inst), inst.st3)


def opl_volume(inst, vol: int) -> int:
    """`opl_gain` on the wide cell's linear volume axis, 0…255."""
    return vol_from_unit(opl_gain(inst, vol))


def opl_carrier_tl(inst) -> int:
    """The total level the volume scales: the carrier's (D03)."""
    return inst.opl[3] & 63


def _opl_record(inst, block: bytes, gain: float, drum: bool = False) -> bytearray:
    rec = bytearray(build_opl_record(
        block, rate=min(half_up(inst.c2spd * (ST3_OPL_PITCH if inst.st3 else 1)), 0xFFFF), nna=1,
        percussion=drum, note_volume=round(255 * gain)))
    rec[251] = OPL_LEVEL_OCTET if OPL_LEVEL_OCTET != 159 else 0
    return rec


def opl_operators(inst) -> tuple:
    """The modulator's five registers and the carrier's (D00…D09)."""
    d = inst.opl
    return (d[0], d[2], d[4], d[6], d[8]), (d[1], d[3], d[5], d[7], d[9])


def opl_record(inst, ops: tuple = None, wiring: int = None) -> bytes:
    """An AdLib instrument as a Taud OPL instrument (TAUD_FILE_FORMAT §7.8), or
    with other registers than its own (ST3Chip)."""
    wiring = inst.opl[10] if wiring is None else wiring
    block = opl_block(OPL_KIND_2OP, ops or opl_operators(inst), feedback=(wiring >> 1) & 7, cnt_a=wiring & 1)
    return bytes(_opl_record(inst, block, 1 if inst.itype in S3M_TYPE_DRUMS else opl_gain(inst, inst.volume)))


# ── AdLib drums ─────────────────────────────────────────────────────────────

#: ST3's drum channels by type: Taud's kind of OPL instrument, the type of
#: instrument the channel takes (cs:4852 sends 25 the way of the melody channels,
#: cs:4D5C and ds:0A54 the others), the channel of the chip it is on (ds:20D8).
ST3_DRUMS = {25: (OPL_KIND_BD, S3M_TYPE_ADMEL, 6), 26: (OPL_KIND_SD, 4, 7), 27: (OPL_KIND_TOM, 5, 8),
             28: (OPL_KIND_TC, 6, 8), 29: (OPL_KIND_HH, 7, 7)}
ST3_DRUM_OF_TYPE = {takes: kind for kind, takes, _ in ST3_DRUMS.values() if takes in S3M_TYPE_DRUMS}
#: What stays audible when the rhythm mode goes off: the operators that are a
#: melody channel's carrier. The tom and the hi-hat are modulators there.
ST3_DRUMS_THAT_RING = (OPL_KIND_BD, OPL_KIND_SD, OPL_KIND_TC)
#: An operator nothing has been loaded into (cs:0892), or that is not struck.
OPL_SILENT = (0, 63, 0, 0, 0)
#: How loud the tone behind a snare's or a cymbal's noise is let in on the first
#: tick, of 255: no envelope can start it at once on the second, and this much
#: under the noise is nearest to the recordings through the change.
ST3_RING_WAITS_AT = 150


def _switched_envelope(rec: bytearray, first: int, after: int) -> bytes:
    """A volume envelope at `first` for the note's first tick and at `after` from
    the second on: a node nearer than any tick is long is passed on the next one,
    whatever the tempo (engine spec §7.1)."""
    rec[21:25] = bytes((first, 1, after, 0))
    struct.pack_into('<H', rec, 15, 0x2000)         # present, no loop
    return bytes(rec)


def _quick_off(op: tuple) -> tuple:
    """An operator that sounds as it does for the length of a tick and is gone
    within 3 ms of its key going up: release rate 15. An operator that does not
    sustain falls at its release rate under a held key as well, so one that would
    get there within the tick is given the one decay rate that ends nearest."""
    am, level, attack, hold, wave = op
    decay, sustain, release = attack & 15, hold >> 4, hold & 15
    falls = lambda rate: 96 / 39281 * 2 ** (rate - 1) if rate else 0    # dB a ms (Yamaha's table, by the rate alone)
    if not am & 0x20 and falls(decay) * 20 > 3 * sustain:
        there = 3 * sustain / falls(decay)
        drop = 3 * sustain + (20 - there) * falls(release)              # (a tick at 125 BPM)
        decay, sustain = min(range(16), key=lambda r: abs(falls(r) * 20 - drop)), 15
    return am | 0x20, level, attack & 0xF0 | decay, sustain << 4 | 15, wave


def drum_records(inst, kind: int, ops: tuple, wiring: int, partner_mult: int, partner_detune: float) -> list:
    """What a drum channel of ST3's sounds with the registers `ops` and `wiring`
    ($C0), as Taud records.

    ST3 clears the chip's rhythm register on every tick (cs:4E14) and strikes
    after that (cs:500A), so a drum's key is down for ONE tick, and from the next
    tick on the operators are a melody channel's again: at half the level, let go,
    and without the noise. A snare and a cymbal are the carrier there and ring on as
    a plain tone, a bass drum as its two operators; a tom and a hi-hat are the
    modulator and are gone. (Read in the chip's registers and recorded.)

    So a drum that rings is two instruments, let go a tick after the strike
    (ST3Drum): the melody channel, and what makes a drum of it for that tick. The
    bass drum is twice as loud, so that is the same two operators once more. In
    that order: the first layer is the lane's own voice, which the next strike has
    to find. A snare's or a cymbal's `ops` are its own operator and its modulator
    once it rings: the hi-hat's or the tom's, if that was struck with it."""
    pair = dict(feedback=(wiring >> 1) & 7, cnt_a=wiring & 1)

    def record(kind, ops, **more):
        return _opl_record(inst, opl_block(kind, ops, **more), 1, True)
    if len(ops) == 1:
        return [bytes(record(kind, ops, partner_mult=partner_mult, partner_detune=partner_detune))]
    if kind == OPL_KIND_BD:
        heard = [ops[0] if not wiring & 1 else _quick_off(ops[0]), _quick_off(ops[1])]
        return [bytes(record(OPL_KIND_2OP, ops, **pair)), bytes(record(OPL_KIND_2OP, heard, **pair))]
    rings = (ops[1], ops[0]) if kind in ST3_DRUMS_THAT_RING else ops        # a hi-hat and a tom ARE the modulator
    return [_switched_envelope(record(OPL_KIND_2OP, rings, **pair), ST3_RING_WAITS_AT, 255),
            bytes(record(kind, [_quick_off(ops[0])], partner_mult=partner_mult, partner_detune=partner_detune))]


def layered_record(slots: list) -> bytes:
    """A layered drum of whole instruments at unity (TAUD_FILE_FORMAT §7.5)."""
    rec = bytes((0x02, len(slots), 0xFF, 0xFF)) + b''.join(
        struct.pack('<BBhHHBB', slot & 0xFF, 159, 0, 0, 0xFFFF, slot >> 8 << 6, 63) for slot in slots)
    return rec.ljust(256, b'\0')


class ST3Song:
    """What the channels of a song have in common."""

    def __init__(self, instruments: list):
        self.instruments = instruments
        self.slots = {}         # (S3M slot, kind, operators, wiring, partner's multiplier, its detune) → Taud slot
        self.begin(64)

    def begin(self, volume: int, lanes: bool = False) -> None:
        """The song from its top, at the header's `volume`; `lanes`: each lane
        says its own share of it (ST3Channel.loudness)."""
        self.volume = self.volume_next = volume         # before the row's V and after it
        self.lanes = lanes
        self.adlib = False      # [8A3]: the chip is not driven before a cell on channels 16…25 (cs:4C3E)
        self.keeps = True       # the row's cells are the ones that are kept

    def slot(self, smp: int, kind: int, ops: tuple, wiring: int, mult: int = 0, detune: int = 0, near: bool = False) -> int:
        """The Taud instrument that sounds S3M's `smp` with these registers: the
        same slot where they are its own, else one behind the last. `near`: another
        partner will do, which only the drum's one tick is heard with. (So it is for
        all of them once there are many.)"""
        inst, key = self.instruments[smp - 1], (smp, kind, ops, wiring, mult, detune)
        if inst.itype == S3M_TYPE_ADMEL and kind == OPL_KIND_2OP and (ops, wiring) == (opl_operators(inst), inst.opl[10] & 15):
            return smp
        same = [k for k in self.slots if k[:4] == key[:4]] if (near or len(self.slots) > 96) and key not in self.slots else ()
        if same:
            return self.slots[min(same, key=lambda k: (k[4] != mult, abs(k[5] - detune)))]
        if key not in self.slots and self.keeps:
            alike = [k for k in self.slots if k[:2] == key[:2]]
            slot = smp if inst.itype in S3M_TYPE_DRUMS and kind != OPL_KIND_2OP and not alike else \
                max([len(self.instruments), *self.slots.values()]) + 1
            if slot > 255:          # no more a cell can name: the nearest there is
                if not alike:
                    return smp if inst.itype == S3M_TYPE_ADMEL and kind == OPL_KIND_2OP else 0
                slot = self.slots[min(alike, key=lambda k: (k[2:5] != key[2:5], abs(k[5] - detune)))]
            self.slots[key] = slot
        return self.slots.get(key, 0)

    def write_slots(self, image: bytearray) -> dict:
        """Their records into the sample and instrument image, those a cell cannot
        name in the auxiliary bin. Returns {slot: S3M slot}, for their names."""
        self.keeps, base, aux, named = True, len(image) - INSTBIN_SIZE, 256, {}
        for smp, inst in enumerate(self.instruments, 1):    # drums the song never strikes too
            if inst is not None and inst.st3 and inst.itype in S3M_TYPE_DRUMS and not any(k[0] == smp for k in self.slots):
                kind = ST3_DRUM_OF_TYPE[inst.itype]
                self.slot(smp, kind, opl_operators(inst)[:1] + (OPL_SILENT,) * (kind in ST3_DRUMS_THAT_RING), 0, 1)

        def put(slot, record):
            image[base + 256 * slot:base + 256 * (slot + 1)] = record
        for (smp, kind, ops, wiring, mult, detune), slot in self.slots.items():
            if slot in named:
                continue
            inst, named[slot] = self.instruments[smp - 1], smp
            if kind == OPL_KIND_2OP:
                records = [opl_record(inst, ops, wiring)]
            else:
                records = drum_records(inst, kind, ops, wiring, mult, detune)
            if len(records) > 1:
                parts = [aux + i for i in range(len(records))]
                for part, record in zip(parts, records):
                    put(part, record)
                    named[part] = smp
                aux += len(parts)
                records = [layered_record(parts)]
            put(slot, records[0])
        return named


def end_note(cell, at: int, how: int) -> None:
    """The note a cell strikes, or the one it finds, cut or let go (`how`) on tick `at`."""
    cut = how == NOTE_CUT
    if cell.note > NOTE_FASTFADE:
        held = [i for i, (op, arg) in enumerate(cell.fx) if op == TOP_S and arg >> 12 == 0xD]
        struck = cell.fx[held[0]][1] >> 8 & 0xF if held else 0
        if cut and at <= struck:
            cell.note, cell.inst = how, 0       # it never sounds
            return
        then = (0x10 if cut else 0) | min(15, max(1, at - struck))
        if not held:
            cell.add(TOP_S, 0xD000 | then)
        elif not cell.fx[held[0]][1] & 0xFF:
            cell.fx[held[0]] = (TOP_S, cell.fx[held[0]][1] | then)
    elif at == 0:
        cell.note, cell.inst = how, 0
    elif cut:
        cell.add(TOP_S, 0xC000 | min(15, at) << 8)
    elif cell.add(TOP_CARET, at << 8):
        cell.note = how


class ChipOperator:
    """Where an operator of the chip stands: its registers and its envelope, in the
    chip's 512 steps of 0.1875 dB, moved on by whole ticks. (Its rates as the
    engine has them, opl.c te_opl_advance_envelope, but as a slope and not in steps.)"""
    OFF, ATTACK, DECAY, SUSTAIN, RELEASE = range(5)

    def __init__(self):
        self.regs, self.state, self.env = OPL_SILENT, self.OFF, 511.0

    def key(self, down: bool) -> None:
        self.state = self.ATTACK if down else self.state and self.RELEASE

    def run(self, samples: float, scale: int) -> None:
        """`scale`: the block and the F-number's top bit, for the key scaling."""
        mode, _, attack, hold, _ = self.regs
        fixed = scale if mode & 0x10 else scale >> 2

        def speed(rate):                # steps a sample
            rate = min(60, rate * 4 + fixed) if rate else 0
            return (4 + (rate & 3)) / 8 * 2.0 ** ((rate >> 2) - 12) if rate else 0
        while samples > 0 and self.state:
            if self.state == self.ATTACK:           # an eighth of the way, and one, at each step
                by = speed(attack >> 4)
                need = 8 * math.log((self.env + 8) / 8) / by if by else math.inf
                if need > samples:
                    self.env = (self.env + 8) * math.exp(-samples * by / 8) - 8
                    return
                samples, self.env, self.state = samples - need, 0.0, self.DECAY
                continue
            goal, rate, then = 511, hold & 15, self.OFF
            if self.state == self.DECAY:
                goal, rate, then = (hold >> 4 if hold < 0xF0 else 31) * 16, attack & 15, self.SUSTAIN
            elif self.state == self.SUSTAIN and mode & 0x20:
                return
            by = speed(rate)
            need = max(0.0, goal - self.env) / by if by else math.inf
            if need > samples:
                self.env += samples * by
                return
            samples, self.env, self.state = samples - need, max(self.env, goal), then

    def down(self) -> float:
        """How far under full level it sounds, in decibels."""
        return ((self.regs[1] & 63) + self.env / 4) * 0.75 if self.state else math.inf

    def falling(self, by: float = 0) -> tuple:
        """An operator that starts at its loudest, or `by` of these steps under that,
        and falls from there as this one does as it rings on."""
        mode, level, _, hold, wave = self.regs
        fall = 0xF0 | hold & 15
        return mode & 0xDF, level & 0xC0 | min(63, max(0, (level & 63) + half_up(by / 16) * 4)), fall, fall, wave

    def left(self) -> tuple:
        """…from where this one stands now (by 3 dB, so that there are not too many of
        them). OPL_SILENT where that is nothing to hear, or to modulate by."""
        return self.falling(self.env) if self.down() < 42 else OPL_SILENT


class ST3Chip:
    """Channels 6, 7 and 8 of the AdLib chip, on which ST3's melody channels 22, 23 and
    24 and its drums sit together: the bass drum on 6, the snare (the carrier) and
    the hi-hat (the modulator) on 7, the cymbal and the tom on 8. What one of them
    writes is there for the others (read in the registers and recorded):

    - a drum writes its pitch without the melody's key bit (cs:4FD1), and so lets
      the note there go, and a strike on its carrier takes that from it; the drum's
      registers stay until the melody channel's instrument NUMBER changes;
    - the pitch is the channel's: a hi-hat retunes a snare that rings, and of two
      struck on one tick both have the later one's (the hi-hat's, the cymbal's);
    - whatever writes the melody's pitch again sets its key again (cs:4E86), and it
      is struck anew (`ST3Channel.late`);
    - out of the rhythm mode the hi-hat IS the snare's modulator, and the tom the
      cymbal's, so each colours what rings on, whichever came first;
    - every strike turns the rhythm mode on for its tick, so a drum that still rings
      is that drum once more for as long, at the level it has fallen to."""

    def __init__(self, song: ST3Song, lanes: list):
        self.song, self.lanes, self.cells = song, lanes, []
        self.melody = {lane.on: lane for lane in lanes if lane.on and not isinstance(lane, ST3Drum)}
        self.drums = [lane for lane in lanes if lane.on and isinstance(lane, ST3Drum)]
        self.ops = {c: (ChipOperator(), ChipOperator()) for c in (6, 7, 8)}     # modulator and carrier
        self.wiring = {6: 0, 7: 0, 8: 0}
        self.tuned = {6: None, 7: None, 8: None}    # the channel's pitch, as a note of an 8363 Hz instrument
        self.key = {6: False, 7: False, 8: False}   # the melody's
        self.rings = {6: None, 7: None, 8: None}    # the lane whose note the channel sounds
        self.struck = []        # the operators a drum has keyed, for one tick
        self.modulates = {7: None, 8: None}         # the hi-hat's or the tom's lane, while the modulator is its

    def _load(self, lane, smp: int) -> None:
        ins = self.song.instruments[smp - 1]
        if isinstance(lane, ST3Drum) and lane.drum != OPL_KIND_BD:
            self.ops[lane.on][lane.op].regs = opl_operators(ins)[0]     # the even bytes alone (cs:4C05)
        else:
            for op, regs in zip(self.ops[lane.on], opl_operators(ins)):
                op.regs = regs
            self.wiring[lane.on] = ins.opl[10] & 15
        lane.given = None

    def _level(self, lane, at: int) -> None:
        """A melody channel's volume, which ST3 writes on every tick (cs:4EC5)."""
        ins = lane._inst(lane.smp)
        if ins is None or not lane.levels:
            return
        v = min(63, lane.levels[min(at, len(lane.levels) - 1)])
        for i, own in enumerate(opl_operators(ins)):
            if i or ins.opl[10] & 1:
                full = 63 - (own[1] & 63)
                now = self.ops[lane.on][i].regs
                self.ops[lane.on][i].regs = (now[0], own[1] & 0xC0 | 63 - (full if v == 63 else full * (v + 1 if v else 0) >> 6), *now[2:])

    def _note(self, lane, smp: int = 0) -> float:
        """The note at which the instrument `lane` was struck with sounds its channel's pitch."""
        return note_pitch(self.tuned[lane.on] - 4096 * math.log2(lane._inst(smp or lane.lane.inst).rate / 8363))

    def _run(self, ticks: int, samples: float) -> None:
        """The envelopes over so many ticks, a drum's key coming up after its first."""
        while ticks > 0:
            n = 1 if self.struck else ticks
            for c, ops in self.ops.items():
                if self.tuned[c] is not None:
                    hz, block = 2 * 8363 * 2 ** ((self.tuned[c] - TAUD_C4) / 4096), 0      # as ST3 makes the F-number (cs:4E5F)
                    while hz >= 3125:
                        hz, block = hz / 2, block + 1
                    for op in ops:
                        op.run(n * samples, block << 1 | (hz >= 1562.5))
            for op in self.struck:
                op.key(False)
            self.struck, ticks = [], ticks - n

    def row(self, cells: list, speed: int, ticks: int, samples: float) -> None:
        """Put right in the row's cells what the lanes do to one another. `ticks`: with
        the row delay's; `samples`: the chip's in one of them."""
        if not self.drums:
            return
        self.cells, by_now = cells, 0
        for at in sorted({w[0] for lane in (*self.melody.values(), *self.drums) for w in lane.writes}):
            def now(lane, *whats):
                return [(what, value) for tick, what, value in lane.writes if tick == at and what in whats]
            self._run(at - by_now, samples)
            by_now = at
            for lane in self.lanes:                 # as the pattern is read
                if lane.on:
                    for _, smp in now(lane, 'load'):
                        self._load(lane, smp)
            for lane in self.melody.values():       # then the chip, channel after channel
                self._level(lane, at)
                for what, tuned in now(lane, 'strike', 'write', 'off'):
                    self._melody(lane, at, what, tuned, speed)
            hits = [(lane, *hit) for lane in sorted(self.drums, key=lambda lane: lane.drum) for hit in now(lane, 'strike', 'off')]
            held = dict(self.key)
            for lane, _, tuned in hits:
                self.tuned[lane.on], self.key[lane.on] = self.tuned[lane.on] if tuned is None else tuned, False
            for c in sorted({lane.on for lane, *_ in hits}):
                there = [lane for lane, what, _ in hits if lane.on == c and what == 'strike']
                if held[c]:
                    for op in self.ops[c]:
                        op.key(False)
                self._taken(c, at, held[c], any(lane.op for lane in there), len(there) == 1 and not there[0].op, speed)
                waits = [op.left() for op in self.ops[c]]       # …what a strike beside them finds
                for lane in there:
                    for op in self.ops[c] if lane.drum == OPL_KIND_BD else (self.ops[c][lane.op],):
                        op.key(True)
                        self.struck.append(op)
                for lane in there:
                    self._drum(lane, len(there) == 2, waits)
            strikes = [lane for lane, what, _ in hits if what == 'strike']
            for lane in self.drums if strikes else ():
                if lane not in strikes and (self.rings[lane.on] is lane or self.modulates.get(lane.on) is lane):
                    struck = any(other.on == lane.on for other in strikes)
                    if not self._sounds_again(lane, at, struck and lane.op, speed) and struck and lane.op:
                        self._retune(lane)
        self._run(ticks - by_now, samples)
        for lane in self.melody.values():
            self._level(lane, len(lane.levels) - 1)
            cell = cells[lane.column]
            if cell.inst and cell.note <= NOTE_FASTFADE:    # a number alone: what the lane has already
                cell.inst = lane.given = lane.given or cell.inst

    def _melody(self, lane, at: int, what: str, tuned: float, speed: int) -> None:
        """A melody channel's strike, new pitch or note-off."""
        c, cell, other = lane.on, self.cells[lane.column], self.rings[lane.on]
        other = None if other is lane else other
        if tuned is not None:
            self.tuned[c] = tuned
        if what == 'off':
            if self.key[c]:
                for op in self.ops[c]:
                    op.key(False)
            self.key[c] = False
            self._retune(other)
            return
        if what == 'write':
            if self.key[c] or not lane.lane.inst:
                return
            if not lane.strike_again(cell, at, self._note(lane), speed):
                self.key[c], lane.owed = True, True     # (a cell strikes once: the next row does it)
                for op in self.ops[c]:
                    op.key(True)
                return
        self.key[c], self.rings[c], lane.late, lane.owed = True, lane, False, False
        for op in self.ops[c]:
            op.key(True)
        self.modulates[c] = None
        if other is not None:
            other.stop(self.cells[other.column], at)
        smp = lane.lane.inst
        ins = lane._inst(smp)
        slot = self.song.slot(smp, OPL_KIND_2OP, self._pair(lane), self.wiring[c]) or lane.given or smp
        if cell.inst or slot != lane.given:
            if not cell.inst and cell.vol == COL_EMPTY:
                cell.vol = lane._level()            # Taud would load the instrument's own
            cell.inst = lane.given = slot

    def _pair(self, lane) -> tuple:
        """The channel's operators, as an instrument of `lane`'s has them: its own
        levels are the volume column's business, and not the chip's of the moment."""
        ins, ops = lane._inst(lane.lane.inst), [op.regs for op in self.ops[lane.on]]
        if isinstance(lane, ST3Drum):
            return tuple(ops)
        return tuple((now[0], own[1] if i or ins.opl[10] & 1 else now[1], *now[2:])
                     for i, (now, own) in enumerate(zip(ops, opl_operators(ins))))

    def _sounds_again(self, lane, at: int, coloured: bool, speed: int) -> bool:
        """`lane`'s drum still rings, and another is struck: it is a drum again for
        that tick, and rings on, `coloured` by the other's operator where that is its
        modulator. Struck again, that is, with an operator that falls as the ringing
        one does, and the volume column saying how far it had come. (On an OPL
        instrument a volume is attenuation: engine spec §5.5.2.)"""
        c, kind, cell = lane.on, lane.drum, self.cells[lane.column]
        modulator, carrier = self.ops[c]
        op = carrier if lane.op else modulator
        others = [fx for fx in cell.fx if fx[0] != TOP_S or fx[1] >> 12 not in (0xC, 0xD)]
        if op.down() > (45 if coloured else 30) or cell.note > NOTE_FASTFADE or at + 1 >= min(16, speed) or len(others) > 1:
            return False
        wiring, level = self.wiring[c], op.env
        if not lane.op:
            ops, wiring = (op.falling(),), 0
        else:
            beside = modulator.regs if coloured else modulator.left()
            if wiring & 1 and beside != OPL_SILENT:     # the volume is both operators' there
                ops, level = (op.left(), beside), 0
            else:
                ops, wiring = (op.falling(), beside), wiring if beside != OPL_SILENT else 0
            if kind == OPL_KIND_BD:
                ops = ops[::-1]
        slot = self.song.slot(lane.lane.inst, kind, ops, wiring, *self._partner(c, kind), near=True)
        if self.song.keeps and not slot:
            return False
        cell.note, cell.inst = self._note(lane), slot if slot != lane.given else 0
        cell.vol = vcol_set(max(1, vol_from_unit(10 ** (-level * 0.1875 / 20))))
        cell.fx = [(TOP_S, 0xD000 | at << 8 | (0x01 if len(ops) > 1 else 0x11))] + others
        lane.given, lane.quiet, lane.ends = slot or lane.given, True, 0
        lane.lane.strike(cell.note)
        return True

    def _partner(self, c: int, kind: int) -> tuple:
        """What a drum's phase is built of besides its own (TAUD_FILE_FORMAT §7.8):
        the partner's multiplier, and its channel's pitch against `c`'s."""
        mult = detune = 0
        if kind in (OPL_KIND_SD, OPL_KIND_TC):
            mult = self.ops[7][0].regs[0] & 15
        elif kind == OPL_KIND_HH:
            mult = self.ops[8][1].regs[0] & 15
        if kind in (OPL_KIND_TC, OPL_KIND_HH):
            partner = self.tuned[15 - c]            # (one never tuned stands still: as low as the field goes)
            detune = -32768 if partner is None else max(-32768, min(32767, half_up(partner - self.tuned[c])))
        return mult, detune

    def _coloured(self, lane, at: int, speed: int) -> bool:
        """A melody's note rings on channel 7 or 8 and the hi-hat or the tom strikes its
        modulator: the note is struck again with that, on a carrier of attack rate
        0, which leaves its envelope where it stands (engine spec §5.5.2), and let go
        a tick later. False where it is not worth it, or the cell cannot say it."""
        cell, carrier = self.cells[lane.column], self.ops[lane.on][1]
        others = [fx for fx in cell.fx if fx[0] != TOP_S or fx[1] >> 12 not in (0xC, 0xD)]
        if carrier.down() > 60 or cell.note > NOTE_FASTFADE or at + 1 >= min(16, speed) or len(others) > 1:
            return False
        modulator, now = self._pair(lane)
        slot = self.song.slot(lane.lane.inst, OPL_KIND_2OP, (modulator, (*now[:2], now[2] & 15, *now[3:])), self.wiring[lane.on])
        if self.song.keeps and not slot:
            return False
        cell.note, cell.inst = self._note(lane), slot
        lane.given = slot or lane.given
        if cell.vol == COL_EMPTY:
            cell.vol = lane._level()
        cell.fx = [(TOP_S, 0xD001 | at << 8)] + others
        lane.lane.strike(cell.note)
        return True

    def _taken(self, c: int, at: int, held: bool, carrier: bool, modulator: bool, speed: int) -> None:
        """A drum has written channel `c`: the melody's key is up, and what rings
        there has the drum's pitch and maybe its operator, or is gone with its carrier."""
        rings, lane = self.rings[c], self.melody.get(c)
        coloured = modulator and rings is not None and rings is lane and not any(
            tick > at and what == 'write' for tick, what, _ in lane.writes) and self._coloured(rings, at, speed)
        if rings is not None and rings is lane and not coloured:
            again = any(tick > at and what == 'write' for tick, what, _ in lane.writes)     # (it is struck again at once)
            if not again and (carrier or held):
                end_note(self.cells[lane.column], at, NOTE_CUT if carrier else NOTE_KEYOFF)
        if rings is not None and not carrier and not coloured and (rings is lane or not modulator):
            self._retune(rings)
        if lane is not None:
            lane.late, lane.owed, lane.lane.active = bool(lane.org), False, False

    def _retune(self, lane) -> None:
        """The pitch of a note that rings on. (Beside an arpeggio of nothing a fine
        slide is heard at once and not over its row: engine spec §8.8.)"""
        if lane is None or self.cells[lane.column].note > NOTE_FASTFADE:
            return
        cell = self.cells[lane.column]
        op, step = lane.lane.slide(self._note(lane), 1, 0xFFF)
        if step and cell.add(op, 0xF000 | step) and isinstance(lane, ST3Drum):
            cell.add(TOP_J, 0)

    def _drum(self, lane, together: bool, waits: list) -> None:
        """A drum's strike; `together`: the channel's other one is struck as well;
        `waits`: how its operators ring on, where they are not."""
        c, kind, cell = lane.on, lane.drum, self.cells[lane.column]
        cell.note = self._note(lane, lane.smp)
        lane.lane.strike(cell.note, lane.smp)
        ops, wiring, rings = tuple(op.regs for op in self.ops[c]), self.wiring[c], self.rings[c]
        if kind in (OPL_KIND_SD, OPL_KIND_TC):
            beside = ops[0] if together else waits[0]
            ops, wiring = (ops[1], beside), wiring if beside != OPL_SILENT else 0
        elif kind != OPL_KIND_BD:
            # (A modulator is heard by itself where a melody has left the two added.)
            alone = wiring & 1 and not together and (rings is None or rings is lane or not self.ops[c][1].state)
            ops, wiring = (ops[0], OPL_SILENT) if alone else ops[:1], wiring if alone else 0
            if alone:
                cell.fx = [(op, arg & 0xFF0F) if op == TOP_S and arg >> 12 == 0xD else (op, arg) for op, arg in cell.fx]
                lane.ends = lane.ends and NOTE_KEYOFF
        slot = self.song.slot(lane.smp, kind, ops, wiring, *self._partner(c, kind))
        cell.inst = slot if lane.numbered or lane.quiet or slot != lane.given else 0
        lane.quiet = False
        lane.given = slot or lane.given
        if c in self.modulates and not lane.op:
            self.modulates[c] = lane
        if lane.op or len(ops) == 2:
            if rings is not None and rings is not lane and isinstance(rings, ST3Drum):
                rings.stop(self.cells[rings.column], lane.struck_at)
            self.rings[c] = lane


# The effects that recall the channel's one memory with a parameter of 0.
ST3_SHARED_EFFECTS = frozenset({
    EFF_D, EFF_E, EFF_F, EFF_I, EFF_J, EFF_K, EFF_L, EFF_Q, EFF_R, EFF_S
})


# ── S3M parser ───────────────────────────────────────────────────────────────

class S3MHeader:
    __slots__ = ('title','order_count','inst_count','pat_count',
                 'flags','cwt_v','sample_type','global_vol',
                 'initial_speed','initial_tempo','master_vol',
                 'default_pan_flag',
                 'channel_settings','pan_values','order_list',
                 'inst_ptrs','pat_ptrs','ultraclick','special')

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
    h.ultraclick     = data[0x34]
    h.default_pan_flag = data[0x35]        # 0xFC → use pan values
    h.special        = struct.unpack_from('<H', data, 0x3E)[0]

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

    # The panning table: a byte for each of the 32 channels.
    pan_off = off3 + h.pat_count * 2
    h.pan_values = (list(data[pan_off:pan_off + 32]) if h.default_pan_flag == 0xFC else [])

    return h


class S3MInstrument:
    __slots__ = ('itype','filename','memseg','length','loop_begin','loop_end',
                 'volume','flags','c2spd','name','sample_data','signed','opl',
                 'rate','frames','loop',     # the sample as the module has it
                 'gus','st3')

def parse_instruments(data: bytes, h: S3MHeader) -> list:
    insts, st3 = [], S3MRules(h).st3
    for ptr in h.inst_ptrs:
        if ptr + 0x50 > len(data):
            warn('silent', f"  warning: instrument pointer {ptr:#x} out of range, skipping", f'#{len(insts) + 1}')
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
        inst.gus      = struct.unpack_from('<H', data, ptr + 0x28)[0]
        inst.signed   = (h.sample_type == 1)
        inst.sample_data = b''
        inst.opl = None
        inst.st3 = st3

        if inst.itype == S3M_TYPE_ADMEL or inst.itype in S3M_TYPE_DRUMS:
            # The patch lives where a sample's length and loop would (TECH.DOC).
            # ST3 reads only the low 16 bits of a C2SPD, and takes 999 or less
            # for none (cs:4C85); OpenMPT, in its own files, does otherwise.
            inst.opl = bytes(data[ptr + 0x10:ptr + 0x1C])
            c2 = struct.unpack_from('<I', data, ptr + 0x20)[0]
            if (h.cwt_v & 0xF000) == 0x1000:
                c2 &= 0xFFFF
            if inst.itype in S3M_TYPE_DRUMS:
                inst.c2spd = max(1, c2)     # a drum's is taken as it is (cs:4D6F)
            else:
                inst.c2spd = 8363 if c2 <= (999 if inst.st3 else 0) else c2 if inst.st3 else max(1024, c2)

        if inst.itype == S3M_TYPE_PCM:
            sample_off = inst.memseg * 16
            is_16bit  = bool(inst.flags & 4)
            is_stereo = bool(inst.flags & 2)
            # The length counts frames; the two channels of a stereo sample
            # follow one another.
            sample_len = inst.length * (2 if is_16bit else 1) * (2 if is_stereo else 1)
            if sample_off + sample_len > len(data):
                warn('silent', f"  warning: sample '{inst.name}' data out of range, zeroing",
                     inst.name.strip() or f'#{len(insts) + 1}')
                inst.sample_data = bytes(min(sample_len, 256))
            else:
                raw = data[sample_off:sample_off + sample_len]
                inst.sample_data = normalise_sample(raw, inst.signed, is_16bit, is_stereo, inst.name)
                inst.length      = len(inst.sample_data)
                inst.loop_begin  = min(inst.loop_begin, inst.length)
                inst.loop_end    = min(inst.loop_end,   inst.length)
                if inst.loop_begin >= inst.loop_end:
                    inst.flags &= ~1
        inst.rate, inst.frames = inst.c2spd, len(inst.sample_data)
        inst.loop = (inst.loop_begin, inst.loop_end) if inst.itype == S3M_TYPE_PCM and inst.flags & 1 else None
        insts.append(inst)
    return insts


# ── S3M pattern parser ───────────────────────────────────────────────────────

class S3MRow:
    """One cell in a pattern grid."""
    __slots__ = ('note','inst','vol','effect','effect_arg')
    def __init__(self):
        self.note       = S3M_NOTE_EMPTY   # 0xFF=empty, 0xFE=off, else (oct<<4|pitch)
        self.inst       = 0
        self.vol        = -1               # -1 = not set (use instrument default)
        self.effect     = 0               # 1-based letter index (0=none)
        self.effect_arg = 0

def parse_patterns(data: bytes, h: S3MHeader) -> list:
    """Returns list[pat_idx] of list[channel][row] → S3MRow. An order may name a
    pattern the file has not got: 64 blank rows (heard in ST3.EXE)."""
    patterns = []
    missing = max((o for o in h.order_list if o < S3M_ORDER_SKIP), default=-1) + 1 - h.pat_count
    for pi, ptr in enumerate(h.pat_ptrs + [0] * missing):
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


# Scream Tracker 3's vibrato shapes as Taud's LFO_WAVE codes (ST3.EXE 3.21,
# cs:404B: the tables at ds:0A5A, 0ADA and 0B5A, added to the PERIOD). Its sine bends DOWN first — Taud's half a cycle on; its ramp falls
# from the crest, as Taud's ramp down (but for a first step on the middle
# line); its square is down for half a cycle and on the note for the other;
# its random is the sine read at a counter that jumps (approximate).
ST3_VIBRATO_WAVES = (LFO_SINE | LFO_HALF, LFO_RAMP_DOWN, LFO_SQUARE_DOWN, LFO_RANDOM)

# Its tremolo reads the same tables but ADDS them to the volume, so
# nothing is turned over: the sine rises first, the ramp climbs from the trough
# (after its first step on the middle line), the square is up for half a cycle.
ST3_TREMOLO_WAVES = (LFO_SINE, LFO_RAMP_UP, LFO_SQUARE_UP, LFO_RANDOM)


FUNK_TABLE = (0, 5, 6, 7, 8, 0xA, 0xB, 0xD, 0x10, 0x13, 0x16, 0x1A, 0x20, 0x2B, 0x40, 0x80)


def st3_lfo_s_arg(sub: int, x: int) -> int:
    """The S $3/$4 argument for ST3's S3x/S4x: x & 3 the shape. x & 4 is NOT
    Taud's keep-phase: ST3 restarts the counter at every note regardless
    (cs:4A2E), and S34…S37 only drop the restart a row with another effect
    marks (cs:3CCD), which Taud has no counterpart for — so both are Taud's
    restarting forms."""
    waves = ST3_VIBRATO_WAVES if sub == 3 else ST3_TREMOLO_WAVES
    return lfo_s_arg(sub, waves[x & 3], False)


def st3_vibrato_s_arg(x: int) -> int:
    """The S $3 argument for ST3's S3x (see st3_lfo_s_arg)."""
    return st3_lfo_s_arg(3, x)


def st3_break_row(arg: int):
    """Cxx is a decimal row. One that is not, or is past the pattern's end, is no
    break at all (ST3.EXE cs:3DEA…3E08): None."""
    row = (arg >> 4) * 10 + (arg & 0xF)
    return row if arg >> 4 < 10 and arg & 0xF < 10 and row < PATTERN_ROWS else None


def encode_effect(cmd: int, arg: int, rules) -> tuple:
    """(op, argument) of a command that needs to know nothing of its channel;
    the others are ST3Channel's. M, N, P, W, X and Y are Impulse Tracker's and
    OpenMPT's: ST3 has no such effects."""
    hi, lo = arg >> 4, arg & 0xF
    if cmd == EFF_A:
        return (TOP_A, arg << 8) if arg else (TOP_NONE, 0)
    if cmd == EFF_B:
        return (TOP_B, arg)
    if cmd == EFF_C:
        return (TOP_C, st3_break_row(arg))
    if cmd == EFF_I:
        # x + 1 ticks on, y + 1 off, as Taud reads each byte.
        return (TOP_I, (hi << 8) | lo)
    if cmd == EFF_M:
        return (TOP_M, vol_from64(arg) << 8) if arg <= 64 else (TOP_NONE, 0)
    if cmd == EFF_N:
        return (TOP_N, arg << 8)
    if cmd == EFF_S:
        if hi in (0x3, 0x4):
            return (TOP_S, st3_lfo_s_arg(hi, lo))
        if hi in (0x1, 0x5, 0xB, 0xE) or (hi == 0xC and lo) or (hi == 0x6 and not rules.st3):
            return (TOP_S, arg << 8)
        if hi == 0xF and not rules.st3:
            return (TOP_S, 0xF000 | FUNK_TABLE[lo])
        return (TOP_NONE, 0)        # the filter, NNA and stereo controls
    if cmd == EFF_T:
        if arg >= 0x20:
            return (TOP_T, (arg - 0x19) << 8)
        # OpenMPT's slides, in its own files; ST3 has none.
        return (TOP_T, arg) if arg and not rules.st3 else (TOP_NONE, 0)
    if cmd == EFF_V:
        # Out of range does nothing (cs:4394).
        return (TOP_V, vol_from64(arg) << 8) if arg <= 64 else (TOP_NONE, 0)
    if cmd == EFF_W:
        # No ST3 file has one (cs:3BAF: no routine). A later tracker's moves a
        # volume of 64 as IT's does its 128, so by four of Taud's.
        up, down = arg >> 4, arg & 0xF
        if rules.st3 or (up and down and 0xF not in (up, down)):
            return (TOP_NONE, 0)
        fine = bool(up and down)
        args = global_slide_args(4 * ((up if down == 0xF else -down) if fine else up - down), fine)
        return (TOP_W, args[0] << 8) if args else (TOP_NONE, 0)
    if cmd == EFF_Y:                    # no ST3 file has one: a later tracker's, as in IT
        return (TOP_Y, it_panbrello_arg(arg))
    return (TOP_NONE, 0)


# ── How Scream Tracker 3 plays a channel ─────────────────────────────────────
#
# As ST3.EXE 3.21 does, with a GUS for its output: read in its code (the cs:
# addresses here, its data at ds:) and compared with its own channel records over
# random channels, tick by tick (tsvm reference_materials: screamtracker_3.21,
# first-tick/st3_effects.asm). It plays every file by these rules, whatever
# version the file is stamped with.

#: ST3's period for C-4 at 8363 Hz: four to one of ProTracker's (cs:5AA3).
ST3_C4 = 1712
#: The top octave's periods, C to B (ds:0A2C), halved for each octave up.
ST3_PERIODS = (27392, 25856, 24384, 23040, 21696, 20480, 19328, 18240, 17216, 16256, 15360, 14512)
ST3_CLOCK = 14317056        # period → Hz (cs:5A22, $DA7600)

#: S2x's rates (ds:0A0C): 8363 is index 0, where Taud counts from 8.
ST3_FINETUNES = (8363, 8413, 8463, 8529, 8581, 8651, 8723, 8757,
                 7895, 7941, 7985, 8046, 8107, 8169, 8232, 8280)

#: The oscillator's tables (ds:0A5A, 0B5A, 0ADA; S3x and S4x choose by x & 3, and
#: 3 is random: the sine, read where a counter of the whole program sends it).
ST3_WAVES = ([int(255 * math.sin(math.pi * i / 32)) for i in range(64)],
             [0] + [8 * i - 248 for i in range(63)], [255] * 32 + [0] * 32)

#: Qxy's volume changes (ds:0964, 0974): added, or a multiple in sixteenths.
ST3_RETRIG_ADD = (0, -1, -2, -4, -8, -16, 0, 0, 0, 1, 2, 4, 8, 16, 0, 0)
ST3_RETRIG_MUL = {0x6: 10, 0x7: 8, 0xE: 24, 0xF: 32}

#: A lane this far from where ST3's channel is gets put right (note-word
#: units, 10 cents); nearer than that it is the rounding of a slide.
OUT_OF_PLACE = 34


EFF_HELD = -1               # a command that does nothing, and lets nothing else back in
EFF_STOP = -2               # BFF: the song stops where the pattern is left (cs:3DDD, 44EB)


class S3MRules:
    """What the file's tracker did differently from the others."""

    def __init__(self, h):
        cwt = h.cwt_v
        # ModPlug Tracker and early OpenMPT called themselves ST3.20, but left
        # the header's GUS and special words empty (OpenMPT's Load_s3m.cpp).
        modplug = (cwt == 0x1320 and h.special == 0 and h.ultraclick == 0 and
                   h.order_count % 2 == 0 and h.flags & ~0x50 == 0 and h.default_pan_flag == 0xFC)
        self.st3 = cwt >> 12 == 1 and not modplug
        # ST3.00 slides on every tick, the first included; later versions do
        # with the header flag "ST3.00 volume slides".
        self.fast_slides = bool(h.flags & 0x40) or cwt == 0x1300
        self.old_vibrato = bool(h.flags & 0x01)     # "ST2 vibrato": twice as deep
        # The limits on what is heard (cs:59AC); the longest period is ST3's alone.
        self.longest = 32767 if self.st3 else 65535
        self.limits = (453, 3424) if h.flags & 0x10 else (64, self.longest)
        # S2x is heard from the next note without an instrument number (cs:439C;
        # recorded with files of every version). A later tracker's at once.
        self.finetune_waits = self.st3
        # A note beside G on an AdLib channel does not glide: the new pitch comes
        # with the next row that has no command, or a D (cs:4CD7, 4CE4; recorded).
        # OpenMPT took that over for its own files with 1.31.
        self.adlib_glide_waits = self.st3 or 0x5131 <= cwt <= 0x5FFF


def slide_nibble(by: int) -> int:
    """D's, K's or L's argument for a volume slide of `by` a tick. One by 15
    also acts on a row's first tick in Taud, so 14 stands in for it."""
    by = max(-14, min(14, by))
    return (by << 4 if by > 0 else -by) << 8


class ST3Channel:
    """One channel of the replayer and the Taud lane that stands in for it."""

    def __init__(self, instruments: list, rules: S3MRules, pan: int, song: ST3Song, kind: int):
        self.instruments, self.rules, self.song = instruments, rules, song
        # The one type of instrument the channel plays: samples on types 0…15,
        # AdLib melodies on 16…24 (cs:48FF, 4C74). OpenMPT plays any on any.
        self.takes = (S3M_TYPE_PCM if kind < 16 else S3M_TYPE_ADMEL) if rules.st3 else 0
        # The channel of the chip it shares with drums (ST3Chip), and what it writes there.
        self.on = kind - 16 if rules.st3 and 22 <= kind <= 24 else 0
        self.writes, self.levels = [], []       # the row's (tick, what, value), and its volume tick by tick
        self.sent = None        # [si+1C], the last pitch it wrote
        self.patch = 0          # [si+3A], the number whose registers were loaded last
        self.given = None       # the slot Taud's lane has, where it need not be the instrument's own
        self.column = 0
        self.lane = TaudLane()
        self.pan = pan          # as an azimuth, 0…255
        self.pan_slide = 0      # P's memory
        self.pan_past = False   # P left Taud's note axis past the edge
        self.smp = 0            # the instrument loaded, and its…
        self.rate = 8363        # [si+22]
        self.loaded = False     # m_end: ^^^ empties it, an instrument number fills it
        self.stopped = False    # m_speed 0 after SCx, until the next note
        self.note = 0           # lastnote
        self.per = 0            # aspd, what is heard
        self.left = 0           # …and m_speed after a ^^^, which leaves it: what a number alone plays on at
        self.org = 0            # aorgspd, what slides and vibratos start from
        self.goal = 0           # asldspd
        self.goal_note = 0.0    # …as the pitch Taud calls it
        self.bias = 0.0         # how far a note's pitch is from its whole period's
        self.vol = 0            # avol
        self.vol_set = 0        # [si+2A], what a tremolo swings about: the last volume that was SET
        self.late = False       # an AdLib note whose key is still up (a G stood beside it, or a drum let it go)
        self.owed = False       # …one ST3 has struck again already, and Taud not yet
        self.stands = None      # the volume Taud's AdLib lane is at
        self.info = 0           # [si+39], every effect's memory
        self.vib = 0            # [si+2B], H's and U's
        self.porta = 0          # [si+2C], G's
        self.start = self.start00 = 0   # where a note starts, and O00's memory
        self.wave = 0           # S3x
        self.wave_r = 0         # S4x
        self.phase = 0          # [si+26], the one counter of H, U, K and R (None: a random shape has moved it)
        self.phase_over = False # …its bit 7: a row with another command starts it over
        self.gate, self.gate_left = False, 0    # [si+2D] and [si+2F], the tremor's
        self.loudness = 64      # [si+41] over avol: the global volume as the channel last took it
        self.lane_volume = 64   # …and as Taud's lane was told it (M)
        self.count = 0          # [si+2E], Q's
        self.primed = None      # the last note's (cell, ticks), while no Q has followed it
        self.at = 0.0           # where in the sample it is

    # ── pitch ──
    def _inst(self, inst: int):
        return self.instruments[inst - 1] if 0 < inst <= len(self.instruments) else None

    def _is_adlib(self, inst: int) -> bool:
        ins = self._inst(inst)
        return ins is not None and ins.itype == S3M_TYPE_ADMEL

    def _period(self, note: int) -> int:
        """The period holds the sample's rate (cs:5AA3, 597C)."""
        return min(self.rules.longest, self._period_asked(note))

    def _period_asked(self, note: int) -> int:
        return (ST3_PERIODS[note & 0xF] >> (note >> 4)) * 8363 // max(1, self.rate)

    def _heard(self, period: int) -> int:
        """The limits on what goes out (cs:5994)."""
        low, high = self.rules.limits
        return 0 if period <= 0 else max(low, min(high, period))

    def _sends(self, at: int, what: str = 'write') -> None:
        """The chip is given the pitch on tick `at`, as a note of an instrument at 8363 Hz."""
        self.sent = TAUD_C4 + 4096 * math.log2(ST3_C4 / max(1, self._heard(self.per)))
        self.writes.append((at, what, self.sent))

    def _pitch(self, period: int, inst: int = 0) -> float:
        """The note Taud must sound for the lane's instrument to be at
        `period`."""
        ins = self._inst(inst or self.lane.inst or self.smp)
        rate = ins.rate if ins else 8363
        return TAUD_C4 + 4096 * math.log2(ST3_C4 * 8363 / (rate * max(1, self._heard(period))))

    def _name(self, note: int, inst: int) -> float:
        """A cell's own note, moved only where the channel's rate is not the
        sounding instrument's (S2x, or a sample swapped under a glide), or
        where the period runs into a limit."""
        period = self._period_asked(note)
        if self._heard(period) != period:
            return note_pitch(self._pitch(period, inst))
        ins = self._inst(inst)
        rate = ins.rate if ins else 8363
        return note_pitch(encode_note(note) + (4096 * math.log2(self.rate / rate) if self.rate != rate else 0))

    # ── a new note ──
    def _new_note(self, cell, row, cmd: int, delay: int) -> bool:
        """The row's note, instrument and volume; True where a note is
        struck."""
        lane, was = self.lane, self.lane.inst
        strike = False
        ins = self._inst(row.inst)
        told = False                    # the instrument number loaded a volume
        if row.inst:
            self.start = 0
            if ins is not None and (ins.itype == self.takes if self.takes else
                                    ins.itype in (S3M_TYPE_PCM, S3M_TYPE_ADMEL)):
                self.smp, self.rate, self.loaded = row.inst, ins.rate, True
                if self.patch != row.inst:
                    self.patch = row.inst
                    self.writes.append((delay, 'load', row.inst))
                self.vol, told = min(64, ins.volume), True
                if ins.itype == S3M_TYPE_PCM or not self.rules.st3:
                    self.vol_set = self.vol     # (cs:492B; the chip's channels have it from the column alone, cs:4D09)
            elif ins is not None and ins.itype:
                self.smp = self.patch = 0   # not for this channel: no note sounds until one is (cs:4991, 4C74)
        if not self.smp:
            return False
        adlib = self._is_adlib(self.smp)
        if cmd == EFF_O:
            if row.effect_arg:
                self.start00 = row.effect_arg << 8
            self.start = self.start00
        if row.note == S3M_NOTE_EMPTY and row.inst and self.left and self.loaded and not adlib:
            # ^^^ has taken the sample's end away and left the speed; the number
            # brings the end back, and the sample plays from its start (ST3.EXE on
            # both cards: tsvm first-tick/probes/barenote_st3.py).
            self.per, self.left, self.at, self.stopped, strike = self.left, 0, 0, False, True
            cell.note, cell.inst = note_pitch(self._pitch(self.per, self.smp)), self.smp
            self.bias = cell.note - self._pitch(self.per, self.smp)
            lane.strike(cell.note, self.smp)
        elif row.note == S3M_NOTE_OFF:
            self.left = 0 if adlib else self.per or self.left
            self.per, self.goal = 0, 65535
            if adlib:
                # The key goes up and the envelope is released (cs:4EB7); the
                # volume can still be changed.
                cell.note, self.org = NOTE_KEYOFF, 0
                self.writes.append((delay, 'off', self.sent))       # (its last pitch once more)
            else:
                cell.note, self.vol, self.loaded = NOTE_CUT, 0, False
            lane.active, lane.target, lane.running = False, None, False
        elif row.note < S3M_NOTE_OFF and row.note & 0xF < 12:
            self.note, self.stopped, self.left = row.note, False, 0
            period = self._period(row.note)
            # (By the letter, cs:49E6: an L with an F in it does nothing, and keeps its note from being struck.)
            glides = row.effect == EFF_G or (row.effect == EFF_L and not adlib)
            strike = not (glides and self.org and lane.active)
            if strike and glides and adlib and self.rules.st3:
                # No G lets an AdLib note be struck (cs:4CB4). With the key up its
                # pitch waits as any does, and is heard with the key going down.
                strike, self.late, was = False, True, was or self.smp
            else:
                self.late = False
            self.goal = period
            if strike:
                if not (adlib and self.rules.st3):      # (cs:4C3D, a note on AdLib, does not)
                    self.phase, self.phase_over = 0, False
                self.per = self.org = period
                self.goal_note = self._name(row.note, self.smp)
                strike = self.loaded
                self._sends(delay, 'strike')
            else:
                self.goal_note = self._name(row.note, was)
                if adlib and self.rules.adlib_glide_waits:
                    self.org = period
            if strike:
                self.at = self.start
                cell.note = self.goal_note
                cell.inst = row.inst if row.inst == self.smp else self.smp if self.smp != was else 0
                self.bias = cell.note - self._pitch(period, self.smp)
                lane.strike(cell.note, self.smp)
                if self.start and not adlib:
                    self._offset(cell)
        if row.vol >= 0 and row.vol <= 64:
            self.vol = self.vol_set = row.vol
            cell.vol = self._level()
        elif row.vol >= 128 and not self.rules.st3:
            self.pan = half_up(min(64, row.vol - 128) * 255 / 64)
            cell.pan = pcol_set(self.pan)
        if row.inst and not strike and cell.note != NOTE_CUT and self.smp:
            # The number alone: its volume counts at once. The sample would
            # change only with a new trigger (a GUS plays on what it was given).
            same = row.inst == was and row.note == S3M_NOTE_EMPTY
            if same and cmd not in (EFF_E, EFF_F, EFF_G, EFF_L) or (adlib and row.note == S3M_NOTE_EMPTY):
                cell.inst = row.inst
            if told and cell.vol == COL_EMPTY and cell.inst != row.inst:
                cell.vol = self._level()
        elif strike and cell.inst and not told and cell.vol == COL_EMPTY:
            cell.vol = self._level()    # Taud would load the instrument's own
        return strike

    def _offset(self, cell) -> None:
        """Where the note starts: past the loop's end a GUS has wrapped round
        it, past a sample's end there is nothing."""
        ins = self._inst(self.smp)
        at = self.start
        if ins.loop:
            begin, end = ins.loop
            if at >= end:
                at = begin + (at - end) % (end - begin)
        else:
            at = min(at, ins.frames)
        self.at = at
        if at:                          # (under a delay it waits with its note)
            cell.add(TOP_O, min(0xFFFF, at))

    def _level(self) -> tuple:
        """The channel's volume as a volume-column SET."""
        if self._is_adlib(self.smp):
            return vcol_set(opl_volume(self._inst(self.smp), self.vol))
        return vcol_set(vol_from64(self.vol))

    # ── one row ──
    def row(self, row, speed: int, tick: float, reps: int, after) -> LaneCell:
        """Play `row` and return Taud's cell. `tick` is a tick in seconds,
        `reps` the row delay's repeats, `after` the channel's next row in play
        order (or None)."""
        cell, lane, rules = LaneCell(), self.lane, self.rules
        cmd, raw = row.effect, row.effect_arg
        self.writes, self.levels, gates = [], [], []
        if cmd and cmd not in (EFF_D, EFF_I):
            self.gate, self.gate_left = True, 0     # (cs:3CB1): the next tremor begins shut
        # Any parameter is remembered, one without a command too (cs:3C9B).
        self.info = raw or self.info
        arg = (raw or self.info) if cmd in ST3_SHARED_EFFECTS else raw
        if rules.st3 and cmd in (EFF_K, EFF_L) and 0xF in (arg >> 4, arg & 0xF) and arg not in (0xF0, 0x0F):
            # Both nibbles set, one of them F: the routine returns before the
            # vibrato or the glide it came for (cs:3F98, 3FA6), and nothing
            # slides either.
            cmd = EFF_HELD
        if cmd and row.effect not in (EFF_D, EFF_H, EFF_U, EFF_K, EFF_R):
            self.phase_over = True      # (cs:3CCD)
        sub, x = (arg >> 4, arg & 0xF) if cmd == EFF_S else (-1, 0)
        delay = x if cmd == EFF_S and raw >> 4 == 0xD else -1
        strike = False
        if delay < 0:
            strike = self._new_note(cell, row, cmd, 0)
        elif 0 < delay < speed:
            strike = self._new_note(cell, row, cmd, delay)
            if cell.note != NOTE_NOP or cell.vol != COL_EMPTY or cell.inst:
                cell.add(TOP_S, 0xD000 | (delay << 8))
        # (SD0, and a delay past the row's end, are never played.)
        adlib = self._is_adlib(self.smp)

        if cmd == EFF_S and sub == 0x2:
            self._finetune(cell, x, strike)
        if cmd in (EFF_H, EFF_U):
            if speed > 1 or reps:
                # A speed of 0 is the last one again, and a depth of 0 is none
                # (cs:4057: `test al,0F0h` alone). A file of OpenMPT's or
                # Schism's was written to their rule, which recalls it too.
                depth = arg & 0x0F or (0 if raw and rules.st3 else self.vib & 0x0F)
                self.vib = arg = (arg & 0xF0 or self.vib & 0xF0) | depth
        elif cmd == EFF_G:
            self.porta = arg = arg or self.porta

        # ── where the channel is as the row begins ──
        slides, struck_at = self._volume_slide(cmd, arg), self.vol
        writes = cmd == EFF_J or sub == 0x2 and self.org
        if cmd in (0, EFF_D):
            writes = self.per != self.org
            self.per = self.org     # cs:3CEF, 3D0B: only these two put the pitch back
        elif cmd == EFF_J:
            self.per = self._period(self.note)
        if (self.late or self.owed) and self.per and self.org and (
                self.owed or writes or speed > 1 and cmd in (EFF_H, EFF_U, EFF_K) or
                cmd in (EFF_E, EFF_F) and (speed > 1 if arg < 0xE0 else arg not in (0xE0, 0xF0))):
            self.strike_now(cell, self._name(self.note, self.smp) if self.per == self.org == self._period(self.note)
                            else note_pitch(self._pitch(self.org)))
            strike = True
            if cell.inst and not row.inst and cell.vol == COL_EMPTY:
                cell.vol = self._level()
        elif writes and not strike:
            self._sends(0)
        moves = cmd in (EFF_H, EFF_U, EFF_K) or (cmd in (EFF_G, EFF_L) and self.org != self.goal)
        astray = not strike and self.per and self._astray(self.org if moves and self.org else self.per)

        if adlib and rules.st3:
            # Taud is told where a tremolo, a tremor or a Q has left the volume, and
            # what the first two swing about (a sample's lane: settle_roll_volumes).
            at = self.vol_set if cmd in (EFF_R, EFF_I) else self.vol
            if cell.vol == COL_EMPTY and self.stands not in (None, at) and not row.inst:
                cell.vol = self._after(at)
            self.stands = at

        # ── its ticks ──
        per0, org0, goal0 = self.per, self.org, self.goal
        fine = arg >= 0xE0
        vol0 = None
        hits, arrives, moved, silent, cut = [], 0, 0, None, 0
        for rep in range(reps + 1):
            for t in range(speed):
                now = rep * speed + t
                moved += t > 0
                if cmd in (EFF_E, EFF_F) and self.org and (t == 0) == fine:
                    by = (arg & 0xF if arg <= 0xF0 else (arg & 0xF) << 2) if fine else arg << 2
                    self.per = min(rules.longest, self.per + by) if cmd == EFF_E else max(0, self.per - by)
                    self.org = self.per
                    self._sends(now)
                    if self.per == 0 and silent is None:
                        silent = now
                elif (cmd in (EFF_G, EFF_L) and t and self.org and self.goal not in (0, self.org)
                      and (self.goal != 65535 or rules.st3)):
                    by = self.porta << 2
                    if self.org < self.goal:
                        self.org = min(self.goal, self.org + by)
                    else:
                        self.org = max(self.goal, self.org - by)
                    self.per = self.org
                    self._sends(now)
                    if self.org == self.goal:
                        arrives = arrives or moved
                elif cmd == EFF_J:
                    self.per = self._arpeggio(arg, t)
                    if now:
                        self._sends(now)
                elif cmd in (EFF_H, EFF_U, EFF_K) and t and self.org:
                    self.per = self._swing(cmd == EFF_U)
                    self._sends(now)
                elif cmd == EFF_R and t and self.vol_set:
                    self._tremolo(arg)
                elif cmd == EFF_I:
                    gates.append(self._tremor(arg))
                self.vol = max(0, min(64, self.vol + slides[t > 0]))
                if cmd == EFF_Q and self._retrigs(arg):
                    hits.append((now, self.vol))
                if sub == 0xC and x and t == x and not (adlib and rules.st3):
                    cut = cut or now    # (it stops a sample, cs:435A: nothing of the chip's)
                self.levels.append(self.vol)
                if t == 0 and rep == 0:
                    vol0 = self.vol
                if now == min(1, speed - 1):
                    early = self.org if moves and self.org else self.per
                self.at += tick * ST3_CLOCK / max(1, self._heard(self.per)) if self.per else 0
                if self._over():
                    lane.active = False

        # ── what the lane needs to do the same ──
        n = moved
        self._volume(cell, cmd, slides, vol0, reps)
        if astray and silent is None:
            n -= self._put_right(cell, cmd, early if cmd in (EFF_E, EFF_F) else per0 if not moves else org0)
        if cmd in (EFF_E, EFF_F):
            want = self._pitch(self.per or 1) + self.bias
            if lane.active and want != lane.pitch and self.per != per0 and silent != 0:
                op, step = lane.slide(want, reps + 1, 0xFFF) if fine else lane.slide(want, n)
                cell.add(op, 0xF000 | step if fine and step else step)
                if not fine and silent is None and len(cell.fx) < 2:
                    cell.add(*lane.slide_rest(want))
            if silent is not None:      # a period of nothing stops the voice
                if silent or cell.note != NOTE_NOP:
                    cell.add(TOP_S, 0xC000 | (min(15, max(1, silent)) << 8))
                else:
                    cell.note = NOTE_CUT
                lane.active, self.org = False, 0
        elif cmd in (EFF_G, EFF_L):
            self._glide(cell, cmd, arg, row, org0, goal0, arrives, n, strike, after)
        elif cmd in (EFF_H, EFF_U, EFF_K):
            self._vibrato(cell, cmd, arg, speed, reps, n)
        elif cmd == EFF_J and arg:
            self._write_arpeggio(cell, arg)
        elif cmd == EFF_Q:
            self._retrigger(cell, arg, hits, strike, speed * (reps + 1), adlib, after)
        elif cmd == EFF_R:
            sp = lfo_speed_byte(arg >> 4, n, speed * (reps + 1))
            # cs:417C: 255 × depth ÷ 128 of the 64 to each side, half
            # ProTracker's; R's peak is 127/512 for each of depth.
            dp = min(255, half_up(255 * (arg & 0xF) / 128 * 512 / 127))
            if sp and dp and (self.vol_set or not rules.st3):
                cell.add(TOP_R, (sp << 8) | dp)
        elif cmd == EFF_I and rules.st3:
            cell.add(TOP_I, lane.fit_tremor(gates, arg >> 4, arg & 0xF))
        elif sub == 0x8 or cmd in (EFF_X, EFF_P):
            self._panning(cell, cmd, arg, n, reps)
        elif not (cmd == EFF_S and sub in (0x2, 0xD)) and cmd not in (EFF_D, EFF_O, EFF_HELD):
            self._stand_alone(cell, cmd, arg)
        if self.pan_past and cell.pan == COL_EMPTY:
            cell.pan, self.pan_past = pcol_set(self.pan), False
        worked_out = bool(self.smp and (row.inst or 0 <= row.vol <= 64))
        self._take_volume(cell, worked_out and delay < 0 or bool(slides[0]),
                          worked_out and 0 < delay < speed or moved and (bool(slides[1]) or cmd in (EFF_I, EFF_R))
                          or any(t for t, _ in hits))
        if cut:
            lane.active, lane.target, lane.running = False, None, False
            self.stopped = not adlib
        swings = rules.st3 and cmd in (EFF_R, EFF_I)
        self._follow_level(cell, cmd, arg, struck_at if cmd == EFF_Q else self.vol_set if swings else vol0,
                           slides, moved, reps, adlib, cut, swings and self.vol != self.vol_set)
        if cmd in (0, EFF_D):
            self.count = 0
        elif sub in (0xC, 0xD) and rules.st3:
            # The cut and the delay count down in the very byte Q counts up in
            # (cs:434B, 4362, 42BD: [si+2E]).
            self.count = max(0, x - (speed - 1))
        if adlib and rules.st3 and cmd in (EFF_D, EFF_K, EFF_L):
            self.stands = self.vol
        if strike and delay < 0 and cmd != EFF_Q:
            self.primed = (cell, speed * (reps + 1))
        return cell

    def _over(self) -> bool:
        """The sample has run out."""
        ins = self._inst(self.smp)
        return (ins is not None and ins.itype == S3M_TYPE_PCM and
                not ins.loop and self.at >= ins.frames)

    def _astray(self, period: int) -> bool:
        """The lane does not stand at `period`: after an arpeggio, or a note
        heard late."""
        lane = self.lane
        return (lane.active and not lane.running and
                abs(self._pitch(period) + self.bias - lane.pitch) > OUT_OF_PLACE)

    def _put_right(self, cell, cmd: int, period: int) -> int:
        """Bring the lane to `period` at once. A fine slide would be drawn out
        over the row (engine spec §8.8), but for one beside an arpeggio; a
        glide of the greatest speed lands on the row's second tick, where the
        row has no glide of its own. Returns the slide ticks that took."""
        lane, want = self.lane, note_pitch(self._pitch(period) + self.bias)
        if cmd in (EFF_J, EFF_G, EFF_L):
            op, step = lane.slide(want, 1, 0xFFF)
            if step:
                cell.add(op, 0xF000 | step)
        elif cell.note == NOTE_NOP and cell.add(TOP_G, 0xFFFF, front=True):
            cell.note = lane.pitch = want
            lane.g, lane.target = 0xFFFF, None      # (that was Taud's target; a G names its own again)
            return 1
        return 0

    def _finetune(self, cell, x: int, strike: bool) -> None:
        """S2x replaces the sample's rate, until the next instrument number.
        ST3 works the sounding note's period out with the OLD rate, so it stays
        (cs:43AA), and takes it for the note's own: what a vibrato or an arpeggio
        had made of it (`_swing`) is there until the next note."""
        if not self.smp or self._is_adlib(self.smp) and not self.rules.st3:
            return
        self.rate = ST3_FINETUNES[x]
        if self.rules.finetune_waits:
            self.org = self.per
            return
        if not strike:
            return
        period = self._period(self.note)
        self.per = self.org = self.goal = period
        ins = self._inst(self.smp)
        if ins.rate == 8363:
            if x:                   # S $2x is added to the sample's own tuning
                cell.add(TOP_S, 0x2000 | ((x ^ 8) << 8))
            self.lane.pitch = self._pitch(period)
        else:
            cell.note = self.goal_note = self._name(self.note, self.smp)
            self.lane.pitch = cell.note
        self.bias = 0.0

    # ── volume ──
    def _volume_slide(self, cmd: int, arg: int) -> tuple:
        """What D, K and L (cs:3F1A) add on a row's first tick and on each
        of the others. Down wins where both nibbles are set."""
        if cmd not in (EFF_D, EFF_K, EFF_L):
            return (0, 0)
        hi, lo = arg >> 4, arg & 0xF
        if lo == 0xF:
            first, later = (hi, 0) if hi else (-lo, -lo)
        elif hi == 0xF:
            first, later = (-lo, 0) if lo else (hi, hi)
        else:
            later = -lo if lo else hi
            first = later if self.rules.fast_slides else 0
        if cmd != EFF_D and (self.rules.st3 or later):
            first = 0       # K and L do not run on the first tick: no fine slides
        return (first, later)

    def _volume(self, cell, cmd: int, slides: tuple, vol0: int, reps: int) -> None:
        """The first tick's part of a volume slide, and D's for the others."""
        first, later = slides
        if cmd == EFF_D and first and first == later and abs(first) == 15:
            cell.add(TOP_D, 0xF000 if first > 0 else 0x0F00)    # Taud's acts on the first tick too
            return
        fine = (0xF0 | -first if first < 0 else first << 4 | 0xF) << 8
        if first and reps and first != -15:
            cell.add(TOP_D, fine)       # on each repeat's first tick, which the column rests on
            if later and cell.vol == COL_EMPTY:
                cell.vol = vcol_slide(later)
                return
        elif first and cell.vol != COL_EMPTY:
            cell.vol = self._after(vol0)
        elif first and (later or cmd != EFF_D or first == -15):
            cell.vol = vcol_fine64(first)
        elif first:
            cell.add(TOP_D, fine)
        if cmd == EFF_D and later:
            if abs(later) == 15 and cell.vol == COL_EMPTY:
                cell.vol = vcol_slide(later)
            else:
                cell.add(TOP_D, slide_nibble(later))

    def _follow_level(self, cell, cmd: int, arg: int, start: int, slides: tuple, moved: int,
                      reps: int, adlib: bool, cut: int, left: bool) -> None:
        """The row as settle_roll_volumes reads it. A cut (SCx) stops ST3's voice
        and leaves its volume alone (ST3.EXE 3.21: the speed goes to 0, avol
        stays), where Taud's takes the volume to 0: the next note without an
        instrument number has to bring it back, and nothing before it may.
        `left`: a tremolo or a tremor has moved ST3's volume, for good, and Taud's
        for its row alone."""
        first, later = slides
        x, by = arg >> 4, 4 * (later * moved + first * reps)
        hits = len(self.lane.hits) if cmd == EFF_Q else 0

        def play(level):
            for _ in range(hits):
                level = taud_roll(x, level)
            return 0 if cut else max(0, min(VOL_MAX, level + by))

        column, sets = cell.vol[0], cell.vol != COL_EMPTY and cell.vol[0] == SEL_SET
        cell.level = {
            'start': cell.vol[1] if sets else vol_from64(start), 'fine': 4 * first, 'play': play,
            'said': sets or bool(cell.inst) or adlib or cell.note == NOTE_CUT,
            'free': not self.stopped and (cell.vol != COL_EMPTY and column == SEL_FINE or
                                          cell.vol == COL_EMPTY and (not first or cmd == EFF_D and not (later or reps))),
            'strays': bool(cut or left or hits and x not in (0, 8))}

    def _after(self, volume: int) -> tuple:
        now, self.vol = self.vol, volume
        level = self._level()
        self.vol = now
        return level

    def _slide_beside(self, cell, cmd: int, arg: int) -> None:
        """K's or L's volume slide, where the command itself is not used."""
        later = self._volume_slide(cmd, arg)[1]
        if not later:
            return
        if cell.vol == COL_EMPTY:
            cell.vol = vcol_slide(later)
        elif not cell.add(TOP_D, slide_nibble(later)):
            cell.fx[1] = (TOP_D, slide_nibble(later))

    # ── pitch ──
    def _glide(self, cell, cmd: int, arg: int, row, org0: int, goal0: int, arrives: int,
               n: int, strike: bool, after) -> None:
        """G and L. Unlike ProTracker's, the target stays: the last note named,
        to which a G after other slides goes back."""
        lane, was = self.lane, self.lane.g
        if goal0 == 65535 and self.org != org0 and lane.active and n:
            # After ^^^ the target is no note but the longest period there is
            # (ds:[si+20] = FFFF), and a G goes down towards it, for good, once a
            # number alone has brought the sample back (recorded on both cards).
            want = self._pitch(self.org) + self.bias
            cell.add(*lane.slide(want, n))
            if cmd == EFF_L:
                self._slide_beside(cell, cmd, arg)
            elif len(cell.fx) < 2:
                cell.add(*lane.slide_rest(want))
            return
        noted = row.note < S3M_NOTE_OFF and not strike
        note = speed = 0
        if lane.active and not strike and org0 and goal0 not in (0, 65535) and n:
            if org0 != goal0 and not self.porta and not arrives:
                pass                        # before any speed: G $0000 would be the last one
            elif org0 != goal0:
                on = after is None or after.effect in (EFF_G, EFF_L) or (
                    after.note < S3M_NOTE_OFF and not (after.effect == EFF_S and after.effect_arg >> 4 == 0xD))
                by = (self.porta << 2) * (1 if goal0 > org0 else -1)
                way = [self._pitch(org0 + by * t if t < arrives else goal0) + self.bias for t in range(1, arrives + 1)]
                note, speed = lane.glide(self.goal_note, self._pitch(self.org) + self.bias, arrives, n, on, way)
                if arrives:
                    self.bias = self.goal_note - self._pitch(self.org)
                note = note or (lane.target or self.goal_note if noted else 0)
            elif self._is_adlib(self.smp) and self.rules.adlib_glide_waits and self.per != self.org:
                pass                    # not yet heard: _put_right, on a later row
            else:
                speed = max(1, min(0xFFFF, half_up((self.porta << 2) * 4096 / math.log(2) / org0)))
                note = self.goal_note if noted else 0
                lane.rest(note, speed, n)
            if speed:
                cell.glide = lane.glided
                cell.glide.units = self.porta
        if note:
            cell.note = note_pitch(note)
        # (A tone portamento goes in the first slot: Taud before 2026-12-31 read it in no other.)
        if cmd == EFF_G:
            if speed:
                cell.add(TOP_G, speed, front=True)
            return
        later = self._volume_slide(cmd, arg)[1]
        if speed and speed == was and later and abs(later) != 15:
            cell.add(TOP_L, slide_nibble(later), front=True)
            return
        if speed:
            cell.add(TOP_G, speed, front=True)
        self._slide_beside(cell, cmd, arg)

    def _vibrato(self, cell, cmd: int, arg: int, speed: int, reps: int, n: int) -> None:
        """H, U and K. The depth is a number of periods (cs:4050), so it is
        more of a pitch the higher the note; K is H, whatever U did."""
        lane = self.lane
        sp = lfo_speed_byte(self.vib >> 4, n, speed * (reps + 1))
        swing = 255 * (self.vib & 0xF) / (16 if self.rules.old_vibrato else 32)
        dp = period_depth(swing, self.org) if self.org else 0
        plays = bool(sp and dp and n)
        later = self._volume_slide(cmd, arg)[1]
        if cmd == EFF_K and plays and lane.hu == (sp, dp) and later and abs(later) != 15:
            cell.add(TOP_K, slide_nibble(later), front=True)
        else:
            if plays:
                cell.add(TOP_U if cmd == EFF_U else TOP_H, sp << 8, front=True)     # its depth: wave_beside
                lane.hu = (sp, dp)
            if cmd == EFF_K:
                self._slide_beside(cell, cmd, arg)
        if plays:
            # The waveform goes beside every vibrato: ST3's default shape — its
            # sine, down first — is not Taud's, and one written once would be
            # missed by playback started later.
            wave_beside(cell, lane, st3_vibrato_s_arg(self.wave), dp)

    def _lfo(self, wave: int, speed: int):
        """The table's value for this tick, and the counter moved on (cs:4114, 40A3).
        None for the random shape, and for as long as it has the counter."""
        if self.phase_over and not wave & 4:
            self.phase = 0
        self.phase_over = False
        at, self.phase = self.phase, None if self.phase is None or wave & 3 == 3 else (self.phase + speed) % 64
        return None if self.phase is None else ST3_WAVES[wave & 3][at]

    def _tremolo(self, arg: int) -> None:
        """One tick of R (cs:417C). ST3's volume IS where the swing has it, and stays
        there. (Another tracker's goes back.)"""
        value = self._lfo(self.wave_r, arg >> 4)
        if value is not None and self.rules.st3:
            by, about = value * (arg & 0xF) >> 7, min(63, self.vol_set)
            at = max(0, min(63, about + by))
            self.vol = 64 if at == 63 else at       # (its 63 is a full 64)

    def _tremor(self, arg: int) -> bool:
        """One tick of I, the first included (cs:41F4): whether the note is heard.
        A shut gate is a volume of 0, and that too stays."""
        if self.gate_left:
            self.gate_left -= 1
        else:
            self.gate = not self.gate
            self.gate_left = arg >> 4 if self.gate else arg & 0xF
        if self.rules.st3:
            self.vol = self.vol_set if self.gate else 0
        return self.gate

    def strike_now(self, cell, note: float) -> None:
        """An AdLib note whose key goes down without a note in the pattern."""
        self.late, self.owed, cell.note = False, False, note
        cell.inst = self.smp if self.smp != self.lane.inst else cell.inst
        self.bias = cell.note - self._pitch(self.org)
        self.lane.strike(cell.note, self.smp)
        self._sends(0, 'strike')

    def strike_again(self, cell, at: int, note: float, speed: int) -> bool:
        """The key of a note a drum let go on this row is set again on tick `at`: the
        cell waits for it, with the command that sets it. False where it cannot."""
        before = next((arg >> 8 & 0xF for op, arg in cell.fx if op == TOP_S and arg >> 12 == 0xD), 0)
        if not 0 < at < min(16, speed) or cell.note > NOTE_FASTFADE and before < at - 1:
            return False
        swings = any(fx[0] in (TOP_H, TOP_U, TOP_K, TOP_J) for fx in cell.fx)
        cell.note = note_pitch(self._pitch(self.org) + self.bias) if swings else note
        cell.fx = [(TOP_S, 0xD000 | at << 8)] + [fx for fx in cell.fx if fx[0] != TOP_S][:1]
        self.lane.strike(cell.note)
        return True

    def _swing(self, fine: bool) -> int:
        """The period a vibrato is at on this tick (cs:4050). ST3 leaves it there
        till a row without a command, or with D, puts the note's own back, and what
        comes between starts from it: an E or F slides on, and an S2x makes it the
        note's own. Another tracker's goes back at the end of the row."""
        value = self._lfo(self.wave, self.vib >> 4)
        if value is None or not self.rules.st3:
            return self.org
        shift = (7 if fine else 5) - self.rules.old_vibrato
        return max(1, self.org + (value * (self.vib & 0xF) >> shift))

    def _arpeggio(self, arg: int, t: int) -> int:
        """s_arp: from the last NOTE, wherever slides have taken the channel."""
        return min(self.rules.longest, self._up((0, arg >> 4, arg & 0xF)[t % 3]))

    def _up(self, by: int) -> int:
        """The period `by` semitones over the last note, before any limit."""
        semis = (self.note >> 4) * 12 + (self.note & 0xF) + by
        return self._period_asked((semis // 12) << 4 | semis % 12)

    def _write_arpeggio(self, cell, arg: int) -> None:
        if not self.per:
            return

        def heard(by: int) -> float:
            """An arpeggio's notes stop at the limits like any other (cs:5994)."""
            note, base = self._up(by), self._up(0)
            if self._heard(note) == note and self._heard(base) == base:
                return by
            return (self._pitch(note) - self._pitch(base)) * 12 / 4096
        add_arpeggio(cell, heard(arg >> 4), heard(arg & 0xF))   # (beside a fine slide there is one slot)

    # ── retrigger ──
    def _retrigs(self, arg: int) -> bool:
        """s_retrig, on every tick; True where the note is struck again."""
        if arg & 0xF == 0 or arg & 0xF > self.count:
            self.count += 1
            return False
        self.count = 1
        x = arg >> 4
        if x in ST3_RETRIG_MUL:
            self.vol = self.vol * ST3_RETRIG_MUL[x] >> 4
        else:
            self.vol += ST3_RETRIG_ADD[x]
        self.vol = max(0, min(64, self.vol))
        self.at = 0.0
        return True

    def _retrigger(self, cell, arg: int, hits: list, strike: bool, ticks: int, adlib: bool, after) -> None:
        """Q, over the row's `ticks` ticks. ST3 counts up and Taud down, a note
        beside a Q starts Taud's count again and never ST3's, and ST3's goes
        back to 0 on a row with no command: so the interval is the one that
        strikes on ST3's ticks from where Taud's countdown stands. Where that
        is nowhere useful, the last note is given a Q that only sets it going,
        or the first strike is written as a note."""
        lane, x = self.lane, arg & 0xF0
        lane.hits = set()
        if not self.loaded or self.stopped or not self.org:
            return
        if adlib and self.rules.st3:
            return                      # cs:42C2 only moves the sample: no new key-on
        want = {t for t, _ in hits}
        if 0 in want and strike:
            want.discard(0)
            if cell.fx and cell.fx[0][0] == TOP_O:
                cell.fx.pop(0)          # it starts again, from the beginning
        then = None
        if after is not None and after.effect == EFF_Q and after.note == S3M_NOTE_EMPTY:
            y = (after.effect_arg or self.info) & 0xF
            then = max(0, y - self.count) if y else None
        load = 0 if strike else None
        if want and not strike and not self._strikes_at(want, ticks):
            first = min(want)
            if self.primed and first + self.primed[1] <= 15 and len(self.primed[0].fx) < 2:
                note, length = self.primed
                note.add(TOP_Q, (first + length) << 8)
                lane.retrig = first + 1
            else:
                load = first
                want.discard(first)
                cell.note = note_pitch(self._pitch(self.per) + self.bias)
                lane.strike(cell.note)
                if first:
                    cell.add(TOP_S, 0xD000 | (first << 8))
                if x and (cell.vol == COL_EMPTY or cell.vol[0] == SEL_SET):
                    cell.vol = self._after(hits[0][1])
        if want or then is not None:
            every = lane.fit_retrig(want, ticks, load, then)
            if every and cell.add(TOP_Q, (x | every) << 8):
                self.primed = None
            else:
                lane.hits = set()
        if hits:
            lane.active = True

    def _strikes_at(self, want: set, ticks: int) -> bool:
        return any(self.lane.run_retrig(y, ticks)[0] == want for y in range(1, 16))

    # ── the rest ──
    def _stand_alone(self, cell, cmd: int, arg: int) -> None:
        """The commands that need nothing of the channel."""
        if cmd == EFF_S and arg >> 4 == 0x3:
            self.wave = arg & 0xF
        elif cmd == EFF_S and arg >> 4 == 0x4:
            self.wave_r = arg & 0xF
        elif cmd == EFF_S and arg >> 4 == 0xC and self.rules.st3 and self._is_adlib(self.smp):
            return
        elif cmd == EFF_V and self.song.lanes:
            return                      # each lane says its share itself: _take_volume
        cell.add(*encode_effect(cmd, arg, self.rules))

    def _take_volume(self, cell, first: bool, later: bool) -> None:
        """ST3's global volume is not the mixer's: a channel takes it in where its own
        volume is worked out (cs:5A8E), at an instrument number, a volume or a slide
        of it, and a note that is held does not hear of a V before (recorded on both
        cards). So a lane's share is its own, M. `first`, `later`: worked out on the
        row's first tick, on others. An AdLib channel never takes it."""
        if not self.song.lanes or self.takes != S3M_TYPE_PCM:
            return
        if first or later:
            self.loudness = self.song.volume_next if later else self.song.volume
        if self.loudness != self.lane_volume and cell.add(TOP_M, vol_from64(self.loudness) << 8):
            self.lane_volume = self.loudness

    def _panning(self, cell, cmd: int, arg: int, moved: int, reps: int) -> None:
        """S8x, X and P, all in the panning column: a channel has one place,
        and Taud adds its lane's (S $80xx, P) to the column's. The channel stops
        at the edges and Taud's note axis does not, so the first free column
        after a slide past one states it."""
        if cmd == EFF_P:
            was, self.pan_slide = cell.pan, arg or self.pan_slide
            left, right = self.pan_slide >> 4, self.pan_slide & 0xF
            # 64ths there, and Taud counts to 255: 4 for each of the parameter.
            if right == 0xF and left:
                by, times = -4 * left, reps + 1
                cell.pan = pcol_fine(by * times)        # the column's acts once
            elif left == 0xF and right:
                by, times = 4 * right, reps + 1
                cell.pan = pcol_fine(by * times)
            elif right and not left:
                by, times, cell.pan = 4 * right, moved, (SEL_UP, 4 * right)
            elif left and not right:
                by, times, cell.pan = -4 * left, moved, (SEL_DOWN, 4 * left)
            else:
                return
            to = self.pan + by * times
            at, self.pan = self.pan, max(0, min(255, to))
            if was != COL_EMPTY or self.pan == at or self.pan_past:
                # A column holds one thing: beside a pan, or on the way back
                # from an edge Taud's axis ran past, where the slide ends.
                cell.pan = pcol_set(self.pan)
                self.pan_past = False
            else:
                self.pan_past = not 0 <= to <= 255
            return
        if cmd == EFF_S:
            self.pan = (arg & 0xF) * 17
        elif arg <= 0x80 or arg == 0xA4:
            # Seven bits in an S3M: $80 is hard right, $A4 surround, on no side.
            self.pan = 128 if arg == 0xA4 else min(255, arg * 2)
        else:
            return
        cell.pan = pcol_set(self.pan)
        self.pan_past = False


class ST3Drum(ST3Channel):
    """An AdLib drum channel (cs:4D2E, 4F64). It knows a strike and nothing else: no
    volume, no slide, no retrigger and no key-off reach the chip, a G keeps its note
    from being struck and an L does not, and an instrument number alone is silent.
    What a strike sounds like is the chip's business (ST3Chip)."""

    def __init__(self, instruments: list, rules: S3MRules, pan: int, song: ST3Song, kind: int):
        super().__init__(instruments, rules, pan, song, kind)
        self.drum, self.takes, self.on = ST3_DRUMS.get(kind, (0, -1, 0))
        self.op = int(self.drum in ST3_DRUMS_THAT_RING)     # the carrier, or the modulator
        self.numbered = False   # the row has an instrument number
        self.struck_at = 0
        self.quiet = False      # Taud's lane is under full volume (ST3Chip._sounds_again)
        self.ends = 0           # how the next row begins, where a note was to end behind this one

    def row(self, row, speed: int, tick: float, reps: int, after) -> LaneCell:
        cell, song, cmd, raw = LaneCell(), self.song, row.effect, row.effect_arg
        cell.level = {'start': VOL_MAX, 'fine': 0, 'play': lambda level: level,
                      'said': True, 'free': False, 'strays': False}
        self.writes, self.numbered = [], bool(row.inst)
        self.info = raw or self.info
        arg = self.info if cmd in ST3_SHARED_EFFECTS else raw
        at = arg & 0xF if cmd == EFF_S and raw >> 4 == 0xD else 0
        plays = at < speed and (at or cmd != EFF_S or raw >> 4 != 0xD)
        if plays and row.inst:
            ins = self._inst(row.inst)
            self.smp = row.inst if ins is not None and ins.itype == self.takes else 0
            if self.smp and self.patch != self.smp:
                self.writes.append((at, 'load', self.smp))
            self.patch = self.smp
        strikes = plays and self.smp and cmd != EFF_G and row.note < S3M_NOTE_OFF and row.note & 0xF < 12 and song.adlib
        if strikes:
            self.rate = self._inst(self.smp).rate
            self.per = self._period(row.note)
            cell.note, self.struck_at = self._name(row.note, self.smp), at
            self._sends(at, 'strike')
            lets_go = NOTE_KEYOFF if self.op else NOTE_CUT
            self.ends = lets_go if at + 1 >= speed else 0
            if at or not self.ends:         # (S $Dx01 the key-off a tick after, S $Dx11 the cut)
                cell.add(TOP_S, 0xD000 | at << 8 | (0 if self.ends else 0x01 if self.op else 0x11))
        elif self.ends:
            cell.note, self.ends = self.ends, 0
        if plays and row.note == S3M_NOTE_OFF and song.adlib:
            self.writes.append((at, 'off', self.sent))
        if cmd in (EFF_A, EFF_B, EFF_C, EFF_T, EFF_V) or cmd == EFF_S and arg >> 4 in (0xB, 0xE):
            self._stand_alone(cell, cmd, arg)   # the song's own
        return cell

    def stop(self, cell, at: int) -> None:
        """A melody has struck the channel of the chip the drum rings on."""
        if cell.note <= NOTE_FASTFADE:
            end_note(cell, at, NOTE_CUT)
        elif self.struck_at < at:
            self.ends = NOTE_CUT


# ── The song, in the order it is played ──────────────────────────────────────

def _is_s(cell, sub: int) -> bool:
    return cell.effect == EFF_S and cell.effect_arg >> 4 == sub


def st3_order(h, channels: list) -> list:
    """The order ST3 runs its channels in: L1…L8, R1…R8, then the AdLib ones,
    whatever columns they are written in."""
    return sorted(channels, key=lambda ch: h.channel_settings[ch] & 0x1F)


def settle_rows(grids: list, order: list) -> None:
    """In-place: one speed, tempo, jump, break and row delay a row. ST3's last
    channel wins the first four and its FIRST the delay (cs:4340; SE0 is
    none at all), counted in its own order, where Taud's lanes go by number."""
    for grid in grids:
        for r in range(PATTERN_ROWS):
            cells = [grid[ch][r] for ch in order]
            for c in cells:
                if c.effect == EFF_C and st3_break_row(c.effect_arg) is None:
                    c.effect = 0
            for groups in ([c for c in cells if c.effect == EFF_A and c.effect_arg],
                           [c for c in cells if c.effect == EFF_T and c.effect_arg >= 0x20],
                           [c for c in cells if c.effect == EFF_B],
                           [c for c in cells if c.effect == EFF_C],
                           [c for c in cells if _is_s(c, 0xE)
                            and c.effect_arg & 0xF][::-1]):
                for c in groups[:-1]:
                    c.effect = 0    # its parameter is still remembered
            for c in cells:
                if c.effect_arg == 0xE0 and c.effect == EFF_S:
                    c.effect = 0


def _flow_commands(grids: list, order: list):
    """What flow_screamtracker and flow_taud read of a row."""
    recalls = any(c.effect == EFF_S and not c.effect_arg for grid in grids for ch in order for c in grid[ch])

    def cmds(cue: int, row: int) -> list:
        out = []
        for ch in order:
            c = grids[cue][ch][row]
            if recalls and c.effect_arg:
                out.append((ch, 'M', c.effect_arg))         # one memory for every effect
            if c.effect == EFF_B:
                out.append((ch, 'B', c.effect_arg))
            elif c.effect == EFF_C:
                out.append((ch, 'C', st3_break_row(c.effect_arg)))
            elif c.effect == EFF_STOP:
                out.append((ch, 'X', 0))
            elif _is_s(c, 0xB):
                out.append((ch, 'L', c.effect_arg & 0xF))
            elif _is_s(c, 0xE):
                out.append((ch, 'E', c.effect_arg & 0xF))
            elif c.effect == EFF_S and not c.effect_arg:
                out.append((ch, 'S', 0))
        return out
    return cmds


def _out_of_flow(cell, repeats: int, recalled=None):
    """A copy of a cell with no jump, break or pattern loop, its row delay
    `repeats` long (lay_out_walk). The parameter stays: ST3 remembers it."""
    cell = copy.copy(cell)
    if recalled is not None:
        cell.effect_arg = recalled
    if cell.effect in (EFF_B, EFF_C, EFF_STOP) or _is_s(cell, 0xB):
        cell.effect = 0
    elif _is_s(cell, 0xE):
        cell.effect_arg = 0xE0 | min(15, repeats)
    return cell


def play_through(grids: list, lengths: list, walk: list, instruments: list,
                 rules: S3MRules, channels: list, pans: list, speed: int, tempo: int,
                 song: ST3Song, kinds: list, volume: int, by_lane: bool) -> list:
    """Every cell as Taud's: [cue][lane][row] → LaneCell. The rows are played
    in `walk`'s order, the first time through being the one that is written (but
    for its glides: settle_glides); rows the song never reaches are played
    on their own after it. `kinds` are the channels' types, `volume` the header's
    global volume, and `by_lane` says that each lane is given its own share of it."""
    in_order = sorted(range(len(channels)), key=lambda v: kinds[v] & 0x1F)
    cells = [[[None] * PATTERN_ROWS for _ in channels] for _ in grids]
    begun = (speed, tempo)
    looped, passes = looped_rows(walk), {}

    def play(steps, speed, tempo):
        song.begin(volume, by_lane)
        lanes = [(ST3Drum if rules.st3 and kind > 24 else ST3Channel)(instruments, rules, pan, song, kind)
                 for pan, kind in zip(pans, kinds)]
        for column, lane in enumerate(lanes):
            lane.column = column
        chip = ST3Chip(song, lanes)
        for i, (cue, row, reps) in enumerate(steps):
            rows = [grids[cue][ch][row] for ch in channels]
            longer = 0
            for c in rows:
                if c.effect == EFF_A and c.effect_arg:
                    speed = c.effect_arg
                elif c.effect == EFF_T and c.effect_arg >= 0x20:
                    tempo = c.effect_arg
                elif _is_s(c, 0x6) and not rules.st3:
                    longer += c.effect_arg & 0xF
            after = steps[i + 1] if i + 1 < len(steps) else None
            fresh = song.keeps = cells[cue][0][row] is None
            song.adlib = song.adlib or any(15 < kinds[v] < 26 and (c.note != S3M_NOTE_EMPTY or c.inst or c.vol >= 0 or c.effect)
                                           for v, c in enumerate(rows))
            if speed > 1:               # V has no first tick (cs:3BAF)
                for v in in_order:
                    if rows[v].effect == EFF_V and rows[v].effect_arg <= 64:
                        song.volume_next = rows[v].effect_arg
            row_cells = []
            for v, lane in enumerate(lanes):
                pan = lane.pan
                made = lane.row(rows[v], speed + longer, 2.5 / tempo, reps,
                                grids[after[0]][channels[v]][after[1]] if after else None)
                if steps is walk:
                    passes.setdefault((cue, v, row), []).append((i, made))
                    if (cue, row) in looped:
                        lane.lane.g = 0
                if fresh:
                    # Where the lane stands is said again at the top of every
                    # cue, for playback started there.
                    if row == 0 and (made.pan == COL_EMPTY or made.pan[0] != SEL_SET):
                        made.pan = pcol_set(pan if made.pan == COL_EMPTY else lane.pan)
                    cells[cue][v][row] = made
                row_cells.append(made)
            chip.row(row_cells, speed, (speed + longer) * (reps + 1), 2.5 / tempo * 49716)
            song.volume = song.volume_next

    if channels:
        play(walk, *begun)
        rest = [(cue, row, 0) for cue in range(len(grids)) for row in range(lengths[cue])
                if cells[cue][0][row] is None]
        while rest:
            n = next((k for k in range(1, len(rest)) if rest[k][0] != rest[k - 1][0]
                      or rest[k][1] != rest[k - 1][1] + 1), len(rest))
            play(rest[:n], *begun)
            rest = rest[n:]
        levels = [{} for _ in channels]         # each lane's rows by their place in the walk
        for (cue, v, row), times in passes.items():
            for i, made in times:
                levels[v][i] = {'key': (cue, row), **made.level}
        for v, played in enumerate(levels):
            if any(level['strays'] for level in played.values()):
                for (cue, row), at in settle_roll_volumes([played[i] for i in sorted(played)]).items():
                    cell = cells[cue][v][row]
                    if cell.vol == COL_EMPTY and cell.level['fine']:    # the fine D is in it
                        cell.fx = [fx for fx in cell.fx if fx[0] != TOP_D]
                    cell.vol = vcol_set(at)
        changed, paused, nearer = settle_glides(cells, walk, passes, looped)
        if changed:
            vprint(f"    {changed} tone portamento(s) in a loop written for all of its passes")
        if paused or nearer:
            vprint(f"    {paused} tone portamento(s) paused short of their note, {nearer} given a nearer one")
    return cells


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
        warn('poolShrunk', f"  info: sample bin overflow ({total} bytes); resampling all by {ratio:.4f}",
             percent=round(100 * ratio))
        slot_ratios[0] = ratio
    for i, inst in pcm_insts:
        # An instrument holds 65535 frames at 65535 Hz.
        r = min(ratio, 65535 / len(inst.sample_data), 65535 / inst.c2spd)
        if r == 1.0:
            continue
        # Each looped sample gets the ratio that keeps its loop a whole
        # number of frames (taud_common.loop_resample_ratio).
        r = loop_resample_ratio(r, [(inst.loop_begin, inst.loop_end)] if (inst.flags & 1) else [])
        if ratio == 1.0:
            vprint(f"  info: '{inst.name}' is {len(inst.sample_data)} frames at {inst.c2spd} Hz, "
                   f"more than an instrument's 65535; resampling by {r:.4f}")
        inst.sample_data  = resample_linear(inst.sample_data, r)
        inst.length       = len(inst.sample_data)
        inst.loop_begin, inst.loop_end = scale_loop(inst.loop_begin, inst.loop_end, r, inst.length)
        inst.c2spd        = max(1, round(inst.c2spd * r))
        slot_ratios[i + 1] = r

    for _, inst in pcm_insts:
        if inst.flags & 1:
            inst.sample_data = guard_loop(inst.sample_data, inst.loop_begin, inst.loop_end)
            inst.length      = len(inst.sample_data)

    # The smallest pool (8…256 MiB, item 427) that holds them all.
    pool_size  = pool_size_for(sum(len(inst.sample_data) for _, inst in pcm_insts))
    sample_bin = bytearray(pool_size)
    offsets    = {}
    pos        = 0
    for idx, inst in pcm_insts:
        n = min(len(inst.sample_data), pool_size - pos)
        if n <= 0:
            warn('poolFull', f"  warning: sample bin full, dropping '{inst.name}'",
                 inst.name.strip() or f'#{idx + 1}')
            offsets[idx] = 0
            inst.length  = 0
            continue
        sample_bin[pos:pos+n] = inst.sample_data[:n]
        offsets[idx] = pos
        if n < len(inst.sample_data):
            warn('poolFull', f"  warning: '{inst.name}' truncated from {len(inst.sample_data)} to {n}",
                 inst.name.strip() or f'#{idx + 1}')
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

    return bytes(sample_bin) + bytes(inst_bin), offsets, slot_ratios


def channel_pan(h, ch: int) -> int:
    """A channel's azimuth (0 left … 255 right): the panning table's nibble
    where it names one, else ST3's own places for its left and right channels,
    3 and 12 of 15 (TECH.DOC). A mono song has none, and nor has an AdLib
    channel: the chip has one output."""
    kind = h.channel_settings[ch] & 0x7F
    if kind >= 16 or not h.master_vol & 0x80:
        return 128
    if ch < len(h.pan_values) and h.pan_values[ch] & 0x20:
        return (h.pan_values[ch] & 0xF) * 17
    return 51 if kind < 8 else 204


def mixing_volume(h, instruments: list) -> int:
    """The song's mixing volume from the header's master volume, $30 being
    this converter's 180. Mono is 8/11 of stereo (TECH.DOC: "in stereo, the
    mastermul is internally multiplied by 11/8"). On a GUS the header's volume
    does nothing ("only affects the SoundBlaster"; recorded), so a song saved
    with one, which its samples' GUS addresses tell, is mixed at $30 here."""
    addresses = 0
    for inst in instruments:
        if inst is not None and inst.itype == S3M_TYPE_PCM:
            addresses |= inst.gus
    level = h.master_vol & 0x7F
    if level == 0 or (h.cwt_v >> 12 == 1 and addresses > 1):
        return 180
    return max(1, min(255, half_up(180 * level / 48 * (1 if h.master_vol & 0x80 else 8 / 11))))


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
    """Return callable(pat_idx) → (orders its jumps lead to, whether the song
    never goes on from it to the next), for `detect_subsongs`."""
    def fn(pat_idx: int):
        if not 0 <= pat_idx < len(patterns):
            return set(), False
        return order_edges(patterns[pat_idx][:32], PATTERN_ROWS, EFF_B, EFF_C)
    return fn


def _build_song_payload_s3m(h: S3MHeader, patterns_template: list,
                            positions: list, sample_ratio: dict,
                            instruments: list, rules: S3MRules, active_channels: list,
                            song: ST3Song, *, song_label: str = 'song') -> tuple:
    """Build pattern bin + cue sheet + song-entry kwargs for one subsong.

    Returns (pat_comp, cue_comp, entry_kwargs). The caller fills in
    `song_offset` from the global layout.

    Every cue gets a PRIVATE copy of its pattern, so a pattern played in
    several places is played in each of them from where the channels stand
    there; deduplicate_patterns merges the copies that come out alike. The
    copies also keep `patterns_template` intact for the next subsong.
    """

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
    pats = [copy_cells(patterns_template[src]) for src in cue_list]

    # Bxx remap: target source-position → cue-index, past any marker. Cross-subsong
    # jumps clamp to cue 0 (loop the subsong rather than jump out of bounds).
    crossings = 0
    for grid in pats:
        for ch in range(min(32, len(grid))):
            for row in grid[ch]:
                if row.effect == EFF_B and row.effect_arg == 0xFF:
                    row.effect = EFF_STOP
                elif row.effect == EFF_B:
                    while row.effect_arg < h.order_count and h.order_list[row.effect_arg] == S3M_ORDER_SKIP:
                        row.effect_arg += 1
                    if row.effect_arg in pos_to_cue:
                        row.effect_arg = pos_to_cue[row.effect_arg] & 0xFF
                    else:
                        crossings += 1
                        row.effect_arg = 0
    if crossings:
        warn('jumps', f"  warning: [{song_label}]: {crossings} Bxx target(s) cross "
             f"subsong boundary; clamped to cue 0", count=crossings)

    # ── The walk ──
    speed, tempo = find_initial_bpm_speed(pats, h.initial_speed, h.initial_tempo)
    order = st3_order(h, active_channels)
    settle_rows(pats, order)
    lengths, jump = [PATTERN_ROWS] * len(pats), None
    walk = []
    if pats:
        ends = {cue for pos, cue in pos_to_cue.items()          # an end marker behind it: only a jump goes past
                if next((o for o in h.order_list[pos + 1:] if o != S3M_ORDER_SKIP), S3M_ORDER_END) == S3M_ORDER_END}
        theirs = flow_screamtracker(_flow_commands(pats, order), len(pats), last=ends)
        laid, jump = follow_flow(theirs, _flow_commands(pats, order), {i: (g, PATTERN_ROWS) for i, g in enumerate(pats)},
                                 32, S3MRow, _out_of_flow, song_label, _flow_commands(pats, active_channels))
        if laid:
            pats, lengths = [g for g, _ in laid], [n for _, n in laid]
        walk = flow_taud(_flow_commands(pats, active_channels), len(pats), lengths)[0]
    tempo = max(25, min(280, tempo))
    bpm_stored = (tempo - 25) & 0xFF
    vprint(f"  [{song_label}] initial speed={speed}, tempo(BPM)={tempo}")

    # ST3's volume 0…64 for the whole song. At 0 ST3.21 plays any file in
    # silence (recorded, with files stamped 3.01, 3.03 and 3.20). An old file's
    # is taken for full here, so that something is heard: our choice.
    global_vol = min(64, h.global_vol) if h.global_vol or h.cwt_v >= 0x1320 else 64

    C = len(active_channels)
    P_used = len(pats)
    kinds = [h.channel_settings[ch] & 0x7F for ch in active_channels]
    # Each lane takes ST3's global volume by itself (ST3Channel._take_volume) where
    # that is not the same as one volume over all of them.
    by_lane = rules.st3 and (any(c.effect == EFF_V and c.effect_arg <= 64 for g in pats for ch in active_channels for c in g[ch])
                             or global_vol != 64 and any(kind > 15 for kind in kinds))
    cells = play_through(pats, lengths, walk, instruments, rules, active_channels,
                         [channel_pan(h, ch) for ch in active_channels], speed, tempo,
                         song, kinds, global_vol, by_lane)
    if jump and C:              # beside the C, or on a lane with room
        cue, row, to = jump
        there = sorted((lane[row] for lane in cells[cue]), key=lambda c: all(op != TOP_C for op, _ in c.fx))
        if not any(c.add(TOP_B, to) for c in there):
            there[-1].fx[1] = (TOP_B, to)

    # Pattern bin: one pattern per cue and lane, merged by the dedupe below.
    pat_bin = bytearray()
    for lanes in cells:
        for rows in lanes:
            pat_bin += pack_lane(rows)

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

    entry_kwargs = dict(
        num_voices=C,
        num_patterns=num_taud_pats,
        bpm_stored=bpm_stored,
        tick_rate=speed,
        base_note=TUNING_C9,
        base_freq=TUNING_ST3,
        flags_byte=0x01,        # periods: ST3 has no linear slides
        pat_bin_comp_size=len(pat_comp),
        cue_sheet_comp_size=len(cue_comp),
        global_vol=vol_from64(64 if by_lane else global_vol),
        mixing_vol=mixing_volume(h, instruments),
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

    rules = S3MRules(h)
    song = ST3Song(instruments)

    # ── Detect subsongs ──────────────────────────────────────────────────────
    subsongs = detect_subsongs(h.order_list, _per_pattern_bxx_s3m(patterns),
                               terminators=(S3M_ORDER_END,),
                               skip_marker=S3M_ORDER_SKIP)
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
        song_payloads.append(_build_song_payload_s3m(
            h, patterns, ss['positions'], sample_ratio, instruments, rules,
            active_channels, song, song_label=label))

    # Which drums and shared registers there are, the songs have said by now.
    image = bytearray(sampleinst_raw)
    others = song.write_slots(image)
    compressed = compress_blob(bytes(image), "sample+inst bin")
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
        for slot, smp in sorted(others.items()):
            inst_names += [''] * (slot + 1 - len(inst_names))
            inst_names[slot] = instruments[smp - 1].name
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
    h = parse_s3m(data)
    vprint(f"  title: '{h.title}'")
    vprint(f"  orders={h.order_count}, instruments={h.inst_count}, patterns={h.pat_count}")

    instruments = parse_instruments(data, h)
    patterns    = parse_patterns(data, h)

    taud = assemble_taud(h, instruments, patterns,
                         with_project_data=not args.no_project_data)

    with open(args.output, 'wb') as f:
        f.write(taud)

    print(f"wrote {len(taud)} bytes to '{args.output}'")
    if args.verbose:
        print(f"  magic ok: {taud[:8].hex()}", file=sys.stderr)
    if args.warnings:
        print_warnings()


if __name__ == '__main__':
    main()
