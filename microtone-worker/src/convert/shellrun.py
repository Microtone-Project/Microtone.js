"""shellrun.py — a converter run by the desktop app's own Python (Microtone.js).

    python -I shellrun.py SCRIPT [ARGUMENT …]

The shell (desktop-qt/src/converter.cpp) starts this for a job of the page's
(native-convert.js): SCRIPT, by its bare name, is one of the compilers in
vendor/converters/, a driver beside this file or a tool at the app's root, and
runs here as it would on a command line. What it prints goes to the page as it
comes. Beside that this says two things, each a line of JSON after a \\x01:

    {"ready": "3.14.11"}     first of all: the interpreter works. Without it
                             the page runs the job in its own Python (Pyodide).
    {"error": "…"}           the script gave up: its own words (sys.exit("error:
                             …")), or a traceback.

Two things are quicker here than on a command line, and neither changes what a
file holds: the big sections are packed with Zstandard, for the page to unpack
at once (as shellzstd.py has it done for Pyodide), and samplefiles.py finds
libFLAC in the environment (MICROTONE_LIBFLAC).
"""
import json
import os
import runpy
import sys
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
FOLDERS = (os.path.join(ROOT, 'vendor', 'converters'), HERE, ROOT)

LEAST = 1 << 20      # smaller sections stay gzip, as on a command line
LEVEL = 3            # read once, by the page: the time is what counts


def say(word):
    print('\x01' + json.dumps(word), flush=True)


def pack_quickly():
    """taud_common.best_compress through this Python's own Zstandard, with the
    checksum the page wants before it trusts a frame (native-codec.js)."""
    try:
        from compression import zstd        # Python 3.14's
    except ImportError:
        return
    import taud_common
    in_python = taud_common.best_compress
    options = {zstd.CompressionParameter.compression_level: LEVEL,
               zstd.CompressionParameter.checksum_flag: 1}

    def best_compress(payload):
        if len(payload) >= LEAST:
            return zstd.compress(payload, options=options), 'zstd'
        return in_python(payload)

    taud_common.best_compress = best_compress


def main(argv):
    say({'ready': sys.version.split()[0]})
    sys.path[:0] = FOLDERS
    name = argv[0]
    path = next((p for p in (os.path.join(d, name) for d in FOLDERS) if os.path.isfile(p)), None)
    if path is None or os.path.basename(name) != name:
        say({'error': f'no converter called {name}'})
        return 1
    pack_quickly()
    sys.argv = list(argv)
    try:
        runpy.run_path(path, run_name='__main__')
    except SystemExit as e:
        if e.code in (0, None):
            return 0
        say({'error': e.code if isinstance(e.code, str) else f'converter exited with code {e.code}'})
        return 1
    except BaseException:
        say({'error': traceback.format_exc()})
        return 1
    return 0


if __name__ == '__main__':
    code = main(sys.argv[1:])
    sys.stdout.flush()
    os._exit(code)      # a pool of a gigabyte is not taken apart object by object first
