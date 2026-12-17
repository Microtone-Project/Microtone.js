#!/usr/bin/env python3
"""sf2tsar.py — SoundFont 2 → Taud Sound Archive (.tsar) (Microtone.js).

Reads the .sf2 (midi2taud.parse_sf2: its zones, sample headers, and its
smpl chunk read where it lies) and hands every preset to tsar_common.py,
which builds the programs; this file adds what only a SoundFont has — its
INFO notices as the archive's source notes, its MIDI addresses.

    sf2tsar.py IN.sf2 [-o OUT.tsar] [--16bit] [--copyright TEXT] [--progress] [-v]

The samples go in as the soundfont has them, 8-bit (raised to full scale,
then the top byte of each frame, the players attenuated by as much) or with
--16bit all sixteen bits; see tsar_common.py for what a
program holds.
"""
import argparse
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import tsar_common  # noqa: E402  (puts vendor/converters on the path)
from tsar_common import REF_BPM, MAX_LAYERS  # noqa: E402,F401
import midi2taud  # noqa: E402
import tsar  # noqa: E402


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


def soundfont_info(path):
    """The INFO items of the soundfont at `path`: [(id, bytes)]."""
    with open(path, 'rb') as fh:
        head = fh.read(12)
        if head[:4] != b'RIFF' or head[8:12] != b'sfbk':
            sys.exit("error: not an SF2 file")
        while True:
            ch = fh.read(12)
            if len(ch) < 12:
                return []
            (n,) = struct.unpack_from('<I', ch, 4)
            if ch[:4] == b'LIST' and ch[8:12] == b'INFO':
                body = fh.read(n - 4)
                out, p = [], 0
                while p + 8 <= len(body):
                    cid = body[p:p + 4]
                    (m,) = struct.unpack_from('<I', body, p + 4)
                    out.append((cid, body[p + 8:p + 8 + m]))
                    p += 8 + m + (m & 1)
                return out
            fh.seek(n - 4 + (n & 1), 1)


def main():
    ap = argparse.ArgumentParser(description="SoundFont 2 → Taud Sound Archive.")
    ap.add_argument('input')
    ap.add_argument('-o', '--output', default=None, help="default <input stem>.tsar")
    ap.add_argument('--source', default=None,
                    help="the source's name for the provenance (default the input's file name)")
    ap.add_argument('--name', default=None, help="the archive's name (INAM)")
    ap.add_argument('--copyright', default='', help="the archive's own copyright notice")
    ap.add_argument('--max-layers', type=int, default=MAX_LAYERS, dest='max_layers')
    ap.add_argument('--16bit', action='store_true', dest='bits16',
                    help="keep the samples' 16 bits (default: 8, what an import plays)")
    ap.add_argument('--progress', action='store_true',
                    help="print 'progress F' lines (0 <= F <= 1) as it works")
    ap.add_argument('-v', '--verbose', action='store_true')
    args = ap.parse_args()
    tsar_common.VERBOSE = args.verbose
    midi2taud.VERBOSE = args.verbose
    progress = tsar_common.progress_printer(args.progress)

    stem = args.input[:-4] if args.input.lower().endswith('.sf2') else args.input
    for suffix in ('.taud',):
        if stem.lower().endswith(suffix):
            stem = stem[:-len(suffix)]
    out = args.output or stem + '.tsar'
    info = soundfont_info(args.input)
    writer = tsar_common.new_writer(out)
    sf = midi2taud.parse_sf2(args.input)
    try:
        made = tsar_common.add_programs(writer, sf, progress=tsar_common.scaled(progress, 0, 0.95),
                                        max_layers=args.max_layers, bits=16 if args.bits16 else 8)
    finally:
        sf.close()
    if not made:
        sys.exit("error: no preset in it could be converted")
    progress(0.95, 'write')
    if not args.bits16:
        writer.losses |= tsar.LOSS_8BIT      # a SoundFont's samples have 16 bits (§3.1)
    strings = info_strings(info)
    source = args.source or os.path.basename(args.input)
    total = writer.write(out, source=source, copyright=args.copyright,
                         notes=source_notes(info),
                         name=args.name or strings.get('INAM', '').strip() or os.path.basename(stem),
                         software='sf2tsar 3')
    progress(1.0)
    print(f"{args.input}: {made} programs, {len(writer.samples)} samples -> {out}: "
          f"{total / 1048576:.2f} MiB")


if __name__ == '__main__':
    main()
