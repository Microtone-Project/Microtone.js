"""storefile.py — a file in the desktop shell's store, written from a worker (Microtone.js).

In the Qt desktop build the converters run as they do in a browser: under
Pyodide, in a Web Worker of the page. A sound archive of gigabytes cannot sit
in Pyodide's in-memory file system, nor cross to the page in one message, nor
go back to the shell in one request. So a converter that is told where the
shell's store is (`--store /api/files/soundfonts`, src/convert/tsar_common.py)
writes its archive, and the temporary file its samples wait in, straight into
the store: a StoreFile buffers what is written and appends it a block at a
time (desktop-qt/src/filestore.cpp, POST ?append), and the archive takes its
samples' file whole without it passing through here (POST ?appendFrom).

The requests are synchronous XMLHttpRequests, which a worker may make; the
shell adds its token to every request of the app's own (TokenInterceptor).
Only `write`, `tell`, `flush`, `append_file`, `close` and `remove` are
offered — what tsar.TsarWriter needs — and nothing is ever read back.
"""
from urllib.parse import quote

BLOCK = 8 << 20          # bytes a request carries


class StoreError(OSError):
    pass


def _request(method, url, body=None):
    from js import XMLHttpRequest, Uint8Array
    x = XMLHttpRequest.new()
    x.open(method, url, False)
    if body is None:
        x.send()
    else:
        data = Uint8Array.new(len(body))
        data.assign(memoryview(body))
        x.send(data)
    if not 200 <= x.status < 300:
        raise StoreError(f"{method} {url}: {x.status} {x.responseText}")


class StoreFile:
    """The file `path` of the store at `base` (an /api/files/<store> URL),
    made empty when opened and written by appending."""

    def __init__(self, base, path):
        self.base, self.path = base.rstrip('/'), path
        self.url = self.base + '/' + '/'.join(quote(p, safe='') for p in path.split('/'))
        self.pos, self.buf, self.closed = 0, bytearray(), False
        _request('PUT', self.url, b'')

    def write(self, b):
        self.buf += b
        self.pos += len(b)
        if len(self.buf) >= BLOCK:
            self.flush()
        return len(b)

    def tell(self):
        return self.pos

    def flush(self):
        if self.buf:
            _request('POST', self.url + '?append', bytes(self.buf))
            self.buf = bytearray()

    def append_file(self, other):
        """The whole of `other` (a StoreFile of the same store) appended, by
        the shell."""
        self.flush()
        other.flush()
        _request('POST', self.url + '?appendFrom=' + quote(other.path, safe=''))
        self.pos += other.pos

    def close(self):
        if not self.closed:
            self.flush()
            self.closed = True

    def remove(self):
        self.closed = True
        self.buf = bytearray()
        _request('DELETE', self.url)
