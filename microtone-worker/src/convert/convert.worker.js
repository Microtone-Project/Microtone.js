// Conversion worker — owns the Pyodide runtime (13 MB wasm; loaded once on
// the first conversion, kept for the session) so the UI thread never blocks.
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
  CONVERTER_SOURCES, SF2BANK_SOURCE, BNKBANK_SOURCE, SF2TAUDIFY_SOURCE, SHELLZSTD_SOURCE, SOUNDFONT_SOURCES,
  SF2TSAR_SOURCE, TSAR_DOCS,
  converterFor, loadConverterRuntime, runConverter, buildArgv, taudifyArgv, sfzJob, tsarArgv,
  progressOf,
  progressStepOf,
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

/** Build the runConverter spec for one incoming message. */
function jobSpec(m) {
  if (m.t === "sfz") {
    // The picked folder's files stay Blobs, read by Python only as it needs
    // each one (WORKERFS): an orchestra's samples never sit in memory whole.
    return {
      label: `converting ${m.name}…`,
      // on the desktop the archive goes straight into the shell's store (its name there)
      ...sfzJob(`/sfz/${m.root}`, m.store ? `${m.name}.tsar` : "/out.tsar", "/out.json", m.name, m.root,
                { exs: !!m.exs, store: m.store ?? null }),
      inputs: [],
      mount: { path: "/sfz", blobs: m.files.map((f) => ({ name: f.path, data: f.file })) },
      output: "/out.json",
      read: (py) => JSON.parse(new TextDecoder().decode(py.FS.readFile("/out.json"))).map((part) => {
        if (part.stored) return { name: part.name, stored: part.file };
        const bytes = py.FS.readFile(part.file);
        py.FS.unlink(part.file);
        return { name: part.name, bytes };
      }),
    };
  }
  if (m.t === "tsar") {
    return {
      label: "converting the soundfont…",
      script: SF2TSAR_SOURCE,
      argv: tsarArgv("/sf.sf2", "/out.tsar", m.source || "soundfont.sf2"),
      inputs: [{ path: "/sf.sf2", bytes: new Uint8Array(m.bytes) }],
      output: "/out.tsar",
      cleanup: ["/out.tsar.taud.sf2.tmp"],
    };
  }
  if (m.t === "taudify") {
    return {
      label: "converting the soundfont…",
      script: SF2TAUDIFY_SOURCE,
      argv: taudifyArgv("/sf.sf2", "/out.taud.sf2"),
      inputs: [{ path: "/sf.sf2", bytes: new Uint8Array(m.bytes) }],
      output: "/out.taud.sf2.gz",
      cleanup: ["/out.taud.sf2"],
    };
  }
  if (m.t === "convert") {
    const conv = converterFor(m.fileName);
    if (!conv) throw new Error(`no converter for ${m.fileName}`);
    if (conv.isMidi && !m.sf2 && !m.tsar) throw new Error("MIDI conversion needs a soundfont");
    if (conv.needsBank && !(m.banks?.length)) {
      throw new Error("AdLib conversion needs an instrument bank (.bnk)");
    }
    const inPath = "/in." + m.fileName.toLowerCase().split(".").pop();
    const inputs = [{ path: inPath, bytes: new Uint8Array(m.bytes) }];
    if (conv.isMidi && m.sf2) inputs.push({ path: "/sf.sf2", bytes: new Uint8Array(m.sf2.bytes) });
    if (conv.isMidi && m.tsar) {
      // The archive is read where it lies (WORKERFS): the converter reads its
      // indexes and its programs' IMid sections, never a sample.
      return {
        label: `converting ${m.fileName}…`,
        script: conv.script,
        argv: buildArgv({
          isMidi: true, inPath, sf2Path: "/tsar/library.tsar", tsar: true, outPath: "/out.tpif",
          rpb: m.rpb ?? null,
          keepDuplicatePatterns: m.keepDuplicatePatterns === true,
          realign: m.realign ?? null,
          quantise: m.quantise ?? null, quantiseStrength: m.quantiseStrength ?? 100,
        }),
        inputs,
        mount: { path: "/tsar", blobs: [{ name: "library.tsar", data: m.tsar.blob }] },
        output: "/out.tpif",
        cleanup: ["/out.tpif.json"],
        read: (py) => ({
          bytes: py.FS.readFile("/out.tpif"),
          programs: JSON.parse(new TextDecoder().decode(py.FS.readFile("/out.tpif.json"))).programs,
        }),
      };
    }
    const bankPaths = (m.banks ?? []).map((b, i) => `/bank${i}.bnk`);
    bankPaths.forEach((path, i) => {
      inputs.push({ path, bytes: new Uint8Array(m.banks[i].bytes) });
    });
    return {
      label: `converting ${m.fileName}…`,
      script: conv.script,
      argv: buildArgv({
        isMidi: conv.isMidi, needsBank: conv.needsBank, inPath, sf2Path: "/sf.sf2",
        bankPaths, outPath: "/out.taud",
        rpb: m.rpb ?? null, trimPatches: m.trimPatches === true,
        stereoSamples: m.stereoSamples === true,
        keepDuplicatePatterns: m.keepDuplicatePatterns === true,
        realign: m.realign ?? null,
        quantise: m.quantise ?? null, quantiseStrength: m.quantiseStrength ?? 100,
      }),
      inputs,
      output: "/out.taud",
    };
  }
  if (m.t === "sf2") {
    // the sf2bank driver — list presets or build a bank
    const inputs = [{ path: "/sf.sf2", bytes: new Uint8Array(m.bytes) }];
    if (m.mode === "list") {
      return {
        label: "reading soundfont presets…",
        script: SF2BANK_SOURCE,
        argv: ["list", "/sf.sf2", "/out.json"],
        inputs,
        output: "/out.json",
      };
    }
    inputs.push({ path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify(m.selection)) });
    return {
      label: `building bank (${m.selection.length} presets)…`,
      script: SF2BANK_SOURCE,
      argv: ["build", "/sf.sf2", "/sel.json", "/out.tsii", "--bpm", String(m.bpm ?? 125),
             ...(m.stereo ? ["--stereo"] : [])],
      inputs,
      output: "/out.tsii",
    };
  }
  // m.t === "bnk": the bnkbank driver — list patches or build a bank
  const inputs = [{ path: "/in.bnk", bytes: new Uint8Array(m.bytes) }];
  if (m.mode === "list") {
    return {
      label: "reading AdLib bank patches…",
      script: BNKBANK_SOURCE,
      argv: ["list", "/in.bnk", "/out.json"],
      inputs,
      output: "/out.json",
    };
  }
  inputs.push({ path: "/sel.json", bytes: new TextEncoder().encode(JSON.stringify(m.selection)) });
  return {
    label: `building bank (${m.selection.length} patches)…`,
    script: BNKBANK_SOURCE,
    argv: ["build", "/in.bnk", "/sel.json", "/out.tsii"],
    inputs,
    output: "/out.tsii",
  };
}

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
      const out = runConverter(py, { ...spec, onLog: log, release: true });
      if (m.t === "sfz") {
        const parts = out.map((p) => (p.stored ? p : { name: p.name, bytes: p.bytes.slice().buffer }));
        self.postMessage({ t: "done", id: m.id, parts }, parts.filter((p) => p.bytes).map((p) => p.bytes));
        return;
      }
      if (out.programs) {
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
