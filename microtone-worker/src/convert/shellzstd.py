"""shellzstd.py — a conversion's sections packed by the desktop shell (Microtone.js).

A converter gzips its sample image at level 9, which for a pool of 256 MiB takes
21 s even in native Python — and in the app the page unpacks it again at
once. In the Qt desktop build the converter worker calls `install`
with the address of the shell's Zstandard (desktop-qt/src/codec.cpp), and the
big sections go there instead. What a converter writes on a command line, or in
a browser, is untouched.

The request is a synchronous XMLHttpRequest, as storefile.py's are.
"""
import taud_common

LEAST = 1 << 20      # smaller sections are not worth a request
LEVEL = 3            # read once, by the page: the time is what counts


def _pack(url, payload):
    from js import Blob, Uint8Array, XMLHttpRequest
    from pyodide.ffi import to_js
    data = Uint8Array.new(len(payload))
    data.assign(memoryview(payload))
    x = XMLHttpRequest.new()
    x.open("POST", f"{url}?pack={LEVEL}", False)
    x.responseType = "arraybuffer"
    x.send(Blob.new(to_js([data])))      # much faster than the array itself
    if x.status != 200:
        raise OSError(f"HTTP {x.status}")
    return Uint8Array.new(x.response).to_bytes()


def install(url):
    in_python = taud_common.best_compress

    def best_compress(payload):
        if len(payload) >= LEAST:
            try:
                return _pack(url, payload), "zstd"
            except Exception as e:
                taud_common.vprint(f"  the shell's Zstandard failed ({e}); compressing here")
        return in_python(payload)

    taud_common.best_compress = best_compress
