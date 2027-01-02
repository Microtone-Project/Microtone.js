// A text file of the person's own beside their projects, in the desktop app:
// ~/Microtone/config.toml (prefs.js) and shortcuts.toml (shortcutstore.js),
// each at an address of the shell's file store (desktop-qt/src/filestore.cpp).
// It is read ONCE, synchronously, as the page starts: what it holds is wanted
// before the first paint and the first key, and the store is on the app's own
// loopback server. It is written whole, a moment after the last change.

const SAVE_DELAY_MS = 150;

/** {read() → text, or null where there is no file yet; write(make); flush()}.
 *  `make()` is the text, asked for when it is written; `what` and `path` name
 *  the file in a warning. read() throws where the file is there but cannot be
 *  read: what holds the setting must not then write over it. */
export function nativeText(url, {
  what, path = url, fetchFn = globalThis.fetch, XHR = globalThis.XMLHttpRequest,
} = {}) {
  let pending = null, timer = null;
  const put = () => {
    timer = null;
    if (pending === null) return;
    const body = pending();
    pending = null;
    fetchFn(url, { method: "PUT", body, keepalive: body.length < 60000, headers: { "Content-Type": "text/plain; charset=utf-8" } })
      .then((res) => { if (!res.ok) console.warn(`${what}: could not write ${path} (HTTP ${res.status})`); })
      .catch((err) => console.warn(`${what}: could not write them`, err));
  };
  return {
    read() {
      const req = new XHR();
      req.open("GET", url, false);
      req.send();
      if (req.status === 404) return null;
      if (req.status !== 200) throw new Error(`HTTP ${req.status}`);
      return req.responseText;
    },
    write(make) {
      pending = make;
      clearTimeout(timer);
      timer = setTimeout(put, SAVE_DELAY_MS);
    },
    /** Write now what the delay is holding (the page is going). */
    flush() { clearTimeout(timer); put(); },
  };
}
