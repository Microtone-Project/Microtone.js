"""tsar.py — the Taud Sound Archive (.tsar): writer and reader.

A TSAR is a library of ready-made Taud instruments ("programs") and the WAV
samples they play — 8-bit, or 16-bit, at their own rate and length, unbounded
by the sample pool (8…256 MiB) and the 65535-frame sample
(microtone-worker/assets/TAUD_SOUND_ARCHIVE.md). A program is a `.tsii` bank
with its pool left out: its records at local slots (its own instrument in
slot 1), its I/S sections verbatim, and a SAMPLE MAP saying where each archive
sample lies in the program's VIRTUAL pool, counted in frames. A sample longer
or faster than a record's 16-bit fields hold has its full geometry in the
program's IGeo section; an import fits it (samplefit.py's rules, which the
app runs as core/format/samplefit.js) and imports the bank it then describes.

    w = TsarWriter(ref_bpm=125)
    w.add_program(name, records, pool, spans, sections, bank=0, program=0)
    w.write(path, source="GeneralUser GS.sf2", copyright="", notes="")

Version 3 (the one written) is an RF64 form — `ds64` first, every index
offset a U64 — so an archive may pass 4 GiB, and it carries the format's own
documents in `DOCU` chunks after the samples (spec §4.3): this specification
and the Taud File Format, gzipped, found beside this file (the app installs
them there) or in microtone-worker/assets/. The reader takes versions 1–3.

    r = TsarReader(path)            # reads the indexes; programs by offset
    r.programs[i], r.read_program(i), r.midi_map(i)

Pure stdlib. Authored in Microtone (microtone-worker/vendor/converters/), like
the *2taud.py converters it serves (midi2taud reads an archive's programs).
"""

import array
import gzip
import hashlib
import os
import struct
import sys
import tempfile

TSAR_VERSION = 3
TSAR_VERSIONS = (1, 2, 3)   # what the reader takes: a version 1 program is already fitted;
                            # versions 1 and 2 are RIFF forms with U32 offsets
NO_BANK = 0xFFFF
NO_PROGRAM = 0xFF
NO_FOLD = 0xFFFFFFFF
FLAG_MULTICHANNEL = 0x01
FLAG_DRUM_KIT = 0x02
# The header's LOSSES (spec §3.1): what the samples lost on the way from their
# recordings. They only accumulate; a clear bit is no promise.
LOSS_TRUNCATED = 0x80
LOSS_LOSSY_SOURCE = 0x40
LOSS_8BIT = 0x20
LOSS_DOWNSAMPLED = 0x10
LOSS_CHANNELS = 0x08
LOSS_FILTERED = 0x04
LOSS_CLIPPED = 0x02
LOSS_MORE = 0x01
LOSS_CUT_AFTER_LOOP = 0x0100    # the high byte, announced by LOSS_MORE: nothing audible lost
LOSS_KNOWN = 0x01FF


def losses_word(losses: int) -> int:
    """`losses` as written (§3.1): the defined bits, bit 0 set exactly when
    one of the high byte is."""
    v = losses & LOSS_KNOWN & ~LOSS_MORE
    return v | LOSS_MORE if v > 0xFF else v
POOL_SIZE = 0x800000          # a Taud pool (version 1 maps stay inside one)
U32_MAX = 0xFFFFFFFF
RECORD_SIZE = 256
FADE_RECORD = 0xFFFF            # IFdt patch field: the record's own fadeout
CHUNK_MAX = 0xFFFFFFFE          # the longest payload a chunk's own length field says (§2.1)

# The documents a version 3 archive carries (spec §4.3), in this order.
DOCU_NAMES = ('TAUD_SOUND_ARCHIVE.md', 'TAUD_FILE_FORMAT.md')


def default_docs():
    """[(name, bytes)] of DOCU_NAMES, from beside this file (where the app
    installs them) or the repository's microtone-worker/assets/; a document
    found in neither is left out."""
    here = os.path.dirname(os.path.abspath(__file__))
    out = []
    for name in DOCU_NAMES:
        for d in (here, os.path.join(here, '..', '..', 'assets')):
            path = os.path.join(d, name)
            if os.path.isfile(path):
                with open(path, 'rb') as fh:
                    out.append((name, fh.read()))
                break
    return out


def docu_payload(name: str, text: bytes) -> bytes:
    """A DOCU chunk's payload: the name, then the text gzipped with no time in
    its header, so the same document makes the same bytes."""
    nb = name.encode('utf-8')[:0xFFFF]
    return struct.pack('<H', len(nb)) + nb + gzip.compress(bytes(text), compresslevel=9, mtime=0)


# ── fade times (IFdt, spec §7.4) ─────────────────────────────────────────────

def f32(x: float) -> float:
    """`x` as the F32 an IFdt entry stores it."""
    return struct.unpack('<f', struct.pack('<f', x))[0]


def fade_stored(seconds: float, bpm: float) -> int:
    """The 12-bit fadeout that completes in `seconds` at `bpm`: a tick lasts
    2.5/bpm s and the fadeout takes 1024/stored ticks. round() is Python's,
    ties to even, as the spec writes it."""
    return min(4095, max(1, round(2560.0 / (seconds * bpm))))


def encode_ifdt(entries) -> bytes:
    """[(slot, patch or FADE_RECORD, seconds)] → the IFdt payload."""
    out = bytearray()
    for slot, patch, sec in entries:
        out += struct.pack('<HHf', slot & 0x3FF, patch & 0xFFFF, sec)
    return bytes(out)


def decode_ifdt(payload: bytes):
    return [((s & 0x3FF), p, sec) for s, p, sec in
            struct.iter_unpack('<HHf', payload[:len(payload) // 8 * 8])]


# ── vibrato times (IVbt, spec §7.7) ─────────────────────────────────────────
#
# Auto-vibrato's speed and sweep count ticks (File Format §7.1), so a vibrato
# converted from a rate in Hz and a delay in seconds — a SoundFont's vibrato
# LFO — is right at one tempo only, as a fade is. A tick lasts 2.5/bpm s, and
# a speed of n runs a cycle every 1024/n ticks.

def vib_speed_stored(hz: float, bpm: float) -> int:
    """The auto-vibrato speed byte whose cycle lasts 1/`hz` s at `bpm`:
    round(hz × 2560 ÷ bpm), ties to even, held to 1…255."""
    return min(255, max(1, round(hz * 2560.0 / bpm)))


def vib_sweep_stored(seconds: float, bpm: float) -> int:
    """The auto-vibrato sweep byte (ticks to full depth) that lasts `seconds`
    at `bpm`: round(seconds × bpm ÷ 2.5), ties to even, held to 0…255."""
    return min(255, max(0, round(seconds * bpm / 2.5)))


def encode_ivbt(entries) -> bytes:
    """[(slot, patch or FADE_RECORD, hz, delay seconds)] → the IVbt payload."""
    out = bytearray()
    for slot, patch, hz, sec in entries:
        out += struct.pack('<HHff', slot & 0x3FF, patch & 0xFFFF, hz, sec)
    return bytes(out)


def decode_ivbt(payload: bytes):
    return [((s & 0x3FF), p, hz, sec) for s, p, hz, sec in
            struct.iter_unpack('<HHff', payload[:len(payload) // 12 * 12])]


# ── sample geometry (IGeo, spec §7.8) ───────────────────────────────────────
#
# A record's and a patch's length, play start and loop points are 16-bit and
# its rate is 16-bit Hz; an archive keeps a sample as its source had it, so
# where any of them does not fit, an entry gives all five in 32 bits and the
# 16-bit fields hold them clamped (an import reads the entry, then fits).

def encode_igeo(entries) -> bytes:
    """[(slot, patch or FADE_RECORD, length, play start, loop start, loop end,
    rate)] → the IGeo payload."""
    out = bytearray()
    for slot, patch, ln, ps, ls, le, rate in entries:
        out += struct.pack('<HHIIIII', slot & 0x3FF, patch & 0xFFFF, ln, ps, ls, le, rate)
    return bytes(out)


def decode_igeo(payload: bytes):
    return [((s & 0x3FF),) + rest for s, *rest in
            struct.iter_unpack('<HHIIIII', payload[:len(payload) // 24 * 24])]


def needs_geometry(length, play_start, loop_start, loop_end, rate) -> bool:
    """True when the 16-bit fields cannot say what the sample is."""
    return max(length, play_start, loop_start, loop_end, rate) > 0xFFFF


# ── the source's own parameters (ISrc, spec §7.9) ───────────────────────────
#
# What the instrument was made from, kept whole for a reader that can do more
# with it than today's engine: a SoundFont zone's generators and modulators
# (SoundFont 2.04 §8.1.2, §8.2), at the instrument level and the preset level
# as the font had them, and its sample header's original key and correction.

ISRC_SF2 = 1                    # a SoundFont 2 zone: its generators and modulators
ISRC_SFZ = 2                    # an SFZ region: its opcodes, as text
ISRC_EXS = 3                    # an EXS24 zone: its zone block, then its group's
ISRC_EXS_FILE = 4               # an EXS24 file's own blocks (parameters …), the program's
ISRC_SFZ_FILE = 5               # an SFZ file's <curve> headers, as text, the program's
ISRC_BYTE_KINDS = (ISRC_SFZ, ISRC_EXS, ISRC_EXS_FILE, ISRC_SFZ_FILE)
ISRC_PROGRAM = 0                # an ISrc entry's slot for what the whole program was made from


class SourceBytes:
    """A source zone told in its own bytes (ISrc kinds 2…5, spec §7.9):
    `kind`, the sample's original `key` (0…127, or 255), and `data` — an SFZ
    region's opcodes as UTF-8 `opcode=value` lines, an EXS24 zone's block
    followed by its group's, an EXS24 file's own blocks, or an SFZ file's
    <curve> headers."""
    __slots__ = ('kind', 'key', 'data')

    def __init__(self, kind, key, data):
        self.kind, self.key, self.data = kind, key, bytes(data)


def _isrc_zone(z) -> bytes:
    if isinstance(z, SourceBytes):
        # a byte string in the zone's generator words: U32 length, bytes, zeros to the word
        body = struct.pack('<I', len(z.data)) + z.data
        body += bytes(-len(body) % 4)
        return struct.pack('<BBbBHHHH', z.kind, z.key & 0xFF, 0, 0, len(body) // 4, 0, 0, 0) + body
    igen, pgen = sorted(z['igen'].items()), sorted(z['pgen'].items())
    imod, pmod = list(z['imod']), list(z['pmod'])
    out = bytearray(struct.pack('<BBbBHHHH', ISRC_SF2, z.get('key', 255) & 0xFF,
                                max(-128, min(127, z.get('correction', 0))), 0,
                                len(igen), len(pgen), len(imod), len(pmod)))
    for oper, word in igen + pgen:
        out += struct.pack('<HH', oper & 0xFFFF, word & 0xFFFF)
    for src, dest, amount, amtsrc, trans in imod + pmod:
        out += struct.pack('<HHhHH', src & 0xFFFF, dest & 0xFFFF,
                           max(-32768, min(32767, amount)), amtsrc & 0xFFFF, trans & 0xFFFF)
    return bytes(out)


def encode_isrc(entries) -> bytes:
    """[(slot, patch or FADE_RECORD, zone)] → the ISrc payload: a table of the
    distinct zones, then an entry per record or patch naming one. A zone is
    {'igen': {oper: word}, 'pgen': {...}, 'imod': [(src, dest, amount, amtsrc,
    trans)], 'pmod': [...], 'key': 0..127 or 255, 'correction': -128..127}; a
    generator's word is its raw 16 bits (a signed amount two's-complement, a
    range lo | hi << 8)."""
    zones, index, ents = [], {}, bytearray()
    for slot, patch, z in entries:
        b = _isrc_zone(z)
        k = index.get(b)
        if k is None:
            k = index[b] = len(zones)
            zones.append(b)
        ents += struct.pack('<HHH', slot & 0x3FF, patch & 0xFFFF, k)
    if len(zones) > 0xFFFF:
        raise ValueError("ISrc: more than 65535 zones in one program")
    return struct.pack('<H', len(zones)) + b''.join(zones) + bytes(ents)


def decode_isrc(payload: bytes):
    """-> [(slot, patch, zone)] (zone as encode_isrc takes it, or None for a
    kind this reader does not know)."""
    if len(payload) < 2:
        return []
    (nz,) = struct.unpack_from('<H', payload, 0)
    p, zones = 2, []
    for _ in range(nz):
        if p + 12 > len(payload):
            return []
        kind, key, corr, _, gi, gp, mi, mp = struct.unpack_from('<BBbBHHHH', payload, p)
        p += 12
        gens = [struct.unpack_from('<HH', payload, p + 4 * k) for k in range(gi + gp)]
        p += 4 * (gi + gp)
        mods = [struct.unpack_from('<HHhHH', payload, p + 10 * k) for k in range(mi + mp)]
        p += 10 * (mi + mp)
        if kind == ISRC_SF2:
            zones.append({'igen': dict(gens[:gi]), 'pgen': dict(gens[gi:]), 'imod': mods[:mi],
                          'pmod': mods[mi:], 'key': key, 'correction': corr})
        elif kind in ISRC_BYTE_KINDS and gi:
            body = b''.join(struct.pack('<HH', *g) for g in gens)
            (n,) = struct.unpack_from('<I', body, 0)
            zones.append(SourceBytes(kind, key, body[4:4 + n]))
        else:
            zones.append(None)
    out = []
    while p + 6 <= len(payload):
        slot, patch, k = struct.unpack_from('<HHH', payload, p)
        p += 6
        out.append((slot & 0x3FF, patch, zones[k] if k < nz else None))
    return out


# ── MIDI performance map (IMid, spec §7.5) ──────────────────────────────────

def encode_ifld(entries) -> bytes:
    """[(slot, patch)] → the IFld payload (spec §7.6): patches that are there
    only to carry a sample's second channel, which a fold drops."""
    out = bytearray()
    for slot, patch in entries:
        out += struct.pack('<HH', slot & 0x3FF, patch & 0xFFFF)
    return bytes(out)


def release_guard(name: bytes, release_name: bytes) -> int:
    """IRel's guard (TAUD_FILE_FORMAT.md §9.22): CRC-16/CCITT-FALSE (poly
    $1021, init $FFFF, no final XOR) over an instrument's INam entry, $1E, its
    release instrument's — the bytes as they stand."""
    crc = 0xFFFF
    for x in name + b'\x1e' + release_name:
        crc ^= x << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def encode_irel(entries) -> bytes:
    """[(slot, release slot, flags, decay, guard)] -> an IRel payload (§9.22),
    ascending by slot."""
    out = bytearray()
    for slot, rel, flags, decay, guard in sorted(entries):
        out += struct.pack('<6H', slot & 0x3FF, rel & 0x3FF, flags & 0x0003,
                           max(0, min(0xFFFF, int(decay))), guard & 0xFFFF, 0)
    return bytes(out)


# ICtl (spec §7.10): the program's CONTROLLER LAYERS — instruments of its own
# that sound only where a controller says (an SFZ region under locc/hicc or
# on_locc, an EXS24 group a controller enables), kept for an engine that
# plays controllers. Today's import leaves them out.

CTL_NOTE = 0                    # sounds on a note-on while every condition holds
CTL_RELEASE = 1                 # sounds as a note is let go while every condition holds
CTL_MOVE = 2                    # sounds when a controller moves into a trigger condition
CTL_SRC_CC = 0                  # a MIDI control change, `number` its controller
CTL_SRC_CHANNEL_AT = 1          # channel aftertouch
CTL_SRC_POLY_AT = 2             # polyphonic aftertouch: the note's own key
CTL_TRIGGER = 0x80              # source bit: a move into this range is what sounds it


def encode_ictl(entries) -> bytes:
    """[(owner slot, layer slot, how, release flags, release decay,
    [(source, number, lo, hi)])] -> an ICtl payload, in the order given."""
    out = bytearray()
    for owner, slot, how, flags, decay, conds in entries:
        out += struct.pack('<HHBBHB', owner & 0x3FF, slot & 0x3FF, how & 0xFF, flags & 0xFF,
                           max(0, min(0xFFFF, int(decay))), len(conds))
        for src, num, lo, hi in conds:
            out += struct.pack('<4B', src & 0xFF, num & 0xFF, max(0, min(127, lo)),
                               max(0, min(127, hi)))
    return bytes(out)


def decode_ictl(payload: bytes):
    """-> [(owner, slot, how, flags, decay, [(source, number, lo, hi)])]."""
    out, p = [], 0
    while p + 9 <= len(payload):
        owner, slot, how, flags, decay, n = struct.unpack_from('<HHBBHB', payload, p)
        p += 9
        conds = [struct.unpack_from('<4B', payload, p + 4 * k) for k in range(n)]
        p += 4 * n
        if p > len(payload):
            break
        out.append((owner & 0x3FF, slot & 0x3FF, how, flags, decay, conds))
    return out


def encode_imid(curves, key_curve, chokes=()) -> bytes:
    """curves: [128 note volumes (0..255) per velocity 0..127]; key_curve: 128
    curve indexes, one per MIDI key; chokes: [(key lo, key hi, vel lo, vel hi,
    class)] in first-match order (empty when no zone has a class)."""
    out = bytearray([len(curves)])
    for c in curves:
        out += bytes(max(0, min(255, int(v))) for v in c)
    out += bytes(key_curve)
    out += struct.pack('<H', len(chokes))
    for kl, kh, vl, vh, cls in chokes:
        out += struct.pack('<BBBBH', kl, kh, vl, vh, cls)
    return bytes(out)


def decode_imid(payload: bytes):
    """-> (curves, key_curve, chokes) or None when malformed."""
    if not payload:
        return None
    a = payload[0]
    need = 1 + a * 128 + 128 + 2
    if a < 1 or len(payload) < need:
        return None
    curves = [list(payload[1 + 128 * i:1 + 128 * (i + 1)]) for i in range(a)]
    p = 1 + 128 * a
    key_curve = [min(k, a - 1) for k in payload[p:p + 128]]
    p += 128
    (z,) = struct.unpack_from('<H', payload, p)
    p += 2
    chokes = []
    for _ in range(z):
        if p + 6 > len(payload):
            break
        chokes.append(struct.unpack_from('<BBBBH', payload, p))
        p += 6
    return curves, key_curve, chokes


# ── RIFF helpers ─────────────────────────────────────────────────────────────

def _chunk(cid: bytes, body: bytes) -> bytes:
    return cid + struct.pack('<I', len(body)) + body + (b'\x00' if len(body) & 1 else b'')


def _chunk_size(n: int) -> int:
    return 8 + n + (n & 1)


def _str16(s: str) -> bytes:
    b = s.encode('utf-8')[:0xFFFF]
    return struct.pack('<H', len(b)) + b


def sample_bits(channel) -> int:
    """16 for a channel of signed 16-bit frames (an array('h')), else 8."""
    return 16 if getattr(channel, 'typecode', None) == 'h' else 8


def wav_file(channels, rate: int) -> bytes:
    """A complete PCM WAV of `channels`, interleaved as WAV keeps them:
    equal-length unsigned byte strings ($80 = zero), or arrays of signed
    16-bit frames (array('h'))."""
    nch = len(channels)
    frames = len(channels[0])
    bits = sample_bits(channels[0])
    if bits == 16:
        buf = array.array('h', bytes(2 * frames * nch))
        for k, c in enumerate(channels):
            buf[k::nch] = array.array('h', c)
        if sys.byteorder == 'big':
            buf.byteswap()
        data = buf.tobytes()
    elif nch == 1:
        data = bytes(channels[0])
    else:
        buf = bytearray(frames * nch)
        for k, c in enumerate(channels):
            buf[k::nch] = c
        data = bytes(buf)
    rate = max(1, min(0xFFFFFFFF, int(rate)))
    align = nch * bits // 8
    fmt = struct.pack('<HHIIHH', 1, nch, rate, rate * align, align, bits)
    body = b'WAVE' + _chunk(b'fmt ', fmt) + _chunk(b'data', data)
    return b'RIFF' + struct.pack('<I', len(body)) + body


def wav_data(wav: bytes):
    """(channels, frames, interleaved data, bits) of an 8- or 16-bit PCM WAV
    (16-bit data as little-endian bytes), or raises."""
    if wav[:4] != b'RIFF' or wav[8:12] != b'WAVE':
        raise ValueError("not a WAV file")
    p, end = 12, min(len(wav), 8 + struct.unpack_from('<I', wav, 4)[0])
    nch = bits = None
    while p + 8 <= end:
        cid = wav[p:p + 4]
        (n,) = struct.unpack_from('<I', wav, p + 4)
        if cid == b'fmt ':
            tag, nch, _rate, _br, _ba, bits = struct.unpack_from('<HHIIHH', wav, p + 8)
            if tag == 0xFFFE and n >= 40:
                tag = struct.unpack_from('<H', wav, p + 8 + 24)[0]
            if tag != 1 or bits not in (8, 16):
                raise ValueError("not 8- or 16-bit PCM")
        elif cid == b'data':
            if nch is None:
                raise ValueError("WAV data before its format")
            data = wav[p + 8:p + 8 + n]
            return nch, len(data) // (nch * bits // 8), data, bits
        p += 8 + n + (n & 1)
    raise ValueError("WAV without data")


# ── writer ───────────────────────────────────────────────────────────────────

class _Program:
    __slots__ = ('name', 'bank', 'program', 'flags', 'records', 'map', 'sections',
                 'pool_size', 'payload')


class TsarWriter:
    """Collects programs and their samples, then writes one archive. Samples
    are stored once, however many programs play them (by their bytes); their
    WAV files wait in a temporary file until the archive is written, so a
    library of hundreds of megabytes is never held twice."""

    def __init__(self, ref_bpm: int = 125, tmp_dir: str = None, tmp=None):
        """`tmp`: the file the samples wait in (anything with write, and with
        seek and read unless the archive's own file can append it — see
        write()); default a temporary file in `tmp_dir`."""
        self.ref_bpm = int(ref_bpm)
        self.losses = 0            # the header's losses (§3.1): OR in what was done to a sample
        self.programs = []
        self.samples = []          # [(frames, channels, fold, name, wav length, bits)]
        self._by_hash = {}
        self._tmp = tmp if tmp is not None else tempfile.TemporaryFile(dir=tmp_dir)

    def add_sample(self, channels, rate: int, name: str = '') -> int:
        """A sample of `channels` (unsigned byte strings of one length, or
        arrays of signed 16-bit frames) → its number; the same frames added
        again give the same number."""
        frames, nch = len(channels[0]), len(channels)
        bits = sample_bits(channels[0])
        if not 1 <= nch <= 8:
            raise ValueError(f"sample '{name}': {nch} channels (1..8)")
        if frames * nch * bits // 8 > U32_MAX - 64:
            raise ValueError(f"sample '{name}': larger than a WAV can hold")
        h = hashlib.sha256()
        for c in channels:
            h.update(bytes(c))
        key = (nch, frames, bits, h.digest())
        n = self._by_hash.get(key)
        if n is not None:
            return n
        wav = wav_file(channels, rate)
        self._tmp.write(_chunk(b'wav ', wav))
        n = len(self.samples)
        self.samples.append((frames, nch, NO_FOLD, name, len(wav), bits))
        self._by_hash[key] = n
        return n

    def add_program(self, name: str, records: dict, pool, spans, sections=(),
                    bank: int = NO_BANK, program: int = NO_PROGRAM, flags: int = 0,
                    pool_size: int = None, quantise=None, progress=None) -> int:
        """One program: `records` {slot: 256 bytes} with slot 1 present; `pool`
        its virtual pool as the records' pointers see it, one item a frame
        (bytes-like, or an array('h') of 16-bit frames); `spans` [(address,
        frames, channels, rate, name)] — every sample it plays, channel by
        channel at its address; `sections` [(fourcc, payload)]; `pool_size`
        the bytes it takes in a Taud pool once fitted (spec §4.1; default the
        virtual pool's end). `quantise(address, channels)` (a 16-bit pool):
        the channels as the archive stores them, 8-bit byte strings — called
        for each span before `records` and `sections`, which may then be
        functions of no argument that give them. `progress(k, count)` is
        called before the k-th of its `count` samples is read (reading a
        lazy pool's sample is where a big program's time goes). -> the
        program's number."""
        if not callable(records) and 1 not in records:
            raise ValueError(f"program '{name}': no record in slot 1")
        mp = []
        multi = False
        ordered = sorted(spans)
        for k, (addr, frames, nch, rate, sname) in enumerate(ordered):
            if progress is not None:
                progress(k, len(ordered))
            if frames <= 0:
                continue
            chans = [pool[addr + k * frames:addr + (k + 1) * frames] for k in range(nch)]
            if quantise is not None:
                chans = quantise(addr, chans)
            elif sample_bits(pool) == 8:
                chans = [bytes(c) for c in chans]
            mp.append((addr, self.add_sample(chans, rate, sname), frames * nch))
            multi = multi or nch > 1
        for (a0, _, n0), (a1, _, _) in zip(mp, mp[1:]):
            if a0 + n0 > a1:
                raise ValueError(f"program '{name}': map entries overlap at ${a1:06X}")
        if mp and mp[-1][0] + mp[-1][2] > U32_MAX:
            raise ValueError(f"program '{name}': map runs past 2^32 frames")
        if callable(sections):            # first: making them may rewrite the records
            sections = sections()
        if callable(records):
            records = records()
        if 1 not in records:
            raise ValueError(f"program '{name}': no record in slot 1")
        p = _Program()
        p.name, p.bank, p.program = name, bank, program
        p.flags = flags | (FLAG_MULTICHANNEL if multi else 0)
        end = mp[-1][0] + mp[-1][2] if mp else 0
        p.pool_size = min(U32_MAX, end if pool_size is None else pool_size)
        body = bytearray(struct.pack('<H', len(records)))
        for slot in sorted(records):
            rec = bytes(records[slot])
            if len(rec) != RECORD_SIZE or not 1 <= slot <= 0x3FF:
                raise ValueError(f"program '{name}': bad record at slot {slot}")
            body += struct.pack('<H', slot) + rec
        body += struct.pack('<I', len(mp))
        for addr, n, _ in mp:
            body += struct.pack('<II', addr, n)
        for fcc, payload in sections:
            if payload:
                body += fcc + struct.pack('<I', len(payload)) + payload
        p.records = len(records)
        p.payload = bytes(body)
        self.programs.append(p)
        return len(self.programs) - 1

    def write(self, path: str, source: str, copyright: str = '', notes: str = '',
              name: str = '', comment: str = '', software: str = 'tsar.py 3',
              docs=None, out=None) -> int:
        """Write the archive: version 3, an RF64 form (spec §2). `docs`
        [(name, bytes)] are its DOCU chunks (§4.3); None takes
        default_docs(). `out`: the file to write it to instead of `path` —
        anything with write and tell, written from start to end; one with
        append_file(tmp) takes the samples' temporary file whole. -> its
        size in bytes."""
        if not source:
            raise ValueError("an archive must name its source")
        src = source.encode('utf-8')[:0xFFFF]
        cpr = copyright.encode('utf-8')[:0xFFFF]
        nts = notes.replace('\r\n', '\n').replace('\r', '\n').encode('utf-8')
        hd = struct.pack('<HHIIHH', TSAR_VERSION, losses_word(self.losses), len(self.programs), len(self.samples),
                         self.ref_bpm, 0)
        pv = (struct.pack('<H', len(src)) + src + struct.pack('<H', len(cpr)) + cpr
              + struct.pack('<I', len(nts)) + nts)
        info = b''
        items = [(b'INAM', name), (b'ICMT', comment), (b'ISFT', software)]
        body = b''.join(_chunk(cid, s.encode('utf-8') + b'\x00') for cid, s in items if s)
        if body:
            info = _chunk(b'LIST', b'INFO' + body)
        docus = [docu_payload(n, text) for n, text in (default_docs() if docs is None else docs)]
        pi_len = sum(20 + len(p.name.encode('utf-8')[:0xFFFF]) for p in self.programs)
        si_len = sum(20 + len(s[3].encode('utf-8')[:0xFFFF]) for s in self.samples)
        # The two lists' lengths come first: ds64's table, which sets where
        # everything after it lies, names the ones their own field cannot hold.
        prgs_len = 4 + sum(_chunk_size(len(p.payload)) for p in self.programs)
        wavs_len = 4 + sum(_chunk_size(s[4]) for s in self.samples)
        table = [(b'LIST', n) for n in (prgs_len, wavs_len) if n > CHUNK_MAX]
        ds_len = 28 + 12 * len(table)
        pos = 12 + _chunk_size(ds_len) + _chunk_size(len(hd)) + _chunk_size(len(pv)) + len(info)
        pos += _chunk_size(pi_len) + _chunk_size(si_len)
        prg_offsets = []
        at = pos + 12
        for p in self.programs:
            prg_offsets.append(at)
            at += _chunk_size(len(p.payload))
        wav_offsets = []
        at = pos + 8 + prgs_len + 12
        for s in self.samples:
            wav_offsets.append(at)
            at += _chunk_size(s[4])
        assert at == pos + 8 + prgs_len + 8 + wavs_len
        total = at + sum(_chunk_size(len(d)) for d in docus)
        ds = struct.pack('<QQQI', total - 8, 0, 0, len(table))
        ds += b''.join(cid + struct.pack('<Q', n) for cid, n in table)
        assert len(ds) == ds_len
        pi = bytearray()
        for p, off in zip(self.programs, prg_offsets):
            pi += struct.pack('<QIHBBH', off, p.pool_size, p.bank & 0xFFFF, p.program & 0xFF,
                              p.flags, p.records) + _str16(p.name)
        si = bytearray()
        for (frames, nch, fold, sname, _, _bits), off in zip(self.samples, wav_offsets):
            si += struct.pack('<QIBBI', off, frames, nch, 0, fold) + _str16(sname)
        assert len(pi) == pi_len and len(si) == si_len
        list_len = lambda n: struct.pack('<I', 0xFFFFFFFF if n > CHUNK_MAX else n)
        fh = out if out is not None else open(path, 'wb')
        try:
            fh.write(b'RF64' + struct.pack('<I', 0xFFFFFFFF) + b'TSAR')
            fh.write(_chunk(b'ds64', ds))
            fh.write(_chunk(b'tsHD', hd) + _chunk(b'tsPV', pv) + info)
            fh.write(_chunk(b'tsPI', bytes(pi)) + _chunk(b'tsSI', bytes(si)))
            fh.write(b'LIST' + list_len(prgs_len) + b'prgs')
            for p in self.programs:
                fh.write(_chunk(b'tsPR', p.payload))
            fh.write(b'LIST' + list_len(wavs_len) + b'wavs')
            if hasattr(fh, 'append_file'):
                fh.append_file(self._tmp)
            else:
                self._tmp.seek(0)
                while True:
                    block = self._tmp.read(1 << 20)
                    if not block:
                        break
                    fh.write(block)
            for d in docus:
                fh.write(_chunk(b'DOCU', d))
            assert fh.tell() == total
        finally:
            fh.close()
        self._tmp.close()
        return total

# ── reader ───────────────────────────────────────────────────────────────────

class TsarProgram:
    __slots__ = ('index', 'offset', 'pool_size', 'bank', 'program', 'flags', 'records', 'name')


class TsarReader:
    """An archive's indexes, read from its first chunks; a program by its
    offset when asked. Never reads a sample it is not asked for."""

    def __init__(self, path: str):
        self.f = open(path, 'rb')
        hdr = self.f.read(12)
        if len(hdr) < 12 or hdr[:4] not in (b'RIFF', b'RF64') or hdr[8:12] != b'TSAR':
            raise ValueError("not a Taud Sound Archive")
        self.rf64 = hdr[:4] == b'RF64'
        end = 8 + struct.unpack_from('<I', hdr, 4)[0]
        self.version = None
        self.losses = 0
        self.source = self.copyright = self.notes = ''
        self.programs, self.samples = [], []
        table = []
        pos = 12
        if self.rf64:                 # ds64 first (spec §2.1): the file's size, long lengths
            ch = self.f.read(8)
            if ch[:4] != b'ds64':
                raise ValueError("RF64 archive without ds64 first")
            ds = self.f.read(struct.unpack_from('<I', ch, 4)[0])
            end = 8 + struct.unpack_from('<Q', ds, 0)[0]
            (t,) = struct.unpack_from('<I', ds, 24)
            table = [struct.unpack_from('<4sQ', ds, 28 + 12 * k) for k in range(t)]
            pos = 12 + _chunk_size(len(ds))
        self._end, self._table = end, table
        while pos + 8 <= end:
            self.f.seek(pos)
            ch = self.f.read(8)
            if len(ch) < 8:
                break
            cid, n = ch[:4], struct.unpack_from('<I', ch, 4)[0]
            if cid in (b'tsHD', b'tsPV', b'tsPI', b'tsSI'):
                body = self.f.read(n)
                getattr(self, '_' + cid.decode())(body)
            if cid == b'tsSI':
                break                 # both indexes read: the rest is read by offset
            pos += 8 + n + (n & 1)
        if self.version is None:
            raise ValueError("TSAR without a header")
        if self.version not in TSAR_VERSIONS:
            raise ValueError(f"TSAR version {self.version} is not one this reader knows")
        if (self.version >= 3) != self.rf64:
            raise ValueError(f"TSAR version {self.version} in a{'n RF64' if self.rf64 else ' RIFF'} form")

    def _tsHD(self, b):
        self.version, losses, _, _, self.ref_bpm, _ = struct.unpack_from('<HHIIHH', b, 0)
        # the high byte only where bit 0 announces it (§3.1)
        self.losses = losses if losses & LOSS_MORE else losses & 0xFF

    def _tsPV(self, b):
        a = struct.unpack_from('<H', b, 0)[0]
        self.source = b[2:2 + a].decode('utf-8', 'replace')
        p = 2 + a
        c = struct.unpack_from('<H', b, p)[0]
        self.copyright = b[p + 2:p + 2 + c].decode('utf-8', 'replace')
        p += 2 + c
        n = struct.unpack_from('<I', b, p)[0]
        self.notes = b[p + 4:p + 4 + n].decode('utf-8', 'replace')

    def _tsPI(self, b):
        fmt = '<QIHBBHH' if self.version >= 3 else '<IIHBBHH'   # (tsHD comes first)
        w = struct.calcsize(fmt)
        p = 0
        while p + w <= len(b):
            e = TsarProgram()
            e.offset, e.pool_size, e.bank, e.program, e.flags, e.records, n = \
                struct.unpack_from(fmt, b, p)
            e.name = b[p + w:p + w + n].decode('utf-8', 'replace')
            e.index = len(self.programs)
            self.programs.append(e)
            p += w + n

    def _tsSI(self, b):
        fmt = '<QIBBIH' if self.version >= 3 else '<IIBBIH'
        w = struct.calcsize(fmt)
        p = 0
        while p + w <= len(b):
            off, frames, nch, _, fold, n = struct.unpack_from(fmt, b, p)
            self.samples.append((off, frames, nch, fold, b[p + w:p + w + n].decode('utf-8', 'replace')))
            p += w + n

    def docs(self):
        """[(name, text bytes)]: the archive's DOCU chunks (spec §4.3), read by
        walking the top-level chunks — the first of each name."""
        out, seen, big = [], set(), iter(self._table)
        pos = 12
        while pos + 8 <= self._end:
            self.f.seek(pos)
            ch = self.f.read(8)
            if len(ch) < 8:
                break
            cid, n = ch[:4], struct.unpack_from('<I', ch, 4)[0]
            if self.rf64 and n == 0xFFFFFFFF:
                n = next(big, (cid, 0))[1]
            if cid == b'DOCU':
                b = self.f.read(n)
                (k,) = struct.unpack_from('<H', b, 0)
                name = b[2:2 + k].decode('utf-8', 'replace')
                if name not in seen:
                    seen.add(name)
                    out.append((name, gzip.decompress(b[2 + k:])))
            pos += 8 + n + (n & 1)
        return out

    def read_program(self, i: int):
        """-> {'records': {slot: bytes}, 'map': [(address, sample)],
        'sections': [(fourcc, payload)]}"""
        self.f.seek(self.programs[i].offset)
        ch = self.f.read(8)
        if ch[:4] != b'tsPR':
            raise ValueError(f"program {i}: no tsPR chunk at its offset")
        b = self.f.read(struct.unpack_from('<I', ch, 4)[0])
        (n,) = struct.unpack_from('<H', b, 0)
        p = 2
        records = {}
        for _ in range(n):
            (slot,) = struct.unpack_from('<H', b, p)
            records[slot] = b[p + 2:p + 2 + RECORD_SIZE]
            p += 2 + RECORD_SIZE
        (m,) = struct.unpack_from('<I', b, p)
        p += 4
        mp = [struct.unpack_from('<II', b, p + 8 * k) for k in range(m)]
        p += 8 * m
        sections = []
        while p + 8 <= len(b):
            fcc = b[p:p + 4]
            (ln,) = struct.unpack_from('<I', b, p + 4)
            sections.append((fcc, b[p + 8:p + 8 + ln]))
            p += 8 + ln
        return {'records': records, 'map': mp, 'sections': sections}

    def midi_map(self, i: int):
        """The program's IMid (spec §7.5) as (curves, key_curve, chokes), or None."""
        for fcc, payload in self.read_program(i)['sections']:
            if fcc == b'IMid':
                return decode_imid(payload)
        return None

    def sample_wav(self, n: int) -> bytes:
        off = self.samples[n][0]
        self.f.seek(off)
        ch = self.f.read(8)
        if ch[:4] != b'wav ':
            raise ValueError(f"sample {n}: no wav chunk at its offset")
        return self.f.read(struct.unpack_from('<I', ch, 4)[0])

    def close(self):
        self.f.close()


def is_tsar(path: str) -> bool:
    try:
        with open(path, 'rb') as f:
            h = f.read(12)
        return h[:4] in (b'RIFF', b'RF64') and h[8:12] == b'TSAR'
    except OSError:
        return False
