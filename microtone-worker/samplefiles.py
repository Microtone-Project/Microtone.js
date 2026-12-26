#!/usr/bin/env python3
"""samplefiles.py — sample files: WAV, AIFF and AIFF-C, FLAC, Ogg Vorbis.

Every soundfont reader that names sample files (sfz.py for SFZ, exs2tsar.py for
EXS24) reads them here: read_sample_info / read_sample_frames / Decoded at the
end of this file, any format by what its bytes say. Pure Python and numpy, no
codec library: it runs on a command line and under Pyodide alike, and gives the
same samples in both. (The desktop app lends it one for FLAC, LIBFLAC below:
the same samples, sooner.)

  read_info(path)  -> SampleInfo (rate, channels, frames, loop, unity …) or a
                      string saying why the file cannot be read; reads the
                      header, not the audio (an Ogg file is walked page by
                      page for its length, nothing decoded)
  read_frames(info) -> the whole audio, shape (frames, channels): int64 at
                      info.bits for 'int', float64 full scale ±1 for 'float'

Each reader follows its format's own specification, cited by section (copies
in tsvm reference_materials/audio-codecs/):

  * AIFF 1.3 (Apple, 1989) and AIFF-C (draft of 1991-08-26): COMM, SSND, MARK
    and INST — a sustain loop's markers are the loop, baseNote the unity
    note. PCM 1…32 bits (left-justified in whole bytes, 8-bit SIGNED), and
    AIFF-C's NONE, twos, sowt (little-endian), in24, in32, fl32 and fl64.
  * FLAC, RFC 9639. Every subframe type and residual coding, any bit depth to
    32 bits; the STREAMINFO MD5 is checked when there is one. The loop and
    unity note come from a `smpl` chunk kept as foreign metadata (`flac
    --keep-foreign-metadata`: APPLICATION blocks 'riff', §8.4 and the IANA
    table of §12.2) or from an AIFF's INST and MARK ('aiff' blocks).
  * Ogg Vorbis: RFC 3533 (the pages) and the Vorbis I specification (Xiph,
    2020-07-04). Floor 1 and residues 0, 1 and 2; floor 0, obsolete since
    2001, is refused. Sample-exact length from the granule positions
    (spec §A.2). Vorbis is lossy: the samples are floating point, and two
    decoders agree to rounding, not to the bit. The inverse MDCT here is
    written out in numpy's elementwise operations (no FFT library, no fused
    multiply-add) over tables from a sine and cosine of its own (not the
    platform's libm), so this reader gives the same floats wherever it runs.

Run as a script it prints what read_info sees, or with --raw OUT writes the
decoded audio as raw little-endian 16-bit (for comparing with `flac -d` or
`oggdec`): `python3 samplefiles.py FILE [--raw OUT]`.
"""

import hashlib
import math
import os
import struct

import numpy as np

# The desktop app's FLAC library (libFLAC behind one function,
# desktop-qt/src/flacread.c), named in the environment by the shell that brings
# it (src/converter.cpp): what it decodes, it decodes some fifty times faster.
LIBFLAC = os.environ.get('MICROTONE_LIBFLAC') or None


class SampleInfo:
    """A sample file's header. `kind` 'int' (samples at `bits`) or 'float';
    `loop` (start, end) in frames, end exclusive, or None; `unity` a MIDI
    key or None; `lossy` for a lossy format."""
    __slots__ = ('path', 'format', 'rate', 'channels', 'frames', 'bits', 'kind',
                 'lossy', 'loop', 'unity', 'aux')

    def __init__(self, path, fmt):
        self.path, self.format = path, fmt
        self.rate = self.channels = self.frames = self.bits = 0
        self.kind, self.lossy, self.loop, self.unity, self.aux = 'int', False, None, None, None


def sniff(head):
    """The format a file's first bytes say: 'wav', 'aiff', 'flac', 'ogg' or
    None."""
    if head[:4] == b'RIFF' and head[8:12] == b'WAVE':
        return 'wav'
    if head[:4] == b'FORM' and head[8:12] in (b'AIFF', b'AIFC'):
        return 'aiff'
    if head[:4] == b'fLaC' or head[:3] == b'ID3':
        return 'flac'
    if head[:4] == b'OggS':
        return 'ogg'
    return None


def read_info(path):
    with open(path, 'rb') as f:
        head = f.read(12)
    kind = sniff(head)
    try:
        if kind == 'aiff':
            return aiff_info(path)
        if kind == 'flac':
            return flac_info(path)
        if kind == 'ogg':
            return ogg_info(path)
    except FormatError as e:
        return str(e)
    except (struct.error, IndexError, ValueError, OverflowError):
        return f'a damaged {kind.upper()} file'
    return 'not a sample file it knows'


def read_frames(info):
    """Raises FormatError when the audio turns out damaged (a header can be
    sound over audio that is not)."""
    if info.frames == 0:
        return np.zeros((0, info.channels), np.float64 if info.kind == 'float' else np.int64)
    try:
        if info.format == 'aiff':
            return aiff_frames(info)
        if info.format == 'flac':
            return flac_frames(info)
        if info.format == 'vorbis':
            return vorbis_frames(info)
    except FormatError:
        raise
    except (struct.error, IndexError, ValueError, OverflowError, KeyError):
        raise FormatError(f'a damaged {info.format.upper()} file') from None
    raise ValueError(info.format)


class FormatError(Exception):
    pass


def smpl_loop(body):
    """(loop, unity) from a RIFF `smpl` chunk's body: its first loop whose
    end lies past its start (dwEnd is the loop's LAST frame), and the unity
    note when it is a MIDI key — as sfz2sf2.py reads a WAV's."""
    if len(body) < 36:
        return None, None
    unity = struct.unpack_from('<I', body, 12)[0]
    loops = struct.unpack_from('<I', body, 28)[0]
    loop = None
    for k in range(min(loops, (len(body) - 36) // 24)):
        _, _, ls, le = struct.unpack_from('<IIII', body, 36 + 24 * k)
        if le > ls:
            loop = (ls, le + 1)
            break
    return loop, (unity if unity <= 127 else None)


# ------------------------------------------------------------------ AIFF


def extended80(b):
    """An IEEE 754 80-bit extended number (big-endian) — COMM's sampleRate."""
    se, hi, lo = struct.unpack('>HII', b)
    mant = (hi << 32) | lo
    if mant == 0:
        return 0.0
    e = (se & 0x7FFF) - 16383 - 63
    v = math.ldexp(mant, e)
    return -v if se & 0x8000 else v


def aiff_marks_loop(mark, inst):
    """(loop, unity) from a MARK and an INST chunk's bodies (AIFF 1.3: a
    marker sits BETWEEN frames, so its position is the frame after it; the
    sustain loop runs from its begin marker up to its end marker)."""
    unity = None
    loop = None
    if inst is not None and len(inst) >= 20:
        base = inst[0]
        unity = base if base <= 127 else None
        mode, b, e = struct.unpack_from('>hhh', inst, 8)
        marks = {}
        if mark is not None and len(mark) >= 2:
            n = struct.unpack_from('>H', mark, 0)[0]
            q = 2
            for _ in range(n):
                if q + 7 > len(mark):
                    break
                mid, pos = struct.unpack_from('>hI', mark, q)
                ln = mark[q + 6]
                marks[mid] = pos
                q += 6 + 1 + ln + ((1 + ln) & 1)   # the pstring padded to even
        if mode in (1, 2) and b in marks and e in marks and marks[e] > marks[b]:
            loop = (marks[b], marks[e])
    return loop, unity


AIFC_KINDS = {b'NONE': ('int', '>'), b'twos': ('int', '>'), b'sowt': ('int', '<'),
              b'in24': ('int', '>'), b'in32': ('int', '>'),
              b'fl32': ('float', '>'), b'FL32': ('float', '>'),
              b'fl64': ('float', '>'), b'FL64': ('float', '>')}


def aiff_info(path):
    """The chunks walked, the sound data skipped."""
    comm = ssnd = mark = inst = None
    with open(path, 'rb') as f:
        size = os.fstat(f.fileno()).st_size
        head = f.read(12)
        form = head[8:12]
        end = min(size, 8 + struct.unpack_from('>I', head, 4)[0])
        pos = 12
        while pos + 8 <= end:
            f.seek(pos)
            ch = f.read(8)
            cid, n = ch[:4], struct.unpack_from('>I', ch, 4)[0]
            if cid == b'COMM':
                comm = f.read(min(n, 64))
            elif cid == b'SSND':
                off = struct.unpack('>I', f.read(4))[0]
                ssnd = (pos + 16 + off, max(0, min(n, size - pos - 8) - 8 - off))
            elif cid == b'MARK':
                mark = f.read(min(n, 1 << 20))
            elif cid == b'INST':
                inst = f.read(min(n, 64))
            pos += 8 + n + (n & 1)
    if comm is None or ssnd is None or len(comm) < 18:
        raise FormatError('an AIFF file without its COMM or SSND chunk')
    chans, frames, bits = struct.unpack_from('>hIh', comm, 0)
    rate = extended80(comm[8:18])
    ctype = b'NONE'
    if form == b'AIFC':
        if len(comm) < 22:
            raise FormatError('an AIFF-C file without its compression type')
        ctype = comm[18:22]
    if ctype not in AIFC_KINDS:
        name = ctype.decode('latin-1').strip() or '?'
        raise FormatError(f'AIFF-C samples compressed as “{name}” are not read')
    kind, order = AIFC_KINDS[ctype]
    if ctype in (b'fl32', b'FL32'):
        bits = 32
    elif ctype in (b'fl64', b'FL64'):
        bits = 64
    elif ctype == b'in24':
        bits = 24
    elif ctype == b'in32':
        bits = 32
    if chans < 1 or rate <= 0 or not 1 <= bits <= 64:
        raise FormatError('a damaged AIFF file')
    i = SampleInfo(path, 'aiff')
    i.channels, i.rate, i.kind = chans, int(round(rate)), kind
    width = (bits + 7) // 8
    i.bits = 8 * width          # left-justified: read at the container's width
    start, avail = ssnd
    i.frames = min(frames, avail // (width * chans))
    i.aux = (start, width, order)
    i.loop, i.unity = aiff_marks_loop(mark, inst)
    if i.loop and not (0 <= i.loop[0] < i.loop[1] <= i.frames):
        i.loop = None
    return i


def aiff_frames(info):
    start, width, order = info.aux
    n, c = info.frames, info.channels
    with open(info.path, 'rb') as f:
        f.seek(start)
        raw = f.read(n * c * width)
    a = np.frombuffer(raw, np.uint8, n * c * width).reshape(n * c, width)
    if info.kind == 'float':
        x = np.frombuffer(a.tobytes(), order + ('f4' if width == 4 else 'f8'))
        return x.astype(np.float64).reshape(n, c)
    if order == '<':
        a = a[:, ::-1]
    v = np.zeros(n * c, np.int64)
    for k in range(width):                      # big-endian bytes, signed
        v = (v << 8) | a[:, k].astype(np.int64)
    top = 1 << (8 * width - 1)
    v = np.where(v >= top, v - 2 * top, v)
    return v.reshape(n, c)


# ------------------------------------------------------------------ FLAC


class FlacReader:
    """An MSB-first bit reader over a window of a FLAC file (RFC 9639 §5:
    "bits are read most significant first"). `W[b]` is the 64-bit
    big-endian word at byte b of the window, so any field of up to 57 bits
    is one shift and one mask; the window is rebuilt as the frames move
    along it."""
    def __init__(self, data, pos, frame_bytes):
        self.data = data
        self.need = frame_bytes + 16           # a frame, whole, past the window's start
        self.span = max(1 << 18, 2 * self.need)
        self.load(pos)

    def load(self, pos):
        span = self.span
        d = np.frombuffer(self.data[pos:pos + span + 8].ljust(span + 8, b'\0')[:span + 8], np.uint8)
        w = np.zeros(span, np.uint64)
        for k in range(8):
            w |= d[k:k + span].astype(np.uint64) << np.uint64(56 - 8 * k)
        self.W = w.tolist()
        self.base = pos
        self.p = 0                   # bit position in the window

    def ensure(self):
        """Move the window on to the reader's byte when a whole frame might
        not fit in what is left of it (call at a frame's start)."""
        if (self.p >> 3) + self.need > self.span:
            self.load(self.base + (self.p >> 3))

    def bits(self, n):
        if n == 0:
            return 0
        p = self.p
        if n > 32:
            hi = self.bits(n - 32)
            return (hi << 32) | self.bits(32)
        v = (self.W[p >> 3] >> (64 - n - (p & 7))) & ((1 << n) - 1)
        self.p = p + n
        return v

    def signed(self, n):
        v = self.bits(n)
        return v - (1 << n) if n and v >> (n - 1) else v

    def unary(self):
        """Zeros up to a one; the count."""
        q = 0
        while True:
            p = self.p
            s = p & 7
            x = self.W[p >> 3] & ((1 << (64 - s)) - 1)     # the bits from p to the word's end
            if x:
                z = (64 - s) - x.bit_length()
                self.p = p + z + 1
                return q + z
            q += 64 - s
            self.p = p + 64 - s

    def align(self):
        self.p = (self.p + 7) & ~7

    @property
    def byte(self):
        return self.base + (self.p >> 3)


def flac_start(f):
    """The byte past the `fLaC` marker (and past an ID3v2 tag, which some
    taggers put first) — or a FormatError."""
    f.seek(0)
    head = f.read(10)
    pos = 0
    if head[:3] == b'ID3' and len(head) == 10:
        size = 0
        for b in head[6:10]:
            size = (size << 7) | (b & 0x7F)
        pos = 10 + size + (10 if head[5] & 0x10 else 0)
    f.seek(pos)
    if f.read(4) != b'fLaC':
        raise FormatError('MP3 samples are not read' if pos else 'not a FLAC file')
    return pos + 4


def flac_info(path):
    """The metadata blocks read, the frames not (unless STREAMINFO does not
    say how many samples there are)."""
    with open(path, 'rb') as f:
        i, pos = flac_blocks(f, path)
    if i.frames == 0:                  # the length unknown: count it
        with open(path, 'rb') as f:
            i.frames = len(flac_decode(f.read(), pos, i)[0])
    if i.loop and not (0 <= i.loop[0] < i.loop[1] <= i.frames):
        i.loop = None
    return i


def flac_blocks(f, path):
    pos = flac_start(f)
    start = pos - 4
    i = SampleInfo(path, 'flac')
    md5 = None
    maxblock = maxframe = 0
    riff_smpl = aiff_mark = aiff_inst = None
    first = True
    while True:
        f.seek(pos)
        hd4 = f.read(4)
        if len(hd4) < 4:
            raise FormatError('a FLAC file that ends in its metadata')
        last, btype = hd4[0] >> 7, hd4[0] & 0x7F
        n = int.from_bytes(hd4[1:4], 'big')
        body = f.read(n) if btype in (0, 2) else b''
        if first and btype != 0:
            raise FormatError('a FLAC file without its STREAMINFO')
        first = False
        if btype == 0:                                       # §8.2
            v = int.from_bytes(body[10:18], 'big')
            i.rate = v >> 44
            i.channels = ((v >> 41) & 7) + 1
            i.bits = ((v >> 36) & 31) + 1
            i.frames = v & ((1 << 36) - 1)
            md5 = body[18:34]
            maxblock = int.from_bytes(body[2:4], 'big')
            maxframe = int.from_bytes(body[7:10], 'big')
        elif btype == 2 and len(body) >= 12:                 # §8.4, foreign metadata
            app, cid = body[:4], body[4:8]
            if app == b'riff' and cid == b'smpl':
                riff_smpl = body[12:]
            elif app == b'aiff' and cid == b'MARK':
                aiff_mark = body[12:]
            elif app == b'aiff' and cid == b'INST':
                aiff_inst = body[12:]
        pos += 4 + n
        if last:
            break
    if i.rate <= 0:
        raise FormatError('a FLAC file without a sample rate')
    i.aux = (pos, md5 if md5 and any(md5) else None, maxframe, maxblock, start)
    if riff_smpl is not None:
        i.loop, i.unity = smpl_loop(riff_smpl)
    elif aiff_inst is not None:
        i.loop, i.unity = aiff_marks_loop(aiff_mark, aiff_inst)
    return i, pos


BLOCK_SIZES = {1: 192, 2: 576, 3: 1152, 4: 2304, 5: 4608}
RATES = {1: 88200, 2: 176400, 3: 192000, 4: 8000, 5: 16000, 6: 22050, 7: 24000,
         8: 32000, 9: 44100, 10: 48000, 11: 96000}
DEPTHS = {1: 8, 2: 12, 4: 16, 5: 20, 6: 24, 7: 32}


def flac_frames(info):
    with open(info.path, 'rb') as f:
        data = f.read()
    pos, md5 = info.aux[:2]
    out = libflac_decode(data, info)
    if out is None:
        out = flac_decode(data, pos, info)
    if md5 is not None:
        width = (info.bits + 7) // 8
        dt = {1: '<i1', 2: '<i2', 3: None, 4: '<i4'}[width]
        if dt:
            raw = out.astype(dt).tobytes()
        else:
            u = (out.reshape(-1) & 0xFFFFFF).astype('<u4')
            raw = u.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
        if hashlib.md5(raw).digest() != md5:
            raise FormatError('a FLAC file that fails its MD5 check')
    if len(out) < info.frames:
        out = np.concatenate([out, np.zeros((info.frames - len(out), info.channels), np.int64)])
    return out[:info.frames]


_libflac = {}                # LIBFLAC -> its function, or None where it does not load


def libflac_decode(data, info):
    """flac_decode's samples by LIBFLAC — or None, for flac_decode to do or to
    say what is wrong: no library, or anything but a whole, sound stream of
    the length its header gives."""
    if LIBFLAC is None:
        return None
    import ctypes
    if LIBFLAC not in _libflac:
        try:
            f = ctypes.CDLL(LIBFLAC).microtone_flac_decode
            f.restype = ctypes.c_int64
            f.argtypes = (ctypes.c_char_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_uint64,
                          ctypes.c_uint32, ctypes.c_uint32)
        except (OSError, AttributeError) as e:
            print(f"warning: libFLAC does not load ({e}); decoding in Python")
            f = None
        _libflac[LIBFLAC] = f
    f = _libflac[LIBFLAC]
    if f is None or not 0 < info.frames * info.channels < 1 << 29:
        return None
    if info.aux[4]:
        data = data[info.aux[4]:]           # an ID3 tag before the stream
    out = np.empty((info.frames, info.channels), np.int32)
    done = f(data, len(data), out.ctypes.data, info.frames, info.channels, info.bits)
    return out.astype(np.int64) if done == info.frames else None


def flac_decode(data, pos, info):
    """Every frame from byte `pos` on (§9) -> int64 (frames, channels)."""
    # the largest frame (STREAMINFO's, else the most a frame can hold)
    fmax = info.aux[2] or (info.aux[3] or 65535) * info.channels * (info.bits + 1) // 8 + 64
    r = FlacReader(data, pos, fmax)
    blocks = []
    total = 0
    limit = info.frames or (1 << 62)
    while total < limit and r.byte + 2 <= len(data):
        r.ensure()
        if r.bits(14) != 0b11111111111110:
            if blocks and not info.frames:      # the stream's end, then something else
                break
            raise FormatError('a damaged FLAC file (no frame where one should start)')
        r.bits(1)                                   # reserved
        r.bits(1)                                   # blocking strategy
        bcode, rcode = r.bits(4), r.bits(4)
        ccode, dcode = r.bits(4), r.bits(3)
        r.bits(1)
        b = r.bits(8)                               # the coded number (§9.1.5)
        ones = 8 - (~b & 0xFF).bit_length()         # its leading ones: the bytes it takes
        for _ in range(max(0, ones - 1)):
            r.bits(8)
        if bcode == 6:
            bs = r.bits(8) + 1
        elif bcode == 7:
            bs = r.bits(16) + 1
        elif bcode in BLOCK_SIZES:
            bs = BLOCK_SIZES[bcode]
        elif bcode >= 8:
            bs = 1 << bcode
        else:
            raise FormatError('a damaged FLAC file (reserved block size)')
        if rcode == 12:
            r.bits(8)
        elif rcode in (13, 14):
            r.bits(16)
        r.bits(8)                                   # header CRC
        bps = info.bits if dcode == 0 else DEPTHS.get(dcode)
        if bps is None:
            raise FormatError('a damaged FLAC file (reserved bit depth)')
        if ccode < 8:
            nch, mode = ccode + 1, 0
        elif ccode <= 10:
            nch, mode = 2, ccode - 7
        else:
            raise FormatError('a damaged FLAC file (reserved channel code)')
        if nch != info.channels:
            raise FormatError('a FLAC file whose channels change')
        subs = []
        for ch in range(nch):
            side = (mode == 1 and ch == 1) or (mode == 2 and ch == 0) or (mode == 3 and ch == 1)
            subs.append(flac_subframe(r, bs, bps + (1 if side else 0)))
        if mode == 1:                               # left-side
            subs[1] = subs[0] - subs[1]
        elif mode == 2:                             # side-right
            subs[0] = subs[0] + subs[1]
        elif mode == 3:                             # mid-side (§4.2)
            mid = (subs[0] << 1) | (subs[1] & 1)
            side = subs[1]
            subs = [(mid + side) >> 1, (mid - side) >> 1]
        blocks.append(np.stack(subs, axis=1))
        total += bs
        r.align()
        r.bits(16)                                  # frame CRC
    if not blocks:
        return np.zeros((0, info.channels), np.int64)
    return np.concatenate(blocks)


def flac_subframe(r, bs, bps):
    """One subframe (§9.2) -> int64 array of `bs` samples."""
    if r.bits(1):
        raise FormatError('a damaged FLAC file (subframe padding)')
    t = r.bits(6)
    wasted = 0
    if r.bits(1):
        wasted = r.unary() + 1
        bps -= wasted
    if t == 0:
        out = np.full(bs, r.signed(bps), np.int64)
    elif t == 1:
        out = np.array([r.signed(bps) for _ in range(bs)], np.int64)
    elif 8 <= t <= 12:
        order = t - 8
        warm = [r.signed(bps) for _ in range(order)]
        res = flac_residual(r, bs, order)
        out = fixed_restore(warm, res, order)
    elif t >= 32:
        order = t - 31
        warm = [r.signed(bps) for _ in range(order)]
        prec = r.bits(4) + 1
        if prec == 16:
            raise FormatError('a damaged FLAC file (coefficient precision)')
        shift = r.signed(5)
        if shift < 0:
            raise FormatError('a damaged FLAC file (negative shift)')
        coefs = [r.signed(prec) for _ in range(order)]
        res = flac_residual(r, bs, order)
        out = np.array(lpc_restore(order)(warm, res.tolist(), coefs, shift), np.int64)
    else:
        raise FormatError('a damaged FLAC file (reserved subframe type)')
    if wasted:
        out = out << wasted
    return out


def flac_residual(r, bs, order):
    """The coded residual (§9.2.7) -> int64 array of bs - order values."""
    method = r.bits(2)
    if method > 1:
        raise FormatError('a damaged FLAC file (reserved residual coding)')
    pbits, esc = (4, 15) if method == 0 else (5, 31)
    porder = r.bits(4)
    parts = 1 << porder
    if bs % parts or (bs >> porder) < order:
        raise FormatError('a damaged FLAC file (partition order)')
    folded, raw = [], []          # Rice-coded (still folded) and escaped partitions
    W = r.W
    for part in range(parts):
        n = (bs >> porder) - (order if part == 0 else 0)
        k = r.bits(pbits)
        if k == esc:
            nb = r.bits(5)
            raw.append((len(folded), [r.signed(nb) for _ in range(n)] if nb else [0] * n))
            continue
        folded.extend(rice_run(r, W, n, k))
    v = np.array(folded, np.int64)
    v = (v >> 1) ^ -(v & 1)       # unfolded: 2n for n ≥ 0, −2n − 1 for n < 0
    for at, vals in reversed(raw):
        v = np.insert(v, at, vals)
    return v


_TAIL = [(1 << (64 - s)) - 1 for s in range(8)]     # a word's bits from bit s of its first byte


def rice_run(r, W, n, k):
    """n Rice-coded residuals with parameter k (§9.2.7.2), still folded.
    A codeword's unary part ends at the first one bit from p, which the
    64-bit word at p's byte shows (its bit_length); its k bits follow."""
    p = r.p
    res = [0] * n
    tail = _TAIL
    mk = (1 << k) - 1
    sh = 64 - k
    for i in range(n):
        s = p & 7
        x = W[p >> 3] & tail[s]
        if x:
            u = p - s + 65 - x.bit_length()             # just past the terminating one
        else:                                          # a unary longer than the word: the slow way
            r.p = p
            r.unary()
            u = r.p
        res[i] = ((u - p - 1) << k) | ((W[u >> 3] >> (sh - (u & 7))) & mk)
        p = u + k
    r.p = p
    return res


def fixed_restore(warm, res, order):
    """A fixed predictor of order k (§9.2.5) undone: its residual is the
    k-th backward difference, so the samples are k running sums, each
    started from the warm-up's own difference."""
    w = np.array(warm, np.int64)
    d = np.array(res, np.int64)
    for j in range(order - 1, -1, -1):
        c = np.diff(w, j)[-1] if order else 0
        d = c + np.cumsum(d)
    return np.concatenate([w, d]) if order else d


_LPC = {}


def lpc_restore(order):
    """A linear predictor of this order undone (§9.2.6), written out with
    the history in locals — the one loop no array operation can do, since
    each sample is predicted from the ones just decoded."""
    f = _LPC.get(order)
    if f is None:
        hist = [f's{j}' for j in range(1, order + 1)]
        cs = [f'c{j}' for j in range(1, order + 1)]
        src = [f'def lpc(warm, res, coefs, shift):',
               f'    out = list(warm)',
               f'    {", ".join(cs)}, = coefs',
               f'    {", ".join(hist)}, = warm[::-1]',
               f'    ap = out.append',
               f'    for e in res:',
               f'        x = e + (({" + ".join(f"{c}*{h}" for c, h in zip(cs, hist))}) >> shift)',
               f'        {", ".join(hist)}, = x, {", ".join(hist[:-1]) or ""}' if order > 1 else
               f'        s1 = x',
               f'        ap(x)',
               f'    return out']
        ns = {}
        exec('\n'.join(src), ns)
        f = _LPC[order] = ns['lpc']
    return f


# ------------------------------------------------------------------ Ogg


def ogg_pages(data):
    """Every page (RFC 3533 §6): (header type, granule, serial, segment
    lacing values, body offset)."""
    pos = 0
    n = len(data)
    while pos + 27 <= n:
        if data[pos:pos + 4] != b'OggS':
            nxt = data.find(b'OggS', pos + 1)
            if nxt < 0:
                return
            pos = nxt
            continue
        htype = data[pos + 5]
        gran, serial = struct.unpack_from('<qI', data, pos + 6)
        nseg = data[pos + 26]
        lace = data[pos + 27:pos + 27 + nseg]
        body = pos + 27 + nseg
        yield htype, gran, serial, lace, body
        pos = body + sum(lace)


def ogg_packets(data, serial=None):
    """The packets of one logical stream (the first, or `serial`), each
    with the granule position of the page it ENDS on when it is the last
    packet to end there, else None; and that serial."""
    out = []
    cur = []
    for htype, gran, ser, lace, body in ogg_pages(data):
        if serial is None:
            serial = ser
        if ser != serial:
            continue
        if not htype & 1 and cur:          # a page that does not continue a packet
            cur = []
        q = body
        ended = []
        for L in lace:
            cur.append(data[q:q + L])
            q += L
            if L < 255:
                out.append([b''.join(cur), None])
                ended.append(len(out) - 1)
                cur = []
        if ended and gran != -1:
            out[ended[-1]][1] = gran
        if htype & 4:
            break
    return out, serial


def ogg_info(path):
    with open(path, 'rb') as f:
        data = f.read()
    packets, _ = ogg_packets(data)
    if not packets:
        raise FormatError('an empty Ogg file')
    p0 = packets[0][0]
    if p0[:7] != b'\x01vorbis':
        if p0[:8] == b'OpusHead':
            raise FormatError('Ogg Opus samples are not read')
        if p0[:5] == b'\x7fFLAC':
            raise FormatError('FLAC in Ogg is not read')
        raise FormatError('an Ogg file that is not Vorbis')
    v = Vorbis(packets)
    i = SampleInfo(path, 'vorbis')
    i.rate, i.channels, i.kind, i.lossy = v.rate, v.channels, 'float', True
    i.bits = 32
    first, keep = v.span(None)
    i.frames = keep - first
    return i


def vorbis_frames(info):
    with open(info.path, 'rb') as f:
        data = f.read()
    packets, _ = ogg_packets(data)
    v = Vorbis(packets)
    pcm = v.decode()
    first, keep = v.span(len(pcm))
    out = pcm[first:keep]
    if len(out) < info.frames:
        out = np.concatenate([out, np.zeros((info.frames - len(out), info.channels))])
    return out[:info.frames]


# ------------------------------------------------------------------ Vorbis


FLOOR1_INVERSE_DB = np.array([                                       # spec §10.1
    1.0649863e-07, 1.1341951e-07, 1.2079015e-07, 1.2863978e-07,
    1.3699951e-07, 1.4590251e-07, 1.5538408e-07, 1.6548181e-07,
    1.7623575e-07, 1.8768855e-07, 1.9988561e-07, 2.1287530e-07,
    2.2670913e-07, 2.4144197e-07, 2.5713223e-07, 2.7384213e-07,
    2.9163793e-07, 3.1059021e-07, 3.3077411e-07, 3.5226968e-07,
    3.7516214e-07, 3.9954229e-07, 4.2550680e-07, 4.5315863e-07,
    4.8260743e-07, 5.1396998e-07, 5.4737065e-07, 5.8294187e-07,
    6.2082472e-07, 6.6116941e-07, 7.0413592e-07, 7.4989464e-07,
    7.9862701e-07, 8.5052630e-07, 9.0579828e-07, 9.6466216e-07,
    1.0273513e-06, 1.0941144e-06, 1.1652161e-06, 1.2409384e-06,
    1.3215816e-06, 1.4074654e-06, 1.4989305e-06, 1.5963394e-06,
    1.7000785e-06, 1.8105592e-06, 1.9282195e-06, 2.0535261e-06,
    2.1869758e-06, 2.3290978e-06, 2.4804557e-06, 2.6416497e-06,
    2.8133190e-06, 2.9961443e-06, 3.1908506e-06, 3.3982101e-06,
    3.6190449e-06, 3.8542308e-06, 4.1047004e-06, 4.3714470e-06,
    4.6555282e-06, 4.9580707e-06, 5.2802740e-06, 5.6234160e-06,
    5.9888572e-06, 6.3780469e-06, 6.7925283e-06, 7.2339451e-06,
    7.7040476e-06, 8.2047000e-06, 8.7378876e-06, 9.3057248e-06,
    9.9104632e-06, 1.0554501e-05, 1.1240392e-05, 1.1970856e-05,
    1.2748789e-05, 1.3577278e-05, 1.4459606e-05, 1.5399272e-05,
    1.6400004e-05, 1.7465768e-05, 1.8600792e-05, 1.9809576e-05,
    2.1096914e-05, 2.2467911e-05, 2.3928002e-05, 2.5482978e-05,
    2.7139006e-05, 2.8902651e-05, 3.0780908e-05, 3.2781225e-05,
    3.4911534e-05, 3.7180282e-05, 3.9596466e-05, 4.2169667e-05,
    4.4910090e-05, 4.7828601e-05, 5.0936773e-05, 5.4246931e-05,
    5.7772202e-05, 6.1526565e-05, 6.5524908e-05, 6.9783085e-05,
    7.4317983e-05, 7.9147585e-05, 8.4291040e-05, 8.9768747e-05,
    9.5602426e-05, 0.00010181521, 0.00010843174, 0.00011547824,
    0.00012298267, 0.00013097477, 0.00013948625, 0.00014855085,
    0.00015820453, 0.00016848555, 0.00017943469, 0.00019109536,
    0.00020351382, 0.00021673929, 0.00023082423, 0.00024582449,
    0.00026179955, 0.00027881276, 0.00029693158, 0.00031622787,
    0.00033677814, 0.00035866388, 0.00038197188, 0.00040679456,
    0.00043323036, 0.00046138411, 0.00049136745, 0.00052329927,
    0.00055730621, 0.00059352311, 0.00063209358, 0.00067317058,
    0.00071691700, 0.00076350630, 0.00081312324, 0.00086596457,
    0.00092223983, 0.00098217216, 0.0010459992, 0.0011139742,
    0.0011863665, 0.0012634633, 0.0013455702, 0.0014330129,
    0.0015261382, 0.0016253153, 0.0017309374, 0.0018434235,
    0.0019632195, 0.0020908006, 0.0022266726, 0.0023713743,
    0.0025254795, 0.0026895994, 0.0028643847, 0.0030505286,
    0.0032487691, 0.0034598925, 0.0036847358, 0.0039241906,
    0.0041792066, 0.0044507950, 0.0047400328, 0.0050480668,
    0.0053761186, 0.0057254891, 0.0060975636, 0.0064938176,
    0.0069158225, 0.0073652516, 0.0078438871, 0.0083536271,
    0.0088964928, 0.009474637, 0.010090352, 0.010746080,
    0.011444421, 0.012188144, 0.012980198, 0.013823725,
    0.014722068, 0.015678791, 0.016697687, 0.017782797,
    0.018938423, 0.020169149, 0.021479854, 0.022875735,
    0.024362330, 0.025945531, 0.027631618, 0.029427276,
    0.031339626, 0.033376252, 0.035545228, 0.037855157,
    0.040315199, 0.042935108, 0.045725273, 0.048696758,
    0.051861348, 0.055231591, 0.058820850, 0.062643361,
    0.066714279, 0.071049749, 0.075666962, 0.080584227,
    0.085821044, 0.091398179, 0.097337747, 0.10366330,
    0.11039993, 0.11757434, 0.12521498, 0.13335215,
    0.14201813, 0.15124727, 0.16107617, 0.17154380,
    0.18269168, 0.19456402, 0.20720788, 0.22067342,
    0.23501402, 0.25028656, 0.26655159, 0.28387361,
    0.30232132, 0.32196786, 0.34289114, 0.36517414,
    0.38890521, 0.41417847, 0.44109412, 0.46975890,
    0.50028648, 0.53279791, 0.56742212, 0.60429640,
    0.64356699, 0.68538959, 0.72993007, 0.77736504,
    0.82788260, 0.88168307, 0.9389798, 1.0,
])


def ilog(x):                                   # spec §9.2.1
    return x.bit_length() if x > 0 else 0


def float32_unpack(x):                          # spec §9.2.2
    mant = x & 0x1FFFFF
    exp = (x & 0x7FE00000) >> 21
    if x & 0x80000000:
        mant = -mant
    return math.ldexp(mant, exp - 788)


def lookup1_values(entries, dims):              # spec §9.2.3
    r = int(entries ** (1.0 / dims))
    while (r + 1) ** dims <= entries:
        r += 1
    while r > 0 and r ** dims > entries:
        r -= 1
    return r


class EndOfPacket(Exception):
    pass


class Bits:
    """An LSB-first bit reader over one packet (spec §2): `W[b]` is the
    64-bit little-endian word at byte b, so a field of up to 57 bits is one
    shift and one mask."""
    __slots__ = ('W', 'p', 'nbits')

    def __init__(self, pkt):
        n = len(pkt)
        d = np.frombuffer(pkt + b'\0' * 8, np.uint8)
        w = np.zeros(n + 1, np.uint64)
        for k in range(8):
            w |= d[k:k + n + 1].astype(np.uint64) << np.uint64(8 * k)
        self.W = w.tolist()
        self.p = 0
        self.nbits = 8 * n

    def read(self, n):
        p = self.p
        if p + n > self.nbits:
            self.p = self.nbits + 1
            raise EndOfPacket
        if n > 32:
            lo = self.read(32)
            return lo | (self.read(n - 32) << 32)
        self.p = p + n
        return (self.W[p >> 3] >> (p & 7)) & ((1 << n) - 1)

    def flag(self):
        return self.read(1)


class Codebook:
    """A codebook (spec §3): the Huffman code as a table read TBITS at a
    time (longer codewords by their length), and the VQ vectors."""
    TBITS = 10

    def __init__(self, b):
        if b.read(24) != 0x564342:
            raise FormatError('a damaged Ogg Vorbis file (codebook sync)')
        self.dims = b.read(16)
        self.entries = entries = b.read(24)
        lengths = [0] * entries                         # 0 = unused
        if b.flag():                                    # ordered
            cur = 0
            length = b.read(5) + 1
            while cur < entries:
                num = b.read(ilog(entries - cur))
                if cur + num > entries:
                    raise FormatError('a damaged Ogg Vorbis file (codebook lengths)')
                for k in range(cur, cur + num):
                    lengths[k] = length
                cur += num
                length += 1
        else:
            sparse = b.flag()
            for k in range(entries):
                if not sparse or b.flag():
                    lengths[k] = b.read(5) + 1
        self.lookup = b.read(4)
        self.vq = None
        if self.lookup in (1, 2):
            minimum = float32_unpack(b.read(32))
            delta = float32_unpack(b.read(32))
            vbits = b.read(4) + 1
            seq = b.flag()
            nvals = lookup1_values(entries, self.dims) if self.lookup == 1 else entries * self.dims
            mult = np.array([b.read(vbits) for _ in range(nvals)], np.float64)
            self.vq = self.vectors(mult, minimum, delta, seq, nvals)
        elif self.lookup != 0:
            raise FormatError('a damaged Ogg Vorbis file (codebook lookup type)')
        self.build(lengths)

    def vectors(self, mult, minimum, delta, seq, nvals):
        """Every entry's vector (spec §3.2.1, "VQ lookup table vector
        representation")."""
        e = np.arange(self.entries)
        out = np.zeros((self.entries, self.dims))
        last = np.zeros(self.entries)
        div = 1
        for i in range(self.dims):
            if self.lookup == 1:
                off = (e // div) % nvals
                div *= nvals
            else:
                off = e * self.dims + i
            out[:, i] = mult[off] * delta + minimum + last
            if seq:
                last = out[:, i]
        return out

    def build(self, lengths):
        """Codewords assigned in entry order, each the lowest free value of
        its length (spec §3.2.1): the free subtrees kept as (value
        left-aligned to 32 bits, depth)."""
        used = [(k, L) for k, L in enumerate(lengths) if L]
        self.single = None
        if len(used) == 1:
            self.single = used[0][0]
            return
        free = [(0, 0)]
        codes = []
        for k, L in used:
            best = None
            for idx, (val, d) in enumerate(free):
                if d <= L and (best is None or val < free[best][0]):
                    best = idx
            if best is None:
                raise FormatError('a damaged Ogg Vorbis file (overfull codebook)')
            val, d = free.pop(best)
            for y in range(d + 1, L + 1):
                free.append((val | (1 << (32 - y)), y))
            codes.append((k, val >> (32 - L), L))
        T = min(self.TBITS, max(L for _, _, L in codes))
        self.tbits = T
        tab = [-1] * (1 << T)
        longs = {}
        for k, code, L in codes:
            rev = int(format(code, f'0{L}b')[::-1], 2)   # the first bit read is the MSb
            if L <= T:
                v = (k << 6) | L
                for j in range(1 << (T - L)):
                    tab[rev | (j << L)] = v
            else:
                longs.setdefault(L, {})[rev] = k
        self.tab = tab
        self.longs = sorted(longs.items())

    def decode(self, b):
        """A codeword -> its entry (scalar context)."""
        if self.single is not None:
            b.read(1)
            return self.single
        p = b.p
        x = (b.W[p >> 3] >> (p & 7)) & ((1 << self.tbits) - 1)
        v = self.tab[x]
        if v >= 0:
            b.p = p + (v & 63)
            if b.p > b.nbits:
                raise EndOfPacket
            return v >> 6
        for L, d in self.longs:
            x = (b.W[p >> 3] >> (p & 7)) & ((1 << L) - 1)
            if x in d:
                b.p = p + L
                if b.p > b.nbits:
                    raise EndOfPacket
                return d[x]
        raise EndOfPacket


class Floor1:
    """Floor type 1 (spec §7)."""

    def __init__(self, b, books):
        parts = b.read(5)
        pclass = [b.read(4) for _ in range(parts)]
        maxc = max(pclass) if pclass else -1
        self.cdim, self.csub, self.cmaster, self.cbooks = [], [], [], []
        for _ in range(maxc + 1):
            self.cdim.append(b.read(3) + 1)
            sub = b.read(2)
            self.csub.append(sub)
            self.cmaster.append(b.read(8) if sub else None)
            self.cbooks.append([b.read(8) - 1 for _ in range(1 << sub)])
        self.mult = b.read(2) + 1
        rb = b.read(4)
        xs = [0, 1 << rb]
        for c in pclass:
            for _ in range(self.cdim[c]):
                xs.append(b.read(rb))
        if len(xs) > 65 or len(set(xs)) != len(xs):
            raise FormatError('a damaged Ogg Vorbis file (floor 1 X list)')
        self.pclass, self.xs, self.books = pclass, xs, books
        # low/high neighbours (spec §9.2.4, §9.2.5) and the sort order
        self.lo, self.hi = [0, 0], [0, 0]
        for i in range(2, len(xs)):
            lo = max((n for n in range(i) if xs[n] < xs[i]), key=lambda n: xs[n])
            hi = min((n for n in range(i) if xs[n] > xs[i]), key=lambda n: xs[n])
            self.lo.append(lo)
            self.hi.append(hi)
        self.order = sorted(range(len(xs)), key=lambda n: xs[n])
        self.range = (256, 128, 86, 64)[self.mult - 1]

    def decode(self, b):
        """spec §7.2.3: the Y list, or None for an unused floor."""
        try:
            if not b.flag():
                return None
            rbits = ilog(self.range - 1)
            ys = [b.read(rbits), b.read(rbits)]
            for c in self.pclass:
                cdim, cbits = self.cdim[c], self.csub[c]
                csub = (1 << cbits) - 1
                cval = self.books[self.cmaster[c]].decode(b) if cbits else 0
                for _ in range(cdim):
                    book = self.cbooks[c][cval & csub]
                    cval >>= cbits
                    ys.append(self.books[book].decode(b) if book >= 0 else 0)
            return ys
        except EndOfPacket:
            return None

    def curve(self, ys, n):
        """spec §7.2.4: the floor of `n` values for a decoded Y list."""
        xs, rng = self.xs, self.range
        fy = list(ys)
        step2 = [True, True] + [False] * (len(xs) - 2)
        for i in range(2, len(xs)):
            lo, hi = self.lo[i], self.hi[i]
            pred = render_point(xs[lo], fy[lo], xs[hi], fy[hi], xs[i])
            val = ys[i]
            highroom = rng - pred
            lowroom = pred
            room = highroom * 2 if highroom < lowroom else lowroom * 2
            if val:
                step2[lo] = step2[hi] = step2[i] = True
                if val >= room:
                    fy[i] = val - lowroom + pred if highroom > lowroom else pred - val + highroom - 1
                elif val & 1:
                    fy[i] = pred - (val + 1) // 2
                else:
                    fy[i] = pred + val // 2
            else:
                fy[i] = pred
        fy = [min(max(y, 0), rng - 1) for y in fy]
        # step 2: the lines through the points that moved
        x0s, y0s, x1s, y1s = [], [], [], []
        lx, ly = 0, fy[self.order[0]] * self.mult
        hx = hy = 0
        for i in self.order[1:]:
            if step2[i]:
                hy, hx = fy[i] * self.mult, xs[i]
                x0s.append(lx)
                y0s.append(ly)
                x1s.append(hx)
                y1s.append(hy)
                lx, ly = hx, hy
        if hx < n:
            x0s.append(hx)
            y0s.append(hy)
            x1s.append(n)
            y1s.append(hy)
        floor = render_lines(x0s, y0s, x1s, y1s, max(n, hx))[:n]
        return FLOOR1_INVERSE_DB[floor]


def render_point(x0, y0, x1, y1, x):            # spec §9.2.6
    dy = y1 - y0
    adx = x1 - x0
    off = abs(dy) * (x - x0) // adx
    return y0 - off if dy < 0 else y0 + off


def render_lines(x0s, y0s, x1s, y1s, n):
    """render_line (spec §9.2.7) over every segment at once. Its integer
    stepping (a base step, and the error term's carries) puts y at
    y0 + sign(dy)·⌊(x − x0)·|dy| / adx⌋ — render_point's value — at each x of
    [x0, x1): written so."""
    out = np.zeros(n, np.int64)
    x0 = np.array(x0s, np.int64)
    x1 = np.array(x1s, np.int64)
    y0 = np.array(y0s, np.int64)
    dy = np.array(y1s, np.int64) - y0
    lens = x1 - x0
    keep = lens > 0
    x0, x1, y0, dy, lens = x0[keep], x1[keep], y0[keep], dy[keep], lens[keep]
    if not len(x0):
        return out
    reps = lens.astype(np.intp)            # repeat counts are the platform's index type (wasm32: 32 bits)
    seg = np.repeat(np.arange(len(x0)), reps)
    m = np.arange(int(lens.sum())) - np.repeat(np.cumsum(lens) - lens, reps)
    y = y0[seg] + np.sign(dy[seg]) * ((m * np.abs(dy[seg])) // lens[seg])
    out[np.repeat(x0, reps) + m] = y
    return out


class Residue:
    """Residue types 0, 1, 2 (spec §8)."""

    def __init__(self, b, rtype, books):
        self.type = rtype
        self.begin = b.read(24)
        self.end = b.read(24)
        self.psize = b.read(24) + 1
        self.classes = b.read(6) + 1
        self.classbook = b.read(8)
        cascade = []
        for _ in range(self.classes):
            low = b.read(3)
            high = b.read(5) if b.flag() else 0
            cascade.append(high * 8 + low)
        self.books = [[(b.read(8) if c >> j & 1 else None) for j in range(8)] for c in cascade]
        self.all = books
        for row in self.books:
            for bk in row:
                if bk is not None and (bk >= len(books) or books[bk].vq is None):
                    raise FormatError('a damaged Ogg Vorbis file (residue book)')

    def decode(self, b, vectors, nodecode, n):
        """Add the packet's residue into `vectors` (each of length n), as
        spec §8.6.2; type 2 decodes one interleaved vector."""
        if self.type == 2:
            if all(nodecode):
                return
            ch = len(vectors)
            v = np.zeros(n * ch)
            self.decode01(b, [v], [False], n * ch, 1)
            for j in range(ch):
                vectors[j] += v[j::ch]
            return
        self.decode01(b, vectors, nodecode, n, self.type)

    def decode01(self, b, vectors, nodecode, size, fmt):
        begin, end = min(self.begin, size), min(self.end, size)
        psize = self.psize
        ptr = (end - begin) // psize
        if ptr <= 0:
            return
        cb = self.all[self.classbook]
        cwpc = cb.dims
        ncls = self.classes
        nv = len(vectors)
        cls = [[0] * (ptr + cwpc) for _ in range(nv)]
        live = [j for j in range(nv) if not nodecode[j]]
        try:
            for pss in range(8):
                pending = {}          # book -> ([partition offsets], [vector], [entries])
                pc = 0
                while pc < ptr:
                    if pss == 0:
                        for j in live:
                            temp = cb.decode(b)
                            row = cls[j]
                            for i in range(cwpc - 1, -1, -1):
                                row[i + pc] = temp % ncls
                                temp //= ncls
                    for _ in range(cwpc):
                        if pc >= ptr:
                            break
                        for j in live:
                            book = self.books[cls[j][pc]][pss]
                            if book is None:
                                continue
                            bk = self.all[book]
                            ents = [bk.decode(b) for _ in range(psize // bk.dims)]
                            acc = pending.get(book)
                            if acc is None:
                                acc = pending[book] = ([], [], [])
                            acc[0].append(begin + pc * psize)
                            acc[1].append(j)
                            acc[2].append(ents)
                        pc += 1
                self.flush(pending, vectors, psize, fmt)
        except EndOfPacket:
            self.flush(pending, vectors, psize, fmt)

    def flush(self, pending, vectors, psize, fmt):
        """Add one pass's partitions (no position twice in a pass)."""
        for book, (offs, vecs, ents) in pending.items():
            bk = self.all[book]
            e = bk.vq[np.array(ents, np.int64)]          # (parts, step, dims)
            if fmt == 0:
                vals = e.transpose(0, 2, 1).reshape(len(offs), psize)
            else:
                vals = e.reshape(len(offs), psize)
            offs = np.array(offs, np.int64)
            vecs = np.array(vecs, np.int64)
            for j in set(vecs.tolist()):
                sel = vecs == j
                idx = offs[sel][:, None] + np.arange(psize)
                vectors[j][idx] += vals[sel]
        pending.clear()


class Vorbis:
    """One Vorbis stream: headers parsed, packets decoded on request."""

    def __init__(self, packets):
        self.packets = packets
        ident = packets[0][0]
        if len(ident) < 30:
            raise FormatError('a damaged Ogg Vorbis file (identification header)')
        ver, ch, rate = struct.unpack_from('<IBI', ident, 7)
        bsz = ident[28]
        self.channels, self.rate = ch, rate
        self.bs = (1 << (bsz & 15), 1 << (bsz >> 4))
        if ver != 0 or ch == 0 or rate == 0 or self.bs[0] > self.bs[1] or self.bs[0] < 64:
            raise FormatError('a damaged Ogg Vorbis file (identification header)')
        if len(packets) < 3 or packets[2][0][:7] != b'\x05vorbis':
            raise FormatError('a damaged Ogg Vorbis file (no setup header)')
        self.setup(Bits(packets[2][0][7:]))
        self.audio = packets[3:]

    def setup(self, b):
        """spec §4.2.4."""
        try:
            self.books = [Codebook(b) for _ in range(b.read(8) + 1)]
            for _ in range(b.read(6) + 1):
                if b.read(16):
                    raise FormatError('a damaged Ogg Vorbis file (time domain)')
            self.floors = []
            for _ in range(b.read(6) + 1):
                ft = b.read(16)
                if ft == 0:
                    raise FormatError('Ogg Vorbis with floor 0 (an encoder of 2001 or before) is not read')
                if ft != 1:
                    raise FormatError('a damaged Ogg Vorbis file (floor type)')
                self.floors.append(Floor1(b, self.books))
            self.residues = []
            for _ in range(b.read(6) + 1):
                rt = b.read(16)
                if rt > 2:
                    raise FormatError('a damaged Ogg Vorbis file (residue type)')
                self.residues.append(Residue(b, rt, self.books))
            self.mappings = []
            ch = self.channels
            for _ in range(b.read(6) + 1):
                if b.read(16):
                    raise FormatError('a damaged Ogg Vorbis file (mapping type)')
                submaps = b.read(4) + 1 if b.flag() else 1
                coupling = []
                if b.flag():
                    for _ in range(b.read(8) + 1):
                        m, a = b.read(ilog(ch - 1)), b.read(ilog(ch - 1))
                        if m == a or m >= ch or a >= ch:
                            raise FormatError('a damaged Ogg Vorbis file (coupling)')
                        coupling.append((m, a))
                if b.read(2):
                    raise FormatError('a damaged Ogg Vorbis file (mapping)')
                mux = [b.read(4) for _ in range(ch)] if submaps > 1 else [0] * ch
                subs = []
                for _ in range(submaps):
                    b.read(8)
                    fl, rs = b.read(8), b.read(8)
                    if fl >= len(self.floors) or rs >= len(self.residues):
                        raise FormatError('a damaged Ogg Vorbis file (submap)')
                    subs.append((fl, rs))
                self.mappings.append((coupling, mux, subs))
            self.modes = []
            for _ in range(b.read(6) + 1):
                flag = b.read(1)
                if b.read(16) or b.read(16):
                    raise FormatError('a damaged Ogg Vorbis file (mode)')
                mp = b.read(8)
                if mp >= len(self.mappings):
                    raise FormatError('a damaged Ogg Vorbis file (mode mapping)')
                self.modes.append((flag, mp))
            if not b.read(1):
                raise FormatError('a damaged Ogg Vorbis file (setup framing)')
        except EndOfPacket:
            raise FormatError('a damaged Ogg Vorbis file (setup header cut short)')
        self.modebits = ilog(len(self.modes) - 1)

    def blocksize(self, pkt):
        """An audio packet's block size, or 0 for a packet that is not audio."""
        if not pkt or pkt[0] & 1:
            return 0
        mode = (pkt[0] >> 1) & ((1 << self.modebits) - 1)     # at most 6 bits (64 modes)
        if mode >= len(self.modes):
            return 0
        return self.bs[self.modes[mode][0]]

    def span(self, decoded):
        """(first, end) of the samples to keep (spec §A.2). The granule of the
        first page that ends an audio packet sets where time zero is — a
        smaller one than the samples decoded by then means the stream starts
        that many samples in — unless that page is also the last, whose
        granule says where the stream ENDS (a short stream: the excess is cut
        at the end); the last page's granule is the end. `decoded` is the
        number of samples decode() made, or None to count them from the
        packets' block sizes."""
        prev = 0
        total = 0
        recs = []
        for pkt, gran in self.audio:
            n = self.blocksize(pkt)
            if n:
                if prev:
                    total += prev // 4 + n // 4
                prev = n
            if gran is not None and gran >= 0:
                recs.append((total, gran))
        if decoded is None:
            decoded = total
        if not recs:
            return 0, decoded
        offset = recs[0][1] - recs[0][0] if len(recs) > 1 else 0   # granule of sample i: i + offset
        first = max(0, -offset)
        end = min(decoded, recs[-1][1] - offset)
        return first, max(first, end)

    def window(self, n, prev_long, next_long):
        """spec §4.3.1's window for a block of n."""
        key = (n, prev_long, next_long)
        w = self._windows.get(key) if hasattr(self, '_windows') else None
        if w is not None:
            return w
        if not hasattr(self, '_windows'):
            self._windows = {}
        long_block = n == self.bs[1] and self.bs[1] != self.bs[0]
        b0 = self.bs[0]
        if long_block and not prev_long:
            ls, le, ln = n // 4 - b0 // 4, n // 4 + b0 // 4, b0 // 2
        else:
            ls, le, ln = 0, n // 2, n // 2
        if long_block and not next_long:
            rs, re, rn = n * 3 // 4 - b0 // 4, n * 3 // 4 + b0 // 4, b0 // 2
        else:
            rs, re, rn = n // 2, n, n // 2
        w = [0.0] * n
        h = math.pi / 2
        for i in range(ls, le):
            s = dsin((i - ls + 0.5) / ln * h)
            w[i] = dsin(h * s * s)
        for i in range(le, rs):
            w[i] = 1.0
        for i in range(rs, re):
            s = dsin((i - rs + 0.5) / rn * h + h)
            w[i] = dsin(h * s * s)
        w = np.array(w)
        self._windows[key] = w
        return w

    def decode(self):
        """Every audio packet (spec §4.3) -> float64 (samples, channels),
        from the second block's start of output on, before trimming."""
        ch = self.channels
        prev_n = 0
        prev_tail = None
        chunks = []
        for pkt, _ in self.audio:
            n = self.blocksize(pkt)
            if not n:
                continue
            y = self.packet(pkt, n)
            if y is None:
                continue
            if prev_n:
                L = prev_n // 4 + n // 4
                out = np.zeros((L, ch))
                a = n // 4 - prev_n // 4            # the previous centre, in this block
                m = min(L, prev_n // 2)
                out[:m] += prev_tail[:m]
                lo = max(0, a)
                out[lo - a:] += y[lo:n // 2]
                chunks.append(out)
            prev_n, prev_tail = n, y[n // 2:]
        if not chunks:
            return np.zeros((0, ch))
        return np.concatenate(chunks)

    def packet(self, pkt, n):
        """One audio packet -> its windowed block (n, channels)."""
        b = Bits(pkt)
        ch = self.channels
        try:
            if b.read(1):
                return None
            mode = b.read(self.modebits)
            flag, mp = self.modes[mode]
            prev_long = next_long = True
            if flag:
                prev_long, next_long = bool(b.read(1)), bool(b.read(1))
        except EndOfPacket:
            return None
        coupling, mux, subs = self.mappings[mp]
        n2 = n // 2
        floors = []
        for j in range(ch):
            fl = self.floors[subs[mux[j]][0]]
            floors.append(fl.decode(b))
        noresidue = [f is None for f in floors]
        for m, a in coupling:
            if not noresidue[m] or not noresidue[a]:
                noresidue[m] = noresidue[a] = False
        res = [np.zeros(n2) for _ in range(ch)]
        for i, (_, rs) in enumerate(subs):
            members = [j for j in range(ch) if mux[j] == i]
            vecs = [res[j] for j in members]
            self.residues[rs].decode(b, vecs, [noresidue[j] for j in members], n2)
        for m, a in reversed(coupling):                    # spec §4.3.5
            M, A = res[m], res[a]
            pos_m = M > 0
            pos_a = A > 0
            new_m = np.where(pos_m, np.where(pos_a, M, M + A), np.where(pos_a, M, M - A))
            new_a = np.where(pos_m, np.where(pos_a, M - A, M), np.where(pos_a, M + A, M))
            res[m], res[a] = new_m, new_a
        out = np.zeros((n, ch))
        w = self.window(n, prev_long, next_long)
        for j in range(ch):
            if floors[j] is None:
                continue
            fl = self.floors[subs[mux[j]][0]]
            spec = fl.curve(floors[j], n2) * res[j]
            out[:, j] = imdct(spec) * w
        return out


# Sine and cosine for the windows and the transform's tables, in plain float
# arithmetic: the platform's libm differs in the last bit between machines
# (glibc and Pyodide's musl do), and these tables are every decoded sample's.
# Cody–Waite reduction by π/2 (fdlibm's three-part constant; |x| here is a
# few π at most), then Taylor series to degree 19/18 on [−π/4, π/4] — within
# an ulp or two of the true value, and the same bits under any Python.

_PIO2_1 = 1.57079632673412561417e+00       # π/2's first 33 bits
_PIO2_2 = 6.07710050630396597660e-11       # the next 33
_PIO2_2T = 2.02226624879595063154e-21      # the rest
_SIN_T = [(-1) ** k / math.factorial(2 * k + 1) for k in range(9, 0, -1)]
_COS_T = [(-1) ** k / math.factorial(2 * k) for k in range(9, 0, -1)]


def sincos(x):
    k = round(x * 0.63661977236758134308)     # 2/π
    r = ((x - k * _PIO2_1) - k * _PIO2_2) - k * _PIO2_2T
    z = r * r
    ps = 0.0
    for c in _SIN_T:
        ps = ps * z + c
    pc = 0.0
    for c in _COS_T:
        pc = pc * z + c
    sn = r + r * z * ps
    cs = 1.0 + z * pc
    q = k & 3
    if q == 0:
        return sn, cs
    if q == 1:
        return cs, -sn
    if q == 2:
        return -sn, -cs
    return -cs, sn


def dsin(x):
    return sincos(x)[0]


def dcos(x):
    return sincos(x)[1]


# The inverse MDCT (spec §4.3.7, "a detailed description of the MDCT is
# available in [1]"): y[i] = Σ_k X[k]·cos(2π/n·(i + 1/2 + n/4)·(k + 1/2)), i in
# 0…n−1, for the n/2 coefficients X — a DCT-IV of n/2 points read with its
# symmetries — the DCT-IV by a complex FFT of n/8 … written in real
# arithmetic, stage by stage, so it is the same floats on every machine.

_IMDCT = {}


def _imdct_tables(n2):
    t = _IMDCT.get(n2)
    if t is None:
        M = n2
        h = M // 2
        pre = [-math.pi * j / M for j in range(h)]
        post = [-math.pi * (4 * k + 1) / (4 * M) for k in range(h)]
        pre_c = np.array([dcos(a) for a in pre])
        pre_s = np.array([dsin(a) for a in pre])
        post_c = np.array([dcos(a) for a in post])
        post_s = np.array([dsin(a) for a in post])
        # the FFT of h points, radix 2
        bits = h.bit_length() - 1
        rev = np.array([int(format(i, f'0{bits}b')[::-1], 2) if bits else 0 for i in range(h)])
        stages = []
        size = 2
        while size <= h:
            half = size // 2
            ang = [-2 * math.pi * k / size for k in range(half)]
            stages.append((half, np.array([dcos(a) for a in ang]),
                           np.array([dsin(a) for a in ang])))
            size *= 2
        t = _IMDCT[n2] = (pre_c, pre_s, post_c, post_s, rev, stages)
    return t


def dct4(X):
    """u[k] = Σ_j X[j]·cos(π/M·(j + 1/2)(k + 1/2)), M = len(X) (even)."""
    M = len(X)
    h = M // 2
    pre_c, pre_s, post_c, post_s, rev, stages = _imdct_tables(M)
    # z[j] = (X[2j] + i·X[M−1−2j]) · e^{−iπj/M}; its FFT of M/2 points, then
    # · e^{−iπ(4k+1)/(4M)} gives W[k], and u[2k] = Re W[k], u[M−1−2k] = −Im W[k]
    # (the even and odd halves of the sum, each a cosine and a sine of one angle)
    a = X[0::2]
    bb = X[M - 1::-2]
    zr = a * pre_c - bb * pre_s
    zi = a * pre_s + bb * pre_c
    zr = zr[rev]
    zi = zi[rev]
    for half, wc, ws in stages:
        zr = zr.reshape(-1, 2, half)
        zi = zi.reshape(-1, 2, half)
        er, ei = zr[:, 0, :], zi[:, 0, :]
        orr, oi = zr[:, 1, :], zi[:, 1, :]
        tr = orr * wc - oi * ws
        ti = orr * ws + oi * wc
        zr = np.concatenate([er + tr, er - tr], axis=1).reshape(-1)
        zi = np.concatenate([ei + ti, ei - ti], axis=1).reshape(-1)
    cr = zr * post_c - zi * post_s
    ci = zr * post_s + zi * post_c
    u = np.empty(M)
    u[0::2] = cr
    u[M - 1::-2] = -ci
    return u


def imdct(X):
    """The n outputs of the n/2 coefficients X (see above)."""
    M = len(X)
    u = dct4(X)
    q = M // 2
    # y[i] = u[i + q] (i < q), −u[2M−1−(i+q)] (q ≤ i < 3q), −u[i+q−2M] (i ≥ 3q)
    return np.concatenate([u[q:], -u[::-1], -u[:q]])


# ------------------------------------------------------------------ command line


# ── Every sample file as 16 bits (WAV included) ───────────────────────────────
# What a soundfont reader asks for (sfz.py, exs2tsar.py): a file's header by what
# its bytes say (read_sample_info), its audio as int16 (read_sample_frames: wider
# and floating-point samples rounded half up, to_int16), and what that cost the
# samples — LOSSES ('wide' more than 16 bits, 'clipped' beyond full scale,
# 'lossy' an Ogg Vorbis source, 'channels' more than two, which the caller adds)
# and DAMAGED (files whose header read but whose audio did not: silence).

LOSSES = set()
DAMAGED = {}


class WavInfo:
    __slots__ = ('path', 'rate', 'channels', 'frames', 'kind', 'bits',
                 'data_off', 'block', 'loop', 'unity')


def read_wav_info(path):
    """The header of a WAV file, without its samples -> WavInfo, or a string
    saying why it cannot be read."""
    with open(path, 'rb') as f:
        head = f.read(12)
        if len(head) < 12 or head[:4] != b'RIFF' or head[8:12] != b'WAVE':
            return 'not a WAV file'
        size = os.fstat(f.fileno()).st_size
        w = WavInfo()
        w.path, w.loop, w.unity = path, None, None
        fmt = data = None
        pos = 12
        while pos + 8 <= size:
            f.seek(pos)
            ch = f.read(8)
            if len(ch) < 8:
                break
            cid, n = ch[:4], struct.unpack_from('<I', ch, 4)[0]
            if cid == b'fmt ':
                fmt = f.read(min(n, 40))
            elif cid == b'data':
                data = (pos + 8, min(n, size - pos - 8))
            elif cid == b'smpl' and n >= 36:
                body = f.read(min(n, 36 + 24 * 8))
                unity, fraction = struct.unpack_from('<II', body, 12)
                w.unity = unity if unity <= 127 else None
                loops = struct.unpack_from('<I', body, 28)[0]
                for k in range(min(loops, (len(body) - 36) // 24)):
                    _, ltype, ls, le = struct.unpack_from('<IIII', body, 36 + 24 * k)
                    if le > ls:        # dwEnd is the LAST sample of the loop
                        w.loop = (ls, le + 1)
                        break
            pos += 8 + n + (n & 1)
        if fmt is None or data is None or len(fmt) < 16:
            return 'no fmt or data chunk'
        tag, chans, rate, _, block, bits = struct.unpack_from('<HHIIHH', fmt)
        if tag == 0xFFFE and len(fmt) >= 26:
            tag = struct.unpack_from('<H', fmt, 24)[0]   # SubFormat GUID's first word
        if tag == 1 and bits in (8, 16, 24, 32):
            w.kind = 'int'
        elif tag == 3 and bits in (32, 64):
            w.kind = 'float'
        else:
            return f'sample format {tag}/{bits}-bit not supported'
        if not 1 <= chans or rate <= 0 or block < chans * bits // 8:
            return 'bad fmt chunk'
        w.rate, w.channels, w.bits, w.block = rate, chans, bits, block
        w.data_off = data[0]
        w.frames = data[1] // block
        if w.loop and not (0 <= w.loop[0] < w.loop[1] <= w.frames):
            w.loop = None
        return w


def read_wav_frames(w):
    """The whole of a WAV's audio as int16, shape (frames, channels)
    (to_int16's rounding)."""
    with open(w.path, 'rb') as f:
        f.seek(w.data_off)
        raw = f.read(w.frames * w.block)
    n, c, b = w.frames, w.channels, w.bits // 8
    if n == 0:
        return np.zeros((0, c), np.int16)
    a = np.frombuffer(raw, np.uint8, n * w.block).reshape(n, w.block)[:, :c * b]
    a = np.ascontiguousarray(a).reshape(n * c, b)
    if w.kind == 'float':
        v = np.frombuffer(a.tobytes(), '<f4' if b == 4 else '<f8').astype(np.float64)
    elif b == 1:
        v = a[:, 0].astype(np.int64) - 128
    elif b == 2:
        v = np.frombuffer(a.tobytes(), '<i2').astype(np.int64)
    elif b == 3:
        v = (a[:, 0].astype(np.int64) | (a[:, 1].astype(np.int64) << 8)
             | (a[:, 2].astype(np.int64) << 16))
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
    else:
        v = np.frombuffer(a.tobytes(), '<i4').astype(np.int64)
    return to_int16(v, w.kind, w.bits).reshape(n, c)


def to_int16(v, kind, bits):
    """Samples as int16: wider integers and floating point (full scale ±1)
    rounded to 16 bits, half up; narrower ones widened."""
    if bits > 8 or kind == 'float':
        LOSSES.add('wide')
    if kind == 'float':
        v = np.floor(v * 32768.0 + 0.5)
    elif bits > 16:
        v = (v + (1 << (bits - 17))) >> (bits - 16)
    elif bits < 16:
        v = v << (16 - bits)
    # 32768 is full scale rounded up, a step at most: only beyond it is a clip
    if v.size and (v.max() > 32768 or v.min() < -32768):
        LOSSES.add('clipped')
    return np.clip(v, -32768, 32767).astype(np.int16)


def read_sample_info(path):
    """A sample file's header, by what its first bytes say it is, whatever
    its name -> WavInfo or SampleInfo, or a string saying why it cannot be
    read."""
    try:
        with open(path, 'rb') as f:
            head = f.read(12)
    except OSError:
        return 'files it could not open'
    kind = sniff(head)
    if kind == 'wav':
        return read_wav_info(path)
    if kind is not None:
        return read_info(path)
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.wav', '.wave'):
        return 'not a WAV file'
    return f'{ext[1:].upper() or "extensionless"} samples are not read'


def damaged_report():
    """The report's line for DAMAGED, as a list (empty when none)."""
    if not DAMAGED:
        return []
    names = sorted(os.path.basename(p) for p in DAMAGED)
    more = f" and {len(names) - 3} more" if len(names) > 3 else ""
    return [f"{len(names)} damaged sample files, written as silence ({', '.join(names[:3])}{more})"]


def read_sample_frames(w):
    """The whole of a sample file's audio as int16, shape (frames, channels)."""
    if isinstance(w, WavInfo):
        return read_wav_frames(w)
    if w.lossy:
        LOSSES.add('lossy')
    try:
        v = read_frames(w)
    except FormatError as e:
        # its header was sound, so its zones are built; the audio is not
        if w.path not in DAMAGED:
            DAMAGED[w.path] = str(e)
            print(f"  warning: {os.path.basename(w.path)}: {e} — written as silence", flush=True)
        return np.zeros((w.frames, w.channels), np.int16)
    return to_int16(v.reshape(-1), w.kind, w.bits).reshape(v.shape)


class Decoded:
    """Sample files decoded to 16 bits when first asked for, the last `keep`
    of them kept: a converter reads a file's channels one after another,
    and an instrument's zones in their files' order."""

    def __init__(self, keep=2):
        self.keep, self.cache = keep, {}

    def channel(self, info, chan, reverse=False):
        """Channel `chan` of `info`'s file (reversed when `reverse`), int16."""
        key = info.path
        if key not in self.cache:
            if len(self.cache) >= self.keep:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = read_sample_frames(info)
        d = self.cache[key][:, chan]
        return d[::-1] if reverse else d

    def clear(self):
        self.cache.clear()


def main():
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('file')
    ap.add_argument('--raw', help='write the decoded audio here as raw s16le')
    args = ap.parse_args()
    i = read_info(args.file)
    if isinstance(i, str):
        raise SystemExit(f'{args.file}: {i}')
    print(f'{args.file}: {i.format}, {i.channels} ch, {i.rate} Hz, {i.frames} frames, '
          f'{i.kind} {i.bits} bits, loop {i.loop}, unity {i.unity}')
    if args.raw:
        v = read_frames(i)
        if i.kind == 'float':
            v = np.clip(np.floor(v * 32768.0 + 0.5), -32768, 32767)
        elif i.bits > 16:
            v = np.clip((v + (1 << (i.bits - 17))) >> (i.bits - 16), -32768, 32767)
        else:
            v = v << (16 - i.bits)
        with open(args.raw, 'wb') as f:
            f.write(v.astype('<i2').tobytes())


if __name__ == '__main__':
    main()
