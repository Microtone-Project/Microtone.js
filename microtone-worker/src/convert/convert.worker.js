// Conversion worker — owns the Pyodide runtime (13 MB wasm; loaded once on
// the first conversion, kept for the session) so the UI thread never blocks.
// The desktop app has a Python of its own for the same jobs (native-convert.js),
// and comes here only when that does not run.
//
// in : {t:"convert", id, fileName, bytes, sf2?: {name, bytes}, tsar?: {name, blob},
//        banks?: [{name, bytes}], zstd?}
//                                 (a MIDI through a Taud Sound Archive — `tsar`, read
//                                  where it lies — comes back as the song alone, a
//                                  .tpif, and `programs`: the archive's programs it
//                                  plays, slot by slot)
//    | {t:"sf2", id, mode:"list"|"build", bytes, selection?, bpm?, stereo?, zstd?}
//    | {t:"bnk", id, mode:"list"|"build", bytes, selection?, zstd?}
//                                 (`zstd`: the desktop shell's Zstandard, which then
//                                  packs the result's big sections — shellzstd.py)
//    | {t:"taudify", id, bytes}   (sf2taudify.py: an .sf2 in, its .taud.sf2.gz out)
//    | {t:"tsar", id, bytes, source}  (sf2tsar.py: an .sf2 in, its .tsar out)
//    | {t:"sfz", id, root, name, files: [{path, file}], exs?, store?}
//                                 (sfz2tsar.py, or exs2tsar.py with `exs`: a folder
//                                  of instruments in, ONE .tsar out)
// out: {t:"status", id, line} / {t:"progress", id, value} stream, then
//      {t:"done", id, bytes, programs?} | {t:"done", id, parts: [{name, bytes} | {name, stored}]} (sfz:
//      `stored`, with `store`, the path in the shell's store the archive was written to)
//      | {t:"error", id, message}

import {
  CONVERTER_SOURCES, SF2BANK_SOURCE, BNKBANK_SOURCE, SHELLZSTD_SOURCE, SOUNDFONT_SOURCES, TSAR_DOCS,
  jobSpec, loadConverterRuntime, runConverter, progressOf, progressStepOf,
} from "./convert-core.js";

const VENDOR = new URL("../../vendor/", import.meta.url);

let runtimePromise = null; // single-flight boot
let queue = Promise.resolve(); // one conversion at a time
let taudifyReady = null;       // numpy + SOUNDFONT_SOURCES, on the first soundfont job

function ensureRuntime(onStatus) {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const { loadPyodide } = await import(new URL("pyodide/pyodide.js", VENDOR));
      const sources = {};
      const fetchSource = async (name, url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`fetch ${name}: HTTP ${res.status}`);
        sources[name] = new Uint8Array(await res.arrayBuffer());
      };
      await Promise.all([
        ...CONVERTER_SOURCES.map((n) => fetchSource(n, new URL(`converters/${n}`, VENDOR))),
        fetchSource(SF2BANK_SOURCE, new URL(SF2BANK_SOURCE, import.meta.url)),
        fetchSource(BNKBANK_SOURCE, new URL(BNKBANK_SOURCE, import.meta.url)),
      ]);
      return loadConverterRuntime({
        loadPyodide,
        indexURL: new URL("pyodide/", VENDOR).href,
        sources,
        onStatus,
      });
    })();
    runtimePromise.catch(() => { runtimePromise = null; }); // allow retry after a failed boot
  }
  return runtimePromise;
}

/** numpy and every script a soundfont job runs or imports
 *  (SOUNDFONT_SOURCES: the readers and command-line tools at the app's root,
 *  tsar_common.py and the *2tsar.py drivers beside this worker), installed
 *  once into a booted runtime. */
function ensureTaudify(py, onStatus) {
  if (!taudifyReady) {
    taudifyReady = (async () => {
      onStatus("loading numpy…");
      await py.loadPackage("numpy", { messageCallback: () => {}, errorCallback: onStatus });
      // …and the format's documents every archive carries (TAUD_SOUND_ARCHIVE.md
      // §4.3), beside tsar.py, where its writer looks for them
      for (const [name, path] of [...SOUNDFONT_SOURCES,
                                  ...TSAR_DOCS.map((d) => [d, `assets/${d}`])]) {
        const url = `../../${path}`;
        const res = await fetch(new URL(url, import.meta.url));
        if (!res.ok) throw new Error(`fetch ${name}: HTTP ${res.status}`);
        py.FS.writeFile(`/converters/${name}`, new Uint8Array(await res.arrayBuffer()));
      }
    })();
    taudifyReady.catch(() => { taudifyReady = null; });
  }
  return taudifyReady;
}

let shellZstdReady = null;     // shellzstd.py installed, on the first job that names the shell's

function ensureShellZstd(py, url) {
  shellZstdReady ??= (async () => {
    const res = await fetch(new URL(SHELLZSTD_SOURCE, import.meta.url));
    if (!res.ok) throw new Error(`fetch ${SHELLZSTD_SOURCE}: HTTP ${res.status}`);
    py.FS.writeFile(`/converters/${SHELLZSTD_SOURCE}`, new Uint8Array(await res.arrayBuffer()));
    py.runPython(`import shellzstd; shellzstd.install(${JSON.stringify(url)})`);
  })();
  return shellZstdReady;
}

/** How a job's result is read back (jobSpec `result`), from the runtime's own
 *  file system; "bytes" is runConverter's own way. */
const READ = {
  song: (spec) => (py) => ({
    bytes: py.FS.readFile(spec.output),
    programs: JSON.parse(new TextDecoder().decode(py.FS.readFile(spec.programs))).programs,
  }),
  archive: (spec) => (py) => JSON.parse(new TextDecoder().decode(py.FS.readFile(spec.output))).map((part) => {
    if (part.stored) return { name: part.name, stored: part.file };
    const bytes = py.FS.readFile(part.file);
    py.FS.unlink(part.file);
    return { name: part.name, bytes };
  }),
};

self.onmessage = (e) => {
  const m = e.data;
  if (!["convert", "sf2", "bnk", "taudify", "tsar", "sfz"].includes(m.t)) return;
  const status = (line) => self.postMessage({ t: "status", id: m.id, line });
  // The converters' "progress F [{step…}]" lines become progress messages.
  const log = (line) => {
    const value = progressOf(line);
    if (value === null) status(line);
    else self.postMessage({ t: "progress", id: m.id, value, step: progressStepOf(line) });
  };
  queue = queue.then(async () => {
    try {
      const spec = jobSpec(m); // validate the request before paying for boot
      m.bytes = null;          // the spec holds the input; runConverter lets it go once on MEMFS
      // a soundfont's job says it is starting the converter (Python, numpy:
      // seconds before its first line)
      if (m.t === "tsar" || m.t === "sfz") self.postMessage({ t: "progress", id: m.id, value: 0, step: { step: "start" } });
      const py = await ensureRuntime(status);
      if (m.t === "taudify" || m.t === "tsar" || m.t === "sfz") await ensureTaudify(py, status);
      if (m.zstd) await ensureShellZstd(py, m.zstd);
      status(spec.label);
      const out = runConverter(py, { ...spec, read: READ[spec.result]?.(spec) ?? null, onLog: log, release: true });
      if (spec.result === "archive") {
        const parts = out.map((p) => (p.stored ? p : { name: p.name, bytes: p.bytes.slice().buffer }));
        self.postMessage({ t: "done", id: m.id, parts }, parts.filter((p) => p.bytes).map((p) => p.bytes));
        return;
      }
      if (spec.result === "song") {
        const buf = out.bytes.slice().buffer;
        self.postMessage({ t: "done", id: m.id, bytes: buf, programs: out.programs }, [buf]);
        return;
      }
      const buf = out.slice().buffer;
      self.postMessage({ t: "done", id: m.id, bytes: buf }, [buf]);
    } catch (err) {
      self.postMessage({ t: "error", id: m.id, message: String(err.message ?? err) });
    }
  });
};
