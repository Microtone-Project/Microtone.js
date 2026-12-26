// Conversion core — drives the *2taud.py converters (vendor/converters/)
// inside a Pyodide runtime. Environment-agnostic: the Web Worker
// (convert.worker.js) and the Node tests both call loadConverterRuntime /
// runConverter, differing only in how they obtain the vendor file bytes.
//
// The converters are the canonical Python sources, authored here and ported to
// TSVM (vendor/VENDOR-VERSIONS.md); running them as they are is the whole point —
// no JS port to drift.

/** Converter script per input extension. */
export const CONVERTERS = {
  mod: "mod2taud.py",
  s3m: "s3m2taud.py",
  it: "it2taud.py",
  xm: "xm2taud.py",
  mon: "mon2taud.py",
  ims: "ims2taud.py",
  sop: "sop2taud.py",
  mid: "midi2taud.py",
  midi: "midi2taud.py",
};

/** Extensions whose converter needs a second input: the instrument bank.
 *  `.sop` is deliberately NOT here: it is an AdLib format too, but an OPL3 one
 *  that CARRIES its instruments, so it arrives complete and asking for a bank
 *  would be sending the user after a file that does not exist. */
export const BANK_EXTS = new Set(["ims"]);

export const CONVERTER_SOURCES = [
  "taud_common.py", "mod2taud.py", "s3m2taud.py", "it2taud.py",
  "xm2taud.py", "mon2taud.py", "midi2taud.py",
  // the Taud Sound Archive's reader and writer: midi2taud converts through an
  // archive, sf2tsar.py, sfz2tsar.py and exs2tsar.py make one
  "tsar.py",
  // the sample fit (cap at 65535 frames, then the pool): midi2taud's, and
  // core/format/samplefit.js's twin, which an archive import runs
  "samplefit.py",
  // ims2taud imports opl2taud (the OPL→FM-rack instrument compiler) and the
  // Johab decoder its titles are written in; all three are plain stdlib.
  "ims2taud.py", "opl2taud.py", "johab2unicode.py", "johab_symbols.py",
  // sop2taud shares all three with ims2taud: the same OPL instrument compiler
  // (four operators wide for a .sop) and the same Johab decoder, since both
  // formats come out of the same Korean BBS scene and write their titles in it.
  "sop2taud.py",
];

/** Microtone.js's own SF2→bank driver (src/convert/sf2bank.py) — installed
 *  alongside the vendored converters; imports midi2taud from the same dir. */
export const SF2BANK_SOURCE = "sf2bank.py";

/** The soundfont builder (sf2taudify.py, at the app's root): rewrites an
 *  .sf2 into the shape the bank build reduces it to, and gzips it — what the
 *  File view's Soundfonts tab keeps. Needs numpy (vendor/pyodide/'s wheel),
 *  loaded only for this job. */
export const SF2TAUDIFY_SOURCE = "sf2taudify.py";

/** Microtone.js's own SF2 → Taud Sound Archive driver (src/convert/sf2tsar.py):
 *  every preset built by midi2taud's machinery into a program of one .tsar,
 *  its samples kept whole (TAUD_SOUND_ARCHIVE.md §10) — what the soundfont
 *  library keeps. Installed with the taudify job's files. */
export const SF2TSAR_SOURCE = "sf2tsar.py";

/** The archive builder every soundfont reader shares (src/convert/
 *  tsar_common.py): a reader's soundfont model in, programs out. */
export const TSAR_COMMON_SOURCE = "tsar_common.py";

/** SFZ instruments → Taud Sound Archive (src/convert/sfz2tsar.py): sfz.py's
 *  zones handed to tsar_common in memory — no SoundFont file between. */
export const SFZ2TSAR_SOURCE = "sfz2tsar.py";

/** A file in the desktop shell's store, written a piece at a time from the
 *  worker (src/convert/storefile.py): where a converter given `--store`
 *  writes its archive, which then never passes through the page. */
export const STOREFILE_SOURCE = "storefile.py";

/** A conversion's big sections packed by the desktop shell instead of in
 *  Python (src/convert/shellzstd.py): the worker installs it when a job says
 *  where the shell's Zstandard is. */
export const SHELLZSTD_SOURCE = "shellzstd.py";

/** Logic's EXS24 instruments → Taud Sound Archive (src/convert/exs2tsar.py):
 *  exs24.py reads them as sfz.py's regions, then it is sfz2tsar's. */
export const EXS2TSAR_SOURCE = "exs2tsar.py";

/** The format's documents every archive carries (TAUD_SOUND_ARCHIVE.md §4.3),
 *  in microtone-worker/assets/: installed beside tsar.py, where its writer
 *  finds them (it finds the repository's own copies on a command line). */
export const TSAR_DOCS = ["TAUD_SOUND_ARCHIVE.md", "TAUD_FILE_FORMAT.md"];

/** argv for sf2tsar: the archive at `outPath`, `source` its provenance's
 *  source (the file name it was added as), "progress F" lines. */
export function tsarArgv(inPath, outPath, source) {
  return [inPath, "-o", outPath, "--source", source, "--progress"];
}

/** argv for sf2taudify: the .gz lands beside `outPath` (outPath + ".gz"),
 *  and --progress streams "progress F" lines (see progressOf). */
export function taudifyArgv(inPath, outPath) {
  return [inPath, "-o", outPath, "--progress"];
}

/** The SFZ reader (sfz.py, at the app's root): a folder of .sfz instruments
 *  read in SFZ's own words, for sfz2tsar.py to compile. */
export const SFZ_SOURCE = "sfz.py";

/** The sample-file reader every instrument reader uses — WAV, AIFF, FLAC,
 *  Ogg Vorbis (samplefiles.py, at the app's root). */
export const SAMPLEFILES_SOURCE = "samplefiles.py";

/** The reader of Logic's EXS24 instruments (exs24.py, at the app's root),
 *  for exs2tsar.py to compile. */
export const EXS24_SOURCE = "exs24.py";

/** Every script a soundfont job (sf2tsar, sfz2tsar, exs2tsar, sf2taudify)
 *  may run or import, with its path under the app's root: the
 *  worker installs them all beside the converters on the first such job
 *  (and the tests as it does). numpy is the job's, loaded with them. */
export const SOUNDFONT_SOURCES = [
  [SF2TAUDIFY_SOURCE, SF2TAUDIFY_SOURCE],
  [SFZ_SOURCE, SFZ_SOURCE],
  [SAMPLEFILES_SOURCE, SAMPLEFILES_SOURCE],
  [EXS24_SOURCE, EXS24_SOURCE],
  [TSAR_COMMON_SOURCE, `src/convert/${TSAR_COMMON_SOURCE}`],
  [SF2TSAR_SOURCE, `src/convert/${SF2TSAR_SOURCE}`],
  [SFZ2TSAR_SOURCE, `src/convert/${SFZ2TSAR_SOURCE}`],
  [EXS2TSAR_SOURCE, `src/convert/${EXS2TSAR_SOURCE}`],
  [STOREFILE_SOURCE, `src/convert/${STOREFILE_SOURCE}`],
];

/** The script and argv the library runs for a folder of instruments: ONE
 *  Taud Sound Archive of the whole folder (round robins and random layers
 *  kept), a manifest naming it, and "progress F" lines — sfz2tsar.py, or
 *  exs2tsar.py when `exs` (its EXS24 instruments instead of its SFZ ones).
 *  `source` is the folder's name as it was picked. With `store` (the
 *  desktop's soundfont store, opfs.soundfontStoreBase) the archive is
 *  written there, `outPath` its name in it, under converting/. */
export function sfzJob(inPath, outPath, manifestPath, name, source = name, { exs = false, store = null } = {}) {
  return {
    script: exs ? EXS2TSAR_SOURCE : SFZ2TSAR_SOURCE,
    argv: [inPath, "-o", outPath, "--manifest", manifestPath, "--name", name, "--source", source, "--progress",
           ...(store ? ["--store", store] : [])],
  };
}

const PROGRESS_LINE = /^progress ([0-9.]+)(?: (\{.*\}))?$/;

/** The fraction in one of the converters' "progress F" lines, or null. */
export function progressOf(line) {
  const m = PROGRESS_LINE.exec(line.trim());
  return m ? Math.min(1, Number(m[1])) : null;
}

/** What a "progress F {…}" line says is being done (tsar_common.py
 *  progress_printer): {step, …its fields}, or null when it says nothing. */
export function progressStepOf(line) {
  const m = PROGRESS_LINE.exec(line.trim());
  if (!m?.[2]) return null;
  try {
    const step = JSON.parse(m[2]);
    return step && typeof step.step === "string" ? step : null;
  } catch {
    return null;
  }
}

/** What a compiler says the song lost, in the last line it prints
 *  (taud_common.py print_warnings): [{kind, count, of: [[what, how often], …],
 *  …facts}], empty when nothing was; null for any other line. */
export function warningsOf(line) {
  const m = /^warnings (\[.*\])$/.exec(line.trim());
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Microtone.js's own BNK→bank driver (src/convert/bnkbank.py) — installed
 *  alongside the vendored converters; imports opl2taud from the same dir. */
export const BNKBANK_SOURCE = "bnkbank.py";

/** {script, isMidi, needsBank} for a file name, or null when it's not a
 *  convertible type. `needsBank` marks the songs that NAME their instruments
 *  instead of storing them and so need a .BNK alongside — which is .ims alone,
 *  not the whole AdLib family: its OPL3 sibling .sop stores its own. */
export function converterFor(name) {
  const ext = name.toLowerCase().split(".").pop();
  const script = CONVERTERS[ext];
  if (!script) return null;
  return { script, isMidi: script === "midi2taud.py", needsBank: BANK_EXTS.has(ext) };
}

/**
 * Load Pyodide and install the converter sources on its MEMFS.
 * @param loadPyodide  the function from vendor/pyodide/pyodide.js
 * @param indexURL     URL/path of vendor/pyodide/
 * @param sources      {fileName: Uint8Array} for CONVERTER_SOURCES
 * @param onStatus     optional (line) => void progress callback
 */
export async function loadConverterRuntime({ loadPyodide, indexURL, sources, onStatus }) {
  onStatus?.("loading Python runtime…");
  const py = await loadPyodide({ indexURL });
  py.FS.mkdirTree("/converters");
  for (const name of CONVERTER_SOURCES) {
    if (!sources[name]) throw new Error(`missing converter source ${name}`);
  }
  for (const [name, bytes] of Object.entries(sources)) {
    py.FS.writeFile(`/converters/${name}`, bytes);
  }
  py.runPython(`import sys; sys.path.insert(0, "/converters")`);
  onStatus?.(`Python ${py.runPython("import sys; sys.version.split()[0]")} ready`);
  return py;
}

/**
 * Run one converter inside a loaded runtime. Inputs are written to MEMFS,
 * argv is passed through unchanged (paths must reference the input names
 * below), stdout+stderr stream to onLog, and the produced file is returned.
 * All per-run MEMFS files are removed afterwards.
 *
 * @param py       runtime from loadConverterRuntime
 * @param script   e.g. "xm2taud.py"
 * @param argv     converter argv AFTER the script name, e.g. ["/in.xm", "/out.taud"]
 * @param inputs   [{path, bytes}] to place on MEMFS
 * @param output   MEMFS path the converter writes (must appear in argv)
 * @param onLog    optional (line) => void for converter output
 * @param cleanup  other MEMFS paths the run writes, removed afterwards
 * @param release  drop each input's bytes from its object once it is on MEMFS
 *                 (the worker's: a 250 MB soundfont would otherwise be held
 *                 three times over — JS, MEMFS, Python — while it converts)
 * @param mount    {path, blobs: [{name, data: Blob}]}: files the converter
 *                 reads where they are (Emscripten's WORKERFS — a worker
 *                 only; `name` may hold folders), unmounted afterwards
 * @param read     (py) => result, instead of reading `output` (before cleanup)
 * @returns Uint8Array of the produced file, or what `read` returned
 */
export function runConverter(py, { script, argv, inputs, output, onLog, cleanup = [], release = false,
                                   mount = null, read = null }) {
  for (const f of inputs) {
    const dir = f.path.slice(0, f.path.lastIndexOf("/"));
    if (dir) py.FS.mkdirTree(dir);
    py.FS.writeFile(f.path, f.bytes);
    if (release) f.bytes = null;
  }
  if (mount) {
    py.FS.mkdirTree(mount.path);
    py.FS.mount(py.FS.filesystems.WORKERFS, { blobs: mount.blobs }, mount.path);
  }
  const log = (line) => { if (line.trim() !== "") onLog?.(line); };
  py.setStdout({ batched: log });
  py.setStderr({ batched: log });
  try {
    // argv as a JSON literal — a JSON string is a valid Python string literal,
    // so no globals/PyProxy lifetime to manage.
    const argvJson = JSON.stringify(JSON.stringify([script, ...argv]));
    try {
      py.runPython(`
import sys, runpy, json
sys.argv = json.loads(${argvJson})
try:
    runpy.run_path("/converters/" + sys.argv[0], run_name="__main__")
except SystemExit as e:
    if isinstance(e.code, str):
        raise RuntimeError(e.code) from None
    if e.code not in (0, None):
        raise RuntimeError(f"converter exited with code {e.code}") from None
`);
    } catch (err) {
      // A converter's own exit ("error: …") is its message, not Pyodide's
      // traceback through runpy: the banner shows err.message.
      const exit = /\nRuntimeError: (.+?)\s*$/s.exec(String(err?.message ?? ""));
      if (exit) throw new Error(exit[1], { cause: err });
      throw err;
    }
    return read ? read(py) : py.FS.readFile(output);
  } finally {
    py.setStdout();
    py.setStderr();
    if (mount) {
      try { py.FS.unmount(mount.path); } catch { /* never mounted */ }
    }
    for (const f of inputs) {
      try { py.FS.unlink(f.path); } catch { /* not created */ }
    }
    for (const path of [output, ...cleanup]) {
      try { py.FS.unlink(path); } catch { /* converter failed before writing */ }
    }
  }
}

/** argv for a conversion: tracker files take (in, out); MIDI adds the
 *  soundfont. Converter defaults are used as-is — notably far-loop
 *  synth-loop rescue, which upstream midi2taud now applies by default
 *  (opt-out is --no-force-synth-loop). -v streams the converter's vprint
 *  diagnostics through the status callback (the import progress popup), and
 *  --warnings has the compiler end with what was lost (warningsOf).
 *  `rpb` (MIDI only) pins midi2taud's rows-per-beat grid axis (one of
 *  2/4/8/16/32/64 — argparse choices); null/"auto" leaves it auto-picked.
 *  `stereoSamples` (MIDI only, item 90.1) opts IN to keeping SF2 stereo sample
 *  pairs as stereo — double the pool bytes per stereo instrument.
 *  `trimPatches` (MIDI only, item 75) opts IN to dropping the Ixmp patches the
 *  song never triggers — off by default, so an imported bank keeps each preset's
 *  full zone map and Housekeeping ("Cleanup instrument patches") decides later.
 *  Worth turning on when the untrimmed pool overflows the converter's 8 MB
 *  budget: that path resamples EVERY sample down, costing quality song-wide.
 *  `keepDuplicatePatterns` (MIDI only) opts IN to --no-dedup-patterns: every
 *  cue×lane cell gets its own pattern instead of sharing one copy of each
 *  distinct bar, so editing a repeat can't change the other occurrences.
 *  `realign` (MIDI only, item 183) opts IN to --realign-tempo, for a MIDI whose
 *  declared tempo does not describe its own events: null/"off" trusts the file,
 *  "auto" infers the real tempo from the note onsets, and a NUMBER is that tempo
 *  in BPM. Every tick and every tempo is scaled by one factor, so the
 *  performance keeps its real-time timing and the music's beat becomes one
 *  quarter note. Auto is inert on a file that is already aligned.
 *  `quantise` (MIDI only, item 168) opts IN to --quantise: null/"off" leaves
 *  the performance's own timing alone, which is the default; "auto" snaps notes
 *  to the subdivision the onsets already use, "row" to the Taud row grid, and a
 *  number to that beat subdivision. BOTH ENDS of a note are snapped, so a
 *  quantised note lasts a whole number of grid steps. `quantiseStrength`
 *  (0..100) is how far each end moves towards the grid — the setting that
 *  tightens sloppy playing without flattening deliberate off-grid timing.
 *  `bankPaths` (AdLib .ims only) are the .BNK files patch names resolve
 *  against, most specific first. */
export function buildArgv({ isMidi, needsBank = false, inPath, sf2Path, tsar = false,
                            bankPaths = [], outPath, rpb = null,
                            trimPatches = false, stereoSamples = false,
                            keepDuplicatePatterns = false, realign = null,
                            quantise = null, quantiseStrength = 100 }) {
  if (needsBank) {
    // The song's own bank first, then the general one: patch names resolve
    // most-specific-first, and case-insensitively.
    const argv = [inPath, outPath, "-v", "--warnings"];
    for (const b of bankPaths) argv.push("-b", b);
    return argv;
  }
  if (!isMidi) return [inPath, outPath, "-v", "--warnings"];
  // Through a Taud Sound Archive (`tsar`, at sf2Path) the converter writes the
  // song alone, as a .tpif, and the programs it plays beside it (outPath +
  // ".json"): the instruments are the archive's whole programs, laid under the
  // song by the page (src/doc/tsarbank.js) — so trimming and stereo are not
  // the converter's to do.
  const argv = [inPath, sf2Path, outPath, "-v", "--warnings"];
  if (rpb != null && rpb !== "auto") argv.push("--rpb", String(rpb));
  if (trimPatches && !tsar) argv.push("--trim-unused-patches");
  if (stereoSamples && !tsar) argv.push("--stereo-samples");
  if (keepDuplicatePatterns) argv.push("--no-dedup-patterns");
  // Realignment before quantisation on the command line as in the pipeline:
  // the grid has to be right before anything is snapped to it.
  if (realign != null && realign !== "off") argv.push("--realign-tempo", String(realign));
  if (quantise != null && quantise !== "off") {
    argv.push("--quantise", String(quantise));
    if (quantiseStrength !== 100) argv.push("--quantise-strength", String(quantiseStrength));
  }
  return argv;
}

/** A message's bytes as a run takes them: an ArrayBuffer's as an array, a File
 *  as it is (the desktop app's shell reads it where it lies). */
const bytesOf = (b) => (b instanceof ArrayBuffer ? new Uint8Array(b) : b);

/**
 * A job as one run of a script: what the conversion worker hands runConverter,
 * and the desktop app its own Python (native-convert.js). `m` is the message
 * convert.js makes (convert.worker.js lists them). Returns {label, script,
 * argv, inputs, output, cleanup?, mount?} as runConverter takes them — every
 * file by a path of the job's own, "/…", which no other argument starts with —
 * and `result`, how it is read back:
 *   "bytes"    the file `output`
 *   "song"     that, and `programs` out of the JSON file at `programs`
 *   "archive"  `output` lists the archives made: [{name, file, stored}]
 */
export function jobSpec(m) {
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
      result: "archive",
    };
  }
  if (m.t === "tsar") {
    return {
      label: "converting the soundfont…",
      script: SF2TSAR_SOURCE,
      argv: tsarArgv("/sf.sf2", "/out.tsar", m.source || "soundfont.sf2"),
      inputs: [{ path: "/sf.sf2", bytes: bytesOf(m.bytes) }],
      output: "/out.tsar",
      cleanup: ["/out.tsar.taud.sf2.tmp"],
    };
  }
  if (m.t === "taudify") {
    return {
      label: "converting the soundfont…",
      script: SF2TAUDIFY_SOURCE,
      argv: taudifyArgv("/sf.sf2", "/out.taud.sf2"),
      inputs: [{ path: "/sf.sf2", bytes: bytesOf(m.bytes) }],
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
    const inputs = [{ path: inPath, bytes: bytesOf(m.bytes) }];
    if (conv.isMidi && m.sf2) inputs.push({ path: "/sf.sf2", bytes: bytesOf(m.sf2.bytes) });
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
        result: "song",
        programs: "/out.tpif.json",
      };
    }
    const bankPaths = (m.banks ?? []).map((b, i) => `/bank${i}.bnk`);
    bankPaths.forEach((path, i) => {
      inputs.push({ path, bytes: bytesOf(m.banks[i].bytes) });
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
    const inputs = [{ path: "/sf.sf2", bytes: bytesOf(m.bytes) }];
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
  const inputs = [{ path: "/in.bnk", bytes: bytesOf(m.bytes) }];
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
